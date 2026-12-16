---
id: sf-11-productivity-system-commands
moduleId: sf-mod-5
order: 2
title: Productivity & System Commands (RESULT_SCAN, LAST_QUERY_ID, GENERATOR, CLONE, UNDROP, SYSTEM$)
estimatedMinutes: 16
tags: [Reference, RESULT_SCAN, LAST_QUERY_ID, GENERATOR, CLONE, UNDROP, SYSTEM$]
---

## Operational Metadata Functions, Instant Recovery, and `SYSTEM$` Diagnostics

Everyday Snowflake engineering involves far more than `SELECT` and `INSERT`. You frequently need to filter the output of `SHOW WAREHOUSES` or `SHOW GRANTS` using SQL, build a 365-day calendar spine without reading a physical table, clone a 10 TB production database into a dev sandbox in two seconds, recover an accidentally dropped schema, or verify micro-partition clustering health without spinning up an `XLARGE` warehouse.

Snowflake solves all of these operational tasks through a specialized layer of **metadata table functions, DDL instant-recovery commands, and `SYSTEM$` diagnostic functions**. Mastering these 12+ commands eliminates fragile Python wrapper scripts, saves thousands of compute credits by keeping metadata checks on Cloud Services, and gives you instant surgical recovery during production incidents.

## Metadata Post-Processing: `SHOW`, `DESCRIBE`, `LAST_QUERY_ID` & `RESULT_SCAN`

Commands like `SHOW WAREHOUSES`, `SHOW TABLES`, `SHOW GRANTS TO ROLE`, and `DESCRIBE TABLE` execute purely on the **Cloud Services layer** (0 Virtual Warehouse credits!), returning results in under a second. However, `SHOW` commands only support simple `LIKE '...'` pattern matching—you cannot write `SHOW WAREHOUSES WHERE auto_suspend > 300`.

```diagram title="Chaining SHOW + LAST_QUERY_ID + RESULT_SCAN"
[1. SHOW WAREHOUSES;] ──▶ Cloud Services -> 24h Result Cache (UUID)
         │
         ▼
[2. SELECT "name", "size" FROM TABLE(RESULT_SCAN(LAST_QUERY_ID()))]
    Reads cached UUID as a SQL table -> full WHERE / JOIN / GROUP BY!
```

| Command / Function | Signature & Behavior | Crucial Edge Cases & Rules |
|---|---|---|
| `SHOW` / `DESCRIBE` | `SHOW <objects> [LIKE 'pat'] [IN ...]` / `DESC TABLE tbl` | Runs on metadata (no WH needed). Output columns are **lowercase**! |
| `LAST_QUERY_ID` | `LAST_QUERY_ID([index])` | Returns UUID of the last statement in your **current session** (`-1` default, `-2` for second-last, `1` for first query in session) |
| `RESULT_SCAN` | `TABLE(RESULT_SCAN(query_id))` | Turns any cached query result (within **24 hours**, same user/role rules) into a SQL-queryable table. Remember: `SHOW`/`DESC` column names **must be double-quoted lowercase** (`"name"`, `"auto_suspend"`)! |

## Synthetic Generation & Standalone Flattening: `GENERATOR` & `TABLE(FLATTEN)`

| Function | Signature & Behavior | Crucial Edge Cases & Rules |
|---|---|---|
| `GENERATOR` | `TABLE(GENERATOR(ROWCOUNT => N \| TIMELIMIT => S))` | Synthesizes `N` rows (or rows for `S` seconds) in memory with zero storage reads. Combine with `SEQ4()`/`SEQ8()` (sequences), `UNIFORM(min, max, RANDOM())`, or `NORMAL(mean, sd, RANDOM())`. **Caveat:** `SEQ4()` is **NOT guaranteed gap-free** across parallel worker threads—use `ROW_NUMBER() OVER (ORDER BY SEQ4()) - 1` when contiguous `0..N-1` offsets are required! |
| `TABLE(FLATTEN)` | `TABLE(FLATTEN(INPUT => expr [, OUTER => TRUE]))` | Standalone table function form (no `LATERAL` keyword) for exploding a scalar `PARSE_JSON(...)` literal, SQL variable, or single array expression |

## Instant Zero-Copy `CLONE` & `UNDROP`

Because Snowflake tracks tables as immutable lists of micro-partition pointers in Cloud Services metadata, copying or restoring entire databases happens at the metadata layer in seconds:

- **`CLONE` (`CREATE TABLE/SCHEMA/DATABASE dst CLONE src [AT | BEFORE (...)];`):** Creates an independent writable snapshot sharing the exact same underlying micro-partitions (**0 bytes of additional storage** until either source or clone modifies rows). Combining `CLONE` with Time Travel (`CLONE prod_db AT (OFFSET => -3600)`) lets you spin up a historical dev replica from 1 hour ago in seconds! Note: **internal stages and sequences/streams** have special clone rules (streams clone at current offset; external tables and temporary tables cannot be cloned into permanent targets).
- **`UNDROP` (`UNDROP TABLE / SCHEMA / DATABASE name;`):** Instantly restores a dropped object as long as its Time Travel retention window hasn't expired. **Collision edge case:** if you dropped `ORDERS` and then created a brand-new `ORDERS` table, `UNDROP TABLE ORDERS` fails with `Object 'ORDERS' already exists`—simply `ALTER TABLE ORDERS RENAME TO ORDERS_NEW;` first, then run `UNDROP TABLE ORDERS;`!

## Essential `SYSTEM$` Diagnostic & Pipeline Control Functions

| `SYSTEM$` Function | Signature | What It Returns & Production Purpose |
|---|---|---|
| `SYSTEM$CLUSTERING_INFORMATION` | `SELECT SYSTEM$CLUSTERING_INFORMATION('tbl', '(col1, col2)');` | Metadata-only JSON reporting `average_depth`, `average_overlaps`, and partition depth histogram (**0 WH credits**). Ideal `average_depth` is close to `1.0` |
| `SYSTEM$STREAM_HAS_DATA` | `SYSTEM$STREAM_HAS_DATA('my_stream')` | Returns `TRUE` or `FALSE` from metadata. Place in `CREATE TASK ... WHEN SYSTEM$STREAM_HAS_DATA('s')` so scheduled Tasks skip empty intervals with **zero warehouse spin-up** |
| `SYSTEM$EXPLAIN_PLAN_JSON` | `SELECT SYSTEM$EXPLAIN_PLAN_JSON('SELECT ...');` | Compiles query plan without executing it; inspects join strategy and `partitionsTotal` vs. `partitionsAssigned` pruning |
| `SYSTEM$PIPE_STATUS` | `SELECT SYSTEM$PIPE_STATUS('my_pipe');` | Live JSON of Snowpipe `executionState`, `pendingFileCount`, and last error—zero `ACCOUNT_USAGE` lag |
| `SYSTEM$TASK_DEPENDENTS_ENABLE` | `SELECT SYSTEM$TASK_DEPENDENTS_ENABLE('root_task');` | Recursively resumes every child task in a DAG (since newly created/altered tasks default to `SUSPENDED`) |

## Worked Examples

**Example 1: Basic — filtering `SHOW WAREHOUSES` output with `RESULT_SCAN(LAST_QUERY_ID())`**

```sql reference="Snowflake Productivity SQL"
SHOW WAREHOUSES;

SELECT
  "name" AS warehouse_name,
  "size" AS wh_size,
  "auto_suspend",
  "state",
  "scaling_policy"
FROM TABLE(RESULT_SCAN(LAST_QUERY_ID()))
WHERE "auto_suspend" > 300
   OR "auto_suspend" IS NULL
ORDER BY "name";
```

**Step-by-step trace:**
1. `SHOW WAREHOUSES;` runs on Cloud Services metadata (`0` warehouse credits) and produces a result set identified by a query UUID.
2. `LAST_QUERY_ID()` returns that exact UUID (`-1` default).
3. `TABLE(RESULT_SCAN(...))` exposes the cached metadata rows as a relational table; quoting lowercase columns (`"name"`, `"auto_suspend"`) prevents Snowflake from folding identifiers to uppercase `"NAME"`.
4. `WHERE "auto_suspend" > 300 OR "auto_suspend" IS NULL` catches every warehouse with dangerously long (or disabled!) auto-suspend timeouts in one FinOps audit query.

**Example 2: Practical — building a gap-free date spine with `GENERATOR`, checking `SYSTEM$CLUSTERING_INFORMATION`, and auditing Task skip gating**

```sql reference="Snowflake System Commands"
-- 1. Gap-free 7-day calendar spine using ROW_NUMBER() over GENERATOR (0 table reads!)
SELECT
  ROW_NUMBER() OVER (ORDER BY SEQ4()) - 1 AS day_offset,
  DATEADD(day, ROW_NUMBER() OVER (ORDER BY SEQ4()) - 1, DATE '2026-03-01') AS calendar_date,
  UNIFORM(100, 999, RANDOM()) AS synthetic_sample_val
FROM TABLE(GENERATOR(ROWCOUNT => 7))
ORDER BY calendar_date;

-- 2. Inspect micro-partition overlap and depth (metadata-only, 0 WH credits)
SELECT SYSTEM$CLUSTERING_INFORMATION('ANALYTICS_DB.SILVER.FACT_ORDERS', '(order_date)');

-- 3. Zero-copy clone from 1 hour ago + UNDROP recovery
CREATE DATABASE ANALYTICS_DEV CLONE ANALYTICS_DB AT (OFFSET => -3600);
UNDROP SCHEMA ANALYTICS_DB.GOLD;
```

And look at this runnable audit query over `task_runs` from `pipeline_jobs`, illustrating why `WHEN SYSTEM$STREAM_HAS_DATA(...)` prevents wasted Virtual Warehouse spin-ups on empty intervals:

*(Uses preloaded table `task_runs` — click **View Setup** to inspect the full input data.)*

```sql runnable="snowflake" dataset="pipeline_jobs"
SELECT
  task_name,
  compute_mode,
  state,
  duration_sec,
  IFF(state = 'FAILED', 'ALERT_ONCALL', 'OK') AS status_flag
FROM task_runs
ORDER BY scheduled_time, task_name;
```

**Expected output:**

| task_name | compute_mode | state | duration_sec | status_flag |
|---|---|---|---|---|
| EXTRACT_RAW_TASK | SERVERLESS | SUCCEEDED | 18 | OK |
| DEDUP_SILVER_TASK | USER_MANAGED | SUCCEEDED | 42 | OK |
| AGG_GOLD_TASK | USER_MANAGED | FAILED | 12 | ALERT_ONCALL |
| EXTRACT_RAW_TASK | SERVERLESS | SUCCEEDED | 16 | OK |

**Step-by-step trace:**
1. Notice `DEDUP_SILVER_TASK` and `AGG_GOLD_TASK` run on `USER_MANAGED` warehouse compute (each wake-up incurs the 60-second minimum billing floor!).
2. Adding `WHEN SYSTEM$STREAM_HAS_DATA('RAW_ORDERS_STREAM')` to the task definition causes Cloud Services to evaluate the stream metadata offset **before** resuming the warehouse—skipping intervals with zero new rows at **$0 compute cost**.
3. `AGG_GOLD_TASK` failed in `12` seconds (`status_flag = 'ALERT_ONCALL'`); checking `TASK_HISTORY` or `RESULT_SCAN` isolates the failing SQL immediately.

**Example 3: Edge case — `RESULT_SCAN` quoted casing & `UNDROP` name collision**

1. **Unquoted column bug:** Writing `SELECT name FROM TABLE(RESULT_SCAN(LAST_QUERY_ID()))` after `SHOW TABLES` fails with `SQL compilation error: invalid identifier 'NAME'` because Snowflake folds unquoted `name` to `NAME`, whereas `SHOW` emits lowercase `"name"`.
2. **24-hour expiration & `LAST_QUERY_ID(-2)`:** If you run an intermediate `SELECT 1;` between `SHOW TABLES;` and `RESULT_SCAN(...)`, `LAST_QUERY_ID()` points to `SELECT 1;`—use `LAST_QUERY_ID(-2)` or save the UUID into a Snowflake Scripting variable (`LET qid VARCHAR := LAST_QUERY_ID();`).

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Writing `SELECT name, bytes FROM TABLE(RESULT_SCAN(LAST_QUERY_ID()))` after `SHOW TABLES`, or using bare `SEQ4()` from `GENERATOR(ROWCOUNT => 1000)` assuming `SEQ4()` never skips numbers.
- ✅ **Right:** Double-quote lowercase `SHOW`/`DESC` columns (`"name"`, `"bytes"`), and wrap `GENERATOR` with `ROW_NUMBER() OVER (ORDER BY SEQ4()) - 1` whenever contiguous sequences are required.
- ❌ **Wrong:** Running `SELECT COUNT(DISTINCT order_date), MIN(...), MAX(...)` across a 20 TB table on an `XLARGE` warehouse just to check if clustering deteriorated.
- ✅ **Right:** Call metadata-only `SELECT SYSTEM$CLUSTERING_INFORMATION('tbl', '(order_date)');` for instant depth/overlap JSON at **$0 Virtual Warehouse cost**.
- ❌ **Wrong:** Scheduling a Task every 5 minutes without a `WHEN SYSTEM$STREAM_HAS_DATA(...)` guard—waking up a `MEDIUM` warehouse 288 times a day just to execute a `MERGE` over 0 new rows.
- ✅ **Right:** Always gate stream-driven Tasks with `WHEN SYSTEM$STREAM_HAS_DATA('my_stream')` so Cloud Services skips empty runs cleanly.

## When to Use & Comparisons

| Operational Need | Exact Snowflake Command | Compute Cost |
|---|---|---|
| Filter/aggregate `SHOW` or `DESC` output in SQL | `SHOW ...` + `TABLE(RESULT_SCAN(LAST_QUERY_ID()))` | **0 WH credits** (metadata + 24h result cache) |
| Generate synthetic test rows or date spines | `TABLE(GENERATOR(ROWCOUNT => N))` + `ROW_NUMBER()` | Negligible CPU-seconds (0 storage reads) |
| Instant sandbox copy from prod (current or past) | `CREATE DATABASE dev CLONE prod [AT (...)]` | **0 storage** until diverged; metadata-only |
| Recover accidentally dropped table/schema/DB | `UNDROP TABLE name;` (rename colliding new object first) | **0 WH credits** (instant metadata restore) |
| Gate Task execution on new CDC rows | `CREATE TASK ... WHEN SYSTEM$STREAM_HAS_DATA('s')` | **0 WH credits** when stream is empty |

## Key Takeaways

- `SHOW` / `DESCRIBE` + `TABLE(RESULT_SCAN(LAST_QUERY_ID()))` turns any metadata listing into a SQL-queryable table—always double-quote lowercase columns like `"name"`.
- `TABLE(GENERATOR(ROWCOUNT => N))` builds synthetic datasets and date spines with zero table I/O; wrap `SEQ4()` with `ROW_NUMBER()` for guaranteed gap-free integers.
- `CLONE` (with optional `AT`/`BEFORE`) and `UNDROP` operate purely on micro-partition metadata for instant zero-copy snapshots and recovery within Time Travel retention.
- `SYSTEM$CLUSTERING_INFORMATION`, `SYSTEM$STREAM_HAS_DATA`, `SYSTEM$EXPLAIN_PLAN_JSON`, and `SYSTEM$PIPE_STATUS` give you deep diagnostics and zero-cost Task gating directly from Cloud Services metadata.
