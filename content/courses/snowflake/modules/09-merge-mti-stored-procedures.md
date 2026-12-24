---
id: sf-09-merge-mti-stored-procedures
moduleId: sf-mod-4
order: 3
title: MERGE Upserts, Multi-Table Inserts & Stored Procedures (SQL / Snowpark)
estimatedMinutes: 16
tags: [MERGE, Multi-Table Insert, Stored Procedures, Scripting, Snowpark]
---

## Incremental Upserts, Multi-Table Inserts, and Stored Procedures

Analytical pipelines do far more than read tables with `SELECT`. Every incremental ELT architecture relies on three core write and orchestration primitives:

- **`MERGE INTO`:** Applies atomic inserts, updates, and deletes from CDC batches.
- **Multi-Table Inserts (`INSERT ALL` / `INSERT FIRST`):** Splits one staging table into multiple normalized targets in a single scan.
- **Stored Procedures (SQL Scripting or Snowpark Python):** Wraps multi-step transactions, dynamic SQL, branching, and error handling inside Snowflake.

Understanding how Snowflake executes `MERGE` on immutable micro-partitions—and why duplicate source keys trigger nondeterministic merge failures—separates resilient pipelines from brittle scripts failing at 3:00 AM.

## Deterministic `MERGE INTO` & Micro-Partition Rewrite Costs

Snowflake's `MERGE INTO` compares a target table (`tgt`) against a source table or subquery (`src`) on a join predicate (`ON tgt.pk = src.pk`) and atomically executes `UPDATE`, `DELETE`, and/or `INSERT` clauses inside a single ACID transaction:

```diagram title="Deterministic MERGE Pattern from CDC Stream"
[Raw CDC Stream] ──▶ [Subquery: QUALIFY ROW_NUMBER() = 1] (<= 1 row/PK)
                            │
                            ▼
                [MERGE INTO target t USING src s ON t.pk = s.pk]
                 ├── MATCHED AND s.action = 'DELETE'  ──▶ DELETE
                 ├── MATCHED (active update)          ──▶ UPDATE SET ...
                 └── NOT MATCHED AND action <> 'DEL'  ──▶ INSERT ...
```

### Avoiding Nondeterministic Merge Failures

Why does `MERGE` fail with `Duplicate row detected during DML action`? By default, **`ERROR_ON_NONDETERMINISTIC_MERGE = TRUE`**.

If two `src` rows match the same `tgt` row—say `REC-1` as `'PENDING'` at `08:00` and `'PAID'` at `08:05`—Snowflake cannot tell which update wins and aborts the transaction cleanly.

### Operational Performance Rules

Two additional operational rules govern `MERGE` performance:

1. **Clause evaluation order:** Within `WHEN MATCHED`, Snowflake evaluates branches top-to-bottom and executes at most **one** matching branch per row—so always place `WHEN MATCHED AND src.metadata_action = 'DELETE' THEN DELETE` *before* your catch-all `WHEN MATCHED THEN UPDATE`.
2. **Micro-partition rewrite amplification:** Because micro-partitions are immutable (16 MB compressed), updating even **1 row** inside a 16 MB partition forces Snowflake to rewrite the entire 16 MB partition! Always add a partition-pruning filter on the `ON` clause when possible (e.g., `ON tgt.record_id = src.record_id AND tgt.event_date >= src.min_date`) so Snowflake doesn't scan and rewrite untouched history.

## Multi-Table Inserts: `INSERT ALL` vs. `INSERT FIRST`

When one staging extract needs to be split across multiple destination tables (for example, routing `COMPLETED`, `CANCELLED`, and `OPEN` orders—or splitting valid rows vs. quarantine error rows), running three separate `INSERT INTO ... SELECT ... WHERE` statements scans the staging table three times.

Snowflake's **Multi-Table Insert** scans the `SELECT` source **exactly once** and routes rows in parallel:

- **`INSERT FIRST`:** Evaluates `WHEN` conditions top-to-bottom and inserts each row into **only the first matching branch** (falling back to `ELSE` if provided). Ideal for mutually exclusive routing (e.g., status buckets or dead-letter quarantine).
- **`INSERT ALL`:** Evaluates **every** `WHEN` condition independently; a single source row can be inserted into **multiple** destination tables simultaneously. Also supports unconditional `INSERT ALL INTO tbl_a INTO tbl_b SELECT ...` to fan out identical rows to two targets in one scan.

## Stored Procedures: Snowflake Scripting (`SQL`) vs. Snowpark (`Python`)

Stored Procedures encapsulate procedural logic, loops, transactions (`BEGIN TRANSACTION ... COMMIT`), and `TRY/CATCH` (`EXCEPTION`) blocks inside schema-level callable objects (`CALL my_proc(...)`).

| Dimension | Snowflake Scripting (`LANGUAGE SQL`) | Snowpark Python (`LANGUAGE PYTHON`) |
|---|---|---|
| **Runtime** | Native Cloud Services + Virtual Warehouse SQL | Sandboxed Python VM inside Virtual Warehouse (`RUNTIME_VERSION = '3.11'`) |
| **Cold-Start Overhead** | Near zero (~milliseconds) | ~2–5 seconds to initialize Python environment & packages |
| **Best Use Case** | Multi-step DML orchestration, dynamic SQL (`EXECUTE IMMEDIATE`), `RESULT_SCAN` loops | Complex JSON/API shaping, DataFrame transformations, `scipy`/`scikit-learn` logic |
| **Execution Security** | **`EXECUTE AS OWNER`** (default) or **`EXECUTE AS CALLER`** | **`EXECUTE AS OWNER`** (default) or **`EXECUTE AS CALLER`** |

### `EXECUTE AS OWNER` vs. `EXECUTE AS CALLER`

Understanding **`EXECUTE AS OWNER` vs. `EXECUTE AS CALLER`** is critical for RBAC and debugging:

- **`EXECUTE AS OWNER` (default):** Runs using the **procedure creator's** role privileges. An analyst can call a procedure that writes to a restricted Gold table without holding `INSERT` rights on that table directly. However, caller-scoped session state (`USE WAREHOUSE`, `CURRENT_ROLE()`, or caller's `TEMP` tables) is restricted.
- **`EXECUTE AS CALLER`:** Runs using the **invoking user's** active role, warehouse, and session variables—necessary for admin automation procedures that inspect `SHOW` outputs or execute `ALTER WAREHOUSE` across objects the caller owns.

## Worked Examples

**Example 1: Basic — deterministic `MERGE` from a deduplicated CDC stream**

First, run the deduplication query on `cdc_orders_stream` from `cdc_events` to verify that **at most 1 row per `record_id`** enters the `USING` clause:

```sql runnable="snowflake" dataset="cdc_events"
SELECT
  record_id,
  customer_id,
  status,
  amount,
  metadata_action
FROM cdc_orders_stream
QUALIFY ROW_NUMBER() OVER (
  PARTITION BY record_id
  ORDER BY updated_at DESC, IFF(metadata_action = 'INSERT', 1, 0) DESC
) = 1
ORDER BY record_id;
```

**Expected output:**

| record_id | customer_id | status | amount | metadata_action |
|---|---|---|---|---|
| REC-1 | C-10 | PAID | 135.0 | INSERT |
| REC-2 | C-20 | PAID | 500.0 | DELETE |
| REC-3 | C-30 | PAID | 210.0 | INSERT |
| REC-4 | C-10 | REFUNDED | 45.0 | INSERT |

Now wrap that exact deduplicated query inside Snowflake's `MERGE INTO`:

```sql reference="Snowflake MERGE SQL"
MERGE INTO ANALYTICS_DB.SILVER.ORDERS tgt
USING (
  SELECT record_id, customer_id, status, amount, metadata_action
  FROM ANALYTICS_DB.RAW.CDC_ORDERS_STREAM
  QUALIFY ROW_NUMBER() OVER (
    PARTITION BY record_id
    ORDER BY updated_at DESC, IFF(metadata_action = 'INSERT', 1, 0) DESC
  ) = 1
) src
ON tgt.record_id = src.record_id
WHEN MATCHED AND src.metadata_action = 'DELETE' THEN DELETE
WHEN MATCHED THEN UPDATE SET
  tgt.customer_id = src.customer_id,
  tgt.status = src.status,
  tgt.amount = src.amount
WHEN NOT MATCHED AND src.metadata_action <> 'DELETE' THEN
  INSERT (record_id, customer_id, status, amount)
  VALUES (src.record_id, src.customer_id, src.status, src.amount);
```

**Step-by-step trace:**
1. The `USING` subquery collapses all 7 stream rows down to 4 unique `record_id` keys (`REC-1`..`REC-4`), preventing `Duplicate row detected during DML action`.
2. When `REC-1` matches an existing target row, its `metadata_action` is `'INSERT'` (not `'DELETE'`), so it skips branch 1 and executes branch 2 (`UPDATE SET ...`), updating `amount` to `135.0`.
3. When `REC-2` matches an existing target row, branch 1 (`src.metadata_action = 'DELETE'`) fires and deletes `REC-2` from `ORDERS`.
4. If `REC-2` did *not* already exist in `ORDERS` (`NOT MATCHED`), the guard `AND src.metadata_action <> 'DELETE'` ensures we never insert a deleted tombstone into the target table.

**Example 2: Practical — Multi-Table Insert (`INSERT FIRST` vs. `INSERT ALL`) routing**

```sql reference="Snowflake Multi-Table Insert"
INSERT FIRST
  WHEN total_usd < 0 OR order_id IS NULL THEN
    INTO ANALYTICS_DB.RAW.ORDERS_QUARANTINE (order_id, total_usd, reason)
    VALUES (order_id, total_usd, 'INVALID_ORDER')
  WHEN status = 'COMPLETED' THEN
    INTO ANALYTICS_DB.SILVER.COMPLETED_ORDERS (order_id, amount)
    VALUES (order_id, total_usd)
  WHEN status = 'CANCELLED' THEN
    INTO ANALYTICS_DB.SILVER.CANCELLED_ORDERS (order_id, amount)
    VALUES (order_id, total_usd)
  ELSE
    INTO ANALYTICS_DB.SILVER.OPEN_ORDERS (order_id, amount)
    VALUES (order_id, total_usd)
SELECT order_id, status, total_usd
FROM ANALYTICS_DB.RAW.STAGING_ORDERS;
```

**Step-by-step trace:**
1. Snowflake scans `ANALYTICS_DB.RAW.STAGING_ORDERS` **once**.
2. Suppose a row has `status = 'COMPLETED'` and `total_usd = -50.00`. Because `INSERT FIRST` stops at the first matching `WHEN`, it routes that bad record to `ORDERS_QUARANTINE` and **does not** insert it into `COMPLETED_ORDERS`.
3. If you instead wanted a valid `COMPLETED` order to land in *both* `COMPLETED_ORDERS` and an `AUDIT_LOG` table, switch `INSERT FIRST` to `INSERT ALL`.

**Example 3: Edge case — Snowflake Scripting Stored Procedure with explicit transaction & exception handling**

```sql reference="Snowflake Scripting Stored Procedure"
CREATE OR REPLACE PROCEDURE ANALYTICS_DB.OPS.SP_REFRESH_DAILY_ORDERS(p_date DATE)
RETURNS VARCHAR
LANGUAGE SQL
EXECUTE AS CALLER
AS
$$
BEGIN
  BEGIN TRANSACTION;
    DELETE FROM ANALYTICS_DB.GOLD.DAILY_SUMMARY WHERE order_date = :p_date;
    INSERT INTO ANALYTICS_DB.GOLD.DAILY_SUMMARY (order_date, order_cnt, total_amt)
    SELECT CAST(updated_at AS DATE), COUNT(*), SUM(amount)
    FROM ANALYTICS_DB.SILVER.ORDERS
    WHERE CAST(updated_at AS DATE) = :p_date
    GROUP BY 1;
  COMMIT;
  RETURN 'SUCCESS: Refreshed ' || :p_date::VARCHAR;
EXCEPTION
  WHEN OTHER THEN
    ROLLBACK;
    RETURN 'FAILED (' || SQLCODE || '): ' || SQLERRM;
END;
$$;
```

**Step-by-step trace:**
1. Wrapping `DELETE` + `INSERT` inside `BEGIN TRANSACTION ... COMMIT` makes the daily partition swap **atomic**—dashboards querying `DAILY_SUMMARY` mid-run never see zero rows for `p_date` between the `DELETE` and `INSERT`.
2. Notice the colon prefix (`:p_date`) required to bind SQL variables inside Snowflake Scripting statements.
3. If the `INSERT` fails (e.g., division by zero or permissions error), execution jumps to `EXCEPTION WHEN OTHER`, rolls back the `DELETE` cleanly via `ROLLBACK`, and surfaces `SQLCODE` + `SQLERRM` to the caller.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Running `MERGE INTO tgt USING raw_stream` directly without deduplicating `raw_stream`, or flipping `ALTER SESSION SET ERROR_ON_NONDETERMINISTIC_MERGE = FALSE` to "make the error go away."
- ✅ **Right:** Always deduplicate the `USING` source to **at most 1 row per join key** with `QUALIFY ROW_NUMBER() = 1`, and keep `ERROR_ON_NONDETERMINISTIC_MERGE = TRUE` so data-quality duplicates fail loudly.
- ❌ **Wrong:** Omitting `AND src.metadata_action <> 'DELETE'` from `WHEN NOT MATCHED` in a CDC `MERGE`—causing a record that was created and deleted within the same micro-batch to be inserted as an active row!
- ✅ **Right:** Guard `WHEN NOT MATCHED AND src.metadata_action <> 'DELETE' THEN INSERT ...` and place `WHEN MATCHED AND src.metadata_action = 'DELETE' THEN DELETE` before `UPDATE`.
- ❌ **Wrong:** Writing a `MERGE` on a 10 TB partitioned table with `ON tgt.id = src.id` without a date/partition filter when `src` only touches the last 2 days—forcing Snowflake to scan far more micro-partitions than necessary.
- ✅ **Right:** Include partition pruning hints in the `ON` clause (e.g., `AND tgt.order_date >= DATEADD(day, -2, CURRENT_DATE())`) whenever business rules bound late arrivals.

## When to Use & Comparisons

| Pattern | Atomicity & Scan Profile | Strengths | Limitations |
|---|---|---|---|
| **`MERGE INTO`** | Single atomic ACID DML; scans matching partitions | Handles inserts, updates, and deletes in one statement | Fails on duplicate source keys; rewrites touched 16 MB micro-partitions |
| **`DELETE + INSERT` (in TX)** | Atomic inside `BEGIN TRANSACTION ... COMMIT` | Often faster & simpler than `MERGE` when replacing whole date partitions | Rewrites entire target partitions even for unchanged rows |
| **`INSERT ALL / FIRST`** | Single scan of `SELECT` feeding `N` target tables | Cuts read I/O by `N`x for multi-target routing & quarantine splits | Insert-only (no `UPDATE` or `DELETE` support) |
| **SQL vs. Python Stored Proc** | Multi-statement orchestration + `EXCEPTION` handling | SQL Scripting has zero startup overhead; Snowpark Python unlocks DataFrames & Python libs | Not a replacement for declarative **Dynamic Tables** when simple incremental SQL transforms suffice |

## Key Takeaways

- Always deduplicate the `USING` source of a `MERGE` to **1 row per join key** via `QUALIFY ROW_NUMBER() = 1`; never disable `ERROR_ON_NONDETERMINISTIC_MERGE`.
- Place `WHEN MATCHED AND action = 'DELETE' THEN DELETE` before `UPDATE`, and guard `WHEN NOT MATCHED AND action <> 'DELETE'` to handle CDC tombstones safely.
- `INSERT FIRST` routes each row to the first matching `WHEN` target, while `INSERT ALL` evaluates every `WHEN` branch—both scan the source query **only once**.
- Wrap multi-step `DELETE` + `INSERT` patterns inside `BEGIN TRANSACTION ... COMMIT` with `EXCEPTION ... ROLLBACK` inside Snowflake Scripting Stored Procedures.
- Stored procedures default to `EXECUTE AS OWNER`; switch to `EXECUTE AS CALLER` when caller privileges, session context, or `SHOW`/`RESULT_SCAN` introspection are required.
