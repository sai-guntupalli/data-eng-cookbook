---
id: sd-13-warehouse-lakehouse-streaming-cost
moduleId: mod-7
order: 13
title: "Warehouse vs Lakehouse vs Streaming Cost Drivers"
estimatedMinutes: 15
tags: [FinOps, Cloud Cost, Compute, Storage, Egress, Unit Economics]
linkedChallengeIds: [sd-ch-3]
---

## Controlling Cloud Data Unit Economics Beyond Raw Storage Costs

In modern cloud platforms, **raw object storage is rarely expensive**—S3 Standard costs just `~$23/TB-month`. Budget crises (`$15k/mo -> $80k/mo`) come from **unpruned compute scans**, **24/7 idle streaming clusters**, **Time Travel churn**, and **hidden cross-AZ network egress fees**.

> **Key Idea:** Data **FinOps** treats cost as a first-class architectural metric alongside latency and correctness. Track `cost per TB processed`, `cost per million events`, and `cost per BI query` to pick the right pricing model and catch 10x cost leaks early.

Every data platform's monthly cloud bill concentrates into four primary cost multipliers, each behaving differently across Warehouses, Lakehouses, and Streaming clusters:

```diagram title="Four Cloud Data Cost Multipliers"
[1. Compute Scans]  ──▶ Unpruned MERGE / SELECT * / 24x7 idle clusters
[2. Storage Churn]  ──▶ Hourly rewrites x 30d Time Travel = 30x bloat
[3. Network Egress] ──▶ Cross-AZ Kafka consumers ($10-$20/TB per hop)
[4. Small-File API] ──▶ Millions of S3 LIST / GET calls on tiny Parquet
```

## Compute Pricing Models & Idle Capacity Traps

Different engines bill compute in fundamentally different ways:

- **Serverless Per-TB Scanned (Athena, BigQuery On-Demand):** Charges `~$5.00–$6.25 per TB scanned` with zero idle cost. Amazing for sparse ad-hoc queries scanning pruned partitions (`10 GB` = `$0.06`), *terrible* for hourly jobs repeatedly scanning `2+ TB` tables (`$9,000+/month`).
- **Auto-Suspending Hourly Warehouses (Snowflake, Databricks SQL, Redshift Serverless):** Charges per cluster-hour while active (suspending after `60s` idle). Great for predictable hourly `MERGE`s and concurrent BI dashboards where result caching and local SSD cache cut repeated scans.
- **Always-On Streaming & Managed Spot Clusters (Kafka + Flink, Spot Spark):** Flink TaskManagers and Kafka brokers run `24/7` (`730 hours/month`), so provisioning for `4x` peak leaves `75%` of compute idle overnight unless autoscaling is configured. Spot Spark slashes heavy batch ETL compute by `60–70%`, at the cost of a `3–5 minute` cluster startup delay unsuitable for `< 5m` SLAs.

| Cost Driver | Cloud Warehouse (Snowflake / BigQuery) | Lakehouse (Iceberg + Spark / Trino) | Streaming (Kafka + Flink) |
|---|---|---|---|
| **Idle Cost** | Near zero (`auto-suspend = 60s`) | Zero for S3; Spot clusters shut down post-DAG | **High** (24/7 brokers + Flink TaskManagers) |
| **Scan Amplification** | Missing cluster keys / unpruned `MERGE` | Uncompacted tiny files / missing partition filter | N/A (continuous sequential read) |
| **Time Travel Churn** | Hourly rewrite x `30d` retention = `30x` storage | Snapshot bloat if `expire_snapshots` disabled | Multi-day retention x `RF=3` |
| **Network Egress Fees** | Absorbed inside SaaS credit tier | Cross-AZ S3/Spark/Trino shuffle if unpinned | Cross-AZ producer + `RF=3` + unpinned consumers |

## Time Travel Churn & Unpruned MERGE Amplification

The sneakiest warehouse/lakehouse cost bug hits **high-churn tables**. Suppose an hourly `MERGE` updates `50 GB` of micro-partitions (`24` rewrites/day) with `30`-day Time Travel (`DATA_RETENTION_TIME_IN_DAYS = 30`).

Because Parquet files are immutable, replaced files stay retained for 30 days: `0.05 TB * 24 * 30 = 36 TB` of churn (`30x` larger than `1`-day retention)!

- **Shorten Time Travel:** Set `1–3 days` on high-churn Silver and staging tables.
- **Prune `MERGE` targets:** Always filter `target.event_date >= CURRENT_DATE - 3`.

## Cross-AZ Network Egress & Small-File API Fees

Cloud providers charge `~$0.01–$0.02/GB` (`$10–$20/TB`) for cross-AZ transfers inside one region. At `50 MB/s` (`129.6 TB/mo`), `2/3` (`86.4 TB/mo`) of unpinned Kafka reads cross AZs, burning **`$1,728/month` per consumer group**!

- **Kafka rack awareness:** Enable **`client.rack` follower fetching** so consumers read local-AZ replicas at `$0` cross-AZ cost.
- **Compaction as FinOps:** Periodic compaction removes millions of tiny `100 KB` S3 Parquet files, cutting `S3 LIST/GET` API charges and driver memory bloat.

## Worked Examples

Using `finops_and_slas` (`FINOPS_ENGINES`), let's model engine pricing across a 24-run/day workload, measure Time Travel storage bloat, and calculate Kafka rack-awareness savings.

*(Uses preloaded fixture `finops_and_slas` — click **View Setup** to inspect `FINOPS_ENGINES`.)*

Suppose `FINOPS_ENGINES` defines:
- `Serverless SQL (per-TB)`: `rate=$6.25/TB`, `tb_per_min=1.8`, `startup=0.2m`, `cache_hit=0.0`
- `Warehouse L (hourly)`: `rate=$24.0/hr`, `tb_per_min=1.2`, `startup=0.5m`, `cache_hit=0.25`
- `Spot Spark Cluster`: `rate=$9.60/hr`, `tb_per_min=0.75`, `startup=4.0m`, `cache_hit=0.0`

**Example 1: Basic — comparing per-TB serverless SQL vs. hourly warehouse credits**

```python runnable="python" dataset="finops_and_slas"
daily_runs, avg_tb, sla_min = 24, 2.0, 5.0
for eng in FINOPS_ENGINES:
    eff_tb = avg_tb * (1.0 - eng["cache_hit"])
    dur = eng["startup_min"] + (eff_tb / eng["tb_per_min"])
    cost_run = eff_tb * eng["rate_usd"] if eng["model"] == "per_tb" else (dur / 60.0) * eng["rate_usd"]
    print(f"{eng['name']:24s} | dur={dur:4.2f}m | sla_ok={str(dur <= sla_min):5s} | ${cost_run * daily_runs * 30:7.2f}/mo")
```

*Expected printed output:*
- `Serverless SQL (per-TB)  | dur=1.31m | sla_ok=True  | $9000.00/mo`
- `Warehouse L (hourly)     | dur=1.75m | sla_ok=True  | $ 504.00/mo`
- `Spot Spark Cluster       | dur=6.67m | sla_ok=False | $ 768.00/mo`

*Step-by-step trace:*
1. **Serverless SQL:** `eff_tb = 2.0`, `dur = 0.2 + 2.0/1.8 = 1.31m` (`<= 5m` SLA). Cost per run = `2.0 * $6.25 = $12.50`. Over `24 * 30 = 720` runs/month, the bill hits `$9,000.00/mo`!
2. **Warehouse L:** `25%` cache hit cuts effective scan to `1.5 TB`. `dur = 0.5 + 1.5/1.2 = 1.75m` (`<= 5m` SLA). Hourly billing charges `(1.75 / 60) * $24.00 = $0.70/run`, totaling just **`$504.00/mo`** (provided auto-suspend shuts the warehouse down between hourly runs!).
3. **Spot Spark Cluster:** `dur = 4.0 + 2.0/0.75 = 6.67m` (`sla_ok = False` because of the `4.0m` cluster spin-up delay) at `$768.00/mo` (`$1.07/run`).

**Example 2: Practical pipeline case — Time Travel storage amplification on hourly merges**

```python runnable="python"
def time_travel_storage_tb(active_partition_tb: float, updates_per_day: int, retention_days: int) -> float:
    return round(active_partition_tb * updates_per_day * retention_days, 2)

print("1d Time Travel :", time_travel_storage_tb(0.05, updates_per_day=24, retention_days=1), "TB")
print("30d Time Travel:", time_travel_storage_tb(0.05, updates_per_day=24, retention_days=30), "TB")
```

*Expected printed output:*
- `1d Time Travel : 1.2 TB`
- `30d Time Travel: 36.0 TB`

*Step-by-step trace:*
1. Rewriting `0.05 TB` (`50 GB`) of active partitions `24` times/day generates `1.2 TB/day` of superseded Parquet/micro-partition versions.
2. With `1`-day Time Travel, stale files expire after 24h (`1.2 TB` steady-state overhead).
3. With `30`-day Time Travel on that high-churn table, dead versions accumulate to `1.2 * 30 = 36.0 TB`—paying `30x` extra storage for temporary staging history!

**Example 3: Edge case — cross-AZ Kafka egress elimination with `client.rack`**

```python runnable="python"
stream_mb_s = 50.0
monthly_tb = (stream_mb_s * 86_400 * 30) / 1_000_000.0
cross_az_tb = monthly_tb * (2.0 / 3.0)
usd_per_tb = 20.0  # $0.02/GB cross-AZ transfer
per_group_usd = round(cross_az_tb * usd_per_tb, 2)
print({"monthly_tb": round(monthly_tb, 1), "cross_az_tb": round(cross_az_tb, 1), "no_rack_usd_mo": per_group_usd, "with_client_rack_usd_mo": 0.0})
```

*Expected printed output:* `{'monthly_tb': 129.6, 'cross_az_tb': 86.4, 'no_rack_usd_mo': 1728.0, 'with_client_rack_usd_mo': 0.0}`

*Step-by-step trace:*
1. In a 3-AZ Kafka cluster (`RF=3`), a consumer without rack awareness connects to partition leaders distributed evenly across all 3 AZs—meaning `2/3` (`66.7%`) of all reads cross AZ boundaries.
2. At `50 MB/s` (`129.6 TB/mo`), `86.4 TB/mo` crosses AZs at `$0.02/GB` (`$20/TB`), costing `$1,728.00/mo` *per consumer group* (4 consumer groups = `$6,912/mo` in pure network tax!).
3. Setting `client.rack` on consumers and `RackAwareReplicaSelector` on brokers lets consumers read from the in-sync follower inside their *own* AZ, eliminating that `$1,728/mo` tax immediately.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Running `MERGE INTO target USING source ON target.id = source.id` without a date/partition pruning predicate on `target`, or leaving `DATA_RETENTION_TIME_IN_DAYS = 30` on hourly staging tables.
  *Failure mechanic:* Unpruned `MERGE` scans the entire multi-year target table every hour (blowing per-TB budgets or burning warehouse credits), while 30-day Time Travel retains `720` copies of rewritten partitions.
- ✅ **Right:** Always constrain `MERGE` targets with partition filters (`target.event_date >= CURRENT_DATE - 3`), set short Time Travel (`1–3 days`) on high-churn staging/Silver tables, and run `expire_snapshots` regularly.
- ❌ **Wrong:** Running `SELECT *` repeatedly on a pay-per-TB serverless SQL engine (`$6.25/TB`) for scheduled hourly dashboards, or leaving a Snowflake/Databricks warehouse with `AUTO_SUSPEND = 3600` (1 hour).
  *Failure mechanic:* `SELECT *` reads every unused JSON/text column across petabytes, while a 1-hour auto-suspend keeps hourly clusters billed `24/7` for `1.75`-minute jobs (`34x` wasted credits!).
- ✅ **Right:** Use columnar projection + partition pruning on serverless SQL for sparse queries, and set **`AUTO_SUSPEND = 60` seconds** on hourly warehouses.
- ❌ **Wrong:** Running 3-AZ Kafka consumers without `client.rack` follower fetching or leaving `24/7` peak-sized Flink clusters running overnight.
  *Failure mechanic:* Cross-AZ consumer egress silently rivals broker compute bills, and flat `24/7` peak Flink capacity burns `60–75%` idle compute during low-traffic night hours.
- ✅ **Right:** Enable Kafka `client.rack` local-AZ reads and use reactive/autoscaling Flink pools or scheduled micro-batches where sub-second latency isn't mandatory.

## When to Use & Comparisons

| Workload Pattern | Most Cost-Effective Compute Model | Key FinOps Tuning Lever |
|---|---|---|
| Infrequent, heavily pruned ad-hoc SQL (`< 50 GB/query`) | **Serverless Per-TB SQL** (Athena / BigQuery On-Demand) | Partition pruning + columnar projection (zero idle fee) |
| Frequent hourly dbt merges + concurrent BI dashboards | **Auto-Suspending Warehouse** (Snowflake / Databricks SQL) | `60s` auto-suspend + clustering keys + query caching |
| Heavy multi-TB backfills, ML prep & Bronze->Silver ETL | **Spot Spark on Iceberg** | Ephemeral Spot pools (`60–70%` discount) + `256 MB` compaction |
| Sub-5s continuous fraud/alerting streams | **Kafka + Flink** | `client.rack` local-AZ reads + RocksDB state TTL + autoscaling |

## Key Takeaways

- Cloud data bills are dominated by **compute scans, Time Travel churn, 24/7 idle streaming capacity, and cross-AZ egress**—never raw S3 storage (`$23/TB-mo`).
- Match pricing model to cadence: **Serverless per-TB** shines for sparse pruned reads, **auto-suspending hourly warehouses** beat per-TB on frequent `2 TB` merges (`$504/mo` vs `$9,000/mo`), and **Spot Spark** wins heavy batch ETL.
- Partition-pruned `MERGE` predicates (`event_date >= ...`) and short (`1–3 day`) Time Travel on high-churn tables cut storage/compute waste by `5x–30x`.
- Enable Kafka **`client.rack` follower fetching** in Multi-AZ clusters to eliminate `$10–$20/TB` cross-AZ consumer read taxes.
- Always model **unit economics** (`$/TB scanned`, `$/million events`) during architecture design before locking in vendors or SKUs.
