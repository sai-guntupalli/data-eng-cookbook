---
id: sf-10-core-snowflake-sql-functions
moduleId: sf-mod-5
order: 1
title: "Core Snowflake SQL Functions Reference"
estimatedMinutes: 18
tags: [Functions, Reference, TRY_CAST, PARSE_JSON, LISTAGG, HASH, Dates]
linkedChallengeIds: [sf-ch-4, sf-ch-6]
---

## Vectorized Snowflake SQL Functions for Data Cleaning and Modeling

Cleaning raw Bronze tables into reliable Silver and Gold models demands a repeatable SQL toolkit: safely coercing dirty strings without crashing nightly pipelines, neutralizing `NULL` arithmetic traps, building and aggregating JSON structures, slicing timestamps cleanly, and generating deterministic surrogate keys or row-change hashes.

While ANSI SQL covers basic math and string operations, Snowflake extends the language with specialized functions—`TRY_CAST`, `IFF`, `ZEROIFNULL`, `NULLIFZERO`, `OBJECT_CONSTRUCT`, `SPLIT_TO_TABLE`, `TIME_SLICE`, `HASH_AGG`, and more—that eliminate dozens of lines of fragile `CASE` boilerplate and execute vectorized inside Virtual Warehouse worker threads.

This reference chapter covers **24+ core Snowflake SQL functions** grouped by pipeline role, detailing exact signatures, `NULL` and edge-case semantics, and production usage rules.

## Safe Casting, Conditionals & Null-Guard Functions

A single `'N/A'` or `'12/31/2026'` string inside a 100-million-row table aborts an entire `CAST()` statement. Use `TRY_*` functions on untrusted raw inputs and null guards on denominators:

```diagram title="Bronze-to-Silver Function Pipeline"
[Dirty Raw Strings & JSON]
   ├─▶ TRY_CAST / TRY_TO_DATE / TRY_PARSE_JSON (bad -> NULL, 0 crashes)
   ├─▶ NVL / ZEROIFNULL / NULLIFZERO           (safe math & defaults)
   ├─▶ DATE_TRUNC / TIME_SLICE / DATEDIFF      (calendar & SLA buckets)
   └─▶ HASH / HASH_AGG / SHA2_HEX              (SCD2 diff & key hashes)
```

| Function | Exact Signature | `NULL` & Edge-Case Semantics | Pipeline Use Case |
|---|---|---|---|
| `TRY_CAST` | `TRY_CAST(str_expr AS target_type)` | Converts malformed strings (`'N/A'`) to `NULL` instead of aborting. **Caveat:** input must be `VARCHAR`/`VARIANT`; incompatible fixed types (e.g., `DATE` to `INT`) still fail at compile time | Safe Bronze-to-Silver typing |
| `TRY_TO_NUMBER` / `TRY_TO_DATE` | `TRY_TO_NUMBER(s [, fmt])` / `TRY_TO_DATE(s [, fmt])` | Accepts explicit format masks (`'YYYY-MM-DD'`, `'999,999.00'`); returns `NULL` on parse failure | Parsing formatted currency or European/US dates safely |
| `IFF` | `IFF(cond, true_val, false_val)` | Concise 2-way `CASE`. If `cond` evaluates to `NULL` (UNKNOWN), it takes the **`false_val`** branch! | Inline binary classification & tie-breaking flags |
| `NVL` / `COALESCE` | `NVL(a, b)` / `COALESCE(a, b, ...)` | `NVL` takes 2 args and **evaluates both**; `COALESCE` takes N args and **short-circuits** on the first non-`NULL` value (always prefer `COALESCE` when `b` is an expensive subquery or division) | Default fallbacks for sparse columns |
| `NVL2` | `NVL2(expr, not_null_val, null_val)` | Returns arg 2 if `expr IS NOT NULL`, arg 3 if `expr IS NULL` (note arg order!) | Distinguishing present vs. missing attributes cleanly |
| `ZEROIFNULL` | `ZEROIFNULL(num_expr)` | Returns `0` when `num_expr` is `NULL`; identical to `COALESCE(num_expr, 0)` | Revenue/discount addition (`price - ZEROIFNULL(discount)`) |
| `NULLIFZERO` | `NULLIFZERO(num_expr)` | Converts `0` to `NULL` (`NULL` stays `NULL`) | Safe denominators (`revenue / NULLIFZERO(sessions)` avoids division-by-zero!) |

## Semi-Structured Construction, Aggregation & String Splitting

| Function | Exact Signature | `NULL` & Edge-Case Semantics | Pipeline Use Case |
|---|---|---|---|
| `PARSE_JSON` / `TRY_PARSE_JSON` | `TRY_PARSE_JSON(varchar_expr)` | Parses JSON text into `VARIANT`. `PARSE_JSON` throws on bad JSON; `TRY_PARSE_JSON` returns SQL `NULL`. Passing `NULL` returns `NULL` | Converting raw CSV-embedded JSON strings into queryable `VARIANT` |
| `TO_VARIANT` | `TO_VARIANT(any_expr)` | Wraps any SQL scalar, `ARRAY`, or `OBJECT` into `VARIANT` | Uniform return types in `UNION` or UDFs |
| `OBJECT_CONSTRUCT` | `OBJECT_CONSTRUCT(k1, v1, k2, v2, ...)` | **Silently omits** any key whose value is SQL `NULL`! Use `OBJECT_CONSTRUCT_KEEP_NULL(...)` to emit `{"key": null}` | Building JSON API payloads for outbound webhooks or Snowpipe/streams |
| `ARRAY_CONSTRUCT` | `ARRAY_CONSTRUCT(v1, v2, ...)` | Keeps `NULL` elements as JSON `null` (`ARRAY_CONSTRUCT(1, NULL)` -> `[1, null]`); pass `ARRAY_CONSTRUCT_COMPACT(...)` to drop `NULL`s | Constructing ordered tag or feature lists |
| `ARRAY_AGG` | `ARRAY_AGG([DISTINCT] expr) [WITHIN GROUP (ORDER BY ...)]` | Ignores SQL `NULL` values automatically; returns empty `[]` if all inputs are `NULL` | Rolling up child items/IDs per customer |
| `LISTAGG` | `LISTAGG([DISTINCT] expr, delim) [WITHIN GROUP (ORDER BY ...)]` | Ignores `NULL`s; returns `NULL` (not `''`) when zero non-`NULL` inputs exist; max output size 16 MB | Human-readable CSV tag summaries for BI |
| `SPLIT_TO_TABLE` | `TABLE(SPLIT_TO_TABLE(str, delim))` | Table function returning `(SEQ, INDEX, VALUE)`. Empty string `''` yields 1 row with `VALUE = ''`; `NULL` yields 0 rows | Exploding comma-separated tags without regex |

## Date Arithmetic, Hashing & Regular Expressions

| Function | Exact Signature | `NULL` & Edge-Case Semantics | Pipeline Use Case |
|---|---|---|---|
| `DATE_TRUNC` | `DATE_TRUNC('part', date_or_ts)` | Truncates to start of `'hour'`, `'day'`, `'week'` (Monday by default unless `WEEK_START` set), `'month'`, `'quarter'`, `'year'` | Standard time-grain reporting rollups |
| `TIME_SLICE` | `TIME_SLICE(ts, n, 'unit' [, 'START'\|'END'])` | Snaps timestamps into arbitrary `N`-minute/hour buckets (e.g., 15-minute SLA windows) | Telemetry & streaming 5-minute/15-minute window aggregations |
| `DATEADD` | `DATEADD(part, int_val, date_or_ts)` | Adds/subtracts intervals; adding `1 month` to `2026-01-31` clamps cleanly to `2026-02-28` | Lookback windows (`DATEADD(day, -7, CURRENT_DATE())`) |
| `DATEDIFF` | `DATEDIFF(part, start_dt, end_dt)` | Counts **crossed unit boundaries**, NOT elapsed 24h blocks! `DATEDIFF('day', '2026-03-01 23:59:59', '2026-03-02 00:00:01')` returns **`1`** | SLA calendar day/hour differences |
| `HASH` / `HASH_AGG` | `HASH(c1, c2, ...)` / `HASH_AGG(c1, c2, ...)` | Fast **64-bit signed integer** hash. `HASH(NULL)` returns `0`; `HASH_AGG(*)` is **order-independent** across an entire table/group. Proprietary to Snowflake (not cryptographic) | Ultra-fast SCD Type 2 change detection & table parity checks |
| `MD5_HEX` / `SHA2_HEX` | `MD5_HEX(str)` / `SHA2_HEX(str, 256)` | Standard 32-char / 64-char hex strings. Returns `NULL` if input is `NULL`! Wrap nullable columns with `COALESCE` + delimiter (`COALESCE(a,'') \|\| '\|' \|\| COALESCE(b,'')`) | Portable surrogate keys & PII pseudonymization |
| `REGEXP_SUBSTR` | `REGEXP_SUBSTR(s, pat [, pos, occ, 'e', grp])` | Extracts regex match or capture group `grp` (`'e'` flag enables extract-subexpression mode); returns `NULL` on no match | Isolating numeric IDs, SKUs, or URL query parameters |
| `REGEXP_REPLACE` / `REGEXP_LIKE` | `REGEXP_REPLACE(s, pat, repl)` / `REGEXP_LIKE(s, pat)` | Full string replacement or boolean match (note: `REGEXP_LIKE` anchors the **entire** string by default—wrap with `.*` for substring matches!) | Phone/email normalization & validation filters |

## Worked Examples

**Example 1: Basic — safe casting, `IFF`, `DATEDIFF`, regex extraction, and hashing**

*(Uses preloaded table `events_sample` — click **View Setup** to inspect the full input data.)*

| event_id | event_date | event_ts | user_id | event_type | revenue |
|---|---|---|---|---|---|
| E-1 | 2026-03-01 | 2026-03-01 09:00:00 | U-10 | PURCHASE | 49.0 |
| E-2 | 2026-03-01 | 2026-03-01 14:30:00 | U-20 | VIEW | 0.0 |
| E-3 | 2026-03-02 | 2026-03-02 10:15:00 | U-10 | PURCHASE | 120.0 |
| E-4 | 2026-03-03 | 2026-03-03 18:45:00 | U-30 | PURCHASE | 75.5 |

```sql runnable="snowflake" dataset="query_perf"
SELECT
  event_id,
  event_date,
  DATE_TRUNC('month', event_ts) AS event_month,
  DATEDIFF('day', event_date, DATE '2026-03-10') AS days_ago,
  IFF(revenue > 0, 'PAID', 'FREE') AS event_class,
  TRY_CAST(REGEXP_SUBSTR(user_id, '([0-9]+)', 1) AS INT) AS numeric_user_id,
  HASH(event_id, user_id) AS row_hash,
  MD5_HEX(event_id) AS event_md5
FROM events_sample
ORDER BY event_id;
```

**Expected output (representative columns):**

| event_id | event_date | event_month | days_ago | event_class | numeric_user_id |
|---|---|---|---|---|---|
| E-1 | 2026-03-01 | 2026-03-01 00:00:00 | 9 | PAID | 10 |
| E-2 | 2026-03-01 | 2026-03-01 00:00:00 | 9 | FREE | 20 |
| E-3 | 2026-03-02 | 2026-03-01 00:00:00 | 8 | PAID | 10 |
| E-4 | 2026-03-03 | 2026-03-01 00:00:00 | 7 | PAID | 30 |

**Step-by-step trace:**
1. `DATE_TRUNC('month', event_ts)` snaps every March timestamp to `2026-03-01 00:00:00`.
2. `DATEDIFF('day', event_date, DATE '2026-03-10')` subtracts start from end (`2026-03-10 - 2026-03-01 = 9`, `2026-03-10 - 2026-03-03 = 7`).
3. `IFF(revenue > 0, 'PAID', 'FREE')` classifies `E-2` (`0.0`) as `'FREE'` and the three purchases as `'PAID'`.
4. `REGEXP_SUBSTR(user_id, '([0-9]+)', 1)` (full Snowflake capture-group form: `REGEXP_SUBSTR(user_id, '([0-9]+)', 1, 1, 'e', 1)`) isolates `'10'`, `'20'`, `'30'`, and `TRY_CAST(... AS INT)` converts them cleanly to integers.
5. `HASH(event_id, user_id)` produces fast 64-bit integer fingerprints, while `MD5_HEX(event_id)` produces a deterministic 32-character hex digest.

**Example 2: Practical — JSON null normalization, `LISTAGG`, and `ARRAY_AGG`**

*(Uses preloaded table `raw_orders` — click **View Setup** to inspect the full input data.)*

| order_id | customer.id | total_usd | tags |
|---|---|---|---|
| ORD-1001 | 101 | 420.50 | `["priority", "api"]` |
| ORD-1002 | 102 | 89.00 | `["web"]` |
| ORD-1003 | 101 | 0.00 | `[]` |
| ORD-1004 | 103 | 240.00 | `["api", "vip", "api"]` |
| ORD-1005 | 104 | 65.00 | *(missing)* |

```sql runnable="snowflake" dataset="raw_orders_json"
SELECT
  o.payload:customer.id::INT AS customer_id,
  COUNT(DISTINCT o.order_id) AS order_count,
  ROUND(SUM(NVL(o.payload:total_usd::NUMBER, 0.0)), 2) AS total_spend,
  NVL(LISTAGG(DISTINCT f.value::STRING, ',') WITHIN GROUP (ORDER BY f.value::STRING), '') AS all_tags,
  ARRAY_AGG(DISTINCT o.order_id ORDER BY o.order_id) AS order_ids
FROM raw_orders o,
LATERAL FLATTEN(INPUT => o.payload:tags, OUTER => TRUE) f
GROUP BY 1
ORDER BY customer_id;
```

**Expected output:**

| customer_id | order_count | total_spend | all_tags | order_ids |
|---|---|---|---|---|
| 101 | 2 | 420.5 | api,priority | [ORD-1001, ORD-1003] |
| 102 | 1 | 89.0 | web | [ORD-1002] |
| 103 | 1 | 240.0 | api,vip | [ORD-1004] |
| 104 | 1 | 65.0 | | [ORD-1005] |

**Step-by-step trace:**
1. Customer `101` appears in both `ORD-1001` (`$420.50`, tags `["priority", "api"]`) and `ORD-1003` (`$0.00`, tags `[]`). Notice why `COUNT(DISTINCT o.order_id)` is critical: flattening `ORD-1001`'s two tags produces 2 rows for `ORD-1001`, so plain `COUNT(*)` would have overcounted `order_count` as `3`!
2. `LISTAGG(DISTINCT f.value::STRING, ',') WITHIN GROUP (ORDER BY f.value::STRING)` sorts alphabetically and deduplicates tags (`'api,priority'`), while `NVL(..., '')` turns `ORD-1005`'s missing `tags` (`NULL` from `LISTAGG`) into `''`.
3. `ARRAY_AGG(DISTINCT o.order_id ORDER BY o.order_id)` packs each customer's distinct order IDs into a sorted array (`[ORD-1001, ORD-1003]`).

**Example 3: Edge case — `OBJECT_CONSTRUCT_KEEP_NULL`, `SPLIT_TO_TABLE`, `TIME_SLICE`, and `HASH_AGG`**

```sql reference="Snowflake Native Functions SQL"
SELECT
  OBJECT_CONSTRUCT_KEEP_NULL('id', customer_id, 'tier', tier, 'spend', ZEROIFNULL(total_usd)) AS audit_json,
  TRY_PARSE_JSON(raw_meta):env::STRING AS env_name,
  TIME_SLICE(event_ts, 15, 'MINUTE', 'START') AS bucket_15m,
  DATEADD(day, 30, DATE_TRUNC('month', CURRENT_DATE())) AS invoice_due_date,
  s.value::STRING AS single_tag
FROM ANALYTICS_DB.SILVER.ORDERS_STAGE,
TABLE(SPLIT_TO_TABLE(tags_csv, ',')) s;

-- Compare two full tables in O(1) output rows without scanning rows across network:
SELECT
  (SELECT HASH_AGG(*) FROM ANALYTICS_DB.GOLD.FACT_ORDERS) AS prod_hash,
  (SELECT HASH_AGG(*) FROM ANALYTICS_DB.DEV.FACT_ORDERS) AS dev_hash;
```

**Step-by-step trace:**
1. `OBJECT_CONSTRUCT_KEEP_NULL` ensures `"tier": null` stays in the JSON object (whereas `OBJECT_CONSTRUCT` drops keys with `NULL` values).
2. `TIME_SLICE(event_ts, 15, 'MINUTE', 'START')` rounds `09:22:00` down to `09:15:00` cleanly without manual `EXTRACT(MINUTE ...)` division arithmetic.
3. `HASH_AGG(*)` computes an order-independent 64-bit fingerprint over an entire table—letting CI checks prove two 100-million-row tables are identical in seconds.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Writing `CAST(raw_amount AS NUMBER(10,2))` or `PARSE_JSON(webhook_body)` on raw ingestion columns—one `'TBD'` string or truncated JSON string aborts the entire 50-million-row `MERGE`!
- ✅ **Right:** Always use `TRY_CAST` / `TRY_TO_NUMBER` / `TRY_PARSE_JSON` on untrusted inputs and route `NULL` failures to a data-quality metric or quarantine table.
- ❌ **Wrong:** Writing `MD5_HEX(col_a || col_b)` to build a composite surrogate key—if `col_b` is `NULL`, `col_a || NULL` becomes `NULL`, and `'ab' || 'c'` collides with `'a' || 'bc'`!
- ✅ **Right:** Always coalesce and delimit composite hash inputs: `MD5_HEX(COALESCE(col_a, '') || '|' || COALESCE(col_b, ''))` (or use `HASH(col_a, col_b)` internally, which handles `NULL`s and column boundaries safely).
- ❌ **Wrong:** Dividing `SUM(revenue) / SUM(clicks)` without a zero guard, or assuming `DATEDIFF('day', '2026-03-01 23:55:00', '2026-03-02 00:05:00')` returns `0` (elapsed 24h days).
- ✅ **Right:** Wrap denominators with `NULLIFZERO(SUM(clicks))` (or `NULLIF(..., 0)`), and use `DATEDIFF('second', ...)` / `86400.0` when you need true elapsed 24-hour durations instead of midnight boundary counts.

## When to Use & Comparisons

| Need | Best Function | Avoid / Watch Out For |
|---|---|---|
| Replace `NULL` with `0` for addition | `ZEROIFNULL(x)` | Don't use on denominators—use `NULLIFZERO(x)` on denominators! |
| Safe fallback with expensive 2nd arg | `COALESCE(a, b)` | Avoid `NVL(a, expensive_expr)` because `NVL` evaluates `b` even when `a` is non-null |
| Fast SCD2 row-change check in Snowflake | `HASH(*)` or `HASH(c1, c2, ...)` | Never compare Snowflake `HASH()` values against Python/Spark hashes—use `SHA2_HEX` / `MD5_HEX` for cross-system keys |
| Compare entire table parity in CI | `HASH_AGG(*)` | Sensitive to column types/order; project identical column lists if schemas differ |
| Bucket timestamps into 5m / 15m windows | `TIME_SLICE(ts, 15, 'MINUTE')` | Cleaner and less error-prone than `DATE_TRUNC` + manual modulo arithmetic |

## Key Takeaways

- Use `TRY_CAST`, `TRY_TO_NUMBER`, `TRY_TO_DATE`, and `TRY_PARSE_JSON` in Bronze-to-Silver models so a single bad record produces `NULL` rather than crashing batch jobs.
- Pair `ZEROIFNULL(x)` for nullable additive metrics with `NULLIFZERO(denom)` to eliminate division-by-zero errors.
- Remember `OBJECT_CONSTRUCT` drops `NULL` keys (`_KEEP_NULL` keeps them), `COALESCE` short-circuits whereas `NVL` evaluates both arguments, and `DATEDIFF` counts **crossed boundaries** rather than elapsed durations.
- Use `HASH(...)` / `HASH_AGG(*)` for ultra-fast internal change detection and table diffing, and `MD5_HEX` / `SHA2_HEX` with `COALESCE` + delimiters for portable surrogate keys.
