---
id: sd-01-clarifying-requirements
moduleId: mod-1
order: 1
title: "Clarifying Requirements (Volume, Velocity, Latency, SLAs, Schema)"
estimatedMinutes: 15
tags: [Requirements, Scoping, SLAs, Latency, Schema]
linkedChallengeIds: [sd-ch-1]
---

## Translating Business Constraints into Defensible Data Architectures

Jumping straight into tool logos—Kafka, Flink, Iceberg, or Snowflake—before clarifying the problem is the fastest way to fail a 45-minute Data Engineering system design interview or production kickoff.

> **Key Idea:** Two pipelines that both ingest "user orders" can require opposite architectures: a 6:00 AM finance close over 20 GB of immutable CSVs needs scheduled SQL, while checkout fraud scoring at 50,000 events/sec under 100 ms needs stateful streaming plus an in-memory key-value store.

### Functional Outputs vs. Non-Functional Platform Constraints

Think of requirements scoping like structural engineering before pouring concrete. You would never pick suspension cables or wooden beams without measuring span, peak load, soil stability, and earthquake codes.

- **Functional requirements** define *what* transformations, joins, and outputs the platform must produce.
- **Non-functional requirements**—volume, velocity, freshness SLA, late-arrival bounds, mutability, correctness, and compliance—dictate *how* storage, ingestion, and compute must behave.

Spending the first 4 to 5 minutes locking down these numbers gives every box on your diagram an objective, defensible justification.

### Pacing the 45-Minute System Design Arc

A disciplined 45-minute interview follows a predictable pacing arc:

- **Minutes 0–5:** Clarify functional and non-functional requirements.
- **Minutes 5–10:** Run back-of-the-envelope capacity sizing.
- **Minutes 10–25:** Draw the end-to-end architecture (ingestion, storage, compute, serving).
- **Minutes 25–38:** Deep-dive into skew, late data, backfills, schema evolution, and quality gates.
- **Minutes 38–45:** Cover observability, disaster recovery, and FinOps cost drivers.

```diagram title="Requirements to Architecture Decision Flow"
[Functional: Who & What] ──▶ Outputs, Joins, Consumers (BI / ML / API)
           │
           ▼
[Non-Functional Constraints]
  ├── 1. Volume & Peak   ──▶ Partitions, compression, cluster size
  ├── 2. Freshness SLA   ──▶ Batch (h) vs Micro-batch (m) vs Stream (s)
  ├── 3. Late Arrivals   ──▶ Watermark window + reconciliation MERGE
  ├── 4. Mutability      ──▶ Append Parquet vs Iceberg/Delta CDC MERGE
  └── 5. Compliance      ──▶ PII tokenization, tiering, GDPR deletes
```

## Functional vs. Non-Functional Scoping Framework

Start by separating **functional requirements** (business capabilities) from **non-functional requirements** (engineering constraints). Functional requirements answer four questions: *Who consumes the output, what questions do they ask, what entities must be joined, and how long must history remain queryable?*

Always identify every consumer persona upfront. A BI dashboard tolerates 15-minute delays and columnar batch scans, while a fraud API or recommendation engine demands `< 100 ms` point lookups.

Non-functional requirements quantify the physics of the pipeline across five axes:

| Dimension | Questions to Ask | Concrete Bounds to Nail Down | Architectural Impact |
|---|---|---|---|
| **Volume & Peak** | Daily rows/GB, payload size, peak-to-average multiplier, retention horizon? | e.g., `500M events/day`, `850 B/event`, `3.5x` peak, `3 years` | Kafka partition count, broker disk, object-store footprint, cluster sizing |
| **Velocity & Freshness SLA** | End-to-end time from source event creation to consumer visibility? | Sub-second (`<1s`), near-real-time (`1–15m`), hourly, or `6:00 AM` daily | Stateful streaming (Flink) vs. micro-batch (Spark) vs. scheduled SQL (dbt) |
| **Late-Arriving Data** | Can mobile apps or edge devices buffer events offline for hours or days? | e.g., `99%` within `2m`, `1%` up to `48h` late | Event-time watermark bound + idempotent batch `MERGE` backfill |
| **Mutability & Ordering** | Are records immutable facts or mutable OLTP rows (`INSERT`/`UPDATE`/`DELETE`)? | Append-only vs. `3.5` updates/order with LSN ordering | Append-only Parquet vs. Log-Based CDC + ACID lakehouse `MERGE` |
| **Correctness & Schema** | Is 1% sampling drift acceptable (clicks) or zero-loss exactness required (billing)? | At-least-once vs. effective-once; strict Avro/Protobuf vs. semi-structured JSON | Schema Registry + DLQ + Write-Audit-Publish (WAP) circuit breakers |

## Translating Freshness, Correctness, and Latency SLAs

"We need it in real time" is the most common ambiguous phrase in stakeholder meetings and interviews. In practice, stakeholders use it for three completely different SLAs:

- **Sub-second operational action:** Blocking fraudulent payments or throttling API abuse.
- **Intra-hour situational awareness:** Ops dashboards refreshing every 5 minutes.
- **Same-day / next-morning reliability:** Finance reports ready by 7:00 AM.

Always probe *what human or automated decision changes* when data arrives faster:

- **Over-provisioning cost:** Paying for a 24/7 Flink cluster for a 9:00 AM marketing dashboard wastes 70–80% of compute spend for zero business value.
- **Under-provisioning failure:** Because checkout timeouts sit around 200–500 ms, a 5-minute Spark micro-batch completely fails to reject stolen cards before settlement.

Correctness requirements create an equally sharp split:

- **High-volume telemetry:** For pageviews or ad impressions, dropping 0.01% of malformed browser beacons to a Dead Letter Queue or landing late mobile events in tomorrow's rollup is acceptable.
- **Financial accuracy:** For SaaS usage metering, financial ledgers, or order fulfillment, **zero silent drops and zero double-counting** require idempotency keys, transactional outboxes, and reconciliation gates.

## Handling Mutability, Late Data, and Schema Contracts Early

The fourth and fifth scoping questions prevent structural redesigns halfway through an interview.

### Mutability & Ordering

Ask whether source records are immutable or mutable:

- **Immutable events:** Clicks, sensor ticks, and payment authorizations land cleanly in partitioned Parquet/Iceberg files without primary-key lookups.
- **Mutable database entities:** Orders (`created -> paid -> shipped -> refunded`) or GDPR-deleted profiles require Log-Based CDC (to capture hard `DELETE`s without hammering production) plus an ACID table format (Iceberg or Delta Lake) supporting `MERGE` ordered by Log Sequence Number (`lsn`).

### Late-Arriving Data & Schema Contracts

Mobile clients lose connectivity in subways and upload yesterday's events 24 hours later; third-party SaaS webhooks retry out of order.

- **Late-data tail (`allowed_lateness`):** Determines whether a streaming watermark alone works or must pair with an asynchronous `48h` Silver/Gold `MERGE` sweep.
- **Schema governance:** Clarify whether upstream services enforce Protobuf/Avro contracts via a Schema Registry (strict ingress rejection with DLQ) or emit arbitrary JSON (schema-on-read parsing into Bronze).

## Worked Examples

Using `sizing_workloads` (`WORKLOAD_PROFILES`), let's build a requirement-to-architecture classifier and trace how changing SLA and mutability constraints flips the architecture across three workloads.

*(Uses preloaded fixture `WORKLOAD_PROFILES` — click **View Setup** to inspect the full input data.)*

Suppose `WORKLOAD_PROFILES` contains two input profiles:

| Profile | `events_per_day` | `raw_bytes_per_event` | `peak_multiplier` | Mutability | Freshness SLA |
|---|---|---|---|---|---|
| `clickstream_prod` | `500,000,000` | `850 B` | `3.5x` | Append-only | `300s` (5 min) |
| `cdc_orders` | `40,000,000` | `1,400 B` | `4.0x` | Mutable (`c`/`u`/`d`) | `60s` (1 min) |

**Example 1: Basic — scoping an append-only clickstream workload**

```python runnable="python" dataset="sizing_workloads"
def scope_architecture(name: str, spec: dict, freshness_sla_sec: int, mutability: str) -> dict:
    avg_qps = spec["events_per_day"] / 86_400
    peak_mb_s = (avg_qps * spec["raw_bytes_per_event"] * spec["peak_multiplier"]) / 1_000_000

    if freshness_sla_sec <= 5:
        compute = "Kafka + Flink (Stateful Streaming)"
    elif freshness_sla_sec <= 900:
        compute = "Kafka + Micro-Batch (5m)"
    else:
        compute = "Object Storage + Scheduled Batch SQL"

    table_mode = "ACID Upsert (CDC MERGE)" if mutability == "mutable" else "Partitioned Append"
    return {
        "name": name,
        "avg_qps": round(avg_qps, 1),
        "peak_mb_s": round(peak_mb_s, 2),
        "compute": compute,
        "table_mode": table_mode,
    }

print(scope_architecture("clickstream", WORKLOAD_PROFILES["clickstream_prod"], 300, "append"))
```

*Expected printed output:* `{'name': 'clickstream', 'avg_qps': 5787.0, 'peak_mb_s': 17.22, 'compute': 'Kafka + Micro-Batch (5m)', 'table_mode': 'Partitioned Append'}`

*Step-by-step trace:*
1. Average event rate: `500,000,000 / 86,400 = 5,787.037` events/sec (`round(..., 1)` gives `5787.0`).
2. Peak ingress bandwidth: `(5,787.037 * 850 bytes * 3.5) / 1,000,000 = 17.216 MB/s` (`17.22 MB/s`).
3. Freshness SLA branch: `freshness_sla_sec = 300` is `> 5` and `<= 900` (15 minutes), so the classifier selects `"Kafka + Micro-Batch (5m)"`, avoiding the operational complexity of sub-second Flink state management.
4. Mutability branch: `mutability = "append"` selects `"Partitioned Append"`, meaning Silver/Gold writes can append immutable Parquet files partitioned by `event_date` rather than executing costly primary-key `MERGE` scans.

**Example 2: Practical pipeline case — mutable OLTP orders with 60s freshness**

```python runnable="python" dataset="sizing_workloads"
def classify_mutable(spec: dict, freshness_sla_sec: int) -> dict:
    avg_qps = spec["events_per_day"] / 86_400
    peak_mb_s = (avg_qps * spec["raw_bytes_per_event"] * spec["peak_multiplier"]) / 1_000_000
    return {
        "avg_qps": round(avg_qps, 1),
        "peak_mb_s": round(peak_mb_s, 2),
        "ingest": "Log-Based CDC -> Kafka",
        "storage": "Iceberg/Delta MERGE on (order_id)" if freshness_sla_sec <= 300 else "Nightly SCD2",
    }

print(classify_mutable(WORKLOAD_PROFILES["cdc_orders"], 60))
```

*Expected printed output:* `{'avg_qps': 463.0, 'peak_mb_s': 2.59, 'ingest': 'Log-Based CDC -> Kafka', 'storage': 'Iceberg/Delta MERGE on (order_id)'}`

*Step-by-step trace:*
1. Average event rate: `40,000,000 / 86,400 = 462.96` events/sec (`463.0`).
2. Peak ingress bandwidth: `(462.96 * 1,400 bytes * 4.0) / 1,000,000 = 2.592 MB/s` (`2.59 MB/s`).
3. Ingestion selection: Even though throughput is `6.6x` smaller than clickstream, source rows mutate (`INSERT`/`UPDATE`/`DELETE`), requiring `"Log-Based CDC -> Kafka"` to capture deletes and transaction order cleanly.
4. Storage selection: Because `freshness_sla_sec = 60` (`<= 300`), nightly batch SCD Type 2 would miss the 1-minute target, so the target requires frequent Iceberg/Delta `MERGE` upserts keyed on `order_id`.

**Example 3: Edge case — daily batch disguised as a streaming ask**

```python reference="Scoping Checklist"
Stakeholder request: "We want real-time revenue numbers."
Clarifying follow-up: "Who consumes it, and how often do they act on changes?"
Actual answer: "Finance reviews a PDF at 7:00 AM daily; monthly volume is 150 GB."
Decision: Scheduled hourly/daily batch (dbt + warehouse) saves ~75% compute vs 24/7 Flink.
```

*Step-by-step trace:*
1. Initial prompt asks for `"real-time revenue numbers"`, which naively suggests Kafka + Flink + Pinot.
2. Asking *who consumes the data and when decisions happen* reveals a single daily 7:00 AM finance review (`150 GB/month`, ~`5 GB/day`).
3. Because finance also reconciles late payment settlements overnight, a 24/7 Flink stream would both cost `~4x` more in idle cluster hours and show un-reconciled mid-day fluctuations, whereas scheduled batch SQL + Write-Audit-Publish guarantees clean, auditable 7:00 AM delivery.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Hearing "events" or "real-time" and immediately drawing Kafka + Flink + Pinot + Snowflake in minute two without asking about freshness SLAs, daily volume, or consumers.
  *Failure mechanic:* You risk over-engineering a `$10,000/month` 24/7 streaming stack for a 5 GB/day daily finance report—or under-engineering an append-only batch job that fails a 100 ms checkout fraud SLA.
- ✅ **Right:** Spend the first 4–5 minutes confirming functional consumers plus the five non-functional pillars (volume/peak, freshness SLA, late-data window, mutability, compliance/correctness), then derive every component from those exact bounds.
- ❌ **Wrong:** Asking only for *average* daily volume (`500M events/day`) and designing cluster capacity for `5,787` events/sec flat.
  *Failure mechanic:* Real user and checkout traffic follows diurnal curves and flash sales (`3x–5x` spikes); sizing for the average causes consumer lag, Kafka memory pressure, and SLA breaches during peak business hours.
- ✅ **Right:** Always ask for both **daily total volume** (to size storage and egress) and **peak-to-average multiplier** (to size partitions, shards, and worker concurrency).
- ❌ **Wrong:** Treating "correctness" as uniform across all tables—applying expensive exactly-once distributed locks to noisy clickstream logs, or best-effort sampling to financial billing.
  *Failure mechanic:* Clickstream pipelines stall or blow budgets on unnecessary coordination, while billing pipelines silently double-charge customers on network retries.
- ✅ **Right:** Classify datasets by error tolerance upfront: telemetry tolerates bounded DLQ filtering and eventual reconciliation, whereas billing/orders require strict idempotency keys and atomic promotion gates.

## When to Use & Comparisons

Use this decision matrix during minutes `1–5` of any design session to map clarified SLA and mutability answers directly to an execution tier:

| Freshness Requirement | Mutability | Typical Consumers | Recommended Compute & Storage Pattern | Cost / Complexity Profile |
|---|---|---|---|---|
| `< 5 seconds` (`p99 < 100ms–2s`) | Append or keyed state | Fraud scoring, live alerting, ad bidding, dynamic pricing | Kafka + Stateful Streaming (Flink / Kafka Streams) + Redis/Pinot | High (`24/7` compute + state checkpoints) |
| `1 – 15 minutes` | Append-only | Operational dashboards, live funnel monitoring | Kafka + Micro-Batch (Spark Structured Streaming) -> Iceberg Append | Medium (shared cluster / periodic triggers) |
| `1 – 15 minutes` | Mutable OLTP (`c/u/d`) | Near-real-time order status, feature store updates | Log-Based CDC (Debezium) -> Kafka -> Flink/Spark `MERGE` into Iceberg | Medium-High (requires LSN ordering + compaction) |
| `1 – 24 hours` | Append or Mutable | Executive BI, finance close, daily ML training | Scheduled Batch (`dbt` / Spark SQL) + `REPLACE WHERE` or nightly `MERGE` | Low (serverless/auto-suspend; no idle nodes) |

**Rules of thumb for interviews:**
1. If freshness SLA `>= 1 hour` and daily raw volume `< 1 TB/day`, start with **scheduled batch** unless a downstream team explicitly needs streaming CDC for another reason.
2. If you have **both** a `< 100 ms` online consumer and a `15 min–daily` BI consumer, split into a dual-sink architecture off one validated Kafka backbone rather than forcing one database to serve both.

## Key Takeaways

- Always split scoping into **functional requirements** (consumers, outputs, joins, retention) and **non-functional requirements** (volume/peak, freshness SLA, late-arrival window, mutability, correctness/compliance).
- Spend the first 4–5 minutes clarifying requirements; never draw infrastructure boxes before quantifying `events/day`, `bytes/event`, `peak multiplier`, and `freshness SLA`.
- Probe every "real-time" request to distinguish sub-second operational blocking from 5-minute ops dashboards or 7:00 AM daily decision-making.
- Separate **average volume** (storage and egress math) from **peak velocity** (partitions, shards, and worker pools) from minute one.
- Mutability (`UPDATE`/`DELETE`) is the dividing line between simple partitioned Parquet appends and Log-Based CDC + ACID `MERGE` architectures.
- Matching correctness guarantees to business risk avoids over-engineering telemetry and under-engineering financial ledgers.
