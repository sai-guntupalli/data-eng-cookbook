---
id: ice-02-iceberg-catalogs-atomic-swaps
moduleId: mod-1
order: 2
title: "Catalogs (REST, AWS Glue, Nessie, Unity) & Atomic Pointer Swaps"
estimatedMinutes: 15
tags: [Catalog, REST Catalog, AWS Glue, Nessie, Unity Catalog, CAS]
linkedChallengeIds: []
---

## The Iceberg Catalog as an Atomic Metadata Pointer

Apache Iceberg stores table state inside immutable metadata files on S3 or GCS, so every reader and writer still needs one authoritative answer: **which `metadata.json` is the current tip of the table?** The **Iceberg Catalog** holds that single mutable pointer.

> **Key Idea:** The catalog acts as a linearizable signpost mapping a table identifier (`prod.events`) to one exact metadata path (`00042-a1b2.metadata.json`) via **atomic Compare-And-Swap (CAS)**—ensuring at most one concurrent writer wins each version transition.

```diagram title="Atomic Compare-And-Swap Commit Flow"
Writer prepares 00042.metadata.json + Parquet/Avro in S3 (invisible)
         │
         ▼
Catalog CAS: "Swap v41 ──▶ v42 IF current == v41"
         │
         ├── Yes ──▶ Pointer updated to v42 (Commit succeeds!)
         └── No  ──▶ Concurrent commit won (OCC check & retry as v43)
```

### Why Linearizable CAS Prevents Silent Data Loss

- **Without atomic CAS:** Two Spark or Flink jobs committing at the same millisecond could both read version `41`, write competing `42` files, and overwrite each other's pointer—silently dropping committed rows.
- **With atomic CAS:** Out of `N` racing committers, **at most one succeeds per transition** while losers detect the pointer advance, verify conflict safety, and retry on the new version.

## The Four-Step Optimistic Commit & Atomic CAS Sequence

Every Iceberg commit—whether `INSERT`, `MERGE`, `ALTER TABLE`, or `rewrite_data_files` compaction—follows the same strict prepare-then-swap protocol before readers ever see new data.

> **Watch Out:** Never expose staged Parquet or `metadata.json` files prematurely; readers rely on the catalog pointer staying on `v41` until every supporting file is durable in object storage.

### Prepare, Write Invisibly, Swap, or Retry

1. **Read the current pointer:** The writer calls the catalog to fetch `current-metadata-location` (`00041-99ef.metadata.json`) and loads the table's active snapshot ID and schema.
2. **Write all new files invisibly:** The writer writes new Parquet data files, Avro manifest files, a new Manifest List (`snap-1003.avro`), and `00042-a1b2.metadata.json` (preserving prior history). Because the catalog still points to `00041`, **no reader sees partial state** even if the job crashes mid-write.
3. **Request an atomic Compare-And-Swap (CAS):** The writer asks the catalog to update `prod.events` to `00042-a1b2.metadata.json` **only if** the current pointer still equals `00041-99ef.metadata.json`.
4. **Commit or retry:** If the check holds, the catalog swaps the pointer atomically. If another job already bumped the table to `00042`, the catalog rejects the CAS; the losing writer checks conflicts, rebases metadata into `00043`, and retries.

## How Major Iceberg Catalogs Implement CAS

Different catalog backends implement atomic pointer swaps using different transactional primitives and security models.

### Production Catalog Backends (REST, Glue, Nessie, Unity)

- **Iceberg REST Catalog (Polaris, Lakekeeper, Gravitino, Tabular):** Exposes `/v1/{prefix}/namespaces/{ns}/tables/{table}`, accepting `CommitTableRequest` payloads with `requirements` (`assert-ref-snapshot-id`, `assert-table-uuid`) and `updates`. A backing database (Postgres, FoundationDB, DynamoDB) executes the CAS transaction without direct client pointer mutation.
- **REST credential vending (`X-Iceberg-Access-Delegation`):** REST servers return short-lived, table-scoped S3 STS tokens so compute engines never hold broad bucket credentials.
- **AWS Glue Data Catalog:** Stores `metadata_location` inside Glue Table `Parameters` and enforces atomic CAS via `UpdateTable` optimistic locking (`VersionId` / `SkipArchive` with `ConditionalCheckFailedException` semantics).
- **Project Nessie:** Models the catalog like Git, advancing branch hashes atomically to enable **multi-table atomic commits** and cross-table branching (`dev` vs. `main`).
- **Unity Catalog:** Provides Databricks-governed namespaces alongside an Iceberg REST endpoint so external readers (Trino, DuckDB, open-source Spark) read UC-managed tables.

### Why `HadoopCatalog` Is Unsafe on Object Storage

- **Predictable filenames without linearizable locks:** `HadoopCatalog` writes sequential `v4.metadata.json` files and overwrites `version-hint.text` directly on storage. Because S3 lacked lock-free `putIfAbsent` historically and `version-hint.text` updates are non-linearizable across Spark drivers, two jobs can overwrite `v4` and silently lose data.

## Catalog Parameters & Backend Comparison

| Catalog Type | Atomic Swap Mechanism | Multi-Engine Support | Credential Vending | Production Verdict |
|---|---|---|---|---|
| **Iceberg REST Catalog** | Server-side DB transaction (`requirements` assertions) | **Best** (Spark, Trino, Flink, Snowflake, DuckDB) | Yes (STS / SAS / signed URLs) | **Recommended** open standard |
| **AWS Glue Catalog** | Glue `UpdateTable` conditional `VersionId` lock | Good on AWS (Athena, EMR, Glue, Trino, Spark) | Via Lake Formation | **Recommended** for AWS-native stacks |
| **Project Nessie** | Git-style commit hash CAS across 1 or many tables | Good (Spark, Trino, Flink, Dremio) | Supported in Nessie + S3 | Strong for multi-table Git branching |
| **Unity Catalog** | Databricks transactional metadata + REST endpoint | Growing (Databricks, Spark, REST clients) | Yes (Unity credential vending) | Strong if standardized on Databricks |
| **HadoopCatalog (S3)** | Overwrites `version-hint.text` without true CAS | Poor | No | **Avoid in production** (data-loss race!) |

## Worked Examples

Using `hive_vs_iceberg_ops` (`iceberg_catalog_pointers`), let's inspect how different catalog backends track table metadata pointers and atomic guarantees.

Sample input table `iceberg_catalog_pointers`:

| catalog_type | table_name | version_num | current_metadata_location | previous_metadata_location | cas_atomic | multi_engine_rest |
|---|---|---|---|---|---|---|
| `REST (Polaris/Tabular)` | `prod.events` | 42 | `.../00042-a1b2.metadata.json` | `.../00041-99ef.metadata.json` | true | true |
| `AWS Glue` | `prod.orders` | 18 | `.../00018-c3d4.metadata.json` | `.../00017-88aa.metadata.json` | true | false |
| `Project Nessie` | `prod.customers` | 9 | `.../00009-e5f6.metadata.json` | `.../00008-77bb.metadata.json` | true | true |
| `HadoopCatalog (S3)` | `dev.scratch` | 4 | `.../v4.metadata.json` | `.../v3.metadata.json` | false | false |

**Example 1: Basic — inspecting catalog pointers and atomic CAS support**

*(Uses preloaded table `iceberg_catalog_pointers` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="hive_vs_iceberg_ops"
SELECT
  catalog_type,
  table_name,
  version_num,
  current_metadata_location,
  cas_atomic
FROM iceberg_catalog_pointers
ORDER BY version_num DESC;
```

*Expected output:* Four rows ordered from `version_num = 42` (`REST`, `cas_atomic = true`) down to `version_num = 4` (`HadoopCatalog (S3)`, `cas_atomic = false`).

*Step-by-step trace:*
1. `FROM iceberg_catalog_pointers` reads the 4 catalog pointer entries.
2. `ORDER BY version_num DESC` places `prod.events` (`42`), `prod.orders` (`18`), `prod.customers` (`9`), and `dev.scratch` (`4`) in descending version order.
3. Notice the naming difference in `current_metadata_location`: REST, Glue, and Nessie generate UUID-suffixed immutable filenames (`00042-a1b2.metadata.json`) so two competing writers never collide on the same S3 key, whereas `HadoopCatalog` writes predictable `v4.metadata.json` filenames (`cas_atomic = false`).

*Why this output happened:* Each catalog maps a logical `table_name` (`prod.events`) to an immutable `metadata.json` path. Notice `HadoopCatalog (S3)` has `cas_atomic = false` because S3 has no atomic `renameIfAbsent` primitive for `version-hint.text`.

**Example 2: Practical pipeline case — filtering production-ready multi-engine catalogs**

*(Uses preloaded table `iceberg_catalog_pointers` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="hive_vs_iceberg_ops"
SELECT
  catalog_type,
  table_name,
  previous_metadata_location,
  current_metadata_location
FROM iceberg_catalog_pointers
WHERE cas_atomic = true
  AND multi_engine_rest = true
ORDER BY table_name;
```

*Expected output:* Two rows (`prod.customers` on `Project Nessie` and `prod.events` on `REST (Polaris/Tabular)`), excluding `HadoopCatalog` and non-REST `AWS Glue`.

*Step-by-step trace:*
1. `WHERE cas_atomic = true` immediately eliminates `HadoopCatalog (S3)` (`cas_atomic = false`).
2. `AND multi_engine_rest = true` eliminates `AWS Glue` (`multi_engine_rest = false`, since Glue historically uses proprietary AWS SDKs rather than the open Iceberg REST protocol unless wrapped by an Iceberg REST endpoint).
3. `ORDER BY table_name` outputs `prod.customers` before `prod.events`, showing both `previous_metadata_location` and `current_metadata_location` for each safe multi-engine pointer transition.

*Why this output happened:* Filtering on `cas_atomic = true AND multi_engine_rest = true` isolates catalogs (`REST` and `Nessie`) that both guarantee safe concurrent commits and expose open REST endpoints so Spark, Trino, Snowflake, and DuckDB share one source of truth.

**Example 3: Edge case — configuring an Iceberg REST Catalog in Spark SQL**

```sql reference="Iceberg SQL"
-- Spark configuration pointing catalog "lake" at an Iceberg REST server
SET spark.sql.catalog.lake = org.apache.iceberg.spark.SparkCatalog;
SET spark.sql.catalog.lake.type = rest;
SET spark.sql.catalog.lake.uri = https://catalog.internal.acme.io;
SET spark.sql.catalog.lake.warehouse = s3://acme-lakehouse-prod/;

SELECT * FROM lake.prod.events LIMIT 10;
```

*Why this matters:* Because the REST catalog vends short-lived credentials and handles the CAS swap centrally, compute engines do not need direct database access to a shared Hive Metastore or broad read/write IAM policies on the whole S3 bucket.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Deploying `HadoopCatalog` (`type = hadoop`) on S3, GCS, or ABFS for multi-job production pipelines. Under concurrent writes, two jobs can both write `v5.metadata.json` and race on `version-hint.text`, silently losing one writer's committed Parquet files.
- ✅ **Right:** Use an **Iceberg REST Catalog** (Apache Polaris, Lakekeeper, Gravitino, or Tabular), **AWS Glue**, or **Project Nessie** so every commit uses a linearizable atomic pointer swap with UUID-unique metadata paths.
- ❌ **Wrong:** Pointing two different catalogs (for example, AWS Glue for Spark and a separate standalone Hive Metastore or static metadata file path for Snowflake) at the same S3 data directory (`s3://wh/orders/`). When Spark commits `v19`, the second catalog still points to `v18`, and if `expire_snapshots` runs from Spark, Snowflake crashes with `FileNotFoundException`!
- ✅ **Right:** Enforce **one single authoritative catalog** per table across all compute engines—ideally an Iceberg REST Catalog that every engine connects to directly.
- ❌ **Wrong:** Configuring `spark.sql.catalog.lake.type = hive` without ensuring Iceberg's Hive locking (`lock-impl`) or HMS atomic check is active on high-concurrency tables.
- ✅ **Right:** Prefer REST or Glue over legacy HMS when possible, or verify HMS table-level optimistic locking is enabled and tested under concurrent commits.

## When to Use & Comparisons

| If Your Stack Is... | Best Catalog Choice | Why |
|---|---|---|
| **Multi-cloud / Snowflake + Trino + Spark + DuckDB** | **Iceberg REST Catalog** | Vendor-neutral HTTP API + credential vending supported by all major engines |
| **Pure AWS (EMR + Glue + Athena + Redshift)** | **AWS Glue Data Catalog** | Zero extra catalog infrastructure to host; native Lake Formation IAM |
| **Multi-table atomic CI/CD & Git-like branches** | **Project Nessie** | Commits, branches, and tags span multiple tables atomically in one transaction |
| **Databricks-standardized + external readers** | **Unity Catalog (REST)** | Centralized Databricks governance exposed via Iceberg REST endpoint |

**Rule of thumb:** Default to an **Iceberg REST Catalog** for any greenfield or multi-engine lakehouse; choose **AWS Glue** when you want zero-ops serverless catalog hosting inside an AWS-only perimeter; choose **Nessie** specifically when you need multi-table atomic transactions (updating `fact_orders` and `dim_customers` together on one branch before merging to `main`).

## Key Takeaways

- The Iceberg Catalog stores one critical piece of mutable state per table: the pointer to the latest committed `metadata.json` file.
- Writers stage Parquet data, Avro manifests, and the new `metadata.json` invisibly first, then swap the catalog pointer last via **atomic Compare-And-Swap (CAS)**.
- UUID-suffixed metadata filenames (`00042-a1b2.metadata.json`) prevent competing drivers from overwriting each other's metadata files on S3.
- The **Iceberg REST Catalog** is the industry-standard multi-engine control plane, adding table-scoped credential vending and server-side validation across Spark, Trino, Flink, Snowflake, and DuckDB.
- Never use `HadoopCatalog` on object storage in production, and never attach two independent writable catalogs to the same table.
