---
id: sql-12-rollup-cube-grouping-sets
moduleId: mod-4
order: 3
title: Multi-Level Aggregations (ROLLUP, CUBE, GROUPING SETS)
estimatedMinutes: 16
tags: [ROLLUP, CUBE, GROUPING SETS, GROUPING, Subtotals]
---

## Single-Pass Multi-Grain Subtotals with OLAP Grouping Extensions

Executive dashboards, financial P&L statements, and BI summary cubes rarely stop at a single aggregation grain. A finance stakeholder usually wants revenue broken down by `(tier, status)`, **plus** tier-level subtotals, **plus** an overall grand total—all in one clean result table. Without multi-level aggregation operators, engineers stitch together three or four separate `GROUP BY` queries using `UNION ALL`, forcing the database to scan and re-aggregate the exact same multi-terabyte fact table multiple times.

SQL's OLAP grouping extensions—`GROUPING SETS`, `ROLLUP`, and `CUBE`—compute multiple grouping levels in **a single table pass** (or hierarchical in-memory rollups from the finest aggregate). Knowing how they expand, how to avoid the exponential `2^N` `CUBE` explosion, and how to use `GROUPING(col)` to tell a subtotal `NULL` apart from a genuine `NULL` in the source data turns multi-page `UNION ALL` boilerplate into clean, fast ANSI SQL.

## `GROUPING SETS`, `ROLLUP`, and `CUBE` Compared

All three constructs sit directly inside the `GROUP BY` clause. In fact, `ROLLUP` and `CUBE` are simply concise shorthands for specific lists of `GROUPING SETS`:

| Construct | Exact Expansion for `(a, b)` | Number of Sets (`N` cols) | Typical Use Case |
|---|---|---|---|
| `GROUPING SETS ((a, b), (a), ())` | Exact tuples listed: `(a, b)`, `(a)`, `()` | Explicit (`K` sets) | Custom KPI slices without wasted cross-combinations |
| `ROLLUP(a, b)` | Hierarchical prefixes right-to-left: `(a, b)`, `(a)`, `()` | **`N + 1`** sets | Hierarchies (`year, quarter, month` or `country, state, city`) |
| `CUBE(a, b)` | Power set—every possible subset: `(a, b)`, `(a)`, `(b)`, `()` | **`2^N`** sets! | Small 2–3 dimension pivot tables needing all marginal totals |

Notice the empty tuple `()`: that represents the **grand total** (aggregating the entire dataset with zero grouping columns). Also note that `ROLLUP(a, b)` is **order-sensitive** (`ROLLUP(tier, status)` gives subtotals by `tier`, whereas `ROLLUP(status, tier)` gives subtotals by `status`), while `CUBE(a, b)` is symmetric.

```diagram title="How ROLLUP(tier, status) vs CUBE(tier, status) Expand"
Input Rows: (tier, status, amount)
   │
   ├── ROLLUP(tier, status) ──▶ 3 levels:
   │      1. (tier, status)   [finest detail]
   │      2. (tier)           [tier subtotal; status = NULL]
   │      3. ()               [grand total; tier = NULL, status = NULL]
   │
   └── CUBE(tier, status)   ──▶ 4 levels (2^2):
          1. (tier, status)
          2. (tier)
          3. (status)         [status subtotal; tier = NULL]
          4. ()               [grand total]
```

## Partial `ROLLUP` and Combining Regular Keys

You can mix regular `GROUP BY` columns with `ROLLUP` or `GROUPING SETS`:
`GROUP BY region, ROLLUP(year, month)`
This keeps `region` fixed on every row (no grand total across all regions!) and produces `(region, year, month)`, `(region, year)`, and `(region)` only. That pattern is ideal for multi-tenant SaaS reporting where you want subtotals *within* each `tenant_id`, never across tenants.

## The `GROUPING(col)` Bitmask: Distinguishing Subtotal `NULL`s from Real `NULL`s

When SQL emits a subtotal row for `(tier)` (rolling up `status`), it fills the omitted `status` column with `NULL`. That creates an ambiguity if the underlying table *also* contains rows where `manager_id` or `status` is genuinely `NULL`! If you blindly write `COALESCE(CAST(manager_id AS VARCHAR), 'ALL')`, a real employee with `manager_id IS NULL` gets mislabeled as `'ALL'`!

The `GROUPING(col)` function solves this cleanly:
- Returns **`1`** when `col` is `NULL` *because it was rolled up into a subtotal*.
- Returns **`0`** when `col` is a real data value (even if that real data value happens to be `NULL`!).

Some dialects (Postgres, DuckDB, Snowflake, SQL Server) also support multi-argument `GROUPING(a, b)` (or `GROUPING_ID(a, b)`), which returns an integer bitmask (`2 * GROUPING(a) + GROUPING(b)`): `0` for detail `(a,b)`, `1` for `(a)`, `2` for `(b)`, and `3` for grand total `()`.

## Worked Examples

Using `orders` + `customers` (`orders_basic`) and `employees` + `departments` (`employees_dept`):

**Example 1: Basic — `ROLLUP` for hierarchical subtotals and grand total**

Join `orders` and `customers` (`orders_basic`) and compute revenue by `(tier, status)`, tier subtotals, and the grand total in one scan:

```sql runnable="sql" dataset="orders_basic"
SELECT
  COALESCE(c.tier, 'ALL TIERS') AS tier,
  COALESCE(o.status, 'ALL STATUSES') AS status,
  COUNT(*) AS order_count,
  SUM(o.amount) AS total_amount
FROM orders o
JOIN customers c ON c.customer_id = o.customer_id
GROUP BY ROLLUP (c.tier, o.status)
ORDER BY c.tier NULLS LAST, o.status NULLS LAST;
```

Expected output:

| tier | status | order_count | total_amount |
|---|---|---|---|
| enterprise | completed | 3 | 1150.0 |
| enterprise | ALL STATUSES | 3 | 1150.0 |
| free | completed | 1 | 80.0 |
| free | ALL STATUSES | 1 | 80.0 |
| pro | cancelled | 1 | 300.0 |
| pro | completed | 1 | 150.0 |
| pro | pending | 1 | 120.0 |
| pro | ALL STATUSES | 3 | 570.0 |
| ALL TIERS | ALL STATUSES | 7 | 1800.0 |

**Step-by-step trace:**
1. First, `orders` (`7` rows) joins `customers` (`N:1` on `customer_id`).
2. `ROLLUP(c.tier, o.status)` computes the finest level `(c.tier, o.status)`: `enterprise/completed` (`1150.0`), `free/completed` (`80.0`), `pro/cancelled` (`300.0`), `pro/completed` (`150.0`), `pro/pending` (`120.0`).
3. Next, it rolls up the rightmost column (`o.status`) into `(c.tier)` subtotals with `o.status = NULL` (`enterprise` = `1150.0`, `free` = `80.0`, `pro` = `300+150+120 = 570.0`), which `COALESCE` labels `'ALL STATUSES'`.
4. Finally, it computes `()` (grand total across all 7 orders = `1800.0`) with both columns `NULL`, labeled `('ALL TIERS', 'ALL STATUSES')`. Notice `ORDER BY c.tier NULLS LAST` keeps `'ALL TIERS'` at the bottom because `ORDER BY` sorts the underlying `c.tier` column (`NULL`), not the `COALESCE` alias!

**Example 2: Practical pipeline case — `GROUPING SETS` + `GROUPING()` bitmask**

Compute department-level payroll, manager-level payroll, and grand total—without the `(dept_name, manager_id)` detail cross-product—while distinguishing Grace's real `manager_id = NULL` from the subtotal `ALL MGRS` row:

*(Uses preloaded table(s) `departments`, `employees` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="employees_dept"
SELECT
  CASE WHEN GROUPING(d.dept_name) = 1 THEN 'ALL DEPTS' ELSE d.dept_name END AS dept_name,
  CASE WHEN GROUPING(e.manager_id) = 1 THEN 'ALL MGRS' ELSE COALESCE(CAST(e.manager_id AS VARCHAR), 'NO_MGR') END AS mgr_label,
  COUNT(*) AS headcount,
  SUM(e.salary) AS payroll
FROM employees e
JOIN departments d ON d.dept_id = e.dept_id
GROUP BY GROUPING SETS ((d.dept_name), (e.manager_id), ())
ORDER BY GROUPING(d.dept_name), dept_name, GROUPING(e.manager_id), mgr_label;
```

Expected output:

| dept_name | mgr_label | headcount | payroll |
|---|---|---|---|
| Analytics | ALL MGRS | 2 | 310000.0 |
| Data Platform | ALL MGRS | 4 | 745000.0 |
| ML Infra | ALL MGRS | 3 | 545000.0 |
| ALL DEPTS | 1 | 4 | 750000.0 |
| ALL DEPTS | 2 | 1 | 155000.0 |
| ALL DEPTS | 5 | 2 | 335000.0 |
| ALL DEPTS | 8 | 1 | 140000.0 |
| ALL DEPTS | NO_MGR | 1 | 220000.0 |
| ALL DEPTS | ALL MGRS | 9 | 1600000.0 |

**Step-by-step trace:**
1. `GROUPING SETS ((d.dept_name), (e.manager_id), ())` generates exactly `3` slices: `3` departments, `5` manager buckets (`1, 2, 5, 8, NULL`), and `1` grand total (`9` employees, `$1,600,000`).
2. Look at Grace (`emp_id = 1`, `salary = 220000.0`): her `manager_id` is genuinely `NULL`. In the `(e.manager_id)` slice, `GROUPING(e.manager_id)` evaluates to **`0`** (real data, not rolled up!), so the `CASE` falls into `ELSE COALESCE(NULL, 'NO_MGR')` → **`'NO_MGR'`**.
3. In the `()` grand total row, `GROUPING(e.manager_id)` evaluates to **`1`** (rolled up!), so the `CASE` outputs **`'ALL MGRS'`**. Without `GROUPING()`, `'NO_MGR'` and `'ALL MGRS'` would have collided!

**Example 3: Edge case — `CUBE` growth warning (`2^N`)**

Inspect all `2^2 = 4` combinations emitted by `CUBE(c.tier, o.status)` alongside `GROUPING()` flags:

```sql runnable="sql" dataset="orders_basic"
SELECT
  c.tier,
  o.status,
  GROUPING(c.tier) AS is_tier_total,
  GROUPING(o.status) AS is_status_total,
  SUM(o.amount) AS revenue
FROM orders o
JOIN customers c ON c.customer_id = o.customer_id
GROUP BY CUBE (c.tier, o.status)
ORDER BY is_tier_total, c.tier, is_status_total, o.status;
```

Expected output:

| tier | status | is_tier_total | is_status_total | revenue |
|---|---|---|---|---|
| enterprise | completed | 0 | 0 | 1150.0 |
| free | completed | 0 | 0 | 80.0 |
| pro | cancelled | 0 | 0 | 300.0 |
| pro | completed | 0 | 0 | 150.0 |
| pro | pending | 0 | 0 | 120.0 |
| enterprise | NULL | 0 | 1 | 1150.0 |
| free | NULL | 0 | 1 | 80.0 |
| pro | NULL | 0 | 1 | 570.0 |
| NULL | cancelled | 1 | 0 | 300.0 |
| NULL | completed | 1 | 0 | 1380.0 |
| NULL | pending | 1 | 0 | 120.0 |
| NULL | NULL | 1 | 1 | 1800.0 |

**Step-by-step trace:**
1. Notice how `(is_tier_total, is_status_total)` cleanly classifies all `4` levels: `(0, 0)` = 5 detail rows, `(0, 1)` = 3 tier subtotals, `(1, 0)` = 3 status subtotals (`completed` = `1150 + 80 + 150 = 1380.0`), and `(1, 1)` = 1 grand total (`1800.0`).
2. Now scale that math mentally: `CUBE` over 8 dimensions creates `2^8 = 256` separate grouping passes, and 12 dimensions creates `4,096` grouping passes—enough to crash warehouse memory! Never put high-cardinality or wide column lists inside `CUBE`.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Replicating `ROLLUP` or `GROUPING SETS` by writing 4 `SELECT ... GROUP BY ... UNION ALL ...` queries manually. That scans the base table 4 times, multiplies I/O costs by 4x, and creates brittle duplicate `WHERE` filters that drift apart during maintenance.
- ✅ **Right:** Use `ROLLUP`, `CUBE`, or `GROUPING SETS` so the optimizer scans the source table once and rolls up coarser levels in memory.

- ❌ **Wrong:** Labeling subtotal rows with `COALESCE(col, 'Total')` when `col` is nullable (`manager_id`, `discount_code`, `region`). Real `NULL` data rows silently get labeled `'Total'` and confuse downstream BI consumers!
- ✅ **Right:** Always check `GROUPING(col) = 1` to identify rolled-up subtotal rows, reserving `COALESCE(col, 'Unknown')` strictly for `GROUPING(col) = 0`.

- ❌ **Wrong:** Running `CUBE(col1, col2, col3, col4, col5, col6)` on wide tables (`2^6 = 64` grouping combinations, exploding output rows and memory).
- ✅ **Right:** Restrict `CUBE` to 2–3 low-cardinality dimensions, use `ROLLUP` (`N + 1` sets) for strict hierarchies, and use explicit `GROUPING SETS (...)` when you only need specific summary cuts.

- ❌ **Wrong:** Expecting `HAVING` or `ORDER BY` to keep subtotal rows cleanly separated when you haven't included `GROUPING(col)` in your sort or filter logic (for example, `ORDER BY tier` mixes subtotal `NULL`s unpredictably depending on dialect `NULL` sort order).
- ✅ **Right:** Sort explicitly by `GROUPING(col)` first (`ORDER BY GROUPING(tier), tier`) so detail rows always precede subtotals and the grand total consistently lands at the bottom.

## When to Use & Comparisons

| Construct | Generated Sets | Row Multiplier | Best Used For |
|---|---|---|---|
| `ROLLUP(a, b, c)` | `(a,b,c)`, `(a,b)`, `(a)`, `()` (`N + 1`) | Linear | Calendar (`year, quarter, month`), org/geo drill-downs |
| `CUBE(a, b)` | All `2^N` subsets | Exponential (`2^N`) | Small 2–3 dimension cross-tab summary reports |
| `GROUPING SETS (...)` | Only exact tuples listed | Exact (`K`) | Executive KPI tables needing e.g. `(dept)`, `(region)`, `()` without `(dept, region)` |
| `GROUP BY a, ROLLUP(b, c)` | `(a,b,c)`, `(a,b)`, `(a)` | Linear (scoped to `a`) | Per-tenant or per-region hierarchical subtotals |
| Multiple `UNION ALL` queries | Manual | `K` full scans | Avoid unless each branch needs completely different `JOIN`s or `WHERE` logic |

## Key Takeaways

- `GROUPING SETS`, `ROLLUP`, and `CUBE` compute multiple aggregation grains in a **single pass** instead of repeated `UNION ALL` queries.
- `ROLLUP(a, b)` is order-sensitive and generates `N + 1` hierarchical prefix sets; `CUBE(a, b)` generates all `2^N` subsets.
- Avoid `CUBE` on >3 columns—prefer explicit `GROUPING SETS` or `ROLLUP` to prevent `2^N` memory and row explosions.
- Use `GROUPING(col) = 1` (not `COALESCE` alone) to distinguish rolled-up subtotal `NULL`s from genuine `NULL` source values.
- Sort with `ORDER BY GROUPING(col), col` so subtotal and grand-total rows stay deterministically ordered below detail rows.
