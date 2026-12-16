---
id: sql-10-aggregate-functions
moduleId: mod-4
order: 1
title: Aggregate Functions (COUNT, SUM, AVG, MIN, MAX & NULL Rules)
estimatedMinutes: 15
tags: [Aggregates, COUNT, SUM, AVG, NULLs]
linkedChallengeIds: [sql-ch-34]
---

## Collapsing Rows into Metrics and the NULL / Empty-Set Contract

Aggregate functions collapse many input rows into a single summary scalar—turning millions of raw order events into total daily revenue, active user counts, average order value (AOV), or earliest signup timestamp. Every KPI dashboard, financial reconciliation job, and automated data-quality assertion (`COUNT(*) = 0` checks for duplicates or missing partitions) rests directly on aggregate functions.

Yet aggregates hide a subtle trap that breaks production metrics daily: **how they treat `NULL` values and empty input sets**. Writing `COUNT(*)` instead of `COUNT(o.order_id)` after an outer join turns zero-order customers into `1`-order customers, while `AVG(score)` silently excludes `NULL` rows from both numerator and denominator. Knowing the exact `NULL` contract and empty-set return value of `COUNT`, `SUM`, `AVG`, `MIN`, `MAX`, and `FILTER (WHERE ...)` keeps your metrics mathematically honest.

## The Five Core Aggregates and Their `NULL` / Empty-Set Rules

Every standard SQL aggregate skips `NULL` values—with one famous exception (`COUNT(*)`):

| Function | What It Evaluates | `NULL` Handling | Result on Empty Input or All-`NULL` Column |
|---|---|---|---|
| `COUNT(*)` | Counts **rows** in the group | **Counts rows** even when every column is `NULL`! | `0` (integer) |
| `COUNT(col)` | Counts non-`NULL` values of `col` | **Skips** `NULL`s | `0` |
| `COUNT(DISTINCT col)` | Counts unique non-`NULL` values of `col` | **Skips** `NULL`s (`[1, 1, NULL]` → `1`) | `0` |
| `SUM(col)` | Sums non-`NULL` numbers | **Skips** `NULL`s | **`NULL`** (not `0`!) |
| `AVG(col)` | Computes `SUM(col) / COUNT(col)` | **Skips** `NULL`s in numerator **and denominator**! | **`NULL`** |
| `MIN(col)` / `MAX(col)` | Smallest / largest non-`NULL` value | **Skips** `NULL`s; works on numbers, strings, and dates | **`NULL`** |

Look closely at the rightmost column: **only `COUNT` returns `0` when zero rows match; `SUM`, `AVG`, `MIN`, and `MAX` all return `NULL`!** Whenever a downstream dashboard or arithmetic formula (`revenue - refunds`) expects `0` instead of `NULL` on quiet days, wrap `SUM(...)` in `COALESCE(SUM(col), 0.0)`.

## Why `AVG(col)` Differs from `AVG(COALESCE(col, 0))`

Because `AVG(col)` skips `NULL`s in the denominator, `AVG(col)` and `AVG(COALESCE(col, 0))` answer two completely different business questions:

```diagram title="AVG(col) vs AVG(COALESCE(col, 0))"
Input scores: [100, 200, NULL] (3 rows, 2 non-NULL)
   │
   ├── AVG(score)              ──▶ (100 + 200) / 2     = 150.0
   │                               (average of non-NULL respondents)
   │
   └── AVG(COALESCE(score, 0)) ──▶ (100 + 200 + 0) / 3 = 100.0
                                   (average across ALL rows)
```

Neither formula is universally "right"—if `NULL` means *"customer did not take the survey yet"*, `AVG(score)` (`150.0`) avoids dragging down the score unfairly; if `NULL` means *"zero revenue earned on an inactive day"*, `AVG(COALESCE(rev, 0))` (`100.0`) is mandatory.

## Two-Phase Aggregation & `DISTINCT` Memory Cost

Inside modern columnar engines (DuckDB, Snowflake, Spark, Postgres), simple aggregates like `SUM`, `COUNT`, `MIN`, and `MAX` run in **two-phase parallel execution**:
1. **Partial (local) aggregation:** Each worker thread scans its chunk of rows and keeps tiny fixed-size accumulators (`running_sum` + `running_count` for `AVG`), using `O(1)` memory per group!
2. **Final (global) merge:** Worker partial states are combined (`SUM` of sums, `SUM` of counts) to emit the final result.

By contrast, `COUNT(DISTINCT user_id)` cannot use a simple counter—each worker must track a hash set (or sort buffer) of every unique value seen, using `O(distinct_keys)` memory and triggering network shuffles in distributed engines. When counting millions of unique users across dashboards, many warehouses offer approximate HyperLogLog functions (`APPROX_COUNT_DISTINCT`) that trade ~1% accuracy for `O(1)` memory.

## Conditional Aggregates with `FILTER (WHERE ...)` vs. `CASE`

Modern SQL (PostgreSQL, DuckDB, SQLite, and partial Spark/Snowflake support) provides the clean `FILTER` clause on any aggregate: `COUNT(*) FILTER (WHERE status = 'completed')`. Under the hood, `FILTER` behaves identically to `COUNT(CASE WHEN status = 'completed' THEN 1 END)`—note that `SUM(amount) FILTER (WHERE ...)` still returns `NULL` when zero rows satisfy the filter, so wrap it in `COALESCE(..., 0.0)` when needed.

## Worked Examples

Using `customers` (`5` rows, `orders_basic`), `raw_users` (`4` rows, `raw_logs_json`), and `orders` (`7` rows, `orders_basic`):

**Example 1: Basic — `COUNT(*)` vs. `COUNT(col)` vs. `COUNT(DISTINCT col)`**

Inspect `customers`, where `referrer_id` values are `[NULL, 1, 1, 2, NULL]` and `signup_date` spans `2024-01-05` to `2024-03-03`:

```sql runnable="sql" dataset="orders_basic"
SELECT
  COUNT(*) AS total_customers,
  COUNT(referrer_id) AS referred_customers,
  COUNT(DISTINCT referrer_id) AS distinct_referrers,
  MIN(signup_date) AS first_signup,
  MAX(signup_date) AS latest_signup
FROM customers;
```

Expected output:

| total_customers | referred_customers | distinct_referrers | first_signup | latest_signup |
|---|---|---|---|---|
| 5 | 3 | 2 | 2024-01-05 | 2024-03-03 |

**Step-by-step trace:**
1. `customers` has `5` rows (`Alice, Bob, Carol, Dave, Eve`). `COUNT(*)` counts every row regardless of `NULL`s → `5`.
2. `referrer_id` values across the 5 rows are `[NULL, 1, 1, 2, NULL]`. `COUNT(referrer_id)` skips the two `NULL`s (`Alice` and `Eve`) and counts `[1, 1, 2]` → `3`.
3. `COUNT(DISTINCT referrer_id)` skips the two `NULL`s and deduplicates `[1, 1, 2]` to `{1, 2}` → `2`.
4. `MIN(signup_date)` and `MAX(signup_date)` scan all 5 dates chronologically and return `2024-01-05` (`Alice`) and `2024-03-03` (`Eve`).

**Example 2: Practical pipeline case — `AVG(score)` vs. zero-filled `AVG` on `raw_users`**

In `raw_users` (`raw_logs_json`), `score` holds `[92.456, 88.5, NULL, -14.2]`:

```sql runnable="sql" dataset="raw_logs_json"
SELECT
  COUNT(*) AS total_rows,
  COUNT(score) AS scored_rows,
  ROUND(AVG(score), 2) AS avg_excluding_null,
  ROUND(AVG(COALESCE(score, 0.0)), 2) AS avg_treating_null_as_zero,
  COALESCE(SUM(score), 0.0) AS total_score
FROM raw_users;
```

Expected output:

| total_rows | scored_rows | avg_excluding_null | avg_treating_null_as_zero | total_score |
|---|---|---|---|---|
| 4 | 3 | 55.59 | 41.69 | 166.756 |

**Step-by-step trace:**
1. `COUNT(*)` counts all `4` users; `COUNT(score)` skips Carol (`row 3`, `NULL`) → `3`.
2. `SUM(score)` sums `92.456 + 88.5 + (-14.2) = 166.756`.
3. `AVG(score)` divides `166.756 / 3 = 55.58533...`, which `ROUND(..., 2)` rounds to `55.59`.
4. `AVG(COALESCE(score, 0.0))` converts Carol's `NULL` into `0.0` *before* aggregation, dividing `166.756 / 4 = 41.689`, which rounds to `41.69`.

**Example 3: Edge case — `SUM` returning `NULL` on empty `WHERE` match**

Test what happens when a `WHERE` filter eliminates every row before aggregation:

*(Uses preloaded table `orders` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="orders_basic"
SELECT
  COUNT(*) AS matching_rows,
  SUM(amount) AS raw_sum_is_null,
  COALESCE(SUM(amount), 0.0) AS safe_zero_sum
FROM orders
WHERE status = 'refunded';
```

Expected output:

| matching_rows | raw_sum_is_null | safe_zero_sum |
|---|---|---|
| 0 | NULL | 0.0 |

**Step-by-step trace:**
1. `WHERE status = 'refunded'` scans all 7 orders (`completed`, `cancelled`, `pending`) and keeps `0` rows.
2. When no `GROUP BY` is present, global aggregates always emit **1 row**: `COUNT(*)` returns `0`, whereas `SUM(amount)` returns **`NULL`**!
3. Wrapping `SUM(amount)` in `COALESCE(SUM(amount), 0.0)` ensures downstream joins or subtraction formulas (`gross_revenue - refunds`) never collapse to `NULL` when a category has zero matching records.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Counting child records after a `LEFT JOIN` using `COUNT(*)` (`SELECT c.customer_id, COUNT(*) FROM customers c LEFT JOIN orders o ...`). For Eve (`customer_id = 5`, zero orders), `LEFT JOIN` emits 1 `NULL`-padded row, so `COUNT(*)` reports **`1` order** instead of `0`!
- ✅ **Right:** Always count a non-nullable right-table key (`COUNT(o.order_id)`) after a `LEFT JOIN`. `COUNT(o.order_id)` skips the `NULL`-padded row and accurately returns `0`.

- ❌ **Wrong:** Computing a daily average of daily sums, or writing `SUM(total_rev) / COUNT(*)` when some rows have `total_rev = NULL` without realizing `AVG(total_rev)` uses `COUNT(total_rev)` as its denominator.
- ✅ **Right:** Be explicit: use `AVG(col)` when missing values represent unknown/unobserved events, and `AVG(COALESCE(col, 0.0))` when missing values mean `0.0`. (Never average pre-computed averages—compute `SUM(numerator) / NULLIF(SUM(denominator), 0)` for weighted averages!)

- ❌ **Wrong:** Leaving `SUM(amount)` unwrapped in financial or reconciliation queries where a zero-match `WHERE` clause or empty partition yields `NULL`, breaking `net = gross - refunds` (`1000 - NULL = NULL`).
- ✅ **Right:** Wrap nullable sums in `COALESCE(SUM(amount), 0.0)` at the reporting boundary.

- ❌ **Wrong:** Scattering ten `COUNT(DISTINCT user_id)` columns across a huge event table scan when `COUNT(*)` or a single grouped pass would work. Each `COUNT(DISTINCT)` forces its own high-memory distinct hash/sort pass.
- ✅ **Right:** Deduplicate once at the `(date, user_id)` grain first or use approximate distinct functions (`APPROX_COUNT_DISTINCT`) for interactive BI dashboards over billions of rows.

## When to Use & Comparisons

| Metric Goal | Recommended Expression | `NULL` / Empty Behavior |
|---|---|---|
| Total rows (including all-`NULL` rows) | `COUNT(*)` | Returns `0` on empty input |
| Count of matched child rows (`LEFT JOIN`) | `COUNT(child.primary_key)` | Skips `NULL`-padded rows → `0` |
| Unique non-`NULL` entities | `COUNT(DISTINCT entity_id)` | Higher memory (`O(N)` distinct keys); returns `0` if empty |
| Safe numeric total | `COALESCE(SUM(amount), 0.0)` | Turns empty-group `NULL` into `0.0` |
| Conditional count (ANSI / modern) | `SUM(CASE WHEN c THEN 1 ELSE 0 END)` / `COUNT(*) FILTER (WHERE c)` | Returns `0` (`SUM` needs `ELSE 0` + `COALESCE` if empty group) |
| Weighted average across groups | `SUM(total_val) / NULLIF(SUM(item_cnt), 0)` | Avoids Simpson's paradox / unweighted average-of-averages error |

## Key Takeaways

- `COUNT(*)` counts **every row** (including `NULL` rows) and returns `0` on an empty set.
- `COUNT(col)`, `COUNT(DISTINCT col)`, `SUM`, `AVG`, `MIN`, and `MAX` all **skip `NULL` values**.
- On zero matching rows (or all-`NULL` values), `COUNT` returns `0`, while `SUM`, `AVG`, `MIN`, and `MAX` return **`NULL`**.
- `AVG(col)` excludes `NULL`s from both numerator and denominator (`SUM(col) / COUNT(col)`); wrap with `COALESCE(col, 0)` only when `NULL` genuinely means `0`.
- After a `LEFT JOIN`, always count child rows with `COUNT(child.pk)`—never `COUNT(*)`.
