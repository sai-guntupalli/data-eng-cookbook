---
id: sql-29-dedup-latest-snapshot-qualify
moduleId: mod-10
order: 1
title: Deduplication, Latest-Snapshot & QUALIFY Patterns
estimatedMinutes: 14
tags: [Deduplication, QUALIFY, CDC, Tombstones, ARG_MAX, Latest Snapshot]
linkedChallengeIds: [sql-ch-25, sql-ch-26]
---

## Turning Append-Only Streams and CDC Logs into Current-State Snapshots

### Append-Only Ingestion and CDC Event Trails

In textbook relational databases, every entity has a single clean row updated in place. In real-world data engineering, however, raw ingestion layers (**Bronze / Staging**) are immutable append-only event logs. Kafka and Kinesis guarantee **at-least-once delivery** (so network retries emit duplicate events), webhook receivers re-fire identical payloads, and Debezium/DMS Change Data Capture (CDC) streams emit a sequential trail of `'c'` (create), `'u'` (update), and `'d'` (delete) rows for every primary key.

Turning that messy raw stream into a trustworthy **Silver / Current-State Snapshot** table is one of the highest-frequency tasks in production ETL and data engineering interviews.

### Non-Deterministic Ties and Zombie Records

Two silent bugs ruin deduplication pipelines daily: omitting a **deterministic tie-breaker** (making repeated pipeline runs flip winners randomly) and filtering out `'d'` delete rows *before* deduplicating (which brings deleted accounts back to life as **"zombie records"**!).

## Deterministic Deduplication & Tie-Breaker Discipline

A deduplication query picks exactly `1` winner per natural primary key (`PARTITION BY key`). What happens when two events for the same user share the **exact same timestamp** (which happens constantly during bulk database updates inside a single OLTP transaction, or when two events land in the same millisecond)?
- If you write `ORDER BY updated_at DESC` alone, the database breaks ties by arbitrary physical file order—meaning a table compaction or worker re-shuffle changes which row wins (**non-idempotent**)!
- **Golden rule:** Always append a strictly monotonic secondary tie-breaker column: `ORDER BY ts_ms DESC, lsn DESC` (log sequence number), `ORDER BY updated_at DESC, event_id DESC`, or `ingested_at DESC, file_row_number DESC`.

Also watch out for `NULL`s inside `PARTITION BY` or `ORDER BY`:
- `PARTITION BY` treats all `NULL` keys as **one single group**—if 500,000 anonymous events have `user_id IS NULL`, deduplicating by `user_id` collapses all 500,000 rows down to 1 row! Always filter or guard `NULL` keys first.
- Add `NULLS LAST` when sorting descending on nullable timestamps (`ORDER BY updated_at DESC NULLS LAST, id DESC`) in Postgres/DuckDB so corrupt `NULL` timestamps never beat valid recent records!

## CDC Tombstone Deletes & Avoiding Zombie Records

In CDC logs (`op IN ('c', 'u', 'd')`), the order of operations is sacred:

```diagram title="CDC Deduplication Without Zombie Records"
Raw CDC Log (op IN 'c','u','d'; ts_ms; lsn)
   │
   ▼  Step 1: Deduplicate ACROSS ALL OPS (keep 'd' tombstones!)
   │          QUALIFY ROW_NUMBER() OVER (
   │            PARTITION BY id ORDER BY ts_ms DESC, lsn DESC
   │          ) = 1
   ▼  Step 2: Filter tombstones ONLY in the OUTER query
              WHERE op <> 'd'
```

Trace why filtering `'d'` *before* `ROW_NUMBER()` creates **zombie records**:
Suppose Account `2` was created at `t=1000` (`op='c'`) and deleted at `t=2000` (`op='d'`). If you put `WHERE op <> 'd'` in Step 1, you delete the `t=2000` tombstone from the input—leaving `('c', t=1000)` as the newest remaining row for Account `2`, resurrecting a deleted customer in production! Deduplicating **all** operations first lets `t=2000 ('d')` win `ROW_NUMBER = 1`, and then the outer `WHERE op <> 'd'` cleanly drops Account `2` from the live table.

## `QUALIFY` vs. CTE vs. `ARG_MAX` (`O(N log N)` vs. `O(N)`)

Three SQL idioms solve latest-snapshot deduplication, with distinct portability and memory footprints:

| Idiom | How It Executes Internally | Memory / Speed | Engine Support |
|---|---|---|---|
| **`QUALIFY ROW_NUMBER() ... = 1`** | Sorts each partition and filters at Logical Step 6 | `O(N log K)` per partition; concise 1-block SQL | DuckDB, Snowflake, BigQuery, Databricks |
| **CTE (`ROW_NUMBER()`) + Outer `WHERE rn = 1`** | Identical plan to `QUALIFY`, 1 extra CTE wrapper | `O(N log K)` | **100% portable** (Postgres, MySQL 8+, SQL Server, Oracle) |
| **`ARG_MAX(col, (ts, lsn))` / `MAX_BY`** | Single-pass hash aggregation comparing max tuple | **`O(N)` streaming**—no full partition sort! | DuckDB, Spark/Databricks (`MAX_BY`), Trino |
| **`DISTINCT ON (key)`** | Single-pass sort/hash keeping first row per key | Fast, compact | PostgreSQL, DuckDB (non-ANSI!) |

When you only need the latest values of 1–3 columns (`ARG_MAX(salary, (effective_date, change_seq))`), `ARG_MAX` avoids sorting entire multi-gigabyte partitions. When you need all 40 columns of the winning row, `QUALIFY ROW_NUMBER() ... = 1` (or CTE + `WHERE rn = 1`) is cleaner.

## Worked Examples

**Example 1: Basic — deduplicating an event stream with `QUALIFY` (`events_stream`)**

*(Uses preloaded table `events` — click **View Setup** to inspect the full input data.)*

In `events`, `user_id = 2` has two identical `'/home'` views on `2025-01-01`: `e7` at `08:00:00` and `e8` at `08:05:00`. Keep only the **earliest** event per `(user_id, event_date, page)` deterministically:

```sql runnable="sql" dataset="events_stream"
SELECT event_id, user_id, event_ts, event_type, page
FROM events
QUALIFY ROW_NUMBER() OVER (
  PARTITION BY user_id, event_date, page
  ORDER BY event_ts ASC, event_id ASC
) = 1
ORDER BY user_id, event_ts, event_id;
```

**Expected Output (subset around `user_id = 2`):**

| `event_id` | `user_id` | `event_ts` | `event_type` | `page` |
|---|---|---|---|---|
| `e7` | `2` | `2025-01-01 08:00:00` | `view` | `/home` |
| `e9` | `2` | `2025-01-02 08:30:00` | `click` | `/pricing` |
| `e10` | `2` | `2025-01-04 09:00:00` | `view` | `/docs` |

**Step-by-step trace:**
1. `PARTITION BY user_id, event_date, page` places `e7` and `e8` into the same partition `(2, 2025-01-01, '/home')`. Notice `user_id = 1`'s `'/home'` views on `Jan 1`, `Jan 2`, and `Jan 5` fall into *different* `event_date` partitions, so all three survive.
2. `ORDER BY event_ts ASC, event_id ASC` ranks `e7 (08:00:00)` as `1` and `e8 (08:05:00)` as `2`.
3. `QUALIFY ... = 1` drops `e8` right at Logical Step 6 without needing an outer CTE wrapper, reducing `12` events to `11` clean deduplicated rows.

**Example 2: Practical pipeline case — CDC latest-state snapshot with tombstone deletes & `lsn` tie-breaking**

Process a raw CDC batch where ID `1` receives two events at the exact same millisecond (`ts_ms = 1000`, differentiated by `lsn = 1` and `lsn = 2`) and ID `2` is deleted at `ts_ms = 2000`:

| `id` | `plan` | `op` | `ts_ms` | `lsn` |
|---|---|---|---|---|
| `1` | `'free'` | `'c'` | `1000` | `1` |
| `1` | `'pro'` | `'u'` | `1000` | `2` |
| `2` | `'free'` | `'c'` | `1000` | `3` |
| `2` | `'free'` | `'d'` | `2000` | `4` |
| `3` | `'enterprise'` | `'c'` | `1500` | `5` |

```sql runnable="sql"
WITH cdc_log AS (
  SELECT 1 AS id, 'free' AS plan, 'c' AS op, 1000 AS ts_ms, 1 AS lsn
  UNION ALL SELECT 1, 'pro', 'u', 1000, 2
  UNION ALL SELECT 2, 'free', 'c', 1000, 3
  UNION ALL SELECT 2, 'free', 'd', 2000, 4
  UNION ALL SELECT 3, 'enterprise', 'c', 1500, 5
),
latest_op AS (
  SELECT id, plan, op, ts_ms, lsn
  FROM cdc_log
  QUALIFY ROW_NUMBER() OVER (
    PARTITION BY id
    ORDER BY ts_ms DESC, lsn DESC
  ) = 1
)
SELECT id, plan, ts_ms
FROM latest_op
WHERE op <> 'd'
ORDER BY id;
```

**Expected Output:**

| `id` | `plan` | `ts_ms` |
|---|---|---|
| `1` | `pro` | `1000` |
| `3` | `enterprise` | `1500` |

**Step-by-step trace:**
1. Inside `latest_op`, `ROW_NUMBER()` runs **before** any `op <> 'd'` filter:
   - Partition `1`: `(1000, lsn=2)` beats `(1000, lsn=1)`, selecting `('pro', 'u')`.
   - Partition `2`: `(2000, lsn=4, 'd')` beats `(1000, lsn=3, 'c')`, selecting the `'d'` tombstone!
   - Partition `3`: `('enterprise', 'c')` wins trivially.
2. In the outer `SELECT`, `WHERE op <> 'd'` drops partition `2`'s winning tombstone row—so ID `2` vanishes permanently instead of resurrecting `'free'`!

**Example 3: Edge case — `O(N)` `ARG_MAX` shortcut vs. window sorting (`employees_dept`)**

*(Uses preloaded table `salary_history` — click **View Setup** to inspect the full input data.)*

Retrieve each employee's latest salary and most recent effective date in `salary_history` without allocating a window sort:

```sql runnable="sql" dataset="employees_dept"
SELECT
  emp_id,
  ARG_MAX(salary, (effective_date, change_seq)) AS latest_salary,
  MAX(effective_date) AS last_changed_date
FROM salary_history
GROUP BY emp_id
ORDER BY emp_id;
```

**Expected Output:**

| `emp_id` | `latest_salary` | `last_changed_date` |
|---|---|---|
| `2` | `185000.0` | `2023-03-01` |
| `3` | `185000.0` | `2023-01-01` |
| `6` | `175000.0` | `2024-01-01` |

**Step-by-step trace:**
1. Notice we pass a **composite tuple `(effective_date, change_seq)`** as the ordering key to `ARG_MAX`—if an employee ever got two salary adjustments on the exact same `effective_date`, `change_seq` breaks the tie cleanly!
2. `ARG_MAX` tracks only the single best `(key, value)` pair per `emp_id` in hash-aggregation memory (`O(1)` memory per group vs. buffering all historical rows for a sort), returning `185000.0` (`2023-03-01`) for `emp_id = 2`, `185000.0` (`2023-01-01`) for `emp_id = 3`, and `175000.0` (`2024-01-01`) for `emp_id = 6`.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Putting `WHERE op <> 'd'` inside the deduplication CTE before `ROW_NUMBER()` runs—drops the delete tombstone and resurrects the prior `'c'`/`'u'` row as a **zombie record**!
- ✅ **Right:** Deduplicate across **all** CDC operations (`'c'`, `'u'`, `'d'`) first, and apply `WHERE op <> 'd'` only in the outer query after the winning latest operation is chosen.

- ❌ **Wrong:** Writing `ORDER BY event_ts DESC` without a secondary tie-breaker column (`lsn`, `event_id`, `seq`), or forgetting `NULLS LAST` on nullable timestamps in Postgres/DuckDB.
- ✅ **Right:** Always specify a unique deterministic tie-breaker (`ORDER BY ts_ms DESC NULLS LAST, lsn DESC`).

- ❌ **Wrong:** Running `SELECT DISTINCT *` to deduplicate an event stream where duplicate deliveries received different `ingested_at` or `kafka_offset` metadata columns (`DISTINCT *` keeps every duplicate!).
- ✅ **Right:** Deduplicate strictly by the business primary/idempotency key using `PARTITION BY business_key` + `ROW_NUMBER() = 1`.

- ❌ **Wrong:** Deduplicating `PARTITION BY user_id` when `user_id` is `NULL` for anonymous traffic (collapses millions of distinct guests into 1 row!).
- ✅ **Right:** Filter `WHERE user_id IS NOT NULL` or fall back to `COALESCE(CAST(user_id AS VARCHAR), anonymous_id)` as the partition key.

## When to Use & Comparisons

| Pattern | Engine Support | Memory / Time Complexity | Best For |
|---|---|---|---|
| **`QUALIFY ROW_NUMBER() ... = 1`** | DuckDB, Snowflake, BigQuery, Databricks | `O(N log K)` partition sort; 1 query block | Cleanest syntax when selecting many columns of latest row |
| **CTE `ROW_NUMBER()` + `WHERE rn = 1`** | **All SQL engines** (Postgres, MySQL 8+, SQL Server) | `O(N log K)` partition sort | Cross-dialect portable production models |
| **`ARG_MAX(val, (ts, lsn))` / `MAX_BY`** | DuckDB, Spark/Databricks, Trino | **`O(N)` streaming hash agg** (lowest RAM!) | Pulling 1–3 latest attributes on massive multi-TB tables |
| **PostgreSQL `DISTINCT ON (id)`** | PostgreSQL, DuckDB | `O(N log N)` sort or hash | Quick Postgres-specific deduplication (remember outer `ORDER BY` must start with `id`!) |

**Rule of thumb:** Use `QUALIFY ROW_NUMBER() OVER (PARTITION BY pk ORDER BY ts DESC NULLS LAST, tie_breaker DESC) = 1` (or CTE + `WHERE rn = 1` for Postgres/SQL Server) as your default deduplication template, and switch to `ARG_MAX` / `MAX_BY` when optimizing billion-row single-attribute lookups.

## Key Takeaways

- Always pair timestamp ordering with a monotonic **tie-breaker** (`lsn`, `event_id`, `change_seq`) and `NULLS LAST` so deduplication is 100% deterministic and idempotent.
- In CDC pipelines, deduplicate across **all** operations (`'c'`, `'u'`, `'d'`) first, then filter `WHERE op <> 'd'` outside—never drop `'d'` rows before `ROW_NUMBER()`.
- Guard `PARTITION BY` keys against `NULL`s so anonymous records never collapse into a single bucket.
- `QUALIFY` removes one layer of CTE nesting in DuckDB, Snowflake, and BigQuery; use a CTE + outer `WHERE` when targeting PostgreSQL or SQL Server.
- `ARG_MAX(col, (ts, tie_breaker))` computes latest-row values in `O(N)` streaming aggregation without sorting entire partitions.
