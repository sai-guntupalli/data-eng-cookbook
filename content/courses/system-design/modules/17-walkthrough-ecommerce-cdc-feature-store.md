---
id: sd-17-walkthrough-ecommerce-cdc-feature-store
moduleId: mod-8
order: 17
title: "Design an E-Commerce Order CDC + Feature Store Platform"
estimatedMinutes: 16
tags: [Blueprint, E-Commerce, CDC, Feature Store, Iceberg, Redis]
linkedChallengeIds: [sd-ch-1, sd-ch-5]
---

## Eliminating Training-Serving Skew with CDC and Unified Feature Stores

Modern e-commerce platforms run on live operational order tables (`orders`, `order_items`, `payments`, `shipments`) inside Postgres or MySQL. Downstream teams need those exact transactions for two very different workloads: **executive BI & finance reporting** (revenue, refunds, fulfillment SLAs) and **real-time ML personalization & delivery ETA prediction** (features such as *"orders placed in the last 30 days"* or *"refund rate over 90 days"* served in `< 15 ms` at checkout).

When data scientists write Python/SQL feature definitions in offline notebooks while backend engineers reimplement "similar" feature queries in Go/Java microservices, **training-serving skew** silently ruins model accuracy—the model sees one definition during training and another during live inference. Connecting **Log-Based CDC** -> **Iceberg Medallion** -> **Unified Online/Offline Feature Store** gives BI, offline ML training, and `< 15 ms` online inference a single synchronized source of truth.

A single WAL-backed CDC backbone drives transactional Lakehouse history and low-latency online feature vectors without touching primary OLTP checkout queries:

```diagram title="E-Commerce CDC + Online/Offline Feature Store"
Postgres WAL ─▶ [Debezium + Kafka (LSN)] ─▶ [Flink Feature Job]
                                                  │
          ┌───────────────────────────────────────┴─────────────┐
          ▼ (<15ms Online)                                      ▼
  [Redis (30d TTL)]                                   [Iceberg (ASOF)]
          │                                                     │
          ▼                                                     ▼
  [Checkout / Recs]                                   [BI / ML Train]
```

## Stage 1: Requirements & CDC Lifecycle Multiplier Math

Never size an OLTP CDC pipeline solely on new orders inserted (`12M orders/day`)! Every order mutates repeatedly across its lifecycle (`created -> authorized -> paid -> packed -> shipped -> delivered/refunded`). Using `ECOMMERCE_CDC_SPEC`: `12M` orders/day * `3.5` average updates/order equals **`42M` CDC events/day** (`~486` avg events/sec, `~1,944` peak events/sec at `4x` spike). At `1,200 B` per Debezium before/after envelope, raw CDC ingress reaches **`50.4 GB/day`** (`~2.33 MB/s` peak -> `4–8` Kafka partitions keyed by `order_id`).
- **Source Protection:** Debezium reads Postgres WAL sequentially with a heartbeat table and `pg_replication_slots` lag alerts; initial historical load uses an **Incremental Signal-Table Snapshot** so `autovacuum` never stalls on multi-hour MVCC locks.
- **Ingress PII Boundary:** Customer emails, shipping addresses, and phone numbers are tokenized via HMAC-SHA256 at CDC ingest (storing raw PII strictly in the KMS-encrypted PII Vault) so neither Iceberg nor Redis carries raw customer PII.

## Stage 2: Iceberg Silver History & Point-in-Time (`ASOF`) Offline Store

Bronze captures raw Debezium envelopes (`op = 'c'|'u'|'d'`, `source_lsn`). Silver executes an idempotent `MERGE` on `order_id` ordered strictly by **`source_lsn`** (processing `op = 'd'` tombstones explicitly) and maintains **SCD Type 2 / snapshot history** inside Iceberg.

Why does history matter for ML? To prevent **temporal data leakage** during model training. Suppose customer `u-101` placed an order at `ts=150` when their true 30-day order count was `2`, and placed another order at `ts=200` bringing their count to `5`. If your training query joins the `ts=150` label against *today's* current feature value (`5`), the model cheats using future events that hadn't happened yet at `ts=150`! Iceberg's **Offline Feature Store** uses **point-in-time (`ASOF`) joins** (`MAX(computed_ts) WHERE computed_ts <= order_ts`) so training data mirrors exact checkout-time reality.

## Stage 3: Single-Definition Feature Materialization to Redis (`< 15 ms`)

To eliminate **training-serving skew**, define every feature transformation **once** in a unified feature registry/pipeline (e.g., Flink + Feast):
- As Debezium order events flow through Kafka, Flink updates rolling per-user aggregates (`orders_30d`, `spend_30d`, `last_order_ts`) and dual-sinks each updated feature vector both to **Iceberg Offline Feature tables** (append historical feature snapshot for `ASOF` training) and **Redis Cluster** (`key = user_token`, `30`-day TTL, serving `< 15 ms` p99 reads to checkout and recommendation APIs).
- **Online RAM Sizing:** `15M` active users * `512 B` per feature vector * `1.4x` Redis hash/key overhead = **`10.75 GB` RAM**—fitting comfortably on a small Multi-AZ Redis cluster while nightly Iceberg reconciliation guarantees Redis never drifts.

| Layer / Store | Technology Choice | Latency / Freshness | Primary Invariant |
|---|---|---|---|
| **1. CDC Capture** | Postgres WAL -> Debezium -> Kafka (`order_id` key) | Seconds | Strict `source_lsn` order; heartbeat + incremental snapshot |
| **2. Silver Medallion** | Iceberg `MERGE` (`op='d'` aware) + PII tokens | `1–5 min` | Zero ghost deletes; `256 MB` compacted Parquet |
| **3. Offline Feature Store** | Iceberg Gold Feature Tables (`Hot/Warm/Cold`) | Batch / `ASOF` scans | Point-in-time (`computed_ts <= label_ts`) zero leakage |
| **4. Online Feature Store** | Redis Cluster (`user_token` key, `30d` TTL) | `< 15 ms` p99 | Single shared transform with Iceberg; Multi-AZ failover |

## Worked Examples

Using `blueprint_scenarios` (`ECOMMERCE_CDC_SPEC`), let's size the CDC stream and online Redis RAM, then implement and trace a leak-free point-in-time (`ASOF`) feature lookup.

*(Uses preloaded fixture `blueprint_scenarios` — click **View Setup** to inspect `ECOMMERCE_CDC_SPEC`.)*

Suppose `ECOMMERCE_CDC_SPEC` defines:
- `orders_per_day = 12,000,000`, `avg_cdc_envelope_bytes = 1200`, `updates_per_order = 3.5`
- `feature_ttl_days = 30`, `online_feature_bytes_per_user = 512`, `active_users = 15,000,000`

**Example 1: Basic — sizing daily CDC volume and online Redis feature RAM**

```python runnable="python" dataset="blueprint_scenarios"
spec = ECOMMERCE_CDC_SPEC
daily_cdc_events = spec["orders_per_day"] * spec["updates_per_order"]
daily_cdc_gb = (daily_cdc_events * spec["avg_cdc_envelope_bytes"]) / 1_000_000_000
online_redis_gb = (spec["active_users"] * spec["online_feature_bytes_per_user"] * 1.4) / 1_000_000_000
print({"daily_cdc_events": int(daily_cdc_events), "daily_cdc_gb": round(daily_cdc_gb, 2), "online_redis_gb": round(online_redis_gb, 2)})
```

*Expected printed output:* `{'daily_cdc_events': 42000000, 'daily_cdc_gb': 50.4, 'online_redis_gb': 10.75}`

*Step-by-step trace:*
1. `daily_cdc_events = 12,000,000 * 3.5 = 42,000,000` events/day (sizing on `12M` orders alone would underestimate Kafka/Flink load by `3.5x`!).
2. `daily_cdc_gb = (42,000,000 * 1,200 B) / 1e9 = 50.4 GB/day` raw CDC envelopes (`~10–12 GB/day` compressed in Bronze Parquet).
3. `online_redis_gb = (15,000,000 * 512 B * 1.4) / 1e9 = 10.752 GB` (`10.75 GB`), easily hosted on a 3-shard Multi-AZ Redis cluster with `30`-day TTL pruning inactive users automatically.

**Example 2: Practical pipeline case — preventing training-serving leakage via point-in-time (`ASOF`) lookup**

```python runnable="python"
def point_in_time_feature(order_ts: int, feature_history: list[dict]) -> int:
    # Only consider feature snapshots computed AT OR BEFORE the order timestamp
    valid = [f for f in feature_history if f["computed_ts"] <= order_ts]
    return max(valid, key=lambda f: f["computed_ts"])["orders_30d"] if valid else 0

history = [
    {"computed_ts": 100, "orders_30d": 2},
    {"computed_ts": 200, "orders_30d": 5},  # happened AFTER order at ts=150!
]
print("Orders_30d at ts=150:", point_in_time_feature(150, history))
```

*Expected printed output:* `Orders_30d at ts=150: 2`

*Step-by-step trace:*
1. We want the training feature value for an order placed at `order_ts = 150`.
2. `valid` filters `feature_history` with `computed_ts <= 150`: `{"computed_ts": 100, "orders_30d": 2}` passes (`100 <= 150`), while `{"computed_ts": 200, "orders_30d": 5}` is excluded (`200 > 150`).
3. `max(valid, key=...)` picks the most recent non-future snapshot (`computed_ts = 100`), returning `2`—identical to what the live checkout service read from Redis at `ts = 150`.

**Example 3: Edge case — dual-write consistency between Redis online store and Iceberg offline store**

```python reference="Feature Store Materialization"
# Never compute features separately in Python batch and Go online microservices!
# Instead, define the feature transform ONCE in Flink / Feast / Spark:
#   - Streaming job writes each updated feature vector to BOTH Redis (online) and Iceberg (offline)
#   - Nightly compaction + reconciliation verifies Redis TTL keys match Iceberg latest state.
```

*Step-by-step trace:*
1. Defining `orders_30d` in one Flink/Feast feature specification guarantees identical null handling, refund exclusions, and timezone cutoffs between online and offline stores.
2. When Redis experiences a node eviction or restart, a bounded backfill job replays the last `30` days of materialized feature state from Iceberg directly back into Redis without touching Postgres.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Sizing a CDC pipeline from daily order creation counts (`12M/day`) or polling Postgres with `SELECT * WHERE updated_at > ?` every 5 minutes.
  *Failure mechanic:* Underestimates CDC throughput by `3.5x` (every status transition emits a WAL event), misses hard `DELETE`s, and puts heavy scan load on the live checkout database.
- ✅ **Right:** Size on **total state transitions** (`orders * updates_per_order`), use **Debezium Log-Based CDC** ordered by `source_lsn`, and monitor WAL replication slot lag with heartbeat tables.
- ❌ **Wrong:** Joining ML training labels to a customer's *current* feature table (`JOIN user_features USING (user_id)`), or reimplementing feature SQL inside a separate Go/Java microservice.
  *Failure mechanic:* Future orders leak backward into historical training rows (inflating offline AUC while failing in production), and separate codebases inevitably drift on edge cases.
- ✅ **Right:** Execute **point-in-time (`ASOF`) joins** over Iceberg feature history for training, and feed both **Redis (`< 15 ms` online)** and **Iceberg (offline)** from one unified transform definition.
- ❌ **Wrong:** Storing raw customer emails/addresses inside Redis feature keys or deleting GDPR users only from Postgres while leaving Iceberg and Redis feature vectors untouched.
  *Failure mechanic:* Spreads PII across caches and feature archives, breaking GDPR compliance.
- ✅ **Right:** Key both Iceberg and Redis strictly on **tokenized `user_token` IDs** and propagate GDPR erasures simultaneously to the PII Vault, Redis (`DEL user_token`), and batched Iceberg Merge-on-Read deletes.

## When to Use & Comparisons

| Store / Component | Access Pattern | Latency SLA | Retention & Cost Profile |
|---|---|---|---|
| **Offline Feature Store (Iceberg)** | Batch column scans & `ASOF` training joins | Seconds – Minutes | Multi-year (`Hot 90d -> Warm 2y -> Cold 7y`), `~$1–$23/TB-mo` |
| **Online Feature Store (Redis / DynamoDB)** | Single `user_token` key-value lookup | `< 15 ms` p99 | `30–90` days TTL (`~10.75 GB` RAM), Multi-AZ HA |
| **BI Gold Marts (Iceberg / Warehouse)** | Star-schema `orders` + `order_items` aggregations | `5 min – 1 hr` freshness | Protected by WAP quality gates + Semantic Layer |

## Key Takeaways

- Always size OLTP CDC pipelines on **total state transitions** (`orders * updates_per_order`), not just initial row inserts (`42M` vs `12M` events/day).
- Protect the operational database using **Log-Based CDC (Debezium)** with replication slot monitoring, heartbeats, and **incremental signal-table snapshots**.
- Eliminate ML **training-serving skew** and **temporal leakage** by computing features once into both **Redis (`< 15 ms` online)** and **Iceberg (`ASOF` offline)**.
- Apply **ingress PII tokenization** and **cross-store GDPR erasure** consistently across Postgres, Iceberg Medallion layers, and Redis TTL caches.
- Verify offline-to-online parity nightly so Redis evictions or restarts can be self-healed deterministically from Iceberg.
