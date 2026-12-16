---
id: sf-15-streams-metadata-action
moduleId: sf-mod-7
order: 1
title: Streams (Standard, Append-Only, Insert-Only) & METADATA$ACTION
estimatedMinutes: 15
tags: [Streams, CDC, METADATA$ACTION, Incremental Processing]
linkedChallengeIds: [sf-ch-3]
---

## Transactional Change Data Capture with Snowflake Streams

Without Change Data Capture (CDC), an hourly pipeline must either scan an entire 5 TB source table repeatedly or rely on fragile watermark filters like `WHERE updated_at > last_run`. Timestamp watermarks silently break whenever an upstream application hard-deletes a row (no row exists to carry a new `updated_at`), backfills late-arriving records, or modifies a row without bumping its timestamp.

### Streams as Transactional Offset Bookmarks

A Snowflake **Stream** solves incremental CDC without copying any source data into a separate staging queue. Instead, a Stream acts like a **transactional offset bookmark** pinned to a specific Time Travel version of a table, directory table, dynamic table, or view. When you query the Stream, Snowflake computes the exact net delta (`INSERT`, `UPDATE`, `DELETE`) between the Stream's current offset and the source object's current transactional state—preserving hard deletes, updates, and multi-statement changes cleanly.

### Tracking Mutations via `METADATA$ACTION` and Offset Advancement

Understanding how Stream modes work, how `METADATA$ACTION` and `METADATA$ISUPDATE` encode row mutations, and exactly when an offset advances (or goes stale!) is the foundation of reliable incremental pipelines in Snowflake.

```diagram title="Snowflake Stream Offset Advancement (Consume via DML)"
[Source Table] ─(Offset T1)─▶ [Stream: METADATA$ACTION / ISUPDATE]
                                    │
   SELECT alone keeps Offset T1!    ├─▶ [DML: MERGE / INSERT / CTAS]
                                    │     └── COMMIT   ─▶ Advances to T2
                                    │     └── ROLLBACK ─▶ Keeps T1!
```

## Stream Types: Standard vs. Append-Only vs. Insert-Only

Snowflake provides three Stream modes tailored to different source objects and mutation patterns:

| Stream Type | DDL Parameter | Tracks `INSERT` | Tracks `UPDATE` & `DELETE` | Supported Source Objects | Best For |
|---|---|---|---|---|---|
| **Standard Stream** | Default (`APPEND_ONLY = FALSE`) | Yes | **Yes** (update emits `DELETE` + `INSERT` pair) | Standard tables, Dynamic Tables, Directory tables, Views | Mutable transactional tables needing full `MERGE` + deletes |
| **Append-Only Stream** | `APPEND_ONLY = TRUE` | Yes | **No** (ignores updates & deletes) | Standard tables, Dynamic Tables | High-volume append logs, event streams, immutable Bronze tables |
| **Insert-Only Stream** | `INSERT_ONLY = TRUE` | Yes | **No** (tracks newly added files only) | **External Tables** & Apache Iceberg tables | Cloud data lake landings (`S3` / `GCS` / `Azure`) |

**Why choose `APPEND_ONLY = TRUE` when you don't need deletes?** Standard Streams must compute net row diffs across updated and deleted micro-partitions. If a Bronze log table is strictly append-only (or you explicitly want to ignore historical purges/updates during downstream aggregation), an Append-Only Stream skips delta reconciliation against old partitions and delivers higher throughput.

## Metadata Columns & Net-Change Compression

Every Stream automatically projects all columns of its source table plus three hidden metadata columns:

- **`METADATA$ACTION` (`'INSERT'` or `'DELETE'`):** Indicates whether the row was added or removed relative to the Stream's offset. Notice there is **no `'UPDATE'` value**!
- **`METADATA$ISUPDATE` (`TRUE` or `FALSE`):** Distinguishes an actual insert/delete from a paired update.
  - Pure `INSERT` -> `('INSERT', FALSE)`
  - Pure `DELETE` -> `('DELETE', FALSE)`
  - `UPDATE` -> **two rows** sharing the exact change version: the before-image as `('DELETE', TRUE)` and the after-image as `('INSERT', TRUE)`!
- **`METADATA$ROW_ID`:** A unique, immutable 40-character internal row identifier that stays constant across the `DELETE`/`INSERT` pair of an update, letting you correlate or trace individual row versions.

**Stream Offset Compression:** Because a Stream reports the *net* change between `Offset T1` and `NOW`, if a row is inserted at `08:00` and deleted at `08:15` before the Stream is ever consumed, those two actions cancel out in a native Snowflake Stream (the row does not appear at all at `08:30`—unless `SHOW_INITIAL_ROWS = TRUE` was only used on initial read). By contrast, if rows arrive across multiple batches or are replayed into a CDC log table like our `cdc_orders_stream` fixture, deduplicating per primary key before `MERGE` is mandatory so `MERGE` never fails with `Duplicate row detected during DML action`.

## Offset Advancement & The 14-Day Staleness Trap

Two operational invariants govern every Stream in production:
1. **DML Commit Advances the Offset; `SELECT` Does Not:** Running `SELECT * FROM my_stream` or `SELECT SYSTEM$STREAM_HAS_DATA('my_stream')` is strictly read-only—the offset remains pinned at `T1`. The offset advances to `T2` **only when a DML transaction (`INSERT`, `UPDATE`, `DELETE`, `MERGE`, `CREATE TABLE ... AS SELECT`, `COPY INTO`) reads the Stream and commits**. If that DML fails or rolls back, the offset stays safely at `T1` for automatic retry!
2. **Staleness Beyond Retention (`MAX_DATA_EXTENSION_TIME_IN_DAYS`):** A Stream relies on Time Travel micro-partitions on the source table to compute deltas from `T1`. Snowflake automatically extends retention on the source table up to `MAX_DATA_EXTENSION_TIME_IN_DAYS` (default **14 days**). If a Stream remains unconsumed beyond the larger of `DATA_RETENTION_TIME_IN_DAYS` and `MAX_DATA_EXTENSION_TIME_IN_DAYS`, Snowflake marks the Stream **stale** (`STALE = TRUE` in `SHOW STREAMS`) and querying it throws an error—requiring you to recreate the Stream and perform a manual backfill!

## Worked Examples

Look at `cdc_orders_stream` (`cdc_events` dataset), modeling a Standard Stream snapshot where `REC-1` was inserted and later updated, `REC-2` was inserted and later hard-deleted, `REC-3` was inserted, and `REC-4` was updated:

| record_id | customer_id | status | amount | updated_at | metadata_action | metadata_is_update |
|---|---|---|---|---|---|---|
| REC-1 | C-10 | PENDING | 120.00 | 2026-03-02 08:00:00 | INSERT | FALSE |
| REC-1 | C-10 | PENDING | 120.00 | 2026-03-02 08:05:00 | DELETE | TRUE |
| REC-1 | C-10 | PAID | 135.00 | 2026-03-02 08:05:00 | INSERT | TRUE |
| REC-2 | C-20 | PAID | 500.00 | 2026-03-02 08:10:00 | INSERT | FALSE |
| REC-2 | C-20 | PAID | 500.00 | 2026-03-02 08:30:00 | DELETE | FALSE |
| REC-3 | C-30 | PAID | 210.00 | 2026-03-02 09:00:00 | INSERT | FALSE |
| REC-4 | C-10 | REFUNDED | 45.00 | 2026-03-02 09:15:00 | INSERT | TRUE |

**Example 1: Basic — creating a Stream and checking `SYSTEM$STREAM_HAS_DATA`**

```sql reference="Snowflake Stream DDL"
CREATE OR REPLACE STREAM ANALYTICS_DB.RAW.RAW_ORDERS_STREAM
  ON TABLE ANALYTICS_DB.RAW.RAW_ORDERS
  APPEND_ONLY = FALSE
  SHOW_INITIAL_ROWS = TRUE; -- Optional: emits existing table rows on first read!

-- Non-destructive check used by orchestrators/Tasks (runs in Cloud Services):
SELECT SYSTEM$STREAM_HAS_DATA('ANALYTICS_DB.RAW.RAW_ORDERS_STREAM');
```

*Step-by-step trace:*
- `APPEND_ONLY = FALSE` configures a Standard Stream that captures `INSERT`, `UPDATE`, and `DELETE` mutations.
- `SHOW_INITIAL_ROWS = TRUE` seeds the Stream with all rows already inside `RAW_ORDERS` as `'INSERT'` records for the very first consumer commit; without it, the Stream starts empty at the current timestamp and captures only future DML.
- `SYSTEM$STREAM_HAS_DATA(...)` inspects partition metadata in Cloud Services—returning `TRUE` or `FALSE` with zero warehouse compute and without moving the offset.

**Example 2: Practical — reducing multiple Stream mutations per key down to final net action**

```sql runnable="snowflake" dataset="cdc_events"
SELECT
  record_id,
  customer_id,
  status,
  amount,
  metadata_action,
  metadata_is_update
FROM cdc_orders_stream
QUALIFY ROW_NUMBER() OVER (
  PARTITION BY record_id
  ORDER BY updated_at DESC, IFF(metadata_action = 'INSERT', 1, 0) DESC
) = 1
ORDER BY record_id;
```

*Expected output:*

| record_id | customer_id | status | amount | metadata_action | metadata_is_update |
|---|---|---|---|---|---|
| REC-1 | C-10 | PAID | 135.0 | INSERT | TRUE |
| REC-2 | C-20 | PAID | 500.0 | DELETE | FALSE |
| REC-3 | C-30 | PAID | 210.0 | INSERT | FALSE |
| REC-4 | C-10 | REFUNDED | 45.0 | INSERT | TRUE |

*Step-by-step trace:*
1. `PARTITION BY record_id` groups all events for each key (`REC-1` has 3 rows, `REC-2` has 2 rows, `REC-3` has 1 row, `REC-4` has 1 row).
2. `ORDER BY updated_at DESC` sorts the latest mutation timestamp first. For `REC-1`, two rows share `08:05:00` (the update's `'DELETE'` before-image and `'INSERT'` after-image). The tie-breaker `IFF(metadata_action = 'INSERT', 1, 0) DESC` guarantees `'INSERT'` (`1`) beats `'DELETE'` (`0`), so `('REC-1', 'C-10', 'PAID', 135.0, 'INSERT', TRUE)` wins `ROW_NUMBER() = 1`.
3. For `REC-2`, the `08:30:00` `'DELETE'` (`FALSE`) outranks the `08:10:00` `'INSERT'` (`FALSE`), emitting `('REC-2', ..., 'DELETE', FALSE)` so downstream `MERGE` deletes `REC-2` cleanly.
4. Notice we did **not** put `WHERE metadata_action = 'INSERT'` in the query—filtering out `'DELETE'` rows before `MERGE` would leave deleted records orphaned forever in the target table!

**Example 3: Edge case — multi-consumer fan-out rule**

Suppose both a `SILVER_ORDERS` pipeline and an `AUDIT_LOG` pipeline need to consume changes from `RAW_ORDERS`:

```sql reference="Dedicated Stream Per Consumer Pattern"
CREATE OR REPLACE STREAM RAW_ORDERS_STREAM_FOR_SILVER ON TABLE RAW_ORDERS;
CREATE OR REPLACE STREAM RAW_ORDERS_STREAM_FOR_AUDIT  ON TABLE RAW_ORDERS;
```

*Step-by-step trace:*
- Each Stream maintains only its own lightweight offset pointer (`0` extra storage bytes).
- When `T_SILVER_MERGE` commits a `MERGE` using `RAW_ORDERS_STREAM_FOR_SILVER`, *only* that Stream's offset advances; `RAW_ORDERS_STREAM_FOR_AUDIT` remains untouched at its previous offset so the audit job still sees every single mutation independently.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Having two separate Tasks or dbt models read from the **same** Stream object (`RAW_ORDERS_STREAM`).
  *Failure mechanic:* Whichever DML transaction commits first advances the single shared Stream offset to `NOW`, causing the second pipeline to read **zero rows** and silently lose CDC data.
- ✅ **Right:** Always create **one dedicated Stream per independent consumer** (`STREAM_FOR_SILVER`, `STREAM_FOR_AUDIT`) on the source table—Streams store no duplicate data and carry negligible metadata cost.

- ❌ **Wrong:** Running `MERGE INTO target USING stream ...` without filtering or collapsing `UPDATE` pairs (`METADATA$ACTION = 'DELETE' AND METADATA$ISUPDATE = TRUE`), or filtering `WHERE METADATA$ACTION <> 'DELETE'` before `MERGE`.
  *Failure mechanic:* If a Stream emits both the `'DELETE'` (`ISUPDATE = TRUE`) and `'INSERT'` (`ISUPDATE = TRUE`) rows for the same `record_id`, `MERGE` sees two matching source rows for one target row and fails with `Duplicate row detected during DML action`. Conversely, stripping `'DELETE'` rows drops hard-delete tombstones so deleted rows remain in `target`.
- ✅ **Right:** In a standard Snowflake `MERGE` reading a live Stream, either filter `WHERE NOT (METADATA$ACTION = 'DELETE' AND METADATA$ISUPDATE = TRUE)` (keeping `'INSERT'` updates and true `'DELETE'` tombstones where `ISUPDATE = FALSE`), or deduplicate by primary key with `QUALIFY ROW_NUMBER() = 1` ordering `INSERT` over `DELETE` on equal timestamps.

- ❌ **Wrong:** Creating a Stream on a source table and leaving it unconsumed for weeks while debugging downstream pipelines.
  *Failure mechanic:* Once `MAX_DATA_EXTENSION_TIME_IN_DAYS` (default `14` days) elapses without a DML consumption, the Stream becomes **stale** and permanently unreadable, forcing a drop/recreate and full table resync.
- ✅ **Right:** Monitor `STALE_AFTER` in `SHOW STREAMS`, schedule an alert if `DATEDIFF('hour', CURRENT_TIMESTAMP(), stale_after) < 48`, or consume Streams into a staging/audit table regularly even if downstream transforms are paused.

## When to Use & Comparisons

| Stream Mode | Emits Updates/Deletes? | Source Support | Typical Throughput & Use Case |
|---|---|---|---|
| **Standard** | Yes (`DELETE` + `INSERT` pairs) | Tables, Dynamic Tables, Views, Directory | Mutable Silver `MERGE` targets needing updates & hard deletes |
| **Append-Only** | No (new inserts only) | Standard & Dynamic Tables | High-throughput clickstreams, IoT telemetry, immutable Bronze logs |
| **Insert-Only** | No (new files only) | External Tables & Apache Iceberg Tables | Incrementally ingesting new Parquet/JSON files landed in S3/GCS/Azure |

**Rule of thumb:** Use **Standard Streams** whenever upstream rows can be updated or deleted; switch to **Append-Only** for strictly additive event tables; and use **Dynamic Tables** instead of manual Streams + Tasks when your transformations are declarative SQL joins/aggregations without custom procedural `MERGE` rules.

## Key Takeaways

- A Snowflake **Stream** is a zero-copy metadata offset bookmark—not a duplicate staging table.
- Updates appear in a Standard Stream as a paired **`('DELETE', ISUPDATE=TRUE)`** and **`('INSERT', ISUPDATE=TRUE)`**; handle both cleanly in `MERGE` so duplicate-key errors and missed deletes never occur.
- `SELECT` and `SYSTEM$STREAM_HAS_DATA()` never move the Stream offset; **only a committed DML transaction** reading the Stream advances its bookmark.
- Create **one Stream per consumer** so parallel pipelines never starve each other.
- Consume Streams before `STALE_AFTER` (governed by `DATA_RETENTION_TIME_IN_DAYS` and `MAX_DATA_EXTENSION_TIME_IN_DAYS`, default 14 days) to prevent irreversible staleness.
