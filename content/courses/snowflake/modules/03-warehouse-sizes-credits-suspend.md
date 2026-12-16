---
id: sf-03-warehouse-sizes-credits-suspend
moduleId: sf-mod-2
order: 1
title: Warehouse Sizes (XS–6XL), Credits, Auto-Suspend & Auto-Resume
estimatedMinutes: 15
tags: [Virtual Warehouses, Credits, Auto-Suspend, Sizing, Spillover]
linkedChallengeIds: [sf-ch-8]
---

## Elastic Virtual Warehouses and Linear Scaling Economics

A **Virtual Warehouse** is Snowflake's elastic compute cluster—a group of cloud virtual machines provisioned with CPU cores, memory (RAM), and fast local NVMe SSD storage. Unlike traditional databases where you buy fixed hardware capacity upfront and pray it survives peak load, Snowflake lets you spin up, resize, suspend, and resume Virtual Warehouses in roughly one second via SQL.

Every step up the warehouse T-shirt ladder (`XSMALL` -> `SMALL` -> `MEDIUM` -> `LARGE`) **doubles** the node count, total CPU, RAM, local SSD cache, and hourly credit burn rate. That linear doubling creates a counterintuitive economic superpower: if moving a heavy join from a `MEDIUM` (4 credits/hr) to a `LARGE` (8 credits/hr) cuts runtime from 20 minutes to 10 minutes, you pay the **exact same credits** while cutting wall-clock latency in half—and if the extra RAM eliminates disk spill, the `LARGE` warehouse actually costs **less** than the `MEDIUM`.

Getting warehouse sizing, `AUTO_SUSPEND`, `AUTO_RESUME`, and safety timeouts right is the single highest-leverage FinOps and performance skill in Snowflake operations.

## T-Shirt Sizing Math (`XSMALL` to `6XLARGE`) & Snowpark-Optimized Warehouses

Snowflake bills compute in **credits** based on the warehouse size and active seconds. Standard Virtual Warehouses double predictably at every tier:

| Warehouse Size | Compute Nodes | Credits / Hour | Credits / Minute | Credits / Second | Best Workload Fit |
|---|---|---|---|---|---|
| `XSMALL` (`XS`) | 1 | 1 | 0.0167 | 0.00028 | Light BI, metadata ops, dev exploration, small loads |
| `SMALL` (`S`) | 2 | 2 | 0.0333 | 0.00056 | Standard BI dashboards, moderate SQL transformations |
| `MEDIUM` (`M`) | 4 | 4 | 0.0667 | 0.00111 | Multi-table dbt transformations, medium joins |
| `LARGE` (`L`) | 8 | 8 | 0.1333 | 0.00222 | Multi-million-row joins, window functions, large merges |
| `XLARGE` (`XL`) | 16 | 16 | 0.2667 | 0.00444 | Terabyte-scale aggregations; eliminates remote disk spill |
| `2XLARGE` (`2XL`) | 32 | 32 | 0.5333 | 0.00889 | Massive historical backfills, heavy shuffles |
| `3XLARGE`–`6XLARGE` | 64–512 | 64–512 | 1.067–8.533 | 0.0178–0.1422 | Petabyte re-clustering, huge initial migrations (cloud-region dependent) |

For memory-intensive Python ML training or giant feature joins that still spill on standard nodes, Snowflake also offers **Snowpark-Optimized Warehouses** (`WAREHOUSE_TYPE = 'SNOWPARK-OPTIMIZED'`, starting at `MEDIUM` and up), which provision **16x more memory per node** than standard warehouses (billed at roughly 1.5x the credits of the matching standard size, depending on size/cloud). Notice also that resizing a *running* warehouse (`ALTER WAREHOUSE ... SET WAREHOUSE_SIZE = 'LARGE'`) takes effect immediately for *newly queued* queries without aborting queries already mid-flight; existing queries finish on the original nodes while new nodes warm up.

## The 60-Second Minimum Billing Rule & Lifecycle Parameters

Snowflake bills Virtual Warehouses per second, **with one critical catch**:

```diagram title="Warehouse Lifecycle & 60-Second Minimum Billing"
[SUSPENDED] ──(SQL arrives + AUTO_RESUME=TRUE)──▶ [STARTED / RESUMED]
                                                       │
     ┌─────────────────────────────────────────────────┘
     ▼
[0s .. 60s]: MINIMUM 60-sec credit charge applies even for a 2s query!
[60s +]:     True per-second billing until AUTO_SUSPEND timer expires
     │
     ▼ (idle for AUTO_SUSPEND seconds)
[SUSPENDED]: Billing STOPS immediately; Local NVMe SSD cache is WIPED!
```

Every time a warehouse transitions from `SUSPENDED` to `STARTED` (or adds a new cluster or scales up), Snowflake bills a **60-second minimum** for those newly provisioned nodes. Suppose an `XSMALL` warehouse has `AUTO_SUSPEND = 5`, and a dashboard script sends one 2-second query every 45 seconds. Each query triggers a fresh resume, billing 60 seconds per wake-up even though the warehouse only worked 2 seconds—causing you to pay for 60 seconds every 45 seconds of wall time!

Four core DDL parameters govern this lifecycle:
- **`AUTO_SUSPEND` (seconds):** Idle seconds before Snowflake suspends the warehouse. Use **`60–120`** seconds for batch ETL/dbt warehouses (so tightly chained tasks stay warm, then stop promptly after the DAG ends) and **`180–300`** seconds for interactive BI warehouses (so analyst drill-downs keep hitting the local SSD cache). Note: `0` or `NULL` disables auto-suspend completely—a classic budget disaster!
- **`AUTO_RESUME = TRUE`:** Automatically wakes a suspended warehouse when any query targets it. Always enable this in production so jobs don't fail with `No active warehouse`.
- **`INITIALLY_SUSPENDED = TRUE`:** Prevents the warehouse from burning a 60-second minimum charge at `CREATE WAREHOUSE` time before any SQL actually runs.
- **`STATEMENT_TIMEOUT_IN_SECONDS`:** Kills runaway queries (default 172,800s = 48 hours!). Lower this to `1800`–`3600` seconds on ad-hoc and BI warehouses so accidental Cartesian joins cannot burn an `XLARGE` warehouse all weekend.

## Memory Exhaustion & Disk Spillover Mechanics

Inside each warehouse node, Snowflake tries to hold hash tables for joins, `GROUP BY` buckets, and `ORDER BY` sort buffers in **RAM**. When a query's working set exceeds available cluster RAM, Snowflake avoids crashing with Out-Of-Memory by **spilling** intermediate partitions in two stages:
1. **Local Disk Spill (`bytes_spilled_to_local_storage`):** Written to the node's local NVMe SSDs. Performance degrades modestly (roughly 2x–4x slower than pure RAM).
2. **Remote Disk Spill (`bytes_spilled_to_remote_storage`):** When local NVMe SSDs also fill up, Snowflake spills over HTTPS to cloud object storage (S3/GCS/Azure Blob). Performance collapses **5x–20x**, and you pay full compute credits while threads wait on remote object-store I/O.

Whenever you observe `bytes_spilled_to_remote_storage > 0`, **scaling UP** the warehouse (`MEDIUM` -> `LARGE` -> `XLARGE`) doubles memory per step and frequently cuts total query cost because runtime drops faster than the hourly rate rises.

## Worked Examples

Look at `query_history` from `query_perf` modeling warehouse execution telemetry:

| query_id | warehouse_name | warehouse_size | execution_time_ms | bytes_spilled_local | bytes_spilled_remote |
|---|---|---|---|---|---|
| Q-01 | TRANSFORM_WH | MEDIUM | 185000 | 45000000000 | 180000000000 |
| Q-02 | BI_WH | SMALL | 4200 | 0 | 0 |
| Q-03 | BI_WH | SMALL | 85 | 0 | 0 |
| Q-04 | TRANSFORM_WH | LARGE | 12400 | 0 | 0 |

**Example 1: Basic — creating a production batch Warehouse with safe defaults**

```sql reference="Snowflake DDL"
CREATE OR REPLACE WAREHOUSE TRANSFORM_WH
  WAREHOUSE_SIZE = 'LARGE'
  AUTO_SUSPEND = 120
  AUTO_RESUME = TRUE
  INITIALLY_SUSPENDED = TRUE
  STATEMENT_TIMEOUT_IN_SECONDS = 3600
  STATEMENT_QUEUED_TIMEOUT_IN_SECONDS = 600;
```

**Step-by-step trace:**
1. `WAREHOUSE_SIZE = 'LARGE'` provisions 8 nodes (8 credits/hr) with ample RAM for multi-million-row joins.
2. `INITIALLY_SUSPENDED = TRUE` creates the warehouse metadata without billing an idle 60-second startup minute.
3. `AUTO_RESUME = TRUE` + `AUTO_SUSPEND = 120` wakes the warehouse seamlessly when an orchestrator triggers dbt, keeps the local NVMe SSD cache warm across 1–2 minute gaps between models, and shuts off billing two minutes after the final model completes.
4. `STATEMENT_TIMEOUT_IN_SECONDS = 3600` (1 hour) and `STATEMENT_QUEUED_TIMEOUT_IN_SECONDS = 600` (10 minutes) cap blast radius if a bad query hangs or a queue backs up.

**Example 2: Practical — spotting remote spill and proving scale-up saves credits**

```sql runnable="snowflake" dataset="query_perf"
SELECT
  query_id,
  warehouse_name,
  warehouse_size,
  ROUND(execution_time_ms / 1000.0, 1) AS exec_sec,
  ROUND(bytes_spilled_local / 1e9, 1) AS spill_local_gb,
  ROUND(bytes_spilled_remote / 1e9, 1) AS spill_remote_gb,
  IFF(bytes_spilled_remote > 0, 'SCALE_UP_CANDIDATE', 'HEALTHY') AS sizing_advice
FROM query_history
ORDER BY bytes_spilled_remote DESC, exec_sec DESC;
```

**Expected output:**

| query_id | warehouse_name | warehouse_size | exec_sec | spill_local_gb | spill_remote_gb | sizing_advice |
|---|---|---|---|---|---|---|
| Q-01 | TRANSFORM_WH | MEDIUM | 185.0 | 45.0 | 180.0 | SCALE_UP_CANDIDATE |
| Q-04 | TRANSFORM_WH | LARGE | 12.4 | 0.0 | 0.0 | HEALTHY |
| Q-02 | BI_WH | SMALL | 4.2 | 0.0 | 0.0 | HEALTHY |
| Q-03 | BI_WH | SMALL | 0.1 | 0.0 | 0.0 | HEALTHY |

**Step-by-step trace:**
1. Each row converts `execution_time_ms` to seconds (`185000 / 1000.0 = 185.0`) and spill bytes to gigabytes (`180000000000 / 1e9 = 180.0`).
2. `Q-01` on `MEDIUM` (4 credits/hr) spilled `45.0` GB to local SSD and `180.0` GB to remote object storage, taking `185.0` seconds and burning `(4 / 3600) * 185 = 0.206` credits.
3. Moving that exact workload to `LARGE` (8 credits/hr, `Q-04`) doubled RAM across 8 nodes, eliminated all local and remote spill (`0.0` GB), and finished in `12.4` seconds—burning only `(8 / 3600) * 12.4 = 0.028` credits (a **7.4x cost reduction** and **14.9x speedup**!).

**Example 3: Edge case — detecting hourly credit spikes over a 3-hour rolling baseline**

*(Uses preloaded table `warehouse_metering` — click **View Setup** to inspect the full input data.)*

```sql runnable="snowflake" dataset="wh_metering"
WITH hourly AS (
  SELECT
    warehouse_name,
    start_time,
    credits_compute + credits_cloud_services AS total_credits,
    AVG(credits_compute + credits_cloud_services) OVER (
      PARTITION BY warehouse_name
      ORDER BY start_time
      ROWS BETWEEN 3 PRECEDING AND 1 PRECEDING
    ) AS prev_3h_avg
  FROM warehouse_metering
)
SELECT
  warehouse_name,
  CAST(start_time AS VARCHAR) AS hour_ts,
  ROUND(total_credits, 2) AS total_credits,
  ROUND(prev_3h_avg, 2) AS prev_3h_avg
FROM hourly
WHERE prev_3h_avg IS NOT NULL
  AND total_credits > 2.0 * prev_3h_avg;
```

**Expected output:**

| warehouse_name | hour_ts | total_credits | prev_3h_avg |
|---|---|---|---|
| TRANSFORM_WH | 2026-03-01 03:00:00 | 23.4 | 8.35 |

**Step-by-step trace:**
1. The CTE `hourly` computes `total_credits` per hour and evaluates `AVG(...) OVER (PARTITION BY warehouse_name ORDER BY start_time ROWS BETWEEN 3 PRECEDING AND 1 PRECEDING)`, excluding the current hour from its own baseline.
2. For row 1 (`00:00:00`) of each warehouse, there are zero preceding rows, so `prev_3h_avg` is `NULL` (filtered out by `WHERE prev_3h_avg IS NOT NULL`).
3. At `03:00:00` on `TRANSFORM_WH`, the prior three hours averaged `(8.40 + 8.55 + 8.10) / 3 = 8.35` credits. The `03:00:00` bar jumped to `22.50 + 0.90 = 23.40`, exceeding `2.0 * 8.35 = 16.70`, flagging an anomalous backfill or runaway query. `BI_ADHOC_WH` peaked at `2.65` vs. `prev_3h_avg = 2.12`, staying under `2x`.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Setting `AUTO_SUSPEND = 1` or `10` seconds on an active BI warehouse to "save money"—every 30–60 second analyst click triggers a fresh 60-second minimum billing charge and wipes the warm local SSD cache repeatedly.
- ✅ **Right:** Match `AUTO_SUSPEND` to query cadence: **`60–120` seconds** for scheduled batch/ETL warehouses, and **`180–300` seconds** for interactive BI warehouses where SSD cache reuse speeds up drill-downs.
- ❌ **Wrong:** Keeping a warehouse permanently on `XSMALL` while nightly merges spill hundreds of gigabytes to remote object storage—saving hourly rate while multiplying execution time by 15x.
- ✅ **Right:** Check `bytes_spilled_to_remote_storage` in `QUERY_HISTORY`; scale **UP** (`MEDIUM` -> `LARGE`/`XLARGE`) until remote spill reaches zero, then let `AUTO_SUSPEND` stop billing immediately afterward.
- ❌ **Wrong:** Leaving `STATEMENT_TIMEOUT_IN_SECONDS` at the 48-hour account default on ad-hoc analyst warehouses.
- ✅ **Right:** Set explicit warehouse-level timeouts (`1800`–`3600` seconds for BI/ad-hoc; `7200`–`14400` seconds for heavy ETL) so rogue cross-joins abort automatically before burning thousands of credits.

## When to Use & Comparisons

| Compute Option | Memory & CPU Profile | Effect on Single Slow Query | Effect on Queued Concurrent Users |
|---|---|---|---|
| **Scale UP (`M -> L -> XL`)** | Doubles CPU, RAM, and local SSD per tier | Cuts runtime & eliminates local/remote spill | Minimal help once queues form from high query counts |
| **Scale OUT (Multi-Cluster)** | Adds identical parallel clusters | Zero speedup (1 query executes on 1 cluster) | Eliminates queueing when dozens of users query at once |
| **Snowpark-Optimized WH** | 16x RAM-to-CPU ratio per node | Prevents spill in Python ML / massive in-memory UDFs | Not needed for standard SQL BI |

**Sizing Rules of Thumb:**
- Start new workloads on `XSMALL` or `SMALL` and scale up **only** when Query Profile shows remote disk spill (`bytes_spilled_to_remote_storage > 0`) or CPU saturation on large scans.
- Note that Snowflake rounds `AUTO_SUSPEND` checks internally (~30–60 second background polling cadence), so `AUTO_SUSPEND = 60` is the practical minimum floor; setting `AUTO_SUSPEND = 5` never suspends precisely at 5 seconds anyway.
- Always pair production warehouses with `INITIALLY_SUSPENDED = TRUE` and `AUTO_RESUME = TRUE`.

## Key Takeaways

- Doubling warehouse size (`XS -> S -> M -> L`) doubles credits/hour *and* doubles RAM, CPU, and SSD—often **reducing total query credits** when it eliminates remote disk spill.
- Every warehouse start or resume bills a **60-second minimum**, followed by true per-second billing; suspending stops billing and **wipes the local NVMe SSD cache**.
- Tune `AUTO_SUSPEND` to `60–120s` for batch ETL and `180–300s` for interactive BI; never leave it at `0` (`NULL`) or below `60s` on interactive tools.
- Remote disk spill (`bytes_spilled_remote > 0`) degrades performance 5x–20x and is fixed by **scaling UP**, not scaling out.
- Always configure `STATEMENT_TIMEOUT_IN_SECONDS` on warehouses to cap the cost of accidental runaway queries.
