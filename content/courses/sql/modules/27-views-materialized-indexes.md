---
id: sql-27-views-materialized-indexes
moduleId: mod-9
order: 2
title: Views, Materialized Views & Indexes (B-Tree, Hash, Covering)
estimatedMinutes: 15
tags: [Views, Materialized Views, Indexes, B-Tree, Covering Index, Sargability]
---

## Centralizing Logic and Accelerating Reads with Views, Materialized Views, and Indexes

### Balancing Metric Reuse and Query Latency

Writing a logically correct SQL query is only half the job—at production scale, that query also has to run in milliseconds instead of minutes, and business definitions like *"net completed revenue"* must stay consistent across 40 dashboards without duplicating SQL everywhere.

### Views, Cached Materializations, and Lookup Structures

Three core database objects solve reuse and speed: **Views** (`CREATE VIEW`) save reusable SQL definitions with zero storage duplication; **Materialized Views** pre-compute and cache expensive query results on disk for instant dashboard reads; and **Indexes** build sorted lookup structures so OLTP engines jump straight to matching rows in `O(log N)` instead of scanning millions of pages sequentially.

Knowing when to reach for a view vs. a materialized view vs. an index—and how **sargable predicates** and **columnar micro-partition clustering** differ from OLTP B-Trees—is essential for building fast, maintainable data platforms.

## Views vs. Materialized Views vs. Materialized Tables

| Database Object | Stores Rows on Disk? | Data Freshness | Read Latency | Write / Refresh Overhead |
|---|---|---|---|---|
| **Standard View (`CREATE VIEW`)** | **No** (stored SQL definition only) | **100% Live** (always reads base tables) | Re-executes underlying joins/aggs on every read | Zero |
| **Materialized View (`CREATE MATERIALIZED VIEW`)** | **Yes** (cached physical copy) | Snapshot as of last `REFRESH` (or incremental auto-refresh) | **Millisecond reads** (can even hold indexes!) | `REFRESH MATERIALIZED VIEW` rebuilds/updates cache |
| **ETL Summary Table (`CTAS` / dbt model)** | **Yes** | Scheduled batch/streaming cadence | **Millisecond reads** | Orchestrated in pipeline DAG (`Airflow` / `dbt`) |

Notice an important optimization: querying `SELECT ... FROM my_view WHERE tier = 'pro'` does **not** run the whole view first and filter afterward! The optimizer expands the view SQL inline (**view merging**) and pushes `WHERE tier = 'pro'` straight down to the underlying base table scan. Caution: stacking views 5 layers deep (`view_c -> view_b -> view_a`) can obscure expensive `GROUP BY`s and joins, causing analysts to query a "simple" view that triggers a massive cluster scan!

## Physical Index Structures: B-Tree, Hash, Composite & Covering

Without an index, finding `customer_id = 10` forces a **Sequential (Full Table) Scan** (`O(N)` disk I/O). A **B-Tree Index** maintains a balanced sorted search tree (`O(log N)`—roughly 3–4 page reads even for 100 million rows!):

```diagram title="Full Table Scan vs B-Tree Seek vs Covering Index"
Full Table Scan:   Reads pages 1..1,000,000       ──▶ O(N) slow I/O!
B-Tree Index Seek: Root -> Branch -> Leaf -> Heap ──▶ O(log N) ~4 reads
Covering Index:    Root -> Branch -> Leaf (done!) ──▶ 0 heap lookups!
```

Understand how the four major index patterns behave:
1. **B-Tree Index (Default):** Stores keys in sorted order. Accelerates `=`, `<`, `<=`, `>`, `>=`, `BETWEEN`, `ORDER BY`, and **prefix** `LIKE 'abc%'` (never leading-wildcard `LIKE '%abc'`).
2. **Hash Index:** `O(1)` lookup strictly for exact equality (`=`). **Cannot** accelerate range queries (`>`, `BETWEEN`), `LIKE`, or `ORDER BY`.
3. **Composite Index `(a, b, c)` — The Leftmost-Prefix Rule:** Entries are sorted first by `a`, then by `b`, then by `c`. An index on `(customer_id, order_date)` accelerates `WHERE customer_id = 10`, `WHERE customer_id = 10 AND order_date >= '2025-01-01'`, and `ORDER BY customer_id, order_date`—but **cannot** seek `WHERE order_date >= '2025-01-01'` alone because `order_date` is scattered across every `customer_id`! Rule: put **equality (`=`) columns first**, **range (`>`, `BETWEEN`) columns last**.
4. **Covering Index (`CREATE INDEX ... ON t (a, b) INCLUDE (c)`):** Stores extra non-key `SELECT` columns (`c`) directly inside the index leaf pages. If every column needed by a query lives inside the index, the engine executes an **Index-Only Scan** and never touches the main heap table at all!

## Sargability & OLTP Indexes vs. Columnar Warehouse Clustering

**Sargable** stands for *Search ARGument ABLE*—a predicate written so the engine can seek an index or prune storage partitions directly. Wrapping an indexed/partitioned column in a function (`WHERE DATE_TRUNC('month', order_date) = ...` or `WHERE LOWER(email) = ...`) hides raw column boundaries and forces a full scan (**non-sargable**)! Always rewrite filters as clean bounds on the raw column: `order_date >= DATE '2025-01-01' AND order_date < DATE '2025-02-01'`.

Finally, remember **OLTP vs. Analytical Warehouses**:
- **OLTP (Postgres, MySQL):** Row-oriented storage relies heavily on B-Tree indexes for selective point lookups (`< 5–10%` of rows). If a query returns `40%` of the table, the planner rightly ignores the B-Tree and does a sequential scan (random heap lookups cost more than sequential reads!).
- **Cloud Warehouses (Snowflake, BigQuery, DuckDB, Parquet/Iceberg):** Columnar storage does **not** use OLTP B-Trees for analytics. Instead, it stores **Min/Max Zone Maps** per micro-partition/row-group (`16MB–128MB` chunks) and relies on **Partitioning + Clustering / Sort Keys** so sargable range predicates skip 99% of storage files automatically!

## Worked Examples

**Example 1: Basic — encapsulating business logic in a reusable `VIEW` (`orders_basic`)**

*(Uses preloaded table(s) `customers`, `orders` — click **View Setup** to inspect the full input data.)*

Look at `customers` (`Alice: enterprise`, `Bob: pro`, `Carol: free`, `Dave: pro`, `Eve: free`) and `orders` (`Alice` completed `1150.0`; `Bob` completed `150.0` + cancelled `300.0`; `Dave` pending `120.0`):

```sql runnable="sql" dataset="orders_basic"
CREATE VIEW v_completed_customer_spend AS
SELECT
  c.customer_id,
  c.customer_name,
  c.tier,
  COUNT(o.order_id) AS completed_orders,
  COALESCE(SUM(o.amount), 0.0) AS total_spend
FROM customers c
LEFT JOIN orders o
  ON o.customer_id = c.customer_id
  AND o.status = 'completed'
GROUP BY c.customer_id, c.customer_name, c.tier;

SELECT customer_id, customer_name, total_spend
FROM v_completed_customer_spend
WHERE tier IN ('enterprise', 'pro')
ORDER BY total_spend DESC, customer_id ASC;
```

**Expected Output:**

| `customer_id` | `customer_name` | `total_spend` |
|---|---|---|
| `1` | `Alice` | `1150.0` |
| `2` | `Bob` | `150.0` |
| `4` | `Dave` | `0.0` |

**Step-by-step trace:**
1. `CREATE VIEW v_completed_customer_spend` stores the SQL definition in the catalog without copying a single row of data.
2. When the `SELECT` queries `WHERE tier IN ('enterprise', 'pro')`, the optimizer merges the outer filter into the view, filtering `customers` down to `Alice`, `Bob`, and `Dave` early.
3. Because `o.status = 'completed'` sits inside the `LEFT JOIN ... ON` clause, `Dave` (`pending` order `107`) survives with `0` completed orders and `COALESCE(SUM(o.amount), 0.0) = 0.0`.

**Example 2: Practical pipeline case — composite index + sargable range predicate**

Create `big_orders` with a composite index `(customer_id, order_date)` (equality column first, range column second) and run a sargable half-open January filter:

```sql runnable="sql"
CREATE TABLE big_orders (order_id INT PRIMARY KEY, customer_id INT, order_date DATE, amount DOUBLE);
CREATE INDEX idx_orders_cust_dt ON big_orders (customer_id, order_date);
INSERT INTO big_orders VALUES (1, 10, DATE '2025-01-15', 100.0), (2, 10, DATE '2025-02-01', 200.0);

SELECT order_id, order_date, amount
FROM big_orders
WHERE customer_id = 10
  AND order_date >= DATE '2025-01-01'
  AND order_date < DATE '2025-02-01';
```

**Expected Output:**

| `order_id` | `order_date` | `amount` |
|---|---|---|
| `1` | `2025-01-15` | `100.0` |

**Step-by-step trace:**
1. `CREATE INDEX idx_orders_cust_dt` sorts entries by `(customer_id, order_date)`. Both `(10, 2025-01-15)` and `(10, 2025-02-01)` sit contiguously under `customer_id = 10`.
2. In `WHERE`, `customer_id = 10` jumps straight to bucket `10`, and the **sargable** half-open range `order_date >= DATE '2025-01-01' AND order_date < DATE '2025-02-01'` seeks directly to `2025-01-15` and stops the instant it hits `2025-02-01`.
3. Notice how `< DATE '2025-02-01'` safely captures all timestamps on `Jan 31` (`23:59:59.999`) if `order_date` were ever promoted to a `TIMESTAMP`!

**Example 3: Edge case — why composite index column order breaks `WHERE order_date >= ...`**

Suppose you have `CREATE INDEX idx ON events (user_id, event_ts)`.
- Query A: `WHERE user_id = 42 AND event_ts >= '2025-01-01'` -> **Fast Index Seek!** `user_id = 42` narrows the B-Tree to one contiguous sub-range sorted by `event_ts`.
- Query B: `WHERE event_ts >= '2025-01-01'` (omitting `user_id`) -> **Cannot seek `idx`!** Because `user_id = 1`, `user_id = 2`, ..., `user_id = 9,999,999` each have their own isolated `event_ts` values scattered across the entire index, the engine must either scan the entire table or scan the full index leaf chain! Always put **equality columns (`=`) first** and **range columns (`>`, `BETWEEN`) last**, or create a separate index starting with `event_ts` if time-only lookups are common.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Writing non-sargable predicates (`WHERE YEAR(order_date) = 2025`, `WHERE DATE_TRUNC('month', ts) = '2025-01-01'`, `WHERE amount * 1.1 > 100`, or leading-wildcard `WHERE email LIKE '%@acme.com'`), which force full table scans and block zone-map partition pruning.
- ✅ **Right:** Keep indexed/clustered columns bare on the left side (`WHERE order_date >= DATE '2025-01-01' AND order_date < DATE '2026-01-01'`, `WHERE amount > 100 / 1.1`), or create an expression/functional index (`CREATE INDEX ... ON users (LOWER(email))`) when case-insensitive lookups are unavoidable.

- ❌ **Wrong:** Indexing every column on a write-heavy OLTP table (`15` indexes on `orders`)—every `INSERT`, `UPDATE`, and `DELETE` must synchronously update all `15` B-Trees, crushing write throughput and bloating disk space!
- ✅ **Right:** Index selectively based on actual `EXPLAIN ANALYZE` query bottlenecks (`PK`s, selective `FK`s, and frequent composite filter predicates), and drop unused indexes periodically.

- ❌ **Wrong:** Stacking 4–5 layers of standard `VIEW`s on top of heavy joins/aggregations and exposing them to BI tools as if they were cheap tables, or forgetting to refresh a `MATERIALIZED VIEW` after upstream ETL runs (serving stale data!).
- ✅ **Right:** Keep standard views shallow for lightweight semantic definitions; materialize heavy multi-join aggregations as **Materialized Views** (refreshed right after ETL, using `REFRESH MATERIALIZED VIEW CONCURRENTLY` in Postgres so reads stay unblocked) or scheduled summary tables.

- ❌ **Wrong:** Putting the range column first in a composite index (`(order_date, customer_id)`) when queries filter `WHERE customer_id = 10 AND order_date >= ...`—after matching `order_date >= ...`, `customer_id = 10` is scattered across every date bucket!
- ✅ **Right:** Follow the **Equality-Before-Range** rule: `(customer_id, order_date)` so equality narrows to one point and range scans contiguously inside it.

## When to Use & Comparisons

| Need | Best Mechanism | Storage / Write Cost | Freshness |
|---|---|---|---|
| Reusable filter/column naming without storage cost | **Standard `VIEW`** | Zero | Live |
| Heavy BI dashboard aggregation queried at high QPS | **Materialized View** (or dbt table) | Stores cached rows + refresh compute | Snapshot (schedule refresh) |
| OLTP point lookup / narrow range (`< 5%` rows) | **B-Tree Composite Index** `(eq_col, range_col)` | Extra index storage + slower writes | Live |
| OLTP query reading 2–3 cols with zero heap lookup | **Covering Index** (`INCLUDE (col1, col2)`) | Larger index leaf pages | Live |
| 10TB+ cloud warehouse / Parquet analytical filters | **Partitioning + Clustering / Sort Keys** | Zero B-Tree overhead; relies on Zone Maps | Live / batch |

**Rule of thumb:** Use **Views** for clean abstraction, **Materialized Views** (or scheduled tables) when heavy joins/aggregations are queried repeatedly, **Composite B-Trees** `(equality, range)` for OLTP point/range queries, and **Clustering/Sort Keys + sargable predicates** for multi-terabyte columnar warehouses.

## Key Takeaways

- A **`VIEW`** saves a reusable query definition (zero storage, always live); a **`MATERIALIZED VIEW`** caches query results on disk (instant reads, requires refresh).
- **B-Tree indexes** answer `=`, `<`, `>`, `BETWEEN`, and prefix `LIKE 'a%'` in `O(log N)`, while **Hash indexes** handle exact `=` only.
- Composite indexes follow the **leftmost-prefix rule**—put **equality (`=`) columns first** and **range (`>`, `BETWEEN`) columns second**.
- **Covering indexes** (`INCLUDE (...)`) satisfy queries entirely from index leaf pages (**Index-Only Scan**) without touching table rows.
- Always write **sargable predicates** (`col >= start AND col < end`) so B-Trees and columnar zone maps can prune data instead of doing full scans.
