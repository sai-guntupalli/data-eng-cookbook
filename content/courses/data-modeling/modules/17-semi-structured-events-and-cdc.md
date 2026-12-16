---
id: dm-semi-structured-events-and-cdc
moduleId: mod-7
order: 3
title: Modeling Semi-Structured Events (Arrays, Structs, JSON) & CDC Streams
estimatedMinutes: 15
tags: [JSON, Arrays, Structs, CDC, Debezium, Tombstones, Deduplication]
---

## Ingesting Nested JSON Payloads and CDC Tombstone Streams

Modern data pipelines rarely begin with tidy, flat relational CSVs. Product analytics streams arrive from mobile and web SDKs as deeply nested **JSON** payloads (`user_id`, `device` structs, `items[]` arrays of arbitrary length), while operational databases replicate changes via **Change Data Capture (CDC)** tools like Debezium—emitting streams of `create` (`'c'`), `update` (`'u'`), snapshot-read (`'r'`), and `delete` (`'d'`) tombstone events.

Handling nested JSON and CDC logs carelessly at the Bronze → Silver boundary triggers two silent production disasters:
1. **Dropped Events on Empty Arrays:** Running a standard `CROSS JOIN UNNEST(items)` silently deletes every parent event (`page_view`) whose `items` array is empty (`[]`) or `NULL`.
2. **Zombie Record Resurrection:** Filtering `WHERE op <> 'd'` *before* deduplicating a CDC stream erases the delete tombstone, causing the earlier `'c'` or `'u'` row to bubble back up as latest state—resurrecting deleted users and canceled subscriptions!

## Nested JSON, Structs & Arrays: Bronze → Silver → Gold Strategy

Semi-structured payloads trade write flexibility for query ergonomics across the Medallion layers:
- **Bronze (Raw Landing):** Keep the untouched JSON/VARIANT payload (`raw_payload`) alongside envelope metadata (`event_id`, `event_ts`, `_ingested_at`). If the mobile team adds a new `coupon_code` field tomorrow, ingestion never breaks.
- **Silver (Typed & Flattened Contracts):** Extract high-value top-level fields (`user_id`, `event_name`) into strict SQL columns (`VARCHAR`, `TIMESTAMPTZ`) while optionally keeping `STRUCT` / `ARRAY<STRUCT>` for secondary metadata.
- **Gold (Star Facts):** When analysts need SQL `GROUP BY sku` or `SUM(qty)` over nested cart items (`items[]`), **explode (`UNNEST`)** the array into a child fact table (`fct_event_items`) keyed by `(event_id, item_idx)`. Always use **`LEFT JOIN UNNEST(...) ON true`** if parent events with empty arrays (`[]`) must stay visible, and remember never to sum parent-level measures (`cart_discount_usd`) after unnesting!

## Anatomy of a Debezium-Style CDC Log

A CDC stream captures every committed WAL (Write-Ahead Log) mutation in order:
- **`op` (Operation code):** `'r'` (initial snapshot read), `'c'` (insert/create), `'u'` (update), `'d'` (delete tombstone where `after` / business attributes are often `NULL`).
- **`ts_ms` (Source commit timestamp):** Millisecond wall-clock timestamp when the transaction committed.
- **`lsn` / `tx_id` / `pos` (Log Sequence Number):** Strictly monotonic WAL offset inside the source database. **Crucial:** A single OLTP transaction or high-throughput batch frequently commits an insert and an immediate update within the *same* millisecond (`ts_ms` ties!). Sorting solely by `ts_ms DESC` becomes non-deterministic—you **must** break ties with `lsn DESC`.

## CDC Deduplication Without Zombie Resurrection

```diagram title="CDC Deduplication: Rank ALL Ops BEFORE Filtering Deletes!"
Raw CDC Log for C-2:
  [lsn=102, ts=1714550001000, op='c', tier='FREE'] ─┐
  [lsn=103, ts=1714550009000, op='d', tier=NULL]   ─┴─▶ Rank by
                                            (ts_ms DESC, lsn DESC)
  Keep rn=1 ONLY: sees op='d' (lsn=103)
  THEN filter op <> 'd' (or _is_deleted = TRUE) ──▶ C-2 stays deleted!

WRONG: Filter op <> 'd' FIRST ─▶ lsn=102 gets rn=1 ─▶ ZOMBIE!
```

## Converting CDC Streams into Type 1 Current State vs. Type 2 History

Once deduplicated cleanly by `(ts_ms DESC, lsn DESC)`, a CDC log supports both downstream patterns:
- **Type 1 Current-State Mirror:** Rank all ops (`rn = 1`), then either exclude `op = 'd'` (`WHERE rn = 1 AND op <> 'd'`) or persist `_is_deleted = (op = 'd')` so downstream incremental models know which keys to soft-delete.
- **SCD Type 2 Historical Dimension:** Keep *every* genuine state transition in `ts_ms, lsn` order (collapsing consecutive identical `hash_diff` updates), compute `valid_to = LEAD(ts_ms)` across all events including `'d'`, and mark the `'d'` interval either as closed (`valid_to = delete_ts`) or active with `_is_deleted = true`.

## Worked Examples

Inspect `events_cdc`, containing `raw_events_json` (`EV-1` with 2 cart items, `EV-2` with an empty `items: []` array) and `stg_cdc_customers` (`5` CDC records across `C-1`, `C-2`, `C-3`).

**Example 1: Preserving Empty Arrays with `LEFT JOIN UNNEST` (`raw_events_json`)**

Extract typed scalar columns (`user_id`, `event_name`) and unnest `items[]` cleanly without losing `EV-2`:

*(Uses preloaded table `raw_events_json` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="events_cdc"
WITH parsed AS (
  SELECT
    event_id,
    event_ts,
    JSON_EXTRACT_STRING(payload, '$.user_id') AS user_id,
    JSON_EXTRACT_STRING(payload, '$.event') AS event_name,
    CAST(JSON_EXTRACT(payload, '$.items') AS JSON[]) AS items_arr
  FROM raw_events_json
)
SELECT
  p.event_id,
  p.user_id,
  p.event_name,
  JSON_EXTRACT_STRING(item, '$.sku') AS sku,
  CAST(JSON_EXTRACT(item, '$.qty') AS INTEGER) AS qty
FROM parsed p
LEFT JOIN UNNEST(p.items_arr) AS t(item) ON true
ORDER BY p.event_id, sku;
```

**Expected Output:**

| `event_id` | `user_id` | `event_name` | `sku` | `qty` |
| :--- | :--- | :--- | :--- | :--- |
| `EV-1` | `U-1` | `checkout` | `SKU-A` | `2` |
| `EV-1` | `U-1` | `checkout` | `SKU-B` | `1` |
| `EV-2` | `U-2` | `page_view` | `NULL` | `NULL` |

**Step-by-step trace:**
1. `parsed` pulls `user_id` and `event` as clean `VARCHAR` scalars and casts `$.items` to `JSON[]`.
2. `LEFT JOIN UNNEST(p.items_arr) AS t(item) ON true` expands `EV-1`'s 2-element array into two rows (`SKU-A qty=2`, `SKU-B qty=1`).
3. For `EV-2` (`page_view`), `items_arr` is empty (`[]`). An inner `CROSS JOIN UNNEST` would emit `0` rows and silently erase `EV-2` from user funnel counts! Using `LEFT JOIN ... ON true` preserves `EV-2` with `sku = NULL` and `qty = NULL`. (Note: if `$.items` itself can be JSON `null` or missing, wrap with `COALESCE(CAST(JSON_EXTRACT(payload, '$.items') AS JSON[]), [])` in production.)

**Example 2: CDC Latest-State Materialization Without Zombie Resurrection (`stg_cdc_customers`)**

Look at `stg_cdc_customers`: `C-1` was created (`lsn=100, FREE`) then updated (`lsn=101, PRO`); `C-2` was created (`lsn=102, FREE`) then deleted (`lsn=103, op='d'`); `C-3` was created (`lsn=104, ENT`).

*(Uses preloaded table `stg_cdc_customers` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="events_cdc"
WITH ranked AS (
  SELECT
    customer_id,
    op,
    ts_ms,
    lsn,
    tier,
    email,
    ROW_NUMBER() OVER (
      PARTITION BY customer_id
      ORDER BY ts_ms DESC, lsn DESC
    ) AS rn
  FROM stg_cdc_customers
)
SELECT
  customer_id,
  tier,
  email,
  op AS last_op
FROM ranked
WHERE rn = 1
  AND op <> 'd'
ORDER BY customer_id;
```

**Expected Output:**

| `customer_id` | `tier` | `email` | `last_op` |
| :--- | :--- | :--- | :--- |
| `C-1` | `PRO` | `ava@ex.com` | `u` |
| `C-3` | `ENT` | `cara@ex.com` | `c` |

**Step-by-step trace:**
1. Inside `ranked`, `ROW_NUMBER()` partitions by `customer_id` and sorts across **all operations** (`c`, `u`, and `d`) ordered by `(ts_ms DESC, lsn DESC)`.
2. `C-1` picks `lsn=101` (`op='u'`, `'PRO'`); `C-2` picks `lsn=103` (`op='d'`, `tier=NULL`) as `rn = 1`, pushing `lsn=102` (`op='c'`) down to `rn = 2`!
3. Only in the outer `WHERE rn = 1 AND op <> 'd'` do we filter out deletes: `C-2`'s `rn = 1` row has `op = 'd'` and is excluded, while `lsn=102` fails `rn = 1`—so `C-2` never returns as a zombie!

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Placing `WHERE op <> 'd'` inside the CDC deduplication CTE *before* `ROW_NUMBER()`. Removing delete tombstones beforehand promotes the previous `'c'` or `'u'` row to `rn = 1`, resurrecting deleted customers.
- ✅ **Right:** Rank **every** CDC event (`c`, `u`, `r`, `d`) first, keep `rn = 1`, and *then* filter `op <> 'd'` (or store `_is_deleted = (op = 'd')`).
- ❌ **Wrong:** Ordering CDC windows by `ts_ms DESC` alone without `lsn` / `offset` tie-breaking. Bulk jobs or fast app updates emit multiple events in the same millisecond, causing non-deterministic state flips on every pipeline rerun.
- ✅ **Right:** Always order CDC deduplication windows deterministically by `(ts_ms DESC, lsn DESC)`.
- ❌ **Wrong:** Using `CROSS JOIN UNNEST(items)` when building a Silver event table that downstream analysts also use to count total `page_view` or `session_start` events. Empty arrays silently drop parent events.
- ✅ **Right:** Either keep event-grain facts (`fct_events`) separate from line-exploded child facts (`fct_event_items`), or use `LEFT JOIN UNNEST(...) ON true` so zero-item events survive.
- ❌ **Wrong:** Parsing raw JSON strings repeatedly with `JSON_EXTRACT` inside 20 downstream Gold BI dashboards, burning compute and breaking whenever optional JSON keys change nesting.
- ✅ **Right:** Extract, cast, and contract-test core fields once in **Silver**; retain `raw_payload` in Bronze for schema recovery and ad-hoc deep dives.

## When to Use & Comparisons

| Semi-Structured / CDC Pattern | Best For | Tradeoffs |
| :--- | :--- | :--- |
| **Keep `STRUCT` / `VARIANT` in Bronze/Silver** | Fast ingestion, unpredictable optional SDK properties | Harder for legacy BI tools to filter/index directly |
| **Explode Arrays into Child Fact (`fct_event_items`)** | SQL SKU analytics, product cart funnels, BI tools | Must isolate parent-grain measures to avoid fan-out |
| **CDC Soft Delete (`_is_deleted = TRUE`)** | Retaining historical fact FK integrity for deleted customers | Downstream `dim_*` views must filter `WHERE NOT _is_deleted` for current lists |
| **CDC Hard Delete (`WHERE op <> 'd'`)** | Small current-state mirrors or GDPR/PII erasure tables | Historical facts pointing to deleted IDs need `-1` or retained anonymized SKs |

**Rule of thumb:** Never let raw JSON parsing or CDC deduplication leak into Gold BI queries—centralize `LEFT JOIN UNNEST` flattening and `(ts_ms DESC, lsn DESC)` tombstone-safe ranking at the **Silver** boundary so Gold Star Schemas see clean, typed, deduplicated tables.

## Key Takeaways

- Always deduplicate CDC logs across **all** operation types (`c`, `u`, `r`, `d`) ordered by `(ts_ms DESC, lsn DESC)` **before** filtering out deletes (`op <> 'd'`).
- Include `lsn` (or Kafka partition offset) alongside `ts_ms` so same-millisecond updates never sort non-deterministically.
- Use `LEFT JOIN UNNEST(...) ON true` when exploding nested arrays so parent events with empty `[]` arrays are never silently dropped.
- Separate Bronze raw JSON preservation from Silver typed column extraction and Gold child-grain fact tables (`fct_event_items`).
