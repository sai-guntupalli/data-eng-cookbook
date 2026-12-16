---
id: sf-25-snowpark-iceberg-cortex
moduleId: sf-mod-10
order: 2
title: Snowpark Python, Iceberg Tables on Snowflake & Cortex Overview
estimatedMinutes: 16
tags: [Snowpark, Apache Iceberg, Cortex, Open Lakehouse, Python]
---

## Extending Snowflake with Snowpark Python, Iceberg Tables, and Cortex

Modern data engineering platforms rarely run exclusively on ANSI SQL inside a closed proprietary storage format. Data scientists and ML engineers want Python DataFrames and scikit-learn/XGBoost pipelines without exporting 500 GB CSVs to laptops; platform architects want open **Apache Iceberg** Parquet tables in their own S3 or GCS buckets so Spark, Trino, DuckDB, and Ray can read the exact same files with zero Snowflake compute or vendor lock-in; and product teams want LLM classification, sentiment, and RAG search directly over governed warehouse tables without shipping sensitive PII out to third-party APIs.

### Unifying Snowpark Python, Iceberg Tables, and Cortex

Snowflake unifies all three workloads under a single RBAC, masking, and auditing plane: **Snowpark Python** (push-down DataFrames and Python UDFs/Stored Procedures executed inside Snowflake's warehouse sandbox), **Snowflake Iceberg Tables** (open Parquet + Iceberg v2 metadata on your External Volume), and **Snowflake Cortex** (managed serverless AI/LLM SQL and Python functions).

### Execution Boundaries and Architecture Tradeoffs

Knowing how each engine actually executes—where Snowpark transpiles to SQL vs. runs Python sandboxes, when to use Snowflake-managed vs. externally managed Iceberg catalogs, and where Cortex and Iceberg trade off native FDN features—lets you design an open, AI-ready lakehouse cleanly.

```diagram title="Snowpark, Iceberg Tables & Cortex Inside Snowflake"
[Snowpark Python] ─(transpiles to SQL!)─▶ [Virtual Warehouse + Anaconda]
                                                  │
  ┌─────────────────────┬─────────────────────────┴───────────────────┐
  ▼                     ▼                                             ▼
[Native FDN]     [Iceberg (Ext Vol)]                  [Snowflake Cortex]
(Search Opt)     (Open Parquet + Iceberg              (Serverless LLM
                  read by Spark / Trino!)              & RAG Functions)
```

## Snowpark Python: Lazy SQL Transpilation vs. Python UDF Sandboxes

Unlike PySpark—which runs Python workers on a Spark cluster—the **Snowpark Python DataFrame API** (`session.table(...).filter(...).group_by(...)`) is a **lazy SQL generator**. Nothing executes until you call an action like `.collect()`, `.show()`, `.count()`, or `.write.save_as_table()`, at which point Snowpark transpiles your Python method chain into pure distributed **Snowflake SQL** executed by your Virtual Warehouse!

When you need custom Python libraries (`scipy`, `scikit-learn`, regex parsers) that SQL cannot express:
- **Python UDFs & Stored Procedures:** Run inside an isolated, no-network **Anaconda Python sandbox** directly on your Virtual Warehouse nodes (with **Snowpark-optimized Warehouses** available offering 16x RAM/CPU ratio for heavy ML training).
- **Vectorized Pandas UDFs (`@udf` with `PandasDataFrame`/`PandasSeries` input):** Batch thousands of rows per Arrow-backed Pandas DataFrame call—typically **10x–50x faster** than row-by-row scalar Python UDFs due to reduced serialization overhead.
- **External Access Integrations:** Controlled, RBAC-governed outbound network egress rules if a Snowpark procedure legitimately needs to call an approved external REST endpoint.

## Apache Iceberg Tables: Snowflake-Managed vs. Externally Managed

**Snowflake Iceberg Tables** store actual columnar **Parquet data files** and open **Apache Iceberg v2 metadata** (`metadata.json`, manifest lists, snapshots) inside your own cloud object storage bucket via an **`EXTERNAL VOLUME`** (never inside Snowflake's proprietary internal FDN storage):

| Iceberg Catalog Mode | Who Writes & Commits Snapshots? | Snowflake DML (`INSERT`/`MERGE`)? | Best Architectural Fit |
|---|---|---|---|
| **Snowflake-Managed (`CATALOG = 'SNOWFLAKE'`)** | Snowflake acts as the Iceberg catalog | **Full read/write DML**, Time Travel, Masking, Sharing, Dynamic Tables | Snowflake is primary ETL writer; external engines (Spark, Trino, DuckDB) read open Parquet directly via Catalog SDK / Polaris |
| **Externally Managed (`CATALOG = 'GLUE'` / REST / Object Store)** | External engine (Spark, Flink, Databricks) owns writes | **Read-only** in Snowflake (`ALTER ICEBERG TABLE ... REFRESH` syncs metadata) | Spark/Flink owns lakehouse writes; Snowflake serves fast BI, RBAC, and Data Sharing |

**Tradeoffs vs. Native Snowflake FDN Tables:** Choosing Iceberg gives you open multi-engine interoperability and zero storage egress to external readers, but gives up a few native FDN-only features—most notably **Search Optimization Service**, **Hybrid Tables (Unistore OLTP)**, and Snowflake's proprietary internal compression/Fail-safe (for Iceberg, you configure bucket lifecycle/versioning policies directly in S3/GCS/Azure).

## Snowflake Cortex: Managed Serverless AI Inside Your Security Boundary

**Snowflake Cortex** exposes pre-hosted foundation models and vector/NL-to-SQL services directly inside SQL and Python without provisioning GPUs or sending data to external LLM endpoints:
- **Stateless LLM SQL Functions:** `SNOWFLAKE.CORTEX.COMPLETE(model, prompt)` (text generation & structured JSON extraction), `SENTIMENT(text)` (`-1.0` to `+1.0`), `SUMMARIZE(text)`, `TRANSLATE(text, src, tgt)`, and `EMBED_TEXT_768` / `EMBED_TEXT_1024` (vector embeddings stored in `VECTOR` columns).
- **Cortex Search & Cortex Analyst:** Managed hybrid vector+keyword RAG service (`CREATE CORTEX SEARCH SERVICE`) over unstructured docs/tickets, and semantic-model-backed natural-language-to-SQL (`Cortex Analyst`) honoring all existing RBAC and Masking Policies.
- **FinOps Rule for Cortex:** Cortex functions bill **per million tokens** (serverless AI credits). Always filter/deduplicate input rows (`WHERE comment IS NOT NULL`, `LIMIT` / incremental Stream processing) before calling `CORTEX.COMPLETE` so you never re-summarize millions of unchanged historical rows!

## Worked Examples

Look at `table_storage_metrics` in the `storage_metrics` dataset:

| table_schema | table_name | table_type | active_bytes | time_travel_bytes | failsafe_bytes |
|---|---|---|---|---|---|
| BRONZE | STG_EVENTS | PERMANENT | 200,000,000,000 | 2,400,000,000,000 | 15,400,000,000,000 |
| SILVER | FACT_ORDERS | PERMANENT | 500,000,000,000 | 120,000,000,000 | 350,000,000,000 |
| STAGING | TMP_STAGE_LOAD | TRANSIENT | 180,000,000,000 | 90,000,000,000 | 0 |
| DEV_CLONE | FACT_ORDERS_DEV | PERMANENT | 12,000,000,000 | 0 | 0 |

**Example 1: Basic — Snowpark Python DataFrame pipeline + Iceberg Table DDL**

```python reference="Snowpark Python DataFrame"
from snowflake.snowpark import Session
from snowflake.snowpark.functions import col, sum as s_sum

def build_customer_ltv(session: Session):
    # Lazy DataFrame: compiles to SQL on the Virtual Warehouse (no data pulled to Python!)
    orders = session.table("ANALYTICS_DB.SILVER.FACT_ORDERS")
    return (
        orders.filter(col("STATUS") == "COMPLETED")
              .group_by("CUSTOMER_ID")
              .agg(s_sum(col("AMOUNT_USD")).alias("NET_LTV"))
    )
```

```sql reference="Snowflake Iceberg Table DDL"
-- 1. Point an External Volume to your own S3/GCS/Azure bucket
CREATE OR REPLACE EXTERNAL VOLUME EXTVOL_LAKEHOUSE
  STORAGE_LOCATIONS = ((
    NAME = 's3-us-east',
    STORAGE_PROVIDER = 'S3',
    STORAGE_BASE_URL = 's3://acme-iceberg-lakehouse/tables/',
    STORAGE_AWS_ROLE_ARN = 'arn:aws:iam::123456789012:role/sf-iceberg-role'
  ));

-- 2. Create a Snowflake-managed Apache Iceberg table (open Parquet on your S3!)
CREATE OR REPLACE ICEBERG TABLE ANALYTICS_DB.SILVER.ICE_ORDERS (
  order_id STRING,
  customer_id STRING,
  amount_usd DOUBLE
)
  CATALOG = 'SNOWFLAKE'
  EXTERNAL_VOLUME = 'EXTVOL_LAKEHOUSE'
  BASE_LOCATION = 'silver/ice_orders/';
```

*Step-by-step trace:*
- `build_customer_ltv(session)` builds an AST expression (`SELECT CUSTOMER_ID, SUM(AMOUNT_USD) AS NET_LTV FROM ... WHERE STATUS = 'COMPLETED' GROUP BY CUSTOMER_ID`) and executes it entirely on Snowflake's distributed Virtual Warehouse when `.write.save_as_table(...)` or `.collect()` is invoked.
- `CREATE EXTERNAL VOLUME` establishes IAM trust to your S3 bucket; `ICE_ORDERS` with `CATALOG = 'SNOWFLAKE'` lets Snowflake run `MERGE` / `INSERT` / `TIME TRAVEL` while persisting standard Parquet + Iceberg v2 snapshot manifests in `s3://acme-iceberg-lakehouse/tables/silver/ice_orders/` so Spark, Trino, and Ray read the exact same files with zero Snowflake compute!

**Example 2: Practical — auditing storage metrics to identify Iceberg open-format candidates**

*(Uses preloaded table `table_storage_metrics` — click **View Setup** to inspect the full input data.)*

```sql runnable="snowflake" dataset="storage_metrics"
SELECT
  table_schema,
  table_name,
  table_type,
  ROUND(active_bytes / 1e9, 1) AS active_gb,
  IFF(table_schema IN ('BRONZE', 'SILVER') AND active_bytes >= 200000000000, 'ICEBERG_CANDIDATE', 'KEEP_NATIVE') AS format_recommendation
FROM table_storage_metrics
ORDER BY active_gb DESC;
```

*Expected output:*

| table_schema | table_name | table_type | active_gb | format_recommendation |
|---|---|---|---|---|
| SILVER | FACT_ORDERS | PERMANENT | 500.0 | ICEBERG_CANDIDATE |
| BRONZE | STG_EVENTS | PERMANENT | 200.0 | ICEBERG_CANDIDATE |
| STAGING | TMP_STAGE_LOAD | TRANSIENT | 180.0 | KEEP_NATIVE |
| DEV_CLONE | FACT_ORDERS_DEV | PERMANENT | 12.0 | KEEP_NATIVE |

*Step-by-step trace:*
1. `ROUND(active_bytes / 1e9, 1)` converts raw byte counts to GB (`500.0`, `200.0`, `180.0`, `12.0`).
2. `IFF(table_schema IN ('BRONZE', 'SILVER') AND active_bytes >= 200000000000, ...)` identifies large (`>= 200` GB) shared Bronze/Silver datasets (`SILVER.FACT_ORDERS` at `500.0` GB and `BRONZE.STG_EVENTS` at `200.0` GB) as `'ICEBERG_CANDIDATE'`—where storing open Parquet in your own S3 bucket eliminates multi-engine duplication and reduces proprietary retention/egress overhead.
3. Ephemeral `STAGING.TMP_STAGE_LOAD` (`180.0` GB) and `DEV_CLONE.FACT_ORDERS_DEV` (`12.0` GB) stay `'KEEP_NATIVE'` to leverage native `TRANSIENT` tables and Zero-Copy Cloning.

**Example 3: Edge case — Cortex LLM enrichment inside an incremental pipeline**

```sql reference="Snowflake Cortex Incremental SQL"
-- Run Cortex ONLY on newly arrived rows from a Stream (never full-table re-inference!)
INSERT INTO ANALYTICS_DB.GOLD.ENRICHED_TICKETS (ticket_id, sentiment_score, short_summary)
SELECT
  ticket_id,
  SNOWFLAKE.CORTEX.SENTIMENT(customer_comment) AS sentiment_score,
  SNOWFLAKE.CORTEX.COMPLETE('llama3.1-8b', 'Summarize issue in 10 words: ' || customer_comment) AS short_summary
FROM ANALYTICS_DB.RAW.SUPPORT_TICKETS_STREAM
WHERE METADATA$ACTION = 'INSERT'
  AND customer_comment IS NOT NULL;
```

*Step-by-step trace:*
- Reading from `SUPPORT_TICKETS_STREAM` with `METADATA$ACTION = 'INSERT'` ensures each ticket is scored and summarized **exactly once** rather than burning LLM tokens across historical tickets on every batch run.
- Filtering `customer_comment IS NOT NULL` skips blank tickets before invoking serverless Cortex inference.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Calling `.to_pandas()` on a 500M-row Snowpark DataFrame inside a Python Stored Procedure (`df = session.table("FACT_ORDERS").to_pandas()`).
  *Failure mechanic:* `.to_pandas()` materializes the entire table across the network into the single Python sandbox's driver RAM—causing immediate Out-Of-Memory (`OOM`) crashes and losing all distributed warehouse parallelism.
- ✅ **Right:** Keep filtering, joins, and aggregations inside lazy **Snowpark DataFrames** (so Snowflake executes them as distributed SQL), use **Vectorized Pandas UDFs** for row-batch Python logic, and call `.to_pandas()` only on small pre-aggregated datasets.

- ❌ **Wrong:** Assuming Apache Iceberg tables support every native Snowflake FDN optimization identically (like Search Optimization Service or Hybrid Tables), or forgetting to refresh an externally managed Iceberg table.
  *Failure mechanic:* `ALTER ICEBERG TABLE ... ADD SEARCH OPTIMIZATION` is unsupported on Iceberg tables, and externally managed Iceberg tables (`GLUE`/REST) appear stale in Snowflake until `ALTER ICEBERG TABLE ... REFRESH` (or automated catalog sync) runs.
- ✅ **Right:** Choose **Iceberg Tables** specifically when open multi-engine Parquet access (Spark, Trino, Ray, DuckDB) or customer-managed storage buckets matter; keep tables requiring Search Optimization, Hybrid OLTP, or max FDN compression as **native Snowflake tables**.

- ❌ **Wrong:** Running `SNOWFLAKE.CORTEX.COMPLETE(...)` inside a View or uncached BI query over millions of rows.
  *Failure mechanic:* Every dashboard load re-invokes serverless LLM inference over the same rows repeatedly, multiplying AI token costs by 100x and slowing queries to a crawl.
- ✅ **Right:** Materialize Cortex outputs once incrementally via **Streams + Tasks** or **Dynamic Tables** (persisting `sentiment_score` and `short_summary` into a physical Gold table).

## When to Use & Comparisons

| Platform Capability | Best Used When | Avoid / Choose Alternative When |
|---|---|---|
| **Snowpark Python** | Complex ML inference, Python libraries, unit-tested DataFrame transforms inside Snowflake | Simple declarative transforms (standard SQL / dbt is cleaner & easier to debug) |
| **Snowflake-Managed Iceberg** | Multi-engine lakehouse (Spark/Trino/Ray + Snowflake reading 1 S3 Parquet copy) with Snowflake DML | Need Search Optimization, Hybrid Tables, or native 7-day Fail-safe |
| **Externally Managed Iceberg** | Spark/Flink owns writes in Glue/Polaris; Snowflake serves BI & RBAC | Need Snowflake `MERGE`/`UPDATE`/Dynamic Table writes on that table |
| **Snowflake Cortex** | Zero-egress LLM classification, sentiment, RAG (`Cortex Search`), NL-to-SQL (`Cortex Analyst`) | Re-running uncached LLM calls inside live BI views on full history |

**Rule of thumb:** Keep transformations in SQL/dbt/Dynamic Tables by default, bring in **Snowpark Python** when Python libraries or ML models are genuinely required, adopt **Iceberg Tables** for multi-engine open storage on large shared Bronze/Silver layers, and always wrap **Cortex** functions in incremental persistence pipelines.

## Key Takeaways

- **Snowpark Python** DataFrames are lazy SQL builders that push execution down to your Virtual Warehouse; use **Vectorized Pandas UDFs** for custom Python transforms and reserve `.to_pandas()` for small aggregated results.
- **Apache Iceberg Tables** backed by an **External Volume** store open Parquet + Iceberg v2 snapshots in your own cloud bucket so Spark, Trino, DuckDB, and Ray read data with zero Snowflake egress.
- Choose `CATALOG = 'SNOWFLAKE'` for full read/write DML and governance in Snowflake, or an external catalog (`GLUE`/REST) when Spark/Flink owns writes and Snowflake mounts read-only.
- **Snowflake Cortex** runs serverless LLM, sentiment, vector RAG (`Cortex Search`), and NL-to-SQL (`Cortex Analyst`) workloads strictly inside Snowflake's RBAC and data governance perimeter.
- Persist Cortex outputs incrementally via **Streams/Tasks** or **Dynamic Tables**—never embed heavy `CORTEX.COMPLETE` calls inside live BI views.
