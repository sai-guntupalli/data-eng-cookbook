---
id: sd-09-quality-checks-and-circuit-breakers
moduleId: mod-5
order: 9
title: "Freshness, Volume, Schema & Distribution Checks (Circuit Breakers)"
estimatedMinutes: 15
tags: [Data Quality, Circuit Breakers, WAP, Contracts, Anomaly Detection]
linkedChallengeIds: [sd-ch-4]
---

## Halting Silent Data Corruption with Write-Audit-Publish Circuit Breakers

Data pipelines rarely fail loudly with clean syntax errors. Far more often, an upstream microservice deploys a quiet schema tweak or an API drops a region, and your pipeline finishes with `exit code 0` while silently loading **zero rows**, **duplicate primary keys**, **negative prices**, or **stale 3-day-old timestamps** straight into executive dashboards and ML models.

**Data Quality Circuit Breakers** paired with the **Write-Audit-Publish (WAP)** pattern act like an electrical breaker panel for your lakehouse. Rather than letting corrupted batches overwrite production Gold tables and trigger furious Slack threads from finance at 9:00 AM, you isolate every incoming batch on a staging branch, audit four observability dimensions automatically, and halt promotion before a single downstream user sees bad data.

A production quality gate evaluates four distinct data observability pillars inside an isolated staging boundary, separating **hard blockers** (halt promotion and page on-call) from **soft warnings** (promote safely and notify triage):

```diagram title="WAP Circuit Breaker Promotion Gate"
[Write: Stage / Iceberg Branch]
           │
           ▼
[Audit: 4 Quality Pillars (Freshness, Volume, Schema, Distribution)]
           ├── Blocker fails ─▶ HOLD & Quarantine (main untouched!)
           └── Blockers pass ─▶ [Publish: Atomic fast-forward main]
```

## The Four Pillars of Data Quality Checks

Every Tier-1 dataset needs explicit automated assertions across four orthogonal failure modes:

| Quality Pillar | What It Measures | Concrete Check Formula | Typical Blocker vs. Warning Rule |
|---|---|---|---|
| **Freshness** | How recently upstream source events arrived | `NOW() - MAX(source_event_ts)` | **Blocker** if `> 2x` SLA or `MAX(ts)` frozen across 2 runs |
| **Volume** | Row/byte count stability vs. historical baseline | `abs(rows - same_weekday_avg) / same_weekday_avg` | **Blocker** if `0` rows or `> 25%` drop; **Warn** at `15%` |
| **Schema** | Structural contract compliance at table boundaries | Column names, types, nullability, enum domain | **Blocker** on missing required col or type break |
| **Distribution** | Row-level mathematical & relational invariants | `pk_duplicates`, `null_fk_pct`, `min/max` bounds | **Blocker** on `pk_dup > 0` or `null_fk > 0.5%`; **Warn** on tail drift |

Notice the crucial difference between **pipeline runtime** and **data freshness**: a job can run on schedule at `06:00` and finish in `4` minutes (`green`), yet process empty or stale `T-2` upstream partitions. Always assert freshness against `MAX(source_event_ts)`, never `ingest_ts` alone!

## Write-Audit-Publish (WAP) Isolation Mechanics

Running quality tests *after* `INSERT OVERWRITE` onto `prod.gold_revenue` means executives and downstream ML pipelines query broken numbers during the audit window—and if a blocker triggers, you have to run an emergency rollback. **Write-Audit-Publish** flips the order cleanly using zero-copy branching in Iceberg (`CREATE BRANCH`), Nessie, or Snowflake/Delta clones:
1. **Write:** The ETL job writes the new batch exclusively to an isolated branch (`prod.fct_orders.branch_audit_2026_05_14`). Production readers querying `main` experience zero read contention and zero unverified rows.
2. **Audit:** A validation runner executes SQL/Python checks (PK uniqueness, FK null rates, same-weekday volume bounds, value ranges) against the audit branch.
3. **Publish (or Quarantine):** If zero **blocker** checks fail, an atomic metadata pointer swap (`fast_forward('main', 'audit_...')`) exposes the entire batch instantaneously in milliseconds. If any blocker fails, `main` remains on yesterday's clean snapshot while the failed branch stays intact for engineer forensics.

## Seasonality Baselines & Alert Fatigue Prevention

Hardcoding static row thresholds (`rows > 1,000,000`) or comparing Tuesday against Monday (`abs(today - yesterday)`) produces constant false alarms because B2B SaaS traffic drops `40–60%` every Saturday and consumer apps spike on weekends. Use **same-day-of-week rolling baselines** (e.g., comparing Saturday against the median or mean of the last 4 Saturdays) and reserve **Blocker** severity strictly for invariants that genuinely break downstream truth (duplicate PKs, missing required keys, `0` rows, extreme drops), keeping noisy distributional nudges as **Warnings**.

## Worked Examples

Using `wap_and_backfill` (`WAP_BATCH_REPORT`), let's run a WAP circuit breaker evaluator, inspect an Iceberg branching SQL sequence, and verify same-weekday volume anomaly detection.

*(Uses preloaded fixture `wap_and_backfill` — click **View Setup** to inspect `WAP_BATCH_REPORT`.)*

Suppose `WAP_BATCH_REPORT` contains:
- `current_rows = 1,840,000`, `baseline_7d_avg_rows = 1,900,000`, `max_drift_pct = 15.0`
- Checks: `pk_duplicate_count` (`actual=0.0`, `max_allowed=0.0`, `blocker`), `null_customer_id_pct` (`actual=0.12`, `max_allowed=0.50`, `blocker`), `negative_amount_pct` (`actual=0.08`, `max_allowed=0.05`, `warn`).

**Example 1: Basic — evaluating blockers vs. warnings on a staged batch**

```python runnable="python" dataset="wap_and_backfill"
def run_wap_circuit_breaker(report: dict) -> dict:
    drift_pct = round(
        abs(report["current_rows"] - report["baseline_7d_avg_rows"])
        / report["baseline_7d_avg_rows"] * 100.0, 2
    )
    blockers, warnings = [], []
    if drift_pct > report["max_drift_pct"]:
        blockers.append("row_count_drift")
    for chk in report["checks"]:
        if chk["actual"] > chk["max_allowed"]:
            (blockers if chk["severity"] == "blocker" else warnings).append(chk["metric"])
    action = "PUBLISH" if not blockers else "HOLD_AND_QUARANTINE"
    return {"action": action, "drift_pct": drift_pct, "blockers": blockers, "warnings": warnings}

print(run_wap_circuit_breaker(WAP_BATCH_REPORT))
```

*Expected printed output:* `{'action': 'PUBLISH', 'drift_pct': 3.16, 'blockers': [], 'warnings': ['negative_amount_pct']}`

*Step-by-step trace:*
1. Volume drift calculation: `abs(1,840,000 - 1,900,000) / 1,900,000 * 100 = 60,000 / 1,900,000 * 100 = 3.1578%` (`3.16%`). Since `3.16 <= 15.0`, `"row_count_drift"` passes.
2. Check 1 (`pk_duplicate_count`): `0.0 > 0.0` is `False` (blocker passes).
3. Check 2 (`null_customer_id_pct`): `0.12 > 0.50` is `False` (blocker passes).
4. Check 3 (`negative_amount_pct`): `0.08 > 0.05` is `True`! Because `severity == "warn"`, it appends to `warnings` rather than `blockers`.
5. `not blockers` is `True`, so `action` resolves to `"PUBLISH"`, promoting the snapshot to BI while queuing a warning ticket to investigate the `0.08%` negative-amount edge case.

**Example 2: Practical pipeline case — Iceberg branch Write-Audit-Publish workflow**

```python reference="Iceberg WAP SQL Flow"
-- 1. Create isolated audit branch
ALTER TABLE prod.fct_orders CREATE BRANCH IF NOT EXISTS audit_2026_05_14;
-- 2. Write staged transform exclusively to the branch (production readers stay on main)
INSERT OVERWRITE prod.fct_orders.branch_audit_2026_05_14 SELECT * FROM stg_orders;
-- 3. Run SQL audits on prod.fct_orders.branch_audit_2026_05_14
-- 4. Atomic metadata fast-forward ONLY if blockers pass
CALL system.fast_forward('prod.fct_orders', 'main', 'audit_2026_05_14');
```

*Step-by-step trace:*
1. `CREATE BRANCH` creates a lightweight metadata pointer with zero file copying.
2. `INSERT OVERWRITE ...branch_audit_...` writes new Parquet files linked only to the audit branch; live queries against `prod.fct_orders` continue scanning `main` untouched.
3. Step 3 executes `SELECT COUNT(*)`, duplicate PK checks, and null-rate queries against `.branch_audit_2026_05_14`.
4. Only when zero blockers fail does `system.fast_forward` atomically advance `main` to the audited snapshot. On failure, `main` remains untouched and engineers inspect `branch_audit_2026_05_14` directly.

**Example 3: Edge case — preventing false volume alarms on weekday vs. weekend traffic**

```python runnable="python"
def same_weekday_baseline(history_by_weekday: list[int], current_rows: int, max_drift_pct: float = 20.0) -> dict:
    baseline = sum(history_by_weekday) / len(history_by_weekday)
    drift_pct = round(abs(current_rows - baseline) / baseline * 100.0, 2)
    return {"baseline": baseline, "drift_pct": drift_pct, "alert": drift_pct > max_drift_pct}

# Comparing Saturday against past 4 Saturdays avoids Monday-vs-Saturday false pages
print(same_weekday_baseline([1_100_000, 1_140_000, 1_080_000, 1_120_000], 1_050_000))
```

*Expected printed output:* `{'baseline': 1110000.0, 'drift_pct': 5.41, 'alert': False}`

*Step-by-step trace:*
1. The past 4 Saturdays averaged `(1,100,000 + 1,140,000 + 1,080,000 + 1,120,000) / 4 = 1,110,000` rows (compared to ~`2,200,000` on weekdays).
2. Comparing today's Saturday run (`1,050,000` rows) against the 4-Saturday baseline yields `abs(1,050,000 - 1,110,000) / 1,110,000 = 5.41%` drift (`alert: False`), whereas comparing against Friday (`2.2M`) would have falsely fired a `52%` drop blocker!

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Running `dbt test` *after* loading data directly into the production `gold.fct_revenue` table (`Write -> Publish -> Audit`).
  *Failure mechanic:* During the window between `Publish` and `Audit`—and for hours afterward while a rollback runs—live executive dashboards and reverse-ETL billing syncs consume corrupted rows.
- ✅ **Right:** Enforce **Write -> Audit -> Publish (WAP)** via Iceberg branches or staging schemas so failing hard blockers quarantine bad batches *before* `main` moves.
- ❌ **Wrong:** Monitoring pipeline health solely via Airflow DAG `SUCCESS` state or checking `MAX(ingest_ts)` instead of `MAX(source_event_ts)`.
  *Failure mechanic:* When an upstream Debezium connector or S3 drop stalls silently, your Spark job happily processes `0` new rows in 30 seconds and reports `SUCCESS` while business metrics freeze.
- ✅ **Right:** Monitor `NOW() - MAX(source_event_ts)` for true data freshness alongside `current_rows > 0` volume circuit breakers.
- ❌ **Wrong:** Setting every single distributional check (`refund_rate > 2%`, `avg_cart_size` drift) as a hard pipeline blocker that halts publication and pages on-call.
  *Failure mechanic:* Legitimate promotions (Black Friday discounts) trigger false-positive blockers, delaying real-time dashboards and causing engineers to disable quality checks altogether out of alert fatigue.
- ✅ **Right:** Keep **Blockers** strictly for structural/contract integrity (`pk_duplicates`, missing required keys, `0` rows, severe volume drops) and classify business anomalies as **Warnings** routed to async triage.

## When to Use & Comparisons

| Severity Level | Examples | Pipeline Action | Alert Routing |
|---|---|---|---|
| **Blocker (Circuit Breaker)** | `pk_duplicates > 0`, `0` rows, `> 25%` weekday-adjusted drop, missing required column | **HOLD** promotion, keep `main` on last good snapshot, quarantine branch | Immediate **PagerDuty** / Tier-1 on-call page |
| **Warning (Soft Alert)** | `0.08%` negative amounts, `5–15%` latency uptick, new optional enum value | **PUBLISH** snapshot to `main` so SLAs hold; tag run metadata | Async **Slack triage channel** / ticket |
| **Informational Metric** | Daily compression ratio, minor cardinality shifts | Log to observability time-series store | Weekly platform health digest |

## Key Takeaways

- Always validate **Freshness, Volume, Schema, and Distribution** *before* exposing new partitions to production consumers.
- Implement **Write-Audit-Publish (WAP)** with zero-copy table branching so failed audits never pollute `main` and failed snapshots stay preserved for debugging.
- Strictly separate **hard blockers** (halt publication) from **soft warnings** (publish + investigate) to preserve SLA uptime and prevent alert fatigue.
- Measure freshness against **`source_event_ts`** (not job runtime) and measure volume against **same-day-of-week baselines** (not yesterday's count).
- A job returning `exit code 0` means compute didn't crash—only automated circuit breakers prove the data itself is trustworthy.
