---
id: ice-05-two-level-query-pruning
moduleId: mod-2
order: 3
title: "How a Query Plans a Read: Two-Level Pruning Without File Listing"
estimatedMinutes: 15
tags: [Query Planning, Two-Level Pruning, Predicate Pushdown, Zone Maps]
linkedChallengeIds: [lh-ch-1]
---

## Eliminating Directory Scans with Two-Level Metadata Pruning

When you run `SELECT SUM(amount) FROM prod.orders WHERE order_date = '2025-03-11' AND customer_id = 700`, Iceberg never lists S3 directories or opens random Parquet files. Instead, it prunes non-matching data in memory across **two metadata levels**.

> **Key Idea:** By filtering **Manifest Lists** on partition bounds (Level 1) and **Manifest Files** on column `min`/`max`/`null_count` stats (Level 2), Iceberg plans selective scans in milliseconds and touches only matching Parquet files.

```diagram title="Two-Level Pruning During Iceberg Query Planning"
Query: WHERE partition_dt = '2025-03-11' AND customer_id = 700
  │
  ▼ [Level 1: Manifest List snap-1003.avro]
     ├── m-jan.avro   [2025-01-01..01-31] ──▶ PRUNED (never opened!)
     ├── m-mar-a.avro [2025-03-01..03-15] ──▶ KEEP (overlaps 03-11)
     └── m-mar-c.avro [2025-03-11..03-11] ──▶ KEEP (matches 03-11)
  │
  ▼ [Level 2: Open m-mar-a & m-mar-c]
     ├── d1, d2, d3   [wrong dt or DELETED] ──▶ PRUNED
     ├── d5.parquet   [cust_id: ALL NULL] ──▶ PRUNED (all NULL)
     └── d6.parquet   [cust_id: 600..850] ──▶ SCAN! (1 of 7 files)
```

### Why Hive Fails on the Same Selective Query

- **Hive directory overhead:** On a `50 TB` Hive table with `10,000` partitions, planning calls the Hive Metastore and fires thousands of paginated `S3 ListObjectsV2` requests.
- **No intra-partition skipping:** Even after listing, Hive cannot skip unsorted files inside a partition without reading Parquet footers over the network—whereas Iceberg walks `metadata.json` -> Manifest List -> Manifest Files -> `FileScanTask`s cleanly in memory.

## The Four-Step Read Planning Lifecycle

Every Iceberg engine—Spark, Trino, Snowflake, or DuckDB—plans reads by walking the immutable metadata tree from top to bottom.

### From Catalog Lookup to `FileScanTask`s

1. **Catalog lookup (`O(1)`):** Fetch `current-metadata-location` and read `00042-ccc.metadata.json` (`1` HTTP `GET` call, or `0` if cached).
2. **Snapshot resolution:** Resolve `current-snapshot-id` (`1003`), a branch/tag ref (`refs["wap_run"]`), or a time-travel snapshot (`VERSION AS OF` / `TIMESTAMP AS OF`) to locate one Manifest List (`snap-1003.avro`).
3. **Level 1 — Partition pruning (Manifest List):** Check partition predicates (`order_date = '2025-03-11'`) against each manifest's `partitions` summary (`min_partition_dt` / `max_partition_dt`), skipping non-overlapping manifests **without downloading them**.
4. **Level 2 — File & column-stat pruning (Manifest Files):** Read surviving manifests in parallel, drop `status = 'DELETED'` entries, apply partition equality and column `min`/`max`/`null_count`/`nan_count` bounds (`min_customer_id <= 700 AND max_customer_id >= 700`), and attach matching positional or equality deletes (`content = DELETES`) to build final `FileScanTask`s.

## Edge-Case Pruning Semantics (NULLs, NaNs, and String Truncation)

Iceberg's `InclusiveMetricsEvaluator` applies conservative bound arithmetic so manifest pruning never introduces false negatives.

> **Watch Out:** Non-sargable expressions like `CAST(order_ts AS STRING) LIKE '2025-03%'` or `customer_id + 1 = 701` disable both Level 1 partition inversion and Level 2 `[min, max]` pruning.

### How Iceberg Handles NULLs, NaNs, and Strings

- **`NULL` handling:** For `customer_id = 700`, `customer_id > 500`, or `IN (...)`, Iceberg prunes files where `null_value_counts == record_count`. For `IS NULL`, it skips files where `null_value_counts = 0`; for `IS NOT NULL`, it skips files where `null_value_counts == record_count`.
- **`NaN` handling (`FLOAT` / `DOUBLE`):** Because IEEE `NaN` breaks standard ordering, `nan_value_counts` is tracked separately so `WHERE score IS NaN` or `WHERE score > 0.9` prunes accurately without losing `NaN` rows.
- **Truncated string bounds:** With `'write.metadata.metrics.default' = 'truncate(16)'`, prefix filters (`LIKE 'ord-2025%'`) prune accurately, whereas suffix or substring filters (`LIKE '%999'`) cannot be pruned from manifest bounds.

## Level 3: Parquet Row-Group & Column Index Pruning (Inside Workers)

Once the coordinator dispatches surviving `FileScanTask`s, worker executors perform **Level 3** pruning inside each Parquet file.

### Three Nested Pruning Granularities

- **Worker-side skipping:** Executors inspect Parquet footer Row-Group `[min, max]` stats (`128 MB` Row Groups), Page-level Column Indexes (`~1 MB` pages), and optional Bloom filters.
- **End-to-end funnel:** Iceberg prunes across three nested layers—**Manifest -> File -> Row-Group/Page**—keeping Levels 1 and 2 inside compact Avro metadata.

## Worked Examples

Using `iceberg_metadata_tree`, let's execute the exact two-level pruning pipeline in SQL for snapshot `1003`, `partition_dt = DATE '2025-03-11'`, and `customer_id = 700`.

Sample rows from `iceberg_manifests` (referenced in Examples 2 & 3):

| manifest_id | status | file_path | partition_dt | record_count | file_size_mb | min_customer_id | max_customer_id | null_count_customer_id |
|---|---|---|---|---|---|---|---|---|
| `m-jan.avro` | `EXISTING` | `.../jan-1.parquet` | `2025-01-15` | 900,000 | 115.0 | 10 | 900 | 0 |
| `m-mar-a.avro` | `DELETED` | `.../d1.parquet` | `2025-03-10` | 500,000 | 64.0 | 100 | 999 | 0 |
| `m-mar-a.avro` | `ADDED` | `.../d2.parquet` | `2025-03-10` | 850,000 | 112.0 | 100 | 499 | 0 |
| `m-mar-a.avro` | `EXISTING` | `.../d3.parquet` | `2025-03-12` | 910,000 | 120.0 | 500 | 1200 | 0 |
| `m-mar-b.avro` | `ADDED` | `.../d4.parquet` | `2025-03-20` | 800,000 | 105.0 | 500 | 900 | 0 |
| `m-mar-c.avro` | `ADDED` | `.../d5.parquet` | `2025-03-11` | 210,000 | 28.0 | NULL | NULL | 210,000 |
| `m-mar-c.avro` | `ADDED` | `.../d6.parquet` | `2025-03-11` | 200,000 | 26.5 | 600 | 850 | 0 |

**Example 1: Basic — Level 1 Manifest List pruning**

*(Uses preloaded table(s) `iceberg_snapshots`, `iceberg_manifest_lists` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="iceberg_metadata_tree"
SELECT
  ml.manifest_id,
  ml.min_partition_dt,
  ml.max_partition_dt
FROM iceberg_snapshots s
INNER JOIN iceberg_manifest_lists ml
  ON ml.manifest_list_id = s.manifest_list_id
WHERE s.snapshot_id = 1003
  AND ml.content_type = 'DATA'
  AND ml.min_partition_dt <= DATE '2025-03-11'
  AND ml.max_partition_dt >= DATE '2025-03-11'
ORDER BY ml.manifest_id;
```

*Expected output:* Two manifest IDs (`m-mar-a.avro` covering `2025-03-01`..`2025-03-15` and `m-mar-c.avro` covering `2025-03-11`..`2025-03-11`).

*Step-by-step trace:*
1. `WHERE s.snapshot_id = 1003` resolves `manifest_list_id = 'snap-1003.avro'`.
2. Joining `iceberg_manifest_lists` yields the `3` manifests in snapshot `1003`: `m-jan.avro`, `m-mar-a.avro`, and `m-mar-c.avro` (`m-mar-b.avro` only belongs to `snap-1002.avro`).
3. The interval overlap check `min_partition_dt <= '2025-03-11' AND max_partition_dt >= '2025-03-11'` eliminates `m-jan.avro` (`2025-01-31 < 2025-03-11`) without ever opening `m-jan.avro`.

*Why this output happened:* Snapshot `1003` has `3` manifests, and Level 1 immediately skips `m-jan.avro` because `max_partition_dt` (`2025-01-31`) is before `2025-03-11`. Only `m-mar-a.avro` and `m-mar-c.avro` pass to Level 2.

**Example 2: Practical pipeline case — full two-level pruning down to the exact Parquet files**

*(Uses preloaded tables `iceberg_snapshots`, `iceberg_manifest_lists`, and `iceberg_manifests` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="iceberg_metadata_tree"
WITH level1_manifests AS (
  SELECT ml.manifest_id
  FROM iceberg_snapshots s
  INNER JOIN iceberg_manifest_lists ml
    ON ml.manifest_list_id = s.manifest_list_id
  WHERE s.snapshot_id = 1003
    AND ml.content_type = 'DATA'
    AND ml.min_partition_dt <= DATE '2025-03-11'
    AND ml.max_partition_dt >= DATE '2025-03-11'
)
SELECT
  m.manifest_id,
  m.file_path,
  m.record_count,
  m.file_size_mb
FROM iceberg_manifests m
INNER JOIN level1_manifests l1
  ON m.manifest_id = l1.manifest_id
WHERE m.status <> 'DELETED'
  AND m.partition_dt = DATE '2025-03-11'
  AND m.min_customer_id IS NOT NULL
  AND m.min_customer_id <= 700
  AND m.max_customer_id >= 700
ORDER BY m.file_path;
```

*Expected output:* Exactly one file: `m-mar-c.avro | s3://wh/orders/d6.parquet | 200000 | 26.5`.

*Step-by-step trace:*
1. `level1_manifests` passes `m-mar-a.avro` and `m-mar-c.avro` (`m-jan.avro` and `m-mar-b.avro` are excluded).
2. Joining `iceberg_manifests` inspects the `5` files inside those two manifests (`d1`, `d2`, `d3`, `d5`, `d6`).
3. `m.status <> 'DELETED'` drops `d1.parquet`; `m.partition_dt = DATE '2025-03-11'` drops `d2.parquet` (`03-10`) and `d3.parquet` (`03-12`).
4. `m.min_customer_id IS NOT NULL AND m.min_customer_id <= 700 AND m.max_customer_id >= 700` drops `d5.parquet` (all-NULL bounds) and keeps `d6.parquet` (`[600, 850]`), cutting scanned data from `564.5 MB` down to `26.5 MB`!

*Why this output happened:* Out of all `7` Parquet files in `iceberg_manifests`, Level 2 excludes `d1`–`d3` (wrong `partition_dt` or `DELETED`) and skips `d5.parquet` (all-NULL `customer_id`), returning **only `s3://wh/orders/d6.parquet` (`26.5 MB`)**!

**Example 3: Edge case — what happens when files are unsorted (`[1, 100000]` in every file)?**

*(Uses preloaded table `iceberg_manifests` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="iceberg_metadata_tree"
SELECT
  COUNT(*) AS active_files_in_table,
  SUM(CASE WHEN min_customer_id <= 700 AND max_customer_id >= 700 THEN 1 ELSE 0 END) AS files_matching_cust_700,
  ROUND(SUM(CASE WHEN min_customer_id <= 700 AND max_customer_id >= 700 THEN file_size_mb ELSE 0 END), 2) AS mb_scanned
FROM iceberg_manifests
WHERE status <> 'DELETED';
```

*Expected output:* `active_files_in_table = 6`, `files_matching_cust_700 = 4`, `mb_scanned = 366.50`.

*Step-by-step trace:*
1. `WHERE status <> 'DELETED'` keeps `6` active files (`jan-1`, `d2`, `d3`, `d4`, `d5`, `d6`).
2. Without a `partition_dt` filter, `min_customer_id <= 700 AND max_customer_id >= 700` matches `jan-1` (`[10, 900]`, `115.0 MB`), `d3` (`[500, 1200]`, `120.0 MB`), `d4` (`[500, 900]`, `105.0 MB`), and `d6` (`[600, 850]`, `26.5 MB`).
3. `d2` (`[100, 499]`) and `d5` (all `NULL`) are skipped, leaving `4` matching files totaling `366.50 MB`.

*Why this output happened:* Without a `partition_dt` filter, every file whose `[min_customer_id, max_customer_id]` interval spans `700` (`jan-1`, `d3`, `d4`, and `d6`) must be scanned (`4` of `6` active files, `366.5 MB`), whereas `d2` (`[100, 499]`) and `d5` (all `NULL`) are skipped. Sorting files by `(customer_id, partition_dt)` during compaction tightens `[min, max]` ranges so Level 2 prunes far more files!

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Relying on Level 2 min/max file pruning on unsorted streaming data where every Parquet file spans `[min_id = 1, max_id = 10_000_000]`, causing Iceberg to scan `100%` of files in the partition.
- ✅ **Right:** Configure `ALTER TABLE ... WRITE ORDERED BY (customer_id, order_ts)` for writers and schedule periodic `system.rewrite_data_files(strategy => 'sort')` compaction so each file holds tight, non-overlapping `[min, max]` ranges.
- ❌ **Wrong:** Placing a high-cardinality lookup column (like `trace_id` or `account_id`) past column position `100` in a wide table, where Iceberg stops inferring column stats by default (`write.metadata.metrics.max-inferred-column-defaults = 100`).
- ✅ **Right:** Explicitly set `'write.metadata.metrics.column.trace_id' = 'truncate(16)'` or `'full'` on critical filter columns in wide schemas.
- ❌ **Wrong:** Writing non-sargable predicates like `WHERE DATE_FORMAT(order_ts, 'yyyy-MM-dd') = '2025-03-11'` or `WHERE CAST(customer_id AS STRING) = '700'`, defeating both Level 1 partition pruning and Level 2 manifest stats.
- ✅ **Right:** Always filter on raw typed columns (`WHERE order_ts >= TIMESTAMP '2025-03-11 00:00:00' AND order_ts < TIMESTAMP '2025-03-12 00:00:00' AND customer_id = 700`) so Iceberg can invert transforms and prune bounds.

## When to Use & Comparisons

| Pruning Lever | What It Skips | Where It Runs | When It Fails |
|---|---|---|---|
| **Level 1 (Manifest List)** | Entire Manifest Avro files outside partition bounds | Query coordinator | Non-sargable predicate (`CAST(ts AS STRING) LIKE ...`) |
| **Level 2 (Manifest Stats)** | Individual Parquet data files outside `[min, max]` / `null_count` | Query coordinator | Unsorted columns (`[global_min, global_max]` per file) or column index > 100 |
| **Level 3 (Parquet Footer / Page Index)** | 128 MB Row Groups or 1 MB Pages inside surviving files | Worker executors | `SELECT *` or unsorted row groups within files |

**Rule of thumb:** Level 1 pruning is driven by **partitioning** (`days(order_ts)`), while Level 2 pruning is driven by **sort order / clustering** (`WRITE ORDERED BY`). Combine coarse time partitioning (`days` or `months`) with sorted clustering on your top 1–2 filter keys for sub-second scans on terabyte tables.

## Key Takeaways

- Iceberg query planning is two-level in metadata: **Manifest List** prunes whole manifests by partition bounds, then **Manifest Files** prune individual Parquet files by `field_id`-keyed `min`/`max`, `null_count`, and `nan_count`.
- Neither level ever runs `S3 ListObjectsV2`; planning latency scales with metadata size, not partition or directory count.
- All-NULL files (`null_value_counts == record_count`) are safely skipped on equality/range filters (`col = 700`), while `WHERE col IS NULL` reads only files with `null_value_counts > 0`.
- Level 2 skipping only shines when files are sorted or Z-ordered on filter keys—unsorted files produce wide, overlapping `[min, max]` ranges.
- Keep predicates sargable and explicitly enable column metrics past column `100` in wide schemas.
