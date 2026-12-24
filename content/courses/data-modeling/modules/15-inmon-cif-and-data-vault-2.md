---
id: dm-inmon-cif-and-data-vault-2
moduleId: mod-7
order: 1
title: Inmon CIF & Data Vault 2.0 (Hubs, Links, Satellites, PIT & Bridge)
estimatedMinutes: 16
tags: [Inmon, CIF, Data Vault 2.0, Hubs, Links, Satellites, PIT Table]
linkedChallengeIds: [dm-data-vault-pit-assembly]
---

## Enterprise Warehouse Architectures: Inmon CIF and Data Vault 2.0

### Centralized 3NF Warehouses vs. Insert-Only Hash Vaults

Kimball's dimensional Star Schema is the gold standard for BI consumption—yet two other enterprise paradigms remain vital in senior data architecture: **Bill Inmon's Corporate Information Factory (CIF)** and **Dan Linstedt's Data Vault 2.0**.

Inmon's CIF places a centralized, enterprise-wide **3NF Enterprise Data Warehouse (EDW)** at the core as the single source of integrated truth, feeding downstream dimensional data marts.

**Data Vault 2.0** goes further for high-scale, regulated, multi-source enterprises: it decomposes every business concept into **insert-only Hubs, Links, and Satellites** keyed by deterministic cryptographic hashes (`MD5` / `SHA256`).

### Matching Architecture Complexity to Organizational Scale

Understanding when to stay purely Kimball vs. when to adopt Data Vault 2.0 in Silver (feeding Kimball Star Schemas in Gold) prevents two costly extremes: forcing 3× table sprawl onto a 4-person startup, or building fragile, hard-to-audit monolithic ETL in a bank integrating 20 legacy systems.

## Inmon Corporate Information Factory (CIF) vs. Kimball

- **Kimball (Bottom-Up, Dimensional):** Models business processes directly into Star Schemas (facts + conformed dimensions). Delivers BI value in weeks, though integrating a newly acquired company's conflicting customer schemas may require refactoring downstream marts.
- **Inmon CIF (Top-Down, Normalized EDW → Marts):** First integrates all source systems into a subject-oriented, enterprise **3NF** relational warehouse (preserving historical state), then projects departmental Kimball marts downstream. It prioritizes enterprise consistency and zero data redundancy at the cost of slower initial delivery and heavy ETL join complexity.

## Data Vault 2.0 Core Building Blocks (Raw Vault)

Data Vault 2.0 separates **structural identity**, **relationships**, and **descriptive change history** into three strictly **append-only** (never updated or deleted in place!) table types:

```diagram title="Data Vault 2.0 Hub / Link / Satellite Architecture"
[sat_customer_details]          [sat_order_financials]
 (hk_customer, load_ts,          (hk_order, load_ts,
  hash_diff, tier, country)       hash_diff, status, amount)
          │                               │
          ▼                               ▼
   [hub_customer] ◀── [link_customer_order] ──▶ [hub_order]
    (hk_customer,      (hk_link, hk_customer,    (hk_order,
     customer_id,       hk_order, load_ts)        order_id,
     load_ts, src)                                load_ts, src)
```

- **Hub (`hub_customer`):** Stores **unique business keys only** (`hk_customer`, `customer_id`, `load_ts`, `record_source`). Once `'C-1'` enters the Hub, no attribute updates ever touch it—only brand-new business keys are inserted.
- **Link (`link_customer_order`):** Stores **unique relationships** between two or more Hubs (`hk_link`, `hk_customer`, `hk_order`, `load_ts`, `record_source`). Crucially, **all Links are modeled as `M:N`**—even if a relationship is `1:N` today (`1` customer → `N` orders)—so if the business later allows shared orders (`M:N`), the Link schema does not break!
- **Satellite (`sat_customer_details`, `sat_order_financials`):** Stores **all descriptive attributes and full temporal history** hanging off a single Hub or Link (`hk_customer`, `load_ts`, `hash_diff`, `tier`, `country`). Because Satellites are insert-only (recording a new row whenever `hash_diff` changes, never updating `valid_to` on prior rows!), multiple sources (`sat_customer_crm`, `sat_customer_stripe`) load in parallel with **zero row-locking**.

## Why Deterministic Hash Keys Unlock Zero-Lock Parallelism

In traditional 3NF or integer-key Kimball warehouses, loading `link_customer_order` requires waiting for `hub_customer` and `hub_order` to finish inserting so you can look up their newly assigned `AUTO_INCREMENT` integers.

> **Key Idea:** In Data Vault 2.0, `hk_customer = MD5('C-1')`, `hk_order = MD5('O-10')`, and `hk_link = MD5('C-1|O-10')` are computed **statelessly in memory**—allowing `hub_customer`, `hub_order`, `link_customer_order`, and all Satellites to load **simultaneously in parallel**!

*(Best practice: standardize case/trimming on natural keys before hashing, e.g. `MD5(UPPER(TRIM(customer_id)))`, and include a collision-safe delimiter on composite Link keys.)*

## Business Vault (PIT & Bridge) → Gold Information Marts

Raw Vault tables are deliberately normalized for **write speed and auditability**, not BI reads—querying a Hub joined to 5 insert-only Satellites requires 5 correlated `MAX(load_ts)` subqueries! Therefore, Data Vault 2.0 introduces two middle-layer accelerators in the **Business Vault**:

- **Point-in-Time (PIT) Table:** Pre-aligns `(hk_entity, as_of_ts, sat1_load_ts, sat2_load_ts, ...)` on a regular snapshot spine so Gold views perform fast equality joins instead of `MAX(load_ts) <= target_ts` scans.
- **Bridge Table (DV):** Pre-joins multi-hop Hub → Link → Hub chains (`hub_customer → link_cust_order → hub_order → link_order_line`) into a flat key table for fast Gold Star Schema projection.

| Paradigm | Core Storage Shape | Parallel Load & Auditability | BI Query Usability | Ideal Team / Org Fit |
| :--- | :--- | :--- | :--- | :--- |
| **Kimball** | Star Schema (Facts + Dims) | Moderate (requires SK lookups) | **Highest** (1-hop star joins) | Most startups & mid-to-large analytics teams (2–10 sources) |
| **Inmon CIF** | 3NF EDW → Star Marts | Low (3NF FK/update contention) | High (via downstream marts) | Legacy enterprise EDWs with strong central modeling teams |
| **Data Vault 2.0** | Raw Vault (`H/L/S`) → PIT → Star Gold | **Highest** (100% insert-only + hash keys) | Low in Raw Vault; High in Gold Marts | Regulated banking/healthcare, 15+ shifting sources, strict lineage |

## Worked Examples

Inspect `data_vault_core`, containing `hub_customer`, `hub_order`, `link_customer_order`, `sat_customer_details` (`C-1` upgraded `FREE → PRO`), and `sat_order_financials` (`O-10` moved `PLACED → PAID`).

**Example 1: Assembling a Gold Star View from Hubs, Links & Latest Satellites**

Because Satellites are append-only without `valid_to` or `is_current` columns, we project the current state of each entity using `ROW_NUMBER() OVER (PARTITION BY hk ORDER BY load_ts DESC)` and assemble the Gold view across `link_customer_order`:

```sql runnable="sql" dataset="data_vault_core"
WITH latest_cust AS (
  SELECT hk_customer, tier, country,
         ROW_NUMBER() OVER (PARTITION BY hk_customer ORDER BY load_ts DESC) AS rn
  FROM sat_customer_details
),
latest_ord AS (
  SELECT hk_order, status, amount_usd,
         ROW_NUMBER() OVER (PARTITION BY hk_order ORDER BY load_ts DESC) AS rn
  FROM sat_order_financials
)
SELECT
  hc.customer_id,
  ho.order_id,
  sc.tier,
  sc.country,
  so.status,
  so.amount_usd
FROM link_customer_order l
JOIN hub_customer hc ON l.hk_customer = hc.hk_customer
JOIN hub_order ho ON l.hk_order = ho.hk_order
JOIN latest_cust sc ON hc.hk_customer = sc.hk_customer AND sc.rn = 1
JOIN latest_ord so ON ho.hk_order = so.hk_order AND so.rn = 1
ORDER BY ho.order_id;
```

**Expected Output:**

| `customer_id` | `order_id` | `tier` | `country` | `status` | `amount_usd` |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `C-1` | `O-10` | `PRO` | `US` | `PAID` | `150.0` |
| `C-2` | `O-11` | `ENT` | `UK` | `PAID` | `320.0` |

**Step-by-step trace:**
1. `latest_cust` ranks `C-1`'s two Satellite rows: `2025-04-15` (`PRO`) gets `rn = 1`, while `2025-01-01` (`FREE`) gets `rn = 2`.
2. `latest_ord` ranks `O-10`'s two Satellite rows: `14:00` (`PAID`) gets `rn = 1`, while `10:00` (`PLACED`) gets `rn = 2`.
3. Joining `link_customer_order` to both Hubs and filtering `rn = 1` reconstructs current business state cleanly without touching or mutating any historical Satellite row.

**Example 2: Point-in-Time (PIT) Historical Reconstruction Across Satellites**

To know what tier `C-1` held *at the exact timestamp* of each `sat_order_financials` event (essential when building a PIT lookup table or auditing historical orders), correlate `sc.load_ts <= so.load_ts` to find the latest customer Satellite snapshot active at each order event:

```sql runnable="sql" dataset="data_vault_core"
SELECT
  ho.order_id,
  so.load_ts AS order_event_ts,
  sc.tier AS tier_at_order_ts,
  so.status,
  so.amount_usd
FROM link_customer_order l
JOIN hub_order ho ON l.hk_order = ho.hk_order
JOIN sat_order_financials so ON ho.hk_order = so.hk_order
JOIN sat_customer_details sc
  ON l.hk_customer = sc.hk_customer
 AND sc.load_ts = (
   SELECT MAX(sc2.load_ts)
   FROM sat_customer_details sc2
   WHERE sc2.hk_customer = l.hk_customer
     AND sc2.load_ts <= so.load_ts
 )
ORDER BY ho.order_id, so.load_ts;
```

**Expected Output:**

| `order_id` | `order_event_ts` | `tier_at_order_ts` | `status` | `amount_usd` |
| :--- | :--- | :--- | :--- | :--- |
| `O-10` | `2025-05-01 10:00:00` | `PRO` | `PLACED` | `150.0` |
| `O-10` | `2025-05-01 14:00:00` | `PRO` | `PAID` | `150.0` |
| `O-11` | `2025-05-02 11:00:00` | `ENT` | `PAID` | `320.0` |

**Step-by-step trace:**
1. `O-10` emits two events on `2025-05-01` (`10:00 PLACED` and `14:00 PAID`).
2. For `hk_customer = MD5('C-1')`, `sat_customer_details` has snapshots at `2025-01-01` (`FREE`) and `2025-04-15` (`PRO`). Both are `<= 2025-05-01 10:00:00`, so `MAX(sc2.load_ts)` selects `2025-04-15` (`PRO`).
3. Materializing these resolved `(hk, as_of_ts, sat_load_ts)` pointers into a physical **PIT table** once in Business Vault lets downstream Kimball marts join with fast `=` equality instead of re-running correlated `MAX()` subqueries!

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Exposing Raw Data Vault Hubs, Links, and Satellites directly to Tableau, Looker, or business analysts. Writing 6-table temporal `MAX(load_ts)` joins for every bar chart paralyzes self-serve analytics.
- ✅ **Right:** Treat Raw Vault as your auditable **Silver** layer; materialize **PIT and Bridge** tables in Business Vault and publish clean **Kimball Star Schemas** in Gold for BI consumption.
- ❌ **Wrong:** Applying destructive business transformations (filtering out test accounts, merging duplicate emails, converting currencies) *before* or *inside* Raw Vault Satellites.
- ✅ **Right:** Keep the **Raw Vault 100% lossless** ("all the data, all the time" as received from source); apply cleansing and business rules in **Business Vault** satellites or Gold marts.
- ❌ **Wrong:** Updating Satellite rows in place (`UPDATE sat_customer_details SET valid_to = ...`) to mimic Kimball SCD2. Mutating Satellites breaks Data Vault's insert-only parallelism and creates Delta/Iceberg write contention.
- ✅ **Right:** Keep Satellites strictly **insert-only** (`(hk, load_ts)` PK) and derive `valid_to` or point-in-time pointers downstream inside PIT tables or Gold views.
- ❌ **Wrong:** Adopting Data Vault 2.0 by default for a small 3-person analytics team ingesting only Postgres and Stripe—tripling table count and dbt maintenance without needing multi-source raw auditability.
- ✅ **Right:** Default to **Medallion + Kimball Star Schema** for small-to-mid teams; adopt Data Vault 2.0 when regulatory auditability, frequent source-system churn, and 10+ multi-master sources justify the pattern.

## When to Use & Comparisons

| Architecture Question | Kimball Star Schema | Inmon CIF (3NF EDW) | Data Vault 2.0 |
| :--- | :--- | :--- | :--- |
| **Need fast time-to-BI with a lean team?** | **Best** | Slow | Overhead-heavy initially |
| **Integrating 15+ sources with conflicting business keys?** | Harder without staging/integration | Good | **Best** (per-source Satellites off shared Hubs) |
| **Strict SOX/HIPAA/GDPR raw-to-gold audit lineage?** | Needs extra CDC/snapshot logs | Moderate | **Built-in** (insert-only, `record_source`, `load_ts`) |
| **Zero-lock parallel lakehouse ingestion?** | Needs SK lookup coordination | Poor (3NF FK locking) | **Best** (stateless deterministic hash keys) |

**Rule of thumb:** Data Vault 2.0 and Kimball are **allies, not enemies**: in large regulated enterprises, Data Vault excels as the **Silver integration & audit layer**, while Kimball Star Schemas remain the **Gold presentation layer** that humans and BI tools actually query.

## Key Takeaways

- **Inmon CIF** centralizes an integrated 3NF EDW before building marts; **Data Vault 2.0** decomposes entities into insert-only **Hubs** (business keys), **Links** (`M:N` relationships), and **Satellites** (temporal attributes).
- Deterministic hash keys (`MD5`/`SHA256`) allow Hubs, Links, and Satellites to load **in parallel** with zero sequence-key locking.
- Keep **Raw Vault** strictly insert-only and lossless; never mutate Satellites in place or bake subjective business filters into Raw Vault tables.
- Always build **PIT / Bridge tables** in Business Vault and expose **Kimball Star Schemas** in Gold so analysts never write raw Hub-Link-Satellite temporal joins.
