---
id: sql-17-ctes-chained-pipelines
moduleId: mod-6
order: 2
title: Common Table Expressions (WITH) & Chained Pipelines
estimatedMinutes: 13
tags: [CTEs, WITH, Modular SQL, Readability, Optimization]
linkedChallengeIds: [sql-ch-17, sql-ch-19]
---

## Linearizing Inside-Out Subqueries with Chained CTE Pipelines

### Escape from Inside-Out Subquery Nesting

As business logic grows beyond a quick ad-hoc lookup, nesting subqueries inside `FROM` forces readers to parse SQL **inside-out**. Real pipelines filter raw events, deduplicate late arrivals, aggregate returns to order grain, and join customer dimensions.

With nested subqueries, you start in the middle of the file and jump outward. You end up tracking five levels of indentation just to verify the current grain.

### Top-to-Bottom Transformations with WITH

A **Common Table Expression (CTE)**, introduced with `WITH name AS (...)`, turns inside-out nested SQL into a **top-to-bottom linear pipeline**. Each CTE acts like a named, single-purpose function step whose output table feeds cleanly into the next step.

In modern analytics engineering (dbt, Snowflake, BigQuery, DuckDB, Spark SQL), **chained CTEs** are the universal standard for readable, code-reviewable, and independently debuggable SQL transformations.

## Anatomy & Scoping of a `WITH` Block

A `WITH` clause defines one or more named temporary result sets that exist **only for the duration of the single SQL statement** immediately following them (`SELECT`, `INSERT`, `UPDATE`, `DELETE`, or `MERGE`):

```diagram title="Chained CTE Pipeline (Top-to-Bottom Linear Flow)"
WITH
  completed_orders AS (...),   ──▶ Step 1: Filter source to target scope
  returns_by_order AS (...),   ──▶ Step 2: Pre-aggregate 1:N child grain
  net_orders       AS (...)    ──▶ Step 3: Safe 1:1 join & net amount
SELECT ... FROM customers      ──▶ Step 4: Final presentation & KPIs
LEFT JOIN net_orders ...;
```

Notice the scoping rules:

1. **Single `WITH` keyword:** Write `WITH` once at the top; separate multiple CTEs with commas (no `WITH` before the second CTE, and **no trailing comma** before the final `SELECT`).
2. **Forward dependency only (non-recursive):** CTE #2 can reference CTE #1, and CTE #3 can reference both #1 and #2, but CTE #1 cannot reference CTE #2.
3. **Optional column list:** You can declare explicit output column names in the header (`WITH summary(cust_id, total) AS (SELECT ...)`), which is handy when expressions don't have clean aliases.

## How Query Optimizers Execute CTEs: Inlining vs. Materialization

A persistent SQL myth claims *"CTEs always materialize temporary tables and ruin performance."* That was only true in older PostgreSQL versions (`< 12`), where every CTE acted as a strict **optimization fence**. Today, modern engines handle CTEs in two distinct ways:

| Execution Mode | Engines / Syntax | How It Works | When It Helps or Hurts |
|---|---|---|---|
| **Inlined (Default)** | DuckDB, Postgres 12+, Snowflake, BigQuery, Spark | Optimizer folds the CTE AST directly into the main query plan | **Helps:** pushes outer `WHERE` predicates and column pruning straight down to storage scans! |
| **Materialized (`AS MATERIALIZED`)** | Postgres (`AS MATERIALIZED`), DuckDB (`AS MATERIALIZED`), or multi-referenced heavy CTEs | Engine executes the CTE once and caches results in memory/temp disk | **Helps:** avoids recomputing an expensive window/join referenced 3 times. **Hurts:** blocks filter pushdown! |

Suppose a single-use CTE filters `orders` and the outer query adds `WHERE order_date >= DATE '2024-03-01'`. An **inlining** optimizer pushes that date filter straight into the Parquet or table scan inside Step 1.

Conversely, suppose two branches scan the exact same complex 500M-row aggregation CTE. Explicitly requesting `AS MATERIALIZED` (in Postgres/DuckDB) or persisting to a **temporary table** prevents running that expensive scan twice.

## Grain-Safe Pipeline Design (Import → Staging → Aggregate → Final)

In production SQL style (especially dbt), chained CTEs follow a predictable four-layer rhythm:

1. **Source / Import CTEs:** Filter out soft deletes, test accounts, and irrelevant statuses early (`completed_orders`).
2. **Grain-Alignment CTEs:** Aggregate `1:N` child tables (`returns_by_order`, `payments_by_order`) to the parent key *before* joining, eliminating fan-out traps.
3. **Enrichment / Logic CTEs:** Join aligned CTEs `1:1` or `N:1` and compute business formulas (`gross - refunded = net`).
4. **Final `SELECT`:** Project presentation columns, apply final `GROUP BY` / window functions, and sort.

Because each CTE is self-contained, debugging a discrepancy takes seconds: temporarily replace the final `SELECT` with `SELECT * FROM net_orders` to inspect the exact intermediate state!

## Worked Examples

**Example 1: Basic — single CTE to decouple aggregation from row comparison (`employees_dept`)**

*(Uses preloaded table `employees` — click **View Setup** to inspect the full input data.)*

Instead of nesting a correlated subquery inside `WHERE`, compute department averages once in `dept_benchmarks`, then join back to `employees`:

```sql runnable="sql" dataset="employees_dept"
WITH dept_benchmarks AS (
  SELECT
    dept_id,
    ROUND(AVG(salary), 2) AS dept_avg_salary
  FROM employees
  GROUP BY dept_id
)
SELECT
  e.emp_id,
  e.emp_name,
  e.dept_id,
  e.salary,
  b.dept_avg_salary
FROM employees e
JOIN dept_benchmarks b
  ON b.dept_id = e.dept_id
WHERE e.salary > b.dept_avg_salary
ORDER BY e.emp_id;
```

**Expected Output:**

| `emp_id` | `emp_name` | `dept_id` | `salary` | `dept_avg_salary` |
|---|---|---|---|---|
| `1` | `Grace` | `10` | `220000.0` | `186250.0` |
| `5` | `Mallory` | `20` | `210000.0` | `181666.67` |
| `8` | `Peggy` | `30` | `170000.0` | `155000.0` |

**Step-by-step trace:**
1. `dept_benchmarks` collapses the 9 rows of `employees` into 3 department rows: `(10, 186250.0)`, `(20, 181666.67)`, and `(30, 155000.0)`.
2. The outer `JOIN` attaches `b.dept_avg_salary` onto every employee row (`N:1` lookup—preserves all 9 employee rows without fan-out).
3. `WHERE e.salary > b.dept_avg_salary` filters down to `Grace` (`220k > 186.25k`), `Mallory` (`210k > 181.67k`), and `Peggy` (`170k > 155k`). Unlike a correlated subquery in `WHERE`, this also lets us display `b.dept_avg_salary` directly in the final `SELECT`!

**Example 2: Practical pipeline case — multi-step chained CTEs preventing join fan-out (`orders_basic`)**

*(Uses preloaded tables `customers`, `orders`, and `returns` — click **View Setup** to inspect the full input data.)*

Look at the source grain in `orders_basic`: `customers` (`5` rows), `orders` (`7` rows across completed/cancelled/pending), and `returns` (`2` rows: order `102` refunded `100.0`, order `105` refunded `80.0`):

```sql runnable="sql" dataset="orders_basic"
WITH completed_orders AS (
  SELECT order_id, customer_id, amount
  FROM orders
  WHERE status = 'completed'
),
returns_by_order AS (
  SELECT order_id, SUM(refund_amount) AS refunded_amount
  FROM returns
  GROUP BY order_id
),
net_orders AS (
  SELECT
    o.customer_id,
    o.order_id,
    o.amount AS gross_amount,
    COALESCE(r.refunded_amount, 0.0) AS refunded_amount,
    o.amount - COALESCE(r.refunded_amount, 0.0) AS net_amount
  FROM completed_orders o
  LEFT JOIN returns_by_order r ON r.order_id = o.order_id
)
SELECT
  c.customer_id,
  c.customer_name,
  COUNT(n.order_id) AS completed_orders,
  COALESCE(SUM(n.gross_amount), 0.0) AS gross_revenue,
  COALESCE(SUM(n.net_amount), 0.0) AS net_revenue
FROM customers c
LEFT JOIN net_orders n ON n.customer_id = c.customer_id
GROUP BY c.customer_id, c.customer_name
ORDER BY c.customer_id;
```

**Expected Output:**

| `customer_id` | `customer_name` | `completed_orders` | `gross_revenue` | `net_revenue` |
|---|---|---|---|---|
| `1` | `Alice` | `3` | `1150.0` | `1050.0` |
| `2` | `Bob` | `1` | `150.0` | `150.0` |
| `3` | `Carol` | `1` | `80.0` | `0.0` |
| `4` | `Dave` | `0` | `0.0` | `0.0` |
| `5` | `Eve` | `0` | `0.0` | `0.0` |

**Step-by-step trace:**
1. `completed_orders` filters `orders` down to 5 rows (`101, 102, 103, 105, 106`), dropping Bob's cancelled `104` and Dave's pending `107`.
2. `returns_by_order` aggregates `returns` to strict `order_id` grain (`102 -> 100.0`, `105 -> 80.0`), ensuring even if an order ever had partial multi-line returns, joining it cannot duplicate order `gross_amount`.
3. `net_orders` performs a `LEFT JOIN` + `COALESCE(..., 0.0)` so orders without returns (`101, 103, 106`) keep `refunded_amount = 0.0` instead of `NULL` (since `250.0 - NULL` would ruin `net_amount`!).
4. Finally, `customers LEFT JOIN net_orders` preserves `Dave` and `Eve` with `0` completed orders and `0.0` revenue; `Alice` totals `250 + 400 + 500 = 1150` gross minus `100` refund = `1050.0` net; `Carol` totals `80 - 80 = 0.0` net.

**Example 3: Edge case — reusing one CTE across two query roles (`orders_basic`)**

When a derived aggregation is needed both as the main dataset and inside a scalar benchmark calculation, defining it once in a CTE eliminates duplicate logic:

```sql runnable="sql" dataset="orders_basic"
WITH customer_spend AS (
  SELECT customer_id, SUM(amount) AS total_spend
  FROM orders
  WHERE status = 'completed'
  GROUP BY customer_id
)
SELECT
  cs.customer_id,
  cs.total_spend,
  ROUND((SELECT AVG(total_spend) FROM customer_spend), 2) AS avg_customer_spend
FROM customer_spend cs
ORDER BY cs.customer_id;
```

**Step-by-step trace:**
1. `customer_spend` aggregates completed orders into 3 customer rows: `(1, 1150.0)`, `(2, 150.0)`, and `(3, 80.0)`.
2. The scalar subquery `(SELECT AVG(total_spend) FROM customer_spend)` averages those 3 customer totals: `(1150 + 150 + 80) / 3 = 460.0`.
3. The outer `SELECT` pairs each customer's `total_spend` alongside `avg_customer_spend = 460.0` without duplicating the filter/group logic in two places.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Repeating `WITH` before a second CTE (`WITH a AS (...), WITH b AS (...)`), or leaving a trailing comma after the last CTE (`WITH a AS (...), SELECT * FROM a`)—both trigger immediate syntax errors.
- ✅ **Right:** Write `WITH` exactly once at the top, separate CTEs with commas (`a AS (...), b AS (...)`), and place no comma between the closing `)` of the final CTE and the outer `SELECT`.

- ❌ **Wrong:** Nesting 3–4 anonymous subqueries inside `FROM (SELECT ... FROM (SELECT ...))`, or naming CTEs generically (`cte1`, `t1`, `temp`) so reviewers cannot tell what each step represents.
- ✅ **Right:** Flatten nested subqueries into linear chained CTEs and name every CTE after its **transformation stage or grain** (`deduped_events`, `returns_by_order`, `customer_daily_kpis`).

- ❌ **Wrong:** Putting 15 complex joins and window functions inside a single CTE that gets referenced 4 times in a `UNION ALL`—in engines that inline CTEs by default, the planner may re-execute that heavy subtree 4 times!
- ✅ **Right:** When a heavy CTE is reused across multiple downstream branches or queries, explicitly materialize it (`AS MATERIALIZED` in Postgres/DuckDB, or `CREATE TEMP TABLE` / staging table in ETL).

- ❌ **Wrong:** Assuming CTE column aliases are invisible or colliding with outer table names by using `SELECT *` inside every CTE (`SELECT * FROM a JOIN b`).
- ✅ **Right:** Project only needed columns in each CTE, explicitly resolving duplicate column names like `customer_id` or `created_at` before downstream joins.

## When to Use & Comparisons

| Construct | Scope / Lifetime | Supports Indexes? | Re-executed if Referenced N Times? | Best For |
|---|---|---|---|---|
| **CTE (`WITH`)** | Single SQL statement | No | Depends on engine (often yes unless materialized) | Multi-step pipelines, readability, grain isolation |
| **Subquery in `WHERE`** | Single predicate | N/A | Once (or per-row / semi-join) | Quick `EXISTS` / `NOT EXISTS` or scalar checks |
| **`CREATE TEMP TABLE`** | Current session | Yes (in Postgres/MySQL) | **No** (computed once on disk/RAM) | Very expensive step reused by 3+ queries or branches |
| **`CREATE VIEW`** | Persistent metadata | No (unless Materialized View) | Every time queried | Shared business definitions across dashboards/teams |

**Rule of thumb:** Default to chained CTEs for any query with 2+ logical steps. Graduate an intermediate CTE to a **Temp Table** or **dbt incremental/staging model** once it exceeds a few seconds of compute and is queried by multiple downstream branches or models.

## Key Takeaways

- `WITH` transforms deeply nested, inside-out subqueries into readable **top-to-bottom pipelines** scoped to a single statement.
- Write `WITH` **once** at the top, separate CTEs with commas, and never put a comma after the final CTE before `SELECT`.
- Name every CTE after its **grain or stage** (`returns_by_order`, `deduped_events`) and use early CTEs to pre-aggregate `1:N` tables before joining.
- Modern optimizers **inline** single-use CTEs automatically, pushing filters down to storage without performance penalty.
- Use `AS MATERIALIZED` or a `TEMP TABLE` when an expensive intermediate result is referenced multiple times.
