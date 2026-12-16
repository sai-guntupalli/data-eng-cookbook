---
id: sql-02-filtering-rows-where
moduleId: mod-1
order: 2
title: Filtering Rows (WHERE, IN, BETWEEN, LIKE, Logical Operators)
estimatedMinutes: 15
tags: [WHERE, IN, BETWEEN, LIKE, Logical Operators]
linkedChallengeIds: [sql-ch-31, sql-ch-32]
---

## Row-Level Gatekeeping with WHERE: Accuracy and Partition Pruning

Production data warehouse tables routinely hold hundreds of millions or billions of rows, yet almost every analytical query needs only a targeted slice: completed orders, transactions inside a single fiscal quarter, or active enterprise accounts. The `WHERE` clause acts as SQL's row-level gatekeeper. It inspects each row produced by `FROM` and keeps only the rows that satisfy your logical predicates, discarding everything else before sorting, grouping, or downstream calculations begin.

Filtering early and accurately is both a **correctness** requirement and a **cost** lever. On the correctness side, mixing `AND` and `OR` without parentheses or misusing `BETWEEN` on timestamps silently leaks cancelled orders into revenue dashboards or drops the last day of a monthly report. In a real incident at an e-commerce team, a missing pair of parentheses around two `OR` status checks caused every `'refunded'` order from prior years to bypass a date filter, inflating gross merchandise value by 18% until finance caught the mismatch. On the cost side, clean `WHERE` predicates allow columnar storage engines (Parquet, Snowflake micro-partitions, BigQuery partitions) to skip scanning 95%+ of irrelevant data blocks.

## How `WHERE` Evaluates Rows (Predicate Filtering & Partition Pruning)

Conceptually, `WHERE` runs immediately after `FROM` and **before** `SELECT` projections are finalized. That execution order explains a crucial SQL rule: **you cannot reference a column alias created in `SELECT` inside `WHERE`** (in standard ANSI SQL, `WHERE line_total > 100` fails if `line_total` was defined in `SELECT`—you must repeat `qty * unit_price > 100`).

For every row, the `WHERE` predicate evaluates to one of three truth values: `TRUE`, `FALSE`, or `UNKNOWN` (when `NULL` is involved). `WHERE` keeps **strictly `TRUE` rows** and drops both `FALSE` and `UNKNOWN`.

| Operator | What It Checks | Example | Boundary & Edge Behavior |
|---|---|---|---|
| `=`, `<>` (`!=`), `<`, `<=`, `>`, `>=` | Standard value comparisons | `amount >= 150.0` | Comparing against `NULL` yields `UNKNOWN` (row dropped) |
| `IN (a, b, c)` | Matches any item in an explicit list | `status IN ('completed', 'pending')` | Equivalent to `(status = 'completed' OR status = 'pending')`; empty list fails in most SQL dialects |
| `BETWEEN a AND b` | **Inclusive** closed range `[a, b]` | `order_date BETWEEN DATE '2024-02-01' AND DATE '2024-03-31'` | Requires `a <= b`; `BETWEEN 300 AND 100` always returns `FALSE`! |
| `LIKE` / `ILIKE` | Wildcard match (`%` = 0+ chars, `_` = 1 char) | `sku LIKE 'SKU-%'` | `LIKE` is case-sensitive in Postgres/DuckDB; `ILIKE` is case-insensitive |
| `AND`, `OR`, `NOT` | Boolean combinators | `(a OR b) AND c` | Precedence order is **`NOT` > `AND` > `OR`** |

## Operator Precedence: Why `OR` Without Parentheses Breaks Filters

Every SQL engine evaluates `NOT` first, then `AND`, and finally `OR`—just like multiplication (`*`) binds tighter than addition (`+`) in arithmetic. If you write:

`WHERE order_date >= DATE '2024-02-01' AND status = 'completed' OR status = 'pending'`

the engine parses it as:

`WHERE (order_date >= DATE '2024-02-01' AND status = 'completed') OR (status = 'pending')`

That means any `'pending'` order from 2022 or 2023 passes the `WHERE` filter completely!

```diagram title="Operator Precedence: Always Parenthesize OR with AND"
Without parens:  A AND B OR C    ──▶  parsed as  (A AND B) OR C
                                       (C bypasses A completely!)

With parens:     A AND (B OR C)  ──▶  explicitly checks B or C first,
                                       then requires A for BOTH branches
```

## `BETWEEN` Traps on Timestamps and String Sorting

`col BETWEEN a AND b` is syntactic sugar for `col >= a AND col <= b`. For `DATE` columns (which store only year-month-day), `DATE '2024-01-01' AND DATE '2024-01-31'` works cleanly. However, for `TIMESTAMP` columns (which store hours, minutes, seconds, and microseconds), writing `ts BETWEEN '2024-01-01' AND '2024-01-31'` promotes `'2024-01-31'` to `'2024-01-31 00:00:00'`. Every event from `00:00:01` through `23:59:59` on January 31 is silently dropped!

The universal production fix is **half-open interval bounds**:
`ts >= TIMESTAMP '2024-01-01 00:00:00' AND ts < TIMESTAMP '2024-02-01 00:00:00'`.
Half-open intervals (`>= start AND < next_boundary`) capture every microsecond of January 31 without worrying about leap seconds or `.999999` precision differences.

## Pattern Matching with `LIKE`, `ILIKE`, and Escape Characters

In `LIKE`, two characters act as wildcards:
- `%` matches zero, one, or many characters (`'A%'` matches `'A'`, `'Alice'`, `'Acme Corp'`).
- `_` matches **exactly one** arbitrary character (`'SKU-_ '` matches `'SKU-A'` and `'SKU_A'`, not `'SKU-AB'`).

Because `_` is a wildcard, searching for a literal underscore—such as table names starting with `raw_`—with `LIKE 'raw_%'` will also match `'raw1'` and `'raw-'`. Use an explicit `ESCAPE` character (`LIKE 'raw\_%' ESCAPE '\'`) whenever your pattern contains a literal `_` or `%`. Also note that **leading wildcards** (`LIKE '%acme'`) prevent standard B-Tree indexes from seeking, forcing a full scan, whereas prefix patterns (`LIKE 'acme%'`) can use index range scans.

## Worked Examples

Using `orders` from `orders_basic` (`7` rows):

| order_id | customer_id | order_date | status | amount |
|---|---|---|---|---|
| 101 | 1 | 2024-01-10 | completed | 250.0 |
| 102 | 1 | 2024-02-15 | completed | 400.0 |
| 103 | 2 | 2024-02-18 | completed | 150.0 |
| 104 | 2 | 2024-03-01 | cancelled | 300.0 |
| 105 | 3 | 2024-03-05 | completed | 80.0 |
| 106 | 1 | 2024-03-10 | completed | 500.0 |
| 107 | 4 | 2024-03-12 | pending | 120.0 |

**Example 1: Basic filtering with `IN` and numeric comparison**

```sql runnable="sql" dataset="orders_basic"
SELECT order_id, customer_id, status, amount
FROM orders
WHERE status IN ('completed', 'pending')
  AND amount >= 150.0;
```

Expected output:

| order_id | customer_id | status | amount |
|---|---|---|---|
| 101 | 1 | completed | 250.0 |
| 102 | 1 | completed | 400.0 |
| 103 | 2 | completed | 150.0 |
| 106 | 1 | completed | 500.0 |

**Step-by-step trace:**
1. Row `101` (`completed`, `250.0`): `status IN (...)` is `TRUE` AND `250.0 >= 150.0` is `TRUE` → **kept**.
2. Row `103` (`completed`, `150.0`): `150.0 >= 150.0` is `TRUE` (`>=` is inclusive) → **kept**.
3. Row `104` (`cancelled`, `300.0`): `status IN (...)` is `FALSE` → **dropped** immediately despite `300.0 >= 150.0`.
4. Row `105` (`completed`, `80.0`) and row `107` (`pending`, `120.0`): both pass `IN`, but fail `amount >= 150.0` → **dropped**.
5. Rows `102` and `106` pass both predicates → **kept**. Total output: `4` rows.

**Example 2: Practical pipeline case — date range + parenthesized `OR`**

Find orders in February–March 2024 that are *either* `'completed'` over `$300` *or* `'pending'`:

```sql runnable="sql" dataset="orders_basic"
SELECT order_id, order_date, status, amount
FROM orders
WHERE order_date BETWEEN DATE '2024-02-01' AND DATE '2024-03-31'
  AND ((status = 'completed' AND amount > 300.0) OR status = 'pending');
```

Expected output:

| order_id | order_date | status | amount |
|---|---|---|---|
| 102 | 2024-02-15 | completed | 400.0 |
| 106 | 2024-03-10 | completed | 500.0 |
| 107 | 2024-03-12 | pending | 120.0 |

**Step-by-step trace:**
1. The `BETWEEN` predicate checks `order_date >= '2024-02-01' AND order_date <= '2024-03-31'`. Row `101` (`2024-01-10`) fails and is dropped before evaluating the second condition.
2. Rows `102..107` enter the parenthesized `OR` block `((status = 'completed' AND amount > 300.0) OR status = 'pending')`:
   - Row `102` (`400.0`, `completed`): left branch is `TRUE` → **kept**.
   - Row `103` (`150.0`, `completed`): `150.0 > 300.0` is `FALSE` and `status = 'pending'` is `FALSE` → **dropped**.
   - Row `104` (`cancelled`): both branches `FALSE` → **dropped**.
   - Row `105` (`80.0`, `completed`): both branches `FALSE` → **dropped**.
   - Row `106` (`500.0`, `completed`): left branch `TRUE` → **kept**.
   - Row `107` (`120.0`, `pending`): right branch `status = 'pending'` is `TRUE` regardless of amount → **kept**.

**Example 3: Edge case — pattern matching with `LIKE` and escaping wildcards**

Remember that `%` matches zero or more characters and `_` matches a single character. Inspect unique SKUs starting with `'SKU-'` from `order_items`:

*(Uses preloaded table `order_items` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="orders_basic"
SELECT DISTINCT sku
FROM order_items
WHERE sku LIKE 'SKU-%';
```

Expected output:

| sku |
|---|
| SKU-A |
| SKU-B |
| SKU-C |

**Step-by-step trace:**
1. `order_items` has 6 rows with SKUs `'SKU-A'`, `'SKU-B'`, `'SKU-A'`, `'SKU-C'`, `'SKU-B'`, `'SKU-A'`.
2. `'SKU-%'` checks that the first four characters are literally `'S'`, `'K'`, `'U'`, `'-'`, followed by any 0+ characters (`%`). All 6 rows pass `WHERE`.
3. `DISTINCT` collapses the 6 passing values into the 3 unique strings `'SKU-A'`, `'SKU-B'`, and `'SKU-C'`. Had you written `LIKE 'SKU_%'`, the underscore would act as a single-character wildcard and also match `'SKU/A'` or `'SKUXA'` if dirty data existed.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Mixing `AND` and `OR` without parentheses (`WHERE date >= '2024-02-01' AND status = 'completed' OR status = 'pending'`). Because `AND` binds tighter than `OR`, all `'pending'` rows from every year pass the filter!
- ✅ **Right:** Always wrap `OR` branches in explicit parentheses (`WHERE date >= DATE '2024-02-01' AND (status = 'completed' OR status = 'pending')`), even when you think precedence is obvious—it makes intent unambiguous for reviewers too.

- ❌ **Wrong:** Using `BETWEEN '2024-01-01' AND '2024-01-31'` on a `TIMESTAMP` column. `'2024-01-31'` defaults to midnight (`00:00:00`), silently losing every record from `00:00:01` to `23:59:59` on the 31st.
- ✅ **Right:** Use half-open bounds (`ts >= TIMESTAMP '2024-01-01 00:00:00' AND ts < TIMESTAMP '2024-02-01 00:00:00'`). That captures the entire last day cleanly regardless of sub-second precision.

- ❌ **Wrong:** Writing `WHERE col LIKE 'raw_%'` expecting it to match only strings starting with a literal `raw_`, or wrapping a date column in a function like `WHERE YEAR(order_date) = 2024`. The function prevents partition pruning and index seeks (non-sargable predicate).
- ✅ **Right:** Escape literal underscores (`WHERE col LIKE 'raw\_%' ESCAPE '\'`), and keep columns unwrapped on the left side of date comparisons (`WHERE order_date >= DATE '2024-01-01' AND order_date < DATE '2025-01-01'`).

- ❌ **Wrong:** Filtering with `WHERE status NOT IN ('cancelled', NULL)`. In SQL, `NOT IN` expands to `status <> 'cancelled' AND status <> NULL`, which evaluates to `UNKNOWN` for *every* row and returns zero rows!
- ✅ **Right:** Never include `NULL` inside an `IN` or `NOT IN` list; test missing values separately with `IS NOT NULL`.

## When to Use & Comparisons

| Filter Pattern | Best For | Performance & Correctness Notes |
|---|---|---|
| `col IN ('a', 'b', 'c')` | Short, known allow-lists | Clean and readable; avoid `NOT IN` if `NULL`s can appear |
| `col >= start AND col < end` | `DATE` and `TIMESTAMP` ranges | Always sargable; safe across midnight boundaries and microseconds |
| `col BETWEEN a AND b` | Closed numeric or `DATE` ranges (`amount BETWEEN 100 AND 500`) | Ensure `a <= b`; avoid on `TIMESTAMP` columns |
| `col LIKE 'prefix%'` | Prefix text searches | Can use B-Tree indexes and zone maps; `'%' || term` cannot |
| `col ILIKE '%term%'` | Ad-hoc case-insensitive search | Dialect-specific (Postgres/DuckDB/Snowflake); forces scan on large tables |

**Rules of thumb:**
- Keep `WHERE` predicates **sargable** (Search ARGument-able): compare raw columns (`order_date >= ...`) instead of wrapping columns in functions (`CAST(order_date AS VARCHAR) LIKE '2024%'`).
- On partitioned warehouse tables (partitioned by `event_date` or `order_date`), always include a `WHERE` filter on the partition column—even in exploratory queries—so you don't scan terabytes accidentally.

## Key Takeaways

- `WHERE` runs after `FROM` and before `SELECT` / sorting, keeping strictly `TRUE` rows and dropping `FALSE` and `UNKNOWN`.
- Operator precedence is **`NOT` > `AND` > `OR`**—always wrap `OR` branches in parentheses when combined with `AND`.
- `BETWEEN a AND b` is inclusive (`[a, b]`); prefer half-open bounds (`>= start AND < next_day`) for `TIMESTAMP` ranges.
- In `LIKE`, `%` matches 0+ characters and `_` matches 1 character; escape literal `_` or `%` with `ESCAPE '\'`.
- Write sargable `WHERE` predicates (unwrapped columns on the left) to unlock partition pruning and B-Tree index seeks.
