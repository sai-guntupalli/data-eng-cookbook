---
id: sf-01-architecture-three-layers
moduleId: sf-mod-1
order: 1
title: Decoupled Storage, Virtual Warehouses & Cloud Services Layer
estimatedMinutes: 14
tags: [Architecture, Cloud Services, Virtual Warehouse, Storage]
---

## Decoupling Storage, Compute, and Cloud Services in Snowflake

In traditional on-premises or first-generation cloud databases, each server owns local disk wired directly to its CPU and RAM. That coupling creates an expensive operational trap.

When Monday morning executive dashboards spike CPU demand, you cannot add compute without resizing the cluster and reshuffling terabytes of data across nodes. Worse, an overnight ETL transformation saturating disk I/O stalls every analyst report behind lock contention and resource exhaustion.

Snowflake eliminates this bottleneck with a **three-layer shared-data architecture** built for cloud infrastructure. It strictly separates **durable cloud object storage**, **ephemeral Virtual Warehouses** (stateless compute clusters), and a central **Cloud Services layer** (the multi-AZ control plane for plans, metadata, and ACID transactions).

End-to-end, ten independent teams—ingestion, transformation, BI, and data science—query the exact same petabyte-scale table simultaneously on isolated compute clusters. They incur zero data copying, zero read/write locks, per-second compute billing, and terabyte-month pass-through storage billing.

## The Three Architectural Layers and Data Flow

When you submit a SQL query to Snowflake, it travels top-to-bottom through three isolated layers. The query never touches raw storage directly until the Cloud Services brain has authenticated your role, verified object privileges, and pruned the search space down to the exact micro-partitions needed.

```diagram title="Snowflake Three-Layer Shared-Data Architecture"
+--------------------------------------------------------------------+
| 3. Cloud Services Layer (Stateless Multi-AZ Control Plane)         |
|    Auth / RBAC | SQL Optimizer | Metadata Store | 24h Result Cache |
+--------------------------------------------------------------------+
         ^                              | Pruned partition handles
         | SQL, Auth, Tx Coordination   v
+--------------------------------------------------------------------+
| 2. Virtual Warehouses (Stateless Compute Clusters)                 |
|    [INGEST_WH: S]     [TRANSFORM_WH: XL]     [BI_WH: M x 1..4]     |
|    RAM + Ephemeral Local NVMe SSD Cache (wiped on suspend)         |
+-----------------------------------+--------------------------------+
                                    | HTTPS GET / PUT
+-----------------------------------v--------------------------------+
| 1. Database Storage Layer (Cloud Object Store: S3 / GCS / Azure)   |
|    Immutable, encrypted, compressed columnar micro-partitions      |
|    (~16 MB compressed, 50-500 MB uncompressed per partition)       |
+--------------------------------------------------------------------+
```

| Layer | Physical Location | Primary Responsibilities | Billing Model |
|---|---|---|---|
| **Database Storage** | Cloud object store (AWS S3, Azure Blob, GCS) | Stores immutable, AES-256 encrypted, columnar **micro-partitions** plus historical versions | Pass-through cloud storage ($/TB-month across Active + Time Travel + Fail-safe) |
| **Virtual Warehouses** | Ephemeral cloud VMs with CPU, RAM, and local NVMe SSD | Executes table scans, hash joins, aggregations, sorts, and disk spillover | Per-second compute credits (60-second minimum on every start or resume) |
| **Cloud Services** | Multi-AZ stateless services managed by Snowflake | TLS/SSO auth, RBAC checks, SQL parsing, cost/metadata optimization, ACID commits, Result Cache | **Free up to 10% of daily Virtual Warehouse compute credits**; excess billed |

## Storage & Virtual Warehouse Execution Mechanics

### Database Storage Layer

At the bottom layer, Snowflake never updates mutable row-oriented pages in place. Every `INSERT`, `UPDATE`, `DELETE`, or `MERGE` writes **new immutable micro-partitions** (50–500 MB uncompressed, ~16 MB compressed columnar) to cloud object storage and marks old partitions historical.

Because storage files are immutable and tracked by versioned metadata pointers, readers and writers never block one another. An analyst querying `FACT_ORDERS` at 09:00:00 sees a consistent snapshot even while an ingestion pipeline commits new partitions at 09:00:01.

### Virtual Warehouse Compute Layer

Above storage sits the compute layer: **Virtual Warehouses**. Each warehouse is an independent cluster (1 node on `XSMALL` up to 512 nodes on `6XLARGE`) with zero shared state between warehouses.

Worker nodes fetch only required columns from pruned micro-partitions over HTTPS into RAM and cache them on **local NVMe SSDs**. Subsequent queries on that running warehouse read hot columns from SSD at microsecond latency instead of re-fetching from S3/GCS/Azure Blob.

> **Watch Out:** Virtual Warehouses are ephemeral cloud VMs—**suspending a warehouse releases the VMs and wipes the local SSD cache completely**.

## Cloud Services Control Plane & The 10% Credit Billing Rule

The **Cloud Services layer** is always on, multi-AZ, and shared transparently across accounts in a region. Its global metadata catalog stores min/max zone-map statistics for every column in every micro-partition, pruning 99% of a table during compilation before any Virtual Warehouse reads a byte.

It also serves **metadata-only queries** directly without waking a suspended Virtual Warehouse:

- `COUNT(*)`, `MIN(col)`, `MAX(col)` on tables without row-access policies, masking policies, or non-metadata `WHERE` filters
- `SHOW TABLES`, `DESCRIBE`, and catalog lookups
- Exact-match **24-hour Result Cache** hits

### The 10% Daily Allowance Rule

Because Cloud Services runs continuously, **usage is free up to 10% of your account's daily Virtual Warehouse compute credits**. The adjustment runs **per account, per UTC day**—not per individual warehouse and not per hour.

If your account burns 100 Virtual Warehouse credits on Tuesday, up to 10 Cloud Services credits are zeroed out as an adjustment. If you burn 14 Cloud Services credits, only the excess 4 credits appear on your invoice.

### Common Culprits Behind 10% Overages

Why do accounts unexpectedly breach the 10% threshold? Common culprits include:

- Orchestrators or BI tools firing thousands of `SHOW TABLES`, `SELECT CURRENT_TIMESTAMP()`, or `INFORMATION_SCHEMA` metadata calls per hour while warehouses sit suspended.
- High-frequency, sub-second point queries or single-row `INSERT ... VALUES` loops running on an `XSMALL` warehouse (tiny compute denominator, large SQL compilation/commit numerator).
- Uncached queries with massive SQL text (hundreds of `UNION ALL` branches or deeply nested views) that spend more CPU compiling in Cloud Services than scanning in the warehouse.

## Worked Examples

Consider the `warehouse_metering` fixture modeling `SNOWFLAKE.ACCOUNT_USAGE.WAREHOUSE_METERING_HISTORY`, where each row captures hourly compute and Cloud Services credits alongside query counts:

| warehouse_name | wh_size | start_time | credits_compute | credits_cloud_services | queries_executed |
|---|---|---|---|---|---|
| TRANSFORM_WH | LARGE | 2026-03-01 00:00:00 | 8.00 | 0.40 | 120 |
| TRANSFORM_WH | LARGE | 2026-03-01 01:00:00 | 8.20 | 0.35 | 115 |
| TRANSFORM_WH | LARGE | 2026-03-01 02:00:00 | 7.80 | 0.30 | 110 |
| TRANSFORM_WH | LARGE | 2026-03-01 03:00:00 | 22.50 | 0.90 | 140 |
| BI_ADHOC_WH | SMALL | 2026-03-01 00:00:00 | 1.80 | 0.45 | 950 |
| BI_ADHOC_WH | SMALL | 2026-03-01 01:00:00 | 2.00 | 0.12 | 310 |
| BI_ADHOC_WH | SMALL | 2026-03-01 02:00:00 | 1.90 | 0.10 | 290 |
| BI_ADHOC_WH | SMALL | 2026-03-01 03:00:00 | 2.10 | 0.55 | 1120 |

**Example 1: Basic — total compute vs. Cloud Services credits per warehouse**

```sql runnable="snowflake" dataset="wh_metering"
SELECT
  warehouse_name,
  ROUND(SUM(credits_compute), 2) AS total_compute,
  ROUND(SUM(credits_cloud_services), 2) AS total_cloud_services,
  SUM(queries_executed) AS total_queries
FROM warehouse_metering
GROUP BY warehouse_name
ORDER BY total_compute DESC;
```

**Expected output:**

| warehouse_name | total_compute | total_cloud_services | total_queries |
|---|---|---|---|
| TRANSFORM_WH | 46.5 | 1.95 | 485 |
| BI_ADHOC_WH | 7.8 | 1.22 | 2670 |

**Step-by-step trace:**
1. `FROM warehouse_metering` reads all 8 hourly metering records.
2. `GROUP BY warehouse_name` collapses the 4 `TRANSFORM_WH` rows and 4 `BI_ADHOC_WH` rows into two groups.
3. For `TRANSFORM_WH`, `SUM(credits_compute)` adds `8.00 + 8.20 + 7.80 + 22.50 = 46.50`, `SUM(credits_cloud_services)` adds `0.40 + 0.35 + 0.30 + 0.90 = 1.95`, and `SUM(queries_executed)` totals `485` heavy batch statements.
4. For `BI_ADHOC_WH`, `SUM(credits_compute)` adds `1.80 + 2.00 + 1.90 + 2.10 = 7.80`, while `2,670` small dashboard queries rack up `1.22` Cloud Services credits—over 60% of `TRANSFORM_WH`'s Cloud Services usage despite burning 6x less warehouse compute.

**Example 2: Practical — auditing the 10% Cloud Services threshold per warehouse**

```sql runnable="snowflake" dataset="wh_metering"
SELECT
  warehouse_name,
  ROUND(SUM(credits_compute), 2) AS compute_credits,
  ROUND(SUM(credits_cloud_services), 2) AS cs_credits,
  ROUND(100.0 * SUM(credits_cloud_services) / NULLIF(SUM(credits_compute), 0), 2) AS cs_pct,
  IFF(
    SUM(credits_cloud_services) > 0.10 * SUM(credits_compute),
    'EXCEEDS_10PCT_ALLOWANCE',
    'WITHIN_FREE_ALLOWANCE'
  ) AS billing_status
FROM warehouse_metering
GROUP BY warehouse_name
ORDER BY cs_pct DESC;
```

**Expected output:**

| warehouse_name | compute_credits | cs_credits | cs_pct | billing_status |
|---|---|---|---|---|
| BI_ADHOC_WH | 7.8 | 1.22 | 15.64 | EXCEEDS_10PCT_ALLOWANCE |
| TRANSFORM_WH | 46.5 | 1.95 | 4.19 | WITHIN_FREE_ALLOWANCE |

**Step-by-step trace:**
1. `NULLIF(SUM(credits_compute), 0)` guards against division by zero—critical in real `WAREHOUSE_METERING_HISTORY` because metadata-only queries (`SHOW`, `Result Cache` hits) log `credits_compute = 0` alongside non-zero `credits_cloud_services`.
2. `BI_ADHOC_WH` yields `100.0 * 1.22 / 7.80 = 15.64%`, which exceeds `10%` (`0.78` credits) and triggers `'EXCEEDS_10PCT_ALLOWANCE'`. Notice at hours `00:00` (`950` queries) and `03:00` (`1,120` queries), query volume surged while compute stayed flat, driving up Cloud Services compilation cost.
3. `TRANSFORM_WH` yields `100.0 * 1.95 / 46.50 = 4.19%`, well within the 10% allowance. At the **account level**, total compute is `46.50 + 7.80 = 54.30` (allowance `5.43` credits) vs. total Cloud Services `1.95 + 1.22 = 3.17`, so `TRANSFORM_WH`'s headroom absorbs `BI_ADHOC_WH`'s overage for the account day—yet tracking per-warehouse `cs_pct` pinpoints which workload would cause a bill spike if `TRANSFORM_WH` were paused over a weekend.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Running ETL ingestion, dbt transformations, and interactive BI dashboards on one shared `PROD_WH` warehouse to "simplify management"—heavy joins consume all memory and spill to disk, starving BI dashboards, while BI polling keeps an oversized warehouse awake 24/7.
- ✅ **Right:** Isolate workloads onto separate Virtual Warehouses (`INGEST_WH`, `TRANSFORM_WH`, `BI_WH`) pointing at the exact same storage layer with zero data duplication and workload-specific sizes and auto-suspend timers.
- ❌ **Wrong:** Assuming Cloud Services is always free and letting legacy BI connectors or Python scripts fire `SELECT COUNT(*)` or `SHOW COLUMNS` loops every 5 seconds while warehouses are suspended.
- ✅ **Right:** Monitor the daily Cloud Services ratio (`credits_cloud_services / credits_compute`) across your account and cache catalog lookups client-side so metadata polling stays well under the 10% threshold.
- ❌ **Wrong:** Cloning or copying raw tables into separate databases just so Data Science experiments won't lock or slow down production BI queries.
- ✅ **Right:** Grant read access to the single production table and give Data Science its own dedicated `DS_WH` Virtual Warehouse; immutable micro-partitions guarantee zero read/write lock contention across warehouses.

## When to Use & Comparisons

| Architecture | Compute & Storage Scaling | Concurrent Reads Without Locks | Cache Persistence | Cold-Start Latency |
|---|---|---|---|---|
| **Snowflake Shared-Data** | Fully independent; resize compute in ~1–2s with zero data movement | Unlimited isolated warehouses read identical object-store files | Ephemeral local NVMe SSD (cleared on suspend) + 24h Cloud Services Result Cache | ~1–2 seconds on warehouse resume |
| **Shared-Nothing MPP** | Coupled; adding nodes requires redistributing table slices across disks | Queries share fixed cluster CPU/RAM/I/O queues | Persistent local disk tied to fixed cluster nodes | Minutes to hours for elastic resize |
| **Decoupled Object-Store Engines (Spark/Trino)** | Independent compute clusters over S3/GCS Parquet | Concurrent clusters read shared files, but require external metastore & manual compaction | Optional worker disk cache; no unified 24h global result cache | Seconds to minutes depending on cluster pool |

**Production Rules of Thumb:**
- Start every distinct workload category (`INGEST`, `TRANSFORM`, `BI`, `ADHOC`) with its own Virtual Warehouse on day one—creating a warehouse costs zero until SQL runs on it.
- Keep Cloud Services below **5–7% of daily compute credits**; if it climbs past **10%**, inspect `QUERY_HISTORY` for `credits_used_cloud_services` outliers (often `SHOW` spam, single-row `INSERT` loops, or uncached repetitive `SELECT 1` health checks).
- Remember that local NVMe SSD cache is tied to warehouse uptime: never aggressively auto-suspend an active interactive BI warehouse below 2–3 minutes or you wipe warm column caches between analyst clicks.

## Key Takeaways

- Snowflake's three layers—**Database Storage**, **Virtual Warehouses**, and **Cloud Services**—scale and fail independently with zero data copying.
- Immutable columnar micro-partitions in cloud object storage allow concurrent reads and writes across multiple Virtual Warehouses with zero lock contention.
- Virtual Warehouse local NVMe SSD caches are **ephemeral** and wiped immediately when the warehouse suspends.
- **Cloud Services** handles auth, RBAC, query optimization, pruning, ACID commits, and the 24-hour Result Cache; it is free only up to **10% of daily account-wide Virtual Warehouse compute credits**.
- Auditing per-warehouse `credits_cloud_services / credits_compute` catches chatty metadata polling or single-row DML loops before they breach the account-wide 10% allowance.
