---
id: sf-05-copy-into-stages-validation
moduleId: sf-mod-3
order: 1
title: COPY INTO, Internal/External Stages & Validation Modes
estimatedMinutes: 15
tags: [COPY INTO, Stages, Data Loading, VALIDATION_MODE, ON_ERROR]
---

## High-Throughput Bulk Loading and Unloading with `COPY INTO`

Getting raw CSV, JSON, Parquet, or Avro files from cloud object storage (Amazon S3, Google Cloud Storage, or Azure Blob) into Snowflake tables cleanly, idempotently, and at high throughput is the entry point of nearly every analytical pipeline. Using single-row `INSERT` statements over JDBC/ODBC is orders of magnitude too slow for gigabytes or terabytes of raw data.

Snowflake's **`COPY INTO <table>`** command is its high-throughput bulk loader. It leverages your active Virtual Warehouse's worker threads to stream, decompress, parse, and convert staged files into encrypted columnar micro-partitions in parallel. Crucially, Snowflake tracks the cryptographic content hash of every loaded file in per-table metadata for **64 days**—meaning re-running the exact same `COPY INTO` job skips already-loaded files automatically without duplicating rows.

Equally important are `COPY INTO`'s pre-flight **Validation Modes**, row-level **Error Handling** (`ON_ERROR`), and its reverse operation—**unloading** Snowflake query results back to S3/GCS/Azure as partitioned Parquet or CSV files.

## Parallel Execution, File Sizing & 64-Day Load History Deduplication

When you run `COPY INTO target_table FROM @my_stage/prefix/`, Cloud Services first lists matching files in the stage (filtered optionally by `PATTERN = '.*2026_03.*\.parquet'` or an explicit `FILES = ('a.parquet', 'b.parquet')` list). It then checks the target table's **64-day load history** (`LOAD_HISTORY` metadata) and discards any file whose path + ETag/MD5 checksum was already loaded within the last 64 days.

```diagram title="Bulk Loading & Unloading Lifecycle with COPY INTO"
[S3 / GCS / Azure] ─▶ [External Stage] ─▶ [Check 64-Day Load History]
                                                  │
     ┌────────────────────────────────────────────┴─────────────┐
     ▼ (VALIDATION_MODE set)                                    ▼ (Load)
[Dry-Run Parse Only]                              [Parallel WH Readers]
 Returns errors/rows;                              Reads 100-250MB files
 0 rows inserted                                   Writes Micro-Parts
```

Next, Snowflake distributes the remaining files across all threads of your Virtual Warehouse (`8` threads per node—so a `SMALL` warehouse with 2 nodes runs 16 parallel file readers). Because parallelism operates primarily **at the file boundary** (though large uncompressed/splittable files can be split, compressed single streams like gzipped JSON are single-threaded per file), file sizing makes or breaks throughput:
- **Optimal size:** **100 MB to 250 MB compressed** per file keeps all warehouse threads saturated evenly without drowning Cloud Services in file-listing overhead.
- **Too small (< 5 MB):** Thousands of tiny files waste compilation time checking metadata and create poorly packed micro-partitions.
- **Too large (> 5 GB single `.csv.gz`):** One warehouse thread grinds away parsing the massive gzip stream while the other 15 threads sit completely idle.

What happens after 64 days? Snowflake expires older load metadata (or if a file's contents change, its checksum changes). For long-lived stages holding years of files, never rely solely on scanning the entire root bucket forever—either partition paths by date (`@stage/orders/2026/03/01/`), move processed files, or filter via `PATTERN`. And avoid `FORCE = TRUE` in scheduled jobs because it bypasses the 64-day dedup guard and reloads everything.

## Validation Modes, Error Policies & Schema Transformations

Before writing millions of rows, `COPY INTO` gives you surgical pre-flight checks and runtime error policies:

| Option | Values / Syntax | Exact Behavior & Production Guidance |
|---|---|---|
| `VALIDATION_MODE` | `'RETURN_ERRORS'` \| `'RETURN_ALL_ERRORS'` \| `'RETURN_10_ROWS'` | **Dry-run only:** parses files using your `FILE_FORMAT` and inserts **zero rows**. Note: fails if `COPY` includes a `SELECT` transformation subquery! |
| `ON_ERROR` | `'ABORT_STATEMENT'` (default for bulk) \| `'CONTINUE'` \| `'SKIP_FILE'` \| `'SKIP_FILE_10'` \| `'SKIP_FILE_5%'` | `'ABORT_STATEMENT'` rolls back the entire command on 1 bad row. `'CONTINUE'` loads valid rows and skips malformed rows. `'SKIP_FILE_5%'` skips a file if >5% of its rows fail |
| `MATCH_BY_COLUMN_NAME` | `'CASE_INSENSITIVE'` \| `'CASE_SENSITIVE'` \| `'NONE'` | Maps Parquet/Avro/JSON keys directly to target table columns by name instead of ordinal position—essential for resilient schema evolution |
| `INCLUDE_METADATA` | `INCLUDE_METADATA = (load_file = METADATA$FILENAME)` | Injects file lineage (`METADATA$FILENAME`, `METADATA$FILE_ROW_NUMBER`, `METADATA$FILE_LAST_MODIFIED`) even when using `MATCH_BY_COLUMN_NAME` |
| `TRUNCATECOLUMNS` | `TRUE` \| `FALSE` | Silently trims strings exceeding target `VARCHAR(N)` length instead of failing; prefer `VARCHAR` (default 16 MB) or explicit `SUBSTR` in Bronze |
| `PURGE` | `TRUE` \| `FALSE` | Permanently deletes staged files immediately after successful load; use only on transient dropboxes where raw replay isn't needed |

When you load with `ON_ERROR = 'CONTINUE'`, how do you inspect the rejected rows afterward? Run Snowflake's **`VALIDATE()`** table function immediately in the same session:
```sql reference="Snowflake Audit SQL"
SELECT * FROM TABLE(VALIDATE(ANALYTICS_DB.RAW.RAW_ORDERS, JOB_ID => '_last'));
```
This returns every failed row's exact line number, column name, file name, and error message so you can route bad records to a dead-letter audit table.

## Unloading Data (`COPY INTO @stage FROM ...`)

The exact same `COPY INTO` keyword works in reverse to export query results to cloud object storage:
- `COPY INTO @my_stage/exports/2026-03-01/ FROM (SELECT ...)` executes your `SELECT` in parallel across warehouse nodes and writes multiple compressed files (up to `MAX_FILE_SIZE`, default 16 MB, tunable up to 5 GB—commonly `268435456` for 256 MB Parquet chunks).
- `SINGLE = TRUE` forces output into one file (capped at 5 GB; kills parallel write speed, so reserve it only for small vendor drops).
- `HEADER = TRUE` writes column headers into CSV exports (`PARQUET` embeds schema natively).
- `OVERWRITE = TRUE` replaces existing files under that prefix (default is `FALSE`, which fails if target files already exist).

## Worked Examples

Look at `copy_history` from `copy_audit` modeling Snowflake's `COPY_HISTORY` load telemetry:

| table_name | file_name | status | row_count | row_parsed | error_count | first_error_message |
|---|---|---|---|---|---|---|
| RAW_ORDERS | orders_20260301_01.parquet | LOADED | 50000 | 50000 | 0 | NULL |
| RAW_ORDERS | orders_20260301_02.parquet | PARTIALLY_LOADED | 49850 | 50000 | 150 | Numeric value 'N/A' is not recognized |
| RAW_ORDERS | orders_20260301_03.parquet | LOAD_FAILED | 0 | 12000 | 12000 | JSON parsing error at line 1 |
| RAW_EVENTS | events_20260301_01.json.gz | LOADED | 120000 | 120000 | 0 | NULL |

**Example 1: Basic — dry-run validation and bulk `COPY INTO` with lineage metadata**

```sql reference="Snowflake SQL"
-- Step 1: Dry-run check without inserting rows (no SELECT transform allowed here)
COPY INTO ANALYTICS_DB.RAW.RAW_ORDERS_TYPED
  FROM @ANALYTICS_DB.RAW.S3_ORDERS_STAGE/2026/03/01/
  FILE_FORMAT = (TYPE = 'PARQUET')
  MATCH_BY_COLUMN_NAME = CASE_INSENSITIVE
  VALIDATION_MODE = 'RETURN_ERRORS';

-- Step 2: Production load capturing filename, row number, and VARIANT payload
COPY INTO ANALYTICS_DB.RAW.RAW_ORDERS (file_name, file_row_num, loaded_at, payload)
  FROM (
    SELECT METADATA$FILENAME, METADATA$FILE_ROW_NUMBER, CURRENT_TIMESTAMP(), $1
    FROM @ANALYTICS_DB.RAW.S3_ORDERS_STAGE/2026/03/01/
  )
  FILE_FORMAT = (TYPE = 'JSON')
  ON_ERROR = 'CONTINUE';
```

**Step-by-step trace:**
1. Step 1 executes `VALIDATION_MODE = 'RETURN_ERRORS'` on `RAW_ORDERS_TYPED`. Snowflake reads the Parquet schemas and rows, checks column mapping via `MATCH_BY_COLUMN_NAME = CASE_INSENSITIVE`, reports any type/parse errors, and commits **zero rows** and **zero 64-day load history entries** (so the subsequent real load still picks up those files).
2. Step 2 uses a `COPY` transformation subquery (`FROM (SELECT ... FROM @stage)`) to attach `METADATA$FILENAME` and `METADATA$FILE_ROW_NUMBER` alongside `$1` (the parsed JSON `VARIANT` row).
3. `ON_ERROR = 'CONTINUE'` ensures a single malformed JSON line doesn't abort 50,000 valid orders; valid rows commit while error counts populate `COPY_HISTORY` (`PARTIALLY_LOADED`) for Step 3 alerting.

**Example 2: Practical — auditing partial and failed loads in `COPY_HISTORY`**

```sql runnable="snowflake" dataset="copy_audit"
SELECT
  table_name,
  file_name,
  status,
  row_count,
  error_count,
  ROUND(100.0 * error_count / NULLIF(row_parsed, 0), 2) AS error_pct,
  NVL(first_error_message, 'NONE') AS error_detail
FROM copy_history
WHERE status <> 'LOADED'
ORDER BY error_pct DESC, file_name;
```

**Expected output:**

| table_name | file_name | status | row_count | error_count | error_pct | error_detail |
|---|---|---|---|---|---|---|
| RAW_ORDERS | orders_20260301_03.parquet | LOAD_FAILED | 0 | 12000 | 100.0 | JSON parsing error at line 1 |
| RAW_ORDERS | orders_20260301_02.parquet | PARTIALLY_LOADED | 49850 | 150 | 0.3 | Numeric value 'N/A' is not recognized |

**Step-by-step trace:**
1. `WHERE status <> 'LOADED'` excludes healthy files (`orders_20260301_01.parquet` and `events_20260301_01.json.gz`).
2. `NULLIF(row_parsed, 0)` prevents division by zero if a completely unreadable file logged `row_parsed = 0`.
3. `orders_20260301_03.parquet` failed on line 1 (`12,000` of `12,000` rows = `100.0%`, status `LOAD_FAILED`), pointing to a format mismatch (JSON payload dropped with a `.parquet` extension or corrupt header).
4. `orders_20260301_02.parquet` loaded `49,850` rows and skipped `150` rows (`0.3%` error rate, status `PARTIALLY_LOADED`) because a numeric column contained `'N/A'`. Notice an important subtlety: **a `PARTIALLY_LOADED` file IS recorded in the 64-day load history**—re-running `COPY INTO` will *not* reprocess those 150 failed rows unless you fix the file and pass `FILES = (...)` with `FORCE = TRUE` (or load into a staging table).

**Example 3: Edge case — unloading partitioned Parquet slices cleanly**

```sql reference="Snowflake SQL"
COPY INTO @ANALYTICS_DB.RAW.S3_ORDERS_STAGE/exports/daily_orders/2026_03_01/
  FROM (
    SELECT order_id, customer_id, total_usd
    FROM ANALYTICS_DB.GOLD.FACT_ORDERS
    WHERE order_date = DATE '2026-03-01'
  )
  FILE_FORMAT = (TYPE = 'PARQUET' COMPRESSION = 'SNAPPY')
  MAX_FILE_SIZE = 268435456
  HEADER = TRUE
  OVERWRITE = TRUE;
```

**Step-by-step trace:**
1. Using a date-partitioned export prefix (`/2026_03_01/`) combined with `OVERWRITE = TRUE` makes re-runs idempotent for that day without wiping other days' exports.
2. `MAX_FILE_SIZE = 268435456` (256 MB) ensures downstream Spark/DuckDB/Trino consumers receive well-sized Snappy-compressed Parquet parts rather than hundreds of tiny 16 MB defaults.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Scheduling `COPY INTO raw_tbl FROM @s3_stage/ FORCE = TRUE;` in a daily Airflow DAG because an engineer saw a stale file once—`FORCE = TRUE` ignores the 64-day load log and duplicates every row in the bucket on every run!
- ✅ **Right:** Never put `FORCE = TRUE` in automated pipelines. Rely on the 64-day checksum log combined with date-scoped prefixes (`@s3_stage/2026/03/01/`), and reserve `FORCE = TRUE` strictly for manual one-off recovery after `TRUNCATE`.
- ❌ **Wrong:** Dumping 50,000 tiny 20 KB JSON files or one giant 12 GB `.csv.gz` file into a stage and expecting an `XLARGE` warehouse to load it fast.
- ✅ **Right:** Compact or split upstream extracts into **100–250 MB compressed** files (`.parquet` or `.json.gz`) so all warehouse threads read concurrently without metadata bottlenecks.
- ❌ **Wrong:** Using `ON_ERROR = 'CONTINUE'` silently with no `COPY_HISTORY` monitoring or `VALIDATE()` audit—dropped bad rows vanish unnoticed until finance reconciliations fail weeks later.
- ✅ **Right:** Alert on any `COPY_HISTORY` row where `status <> 'LOADED'` or `error_count > 0`, and capture rejected records via `TABLE(VALIDATE(tbl, JOB_ID => '_last'))`.

## When to Use & Comparisons

| Ingestion Mechanism | Compute Engine | Typical Latency | Deduplication Window | Best Workload Fit |
|---|---|---|---|---|
| **`COPY INTO` (Batch)** | User-managed Virtual Warehouse | Scheduled (minutes to hours) | **64 days** per table | Scheduled bulk drops, backfills, 100–250 MB files, complex `COPY` transforms |
| **`Snowpipe` (Auto-Ingest)** | Serverless Snowflake compute | ~1–2 minutes after file arrives | **14 days** per pipe | Continuous micro-batches of 100–250 MB files triggered by S3/GCS/Azure events |
| **`Snowpipe Streaming`** | Serverless channel API | ~1–5 seconds end-to-end | Offset tokens (exact-once) | High-frequency Kafka topics & CDC event streams without intermediate files |

**Production Rules of Thumb:**
- If files arrive once an hour or once a day in bulk, `COPY INTO` on a dedicated `INGEST_WH` (`AUTO_SUSPEND = 60`) is usually cheaper and simpler than Snowpipe.
- Always load raw JSON/Parquet into a Bronze `VARIANT` column alongside `METADATA$FILENAME` and `CURRENT_TIMESTAMP()` first, then parse/cast into Silver so schema surprises never block raw ingestion.

## Key Takeaways

- `COPY INTO` parallelizes across Virtual Warehouse threads by file—target **100–250 MB compressed** files for maximum throughput.
- Snowflake tracks loaded file hashes for **64 days** per table to prevent duplicate loads automatically; never use `FORCE = TRUE` in scheduled jobs.
- Use `VALIDATION_MODE = 'RETURN_ERRORS'` for zero-write dry runs, `ON_ERROR` (`ABORT_STATEMENT`, `CONTINUE`, `SKIP_FILE_n%`) for fault tolerance, and `VALIDATE(tbl, JOB_ID => '_last')` to audit rejected rows.
- `MATCH_BY_COLUMN_NAME = CASE_INSENSITIVE` plus `INCLUDE_METADATA` makes Parquet/Avro ingestion resilient to column reordering and upstream additions.
- `COPY INTO @stage FROM (SELECT ...)` unloads results in parallel; tune `MAX_FILE_SIZE` (e.g., 256 MB) and `OVERWRITE = TRUE` for clean downstream data exchange.
