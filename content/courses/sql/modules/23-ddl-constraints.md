---
id: sql-23-ddl-constraints
moduleId: mod-8
order: 1
title: DDL: CREATE, ALTER, Primary/Foreign Keys & Check Constraints
estimatedMinutes: 14
tags: [DDL, CREATE TABLE, ALTER TABLE, Primary Key, Foreign Key, Constraints]
---

## Defining Table Blueprints and Enforced vs. Informational Constraints

### Structural Contracts with Data Definition Language

Every table in a relational database or cloud warehouse starts with a blueprint. **Data Definition Language (DDL)**—statements like `CREATE TABLE`, `ALTER TABLE`, `DROP TABLE`, and `TRUNCATE TABLE`—defines that blueprint: table names, column data types, default values, and **integrity constraints** (`PRIMARY KEY`, `FOREIGN KEY`, `UNIQUE`, `NOT NULL`, and `CHECK`).

### OLTP Enforcement vs. OLAP Advisory Constraints

In transactional databases (**OLTP**, such as PostgreSQL and MySQL), constraints act as a strict bouncer at the door: if an application tries to insert a negative order amount, a duplicate user ID, or an orphan order for a deleted customer, the database rejects the write immediately before bad data ever enters storage. In distributed analytical warehouses (**OLAP**, such as Snowflake and BigQuery), however, `PRIMARY KEY` and `FOREIGN KEY` constraints are usually **informational (`NOT ENFORCED`)**—the warehouse trusts your ingestion pipeline instead of paying expensive cross-node lock/lookup overhead on billion-row bulk loads!

Understanding both what DDL commands do physically and where constraints are enforced versus purely advisory prevents silent duplicate-key explosions and schema-migration outages.

## Core DDL Commands & Schema Evolution

| DDL Statement | Action on Metadata & Storage | Rollback Safe? | Production Operational Gotcha |
|---|---|---|---|
| `CREATE TABLE [IF NOT EXISTS]` | Allocates catalog entry + empty storage table | Yes in Postgres/DuckDB; auto-commits in MySQL/Oracle | Missing `IF NOT EXISTS` crashes re-runnable migration scripts |
| `CREATE TABLE ... AS SELECT` (CTAS) | Infers schema from `SELECT` & writes rows in one shot | Yes in Postgres/DuckDB | Inferred types can be overly wide (`VARCHAR`) or lose `NOT NULL`/PK constraints! |
| `ALTER TABLE ... ADD COLUMN` | Appends column metadata (`NULL` or `DEFAULT`) | Engine-dependent (yes in Postgres/DuckDB; implicit commit in MySQL) | Adding a column with a non-constant `DEFAULT` used to rewrite whole multi-TB tables in older engines |
| `DROP TABLE [IF EXISTS]` | Removes table **definition and all data** from catalog | Yes in Postgres/DuckDB; auto-commits in MySQL/Snowflake | Always prefer `IF EXISTS`; use `CASCADE` cautiously (drops dependent views!) |
| `TRUNCATE TABLE` | Deallocates all data pages instantly while keeping schema | Yes in Postgres/DuckDB; **non-transactional** in MySQL | Much faster than `DELETE FROM t`, but bypasses row-level `ON DELETE` triggers in some engines |

Notice **CTAS (`CREATE TABLE ... AS SELECT`)** vs. **`CREATE OR REPLACE TABLE`**: in cloud warehouses (Snowflake, BigQuery, DuckDB), `CREATE OR REPLACE TABLE` atomically swaps a fresh table snapshot while preserving permissions (in BigQuery/Snowflake) or resetting grants (check your warehouse!), making full-refresh models clean and atomic.

## Relational Constraints & Write-Time Enforcement

Constraints encode business invariants directly in table metadata:

| Constraint | Guarantee | Underlying Mechanism (OLTP) | Edge Case / `NULL` Semantics |
|---|---|---|---|
| **`NOT NULL`** | Column cannot store `NULL` | Inline column check before insert/update | Fails on `ALTER TABLE ADD COLUMN ... NOT NULL` unless `DEFAULT` is given or table is empty |
| **`DEFAULT expr`** | Supplies fallback value when `INSERT` omits column | Substituted at insert time | **Important:** Explicitly inserting `NULL` (`VALUES (1, NULL)`) overrides `DEFAULT` and writes `NULL` (or fails `NOT NULL`)! |
| **`UNIQUE`** | No two rows share the same non-`NULL` tuple | Backing unique B-Tree index | **Multiple `NULL`s are allowed!** (`NULL != NULL` in standard SQL; Postgres 15+ adds `NULLS NOT DISTINCT`) |
| **`PRIMARY KEY`** | `UNIQUE` + `NOT NULL` (one per table; single or composite) | Backing unique index + not-null enforcement | Composite PK `(tenant_id, user_id)` enforces uniqueness of the *pair*, not individual columns |
| **`FOREIGN KEY`** | Every non-`NULL` child key must match a parent PK/UNIQUE key | Probe parent index on child insert/update; check child on parent delete | `NULL` foreign keys are **permitted**! Configure `ON DELETE RESTRICT` (default), `CASCADE`, or `SET NULL` |
| **`CHECK (cond)`** | Arbitrary boolean predicate must hold for every row | Evaluated per row on insert/update | **Three-valued logic trap:** `CHECK (amount >= 0)` **passes** if `amount` is `NULL` (only rejects `FALSE`, not `UNKNOWN`!) |

```diagram title="Constraint Enforcement Pipeline on Write (OLTP)"
INSERT INTO acct_users (id=10, email='a@b.com', plan_id=99, seats=-2)
   ├── 1. NOT NULL & DEFAULT ──▶ Pass (all required cols present)
   ├── 2. CHECK (seats >= 1) ──▶ FAIL! (-2 >= 1 is FALSE -> Abort)
   ├── 3. UNIQUE (email)     ──▶ Probe unique index
   └── 4. FOREIGN KEY (99)   ──▶ FAIL! plan_id=99 missing in acct_plans
```

## OLTP Enforcement vs. Cloud Warehouse `NOT ENFORCED` Constraints

Why don't Snowflake, BigQuery, or Redshift enforce `PRIMARY KEY` or `FOREIGN KEY` during `COPY INTO`? Checking global uniqueness across 10 billion rows distributed over 500 storage micro-partitions on every batch load would require massive distributed index lookups and serializing concurrent writers.

Instead, analytical warehouses support declaring constraints as **informational (`NOT ENFORCED` / `RELY`)**:
- The warehouse allows `INSERT` / `COPY` to load duplicates without blocking.
- The **query optimizer** can still use `RELY` / `PK` metadata to eliminate redundant joins (**join elimination**) or push down `DISTINCT` optimizations!
- Meanwhile, **pipeline tests** (such as dbt `unique`, `not_null`, `accepted_values`, and `relationships` tests) verify data quality after each transformation run.

## Worked Examples

**Example 1: Basic — creating tables with `PRIMARY KEY`, `FOREIGN KEY`, `NOT NULL`, `DEFAULT`, and `CHECK`**

Create a parent `acct_plans` table and child `acct_users` table with full relational constraints, insert rows omitting `seats` so `DEFAULT 1` triggers, and join them:

```sql runnable="sql"
CREATE TEMP TABLE acct_plans (
  plan_id INT PRIMARY KEY,
  plan_name VARCHAR UNIQUE NOT NULL
);

CREATE TEMP TABLE acct_users (
  user_id INT PRIMARY KEY,
  email VARCHAR UNIQUE NOT NULL,
  plan_id INT NOT NULL REFERENCES acct_plans(plan_id),
  seats INT NOT NULL DEFAULT 1 CHECK (seats >= 1)
);

INSERT INTO acct_plans VALUES (1, 'free'), (2, 'pro');
INSERT INTO acct_users (user_id, email, plan_id) VALUES (10, 'alice@acme.com', 2);

SELECT u.user_id, u.email, p.plan_name, u.seats
FROM acct_users u
JOIN acct_plans p ON p.plan_id = u.plan_id;
```

**Expected Output:**

| `user_id` | `email` | `plan_name` | `seats` |
|---|---|---|---|
| `10` | `alice@acme.com` | `pro` | `1` |

**Step-by-step trace:**
1. `CREATE TEMP TABLE acct_plans` registers `plan_id` as `PRIMARY KEY` (`UNIQUE` + `NOT NULL`) and `plan_name` as `UNIQUE NOT NULL`. Inserting `(1, 'free')` and `(2, 'pro')` succeeds.
2. `INSERT INTO acct_users (user_id, email, plan_id) VALUES (10, 'alice@acme.com', 2)` omits `seats`, so the engine injects `DEFAULT 1`.
3. Every constraint validates in sequence: `user_id = 10` is non-null/unique; `email` is non-null/unique; `plan_id = 2` exists in `acct_plans`; `seats = 1` satisfies `NOT NULL` and `1 >= 1`. Had `plan_id` been `99` or `seats` been `0`, the entire `INSERT` would abort cleanly.

**Example 2: Practical pipeline case — building a summary table via CTAS and evolving it with `ALTER TABLE` (`orders_basic`)**

*(Uses preloaded table `orders` — click **View Setup** to inspect the full input data.)*

In `orders`, completed orders belong to customers `1` (`250 + 400 + 500 = 1150`), `2` (`150`), and `3` (`80`). Materialize `customer_summary` via CTAS, then add a `segment` column backfilled with `'standard'`:

```sql runnable="sql" dataset="orders_basic"
CREATE TABLE customer_summary AS
SELECT
  customer_id,
  COUNT(*) AS order_cnt,
  SUM(amount) AS total_spend
FROM orders
WHERE status = 'completed'
GROUP BY customer_id;

ALTER TABLE customer_summary ADD COLUMN segment VARCHAR DEFAULT 'standard';

SELECT customer_id, order_cnt, total_spend, segment
FROM customer_summary
ORDER BY customer_id;
```

**Expected Output:**

| `customer_id` | `order_cnt` | `total_spend` | `segment` |
|---|---|---|---|
| `1` | `3` | `1150.0` | `standard` |
| `2` | `1` | `150.0` | `standard` |
| `3` | `1` | `80.0` | `standard` |

**Step-by-step trace:**
1. `CREATE TABLE customer_summary AS SELECT ...` computes the 3 grouped rows (`1, 2, 3`) and infers column types (`INT`, `BIGINT`, `DOUBLE`). Notice that CTAS does **not** carry over any `PRIMARY KEY` from `orders`!
2. `ALTER TABLE customer_summary ADD COLUMN segment VARCHAR DEFAULT 'standard'` appends the new column and populates `'standard'` on all 3 existing rows without needing a separate `UPDATE` statement.

**Example 3: Edge case — `NOT ENFORCED` informational constraints in cloud warehouses**

In transactional OLTP engines (PostgreSQL, DuckDB), violating a `PRIMARY KEY`, `UNIQUE`, or `CHECK` raises an immediate error. In distributed analytical warehouses (Snowflake, BigQuery, Redshift), PK/FK constraints are typically **not enforced** during bulk loads—you must enforce uniqueness and referential integrity in your transformation tests (e.g., dbt `unique`, `not_null`, and `relationships` tests)!

```sql reference="Snowflake / Cloud Warehouse Informational Constraints"
CREATE TABLE dim_customers (
  customer_id INT NOT NULL,
  email VARCHAR,
  CONSTRAINT pk_customers PRIMARY KEY (customer_id) NOT ENFORCED
);
```

Notice why `NOT NULL` *is* enforced in Snowflake/BigQuery even when `PRIMARY KEY` is `NOT ENFORCED`: checking `NOT NULL` is a cheap single-row local metadata check with zero cross-node lookup, whereas checking global uniqueness across terabytes requires reading the entire table!

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Running bare `DROP TABLE staging_orders;` or `CREATE TABLE dim_users (...);` in repeatable deployment scripts—crashes immediately if the table is missing or already exists!
- ✅ **Right:** Always write idempotent DDL guards: `DROP TABLE IF EXISTS ...` and `CREATE TABLE IF NOT EXISTS ...` (or `CREATE OR REPLACE TABLE ...` for atomic warehouse swaps).

- ❌ **Wrong:** Assuming `PRIMARY KEY` in Snowflake, BigQuery, or Redshift prevents duplicate rows from loading during `COPY INTO` or `MERGE`, or assuming `CHECK (amount >= 0)` blocks `NULL` amounts in PostgreSQL (`NULL >= 0` is `UNKNOWN`, which passes `CHECK`!).
- ✅ **Right:** Pair warehouse `NOT ENFORCED` PK/FK declarations with automated post-load data quality tests (`unique`, `not_null`, `relationships`), and combine `NOT NULL` explicitly with `CHECK (amount >= 0)` whenever `NULL`s must be rejected.

- ❌ **Wrong:** Using `CREATE TABLE copy AS SELECT * FROM prod_orders` expecting primary keys, foreign keys, indexes, and defaults to be copied automatically—CTAS copies **only data and inferred column types**, silently dropping constraints!
- ✅ **Right:** Explicitly define DDL (`CREATE TABLE ... (id INT PRIMARY KEY, ...)`) followed by `INSERT INTO ... SELECT ...` whenever constraints or exact column types matter.

- ❌ **Wrong:** Adding `ON DELETE CASCADE` blindly on deep foreign key graphs in OLTP systems—deleting one test customer accidentally cascades and deletes 10 million historical invoice/audit rows!
- ✅ **Right:** Default to `ON DELETE RESTRICT` (or soft-delete via `deleted_at` timestamps) for core financial/audit tables, reserving `ON DELETE CASCADE` strictly for tightly owned child artifacts.

## When to Use & Comparisons

| DDL Pattern / Constraint | OLTP (Postgres / MySQL) | Cloud Warehouse (Snowflake / BigQuery) | Best Practice |
|---|---|---|---|
| **`NOT NULL`** | **Enforced** on write | **Enforced** on write (`REQUIRED`) | Always enforce on PKs, timestamps, and required FKs |
| **`PRIMARY KEY` / `UNIQUE`** | **Enforced** via unique index | **Informational (`NOT ENFORCED`)** | Declare for documentation/BI tools + test uniqueness in ETL |
| **`FOREIGN KEY`** | **Enforced** (`RESTRICT`/`CASCADE`) | **Informational (`NOT ENFORCED`)** | Enforce in OLTP; test referential integrity in warehouse CI/CD |
| **`CHECK (expr)`** | **Enforced** (except `UNKNOWN`/`NULL`) | Limited or unsupported | Pair with `NOT NULL` in OLTP; enforce via dbt/SQL assertions in OLAP |
| **CTAS vs. `CREATE TABLE` + `INSERT`** | Use explicit DDL for PK/FK/indexes | CTAS / `CREATE OR REPLACE` is idiomatic | Use explicit `CREATE TABLE` when exact types/constraints matter |

**Rule of thumb:** Put strict `NOT NULL`, `PRIMARY KEY`, `FOREIGN KEY`, and `CHECK` constraints inside **OLTP schemas** to stop bad writes at the source; in **cloud warehouses**, declare PK/FK metadata for documentation and optimizer hints while validating actual uniqueness and integrity via automated pipeline tests.

## Key Takeaways

- **DDL** (`CREATE`, `ALTER`, `DROP`, `TRUNCATE`) manages table schemas and integrity rules rather than row data.
- `PRIMARY KEY` equals `UNIQUE` + `NOT NULL`; `UNIQUE` allows multiple `NULL`s by default, and `CHECK (cond)` passes `NULL`s unless paired with `NOT NULL`.
- `CREATE TABLE ... AS SELECT` (CTAS) copies rows and inferred types, **not** indexes, defaults, or PK/FK constraints.
- In OLTP engines, PK/FK/CHECK halt bad inserts immediately; in cloud warehouses, PK/FK are typically **`NOT ENFORCED`** and require pipeline quality tests.
- Always guard automated scripts with `IF EXISTS` / `IF NOT EXISTS` and use `ON DELETE CASCADE` sparingly on core business entities.
