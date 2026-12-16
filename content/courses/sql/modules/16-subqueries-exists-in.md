---
id: sql-16-subqueries-exists-in
moduleId: mod-6
order: 1
title: Scalar, List & Correlated Subqueries (EXISTS vs IN)
estimatedMinutes: 14
tags: [Subqueries, EXISTS, NOT EXISTS, IN, NOT IN, Correlated]
linkedChallengeIds: [sql-ch-18, sql-ch-36]
---

## Nested Subqueries, Semi-Joins, and the NOT IN NULL Trap

### Dynamic Lookups Inside Queries

In everyday analytics, you constantly need to answer questions that depend on a second computation: *"Which employees earn more than their department average?"*, *"Which customers have placed at least one completed order?"*, or *"Which accounts have never referred another user?"* A **subquery** is a query nested inside another SQL statement—inside `SELECT`, `FROM`, `WHERE`, or `HAVING`—that computes an intermediate value, list, or existence check on the fly.

### Silent Failure Modes: NULL Traps and Fan-Out

Without understanding how SQL evaluates nested queries, engineers walk straight into two silent production failures. First, **`NOT IN (subquery)` returns zero rows** whenever the inner list contains even a single `NULL`—silently turning a churn or anti-join report into an empty table without raising any error. Second, substituting an `INNER JOIN` for an existence check silently multiplies rows (**fan-out**) whenever a parent record has multiple matching child rows, inflating revenue and counts downstream.

Mastering scalar, list, and correlated subqueries—alongside `EXISTS` / `NOT EXISTS` semi-join and anti-join semantics—gives you complete control over row grain, three-valued `NULL` logic, and optimizer unnesting in analytical pipelines.

## Subquery Taxonomy: Scalar, List, and Inline Views

Databases classify subqueries by **shape** (how many rows and columns they return) and **dependency** (whether they reference outer-query columns):

| Subquery Type | Output Shape | Typical Placement | Runtime Failure / Edge Case |
|---|---|---|---|
| **Scalar subquery** | Exactly `1` row, `1` column | `SELECT`, `WHERE col > (...)`, `HAVING` | Errors at runtime if >1 row is returned; evaluates to `NULL` if 0 rows match |
| **List (column) subquery** | `N` rows (`>= 0`), `1` column | `WHERE col IN (...)`, `ANY`, `ALL` | `NOT IN` breaks completely if any row is `NULL` |
| **Row / Multi-column subquery** | `1` or `N` rows, `K` columns | `WHERE (a, b) IN (SELECT x, y ...)` | Same `NULL` sensitivity as 1-column `IN` / `NOT IN` |
| **Derived table (inline view)** | `N` rows, `K` columns | `FROM (...) AS alias` | Requires an alias in strict ANSI engines (PostgreSQL, MySQL) |
| **Correlated subquery** | `1` or `N` rows per outer row | `WHERE EXISTS (...)`, `WHERE sal > (...)` | References outer alias; logical per-row execution |

When a scalar subquery returns **zero rows** (for instance, searching for an employee's latest bonus when they have none), SQL does not throw an error—it silently returns `NULL`. When a scalar subquery returns **two or more rows**, SQL aborts with a cardinality violation (`More than one row returned by a subquery used as an expression`). Always guarantee uniqueness with an aggregate (`AVG`, `MAX`) or `LIMIT 1` if you place a subquery in a scalar slot.

## Correlated Evaluation vs. Optimizer Unnesting

A **uncorrelated (independent)** subquery executes once, materializes its scalar or list result, and feeds that fixed value to the outer query. By contrast, a **correlated subquery** references at least one column from an outer table alias (such as `WHERE e2.dept_id = e.dept_id`).

Conceptually, SQL evaluates a correlated subquery once for every candidate row in the outer table:

```diagram title="Correlated Subquery Conceptual Loop vs Optimizer Unnest"
Conceptual Model (Per Outer Row):
  For each row e in employees:
    Run inner query using e.dept_id ──▶ scalar avg / boolean EXISTS
    Keep e if outer WHERE predicate is TRUE

Modern Optimizer (DuckDB / Postgres / Snowflake):
  Correlated WHERE sal > (AVG) ──▶ Rewrite to HASH JOIN with grouped AVG
  EXISTS / NOT EXISTS          ──▶ Rewrite to Hash Semi-Join / Anti-Join
```

Modern columnar and MPP optimizers (**unnesting / decorrelation**) automatically transform most correlated `EXISTS`, `NOT EXISTS`, and aggregate comparisons into hash semi-joins, anti-joins, or grouped joins. However, deeply nested `OR` branches inside correlated predicates or non-equi expressions can sometimes defeat decorrelation and force slow nested-loop scans on multi-million-row tables.

## Three-Valued Logic: Why `NOT IN` Fails on `NULL` While `NOT EXISTS` Succeeds

SQL uses **three-valued logic** (`TRUE`, `FALSE`, `UNKNOWN`). Every `IN` / `NOT IN` test expands internally into a chain of `=` or `<>` comparisons:

```diagram title="Why NOT IN (1, 2, NULL) Drops Every Row"
x IN (1, 2, NULL)
  ──▶ x = 1  OR  x = 2  OR  x = NULL (UNKNOWN)
  ──▶ If x = 1: TRUE OR FALSE OR UNKNOWN = TRUE  (matches non-NULLs!)

x NOT IN (1, 2, NULL)
  ──▶ x <> 1  AND  x <> 2  AND  x <> NULL (UNKNOWN)
  ──▶ If x = 5: TRUE AND TRUE AND UNKNOWN = UNKNOWN!
  ──▶ WHERE keeps ONLY TRUE rows ──▶ ZERO rows returned!
```

By contrast, `EXISTS (SELECT 1 FROM ...)` returns **strictly two-valued booleans** (`TRUE` or `FALSE`, never `UNKNOWN`):
- If the inner `WHERE` matches at least one row (i.e., evaluates to `TRUE` for at least one inner row), `EXISTS` immediately **short-circuits** and returns `TRUE`.
- If every inner row evaluates to `FALSE` or `UNKNOWN` (for example `NULL = 5` is `UNKNOWN`), zero rows pass the inner filter, so `EXISTS` returns `FALSE`—and **`NOT EXISTS` returns `TRUE`**!

## `ANY` / `SOME` and `ALL` Subquery Quantifiers

Beyond `IN` and `EXISTS`, ANSI SQL supports quantified comparisons against a list subquery:
- **`x > ANY (subquery)`** (synonym `SOME`): `TRUE` if `x` is greater than at least one non-`NULL` value (equivalent to `x > MIN(col)` when no `NULL`s complicate an empty set; returns `FALSE` on an empty subquery).
- **`x > ALL (subquery)`**: `TRUE` if `x` exceeds *every* value returned. Beware: just like `NOT IN`, **`> ALL` becomes `UNKNOWN` if any inner row is `NULL`**, and returns `TRUE` vacuously on an empty subquery! For safety and readability, prefer explicit `MIN`/`MAX` scalar subqueries or `NOT EXISTS`.

## Worked Examples

**Example 1: Basic — correlated subquery comparing each row to its department average (`employees_dept`)**

*(Uses preloaded table `employees` — click **View Setup** to inspect the full input data.)*

The relevant input rows from `employees` (`employees_dept`) across departments `10`, `20`, and `30`:

| `emp_id` | `emp_name` | `dept_id` | `salary` | Dept Avg |
|---|---|---|---|---|
| `1` | `Grace` | `10` | `220,000` | `186,250.00` |
| `2` | `Heidi` | `10` | `185,000` | `186,250.00` |
| `3` | `Ivan` | `10` | `185,000` | `186,250.00` |
| `4` | `Judy` | `10` | `155,000` | `186,250.00` |
| `5` | `Mallory` | `20` | `210,000` | `181,666.67` |
| `6` | `Niaj` | `20` | `175,000` | `181,666.67` |
| `7` | `Olivia` | `20` | `160,000` | `181,666.67` |
| `8` | `Peggy` | `30` | `170,000` | `155,000.00` |
| `9` | `Sybil` | `30` | `140,000` | `155,000.00` |

Find employees earning strictly more than their *own* department's average salary:

```sql runnable="sql" dataset="employees_dept"
SELECT
  e.emp_id,
  e.emp_name,
  e.dept_id,
  e.salary
FROM employees e
WHERE e.salary > (
  SELECT AVG(e2.salary)
  FROM employees e2
  WHERE e2.dept_id = e.dept_id
)
ORDER BY e.emp_id;
```

**Expected Output:**

| `emp_id` | `emp_name` | `dept_id` | `salary` |
|---|---|---|---|
| `1` | `Grace` | `10` | `220000.0` |
| `5` | `Mallory` | `20` | `210000.0` |
| `8` | `Peggy` | `30` | `170000.0` |

**Step-by-step trace:**
1. Outer row `(1, 'Grace', 10, 220000)` binds `e.dept_id = 10`. The inner query averages the 4 salaries in `dept_id = 10`: `(220000 + 185000 + 185000 + 155000) / 4 = 186250.0`. `220000 > 186250` is `TRUE`, so Grace is kept.
2. Outer rows `Heidi (185k)`, `Ivan (185k)`, and `Judy (155k)` also bind `e.dept_id = 10` and compare against `186250.0`; all three evaluate to `FALSE` and are dropped.
3. For `dept_id = 20`, the inner average is `(210000 + 175000 + 160000) / 3 = 181666.67`: only `Mallory (210k)` passes. For `dept_id = 30`, average is `(170000 + 140000) / 2 = 155000.0`: only `Peggy (170k)` passes.

**Example 2: Practical pipeline case — `NOT IN` trap vs. `NOT EXISTS` anti-join (`orders_basic`)**

*(Uses preloaded table `customers` — click **View Setup** to inspect the full input data.)*

In `customers`, `referrer_id` is nullable (`[NULL, 1, 1, 2, NULL]`):

| `customer_id` | `customer_name` | `referrer_id` | Has Referred Anyone? |
|---|---|---|---|
| `1` | `Alice` | `NULL` | Yes (Bob `#2`, Carol `#3`) |
| `2` | `Bob` | `1` | Yes (Dave `#4`) |
| `3` | `Carol` | `1` | No |
| `4` | `Dave` | `2` | No |
| `5` | `Eve` | `NULL` | No |

Compare `NOT IN` against `NOT EXISTS` when identifying customers who have **not** referred anyone:

```sql runnable="sql" dataset="orders_basic"
SELECT
  c.customer_id,
  c.customer_name,
  CASE
    WHEN c.customer_id NOT IN (SELECT referrer_id FROM customers) THEN 'included'
    ELSE 'dropped_by_NOT_IN'
  END AS not_in_result,
  CASE
    WHEN NOT EXISTS (SELECT 1 FROM customers r WHERE r.referrer_id = c.customer_id) THEN 'included'
    ELSE 'excluded'
  END AS not_exists_result
FROM customers c
ORDER BY c.customer_id;
```

**Expected Output:**

| `customer_id` | `customer_name` | `not_in_result` | `not_exists_result` |
|---|---|---|---|
| `1` | `Alice` | `dropped_by_NOT_IN` | `excluded` |
| `2` | `Bob` | `dropped_by_NOT_IN` | `excluded` |
| `3` | `Carol` | `dropped_by_NOT_IN` | `included` |
| `4` | `Dave` | `dropped_by_NOT_IN` | `included` |
| `5` | `Eve` | `dropped_by_NOT_IN` | `included` |

**Step-by-step trace:**
1. The subquery `SELECT referrer_id FROM customers` returns `[NULL, 1, 1, 2, NULL]`.
2. For Carol (`customer_id = 3`), `NOT IN` expands to `3 <> NULL AND 3 <> 1 AND 3 <> 2`. Because `3 <> NULL` is `UNKNOWN`, the entire `AND` expression evaluates to `UNKNOWN`. The `CASE` condition fails `TRUE` and falls into `ELSE 'dropped_by_NOT_IN'`—for **all 5 customers**!
3. Meanwhile, `NOT EXISTS (SELECT 1 FROM customers r WHERE r.referrer_id = 3)` scans `r`: `NULL = 3` is `UNKNOWN`, `1 = 3` is `FALSE`, `2 = 3` is `FALSE`. Because zero inner rows satisfy `TRUE`, `EXISTS` returns `FALSE`, so `NOT EXISTS` returns `TRUE` and correctly outputs `'included'` for Carol (`3`), Dave (`4`), and Eve (`5`).

**Example 3: Edge case — `EXISTS` semi-join avoids duplicate fan-out (`orders_basic`)**

Find all customers who placed at least one `'completed'` order (`Alice` has `3` completed orders `101, 102, 106`; `Bob` has `1` completed and `1` cancelled; `Carol` has `1` completed; `Dave` has `1` pending; `Eve` has `0` orders):

```sql runnable="sql" dataset="orders_basic"
SELECT c.customer_id, c.customer_name
FROM customers c
WHERE EXISTS (
  SELECT 1
  FROM orders o
  WHERE o.customer_id = c.customer_id
    AND o.status = 'completed'
)
ORDER BY c.customer_id;
```

**Step-by-step trace:**
1. For `Alice (1)`, the semi-join scans `orders` until it hits `order_id = 101` (`status = 'completed'`), immediately returns `TRUE`, and emits `Alice` **once** (no `3x` duplication and no `DISTINCT` sort needed).
2. For `Dave (4)`, `order_id = 107` has `status = 'pending'`, so the inner `WHERE` is `FALSE`; `EXISTS` returns `FALSE` and drops Dave. For `Eve (5)`, 0 rows match in `orders`, so `EXISTS` returns `FALSE`. Output contains exactly 3 rows: `Alice (1)`, `Bob (2)`, and `Carol (3)`.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Writing `WHERE c.customer_id NOT IN (SELECT referrer_id FROM customers)` when the subquery column can contain `NULL`s—three-valued logic turns `x <> NULL` into `UNKNOWN`, silently dropping 100% of rows without any SQL error.
- ✅ **Right:** Always use `WHERE NOT EXISTS (SELECT 1 FROM customers r WHERE r.referrer_id = c.customer_id)` (or `LEFT JOIN ... WHERE r.pk IS NULL` when joining on non-null keys) so `NULL`s never poison the anti-join.

- ❌ **Wrong:** Using an `INNER JOIN` (`FROM customers c JOIN orders o ON ...`) when you only want to filter customers who have at least one order, then forgetting `DISTINCT` (fan-out multiplies `Alice` by `3x`!) or slapping `DISTINCT` on top (forces an expensive sort/hash deduplication).
- ✅ **Right:** Use `WHERE EXISTS (SELECT 1 FROM orders o WHERE o.customer_id = c.customer_id ...)`—a true semi-join that preserves left-table grain cleanly and short-circuits on the first matching child row.

- ❌ **Wrong:** Placing a subquery that can return multiple rows in a scalar comparison (`WHERE salary > (SELECT salary FROM employees WHERE dept_id = 10)`), which crashes at runtime with a cardinality error whenever a department has >1 employee.
- ✅ **Right:** Guarantee scalar cardinality explicitly with an aggregate (`AVG`, `MAX`, `MIN`) or deterministic `ORDER BY ... LIMIT 1`, or use `ANY` / `EXISTS` when comparing against a set.

- ❌ **Wrong:** Putting `SELECT *` inside `EXISTS (SELECT * FROM orders ...)` expecting it to materialize columns, or worrying about `SELECT 1` vs `SELECT *` performance.
- ✅ **Right:** `EXISTS` only tests row existence—the SQL engine ignores the inner `SELECT` list entirely during execution (though `SELECT 1` is the clean convention signaling "existence check only" to human readers).

## When to Use & Comparisons

| Pattern | Null-Safe? | Preserves Left Grain? | Short-Circuits / Performance | Best For |
|---|---|---|---|---|
| `EXISTS (SELECT 1 ...)` | **Yes** | **Yes** (true semi-join) | Stops on first match; unnested to hash semi-join | Existence checks against large `1:N` child tables |
| `NOT EXISTS (SELECT 1 ...)` | **Yes** | **Yes** (true anti-join) | Hash/merge anti-join; no sort needed | Finding unmatched/orphaned records (`ANTI JOIN`) |
| `IN (SELECT col ...)` | Yes (positive matches only) | **Yes** | Materializes small list or converts to semi-join | Small lookup lists or literal constant sets |
| `NOT IN (SELECT col ...)` | **No — breaks on any `NULL`** | N/A | Dangerous on nullable columns | Only literal non-`NULL` constants (`NOT IN ('a','b')`) |
| `LEFT JOIN ... WHERE right.pk IS NULL` | **Yes** (if `right.pk` non-null) | **Yes** (if `right.pk` unique or filtered) | Full outer probe + null filter | Anti-join when you prefer explicit `JOIN` syntax |

**Rule of thumb:** Use `EXISTS` / `NOT EXISTS` whenever testing against another table, use `IN` for short literal constant lists (`status IN ('paid', 'shipped')`), and **ban `NOT IN (SELECT ...)`** in production code reviews unless `col IS NOT NULL` is explicitly enforced in the subquery.

## Key Takeaways

- **Scalar subqueries** must return at most 1 row and 1 column (0 rows becomes `NULL`; >1 row throws a runtime error).
- **Correlated subqueries** reference an outer table alias; modern optimizers unnest `EXISTS`, `NOT EXISTS`, and grouped comparisons into hash joins automatically.
- **`NOT IN (subquery)` returns 0 rows if even one `NULL` appears** in the subquery result because `x <> NULL` evaluates to `UNKNOWN`.
- **`NOT EXISTS` is 100% `NULL`-safe** and acts as a true anti-join; **`EXISTS`** acts as a true semi-join that never duplicates outer rows on `1:N` relationships.
- Use `EXISTS` instead of `INNER JOIN` + `DISTINCT` whenever you only need to test membership without adding child columns.
