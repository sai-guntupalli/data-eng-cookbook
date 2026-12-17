---
id: ice-14-compaction-and-orphan-cleanup
moduleId: mod-7
order: 1
title: "Compaction (Bin-Packing vs Sorting) & Orphan File Cleanup"
estimatedMinutes: 15
tags: [Compaction, Bin-Packing, Sorting, Orphan Files, Small Files]
linkedChallengeIds: [lh-ch-2]
---

## Fixing Small Files and Zombie Objects with Compaction and Orphan Cleanup

Streaming writers and micro-batch Spark jobs steadily accumulate tiny `1–10 MB` Parquet files, Merge-on-Read (MoR) delete markers, and uncommitted zombie objects from crashed executors. Apache Iceberg addresses these distinct storage-hygiene problems using `system.rewrite_data_files` for compaction and `system.remove_orphan_files` for zombie garbage collection.

> **Key Idea:** Compaction rewrites committed data and delete files into optimal layouts without removing history, whereas orphan cleanup deletes uncommitted files referenced by no snapshot.

### Why Small Files and Zombie Objects Hurt Performance

- **Small-File Planning & I/O Tax:** Streaming engines (Flink, Kafka Connect) and frequent micro-batches write hundreds of `1–10 MB` files hourly. Reading `50,000` tiny files wastes minutes opening Parquet footers, triggers thousands of S3 `GET` requests, and balloons Spark/Trino coordinator heap memory (`FileScanTask` objects).
- **Uncommitted Zombie Objects:** Crashed executors or spot-instance preemptions leave behind **uncommitted zombie Parquet files** on S3 that belong to *no snapshot at all*.

```diagram title="Compaction vs Snapshot Expiration vs Orphan Cleanup"
[100 small files + deletes] ──▶ rewrite_data_files ──▶ [4 x 256MB]
                                   │
                                   ▼ (old files stay in old snapshots)
[Expired snapshots]    ──▶ expire_snapshots    ──▶ Deletes old files
[Crashed-task zombies] ──▶ remove_orphan_files ──▶ Deletes (>72h)
```

## Inside `system.rewrite_data_files` (File Groups, `binpack` vs `sort` vs `zorder`)

`rewrite_data_files` does **not** blindly rewrite an entire table. Instead, the planner inspects metadata and groups only qualifying fragments by partition before rewriting them in parallel.

### File Group Planning & Candidate Selection

- **Partition Grouping:** The planner scans `.files` metadata and groups candidate files by partition (respecting `where => ...`) into **file groups** (`max-file-group-size-bytes`, default `100 GB`).
- **Skipping Healthy Files:** Healthy target-sized files are skipped automatically unless they exceed delete thresholds (`delete-file-threshold` or `delete-ratio-threshold`) or `rewrite-all => 'true'` is set.
- **Candidate Criteria:** A file qualifies if it is smaller than `min-file-size-bytes` (`0.75 * target`), larger than `max-file-size-bytes` (`1.8 * target`), or carries attached delete files.

### Compaction Strategies: `binpack` vs. `sort` vs. `zorder`

- **`binpack` (Fastest, Lowest CPU):** Concatenates small files—and folds attached positional or equality deletes—into clean `128–512 MB` Parquet files without a global shuffle or sort. Ideal every `30–60 minutes` on hot streaming partitions.
- **`sort` / `zorder` (Maximum Read Pruning):** Shuffles and sorts rows across the file group (via `sort_order => 'customer_id ASC NULLS LAST, event_ts ASC'` or Z-order space-filling curves across 2–3 filter columns). Tightens Parquet and manifest `[min, max]` ranges so Level 2 planning skips up to `95%+` of files! Best scheduled nightly on settled partitions.

### Production Resilience Options

- **`partial-progress.enabled => 'true'`:** Commits completed file groups incrementally (up to `partial-progress.max-commits`, default `10`) so an executor failure or OCC conflict after 2 hours never loses already-compacted partitions.
- **`max-concurrent-file-group-rewrites`:** Caps concurrent partition rewrites so background compaction does not starve production BI clusters.

## Orphan File Cleanup (`system.remove_orphan_files`) & Path Normalization Safety

A critical distinction separates snapshot expiration from orphan cleanup: **`expire_snapshots` only deletes files referenced by expired snapshots.** If a Spark task crashed mid-write before committing, its staging Parquet file sits in `s3://wh/events/data/` with **zero references in any snapshot**, so `expire_snapshots` will never touch it.

> **Watch Out:** Never run `remove_orphan_files` aggressively on a live table without a generous grace window and URI normalization—an unsafe run can delete active uncommitted data or even live table files!

### How `remove_orphan_files` Works

1. Reads **every live snapshot, branch, tag, and metadata/manifest file** across `metadata.json` to assemble the complete set of valid referenced paths.
2. Lists the table's storage location (`S3 ListObjectsV2`).
3. Deletes any unreferenced object whose `lastModified` timestamp is older than `older_than` (default `3 days ago`).

### Critical Safety Traps

- **In-Flight Writer Race:** Never set `older_than` closer than `24–72 hours` to `now()`, or you risk deleting Parquet files actively being written by a running streaming or batch job that has not committed yet.
- **URI Scheme Mismatch (`s3://` vs `s3a://`):** If Spark wrote manifests using `s3a://bucket/wh/...` while `remove_orphan_files` lists `s3://bucket/wh/...`, naive string comparison treats **every live file in the table as an orphan**! Always preview with `dry_run => true` and set `equal_schemes => map('s3a', 's3')` when engines mix URI schemes.

## Worked Examples

Using `maintenance_lifecycle` (`compaction_files` and `storage_objects`), let's plan partition compaction and safely classify which storage objects `remove_orphan_files` may delete.

Sample input table `compaction_files`:

| partition_key | file_id | file_size_mb | record_count | delete_file_count |
|---|---|---|---|---|
| `dt=2025-03-10` | `f1` | 8.0 | 64,000 | 0 |
| `dt=2025-03-10` | `f2` | 12.0 | 96,000 | 0 |
| `dt=2025-03-10` | `f3` | 16.0 | 128,000 | 1 |
| `dt=2025-03-10` | `f4` | 256.0 | 2,000,000 | 0 |
| `dt=2025-03-11` | `f5` | 14.0 | 110,000 | 0 |
| `dt=2025-03-11` | `f6` | 240.0 | 1,900,000 | 0 |

**Example 1: Basic — planning bin-pack compaction per partition (`target = 128 MB`, `small < 32 MB`)**

*(Uses preloaded table `compaction_files` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="maintenance_lifecycle"
WITH candidates AS (
  SELECT *
  FROM compaction_files
  WHERE file_size_mb < 32.0 OR delete_file_count > 0
)
SELECT
  partition_key,
  COUNT(*) AS files_to_compact,
  ROUND(SUM(file_size_mb), 1) AS input_mb,
  GREATEST(1, CAST(CEIL(SUM(file_size_mb) / 128.0) AS BIGINT)) AS est_output_files
FROM candidates
GROUP BY partition_key
HAVING COUNT(*) >= 2 OR SUM(delete_file_count) > 0
ORDER BY partition_key;
```

*Expected output:* One partition row: `dt=2025-03-10 | files_to_compact = 3 | input_mb = 36.0 | est_output_files = 1`.

*Step-by-step trace:*
1. `candidates` filters for undersized files (`< 32.0 MB`) or files with attached deletes (`delete_file_count > 0`), skipping healthy large files `f4` (`256 MB`) and `f6` (`240 MB`).
2. `dt=2025-03-10` has `3` candidates (`f1` 8 MB, `f2` 12 MB, `f3` 16 MB + 1 delete file) totaling `36.0 MB`; `HAVING COUNT(*) >= 2 OR SUM(delete_file_count) > 0` selects it (`est_output_files = 1`).
3. `dt=2025-03-11` has only `1` small file (`f5`, `14.0 MB`) and `0` deletes—`HAVING` skips it (`min-input-files` guard) because rewriting `1` file with `0` deletes produces the exact same `14 MB` file!

*Why this output happened:* In `dt=2025-03-10`, the `3` small/delete-heavy files (`8 + 12 + 16 = 36 MB`) compact into `1` clean file while healthy `f4` (`256 MB`) stays untouched! In `dt=2025-03-11`, `f5` is skipped because it is the lone small file (`< 2` candidates) with zero delete files.

**Example 2: Practical pipeline case — classifying safe orphan deletion vs. active/in-flight protection**

*(Uses preloaded table `storage_objects` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="maintenance_lifecycle"
SELECT
  file_path,
  ref_status,
  age_hours,
  size_gb,
  CASE
    WHEN ref_status IN ('ACTIVE_SNAPSHOT', 'PINNED_BY_TAG') THEN 'KEEP_REFERENCED'
    WHEN ref_status = 'EXPIRED_SNAPSHOT_ONLY' THEN 'DELETE_VIA_EXPIRE_SNAPSHOTS'
    WHEN ref_status = 'UNREFERENCED_ORPHAN' AND age_hours >= 72 THEN 'SAFE_ORPHAN_DELETE'
    ELSE 'HOLD_INFLIGHT_GRACE_WINDOW'
  END AS cleanup_action
FROM storage_objects
ORDER BY size_gb DESC;
```

*Expected output:* Five objects ordered by `size_gb DESC`: `zombie-1.parquet` (`40.0 GB`) -> `SAFE_ORPHAN_DELETE`, `old-1.parquet` (`25.0 GB`) -> `DELETE_VIA_EXPIRE_SNAPSHOTS`, `tagged-q1.parquet` (`18.0 GB`) -> `KEEP_REFERENCED`, `live-1.parquet` (`12.0 GB`) -> `KEEP_REFERENCED`, `inflight-1.parquet` (`1.5 GB`) -> `HOLD_INFLIGHT_GRACE_WINDOW`.

*Step-by-step trace:*
1. `live-1.parquet` (`ACTIVE_SNAPSHOT`) and `tagged-q1.parquet` (`PINNED_BY_TAG`) are referenced by valid snapshots/tags -> `KEEP_REFERENCED`.
2. `old-1.parquet` (`EXPIRED_SNAPSHOT_ONLY`) is cleaned cleanly by `expire_snapshots` -> `DELETE_VIA_EXPIRE_SNAPSHOTS`.
3. `zombie-1.parquet` (`UNREFERENCED_ORPHAN`, `age_hours = 96 >= 72`) is safe for `remove_orphan_files` -> `SAFE_ORPHAN_DELETE`.
4. `inflight-1.parquet` (`UNREFERENCED_ORPHAN`, `age_hours = 2 < 72`) may belong to an active uncommitted job -> `HOLD_INFLIGHT_GRACE_WINDOW`.

*Why this output happened:* `zombie-1.parquet` (`40 GB`, `96 hours` old) is safely cleaned by `remove_orphan_files`, while `inflight-1.parquet` (`2 hours` old) is protected by the `72`-hour grace window so an active Spark writer never loses uncommitted files!

**Example 3: Edge case — partial compaction + `sort` + safe orphan dry-run in Spark SQL**

```sql reference="Iceberg SQL"
-- 1. Bin-pack hot streaming partition with partial-progress commits
CALL system.rewrite_data_files(
  table => 'prod.events',
  strategy => 'binpack',
  where => 'event_ts >= TIMESTAMP ''2025-03-11 00:00:00''',
  options => map('partial-progress.enabled', 'true', 'max-concurrent-file-group-rewrites', '10')
);

-- 2. Preview orphan files older than 72 hours before deleting
CALL system.remove_orphan_files(
  table => 'prod.events',
  older_than => TIMESTAMP '2025-03-08 00:00:00',
  dry_run => true
);
```

*Why this matters:* `partial-progress.enabled = 'true'` lets large compaction jobs commit completed partitions incrementally instead of losing hours of work if one executor fails or hits an OCC conflict.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Running `remove_orphan_files` with `older_than` set to a few minutes ago (deleting uncommitted Parquet files belonging to active Spark or Flink jobs!), or running it without `dry_run => true` on tables accessed via mixed `s3://` and `s3a://` paths.
- ✅ **Right:** Keep a `>= 24–72 hour` `older_than` grace window on `remove_orphan_files`, always run `dry_run => true` first, and set `equal_schemes => map('s3a', 's3')` if engines use different S3 scheme prefixes.
- ❌ **Wrong:** Expecting `expire_snapshots` alone to clean up crashed-job zombie files, or expecting `rewrite_data_files` alone to delete old small files immediately from S3.
- ✅ **Right:** Understand the division of labor: `rewrite_data_files` produces new clean files (leaving old files in prior snapshots), `expire_snapshots` deletes expired-snapshot files, and `remove_orphan_files` deletes uncommitted zombie files.
- ❌ **Wrong:** Running expensive global `sort` compaction every 15 minutes on hot streaming partitions while `MERGE` jobs also target today's data.
- ✅ **Right:** Run cheap `binpack` on hot partitions (`today`) and reserve heavy `sort` / `zorder` compaction for settled partitions (`yesterday` and older).

## When to Use & Comparisons

| Compaction Mode | Shuffle / CPU Cost | Read Speedup | Best Schedule |
|---|---|---|---|
| **`binpack`** | Low (no global sort) | Eliminates small-file I/O & folds deletes | Every 30–60 min on hot streaming partitions |
| **`sort`** | Higher (shuffles & sorts by key) | **Maximum** `[min, max]` skipping on primary filter key | Daily/nightly on settled partitions |
| **`zorder`** | Highest (multi-dimensional sort) | Strong balanced skipping across 2–3 filter columns | Weekly/daily on multi-filter analytical marts |

**Rule of thumb:** Target **`256–512 MB`** output files, set `min-input-files = 5` (or `2` when folding deletes), enable `partial-progress.enabled = 'true'` for tables `> 1 TB`, and run `remove_orphan_files` weekly with a `72-hour` grace window.

## Key Takeaways

- `rewrite_data_files` automatically skips healthy target-sized files and merges small files and MoR delete markers into `128–512 MB` Parquet files.
- Use `binpack` for low-cost frequent small-file cleanup and `sort` / `zorder` on settled partitions to sharpen Level 2 `[min, max]` data skipping.
- Enable `partial-progress.enabled = 'true'` so multi-terabyte compactions commit partition groups incrementally without losing progress on conflicts.
- `expire_snapshots` does not delete uncommitted crashed-task files—run `remove_orphan_files` for zombie cleanup.
- Always enforce a `24–72h` `older_than` grace window, preview with `dry_run => true`, and normalize `s3://` vs `s3a://` schemes before deleting orphan objects.
