---
id: dm-modeling-checklists-and-antipatterns
moduleId: mod-4
order: 2
title: Modeling Checklists & Anti-Patterns: Fan-Out, Chasm Trap, Mixed-Grain & Dimension Patterns
estimatedMinutes: 16
tags: [Reference, Anti-Patterns, Junk Dimension, Degenerate Dimension, Factless Fact, Mini-Dimension]
linkedChallengeIds: [dm-grain-fanout-fix, dm-degenerate-dim-order-rollup]
---

## Diagnosing Silent Dimensional Bugs and Schema Anti-Patterns

Even engineers who know the theory of Star Schemas routinely ship subtle structural bugs: joining two `1:N` fact tables together and multiplying revenue, leaving `NULL` foreign keys that silently drop financial rows in `INNER JOIN` dashboards, or stuffing 20 boolean flags onto a fact table until every query requires a maze of joins.

Because dimensional bugs rarely throw SQL syntax errors—they silently output plausible-looking wrong numbers—you need a sharp diagnostic vocabulary. This reference catalogs the **classic modeling anti-patterns** (exact failure mechanics and fixes), the **essential dimensional patterns** that keep schemas lean, and an actionable **pre-merge review checklist** for every schema pull request.

## Classic Modeling Anti-Patterns Reference

```diagram title="Fan-Out Trap vs Chasm Trap vs Conformed Drill-Across"
FAN-OUT TRAP (1:N):
  order O-100 ($15 ship) ──▶ 2 lines ──▶ $15 counted 2x = $30!

CHASM TRAP (N:1:M):
  2 lines ◀── order O-100 ──▶ 2 shipments ──▶ 2 x 2 = 4x inflation!

FIX (Pre-Aggregate Each Fact to Conformed Grain):
  lines_agg(O-100) ──▶ [order_id] ◀── ship_agg(O-100)  (1:1 join!)
```

| Anti-Pattern | Symptom in Production | Exact Failure Mechanics | Canonical Fix |
| :--- | :--- | :--- | :--- |
| **Fan-Out Trap** | Joining `orders` (`1`) to `order_lines` (`N`) and summing `shipping_usd` | Every order header column repeats once per line item; `O-100` with 3 lines reports `3×` shipping revenue | Keep `shipping_usd` on `fct_order_headers` (order grain) or allocate pro-rata across lines at ETL time |
| **Chasm Trap** | Joining `orders` simultaneously to `order_lines` (`1:N`) and `shipments` (`1:N`) | Two independent `1:N` branches form a local Cartesian product (`2 lines × 2 shipments = 4 rows`), inflating *both* line and shipment totals | Pre-aggregate each child fact to `order_id` in separate CTEs before joining (**Conformed Drill-Across**) |
| **`SUM(DISTINCT)` Patch** | Writing `SUM(DISTINCT h.shipping_usd)` to mask a fan-out join | If two different orders (`O-100` and `O-105`) both happen to have `$15.00` shipping, `DISTINCT` collapses them into one `$15.00`—silently undercounting revenue! | Never patch grain errors with `DISTINCT`; isolate or pre-aggregate to the exact grain |
| **Mixed-Grain Facts** | Storing `order_total_usd` and `line_gross_usd` in the same fact table | Any `SUM(order_total_usd)` inflates totals on multi-line orders; analysts forget which columns require `MAX()` vs `SUM()` | Enforce **one fact table = one declared atomic grain** |
| **Null Foreign Keys** | Leaving `customer_sk = NULL` or `promo_sk = NULL` on fact rows | BI tools default to `INNER JOIN`, silently dropping every order with a `NULL` FK (or breaking `NOT IN` / `GROUP BY` expectations) | Seed every dimension with explicit `-1` (`Unknown`) and `-2` (`N/A`) rows; never store `NULL` FKs on facts |
| **Over-Snowflaking** | Splitting `dim_product → dim_brand → dim_subcat → dim_cat` in OLAP | Forces 4+ extra joins per query while saving negligible bytes in dictionary-encoded columnar storage | Flatten dimension hierarchies into Star Schema tables (`dim_product`) |
| **Centipede Fact Table** | Placing 25–40 separate tiny foreign keys (individual booleans, statuses, flags) on one fact | Bloats fact row width, multiplies dimension joins per query, and confuses BI users | Consolidate low-cardinality flags and enums into a single **Junk Dimension** |
| **Implicit Function Filter** | Writing `WHERE YEAR(order_date) = 2025` or `CAST(ts AS DATE) = ...` | Prevents storage engines from using micro-partition min/max zone maps and B-tree indexes, forcing full-table scans | Filter raw partition columns with half-open ranges (`>= DATE '2025-01-01' AND < DATE '2026-01-01'`) or join `dim_date` |
| **EAV in Analytics** | Storing `(entity_id, attr_name, attr_value)` Key-Value rows in Gold BI tables | Requires painful multi-self-join pivots for every report and loses SQL column typing | Pivot fixed analytical attributes into typed columns during Silver→Gold ETL; reserve `VARIANT`/JSON for unmodeled raw payloads |

## Essential Dimensional Patterns Reference

| Pattern | When to Use | Physical Shape & Key Design | Edge Cases & Watchouts |
| :--- | :--- | :--- | :--- |
| **Factless Fact Table** | Recording events (`student_attendance`) or eligibility/coverage (`promo_eligible_skus`) that have *zero* numeric measures | Contains only dimension FKs (`date_key, student_sk, course_sk`); optionally adds dummy `event_cnt = 1` | Clarify **event factless** (what happened) vs. **coverage factless** (what *could* happen, e.g., items on promo that sold `0` units) |
| **Junk Dimension** | Removing 5–20 independent low-cardinality flags (`is_gift`, `payment_method`, `device_os`, `is_first_order`) from a fact table | Single `dim_order_flags` table keyed by `flags_sk = MD5(flag1 \| flag2 \| ...)` storing all observed combinations | Never include high-cardinality fields (`promo_code`, `user_agent`) or the Cartesian combinations will explode into millions of rows! |
| **Degenerate Dimension** | Transaction control numbers (`order_id`, `invoice_number`, `pos_ticket_id`) needed for grouping/distinct counts | Stored directly as a column on `fct_order_lines` with **no** accompanying `dim_order` table | Keep strictly as an identifier; once you add 3+ order-header attributes (`shipping_usd`, `promo_code`), promote a separate `fct_order_headers` |
| **Mini-Dimension (SCD4)** | Rapidly changing or demographic-banded attributes (`age_band`, `credit_score_band`, `ltv_decile`) on huge customer tables | Separate `dim_customer_profile_mini(profile_sk, ...)` containing only distinct band combinations; fact holds both `customer_sk` and `profile_sk` | Continuous values (`exact_credit_score = 742`) must be discretized into bands (`720-759`) or the mini-dimension explodes like SCD2 |
| **Role-Playing Dimension** | One physical entity referenced in multiple distinct capacities on a single fact row (`order_date`, `ship_date`, `delivery_date`; `buyer`, `seller`) | Single physical `dim_date` / `dim_user` joined multiple times under SQL aliases (or exposed via role-named views) | Never duplicate `dim_date` physically into `dim_order_date` and `dim_ship_date`—holiday updates drift out of sync |
| **Inferred Stub Member** | Streaming fact arrives before its parent CRM dimension record has synced | Temporary row in `dim_customer` with deterministic `customer_sk`, `valid_from = '1900-01-01'`, `is_inferred = true`, and `'UNKNOWN'` labels | Create **one stub per missing natural key**—never map all late customers to one shared `-1` row—then backfill attributes in place later |

## Pre-Merge Schema Review Checklist

Run every new Silver/Gold table PR through these seven gates before merging:

1. **Grain Statement:** Does the schema YAML state *"one row represents..."* and enforce a `unique` + `not_null` test on that exact key?
2. **Additivity Annotation:** Are semi-additive balances (`eop_*`) and non-additive ratios (`*_pct`) separated from additive flows, with base numerators/denominators preserved?
3. **Zero Null Foreign Keys:** Are all dimension foreign keys `NOT NULL`, defaulting missing/inapplicable links to `-1` (`Unknown`) or `-2` (`N/A`)?
4. **No Chasm / Fan-Out Traps:** Do all metrics on the table strictly share the declared grain (no header fees copied onto line rows without explicit allocation)?
5. **Half-Open Temporal Bounds:** Do all SCD2 tables use `[valid_from, valid_to)` with `'9999-12-31'` active sentinel and pass gap/overlap checks?
6. **Idempotent Backfills:** Do deterministic hash surrogate keys and `MERGE`/`DELETE+INSERT` partition writes produce identical outputs when rerun?
7. **Naming & Units:** Do all columns carry explicit units (`_usd`, `_cents`, `_sec`) and consistent prefixes (`fct_`, `dim_`, `brg_`)?

## Worked Examples

Inspect `orders_fanout`, where `O-100` (`$15` shipping) has `2` line items and `2` shipments, `O-101` (`$20` shipping) has `2` line items and `1` shipment, and `O-102` (`$12` shipping) has `1` line item and `1` shipment. True company shipping revenue is `$15 + $20 + $12 = $47.0`.

**Example 1: Exposing the Chasm Trap & Broken `SUM(DISTINCT)` Patch**

Watch how joining `fact_order_headers` simultaneously to both `1:N` child tables (`fact_order_lines` and `fact_shipments`) causes a `2 × 2` Chasm Trap—and compare it with reading shipping strictly at its declared `fact_order_headers` grain:

*(Uses preloaded table(s) `fact_order_headers`, `fact_order_lines`, `fact_shipments` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="orders_fanout"
WITH naive_join AS (
  SELECT
    SUM(h.shipping_usd) AS fanout_inflated_shipping,
    SUM(DISTINCT h.shipping_usd) AS distinct_broken_if_tied
  FROM fact_order_headers h
  JOIN fact_order_lines l ON h.order_id = l.order_id
  JOIN fact_shipments s ON h.order_id = s.order_id
),
proper_grain AS (
  SELECT SUM(shipping_usd) AS true_shipping_usd
  FROM fact_order_headers
)
SELECT
  n.fanout_inflated_shipping,
  n.distinct_broken_if_tied,
  p.true_shipping_usd
FROM naive_join n
CROSS JOIN proper_grain p;
```

**Expected Output:**

| `fanout_inflated_shipping` | `distinct_broken_if_tied` | `true_shipping_usd` |
| :--- | :--- | :--- |
| `112.0` | `47.0` | `47.0` |

**Step-by-step trace:**
1. In `naive_join`, `O-100` joins to `2` lines (`L-1`, `L-2`) and `2` shipments (`S-1`, `S-2`), multiplying into `2 × 2 = 4` rows—each carrying `h.shipping_usd = 15.0` (`4 × 15 = $60.0`).
2. `O-101` joins to `2` lines and `1` shipment (`2 × 1 = 2` rows × `$20 = $40.0`). `O-102` stays `1 × 1 = 1` row (`$12.0`). Summing `h.shipping_usd` produces `$60 + $40 + $12 = $112.0`—more than double the real `$47.0`!
3. Here `SUM(DISTINCT h.shipping_usd)` happens to return `$47.0` only by pure luck because `$15`, `$20`, and `$12` are three distinct numbers. The moment a fourth order `O-103` also has `$15.0` shipping, `SUM(DISTINCT)` silently ignores `O-103` and stays stuck at `$47.0` instead of `$62.0`!
4. `proper_grain` sums `shipping_usd` directly on `fact_order_headers` (where `1 row = 1 order`), returning `$47.0` unconditionally.

**Example 2: Degenerate Dimension KPI Calculation (`fact_order_lines`)**

Keeping `order_id` directly on `fact_order_lines` as a degenerate dimension lets us compute distinct order counts and Average Order Value (AOV) in one scan without maintaining a separate `dim_order` table:

```sql runnable="sql" dataset="orders_fanout"
SELECT
  COUNT(DISTINCT order_id) AS order_count,
  SUM(qty * unit_price_usd) AS total_line_revenue_usd,
  ROUND(SUM(qty * unit_price_usd) / COUNT(DISTINCT order_id), 2) AS avg_order_value_usd
FROM fact_order_lines;
```

**Expected Output:**

| `order_count` | `total_line_revenue_usd` | `avg_order_value_usd` |
| :--- | :--- | :--- |
| `3` | `400.0` | `133.33` |

**Step-by-step trace:**
1. `fact_order_lines` contains `5` rows across `3` distinct `order_id`s (`O-100: $180`, `O-101: $140`, `O-102: $80`).
2. `COUNT(DISTINCT order_id)` collapses the `5` lines to `3` orders, `SUM(qty * unit_price_usd)` totals `$400.0`, and dividing after aggregation yields exact AOV (`400.0 / 3 = 133.33`).

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Leaving `product_sk = NULL` on a promotional credit or service fee row in `fct_order_lines` because no physical SKU applied. Downstream dashboards using `INNER JOIN dim_product` silently drop all service-fee revenue!
- ✅ **Right:** Map non-applicable dimension links to a seeded `-1` (`'Unknown'`) or `-2` (`'N/A - Service Fee'`) row in `dim_product` so `INNER JOIN` stays 100% lossless.
- ❌ **Wrong:** Putting `promo_code` (thousands of marketing codes) or `ip_address` inside a **Junk Dimension** alongside `is_gift` and `payment_method`. The junk dimension explodes into millions of rows, becoming larger than the fact table itself.
- ✅ **Right:** Keep only low-cardinality booleans and tiny enums (`< 100k` total combinations) in a Junk Dimension; place high-cardinality strings in their own dedicated dimension or as degenerate columns.
- ❌ **Wrong:** Patching a Chasm or Fan-Out trap in a BI SQL query using `SUM(DISTINCT amount)` or `AVG(amount)` per order.
- ✅ **Right:** Isolate each grain into its own fact table (`fct_order_headers`, `fct_order_lines`, `fct_shipments`) and combine metrics only after pre-aggregating each table to the shared conformed key.
- ❌ **Wrong:** Filtering partitioned fact tables with `WHERE DATE_TRUNC('month', order_ts) = DATE '2025-05-01'`. Wrapping the column in a function disables partition/micro-partition pruning on most engines.
- ✅ **Right:** Filter with sargable half-open bounds (`WHERE order_ts >= TIMESTAMP '2025-05-01 00:00:00' AND order_ts < TIMESTAMP '2025-06-01 00:00:00'`) or join `dim_date`.

## When to Use & Comparisons

| Schema Problem | Recommended Dimensional Pattern | Why It Works |
| :--- | :--- | :--- |
| **15 low-cardinality flags cluttering a fact table** | **Junk Dimension** (`dim_order_flags`) | Compresses 15 columns into one compact `flags_sk` |
| **Tracking attendance/clicks with zero dollar amounts** | **Factless Fact Table** | Records event occurrence or coverage cleanly via FKs only |
| **Counting distinct orders without a 1:1 `dim_order`** | **Degenerate Dimension** (`order_id` on fact) | Avoids useless 1:1 join while enabling `COUNT(DISTINCT)` |
| **Joining `fct_order_lines` and `fct_shipments` safely** | **Conformed Drill-Across** (CTE pre-agg) | Eliminates `N × M` Chasm Trap multiplication |
| **Rapidly changing credit score / tier bands** | **Mini-Dimension (SCD4)** | Stops 50M-row `dim_customer` from exploding via SCD2 |

**Rule of thumb:** Whenever a fact query needs `DISTINCT` inside `SUM(...)` or drops rows under `INNER JOIN`, treat it as a red-alert schema bug—not a SQL tweak—and trace the underlying grain and foreign-key completeness immediately.

## Key Takeaways

- Never hide a **Fan-Out** or **Chasm Trap** behind `SUM(DISTINCT)`—separate distinct business grains into separate fact tables and combine them only via pre-aggregated CTEs (**Conformed Drill-Across**).
- Replace `NULL` foreign keys on every fact table with explicit `-1` (`Unknown`) / `-2` (`N/A`) dimension rows so `INNER JOIN`s never drop financial rows.
- Keep fact tables narrow and fast using **Degenerate Dimensions** for transaction IDs, **Junk Dimensions** for low-cardinality flags, and **Mini-Dimensions** for fast-changing banded attributes.
- Enforce the 7-point **Pre-Merge Schema Review Checklist** (grain uniqueness, additivity, non-null FKs, no fan-out, half-open SCD2 bounds, idempotency, explicit units) in CI before shipping any new table.
