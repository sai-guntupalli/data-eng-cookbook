---
id: dl-time-travel-restore-and-cloning
moduleId: mod-5
order: 1
title: "Time Travel, RESTORE & Cloning (Shallow vs Deep Clone)"
estimatedMinutes: 15
tags: [Time Travel, RESTORE, Shallow Clone, Deep Clone, Auditing]
---

## Immutable Snapshots for Time Travel, Rollback & Cloning

In a traditional data warehouse or raw Parquet data lake, running an accidental `DELETE FROM orders` without a `WHERE` clause—or deploying a buggy transformation that zeroes out revenue—triggers a multi-hour firefight restoring daily S3 backups or re-running upstream pipelines from scratch.

Because Delta Lake never mutates existing Parquet files in place and keeps an ordered history of `_delta_log` commits (`add`/`remove` actions), every historical snapshot stays intact until `VACUUM` physically deletes expired files. Out of this single architectural property, Delta gives you **Time Travel** (querying historical snapshots cleanly), **`RESTORE`** (rolling back bad commits in seconds), and **Cloning** (`SHALLOW CLONE` for zero-copy dev/QA branches and `DEEP CLONE` for independent backups and disaster recovery).

```diagram title="Delta Time Travel, RESTORE & Cloning Mechanics"
Prod: v0 ─▶ v1 (15 files) ─▶ v2 (bad DELETE) ─▶ v3 (RESTORE TO v1)
             │                                   (re-adds v1 files!)
             ├── SELECT ... VERSION AS OF 1
             ├── SHALLOW CLONE prod AT v1 (metadata refs only)
             └── DEEP CLONE prod AT v1    (copies Parquet + log)
```

## How Time Travel Resolves `VERSION AS OF` vs `TIMESTAMP AS OF`

You can query historical snapshots in SQL (`SELECT * FROM prod.orders VERSION AS OF 1` or `TIMESTAMP AS OF '2025-03-02 08:00:00'`) or PySpark (`.option("versionAsOf", 1)` / `.option("timestampAsOf", ...)`):
- **Version Lookup:** Delta replays `_delta_log/` up to `000...001.json` (starting from the latest checkpoint `<= 1`) and reads only the files active at `v1`.
- **Timestamp Lookup:** Delta scans `commitInfo` timestamps across JSON commits and picks the **latest commit whose timestamp is `<=` the requested timestamp**.
- **Edge cases:**
  - Requesting a timestamp **earlier than `v0`** throws an error (`Timestamp earlier than earliest commit`).
  - Requesting a timestamp **newer than the latest commit** returns the latest commit (`head`).
  - Time Travel requires **both** the `_delta_log` JSON/checkpoint entries (`delta.logRetentionDuration`, default 30 days) **and** the underlying un-vacuumed Parquet files (`delta.deletedFileRetentionDuration`, default 7 days).

## How `RESTORE` Works Without Erasing Audit History

Running `RESTORE TABLE prod.orders TO VERSION AS OF 1` does **not** delete `v2` from `_delta_log/`. Instead, Delta compares the active file set at `head` (`v2`) against the active file set at target (`v1`) and writes a brand-new commit **`v3`**:
- Any files added in `v2` get `remove` actions in `v3`.
- Any files removed in `v2` get `add` actions in `v3` (pointing to the exact existing Parquet files still sitting on S3!).
- `v2` remains visible in `DESCRIBE HISTORY` for compliance auditing, zero bytes are re-copied, and the rollback completes in seconds—unless `VACUUM` already deleted `v1`'s physical files.

## Shallow Clone vs Deep Clone Internals

| Dimension | `SHALLOW CLONE` | `DEEP CLONE` |
| :--- | :--- | :--- |
| **Copies Parquet data files?** | **No** — writes a new `_delta_log/` whose `add` actions contain **absolute paths** pointing to source Parquet files | **Yes** — copies both Parquet data files (plus Deletion Vectors) and `_delta_log/` to the target path |
| **Creation time & S3 cost** | Seconds; near-zero initial storage cost | Proportional to table size; **incremental on re-run** (skips already-copied files!) |
| **Writes to the clone** | Written into the *clone's* own bucket/folder; **never** modifies source table | Written into the clone's folder; completely isolated |
| **Effect of `VACUUM` on source** | **BREAKS!** If source `VACUUM` deletes a referenced Parquet file, shallow clone fails with `FileNotFoundException` | **100% immune** to source `VACUUM` or `DROP TABLE` |
| **Source deletes / overwrites** | Safe while files remain un-vacuumed (source only writes `remove` tombstones) | 100% isolated |

## Worked Examples

Let's query `delta_time_travel_clone`, tracking a bad `DELETE` at `v2`, an instant `RESTORE` to `v1` at `v3` (`table_versions`), and the storage cost of Shallow vs Deep Clones (`clone_storage_audit`).

**Sample Input (`table_versions` & `clone_storage_audit`):**

*`table_versions`:*

| `version` | `committed_at` | `operation` | `active_files` | `active_gb` |
| :--- | :--- | :--- | :--- | :--- |
| `0` | `2025-03-01 08:00:00` | `WRITE` | `10` | `1.2` |
| `1` | `2025-03-02 08:00:00` | `APPEND` | `15` | `1.8` |
| `2` | `2025-03-03 08:00:00` | `DELETE (BAD)` | `15` | `0.4` |
| `3` | `2025-03-03 09:00:00` | `RESTORE v1` | `15` | `1.8` |

*`clone_storage_audit`:* `staging_orders_shallow` (`SHALLOW CLONE`, `referenced_source_gb = 1.8`, `copied_new_gb = 0.0`, `extra_writes_gb = 0.25`) vs `dr_orders_deep` (`DEEP CLONE`, `referenced_source_gb = 0.0`, `copied_new_gb = 1.8`, `extra_writes_gb = 0.25`).

**Example 1: Auditing Version Footprint Around `RESTORE`**

*(Uses preloaded table `table_versions` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="delta_time_travel_clone"
SELECT
  version,
  committed_at,
  operation,
  active_files,
  active_gb,
  ROUND(active_gb - LAG(active_gb) OVER (ORDER BY version), 2) AS gb_delta
FROM table_versions
ORDER BY version;
```

**Expected Output:**

| `version` | `committed_at` | `operation` | `active_files` | `active_gb` | `gb_delta` |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `0` | `2025-03-01 08:00:00` | `WRITE` | `10` | `1.2` | `NULL` |
| `1` | `2025-03-02 08:00:00` | `APPEND` | `15` | `1.8` | `0.6` |
| `2` | `2025-03-03 08:00:00` | `DELETE (BAD)` | `15` | `0.4` | `-1.4` |
| `3` | `2025-03-03 09:00:00` | `RESTORE v1` | `15` | `1.8` | `1.4` |

**Step-by-step trace:**
1. `LAG(active_gb) OVER (ORDER BY version)` compares each version's logical footprint against the immediately preceding commit (`v0` has `NULL` delta because no prior commit exists).
2. `v1` (`APPEND`) added `5` files (`+0.6 GB`), reaching `1.8 GB`.
3. `v2` (`DELETE (BAD)`) kept `15` active rewritten/DV-masked entries representing only `0.4 GB` of live data (`-1.4 GB` delta)—while leaving `v1`'s original `1.8 GB` files sitting un-vacuumed on S3!
4. `v3` (`RESTORE v1`) immediately restores `active_gb` to `1.8 GB` (`+1.4 GB` delta) simply by toggling `remove`/`add` pointers inside `_delta_log`—zero terabytes copied, and `v2` remains intact in history for post-mortem diffing.

**Example 2: Comparing Storage Footprints of Shallow vs Deep Clones**

*(Uses preloaded table `clone_storage_audit` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="delta_time_travel_clone"
SELECT
  clone_name,
  clone_type,
  referenced_source_gb,
  copied_new_gb,
  extra_writes_gb,
  ROUND(copied_new_gb + extra_writes_gb, 2) AS billable_clone_gb
FROM clone_storage_audit
ORDER BY clone_type;
```

**Expected Output:**

| `clone_name` | `clone_type` | `referenced_source_gb` | `copied_new_gb` | `extra_writes_gb` | `billable_clone_gb` |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `dr_orders_deep` | `DEEP CLONE` | `0.0` | `1.8` | `0.25` | `2.05` |
| `staging_orders_shallow` | `SHALLOW CLONE` | `1.8` | `0.0` | `0.25` | `0.25` |

**Step-by-step trace:**
1. Both clones receive `0.25 GB` of new QA test writes (`extra_writes_gb`), stored inside each clone's own directory without touching production.
2. `staging_orders_shallow` copies `0.0 GB` from source (`referenced_source_gb = 1.8 GB` read via cross-table path pointers), so incremental billable storage is just **`0.25 GB`**.
3. `dr_orders_deep` physically copies all `1.8 GB` (`billable_clone_gb = 2.05 GB`), buying complete isolation from production `VACUUM` or accidental `DROP TABLE`.

**Example 3: SQL Time Travel Diff, `RESTORE`, and Incremental Cloning (Reference)**

```sql reference="Time Travel Audit Diff and Safe Cloning"
-- 1. Compare row counts before and after bad delete
SELECT
  (SELECT COUNT(*) FROM prod.orders VERSION AS OF 1) AS before_cnt,
  (SELECT COUNT(*) FROM prod.orders VERSION AS OF 2) AS after_cnt;

-- 2. Roll back production cleanly (appends v3)
RESTORE TABLE prod.orders TO VERSION AS OF 1;

-- 3. Spin up isolated staging copy without copying 10 TB
CREATE OR REPLACE TABLE dev.orders_qa SHALLOW CLONE prod.orders;

-- 4. Incremental DR backup (re-running only copies newly added files!)
CREATE OR REPLACE TABLE dr.orders_backup DEEP CLONE prod.orders;
```

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Keeping a long-lived `SHALLOW CLONE` (e.g., for monthly ML model training or analytics sandboxes) pointing to a production table that runs weekly `VACUUM RETAIN 168 HOURS`.
  - Why it fails: Seven days after prod compacts or deletes a file referenced by the shallow clone, `VACUUM` deletes that Parquet file from S3—instantly breaking the shallow clone with `FileNotFoundException`!
- ✅ **Right:** Use **`SHALLOW CLONE`** strictly for short-lived CI tests, PR branches, and same-day QA experiments (<`deletedFileRetentionDuration`), and use **`DEEP CLONE`** for long-lived snapshots, ML feature freezes, or cross-region DR.
- ❌ **Wrong:** Assuming `delta.logRetentionDuration = 'interval 30 days'` means you can `RESTORE` or Time Travel 25 days back while `VACUUM` runs weekly with default 7-day `deletedFileRetentionDuration`.
  - Why it fails: `_delta_log` still remembers what files *existed* 25 days ago, but `VACUUM` physically deleted those Parquet files 18 days ago! Time Travel fails as soon as **either** log retention or file retention expires.
- ✅ **Right:** Match `deletedFileRetentionDuration` to your actual Time Travel SLA (e.g., `interval 30 days` for both if 30-day rollback is required) and keep `logRetentionDuration >= deletedFileRetentionDuration`.
- ❌ **Wrong:** Expecting `VACUUM` on a `SHALLOW CLONE` to delete source table Parquet files, or deleting a shallow clone thinking it harms prod.
  - Why it fails/confuses teams: `VACUUM` on a shallow clone only deletes files inside the *clone's* own directory—never source files—and `DROP TABLE` on a shallow clone leaves source files untouched. However, running `VACUUM` on the *source* table ignores downstream shallow clones and **will** break them!
- ✅ **Right:** Treat source-table `VACUUM` as destructive to any active `SHALLOW CLONE`s; promote long-lived clones to `DEEP CLONE`s before source retention windows expire.

## When to Use & Comparisons

| Feature | Copy Cost | Speed | Survives Source `VACUUM`? | Best For |
| :--- | :--- | :--- | :--- | :--- |
| **Time Travel (`AS OF`)** | Zero | Instant | No (bounded by `VACUUM` window) | Incident diffing, reproducible ML runs, audit reads |
| **`RESTORE`** | Zero | Seconds | No (target version's files must exist) | Instant rollback of bad `DELETE`/`UPDATE`/`MERGE` |
| **`SHALLOW CLONE`** | Zero base copy | Seconds | **No** | Ephemeral dev/QA branches, zero-copy CI tests |
| **`DEEP CLONE`** | Copies table bytes | Minutes–hours (incremental on re-run) | **Yes** | Cross-account/region DR, table migration, long-term freezes |

**Decision Rules of Thumb:**
- Always verify target data with `SELECT ... VERSION AS OF N` **before** running `RESTORE TABLE ... TO VERSION AS OF N`.
- Remember **`DEEP CLONE` is incremental**: running `CREATE OR REPLACE TABLE dr.t DEEP CLONE prod.t` nightly only copies new Parquet files added since yesterday's clone!
- For zero-copy **table migration** across catalogs/paths within the same bucket without downtime, `DEEP CLONE` preserves full metadata safely, whereas `SHALLOW CLONE` is best reserved for temporary dev/test isolation.

## Key Takeaways

- **Time Travel (`VERSION AS OF` / `TIMESTAMP AS OF`)** works by replaying `_delta_log` up to the requested commit without touching later files.
- **`RESTORE`** recovers from bad writes in seconds by appending a **new commit** (`vN+1`) that re-activates old file pointers—preserving full audit history.
- **`SHALLOW CLONE`** creates an instant zero-copy metadata clone pointing to source Parquet files, but breaks if the source table `VACUUM`s those files.
- **`DEEP CLONE`** copies both Parquet files and `_delta_log` independently (and copies only incremental deltas on subsequent re-runs), surviving source `VACUUM` and `DROP TABLE`.
- Effective Time Travel retention is bounded by `MIN(logRetentionDuration, deletedFileRetentionDuration)`.
