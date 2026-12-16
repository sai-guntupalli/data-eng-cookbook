---
id: dl-merge-into-and-change-data-feed
moduleId: mod-5
order: 2
title: "MERGE INTO & Change Data Feed (_change_type Tracking)"
estimatedMinutes: 16
tags: [MERGE INTO, Upsert, Change Data Feed, CDF, _change_type, CDC]
linkedChallengeIds: [delta-ch-3, delta-ch-4]
---

## Incremental Lakehouse Upserts & Change Data Propagation

Two primitives form the backbone of incremental Silver-to-Gold lakehouse pipelines: **`MERGE INTO`** (atomically applying inserts, updates, and deletes in one ACID transaction) and **Change Data Feed (CDF)** (emitting a clean row-level stream of changes from a Delta table so downstream consumers process only the 0.1% of rows that changed rather than re-scanning terabytes).

### Eliminating Full-Table Rewrites & Snapshot Diffs
Without `MERGE INTO`, incremental CDC ingestion forces brittle full-partition overwrites or duplicate records. Without CDF, downstream Gold tables must compute expensive full-table diffs against yesterday's snapshot just to discover which 5,000 customers upgraded their subscription tier.

Together, `MERGE INTO` and CDF power low-latency incremental pipelines—but subtle traps around duplicate source keys, `NULL` join comparisons, `update_preimage` double-counting, and Deletion Vector interaction trip up even experienced engineers.

```diagram title="MERGE INTO Execution + Change Data Feed (CDF) Propagation"
[Staging CDC] ─▶ MERGE INTO silver.customers (Two-Pass Join + Write)
                   │
                   ├── Writes new Parquet + Deletion Vectors (or CoW)
                   └── Emits CDF (_change_data/ or _delta_log)
                              │
                              ▼  table_changes('silver.customers',v1,v2)
                   [_change_type: insert | update_preimage |
                                  update_postimage | delete]
```

## How `MERGE INTO` Executes Under the Hood (Two-Pass Join)

Unlike a simple `INSERT`, `MERGE INTO` typically executes in two physical stages in Spark/Delta:
1. **Stage 1 (File Pruning + Inner/Left Join Scan):** Using the `ON` predicate (especially if you include a partition or clustering key filter like `t.dt >= '2025-03-01'`), Delta prunes target files via `_delta_log` stats and runs an inner join between `source` and `target` solely to identify **which target Parquet files** contain at least one matching row. Unmatched target files are left 100% untouched!
2. **Stage 2 (Row-Level Rewrite or Deletion Vector + Insert):** For the small subset of touched target files, Delta runs a full outer join (`WHEN MATCHED` / `WHEN NOT MATCHED` / `WHEN NOT MATCHED BY SOURCE`), emitting updated/inserted rows into new Parquet files and either rewriting old files (CoW) or attaching 4 KB Deletion Vectors (MoR).

**Critical Cardinality & NULL Rules:**
- **Multiple Source Matches Error:** If **two or more** source rows match the **same** target row and trigger `UPDATE` or `DELETE` actions, Delta cannot decide which source value wins and throws `UnsupportedOperationException: Cannot perform Merge as multiple source rows matched and attempted to modify the same target row`. Always deduplicate `source` by business key first!
- **`NULL` Join Keys:** Standard `ON t.id = s.id` treats `NULL = NULL` as `UNKNOWN` (not matched), so rows with `NULL` keys get inserted repeatedly on every `MERGE` run! Use null-safe equality (`t.id <=> s.id`) or filter out `NULL` keys upstream.
- **`WHEN NOT MATCHED BY SOURCE`:** Allows mirroring full snapshots by deleting or flagging target rows that disappeared from a daily full-extract `source` (`WHEN NOT MATCHED BY SOURCE THEN DELETE`).

## Change Data Feed (`_change_type`) Storage & Metadata Columns

When `'delta.enableChangeDataFeed' = 'true'` is enabled on a table, Delta tracks row-level deltas without always duplicating data:
- **Pure `INSERT` or Whole-Partition `DELETE`:** Delta writes **zero** extra `_change_data/` files! `table_changes()` reads directly from the newly added or removed Parquet files and tags every row `insert` or `delete`.
- **`UPDATE`, `MERGE`, or Partial `DELETE`:** Delta writes compact CDC Parquet files inside a hidden `_change_data/` folder alongside the table, recording both before-and-after images—plus three metadata columns on every CDF query:
  - `_change_type` (`STRING`): `'insert'`, `'update_preimage'`, `'update_postimage'`, or `'delete'`
  - `_commit_version` (`BIGINT`): Exact Delta commit version that produced the row change
  - `_commit_timestamp` (`TIMESTAMP`): Wall-clock timestamp of that commit

| `_change_type` Value | Emitted When | Represents | How Downstream Pipelines Handle It |
| :--- | :--- | :--- | :--- |
| **`insert`** | `INSERT` or `MERGE ... INSERT` | Brand-new row added | Upsert / insert into downstream target |
| **`update_preimage`** | `UPDATE` or `MERGE ... UPDATE` | Row values **immediately before** mutation | Subtract old metric in streaming delta-sum, or **filter out** for latest-state sync |
| **`update_postimage`** | `UPDATE` or `MERGE ... UPDATE` | Row values **immediately after** mutation | Upsert latest state into downstream target |
| **`delete`** | `DELETE` or `MERGE ... DELETE` | Deleted row values | Soft- or hard-delete matching key from downstream target |

## Worked Examples

Let's inspect `delta_merge_cdf`, containing `target_customers`, incoming `stg_customer_updates`, and the resulting `delta_cdf_events` emitted at commit version `2`.

**Sample Input (`target_customers` & `stg_customer_updates`):**

*`target_customers`:* `C-1` (`FREE`, `$0`), `C-2` (`PRO`, `$99`), `C-3` (`TEAM`, `$299`), all `is_deleted = false`.

*`stg_customer_updates`:* `C-2` (`ENTERPRISE`, `$499`, `UPSERT`), `C-3` (`TEAM`, `$299`, `DELETE`), `C-4` (`PRO`, `$99`, `UPSERT`).

**Example 1: Computing Post-`MERGE` State in SQL**

*(Uses preloaded table(s) `target_customers`, `stg_customer_updates` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="delta_merge_cdf"
WITH matched_updates AS (
  SELECT
    COALESCE(s.customer_id, t.customer_id) AS customer_id,
    COALESCE(s.tier, t.tier) AS tier,
    COALESCE(s.mrr_usd, t.mrr_usd) AS mrr_usd,
    CASE WHEN s.op = 'DELETE' THEN true ELSE false END AS is_deleted,
    COALESCE(s.event_ts, t.updated_at) AS updated_at
  FROM target_customers t
  FULL OUTER JOIN stg_customer_updates s
    ON t.customer_id = s.customer_id
  WHERE NOT (t.customer_id IS NULL AND s.op = 'DELETE')
)
SELECT customer_id, tier, mrr_usd, is_deleted, updated_at
FROM matched_updates
ORDER BY customer_id;
```

**Expected Output:**

| `customer_id` | `tier` | `mrr_usd` | `is_deleted` | `updated_at` |
| :--- | :--- | :--- | :--- | :--- |
| `C-1` | `FREE` | `0.0` | `false` | `2025-03-01 00:00:00` |
| `C-2` | `ENTERPRISE` | `499.0` | `false` | `2025-03-05 10:00:00` |
| `C-3` | `TEAM` | `299.0` | `true` | `2025-03-05 11:00:00` |
| `C-4` | `PRO` | `99.0` | `false` | `2025-03-05 12:00:00` |

**Step-by-step trace:**
1. The `FULL OUTER JOIN` models all three `MERGE` branches simultaneously:
   - `C-1` exists only in `target_customers` (`s.customer_id IS NULL`) → preserved unchanged (`FREE`, `$0`, `is_deleted = false`).
   - `C-2` matches in both tables with `s.op = 'UPSERT'` → `COALESCE(s.*, t.*)` picks staging's `ENTERPRISE`, `$499.0`, and `2025-03-05 10:00:00`.
   - `C-3` matches in both tables with `s.op = 'DELETE'` → `CASE WHEN s.op = 'DELETE' THEN true` soft-deletes `C-3` (`is_deleted = true`).
   - `C-4` exists only in `stg_customer_updates` (`t.customer_id IS NULL`) with `UPSERT` → inserted as a new active row (`PRO`, `$99.0`).
2. Notice the `WHERE NOT (t.customer_id IS NULL AND s.op = 'DELETE')` guard: if an upstream `DELETE` arrives for an ID that never existed in `target_customers`, it is safely dropped instead of inserting a phantom soft-deleted row!

**Example 2: Consuming Change Data Feed (`_change_type`) Incrementally**

When syncing downstream Gold marts from `delta_cdf_events` across versions, filter out `update_preimage` and keep only the latest effective operation per `customer_id`:

*(Uses preloaded table `delta_cdf_events` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="delta_merge_cdf"
WITH latest_cdf AS (
  SELECT
    _commit_version,
    _change_type,
    customer_id,
    tier,
    mrr_usd,
    ROW_NUMBER() OVER (
      PARTITION BY customer_id
      ORDER BY _commit_version DESC,
               CASE WHEN _change_type IN ('delete', 'update_postimage', 'insert') THEN 1 ELSE 2 END
    ) AS rn
  FROM delta_cdf_events
  WHERE _change_type <> 'update_preimage'
)
SELECT
  customer_id,
  CASE WHEN _change_type = 'delete' THEN 'DELETE' ELSE 'UPSERT' END AS sync_op,
  tier,
  mrr_usd,
  _commit_version
FROM latest_cdf
WHERE rn = 1
ORDER BY customer_id;
```

**Expected Output:**

| `customer_id` | `sync_op` | `tier` | `mrr_usd` | `_commit_version` |
| :--- | :--- | :--- | :--- | :--- |
| `C-2` | `UPSERT` | `ENTERPRISE` | `499.0` | `2` |
| `C-3` | `DELETE` | `TEAM` | `299.0` | `2` |
| `C-4` | `UPSERT` | `PRO` | `99.0` | `2` |

**Step-by-step trace:**
1. `delta_cdf_events` contains **4 rows** at `_commit_version = 2`: `C-2` emitted both `update_preimage` (`PRO`, `$99`) and `update_postimage` (`ENTERPRISE`, `$499`); `C-3` emitted `delete`; `C-4` emitted `insert`.
2. `WHERE _change_type <> 'update_preimage'` strips out `C-2`'s old `PRO` state so `C-2` is not processed twice.
3. `ROW_NUMBER() OVER (PARTITION BY customer_id ORDER BY _commit_version DESC, ...)` collapses multi-version CDF batches (e.g., if `C-2` was inserted at `v2` and updated at `v5`) down to the single latest state (`rn = 1`) before running the downstream Gold `MERGE`.
4. `C-1` never changed at `v2`, so zero bytes for `C-1` travel downstream!

**Example 3: Production Delta `MERGE` + `table_changes()` SQL (Reference)**

```sql reference="Delta SQL MERGE INTO + table_changes() CDF Query"
MERGE INTO silver.customers AS t
USING (
  SELECT * FROM staging.customers_cdc
  QUALIFY ROW_NUMBER() OVER (PARTITION BY customer_id ORDER BY event_ts DESC) = 1
) AS s
ON t.customer_id = s.customer_id
WHEN MATCHED AND s.op = 'DELETE' THEN DELETE
WHEN MATCHED THEN UPDATE SET t.tier = s.tier, t.mrr_usd = s.mrr_usd, t.updated_at = s.event_ts
WHEN NOT MATCHED AND s.op <> 'DELETE' THEN INSERT *;

-- Query CDC delta emitted by version 2
SELECT _change_type, _commit_version, customer_id, tier, mrr_usd
FROM table_changes('silver.customers', 2, 2);
```

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Running `MERGE INTO` directly against a raw Kafka/Debezium staging batch that contains multiple updates for the same `customer_id`.
  - Why it fails: Delta throws `UnsupportedOperationException` because two source rows attempt to update/delete the same target row in one `MERGE`—crashing the pipeline!
- ✅ **Right:** Deduplicate the source batch first using `QUALIFY ROW_NUMBER() OVER (PARTITION BY key ORDER BY event_ts DESC, seq DESC) = 1`.
- ❌ **Wrong:** Writing `WHEN NOT MATCHED THEN INSERT *` without checking `AND s.op <> 'DELETE'`, or joining without partition pruning on huge tables.
  - Why it fails: Unfiltered `NOT MATCHED` inserts deleted records as brand-new rows; unscoped `ON` predicates force scanning every Parquet file in a 10 TB table even when only today's records arrived!
- ✅ **Right:** Guard `WHEN NOT MATCHED AND s.op <> 'DELETE'`, and push partition/clustering bounds into the `ON` clause (`t.dt >= '2025-03-01' AND t.id = s.id`).
- ❌ **Wrong:** Reading `table_changes('silver.customers', 2, 10)` and feeding all rows straight into a downstream `INSERT`/`UPSERT` without filtering `update_preimage` or deduplicating across versions `2..10`.
  - Why it fails: Every updated row appears **twice** (`update_preimage` + `update_postimage`), and a key updated 5 times across versions `2..10` triggers duplicate-key `MERGE` crashes downstream!
- ✅ **Right:** Filter `WHERE _change_type <> 'update_preimage'` and deduplicate by primary key keeping highest `_commit_version` before merging downstream (or use `update_preimage`/`update_postimage` explicitly for net delta-sum counters).

## When to Use & Comparisons

| Pattern | Best For | Key Mechanics & Watchouts |
| :--- | :--- | :--- |
| **`MERGE INTO` (with CoW)** | Infrequent large batch upserts touching >20% of files | Rewrites touched Parquet files cleanly; zero read overhead |
| **`MERGE INTO` + Deletion Vectors (MoR)** | Frequent small CDC upserts touching <5% of rows per file | 10x–50x faster writes via 4 KB bitmaps; pair with periodic `OPTIMIZE` |
| **Change Data Feed (`table_changes`)** | Incremental Silver → Gold syncs, audit streams, downstream Kafka sinks | Only records changes *after* enabled; `VACUUM` deletes underlying `_change_data/` files! |

**Decision Rules of Thumb:**
- Always **deduplicate `source`** before `MERGE INTO`, and always **prune `target`** in the `ON` condition using partition or clustering columns whenever source timestamps are bounded.
- Enable **`delta.enableChangeDataFeed = true`** on Silver tables feeding multiple Gold aggregates—reading CDF scales with **changed rows** rather than total table size.
- Remember that `VACUUM` cleans `_change_data/` files alongside expired Parquet files; never query `table_changes()` older than `deletedFileRetentionDuration`.

## Key Takeaways

- **`MERGE INTO`** executes as a two-pass join: first pruning target files via `_delta_log` stats, then modifying only matched files (via CoW rewrite or MoR Deletion Vectors).
- Duplicate source keys matching the same target row abort `MERGE`; always deduplicate `source` first and guard `WHEN NOT MATCHED AND s.op <> 'DELETE'`.
- Enabling **`delta.enableChangeDataFeed = true`** exposes `_change_type` (`insert`, `update_preimage`, `update_postimage`, `delete`), `_commit_version`, and `_commit_timestamp` via `table_changes()`.
- Pure inserts and whole-partition deletes incur zero `_change_data/` write overhead—Delta synthesizes CDF rows directly from `_delta_log` file actions.
- When syncing latest state downstream from CDF, **exclude `update_preimage`** and take the highest `_commit_version` per primary key.
