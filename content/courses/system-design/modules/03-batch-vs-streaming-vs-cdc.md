---
id: sd-03-batch-vs-streaming-vs-cdc
moduleId: mod-2
order: 3
title: "Batch API/File Ingestion vs Event Streaming vs Log-Based CDC"
estimatedMinutes: 15
tags: [Ingestion, CDC, Debezium, Kafka, Batch API]
---

## Matching Ingestion Patterns to Source Mutability and Freshness

Every analytical platform ingests data from three fundamentally different source shapes: **external files and REST APIs**, **high-velocity immutable event streams**, and **mutable operational databases**.

> **Key Idea:** Match ingestion mechanics to source physics—**Batch APIs** for Stripe/Salesforce/SFTP drops, **Event Streaming** for mobile/IoT/gateway logs, and **Log-Based CDC** for live Postgres/MySQL/SQL Server `INSERT`, `UPDATE`, and `DELETE` transactions.

Choosing the wrong pattern causes silent data corruption or production outages:

- **Under-engineering mutable OLTP:** Polling Postgres `orders` every 5 minutes with `SELECT * FROM orders WHERE updated_at > last_ts` misses hard `DELETE`s, skips out-of-order commits, and contends with checkout CPU and buffer cache.
- **Over-engineering small batch drops:** Standing up Kafka and Debezium for a daily 50 MB SaaS billing report adds unnecessary brokers, connectors, and toil.

Select your ingestion mechanism by inspecting **source mutability**, **load isolation**, **delete visibility**, and **freshness requirements**:

```diagram title="Three Core Ingestion Patterns"
[1. Batch API]     Timer ──▶ Cursor + Backoff ──▶ Bronze Parquet
[2. Event Stream]  App   ──▶ Collector + Reg  ──▶ Kafka ──▶ Sink
[3. Log-Based CDC] WAL   ──▶ Debezium         ──▶ Kafka ──▶ MERGE
```

## Batch API and File Ingestion Mechanics

External SaaS platforms (Stripe, HubSpot, Zendesk) and B2B partners expose paginated REST/GraphQL endpoints or object-store drops (S3/SFTP) rather than internal database logs. A robust batch extractor follows four steps:

- **Durable cursor:** Persist a **high-watermark cursor** (or pagination token) in a state store.
- **Bounded pagination:** Fetch pages sequentially or in bounded parallel windows.
- **Resilient retries:** Apply **exponential backoff with jitter** on `HTTP 429` (rate limit) and `5xx` responses.
- **Immutable landing:** Write raw JSON/CSV pages into **Bronze storage** partitioned by `ingest_date`.

> **Watch Out:** Always enforce **commit-after-write ordering**—advance the persisted pagination cursor *only after* the Bronze file write and checksum verification succeed. If a worker crashes after advancing the cursor, those records vanish until you run a manual backfill.

## Event Streaming Ingestion Mechanics

Applications, browsers, and IoT gateways emit **immutable facts** (`UserClickedButton`, `SensorReadingRecorded`) not yet stored in any OLTP database.

Producers send payloads to an HTTP/gRPC collector (or Kafka SDK), which validates schemas via a **Schema Registry**, routes poison pills to a **Dead Letter Queue (DLQ)**, and appends valid records to Kafka or Kinesis.

Kafka guarantees **strict ordering only within a single partition**, determined by the partition key (e.g., `user_id` or `device_id`). Setting `acks=all` with `min.insync.replicas=2` (`RF=3`) prevents data loss on broker crashes, while producer batching (`linger.ms`, `batch.size`) amortizes network round trips.

## Query-Based CDC vs. Log-Based CDC Internals

When syncing mutable OLTP tables (`orders`, `inventory`, `users`), teams often start with **Query-Based CDC** (`SELECT ... WHERE updated_at >= :last_cursor`) because it only needs read SQL credentials. However, query-based CDC has four structural flaws:

1. **Invisible Hard Deletes:** A `DELETE FROM orders WHERE id = 42` removes the row completely; no `SELECT` query can detect a row that no longer exists.
2. **Missed Intermediate State Transitions:** If an order moves `created -> paid -> refunded` between two 5-minute polls, polling sees only `refunded` and loses conversion funnel timing.
3. **Long-Running Transaction Gaps:** If transaction `T1` starts at `10:00:00` (`updated_at = 10:00:00`) and commits at `10:00:25`, a poll running at `10:00:10` advances the watermark to `10:00:10` and permanently misses `T1`!
4. **OLTP Load Spikes:** Repeated range scans on `updated_at` pollute the primary database's buffer pool and contend with live checkout queries.

**Log-Based CDC** (e.g., Debezium reading Postgres Write-Ahead Log (`WAL`) via logical replication slots, or MySQL `binlog`) eliminates all four flaws. Because the database already writes every committed change sequentially to its transaction log for crash recovery, Debezium reads with near-zero query overhead.

- **Deletes and images:** Captures explicit before/after images plus delete tombstones (`op = 'c' | 'u' | 'd'`).
- **Exact ordering:** Preserves commit order via the **Log Sequence Number (`lsn`)** and never misses in-flight transactions.

| Pattern | How Changes Are Captured | Hard Deletes Captured? | Source DB Impact | Ordering Guarantee | Best Fit |
|---|---|---|---|---|---|
| **Batch API / File** | Scheduled pull via cursor/offset or S3 event trigger | Only if API provides a deleted endpoint/tombstone | Low (rate-limited HTTP client) | Per-page / cursor window | SaaS APIs (Stripe, Salesforce), partner drops |
| **Query-Based CDC** | Repeated `SELECT ... WHERE updated_at > ?` | **No** (hard deletes vanish silently) | **High** (repeated index/table scans) | Flawed under clock skew & long txns | Legacy DBs without WAL/binlog access |
| **Log-Based CDC** | Tails DB transaction log (WAL / binlog) | **Yes** (`op='d'` + tombstone event) | **Near zero** (sequential log read) | Exact **LSN** commit order | Production OLTP tables needing accuracy |
| **Event Streaming** | Apps push immutable facts directly to broker | N/A (append-only events) | None (decoupled from DB) | Per-partition key order | Clickstream, telemetry, IoT, audit logs |

## Worked Examples

Let's simulate how **Query-Based Polling** misses hard deletes and intermediate transitions compared to **Log-Based CDC** (`op = 'c' | 'u' | 'd'`), and trace how downstream Silver tables apply tombstones safely.

Suppose an OLTP `orders` database commits four sequential WAL operations (`lsn 101–104`):

| `lsn` | `order_id` | `status` | `op` (WAL Operation) |
|---|---|---|---|
| `101` | `1` | `created` | `c` (insert) |
| `102` | `1` | `paid` | `u` (update) |
| `103` | `2` | `created` | `c` (insert) |
| `104` | `2` | `None` | `d` (hard delete) |

**Example 1: Basic — comparing query polling vs. log-based CDC events**

```python runnable="python"
oltp_wal_events = [
    {"lsn": 101, "order_id": 1, "status": "created", "op": "c"},
    {"lsn": 102, "order_id": 1, "status": "paid", "op": "u"},
    {"lsn": 103, "order_id": 2, "status": "created", "op": "c"},
    {"lsn": 104, "order_id": 2, "status": None, "op": "d"},
]

# Query polling only sees final committed table state at T_poll
polled_snapshot = {1: "paid"}  # order 2 was deleted before poll!
cdc_order_ids_seen = sorted({e["order_id"] for e in oltp_wal_events})

print("Polled sees orders:", list(polled_snapshot.keys()))
print("CDC WAL sees orders:", cdc_order_ids_seen)
```

*Expected printed output:*
- `Polled sees orders: [1]`
- `CDC WAL sees orders: [1, 2]`

*Step-by-step trace:*
1. Between poll `T_0` and poll `T_1`, order `1` transitions from `created` (`lsn=101`) to `paid` (`lsn=102`), while order `2` is created (`lsn=103`) and hard-deleted (`lsn=104`).
2. When query polling runs `SELECT * FROM orders` at `T_1`, only row `{1: "paid"}` remains in the B-tree table—order `2` has vanished completely (`polled_snapshot` has only `[1]`), and order `1`'s `created` timestamp is lost.
3. Log-based CDC reads every WAL record `101..104`, capturing both orders (`[1, 2]`), every intermediate status change, and the explicit delete operation `op = "d"` at `lsn = 104`.

**Example 2: Practical pipeline case — applying CDC tombstones (`op = 'd'`) to a Silver table**

```python runnable="python"
def apply_cdc_batch(silver_state: dict, cdc_batch: list[dict]) -> dict:
    latest_by_pk = {}
    for ev in cdc_batch:
        pk = ev["order_id"]
        if pk not in latest_by_pk or ev["lsn"] > latest_by_pk[pk]["lsn"]:
            latest_by_pk[pk] = ev

    for pk, ev in latest_by_pk.items():
        if ev["op"] == "d":
            silver_state.pop(pk, None)
        else:
            silver_state[pk] = {"status": ev["status"], "lsn": ev["lsn"]}
    return silver_state

silver = {1: {"status": "created", "lsn": 100}, 2: {"status": "created", "lsn": 100}}
batch = [
    {"lsn": 102, "order_id": 1, "status": "paid", "op": "u"},
    {"lsn": 104, "order_id": 2, "status": None, "op": "d"},
]
print(apply_cdc_batch(silver, batch))
```

*Expected printed output:* `{1: {'status': 'paid', 'lsn': 102}}`

*Step-by-step trace:*
1. Before the micro-batch runs, `silver` contains orders `1` and `2`, both at `lsn=100`.
2. Phase 1 (`latest_by_pk`): The micro-batch groups incoming CDC records by primary key (`order_id`), keeping only the record with the highest `lsn` per key. This prevents duplicate-key errors inside SQL `MERGE` when one order mutates multiple times within the same batch.
3. Phase 2 (`apply_cdc_batch`): For `order_id = 1` (`op = 'u'`, `lsn = 102`), Silver updates `status` to `'paid'`. For `order_id = 2` (`op = 'd'`, `lsn = 104`), `silver_state.pop(2, None)` deletes the row from Silver (or sets `_is_deleted = True` if preserving soft-delete history), preventing stale ghost orders from inflating revenue dashboards.

**Example 3: Edge case — rate-limited SaaS API batch ingestion**

| Step | Action | Failure Safeguard |
|---|---|---|
| **1. Read Cursor** | Load last committed cursor watermark from metadata store | Enables deterministic resume after crashes |
| **2. Fetch Page** | Call REST API (`Stripe` / `HubSpot`) with pagination token | Exponential backoff + jitter honoring `Retry-After` on `HTTP 429` |
| **3. Land Raw** | Write raw JSON page to Bronze partitioned by `ingest_date` | Verify object write success and checksum |
| **4. Commit Cursor** | Advance persisted cursor *only after* step 3 succeeds | Prevents silent drops if worker OOMs mid-page |

*Step-by-step trace:*
1. Worker reads `cursor = "evt_9900"` from durable state (e.g., DynamoDB or Postgres metadata table).
2. On `HTTP 429 Too Many Requests`, honoring `Retry-After` plus randomized jitter avoids thundering-herd retries across parallel workers.
3. Only after S3 confirms `PUT` success for the raw JSON page does the worker commit `cursor = "evt_10000"`. If the container gets OOM-killed during step 3, the restart safely re-fetches from `evt_9900`, and downstream Silver deduplicates on `event_id`.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Running `SELECT * FROM orders WHERE updated_at >= NOW() - INTERVAL '5 minutes'` on the primary OLTP database.
  *Failure mechanic:* Hard deletes disappear silently, long-running uncommitted transactions get skipped past the `updated_at` watermark, and repeated index scans degrade production checkout latency.
- ✅ **Right:** Use **Log-Based CDC** (Debezium tailing Postgres WAL / MySQL binlog) keyed by `(primary_key)` and ordered by `(source_lsn)`, reserving scheduled batch connectors for third-party REST APIs and partner files.
- ❌ **Wrong:** Enabling a Postgres logical replication slot for Debezium without monitoring slot lag (`pg_replication_slots`) or configuring a low-traffic **heartbeat table**.
  *Failure mechanic:* On a quiet database or crashed consumer, Postgres cannot recycle WAL segments held back by an inactive or un-acknowledged slot, eventually filling 100% of the primary OLTP disk and crashing the entire application!
- ✅ **Right:** Configure Debezium heartbeat queries (`heartbeat.interval.ms`), alert on WAL slot retention (`> 10 GB` or `> 30 min` lag), and automate slot protection runbooks.
- ❌ **Wrong:** Running a naive `SELECT *` initial snapshot on a 2 TB production table before starting CDC streaming.
  *Failure mechanic:* Long-running snapshot queries hold open MVCC snapshots or table locks for hours, blocking vacuuming (`autovacuum`) and bloating OLTP tables.
- ✅ **Right:** Use **Incremental Signal-Table Snapshots** (e.g., Debezium incremental snapshots), reading bounded primary-key chunks interleaved with live WAL events so no long lock or giant memory buffer is needed.

## When to Use & Comparisons

| Source Type | Recommended Ingestion | Key Operational Safeguards | Typical Freshness |
|---|---|---|---|
| **OLTP Postgres / MySQL** | Log-Based CDC (Debezium -> Kafka) | WAL replication slot alerts + heartbeat table + incremental snapshot | Seconds – 1 min |
| **Third-Party SaaS REST API** | Scheduled Batch Connector (Airbyte / custom) | `429` exponential backoff + commit cursor *after* Bronze write | 15 min – 24 hours |
| **App / Web Clickstream** | Event Collector -> Kafka / Kinesis | Schema Registry validation + DLQ + `user_id`/`session_id` partition key | Sub-second – 5 min |
| **Partner SFTP / S3 Drops** | Event-driven Object Trigger (S3 SQS -> Loader) | Manifest checksum + file-arrival SLA alert + idempotent filename tracking | Minutes – Hours |

**Rules of thumb:**
- Never install query-based polling on a tier-1 transactional database when logical replication / binlog access is available; if WAL access is truly forbidden by a legacy vendor, replicate to a dedicated read replica and require soft deletes (`deleted_at`) at the source.
- Always isolate **initial bulk snapshots** from **steady-state WAL tailing** using chunked primary-key signal tables.

## Key Takeaways

- Match ingestion mechanics to source physics: **Batch APIs** for external REST/files, **Event Streaming** for immutable telemetry, and **Log-Based CDC** for mutable OLTP tables.
- Query-based polling fails on hard `DELETE`s, long-running uncommitted transactions, and OLTP CPU/buffer contention; Log-Based CDC solves all three via sequential WAL reading.
- Always order CDC mutations by monotonic **`source_lsn`** (not wall-clock timestamps) and explicitly handle `op = 'd'` tombstones in downstream `MERGE` pipelines.
- Protect the source OLTP database when running Log-Based CDC by monitoring **WAL replication slot lag**, enabling **heartbeats**, and using **incremental chunked snapshots**.
- For batch REST APIs, make extraction restart-safe by advancing pagination cursors **only after** Bronze object writes succeed.
