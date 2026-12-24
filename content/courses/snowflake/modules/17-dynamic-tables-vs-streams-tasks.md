---
id: sf-17-dynamic-tables-vs-streams-tasks
moduleId: sf-mod-7
order: 3
title: Dynamic Tables (TARGET_LAG, Incremental vs Full Refresh) vs Streams+Tasks
estimatedMinutes: 16
tags: [Dynamic Tables, TARGET_LAG, Incremental Refresh, Medallion, Pipelines]
linkedChallengeIds: [sf-ch-5]
---

## Declarative Medallion Pipelines with Dynamic Tables

Building a multi-hop Bronze -> Silver -> Gold pipeline with Streams and Tasks gives you total control, but it forces you to maintain significant boilerplate at every single layer: creating one Stream per consumer, writing deduplicating `MERGE` statements with `METADATA$ACTION`, chaining `AFTER` Task dependencies, and remembering to resume child tasks in order after every deployment.

### Declarative Lineage and Automatic Incremental Refresh

**Dynamic Tables** replace that imperative wiring with **declarative data engineering**—similar to dbt's incremental models, but managed natively by Snowflake's continuous refresh engine. You simply write a standard SQL `SELECT` query plus a freshness SLA (`TARGET_LAG = '5 minutes'`), and Snowflake automatically infers the lineage graph, tracks micro-partition deltas on upstream tables, computes incremental diffs wherever possible, and schedules refreshes across your entire DAG.

### The Silent `FULL` Refresh Fallback Trap

However, Dynamic Tables come with a subtle cost trap: by default, `REFRESH_MODE = AUTO` will **silently fall back to a `FULL` table rebuild** if your SQL uses an operator that Snowflake's incremental engine cannot differentiate—turning a cheap 2-second delta update into a full multi-terabyte scan every 5 minutes!

```diagram title="Declarative Dynamic Table DAG with TARGET_LAG = DOWNSTREAM"
[RAW_ORDERS Table]
       │ (auto-tracked micro-partition deltas)
       ▼
[DT: SILVER_ORDERS] (TARGET_LAG = DOWNSTREAM)
       │               ▲ Refreshes ONLY when Gold needs fresh data!
       ▼
[DT: GOLD_CUSTOMER_LTV] (TARGET_LAG = '5 minutes')
```

## `TARGET_LAG`, `DOWNSTREAM`, and DAG Scheduling

When you declare a Dynamic Table, you specify **how stale** it is allowed to be rather than *when* a cron job should run:

| Property / Option | Values | Internal Execution Behavior |
|---|---|---|
| **`TARGET_LAG = '<N> minutes \| hours'`** | Minimum `1 minute` (or seconds on newer tiers) | Snowflake schedules refreshes dynamically so data lag behind upstream commits stays under `TARGET_LAG` |
| **`TARGET_LAG = DOWNSTREAM`** | Keyword `DOWNSTREAM` | Intermediate Dynamic Table never refreshes on its own timer; it refreshes **on-demand** strictly when a downstream Dynamic Table's `TARGET_LAG` requires it |
| **`WAREHOUSE = my_wh`** | Virtual Warehouse name | Compute used during refresh (Snowflake also supports Serverless Dynamic Tables on supported tiers) |
| **`REFRESH_MODE = AUTO` (default)** | `AUTO`, `INCREMENTAL`, `FULL` | `AUTO` tries `INCREMENTAL`; if unsupported SQL is detected, it **silently falls back to `FULL`**! |
| **`REFRESH_MODE = INCREMENTAL`** | Explicit enforcement | **Fails `CREATE DYNAMIC TABLE` immediately** if any operator prevents incremental maintenance—zero silent surprises |
| **`INITIALIZE = ON_CREATE` vs `ON_SCHEDULE`** | `ON_CREATE` (default) | `ON_CREATE` populates the table synchronously during DDL; `ON_SCHEDULE` returns immediately and loads asynchronously on first tick |

**Why `TARGET_LAG = DOWNSTREAM` saves massive compute:** Suppose `SILVER_ORDERS` feeds only `GOLD_DAILY_KPI` (`TARGET_LAG = '1 hour'`). If you mistakenly set `SILVER_ORDERS` to `TARGET_LAG = '5 minutes'`, Silver refreshes 12 times per hour even though Gold only reads it once per hour! Setting `TARGET_LAG = DOWNSTREAM` on Silver synchronizes its refresh cadence directly to Gold's 1-hour SLA—skipping 11 wasted warehouse wake-ups.

## Incremental vs. Full Refresh Operators

Under the hood, Snowflake's Dynamic Table incremental engine builds a relational algebra diff tree over micro-partition changes since the last refresh snapshot:

- **Incremental-Friendly Operators:**
  - Projections, filters (`WHERE`), `INNER JOIN`, `LEFT OUTER JOIN` (depending on join-key complexity), `UNION ALL`.
  - Standard `GROUP BY` aggregates (`SUM`, `COUNT`, `MIN`, `MAX`, `AVG`)—note `COUNT(DISTINCT)` and `MEDIAN` can restrict incremental maintenance or require state tracking.
  - Specific deduplication patterns: `QUALIFY ROW_NUMBER() OVER (PARTITION BY pk ORDER BY ts DESC) = 1` (top-1 per partition is explicitly supported incrementally in modern Snowflake!).
- **Operators That Force `FULL` Refresh Fallback:**
  - Non-deterministic functions (`CURRENT_TIMESTAMP()`, `CURRENT_DATE()`, `RANDOM()`, `UUID_STRING()`).
  - External functions, non-SQL/complex Python UDFs in certain contexts, or `UNION` (distinct deduplication across branches—prefer `UNION ALL`).
  - Arbitrary window frames (`ROWS BETWEEN ...`, `LAG`/`LEAD` without supported partitioning), `LIMIT`/`OFFSET` inside the DT definition, or reading from unsupported external/non-change-tracked views.
  - Exceeding change-threshold heuristics (if >X% of base partitions mutated at once, Snowflake may execute a single full recompute for speed).

Always inspect `SNOWFLAKE.ACCOUNT_USAGE.DYNAMIC_TABLE_REFRESH_HISTORY` (or `INFORMATION_SCHEMA.DYNAMIC_TABLES`) to verify `REFRESH_ACTION = 'INCREMENTAL'` rather than `'FULL'`.

## Dynamic Tables vs. Streams + Tasks Decision Boundary

Dynamic Tables do **not** replace Streams + Tasks everywhere. Because a Dynamic Table is strictly a declarative `SELECT` materialization:

- **No procedural control flow:** It **cannot** run `IF / ELSE` branching, call REST webhooks, execute `CALL my_stored_proc()`, or run custom `MERGE` logic (such as retaining historical Type-2 SCD rows when source records are physically deleted from Bronze!).
- **Materialized Views vs. Dynamic Tables:** Materialized Views support **transparent base-table query rewrite** (queries hitting the raw table automatically route to the MV) and guarantee zero staleness at read time, but **forbid joins and window functions**.
- **Dynamic Tables trade-off:** Dynamic Tables allow joins, `QUALIFY`, and multi-hop DAGs, but callers must query the Dynamic Table name directly and tolerate up to `TARGET_LAG` staleness.

## Worked Examples

Look at `cdc_orders_stream` (`cdc_events` dataset) and `dynamic_table_refresh` (`pipeline_jobs` dataset):

**`dynamic_table_refresh` (3 rows):**

| dt_name | refresh_mode | refresh_action | target_lag_sec | actual_lag_sec | rows_inserted | rows_deleted |
|---|---|---|---|---|---|---|
| SILVER_ORDERS_DT | INCREMENTAL | INCREMENTAL | 300 | 140 | 1250 | 45 |
| GOLD_LTV_DT | INCREMENTAL | INCREMENTAL | 300 | 195 | 320 | 12 |
| GOLD_COMPLEX_DT | AUTO | FULL | 300 | 680 | 500000 | 500000 |

**Example 1: Basic — declaring a 2-hop Bronze -> Silver -> Gold Dynamic Table chain**

```sql reference="Snowflake Dynamic Table DDL"
-- Hop 1: Silver deduplication chained via DOWNSTREAM lag + strict INCREMENTAL mode
CREATE OR REPLACE DYNAMIC TABLE ANALYTICS_DB.SILVER.DT_ORDERS_DEDUP
  TARGET_LAG = DOWNSTREAM
  WAREHOUSE = TRANSFORM_WH
  REFRESH_MODE = INCREMENTAL
AS
SELECT order_id, customer_id, status, amount_usd, updated_at
FROM ANALYTICS_DB.RAW.ORDER_EVENTS
QUALIFY ROW_NUMBER() OVER (PARTITION BY order_id ORDER BY updated_at DESC) = 1;

-- Hop 2: Gold aggregation sets the 5-minute SLA for the entire chain
CREATE OR REPLACE DYNAMIC TABLE ANALYTICS_DB.GOLD.DT_CUSTOMER_LTV
  TARGET_LAG = '5 minutes'
  WAREHOUSE = TRANSFORM_WH
  REFRESH_MODE = INCREMENTAL
AS
SELECT
  customer_id,
  ROUND(SUM(IFF(status = 'REFUNDED', -amount_usd, amount_usd)), 2) AS net_ltv,
  COUNT(*) AS order_cnt
FROM ANALYTICS_DB.SILVER.DT_ORDERS_DEDUP
WHERE status IN ('COMPLETED', 'REFUNDED')
GROUP BY customer_id;
```

*Step-by-step trace:*
- `DT_ORDERS_DEDUP` validates `QUALIFY ROW_NUMBER() ... = 1` against `REFRESH_MODE = INCREMENTAL` at creation time and registers `TARGET_LAG = DOWNSTREAM`.
- `DT_CUSTOMER_LTV` drives the schedule: every ~5 minutes (if upstream `ORDER_EVENTS` had commits), Snowflake incrementally refreshes `DT_ORDERS_DEDUP` first and immediately feeds those changed rows into `DT_CUSTOMER_LTV`—no Streams, no `MERGE`, and no `AFTER` Task boilerplate required.

**Example 2: Practical — running the Customer LTV Dynamic Table query**

Using `cdc_orders_stream` (`cdc_events` dataset) to simulate the exact deduplication + net LTV aggregation performed across Hop 1 and Hop 2:

```sql runnable="snowflake" dataset="cdc_events"
WITH deduped AS (
  SELECT record_id, customer_id, status, amount, metadata_action
  FROM cdc_orders_stream
  QUALIFY ROW_NUMBER() OVER (
    PARTITION BY record_id
    ORDER BY updated_at DESC, IFF(metadata_action = 'INSERT', 1, 0) DESC
  ) = 1
)
SELECT
  customer_id,
  ROUND(SUM(IFF(status = 'REFUNDED', -amount, amount)), 2) AS net_ltv,
  COUNT(*) AS active_orders
FROM deduped
WHERE metadata_action <> 'DELETE'
GROUP BY customer_id
ORDER BY net_ltv DESC, customer_id;
```

*Expected output:*

| customer_id | net_ltv | active_orders |
|---|---|---|
| C-30 | 210.0 | 1 |
| C-10 | 90.0 | 2 |

*Step-by-step trace:*
1. `deduped` reduces the 7 raw events down to 4 latest states per `record_id`: `REC-1` (`C-10`, `PAID`, `135.0`, `INSERT`), `REC-2` (`C-20`, `DELETE`), `REC-3` (`C-30`, `PAID`, `210.0`, `INSERT`), and `REC-4` (`C-10`, `REFUNDED`, `45.0`, `INSERT`).
2. `WHERE metadata_action <> 'DELETE'` drops `REC-2` (`C-20`), leaving 3 active orders (`REC-1`, `REC-3`, `REC-4`).
3. `GROUP BY customer_id` aggregates `C-10` (`+135.0 - 45.0 = 90.0`, `2` orders) and `C-30` (`+210.0`, `1` order).
4. `ORDER BY net_ltv DESC` places `C-30` (`210.0`) ahead of `C-10` (`90.0`).

**Example 3: Edge case — spotting `FULL` refresh fallback and SLA breaches**

*(Uses preloaded table `dynamic_table_refresh` — click **View Setup** to inspect the full input data.)*

```sql runnable="snowflake" dataset="pipeline_jobs"
SELECT
  dt_name,
  refresh_mode,
  refresh_action,
  target_lag_sec,
  actual_lag_sec,
  IFF(actual_lag_sec > target_lag_sec, 'SLA_BREACH', 'ON_TARGET') AS sla_status,
  IFF(refresh_mode = 'AUTO' AND refresh_action = 'FULL', 'CHECK_INCREMENTAL_COMPATIBILITY', 'OK') AS tuning_hint
FROM dynamic_table_refresh
ORDER BY actual_lag_sec DESC;
```

*Expected output:*

| dt_name | refresh_mode | refresh_action | target_lag_sec | actual_lag_sec | sla_status | tuning_hint |
|---|---|---|---|---|---|---|
| GOLD_COMPLEX_DT | AUTO | FULL | 300 | 680 | SLA_BREACH | CHECK_INCREMENTAL_COMPATIBILITY |
| GOLD_LTV_DT | INCREMENTAL | INCREMENTAL | 300 | 195 | ON_TARGET | OK |
| SILVER_ORDERS_DT | INCREMENTAL | INCREMENTAL | 300 | 140 | ON_TARGET | OK |

*Step-by-step trace:*
1. `SILVER_ORDERS_DT` and `GOLD_LTV_DT` both ran `INCREMENTAL` refreshes (`1,250`/`320` inserted rows) well inside their `300s` target lag (`140s` and `195s` actual -> `ON_TARGET`).
2. `GOLD_COMPLEX_DT` was created with `REFRESH_MODE = AUTO`, silently fell back to `FULL` (rewriting all `500,000` rows every cycle!), took `680s > 300s`, and breached its freshness SLA -> flagged `SLA_BREACH` + `CHECK_INCREMENTAL_COMPATIBILITY`.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Leaving `REFRESH_MODE = AUTO` on every Dynamic Table and never auditing `DYNAMIC_TABLE_REFRESH_HISTORY`.
  *Failure mechanic:* A single unsupported clause (like `CURRENT_TIMESTAMP()` or `UNION`) causes Snowflake to silently downgrade the table to **`FULL` refresh**, rewriting terabytes every few minutes and blowing both your credit budget and `TARGET_LAG` SLA.
- ✅ **Right:** Explicitly specify **`REFRESH_MODE = INCREMENTAL`** during development so unsupported SQL fails fast at `CREATE` time, and monitor `DYNAMIC_TABLE_REFRESH_HISTORY` for unexpected `FULL` actions.

- ❌ **Wrong:** Assigning `TARGET_LAG = '1 minute'` to every Bronze, Silver, and Gold Dynamic Table independently.
  *Failure mechanic:* Intermediate Silver tables wake up their warehouse every 60 seconds even when Gold dashboards only refresh every 30 or 60 minutes, burning 10x–30x unnecessary warehouse credits.
- ✅ **Right:** Set **`TARGET_LAG = DOWNSTREAM`** on all intermediate Bronze/Silver Dynamic Tables and define explicit time-based `TARGET_LAG` values solely on terminal Gold consumer tables.

- ❌ **Wrong:** Trying to build a Materialized View for a multi-table join, or forcing Dynamic Tables into workflows that require custom procedural `IF/ELSE` logic, external API calls, or preserving deleted historical rows in an SCD Type 2 archive.
  *Failure mechanic:* Materialized Views reject joins outright, while Dynamic Tables reflect current `SELECT` state (meaning hard-deleted source rows disappear from the DT rather than closing out an SCD `valid_to` timestamp).
- ✅ **Right:** Choose **Materialized Views** for single-table transparent query rewrites, **Dynamic Tables** for declarative multi-hop joins/aggregations/dedup, and **Streams + Tasks** for procedural logic, Stored Procedures, and custom SCD Type 2 `MERGE` history.

## When to Use & Comparisons

| Pipeline Requirement | Materialized View | Dynamic Table | Streams + Tasks |
|---|---|---|---|
| Multi-table `JOIN`s & `QUALIFY` dedup | Not supported | **Best fit** (declarative, 0 boilerplate) | Supported (manual Stream + `MERGE`) |
| Freshness SLA (`TARGET_LAG`) | Automatic (always transactionally fresh) | Automatic (configurable lag + `DOWNSTREAM`) | Cron / schedule-based (`SCHEDULE`) |
| Procedural `IF/ELSE`, Stored Procs, alerts | Not supported | Not supported | **Best fit** |
| Preserving rows after source deletion (SCD2) | Not supported | Not supported | **Best fit** (custom `MERGE` rules) |
| Transparent base-table query rewrite | **Yes** | No (query DT name directly) | No |

**Rule of thumb:** Default to **Dynamic Tables** (`REFRESH_MODE = INCREMENTAL`, intermediate `TARGET_LAG = DOWNSTREAM`) for 80% of declarative Silver/Gold SQL pipelines; drop down to **Streams + Tasks** only when you need custom DML semantics, Stored Procedures, or multi-system procedural orchestration.

## Key Takeaways

- **Dynamic Tables** turn multi-hop SQL transformations into declarative `SELECT + TARGET_LAG` pipelines with automatic lineage tracking and incremental refresh.
- Use **`TARGET_LAG = DOWNSTREAM`** on intermediate Silver Dynamic Tables so they refresh strictly when downstream Gold Dynamic Tables need fresh data.
- Always test with **`REFRESH_MODE = INCREMENTAL`** so unsupported SQL fails immediately instead of silently degrading into costly **`FULL`** refreshes under `AUTO`.
- Dynamic Tables replace `Stream + MERGE + Task` boilerplate for declarative transforms, while **Streams + Tasks** remain essential for procedural workflows, Stored Procedures, and custom SCD Type 2 deletes.
- Audit `DYNAMIC_TABLE_REFRESH_HISTORY` for `REFRESH_ACTION = 'FULL'` and `actual_lag_sec > target_lag_sec` SLA breaches.
