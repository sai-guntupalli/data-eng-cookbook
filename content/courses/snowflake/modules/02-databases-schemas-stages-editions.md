---
id: sf-02-databases-schemas-stages-editions
moduleId: sf-mod-1
order: 2
title: Databases, Schemas, Stages, File Formats & Editions
estimatedMinutes: 14
tags: [Hierarchy, Databases, Schemas, Stages, File Formats, Editions]
---

## Organizing Objects with Snowflake's Hierarchy, Stages, and Editions

Before you ingest a single file or build your first transformation model, you must organize where objects live, how Snowflake resolves names, and which governance features your account edition unlocks. Without a deliberate namespace structure, teams quickly pile raw landing tables, experimental views, and certified executive metrics into a single `PUBLIC` schema—making access control, lineage, and retention cost management nearly impossible.

### Four-Level Object Hierarchy, Stages, and File Formats

Snowflake solves organization through a strict **four-level object hierarchy**: **Account -> Database -> Schema -> Object** (tables, views, stages, file formats, streams, tasks). Alongside relational objects, **Stages** act as named pointers to cloud or internal file storage, while **File Formats** store reusable parsing rules so ingestion pipelines stay declarative and DRY.

### Feature Ceilings Across Snowflake Editions

Just as critical is choosing the right **Snowflake Edition** (Standard, Enterprise, Business Critical, or Virtual Private Snowflake). Your edition acts as the hard ceiling for Time Travel retention, Multi-Cluster Warehouse auto-scaling, dynamic column masking, and regulatory compliance controls like PrivateLink and HIPAA/PCI.

## The Account Object Hierarchy & Three-Part Namespace

Objects in Snowflake fall into two scopes: **account-level objects** (Warehouses, Users, Roles, Resource Monitors, Storage Integrations, Databases) and **schema-level objects** (Tables, Views, Stages, File Formats, Streams, Tasks, Pipes, Stored Procedures). Every schema-level object has a unique **three-part fully qualified name**: `DATABASE_NAME.SCHEMA_NAME.OBJECT_NAME`.

```diagram title="Snowflake Account Object Hierarchy"
[Account: acme_prod]
   ├── Account-Level: Warehouses, Roles, Users, Storage Integrations
   └── [Database: ANALYTICS_DB]  (Cloning & Sharing Boundary)
          ├── [Schema: RAW]      (Transient or Permanent)
          │      ├── Stage: @S3_ORDERS_STAGE
          │      ├── File Format: JSON_GZ_FMT
          │      └── Table: RAW_ORDERS (VARIANT)
          └── [Schema: GOLD]
                 ├── Table: FACT_ORDERS
                 └── View: V_REVENUE_DAILY
```

When you execute SQL without typing all three parts, Snowflake resolves object names against your active session context (`USE DATABASE ...; USE SCHEMA ...;`). If your session context is set to `ANALYTICS_DB.GOLD` and you run `SELECT * FROM RAW_ORDERS`, Snowflake searches only `ANALYTICS_DB.GOLD.RAW_ORDERS` and throws `Object 'RAW_ORDERS' does not exist`—even though `ANALYTICS_DB.RAW.RAW_ORDERS` exists in the same database. In production pipelines (dbt, Airflow, Stored Procedures), always reference fully qualified three-part names (`ANALYTICS_DB.RAW.RAW_ORDERS`) or explicitly set database/schema context at the start of every script.

## Table Persistence Types: Permanent, Transient & Temporary

Not every table needs maximum disaster-recovery protection. Snowflake provides three table types (and `TRANSIENT` databases/schemas) whose retention rules directly drive your monthly storage bill:

| Table Type | Scope & Visibility | Max Time Travel (Standard / Enterprise+) | Mandatory Fail-Safe (7 Days) | Best Pipeline Use Case |
|---|---|---|---|---|
| **`PERMANENT`** (default) | Persists until explicitly dropped; visible to all authorized roles | 1 day / **0–90 days** | **Yes (7 days non-configurable)** | Gold fact/dim tables, Bronze raw archive if immutable |
| **`TRANSIENT`** | Persists until explicitly dropped; visible to all authorized roles | **0–1 day** (no 90-day option) | **No (0 days)** | High-churn Silver staging tables, daily truncated/rebuilt intermediate models |
| **`TEMPORARY`** | Lives **only for the current SQL session**; invisible to other sessions | **0–1 day** | **No (0 days)** | Scratch worktables inside Stored Procedures or interactive session scripts |

Why does **Fail-safe** matter so much? On a `PERMANENT` table, every time an `UPDATE`, `DELETE`, `MERGE`, or `CREATE OR REPLACE TABLE` replaces micro-partitions, the old partitions stay in Time Travel (default 1 day, up to 90 days) and then enter **7 days of non-configurable Fail-safe** before deletion. Rebuilding a 5 TB `PERMANENT` staging table nightly multiplies your billed storage by 8x or more! Declaring high-churn staging schemas as `CREATE TRANSIENT SCHEMA ANALYTICS_DB.STAGING` ensures every table inside defaults to `TRANSIENT`, eliminating the 7-day Fail-safe multiplier completely.

## Stages & File Formats

A **Stage** is a named object pointing to a location where raw or exported files reside before `COPY INTO` loads them into tables or unloads results out. Stages come in four flavors:

| Stage Type | Syntax | Storage Location | Ideal Use Case |
|---|---|---|---|
| **User Stage** | `@~` | Snowflake-managed per-user space | Quick ad-hoc local `PUT` testing by one developer; never shared |
| **Table Stage** | `@%table_name` | Snowflake-managed space bound to 1 table | Simple single-table `PUT` + `COPY INTO` scripts |
| **Named Internal Stage** | `@my_internal_stage` | Snowflake-managed space inside schema | Cross-table internal staging via SnowSQL, Python, or APIs |
| **Named External Stage** | `@my_s3_stage` | Your S3, GCS, or Azure Blob bucket | Production data lakes, Snowpipe auto-ingest, external exports |

For production **External Stages**, never embed raw cloud credentials (`AWS_KEY_ID` / `AWS_SECRET_KEY`) directly in `CREATE STAGE`. Instead, an `ACCOUNTADMIN` creates an account-level **`STORAGE INTEGRATION`** object that binds an IAM role (or Azure/GCS service principal) via trust policy, and engineers reference `STORAGE_INTEGRATION = S3_PROD_INT` on schema-level stages without ever seeing secrets.

A **File Format** encapsulates how Snowflake parses files on a stage—supporting `CSV`, `JSON`, `PARQUET`, `AVRO`, `ORC`, and `XML`. Key options you will tune regularly include:
- `COMPRESSION`: `AUTO` (detects gzip/bzip2/deflate), `GZIP`, `ZSTD`, `SNAPPY`, or `NONE`.
- `STRIP_OUTER_ARRAY = TRUE` (for JSON): splits a top-level `[ {...}, {...} ]` JSON array into individual table rows instead of hitting the 16 MB `VARIANT` single-row limit.
- `FIELD_OPTIONALLY_ENCLOSED_BY = '"'` and `NULL_IF = ('', 'NULL', 'N/A')` (for CSV): handles quoted commas and normalizes dirty sentinel strings to SQL `NULL` at parse time.
- `ERROR_ON_COLUMN_COUNT_MISMATCH = FALSE` (for CSV): lets files with trailing optional columns load without aborting.

## Snowflake Editions Breakdown

Choosing an edition balances cost per credit against governance, high availability, and scaling capabilities:

| Snowflake Edition | Max Time Travel | Multi-Cluster WH | Governance & Security | Performance & Compliance Extras |
|---|---|---|---|---|
| **Standard** | 1 day | No | Basic RBAC, network policies | Always-on encryption at rest & in transit, SOC 2 Type II |
| **Enterprise** | **90 days** | **Yes** (up to 10+ clusters) | **Dynamic Data Masking, Row Access Policies, Object Tagging, `ACCESS_HISTORY`** | Materialized Views, Search Optimization Service, Periodic Rekeying |
| **Business Critical** | 90 days | Yes | All Enterprise governance | **Tri-Secret Secure** (customer-managed KMS keys), AWS/Azure **PrivateLink**, Database Failover/Replication, HIPAA & PCI DSS |
| **Virtual Private Snowflake (VPS)** | 90 days | Yes | All Business Critical features | Physically isolated Cloud Services & metadata tier (dedicated single-tenant control plane) |

## Worked Examples

**Example 1: Basic — setting role context and creating a Database, Schema, File Format, and External Stage**

```sql reference="Snowflake DDL"
USE ROLE SYSADMIN;
CREATE DATABASE IF NOT EXISTS ANALYTICS_DB;
CREATE SCHEMA IF NOT EXISTS ANALYTICS_DB.RAW;
CREATE TRANSIENT SCHEMA IF NOT EXISTS ANALYTICS_DB.STAGING;

CREATE OR REPLACE FILE FORMAT ANALYTICS_DB.RAW.JSON_GZ_FMT
  TYPE = 'JSON'
  COMPRESSION = 'GZIP'
  STRIP_OUTER_ARRAY = TRUE
  IGNORE_UTF8_ERRORS = FALSE;

CREATE OR REPLACE STAGE ANALYTICS_DB.RAW.S3_ORDERS_STAGE
  STORAGE_INTEGRATION = S3_PROD_INT
  URL = 's3://acme-datalake-prod/orders/'
  FILE_FORMAT = ANALYTICS_DB.RAW.JSON_GZ_FMT;
```

**Step-by-step trace:**
1. `USE ROLE SYSADMIN` creates databases and schemas under the standard object-owner role rather than `ACCOUNTADMIN` (leaving `ACCOUNTADMIN` reserved for account-level billing and `STORAGE INTEGRATION` setup).
2. `ANALYTICS_DB.RAW` is created as a standard permanent schema for raw landing tables, while `ANALYTICS_DB.STAGING` is declared `TRANSIENT` so temporary intermediate dbt/ETL tables inside never incur 7-day Fail-safe storage.
3. `JSON_GZ_FMT` defines gzipped JSON parsing and sets `STRIP_OUTER_ARRAY = TRUE` so an S3 file containing `[{order1}, {order2}]` loads as two distinct rows rather than one giant array row.
4. `S3_ORDERS_STAGE` binds both `STORAGE_INTEGRATION = S3_PROD_INT` (zero hardcoded AWS keys) and a default `FILE_FORMAT`, keeping downstream ingestion commands concise.

**Example 2: Practical — inspecting active vs. retention storage across Permanent and Transient schemas**

*(Uses preloaded table `table_storage_metrics` — click **View Setup** to inspect the full input data.)*

| table_schema | table_name | table_type | active_bytes | time_travel_bytes | failsafe_bytes |
|---|---|---|---|---|---|
| BRONZE | STG_EVENTS | PERMANENT | 200000000000 | 2400000000000 | 15400000000000 |
| SILVER | FACT_ORDERS | PERMANENT | 500000000000 | 120000000000 | 350000000000 |
| STAGING | TMP_STAGE_LOAD | TRANSIENT | 180000000000 | 90000000000 | 0 |
| DEV_CLONE | FACT_ORDERS_DEV | PERMANENT | 12000000000 | 0 | 0 |

```sql runnable="snowflake" dataset="storage_metrics"
SELECT
  table_schema,
  table_name,
  table_type,
  ROUND(active_bytes / 1e9, 1) AS active_gb,
  ROUND((time_travel_bytes + failsafe_bytes) / 1e9, 1) AS retention_gb
FROM table_storage_metrics
ORDER BY retention_gb DESC, table_name;
```

**Expected output:**

| table_schema | table_name | table_type | active_gb | retention_gb |
|---|---|---|---|---|
| BRONZE | STG_EVENTS | PERMANENT | 200.0 | 17800.0 |
| SILVER | FACT_ORDERS | PERMANENT | 500.0 | 470.0 |
| STAGING | TMP_STAGE_LOAD | TRANSIENT | 180.0 | 90.0 |
| DEV_CLONE | FACT_ORDERS_DEV | PERMANENT | 12.0 | 0.0 |

**Step-by-step trace:**
1. Each row converts raw bytes to gigabytes by dividing by `1e9` (`1,000,000,000`).
2. `BRONZE.STG_EVENTS` (`PERMANENT`) holds only `200.0` GB of active data, yet `(2,400,000,000,000 + 15,400,000,000,000) / 1e9 = 17,800.0` GB (`17.8` TB) in Time Travel + Fail-safe—an **89x storage multiplier** caused by running frequent `TRUNCATE` or `CREATE OR REPLACE` cycles on a `PERMANENT` staging table.
3. By contrast, `STAGING.TMP_STAGE_LOAD` (`TRANSIENT`) has `failsafe_bytes = 0` and only `90.0` GB in 1-day Time Travel, proving why transient schemas cut staging storage bills dramatically.
4. `DEV_CLONE.FACT_ORDERS_DEV` shows only `12.0` GB active and `0.0` retention—reflecting only the micro-partitions modified after a Zero-Copy Clone.

**Example 3: Edge case — identifier casing and three-part name resolution**

Unquoted identifiers in Snowflake (like `create table Raw_Orders`) are **folded to uppercase** internally (`RAW_ORDERS`), whereas double-quoted identifiers (`"Raw_Orders"`) preserve mixed case forever and require double quotes on every future `SELECT`. Meanwhile, if your session runs `USE SCHEMA ANALYTICS_DB.GOLD;`, querying `SELECT * FROM RAW_ORDERS;` fails unless you qualify it as `ANALYTICS_DB.RAW.RAW_ORDERS`.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Creating all tables inside the default `PUBLIC` schema of one monolithic database and embedding static IAM keys (`CREDENTIALS = (AWS_KEY_ID = '...')`) directly inside `CREATE STAGE` scripts committed to Git.
- ✅ **Right:** Structure schemas by lifecycle layer (`RAW`, `STAGING`, `SILVER`, `GOLD`), use `STORAGE_INTEGRATION` on External Stages for keyless IAM role federation, and enforce three-part names in production SQL.
- ❌ **Wrong:** Leaving high-churn staging or truncated reload tables as `PERMANENT` with a 30-day Time Travel window—every daily reload retains 30 days of Time Travel plus 7 days of mandatory Fail-safe.
- ✅ **Right:** Put high-churn staging and intermediate tables inside a `TRANSIENT` schema (or set `DATA_RETENTION_TIME_IN_DAYS = 0` where no rollback is needed) so `failsafe_bytes` stays `0`.
- ❌ **Wrong:** Double-quoting table or column names during DDL (`CREATE TABLE "fact_Orders" ("OrderId" INT)`) because a script generator added quotes—forcing every downstream analyst to quote `"OrderId"` forever.
- ✅ **Right:** Use unquoted uppercase-friendly `SNAKE_CASE` identifiers (`FACT_ORDERS`, `ORDER_ID`) so queries remain case-insensitive everywhere.

## When to Use & Comparisons

| Decision Area | Option A | Option B | Rule of Thumb |
|---|---|---|---|
| **Stage Choice** | Internal Stage (`@my_int` / `@%tbl`) | External Stage (`@my_s3_stage`) | Use **External Stages** whenever raw files already land in S3/GCS/Azure or feed Snowpipe; use **Internal Stages** only for local client `PUT` uploads or temporary SnowSQL scripts |
| **Schema Type** | `PERMANENT` Schema | `TRANSIENT` Schema | Use **`PERMANENT`** for Gold marts and raw immutable Bronze archives; use **`TRANSIENT`** for Silver staging/scratch tables rebuilt daily |
| **Edition Choice** | **Standard** | **Enterprise** / **Business Critical** | Pick **Enterprise** as soon as you need >1-day Time Travel, Multi-Cluster BI scaling, or Masking/Row Access policies; pick **Business Critical** for HIPAA/PCI, PrivateLink, or customer-managed KMS keys |

## Key Takeaways

- Snowflake organizes every object under a four-level hierarchy (`Account -> Database -> Schema -> Object`), referenced via `DATABASE.SCHEMA.OBJECT`.
- Unquoted identifiers fold automatically to **UPPERCASE**; avoid double-quoted mixed-case identifiers in DDL.
- `PERMANENT` tables always carry **7 days of mandatory Fail-safe** after Time Travel expires; use `TRANSIENT` schemas/tables for high-churn staging data to keep Fail-safe at zero.
- Production **External Stages** should always bind an account-level `STORAGE_INTEGRATION` and a reusable `FILE_FORMAT` rather than inline cloud keys or ad-hoc format flags.
- **Enterprise Edition** is the standard production baseline, unlocking 90-day Time Travel, Multi-Cluster Warehouses, Materialized Views, and column/row security policies.
