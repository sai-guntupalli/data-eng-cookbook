---
id: dl-delta-sharing-and-uniform
moduleId: mod-7
order: 2
title: Delta Sharing & Delta UniForm (Iceberg Interoperability)
estimatedMinutes: 15
tags: [Delta Sharing, Delta UniForm, Iceberg Interop, Open Protocol, Zero-Copy]
---

## Zero-Copy Cross-Platform Sharing & Multi-Format Interoperability

As data teams grew beyond single-engine silos, two expensive bottlenecks emerged:
1. **Cross-Organization & Cross-Cloud Data Sharing:** Delivering live tables to external customers, partners, or a BI team running Power BI/DuckDB/Snowflake historically required nightly CSV/Parquet exports over SFTP or duplicating terabytes across S3 buckets—introducing stale data, brittle ETL, and double storage bills.
2. **Table Format Lock-In:** Standardizing writers on Delta Lake meant Iceberg-native engines (like Snowflake Iceberg tables or Iceberg-only Trino/BigQuery catalogs) could not query those tables natively without copying every Parquet file into a second Iceberg table.

**Delta Sharing** (an open REST protocol for zero-copy, cross-platform data sharing) and **Delta UniForm** (Universal Format—generating lightweight Iceberg/Hudi metadata alongside `_delta_log`) solve both problems using one unifying idea: **store and govern the Parquet files once, and let every authorized engine and partner read them directly**.

```diagram title="Delta UniForm + Delta Sharing Over One Parquet Copy"
               [Single Immutable Parquet Data Copy on S3]
                  ▲                                    ▲
      ┌───────────┴───────────┐                        │
      ▼                       ▼                        │
[_delta_log/]       [Iceberg metadata.json]            │
(Delta Writers)     (UniForm Async Metadata)           │
      │                       │                        │
      ▼                       ▼                        ▼
Spark / DBX         Snowflake / Trino/BQ     [Delta Sharing Server]
                                              ─▶ Pre-signed S3 URLs
                                              ─▶ Direct DuckDB/pandas
```

## Delta Sharing Architecture (Open REST + Pre-Signed URLs)

Delta Sharing is an open protocol (Linux Foundation) separating **authentication/planning** from **bulk data transfer**:
1. **Authenticate & Authorize:** The recipient client (DuckDB, pandas, Apache Spark, Power BI, Snowflake, or Tableau) authenticates to the **Delta Sharing Server** using a bearer token or OIDC federation and requests a table (`GET /shares/{share}/schemas/{schema}/tables/{table}/query`) with optional SQL/JSON predicate hints (`region = 'EU'`).
2. **Metadata Pruning on the Server:** The sharing server reads `_delta_log` (without touching Parquet data!), applies partition and min/max data-skipping pruning for the recipient's filter, and identifies only the matching Parquet files.
3. **Direct Parallel Stream via Pre-Signed URLs:** Instead of proxying gigabytes through an API server, the sharing server generates **short-lived pre-signed S3/ADLS/GCS URLs** (typically valid 15–60 minutes) and returns them in the JSON response. The recipient streams Parquet bytes **directly** from object storage in parallel!
4. **History & CDF Sharing (`WITH HISTORY`):** When shared `WITH HISTORY`, recipients can query historical snapshots (`versionAsOf`) or incremental **Change Data Feed** (`startingVersion`) using the exact same pre-signed URL protocol.

## Delta UniForm Internals (Write Delta, Read as Iceberg or Hudi)

When **`'delta.universalFormat.enabledFormats' = 'iceberg'`** is enabled on a Delta table:
1. **Normal Delta Commit:** Writers commit normally to `_delta_log/` (`000...42.json`) with zero extra write latency on the critical path.
2. **Async Metadata Translation:** Immediately after commit, a lightweight background translator converts the Delta commit's `add`/`remove` actions and schema into native **Apache Iceberg `metadata.json`**, **Manifest List**, and **Manifest Avro** files (e.g., snapshot `70042`) pointing to the **exact same Parquet file paths** on S3.
3. **Compatibility Requirements (`IcebergCompatV2`):** Iceberg requires numeric field IDs inside Parquet schemas and specific Deletion Vector semantics. Setting `'delta.enableIcebergCompatV2' = 'true'` automatically enforces `'delta.columnMapping.mode' = 'name'` (which assigns Iceberg-compatible field IDs) and guards against incompatible Delta features.
4. **Negligible Overhead:** Translating metadata for a 120-file table adds roughly ~48 KB of Iceberg JSON/Avro files (~0.01% overhead) with **zero duplicated Parquet rows**.

## Worked Examples

Let's query `delta_sharing_uniform`, which models UniForm metadata translation state (`uniform_sync_status`) and predicate-pruned Delta Sharing recipient requests (`delta_share_requests`).

**Sample Input (`uniform_sync_status` & `delta_share_requests`):**

*`uniform_sync_status`:* `gold.orders` (`delta_version = 42`, `iceberg_snapshot_id = 70042`, `metadata_overhead_kb = 48.0`, `data_files_shared = 120`) and `gold.customers` (`delta_version = 18`, `iceberg_snapshot_id = 70018`, `metadata_overhead_kb = 16.0`, `data_files_shared = 12`).

*`delta_share_requests`:* `acme_snowflake` querying `gold.orders` with `region = 'EU'` (`14` files, `1780.0 MB`) and `beta_duckdb` querying `gold.customers` with `tier = 'ENTERPRISE'` (`2` files, `18.5 MB`).

**Example 1: Auditing UniForm Metadata Sync Across Formats**

*(Uses preloaded table `uniform_sync_status` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="delta_sharing_uniform"
SELECT
  table_name,
  delta_version,
  iceberg_snapshot_id,
  data_files_shared,
  metadata_overhead_kb,
  ROUND(metadata_overhead_kb / data_files_shared, 2) AS kb_per_data_file
FROM uniform_sync_status
ORDER BY table_name;
```

**Expected Output:**

| `table_name` | `delta_version` | `iceberg_snapshot_id` | `data_files_shared` | `metadata_overhead_kb` | `kb_per_data_file` |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `gold.customers` | `18` | `70018` | `12` | `16.0` | `1.33` |
| `gold.orders` | `42` | `70042` | `120` | `48.0` | `0.40` |

**Step-by-step trace:**
1. `gold.orders` has `120` Parquet files (often ~15–30 GB total). Emitting Iceberg snapshot `70042` (plus Hudi commit `20250312080000`) adds only `48.0 KB` (`0.40 KB` per data file)—demonstrating why UniForm scales to multi-TB tables with essentially zero storage duplication.
2. Both Delta clients (`v42`) and Iceberg clients (`snapshot 70042`) read the exact same `120` Parquet objects with full Snapshot Isolation.

**Example 2: Inspecting Predicate-Pruned Delta Sharing Transfers**

*(Uses preloaded table `delta_share_requests` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="delta_sharing_uniform"
SELECT
  share_name,
  recipient,
  table_name,
  predicate_filter,
  files_returned,
  egress_mb
FROM delta_share_requests
ORDER BY egress_mb DESC;
```

**Expected Output:**

| `share_name` | `recipient` | `table_name` | `predicate_filter` | `files_returned` | `egress_mb` |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `partner_analytics` | `acme_snowflake` | `gold.orders` | `region = 'EU'` | `14` | `1780.0` |
| `partner_analytics` | `beta_duckdb` | `gold.customers` | `tier = 'ENTERPRISE'` | `2` | `18.5` |

**Step-by-step trace:**
1. When `acme_snowflake` queries `gold.orders` filtered by `region = 'EU'`, the Delta Sharing server evaluates `_delta_log` stats and issues pre-signed URLs for only `14` of the `120` Parquet files (`1780.0 MB`), skipping the remaining `106` non-EU files.
2. When `beta_duckdb` queries `gold.customers` filtered by `tier = 'ENTERPRISE'`, only `2` of `12` files (`18.5 MB`) are returned as pre-signed URLs—keeping cross-cloud egress costs minimal.

**Example 3: Enabling Delta UniForm & Creating a Delta Share (Reference)**

```sql reference="Enabling Delta UniForm (Iceberg) & Sharing a Table"
-- 1. Enable UniForm (requires Column Mapping 'name' + IcebergCompatV2)
CREATE TABLE gold.orders (
  order_id STRING,
  region STRING,
  amount_usd DOUBLE
)
USING DELTA
TBLPROPERTIES (
  'delta.columnMapping.mode' = 'name',
  'delta.enableIcebergCompatV2' = 'true',
  'delta.universalFormat.enabledFormats' = 'iceberg'
);

-- 2. Share read-only snapshot & CDF via Delta Sharing SQL
CREATE SHARE partner_analytics;
ALTER SHARE partner_analytics ADD TABLE gold.orders WITH HISTORY;
GRANT SELECT ON SHARE partner_analytics TO RECIPIENT beta_duckdb;
```

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Turning on `'delta.universalFormat.enabledFormats' = 'iceberg'` on an existing Delta table without `'delta.columnMapping.mode' = 'name'` and `'delta.enableIcebergCompatV2' = 'true'` (or while leaving incompatible features active).
  - Why it fails: Iceberg requires explicit integer column field IDs inside Parquet files and compatible deletion/type semantics; enabling UniForm without `IcebergCompatV2` fails validation or skips Iceberg metadata generation.
- ✅ **Right:** Enable `'delta.columnMapping.mode' = 'name'` and `'delta.enableIcebergCompatV2' = 'true'` (and verify DV/Iceberg v2/v3 compatibility on your engine) before activating UniForm.
- ❌ **Wrong:** Building nightly Spark ETL jobs that export Gold Delta tables as S3 CSV/Parquet dumps for external partners or Snowflake/DuckDB consumers.
  - Why it fails: Duplicated pipelines drift out of sync, expose un-governed buckets, incur stale-data SLAs, and double storage/compute costs.
- ✅ **Right:** Use **Delta Sharing** (`WITH HISTORY` when partners want incremental CDF syncs) so external consumers query live governed snapshots directly via pre-signed URLs.
- ❌ **Wrong:** Expecting Iceberg clients reading a UniForm table to *write* directly into Iceberg metadata (`INSERT` from Snowflake into Iceberg metadata) alongside Delta writers.
  - Why it fails: UniForm is **single-writer (Delta), multi-reader (Delta + Iceberg + Hudi)**; concurrent Iceberg-side commits bypass `_delta_log` and diverge!
- ✅ **Right:** Route all mutations (`INSERT`, `MERGE`, `OPTIMIZE`) through Delta writers, and treat Iceberg/Hudi UniForm metadata as read-only interoperability for external engines.

## When to Use & Comparisons

| Interop Mechanism | Solves | Writer / Reader Model | Storage Overhead | Best For |
| :--- | :--- | :--- | :--- | :--- |
| **Delta UniForm** | Multi-engine read compatibility (Snowflake, Trino, BigQuery Iceberg readers) | **Delta writes**, Delta/Iceberg/Hudi read | Kilobytes (metadata JSON/Avro only) | Organizations with mixed Spark/Databricks + Snowflake/Trino stacks |
| **Delta Sharing** | Cross-org, cross-cloud, multi-tool secure table & CDF sharing | Provider governs Delta; external recipients read via REST + pre-signed URLs | Zero extra data copies (network egress only on read) | Partner feeds, data products, DuckDB/pandas/Power BI external access |

**Decision Rules of Thumb:**
- Choose **Delta UniForm** when internal or cloud-catalog consumers (Snowflake, BigQuery, Trino) live inside your cloud/catalog ecosystem and natively speak Iceberg.
- Choose **Delta Sharing** when sharing across **company boundaries, different clouds (AWS ↔ Azure/GCP), or lightweight clients** (DuckDB, pandas, Power BI) without granting direct IAM bucket permissions.
- Always share **`WITH HISTORY`** on Delta Shares feeding downstream incremental pipelines so recipients can pull Change Data Feed (`startingVersion`) instead of re-downloading full snapshots daily.

## Key Takeaways

- **Delta Sharing** is an open REST protocol that performs `_delta_log` pruning server-side and returns **short-lived pre-signed URLs**, letting recipients stream Parquet directly from S3/ADLS/GCS without proxy bottlenecks.
- **Delta UniForm** maintains lightweight **Iceberg** (and Hudi) metadata asynchronously alongside `_delta_log` over the **exact same Parquet files** (~0.01% metadata overhead, zero data duplication).
- Enabling UniForm requires **`delta.columnMapping.mode = 'name'`** and **`delta.enableIcebergCompatV2 = 'true'`** so Parquet files embed Iceberg field IDs.
- Remember UniForm's contract: **Delta is the single writer**; Iceberg/Hudi metadata is translated read-only.
- Sharing tables **`WITH HISTORY`** unlocks Time Travel and incremental Change Data Feed consumption for external Delta Sharing recipients.
