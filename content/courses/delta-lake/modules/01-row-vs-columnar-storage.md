---
id: dl-row-vs-columnar-storage
moduleId: mod-1
order: 1
title: Row-Oriented (CSV/Avro) vs Columnar (Parquet/ORC) Storage
estimatedMinutes: 14
tags: [Parquet, Columnar Storage, CSV, Avro, Column Projection]
---

## Physical Disk Transposition: Row-Oriented vs. Columnar Formats

Every storage format answers one fundamental question about how a two-dimensional table is laid out on a one-dimensional disk or object store: do you write all fields of row 1 before starting row 2, or do you write all values of column 1 before starting column 2? **Row-oriented formats**—such as CSV, JSON Lines, and Apache Avro—keep every attribute of a single record contiguous in memory and on disk. **Columnar formats**—such as Apache Parquet and Apache ORC—transpose the table into vertical stripes so every value of a single column sits side by side.

### The Cost of Wide-Table Scans on Row Storage
Consider a real-world production failure: a SaaS analytics team lands 40 TB of daily clickstream events on Amazon S3 as gzipped JSON Lines (`events.json.gz`), with 110 columns including a 2 KB nested `payload_json` debug blob. A nightly dashboard query only needs three columns (`SELECT event_date, country, SUM(amount_cents) FROM events GROUP BY 1, 2`), yet the query engine must download, gunzip, and tokenize all 40 TB just to extract three numbers per row—burning $2,000+ in compute and object-store egress per week.

In a modern Lakehouse built on Delta Lake, Parquet serves as the physical data layer while the transaction log coordinates table state. Mastering row-versus-columnar mechanics is the prerequisite for every downstream optimization: column pruning, compression ratios, vectorized execution, and file sizing all flow directly from this physical transposition.

```diagram title="Row-Oriented vs Columnar Disk Byte Layout"
Row-Oriented (CSV / JSON / Avro):
  0x00: [Row 1: date='03-01', ctry='US', amt=1200, payload={...}]
  0x9A: [Row 2: date='03-01', ctry='CA', amt=4500, payload={...}]
  ──▶ Query for (date, amt) MUST stream & skip over ctry + payload!

Columnar (Apache Parquet):
  0x00: [Col date:    '03-01', '03-01', ...]  ──▶ Range GET 1
  0x20: [Col ctry:    'US',    'CA',    ...]  ──▶ Skipped!
  0x40: [Col amt:     1200,    4500,    ...]  ──▶ Range GET 2
  0x60: [Col payload: {...},   {...},   ...]  ──▶ Skipped!
```

## Memory Hierarchy, Object-Store Range Requests, and Column Projection

Disks, SSDs, and cloud object stores (S3, ADLS Gen2, GCS) do not return individual fields inside a byte stream—they transfer contiguous byte ranges or blocks. In a row-oriented file, `amount_cents` for row 1 and `amount_cents` for row 2 are separated by every other column in row 1. Even if your SQL query never mentions `payload_json`, the reader must still transfer those bytes across the network, decompress the block, and parse field delimiters to locate where row 2 begins.

In Apache Parquet, the file footer records the exact starting byte offset and byte length of every column segment. When an engine runs `SELECT event_date, amount_cents FROM events`, its reader issues targeted HTTP `GET` byte-range requests solely for those two column byte ranges. Unselected columns—which routinely account for 80–95% of bytes in wide event tables—are never requested from S3, never enter network buffers, and never touch CPU decompression routines.

## Homogeneous Typing, Entropy, and Compression Amplification

Row-oriented compression (such as `events.csv.gz`) runs DEFLATE over a mixed stream of timestamps, country codes, integers, and free-form JSON strings. Because adjacent bytes belong to completely unrelated data types with different distributions, the compressor's sliding window quickly fills with heterogeneous patterns and achieves modest ratios (often 2.5x–4x).

Columnar layout places values of the **exact same physical type and domain** next to one another. A `country` column contains millions of `'US'`, `'CA'`, and `'DE'` strings in a row; an `event_date` column contains thousands of identical dates before incrementing by one. That structural uniformity unlocks type-aware encodings (dictionary mapping, run-length encoding, bit-packing, and delta encoding) *before* byte compression even runs—often shrinking low-cardinality columns by 50x–300x while keeping each column independently seekable.

## Vectorized Execution vs Row-by-Row Deserialization

| Execution Stage | Row-Oriented Engine Path | Columnar Vectorized Path (Parquet) |
| :--- | :--- | :--- |
| **Network / Disk I/O** | Full file scan across all columns | HTTP byte-range `GET` on projected columns only |
| **Decompression** | Entire mixed-type blocks unpacked | Only requested column pages unpacked |
| **Memory Representation** | Heap-allocated row objects (`Row`/`dict`), pointer chasing | Contiguous primitive arrays (e.g., 1,024–4,096 `INT64` values in L1/L2 CPU cache) |
| **CPU Evaluation** | Virtual function calls and type branching per row | Tight SIMD-friendly loops (`SUM`, filter bitmasks) with minimal branch misprediction |
| **Write Amplification** | Fast streaming append of single record | Requires buffering ~128 MB of rows in RAM to transpose into columns |

## Nested Schemas: Dremel Repetition and Definition Levels

A common misconception is that columnar formats only work for flat tables. Apache Parquet implements Google Dremel's **record shredding** algorithm using two small integer streams alongside each leaf column:
- **Definition level (`D`):** Tracks how many optional or repeated parent fields are actually defined (distinguishing a `NULL` leaf from an empty parent struct or missing optional array).
- **Repetition level (`R`):** Tracks at which nested list boundary a new value begins, letting Parquet reconstruct arbitrarily nested `STRUCT` and `ARRAY` schemas without duplicating parent keys or sacrificing column projection on `payload.user.id`.

## Worked Examples

Suppose `table_columns` in `parquet_io_sim` models a 100-million-row clickstream table with 7 columns (`raw_row_mb` is the uncompressed row-oriented footprint; `parquet_mb` is the encoded + ZSTD-compressed Parquet footprint; `is_selected` marks the 3 columns projected by an analytical query).

**Sample Input (`table_columns`):**

| `col_name` | `physical_type` | `distinct_count` | `is_sorted` | `raw_row_mb` | `encoding` | `parquet_mb` | `is_selected` |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `event_date` | `INT32` | `365` | `true` | `400.0` | `RLE_DICTIONARY` | `4.5` | `true` |
| `country` | `BYTE_ARRAY` | `42` | `true` | `600.0` | `RLE_DICTIONARY` | `5.2` | `true` |
| `event_type` | `BYTE_ARRAY` | `28` | `false` | `1200.0` | `RLE_DICTIONARY` | `72.0` | `false` |
| `user_id` | `INT64` | `15000000` | `false` | `800.0` | `DELTA_BINARY_PACKED` | `390.0` | `false` |
| `trace_uuid` | `BYTE_ARRAY` | `98000000` | `false` | `3600.0` | `PLAIN` | `2980.0` | `false` |
| `amount_cents` | `INT64` | `22000` | `false` | `800.0` | `BIT_PACKED` | `160.0` | `true` |
| `payload_json` | `BYTE_ARRAY` | `99000000` | `false` | `24000.0` | `PLAIN` | `7900.0` | `false` |

**Example 1: Computing Column Projection + Compression Savings**

*(Uses preloaded table `table_columns` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="parquet_io_sim"
SELECT
  ROUND(SUM(raw_row_mb), 1) AS full_row_scan_mb,
  ROUND(SUM(parquet_mb), 1) AS full_parquet_mb,
  ROUND(SUM(CASE WHEN is_selected THEN parquet_mb ELSE 0 END), 1) AS projected_scan_mb,
  ROUND(
    100.0 * (1 - SUM(CASE WHEN is_selected THEN parquet_mb ELSE 0 END) / SUM(raw_row_mb)),
    2
  ) AS total_io_reduction_pct
FROM table_columns;
```

**Expected Output:**

| `full_row_scan_mb` | `full_parquet_mb` | `projected_scan_mb` | `total_io_reduction_pct` |
| :--- | :--- | :--- | :--- |
| `31800.0` | `11511.7` | `169.7` | `99.47` |

**Step-by-step trace:**
1. `SUM(raw_row_mb)` sums all 7 columns (`400 + 600 + 1200 + 800 + 3600 + 800 + 24000`) to `31800.0` MB—the I/O required to scan an uncompressed row-oriented file even for a 3-column query.
2. `SUM(parquet_mb)` sums all 7 encoded/compressed columns to `11511.7` MB (`2.76x` smaller overall, dominated by `payload_json` and `trace_uuid`).
3. The `CASE WHEN is_selected THEN parquet_mb ELSE 0 END` filter simulates Parquet's footer byte-range projection: it includes only `event_date` (`4.5` MB), `country` (`5.2` MB), and `amount_cents` (`160.0` MB), totaling `169.7` MB while skipping `31630.3` MB of unselected columns.
4. `100.0 * (1 - 169.7 / 31800.0)` evaluates to `99.47%` total I/O reduction—meaning the analytical scan transfers less than `0.6%` of the raw row footprint.

**Example 2: Seeing Why Low-Cardinality and Sorted Columns Compress Best**

*(Uses preloaded table `table_columns` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="parquet_io_sim"
SELECT
  col_name,
  distinct_count,
  encoding,
  raw_row_mb,
  parquet_mb,
  ROUND(raw_row_mb / parquet_mb, 1) AS compression_ratio
FROM table_columns
ORDER BY compression_ratio DESC;
```

**Expected Output:**

| `col_name` | `distinct_count` | `encoding` | `raw_row_mb` | `parquet_mb` | `compression_ratio` |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `country` | `42` | `RLE_DICTIONARY` | `600.0` | `5.2` | `115.4` |
| `event_date` | `365` | `RLE_DICTIONARY` | `400.0` | `4.5` | `88.9` |
| `event_type` | `28` | `RLE_DICTIONARY` | `1200.0` | `72.0` | `16.7` |
| `amount_cents` | `22000` | `BIT_PACKED` | `800.0` | `160.0` | `5.0` |
| `payload_json` | `99000000` | `PLAIN` | `24000.0` | `7900.0` | `3.0` |
| `user_id` | `15000000` | `DELTA_BINARY_PACKED` | `800.0` | `390.0` | `2.1` |
| `trace_uuid` | `98000000` | `PLAIN` | `3600.0` | `2980.0` | `1.2` |

**Step-by-step trace:**
1. `country` (`42` distinct values) and `event_date` (`365` distinct values) are both marked `is_sorted = true`. Because identical values sit in long contiguous runs, `RLE_DICTIONARY` encodes each run as a single `(count, dictionary_id)` pair, hitting `115.4x` and `88.9x`.
2. Notice `event_type` has *fewer* distinct values (`28`) than `country` (`42`), yet compresses to `72.0` MB (`16.7x`) instead of `5.2` MB because `is_sorted = false`: random interleaving breaks long runs, forcing bit-packed dictionary IDs per row instead of multi-thousand-row RLE runs.
3. `trace_uuid` has `98M` nearly unique random strings (`PLAIN` encoding, high entropy), so ZSTD can only shave off `1.2x` (`3600.0` MB down to `2980.0` MB).

**Example 3: Edge Case — `SELECT *` and Single-Row Point Lookups**

Suppose a pipeline executes `SELECT * FROM events WHERE trace_uuid = '9f8a...'` on this table. Because every column is requested, Parquet must fetch byte ranges for all 7 column segments—including `payload_json` (`7,900` MB) and `trace_uuid` (`2,980` MB)—and reassemble all 100M row tuples in memory. Column projection drops from `99.47%` savings to `0%`, and CPU row-stitching overhead can actually make `SELECT *` slower than reading a row-oriented Avro file.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Running `SELECT *` in production Spark, Trino, or DuckDB pipelines, or landing raw analytical Bronze/Silver tables as `.csv.gz` / `.json.gz` on S3.
  - Why it fails: `SELECT *` disables column projection and forces full decompression of wide `STRING`/JSON blobs; `.csv.gz` cannot seek to columns at all and breaks on embedded newlines or unescaped quotes.
- ✅ **Right:** Store analytical tables in **Parquet** (managed by Delta Lake) and project only the exact columns needed (`SELECT event_date, country, amount_cents`), pushing wide JSON payloads into separate columns or downstream parsed structs.
- ❌ **Wrong:** Trying to write single Kafka events or OLTP mutations directly as one-row Parquet files in real time.
  - Why it fails: Every 1-row Parquet file carries schema footer overhead and destroys columnar compression, creating millions of tiny files that overwhelm object-store `LIST` and metadata replay.
- ✅ **Right:** Serialize individual streaming events with **Apache Avro or Protobuf** on Kafka/Kinesis, then micro-batch or stream-compact them into 128 MB–512 MB **Parquet/Delta** files for analytics.
- ❌ **Wrong:** Storing semi-structured blobs solely as one giant `STRING` column (`payload_json`) when downstream dashboards filter on 5 keys inside it (`payload.tenant_id`, `payload.plan`).
  - Why it fails: Extracting JSON fields at query time still forces reading and parsing the entire 7,900 MB `payload_json` column chunk.
- ✅ **Right:** Extract hot keys into native typed Parquet columns (or nested `STRUCT` columns), keeping Parquet's column projection effective down to individual sub-fields.

## When to Use & Comparisons

| Format | Physical Layout | Schema Embedded? | Compression & Projection | Best For | Weak At |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **CSV / JSON Lines** | Row (text) | No (CSV) / Repeated per row (JSON) | Whole-file gzip only; zero column projection | Ad-hoc human inspection, tiny legacy exports (<100 MB) | Type safety, storage cost, analytical scans |
| **Apache Avro** | Row (binary) | Yes (JSON header + schema registry ID) | Block-level Snappy/ZSTD; zero column projection | Kafka/Kinesis event streams, RPCs, full-record CDC transport | Selective column aggregations (`SUM` over 3 of 100 cols) |
| **Apache Parquet** | Columnar (binary) | Yes (binary Thrift footer) | Per-column encoding + Snappy/ZSTD; full column projection | Lakehouse tables (Delta/Iceberg), BI, ML feature scans | Single-row OLTP updates or 1-row streaming writes |
| **Apache ORC** | Columnar (binary) | Yes (binary Protobuf footer) | Per-column RLE/Dict + ZLIB/ZSTD; built-in bloom/stride indexes | Legacy Hive/Presto ACID workloads | Multi-engine open ecosystem breadth compared to Parquet |

**Decision Rules of Thumb:**
- Choose **Avro/Protobuf** while records are **in motion** (row-by-row event buses, <1 ms per-message serialization).
- Choose **Parquet (inside Delta Lake)** the moment data lands **at rest** for querying, whenever queries read fewer than ~50% of columns or aggregate across >10,000 rows.
- If a table is small (<100 MB) or read exclusively via `SELECT *`, file format choice barely matters—prioritize schema safety (`Avro` or `Delta/Parquet`) over CSV.

## Key Takeaways

- **Row formats** keep each record contiguous (fast to write and stream record-by-record); **columnar formats** keep each column contiguous (fast to scan and aggregate selectively).
- **Column projection** lets Parquet readers issue byte-range `GET` requests solely for referenced columns, routinely eliminating 80–99% of object-store I/O.
- **Homogeneous typing** places identical types side by side, enabling `RLE_DICTIONARY` and `DELTA_BINARY_PACKED` encodings to shrink columns 10x–100x *before* ZSTD compression runs.
- Sorting or clustering low-cardinality columns (`country`, `event_date`) dramatically multiplies RLE run lengths compared to unsorted columns (`event_type`).
- Never use `SELECT *` on wide analytical Parquet tables, and never serialize 1-row Parquet files directly from an event stream—bridge with Avro/Protobuf into micro-batched Parquet.
