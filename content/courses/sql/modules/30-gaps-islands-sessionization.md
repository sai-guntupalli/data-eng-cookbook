---
id: sql-30-gaps-islands-sessionization
moduleId: mod-10
order: 2
title: Gaps, Islands, Consecutive Streaks & Sessionization
estimatedMinutes: 16
tags: [Gaps & Islands, Streaks, Sessionization, Intervals, LAG, Running Sum]
linkedChallengeIds: [sql-ch-09, sql-ch-10, sql-ch-14, sql-ch-16, sql-ch-24]
---

## Grouping Contiguous Streaks and Sessions with Gaps-and-Islands Primitives

### From Isolated Events to Contiguous Runs

Raw telemetry tables store individual timestamped events—user clicks, daily logins, IoT heartbeats, or subscription billing periods.

Product and finance teams rarely think in isolated rows; they ask about **contiguous runs**: *"What is each user's longest login streak?"*, *"Group clicks into 30-minute sessions"*, *"Merge overlapping contracts"*, or *"Find peak concurrent active sessions."*

These problems belong to the classic **Gaps & Islands** family: contiguous blocks of activity are **islands**, and breaks between them are **gaps**.

### Window Primitives Without Procedural Loops

Because SQL has no built-in `FOR` loop to carry a mutable `current_session_id` variable across rows, engineers solve them with two elegant window-function primitives: **Difference-of-Sequences (`val - ROW_NUMBER()`)** for fixed-step streaks and **`LAG` Boundary Flag + Cumulative `SUM`** for arbitrary gaps, sessions, and overlapping intervals.

## Technique 1: Fixed-Step Islands (`val - ROW_NUMBER()`)

Suppose you want to group consecutive integers `[1, 2, 3, 5, 6, 9]` or consecutive calendar dates into contiguous streaks. Observe what happens when both the sorted value and `ROW_NUMBER()` advance by `+1` on every consecutive step:

```diagram title="Date - ROW_NUMBER() Fixed-Step Island Trick"
dedup_date    ROW_NUMBER()   date - rn     Island Group
───────────   ────────────   ───────────   ────────────
2025-01-01    1              2024-12-31    Island A (3 days!)
2025-01-02    2              2024-12-31    Island A
2025-01-03    3              2024-12-31    Island A
2025-01-05    4              2025-01-01    Island B (gap -> jumped!)
```

- Within any contiguous streak, `date` increases by `+1` and `ROW_NUMBER()` increases by `+1`, so their difference `date - rn` stays **constant**—creating a shared grouping key `grp`!
- Whenever a day is skipped (`Jan 3 -> Jan 5`, `+2`), `ROW_NUMBER()` only advances by `+1`, so `date - rn` jumps permanently to a new island key!
- **Mandatory prerequisite:** You **must deduplicate `(user_id, event_date)` first**! If a user has two events on `2025-01-01`, `ROW_NUMBER()` advances (`1 -> 2`) while `event_date` stays fixed (`+0`), falsely breaking the island on the very same day!

## Technique 2: Arbitrary-Gap Islands (`LAG` Flag + Running `SUM`)

For clickstream sessions (30-minute timeout), stock-price up-streaks, or sensor downtime, gaps are irregular rather than fixed `+1` steps. Solve these in **three clean CTE steps**:

1. **`LAG` comparison:** Attach `prev_ts = LAG(event_ts) OVER (PARTITION BY user_id ORDER BY event_ts, event_id)`.
2. **Binary boundary flag (`is_new`):** Emit `1` whenever a new island begins (`WHEN prev_ts IS NULL OR (event_ts - prev_ts) > INTERVAL 30 MINUTES THEN 1 ELSE 0 END`), else `0`.
3. **Cumulative `SUM`:** Compute `session_num = SUM(is_new) OVER (PARTITION BY user_id ORDER BY event_ts, event_id ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)`. Every `1` increments the running counter to start a new session ID, while every `0` keeps the current session ID unchanged!

## Technique 3: Overlapping Intervals & Sweep-Line Concurrency

Two harder interview variations require upgrading `LAG`:

- **Merging overlapping `[start, end]` intervals:** If Interval 1 is `[Jan 1, Jan 31]`, Interval 2 is `[Jan 5, Jan 10]`, and Interval 3 is `[Jan 15, Jan 20]`, checking `start <= LAG(end)` **fails** on Interval 3 because `LAG(end)` is `Jan 10` (`Jan 15 <= Jan 10` is `FALSE`), falsely splitting `[Jan 1, Jan 31]`! Instead, compare `start_date` against the **running maximum end date seen so far**: `MAX(end_date) OVER (PARTITION BY user_id ORDER BY start_date, end_date ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING)`. If `start_date > running_max_end` (or `NULL`), start a new merged island (`is_new = 1`).
- **Peak concurrent sessions (Sweep Line):** Emit `(start_ts, +1)` and `(end_ts, -1)` via `UNION ALL`, then take `SUM(delta) OVER (ORDER BY ts, delta)` (ordering `-1` before `+1` at exact ties if intervals are half-open `[start, end)`!). The `MAX` of that running sum gives peak concurrency in `O(N log N)`.

## Worked Examples

**Example 1: Basic — consecutive active-day streaks (`events_stream`)**

*(Uses preloaded table `events` — click **View Setup** to inspect the full input data.)*

Look at the distinct active dates per user in `events`:
- `user_id = 1`: `2025-01-01`, `2025-01-02`, `2025-01-03`, `2025-01-05`
- `user_id = 2`: `2025-01-01` (**2 raw rows: `e7`, `e8`!**), `2025-01-02`, `2025-01-04`
- `user_id = 3`: `2025-01-02` (**2 raw rows: `e11`, `e12`!**)

Find every user's contiguous active-day streaks:

```sql runnable="sql" dataset="events_stream"
WITH dedup_days AS (
  SELECT DISTINCT user_id, event_date
  FROM events
),
islands AS (
  SELECT
    user_id,
    event_date,
    event_date - CAST(ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY event_date) AS INT) AS grp
  FROM dedup_days
)
SELECT
  user_id,
  MIN(event_date) AS streak_start,
  MAX(event_date) AS streak_end,
  COUNT(*) AS streak_days
FROM islands
GROUP BY user_id, grp
ORDER BY user_id, streak_start;
```

**Expected Output:**

| `user_id` | `streak_start` | `streak_end` | `streak_days` |
|---|---|---|---|
| `1` | `2025-01-01` | `2025-01-03` | `3` |
| `1` | `2025-01-05` | `2025-01-05` | `1` |
| `2` | `2025-01-01` | `2025-01-02` | `2` |
| `2` | `2025-01-04` | `2025-01-04` | `1` |
| `3` | `2025-01-02` | `2025-01-02` | `1` |

**Step-by-step trace:**
1. `dedup_days` collapses `user_id = 2`'s two `2025-01-01` rows (`e7`, `e8`) and `user_id = 3`'s two `2025-01-02` rows (`e11`, `e12`) into unique `(user_id, event_date)` pairs.
2. Inside `islands`, for `user_id = 1`:
   - `Jan 01 - 1 = 2024-12-31`, `Jan 02 - 2 = 2024-12-31`, `Jan 03 - 3 = 2024-12-31` (all share `grp = 2024-12-31`!).
   - `Jan 05 - 4 = 2025-01-01` (jumps to a new `grp = 2025-01-01`!).
3. `GROUP BY user_id, grp` collapses each island into `[MIN(event_date), MAX(event_date)]` and counts `streak_days` (`3` and `1` for User `1`; `2` and `1` for User `2`; `1` for User `3`).

**Example 2: Practical pipeline case — 30-minute clickstream sessionization (`events_stream`)**

Group `events` into user sessions where a gap **strictly greater than 30 minutes** starts a new session:

```sql runnable="sql" dataset="events_stream"
WITH lagged AS (
  SELECT
    user_id,
    event_id,
    event_ts,
    LAG(event_ts) OVER (PARTITION BY user_id ORDER BY event_ts, event_id) AS prev_ts
  FROM events
),
flagged AS (
  SELECT
    user_id,
    event_id,
    event_ts,
    CASE
      WHEN prev_ts IS NULL OR (event_ts - prev_ts) > INTERVAL 30 MINUTES THEN 1
      ELSE 0
    END AS is_new_session
  FROM lagged
),
sessions AS (
  SELECT
    user_id,
    event_ts,
    SUM(is_new_session) OVER (
      PARTITION BY user_id
      ORDER BY event_ts, event_id
      ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
    ) AS session_num
  FROM flagged
)
SELECT
  user_id,
  session_num,
  MIN(event_ts) AS session_start,
  MAX(event_ts) AS session_end,
  COUNT(*) AS event_count
FROM sessions
GROUP BY user_id, session_num
ORDER BY user_id, session_num;
```

**Expected Output:**

| `user_id` | `session_num` | `session_start` | `session_end` | `event_count` |
|---|---|---|---|---|
| `1` | `1` | `2025-01-01 09:00:00` | `2025-01-01 09:10:00` | `2` |
| `1` | `2` | `2025-01-01 09:50:00` | `2025-01-01 09:50:00` | `1` |
| `1` | `3` | `2025-01-02 10:00:00` | `2025-01-02 10:00:00` | `1` |
| `1` | `4` | `2025-01-03 11:00:00` | `2025-01-03 11:00:00` | `1` |
| `1` | `5` | `2025-01-05 14:00:00` | `2025-01-05 14:00:00` | `1` |
| `2` | `1` | `2025-01-01 08:00:00` | `2025-01-01 08:05:00` | `2` |
| `2` | `2` | `2025-01-02 08:30:00` | `2025-01-02 08:30:00` | `1` |
| `2` | `3` | `2025-01-04 09:00:00` | `2025-01-04 09:00:00` | `1` |
| `3` | `1` | `2025-01-02 12:00:00` | `2025-01-02 12:15:00` | `2` |

**Step-by-step trace:**
1. **`lagged`:** For `user_id = 1`, `e1 (09:00)` has `prev_ts = NULL`; `e2 (09:10)` has `prev_ts = 09:00`; `e3 (09:50)` has `prev_ts = 09:10`.
2. **`flagged`:** `e1` gets `1` (`prev_ts IS NULL`); `e2` (`10m <= 30m`) gets `0`; `e3` (`40m > 30m`) gets `1`; `e4, e5, e6` (next days) each get `1`. Users `2` and `3` follow the same rule (`e7/e8` are 5m apart; `e11/e12` are 15m apart).
3. **`sessions`:** Running `SUM(is_new_session)` with `ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW` emits `[1, 1, 2, 3, 4, 5]` for User `1`, `[1, 1, 2, 3]` for User `2`, and `[1, 1]` for User `3`.
4. **Final `GROUP BY`:** Aggregates all `12` events into `9` sessions across the three users (`5` for User `1`, `3` for User `2`, and `1` for User `3`).

**Example 3: Edge case — merging enclosed overlapping intervals (`MAX(end_date)` vs. `LAG(end_date)`)**

Suppose a user has subscription windows `[Jan 1, Jan 31]`, `[Jan 5, Jan 10]`, and `[Jan 15, Jan 20]`, followed by a disjoint window `[Feb 5, Feb 12]`. Checking `start_date <= LAG(end_date)` fails on `[Jan 15, Jan 20]` because `LAG(end_date)` is `Jan 10`, falsely splitting `[Jan 1, Jan 31]`. Track running `MAX(end_date)` instead:

```sql runnable="sql"
WITH subscriptions(user_id, start_date, end_date) AS (
  VALUES
    (1, DATE '2025-01-01', DATE '2025-01-31'),
    (1, DATE '2025-01-05', DATE '2025-01-10'),
    (1, DATE '2025-01-15', DATE '2025-01-20'),
    (1, DATE '2025-02-05', DATE '2025-02-12')
),
tracked AS (
  SELECT
    user_id,
    start_date,
    end_date,
    MAX(end_date) OVER (
      PARTITION BY user_id
      ORDER BY start_date, end_date
      ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
    ) AS prev_max_end
  FROM subscriptions
),
flagged AS (
  SELECT
    user_id,
    start_date,
    end_date,
    CASE
      WHEN prev_max_end IS NULL OR start_date > prev_max_end THEN 1
      ELSE 0
    END AS is_new_span
  FROM tracked
),
islands AS (
  SELECT
    user_id,
    start_date,
    end_date,
    SUM(is_new_span) OVER (
      PARTITION BY user_id
      ORDER BY start_date, end_date
      ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
    ) AS span_id
  FROM flagged
)
SELECT
  user_id,
  MIN(start_date) AS merged_start,
  MAX(end_date) AS merged_end
FROM islands
GROUP BY user_id, span_id
ORDER BY user_id, merged_start;
```

**Expected Output:**

| `user_id` | `merged_start` | `merged_end` |
|---|---|---|
| `1` | `2025-01-01` | `2025-01-31` |
| `1` | `2025-02-05` | `2025-02-12` |

**Step-by-step trace:**
1. **`tracked`:** `prev_max_end` stays `2025-01-31` across both `[Jan 5, Jan 10]` and `[Jan 15, Jan 20]` (unlike `LAG(end_date)` which drops to `2025-01-10`).
2. **`flagged`:** Only `[Jan 1, Jan 31]` (`prev_max_end IS NULL`) and `[Feb 5, Feb 12]` (`Feb 5 > Jan 31`) emit `is_new_span = 1`.
3. **`islands` & `GROUP BY`:** Running `SUM(is_new_span)` merges the first three windows into `[2025-01-01, 2025-01-31]` and isolates `[2025-02-05, 2025-02-12]`.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Applying `event_date - ROW_NUMBER()` directly on raw event rows without deduplicating `(user_id, event_date)` first—two events on the same day bump `ROW_NUMBER()` by `+1` while `event_date` changes by `0`, splitting one streak into fake single-day islands!
- ✅ **Right:** Always deduplicate `(entity_id, step_value)` with `SELECT DISTINCT` or `GROUP BY` before subtracting `ROW_NUMBER()`.

- ❌ **Wrong:** Writing `EXTRACT(MINUTE FROM event_ts - prev_ts) > 30` when checking a 30-minute session timeout—if `prev_ts` was `24 hours and 5 minutes` ago (`1 day 00:05:00`), `EXTRACT(MINUTE ...)` returns only `5` (`5 > 30` is `FALSE`!), merging events from different days into one session!
- ✅ **Right:** Always compare the **full interval** directly (`(event_ts - prev_ts) > INTERVAL 30 MINUTES`) or compute total elapsed seconds (`DATE_DIFF('second', prev_ts, event_ts) > 1800`).

- ❌ **Wrong:** Using `LAG(end_date)` instead of running `MAX(end_date)` when merging overlapping intervals—breaks whenever a long outer interval encloses multiple shorter intervals.
- ✅ **Right:** Track `MAX(end_date) OVER (... ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING)` and start a new island only when `start_date > prev_max_end` (or `prev_max_end IS NULL`).

- ❌ **Wrong:** Forgetting an explicit tie-breaker + `ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW` on the cumulative `SUM(is_new_session)` step—two identical timestamps would share the same `RANGE` sum even if one triggered a boundary!
- ✅ **Right:** Order both `LAG` and running `SUM` deterministically by `(event_ts, event_id)` and specify `ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW`.

## When to Use & Comparisons

| Problem Shape | Core SQL Technique | Key Prerequisite / Guard |
|---|---|---|
| **Consecutive calendar days or integer IDs** | `DISTINCT` + `val - ROW_NUMBER()` | **Must deduplicate** `(key, val)` first |
| **Clickstream sessionization (N-min timeout)** | `LAG(ts)` + `is_new` flag + running `SUM(flag)` | Compare full `INTERVAL` or `DATE_DIFF('second', ...)` |
| **Consecutive condition streaks** (e.g., 3+ days over `$100`) | `LAG` / `CASE` flag + running `SUM(flag)` (filter `WHERE ok` or reset on failure) | Order chronologically with unique tie-breaker |
| **Merging overlapping `[start, end]` intervals** | Running `MAX(end) OVER (... UNBOUNDED PRECEDING AND 1 PRECEDING)` + `SUM(flag)` | Sort by `(start_date ASC, end_date ASC)` |
| **Peak concurrent active sessions** | Sweep-line `UNION ALL` (`+1` start, `-1` end) + running `SUM(delta)` | Order `-1` before `+1` at exact tie timestamps |

**Rule of thumb:** Use `val - ROW_NUMBER()` only when step size is strictly constant (`+1` day or `+1` integer) on deduplicated keys; reach for **`LAG` + `is_new` flag + running `SUM(is_new)`** for every other session, streak, or irregular-gap problem.

## Key Takeaways

- **Fixed-step islands** (`val - ROW_NUMBER()`) stay constant during consecutive `+1` steps and jump on gaps—always deduplicate `(key, val)` beforehand.
- **Sessionization** uses a 3-step pipeline: `LAG(ts)` -> binary `is_new_session` flag (`1`/`0`) -> cumulative `SUM(is_new_session)` with `ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW`.
- Never use `EXTRACT(MINUTE FROM ts1 - ts2)` for session timeouts—always compare full `INTERVAL`s (`> INTERVAL 30 MINUTES`) or `DATE_DIFF('second', ...)`.
- Merging overlapping intervals requires running **`MAX(end_date) OVER (... UNBOUNDED PRECEDING AND 1 PRECEDING)`**, not `LAG(end_date)`, to survive enclosed intervals.
- Peak concurrency problems reduce cleanly to a **sweep line**: `+1` at start, `-1` at end, followed by a running `SUM`.
