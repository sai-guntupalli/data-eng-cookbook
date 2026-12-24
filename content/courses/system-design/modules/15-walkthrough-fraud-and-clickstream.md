---
id: sd-15-walkthrough-fraud-and-clickstream
moduleId: mod-8
order: 15
title: "Design a Real-Time Fraud & Clickstream Analytics Platform"
estimatedMinutes: 16
tags: [Blueprint, Fraud Detection, Clickstream, Flink, Redis, Iceberg]
linkedChallengeIds: [sd-ch-1, sd-ch-4]
---

## Splitting a Shared Event Stream Across Hot Fraud and Cold Analytical SLAs

Combining **sub-100ms real-time payment fraud blocking** with **petabyte-scale clickstream analytics** is a classic, tricky system design problem. One event stream must serve two incompatible SLAs:

- **Online checkout API:** Fraud risk score in **`< 80 ms` p99** before card authorization.
- **Product & growth BI:** Multi-month SQL funnel queries across **1 billion events/day**.

> **Key Idea:** One database cannot serve both workloads—90-day scans starve checkout latency, while KV stores cannot scan billions of rows cheaply. Ingest once via **Kafka**, then split into a **Hot Fraud Path (`Flink + Redis + ONNX`)** and a **Cold Lakehouse Path (`Iceberg Medallion`)**.

Walk through the end-to-end architecture following the 45-minute DE framework: **Requirements -> Capacity Sizing -> Dual-Path Architecture -> Edge Cases & Operations**.

```diagram title="Dual-Consumer Fraud & Clickstream Architecture"
App ─▶ [Collector + Schema Reg] ─▶ [Kafka (RF=3)]
         │
         ├─(Hot <80ms)─▶ [Flink + RocksDB] ─▶ [Redis] ─▶ [ONNX + API]
         └─(5-15m Batch)─▶ [Spark] ─▶ [Iceberg Medallion] ─▶ [BI / ML]
```

## Stage 1: Requirements, Capacity & Partitioning

Clarifying numbers upfront (`CLICKSTREAM_SPEC`): `25M` DAU x `40` events/day = **`1B` events/day** (`700 B/event` = `700 GB/day` raw). At `3.2x` peak, ingress hits **`25.93 MB/s`** (`~37,037` peak events/sec).

- **Kafka Sizing:** `ceil(25.93 / 10) = 3` partition minimum by bandwidth; provision **`24–32` partitions** keyed by `user_token` (or `session_id`) so Flink velocity windows stay co-located per user without cross-worker shuffles, and retain `7` days on Kafka (`0.7 TB * 7 * 3 / 0.7 = 21 TB` broker disk) with `client.rack` follower fetching to eliminate cross-AZ consumer egress.
- **Ingress Contract & Security:** An edge collector normalizes payloads, checks Protobuf/Avro schemas against Schema Registry, routes malformed poison pills to a **DLQ**, and runs **HMAC-SHA256 ingress PII tokenization** on emails/IPs before events hit Kafka/Bronze.

## Stage 2: Hot Fraud Path (`< 80 ms` p99 Budget)

Every millisecond on the synchronous checkout path counts against cart abandonment:

1. **Asynchronous Feature Freshness (`< 1.5 s` p99):** A **Flink** streaming job (NVMe RocksDB state backend, `2`-minute strict event-time watermark) consumes Kafka continuously, maintaining sliding velocity counters per card/device/user (`txns_last_5m`, `distinct_ips_last_1h`, `failed_auth_count_15m`) and writing updated feature vectors **asynchronously** into **Redis Cluster** (`30d` TTL). Because this runs off the checkout RPC thread, Kafka+Flink lag (`~785 ms` p99) determines **feature freshness**, *not* checkout RPC blocking latency!
2. **Synchronous Checkout RPC Flow (`< 80 ms` p99):** At checkout, the API Gateway (`6 ms`) routes over TLS/serialization (`6 ms`) to the Fraud Scoring Service, which fetches precomputed velocity features from **Redis** (`8 ms` p99), runs an in-process **ONNX ML model** (`14 ms`), evaluates hard deterministic business rules (`10 ms`), and emits an audit event asynchronously (`total used = 44 ms`, leaving `36 ms` headroom inside the `80 ms` SLA).
3. **Graceful Degradation:** If Redis or the ML scoring pod times out (`> 50 ms`), a circuit breaker falls back to fast deterministic rules + local cache rather than blocking legitimate holiday checkouts.

## Stage 3: Cold Analytical Path (`Iceberg Medallion` & Bot Filtering)

In parallel, a second Kafka consumer group lands **100% of raw events (including suspected bots)** into **Bronze Iceberg** (`append-only`, `5.5x` Zstd Parquet = `~127 GB/day`). Never drop bots before Bronze—security teams need raw logs for forensics and retraining!

- **Silver (`5–15m` micro-batch):** Deduplicates on `(event_id)` to absorb retries, tags/filters the `18%` bot traffic (`104.36 GB/day` human traffic), reconciles late offline mobile events (`up to 48h`) via idempotent `MERGE`, and compacts asynchronously to `256 MB` files.
- **Gold & ML Offline Store:** Builds daily funnel conversion marts behind **Write-Audit-Publish (WAP)** quality gates and stores historical labeled fraud outcomes for point-in-time (`ASOF`) model retraining—eliminating training-serving skew.

| Pipeline Stage | Engine & Storage | Latency / Freshness SLA | Key Reliability Mechanism |
|---|---|---|---|
| **1. Ingress & Bus** | Edge Collector + Schema Registry -> Kafka (`24–32` parts) | `< 50 ms` publish | `acks=all`, `RF=3`, DLQ for malformed JSON |
| **2a. Async Feature Pipeline** | Kafka -> Flink (RocksDB) -> Redis | `< 1.5 s` p99 feature freshness | `2m` watermark, checkpointed state |
| **2b. Sync Scoring RPC** | Gateway -> Redis + ONNX Scoring Service | `< 80 ms` p99 synchronous | Circuit-breaker rule fallback |
| **3. Cold Lakehouse** | Spark/Flink -> Iceberg Medallion (`Bronze/Silver/Gold`) | `5–15 min` micro-batch | `(event_id)` dedup, `48h` late-event `MERGE`, WAP gates |
| **4. Lifecycle & DR** | S3 `Hot (90d) -> Warm (2y) -> Cold (7y)` + Multi-AZ | Tier-1 fraud `Active/Passive` DR | Ingress HMAC PII tokens + automated compaction |

## Worked Examples

Using `blueprint_scenarios` (`CLICKSTREAM_SPEC`, `FRAUD_LATENCY_BUDGET_MS`, `FRAUD_ASYNC_FRESHNESS_MS`), let's compute ingestion sizing and verify both the `80 ms` synchronous RPC budget and the separate `1.5 s` async feature-freshness SLA.

*(Uses preloaded fixture `blueprint_scenarios` — click **View Setup** to inspect `CLICKSTREAM_SPEC`, `FRAUD_LATENCY_BUDGET_MS`, and `FRAUD_ASYNC_FRESHNESS_MS`.)*

Suppose `blueprint_scenarios` defines:
- `CLICKSTREAM_SPEC`: `dau=25M`, `events_per_user_day=40`, `bot_traffic_ratio=0.18`, `raw_event_bytes=700`, `peak_to_avg=3.2`, `compression_ratio=5.5`
- `FRAUD_LATENCY_BUDGET_MS` (sync RPC): `api_gateway_auth=6`, `network_tls_and_serialization=6`, `redis_feature_fetch=8`, `onnx_model_inference=14`, `rule_engine_and_audit_emit=10`, `sla_p99_total_ms=80`
- `FRAUD_ASYNC_FRESHNESS_MS` (async lag): `kafka_ingest_p99=120`, `flink_window_emit_p99=650`, `redis_write_p99=15`, `freshness_sla_p99_ms=1500`

**Example 1: Basic — sizing clickstream volume after filtering 18% bot traffic**

```python runnable="python" dataset="blueprint_scenarios"
import math

c = CLICKSTREAM_SPEC
total_events = c["dau"] * c["events_per_user_day"]
raw_tb_day = (total_events * c["raw_event_bytes"]) / 1_000_000_000_000
peak_mb_s = (raw_tb_day * 1_000_000 / 86_400) * c["peak_to_avg"]
silver_human_gb_day = ((total_events * (1 - c["bot_traffic_ratio"])) * c["raw_event_bytes"] / 1e9) / c["compression_ratio"]
print({"total_events": total_events, "peak_mb_s": round(peak_mb_s, 2), "kafka_parts": math.ceil(peak_mb_s / 10), "silver_gb_day": round(silver_human_gb_day, 2)})
```

*Expected printed output:* `{'total_events': 1000000000, 'peak_mb_s': 25.93, 'kafka_parts': 3, 'silver_gb_day': 104.36}`

*Step-by-step trace:*
1. `total_events = 25,000,000 * 40 = 1,000,000,000` (`1B` events/day).
2. `raw_tb_day = (1e9 * 700) / 1e12 = 0.70 TB/day` (`700 GB/day` raw).
3. `peak_mb_s = (0.70 * 1,000,000 / 86,400) * 3.2 = 8.10185 * 3.2 = 25.926 MB/s` (`25.93`).
4. `kafka_parts = ceil(25.926 / 10) = 3` minimum partitions (provision `24–32` in prod for Flink parallelism).
5. Filtering `18%` bot traffic leaves `820M` human events/day (`574 GB/day` raw); dividing by `5.5x` Parquet Zstd compression yields `104.36 GB/day` in Silver (`~38.1 TB/year`).

**Example 2: Practical pipeline case — separating sync RPC latency from async Flink→Redis freshness lag**

```python runnable="python" dataset="blueprint_scenarios"
sync_b = FRAUD_LATENCY_BUDGET_MS
sync_used_ms = sum(v for k, v in sync_b.items() if k != "sla_p99_total_ms")
sync_headroom_ms = sync_b["sla_p99_total_ms"] - sync_used_ms

async_b = FRAUD_ASYNC_FRESHNESS_MS
async_lag_ms = sum(v for k, v in async_b.items() if k != "freshness_sla_p99_ms")
async_headroom_ms = async_b["freshness_sla_p99_ms"] - async_lag_ms

print({"sync_used_ms": sync_used_ms, "sync_sla_ms": sync_b["sla_p99_total_ms"], "sync_headroom_ms": sync_headroom_ms})
print({"async_lag_ms": async_lag_ms, "freshness_sla_ms": async_b["freshness_sla_p99_ms"], "async_headroom_ms": async_headroom_ms})
```

*Expected printed output:*
- `{'sync_used_ms': 44, 'sync_sla_ms': 80, 'sync_headroom_ms': 36}`
- `{'async_lag_ms': 785, 'freshness_sla_ms': 1500, 'async_headroom_ms': 715}`

*Step-by-step trace:*
1. **Synchronous checkout RPC:** `6 (gateway) + 6 (TLS/serialization) + 8 (Redis fetch) + 14 (ONNX inference) + 10 (rules + async audit emit) = 44 ms`, leaving `36 ms` (`45%`) headroom inside the `80 ms` p99 SLA.
2. **Asynchronous feature freshness:** `120 (Kafka ingest) + 650 (Flink window emit) + 15 (Redis write) = 785 ms` (`< 1.5 s` p99 target, `715 ms` headroom). Keeping Flink off the synchronous RPC path prevents Kafka/RocksDB checkpoint jitter from timing out live card authorizations!

**Example 3: Edge case — handling offline mobile events arriving 48 hours late**

| Path | Watermark / Sweep Window | Behavior for 48h-Late Mobile Event | Why |
|---|---|---|---|
| **Hot Fraud Path (Flink)** | Strict `2`-minute event-time watermark | Excluded from live velocity window | Late events must not block live payments or bloat RocksDB state |
| **Analytical Path (Iceberg)** | Sliding `48`-hour `MERGE` sweep | Merged idempotently into Silver/Gold | Product funnel conversion counts converge accurately |

*Step-by-step trace:*
1. A subway commuter loses connectivity and uploads checkout/click events `48` hours late.
2. In the **Hot Fraud Path**, Flink's `2`-minute watermark closes live velocity windows promptly so late events never stall real-time payments or bloat RocksDB state indefinitely.
3. In the **Analytical Iceberg Path**, those late events still land in Bronze and flow into a `48`-hour sliding `MERGE` into Silver/Gold, ensuring product funnel metrics converge accurately without Lambda dual-codebase drift.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Querying Iceberg, BigQuery, or Snowflake synchronously on the checkout payment path (`500 ms–3 s` latency), or letting Flink hold `30` days of raw click history in JVM heap.
  *Failure mechanic:* Analytical query engines are built for column throughput, not `< 80 ms` p99 point lookups—causing payment timeouts—while unbounded JVM state crashes Flink TaskManagers.
- ✅ **Right:** Pre-aggregate sliding velocity features continuously in **Flink (NVMe RocksDB)** with tight watermarks (`2m`), serve `< 10 ms` feature reads from **Redis**, and keep analytical queries on **Iceberg Medallion**.
- ❌ **Wrong:** Filtering out suspected bot traffic *before* landing events in Kafka or Bronze storage.
  *Failure mechanic:* If your bot classifier has a bug (or fraudsters shift IP patterns), those dropped records are permanently lost, blinding security forensics and skewing fraud retraining labels.
- ✅ **Right:** Persist **100% of validated events (including suspected bots)** into immutable Bronze, and tag/filter bots cleanly during Bronze -> Silver curation.
- ❌ **Wrong:** Partitioning Kafka strictly by `merchant_id` when 2 giant merchants generate 40% of checkouts.
  *Failure mechanic:* Single-key hot partitions saturate one Kafka broker and one Flink task while the other 31 tasks sit idle, blowing the `80 ms` fraud SLA during flash sales.
- ✅ **Right:** Partition clickstream/fraud streams by **`user_token` / `card_hash`** (high cardinality), and use two-phase salted pre-aggregation if computing global merchant-level counters.

## When to Use & Comparisons

| Path / Component | Latency Target | Storage / Compute Choice | Failure Fallback & Replay |
|---|---|---|---|
| **Online Fraud Path** | `< 80 ms` p99 | Flink (RocksDB) -> Redis + In-Process ONNX | Circuit-breaker rule-only fallback if Redis/ONNX times out |
| **Analytical Clickstream** | `5–15 min` freshness | Spark/Flink -> Iceberg Medallion (`Bronze/Silver/Gold`) | Replayable from 7d Kafka / immutable Bronze S3 |
| **Late Mobile Stragglers** | `Up to 48 hours` | Iceberg `MERGE` sweep (`event_date >= D-2`) | Idempotent `(event_id)` deduplication prevents double-counting |

## Key Takeaways

- Split conflicting SLAs cleanly off **one validated Kafka backbone**: `Flink + Redis + ONNX` for `< 80 ms` online fraud blocking, and `Iceberg Medallion` for petabyte SQL analytics.
- Track **synchronous checkout RPC latency** (`Gateway + TLS + Redis + Model + Rules < 80 ms`) separately from **asynchronous feature-freshness lag** (`Kafka + Flink + Redis write < 1.5 s`).
- Retain raw suspected bot traffic in **Bronze** for security audits and ML retraining; filter bots cleanly in **Silver**.
- Use a tight streaming watermark (`2m`) for live fraud windows paired with an idempotent `48h` Iceberg `MERGE` sweep for offline mobile stragglers.
- Enforce **ingress PII tokenization**, **DLQ isolation**, and **WAP quality gates** so neither poison pills nor bad deployments corrupt Gold funnels or checkout decisions.
