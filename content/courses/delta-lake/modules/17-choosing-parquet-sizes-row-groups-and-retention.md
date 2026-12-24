---
id: dl-choosing-parquet-sizes-row-groups-and-retention
moduleId: mod-8
order: 2
title: Choosing Parquet Sizes, Row-Group Targets & Retention Policies
estimatedMinutes: 15
tags: [Parquet Tuning, Row Group Size, Retention Policies, Cost Optimization, Best Practices]
---

## Production Sizing Playbook for Parquet, Row Groups & Retention

Every Parquet and Delta tuning knob balances four competing forces: **data-skipping precision**, **S3 API & `_delta_log` metadata overhead**, **executor memory**, and **cloud storage spend**.

> **Key Idea:** Mismatched defaults—like `1 GB` Row Groups inside a `128 MB` file or `30-day VACUUM` on hourly staging tables—trigger OOM crashes or multiply monthly cloud bills.

This playbook consolidates battle-tested production numbers for **Delta target file sizes**, **Parquet Row Group and Page sizes**, **compression codecs**, and **tiered Bronze/Silver/Gold retention policies**, backed by S3 request cost math.

```diagram title="Production Sizing Hierarchy (Delta Lake + Apache Parquet)"
[Delta Table File: 128 MB - 512 MB (up to 1 GB on >10 TB tables)]
  └── [Parquet Row Group: 128 MB (512K - 1M rows, 1-4 per file)]
        └── [Parquet Page: ~1 MB (RLE_DICT / DELTA + ZSTD Level 1-3)]
  └── [_delta_log: Checkpoint every 10 commits, Log 30d, Vacuum 7d]
```

## Aligning Delta File Size, Row Groups, and Pages

Notice how the three physical tiers nest inside one another:

1. **Delta Target File Size (`delta.targetFileSize`, 128 MB – 512 MB):** Controls how many files `_delta_log` tracks, how many S3 Footer `GET`s a scan pays, and how many parallel Spark/Trino tasks read the table. On smaller tables (<100 GB), `64–128 MB` ensures enough files to keep a 32-core cluster busy; on massive >10 TB tables, `512 MB–1 GB` prevents `_delta_log` from swelling past millions of file entries.
2. **Parquet Row Group Size (`parquet.block.size`, 128 MB):** Must be **less than or equal to** `delta.targetFileSize`. Why? A writer buffers one Row Group in executor RAM before transposing columns and flushing. Setting `parquet.block.size = 1 GB` inside a `128 MB` file wastes heap memory buffering rows and still only produces one `128 MB` Row Group; conversely, setting `128 MB` Row Groups inside a `256–512 MB` file yields `2–4` crisp Row Groups per file with compact Footers and high dictionary/ZSTD ratios.
3. **Parquet Page Size (`parquet.page.size`, 1 MB):** Balances ~1 MB v2 Page Index skipping against per-page header overhead and ZSTD window efficiency.

## Master Sizing & Policy Reference Matrix

| Parameter | Production Target | If Too Small (< Target) | If Too Large (> Target) |
| :--- | :--- | :--- | :--- |
| **`delta.targetFileSize`** | **128 MB – 512 MB** *(1 GB on >10 TB)* | High S3 `GET` API cost & `_delta_log` bloat | Poor read parallelism; huge rewrite cost without DVs |
| **Parquet Row Group (`block.size`)** | **128 MB** *(512K–1M rows)* | Bloated Footer, weak dictionary/ZSTD ratios | Writer executor OOM buffering columns in RAM |
| **Parquet Page (`page.size`)** | **1 MB** *(Dict cap 1 MB)* | Excessive page headers & seek fragmentation | Coarse v2 Page Index skipping |
| **Compression Codec** | **`ZSTD` (Level 1–3)** | `NONE` wastes 3–5x S3 & network bytes | `GZIP` burns 3–5x more scan CPU |
| **`deletedFileRetentionDuration`** | **7 days (`168 hours`)** *(prod)* | Breaks concurrent readers, clones, Time Travel | 5x–20x S3 storage bloat from dead files |
| **`logRetentionDuration`** | **30 days** *(always `>=` Vacuum)* | Loses `DESCRIBE HISTORY` & Time Travel logs | Negligible (KBs/MBs of JSON) |
| **`checkpointInterval`** | **10 commits** | Frequent checkpoint write overhead | Slow reader log replay across hundreds of JSONs |

## Tiered Retention Strategy (Medallion Architecture)

Applying one retention policy across every table wastes money on staging tables while risking compliance gaps on Gold tables:

- **Bronze (Raw Append-Only):** `'delta.appendOnly' = 'true'`, `VACUUM` 7–14 days (minimal churn since appends rarely emit `remove` tombstones except `OPTIMIZE`), `logRetention` 30–90 days for lineage.
- **Staging / Ephemeral Scratch:** Rewritten hourly via `CREATE OR REPLACE` or `INSERT OVERWRITE` with zero downstream Time Travel/clones → set `deletedFileRetentionDuration = 'interval 24 hours'` and `logRetentionDuration = 'interval 7 days'` to cut zombie S3 storage 7x!
- **Silver (CDC `MERGE` + CDF):** `168 hours` (7 days) `VACUUM` + `30 days` log + Deletion Vectors + weekly/daily `OPTIMIZE`.
- **Gold (BI Serving / Regulated):** `168–336 hours` (7–14 days) `VACUUM` + `30–90 days` log (or `DEEP CLONE` monthly snapshots for long-term compliance).

## Worked Examples

Let's inspect `delta_troubleshooting_metrics` (`partition_diagnostics`) and `delta_commands_catalog` (`delta_table_properties`) to quantify S3 API costs, Row Group counts, and retention alignment.

**Sample Input (`partition_diagnostics`):**

| `partition_strategy` | `partition_count` | `total_files` | `total_gb` | `avg_file_mb` |
| :--- | :--- | :--- | :--- | :--- |
| `Over-partitioned (date + user_id)` | `450000` | `1800000` | `3600.0` | `2.0` |
| `Coarse partition (date only)` | `365` | `14600` | `3600.0` | `252.0` |
| `Liquid Clustered (no Hive dirs)` | `1` | `14400` | `3600.0` | `256.0` |

**Example 1: Estimating Optimal File Count, Row Groups & S3 `GET` API Cost**

*(Uses preloaded table `partition_diagnostics` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="delta_troubleshooting_metrics"
SELECT
  partition_strategy,
  total_gb,
  avg_file_mb,
  total_files,
  ROUND((total_gb * 1024.0) / 128.0, 0) AS ideal_128mb_row_groups,
  ROUND(total_files * 0.000004, 2) AS est_s3_get_cost_per_scan_usd,
  ROUND(total_files * 0.004, 2) AS est_cost_per_1k_scans_usd
FROM partition_diagnostics
ORDER BY total_files DESC;
```

**Expected Output:**

| `partition_strategy` | `total_gb` | `avg_file_mb` | `total_files` | `ideal_128mb_row_groups` | `est_s3_get_cost_per_scan_usd` | `est_cost_per_1k_scans_usd` |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `Over-partitioned (date + user_id)` | `3600.0` | `2.0` | `1800000` | `28800` | `7.20` | `7200.00` |
| `Coarse partition (date only)` | `3600.0` | `252.0` | `14600` | `28800` | `0.06` | `58.40` |
| `Liquid Clustered (no Hive dirs)` | `3600.0` | `256.0` | `14400` | `28800` | `0.06` | `57.60` |

*(Note: Modeling ~10 range `GET` requests per file at `$0.0004` per 1,000 S3 `GET`s gives `10 × $0.0000004 = $0.000004` per file—so one full scan costs **`$7.20`** on `1,800,000` files vs **`$0.06`** on `14,400` files, or **`$7,200.00`** vs **`$57.60`** per 1,000 full scans. Even at 1 `GET` per file, over-partitioning multiplies S3 API cost and latency by `125x`.)*

**Step-by-step trace:**

1. A `3.6 TB` (`3,686,400 MB`) table divides cleanly into `28,800` ideal `128 MB` Row Groups (`3,686,400 / 128`).
2. With `256 MB` files (`Liquid Clustered`), each Parquet file holds **2 Row Groups** (`28,800 / 2 = 14,400` files), keeping Footer size small while allowing `28,800` parallel scan splits across a large cluster.
3. With `2.0 MB` over-partitioned files, `total_files` explodes to `1,800,000`—multiplying S3 `GET` API overhead **`125x`** (`$7.20` vs `$0.06` per full scan; `$7,200.00` vs `$57.60` per 1,000 scans) and drowning query planners in HTTP handshakes.

**Example 2: Verifying Retention Safety Margin (`logRetention >= deletedFileRetention`)**

*(Uses preloaded table `delta_table_properties` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="delta_commands_catalog"
SELECT
  MAX(CASE WHEN prop_key = 'delta.logRetentionDuration' THEN prop_value END) AS log_retention,
  MAX(CASE WHEN prop_key = 'delta.deletedFileRetentionDuration' THEN prop_value END) AS vacuum_retention,
  MAX(CASE WHEN prop_key = 'delta.targetFileSize' THEN CAST(CAST(prop_value AS BIGINT) / (1024*1024) AS VARCHAR) || ' MB' END) AS target_file_mb
FROM delta_table_properties;
```

**Expected Output:**

| `log_retention` | `vacuum_retention` | `target_file_mb` |
| :--- | :--- | :--- |
| `interval 30 days` | `interval 7 days` | `128 MB` |

**Step-by-step trace:**

1. Conditional `MAX(CASE WHEN ...)` pivots key-value rows from `delta_table_properties` into a single compliance audit row.
2. `log_retention` (`30 days`) `>=` `vacuum_retention` (`7 days`), guaranteeing that `_delta_log` commits never vanish before the underlying Parquet files are vacuumed.
3. `target_file_mb = '128 MB'` matches a single 128 MB Row Group cleanly.

**Example 3: Applying Full Production Parquet + Delta Defaults (Reference)**

```sql reference="Production Gold Table Configuration Template"
CREATE TABLE gold.fct_transactions (
  transaction_id STRING NOT NULL,
  event_date DATE NOT NULL,
  tenant_id BIGINT NOT NULL,
  amount_cents BIGINT NOT NULL
)
USING DELTA
CLUSTER BY (event_date, tenant_id)
TBLPROPERTIES (
  'delta.targetFileSize' = '268435456',              -- 256 MB files (2x 128 MB Row Groups)
  'delta.enableDeletionVectors' = 'true',
  'delta.enableChangeDataFeed' = 'true',
  'delta.columnMapping.mode' = 'name',
  'delta.deletedFileRetentionDuration' = 'interval 7 days',
  'delta.logRetentionDuration' = 'interval 30 days',
  'delta.autoOptimize.optimizeWrite' = 'true',
  'delta.autoOptimize.autoCompact' = 'true'
);
```

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Setting `spark.sql.parquet.block.size` (Row Group size) to `1 GB` while `delta.targetFileSize` is `128 MB`—or setting Row Groups to `4 MB` on `512 MB` files.
  - Why it fails: A `1 GB` Row Group never fits inside a `128 MB` file and spikes writer heap OOM risk; `4 MB` Row Groups create 128 Row Groups per file, bloating Footers and breaking ZSTD/dictionary ratios.
- ✅ **Right:** Keep Parquet Row Group size at **128 MB** and set `delta.targetFileSize` between **128 MB and 512 MB** (1–4 Row Groups per file).
- ❌ **Wrong:** Applying a uniform `30-day` `deletedFileRetentionDuration` on an hourly-overwritten staging table.
  - Why it fails: Overwriting 500 GB every hour with 30-day retention accumulates `24 × 30 × 500 GB = 360 TB` of dead staging files on S3 before `VACUUM` deletes a single byte!
- ✅ **Right:** Tier retention by churn and SLA: **24 hours** on ephemeral staging/scratch tables (with zero long readers/clones), **7 days** on standard Silver/Gold, and **14–30 days** (or `DEEP CLONE`) on regulated audit tables.
- ❌ **Wrong:** Tuning `targetFileSize` to `1 GB` on a small 20 GB Gold table read by a 64-core BI cluster.
  - Why it fails: `20 GB / 1 GB = 20 files`—leaving 44 out of 64 cluster cores idle on full-table scans unless Row Groups split cleanly!
- ✅ **Right:** Scale `targetFileSize` to table footprint: **64–128 MB** (<100 GB), **128–256 MB** (100 GB–10 TB), and **512 MB–1 GB** (>10 TB).

## When to Use & Comparisons

| Table Footprint | Recommended `targetFileSize` | Recommended Row Group | Recommended Layout & Features |
| :--- | :--- | :--- | :--- |
| **< 100 GB** | `64 MB – 128 MB` | `64 MB – 128 MB` | `CLUSTER BY` (no Hive partitions), `ZSTD`, `optimizeWrite` |
| **100 GB – 10 TB** | `128 MB – 256 MB` | `128 MB` | `CLUSTER BY` + `Deletion Vectors` + `ZSTD` + `autoCompact` |
| **> 10 TB** | `512 MB – 1 GB` | `128 MB` (4–8 RGs/file) | `CLUSTER BY` (or coarse date partition + `ZORDER`) + `Deletion Vectors` + V2 Checkpoints |

**Decision Rules of Thumb:**

- Keep **`128 MB` Row Groups**, **`1 MB` Pages**, and **`ZSTD` (Level 1–3)** as your baseline Parquet constants across 95% of tables.
- Always enforce **`logRetentionDuration >= deletedFileRetentionDuration`** (`30d` log / `7d` vacuum is the universal starting point).
- Audit high-churn tables monthly: `S3 total bucket size / DESCRIBE DETAIL sizeInBytes > 3x` signals overdue `VACUUM` or overly long `deletedFileRetentionDuration`.

## Key Takeaways

- Standardize on **128 MB Parquet Row Groups**, **1 MB Pages**, **`ZSTD` compression**, and **128–512 MB Delta target files** (`64–128 MB` for <100 GB, `512 MB–1 GB` for >10 TB).
- Keep Parquet Row Group size `<=` `delta.targetFileSize` (ideally 1–4 Row Groups per file) to balance writer memory, Footer size, and parallel task splitting.
- Tier **`deletedFileRetentionDuration`** by workload churn: **24 hours** for hourly-overwritten scratch tables, **7 days (`168 hours`)** for standard Silver/Gold, and **14–30 days** for audit/ML tables.
- Always keep **`delta.logRetentionDuration >= delta.deletedFileRetentionDuration`** so commit logs never expire before un-vacuumed Parquet files.
- Combining **Liquid Clustering (`CLUSTER BY`)**, **Deletion Vectors**, **`optimizeWrite`/`autoCompact`**, and scheduled **`OPTIMIZE` + `VACUUM`** prevents 90% of production Lakehouse cost and latency incidents.
