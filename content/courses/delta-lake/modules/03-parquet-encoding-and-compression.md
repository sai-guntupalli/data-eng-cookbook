---
id: dl-parquet-encoding-and-compression
moduleId: mod-1
order: 3
title: "Encoding & Compression (Dictionary, RLE, Bit-Packing, Snappy vs ZSTD)"
estimatedMinutes: 14
tags: [Parquet, Encoding, Dictionary, RLE, Bit-Packing, Snappy, ZSTD]
---

## Parquet's Two-Stage Pipeline: Type Encoding Then Compression

Engineers frequently treat Parquet **encoding** and **compression** as synonyms—for example, assuming `SNAPPY` or `ZSTD` does all the space-saving work. In reality, Parquet runs a strict **two-stage write pipeline** inside every 1 MB Page: first, **type-specific encoding** exploits semantic patterns in the column (repetition, narrow integer ranges, monotonic timestamps) to pack values into far fewer bits; second, a **general-purpose byte compressor** (`Snappy`, `ZSTD`, `LZ4`, or `GZIP`) compresses the already-encoded byte buffer.

### Production Storage Traps & Dictionary Fallback
Getting this pipeline right matters hugely in production: a poorly encoded `PLAIN + GZIP` table can consume 5x more S3 storage and 4x more CPU decompression time than an `RLE_DICTIONARY / DELTA_BINARY_PACKED + ZSTD` table holding the exact same data. Worse, if an unsorted column overflows Parquet's dictionary page threshold mid-file, Parquet silently drops back to `PLAIN` encoding—bloating storage unexpectedly even though `ZSTD` is turned on.

Understanding how Dictionary, RLE, Bit-Packing, and Delta encodings work alongside Snappy and ZSTD allows you to design schemas, sort orders, and codecs intentionally rather than by guesswork.

```diagram title="Parquet Two-Stage Page Write & Read Pipeline"
Write Path (per ~1 MB Page):
  Raw Values ─▶ [1. Type Encoding]       ─▶ [2. Codec]  ─▶ Page Bytes
  'US','US'      Dict + RLE / Bit-Pack/Delta  ZSTD/Snappy    on S3

Read Path (Projected Column):
  Page Bytes ─▶ [Codec Decompress] ─▶ [Vectorized Decode] ─▶ CPU Arrays
                                      (Filter directly on Dict IDs!)
```

## Stage 1: Core Parquet Encodings Under the Hood

1. **`PLAIN`:** Stores raw fixed-width or length-prefixed byte values back-to-back with zero structural reduction (`4` bytes per `INT32`, `4 + len` per `BYTE_ARRAY`). Used as the universal fallback for high-entropy columns (UUIDs, free-form JSON) or when a dictionary page fills up.
2. **`RLE_DICTIONARY` (Dictionary + RLE/Bit-Packing Hybrid):** Builds one **Dictionary Page** per Column Chunk mapping unique values to compact integer IDs (`0='US', 1='CA', 2='DE'`). The subsequent Data Pages store only those integer IDs using a hybrid of **Run-Length Encoding** (for repeated runs like `250 × 0`) and **Bit-Packing** (packing non-repeating IDs `0..2` into just 2 bits per value instead of 32 bits!). Even better: engines can evaluate `WHERE country = 'US'` by looking up `'US' -> 0` once in the Dictionary Page and filtering integer IDs directly without decoding strings.
3. **`RLE` / `BIT_PACKED`:** Used directly for booleans (1 bit per row), small bounded integers, and Dremel definition/repetition levels. A sequence of 8,000 `false` booleans shrinks to just a few bytes of `(run_length=8000, value=0)`.
4. **`DELTA_BINARY_PACKED` & `DELTA_BYTE_ARRAY`:** Designed for monotonic or clustered integers, epoch timestamps, and sorted strings with shared prefixes (such as URLs or hierarchical paths). Instead of storing `1741000000000`, `1741000000012`, `1741000000020` (24 bytes), `DELTA_BINARY_PACKED` stores the first base timestamp plus bit-packed deltas (`+12`, `+8`), shrinking 64-bit timestamps down to a few bits per row.

## Dictionary Page Limit & Silent Fallback to `PLAIN`

A crucial operational detail: Parquet builds one dictionary per **Column Chunk** (one column inside one Row Group) and caps the Dictionary Page size—typically **1 MB** (`parquet.dictionary.page.size`, default `1048576` bytes).
- If a 1M-row Row Group has 50,000 unique short strings (~700 KB total), the entire Column Chunk stays `RLE_DICTIONARY`.
- If the column contains 200,000 unique strings (~4 MB), the dictionary hits 1 MB after ~250,000 rows, **stops adding entries**, and silently switches all remaining Data Pages in that Row Group to `PLAIN` encoding!
- Sorting or clustering data (`ZORDER` or `CLUSTER BY`) before writing concentrates duplicate values within the same Row Groups, keeping distinct counts low per chunk and preventing dictionary fallback.

## Stage 2: Compression Codecs Compared (`NONE`, `SNAPPY`, `ZSTD`, `GZIP`, `LZ4`)

| Codec | Compression Ratio | Decompression Speed | Write CPU Cost | Best Production Role |
| :--- | :--- | :--- | :--- | :--- |
| **`NONE` (Uncompressed)** | `1.0x` | Fastest (memory bandwidth) | Zero | Temporary in-memory/NVMe shuffle; when `RLE_DICTIONARY` already hit 200x |
| **`LZ4` / `SNAPPY`** | Moderate (`~2–3x` on raw) | Very fast (~1.5–4 GB/s/core) | Very low | High-throughput streaming Bronze ingestion where writer CPU is the bottleneck |
| **`ZSTD` (Level 1–3)** | High (`~3.5–5x` on raw) | Fast (~1.2–3 GB/s/core) | Moderate | **Modern default** for Silver/Gold Delta tables on S3/ADLS/GCS (best $/TB + I/O) |
| **`GZIP`** | High (`~4x`) | Slow (`~300–500 MB/s/core`) | High | Legacy cold archives; avoid on interactive analytical tables |

Why does `ZSTD` dominate cloud lakehouses? On S3/ADLS, network transfer and HTTP latency are far more expensive than CPU cycles. At level 1–3, `ZSTD` compresses 30–40% tighter than `Snappy` while decompressing almost as fast—meaning queries finish faster because fewer bytes cross the S3 network wire.

## Worked Examples

Let's analyze `encoding_benchmarks` from `parquet_encoding_bench`, which benchmarks encodings and codecs across three realistic column profiles (`country_code`, `event_ts_ms`, and `payload_json`).

**Sample Input (`encoding_benchmarks`):**

| `col_profile` | `raw_mb` | `encoding` | `codec` | `encoded_mb` | `compressed_mb` | `read_mb_per_sec` |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `country_code (12 values, sorted)` | `400.0` | `RLE_DICTIONARY` | `NONE` | `1.2` | `1.2` | `4200.0` |
| `country_code (12 values, sorted)` | `400.0` | `RLE_DICTIONARY` | `SNAPPY` | `1.2` | `0.9` | `3900.0` |
| `country_code (12 values, sorted)` | `400.0` | `RLE_DICTIONARY` | `ZSTD` | `1.2` | `0.7` | `3600.0` |
| `event_ts_ms (monotonic)` | `800.0` | `PLAIN` | `SNAPPY` | `800.0` | `410.0` | `1400.0` |
| `event_ts_ms (monotonic)` | `800.0` | `DELTA_BINARY_PACKED` | `ZSTD` | `95.0` | `42.0` | `2800.0` |
| `payload_json (high entropy)` | `4000.0` | `PLAIN` | `SNAPPY` | `4000.0` | `1450.0` | `1800.0` |
| `payload_json (high entropy)` | `4000.0` | `PLAIN` | `ZSTD` | `4000.0` | `920.0` | `1500.0` |

**Example 1: Comparing Encoding vs Compression Gains Across Column Profiles**

*(Uses preloaded table `encoding_benchmarks` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="parquet_encoding_bench"
SELECT
  col_profile,
  encoding,
  codec,
  raw_mb,
  encoded_mb,
  compressed_mb,
  ROUND(raw_mb / compressed_mb, 1) AS total_ratio,
  read_mb_per_sec
FROM encoding_benchmarks
ORDER BY col_profile, total_ratio DESC;
```

**Expected Output:**

| `col_profile` | `encoding` | `codec` | `raw_mb` | `encoded_mb` | `compressed_mb` | `total_ratio` | `read_mb_per_sec` |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `country_code (12 values, sorted)` | `RLE_DICTIONARY` | `ZSTD` | `400.0` | `1.2` | `0.7` | `571.4` | `3600.0` |
| `country_code (12 values, sorted)` | `RLE_DICTIONARY` | `SNAPPY` | `400.0` | `1.2` | `0.9` | `444.4` | `3900.0` |
| `country_code (12 values, sorted)` | `RLE_DICTIONARY` | `NONE` | `400.0` | `1.2` | `1.2` | `333.3` | `4200.0` |
| `event_ts_ms (monotonic)` | `DELTA_BINARY_PACKED` | `ZSTD` | `800.0` | `95.0` | `42.0` | `19.0` | `2800.0` |
| `event_ts_ms (monotonic)` | `PLAIN` | `SNAPPY` | `800.0` | `800.0` | `410.0` | `2.0` | `1400.0` |
| `payload_json (high entropy)` | `PLAIN` | `ZSTD` | `4000.0` | `4000.0` | `920.0` | `4.3` | `1500.0` |
| `payload_json (high entropy)` | `PLAIN` | `SNAPPY` | `4000.0` | `4000.0` | `1450.0` | `2.8` | `1800.0` |

**Step-by-step trace:**
1. On `country_code`: **Stage 1 (`RLE_DICTIONARY`) alone** drops `400.0` MB to `1.2` MB (`333.3x`!), and Stage 2 (`ZSTD`) trims the remaining `1.2` MB to `0.7` MB (`571.4x`). Encoding delivered >99% of the savings.
2. On `event_ts_ms`: `PLAIN + SNAPPY` leaves `encoded_mb` at `800.0` MB and compresses only to `410.0` MB (`2.0x`) because raw 64-bit timestamps look noisy to Snappy's byte matcher. Switching to `DELTA_BINARY_PACKED + ZSTD` shrinks `encoded_mb` to `95.0` MB (`8.4x` from delta encoding) and `compressed_mb` to `42.0` MB (`19.0x` total) while **doubling** read throughput (`1400` → `2800 MB/s`) due to smaller bit-packed decoding buffers.
3. On `payload_json`: Neither Dictionary nor Delta can find structural patterns, so `encoded_mb` stays `4000.0` MB (`PLAIN`). Here **Stage 2 codec choice dominates**: `ZSTD` shrinks `1450.0` MB (`SNAPPY`) down to `920.0` MB—saving `530 MB` of S3 transfer per scan.

**Example 2: Configuring ZSTD Compression and Parquet Writer Properties (Reference)**

```python reference="PySpark Delta Write with ZSTD Compression"
# Configure ZSTD (modern Delta default on most engines) and tune dictionary/page behavior
spark.conf.set("spark.sql.parquet.compression.codec", "zstd")

(df.write
  .format("delta")
  .option("compression", "zstd")
  .save("s3://lakehouse/gold/clickstream"))
```

**Example 3: Edge Case — Encrypted, Pre-Compressed, or Random Hash Columns**

Suppose a table includes `token_sha256` or `encrypted_ssn_bytes`. Because cryptographic outputs have maximum entropy (~8 bits per byte), `RLE_DICTIONARY` overflows its 1 MB dictionary and falls back to `PLAIN`, and `ZSTD` at level 9 burns 5x more writer CPU to achieve a `1.01x` ratio (sometimes actually expanding the buffer by a few header bytes). For high-entropy cryptographic columns, avoid high ZSTD levels (`level 1–3` or `SNAPPY` is optimal) and keep those columns excluded from hot analytical projections.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Leaving legacy `GZIP` compression enabled on hot interactive Delta tables to "save maximum disk space."
  - Why it fails: `GZIP` decompresses 3–5x slower than `ZSTD` on modern CPUs, turning every analytical scan into a CPU bottleneck for only ~5–10% extra disk savings over ZSTD.
- ✅ **Right:** Standardize on **`ZSTD` (level 1–3)** for Silver and Gold Delta tables (default in modern Delta Lake / Spark) and **`SNAPPY` or `LZ4`** only for ultra-low-latency streaming Bronze writes if CPU is saturated.
- ❌ **Wrong:** Writing unsorted medium-cardinality columns (like `customer_id` with 200K distinct values across 10M rows) across random partitions, causing Parquet's 1 MB dictionary page to overflow into `PLAIN`.
  - Why it fails: Once a Column Chunk falls back to `PLAIN`, file sizes jump 3–10x and dictionary-encoded filter pushdown stops working.
- ✅ **Right:** Cluster or sort data (`CLUSTER BY` / `ZORDER BY` / `.sortWithinPartitions()`) on filterable dimensions so each Row Group contains fewer distinct values and stays inside `RLE_DICTIONARY`.
- ❌ **Wrong:** Using `parquet_mb` after `ZSTD` as the sole metric while ignoring `PLAIN` vs `DELTA_BINARY_PACKED` on timestamps/IDs.
  - Why it fails: Parquet v1 defaults in older writers sometimes disable `DELTA_BINARY_PACKED` for `INT64`, leaving 64-bit monotonic timestamps `PLAIN`-encoded and inflating both storage and scan CPU.
- ✅ **Right:** Inspect Parquet column chunk metadata (`parquet-tools` / `DESCRIBE` / metadata views) on critical fact tables to verify that enums use `RLE_DICTIONARY` and monotonic integers/timestamps use `DELTA_BINARY_PACKED` (Parquet v2 data pages or modern writers).

## When to Use & Comparisons

| Workload Profile | Recommended Codec | Key Encoding Enabler | Why |
| :--- | :--- | :--- | :--- |
| **Standard Silver / Gold Delta Tables** | **`ZSTD` (Level 1–3)** | Cluster/sort low-to-mid cardinality dims for `RLE_DICTIONARY` | Best cloud S3 storage cost + fast decompression speed |
| **High-Ingest Streaming Bronze** | **`SNAPPY` or `LZ4`** | Raw append; compact later with `OPTIMIZE` (which rewrites as `ZSTD`) | Minimizes streaming micro-batch write latency and executor CPU |
| **Cold Regulatory Archive (Queried 1x/year)** | **`ZSTD` (Level 6–9)** | Sort by primary date/entity key | Maximizes object-store savings without `GZIP`'s extreme slowness |
| **Already-Encrypted / Random Blobs** | **`SNAPPY` or `NONE`** | Separate into sidecar table if possible | Avoids wasting ZSTD CPU on incompressible ciphertext |

**Decision Rules of Thumb:**
- Never use `GZIP` on new Parquet/Delta tables; **`ZSTD`** strictly dominates `GZIP` on decompression speed at similar ratios.
- If **encoding** (`RLE_DICTIONARY` / `DELTA_BINARY_PACKED`) shrinks a column >20x, codec choice barely changes file size—optimize for fastest decompression (`ZSTD` level 1 or `SNAPPY`).
- If a table is dominated by `PLAIN` strings/JSON (`payload_json`), switching from `SNAPPY` to `ZSTD` immediately saves 30–40% of S3 storage and network scan volume.

## Key Takeaways

- Parquet compresses every ~1 MB Page in **two stages**: **Stage 1 (Type Encoding)** exploits column semantics (`RLE_DICTIONARY`, `RLE`, `BIT_PACKED`, `DELTA_BINARY_PACKED`); **Stage 2 (Codec)** compresses the encoded bytes (`Snappy`, `ZSTD`).
- **Stage 1 encoding** often produces 10x–300x reduction before compression even begins; **Stage 2 (`ZSTD`)** matters most on high-entropy `PLAIN` columns.
- If a Column Chunk's dictionary exceeds **~1 MB**, Parquet silently falls back to `PLAIN` encoding for the remainder of that Row Group—clustering repeated values together prevents fallback.
- **`ZSTD` (Level 1–3)** is the modern cloud Lakehouse default, cutting storage 30–40% beyond `Snappy` at near-Snappy read speeds.
- Match encoding to data shape: `RLE_DICTIONARY` for repeated strings/enums, `DELTA_BINARY_PACKED` for monotonic timestamps/IDs, and `PLAIN + ZSTD` for high-entropy text.
