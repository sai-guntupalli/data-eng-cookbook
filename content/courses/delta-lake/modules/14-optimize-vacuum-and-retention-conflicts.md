---
id: dl-optimize-vacuum-and-retention-conflicts
moduleId: mod-7
order: 1
title: "OPTIMIZE, VACUUM, Retention Windows & Time-Travel Conflicts"
estimatedMinutes: 15
tags: [OPTIMIZE, VACUUM, Retention, Time Travel, Storage Hygiene]
linkedChallengeIds: [delta-ch-6]
---

## Balancing Compaction, Zombie Storage & Safe File Reclamation

Delta Lake's ACID isolation and Time Travel guarantees rely on a strict rule: **`DELETE`, `UPDATE`, `MERGE`, and `OPTIMIZE` never physically erase existing Parquet files** from S3, ADLS, or GCS. Every update or compaction only appends `remove` tombstones in `_delta_log/` while leaving old Parquet objects intact on cloud storage.

### The Two Failure Modes of Uncoordinated Table Maintenance
Without regular maintenance, two opposite failures happen in production:
1. **Unmaintained tables (`OPTIMIZE` / `VACUUM` skipped):** An hourly `MERGE` table bloats from 2 TB of active data to 40 TB of zombie unreferenced files—multiplying S3 storage bills 20x—while query latency crawls across thousands of tiny 500 KB files.
2. **Aggressive `VACUUM` (`RETAIN 0 HOURS`):** An engineer disables Delta's safety lock and wipes old files immediately after `OPTIMIZE`, instantly crashing in-flight BI queries with `FileNotFoundException`, breaking `SHALLOW CLONE`s, and destroying Time Travel and `RESTORE` safety nets.

Mastering how `OPTIMIZE` and `VACUUM` work—and how `deletedFileRetentionDuration` interacts with `logRetentionDuration`, concurrent readers, clones, and Change Data Feed—keeps lakehouses fast, cheap, and crash-free.

```diagram title="Delta File Lifecycle: Active -> Tombstoned -> Vacuumed"
v1: [part-01.parquet] (Active in head snapshot)
         │
         ▼  v2: OPTIMIZE / DELETE emits remove tombstone
v2: [part-01.parquet] (Unreferenced; KEPT >= 168h for readers/RESTORE)
         │
         ▼  age(now - remove_ts) >= delta.deletedFileRetentionDuration
VACUUM: [part-01.parquet] physically deleted from S3!
```

## How `OPTIMIZE` Compacts Without Disrupting Readers or Streams

`OPTIMIZE t` scans active files below `delta.targetFileSize` (default auto-tuned ~128 MB–1 GB), coalesces small files into right-sized Parquet files (optionally clustering via `ZORDER BY` or `CLUSTER BY`), and commits one transaction containing `remove` actions for the old small files and `add` actions for the new large files—all flagged **`dataChange: false`**.
- **Zero reader downtime:** Queries that started reading `v10` before `OPTIMIZE` committed `v11` continue reading the old small files until they finish.
- **Streaming safety:** Structured Streaming consumers ignore `dataChange: false` commits so they never reprocess compacted records.

## How `VACUUM` Finds and Deletes Expired Files (`FULL` vs `LITE`)

Unlike `DELETE` or `OPTIMIZE`, **`VACUUM` deletes physical objects from cloud storage** (including old Parquet files, expired `_change_data/` files, unreferenced Deletion Vector `.bin` files, and orphan Parquet files left by crashed Spark jobs!).
- **Standard (`FULL`) `VACUUM`:** Lists the table directory on S3/ADLS/GCS, compares physical files against files still active in `_delta_log` **plus** files removed more recently than `delta.deletedFileRetentionDuration` (default `168 hours` = 7 days), and deletes anything older and unreferenced. Note: `VACUUM` also removes **uncommitted orphan files** from failed jobs older than the retention window!
- **`VACUUM ... LITE` (Metadata-Driven):** On huge multi-million-file tables where full S3 directory listing is slow, `VACUUM LITE` inspects `_delta_log` `remove` tombstones directly (fast, zero full-bucket scan, though it won't clean orphan files from crashed jobs).
- **`VACUUM` Audit Commits:** Delta writes `VACUUM START` and `VACUUM END` entries into `_delta_log` `commitInfo` so `DESCRIBE HISTORY` records exactly when files were purged and how many were deleted.

## The 7-Day Safety Window & Retention Conflict Matrix

| Property / Setting | Default | Protects Against | Conflict If Violated |
| :--- | :--- | :--- | :--- |
| **`delta.deletedFileRetentionDuration`** | `'interval 7 days'` (`168 hours`) | Concurrent long-running queries + Time Travel + `RESTORE` + `SHALLOW CLONE` | `FileNotFoundException` in active jobs; `RESTORE` / CDF / Clone failures |
| **`delta.logRetentionDuration`** | `'interval 30 days'` | Losing `_delta_log` JSONs / checkpoints needed for `DESCRIBE HISTORY` & Time Travel | Versions older than 30d vanish even if Parquet files remain |
| **`spark.databricks.delta.retentionDurationCheck.enabled`** | `'true'` | Accidental `VACUUM t RETAIN 0 HOURS` wiping active readers | Only disable for isolated non-prod scratch tables with 0 concurrent readers |
| **`VACUUM t DRY RUN`** | Preview only | Unexpected mass deletion before committing | Always run first when modifying retention configs |

**Why must `logRetentionDuration >= deletedFileRetentionDuration`?**
Suppose `logRetentionDuration` is `7 days` and `deletedFileRetentionDuration` is `30 days`. On day 8, Delta's checkpoint cleanup deletes the old `_delta_log` commits from day 1. You can no longer Time Travel to day 1 anyway, yet the removed Parquet files from day 1 sit on S3 wasting money until day 30! Always keep `logRetentionDuration >= deletedFileRetentionDuration`.

## Worked Examples

Let's query `delta_vacuum_safety` (`delta_vacuum_files` + `vacuum_clock`, where `VACUUM` executes at `run_at = 2025-03-12 00:00:00` with `retention_hours = 168`).

**Sample Input (`delta_vacuum_files` & `vacuum_clock`):**

| `file_path` | `size_mb` | `added_version` | `removed_version` | `removed_at` |
| :--- | :--- | :--- | :--- | :--- |
| `part-01.parquet` | `128.0` | `1` | `2` | `2025-03-01 10:00:00` |
| `part-02.parquet` | `128.0` | `1` | `4` | `2025-03-09 12:00:00` |
| `part-03.parquet` | `132.0` | `2` | `5` | `2025-03-11 08:00:00` |
| `part-04.parquet` | `140.0` | `5` | `NULL` | `NULL` |

`vacuum_clock`: `run_at = 2025-03-12 00:00:00`, `retention_hours = 168` (`7 days`).

**Example 1: Auditing Which Files `VACUUM` Can Safely Delete**

*(Uses preloaded table(s) `delta_vacuum_files`, `vacuum_clock` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="delta_vacuum_safety"
SELECT
  f.file_path,
  f.size_mb,
  f.removed_version,
  f.removed_at,
  DATE_DIFF('hour', f.removed_at, c.run_at) AS age_hours,
  CASE
    WHEN f.removed_version IS NULL THEN 'ACTIVE_IN_HEAD (NEVER DELETE)'
    WHEN DATE_DIFF('hour', f.removed_at, c.run_at) >= c.retention_hours
      THEN 'SAFE_TO_DELETE'
    ELSE 'RETAIN_FOR_TIME_TRAVEL'
  END AS vacuum_decision
FROM delta_vacuum_files f
CROSS JOIN vacuum_clock c
ORDER BY f.file_path;
```

**Expected Output:**

| `file_path` | `size_mb` | `removed_version` | `removed_at` | `age_hours` | `vacuum_decision` |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `part-01.parquet` | `128.0` | `2` | `2025-03-01 10:00:00` | `254` | `SAFE_TO_DELETE` |
| `part-02.parquet` | `128.0` | `4` | `2025-03-09 12:00:00` | `60` | `RETAIN_FOR_TIME_TRAVEL` |
| `part-03.parquet` | `132.0` | `5` | `2025-03-11 08:00:00` | `16` | `RETAIN_FOR_TIME_TRAVEL` |
| `part-04.parquet` | `140.0` | `NULL` | `NULL` | `NULL` | `ACTIVE_IN_HEAD (NEVER DELETE)` |

**Step-by-step trace:**
1. `DATE_DIFF('hour', f.removed_at, c.run_at)` measures elapsed hours since each file's `remove` tombstone timestamp (`deletionTimestamp` in `_delta_log`), **not** since when the file was originally written (`added_version`)!
2. `part-01.parquet` was removed `254` hours ago (`>= 168`), so `VACUUM` physically deletes it from S3, reclaiming `128.0 MB`. Note that Time Travel to `v1` now fails if queried, while `v2..v5` remain intact.
3. `part-02.parquet` (`60` hours since removal) and `part-03.parquet` (`16` hours since removal) are both `< 168` hours—so `VACUUM` leaves them untouched (`RETAIN_FOR_TIME_TRAVEL`).
4. `part-04.parquet` has `removed_version IS NULL` (active in head `v5`) and is never eligible for `VACUUM` regardless of how old the file is!

**Example 2: Standard Weekly Maintenance Sequence (Reference)**

```sql reference="Safe Production OPTIMIZE + VACUUM Workflow"
-- Step 1: Compact small files and apply clustering (dataChange = false)
OPTIMIZE gold.orders;

-- Step 2: Preview exact files eligible for deletion before running
VACUUM gold.orders DRY RUN;

-- Step 3: Reclaim files unreferenced for > 7 days (168 hours)
VACUUM gold.orders RETAIN 168 HOURS;
```

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Setting `spark.databricks.delta.retentionDurationCheck.enabled = false` and running `VACUUM orders RETAIN 0 HOURS` right after `OPTIMIZE` to save storage costs immediately.
  - Why it fails: Concurrent BI/Spark readers holding snapshots from 5 minutes ago crash mid-read with `FileNotFoundException`; active `SHALLOW CLONE`s break; recent CDF batches (`table_changes`) and `RESTORE` become impossible!
- ✅ **Right:** Run `OPTIMIZE` first, then `VACUUM ... RETAIN 168 HOURS` (7 days). Only lower retention to `24–48 HOURS` on isolated high-churn staging tables that have zero concurrent readers, zero clones, and short CDF consumers.
- ❌ **Wrong:** Assuming `VACUUM` deletes old *active* data rows (e.g., rows from 2020 that were never `DELETE`d) or compacts small files.
  - Why it fails: `VACUUM` **never** touches active files in the current head snapshot—even a 5-year-old Parquet file stays forever unless `DELETE`/`OPTIMIZE` first emits a `remove` tombstone for it!
- ✅ **Right:** Use `DELETE` (or `REORG ... APPLY (PURGE)` for DVs) to logically remove old data, `OPTIMIZE` to compact small files, and `VACUUM` afterward to purge the resulting tombstones.
- ❌ **Wrong:** Never scheduling `VACUUM` on streaming tables running `MERGE` every 5 minutes.
  - Why it fails: Every 5-minute `MERGE` leaves behind unreferenced Parquet files (and `_change_data/` or `.bin` DV files), causing S3 storage bills to balloon 10x–50x per month!
- ✅ **Right:** Automate weekly (or daily) `OPTIMIZE` + `VACUUM` maintenance jobs across all mutable Silver/Gold tables and monitor `DESCRIBE DETAIL` + S3 bucket growth.

## When to Use & Comparisons

| Table Archetype | `OPTIMIZE` Cadence | `VACUUM` Retention (`deletedFileRetentionDuration`) | `logRetentionDuration` |
| :--- | :--- | :--- | :--- |
| **Standard Silver / Gold** | Daily or weekly (`WHERE dt >= ...` or `CLUSTER BY`) | `168 hours` (7 days) | `30 days` |
| **High-Churn Staging / Hourly Rebuild** | Often unnecessary if replaced via `CREATE OR REPLACE` | `24–48 hours` (verify zero long readers) | `7 days` |
| **Regulated Audit / ML Training Freeze** | Weekly | `30 days` (or `DEEP CLONE` milestone snapshots) | `90 days` |

**Decision Rules of Thumb:**
- Always run **`OPTIMIZE` before `VACUUM`**—`OPTIMIZE` generates the `remove` tombstones for small files, and `VACUUM` cleans them up once retention passes.
- Remember `VACUUM` checks **removal age** (`now - deletionTimestamp`), **not** file creation age—a file written 2 years ago and removed today stays protected for the next 7 days!
- On tables with millions of files where `S3 LIST` during `VACUUM` takes hours, use **`VACUUM ... LITE`** regularly and run full `VACUUM` monthly to sweep any crashed-job orphans.

## Key Takeaways

- **`OPTIMIZE`** compacts fragmented files into target sizes (`dataChange = false`) and writes `remove` tombstones for old small files—without disrupting active readers or streams.
- **`VACUUM`** physically deletes unreferenced files (`remove` tombstones + crashed-job orphans) whose age since removal exceeds **`delta.deletedFileRetentionDuration`** (default `168 hours` / 7 days).
- Running `VACUUM RETAIN 0 HOURS` on live tables crashes concurrent snapshot readers, breaks `SHALLOW CLONE`s, and destroys `RESTORE` and Change Data Feed history.
- `VACUUM` **never** deletes files active in the current head snapshot, and **never** compacts small files—always pair `DELETE`/`OPTIMIZE` with `VACUUM`.
- Keep **`logRetentionDuration >= deletedFileRetentionDuration`** and preview retention changes with **`VACUUM ... DRY RUN`**.
