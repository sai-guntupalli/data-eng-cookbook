---
id: dl-delta-properties-and-write-options-reference
moduleId: mod-3
order: 2
title: Key Delta Table Properties & Write Options Reference
estimatedMinutes: 16
tags: [Reference, TBLPROPERTIES, Write Options, Change Data Feed, Auto Optimize, Time Travel]
---

## Persistent Table Properties vs. Ephemeral Operation Options

Delta Lake exposes dozens of configuration knobs, and mixing up where they live causes subtle production bugs. Broadly, Delta settings split into two distinct scopes: **persistent Table Properties (`TBLPROPERTIES`)** stored inside `_delta_log`'s `metaData.configuration` map so every engine reading or writing the table obeys the same invariants, and **ephemeral Read/Write Options (`.option(...)` / session configs)** passed by a single Spark job or SQL query.

### Choosing the Right Configuration Scope
For example, enabling `delta.enableChangeDataFeed = true` in `TBLPROPERTIES` guarantees that *every* writer—Airflow backfills, streaming jobs, and ad-hoc `DELETE` scripts—emits `_change_data` consistently. Conversely, passing `.option("mergeSchema", "true")` belongs on a controlled ingestion job rather than globally on the table, so random typos from other producers still fail fast under Schema Enforcement.

This reference catalogs **25+ critical `TBLPROPERTIES` and Spark Read/Write `.option()` flags** with defaults, protocol side effects, edge behaviors, and production templates.

```diagram title="Delta Configuration Scopes: Persistent vs Per-Operation"
[TBLPROPERTIES (_delta_log)]       [Per-Job .option() / SQL Clauses]
 ├── delta.enableChangeDataFeed     ├── mergeSchema / overwriteSchema
 ├── delta.enableDeletionVectors    ├── replaceWhere / userMetadata
 ├── delta.columnMapping.mode       ├── versionAsOf / timestampAsOf
 ├── delta.targetFileSize           ├── readChangeFeed / startingVer
 ├── delta.autoOptimize.*           └── maxRecordsPerFile / ignoreDel
 └── delta.*RetentionDuration
  ──▶ Enforced for ALL writers      ──▶ Applies ONLY to this job
```

## Table Properties (`TBLPROPERTIES`) — Storage, Features & Protocol Impact

| Property | Default | Protocol Upgrade? | Behavior & Edge-Case Notes |
| :--- | :--- | :--- | :--- |
| **`delta.enableChangeDataFeed`** | `false` | Reader 1 / Writer 4 (`changeDataFeed` feature) | Emits `_change_type` rows on `UPDATE`/`DELETE`/`MERGE`. Only captures changes **after** the version where enabled—never retroactively! |
| **`delta.enableDeletionVectors`** | `false` *(true on DBR 14.2+)* | Reader 3 / Writer 7 (`deletionVectors`) | Enables Merge-on-Read Roaring bitmaps for `DELETE`/`UPDATE`/`MERGE`. Older readers fail unless they support DV protocol. |
| **`delta.columnMapping.mode`** | `none` | Reader 2 / Writer 5 (`columnMapping`) | Set `'name'` (recommended) or `'id'` to unlock metadata-only `RENAME COLUMN` and `DROP COLUMN`. Cannot easily revert to `'none'` without dropping feature. |
| **`delta.logRetentionDuration`** | `'interval 30 days'` | No | Age before old JSON/checkpoint files in `_delta_log/` are pruned during checkpoints. Must stay `>= deletedFileRetentionDuration`. |
| **`delta.deletedFileRetentionDuration`** | `'interval 7 days'` | No | Minimum `remove` age before `VACUUM` can physically delete unreferenced Parquet files. |
| **`delta.targetFileSize`** | `null` (auto ~128 MB–1 GB) | No | Target byte size for `OPTIMIZE` and `autoCompact` (e.g., `'134217728'` = 128 MB, `'268435456'` = 256 MB). |
| **`delta.autoOptimize.optimizeWrite`** | `false` *(platform varies)* | No | Dynamically rebalances/coalesces data across tasks *before* writing Parquet files—fixes skew and small files at write time. |
| **`delta.autoOptimize.autoCompact`** | `false` | No | Runs an automatic lightweight `OPTIMIZE` (targeting ~128 MB) immediately after a write commits if many small files exist. |
| **`delta.checkpointInterval`** | `'10'` | No | Commits between Parquet checkpoints. Lowering increases checkpoint overhead; raising >100 slows reader log replay. |
| **`delta.dataSkippingNumIndexedCols`** | `'32'` | No | Number of **leading** leaf columns (in schema order) whose `min`/`max`/`nullCount` stats are written into `_delta_log`. |
| **`delta.dataSkippingStatsColumns`** | `null` | No | Explicit comma-separated column list for stats collection—overrides `dataSkippingNumIndexedCols` cleanly on wide 200-col tables! |
| **`delta.appendOnly`** | `false` | Writer 2 (`appendOnly`) | Blocks `UPDATE`, `DELETE`, and `MERGE` (`ALTER` throws error). Ideal immutability lock for Bronze audit tables. |
| **`delta.isolationLevel`** | `'WriteSerializable'` | No | `'WriteSerializable'` allows concurrent blind appends; `'Serializable'` enforces strict serial equivalence on reads+writes. |
| **`delta.enableTypeWidening`** | `false` | Reader 3 / Writer 7 (`typeWidening`) | Allows metadata-only widening (e.g., `INT` → `BIGINT`, `FLOAT` → `DOUBLE`, `DECIMAL(10,2)` → `DECIMAL(18,2)`) without rewriting files. |
| **`delta.enableIcebergCompatV2`** | `false` | Reader 3 / Writer 7 | Enforces Iceberg v2 compatibility rules (requires `columnMapping.mode = 'name'`) for **Delta UniForm**. |
| **`delta.universalFormat.enabledFormats`** | `null` | Feature-dependent | Set `'iceberg'` (or `'hudi'`) to asynchronously generate Iceberg/Hudi metadata alongside `_delta_log`. |

## Spark Write Options (`.write.option(...)`)

| Write Option | Type / Values | Edge-Case Behavior | Pipeline Use Case |
| :--- | :--- | :--- | :--- |
| **`mergeSchema`** | `'true'` / `'false'` | Adds new nullable columns from incoming DataFrame. Does **not** widen incompatible types (unless `typeWidening` enabled) or drop columns. | Controlled additive schema evolution on ingestion |
| **`overwriteSchema`** | `'true'` / `'false'` | Only works with `.mode("overwrite")` (and **not** with `replaceWhere`!). Replaces schema and partition spec completely. | Intentional full table schema rebuilds |
| **`replaceWhere`** | SQL predicate string | Atomically replaces matching rows; **throws error** if any incoming row falls outside the predicate (`constraint check`). | Safe idempotent date-range backfills |
| **`userMetadata`** | Arbitrary string | Recorded inside `commitInfo.userMetadata` in `DESCRIBE HISTORY` (capped/UTF-8 text). | Tagging commits with Airflow DAG/run IDs or Git SHAs |
| **`txnAppId` & `txnVersion`** | String & Long | Writes a `txn` action so retried batch jobs with identical `(appId, version)` commit **at most once** idempotently. | Exactly-once custom Python/Spark batch jobs |
| **`maxRecordsPerFile`** | Integer (e.g., `2000000`) | Splits huge skewed writer output into multiple Parquet files without an extra shuffle. | Preventing 2 GB+ single-task files on skewed keys |
| **`compression`** | `'zstd'`, `'snappy'`, `'none'` | Sets Parquet page codec for this write (`spark.sql.parquet.compression.codec` overrides default). | Low-CPU `snappy` Bronze vs `zstd` Gold |

## Spark Read & Streaming Options (`.read.option(...)` / `.readStream.option(...)`)

| Read Option | Type / Values | Edge-Case Behavior | Pipeline Use Case |
| :--- | :--- | :--- | :--- |
| **`versionAsOf`** | Long (`0, 1, 2...`) | Mutually exclusive with `timestampAsOf`. Fails if target version was vacuumed or log expired. | Reproducible ML training datasets & incident diffing |
| **`timestampAsOf`** | `'YYYY-MM-DD HH:MM:SS'` | Resolves to latest commit `<=` timestamp. Throws error if timestamp predates `v0`! | Point-in-time regulatory reporting |
| **`readChangeFeed`** | `'true'` | Requires `startingVersion` or `startingTimestamp`; fails if CDF wasn't enabled at `startingVersion`. | Incremental Silver → Gold CDC syncs |
| **`startingVersion` / `endingVersion`** | Long or `'latest'` | In batch CDF, inclusive range `[start, end]`. In streaming, starting point for first micro-batch (`checkpointLocation` wins on restarts!). | Bounded incremental reprocessing |
| **`ignoreDeletes` / `ignoreChanges`** | `'true'` | Lets `readStream` survive upstream `DELETE`/`UPDATE` commits (without CDF) by skipping or re-emitting modified files. | Streaming over mutable Silver tables without CDF |
| **`skipChangeCommits`** | `'true'` | Cleaner replacement for `ignoreChanges`: ignores entire commits containing `UPDATE`/`DELETE` and processes only `INSERT`s. | Streaming append-only consumers |

## Worked Examples

Let's inspect active `TBLPROPERTIES` stored in `delta_commands_catalog` (`delta_table_properties`).

**Sample Input (`delta_table_properties`):**

| `prop_key` | `prop_value` | `scope` |
| :--- | :--- | :--- |
| `delta.enableChangeDataFeed` | `true` | `CDC` |
| `delta.enableDeletionVectors` | `true` | `MoR` |
| `delta.targetFileSize` | `134217728` | `Compaction` |
| `delta.logRetentionDuration` | `interval 30 days` | `Retention` |
| `delta.deletedFileRetentionDuration` | `interval 7 days` | `Vacuum` |
| `delta.autoOptimize.optimizeWrite` | `true` | `Write Tuning` |
| `delta.autoOptimize.autoCompact` | `true` | `Write Tuning` |

**Example 1: Auditing Table Properties & Converting `delta.targetFileSize` to Megabytes**

*(Uses preloaded table `delta_table_properties` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="delta_commands_catalog"
SELECT
  scope,
  prop_key,
  prop_value,
  CASE
    WHEN prop_key = 'delta.targetFileSize'
    THEN CAST(CAST(prop_value AS BIGINT) / (1024 * 1024) AS VARCHAR) || ' MB'
    ELSE prop_value
  END AS human_readable_value
FROM delta_table_properties
ORDER BY scope, prop_key;
```

**Expected Output:**

| `scope` | `prop_key` | `prop_value` | `human_readable_value` |
| :--- | :--- | :--- | :--- |
| `CDC` | `delta.enableChangeDataFeed` | `true` | `true` |
| `Compaction` | `delta.targetFileSize` | `134217728` | `128 MB` |
| `MoR` | `delta.enableDeletionVectors` | `true` | `true` |
| `Retention` | `delta.logRetentionDuration` | `interval 30 days` | `interval 30 days` |
| `Vacuum` | `delta.deletedFileRetentionDuration` | `interval 7 days` | `interval 7 days` |
| `Write Tuning` | `delta.autoOptimize.autoCompact` | `true` | `true` |
| `Write Tuning` | `delta.autoOptimize.optimizeWrite` | `true` | `true` |

**Step-by-step trace:**
1. `delta.targetFileSize` is stored in `_delta_log` as a raw byte-count string (`'134217728'`). Casting to `BIGINT` and dividing by `1024 * 1024` (`1,048,576`) converts it cleanly to `'128 MB'`—matching one standard Parquet Row Group.
2. Comparing `Retention` (`30 days`) against `Vacuum` (`7 days`) confirms `logRetentionDuration >= deletedFileRetentionDuration`, preserving full commit history beyond physical file survival.
3. Combining `enableDeletionVectors`, `optimizeWrite`, and `autoCompact` minimizes both small-file creation on append and write amplification on `MERGE`/`DELETE`.

**Example 2: Configuring a Production Silver Table & Running Evolving Writes + CDF Reads (Reference)**

```sql reference="Production Silver Delta Table Properties & PySpark Options"
ALTER TABLE silver.customers SET TBLPROPERTIES (
  'delta.enableChangeDataFeed' = 'true',
  'delta.enableDeletionVectors' = 'true',
  'delta.columnMapping.mode' = 'name',
  'delta.targetFileSize' = '134217728',
  'delta.autoOptimize.optimizeWrite' = 'true',
  'delta.autoOptimize.autoCompact' = 'true',
  'delta.deletedFileRetentionDuration' = 'interval 14 days'
);
```

```python reference="PySpark Evolving Write + CDF Incremental Read"
# Write with schema evolution and audit tag
(incoming_df.write
  .format("delta")
  .mode("append")
  .option("mergeSchema", "true")
  .option("userMetadata", "daily_crm_sync_2025_03_10")
  .saveAsTable("silver.customers"))

# Read only CDC changes between versions 10 and 15
cdf_df = (spark.read
  .format("delta")
  .option("readChangeFeed", "true")
  .option("startingVersion", 10)
  .option("endingVersion", 15)
  .table("silver.customers"))
```

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Placing a 10 KB `raw_payload_json` column in positions 1–10 while putting `tenant_id` and `created_at` at columns 40 and 41 with default `delta.dataSkippingNumIndexedCols = 32`.
  - Why it fails: Delta skips min/max indexing past column 32—so `tenant_id` gets zero file-level data skipping, while `_delta_log` bloats storing 64-character JSON prefixes!
- ✅ **Right:** Put primary filter/join keys in the first 32 columns, or explicitly set `'delta.dataSkippingStatsColumns' = 'event_date,tenant_id,customer_id,status'` so only useful columns are indexed.
- ❌ **Wrong:** Setting `delta.deletedFileRetentionDuration = 'interval 30 days'` while shrinking `delta.logRetentionDuration = 'interval 7 days'`.
  - Why it fails: Checkpoint cleanup deletes JSON logs older than 7 days—making versions 8–30 days old unreachable for Time Travel even though their Parquet files still waste S3 storage!
- ✅ **Right:** Always keep `delta.logRetentionDuration >= delta.deletedFileRetentionDuration` (e.g., 30 days log / 7 days deleted files).
- ❌ **Wrong:** Setting `spark.databricks.delta.schema.autoMerge.enabled = true` globally in cluster defaults instead of `.option("mergeSchema", "true")` per pipeline.
  - Why it fails: Any upstream job with a column typo (`custmer_id`) silently mutates production Gold schemas instead of failing fast.
- ✅ **Right:** Keep global `autoMerge` `false` and pass `.option("mergeSchema", "true")` (or SQL `MERGE WITH SCHEMA EVOLUTION`) only on explicitly governed ingestion jobs.
- ❌ **Wrong:** Expecting `ALTER TABLE t SET TBLPROPERTIES ('delta.enableChangeDataFeed' = 'true')` to backfill CDF history for versions `0..9`.
  - Why it fails: CDF only records row deltas from the commit version where it was enabled forward; querying `startingVersion = 5` throws an error.
- ✅ **Right:** Enable `delta.enableChangeDataFeed = true` at table creation time, or start downstream CDF reads from the exact version where CDF was turned on (`DESCRIBE HISTORY` -> `SET TBLPROPERTIES`).

## When to Use & Comparisons

| Layer | Recommended `TBLPROPERTIES` Profile | Key `.option()` Patterns |
| :--- | :--- | :--- |
| **Bronze (Raw Immutable)** | `appendOnly = true`, `logRetentionDuration = 30d`, `deletedFileRetentionDuration = 7d` | `mergeSchema = true` (if raw schema drifts), `userMetadata` |
| **Silver (Cleansed CDC)** | `enableChangeDataFeed = true`, `enableDeletionVectors = true`, `columnMapping.mode = 'name'`, `optimizeWrite = true` | `replaceWhere`, `txnAppId`/`txnVersion` |
| **Gold (BI / Serving)** | `targetFileSize = 268435456` (256 MB), `enableDeletionVectors = true`, `enableIcebergCompatV2 = true` (if UniForm) | `versionAsOf` / `timestampAsOf` (reproducible reports) |

**Decision Rules of Thumb:**
- Put **invariants** (`enableChangeDataFeed`, `appendOnly`, `columnMapping.mode`, retention, `targetFileSize`) in **`TBLPROPERTIES`** so every engine and ad-hoc SQL session respects them.
- Put **per-run behaviors** (`mergeSchema`, `replaceWhere`, `userMetadata`, `versionAsOf`) in **`.option(...)`**.
- Use **`delta.dataSkippingStatsColumns`** whenever a table exceeds 32 columns—indexing long `STRING`/`JSON` columns bloats `_delta_log` checkpoints unnecessarily.

## Key Takeaways

- **`TBLPROPERTIES`** persist inside `_delta_log`'s `metaData` action across all readers and writers; **`.option(...)`** flags apply strictly to a single Spark read or write call.
- Enabling features like `enableDeletionVectors`, `columnMapping.mode = 'name'`, or `enableIcebergCompatV2` upgrades the table **`protocol`**—verify downstream engine support first.
- Keep filterable columns inside **`dataSkippingNumIndexedCols`** (first 32 columns) or name them explicitly via **`dataSkippingStatsColumns`**.
- Always preserve **`logRetentionDuration >= deletedFileRetentionDuration`** so Time Travel logs outlive un-vacuumed Parquet files.
- Use **`txnAppId` + `txnVersion`** for idempotent batch retries and **`userMetadata`** to trace every commit back to its orchestrator run.
