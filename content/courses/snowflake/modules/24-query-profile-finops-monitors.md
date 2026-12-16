---
id: sf-24-query-profile-finops-monitors
moduleId: sf-mod-10
order: 1
title: Query Profile Diagnostics (Spill, Pruning, Join Explosion) & Resource Monitors
estimatedMinutes: 16
tags: [Query Profile, FinOps, Resource Monitors, Spillover, Join Explosion]
---

## Diagnosing Bottlenecks with Query Profile and FinOps Guardrails

When a Snowflake pipeline suddenly jumps from 2 minutes to 45 minutes—or your monthly credit bill doubles—guessing blindly by resizing a warehouse from `MEDIUM` to `2XLARGE` rarely fixes the underlying bug. Often a `2XLARGE` burns `8x` more credits per minute on an accidental Cartesian join or a broken filter without finishing meaningfully faster.

Snowflake's **Query Profile** gives you X-ray vision into the compiled operator DAG—exposing exactly where time, memory, and I/O went (`Bytes spilled to local/remote storage`, `Partitions scanned vs. total`, `Join` row explosions, and `Queued (overload)` wait time). Paired with **Resource Monitors**, **`STATEMENT_TIMEOUT_IN_SECONDS`**, **`QUERY_TAG`** attribution, and **Snowflake Budgets**, you move from reactive bill shock to disciplined FinOps engineering.

```diagram title="Reading Snowflake Query Profile Bottlenecks"
[Query Profile Operator DAG]
   ├── Partitions scanned / total ~100%? ─▶ Fix predicate / CLUSTER BY
   ├── Join output >> input rows?        ─▶ Fix key / pre-aggregate
   ├── Bytes spilled local/remote > 0?   ─▶ Scale UP WH or shrink data
   └── High Queued (Overload) wait time? ─▶ Scale OUT Multi-Cluster WH
```

## Diagnosing the Four Classic Query Profile Bottlenecks

When opening a slow query in Snowsight's **Query Profile** (or querying `SNOWFLAKE.ACCOUNT_USAGE.QUERY_HISTORY`), check these four signals in strict diagnostic order:

1. **Pruning Ratio (`Partitions scanned / Partitions total`):**
   If `TableScan` reads `980 / 1000` partitions (`98%`) for a 1-day filter, compute nodes are wasting I/O before joins even begin. Fix non-sargable filters (`TO_CHAR(ts)` -> half-open `ts >= ... AND ts < ...`), add `::TYPE` casts on `VARIANT` fields, or evaluate a **Clustering Key** / **Search Optimization** (`> 1 TB`).
2. **Exploding Joins (Fan-Out):**
   Inspect every `Join` operator's **Rows Produced** vs. **Rows Input**. If 1M orders joined to 500K items emits **400M rows**, you have a many-to-many join, duplicate keys on the dimension side, or a missing `ON` predicate (`CROSS JOIN` explosion). No warehouse resize fixes an O(N*M) join bug—deduplicate or pre-aggregate the child table to 1:1 grain *before* joining!
3. **Memory Spill (`Bytes spilled to local storage` -> `Bytes spilled to remote storage`):**
   Every Virtual Warehouse node has fixed RAM (plus local NVMe SSD). When a `HashJoin`, `Sort`, `Window`, or `Aggregate` operator exceeds node RAM:
   - First it spills to **local NVMe SSD** (`Bytes spilled to local storage`)—noticeably slower (~2–5x).
   - Once local SSD fills up, it spills to **remote S3 / GCS / Azure Blob** (`Bytes spilled to remote storage`)—catastrophically slow (10x–50x) due to network round-trips!
   - **Fix:** Scale **UP** the warehouse (`SMALL` -> `MEDIUM` -> `LARGE`, doubling RAM + local SSD per step), select fewer columns (avoid `SELECT *`), or reduce input rows/join fan-out earlier.
4. **Concurrency Queueing (`Queued (Overload)` vs. `Execution Time`):**
   If `execution_time_ms` is `4.2s` while `queued_overload_ms` is `19.5s`, the query itself is fast—it is simply waiting in line behind other queries on a single cluster! Scaling **UP** won't help concurrency as effectively as scaling **OUT** with a **Multi-Cluster Warehouse** (`MAX_CLUSTER_COUNT > 1`).

| Query Profile Symptom | Root Cause | Exact Engineering Fix |
|---|---|---|
| **Bytes spilled to remote storage > 0** | Operator state (sort/hash/window) exceeded RAM + local SSD | Scale **UP** WH (`M -> L`), drop unused columns, or fix join fan-out |
| **Partitions scanned / total > 50%** | Non-sargable `WHERE`, untyped `VARIANT`, or unclustered key | Half-open bounds (`>=` / `<`), explicit `::TYPE`, or cluster (`>1 TB`) |
| **Join output >> Join input** | Many-to-many join, duplicate dimension keys, or `NULL` key skew | Deduplicate (`QUALIFY ROW_NUMBER()=1`) or pre-aggregate before joining |
| **High `Queued (Overload)` wait** | Too many concurrent queries on 1 cluster | Enable Multi-Cluster scale-out (`STANDARD` or `ECONOMY`) |

## Resource Monitors: `NOTIFY` vs. `SUSPEND` vs. `SUSPEND_IMMEDIATE`

A **Resource Monitor** tracks credits consumed by assigned Virtual Warehouses (or the whole account) over a billing interval (`DAILY`, `WEEKLY`, `MONTHLY`, `YEARLY`, or `NEVER` for one-off caps) and triggers automated actions at percentage thresholds:

- **`ON 75 PERCENT DO NOTIFY`:** Sends email/Snowsight alert to account admins and specified users without interrupting workloads.
- **`ON 95 PERCENT DO SUSPEND`:** Allows **currently running** queries to finish cleanly, then suspends the warehouse and blocks all *new* queries. *Warning:* If a single runaway 4-hour `2XLARGE` backfill started at `94%`, `SUSPEND` alone lets it keep burning credits well past `100%`!
- **`ON 100 PERCENT DO SUSPEND_IMMEDIATE`:** Immediately **cancels all in-flight queries** and suspends the warehouse—hard-capping spend.

**Critical caveat:** Resource Monitors track **Virtual Warehouse credits only**—they do **not** meter or stop Serverless features (Snowpipe, Automatic Clustering, Search Optimization, Materialized Views, Serverless Tasks). Use **Snowflake Budgets** to track and alert on combined warehouse + serverless spend.

## `QUERY_TAG`, `STATEMENT_TIMEOUT_IN_SECONDS` & FinOps Chargeback

Two lightweight session/warehouse parameters prevent runaway mistakes and enable exact cost attribution:
- **`STATEMENT_TIMEOUT_IN_SECONDS`:** Defaults to `172,800` seconds (**48 hours**!) at the account level. Set this to `600–1800` seconds on BI/ad-hoc warehouses so a forgotten cross-join dies after 10 minutes instead of burning credits all weekend.
- **`QUERY_TAG`:** Set `ALTER SESSION SET QUERY_TAG = 'team=revops;pipeline=daily_ltv';` in dbt, Airflow, or BI connectors so `ACCOUNT_USAGE.QUERY_HISTORY` and `WAREHOUSE_METERING_HISTORY` attribute credits down to individual models, teams, or dashboards.

## Worked Examples

Look at `query_history` in the `query_perf` dataset:

| query_id | warehouse_name | warehouse_size | execution_time_ms | queued_overload_ms | bytes_spilled_remote | partitions_scanned | partitions_total |
|---|---|---|---|---|---|---|---|
| Q-01 | TRANSFORM_WH | MEDIUM | 185000 | 0 | 180,000,000,000 | 980 | 1000 |
| Q-02 | BI_WH | SMALL | 4200 | 19500 | 0 | 25 | 1000 |
| Q-03 | BI_WH | SMALL | 85 | 0 | 0 | 0 | 1000 |
| Q-04 | TRANSFORM_WH | LARGE | 12400 | 0 | 0 | 42 | 1000 |

**Example 1: Basic — creating a multi-threshold Resource Monitor & warehouse timeout guardrail**

```sql reference="Snowflake Resource Monitor DDL"
USE ROLE ACCOUNTADMIN;

CREATE OR REPLACE RESOURCE MONITOR RM_BI_MONTHLY
  WITH CREDIT_QUOTA = 500
  FREQUENCY = MONTHLY
  START_TIMESTAMP = IMMEDIATELY
  NOTIFY_USERS = ('FINOPS_LEAD', 'DATA_ONCALL')
  TRIGGERS
    ON 75 PERCENT DO NOTIFY
    ON 95 PERCENT DO SUSPEND             -- lets active BI queries finish, blocks new ones
    ON 100 PERCENT DO SUSPEND_IMMEDIATE; -- hard ceiling: kills in-flight queries!

ALTER WAREHOUSE BI_DASHBOARD_WH SET
  RESOURCE_MONITOR = RM_BI_MONTHLY
  STATEMENT_TIMEOUT_IN_SECONDS = 900;    -- 15-minute max single-query cap
```

*Step-by-step trace:*
- At `375` credits (`75%`), Snowflake alerts `FINOPS_LEAD` and `DATA_ONCALL` while queries run uninterrupted.
- At `475` credits (`95%`), `BI_DASHBOARD_WH` finishes running queries and suspends, preventing new dashboard clicks from compounding spend.
- If an already-running query pushes usage to `500` credits (`100%`), `SUSPEND_IMMEDIATE` aborts it instantly—preventing uncapped overages. Meanwhile, `STATEMENT_TIMEOUT_IN_SECONDS = 900` stops any runaway query after 15 minutes instead of the dangerous 48-hour default.

**Example 2: Practical — Query Profile triage SQL across `QUERY_HISTORY`**

```sql runnable="snowflake" dataset="query_perf"
SELECT
  query_id,
  warehouse_name,
  warehouse_size,
  ROUND(execution_time_ms / 1000.0, 1) AS exec_sec,
  ROUND(queued_overload_ms / 1000.0, 1) AS queue_sec,
  ROUND(100.0 * partitions_scanned / NULLIF(partitions_total, 0), 1) AS pct_pruned_scan,
  ROUND(bytes_spilled_remote / 1e9, 1) AS remote_spill_gb,
  IFF(bytes_spilled_remote > 0, '1_REMOTE_SPILL_SCALE_UP',
    IFF(queued_overload_ms > execution_time_ms, '2_QUEUE_SCALE_OUT',
      IFF(partitions_scanned > 0.5 * partitions_total, '3_BAD_PRUNING', '4_HEALTHY')
    )
  ) AS diagnosis
FROM query_history
ORDER BY diagnosis, exec_sec DESC;
```

*Expected output:*

| query_id | warehouse_name | warehouse_size | exec_sec | queue_sec | pct_pruned_scan | remote_spill_gb | diagnosis |
|---|---|---|---|---|---|---|---|
| Q-01 | TRANSFORM_WH | MEDIUM | 185.0 | 0.0 | 98.0 | 180.0 | 1_REMOTE_SPILL_SCALE_UP |
| Q-02 | BI_WH | SMALL | 4.2 | 19.5 | 2.5 | 0.0 | 2_QUEUE_SCALE_OUT |
| Q-04 | TRANSFORM_WH | LARGE | 12.4 | 0.0 | 4.2 | 0.0 | 4_HEALTHY |
| Q-03 | BI_WH | SMALL | 0.1 | 0.0 | 0.0 | 0.0 | 4_HEALTHY |

*Step-by-step trace:*
1. `Q-01` enters the outer `IFF`: `bytes_spilled_remote` is `180,000,000,000` (`180.0` GB `> 0`), immediately classifying as `1_REMOTE_SPILL_SCALE_UP` (notice `pct_pruned_scan = 98.0%` also hints at fixing `WHERE` pruning or join fan-out first, then scaling `TRANSFORM_WH` up from `MEDIUM` to `LARGE`!).
2. `Q-02` has `0` remote spill, so it reaches the second `IFF`: `queued_overload_ms (19500) > execution_time_ms (4200)` -> `2_QUEUE_SCALE_OUT` (needs Multi-Cluster scale-out on `BI_WH`).
3. `Q-04` (`12.4s`, `4.2%` scan, `0` spill) and `Q-03` (`85 ms`, Result Cache hit) pass all failure checks -> `4_HEALTHY`.

**Example 3: Edge case — why `SUSPEND_IMMEDIATE` is dangerous on critical Prod ETL warehouses**

Suppose you attach `ON 100 PERCENT DO SUSPEND_IMMEDIATE` to `PROD_ETL_WH` which feeds executive revenue tables. If an unusual Black Friday traffic spike consumes `100%` of the monthly quota at `23:55` on the 28th, `SUSPEND_IMMEDIATE` **kills live `MERGE` pipelines mid-run**, leaving Gold dashboards broken until an admin raises the quota! For mission-critical production ETL warehouses, use **`NOTIFY`-only Resource Monitors** (sending PagerDuty/Slack alerts at `75%`, `90%`, `100%`) combined with `STATEMENT_TIMEOUT_IN_SECONDS`, while reserving `SUSPEND` + `SUSPEND_IMMEDIATE` hard cutoffs for **dev, ad-hoc, and Reader Account** warehouses.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Attaching `ON 100 PERCENT DO SUSPEND_IMMEDIATE` to mission-critical `PROD_ETL_WH`, or attaching `ON 100 PERCENT DO SUSPEND` alone to an ad-hoc warehouse expecting a hard spend cap.
  *Failure mechanic:* `SUSPEND_IMMEDIATE` on Prod ETL kills SLA pipelines mid-batch on high-volume days, whereas `SUSPEND` alone without `SUSPEND_IMMEDIATE` lets already-running runaway queries keep billing indefinitely past 100%.
- ✅ **Right:** Use **`NOTIFY`-only** monitors + `STATEMENT_TIMEOUT_IN_SECONDS` on critical Prod ETL; pair **`ON 95 PERCENT DO SUSPEND`** + **`ON 100 PERCENT DO SUSPEND_IMMEDIATE`** on dev, sandbox, ad-hoc, and Reader warehouses.

- ❌ **Wrong:** Seeing `Bytes spilled to remote storage > 0` in Query Profile and turning on Multi-Cluster Auto-Scaling (`MAX_CLUSTER_COUNT = 5`).
  *Failure mechanic:* Multi-Cluster scaling adds *parallel clusters* for concurrent queries—a single large query still runs on **one cluster**, so it still spills `180` GB to remote S3!
- ✅ **Right:** Fix **remote spill** by fixing join explosions / `WHERE` pruning first, then scaling **UP** (`MEDIUM` -> `LARGE`) for more RAM + local SSD per node; use Multi-Cluster scaling **OUT** strictly for `Queued (Overload)` concurrency waits.

- ❌ **Wrong:** Leaving `STATEMENT_TIMEOUT_IN_SECONDS` at the default `172,800` seconds (48 hours) and never setting `QUERY_TAG`.
  *Failure mechanic:* One accidental `CROSS JOIN` burns a `LARGE` warehouse for two full days (`~384` credits wasted), and FinOps cannot tell which dbt model or dashboard caused the spike.
- ✅ **Right:** Lower `STATEMENT_TIMEOUT_IN_SECONDS` (`300–1800s` for BI/dev, `3600–7200s` for ETL) and inject structured `QUERY_TAG` JSON/key-value strings in every orchestrator and BI connection.

## When to Use & Comparisons

| FinOps / Diagnostic Control | Scope | What It Catches or Prevents |
|---|---|---|
| **Query Profile + `QUERY_HISTORY`** | Individual query DAG & historical telemetry | Remote spill, bad partition pruning, join fan-out, queue waits |
| **Resource Monitor** | Virtual Warehouses / Account (`WH` credits only) | Monthly/daily warehouse quota alerts (`NOTIFY`) & cutoffs (`SUSPEND` / `SUSPEND_IMMEDIATE`) |
| **Snowflake Budgets** | Account, DBs, Tags (WH **+ Serverless**) | Combined FinOps tracking including Snowpipe, Clustering, SOS, Dynamic Tables |
| **`STATEMENT_TIMEOUT_IN_SECONDS`** | Account / Warehouse / User / Session | Single runaway query burning credits for 48 hours |

**Rule of thumb:** Fix **Query Profile** order of operations—(1) Pruning -> (2) Join explosion -> (3) Remote spill (scale UP) -> (4) Queueing (scale OUT)—before touching warehouse hardware, and enforce **Resource Monitors + `STATEMENT_TIMEOUT_IN_SECONDS` + `QUERY_TAG`** on every warehouse day one.

## Key Takeaways

- Always read **Query Profile** before resizing: diagnose **Partitions Scanned/Total**, **Join Row Explosion**, **Local/Remote Spill**, and **Queued Overload** separately.
- **Scale UP** (`M -> L`) fixes memory/remote spill; **Scale OUT** (Multi-Cluster) fixes `Queued (Overload)` concurrency waits; **SQL rewrites** fix join explosions and non-sargable pruning.
- Pair `ON 95 PERCENT DO SUSPEND` with `ON 100 PERCENT DO SUSPEND_IMMEDIATE` on dev/ad-hoc/Reader warehouses, and use `NOTIFY`-only monitors on critical Prod ETL.
- Remember Resource Monitors cover **Virtual Warehouses only**—use **Snowflake Budgets** to monitor Serverless compute (Snowpipe, Clustering, SOS, Serverless Tasks).
- Override the dangerous 48-hour `STATEMENT_TIMEOUT_IN_SECONDS` default and enforce **`QUERY_TAG`** for exact FinOps chargeback.
