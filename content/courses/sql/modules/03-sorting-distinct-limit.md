---
id: sql-03-sorting-distinct-limit
moduleId: mod-1
order: 3
title: Sorting, Deduplication & Pagination (ORDER BY, DISTINCT, LIMIT/OFFSET)
estimatedMinutes: 15
tags: [ORDER BY, DISTINCT, LIMIT, OFFSET, NULLS LAST]
linkedChallengeIds: [sql-ch-31]
---

## Deterministic Ordering, Deduplication, and Pagination over Unordered Sets

In the relational model, a table is a **multiset (bag) of unordered rows**. Unless you explicitly specify an `ORDER BY` clause, the database makes zero guarantees about which row comes back first—parallel worker threads, buffer-pool caching, or background table compaction can return rows in a completely different order between two consecutive runs of the exact same query.

To turn raw query results into reliable top-N leaderboards, clean deduplicated lookup lists, or deterministic API pages, you combine three final-shaping clauses: `DISTINCT`, `ORDER BY` (with `NULLS FIRST` / `NULLS LAST`), and `LIMIT` / `OFFSET`. Understanding how these three clauses interact—especially how `NULL`s sort across dialects, why tie-breakers prevent flaky tests, and why large `OFFSET` values destroy query performance—is essential for building reliable analytics and backend data services.

## Final Shaping Order: `DISTINCT` → `ORDER BY` → `LIMIT / OFFSET`

After `FROM` and `WHERE` select rows and `SELECT` evaluates columns and aliases, the engine executes the final shaping clauses in a strict pipeline:

```diagram title="Final Shaping Pipeline (Execution Order)"
[Filtered & Projected Rows]
   │
   ▼  1. SELECT DISTINCT    (deduplicate full projected row tuples;
   │                         two NULLs are treated as equal here)
   │
   ▼  2. ORDER BY           (sort rows; can reference SELECT aliases!
   │                         tie-break with PK; place NULLs explicitly)
   │
   ▼  3. LIMIT n OFFSET k   (skip first k sorted rows, emit next n)
```

Notice one major convenience of `ORDER BY`: because it runs **after** `SELECT`, `ORDER BY` *can* reference column aliases created in `SELECT` (for example, `SELECT qty * unit_price AS line_total ... ORDER BY line_total DESC`), unlike `WHERE`.

## How `DISTINCT` Works (and `DISTINCT` vs. `DISTINCT ON`)

`SELECT DISTINCT col1, col2` evaluates deduplication across the **entire projected tuple `(col1, col2)`**, not just `col1`. Writing parentheses like `SELECT DISTINCT(col1), col2` is misleading—SQL ignores the parentheses around `col1` and still deduplicates `(col1, col2)` pairs!

For deduplication, SQL treats two `NULL` values as **equal**: if three rows have `(customer_id=1, note=NULL)`, `SELECT DISTINCT customer_id, note` collapses them into one single `(1, NULL)` row. (Note: DuckDB and Postgres also offer a non-ANSI extension `SELECT DISTINCT ON (key) ... ORDER BY key, ts DESC` to keep one full row per key, which we will compare with standard window patterns in later modules.)

| Clause | Purpose | Key Mechanics & Dialect Quirks |
|---|---|---|
| `SELECT DISTINCT cols` | Deduplicates full projected rows | Triggers a hash or sort distinct; treats `NULL` = `NULL` |
| `ORDER BY c1 ASC, c2 DESC` | Multi-key sort (`ASC` is default) | Must end with a unique key (PK) for deterministic top-N |
| `NULLS FIRST` / `NULLS LAST` | Overrides default `NULL` placement | Postgres/DuckDB/Oracle sort `NULL`s **last** in `ASC` (largest); MySQL/SQL Server/SQLite sort `NULL`s **first** in `ASC` (smallest)! |
| `LIMIT n OFFSET k` | Slice `n` rows after skipping `k` | ANSI standard equivalent: `OFFSET k ROWS FETCH NEXT n ROWS ONLY` |

## Why `NULL` Placement and Tie-Breakers Matter

Imagine sorting `customers` by `referrer_id ASC LIMIT 3` without `NULLS LAST` or a unique tie-breaker:
1. **Cross-engine drift:** In Postgres and DuckDB, `ASC` defaults to `NULLS LAST` (`1, 1, 2, NULL, NULL`), whereas in SQLite, MySQL, and SQL Server, `ASC` defaults to `NULLS FIRST` (`NULL, NULL, 1, 1, 2`). Always write `NULLS FIRST` or `NULLS LAST` explicitly whenever sorting a nullable column.
2. **Non-deterministic ties:** Bob (`customer_id = 2`) and Carol (`customer_id = 3`) both have `referrer_id = 1`. Without a tie-breaker (`ORDER BY referrer_id ASC NULLS LAST, customer_id ASC`), `LIMIT 2` could return Bob today and Carol tomorrow after a table rewrite.

## Pagination Costs: Why `OFFSET` Degrades at Scale vs. Keyset Cursors

`LIMIT 10 OFFSET 1000000` does **not** jump straight to row 1,000,001. The engine must read, sort, and materialize all `1,000,010` rows, discard the first `1,000,000` rows, and return `10`. On page 50,000 of an API or incremental export, `OFFSET` does `O(N)` wasted work on every page—and if a new row is inserted while a user paginates, `OFFSET` shifts rows and causes duplicate or skipped records!

In production data exports and APIs, replace deep `OFFSET` with **keyset (cursor) pagination**: remember the last seen unique sort key (`last_order_id = 102`) and fetch the next page with `WHERE order_id > 102 ORDER BY order_id ASC LIMIT 2`, which runs in `O(log N)` using an index and never duplicates rows on live inserts.

## Worked Examples

Using `customers` (`5` rows) and `orders` (`7` rows) from `orders_basic`:

| customer_id | customer_name | tier | signup_date | referrer_id |
|---|---|---|---|---|
| 1 | Alice | enterprise | 2024-01-05 | NULL |
| 2 | Bob | pro | 2024-01-12 | 1 |
| 3 | Carol | free | 2024-02-01 | 1 |
| 4 | Dave | pro | 2024-02-14 | 2 |
| 5 | Eve | free | 2024-03-03 | NULL |

**Example 1: Basic `DISTINCT` and multi-column `ORDER BY`**

Find every unique `(customer_id, status)` pair in `orders`, sorted by `customer_id ASC, status ASC`:

```sql runnable="sql" dataset="orders_basic"
SELECT DISTINCT
  customer_id,
  status
FROM orders
ORDER BY customer_id ASC, status ASC;
```

Expected output:

| customer_id | status |
|---|---|
| 1 | completed |
| 2 | cancelled |
| 2 | completed |
| 3 | completed |
| 4 | pending |

**Step-by-step trace:**
1. `FROM orders` loads all `7` rows (`101`..`107`).
2. `SELECT DISTINCT customer_id, status` inspects the 7 pairs: `(1, 'completed')` appears 3 times (`101`, `102`, `106`), `(2, 'completed')` once (`103`), `(2, 'cancelled')` once (`104`), `(3, 'completed')` once (`105`), `(4, 'pending')` once (`107`). Deduplication reduces `7` rows to `5` unique tuples.
3. `ORDER BY customer_id ASC, status ASC` sorts first by `customer_id` (`1, 2, 2, 3, 4`), and within `customer_id = 2` alphabetically by `status` (`'cancelled'` before `'completed'`).

**Example 2: Practical pipeline case — Top-N with deterministic tie-breaking and `NULLS LAST`**

List the top 3 customers ordered by `referrer_id ASC NULLS LAST, customer_id ASC` so unreferred customers appear last rather than unpredictably:

```sql runnable="sql" dataset="orders_basic"
SELECT
  customer_id,
  customer_name,
  referrer_id,
  signup_date
FROM customers
ORDER BY referrer_id ASC NULLS LAST, customer_id ASC
LIMIT 3;
```

Expected output:

| customer_id | customer_name | referrer_id | signup_date |
|---|---|---|---|
| 2 | Bob | 1 | 2024-01-12 |
| 3 | Carol | 1 | 2024-02-01 |
| 4 | Dave | 2 | 2024-02-14 |

**Step-by-step trace:**
1. `ORDER BY referrer_id ASC NULLS LAST` sorts non-null values (`1, 1, 2`) ahead of Alice (`NULL`) and Eve (`NULL`).
2. Bob (`customer_id = 2`) and Carol (`customer_id = 3`) tie on `referrer_id = 1`. The secondary sort key `customer_id ASC` forces `2` (`Bob`) ahead of `3` (`Carol`) deterministically on every run.
3. The full sorted list is `[Bob(2), Carol(3), Dave(4), Alice(1), Eve(5)]`. `LIMIT 3` slices the first 3 rows and stops.

**Example 3: Edge case — pagination with `LIMIT` and `OFFSET`**

Fetch page 2 (`2` rows per page, skipping the first `2` rows) of completed orders ranked by highest `amount`, breaking ties by `order_id ASC`:

```sql runnable="sql" dataset="orders_basic"
SELECT order_id, customer_id, amount
FROM orders
WHERE status = 'completed'
ORDER BY amount DESC, order_id ASC
LIMIT 2 OFFSET 2;
```

Expected output:

| order_id | customer_id | amount |
|---|---|---|
| 101 | 1 | 250.0 |
| 103 | 2 | 150.0 |

**Step-by-step trace:**
1. `WHERE status = 'completed'` filters out `104` (`cancelled`) and `107` (`pending`), leaving `5` completed orders.
2. `ORDER BY amount DESC, order_id ASC` ranks them from highest to lowest amount:
   - Position 1: `106` (`500.0`)
   - Position 2: `102` (`400.0`)
   - Position 3: `101` (`250.0`)
   - Position 4: `103` (`150.0`)
   - Position 5: `105` (`80.0`)
3. `OFFSET 2` discards positions 1 and 2 (`106` and `102`), and `LIMIT 2` emits positions 3 and 4 (`101` and `103`).

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Running `LIMIT 10 OFFSET 20` without an `ORDER BY`, or writing `ORDER BY amount DESC LIMIT 5` when multiple rows share the exact same `amount`. Without a unique tie-breaker, the rows returned on the boundary change unpredictably across runs.
- ✅ **Right:** Always pair `LIMIT`/`OFFSET` with a deterministic `ORDER BY ..., primary_key ASC`. That guarantees repeatable pagination, stable CI tests, and consistent top-N exports.

- ❌ **Wrong:** Writing `SELECT DISTINCT(customer_id), status FROM orders` assuming `DISTINCT` deduplicates only `customer_id`. In SQL, `DISTINCT` is a query-level keyword, not a function—it deduplicates the entire `(customer_id, status)` row!
- ✅ **Right:** Remember `SELECT DISTINCT` always applies to all projected columns together. If you need one row per `customer_id` while keeping other columns (like latest `order_date`), use `GROUP BY` or window functions (covered in Modules 4 and 7), not `DISTINCT`.

- ❌ **Wrong:** Using `OFFSET 500000` to paginate large warehouse exports or API endpoints, forcing the database to sort and throw away half a million rows on every single page request.
- ✅ **Right:** Switch to **keyset pagination** (`WHERE id > last_seen_id ORDER BY id ASC LIMIT 100`) for large datasets, and reserve `OFFSET` for shallow UI pages (pages 1–20) or quick interactive exploration.

- ❌ **Wrong:** Sorting nullable columns like `ORDER BY referrer_id DESC LIMIT 5` without `NULLS LAST`. In Postgres and DuckDB, `DESC` puts `NULL`s **first** by default, filling your "top 5" list with missing values!
- ✅ **Right:** Always write `NULLS LAST` (or `NULLS FIRST` if missing values are high-priority) whenever sorting nullable columns.

## When to Use & Comparisons

| Technique | Best Use Case | Scale / Cost Behavior |
|---|---|---|
| `SELECT DISTINCT` | Generating clean dimension/lookup value lists | Triggers hash or sort across all projected columns; never use to mask a broken join |
| `ORDER BY ... NULLS LAST` | Reports, leaderboards, deterministic tests | `O(N log N)` full sort unless `LIMIT k` enables a bounded `O(N log k)` top-N heap |
| `LIMIT n OFFSET k` | Small UI pagination (`k < 1,000`) or spot checks | Computes and discards `k` rows; degrades linearly as `k` grows |
| Keyset (`WHERE pk > :cursor LIMIT n`) | High-volume APIs & incremental batch exports | `O(log N)` index seek; immune to duplicate/skipped rows during concurrent writes |

**Rules of thumb:**
- Most modern engines (DuckDB, Postgres, Snowflake) optimize `ORDER BY ... LIMIT 10` using a **Top-N heap**, which keeps only 10 rows in memory instead of sorting millions—still, avoid sorting entire billion-row tables without a `LIMIT` or `WHERE` filter.
- Whenever `ORDER BY` appears with `LIMIT`, verify two things before shipping: (1) is there a unique tie-breaker column at the end, and (2) are `NULL`s placed intentionally with `NULLS FIRST` / `NULLS LAST`?

## Key Takeaways

- Relational tables have **no guaranteed row order**; always add `ORDER BY` when output order matters.
- `ORDER BY` executes after `SELECT`, so it can sort by column aliases defined in `SELECT`.
- `SELECT DISTINCT` removes duplicate combinations across the **entire** projected row and treats two `NULL`s as equal.
- Default `NULL` sort placement differs across SQL engines—always write `NULLS FIRST` or `NULLS LAST` explicitly.
- Pair `LIMIT` / `OFFSET` with a unique tie-breaker column, and use **keyset pagination** (`WHERE id > :cursor`) instead of deep `OFFSET` at scale.
