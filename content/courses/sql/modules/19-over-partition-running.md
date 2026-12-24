---
id: sql-19-over-partition-running
moduleId: mod-7
order: 1
title: OVER(), PARTITION BY & Running Aggregates
estimatedMinutes: 14
tags: [Window Functions, OVER, PARTITION BY, Running Totals]
linkedChallengeIds: [sql-ch-03, sql-ch-06, sql-ch-07]
---

## Attaching Group and Running Metrics Without Collapsing Rows

### The Row-Collapse Limitation of GROUP BY

Standard `GROUP BY` collapses rows. If you have `1,000` individual orders across `5` regions and run `GROUP BY region`, output shrinks to `5` summary rows—permanently discarding `order_id`, `order_date`, and `customer_id`.

In real analytics, you constantly need both granular row detail and group context side-by-side: *"Show every employee's salary alongside their department average"*, *"Compute each department's percentage of total payroll"*, or *"Track each customer's running cumulative spend order by order."*

### Non-Collapsing Computations with Window Functions

**Window functions** (`func() OVER (...)`) solve this cleanly. Instead of collapsing rows into one summary row per group, a window function computes an aggregate, rank, or neighbor lookup across a set of related rows—called a **window**—and attaches the result directly onto **every original row**.

Understanding `OVER()`, `PARTITION BY`, `ORDER BY`, and how window functions interact with `GROUP BY` is the gateway to mastering analytical SQL.

## `GROUP BY` Collapsing vs. Window Attachment

Think of `GROUP BY` as compressing each bucket of rows into a single summary card, whereas `OVER (PARTITION BY ...)` lets each row peek at the summary of its bucket while keeping its own identity:

```diagram title="GROUP BY Collapsing vs Window Function OVER()"
Input: 9 employee rows across 3 departments

GROUP BY dept_id:
  [9 rows] ──▶ [3 dept summary rows]  (emp_id, emp_name, salary GONE!)

OVER (PARTITION BY dept_id):
  [9 rows] ──▶ [9 rows intact + dept_avg attached to every row!]
```

## Anatomy of the `OVER(...)` Clause

Every window function separates *what* to compute (left of `OVER`) from *which rows* to compute it over (inside `OVER (...)`):

| `OVER(...)` Clause | Meaning | Default Frame Behavior | Typical Example |
|---|---|---|---|
| `OVER ()` | Single window containing **all post-`HAVING` rows** | Entire result set (`UNBOUNDED PRECEDING` to `UNBOUNDED FOLLOWING`) | `AVG(salary) OVER ()` (company-wide benchmark) |
| `PARTITION BY k1, k2` | Splits rows into **independent windows** per unique `(k1, k2)` (`NULL`s form their own partition!) | Entire partition | `AVG(salary) OVER (PARTITION BY dept_id)` |
| `ORDER BY c1, c2` | Orders rows inside each partition | **Silently activates a cumulative frame:** `RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW`! | `SUM(amount) OVER (PARTITION BY cid ORDER BY dt, id)` |
| `ROWS / RANGE / GROUPS` | Explicit sliding frame bounds | Overrides the default `RANGE` cumulative frame | `ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW` |

Notice two critical mechanics:

1. **`NULL`s in `PARTITION BY`:** Unlike `WHERE` (where `NULL = NULL` is `UNKNOWN`), `PARTITION BY` groups all `NULL` keys together into one partition—exactly like `GROUP BY`.
2. **Adding `ORDER BY` changes the calculation:** `SUM(amount) OVER (PARTITION BY customer_id)` computes the **entire customer total** on every row. Adding `ORDER BY order_date, order_id` switches it to a **running cumulative total** up through the current row!

## Where Window Functions Fit in Execution & Named `WINDOW` Clauses

Because window functions run at **Step 5** of SQL logical execution—**after** `FROM`, `WHERE`, `GROUP BY`, and `HAVING`—two important rules follow:

- **You cannot put window functions in `WHERE` or `GROUP BY`** (those clauses already finished before windows were evaluated). Filter window outputs using `QUALIFY` (DuckDB, Snowflake, BigQuery) or a CTE + outer `WHERE`.
- **You *can* nest an aggregate inside a window function** (`SUM(SUM(e.salary)) OVER ()`). The inner `SUM(e.salary)` is evaluated during `GROUP BY`, and the outer `SUM(...) OVER ()` sums those already-collapsed group totals!

When repeating the same window spec across multiple columns (`SUM`, `AVG`, `COUNT`), ANSI SQL lets you define a reusable **named window** after `HAVING`: `WINDOW w AS (PARTITION BY dept_id ORDER BY salary DESC)` and write `SUM(salary) OVER w`.

## Worked Examples

**Example 1: Basic — comparing each row to department and company averages (`employees_dept`)**

*(Uses preloaded table `employees` — click **View Setup** to inspect the full input data.)*

Look at departments `10` (`Grace 220k`, `Heidi 185k`, `Ivan 185k`, `Judy 155k`), `20` (`Mallory 210k`, `Niaj 175k`, `Olivia 160k`), and `30` (`Peggy 170k`, `Sybil 140k`):

```sql runnable="sql" dataset="employees_dept"
SELECT
  emp_id,
  emp_name,
  dept_id,
  salary,
  ROUND(AVG(salary) OVER (PARTITION BY dept_id), 2) AS dept_avg,
  ROUND(AVG(salary) OVER (), 2) AS company_avg
FROM employees
ORDER BY emp_id;
```

**Expected Output (first 5 rows shown):**

| `emp_id` | `emp_name` | `dept_id` | `salary` | `dept_avg` | `company_avg` |
|---|---|---|---|---|---|
| `1` | `Grace` | `10` | `220000.0` | `186250.0` | `177777.78` |
| `2` | `Heidi` | `10` | `185000.0` | `186250.0` | `177777.78` |
| `3` | `Ivan` | `10` | `185000.0` | `186250.0` | `177777.78` |
| `4` | `Judy` | `10` | `155000.0` | `186250.0` | `177777.78` |
| `5` | `Mallory` | `20` | `210000.0` | `181666.67` | `177777.78` |

**Step-by-step trace:**
1. No `GROUP BY` is present, so all `9` rows survive into the `WINDOW` phase.
2. `AVG(salary) OVER (PARTITION BY dept_id)` partitions the `9` rows into 3 buckets (`10`, `20`, `30`). For Dept `10`, it averages `(220k + 185k + 185k + 155k) / 4 = 186,250.0` and attaches `186250.0` to rows `1..4`.
3. `AVG(salary) OVER ()` puts all `9` rows into one global window (`1,600,000 / 9 = 177,777.78`) and attaches `177777.78` to every row. Because neither `OVER(...)` has `ORDER BY`, each window sees its entire partition at once.

**Example 2: Practical pipeline case — percentage share of department payroll (`employees_dept`)**

*(Uses preloaded tables `departments` and `employees` — click **View Setup** to inspect the full input data.)*

Combine `GROUP BY` and `OVER ()` to compute each department's total payroll and share of company payroll in a single query without a CTE:

```sql runnable="sql" dataset="employees_dept"
SELECT
  d.dept_name,
  SUM(e.salary) AS dept_payroll,
  ROUND(100.0 * SUM(e.salary) / SUM(SUM(e.salary)) OVER (), 2) AS pct_of_payroll
FROM employees e
JOIN departments d ON d.dept_id = e.dept_id
GROUP BY d.dept_name
ORDER BY dept_payroll DESC;
```

**Expected Output:**

| `dept_name` | `dept_payroll` | `pct_of_payroll` |
|---|---|---|
| `Data Platform` | `745000.0` | `46.56` |
| `ML Infra` | `545000.0` | `34.06` |
| `Analytics` | `310000.0` | `19.38` |

**Step-by-step trace:**
1. `FROM`/`JOIN` pairs all `9` employees with their `dept_name`.
2. `GROUP BY d.dept_name` collapses those `9` rows into `3` grouped rows: `('Data Platform', 745000.0)`, `('ML Infra', 545000.0)`, and `('Analytics', 310000.0)`.
3. Next, the `WINDOW` step evaluates `SUM(SUM(e.salary)) OVER ()` over those **`3` grouped rows**: `745,000 + 545,000 + 310,000 = 1,600,000.0`.
4. Finally, `SELECT` divides each department's `SUM(e.salary)` by `1,600,000.0`, multiplying by `100.0` (note the `.0` decimal avoids integer truncation!) to return `46.56%`, `34.06%`, and `19.38%`.

**Example 3: Edge case — cumulative running spend & deterministic tie-breaking (`orders_basic`)**

*(Uses preloaded table `orders` — click **View Setup** to inspect the full input data.)*

Compute each customer's running spend across `'completed'` orders (`Alice` has `101: 250`, `102: 400`, `106: 500`; `Bob` has `103: 150`; `Carol` has `105: 80`):

```sql runnable="sql" dataset="orders_basic"
SELECT
  customer_id,
  order_date,
  order_id,
  amount,
  SUM(amount) OVER (
    PARTITION BY customer_id
    ORDER BY order_date ASC, order_id ASC
    ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
  ) AS running_spend
FROM orders
WHERE status = 'completed'
ORDER BY customer_id, order_date, order_id;
```

**Expected Output:**

| `customer_id` | `order_date` | `order_id` | `amount` | `running_spend` |
|---|---|---|---|---|
| `1` | `2024-01-10` | `101` | `250.0` | `250.0` |
| `1` | `2024-02-15` | `102` | `400.0` | `650.0` |
| `1` | `2024-03-10` | `106` | `500.0` | `1150.0` |
| `2` | `2024-02-18` | `103` | `150.0` | `150.0` |
| `3` | `2024-03-05` | `105` | `80.0` | `80.0` |

**Step-by-step trace:**
1. `WHERE status = 'completed'` runs *before* the window, dropping cancelled order `104` and pending order `107`.
2. `PARTITION BY customer_id` resets `running_spend` back to zero at every customer boundary (Alice accumulates `250 -> 650 -> 1150`; Bob starts fresh at `150`; Carol starts fresh at `80`).
3. Including `order_id ASC` as a unique tie-breaker plus `ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW` guarantees strict row-by-row accumulation even if Alice places two orders on the same day! (Without `ROWS ...`, default `RANGE` would lump same-day orders together.)

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Filtering a window expression directly inside `WHERE` (`WHERE AVG(salary) OVER (PARTITION BY dept_id) < salary`)—fails with a syntax/semantic error because `WHERE` runs before window functions exist.
- ✅ **Right:** Compute the window function inside a CTE and filter in the outer `WHERE`, or use `QUALIFY` in DuckDB, Snowflake, and BigQuery.

- ❌ **Wrong:** Writing `SUM(amount) OVER (PARTITION BY customer_id ORDER BY order_date)` for a strict running ledger total when two orders can share the same `order_date` (omitting a tie-breaker + `ROWS` causes default `RANGE` to give both same-day rows the exact same combined sum!).
- ✅ **Right:** Always pair a unique tie-breaker (`ORDER BY order_date, order_id`) with an explicit `ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW` frame for deterministic running totals.

- ❌ **Wrong:** Dividing two integer columns in percentage-share calculations (`100 * COUNT(*) / SUM(COUNT(*)) OVER ()`), which truncates to `0` in PostgreSQL, DuckDB integer division, and SQL Server!
- ✅ **Right:** Multiply by `100.0` or `CAST(... AS DOUBLE)` first (`100.0 * SUM(x) / NULLIF(SUM(SUM(x)) OVER (), 0)`) to preserve decimal precision and guard against zero denominators.

- ❌ **Wrong:** Expecting `OVER (PARTITION BY dept_id)` to reduce row count like `GROUP BY dept_id`, leading to duplicate department summary rows in downstream aggregations.
- ✅ **Right:** Remember window functions preserve input grain—if you want 1 row per department, use `GROUP BY` (or deduplicate after windowing).

## When to Use & Comparisons

| Need | Best Construct | Row Grain Behavior |
|---|---|---|
| 1 summary row per group | `GROUP BY` | Collapses `N` rows into `G` groups |
| Row-level detail + group total/avg side-by-side | `OVER (PARTITION BY ...)` | Preserves all `N` rows intact |
| % of total across grouped categories | `GROUP BY` + `SUM(SUM(x)) OVER ()` | Preserves the `G` grouped rows |
| Cumulative / running total per entity | `SUM(x) OVER (PARTITION BY k ORDER BY ts, id ROWS ...)` | Preserves all `N` rows with monotonic running sum |
| Filter rows by a window value | `QUALIFY` or CTE + outer `WHERE` | Drops rows failing window threshold |

**Rule of thumb:** Reach for `OVER (PARTITION BY ...)` whenever you would otherwise aggregate into a CTE and `JOIN` that CTE back to the same table just to compare a row against its group benchmark—a single `OVER` avoids the extra join and second scan!

## Key Takeaways

- Window functions compute aggregates across partitions **without collapsing rows**, preserving the input table's grain.
- `OVER ()` spans all post-`HAVING` rows; `OVER (PARTITION BY k)` resets independently per key `k` (grouping `NULL`s together).
- Adding `ORDER BY` inside `OVER (...)` switches aggregates from partition-wide totals to cumulative running totals (defaulting to `RANGE` unless `ROWS` is specified).
- Because window functions evaluate *after* `GROUP BY` and `HAVING`, you can write `SUM(SUM(x)) OVER ()` in grouped queries—but you cannot reference windows in `WHERE`.
- Always include a unique tie-breaker and `ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW` for deterministic running totals.
