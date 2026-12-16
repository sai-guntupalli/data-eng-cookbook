---
id: sf-06-snowpipe-vs-streaming
moduleId: sf-mod-3
order: 2
title: Snowpipe (Auto-Ingest SQS/Event) vs Snowpipe Streaming
estimatedMinutes: 15
tags: [Snowpipe, Snowpipe Streaming, Kafka, Serverless Ingestion]
---

## Serverless Continuous Ingestion: Snowpipe vs. Snowpipe Streaming

Scheduled `COPY INTO` jobs leave you stuck in an awkward tradeoff: poll an S3 bucket every 5 minutes and burn a 60-second Virtual Warehouse minimum charge even when zero files arrived, or run hourly batches and force analysts to wait 60 minutes for fresh data.

Snowflake eliminates polling with two **serverless continuous ingestion** architectures:
1. **Classic Snowpipe (`AUTO_INGEST`):** Listens to cloud object-store notifications (AWS SQS/SNS, Azure Event Grid, or GCP Pub/Sub) and executes a stored `COPY INTO` statement on Snowflake-managed serverless compute within ~1–2 minutes of a file landing.
2. **Snowpipe Streaming:** Bypasses staged files completely, letting applications and the Snowflake Kafka Connector push rows directly over persistent gRPC/HTTP channels into Snowflake micro-partitions in **1–5 seconds**.

Choosing the wrong option—specifically feeding thousands of tiny 10 KB files per minute into classic Snowpipe instead of Snowpipe Streaming—can inflate ingestion costs by **10x–50x** while fragmenting table storage.

## Classic Snowpipe (`AUTO_INGEST`) Internals & Pricing

A Pipe is a schema-level object wrapping a single `COPY INTO` statement. When `AUTO_INGEST = TRUE` is set on an external stage pipe, Snowflake provisions an internal cloud notification endpoint (such as an Amazon SQS queue ARN, visible via `SHOW PIPES` in the `notification_channel` column). You configure your S3 bucket, GCS bucket, or Azure Storage container to emit `ObjectCreated` events to that endpoint.

```diagram title="Classic Snowpipe vs Snowpipe Streaming Architecture"
[File Path]   App ─▶ S3 Put (100-250 MB) ─▶ SQS/EventGrid ─▶ Snowpipe
                     (14d dedup; 0.06 cr/1K files)           │ (~1-2m)
                                                             ▼
                                                       [Target Table]
                                                             ▲
[Stream Path] Kafka/App ─▶ Channel API (offset token) ───────┘ (~1-5s)
                           (NO staged files; consolidated partitions)
```

When an event arrives, Snowflake queues the file, runs serverless compute (no Virtual Warehouse required or billed), and records the file in the pipe's **14-day load history** (note: **14 days** for Snowpipe vs. **64 days** for manual `COPY INTO`).

Understanding **Snowpipe pricing** is critical:
- You pay for **serverless compute** used to parse and load files (billed per second based on core-seconds consumed), **PLUS**
- A **per-file management overhead of `0.06` credits per 1,000 files** queued and tracked.

If an upstream microservice dumps 20,000 tiny 20 KB JSON files per hour into S3, classic Snowpipe pays `20 * 0.06 = 1.20` credits/hour *just in file-tracking overhead* before parsing a single megabyte—and commits thousands of tiny, unprunable micro-partitions that slow down every downstream `SELECT`.

For operational recovery, two commands are indispensable:
- `SELECT SYSTEM$PIPE_STATUS('ANALYTICS_DB.RAW.ORDERS_PIPE');` returns real-time JSON showing `executionState` (`RUNNING` vs `PAUSED`), `pendingFileCount`, and `lastIngestedTimestamp`.
- `ALTER PIPE ANALYTICS_DB.RAW.ORDERS_PIPE REFRESH;` scans the stage prefix for files modified in the **last 7 days** that aren't in the pipe's 14-day load history (useful after repairing a broken SQS notification policy).

## Snowpipe Streaming (Channel API & Offset Tokens)

**Snowpipe Streaming** flips the ingestion model from *files* to *rows*. Using the Snowflake Ingest SDK (Java) or the **Snowflake Connector for Kafka** (with Snowpipe Streaming enabled), producers open named **channels** directly against a target Snowflake table and call `insertRows()` with an **offset token** (for example, `partition-3:offset-984120`).

How does Snowpipe Streaming deliver **1–5 second latency**, **exactly-once** semantics, and **lower cost** simultaneously?
1. **Zero intermediate object-store files:** Rows stream straight from Kafka/Java memory into Snowflake buffers over TLS—saving S3 PUT/LIST costs and removing the `0.06 credits / 1,000 files` surcharge completely.
2. **Automatic micro-partition consolidation:** Snowflake buffers incoming channel rows briefly (1–5s) and flushes **consolidated columnar micro-partitions** across channels sharing the table, avoiding tiny-file fragmentation.
3. **Channel offset tokens:** Snowflake stores the latest committed `offset_token` atomically with the micro-partition commit. If a Kafka worker crashes and replays messages, the producer checks `getLatestCommittedOffsetToken()` on the channel and skips already-committed offsets cleanly.
4. **Pricing:** Billed on serverless compute plus active **client-channel throughput** (and minimal per-channel time), which is dramatically cheaper than classic Snowpipe whenever upstream events arrive continuously rather than in 100–250 MB files.

## Comparing File & Stream Ingestion Capabilities

| Dimension | Classic Snowpipe (`AUTO_INGEST`) | Snowpipe Streaming (SDK / Kafka) |
|---|---|---|
| **Ingestion Unit** | Staged files (S3, GCS, Azure Blob) | Direct in-memory rowsets over channels |
| **End-to-End Latency** | ~1–2 minutes (event queue + batching) | **~1–5 seconds** |
| **Pricing Components** | Serverless compute + **`0.06` credits / 1,000 files** | Serverless compute + channel throughput (**zero per-file fee**) |
| **Deduplication Mechanism** | **14-day** pipe load history (file path/checksum) | Per-channel atomic **offset tokens** |
| **SQL Transforms During Load** | Full `COPY INTO` `SELECT` transformations (`$1`, `METADATA$FILENAME`, `PARSE_JSON`) | Direct column/VARIANT landing (use **Dynamic Tables** or **Streams + Tasks** downstream for transforms) |
| **Ideal Input Shape** | **100–250 MB compressed** files landed continuously | Continuous event streams (Kafka, CDC, IoT) with high event rate |

## Worked Examples

Look at `pipe_usage` from `copy_audit` modeling `SNOWFLAKE.ACCOUNT_USAGE.PIPE_USAGE_HISTORY`:

| pipe_name | start_time | credits_used | files_inserted | megabytes_inserted |
|---|---|---|---|---|
| ORDERS_PIPE | 2026-03-01 00:00:00 | 1.45 | 18000 | 320.0 |
| ORDERS_PIPE | 2026-03-01 01:00:00 | 1.52 | 19500 | 340.0 |
| EVENTS_PIPE | 2026-03-01 00:00:00 | 0.42 | 40 | 4800.0 |
| EVENTS_PIPE | 2026-03-01 01:00:00 | 0.40 | 38 | 4650.0 |

**Example 1: Basic — defining an `AUTO_INGEST` Pipe and wiring cloud events**

```sql reference="Snowflake DDL"
CREATE OR REPLACE PIPE ANALYTICS_DB.RAW.ORDERS_PIPE
  AUTO_INGEST = TRUE
AS
COPY INTO ANALYTICS_DB.RAW.RAW_ORDERS (file_name, loaded_at, payload)
FROM (
  SELECT METADATA$FILENAME, CURRENT_TIMESTAMP(), $1
  FROM @ANALYTICS_DB.RAW.S3_ORDERS_STAGE
)
FILE_FORMAT = (TYPE = 'JSON');

-- 1. Inspect the generated SQS ARN in the `notification_channel` column:
SHOW PIPES LIKE 'ORDERS_PIPE' IN SCHEMA ANALYTICS_DB.RAW;

-- 2. Check live queue health and pending file backlog:
SELECT SYSTEM$PIPE_STATUS('ANALYTICS_DB.RAW.ORDERS_PIPE');
```

**Step-by-step trace:**
1. `AUTO_INGEST = TRUE` binds the pipe to Snowflake's cloud event listener rather than requiring manual REST API `insertFiles` calls.
2. Notice the `COPY INTO` inside the pipe specifies **no warehouse**—Snowflake executes it entirely on serverless compute.
3. Running `SHOW PIPES` exposes the exact SQS ARN (or Azure/GCP subscription) to paste into your Terraform/S3 Event Notification rule (`s3:ObjectCreated:*` filtered to the stage prefix).
4. `SYSTEM$PIPE_STATUS(...)` lets on-call engineers confirm `executionState = "RUNNING"` and watch `pendingFileCount` drain without querying delayed `ACCOUNT_USAGE` views.

**Example 2: Practical — diagnosing small-file Snowpipe overhead in `PIPE_USAGE_HISTORY`**

```sql runnable="snowflake" dataset="copy_audit"
SELECT
  pipe_name,
  SUM(files_inserted) AS total_files,
  ROUND(SUM(megabytes_inserted), 1) AS total_mb,
  ROUND(SUM(megabytes_inserted) / NULLIF(SUM(files_inserted), 0), 3) AS avg_mb_per_file,
  ROUND(SUM(credits_used), 2) AS total_credits,
  ROUND(SUM(credits_used) / NULLIF(SUM(megabytes_inserted) / 1024.0, 0), 2) AS credits_per_gb
FROM pipe_usage
GROUP BY pipe_name
ORDER BY credits_per_gb DESC;
```

**Expected output:**

| pipe_name | total_files | total_mb | avg_mb_per_file | total_credits | credits_per_gb |
|---|---|---|---|---|---|
| ORDERS_PIPE | 37500 | 660.0 | 0.018 | 2.97 | 4.61 |
| EVENTS_PIPE | 78 | 9450.0 | 121.154 | 0.82 | 0.09 |

**Step-by-step trace:**
1. For `ORDERS_PIPE`, `SUM(files_inserted)` is `18,000 + 19,500 = 37,500` files totaling just `660.0` MB (`0.644` GB). Dividing `660.0 / 37500` yields an average file size of `0.018` MB (~18 KB!).
2. At `0.06` credits per 1,000 files, `37.5 * 0.06 = 2.25` of the `2.97` credits burned (`75.8%` of the bill!) went strictly to per-file overhead, driving unit cost to **`4.61` credits/GB**.
3. For `EVENTS_PIPE`, `78` well-compacted files (`~121.15` MB/file) loaded `9,450.0` MB (`9.23` GB) for only `0.82` credits—just **`0.09` credits/GB** (over **50x cheaper per GB** than `ORDERS_PIPE`).

**Example 3: Edge case — recovering missed files and tuning Kafka Snowpipe Streaming**

If an S3 bucket notification policy was accidentally overwritten for 6 hours, files landed silently without triggering `ORDERS_PIPE`. Running:
```sql reference="Snowflake Recovery SQL"
ALTER PIPE ANALYTICS_DB.RAW.ORDERS_PIPE REFRESH;
```
forces Snowpipe to list the stage and enqueue any unloaded files modified within the **last 7 days**, while still honoring the pipe's **14-day** deduplication log so already-loaded files are skipped cleanly. Note that `REFRESH` only looks back 7 days—if an outage lasted 2 weeks, you must run a manual `COPY INTO` for older prefixes.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Configuring Kafka Connect or Kinesis Firehose to flush S3 files every 5 seconds and ingesting 50,000 tiny files/hour through classic `AUTO_INGEST` Snowpipe.
- ✅ **Right:** Switch Kafka/event pipelines directly to **Snowpipe Streaming** (zero S3 files, zero per-file fee, 1–5s latency), or buffer Firehose/Spark batches to **100–250 MB compressed** files before landing in S3 for classic Snowpipe.
- ❌ **Wrong:** Assuming `ALTER PIPE ... REFRESH` recovers files from 3 months ago or relying on Snowpipe's 14-day history as an infinite dedup guard if files are rewritten/re-uploaded weeks later.
- ✅ **Right:** Remember Snowpipe deduplicates for **14 days** and `REFRESH` scans only the **last 7 days**; use `COPY INTO` with explicit date prefixes for historical backfills.
- ❌ **Wrong:** Dropping and recreating a pipe (`CREATE OR REPLACE PIPE`) in CI/CD deployments without updating cloud event subscriptions—recreating a pipe can reset its load history and alter pipe state.
- ✅ **Right:** Pause (`ALTER PIPE ... SET PIPE_EXECUTION_PAUSED = TRUE`), alter definitions carefully, and verify `SYSTEM$PIPE_STATUS(...)` in deployment checks.

## When to Use & Comparisons

| Scenario | Best Choice | Why |
|---|---|---|
| Upstream partner drops 150 MB Parquet files into S3 every 5–15 minutes | **Classic Snowpipe (`AUTO_INGEST`)** | Optimal file size keeps per-file overhead negligible (`~0.0004` credits/file) with 1–2m serverless latency |
| Kafka topic streaming 15,000 JSON events/sec with <5s SLA | **Snowpipe Streaming** | Eliminates S3 staging + `0.06/1K` file surcharge; achieves 1–5s latency and consolidated partitions |
| Once-nightly 500 GB batch dump at 02:00 UTC | **Scheduled `COPY INTO`** | Predictable Virtual Warehouse run with full SQL transformation & `VALIDATION_MODE` checks |

## Key Takeaways

- **Classic Snowpipe** is serverless, event-driven (`~1–2 min` latency), deduplicates for **14 days**, and charges compute **plus `0.06` credits per 1,000 files**.
- Small files (`< 10 MB`) destroy Snowpipe unit economics and fragment micro-partitions; compact to **100–250 MB** or switch to **Snowpipe Streaming**.
- **Snowpipe Streaming** writes rowsets directly over gRPC/HTTP channels with atomic **offset tokens**, achieving **1–5s latency**, zero per-file overhead, and consolidated micro-partitions.
- Monitor live pipes with `SYSTEM$PIPE_STATUS('pipe_name')`, audit costs in `PIPE_USAGE_HISTORY`, and recover missed recent files (<= 7 days) via `ALTER PIPE ... REFRESH`.
