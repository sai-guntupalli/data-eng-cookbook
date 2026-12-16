---
id: dm-case-study-ecommerce-marketplace
moduleId: mod-8
order: 1
title: Case Study: Designing an E-Commerce & Two-Sided Marketplace Warehouse
estimatedMinutes: 16
tags: [Case Study, E-Commerce, Marketplace, Multi-Currency, Grain, Star Schema]
linkedChallengeIds: [dm-grain-fanout-fix, dm-conformed-drill-across]
---

## Navigating Multi-Grain Checkout, Two-Sided Actors, and Fee History in E-Commerce

On the surface, e-commerce and two-sided marketplaces (such as Amazon, Etsy, or Airbnb) sound simple: *"buyers purchase items from sellers."* The moment you model real production operations, however, five complex requirements collide simultaneously:
1. **Multi-Grain Transactions:** An order has a header (`shipping_usd`, `order_discount_usd`), multiple line items (`sku`, `qty`, `unit_price`), **multiple split shipments** (`1` order → `2` boxes via UPS and FedEx), and **partial refunds**.
2. **Two-Sided Actors:** Every transaction involves both a **buyer** and a **seller**, and the same user account often acts as a buyer on Monday and a seller on Friday.
3. **Price & Fee History:** Catalog list prices and seller commission take-rates change over time—yet historical Gross Merchandise Value (GMV) and marketplace revenue must stay frozen at checkout time.
4. **Multi-Currency Checkout:** Buyers pay in EUR, GBP, or JPY while Finance reports consolidated USD P&L.

Walking through this complete warehouse design ties together grain isolation, role-playing SCD2 dimensions, conformed drill-across, and multi-currency additivity in one cohesive blueprint.

## Marketplace Bus Matrix & Grain Separation

First, apply Kimball's Bus Matrix to split the domain into **four distinct fact tables** at their natural atomic grains—never mixing header fees, line items, shipments, and refunds into a single table:

```diagram title="E-Commerce & Marketplace Star Schema Blueprint"
[dim_user_scd2 (Buyer)] ──┐                      ┌──▶ [dim_product]
                          ▼                      │
[dim_user_scd2 (Seller)] ▶ [fct_order_lines] ────┼──▶ [dim_date (Order)]
                           (1 row / line item)   │
                           grain: order_line_sk  └──▶ [dim_currency]

Separate Grain Facts (Combined ONLY via Conformed Drill-Across):
  • fct_order_headers (1 row/order_id):   shipping_usd, order_discount
  • fct_shipments     (1 row/shipment):   carrier_cost_usd, dates
  • fct_refunds       (1 row/refund_id):  refund_usd, refund_reason
```

| Business Process | Fact Table & Type | Declared Atomic Grain | Core Measures |
| :--- | :--- | :--- | :--- |
| **Order Checkout Headers** | `fct_order_headers` (Transaction) | `1` row per `order_id` | `shipping_usd`, `order_discount_usd` |
| **Order Line Items** | `fct_order_lines` (Transaction) | `1` row per `order_line_sk` (`order_id, line_num`) | `qty`, `line_gross_local`, `line_gross_usd`, `take_rate_fee_usd` |
| **Package Fulfillment** | `fct_shipments` (Accumulating Snapshot) | `1` row per `shipment_id` | `ship_cost_usd`, milestone keys (`packed`, `shipped`, `delivered`) |
| **Customer Refunds** | `fct_refunds` (Transaction) | `1` row per `refund_id` | `refund_usd`, `restock_fee_usd` |

## Role-Playing Users (`buyer_sk`, `seller_sk`) & Historical Commission Freeze

Instead of maintaining separate `dim_buyer` and `dim_seller` tables that drift out of sync when a user does both, maintain **one conformed `dim_user_scd2`** containing shared identity attributes (`country`, `kyc_tier`, `seller_fee_tier`) with `[valid_from, valid_to)`.
- `fct_order_lines` holds **both** `buyer_sk` and `seller_sk` resolved **As-Of `order_ts`** against `dim_user_scd2`.
- Even with `seller_sk` tracking historical commission tiers, always snapshot the exact **`take_rate_fee_usd`** and checkout **`unit_price_local`** directly onto `fct_order_lines` at transaction time—because flash promotions and negotiated overrides frequently differ from the seller's standard tier!

## Multi-Currency Additivity Blueprint

Never convert currencies dynamically using today's `dim_currency.fx_rate` or `AVG(fx_rate)`. On every `fct_order_lines` row, store:
- `currency_code` (transaction currency, e.g., `'EUR'`)
- `unit_price_local` and `line_gross_local` (`DECIMAL(18, 2)`)
- `fx_rate_to_usd` (`DECIMAL(18, 8)` captured at order settlement time)
- `line_gross_usd` (`DECIMAL(18, 2)` materialized as `line_gross_local * fx_rate_to_usd`)

Because `line_gross_usd` is pre-converted at the atomic row grain, Finance can run `SUM(line_gross_usd)` across all countries, dates, and SKUs as a strictly additive flow!

## Conformed Drill-Across for Marketplace P&L

To answer *"What is Net GMV and Shipping Margin per customer?"*, you cannot join `fct_order_lines` directly to `fct_shipments` or `fct_refunds` on `order_id` (an order with 2 lines and 2 boxes triggers a `2 × 2` Chasm Trap!). Instead, aggregate `fct_order_lines`, `fct_shipments`, and `fct_refunds` independently to `order_id` in separate CTEs, then join them onto `fct_order_headers` (`1` row per `order_id`).

## Worked Examples

Inspect `orders_fanout`, which models a realistic mini-marketplace slice across four tables:
- `fact_order_headers`: `O-100` (`C-1`, `$15` shipping, `$10` discount), `O-101` (`C-2`, `$20` shipping, `$0` discount), `O-102` (`C-1`, `$12` shipping, `$5` discount).
- `fact_order_lines`: `O-100` (`2×$50 + 1×$80 = $180`), `O-101` (`1×$50 + 3×$30 = $140`), `O-102` (`1×$80 = $80`).
- `fact_shipments`: `O-100` split across **2 boxes** (`UPS $9 + FEDEX $8 = $17`), `O-101` (`$14`), `O-102` (`$11`).
- `fact_refunds`: `O-100` has `1` partial refund (`$50`).

**Example 1: End-to-End Marketplace P&L Drill-Across (`orders_fanout`)**

*(Uses preloaded table(s) `fact_order_headers`, `fact_order_lines`, `fact_shipments`, `fact_refunds` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="orders_fanout"
WITH lines_agg AS (
  SELECT
    order_id,
    SUM(qty) AS units_sold,
    SUM(qty * unit_price_usd) AS gross_gmv_usd
  FROM fact_order_lines
  GROUP BY order_id
),
ship_agg AS (
  SELECT
    order_id,
    COUNT(*) AS package_count,
    SUM(ship_cost_usd) AS carrier_cost_usd
  FROM fact_shipments
  GROUP BY order_id
),
refund_agg AS (
  SELECT
    order_id,
    SUM(refund_usd) AS refund_usd
  FROM fact_refunds
  GROUP BY order_id
)
SELECT
  h.customer_id,
  COUNT(*) AS order_count,
  SUM(l.units_sold) AS total_units,
  SUM(l.gross_gmv_usd) AS gross_gmv_usd,
  SUM(h.order_discount_usd) AS discount_usd,
  SUM(COALESCE(r.refund_usd, 0.0)) AS refund_usd,
  SUM(l.gross_gmv_usd - h.order_discount_usd - COALESCE(r.refund_usd, 0.0)) AS net_gmv_usd,
  SUM(h.shipping_usd - COALESCE(s.carrier_cost_usd, 0.0)) AS shipping_margin_usd
FROM fact_order_headers h
LEFT JOIN lines_agg l ON h.order_id = l.order_id
LEFT JOIN ship_agg s ON h.order_id = s.order_id
LEFT JOIN refund_agg r ON h.order_id = r.order_id
GROUP BY h.customer_id
ORDER BY h.customer_id;
```

**Expected Output:**

| `customer_id` | `order_count` | `total_units` | `gross_gmv_usd` | `discount_usd` | `refund_usd` | `net_gmv_usd` | `shipping_margin_usd` |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `C-1` | `2` | `4` | `260.0` | `15.0` | `50.0` | `195.0` | `-1.0` |
| `C-2` | `1` | `4` | `140.0` | `0.0` | `0.0` | `140.0` | `6.0` |

**Step-by-step trace:**
1. Each CTE (`lines_agg`, `ship_agg`, `refund_agg`) reduces its `1:N` child fact table down to **at most 1 row per `order_id`**.
2. On `O-100` (`C-1`): `lines_agg` supplies `3` units / `$180.0`, `ship_agg` sums `UPS ($9) + FEDEX ($8) = $17.0` (`2` boxes), and `refund_agg` supplies `$50.0`.
3. On `O-102` (`C-1`): `1` unit / `$80.0`, `$5.0` discount, `$12.0` shipping charged vs. `$11.0` DHL cost, `$0.0` refund.
4. Aggregating `C-1` across both orders produces `gross_gmv_usd = $260.0`, `discount_usd = $15.0`, `refund_usd = $50.0`, `net_gmv_usd = $260 - $15 - $50 = $195.0`, and `shipping_margin_usd = ($15 + $12) - ($17 + $11) = -$1.0` (revealing that split shipments caused a `-$1` shipping loss on `C-1`!).
5. Notice `COALESCE(..., 0.0)` ensures `C-2` (`O-101`, zero refunds) evaluates `140.0 - 0.0 - 0.0 = 140.0` instead of collapsing to `NULL`.

**Example 2: Production Marketplace Multi-Currency Line Fact DDL**

```sql reference="Marketplace Line Fact Table DDL"
CREATE TABLE gold.fct_marketplace_order_lines (
  order_line_sk      VARCHAR(32) NOT NULL,    -- Deterministic MD5(order_id|line_num)
  order_id           VARCHAR(64) NOT NULL,    -- Degenerate dimension
  order_date_key     INTEGER NOT NULL,        -- Conformed dim_date FK
  buyer_sk           VARCHAR(32) NOT NULL,    -- Role-playing dim_user_scd2 (As-Of order_ts)
  seller_sk          VARCHAR(32) NOT NULL,    -- Role-playing dim_user_scd2 (As-Of order_ts)
  product_sk         VARCHAR(32) NOT NULL,    -- dim_product_scd2 (As-Of order_ts)
  qty                INTEGER NOT NULL,
  currency_code      CHAR(3) NOT NULL,
  unit_price_local   DECIMAL(18, 2) NOT NULL,
  line_gross_local   DECIMAL(18, 2) NOT NULL,
  fx_rate_to_usd     DECIMAL(18, 8) NOT NULL, -- Settlement-time FX rate
  line_gross_usd     DECIMAL(18, 2) NOT NULL, -- Additive USD GMV
  take_rate_fee_usd  DECIMAL(18, 2) NOT NULL  -- Snapshot marketplace commission
);
```

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Looking up `dim_seller.current_commission_rate` when querying 2024 marketplace revenue, retroactively shifting past take-rate earnings whenever seller tiers change.
- ✅ **Right:** Snapshot `take_rate_fee_usd` directly on `fct_marketplace_order_lines` at transaction time AND resolve `seller_sk` via SCD Type 2 for historical seller segmentation.
- ❌ **Wrong:** Maintaining separate, unconformed `dim_buyers` and `dim_sellers` tables in a two-sided marketplace. Cross-side cohorts (*"sellers who also buy"*) require fragile email matching.
- ✅ **Right:** Model all accounts in one conformed **`dim_user_scd2`** and join it as a **role-playing dimension** (`buyer_sk`, `seller_sk`).
- ❌ **Wrong:** Placing order-level `shipping_usd` and `order_discount_usd` directly onto `fct_order_lines` or joining `fct_order_lines` directly to `fct_shipments`.
- ✅ **Right:** Isolate order headers, line items, split shipments, and refunds into four distinct grain fact tables and combine them exclusively via **Conformed Drill-Across** CTEs.
- ❌ **Wrong:** Storing only `line_gross_local` and converting to USD on the fly with `SUM(local) * AVG(fx_rate)`.
- ✅ **Right:** Materialize `line_gross_usd = line_gross_local * fx_rate_to_usd` on each fact row at order time so USD totals stay strictly additive.

## When to Use & Comparisons

| Marketplace Question | Authoritative Fact Table | Why |
| :--- | :--- | :--- |
| **SKU GMV, units sold, category mix, seller take-rate** | `fct_marketplace_order_lines` | Atomic `order_line_sk` grain with frozen price & FX |
| **Order count, cart shipping charged, promo discounts** | `fct_order_headers` | Atomic `order_id` grain; zero line-item inflation |
| **Carrier costs, split-package rate, delivery SLA lag** | `fct_shipments` (Accumulating) | Tracks `shipment_id` milestones (`packed → shipped → delivered`) |
| **Refund rate, return reasons, Net GMV** | `fct_refunds` + Conformed Drill-Across | Handles partial/multiple refunds cleanly without fan-out |

**Rule of thumb:** In multi-process commerce warehouses, **never force two different business verbs into one fact table**. Give every process (`order_headers`, `order_lines`, `shipments`, `refunds`) its own declared grain over conformed `dim_user_scd2`, `dim_product`, and `dim_date`, and let drill-across CTEs or your semantic layer unify them on demand.

## Key Takeaways

- Separate **order headers**, **line items**, **split shipments**, and **refunds** into distinct fact tables at their natural grains, combining them via **Conformed Drill-Across** pre-aggregation.
- Use one conformed `dim_user_scd2` as a **role-playing dimension** (`buyer_sk`, `seller_sk`) resolved As-Of `order_ts`.
- Snapshot volatile checkout economics (`unit_price_local`, `take_rate_fee_usd`, `fx_rate_to_usd`, and materialized `line_gross_usd`) directly onto the fact row so historical financials never drift.
- Pair `fct_shipments` as an **Accumulating Snapshot** to catch split-shipment margin losses and carrier SLA bottlenecks without altering `fct_order_lines`.
