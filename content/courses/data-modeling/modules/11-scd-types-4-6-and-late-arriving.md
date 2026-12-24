---
id: dm-scd-types-4-6-and-late-arriving
moduleId: mod-5
order: 2
title: SCD Types 4 & 6 (Mini-Dimensions & Hybrid) + Late-Arriving Facts & Dimensions
estimatedMinutes: 15
tags: [SCD Type 4, SCD Type 6, Mini-Dimension, Late-Arriving Dimension, Inferred Stub]
linkedChallengeIds: [dm-late-dim-stub-resolution]
---

## Scaling Volatile Attributes, Dual Perspectives, and Out-of-Order Arrivals

Basic SCD Types 1 and 2 handle most dimension tables cleanly—until two real-world production pressures hit:

1. **Dimension Explosion & Dual-Perspective Reporting:** High-velocity attributes such as `credit_score`, `age`, or `loyalty_points_balance` change too often for Type 2 on a 50M-row `dim_customer` (**solved by SCD Type 4 Mini-Dimensions**). Meanwhile, executives routinely ask to view last year's orders grouped by *both* the customer's tier at order time *and* their current tier today (**solved by SCD Type 6 Hybrid**).
2. **Out-of-Order Streaming Arrival:** In event-driven pipelines, an order event from Kafka often lands in the warehouse hours before the nightly CRM batch brings the brand-new customer record. Dropping that order loses revenue; leaving `customer_sk = NULL` breaks BI dashboards. Handling **late-arriving dimensions** and **late-arriving facts** keeps append-only fact tables lossless and accurate.

## SCD Type 4 (Mini-Dimensions) & SCD Type 5

**SCD Type 4** splits rapidly changing or demographic attributes out of the main `dim_customer` into a compact **Mini-Dimension** (`dim_customer_profile_mini`) containing discrete **banded** combinations (`age_band`, `income_band`, `credit_score_band`, `ltv_decile`).
- **Why banding prevents explosion:** Storing raw `credit_score` (`300–850`) × `exact_income` across 50M customers in Type 2 creates hundreds of millions of rows. Discretizing into `5 age bands × 6 income bands × 8 score bands` yields at most `5 × 6 × 8 = 240` static rows total!
- **Join shape:** The fact table carries *two* foreign keys: `customer_sk` (to `dim_customer`) and `profile_sk` (to `dim_customer_profile_mini`). Because `dim_customer_profile_mini` is tiny and static, `dim_customer` stays lean while facts capture exact historical demographic state.
- *(Optional Type 5 variant)*: Add a Type 1 `current_profile_sk` outrigger FK onto `dim_customer` so analysts can query *either* historical `fct.profile_sk` or current `dim_customer.current_profile_sk`.

## SCD Type 6 (Hybrid 1 + 2 + 3)

**SCD Type 6** ($1 + 2 + 3 = 6$) layers Type 1 and Type 3 columns onto a Type 2 versioned table, giving every row three perspectives simultaneously:
- **Type 2 (`historical_tier`, `[valid_from, valid_to)`, `is_current`):** Preserves what the tier actually was during that version window ("as-was").
- **Type 3 (`prior_tier`):** Records the immediately preceding tier on the same row.
- **Type 1 (`current_tier`):** Stamps the customer's *latest* tier onto **every** historical row for that `customer_id`.

When a customer upgrades to `'ENTERPRISE'`, Type 6 inserts the new Type 2 row *and* updates `current_tier = 'ENTERPRISE'` across all older versions of that `customer_id`. Analysts can immediately compare *"2025 Q1 revenue from customers who are ENTERPRISE today (`current_tier`)"* vs. *"revenue actually billed under ENTERPRISE contracts (`historical_tier`)"* with zero self-joins!

## Late-Arriving Dimensions (Inferred Stub Resolution)

When a fact arrives (`ORD-6` for `C-4`) before `C-4` exists in `dim_customer`:

```diagram title="Late-Arriving Dimension Stub Resolution Flow"
1. Fact arrives (ORD-6, C-4, 2025-05-10) ──▶ Lookup C-4 in dim_customer
                                              │ Not found!
                                              ▼
2. Insert per-key Inferred Stub into dim_customer:
   (customer_sk = hash('C-4|1900-01-01'), customer_id = 'C-4',
    tier = 'UNKNOWN', valid_from = 1900-01-01, is_inferred = true)
   ──▶ Stamp that customer_sk onto ORD-6 (fact stays append-only!)

3. CRM arrives later (C-4, tier='ENTERPRISE', eff=2025-05-01):
   ──▶ Update stub row IN PLACE (KEEP same customer_sk!):
       Set tier = 'ENTERPRISE', is_inferred = false
```

Setting `valid_from = '1900-01-01'` ensures the stub covers any early fact timestamp, and updating the stub's attributes **in place** while keeping its `customer_sk` intact means you **never have to rewrite multi-TB fact tables**.

## Late-Arriving Facts

What if the dimension history (`C-1` was `'FREE'` in Feb, `'PRO'` in March, `'ENTERPRISE'` in June) is already complete, and a backfilled February order arrives late in July?

- **Never** join late-arriving facts to `WHERE is_current = true` (that would wrongly assign `C-1`'s June `'ENTERPRISE'` key to a February order).
- **Always** resolve `customer_sk` using the **fact's business `order_date`** against the SCD2 half-open interval (`order_date >= valid_from AND order_date < valid_to`), even if the fact arrived months after the fact date!

## Worked Examples

Inspect `dim_scd2`, where `dim_customer_scd2` contains multi-version Type 2 history (`C-1`, `C-2`, `C-3`), `fact_orders_pit` contains `ORD-6` for unseen customer `C-4`, and `stg_customer_updates` supplies `C-4`'s late-arriving CRM profile.

**Example 1: SCD Type 6 Hybrid Projection (`historical_tier`, `prior_tier`, `current_tier`)**

Using window functions over `dim_customer_scd2`, we derive all three Type 6 tier views cleanly. Pay special attention to the `LAST_VALUE` window frame!

*(Uses preloaded table `dim_customer_scd2` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="dim_scd2"
SELECT
  customer_sk,
  customer_id,
  tier AS historical_tier,
  LAG(tier) OVER (PARTITION BY customer_id ORDER BY valid_from) AS prior_tier,
  LAST_VALUE(tier) OVER (
    PARTITION BY customer_id
    ORDER BY valid_from
    ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING
  ) AS current_tier,
  valid_from,
  valid_to,
  is_current
FROM dim_customer_scd2
ORDER BY customer_id, valid_from;
```

**Expected Output:**

| `customer_sk` | `customer_id` | `historical_tier` | `prior_tier` | `current_tier` | `valid_from` | `valid_to` | `is_current` |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `101` | `C-1` | `FREE` | `NULL` | `ENTERPRISE` | `2025-01-01` | `2025-03-01` | `false` |
| `102` | `C-1` | `PRO` | `FREE` | `ENTERPRISE` | `2025-03-01` | `2025-06-01` | `false` |
| `103` | `C-1` | `ENTERPRISE` | `PRO` | `ENTERPRISE` | `2025-06-01` | `9999-12-31` | `true` |
| `201` | `C-2` | `FREE` | `NULL` | `FREE` | `2025-01-15` | `9999-12-31` | `true` |
| `301` | `C-3` | `PRO` | `NULL` | `PRO` | `2025-02-01` | `2025-05-01` | `false` |
| `302` | `C-3` | `PRO` | `PRO` | `PRO` | `2025-05-01` | `9999-12-31` | `true` |

**Step-by-step trace:**
1. On `sk=101` (`C-1` in Jan–Feb), `historical_tier = 'FREE'`, `prior_tier = NULL` (no older row), and `current_tier = 'ENTERPRISE'`.
2. **Why `ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING` is mandatory:** Standard SQL defaults `ORDER BY valid_from` window frames to `RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW`. Without the explicit `UNBOUNDED FOLLOWING` bound, `LAST_VALUE(tier)` on `sk=101` would stop at `sk=101` and falsely return `'FREE'` instead of `'ENTERPRISE'`!
3. If an executive joins `fact_orders_pit` to `sk=101`, `GROUP BY current_tier` reports `C-1`'s full lifetime spend under `'ENTERPRISE'`, while `GROUP BY historical_tier` reports February's `$49` under `'FREE'`.

**Example 2: Creating & Resolving Late-Arriving Dimension Stubs**

In `dim_scd2`, `fact_orders_pit` holds `ORD-6` (`customer_id = 'C-4'`, `order_date = '2025-05-10'`, `$450.0`), who is absent from `dim_customer_scd2`. Meanwhile, `stg_customer_updates` brings `C-4`'s CRM record (`'ENTERPRISE'`):

*(Uses preloaded table(s) `fact_orders_pit`, `dim_customer_scd2`, `stg_customer_updates` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="dim_scd2"
WITH missing_customers AS (
  SELECT DISTINCT f.customer_id
  FROM fact_orders_pit f
  LEFT JOIN dim_customer_scd2 d ON f.customer_id = d.customer_id
  WHERE d.customer_id IS NULL
)
SELECT
  CAST(-ROW_NUMBER() OVER (ORDER BY m.customer_id) AS INTEGER) AS customer_sk,
  m.customer_id,
  COALESCE(s.tier, 'UNKNOWN') AS tier,
  DATE '1900-01-01' AS valid_from,
  DATE '9999-12-31' AS valid_to,
  s.customer_id IS NULL AS is_inferred
FROM missing_customers m
LEFT JOIN stg_customer_updates s ON m.customer_id = s.customer_id;
```

**Expected Output:**

| `customer_sk` | `customer_id` | `tier` | `valid_from` | `valid_to` | `is_inferred` |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `-1` | `C-4` | `ENTERPRISE` | `1900-01-01` | `9999-12-31` | `false` |

**Step-by-step trace:**
1. `missing_customers` identifies every `customer_id` present in `fact_orders_pit` with zero rows in `dim_customer_scd2` (`'C-4'`).
2. Before CRM arrives (`s.customer_id IS NULL`), `C-4` receives its own unique stub `customer_sk = -1`, `tier = 'UNKNOWN'`, `valid_from = '1900-01-01'`, `is_inferred = true`. `ORD-6` stores `customer_sk = -1` immediately.
3. Once `stg_customer_updates` lands (`s.customer_id = 'C-4'`), `COALESCE(s.tier, 'UNKNOWN')` updates the stub in place to `'ENTERPRISE'` and flips `is_inferred = false`. Crucially, `customer_sk` remains `-1`, so `fact_orders_pit` requires zero updates! (In distributed pipelines, replace `-ROW_NUMBER()` with deterministic `MD5('INFERRED|' || customer_id)` so keys stay stable across runs.)

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Routing all unknown early-arriving customers (`C-4`, `C-5`, `C-6`) to a single shared `-1` `'UNKNOWN'` dimension row. Doing so permanently lumps three separate customers together on `ORD-6`, `ORD-7`, and `ORD-8`, forcing an expensive scan-and-rewrite of the entire fact table once CRM arrives.
- ✅ **Right:** Mint **one distinct inferred stub row per missing natural key** (`C-4` gets its own surrogate key) with `is_inferred = true` and `valid_from = '1900-01-01'`, then backfill attributes in place later.
- ❌ **Wrong:** Placing continuous or daily-changing columns (`credit_score = 742`, `days_since_last_order = 14`) inside an SCD Type 2 `dim_customer` table. Every day triggers millions of new Type 2 rows.
- ✅ **Right:** Discretize fast-changing demographic/behavioral traits into ranges inside a **Type 4 Mini-Dimension** (`dim_customer_profile_mini`), or track numeric snapshots on a daily Periodic Fact table.
- ❌ **Wrong:** Using `LAST_VALUE(tier) OVER (PARTITION BY customer_id ORDER BY valid_from)` without specifying `ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING` when building Type 6 `current_tier`.
- ✅ **Right:** Always specify the full partition frame (`UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING`)—or join directly to the `is_current = true` row—so every historical version receives the true latest state.
- ❌ **Wrong:** Stamping late-arriving historical facts with `WHERE dim.is_current = true` during backfill ingestion.
- ✅ **Right:** Always join late-arriving facts against `[valid_from, valid_to)` using the **event's original `order_date`**, not the pipeline run timestamp.

## When to Use & Comparisons

| Challenge | Recommended Pattern | Storage / Join Tradeoff |
| :--- | :--- | :--- |
| **Rapidly changing demographic / score bands** | **SCD Type 4 (Mini-Dimension)** | Adds one extra FK (`profile_sk`) to fact; keeps `dim_customer` tiny |
| **Analyze history by *both* past and current tier** | **SCD Type 6 (Hybrid)** | Requires propagating Type 1 `current_*` updates across all old rows of that entity |
| **Fact arrives hours/days before dimension** | **Per-Key Inferred Stub** | Keeps huge fact tables strictly append-only; dimension updates stub in place |
| **Backfilled fact arrives months after event date** | **Temporal As-Of Key Lookup** | Matches `event_date` to the historical SCD2 version active back then |

**Rule of thumb:** Keep Type 2 dimensions focused on attributes that change a few times per customer lifetime; peel off monthly/weekly banded traits into a **Type 4 Mini-Dimension**, adopt **Type 6** selectively when Finance/Product explicitly require dual "as-was vs. as-is" slicing, and always build **per-key inferred stubs** before shipping streaming fact pipelines.

## Key Takeaways

- **SCD Type 4 (Mini-Dimension)** isolates volatile attributes into small static combinations (`age_band × score_band`) linked directly from the fact table via `profile_sk`.
- **SCD Type 6** combines Type 2 history (`historical_tier`), Type 3 prior (`prior_tier`), and Type 1 current (`current_tier`) on every version row—remembering `UNBOUNDED FOLLOWING` in `LAST_VALUE`.
- Handle **late-arriving dimensions** with **one inferred stub per missing natural key** (`valid_from = '1900-01-01'`, `is_inferred = true`) and backfill attributes in place later without mutating surrogate keys.
- Resolve **late-arriving facts** against the historical `[valid_from, valid_to)` interval at `order_date`, never `is_current = true`.
