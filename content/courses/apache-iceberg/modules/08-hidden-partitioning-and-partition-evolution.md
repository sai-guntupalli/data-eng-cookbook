---
id: ice-08-hidden-partitioning-and-partition-evolution
moduleId: mod-4
order: 1
title: "Hidden Partitioning & In-Place Partition Evolution Without Rewrites"
estimatedMinutes: 15
tags: [Hidden Partitioning, Partition Evolution, Multi-Spec, Transforms]
linkedChallengeIds: [lh-ch-1]
---

## Hidden Partitioning and Zero-Rewrite Partition Evolution

In legacy Hive tables, daily partitioning on `event_ts TIMESTAMP` forced you to create a redundant physical column (`dt STRING` or `dt DATE`) and train every analyst to filter on it. Whenever a dashboard omitted `AND dt = ...`, Hive silently scanned every year of the table, spiking compute bills and timing out queries.

> **Key Idea:** **Hidden Partitioning** derives partition values automatically from source columns like `days(event_ts)`, while **In-Place Partition Evolution** updates partitioning granularity (for example, `months(event_ts)` to `days(event_ts), bucket(16, tenant_id)`) in milliseconds as a pure metadata change with **zero rewriting of historical files**.

### How Hidden Partitioning Replaces Hive Columns

- **No redundant column:** Declare `PARTITIONED BY (days(event_ts))` directly on the source column instead of maintaining `dt = DATE(event_ts)` inside every ingestion job.
- **Manifest-side storage:** Iceberg computes the partition value at write time and stores it inside Avro manifests (plus optional directory paths).
- **Automatic predicate inversion:** At query planning time, Iceberg mathematically inverts filters on `event_ts` to prune partitions without requiring a separate partition filter.

## Multi-Spec Partition Evolution (`partition_spec_id`)

Inside `metadata.json`, Iceberg tracks a `partition-specs` array tagged by integer `spec_id` (`partition_spec_id`), alongside `default-spec-id` and `last-partition-id` (monotonic partition field IDs starting at `1000`).

```diagram title="Split Planning Across Multi-Spec Partition Evolution"
Query: WHERE event_ts >= '2025-03-15 00:00:00' AND tenant_id = 19
  │
  ├── spec_id = 0 [months(event_ts)]
  │     ├── f-old-1 (month=2025-02)         ──▶ PRUNED (< 2025-03)
  │     └── f-old-2 (month=2025-03, <=03-14) ──▶ PRUNED (max_ts!)
  │
  └── spec_id = 1 [days(event_ts), bucket(16, tenant_id)]  (bucket=3)
        ├── f-new-1 (day=03-15, bucket=3)  ──▶ SCAN!
        ├── f-new-2 (day=03-15, bucket=7)  ──▶ PRUNED (bucket != 3)
        └── f-new-3 (day=03-16, bucket=3)  ──▶ SCAN!
```

### How `spec_id` Evolves Online

1. **Initial layout (`spec_id = 0`):** The table starts with `[months(event_ts)]` (`default-spec-id = 0`), storing February and early March files under `spec_id = 0`.
2. **Metadata DDL update:** When traffic grows `10x`, run `ALTER TABLE prod.events REPLACE PARTITION FIELD months(event_ts) WITH days(event_ts)` and `ADD PARTITION FIELD bucket(16, tenant_id)`.
3. **Zero-rewrite metadata commit:** Iceberg writes a new `metadata.json` appending `spec_id = 1` and setting `default-spec-id = 1`; **zero Parquet files are touched**.
4. **Split query planning:** Subsequent writes tag manifests with `partition_spec_id = 1`, while readers evaluate each Manifest List entry using its own `partition_spec_id` (`months` plus file `min_ts`/`max_ts` bounds for `spec_id = 0`; `days` and `bucket` for `spec_id = 1`).

### Iceberg v1 `void` vs. v2 Explicit Field IDs

In Iceberg v1, dropping a partition field replaced it with a **`void` transform** to preserve fixed tuple arity across manifests. In Iceberg v2, partition fields carry explicit integer `field-id`s (`1000`, `1001`, ...), so dropped fields are cleanly omitted from `spec_id = 1` without `void` placeholders.

## Transform Inversion & Inclusive vs. Strict Projection

When a query filters on `event_ts >= TIMESTAMP '2025-03-15 00:00:00'`, Iceberg never demands a `dt` column. Instead, the query planner applies **inclusive projection** rules built into each partition transform:

- **`days` / `hours` / `months` / `years(event_ts)`:** Because calendar truncation is monotonic, `event_ts >= '2025-03-15 00:00:00'` projects cleanly to `days(event_ts) >= '2025-03-15'`, immediately pruning `2025-03-14` and earlier.
- **`truncate(W, col)`:** Also monotonic, so both equality (`zip_code = '94107' -> truncate(3, zip_code) = '941'`) and range predicates (`zip_code BETWEEN '94100' AND '94299'`) prune partitions.
- **`bucket(N, col)`:** Not monotonic, so it prunes equality (`tenant_id = 19 -> bucket = (murmur3_hash(19) & Integer.MAX_VALUE) % 16`) and `IN (...)` predicates, though not range predicates (`tenant_id > 10`).

### Manifest Tuple Truth vs. Storage Paths

Iceberg never relies on directory paths like `/event_ts_day=2025-03-15/` to hold truth. The authoritative partition tuple lives inside each manifest entry (`data_file.partition`), and object-store paths are purely cosmetic (or randomized via `write.object-storage.enabled = true`).

## When to Rewrite Old `spec_id = 0` Files

Coarse historical `spec_id = 0` files (such as `1` monthly partition holding `500 MB` files) stay fast for scans unless you need bucketed point lookups on old data too.

To migrate specific older windows into `spec_id = 1`, run `CALL system.rewrite_data_files(table => 'prod.events', where => '...', options => map('rewrite-all', 'true'))`, which rewrites matched files under the current `default-spec-id`.

## Worked Examples

Using `iceberg_partition_evolution` (`iceberg_files_multi_spec`), let's trace how Iceberg plans reads across `spec_id = 0` (`months`) and `spec_id = 1` (`days + bucket`).

Sample input table `iceberg_files_multi_spec`:

| file_id | spec_id | partition_desc | min_ts | max_ts | bucket_id | record_count | size_mb |
|---|---|---|---|---|---|---|---|
| `f-old-1` | 0 | `month=2025-02` | `2025-02-01 00:00:00` | `2025-02-28 23:59:59` | NULL | 4,200,000 | 512.0 |
| `f-old-2` | 0 | `month=2025-03` | `2025-03-01 00:00:00` | `2025-03-14 23:59:59` | NULL | 2,100,000 | 260.0 |
| `f-new-1` | 1 | `day=2025-03-15,bucket=3` | `2025-03-15 00:00:00` | `2025-03-15 23:59:59` | 3 | 180,000 | 24.0 |
| `f-new-2` | 1 | `day=2025-03-15,bucket=7` | `2025-03-15 00:00:00` | `2025-03-15 23:59:59` | 7 | 175,000 | 23.0 |
| `f-new-3` | 1 | `day=2025-03-16,bucket=3` | `2025-03-16 00:00:00` | `2025-03-16 23:59:59` | 3 | 190,000 | 25.0 |

### Example 1: Basic — Inspecting Files Across Multiple Partition Specs

*(Uses preloaded table `iceberg_files_multi_spec` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="iceberg_partition_evolution"
SELECT
  spec_id,
  COUNT(*) AS file_count,
  SUM(record_count) AS total_records,
  ROUND(SUM(size_mb), 1) AS total_mb
FROM iceberg_files_multi_spec
GROUP BY spec_id
ORDER BY spec_id;
```

*Expected output:* Two summary rows: `spec_id = 0` (`2` files, `6,300,000` records, `772.0 MB`) and `spec_id = 1` (`3` files, `545,000` records, `72.0 MB`).

*Step-by-step trace:*

1. `GROUP BY spec_id` aggregates active files separately by the partition specification that wrote them.
2. `spec_id = 0` groups `f-old-1` (`512.0 MB`) and `f-old-2` (`260.0 MB`), summing to `772.0 MB`.
3. `spec_id = 1` groups `f-new-1` (`24.0 MB`), `f-new-2` (`23.0 MB`), and `f-new-3` (`25.0 MB`), summing to `72.0 MB`. Both specs coexist cleanly inside the same snapshot.

*Why this output happened:* One single Iceberg table holds `2` large files written under `spec_id = 0` (`772 MB` total) and `3` finer-grained files written under `spec_id = 1` (`72 MB` total), all queried seamlessly through the same table name.

### Example 2: Practical Pipeline Case — Multi-Spec Pruning

*(Uses preloaded table `iceberg_files_multi_spec` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="iceberg_partition_evolution"
SELECT
  file_id,
  spec_id,
  partition_desc,
  record_count,
  size_mb
FROM iceberg_files_multi_spec
WHERE max_ts >= TIMESTAMP '2025-03-15 00:00:00'
  AND (
    spec_id = 0
    OR (spec_id = 1 AND bucket_id = 3)
  )
ORDER BY spec_id ASC, file_id ASC;
```

*Expected output:* Two surviving files under `spec_id = 1`: `f-new-1` (`day=2025-03-15,bucket=3`, `24.0 MB`) and `f-new-3` (`day=2025-03-16,bucket=3`, `25.0 MB`).

*Step-by-step trace:*

1. `WHERE max_ts >= TIMESTAMP '2025-03-15 00:00:00'` tests Level 2 file timestamp bounds: `f-old-1` (`max_ts = 2025-02-28 23:59:59`) and `f-old-2` (`max_ts = 2025-03-14 23:59:59`) are both pruned even though `f-old-2` lived in the `month=2025-03` partition!
2. For the surviving `spec_id = 1` files (`f-new-1`, `f-new-2`, `f-new-3`), the planner applies the `spec_id = 1` bucket transform predicate `bucket_id = 3`, pruning `f-new-2` (`bucket_id = 7`).
3. Only `f-new-1` (`24.0 MB`) and `f-new-3` (`25.0 MB`) are scanned—`49 MB` out of `844 MB` (`94.2%` data skipped).

*Why this output happened:* `f-old-1` (`Feb`) and `f-old-2` (`Mar 1..14`) are pruned because `max_ts < '2025-03-15'`. Under `spec_id = 1`, `f-new-2` (`bucket=7`) is pruned by the bucket transform, so Iceberg scans only `f-new-1` and `f-new-3` (`49 MB` instead of `844 MB`).

### Example 3: Edge Case — Evolving Partitioning Online in Iceberg SQL

```sql reference="Iceberg SQL"
-- Metadata-only partition evolution (creates spec_id = 1 with zero rewrites)
ALTER TABLE prod.events DROP PARTITION FIELD months(event_ts);
ALTER TABLE prod.events ADD PARTITION FIELD days(event_ts);
ALTER TABLE prod.events ADD PARTITION FIELD bucket(16, tenant_id);

-- Always query using raw sargable predicates (NEVER wrap event_ts in CAST!)
SELECT COUNT(*)
FROM prod.events
WHERE event_ts >= TIMESTAMP '2025-03-15 00:00:00'
  AND tenant_id = 19;
```

*Why this matters:* Hidden partitioning only works when predicates target the source column directly (`event_ts >= ...`). Wrapping `event_ts` in `DATE_FORMAT(event_ts, '%Y-%m')` blocks transform inversion! Combining `DROP` + `ADD` into `REPLACE PARTITION FIELD months(event_ts) WITH days(event_ts)` also keeps evolution clean in one commit.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Creating a redundant `dt DATE` column alongside `event_ts TIMESTAMP` and running `PARTITIONED BY (dt)` out of Hive habit, forcing every downstream analyst to filter on `dt` manually.
- ✅ **Right:** Partition directly on `days(event_ts)` (or `hours(event_ts)`) so one timestamp column drives both business logic and partition pruning automatically.
- ❌ **Wrong:** Filtering on transformed or casted expressions like `WHERE DATE_TRUNC('day', event_ts) = DATE '2025-03-15'` or `WHERE CAST(event_ts AS VARCHAR) LIKE '2025-03%'`, which blocks Iceberg's inclusive transform projection and causes a full table scan.
- ✅ **Right:** Always write raw sargable range predicates (`WHERE event_ts >= TIMESTAMP '2025-03-15 00:00:00' AND event_ts < TIMESTAMP '2025-03-16 00:00:00'`) so the planner inverts `days(event_ts)` and `hours(event_ts)` cleanly.
- ❌ **Wrong:** Dropping a partition field and adding a finer one (`months -> hours`), then wondering why queries on historical data don't use the new `bucket` partition without running compaction, or forgetting to configure `write.distribution-mode = 'hash'` when adding `bucket(16, tenant_id)`.
- ✅ **Right:** Set `'write.distribution-mode' = 'hash'` when introducing `bucket(...)` so writers don't generate `16x` more small files per Spark task, and optionally run `rewrite_data_files(..., options => map('rewrite-all', 'true'))` only on hot historical windows that genuinely need re-bucketing.

## When to Use & Comparisons

| Feature | Hive Partitioning | Iceberg Hidden + Evolution |
|---|---|---|
| **Redundant `dt` column needed?** | Yes | **No** (`days(event_ts)`) |
| **Forgetting partition column filter** | Silent full-table scan | Automatically pruned from `event_ts` filter |
| **Changing `months` -> `days + bucket`** | Full table rewrite required | **Metadata-only** (`spec_id = 0 -> 1`) |
| **High-cardinality `tenant_id` partitioning** | Explosion of millions of folders | Bounded via `bucket(N, tenant_id)` |

> **Rule of thumb:** Start new tables with coarse time partitioning (`months` or `days` targeting `> 256 MB` per partition/day) and evolve only when volume changes—because evolution is free and non-destructive, never over-partition on day one.

## Key Takeaways

- Hidden partitioning derives partition values automatically from source columns (`days(event_ts)`, `bucket(16, tenant_id)`, `truncate(4, zip)`), eliminating redundant `dt` columns and user error.
- Keep query filters sargable (`event_ts >= ...` and `event_ts < ...`) so Iceberg can mathematically invert transforms at planning time.
- Partition evolution increments `default-spec-id` (`spec_id = 0 -> 1`) in `metadata.json` with zero historical data rewrites.
- Planners inspect `partition_spec_id` per manifest and evaluate each file using the exact spec that wrote it, plus file-level `min`/`max` bounds.
- Set `'write.distribution-mode' = 'hash'` when adding `bucket(...)` transforms to prevent small-file multiplication across executors.
