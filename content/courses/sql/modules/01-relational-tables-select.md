---
id: sql-01-relational-tables-select
moduleId: mod-1
order: 1
title: Relational Tables, Schemas & SELECT Basics
estimatedMinutes: 14
tags: [SELECT, FROM, Relational Model, Aliases, Schema]
linkedChallengeIds: [sql-ch-31]
---

## Relational Schemas, Columnar Projection, and the Cost of SELECT *

### Tables, Rows, Columns, and Schemas

A relational database organizes information into **tables**—two-dimensional grids where every **row** (also called a tuple or record) represents one concrete entity or event, such as a single customer or a single order, and every **column** (attribute) holds one strictly typed piece of data, such as `customer_id`, `tier`, or `signup_date`. A **schema** is both the logical namespace that groups related tables together (for example, `raw.orders` versus `analytics.orders`) and the strict structural contract defining each table's column names, data types, and order.

### Projection with SELECT ... FROM

Think of a relational table like a disciplined spreadsheet tab with two ironclad rules: every cell in a column must share the same data type, and rows have no inherent physical order. In production data engineering pipelines, almost every SQL transformation begins with a `SELECT ... FROM` projection. Before you ever filter, aggregate, or join tables, you use `SELECT ... FROM` to read only the columns your downstream model requires, rename cryptic upstream fields into clean business terms, and derive row-level calculations such as `qty * unit_price`.

### Columnar Scan Cost and Schema Drift

Getting projection right at the very start of a pipeline prevents real operational failures. In modern columnar warehouses (Snowflake, BigQuery, DuckDB, Redshift), reading unnecessary columns forces the engine to scan extra disk blocks and network bytes. Even worse, pulling every column blindly with `SELECT *` ties your pipeline to upstream schema drift: the moment an upstream service adds or reorders a column, downstream views or `INSERT` jobs can silently misalign or fail at 2:00 AM.

## Relational Structure: Schemas, Tables, Rows, and Columns

When a SQL engine parses `SELECT ... FROM schema.table`, it resolves the table location inside a three-part hierarchy: **database (catalog) → schema → table**. Inside a single database, schemas isolate raw ingestion tables (`staging.customers`) from curated analytical models (`mart.customers`) so two teams can safely maintain tables with the same name without colliding.

Every table enforces a **grain**—what a single row represents. In `orders_basic`, the `customers` table has a grain of *one row per customer*, while `order_items` has a grain of *one row per line item inside an order*. Knowing the grain before writing a single line of `SELECT` prevents you from treating a line-item table as an order-header table.

| Concept | Plain-English Meaning | Pipeline Example | Key Property |
|---|---|---|---|
| **Database / Catalog** | Top-level container for schemas | `prod_warehouse` | Isolates environments (`dev`, `prod`) |
| **Schema** | Named folder holding tables & views | `analytics.customers` | Organizes layers (`raw`, `staging`, `mart`) |
| **Table** | Typed grid of rows and columns | `customers` | Represents one clear entity grain |
| **Column** | Named, single-type attribute | `signup_date` (`DATE`) | Every row stores one value (or `NULL`) |
| **Row** | One complete record instance | `(1, 'Alice', 'enterprise', ...)` | Has no guaranteed storage order |

## Projection, Aliases, and Row-by-Row Expressions

Although we write `SELECT` before `FROM`, the SQL engine conceptually reads `FROM` **first** to locate the table and load its rows, and only *then* evaluates `SELECT` across each row to produce the output columns.

```diagram title="SELECT ... FROM Logical Projection Lifecycle"
[Source: customers (5 columns, 5 rows)]
   │
   ▼  Step 1: FROM customers c
   │          Bind table 'customers' to short alias 'c'
   │
   ▼  Step 2: Evaluate SELECT list row by row
   │          - Pick columns: c.customer_id, c.customer_name
   │          - Rename with AS: c.tier AS plan_tier
   │          - Compute expressions: qty * unit_price AS line_total
   │
[Output: Virtual Result Set (same 5 rows, projected columns only)]
```

When you write `expr AS alias`, the `AS` keyword is optional in ANSI SQL—meaning `SELECT customer_id customer_name` is syntactically valid SQL! That quirk is a famous trap: if you forget a comma between two column names, SQL silently treats the second column name as an alias for the first column instead of raising a syntax error.

| Syntax Form | Behavior | Notes & Edge Cases |
|---|---|---|
| `SELECT col1, col2` | Projects only named columns | Enables column pruning on columnar storage |
| `SELECT *` | Projects all columns in DDL order | Vulnerable to upstream column additions/reordering |
| `expr AS clean_name` | Renames output column explicitly | Use `snake_case`; quote only if spaces/keywords exist |
| `expr clean_name` | Implicit alias without `AS` | Dangerous—masks missing-comma typos |
| `FROM table AS t` / `FROM table t` | Assigns a table alias (`t`) | Note: some dialects (Oracle) forbid `AS` on table aliases; space-separated `FROM table t` is universally portable |

## Identifier Quoting, Case Sensitivity, and Column Pruning

Unquoted SQL identifiers (`customer_id`, `Customer_ID`) are **case-insensitive** in nearly all SQL engines: Postgres folds unquoted names to lowercase (`customer_id`), Snowflake folds them to uppercase (`CUSTOMER_ID`), and DuckDB preserves display case while matching case-insensitively. Wrapping an identifier in double quotes (`"First Name"`) forces exact case-sensitive matching and requires double quotes every single time anyone queries that column downstream.

On columnar engines, explicit projection also unlocks **column pruning**. If an `orders` table has 120 columns totaling 500 GB on disk, `SELECT order_id, amount FROM orders` reads only the 2 compressed column chunks for `order_id` and `amount` (perhaps 8 GB), skipping the remaining 118 columns entirely.

## Constant Literals and Table-Free `SELECT`

In ANSI SQL (Postgres, DuckDB, BigQuery, Snowflake, MySQL), `SELECT` can evaluate constant literals (`'orders_pipeline'`), arithmetic (`42 * 2`), or metadata calls without a `FROM` clause, returning a single-row result set. Older engines like Oracle traditionally required a dummy one-row table (`FROM DUAL`), though modern versions also relax this. Table-free `SELECT` is indispensable for quick arithmetic checks, testing date formatting functions, and generating single-row audit markers.

## Worked Examples

Consider our `customers` table (`5` rows) and `order_items` table (`6` rows) in `orders_basic`:

| customer_id | customer_name | tier | signup_date | referrer_id |
|---|---|---|---|---|
| 1 | Alice | enterprise | 2024-01-05 | NULL |
| 2 | Bob | pro | 2024-01-12 | 1 |
| 3 | Carol | free | 2024-02-01 | 1 |
| 4 | Dave | pro | 2024-02-14 | 2 |
| 5 | Eve | free | 2024-03-03 | NULL |

**Example 1: Basic column projection and aliasing**

```sql runnable="sql" dataset="orders_basic"
SELECT
  c.customer_id,
  c.customer_name AS name,
  c.tier AS plan_tier
FROM customers c;
```

Expected output:

| customer_id | name | plan_tier |
|---|---|---|
| 1 | Alice | enterprise |
| 2 | Bob | pro |
| 3 | Carol | free |
| 4 | Dave | pro |
| 5 | Eve | free |

**Step-by-step trace:**
1. `FROM customers c` binds the `customers` table (`5` rows, `5` columns) to the alias `c`.
2. For row 1 (`1, 'Alice', 'enterprise', 2024-01-05, NULL`), `SELECT` reads `c.customer_id` (`1`), reads `c.customer_name` (`'Alice'`) and labels it `name`, and reads `c.tier` (`'enterprise'`) and labels it `plan_tier`. Columns `signup_date` and `referrer_id` are never projected.
3. The engine repeats this projection across rows 2 through 5 without dropping or reordering rows, emitting `5` rows and `3` columns.

**Example 2: Practical pipeline case — computed columns from `order_items`**

In `order_items`, each row stores `qty` and `unit_price`, not the extended line total:

| item_id | order_id | sku | qty | unit_price |
|---|---|---|---|---|
| 1 | 101 | SKU-A | 2 | 100.0 |
| 2 | 101 | SKU-B | 1 | 50.0 |
| 3 | 102 | SKU-A | 4 | 100.0 |
| 4 | 103 | SKU-C | 3 | 50.0 |
| 5 | 105 | SKU-B | 1 | 80.0 |
| 6 | 106 | SKU-A | 5 | 100.0 |

Compute `line_total` directly inside `SELECT`:

```sql runnable="sql" dataset="orders_basic"
SELECT
  item_id,
  order_id,
  sku,
  qty,
  unit_price,
  qty * unit_price AS line_total
FROM order_items;
```

Expected output:

| item_id | order_id | sku | qty | unit_price | line_total |
|---|---|---|---|---|---|
| 1 | 101 | SKU-A | 2 | 100.0 | 200.0 |
| 2 | 101 | SKU-B | 1 | 50.0 | 50.0 |
| 3 | 102 | SKU-A | 4 | 100.0 | 400.0 |
| 4 | 103 | SKU-C | 3 | 50.0 | 150.0 |
| 5 | 105 | SKU-B | 1 | 80.0 | 80.0 |
| 6 | 106 | SKU-A | 5 | 100.0 | 500.0 |

**Step-by-step trace:**
1. `FROM order_items` loads all `6` line-item rows.
2. On row 1 (`item_id = 1`), SQL evaluates `qty * unit_price` as `2 * 100.0 = 200.0` (an `INT` multiplied by a `DOUBLE` promotes cleanly to `DOUBLE`) and assigns the header `line_total`.
3. On row 3 (`item_id = 3`), it computes `4 * 100.0 = 400.0`. Every input row produces exactly one output row because `SELECT` expressions operate strictly row-by-row. Note that `line_total` exists only in the final output projection—you cannot reference `line_total` in another expression at the same `SELECT` level in standard ANSI SQL (for example, `line_total * 1.1` would fail in Postgres or Snowflake unless computed from `qty * unit_price * 1.1`).

**Example 3: Edge case — constant literals and `SELECT` without `FROM`**

Tag output with a static pipeline source label or verify an expression without reading any table:

```sql runnable="sql"
SELECT
  'orders_pipeline' AS source_system,
  42 * 2 AS check_value;
```

Expected output:

| source_system | check_value |
|---|---|
| orders_pipeline | 84 |

**Step-by-step trace:**
1. With no `FROM` clause, the engine synthesizes a single virtual empty row.
2. It evaluates the string literal `'orders_pipeline'` and the integer product `42 * 2` (`84`), producing a 1-row, 2-column result. This is a zero-I/O way to test expressions or emit metadata rows.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Using `SELECT *` inside scheduled ETL jobs, views, or `INSERT INTO target SELECT * FROM source` statements. When an upstream team adds a column like `marketing_opt_in`, your downstream schema breaks or inserts values into the wrong columns.
- ✅ **Right:** List every required column explicitly (`SELECT c.customer_id, c.customer_name, c.tier`). Explicit column lists stabilize schemas, document data contracts, and allow columnar warehouses to skip reading unused columns from storage.

- ❌ **Wrong:** Dropping the comma between two projected columns: `SELECT customer_id customer_name FROM customers`. SQL parses `customer_name` as an **implicit alias** for `customer_id`, returning a single column full of numbers (`1, 2, 3...`) silently mislabeled as `customer_name`.
- ✅ **Right:** Always write `AS` before every column alias (`SELECT customer_id, customer_name AS name`). When `AS` is your team standard, a missing comma immediately triggers a clear syntax error in code review or CI rather than corrupting data silently.

- ❌ **Wrong:** Creating aliases with spaces, uppercase letters, or reserved words via double quotes (`SELECT amount AS "Total Amount"`), forcing every downstream consumer to type exact double-quoted identifiers forever.
- ✅ **Right:** Standardize on lowercase `snake_case` unquoted aliases (`SELECT amount AS total_amount`). They work cleanly across Postgres, DuckDB, Snowflake, BigQuery, and Spark without quoting friction.

## When to Use & Comparisons

| Projection Style | When to Use | Storage / Schema Impact |
|---|---|---|
| `SELECT *` | Quick ad-hoc exploration (`LIMIT 10`) on unfamiliar tables | Scans all columns; breaks on upstream DDL changes |
| `SELECT * EXCLUDE (pii_col)` | Dialect-specific exploration (DuckDB, Snowflake, BigQuery) | Still not ANSI-portable; avoid in core cross-engine models |
| Explicit `SELECT col1, col2` | All production views, dbt/SQL models, and API queries | Full column pruning + strict schema stability |
| `SELECT expr AS alias` | Standardizing column names and computing derived metrics | Clear contract; remember aliases cannot be reused in sibling `SELECT` expressions in strict ANSI SQL |
| `SELECT literal` (no `FROM`) | Sanity-checking formulas or generating 1-row metadata | Zero table I/O; executes in microseconds |

**Rules of thumb:**
- Use `SELECT *` only during interactive discovery—and always pair it with `LIMIT`.
- In production SQL, specify explicit columns, qualify multi-table columns with short aliases (`c.customer_id`), and require `AS` for every column alias.
- Always double-check whether a derived expression like `qty * unit_price` uses exact `DECIMAL` or `DOUBLE` types when downstream consumers sum financial amounts.

## Key Takeaways

- Relational tables store records as unordered **rows** and typed attributes as **columns** inside a named **schema**.
- Every table has a **grain** (what one row represents); verify the grain before writing expressions.
- `FROM` identifies the source table first; `SELECT` projects columns and computes row-by-row expressions.
- Never use `SELECT *` in production pipelines—explicit column lists protect against schema drift and unlock columnar pruning.
- Always write `AS` for column aliases so a missing comma never silently renames a column instead of failing fast.
- Use lowercase `snake_case` aliases and single-quoted `'string literals'` (double quotes are for identifiers, not text values).
