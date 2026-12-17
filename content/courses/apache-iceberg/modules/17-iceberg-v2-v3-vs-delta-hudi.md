---
id: ice-17-iceberg-v2-v3-vs-delta-hudi
moduleId: mod-8
order: 2
title: "Iceberg vs Delta Lake vs Hudi — Choosing & Migrating"
estimatedMinutes: 16
tags: [Iceberg v3, Delta Lake, Apache Hudi, UniForm, XTable, Migration]
linkedChallengeIds: []
---

## Choosing and Bridging Open Table Formats: Iceberg v2/v3, Delta Lake, and Hudi

Choosing between **Apache Iceberg (v2 & v3)**, **Delta Lake (3.x)**, and **Apache Hudi** hinges on metadata mechanics, catalog governance, and CDC write patterns rather than vendor hype. Zero-copy Hive migrations and cross-format bridges (**Delta UniForm**, **Apache XTable**) also let teams adopt Iceberg without downtime.

> **Key Idea:** Pick Iceberg for open multi-engine parity through a REST Catalog, Delta Lake (+ UniForm) for Databricks-centric Liquid Clustering, and Hudi for O(1) random-key streaming CDC upserts.

### Format Selection Criteria Beyond Hype

- **Evaluate Real Mechanics:** Too many platform reviews rely on outdated blog posts instead of comparing how each format stores transaction logs, handles deletes, and clusters data.
- **Migrate Without Rewriting Parquet:** Procedures such as `system.snapshot` and `system.migrate` convert legacy Hive tables without copying petabytes of data, while **Delta UniForm** and **Apache XTable** bridge formats over shared Parquet files.

```diagram title="Choosing Between Iceberg, Delta Lake, and Hudi"
Multi-Engine (Spark + Trino + Snowflake + DuckDB) ──▶ Iceberg (v2/v3)
Databricks-Centric + Liquid Clustering          ──▶ Delta (+ UniForm)
High-Frequency Random-Key Streaming CDC Upserts ──▶ Hudi (Record Index)
```

## Comparing the Three Open Table Formats Under the Hood

All three formats deliver ACID snapshots, Time Travel, schema evolution, and column min/max data skipping over Parquet, but with distinct internal architectures.

### Apache Iceberg (v2 & v3)

- **Hierarchical Metadata Tree:** Tracks snapshots via `metadata.json -> Manifest List -> Avro Manifests`, keyed by immutable integer `field_id`s and multi-spec `spec_id`s.
- **Multi-Engine & WAP Parity:** Its open **REST Catalog** protocol (`Polaris`, `Lakekeeper`, `Gravitino`) provides unmatched parity across Spark, Flink, Trino, Snowflake, and DuckDB, alongside native table branching/tags (WAP) and hidden partitioning.

### Delta Lake (3.x)

- **Sequential Transaction Log:** Stores commits in `_delta_log/000000.json` files paired with periodic Parquet checkpoints.
- **Liquid Clustering, DVs & UniForm:** **Delta 3.x** adds **Liquid Clustering (`CLUSTER BY`)** using Hilbert space-filling curves, **Roaring Bitmap Deletion Vectors** (`.bin` files), and **Delta UniForm**—which generates Iceberg `metadata.json` and manifests automatically so Iceberg readers query Delta tables with zero data duplication.

### Apache Hudi

- **Timeline & Metadata Table:** Pairs a `.hoodie/` timeline log with an optional internal metadata table.
- **`O(1)` Record-Level Index:** Unlike Iceberg and Delta—which rely on min/max file pruning during `MERGE`/`UPDATE`—Hudi's HFile-backed **Record-Level Index / Bucket Index** locates exact file groups in `O(1)`, excelling at high-frequency random-key Kafka/Flink CDC upserts.

## What Is New in Apache Iceberg v3?

The **Iceberg v3 specification** closes key performance gaps with Delta Lake while adding warehouse-native lineage and semi-structured types.

### Core Iceberg v3 Enhancements

1. **Puffin Deletion Vectors (DVs):** Replaces scattered v2 positional delete Parquet files with compact **binary Roaring Bitmaps** inside Puffin sidecar files. V3 enforces **at most 1 Deletion Vector per data file**, eliminating multi-file positional delete fanout while keeping writes fast.
2. **Default Column Values (`initial-default` & `write-default`):** Newly added columns can return real defaults (such as `'USD'` or `0`) for historical files instead of `NULL`, and auto-populate omitted columns on write.
3. **Row Lineage (`_row_id` & `_last_updated_sequence_number`):** Tracks stable row identity and update sequence numbers across `MERGE` and compaction—powering fast incremental materialized views and CDC pipelines.
4. **Rich Types:** Adds native **`VARIANT`** (semi-structured shredded JSON), **`GEOMETRY` / `GEOGRAPHY`**, nanosecond timestamps, and an **`unknown`** type/transform for schema forward-compatibility.

> **Watch Out:** Upgrading `'format-version' = '3'` is one-way—confirm that Spark, Trino, Snowflake, Flink, and DuckDB readers all support v3 Puffin DVs before upgrading production tables.

## Zero-Copy Hive Migration & Cross-Format Bridges (`UniForm` & `XTable`)

Migrating petabytes of legacy Hive Parquet tables does **not** require rewriting data files. Teams can validate safely in shadow mode and share Parquet across formats.

- **`CALL system.snapshot('hive_db.orders', 'iceberg_db.orders')`:** Creates a separate Iceberg shadow table pointing directly at the **existing Hive Parquet files** (`zero` bytes copied). Validate row counts and run Trino/Spark test queries, then drop it safely without touching the live Hive table.
- **`CALL system.migrate('hive_db.orders')`:** Converts the Hive table to Iceberg **in place** once validation passes (configure `schema.name-mapping.default` if legacy Parquet files lack `field_id`s).
- **Delta UniForm & Apache XTable (formerly OneTable):** Generate lightweight metadata translation layers (`Iceberg <-> Delta <-> Hudi`) over the **same Parquet data files** so multi-engine teams avoid lock-in on day one.

## Worked Examples

Using `multi_engine_and_formats` (`workload_profiles` and `format_capabilities`), let's score all three formats across three real-world workloads.

Sample input tables (`workload_profiles` and `format_capabilities`):

| `workload_id` | `workload_name` | `multi_engine_w` | `cdc_upsert_w` | `evolution_w` | `databricks_w` |
|---|---|---|---|---|---|
| `W1` | `Multi-Engine Lakehouse (Snowflake+Trino+Spark)` | 0.45 | 0.20 | 0.30 | 0.05 |
| `W2` | `Databricks-Centric Lakehouse + Liquid Clustering` | 0.15 | 0.30 | 0.15 | 0.40 |
| `W3` | `High-Throughput Flink/Kafka Streaming CDC Upserts` | 0.15 | 0.55 | 0.20 | 0.10 |

| `format_name` | `multi_engine_score` | `cdc_upsert_score` | `evolution_score` | `databricks_score` |
|---|---|---|---|---|
| `Apache Iceberg` | 10 | 8 | 10 | 6 |
| `Delta Lake (UniForm + Liquid)` | 8 | 9 | 8 | 10 |
| `Apache Hudi (MoR + Record Index)` | 6 | 10 | 7 | 5 |

**Example 1: Basic — inspecting capability scores across the three formats**

*(Uses preloaded table `format_capabilities` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="multi_engine_and_formats"
SELECT
  format_name,
  multi_engine_score,
  cdc_upsert_score,
  evolution_score,
  databricks_score
FROM format_capabilities
ORDER BY multi_engine_score DESC;
```

*Expected output:* Three format rows ordered by `multi_engine_score DESC`: `Apache Iceberg` (`10`), `Delta Lake (UniForm + Liquid)` (`8`), and `Apache Hudi (MoR + Record Index)` (`6`).

*Step-by-step trace:*
1. `FROM format_capabilities` loads the 4-axis capability ratings (`1–10`) for all three open table formats.
2. `ORDER BY multi_engine_score DESC` highlights each format's core architectural bias: Iceberg leads on open multi-engine neutrality (`10`) and hidden/column-ID evolution (`10`); Delta leads on Databricks integration (`10`) with strong Liquid Clustering/DV upserts (`9`); Hudi leads on random-key CDC upserts (`10`) via its record index.

*Why this output happened:* Apache Iceberg leads in multi-engine neutrality (`10`) and schema/partition evolution (`10`), Delta Lake leads in Databricks ecosystem integration (`10`), and Apache Hudi leads in high-frequency random-key CDC upserts (`10`).

**Example 2: Practical pipeline case — picking the top format per workload profile**

*(Uses preloaded table(s) `workload_profiles`, `format_capabilities` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="multi_engine_and_formats"
WITH scored AS (
  SELECT
    w.workload_id,
    w.workload_name,
    f.format_name,
    ROUND(
      w.multi_engine_w * f.multi_engine_score
      + w.cdc_upsert_w * f.cdc_upsert_score
      + w.evolution_w * f.evolution_score
      + w.databricks_w * f.databricks_score,
      2
    ) AS weighted_score
  FROM workload_profiles w
  CROSS JOIN format_capabilities f
)
SELECT
  workload_id,
  workload_name,
  format_name,
  weighted_score
FROM scored
QUALIFY ROW_NUMBER() OVER (PARTITION BY workload_id ORDER BY weighted_score DESC) = 1
ORDER BY workload_id;
```

*Expected output:* Three workload winners: `W1` -> `Apache Iceberg` (`9.40`), `W2` -> `Delta Lake (UniForm + Liquid)` (`9.10`), and `W3` -> `Apache Hudi (MoR + Record Index)` (`8.30`).

*Step-by-step trace:*
1. `CROSS JOIN` computes all `3 x 3 = 9` `(workload, format)` weighted combinations.
2. For `W1` (`0.45` multi-engine, `0.30` evolution): Iceberg scores `0.45*10 + 0.20*8 + 0.30*10 + 0.05*6 = 4.5 + 1.6 + 3.0 + 0.3 = 9.40` (beating Delta's `7.80` and Hudi's `7.05`).
3. For `W2` (`0.40` Databricks): Delta scores `0.15*8 + 0.30*9 + 0.15*8 + 0.40*10 = 1.2 + 2.7 + 1.2 + 4.0 = 9.10`.
4. For `W3` (`0.55` CDC upserts): Hudi scores `0.15*6 + 0.55*10 + 0.20*7 + 0.10*5 = 0.9 + 5.5 + 1.4 + 0.5 = 8.30`.
5. `QUALIFY ROW_NUMBER() ... = 1` selects the top-scoring format per workload.

*Why this output happened:* Each workload naturally favors a different winner: `W1` (Snowflake + Trino + Spark) picks **Apache Iceberg** (`9.4`), `W2` (Databricks-centric) picks **Delta Lake** (`9.1`), and `W3` (Kafka/Flink heavy CDC) picks **Apache Hudi** (`8.3`).

**Example 3: Edge case — migrating Hive to Iceberg zero-copy or enabling Iceberg v3 / UniForm**

```sql reference="Iceberg SQL"
-- 1. Zero-copy shadow migration from Hive to Iceberg (keeps Hive table intact for testing!)
CALL system.snapshot('hive_db.legacy_orders', 'iceberg_db.orders');

-- 2. Upgrade an Iceberg v2 table to v3 (when all readers support v3 Deletion Vectors)
ALTER TABLE iceberg_db.orders SET TBLPROPERTIES ('format-version' = '3');

-- 3. Or expose an existing Delta table to Iceberg readers via UniForm
ALTER TABLE delta_db.events SET TBLPROPERTIES (
  'delta.columnMapping.mode' = 'name',
  'delta.enableIcebergCompatV2' = 'true',
  'delta.universalFormat.enabledFormats' = 'iceberg'
);
```

*Why this matters:*
- **Zero-Copy Shadow Validation:** `system.snapshot` creates Iceberg metadata pointing directly to existing Hive Parquet files with **zero data copying**, letting you verify Iceberg queries before running `system.migrate`.
- **One-Way v3 Upgrade:** Upgrading `'format-version' = '3'` is **one-way**—downgrading `v3 -> v2` is unsupported once v3 features such as Puffin DVs are written.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Choosing a table format using stale myths (*"Iceberg has no deletion vectors"* or *"Delta doesn't work outside Databricks"*), or flipping `'format-version' = '3'` in production before verifying that Trino, Snowflake, Flink, and DuckDB readers in your stack support v3.
- ✅ **Right:** Base format selection on **catalog governance (REST vs. Unity vs. Glue)**, **multi-engine read/write parity**, and **CDC upsert indexing**, and verify every downstream reader against v3 in staging first (remember `v2 -> v3` is one-way!).
- ❌ **Wrong:** Running `CALL system.migrate('hive_db.legacy_orders')` directly on a critical production Hive table without testing with `system.snapshot` first—or forgetting `schema.name-mapping.default` on legacy Parquet files written without `field_id`s.
- ✅ **Right:** Always start with `CALL system.snapshot(...)` to verify row counts, schemas, and partition pruning safely in parallel, and inspect column mapping before cutting over via `system.migrate`.
- ❌ **Wrong:** Duplicating petabyte tables into two separate S3 buckets just because one team uses Databricks/Delta and another uses Snowflake/Trino.
- ✅ **Right:** Keep a single Parquet copy and bridge metadata via **Delta UniForm** or **Apache XTable** (or standardize on an Iceberg REST Catalog).

## When to Use & Comparisons

| Axis | Apache Iceberg (v2/v3) | Delta Lake (3.x) | Apache Hudi |
|---|---|---|---|
| **Metadata Model** | `metadata.json` + Manifest List + Avro manifests | `_delta_log/*.json` + Parquet checkpoints | `.hoodie/` timeline + HFile metadata table |
| **MoR Deletes** | Pos/Eq Deletes (`v3`: Puffin Roaring Bitmap DVs) | Roaring Bitmap DVs (`.bin`) | Base Parquet + Avro delta logs |
| **Partition Evolution** | **In-place** (`spec_id` per manifest, zero rewrites) | Liquid Clustering (`CLUSTER BY`, no fixed folder layout) | Flexible via Hudi key generators & re-clustering |
| **Primary-Key Index** | None native (sort/Z-order + min/max) | None native (Liquid + Bloom filters) | **Built-in Record-Level / Bucket Index (`O(1)`)** |
| **Migration / Bridge** | `system.snapshot` / `system.migrate` / `add_files` | **Delta UniForm** (generates Iceberg metadata) | **Apache XTable** (cross-format metadata sync) |

**Rule of thumb:** Pick **Apache Iceberg** when multiple engines (Spark, Flink, Trino, Snowflake, DuckDB) must read and write open tables under a vendor-neutral REST Catalog; pick **Delta Lake (+ UniForm)** when Databricks is your primary compute plane; pick **Apache Hudi** when ultra-high-frequency random-key streaming CDC upserts dominate your SLA.

## Key Takeaways

- Choose **Apache Iceberg** when heterogeneous engines (Spark, Trino, Snowflake, Flink, DuckDB) need full open read/write parity through a **REST Catalog**, hidden partitioning, and in-place schema/partition evolution.
- **Iceberg v3** closes historical gaps with **Puffin Deletion Vectors** (max 1 Roaring Bitmap DV per data file), default column values, `VARIANT` semi-structured types, and row lineage (`_row_id`).
- **Delta Lake 3.x** excels in Databricks ecosystems with Liquid Clustering and **UniForm**; **Apache Hudi** excels at high-throughput random-key CDC upserts via its Record-Level Index.
- Always validate Hive migrations risk-free with **`system.snapshot`** (zero-copy shadow table) before committing **`system.migrate`**.
- Use **Delta UniForm** or **Apache XTable** to share a single Parquet copy across formats without duplicating storage.
