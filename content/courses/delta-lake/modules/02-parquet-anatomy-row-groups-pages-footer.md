---
id: dl-parquet-anatomy-row-groups-pages-footer
moduleId: mod-1
order: 2
title: "Parquet Anatomy: Row Groups, Column Chunks, Pages & Footer Metadata"
estimatedMinutes: 15
tags: [Parquet, Row Groups, Column Chunks, Pages, Footer, Predicate Pushdown]
linkedChallengeIds: [delta-ch-1]
---

## How Parquet's Physical Hierarchy Enables Byte-Range Pruning

An Apache Parquet file is not a flat pile of column arrays—it is a strict, three-level physical hierarchy of **Row Groups**, **Column Chunks**, and **Pages**, anchored by a binary Thrift **Footer** at the tail of the file. Every analytical query engine (Spark, DuckDB, Trino, Snowflake) exploits this layout to skip 90%+ of a file's bytes without ever downloading them from cloud object storage.

### The Granularity Tradeoff: Giant vs. Tiny Row Groups
Consider why this hierarchy exists: if a 1 GB Parquet file stored an entire column in one giant 200 MB compressed block, a query looking for `tenant_id = 650` would have to download and decompress all 200 MB just to inspect one row, and writers would need gigabytes of RAM to buffer the whole file before flushing. Conversely, if the file sliced rows into 10,000 tiny 100 KB groups, the metadata footer would swell to tens of megabytes and S3 would drown in tiny HTTP `GET` requests.

Understanding how **Row Groups**, **Column Chunks**, **Pages**, **v2 Page Indexes**, and **Footer seeks** interact gives you direct control over read latency, S3 API request costs, and executor memory usage in every Delta Lake table.

```diagram title="Apache Parquet Physical File Layout & Reverse Read Path"
[PAR1] (4-byte magic header)
 ├── Row Group 0 (e.g., 128 MB / 1M rows)
 │    ├── Chunk: event_date ──▶ [Dict Page][Data Page 0][Data Page 1]
 │    └── Chunk: tenant_id  ──▶ [Dict Page][Data Page 0][Data Page 1]
 ├── Row Group 1 (e.g., 128 MB / 1M rows)
 │    └── ...
 ├── ColumnIndex + OffsetIndex (v2 Page-level min/max + offsets)
 └── [Thrift FileMetaData Footer] + [Footer Len (4B LE)] + [PAR1]
      ▲
      └── Read backwards: 1) GET tail 64KB -> 2) Prune -> 3) Seek
```

## The Three-Level Hierarchy: Row Groups, Column Chunks, and Pages

1. **Row Group (Horizontal Partition, ~128 MB target):** A Row Group buffers a horizontal slice of rows (typically 512K–1M rows, or `parquet.block.size = 128 MB`) in memory, transposes them into columns, and flushes them together. It is the **unit of parallel task splitting** (one Spark or Trino task can process Row Group 0 while another processes Row Group 1) and the primary **unit of min/max statistics**.
2. **Column Chunk (Vertical Slice within a Row Group):** Every Row Group contains exactly one contiguous Column Chunk per schema leaf column. Its byte offset, compressed size, uncompressed size, encoding list, compression codec, and `Statistics` (`min`, `max`, `null_count`) are recorded in the Footer.
3. **Page (Atomic Encoding & Compression Unit, ~1 MB target):** A Column Chunk is subdivided into Pages—typically a **Dictionary Page** (if dictionary encoding is active) followed by **Data Pages** (`parquet.page.size = 1 MB`). A Page is the smallest unit of decompression and decoding: to read a single value inside a Data Page, the engine must decompress that ~1 MB Page.

## Why Parquet Reads Backwards: Footer Seek Costs on S3

Why does Parquet place its metadata Footer at the **end** of the file instead of the header? Because writers stream Column Chunks sequentially to disk or S3 without knowing final compressed byte offsets or `min`/`max` statistics until all Row Groups finish writing. Placing `FileMetaData` at the tail lets writers append in a single sequential pass.

When a reader opens a Parquet file on S3/ADLS/GCS, it pays **footer seek latency**:
1. **Tail Read (1st HTTP `GET`):** The engine requests the last ~64 KB (or `HEAD` for file length, then `GET` last 8 bytes for `footer_len + 'PAR1'`, followed by `GET` of the full footer if larger than 64 KB). Large schemas with 1,000+ columns or thousands of tiny Row Groups inflate the Footer to multiple megabytes, forcing two round-trip HTTP `GET`s before reading a single data byte.
2. **Column Projection & Row-Group Pruning:** Using `FileMetaData`, the engine discards non-matching Row Groups (`min`/`max`/`null_count`) and resolves byte offsets only for surviving `SELECT`/`WHERE` Column Chunks.
3. **Coalesced Range Reads:** Good readers merge nearby surviving Column Chunk byte ranges (e.g., separated by <1 MB) into a single S3 range `GET` to amortize per-request HTTP latency (~10–30 ms on S3).

## Parquet v2 Page Indexes (`ColumnIndex` & `OffsetIndex`)

In classic Parquet v1, a query filtering `WHERE tenant_id = 650` inside a 128 MB Row Group spanning `tenant_id` `[400..950]` had to download and decompress **all** Data Pages in that Column Chunk because statistics only existed at the Row Group level.

Parquet **Page Indexes** (written near the footer by modern Spark, DuckDB, and Delta engines) store:
- **`ColumnIndex`:** `min_values`, `max_values`, `null_counts`, and boundary order (`ASCENDING`/`DESCENDING`/`UNORDERED`) for **every ~1 MB Data Page**.
- **`OffsetIndex`:** Exact file byte offset and first row index of each Data Page.

When a filter matches only Page 1 out of 4 Pages in a Column Chunk, the engine skips Pages 0, 2, and 3 without transferring or decompressing them—and uses `OffsetIndex` row ranges to skip corresponding Pages in the *other* projected columns (`event_date`, `amount`) of the same Row Group!

## Subtle Semantics: Truncated Stats, All-NULL Groups, and `IS NULL`

| Metadata Field | Pruning Rule for `col = X` | Pruning Rule for `col IS NULL` | Edge-Case Trap |
| :--- | :--- | :--- | :--- |
| **`min` / `max`** | Skip if `X < min` OR `X > max` | Ignored (check `null_count`) | Floating-point `-0.0` vs `+0.0` or `NaN` can invalidate `min`/`max` in older writers |
| **`null_count`** | Skip if `null_count == row_count` (all NULLs) | Skip if `null_count == 0` | Some legacy writers omit `null_count`; planner must assume nulls may exist |
| **String Truncation** | Strings often truncated (e.g., to 16 or 64 chars) | N/A | Prefix matches work, but exact long UUIDs may overlap truncated `[min, max]` |
| **Bloom Filters** | Bitset test per Row Group (`mightContain(X)`) | N/A | Essential when `min`/`max` spans everything (e.g., random `user_id` or `uuid`) |

## Worked Examples

Let's inspect `parquet_anatomy_stats`, which contains 5 Row Groups across 3 Parquet files (`parquet_row_groups`) and 4 v2 Pages inside `part-002.parquet` (`parquet_page_index`).

**Sample Input (`parquet_row_groups`):**

| `file_id` | `rg_id` | `row_count` | `compressed_mb` | `min_event_date` | `max_event_date` | `min_tenant_id` | `max_tenant_id` | `null_count_tenant` |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `part-000.parquet` | `0` | `1000000` | `124.0` | `2025-03-01` | `2025-03-03` | `100` | `499` | `0` |
| `part-000.parquet` | `1` | `1000000` | `128.0` | `2025-03-04` | `2025-03-06` | `500` | `999` | `0` |
| `part-001.parquet` | `0` | `1000000` | `126.0` | `2025-03-07` | `2025-03-09` | `100` | `1200` | `120` |
| `part-001.parquet` | `1` | `1000000` | `130.0` | `2025-03-10` | `2025-03-12` | `NULL` | `NULL` | `1000000` |
| `part-002.parquet` | `0` | `1000000` | `122.0` | `2025-03-10` | `2025-03-12` | `400` | `950` | `0` |

**Example 1: Row-Group Predicate Skipping (`event_date` + `tenant_id`)**

Suppose a query filters `WHERE event_date = '2025-03-11' AND tenant_id = 650`. Which Row Groups cannot be skipped by Footer statistics?

*(Uses preloaded table `parquet_row_groups` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="parquet_anatomy_stats"
SELECT
  file_id,
  rg_id,
  compressed_mb,
  min_event_date,
  max_event_date,
  min_tenant_id,
  max_tenant_id,
  null_count_tenant
FROM parquet_row_groups
WHERE max_event_date >= DATE '2025-03-11'
  AND min_event_date <= DATE '2025-03-11'
  AND min_tenant_id IS NOT NULL
  AND min_tenant_id <= 650
  AND max_tenant_id >= 650
ORDER BY file_id, rg_id;
```

**Expected Output:**

| `file_id` | `rg_id` | `compressed_mb` | `min_event_date` | `max_event_date` | `min_tenant_id` | `max_tenant_id` | `null_count_tenant` |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `part-002.parquet` | `0` | `122.0` | `2025-03-10` | `2025-03-12` | `400` | `950` | `0` |

**Step-by-step trace:**
1. `part-000.parquet` (`rg 0` and `rg 1`) and `part-001.parquet` (`rg 0`) all have `max_event_date <= 2025-03-09`. They fail `max_event_date >= '2025-03-11'` and are pruned immediately via Footer metadata.
2. `part-001.parquet` (`rg 1`) passes the date bounds (`2025-03-10..2025-03-12`), **but** `min_tenant_id` and `max_tenant_id` are `NULL` because `null_count_tenant = 1,000,000` equals `row_count`. In SQL three-valued logic, `tenant_id = 650` can never evaluate to `TRUE` on an all-NULL Row Group, so `min_tenant_id IS NOT NULL` safely prunes it.
3. Only `part-002.parquet` (`rg 0`, `122.0 MB`) survives—eliminating 4 of 5 Row Groups (`508.0 MB` out of `630.0 MB` total) before any Data Page is touched.

**Example 2: Finer Pruning with the Parquet v2 Page Index**

Inside `part-002.parquet` (`rg 0`), the reader consults `ColumnIndex` and `OffsetIndex` (`parquet_page_index`) to skip individual 30.5 MB pages:

*(Uses preloaded table `parquet_page_index` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="parquet_anatomy_stats"
SELECT
  page_id,
  page_mb,
  min_event_date,
  max_event_date,
  min_tenant_id,
  max_tenant_id
FROM parquet_page_index
WHERE file_id = 'part-002.parquet'
  AND rg_id = 0
  AND max_event_date >= DATE '2025-03-11'
  AND min_event_date <= DATE '2025-03-11'
  AND min_tenant_id <= 650
  AND max_tenant_id >= 650;
```

**Expected Output:**

| `page_id` | `page_mb` | `min_event_date` | `max_event_date` | `min_tenant_id` | `max_tenant_id` |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `1` | `30.5` | `2025-03-11` | `2025-03-11` | `521` | `710` |

**Step-by-step trace:**
1. `page_id = 0` covers `2025-03-10` and tenants `400..520`—fails both predicates and is skipped.
2. `page_id = 1` covers `2025-03-11` and tenants `521..710`—overlaps both filters and is selected (`30.5 MB`).
3. `page_id = 2` (`711..840`) and `page_id = 3` (`841..950`) exceed `650` and are skipped—reducing I/O inside `part-002.parquet` by another **75%** (`122.0 MB` → `30.5 MB`).

**Example 3: Edge Case — `IS NULL` Predicates and Negative Filters**

If a query asks `WHERE tenant_id IS NULL`, engines invert their pruning logic and inspect `null_count_tenant > 0` instead of `min`/`max`:
- `part-000.parquet` (`rg 0`, `rg 1`) and `part-002.parquet` (`rg 0`) have `null_count_tenant = 0` and are skipped completely.
- `part-001.parquet` (`rg 0` with `120` nulls, `rg 1` with `1,000,000` nulls) must be scanned.
Conversely, a negative predicate like `WHERE tenant_id != 500` overlaps almost every `[min, max]` interval (`100..1200`), rendering Row-Group skipping ineffective unless a Row Group has `min = max = 500`.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Shrinking `parquet.block.size` (Row Group size) to 4 MB or 10,000 rows hoping to get sharper min/max skipping.
  - Why it fails: A 1 GB Parquet file with 250 Row Groups explodes the Thrift Footer size, forces multiple footer HTTP reads, degrades dictionary/ZSTD compression ratios across tiny chunks, and triggers hundreds of fragmented S3 range requests.
- ✅ **Right:** Keep Row Groups around **128 MB** (512K–1M rows) and rely on **Parquet v2 Page Indexes** (~1 MB pages) and **Delta Liquid Clustering / Z-ORDER** for sub-128 MB pruning.
- ❌ **Wrong:** Writing queries with expressions wrapped around filtered columns, such as `WHERE YEAR(event_date) = 2025` or `WHERE CAST(tenant_id AS VARCHAR) = '650'`.
  - Why it fails: Predicate pushdown cannot evaluate arbitrary UDFs or casts against raw `[min, max]` column statistics, forcing a full scan of every Row Group.
- ✅ **Right:** Rewrite predicates as raw range comparisons on the stored column type (`WHERE event_date >= DATE '2025-01-01' AND event_date < DATE '2026-01-01'`).
- ❌ **Wrong:** Expecting Row-Group `min`/`max` stats to prune unsorted high-cardinality columns (like random `UUID`s or hashed `user_id`s).
  - Why it fails: Every 1M-row Row Group will contain at least one very small UUID (`0000...`) and one very large UUID (`ffff...`), making `[min, max]` span the entire domain in every single file.
- ✅ **Right:** Sort/cluster by the lookup key, or enable **Parquet/Delta Bloom Filters** on point-lookup columns (`uuid`, `order_id`).

## When to Use & Comparisons

| Pruning Layer | Granularity | Metadata Location | Network Cost to Check | Best For |
| :--- | :--- | :--- | :--- | :--- |
| **Delta Log Stats** | Per Parquet file (128 MB–1 GB) | `_delta_log/*.json` / checkpoint | Zero Parquet footer reads for pruned files | Eliminating whole files at query planning time |
| **Parquet Row Group** | ~128 MB horizontal slice | Parquet Footer (`FileMetaData`) | 1 tail `GET` (~64 KB) per surviving file | Skipping large blocks inside multi-RG files |
| **Parquet v2 Page Index** | ~1 MB Data Page | Parquet `ColumnIndex`/`OffsetIndex` | 1 extra small `GET` near footer | Sub-Row-Group skipping on sorted/clustered columns |
| **Parquet Bloom Filter** | Per Row Group | Parquet sidecar / Footer offset | Small bitset `GET` (KBs per RG) | Exact equality (`=`, `IN`) on unsorted IDs/UUIDs |

**Decision Rules of Thumb:**
- Keep **1–4 Row Groups per Delta Parquet file** (e.g., 128 MB Row Group inside a 128 MB–512 MB file) so Spark/Trino can parallelize intra-file reads without bloating footers.
- Never drop `parquet.page.size` below 64 KB; **1 MB** is the optimal balance between Page Index skipping and compression ratio.
- Rely on **Delta `_delta_log` stats** for file-level pruning first—remember that skipping a file in `_delta_log` saves even the 64 KB S3 Footer `GET`.

## Key Takeaways

- Parquet files have a three-level structure—**Row Groups** (~128 MB), **Column Chunks** (one per column per RG), and **Pages** (~1 MB)—with a Thrift **Footer** at the very end.
- Engines read Parquet **backwards** via HTTP byte-range `GET` requests, inspecting the Footer first to resolve projected column offsets and prune non-matching Row Groups.
- **Parquet v2 Page Indexes** (`ColumnIndex` + `OffsetIndex`) push `min`/`max` pruning down to individual 1 MB Pages without decompressing skipped pages.
- Pruning checks both `[min, max]` bounds and `null_count` (pruning all-NULL groups for `col = X`, and zero-NULL groups for `col IS NULL`).
- Avoid tiny Row Groups and column-wrapping expressions (`LOWER(col)`, `CAST(col)`), both of which silently defeat Parquet's pruning architecture.
