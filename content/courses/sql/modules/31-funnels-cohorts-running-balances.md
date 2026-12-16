---
id: sql-31-funnels-cohorts-running-balances
moduleId: mod-10
order: 3
title: Funnel Analysis, Retention Cohorts & Running Balances
estimatedMinutes: 16
tags: [Funnels, Cohorts, Retention, Attribution, Running Balance]
linkedChallengeIds: [sql-ch-19, sql-ch-20, sql-ch-21, sql-ch-23, sql-ch-40]
---

## Modeling Ordered Funnels, Retention Cohorts, Attribution, and Ledger Balances

Once raw event logs are deduplicated and sessionized, growth, product, and finance stakeholders rely on four recurring analytical models:
1. **Strict Ordered Funnels:** What percentage of landing visitors reach `signup`, then `activate`, then `purchase` *in that exact chronological sequence*?
2. **Retention Cohorts:** Out of everyone who first appeared in Week 0 / Month 0, what percentage returned in Period 1, Period 2, and Period 3?
3. **Marketing Attribution:** Which touchpoint (`first_touch` vs. `last_touch`) inside a 30-day lookback window gets credit for a conversion?
4. **Running Ledger Balances:** Tracking cumulative account cash balances, inventory stock-on-hand, or identifying the exact date an account crosses a milestone.

Every one of these patterns is a staple of Senior Data Engineer interviews and core dbt/Snowflake/BigQuery analytics marts—and each has a classic silent accuracy bug if implemented naively.

## Pattern 1: Strict Ordered Funnel via Conditional `MIN(step_ts)` Pivot

Simply running `SELECT step_name, COUNT(DISTINCT user_id) ... GROUP BY step_name` produces **broken funnels** whenever users skip steps (`landing -> purchase`) or trigger steps out of order! Instead, collapse each user's journey into **1 row** containing each step's earliest timestamp, then enforce monotonic ordering (`t1 <= t2 <= t3`):

```diagram title="Strict Ordered Funnel via Conditional Pivot"
funnel_events (many rows/user)
   ──▶ GROUP BY user_id + MIN(CASE WHEN step='...' THEN step_ts END)
   ──▶ 1 row per user: (t_land, t_sign, t_act, t_purch)
   ──▶ Enforce order: t_land <= t_sign <= t_act <= t_purch
       (NULL at any missing step makes <= UNKNOWN -> cleanly excluded!)
```

Notice why `MIN(step_ts)` works for strictly ordered earliest-completion funnels—and watch its subtle edge case: if a user did `purchase` on `Jan 1` (perhaps a repeat buyer) and then clicked `landing` on `Jan 5`, `MIN(t_purch) < MIN(t_land)`. For multi-attempt funnels where `purchase` *after* a later `landing` should count, pair conditional `LEAD` checks or `MAX(CASE WHEN step = 'purchase' ...)` bounded after `t_land`!

## Pattern 2: Cohort Retention Matrix (`cohort_sizes` Isolation)

Build retention cohorts in four modular CTEs:
1. **`user_periods`:** Deduplicate `(user_id, period)` with `SELECT DISTINCT` so a user clicking 50 times in Month 1 only counts once.
2. **`cohorts`:** Compute `cohort_period = MIN(period)` per `user_id` (`GROUP BY user_id`).
3. **`cohort_sizes`:** Compute `cohort_size = COUNT(*)` per `cohort_period` in a **dedicated CTE**! (Never rely on `MAX(retained_users) OVER (PARTITION BY cohort_period)`—if Period 0 is missing or filtered, that breaks!)
4. **Join & Offset:** Join `cohorts` to `user_periods`, compute `period_offset = DATE_DIFF('month', cohort_period, active_period)`, count `DISTINCT user_id`, and divide by `cohort_size`.

## Pattern 3: Attribution Lookback Windows & Running Ledger Balances

- **First/Last-Touch Attribution:** Always bound the join between `conversions` and `touchpoints` with **`tp.touch_ts <= cv.converted_ts AND tp.touch_ts >= cv.converted_ts - INTERVAL 30 DAYS`**! Without `<= converted_ts`, post-purchase lifecycle emails get falsely credited for purchases that already happened! Use `ARG_MIN(channel, (touch_ts, touch_id))` / `ARG_MAX(...)` (or `ROW_NUMBER()` in Postgres).
- **Running Ledger Balances:** Compute cumulative balance via `SUM(signed_amount) OVER (PARTITION BY account_id ORDER BY tx_ts ASC, tx_id ASC ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)`. Note two mandatory rules: (1) include `tx_id` as a unique tie-breaker plus explicit `ROWS` frame so simultaneous deposits/withdrawals never lump together in default `RANGE`; (2) if an account starts with a non-zero opening balance or needs a strict non-negative balance check, track `MIN(running_bal)` or filter `WHERE running_bal >= threshold` in an outer CTE (`ORDER BY tx_ts LIMIT 1` / `QUALIFY ROW_NUMBER() = 1` finds the first milestone date!).

## Worked Examples

**Example 1: Basic — strict ordered 4-step conversion funnel (`funnel_logs`)**

*(Uses preloaded table `funnel_events` — click **View Setup** to inspect the full input data.)*

Look at the 4 users in `funnel_events` (`funnel_logs`):
- **User `10`:** `landing (Jan 1 10:00)` -> `signup (Jan 1 10:05)` -> `activate (Jan 2 09:00)` -> `purchase (Jan 5 12:00)`
- **User `11`:** `landing (Jan 2 11:00)` -> `signup (Jan 2 11:10)` -> `purchase (Jan 6 10:00)` (**skipped `activate`!**)
- **User `12`:** `landing (Jan 6 08:00)` only
- **User `13`:** `signup (Jan 6 09:00)` only (**skipped `landing`!**)

Compute strict step counts enforcing `landing -> signup -> activate -> purchase`:

```sql runnable="sql" dataset="funnel_logs"
WITH user_steps AS (
  SELECT
    user_id,
    MIN(CASE WHEN step_name = 'landing'  THEN step_ts END) AS t_land,
    MIN(CASE WHEN step_name = 'signup'   THEN step_ts END) AS t_sign,
    MIN(CASE WHEN step_name = 'activate' THEN step_ts END) AS t_act,
    MIN(CASE WHEN step_name = 'purchase' THEN step_ts END) AS t_purch
  FROM funnel_events
  GROUP BY user_id
)
SELECT
  COUNT(t_land) AS landing_users,
  COUNT(CASE WHEN t_land <= t_sign THEN 1 END) AS signup_users,
  COUNT(CASE WHEN t_land <= t_sign AND t_sign <= t_act THEN 1 END) AS activate_users,
  COUNT(CASE WHEN t_land <= t_sign AND t_sign <= t_act AND t_act <= t_purch THEN 1 END) AS purchase_users
FROM user_steps;
```

**Expected Output:**

| `landing_users` | `signup_users` | `activate_users` | `purchase_users` |
|---|---|---|---|
| `3` | `2` | `1` | `1` |

**Step-by-step trace:**
1. `user_steps` pivots `9` event rows into `4` user rows.
2. `COUNT(t_land)` ignores `NULL` (`User 13`), counting Users `10, 11, 12` = `3`.
3. `t_land <= t_sign` holds for Users `10` and `11` (`2`). User `13` has `t_land = NULL`, so `NULL <= t_sign` evaluates to `UNKNOWN` and `COUNT(CASE ...)` skips `13`!
4. `t_sign <= t_act` holds only for User `10` (`1`). User `11` has `t_act = NULL`, so both `activate_users` and `purchase_users` exclude `11` (`[3, 2, 1, 1]`)—guaranteeing a strictly monotonic funnel!

**Example 2: Practical pipeline case — Cohort Retention Matrix (`events_stream`)**

*(Uses preloaded table `events` — click **View Setup** to inspect the full input data.)*

In `events`, Users `1` and `2` first appear on `2025-01-01`, while User `3` first appears on `2025-01-02`. Compute daily retention rates by `cohort_date` and `day_offset`:

```sql runnable="sql" dataset="events_stream"
WITH user_days AS (
  SELECT DISTINCT user_id, event_date
  FROM events
),
cohorts AS (
  SELECT user_id, MIN(event_date) AS cohort_date
  FROM user_days
  GROUP BY user_id
),
cohort_sizes AS (
  SELECT cohort_date, COUNT(*) AS cohort_size
  FROM cohorts
  GROUP BY cohort_date
)
SELECT
  c.cohort_date,
  DATE_DIFF('day', c.cohort_date, ud.event_date) AS day_offset,
  cs.cohort_size,
  COUNT(DISTINCT ud.user_id) AS retained_users,
  ROUND(100.0 * COUNT(DISTINCT ud.user_id) / cs.cohort_size, 2) AS retention_pct
FROM cohorts c
JOIN user_days ud ON ud.user_id = c.user_id
JOIN cohort_sizes cs ON cs.cohort_date = c.cohort_date
GROUP BY c.cohort_date, day_offset, cs.cohort_size
ORDER BY c.cohort_date, day_offset;
```

**Expected Output:**

| `cohort_date` | `day_offset` | `cohort_size` | `retained_users` | `retention_pct` |
|---|---|---|---|---|
| `2025-01-01` | `0` | `2` | `2` | `100.0` |
| `2025-01-01` | `1` | `2` | `2` | `100.0` |
| `2025-01-01` | `2` | `2` | `1` | `50.0` |
| `2025-01-01` | `3` | `2` | `1` | `50.0` |
| `2025-01-01` | `4` | `2` | `1` | `50.0` |
| `2025-01-02` | `0` | `1` | `1` | `100.0` |

**Step-by-step trace:**
1. `cohorts` assigns `(1, 2025-01-01)`, `(2, 2025-01-01)`, and `(3, 2025-01-02)`, so `cohort_sizes` gives `2025-01-01 -> 2` and `2025-01-02 -> 1`.
2. Joining `cohorts` with `user_days` computes `day_offset = DATE_DIFF('day', cohort_date, event_date)`:
   - Offset `0`: Users `1` and `2` active (`2 / 2 = 100.0%`).
   - Offset `1` (`Jan 2`): Users `1` and `2` active (`2 / 2 = 100.0%`).
   - Offset `2` (`Jan 3`): User `1` active (`1 / 2 = 50.0%`).
   - Offset `3` (`Jan 4`): User `2` active (`1 / 2 = 50.0%`).
   - Offset `4` (`Jan 5`): User `1` active (`1 / 2 = 50.0%`).
3. Note an important subtlety: if **zero** users from the `Jan 1` cohort returned on `Jan 6` (offset `5`), that row is omitted here; for dense BI matrices, `CROSS JOIN` `cohort_sizes` with a date/offset spine `0..N` and `LEFT JOIN` activity counts so missing offsets display `0.0%` instead of vanishing!

**Example 3: Edge case — bounded attribution lookback window (`funnel_logs`)**

*(Uses preloaded table(s) `campaigns`, `touchpoints`, `conversions` — click **View Setup** to inspect the full input data.)*

Attribute each conversion in `conversions` to its first-touch and last-touch `channel` within `[converted_ts - 30 DAYS, converted_ts]`:

```sql runnable="sql" dataset="funnel_logs"
SELECT
  cv.conversion_id,
  ARG_MIN(cp.channel, (tp.touch_ts, tp.touch_id)) AS first_touch_channel,
  ARG_MAX(cp.channel, (tp.touch_ts, tp.touch_id)) AS last_touch_channel,
  cv.revenue
FROM conversions cv
JOIN touchpoints tp
  ON tp.user_id = cv.user_id
  AND tp.touch_ts <= cv.converted_ts
  AND tp.touch_ts >= cv.converted_ts - INTERVAL 30 DAYS
JOIN campaigns cp ON cp.campaign_id = tp.campaign_id
GROUP BY cv.conversion_id, cv.revenue
ORDER BY cv.conversion_id;
```

**Expected Output:**

| `conversion_id` | `first_touch_channel` | `last_touch_channel` | `revenue` |
|---|---|---|---|
| `100` | `organic_search` | `email` | `500.0` |
| `101` | `paid_social` | `organic_search` | `300.0` |

**Step-by-step trace:**
1. Conversion `100` (`user_id = 10`, `2025-01-05 12:00`) matches 3 prior touchpoints: `Jan 1` (`organic_search`), `Jan 3` (`paid_social`), and `Jan 4` (`email`). `ARG_MIN` picks `organic_search` and `ARG_MAX` picks `email`.
2. Conversion `101` (`user_id = 11`, `2025-01-06 10:00`) matches `Jan 2` (`paid_social`) and `Jan 5` (`organic_search`).
3. Using `LEFT JOIN` instead of `INNER JOIN` on `touchpoints` preserves "direct/organic" conversions that have zero prior marketing touches (`first_touch_channel = NULL` -> `COALESCE(..., 'direct')`) instead of silently dropping revenue!

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Computing funnel conversion rates with `SELECT step_name, COUNT(DISTINCT user_id) FROM funnel_events GROUP BY step_name`—counts users who jumped straight to `signup` or `purchase` without completing earlier steps, creating impossible `> 100%` step-to-step conversion rates!
- ✅ **Right:** Pivot `MIN(CASE WHEN step_name = ... THEN step_ts END)` per `user_id` and enforce monotonic inequalities (`t_land <= t_sign AND t_sign <= t_act ...`) across every stage.

- ❌ **Wrong:** Deriving `cohort_size` inside the final `SELECT` with `MAX(COUNT(DISTINCT user_id)) OVER (PARTITION BY cohort_date)`—fails completely if Day 0 rows were filtered out by a downstream `WHERE` or if users weren't active on Day 0!
- ✅ **Right:** Compute `cohort_size` inside a dedicated `cohort_sizes` CTE straight from `cohorts` (`GROUP BY cohort_date`).

- ❌ **Wrong:** Joining `conversions` to `touchpoints` on `user_id` only without `tp.touch_ts <= cv.converted_ts` (leaks future post-purchase emails into attribution!) or using `INNER JOIN` when organic conversions with zero touches must still appear in total revenue.
- ✅ **Right:** Enforce `tp.touch_ts <= cv.converted_ts AND tp.touch_ts >= cv.converted_ts - INTERVAL 30 DAYS` and use `LEFT JOIN` + `COALESCE(..., 'direct')` when unattributed conversions belong in the report.

- ❌ **Wrong:** Computing a running account balance via `SUM(amount) OVER (PARTITION BY acct_id ORDER BY tx_date)` without a unique tie-breaker or `ROWS` frame (two same-day transactions show identical balances!).
- ✅ **Right:** Write `SUM(signed_amount) OVER (PARTITION BY acct_id ORDER BY tx_ts, tx_id ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)`.

## When to Use & Comparisons

| Analytics Pattern | Core SQL Primitives | Critical Correctness Guard |
|---|---|---|
| **Strict Ordered Funnel** | `MIN(CASE WHEN step = ... THEN ts END)` + `t1 <= t2` | Verify step order & NULL handling per stage |
| **Cohort Retention Matrix** | `MIN(period)` cohort CTE + `cohort_sizes` CTE + `DATE_DIFF` | Deduplicate `(user_id, period)` first; use spine for zero-retention cells |
| **First/Last-Touch Attribution** | `ARG_MIN` / `ARG_MAX` (or `ROW_NUMBER`) + `LEFT JOIN` | Bound `[converted_ts - 30d, converted_ts]` to stop future leakage |
| **Running Ledger Balance / Milestone** | `SUM(delta) OVER (PARTITION BY id ORDER BY ts, id ROWS ...)` | Explicit `ROWS` frame + unique tie-breaker; `QUALIFY` / `ROW_NUMBER = 1` for milestone date |

**Rule of thumb:** Always isolate **grain changes** in explicit CTEs (`user_steps`, `user_days`, `cohorts`, `cohort_sizes`)—every subtle bug in funnels, cohorts, and attribution comes from mixing raw event grain with user/cohort denominators in the same query block!

## Key Takeaways

- Build **strict ordered funnels** by pivoting `MIN(step_ts)` per `user_id` and chaining `t1 <= t2 <= t3` inequalities so skipped or out-of-order events never inflate later stages.
- Build **retention cohorts** by deduplicating `(user_id, period)` first, finding `MIN(period)` per user, and isolating `cohort_size` in its own CTE.
- Always bound **marketing attribution** joins with `touch_ts <= converted_ts` and a lookback window (`>= converted_ts - INTERVAL 30 DAYS`), using `LEFT JOIN` to keep direct conversions.
- Use `ARG_MIN`/`ARG_MAX` with tuple tie-breakers `(ts, id)` for fast `O(N)` first/last-touch aggregation.
- For **running ledger balances**, always specify `ORDER BY tx_ts, tx_id ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW` so same-timestamp transactions accumulate deterministically.
