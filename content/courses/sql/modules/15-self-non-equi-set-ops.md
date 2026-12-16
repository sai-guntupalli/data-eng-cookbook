---
id: sql-15-self-non-equi-set-ops
moduleId: mod-5
order: 3
title: Self-Joins, Non-Equi Joins, UNION / INTERSECT / EXCEPT
estimatedMinutes: 17
tags: [Self-Join, Non-Equi Join, UNION ALL, INTERSECT, EXCEPT]
linkedChallengeIds: [sql-ch-13, sql-ch-22]
---

## Self-Joins, Interval Non-Equi Joins, and Vertical Set Operations

Not every join connects two *different* tables with an `=` sign. Often the relationship lives **inside a single table**—linking employees to their direct managers in `employees`, or comparing two purchases inside the same shopping basket in `order_items`. That requires a **self-join**, where you alias the same table twice (`e` and `m`, or `a` and `b`) so SQL treats them as two independent inputs. Likewise, many real pipelines require **non-equi joins** (`<`, `<=`, `>`, `BETWEEN`), such as matching transaction timestamps against Slowly Changing Dimension (SCD Type 2) `[valid_from, valid_to)` intervals, assigning tiered pricing brackets, or deduplicating unordered pairs via `a.sku < b.sku`.

Alongside horizontal joins, SQL provides vertical **set operations**—`UNION ALL`, `UNION`, `INTERSECT`, and `EXCEPT`—to stack partitions or compute exact row-level diffs between staging and production tables. Knowing the difference between streaming `UNION ALL` and deduplicating `UNION` (and why `EXCEPT` handles `NULL`s far more safely than `NOT IN`) is essential for both query performance and data quality engineering.

## Self-Joins and Non-Equi Joins

In a **self-join**, SQL opens two independent logical scans of the same table under distinct aliases (`FROM employees e LEFT JOIN employees m ON m.emp_id = e.manager_id`). Use `LEFT JOIN` whenever top-level root nodes (such as a CEO with `manager_id IS NULL`) must stay in the result.

In a **non-equi join**, the `ON` clause uses range or inequality operators instead of `=`:
- **Pair deduplication (`a.sku < b.sku`):** Eliminates both self-pairs `(A, A)` and mirror duplicates `(B, A)` when `(A, B)` is already emitted.
- **Interval / SCD Type 2 lookups (`o.order_ts >= d.valid_from AND o.order_ts < d.valid_to`):** Joins point-in-time facts to historical dimension versions. Note that because there is no `=` key, engines often fall back to nested-loop or inequality-range joins unless an equi-join key (like `AND o.customer_id = d.customer_id`) narrows candidates first!

## Set Operations: `UNION ALL`, `UNION`, `INTERSECT`, `EXCEPT`

While joins glue columns **horizontally** side-by-side, set operations combine query results **vertically**:

```diagram title="Joins (Horizontal) vs Set Operations (Vertical)"
JOIN:     [Table A cols] + [Table B cols]  (wider row, matched via ON)

SET OPS:  [Query A rows]
             ├── UNION ALL ──▶ Stack all rows (O(N) streaming)
             ├── UNION     ──▶ Stack + global deduplicate
             ├── INTERSECT ──▶ Rows in BOTH A and B
             └── EXCEPT    ──▶ Rows in A NOT in B (NULL-safe!)
          [Query B rows]
```

| Operator | What It Returns | Deduplicates? | `NULL` Behavior | Cost Profile |
|---|---|---|---|---|
| `UNION ALL` | All rows from A followed by all rows from B | **No** | Keeps all `NULL`s as-is | Fast `O(N)` streaming; zero hash/sort buffer |
| `UNION` | Distinct rows across A and B | **Yes** | Treats two `NULL`s as equal | Expensive global hash/sort across all columns |
| `INTERSECT` | Distinct rows present in **both** A and B | **Yes** | Treats `NULL = NULL` as a match! | Global hash/sort (`INTERSECT ALL` keeps multiset counts in Postgres/DuckDB) |
| `EXCEPT` | Distinct rows in A **absent** from B (`A - B`) | **Yes** | Null-safe (`NULL` matches `NULL`!) | Global hash/sort (`MINUS` in Oracle/Snowflake alias) |

**Three strict syntax rules for set operations:**
1. Both queries must return the **exact same number of columns**.
2. Corresponding columns by position must have **compatible data types** (`INT` + `DOUBLE` promotes to `DOUBLE`; `INT` + `VARCHAR` fails).
3. Column **names** in the final output come from the **first** `SELECT`, and any final `ORDER BY` or `LIMIT` applies to the combined result at the very bottom (to sort individual branches, wrap them in parentheses or CTEs).

## Worked Examples

Using `employees` (`9` rows, `employees_dept`), `order_items` (`6` rows, `orders_basic`), and `customers` / `orders` (`orders_basic`):

**Example 1: Basic — Self-join for employee-manager hierarchy (`employees_dept`)**

Look up every employee's manager name in `employees`, keeping CEO Grace (`emp_id = 1`, `manager_id = NULL`) via `LEFT JOIN`:

```sql runnable="sql" dataset="employees_dept"
SELECT
  e.emp_id,
  e.emp_name,
  e.salary,
  COALESCE(m.emp_name, 'TOP_LEVEL') AS manager_name
FROM employees e
LEFT JOIN employees m
  ON m.emp_id = e.manager_id
ORDER BY e.emp_id;
```

Expected output:

| emp_id | emp_name | salary | manager_name |
|---|---|---|---|
| 1 | Grace | 220000.0 | TOP_LEVEL |
| 2 | Heidi | 185000.0 | Grace |
| 3 | Ivan | 185000.0 | Grace |
| 4 | Judy | 155000.0 | Heidi |
| 5 | Mallory | 210000.0 | Grace |
| 6 | Niaj | 175000.0 | Mallory |
| 7 | Olivia | 160000.0 | Mallory |
| 8 | Peggy | 170000.0 | Grace |
| 9 | Sybil | 140000.0 | Peggy |

**Step-by-step trace:**
1. Aliasing `employees` as `e` (subordinate) and `m` (manager) lets SQL match each `e.manager_id` against `m.emp_id` within the same table.
2. Row `1` (`Grace`): `e.manager_id` is `NULL`, so `m.emp_id = NULL` never matches. Because we used `LEFT JOIN` (not `INNER JOIN`), Grace survives with `m.emp_name = NULL`, which `COALESCE` labels `'TOP_LEVEL'`.
3. Rows `2, 3, 5, 8` (`Heidi, Ivan, Mallory, Peggy`) have `manager_id = 1`, matching `Grace`. Rows `4` (`manager_id = 2` → `Heidi`), `6, 7` (`5` → `Mallory`), and `9` (`8` → `Peggy`) resolve one level up.

**Example 2: Practical pipeline case — Non-equi self-join for market-basket pairs (`a.sku < b.sku`)**

Using `order_items` (`orders_basic`), find every unique unordered pair of SKUs bought together in the same order:

```sql runnable="sql" dataset="orders_basic"
WITH dedup_items AS (
  SELECT DISTINCT order_id, sku
  FROM order_items
)
SELECT
  a.sku AS sku_a,
  b.sku AS sku_b,
  COUNT(*) AS co_orders
FROM dedup_items a
JOIN dedup_items b
  ON a.order_id = b.order_id
  AND a.sku < b.sku
GROUP BY a.sku, b.sku
ORDER BY co_orders DESC, sku_a, sku_b;
```

Expected output:

| sku_a | sku_b | co_orders |
|---|---|---|
| SKU-A | SKU-B | 1 |

**Step-by-step trace:**
1. First, `dedup_items` collapses any order that happened to have two line items for the same SKU so we don't inflate co-occurrence counts. In `order_items`, only order `101` contains multiple SKUs (`'SKU-A'` and `'SKU-B'`); orders `102, 103, 105, 106` each have 1 SKU.
2. When `dedup_items a` joins `dedup_items b` on `a.order_id = b.order_id`:
   - `(SKU-A, SKU-A)`: `'SKU-A' < 'SKU-A'` is `FALSE` → dropped.
   - `(SKU-B, SKU-B)`: `'SKU-B' < 'SKU-B'` is `FALSE` → dropped.
   - `(SKU-B, SKU-A)`: `'SKU-B' < 'SKU-A'` is `FALSE` → dropped.
   - `(SKU-A, SKU-B)`: `'SKU-A' < 'SKU-B'` is **`TRUE`** → **kept**!
3. Without `a.sku < b.sku`, you would get 4 noisy rows (`A-A`, `B-B`, `A-B`, `B-A`). Using `<` guarantees each unordered basket pair appears once!

**Example 3: Edge case — `EXCEPT` for table diffing (and why set ops are `NULL`-safe)**

Find customers in `customers` who have never placed a `'completed'` order using `EXCEPT`:

*(Uses preloaded table `orders` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="orders_basic"
SELECT customer_id FROM customers
EXCEPT
SELECT customer_id FROM orders WHERE status = 'completed'
ORDER BY customer_id;
```

Expected output:

| customer_id |
|---|
| 4 |
| 5 |

**Step-by-step trace:**
1. Top query (`customers`) produces `{1, 2, 3, 4, 5}`.
2. Bottom query (`orders WHERE status = 'completed'`) produces `{1, 1, 2, 3, 1}`, which `EXCEPT` treats as the distinct set `{1, 2, 3}`.
3. `EXCEPT` subtracts `{1, 2, 3}` from `{1, 2, 3, 4, 5}`, returning **`4` (Dave)** and **`5` (Eve)**.
4. Notice the huge safety advantage over `NOT IN`: if `orders` contained a row with `customer_id = NULL`, `WHERE customer_id NOT IN (SELECT customer_id FROM orders)` would evaluate `UNKNOWN` for *every* customer and return **0 rows**! In contrast, `EXCEPT` and `INTERSECT` treat `NULL` as equal to `NULL`, so a `NULL` in the bottom query only removes `NULL` from the top query without wiping out valid IDs.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Defaulting to `UNION` instead of `UNION ALL` when combining monthly or regional tables that are already disjoint (`orders_2024 UNION orders_2025`). `UNION` forces an expensive global sort/hash deduplication across every column of billions of rows—and can even accidentally drop legitimate duplicate events!
- ✅ **Right:** Always default to **`UNION ALL`** (`O(N)` streaming, preserves every row), reserving `UNION` strictly for rare cases where cross-source deduplication across *all* columns is explicitly desired.

- ❌ **Wrong:** Writing a self-join for pairs without `a.key < b.key` (`ON a.order_id = b.order_id AND a.sku <> b.sku`). Using `<>` removes `(A, A)` self-pairs, **but still emits both `(A, B)` and `(B, A)`**, doubling every co-occurrence count!
- ✅ **Right:** Use strict inequality `a.sku < b.sku` so each unordered pair is emitted in canonical sorted order exactly once.

- ❌ **Wrong:** Using `INNER JOIN` on a hierarchical self-join (`FROM employees e JOIN employees m ON m.emp_id = e.manager_id`) and wondering why the CEO vanished from the headcount report!
- ✅ **Right:** Use `LEFT JOIN` on hierarchical self-joins whenever root nodes have `manager_id IS NULL`.

- ❌ **Wrong:** Running a pure non-equi join across two huge tables (`ON a.ts BETWEEN b.start_ts AND b.end_ts`) without any equality predicate (`AND a.account_id = b.account_id`). Pure range joins without an equi-key often degrade into `O(N × M)` nested loops.
- ✅ **Right:** Always include an equality partition key (`a.account_id = b.account_id AND ...`) alongside non-equi `BETWEEN` bounds so the engine can hash-partition by `account_id` first.

## When to Use & Comparisons

| Construct | Output Shape | Deduplicates? | Best Pipeline Use Case |
|---|---|---|---|
| Self-Join (`LEFT JOIN`) | Wider (horizontal) | No | Parent/manager lookup (`employees`), comparing row pairs in one table |
| Non-Equi Join (`<`, `BETWEEN`) | Wider (horizontal) | No | Unordered pair mining (`a.id < b.id`), SCD Type 2 interval lookups |
| `UNION ALL` | Taller (vertical) | **No** | Combining disjoint partitions, logs, or synthetic test fixtures fast |
| `UNION` | Taller (vertical) | **Yes** | Merging overlapping tables where exact row duplicates must be collapsed |
| `INTERSECT` | Taller (vertical) | **Yes** | Finding exact identical rows shared by staging and production tables |
| `EXCEPT` | Taller (vertical) | **Yes** | Data QA / CI regression diffing (`staging EXCEPT prod` & `prod EXCEPT staging`) |

## Key Takeaways

- **Self-joins** alias the same table twice (`e` and `m`) to traverse parent links or compare rows within one table; use `LEFT JOIN` so root nodes with `NULL` parents survive.
- **Non-equi joins** use `<`, `>`, or `BETWEEN`; `a.key < b.key` removes both self-matches and mirror duplicates `(B, A)` in pair analysis.
- Always default to **`UNION ALL`** over **`UNION`**—`UNION` forces a global deduplication across every projected column.
- **`EXCEPT`** and **`INTERSECT`** treat `NULL`s as equal (`NULL`-safe), making them reliable tools for automated QA table diffs.
- Set operations align columns strictly by **position** (same column count and compatible types), taking column names from the first `SELECT`.
