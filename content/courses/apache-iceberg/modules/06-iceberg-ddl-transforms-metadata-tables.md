---
id: ice-06-iceberg-ddl-transforms-metadata-tables
moduleId: mod-3
order: 1
title: "Core DDL, Partition Transforms & Inspection Metadata Tables"
estimatedMinutes: 18
tags: [Reference, DDL, Partition Transforms, Metadata Tables, Time Travel, Branches]
linkedChallengeIds: [lh-ch-4, ice-ch-5]
---

## Standardized Iceberg DDL, Partition Transforms, and Metadata Tables

In day-to-day Iceberg engineering, you constantly define partitioned tables, inspect table health without scanning terabytes of Parquet files, run point-in-time Time Travel audits, and isolate unvalidated writes on branches. Unlike raw Hive tables where folder layouts (`dt=...`) leak into every SQL query, Iceberg exposes a rich, standardized set of **DDL statements, hidden partition transforms, branching clauses, and built-in metadata tables** across Spark SQL, Trino, and Flink.

This reference chapter documents **18+ core Iceberg SQL DDL clauses, partition transforms, and inspection metadata tables**—complete with exact signatures, engine dialect differences (Spark vs. Trino), `NULL`/edge-case behavior, and production pipeline use cases. Bookmark this chapter alongside the next lesson (`Maintenance Stored Procedures & Table Properties`) as your complete Iceberg SQL quick reference.

## Core Table DDL & Partition Transform Functions

When creating or altering an Iceberg table, you declare columns normally and apply **hidden partition transforms** inside `PARTITIONED BY (...)`:

- **`CREATE TABLE ... USING iceberg` / `CREATE OR REPLACE TABLE`:** Registers an Iceberg table in the active catalog (`USING iceberg` in Spark SQL; `WITH (format = 'PARQUET', partitioning = ARRAY[...])` in Trino). `CREATE OR REPLACE TABLE` atomically swaps the table pointer in a new snapshot while keeping historical snapshots for Time Travel.
- **`identity(col)` (or bare `col`):** Uses the exact column value as the partition key (`region`). `NULL` values map into a dedicated `null` partition rather than failing. Use only for genuinely low-cardinality columns (`< 50` distinct values); high-cardinality `identity` columns cause severe small-file explosion.
- **`years(ts)` / `months(ts)` / `days(ts)` / `hours(ts)`:** Extracts calendar buckets from `DATE` or `TIMESTAMP` columns (`2025`, `2025-03`, `2025-03-10`, `2025-03-10-08`). `NULL` timestamps map cleanly to a `null` partition. `months` / `days` suit `10 GB–10 TB` daily tables; `hours` suits high-volume streaming tables (`> 500 GB/day`).
- **`bucket(N, col)`:** Computes a deterministic 32-bit Murmur3 hash (`(murmur3_hash(val) & Integer.MAX_VALUE) % N`) into `N` buckets (`0..N-1`) for `INT`, `BIGINT`, `STRING`, `DATE`, `TIMESTAMP`, `UUID`, or `BINARY`. `NULL` maps to `null` (not bucket `0`). Ideal for high-cardinality join/lookup keys (`tenant_id`, `user_id`) where you want bounded partition count (`16`–`256` buckets) plus point-lookup pruning.
- **`truncate(W, col)`:** Truncates values to width `W`—first `W` UTF-8 characters for `STRING` (`truncate(4, zip_code)`), or `v - (((v % W) + W) % W)` for `INT`/`BIGINT`/`DECIMAL` (`truncate(1000, event_id)`). Preserves sort/range ordering so range filters (`zip_code BETWEEN '94100' AND '94199'`) still prune partitions! `NULL` maps to `null`.

## In-Place Evolution, Sort Orders, Time Travel & Refs DDL

| Command / Clause | Signature & Engine Notes | Edge Behavior & Pipeline Use Case |
|---|---|---|
| `ADD PARTITION FIELD` | `ALTER TABLE t ADD PARTITION FIELD days(ts)` | Metadata-only (`spec_id` increments); old files untouched. Optional `AS alias` names the field. |
| `DROP PARTITION FIELD` | `ALTER TABLE t DROP PARTITION FIELD months(ts)` | Retires field for new writes; old files stay readable. In v1 tables replaces with `void` transform. |
| `REPLACE PARTITION FIELD` | `ALTER TABLE t REPLACE PARTITION FIELD months(ts) WITH days(ts)` | Atomic single-commit swap of spec fields (`v1`/`v2` safe). |
| `WRITE ORDERED BY` | `ALTER TABLE t WRITE ORDERED BY (tenant_id ASC NULLS LAST, ts DESC)` | Instructs writers and `rewrite_data_files` to sort rows, tightening `[min, max]` bounds. |
| `WRITE DISTRIBUTED BY PARTITION` | `ALTER TABLE t WRITE DISTRIBUTED BY PARTITION` | Shuffles rows by partition before writing so each task writes fewer, larger Parquet files. |
| `VERSION AS OF` / `FOR VERSION AS OF` | Spark: `SELECT * FROM t VERSION AS OF 1002` \| Trino: `FOR VERSION AS OF 1002` | Fails if `snapshot_id` was expired by `expire_snapshots`. |
| `TIMESTAMP AS OF` / `FOR TIMESTAMP AS OF` | Spark: `TIMESTAMP AS OF '2025-03-10 12:00:00'` \| Trino: `FOR TIMESTAMP AS OF ...` | Resolves the latest snapshot committed `<=` timestamp; fails if timestamp precedes earliest snapshot. |
| `CREATE BRANCH` / `DROP BRANCH` | `ALTER TABLE t CREATE [OR REPLACE] BRANCH wap_run [AS OF VERSION id] [RETAIN N DAYS]` | Mutable pointer for WAP staging; `RETAIN` auto-expires stale staging branches. |
| `CREATE TAG` / `DROP TAG` | `ALTER TABLE t CREATE TAG q1_close [AS OF VERSION id] [RETAIN N DAYS]` | Immutable named pointer protecting a snapshot from `expire_snapshots`. |

```diagram title="Choosing Partition Transforms by Column Type"
Timestamp (event_ts)  ──▶ years / months / days / hours(event_ts)
High-Card ID (user)   ──▶ bucket(16, user_id)     [Murmur3 hash % N]
Prefix / Range Key    ──▶ truncate(3, postal)     [Preserves range!]
Low-Card Enum (region)──▶ identity (or omit & use WRITE ORDERED BY)
```

## Built-In Inspection Metadata Tables

Querying `catalog.db.table.<suffix>` in Spark (or `SELECT * FROM "table$snapshots"` in Trino) inspects `metadata.json` and Avro manifests directly in milliseconds without touching Parquet data files:

| Metadata Table (Spark / Trino `$`) | Grain | Key Columns & Operational Use Case |
|---|---|---|
| `.snapshots` (`$snapshots`) | 1 row per live snapshot | `committed_at`, `snapshot_id`, `parent_id`, `operation`, `manifest_list`, `summary` — track commit rates and row deltas. |
| `.history` (`$history`) | 1 row per snapshot switch | `made_current_at`, `snapshot_id`, `parent_id`, `is_current_ancestor` — verify rollback lineage. |
| `.files` (`$files`) | 1 row per active file | `content` (`0=DATA`, `1=POS_DEL`, `2=EQ_DEL`), `file_path`, `spec_id`, `record_count`, `file_size_in_bytes`, `lower_bounds`, `upper_bounds`. |
| `.data_files` / `.delete_files` | 1 row per active data or delete file | Filtered views of `.files` for auditing MoR delete-file buildup. |
| `.manifests` (`$manifests`) | 1 row per manifest in active snapshot | `content`, `path`, `length`, `added_data_files_count`, `deleted_data_files_count` — spot manifest fragmentation (`< 100 KB`). |
| `.all_manifests` | 1 row per manifest across *all* live snapshots | Measure total metadata footprint retained for Time Travel. |
| `.partitions` (`$partitions`) | 1 row per active partition | `partition`, `spec_id`, `record_count`, `file_count`, `total_data_file_size_in_bytes` — detect skew and small-file hotspots. |
| `.refs` (`$refs`) | 1 row per branch or tag | `name`, `type` (`BRANCH`/`TAG`), `snapshot_id`, `max_reference_age_in_ms`, `min_snapshots_to_keep`. |
| `.entries` / `.metadata_log_entries` | Manifest entries / `metadata.json` log | Inspect `ADDED`/`EXISTING`/`DELETED` file statuses or `vN.metadata.json` timestamps. |

## Worked Examples

Using `iceberg_ref_tables`, let's simulate Iceberg partition transforms in SQL and inspect the metadata table reference catalog.

Sample input table `raw_events`:

| event_id | tenant_id | region | event_ts | amount_cents |
|---|---|---|---|---|
| `ev-1` | 1042 | `us-east-1` | `2025-03-10 08:15:00` | 4900 |
| `ev-2` | 2089 | `eu-west-1` | `2025-03-10 08:45:00` | 12500 |
| `ev-3` | 1042 | `us-west-2` | `2025-03-11 14:20:00` | 8900 |
| `ev-4` | 5501 | `ap-south-1` | `2025-03-11 14:50:00` | 3100 |

**Example 1: Basic — computing `days`, `hours`, `bucket`, and `truncate` partition keys**

*(Uses preloaded table `raw_events` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="iceberg_ref_tables"
SELECT
  event_id,
  tenant_id,
  region,
  DATE_TRUNC('day', event_ts) AS days_transform,
  DATE_TRUNC('hour', event_ts) AS hours_transform,
  ABS(HASH(tenant_id)) % 16 AS bucket_16_transform,
  LEFT(region, 2) AS truncate_2_transform
FROM raw_events
ORDER BY event_id;
```

*Expected output:* Four rows (`ev-1`..`ev-4`) showing daily truncation (`2025-03-10` vs `2025-03-11`), hourly truncation (`08:00`, `14:00`), deterministic bucket IDs in `[0, 15]` (notice `ev-1` and `ev-3` share `tenant_id = 1042` so both land in the exact same bucket!), and 2-character region prefixes (`us`, `eu`, `ap`).

*Step-by-step trace:*
1. `DATE_TRUNC('day', event_ts)` models `days(event_ts)`: `ev-1` and `ev-2` share `2025-03-10`, while `ev-3` and `ev-4` map to `2025-03-11`.
2. `DATE_TRUNC('hour', event_ts)` models `hours(event_ts)`: `ev-1` (`08:15`) and `ev-2` (`08:45`) share `08:00:00`; `ev-3` (`14:20`) and `ev-4` (`14:50`) share `14:00:00`.
3. `ABS(HASH(tenant_id)) % 16` illustrates `bucket(16, tenant_id)` (Iceberg specifically uses 32-bit Murmur3 so all engines compute identical buckets); `ev-1` and `ev-3` have identical `tenant_id = 1042`, guaranteeing co-location.
4. `LEFT(region, 2)` models `truncate(2, region)`: both `us-east-1` and `us-west-2` collapse to `'us'`, reducing partition fanout across US regions.

*Why this output happened:* Iceberg evaluates these transforms automatically at write time from raw columns (`event_ts`, `tenant_id`, `region`), so analysts never manually maintain separate `dt` or `bucket_id` columns.

**Example 2: Practical pipeline case — querying the metadata tables catalog**

*(Uses preloaded table `iceberg_metadata_tables_catalog` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="iceberg_ref_tables"
SELECT
  suffix,
  grain,
  primary_use
FROM iceberg_metadata_tables_catalog
ORDER BY suffix;
```

*Expected output:* Five rows ordered alphabetically by `suffix`: `.files`, `.history`, `.manifests`, `.partitions`, and `.snapshots`.

*Step-by-step trace:*
1. `FROM iceberg_metadata_tables_catalog` lists the 5 primary operational metadata views.
2. `ORDER BY suffix` sorts `.files` (file-level metrics & bounds), `.history` (branch/rollback lineage), `.manifests` (Avro fragmentation), `.partitions` (partition skew & `spec_id`), and `.snapshots` (commit summaries).

*Why this output happened:* Each metadata suffix (`.snapshots`, `.history`, `.files`, `.manifests`, `.partitions`) answers a specific operational question in milliseconds without touching Parquet data files.

**Example 3: Edge case — complete Spark SQL DDL, partition evolution, and metadata inspection**

```sql reference="Iceberg SQL"
-- 1. Create Iceberg table with hidden transforms and sort order
CREATE TABLE prod.events (
  event_id STRING,
  tenant_id BIGINT,
  region STRING,
  event_ts TIMESTAMP,
  amount_cents BIGINT
)
USING iceberg
PARTITIONED BY (days(event_ts), bucket(16, tenant_id))
TBLPROPERTIES ('format-version' = '2');

-- 2. Evolve partition granularity in place and pin a branch/tag
ALTER TABLE prod.events REPLACE PARTITION FIELD days(event_ts) WITH hours(event_ts);
ALTER TABLE prod.events CREATE TAG release_2025_03 RETAIN 365 DAYS;
ALTER TABLE prod.events CREATE BRANCH wap_audit;

-- 3. Inspect active partitions and time travel
SELECT partition, spec_id, file_count, record_count FROM prod.events.partitions;
SELECT COUNT(*) FROM prod.events FOR TIMESTAMP AS OF '2025-03-10 12:00:00';
```

*Why this matters:* `REPLACE PARTITION FIELD` swaps daily partitioning to hourly for future writes while preserving historical daily files under `spec_id = 0`. Notice also the dialect detail: Trino uses `FOR TIMESTAMP AS OF` and `"events$partitions"`, whereas Spark SQL uses `TIMESTAMP AS OF` (or `FOR SYSTEM_TIME AS OF` in newer Spark) and `prod.events.partitions`.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Writing `PARTITIONED BY (tenant_id)` on a million-tenant table, creating millions of tiny 100 KB Parquet files and overwhelming manifest planning.
- ✅ **Right:** Use `bucket(16, tenant_id)` (targeting `~100–512 MB` per partition/bucket) or omit partitioning on `tenant_id` and set `ALTER TABLE ... WRITE ORDERED BY (tenant_id, event_ts)`.
- ❌ **Wrong:** Using Spark's `prod.events.snapshots` syntax in Trino (which throws a schema/table not found error) or forgetting that Spark uses `VERSION AS OF 1002` while Trino requires `FOR VERSION AS OF 1002`.
- ✅ **Right:** In Trino, quote the `$` metadata table (`SELECT * FROM prod.events."$snapshots"` or `"events$snapshots"`) and always use `FOR VERSION AS OF` / `FOR TIMESTAMP AS OF`.
- ❌ **Wrong:** Using `CREATE TABLE ... AS SELECT` without `PARTITIONED BY` or `WRITE DISTRIBUTED BY PARTITION` on a multi-partition load, creating hundreds of small files across every Spark executor.
- ✅ **Right:** Include `PARTITIONED BY (...)` in `CREATE TABLE` and set `'write.distribution-mode' = 'hash'` (or `range` with `WRITE ORDERED BY`) so executors coalesce rows per partition before writing Parquet.

## When to Use & Comparisons

| Operational Need | Recommended DDL / Metadata Table |
|---|---|
| Partition by date without duplicate `dt` column | `PARTITIONED BY (days(event_ts))` |
| Bound partitions for high-cardinality join keys | `PARTITIONED BY (bucket(32, customer_id))` |
| Inspect snapshot IDs, commit ops & row counts | `SELECT * FROM db.tbl.snapshots` |
| Spot tiny-file partitions needing compaction | `SELECT * FROM db.tbl.partitions WHERE file_count > 50` |
| Audit delete-file accumulation (`content = 1` or `2`) | `SELECT content, COUNT(*) FROM db.tbl.files GROUP BY content` |
| Isolate an unvalidated batch before prod | `ALTER TABLE db.tbl CREATE BRANCH wap_run RETAIN 2 DAYS` |

**Rule of thumb:** Aim for **`100 MB – 512 MB` per Parquet file** and **`< 10,000` active partitions** where possible; choose `months` / `days` / `hours` + `bucket(N, key)` to keep partition granularity proportional to daily data volume.

## Key Takeaways

- Iceberg DDL (`USING iceberg`) separates logical columns from physical storage via hidden transforms (`identity`, `years`, `months`, `days`, `hours`, `bucket`, `truncate`).
- `bucket(N, col)` uses deterministic 32-bit Murmur3 hashing, while `truncate(W, col)` preserves ordering for prefix/range pruning; all transforms map `NULL` inputs cleanly to `null`.
- `ADD`, `DROP`, and `REPLACE PARTITION FIELD` evolve partitioning in metadata (`spec_id`) without rewriting historical data files.
- Metadata tables (`.snapshots`, `.history`, `.files`, `.manifests`, `.partitions`, `.refs`) deliver instant operational visibility without scanning Parquet data.
- `CREATE BRANCH` and `CREATE TAG` turn snapshots into zero-copy staging environments and immutable compliance pins.
