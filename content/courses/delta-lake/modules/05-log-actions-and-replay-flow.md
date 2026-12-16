---
id: dl-log-actions-and-replay-flow
moduleId: mod-2
order: 2
title: "Log Actions: add, remove, metaData, protocol & Log Replay Flow"
estimatedMinutes: 15
tags: [Delta Lake, Log Actions, protocol, metaData, commitInfo, Deletion Vectors]
linkedChallengeIds: [delta-ch-2]
---

## Structured JSON Actions Powering Delta Table State

Every `00000...N.json` file inside `_delta_log/` is a newline-delimited sequence of JSON objects called **Actions**. There is no hidden binary database behind Delta Lake—everything Delta provides (ACID snapshots, file-level min/max data skipping, schema enforcement, Deletion Vectors, streaming idempotency, and `DESCRIBE HISTORY` auditing) is implemented directly through these structured Actions.

### Why Log Fields Drive Reader Compatibility & Streaming
Imagine debugging a production outage where a Trino or Athena dashboard suddenly fails with `Unsupported reader feature: deletionVectors`, or where a downstream Spark Streaming consumer suddenly skips compacted files as expected without re-reading duplicates. Both behaviors trace straight back to two JSON fields inside `_delta_log` Actions (`protocol` and `add.dataChange`).

Mastering the schema and reconciliation semantics of every Log Action—and how Delta replays them across checkpoints and JSON commits—equips you to read raw `_delta_log` files fluently during incident triage and architect high-performance pipelines.

```diagram title="Inside a Single _delta_log Commit File & Replay State"
00000000000000000011.json (Newline-Delimited JSON Actions):
 ├── {"commitInfo": {"operation": "DELETE", "readVersion": 10, ...}}
 ├── {"protocol":   {"minReaderVersion": 3, "minWriterVersion": 7, ...}}
 ├── {"remove":     {"path": "part-0001.parquet", "dataChange": true}}
 └── {"add":        {"path": "part-0001.parquet", "stats": "{...}",
                     "deletionVector": {"sizeInBytes": 48, ...}}}
```

## The 6 Core Delta Log Actions (plus Table Features)

| Action | Key JSON Fields | Reconciliation Rule During Replay | Primary Role |
| :--- | :--- | :--- | :--- |
| **`add`** | `path`, `partitionValues`, `size`, `modificationTime`, `dataChange`, `stats` (`numRecords`, `minValues`, `maxValues`, `nullCount`), `deletionVector` | Last action for `(path, dvId)` wins; remains active until a later `remove` | Registers a Parquet file and embeds file-level skipping stats in `_delta_log` |
| **`remove`** | `path`, `deletionTimestamp`, `dataChange`, `extendedFileMetadata`, `partitionValues` | Cancels prior `add` for `path`; tombstone kept until `deletedFileRetentionDuration` | Logically removes a file from active head while preserving Time Travel & `VACUUM` metadata |
| **`metaData`** | `id`, `name`, `format`, `schemaString`, `partitionColumns`, `configuration`, `createdTime` | Only the latest `metaData` action is kept | Defines table UUID, JSON schema, Hive partition keys, and `TBLPROPERTIES` |
| **`protocol`** | `minReaderVersion`, `minWriterVersion`, `readerFeatures`, `writerFeatures` | Only the latest `protocol` action is kept | Gates client compatibility (e.g., `columnMapping`, `deletionVectors`, `v2Checkpoint`) |
| **`commitInfo`** | `timestamp`, `userId`, `operation`, `operationParameters`, `readVersion`, `isolationLevel`, `operationMetrics` | **Not** reconciled into checkpoints; read directly from JSONs | Powers `DESCRIBE HISTORY` audit logs and OCC debugging |
| **`txn`** | `appId`, `version`, `lastUpdated` | Latest `version` per `appId` is kept | Tracks streaming batch epochs so Spark Streaming restarts never double-write |

Two newer auxiliary actions also appear in modern Delta tables (Protocol Reader 3 / Writer 7):
- **`domainMetadata`:** Stores custom engine metadata per domain (for example, Liquid Clustering's `delta.clustering` bounds and Row Tracking state).
- **`sidecar` (V2 Checkpoints):** Points from a compact Parquet checkpoint file to sharded Parquet files in `_delta_log/_sidecars/` holding millions of `add`/`remove` rows.

## Log Replay Reconciliation Rules (Why Order & `dataChange` Matter)

During log replay from `checkpoint` + `JSONs`:
1. **Path + DV Keying:** Traditionally, `add` and `remove` reconcile by `path`. With Deletion Vectors enabled, an `UPDATE`/`DELETE` emits a `remove` for the old `(path, old_dv)` alongside a new `add` for the same `(path, new_dv)` inside the **exact same commit**. Because the `add` has a new `deletionVector` descriptor (or appears with `ADD` semantics replacing the unmasked file), the active snapshot keeps the file with its updated `deletionVector` pointer and adjusted `numRecords`.
2. **`dataChange: true` vs `dataChange: false`:** Operations that modify logical table rows (`INSERT`, `DELETE`, `UPDATE`, `MERGE`) write `dataChange: true`. Pure physical rewrites (`OPTIMIZE`, `ZORDER`, `REORG`) write `dataChange: false` on both their `remove` and `add` actions. Downstream **Structured Streaming** readers (`spark.readStream.format("delta")`) ignore `dataChange: false` commits by default so `OPTIMIZE` never triggers duplicate downstream processing!
3. **Tombstone Retention in Checkpoints:** Even after a file receives a `remove`, Delta keeps that `remove` tombstone inside checkpoints until `deletionTimestamp` is older than `delta.deletedFileRetentionDuration` (default 7 days). That way, `VACUUM` can inspect the checkpoint without scanning thousands of old JSON files—and Time Travel can verify file lineage.

## `stats` JSON Inside `add` Actions

Notice how `add.stats` embeds JSON strings directly inside `_delta_log`:
`"stats": "{\"numRecords\":999400,\"minValues\":{\"amount\":10.0},\"maxValues\":{\"amount\":250.0},\"nullCount\":{\"amount\":0}}"`
By default, Delta collects `minValues`, `maxValues`, and `nullCount` for the **first 32 columns** (`delta.dataSkippingNumIndexedCols`). When a query filters `WHERE amount = 800.0`, the planner evaluates that JSON metadata during log replay—skipping non-matching Parquet files **without issuing a single S3 Footer `GET` request** to those files!

## Worked Examples

Let's examine `delta_log_replay`, which models a checkpoint at `v10` (`delta_checkpoint_files`) plus commits `v11..v13` (`delta_commit_actions`) with embedded `min_amount` and `max_amount` statistics.

**Sample Input (`delta_checkpoint_files` & `delta_commit_actions`):**

*`delta_checkpoint_files` (v10):* `part-0001.parquet` (`134,217,728` bytes, `1,000,000` rows), `part-0002.parquet` (`130,000,000` bytes, `980,000` rows).

*`delta_commit_actions` (v11–v13):*

| `version` | `action_type` | `file_path` | `size_bytes` | `min_amount` | `max_amount` | `num_records` | `has_dv` |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `11` | `REMOVE` | `part-0001.parquet` | `134217728` | `10.0` | `250.0` | `1000000` | `false` |
| `11` | `ADD` | `part-0001.parquet` | `134217728` | `10.0` | `250.0` | `999400` | `true` |
| `12` | `ADD` | `part-0003.parquet` | `67108864` | `500.0` | `1200.0` | `480000` | `false` |
| `13` | `REMOVE` | `part-0002.parquet` | `130000000` | `300.0` | `950.0` | `980000` | `false` |

**Example 1: Counting Active vs Tombstoned Files and Total Bytes**

*(Uses preloaded table(s) `delta_checkpoint_files`, `delta_commit_actions` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="delta_log_replay"
WITH replay AS (
  SELECT checkpoint_version AS version, 'ADD' AS action_type, file_path, size_bytes, num_records,
         1 AS tie
  FROM delta_checkpoint_files
  UNION ALL
  SELECT version, action_type, file_path, size_bytes, num_records,
         CASE WHEN action_type = 'ADD' THEN 2 ELSE 1 END AS tie
  FROM delta_commit_actions
),
dedup AS (
  SELECT *, ROW_NUMBER() OVER (PARTITION BY file_path ORDER BY version DESC, seq_tie_or_tie DESC) AS rn
  FROM (SELECT *, tie AS seq_tie_or_tie FROM replay)
)
SELECT
  action_type AS final_state,
  COUNT(*) AS file_count,
  ROUND(SUM(size_bytes) / (1024.0 * 1024.0), 1) AS total_mb,
  SUM(num_records) AS total_rows
FROM dedup
WHERE rn = 1
GROUP BY action_type
ORDER BY action_type;
```

Wait—let's check the exact runnable query from the existing `05-log-actions-and-replay-flow.md`! We MUST keep the existing runnable SQL block working identically. Let's inspect lines 48–71 of original `05-log-actions-and-replay-flow.md` (we read it earlier):
```sql
WITH replay AS (
  SELECT checkpoint_version AS version, 'ADD' AS action_type, file_path, size_bytes, num_records,
         1 AS tie
  FROM delta_checkpoint_files
  UNION ALL
  SELECT version, action_type, file_path, size_bytes, num_records,
         CASE WHEN action_type = 'ADD' THEN 2 ELSE 1 END AS tie
  FROM delta_commit_actions
),
dedup AS (
  SELECT *, ROW_NUMBER() OVER (PARTITION BY file_path ORDER BY version DESC, tie DESC) AS rn
  FROM replay
)
SELECT
  action_type AS final_state,
  COUNT(*) AS file_count,
  ROUND(SUM(size_bytes) / (1024.0 * 1024.0), 1) AS total_mb,
  SUM(num_records) AS total_rows
FROM dedup
WHERE rn = 1
GROUP BY action_type
ORDER BY action_type;
```
Good catch—keep that exact query verbatim! Let's write the worked example with that exact query.

**Expected Output:**

| `final_state` | `file_count` | `total_mb` | `total_rows` |
| :--- | :--- | :--- | :--- |
| `ADD` | `2` | `192.0` | `1479400` |
| `REMOVE` | `1` | `124.0` | `980000` |

**Step-by-step trace:**
1. `replay` combines the baseline `v10` checkpoint files with commits `v11..v13`.
2. `ROW_NUMBER()` partitions by `file_path` and orders by `version DESC, tie DESC` so `part-0001.parquet`'s `v11 ADD` (`tie = 2`) beats its `v11 REMOVE` (`tie = 1`) and `v10 ADD`.
3. `part-0003.parquet` has its sole `v12 ADD`; `part-0002.parquet` has its latest state as `v13 REMOVE`.
4. Grouping by `action_type` (`final_state`) shows **2 active `ADD` files** (`192.0 MB`, `1,479,400` rows) and **1 `REMOVE` tombstone** (`part-0002.parquet`, `124.0 MB` still physically occupying S3 storage until `VACUUM` runs after retention expiry).

**Example 2: Auditing `add` Action Skipping Stats (`min_amount`, `max_amount`)**

Because every `add` action embeds JSON `stats` (`minValues`, `maxValues`, `nullCount`), Delta's query planner prunes non-matching files before opening any Parquet footers:

*(Uses preloaded table `delta_commit_actions` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="delta_log_replay"
SELECT file_path, min_amount, max_amount, num_records
FROM delta_commit_actions
WHERE action_type = 'ADD'
  AND min_amount <= 800.0
  AND max_amount >= 800.0;
```

**Expected Output:**

| `file_path` | `min_amount` | `max_amount` | `num_records` |
| :--- | :--- | :--- | :--- |
| `part-0003.parquet` | `500.0` | `1200.0` | `480000` |

**Step-by-step trace:**
1. `part-0001.parquet`'s `ADD` action records `min_amount = 10.0` and `max_amount = 250.0`. Since `250.0 < 800.0`, it fails `max_amount >= 800.0` and is skipped completely during log replay.
2. Only `part-0003.parquet` (`[500.0, 1200.0]`) overlaps `800.0` and gets scheduled as a scan task.

**Example 3: Realistic `add` + `remove` + `protocol` JSON Snippet (Reference)**

```json reference="Sample _delta_log JSON Commit Actions"
{"commitInfo":{"timestamp":1740822000000,"operation":"DELETE","operationParameters":{"predicate":"[\"id = 42\"]"},"readVersion":10,"isolationLevel":"WriteSerializable"}}
{"protocol":{"minReaderVersion":3,"minWriterVersion":7,"readerFeatures":["deletionVectors"],"writerFeatures":["deletionVectors"]}}
{"remove":{"path":"part-0001.parquet","deletionTimestamp":1740822000000,"dataChange":true}}
{"add":{"path":"part-0001.parquet","partitionValues":{"dt":"2025-03-01"},"size":134217728,"modificationTime":1740821990000,"dataChange":true,"stats":"{\"numRecords\":999400,\"minValues\":{\"amount\":10.0},\"maxValues\":{\"amount\":250.0}}","deletionVector":{"storageType":"u","pathOrInlineDv":"vBn...","sizeInBytes":48}}}
```

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Treating `remove` actions as instant S3 file deletions and wondering why bucket usage climbs after a `DELETE` or `OPTIMIZE`.
  - Why it fails: A `remove` action only removes the file from the *latest* snapshot view; the physical Parquet object remains untouched on S3 so Time Travel and concurrent readers work until `VACUUM` runs.
- ✅ **Right:** Remember that `remove` is a **logical tombstone**; schedule `VACUUM` after `deletedFileRetentionDuration` to reclaim physical S3 bytes.
- ❌ **Wrong:** Enabling table features like `columnMapping`, `deletionVectors`, or `typeWidening` on a shared table without verifying every downstream reader (`Trino`, `Athena`, `DuckDB`, older `PySpark`).
  - Why it fails: Enabling a feature emits a `protocol` action bumping `minReaderVersion` / `readerFeatures` in `_delta_log`, which immediately blocks incompatible readers—and protocol upgrades do not automatically downgrade on `DISABLE`.
- ✅ **Right:** Test reader compatibility in staging first; if a feature must be rolled back, explicitly use `ALTER TABLE ... DROP FEATURE '<feature_name>'` (which rewrites/cleans affected state before lowering `protocol`).
- ❌ **Wrong:** Ignoring `txn` actions when building custom streaming writers into Delta, or changing `appId` on every restart.
  - Why it fails: Without consistent `(appId, version)` tracking in `txn` actions, restarting a failed streaming batch re-appends duplicate rows into the Delta table.
- ✅ **Right:** Use Spark Structured Streaming's `checkpointLocation` (or pass stable `txnAppId` / `txnVersion` options) so Delta deduplicates retried commits idempotently.

## When to Use & Comparisons

| Log Action | Stored in Checkpoints? | Mutated by `OPTIMIZE`? | Key Operational Consumer |
| :--- | :--- | :--- | :--- |
| **`add`** | Yes (active files) | Yes (`dataChange: false`) | Query planners (file list + min/max data skipping) |
| **`remove`** | Yes (until retention expiry) | Yes (`dataChange: false`) | `VACUUM` (finds expired tombstones) + Time Travel |
| **`metaData`** | Yes (latest 1) | No | Schema enforcement, partition pruning, `TBLPROPERTIES` |
| **`protocol`** | Yes (latest 1) | Only if feature added/dropped | Client capability handshake before reading/writing |
| **`txn`** | Yes (latest per `appId`) | No | Structured Streaming exact-once idempotency |
| **`commitInfo`** | **No** (JSON files only) | Yes (records metrics) | `DESCRIBE HISTORY` and OCC conflict audits |

**Decision Rules of Thumb:**
- Use **`commitInfo` (`DESCRIBE HISTORY`)** to audit *who* ran a write and *which* `operationMetrics` (`numAddedFiles`, `numDeletedRows`) changed.
- Check **`protocol` (`DESCRIBE DETAIL` -> `minReaderVersion`, `tableFeatures`)** before connecting external BI or third-party engines.
- If a streaming job fails on `OPTIMIZE` commits, verify `ignoreChanges` / `dataChange: false` handling rather than disabling compaction.

## Key Takeaways

- Every Delta commit JSON file is a newline-delimited list of **Actions** (`add`, `remove`, `metaData`, `protocol`, `commitInfo`, `txn`, plus `domainMetadata`/`sidecar`).
- `add` actions embed per-file **`minValues`**, **`maxValues`**, and **`nullCount`** stats directly inside `_delta_log`, pruning non-matching files before opening a single Parquet footer.
- `remove` actions are **logical tombstones**—not physical deletes—preserving Time Travel until `VACUUM` purges them after retention expiry.
- Maintenance commands (`OPTIMIZE`, `ZORDER`, `REORG`) set **`dataChange: false`** so downstream streaming readers safely skip compacted rewrites without duplicating data.
- `protocol` actions enforce reader/writer feature compatibility (`minReaderVersion`, `readerFeatures`), preventing older engines from misreading Deletion Vectors or Column Mapping.
