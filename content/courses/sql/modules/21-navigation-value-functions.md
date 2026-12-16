---
id: sql-21-navigation-value-functions
moduleId: mod-7
order: 3
title: Navigation & Value Functions (LAG, LEAD, FIRST_VALUE, LAST_VALUE)
estimatedMinutes: 14
tags: [LAG, LEAD, FIRST_VALUE, LAST_VALUE, Time Series]
linkedChallengeIds: [sql-ch-05, sql-ch-12, sql-ch-15]
---

## Sequential Row Comparisons Without Self-Join Overhead

### Sequential Timeline Questions in Analytics

Event streams, financial ledgers, and HR history tables are inherently sequential: every row sits in a timeline alongside what happened right before it and right after it. Analysts and data engineers constantly ask sequential questions like *"How much did this employee's salary grow since their previous review?"*, *"What was the gap in minutes since the user's prior click?"*, or *"Turn point-in-time change logs into `[valid_from, valid_to)` SCD Type 2 intervals."*

### Single-Scan Navigation and Boundary Pitfalls

Before window functions, answering those questions required painful self-joins paired with correlated `MAX(date) < current_date` subqueries—queries that ran in `O(N^2)` time and broke easily on duplicate timestamps. **Navigation functions** (`LAG`, `LEAD`) and **value functions** (`FIRST_VALUE`, `LAST_VALUE`, `NTH_VALUE`) read neighboring or boundary rows directly within a single sorted window scan.

Understanding how `LAG`/`LEAD` handle boundary `NULL`s—and avoiding the notorious **`LAST_VALUE` default frame bug**—is essential for accurate time-series SQL.

## Navigation (`LAG`, `LEAD`) vs. Value (`FIRST_VALUE`, `LAST_VALUE`, `NTH_VALUE`)

| Function | Signature | What It Returns | Boundary / `NULL` Behavior |
|---|---|---|---|
| `LAG(col [, offset [, default]])` | `LAG(salary, 1, 0) OVER (...)` | Value from `offset` rows **before** current row | Returns `default` (or `NULL` if omitted) on the first `offset` rows of each partition |
| `LEAD(col [, offset [, default]])` | `LEAD(effective_date) OVER (...)` | Value from `offset` rows **after** current row | Returns `default` (or `NULL` if omitted) on the last `offset` rows of each partition |
| `FIRST_VALUE(col)` | `FIRST_VALUE(page) OVER (...)` | First value in the current **window frame** | Usually safe with default frame because default starts at `UNBOUNDED PRECEDING` |
| `LAST_VALUE(col)` | `LAST_VALUE(page) OVER (...)` | Last value in the current **window frame** | **Trap!** Default frame ends at `CURRENT ROW`, so it returns the current row unless frame is extended! |
| `NTH_VALUE(col, n)` | `NTH_VALUE(page, 2) OVER (...)` | `n`-th value inside the current **window frame** | Returns `NULL` for rows before the frame reaches `n` rows unless `UNBOUNDED FOLLOWING` is set |

```diagram title="LAG & LEAD Look Around the Current Row Within Each Partition"
Partition (sorted by event_ts, event_id):
  Row 1 (09:00) ◀─ LAG(ts) ─ [Row 2: 09:10] ─ LEAD(ts) ─▶ Row 3 (09:50)
  (LAG on Row 1 = NULL)                        (LEAD on Row 3 = NULL)
```

Notice two subtle points:
1. **`LAG` and `LEAD` ignore window frame clauses** (`ROWS`/`RANGE`)—they always step strictly by physical row `offset` within the partition, never crossing into an adjacent partition.
2. **Optional `IGNORE NULLS` (engine-specific):** In Snowflake, BigQuery, DuckDB, and Oracle, `LAG(col IGNORE NULLS)` or `LAST_VALUE(col IGNORE NULLS)` forward-fills missing sensor readings by skipping `NULL`s. PostgreSQL does not yet support `IGNORE NULLS` natively (requiring a `MAX(grp)` gap-fill pattern instead).

## The #1 `LAST_VALUE` Default Frame Trap

Unlike `LAG` and `LEAD`, **`FIRST_VALUE`, `LAST_VALUE`, and `NTH_VALUE` obey the window frame**! Whenever you put `ORDER BY` inside `OVER (...)` without writing a frame clause, SQL silently defaults to:

`RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW`

Look what happens on Row 2 (`09:10`) when evaluating `LAST_VALUE(page) OVER (PARTITION BY user_id ORDER BY event_ts)` with that default frame:
- The frame ends at **`CURRENT ROW`** (`09:10`), so the engine never sees Row 3 (`09:50`) or Row 6 (`14:00`)!
- Consequently, `LAST_VALUE` just echoes the **current row's own `page`** (or the last tied peer at that exact timestamp)—completely defeating your goal!

To get the true final value of the partition on every row, you must either:
1. Add **`ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING`**, or
2. Reverse the sort (`ORDER BY event_ts DESC, event_id DESC`) and call **`FIRST_VALUE(page)`** instead!

## Computing Adjacent Deltas and SCD Type 2 Validity Windows

Two production patterns dominate real pipelines:
- **Row-to-row deltas (`LAG`):** Subtract `col - LAG(col)` to measure revenue growth, latency gaps, or salary raises. Remember that on Row 1, `LAG` returns `NULL`, so `col - NULL` becomes `NULL` unless you supply a default (`LAG(col, 1, 0)`) or wrap in `COALESCE`.
- **Closing SCD Type 2 intervals (`LEAD`):** Given point-in-time snapshots (`effective_date`), `LEAD(effective_date) OVER (PARTITION BY entity_id ORDER BY effective_date)` produces the exact `valid_to` exclusive boundary—returning `NULL` (or `DATE '9999-12-31'` via the 3rd argument) for the currently active record!

## Worked Examples

**Example 1: Basic — tracking salary raises with `LAG` (`employees_dept`)**

*(Uses preloaded table `salary_history` — click **View Setup** to inspect the full input data.)*

The input rows in `salary_history` (`employees_dept`):

| `emp_id` | `effective_date` | `salary` | `change_seq` |
|---|---|---|---|
| `2` | `2021-03-01` | `160000.0` | `1` |
| `2` | `2022-03-01` | `175000.0` | `2` |
| `2` | `2023-03-01` | `185000.0` | `3` |
| `3` | `2021-07-10` | `165000.0` | `1` |
| `3` | `2023-01-01` | `185000.0` | `2` |
| `6` | `2022-04-20` | `160000.0` | `1` |
| `6` | `2024-01-01` | `175000.0` | `2` |

Compute each employee's prior salary and exact raise amount:

```sql runnable="sql" dataset="employees_dept"
SELECT
  emp_id,
  effective_date,
  salary,
  LAG(salary) OVER (PARTITION BY emp_id ORDER BY effective_date, change_seq) AS prev_salary,
  salary - LAG(salary) OVER (PARTITION BY emp_id ORDER BY effective_date, change_seq) AS raise_amount
FROM salary_history
ORDER BY emp_id, effective_date;
```

**Expected Output:**

| `emp_id` | `effective_date` | `salary` | `prev_salary` | `raise_amount` |
|---|---|---|---|---|
| `2` | `2021-03-01` | `160000.0` | `NULL` | `NULL` |
| `2` | `2022-03-01` | `175000.0` | `160000.0` | `15000.0` |
| `2` | `2023-03-01` | `185000.0` | `175000.0` | `10000.0` |
| `3` | `2021-07-10` | `165000.0` | `NULL` | `NULL` |
| `3` | `2023-01-01` | `185000.0` | `165000.0` | `20000.0` |
| `6` | `2022-04-20` | `160000.0` | `NULL` | `NULL` |
| `6` | `2024-01-01` | `175000.0` | `160000.0` | `15000.0` |

**Step-by-step trace:**
1. `PARTITION BY emp_id` splits the 7 rows into 3 independent partitions (`2`, `3`, `6`), sorted by `(effective_date, change_seq)`.
2. For `emp_id = 2` on `2021-03-01`, no previous row exists inside partition `2`, so `LAG(salary)` returns `NULL` and `160000.0 - NULL` yields `NULL`.
3. On `2022-03-01`, `LAG` reads `160000.0` from row 1 and computes `175000 - 160000 = 15000.0`. On `2023-03-01`, it reads `175000.0` and computes `10000.0`.
4. Crossing to `emp_id = 3` (`2021-07-10`), `LAG` resets cleanly to `NULL` rather than leaking `emp_id = 2`'s `185000.0`!

**Example 2: Practical pipeline case — closing `[valid_from, valid_to)` SCD Type 2 intervals with `LEAD` (`employees_dept`)**

Transform point-in-time salary history records into half-open `[valid_from, valid_to)` dimension intervals:

```sql runnable="sql" dataset="employees_dept"
SELECT
  emp_id,
  salary,
  effective_date AS valid_from,
  LEAD(effective_date) OVER (PARTITION BY emp_id ORDER BY effective_date, change_seq) AS valid_to,
  LEAD(effective_date) OVER (PARTITION BY emp_id ORDER BY effective_date, change_seq) IS NULL AS is_current
FROM salary_history
ORDER BY emp_id, effective_date;
```

**Expected Output (for `emp_id = 2`):**

| `emp_id` | `salary` | `valid_from` | `valid_to` | `is_current` |
|---|---|---|---|---|
| `2` | `160000.0` | `2021-03-01` | `2022-03-01` | `false` |
| `2` | `175000.0` | `2022-03-01` | `2023-03-01` | `false` |
| `2` | `185000.0` | `2023-03-01` | `NULL` | `true` |

**Step-by-step trace:**
1. On `emp_id = 2`'s first row (`2021-03-01`), `LEAD(effective_date)` peeks 1 row forward and assigns `valid_to = 2022-03-01`. A point-in-time lookup `WHERE check_date >= valid_from AND check_date < COALESCE(valid_to, DATE '9999-12-31')` matches cleanly with zero overlap!
2. On `2023-03-01`, no subsequent row exists for `emp_id = 2`, so `LEAD` returns `NULL`, setting `is_current = true`.

**Example 3: Edge case — `LAST_VALUE` full-partition frame vs. default frame (`events_stream`)**

*(Uses preloaded table `events` — click **View Setup** to inspect the full input data.)*

For `user_id = 1`, events occur chronologically across `['/home', '/pricing', '/docs', '/home', '/checkout', '/home']`. Attach both the user's very first page and very last page to every event row:

```sql runnable="sql" dataset="events_stream"
SELECT
  user_id,
  event_ts,
  page,
  FIRST_VALUE(page) OVER (
    PARTITION BY user_id
    ORDER BY event_ts, event_id
    ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING
  ) AS first_page,
  LAST_VALUE(page) OVER (
    PARTITION BY user_id
    ORDER BY event_ts, event_id
    ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING
  ) AS last_page
FROM events
WHERE user_id = 1
ORDER BY event_ts, event_id;
```

**Step-by-step trace:**
1. All 6 events of `user_id = 1` are ordered by `(event_ts, event_id)`, starting at `e1 (09:00, '/home')` and ending at `e6 (2025-01-05 14:00, '/home')`, with `e5 (2025-01-03, '/checkout')` right before `e6`.
2. Because both functions declare `ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING`, every row sees the full `[e1 .. e6]` frame: `first_page = '/home'` and `last_page = '/home'` across all 6 rows.
3. Without that explicit frame, on row `e2` (`'/pricing'`), `LAST_VALUE(page)` would have truncated the frame at `CURRENT ROW` and falsely returned `'/pricing'`, and on `e5` it would have falsely returned `'/checkout'`!

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Calling `LAST_VALUE(col) OVER (PARTITION BY id ORDER BY ts)` without an explicit `ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING` clause—the default frame ends at `CURRENT ROW`, so `LAST_VALUE` silently returns the current row's own value!
- ✅ **Right:** Always add `ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING` to `LAST_VALUE` and `NTH_VALUE` (or reverse `ORDER BY ts DESC` and use `FIRST_VALUE`).

- ❌ **Wrong:** Putting `LAG` or `LEAD` inside `WHERE` (`WHERE event_ts - LAG(event_ts) OVER (...) > INTERVAL 30 MINUTES`)—fails because `WHERE` runs before window functions.
- ✅ **Right:** Compute `LAG`/`LEAD` in a CTE first, then filter the computed delta column in the outer `WHERE` (or use `QUALIFY` where supported).

- ❌ **Wrong:** Forgetting `ORDER BY` tie-breakers inside `LAG`/`LEAD` when two events share the exact same timestamp (`ORDER BY event_ts`), causing random flips in `prev_value` across runs.
- ✅ **Right:** Always append a unique tie-breaker column (`ORDER BY event_ts, event_id` or `effective_date, change_seq`).

- ❌ **Wrong:** Leaving `LAG(balance)` without a default in arithmetic like `balance - LAG(balance)` when Row 1 should start from `0` instead of outputting `NULL`.
- ✅ **Right:** Pass the 3rd argument (`LAG(balance, 1, 0.0)`) so boundary rows get a clean numeric fallback instead of propagating `NULL`.

## When to Use & Comparisons

| Task | Best Function | Frame Sensitive? | Boundary Return |
|---|---|---|---|
| Compare row to `k` rows prior | `LAG(col, k, default)` | No | `default` or `NULL` |
| Peek `k` rows ahead / close SCD2 interval | `LEAD(col, k, default)` | No | `default` or `NULL` |
| First value per partition | `FIRST_VALUE(col)` | Yes (safe with default `UNBOUNDED PRECEDING`) | First row's value |
| Last value per partition | `LAST_VALUE(col)` **+ explicit `UNBOUNDED FOLLOWING` frame** | **Yes (trap with default frame!)** | Last row's value |
| Latest value in `GROUP BY` query | `ARG_MAX(col, (ts, id))` (DuckDB/Spark/Trino) | N/A (`GROUP BY` agg) | Faster `O(N)` single-pass hash agg |

**Rule of thumb:** Use `LAG`/`LEAD` for sequential deltas and SCD2 intervals; prefer `FIRST_VALUE` (or `ARG_MAX`/`ARG_MIN` when collapsing with `GROUP BY`) over `LAST_VALUE` whenever possible so you never get burned by a forgotten frame clause.

## Key Takeaways

- `LAG(col, offset, default)` and `LEAD(col, offset, default)` read rows before or after the current row within each `PARTITION BY` group without self-joins.
- `LAG` and `LEAD` never cross partition boundaries and **ignore window frames**; `FIRST_VALUE`, `LAST_VALUE`, and `NTH_VALUE` **depend on the window frame**.
- **Never** write `LAST_VALUE(col) OVER (PARTITION BY k ORDER BY ts)` without adding `ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING`.
- `LEAD(effective_date)` turns point-in-time history logs into clean half-open `[valid_from, valid_to)` SCD Type 2 intervals.
- Supply a unique tie-breaker (`event_id`, `change_seq`) in `ORDER BY` and use the 3rd `default` parameter when `NULL` boundaries break arithmetic.
