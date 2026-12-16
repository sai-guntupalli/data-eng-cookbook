---
id: sd-02-back-of-envelope-sizing
moduleId: mod-1
order: 2
title: "Back-of-the-Envelope Sizing (Storage, Throughput, Shards, Compute)"
estimatedMinutes: 15
tags: [Capacity Sizing, Storage, Kafka Partitions, Parquet, Throughput]
linkedChallengeIds: [sd-ch-1]
---

## Converting Scale Statements into Storage and Throughput Budgets

Once you know the daily event count and average payload size, **back-of-the-envelope sizing** converts vague scale statements ("500 million events per day") into concrete engineering numbers: average and peak MB/s throughput, minimum Kafka partitions or Kinesis shards, broker disk capacity across replication factors, multi-year Parquet lakehouse terabytes, and daily file counts.

### Why Capacity Arithmetic Prevents Silent Bottlenecks

Think of capacity math as a sanity check on physics and budgets. Without doing the arithmetic, it is easy to design a pipeline that silently chokes on a `1,000 records/sec` per-shard ceiling, runs out of broker disk during a weekend replay, or writes `40,000` tiny Parquet files per day that grind every analytical query to a halt. In a 45-minute interview, spending 4 minutes walking cleanly through left-to-right capacity math proves you understand how distributed storage, network serialization, and object stores actually behave at scale.

### SI Unit Conventions and Left-to-Right Flow

Capacity sizing flows strictly from left to right using decimal SI units (`1 KB = 10^3 B`, `1 MB = 10^6 B`, `1 GB = 10^9 B`, `1 TB = 10^12 B`) and `86,400` seconds per day (when doing mental math on a whiteboard, `~10^5` seconds/day gives a quick conservative check within 15%, which you can refine with `86,400`).

```diagram title="Left-to-Right Capacity Sizing Flow"
Events/day x Bytes/event = Raw GB/day
   ├── / 86,400 x Peak Mult  ──▶ Peak MB/s ──▶ Kafka Partitions / Shards
   ├── x Retain x RF / 0.70  ──▶ Kafka Broker Disk TB (30% headroom)
   └── / Compress x Retain   ──▶ Lakehouse TB ──▶ Files/day (128-512 MB)
```

## Throughput and Partition / Shard Sizing Mechanics

First, translate daily volume into instantaneous bandwidth. Multiply `events_per_day * raw_bytes_per_event` to obtain `raw_bytes_per_day`, then divide by `86,400` seconds/day and `1,000,000` (`1e6`) to get **average ingress MB/s**. Because user traffic, batch cron drops, and checkout bursts cluster into peak hours, multiply average MB/s by the **peak-to-average multiplier** (typically `2x–5x`, or `3x` as a sensible default) to get **peak MB/s** and **peak events/sec (EPS)**.

Next, size your streaming buffer on **peak** throughput, never average:
- **Kafka Partitions:** A single Kafka partition safely sustains `~10 MB/s` of ingress/egress under standard compression and producer batching. Compute `ceil(peak_mb_s / 10)` as the *throughput floor*, then adjust upward (`max(throughput_floor, target_consumer_parallelism)`) so consumer groups have enough parallel workers (commonly `6–24` partitions for medium topics, avoiding both `1`-partition bottlenecks and `1,000`-partition metadata sprawl).
- **AWS Kinesis Data Streams Shards:** Each provisioned Kinesis shard has **two hard write limits**: `1 MB/s` **or** `1,000 records/sec` (whichever is tighter!). For small `200 B` payloads, record count binds long before byte bandwidth (`max(ceil(peak_mb_s / 1.0), ceil(peak_eps / 1000))`).

| Sizing Step | Exact Formula | Standard Constant / Heuristic |
|---|---|---|
| **Raw Daily Volume (GB/day)** | `(events_per_day * raw_bytes) / 1e9` | `1 GB = 10^9 bytes` |
| **Average Ingress (MB/s)** | `raw_bytes_day / 86,400 / 1e6` | `86,400 s/day` (`~10^5` mental shortcut) |
| **Peak Ingress (MB/s & EPS)** | `avg_rate * peak_multiplier` | `2x–5x` typical diurnal spike |
| **Min Kafka Partitions** | `ceil(peak_mb_s / partition_mb_s)` | `8–10 MB/s` per partition; pad for parallelism |
| **Min Kinesis Shards** | `max(ceil(peak_mb_s / 1.0), ceil(peak_eps / 1000))` | `1 MB/s` & `1,000 rec/s` dual write cap |

## Broker Disk, Columnar Compression, and File Count Math

Unlike streaming partitions (which scale on peak velocity), **storage capacity integrates over total volume**. For Kafka brokers, you must retain raw (or snappy-compressed) topic segments across your retention window (`3–7 days` to survive weekend consumer outages), multiplied by the **Replication Factor (`RF = 3`)**, and divided by `0.70` to keep disk utilization under `70%`—leaving headroom for segment compaction, leader failover catch-up, and unexpected traffic surges.

For the analytical lakehouse (S3/GCS/ADLS), raw JSON/CSV shrinks dramatically when converted to columnar **Parquet** with **Zstd** or **Snappy** compression:
- **Columnar Compression Ratio:** Nested JSON clickstream or CDC envelopes typically compress `4x–5x` in Zstd Parquet (`3x` for high-entropy UUIDs/text, `6x–10x` for repetitive enums/timestamps). Note that you pay storage for **compressed** lakehouse TB, and Medallion layers add multipliers (`Bronze 1.0x` + `Silver ~0.68x` deduped/typed + `Gold ~0.12x` aggregated).
- **Target Parquet File Size (`128–512 MB`):** Cloud object stores charge `~10–50 ms` per HTTP `GET` and metadata `LIST` call. Dividing `daily_parquet_mb / target_file_mb` checks whether a naive micro-batch job will create `50,000` tiny files/day (triggering the **small-file problem**) or a healthy `100–400` compacted `256 MB` files/day.

| Storage & Compute Metric | Exact Formula | Standard Constant / Heuristic |
|---|---|---|
| **Kafka Broker Disk (TB)** | `(raw_tb_day * retain_days * RF) / 0.70` | `RF = 3`, `70%` max disk fill ceiling |
| **Daily Parquet (GB/day)** | `raw_gb_day / compression_ratio` | `4x–5x` JSON-to-Parquet Zstd ratio |
| **Multi-Year Lakehouse (TB)** | `(daily_parquet_gb * retention_days) / 1000` | Remember Bronze + Silver + Gold multipliers |
| **Daily Parquet File Count** | `ceil((daily_parquet_gb * 1000) / target_mb)` | `128–512 MB` optimal Parquet file size |
| **Warehouse Credits / Run** | `(run_minutes / 60) * credits_per_hour` | XS=`1`, S=`2`, M=`4`, L=`8`, XL=`16`, 2XL=`32` |

## Compute Memory, Shuffle, and Concurrency Sizing

Storage math tells you disk bills; compute math tells you whether jobs finish inside the SLA without out-of-memory (OOM) crashes. In **stateful streaming** (Flink), retaining a `T`-day deduplication or join window in state requires `active_keys * bytes_per_key * 1.5` (where `1.5x` accounts for RocksDB index/metadata overhead). A 7-day window over `10M` keys/day (`70M` keys * `200 B * 1.5 = 21 GB`) overflows small JVM heaps but fits comfortably on NVMe-backed RocksDB.

In **batch Spark or SQL warehouses**, size worker memory and cluster tier around **partitioned data scanned per run** rather than total table size. If a daily job scans `500 GB` of compressed Parquet (which expands `~3x–4x` to `~1.5–2 TB` in memory when decompressed), a cluster with `64` vCPUs and `256 GB` RAM streams through columnar row groups comfortably, whereas a naive `SELECT *` without partition pruning forces unnecessary disk spills and network shuffles.

## Worked Examples

Let's size the two reference profiles in `sizing_workloads` (`WORKLOAD_PROFILES`) using Python and trace every intermediate calculation.

*(Uses preloaded fixture `WORKLOAD_PROFILES` — click **View Setup** to inspect the full input data.)*

| Profile | `events_per_day` | `raw_bytes_per_event` | `parquet_compression_ratio` | `peak_multiplier` | `retention_days` | `kafka_rf` | `kafka_retention_days` | `partition_mb_per_sec` | `target_file_mb` |
|---|---|---|---|---|---|---|---|---|---|
| `clickstream_prod` | `500,000,000` | `850 B` | `5.0` | `3.5` | `365` | `3` | `3` | `10.0` | `256` |
| `cdc_orders` | `40,000,000` | `1,400 B` | `4.0` | `4.0` | `1,095` | `3` | `7` | `8.0` | `128` |

**Example 1: Basic — sizing clickstream ingress and 1-year Parquet storage**

```python runnable="python" dataset="sizing_workloads"
import math

def size_pipeline(spec: dict) -> dict:
    raw_bytes_day = spec["events_per_day"] * spec["raw_bytes_per_event"]
    avg_mb_s = raw_bytes_day / 86_400 / 1_000_000
    peak_mb_s = avg_mb_s * spec["peak_multiplier"]
    partitions = math.ceil(peak_mb_s / spec["partition_mb_per_sec"])
    daily_parquet_gb = (raw_bytes_day / 1_000_000_000) / spec["parquet_compression_ratio"]
    retained_tb = (daily_parquet_gb * spec["retention_days"]) / 1_000
    daily_files = math.ceil((daily_parquet_gb * 1_000) / spec["target_file_mb"])
    return {
        "peak_mb_s": round(peak_mb_s, 3),
        "partitions": partitions,
        "daily_parquet_gb": round(daily_parquet_gb, 2),
        "retained_tb": round(retained_tb, 2),
        "daily_files": daily_files,
    }

print(size_pipeline(WORKLOAD_PROFILES["clickstream_prod"]))
```

*Expected printed output:* `{'peak_mb_s': 17.216, 'partitions': 2, 'daily_parquet_gb': 85.0, 'retained_tb': 31.02, 'daily_files': 333}`

*Step-by-step trace:*
1. `raw_bytes_day`: `500,000,000 * 850 = 425,000,000,000` bytes (`425 GB/day` raw).
2. `avg_mb_s`: `425,000,000,000 / 86,400 / 1,000,000 = 4.91898 MB/s`.
3. `peak_mb_s`: `4.91898 * 3.5 = 17.2164 MB/s` (`17.216`).
4. `partitions`: `ceil(17.2164 / 10.0) = 2` partitions as the bare throughput floor (in production, provision `8–16` partitions so multiple Spark/Flink tasks can read in parallel and accommodate 3x future growth without repartitioning).
5. `daily_parquet_gb`: `425.0 GB / 5.0 = 85.0 GB/day`.
6. `retained_tb`: `(85.0 * 365) / 1,000 = 31.025 TB` (`31.02 TB` rounded).
7. `daily_files`: `ceil(85,000 MB / 256 MB) = ceil(332.03) = 333` compacted Parquet files per day (~`14` files/hour).

**Example 2: Practical pipeline case — Kafka broker disk with Replication Factor 3**

```python runnable="python" dataset="sizing_workloads"
def size_kafka_disk(spec: dict) -> dict:
    raw_tb_day = (spec["events_per_day"] * spec["raw_bytes_per_event"]) / 1_000_000_000_000
    raw_stored_tb = raw_tb_day * spec["kafka_retention_days"] * spec["kafka_rf"]
    provisioned_tb = raw_stored_tb / 0.70  # keep 30% headroom for compaction/spikes
    return {"raw_stored_tb": round(raw_stored_tb, 2), "provisioned_tb": round(provisioned_tb, 2)}

print("clickstream:", size_kafka_disk(WORKLOAD_PROFILES["clickstream_prod"]))
print("cdc_orders:", size_kafka_disk(WORKLOAD_PROFILES["cdc_orders"]))
```

*Expected printed output:*
- `clickstream: {'raw_stored_tb': 3.83, 'provisioned_tb': 5.46}`
- `cdc_orders: {'raw_stored_tb': 1.18, 'provisioned_tb': 1.68}`

*Step-by-step trace:*
1. For `clickstream_prod`, `raw_tb_day = 425e9 / 1e12 = 0.425 TB/day`. Multiplied by `3` days retention and `RF = 3` equals `3.825 TB` (`3.83 TB`) of actual replicated bytes across brokers. Dividing by `0.70` reserves 30% free space, yielding `5.46 TB` total provisioned broker NVMe/EBS disk (e.g., `3` brokers with `~2 TB` NVMe each).
2. For `cdc_orders`, `raw_tb_day = (40,000,000 * 1,400) / 1e12 = 0.056 TB/day`. Even though daily volume is `7.6x` smaller than clickstream, `7`-day retention (`0.056 * 7 * 3 = 1.176 TB`) plus `30%` headroom brings provisioned disk to `1.68 TB`.

**Example 3: Edge case — handling zero-traffic topics and minimum file floors**

```python runnable="python"
import math

def safe_partitions(events_per_day: int, raw_bytes: int, peak_mult: float, part_mb_s: float) -> int:
    if events_per_day <= 0:
        return 0
    peak_mb_s = (events_per_day * raw_bytes / 86_400 / 1_000_000) * peak_mult
    return max(1, math.ceil(peak_mb_s / part_mb_s))

print("idle:", safe_partitions(0, 800, 3.0, 10.0), "low:", safe_partitions(1000, 200, 2.0, 10.0))
```

*Expected printed output:* `idle: 0 low: 1`

*Step-by-step trace:*
1. For `events_per_day = 0`, an explicit guard returns `0` partitions (preventing empty-topic provisioning or division/floor edge errors in capacity calculators).
2. For `events_per_day = 1000`, `peak_mb_s = (1000 * 200 / 86,400 / 1e6) * 2.0 = 0.00000463 MB/s`. `math.ceil(0.000000463) = 1`, and `max(1, ...)` enforces the minimum `1`-partition floor required for an active Kafka topic.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Multiplying raw JSON daily volume by 3 years (`425 GB/day * 1095 = 465 TB`) for S3 lakehouse sizing, or forgetting `RF = 3` and headroom on Kafka broker disks.
  *Failure mechanic:* Overestimates S3 lakehouse storage by `4x–5x` (wrongly triggering premature Glacier migrations) while underestimating Kafka broker disks by `~4.3x` (causing brokers to hit 100% disk and crash producers mid-week).
- ✅ **Right:** Apply `4x–5x` JSON-to-Parquet Zstd compression for analytical lakehouse storage, and compute Kafka disk as `(raw_tb_day * retention_days * 3) / 0.70`.
- ❌ **Wrong:** Mixing binary `1024`-based units (`GiB`/`TiB`) with network `10^6` Mbps/MBps rates, or forgetting the `8` bits-per-byte factor when converting `MB/s` to `Mbps` NIC limits.
  *Failure mechanic:* Causes `7%–10%` drift in storage math and `8x` errors when checking whether a `10 Gbps` (`1,250 MB/s`) network interface saturates under replication traffic.
- ✅ **Right:** Stick consistently to SI base-10 (`1 MB = 10^6 B`, `1 GB = 10^9 B`, `1 TB = 10^12 B`) for disk/throughput math, and multiply `MB/s * 8` before comparing against `Gbps` NIC or cloud bandwidth limits.
- ❌ **Wrong:** Provisioning the exact mathematical minimum Kafka partition count (e.g., `2` partitions for `17.2 MB/s`) without considering consumer parallelism or future growth.
  *Failure mechanic:* A `2`-partition topic caps your downstream Spark/Flink/consumer-group parallelism at `2` worker tasks—adding more consumer pods does nothing, and increasing Kafka partitions later breaks key-hash ordering.
- ✅ **Right:** Treat `ceil(peak_mb_s / 10)` as the **hard floor**, then over-provision `2x–4x` (e.g., `8–16` partitions) to match desired consumer task parallelism and multi-year growth.

## When to Use & Comparisons

| Calculation Target | Use Average Rate | Use Peak Rate (`2x–5x`) | Key Multiplier to Remember |
|---|---|---|---|
| **Daily / Annual S3 Storage TB** | Yes (total daily bytes integrate over 24h) | No | Divide by `4x–5x` Parquet Zstd compression |
| **Kafka Partitions / Kinesis Shards** | No (causes lag during spikes) | Yes (must absorb burst traffic) | `10 MB/s` (Kafka) or `min(1 MB/s, 1k rec/s)` (Kinesis) |
| **Kafka Broker Disk TB** | Yes (multi-day average volume) | Add `30%` headroom (`÷ 0.70`) | Multiply by `retention_days * RF (3)` |
| **Worker Memory / Flink RocksDB State** | Size on active keys in window | Yes for burst input buffers | `active_keys * bytes_per_key * 1.5` |
| **Cross-AZ / Cross-Region Network Egress** | Yes (billed on total monthly TB transferred) | Check NIC `Gbps` (`MB/s * 8`) | Kafka `RF=3` writes + unpinned consumers multiply egress |

## Key Takeaways

- Always separate **average daily volume** (used for S3/Kafka disk and monthly network egress bills) from **peak throughput** (used for partitions, shards, and worker pools).
- Memorize five anchor constants: `86,400 s/day`, `4x–5x` Parquet Zstd compression, `10 MB/s` per Kafka partition, `RF = 3` with `70%` disk ceiling, and `128–512 MB` target Parquet files.
- Kinesis shards bind on the tighter of `1 MB/s` or `1,000 records/sec`; small payloads hit the record-rate cap long before bandwidth saturates.
- Over-provision Kafka partitions slightly above the throughput floor (`2x–4x`) to unlock downstream consumer parallelism without breaking key-hash ordering later.
- Convert `MB/s` to `Mbps` (`* 8`) whenever checking network interface cards, VPC NAT gateways, or cross-region link saturation.
