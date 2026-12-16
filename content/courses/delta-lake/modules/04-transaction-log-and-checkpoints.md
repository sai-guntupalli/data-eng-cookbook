---
id: dl-transaction-log-and-checkpoints
moduleId: mod-2
order: 1
title: How the Transaction Log (_delta_log JSON & Parquet Checkpoints) Gives S3 ACID
estimatedMinutes: 15
tags: [Delta Lake, _delta_log, ACID, Checkpoints, Object Storage]
linkedChallengeIds: [delta-ch-2]
---

## Bringing ACID Transactions to Immutable Cloud Object Storage

Cloud object stores like Amazon S3, Azure Data Lake Storage (ADLS Gen2), and Google Cloud Storage (GCS) are **immutable key-value blob stores**, not POSIX transactional filesystems. They have no multi-file `BEGIN/COMMIT` primitive and no atomic directory rename. In a raw Hive/Parquet data lake, running `INSERT OVERWRITE` or killing a Spark job mid-write leaves a broken directory containing half-deleted old files and half-written temporary files—forcing every downstream query to read corrupted, duplicated, or missing data.

### _delta_log as the Single Source of Truth
**Delta Lake** solves this by placing an ordered, append-only transaction log—the **`_delta_log/`** directory—inside the table root alongside immutable Parquet files. Instead of blindly running expensive `S3 LIST` calls over data folders to guess which files belong to a table, every reader and writer treats `_delta_log/` as the **single source of truth**.

If an append or `MERGE` job crashes halfway through writing Parquet files, those unreferenced files sit invisibly on S3 and never enter `_delta_log/`. Understanding how JSON commits, mutual-exclusion mechanisms, `_last_checkpoint`, and 10-commit Parquet checkpoints interact explains how Delta delivers full ACID transactions over cheap cloud storage.

```diagram title="Delta Lake Directory Layout & Log Replay Path"
s3://lake/orders/
 ├── _delta_log/
 │    ├── 00000000000000000000.json            (Initial metaData + add)
 │    ├── ...
 │    ├── 00000000000000000010.checkpoint.parquet (Full state at v10)
 │    ├── 00000000000000000010.crc             (Fast metrics checksum)
 │    ├── _last_checkpoint                     (JSON: {"version":10})
 │    ├── 00000000000000000011.json            (Incremental commit v11)
 │    └── 00000000000000000012.json            (Incremental commit v12)
 └── part-0001.parquet, part-0002.parquet ...  (Immutable data files)
```

## Atomic Commits and Mutual Exclusion on Object Storage

Every mutation in Delta Lake progresses through three strict phases:
1. **Stage Data Files:** The writer writes brand-new Parquet files (with UUID names like `part-0001-a9f3.snappy.parquet`) directly into the table directory. Because no commit file references them yet, concurrent readers completely ignore them—even if the job crashes at 99% completion.
2. **Acquire Next Version Number (`N+1`):** To guarantee **Atomicity** and prevent two concurrent writers from overwriting `00000000000000000011.json`, Delta enforces **mutual exclusion** (`put-if-absent` / `IF NOT EXISTS`):
   - **ADLS Gen2 / GCS / S3 Conditional Put (`If-None-Match: *`):** Modern object stores support native atomic conditional `PUT`—only one writer can create `...0011.json`; the loser gets `412 Precondition Failed` and runs Optimistic Concurrency Control (OCC).
   - **S3 Legacy / Multi-Cluster `LogStore`:** Historically on S3 (before native conditional writes) or across separate Spark clusters, a lightweight lock coordinator (such as AWS DynamoDB `LogStore` or Unity Catalog / Hive Metastore) arbitrates who owns version `11`.
3. **Commit Visibility:** The instant `...0011.json` lands durably, every subsequent query sees version `11` atomically.

## Log Replay and Snapshot Isolation for Readers

Readers never mutate or lock the table. When a query starts at time `T`:
1. **Read `_last_checkpoint`:** A single small `GET _delta_log/_last_checkpoint` returns JSON such as `{"version":10,"size":2450,"sizeInBytes":198420}`. This tells the driver where the latest Parquet checkpoint lives **without listing the entire `_delta_log/` directory**.
2. **List Tails Only (`startAfter`):** The driver executes one narrow `LIST` starting after version `10` (`000...011.json`, `000...012.json`, `000...013.json`) to discover commits since the last checkpoint.
3. **Reconcile State:** It loads `000...010.checkpoint.parquet` in parallel across Spark executors (or in DuckDB/Trino memory) and applies commits `11..13` in version order. Once snapshot `v13` is constructed, even if another writer commits `v14` or `v15` mid-query, the reader's file list remains frozen at `v13` (**Snapshot Isolation**).

## 10-Commit Parquet Checkpoints, Multi-Part Checkpoints, and CRC Files

Replaying 50,000 tiny JSON files from `v0` would cripple query planning latency. By default (`delta.checkpointInterval = 10`), every 10th commit triggers a **Parquet Checkpoint** (`000...010.checkpoint.parquet`):
- **State Compaction:** All `add` and `remove` actions from `v0..v10` are reconciled into the net set of active `add` files (plus recent `remove` tombstones retained for `VACUUM`, latest `metaData`, `protocol`, and `txn` entries). `commitInfo` actions are excluded to keep checkpoints slim.
- **Multi-Part & V2 Checkpoints:** When a table grows to millions of files, Delta splits huge checkpoints into `...010.checkpoint.0000000001.of.0000000010.parquet` (or uses **V2 Checkpoints** with sidecar files in `_delta_log/_sidecars/` so checkpoint reading itself scales horizontally).
- **`.crc` Version Checksums:** Small optional JSON files (`000...010.crc`) store precomputed `tableSizeBytes`, `numFiles`, `numDeletedRecords`, and `histogram` metrics so commands like `DESCRIBE DETAIL` or `COUNT(*)` metadata checks return in milliseconds without scanning the checkpoint.

| `_delta_log` Artifact | Format | Created When | Primary Purpose |
| :--- | :--- | :--- | :--- |
| `000...0N.json` | Newline-delimited JSON | Every commit | Atomic record of actions (`add`, `remove`, `metaData`, `protocol`, `txn`, `commitInfo`) |
| `000...0N.checkpoint.parquet` | Apache Parquet | Every `10` commits (default) | Pre-reconciled table snapshot so readers skip older JSON commits |
| `_last_checkpoint` | Small JSON file | Updated after checkpoint write | Direct pointer (`version`, `parts`) avoiding full `_delta_log/` directory listing |
| `000...0N.crc` | Small JSON file | Per commit (when enabled) | Precomputed table size/file-count checksums for instant `DESCRIBE DETAIL` |

## Worked Examples

Let's query `delta_log_replay`, which models a Parquet checkpoint at version `10` (`delta_checkpoint_files`), incremental JSON commits `11`, `12`, and `13` (`delta_commit_actions`), and commit protocol metadata (`delta_commit_metadata`).

**Sample Input (`delta_checkpoint_files` & `delta_commit_actions`):**

*`delta_checkpoint_files` (Checkpoint at v10):*

| `checkpoint_version` | `file_path` | `partition_dt` | `size_bytes` | `num_records` | `has_dv` |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `10` | `part-0001.parquet` | `2025-03-01` | `134217728` | `1000000` | `false` |
| `10` | `part-0002.parquet` | `2025-03-02` | `130000000` | `980000` | `false` |

*`delta_commit_actions` (Incremental JSONs v11–v13):*

| `version` | `action_type` | `file_path` | `partition_dt` | `num_records` | `has_dv` |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `11` | `REMOVE` | `part-0001.parquet` | `2025-03-01` | `1000000` | `false` |
| `11` | `ADD` | `part-0001.parquet` | `2025-03-01` | `999400` | `true` |
| `12` | `ADD` | `part-0003.parquet` | `2025-03-03` | `480000` | `false` |
| `13` | `REMOVE` | `part-0002.parquet` | `2025-03-02` | `980000` | `false` |

**Example 1: Reconstructing Active Table Files from Checkpoint + Incremental Commits**

*(Uses preloaded table(s) `delta_checkpoint_files`, `delta_commit_actions` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="delta_log_replay"
WITH all_events AS (
  SELECT checkpoint_version AS version, 'ADD' AS action_type, file_path, partition_dt, size_bytes, num_records, has_dv, 1 AS seq_tie
  FROM delta_checkpoint_files
  UNION ALL
  SELECT version, action_type, file_path, partition_dt, size_bytes, num_records, has_dv,
         CASE WHEN action_type = 'ADD' THEN 2 ELSE 1 END AS seq_tie
  FROM delta_commit_actions
),
latest_state AS (
  SELECT
    *,
    ROW_NUMBER() OVER (PARTITION BY file_path ORDER BY version DESC, seq_tie DESC) AS rn
  FROM all_events
)
SELECT
  version AS last_touched_version,
  file_path,
  partition_dt,
  num_records,
  has_dv
FROM latest_state
WHERE rn = 1
  AND action_type = 'ADD'
ORDER BY file_path;
```

**Expected Output:**

| `last_touched_version` | `file_path` | `partition_dt` | `num_records` | `has_dv` |
| :--- | :--- | :--- | :--- | :--- |
| `11` | `part-0001.parquet` | `2025-03-01` | `999400` | `true` |
| `12` | `part-0003.parquet` | `2025-03-03` | `480000` | `false` |

**Step-by-step trace:**
1. The `all_events` CTE loads checkpoint `v10` (`part-0001.parquet` with `1,000,000` rows and `part-0002.parquet` with `980,000` rows) and unions JSON commits `v11..v13`.
2. In `v11` (a `DELETE` with Deletion Vectors), Delta emits **both** `REMOVE part-0001.parquet` (without DV) and `ADD part-0001.parquet` (with `has_dv = true` and `num_records = 999,400`) inside the same JSON file. Assigning `seq_tie = 2` to `ADD` and `1` to `REMOVE` ensures that `ORDER BY version DESC, seq_tie DESC` selects the updated `ADD` entry as the net result of `v11`.
3. `v12` adds `part-0003.parquet` (`480,000` rows); `v13` emits `REMOVE part-0002.parquet`.
4. Filtering `WHERE rn = 1 AND action_type = 'ADD'` yields the exact active snapshot at `v13`: `part-0001.parquet` (`999,400` live rows via DV) and `part-0003.parquet` (`480,000` rows). `part-0002.parquet` is excluded because its latest event (`v13`) is `REMOVE`.

**Example 2: Inspecting Protocol Upgrades Across Commits**

*(Uses preloaded table `delta_commit_metadata` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="delta_log_replay"
SELECT version, committed_at, operation, min_reader_version, min_writer_version, reader_features
FROM delta_commit_metadata
ORDER BY version;
```

**Expected Output:**

| `version` | `committed_at` | `operation` | `min_reader_version` | `min_writer_version` | `reader_features` |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `10` | `2025-03-01 08:00:00` | `WRITE` | `1` | `2` | `none` |
| `11` | `2025-03-01 09:00:00` | `DELETE` | `3` | `7` | `deletionVectors` |
| `12` | `2025-03-01 10:00:00` | `WRITE` | `3` | `7` | `deletionVectors` |
| `13` | `2025-03-01 11:00:00` | `DELETE` | `3` | `7` | `deletionVectors` |

**Step-by-step trace:**
1. At `v10`, the table runs standard protocol `(1, 2)`—every Delta reader since 2019 can read it.
2. At `v11`, Deletion Vectors are activated for the `DELETE` operation, upgrading `min_reader_version` to `3` and `min_writer_version` to `7` with `reader_features = 'deletionVectors'`. Any older client that doesn't understand `deletionVectors` immediately aborts with an explicit protocol error rather than silently returning deleted rows!

**Example 3: Edge Case — Missing or Stale `_last_checkpoint` File**

What happens if `_last_checkpoint` is temporarily missing or lags behind a newly written `000...020.checkpoint.parquet`? `_last_checkpoint` is purely an optimization hint. If `_last_checkpoint` is absent or points to `v10` while `v20.checkpoint.parquet` exists, the reader lists `_delta_log/` starting from `v10`, spots `000...020.checkpoint.parquet`, jumps straight to `v20`, and replays only `v21+`. Correctness is never compromised.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Running `aws s3 rm` or `aws s3 cp` directly on Parquet files inside a Delta table directory to "clean up" old files or copy partitions.
  - Why it fails: `_delta_log/` still references those removed paths in active `add` actions, causing every reader to crash with `FileNotFoundException`—and copied files without `add` actions are completely invisible to Delta!
- ✅ **Right:** Perform all mutations exclusively via Delta SQL or PySpark APIs (`DELETE`, `MERGE`, `VACUUM`, `SHALLOW/DEEP CLONE`, `FSCK REPAIR TABLE`) so `_delta_log/` stays authoritative.
- ❌ **Wrong:** Writing custom scripts that run `S3 LIST` across millions of data partitions (`s3://lake/orders/dt=.../`) to find active files or table size.
  - Why it fails: `S3 LIST` returns at most 1,000 keys per API call, costs money, hits rate limits, and picks up uncommitted orphan files from failed jobs!
- ✅ **Right:** Inspect `_delta_log/` via `DESCRIBE DETAIL` or Delta's snapshot API—zero `S3 LIST` calls on data folders are ever needed.
- ❌ **Wrong:** Setting `delta.checkpointInterval = 1000` on a high-frequency streaming table committing every 10 seconds.
  - Why it fails: Readers must download and parse up to 999 sequential JSON files in driver/coordinator memory before planning any query, adding seconds or minutes to every query's startup latency.
- ✅ **Right:** Keep `delta.checkpointInterval = 10` (or `50–100` only if checkpoint write time exceeds JSON replay time on massive 10M-file tables with V2 checkpoints).

## When to Use & Comparisons

| Capability | Raw Hive Parquet Directory | Delta Lake (`_delta_log/`) |
| :--- | :--- | :--- |
| **File Discovery** | Recursive `S3 LIST` across partition trees | Read `_last_checkpoint` + delta JSONs (`O(1)` directory lists) |
| **Crash Recovery** | Partial/corrupt files exposed to readers | Uncommitted Parquet files ignored until `000...N.json` lands |
| **Concurrent Readers & Writers** | Race conditions (`FileNotFoundException` / partial reads) | Snapshot Isolation freezes reader's file list at version `N` |
| **Table Format Overhead** | Zero metadata files | Negligible KBs of JSON + periodic Parquet checkpoints |

**Decision Rules of Thumb:**
- Never store raw un-logged Parquet directories for mutable or multi-writer tables—always wrap them with **`CONVERT TO DELTA`** or create them `USING DELTA`.
- On S3 with multiple independent writers (e.g., EMR + Databricks + Flink), configure a shared lock/catalog coordinator (Unity Catalog, Glue/DynamoDB `LogStore`, or conditional-put capable engine) so two writers can never race on the same `N.json` file.
- Monitor `_delta_log` health: if `DESCRIBE DETAIL` or query planning slows down, verify that `*.checkpoint.parquet` and `_last_checkpoint` are being emitted regularly every 10 commits.

## Key Takeaways

- `_delta_log/` turns immutable cloud object stores into **ACID tables** using sequentially numbered JSON commits (`000...000.json`, `000...001.json`, ...) written via atomic put-if-absent or a lock coordinator.
- Readers achieve **Snapshot Isolation** by loading the latest Parquet checkpoint pointed to by `_last_checkpoint` and replaying only subsequent JSON commits.
- **10-commit Parquet checkpoints** compact historical `add`/`remove` actions into columnar Parquet so log replay stays fast even after 100,000+ commits.
- Protocol versioning (`minReaderVersion`, `minWriterVersion`, `readerFeatures`) ensures older engines fail loudly rather than silently misreading newer features like Deletion Vectors.
- Never delete or add Parquet files manually on S3 under a Delta table—every state change must be recorded in `_delta_log/`.
