---
id: ice-15-snapshot-expiration-and-manifest-rewrites
moduleId: mod-7
order: 2
title: "Snapshot Expiration & Manifest Rewrites"
estimatedMinutes: 15
tags: [Snapshot Expiration, Manifest Rewrite, Metadata Hygiene, Retention]
linkedChallengeIds: []
---

## Reclaiming Storage via Snapshot Expiration and Manifest Rewrites

Running `rewrite_data_files` builds clean `256–512 MB` Parquet files, **but it does not delete a single old small file from S3**. Pairing `system.expire_snapshots` with `system.rewrite_manifests` frees superseded files safely and consolidates fragmented Avro metadata.

> **Key Idea:** Compaction optimizes data layout, snapshot expiration reclaims aged S3 objects via reachability diffing, and manifest rewrites keep Level 1 query planning sub-second.

### Why Compaction Temporarily Increases S3 Storage

- **Snapshot Preservation:** Previous snapshots (`1001`, `1002`) continue referencing old small Parquet files so Time Travel and in-flight queries finish cleanly.
- **Dual Footprint Until Expiration:** Until you run **`system.expire_snapshots`**, both the old and newly compacted Parquet files sit on S3 side by side, temporarily increasing storage spend.

### Why Frequent Commits Cause Manifest Fragmentation

- **Tiny Overlapping Avro Files:** Even with well-sized Parquet files, committing 100 times an hour creates thousands of tiny `50 KB` Avro manifest files carrying overlapping partition bounds and `DELETED` tombstones.
- **Planning Stalls & Consolidation:** Those fragmented manifests stall query planning for seconds on every dashboard query; **`system.rewrite_manifests`** merges them into a handful of `~8 MB` manifests clustered by partition bounds.

```diagram title="Why Compaction Needs Snapshot Expiration + Manifest Rewrites"
Before: 100 commits ──▶ 100 tiny manifests + old & new Parquet files
  ├── 1. rewrite_manifests() ──▶ merges into ~2 manifests (~8 MB)
  └── 2. expire_snapshots()  ──▶ drops >5d snapshots & old Parquet!
```

## Reachability Diffing Inside `system.expire_snapshots`

When `CALL system.expire_snapshots(...)` runs, Iceberg performs careful **reachability analysis** so it never deletes a file that any live snapshot, branch, or tag still requires.

### The Four-Step Expiration Pipeline

1. **Determine protected snapshots:** Iceberg retains any snapshot newer than `older_than` (default `history.expire.max-snapshot-age-ms`, 5 days), the most recent `retain_last` snapshots on `main` (`min-snapshots-to-keep`), **and every snapshot reachable from active Branches or Tags** (respecting each ref's retention policy).
2. **Identify expired snapshots:** All snapshots outside those protection rules are removed from `snapshots[]` in a new `metadata.json`.
3. **Compute unreferenced files:** Iceberg compares Manifest Lists, Manifest Files, Data Files, and Delete Files reachable by **surviving** snapshots against those referenced *only* by **expired** snapshots.
4. **Physically delete (`DELETE` from S3):** Only files with zero remaining references are deleted in parallel (`max_concurrent_deletes`).

> **Watch Out:** Reachability diffing protects shared files automatically—if `f_shared.parquet` is still referenced by live snapshot `1003`, expiring `1001` leaves `f_shared.parquet` untouched.

## Manifest Clustering & Tombstone Purging (`system.rewrite_manifests`)

Even with `'commit.manifest-merge.enabled' = 'true'`, heavy streaming writes or delete churn leave behind tiny manifests (`< 1 MB`) or manifests packed with `status = 'DELETED'` tombstones.

### How `rewrite_manifests` Accelerates Planning

- **Purge Dead Tombstones:** `CALL system.rewrite_manifests('prod.orders')` reads active manifest entries (`status <> 'DELETED'`) and strips `DELETED` tombstones completely.
- **Partition-Clustered Sizing:** It sorts entries by partition tuple (`spec_id` and partition values) and writes balanced `~8 MB` Avro manifests (`commit.manifest.target-size-bytes`).
- **Tighter Level 1 Bounds:** Clustering by partition narrows each manifest's `[min_partition, max_partition]` range in the Manifest List, dramatically speeding up Level 1 query pruning.

## Bounding `metadata.json` Growth (`delete-after-commit`)

`expire_snapshots` removes old **snapshots** and **Parquet/Avro files**, but it does not prune accumulated `vN.metadata.json` files on its own.

- **Auto-Pruning Metadata JSON:** Enable `'write.metadata.delete-after-commit.enabled' = 'true'` alongside `'write.metadata.previous-versions-max' = '25'` to delete aged `vN.metadata.json` files automatically after every commit.
- **Complete Hygiene Triad:** Pairing `expire_snapshots`, `rewrite_manifests`, and `delete-after-commit` keeps data storage, Avro manifests, and JSON metadata bounded together.

## Worked Examples

Using `maintenance_lifecycle` (`manifest_fragments` and `storage_objects`), let's diagnose fragmented manifests and calculate storage reclaimed by snapshot expiration.

Sample input table `manifest_fragments`:

| manifest_id | entries_count | manifest_size_mb | deleted_entries |
|---|---|---|---|
| `m-01.avro` | 12 | 0.15 | 10 |
| `m-02.avro` | 18 | 0.22 | 15 |
| `m-03.avro` | 15 | 0.18 | 0 |
| `m-04.avro` | 4,500 | 8.20 | 120 |

**Example 1: Basic — identifying fragmented Avro manifests needing `rewrite_manifests`**

*(Uses preloaded table `manifest_fragments` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="maintenance_lifecycle"
SELECT
  manifest_id,
  entries_count,
  manifest_size_mb,
  deleted_entries,
  ROUND(deleted_entries * 100.0 / entries_count, 1) AS deleted_entry_pct,
  CASE
    WHEN manifest_size_mb < 1.0 OR (deleted_entries * 1.0 / entries_count) > 0.25
    THEN 'REWRITE_CANDIDATE'
    ELSE 'HEALTHY'
  END AS manifest_status
FROM manifest_fragments
ORDER BY manifest_size_mb ASC;
```

*Expected output:* Four manifest rows ordered from `0.15 MB` to `8.20 MB`: `m-01.avro` (`83.3%` deleted), `m-03.avro` (`0.18 MB`), and `m-02.avro` (`83.3%` deleted) are flagged `REWRITE_CANDIDATE`, while `m-04.avro` (`8.20 MB`, `2.7%` deleted) is `HEALTHY`.

*Step-by-step trace:*
1. `ROUND(deleted_entries * 100.0 / entries_count, 1)` computes the tombstone ratio per manifest: `m-01` = `10 / 12 = 83.3%`, `m-02` = `15 / 18 = 83.3%`, `m-03` = `0.0%`, `m-04` = `120 / 4500 = 2.7%`.
2. `manifest_size_mb < 1.0 OR (deleted_entries * 1.0 / entries_count) > 0.25` catches all three small/tombstone-heavy manifests (`m-01`, `m-02`, `m-03`) for merging into a single clean manifest while leaving healthy `m-04.avro` (`8.20 MB`) alone.

*Why this output happened:* `m-01.avro`, `m-02.avro`, and `m-03.avro` are tiny (`< 0.25 MB`) and `m-01`/`m-02` contain over `80%` dead `DELETED` entries—perfect candidates for `system.rewrite_manifests`. Meanwhile, `m-04.avro` (`8.20 MB`) is already healthy.

**Example 2: Practical pipeline case — calculating total S3 GB protected vs. reclaimable by `expire_snapshots`**

*(Uses preloaded table `storage_objects` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="maintenance_lifecycle"
SELECT
  ref_status,
  COUNT(*) AS object_count,
  ROUND(SUM(size_gb), 2) AS total_gb
FROM storage_objects
GROUP BY ref_status
ORDER BY total_gb DESC;
```

*Expected output:* Four storage categories ordered by `total_gb DESC`: `UNREFERENCED_ORPHAN` (`2` objects, `41.50 GB`), `EXPIRED_SNAPSHOT_ONLY` (`1` object, `25.00 GB`), `PINNED_BY_TAG` (`1` object, `18.00 GB`), and `ACTIVE_SNAPSHOT` (`1` object, `12.00 GB`).

*Step-by-step trace:*
1. `GROUP BY ref_status` sums total object storage across all four reachability states (`96.50 GB` total).
2. `ACTIVE_SNAPSHOT` (`12.00 GB`) and `PINNED_BY_TAG` (`18.00 GB`) remain strictly protected (`30.00 GB`).
3. `EXPIRED_SNAPSHOT_ONLY` (`25.00 GB`) is reclaimed cleanly by `expire_snapshots`.
4. `UNREFERENCED_ORPHAN` (`41.50 GB` across `zombie-1` and `inflight-1`) is untouched by `expire_snapshots` and handled separately by `remove_orphan_files` (respecting the `72h` grace window!).

*Why this output happened:* `ACTIVE_SNAPSHOT` (`12 GB`) and `PINNED_BY_TAG` (`18 GB`) are protected from expiration. Only `EXPIRED_SNAPSHOT_ONLY` (`25 GB`) is reclaimed when `expire_snapshots` removes old snapshots, whereas `UNREFERENCED_ORPHAN` (`41.5 GB`) requires `remove_orphan_files`.

**Example 3: Edge case — safe production expiration & manifest settings in Spark SQL**

```sql reference="Iceberg SQL"
-- 1. Set table-level retention defaults so manual calls stay safe
ALTER TABLE prod.orders SET TBLPROPERTIES (
  'history.expire.max-snapshot-age-ms' = '604800000', -- 7 days
  'history.expire.min-snapshots-to-keep' = '5',
  'commit.manifest-merge.enabled' = 'true',
  'write.metadata.delete-after-commit.enabled' = 'true',
  'write.metadata.previous-versions-max' = '25'
);

-- 2. Run scheduled expiration & manifest cleanup
CALL system.expire_snapshots(table => 'prod.orders');
CALL system.rewrite_manifests(table => 'prod.orders');
```

*Why this matters:*
- **Automatic Tag Protection:** `expire_snapshots` respects `PINNED_BY_TAG` snapshots automatically—setting a `TAG` on month-end snapshots keeps them alive even when `expire_snapshots` cleans daily snapshots older than 7 days.
- **Avoid Driver OOM:** Pass `stream_results => true` to `expire_snapshots` when expiring tens of thousands of files so the Spark driver streams deletion paths instead of collecting them all in memory at once.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Running `expire_snapshots(retain_last => 1)` with `older_than => current_timestamp()` to save S3 costs immediately, which deletes Parquet files still being read by running 30-minute BI queries (`FileNotFoundException`) and wipes out rollback safety!
- ✅ **Right:** Always keep `older_than` strictly greater than `max(longest_query_runtime, rollback_sla)` (typically `5–7 days`) and `retain_last >= 5`, using Tags for long-term quarterly/audit snapshots.
- ❌ **Wrong:** Running `rewrite_manifests` on a table *before* noticing that `snapshot` expiration hasn't run in months, or calling `rewrite_manifests` while leaving `write.metadata.delete-after-commit.enabled = false` on a streaming table.
- ✅ **Right:** Automate all three together: `rewrite_manifests` (keeps active snapshot planning fast), `expire_snapshots` (drops aged snapshots & superseded Parquet/Avro files), and `delete-after-commit` (caps `metadata.json` count).
- ❌ **Wrong:** Calling `expire_snapshots` from Spark with default `max_concurrent_deletes` on a bucket holding millions of expired files, hitting S3 `503 SlowDown` throttling or taking hours sequentially.
- ✅ **Right:** Tune `max_concurrent_deletes => 16` (or `32`) and `stream_results => true` on massive cleanup backlogs so S3 deletes execute steadily without driver OOM.

## When to Use & Comparisons

| Maintenance Procedure | Cleans Data Files? | Cleans Manifests? | Safe Window |
|---|---|---|---|
| **`rewrite_data_files`** | Rewrites into new files (doesn't delete old) | Writes new manifests | Any time |
| **`expire_snapshots`** | **Yes** (files only in expired snapshots) | **Yes** (expired snapshot manifests) | `5–7 days` (`older_than`) |
| **`rewrite_manifests`** | No | **Merges & clusters** small manifests (~8 MB) | Any time (especially after heavy streaming) |
| **`remove_orphan_files`** | **Yes** (unreferenced zombie files) | **Yes** (unreferenced orphan manifests) | `>= 24–72 hours` (`older_than`) |

**Rule of thumb:** Schedule `rewrite_manifests` daily (or whenever `.manifests` exceeds `~100` files under `1 MB`), schedule `expire_snapshots` daily with a `5–7 day` `older_than` window, and always enable `write.metadata.delete-after-commit.enabled = true` on streaming tables.

## Key Takeaways

- Compaction (`rewrite_data_files`) creates new clean files, while **`expire_snapshots`** is what physically deletes superseded Parquet and delete files from S3 after verifying reachability across all live snapshots, branches, and tags.
- Never expire snapshots down to `0 hours` / `retain_last => 1` on live tables—active queries will fail with `FileNotFoundException` and instant rollback disappears.
- **`rewrite_manifests`** merges tiny fragmented Avro manifests into ~8 MB partition-clustered manifests and strips `DELETED` tombstones, keeping Level 1 planning sub-second.
- Pair `write.metadata.delete-after-commit.enabled = true` with `write.metadata.previous-versions-max` so `vN.metadata.json` files stay bounded on streaming tables.
- Pin long-term audit or ML snapshots with **Tags** so `expire_snapshots` safely cleans daily snapshots around them.
