---
id: sd-10-openlineage-alerting-runbooks
moduleId: mod-5
order: 10
title: "OpenLineage, Alerting & On-Call Runbooks"
estimatedMinutes: 15
tags: [Observability, OpenLineage, SLAs, Alerting, Runbooks]
linkedChallengeIds: [sd-ch-2]
---

## Compressing Incident Recovery Time with Automated Lineage and Runbooks

When a Tier-1 7:00 AM executive revenue table turns stale or fails a WAP circuit breaker, the hardest and slowest part of incident response is rarely fixing the SQL bug—it is answering three urgent questions within the first five minutes: **Which upstream job actually broke? Which downstream dashboards, ML models, and reverse-ETL exports are affected? Who owns the fix and what exact command recovers it safely?**

Without automated lineage and structured alerting, on-call engineers spend 45 minutes grepping Airflow logs and Slack history just to trace dependencies. **OpenLineage** solves blast-radius discovery automatically by capturing standardized metadata (`Run`, `Job`, `Dataset`) across Spark, Airflow, dbt, and Flink. Paired with **critical-path SLA error budgets**, **low-noise alert routing**, and **executable on-call runbooks**, it compresses Mean Time to Recovery (MTTR) from hours down to predictable minutes.

Pipeline observability ties metadata emission, latency budgeting, and incident response into one continuous feedback loop:

```diagram title="OpenLineage Graph & Critical-Path SLA Budget"
[Debezium CDC] ─▶ [Silver Dedup] ─▶ [WAP Gate] ─▶ [Gold Mart] ─▶ [BI]
   (p99: 11m)       (p99: 19m)      (p99: 5m)     (p99: 22m)
        └──────── OpenLineage (Run / Job / Dataset + Cols) ───────┘
```

## OpenLineage Data Model & Column-Level Graph

**OpenLineage** is an open vendor-neutral standard (used natively by Marquez, Atlan, DataHub, Airflow, Spark, dbt, and Flink) that models pipeline execution around three core entities emitted via `START`, `RUNNING`, `COMPLETE`, and `FAIL` JSON events:
- **Job:** The static transformation definition (e.g., `dbt.silver_orders_clean` or `spark.bronze_to_silver_orders`), independent of any single run.
- **Run:** A specific execution instance of a Job (`runId` UUID, start/end timestamps, nominal schedule time, error stacktrace facet).
- **Dataset:** Any persistent input or output table/topic (`namespace` + `name`, e.g., `s3://lake/silver.orders_clean`), enriched with **Facets** for schema, row counts written, bytes scanned, data quality test outcomes, and **column-level lineage** (e.g., `gold.fct_revenue.net_usd <- silver.orders.amount_cents - silver.refunds.refund_cents`).

Because Spark, dbt, and BI tools emit OpenLineage events automatically at runtime, the lineage graph stays 100% synchronized with real production code—eliminating stale hand-drawn Confluence diagrams.

## End-to-End Critical-Path SLA Budgets

A common mistake in SLA management is assuming that if 4 sequential pipeline stages each have a `p50` runtime of `5–8` minutes, a `60`-minute end-to-end SLA has plenty of margin. In reality, distributed stages stack **tail latencies** along the **critical path** (the longest dependency chain from source ingress to Gold BI publication).

Sum `p95` and `p99` durations across every sequential hop on the critical path (`CDC extract + Silver dedup + WAP audit + Gold mart merge + BI cache refresh`), plus orchestrator scheduling/queue overhead. Subtracting that sum from the external SLA deadline exposes your **SLA headroom**: if `sum(p99) = 57 min` on a `60 min` SLA, you have just `3` minutes of margin before breaking promises to customers—meaning any retry or small-file spike guarantees an SLA breach.

## Alert Tiers & MTTR-Focused On-Call Runbooks

High-performing data platforms separate telemetry into three strict alert tiers so engineers actually trust PagerDuty when woken up at 3:00 AM:

| Alert Channel | Trigger Criteria | Expected Human Action | Target MTTR |
|---|---|---|---|
| **PagerDuty (Wake-Up Page)** | Tier-1 Gold SLA error-budget burn, WAP blocker hold, stalled Debezium WAL slot | Immediate triage via linked runbook | `15 – 45 min` |
| **Slack Triage Channel** | Soft quality warnings (`0.08%` anomaly), auto-recovered task retries, Tier-2/3 non-critical delays | Async next-morning review & root-cause ticket | Next business day |
| **Weekly Digest / Ticket** | Slow query p95 trend, compression/small-file drift, upcoming schema deprecation | Planned sprint optimization | `1 – 2 weeks` |

Every PagerDuty payload must be self-contained, embedding: (1) **Symptom & Data Freshness Lag**, (2) **OpenLineage Downstream Blast Radius** (exact impacted Gold tables & dashboards), (3) **Owner Team**, and (4) **Copyable Triage & Replay Commands** (verified idempotent backfill commands).

## Worked Examples

Using `finops_and_slas` (`PIPELINE_STAGES`), let's compute critical-path SLA headroom, walk an OpenLineage blast-radius graph, and inspect a production runbook template.

*(Uses preloaded fixture `finops_and_slas` — click **View Setup** to inspect `PIPELINE_STAGES`.)*

Suppose `PIPELINE_STAGES` defines four sequential critical-path stages:
- `cdc_extract`: `p50=3.0m`, `p95=6.0m`, `p99=11.0m`
- `silver_dedup`: `p50=7.0m`, `p95=12.0m`, `p99=19.0m`
- `wap_audit`: `p50=2.0m`, `p95=3.5m`, `p99=5.0m`
- `gold_mart_merge`: `p50=8.0m`, `p95=14.0m`, `p99=22.0m`

**Example 1: Basic — summing critical-path p50/p95/p99 latency against a 60-minute SLA**

```python runnable="python" dataset="finops_and_slas"
sla_min = 60.0
totals = {
    k: sum(stage[k] for stage in PIPELINE_STAGES)
    for k in ("p50_min", "p95_min", "p99_min")
}
headroom_p99 = round(sla_min - totals["p99_min"], 1)
print({"totals_min": totals, "sla_min": sla_min, "p99_headroom_min": headroom_p99})
```

*Expected printed output:* `{'totals_min': {'p50_min': 20.0, 'p95_min': 35.5, 'p99_min': 57.0}, 'sla_min': 60.0, 'p99_headroom_min': 3.0}`

*Step-by-step trace:*
1. Summing `p50_min`: `3.0 + 7.0 + 2.0 + 8.0 = 20.0` minutes (looks deceptively comfortable against a `60`-minute SLA!).
2. Summing `p95_min`: `6.0 + 12.0 + 3.5 + 14.0 = 35.5` minutes.
3. Summing `p99_min`: `11.0 + 19.0 + 5.0 + 22.0 = 57.0` minutes.
4. `headroom_p99 = 60.0 - 57.0 = 3.0` minutes—meaning on tail days, `gold_mart_merge` (`22m`) and `silver_dedup` (`19m`) leave almost zero buffer for even a single Airflow retry! Compaction or parallelizing Silver/Gold tuning should target those two bottlenecks first.

**Example 2: Practical pipeline case — walking an OpenLineage graph for blast radius**

```python runnable="python"
LINEAGE_EDGES = {
    "bronze.orders_cdc": ["silver.orders_clean", "silver.refunds"],
    "silver.orders_clean": ["gold.fct_revenue", "ml.churn_features"],
    "gold.fct_revenue": ["bi.exec_revenue_dashboard"],
}

def downstream_impact(start_dataset: str) -> list[str]:
    visited, queue = set(), [start_dataset]
    impacted = []
    while queue:
        node = queue.pop(0)
        for nxt in LINEAGE_EDGES.get(node, []):
            if nxt not in visited:
                visited.add(nxt)
                impacted.append(nxt)
                queue.append(nxt)
    return impacted

print("Impact of bronze.orders_cdc stall:", downstream_impact("bronze.orders_cdc"))
```

*Expected printed output:* `Impact of bronze.orders_cdc stall: ['silver.orders_clean', 'silver.refunds', 'gold.fct_revenue', 'ml.churn_features', 'bi.exec_revenue_dashboard']`

*Step-by-step trace:*
1. Starting BFS from `"bronze.orders_cdc"`, immediate children `"silver.orders_clean"` and `"silver.refunds"` are queued and added to `impacted`.
2. Popping `"silver.orders_clean"` discovers `"gold.fct_revenue"` and `"ml.churn_features"`.
3. Popping `"silver.refunds"` has no children; popping `"gold.fct_revenue"` discovers `"bi.exec_revenue_dashboard"`.
4. Within milliseconds, the incident alert lists all `5` impacted downstream tables, ML feature sets, and BI dashboards—and automatically notifies the Finance BI and ML owners before they waste time debugging downstream models.

**Example 3: Edge case — designing a structured On-Call Runbook snippet**

```yaml reference="Actionable Alert & Runbook Template"
alert: GoldRevenueFreshnessSLABreach
severity: page_oncall
symptom: "MAX(order_ts) in gold.fct_revenue lagged > 45 min behind wall clock"
impacted_consumers: ["Exec Revenue Dashboard", "Finance Daily Close"]
triage_steps:
  - "1. Check Debezium connector status & Kafka consumer lag on topic cdc.orders"
  - "2. Inspect WAP audit branch hold reason in metadata.audit_log"
  - "3. Replay bounded partitions via: airflow dags backfill -s 2026-05-14 -e 2026-05-14 silver_orders"
```

*Step-by-step trace:*
1. Instead of a vague `"DAG silver_orders failed"` alert, the runbook specifies the exact data symptom (`MAX(order_ts) > 45 min`).
2. Step 1–2 direct the responder immediately to the two most likely failure seams (Kafka/Debezium lag vs. a WAP quality hold).
3. Step 3 provides a copy-pasteable, idempotent partition backfill command (`-s ... -e ...`), cutting recovery time from 60 minutes of guesswork to under 10 minutes.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Paging the on-call engineer on every transient Spark task retry or every non-critical Tier-3 staging failure.
  *Failure mechanic:* Alert fatigue sets in within weeks; engineers start muting PagerDuty channels and inevitably sleep through a real Tier-1 Gold billing or revenue outage.
- ✅ **Right:** Route retries and soft warnings to async Slack triage, and page **only** on Tier-1 SLA error-budget burn, WAP circuit-breaker holds, or stalled WAL replication slots.
- ❌ **Wrong:** Measuring SLA compliance using `p50` stage averages or monitoring only orchestrator `exit code == 0`.
  *Failure mechanic:* A pipeline with `p50 = 20m` can still breach a `60m` SLA whenever `p99` tail spikes align (`57m`), and a job returning `0` on `0` incoming rows silently serves stale dashboards.
- ✅ **Right:** Budget end-to-end critical paths using stage **`p95`/`p99` sums** plus retry buffer, and alert directly on **data freshness (`NOW() - MAX(source_event_ts)`)**.
- ❌ **Wrong:** Maintaining manual spreadsheet or wiki data lineage docs separate from pipeline execution.
  *Failure mechanic:* Manual docs rot within a month of normal refactoring, leading responders to miss hidden ML feature consumers during schema changes or outages.
- ✅ **Right:** Emit **OpenLineage** events automatically from Airflow/Spark/dbt/Flink so job, dataset, and column-level lineage graphs stay live and power instant blast-radius alerts.

## When to Use & Comparisons

| Observability Mechanism | What Question It Answers | Best Implementation |
|---|---|---|
| **OpenLineage (`Run`/`Job`/`Dataset`)** | *"Who broke upstream, and which Gold/ML assets are impacted?"* | Emit OpenLineage facets from Airflow, Spark, dbt, Flink into Marquez/DataHub |
| **Critical-Path SLA Budget** | *"Will today's 6:00 AM pipeline finish before the 7:00 AM exec meeting?"* | Track `sum(p95/p99)` across critical path + early-warning watermark alerts at `75%` budget |
| **WAP + Freshness Alerts** | *"Is the data actually fresh and structurally valid right now?"* | Monitor `NOW() - MAX(source_event_ts)` and circuit-breaker holds |
| **Executable On-Call Runbook** | *"What exact SQL/CLI command fixes this safely at 3:00 AM?"* | Version-controlled Markdown/YAML runbooks linked inside every alert payload |

## Key Takeaways

- Track **data freshness** (`NOW() - MAX(source_event_ts)`) and **critical-path `p95`/`p99` latency sums**, never just orchestrator exit codes or `p50` averages.
- **OpenLineage** automatically maps `Run`, `Job`, `Dataset`, and column-level lineage across heterogeneous engines, cutting root-cause and blast-radius discovery from 45 minutes to seconds.
- Protect on-call engineers from **alert fatigue** by routing only Tier-1 SLA breaches, WAP holds, and WAL slot hazards to PagerDuty while pushing soft warnings to async channels.
- Every high-severity alert must embed **impacted downstream consumers**, **owner routing**, and a **tested, idempotent runbook command** to drive MTTR below 15–30 minutes.
- Audit critical-path `p99` headroom quarterly so gradual data growth doesn't silently eat up your remaining SLA margin.
