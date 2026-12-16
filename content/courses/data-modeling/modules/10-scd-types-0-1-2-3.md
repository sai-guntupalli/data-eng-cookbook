---
id: dm-scd-types-0-1-2-3
moduleId: mod-5
order: 1
title: SCD Types 0, 1, 2 & 3 (Overwrite vs History Tracking)
estimatedMinutes: 15
tags: [SCD Type 0, SCD Type 1, SCD Type 2, SCD Type 3, Versioning, History]
linkedChallengeIds: [dm-scd2-next-state, dm-scd2-interval-audit]
---

## Preserving Historical Dimension State with Slowly Changing Dimensions

### Why In-Place Overwrites Corrupt Historical Reports

In live operational applications, entities change constantly: customers upgrade subscription tiers, move cities, or switch account executives. If your analytical warehouse blindly mirrors those updates by overwriting `dim_customer.tier` from `'FREE'` to `'ENTERPRISE'` in place, every historical 2024 order placed while the customer was `'FREE'` suddenly looks like `'ENTERPRISE'` revenue—destroying cohort retention charts and rewriting past sales commissions.

### Per-Attribute Strategies: Types 0, 1, 2, and 3

**Slowly Changing Dimensions (SCD)** formalize the exact state-transition rules for how dimension attributes respond to upstream changes over time. Kimball's core toolkit defines four primary strategies—**Type 0** (immutable), **Type 1** (overwrite), **Type 2** (full historical row versioning), and **Type 3** (previous + current column)—and a single dimension table often mixes different types across different columns!

Choosing the right SCD type per attribute, enforcing gap-free half-open intervals `[valid_from, valid_to)`, and guarding against SQL `NULL` comparison traps separates trustworthy historical warehouses from dashboards that shift retroactively every morning.

## SCD Types 0, 1, 2 & 3 State-Transition Mechanics

| SCD Type | State-Transition Behavior | History Retained | Surrogate Key Impact | Best-Fit Attributes |
| :--- | :--- | :--- | :--- | :--- |
| **Type 0 (Retain Original)** | Reject or ignore all subsequent changes after initial insert | Original birth value only | None (1 row per natural key) | `signup_date`, `birth_date`, `original_acquisition_channel` |
| **Type 1 (Overwrite)** | Update attribute value directly in place on existing row(s) | **None** (latest truth only) | None (reuses existing `_sk`) | Typo corrections, `email`, `phone`, `product_description` |
| **Type 2 (Add New Row)** | Expire current row (`valid_to = new_from`, `is_current = false`) and insert a new row (`is_current = true`) | **Complete timeline** of every state change | **New `_sk`** issued for every historical version | `tier`, `region`, `account_owner`, `commission_rate` |
| **Type 3 (Add Attribute Column)** | Shift `current_<col>` into `prior_<col>` and write new value to `current_<col>` | **Current + 1 prior** state (or original + current) | None (1 row per natural key) | Sales territory re-orgs (*"old vs. new region"* comparison) |

Notice that **columns on the same table can use mixed SCD rules**: on `dim_customer`, `signup_date` is Type 0, `email` is Type 1 (overwrite across all versions of `C-1` when fixed), and `tier` + `region` are Type 2 triggers (only changes to these columns split a new version row!).

## Why SCD Type 2 Requires Half-Open Intervals `[valid_from, valid_to)`

When modeling Type 2 validity ranges, engineers sometimes store closed inclusive dates (`valid_from = 2025-01-01`, `valid_to = 2025-02-28`) and query with `BETWEEN`. That pattern fails immediately in two ways:
1. **Midnight / Sub-Day Gaps:** An order at `2025-02-28 14:30:00` fails `<= TIMESTAMP '2025-02-28 00:00:00'` unless every `valid_to` is manually hacked to `23:59:59.999999`.
2. **Boundary Double-Matches:** Using `2025-03-01` as both old `valid_to` and new `valid_from` with `BETWEEN` matches *both* `sk=101` and `sk=102` on `2025-03-01`, silently doubling that day's revenue!

**Half-open intervals `[valid_from, valid_to)`** solve both cleanly: the old row's `valid_to` equals the exact `valid_from` of the next row, the active row holds sentinel `valid_to = '9999-12-31'`, and every temporal join uses `event_ts >= valid_from AND event_ts < valid_to`.

```diagram title="SCD Type 2 Half-Open Interval Timeline [valid_from, valid_to)"
C-1: [2025-01-01, 2025-03-01) FREE        ──▶ sk=101, is_current=false
     [2025-03-01, 2025-06-01) PRO         ──▶ sk=102, is_current=false
     [2025-06-01, 9999-12-31) ENTERPRISE  ──▶ sk=103, is_current=true

Order on 2025-03-01:
  >= 2025-01-01 AND < 2025-03-01  ──▶ FALSE (sk=101)
  >= 2025-03-01 AND < 2025-06-01  ──▶ TRUE  (sk=102)
```

## Null-Safe Change Detection (`IS DISTINCT FROM` vs `<>`)

In SQL three-valued logic, comparing `NULL <> 'US-WEST'` evaluates to `UNKNOWN` (falsy in `WHERE`), *not* `TRUE`! If a customer's `region` starts as `NULL` and later gets populated as `'US-WEST'`, a naive `WHERE cur.region <> u.region` silently drops the update forever. Similarly, `NULL = NULL` is `UNKNOWN`, causing naive anti-no-op checks to treat unchanged `NULL`s as constant changes—emitting duplicate rows every night!

Always compare Type 2 attributes using **`IS DISTINCT FROM`** (which treats `NULL` as equal to `NULL` and distinct from any non-null value) or via a `COALESCE`-padded **`hash_diff`**.

## Handling Same-Day & Out-of-Order Changes

If a staging batch contains multiple updates for `C-1` on the same `effective_date` (or a backfill reprocesses historical snapshots), deduplicate staging to the latest intra-day state per `(customer_id, effective_date)` before running `LEAD(valid_from)` to compute `valid_to`—otherwise two rows get identical `valid_from = valid_to` zero-width intervals!

## Worked Examples

Inspect `dim_scd2`, where `dim_customer_scd2` holds existing Type 2 history (`C-1` 3 rows, `C-2` 1 row, `C-3` 2 rows) and `stg_customer_updates` brings three incoming records on `2025-07-01` / `2025-05-01`:
- `C-2`: `'FREE'` → `'PRO'` on `2025-07-01` (genuine attribute change).
- `C-3`: `'PRO'`, `'EU-CENTRAL'` on `2025-07-01` (matches current row → **no-op**!).
- `C-4`: `'ENTERPRISE'`, `'AP-SOUTH'` on `2025-05-01` (**brand-new** customer).

**Example 1: Idempotent SCD Type 2 Next-State Build (`IS DISTINCT FROM` + `LEAD`)**

*(Uses preloaded table(s) `dim_customer_scd2`, `stg_customer_updates` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="dim_scd2"
WITH changed_or_new AS (
  SELECT u.customer_id, u.tier, u.region, u.effective_date AS valid_from
  FROM stg_customer_updates u
  LEFT JOIN dim_customer_scd2 cur
    ON u.customer_id = cur.customer_id
   AND cur.is_current = true
  WHERE cur.customer_id IS NULL
     OR cur.tier IS DISTINCT FROM u.tier
     OR cur.region IS DISTINCT FROM u.region
),
combined AS (
  SELECT customer_id, tier, region, valid_from FROM dim_customer_scd2
  UNION ALL
  SELECT customer_id, tier, region, valid_from FROM changed_or_new
),
rebuilt AS (
  SELECT
    customer_id,
    tier,
    region,
    valid_from,
    LEAD(valid_from) OVER (PARTITION BY customer_id ORDER BY valid_from) AS next_from
  FROM combined
)
SELECT
  customer_id,
  tier,
  region,
  CAST(valid_from AS VARCHAR) AS valid_from,
  CAST(COALESCE(next_from, DATE '9999-12-31') AS VARCHAR) AS valid_to,
  next_from IS NULL AS is_current
FROM rebuilt
ORDER BY customer_id, valid_from;
```

**Expected Output:**

| `customer_id` | `tier` | `region` | `valid_from` | `valid_to` | `is_current` |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `C-1` | `FREE` | `US-EAST` | `2025-01-01` | `2025-03-01` | `false` |
| `C-1` | `PRO` | `US-EAST` | `2025-03-01` | `2025-06-01` | `false` |
| `C-1` | `ENTERPRISE` | `US-WEST` | `2025-06-01` | `9999-12-31` | `true` |
| `C-2` | `FREE` | `EU-WEST` | `2025-01-15` | `2025-07-01` | `false` |
| `C-2` | `PRO` | `EU-WEST` | `2025-07-01` | `9999-12-31` | `true` |
| `C-3` | `PRO` | `US-EAST` | `2025-02-01` | `2025-05-01` | `false` |
| `C-3` | `PRO` | `EU-CENTRAL` | `2025-05-01` | `9999-12-31` | `true` |
| `C-4` | `ENTERPRISE` | `AP-SOUTH` | `2025-05-01` | `9999-12-31` | `true` |

**Step-by-step trace:**
1. `changed_or_new` joins `stg_customer_updates` to *only* active rows (`cur.is_current = true`). `C-2` (`FREE` vs `PRO`) and `C-4` (`cur.customer_id IS NULL`) pass; `C-3` (`PRO | EU-CENTRAL` matches `PRO | EU-CENTRAL`) is filtered out, preventing a phantom duplicate version!
2. `combined` unions existing versions with the `2` genuinely changed/new rows.
3. `LEAD(valid_from) OVER (PARTITION BY customer_id ORDER BY valid_from)` automatically computes `valid_to` for every predecessor: `C-2`'s `2025-01-15` row inherits `next_from = 2025-07-01` (`is_current = false`), while `C-2`'s new `2025-07-01` row gets `next_from = NULL` → `valid_to = '9999-12-31'` and `is_current = true`.

**Example 2: SCD Type 3 Side-by-Side Projection (`prior_tier` + `current_tier`)**

When analysts need only a side-by-side "before vs. current" column on one row per customer:

```sql runnable="sql" dataset="dim_scd2"
WITH ordered AS (
  SELECT
    customer_id,
    tier,
    LAG(tier) OVER (PARTITION BY customer_id ORDER BY valid_from) AS prior_tier,
    is_current
  FROM dim_customer_scd2
)
SELECT customer_id, prior_tier, tier AS current_tier
FROM ordered
WHERE is_current = true
ORDER BY customer_id;
```

**Expected Output:**

| `customer_id` | `prior_tier` | `current_tier` |
| :--- | :--- | :--- |
| `C-1` | `PRO` | `ENTERPRISE` |
| `C-2` | `NULL` | `FREE` |
| `C-3` | `PRO` | `PRO` |

**Step-by-step trace:**
1. `LAG(tier)` executes *before* `WHERE is_current = true`, peeking at the immediately preceding version for each customer (`C-1`'s `2025-03-01` `'PRO'` row, and `C-3`'s `'PRO'` row before region changed).
2. `WHERE is_current = true` collapses each customer to a single current row carrying both `prior_tier` and `current_tier`. Notice that `C-1`'s earliest `'FREE'` tier is no longer visible—illustrating Type 3's 1-step memory limit.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Detecting attribute changes with `WHERE cur.tier <> u.tier OR cur.region <> u.region`. Any `NULL → 'US-WEST'` or `'US-WEST' → NULL` transition evaluates to `UNKNOWN`, silently missing the change forever.
- ✅ **Right:** Always use `IS DISTINCT FROM` (or compare `hash_diff` computed with `COALESCE(..., '__NULL__')`).
- ❌ **Wrong:** Modeling Type 2 with closed intervals (`valid_to = 2025-02-28`) and querying with `BETWEEN`. Midnight boundary records either fall into 1-second gaps or match two dimension rows simultaneously!
- ✅ **Right:** Use half-open `[valid_from, valid_to)` intervals with `valid_to = '9999-12-31'` for current rows and join with `>= valid_from AND < valid_to`.
- ❌ **Wrong:** Tracking high-frequency attributes (`last_login_at`, `lifetime_orders_count`, `days_since_signup`) as SCD Type 2 triggers. Every daily login inserts a brand-new row in `dim_customer`, ballooning a 5M-customer table to 1.8B rows!
- ✅ **Right:** Reserve SCD Type 2 for slowly changing categorical attributes (`tier`, `region`, `segment`); move counters to Periodic Fact Snapshots or Type 4 Mini-Dimensions.
- ❌ **Wrong:** Filtering out `is_current = false` *before* running `LAG()` in an SCD Type 3 projection. Once historical rows are filtered out, `LAG()` returns `NULL` for everyone.
- ✅ **Right:** Compute `LAG()` over the full ordered timeline in a CTE first, then filter `WHERE is_current = true` in the outer query.

## When to Use & Comparisons

| Business Requirement | Recommended SCD Type | Why |
| :--- | :--- | :--- |
| **Preserve original attribution forever** (`first_utm_source`, `dob`) | **Type 0** | Rejects overwrites; keeps immutable baseline |
| **Fix typos or non-analytical contact info** (`email`, `spelling`) | **Type 1** | Keeps dimension 1 row per entity; no history bloat |
| **Exact point-in-time historical reporting** (`tier`, `plan`, `owner`) | **Type 2** | Preserves complete timeline with `[valid_from, valid_to)` |
| **Compare before vs. after a single re-org** (`old_region`, `new_region`) | **Type 3** | Side-by-side columns on current row; zero range joins |

**Rule of thumb:** Audit every dimension column explicitly during Logical modeling: assign Type 0 to birth facts, Type 1 to corrections/volatile PII, Type 2 to business-critical segmentation attributes, and Type 3 only when stakeholders want a single before/after comparison column.

## Key Takeaways

- **SCD Type 0** locks original values, **Type 1** overwrites in place, **Type 2** appends full versioned history with new surrogate keys, and **Type 3** adds a single `prior_*` column.
- Always represent Type 2 validity as half-open intervals `[valid_from, valid_to)` using `'9999-12-31'` for active rows so consecutive versions touch seamlessly (`prev.valid_to = curr.valid_from`).
- Use `IS DISTINCT FROM` or `COALESCE`-padded `hash_diff` comparisons so `NULL` transitions are captured accurately and no-op batches never duplicate versions.
- Never put daily counters or rapidly changing metrics into SCD Type 2 triggers—keep Type 2 strictly for slowly changing categorical state.
