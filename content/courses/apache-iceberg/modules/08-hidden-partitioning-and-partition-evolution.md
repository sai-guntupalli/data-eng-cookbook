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

In legacy Hive tables, if you wanted daily partitioning on `event_ts TIMESTAMP`, you had to invent a **second physical column** such as `dt STRING` or `dt DATE`, remember to populate `dt = DATE(event_ts)` inside every ingestion pipeline, and train every analyst and BI dashboard to write `WHERE dt = '2025-03-15' AND event_ts >= ...`. Whenever a dashboard author forgot `AND dt = ...` and only filtered on `event_ts`, Hive silently scanned **every year of the entire table**, driving up cloud compute bills and timing out interactive queries.

**Hidden Partitioning** eliminates that redundant column forever. You declare `PARTITIONED BY (days(event_ts))` directly on the source column; Iceberg automatically computes the partition value at write time, stores it only inside Avro manifests (and optional directory paths), and mathematically **inverts** predicates on `event_ts` at query planning time. Even better, **In-Place Partition Evolution** lets you change partitioning granularity mid-table (for instance, from `months(event_ts)` to `days(event_ts), bucket(16, tenant_id)`) in milliseconds as a pure metadata update—with **zero rewriting of petabytes of historical files**.

## Transform Inversion & Inclusive vs. Strict Projection

When a query filters on `event_ts >= TIMESTAMP '2025-03-15 00:00:00'`, Iceberg never demands a `dt` column. Instead, the query planner uses **inclusive projection** rules built into each transform:
- **`days(event_ts)` / `hours(event_ts)` / `months(event_ts)` / `years(event_ts)`:** Because calendar truncation is monotonic, `event_ts >= '2025-03-15 00:00:00'` projects cleanly to `days(event_ts) >= '2025-03-15'`. Any manifest or data file in `2025-03-14` or earlier is pruned immediately.
- **`truncate(W, col)`:** Also monotonic—both equality (`zip_code = '94107' -> truncate(3, zip_code) = '941'`) and range (`zip_code BETWEEN '94100' AND '94299'`) prune partitions.
- **`bucket(N, col)`:** Not monotonic, so it supports equality (`tenant_id = 19 -> bucket = (murmur3_hash(19) & Integer.MAX_VALUE) % 16`) and `IN (...)` predicates, though not range predicates (`tenant_id > 10`).

Importantly, Iceberg does not even rely on directory paths like `/event_ts_day=2025-03-15/` to hold truth—the authoritative partition tuple lives inside each manifest entry (`data_file.partition`), and object-store path layout is purely cosmetic (or randomized via `write.object-storage.enabled = true`).

## Multi-Spec Partition Evolution (`partition_spec_id`)

Inside `metadata.json`, Iceberg maintains an array called `partition-specs`, each tagged with an integer `spec_id` (`partition_spec_id`), alongside `default-spec-id` and `last-partition-id` (monotonically increasing partition field IDs starting at `1000`):
1. Initially, the table has `spec_id = 0`: `[months(event_ts)]` (`default-spec-id = 0`). Historical files written during February and early March sit under `spec_id = 0`.
2. When traffic grows 10x, you run `ALTER TABLE prod.events REPLACE PARTITION FIELD months(event_ts) WITH days(event_ts)` and `ADD PARTITION FIELD bucket(16, tenant_id)`.
3. Iceberg writes a new `metadata.json` appending `spec_id = 1` and setting `default-spec-id = 1`. **Zero Parquet files are touched or rewritten.**
4. All subsequent writes use `spec_id = 1` and create manifests tagged with `partition_spec_id = 1`.

During query planning, Iceberg evaluates each Manifest List entry against **its own `partition_spec_id`**:
- For `spec_id = 0` manifests/files, the planner projects predicates against `months(event_ts)` (and also checks file-level `min_ts`/`max_ts` column bounds!).
- For `spec_id = 1` manifests/files, the planner projects predicates against both `days(event_ts)` and `bucket(16, tenant_id)`.

Note a subtle v1 vs. v2 spec detail: in Iceberg v1, dropping a partition field replaced it with a **`void` transform** to preserve fixed tuple arity across manifests; in Iceberg v2, partition fields carry explicit integer `field-id`s (`1000`, `1001`, ...), so dropped fields are cleanly omitted from `spec_id = 1` without `void` placeholders.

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

## When to Rewrite Old `spec_id = 0` Files

Because `spec_id = 0` files remain coarsely partitioned (for example, `1` large monthly partition containing `500 MB` files), they stay fast for historical scans unless you specifically need bucketed point lookups on old data too. If needed, you can selectively migrate specific older months to `spec_id = 1` later using `CALL system.rewrite_data_files(table => 'prod.events', where => '...', options => map('rewrite-all', 'true'))`, which rewrites matched files under the current `default-spec-id`.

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

**Example 1: Basic — inspecting files belonging to multiple partition specs in one table**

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

**Example 2: Practical pipeline case — multi-spec pruning for `event_ts >= '2025-03-15'` and `bucket(16, tenant_id) = 3`**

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

**Example 3: Edge case — evolving partitioning online in Iceberg SQL**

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

*Why this matters:* Hidden partitioning only works when predicates target the source column directly (`event_ts >= ...`). Wrapping `event_ts` in `DATE_FORMAT(event_ts, '%Y-%m')` blocks transform inversion! Also notice that combining `DROP` + `ADD` into `REPLACE PARTITION FIELD months(event_ts) WITH days(event_ts)` keeps evolution clean in a single metadata commit.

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

**Rule of thumb:** Start new tables with coarse time partitioning (`months` or `days` targeting `> 256 MB` per partition/day) and evolve only when volume changes—because partition evolution is free and non-destructive, you never have to over-partition on day one!

## Key Takeaways

- Hidden partitioning derives partition values automatically from source columns (`days(event_ts)`, `bucket(16, tenant_id)`, `truncate(4, zip)`), eliminating redundant `dt` columns and user error.
- Keep query filters sargable (`event_ts >= ...` and `event_ts < ...`) so Iceberg can mathematically invert transforms at planning time.
- Partition evolution increments `default-spec-id` (`spec_id = 0 -> 1`) in `metadata.json` with zero historical data rewrites.
- Planners inspect `partition_spec_id` per manifest and evaluate each file using the exact spec that wrote it, plus file-level `min`/`max` bounds.
- Set `'write.distribution-mode' = 'hash'` when adding `bucket(...)` transforms to prevent small-file multiplication across executors.
