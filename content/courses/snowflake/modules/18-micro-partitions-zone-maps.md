---
id: sf-18-micro-partitions-zone-maps
moduleId: sf-mod-8
order: 1
title: Micro-Partitions (50–500MB Compressed Columns) & Zone Maps (Min/Max)
estimatedMinutes: 15
tags: [Micro-Partitions, Pruning, Zone Maps, Sargability, Storage]
---

## Automatic Micro-Partitioning and Zone Map Pruning

In traditional Hive, Spark, or data-lake architectures, engineers spend hours deciding `PARTITIONED BY (year, month, day)` directory layouts—only to suffer from "small files problems" when partitions have 1 MB files or skewed buckets when one region has 100x more data than another.

### Automatic Micro-Partitions and Zone Map Metadata

Snowflake eliminates manual folder partitioning entirely. Every table is automatically divided into immutable, contiguous storage files called **micro-partitions**, each holding **`50–500 MB` of uncompressed row data** (which compresses down to roughly **`~16 MB` columnar blobs** in S3, GCS, or Azure Blob). Even better, Cloud Services automatically records **Zone Map metadata** (`min`, `max`, `null_count`, `distinct_count`) for every single column inside every micro-partition.

### Partition Pruning vs. Non-Sargable Scans

Before your Virtual Warehouse reads a single byte from object storage, Cloud Services evaluates your `WHERE` clause against those Zone Maps and **prunes** away irrelevant micro-partitions—turning a 20 TB full scan into a 200 MB targeted read in milliseconds. Conversely, writing non-sargable predicates or performing row-by-row DML shatters Zone Maps and causes silent 50x query slowdowns.

```diagram title="Micro-Partition Pruning via Min/Max Zone Maps"
Query: WHERE event_date >= '2026-03-02' AND event_date < '2026-03-03'
   ├── MP #1 [2026-03-01 .. 2026-03-01] ─▶ PRUNED (Cloud Svcs skips!)
   ├── MP #2 [2026-03-02 .. 2026-03-02] ─▶ SCANNED (Needed cols only!)
   └── MP #3 [2026-03-03 .. 2026-03-03] ─▶ PRUNED (Cloud Svcs skips!)
```

## Columnar Micro-Partition Anatomy (`50–500 MB` Uncompressed -> `~16 MB` Compressed)

Inside each micro-partition, Snowflake does **not** store rows sequentially like a CSV. Instead, it organizes the `50–500 MB` batch **column-by-column**, applying dictionary encoding, run-length encoding, and Zstandard/LZ4 compression per column:
- **Vertical Pruning (Column Pruning):** If your table has `200` columns and your query runs `SELECT user_id, SUM(revenue)`, the Virtual Warehouse fetches **only** the `user_id` and `revenue` column byte-ranges from the surviving micro-partitions, ignoring the other `198` columns completely. (This is why `SELECT *` hurts performance even when row filtering prunes well!)
- **Horizontal Pruning (Partition Pruning):** Cloud Services keeps a global directory of `[min, max]` ranges for each micro-partition. If `MP #1` has `event_date` min=`2026-03-01`, max=`2026-03-01`, Cloud Services knows `event_date = '2026-03-02'` is impossible inside `MP #1` and never dispatches `MP #1` to the Virtual Warehouse.

## Zone Map Metadata, Clustering Depth & Overlap

How clean is your horizontal pruning? Snowflake measures micro-partition alignment using two key metrics (exposed via `SYSTEM$CLUSTERING_INFORMATION`):
- **Overlap:** Two micro-partitions *overlap* on column `C` if their `[min, max]` intervals intersect. If rows arrive sorted by `event_ts`, `MP #1` spans `[00:00..02:00]` and `MP #2` spans `[02:00..04:00]`—overlap is `0`. Any single-hour filter hits just `1` partition.
- **Clustering Depth (`average_depth`):** The average number of overlapping micro-partitions that contain any given value of `C`. An `average_depth` of `1.0` means zero overlap (ideal pruning); an `average_depth` of `500` across a 500-partition table means **every single value overlaps every partition**, forcing 100% full scans!

| Internal Component | What Snowflake Tracks Automatically | Performance & Cost Impact |
|---|---|---|
| **Columnar Micro-Partitions** | `50–500 MB` uncompressed rows (`~16 MB` compressed) | Reads only columns referenced in `SELECT`/`WHERE`/`JOIN` |
| **Zone Maps (`min`, `max`, `NDV`, `NULL`s)** | Per-column bounds in Cloud Services header | Prunes irrelevant files before warehouse I/O starts |
| **Immutability (Copy-on-Write)** | Updating/deleting 1 row rewrites the *entire* micro-partition | Row-by-row DML creates tiny fragments & TT/Fail-safe churn |
| **Sub-columnar `VARIANT` Extraction** | Common JSON paths (`payload:customer.id`) extracted into hidden typed columns | Enables Zone Map pruning on semi-structured `VARIANT` fields when cast (`::INT`) |

## Sargability & The Non-Sargable Predicate Trap

A predicate is **sargable** (Search ARGument-able) when the optimizer can evaluate it directly against `[min, max]` Zone Map bounds without transforming every stored column value first:
- **Breaks Pruning:** Wrapping the column in a non-monotonic function or expression (`WHERE TO_CHAR(event_ts, 'YYYY-MM-DD') = '2026-03-02'`, `WHERE YEAR(event_date) = 2026`, `WHERE amount * 1.1 > 100`, or `WHERE COALESCE(status, 'NONE') = 'PAID'`). Because Cloud Services only knows `min` and `max` of raw `event_ts` or `amount`, complex expressions force a full micro-partition scan!
- **Join Pruning (Dynamic Runtime Pruning):** Even in `JOIN fact f ON f.date_key = d.date_key WHERE d.month = '2026-03'`, Snowflake evaluates the small dimension side (`d`) first, builds a min/max filter of matching `date_key` values, and pushes that dynamic filter down at runtime to prune `fact` micro-partitions!
- **Tiny-File Fragmentation:** Issuing 10,000 individual `INSERT INTO ... VALUES (...)` statements creates 10,000 tiny micro-partitions (far smaller than 50 MB), inflating Cloud Services metadata overhead and slowing scans. Always batch loads (`100–250 MB` compressed files via `COPY INTO` or Snowpipe Streaming buffers).

## Worked Examples

Look at `events_sample` and `query_history` in the `query_perf` dataset:

**`events_sample` (4 rows):**

| event_id | event_date | event_ts | user_id | event_type | revenue |
|---|---|---|---|---|---|
| E-1 | 2026-03-01 | 2026-03-01 09:00:00 | U-10 | PURCHASE | 49.0 |
| E-2 | 2026-03-01 | 2026-03-01 14:30:00 | U-20 | VIEW | 0.0 |
| E-3 | 2026-03-02 | 2026-03-02 10:15:00 | U-10 | PURCHASE | 120.0 |
| E-4 | 2026-03-03 | 2026-03-03 18:45:00 | U-30 | PURCHASE | 75.5 |

**`query_history` (4 rows):**

| query_id | warehouse_name | partitions_scanned | partitions_total | bytes_scanned | used_result_cache |
|---|---|---|---|---|---|
| Q-01 | TRANSFORM_WH | 980 | 1000 | 420,000,000,000 | FALSE |
| Q-02 | BI_WH | 25 | 1000 | 8,000,000,000 | FALSE |
| Q-03 | BI_WH | 0 | 1000 | 0 | TRUE |
| Q-04 | TRANSFORM_WH | 42 | 1000 | 18,000,000,000 | FALSE |

**Example 1: Basic — writing a sargable half-open range filter for clean Zone Map pruning**

```sql runnable="snowflake" dataset="query_perf"
SELECT
  event_id,
  event_ts,
  user_id,
  revenue
FROM events_sample
WHERE event_date = DATE '2026-03-02'
  AND event_ts >= TIMESTAMP '2026-03-02 00:00:00'
  AND event_ts <  TIMESTAMP '2026-03-03 00:00:00'
ORDER BY event_ts;
```

*Expected output:*

| event_id | event_ts | user_id | revenue |
|---|---|---|---|
| E-3 | 2026-03-02 10:15:00 | U-10 | 120.0 |

*Step-by-step trace:*
1. Suppose `events_sample` is spread across 3 daily micro-partitions: `MP #1` (`2026-03-01`), `MP #2` (`2026-03-02`), and `MP #3` (`2026-03-03`).
2. Cloud Services inspects the raw `event_date` and `event_ts` `[min, max]` Zone Maps against the constant half-open bounds `>= '2026-03-02 00:00:00'` and `< '2026-03-03 00:00:00'`.
3. `MP #1` (`max = 2026-03-01 14:30:00 < 2026-03-02 00:00:00`) and `MP #3` (`min = 2026-03-03 18:45:00 >= 2026-03-03 00:00:00`) are pruned immediately before the warehouse reads a single byte.
4. Only `MP #2` is scanned, reading just 4 of the 6 columns (`event_id`, `event_ts`, `user_id`, `revenue`) and returning `E-3`. Notice why half-open `< '2026-03-03 00:00:00'` is superior to `BETWEEN '2026-03-02 00:00:00' AND '2026-03-02 23:59:59'`: `BETWEEN` misses sub-second timestamps like `23:59:59.500`!

**Example 2: Practical — auditing partition pruning efficiency in `QUERY_HISTORY`**

```sql runnable="snowflake" dataset="query_perf"
SELECT
  query_id,
  warehouse_name,
  partitions_scanned,
  partitions_total,
  ROUND(100.0 * partitions_scanned / NULLIF(partitions_total, 0), 1) AS scan_pct,
  ROUND(bytes_scanned / 1e9, 1) AS gb_scanned
FROM query_history
WHERE partitions_total > 0
ORDER BY scan_pct DESC;
```

*Expected output:*

| query_id | warehouse_name | partitions_scanned | partitions_total | scan_pct | gb_scanned |
|---|---|---|---|---|---|
| Q-01 | TRANSFORM_WH | 980 | 1000 | 98.0 | 420.0 |
| Q-04 | TRANSFORM_WH | 42 | 1000 | 4.2 | 18.0 |
| Q-02 | BI_WH | 25 | 1000 | 2.5 | 8.0 |
| Q-03 | BI_WH | 0 | 1000 | 0.0 | 0.0 |

*Step-by-step trace:*
1. `NULLIF(partitions_total, 0)` guards against divide-by-zero on metadata-only queries where `partitions_total` can be `0`.
2. `Q-01` scanned `980 / 1000` micro-partitions (`98.0%`, `420.0` GB)—a flashing red flag for either a missing `WHERE` filter, a non-sargable predicate, or poor physical clustering.
3. `Q-04` (`4.2%`) and `Q-02` (`2.5%`) pruned over `95%` of micro-partitions cleanly, while `Q-03` (`0.0%`) bypassed storage completely via the Cloud Services Result Cache.

**Example 3: Edge case — how unsorted `INSERT OVERWRITE` destroys Zone Maps**

Suppose `events` arrives chronologically by `event_ts`, giving `1,000` micro-partitions where each partition spans a tight 1-day range (`average_depth = 1.0`). An engineer runs `CREATE OR REPLACE TABLE events AS SELECT * FROM events ORDER BY user_id;` to speed up a single user lookup. Now `U-10` and `U-99` both have events from Jan 1 through Dec 31 inside *every* micro-partition (`min(event_ts) = Jan 1`, `max(event_ts) = Dec 31` across all 1,000 partitions!). Every existing daily dashboard query `WHERE event_date = '2026-03-02'` suddenly jumps from `4` partitions scanned to **`1,000` partitions scanned (250x slower)**!

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Writing `WHERE TO_CHAR(event_ts, 'YYYY-MM-DD') = '2026-03-02'` or `WHERE DATEADD(day, 1, event_date) = '2026-03-03'` or `WHERE payload:customer.id = '101'` (untyped `VARIANT` string vs. integer).
  *Failure mechanic:* Transforming the column on the left side of the operator prevents Cloud Services from mapping the predicate onto raw `[min, max]` Zone Maps—and untyped `VARIANT` paths may mismatch extracted integer sub-columns—forcing full-table scans.
- ✅ **Right:** Keep the bare column unwrapped on the left (`WHERE event_ts >= TIMESTAMP '2026-03-02 00:00:00' AND event_ts < TIMESTAMP '2026-03-03 00:00:00'`) and cast `VARIANT` paths explicitly (`WHERE payload:customer.id::INT = 101`).

- ❌ **Wrong:** Running thousands of single-row `INSERT` or `UPDATE` statements sequentially in an application loop.
  *Failure mechanic:* Each commit writes tiny new micro-partitions (and copy-on-writes existing `16 MB` blobs for every `UPDATE`), causing severe file fragmentation, bloated metadata, and massive Time Travel / Fail-safe churn.
- ✅ **Right:** Batch micro-writes using **Snowpipe Streaming**, `COPY INTO` with `100–250 MB` compressed files, or staged batch `MERGE` jobs.

- ❌ **Wrong:** Selecting `SELECT *` inside downstream views and transformations on wide 300-column tables when only 6 columns are needed.
  *Failure mechanic:* Defeats **column pruning**, forcing the Virtual Warehouse to pull and decompress all 300 columnar chunks from S3/Blob over the network and spill memory faster.
- ✅ **Right:** Project only required columns explicitly (or use `SELECT * EXCLUDE (...)` selectively only when most columns are genuinely needed).

## When to Use & Comparisons

| Predicate / Write Pattern | Zone Map Pruning? | Column / Storage Efficiency |
|---|---|---|
| `event_ts >= '2026-03-01' AND event_ts < '2026-03-02'` | **Full pruning** | Optimal sargable half-open range |
| `TO_DATE(event_ts) = '2026-03-01'` | Usually pruned in Snowflake (monotonic cast), riskier on complex types | Prefer raw half-open timestamp bounds for guaranteed safety |
| `TO_CHAR(event_ts, 'YYYY-MM') = '2026-03'` | **Zero pruning** (full scan) | Non-monotonic string formatting breaks min/max bounds |
| `payload:customer.id::INT = 101` | **Pruned** (uses extracted typed sub-column) | Fast when JSON path is consistent & low-null |

**Rule of thumb:** Always inspect `PARTITIONS_SCANNED / PARTITIONS_TOTAL` in Query Profile and `QUERY_HISTORY`; any filtered query scanning `> 50%` of partitions signals either a non-sargable `WHERE` clause or a table needing a **Clustering Key** or **Search Optimization Service**.

## Key Takeaways

- Micro-partitions are immutable `50–500 MB` uncompressed (`~16 MB` compressed) columnar storage units managed automatically by Snowflake with zero manual `PARTITION BY` DDL.
- Cloud Services tracks **`[min, max]` Zone Maps** per column per micro-partition to prune irrelevant files before Virtual Warehouse compute reads a single byte.
- Always write **sargable** predicates (raw column on the left, half-open timestamp ranges, explicit `::TYPE` casts on `VARIANT` keys) and avoid `SELECT *` on wide tables to preserve column pruning.
- Batch writes into `100–250 MB` chunks instead of row-by-row `INSERT`/`UPDATE` loops to prevent micro-partition fragmentation and copy-on-write storage bloat.
- Monitor **`PARTITIONS_SCANNED / PARTITIONS_TOTAL`** in `QUERY_HISTORY` to catch pruning regressions immediately.
