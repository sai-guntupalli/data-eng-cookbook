---
id: sf-20-clustering-search-optimization
moduleId: sf-mod-8
order: 3
title: Clustering Keys, Automatic Clustering & Search Optimization Service
estimatedMinutes: 15
tags: [Clustering Keys, Automatic Clustering, Search Optimization, Pruning]
---

## Restoring Pruning at Scale: Clustering Keys vs. Search Optimization

By default, Snowflake organizes micro-partitions in **natural ingestion order**—the sequence in which rows were inserted. That works remarkably well when dashboards filter by `ingest_date` or `created_at` on append-only logs. Yet on multi-terabyte tables, natural clustering quickly breaks down: late-arriving data smears old dates across new partitions, `MERGE` jobs scramble row order, or analysts routinely query by `customer_id`, `tenant_id`, or `order_uuid`—columns completely uncorrelated with ingestion time. Soon a `WHERE tenant_id = 'ACME'` query scans `95%` of micro-partitions across 10 TB.

Snowflake offers two specialized, serverless physical acceleration features to restore pruning on multi-terabyte tables: **Clustering Keys (Automatic Clustering)** and the **Search Optimization Service (SOS)**. Although both dramatically cut `PARTITIONS_SCANNED`, they solve fundamentally different query patterns—and choosing the wrong one (or picking a bad clustering key) can burn thousands of serverless credits with almost zero speedup.

```diagram title="Clustering Keys vs Search Optimization Service (SOS)"
[Multi-TB Table with Poor Partition Pruning]
   ├── Range / Date / Low-Card ─▶ CLUSTER BY (TO_DATE(ts), tenant)
   │                              (Physically re-sorts partitions)
   └── High-Card Point Lookup  ─▶ ADD SEARCH OPTIMIZATION ON EQUALITY
       (=, IN, VARIANT, LIKE)     (Builds bloom/search access paths)
```

## Clustering Keys & Automatic Clustering Mechanics

Defining `CLUSTER BY (expr1, expr2)` tells Snowflake's **Automatic Clustering** serverless background service to continuously monitor micro-partition overlap and physically rewrite/re-sort unaligned micro-partitions in the background:

- **Best for:** Range scans (`BETWEEN`, `>=`, `<`), `DATE` slices, `ORDER BY` / `GROUP BY` prefixes, and **low-to-medium cardinality** columns (`10s` to `100,000s` of distinct values).
- **Measuring Clustering Health (`SYSTEM$CLUSTERING_INFORMATION`):** Returns JSON containing:
  - `average_overlaps`: Average number of micro-partitions overlapping at each point in the key space.
  - `average_depth`: Average number of micro-partitions scanned for a single exact key value (`1.0` = perfection; `< 2–5` = healthy; `> 50` on a big table = poorly clustered).
  - `partition_depth_histogram`: Distribution showing whether only a tail of partitions is unclustered or the entire table is scrambled.
- **Cardinality Ordering Rule:** Always list the **lowest-cardinality column first** (`CLUSTER BY (TO_DATE(event_ts), tenant_id)`), and keep keys to **1–3 columns** (max 4). Never put a nanosecond `TIMESTAMP` or `UUID` in `CLUSTER BY`—because nearly every value is unique, micro-partitions remain unclustered (`average_depth` stays huge) while Automatic Clustering burns credits endlessly trying to re-sort! Truncate timestamps using `TO_DATE(event_ts)` or `DATE_TRUNC('HOUR', event_ts)`.
- **Hidden Cost Multiplier:** Every time Automatic Clustering rewrites a micro-partition, the replaced micro-partition enters **Time Travel** and **Fail-safe**—so clustering a high-churn `PERMANENT` table with 30-day retention amplifies storage costs alongside serverless compute (`AUTOMATIC_CLUSTERING_HISTORY`).

## Search Optimization Service (SOS) Mechanics

When analysts run needle-in-a-haystack queries—like `WHERE order_uuid = 'a8f1-...'` or `WHERE payload:trace_id = 't-99'`—across billions of distinct values, **Clustering Keys fail** (too many distinct keys) and **SOS shines**.

Instead of physically moving or re-sorting table rows, **Search Optimization** builds hidden, persistent **search access path** data structures (akin to compact bloom/bitmap indexes per micro-partition) maintained asynchronously by a serverless service:
- **Supported Predicates (Enterprise Edition+):**
  - **Equality & `IN` (`ON EQUALITY(col1, col2)`):** High-cardinality integers, strings, dates, and `VARIANT` paths (`payload:trace_id`).
  - **Substring & Regex (`ON SUBSTRING(col)`):** Accelerates leading-wildcard searches like `WHERE email LIKE '%@acme.io'` or `RLIKE`.
  - **Geospatial (`ON GEO(col)`):** Accelerates `ST_INTERSECTS`, `ST_CONTAINS`, `ST_WITHIN` on `GEOGRAPHY` columns.
  - **Variant/Semi-Structured:** Supports `VARIANT`, `OBJECT`, and `ARRAY` paths natively.
- **Cost Model:** You pay serverless build + maintenance credits (`SEARCH_OPTIMIZATION_HISTORY`) plus extra storage for the access path metadata (typically `10–25%` of base table compressed size when scoped narrowly to specific columns, or much higher if applied blindly to an entire table).

## Side-by-Side Architecture & Cost Comparison

| Feature | Automatic Clustering (`CLUSTER BY`) | Search Optimization Service (SOS) |
|---|---|---|
| **Physical Mechanism** | Re-sorts micro-partitions along key expressions | Builds hidden search access paths without re-sorting rows |
| **Best Predicate Pattern** | Range scans (`>=`, `<`, `BETWEEN`), `DATE` slices | Point lookups (`=`, `IN`), `LIKE '%sub%'`, `VARIANT` equality, `GEO` |
| **Target Column Cardinality** | **Low to medium** (`DATE`, `region`, `tenant_id`) | **High cardinality** (millions/billions of unique `user_id`, `uuid`) |
| **Minimum Recommended Table Size** | `> 1 TB` (or `> 1,000` micro-partitions) | `> 100s GB – 1+ TB` with highly selective lookups (`< 1–5%` rows returned) |
| **Storage Overhead** | Time Travel / Fail-safe churn on rewritten partitions | Persistent index storage (`~10–25%` per indexed column) |
| **Audit / Monitoring View** | `SYSTEM$CLUSTERING_INFORMATION` + `AUTOMATIC_CLUSTERING_HISTORY` | `DESCRIBE SEARCH OPTIMIZATION` + `SEARCH_OPTIMIZATION_HISTORY` |

## Worked Examples

Look at `events_sample` (`query_perf` dataset):

| event_id | event_date | event_ts | user_id | event_type | revenue |
|---|---|---|---|---|---|
| E-1 | 2026-03-01 | 2026-03-01 09:00:00 | U-10 | PURCHASE | 49.0 |
| E-2 | 2026-03-01 | 2026-03-01 14:30:00 | U-20 | VIEW | 0.0 |
| E-3 | 2026-03-02 | 2026-03-02 10:15:00 | U-10 | PURCHASE | 120.0 |
| E-4 | 2026-03-03 | 2026-03-03 18:45:00 | U-30 | PURCHASE | 75.5 |

**Example 1: Basic — diagnosing clustering health with `SYSTEM$CLUSTERING_INFORMATION` and applying a Clustering Key**

```sql reference="Snowflake Clustering DDL"
-- 1. Check natural clustering depth BEFORE enabling Automatic Clustering
SELECT SYSTEM$CLUSTERING_INFORMATION('ANALYTICS_DB.SILVER.EVENTS', '(TO_DATE(event_ts), tenant_id)');

-- 2. Estimate serverless cost before committing (dry-run estimator!)
SELECT SYSTEM$ESTIMATE_AUTOMATIC_CLUSTERING_COSTS('ANALYTICS_DB.SILVER.EVENTS', '(TO_DATE(event_ts), tenant_id)');

-- 3. Cluster on coarse DATE first, medium-cardinality tenant second (<= 3 cols!)
ALTER TABLE ANALYTICS_DB.SILVER.EVENTS
  CLUSTER BY (TO_DATE(event_ts), tenant_id);
```

*Step-by-step trace:*
- `SYSTEM$CLUSTERING_INFORMATION` inspects existing micro-partition Zone Maps without modifying data; if `average_depth` is already `1.2`, Automatic Clustering is unnecessary!
- `SYSTEM$ESTIMATE_AUTOMATIC_CLUSTERING_COSTS` estimates initial re-clustering and ongoing maintenance credits before you turn on the serverless bill.
- `CLUSTER BY (TO_DATE(event_ts), tenant_id)` places the coarser date expression first and `tenant_id` second, giving clean range pruning on dates and tight sub-ranges per tenant.

**Example 2: Practical — enabling Search Optimization for selective point lookups and running a combined date + user filter**

```sql reference="Snowflake Search Optimization DDL"
-- Scope SOS narrowly to high-cardinality equality & JSON trace lookups (NEVER table-wide!)
ALTER TABLE ANALYTICS_DB.SILVER.EVENTS
  ADD SEARCH OPTIMIZATION ON EQUALITY(user_id, payload:trace_id);
```

Now run a query on `events_sample` combining a sargable date-range filter (Clustering pattern) and a selective high-cardinality equality lookup (SOS pattern):

```sql runnable="snowflake" dataset="query_perf"
SELECT
  event_id,
  event_date,
  user_id,
  event_type,
  revenue
FROM events_sample
WHERE event_date >= DATE '2026-03-01'
  AND event_date <  DATE '2026-03-03'
  AND user_id = 'U-10'
ORDER BY event_ts;
```

*Expected output:*

| event_id | event_date | user_id | event_type | revenue |
|---|---|---|---|---|
| E-1 | 2026-03-01 | U-10 | PURCHASE | 49.0 |
| E-3 | 2026-03-02 | U-10 | PURCHASE | 120.0 |

*Step-by-step trace:*
1. `event_date >= DATE '2026-03-01' AND event_date < DATE '2026-03-03'` prunes `E-4` (`2026-03-03`) via Zone Maps / Clustering Key, leaving `E-1`, `E-2`, and `E-3`.
2. `user_id = 'U-10'` filters out `E-2` (`U-20`), returning `E-1` (`49.0`) and `E-3` (`120.0`).
3. On a 10 TB production table with `100,000` micro-partitions, `CLUSTER BY (event_date)` prunes away `99%` of days, and **Search Optimization** (`ON EQUALITY(user_id)`) inspects the remaining days' search access paths to skip any micro-partition where `'U-10'` never appeared—turning a multi-minute scan into a sub-second lookup.

**Example 3: Edge case — when NOT to add Clustering or SOS**

Suppose `DIM_CUSTOMERS` is `150` GB (`~9,000` compressed micro-partitions—or `< 1,000` partitions on a `30 GB` table). An `XSMALL` or `SMALL` warehouse scans `30 GB` in a couple of seconds for ~`0.001` credits. Turning on Automatic Clustering or SOS on tables under **~1 TB** (or tables with very low query frequency) almost always spends **more** in background serverless maintenance and retention storage than it saves in query compute! Likewise, if a table is *already* naturally clustered along `ingest_date` (`average_depth < 3`), adding `CLUSTER BY (ingest_date)` adds cost with zero benefit.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Running `ALTER TABLE big_events ADD SEARCH OPTIMIZATION;` without specifying `ON EQUALITY(col, ...)` (table-wide SOS).
  *Failure mechanic:* Omitting the `ON` clause builds search access paths for **every eligible column** on the entire table—exploding both serverless build credits and index storage costs by 5x–10x on columns nobody ever filters by!
- ✅ **Right:** Always scope Search Optimization explicitly to specific columns and predicate types (`ADD SEARCH OPTIMIZATION ON EQUALITY(user_id), SUBSTRING(email);`) and run `SYSTEM$ESTIMATE_SEARCH_OPTIMIZATION_COSTS(...)` first.

- ❌ **Wrong:** Putting a raw nanosecond `TIMESTAMP`, `UUID`, or 5+ columns inside `CLUSTER BY (event_ts, order_uuid, user_id, country, status)`.
  *Failure mechanic:* High-precision timestamps and UUIDs have near-100% unique values, preventing Automatic Clustering from lowering `average_depth` while burning continuous serverless credits trying to re-sort every incoming batch.
- ✅ **Right:** Limit Clustering Keys to **1–3 columns** ordered lowest-cardinality first, and always coarsen timestamps (`CLUSTER BY (TO_DATE(event_ts), tenant_id)`).

- ❌ **Wrong:** Enabling Automatic Clustering on a `< 1 TB` table or on a high-churn `PERMANENT` table with 90-day Time Travel without checking costs.
  *Failure mechanic:* Background micro-partition rewrites trigger massive Time Travel + Fail-safe storage retention and serverless credits that exceed actual query savings.
- ✅ **Right:** Reserve Clustering Keys and SOS for **`> 1 TB` tables** with proven high `PARTITIONS_SCANNED / PARTITIONS_TOTAL` ratios and frequent query volume, and monitor spend in `AUTOMATIC_CLUSTERING_HISTORY` and `SEARCH_OPTIMIZATION_HISTORY`.

## When to Use & Comparisons

| Scenario | Best Optimization Choice | Why |
|---|---|---|
| Table `< 1 TB` or `< 1,000` partitions | **None** (natural order + WH sizing) | Full scan takes seconds; serverless overhead isn't justified |
| Multi-TB table queried by `DATE` / `REGION` ranges | **Clustering Key** (`CLUSTER BY (TO_DATE(ts), region)`) | Aligns physical micro-partition `[min, max]` Zone Maps |
| Multi-TB table queried by `WHERE order_uuid = '...'` or `LIKE '%...'` | **Search Optimization** (`ON EQUALITY(order_uuid)`) | High-cardinality lookups without physically re-sorting rows |
| Multi-TB table needing *two* completely different sort orders (`date` AND `customer_region`) | **Materialized View** with secondary `CLUSTER BY` (single table) | Base table clusters by `date`; MV clusters by `customer_region` |

**Rule of thumb:** Measure first (`QUERY_HISTORY` + `SYSTEM$CLUSTERING_INFORMATION`), estimate serverless costs (`SYSTEM$ESTIMATE_...`), use **Clustering Keys** for range/date access on low-medium cardinality columns, and use **scoped Search Optimization** for selective high-cardinality point/substring/JSON lookups.

## Key Takeaways

- Check **`SYSTEM$CLUSTERING_INFORMATION`** (`average_depth`, `average_overlaps`) and **`QUERY_HISTORY`** (`PARTITIONS_SCANNED / PARTITIONS_TOTAL`) before enabling any physical optimization.
- Keep **Clustering Keys** to **1–3 low/medium-cardinality columns** ordered lowest-cardinality first, truncating high-precision timestamps (`TO_DATE(ts)`).
- Use **Search Optimization Service** (`ON EQUALITY(col)`, `ON SUBSTRING(col)`) for high-cardinality point lookups, `LIKE '%...'`, and `VARIANT` equality—never omit the `ON` column list.
- Avoid Clustering Keys or SOS on tables **under ~1 TB** unless query concurrency is extreme; otherwise maintenance costs outweigh query savings.
- Audit ongoing serverless spend in **`AUTOMATIC_CLUSTERING_HISTORY`** and **`SEARCH_OPTIMIZATION_HISTORY`**.
