---
id: dm-bus-matrix-grain-and-fact-types
moduleId: mod-3
order: 1
title: Bus Matrix, Grain Declaration & Fact Types (Transaction, Periodic, Accumulating)
estimatedMinutes: 15
tags: [Kimball, Bus Matrix, Grain, Transaction Fact, Periodic Snapshot, Accumulating Snapshot]
linkedChallengeIds: [dm-accumulating-milestone-lag, dm-periodic-monthly-snapshot]
---

## Designing Around Business Processes and Exact Fact Grain

### Why Mirroring Source Tables Fractures Metrics

Many teams design analytics warehouses backward: they inspect raw application tables (`users`, `orders`, `payments`) and mirror them into the warehouse one-for-one. Within a year, Finance reports one monthly revenue number from `payments`, Product reports a different number from `orders`, and nobody can combine subscriptions with support tickets because their customer tables use incompatible keys.

### Kimball's Four-Step Process Design

Ralph Kimball's dimensional methodology flips that approach upside down. Instead of mirroring source tables, you model **business processes** (checkout line items, monthly recurring revenue, invoice collections) in a strict four-step sequence: **(1) select the business process**, **(2) declare the grain**, **(3) identify the dimensions**, and **(4) identify the numeric facts**.

### The High Cost of Mixed Grain and Wrong Fact Types

Skipping step 2—declaring the exact **grain** of one row—is the single most expensive mistake in warehouse design. Mixing order-header fees with line-item quantities in the same table silently multiplies shipping revenue, while choosing the wrong **fact table type** forces engineers to write brittle window-function gymnastics just to answer simple questions like *"What was total active MRR in March?"* or *"How many days did invoices wait for payment?"*

## Kimball's Four-Step Design Sequence & Grain Declaration

A **grain declaration** is a precise, one-sentence physical contract stating *what a single row in the fact table represents*—and therefore what its unique primary key is:
- **Good grain:** *"One row per order line item on a customer checkout"* (`order_line_id`).
- **Bad grain:** *"Customer sales data"* (ambiguous: is one row an order, a line item, a day, or a customer?).

Always declare the **most atomic grain** available from the source process. You can always aggregate line items up to orders or days in a downstream view, but you can never disaggregate a daily summary back down to individual SKUs. Crucially, every column you place on that fact table must be strictly true at that declared grain: `qty` belongs at the `order_line_id` grain; `order_shipping_usd` does *not*.

## The Enterprise Data Warehouse Bus Matrix

Before building tables, architects draft an **Enterprise Data Warehouse Bus Matrix**. Rows represent business processes (which become fact tables), and columns represent shared **conformed dimensions** (`dim_date`, `dim_customer`, `dim_product`, `dim_geography`).

```diagram title="Enterprise Bus Matrix & Three Fact Table Types"
Business Process        | Date | Account | Product | Fact Type
------------------------+------+---------+---------+-------------------
Subscription Events     |  X   |    X    |    X    | Transaction
Monthly Account MRR     |  X   |    X    |         | Periodic Snapshot
Invoice Collection      |  X   |    X    |         | Accumulating Snap

Transaction:  1 row per discrete event    (insert-only / append)
Periodic:     1 row per entity x period   (dense calendar spine)
Accumulating: 1 row per entity lifecycle  (merged/updated in place)
```

The Bus Matrix lets independent agile squads build one business process at a time—Sales builds `fct_order_lines` in Q1, Finance builds `fct_invoices` in Q2—while guaranteeing their fact tables join cleanly on conformed `dim_date` and `dim_account` without siloed data marts.

## The Three Fundamental Fact Table Types

Every analytical business process maps cleanly onto one of three fact patterns, each with distinct physical grain, storage growth, and ETL update mechanics:

| Fact Type | Exact Grain | ETL Write Pattern | Handling Unchanged / Inactive Entities | Canonical Business Questions |
| :--- | :--- | :--- | :--- | :--- |
| **Transaction Fact** | One discrete event (`event_id`, `order_line_id`) | **Append-only** (insert new events; corrections written as reversing rows) | **Sparse:** If no event happens on Tuesday, zero rows exist | *"How many upgrades occurred in Feb? What was SKU-A unit volume?"* |
| **Periodic Snapshot** | One entity per fixed time interval (`account_id, month_start`) | **Batch insert** per closed/current period over a calendar spine | **Dense:** Emits a row for *every* active entity every period, even with zero activity | *"What was total active MRR on March 31? What was daily inventory balance?"* |
| **Accumulating Snapshot** | One lifecycle entity (`invoice_id`, `shipment_id`, `trip_request_id`) | **Upsert / Merge in place** as milestone timestamps arrive | Holds `NULL` in future milestone date columns until achieved | *"How many days elapsed from issued → sent → paid? Where are open bottlenecks?"* |

## Why One Process Often Needs Multiple Fact Types

Notice that the three fact types are complementary, not mutually exclusive. In SaaS billing, `fact_sub_events` (Transaction) logs every `NEW`, `UPGRADE`, and `CHURN` event as an immutable audit trail; `fct_mrr_monthly` (Periodic Snapshot) projects those events onto a `dim_month` spine so Finance can sum active MRR without windowing five years of logs on every dashboard query; and `fact_invoice_milestones` (Accumulating Snapshot) tracks each invoice across multiple role-playing date columns (`issued_date`, `sent_date`, `paid_date`, `voided_date`).

## Worked Examples

Inspect `saas_subs`, which includes `fact_sub_events` (`6` events across accounts `A-10`, `A-20`, `A-30`), `dim_month` (`Jan–Apr 2025`), and `fact_invoice_milestones` (`INV-1` through `INV-4`).

**Example 1: Transaction Fact Grain (`fact_sub_events`)**

`fact_sub_events` is a sparse Transaction Fact: a row exists *only* on dates when an account experienced a plan event.

```sql runnable="sql" dataset="saas_subs"
SELECT
  account_id,
  event_date,
  event_type,
  mrr_cents / 100.0 AS mrr_usd
FROM fact_sub_events
ORDER BY account_id, event_date;
```

**Expected Output:**

| `account_id` | `event_date` | `event_type` | `mrr_usd` |
| :--- | :--- | :--- | :--- |
| `A-10` | `2025-01-05` | `NEW` | `100.0` |
| `A-10` | `2025-02-14` | `UPGRADE` | `250.0` |
| `A-10` | `2025-04-20` | `CHURN` | `0.0` |
| `A-20` | `2025-01-10` | `NEW` | `50.0` |
| `A-20` | `2025-03-01` | `UPGRADE` | `100.0` |
| `A-30` | `2025-02-01` | `NEW` | `250.0` |

**Step-by-step trace:**
1. Look closely at `A-10`: it upgrades to `$250` on `2025-02-14` and churns on `2025-04-20`. There is **no row** for `A-10` in March!
2. Similarly, `A-30` signs up on `2025-02-01` (`$250`) and has **no rows** in March or April.
3. Consequently, running `GROUP BY DATE_TRUNC('month', event_date)` on `fact_sub_events` cannot report active March MRR—it would only see `A-20`'s `$100` upgrade and miss `A-10` (`$250`) and `A-30` (`$250`). That gap is why Transaction Facts require a **Periodic Snapshot** for point-in-time state reporting.

**Example 2: Building a Dense Periodic Monthly Snapshot (`dim_month` Spine)**

By crossing accounts with `dim_month` and carrying forward each account's latest event on or before `month_end`, we transform sparse events into a dense Periodic Snapshot at grain `(account_id, month_start)`:

```sql runnable="sql" dataset="saas_subs"
WITH spine AS (
  SELECT DISTINCT e.account_id, m.month_start, m.month_end
  FROM fact_sub_events e
  CROSS JOIN dim_month m
),
ranked AS (
  SELECT
    s.account_id,
    s.month_start,
    e.mrr_cents,
    ROW_NUMBER() OVER (
      PARTITION BY s.account_id, s.month_start
      ORDER BY e.event_date DESC, e.event_id DESC
    ) AS rn
  FROM spine s
  LEFT JOIN fact_sub_events e
    ON s.account_id = e.account_id
   AND e.event_date <= s.month_end
)
SELECT
  month_start,
  COUNT(*) FILTER (WHERE mrr_cents > 0) AS active_accounts,
  SUM(mrr_cents) / 100.0 AS total_mrr_usd
FROM ranked
WHERE rn = 1 AND mrr_cents IS NOT NULL
GROUP BY month_start
ORDER BY month_start;
```

**Expected Output:**

| `month_start` | `active_accounts` | `total_mrr_usd` |
| :--- | :--- | :--- |
| `2025-01-01` | `2` | `150.0` |
| `2025-02-01` | `3` | `550.0` |
| `2025-03-01` | `3` | `600.0` |
| `2025-04-01` | `2` | `350.0` |

**Step-by-step trace:**
1. `spine` creates `3 accounts × 4 months = 12` target `(account_id, month_start)` grain slots.
2. `LEFT JOIN fact_sub_events e ON ... e.event_date <= s.month_end` brings in all historical events up to each month-end. Notice `A-30` has no event on or before `2025-01-31`, so its January row gets `mrr_cents = NULL` and is excluded by `WHERE mrr_cents IS NOT NULL` (it wasn't a customer yet).
3. `ROW_NUMBER()` picks the single latest event per `(account_id, month_start)` (breaking same-day ties deterministically via `e.event_id DESC`).
4. In `2025-03-01`: `A-10` carries forward `$250`, `A-20` reflects its March 1 upgrade to `$100`, and `A-30` carries forward `$250` → `3` active accounts and `$600.0` MRR. In `2025-04-01`, `A-10`'s `CHURN` sets `mrr_cents = 0`: `COUNT(*) FILTER (WHERE mrr_cents > 0)` drops `active_accounts` to `2` (`$350.0`), while still retaining `A-10`'s zero-MRR row so churn transitions remain measurable!

**Example 3: Accumulating Snapshot for Lifecycle Milestone Lags (`fact_invoice_milestones`)**

An accumulating snapshot keeps one row per `invoice_id` and updates milestone dates in place as cash collection progresses:

```sql runnable="sql" dataset="saas_subs"
SELECT
  invoice_id,
  account_id,
  DATE_DIFF('day', issued_date, sent_date) AS days_to_send,
  DATE_DIFF('day', sent_date, paid_date) AS days_to_pay,
  CASE
    WHEN paid_date IS NOT NULL THEN 'PAID'
    WHEN voided_date IS NOT NULL THEN 'VOIDED'
    ELSE 'OPEN'
  END AS lifecycle_status
FROM fact_invoice_milestones
ORDER BY invoice_id;
```

**Expected Output:**

| `invoice_id` | `account_id` | `days_to_send` | `days_to_pay` | `lifecycle_status` |
| :--- | :--- | :--- | :--- | :--- |
| `INV-1` | `A-10` | `0` | `3` | `PAID` |
| `INV-2` | `A-10` | `1` | `10` | `PAID` |
| `INV-3` | `A-20` | `1` | `NULL` | `VOIDED` |
| `INV-4` | `A-30` | `0` | `NULL` | `OPEN` |

**Step-by-step trace:**
1. Every row already holds all four milestone columns (`issued_date`, `sent_date`, `paid_date`, `voided_date`), turning SLA lag math into single-row `DATE_DIFF` subtraction without self-joins!
2. `INV-1` was issued and sent on `2025-01-05` (`0` days) and paid `2025-01-08` (`3` days). `INV-2` took `1` day to send and `10` days to pay.
3. `INV-3` was voided on `2025-03-10` (`paid_date IS NULL`), yielding `days_to_pay = NULL` and `lifecycle_status = 'VOIDED'`. `INV-4` has neither `paid_date` nor `voided_date`, accurately surfacing as `'OPEN'` for collections follow-up.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Declaring a fact table's grain loosely (*"sales table"*) and storing both order-header `shipping_usd` and line-level `qty` in the same rows. Every multi-item order multiplies shipping cost by the number of lines.
- ✅ **Right:** State the physical grain explicitly (*"one row per `order_line_id`"*), enforce it with a uniqueness test, and isolate header-grain metrics into a separate `fct_order_headers` table.
- ❌ **Wrong:** Trying to answer month-end balance or active-MRR questions directly from a sparse Transaction Fact without a calendar spine—missing every entity that had zero events during the month.
- ✅ **Right:** Materialize a **Periodic Snapshot** table over a `dim_month` or `dim_date` spine so every active entity has an explicit balance row in every period.
- ❌ **Wrong:** Modeling an invoice or order-fulfillment pipeline purely as a Transaction Fact (`fct_invoice_events`) and forcing analysts to self-join four event rows in every BI chart just to compute `days_to_pay`.
- ✅ **Right:** Maintain an **Accumulating Snapshot** (`fct_invoice_milestones`) alongside the raw event log so stage-to-stage durations are pre-aligned on one row per lifecycle entity.
- ❌ **Wrong:** Pre-aggregating a raw source table into a daily summary fact (`fct_daily_sku_sales`) as your *only* warehouse table. When Product asks for hourly checkout cohorts or per-order basket size, the atomic detail is gone.
- ✅ **Right:** Always build the **atomic** Transaction Fact first, then build daily/monthly summary tables or Periodic Snapshots downstream from it.

## When to Use & Comparisons

| Analytical Question | Best Fact Table Type | Why |
| :--- | :--- | :--- |
| *"How many clicks, orders, or refunds occurred yesterday?"* | **Transaction Fact** | Discrete events at atomic timestamp grain; insert-only |
| *"What was total active MRR, bank balance, or warehouse stock on March 31?"* | **Periodic Snapshot** | Captures state across regular periods even when no events happen |
| *"What is our median time from order placed → shipped → delivered, and which orders are stuck?"* | **Accumulating Snapshot** | Aligns fixed lifecycle milestones on one row for instant lag subtraction |

**Rule of thumb:** Follow Kimball's 4 steps strictly on every new domain: **(1) Process → (2) Grain → (3) Dimensions → (4) Facts**. If the metric counts things *happening*, build a **Transaction Fact**; if it measures a *level/balance* at regular intervals, build a **Periodic Snapshot**; if it tracks *duration between stages* of a finite workflow, build an **Accumulating Snapshot**.

## Key Takeaways

- Always complete Kimball's four steps in order, locking in the exact **atomic grain** before choosing dimensions or fact columns.
- Use the **Enterprise Bus Matrix** to align teams around shared **conformed dimensions** so separate fact tables join cleanly later.
- **Transaction Facts** are sparse and append-only; **Periodic Snapshots** are dense over a time spine; **Accumulating Snapshots** merge updates across fixed lifecycle milestones.
- Most mature domains (SaaS billing, e-commerce fulfillment) pair Transaction Facts (audit log) with Periodic or Accumulating Snapshots (fast BI state and SLA lags).
