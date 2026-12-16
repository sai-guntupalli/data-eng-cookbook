---
id: dm-recursive-hierarchies-and-role-playing
moduleId: mod-6
order: 2
title: Recursive Hierarchies (Parent-Child) & Role-Playing Dimensions
estimatedMinutes: 15
tags: [Hierarchies, Closure Table, Recursive CTE, Role-Playing Dimension]
linkedChallengeIds: [dm-role-playing-date-sla]
---

## Handling Variable-Depth Trees and Multi-Role Dimensions Cleanly

### Ragged Hierarchies vs. Multi-Role Foreign Keys

Real organizations rarely fit into tidy, uniform trees. A sales territory hierarchy might be three levels deep in the US (`US West → Americas → Global`) yet only two levels deep in Europe (`EMEA → Global`), creating a **ragged (variable-depth) hierarchy** where leaf nodes sit at different depths. Meanwhile, a single order row touches multiple calendar moments—`order_date`, `ship_date`, `delivery_date`—or multiple user roles (`buyer_id`, `seller_id`).

Trying to force ragged trees into fixed columns (`level_1, level_2, level_3`) breaks whenever a team splits into four levels or leaves sit at uneven depths. Conversely, copying `dim_date` physically into `dim_order_date`, `dim_ship_date`, and `dim_delivery_date` forces you to maintain identical holiday and fiscal calendars across three redundant tables.

### Closure Tables and Role-Playing Views

Data modelers solve variable-depth trees cleanly using **Recursive CTEs** materialized into **Closure Tables**, and solve multi-purpose dimensions using **Role-Playing Dimensions** (joining one physical table multiple times under distinct roles).

## Modeling Ragged Hierarchies: Adjacency List vs. Closure Table

In operational OLTP databases, trees are stored as an **Adjacency List**: each row carries a `parent_id` pointing to its immediate parent (`T-WEST.parent_territory_id = 'T-AMER'`). While trivial to update when a territory moves, querying *"Total revenue anywhere under Americas"* requires traversing unknown depths via recursion—which BI tools (Looker, Tableau, Power BI) cannot generate dynamically.

A **Closure Table** (a specialized hierarchy bridge table) pre-computes **every ancestor-descendant path**—including self-links at `depth = 0`—once during ETL:

```diagram title="Adjacency List vs Closure Table Materialization"
dim_territory (Adjacency List)     bridge_territory_closure
  T-GLOBAL (parent: NULL)          ancestor | descendant | depth
   ├── T-AMER (T-GLOBAL)           ---------+------------+------
   │    ├── T-WEST (T-AMER)        T-AMER   | T-AMER     | 0  (self!)
   │    └── T-EAST (T-AMER)        T-AMER   | T-WEST     | 1
   └── T-EMEA (T-GLOBAL)           T-AMER   | T-EAST     | 1
                                   T-GLOBAL | T-WEST     | 2
```

Notice why `depth = 0` (`ancestor = descendant`) is essential: if a VP or rep is assigned directly to `T-AMER` rather than a child leaf, `T-AMER → T-AMER` ensures their own sales still roll up into `Americas` and `Global`! Notice also a subtle trap: if a user filters `WHERE ancestor_id IN ('T-GLOBAL', 'T-AMER')` and sums revenue *without* grouping by `ancestor_id`, descendants under both ancestors double-count—always `GROUP BY ancestor_id` (one rollup level at a time) or filter to a single chosen `ancestor_id`!

## Comparing Four Hierarchy Representations

| Hierarchy Pattern | Query Speed (BI) | Handles Variable / Ragged Depth? | Subtree Move Cost | Best Use Case |
| :--- | :--- | :--- | :--- | :--- |
| **Fixed Level Columns** (`lvl_1..lvl_3`) | Fast | **No** (breaks at depth 4 or uneven leaves) | Full dimension rewrite | Strictly fixed retail taxonomy (`Dept → Cat → Subcat`) |
| **Adjacency List + Recursive CTE** | Slow at BI runtime | Yes | Fast (update 1 `parent_id`) | OLTP source tables & ETL stage building a Closure Table |
| **Materialized Path** (`/GLOBAL/AMER/WEST/`) | Moderate (`LIKE '/GLOBAL/AMER/%'`) | Yes | Expensive string prefix updates | Quick ad-hoc path inspection; awkward `LIKE` joins in BI |
| **Closure Table** (`ancestor, descendant, depth`) | **Fast** (pure equality `JOIN`) | **Yes** (any depth, even DAGs) | Recomputed cleanly in ETL | Production BI rollups over org charts, territories, BOMs |

## Role-Playing Dimensions Mechanics

A **Role-Playing Dimension** is a single physical dimension table referenced multiple times by the same fact table—where each foreign key represents a distinct business *role*:
- **Multi-date lifecycles:** `fct_order_fulfillment` holds `order_date_key`, `ship_date_key`, and `delivery_date_key`, all pointing to **one physical `dim_date`**.
- **Two-sided marketplaces:** `fct_marketplace_orders` holds `buyer_sk` and `seller_sk`, both pointing to **one physical `dim_user`**.
- **Geospatial / Logistics:** `fct_trips` holds `pickup_h3_key` and `dropoff_h3_key`, both pointing to **one physical `dim_h3_hex`**.

In SQL, you join `dim_date` multiple times with clear aliases (`od`, `sd`, `dd`). For BI tools that dislike duplicate physical joins, publish lightweight **`CREATE VIEW dim_order_date AS SELECT ... FROM dim_date`** wrappers—giving analysts distinct logical views backed by **zero** duplicated storage or ETL maintenance!

## Cycle Guards in Recursive CTEs

If messy operational data accidentally introduces a cycle (`A → B → A`), an unguarded `WITH RECURSIVE` CTE loops until it hits the engine's recursion depth limit. In production ETL, track a `path` array or depth cap (`WHERE c.depth < 20 AND NOT ARRAY_CONTAINS(c.path, t.territory_id)`) before materializing the Closure Table.

## Worked Examples

**Example 1: Generating a Closure Table via Recursive CTE (`bridge_alloc`)**

Combine `dim_territory_hierarchy` (Adjacency List) with `dim_rep`, `bridge_account_rep`, and `fact_sales_group` to compute exact territory rollups at every level (`Global`, `Americas`, `EMEA`, `US West`, `US East`) in a single query:

*(Uses preloaded table(s) `dim_territory_hierarchy`, `dim_rep`, `bridge_account_rep`, `fact_sales_group` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="bridge_alloc"
WITH RECURSIVE closure AS (
  SELECT
    territory_id AS ancestor_id,
    territory_id AS descendant_id,
    0 AS depth
  FROM dim_territory_hierarchy
  UNION ALL
  SELECT
    c.ancestor_id,
    t.territory_id AS descendant_id,
    c.depth + 1 AS depth
  FROM closure c
  JOIN dim_territory_hierarchy t
    ON t.parent_territory_id = c.descendant_id
)
SELECT
  p.territory_name AS rollup_territory,
  ROUND(SUM(f.revenue_usd * b.allocation_weight), 2) AS allocated_revenue_usd
FROM closure c
JOIN dim_territory_hierarchy p ON c.ancestor_id = p.territory_id
JOIN dim_rep r ON c.descendant_id = r.territory_id
JOIN bridge_account_rep b ON r.rep_id = b.rep_id
JOIN fact_sales_group f ON b.account_group_id = f.account_group_id
GROUP BY p.territory_name
ORDER BY allocated_revenue_usd DESC, p.territory_name;
```

**Expected Output:**

| `rollup_territory` | `allocated_revenue_usd` |
| :--- | :--- |
| `Global` | `2300.0` |
| `Americas` | `1700.0` |
| `US West` | `900.0` |
| `US East` | `800.0` |
| `EMEA` | `600.0` |

**Step-by-step trace:**
1. **Base case (`depth = 0`):** Every territory pairs with itself (`(T-GLOBAL, T-GLOBAL, 0)`, `(T-AMER, T-AMER, 0)`, etc.).
2. **Recursive step (`depth + 1`):** Connects `T-GLOBAL → T-AMER (1)` and `T-EMEA (1)`, then `T-GLOBAL → T-WEST (2)` and `T-EAST (2)`, alongside `T-AMER → T-WEST (1)` and `T-EAST (1)`. Notice `T-EMEA` is a leaf at `depth = 1` under `T-GLOBAL`, whereas `T-WEST` is at `depth = 2`—a true **ragged hierarchy**!
3. Joining `c.descendant_id = r.territory_id` links `T-WEST` (`Alice = $900`), `T-EAST` (`Bob = $800`), and `T-EMEA` (`Cara = $600`), while `b.allocation_weight` prevents bridge fan-out.
4. Grouping by `p.territory_name` sums each ancestor's entire subtree cleanly: `Americas` = `$900 + $800 = $1,700.0`, and `Global` = `$1,700 + $600 = $2,300.0`. Notice you must never sum `Americas + US West` together because `US West` is already inside `Americas`!

**Example 2: Role-Playing `dim_date` Across Order & Ship Dates (`role_playing_dates`)**

Join one physical `dim_date` table twice—once as `od` (`order_date_key`) and once as `sd` (`ship_date_key`)—to calculate fulfillment lag and flag cross-quarter shipments:

*(Uses preloaded table(s) `fact_order_fulfillment`, `dim_date` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="role_playing_dates"
SELECT
  f.order_id,
  od.fiscal_quarter AS order_quarter,
  sd.fiscal_quarter AS ship_quarter,
  DATE_DIFF('day', od.full_date, sd.full_date) AS days_to_ship,
  od.fiscal_quarter <> sd.fiscal_quarter AS crossed_quarter,
  f.net_usd
FROM fact_order_fulfillment f
JOIN dim_date od ON f.order_date_key = od.date_key
JOIN dim_date sd ON f.ship_date_key = sd.date_key
ORDER BY f.order_id;
```

**Expected Output:**

| `order_id` | `order_quarter` | `ship_quarter` | `days_to_ship` | `crossed_quarter` | `net_usd` |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `ORD-1` | `FY25-Q1` | `FY25-Q2` | `1` | `true` | `250.0` |
| `ORD-2` | `FY25-Q1` | `FY25-Q1` | `0` | `false` | `100.0` |
| `ORD-3` | `FY25-Q2` | `FY25-Q2` | `1` | `false` | `400.0` |

**Step-by-step trace:**
1. `ORD-1` carries `order_date_key = 20250331` and `ship_date_key = 20250401`. Alias `od` resolves `2025-03-31` (`FY25-Q1`), while alias `sd` resolves `2025-04-01` (`FY25-Q2`).
2. `DATE_DIFF('day', od.full_date, sd.full_date)` yields `1` day, and `od.fiscal_quarter <> sd.fiscal_quarter` evaluates to `true`—critical for revenue recognition when orders booked in Q1 ship in Q2!
3. `ORD-2` orders and ships on the same day (`days_to_ship = 0`, `crossed_quarter = false`).

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Flattening a variable-depth org chart or territory tree into fixed columns (`level_1_vp, level_2_director, level_3_manager`). When a 4th layer is added or a rep reports directly to a VP, columns misalign or silently truncate leaves.
- ✅ **Right:** Pre-materialize a **Closure Table** `(ancestor_id, descendant_id, depth, is_leaf)` in ETL using a cycle-guarded recursive CTE so BI tools run flat equality joins at any depth.
- ❌ **Wrong:** Summing across multiple hierarchy levels returned by a Closure Table (`SELECT SUM(allocated_revenue_usd)` across all `rollup_territory` rows → `$2,300 + $1,700 + $900 + $800 + $600 = $6,300`).
- ✅ **Right:** Always slice Closure Table metrics **by a single chosen ancestor** (`WHERE ancestor_id = 'T-AMER'`) or group by `ancestor_id` as a non-summable hierarchy view—never sum parent and child rollup rows together.
- ❌ **Wrong:** Duplicating `dim_date` physically into `dim_order_date`, `dim_ship_date`, and `dim_delivery_date`. When Finance updates fiscal calendar holidays, one copy inevitably falls behind.
- ✅ **Right:** Maintain **one physical `dim_date`** and join it under distinct SQL aliases (or expose lightweight semantic views over that single table).
- ❌ **Wrong:** Omitting `depth = 0` self-rows (`ancestor = descendant`) from a Closure Table. Any rep or revenue attached directly to a mid-level node (`T-AMER`) disappears from `T-AMER` rollups!
- ✅ **Right:** Always seed `depth = 0` self-links for every node in the hierarchy.

## When to Use & Comparisons

| Modeling Scenario | Recommended Solution | Why |
| :--- | :--- | :--- |
| **Strict fixed-depth category tree** (`Dept → Cat → Subcat`) | Flatten into `dim_product` (Star) | Zero recursion needed when depth never varies |
| **Ragged org chart, territory tree, or multi-level BOM** | **Closure Table** built in ETL | Fast BI equality joins; handles arbitrary/uneven depth |
| **Multiple dates or user roles on one fact** (`order_date`, `ship_date`) | **Role-Playing Dimension** (aliases or views) | Single source of truth for fiscal/user attributes |

**Rule of thumb:** Run recursive CTEs **inside your ETL/dbt pipeline** to materialize a Closure Table once, never inside live user-facing BI dashboards; and keep **one physical conformed table** per shared entity (`dim_date`, `dim_user`, `dim_h3_hex`) for every role-playing foreign key.

## Key Takeaways

- Materialize ragged parent-child trees into a **Closure Table** `(ancestor_id, descendant_id, depth)` in ETL so BI queries use simple equality joins instead of runtime recursion.
- Always include `depth = 0` (`ancestor = descendant`) self-rows in Closure Tables, and never sum across different ancestor rows in the same grand total.
- Use **Role-Playing Dimensions** (one physical `dim_date` or `dim_user` joined under aliases or role-named views) to eliminate redundant dimension maintenance.
- Add cycle guards (`depth < max_depth`) to recursive CTEs so corrupted upstream parent loops fail cleanly instead of hanging pipelines.
