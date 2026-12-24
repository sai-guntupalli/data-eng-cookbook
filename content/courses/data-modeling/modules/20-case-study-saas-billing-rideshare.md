---
id: dm-case-study-saas-billing-rideshare
moduleId: mod-8
order: 2
title: Case Study: Designing a SaaS Subscription Billing & Rideshare Warehouse
estimatedMinutes: 16
tags: [Case Study, SaaS, MRR, Rideshare, Accumulating Snapshot, Periodic Snapshot]
linkedChallengeIds: [dm-periodic-monthly-snapshot, dm-accumulating-milestone-lag]
---

## Combining Multi-Type Facts for MRR Waterfalls and Zero-Trip Supply Grids

Subscription SaaS businesses (like Stripe Billing or Datadog) and real-time mobility marketplaces (like Uber or Lyft) stretch data modeling beyond standard retail orders. Both domains require combining **multiple fact table types** over shared conformed dimensions—and both punish naive modeling with severe analytical blind spots:

- **SaaS Billing:** Finance demands an auditable **MRR Waterfall** (`Beginning MRR + New + Expansion - Contraction - Churn = Ending MRR`) alongside **cash invoice collection SLAs**. Mixing discrete subscription events, point-in-time active balances, and invoice milestones into one table creates semi-additive double-counting and missing-month blind spots.
- **Rideshare Marketplaces:** Modeling only *completed trips* hides every ride request canceled due to 2.5× surge pricing or zero nearby drivers (**survivorship bias**). Pricing and dispatch teams need both an **Accumulating Trip Funnel** and a **dense 5-minute spatial grid** tracking idle drivers even when zero trips start!

## SaaS Billing Multi-Fact Blueprint & MRR Waterfall Math

```diagram title="SaaS Billing & Rideshare Multi-Fact Architecture"
SAAS BILLING:
  fct_sub_events (Transaction) ──▶ fct_mrr_monthly (acct x month)
  fct_invoices   (Accumulating: issued, sent, paid, voided dates)

RIDESHARE MARKETPLACE:
  fct_trip_requests    (Accumulating: req -> match -> pick -> end)
  fct_supply_demand_5m (Periodic: h3_hex x 5m -> zero-trip gaps!)
```

In SaaS billing, we separate three cleanly grained tables:

1. **`fct_sub_events` (Transaction Fact):** Append-only log (`NEW`, `UPGRADE`, `DOWNGRADE`, `CHURN`, `REACTIVATION`).
2. **`fct_mrr_monthly` (Periodic Snapshot):** Dense `(account_id, month_start)` table built over a `dim_month` spine. Each row stores `bop_mrr_cents` (Beginning of Period = prior month's EOP), `eop_mrr_cents` (End of Period), and explicit movement classification:
   - **`NEW`:** `bop = 0` and `eop > 0` (first active month; or `REACTIVATION` if previously churned) → `new_mrr = eop`
   - **`EXPANSION`:** `bop > 0` and `eop > bop` → `expansion_mrr = eop - bop`
   - **`CONTRACTION`:** `bop > 0` and `0 < eop < bop` → `contraction_mrr = eop - bop` (negative)
   - **`CHURN`:** `bop > 0` and `eop = 0` → `churn_mrr = -bop` (negative)
   **Conservation proof:** Notice the mathematical identity:
   $$\text{Total EOP MRR}_t = \text{Total BOP MRR}_t + \text{New}_t + \text{Expansion}_t + \text{Contraction}_t + \text{Churn}_t$$
   Crucially, **movement deltas** (`new`, `expansion`, `contraction`, `churn`) are **additive across months**, whereas **`bop_mrr` and `eop_mrr` are strictly semi-additive** (never sum `eop_mrr` across Q1 Jan + Feb + Mar!).
3. **`fct_invoices` (Accumulating Snapshot):** One row per `invoice_id` with role-playing dates (`issued_date`, `sent_date`, `paid_date`, `voided_date`) measuring cash collection lag cleanly. *(Remember: MRR is a recognized monthly run-rate, distinct from cash collected on annual prepay invoices!)*

## Rideshare Marketplace: Eliminating Survivorship Bias & Geospatial Lag

Rideshare modeling solves two high-scale problems:

- **End-to-End Funnel (`fct_trip_requests` — Accumulating Snapshot):** Every tap of *"Request Ride"* creates a row (`trip_request_id`) updated as milestones happen (`requested_ts → matched_ts → pickup_ts → completed_ts` or `canceled_ts`). Riders who see a `2.8×` surge quote and abandon—or wait 4 minutes and cancel before matching (`driver_sk = '-1'`)—stay visible for conversion elasticity modeling.
- **Dense Spatial Grid (`fct_supply_demand_5m` — Periodic Snapshot):** Crosses active city **H3 spatial hexagons** (`dim_h3_hex`) with 5-minute time buckets (`bucket_5m_ts`), recording `idle_drivers_cnt`, `open_requests_cnt`, and `avg_quoted_surge`. Pre-computing H3 hex IDs (`pickup_h3_key`, `dropoff_h3_key` as a **role-playing dimension**) replaces costly runtime point-in-polygon geospatial joins with fast equality hash joins!

## Domain-by-Domain Fact Type Mapping

| Domain Problem | Fact Type Used | Declared Grain | Additivity Rule |
| :--- | :--- | :--- | :--- |
| **Subscription state changes** | Transaction (`fct_sub_events`) | `event_id` | Counts are additive; `mrr_cents` snapshots are not |
| **Monthly SaaS MRR & Waterfall** | Periodic Snapshot (`fct_mrr_monthly`) | `(account_id, month_start)` | Deltas (`new/exp/churn`) additive; `eop_mrr` semi-additive |
| **Invoice-to-cash collection** | Accumulating (`fct_invoices`) | `invoice_id` | `amount_cents` additive (at invoice grain); SLA days averaged |
| **Rideshare request funnel** | Accumulating (`fct_trip_requests`) | `trip_request_id` | `gross_fare_cents` additive; `quoted_surge_mult` non-additive |
| **City zone 5-min marketplace health** | Periodic Snapshot (`fct_supply_demand_5m`) | `(h3_hex_key, bucket_5m_ts)` | `idle_drivers_cnt` semi-additive across time; additive across disjoint hexes |

## Worked Examples

**Example 1: SaaS MRR Waterfall Movements (`saas_subs`)**

Build the full `(account_id, month_start)` Periodic Snapshot over `fact_sub_events` × `dim_month`, derive `bop_mrr_cents` with `LAG()`, and compute monthly `new`, `expansion`, `churn`, and `total_eop_mrr_usd`:

*(Uses preloaded table(s) `fact_sub_events`, `dim_month` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="saas_subs"
WITH spine AS (
  SELECT DISTINCT e.account_id, m.month_start, m.month_end
  FROM fact_sub_events e CROSS JOIN dim_month m
),
eom AS (
  SELECT
    s.account_id, s.month_start, e.mrr_cents AS eop_mrr_cents,
    ROW_NUMBER() OVER (
      PARTITION BY s.account_id, s.month_start
      ORDER BY e.event_date DESC, e.event_id DESC
    ) AS rn
  FROM spine s
  LEFT JOIN fact_sub_events e
    ON s.account_id = e.account_id AND e.event_date <= s.month_end
),
active AS (
  SELECT account_id, month_start, eop_mrr_cents
  FROM eom WHERE rn = 1 AND eop_mrr_cents IS NOT NULL
),
with_bop AS (
  SELECT
    account_id, month_start,
    COALESCE(LAG(eop_mrr_cents) OVER (PARTITION BY account_id ORDER BY month_start), 0) AS bop_mrr_cents,
    eop_mrr_cents
  FROM active
)
SELECT
  month_start,
  SUM(CASE WHEN bop_mrr_cents = 0 AND eop_mrr_cents > 0 THEN eop_mrr_cents ELSE 0 END) / 100.0 AS new_mrr_usd,
  SUM(CASE WHEN bop_mrr_cents > 0 AND eop_mrr_cents > bop_mrr_cents THEN eop_mrr_cents - bop_mrr_cents ELSE 0 END) / 100.0 AS expansion_mrr_usd,
  SUM(CASE WHEN bop_mrr_cents > 0 AND eop_mrr_cents = 0 THEN -bop_mrr_cents ELSE 0 END) / 100.0 AS churn_mrr_usd,
  SUM(eop_mrr_cents) / 100.0 AS total_eop_mrr_usd
FROM with_bop
GROUP BY month_start
ORDER BY month_start;
```

**Expected Output:**

| `month_start` | `new_mrr_usd` | `expansion_mrr_usd` | `churn_mrr_usd` | `total_eop_mrr_usd` |
| :--- | :--- | :--- | :--- | :--- |
| `2025-01-01` | `150.0` | `0.0` | `0.0` | `150.0` |
| `2025-02-01` | `250.0` | `150.0` | `0.0` | `550.0` |
| `2025-03-01` | `0.0` | `50.0` | `0.0` | `600.0` |
| `2025-04-01` | `0.0` | `0.0` | `-250.0` | `350.0` |

**Step-by-step trace:**
1. **Jan 2025:** `A-10` joins at `$100` (`bop=0 → eop=100`) and `A-20` joins at `$50` → `new_mrr = $150.0`, `total_eop = $150.0`.
2. **Feb 2025:** `A-10` expands (`$100 → $250`, `+$150.0`), `A-20` stays flat (`$50`), and `A-30` joins (`+$250.0`). Waterfall check: `$150 (BOP) + $250 (New) + $150 (Exp) = $550.0`!
3. **Mar 2025:** `A-10` (`$250`) and `A-30` (`$250`) carry forward unchanged with zero March events; `A-20` expands (`$50 → $100`, `+$50.0`) → `$550 + $50 = $600.0`.
4. **Apr 2025:** `A-10` churns (`$250 → $0`, `churn = -$250.0`). Waterfall check: `$600 - $250 = $350.0`! Notice you can sum `new_mrr_usd` across Q1–Apr (`$400`), `expansion_mrr_usd` (`$200`), and `churn_mrr_usd` (`-$250`) to verify `$400 + $200 - $250 = $350.0`, whereas `total_eop_mrr_usd` is semi-additive (`$350.0`, never `$1,650.0`).

**Example 2: Ridesharing Accumulating Funnel & Spatial Periodic Snapshot DDL**

```sql reference="Rideshare Funnel & Spatial Periodic Snapshot DDL"
-- 1. Accumulating Snapshot: captures unfulfilled & canceled requests too!
CREATE TABLE gold.fct_trip_requests (
  trip_request_id    VARCHAR(64) NOT NULL,
  rider_sk           VARCHAR(32) NOT NULL,
  driver_sk          VARCHAR(32) NOT NULL,   -- '-1' if never matched
  pickup_h3_key      VARCHAR(16) NOT NULL,   -- Role-playing dim_h3_hex
  dropoff_h3_key     VARCHAR(16) NOT NULL,   -- Role-playing dim_h3_hex
  requested_ts       TIMESTAMPTZ NOT NULL,
  matched_ts         TIMESTAMPTZ,
  pickup_ts          TIMESTAMPTZ,
  completed_ts       TIMESTAMPTZ,
  canceled_ts        TIMESTAMPTZ,
  cancel_actor       VARCHAR(16),            -- 'RIDER', 'DRIVER', 'SYSTEM_TIMEOUT'
  quoted_surge_mult  DECIMAL(5, 2) NOT NULL, -- Non-additive! Weight by requests/fares
  gross_fare_cents   BIGINT NOT NULL DEFAULT 0
);

-- 2. Periodic 5-Min Spatial Snapshot: tracks zero-trip surge intervals
CREATE TABLE gold.fct_supply_demand_5m (
  bucket_5m_ts       TIMESTAMPTZ NOT NULL,
  h3_hex_key         VARCHAR(16) NOT NULL,   -- Conformed dim_h3_hex
  idle_drivers_cnt   INTEGER NOT NULL,       -- Semi-additive across time
  open_requests_cnt  INTEGER NOT NULL,
  avg_quoted_surge   DECIMAL(5, 2) NOT NULL
);
```

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Analyzing rideshare surge elasticity solely from `fct_completed_trips`. High-surge requests where riders canceled or timed out with zero drivers vanish from the dataset, making surge look harmless when conversion actually collapsed!
- ✅ **Right:** Model every trip request in an Accumulating Snapshot (`fct_trip_requests`) with `driver_sk = '-1'` fallback, paired with a dense spatial Periodic Snapshot (`fct_supply_demand_5m`).
- ❌ **Wrong:** Mixing SaaS recognized monthly MRR (`fct_mrr_monthly`) with cash invoice payments (`fct_invoices`) in the same table. An annual `$12,000` cash invoice paid on Jan 5 looks like `$12,000` MRR in Jan and `$0` in Feb!
- ✅ **Right:** Separate recognized run-rate (`fct_mrr_monthly` Periodic Snapshot) from invoice cash collections (`fct_invoices` Accumulating Snapshot).
- ❌ **Wrong:** Running `SUM(total_eop_mrr_usd)` across all months in a quarter (`$150 + $550 + $600 = $1,300` Q1 MRR).
- ✅ **Right:** Sum only **movement deltas** (`new`, `expansion`, `contraction`, `churn`) across months, and report `total_eop_mrr_usd` strictly at period-end (`ARG_MAX` / latest `month_start`).
- ❌ **Wrong:** Computing rideshare pickup zones via runtime `ST_CONTAINS(zone_polygon, lat_lon)` joins over billions of GPS pings in BI queries.
- ✅ **Right:** Encode pickup and dropoff coordinates into **H3 hex keys** during ingestion and join a **role-playing `dim_h3_hex`** table with integer/string equality.

## When to Use & Comparisons

| Domain Question | Recommended Fact Table | Key Analytical Pattern |
| :--- | :--- | :--- |
| *"What is our SaaS New / Expansion / Churn MRR bridge?"* | `fct_mrr_monthly` (Periodic Snapshot) | `dim_month` spine + `LAG(eop_mrr)` for BOP |
| *"Which annual invoices are overdue past 30 days?"* | `fct_invoices` (Accumulating Snapshot) | Multi-date milestones (`issued`, `sent`, `paid`, `voided`) |
| *"At what surge multiplier do riders abandon requests?"* | `fct_trip_requests` (Accumulating Snapshot) | Funnel completion rate across `canceled_ts IS NOT NULL` |
| *"Which neighborhoods had zero drivers at 5 PM Friday?"* | `fct_supply_demand_5m` (Periodic Snapshot) | Dense `h3_hex × 5m` grid capturing zero-trip supply gaps |

**Rule of thumb:** Complex digital businesses cannot rely on a single Transaction Fact table. Combine **Transaction** (immutable event log), **Periodic Snapshot** (dense state over time or space), and **Accumulating Snapshot** (lifecycle funnel & SLAs) over shared conformed dimensions so Finance, Growth, and Operations read consistent numbers.

## Key Takeaways

- Complex platforms integrate **multiple fact table types** over shared conformed dimensions (`dim_account`, `dim_user`, `dim_date`, `dim_h3_hex`).
- In SaaS MRR waterfalls, **movement deltas** (`new`, `expansion`, `contraction`, `churn`) are **additive across time**, while **ending/beginning balances** (`eop_mrr`, `bop_mrr`) are strictly **semi-additive**.
- Separate recognized SaaS MRR (`fct_mrr_monthly`) from cash invoice collection lag (`fct_invoices`).
- In ridesharing and on-demand marketplaces, model unfulfilled/canceled requests (`fct_trip_requests`) and dense spatial-time grids (`fct_supply_demand_5m`) explicitly to eliminate **survivorship bias**.
