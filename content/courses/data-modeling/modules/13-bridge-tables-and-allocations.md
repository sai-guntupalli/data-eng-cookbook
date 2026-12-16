---
id: dm-bridge-tables-and-allocations
moduleId: mod-6
order: 1
title: Many-to-Many Bridge Tables, Allocation Factors & Multi-Valued Dimensions
estimatedMinutes: 15
tags: [Bridge Table, Many-to-Many, Allocation Weight, Multi-Valued Dimension]
linkedChallengeIds: [dm-bridge-weighted-allocation]
---

## Modeling Many-to-Many Dimensions with Weighted and Impact Bridge Tables

### When Real Entities Break the N:1 Star Assumption

Star Schemas operate on a clean `N:1` assumption: every row in a fact table points to **one** row in each dimension (`one order line → one product, one customer, one date`). Real-world business processes constantly break that assumption. An enterprise SaaS deal is co-owned by two account executives splitting commission `60% / 40%`; a hospital claim carries five ICD-10 diagnosis codes; a marketing touchpoint attributes a conversion across three ad channels.

If you join a fact table directly to a multi-valued dimension (`fact_sales JOIN rep_list ON sale_id`), revenue silently doubles or triples—destroying financial reconciliation. Conversely, stuffing `rep_1`, `rep_2`, `rep_3` columns onto the fact table breaks the instant four reps co-sell a strategic deal and forces ugly `WHERE rep_1 = ? OR rep_2 = ?` filters.

### Bridge Tables: Weighted Allocation vs. Impact Contracts

**Bridge Tables** resolve `M:N` fact-to-dimension relationships cleanly inside a Star Schema and support two mathematically distinct reporting contracts: **weighted allocation** (sums reconcile to 100% of company revenue) and **unweighted impact** (total deal volume touched by each member).

## Bridge Table Mechanics & Group Keys

Instead of placing `rep_id` directly on `fact_sales_group`, we introduce an abstract **group key** (`account_group_id`) on the fact table and connect it to `dim_rep` through a **Bridge Table** (`bridge_account_rep`):

```diagram title="Bridge Table Resolving Fact-to-Dimension M:N"
[fact_sales_group]        [bridge_account_rep]          [dim_rep]
 sale_id | group | rev     group | rep_id | weight       rep_id | name
---------+-------+-----   -------+--------+--------     --------+------
 S-10    | AG-1  | 1000    AG-1  | REP-1  | 0.60         REP-1  | Alice
 S-11    | AG-1  |  500    AG-1  | REP-2  | 0.40         REP-2  | Bob
                           AG-2  | REP-2  | 0.25         REP-3  | Cara
Rule: SUM(allocation_weight) = 1.00 per group_id!
```

Notice that multiple sales sharing the exact same co-ownership split (`S-10` and `S-11` under `AG-1`) share **one** reusable group key—preventing the bridge table from growing linearly with every transaction!

## Allocation Weighting Math & Conservation Invariant

For any fact row $f$ belonging to group $g$ with revenue $R_f$, let $w_{g,r}$ be the `allocation_weight` assigned to dimension member $r$ in group $g$. Summing allocated revenue across all members $r \in g$ yields:
$$\sum_{r \in g} (R_f \cdot w_{g,r}) = R_f \sum_{r \in g} w_{g,r}$$

For total allocated revenue across all reps to **conserve 100% of company revenue** ($= R_f$), every group key $g$ must satisfy the strict **unit-sum invariant**:
$$\sum_{r \in g} w_{g,r} = 1.0 \quad \text{with } w_{g,r} > 0$$

Watch out for **fractional rounding drift** when dividing evenly across 3 or 6 members (`1 / 3 = 0.333333`, so `3 × 0.333333 = 0.999999`, losing `$1` per `$1M`!). In financial commission tables, store exact **basis points** (`INTEGER` summing to `10000`, e.g., `3334 + 3333 + 3333 = 10000`) or `DECIMAL(9, 6)` with the remainder penny/weight placed deterministically on the primary rep.

## Weighted Allocation vs. Unweighted Impact Modes

Bridge tables unlock two complementary metrics that must never be confused on the same dashboard:

| Reporting Mode | SQL Formula | Sum Across All Members | Business Question Answered |
| :--- | :--- | :--- | :--- |
| **Weighted Allocation** | `SUM(f.revenue_usd * b.allocation_weight)` | **Equals 100%** of fact total (`$2,300`) | *"How much commissionable revenue does Finance credit to Alice vs. Bob?"* |
| **Unweighted Impact** | `SUM(f.revenue_usd)` + `COUNT(DISTINCT f.sale_id)` | **Exceeds 100%** (counts shared deals once per rep) | *"How much total deal volume did Alice participate in or influence?"* |

## Versioning Bridge Groups Over Time (SCD Type 2)

Suppose `AG-1` splits `60% / 40%` in Q1, and in Q2 management shifts `AG-1` to `50% / 50%`. If you overwrite `bridge_account_rep` for `AG-1` in place, Q1 commission reports retroactively change!

**Solution:** Treat bridge groups like Type 2 dimensions by minting a **versioned group surrogate key** (`account_group_sk`, or `MD5` over `(sorted rep_id:weight pairs)`). `S-10` in Q1 keeps `account_group_sk` pointing to `60/40`, while Q2 sales receive the new `account_group_sk` pointing to `50/50`. Even better: **content-addressed bridge groups** (keyed by the hash of the exact `(rep_id, weight)` set) automatically deduplicate identical splits across accounts and never mutate historical allocations!

## Worked Examples

Inspect `bridge_alloc`, which models `3` enterprise sales totaling `$2,300.0` across `2` co-owned account groups and `4` reps (including `REP-0` `'VP Global'`, who has no direct splits):
- `fact_sales_group`: `S-10` (`AG-1`, `$1,000`), `S-11` (`AG-1`, `$500`), `S-12` (`AG-2`, `$800`).
- `bridge_account_rep`: `AG-1` (`REP-1: 0.60`, `REP-2: 0.40`), `AG-2` (`REP-2: 0.25`, `REP-3: 0.75`).

**Example 1: Weighted Allocation vs. Unweighted Impact Query**

*(Uses preloaded table(s) `dim_rep`, `bridge_account_rep`, `fact_sales_group` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="bridge_alloc"
SELECT
  r.rep_id,
  r.rep_name,
  ROUND(SUM(COALESCE(f.revenue_usd * b.allocation_weight, 0.0)), 2) AS allocated_revenue_usd,
  ROUND(SUM(COALESCE(f.revenue_usd, 0.0)), 2) AS impact_revenue_usd,
  COUNT(DISTINCT f.sale_id) AS touched_sales
FROM dim_rep r
LEFT JOIN bridge_account_rep b ON r.rep_id = b.rep_id
LEFT JOIN fact_sales_group f ON b.account_group_id = f.account_group_id
GROUP BY r.rep_id, r.rep_name
ORDER BY allocated_revenue_usd DESC, r.rep_id;
```

**Expected Output:**

| `rep_id` | `rep_name` | `allocated_revenue_usd` | `impact_revenue_usd` | `touched_sales` |
| :--- | :--- | :--- | :--- | :--- |
| `REP-1` | `Alice Chen` | `900.0` | `1500.0` | `2` |
| `REP-2` | `Bob Patel` | `800.0` | `2300.0` | `3` |
| `REP-3` | `Cara Diaz` | `600.0` | `800.0` | `1` |
| `REP-0` | `VP Global` | `0.0` | `0.0` | `0` |

**Step-by-step trace:**
1. Starting from `dim_rep r` with `LEFT JOIN` keeps `VP Global` (`REP-0`) visible at `$0.0` / `0` sales instead of dropping managers who have no direct bridge entries.
2. `Alice Chen` (`REP-1`) belongs only to `AG-1` (`0.60`), matching `S-10` (`$1,000`) and `S-11` (`$500`): `allocated = 0.60 × ($1,000 + $500) = $900.0`; `impact = $1,500.0` across `2` deals.
3. `Bob Patel` (`REP-2`) appears in *both* `AG-1` (`0.40`) and `AG-2` (`0.25`): `allocated = 0.40 × $1,500 + 0.25 × $800 = $600 + $200 = $800.0`; `impact = $1,500 + $800 = $2,300.0` across all `3` deals.
4. `Cara Diaz` (`REP-3`) receives `0.75 × $800 = $600.0` allocated and `$800.0` impact.
5. **Reconciliation proof:** Sum of `allocated_revenue_usd` across all reps is `$900 + $800 + $600 + $0 = $2,300.0`—100% equal to `SUM(fact_sales_group.revenue_usd)`! By contrast, `impact_revenue_usd` sums to `$4,600.0` (`2×`), which is strictly non-additive across reps.

**Example 2: Bridge Weight Integrity Audit (Must Sum to 1.0)**

Run this check in CI/dbt tests before downstream commission reports execute—any group whose weights drift away from `1.0` fails the build immediately:

```sql runnable="sql" dataset="bridge_alloc"
SELECT
  account_group_id,
  ROUND(SUM(allocation_weight), 6) AS total_weight
FROM bridge_account_rep
GROUP BY account_group_id
HAVING ABS(SUM(allocation_weight) - 1.0) > 1e-6;
```

**Expected Output:** `0` rows (`AG-1 = 0.6 + 0.4 = 1.0`, `AG-2 = 0.25 + 0.75 = 1.0`).

**Step-by-step trace:**
1. Grouping `bridge_account_rep` by `account_group_id` checks each split group independently.
2. Using tolerance `ABS(SUM(allocation_weight) - 1.0) > 1e-6` guards against binary floating-point representation noise (e.g., `0.3333333 + 0.6666667`) while catching real missing/over-allocated splits (`0.95` or `1.10`).

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Letting analysts join `fact_sales_group` directly to `bridge_account_rep` and run `SUM(revenue_usd)` without `allocation_weight`, then summing across reps on an executive scorecard (`$4,600` instead of `$2,300`).
- ✅ **Right:** Explicitly name and separate `allocated_revenue_usd` (`SUM(revenue * weight)`, additive across reps) from `impact_revenue_usd` (`SUM(revenue)`, non-additive across reps) in your semantic layer.
- ❌ **Wrong:** Overwriting `allocation_weight` in place inside `bridge_account_rep` when rep splits change next quarter—silently rewriting closed Q1 and Q2 revenue history.
- ✅ **Right:** Mint immutable, versioned or content-addressed bridge group keys (`account_group_sk`) so historical facts remain permanently pinned to the split active at transaction time.
- ❌ **Wrong:** Modeling multi-valued dimensions (`diagnosis_1`, `diagnosis_2`, `diagnosis_3`, or `rep_1`, `rep_2`) as wide numbered columns on the fact table. Queries become `OR` nightmares and fail the moment a 4th item arrives.
- ✅ **Right:** Model arbitrary `M:N` cardinality through a **Bridge Table** with an explicit `allocation_weight` (or equal `1.0 / member_count` weighting if unweighted rollups aren't desired).
- ❌ **Wrong:** Using `SUM(revenue_usd * allocation_weight)` inside a query that *also* joins a second unaggregated `1:N` table (such as `fact_shipments`), multiplying the weighted revenue again.
- ✅ **Right:** Maintain strict grain discipline: apply bridge allocations only at the exact grain keyed to `account_group_id`.

## When to Use & Comparisons

| Modeling Alternative | Reconciliation Math | Handles Arbitrary N? | Best Use Case |
| :--- | :--- | :--- | :--- |
| **Weighted Bridge Table** | `SUM(rev * weight) = 100%` | Yes (`1` to `100+`) | Commission splits, multi-touch attribution, multi-diagnosis claims |
| **Fixed `rep_1, rep_2` Columns** | Fragile manual SQL | No (breaks at `N+1`) | Never recommended in analytical warehouses |
| **Array / `LIST` Column on Fact** | Requires `UNNEST` + weight calculation anyway | Yes | Compact event ingestion before flattening into Silver/Gold Bridge |
| **Equal `1 / COUNT` Split** | `SUM = 100%`, loses business split nuance | Yes | Multi-tag categorization (e.g., 2 genres per movie = `0.5` each) |

**Rule of thumb:** Whenever a fact row maps to `1..N` members of a dimension, reach for a **Bridge Table** with an audited `SUM(allocation_weight) = 1.0` constraint per group key, and publish both weighted (reconciled) and unweighted (impact) metric definitions explicitly.

## Key Takeaways

- Use a **Bridge Table** whenever a single fact row maps to multiple dimension members (`M:N`), linking both sides via a shared group key (`account_group_id` / `account_group_sk`).
- Enforce `SUM(allocation_weight) = 1.0` per group key in pipeline tests so **weighted allocation** sums conserve 100% of company fact totals.
- Separate **weighted allocation** (commission/financial rollups) from **unweighted impact** ("deals touched") in metric naming and semantic governance.
- Version bridge groups (via SCD2 or content-addressed hashes) so split changes never rewrite historical allocations.
