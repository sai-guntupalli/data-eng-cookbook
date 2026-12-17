---
id: ice-07-iceberg-procedures-and-properties
moduleId: mod-3
order: 2
title: "Maintenance Stored Procedures & Table Properties"
estimatedMinutes: 18
tags: [Reference, Stored Procedures, Table Properties, Maintenance, Iceberg]
linkedChallengeIds: [lh-ch-2]
---

## Lifecycle Maintenance via Stored Procedures and Table Properties

Creating an Iceberg table is only half of operating a production lakehouse. Unmaintained micro-batches accumulate tiny Parquet files and Avro manifests, Merge-on-Read (MoR) deletes slow down scans, obsolete snapshots keep deleted files billed on S3 forever, and crashed Spark executors leave unreferenced zombie objects.

> **Key Idea:** Iceberg pairs declarative **`TBLPROPERTIES`** (stored in `metadata.json` for write-path tuning) with **`system.*` stored procedures** (background compaction, cleanup, and recovery) so every engine enforces consistent lifecycle behavior.

```diagram title="Production Table Lifecycle: Properties + Procedures"
Writes ──▶ [TBLPROPERTIES: MoR, zstd, hash dist, 512MB target]
             │
             ├──▶ rewrite_data_files           (compact files + deletes)
             ├──▶ rewrite_position_delete_files (merge pos deletes)
             ├──▶ rewrite_manifests            (merge small manifests)
             ├──▶ expire_snapshots             (drop old snapshots)
             └──▶ remove_orphan_files          (clean task zombies)
```

### How Engines Invoke Maintenance

This reference covers **22+ essential maintenance procedures and table properties**, including exact signatures, defaults, edge-case traps, and tuning heuristics:

- **Spark SQL:** Invoke procedures via `CALL system.<proc>(...)` with positional or named `=>` arguments.
- **Trino:** Trigger equivalent table maintenance via `ALTER TABLE ... EXECUTE <proc>`.
- **Declarative Properties:** Persist engine-agnostic defaults inside `metadata.json` (`properties` map) so Spark, Trino, and Flink share identical sizing, compression, and retention rules.

## Essential `system.*` Stored Procedures (Signatures, Edge Cases & Use Cases)

Production maintenance spans three operational categories: file compaction, metadata and storage reclamation, and zero-copy recovery or onboarding.

### Compaction, Metadata & Reclamation Procedures

| Procedure | Key Parameters & Defaults | Edge Behavior & Pipeline Use Case |
|---|---|---|
| `system.rewrite_data_files` | `table`, `strategy => 'binpack'\|'sort'`, `sort_order`, `where`, `options => map(...)` | Ignores files already within `[0.75*target, 1.8*target]` unless delete threshold met; `partial-progress.enabled => 'true'` commits batches safely. |
| `system.rewrite_position_delete_files` | `table`, `options => map('target-file-size-bytes', ...)` | Consolidates scattered positional delete files without rewriting large base Parquet files; leaves equality deletes untouched. |
| `system.expire_snapshots` | `table`, `older_than`, `retain_last`, `max_concurrent_deletes`, `stream_results` | **Never** deletes snapshots pinned by active branches/tags or `retain_last`; physically deletes files unreferenced by any surviving snapshot. |
| `system.remove_orphan_files` | `table`, `older_than` (default 3 days ago), `dry_run` (`false`), `location`, `equal_schemes` | Lists storage and deletes unreferenced zombie files. **Danger:** setting `older_than` near `now()` deletes in-flight task files! Always `dry_run => true` first. |
| `system.rewrite_manifests` | `table`, `use_caching` (`true`), `spec_id` | Merges small Avro manifests into `commit.manifest.target-size-bytes` (~8 MB) and purges `DELETED` tombstones; skips healthy manifests. |
| `system.rollback_to_snapshot` | `table`, `snapshot_id` | Instant `O(1)` revert of `main`; **requires `snapshot_id` to be an ancestor** of current state (fails if expired or on another branch). |
| `system.rollback_to_timestamp` | `table`, `timestamp` | Reverts `main` to last snapshot committed strictly `< timestamp`. |
| `system.set_current_snapshot` | `table`, `snapshot_id` \| `ref` | Moves `main` to *any* live snapshot (even a non-ancestor branch snapshot), unlike `rollback_to_snapshot`. |
| `system.cherrypick_snapshot` | `table`, `snapshot_id` | Re-applies an `append` or dynamic overwrite snapshot onto `main` safely after a rollback or parallel WAP commit; idempotent via `wap.id`. |
| `system.fast_forward` | `table`, `branch`, `to` | Atomically advances `branch` (`'main'`) to match `to` (`'wap_run'`); **fails** if `main` received concurrent commits since branch creation. |
| `system.migrate` / `system.snapshot` | `table`, `target_table` (for `snapshot`) | `snapshot` creates a zero-copy Iceberg shadow table over Hive Parquet files; `migrate` replaces the Hive table in place. |
| `system.add_files` | `table`, `source_table` | Registers existing external Parquet/ORC files directly into Iceberg manifests without copying bytes (requires compatible schema/name-mapping). |
| `system.create_changelog_view` | `table`, `options => map('start-snapshot-id', ..., 'end-snapshot-id', ...)` | Exposes row-level CDC deltas (`_change_type`, `_change_ordinal`, `_commit_snapshot_id`) across snapshots for downstream incremental consumers. |

> **Watch Out:** Never run `system.remove_orphan_files` with `older_than` near `now()`. Always test with `dry_run => true` first and keep a `24–72 hour` grace window so in-flight Spark or Flink task files are never deleted mid-commit.

## Essential Iceberg Table Properties (`TBLPROPERTIES`)

Every Iceberg table stores tuning properties inside `metadata.json` (`properties` map), overriding engine session defaults consistently across Spark, Trino, and Flink.

### Write-Path, Retention & Commit Settings

| Property Key | Default Value | Recommended Production Value & Mechanics |
|---|---|---|
| `format-version` | `'2'` (Iceberg 1.4+) | `'2'` enables row-level deletes and sequence numbers; `'3'` adds Puffin Deletion Vectors & `VARIANT` (check reader support first). |
| `write.delete.mode` | `'copy-on-write'` | `'merge-on-read'` for frequent row deletes/GDPR; `'copy-on-write'` for coarse batch rewrites. |
| `write.update.mode` | `'copy-on-write'` | `'merge-on-read'` for high-frequency CDC `UPDATE`s; pairs with `rewrite_data_files`. |
| `write.merge.mode` | `'copy-on-write'` | `'merge-on-read'` for frequent `MERGE INTO`; keeps write latency low on 512 MB files. |
| `write.target-file-size-bytes` | `'536870912'` (512 MB) | `'268435456'` (256 MB) or `'536870912'` (512 MB); controls writer splits & compaction targets. |
| `write.parquet.compression-codec` | `'zstd'` (or `'gzip'`/`'snappy'`) | `'zstd'` gives ~25–35% smaller S3 storage than Snappy with fast decompression. |
| `write.distribution-mode` | `'none'` (varies by op) | `'hash'` (partitioned tables) or `'range'` (sorted tables) prevents 100 executors writing 100 tiny files per partition. |
| `write.metadata.metrics.default` | `'truncate(16)'` | Controls manifest column stat granularity (`none`, `counts`, `truncate(N)`, `full`); pair with `column.<col>` overrides past col 100. |
| `history.expire.max-snapshot-age-ms` | `'432000000'` (5 days) | `'604800000'` (7 days) gives safe rollback & long-running query headroom. |
| `history.expire.min-snapshots-to-keep` | `'1'` (set `'5'`–`'10'`) | Guarantees at least `N` snapshots survive even if older than `max-snapshot-age-ms`. |
| `write.metadata.delete-after-commit.enabled` | `'false'` | Set `'true'` on streaming tables to prune obsolete `vN.metadata.json` files automatically. |
| `write.metadata.previous-versions-max` | `'100'` | Lower to `'20'`–`'50'` alongside `delete-after-commit.enabled` on streaming tables. |
| `commit.manifest-merge.enabled` | `'true'` | Auto-merges small manifests during commit up to `commit.manifest.target-size-bytes` (`8 MB`). |
| `commit.retry.num-retries` | `'4'` | Raise to `'8'`–`'12'` (with `commit.retry.min-wait-ms = '200'`) on high-concurrency tables. |

## Worked Examples

Using `iceberg_ref_tables` (`iceberg_table_properties`), let's audit configured vs. default table properties and compute human-readable retention and sizing values.

Sample input table `iceberg_table_properties`:

| prop_key | prop_value | category | default_val |
|---|---|---|---|
| `format-version` | `2` | `Format` | `2` |
| `write.delete.mode` | `merge-on-read` | `Write Mode` | `copy-on-write` |
| `write.update.mode` | `merge-on-read` | `Write Mode` | `copy-on-write` |
| `write.merge.mode` | `merge-on-read` | `Write Mode` | `copy-on-write` |
| `write.target-file-size-bytes` | `536870912` | `Sizing` | `536870912` |
| `history.expire.max-snapshot-age-ms` | `432000000` | `Retention` | `432000000` |
| `write.metadata.delete-after-commit.enabled` | `true` | `Metadata` | `false` |
| `commit.manifest-merge.enabled` | `true` | `Metadata` | `true` |

### Example 1: Basic — Auditing Non-Default Table Properties

*(Uses preloaded table `iceberg_table_properties` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="iceberg_ref_tables"
SELECT
  category,
  prop_key,
  prop_value,
  default_val,
  CASE WHEN prop_value <> default_val THEN 'OVERRIDDEN' ELSE 'DEFAULT' END AS config_status
FROM iceberg_table_properties
ORDER BY category, prop_key;
```

*Expected output:* Eight property rows grouped by `category` (`Format`, `Metadata`, `Retention`, `Sizing`, `Write Mode`), flagging `write.metadata.delete-after-commit.enabled` and the three `write.*.mode` keys as `OVERRIDDEN`.

*Step-by-step trace:*

1. `FROM iceberg_table_properties` reads the 8 table configuration entries.
2. `CASE WHEN prop_value <> default_val THEN 'OVERRIDDEN' ELSE 'DEFAULT' END` compares active values against defaults: `write.delete.mode`, `write.update.mode`, and `write.merge.mode` shifted from `copy-on-write` -> `merge-on-read` (`OVERRIDDEN`), and `write.metadata.delete-after-commit.enabled` shifted from `false` -> `true` (`OVERRIDDEN`).
3. The remaining 4 properties match their defaults (`DEFAULT`).

*Why this output happened:* Switching `write.delete.mode`, `write.update.mode`, and `write.merge.mode` from `'copy-on-write'` to `'merge-on-read'` avoids rewriting whole Parquet files on sparse mutations, and enabling `write.metadata.delete-after-commit.enabled` prevents `metadata.json` bloat.

### Example 2: Practical Pipeline Case — Converting Byte and Millisecond Properties

*(Uses preloaded table `iceberg_table_properties` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="iceberg_ref_tables"
SELECT
  prop_key,
  prop_value,
  CASE
    WHEN prop_key = 'write.target-file-size-bytes'
      THEN CAST(ROUND(CAST(prop_value AS BIGINT) / (1024.0 * 1024.0), 0) AS VARCHAR) || ' MB'
    WHEN prop_key = 'history.expire.max-snapshot-age-ms'
      THEN CAST(ROUND(CAST(prop_value AS BIGINT) / 86400000.0, 1) AS VARCHAR) || ' days'
    ELSE prop_value
  END AS human_readable
FROM iceberg_table_properties
WHERE prop_key IN ('write.target-file-size-bytes', 'history.expire.max-snapshot-age-ms', 'format-version')
ORDER BY prop_key;
```

*Expected output:* Three rows: `format-version` -> `2`, `history.expire.max-snapshot-age-ms` -> `5.0 days`, and `write.target-file-size-bytes` -> `512 MB`.

*Step-by-step trace:*

1. `WHERE prop_key IN (...)` isolates the three key format, retention, and file-sizing settings.
2. Dividing `536870912` bytes by `1024.0 * 1024.0` (`1,048,576`) yields `512 MB`.
3. Dividing `432000000` milliseconds by `86400000.0` (`ms/day`) yields `5.0 days`.

*Why this output happened:* `536870912` bytes equals `512 MB`, and `432000000` milliseconds equals `5.0 days`—handy conversions when reviewing Iceberg `TBLPROPERTIES` in PRs.

### Example 3: Edge Case — Running Maintenance Procedures in Production Order

```sql reference="Iceberg SQL"
-- 1. Compact small files & fold MoR deletes in one partition
CALL system.rewrite_data_files(
  table => 'prod.orders',
  strategy => 'sort',
  sort_order => 'customer_id ASC NULLS LAST, order_ts ASC',
  where => 'order_ts >= TIMESTAMP ''2025-03-01 00:00:00''',
  options => map('target-file-size-bytes', '268435456', 'min-input-files', '5')
);

-- 2. Merge fragmented manifests
CALL system.rewrite_manifests('prod.orders');

-- 3. Expire snapshots older than 5 days while retaining at least 5 snapshots
CALL system.expire_snapshots(
  table => 'prod.orders',
  older_than => TIMESTAMP '2025-03-06 00:00:00',
  retain_last => 5
);

-- 4. Clean zombie files older than 72 hours (always dry_run => true first!)
CALL system.remove_orphan_files(
  table => 'prod.orders',
  older_than => TIMESTAMP '2025-03-08 00:00:00',
  dry_run => true
);
```

*Why this matters:* Notice `dry_run => true` on `remove_orphan_files`: always preview orphan deletions before physically deleting files from S3, and run `rewrite_data_files` + `rewrite_manifests` *before* `expire_snapshots` so superseded small files can be reclaimed as soon as their retention window closes.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Running `remove_orphan_files` with an `older_than` timestamp of *now* (`INTERVAL 0 hours`), which deletes uncommitted Parquet files actively being written by running Spark or Flink jobs!
- ✅ **Right:** Always keep `older_than` at least `24–72 hours` in the past on `remove_orphan_files`, and always test new tables with `dry_run => true` first.
- ❌ **Wrong:** Calling `system.rewrite_data_files('prod.orders')` without a `where` filter or `partial-progress.enabled` on a 200 TB multi-year table, triggering a multi-hour job that loses all progress on one OCC conflict.
- ✅ **Right:** Scope compaction with `where => ...` to recent active partitions and set `options => map('partial-progress.enabled', 'true', 'max-concurrent-file-group-rewrites', '10')`.
- ❌ **Wrong:** Assuming `write.metadata.delete-after-commit.enabled = 'true'` with `previous-versions-max = '20'` also deletes old Parquet data files, and skipping `expire_snapshots`.
- ✅ **Right:** Remember `delete-after-commit` only cleans old `vN.metadata.json` JSON files—you still need `system.expire_snapshots` to physically delete superseded Parquet data and delete files.

## When to Use & Comparisons

| Operational Goal | Procedure / Property | Cadence / Threshold |
|---|---|---|
| Fast `DELETE` / `MERGE` on large files | `'write.delete.mode' = 'merge-on-read'` | Set at table creation for CDC/GDPR tables |
| Fix small files & fold MoR deletes | `CALL system.rewrite_data_files(...)` | Hourly (`binpack`) / Daily (`sort`) |
| Reclaim expired snapshot Parquet files | `CALL system.expire_snapshots(...)` | Daily (`older_than >= 5–7 days`, `retain_last >= 5`) |
| Reclaim crashed-job zombie files | `CALL system.remove_orphan_files(...)` | Weekly (`older_than >= 72 hours`) |
| Fix slow query planning (`> 1s`) | `CALL system.rewrite_manifests(...)` | Daily/weekly or when `.manifests` > 100 small files |
| Instant rollback after bad deploy | `CALL system.rollback_to_snapshot(...)` | On-demand incident recovery |

> **Rule of thumb:** Separate **write-path properties** (`merge-on-read`, `zstd`, `hash` distribution) from **background maintenance** (`rewrite_data_files` -> `rewrite_manifests` -> `expire_snapshots` -> `remove_orphan_files`), scheduled from one central orchestrator.

## Key Takeaways

- Set `format-version = '2'` and match `write.delete/update/merge.mode` to workload mutation density (`merge-on-read` for sparse CDC/GDPR, `copy-on-write` for coarse batch overwrites).
- Run `rewrite_data_files` (`binpack` or `sort`) and `rewrite_manifests` to keep scan throughput and coordinator planning fast.
- Pair `expire_snapshots` (expired snapshot files) with `remove_orphan_files` (crashed-writer zombies) using conservative multi-day `older_than` grace windows.
- Enable `write.metadata.delete-after-commit.enabled = true` on streaming tables so `metadata.json` files do not accumulate indefinitely.
- Use `rollback_to_snapshot`, `set_current_snapshot`, `cherrypick_snapshot`, and `fast_forward` for zero-copy incident recovery and WAP branch promotion.
