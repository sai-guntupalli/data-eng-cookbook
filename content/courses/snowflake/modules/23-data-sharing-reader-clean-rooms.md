---
id: sf-23-data-sharing-reader-clean-rooms
moduleId: sf-mod-9
order: 3
title: Secure Data Sharing, Reader Accounts & Clean Rooms
estimatedMinutes: 15
tags: [Data Sharing, Reader Accounts, Clean Rooms, Cross-Region, Zero-Copy]
---

## Zero-Copy External Data Sharing, Reader Accounts, and Clean Rooms

For decades, sharing live data with external partners, vendors, or enterprise customers meant building brittle SFTP/S3 export pipelines: dumping CSV or Parquet snapshots every night, rotating IAM keys, paying double storage, and fielding angry emails whenever a schema changed or an upstream job landed late.

### Zero-Copy Direct Shares Between Snowflake Accounts

Snowflake **Secure Data Sharing** replaces file-shipping ETL entirely. As a data provider, you create a lightweight metadata **Share** pointing to live tables, Dynamic Tables, or **Secure Views** in your account. A consumer Snowflake account mounts that Share as a read-only database in seconds with **zero data movement and zero storage duplication**—querying your live micro-partitions directly using **their own** Virtual Warehouse credits.

### Reader Accounts, Cross-Cloud Listings, and Clean Rooms

When consumers do *not* have Snowflake, live in a different cloud/region, or require strict zero-PII overlap analysis, Snowflake extends the model with **Reader Accounts**, **Cross-Cloud Auto-Fulfillment Listings**, and **Snowflake Data Clean Rooms**—each with distinct billing and security guardrails you must configure carefully.

```diagram title="Snowflake Secure Data Sharing & Reader Accounts"
[Provider Account] (Pays for Base Storage ONLY)
   └── Share Object (Tables / Dynamic Tables / Secure Views ONLY)
          ├──▶ [Consumer SF Account] (Same region: 0 copy, Consumer WH)
          ├──▶ [Auto-Fulfillment Listing] (Cross-region/cloud copy)
          ├──▶ [Reader Account] (Non-SF client; Provider pays compute!)
          └──▶ [Data Clean Room] (Locked templates + min group size)
```

## Direct Share vs. Cross-Region Listings vs. Reader Accounts

| Sharing Option | Consumer Has Snowflake? | Cloud & Region Requirement | Who Pays Storage? | Who Pays Consumer Compute? |
|---|---|---|---|---|
| **Direct Share** | Yes | **Same cloud & same region** | Provider | **Consumer** (own Virtual Warehouse) |
| **Listing + Auto-Fulfillment** | Yes | **Cross-region or Cross-cloud** | Provider (pays for replicated copy) | **Consumer** |
| **Reader Account** | **No** (Provider provisions a managed sub-account) | Same region | Provider | **Provider!** (must cap with Resource Monitors) |
| **Snowflake Clean Room** | Yes | Any (via Marketplace / Clean Room Native App) | Each party keeps own raw data private | Configured per Clean Room workflow |

**How Direct Shares stay zero-copy:** Because Snowflake separates storage from compute within each cloud region, Cloud Services simply grants the consumer account read-only metadata pointers to your encrypted micro-partitions. The moment your ETL pipeline commits a new row in `GOLD.SV_US_CUSTOMERS`, the consumer sees it on their very next query. If the consumer is in a different region (say Azure West Europe while you are on AWS `us-east-1`), **Private Listings with Cross-Cloud Auto-Fulfillment** automatically replicate incremental micro-partition deltas to that target region on a configured schedule (`10 minutes` to `24 hours`).

## Why Shares Enforce `SECURE` Views & `REFERENCE_USAGE`

Snowflake enforces strict compile-time security gates on Share objects:
1. **Standard Views Are Forbidden:** Attempting `GRANT SELECT ON VIEW my_standard_view TO SHARE my_share` fails immediately. Because Standard Views allow optimizer pushdown and Query Profile inspection, an external consumer could probe hidden rows via divide-by-zero tricks or inspect base-table partition counts. Only **`SECURE VIEW`**, **`SECURE UDF`**, base **Tables**, **Dynamic Tables**, and **Iceberg Tables** can be added to a Share.
2. **Cross-Database `REFERENCE_USAGE`:** If your Secure View lives in `SHARE_DB.PUBLIC` and selects from `CORE_DB.GOLD.FACT_ORDERS`, adding the Secure View to a Share requires granting `GRANT REFERENCE_USAGE ON DATABASE CORE_DB TO SHARE my_share;` *first*—explicitly authorizing cross-database sharing without exposing `CORE_DB` directly to the consumer.
3. **Reader Account Billing Trap:** A **Reader Account** (`CREATE MANAGED ACCOUNT ... TYPE = READER`) is a lightweight Snowflake account owned and funded by **you (the Provider)**. Consumers log into your Reader Account to run queries, and **every Virtual Warehouse credit they burn hits your invoice**. Never hand out Reader credentials without a `RESOURCE_MONITOR`, `STATEMENT_TIMEOUT_IN_SECONDS`, and `XSMALL`/`SMALL` auto-suspending warehouse!

## Snowflake Data Clean Rooms (Zero-PII Collaboration)

Sometimes neither company can share raw customer records at all—for example, a retail brand and an ad publisher wanting to measure campaign overlap on hashed emails without either side ever reading the other's customer list. **Snowflake Data Clean Rooms** run as locked-down Native Apps / templates where:
- Both parties link datasets without copying raw PII outside their accounts.
- Queries are restricted to **approved parameterized templates** (no `SELECT *`!).
- Output enforces **minimum aggregation thresholds** (e.g., `HAVING COUNT(DISTINCT user_id) >= 50`) and optional **differential privacy noise**, ensuring no single individual can ever be isolated from small cohorts.

## Worked Examples

Look at `customers_pii` in the `rbac_governance` dataset:

| customer_id | region | email | tier | ltv_usd |
|---|---|---|---|---|
| C-101 | US | ava@acme.io | enterprise | 12400.0 |
| C-102 | EU | ben@beta.de | growth | 3200.0 |
| C-103 | US | claire@gamma.com | starter | 450.0 |

**Example 1: Basic — creating a Direct Share with a Secure View and cross-DB `REFERENCE_USAGE`**

```sql reference="Snowflake Data Sharing DDL"
USE ROLE ACCOUNTADMIN; -- Or a role granted CREATE SHARE

CREATE OR REPLACE SHARE ACME_PARTNER_SHARE;

-- Required if SV_US_CUSTOMERS queries tables inside ANALYTICS_DB from another DB,
-- or grant DB/Schema USAGE directly when sharing from the same DB:
GRANT USAGE ON DATABASE ANALYTICS_DB TO SHARE ACME_PARTNER_SHARE;
GRANT USAGE ON SCHEMA ANALYTICS_DB.GOLD TO SHARE ACME_PARTNER_SHARE;
GRANT SELECT ON VIEW ANALYTICS_DB.GOLD.SV_US_CUSTOMERS TO SHARE ACME_PARTNER_SHARE;

-- Authorize partner's Snowflake ORG.ACCOUNT identifier
ALTER SHARE ACME_PARTNER_SHARE ADD ACCOUNTS = PARTNER_ORG.PROD_US_EAST;

-- Consumer side (run inside PARTNER_ORG.PROD_US_EAST):
-- CREATE DATABASE acme_shared FROM SHARE ACME_ORG.ACME_PROD.ACME_PARTNER_SHARE;
```

*Step-by-step trace:*
- `CREATE SHARE` creates an empty share container (`0` bytes).
- `GRANT USAGE` on `ANALYTICS_DB` and `ANALYTICS_DB.GOLD` plus `GRANT SELECT` on `SV_US_CUSTOMERS` (which must be a `SECURE VIEW`) exposes *only* that view—no other tables inside `GOLD` are visible to the partner.
- `ALTER SHARE ... ADD ACCOUNTS` authorizes `PARTNER_ORG.PROD_US_EAST`, which mounts `acme_shared` in seconds and pays solely for its own consumer queries.

**Example 2: Practical — clean-room style privacy-threshold aggregate query**

Clean Rooms enforce a minimum distinct entity threshold (`HAVING COUNT(DISTINCT customer_id) >= K`, typically `K >= 20–100` in production; demonstrated with `>= 2` on our 3-row sample) so single individuals cannot be inferred from tiny groups:

*(Uses preloaded table `customers_pii` — click **View Setup** to inspect the full input data.)*

```sql runnable="snowflake" dataset="rbac_governance"
SELECT
  region,
  COUNT(DISTINCT customer_id) AS cohort_size,
  ROUND(AVG(ltv_usd), 2) AS avg_ltv_usd
FROM customers_pii
GROUP BY region
HAVING COUNT(DISTINCT customer_id) >= 2
ORDER BY region;
```

*Expected output:*

| region | cohort_size | avg_ltv_usd |
|---|---|---|
| US | 2 | 6425.0 |

*Step-by-step trace:*
1. `GROUP BY region` forms two groups from `customers_pii`: `US` (`C-101` at `12400.0`, `C-103` at `450.0`) and `EU` (`C-102` at `3200.0`).
2. `COUNT(DISTINCT customer_id)` computes `2` for `US` and `1` for `EU`.
3. `HAVING COUNT(DISTINCT customer_id) >= 2` acts as the Clean Room privacy threshold: `US` (`2 >= 2`) passes and outputs `avg_ltv_usd = (12400.0 + 450.0) / 2 = 6425.0`, while `EU` (`1 < 2`) is **suppressed** so `C-102`'s individual `$3,200` LTV can never be leaked!

**Example 3: Edge case — Reader Account billing and `IMPORTED PRIVILEGES` on consumer side**

Two critical edge cases arise in production sharing:
1. **Reader Account Guardrail:** When you run `CREATE MANAGED ACCOUNT client_a TYPE = READER ...`, always log into the Reader Account immediately and create a `RESOURCE_MONITOR` (`ON 90 PERCENT DO SUSPEND`, `ON 100 PERCENT DO SUSPEND_IMMEDIATE`) plus `STATEMENT_TIMEOUT_IN_SECONDS = 300` on their `XSMALL` warehouse—otherwise a client running an unindexed `SELECT *` loop drains *your* Snowflake contract credits.
2. **Consumer Permissions (`IMPORTED PRIVILEGES`):** When a consumer mounts `CREATE DATABASE acme_shared FROM SHARE ...`, standard `GRANT SELECT ON ALL TABLES` fails on shared databases! Consumer admins must run `GRANT IMPORTED PRIVILEGES ON DATABASE acme_shared TO ROLE ROLE_ANALYST;` to expose the shared objects internally.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Provisioning a **Reader Account** for an external client without attaching a `RESOURCE_MONITOR`, `AUTO_SUSPEND`, or `STATEMENT_TIMEOUT_IN_SECONDS`.
  *Failure mechanic:* Reader Account compute bills **the Provider's Snowflake invoice**, so a single runaway dashboard refresh or unclosed BI connection from the client can burn thousands of your credits overnight.
- ✅ **Right:** Configure a small `XSMALL` warehouse with `AUTO_SUSPEND = 60`, `STATEMENT_TIMEOUT_IN_SECONDS = 300`, and a strict monthly **Resource Monitor** inside every Reader Account before sharing credentials.

- ❌ **Wrong:** Trying to share a regular **Standard View** (`CREATE VIEW`) or running `GRANT SELECT ON TABLE acme_shared.gold.tbl TO ROLE analyst` on the consumer side.
  *Failure mechanic:* Snowflake rejects non-secure views from Shares (`Cannot grant SELECT on non-secure view to share`), and consumers cannot use granular `GRANT SELECT` inside a mounted Shared Database (`IMPORTED PRIVILEGES` is required).
- ✅ **Right:** Expose **`CREATE SECURE VIEW`** objects (with `GRANT REFERENCE_USAGE` if spanning databases) on the provider side, and grant **`IMPORTED PRIVILEGES ON DATABASE ...`** to consumer roles.

- ❌ **Wrong:** Exporting daily S3 CSV/Parquet files for a partner who *already* runs Snowflake in the same cloud region, or giving a direct Share to a partner who isn't allowed to see raw overlapping user rows.
  *Failure mechanic:* File exports reintroduce latency, stale data, and S3 egress/maintenance overhead, while a Direct Share lets consumers inspect every unmasked row they are granted.
- ✅ **Right:** Use **Direct Shares** for same-region Snowflake partners, **Auto-Fulfillment Listings** for cross-region/cross-cloud Snowflake partners, and **Snowflake Data Clean Rooms** when overlapping analytics must suppress raw row-level PII.

## When to Use & Comparisons

| Collaboration Scenario | Best Sharing Pattern |
|---|---|
| Partner uses Snowflake in the **same cloud & region** | **Direct Share** (zero copy, consumer pays compute) |
| Partner uses Snowflake in a **different cloud or region** | **Private Listing with Cross-Cloud Auto-Fulfillment** |
| External customer has **no Snowflake account** | **Reader Account** (strict Resource Monitor + `XSMALL` WH) |
| Two organizations computing overlap without exposing raw PII | **Snowflake Data Clean Room** |

**Rule of thumb:** Prefer **Direct Shares** whenever possible (`0` copy, `0` provider compute), check region parity early (cross-region requires Auto-Fulfillment replication storage), and lock down Reader Accounts with hard credit ceilings before onboarding external users.

## Key Takeaways

- **Secure Data Sharing** gives same-region Snowflake consumers live, zero-copy access to tables, Dynamic Tables, and **Secure Views**—while **consumers pay their own compute**.
- Standard views cannot be shared; always wrap shared logic in **`SECURE VIEW`** (and grant `REFERENCE_USAGE` if the view reads from another database).
- **Reader Accounts** let non-Snowflake clients query shared data, but **the Provider pays for all Reader warehouse compute**—always attach Resource Monitors.
- **Cross-Cloud Auto-Fulfillment** handles cross-region/cross-cloud sharing automatically via managed incremental replication.
- **Snowflake Data Clean Rooms** combine locked query templates and aggregation thresholds (`HAVING COUNT(DISTINCT ...) >= K`) so partners analyze overlap without ever seeing raw PII.
