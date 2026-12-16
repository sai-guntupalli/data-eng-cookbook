---
id: sql-11-group-by-having
moduleId: mod-4
order: 2
title: GROUP BY & HAVING vs WHERE
estimatedMinutes: 15
tags: [GROUP BY, HAVING, WHERE, Grain, Aggregations]
linkedChallengeIds: [sql-ch-34, sql-ch-35]
---

## Bucketing Rows with GROUP BY and Filtering Groups with HAVING

Whereas global aggregates collapse an entire table down to one row, `GROUP BY` partitions a table into distinct buckets—one per unique `customer_id`, `tier`, or `order_month`—and outputs **one summary row per bucket**. `HAVING` then filters those collapsed summary buckets based on their aggregated values (such as *"keep only customers with at least 2 completed orders"* or *"find duplicate primary keys where `COUNT(*) > 1`"*).

Two mistakes account for the vast majority of aggregation bugs in interviews and production pipelines: violating the **non-key `SELECT` rule** (projecting a non-grouped column like `order_date` without aggregating it), and putting row-level filters inside `HAVING` instead of `WHERE` (forcing the engine to hash and aggregate millions of rows only to throw them away at the very end). Understanding the strict boundary between `WHERE`, `GROUP BY`, and `HAVING` gives you complete control over output grain and query performance.

## Logical Execution Pipeline: `WHERE` → `GROUP BY` → `HAVING`

Think of `GROUP BY` as sorting incoming rows into labeled folders, summarizing each folder into one card, and letting `HAVING` discard folders whose summary card doesn't meet your threshold:

```diagram title="WHERE vs GROUP BY vs HAVING Pipeline"
[FROM: Raw Rows]
   │
   ▼  WHERE (filter individual rows BEFORE grouping;
   │         cannot use SUM/COUNT or SELECT aliases)
   │
   ▼  GROUP BY keys (hash/sort rows into 1 bucket per unique key;
   │                 all NULL keys land in ONE single NULL bucket!)
   │
   ▼  Aggregates computed per bucket (COUNT, SUM, AVG, MIN, MAX)
   │
   ▼  HAVING (filter collapsed buckets using aggregates/group keys)
   │
   ▼  SELECT (project final group keys + aggregate aliases)
```

## The Three Core Rules of `GROUP BY`

| Rule | Exact Behavior | Practical Consequence |
|---|---|---|
| **1. Non-key `SELECT` rule** | Every expression in `SELECT` must be either in `GROUP BY`, functionally dependent on the `GROUP BY` primary key (Postgres/MySQL 5.7+ only), or wrapped in an aggregate (`SUM`, `MAX`, `ANY_VALUE`) | `SELECT customer_id, order_date, SUM(amount) FROM orders GROUP BY customer_id` fails in ANSI SQL, Snowflake, DuckDB, and BigQuery because one customer has many `order_date`s! |
| **2. `NULL` grouping rule** | Unlike `WHERE` (where `NULL = NULL` is `UNKNOWN`), **`GROUP BY` treats all `NULL`s as equal** and combines them into **one single `NULL` group** | `GROUP BY referrer_id` merges Alice (`NULL`) and Eve (`NULL`) into one bucket—filter `WHERE referrer_id IS NOT NULL` first if you don't want a `NULL` bucket! |
| **3. Empty input behavior** | Without `GROUP BY`, `SELECT COUNT(*) FROM t WHERE 1=0` returns `1` row (`0`). **With `GROUP BY`**, empty input returns **`0` rows**! | `SELECT customer_id, COUNT(*) FROM orders WHERE 1=0 GROUP BY customer_id` returns zero rows, not `(NULL, 0)` |

## Physical Execution: Hash Aggregation vs. Sort Aggregation

Under the hood, SQL engines execute `GROUP BY` using one of two algorithms:
- **Hash Aggregation (default in DuckDB, Postgres, Spark, Snowflake):** Builds an in-memory hash table keyed by the `GROUP BY` columns, updating running aggregate accumulators in `O(N)` time. If there are millions of distinct groups and memory fills up, the engine spills partitions to disk.
- **Sort Aggregation:** Sorts rows by the `GROUP BY` keys (`O(N log N)`) and streams through consecutive runs, useful when rows are already pre-sorted by an index or when memory is tightly bounded.

That is why filtering early in `WHERE` (before `GROUP BY`) dramatically cuts both CPU hashing time and memory footprint!

## Positional Shorthand (`GROUP BY 1, 2`) vs. Explicit Column Names

DuckDB, Postgres, BigQuery, and Snowflake allow `GROUP BY 1, 2` (and `GROUP BY ALL` in DuckDB/Snowflake) to refer to columns 1 and 2 of `SELECT`. While convenient in ad-hoc exploration, explicit column names (`GROUP BY c.customer_id, c.customer_name`) are safer in production code—reordering columns in `SELECT` with `GROUP BY 1, 2` can silently change the grouping grain without throwing an error!

## Worked Examples

Using `orders` (`7` rows) and `customers` (`5` rows) from `orders_basic`:

**Example 1: Basic — `GROUP BY` with `WHERE` and `HAVING`**

Look only at `'completed'` orders (`WHERE`), group by `customer_id`, and keep only repeat buyers with at least `2` completed orders (`HAVING`):

```sql runnable="sql" dataset="orders_basic"
SELECT
  customer_id,
  COUNT(*) AS completed_orders,
  SUM(amount) AS total_spend
FROM orders
WHERE status = 'completed'
GROUP BY customer_id
HAVING COUNT(*) >= 2
ORDER BY customer_id;
```

Expected output:

| customer_id | completed_orders | total_spend |
|---|---|---|
| 1 | 3 | 1150.0 |

**Step-by-step trace:**
1. `WHERE status = 'completed'` drops order `104` (`cancelled`, customer `2`) and order `107` (`pending`, customer `4`), leaving `5` orders (`101, 102, 103, 105, 106`).
2. `GROUP BY customer_id` creates 3 buckets:
   - Bucket `customer_id = 1`: orders `101 (250)`, `102 (400)`, `106 (500)` → `COUNT(*) = 3`, `SUM(amount) = 1150.0`.
   - Bucket `customer_id = 2`: order `103 (150)` → `COUNT(*) = 1`, `SUM(amount) = 150.0`.
   - Bucket `customer_id = 3`: order `105 (80)` → `COUNT(*) = 1`, `SUM(amount) = 80.0`.
3. `HAVING COUNT(*) >= 2` discards buckets `2` and `3`, emitting only customer `1` (`3`, `1150.0`).

**Example 2: Practical pipeline case — finding duplicate keys (`HAVING COUNT(*) > 1`)**

Check which `referrer_id` values appear more than once in `customers`—watch how `GROUP BY` treats `NULL`!

```sql runnable="sql" dataset="orders_basic"
SELECT
  referrer_id,
  COUNT(*) AS referral_count
FROM customers
GROUP BY referrer_id
HAVING COUNT(*) > 1
ORDER BY referrer_id NULLS LAST;
```

Expected output:

| referrer_id | referral_count |
|---|---|
| 1 | 2 |
| NULL | 2 |

**Step-by-step trace:**
1. `customers` has `referrer_id` values `[NULL, 1, 1, 2, NULL]`.
2. `GROUP BY referrer_id` creates 3 buckets: `1` (`Bob, Carol` → count `2`), `2` (`Dave` → count `1`), and **`NULL` (`Alice, Eve` → count `2`)**!
3. `HAVING COUNT(*) > 1` keeps both `1` and `NULL`. In real duplicate-key QA checks (`SELECT id, COUNT(*) FROM staging_users GROUP BY id HAVING COUNT(*) > 1`), forgetting `WHERE id IS NOT NULL` falsely flags multiple missing IDs as "duplicate IDs"—or conversely, helps you catch `NULL` primary keys right away!

**Example 3: Edge case — why putting row filters in `WHERE` beats `HAVING`**

Compute completed order counts and spend per `customer_id` cleanly by filtering `status = 'completed'` in `WHERE`:

```sql runnable="sql" dataset="orders_basic"
SELECT
  customer_id,
  COUNT(*) AS order_cnt,
  SUM(amount) AS total_amount
FROM orders
WHERE status = 'completed'
GROUP BY customer_id
ORDER BY customer_id;
```

Expected output:

| customer_id | order_cnt | total_amount |
|---|---|---|
| 1 | 3 | 1150.0 |
| 2 | 1 | 150.0 |
| 3 | 1 | 80.0 |

**Step-by-step trace:**
1. Putting `WHERE status = 'completed'` removes `104` and `107` *before* hash buckets are allocated. Note that customer `4` (who only has pending order `107`) disappears before grouping.
2. Why couldn't you just move `status = 'completed'` into `HAVING`? Even if you wrote `GROUP BY customer_id, status HAVING status = 'completed'`, you would (a) allocate unnecessary hash buckets for every cancelled and pending status across billions of rows, and (b) change the `GROUP BY` grain from `(customer_id)` to `(customer_id, status)`. Always filter row-level attributes in `WHERE` and aggregate thresholds in `HAVING`.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Projecting an ungrouped, non-aggregated column (`SELECT customer_id, order_date, SUM(amount) FROM orders GROUP BY customer_id`). Even if an engine has a non-strict mode (older MySQL), it returns an arbitrary random `order_date`!
- ✅ **Right:** Every column in `SELECT` must either appear in `GROUP BY` or be wrapped in a deterministic aggregate (`MIN(order_date)`, `MAX(order_date)`, or `ANY_VALUE(order_date)` if any value is acceptable).

- ❌ **Wrong:** Filtering aggregates inside `WHERE` (`WHERE SUM(amount) > 500`) or filtering raw row attributes inside `HAVING` (`GROUP BY customer_id, status HAVING status = 'completed'`). The first crashes immediately because `WHERE` runs before grouping; the second wastes CPU and memory hashing unwanted rows.
- ✅ **Right:** Put row-level filters (`status = 'completed'`, `order_date >= ...`) in **`WHERE`** and post-aggregation filters (`SUM(amount) > 500`, `COUNT(*) > 1`) in **`HAVING`**.

- ❌ **Wrong:** Referencing a `SELECT` alias inside `HAVING` (`SELECT SUM(amount) AS total ... HAVING total > 500`). While MySQL/DuckDB/BigQuery tolerate it in some cases, standard ANSI SQL, PostgreSQL, and Snowflake reject aliases in `HAVING` because `SELECT` is evaluated *after* `HAVING`!
- ✅ **Right:** Repeat the aggregate expression (`HAVING SUM(amount) > 500`) for 100% cross-engine portability.

- ❌ **Wrong:** Assuming `GROUP BY` guarantees output sorted by the grouping keys. Hash aggregation emits buckets in arbitrary hash order!
- ✅ **Right:** Always add an explicit `ORDER BY` whenever sorted output is required.

## When to Use & Comparisons

| Clause | Stage & Input Grain | Can Use Column Aliases? | Can Use Aggregates (`SUM`/`COUNT`)? |
|---|---|---|---|
| `WHERE` | Pre-group (1 row at a time) | No (ANSI SQL) | **No** |
| `GROUP BY` | Collapses rows into 1 row per key | No (ANSI SQL; positional `1, 2` allowed in some engines) | **No** |
| `HAVING` | Post-group (1 row per bucket) | No (ANSI SQL—repeat `SUM(...)`) | **Yes** |
| `QUALIFY` | Post-window (DuckDB, Snowflake, BigQuery) | Yes | Yes (plus window functions `ROW_NUMBER()`) |

**Rules of thumb:**
- Before writing `GROUP BY`, explicitly state your target **output grain** (*"1 row per customer per month"*); every column in `GROUP BY` defines that grain.
- Use `SELECT key, COUNT(*) FROM tbl GROUP BY key HAVING COUNT(*) > 1` as your go-to automated primary-key uniqueness test in CI/CD pipelines.

## Key Takeaways

- `WHERE` filters individual rows **before** grouping; `HAVING` filters collapsed buckets **after** grouping.
- Every column in `SELECT` must either be listed in `GROUP BY` or wrapped in an aggregate function.
- `GROUP BY` merges all `NULL` key values into **one single `NULL` bucket**; filter `WHERE key IS NOT NULL` first if `NULL`s shouldn't form a group.
- Unlike global aggregates, a `GROUP BY` query on an empty filtered set returns **`0` rows**, not `1` row of zeros.
- Never rely on `GROUP BY` for row ordering—hash aggregation outputs buckets in arbitrary order unless you add `ORDER BY`.
