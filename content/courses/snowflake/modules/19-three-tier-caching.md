---
id: sf-19-three-tier-caching
moduleId: sf-mod-8
order: 2
title: Result Cache, Local SSD Warehouse Cache & Metadata Cache
estimatedMinutes: 14
tags: [Caching, Result Cache, SSD Cache, Metadata Cache, Benchmarking]
---

## Snowflake's Three-Tier Caching Architecture

Every Snowflake engineer hits this puzzling scenario sooner or later: a heavy 10-billion-row aggregation takes `38` seconds on its first run, finishes in `85` milliseconds when you rerun it two minutes later, and then—after you proudly resize the warehouse from `SMALL` to `LARGE` to test scaling—suddenly takes `45` seconds and looks *slower*!

That confusion happens because Snowflake accelerates reads using **three completely separate cache tiers** spread across the **Cloud Services layer** and **Virtual Warehouse compute nodes**. Two of those tiers cost **zero Virtual Warehouse credits** (they don't even wake a suspended warehouse!), while the third tier lives on ephemeral NVMe SSD drives attached to your warehouse instances—which means suspending or resizing a warehouse wipes it clean.

Mastering exactly how each cache works—its lifetime, sharing scope across users, invalidation triggers, and benchmark controls—eliminates phantom test results and lets you tune `AUTO_SUSPEND` and BI queries for maximum speed at minimal credit cost.

```diagram title="Snowflake Three-Tier Caching Hierarchy"
[SQL Submitted to Cloud Services]
   ├── 1. Metadata Cache (Cloud Svcs) ─▶ COUNT(*), MIN/MAX (0 WH!)
   ├── 2. Result Cache (24h, Cloud Svcs) ─▶ Exact SQL match (0 WH!)
   └── 3. Local SSD Cache (WH NVMe SSD) ─▶ Warm column chunks (WH)
          └── Cache Miss ─▶ Remote Object Store (S3 / GCS / Azure Blob)
```

## Tier 1: Metadata Cache (Cloud Services, Zero Compute)

Because Cloud Services maintains header statistics (`ROW_COUNT`, `MIN`, `MAX`, `NULL_COUNT`, `NDV`) for every micro-partition across every table, Snowflake can answer pure metadata queries directly from Cloud Services memory without ever touching S3/Blob or waking a suspended Virtual Warehouse:
- **What hits Metadata Cache:** `SELECT COUNT(*) FROM orders;` (with no `WHERE` clause), `SELECT MIN(event_date), MAX(event_date) FROM events;`, `SHOW TABLES`, `DESCRIBE TABLE`, and `SYSTEM$CLUSTERING_INFORMATION`.
- **Cost & Freshness:** **Always 100% up to date** (updated atomically on every committed DML transaction) and consumes **0 Virtual Warehouse credits** (billed only if total daily Cloud Services usage exceeds 10% of daily compute credits).
- **What misses Metadata Cache:** Adding *any* `WHERE` clause (even `WHERE status = 'PAID'`), computing `COUNT(DISTINCT user_id)` or `SUM(revenue)`, or querying a table with an active Row Access Policy forces a Virtual Warehouse scan.

## Tier 2: Query Result Cache (24 Hours, Cloud Services, Zero Compute)

Every time a query completes, Cloud Services persists its final result set for **24 hours** (and resets the 24-hour clock up to a maximum of **31 days** if the same query hits again). When a user—*even a different user!*—submits an identical query, Cloud Services streams the cached result straight back in milliseconds without waking a Virtual Warehouse.

**Strict Conditions for a Result Cache Hit (All Must Hold):**
1. **Exact SQL Text Match:** The query string (including whitespace, comments, column order, and `LIMIT`) must match byte-for-byte.
2. **Underlying Data Unchanged:** Not a single micro-partition in any referenced base table has been added, modified, or deleted since the cached run. (Even an `INSERT` of 1 row invalidates cached results referencing that table!)
3. **Deterministic Functions Only:** Queries containing `CURRENT_TIMESTAMP()`, `LOCALTIMESTAMP()`, `RANDOM()`, `UUID_STRING()`, or external functions are **never** served from the Result Cache (`CURRENT_DATE()` *can* hit within the same UTC day depending on context, though passing explicit literal dates from your BI tool is far safer).
4. **Identical Role / Governance Context:** The caller must hold privileges matching the cached evaluation, and queries touching tables with **Masking Policies** or **Row Access Policies** may bypass cross-user result sharing if session roles/expressions differ.
5. **Enabled in Session:** `ALTER SESSION SET USE_CACHED_RESULT = TRUE` (the default).

## Tier 3: Local SSD (Warehouse Data) Cache (Ephemeral NVMe)

When a query misses both Metadata and Result Caches, the Virtual Warehouse nodes fetch required compressed column chunks from remote object storage (`S3`/`GCS`/`Azure`) and simultaneously cache those decompressed/columnar blocks on the compute nodes' **local NVMe SSDs**:
- **How it helps:** If Analyst A runs `WHERE event_date = '2026-03-02' GROUP BY region` and Analyst B immediately runs a *different* SQL query (`WHERE event_date = '2026-03-02' AND user_id = 'U-10'`) on the **same active warehouse**, Analyst B misses the Result Cache (different SQL), **but hits the Local SSD Cache**—skipping remote S3 network latency!
- **Why resizing or aggressive `AUTO_SUSPEND` wipes it:** Local SSDs are physically attached to the running EC2/VM compute nodes. When a warehouse **suspends** (`AUTO_SUSPEND`) or **resizes** (`SMALL` -> `LARGE`), Snowflake releases the old VMs and provisions fresh VMs with **empty local SSDs**.

| Cache Layer | Where It Lives | Retention / Lifetime | Compute Cost on Hit | What Invalidates It |
|---|---|---|---|---|
| **1. Metadata Cache** | Cloud Services | Always live | **0 WH credits** (even if WH suspended) | Atomic update on table DML |
| **2. Query Result Cache** | Cloud Services | **24 hours** (up to 31d on re-hit) | **0 WH credits** (WH stays suspended) | Any base-table DML, SQL text diff, volatile funcs (`RANDOM()`, `CURRENT_TIMESTAMP()`), `USE_CACHED_RESULT = FALSE` |
| **3. Local SSD Cache** | Virtual Warehouse NVMe | Until **WH suspends/resizes** or LRU eviction | Standard WH runtime credits (faster I/O) | `ALTER WAREHOUSE ... SUSPEND` or warehouse resize (`SMALL -> LARGE`) |

## Worked Examples

Look at `query_history` in the `query_perf` dataset:

| query_id | warehouse_name | warehouse_size | execution_time_ms | bytes_scanned | partitions_scanned | used_result_cache |
|---|---|---|---|---|---|---|
| Q-01 | TRANSFORM_WH | MEDIUM | 185000 | 420,000,000,000 | 980 | FALSE |
| Q-02 | BI_WH | SMALL | 4200 | 8,000,000,000 | 25 | FALSE |
| Q-03 | BI_WH | SMALL | 85 | 0 | 0 | TRUE |
| Q-04 | TRANSFORM_WH | LARGE | 12400 | 18,000,000,000 | 42 | FALSE |

**Example 1: Basic — metadata-only queries that cost zero Virtual Warehouse credits**

```sql reference="Snowflake Metadata-Only Queries"
-- Runs purely against micro-partition headers in Cloud Services (Warehouse stays suspended!):
SELECT
  COUNT(*) AS total_rows,
  MIN(event_date) AS first_day,
  MAX(event_date) AS last_day
FROM ANALYTICS_DB.SILVER.EVENTS_SAMPLE;
```

*Step-by-step trace:*
- Cloud Services inspects the micro-partition directory of `EVENTS_SAMPLE`, sums `ROW_COUNT` across headers, takes the global minimum of `min(event_date)`, and takes the global maximum of `max(event_date)`.
- Because no `WHERE` clause or non-header expression appears, Snowflake returns the result directly in ~50–150 ms without resuming your Virtual Warehouse (`0` compute credits).

**Example 2: Practical — identifying Result Cache hits vs. warehouse scans in `QUERY_HISTORY`**

```sql runnable="snowflake" dataset="query_perf"
SELECT
  query_id,
  warehouse_name,
  execution_time_ms,
  bytes_scanned,
  partitions_scanned,
  used_result_cache,
  IFF(used_result_cache, 'CLOUD_SERVICES_RESULT_CACHE (0 WH)', 'WAREHOUSE_SCAN') AS cache_tier
FROM query_history
ORDER BY execution_time_ms ASC;
```

*Expected output:*

| query_id | warehouse_name | execution_time_ms | bytes_scanned | partitions_scanned | used_result_cache | cache_tier |
|---|---|---|---|---|---|---|
| Q-03 | BI_WH | 85 | 0 | 0 | TRUE | CLOUD_SERVICES_RESULT_CACHE (0 WH) |
| Q-02 | BI_WH | 4200 | 8000000000 | 25 | FALSE | WAREHOUSE_SCAN |
| Q-04 | TRANSFORM_WH | 12400 | 18000000000 | 42 | FALSE | WAREHOUSE_SCAN |
| Q-01 | TRANSFORM_WH | 185000 | 420000000000 | 980 | FALSE | WAREHOUSE_SCAN |

*Step-by-step trace:*
1. `ORDER BY execution_time_ms ASC` places the fastest query (`Q-03`, `85 ms`) first.
2. Notice `Q-03`'s signature telemetry: `used_result_cache = TRUE`, `bytes_scanned = 0`, and `partitions_scanned = 0`—confirming `BI_WH` did zero storage or compute work because Cloud Services returned an identical cached result from within the past 24 hours.
3. By contrast, `Q-02`, `Q-04`, and `Q-01` all show `used_result_cache = FALSE` and non-zero `bytes_scanned` (`8` GB, `18` GB, `420` GB), flagging true `WAREHOUSE_SCAN` executions.

**Example 3: Edge case — running an honest apples-to-apples warehouse benchmark**

```sql reference="Snowflake Benchmarking Protocol"
-- Step 1: Disable Result Cache so Cloud Services never short-circuits the test
ALTER SESSION SET USE_CACHED_RESULT = FALSE;

-- Step 2: Standardize SSD state! Option A: Cold-cache test (suspend before EVERY size)
ALTER WAREHOUSE BENCHMARK_WH SET WAREHOUSE_SIZE = 'MEDIUM';
ALTER WAREHOUSE BENCHMARK_WH SUSPEND; -- wipes SSD cache cleanly
-- Run Query 1 (Cold SSD timing)

-- Step 3: Option B: Warm-cache test (run Query 1 once to warm SSD, discard timing, measure Run 2)
```

*Step-by-step trace:*
- Disabling `USE_CACHED_RESULT = FALSE` forces Snowflake to bypass Tier 2 (Result Cache) on every run.
- Suspending `BENCHMARK_WH` before testing `MEDIUM` vs. `LARGE` guarantees **both** sizes start with an empty Tier 3 (Local SSD Cache), eliminating the classic trap where `SMALL` looks artificially faster than `LARGE` simply because `SMALL`'s SSDs were already warm!

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Benchmarking `SMALL` vs. `LARGE` warehouses by running the same SQL query twice in the UI without disabling `USE_CACHED_RESULT` or resetting SSD cache state.
  *Failure mechanic:* Run 1 (`SMALL`) fills the Result Cache (or warms SSDs); Run 2 (`LARGE`) either hits the Result Cache in `80 ms` (giving fake `LARGE` performance) or starts on cold SSDs while `SMALL` ran warm—leading teams to pick the wrong warehouse size.
- ✅ **Right:** Always execute **`ALTER SESSION SET USE_CACHED_RESULT = FALSE;`** before benchmarking, and explicitly control cold vs. warm Local SSD cache state (`SUSPEND` between cold runs, or discard a warmup pass for warm runs).

- ❌ **Wrong:** Setting `AUTO_SUSPEND = 5` (or `10` seconds) on an interactive `BI_WH` used by Looker, Tableau, or analysts.
  *Failure mechanic:* Every 15-second pause between clicks suspends the warehouse, **wiping the Local SSD Cache** AND triggering a fresh **60-second minimum credit charge** upon resume—making BI queries both slower (constant cold S3 reads) and *more* expensive!
- ✅ **Right:** Use `AUTO_SUSPEND = 60` seconds for isolated ETL/batch warehouses, and **`AUTO_SUSPEND = 180–300` seconds** on interactive BI warehouses so analysts continuously hit warm Local SSD column blocks without paying repeated 60s cold-start penalties.

- ❌ **Wrong:** Embedding `WHERE created_at >= DATEADD('day', -7, CURRENT_TIMESTAMP())` inside a high-traffic BI dashboard query.
  *Failure mechanic:* `CURRENT_TIMESTAMP()` is non-deterministic down to the millisecond, **disqualifying the query from the 24-hour Result Cache** completely—forcing every single dashboard viewer to wake the warehouse and rescan storage!
- ✅ **Right:** Pre-compute fixed literal timestamps in the BI layer (or truncate to hour/day buckets passed as literal constants, e.g., `'2026-03-01 00:00:00'`) so repeated dashboard loads hit the **0-credit Result Cache**.

## When to Use & Comparisons

| Query Pattern | Metadata Cache | Result Cache (24h) | Local SSD Cache |
|---|---|---|---|
| `SELECT COUNT(*), MAX(ts) FROM big_tbl` (no `WHERE`) | **Hit (0 WH credits)** | N/A | N/A |
| Exact repeat BI dashboard SQL (table unchanged, deterministic) | Miss | **Hit (0 WH credits)** | N/A |
| New filter on recently queried hot columns (`WHERE region = 'EU'`) | Miss | Miss | **Hit (fast NVMe I/O)** |
| Ad-hoc query right after `ALTER WAREHOUSE ... RESIZE` | Miss | Miss | **Miss (cold S3 fetch)** |

**Rule of thumb:** Maximize **Result Cache** hits on BI dashboards by avoiding `CURRENT_TIMESTAMP()`/`RANDOM()` and batching upstream table updates (so tables aren't invalidated every 10 seconds); maximize **Local SSD Cache** hits on analytical warehouses by keeping `AUTO_SUSPEND` at `180–300` seconds and routing similar domain workloads to dedicated warehouses.

## Key Takeaways

- Snowflake uses **three distinct cache tiers**: **Metadata Cache** (always live, 0 WH credits), **24-hour Result Cache** (exact SQL match, 0 WH credits), and **Local SSD Cache** (warm NVMe column blocks on active compute nodes).
- **Suspending or resizing** a Virtual Warehouse immediately **wipes its Local SSD Cache**.
- Non-deterministic functions like **`CURRENT_TIMESTAMP()`** and **`RANDOM()`** disqualify queries from the 24-hour Result Cache—pass explicit date literals from BI tools instead.
- Always run **`ALTER SESSION SET USE_CACHED_RESULT = FALSE;`** and standardize warm/cold SSD state before comparing warehouse sizes or query rewrites.
- Balance `AUTO_SUSPEND`: use `60s` for batch ETL warehouses, and `180–300s` for interactive BI warehouses to preserve Local SSD cache warmth.
