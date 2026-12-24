---
id: dm-one-big-table-and-activity-schema
moduleId: mod-7
order: 2
title: One Big Table (OBT) & Activity Schema for Cloud Warehouses
estimatedMinutes: 14
tags: [OBT, One Big Table, Activity Schema, Columnar, Denormalization]
---

## Denormalized Alternatives: One Big Table and Activity Schema

### How Cloud Columnar Engines Shift Join Economics

Traditional Star Schemas were engineered when disk storage was expensive and joins had to be carefully minimized across normalized entities. Modern cloud warehouses (Snowflake, BigQuery, DuckDB, ClickHouse) flip some of those economics: columnar dictionary compression makes repeated strings like `'Peripherals'` nearly free on disk, and network shuffles during large joins often dominate query latency.

### OBT, Activity Schema, and Write-Amplification Risks

That shift popularized two modern alternatives to classic Star Schemas:
1. **One Big Table (OBT):** Pre-joining facts and dimensions into a single wide, flat, zero-join analytical table (`obt_order_lines`).
2. **Activity Schema:** Modeling every entity lifecycle event into a single standardized time-series table (`(activity_id, ts, entity_id, activity, feature_1..3, revenue_impact)`).

Both patterns deliver dramatic speed or simplicity wins for the right workload—yet blindly replacing a governed Star Schema with OBT triggers catastrophic **write amplification** and **grain fan-out bugs** when mutable dimensions or multi-grain metrics enter the picture.

## Comparing Shapes: Star Schema vs. OBT vs. Activity Schema

```diagram title="Star Schema vs OBT vs Activity Schema Shapes"
Star Schema:       dim_customer ──▶ fct_order_lines ◀── dim_product
                                    (1-hop joins; cheap dim updates)

One Big Table:     obt_order_lines(order_id, line_id, cust_name,
                   cust_tier, sku, category, qty, line_usd)
                   (0 joins at read; 1 dim edit = full TB rewrite!)

Activity Schema:   stream(activity_id, ts, entity_id, activity,
                   feature_1, feature_2, revenue_impact)
                   (universal event schema; temporal self-joins)
```

## One Big Table (OBT): Read Economics vs. Write Amplification

Why is OBT so fast at read time—and so expensive when dimensions mutate?

- **Read Win:** Eliminating dimension joins removes network hash-table broadcasts and join CPU entirely, letting BI dashboards and ML training pipelines stream a single wide columnar scan. Moreover, dictionary and RLE compression keep repeated `customer_tier` and `product_category` strings tiny on disk.
- **Write-Amplification Trap:** Suppose `dim_product` reclassifies `'USB-C Hub'` from `'Accessories'` to `'Connectivity'`, or `dim_customer` updates `account_owner` for 5,000 accounts. In a Star Schema, you update **1 small dimension row** (`dim_product` — 10k rows total). In a Type 1 OBT table spanning 5 billion historical order lines across 5 years, propagating that rename forces **rewriting terabytes of historical partitions**!
- **Multi-Grain Danger:** Flattening `fct_order_headers` (`shipping_usd`) onto `fct_order_lines` inside an OBT repeats header measures on every line item. Unless you explicitly allocate `shipping_usd` pro-rata (or assign it solely to `line_num = 1`), `SUM(shipping_usd)` silently explodes!

## Activity Schema Architecture & Temporal Self-Joins

Proposed by Ahmed Elsamadisi (Narrator), **Activity Schema** eliminates hundreds of bespoke staging/fact joins for behavioral analytics by standardizing *all* events around a single core entity (`customer` or `account`) into one unified stream table:

- **Fixed 10-column schema:** `(activity_id, ts, customer, activity, anonymous_customer_id, feature_1, feature_2, feature_3, revenue_impact, link)`.
- **How queries work:** Instead of joining `fct_signups` to `fct_upgrades` to `fct_invoices`, every metric uses **temporal self-joins** over the same stream—such as **`first_before`**, **`first_after`**, or **`aggregate_in_between`** (`COUNT` page views occurring *between* `'signed_up'` and `'upgraded'`).
- **Limits:** Activity Schema excels at growth funnels, attribution, and ML feature generation over a single entity timeline, yet struggles with multi-entity star analytics (inventory balances, complex `M:N` product-warehouse rollups, or strict GAAP general-ledger accounting).

## Side-by-Side Architecture Matrix

| Dimension | Kimball Star Schema | One Big Table (OBT) | Activity Schema |
| :--- | :--- | :--- | :--- |
| **BI Read Speed** | Fast (1-hop dim joins) | **Fastest** (0 joins) | Moderate-to-Fast (windowing / self-joins) |
| **Dimension Change Cost** | **Tiny** (update 1 dim row) | **Huge** (multi-TB full table rewrite) | Append-only (event-time attributes frozen) |
| **Multi-Grain Safety** | **High** (each fact keeps its own grain) | **Risky** (header cols multiply on lines) | Medium (single entity-timestamp grain) |
| **SQL / BI Tool Ergonomics** | High (every BI tool speaks Star) | Highest for flat BI / Excel / ML | Requires window/pivoting templates or generator |
| **Best Role in Stack** | **Core governed Gold warehouse** | **Derived BI / ML consumption mart** | **Product behavioral & funnel layer** |

## Worked Examples

**Example 1: Materializing an OBT Mart Safely Without Header Fan-Out (`orders_fanout`)**

Notice `fact_order_headers` carries `shipping_usd` (`O-100: $15`, `O-101: $20`, `O-102: $12`), while `fact_order_lines` has `2` lines on `O-100` and `2` lines on `O-101`. To flatten both into a single `obt_order_lines` mart safely, assign `shipping_usd` strictly to the first line (`ROW_NUMBER() = 1`) and `0.0` to remaining lines:

*(Uses preloaded table(s) `fact_order_headers`, `fact_order_lines` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="orders_fanout"
WITH line_numbered AS (
  SELECT
    l.order_line_id,
    l.order_id,
    h.customer_id,
    h.order_date,
    l.sku,
    l.qty,
    l.qty * l.unit_price_usd AS line_gross_usd,
    CASE
      WHEN ROW_NUMBER() OVER (PARTITION BY l.order_id ORDER BY l.order_line_id) = 1
      THEN h.shipping_usd
      ELSE 0.0
    END AS allocated_shipping_usd
  FROM fact_order_lines l
  JOIN fact_order_headers h ON l.order_id = h.order_id
)
SELECT
  customer_id,
  SUM(line_gross_usd) AS gross_item_usd,
  SUM(allocated_shipping_usd) AS shipping_usd,
  SUM(line_gross_usd + allocated_shipping_usd) AS total_billed_usd
FROM line_numbered
GROUP BY customer_id
ORDER BY customer_id;
```

**Expected Output:**

| `customer_id` | `gross_item_usd` | `shipping_usd` | `total_billed_usd` |
| :--- | :--- | :--- | :--- |
| `C-1` | `260.0` | `27.0` | `287.0` |
| `C-2` | `140.0` | `20.0` | `160.0` |

**Step-by-step trace:**
1. `line_numbered` simulates the materialized `obt_order_lines` table: `O-100` expands into `L-1` and `L-2`.
2. `ROW_NUMBER() OVER (PARTITION BY l.order_id ORDER BY l.order_line_id)` assigns `1` to `L-1` (`allocated_shipping_usd = 15.0`) and `2` to `L-2` (`allocated_shipping_usd = 0.0`).
3. When downstream BI users run `SUM(allocated_shipping_usd)` grouped by `customer_id`, `C-1` sums `$15.0 + $0.0` (`O-100`) + `$12.0` (`O-102`) = `$27.0`, and `C-2` sums `$20.0 + $0.0 = $20.0` (`$47.0` total). Notice the tradeoff: if someone filters `WHERE sku = 'SKU-B'`, `L-2`'s shipping is `$0`, whereas `L-1` (`SKU-A`) holds the entire `$15`—if SKU-level shipping attribution is needed, allocate pro-rata by `line_gross_usd / SUM(line_gross_usd) OVER (PARTITION BY order_id)` instead!

**Example 2: Querying an Activity Schema Event Stream (`saas_subs`)**

In `saas_subs`, `fact_sub_events` acts as an Activity Schema stream keyed by `(account_id, event_date, event_type)`. Computing conversion lag from `'NEW'` to first `'UPGRADE'` uses straightforward conditional aggregation over one standardized table:

*(Uses preloaded table `fact_sub_events` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="saas_subs"
WITH milestones AS (
  SELECT
    account_id,
    MIN(CASE WHEN event_type = 'NEW' THEN event_date END) AS new_date,
    MIN(CASE WHEN event_type = 'UPGRADE' THEN event_date END) AS upgrade_date
  FROM fact_sub_events
  GROUP BY account_id
)
SELECT
  account_id,
  new_date,
  upgrade_date,
  DATE_DIFF('day', new_date, upgrade_date) AS days_to_upgrade
FROM milestones
ORDER BY account_id;
```

**Expected Output:**

| `account_id` | `new_date` | `upgrade_date` | `days_to_upgrade` |
| :--- | :--- | :--- | :--- |
| `A-10` | `2025-01-05` | `2025-02-14` | `40` |
| `A-20` | `2025-01-10` | `2025-03-01` | `50` |
| `A-30` | `2025-02-01` | `NULL` | `NULL` |

**Step-by-step trace:**
1. Grouping by `account_id` pivots `'NEW'` and `'UPGRADE'` activities from rows into aligned timestamp columns on a single pass over `fact_sub_events`.
2. `A-10` upgraded in `40` days (`Jan 5 → Feb 14`), `A-20` in `50` days (`Jan 10 → Mar 1`), and `A-30` has no `'UPGRADE'` activity yet, returning `NULL` cleanly.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Adopting OBT as your *only* canonical Silver/Gold data model when customer territories, product categories, or account owners change frequently—triggering multi-terabyte full-table rewrites every night just to update one `account_owner` string.
- ✅ **Right:** Maintain a governed **Star Schema** as your core Gold layer, and publish **OBT** downstream selectively as a derived BI/ML mart (especially for immutable event-time attributes where historical rows never need rewriting).
- ❌ **Wrong:** Copying header-grain fields (`shipping_usd`, `order_discount_usd`) onto every line row of an OBT table without allocation. Any BI user running `SUM(shipping_usd)` silently double- or triple-counts shipping.
- ✅ **Right:** Either exclude order-header measures from line-grain OBT tables or explicitly allocate them (line-1 assignment or pro-rata fractional split) and name them clearly (`allocated_shipping_usd`).
- ❌ **Wrong:** Trying to model balance sheets, warehouse inventory snapshots, and multi-entity supply chains solely inside an entity-centric Activity Schema stream.
- ✅ **Right:** Use **Activity Schema** for single-entity behavioral funnels and growth attribution; use **Kimball Star Schemas** for multi-entity operational, financial, and inventory reporting.
- ❌ **Wrong:** Skipping `dim_date` or `dim_product` standardization in OBT so every derived flat table invents slightly different fiscal-quarter or category labels.
- ✅ **Right:** Build OBT marts *strictly as downstream projections* joined from your conformed Star Schema dimensions so definitions stay 100% unified.

## When to Use & Comparisons

| Workload / Use Case | Best Schema Choice | Rationale |
| :--- | :--- | :--- |
| **Core enterprise warehouse with changing dimensions** | **Kimball Star Schema** | Isolates dimension updates to small tables; supports drill-across |
| **High-speed self-serve BI / ML training features (frozen snapshot)** | **Derived OBT Mart** (built from Star) | Zero runtime joins; fast columnar scans; ideal for scikit-learn / Tableau extracts |
| **Product growth funnels & multi-touch user journeys** | **Activity Schema** | Uniform 10-column event model eliminates dozens of bespoke funnel joins |

**Rule of thumb:** Treat **Kimball Star Schema** as the governing truth of your Gold warehouse; materialize **OBT** as a thin, downstream consumption layer when BI tool join limits or dashboard SLAs demand zero-join scans, and pair with **Activity Schema** for product event sequencing.

## Key Takeaways

- **One Big Table (OBT)** trades join time for **write amplification**: fast zero-join reads, but expensive multi-TB rewrites whenever Type 1 dimension attributes change retroactively.
- Never repeat header-level measures onto line-grain OBT rows without explicit allocation (`ROW_NUMBER() = 1` or pro-rata split).
- **Activity Schema** unifies behavioral timelines under a single schema (`entity_id, ts, activity`), simplifying funnel and lag queries via windowing and temporal self-joins.
- Keep a **conformed Star Schema** underneath OBT marts so every flat BI table inherits consistent business definitions.
