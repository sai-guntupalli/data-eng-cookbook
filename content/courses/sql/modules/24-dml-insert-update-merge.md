---
id: sql-24-dml-insert-update-merge
moduleId: mod-8
order: 2
title: DML: INSERT, UPDATE, DELETE & MERGE (Upserts)
estimatedMinutes: 14
tags: [DML, INSERT, UPDATE, DELETE, MERGE, Upsert, Idempotency]
linkedChallengeIds: [sql-ch-25, sql-ch-26]
---

## Idempotent Table Mutations and Atomic Upserts with DML

### Mutating State with INSERT, UPDATE, DELETE, and MERGE

Tables are not static snapshots—orders get fulfilled, user subscriptions upgrade from `'free'` to `'pro'`, GDPR requests erase records, and hourly Change Data Capture (CDC) streams replay mutations from operational databases into your data warehouse. **Data Manipulation Language (DML)** covers the four statements that change row contents: `INSERT`, `UPDATE`, `DELETE`, and **`MERGE`** (atomic upserts).

### Retry Idempotency and Upsert Discipline

In production data engineering, the golden rule of DML is **idempotency**: if an orchestrator (Airflow, Dagster) retries a failed task three times on the exact same batch of events, the final table must look identical to running it once—zero duplicate rows, zero resurrected deletes, and zero double-counted balances.

Mastering `MERGE` semantics—especially source deduplication, tombstone delete handling, and knowing when `DELETE + INSERT` partition overwrite beats `MERGE`—separates brittle pipelines from rock-solid ones.

## `INSERT`, `UPDATE`, and `DELETE` Mechanics

| DML Statement | What It Does | Safe Engineering Habit | Subtle Edge Case |
|---|---|---|---|
| `INSERT INTO t (c1, c2) VALUES ...` | Appends literal rows or `SELECT` results | **Always list column names explicitly** | Omitting column list silently breaks or swaps columns after `ALTER TABLE ADD COLUMN`! |
| `UPDATE t SET c1 = v1 WHERE cond` | Modifies matching rows in place (or creates new MVCC row versions) | Preview affected rows with `SELECT ... WHERE cond` first | Missing `WHERE` overwrites **every row** in the table! |
| `DELETE FROM t WHERE cond` | Removes matching rows | Wrap multi-step `DELETE + INSERT` in `BEGIN ... COMMIT` | In Postgres/Iceberg/Delta, heavy `DELETE`s leave dead row versions until `VACUUM`/compaction |
| `TRUNCATE TABLE t` | Drops all data pages rapidly | Only for full staging resets | Cannot take a `WHERE` clause; not transactional in every engine |

## How `MERGE` (Upsert) Matches Target and Source

`MERGE INTO target AS tgt USING source AS src ON <join_key>` performs a single-pass outer join between `target` and `source` and executes branches based on match status:

```diagram title="MERGE (Upsert) Branching Decision Flow"
[Source Batch (MUST be deduplicated to <= 1 row per target key!)]
       │
       ├── Key matches Target row? (WHEN MATCHED)
       │      ├── AND src.op = 'd' (tombstone) ──▶ DELETE target row
       │      └── AND src.op IN ('c','u')      ──▶ UPDATE target columns
       │
       └── Key NOT in Target? (WHEN NOT MATCHED [BY TARGET])
              └── AND src.op <> 'd'            ──▶ INSERT new row
```

Notice the strict **cardinality rule** of ANSI `MERGE`:
- Multiple `source` rows may **never** match the same `target` row! If two source rows match one target row (for instance, two `'u'` updates for `account_id = 1` in the same hourly CDC batch), ANSI SQL cannot know which update wins—so Snowflake, DuckDB, PostgreSQL 15+, and Delta Lake abort with a `Cardinality violation / MERGE matched multiple source rows` error!
- Therefore, your `USING (...)` subquery should **always deduplicate** the incoming batch down to `1` row per target primary key (`QUALIFY ROW_NUMBER() OVER (PARTITION BY pk ORDER BY ts DESC, lsn DESC) = 1`) before `MERGE` runs.

## Dialect Variations: `MERGE` vs. `ON CONFLICT` vs. `DELETE + INSERT`

| Engine | Native Upsert Syntax | Full-Partition Refresh Alternative |
|---|---|---|
| **PostgreSQL 15+ / DuckDB / Snowflake / BigQuery / Spark Delta** | Standard `MERGE INTO ... USING ... ON ...` | `BEGIN; DELETE FROM tgt WHERE dt = ...; INSERT INTO tgt ...; COMMIT;` |
| **PostgreSQL `< 15` / SQLite / DuckDB** | `INSERT INTO ... ON CONFLICT (pk) DO UPDATE SET ...` | `INSERT ... ON CONFLICT DO NOTHING` for append-only dedup |
| **MySQL** | `INSERT INTO ... ON DUPLICATE KEY UPDATE ...` | `REPLACE INTO` (caution: deletes and re-inserts, firing triggers!) |

Notice a key optimization in cloud warehouses (Snowflake, BigQuery, Iceberg/Delta): `MERGE` must rewrite every micro-partition/Parquet file touched by *any* matched row! If 90% of rows in yesterday's partition changed, **partition overwrite (`DELETE WHERE dt = ...` + `INSERT` inside a transaction)** or `INSERT OVERWRITE` is often faster and cheaper than row-level `MERGE`.

## Worked Examples

**Example 1: Basic — `INSERT`, `UPDATE`, and `DELETE` on an inventory table**

Create an `inventory` table with 3 SKUs, restock `'A'` by `+15`, and remove `'discontinued'` SKU `'C'`:

```sql runnable="sql"
CREATE TABLE inventory (sku VARCHAR PRIMARY KEY, stock INT, status VARCHAR);
INSERT INTO inventory (sku, stock, status) VALUES
  ('A', 10, 'active'),
  ('B', 25, 'active'),
  ('C', 0, 'discontinued');

UPDATE inventory
SET stock = stock + 15
WHERE sku = 'A';

DELETE FROM inventory
WHERE status = 'discontinued';

SELECT sku, stock, status
FROM inventory
ORDER BY sku;
```

**Expected Output:**

| `sku` | `stock` | `status` |
|---|---|---|
| `A` | `25` | `active` |
| `B` | `25` | `active` |

**Step-by-step trace:**
1. `INSERT INTO inventory (sku, stock, status)` inserts 3 rows: `('A', 10, 'active')`, `('B', 25, 'active')`, and `('C', 0, 'discontinued')`.
2. `UPDATE inventory SET stock = stock + 15 WHERE sku = 'A'` matches only row `'A'` and updates `10 -> 25`; `'B'` and `'C'` are untouched.
3. `DELETE FROM inventory WHERE status = 'discontinued'` deletes `'C'`, leaving `'A'` (`25`) and `'B'` (`25`).

**Example 2: Practical pipeline case — idempotent `MERGE` with CDC creates, updates & tombstones**

Suppose `dim_accounts` currently holds `(1, 'free')` and `(2, 'pro')`, and `cdc_batch` delivers three events:

| `account_id` | `plan` | `op` | Meaning |
|---|---|---|---|
| `1` | `'pro'` | `'u'` | Update existing account `1` |
| `2` | `'pro'` | `'d'` | Tombstone delete existing account `2` |
| `3` | `'enterprise'` | `'c'` | Create new account `3` |

Execute the atomic `MERGE` and inspect `dim_accounts`:

```sql runnable="sql"
CREATE TABLE dim_accounts (account_id INT PRIMARY KEY, plan VARCHAR);
INSERT INTO dim_accounts VALUES (1, 'free'), (2, 'pro');

CREATE TABLE cdc_batch (account_id INT, plan VARCHAR, op VARCHAR);
INSERT INTO cdc_batch VALUES
  (1, 'pro', 'u'),
  (2, 'pro', 'd'),
  (3, 'enterprise', 'c');

MERGE INTO dim_accounts AS tgt
USING cdc_batch AS src
  ON tgt.account_id = src.account_id
WHEN MATCHED AND src.op = 'd' THEN DELETE
WHEN MATCHED THEN UPDATE SET plan = src.plan
WHEN NOT MATCHED AND src.op <> 'd' THEN INSERT (account_id, plan) VALUES (src.account_id, src.plan);

SELECT account_id, plan
FROM dim_accounts
ORDER BY account_id;
```

**Expected Output:**

| `account_id` | `plan` |
|---|---|
| `1` | `pro` |
| `3` | `enterprise` |

**Step-by-step trace:**
1. **`account_id = 1` (`'u'`):** Matches `(1, 'free')` in `dim_accounts`. Branch 1 (`src.op = 'd'`) is `FALSE`; Branch 2 (`WHEN MATCHED`) fires and updates `plan` to `'pro'`.
2. **`account_id = 2` (`'d'`):** Matches `(2, 'pro')` in `dim_accounts`. Branch 1 (`src.op = 'd'`) is `TRUE` (note: clauses evaluate top-to-bottom—first match wins!), so row `2` is deleted.
3. **`account_id = 3` (`'c'`):** Does not match `dim_accounts`. `WHEN NOT MATCHED AND src.op <> 'd'` is `TRUE`, inserting `(3, 'enterprise')`.
4. **Idempotency check:** Suppose `cdc_batch` also carried `(4, 'free', 'd')` (created and deleted before the snapshot), or suppose the pipeline crashes and retries this `MERGE` a second time. Because of `AND src.op <> 'd'`, ID `4` is never inserted, and re-running the `MERGE` yields the exact same `(1, 'pro'), (3, 'enterprise')` result!

**Example 3: Edge case — why duplicate source keys break `MERGE` (and how to guard `USING`)**

If `cdc_batch` contains *two* rows for `account_id = 1` (e.g., an `'u'` at 10:00 and another `'u'` at 10:05), `MERGE` cannot decide which one wins and throws a **non-deterministic / duplicate match error** in Snowflake, DuckDB, Spark Delta, and Postgres! Always deduplicate your staging `USING` subquery with `QUALIFY ROW_NUMBER() OVER (PARTITION BY id ORDER BY ts DESC, lsn DESC) = 1` before merging.

*(Bonus edge case: In `MERGE`, also beware `NULL` join keys! Because `tgt.id = src.id` evaluates to `UNKNOWN` when `id IS NULL`, two `NULL`-keyed rows never match—putting them straight into `WHEN NOT MATCHED` and creating duplicate `NULL`-key rows on every retry unless filtered or joined with `IS NOT DISTINCT FROM`!)*

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Running `UPDATE` or `DELETE` without `WHERE` (or testing `WHERE` directly in `DELETE`), or writing `INSERT INTO dim_users SELECT * FROM staging_users` without listing column names.
- ✅ **Right:** Always run `SELECT * FROM t WHERE <cond>` to verify the target row count before executing `UPDATE`/`DELETE`, wrap mutations in `BEGIN ... COMMIT` when interactive, and list target columns explicitly in `INSERT INTO t (c1, c2)`.

- ❌ **Wrong:** Feeding a raw un-deduplicated CDC staging table straight into `MERGE INTO ... USING raw_cdc`—fails with a duplicate-match runtime error whenever two changes arrive for one key in the same batch!
- ✅ **Right:** Wrap `USING (...)` in a subquery/CTE that deduplicates to at most **1 row per target key** (`QUALIFY ROW_NUMBER() OVER (PARTITION BY id ORDER BY ts DESC, lsn DESC) = 1`).

- ❌ **Wrong:** Writing `WHEN NOT MATCHED THEN INSERT ...` without checking `AND src.op <> 'd'`—if an account was created and deleted within the same unseen window, the tombstone `'d'` event misses `tgt` and inserts a deleted "zombie" row!
- ✅ **Right:** Always guard `WHEN NOT MATCHED AND src.op <> 'd' THEN INSERT ...` (and check `src.op = 'd'` *before* `UPDATE` in `WHEN MATCHED`).

- ❌ **Wrong:** Joining `MERGE ... ON tgt.key = src.key` on nullable keys without `IS NOT DISTINCT FROM` or filtering `key IS NOT NULL`, causing `NULL` keys to insert duplicates on every pipeline run.
- ✅ **Right:** Enforce non-null merge keys (`WHERE src.key IS NOT NULL`) or match with `IS NOT DISTINCT FROM` when `NULL` is an intentional single sentinel key.

## When to Use & Comparisons

| DML Pattern | Best For | Idempotent on Retry? | Warehouse File/Write Cost |
|---|---|---|---|
| **`INSERT INTO ... SELECT`** | Immutable append-only logs | **No** (creates duplicates unless guarded) | Cheap (writes new files only) |
| **`DELETE WHERE dt = X` + `INSERT` (in transaction)** | Daily/hourly partition refreshes | **Yes** | Fast when >10–20% of partition rows change |
| **`MERGE INTO` (with deduped `USING`)** | Sparse row-level updates/deletes (CDC, SCD1/SCD2) | **Yes** (with `op <> 'd'` guard & dedup) | Optimal when `< 5%` of micro-partitions/files are touched |
| **`UPDATE ... FROM` (join update)** | Bulk backfilling one new column across existing rows | Yes (deterministic assignment) | Rewrites touched pages/files |
| **`TRUNCATE TABLE`** | Wiping staging tables before reload | Yes | Near-instant metadata drop |

**Rule of thumb:** Use **`MERGE`** for sparse CDC/upserts touching a small fraction of a massive table (always deduplicating `USING` first!), and use **transactional `DELETE + INSERT` (partition overwrite)** when replacing an entire date partition or recalculating >20% of rows in a batch.

## Key Takeaways

- Always list columns explicitly in `INSERT INTO table (c1, c2)` and preview `WHERE` clauses with `SELECT` before running `UPDATE` or `DELETE`.
- **`MERGE`** handles `UPDATE`, `DELETE`, and `INSERT` atomically in a single pass, making incremental CDC pipelines **idempotent**.
- Always deduplicate the `USING` source to **at most 1 row per target key** before `MERGE`, or the database will throw a cardinality error.
- Put `WHEN MATCHED AND src.op = 'd' THEN DELETE` **above** `WHEN MATCHED THEN UPDATE`, and guard `WHEN NOT MATCHED AND src.op <> 'd'` so tombstones never resurrect deleted rows.
- For whole-day analytical table refreshes, transactional `DELETE + INSERT` (partition overwrite) is often simpler and faster than `MERGE`.
