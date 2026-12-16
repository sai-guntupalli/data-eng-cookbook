---
id: sql-14-outer-cross-joins
moduleId: mod-5
order: 2
title: LEFT, RIGHT, FULL OUTER & CROSS JOIN (ON vs WHERE Rules)
estimatedMinutes: 16
tags: [LEFT JOIN, FULL OUTER JOIN, CROSS JOIN, ON vs WHERE, Anti-Join]
linkedChallengeIds: [sql-ch-18, sql-ch-36]
---

## Preserving Unmatched Cohorts and Dense Scaffolds with Outer and Cross Joins

An `INNER JOIN` strictly drops any row that has no match on the opposite side. In real data engineering, dropping unmatched rows is often disastrous: if you want a customer retention report showing *every* customer (including new signups with `0` orders), an `INNER JOIN` erases your zero-order cohort completely. Likewise, reconciling an upstream billing ledger against a warehouse payments table requires seeing records missing on *either* side.

**Outer joins** (`LEFT JOIN`, `RIGHT JOIN`, `FULL OUTER JOIN`) solve this by preserving unmatched rows and padding missing opposite-side columns with `NULL`, while **`CROSS JOIN`** emits the full Cartesian product (`M × N`) to build dense reporting scaffolds (such as every `calendar_date × sku` combination). Yet outer joins introduce one of the most notorious SQL pitfalls: putting a right-table filter in `WHERE` instead of `ON` after a `LEFT JOIN`, which silently converts the `LEFT JOIN` back into an `INNER JOIN`!

## Outer Joins and `CROSS JOIN` Mechanics

| Join Type | Keeps Unmatched Left Rows? | Keeps Unmatched Right Rows? | Canonical Use Case |
|---|---|---|---|
| `LEFT [OUTER] JOIN` | **Yes** (right cols padded with `NULL`) | No | Enrich entities with optional metrics; **anti-joins** (`WHERE right.pk IS NULL`) |
| `RIGHT [OUTER] JOIN` | No | **Yes** (left cols padded with `NULL`) | Avoid—rewrite as `LEFT JOIN` by swapping table order for left-to-right readability |
| `FULL [OUTER] JOIN` | **Yes** | **Yes** | Two-way reconciliation / CDC diffing (`COALESCE(a.id, b.id)`) |
| `CROSS JOIN` | Cartesian product (`M × N`, no `ON` clause) | Cartesian product (`M × N`) | Dense date × dimension scaffolds before `LEFT JOIN`ing sparse facts |

## The Golden Rule: `ON` vs. `WHERE` Execution Order

Why does `LEFT JOIN orders o ON o.customer_id = c.customer_id WHERE o.status = 'completed'` break? Look at the exact order in which the SQL engine evaluates `ON` versus `WHERE`:

```diagram title="ON vs WHERE Execution Order in a LEFT JOIN"
[Left: customers]  +  [Right: orders filtered by ON conditions]
        │
        ├── Match found    ──▶ (customer cols, order cols)
        └── No match found ──▶ (customer cols, NULL, NULL, NULL...)
                                        │
                                        ▼
                            [WHERE runs AFTER null-padding!]
            Rows where WHERE is FALSE or UNKNOWN (NULL = 'completed')
                          are DROPPED completely!
```

Look closely at what happens to Dave (`customer_id = 4`, who only placed a `'pending'` order `107`) and Eve (`customer_id = 5`, zero orders):
- **Filter in `ON` (`AND o.status = 'completed'`):** `orders` is filtered *before* matching. Neither Dave nor Eve has a `'completed'` order, so `LEFT JOIN` emits `(4, 'Dave', NULL...)` and `(5, 'Eve', NULL...)`. Both customers survive!
- **Filter in `WHERE` (`WHERE o.status = 'completed'`):** First `LEFT JOIN` matches Dave to his `'pending'` order `107` and pads Eve with `NULL`. Then `WHERE o.status = 'completed'` runs: Dave's `'pending' = 'completed'` is `FALSE` (**dropped**), and Eve's `NULL = 'completed'` is `UNKNOWN` (**dropped**)! Even the classic workaround `WHERE o.status = 'completed' OR o.status IS NULL` **still drops Dave** because his `o.status` is `'pending'`, not `NULL`!

## Anti-Joins (`LEFT JOIN ... WHERE right.pk IS NULL`)

To find rows in Table A that have **no match** in Table B (such as customers with zero orders), `LEFT JOIN` followed by `WHERE right.primary_key IS NULL` is a classic **anti-join**. Always test a column in the right table that is guaranteed **`NOT NULL`** when a match exists (like `o.order_id`), never a nullable attribute column like `o.notes`—otherwise a matched row with `notes = NULL` would falsely appear unmatched!

## `FULL OUTER JOIN` Key Merging and `CROSS JOIN` Scaffolds

When reconciling Table A vs. Table B with `FULL OUTER JOIN`, unmatched rows on the left have `b.id = NULL` and unmatched rows on the right have `a.id = NULL`. Always project the unified key using **`COALESCE(a.id, b.id)`** and tag mismatch sources using `CASE WHEN a.id IS NULL THEN 'only_in_b' WHEN b.id IS NULL THEN 'only_in_a' ELSE 'matched' END`.

Similarly, when a dashboard needs zero-filled rows for inactive days or categories (where sparse fact tables omit rows with 0 sales), build a dense skeleton with `CROSS JOIN` (e.g., `dates CROSS JOIN tiers`), then `LEFT JOIN` your fact table onto that skeleton.

## Worked Examples

Using `customers` (`5` rows) and `orders` (`7` rows) from `orders_basic`:

**Example 1: Basic — `LEFT JOIN` with `ON` filter preserving all customers**

Return **every** customer (`1..5`) along with their count and total spend on `'completed'` orders:

```sql runnable="sql" dataset="orders_basic"
SELECT
  c.customer_id,
  c.customer_name,
  COUNT(o.order_id) AS completed_orders,
  COALESCE(SUM(o.amount), 0.0) AS completed_spend
FROM customers c
LEFT JOIN orders o
  ON o.customer_id = c.customer_id
  AND o.status = 'completed'
GROUP BY c.customer_id, c.customer_name
ORDER BY c.customer_id;
```

Expected output:

| customer_id | customer_name | completed_orders | completed_spend |
|---|---|---|---|
| 1 | Alice | 3 | 1150.0 |
| 2 | Bob | 1 | 150.0 |
| 3 | Carol | 1 | 80.0 |
| 4 | Dave | 0 | 0.0 |
| 5 | Eve | 0 | 0.0 |

**Step-by-step trace:**
1. `ON o.customer_id = c.customer_id AND o.status = 'completed'` restricts candidate `orders` to `{101, 102, 103, 105, 106}` *before* matching against `customers`.
2. Alice (`1`) matches 3 rows; Bob (`2`) matches 1 row (`103`, skipping cancelled `104`); Carol (`3`) matches 1 row (`105`).
3. Dave (`4`, whose order `107` is `'pending'`) and Eve (`5`, zero orders) find no match and are emitted once each with `o.order_id = NULL` and `o.amount = NULL`.
4. `COUNT(o.order_id)` skips `NULL` and returns **`0`** for Dave and Eve (remember: `COUNT(*)` would have returned `1`!), and `COALESCE(SUM(o.amount), 0.0)` turns `NULL` into `0.0`.

**Example 2: Practical pipeline case — Anti-Join (`LEFT JOIN ... WHERE right.pk IS NULL`)**

Find customers who have **never** placed an order of any status (`customers` minus `orders`):

```sql runnable="sql" dataset="orders_basic"
SELECT
  c.customer_id,
  c.customer_name
FROM customers c
LEFT JOIN orders o
  ON o.customer_id = c.customer_id
WHERE o.order_id IS NULL
ORDER BY c.customer_id;
```

Expected output:

| customer_id | customer_name |
|---|---|
| 5 | Eve |

**Step-by-step trace:**
1. `LEFT JOIN orders o ON o.customer_id = c.customer_id` matches Alice (`101, 102, 106`), Bob (`103, 104`), Carol (`105`), and Dave (`107`).
2. Only Eve (`5`) has zero rows in `orders`, so only Eve receives `o.order_id = NULL`.
3. `WHERE o.order_id IS NULL` discards every matched row (where `o.order_id` is `101..107`) and keeps solely `(5, 'Eve')`. Unlike `WHERE c.customer_id NOT IN (SELECT customer_id FROM orders)`, this anti-join pattern remains completely safe even if `orders.customer_id` ever contains a `NULL`!

**Example 3: Edge case — `CROSS JOIN` scaffold to fill missing combinations**

Report every `(tier, status)` pair—including combinations with `0` orders—by `CROSS JOIN`ing distinct tiers with a status list and `LEFT JOIN`ing customers and orders:

```sql runnable="sql" dataset="orders_basic"
WITH tiers AS (
  SELECT DISTINCT tier FROM customers
),
statuses AS (
  SELECT 'completed' AS status
  UNION ALL SELECT 'pending'
  UNION ALL SELECT 'cancelled'
)
SELECT
  t.tier,
  s.status,
  COUNT(o.order_id) AS order_count
FROM tiers t
CROSS JOIN statuses s
LEFT JOIN customers c ON c.tier = t.tier
LEFT JOIN orders o ON o.customer_id = c.customer_id AND o.status = s.status
GROUP BY t.tier, s.status
ORDER BY t.tier, s.status;
```

Expected output:

| tier | status | order_count |
|---|---|---|
| enterprise | cancelled | 0 |
| enterprise | completed | 3 |
| enterprise | pending | 0 |
| free | cancelled | 0 |
| free | completed | 1 |
| free | pending | 0 |
| pro | cancelled | 1 |
| pro | completed | 1 |
| pro | pending | 1 |

**Step-by-step trace:**
1. `tiers` yields 3 rows (`enterprise`, `free`, `pro`); `statuses` yields 3 rows (`completed`, `pending`, `cancelled`).
2. `tiers CROSS JOIN statuses` generates all `3 × 3 = 9` `(tier, status)` scaffold combinations.
3. `LEFT JOIN customers c ON c.tier = t.tier` attaches customers in each tier, and `LEFT JOIN orders o ON o.customer_id = c.customer_id AND o.status = s.status` attaches only orders matching *both* the customer and that scaffold row's `status`—again inside `ON`, not `WHERE`!
4. `GROUP BY t.tier, s.status` with `COUNT(o.order_id)` counts matched orders while preserving zero-count cells like `('enterprise', 'cancelled', 0)` and `('free', 'pending', 0)`.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Putting a right-table filter in `WHERE` after a `LEFT JOIN` (`LEFT JOIN orders o ON ... WHERE o.status = 'completed'`, or even `WHERE o.status = 'completed' OR o.status IS NULL`). The first turns the `LEFT JOIN` into an `INNER JOIN`; the second still drops customers who have only `'pending'` or `'cancelled'` orders!
- ✅ **Right:** Put optional right-table filter predicates directly inside the `ON` clause (`LEFT JOIN orders o ON o.customer_id = c.customer_id AND o.status = 'completed'`).

- ❌ **Wrong:** Writing `COUNT(*)` after a `LEFT JOIN` to count matching child records (`SELECT c.customer_id, COUNT(*) ... LEFT JOIN orders o ...`). Unmatched left rows produce 1 `NULL`-padded row, inflating zero-order counts to `1`!
- ✅ **Right:** Always count a non-null primary key from the right table: `COUNT(o.order_id)`.

- ❌ **Wrong:** Mixing `LEFT JOIN` and `RIGHT JOIN` across a 5-table query chain. Readers must trace backwards and forwards to figure out which table's rows survive.
- ✅ **Right:** Standardize strictly on `LEFT JOIN` from left to right (putting your primary/anchor entity table first in `FROM`), reserving `FULL OUTER JOIN` solely for two-sided reconciliations.

- ❌ **Wrong:** Forgetting `COALESCE(a.id, b.id)` after a `FULL OUTER JOIN` (`SELECT a.id, ...`). Rows that exist only in table `b` appear with `id = NULL`!
- ✅ **Right:** Always merge join keys with `COALESCE(a.id, b.id) AS entity_id` when using `FULL OUTER JOIN`.

## When to Use & Comparisons

| Pattern | Best Used For | Key Guardrail |
|---|---|---|
| `LEFT JOIN ... ON ... AND right.filter` | Preserve all left entities + optional filtered right attributes | Keep right-table filters in `ON`, count `COUNT(right.pk)` |
| `LEFT JOIN ... WHERE right.pk IS NULL` | Anti-join: find orphaned or missing records | Test a `NOT NULL` right key (`right.pk`), never a nullable field |
| `FULL OUTER JOIN` | Source-vs-target reconciliation / CDC diffing | Merge keys with `COALESCE(a.id, b.id)` |
| `CROSS JOIN` + `LEFT JOIN` | Zero-filled reporting grids (`dates × SKUs`) | Watch cardinality: `10,000 dates × 100,000 SKUs = 1B` rows! |
| `RIGHT JOIN` | Symmetric opposite of `LEFT JOIN` | Prefer rewriting as `LEFT JOIN` for team readability |

## Key Takeaways

- `ON` filters right-table candidates **before** `LEFT JOIN` pads `NULL`s; `WHERE` filters **after** padding.
- Placing a right-table filter in `WHERE` silently converts a `LEFT JOIN` into an `INNER JOIN` (and `OR right.col IS NULL` still fails when non-matching right rows exist).
- After a `LEFT JOIN`, count child records with `COUNT(right.pk)` and wrap sums in `COALESCE(SUM(...), 0.0)`.
- `LEFT JOIN ... WHERE right.pk IS NULL` is a clean, null-safe anti-join pattern.
- Use `FULL OUTER JOIN` with `COALESCE(a.id, b.id)` for two-way reconciliations, and `CROSS JOIN` + `LEFT JOIN` to build zero-filled reporting grids.
