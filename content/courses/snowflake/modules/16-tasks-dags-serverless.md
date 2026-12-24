---
id: sf-16-tasks-dags-serverless
moduleId: sf-mod-7
order: 2
title: Tasks, Task DAGs & Serverless Tasks
estimatedMinutes: 15
tags: [Tasks, Task DAG, Serverless Tasks, Orchestration, Streams]
---

## Native DAG Orchestration with Snowflake Tasks and Serverless Compute

Once a Stream captures incremental changes on a Bronze table, you still need an execution engine to wake on schedule, check for new rows, run your `MERGE` or Stored Procedure, and trigger downstream Gold aggregations in topological order.

> **Watch Out:** Relying on external cron servers or heavy orchestrators just to fire 10-second Snowflake SQL scripts adds operational sprawl and idle polling overhead.

### Native Orchestration with Serverless Compute

Snowflake **Tasks** provide native, inside-the-database orchestration for SQL statements, multi-statement blocks, and Stored Procedures. Chain Tasks into multi-branch **Directed Acyclic Graphs (DAGs)** using `AFTER`, and guard them with zero-cost metadata checks (`WHEN SYSTEM$STREAM_HAS_DATA(...)`).

Run Tasks on **Serverless compute** so Snowflake automatically right-sizes and bills per-second without waking an entire Virtual Warehouse for a 6-second incremental merge.

Understanding the billing difference between User-Managed and Serverless Tasks—and the exact lifecycle traps around DAG resumption and failure handling—keeps continuous pipelines both fast and inexpensive.

```diagram title="Stream-Triggered Serverless Task DAG"
[Root Task: 5m cron] ─▶ Check: SYSTEM$STREAM_HAS_DATA('s') [Cloud Svcs]
        │                                  │
        │ True (Data arrived)              └─▶ False ─▶ Skip (0 Credits)
        ▼
[Task 1: Bronze -> Silver MERGE] (Serverless: auto-scales, per-sec)
        │
        ├──(AFTER Task 1)──▶ [Task 2A: Gold Customer LTV]
        ├──(AFTER Task 1)──▶ [Task 2B: Gold Fraud Alert]
        └──(FINALIZE)──────▶ [Task 3: Cleanup / Slack Alert]
```

## User-Managed vs. Serverless Compute & Billing Math

Every Task runs in one of two compute modes:

- **User-Managed Task (`WAREHOUSE = my_wh`):** Runs on your named Virtual Warehouse. Whenever that warehouse wakes up from a suspended state, Snowflake enforces the standard **60-second minimum credit charge** (and then per-second thereafter). Suppose a lightweight incremental `MERGE` runs every 5 minutes (`12` times/hour) and finishes in `8` seconds on a dedicated `XSMALL` warehouse. You pay `12 * 60s = 720s` (12 full minutes of `XSMALL` credits per hour) for just `96` seconds of actual SQL work—over **7.5x wasted compute**.
- **Serverless Task (omit `WAREHOUSE`):** You supply an optional hint (`USER_TASK_MANAGED_INITIAL_WAREHOUSE_SIZE = 'XSMALL'`) for the very first run. Snowflake provisions compute from a shared pool, bills **strictly per second with no 60-second minimum** (though billed at the Serverless compute multiplier, ~0.9x–1.5x depending on edition/region, usually far cheaper on short jobs), and automatically scales future runs up or down based on observed execution history (`TARGET_COMPLETION_INTERVAL` can also guide sizing).

## Cloud Services Pre-Check (`WHEN SYSTEM$STREAM_HAS_DATA`)

Adding `WHEN SYSTEM$STREAM_HAS_DATA('my_stream')` (or combining multiple streams with `OR` / `AND`) instructs Cloud Services to inspect Stream partition offsets *before* scheduling or billing any compute.

If the expression evaluates to `FALSE`, the Task run logs as **`SKIPPED`** in `TASK_HISTORY` and consumes **zero warehouse or serverless compute credits**—letting you safely poll every `1 MINUTE` or `5 MINUTE` without paying for idle runs.

Note an important subtlety: if you chain `Task B AFTER Task A`, and `Task A` is skipped because its Stream is empty, `Task B` does **not** run. If `Task A` fails, child tasks do not run unless a **Finalizer Task** (`FINALIZE = root_task`) is attached.

## DAG Lifecycle, Triggers, Concurrency & Failure Containment

| Task Feature | Internal Behavior | Production Best Practice |
|---|---|---|
| **Initial State (`SUSPENDED`)** | All newly created or `CREATE OR REPLACE` Tasks start **`SUSPENDED`** | Resume children **before** root, or run `SELECT SYSTEM$TASK_DEPENDENTS_ENABLE('root_task')` |
| **Editing a DAG** | You cannot `ALTER` or add a child to an active root task | Suspend the root task first (`ALTER TASK root SUSPEND`), modify children, then resume |
| **Triggered Tasks** | `SCHEDULE` omitted on root; instead `WHEN SYSTEM$STREAM_HAS_DATA(...)` triggers immediately upon Stream data arrival | Ideal for near-real-time event-driven pipelines without polling timers |
| **Overlap Protection** | `ALLOW_OVERLAPPING_EXECUTION = FALSE` (default on root) | Prevents a slow run from overlapping with the next schedule tick |
| **`SUSPEND_TASK_AFTER_NUM_FAILURES = N`** | Automatically suspends a failing Task after `N` consecutive failures | Set `3`–`5` on prod Tasks + attach `ERROR_INTEGRATION` to stop runaway error retries |
| **`FINALIZE = root_task`** | Runs guaranteed after the entire DAG completes (success **or** failure) | Use for cleanup, audit logging, and releasing locks (`SYSTEM$GET_PREDECESSOR_RETURN_VALUE`) |

## Worked Examples

Look at `task_runs` in the `pipeline_jobs` dataset, modeling `SNOWFLAKE.ACCOUNT_USAGE.TASK_HISTORY`:

| task_name | root_task_name | state | duration_sec | compute_mode | scheduled_time |
|---|---|---|---|---|---|
| EXTRACT_RAW_TASK | EXTRACT_RAW_TASK | SUCCEEDED | 18 | SERVERLESS | 2026-03-01 01:00:00 |
| DEDUP_SILVER_TASK | EXTRACT_RAW_TASK | SUCCEEDED | 42 | USER_MANAGED | 2026-03-01 01:00:20 |
| AGG_GOLD_TASK | EXTRACT_RAW_TASK | FAILED | 12 | USER_MANAGED | 2026-03-01 01:01:05 |
| EXTRACT_RAW_TASK | EXTRACT_RAW_TASK | SUCCEEDED | 16 | SERVERLESS | 2026-03-01 02:00:00 |

**Example 1: Basic — creating a Stream-gated Root Task and Child Task DAG**

```sql reference="Snowflake Task DAG DDL"
-- 1. Serverless Root Task gated by Stream data presence
CREATE OR REPLACE TASK ANALYTICS_DB.OPS.T_MERGE_SILVER_ORDERS
  SCHEDULE = '5 MINUTE'
  USER_TASK_MANAGED_INITIAL_WAREHOUSE_SIZE = 'XSMALL'
  SUSPEND_TASK_AFTER_NUM_FAILURES = 3
  WHEN SYSTEM$STREAM_HAS_DATA('ANALYTICS_DB.RAW.RAW_ORDERS_STREAM')
AS
MERGE INTO ANALYTICS_DB.SILVER.ORDERS tgt
USING (
  SELECT * FROM ANALYTICS_DB.RAW.RAW_ORDERS_STREAM
  QUALIFY ROW_NUMBER() OVER (
    PARTITION BY order_id
    ORDER BY updated_at DESC, IFF(METADATA$ACTION = 'INSERT', 1, 0) DESC
  ) = 1
) src
ON tgt.order_id = src.order_id
WHEN MATCHED AND src.METADATA$ACTION = 'DELETE' THEN DELETE
WHEN MATCHED THEN UPDATE SET tgt.status = src.status, tgt.amount = src.amount
WHEN NOT MATCHED AND src.METADATA$ACTION <> 'DELETE' THEN INSERT VALUES (src.order_id, src.status, src.amount);

-- 2. Child Task running after Root succeeds
CREATE OR REPLACE TASK ANALYTICS_DB.OPS.T_LOG_PIPELINE_HEALTH
  AFTER ANALYTICS_DB.OPS.T_MERGE_SILVER_ORDERS
AS
INSERT INTO ANALYTICS_DB.OPS.AUDIT_LOG (ran_at, status) VALUES (CURRENT_TIMESTAMP(), 'OK');

-- 3. Resume children BEFORE root (or call SYSTEM$TASK_DEPENDENTS_ENABLE)!
ALTER TASK ANALYTICS_DB.OPS.T_LOG_PIPELINE_HEALTH RESUME;
ALTER TASK ANALYTICS_DB.OPS.T_MERGE_SILVER_ORDERS RESUME;
```

*Step-by-step trace:*
- Every 5 minutes, Cloud Services checks `SYSTEM$STREAM_HAS_DATA('RAW_ORDERS_STREAM')`. If empty, `T_MERGE_SILVER_ORDERS` is skipped at zero compute cost and `T_LOG_PIPELINE_HEALTH` does not fire.
- When changes exist, Snowflake launches Serverless compute sized around `XSMALL`, executes the `MERGE`, commits the Stream offset atomically, and schedules `T_LOG_PIPELINE_HEALTH`.
- Resuming `T_LOG_PIPELINE_HEALTH` *before* `T_MERGE_SILVER_ORDERS` ensures the child is active the moment the root runs; in large DAGs, `SELECT SYSTEM$TASK_DEPENDENTS_ENABLE('ANALYTICS_DB.OPS.T_MERGE_SILVER_ORDERS');` resumes the entire tree in one call.

**Example 2: Practical — auditing Task DAG run history and failures**

Using `task_runs` modeling `SNOWFLAKE.ACCOUNT_USAGE.TASK_HISTORY`:

```sql runnable="snowflake" dataset="pipeline_jobs"
SELECT
  root_task_name,
  compute_mode,
  COUNT(*) AS total_runs,
  SUM(IFF(state = 'SUCCEEDED', 1, 0)) AS succeeded_runs,
  SUM(IFF(state = 'FAILED', 1, 0)) AS failed_runs,
  ROUND(AVG(duration_sec), 1) AS avg_duration_sec
FROM task_runs
GROUP BY root_task_name, compute_mode
ORDER BY failed_runs DESC, root_task_name;
```

*Expected output:*

| root_task_name | compute_mode | total_runs | succeeded_runs | failed_runs | avg_duration_sec |
|---|---|---|---|---|---|
| EXTRACT_RAW_TASK | USER_MANAGED | 2 | 1 | 1 | 27.0 |
| EXTRACT_RAW_TASK | SERVERLESS | 2 | 2 | 0 | 17.0 |

*Step-by-step trace:*
1. `GROUP BY root_task_name, compute_mode` splits the 4 DAG task executions into two groups: the 2 `SERVERLESS` root executions (`18s` and `16s`) and the 2 `USER_MANAGED` child executions (`42s` succeeded + `12s` failed).
2. `SUM(IFF(state = 'FAILED', 1, 0))` flags `1` failure under `USER_MANAGED` (`AGG_GOLD_TASK`), and `ROUND(AVG(duration_sec), 1)` computes `(42 + 12) / 2 = 27.0` seconds vs. `(18 + 16) / 2 = 17.0` seconds for `SERVERLESS`.
3. `ORDER BY failed_runs DESC` surfaces failing DAG branches at the top for on-call triage.

**Example 3: Edge case — Serverless Tasks vs. 60-second Virtual Warehouse minimum**

Compare running a short `10`-second incremental `MERGE` every `5` minutes (`288` runs/day) across both modes:

- **Dedicated `XSMALL` User-Managed Warehouse (`AUTO_SUSPEND = 60`):** Each wake-up bills at least `60` seconds (`288 * 60s = 17,280s = 4.8` warehouse-hours/day = `4.8` credits/day), even though actual SQL execution took only `2,880` seconds (`0.8` hours)!
- **Serverless Task:** Bills only the `10` seconds of actual compute (`2,880s = 0.8` hours * serverless rate), cutting daily credit burn by ~**75–80%** while automatically scaling up if a surprise backfill doubles batch size.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Running `ALTER TASK root_task RESUME;` immediately after creating a 5-task DAG without resuming the child tasks first.
  *Failure mechanic:* Child tasks remain in `SUSPENDED` state by default, so when `root_task` succeeds, Snowflake skips every suspended child task silently (or fails validation when modifying a running DAG).
- ✅ **Right:** Resume child tasks bottom-up before resuming the root task, or run **`SELECT SYSTEM$TASK_DEPENDENTS_ENABLE('root_task');`** in your deployment script to activate the entire DAG safely.

- ❌ **Wrong:** Scheduling a `1 MINUTE` Task on a dedicated User-Managed warehouse *without* `WHEN SYSTEM$STREAM_HAS_DATA(...)`—or leaving `SUSPEND_TASK_AFTER_NUM_FAILURES = 0` on a broken Task.
  *Failure mechanic:* Without `SYSTEM$STREAM_HAS_DATA`, the warehouse wakes up 1,440 times/day to run empty `MERGE` statements (paying 60s minimum every minute = **24 credits/day** on an `XSMALL` doing zero work!). Without `SUSPEND_TASK_AFTER_NUM_FAILURES`, a broken query fails and bills compute continuously forever.
- ✅ **Right:** Gate every Stream-driven Task with `WHEN SYSTEM$STREAM_HAS_DATA(...)`, set `SUSPEND_TASK_AFTER_NUM_FAILURES = 3`, and use **Serverless Tasks** for short/frequent incremental runs.

- ❌ **Wrong:** Trying to `ALTER TASK child_task SET ...` while `root_task` is `STARTED`.
  *Failure mechanic:* Snowflake blocks DDL modifications on child tasks while the DAG root is active (`SQL execution error: Cannot alter a task while root task is started`).
- ✅ **Right:** In CI/CD pipelines, always `ALTER TASK root_task SUSPEND;` first, apply all child/root `CREATE OR ALTER TASK` changes, and then call `SYSTEM$TASK_DEPENDENTS_ENABLE('root_task')`.

## When to Use & Comparisons

| Compute / Orchestration Choice | Billing Model | Best Fit |
|---|---|---|
| **Serverless Task** | True per-second compute (no 60s WH resume minimum) | Short/frequent 1–15 min incremental tasks, unpredictable batch sizes |
| **User-Managed Task (`WAREHOUSE = ...`)** | 60s minimum on WH start/resume + per-second | Long-running (>10 min) jobs or tasks sharing an already-warm warehouse |
| **Triggered Task (No `SCHEDULE`)** | Compute only when `SYSTEM$STREAM_HAS_DATA` flips `TRUE` | Near-real-time event-driven ingestion without cron lag |
| **External Orchestrator (Airflow / Dagster / dbt Cloud)** | External infra + Snowflake WH runtime | Cross-system DAGs spanning Kafka, Fivetran, Spark, dbt, and Snowflake |

**Rule of thumb:** Use **Serverless Tasks** for any Snowflake-only Task running under ~5 minutes per execution on a frequent schedule; reserve **User-Managed Tasks** for heavy predictable jobs sharing a warm transform warehouse; and prefer **Dynamic Tables** when the DAG consists purely of declarative SQL transformations.

## Key Takeaways

- Always gate Stream-driven Tasks with **`WHEN SYSTEM$STREAM_HAS_DATA('stream')`** so empty polling intervals run in Cloud Services for **0 compute credits**.
- Newly created Tasks start **`SUSPENDED`**—always resume children before the root task, or use **`SYSTEM$TASK_DEPENDENTS_ENABLE('root_task')`**.
- **Serverless Tasks** eliminate the 60-second Virtual Warehouse wake-up minimum and auto-rightsize compute from execution history, saving dramatically on frequent short jobs.
- Set **`SUSPEND_TASK_AFTER_NUM_FAILURES`** and attach **`FINALIZE`** tasks for automatic failure containment, cleanup, and alerting.
- Suspend the root task before deploying DDL edits to any child node in a Task DAG.
