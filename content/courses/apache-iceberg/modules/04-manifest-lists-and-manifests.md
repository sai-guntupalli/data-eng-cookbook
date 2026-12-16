---
id: ice-04-manifest-lists-and-manifests
moduleId: mod-2
order: 2
title: "Manifest Lists (Partition Bounds) & Manifest Files (Column Min/Max/Null Counts)"
estimatedMinutes: 15
tags: [Manifest List, Manifest File, Avro, Pruning, Column Stats]
linkedChallengeIds: [lh-ch-1]
---

## Two-Layer Avro Metadata: Manifest Lists and Manifest Files

If a production table holds `500,000` Parquet data files, storing all `500,000` paths and column statistics directly inside `metadata.json` would force every tiny 1-MB `INSERT` to rewrite a huge JSON file. Apache Iceberg avoids this bottleneck by splitting file tracking into two binary **Avro** layers beneath `metadata.json`: **Manifest Lists** and **Manifest Files**.

Think of a **Manifest List** (`snap-1003.avro`) as a library's aisle directory (*"Manifest `m-mar-a.avro` covers partitions `2025-03-01` through `2025-03-15`"*), and a **Manifest File** (`m-mar-a.avro`) as the detailed shelf index inside that aisle (*"File `d2.parquet` has `850,000` rows, `customer_id` between `100` and `499`, and `0` nulls"*). Crucially, when a new commit appends files into today's partition, all unchanged historical Manifest Files (`m-jan.avro`, `m-mar-a.avro`) are **reused by reference** inside the new Manifest List—so committing 10 new files only writes 1 tiny manifest instead of rewriting 499,990 existing entries!

## Layer 1: Manifest List (`snap-*.avro`)

Each Snapshot in `metadata.json` points to exactly **one Manifest List** Avro file. Every row inside a Manifest List describes **one Manifest File** belonging to that snapshot, carrying coarse metadata used for Level 1 pruning:
- **`manifest_path` & `manifest_length`:** S3/GCS path and byte size of the Manifest File.
- **`partition_spec_id`:** Which partition spec (`0`, `1`, ...) wrote the files inside that manifest.
- **`content`:** `0 = DATA` (manifests tracking Parquet/ORC data files) or `1 = DELETES` (manifests tracking v2 positional or equality delete files).
- **`added_files_count`, `existing_files_count`, `deleted_files_count`:** Quick inventory counters (plus `*_rows_count`) so planning knows whether a manifest introduces deletes or only holds live data.
- **`partitions` summary array:** Per-partition-field `lower_bound`, `upper_bound`, `contains_null`, and `contains_nan`. This is the secret behind fast Level 1 skipping—the planner inspects these bounds before downloading the Manifest File itself.

## Layer 2: Manifest File (`*.avro`)

Each Manifest File contains one row per **data file or delete file**, tracking three critical groups of fields:
- **Entry status & lineage:** `status` (`0 = EXISTING`, `1 = ADDED`, `2 = DELETED`), `snapshot_id`, and `sequence_number` (in v2, `ADDED` entries inherit the commit's sequence number when committed). Keeping `status = 'DELETED'` entries inside the manifest of the commit that removed them preserves exact diffing for incremental readers and `expire_snapshots`. Active readers always ignore `DELETED` rows.
- **File & partition identity:** `data_file.content` (`0 = DATA`, `1 = POSITION_DELETES`, `2 = EQUALITY_DELETES`), `file_path`, `file_format`, `partition` tuple, `record_count`, `file_size_in_bytes`, and `equality_ids` (for equality delete files).
- **Per-column statistics (keyed by `field_id`):** `value_counts`, `null_value_counts`, `nan_value_counts`, `lower_bounds`, and `upper_bounds`. Notice these maps are keyed by **integer `field_id`**, not column name—so column renames never invalidate historical manifest statistics!

```diagram title="Two-Layer Avro Manifest Hierarchy"
snap-1003.avro (Manifest List — 1 row per Manifest File)
  ├── m-jan.avro   [DATA, part: 2025-01-01..01-31]  (reused from v41!)
  ├── m-mar-a.avro [DATA, part: 2025-03-01..03-15]  (reused from v41!)
  └── m-mar-c.avro [DATA, part: 2025-03-11..03-11]  (new in v42!)
         │
         ▼
m-mar-a.avro (Manifest File — 1 row per Parquet Data/Delete File)
  ├── status=DELETED,  d1.parquet [cust_id: 100..999, nulls: 0]
  ├── status=ADDED,    d2.parquet [cust_id: 100..499, nulls: 0]
  └── status=EXISTING, d3.parquet [cust_id: 500..1200, nulls: 0]
```

## Subtle Column-Stat Semantics (Truncation, Wide Schemas, All-NULLs)

Three subtle rules govern manifest column stats in production:
1. **Default metric truncation:** By default (`write.metadata.metrics.default = truncate(16)`), string and binary `lower_bounds`/`upper_bounds` are truncated to 16 characters so huge URLs or JSON blobs do not bloat Avro manifests. (`lower_bound` truncates down; `upper_bound` increments the last character so inclusive range checks remain sound.)
2. **Wide-schema 100-column cap:** Iceberg collects stats only for the **first 100 leaf columns** by default (`write.metadata.metrics.max-inferred-column-defaults = 100`). Columns past position `100` receive `none` unless explicitly overridden with `'write.metadata.metrics.column.<col>' = 'truncate(16)'` or `'full'`.
3. **All-NULL files (`min IS NULL AND max IS NULL`):** When every row in a file has `customer_id IS NULL` (`null_value_counts == record_count`), `lower_bounds` and `upper_bounds` are omitted/`NULL`. A query with `WHERE customer_id = 700` safely **skips** that file because `null_value_counts == record_count` proves zero non-null values exist—whereas `WHERE customer_id IS NULL` **reads** it!

| Layer | Format | 1 Row Represents | Key Pruning & Accounting Fields |
|---|---|---|---|
| **Manifest List (`snap-*.avro`)** | Avro | 1 Manifest File | `content` (`DATA`/`DELETES`), `added/existing/deleted_files_count`, `partitions[].lower_bound` / `upper_bound` |
| **Manifest File (`*.avro`)** | Avro | 1 Data or Delete File | `status` (`ADDED`/`EXISTING`/`DELETED`), `partition`, `lower_bounds`, `upper_bounds`, `null_value_counts`, `nan_value_counts` |

## Worked Examples

Using `iceberg_metadata_tree` (`iceberg_manifest_lists` and `iceberg_manifests`), let's inspect both Avro layers for snapshot `1003`.

Sample input table `iceberg_manifest_lists` (filtered to `snap-1003.avro`):

| manifest_list_id | manifest_id | content_type | min_partition_dt | max_partition_dt | added_files_count | existing_files_count | deleted_files_count |
|---|---|---|---|---|---|---|---|
| `snap-1003.avro` | `m-jan.avro` | `DATA` | `2025-01-01` | `2025-01-31` | 0 | 40 | 0 |
| `snap-1003.avro` | `m-mar-a.avro` | `DATA` | `2025-03-01` | `2025-03-15` | 1 | 1 | 1 |
| `snap-1003.avro` | `m-mar-c.avro` | `DATA` | `2025-03-11` | `2025-03-11` | 2 | 0 | 0 |

**Example 1: Basic — inspecting the Manifest List for snapshot `1003`**

*(Uses preloaded table `iceberg_manifest_lists` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="iceberg_metadata_tree"
SELECT
  manifest_id,
  content_type,
  min_partition_dt,
  max_partition_dt,
  added_files_count,
  existing_files_count,
  deleted_files_count
FROM iceberg_manifest_lists
WHERE manifest_list_id = 'snap-1003.avro'
ORDER BY min_partition_dt;
```

*Expected output:* Three manifest entries (`m-jan.avro`, `m-mar-a.avro`, `m-mar-c.avro`), ordered by `min_partition_dt` (`2025-01-01`, `2025-03-01`, `2025-03-11`).

*Step-by-step trace:*
1. `WHERE manifest_list_id = 'snap-1003.avro'` selects only the Manifest List referenced by snapshot `1003`, ignoring `snap-1002.avro` rows.
2. `m-jan.avro` (`40` existing files, `0` added, `0` deleted) and `m-mar-a.avro` (`1` added, `1` existing, `1` deleted) appear unchanged—snapshot `1003` reused their Avro files by reference without rewriting them!
3. `m-mar-c.avro` (`2025-03-11`..`2025-03-11`, `added_files_count = 2`) is the lone new manifest created by snapshot `1003`.

*Why this output happened:* Snapshot `1003` (`snap-1003.avro`) references `3` manifests: `m-jan.avro` and `m-mar-a.avro` were **reused untouched** from snapshot `1002`, while `m-mar-c.avro` was newly written for the `2025-03-11` append (`added_files_count = 2`).

**Example 2: Practical pipeline case — inspecting file entries and column bounds inside Manifest Files**

*(Uses preloaded table `iceberg_manifests` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="iceberg_metadata_tree"
SELECT
  manifest_id,
  status,
  file_path,
  partition_dt,
  min_customer_id,
  max_customer_id,
  null_count_customer_id,
  record_count
FROM iceberg_manifests
WHERE manifest_id IN ('m-mar-a.avro', 'm-mar-c.avro')
ORDER BY manifest_id, file_path;
```

*Expected output:* Five file rows across `m-mar-a.avro` (`d1`, `d2`, `d3`) and `m-mar-c.avro` (`d5`, `d6`).

*Step-by-step trace:*
1. `WHERE manifest_id IN ('m-mar-a.avro', 'm-mar-c.avro')` simulates opening only the two March manifests (skipping `m-jan.avro`).
2. In `m-mar-a.avro`, `d1.parquet` carries `status = 'DELETED'` (`500,000` rows)—it remains recorded in `m-mar-a.avro` for snapshot `1002`'s diff history, so active readers filter it out. `d2.parquet` (`100..499`) and `d3.parquet` (`500..1200`) are active (`ADDED` / `EXISTING`).
3. In `m-mar-c.avro`, `d5.parquet` has `min_customer_id = NULL`, `max_customer_id = NULL`, and `null_count_customer_id = 210000` equal to `record_count = 210000`, proving every single row in `d5.parquet` has `customer_id IS NULL`. Meanwhile `d6.parquet` covers `[600, 850]` with `0` nulls.

*Why this output happened:* Inside `m-mar-a.avro`, `d1.parquet` has `status = 'DELETED'` so it is skipped for current reads. Inside `m-mar-c.avro`, `d5.parquet` has `min_customer_id = NULL`, `max_customer_id = NULL`, and `null_count_customer_id = 210000` (all rows are `NULL`—crucial for `WHERE customer_id = 700` pruning!).

**Example 3: Edge case — checking manifest health in Iceberg SQL**

```sql reference="Iceberg SQL"
-- Inspect manifest fragmentation and file counts in the active snapshot
SELECT
  path,
  length AS bytes,
  added_data_files_count,
  existing_data_files_count,
  deleted_data_files_count
FROM prod.orders.manifests
ORDER BY added_data_files_count DESC;
```

*Why this matters:* If `.manifests` returns thousands of tiny `< 100 KB` Avro files, planning slows down and you should run `CALL system.rewrite_manifests('prod.orders')`.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Treating `status = 'DELETED'` rows inside a manifest file as active files when building custom metadata audits, or failing to filter `content = 0` vs `1` in `.files` / `.manifests`.
- ✅ **Right:** Always exclude `status = 'DELETED'` for active table reads (note that Iceberg's `.files` metadata table already shows only active files, whereas `.entries` and raw Avro manifests include `DELETED` rows).
- ❌ **Wrong:** Assuming `min IS NULL AND max IS NULL` in a manifest means "statistics missing—must scan the file anyway" on an equality filter like `WHERE customer_id = 700`.
- ✅ **Right:** Compare `null_value_counts == record_count` (and check `write.metadata.metrics.column.<col>`): if all rows are `NULL`, skip the file on equality/range filters and only read it for `IS NULL` queries!
- ❌ **Wrong:** Putting a frequently filtered `tenant_id` or `trace_id` at column position `140` in a wide table and wondering why file pruning stopped working.
- ✅ **Right:** Explicitly enable `'write.metadata.metrics.column.trace_id' = 'truncate(16)'` (or `'full'`) because Iceberg stops inferring column stats past column `100` (`write.metadata.metrics.max-inferred-column-defaults = 100`).

## When to Use & Comparisons

| Question | Answered By | I/O Cost |
|---|---|---|
| Which date/partition ranges exist in this snapshot? | **Manifest List** (`snap-*.avro`) | 1 small Avro read per snapshot |
| Which exact Parquet files hold `customer_id = 650`? | **Manifest Files** (`*.avro`) | Reads only unpruned manifests |
| Which 1 MB Page inside a file holds `customer_id = 650`? | **Parquet Footer / Column Index** | Reads only unpruned Parquet files |

**Rule of thumb:** Tune `commit.manifest.target-size-bytes` (default `8 MB`) and keep `commit.manifest-merge.enabled = true` so Manifest Files stay large enough to minimize S3 `GET` round trips while remaining small enough for fast parallel reading by the coordinator.

## Key Takeaways

- Manifest Lists (`snap-*.avro`) hold one row per Manifest File with partition `lower_bound`/`upper_bound` and file counts for coarse manifest skipping.
- Manifest Files (`*.avro`) hold one row per Parquet data or delete file with `status` (`ADDED`/`EXISTING`/`DELETED`) and `field_id`-keyed `lower_bounds`, `upper_bounds`, `null_value_counts`, and `nan_value_counts`.
- Snapshots reuse unchanged Manifest Files by reference, keeping `INSERT` commits fast even on petabyte-scale tables.
- Iceberg caps automatic column stat collection at `100` columns and truncates string/binary bounds to `16` characters by default—override critical filter columns in `TBLPROPERTIES`.
- Always check `status <> 'DELETED'` and `null_value_counts == record_count` when analyzing manifest-level pruning.
