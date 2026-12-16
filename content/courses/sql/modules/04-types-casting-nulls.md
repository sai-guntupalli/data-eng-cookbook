---
id: sql-04-types-casting-nulls
moduleId: mod-2
order: 1
title: Data Types, Casting & NULL Semantics (IS NULL, Three-Valued Logic)
estimatedMinutes: 16
tags: [Data Types, CAST, NULL, Three-Valued Logic, IS NULL]
linkedChallengeIds: [sql-ch-18, sql-ch-33]
---

## Strict Column Typing, Integer Division, and Unknown NULLs

Every column in a relational table carries a strict **data type**—such as `INT`, `BIGINT`, `DOUBLE`, `DECIMAL`, `VARCHAR`, `BOOLEAN`, `DATE`, or `TIMESTAMP`. That type determines how values are encoded in storage, how much memory they consume, how they sort (`'10' < '2'` alphabetically as `VARCHAR`, whereas `2 < 10` numerically as `INT`), and which math or date operations are legal. Equally fundamental is **`NULL`**, SQL's marker for a **missing or unknown** value. `NULL` is emphatically *not* zero (`0`), `false`, or an empty string (`''`)—it means *"we do not know what value belongs here."*

Two of the costliest silent bugs in production data engineering stem directly from types and `NULL`s. First, **integer division** silently truncates `5 / 2` to `2` in PostgreSQL, SQL Server, and SQLite, turning conversion rates like `45 / 100` into `0` on executive KPI dashboards. Second, **three-valued logic** causes filters like `WHERE status <> 'cancelled'` to silently drop every row where `status` is `NULL`, erasing valid uncategorized records from downstream reports without raising a single error.

## Core SQL Data Types and Storage Precision

Choosing the right type balances storage size, range, and numerical exactness:

| Category | Common Types | Range / Precision | Pipeline Guidance |
|---|---|---|---|
| **Integers** | `INT` (`INT4`), `BIGINT` (`INT8`) | `INT`: ±2.1B; `BIGINT`: ±9.2e18 | Always use `BIGINT` for event/clickstream IDs—`INT` overflows at 2.14 billion! |
| **Exact Decimals** | `DECIMAL(p, s)` / `NUMERIC(p, s)` | `p` total digits, `s` fractional digits | Mandatory for **money, invoices, ledger balances** (avoids binary rounding drift) |
| **Floating Point** | `FLOAT` (`REAL`), `DOUBLE` | IEEE-754 binary approximate | Good for ML features, lat/long, ratios; `0.1 + 0.2 != 0.3` in binary float! |
| **Text** | `VARCHAR(n)` / `TEXT` | Variable-length UTF-8 strings | Don't store dates or numbers as `VARCHAR` in core tables—breaks range queries & sorting |
| **Temporal** | `DATE`, `TIMESTAMP`, `TIMESTAMPTZ`, `INTERVAL` | Date vs instant vs duration | Prefer `TIMESTAMPTZ` (UTC-aware) for event logs across regions |
| **Logical** | `BOOLEAN` | `TRUE`, `FALSE`, or `NULL` | Three-valued! Always handle `NULL` explicitly |

## Explicit Casting: `CAST` vs. `TRY_CAST` vs. `::`

When reading raw JSON, CSVs, or staging tables where every field arrives as `VARCHAR`, you must convert strings into strongly typed columns:

- **`CAST(expr AS TYPE)`**: ANSI standard conversion (`CAST('2025-01-15' AS DATE)`). Works across virtually all SQL engines.
- **`expr::TYPE`**: Concise shorthand supported by DuckDB, PostgreSQL, and Snowflake (`'2025-01-15'::DATE`).
- **`TRY_CAST(expr AS TYPE)`**: Safe conversion supported by DuckDB, Snowflake, BigQuery (`SAFE_CAST`), and Spark. If `'abc'` cannot parse as an `INT`, `CAST` aborts the entire query; `TRY_CAST` returns `NULL` for that bad cell so the pipeline survives and you can quarantine malformed rows (`WHERE TRY_CAST(raw_amt AS DECIMAL(10,2)) IS NULL`).

Also watch out for **implicit type coercion**: comparing a `VARCHAR` column (`user_id = '123'`) against an integer (`user_id = 123`) may force the engine to cast every row's column to `INT` at runtime, disabling indexes or crashing on a single non-numeric string `'N/A'`. Always match literal types to column types!

## Three-Valued Logic (`TRUE` / `FALSE` / `UNKNOWN`)

In standard boolean logic, every condition is either `TRUE` or `FALSE`. Because SQL supports `NULL` (*"unknown"*), comparing anything to `NULL` with `=`, `<>`, `<`, or `>` produces a third truth value: **`UNKNOWN`**.

```diagram title="Three-Valued Logic (TRUE / FALSE / UNKNOWN)"
Expression           Evaluates To   Kept by WHERE?
──────────────────   ────────────   ──────────────
1 = 1                TRUE           YES (kept)
1 = 2                FALSE          NO  (dropped)
NULL = 1             UNKNOWN        NO  (dropped!)
NULL <> 1            UNKNOWN        NO  (dropped!)
NULL = NULL          UNKNOWN        NO  (dropped!)
NOT (NULL = 1)       UNKNOWN        NO  (dropped!)
NULL IS NULL         TRUE           YES (kept!)
NULL IS NOT NULL     FALSE          NO  (dropped)
```

Notice the propagation table for `AND` / `OR` / `NOT` with `UNKNOWN`:
- `TRUE AND UNKNOWN` → `UNKNOWN` (cannot be sure without knowing the unknown operand)
- `FALSE AND UNKNOWN` → `FALSE` (`FALSE` short-circuits `AND`!)
- `TRUE OR UNKNOWN` → `TRUE` (`TRUE` short-circuits `OR`!)
- `FALSE OR UNKNOWN` → `UNKNOWN`
- `NOT UNKNOWN` → `UNKNOWN`

Because `WHERE` keeps **only `TRUE`** rows, both `FALSE` and `UNKNOWN` rows are discarded. That is why `WHERE referrer_id <> 1` drops rows where `referrer_id IS NULL`.

## Engine Differences in Integer Division and Empty Strings

Two famous dialect differences trip up engineers migrating queries:
1. **Integer division:** In PostgreSQL, SQL Server, and SQLite, `5 / 2` returns `2` (integer truncation). In DuckDB and Snowflake, `5 / 2` returns `2.5` (floating-point/decimal promotion), while `5 // 2` in DuckDB does integer floor division. To write **portable** SQL that never truncates anywhere, always cast or multiply by `1.0` (`CAST(5 AS DOUBLE) / 2` or `5 * 1.0 / 2`).
2. **Empty string `''` vs. `NULL`:** In ANSI SQL, DuckDB, PostgreSQL, Snowflake, and BigQuery, `''` (empty string) and `NULL` are distinct (`'' IS NULL` is `FALSE`). In **Oracle**, `''` is treated identically to `NULL`. Know your engine if migrating from Oracle.

## Worked Examples

Using `customers` (`orders_basic`):

| customer_id | customer_name | tier | signup_date | referrer_id |
|---|---|---|---|---|
| 1 | Alice | enterprise | 2024-01-05 | NULL |
| 2 | Bob | pro | 2024-01-12 | 1 |
| 3 | Carol | free | 2024-02-01 | 1 |
| 4 | Dave | pro | 2024-02-14 | 2 |
| 5 | Eve | free | 2024-03-03 | NULL |

**Example 1: Basic — testing `NULL` with `IS NULL` and `IS NOT NULL`**

Find customers who signed up organically with no referrer (`referrer_id` is missing):

```sql runnable="sql" dataset="orders_basic"
SELECT customer_id, customer_name, referrer_id
FROM customers
WHERE referrer_id IS NULL
ORDER BY customer_id;
```

Expected output:

| customer_id | customer_name | referrer_id |
|---|---|---|
| 1 | Alice | NULL |
| 5 | Eve | NULL |

**Step-by-step trace:**
1. Row `1` (`Alice`, `referrer_id = NULL`): `NULL IS NULL` evaluates to `TRUE` → **kept**.
2. Rows `2` (`Bob`, `1`), `3` (`Carol`, `1`), `4` (`Dave`, `2`): `1 IS NULL` and `2 IS NULL` evaluate to `FALSE` → **dropped**.
3. Row `5` (`Eve`, `referrer_id = NULL`): `NULL IS NULL` evaluates to `TRUE` → **kept**.
4. Had we written `WHERE referrer_id = NULL`, every row—including Alice and Eve—would evaluate to `UNKNOWN` and the query would return `0` rows!

**Example 2: Practical pipeline case — portable division with `CAST` and safe parsing with `TRY_CAST`**

Test portable float vs. exact decimal division alongside `TRY_CAST` on clean and dirty strings:

```sql runnable="sql"
SELECT
  5 / 2 AS int_div_truncates_in_some_engines,
  CAST(5 AS DOUBLE) / 2 AS exact_float_div,
  ROUND(CAST(5 AS DECIMAL(10, 2)) / 2, 2) AS exact_decimal_div,
  TRY_CAST('123' AS INT) AS valid_int,
  TRY_CAST('abc' AS INT) AS invalid_becomes_null;
```

Expected output:

| int_div_truncates_in_some_engines | exact_float_div | exact_decimal_div | valid_int | invalid_becomes_null |
|---|---|---|---|---|
| 2.5 | 2.5 | 2.50 | 123 | NULL |

**Step-by-step trace:**
1. Notice `5 / 2` evaluates to `2.5` here (DuckDB promotes `/` to `DOUBLE`), **but** on PostgreSQL or SQL Server the exact same expression silently returns `2`!
2. `CAST(5 AS DOUBLE) / 2` and `ROUND(CAST(5 AS DECIMAL(10, 2)) / 2, 2)` explicitly force floating-point (`2.5`) and exact fixed-point decimal (`2.50`) division across *every* SQL engine.
3. `TRY_CAST('123' AS INT)` parses `'123'` cleanly into integer `123`, while `TRY_CAST('abc' AS INT)` traps the parse failure and emits `NULL` instead of aborting the batch.

**Example 3: Edge case — `NOT (UNKNOWN)` stays `UNKNOWN`**

Look closely at what happens when you ask `WHERE referrer_id <> 1` on `customers`:

```sql runnable="sql" dataset="orders_basic"
SELECT customer_id, customer_name, referrer_id
FROM customers
WHERE referrer_id <> 1
ORDER BY customer_id;
```

Expected output:

| customer_id | customer_name | referrer_id |
|---|---|---|
| 4 | Dave | 2 |

**Step-by-step trace:**
1. Alice (`1`, `referrer_id = NULL`): `NULL <> 1` returns `UNKNOWN` → **dropped by `WHERE`**!
2. Bob (`2`, `referrer_id = 1`): `1 <> 1` returns `FALSE` → **dropped**.
3. Carol (`3`, `referrer_id = 1`): `1 <> 1` returns `FALSE` → **dropped**.
4. Dave (`4`, `referrer_id = 2`): `2 <> 1` returns `TRUE` → **kept**.
5. Eve (`5`, `referrer_id = NULL`): `NULL <> 1` returns `UNKNOWN` → **dropped**!
6. Because `NOT (NULL = 1)` is still `UNKNOWN`, both unreferred customers (Alice and Eve) vanish silently. To include rows where `referrer_id` is missing or not `1`, write `WHERE referrer_id <> 1 OR referrer_id IS NULL` (or `IS DISTINCT FROM 1`, covered in Lesson 2.3).

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Testing missing values with `WHERE col = NULL` or `WHERE col <> NULL`. Both always evaluate to `UNKNOWN` for every row and return empty results!
- ✅ **Right:** Always use `IS NULL` and `IS NOT NULL` (or `IS DISTINCT FROM` / `IS NOT DISTINCT FROM`) when checking for missing values.

- ❌ **Wrong:** Computing rates and percentages as `100 * completed_orders / total_orders` using two integer columns. In PostgreSQL, SQL Server, and Spark/Hive integer contexts, `4 / 5` truncates to `0` before multiplying, reporting `0%`!
- ✅ **Right:** Force floating-point or decimal arithmetic first: `100.0 * CAST(completed_orders AS DOUBLE) / total_orders`.

- ❌ **Wrong:** Using `DOUBLE` / `FLOAT` for financial revenue, invoice totals, or account balances (`SUM(price)`). Binary floating-point representation cannot express `0.10` or `0.20` exactly, leading to penny discrepancies (`29.999999999999996`) on financial audits.
- ✅ **Right:** Store and aggregate monetary values as `DECIMAL(18, 2)` (or integer minor units like `amount_cents BIGINT`), reserving `DOUBLE` for scientific measurements and approximate analytics.

- ❌ **Wrong:** Running `CAST(raw_text AS INT)` on unvalidated raw CSV/JSON landing columns—a single `'N/A'` or `'-'` record kills the entire nightly pipeline.
- ✅ **Right:** Parse raw staging columns with `TRY_CAST(raw_text AS INT)` and route rows where `raw_text IS NOT NULL AND TRY_CAST(raw_text AS INT) IS NULL` to a dead-letter / data-quality table.

## When to Use & Comparisons

| Operation / Type | Behavior on Bad Input or `NULL` | Production Rule of Thumb |
|---|---|---|
| `CAST(x AS INT)` | Throws runtime error on `'abc'` | Use in curated layers where upstream schema contracts enforce validity |
| `TRY_CAST(x AS INT)` | Returns `NULL` on `'abc'` | Default in bronze/staging ingestion models |
| `DECIMAL(18, 2)` | Exact base-10 arithmetic | Use for currency, tax, billing, and accounting metrics |
| `DOUBLE` | Fast 64-bit IEEE-754 float | Use for ratios, percentages, coordinates, and ML scores |
| `col = NULL` | Always `UNKNOWN` | Never valid in `WHERE` filters |
| `col IS NULL` | `TRUE` if missing, `FALSE` otherwise | Standard ANSI `NULL` predicate |

## Key Takeaways

- `NULL` means **missing or unknown**, never `0`, `false`, or `''`.
- SQL uses **three-valued logic** (`TRUE`, `FALSE`, `UNKNOWN`); `WHERE` keeps only `TRUE` and drops both `FALSE` and `UNKNOWN`.
- Any comparison (`=`, `<>`, `<`, `>`) against `NULL` yields `UNKNOWN`—always test missing values with `IS NULL` / `IS NOT NULL`.
- Guard every division with `CAST(... AS DOUBLE)` or `1.0 *` so integer truncation never zeroes out ratios across SQL dialects.
- Use `DECIMAL` for financial totals, `BIGINT` for high-volume IDs, and `TRY_CAST` when parsing untrusted raw text.
