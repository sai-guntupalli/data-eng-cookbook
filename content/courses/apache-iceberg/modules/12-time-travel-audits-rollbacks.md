---
id: ice-12-time-travel-audits-rollbacks
moduleId: mod-6
order: 1
title: "Time Travel Queries, Audits & Instant Rollbacks"
estimatedMinutes: 15
tags: [Time Travel, Rollback, Audits, Snapshots, Incident Recovery]
linkedChallengeIds: [lh-ch-4]
---

## Immutable Snapshots for Time Travel, Diffing, and Instant Rollback

Imagine a buggy ETL deploy overwrites `prod.orders` at `12:00 PM` with duplicated revenue rows or `NULL` prices, and dashboards break at `1:30 PM`. Recovering a raw Hive directory table means hunting S3 object versions or restoring backups for hours while production stays down.

> **Key Idea:** Every Iceberg commit creates an immutable **Snapshot** whose Parquet files remain untouched until explicitly expired, unlocking **Time Travel**, **Snapshot Diffing**, and **Instant `O(1)` Rollbacks** with zero data copying.

```diagram title="Zero-Copy Time Travel & Instant Rollback"
[101: 08:00 APPEND] ──▶ [102: 10:00 REPLACE] ──▶ [103: 12:00 BAD]
                              ▲                          │
                              │   rollback_to_snapshot   │
                              └──────────────────────────┘
                            (O(1) pointer move; 103 stays in log)
```

### Three Zero-Copy Snapshot Superpowers

- **Point-in-Time Time Travel:** Query the exact table state at a `snapshot_id` or timestamp (`09:55 AM`) for debugging, ML model reproducibility, or financial audits.
- **Snapshot Diffing / Incremental Reads:** Inspect the exact rows or files added and deleted between snapshot `101` and snapshot `103`.
- **Instant `O(1)` Rollbacks:** Move the catalog's `current-snapshot-id` pointer backward to a known-good snapshot in under a second—recovering petabyte tables instantaneously.

## How Time Travel Resolves a Snapshot

Inside `metadata.json`, Iceberg maintains two complementary structures to track table lineage:

- **`snapshots[]`:** Maps each `snapshot-id` to its `timestamp-ms`, `parent-snapshot-id`, `operation`, and `manifest-list` (`snap-*.avro`).
- **`snapshot-log[]`:** Records the wall-clock history of when `current-snapshot-id` changed (crucial whenever rollbacks occur).

### Version vs. Timestamp Resolution

- **By version (`VERSION AS OF 102` / Trino `FOR VERSION AS OF 102`):** The query planner bypasses `current-snapshot-id` and reads `snap-102.avro` directly.
- **By timestamp (`TIMESTAMP AS OF '2025-03-10 11:00:00'`):** Iceberg scans `snapshot-log[]` (and `snapshots[]`) for the latest snapshot whose commit timestamp is **`<=` the requested timestamp** and plans against that Manifest List.

## Instant Rollback vs. `set_current_snapshot` vs. `cherrypick_snapshot`

During an incident, Iceberg provides distinct recovery procedures—and picking the right one avoids ancestor errors.

### Choosing the Right Recovery Procedure

| Recovery Procedure | How It Moves the Pointer | Ancestor Requirement & Edge Behavior |
|---|---|---|
| `system.rollback_to_snapshot('t', id)` | Moves `main` back to an earlier snapshot `id` | **Requires `id` to be an ancestor** of current `main`! Fails if `id` is on a separate branch or already expired. |
| `system.rollback_to_timestamp('t', ts)` | Moves `main` to last ancestor strictly `< ts` | Fails if no ancestor snapshot exists before `ts`. |
| `system.set_current_snapshot('t', id)` | Sets `main` to *any* live snapshot `id` (or named ref) | Works even for **non-ancestor** snapshots (for example, switching back forward after testing a rollback!). |
| `system.cherrypick_snapshot('t', id)` | Re-applies a specific `append` or dynamic overwrite snapshot | Creates a **new snapshot** on top of `main` without touching intermediate bad commits; idempotent via `wap.id`. |

### What Happens to the Bad Snapshot (`103`)?

After `rollback_to_snapshot('prod.orders', 102)`, snapshot `103` is **not deleted** immediately. It stays inside `metadata.json` (`is_current_ancestor = false` in `.history`) so engineers can query `VERSION AS OF 103` for post-mortem root-cause analysis until `expire_snapshots` eventually cleans it up.

## Auditing Lineage via `.snapshots`, `.history`, and Incremental Changelogs

Two built-in metadata tables plus one changelog procedure make production audits effortless:

- **`prod.orders.history`:** Exposes `made_current_at`, `snapshot_id`, `parent_id`, and `is_current_ancestor`. After rolling back `103 -> 102`, `103` shows `is_current_ancestor = false`, immediately flagging the rollback in audit trails.
- **`prod.orders.snapshots`:** Shows `operation` (`append`, `overwrite`, `replace`, `delete`) and `summary` (`added-records`, `deleted-records`, `total-records`) so you can spot an unexpected 50% row drop in seconds.
- **Incremental CDC (`create_changelog_view` / `start-snapshot-id`):** Reads only files added or deleted between two snapshots, avoiding full-table comparisons when auditing what a bad job modified.

## Worked Examples

Using `occ_snapshot_timeline` (`snapshot_history`), let's reconstruct point-in-time table state and audit file differences between snapshots.

Sample input table `snapshot_history`:

| snapshot_id | committed_at | operation | file_path | action | record_count |
|---|---|---|---|---|---|
| 101 | `2025-03-10 08:00:00` | `APPEND` | `f1.parquet` | `ADD` | 100,000 |
| 101 | `2025-03-10 08:00:00` | `APPEND` | `f2.parquet` | `ADD` | 120,000 |
| 102 | `2025-03-10 10:00:00` | `REPLACE` | `f1.parquet` | `REMOVE` | 100,000 |
| 102 | `2025-03-10 10:00:00` | `REPLACE` | `f2.parquet` | `REMOVE` | 120,000 |
| 102 | `2025-03-10 10:00:00` | `REPLACE` | `f_compacted.parquet` | `ADD` | 220,000 |
| 103 | `2025-03-10 12:00:00` | `APPEND` | `f3.parquet` | `ADD` | 45,000 |

### Example 1: Basic — Inspecting the Snapshot Audit Log

*(Uses preloaded table `snapshot_history` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="occ_snapshot_timeline"
SELECT
  snapshot_id,
  committed_at,
  operation,
  action,
  file_path,
  record_count
FROM snapshot_history
ORDER BY committed_at ASC, action DESC, file_path ASC;
```

*Expected output:* Six audit entries chronologically ordered across snapshots `101`, `102`, and `103`.

*Step-by-step trace:*

1. At `08:00:00` (`101`, `APPEND`), two files (`f1.parquet`, `f2.parquet`) are added (`220,000` records total).
2. At `10:00:00` (`102`, `REPLACE` compaction), both `f1.parquet` and `f2.parquet` are marked `REMOVE` while `f_compacted.parquet` (`220,000` records) is marked `ADD`—net zero row change, cleaner layout.
3. At `12:00:00` (`103`, `APPEND`), `f3.parquet` (`45,000` records) is added.

*Why this output happened:* Snapshot `101` added `f1` and `f2` (`220k` rows). Snapshot `102` compacted them (`REMOVE f1, f2` and `ADD f_compacted.parquet`). Snapshot `103` appended `f3.parquet`.

### Example 2: Practical Pipeline Case — Reconstructing Files `TIMESTAMP AS OF '2025-03-10 11:00:00'`

*(Uses preloaded table `snapshot_history` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="occ_snapshot_timeline"
WITH as_of_state AS (
  SELECT
    snapshot_id,
    file_path,
    action,
    record_count
  FROM snapshot_history
  WHERE committed_at <= TIMESTAMP '2025-03-10 11:00:00'
  QUALIFY ROW_NUMBER() OVER (
    PARTITION BY file_path
    ORDER BY committed_at DESC, snapshot_id DESC, CASE WHEN action = 'ADD' THEN 1 ELSE 2 END ASC
  ) = 1
)
SELECT
  snapshot_id,
  file_path,
  record_count
FROM as_of_state
WHERE action = 'ADD'
ORDER BY file_path;
```

*Expected output:* One active file: `snapshot_id = 102 | f_compacted.parquet | 220000`.

*Step-by-step trace:*

1. `WHERE committed_at <= TIMESTAMP '2025-03-10 11:00:00'` excludes snapshot `103` (`12:00:00`), leaving only snapshots `101` and `102`.
2. `QUALIFY ROW_NUMBER() OVER (PARTITION BY file_path ORDER BY committed_at DESC, ...)` picks each file's latest state up to `11:00 AM`: `f1.parquet` -> `REMOVE` (at `102`), `f2.parquet` -> `REMOVE` (at `102`), and `f_compacted.parquet` -> `ADD` (at `102`).
3. `WHERE action = 'ADD'` keeps only files currently live at `11:00 AM`: `f_compacted.parquet` (`220,000` records).

*Why this output happened:* At `11:00 AM`, snapshot `103` (`12:00 PM`) had not committed yet. `f1` and `f2` were replaced in `102`, so only `f_compacted.parquet` (`220,000` records) is active.

### Example 3: Edge Case — Time Travel, Diffing, and Incident Rollback in Iceberg SQL

```sql reference="Iceberg SQL"
-- 1. Compare current row count vs before the 12:00 PM commit
SELECT
  (SELECT COUNT(*) FROM prod.orders) AS current_rows,
  (SELECT COUNT(*) FROM prod.orders TIMESTAMP AS OF '2025-03-10 11:00:00') AS rows_at_11am;

-- 2. Instant zero-copy rollback to snapshot 102
CALL system.rollback_to_snapshot('prod.orders', 102);

-- 3. Or selectively re-apply a later good append snapshot after rolling back
CALL system.cherrypick_snapshot('prod.orders', 104);
```

*Why this matters:* `rollback_to_snapshot` requires that snapshot `102` has **not** already been expired by `expire_snapshots`—another reason to keep at least 5–7 days of snapshot history! Also note: if `103` was a bad commit and `104` was a good `append` after `103`, you can roll back to `102` and `cherrypick_snapshot(104)` to salvage `104` cleanly.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Expiring snapshots aggressively every night (`retain_last => 1` with `older_than => now()`), then discovering during a Tuesday incident that Monday's snapshots were already purged—making both Time Travel and `rollback_to_snapshot` impossible!
- ✅ **Right:** Retain at least `5–7 days` of snapshot history (`history.expire.max-snapshot-age-ms = 604800000`, `min-snapshots-to-keep = 5`) and pin critical regulatory closes permanently with **Tags** (`CREATE TAG month_end ... RETAIN 365 DAYS`).
- ❌ **Wrong:** Trying to run `rollback_to_snapshot('prod.orders', 104)` to move *forward* again after rolling back to `102`, and hitting an error because `104` is not an ancestor of `102`.
- ✅ **Right:** Use `system.rollback_to_snapshot` only to revert to an ancestor on `main`, and use `system.set_current_snapshot` (to jump to any non-ancestor live snapshot) or `system.cherrypick_snapshot` (to re-apply an append commit cleanly).
- ❌ **Wrong:** Assuming `VERSION AS OF` / `TIMESTAMP AS OF` automatically freezes a snapshot indefinitely even across `expire_snapshots` runs.
- ✅ **Right:** Time Travel queries fail once the target snapshot expires; if an ML training run or financial audit needs a guaranteed historical snapshot weeks or months later, create an immutable **Tag** (`CREATE TAG ml_train_v4 AS OF VERSION 102 RETAIN 180 DAYS`).

## When to Use & Comparisons

| Task | Command (Spark SQL) | Rewrites Data? |
|---|---|---|
| Query yesterday's table for debugging/ML reproducibility | `SELECT * FROM t TIMESTAMP AS OF '...'` | No |
| Revert production table to an ancestor snapshot `102` | `CALL system.rollback_to_snapshot('t', 102)` | No (`O(1)` pointer swap) |
| Move `main` pointer to any live snapshot (including non-ancestors) | `CALL system.set_current_snapshot('t', 104)` | No (`O(1)` pointer swap) |
| Re-apply a good `append` snapshot after rollback | `CALL system.cherrypick_snapshot('t', 104)` | No (metadata commit) |
| Protect a snapshot past normal expiration window | `ALTER TABLE t CREATE TAG month_end AS OF VERSION 102` | No |

> **Rule of thumb:** Always inspect `.snapshots` and `.history` (`is_current_ancestor`) *before* and *after* a rollback, and remember that Time Travel is only as deep as your `expire_snapshots` retention window (unless pinned by a Tag).

## Key Takeaways

- Time Travel (`VERSION AS OF` / `TIMESTAMP AS OF`) reads an older snapshot's Manifest List with zero data copying.
- `rollback_to_snapshot` reverts bad production commits in milliseconds via an `O(1)` catalog pointer update, leaving the rolled-back snapshot inspectable until expiration.
- Use `set_current_snapshot` to switch to non-ancestor snapshots and `cherrypick_snapshot` to re-apply good append commits cleanly after a rollback.
- Time Travel and rollbacks only work for snapshots that have not yet been removed by `expire_snapshots`—keep `5–7 days` of snapshots and pin long-term milestones with **Tags**.
- Query `.snapshots` and `.history` to audit operations, row deltas, and rollback lineage in milliseconds.
