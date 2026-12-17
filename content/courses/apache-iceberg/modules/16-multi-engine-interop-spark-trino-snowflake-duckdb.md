---
id: ice-16-multi-engine-interop-spark-trino-snowflake-duckdb
moduleId: mod-8
order: 1
title: "Using Spark, Trino, Snowflake & DuckDB on One Iceberg Table"
estimatedMinutes: 15
tags: [Multi-Engine, Spark, Trino, Snowflake, DuckDB, REST Catalog]
linkedChallengeIds: []
---

## Eliminating the Copy Tax with Multi-Engine Iceberg Interoperability

Apache Iceberg eliminates the lakehouse **"copy tax"** by decoupling open Parquet storage on S3 or GCS from compute. **Spark**, **Flink**, **Trino**, **Snowflake**, and **DuckDB** can ingest, govern, and query the exact same snapshot simultaneously with **zero ETL duplication**.

> **Key Idea:** Keep one canonical copy of Parquet files in object storage and route every engine through a single Iceberg REST Catalog for atomic snapshots, shared schemas, and vended STS credentials.

### Why the Legacy Copy Tax Broke Governance

- **Pipeline Proliferation:** For over a decade, Spark wrote ETL outputs to S3 Parquet, Airflow copied them into Snowflake or Redshift for BI, separate pipelines exported subsets for DuckDB or pandas, and Trino queried a standalone Hive Metastore copy.
- **Compounded Operational Failure:** Every extra copy multiplied storage bills, introduced stale-data sync bugs, and fractured access governance across teams.

```diagram title="One Iceberg Table Across Four Compute Engines"
[Spark / Flink] (ETL, Streaming, WAP)  ─┐
[Trino]         (Federated BI SQL)     ─┼─▶ [REST Catalog] ─▶ S3 Parquet
[Snowflake]     (Governance & Joins)   ─┤    (Atomic CAS)     + Metadata
[DuckDB]        (In-Process SQL)       ─┘
```

## The Three Shared Interoperability Layers

Multi-engine interoperability works cleanly only when three foundational layers align across every reader and writer.

### 1. One Authoritative Iceberg REST Catalog

- **Unified Control Plane:** Servers like **Apache Polaris** (Snowflake Open Catalog), **Lakekeeper**, **Apache Gravitino**, or **Tabular** (or **AWS Glue** on AWS-only stacks) expose a single `/v1/...` HTTP endpoint.
- **Credential Vending & Atomic CAS:** Every engine calls the catalog to resolve `current-metadata-location`, receives **vended short-lived S3/GCS STS credentials** scoped to that table's prefix, and submits atomic CAS commits through the same server.

### 2. Standard Iceberg v2 Specification

- **Consistent Table Mechanics:** All engines interpret identical `field_id` schema mappings, hidden partition specs (`spec_id`), Avro manifests, and positional delete files (`(file_path, pos)`).
- **Immediate Evolution Propagation:** When Spark renames a column or evolves `months(ts) -> days(ts)`, Trino, Snowflake, and DuckDB reflect the change immediately on their next query.

### 3. Workload-Based Engine Specialization

- **Spark / Flink:** Petabyte-scale ETL, streaming CDC ingestion, WAP branching, and `rewrite_data_files` compaction.
- **Trino:** High-concurrency federated SQL joining Iceberg with relational or streaming sources.
- **Snowflake:** Managed warehouse RBAC, BI serving, and warehouse-to-lakehouse joins.
- **DuckDB:** Fast local development, CI checks, and single-node medium-data analytics.

## Engine-Specific Roles & Subtle Interop Gotchas

Each engine brings distinct catalog integrations and metadata nuances that platform engineers must align up front.

| Engine | Primary Strength | Catalog Connection | Key Interop Nuances to Watch |
|---|---|---|---|
| **Apache Spark / Flink** | Petabyte ETL, streaming, WAP branching, `system.*` maintenance | REST, Glue, Nessie, Unity, HMS | Fullest Iceberg DDL & maintenance suite; watch `s3a://` vs `s3://` URI schemes. |
| **Trino** | Low-latency federated BI & ad-hoc SQL | REST, Glue, Nessie, HMS | Uses `"tbl$snapshots"` & `FOR VERSION AS OF`; `ALTER TABLE ... EXECUTE optimize` for compaction. |
| **Snowflake** | Managed RBAC, warehouse joins, zero-ops SQL | Open Catalog (Polaris), Glue, Catalog Integration | Supports **Snowflake-managed** (Polaris-synced) and **Externally-managed** Iceberg Tables; avoid uncompacted equality deletes! |
| **DuckDB** | Sub-second local & serverless analytics (`iceberg` extension) | REST (`ATTACH ... TYPE iceberg`) or direct `metadata.json` | Great read-only analytical engine (`writes_iceberg` evolving); verify positional-delete & REST token refresh support. |

## Centralizing Maintenance & Avoiding Cross-Engine Contention

When four engines share one table, **never let multiple engines run background maintenance on their own schedules**.

> **Watch Out:** If Snowflake auto-refreshes or compacts while Spark simultaneously runs `rewrite_data_files` and `expire_snapshots`, jobs burn double compute and collide with OCC `CommitFailedException` errors.

### Single-Orchestrator Maintenance Ownership

- **One Maintenance Owner:** Designate **one central orchestrator**—either Spark jobs scheduled via Airflow or Dagster, or a catalog-managed maintenance service such as Polaris or Lakekeeper.
- **Consolidated Procedures:** Let that single owner execute `rewrite_data_files`, `rewrite_manifests`, `expire_snapshots`, and `remove_orphan_files` predictably.

## Worked Examples

Using `multi_engine_and_formats` (`engine_interop_matrix`), let's compare engine capabilities and identify operational incompatibilities to watch out for.

Sample input table `engine_interop_matrix`:

| engine_name | primary_role | catalog_support | reads_v2_pos_deletes | writes_iceberg | native_branching |
|---|---|---|---|---|---|
| `Apache Spark` | `Batch & Streaming ETL / Maintenance` | `REST, Glue, Nessie, Unity, HMS` | true | true | true |
| `Trino` | `Interactive Federated BI SQL` | `REST, Glue, Nessie, HMS` | true | true | false |
| `Snowflake` | `Managed Cloud Warehouse & Governance` | `Open Catalog (Polaris), Glue, External` | true | true | false |
| `DuckDB` | `In-Process Local & Analytical SQL` | `REST, File Metadata` | true | false | false |

**Example 1: Basic — comparing engine roles and Iceberg v2 capabilities**

*(Uses preloaded table `engine_interop_matrix` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="multi_engine_and_formats"
SELECT
  engine_name,
  primary_role,
  catalog_support,
  reads_v2_pos_deletes,
  writes_iceberg,
  native_branching
FROM engine_interop_matrix
ORDER BY engine_name;
```

*Expected output:* Four engine profiles sorted alphabetically (`Apache Spark`, `DuckDB`, `Snowflake`, `Trino`).

*Step-by-step trace:*
1. `FROM engine_interop_matrix` inspects the four engines sharing an Iceberg table.
2. Notice `reads_v2_pos_deletes = true` across **all four engines**—standardizing MoR tables on Positional Deletes (or frequent compaction) guarantees safe multi-engine reads.
3. Only `Apache Spark` shows `native_branching = true` for SQL `CREATE BRANCH` / WAP workflows today (`Trino` and `Snowflake` read `main` or snapshot IDs cleanly while Spark/Flink stage WAP branches).

*Why this output happened:* All four engines (`Spark`, `Trino`, `Snowflake`, `DuckDB`) support reading Iceberg v2 positional deletes and connecting via REST catalogs, while `Spark` currently offers the fullest maintenance (`system.rewrite_data_files`) and native SQL branching support.

**Example 2: Practical pipeline case — filtering engines ready for bi-directional Iceberg writes**

*(Uses preloaded table `engine_interop_matrix` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="multi_engine_and_formats"
SELECT
  engine_name,
  primary_role,
  native_branching
FROM engine_interop_matrix
WHERE writes_iceberg = true
  AND reads_v2_pos_deletes = true
ORDER BY engine_name;
```

*Expected output:* Three engines capable of both reading v2 positional deletes and committing Iceberg snapshots: `Apache Spark`, `Snowflake`, and `Trino`.

*Step-by-step trace:*
1. `WHERE writes_iceberg = true` filters out `DuckDB` (commonly deployed as a zero-infrastructure analytical reader against REST catalogs or `metadata.json` snapshots).
2. `AND reads_v2_pos_deletes = true` confirms every remaining writer also cleanly reconciles v2 positional deletes written by peer engines.
3. `ORDER BY engine_name` outputs `Apache Spark`, `Snowflake`, and `Trino`—all three can safely share write access when coordinated through one atomic REST catalog.

*Why this output happened:* `Apache Spark`, `Trino`, and `Snowflake` all support Iceberg writes (through catalog-managed tables or Iceberg REST integrations), while `DuckDB` shines as a fast zero-infrastructure analytical reader against REST catalogs or `metadata.json` paths.

**Example 3: Edge case — connecting multiple engines to the same REST catalog**

```sql reference="Iceberg SQL"
-- 1. DuckDB: query an Iceberg table via REST catalog or direct metadata path
ATTACH 'prod_catalog' AS lake (TYPE iceberg, ENDPOINT 'https://catalog.acme.io');
SELECT region, COUNT(*) FROM lake.prod.events GROUP BY region;

-- 2. Snowflake: query an externally managed Iceberg table via Catalog Integration
CREATE ICEBERG TABLE prod_events
  EXTERNAL_VOLUME = 's3_lake_vol'
  CATALOG = 'polaris_rest_int'
  CATALOG_TABLE_NAME = 'events';
SELECT region, COUNT(*) FROM prod_events GROUP BY region;
```

*Why this matters:* Both DuckDB and Snowflake read the exact same S3 Parquet files—if Spark runs `rewrite_data_files` or `ADD COLUMN`, both downstream engines see the updated snapshot and schema immediately without copying a single byte!

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Letting Flink write uncompacted **equality deletes** into a shared Iceberg table queried directly by Snowflake or Trino, causing query failures or `10x–50x` latency spikes across BI dashboards.
- ✅ **Right:** Standardize on **v2 Positional Deletes** (or schedule frequent `rewrite_data_files` compaction every 15–30 minutes after Flink CDC streams) whenever heterogeneous engines read the table.
- ❌ **Wrong:** Using two independent catalogs on the same S3 path—or writing files from Spark using `s3a://` while Snowflake/DuckDB expect `s3://` URIs inside `metadata.json` and manifests, causing `UnsupportedFileSystem` or `FileNotFoundException` across engines!
- ✅ **Right:** Connect all engines to **one shared REST Catalog** (with vended credentials), and standardize Spark's Hadoop S3A configuration or `s3://` location URIs (`s3://bucket/...`) consistently across every writer so every engine resolves the exact same paths.
- ❌ **Wrong:** Enabling aggressive catalog metadata caching (`TTL = 1 hour`) on Trino or Snowflake External Iceberg tables without catalog refresh webhooks, causing BI dashboards to read stale data (or hit `FileNotFoundException` after Spark expires snapshots).
- ✅ **Right:** Keep catalog metadata refresh intervals short (or event-driven via REST catalog / Glue notifications) and ensure `expire_snapshots` retention (`5–7 days`) far exceeds the longest query + cache TTL.

## When to Use & Comparisons

| Workload | Best Engine on Iceberg | Why |
|---|---|---|
| Petabyte ETL, streaming CDC, WAP branching, `system.*` maintenance | **Apache Spark / Flink** | Complete Iceberg DDL, procedure, and distributed write ecosystem |
| High-concurrency federated SQL & cross-source BI dashboards | **Trino** | Fast MPP execution joining Iceberg with Postgres/Kafka/MySQL |
| Enterprise warehouse governance, RBAC, BI + SQL | **Snowflake** (Iceberg Tables / Open Catalog) | Managed governance, Snowpark, and seamless join with native Snowflake tables |
| Fast local dev, unit tests, CI checks, medium-data analytics | **DuckDB** | Zero-cluster in-process speed directly over REST catalogs & S3 |

**Rule of thumb:** Standardize storage on **Iceberg v2 + REST Catalog**, pick **one engine** (`Spark`) to own ETL and scheduled compaction/expiration, and let downstream teams query the single source of truth freely from Trino, Snowflake, or DuckDB.

## Key Takeaways

- Apache Iceberg lets Spark, Flink, Trino, Snowflake, and DuckDB share **one single copy of Parquet data** on S3/GCS with zero ETL duplication.
- A shared **Iceberg REST Catalog** gives every engine consistent atomic CAS commits, schema/partition metadata, and table-scoped credential vending.
- Stick to **v2 Positional Deletes** (or aggressive compaction) and uniform `s3://` path URIs across writers so all downstream readers remain compatible.
- Centralize table maintenance (`rewrite_data_files`, `expire_snapshots`, `rewrite_manifests`) under one orchestrator so engines never fight over compaction.
- Match each engine to its sweet spot: Spark/Flink for ETL & maintenance, Trino for federated BI, Snowflake for governed warehouse analytics, and DuckDB for fast in-process queries.
