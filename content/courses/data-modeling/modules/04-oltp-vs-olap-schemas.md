---
id: dm-oltp-vs-olap-schemas
moduleId: mod-2
order: 2
title: OLTP vs OLAP: Choosing Normalized vs Dimensional Schemas
estimatedMinutes: 14
tags: [OLTP, OLAP, Dimensional Modeling, Star Schema, Normalization]
---

## Divergent Workload Demands Between Operational OLTP and Analytical OLAP

### Transactional Writes vs. Analytical Scans

An operational checkout service processing 5,000 orders per minute and an analytical warehouse generating quarterly category-margin reports solve fundamentally opposite engineering problems.

- **OLTP (Online Transaction Processing):** Optimizes for tiny, concurrent, row-level reads and writes (`INSERT`, `UPDATE`, `DELETE`) with strict ACID guarantees.
- **OLAP (Online Analytical Processing):** Optimizes for scanning millions or billions of historical rows at once to compute aggregations, cohorts, and trends.

### Failure Modes of BI Directly on OLTP Replicas

Connecting Looker, Tableau, or Power BI directly to a 15-table normalized OLTP replica creates two immediate failures:

- **Query & I/O degradation:** Multi-hop normalized joins (`order_items → orders → customers → addresses → regions`) degrade analytical query latency and lock or thrash operational I/O.
- **Silent history rewrites:** OLTP tables overwrite attributes in place—so when a customer upgrades from `'FREE'` to `'ENT'`, every historical query against the OLTP replica silently rewrites past revenue under the wrong tier.

### Bridging 3NF Apps to Dimensional Warehouses

Conversely, trying to serve live application checkouts from a denormalized OLAP table creates lock contention and update anomalies. Modern data architecture bridges the two: OLTP apps write to 3NF/BCNF databases, CDC or batch pipelines extract changes into a warehouse, and transformation models project them into dimensional **Star Schemas**.

## Physical Storage Engines: Row-Oriented vs. Columnar

The divide between OLTP and OLAP begins with how bytes are laid out on disk and in memory:

- **Row-Oriented Storage (PostgreSQL, MySQL, SQL Server):** Stores all columns of row 1 contiguously on a disk page (`[O-1, C-1, 2025-05-01, PAID]`), followed by row 2. Fetching or updating a single order by `order_id` requires reading just one 8 KB page—blazingly fast for point transactions, wasteful when an analytical query only needs `SUM(amount)` across 100 million rows and must read 40 unused string columns off disk.
- **Columnar Storage (Snowflake, BigQuery, DuckDB, Parquet):** Stores all values of a single column contiguously (`[2025-05-01, 2025-05-03, ...]`, `[PAID, PAID, ...]`). Analytical queries read *only* the 3–4 columns referenced in `SELECT`, `WHERE`, and `GROUP BY`. Moreover, because adjacent values in a column share the same type and often repeat (`'US-EAST'`, `'PRO'`), columnar engines apply **dictionary encoding**, **run-length encoding (RLE)**, and **min/max zone maps**, shrinking repeated dimension strings by 10×–50×.

## Schema Shape: Deep 3NF Chains vs. Shallow Star Joins

```diagram title="OLTP (Normalized Writes) vs OLAP (Dimensional Reads)"
OLTP (3NF, Row-Oriented)             OLAP (Star Schema, Columnar)
[Orders] ──▶ [OrderItems]            [DimCustomer] ──┐
   │             │                                   ▼
   ▼             ▼                   [DimDate] ───▶ [FactOrderLines]
[Customers]  [Products]                              ▲
                                     [DimProduct] ───┘
Goal: Mutate 1 entity safely         Goal: Scan 100M rows in < 2s
```

In a 3NF OLTP schema, foreign keys live strictly on the direct parent entity (`oltp_order_items` knows `order_id`, *not* `customer_id`, because `order_id → customer_id` would be a 3NF transitive dependency).

In OLAP, we **intentionally pre-join** `customer_id`, `order_date`, and `sku` onto the atomic fact table (`fct_order_lines`) during ETL so analytical queries join every dimension in **a single hop**—avoiding costly runtime hops through `oltp_orders`.

## Comprehensive Workload & Architecture Comparison

| Dimension | OLTP (Operational / Transactional) | OLAP (Analytical / Warehouse) |
| :--- | :--- | :--- |
| **Primary Workload** | High-concurrency point reads/writes (`WHERE order_id = ?`) | Low-concurrency, heavy scans, `GROUP BY`, windowing |
| **Target Latency** | Single-digit milliseconds (`< 10 ms`) | Sub-second to a few minutes |
| **Storage Layout** | Row-oriented pages + B-tree indexes | Columnar blocks/Parquet + zone maps / clustering |
| **Schema Design** | Normalized (**3NF / BCNF**) | Dimensional (**Star Schema**, Data Vault, or OBT) |
| **History Handling** | Current state only (overwrites in place) | Preserves point-in-time history (SCD2, periodic snapshots) |
| **Redundant Strings** | Strictly forbidden (stops update anomalies) | Embraced in dimensions (dictionary-compressed, read-only) |
| **Join Depth** | Deep chains (6–15 normalized tables) | Shallow 1-hop star joins around central fact |
| **Data Volume per Query** | 1 to 100 rows | Millions to billions of rows |

## Why OLAP Denormalization Does Not Reintroduce Update Anomalies

A common confusion is thinking OLAP Star Schemas "break normalization rules carelessly." In reality, OLAP pipelines **enforce single-source updates inside ETL/ELT**, not via live ad-hoc row mutations:

- Operational mutations happen safely once in the 3NF OLTP database.
- Nightly or streaming ETL transforms read that clean 3NF state and **atomically rebuild or merge** the warehouse dimension (`dim_customer`) and fact (`fct_order_lines`) tables.
- Because BI users have **read-only** access to the warehouse, no end user can partially update Ava's city on half her orders—eliminating update anomalies operationally while enjoying 1-hop read performance.

## Worked Examples

Compare answering a core executive question—*"What is gross revenue by customer tier and product category?"*—using a multi-hop normalized OLTP schema versus an OLAP dimensional projection over `oltp_orders`.

| Input Table | Sample Contents in `oltp_orders` |
| :--- | :--- |
| `oltp_customers` | `C-1` (`PRO`), `C-2` (`FREE`), `C-3` (`ENT`) |
| `oltp_products` | `SKU-A` (`Accessories`), `SKU-B` (`Peripherals`), `SKU-C` (`Displays`) |
| `oltp_orders` | `O-1` (`C-1`), `O-2` (`C-1`), `O-3` (`C-2`) |
| `oltp_order_items` | `O-1` (`SKU-A` qty 2 @ `$50`, `SKU-B` qty 1 @ `$80`), `O-2` (`SKU-B` qty 1 @ `$80`), `O-3` (`SKU-A` qty 1 @ `$50`) |

**Example 1: Multi-Hop Normalized OLTP Aggregation**

Because `oltp_order_items` keeps `customer_id` normalized away in `oltp_orders`, even a two-attribute breakdown forces joining four tables in sequence:

*(Uses preloaded tables `oltp_customers`, `oltp_orders`, `oltp_order_items`, and `oltp_products` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="oltp_orders"
SELECT
  c.tier AS customer_tier,
  p.category AS product_category,
  SUM(i.qty * i.unit_price_usd) AS gross_revenue_usd
FROM oltp_order_items i
JOIN oltp_orders o ON i.order_id = o.order_id
JOIN oltp_customers c ON o.customer_id = c.customer_id
JOIN oltp_products p ON i.sku = p.sku
GROUP BY c.tier, p.category
ORDER BY gross_revenue_usd DESC, c.tier;
```

**Expected Output:**

| `customer_tier` | `product_category` | `gross_revenue_usd` |
| :--- | :--- | :--- |
| `PRO` | `Peripherals` | `160.0` |
| `PRO` | `Accessories` | `100.0` |
| `FREE` | `Accessories` | `50.0` |

**Step-by-step trace:**
1. Every row in `oltp_order_items` (`4` lines) must join `oltp_orders` solely to retrieve `o.customer_id` and `o.order_date`. On a 500M-row table, shuffling 500M lines against 200M order headers on every BI dashboard refresh consumes huge memory and I/O.
2. Worse, if an analyst accidentally also joins `oltp_orders` to a `shipments` table (`1:N`), every line item multiplies by shipment count, silently inflating `SUM(i.qty * i.unit_price_usd)`.
3. Finally, `oltp_customers` (`c.tier`) and `oltp_products` (`p.category`) attach descriptive labels, and `GROUP BY` produces `($160, $100, $50)` totaling `$310.0`.

**Example 2: Building an OLAP Star Fact & Dimension Projection**

In the warehouse transformation layer, our pipeline pushes header keys (`customer_id`, `order_date`) and derived additive line measures (`line_gross_usd`) down onto `fct_order_lines` once, so downstream queries join dimensions directly in one hop:

```sql runnable="sql" dataset="oltp_orders"
WITH fct_order_lines AS (
  SELECT
    i.order_id,
    i.line_num,
    o.customer_id,
    o.order_date,
    i.sku,
    i.qty,
    i.qty * i.unit_price_usd AS line_gross_usd
  FROM oltp_order_items i
  JOIN oltp_orders o ON i.order_id = o.order_id
)
SELECT
  c.tier AS customer_tier,
  p.category AS product_category,
  SUM(f.line_gross_usd) AS gross_revenue_usd
FROM fct_order_lines f
JOIN oltp_customers c ON f.customer_id = c.customer_id
JOIN oltp_products p ON f.sku = p.sku
GROUP BY c.tier, p.category
ORDER BY gross_revenue_usd DESC, c.tier;
```

**Expected Output:** Identical `$160.0 / $100.0 / $50.0` totals, achieved with one fewer large fact-to-header join at query time.

**Step-by-step trace:**
1. The `fct_order_lines` CTE represents the materialized Gold fact table built once by ETL: `order_id` remains on the fact as a **degenerate dimension** for distinct order counts, while `customer_id` and `sku` become direct 1-hop foreign keys.
2. In the final `SELECT`, BI queries never touch an `orders` header table to slice line items by customer attributes—eliminating the risky multi-hop chain and shrinking query complexity.
3. Because `line_gross_usd` is pre-computed at the atomic line grain, every BI tool sums the exact same number without re-implementing `qty * unit_price_usd`.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Pointing Tableau, Looker, or Metabase directly at a production OLTP read-replica and exposing 20 normalized 3NF tables. Long analytical scans compete with replication lag and force every analyst to memorize multi-hop join paths.
- ✅ **Right:** Stream or batch-sync OLTP tables into a columnar analytical warehouse, then transform 3NF sources into governed **Star Schema** facts and dimensions.
- ❌ **Wrong:** Overwriting `dim_customer.tier` in place inside OLAP just as OLTP does, causing `C-1`'s May orders to vanish from the `'FREE'` cohort the moment Ava upgrades to `'PRO'`.
- ✅ **Right:** Track historically significant dimension attributes in OLAP using **Slowly Changing Dimensions (SCD Type 2)** so past facts stay pinned to the tier active at transaction time.
- ❌ **Wrong:** Trying to run live transactional `UPDATE` / `DELETE` point mutations on an append-only columnar Parquet/Iceberg OLAP table every 10 milliseconds.
- ✅ **Right:** Keep live high-concurrency row mutations in row-oriented OLTP (PostgreSQL/MySQL), and micro-batch CDC events into OLAP at 1–15 minute intervals.
- ❌ **Wrong:** Leaving `order_date` off `fct_order_lines` because "it already lives on `oltp_orders`." That forces every time-filtered query on a multi-TB line table to join `oltp_orders` just to prune dates!
- ✅ **Right:** Stamp `order_date_key` and `customer_sk` directly onto `fct_order_lines` so partition pruning and 1-hop star joins work out of the box.

## When to Use & Comparisons

| Decision Question | Choose OLTP (3NF / BCNF) | Choose OLAP (Star / Dimensional) |
| :--- | :--- | :--- |
| **Primary workload?** | Create, update, or fetch one order/user | Aggregate millions of historical rows |
| **Need ACID row locks & FKs?** | Yes (prevent double-spending / orphan lines) | No (pipelines validate and write batch snapshots) |
| **Acceptable string repetition?** | Zero (update anomalies break live app) | High in dimensions (columnar compression makes it cheap) |
| **Historical point-in-time state?** | Rarely (current state rules checkout) | Essential (audits, retention cohorts, YoY comparisons) |
| **Engine examples** | PostgreSQL, MySQL, DynamoDB, Spanner | Snowflake, BigQuery, DuckDB, Redshift, Iceberg |

**Rule of thumb:** Never ask one schema to serve both live checkout writes and executive multi-year analytics beyond early MVP scale. Once analytical queries touch > 1M rows or require historical state ("what tier was Ava on May 1?"), separate OLTP (3NF) from OLAP (Dimensional).

## Key Takeaways

- **OLTP** uses **3NF/BCNF** on row-oriented storage for fast, anomaly-free single-entity writes; **OLAP** uses **dimensional Star Schemas** on columnar storage for fast, intuitive analytical reads.
- Analytical warehouses intentionally trade ETL write-time effort (pre-joining header keys onto line facts and flattening dimensions) for read-time simplicity (1-hop star joins and partition pruning).
- Read-only BI access combined with deterministic ETL pipelines prevents denormalized dimensions from suffering operational update anomalies.
- Always preserve transaction-time context (`order_date`, `unit_price_usd`, SCD2 customer state) in OLAP rather than overwriting state in place like an OLTP database.
