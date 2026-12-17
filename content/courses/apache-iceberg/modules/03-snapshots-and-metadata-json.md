---
id: ice-03-snapshots-and-metadata-json
moduleId: mod-2
order: 1
title: "Snapshots & Metadata Files (metadata.json) — Immutable State History"
estimatedMinutes: 15
tags: [metadata.json, Snapshots, Immutable History, Architecture]
linkedChallengeIds: [lh-ch-4]
---

## Immutable `metadata.json` Files and Table Snapshots

Every `INSERT`, `UPDATE`, `DELETE`, schema change, or compaction in Apache Iceberg writes a brand-new **immutable `metadata.json` file** (such as `00042-ccc.metadata.json`) rather than mutating existing files in place. Each commit appends a **Snapshot** representing the complete table state at that exact moment.

> **Key Idea:** `metadata.json` stays compact (**10 KB–5 MB**) because it never lists individual Parquet files—instead, each Snapshot points to one **Manifest List (`snap-*.avro`)**, unlocking zero-copy Time Travel, `O(1)` rollbacks, and lock-free snapshot isolation.

```diagram title="Inside metadata.json and Snapshot Lineage"
00042-ccc.metadata.json
  ├── format-version: 2 | last-sequence-number: 3
  ├── current-schema-id: 1        (column field_ids)
  ├── default-spec-id: 1          (days(event_ts), bucket(16, id))
  ├── current-snapshot-id: 1003
  └── snapshots:
        ├── 1001 (parent: null, append)    ──▶ snap-1001.avro
        ├── 1002 (parent: 1001, overwrite) ──▶ snap-1002.avro
        └── 1003 (parent: 1002, append)    ──▶ snap-1003.avro ◀── main
```

### Why `metadata.json` Scales to Petabyte Tables

- **Git-like commit log + schema registry:** `metadata.json` combines versioned schemas, partition specs, sort orders, and snapshot pointers in one self-contained JSON root document.
- **Indirection avoids commit stalls:** Embedding `500,000` Parquet paths inside `metadata.json` would force every 1-row streaming append to rewrite a multi-hundred-megabyte JSON file; pointing to `snap-*.avro` keeps commits fast.

## Inside a `metadata.json` File

A `metadata.json` file captures the full root metadata of an Iceberg table at version `v40`, `v41`, or `v42`. Its top-level JSON fields allow any reader to interpret both current and historical snapshots accurately.

### Top-Level `metadata.json` Fields

| JSON Field | Type / Purpose | Why It Matters |
|---|---|---|
| `format-version` | `1`, `2`, or `3` | Spec version (`v2` adds row-level delete files and sequence numbers; `v3` adds Deletion Vectors & row lineage) |
| `table-uuid` | UUID string | Immutable table identity verified by REST catalogs during CAS commits |
| `location` | Base S3/GCS URI | Root storage path (`s3://wh/orders`) where `metadata/` and `data/` reside |
| `last-sequence-number` | Monotonic `BIGINT` | Global commit counter in `v2+` governing positional & equality delete ordering |
| `last-column-id` | Monotonic `INT` | Highest `field_id` ever allocated—never reused after column drops |
| `schemas` & `current-schema-id` | Array + `INT` | Complete schema history keyed by `schema-id` and immutable column `field_id`s |
| `partition-specs` & `default-spec-id` | Array + `INT` | Complete history of partition layouts (`spec_id = 0`, `1`, ...) for multi-spec reads |
| `sort-orders` & `default-sort-order-id` | Array + `INT` | History of `WRITE ORDERED BY` definitions for writers and compactor jobs |
| `snapshots` & `current-snapshot-id` | Array + `BIGINT` | List of live snapshots; each points to one Manifest List (`snap-*.avro`) |
| `refs` | Map of named refs | Pointers for `main`, WAP branches, and immutable retention tags |
| `snapshot-log` & `metadata-log` | Bounded arrays | Audit log of past `current-snapshot-id` switches and prior `metadata.json` paths |

## Anatomy of a Snapshot & Immutability

Each entry inside `snapshots[]` is lightweight and immutable, linking one point-in-time table view to its manifest tree and commit summary.

### Key Fields Inside Each Snapshot Entry

- **`snapshot-id` (`BIGINT`):** Globally unique 64-bit integer identifying that exact table version.
- **`parent-snapshot-id` (`BIGINT` or `null`):** Links to the preceding snapshot on the branch, forming a directed acyclic graph (DAG) of table history.
- **`sequence-number` (`BIGINT` in v2+):** Strictly increasing commit counter used to reconcile data files against positional and equality delete files.
- **`timestamp-ms`:** Commit wall-clock timestamp in epoch milliseconds, powering `TIMESTAMP AS OF` queries.
- **`manifest-list`:** Path to a single Avro Manifest List file (`snap-1003.avro`) listing all Manifest Files active in that snapshot.
- **`summary`:** Key-value map recording `operation` (`append`, `overwrite`, `replace`, `delete`), `added-data-files`, `deleted-data-files`, `added-records`, and `total-records`—enabling instant row-count and commit-delta reporting without opening Parquet files.

## Bounding Metadata File Growth on Streaming Tables

Because every commit writes a new `metadata.json` file (around `50 KB`), a Kafka or Flink job committing every `30 seconds` creates `2,880` files per day—over `1,000,000` files per year!

> **Watch Out:** Even though the catalog only reads the latest `metadata.json`, millions of obsolete `vN.metadata.json` files bloat object storage and slow down `remove_orphan_files` directory scans.

### Automatic Pruning Properties

- **Enable post-commit deletion:** Set `'write.metadata.delete-after-commit.enabled' = 'true'` so Iceberg writers prune older metadata JSON files right after each successful CAS swap.
- **Cap retained versions:** Pair it with `'write.metadata.previous-versions-max' = '20'` to keep only the latest `20` `metadata.json` files on storage while keeping `metadata-log` bounded.

## Worked Examples

Using `iceberg_metadata_tree` (`iceberg_metadata_versions` and `iceberg_snapshots`), let's trace how `metadata.json` versions evolve across commits.

Sample input table `iceberg_metadata_versions`:

| version_num | metadata_file | current_snapshot_id | format_version | current_schema_id | default_spec_id | snapshot_count |
|---|---|---|---|---|---|---|
| 40 | `00040-aaa.metadata.json` | 1001 | 2 | 0 | 0 | 1 |
| 41 | `00041-bbb.metadata.json` | 1002 | 2 | 1 | 0 | 2 |
| 42 | `00042-ccc.metadata.json` | 1003 | 2 | 1 | 1 | 3 |

Sample input table `iceberg_snapshots`:

| snapshot_id | parent_id | committed_at | operation | manifest_list_id | added_records | deleted_records |
|---|---|---|---|---|---|---|
| 1001 | NULL | `2025-03-09 00:00:00` | `append` | `snap-1001.avro` | 1,200,000 | 0 |
| 1002 | 1001 | `2025-03-10 00:00:00` | `overwrite` | `snap-1002.avro` | 1,650,000 | 500,000 |
| 1003 | 1002 | `2025-03-11 06:00:00` | `append` | `snap-1003.avro` | 410,000 | 0 |

**Example 1: Basic — inspecting `metadata.json` version progression**

*(Uses preloaded table `iceberg_metadata_versions` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="iceberg_metadata_tree"
SELECT
  version_num,
  metadata_file,
  current_snapshot_id,
  format_version,
  current_schema_id,
  default_spec_id,
  snapshot_count
FROM iceberg_metadata_versions
ORDER BY version_num ASC;
```

*Expected output:* Three rows (`version_num` `40`, `41`, `42`) showing `current_schema_id` advancing `0 -> 1` in `v41` and `default_spec_id` advancing `0 -> 1` in `v42`, with `snapshot_count` growing `1 -> 2 -> 3`.

*Step-by-step trace:*
1. At `version_num = 40`, the table starts with `current_schema_id = 0`, `default_spec_id = 0`, and `1` snapshot (`1001`).
2. At `version_num = 41`, a schema evolution + data overwrite creates `00041-bbb.metadata.json`, incrementing `current_schema_id` to `1` while retaining snapshot `1001` alongside new `current_snapshot_id = 1002` (`snapshot_count = 2`).
3. At `version_num = 42`, partition evolution + an append commit writes `00042-ccc.metadata.json`, incrementing `default_spec_id` to `1` and `current_snapshot_id` to `1003` (`snapshot_count = 3`).

*Why this output happened:* Each commit writes a new `metadata.json`: version `41` evolved the schema (`current_schema_id` moved from `0` to `1`), and version `42` evolved the partition spec (`default_spec_id` moved from `0` to `1`) and advanced `current_snapshot_id` to `1003`.

**Example 2: Practical pipeline case — tracing snapshot lineage and net record deltas**

*(Uses preloaded table `iceberg_snapshots` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="iceberg_metadata_tree"
SELECT
  snapshot_id,
  parent_id,
  committed_at,
  operation,
  manifest_list_id,
  added_records - deleted_records AS net_record_delta,
  SUM(added_records - deleted_records) OVER (
    ORDER BY committed_at ASC
  ) AS cumulative_active_records
FROM iceberg_snapshots
ORDER BY committed_at ASC;
```

*Expected output:* Three rows showing `net_record_delta` (`+1,200,000`, `+1,150,000`, `+410,000`) and `cumulative_active_records` (`1,200,000`, `2,350,000`, `2,760,000`).

*Step-by-step trace:*
1. Row `1001` (`parent_id = NULL`, `append`): `1,200,000 - 0 = +1,200,000` net delta; running sum = `1,200,000`.
2. Row `1002` (`parent_id = 1001`, `overwrite`): `1,650,000 - 500,000 = +1,150,000` net delta; running sum = `1,200,000 + 1,150,000 = 2,350,000`.
3. Row `1003` (`parent_id = 1002`, `append`): `410,000 - 0 = +410,000` net delta; running sum = `2,350,000 + 410,000 = 2,760,000`.

*Why this output happened:* Snapshot `1001` appended `1.2M` records. Snapshot `1002` (`overwrite`) added `1.65M` and deleted `500k` (`+1.15M` net), bringing total active rows to `2.35M`. Snapshot `1003` appended `410k` more, reaching `2.76M` active records—while snapshots `1001` and `1002` remain intact for Time Travel.

**Example 3: Edge case — inspecting `metadata.json` history directly in Iceberg SQL**

```sql reference="Iceberg SQL"
-- View every snapshot recorded inside the current metadata.json
SELECT
  committed_at,
  snapshot_id,
  parent_id,
  operation,
  manifest_list
FROM prod.orders.snapshots
ORDER BY committed_at DESC;
```

*Why this matters:* Querying `.snapshots` reads directly from `metadata.json` without touching a single Parquet data file!

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Assuming `metadata.json` stores the list of all Parquet data files, or trying to manually edit `metadata.json` in S3 to "fix" a bad commit.
- ✅ **Right:** Remember `metadata.json` only points to **one Manifest List file per snapshot**; never edit `metadata.json` by hand—use `system.rollback_to_snapshot` or `system.set_current_snapshot` via the catalog.
- ❌ **Wrong:** Leaving `'write.metadata.delete-after-commit.enabled' = 'false'` (the default) on high-frequency streaming tables committing every 30–60 seconds, accumulating hundreds of thousands of obsolete `vN.metadata.json` files.
- ✅ **Right:** Enable `'write.metadata.delete-after-commit.enabled' = 'true'` and `'write.metadata.previous-versions-max' = '20'` (or `'50'`) on streaming tables so old `metadata.json` files prune automatically after each commit.
- ❌ **Wrong:** Leaving thousands of un-expired snapshots inside `snapshots[]` in `metadata.json` for years, bloating `metadata.json` past 50–100 MB so every single query spends seconds just parsing JSON!
- ✅ **Right:** Schedule `system.expire_snapshots` regularly (keeping a safe 5–7 day window) and pin rare regulatory closes with lightweight **Tags** instead of keeping every micro-batch snapshot forever.

## When to Use & Comparisons

| Component | Role in Iceberg | Mutability | Typical Size |
|---|---|---|---|
| **Catalog Pointer** | Stores path to the single latest `metadata.json` | Mutable via atomic CAS | Bytes |
| **`metadata.json`** | Root table state (schemas, specs, snapshots, refs) | Immutable per commit (new file per commit) | `10 KB – 5 MB` |
| **Snapshot** | Point-in-time table view (`snapshot_id`, `parent_id`, `manifest_list`) | Immutable once committed; removed by `expire_snapshots` | Entry inside `metadata.json` |
| **Manifest List** | Index of Manifest Files for one snapshot | Immutable Avro file (`snap-*.avro`) | `10 KB – 2 MB` |

**Rule of thumb:** Keep `metadata.json` lean (`< 5 MB`) by combining `write.metadata.delete-after-commit.enabled = true` with regular `expire_snapshots`—if `metadata.json` grows beyond tens of megabytes on a high-commit table, snapshot bloat is the #1 culprit.

## Key Takeaways

- Every Iceberg commit writes a brand-new immutable `metadata.json` file; existing metadata files are never modified in place.
- `metadata.json` tracks schemas (`field_id`s), partition specs (`spec_id`s), sort orders, snapshot summaries, and branch/tag `refs`—never individual Parquet file paths.
- Each Snapshot points to a single **Manifest List** (`snap-*.avro`) and stores `parent-snapshot-id`, `sequence-number`, and `summary` metrics.
- On high-frequency streaming tables, enable `write.metadata.delete-after-commit.enabled = true` and cap `write.metadata.previous-versions-max` so old `metadata.json` files do not pile up.
- Schedule `expire_snapshots` so the `snapshots[]` array inside `metadata.json` stays compact and fast to parse.
