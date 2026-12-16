---
id: sd-07-kappa-lambda-medallion
moduleId: mod-4
order: 7
title: "Kappa vs Lambda vs Lakehouse Medallion Architecture"
estimatedMinutes: 15
tags: [Lambda, Kappa, Medallion, Bronze, Silver, Gold, Lakehouse]
---

## Resolving the Freshness-vs-Correctness Tension Across Paradigms

For over a decade, data engineering teams wrestled with a painful architectural tension: fast streaming pipelines lacked historical completeness and late-data accuracy, while accurate nightly batch jobs ran hours behind business operations. **Lambda**, **Kappa**, and **Lakehouse Medallion** are the three foundational storage-and-compute paradigms designed to resolve that tradeoff.

Picking the wrong paradigm drains engineering capacity for years. A classic **Lambda** stack forces your team to build, test, and debug **two completely separate transformation codebases**—for example, a Flink Java job for the 5-minute speed view and a Spark SQL/dbt pipeline for the nightly batch view. Even tiny differences in session window boundaries, timezone truncation, or null handling create **semantic drift**, where yesterday's conversion rate mysteriously jumps by 4% at 7:00 AM when batch overwrites speed.

Each paradigm solves the freshness-versus-correctness tension by choosing where streaming and batch paths converge:

```diagram title="Lambda vs Kappa vs Unified Medallion"
Lambda:    Stream ─▶ Flink ─▶ Speed DB  ──┐
           Batch  ─▶ Spark ─▶ Batch WH  ──┴─▶ Merged View (Drift risk!)

Kappa:     Kafka (Replayable Log) ─▶ Single Stream Engine ─▶ Serving

Medallion: Ingest ─▶ [Bronze Raw] ─▶ [Silver Clean] ─▶ [Gold Marts]
```

## Lambda vs. Kappa Mechanics and Drift Modes

In **Lambda Architecture** (popularized before ACID lakehouses existed), incoming events fork immediately into a **Speed Layer** (streaming engine updating low-latency serving tables with approximate watermarks) and a **Batch Layer** (landing raw files to HDFS/S3 and recomputing exact views overnight). At read time, a **Serving Layer** stitches historical batch partitions with today's speed partition. While Lambda delivers low latency alongside full historical accuracy, maintaining two engines, two schemas, and two sets of business logic doubles operational cost and causes subtle morning metric jumps whenever late events excluded by the speed watermark get picked up by nightly batch.

**Kappa Architecture** eliminates the batch layer entirely: everything—live processing and historical backfills—flows through **one single streaming codebase** reading from an immutable, long-retention event log (Kafka with tiered storage or Apache Pulsar). To fix a bug or backfill a new metric, you spin up a second parallel streaming job reading from offset `0` into a `v2` serving table and cut consumers over atomically. Kappa works brilliantly for pure event-driven streams, though executing wide multi-table star-schema `JOIN`s across terabytes of historical state in a stream engine remains memory-heavy compared to batch columnar SQL.

## Unified Lakehouse Medallion Architecture (Bronze / Silver / Gold)

Modern open table formats (**Apache Iceberg**, **Delta Lake**, **Apache Hudi**) resolve the Lambda/Kappa trade-off by bringing ACID transactions, time travel, and incremental streaming reads directly onto cheap object storage (`S3`/`GCS`). In a **Unified Lakehouse Medallion** architecture, the *same* SQL/Spark/Flink codebase processes incremental micro-batches (every 1–15 minutes) and bounded historical `MERGE` backfills against one shared set of tables:

| Layer | Purpose | Storage Format & Write Mode | Compaction & Retention | Typical SLA |
|---|---|---|---|---|
| **Bronze (Raw)** | Exact, immutable source-of-truth capture + audit log | Append-only Parquet/Iceberg (`ingest_ts`, raw payload) | Light compaction; `1–7 years` (Tiered Hot->Cold) | Seconds – Minutes |
| **Silver (Cleansed)** | Deduplicated, schema-enforced, PII-tokenized, conformed entities | Iceberg/Delta (`MERGE` on PK + LSN, Zstd) | Async compaction to `256 MB` files; `2–3 years` | 1 – 15 Minutes |
| **Gold (Business Marts)** | Star-schema facts/dims, pre-aggregated KPIs, ML feature tables | Iceberg / Warehouse tables + Semantic Layer | Sorted/Z-ordered `256–512 MB` files; `3+ years` | 15 Min – Daily |

## Unifying Streaming Freshness with Batch Correctness

In a Unified Medallion lakehouse, you can avoid Lambda drift completely by combining **incremental micro-batches** with a **bounded late-arrival sweep**. During the day, a single Spark Structured Streaming or Flink job reads Bronze commits every 5 minutes and executes an idempotent `MERGE` into Silver (`event_date >= CURRENT_DATE - 2`). If a mobile device reconnects 36 hours late, its event lands in Bronze and is picked up cleanly by the *same* `MERGE` logic (or a scheduled nightly sweep covering `[D-7, D]`), updating Gold aggregates atomically with zero duplicate codebases.

Meanwhile, **asynchronous compaction** (`OPTIMIZE` / `rewrite_data_files`) runs out-of-band every few hours to coalesce 5-minute streaming commits into `256 MB` sorted Parquet files, followed by `expire_snapshots` so query performance stays fast without slowing ingestion.

## Worked Examples

Using `paradigm_slas` (`PARADIGM_BENCHMARKS`, `MEDALLION_LAYERS`), let's compare latency vs. monthly compute cost across paradigms and calculate multi-year Medallion storage footprints.

*(Uses preloaded fixture `paradigm_slas` — click **View Setup** to inspect `PARADIGM_BENCHMARKS` and `MEDALLION_LAYERS`.)*

Suppose `PARADIGM_BENCHMARKS` and `MEDALLION_LAYERS` contain:
- `PARADIGM_BENCHMARKS`: Hourly Batch (`trigger=60m, compute=14m, $1,850/mo`), Micro-Batch 5m (`trigger=5m, compute=2.5m, $4,100/mo`), Lambda Dual Path (`$8,900/mo`), Kappa Unified Stream (`$6,400/mo`).
- `MEDALLION_LAYERS`: `Bronze` (`425 GB/day`, ratio `1.0`, `365d`), `Silver` (`425 GB/day`, ratio `0.68`, `730d`), `Gold` (`425 GB/day`, ratio `0.12`, `1095d`).

**Example 1: Basic — comparing p99 freshness and cost across architectural modes**

```python runnable="python" dataset="paradigm_slas"
for row in PARADIGM_BENCHMARKS:
    print(f"{row['mode']:22s} | p99={row['p99_freshness_min']:>4}m | ${row['monthly_compute_usd']:>5}/mo | {row['replay_complexity']}")
```

*Expected printed output:*
- `Hourly Batch           | p99=  74m | $ 1850/mo | Low (single SQL DAG)`
- `Micro-Batch (5m)       | p99=   8m | $ 4100/mo | Low (unified Spark/Flink)`
- `Lambda (Dual Path)     | p99=   1m | $ 8900/mo | High (2 codebases)`
- `Kappa (Unified Stream) | p99=   1m | $ 6400/mo | Medium (Kafka/Iceberg replay)`

*Step-by-step trace:*
1. `Hourly Batch` pays only `$1,850/mo` because compute shuts down between hourly runs, yielding `p99 = 74m` worst-case freshness (`60m` trigger wait + `14m` execution time).
2. `Micro-Batch (5m)` achieves `8m` p99 freshness for `$4,100/mo` using one unified codebase—less than half the cost of Lambda (`$8,900/mo`).
3. `Lambda` reaches `1m` freshness but costs `$8,900/mo` (running *both* 24/7 Flink and nightly Spark batch) with `High (2 codebases)` replay complexity.
4. `Kappa` matches `1m` freshness at `$6,400/mo` by maintaining only a single unified stream pipeline.

**Example 2: Practical pipeline case — computing total Medallion multi-year storage**

```python runnable="python" dataset="paradigm_slas"
total_tb = 0.0
for layer in MEDALLION_LAYERS:
    layer_tb = (layer["daily_raw_gb"] * layer["compaction_ratio"] * layer["retention_days"]) / 1000.0
    total_tb += layer_tb
    print(f"{layer['layer']:6s}: {layer_tb:6.2f} TB (avg file {layer['avg_file_mb']} MB, {layer['retention_days']}d)")
print(f"Total Medallion Footprint: {total_tb:.2f} TB")
```

*Expected printed output:*
- `Bronze: 155.12 TB (avg file 32 MB, 365d)`
- `Silver: 210.97 TB (avg file 256 MB, 730d)`
- `Gold  :  55.85 TB (avg file 256 MB, 1095d)`
- `Total Medallion Footprint: 421.95 TB`

*Step-by-step trace:*
1. **Bronze:** `(425.0 * 1.0 * 365) / 1000 = 155.125 TB` (`155.12 TB`), stored with `32 MB` files across a `1`-year raw replay horizon.
2. **Silver:** Even though deduplication + Zstd compression trims daily size (`0.68x = 289 GB/day`), retaining `730` days (`2` years) brings Silver to `(425 * 0.68 * 730) / 1000 = 210.97 TB`, compacted to `256 MB` files for fast analytical scans.
3. **Gold:** Pre-aggregation shrinks daily growth to `0.12x` (`51 GB/day`), so `1,095` days (`3` years) takes just `55.85 TB`—demonstrating why Silver, not Gold, dominates lakehouse disk usage!

**Example 3: Edge case — why Lambda numbers shift at 7:00 AM**

```python reference="Lambda Drift Diagnosis"
# Flink speed layer: 10-minute event-time watermark (drops events arriving >10m late)
# Nightly Spark batch: processes full 24h partition including 2h-late mobile events
# Result: At 7:00 AM, yesterday's conversion funnel jumps +4.2% when batch overwrites speed!
# Fix: Unified Iceberg Medallion where one transform processes live stream + bounded 48h MERGE.
```

*Step-by-step trace:*
1. At `11:55 PM`, the Flink speed layer closes windows with a `10`-minute watermark, discarding mobile checkout events buffered on airplanes for `2` hours.
2. At `6:00 AM`, nightly Spark batch reads the full raw Bronze S3 partition (including the 2-hour-late mobile events) and overwrites yesterday's serving partition—causing a sudden `+4.2%` jump at `7:00 AM`.
3. Switching to a Unified Iceberg Medallion pipeline lets one codebase process live micro-batches while allowing late arrivals up to `48h` to `MERGE` smoothly into Silver/Gold continuously.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Proposing a full Lambda two-pipeline stack when 5-minute micro-batch freshness satisfies every downstream consumer.
  *Failure mechanic:* Doubles engineering headcount and compute cost (`$8,900/mo` vs. `$4,100/mo`) and guarantees morning reconciliation bugs from dual-codebase drift.
- ✅ **Right:** Use **Unified Lakehouse Medallion** (Iceberg/Delta) with one transform engine supporting both `5m` micro-batches and historical backfills, reserving pure streaming (Kappa/Flink) only for `< 5s` latency paths.
- ❌ **Wrong:** Skipping the Bronze raw layer and writing transformations directly over mutable Silver files (or overwriting Bronze in place).
  *Failure mechanic:* When a Silver transformation bug is discovered two months later, the original upstream payloads are gone or altered, making deterministic replay impossible without hammering source systems.
- ✅ **Right:** Keep **Bronze strictly append-only and immutable**, store conformed deduplicated entities in **Silver**, and serve business aggregates from **Gold**.
- ❌ **Wrong:** Letting 5-minute streaming writers append directly into Gold BI tables without asynchronous compaction or snapshot expiration.
  *Failure mechanic:* Within a week, Gold accumulates `100,000+` tiny Parquet files (`< 2 MB` each) and thousands of metadata manifests, degrading BI dashboards by `10x–50x`.
- ✅ **Right:** Schedule decoupled **asynchronous compaction** (`128–512 MB` target files) and periodic `expire_snapshots` maintenance on Silver and Gold Iceberg/Delta tables.

## When to Use & Comparisons

| Architecture | Best Fit | Operational Overhead | Avoid When |
|---|---|---|---|
| **Lambda** | Legacy stack requiring `<1s` view + complex multi-day batch joins | **High** (2 codebases, drift triage) | Starting greenfield (superseded by Unified Lakehouse) |
| **Kappa** | Event-driven microservices/telemetry with replayable Kafka tiered logs | **Medium** (1 streaming codebase + RocksDB state ops) | Workloads dominated by heavy multi-table SQL star-schema joins |
| **Unified Lakehouse Medallion** | 90% of modern analytics platforms (5m micro-batch + SQL backfills on Iceberg/Delta) | **Low–Medium** (1 SQL/Spark codebase + async compaction) | Sub-100ms OLTP request/response serving (pair with Redis/Pinot) |

**Rules of thumb:**
1. Default to **Unified Lakehouse Medallion** (`Bronze -> Silver -> Gold`) on Iceberg or Delta Lake unless an explicit `< 5s` operational SLA requires a separate streaming hot path (Flink -> Redis).
2. Always size Silver for the longest compaction/retention cost (`2–3 years`), and push raw Bronze older than `90–180` days into Warm/Cold object tiers rather than deleting replayability early.

## Key Takeaways

- **Lambda's structural flaw** is dual-codebase semantic drift; **Kappa** and **Unified Lakehouse Medallion** eliminate it by running one unified transform codebase.
- **Bronze** is your immutable replay safety net, **Silver** is your deduplicated/conformed entity layer (often the largest multi-year footprint), and **Gold** powers fast BI and ML consumption.
- Modern Iceberg/Delta lakehouses handle both `1–15 min` incremental streaming and `48h` late-arrival `MERGE` reconciliation on the exact same tables.
- Decouple frequent streaming commits from query speed using scheduled **asynchronous compaction** (`128–512 MB` files) and snapshot expiration.
- Do not build 24/7 dual-path Lambda complexity when `5`-minute micro-batch or hourly SQL satisfies the business decision cadence.
