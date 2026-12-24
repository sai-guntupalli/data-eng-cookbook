---
id: sd-04-schema-evolution-idempotency-replay
moduleId: mod-2
order: 4
title: "Schema Evolution, Idempotent Sinks & Replayability"
estimatedMinutes: 15
tags: [Schema Evolution, Idempotency, Replayability, Backfills, Contracts]
linkedChallengeIds: [sd-ch-2]
---

## Designing Pipelines for Schema Change, Retries, and Safe Replays

In production, pipelines never run cleanly once and remain frozen forever. Upstream teams add fields and deprecate columns, network timeouts trigger duplicate retries, and SQL logic bugs force six-month historical backfills.

> **Key Idea:** Without structural safeguards, routine change breaks production—renames crash Spark jobs, retries double-count revenue, and backfills overwrite live data or hit API rate limits.

Three core engineering properties keep pipelines resilient through constant change:

- **Compatible schema evolution:** Enforce non-breaking field changes across independent deployments.
- **Idempotent sinks:** Re-running a job or re-delivering an event yields the exact same table state.
- **Immutable replayable Bronze storage:** Reprocess historical bugs locally without re-hitting upstream sources.

Think of pipeline resilience as three concentric defense layers wrapping ingestion, transformation, and historical recovery:

```diagram title="Schema Guard, Idempotent Sink & Bounded Replay"
Producer ──▶ [Schema Registry] ──▶ Kafka / Bronze (Immutable Raw)
                  │                        │
                  ▼ (Breaking change)      ▼ (Safe / Replayed)
            [Dead Letter Queue]    [Idempotent MERGE / REPLACE WHERE]
```

## Schema Registry & Compatibility Modes

A **Schema Registry** (using Avro, Protobuf, or JSON Schema) enforces a formal data contract between producers and consumers by validating schema IDs at publish time. Depending on who upgrades first, registries enforce one of four compatibility modes:

| Compatibility Mode | Meaning | Required Deployment Order | When to Use |
|---|---|---|---|
| **Backward** | New schema can read data written with **old** schema | Upgrade **consumers first**, then producers | Lakehouse readers scanning historical Parquet files |
| **Forward** | Old schema can read data written with **new** schema | Upgrade **producers first**, then consumers | Producers shipping fields before all consumers deploy |
| **Full** | Both backward and forward compatible | Deploy producers & consumers in **any order** | Strict Tier-1 Kafka topics with independent teams |
| **None** | No compatibility check enforced | Unsafe in production | Sandbox/dev experiments only |

Only **adding an optional/nullable field (with a default value)** or **deleting an optional field (under Full/Forward rules)** preserves safe independent deployments.

### Expand-and-Contract Migrations

Breaking changes—renaming a column in place, changing `STRING` to `INT64`, or dropping a required field—must follow an **expand-and-contract migration**:

1. **Expand:** Add the new column (`amount_cents`).
2. **Dual-write:** Emit both old and new fields from the producer.
3. **Migrate:** Update all downstream SQL and consumers to read the new column.
4. **Contract:** Deprecate and remove the old field (`amt_cents`).

## Idempotent Sinks & Effective-Once Semantics

Distributed networks cannot guarantee "exactly-once delivery" end-to-end across heterogeneous systems; they deliver **at-least-once** (messages and Airflow tasks *will* retry on transient timeouts). You achieve **effective-once results** through **idempotent** sinks where applying `f(x)` twice produces the exact same state (`f(f(x)) = f(x)`).

Two patterns cover 95% of data engineering sinks:

1. **Atomic Partition Overwrite (`REPLACE WHERE` / `INSERT OVERWRITE`):** For batch SQL/Spark transforms partitioned by `event_date` or `event_hour`, never run `INSERT INTO` inside a retryable DAG. Instead, rewrite the entire target partition atomically (`REPLACE WHERE event_date = '2026-05-14'`) or swap an isolated WAP branch pointer. Re-running the task 10 times leaves the exact same rows.
2. **Deterministic Key `MERGE` / Upsert:** For streaming or CDC sinks, deduplicate incoming batches by `(primary_key)` keeping the highest monotonic `source_lsn` or `version`, then execute an atomic `MERGE INTO target USING source ON target.pk = source.pk WHEN MATCHED AND source.lsn >= target.lsn THEN UPDATE ...`.

## Immutable Bronze & Rate-Limited Backfill Planning

Replayability requires keeping **Bronze raw storage append-only and immutable** (storing raw payloads plus `ingest_ts`, `source_partition`, and `schema_version` as-is). When a Silver SQL join has a bug for the past 90 days, you do not hammer production APIs or Postgres again—you simply replay the fixed Silver/Gold logic directly from Bronze.

When you *do* need to backfill historical partitions (or re-hit a rate-limited source), naive `max_concurrency` triggers an outage. Always calculate **safe backfill wave concurrency** as `min(cluster_worker_slots, floor((api_rpm_limit * avg_partition_min) / reqs_per_partition))`, and execute oldest-to-newest (or newest-first if product teams need recent data first) in bounded waves with checkpoints.

## Worked Examples

Using `wap_and_backfill` (`SCHEMA_CHANGES`, `BACKFILL_SPEC`), let's audit schema migrations, implement an idempotent sink, and calculate safe backfill waves.

*(Uses preloaded fixture `wap_and_backfill` — click **View Setup** to inspect `SCHEMA_CHANGES` and `BACKFILL_SPEC`.)*

Suppose `SCHEMA_CHANGES` and `BACKFILL_SPEC` hold:
- `SCHEMA_CHANGES`: `ADD_NULLABLE_COLUMN`, `DROP_REQUIRED_COLUMN`, `WIDEN_INT32_TO_INT64`, `RENAME_COLUMN_IN_PLACE`
- `BACKFILL_SPEC`: `total_partitions = 365`, `avg_partition_min = 9.0`, `max_worker_slots = 32`, `api_rpm_limit = 120`, `reqs_per_partition = 60`, `wave_overhead_min = 1.5`

**Example 1: Basic — auditing schema changes before deployment**

```python runnable="python" dataset="wap_and_backfill"
for item in SCHEMA_CHANGES:
    status = "SAFE_FULL" if (item["backward"] and item["forward"]) else "REQUIRES_MIGRATION"
    print(f"{item['change']} ({item['name']}): {status}")
```

*Expected printed output:*
- `ADD_NULLABLE_COLUMN (device_os_version): SAFE_FULL`
- `DROP_REQUIRED_COLUMN (merchant_id): REQUIRES_MIGRATION`
- `WIDEN_INT32_TO_INT64 (session_seq): REQUIRES_MIGRATION`
- `RENAME_COLUMN_IN_PLACE (amt_cents -> amount_cents): REQUIRES_MIGRATION`

*Step-by-step trace:*
1. `ADD_NULLABLE_COLUMN` (`backward=True`, `forward=True`): New consumers read historical rows as `NULL`/default, and old consumers ignore the unknown new field—so it prints `SAFE_FULL`.
2. `DROP_REQUIRED_COLUMN` (`backward=False`, `forward=False`): Breaks both old consumers expecting `merchant_id` and historical validation contracts—prints `REQUIRES_MIGRATION`.
3. `WIDEN_INT32_TO_INT64` (`backward=True`, `forward=False`): New `INT64` readers can safely read historical `INT32` files (`backward=True`), *but* un-upgraded `INT32` consumers crash or overflow on `64-bit` values (`forward=False`), requiring consumers to upgrade first.
4. `RENAME_COLUMN_IN_PLACE` (`backward=False`, `forward=False`): Breaks both directions and requires expand-and-contract (`add amount_cents -> dual-write -> migrate readers -> drop amt_cents`).

**Example 2: Practical pipeline case — idempotent sink deduplication with `(event_id)`**

```python runnable="python"
def idempotent_upsert(target_table: dict, incoming_events: list[dict]) -> dict:
    # Deduplicate duplicates caused by at-least-once Kafka delivery or task retries
    for ev in incoming_events:
        eid = ev["event_id"]
        existing = target_table.get(eid)
        if existing is None or ev["version"] >= existing["version"]:
            target_table[eid] = ev
    return target_table

table = {"e1": {"event_id": "e1", "version": 1, "amount": 50}}
retries = [
    {"event_id": "e1", "version": 1, "amount": 50},  # duplicate retry
    {"event_id": "e2", "version": 1, "amount": 80},  # new event
]
print(idempotent_upsert(table, retries))
```

*Expected printed output:* `{'e1': {'event_id': 'e1', 'version': 1, 'amount': 50}, 'e2': {'event_id': 'e2', 'version': 1, 'amount': 80}}`

*Step-by-step trace:*
1. `target_table` starts with `{"e1": {version: 1, amount: 50}}`.
2. Processing retry `e1` (`version=1`): `existing` is found, and `1 >= 1` overwrites `target_table["e1"]` cleanly with identical data (zero duplicate rows; notice that if out-of-order older version `0` arrived later, `0 >= 1` is `False`, preventing stale regression!).
3. Processing new event `e2`: `existing is None`, so `target_table["e2"]` is inserted. Re-running the entire `retries` batch 50 times always ends at the exact same two-entry dictionary.

**Example 3: Edge case — planning a rate-limited historical backfill**

```python runnable="python" dataset="wap_and_backfill"
import math

s = BACKFILL_SPEC
rate_slots = math.floor((s["api_rpm_limit"] * s["avg_partition_min"]) / s["reqs_per_partition"])
concurrency = min(s["max_worker_slots"], max(1, rate_slots))
waves = math.ceil(s["total_partitions"] / concurrency)
hours = round((waves * (s["avg_partition_min"] + s["wave_overhead_min"])) / 60.0, 2)
print({"concurrency": concurrency, "waves": waves, "total_hours": hours})
```

*Expected printed output:* `{'concurrency': 18, 'waves': 21, 'total_hours': 3.68}`

*Step-by-step trace:*
1. Each partition takes `9.0` minutes and makes `60` API requests (`6.67` requests/minute/partition).
2. At an API ceiling of `120` requests/minute, `rate_slots = floor((120 * 9.0) / 60) = 18` concurrent partitions.
3. Even though the Spark/Airflow cluster has `32` worker slots, `min(32, 18) = 18` throttles concurrency to `18` so we avoid `HTTP 429` retry storms.
4. `waves = ceil(365 / 18) = 21` waves. Each wave takes `9.0 + 1.5 = 10.5` minutes, totaling `(21 * 10.5) / 60 = 3.675` (`3.68`) hours for a full 1-year backfill.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Using `INSERT INTO silver.orders SELECT ...` inside scheduled batch jobs or manual backfills.
  *Failure mechanic:* Any Airflow task retry or second backfill run appends duplicate copies of every row, silently inflating revenue and KPI metrics until someone notices weeks later.
- ✅ **Right:** Make every batch transform an atomic partition overwrite (`REPLACE WHERE event_date = ...`) or deterministic key `MERGE` guarded by monotonic `version`/`lsn`.
- ❌ **Wrong:** Renaming a column directly (`amt_cents -> amount_cents`) or changing a column's type in a live Kafka Protobuf/Avro topic or Iceberg table without a migration plan.
  *Failure mechanic:* Either producers fail schema validation at ingress (dropping live events into DLQ) or downstream SQL/ML jobs crash with `AnalysisException: column not found`.
- ✅ **Right:** Enforce `FULL` or `BACKWARD` compatibility in a Schema Registry and execute breaking changes via **expand-and-contract** (add new field -> dual-write -> migrate readers -> drop old field).
- ❌ **Wrong:** Overwriting or deleting Bronze raw data after Silver builds, or launching `365` parallel backfill DAG runs at full cluster capacity against a third-party API or OLTP replica.
  *Failure mechanic:* Without immutable Bronze, fixing a Silver bug requires re-scraping external sources that may have expired; unbounded backfill concurrency triggers `429` lockouts or production database brownouts.
- ✅ **Right:** Keep Bronze **immutable and append-only** for cheap local replay, and throttle external backfills into bounded concurrency waves sized to upstream rate limits.

## When to Use & Comparisons

| Mechanism | How It Works | Strengths | Best Used For |
|---|---|---|---|
| **Partition Overwrite (`REPLACE WHERE`)** | Atomically replaces one date/hour partition in Iceberg/Delta | Zero duplicates on retries; fast partition-level backfills | Daily/hourly append-oriented batch aggregations |
| **Deterministic Key `MERGE`** | Upserts by `(pk)` using `source.lsn >= target.lsn` | Handles late updates, out-of-order events, and `DELETE` tombstones | CDC streams, mutable orders, multi-day late-data windows |
| **Immutable Bronze Replay** | Re-reads stored raw Bronze Parquet/Kafka offsets | Zero load on external APIs or OLTP DBs during bug recovery | Fixing Silver/Gold SQL bugs or training new ML features |
| **Bounded-Wave Backfill** | Runs `N` partitions per wave capped by downstream/API limits | Prevents `429` storms, OOMs, and warehouse queue starvation | Multi-month historical reloads from rate-limited sources |

## Key Takeaways

- Assume **at-least-once delivery** in every distributed queue and orchestrator; achieve **effective-once correctness** through idempotent sinks (`REPLACE WHERE` or deterministic `lsn`-ordered `MERGE`).
- Only adding nullable/defaulted fields is safe across uncoordinated deployments; renames, drops, and type changes require **expand-and-contract migrations**.
- Enforcing contracts in a **Schema Registry** catches breaking producer changes at ingress (routing poison pills to a DLQ) before they corrupt downstream Lakehouse tables.
- Keeping **Bronze raw storage immutable** turns multi-month transformation bugs into routine, zero-source-impact internal replays.
- Always cap backfill concurrency by the tightest external constraint (`API RPM`, OLTP IOPS, or warehouse slots) using explicit wave math.
