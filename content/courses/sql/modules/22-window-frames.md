---
id: sql-22-window-frames
moduleId: mod-7
order: 4
title: Window Frames (ROWS vs RANGE vs GROUPS) & Rolling Windows
estimatedMinutes: 15
tags: [Window Frames, ROWS, RANGE, GROUPS, Rolling Windows]
linkedChallengeIds: [sql-ch-03, sql-ch-08, sql-ch-11]
---

## Controlling Sliding Calculations with Explicit Window Frames

### Sliding Subsets Inside a Partition

When you compute a 7-day rolling revenue average, a 3-period centered moving average, or a strict running account balance, SQL needs to know **exactly which neighboring rows around the current row** enter the calculation. That sliding subset of rows inside a partition is called a **window frame**.

### Hidden Frame Defaults That Break Rolling Metrics

Most subtle rolling-metric bugs in production dashboards stem from two hidden defaults:

1. Whenever `ORDER BY` appears inside `OVER (...)` without an explicit frame clause, SQL silently enables **`RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW`**—which groups **all rows sharing the same `ORDER BY` timestamp together** instead of stepping one row at a time!
2. Using `ROWS BETWEEN 6 PRECEDING AND CURRENT ROW` on a table where slow days have zero rows does **not** compute a 7-day rolling window—it counts 7 physical rows, which might accidentally span 3 weeks or 6 months!

Mastering the exact distinction between **`ROWS`**, **`RANGE`**, and **`GROUPS`** prevents both silent over-summing on ties and broken calendar windows on sparse time series.

## Frame Syntax & The Five Frame Boundaries

A full frame clause sits right after `ORDER BY` inside `OVER (...)`:

`<MODE> BETWEEN <start_bound> AND <end_bound>`

Every bound must be one of five options (with `<start_bound>` logically at or before `<end_bound>`):

1. **`UNBOUNDED PRECEDING`**: The very first row (or peer group) of the partition.
2. **`<N> PRECEDING`**: `N` rows (`ROWS`), `N` value/interval units (`RANGE`), or `N` peer groups (`GROUPS`) before the current row.
3. **`CURRENT ROW`**: The current physical row (`ROWS`), or the entire peer group matching the current `ORDER BY` value (`RANGE` / `GROUPS`).
4. **`<N> FOLLOWING`**: `N` units after the current row.
5. **`UNBOUNDED FOLLOWING`**: The very last row (or peer group) of the partition.

*(Note: Shorthand like `ROWS 6 PRECEDING` means `ROWS BETWEEN 6 PRECEDING AND CURRENT ROW`, though writing `BETWEEN ... AND ...` explicitly is far clearer in code reviews.)*

## Comparing `ROWS` vs. `RANGE` vs. `GROUPS`

| Mode | What `N PRECEDING` Measures | Behavior on Tied `ORDER BY` Values (`CURRENT ROW`) | Handles Sparse Calendar Gaps? | `ORDER BY` Constraints |
|---|---|---|---|---|
| **`ROWS`** | **Physical row offsets** (`6` = 6 rows prior) | Treats each row individually—no peer grouping | **No** (6 rows could span 45 days if days are missing!) | Multiple columns allowed (`ORDER BY dt, id`) |
| **`RANGE`** | **Logical value/interval distance** (`INTERVAL 6 DAYS` or `100`) | **Includes ALL tied peers** sharing the same `ORDER BY` value! | **Yes!** (`RANGE BETWEEN INTERVAL 6 DAYS PRECEDING AND CURRENT ROW`) | **Single numeric or date/timestamp column** when using `<N> PRECEDING` |
| **`GROUPS`** | **Distinct `ORDER BY` peer groups** (`1` = prior distinct date) | **Includes ALL tied peers** in each distinct peer group | **No** (counts active dates, ignores empty calendar days) | Any `ORDER BY` columns allowed |

```diagram title="Default Frame When ORDER BY Is Present (The Tie Trap)"
OVER (PARTITION BY k ORDER BY dt)   <-- No explicit frame written!
  ──▶ Default: RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
  ──▶ Peer (Jan 1, id=2) shares dt with id=1, so BOTH are summed!

Fix for strict row-by-row running total:
  OVER (PARTITION BY k ORDER BY dt, id
        ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)
```

## Handling `NULL`s and `EXCLUDE` Clauses

- **`NULL`s in `RANGE`:** `NULL` `ORDER BY` values form their own peer group (either at the start or end depending on `NULLS FIRST`/`NULLS LAST`). Adding/subtracting `<N>` from `NULL` keeps only `NULL` peers in the range frame!
- **Optional `EXCLUDE` clause (DuckDB, Postgres 11+):** Appending `EXCLUDE CURRENT ROW` (e.g., *"average of the 3 prior orders excluding the current order"*) or `EXCLUDE TIES` lets you leave the current row out of a rolling benchmark cleanly without `ROWS BETWEEN 3 PRECEDING AND 1 PRECEDING` tricks when using `RANGE` or `GROUPS`.

## Worked Examples

**Example 1: Basic — `ROWS` vs. default `RANGE` on tied dates**

Examine what happens when two orders (`id=1` for `100.0`, `id=2` for `50.0`) share the exact same date `'2025-01-01'`:

```sql runnable="sql"
WITH daily AS (
  SELECT DATE '2025-01-01' AS dt, 1 AS id, 100.0 AS amt
  UNION ALL SELECT DATE '2025-01-01', 2, 50.0
  UNION ALL SELECT DATE '2025-01-02', 3, 75.0
)
SELECT
  dt,
  id,
  amt,
  SUM(amt) OVER (ORDER BY dt) AS default_range_sum,
  SUM(amt) OVER (ORDER BY dt, id ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS strict_rows_sum
FROM daily
ORDER BY dt, id;
```

**Expected Output:**

| `dt` | `id` | `amt` | `default_range_sum` | `strict_rows_sum` |
|---|---|---|---|---|
| `2025-01-01` | `1` | `100.0` | `150.0` | `100.0` |
| `2025-01-01` | `2` | `50.0` | `150.0` | `150.0` |
| `2025-01-02` | `3` | `75.0` | `225.0` | `225.0` |

**Step-by-step trace:**
1. On Row 1 (`2025-01-01, id=1`), `default_range_sum` uses `OVER (ORDER BY dt)`—which defaults to `RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW`. Because Row 2 (`id=2`) has the exact same `dt = 2025-01-01`, it is a peer of `CURRENT ROW`, so Row 1 immediately sums `100 + 50 = 150.0`!
2. Meanwhile, `strict_rows_sum` specifies `ORDER BY dt, id` + `ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW`. On Row 1, the frame stops strictly at physical Row 1 (`100.0`); on Row 2, it advances to `100 + 50 = 150.0`; on Row 3, `225.0`.

**Example 2: Practical pipeline case — true 7-day calendar rolling sum on sparse dates (`RANGE BETWEEN INTERVAL`)**

In `sparse_sales`, several calendar days (`Jan 2`, `Jan 4–6`, `Jan 8–9`) had zero sales and are missing from the table:

| `sale_date` | `rev` | Window `[sale_date - 6d, sale_date]` | Rows Falling Inside 7-Day Calendar Window |
|---|---|---|---|
| `2025-01-01` | `100.0` | `[Dec 26, Jan 01]` | `Jan 01` (`100`) |
| `2025-01-03` | `200.0` | `[Dec 28, Jan 03]` | `Jan 01, Jan 03` (`300`) |
| `2025-01-07` | `50.0` | `[Jan 01, Jan 07]` | `Jan 01, Jan 03, Jan 07` (`350`) |
| `2025-01-10` | `300.0` | `[Jan 04, Jan 10]` | `Jan 07, Jan 10` (`350`) |

Compare a buggy `ROWS BETWEEN 1 PRECEDING` row count against a true calendar `RANGE BETWEEN INTERVAL 6 DAYS PRECEDING`:

```sql runnable="sql"
WITH sparse_sales AS (
  SELECT DATE '2025-01-01' AS sale_date, 100.0 AS rev
  UNION ALL SELECT DATE '2025-01-03', 200.0
  UNION ALL SELECT DATE '2025-01-07', 50.0
  UNION ALL SELECT DATE '2025-01-10', 300.0
)
SELECT
  sale_date,
  rev,
  SUM(rev) OVER (ORDER BY sale_date ROWS BETWEEN 1 PRECEDING AND CURRENT ROW) AS wrong_2_rows,
  SUM(rev) OVER (ORDER BY sale_date RANGE BETWEEN INTERVAL 6 DAYS PRECEDING AND CURRENT ROW) AS true_7d_rolling
FROM sparse_sales
ORDER BY sale_date;
```

**Expected Output:**

| `sale_date` | `rev` | `wrong_2_rows` | `true_7d_rolling` |
|---|---|---|---|
| `2025-01-01` | `100.0` | `100.0` | `100.0` |
| `2025-01-03` | `200.0` | `300.0` | `300.0` |
| `2025-01-07` | `50.0` | `250.0` | `350.0` |
| `2025-01-10` | `300.0` | `350.0` | `350.0` |

**Step-by-step trace:**
1. On `2025-01-07`, `ROWS BETWEEN 1 PRECEDING` grabs only 1 physical row back (`Jan 3: 200 + Jan 7: 50 = 250.0`), missing `Jan 1` even though `Jan 1` is `6` days prior (`Jan 7 - 6d = Jan 1`)! `RANGE BETWEEN INTERVAL 6 DAYS PRECEDING AND CURRENT ROW` includes `Jan 1`, `Jan 3`, and `Jan 7` (`350.0`).
2. On `2025-01-10`, the 7-day calendar window starts at `2025-01-04`. `Jan 3` (`< Jan 4`) falls outside, so `true_7d_rolling` sums only `Jan 7 (50) + Jan 10 (300) = 350.0`. Notice that **both endpoints are inclusive**: `6 DAYS PRECEDING AND CURRENT ROW` spans `7` calendar days (`t - 6` through `t`)!

**Example 3: Edge case — `GROUPS` for distinct active-day peer windows**

Suppose you want *"the sum of trades on the current trading date plus all trades from the 1 previous active trading date"* (skipping weekends/holidays automatically while including every trade on each day):

```sql runnable="sql"
WITH trades AS (
  SELECT DATE '2025-01-01' AS dt, 10.0 AS val
  UNION ALL SELECT DATE '2025-01-01', 20.0
  UNION ALL SELECT DATE '2025-01-04', 30.0
)
SELECT
  dt,
  val,
  SUM(val) OVER (ORDER BY dt GROUPS BETWEEN 1 PRECEDING AND CURRENT ROW) AS last_2_active_dates_sum
FROM trades
ORDER BY dt, val;
```

**Expected Output:**

| `dt` | `val` | `last_2_active_dates_sum` |
|---|---|---|
| `2025-01-01` | `10.0` | `30.0` |
| `2025-01-01` | `20.0` | `30.0` |
| `2025-01-04` | `30.0` | `60.0` |

**Step-by-step trace:**
1. Distinct `dt` values define two peer groups: Group 1 (`2025-01-01`: rows `10.0` and `20.0`) and Group 2 (`2025-01-04`: row `30.0`).
2. On both rows of Group 1, `1 PRECEDING` does not exist, so `CURRENT ROW` spans all of Group 1 (`10 + 20 = 30.0`).
3. On Group 2 (`2025-01-04`), `GROUPS BETWEEN 1 PRECEDING AND CURRENT ROW` includes all of Group 1 (`10 + 20`) plus Group 2 (`30`), outputting `60.0` despite the 3-day calendar gap!

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Writing `RANGE BETWEEN INTERVAL 7 DAYS PRECEDING AND CURRENT ROW` for a "7-day rolling metric"—because both `7 DAYS PRECEDING` and `CURRENT ROW` are inclusive, that actually spans **8 calendar days** (`t - 7` through `t`)!
- ✅ **Right:** Subtract 1 from the window size for `RANGE` or `ROWS` inclusive bounds: use **`INTERVAL 6 DAYS PRECEDING AND CURRENT ROW`** (or `6 PRECEDING AND CURRENT ROW` on a dense daily spine) for a true 7-day rolling sum.

- ❌ **Wrong:** Using `ROWS BETWEEN 6 PRECEDING AND CURRENT ROW` on a raw sparse event table where days with zero activity have no rows—produces wildly inaccurate multi-week sums on quiet users/products.
- ✅ **Right:** Either use `RANGE BETWEEN INTERVAL 6 DAYS PRECEDING AND CURRENT ROW` (directly handles sparse dates and same-day duplicates), or `LEFT JOIN` onto a complete daily calendar spine (`0` filled via `COALESCE`) first and then apply `ROWS BETWEEN 6 PRECEDING AND CURRENT ROW`.

- ❌ **Wrong:** Putting multiple columns inside `ORDER BY` when using `RANGE BETWEEN INTERVAL 6 DAYS PRECEDING` (`ORDER BY dt, id RANGE BETWEEN INTERVAL ...`)—SQL rejects offset `RANGE` frames whenever `ORDER BY` has >1 expression!
- ✅ **Right:** Keep exactly **one** date/timestamp/numeric column in `ORDER BY` when using value-offset `RANGE`, and remember `RANGE` automatically groups all same-timestamp rows as peers anyway.

- ❌ **Wrong:** Relying on default `OVER (ORDER BY dt)` for a running account ledger total where two transactions can share the same date or timestamp.
- ✅ **Right:** Explicitly write `ORDER BY dt, tx_id ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW`.

## When to Use & Comparisons

| Metric Goal | Best Frame Clause | Handles Sparse Days? | Handles Same-Timestamp Ties? |
|---|---|---|---|
| **Strict row-by-row running total** | `ORDER BY ts, id ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW` | N/A | **Yes** (steps 1 row at a time) |
| **True 7-day rolling window (sparse data)** | `ORDER BY dt RANGE BETWEEN INTERVAL 6 DAYS PRECEDING AND CURRENT ROW` | **Yes** | **Yes** (sums all same-day peers) |
| **7-day rolling window (dense calendar spine)** | `ORDER BY dt ROWS BETWEEN 6 PRECEDING AND CURRENT ROW` | Requires spine first | Requires pre-agg to 1 row/day |
| **3-row centered moving average** | `ORDER BY dt, id ROWS BETWEEN 1 PRECEDING AND 1 FOLLOWING` | No | Steps by row |
| **Last 2 active trading dates (skipping holidays)** | `ORDER BY dt GROUPS BETWEEN 1 PRECEDING AND CURRENT ROW` | Skips gaps intentionally | **Yes** (groups full day) |
| **Full-partition `LAST_VALUE` / `NTH_VALUE`** | `ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING` | N/A | Sees entire partition |

**Rule of thumb:** Always spell out `ROWS` or `RANGE` explicitly whenever `ORDER BY` is inside `OVER (...)`—it documents your exact tie and sparse-gap intent so reviewers never have to guess.

## Key Takeaways

- When `ORDER BY` is inside `OVER (...)`, SQL silently defaults to `RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW`, which lumps tied `ORDER BY` peers together.
- **`ROWS`** counts physical rows; **`RANGE`** measures logical numeric or `INTERVAL` distances (including all ties); **`GROUPS`** counts distinct `ORDER BY` peer groups.
- For a **7-day** calendar rolling window on sparse dates, use **`RANGE BETWEEN INTERVAL 6 DAYS PRECEDING AND CURRENT ROW`** (since both endpoints are inclusive).
- Offset `RANGE` frames allow only **one** `ORDER BY` column; strict running totals need a tie-breaker plus **`ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW`**.
- Note: `GROUPS` and `RANGE INTERVAL` are supported in PostgreSQL 11+, DuckDB, and Snowflake/BigQuery (check dialect support for `RANGE` on `DATE` vs `TIMESTAMP`/`UNIX_SECONDS` in BigQuery).
