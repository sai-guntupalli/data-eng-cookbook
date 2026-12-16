---
id: sf-13-views-secure-materialized
moduleId: sf-mod-6
order: 1
title: Standard Views vs Secure Views vs Materialized Views (Cost & Limits)
estimatedMinutes: 15
tags: [Views, Secure Views, Materialized Views, Query Optimization, Security]
---

## Standard, Secure, and Materialized Views: Isolation vs. Pre-Computation

Imagine building a single clean SQL definition that turns raw orders into completed revenue—and needing three teams to consume it differently. An internal BI dashboard wants maximum speed with zero extra storage. A partner-facing data share needs strict row isolation so outside analysts cannot probe hidden competitors' records. Meanwhile, a high-traffic executive landing page runs the same daily rollup ten thousand times a day and needs sub-second response times without burning warehouse credits on full-table scans.

Snowflake solves these three workloads with **Standard Views**, **Secure Views**, and **Materialized Views**. On the surface they all look like `SELECT` statements saved in a schema, yet under the hood they behave completely differently in the Cloud Services optimizer, storage layer, and billing ledger. A common production failure occurs when an engineer exposes a Standard View containing `WHERE tenant_id = 'ACME'` to external consumers, unaware that Snowflake's optimizer can reorder filters and leak hidden rows via runtime errors—or creates a Materialized View expecting multi-table join acceleration, only to hit a syntax error or unexpected serverless refresh bill.

Understanding the exact boundary between logical macros (Standard), sandboxed isolation (Secure), and pre-computed single-table storage (Materialized) lets you pick the right object—and know when to reach for a **Dynamic Table** instead.

```diagram title="Three Snowflake View Types Compared"
[Standard View]     ─▶ SQL macro (0 storage). Pushes filters IN
[Secure View]       ─▶ Hides DDL & blocks pushdown (safe isolation)
[Materialized View] ─▶ Pre-computed copy (1 table ONLY, auto-refresh)
```

## Execution Mechanics & Optimizer Inlining

A **Standard View** stores zero physical rows. When a user queries `V_COMPLETED_ORDERS`, Snowflake's Cloud Services compiler expands the view's SQL text directly into the caller's query plan—exactly like a CTE—and applies global optimizations such as predicate pushdown, column pruning, and join reordering. If the caller adds `WHERE total_usd > 500`, the optimizer pushes that predicate past the view boundary straight into the base table's micro-partition Zone Maps, scanning the minimum possible bytes.

A **Secure View** (`CREATE SECURE VIEW`) disables two things deliberately: visibility of the view definition (`GET_DDL()` and `INFORMATION_SCHEMA.VIEWS.VIEW_DEFINITION` return `NULL` to non-owners) and cross-boundary predicate pushdown or expression reordering. Internally, Snowflake wraps the Secure View in an optimization barrier so the view's own `WHERE` clause and projections execute strictly before any outer user expression.

A **Materialized View** (Enterprise Edition+) flips the model from read-time computation to write-time maintenance. Snowflake physically stores the pre-computed query output in its own hidden micro-partitions and launches a **serverless background service** whenever DML commits arrive on the base table. Remarkably, Snowflake's optimizer can perform **transparent query rewrite**: even if an analyst queries the raw base table directly, the optimizer detects that the Materialized View satisfies the aggregation and transparently routes the read to the smaller pre-computed micro-partitions.

## Side-Channel Attacks & Why Secure Views Block Pushdown

Why does blocking filter pushdown matter for security? Suppose a Standard View filters executive compensation with `WHERE salary_band <> 'EXEC'`. A malicious caller submits:

```sql reference="Side-Channel Inference Probe"
SELECT * FROM hr_standard_view
WHERE 1 / (salary - 250000) = 0;
```

In a Standard View, the cost-based optimizer may evaluate the user's highly selective expression `1 / (salary - 250000)` *before* checking `salary_band <> 'EXEC'`—or push both predicates into the scan layer in arbitrary order. When the scan encounters an executive row earning `$250,000`, Snowflake throws a `Division by zero` error, proving to the caller that an executive with that exact salary exists even though zero rows were returned! Similarly, inspecting the Query Profile of a Standard View reveals base-table micro-partition counts and operator timings. **Secure Views** block user expressions from running ahead of view filters and suppress internal Query Profile details for non-owners, closing both inference channels at the cost of disabling certain join/filter pushdowns.

## Materialized View Rewrite Rules, Restrictions & Credit Math

Materialized Views carry the strictest SQL grammar in Snowflake because their incremental maintenance engine must update pre-computed partitions using only deltas from a **single base table**.

| Feature | Standard View | Secure View | Materialized View (Enterprise+) |
|---|---|---|---|
| **Stores Physical Data?** | No (metadata only) | No (metadata only) | Yes (billed storage + Time Travel + Fail-safe) |
| **SQL Definition Visible?** | Yes (`GET_DDL` to readers) | **No** (hidden from non-owners) | Yes (unless `CREATE SECURE MATERIALIZED VIEW`) |
| **Filter Pushdown Allowed?** | Yes (fastest execution) | **Restricted** (prevents side-channel leaks) | Reads pre-aggregated micro-partitions directly |
| **Allows `JOIN`s / `HAVING` / `LIMIT`?** | Yes | Yes | **NO** (single base table only; no self-joins, no `HAVING`, no `LIMIT`) |
| **Allows Window Functions / `QUALIFY`?** | Yes | Yes | **NO** (forbidden in MV definitions) |
| **Allows `CURRENT_TIMESTAMP()`?** | Yes | Yes | **NO** (must be deterministic; no UDFs or subqueries) |
| **Transparent Optimizer Rewrite?** | Inlined | Isolated | **Yes** (queries on base table can auto-route to MV!) |
| **Background Maintenance Credits?** | None | None | **Yes** (serverless compute on base-table DML) |

Two additional rules govern Materialized Views in production:
1. **Secondary Clustering Pattern:** Even without aggregation, you can create an MV with `SELECT * FROM events` and attach a different `CLUSTER BY (user_id)` on the MV than on the base table (`CLUSTER BY (event_date)`). Snowflake's optimizer automatically routes `WHERE user_id = ...` queries to the MV while `WHERE event_date = ...` hits the base table.
2. **Staleness Guarantee vs. Cost:** Unlike async cron jobs, queries against an MV **always** return transactionally consistent results. If background serverless maintenance has not yet caught up with a recent insert on the base table, Snowflake reads the MV for older micro-partitions and merges the unrefreshed base-table delta at query time—protecting correctness while you pay serverless credits for ongoing maintenance.

## Worked Examples

Look at `events_sample` (`query_perf` dataset) and `customers_pii` (`rbac_governance` dataset):

**`events_sample` (4 rows):**

| event_id | event_date | event_ts | user_id | event_type | revenue |
|---|---|---|---|---|---|
| E-1 | 2026-03-01 | 2026-03-01 09:00:00 | U-10 | PURCHASE | 49.0 |
| E-2 | 2026-03-01 | 2026-03-01 14:30:00 | U-20 | VIEW | 0.0 |
| E-3 | 2026-03-02 | 2026-03-02 10:15:00 | U-10 | PURCHASE | 120.0 |
| E-4 | 2026-03-03 | 2026-03-03 18:45:00 | U-30 | PURCHASE | 75.5 |

**`customers_pii` (3 rows):**

| customer_id | region | email | tier | ltv_usd |
|---|---|---|---|---|
| C-101 | US | ava@acme.io | enterprise | 12400.0 |
| C-102 | EU | ben@beta.de | growth | 3200.0 |
| C-103 | US | claire@gamma.com | starter | 450.0 |

**Example 1: Basic — Standard View vs. Secure View vs. Materialized View DDL**

```sql reference="Snowflake View DDLs"
-- 1. Standard View: fast, zero storage, inlined by optimizer
CREATE OR REPLACE VIEW ANALYTICS_DB.GOLD.V_COMPLETED_ORDERS AS
SELECT order_id, customer_id, total_usd
FROM ANALYTICS_DB.SILVER.FACT_ORDERS
WHERE status = 'COMPLETED';

-- 2. Secure View: required for Data Sharing & row-isolation security
CREATE OR REPLACE SECURE VIEW ANALYTICS_DB.GOLD.SV_US_CUSTOMERS AS
SELECT customer_id, email, tier, ltv_usd
FROM ANALYTICS_DB.GOLD.CUSTOMERS_PII
WHERE region = 'US';

-- 3. Materialized View: single-table pre-aggregation (no JOINs, no HAVING!)
CREATE OR REPLACE MATERIALIZED VIEW ANALYTICS_DB.GOLD.MV_DAILY_USER_REVENUE AS
SELECT event_date, event_type, COUNT(*) AS events_cnt, SUM(revenue) AS total_rev
FROM ANALYTICS_DB.SILVER.EVENTS_SAMPLE
GROUP BY event_date, event_type;
```

*Step-by-step trace:*
- `V_COMPLETED_ORDERS` registers only SQL text in Cloud Services metadata; querying it expands `status = 'COMPLETED'` directly into the caller's plan against `FACT_ORDERS`.
- `SV_US_CUSTOMERS` attaches the `SECURE` flag in metadata, hiding the `WHERE region = 'US'` predicate from `GET_DDL` and forcing the optimizer to filter `region = 'US'` before evaluating any caller predicate.
- `MV_DAILY_USER_REVENUE` passes Snowflake's strict MV validator because it references a single base table (`EVENTS_SAMPLE`), uses deterministic `GROUP BY` columns, and computes additive aggregates (`COUNT(*)`, `SUM(revenue)`) without `JOIN`, `HAVING`, `QUALIFY`, or `LIMIT`.

**Example 2: Practical — running the `MV_DAILY_USER_REVENUE` aggregation query**

```sql runnable="snowflake" dataset="query_perf"
SELECT
  event_date,
  event_type,
  COUNT(*) AS events_cnt,
  ROUND(SUM(revenue), 2) AS total_rev
FROM events_sample
GROUP BY event_date, event_type
ORDER BY event_date, event_type;
```

*Expected output:*

| event_date | event_type | events_cnt | total_rev |
|---|---|---|---|
| 2026-03-01 | PURCHASE | 1 | 49.0 |
| 2026-03-01 | VIEW | 1 | 0.0 |
| 2026-03-02 | PURCHASE | 1 | 120.0 |
| 2026-03-03 | PURCHASE | 1 | 75.5 |

*Step-by-step trace:*
1. `FROM events_sample` supplies the 4 raw events (`E-1` through `E-4`).
2. `GROUP BY event_date, event_type` buckets `E-1` (`2026-03-01`, `PURCHASE`) and `E-2` (`2026-03-01`, `VIEW`) into separate groups, while `E-3` and `E-4` each form their own daily `PURCHASE` buckets.
3. `COUNT(*)` and `ROUND(SUM(revenue), 2)` summarize each bucket (`49.0`, `0.0`, `120.0`, `75.5`).
4. In production on a billion-row `EVENTS_SAMPLE` table, an MV stores these 4 summary rows in pre-computed micro-partitions; a dashboard running this exact query—or even filtering `WHERE event_date = '2026-03-02'`—automatically rewrites to scan the tiny MV instead of the billion-row base table.

**Example 3: Edge case — Secure View row-isolation simulation**

```sql runnable="snowflake" dataset="rbac_governance"
SELECT
  customer_id,
  region,
  tier,
  ltv_usd
FROM customers_pii
WHERE region = 'US'
ORDER BY customer_id;
```

*Expected output:*

| customer_id | region | tier | ltv_usd |
|---|---|---|---|
| C-101 | US | enterprise | 12400.0 |
| C-103 | US | starter | 450.0 |

*Step-by-step trace:*
1. The view barrier evaluates `WHERE region = 'US'` first across `customers_pii`, keeping `C-101` and `C-103` and discarding `C-102` (`EU`, `ltv_usd = 3200.0`).
2. Only those 2 surviving rows pass upward to any outer user `WHERE` or projection expressions, guaranteeing that an outer expression like `1 / (ltv_usd - 3200)` can never execute against `C-102` and leak its `ltv_usd` via a divide-by-zero exception.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Creating a `MATERIALIZED VIEW` that joins `fact_orders` to `dim_customers` or deduplicates rows using `QUALIFY ROW_NUMBER() OVER (...) = 1`.
  *Failure mechanic:* Snowflake rejects the `CREATE MATERIALIZED VIEW` DDL immediately with a compilation error (`SQL compilation error: Invalid materialized view definition. Joins / Window functions are not supported`).
- ✅ **Right:** Use a **Dynamic Table** (`CREATE DYNAMIC TABLE ... TARGET_LAG = '5 minutes'`) whenever you need pre-computed multi-table joins, `QUALIFY` deduplication, or multi-hop transformations, and reserve **Materialized Views** strictly for single-table rollups or secondary `CLUSTER BY` patterns.

- ❌ **Wrong:** Using a Standard View (`CREATE VIEW`) to enforce multi-tenant isolation (`WHERE tenant_id = CURRENT_USER()`) or attempting to add a Standard View to an external Data Share.
  *Failure mechanic:* Standard Views allow optimizer expression pushdown that can leak hidden rows through error-based side channels (like `1 / (salary - X)`), and `GRANT SELECT ON VIEW ... TO SHARE` fails outright because Snowflake forbids sharing non-secure views.
- ✅ **Right:** Always declare `CREATE SECURE VIEW` (or attach a **Row Access Policy** on Enterprise Edition+) when hiding rows from untrusted callers or exposing views in Secure Data Sharing.

- ❌ **Wrong:** Enabling Materialized Views on high-churn staging or `UPDATE`/`DELETE`-heavy tables without monitoring serverless maintenance credits.
  *Failure mechanic:* Every micro-partition rewrite on the base table triggers background serverless MV recomputation (`MATERIALIZED_VIEW_REFRESH_HISTORY`), often costing far more credits than the occasional dashboard scan it accelerates.
- ✅ **Right:** Create Materialized Views only on **append-mostly, high-read / low-write** tables where the aggregation shrinks row count by at least 10x–100x and queries run repeatedly.

## When to Use & Comparisons

| Use Case | Best View / Table Object | Cost & Latency Profile |
|---|---|---|
| Reusable SQL logic, joins, zero extra storage | **Standard View** | 0 storage, 0 maintenance; fastest optimizer plans via filter pushdown |
| External Data Sharing or strict row-isolation barrier | **Secure View** | 0 storage; disables unsafe pushdown (10–30% slower on complex outer filters) |
| Single-table high-frequency rollup or secondary `CLUSTER BY` | **Materialized View** | Extra storage + serverless refresh credits; transparent base-table rewrite |
| Multi-table join + dedup + configurable freshness SLA | **Dynamic Table** | Extra storage + warehouse/serverless refresh; declarative DAG (no base-table rewrite) |

**Rule of thumb:** Start with a **Standard View** for internal modeling, upgrade to a **Secure View** when crossing trust boundaries or Data Shares, choose a **Materialized View** only when a single-table rollup or secondary cluster order runs hundreds of times per day against relatively stable data, and use a **Dynamic Table** for everything else requiring pre-computed joins or deduplication.

## Key Takeaways

- **Standard Views** are zero-storage SQL macros that inline into the caller's plan for maximum optimizer speed, but their definitions are visible and predicate pushdown can expose side-channel inference leaks.
- **Secure Views** hide DDL and enforce an optimization barrier so inner security predicates always run before outer caller expressions—mandatory for Secure Data Sharing.
- **Materialized Views** (Enterprise+) pre-compute single-table queries only (no `JOIN`, no window functions/`QUALIFY`, no `HAVING`, no `LIMIT`, no non-deterministic functions) and support transparent optimizer rewrite.
- Materialized Views incur both physical storage and **serverless background maintenance credits** on every base-table change, audited via `SNOWFLAKE.ACCOUNT_USAGE.MATERIALIZED_VIEW_REFRESH_HISTORY`.
- Whenever you need materialized **joins**, **`QUALIFY` deduplication**, or multi-layer pipelines, use a **Dynamic Table** instead of a Materialized View.
