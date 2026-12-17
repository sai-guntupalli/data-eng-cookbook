---
id: ice-10-occ-and-snapshot-conflict-resolution
moduleId: mod-5
order: 1
title: "Optimistic Concurrency Control (OCC) & Snapshot Conflict Resolution"
estimatedMinutes: 15
tags: [OCC, Concurrency, Snapshot Isolation, Conflict Resolution, CommitFailedException]
linkedChallengeIds: []
---

## Lock-Free Concurrent Writes with Optimistic Concurrency Control

In a busy production lakehouse, a Flink stream appends clickstream events every 60 seconds while an Airflow `MERGE INTO` backfill, a GDPR delete pipeline, and compaction all target the same table simultaneously. Taking a global table lock across S3 would serialize every job and stall streaming SLAs.

> **Key Idea:** Iceberg uses **Optimistic Concurrency Control (OCC)**: readers never block writers thanks to snapshot isolation, and writers never block other writers while scanning or writing Parquet—validating overlaps only at catalog CAS commit time.

### How Optimistic Commits Avoid Locks

- **Parallel execution:** Every writer builds new Parquet files and manifests against the snapshot it started from without holding storage locks.
- **Commit-time validation:** At commit time, the writer checks whether an intervening snapshot touched overlapping data files.
- **Metadata rebase vs. retry:** Disjoint changes rebase cleanly in metadata with zero Parquet rewrites, while true file overlaps trigger a clean retry.

## Inside Iceberg's Commit Validation & Rebase Loop

Suppose Writer A, Writer B, and Writer C all start reading from base snapshot `v5` and race to commit to the catalog:

```diagram title="OCC Rebase vs Conflict Validation"
Base v5:
 ├── Writer A (APPEND 03-10)    ──▶ CAS v5->v6 (COMMITTED!)
 ├── Writer B (REPLACE f_old_1) ──▶ Sees v6 (disjoint) ──▶ Rebase v6->v7
 └── Writer C (DELETE f_old_1)  ──▶ Sees v7 (removed!) ──▶ RETRY / ABORT
```

### Writer-by-Writer CAS Trace

1. **Writer A (`stream_ingest`):** Writes `f_stream_55.parquet` into `dt=2025-03-10` and attempts catalog CAS `v5 -> v6`. The pointer is still `v5`, so **CAS succeeds (`v6`)**.
2. **Writer B (`compactor`):** Finishes compacting `f_old_1.parquet` in `dt=2025-03-08` and attempts CAS `v5 -> v6`, which **fails** because the catalog is now at `v6`. Rather than discarding its compacted Parquet file, Writer B enters Iceberg's **OCC validation loop**: reloads `v6.metadata.json`, confirms `v6` only ran `APPEND` in `dt=2025-03-10` (disjoint from `f_old_1.parquet`), **rebases** its manifest updates onto `v6` with zero Parquet rewritten, and submits CAS `v6 -> v7`, which **succeeds (`v7`)**.
3. **Writer C (`gdpr_delete`):** Attempts to delete a row inside `f_old_1.parquet` (`dt=2025-03-08`) and hits CAS mismatch against `v7`. Inspecting `v5..v7`, Iceberg discovers `f_old_1.parquet` was **removed** by `v7` (`validateDeletedDataFiles` fails), so Writer C must **abort the attempt and retry from `v7`** (reading the compacted file), or throw `CommitFailedException` once `commit.retry.num-retries` is exhausted.

## Conflict Validation Rules (`serializable` vs `snapshot` Isolation)

Iceberg exposes two isolation levels via `write.isolation.level` (default `'serializable'`):

- **`serializable` (Strictest):** Checks both data files **and** new files matching the writer's `conflictDetectionFilter` (such as `MERGE` or `DELETE` scan predicates). If a concurrent `APPEND` adds rows matching your `MERGE` filter mid-run, `serializable` flags a conflict so newly appended rows are never missed.
- **`snapshot`:** Checks only whether files you explicitly read or deleted were modified or removed (`validateDeletedDataFiles` / `validateNoNewDeletesForDataFiles`), ignoring brand-new concurrent `APPEND`s. Useful when streaming `APPEND`s run alongside non-overlapping batch `MERGE`s.

### Conflict Matrix Across Common Operations

| Concurrent Operations | Outcome (Default `serializable`) | Why |
|---|---|---|
| **`APPEND` + `APPEND`** | Always conflict-free | New manifests append cleanly onto latest snapshot |
| **`APPEND` + `COMPACT` (`REPLACE`)** | Conflict-free | Compaction ignores newer appended files and rebases onto latest snapshot |
| **`MERGE/DELETE` + `COMPACT`** | **Conflict if files overlap** | Compaction replaced a file that `MERGE/DELETE` read or targeted for positional delete |
| **`MERGE` + `MERGE` (disjoint partitions)** | Conflict-free (with partition filter in `ON`) | `conflictDetectionFilter` proves modified partitions do not intersect |
| **`MERGE` + `MERGE` (same partition)** | **Conflict** | Overlapping modified files trigger OCC retry or `CommitFailedException` |

## Retry Budget & `CommitStateUnknownException`

Two production configuration details prevent transient burst failures and accidental data loss during catalog timeouts.

### Exponential Backoff + Jitter

Tune `'commit.retry.num-retries' = '10'` (default `4`), `'commit.retry.min-wait-ms' = '200'`, and `'commit.retry.max-wait-ms' = '10000'` to absorb contention bursts without thundering herds.

Metadata-only rebase retries inside `commit()` are near-instant, whereas query-level retries (when `DELETE` or `MERGE` target files were compacted away) require Spark or Flink to re-execute or fail.

### Handling `CommitStateUnknownException`

If a network timeout occurs *after* sending the HTTP CAS request to the REST catalog, the client cannot tell whether the server committed or rejected it.

Iceberg throws `CommitStateUnknownException` and **refuses to blindly retry** or delete staged Parquet files—protecting the table from deleting data that actually committed.

> **Watch Out:** Never wrap `CommitStateUnknownException` in an automatic cleanup hook that deletes staged files; inspect the catalog's latest snapshot first before retrying.

## Worked Examples

Using `occ_snapshot_timeline` (`commit_attempts`), let's evaluate which concurrent transactions starting from `base_version = 5` rebase cleanly versus require a retry.

Sample input table `commit_attempts`:

| tx_id | writer_name | base_version | commit_op | target_partition | target_file | commit_order |
|---|---|---|---|---|---|---|
| `tx-10` | `stream_ingest` | 5 | `APPEND` | `dt=2025-03-10` | `f_stream_55.parquet` | 1 |
| `tx-11` | `compactor` | 5 | `REPLACE` | `dt=2025-03-08` | `f_old_1.parquet` | 2 |
| `tx-12` | `gdpr_delete` | 5 | `DELETE` | `dt=2025-03-08` | `f_old_1.parquet` | 3 |
| `tx-13` | `backfill_job` | 5 | `APPEND` | `dt=2025-03-10` | `f_backfill_9.parquet` | 4 |

### Example 1: Basic — Listing Concurrent Commit Attempts

*(Uses preloaded table `commit_attempts` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="occ_snapshot_timeline"
SELECT
  commit_order,
  tx_id,
  writer_name,
  base_version,
  commit_op,
  target_partition,
  target_file
FROM commit_attempts
ORDER BY commit_order;
```

*Expected output:* Four rows ordered `1` through `4`, all sharing `base_version = 5`.

*Step-by-step trace:*

1. `FROM commit_attempts` reads all four concurrent writers that began reading from snapshot `v5`.
2. `ORDER BY commit_order` sequences the exact order in which each job reaches the Iceberg catalog's CAS endpoint: `stream_ingest` (`1`), `compactor` (`2`), `gdpr_delete` (`3`), and `backfill_job` (`4`).

*Why this output happened:* Four writers (`stream_ingest`, `compactor`, `gdpr_delete`, `backfill_job`) all read snapshot `v5` concurrently and attempt to commit in `commit_order` `1..4`.

### Example 2: Practical Pipeline Case — Evaluating OCC Rebase vs. Conflict Outcome

*(Uses preloaded table `commit_attempts` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="occ_snapshot_timeline"
SELECT
  c.commit_order,
  c.tx_id,
  c.writer_name,
  c.commit_op,
  c.target_file,
  CASE
    WHEN EXISTS (
      SELECT 1
      FROM commit_attempts prev
      WHERE prev.commit_order < c.commit_order
        AND prev.target_file = c.target_file
        AND prev.commit_op IN ('REPLACE', 'DELETE')
    ) THEN 'CONFLICT_RETRY_REQUIRED'
    ELSE 'CLEAN_REBASE_COMMIT'
  END AS occ_outcome
FROM commit_attempts c
ORDER BY c.commit_order;
```

*Expected output:* `tx-10`, `tx-11`, and `tx-13` return `CLEAN_REBASE_COMMIT`; `tx-12` (`gdpr_delete`) returns `CONFLICT_RETRY_REQUIRED`.

*Step-by-step trace:*

1. `tx-10` (`APPEND`, `f_stream_55.parquet`): no earlier commit exists (`prev.commit_order < 1` is empty) -> `CLEAN_REBASE_COMMIT` (`v5 -> v6`).
2. `tx-11` (`REPLACE`, `f_old_1.parquet`): earlier commit `tx-10` touched `f_stream_55.parquet`, not `f_old_1.parquet` -> `CLEAN_REBASE_COMMIT` (rebases onto `v6 -> v7`).
3. `tx-12` (`DELETE`, `f_old_1.parquet`): `EXISTS` finds `tx-11` (`commit_order = 2 < 3`) which already ran `REPLACE` on `f_old_1.parquet`! Because `f_old_1.parquet` no longer exists in `v7`, `tx-12` returns `CONFLICT_RETRY_REQUIRED`.
4. `tx-13` (`APPEND`, `f_backfill_9.parquet`): appends a brand-new file; no earlier `REPLACE`/`DELETE` touched `f_backfill_9.parquet` -> `CLEAN_REBASE_COMMIT`.

*Why this output happened:* `tx-10` (`APPEND`), `tx-11` (`REPLACE` on `f_old_1.parquet`), and `tx-13` (`APPEND` on `dt=2025-03-10`) have zero overlapping removals and rebase cleanly. Only `tx-12` (`gdpr_delete`) conflicts because `tx-11` already replaced `f_old_1.parquet`!

### Example 3: Edge Case — Partition-Scoping `MERGE INTO` and Tuning OCC Retries

```sql reference="Iceberg SQL"
-- Scope MERGE ON predicate to the partition key so parallel day-backfills don't collide!
MERGE INTO prod.fact_orders AS t
USING staging.orders_2025_03_10 AS s
ON t.order_date = s.order_date
  AND t.order_id = s.order_id
WHEN MATCHED THEN UPDATE SET *
WHEN NOT MATCHED THEN INSERT *;

-- Increase OCC retry budget on high-concurrency tables
ALTER TABLE prod.fact_orders SET TBLPROPERTIES (
  'commit.retry.num-retries' = '10',
  'commit.retry.min-wait-ms' = '200'
);
```

*Why this matters:* Without `t.order_date = s.order_date` (or a static filter like `AND t.order_date = DATE '2025-03-10'`) in the `ON` clause, Iceberg's `conflictDetectionFilter` scans and locks *the entire table*, causing unrelated daily backfills to abort each other!

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Running parallel `MERGE INTO` backfills across dates without putting the partition column (`t.order_date = s.order_date`) inside the `ON` condition, causing every parallel backfill to conflict on table-wide validation.
- ✅ **Right:** Always scope `MERGE ... ON` predicates with explicit partition bounds (`t.order_date = DATE '2025-03-10'` or `t.order_date = s.order_date`) so Iceberg narrows `conflictDetectionFilter` strictly to the touched partitions.
- ❌ **Wrong:** Scheduling heavy `rewrite_data_files` compaction during peak `DELETE` / `MERGE` / GDPR windows on the exact same hot partition (`today`), causing `MERGE` jobs to fail with `CommitFailedException` after compaction replaces their target files.
- ✅ **Right:** Restrict compaction (`where => 'order_date < current_date()'`) to settled partitions when heavy mutations run on today's data, or sequence compaction after the daily `MERGE` window in Airflow/Dagster.
- ❌ **Wrong:** Leaving `commit.retry.num-retries = 4` (the default) on a table with `20+` concurrent Flink/Spark writers, causing transient CAS contention failures under burst load.
- ✅ **Right:** Raise `'commit.retry.num-retries' = '10'`–`'12'` and `'commit.retry.max-wait-ms' = '10000'` so fast metadata rebases ride out brief commit bursts smoothly.

## When to Use & Comparisons

| Concurrency Scenario | Recommended Pattern | Isolation / Config |
|---|---|---|
| Multiple streaming writers appending data | Run freely—Iceberg `APPEND`s never conflict | Default `serializable` + `num-retries = 10` |
| Parallel backfills on distinct dates | Include partition column in `MERGE ... ON` | Partition-scoped `ON` predicate |
| Continuous `APPEND` stream + batch `MERGE` | Avoid false conflicts on newly appended partitions | `'write.isolation.level' = 'snapshot'` (if safe) |
| Compaction vs concurrent `MERGE` on hot partition | Separate schedules or filter `where => ...` to settled dates | Orchestrate or partition-scope compaction |

> **Rule of thumb:** `APPEND`s scale effortlessly to dozens of concurrent writers, whereas `REPLACE` (compaction) and `DELETE`/`MERGE` on the **exact same active files** are mutually incompatible—separate them in time or by partition boundary (`dt < today`).

## Key Takeaways

- Iceberg uses **Optimistic Concurrency Control (OCC)**: readers never block writers, and writers validate overlapping files only at catalog CAS commit time.
- Disjoint commits (`APPEND + APPEND`, or `COMPACT` + `APPEND` on different files) rebase in metadata with zero Parquet rewrites.
- `REPLACE` (compaction) and `DELETE`/`MERGE` conflict whenever compaction removes a file that an in-flight mutation job read or marked for deletion.
- Always include partition predicates in `MERGE ... ON` so `conflictDetectionFilter` scopes validation to touched partitions rather than the whole table.
- Tune `commit.retry.num-retries` and `commit.retry.min-wait-ms`, and keep compaction off hot partitions during active `MERGE` windows.
