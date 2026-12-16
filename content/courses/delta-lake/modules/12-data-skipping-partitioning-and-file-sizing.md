---
id: dl-data-skipping-partitioning-and-file-sizing
moduleId: mod-6
order: 1
title: Data Skipping Statistics, Partitioning Traps & Target File Sizing
estimatedMinutes: 15
tags: [Data Skipping, Partitioning, File Sizing, Min/Max Stats, Pruning]
linkedChallengeIds: [delta-ch-1]
---

## Avoiding Unnecessary S3 Scans via Multi-Layer Pruning

In a cloud Lakehouse, query speed depends almost entirely on **how many bytes you avoid reading**, not how fast your executors crunch numbers. Reading 1,000 unnecessary 128 MB Parquet files wastes S3 bandwidth, HTTP `GET` latency, decompression CPU, and executor RAM—turning a 2-second BI query into a 4-minute cluster stall.

### Partition Pruning vs. File-Level Data Skipping Stats
Delta Lake eliminates unnecessary file reads using two complementary pruning layers: **Partition Pruning** (filtering coarse directory-level `partitionValues` in `_delta_log`) and **Data Skipping** (evaluating per-file `minValues`, `maxValues`, and `nullCount` statistics stored directly inside `_delta_log` `add` actions—without opening a single Parquet file!).

Yet teams routinely sabotage both mechanisms: over-partitioning by `user_id` or `hour` explodes a table into millions of 1 MB files, while dumping unsorted data or putting wide JSON columns in positions 1–32 silently disables Data Skipping. Mastering how Partition Pruning, Data Skipping stats, and target file sizing interact lets you cut query scan volume by 90–99% cleanly.

```diagram title="Two-Layer Delta File Pruning Inside _delta_log"
Query: WHERE event_date = '2025-03-06' AND tenant_id = 750
         │
         ▼
[Layer 1: Partition Pruning] (only if PARTITIONED BY event_date)
  Check add.partitionValues -> Skip dt=2025-03-01..05 immediately
         │
         ▼
[Layer 2: Data Skipping Stats] (add.stats JSON in _delta_log)
  File A: min_tenant=1,   max_tenant=500   ──▶ SKIPPED (0 S3 GETs!)
  File B: min_tenant=501, max_tenant=1000  ──▶ SURVIVES -> Read Parquet
```

## How Data Skipping Works Under the Hood

Every time Delta writes a Parquet file, the writer tracks column minimums, maximums, and null counts in memory and embeds them into the `add.stats` JSON field inside `_delta_log`:
- **Zero Parquet Reads for Pruned Files:** Because `minValues`, `maxValues`, and `nullCount` live inside `_delta_log` (and its Parquet checkpoints), Delta's query planner prunes non-matching files during planning—paying **zero** S3 Footer `GET` requests for skipped files.
- **The 32-Column Limit (`delta.dataSkippingNumIndexedCols`):** By default, Delta only collects stats for the **first 32 leaf columns** in table schema order (`struct` subfields each count toward the 32!). Any filter column sitting at position 33+ gets **no** `_delta_log` file-level skipping unless you raise `dataSkippingNumIndexedCols` or set `delta.dataSkippingStatsColumns`.
- **String Truncation (`dataSkippingStringPrefixLength` = 32):** To prevent huge `_delta_log` checkpoints, Delta truncates string `minValues`/`maxValues` to 32 characters (with the last character incremented on `maxValues` to keep bounds conservative).

## Why Over-Partitioning Destroys Performance

Hive-style `PARTITIONED BY (col)` physically segregates rows into separate folders (`dt=2025-03-01/country=US/...`), preventing data from two partitions from ever sharing a single Parquet file. That creates a severe mathematical trap:
- Suppose a 500 GB/year table is partitioned by `(event_date, country, event_type)` with `365 × 50 × 20 = 365,000` partition combinations. Average data per partition is `500 GB / 365,000 ≈ 1.4 MB`!
- Even after `OPTIMIZE`, Delta cannot merge files across different partition directories—leaving you stuck with hundreds of thousands of 1.4 MB files, slow `_delta_log` checkpoints, and huge S3 request overhead.

## Target File Sizing and Partitioning Thresholds

| Parameter | Production Rule of Thumb | What Happens If Violated |
| :--- | :--- | :--- |
| **Minimum Partition Size** | Each partition should hold **>= 1 GB** (ideally multiple GBs) | Fragmented `< 32 MB` files that `OPTIMIZE` cannot merge across partitions |
| **Active Partition Count** | Keep **< 10,000** active partitions | Bloated `_delta_log` metadata, slow `DESCRIBE DETAIL` and planning |
| **Small-to-Medium Table Rule** | **Do not Hive-partition tables < 1 TB** | Rigid directories hurt more than they help; Liquid Clustering + Data Skipping win |
| **Target Parquet File Size** | **128 MB – 512 MB** (`1 GB` on >10 TB tables) | `< 32 MB` causes S3 `GET` overhead; `> 2 GB` reduces task parallelism and slows CoW rewrites |

## Worked Examples

Let's query `delta_clustering_skipping` (`layout_files`), which models 4 layout strategies (`UNSORTED`, `DATE_PARTITIONED`, `ZORDER_MULTI`, `LIQUID_CLUSTERED`) holding identical data across 4 files each, tested against `WHERE event_date = '2025-03-06' AND tenant_id = 750`.

**Sample Input (`layout_files`):**

| `layout_strategy` | `file_id` | `min_date` | `max_date` | `min_tenant` | `max_tenant` | `size_mb` |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `UNSORTED` | `u1..u4` | `2025-03-01` | `2025-03-10` | `1` | `1000` | `128.0` |
| `DATE_PARTITIONED` | `p1, p2` | `2025-03-01` | `2025-03-05` | `1` | `1000` | `128.0` |
| `DATE_PARTITIONED` | `p3, p4` | `2025-03-06` | `2025-03-10` | `1` | `1000` | `128.0` |
| `ZORDER_MULTI` | `z1..z4` | `[03-01..05]` or `[03-06..10]` | `[03-01..05]` or `[03-06..10]` | `[1..500]` or `[501..1000]` | `[1..500]` or `[501..1000]` | `128.0` |
| `LIQUID_CLUSTERED` | `l1..l4` | `[03-01..05]` or `[03-06..10]` | `[03-01..05]` or `[03-06..10]` | `[1..500]` or `[501..1000]` | `[1..500]` or `[501..1000]` | `128.0` |

**Example 1: Measuring File & Byte Skipping Across Layouts**

*(Uses preloaded table `layout_files` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="delta_clustering_skipping"
SELECT
  layout_strategy,
  COUNT(*) AS total_files,
  SUM(CASE
        WHEN max_date >= DATE '2025-03-06'
         AND min_date <= DATE '2025-03-06'
         AND max_tenant >= 750
         AND min_tenant <= 750
        THEN 1 ELSE 0
      END) AS files_scanned,
  ROUND(
    100.0 * SUM(CASE
      WHEN NOT (max_date >= DATE '2025-03-06' AND min_date <= DATE '2025-03-06'
                AND max_tenant >= 750 AND min_tenant <= 750)
      THEN 1 ELSE 0 END) / COUNT(*),
    1
  ) AS skip_pct
FROM layout_files
GROUP BY layout_strategy
ORDER BY skip_pct DESC, layout_strategy;
```

**Expected Output:**

| `layout_strategy` | `total_files` | `files_scanned` | `skip_pct` |
| :--- | :--- | :--- | :--- |
| `LIQUID_CLUSTERED` | `4` | `1` | `75.0` |
| `ZORDER_MULTI` | `4` | `1` | `75.0` |
| `DATE_PARTITIONED` | `4` | `2` | `50.0` |
| `UNSORTED` | `4` | `4` | `0.0` |

**Step-by-step trace:**
1. **`UNSORTED` (`0.0%` skipped):** Every file (`u1..u4`) was written from unclustered streams, so every file's `[min_date, max_date]` spans `03-01..10` and `[min_tenant, max_tenant]` spans `1..1000`. All `4` files (`512 MB`) overlap the predicate and must be scanned.
2. **`DATE_PARTITIONED` (`50.0%` skipped):** Date partitioning cleanly prunes `p1` and `p2` (`max_date = 2025-03-05 < 2025-03-06`). However, inside the `2025-03-06..10` slice, both `p3` and `p4` span `tenant_id` `1..1000`, so **both** (`256 MB`) must be read.
3. **`ZORDER_MULTI` & `LIQUID_CLUSTERED` (`75.0%` skipped):** Co-locating rows along both `event_date` and `tenant_id` creates disjoint bounding boxes: only `z4` / `l4` (`03-06..10`, `tenant 501..1000`) overlaps both predicates, scanning `1` file (`128 MB`) and skipping `75%` of I/O purely via `_delta_log` stats!

**Example 2: Edge Case — How Wrapping Filter Columns Breaks Data Skipping**

Suppose the table is perfectly clustered (`l1..l4`, `75%` skipping), but an analyst writes:
`WHERE CAST(event_date AS VARCHAR) LIKE '2025-03-06%'` or `WHERE tenant_id + 0 = 750`.
Because `_delta_log` only stores raw `DATE` and `INT` `[min, max]` bounds, the planner cannot invert arbitrary string casts or arithmetic expressions (`col + 0`). Data Skipping silently degrades from `75.0%` to **`0.0%`**, scanning all `4` files! Always keep filter columns bare on one side of comparison operators (`event_date = DATE '2025-03-06'`).

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Partitioning a 400 GB table by `event_hour` or `customer_id`, creating 150,000 partitions with 2 MB files.
  - Why it fails: Every query pays massive `_delta_log` replay and S3 `GET` overhead for tiny files, and `OPTIMIZE` cannot merge files across different Hive partition folders.
- ✅ **Right:** Leave tables **< 1 TB** unpartitioned and use **Liquid Clustering (`CLUSTER BY`)**; on multi-TB tables, partition coarsely (e.g., `month` or `date` only if each partition holds >= 1–10 GB) or rely solely on Liquid Clustering.
- ❌ **Wrong:** Putting 25 nested `STRUCT` fields and wide JSON strings in columns 1–32 while leaving `tenant_id` and `order_date` at leaf column positions 40+.
  - Why it fails: Default `delta.dataSkippingNumIndexedCols = 32` counts leaf fields in nested structs! Columns past leaf 32 receive zero min/max statistics in `_delta_log`.
- ✅ **Right:** Place primary filter/join columns in the **first 32 leaf positions**, or explicitly configure `'delta.dataSkippingStatsColumns' = 'event_date,tenant_id,customer_id'`!
- ❌ **Wrong:** Setting `delta.targetFileSize` to `16 MB` across a 5 TB table or `4 GB` across a 50 GB table.
  - Why it fails: `16 MB` creates 300,000 files on 5 TB (bloating `_delta_log` and S3 API calls); `4 GB` on 50 GB creates only ~12 files, starving a 64-core cluster of parallel read tasks.
- ✅ **Right:** Target **128 MB – 512 MB** per Parquet file (or `64–128 MB` for <100 GB tables, `512 MB–1 GB` for >10 TB tables).

## When to Use & Comparisons

| Layout / Pruning Mechanism | Physical Directories? | Requires `OPTIMIZE`? | Best For | Key Weakness |
| :--- | :--- | :--- | :--- | :--- |
| **Hive `PARTITIONED BY`** | Yes (`dt=.../`) | Yes (within each dir) | Hard physical isolation (GDPR region delete, `DROP PARTITION` lifecycle) | Rigid forever; over-partitioning causes small-file explosion |
| **Data Skipping (`_delta_log` stats)** | No | Only effective if clustered/sorted | Automatic zero-footer skipping on first 32 cols | Useless (`0%` skip) on randomly unsorted files |
| **Liquid Clustering (`CLUSTER BY`)** | No (flat table root) | Yes (incremental `OPTIMIZE`) | Nearly all new tables (multi-column pruning + skew resistance) | Requires Delta Lake 3.1+ / modern reader/writer support |

**Decision Rules of Thumb:**
- Start new tables **without `PARTITIONED BY`**—use **`CLUSTER BY (col1, col2)`** (Liquid Clustering) plus Data Skipping.
- Only add `PARTITIONED BY` when partitions exceed **1–10 GB each** AND you need physical directory boundaries (e.g., `country` for data residency or fast `DELETE WHERE dt < ...` metadata-only purges).
- Audit `delta.dataSkippingStatsColumns` on any table with >32 leaf columns so Data Skipping tracks your `WHERE` predicates instead of wide JSON strings.

## Key Takeaways

- Delta **Data Skipping** reads per-file `minValues`, `maxValues`, and `nullCount` from `_delta_log` (`add.stats`)—pruning non-matching files without opening Parquet footers.
- Data Skipping only indexes the **first 32 leaf columns** by default (`dataSkippingNumIndexedCols`); override with **`dataSkippingStatsColumns`** on wide tables.
- Over-partitioning (<1 GB per partition or >10,000 partitions) traps data in tiny files that `OPTIMIZE` cannot compact across partition directories.
- Keep target Parquet file sizes between **128 MB and 512 MB** (up to 1 GB on >10 TB tables) and never wrap filtered columns in SQL functions (`CAST`, `YEAR`, arithmetic) that block pushdown.
- Data Skipping is only as tight as your physical data layout—pair it with **Liquid Clustering** or **Z-ORDER** so `[min, max]` bounds don't span the entire domain in every file.
