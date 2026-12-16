---
id: sd-08-tiering-retention-gdpr-deletion
moduleId: mod-4
order: 8
title: "Hot / Warm / Cold Tiering, Retention & GDPR/CCPA Deletion"
estimatedMinutes: 15
tags: [Storage Tiering, Retention, GDPR, CCPA, Deletion, Lifecycle]
linkedChallengeIds: [sd-ch-5]
---

## Balancing Lifecycle Storage Economics with Cross-Tier Privacy Erasure

Retaining seven years of petabyte-scale data on fast NVMe or S3 Standard storage destroys cloud budgets, yet deleting historical records prematurely violates financial audit rules and ruins multi-year ML training backtests. **Hot / Warm / Cold storage tiering** resolves that conflict by automatically matching storage medium cost to query frequency as partitions age.

At the exact same time, global privacy regulations—**GDPR** (Article 17) and **CCPA**—mandate the **Right to be Forgotten**: when a user requests deletion, all personally identifiable data for that user must be purged or rendered permanently unreadable within strict statutory timelines (`30–45` days). A pipeline that deletes a user row from Hot Snowflake tables while leaving their raw email sitting inside Warm Silver Parquet files and Cold Glacier Bronze archives fails compliance audits completely.

Lifecycle engineering coordinates two orthogonal axes: **age-based storage transitions** (cutting cost) and **cross-tier erasure propagation** (guaranteeing privacy compliance).

```diagram title="Hot / Warm / Cold Lifecycle & GDPR Erasure"
[0-90d Hot: S3 Std] ──(90d)─▶ [Warm: S3 IA] ──(2y)─▶ [Cold: Glacier]
         ▲                         ▲                     ▲
         └──────────[GDPR Erasure Fan-Out / Crypto-Shred]────────┘
```

## Hot / Warm / Cold Storage Tiering Mechanics

Cloud object stores (S3, GCS, Azure Blob) and modern warehouses separate storage tiers by **base GB-month price**, **retrieval latency**, **minimum storage duration**, and **per-request access fees**:

| Tier | Typical Age Window | Storage Medium | Monthly Cost / TB | Retrieval Latency & Fee Caveat |
|---|---|---|---|---|
| **Hot** | `0 – 90 days` | Warehouse NVMe / S3 Standard | `~$23/TB` (S3) to `~$40/TB` (WH) | Milliseconds–Seconds; free standard reads, no min duration |
| **Warm** | `90 days – 2 years` | S3 Infrequent Access (IA) / GCS Nearline | `~$12.50/TB` (`~45%` cheaper) | Seconds–Minutes; higher per-GB retrieval fee + `30d` min bill |
| **Cold** | `2 – 7 years` | Glacier Flexible / Deep Archive | `~$0.99 – $3.60/TB` (`~95%` cheaper) | `3–12 hours` restore job; expensive bulk restore + `90–180d` min |

**Lifecycle rule design:** Automate transitions using object-prefix or Iceberg partition-age policies (`S3 Lifecycle Rules` or warehouse storage policies). Never move *frequently compacted* active partitions into Warm IA or Cold Glacier—because rewriting or deleting an IA/Glacier object before its `30–180` day minimum duration incurs early-deletion penalty charges! Tiering only applies cleanly once partitions become **read-only or rarely touched** (e.g., `> 90` days old).

## Lakehouse Deletion Physics: Copy-on-Write vs. Merge-on-Read

Deleting a single user (`WHERE user_id = 'u-102'`) inside immutable Parquet files is vastly more expensive than deleting a row in Postgres B-trees. Two lakehouse delete modes trade write amplification against read latency:
- **Copy-on-Write (CoW):** Rewrites every `256 MB` Parquet file containing at least one deleted row into a brand-new file minus that row. Deleting 1,000 scattered users across 1,000 daily partitions can rewrite **terabytes** of data!
- **Merge-on-Read (MoR):** Writes a tiny **Positional or Equality Delete file** (`< 100 KB`) referencing the original Parquet file path and row offset. Queries merge base files with delete markers on the fly, and a weekly/monthly asynchronous compaction job folds delete markers into clean rewritten Parquet files—cutting write amplification by `10x–100x`.

**Critical Iceberg/Delta gotcha:** Executing `DELETE` alone only creates a new table snapshot; the old Parquet files containing the deleted user's PII remain physically on S3 for Time Travel! You **must** run `expire_snapshots` (beyond your `7`-day safety window) and `remove_orphan_files` so S3 physically purges the underlying bytes.

## GDPR / CCPA Erasure Patterns Across Immutable Archives

To delete user PII reliably across Hot, Warm, and Cold without thawing petabytes of Glacier archives every week, choose one of three proven patterns:
1. **Ingress PII Tokenization + Vault (Preferred):** Strip raw PII (`email`, `name`, `phone`, `IP`) at ingress into an isolated, KMS-encrypted **PII Vault** database, writing only opaque `user_token` IDs into Bronze/Silver/Gold. Deleting a user from the single PII Vault renders every historical Warm/Cold Parquet row permanently anonymous with zero archive rewrites!
2. **Crypto-Shredding:** Encrypt each user's PII fields using a dedicated per-user Data Encryption Key (DEK) managed in a key store. On GDPR erasure, destroy that user's DEK—rendering all copies across Hot, Warm, Cold, and immutable backups mathematically unrecoverable instantly.
3. **Batched Monthly MoR Purge + Glacier Skip:** If raw PII *must* live in Hot/Warm Iceberg tables, queue erasure requests in an `erasure_requests` table and execute **batched monthly Merge-on-Read `DELETE`s** (`WHERE user_id IN (...)`) followed by compaction and `expire_snapshots` (keeping Cold archives token-only).

## Worked Examples

Using `finops_and_slas` (`STORAGE_TIERS`) and `privacy_and_dr` (`PII_RECORDS`, `ERASURE_QUEUE`), let's calculate annual tiering savings and audit cross-tier GDPR deletion completeness.

*(Uses preloaded fixtures `STORAGE_TIERS`, `PII_RECORDS`, and `ERASURE_QUEUE` — click **View Setup** to inspect the full input data.)*

Suppose `STORAGE_TIERS` and `PII_RECORDS` hold:
- `STORAGE_TIERS`: Hot (`40 TB` @ `$23/TB-mo`), Warm (`120 TB` @ `$12.50/TB-mo`), Cold (`600 TB` @ `$0.99/TB-mo`) -> `760 TB` total.
- `PII_RECORDS`: `u-101` (`hot`, `is_deleted=False`), `u-102` (`hot`, `is_deleted=True`), `u-102` (`cold`, `is_deleted=False`), `u-103` (`warm`, `is_deleted=False`), with `ERASURE_QUEUE = ['u-102']`.

**Example 1: Basic — calculating annual savings from Hot/Warm/Cold tiering**

```python runnable="python" dataset="finops_and_slas"
tiers = STORAGE_TIERS
tiered_monthly = sum(t["tb"] * t["usd_per_tb_mo"] for t in tiers)
all_hot_monthly = sum(t["tb"] for t in tiers) * 23.0
annual_savings = (all_hot_monthly - tiered_monthly) * 12
print({"all_hot_mo": all_hot_monthly, "tiered_mo": round(tiered_monthly, 2), "annual_savings": round(annual_savings, 2)})
```

*Expected printed output:* `{'all_hot_mo': 17480.0, 'tiered_mo': 3014.0, 'annual_savings': 173592.0}`

*Step-by-step trace:*
1. Total data across all tiers is `40 + 120 + 600 = 760 TB`.
2. Naive all-Hot baseline: `760 TB * $23.00 = $17,480.00/month` (`$209,760/year`).
3. Tiered monthly cost: `(40 * $23.00) + (120 * $12.50) + (600 * $0.99) = $920.00 + $1,500.00 + $594.00 = $3,014.00/month`.
4. Annual savings: `($17,480.00 - $3,014.00) * 12 = $14,466.00 * 12 = $173,592.00/year` (`82.8%` storage cost reduction) while retaining full 7-year auditability.

**Example 2: Practical pipeline case — auditing GDPR deletion completeness across all tiers**

```python runnable="python" dataset="privacy_and_dr"
erasure_set = set(ERASURE_QUEUE)
missed = [
    (r["user_id"], r["tier"])
    for r in PII_RECORDS
    if r["user_id"] in erasure_set and not r["is_deleted"]
]
print("Pending erasure violations:", missed, "| Compliant:", len(missed) == 0)
```

*Expected printed output:* `Pending erasure violations: [('u-102', 'cold')] | Compliant: False`

*Step-by-step trace:*
1. `erasure_set` contains `{'u-102'}`.
2. Scanning `PII_RECORDS`: `u-101` and `u-103` are not in `erasure_set` (skipped).
3. `u-102` in `hot` has `is_deleted = True` (compliant).
4. `u-102` in `cold` has `is_deleted = False` (`not r["is_deleted"]` evaluates `True`), so `('u-102', 'cold')` is flagged in `missed` and `Compliant` returns `False`. An automated GDPR audit gate triggers an alert/remediation job before the 30-day legal SLA expires.

**Example 3: Edge case — handling GDPR deletions on immutable Cold Glacier archives**

```python reference="Two GDPR Patterns for Immutable Archives"
# Option A (Tokenized Vault):
#   Raw Bronze/Warm/Cold store only `user_token` (no email/name/IP).
#   PII lives in one encrypted PII Vault table. Deleting from Vault anonymizes all tiers!
#
# Option B (Merge-on-Read + Periodic Compaction for Hot/Warm Iceberg):
#   Run weekly batched Iceberg DELETE (`WHERE user_id IN (...)`) with `merge-on-read`
#   so deletes write tiny Positional Delete markers instead of rewriting 500 GB partitions.
```

*Step-by-step trace:*
1. Rewriting frozen Cold Glacier archives (`600 TB`) for every individual deletion request requires `3–12h` restore waits, retrieval fees per GB, and massive Spark rewrite compute.
2. Under **Option A**, Cold Glacier files hold only `user_token = "tok_b2d8..."`; purging `u-102` from the Hot PII Vault breaks the link forever across all `760 TB` in milliseconds.
3. Under **Option B**, Hot/Warm analytical tables absorb batched weekly deletions via tiny Merge-on-Read delete files, deferring heavy Parquet rewrites to scheduled compaction + `expire_snapshots`.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Running `DELETE FROM bronze_events WHERE user_id = 123` one user at a time using Copy-on-Write (`CoW`), or forgetting to run `expire_snapshots` afterward.
  *Failure mechanic:* Single-user `CoW` deletes trigger full `256 MB` Parquet file rewrites across hundreds of date partitions (costing hundreds of dollars in compute per request), and un-expired Iceberg snapshots leave old PII files physically intact on S3!
- ✅ **Right:** Tokenize PII at ingress (so lakes hold opaque tokens) or batch GDPR erasures weekly/monthly via **Merge-on-Read (`MoR`)**, followed by compaction and `expire_snapshots` outside the Time Travel window.
- ❌ **Wrong:** Moving frequently updated Silver partitions or 7-day active data into S3 Infrequent Access (IA) or Glacier.
  *Failure mechanic:* S3 IA charges a `30`-day minimum storage penalty and higher `GET` fees; compacting or scanning active IA partitions costs *more* than leaving them on S3 Standard.
- ✅ **Right:** Transition partitions to Warm/Cold only once they cross a stable read-only age threshold (`90 days` -> IA, `2 years` -> Glacier Deep Archive).
- ❌ **Wrong:** Erasing user records only from production Postgres and Hot Snowflake while ignoring Kafka topics, Bronze Parquet, and ML feature snapshots.
  *Failure mechanic:* Violates GDPR Article 17 across analytical replicas; if a backup is ever replayed, the deleted user is silently resurrected!
- ✅ **Right:** Maintain a central **erasure ledger** (`erasure_requests`) audited across every tier, replay-filter Bronze replays against the erasure ledger, and keep Kafka retention short (`3–7 days`) or tokenized.

## When to Use & Comparisons

| GDPR / Lifecycle Strategy | Best When | Engineering Trade-Off / Caveat |
|---|---|---|
| **PII Vault + Ingress Tokenization** | You need multi-year joinable analytics without storing raw PII in lakes | PII Vault becomes a Tier-1 availability dependency at ingress |
| **Batched Iceberg MoR Deletes + Expire Snapshots** | Raw PII columns already live inside Hot/Warm Parquet tables | Must follow with compaction + `expire_snapshots` so bytes physically vanish; adjust Time Travel window (`<= 7d`) |
| **Crypto-Shredding (Per-User DEK)** | Immutable WORM compliance archives must never be rewritten | Requires scalable per-user key management & rotation |
| **Automated Hot -> Warm -> Cold S3 Rules** | Retention spans `> 1 year` with rare historical scans | Glacier restores require `3–12h` lead time; unsuitable for interactive BI |

## Key Takeaways

- Automated storage tiering (`Hot 0–90d -> Warm 90d–2y -> Cold 2–7y`) cuts multi-year storage bills by `70–85%` without sacrificing regulatory history.
- Never tier actively compacted or frequently scanned partitions into Infrequent Access / Glacier; minimum-duration and `GET` fees will backfire.
- GDPR/CCPA erasure is **all-or-nothing across every storage tier, snapshot, and backup**—missing Cold archives or Iceberg Time Travel snapshots leaves you non-compliant.
- Combine **ingress PII tokenization** (or **crypto-shredding**) to keep Cold archives free of raw PII with **batched Merge-on-Read deletes + `expire_snapshots`** for Hot/Warm tables.
- Replay pipelines must consult the erasure ledger so replaying Bronze never resurrects previously forgotten users.
