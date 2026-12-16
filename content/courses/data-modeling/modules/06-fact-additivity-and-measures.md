---
id: dm-fact-additivity-and-measures
moduleId: mod-3
order: 2
title: Fact Tables: Additive, Semi-Additive & Non-Additive Measures
estimatedMinutes: 14
tags: [Additive, Semi-Additive, Non-Additive, Measures, Inventory, Ratios]
linkedChallengeIds: [dm-periodic-monthly-snapshot]
---

## Measure Additivity Rules: Preventing Invalid SUMs on Stocks and Ratios

### Why Naive SUM() Breaks Inventory and Ratio Metrics

Suppose a retail warehouse holds `100` units of `SKU-A` on May 1, `85` on May 2, and `120` on May 3. If an analyst drags `qty_on_hand` into a BI chart spanning May 1–3 and leaves the default aggregation on `SUM()`, the dashboard proudly reports `305` units in stock—nearly triple the physical reality!

### Three Mathematical Classes of Fact Measures

Not every number in a fact table obeys addition the same way. Every numeric fact measure belongs to one of three mathematical classes: **additive**, **semi-additive**, or **non-additive**. Confusing them is one of the fastest ways to publish broken executive KPIs—inflating inventory balances, distorting gross margins by averaging unweighted percentages, or summing distinct customer counts across days.

Understanding the mathematical proof behind additivity gives you an exact rulebook for which columns belong on a fact table, how to store ratios and currencies safely, and which aggregations your semantic layer must forbid.

## The Mathematical Basis: Flows vs. Stocks vs. Ratios

Why can you sum `revenue_usd` across both warehouses and days, yet summing `qty_on_hand` across days produces nonsense? The distinction comes straight from accounting and physics:

- **Flow Variables (Additive):** Measure *change or volume occurring over a disjoint interval* (`qty_sold`, `revenue_usd`, `shipping_usd`, `duration_sec`). Because Tuesday's sales and Wednesday's sales are disjoint events, the total across `{Tuesday, Wednesday}` is literally $F(\text{Tue}) + F(\text{Wed})$. Summation distributes cleanly across **all** dimensions (store, SKU, customer, and time).
- **Stock / Level Variables (Semi-Additive):** Measure *instantaneous state at a point in time* (`qty_on_hand`, `account_balance_usd`, `eop_mrr_cents`, `headcount`). Because Monday's 100 boxes and Tuesday's 85 boxes overlap physically (85 of Monday's boxes are still sitting on the same shelf!), summing across time double-counts persistent stock. However, across **non-time** dimensions at a single fixed instant (`WH-EAST` + `WH-WEST` on May 3), stocks are disjoint and sum cleanly ($120 + 50 = 170$).
- **Intensive Ratios & Distinct Counts (Non-Additive):** Ratios (`gross_margin_pct`, `unit_price_usd`, `fx_rate`) and distinct counts (`distinct_active_users`) fail summation across **every** dimension. Let $a_i$ be profit and $b_i$ be revenue for order $i$:
  $$\frac{a_1 + a_2}{b_1 + b_2} \neq \frac{a_1}{b_1} + \frac{a_2}{b_2} \quad \text{and generally} \quad \frac{a_1 + a_2}{b_1 + b_2} \neq \frac{1}{2}\left(\frac{a_1}{b_1} + \frac{a_2}{b_2}\right)$$
  The average of ratios equals the ratio of sums **only** in the degenerate edge case where all denominators $b_i$ are identical!

```diagram title="Additivity Matrix Across Dimensions"
Measure Class | Across Store? | Across Time? | Safe SQL Pattern
--------------+---------------+--------------+-------------------------
Additive      | YES: SUM()    | YES: SUM()   | SUM(revenue_usd)
Semi-Additive | YES: SUM()    | NO!          | Rank latest date, then
              |               |              | SUM() across stores
Non-Additive  | NO!           | NO!          | SUM(num) / SUM(denom)
```

## Detailed Taxonomy & Storage Rules

| Measure Class | Common Examples | Safe Aggregations | Storage Best Practice |
| :--- | :--- | :--- | :--- |
| **Additive** | `qty_sold`, `gross_usd`, `cost_usd`, `discount_usd`, `refund_usd` | `SUM()` across every dimension (`date`, `sku`, `region`) | Store at atomic grain; watch for multi-grain fan-out |
| **Semi-Additive** | `qty_on_hand`, `ending_cash_usd`, `eop_mrr_cents`, `open_tickets` | `SUM()` across entities at a single timestamp; `LAST_VALUE` / `ARG_MAX(..., date)` or `AVG()` across time | Pair with `snapshot_date`; optionally store additive **net change** (`delta_qty`) beside ending balance |
| **Non-Additive (Ratios)** | `gross_margin_pct`, `unit_price_usd`, `conversion_rate`, `roas` | **Never `SUM()` or naive `AVG()`**; compute `SUM(numerator) / SUM(denominator)` after grouping | Store additive numerator and denominator (`revenue_usd`, `cost_usd`), not the ratio alone |
| **Non-Additive (Distinct Counts)** | `daily_active_users`, `order_count` (when stored on line grain) | Re-run `COUNT(DISTINCT user_id)` at the target `GROUP BY` grain | Never sum pre-aggregated `dau` across 30 days to get `mau`! |

## Multi-Currency & FX Conversion Proof

Multi-currency transactions combine all three pitfalls if modeled carelessly. Suppose Order 1 is `€100` when `EUR→USD = 1.10` (`$110`), and Order 2 is `€100` when `EUR→USD = 1.20` (`$120`). Because `fx_rate` is non-additive, computing `SUM(local_eur) * AVG(fx_rate) = 200 * 1.15 = $230` works *only* because both orders had equal `€100` value; if Order 2 were `€1,000`, `AVG(fx_rate)` would yield `€1,100 * 1.15 = $1,265` instead of the true `$110 + $1,200 = $1,310`!

**Solution:** Always materialize **both** `local_amount_cents`, `fx_rate_to_usd`, and the pre-converted additive `usd_amount_cents` (`local * transaction_fx`) directly on the fact row at ingestion time.

## Designing Semantic Guardrails

In cloud warehouses and BI tools, mark every semi-additive column explicitly (`eop_*` or `balance_*`) and configure semantic-layer metrics so end users cannot accidentally drag `qty_on_hand` into a default `SUM` pill across date ranges. For balances over a month or quarter, decide explicitly with Finance whether the business metric means **Period-End Balance** (`latest snapshot in range`) or **Average Daily Balance** (`SUM(daily_balance) / COUNT(DISTINCT snapshot_date)`).

## Worked Examples

Inspect `inventory_ledger`, which contains `fact_daily_inventory` (`3` days × `2` warehouses for `SKU-A`) and `fact_sku_sales` (`3` orders across `SKU-A` and `SKU-B`).

| `fact_daily_inventory` Sample | `WH-EAST` | `WH-WEST` | True Company Stock |
| :--- | :--- | :--- | :--- |
| `2025-05-01` | `100` | `60` | `160` |
| `2025-05-02` | `85` | `40` | `125` |
| `2025-05-03` | `120` | `50` | `170` |

**Example 1: Semi-Additive Inventory Balance (`SUM` Across Warehouses, Latest Across Time)**

Running `SUM(qty_on_hand)` over `fact_daily_inventory` without isolating a single snapshot date sums all 6 rows (`100+85+120+60+40+50 = 455`). Instead, rank each `(warehouse_id, sku)` partition by `snapshot_date DESC`, keep `rn = 1`, and *then* `SUM()` across warehouses:

```sql runnable="sql" dataset="inventory_ledger"
WITH latest_per_warehouse AS (
  SELECT
    warehouse_id,
    sku,
    snapshot_date,
    qty_on_hand,
    ROW_NUMBER() OVER (
      PARTITION BY warehouse_id, sku
      ORDER BY snapshot_date DESC
    ) AS rn
  FROM fact_daily_inventory
)
SELECT
  sku,
  MAX(snapshot_date) AS as_of_date,
  SUM(qty_on_hand) AS total_units_on_hand
FROM latest_per_warehouse
WHERE rn = 1
GROUP BY sku;
```

**Expected Output:**

| `sku` | `as_of_date` | `total_units_on_hand` |
| :--- | :--- | :--- |
| `SKU-A` | `2025-05-03` | `170` |

**Step-by-step trace:**
1. `ROW_NUMBER() OVER (PARTITION BY warehouse_id, sku ORDER BY snapshot_date DESC)` assigns `rn = 1` to `2025-05-03` inside `WH-EAST` (`120` units) and `rn = 1` to `2025-05-03` inside `WH-WEST` (`50` units).
2. `WHERE rn = 1` collapses the time dimension safely to the latest snapshot per warehouse (even if one warehouse reported a day earlier than another!).
3. `SUM(qty_on_hand)` now sums strictly across the non-time dimension (`warehouse_id`), returning `120 + 50 = 170` units.

**Example 2: Non-Additive Ratio (`AVG` Trap vs. Ratio-of-Sums)**

Inspect `fact_sku_sales`: `O-1` (`SKU-A`) has `$100` revenue / `$60` cost (`40%` margin), `O-2` (`SKU-A`) has `$1,000` revenue / `$800` cost (`20%` margin), and `O-3` (`SKU-B`) has `$200` revenue / `$50` cost (`75%` margin). Watch `AVG(row_margin)` distort `SKU-A`:

```sql runnable="sql" dataset="inventory_ledger"
SELECT
  sku,
  ROUND(AVG((revenue_usd - cost_usd) / revenue_usd) * 100, 2) AS wrong_avg_margin_pct,
  ROUND((SUM(revenue_usd) - SUM(cost_usd)) / SUM(revenue_usd) * 100, 2) AS true_weighted_margin_pct
FROM fact_sku_sales
GROUP BY sku
ORDER BY sku;
```

**Expected Output:**

| `sku` | `wrong_avg_margin_pct` | `true_weighted_margin_pct` |
| :--- | :--- | :--- |
| `SKU-A` | `30.0` | `21.82` |
| `SKU-B` | `75.0` | `75.0` |

**Step-by-step trace:**
1. `AVG(...)` computes `(40% + 20%) / 2 = 30.0%` for `SKU-A`, giving the tiny `$100` order the exact same weight as the `$1,000` order—an `8.18`-percentage-point error!
2. `(SUM(revenue_usd) - SUM(cost_usd)) / SUM(revenue_usd)` aggregates the additive components first (`$1,100` revenue, `$860` cost, `$240` gross profit), then divides once: `240 / 1100 * 100 = 21.82%`.
3. For `SKU-B` (1 row), both match at `75.0%`, demonstrating how the `AVG` bug stays invisible on small/uniform samples and blows up in production when order sizes skew.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Storing only pre-computed `gross_margin_pct` or `unit_price_usd` on a fact table without `revenue_usd`, `cost_usd`, and `qty`. Downstream BI tools cannot compute weighted averages or rollups across regions and quarters.
- ✅ **Right:** Always store the **additive base components** (`revenue_usd`, `cost_usd`, `qty`) on the fact table, and compute ratios (`SUM(revenue_usd - cost_usd) / NULLIF(SUM(revenue_usd), 0)`) at aggregation time.
- ❌ **Wrong:** Exposing a daily balance column (`qty_on_hand`, `mrr_usd`) as a default `SUM` metric across a date-picker filter. Selecting "Last 7 Days" silently multiplies company stock or MRR by `7×`.
- ✅ **Right:** Tag semi-additive measures clearly (`eop_qty_on_hand`), default time rollups to latest snapshot (`ARG_MAX` / `ROW_NUMBER() = 1`) or daily average, and never allow raw `SUM` over multiple dates.
- ❌ **Wrong:** Summing `daily_active_users` from a pre-aggregated daily table to report Monthly Active Users (`MAU`). A user who logs in 20 days in May gets counted 20 times!
- ✅ **Right:** Treat distinct counts as non-additive across every dimension; compute `COUNT(DISTINCT user_id)` from the atomic user-event grain (or use HyperLogLog sketches if approximate rollups are acceptable).
- ❌ **Wrong:** Converting currencies after aggregation via `SUM(local_amount) * AVG(fx_rate)`. Exchange rates are non-additive ratios and produce distorted USD totals whenever daily transaction volumes fluctuate.
- ✅ **Right:** Materialize `usd_amount = local_amount * fx_rate` on each atomic fact row at transaction time so `SUM(usd_amount)` stays strictly additive.

## When to Use & Comparisons

| Modeling Requirement | Store Pre-Computed Metric? | Store Additive Components? | Safe Rollup Formula |
| :--- | :--- | :--- | :--- |
| **Gross Margin %, Conversion Rate, CTR** | Optional (row-grain display only) | **Mandatory** (`profit`, `revenue`, `clicks`, `impressions`) | `SUM(num) / NULLIF(SUM(denom), 0)` |
| **Inventory / Cash / MRR Balance** | Yes (as semi-additive `eop_*`) | Optional (`net_delta` flow column) | `SUM()` across entities at latest date |
| **Multi-Currency Revenue** | Yes (`usd_amount` + `local_amount`) | Yes (`local_amount`, `fx_rate`) | `SUM(usd_amount)` |
| **Unique Users (`DAU` → `MAU`)** | Only for single-period KPI cards | Atomic `(date, user_id)` rows or HLL sketch | `COUNT(DISTINCT user_id)` at target grain |

**Rule of thumb:** Whenever a stakeholder asks for a percentage, rate, unit price, or average on a fact table, immediately ask *"What are the additive numerator and denominator?"* Store both additive components on the fact table and defer division until the final `SELECT` or semantic layer.

## Key Takeaways

- **Additive** measures (`revenue_usd`, `qty_sold`) represent flows and sum safely across every dimension; **semi-additive** measures (`qty_on_hand`, `eop_mrr`) represent point-in-time stocks and sum across entities at a single instant, never across time.
- **Non-additive** measures (ratios, percentages, unit prices, distinct counts) can never be summed or naively averaged (`AVG(a/b) != SUM(a)/SUM(b)`).
- Always store additive numerators and denominators on fact tables, guard division with `NULLIF(SUM(denom), 0)`, and divide only after `GROUP BY`.
- Materialize both `local_amount` and transaction-time `usd_amount` on multi-currency facts so USD financial rollups stay strictly additive.
