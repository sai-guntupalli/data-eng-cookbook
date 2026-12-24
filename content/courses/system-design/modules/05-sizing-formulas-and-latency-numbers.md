---
id: sd-05-sizing-formulas-and-latency-numbers
moduleId: mod-3
order: 5
title: "Sizing Formulas & Latency Numbers Every DE Should Know"
estimatedMinutes: 18
tags: [Reference, Sizing Formulas, Latency Numbers, Kafka, Kinesis, Warehouse]
linkedChallengeIds: [sd-ch-1]
---

## Anchoring Capacity Reviews with Sizing Formulas and Hardware Latencies

Guessing hardware counts, partition counts, or latency budgets in interviews and capacity reviews signals guesswork rather than engineering rigor. Memorized sizing formulas and empirical latency numbers give every architecture box quantitative proof in under two minutes.

> **Key Idea:** Core formulas instantly answer whether a stream needs 2 Kafka partitions or 200, whether a 7-day Flink join needs NVMe-backed RocksDB instead of heap, and why 40,000 tiny S3 files stall dashboards for over a minute before scanning a single column.

This reference chapter consolidates **16 essential sizing formulas and latency/cost anchors** across:

- **Ingress & buffers:** Bandwidth, Kafka partitioning, and Kinesis shard limits.
- **Storage & state:** Columnar Parquet compression, file layout, and stateful stream memory.
- **Compute & FinOps:** Warehouse concurrency, hardware/network RTTs, and unit rates.

Paired with Lesson `3.2`'s 18 architecture and reliability patterns, it forms a complete **34-item architectural toolkit**. Every capacity calculation links four sequential stages: **input traffic rate** -> **streaming buffer/shard sizing** -> **columnar storage layout** -> **compute state & hardware latency**.

```diagram title="Capacity Math Chain Across Pipeline Layers"
[1. Ingress Rate]  ──▶ [2. Kafka Partitions / Kinesis Shards]
         │
         ▼
[3. Parquet Files] ──▶ [4. Warehouse Credits / RocksDB State / RTT]
```

## Ingress, Throughput & Streaming Buffer Formulas (Formulas 1–6)

Before provisioning brokers or consumer pods, convert business counts (`events/day`) into instantaneous byte and record rates, then map peak bursts onto Kafka or Kinesis physical limits:

1. **Seconds per Day (`86,400 s/day`):** Exact conversion constant `24 * 60 * 60 = 86,400`. In rapid whiteboard math, `~10^5` (`100,000`) gives a conservative 15% lower-bound shortcut for QPS, which you then sharpen with `86,400`.
2. **Average Ingress (`MB/s`):** `(events_per_day * raw_bytes_per_event) / 86,400 / 1,000,000`. Always use decimal SI (`1e6` for MB, `1e9` for GB, `1e12` for TB) to match cloud disk and network specs.
3. **Peak Ingress (`MB/s` & `EPS`):** `avg_rate * peak_multiplier`. Web/mobile traffic typically spikes `2x–5x` during daytime hours or flash sales; use `3x–4x` unless given an exact profile.
4. **Minimum Kafka Partitions:** `ceil(peak_mb_s / 10 MB/s)`. A single Kafka partition safely handles `~8–10 MB/s` of compressed batch throughput. Treat this formula as the **throughput floor**, then round up to match target consumer parallelism (e.g., `8–24` partitions) because increasing partition count later breaks key-hash ordering.
5. **Kafka Broker Disk (`TB`):** `(raw_tb_day * retention_days * RF) / 0.70`. Multiplying by `RF = 3` (Replication Factor 3) and dividing by `0.70` reserves 30% disk headroom so segment compaction and consumer lag spikes never fill broker volumes to 100%.
6. **AWS Kinesis Shards:** `max(ceil(peak_mb_s / 1.0), ceil(peak_eps / 1000))`. Kinesis imposes **two independent per-shard write caps**: `1 MB/s` bandwidth *and* `1,000 records/sec`. Small payloads (`< 1 KB`) hit the `1,000 records/sec` cap far earlier than bandwidth; client-side aggregation (`PutRecords` / KPL) reduces record-count pressure.

## Columnar Storage, State Memory & Warehouse Formulas (Formulas 7–11)

7. **Daily Compressed Parquet (`GB/day`):** `raw_gb_day / compression_ratio`. Converting verbose JSON/Avro payloads into columnar Parquet with Zstd compression typically achieves a `4x–5x` size reduction (and `3x–10x` depending on string entropy vs. sorted enums).
8. **Optimal Daily Parquet File Count:** `ceil((daily_parquet_gb * 1000) / target_file_mb)` where `target_file_mb` is `128–512 MB` (commonly `256 MB`). Values far above `~500–1,000` tiny files/partition indicate an urgent need for asynchronous compaction.
9. **Flink Stateful Join / Dedup Storage (`GB`):** `active_keys * state_bytes_per_key * 1.5`. The `1.5x` factor accounts for RocksDB SSTable index/bloom-filter and serialization overhead. Multi-day windows quickly exceed JVM heap (`> 16–32 GB`) and require NVMe-backed RocksDB state backends with explicit TTLs.
10. **Warehouse Credits per Run:** `(run_minutes / 60) * credits_per_hour`. Standard t-shirt warehouse scaling doubles hourly credits each step: `XS = 1`, `S = 2`, `M = 4`, `L = 8`, `XL = 16`, `2XL = 32`. Doubling warehouse size cuts scan runtime roughly in half *only* if the query is compute/IO-bound rather than skewed or single-threaded.
11. **BI Concurrency Cluster Scaling:** `ceil(concurrent_queries / max_concurrency_per_cluster)`. Most analytical warehouse clusters run `~8` moderately heavy concurrent queries before queuing degrades p95 latency; multi-cluster auto-scaling prevents dashboard timeouts at Monday 9:00 AM logins.

## Empirical Hardware, Network & Cloud Cost Anchors (Anchors 12–16)

12. **Memory vs. Local NVMe Latency:** Main RAM access takes `~100 ns` (`L1/L2` cache `~1–4 ns`), while a local NVMe SSD random read takes `~50–100 us` (`~1,000x` slower than RAM, yet `~250x` faster than S3!). This explains why keeping Flink RocksDB state on local NVMe beats remote object-store lookups inside hot streaming loops.
13. **Same-AZ vs. Cross-AZ Network RTT:** Same-AZ round-trip time sits around `~0.2–0.5 ms`, while Cross-AZ RTT jumps to `~1–2 ms` (and cross-region RTT spans `30–150 ms`). Tight synchronous RPC loops across AZs multiply tail latency quickly.
14. **Cloud Object Store (`S3`/`GCS`) First-Byte Latency:** Each object `GET` or `PUT` pays `~10–50 ms` (median `~25 ms`) of HTTP/TLS/metadata setup before streaming payload bytes. Opening `40,000` tiny `1 MB` files wastes minutes on HTTP round-trips compared to `320` compacted `256 MB` files.
15. **Object Storage & Cross-AZ Egress Unit Prices:** S3 Standard costs `~$23/TB-month` (S3 IA `~$12.50/TB-month`, Glacier Deep Archive `~$0.99/TB-month`), while Cross-AZ data transfer costs `~$10–20/TB` (`$0.01–$0.02/GB`) *per hop*! Unpinned Kafka consumers reading across AZs often spend more on network transfer than on broker compute.
16. **Serverless SQL Scan Pricing:** Pay-per-TB engines like Athena or BigQuery On-Demand charge `~$5.00–$6.25 per TB scanned`. Partition pruning (`WHERE event_date = ...`) and columnar projection (`SELECT col1, col2` instead of `SELECT *`) routinely cut query costs by `95%–99%`.

## Complete 16-Item Quick Reference Table

| # | Formula / Benchmark | Exact Expression or Reference Number | When to Use |
|---|---|---|---|
| **1** | **Seconds per Day** | `86,400 s/day` (mental math: `~10^5`) | Converting daily counts to QPS / MB/s |
| **2** | **Average Ingress (MB/s)** | `(events_day * raw_bytes) / 86,400 / 1e6` | Baseline network & storage intake |
| **3** | **Peak Ingress (MB/s)** | `avg_mb_s * peak_multiplier` (`2x–5x`) | Sizing partitions, shards, consumer pools |
| **4** | **Kafka Partitions** | `ceil(peak_mb_s / 10 MB/s)` (pad for parallelism) | Parallelizing Kafka consumer groups |
| **5** | **Kafka Broker Disk** | `(raw_tb_day * retain_days * RF) / 0.70` | Preventing broker disk exhaustion (`RF=3`) |
| **6** | **Kinesis Shards** | `max(ceil(peak_mb_s / 1.0), ceil(peak_eps / 1000))` | AWS Kinesis (`1 MB/s` or `1,000 rec/s` cap) |
| **7** | **Parquet Daily GB** | `raw_gb_day / compression_ratio` (`4x–5x` Zstd) | Estimating lakehouse growth |
| **8** | **Optimal Parquet Files** | `ceil((daily_gb * 1000) / target_mb)` (`128–512 MB`) | Avoiding small-file metadata bottlenecks |
| **9** | **Flink State RAM/Disk** | `active_keys * state_bytes_per_key * 1.5` | Sizing RocksDB / checkpoint storage for joins |
| **10** | **Warehouse Credits/Run** | `(run_minutes / 60) * credits_per_hour` | Sizing XS (`1`) -> L (`8`) -> 2XL (`32`) warehouses |
| **11** | **Concurrency Scaling** | `ceil(concurrent_queries / 8)` | Avoiding BI queue spikes (`~8` queries/cluster) |
| **12** | **RAM vs. NVMe Latency** | RAM `~100 ns`, local NVMe SSD read `~100 us` | Why local shuffle/RocksDB beats network |
| **13** | **Same-AZ vs Cross-AZ RTT** | Same-AZ `~0.2–0.5 ms`, Cross-AZ `~1–2 ms` | Why cross-AZ chatter slows tight loops |
| **14** | **S3 First-Byte Latency** | `~10–50 ms` per object `GET`/`PUT` | Why reading 100k tiny S3 files kills queries |
| **15** | **S3 & Egress Unit Prices** | S3 Std `~$23/TB-mo`, Cross-AZ `~$10–20/TB` | Quick monthly FinOps sanity checks |
| **16** | **Serverless SQL Scan Price** | `~$5.00–$6.25 / TB scanned` (Athena / BigQuery) | Partition pruning & projection ROI math |

## Worked Examples

Let's apply multiple sizing formulas and latency numbers together using Python and verify each intermediate number.

**Example 1: Basic — comparing Kafka partitions vs. Kinesis shards for one workload**

*(Uses preloaded fixture `WORKLOAD_PROFILES` — click **View Setup** to inspect the full input data.)*

```python runnable="python" dataset="sizing_workloads"
import math

spec = WORKLOAD_PROFILES["clickstream_prod"]
avg_eps = spec["events_per_day"] / 86_400
peak_eps = avg_eps * spec["peak_multiplier"]
peak_mb_s = (peak_eps * spec["raw_bytes_per_event"]) / 1_000_000

kafka_parts = math.ceil(peak_mb_s / spec["partition_mb_per_sec"])
kinesis_shards = max(math.ceil(peak_mb_s / 1.0), math.ceil(peak_eps / 1000.0))
print({"peak_eps": round(peak_eps), "peak_mb_s": round(peak_mb_s, 2), "kafka_parts": kafka_parts, "kinesis_shards": kinesis_shards})
```

*Expected printed output:* `{'peak_eps': 20255, 'peak_mb_s': 17.22, 'kafka_parts': 2, 'kinesis_shards': 21}`

*Step-by-step trace:*
1. `avg_eps = 500,000,000 / 86,400 = 5,787.037` events/sec.
2. `peak_eps = 5,787.037 * 3.5 = 20,254.63` events/sec (`20,255` rounded).
3. `peak_mb_s = (20,254.63 * 850 B) / 1,000,000 = 17.216 MB/s` (`17.22`).
4. Kafka partition floor: `ceil(17.216 / 10.0) = 2` partitions.
5. Kinesis shard count: `ceil(17.216 / 1.0) = 18` shards by bandwidth vs. `ceil(20,254.63 / 1000) = 21` shards by record rate. `max(18, 21) = 21` shards because record count is tighter than byte rate for `850 B` payloads.

**Example 2: Practical pipeline case — S3 latency penalty for small files vs. compacted Parquet**

```python runnable="python"
def s3_metadata_open_overhead_sec(num_files: int, s3_get_ms: float = 25.0, parallel_readers: int = 16) -> float:
    return round((num_files / parallel_readers) * (s3_get_ms / 1000.0), 2)

print("Uncompacted 40,000 tiny files:", s3_metadata_open_overhead_sec(40_000), "sec")
print("Compacted 320 x 256MB files:", s3_metadata_open_overhead_sec(320), "sec")
```

*Expected printed output:*
- `Uncompacted 40,000 tiny files: 62.5 sec`
- `Compacted 320 x 256MB files: 0.5 sec`

*Step-by-step trace:*
1. Assume `80 GB` of daily clickstream data is split either into `40,000` uncompacted `2 MB` micro-batch files or `320` compacted `256 MB` files, read by `16` parallel query workers at `25 ms` S3 `GET` overhead per file.
2. Uncompacted: `(40,000 / 16) * 0.025 = 2,500 * 0.025 = 62.5` seconds wasted strictly on HTTP open/footer reads before scanning row groups!
3. Compacted: `(320 / 16) * 0.025 = 20 * 0.025 = 0.5` seconds—a `125x` reduction in object-open overhead.

**Example 3: Edge case — estimating stateful Flink join memory for a 7-day window**

```python runnable="python" dataset="blueprint_scenarios"
ad = {
    "daily_clicks": 18_000_000,
    "lookback_days": 7,
    "bytes_per_click_state": 160,
}
active_keys = ad["daily_clicks"] * ad["lookback_days"]
state_gb = (active_keys * ad["bytes_per_click_state"] * 1.5) / 1_000_000_000
print({"active_keys": active_keys, "rocksdb_state_gb": round(state_gb, 2)})
```

*Expected printed output:* `{'active_keys': 126000000, 'rocksdb_state_gb': 30.24}`

*Step-by-step trace:*
1. Retaining `7` days of click state at `18M clicks/day` holds `126,000,000` active keys in the Flink window.
2. Multiplying `126M * 160 bytes = 20.16 GB` raw payload, and applying the `1.5x` RocksDB index/overhead factor yields `30.24 GB` of active state (plus incremental checkpoint snapshots in S3).
3. `30.24 GB` across a small cluster easily triggers stop-the-world GC pauses or OOMs in pure JVM heap state, whereas NVMe-backed RocksDB handles `30 GB` smoothly with deterministic checkpointing.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Sizing AWS Kinesis shards solely on `MB/s` (`ceil(17.22 / 1) = 18` shards) and ignoring the `1,000 records/sec` limit.
  *Failure mechanic:* At `20,255` events/sec, an `18`-shard stream exceeds its `18,000 rec/s` ceiling during every peak wave, throwing `ProvisionedThroughputExceededException` errors and dropping or backing up events.
- ✅ **Right:** Always check **both** byte rate and record rate (`max(ceil(peak_mb_s / 1.0), ceil(peak_eps / 1000))`), or batch small records client-side with KPL aggregation.
- ❌ **Wrong:** Leaving Flink multi-day join or deduplication state in JVM heap memory without sizing `active_keys * bytes_per_key * 1.5` or configuring state TTL.
  *Failure mechanic:* State grows monotonically until TaskManagers hit `OutOfMemoryError` or suffer multi-second GC pauses, causing checkpoint timeouts and consumer lag spirals.
- ✅ **Right:** Compute state volume upfront, configure **NVMe-backed RocksDB** with incremental checkpointing for multi-gigabyte state, and set explicit state TTLs matching your business window.
- ❌ **Wrong:** Writing raw S3 Parquet straight from 1-minute micro-batches (`1,440` batches/day * `16` partitions = `23,040` files/day) with no compaction job.
  *Failure mechanic:* Query engines spend 60+ seconds issuing S3 `LIST`/`GET` requests (`~25 ms` each) and exhausting driver memory on Iceberg/Parquet file metadata.
- ✅ **Right:** Run scheduled asynchronous compaction (`rewrite_data_files`) to coalesce small files into `128–512 MB` sorted Parquet objects.

## When to Use & Comparisons

| Bottleneck Symptom | Formula / Anchor That Reveals It | Primary Engineering Fix |
|---|---|---|
| **Tiny event payloads (`< 1 KB`) throttling Kinesis** | Formula 6: `peak_eps / 1000 > peak_mb_s / 1.0` | Batch records (`PutRecords` / KPL) or switch to Kafka |
| **Athena / Trino / Spark query takes 60s on 50 GB** | Anchor 14: `(num_files / workers) * 25 ms` | Async compaction to `128–512 MB` Parquet files |
| **Flink TaskManagers OOM on 7-day attribution join** | Formula 9: `keys * bytes * 1.5 > heap` | Move state backend to NVMe RocksDB + enforce TTL |
| **Kafka network bill exceeds broker compute bill** | Anchor 15: `Cross-AZ TB * $20/TB` | Enable `client.rack` local-AZ follower fetching |
| **Monday 9 AM BI dashboards timing out in queue** | Formula 11: `concurrent_queries / 8 > 1` | Enable multi-cluster warehouse auto-scaling + Gold caching |

## Key Takeaways

- Keep all **16 sizing formulas and empirical latency/cost anchors** handy so every design decision on your whiteboard has quantitative proof.
- Separate **average rates** (storage, egress, monthly cost) from **peak rates** (Kafka partitions, Kinesis shards, worker concurrency).
- Kinesis shards bind on the tighter of `1 MB/s` or `1,000 records/sec`; Kafka partitions scale around `~10 MB/s` per partition and require `RF = 3` + `30%` disk headroom.
- Cloud object-store `GET` latency (`~25 ms` per object) makes `128–512 MB` compacted Parquet files mandatory for fast analytical scans.
- Cross-AZ transfer (`~$10–20/TB` per hop) and unpruned serverless scans (`~$5–6.25/TB`) are silent budget killers easily caught with quick unit math.
