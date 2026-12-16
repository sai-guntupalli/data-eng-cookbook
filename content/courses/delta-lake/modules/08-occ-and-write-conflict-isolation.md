---
id: dl-occ-and-write-conflict-isolation
moduleId: mod-4
order: 1
title: Optimistic Concurrency Control (OCC) & Write Conflict Isolation Levels
estimatedMinutes: 15
tags: [ACID, OCC, Concurrency, WriteSerializable, Serializable, Conflict Resolution]
---

## Parallel Lakehouse Writes via Optimistic Concurrency Control

In a busy production lakehouse, tables rarely have a single writer. A Structured Streaming job appends clickstream events every 60 seconds, a late-arriving backfill updates yesterday's partition, a GDPR job deletes a user's records, and an `OPTIMIZE` job compacts old small files—often at the exact same time.

### Lock-Free Execution & Commit-Time Conflict Checks
Holding coarse-grained table locks across S3 would stall streaming SLAs and leave expensive Spark clusters sitting idle. Instead, Delta Lake implements **Optimistic Concurrency Control (OCC)**: concurrent writers execute in parallel without acquiring upfront locks, write their candidate Parquet files optimistically, and only resolve potential conflicts at the final millisecond when attempting to commit `000...N.json` to `_delta_log/`.

Understanding Delta's OCC validation rules, isolation levels (`WriteSerializable` vs `Serializable`), exception classes, and Row-Level Concurrency prevents midnight pipeline failures and retry storms.

```diagram title="Delta Lake Optimistic Concurrency Control (OCC) Lifecycle"
Writer A (readVer=10) ─▶ writes Parquet ─▶ puts 0011.json ─▶ COMMITTED!
Writer B (readVer=10) ─▶ writes Parquet ─▶ tries 0011.json ─▶ 412 Exists
                                                │
      Inspects commits [11..head] for conflicts │
      ┌────────────────────────────────────────┴─────────────┐
      ▼                                                      ▼
[No overlapping files/predicates]                  [Conflict Detected!]
 Rebase & retry put 0012.json                       Abort + Throw Error
```

## The Four Steps of an OCC Commit Attempt

Suppose Writer A and Writer B both begin reading table snapshot `v10`:
1. **Record Read Set (`readVersion = 10`):** As Writer B scans data for its `UPDATE`, `DELETE`, or `MERGE`, Delta tracks **which files** Writer B read and **which partition/filter predicates** (`readPredicates`) it evaluated. A blind `APPEND` (`INSERT INTO`) reads zero existing files.
2. **Write New Parquet Files:** Both writers generate immutable Parquet files in parallel without blocking each other or existing readers.
3. **Attempt Mutual-Exclusion Commit (`v11`):** Writer A wins the race and atomically writes `000...011.json`. When Writer B tries to write `000...011.json`, the `LogStore` / conditional PUT rejects it (`FileAlreadyExists`).
4. **Conflict Check & Rebase:** Instead of blindly failing, Writer B reads `000...011.json` and checks whether Writer A's committed actions invalidate Writer B's work. If not, Writer B **rebases** its commit onto `v11` and atomically writes `000...012.json`—without recomputing its expensive Spark job!

## Full OCC Conflict-Resolution Matrix (Concurrent Writers)

| Writer A (Commits `v11` First) | Writer B (Started at `v10`, Tries to Rebase) | `WriteSerializable` (Default) | `Serializable` (Strict) | Exception / Reason When Blocked |
| :--- | :--- | :--- | :--- | :--- |
| **Blind `APPEND`** | **Blind `APPEND`** | **Succeeds** | **Succeeds** | Neither writer read existing files |
| **`UPDATE`/`DELETE`/`MERGE`** | **Blind `APPEND`** | **Succeeds** | **Fails** (`ConcurrentAppend`) | `WriteSerializable` allows blind appends concurrently; `Serializable` forbids them |
| **Blind `APPEND`** (diff partition) | **`UPDATE`/`DELETE`/`MERGE`** (scoped partition) | **Succeeds** | **Succeeds** | Partition predicates are disjoint (`dt=today` vs `dt=yesterday`) |
| **Blind `APPEND`** (same partition) | **`UPDATE`/`DELETE`/`MERGE`** (same partition) | **Fails** (`ConcurrentAppendException`) | **Fails** (`ConcurrentAppendException`) | Writer A added files matching Writer B's read predicate! |
| **`OPTIMIZE`** (`dataChange=false`) | **Blind `APPEND`** | **Succeeds** | **Succeeds** | `OPTIMIZE` only touches older files; appends add new files |
| **`OPTIMIZE`** (same partition) | **`DELETE` / `UPDATE`** (file-level) | **Fails** (`ConcurrentDeleteReadException`) | **Fails** (`ConcurrentDeleteReadException`) | `OPTIMIZE` removed files that `DELETE`/`UPDATE` read (unless Row-Level Concurrency!) |
| **`DELETE`** (same file) | **`DELETE`** (same file) | **Fails** (`ConcurrentDeleteDeleteException`) | **Fails** (`ConcurrentDeleteDeleteException`) | Both removed the exact same Parquet file |
| **`ALTER TABLE` (Schema/Protocol)** | **Any DML (`WRITE`/`MERGE`)** | **Fails** (`MetadataChanged` / `ProtocolChanged`) | **Fails** (`MetadataChanged` / `ProtocolChanged`) | Schema or table protocol changed mid-transaction |

## `WriteSerializable` vs `Serializable` and Row-Level Concurrency

Why does Delta default to **`WriteSerializable`** instead of **`Serializable`**?
In `WriteSerializable`, every committed transaction preserves a valid serial order for *writes*, while allowing a blind `APPEND` (such as a continuous streaming sink) to commit concurrently with an `UPDATE` or `DELETE`—even if the `UPDATE` read `v10` before the `APPEND` landed. That small relaxation avoids constant `ConcurrentAppendException` crashes on streaming-plus-backfill tables. Switch to **`Serializable`** (`ALTER TABLE t SET TBLPROPERTIES ('delta.isolationLevel' = 'Serializable')`) only when strict read-then-write serializability across concurrent blind appends is required (e.g., financial ledger reconciliation).

**Row-Level Concurrency (with Deletion Vectors):** Historically, file-level OCC aborted `OPTIMIZE + DELETE` or `MERGE + MERGE` whenever they touched *different rows* inside the **same 128 MB Parquet file**. When **Deletion Vectors** and **Row-Level Concurrency** are active, Delta compares modified row IDs inside the bitmap—allowing `UPDATE` on row 5 and `DELETE` on row 900,000 of the same file (or `OPTIMIZE` + concurrent `DELETE` in many engines) to resolve and commit cleanly!

## Worked Examples

Let's query `occ_commit_log` in `delta_occ_conflicts`, where 5 concurrent transactions all began reading from `read_version = 10`.

**Sample Input (`occ_commit_log`):**

| `tx_id` | `writer_job` | `read_version` | `op_type` | `target_partition` | `files_read` | `files_written` | `isolation_level` |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `tx-1` | `streaming_ingest` | `10` | `APPEND` | `dt=2025-03-10` | `none` | `f_stream_1.parquet` | `WriteSerializable` |
| `tx-2` | `backfill_job` | `10` | `APPEND` | `dt=2025-03-10` | `none` | `f_backfill_2.parquet` | `WriteSerializable` |
| `tx-3` | `optimize_compactor` | `10` | `OPTIMIZE` | `dt=2025-03-08` | `f_old_a.parquet` | `f_compact_8.parquet` | `WriteSerializable` |
| `tx-4` | `gdpr_delete` | `10` | `DELETE` | `dt=2025-03-08` | `f_old_a.parquet` | `f_old_a_dv.bin` | `WriteSerializable` |
| `tx-5` | `blind_append_etl` | `10` | `APPEND` | `dt=2025-03-11` | `none` | `f_new_11.parquet` | `Serializable` |

**Example 1: Detecting Which Concurrent Writers Conflict with `tx-3` (`OPTIMIZE`)**

Suppose `tx-3` (`OPTIMIZE` on `dt=2025-03-08`, reading and compacting `f_old_a.parquet`) wins the race and commits first as version `11`. Which remaining transactions reading `v10` can safely rebase and commit as `v12+`, and which hit an OCC conflict?

*(Uses preloaded table `occ_commit_log` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="delta_occ_conflicts"
WITH tx3 AS (
  SELECT target_partition, files_read
  FROM occ_commit_log
  WHERE tx_id = 'tx-3'
)
SELECT
  c.tx_id,
  c.writer_job,
  c.op_type,
  c.target_partition,
  c.isolation_level,
  CASE
    WHEN c.tx_id = 'tx-3' THEN 'COMMITTED_V11'
    WHEN c.op_type = 'APPEND' AND c.isolation_level = 'WriteSerializable'
      THEN 'AUTO_REBASE_OK (blind append)'
    WHEN c.op_type = 'APPEND' AND c.isolation_level = 'Serializable'
      THEN 'CONFLICT_CHECK (Serializable checks read predicates)'
    WHEN c.target_partition = tx3.target_partition
      THEN 'CONFLICT (ConcurrentDeleteRead: same partition/file)'
    ELSE 'AUTO_REBASE_OK'
  END AS occ_outcome
FROM occ_commit_log c
CROSS JOIN tx3
ORDER BY c.tx_id;
```

**Expected Output:**

| `tx_id` | `writer_job` | `op_type` | `target_partition` | `isolation_level` | `occ_outcome` |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `tx-1` | `streaming_ingest` | `APPEND` | `dt=2025-03-10` | `WriteSerializable` | `AUTO_REBASE_OK (blind append)` |
| `tx-2` | `backfill_job` | `APPEND` | `dt=2025-03-10` | `WriteSerializable` | `AUTO_REBASE_OK (blind append)` |
| `tx-3` | `optimize_compactor` | `OPTIMIZE` | `dt=2025-03-08` | `WriteSerializable` | `COMMITTED_V11` |
| `tx-4` | `gdpr_delete` | `DELETE` | `dt=2025-03-08` | `WriteSerializable` | `CONFLICT (ConcurrentDeleteRead: same partition/file)` |
| `tx-5` | `blind_append_etl` | `APPEND` | `dt=2025-03-11` | `Serializable` | `CONFLICT_CHECK (Serializable checks read predicates)` |

**Step-by-step trace:**
1. `tx-3` (`OPTIMIZE`) commits `v11`, emitting a `remove` (`dataChange=false`) for `f_old_a.parquet` and an `add` for `f_compact_8.parquet` on `dt=2025-03-08`.
2. `tx-1` and `tx-2` (`streaming_ingest` and `backfill_job`) are blind `APPEND`s (`files_read = 'none'`) on `dt=2025-03-10` under `WriteSerializable`. Even though `v11` landed while they ran, they have zero read-file overlap and rebase cleanly as `v12` and `v13`.
3. `tx-4` (`gdpr_delete`) read `f_old_a.parquet` at `v10` and wants to attach Deletion Vector `f_old_a_dv.bin` to it. Because `tx-3` just removed `f_old_a.parquet` in `v11`, Delta throws `ConcurrentDeleteReadException` under file-level OCC (`tx-4` must retry against `f_compact_8.parquet` unless Row-Level Concurrency / automatic retry handles it).
4. `tx-5` runs under strict `Serializable`, forcing Delta to validate whether any concurrent transaction's read set overlaps `tx-5`'s append before allowing rebase.

**Example 2: Narrowing Conflict Scope with Partition Predicates (Reference)**

```sql reference="Partition-Scoped MERGE to Prevent Cross-Partition OCC Conflicts"
-- BAD: Scanning entire table causes OCC conflict with concurrent partition appends
MERGE INTO silver.events t USING stg_today s ON t.event_id = s.event_id ...

-- GOOD: Add explicit partition predicate so Delta scopes conflict check to today only
MERGE INTO silver.events t
USING stg_today s
ON t.dt = '2025-03-10' AND t.event_id = s.event_id
WHEN MATCHED THEN UPDATE SET *
WHEN NOT MATCHED THEN INSERT *;
```

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Running `MERGE INTO` or `DELETE` without an explicit partition filter (`t.dt = ...`) while a streaming job simultaneously appends to today's partition.
  - Why it fails: Without a partition predicate in the `ON` or `WHERE` clause, Delta treats the entire table as the `readPredicate`—causing `ConcurrentAppendException` whenever a concurrent job adds a file anywhere in the table!
- ✅ **Right:** Include explicit partition bounds (e.g., `t.dt >= '2025-03-09' AND t.event_id = s.event_id`) or `replaceWhere` predicates so Delta restricts OCC conflict checks to matching partitions only.
- ❌ **Wrong:** Scheduling `OPTIMIZE` every 15 minutes on the exact same hot partition where continuous `MERGE`/`UPDATE` jobs run, without Deletion Vectors or Row-Level Concurrency.
  - Why it fails: `OPTIMIZE` replaces small files that `MERGE` just read at `v10`, triggering repeated `ConcurrentDeleteReadException` failures.
- ✅ **Right:** Enable **Deletion Vectors + Row-Level Concurrency**, or run `OPTIMIZE` on settled/older partitions (e.g., `WHERE dt < current_date()`) away from active `MERGE` windows.
- ❌ **Wrong:** Switching every table to `'delta.isolationLevel' = 'Serializable'` thinking "stricter is always better."
  - Why it fails: Under `Serializable`, even blind `APPEND` jobs conflict with concurrent `UPDATE`/`MERGE` jobs that scanned the table—causing cascading job failures in streaming + batch architectures.
- ✅ **Right:** Keep default **`WriteSerializable`** unless you have a strict cross-row financial invariant requiring `Serializable`.

## When to Use & Comparisons

| Isolation / Concurrency Mode | Concurrent Blind Appends + Updates? | Same-File `UPDATE` + `DELETE`? | Best Used For |
| :--- | :--- | :--- | :--- |
| **`WriteSerializable` (Default, File-Level)** | **Yes** (disjoint partitions or blind appends) | **No** (aborts on same file) | 90% of standard batch + streaming Delta pipelines |
| **`WriteSerializable` + Row-Level Concurrency (DVs)** | **Yes** | **Yes** (if different rows modified) | High-concurrency Silver tables with frequent `MERGE` + `OPTIMIZE` |
| **`Serializable`** | **No** (strict serial check) | **No** | Financial ledgers or audit tables forbidding concurrent blind appends |

**Decision Rules of Thumb:**
- Whenever you see `ConcurrentAppendException`, inspect `DESCRIBE HISTORY` around `readVersion`: 9 times out of 10, adding a partition filter to `MERGE`/`DELETE` fixes it permanently.
- Whenever you see `ConcurrentDeleteReadException` against `OPTIMIZE`, enable **Deletion Vectors** (unlocking Row-Level Concurrency) or stagger `OPTIMIZE` to run on completed partitions.
- Configure orchestrator retries (2–3 retries with jitter) on OCC-heavy `MERGE` tasks—automatic retries resolve transient races cleanly at the new version.

## Key Takeaways

- Delta Lake achieves multi-writer ACID on S3/ADLS/GCS without global locks via **Optimistic Concurrency Control (OCC)** at `_delta_log` commit time.
- If another commit lands while a writer runs, Delta checks whether the intervening commit touched files or predicates in the writer's **read set**—auto-rebasing if safe, or throwing a `Concurrent*Exception` if not.
- Default **`WriteSerializable`** allows concurrent blind `APPEND`s alongside `UPDATE`/`DELETE`; **`Serializable`** forbids them if read predicates overlap.
- Scoping `MERGE`/`UPDATE`/`DELETE` with **partition predicates** and enabling **Deletion Vectors (Row-Level Concurrency)** eliminates most real-world OCC conflicts.
- `MetadataChangedException` and `ProtocolChangedException` protect integrity when DDL (`ALTER TABLE`) runs concurrently with DML writes.
