---
id: sf-12-account-usage-views
moduleId: sf-mod-5
order: 3
title: Essential ACCOUNT_USAGE Views (QUERY_HISTORY, WAREHOUSE_METERING_HISTORY, TABLE_STORAGE_METRICS, ACCESS_HISTORY)
estimatedMinutes: 17
tags: [ACCOUNT_USAGE, Reference, FinOps, Governance, Observability]
linkedChallengeIds: [sf-ch-8]
---

## Built-In Cost, Performance, and Governance Telemetry via `ACCOUNT_USAGE`

In traditional data platforms, answering basic operational questions—*Who queried the customer email column yesterday? Which dashboard spilled 200 GB to disk? Why did our storage bill double overnight?*—requires stitching together external cloud logs, query profiler scrapers, and billing exports.

Snowflake eliminates external telemetry plumbing by exposing a built-in observability schema called **`SNOWFLAKE.ACCOUNT_USAGE`**. Every query execution, hourly warehouse credit charge, byte of Time Travel/Fail-safe storage, Snowpipe load event, column-level PII access, and RBAC role grant is recorded automatically in SQL-queryable views retained for **365 days**.

This reference chapter covers the **9 essential `ACCOUNT_USAGE` views**, their exact latency and retention rules, the `DELETED_ON IS NULL` gotcha, and when to switch to real-time `INFORMATION_SCHEMA` table functions instead.

## `SNOWFLAKE.ACCOUNT_USAGE` vs. `INFORMATION_SCHEMA`

Before querying telemetry, you must know which of Snowflake's two system schemas fits your latency and retention window:

```diagram title="ACCOUNT_USAGE vs INFORMATION_SCHEMA Observability Tradeoff"
[INFORMATION_SCHEMA] ─▶ Real-time (0s lag), 7-14d, single-DB scope
[ACCOUNT_USAGE]      ─▶ 45m-3h lag, 365d history, Account + dropped!
```

| Dimension | `INFORMATION_SCHEMA` (Table Functions) | `SNOWFLAKE.ACCOUNT_USAGE` (Views) |
|---|---|---|
| **Data Latency** | **Real-time (0 seconds)** | **45 minutes to 3 hours** depending on view |
| **History Retention** | Short (**7 to 14 days**, capped at 10,000 rows per call on some functions) | **365 days (1 full year)** |
| **Scope** | Current database only (for schema/table functions) | **Account-wide** across all databases, warehouses & shares |
| **Dropped Objects** | Immediately gone once dropped | **Retained** (with a non-null `deleted` / `deleted_on` timestamp!) |
| **Default Access** | Available to object owners/roles | Restricted to `ACCOUNTADMIN` (grant `IMPORTED PRIVILEGES ON DATABASE SNOWFLAKE` to a FinOps/SecOps role!) |

## The 9 Essential `ACCOUNT_USAGE` Views Breakdown

| `ACCOUNT_USAGE` View | Typical Latency | Key Diagnostic Columns | Primary Engineering & FinOps Use Case |
|---|---|---|---|
| `QUERY_HISTORY` | ~45 min | `query_id`, `warehouse_name`, `user_name`, `role_name`, `execution_time`, `queued_overload_time`, `bytes_spilled_to_local_storage`, `bytes_spilled_to_remote_storage`, `partitions_scanned`, `partitions_total`, `credits_used_cloud_services` | Triage slow queries, queue bottlenecks, remote disk spill, partition pruning ratios, and Result Cache hit rates |
| `WAREHOUSE_METERING_HISTORY` | ~1–3 hrs | `warehouse_name`, `start_time`, `end_time`, `credits_used`, `credits_used_compute`, `credits_used_cloud_services` | Hourly compute vs. Cloud Services spend tracking, 10% Cloud Services audit, and anomaly detection |
| `TABLE_STORAGE_METRICS` | ~1–2 hrs | `table_schema`, `table_name`, `is_transient`, `active_bytes`, `time_travel_bytes`, `failsafe_bytes`, `retained_for_clone_bytes`, `table_dropped` | Spot `PERMANENT` high-churn tables bloating Time Travel and 7-day Fail-safe storage |
| `COPY_HISTORY` | ~45 min–2 hrs | `table_name`, `file_name`, `status`, `row_count`, `row_parsed`, `error_count`, `first_error_message`, `last_load_time` | Audit both bulk `COPY INTO` and Snowpipe partial/failed file loads across 365 days |
| `PIPE_USAGE_HISTORY` | ~1–3 hrs | `pipe_name`, `start_time`, `credits_used`, `files_inserted`, `bytes_inserted` | Catch tiny-file Snowpipe overhead (`credits_used / GB` spikes from `0.06` cr/1K files) |
| `ACCESS_HISTORY` *(Enterprise+)* | ~1–3 hrs | `query_id`, `user_name`, `direct_objects_accessed`, `base_objects_accessed`, `objects_modified` | Column-level PII audit & impact analysis—tracks underlying base tables even when queried through views! |
| `GRANTS_TO_ROLES` | ~2 hrs | `privilege`, `granted_on`, `name`, `grantee_name`, `deleted_on` | Full RBAC privilege & role-inheritance graph audit |
| `AUTOMATIC_CLUSTERING_HISTORY` | ~1–3 hrs | `table_name`, `start_time`, `credits_used`, `num_bytes_reclustered` | Monitor serverless credit burn on clustered tables (catch over-clustering on high-churn tables) |
| `TASK_HISTORY` | ~45 min | `name`, `root_task_id`, `state`, `error_code`, `error_message`, `scheduled_time` | Historical SLA tracking and failure alerting across Task DAGs |

## Critical Metadata Subtlety: Soft Deletes & `VARIANT` Arrays

Two quirks trip up engineers writing production `ACCOUNT_USAGE` queries for the first time:

1. **Soft-deleted rows (`DELETED_ON IS NULL`):** Views like `GRANTS_TO_ROLES`, `TABLES`, `SCHEMATA`, and `ROLES` retain revoked grants and dropped objects for 365 days! Always add `WHERE deleted_on IS NULL` (or `WHERE deleted IS NULL` on `TABLES`) when auditing *currently active* permissions or live objects.
2. **Nested `VARIANT` arrays in `ACCESS_HISTORY`:** `BASE_OBJECTS_ACCESSED` and `DIRECT_OBJECTS_ACCESSED` are JSON `ARRAY` columns (`[{"objectName": "DB.GOLD.CUSTOMERS_PII", "columns": [{"columnName": "EMAIL"}]}]`). In production Snowflake, you explode them with `LATERAL FLATTEN` to audit column-level reads across views and downstream tables.

## Worked Examples

**Example 1: Basic — auditing storage retention multipliers via `TABLE_STORAGE_METRICS`**

*(Uses preloaded table `table_storage_metrics` — click **View Setup** to inspect the full input data.)*

```sql runnable="snowflake" dataset="storage_metrics"
SELECT
  table_schema,
  table_name,
  table_type,
  ROUND(active_bytes / 1e9, 1) AS active_gb,
  ROUND(time_travel_bytes / 1e9, 1) AS time_travel_gb,
  ROUND(failsafe_bytes / 1e9, 1) AS failsafe_gb,
  ROUND((active_bytes + time_travel_bytes + failsafe_bytes + retained_for_clone_bytes) / 1e9, 1) AS total_billed_gb
FROM table_storage_metrics
ORDER BY total_billed_gb DESC;
```

**Expected output:**

| table_schema | table_name | table_type | active_gb | time_travel_gb | failsafe_gb | total_billed_gb |
|---|---|---|---|---|---|---|
| BRONZE | STG_EVENTS | PERMANENT | 200.0 | 2400.0 | 15400.0 | 18000.0 |
| SILVER | FACT_ORDERS | PERMANENT | 500.0 | 120.0 | 350.0 | 1015.0 |
| STAGING | TMP_STAGE_LOAD | TRANSIENT | 180.0 | 90.0 | 0.0 | 270.0 |
| DEV_CLONE | FACT_ORDERS_DEV | PERMANENT | 12.0 | 0.0 | 0.0 | 12.0 |

**Step-by-step trace:**
1. Summing all four byte buckets (`active_bytes + time_travel_bytes + failsafe_bytes + retained_for_clone_bytes`) mirrors Snowflake's exact storage billing formula (noting that `retained_for_clone_bytes` prevents double-billing—the original owner only pays for deleted partitions still referenced by a clone!).
2. `BRONZE.STG_EVENTS` holds just `200.0` GB active data, yet bills for `18,000.0` GB (`18` TB) because heavy daily DML rewrites on a `PERMANENT` table trap old micro-partitions in Time Travel (`2.4` TB) and mandatory 7-day Fail-safe (`15.4` TB).
3. Converting `STG_EVENTS` to `TRANSIENT` (like `TMP_STAGE_LOAD`, `failsafe_gb = 0.0`) immediately cuts `15.4` TB of wasted storage.

**Example 2: Practical — pruning efficiency & spill triage via `QUERY_HISTORY`**

*(Uses preloaded table `query_history` — click **View Setup** to inspect the full input data.)*

```sql runnable="snowflake" dataset="query_perf"
SELECT
  query_id,
  warehouse_name,
  user_name,
  ROUND(100.0 * partitions_scanned / NULLIF(partitions_total, 0), 1) AS pct_partitions_scanned,
  ROUND(bytes_spilled_remote / 1e9, 1) AS remote_spill_gb,
  used_result_cache
FROM query_history
ORDER BY pct_partitions_scanned DESC, remote_spill_gb DESC;
```

**Expected output:**

| query_id | warehouse_name | user_name | pct_partitions_scanned | remote_spill_gb | used_result_cache |
|---|---|---|---|---|---|
| Q-01 | TRANSFORM_WH | DBT_SVC | 98.0 | 180.0 | FALSE |
| Q-04 | TRANSFORM_WH | DBT_SVC | 4.2 | 0.0 | FALSE |
| Q-02 | BI_WH | ALICE | 2.5 | 0.0 | FALSE |
| Q-03 | BI_WH | BOB | 0.0 | 0.0 | TRUE |

**Step-by-step trace:**
1. `NULLIF(partitions_total, 0)` avoids division-by-zero for metadata/DDL queries (`SHOW`, `CREATE`) that scan `0` partitions.
2. `Q-01` scanned `980 / 1000 = 98.0%` of micro-partitions (near-full table scan—poor predicate pruning) and spilled `180.0` GB remotely (`TRANSFORM_WH` `MEDIUM` out of RAM).
3. `Q-04` scanned only `4.2%` of partitions (`42 / 1000`) with `0.0` spill after clustering/filtering properly and sizing up to `LARGE`.
4. `Q-03` returned `0.0%` partitions scanned because `used_result_cache = TRUE` served the exact answer straight from Cloud Services in `85 ms`.

**Example 3: Edge case — auditing sensitive column reads via `ACCESS_HISTORY` (and `DELETED_ON IS NULL` on `GRANTS_TO_ROLES`)**

*(Uses preloaded table `customers_pii` — click **View Setup** to inspect the full input data.)*

```sql runnable="snowflake" dataset="rbac_governance"
SELECT
  user_name,
  role_name,
  table_name,
  column_name,
  CAST(query_start_time AS VARCHAR) AS accessed_at
FROM access_history
WHERE table_name = 'GOLD.CUSTOMERS_PII'
ORDER BY query_start_time;
```

**Expected output:**

| user_name | role_name | table_name | column_name | accessed_at |
|---|---|---|---|---|
| ALICE | ROLE_PII_READER | GOLD.CUSTOMERS_PII | EMAIL | 2026-03-01 10:00:00 |
| CAROL | ROLE_ETL | GOLD.CUSTOMERS_PII | LTV_USD | 2026-03-01 10:12:00 |

**Step-by-step trace:**
1. Filtering `table_name = 'GOLD.CUSTOMERS_PII'` isolates PII accesses from benign reads like Bob's `SILVER.FACT_ORDERS` query (`Q-11`).
2. Notice the governance signal: Alice read `EMAIL` using `ROLE_PII_READER`, while Carol read `LTV_USD` using `ROLE_ETL`. In real Snowflake `SNOWFLAKE.ACCOUNT_USAGE.ACCESS_HISTORY` (Enterprise+), even if Alice queried a downstream BI view `V_CUSTOMER_EXPORT`, `BASE_OBJECTS_ACCESSED` resolves lineage all the way down to `GOLD.CUSTOMERS_PII.EMAIL`.
3. When pairing this with `SNOWFLAKE.ACCOUNT_USAGE.GRANTS_TO_ROLES` to verify who currently holds `ROLE_PII_READER`, remember to filter `WHERE deleted_on IS NULL` so revoked past grants aren't reported as active!

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Querying `SNOWFLAKE.ACCOUNT_USAGE.GRANTS_TO_ROLES` or `TABLES` without `WHERE deleted_on IS NULL` / `WHERE deleted IS NULL`—alerts your security team about permissions that were revoked six months ago!
- ✅ **Right:** Always filter `WHERE deleted_on IS NULL` (or `deleted IS NULL`) on `ACCOUNT_USAGE` object/grant views unless intentionally auditing historical drops.
- ❌ **Wrong:** Building an on-call pager script that polls `SNOWFLAKE.ACCOUNT_USAGE.QUERY_HISTORY` every 2 minutes expecting to catch a query that just failed 30 seconds ago (`ACCOUNT_USAGE` lags by **45 min–3 hr**!).
- ✅ **Right:** Use `INFORMATION_SCHEMA` table functions (`TABLE(INFORMATION_SCHEMA.QUERY_HISTORY())`, `TABLE(INFORMATION_SCHEMA.COPY_HISTORY(...))`) for zero-latency alerting over the last few hours, and `SNOWFLAKE.ACCOUNT_USAGE` for 365-day FinOps, SLA trends, and compliance audits.
- ❌ **Wrong:** Granting `ACCOUNTADMIN` to every analytics engineer just so they can read FinOps views in the `SNOWFLAKE` database.
- ✅ **Right:** Grant `IMPORTED PRIVILEGES ON DATABASE SNOWFLAKE` to a scoped `ROLE_FINOPS` or `ROLE_PLATFORM_OBS` custom role (or expose curated views in an `OPS` database).

## When to Use & Comparisons

| Observability Need | Use `INFORMATION_SCHEMA` | Use `SNOWFLAKE.ACCOUNT_USAGE` |
|---|---|---|
| Debug a pipeline failure or queue storm from 2 minutes ago | **Yes** (`0s` lag, real-time) | No (`45 min – 3 hr` lag) |
| 90-day / 365-day warehouse credit & storage chargeback | No (`7–14 day` max retention) | **Yes** (`365 days`, account-wide) |
| Audit Fail-safe storage on tables that were already dropped | No (live objects only) | **Yes** (`TABLE_STORAGE_METRICS` keeps dropped tables) |
| Column-level PII lineage across views (`ACCESS_HISTORY`) | No equivalent | **Yes** (Enterprise Edition+) |

## Key Takeaways

- `SNOWFLAKE.ACCOUNT_USAGE` provides **365 days** of account-wide execution, metering, storage, load, clustering, RBAC, and column-access telemetry—with **45 min to 3 hr latency**.
- Use **`WAREHOUSE_METERING_HISTORY`** for compute vs. 10% Cloud Services tracking, **`QUERY_HISTORY`** for spill/queue/pruning diagnostics, and **`TABLE_STORAGE_METRICS`** to catch `PERMANENT` tables bloating Fail-safe bytes.
- Always filter **`WHERE deleted_on IS NULL`** (or `deleted IS NULL`) on `GRANTS_TO_ROLES` and `TABLES` so historical soft-deletes don't pollute live audits.
- Switch to **`INFORMATION_SCHEMA`** table functions whenever you need **0-second real-time** diagnostics for the past few hours, and never hand out `ACCOUNTADMIN` when `IMPORTED PRIVILEGES ON DATABASE SNOWFLAKE` suffices.
