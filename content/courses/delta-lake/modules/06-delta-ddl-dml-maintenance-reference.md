---
id: dl-delta-ddl-dml-maintenance-reference
moduleId: mod-3
order: 1
title: Core Delta DDL/DML & Maintenance Commands Reference
estimatedMinutes: 18
tags: [Reference, Delta SQL, PySpark, MERGE INTO, OPTIMIZE, VACUUM, CLONE, RESTORE]
---

## Delta Lake Lifecycle Commands Across SQL & PySpark

In day-to-day lakehouse engineering, roughly 90% of your Delta Lake operations draw from a core catalog of **25+ DDL, DML, inspection, recovery, and maintenance commands** across Delta SQL and PySpark (`DeltaTable` API). When an incident happens at 2:00 AM—say an upstream backfill wiped three partitions or a streaming sink created 200,000 tiny files—you cannot afford to guess whether `RESTORE`, `SHALLOW CLONE`, `replaceWhere`, `OPTIMIZE`, or `REORG TABLE` is the right tool or what edge-case traps each command carries.

This reference chapter organizes every essential Delta command by lifecycle stage, giving you exact SQL syntax, PySpark equivalents, **NULL / empty-input / predicate edge behaviors**, and concrete production pipeline use cases.

```diagram title="Delta Command Lifecycle: Create -> Mutate -> Optimize -> Audit & Vacuum"
[CREATE / CONVERT / CLONE]     ─▶ Initializes _delta_log v0
          │
          ▼
[MERGE / UPDATE / replaceWhere] ─▶ Appends ACID versions + stats
          │
          ▼
[OPTIMIZE / ZORDER / CLUSTER]  ─▶ Compacts & clusters (dataChange=false)
          │
          ▼
[HISTORY / RESTORE / REORG]    ─▶ Audits, rolls back, purges DVs
          │
          ▼
[VACUUM RETAIN 168 HOURS]      ─▶ Physically deletes expired files
```

## Table Creation, Schema DDL, Conversion & Cloning (9 Commands)

| Command | SQL Signature / Syntax | PySpark / Edge & NULL Behavior | Pipeline Use Case |
| :--- | :--- | :--- | :--- |
| **`CREATE TABLE ... USING DELTA`** | `CREATE TABLE [IF NOT EXISTS] t (id BIGINT NOT NULL, dt DATE) USING DELTA [PARTITIONED BY (dt) \| CLUSTER BY (id)] [LOCATION '...']` | Without `LOCATION`, creates a **managed** table (`DROP TABLE` deletes data); with `LOCATION`, creates an **external** table (`DROP` leaves S3 files intact). | Standard Bronze/Silver/Gold table provisioning |
| **`CREATE OR REPLACE TABLE` (`CTAS`)** | `CREATE OR REPLACE TABLE t USING DELTA AS SELECT ...` | **Does not** delete history! Appends a new commit (`vN+1`) replacing schema and active files atomically; preserves Time Travel. | Atomic full-refresh Gold marts |
| **`CONVERT TO DELTA`** | `CONVERT TO DELTA parquet.\`s3://bucket/path\` [PARTITIONED BY (dt DATE)]` | Creates `_delta_log/` **in place** over existing Parquet files with zero data copy. Fails if non-Parquet files or inconsistent partition schemas exist. | Zero-copy migration from raw Hive Parquet lakes |
| **`SHALLOW CLONE`** | `CREATE OR REPLACE TABLE dev_t SHALLOW CLONE prod_t [VERSION AS OF N]` | Metadata-only clone referencing source Parquet files. **Edge trap:** breaks with `FileNotFoundException` if source `VACUUM` removes referenced files. | Instant zero-copy QA/staging branches |
| **`DEEP CLONE`** | `CREATE OR REPLACE TABLE dr_t DEEP CLONE prod_t [TIMESTAMP AS OF '...']` | Copies Parquet files + `_delta_log` independently. **Incremental** on re-runs (copies only delta files added since last clone). | Cross-region DR, compliance archives |
| **`ALTER TABLE ... ADD COLUMNS`** | `ALTER TABLE t ADD COLUMNS (col STRING COMMENT '...', nested.f INT AFTER id)` | Appends nullable columns in `_delta_log` without rewriting Parquet; historical files yield `NULL` when queried. Cannot add `NOT NULL` without a default/rewrite. | Non-breaking additive schema changes |
| **`ALTER TABLE ... RENAME / DROP COLUMN`** | `ALTER TABLE t RENAME COLUMN old_c TO new_c; ALTER TABLE t DROP COLUMN tmp;` | **Requires** `delta.columnMapping.mode = 'name'`. Metadata-only; `DROP COLUMN` leaves old PII bytes inside Parquet until `REORG ... PURGE` + `VACUUM`. | Zero-rewrite schema cleanup |
| **`ALTER TABLE ... ADD CONSTRAINT`** | `ALTER TABLE t ADD CONSTRAINT chk_amt CHECK (amount >= 0)` | Validates **all existing rows** on creation and every future write. **NULL edge:** `CHECK (amount > 0)` passes for `NULL` unless `IS NOT NULL` is also enforced! | Data quality gates on Silver/Gold writes |
| **`ALTER TABLE ... DROP FEATURE`** | `ALTER TABLE t DROP FEATURE 'deletionVectors'` | Cleans up feature state (e.g., purges DVs) and downgrades `protocol` version so older readers can access the table again. | Rolling back table features for legacy clients |

## DML, Streaming & Targeted Overwrite Commands (7 Commands)

| Command | SQL Signature / Syntax | PySpark / Edge & NULL Behavior | Pipeline Use Case |
| :--- | :--- | :--- | :--- |
| **`MERGE INTO`** | `MERGE INTO tgt t USING src s ON t.id = s.id WHEN MATCHED AND s.op='D' THEN DELETE WHEN MATCHED THEN UPDATE SET * WHEN NOT MATCHED THEN INSERT *` | PySpark: `DeltaTable.forName(spark, "t").alias("t").merge(src, "t.id = s.id")...execute()`. **NULL edge:** `t.id = s.id` never matches `NULL = NULL` (use `<=>` if null-safe join needed). Multiple `src` rows matching 1 `tgt` row throws an error! | Idempotent CDC upserts, SCD Type 1/2 |
| **`UPDATE`** | `UPDATE t SET status = 'VOID', updated_at = current_timestamp() WHERE id = 42` | Rewrites matched files (CoW) or writes a Deletion Vector + new inserted rows (MoR). If `WHERE` matches 0 rows, commits a no-op or skips write. | Point corrections, GDPR anonymization |
| **`DELETE`** | `DELETE FROM t WHERE dt < '2024-01-01'` | If predicate matches **entire partition(s)**, performs a **metadata-only** `remove` in `_delta_log` without scanning Parquet! Otherwise rewrites or writes DVs. | Retention purges, GDPR right-to-erasure |
| **`INSERT INTO`** | `INSERT INTO t SELECT * FROM stg` | Appends new files subject to schema enforcement (`NOT NULL`, `CHECK`). Empty `SELECT` commits 0 data files (optional empty commit). | Append-only event ingestion |
| **`INSERT OVERWRITE`** | `INSERT OVERWRITE t PARTITION (dt = '2025-03-10') SELECT ...` | Replaces only the targeted partition(s). **Dynamic mode** (`partitionOverwriteMode=dynamic`) only replaces partitions present in input—if input is empty, 0 partitions change! | Deterministic daily partition reloads |
| **`replaceWhere` (PySpark)** | `df.write.format("delta").mode("overwrite").option("replaceWhere", "dt >= '2025-03-01'").saveAsTable("t")` | Atomically removes existing rows matching predicate and inserts `df`. **Safety check:** throws error if `df` contains any row violating `replaceWhere`! | Arbitrary non-partition-aligned atomic backfills |
| **`TRUNCATE TABLE`** | `TRUNCATE TABLE t` | Marks all active files `remove` in `_delta_log` metadata (preserving history & `RESTORE`) rather than deleting physical files immediately. | Fast staging table reset |

## Maintenance, Optimization, Recovery & Inspection Commands (9 Commands)

| Command | SQL Signature / Syntax | Edge & NULL Behavior | Pipeline Use Case |
| :--- | :--- | :--- | :--- |
| **`OPTIMIZE`** | `OPTIMIZE t [WHERE dt >= '2025-03-01']` | Bin-packs small files toward `delta.targetFileSize` (`dataChange = false`). Idempotent; safe with concurrent blind appends. | Fixing small-file fragmentation |
| **`OPTIMIZE ... ZORDER BY`** | `OPTIMIZE t WHERE dt = '2025-03-10' ZORDER BY (customer_id, region)` | Rewrites files using Z-curve locality. **Edge:** non-incremental inside partition; `NULL`s cluster at one end; diminishing returns past 3–4 columns. | Multi-column pruning on legacy partitioned tables |
| **`CLUSTER BY` + `OPTIMIZE`** | `ALTER TABLE t CLUSTER BY (customer_id, dt); OPTIMIZE t` | Liquid Clustering (Hilbert curve): incrementally compacts only unclustered files; `ALTER TABLE ... CLUSTER BY (NONE)` disables clustering without rewrite. | Modern default layout replacing Hive partitions + Z-ORDER |
| **`VACUUM`** | `VACUUM t [RETAIN 168 HOURS] [DRY RUN]` | Physically deletes unreferenced files older than retention threshold. **Safety lock:** fails if `RETAIN < 168 HOURS` unless `retentionDurationCheck.enabled = false`. | Reclaiming S3 storage after `MERGE`/`OPTIMIZE` |
| **`RESTORE`** | `RESTORE TABLE t TO VERSION AS OF 12` *(or `TIMESTAMP AS OF '...'`)* | Creates a **new** commit (`vN+1`) restoring old active file pointers. **Fails** if any historical file from `v12` was already deleted by `VACUUM`! | Seconds-fast rollback after bad DML |
| **`REORG TABLE ... APPLY (PURGE)`** | `REORG TABLE t APPLY (PURGE)` | Physically rewrites Parquet files carrying Deletion Vectors or dropped columns (`columnMapping`) so deleted/dropped bytes vanish before `VACUUM`. | Mandatory GDPR physical erasure with DVs |
| **`DESCRIBE HISTORY`** | `DESCRIBE HISTORY t [LIMIT 20]` | Reads `commitInfo` from JSON logs (`version`, `timestamp`, `userId`, `operation`, `operationMetrics`). Truncated past `logRetentionDuration` (default 30d). | Lineage, auditing, finding rollback version |
| **`DESCRIBE DETAIL`** | `DESCRIBE DETAIL t` | Returns `format`, `id`, `location`, `numFiles`, `sizeInBytes`, `partitionColumns`, `clusteringColumns`, `minReaderVersion`, `minWriterVersion`. | Diagnosing small files (`sizeInBytes / numFiles`) |
| **`FSCK REPAIR TABLE`** | `FSCK REPAIR TABLE t [DRY RUN]` | Scans active files in `_delta_log`, removes pointers to Parquet files missing from S3, and restores table readability (data in missing files is lost). | Emergency recovery after accidental `aws s3 rm` |

## Worked Examples

Let's inspect simulated `DESCRIBE HISTORY` output in `delta_commands_catalog` (`delta_history`).

**Sample Input (`delta_history`):**

| `version` | `committed_at` | `operation` | `operation_parameters` | `num_added_files` | `num_removed_files` | `num_output_rows` |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `0` | `2025-03-01 00:00:00` | `CREATE TABLE` | `{"isManaged":"true"}` | `0` | `0` | `0` |
| `1` | `2025-03-01 01:00:00` | `WRITE` | `{"mode":"Append"}` | `12` | `0` | `1800000` |
| `2` | `2025-03-01 02:00:00` | `MERGE` | `{"predicate":"t.id = s.id"}` | `3` | `2` | `42000` |
| `3` | `2025-03-01 03:00:00` | `OPTIMIZE` | `{"zOrderBy":"[\"customer_id\"]"}` | `1` | `13` | `1825000` |
| `4` | `2025-03-01 04:00:00` | `VACUUM START` | `{"retentionCheckEnabled":"true"}` | `0` | `2` | `0` |
| `5` | `2025-03-01 04:01:00` | `VACUUM END` | `{"status":"COMPLETED"}` | `0` | `0` | `0` |

**Example 1: Auditing File Churn Across `WRITE`, `MERGE`, `OPTIMIZE`, and `VACUUM`**

*(Uses preloaded table `delta_history` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="delta_commands_catalog"
SELECT
  version,
  committed_at,
  operation,
  num_added_files,
  num_removed_files,
  num_output_rows
FROM delta_history
ORDER BY version ASC;
```

**Expected Output:**

| `version` | `committed_at` | `operation` | `num_added_files` | `num_removed_files` | `num_output_rows` |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `0` | `2025-03-01 00:00:00` | `CREATE TABLE` | `0` | `0` | `0` |
| `1` | `2025-03-01 01:00:00` | `WRITE` | `12` | `0` | `1800000` |
| `2` | `2025-03-01 02:00:00` | `MERGE` | `3` | `2` | `42000` |
| `3` | `2025-03-01 03:00:00` | `OPTIMIZE` | `1` | `13` | `1825000` |
| `4` | `2025-03-01 04:00:00` | `VACUUM START` | `0` | `2` | `0` |
| `5` | `2025-03-01 04:01:00` | `VACUUM END` | `0` | `0` | `0` |

**Step-by-step trace:**
1. `v0` (`CREATE TABLE`): initializes `_delta_log/000...000.json` with `protocol` and `metaData` actions and zero data files.
2. `v1` (`WRITE`): appends `12` Parquet files totaling `1,800,000` rows. Active file count = `12`.
3. `v2` (`MERGE`): updates/inserts `42,000` output rows by removing `2` old files and adding `3` new files. Active file count = `12 - 2 + 3 = 13`.
4. `v3` (`OPTIMIZE` with `ZORDER BY customer_id`): bin-packs and sorts all `13` active files (`num_removed_files = 13`) into `1` compacted Z-ordered file (`num_added_files = 1`) holding all `1,825,000` live rows (`dataChange = false`).
5. `v4–v5` (`VACUUM START` / `VACUUM END`): records audit markers in `DESCRIBE HISTORY` showing `retentionCheckEnabled = true` and `2` expired files physically deleted from S3 (`num_removed_files = 2` on `VACUUM START`), followed by completion status.

**Example 2: Complete Delta Maintenance & Cloning Pipeline (Reference)**

```sql reference="Delta SQL Maintenance, MERGE, and Clone Cheatsheet"
-- 1. Convert existing Parquet table in place (zero data copy)
CONVERT TO DELTA parquet.`s3://lake/bronze/events` PARTITIONED BY (dt DATE);

-- 2. Idempotent upsert + delete via MERGE INTO
MERGE INTO silver.orders AS t
USING staging.orders_cdc AS s
ON t.order_id = s.order_id
WHEN MATCHED AND s.op = 'DELETE' THEN DELETE
WHEN MATCHED THEN UPDATE SET t.status = s.status, t.amount = s.amount
WHEN NOT MATCHED AND s.op <> 'DELETE' THEN INSERT *;

-- 3. Compact + cluster, then verify table footprint
OPTIMIZE silver.orders WHERE dt >= '2025-03-01' ZORDER BY (customer_id);
DESCRIBE DETAIL silver.orders;

-- 4. Create zero-copy QA table & safely vacuum expired files
CREATE OR REPLACE TABLE qa.orders SHALLOW CLONE silver.orders VERSION AS OF 3;
VACUUM silver.orders RETAIN 168 HOURS;
```

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Running `df.write.format("delta").mode("overwrite").save(path)` without `replaceWhere` when reprocessing a single day's partition.
  - Why it fails: Unscoped `mode("overwrite")` marks **every** file across all years as `remove` in `_delta_log` and replaces the entire table with just one day's data.
- ✅ **Right:** Always scope partial overwrites with `.option("replaceWhere", "dt = '2025-03-10'")` or `INSERT OVERWRITE t PARTITION (dt = '2025-03-10')` so Delta validates and replaces only matching rows.
- ❌ **Wrong:** Running `VACUUM orders RETAIN 0 HOURS` right after `OPTIMIZE` in production.
  - Why it fails: Any concurrent query reading the previous snapshot immediately crashes with `FileNotFoundException`, and both `RESTORE` and `SHALLOW CLONE` lose access to recent versions.
- ✅ **Right:** Keep at least `RETAIN 168 HOURS` (7 days) in production, and run `VACUUM ... DRY RUN` first whenever testing retention changes.
- ❌ **Wrong:** Assuming `DELETE FROM t WHERE user_id = 123` on a Deletion-Vector-enabled table immediately erases the user's PII from S3 Parquet files.
  - Why it fails: With Deletion Vectors, `DELETE` only writes a 4 KB bitmap masking the row position; the original Parquet file still holds the bytes on S3 until compaction and vacuuming!
- ✅ **Right:** For strict GDPR physical erasure, run `DELETE` → `REORG TABLE t APPLY (PURGE)` → `VACUUM t` (once retention allows).
- ❌ **Wrong:** Using `MERGE INTO` without deduplicating the source staging dataset or guarding `WHEN NOT MATCHED` against incoming `DELETE` rows.
  - Why it fails: Duplicate keys in `src` abort `MERGE`, and unguarded `WHEN NOT MATCHED THEN INSERT *` inserts tombstone `DELETE` records as active rows.
- ✅ **Right:** Deduplicate `src` per primary key (`ROW_NUMBER() ... = 1`) and add `AND s.op <> 'DELETE'` on `WHEN NOT MATCHED`.

## When to Use & Comparisons

| Scenario | Best Command | Alternative (and Why It Loses) |
| :--- | :--- | :--- |
| **Adopt Delta over existing 5 TB Parquet lake** | `CONVERT TO DELTA` | `CREATE TABLE ... AS SELECT` (copies 5 TB needlessly) |
| **Fix accidental `DELETE` from 2 hours ago** | `RESTORE TABLE t TO VERSION AS OF ...` | `INSERT` from `VERSION AS OF` (slower, duplicates unchanged rows) |
| **Spin up isolated QA branch on prod data** | `SHALLOW CLONE` | `DEEP CLONE` (doubles storage cost for short-lived tests) |
| **Overwrite non-partitioned date slice** | `replaceWhere` option | `mode("overwrite")` (wipes whole table!) |
| **Physically purge DVs / dropped columns** | `REORG TABLE t APPLY (PURGE)` + `VACUUM` | `VACUUM` alone (cannot delete files still active with DVs) |

**Decision Rules of Thumb:**
- Start every incident triage with **`DESCRIBE HISTORY`** and **`DESCRIBE DETAIL`**—within 10 seconds you know the bad commit version, file count, and average file size.
- Prefer **`CLUSTER BY`** + **`OPTIMIZE`** for new tables; reserve **`PARTITIONED BY`** + **`ZORDER BY`** for multi-TB tables needing physical partition isolation.
- Never bypass `retentionDurationCheck` in production pipelines; reserve low retention windows solely for isolated scratch/staging tables.

## Key Takeaways

- Delta SQL and PySpark provide a complete lifecycle toolkit: **Create/Convert/Clone**, **DML (`MERGE`, `replaceWhere`)**, **Optimize (`OPTIMIZE`, `ZORDER`, `CLUSTER BY`)**, and **Recovery/Hygiene (`RESTORE`, `REORG`, `VACUUM`, `FSCK`)**.
- **`CONVERT TO DELTA`** and **`SHALLOW CLONE`** operate on metadata only, saving hours of data copying—though `SHALLOW CLONE` depends on the source table not vacuuming referenced files.
- **`replaceWhere`** and **`INSERT OVERWRITE PARTITION`** prevent catastrophic accidental full-table wipes during backfills.
- **`REORG TABLE ... APPLY (PURGE)`** is required to physically materialize Deletion Vectors and dropped columns before `VACUUM` can erase old Parquet bytes from S3.
- **`DESCRIBE HISTORY`** and **`DESCRIBE DETAIL`** are your primary diagnostic lenses before executing `RESTORE`, `OPTIMIZE`, or `VACUUM`.
