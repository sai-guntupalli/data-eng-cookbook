---
id: sql-26-logical-execution-order
moduleId: mod-9
order: 1
title: Logical Query Execution Order (FROM → WHERE → GROUP BY → HAVING → SELECT → ORDER BY)
estimatedMinutes: 13
tags: [Execution Order, Logical Plan, QUALIFY, Aliases]
linkedChallengeIds: [sql-ch-01, sql-ch-06]
---

## Why SQL Evaluates Clauses Differently Than Written

### Lexical Order vs. Engine Evaluation

Every SQL query starts visually with the word `SELECT`, followed by `FROM`, `WHERE`, `GROUP BY`, `HAVING`, `QUALIFY`, `ORDER BY`, and `LIMIT`. Naturally, beginners assume the database executes those lines top-to-bottom in the exact order they are typed. **It doesn't.**

### Virtual Table Handoffs and Clause Visibility

The database evaluates clauses in a strict **logical query execution order**, where each phase consumes a virtual table from the previous phase and emits a new virtual table to the next phase. Understanding this 8-step pipeline immediately clears up SQL's most confusing rules: why `WHERE` cannot see `SELECT` column aliases or window functions, why `HAVING` can filter aggregates while `WHERE` cannot, why `RANK() OVER (ORDER BY SUM(amount) DESC)` works in a `GROUP BY` query, and where `QUALIFY` executes.

Once you internalize logical execution order, syntax errors around aliases, aggregates, and window functions stop being guesswork and become completely predictable.

## The 8-Step Logical Evaluation Pipeline

Look at the exact sequence in which SQL logically evaluates a query (note that Step 6 `QUALIFY` is a modern analytical extension supported by DuckDB, Snowflake, BigQuery, and Databricks):

```diagram title="SQL Logical Query Execution Order (Steps 1 to 8)"
1. FROM / JOIN       ──▶ Combines tables, runs ON, pads outer NULLs
2. WHERE             ──▶ Row filter (NO aggs, windows, or aliases)
3. GROUP BY          ──▶ Collapses surviving rows into 1 row per group
4. HAVING            ──▶ Group filter (aggs OK; windows NOT ready)
5. WINDOW            ──▶ Evaluates OVER(...) on post-HAVING rows
6. QUALIFY           ──▶ Filters window results (DuckDB/SF/BigQuery)
7. SELECT / DISTINCT ──▶ Evaluates expressions, assigns aliases, dedups
8. ORDER BY / LIMIT  ──▶ Sorts (sees SELECT aliases!) & slices N rows
```

Trace how the **grain** of the intermediate table changes at every boundary:
- **Steps 1–2 (`FROM`/`JOIN` -> `WHERE`):** Operates on individual rows. `WHERE` runs *after* `FROM`/`JOIN`—which is why filtering a `LEFT JOIN`'s right table in `WHERE` (`WHERE o.status = 'completed'`) drops `NULL`-padded unmatched left rows and silently turns a `LEFT JOIN` into an `INNER JOIN`!
- **Steps 3–4 (`GROUP BY` -> `HAVING`):** Collapses rows into groups and filters whole groups.
- **Steps 5–6 (`WINDOW` -> `QUALIFY`):** Evaluates `OVER (...)` functions *only on the rows/groups that survived `WHERE` and `HAVING`*! That means if `WHERE` drops cancelled orders, window functions never see cancelled orders.
- **Steps 7–8 (`SELECT`/`DISTINCT` -> `ORDER BY`/`LIMIT`):** Evaluates `SELECT` projections (and assigns column aliases!) *after* `WHERE`, `GROUP BY`, `HAVING`, and `WINDOW` have finished, and runs `DISTINCT` *before* `ORDER BY`/`LIMIT`.

## Alias Visibility Rules Across SQL Dialects

Because `SELECT` happens at **Step 7**, strict ANSI SQL guarantees `SELECT` aliases are visible **only in `ORDER BY` (Step 8)**! However, modern analytical engines bend this rule in specific ways that trip up engineers migrating queries across warehouses:

| Clause | PostgreSQL / SQL Server / Oracle | DuckDB / BigQuery | Snowflake |
|---|---|---|---|
| **`WHERE`** | **Forbidden** | **Forbidden** (`QUALIFY` for windows, no `SELECT` alias in `WHERE`) | **Allowed** for non-window lateral aliases (dialect extension!) |
| **`GROUP BY`** | **Forbidden** (Postgres allows output position `GROUP BY 1` or alias only if non-ambiguous? Actually PG allows `GROUP BY alias` ONLY if not inside expression, wait—no: PG *does* allow bare `GROUP BY alias` in some cases, SQL Server forbids!) | **Allowed** (`GROUP BY` & `HAVING` see aliases in DuckDB/BigQuery) | **Allowed** for `SELECT` aliases |
| **`HAVING`** | **Forbidden** (must repeat `SUM(x)`) | **Allowed** | **Allowed** |
| **`QUALIFY`** | **Unsupported** (must wrap in CTE) | **Supported** (can reference window alias!) | **Supported** (can reference window alias!) |
| **`ORDER BY`** | **Allowed** (Step 8) | **Allowed** (Step 8) | **Allowed** (Step 8) |

For maximum portability across PostgreSQL, SQL Server, Snowflake, BigQuery, and DuckDB, never rely on `SELECT` aliases inside `WHERE`, `GROUP BY`, or `HAVING`—compute derived columns in an upstream CTE instead.

## Logical Order vs. Physical Optimizer Execution

A crucial distinction: **logical execution order defines *what* the query means (correctness), not *how* the engine physically runs it!**

For example, even though `WHERE` is logically Step 2 (*after* `FROM`/`JOIN` Step 1), the physical query optimizer routinely **pushes `WHERE` filters below inner joins** (`Filter Pushdown`) so it reads 10,000 rows from disk instead of joining 100 million rows first. Because pushdown is semantics-preserving, you get the exact same output faster. **Warning:** Never assume `WHERE` or `CASE` executes in a fixed physical order to avoid divide-by-zero or bad casts—if the optimizer evaluates `SELECT 10 / x` or `CAST(str AS INT)` before applying a `WHERE x > 0` filter, your query can still crash! Always guard inside expressions with `NULLIF(x, 0)` and `TRY_CAST(...)`.

## Worked Examples

**Example 1: Basic — tracing all 8 logical phases in one query (`orders_basic`)**

*(Uses preloaded table `orders` — click **View Setup** to inspect the full input data.)*

Look at the relevant input rows across `customers` and `orders` (`orders_basic`):
- `customers`: `1: Alice`, `2: Bob`, `3: Carol`, `4: Dave`, `5: Eve`
- `orders`: `Alice` (`101: 250 completed`, `102: 400 completed`, `106: 500 completed`), `Bob` (`103: 150 completed`, `104: 300 cancelled`), `Carol` (`105: 80 completed`), `Dave` (`107: 120 pending`).

Find the top 2 customers by completed spend (minimum `$100` spend), chaining `JOIN`, `WHERE`, `GROUP BY`, `HAVING`, `RANK() OVER`, `QUALIFY`, and `ORDER BY`:

```sql runnable="sql" dataset="orders_basic"
SELECT
  c.customer_id,
  c.customer_name,
  SUM(o.amount) AS total_spend,
  RANK() OVER (ORDER BY SUM(o.amount) DESC) AS spend_rank
FROM customers c
JOIN orders o
  ON o.customer_id = c.customer_id
WHERE o.status = 'completed'
GROUP BY c.customer_id, c.customer_name
HAVING SUM(o.amount) >= 100.0
QUALIFY spend_rank <= 2
ORDER BY spend_rank ASC, c.customer_id ASC;
```

**Expected Output:**

| `customer_id` | `customer_name` | `total_spend` | `spend_rank` |
|---|---|---|---|
| `1` | `Alice` | `1150.0` | `1` |
| `2` | `Bob` | `150.0` | `2` |

**Step-by-step trace:**
1. **`FROM / JOIN`:** Pairs `customers` with `orders` (`7` matched rows; `Eve` has 0 orders and drops).
2. **`WHERE o.status = 'completed'`:** Drops Bob's cancelled `104` and Dave's pending `107`, leaving `5` rows (`3` Alice, `1` Bob, `1` Carol).
3. **`GROUP BY c.customer_id, c.customer_name`:** Collapses the `5` rows into `3` groups: `(1, 'Alice', 1150.0)`, `(2, 'Bob', 150.0)`, and `(3, 'Carol', 80.0)`.
4. **`HAVING SUM(o.amount) >= 100.0`:** Drops Carol (`80.0 < 100.0`), leaving `2` groups (`Alice` and `Bob`).
5. **`WINDOW` (`RANK() OVER (ORDER BY SUM(o.amount) DESC)`):** Ranks the `2` surviving groups: Alice gets `1`, Bob gets `2`.
6. **`QUALIFY spend_rank <= 2`:** Keeps both rows (`1 <= 2`, `2 <= 2`).
7. **`SELECT` & `ORDER BY`:** Projects the 4 columns and sorts `(1, 'Alice')` then `(2, 'Bob')`.

**Example 2: Practical pipeline case — portable CTE rewrite for PostgreSQL / SQL Server (`orders_basic`)**

Because PostgreSQL, SQL Server, and MySQL do **not** support `QUALIFY`, move Steps 5–6 into a CTE so the query runs on every engine:

```sql runnable="sql" dataset="orders_basic"
WITH customer_ranks AS (
  SELECT
    c.customer_id,
    c.customer_name,
    SUM(o.amount) AS total_spend,
    RANK() OVER (ORDER BY SUM(o.amount) DESC) AS spend_rank
  FROM customers c
  JOIN orders o ON o.customer_id = c.customer_id
  WHERE o.status = 'completed'
  GROUP BY c.customer_id, c.customer_name
  HAVING SUM(o.amount) >= 100.0
)
SELECT customer_id, customer_name, total_spend, spend_rank
FROM customer_ranks
WHERE spend_rank <= 2
ORDER BY spend_rank ASC, customer_id ASC;
```

**Step-by-step trace:**
1. Inside `customer_ranks`, Steps 1–5 execute identically, materializing `spend_rank` as a normal column in the CTE's output table (`Step 7` of the inner query).
2. The outer query runs a fresh Step 2 (`WHERE spend_rank <= 2`) against the CTE's already-computed column, yielding the exact same `Alice (1)` and `Bob (2)` output with 100% ANSI SQL portability.

**Example 3: Edge case — `DISTINCT` + `ORDER BY` interaction & optimizer pushdown hazard**

Two subtle Step 7 -> Step 8 traps catch engineers regularly:
1. **`SELECT DISTINCT` + `ORDER BY`:** Because `DISTINCT` deduplicates at Step 7 *before* `ORDER BY` at Step 8, you **cannot** `ORDER BY` a column that is missing from `SELECT DISTINCT` (e.g., `SELECT DISTINCT customer_id FROM orders ORDER BY order_date` fails because each `customer_id` has multiple `order_date`s!).
2. **Physical Pushdown Hazard:** Even though `WHERE` logically runs before `SELECT`, an optimizer may evaluate a `SELECT` expression like `100.0 / qty` or `CAST(raw_code AS INT)` while scanning rows, crashing on `qty = 0` even when `WHERE qty > 0` is present—always protect expressions directly with `NULLIF(qty, 0)` or `TRY_CAST(...)`.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Writing `WHERE ROW_NUMBER() OVER (...) = 1` or `WHERE SUM(amount) > 100`—Step 2 (`WHERE`) runs long before Step 3 (`GROUP BY`) and Step 5 (`WINDOW`)!
- ✅ **Right:** Filter grouped aggregates in `HAVING` (Step 4) and filter window functions in `QUALIFY` (Step 6) or an outer CTE `WHERE`.

- ❌ **Wrong:** Referencing a `SELECT` alias inside `WHERE` (`SELECT amount * 1.1 AS gross FROM orders WHERE gross > 200`) or inside `HAVING` in PostgreSQL/SQL Server.
- ✅ **Right:** Repeat the base expression (`WHERE amount * 1.1 > 200`) or compute `gross` inside an upstream CTE; rely on `SELECT` aliases directly only in `ORDER BY` (or `QUALIFY` in engines that support it).

- ❌ **Wrong:** Filtering a `LEFT JOIN`'s nullable right-hand table inside `WHERE` (`LEFT JOIN orders o ON ... WHERE o.status = 'completed'`)—because `WHERE` runs after `FROM/JOIN`, unmatched left rows with `o.status = NULL` evaluate `NULL = 'completed'` (`UNKNOWN`) and get dropped!
- ✅ **Right:** Put right-table filters inside the `LEFT JOIN ... ON o.customer_id = c.customer_id AND o.status = 'completed'` clause so unmatched left rows survive with `NULL`s.

- ❌ **Wrong:** Writing `SELECT DISTINCT dept_id FROM employees ORDER BY salary DESC` expecting it to sort departments by highest salary.
- ✅ **Right:** Either `GROUP BY dept_id ORDER BY MAX(salary) DESC` or include the sort key unambiguously before deduplicating.

## When to Use & Comparisons

| Filtering Need | Correct Logical Clause | Can Reference `SELECT` Aliases (ANSI)? | Can Reference Aggregates / Windows? |
|---|---|---|---|
| **Filter raw/joined individual rows** | `WHERE` (Step 2) | **No** | Neither |
| **Filter right side of `LEFT JOIN` without dropping left rows** | `LEFT JOIN ... ON ... AND ...` (Step 1) | **No** | Neither |
| **Filter collapsed groups** | `HAVING` (Step 4) | **No** (repeat agg) | Aggregates **Yes**; Windows **No** |
| **Filter window outputs** | `QUALIFY` (Step 6) or CTE + `WHERE` | Engine-dependent (`QUALIFY`: yes in DuckDB/SF) | Aggregates & Windows **Yes** |
| **Sort final deduplicated output** | `ORDER BY` (Step 8) | **Yes** | Aggregates & Windows **Yes** |

**Rule of thumb:** Whenever a query feels awkward because you're trying to filter an expression, aggregate, or window function in the wrong phase, don't fight SQL's 8-step order—add a clean **CTE** boundary so Step 7 of the CTE makes those computed columns first-class inputs for Step 2 (`WHERE`) of the next stage!

## Key Takeaways

- SQL logically evaluates queries in order: **`FROM/JOIN` -> `WHERE` -> `GROUP BY` -> `HAVING` -> `WINDOW` -> `QUALIFY` -> `SELECT/DISTINCT` -> `ORDER BY/LIMIT`**.
- `WHERE` runs *before* grouping and windowing, so it cannot reference aggregates, window functions, or ANSI `SELECT` aliases.
- Put `LEFT JOIN` right-table filters inside `ON` (Step 1), not `WHERE` (Step 2), to avoid silently turning outer joins into inner joins.
- Window functions evaluate at Step 5 (*after* `WHERE`, `GROUP BY`, and `HAVING`), enabling `RANK() OVER (ORDER BY SUM(amount) DESC)`.
- Use `QUALIFY` where supported (DuckDB, Snowflake, BigQuery) or wrap windows in a CTE + outer `WHERE` for universal portability.
