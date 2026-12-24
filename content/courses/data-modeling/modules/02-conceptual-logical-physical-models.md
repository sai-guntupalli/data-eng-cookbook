---
id: dm-conceptual-logical-physical-models
moduleId: mod-1
order: 2
title: Conceptual vs Logical vs Physical Data Models
estimatedMinutes: 13
tags: [Conceptual Model, Logical Model, Physical Model, DDL, Partitioning]
---

## Separating Business Semantics from Storage Engines Across Three Model Layers

### Why Jumping Straight to DDL Fails

When teams skip straight from a Slack thread to writing `CREATE TABLE` DDL, two things happen at once.

- **Lost stakeholder focus:** Product managers tune out while engineers argue over `VARCHAR(64)` vs. `TEXT`.
- **Unasked business rules:** Critical questions—such as whether an order can be split across multiple currencies or partially refunded—stay hidden until production.

### Conceptual, Logical, and Physical Separation

Strong data teams prevent that chaos by separating design into three progressively concrete layers: **Conceptual**, **Logical**, and **Physical** data models. Moving through these three stages separates *what the business means* from *how data is structured* and *how a specific database engine stores bytes on disk*.

### Stakeholder Alignment and Engine Portability

In practice, this separation pays off twice:

- **Focused stakeholder reviews:** Keeps discussions centered on domain semantics instead of storage syntax.
- **Isolated engine decisions:** Keeps Snowflake micro-partitions, BigQuery clustering, PostgreSQL B-tree indexes, or Iceberg sort orders inside the Physical layer—so migrating engines or adding a streaming replica never forces renegotiating core business definitions.

## The Three-Layer Progression Lifecycle

Each modeling layer answers a narrower question and locks down a specific class of decisions before passing the baton to the next stage:

```diagram title="Three Levels of Data Modeling Progression"
[1. Conceptual]  "What business concepts exist & connect?"
       │          Audience: Product, Execs, Architects
       │          Output: High-level entities + cardinality only
       ▼
[2. Logical]     "What keys, attributes, grain & rules apply?"
       │          Audience: Data Engineers, Analytics Engineers
       │          Output: PK/FK, 3NF or Star Schema, abstract types
       ▼
[3. Physical]    "How does THIS engine store, prune & serve bytes?"
                  Audience: Data Engineers, DBAs, Platform
                  Output: Exact DDL types, CLUSTER BY, partitions
```

## Layer-by-Layer Artifacts, Rules, and Boundaries

| Dimension | Conceptual Model | Logical Model | Physical Model |
| :--- | :--- | :--- | :--- |
| **Primary Question** | *What* does the business care about? | *What* facts, keys, and rules govern each entity? | *How* will a target engine store and query it? |
| **Core Elements** | Business entities and high-level relationships (`1:N`, `M:N`) | All entities (with `M:N` resolved), attributes, PKs, FKs, grain, SCD rules | Concrete column types, `NOT NULL`, constraints, partitions, clustering, compression |
| **Tool / Engine Independence** | 100% tool-agnostic | Engine-agnostic (still true on Postgres, Snowflake, or Spark) | Engine-specific (Snowflake `CLUSTER BY` vs. Postgres `CREATE INDEX`) |
| **Typical Artifact** | 5–15 box whiteboard / Mermaid ER diagram | Normalized 3NF ERD or Kimball Bus Matrix + column spec | Versioned SQL DDL / dbt schema YAML / Iceberg table properties |
| **What Stays Out** | Column names, data types, surrogate keys, indexes | Physical types (`INT8` vs `BIGINT`), partitions, file formats | High-level business narrative and ungrounded abstractions |

Notice how each layer resolves a specific class of ambiguity:

- **Conceptual** resolves vocabulary disputes (*"Does 'User' mean both buyer and seller, or are they separate?"*).
- **Logical** resolves grain, key, and dependency disputes (*"Where does `shipping_usd` live, how are `M:N` items resolved, and is `tier` tracked historically?"*).
- **Physical** resolves cost, latency, and correctness-of-representation disputes (*"Do we store money in `BIGINT` cents or `DECIMAL(18,2)`? Which column is our partition key to prune 95% of bytes scanned?"*).

## Translating Logical Types and Constraints to Physical Storage

A logical attribute such as `order_total: Currency` or `order_date: Date` appears simple, yet physical implementation mistakes here cause subtle rounding errors and 10× warehouse scan bills:

| Logical Concept | Safe Physical Implementation | Unsafe Physical Trap (Avoid) |
| :--- | :--- | :--- |
| **Currency / Money** | `BIGINT` (`*_cents`) or `DECIMAL(18, 2)` | `FLOAT` / `REAL` (IEEE-754 binary rounding drift: `0.1 + 0.2 != 0.3`) |
| **Identifier (Natural Key)** | `VARCHAR(64)` / `TEXT` or `BIGINT` | `INTEGER` when IDs may grow beyond 2.1B or gain alphanumeric prefixes |
| **Event Timestamp** | `TIMESTAMPTZ` (UTC normalized) | `TIMESTAMP` without timezone (ambiguous DST / regional offsets) |
| **High-Volume Time Filter** | `PARTITION BY` / `CLUSTER BY (order_date)` | Unpartitioned heap or wrapping dates in `VARCHAR` (`'05/01/2025'`) |
| **Referential Integrity** | Enforced `FOREIGN KEY` in OLTP; dbt tests in cloud OLAP | Skipping constraint verification altogether in OLAP (`NOT ENFORCED` with zero CI tests) |

## Physical Optimization Without Polluting Logical Meaning

Physical optimizations—partitioning by `order_date`, clustering by `(tenant_id, order_date)`, denormalizing a pre-computed `line_gross_usd`, or sorting Parquet row groups—must never distort the logical contract.

For example, if a cloud warehouse table is physically partitioned by `DATE_TRUNC('month', order_date)` to avoid millions of tiny daily files, the logical column `order_date` remains a `DATE`, and analysts still filter with `order_date >= DATE '2025-05-01'`.

## Worked Examples

Walk through an e-commerce checkout domain (`oltp_orders`) moving sequentially from Conceptual → Logical → Physical.

**Example 1: Conceptual → Logical Translation**

At the **Conceptual** stage, stakeholders agree on three nouns and two relationships: *Customer places Order (1:N)*, and *Order contains Product (M:N)*. No foreign keys or `line_num` exist yet.

Moving to the **Logical** stage, we resolve the `M:N` link into `OrderItem`, assign primary and foreign keys, declare abstract types, and decide not to store a redundant `order_total` column on `Order`:

```sql reference="Logical Model Definition (Engine-Agnostic)"
-- Logical Entities & Keys (no engine storage clauses yet)
-- Customer (PK: customer_id [String], customer_name [String], city [String], tier [Enum])
-- Product  (PK: sku [String], product_name [String], category [String], list_price [Currency])
-- Order    (PK: order_id [String], FK: customer_id [String], order_date [Date], status [Enum])
-- OrderItem(PK: (order_id, line_num), FK: order_id, FK: sku, qty [Integer], unit_price [Currency])
```

**Example 2: Physical Implementation & Computed Integrity Query**

At the **Physical** stage, we deploy concrete tables in our SQL engine (`oltp_customers`, `oltp_orders`, `oltp_order_items`) and derive order totals directly from the atomic line items so totals can never drift out of sync with individual lines:

*(Uses preloaded table(s) `oltp_customers`, `oltp_orders`, `oltp_order_items` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="oltp_orders"
SELECT
  o.order_id,
  c.customer_name,
  o.order_date,
  SUM(i.qty * i.unit_price_usd) AS computed_order_total_usd
FROM oltp_orders o
JOIN oltp_customers c ON o.customer_id = c.customer_id
JOIN oltp_order_items i ON o.order_id = i.order_id
GROUP BY o.order_id, c.customer_name, o.order_date
ORDER BY o.order_id;
```

**Expected Output:**

| `order_id` | `customer_name` | `order_date` | `computed_order_total_usd` |
| :--- | :--- | :--- | :--- |
| `O-1` | `Ava Lin` | `2025-05-01` | `180.0` |
| `O-2` | `Ava Lin` | `2025-05-03` | `80.0` |
| `O-3` | `Ben Cruz` | `2025-05-04` | `50.0` |

**Step-by-step trace:**
1. `oltp_orders` joins `oltp_customers` (`N:1`) to attach `customer_name` without altering the row count (`3` order rows).
2. Joining `oltp_order_items` (`1:N`) expands `O-1` into two rows (`2 * 50.0 = 100.0` and `1 * 80.0 = 80.0`), while `O-2` and `O-3` remain single-line orders.
3. `GROUP BY o.order_id, c.customer_name, o.order_date` collapses `O-1` back to one header row and sums `100.0 + 80.0 = 180.0`. Notice that `oltp_orders` physically omits an `order_total_usd` column, guaranteeing the order total can never disagree with its constituent lines.

**Example 3: Cloud Warehouse Physical DDL**

When deploying the logical `Order` entity onto an analytical cloud warehouse, the Physical DDL specifies exact widths, `NOT NULL` invariants, `NOT ENFORCED` primary-key metadata for query optimizers, and a clustering key matching downstream date-range predicates:

```sql reference="Physical Warehouse DDL (Snowflake / Cloud Warehouse)"
CREATE TABLE analytics.oltp_orders (
  order_id     VARCHAR(64) NOT NULL,
  customer_id  VARCHAR(64) NOT NULL,
  order_date   DATE NOT NULL,
  status       VARCHAR(16) NOT NULL,
  CONSTRAINT pk_orders PRIMARY KEY (order_id) NOT ENFORCED
)
CLUSTER BY (order_date);
```

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Opening a stakeholder kickoff meeting with a 90-line `CREATE TABLE` script debating `VARCHAR(64)` vs. `TEXT` and Iceberg compaction settings. Product managers tune out and fail to mention that one order can have multiple partial refunds.
- ✅ **Right:** Present a 5–10 box **Conceptual** diagram first to verify domain vocabulary and cardinalities, lock keys and grain in a **Logical** spec, and leave engine types and clustering for the **Physical** PR.
- ❌ **Wrong:** Mapping Logical `Currency` directly to `FLOAT` or `DOUBLE` in financial ledgers, introducing silent IEEE-754 rounding errors (`19.99 * 100` becoming `1998.9999999999998`) across millions of summed transactions.
- ✅ **Right:** Map monetary attributes physically to exact fixed-point `DECIMAL(18, 2)` or integer minor units (`BIGINT` `amount_cents`).
- ❌ **Wrong:** Letting physical sharding or storage hacks leak back into Logical design—such as splitting `orders_2024` and `orders_2025` into separate logical tables forcing `UNION ALL` in every analyst query.
- ✅ **Right:** Keep one logical `orders` table and achieve year/month isolation physically via table partitioning (`PARTITION BY (DATE_TRUNC('month', order_date))`).
- ❌ **Wrong:** Assuming `PRIMARY KEY ... NOT ENFORCED` in a cloud warehouse guarantees uniqueness at runtime. Most analytical warehouses treat `NOT ENFORCED` purely as an optimizer hint and happily insert duplicate primary keys.
- ✅ **Right:** Pair `NOT ENFORCED` physical constraints with automated `unique` and `not_null` tests in CI/CD and post-load pipeline assertions.

## When to Use & Comparisons

| Project Phase | Target Model Layer | Review Focus | Typical Time Investment |
| :--- | :--- | :--- | :--- |
| **Domain Kickoff / RFC** | **Conceptual** | Entities, relationships, optional vs. mandatory participation | 30–60 minutes on a whiteboard |
| **Architecture & Contract Review** | **Logical** | Primary/foreign keys, `M:N` resolution, grain declaration, SCD types, abstract types | Half-day design doc / PR review |
| **Implementation & Tuning** | **Physical** | Exact SQL types (`DECIMAL`, `TIMESTAMPTZ`), partitions, `CLUSTER BY`, indexes, compression | Ongoing DDL + query-plan tuning |

**Rule of thumb:** One Conceptual model should map to one Logical model, which may deploy to *multiple* Physical models (for instance, a row-oriented B-tree-indexed PostgreSQL schema for OLTP and a columnar, date-clustered Parquet/Snowflake table for OLAP) while preserving identical business definitions.

## Key Takeaways

- **Conceptual** models align business vocabulary and relationships, **Logical** models define keys, attributes, grain, and history rules, and **Physical** models tune storage for a specific database engine.
- Never allow physical storage hacks (manual year-sharded table names, comma-packed arrays) to leak upward into your Logical schema.
- Translate logical `Currency` to exact `DECIMAL` or integer `*_cents` (never binary floating-point) and timestamps to UTC-normalized `TIMESTAMPTZ`.
- Choose physical partition and clustering keys from actual `WHERE` filter and join access patterns—not arbitrary guesses.
- When deploying to cloud warehouses with `NOT ENFORCED` keys, enforce logical primary/foreign-key invariants through automated pipeline data-quality tests.
