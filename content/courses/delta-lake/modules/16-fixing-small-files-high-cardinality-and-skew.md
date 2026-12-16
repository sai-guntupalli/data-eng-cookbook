---
id: dl-fixing-small-files-high-cardinality-and-skew
moduleId: mod-8
order: 1
title: Fixing Small Files, High-Cardinality Partitions & Skewed Writers
estimatedMinutes: 16
tags: [Troubleshooting, Small Files, High Cardinality, Skew, optimizeWrite]
---

## Diagnosing & Fixing Physical Delta File-Layout Pathologies

Nine out of ten production Delta Lake performance incidents are not query-engine bugs—they are **physical file-layout pathologies** created silently by upstream writers:
1. **The Small-Files Problem:** A Structured Streaming micro-batch job committing every 30 seconds across 200 Spark shuffle partitions creates `400` 1 MB Parquet files per minute—over 500,000 tiny files in a single day. Queries spend 4 minutes issuing S3 `GET` footer requests before processing a single row.
2. **High-Cardinality Partition Explosion:** Partitioning by `user_id` or `(date, hour, country)` explodes directory counts past 100,000, bloating `_delta_log` checkpoints and trapping data in sub-megabyte files that `OPTIMIZE` cannot merge across partition boundaries.
3. **Skewed Writers:** Partitioning or repartitioning by `region` sends 90% of rows (`region=US`) to Task `0`, which takes 410 seconds to write a single 2.4 GB Parquet file while 99 other tasks finish in 5 seconds—causing executor OOMs and straggler bottlenecks.

Diagnosing these three pathologies quickly using `DESCRIBE DETAIL` and Spark task telemetry—and fixing them with `optimizeWrite`, `autoCompact`, `maxRecordsPerFile`, and Liquid Clustering—is core senior Data Engineering craft.

```diagram title="Diagnosing and Fixing the 3 Delta Layout Pathologies"
Symptom: Queries stall on S3 GETs / planning, or 1 task hangs 10x
 ├── Cause 1: Small Files (<32 MB)   ─▶ optimizeWrite + autoCompact
 ├── Cause 2: >10K Partition Dirs    ─▶ Drop dirs -> CLUSTER BY
 └── Cause 3: 1 Task writes GBs      ─▶ optimizeWrite + maxRecords
```

## Small-Files Problem (`optimizeWrite` vs `autoCompact` vs Scheduled `OPTIMIZE`)

When Spark writes a DataFrame with 200 partitions into a Delta table partitioned by `dt`, each task writes at least one file per `dt` it touches—generating up to `200 × num_dates` tiny files per commit!
- **`delta.autoOptimize.optimizeWrite = true` (Pre-Write Adaptive Shuffle):** Before writing Parquet files, Spark inserts an adaptive shuffle/coalesce stage that dynamically bin-packs partitions in memory toward ~128 MB per task—fixing **both** small files *and* writer skew in one pass at write time!
- **`delta.autoOptimize.autoCompact = true` (Post-Write Mini-`OPTIMIZE`):** Immediately after a write commits, if a partition accumulated too many small files across multiple streaming micro-batches, Delta runs a quick background `OPTIMIZE` targeting ~128 MB files without failing the main write if compaction conflicts via OCC.
- **Scheduled `OPTIMIZE`:** Off-peak batch compaction targeting `delta.targetFileSize` (128–512 MB) and applying `CLUSTER BY` / `ZORDER BY`.

## High-Cardinality Partition Explosion

Why is `PARTITIONED BY (dt, user_id)` fatal? Because `user_id` has millions of distinct values, every batch creates thousands of new folders and `add` entries in `_delta_log`. Even worse, `OPTIMIZE` **only compacts files inside the same partition directory**—so 1 MB files sitting in 450,000 separate folders can never be merged together! The only real cure is migrating off high-cardinality `PARTITIONED BY` directories onto **Liquid Clustering (`CLUSTER BY`)** (or coarse `date`/`month` partitions).

## Writer Task Skew & `maxRecordsPerFile`

When one key (`region = 'US'` or `tenant_id = 1`) dominates 90% of a batch, a hash partition (`repartition("region")`) routes 18.5M rows to Task `0` while Task `3` gets 220K rows:
- **Symptom:** Spark UI shows `max duration = 410s` vs `median = 11s`, and `DESCRIBE DETAIL` or S3 shows one huge 2.4 GB file next to 28 MB files.
- **Fix 1 (`optimizeWrite = true`):** Splits skewed partition keys across multiple balanced writer tasks automatically using Spark AQE-style sub-partition sizing.
- **Fix 2 (`maxRecordsPerFile`):** Passing `.option("maxRecordsPerFile", 2_000_000)` tells the single writer task to roll over to a new Parquet file every 2M rows (~256 MB), preventing giant un-splittable multi-GB files without an extra shuffle.
- **Fix 3 (`repartition(N)` on unpartitioned/Liquid tables):** Uniformly spreads rows round-robin across `N` tasks (`N ≈ total_mb / 128`) before writing.

## Worked Examples

Let's diagnose real telemetry in `delta_troubleshooting_metrics` (`partition_diagnostics` and `writer_task_skew`).

**Sample Input (`partition_diagnostics` & `writer_task_skew`):**

*`partition_diagnostics` (3.6 TB table across 3 strategies):*
- `Over-partitioned (date + user_id)`: `450,000` partitions, `1,800,000` files, `2.0 MB` avg, `450,000` `LIST` calls
- `Coarse partition (date only)`: `365` partitions, `14,600` files, `252.0 MB` avg, `365` `LIST` calls
- `Liquid Clustered (no Hive dirs)`: `1` root folder, `14,400` files, `256.0 MB` avg, `1` `LIST` call

*`writer_task_skew`:* Task `0` (`region=US`: `18.5M` rows, `410s`, `2400 MB`), Task `1` (`EU`: `1.2M` rows, `18s`, `155 MB`), Task `2` (`APAC`: `650K` rows, `11s`, `84 MB`), Task `3` (`LATAM`: `220K` rows, `5s`, `28 MB`).

**Example 1: Quantifying Small-File & Partition Explosion Overhead**

*(Uses preloaded table `partition_diagnostics` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="delta_troubleshooting_metrics"
SELECT
  partition_strategy,
  partition_count,
  total_files,
  avg_file_mb,
  list_calls_per_query,
  ROUND(total_files * 1.0 / partition_count, 1) AS files_per_partition
FROM partition_diagnostics
ORDER BY total_files DESC;
```

**Expected Output:**

| `partition_strategy` | `partition_count` | `total_files` | `avg_file_mb` | `list_calls_per_query` | `files_per_partition` |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `Over-partitioned (date + user_id)` | `450000` | `1800000` | `2.0` | `450000` | `4.0` |
| `Coarse partition (date only)` | `365` | `14600` | `252.0` | `365` | `40.0` |
| `Liquid Clustered (no Hive dirs)` | `1` | `14400` | `256.0` | `1` | `14400.0` |

**Step-by-step trace:**
1. All three strategies hold the exact same `3.6 TB` of data (`3,600 GB`).
2. `Over-partitioned (date + user_id)` traps `4.0` tiny `2.0 MB` files inside each of `450,000` partition folders—creating **`1,800,000` files** (`125x` more files than Liquid Clustering!). Even if you run `OPTIMIZE`, each folder only merges its 4 files into one `8 MB` file!
3. `Coarse partition (date only)` drops file count 123x (`14,600` files, `252 MB` average), while `Liquid Clustered` eliminates partition directories altogether (`14,400` balanced `256 MB` files and fast `_delta_log` pruning).

**Example 2: Detecting Writer Task Skew Before It Hits Production**

*(Uses preloaded table `writer_task_skew` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="delta_troubleshooting_metrics"
WITH stats AS (
  SELECT
    AVG(duration_sec) AS avg_sec,
    MAX(duration_sec) AS max_sec,
    SUM(output_file_mb) AS total_mb
  FROM writer_task_skew
)
SELECT
  w.task_id,
  w.partition_key,
  w.rows_written,
  w.duration_sec,
  w.output_file_mb,
  ROUND(w.output_file_mb * 100.0 / s.total_mb, 1) AS pct_of_bytes,
  ROUND(s.max_sec / s.avg_sec, 1) AS skew_factor
FROM writer_task_skew w
CROSS JOIN stats s
ORDER BY w.duration_sec DESC;
```

**Expected Output:**

| `task_id` | `partition_key` | `rows_written` | `duration_sec` | `output_file_mb` | `pct_of_bytes` | `skew_factor` |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `0` | `region=US` | `18500000` | `410.0` | `2400.0` | `90.0` | `3.7` |
| `1` | `region=EU` | `1200000` | `18.0` | `155.0` | `5.8` | `3.7` |
| `2` | `APAC` | `650000` | `11.0` | `84.0` | `3.1` | `3.7` |
| `3` | `LATAM` | `220000` | `5.0` | `28.0` | `1.1` | `3.7` |

*(Note: `partition_key` values are `'region=US'`, `'region=EU'`, `'region=APAC'`, `'region=LATAM'`.)*

**Step-by-step trace:**
1. The `stats` CTE computes `total_mb = 2667.0 MB`, `avg_sec = 111.0s`, and `max_sec = 410.0s`, giving a stage-wide `skew_factor = 3.7x` (`410 / 111`, and **`82x`** slower than the fastest task at `5.0s`!).
2. Task `0` (`region=US`) writes `90.0%` of the entire stage's bytes (`2,400 MB`) into a single giant 2.4 GB file while Tasks `1–3` sit idle waiting for Task `0` to finish for `392` seconds.
3. Enabling `optimizeWrite` (which splits `US` across multiple ~128 MB writer tasks) or switching from `PARTITIONED BY (region)` to `CLUSTER BY (region, event_date)` eliminates both the 410s straggler and the oversized 2.4 GB file.

**Example 3: Fixing Writer Skew & Small Files in PySpark + Delta (Reference)**

```python reference="Fixing Writer Skew and Small Files in PySpark + Delta"
# 1. Enable optimizeWrite so Spark dynamically rebalances skew before Parquet write
spark.conf.set("spark.databricks.delta.optimizeWrite.enabled", "true")
spark.conf.set("spark.databricks.delta.autoCompact.enabled", "true")

# 2. Cap single-task file size & break partition skew on Liquid/unpartitioned writes
(df.repartition(64)
   .write
   .format("delta")
   .option("maxRecordsPerFile", 2_000_000)
   .mode("append")
   .saveAsTable("silver.events"))
```

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Running `.coalesce(1)` before `.write.format("delta")` to "fix small files."
  - Why it fails: `.coalesce(1)` collapses the entire upstream stage onto **one single CPU core**, destroying write parallelism, stalling 99% of your cluster, and triggering executor OutOfMemory crashes on datasets >2–5 GB!
- ✅ **Right:** Enable **`delta.autoOptimize.optimizeWrite`** (parallel adaptive shuffle) or `.repartition(N)` where `N = CEIL(estimated_output_mb / 128)`, paired with **`autoCompact`** or scheduled **`OPTIMIZE`**.
- ❌ **Wrong:** Partitioning a table by `country` or `tenant_id` when the top 1% of keys generate 90% of rows (`region=US` skew) and the bottom 90% generate <1 MB per day.
  - Why it fails: Huge keys create slow 2+ GB straggler tasks while tail keys create thousands of <1 MB files—the worst of both worlds!
- ✅ **Right:** Replace skewed `PARTITIONED BY` keys with **Liquid Clustering (`CLUSTER BY (region, event_date)`)**, which packs tail keys into shared 128–256 MB files and splits `US` cleanly across balanced files.
- ❌ **Wrong:** Running `OPTIMIZE` blindly without checking `DESCRIBE DETAIL` or forgetting that `autoCompact` skips partitions with too few small files.
  - Why it fails: Without telemetry (`numFiles`, `sizeInBytes / numFiles`), teams either waste compute running `OPTIMIZE` on already-256 MB tables or ignore a 2 MB-average streaming table for months.
- ✅ **Right:** Monitor `avg_file_mb = sizeInBytes / (numFiles * 1024 * 1024)` via `DESCRIBE DETAIL`—alert whenever `avg_file_mb < 32 MB` or `numFiles > 50,000` on moderate tables.

## When to Use & Comparisons

| Remediation Tool | Fixes Small Files? | Fixes Writer Skew? | Extra Compute Cost | Best Deployment |
| :--- | :--- | :--- | :--- | :--- |
| **`optimizeWrite = true`** | **Yes** (per batch) | **Yes** (rebalances heavy keys) | Low (1 pre-write adaptive shuffle) | Enable on streaming & skewed Silver/Gold tables |
| **`autoCompact = true`** | **Yes** (across batches) | No (runs post-commit) | Low–Medium | Continuous 1–5 min streaming ingestion tables |
| **Scheduled `OPTIMIZE`** | **Yes** (plus clustering) | Repairs read skew afterward | Controlled off-peak batch | Daily/weekly Gold & Silver maintenance |
| **`maxRecordsPerFile`** | No (only caps max size) | **Partially** (splits giant files, not task CPU time) | Zero (no shuffle) | Quick guardrail against >1 GB single-task files |

**Decision Rules of Thumb:**
- If `avg_file_mb < 32 MB`, turn on **`optimizeWrite` + `autoCompact`** (or schedule nightly `OPTIMIZE`).
- If `partition_count > 10,000` or `avg_partition_mb < 1,000 MB`, migrate off `PARTITIONED BY` to **`CLUSTER BY`** (Liquid Clustering).
- If `max(task_duration) / median(task_duration) > 3x` during writes, enable **`optimizeWrite`** and remove forced single-key `repartition(col)` before write.

## Key Takeaways

- Always inspect **`DESCRIBE DETAIL`** (`numFiles`, `sizeInBytes`) and Spark task duration ratios (`max / avg`) to separate **small-file bloat**, **partition explosion**, and **writer skew**.
- High-cardinality `PARTITIONED BY` columns (`user_id`, `hour`) trap tiny files inside millions of folders where `OPTIMIZE` cannot merge them—replace them with **Liquid Clustering (`CLUSTER BY`)**.
- Never use **`.coalesce(1)`** on large writes; use **`optimizeWrite`** (adaptive parallel bin-packing) + **`maxRecordsPerFile`** to prevent both tiny files and 2 GB+ straggler tasks.
- Pair **`autoCompact`** (for streaming micro-batches) with scheduled **`OPTIMIZE`** to keep average file sizes comfortably inside the 128–512 MB sweet spot.
- Skewed partition keys (`region=US` holding 90% of rows) cause multi-minute writer stalls—Liquid Clustering splits hot keys and packs cold keys automatically.
