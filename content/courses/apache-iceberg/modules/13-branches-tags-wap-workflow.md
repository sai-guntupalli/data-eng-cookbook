---
id: ice-13-branches-tags-wap-workflow
moduleId: mod-6
order: 2
title: "Iceberg Branches & Tags (WAP — Write-Audit-Publish Workflow)"
estimatedMinutes: 15
tags: [Branches, Tags, Write-Audit-Publish, WAP, Data Quality]
linkedChallengeIds: [ice-ch-5]
---

## Isolating Unvalidated Writes with Branches and Write-Audit-Publish (WAP)

**Write-Audit-Publish (WAP)** brings Git's branch-and-merge discipline natively to Apache Iceberg tables with **zero data duplication**. Instead of writing straight into `main`, pipelines stage new batches on an isolated branch, validate quality gates, and atomically publish clean commits.

> **Key Idea:** WAP guarantees downstream readers on `main` never observe unvalidated or corrupted rows—and failed batches can be dropped in metadata without rolling back production.

### Why Post-Write Quality Checks Fail

In traditional pipelines, a daily ETL job writes directly into the production table (`INSERT OVERWRITE` or `MERGE INTO`) and runs data quality checks *afterward*.

If those checks catch `50,000` `NULL` customer IDs, duplicate primary keys, or a `60%` row drop from an upstream outage, dashboards and ML models have already consumed bad data for 20 minutes. Engineers must then scramble to roll back or scrub production.

### The Three-Phase WAP Lifecycle

- **Write:** Stage new data onto an isolated **Iceberg Branch** (for example, `wap_20250311`). Production readers querying `main` never see uncommitted or unvalidated rows.
- **Audit:** Run SQL data quality assertions (row-count bounds, uniqueness, null checks, referential integrity) directly against the branch.
- **Publish:** If every audit check passes, atomically fast-forward `main` to the branch snapshot (`O(1)` metadata swap). If any check fails, alert and drop the branch with zero impact on production.

```diagram title="Write-Audit-Publish (WAP) Using Iceberg Branches"
1. CREATE BRANCH wap_0311 (points to main snapshot 1003)
2. WRITE to wap_0311      ──▶ snapshot 1004 (invisible on main!)
3. AUDIT wap_0311         ──▶ 0 nulls, 0 dupes, row count ok?
     ├── PASS ──▶ fast_forward('prod.orders', 'main', 'wap_0311')
     └── FAIL ──▶ DROP BRANCH wap_0311 (main stays clean!)
```

## Inside `metadata.json`: The `refs` Map (Branches vs. Tags)

Inside `metadata.json`, Iceberg maintains a `refs` map storing named pointers to snapshots alongside per-ref retention rules. Both **Branches** and **Tags** live inside `refs`, but they serve opposite mutability roles.

### Branches (`type: "branch"`)

- **Mutable Pointers:** Named refs such as `main`, `wap_20250311`, and `dev_backfill` advance whenever new commits target that branch.
- **Per-Branch Retention:** Each branch defines its own snapshot retention (`min-snapshots-to-keep` and `max-snapshot-age-ms`) plus a branch lifetime (`max-ref-age-ms`, set via `RETAIN N DAYS`).
- **Automatic Cleanup:** When `max-ref-age-ms` expires on an abandoned staging branch, `expire_snapshots` cleans up both the branch ref and its unmerged Parquet files automatically.

### Tags (`type: "tag"`)

- **Immutable Pointers:** Named tags such as `q1_2025_close` or `ml_train_v3` stay pinned to one specific `snapshot_id`.
- **Expiration Protection:** Tags **protect that snapshot and all its referenced Parquet files from `expire_snapshots`** until the tag's `RETAIN N DAYS` window elapses or the tag is explicitly dropped.

## Two Ways to Execute WAP in Production

Iceberg supports two complementary WAP patterns in Spark. Named branches have largely become the modern default because they appear directly in `.refs` and expire automatically.

### Pattern 1: Multi-Statement Branching (`CREATE BRANCH` + `fast_forward`)

- **Create the Branch:** Run `ALTER TABLE prod.orders CREATE OR REPLACE BRANCH wap_20250311 RETAIN 2 DAYS`.
- **Stage Writes:** Write across one or more SQL statements (`INSERT`, `MERGE`, `DELETE`) targeting `prod.orders.branch_wap_20250311` (or `SET spark.wap.branch = wap_20250311`).
- **Run Audits:** Execute multiple data quality checks directly against `prod.orders.branch_wap_20250311`.
- **Publish Atomically:** Promote the validated snapshot via `CALL system.fast_forward('prod.orders', 'main', 'wap_20250311')`.

### Pattern 2: Single-Job WAP ID (`write.wap.enabled` + `spark.wap.id`)

- **Unreferenced Staging:** Setting `write.wap.enabled = 'true'` and `spark.wap.id` stages a snapshot tagged with `wap.id` that is not yet attached to `main`.
- **Explicit Promotion:** After validation passes, `system.cherrypick_snapshot` promotes that staged snapshot onto `main`.
- **Why Branches Win:** Named branches (`spark.wap.branch`) have largely superseded `wap.id` because they are queryable in `.refs` and self-clean via `RETAIN`.

## `fast_forward` vs. Concurrent Writers on `main`

`system.fast_forward('prod.orders', 'main', 'wap_20250311')` succeeds only when `main` has not moved since the branch was created. Specifically, `main` must still be a direct, non-divergent ancestor of `wap_20250311`.

> **Watch Out:** If a concurrent Flink stream commits directly to `main` while your WAP branch is running, `fast_forward` rejects the promotion because the two histories have diverged.

### Handling Dual-Writer Tables

- **Use `cherrypick_snapshot` for Appends:** Call `system.cherrypick_snapshot('prod.orders', <wap_snapshot_id>)` for pure `append` or dynamic-overwrite batches when independent writers touch `main`.
- **Serialize `MERGE` Pipelines:** Keep `main` exclusively updated through serialized WAP branches, or re-run the `MERGE` onto a fresh branch after divergence.

## Worked Examples

Using `wap_branches_tags` (`iceberg_refs` and `wap_branch_runs`), let's inspect branches and tags and build an automated WAP publish gate.

Sample input table `iceberg_refs`:

| ref_name | ref_type | snapshot_id | min_snapshots_to_keep | max_ref_age_days | created_at |
|---|---|---|---|---|---|
| `main` | `BRANCH` | 1003 | 5 | 7 | `2025-03-01 00:00:00` |
| `wap_20250311` | `BRANCH` | 1004 | 1 | 2 | `2025-03-11 09:00:00` |
| `wap_bad_batch` | `BRANCH` | 1005 | 1 | 2 | `2025-03-11 10:00:00` |
| `q1_2025_close` | `TAG` | 1002 | NULL | 365 | `2025-03-10 00:05:00` |

**Example 1: Basic — inspecting active Branches vs. Tags**

*(Uses preloaded table `iceberg_refs` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="wap_branches_tags"
SELECT
  ref_name,
  ref_type,
  snapshot_id,
  min_snapshots_to_keep,
  max_ref_age_days,
  created_at
FROM iceberg_refs
ORDER BY ref_type, created_at;
```

*Expected output:* Four refs grouped by `ref_type`: three `BRANCH`es (`main`, `wap_20250311`, `wap_bad_batch`) and one `TAG` (`q1_2025_close`).

*Step-by-step trace:*
1. `FROM iceberg_refs` simulates querying `prod.orders.refs`.
2. `ORDER BY ref_type, created_at` lists mutable `BRANCH` entries first: `main` keeps `5` snapshots for `7` days, while transient WAP branches keep `1` snapshot for `2` days (`RETAIN 2 DAYS`).
3. `q1_2025_close` (`TAG`) has `min_snapshots_to_keep = NULL` (since a tag points to one immutable snapshot `1002`) and `max_ref_age_days = 365`, keeping snapshot `1002` protected for a full year.

*Why this output happened:* `main` and the two `wap_*` refs are mutable `BRANCH`es (with short `2`-day retention on staging branches), while `q1_2025_close` is an immutable `TAG` pinned to snapshot `1002` for `365` days.

**Example 2: Practical pipeline case — evaluating WAP branch quality gates before `fast_forward`**

*(Uses preloaded table `wap_branch_runs` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="wap_branches_tags"
SELECT
  branch_name,
  snapshot_id,
  staged_rows,
  null_key_rows,
  duplicate_key_rows,
  ROUND((prev_main_rows - staged_rows) * 100.0 / prev_main_rows, 2) AS row_drop_pct,
  CASE
    WHEN staged_rows > 0
     AND null_key_rows = 0
     AND duplicate_key_rows = 0
     AND ((prev_main_rows - staged_rows) * 100.0 / prev_main_rows) <= 10.0
    THEN 'READY_TO_PUBLISH'
    ELSE 'BLOCKED_AUDIT_FAILED'
  END AS publish_decision
FROM wap_branch_runs
ORDER BY snapshot_id;
```

*Expected output:* Three audit gate decisions: `wap_20250311` (`READY_TO_PUBLISH`, `-2.00%` drop), `wap_bad_batch` (`BLOCKED_AUDIT_FAILED`, `58.00%` drop + `15` nulls), and `wap_dup_batch` (`BLOCKED_AUDIT_FAILED`, `42` duplicates).

*Step-by-step trace:*
1. `wap_20250311` (`1,020,000` rows vs `1,000,000` prev): `row_drop_pct = -2.00%` (grew by 2%), `null_key_rows = 0`, `duplicate_key_rows = 0` -> all four audit predicates pass -> `READY_TO_PUBLISH`.
2. `wap_bad_batch` (`420,000` rows): `null_key_rows = 15` fails `= 0`, and `(1000000 - 420000) * 100.0 / 1000000 = 58.00%` exceeds the `10.0%` drop threshold -> `BLOCKED_AUDIT_FAILED`.
3. `wap_dup_batch` (`1,005,000` rows): row count grew cleanly (`-0.50%`), `null_key_rows = 0`, **but** `duplicate_key_rows = 42` fails `= 0` -> `BLOCKED_AUDIT_FAILED`.

*Why this output happened:* Only `wap_20250311` (`1.02M` rows, `0` nulls, `0` duplicates, `-2.0%` drop) returns `READY_TO_PUBLISH`. Both `wap_bad_batch` (`15` nulls + `58%` drop) and `wap_dup_batch` (`42` duplicates) are blocked before reaching `main`.

**Example 3: Edge case — executing the complete WAP flow in Spark SQL**

```sql reference="Iceberg SQL"
-- 1. Create an isolated branch & write staged data
ALTER TABLE prod.orders CREATE OR REPLACE BRANCH wap_20250311 RETAIN 2 DAYS;
INSERT INTO prod.orders.branch_wap_20250311
SELECT * FROM staging.orders_20250311;

-- 2. Audit directly on the branch before publishing
SELECT COUNT(*) AS null_keys
FROM prod.orders.branch_wap_20250311
WHERE order_id IS NULL;

-- 3. Atomically fast-forward main, then pin an immutable quarterly tag
CALL system.fast_forward('prod.orders', 'main', 'wap_20250311');
ALTER TABLE prod.orders CREATE TAG q1_2025_close RETAIN 365 DAYS;
```

*Why this matters:*
- **Linear History Guard:** `system.fast_forward` requires `main` not to have diverged from `wap_20250311`'s base snapshot; if another writer committed concurrently, use `cherrypick_snapshot` or re-run the merge on a fresh branch.
- **Per-Table Scope:** Iceberg branches are **table-scoped**—if you need an atomic branch spanning *multiple tables* at once (`orders` and `customers` together), pair Iceberg with **Project Nessie**.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Writing straight into `main` (`INSERT OVERWRITE prod.orders ...`) and running dbt/Great Expectations tests afterward, forcing emergency rollbacks whenever upstream data fails quality checks.
- ✅ **Right:** Stage batches onto `prod.orders.branch_<run_id>`, run all quality gates directly against the branch, and promote via `system.fast_forward` only after every assertion passes.
- ❌ **Wrong:** Creating WAP branches without `RETAIN N DAYS` (`CREATE BRANCH wap_run`), leaving hundreds of abandoned failed-run branches holding expired Parquet files on S3 indefinitely!
- ✅ **Right:** Always specify `RETAIN 2 DAYS` (or `RETAIN 7 DAYS`) on transient WAP branches and `DROP BRANCH` explicitly in your orchestrator's failure handler once diagnostics finish.
- ❌ **Wrong:** Using `ALTER TABLE ... CREATE BRANCH` expecting it to isolate changes across *five different tables* in one atomic commit.
- ✅ **Right:** Remember Iceberg `refs` are **per-table** inside each table's `metadata.json`; if you need cross-table atomic branching (`orders + line_items`), use a catalog with multi-table Git semantics like **Project Nessie**.

## When to Use & Comparisons

| Mechanism | Mutable? | Protected From `expire_snapshots`? | Best For |
|---|---|---|---|
| **Iceberg Branch** | Yes | Yes (until `RETAIN` age expires) | Write-Audit-Publish (WAP) staging, safe experimentation, isolated backfills |
| **Iceberg Tag** | No | Yes (until `RETAIN` age expires) | Month-end finance closes, ML training dataset reproducibility, regulatory holds |
| **Catalog Branch (Nessie)** | Yes (Multi-table) | Catalog-managed | Cross-table atomic ETL promotion across multiple Iceberg tables |

**Rule of thumb:** Use **Branches** (`RETAIN 2 DAYS`) for every batch ETL pipeline that modifies critical gold/mart tables so broken upstream feeds never reach BI dashboards; use **Tags** (`RETAIN 365 DAYS`) for immutable financial closes and ML model training snapshots.

## Key Takeaways

- Iceberg Branches and Tags are zero-copy named pointers inside `metadata.json` (`refs`) with independent retention rules.
- **Write-Audit-Publish (WAP)** writes to an isolated branch, runs SQL quality assertions, and promotes to `main` via an atomic `O(1)` `system.fast_forward`—guaranteeing downstream readers never observe bad batches.
- Always configure `RETAIN N DAYS` on WAP branches so failed or orphaned staging branches never leak S3 storage forever.
- `fast_forward` requires linear non-divergent history on `main`; use `cherrypick_snapshot` when appending alongside independent concurrent writers.
- Tags pin immutable snapshots across `expire_snapshots` runs for compliance audits and reproducible ML datasets.
