---
id: dm-keys-and-audit-columns-reference
moduleId: mod-4
order: 1
title: Key & Column Reference: Natural, Surrogate, Composite, Hash Keys & Audit Columns
estimatedMinutes: 16
tags: [Reference, Surrogate Keys, Natural Keys, Hash Keys, Audit Columns]
---

## Deterministic Key Architecture and Lineage Audit Columns

### Keys and Audit Columns as Structural Infrastructure

Every production table depends on two non-negotiable structural layers: **keys** (how rows are uniquely identified and joined across tables and history) and **audit columns** (how pipelines prove lineage, detect attribute changes, process deletes, and replay failed batches safely).

### Distributed Rebuild and Backfill Failure Traps

Mixing up natural keys and surrogate keys—or forgetting to separate source mutation timestamps (`updated_at`) from warehouse load timestamps (`_ingested_at`)—turns routine backfills into silent data corruption. Worse, generating surrogate keys with non-deterministic `AUTO_INCREMENT` sequences in distributed parallel pipelines causes full table rebuilds to assign brand-new keys, breaking every downstream fact join.

This reference catalogs the complete taxonomy of **keys** and **standard audit columns** used across Kimball warehouses, Lakehouses, dbt pipelines, and Data Vault 2.0 architectures, including exact collision-prevention mechanics and production DDL.

## Primary, Surrogate, Foreign & Analytical Key Reference

| Key Type | Formal Signature / Example | Mechanics & Behavior | Pros | Cons / Edge-Case Watchouts |
| :--- | :--- | :--- | :--- | :--- |
| **Natural (Business) Key** | `customer_id = 'C-1'`, `sku = 'SKU-A'` | Identifier assigned by an upstream operational system or real-world standard | Human-readable; matches app UI and support tickets | Cannot distinguish multiple SCD2 historical versions; source systems sometimes recycle IDs or merge companies |
| **Surrogate Key (`_sk` — Integer)** | `101`, `102`, `BIGINT` (`IDENTITY` / `ROW_NUMBER`) | Warehouse-owned meaningless integer identifying a specific version of an entity | Smallest 8-byte join footprint; fast integer B-tree/hash joins | Non-deterministic across parallel workers or full rebuilds unless derived from sorted stable order; hard for cross-system independent loading |
| **Deterministic Hash Key (`_sk` / `hk_*`)** | `MD5(COALESCE(id,'__NULL__') \|\| '\|' \|\| valid_from)` | Cryptographic hash (`MD5` 128-bit or `SHA256` 256-bit) over delimited natural key (+ `valid_from` for SCD2) | **Stateless & idempotent:** parallel workers and full backfills produce identical keys without cross-table lookups | Wider on disk (`16` bytes binary / `32` chars hex); must `COALESCE` NULLs and delimit fields to stop concatenation collisions |
| **Composite Key** | `PRIMARY KEY (order_id, line_num)` | Two or more columns together forming the unique grain identifier | Mirrors natural multi-part grain cleanly without extra hash computation | Verbose multi-column `ON` predicates; awkward when a child table needs to reference it |
| **Foreign Key (`_sk` / `_key`)** | `customer_sk` on `fct_orders` → `dim_customer.customer_sk` | Pointer from fact/child row to dimension PK; stored as `-1` (or hash of `-1`) when unknown | Powers star joins and prevents orphan facts when seeded with `-1` stub | Cloud OLAP warehouses mark FKs `NOT ENFORCED` (metadata-only); requires CI/dbt relationship tests |
| **Degenerate Key (Dimension)** | `order_id`, `invoice_num` stored directly on `fct_order_lines` | Transaction identifier kept on the fact table with **no** parent dimension table | Enables `COUNT(DISTINCT order_id)` without creating a bloated 1:1 `dim_order` table | Must stay an opaque ID only; if order-level descriptive attributes exist, move them to `fct_order_headers` or `dim_order` |
| **Smart / Intelligent Key** | `'US-EAST-2025-0042'` (Anti-pattern!) | Encodes region, year, or category inside the primary key string itself | Tempting for quick visual reading | **Anti-pattern:** When `C-42` moves from `US-EAST` to `EU-WEST`, you either lie in the key or break every foreign key by mutating the PK! |

## Standard Audit, Temporal & Lineage Columns Reference

```diagram title="Source Timestamps vs Pipeline Ingestion & SCD2 Bounds"
Source App:  created_at (born) ──▶ updated_at (last source edit)
                                        │  CDC / Batch Extract
Warehouse:   _ingested_at (loaded) ◀────┴── _batch_id (pipeline run ID)
             valid_from / valid_to (SCD2 active interval [start, end))
```

| Column Name | Recommended SQL Type | Scope & Exact Semantics | Edge-Case / NULL Behavior |
| :--- | :--- | :--- | :--- |
| `created_at` | `TIMESTAMPTZ` | Source timestamp when the business entity first existed | Never mutated on updates; backfill with `_ingested_at` only if missing upstream |
| `updated_at` | `TIMESTAMPTZ` | Source timestamp of last operational mutation (incremental watermark) | Watch clock skew and silent updates (some apps update child rows without bumping parent `updated_at`) |
| `valid_from` | `DATE` / `TIMESTAMPTZ` | **Inclusive** start of SCD2 version `[valid_from, valid_to)` | Set inferred/initial stubs to `1900-01-01` so early-arriving facts always match |
| `valid_to` | `DATE` / `TIMESTAMPTZ` | **Exclusive** end of SCD2 version; `'9999-12-31'` for active rows | Never store `NULL` for active `valid_to` (forces ugly `COALESCE` in every range join) |
| `is_current` | `BOOLEAN` | `TRUE` only on the single active version per natural key | Enables fast `WHERE is_current = TRUE` without scanning `'9999-12-31'` |
| `hash_diff` / `record_hash` | `VARCHAR(32)` / `BINARY(16)` | Hash over all tracked SCD2 attributes to skip identical no-op batches | Must normalize whitespace/case, `CAST` dates/numbers, and `COALESCE` NULLs |
| `_batch_id` | `VARCHAR(64)` | Orchestrator run ID (Airflow `run_id`, dbt `invocation_id`) | Allows atomic `DELETE WHERE _batch_id = ?` rollback of a bad load |
| `_ingested_at` | `TIMESTAMPTZ` | Exact UTC time the warehouse pipeline landed/merged the row | Strictly distinct from source `updated_at` (measures pipeline latency/freshness) |
| `_is_deleted` | `BOOLEAN` | Soft-delete flag set by CDC `'d'` tombstones or snapshot diffing | Preserves referential integrity for historical facts while hiding deleted current entities |
| `record_source` | `VARCHAR(64)` | Origin system identifier (`'CRM_PROD'`, `'STRIPE_EU'`) | Critical in multi-source Data Vaults and when debugging conflicting customer attributes |

## Collision-Safe Hashing Mechanics (`MD5` / `SHA256`)

Naive string concatenation before hashing breaks in two subtle ways:

1. **NULL Poisoning:** In standard SQL (PostgreSQL, DuckDB, Snowflake), `'A' || NULL || 'B'` evaluates to **`NULL`**! A single optional nullable column turns the entire `hash_diff` into `NULL`, breaking change detection (`NULL = NULL` is `UNKNOWN`).
2. **Boundary Collisions:** Concatenating `('AB', 'C')` and `('A', 'BC')` without a delimiter both yield `'ABC'` and produce identical hashes. Even with `'|'`, an input containing a literal pipe (`'A|B', 'C'` vs `'A', 'B|C'`) collides unless escaped or trimmed.

**Canonical Safe Pattern:** Always wrap every column in `COALESCE(UPPER(TRIM(CAST(col AS VARCHAR))), '__NULL__')` and separate fields with a delimiter (or `CONCAT_WS` / JSON array serialization for untrusted free-text inputs).

## Standard Naming Conventions Checklist

Consistent column naming prevents downstream confusion before analysts even read documentation:

- **Table prefixes:** `stg_` (staging), `int_` (intermediate), `dim_` (dimension), `fct_` (fact), `brg_` (bridge), `pit_` (point-in-time).
- **Key suffixes:** `_sk` (warehouse surrogate key), `_id` (upstream natural/degenerate key), `_key` (integer date/time key like `20250501`).
- **Measure & time suffixes:** Always include units (`_usd`, `_cents`, `_sec`, `_ms`, `_pct`) and timezone clarity (`_at` / `_ts` for UTC timestamps, `_date` for calendar dates).

## Worked Examples

Inspect `dim_customer_scd2` inside `dim_scd2`, which holds historical customer versions (`C-1` with 3 versions, `C-2` with 1, `C-3` with 2).

**Example 1: Generating Collision-Safe Deterministic Hash Keys & `hash_diff`**

Notice how `MD5` produces a deterministic 32-character hex surrogate key (`customer_sk_hash`) from `(customer_id, valid_from)` and a change-detection `type2_hash_diff` from `(tier, region)`:

*(Uses preloaded table `dim_customer_scd2` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="dim_scd2"
SELECT
  customer_id,
  valid_from,
  MD5(
    COALESCE(customer_id, '') || '|' || CAST(valid_from AS VARCHAR)
  ) AS customer_sk_hash,
  MD5(
    COALESCE(tier, '__NULL__') || '|' || COALESCE(region, '__NULL__')
  ) AS type2_hash_diff
FROM dim_customer_scd2
ORDER BY customer_id, valid_from;
```

**Expected Output (abbreviated hashes shown conceptually; full 32-hex MD5 returned at runtime):**

| `customer_id` | `valid_from` | `customer_sk_hash` | `type2_hash_diff` |
| :--- | :--- | :--- | :--- |
| `C-1` | `2025-01-01` | `MD5('C-1\|2025-01-01')` | `MD5('FREE\|US-EAST')` |
| `C-1` | `2025-03-01` | `MD5('C-1\|2025-03-01')` | `MD5('PRO\|US-EAST')` |
| `C-1` | `2025-06-01` | `MD5('C-1\|2025-06-01')` | `MD5('ENTERPRISE\|US-WEST')` |
| `C-2` | `2025-01-15` | `MD5('C-2\|2025-01-15')` | `MD5('FREE\|EU-WEST')` |
| `C-3` | `2025-02-01` | `MD5('C-3\|2025-02-01')` | `MD5('PRO\|US-EAST')` |
| `C-3` | `2025-05-01` | `MD5('C-3\|2025-05-01')` | `MD5('PRO\|EU-CENTRAL')` |

**Step-by-step trace:**
1. Each row's primary key `(customer_id, valid_from)` maps deterministically to `customer_sk_hash`. Rerunning this pipeline on another cluster or backfilling 2025 data produces the *exact same* `customer_sk_hash`—no sequence counter synchronization required.
2. `type2_hash_diff` wraps both `tier` and `region` in `COALESCE(..., '__NULL__')` and separates them with `'|'`. If a future batch brings `C-3` with `'PRO'` and `'EU-CENTRAL'`, comparing `incoming.type2_hash_diff = existing.type2_hash_diff` identifies the no-op in a single column equality check.
3. Notice that `C-1`'s second row (`PRO | US-EAST`) and `C-3`'s first row (`PRO | US-EAST`) share the same `type2_hash_diff`—which is expected, because `hash_diff` fingerprints *attribute state*, whereas `customer_sk_hash` fingerprints *entity identity + version start*.

**Example 2: Standard Production Dimension DDL with Full Audit Columns**

```sql reference="Standard Warehouse Dimension DDL with Audit Columns"
CREATE TABLE analytics.dim_customer (
  customer_sk    VARCHAR(32) NOT NULL,   -- Deterministic MD5 surrogate key
  customer_id    VARCHAR(64) NOT NULL,   -- Natural key from CRM
  tier           VARCHAR(32) NOT NULL,
  region         VARCHAR(32),
  created_at     TIMESTAMPTZ NOT NULL,   -- Source entity creation timestamp
  updated_at     TIMESTAMPTZ NOT NULL,   -- Source last-modified watermark
  valid_from     TIMESTAMPTZ NOT NULL,   -- SCD2 inclusive start bound
  valid_to       TIMESTAMPTZ NOT NULL,   -- SCD2 exclusive end ('9999-12-31')
  is_current     BOOLEAN NOT NULL,       -- Fast current-state filter
  hash_diff      VARCHAR(32) NOT NULL,   -- Attribute change-detection hash
  record_source  VARCHAR(32) NOT NULL,   -- Lineage ('CRM', 'BILLING')
  _batch_id      VARCHAR(64) NOT NULL,   -- Pipeline run identifier
  _ingested_at   TIMESTAMPTZ NOT NULL,   -- Warehouse write timestamp
  _is_deleted    BOOLEAN NOT NULL DEFAULT FALSE
);
```

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Writing `MD5(col_a || col_b)` directly without `COALESCE` or delimiters. Any `NULL` in `col_b` turns the entire hash `NULL`, and `('AB', 'C')` collides with `('A', 'BC')`.
- ✅ **Right:** Normalize, `CAST`, `COALESCE(..., '__NULL__')`, and separate every field with a delimiter (or JSON array) before hashing.
- ❌ **Wrong:** Using `AUTO_INCREMENT` / `IDENTITY` integer surrogate keys in distributed dbt/Spark pipelines that periodically `--full-refresh`. Rebuilding `dim_customer` renumbers surrogate keys and silently orphans or scrambles every historical join on `fct_orders`.
- ✅ **Right:** Use deterministic hash keys (`MD5` / `SHA256` of `(natural_key, valid_from)`)—or maintain a persistent key-mapping state table—so rebuilds are 100% idempotent.
- ❌ **Wrong:** Leaving `valid_to = NULL` for active SCD2 rows instead of a sentinel high date like `'9999-12-31'`. Every downstream As-Of join breaks unless authors remember `COALESCE(valid_to, DATE '9999-12-31')`.
- ✅ **Right:** Store `valid_to = TIMESTAMP '9999-12-31 23:59:59'` (or `DATE '9999-12-31'`) on active rows so `order_date >= valid_from AND order_date < valid_to` works uniformly without `NULL` branching.
- ❌ **Wrong:** Using `updated_at` from the source database as your warehouse load timestamp—making it impossible to separate source delays from pipeline SLA lag.
- ✅ **Right:** Keep source `updated_at` strictly for business mutation watermarks and record `_ingested_at` + `_batch_id` when your pipeline writes the row.

## When to Use & Comparisons

| Surrogate Key Strategy | Storage Size | Join Speed | Distributed / Parallel Safe? | Best For |
| :--- | :--- | :--- | :--- | :--- |
| **Integer `BIGINT` Sequence** | `8` bytes | Fastest | No (requires central sequence or post-sort) | Single-writer relational warehouses (Postgres, traditional DW) |
| **Deterministic Hex Hash (`MD5` `VARCHAR(32)`)** | `32` bytes | Moderate | **Yes** (stateless, idempotent) | dbt, Spark, Snowflake/BigQuery, Data Vault 2.0 |
| **Binary Hash (`BINARY(16)` / `UUID`)** | `16` bytes | Fast | **Yes** (if derived deterministically, e.g., UUIDv5) | Large-scale Lakehouses wanting half the storage of hex strings |
| **Natural Key Only (`customer_id`)** | Variable | Moderate | Yes (Type 1 only) | Type 1 dimensions with guaranteed immutable, single-source keys |

**Rule of thumb:** Use **deterministic hash keys** (`MD5` or `BINARY(16)`/`UUIDv5`) for SCD Type 2 dimensions and Data Vault Hubs/Links so parallel loads and full backfills never shift keys; reserve integer `BIGINT` surrogate keys for single-writer engines or ultra-high-volume fact joins where 8-byte key width demonstrably cuts memory spills.

## Key Takeaways

- Keep **natural keys** (business identity), **surrogate keys** (version identity), and **degenerate keys** (transaction IDs on facts) strictly separated, and never build mutable **smart keys**.
- Every hash key and `hash_diff` must wrap nullable inputs in `COALESCE` and use explicit delimiters to prevent `NULL` poisoning and boundary collisions.
- Separate source timestamps (`created_at`, `updated_at`), SCD2 validity bounds (`[valid_from, valid_to)` with `'9999-12-31'` sentinel), and pipeline operational metadata (`_batch_id`, `_ingested_at`, `_is_deleted`, `record_source`).
- Consistent prefixes (`dim_`, `fct_`, `brg_`) and unit suffixes (`_cents`, `_usd`, `_sec`, `_at`) make schemas self-documenting and catch unit bugs in PR review.
