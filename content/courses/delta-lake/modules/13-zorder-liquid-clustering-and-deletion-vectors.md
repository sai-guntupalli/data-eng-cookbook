---
id: dl-zorder-liquid-clustering-and-deletion-vectors
moduleId: mod-6
order: 2
title: "Z-Ordering vs Liquid Clustering & Deletion Vectors (MoR in Delta)"
estimatedMinutes: 16
tags: [Z-ORDER, Liquid Clustering, Deletion Vectors, Merge-on-Read, Hilbert Curve]
linkedChallengeIds: [delta-ch-5]
---

## Adaptive Data Clustering & Merge-on-Read Deletion Vectors

For years, Delta engineers faced two painful tradeoffs: rigid `PARTITIONED BY` + `ZORDER BY` required full partition rewrites on new batches, and Copy-on-Write (CoW) rewrote entire 256 MB Parquet files just to delete 12 rows.

> **Key Idea:** **Liquid Clustering** eliminates rigid partition keys and non-incremental rewrites, while **Deletion Vectors** replace 256 MB file rewrites with tiny 4 KB row-level bitmaps.

Two architectural breakthroughs solved both bottlenecks:

1. **Liquid Clustering (`CLUSTER BY`):** Replaced Hive directories and `ZORDER BY` with incremental **Hilbert curve** clustering whose keys evolve without rewriting historical data.
2. **Deletion Vectors (DVs):** Brought **Merge-on-Read (MoR)** to Delta—recording deleted row positions in a 4 KB Roaring Bitmap instead of rewriting entire Parquet files.

```diagram title="Z-ORDER vs Liquid Clustering & Deletion Vectors (MoR)"
1. Clustering Evolution:
   Classic Z-ORDER:  Partitioned + non-incremental Z-curve
   Liquid Clustering: Flat table + incremental Hilbert + key evolution!

2. Write Mode on DELETE / UPDATE / MERGE (12 rows in 256 MB file):
   Copy-on-Write (CoW):     Read 256 MB ─▶ Rewrite 255.9 MB new Parquet
   Deletion Vectors (MoR):  Write 4 KB Roaring Bitmap (.bin) ─▶ Done!
```

## Space-Filling Curves: Z-Order vs Liquid Clustering (Hilbert Curve)

Why not simply `ORDER BY (event_date, tenant_id)`? A linear lexicographical sort prioritizes `event_date` 100% and `tenant_id` 0% across distinct dates—so a query filtering `WHERE tenant_id = 750` (across 30 dates) still scans every single file!

**Space-filling curves** map 2D/3D/4D coordinates `(event_date, tenant_id)` onto a 1D file-ordering line while keeping multi-dimensional neighbors close together:

- **Z-Ordering (`OPTIMIZE t ZORDER BY (col1, col2)`):** Interleaves binary bits of normalized column values (`Z`-shaped jumps). **Limitations:** (1) It must operate inside fixed `PARTITIONED BY` boundaries; (2) it is **not incremental**—running `OPTIMIZE ZORDER` repeatedly inside an active partition tends to rewrite previously Z-ordered files; (3) you cannot change clustering columns cleanly without re-clustering everything; (4) `Z`-jumps occasionally jump far across space.
- **Liquid Clustering (`CLUSTER BY (col1, col2)`):** Uses a **Hilbert space-filling curve** (superior spatial locality with zero big diagonal jumps) and replaces `PARTITIONED BY` completely:
  - **Incremental by design:** `_delta_log` (`domainMetadata`) tracks which files belong to already-clustered Hilbert Zcubes. Running `OPTIMIZE t` skips well-clustered files and compacts only newly ingested or unclustered files!
  - **Zero-rewrite key evolution:** `ALTER TABLE t CLUSTER BY (new_col1, new_col2)` updates metadata instantly—future `OPTIMIZE` runs cluster new data by the new keys without rewriting terabytes of old Parquet files.
  - **Skew resilience:** Liquid Clustering targets balanced file sizes (~128–512 MB) rather than forcing all `US` rows into one giant skewed partition file.

## Deletion Vectors (Merge-on-Read in Delta Lake)

Classic Delta used **Copy-on-Write (CoW)**, rewriting every touched Parquet file on `DELETE`, `UPDATE`, or `MERGE`. Turning on **`'delta.enableDeletionVectors' = 'true'`** (Reader 3 / Writer 7) shifts writes to **Merge-on-Read (MoR)**:

1. **Write Path (Fast MoR):** Instead of rewriting a 256 MB Parquet file to remove 12 rows, Delta writes a compressed **Roaring Bitmap** (typically 4 KB, stored either inline in `_delta_log` or as a small `deletion_vector_<uuid>.bin` file alongside the table) mapping `row_idx -> is_deleted`. For `UPDATE` or `MERGE`, Delta marks old positions deleted in the bitmap and appends only the newly updated rows into a small new Parquet file.
2. **Read Path (Vectorized Masking):** Readers load the Roaring Bitmap into memory in microseconds and apply a vectorized row-index mask while decoding the original immutable Parquet file—skipping deleted rows cleanly.
3. **Compaction (`OPTIMIZE` / `REORG`):** Deletion Vectors accumulate over many small `MERGE`/`DELETE` commits. Running `OPTIMIZE` (OSS Delta & Databricks Runtime) or `REORG TABLE t APPLY (PURGE)` (Databricks Runtime & OSS Delta 3.0+ for targeted physical erasure) folds active DVs back into clean, compact Parquet files with zero deleted rows.

## Worked Examples

Let's inspect `delta_deletion_vectors` (`delete_write_cost`, `dv_base_rows`, and `dv_roaring_bitmap`).

**Sample Input (`delete_write_cost`, `dv_base_rows`, `dv_roaring_bitmap`):**

*`delete_write_cost`:* `Copy-on-Write (Rewrite)` (`base_file_mb = 256.0`, `rows_deleted = 12`, `bytes_written_mb = 255.9`) vs `Deletion Vectors (MoR)` (`base_file_mb = 256.0`, `rows_deleted = 12`, `bytes_written_mb = 0.004`).

*`dv_base_rows`:* `part-01.parquet` (`row_idx 0`: `ORD-101/$120`, `row_idx 1`: `ORD-102/$250`, `row_idx 2`: `ORD-103/$80`) and `part-02.parquet` (`row_idx 0`: `ORD-104/$410`, `row_idx 1`: `ORD-105/$95`).

*`dv_roaring_bitmap`:* `dv-aaa.bin` marks `part-01.parquet` `row_idx = 1` deleted; `dv-bbb.bin` marks `part-02.parquet` `row_idx = 0` deleted.

**Example 1: Comparing Copy-on-Write vs Deletion Vector Write Amplification**

*(Uses preloaded table `delete_write_cost` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="delta_deletion_vectors"
SELECT
  mode,
  base_file_mb,
  rows_deleted,
  bytes_written_mb,
  ROUND(base_file_mb / bytes_written_mb, 0) AS write_efficiency_x
FROM delete_write_cost
ORDER BY bytes_written_mb ASC;
```

**Expected Output:**

| `mode` | `base_file_mb` | `rows_deleted` | `bytes_written_mb` | `write_efficiency_x` |
| :--- | :--- | :--- | :--- | :--- |
| `Deletion Vectors (MoR)` | `256.0` | `12` | `0.004` | `64000.0` |
| `Copy-on-Write (Rewrite)` | `256.0` | `12` | `255.9` | `1.0` |

**Step-by-step trace:**

1. To delete `12` rows from a `256.0 MB` Parquet file, **Copy-on-Write** must download, decompress, filter, re-encode, re-compress, and upload **`255.9 MB`** (`write_efficiency_x = 1.0`).
2. **Deletion Vectors (MoR)** writes only a **`0.004 MB` (`4 KB`)** Roaring Bitmap recording those 12 integer row positions—achieving **`64,000x` lower write amplification**!

**Example 2: How Delta Reconciles Base Parquet Rows with a Deletion Vector on Read**

*(Uses preloaded table(s) `dv_base_rows`, `dv_roaring_bitmap` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="delta_deletion_vectors"
SELECT
  b.file_path,
  b.row_idx,
  b.order_id,
  b.amount_usd
FROM dv_base_rows b
LEFT JOIN dv_roaring_bitmap dv
  ON b.file_path = dv.data_file_path
 AND b.row_idx = dv.deleted_row_idx
WHERE dv.deleted_row_idx IS NULL
ORDER BY b.file_path, b.row_idx;
```

**Expected Output:**

| `file_path` | `row_idx` | `order_id` | `amount_usd` |
| :--- | :--- | :--- | :--- |
| `part-01.parquet` | `0` | `ORD-101` | `120.0` |
| `part-01.parquet` | `2` | `ORD-103` | `80.0` |
| `part-02.parquet` | `1` | `ORD-105` | `95.0` |

**Step-by-step trace:**

1. The `LEFT JOIN` matches each physical Parquet row `(file_path, row_idx)` against the active Roaring Bitmap entries in `dv_roaring_bitmap`.
2. `part-01.parquet` `row_idx = 1` (`ORD-102`) matches `dv-aaa.bin`, and `part-02.parquet` `row_idx = 0` (`ORD-104`) matches `dv-bbb.bin`—both get non-null `dv.deleted_row_idx` values.
3. `WHERE dv.deleted_row_idx IS NULL` filters out the bitmapped positions in flight, returning only live orders `ORD-101`, `ORD-103`, and `ORD-105` while leaving `part-01.parquet` and `part-02.parquet` untouched on S3.

**Example 3: Liquid Clustering DDL & Evolving Keys (Reference)**

```sql reference="Creating and Evolving a Liquid-Clustered Delta Table"
CREATE TABLE gold.events (
  event_id STRING,
  event_date DATE,
  tenant_id BIGINT,
  amount_usd DOUBLE
)
USING DELTA
CLUSTER BY (event_date, tenant_id)
TBLPROPERTIES ('delta.enableDeletionVectors' = 'true');

-- Incremental Hilbert clustering (skips already-clustered files!)
OPTIMIZE gold.events;

-- Change clustering keys later with ZERO historical rewrite!
ALTER TABLE gold.events CLUSTER BY (tenant_id, event_date);
```

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Trying to combine `PARTITIONED BY (dt)` and `CLUSTER BY (tenant_id)` on the same table, or stuffing 8 columns into `ZORDER BY` / `CLUSTER BY`.
  - Why it fails: Liquid Clustering replaces `PARTITIONED BY` (they are mutually exclusive in Delta), and space-filling curves lose locality rapidly past **3–4 columns** because each added dimension dilutes bit resolution per column!
- ✅ **Right:** Choose **1–4 high-selectivity filter/join columns** in `CLUSTER BY (...)` (ordered roughly by query frequency, though Hilbert handles symmetry well) with zero `PARTITIONED BY`.
- ❌ **Wrong:** Enabling Deletion Vectors on a GDPR-regulated table and assuming `DELETE FROM users WHERE id = 42` physically scrubbed the user's PII from S3.
  - Why it fails: Deletion Vectors only mask `row_idx = 42` in a `.bin` bitmap; the raw Parquet bytes for user 42 stay intact inside the base Parquet file until materialized!
- ✅ **Right:** Run `REORG TABLE users APPLY (PURGE)` followed by `VACUUM` whenever regulatory deletion requires physical byte erasure (and run periodic `OPTIMIZE` on high-churn DV tables so read-time bitmap filtering doesn't degrade).
- ❌ **Wrong:** Running `OPTIMIZE t ZORDER BY (col)` nightly on an entire multi-year partitioned table without a `WHERE` filter.
  - Why it fails: Because `ZORDER` is non-incremental, omitting `WHERE dt >= ...` rewrites years of already-sorted historical partitions every night!
- ✅ **Right:** Always scope `ZORDER BY` with `WHERE dt >= current_date() - 3`, or migrate to **Liquid Clustering** (`CLUSTER BY`) where `OPTIMIZE t` is automatically incremental!

## When to Use & Comparisons

| Feature | Copy-on-Write (`DVs=false`) + `ZORDER` | Liquid Clustering (`CLUSTER BY`) + Deletion Vectors (`MoR`) |
| :--- | :--- | :--- |
| **Small `DELETE`/`UPDATE`/`MERGE`** | Rewrites entire 128–256 MB Parquet files | Writes **4 KB Roaring Bitmap** (10x–50x faster writes) |
| **Compaction (`OPTIMIZE`)** | Non-incremental inside partitions | **Incremental** Hilbert clustering (skips clustered files) |
| **Changing clustering/partition keys** | Requires full table rewrite | **Instant metadata change** (`ALTER TABLE ... CLUSTER BY`) |
| **Legacy reader compatibility** | Universal (Reader `1`, Writer `2`) | Requires Reader `3` / Writer `7` (`deletionVectors`, `clustering`) |

> **OSS Delta Lake vs. Databricks Runtime:** `delta.autoOptimize.optimizeWrite` (OSS Delta 2.0+) and `delta.autoOptimize.autoCompact` (OSS Delta 3.1+) are disabled by default in OSS and must be enabled via `TBLPROPERTIES` or Spark conf, whereas Databricks Runtime / Unity Catalog manages them automatically via Predictive Optimization. `REORG TABLE ... APPLY (PURGE)` is supported in Databricks Runtime and OSS Delta 3.0+ (with `OPTIMIZE` also purging DVs during compaction).

**Decision Rules of Thumb:**

- Default all **new Delta tables** to **`CLUSTER BY (...)`** + **`delta.enableDeletionVectors = true`** (unless an external legacy reader requires Reader `1`/`2`).
- Keep `CLUSTER BY` to **<= 4 columns**—if you need point lookups on a 5th unsorted UUID column, add a **Bloom filter** instead.
- If a table has >20–30% deleted rows masked by Deletion Vectors, run **`OPTIMIZE`** (or `REORG ... APPLY (PURGE)`) to restore dense columnar scan efficiency.

## Key Takeaways

- **Liquid Clustering (`CLUSTER BY`)** replaces rigid `PARTITIONED BY` + `ZORDER BY` with incremental **Hilbert curve** clustering, skew-balanced file sizing, and zero-rewrite key evolution.
- Limit `CLUSTER BY` and `ZORDER BY` to **1–4 columns**; adding 6+ columns destroys multi-dimensional locality.
- **Deletion Vectors (DVs)** bring **Merge-on-Read (MoR)** to Delta Lake by recording deleted row indices in tiny **Roaring Bitmaps** instead of rewriting 256 MB Parquet files.
- DVs turn `DELETE`/`UPDATE`/`MERGE` into near-instant metadata+bitmap commits and unlock **Row-Level Concurrency** across overlapping writers.
- Remember to run **`OPTIMIZE`** periodically (and **`REORG TABLE ... APPLY (PURGE)` + `VACUUM`** for GDPR) to physically materialize Deletion Vectors back into clean Parquet files.
