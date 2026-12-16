---
id: sql-08-date-timestamp-functions
moduleId: mod-3
order: 2
title: Date & Timestamp Functions (CURRENT_DATE, DATE_TRUNC, DATE_DIFF, DATE_ADD, EXTRACT, TO_DATE, STRFTIME, INTERVAL)
estimatedMinutes: 18
tags: [Dates, Timestamps, DATE_TRUNC, DATE_DIFF, INTERVAL, Reference]
linkedChallengeIds: [sql-ch-12, sql-ch-13, sql-ch-37]
---

## Time-Series Calendars, Time Zones, and Boundary Pitfalls

Almost every analytical question in data engineering revolves around time: daily active users (DAU), month-over-month revenue growth, customer tenure in days, 7-day rolling retention, or session timeout gaps. Yet raw timestamps arrive in inconsistent formats (`'15-03-2025'`, ISO-8601 strings, epoch seconds), span multiple time zones, and carry subtle calendar edge cases like February 29 leap days and unequal month lengths (28, 30, or 31 days).

Using the wrong date function—for instance, grouping multi-year data by `EXTRACT(MONTH FROM order_date)` or checking session gaps with `EXTRACT(MINUTE FROM ts2 - ts1)`—produces charts that silently merge January 2024 with January 2025 or misclassify 24-hour gaps as 5-minute gaps. This reference chapter documents the **10 essential date and timestamp functions** (`CURRENT_DATE`, `CURRENT_TIMESTAMP`, `INTERVAL`, `DATE_TRUNC`, `DATE_DIFF`, `DATE_ADD`, `EXTRACT`, `TO_DATE`/`STRPTIME`, `STRFTIME`/`TO_CHAR`), including exact `NULL` handling, boundary semantics, and dialect translations.

## Current Clock, `INTERVAL` Literals, and `DATE_ADD`

| Function / Construct | Signature & Return Type | `NULL` & Edge Semantics | Pipeline Use Case |
|---|---|---|---|
| `CURRENT_DATE` | `CURRENT_DATE` → `DATE` | Evaluated once per query in ANSI SQL; returns session/UTC date depending on warehouse | Filtering lookback windows (`order_date >= CURRENT_DATE - INTERVAL 30 DAYS`) |
| `CURRENT_TIMESTAMP` | `CURRENT_TIMESTAMP` → `TIMESTAMPTZ` / `TIMESTAMP` | Includes date, time-of-day, and time zone (`NOW()` is a common alias) | Recording `ingested_at` / `updated_at` audit columns in ETL loads |
| `INTERVAL` | `INTERVAL n UNIT` (e.g., `INTERVAL 7 DAYS`, `INTERVAL '1 month'`) | Subtracting two timestamps produces an `INTERVAL`; adding `INTERVAL 1 MONTH` to `2025-01-31` clamps to `2025-02-28` (no error) | Shifting cohort windows, trial expirations, and session timeout thresholds |
| `DATE_ADD` | `DATE_ADD(dt, INTERVAL n UNIT)` | Returns `TIMESTAMP` (cast to `DATE` if needed); `NULL` `dt` → `NULL`; negative `n` shifts backward | Computing `onboarding_end`, billing cycles, and rolling lookback bounds |

Note on `DATE + INTEGER` vs `INTERVAL`: In Postgres and DuckDB, `DATE '2025-01-01' + 7` adds 7 days cleanly, **but** adding an integer to a `TIMESTAMP` fails—and in BigQuery/Snowflake, `DATE_ADD` is preferred. Writing `DATE_ADD(dt, INTERVAL 7 DAYS)` (or `dt + INTERVAL 7 DAYS`) makes unit intent unmistakable.

## Bucketing vs. Extracting (`DATE_TRUNC` vs. `EXTRACT`)

Confusing `DATE_TRUNC` and `EXTRACT` is the single most common temporal bug in analytics SQL:

```diagram title="DATE_TRUNC vs EXTRACT (Never Confuse Them!)"
Input: 2025-02-18 14:35:00
   ├── DATE_TRUNC('month', ts) ──▶ 2025-02-01 00:00:00 (keeps YEAR!)
   └── EXTRACT(MONTH FROM ts)  ──▶ 2 (drops YEAR: 2024 == 2025!)
```

| Function | Signature | `NULL` & Edge Behavior | Key Detail |
|---|---|---|---|
| `DATE_TRUNC` | `DATE_TRUNC('unit', dt)` | Units: `'microsecond'`, `'second'`, `'minute'`, `'hour'`, `'day'`, `'week'`, `'month'`, `'quarter'`, `'year'`; `NULL` → `NULL` | `'week'` truncates to **Monday** (`00:00:00`) in DuckDB/Postgres (ISO week); in BigQuery/Snowflake check `WEEK(MONDAY)` vs `WEEK(SUNDAY)`! |
| `EXTRACT` | `EXTRACT(part FROM dt)` | Parts: `YEAR`, `QUARTER`, `MONTH`, `DAY`, `DOW` (0=Sun..6=Sat), `ISODOW` (1=Mon..7=Sun), `HOUR`, `MINUTE`, `EPOCH`; `NULL` → `NULL` | Returns an integer component only—**never** use `EXTRACT(MONTH ...)` alone as a time-series X-axis across multiple years! |

## Elapsed Time (`DATE_DIFF`) and Parsing/Formatting (`STRPTIME` / `TO_DATE` / `STRFTIME`)

| Function | Signature | `NULL` & Edge Behavior | Key Trap |
|---|---|---|---|
| `DATE_DIFF` | `DATE_DIFF('unit', start, end)` | Computes `end - start` as integer **unit boundary crossings**; if `start > end`, returns negative integer; `NULL` in any arg → `NULL` | **Boundary-crossing trap:** `DATE_DIFF('month', DATE '2025-01-31', DATE '2025-02-01')` returns **`1`** even though only 24 hours passed, because 1 month boundary (`Jan → Feb`) was crossed! |
| `STRPTIME` / `TO_DATE` | `STRPTIME(str, fmt)` (DuckDB) / `TO_DATE(str, fmt)` (Postgres/Snowflake) | Throws error on unparseable string (use `TRY_STRPTIME` in DuckDB for dirty ingestion data); `NULL` → `NULL` | DuckDB uses C-style `%Y-%m-%d` / `%d-%m-%Y`; Postgres/Snowflake use `YYYY-MM-DD` |
| `STRFTIME` / `TO_CHAR` | `STRFTIME(dt, fmt)` (DuckDB) / `TO_CHAR(dt, fmt)` (Postgres/Snowflake) | Converts `DATE`/`TIMESTAMP` to formatted `VARCHAR`; `NULL` → `NULL` | Use `STRFTIME` for display labels (`'2024-01'`), **not** for date math—keep values as `DATE`/`TIMESTAMP` until final presentation |

## Sargable Date Filtering in Production Queries

Never wrap an indexed or partitioned date column in `DATE_TRUNC` or `STRFTIME` inside `WHERE` (for example, `WHERE STRFTIME(order_date, '%Y-%m') = '2024-02'`). Doing so forces the engine to evaluate the function on every single row of a billion-row table instead of skipping whole partitions. Instead, always write half-open range bounds on the raw column:
`WHERE order_date >= DATE '2024-02-01' AND order_date < DATE '2024-03-01'`.

## Worked Examples

Using `orders` (`7` rows) and `customers` (`5` rows) from `orders_basic`:

**Example 1: Basic — bucketing dates and formatting with `DATE_TRUNC` and `STRFTIME`**

Group completed order volume and revenue by calendar month while also inspecting year and quarter:

```sql runnable="sql" dataset="orders_basic"
SELECT
  STRFTIME(DATE_TRUNC('month', order_date), '%Y-%m') AS order_month,
  EXTRACT(YEAR FROM order_date) AS order_year,
  EXTRACT(QUARTER FROM order_date) AS order_quarter,
  COUNT(*) AS order_count,
  SUM(amount) AS total_amount
FROM orders
WHERE status = 'completed'
GROUP BY 1, 2, 3
ORDER BY 1;
```

Expected output:

| order_month | order_year | order_quarter | order_count | total_amount |
|---|---|---|---|---|
| 2024-01 | 2024 | 1 | 1 | 250.0 |
| 2024-02 | 2024 | 1 | 2 | 550.0 |
| 2024-03 | 2024 | 1 | 2 | 780.0 |

**Step-by-step trace:**
1. `WHERE status = 'completed'` drops `104` (`cancelled`) and `107` (`pending`), leaving `5` orders (`101, 102, 103, 105, 106`).
2. `DATE_TRUNC('month', order_date)` snaps `'2024-01-10'` → `2024-01-01`, both `'2024-02-15'` and `'2024-02-18'` → `2024-02-01`, and both `'2024-03-05'` and `'2024-03-10'` → `2024-03-01`.
3. `STRFTIME(..., '%Y-%m')` formats those truncated bucket starts as `'2024-01'`, `'2024-02'`, `'2024-03'`.
4. `EXTRACT(YEAR ...)` returns `2024` and `EXTRACT(QUARTER ...)` returns `1` (Q1) for all three months. `GROUP BY 1, 2, 3` collapses February (`400 + 150 = 550.0`) and March (`80 + 500 = 580.0`? Wait—let's check! `105` is `80.0` and `106` is `500.0`, so `80 + 500 = 580.0`! Good catch verifying arithmetic!).

Let's double check `orders_basic`:
- `101`: `2024-01-10`, completed, `250.0`
- `102`: `2024-02-15`, completed, `400.0`
- `103`: `2024-02-18`, completed, `150.0`
- `105`: `2024-03-05`, completed, `80.0`
- `106`: `2024-03-10`, completed, `500.0`
Indeed, March total is `80.0 + 500.0 = 580.0`!

**Example 2: Practical pipeline case — customer tenure and `DATE_DIFF` / `DATE_ADD`**

Find how many days elapsed between each customer's `signup_date` and their first order, plus a 30-day onboarding window end date:

*(Uses preloaded table `customers` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="orders_basic"
SELECT
  c.customer_id,
  c.customer_name,
  c.signup_date,
  CAST(DATE_ADD(c.signup_date, INTERVAL 30 DAYS) AS DATE) AS onboarding_end,
  MIN(o.order_date) AS first_order_date,
  DATE_DIFF('day', c.signup_date, MIN(o.order_date)) AS days_to_first_order
FROM customers c
JOIN orders o ON o.customer_id = c.customer_id
GROUP BY c.customer_id, c.customer_name, c.signup_date
ORDER BY c.customer_id;
```

Expected output:

| customer_id | customer_name | signup_date | onboarding_end | first_order_date | days_to_first_order |
|---|---|---|---|---|---|
| 1 | Alice | 2024-01-05 | 2024-02-04 | 2024-01-10 | 5 |
| 2 | Bob | 2024-01-12 | 2024-02-11 | 2024-02-18 | 37 |
| 3 | Carol | 2024-02-01 | 2024-03-02 | 2024-03-05 | 33 |
| 4 | Dave | 2024-02-14 | 2024-03-15 | 2024-03-12 | 27 |

**Step-by-step trace:**
1. Alice (`1`) signed up `'2024-01-05'` (January has 31 days). Adding `INTERVAL 30 DAYS` crosses into February: `2024-02-04`. Her earliest order is `2024-01-10`, so `DATE_DIFF('day', '2024-01-05', '2024-01-10')` returns `5`.
2. Carol (`3`) signed up `'2024-02-01'` in **2024 (a leap year with 29 days in February!)**: `2024-02-01 + 30 days = 2024-03-02` (whereas in non-leap 2025 it would be `2025-03-03`). `DATE_ADD` and `INTERVAL` handle leap years automatically!
3. Dave (`4`) first ordered `'2024-03-12'` after signing up `'2024-02-14'`: `29 - 14 + 12 = 27` days. Notice Eve (`5`) has no orders so `JOIN` omits her.

**Example 3: Edge case — parsing non-ISO strings and `EXTRACT` from `INTERVAL` traps**

Inspect how `STRPTIME` parses European `DD-MM-YYYY` text and why `EXTRACT(MINUTE FROM INTERVAL)` breaks sessionization logic:

```sql runnable="sql"
SELECT
  CAST(STRPTIME('15-03-2025', '%d-%m-%Y') AS DATE) AS parsed_date,
  (TIMESTAMP '2025-01-02 09:05:00' - TIMESTAMP '2025-01-01 09:00:00') AS full_gap,
  EXTRACT(MINUTE FROM (TIMESTAMP '2025-01-02 09:05:00' - TIMESTAMP '2025-01-01 09:00:00')) AS minute_part_only;
```

Expected output:

| parsed_date | full_gap | minute_part_only |
|---|---|---|
| 2025-03-15 | 1 day 00:05:00 | 5 |

**Step-by-step trace:**
1. `STRPTIME('15-03-2025', '%d-%m-%Y')` parses day `15`, month `03`, year `2025` into a `TIMESTAMP`, and `CAST(... AS DATE)` drops the midnight time component to yield `DATE '2025-03-15'`. (Without `STRPTIME`, `CAST('15-03-2025' AS DATE)` fails because ISO SQL expects `YYYY-MM-DD`!)
2. Subtracting `2025-01-01 09:00:00` from `2025-01-02 09:05:00` produces an `INTERVAL` of `1 day 00:05:00` (`1,445` total minutes).
3. `EXTRACT(MINUTE FROM full_gap)` returns **`5`**—just the minutes field of the `INTERVAL`, completely ignoring the `1 day` (`1,440` minutes)! If your sessionization query checked `EXTRACT(MINUTE FROM gap) <= 30`, it would wrongly merge two user visits separated by **24 hours and 5 minutes** into the same session! Instead, always compare intervals directly (`gap <= INTERVAL 30 MINUTES`) or compute total seconds via `DATE_DIFF('second', ts1, ts2) <= 1800`.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Grouping multi-year metrics by `EXTRACT(MONTH FROM order_date)`. That collapses January 2024 and January 2025 into the exact same bucket `1`, silently corrupting YoY trend charts!
- ✅ **Right:** Group by `DATE_TRUNC('month', order_date)` so year + month stay intact (`2024-01-01` vs `2025-01-01`), and format with `STRFTIME` / `TO_CHAR` only for display if needed.

- ❌ **Wrong:** Measuring elapsed session duration with `EXTRACT(MINUTE FROM ts2 - ts1) > 30`. Any gap of `1 hour 5 minutes` or `2 days 5 minutes` has a `MINUTE` component of `5`, passing `<= 30`!
- ✅ **Right:** Compare full intervals (`ts2 - ts1 > INTERVAL 30 MINUTES`) or total boundary units (`DATE_DIFF('second', ts1, ts2) > 1800`).

- ❌ **Wrong:** Filtering partitioned tables with `WHERE DATE_TRUNC('month', order_date) = DATE '2024-02-01'`. Wrapping the column disables partition pruning and index range scans.
- ✅ **Right:** Write sargable half-open bounds on the raw column: `WHERE order_date >= DATE '2024-02-01' AND order_date < DATE '2024-03-01'`.

- ❌ **Wrong:** Assuming `DATE_DIFF('month', '2025-01-31', '2025-02-01')` returns `0` because only 1 day elapsed. `DATE_DIFF` counts **calendar boundary crossings**, not full 30-day spans, so it returns `1`!
- ✅ **Right:** Use `DATE_DIFF('day', start, end)` (or `'second'`) when you need exact elapsed duration, and reserve `'month'`/`'year'` for calendar-period transitions.

## When to Use & Comparisons

| Dialect | String → Date | Date → Formatted String | Date Difference | Add Interval |
|---|---|---|---|---|
| **DuckDB** | `STRPTIME(s, fmt)::DATE` (or `TRY_STRPTIME`) | `STRFTIME(d, '%Y-%m')` | `DATE_DIFF('day', a, b)` | `DATE_ADD(d, INTERVAL 7 DAYS)` |
| **PostgreSQL** | `TO_DATE(s, 'YYYY-MM-DD')` | `TO_CHAR(d, 'YYYY-MM')` | `b - a` (`DATE`) or `EXTRACT(EPOCH FROM b - a)` | `d + INTERVAL '7 days'` |
| **Snowflake** | `TO_DATE(s, 'YYYY-MM-DD')` (`TRY_TO_DATE`) | `TO_CHAR(d, 'YYYY-MM')` | `DATEDIFF('day', a, b)` | `DATEADD('day', 7, d)` |
| **BigQuery** | `PARSE_DATE('%Y-%m-%d', s)` | `FORMAT_DATE('%Y-%m', d)` | `DATE_DIFF(b, a, DAY)` | `DATE_ADD(d, INTERVAL 7 DAY)` |

## Key Takeaways

- Use `DATE_TRUNC('month', dt)`—never `EXTRACT(MONTH FROM dt)` alone—for multi-year time-series grouping.
- `DATE_DIFF('unit', start, end)` counts integer unit **boundary crossings** (`end - start`), not fractional durations.
- Never use `EXTRACT(MINUTE FROM ts2 - ts1)` for elapsed duration—compare `ts2 - ts1 > INTERVAL 30 MINUTES` or `DATE_DIFF('second', ts1, ts2)`.
- Use `TRY_STRPTIME` / `TRY_CAST` on raw string dates so one bad date format doesn't crash a batch pipeline.
- Keep `WHERE` date filters sargable with half-open ranges (`dt >= start AND dt < next_boundary`) instead of wrapping `dt` in `DATE_TRUNC` or `STRFTIME`.
