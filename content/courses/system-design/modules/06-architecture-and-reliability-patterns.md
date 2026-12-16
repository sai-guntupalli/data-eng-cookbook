---
id: sd-06-architecture-and-reliability-patterns
moduleId: mod-3
order: 6
title: "Core Architecture & Reliability Patterns Reference"
estimatedMinutes: 18
tags: [Reference, Architecture Patterns, Reliability, Medallion, WAP, Outbox]
---

## Composing Resilient Data Platforms from Proven Reliability Patterns

Great data engineering architectures are composed from proven building blocks rather than improvised from scratch during an incident. Naming a pattern—like **Transactional Outbox**, **Write-Audit-Publish (WAP)**, **Backpressure**, or **Crypto-Shredding**—immediately communicates a battle-tested mechanism, its invariants, and its failure boundaries to interviewers and teammates alike.

Paired with Lesson `3.1`'s 16 sizing formulas and latency numbers, this reference chapter documents **18 core architecture and reliability patterns** spanning ingestion, stream processing, lakehouse storage, quality control, serving, and privacy—completing our **34-item patterns & formulas toolkit**.

Each pattern guards a specific seam in the data lifecycle—from atomic database event capture to safe analytical publication and compliant erasure:

```diagram title="End-to-End 18-Pattern Architecture Map"
[Outbox/CDC + Snapshot] ─▶ [DLQ + Idempotency + Backpressure]
                                    │
                                    ▼
[Feature/Semantic/Mesh] ◀─ [WAP + Circuit Breaker] ◀─ [Medallion]
```

## Paradigm & Storage Architecture Patterns (Patterns 1–5)

1. **Medallion Architecture (Bronze / Silver / Gold):** Organizes lakehouse tables into three progressive quality tiers. **Bronze** stores exact, immutable raw records (`ingest_ts`, raw JSON/CDC envelopes) for cheap replay; **Silver** applies schema typing, deduplication, PII tokenization, and entity conformance (`MERGE`); **Gold** models business-ready star schemas, KPIs, and ML feature marts.
2. **Lambda Architecture:** Combines a fast streaming speed layer (e.g., Flink -> Redis/Druid) with an accurate nightly batch layer (Spark -> Warehouse), merging both at query time. *Trade-off:* Maintaining two separate codebases causes semantic drift between intraday and next-day metrics.
3. **Kappa Architecture:** Replaces Lambda's dual path with a single streaming engine reading from a long-retention replayable log (Kafka tiered storage or Iceberg). Reprocessing history simply spins up a new stream consumer from offset zero into a new output version.
4. **Async Compaction:** Streaming writers commit small files every 1–5 minutes for freshness, while a decoupled background job (`rewrite_data_files`) merges tiny files into `128–512 MB` Z-ordered/sorted Parquet files without blocking live writers.
5. **Hot / Warm / Cold Tiering:** Automates lifecycle transitions by partition age—moving `0–90d` Hot data from NVMe/S3 Standard (`~$23/TB-mo`) to `90d–2y` Warm IA (`~$12.50/TB-mo`) and `2y–7y` Cold Glacier (`~$0.99/TB-mo`), cutting multi-year storage bills by `70–85%`.

## Ingestion & Delivery Guarantee Patterns (Patterns 6–10)

6. **Transactional Outbox:** Eliminates dual-write inconsistency when an app needs to update Postgres *and* emit a Kafka event. The service writes the domain row update and an `outbox_events` row inside **one single local ACID transaction**; Debezium tails `outbox_events` into Kafka so database state and published events never diverge.
7. **Log-Based CDC:** Tails database transaction logs (Postgres WAL, MySQL binlog) sequentially to capture `INSERT` (`c`), `UPDATE` (`u`), and hard `DELETE` (`d`) tombstones in exact commit `lsn` order with near-zero OLTP query impact.
8. **Signal-Table Incremental Snapshot:** Solves the multi-hour MVCC lock problem during initial CDC backfills of terabyte tables. A control signal triggers Debezium to read bounded primary-key chunks (`WHERE id BETWEEN a AND b`) interleaved with live WAL events, pausing/resuming safely on restarts.
9. **Dead Letter Queue (DLQ):** Prevents a single malformed "poison-pill" record (`"amount": "abc"`) from crashing a Kafka consumer group in an infinite restart loop. Schema/contract failures route to a side DLQ topic or S3 prefix tagged with `error_reason`, `schema_id`, and `original_offset` for inspection and replay.
10. **Idempotency Key:** Converts at-least-once delivery into effective-once sink state. Batch jobs use atomic partition overwrites (`REPLACE WHERE date = ...`), while streaming sinks deduplicate on deterministic `(tenant_id, event_id)` or `MERGE` using monotonic `source_lsn`.

## Stream Processing & Quality Gate Patterns (Patterns 11–14)

11. **Backpressure:** Prevents consumer `OutOfMemoryError` crashes during `5x` traffic bursts. Instead of buffering unbounded queues in heap, bounded channels signal upstream operators (Flink credit-based flow control, Kafka consumer `pause()`, or HTTP `429`) to slow intake gracefully until downstream sinks catch up.
12. **Watermark & Side Output:** Bounds stateful streaming memory over out-of-order event time (`watermark = max_seen_event_ts - allowed_lateness`). Once the watermark passes a window's end, the window closes and emits results; stragglers arriving past the watermark route to a **late side output** reconciled later by batch `MERGE`.
13. **Circuit Breaker:** Halts downstream publication automatically when data anomalies breach safety thresholds (`0` rows, `> 20%` volume drop vs. same-weekday baseline, `pk_duplicates > 0`, or critical `NULL` spike), keeping broken runs from poisoning executive dashboards.
14. **Write-Audit-Publish (WAP):** Implements circuit breakers cleanly on lakehouse tables (Iceberg/Nessie). Transforms **Write** to an isolated audit branch or zero-copy clone, execute **Audit** SQL checks on that branch, and atomically **Publish** by fast-forwarding `main` only if all blockers pass.

## Serving, Governance & Privacy Patterns (Patterns 15–18)

15. **Data Mesh:** Decentralizes ownership when a central DE team becomes a bottleneck across dozens of business domains. Domain teams own and serve governed "data products" with explicit SLAs and schemas, while a central platform team provides self-serve ingestion, Iceberg catalogs, and federated governance tooling.
16. **Semantic Layer:** Centralizes metric definitions (`Net Revenue = gross - refunds - tax`, `Active User`) in one governed layer (dbt MetricFlow, Cube, Looker) so Tableau, Python notebooks, and reverse-ETL APIs never compute conflicting numbers for the same KPI.
17. **Online / Offline Feature Store:** Eliminates ML **training-serving skew** by computing feature definitions once and writing to two synchronized stores: an **Offline Iceberg store** supporting point-in-time (`ASOF`) training joins without future leakage, and an **Online Redis/DynamoDB store** serving `< 15 ms` inference lookups.
18. **Crypto-Shredding:** Enforces GDPR/CCPA **Right to be Forgotten** across immutable WORM backups and Cold Glacier archives without expensive file rewrites. Each user's PII is encrypted with a per-user KMS/DEK key; deleting that single user's key renders all historical copies cryptographically unreadable forever.

## Complete 18-Pattern Quick Reference Table

| # | Pattern | Failure Mode Solved | Core Mechanism |
|---|---|---|---|
| **1** | **Medallion (Bronze/Silver/Gold)** | Unorganized data swamps | Immutable Bronze -> typed/deduped Silver -> business Gold |
| **2** | **Lambda Architecture** | Fast + accurate views | Dual speed + batch paths merged at read (high drift risk) |
| **3** | **Kappa Architecture** | Dual-codebase drift | Single streaming engine; replays re-read immutable log |
| **4** | **Async Compaction** | Small-file query slowdown | Offline merge of tiny commits into `128–512 MB` Parquet |
| **5** | **Hot / Warm / Cold Tiering** | Multi-year storage bloat | Age-based moves across Standard -> IA -> Glacier |
| **6** | **Transactional Outbox** | DB + Kafka dual-write bugs | App writes state + event in 1 DB ACID tx; CDC tails outbox |
| **7** | **Log-Based CDC** | Polling load & missed deletes | Sequential WAL/binlog read (`c`/`u`/`d` + LSN order) |
| **8** | **Incremental Snapshot** | OLTP locks during backfills | Bounded PK chunk reads interleaved with live WAL |
| **9** | **Dead Letter Queue (DLQ)** | Poison-pill consumer crashes | Isolates malformed events with error metadata for replay |
| **10** | **Idempotency Key** | Duplicate retries | Deterministic `(event_id)` `MERGE` or `REPLACE WHERE` |
| **11** | **Backpressure** | OOM crashes under bursts | Bounded queues slow upstream producers/operators |
| **12** | **Watermark** | Unbounded late-event state | `max_ts - allowed_lateness` closes windows + side output |
| **13** | **Circuit Breaker** | Silent bad-data propagation | Stops pipeline on volume/null/PK/schema threshold breach |
| **14** | **Write-Audit-Publish (WAP)** | Broken batches hitting BI | Write to branch -> audit -> atomic pointer fast-forward |
| **15** | **Data Mesh** | Central DE team bottleneck | Domain-owned data products + federated platform tooling |
| **16** | **Semantic Layer** | Conflicting KPI definitions | Centralized metric logic shared across BI & APIs |
| **17** | **Online/Offline Feature Store** | Training-serving ML skew | Shared transform -> Iceberg (`ASOF`) + Redis (`< 15 ms`) |
| **18** | **Crypto-Shredding** | GDPR deletes in Cold archives | Per-user encryption keys; key deletion erases PII |

## Worked Examples

Let's implement and trace three core reliability patterns: **DLQ routing**, **Watermark + late side-output filtering**, and **Transactional Outbox SQL**.

**Example 1: Basic — DLQ routing for malformed ingress events**

```python runnable="python"
def route_with_dlq(events: list[dict]) -> tuple[list[dict], list[dict]]:
    valid, dlq = [], []
    for ev in events:
        if not ev.get("event_id") or not isinstance(ev.get("amount_cents"), int) or ev["amount_cents"] < 0:
            dlq.append({"payload": ev, "reason": "invalid_contract"})
        else:
            valid.append(ev)
    return valid, dlq

sample = [
    {"event_id": "e1", "amount_cents": 2500},
    {"event_id": "e2", "amount_cents": "-10"},  # string poison pill
    {"event_id": "", "amount_cents": 100},     # missing key
]
ok, bad = route_with_dlq(sample)
print("valid:", len(ok), "dlq:", len(bad), "reasons:", [b["reason"] for b in bad])
```

*Expected printed output:* `valid: 1 dlq: 2 reasons: ['invalid_contract', 'invalid_contract']`

*Step-by-step trace:*
1. Event `e1` has a non-empty `event_id` and integer `amount_cents = 2500 >= 0`, so it passes validation into `valid`.
2. Event `e2` arrives with `"amount_cents": "-10"` (a string poison pill that would raise `TypeError` in downstream math). `isinstance(..., int)` catches it and routes the payload plus `"reason": "invalid_contract"` to `dlq`.
3. Event `3` has an empty `event_id = ""`, failing the primary-key guard and routing to `dlq` without blocking `e1` or crashing the consumer loop.

**Example 2: Practical pipeline case — Watermark + late-event side output**

```python runnable="python"
def evaluate_watermark(events: list[dict], max_seen_ts: int, allowed_lateness: int) -> dict:
    watermark = max_seen_ts - allowed_lateness
    on_time, late_side_output = [], []
    for ev in events:
        if ev["event_ts"] >= watermark:
            on_time.append(ev["id"])
        else:
            late_side_output.append(ev["id"])
    return {"watermark": watermark, "on_time": on_time, "late_reconcile": late_side_output}

print(evaluate_watermark([{"id": "a", "event_ts": 95}, {"id": "b", "event_ts": 70}], max_seen_ts=100, allowed_lateness=15))
```

*Expected printed output:* `{'watermark': 85, 'on_time': ['a'], 'late_reconcile': ['b']}`

*Step-by-step trace:*
1. Given `max_seen_ts = 100` and `allowed_lateness = 15`, the streaming watermark advances to `100 - 15 = 85`.
2. Event `a` (`event_ts = 95 >= 85`) is inside the open window and joins `on_time`.
3. Event `b` (`event_ts = 70 < 85`) arrived `30` seconds behind event time, past the `15`-second watermark. Rather than holding all historical windows in RocksDB forever or silently dropping `b`, it routes to `late_reconcile` for an asynchronous Silver `MERGE` sweep.

**Example 3: Edge case — Transactional Outbox vs. dual writes**

```python reference="Transactional Outbox SQL"
-- Single ACID transaction inside the service database:
BEGIN;
  UPDATE orders SET status = 'paid' WHERE order_id = 9001;
  INSERT INTO outbox_events (id, aggregate_id, event_type, payload)
  VALUES ('evt-9001-paid', '9001', 'OrderPaid', '{"amount": 49.00}');
COMMIT;
-- Debezium tails outbox_events -> Kafka guarantees DB + Event never diverge.
```

*Step-by-step trace:*
1. Without an outbox, a checkout service commits `UPDATE orders` in Postgres and then calls `kafka_producer.send(...)`. If the pod crashes between those two network calls, Postgres shows `paid` while billing/analytics never receives `OrderPaid`.
2. With Transactional Outbox, both `UPDATE orders` and `INSERT INTO outbox_events` succeed or roll back atomically inside one Postgres commit; Debezium reads `outbox_events` from the WAL and reliably emits `evt-9001-paid` to Kafka.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Swallowing malformed events silently (`except Exception: pass`) or letting a poison-pill JSON string crash and infinitely restart a Kafka consumer group.
  *Failure mechanic:* Silent catches permanently lose revenue/telemetry records without any audit trail, while uncaught exceptions stall an entire partition for hours until manual offset skipping.
- ✅ **Right:** Route contract failures into an observable **Dead Letter Queue (DLQ)** with error reason, payload, and offset metadata, and alert when DLQ rate exceeds `> 0.5%`.
- ❌ **Wrong:** Implementing uncoordinated dual writes (service writes to Postgres, then synchronously calls Kafka or Redis outside a transaction) or dual Lambda pipelines without reconciliation.
  *Failure mechanic:* Network partitions create phantom orders missing from Kafka, while Lambda speed/batch paths drift on timezones and late events.
- ✅ **Right:** Use the **Transactional Outbox** pattern for atomic DB + event emission, and unify batch/streaming logic using **Kappa** or **Iceberg Medallion + WAP**.
- ❌ **Wrong:** Adopting **Data Mesh** or **Crypto-Shredding** in a 5-person startup with 2 databases.
  *Failure mechanic:* Federated Data Mesh governance and per-user KMS key orchestration add massive operational overhead that slows down small teams far more than a single well-modeled Medallion warehouse.
- ✅ **Right:** Introduce organizational/privacy complexity only at the inflection point—e.g., Data Mesh when central DE blocks `5+` domain teams, and Crypto-Shredding when immutable WORM archives must honor GDPR erasure.

## When to Use & Comparisons

| Scenario | Primary Pattern to Reach For | Runner-Up / Complementary Pattern |
|---|---|---|
| Microservice needs atomic DB commit + Kafka publish | **Transactional Outbox** | Log-Based CDC directly on domain table |
| Streaming job creates 20k tiny Parquet files/day | **Async Compaction** | Longer micro-batch trigger (`5m–15m`) |
| ML model sees lower accuracy in prod than offline eval | **Online/Offline Feature Store** | Point-in-time (`ASOF`) SQL validation gate |
| Executive dashboard breaks from upstream null/drop bug | **Write-Audit-Publish (WAP) + Circuit Breaker** | Same-weekday baseline anomaly alert |
| Different BI tools show conflicting "Active Users" | **Semantic Layer** | Gold certified star-schema marts |
| Need GDPR erasure across immutable Glacier archives | **Crypto-Shredding** or **Ingress Token Vault** | Batched Iceberg Merge-on-Read deletes (Hot/Warm) |

## Key Takeaways

- Combine Lesson `3.1`'s **16 sizing formulas/latency numbers** with this lesson's **18 architecture/reliability patterns** as a complete 34-item engineering design vocabulary.
- Protect every pipeline seam: **Outbox + CDC** at source capture, **Schema Registry + DLQ + Backpressure** at ingress, **Idempotency + Watermarks** in compute, and **WAP + Circuit Breakers** before Gold publication.
- Never trust uncoordinated dual writes between a database and Kafka or between offline ML training scripts and online inference APIs—use **Transactional Outbox** and **Unified Feature Stores**.
- Decouple write freshness from read performance using **Async Compaction**, and decouple storage cost from compliance using **Tiering + Crypto-Shredding / Token Vaults**.
- Match architectural complexity to team scale: start with Unified Lakehouse Medallion + WAP before adding Data Mesh or multi-engine Lambda topologies.
