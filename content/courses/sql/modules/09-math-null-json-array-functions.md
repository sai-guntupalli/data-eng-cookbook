---
id: sql-09-math-null-json-array-functions
moduleId: mod-3
order: 3
title: Math, Null, Conditional & Semi-Structured Functions (ROUND, CEIL, FLOOR, ABS, MOD, POWER, COALESCE, GREATEST, JSON_EXTRACT, UNNEST, ARRAY_AGG)
estimatedMinutes: 18
tags: [Math, JSON, Arrays, UNNEST, ARRAY_AGG, STRING_AGG, Reference]
linkedChallengeIds: [sql-ch-38, sql-ch-39]
---

## Vectorized Math, Multi-Column Conditionals, JSON, and Array Shaping

Beyond strings and dates, production data engineers routinely round billing metrics, clamp negative outliers, shard records evenly across buckets, unpack JSON payloads emitted by REST APIs or Kafka topics, and explode or re-assemble nested arrays. Doing these transformations inside SQL keeps your pipelines declarative, avoids shipping raw rows across the network to Python microservices, and pushes computation straight to vectorized warehouse engines.

This reference chapter covers **14 essential functions** across four everyday categories: **Math** (`ROUND`, `CEIL`, `FLOOR`, `ABS`, `MOD`, `POWER`), **Null & Multi-Column Conditionals** (`COALESCE`, `NULLIF`, `GREATEST`, `LEAST`), **JSON Parsing** (`JSON_EXTRACT`, `JSON_EXTRACT_STRING`), and **Array / String Packing & Unpacking** (`UNNEST`, `ARRAY_AGG`, `STRING_AGG`). Pay close attention to `NULL` propagation and negative-number edge cases, where subtle assumptions cause silent data corruption.

## Math Functions (`ROUND`, `CEIL`, `FLOOR`, `ABS`, `MOD`, `POWER`)

All scalar math functions return **`NULL`** whenever any input is `NULL`:

| Function | Signature | Edge & Negative-Number Behavior | Pipeline Use Case |
|---|---|---|---|
| `ROUND` | `ROUND(x [, n])` | `n` defaults to `0`; negative `n` rounds left of decimal (`ROUND(1234, -2)` → `1200`). Watch out: `DOUBLE` uses IEEE-754 binary approximation; `DECIMAL` rounds exact base-10 half-away-from-zero (`ROUND(2.5)` → `3`) | Formatting currency, percentages, and KPI ratios |
| `CEIL` / `CEILING` | `CEIL(x)` | Rounds **up** toward `+∞`: `CEIL(2.1)` = `3`, **`CEIL(-2.1)` = `-2`** (not `-3`!) | Computing minimum billing tiers, containers, or page counts (`CEIL(total / page_size)`) |
| `FLOOR` | `FLOOR(x)` | Rounds **down** toward `-∞`: `FLOOR(2.9)` = `2`, **`FLOOR(-14.2)` = `-15`** (not `-14`!) | Flooring histograms or integer bucketing (`FLOOR(price / 10) * 10`) |
| `ABS` | `ABS(x)` | Magnitude (`ABS(-14.2)` = `14.2`); edge case: `ABS(-2147483648)` on 32-bit `INT` can overflow unless cast to `BIGINT` | Computing absolute forecast error (`ABS(actual - predicted)`) |
| `MOD` (or `%`) | `MOD(a, b)` | Remainder after division; **`MOD(a, 0)` throws divide-by-zero** (guard with `NULLIF(b, 0)`); sign of remainder matches dividend `a` (`MOD(-10, 3)` = `-1`) | Deterministic hash/ID sharding (`MOD(user_id, 10)`), even/odd checks |
| `POWER` / `POW` | `POWER(x, y)` | Returns `DOUBLE`; `POWER(0, 0)` = `1`; negative base with fractional exponent (`POWER(-4, 0.5)`) raises domain error / `NaN` | Exponential backoff, compound growth (`POWER(1 + rate, years)`), bitmasks |

## Null & Row-Wise Multi-Value Conditionals (`COALESCE`, `NULLIF`, `GREATEST`, `LEAST`)

Remember the crucial axis distinction: `MAX(col)` and `MIN(col)` aggregate **vertically across rows**, whereas `GREATEST(a, b, c)` and `LEAST(a, b, c)` compare **horizontally across multiple columns on the same row**:

| Function | Signature | `NULL` Behavior (Critical!) | Pipeline Use Case |
|---|---|---|---|
| `COALESCE` | `COALESCE(a, b, ...)` | Returns first non-`NULL` argument left-to-right; returns `NULL` only if **all** args are `NULL` | Defaulting missing scores/amounts, priority fallback chains (`COALESCE(mobile, home, work)`) |
| `NULLIF` | `NULLIF(a, b)` | Returns `NULL` if `a = b`, else returns `a`; `NULLIF(NULL, b)` returns `NULL` | Zero-division guard (`x / NULLIF(y, 0)`), normalizing `''` to `NULL` |
| `GREATEST` | `GREATEST(a, b, ...)` | **Returns `NULL` if *any* argument is `NULL`** in ANSI SQL (DuckDB, Postgres, Snowflake, BigQuery)! *(MySQL returns `NULL` too; Oracle/Spark `GREATEST` skips `NULL` unless all are `NULL`)* | Clamping lower bounds (`GREATEST(0.0, score)`), latest timestamp across `created_at, updated_at` |
| `LEAST` | `LEAST(a, b, ...)` | Same strict `NULL` propagation: `LEAST(100, NULL)` → **`NULL`**! | Capping upper bounds (`LEAST(100.0, pct)`), earliest milestone date per entity |

## Semi-Structured JSON & Array Functions (`JSON_EXTRACT`, `UNNEST`, `ARRAY_AGG`, `STRING_AGG`)

Modern warehouses store nested API responses and clickstream event attributes inside `VARCHAR`/JSON columns and `ARRAY` (`TYPE[]`) columns:

```diagram title="Packing vs Unpacking Rows in SQL"
Long Rows: ('SKU-A'), ('SKU-B')
   │
   ▼  ARRAY_AGG(sku ORDER BY sku)    ──▶ ['SKU-A', 'SKU-B'] (array)
   ▼  STRING_AGG(sku, ', ' ORDER BY) ──▶ 'SKU-A, SKU-B'     (text)

Array Cell: ['sql', 'python']
   │
   ▼  UNNEST(tags)                   ──▶ ('sql'), ('python') (rows)
```

| Function | Signature | `NULL` & Edge Behavior | Pipeline Use Case |
|---|---|---|---|
| `JSON_EXTRACT` | `JSON_EXTRACT(doc, '$.path')` (or `doc -> '$.path'`) | Returns raw JSON type (**keeps quotes on strings**, e.g. `'"pro"'`!); missing path or `NULL` `doc` → `NULL` | Extracting numeric/boolean/nested JSON nodes before `CAST` |
| `JSON_EXTRACT_STRING` | `JSON_EXTRACT_STRING(doc, '$.path')` (or `doc ->> '$.path'`) | Extracts JSON scalar as **unquoted `VARCHAR`** (`'pro'`); JSON `null` (`{"region": null}`) → SQL `NULL`! | Filtering or grouping JSON string fields cleanly (`plan = 'pro'`) |
| `UNNEST` | `UNNEST(arr)` | Explodes array into 1 row per element; **empty array `[]` or `NULL` array produces 0 rows** (silently drops the parent row unless `LEFT JOIN`ed via lateral/unnest!) | Flattening nested event `tags` or line-item arrays into normalized fact rows |
| `ARRAY_AGG` | `ARRAY_AGG(col [ORDER BY ...])` | Includes `NULL` elements inside the array by default in DuckDB/Postgres (use `FILTER (WHERE col IS NOT NULL)` to skip `NULL`s); empty group → `NULL` | Re-packing normalized tags or collecting ordered event paths per session |
| `STRING_AGG` | `STRING_AGG(col, sep [ORDER BY ...])` | **Skips `NULL` values** cleanly (unlike `ARRAY_AGG`); empty group → `NULL` | Producing human-readable comma-separated lists per order/customer |

Always include `ORDER BY` *inside* `ARRAY_AGG` and `STRING_AGG`—without it, array element order depends on physical scan order and fails unit tests intermittently.

## Worked Examples

Using `raw_users` from `raw_logs_json` (`4` rows) and `order_items` from `orders_basic` (`6` rows):

| raw_id | full_name | score | tags | payload_json |
|---|---|---|---|---|
| 1 | `'  alice smith '` | `92.456` | `['sql', 'python']` | `{"plan":"pro","seats":5,"region":"us-east"}` |
| 2 | `'Bob  Jones'` | `88.5` | `['spark']` | `{"plan":"free","seats":1,"region":"eu-west"}` |
| 3 | `'CAROL LEE'` | `NULL` | `['sql', 'dbt', 'airflow']` | `{"plan":"enterprise","seats":25,"region":"us-west"}` |
| 4 | `'dave_miller-99'` | `-14.2` | `['sql']` | `{"plan":"pro","seats":3,"region":null}` |

**Example 1: Basic — rounding, clamping (`GREATEST`/`LEAST`), `ABS`, `MOD`, and `POWER`**

```sql runnable="sql" dataset="raw_logs_json"
SELECT
  raw_id,
  score,
  ROUND(COALESCE(score, 0.0), 1) AS rounded_score,
  CEIL(ABS(COALESCE(score, 0.0))) AS ceil_abs_score,
  FLOOR(COALESCE(score, 0.0)) AS floored_score,
  GREATEST(0.0, LEAST(100.0, COALESCE(score, 0.0))) AS clamped_0_to_100,
  MOD(raw_id, 2) AS bucket_mod_2,
  POWER(2, raw_id) AS pow_2
FROM raw_users
ORDER BY raw_id;
```

Expected output:

| raw_id | score | rounded_score | ceil_abs_score | floored_score | clamped_0_to_100 | bucket_mod_2 | pow_2 |
|---|---|---|---|---|---|---|---|
| 1 | 92.456 | 92.5 | 93.0 | 92.0 | 92.456 | 1 | 2.0 |
| 2 | 88.5 | 88.5 | 89.0 | 88.0 | 88.5 | 0 | 4.0 |
| 3 | NULL | 0.0 | 0.0 | 0.0 | 0.0 | 1 | 8.0 |
| 4 | -14.2 | -14.2 | 15.0 | -15.0 | 0.0 | 0 | 16.0 |

**Step-by-step trace:**
1. Row `1` (`score = 92.456`): `ROUND(..., 1)` rounds `92.456` → `92.5`. `CEIL(ABS(92.456))` = `93.0`. `FLOOR(92.456)` = `92.0`. `LEAST(100.0, 92.456)` = `92.456`, then `GREATEST(0.0, 92.456)` = `92.456`. `MOD(1, 2) = 1` and `POWER(2, 1) = 2.0`.
2. Row `3` (`score = NULL`): `COALESCE(NULL, 0.0)` turns missing score into `0.0` *before* `ROUND`, `CEIL`, `FLOOR`, and `GREATEST`/`LEAST` run—without `COALESCE`, every column would return `NULL`!
3. Row `4` (`score = -14.2`): Notice the negative-number mechanics! `ABS(-14.2)` is `14.2`, so `CEIL(14.2)` is `15.0`. Meanwhile, `FLOOR(-14.2)` rounds *down toward negative infinity*, producing **`-15.0`** (not `-14.0`). Finally, `GREATEST(0.0, LEAST(100.0, -14.2))` clamps `-14.2` up to `0.0`.

**Example 2: Practical pipeline case — extracting JSON fields and exploding arrays (`UNNEST`)**

Parse `payload_json` (`plan`, `seats`, `region`) and flatten `tags` into one row per `(raw_id, tag)` using `raw_users`:

```sql runnable="sql" dataset="raw_logs_json"
SELECT
  raw_id,
  JSON_EXTRACT_STRING(payload_json, '$.plan') AS plan,
  CAST(JSON_EXTRACT(payload_json, '$.seats') AS INT) AS seats,
  COALESCE(JSON_EXTRACT_STRING(payload_json, '$.region'), 'unknown') AS region,
  UNNEST(tags) AS tag
FROM raw_users
ORDER BY raw_id, tag;
```

Expected output:

| raw_id | plan | seats | region | tag |
|---|---|---|---|---|
| 1 | pro | 5 | us-east | python |
| 1 | pro | 5 | us-east | sql |
| 2 | free | 1 | eu-west | spark |
| 3 | enterprise | 25 | us-west | airflow |
| 3 | enterprise | 25 | us-west | dbt |
| 3 | enterprise | 25 | us-west | sql |
| 4 | pro | 3 | unknown | sql |

**Step-by-step trace:**
1. On row `1`, `JSON_EXTRACT_STRING(payload_json, '$.plan')` returns `'pro'` without literal JSON quotes, while `CAST(JSON_EXTRACT(..., '$.seats') AS INT)` parses JSON number `5` into SQL `INT`. `UNNEST(['sql', 'python'])` duplicates row `1` into two output rows (`'python'` and `'sql'`).
2. On row `3`, `tags` has 3 elements (`['sql', 'dbt', 'airflow']`), expanding row `3` into 3 output rows sorted alphabetically by `tag`.
3. On row `4`, `payload_json` contains `"region": null` (a JSON null). `JSON_EXTRACT_STRING` converts JSON `null` into SQL `NULL`, so `COALESCE(..., 'unknown')` substitutes `'unknown'` cleanly.

**Example 3: Edge case — `ARRAY_AGG` & `STRING_AGG` ordering + `GREATEST` with `NULL`**

Roll `order_items` SKUs back up per `order_id` deterministically, and inspect what `GREATEST(10, NULL)` evaluates to:

```sql runnable="sql" dataset="orders_basic"
SELECT
  order_id,
  STRING_AGG(sku, ', ' ORDER BY sku) AS sku_list_text,
  ARRAY_AGG(sku ORDER BY sku) AS sku_array,
  GREATEST(10, NULL) AS greatest_with_null
FROM order_items
GROUP BY order_id
ORDER BY order_id;
```

Expected output:

| order_id | sku_list_text | sku_array | greatest_with_null |
|---|---|---|---|
| 101 | SKU-A, SKU-B | [SKU-A, SKU-B] | NULL |
| 102 | SKU-A | [SKU-A] | NULL |
| 103 | SKU-C | [SKU-C] | NULL |
| 105 | SKU-B | [SKU-B] | NULL |
| 106 | SKU-A | [SKU-A] | NULL |

**Step-by-step trace:**
1. `order_items` for `order_id = 101` has two rows (`'SKU-A'` and `'SKU-B'`). Putting `ORDER BY sku` *inside* `STRING_AGG(sku, ', ' ORDER BY sku)` and `ARRAY_AGG(sku ORDER BY sku)` forces deterministic alphabetical order (`'SKU-A, SKU-B'`).
2. Notice `greatest_with_null`: `GREATEST(10, NULL)` returns **`NULL`** on every row! Unlike vertical `MAX(col)` (which ignores `NULL`s across rows), horizontal `GREATEST(a, b)` in DuckDB, Postgres, Snowflake, and BigQuery returns `NULL` if *any* argument is `NULL`. Wrap nullable arguments with `COALESCE` (`GREATEST(COALESCE(a, -999999), COALESCE(b, -999999))`) when missing columns should be skipped.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Confusing `MAX(col)` with `GREATEST(a, b)` or calling `GREATEST(score_a, score_b)` without `COALESCE`. If `score_b` is `NULL` on one row, `GREATEST` wipes out `score_a` and returns `NULL`!
- ✅ **Right:** Use `MAX(col)` across rows and `GREATEST(a, b)` across columns on the same row—and wrap nullable inputs (`GREATEST(COALESCE(a, 0), COALESCE(b, 0))`) when `NULL` should not dominate.

- ❌ **Wrong:** Using `JSON_EXTRACT(payload, '$.plan') = 'pro'` for string comparisons. `JSON_EXTRACT` returns `'"pro"'` (with literal JSON double quotes around it!), so `'"pro"' = 'pro'` evaluates to `FALSE`!
- ✅ **Right:** Always use `JSON_EXTRACT_STRING(payload, '$.plan')` (or `->>`) for string extraction, and `JSON_EXTRACT` (or `->`) + `CAST` for numeric/boolean fields.

- ❌ **Wrong:** Calling `SELECT id, UNNEST(tags) FROM events` on a table where some rows have empty arrays `[]` or `NULL` arrays without checking row preservation—`UNNEST([])` silently drops the entire parent row!
- ✅ **Right:** When parent rows with empty/missing arrays must survive, use `LEFT JOIN UNNEST(COALESCE(tags, [NULL]))` or `CROSS JOIN` / lateral unnest with `LEFT JOIN ... ON TRUE` (dialect-dependent).

- ❌ **Wrong:** Omitting `ORDER BY` inside `ARRAY_AGG(sku)` or `STRING_AGG(sku, ',')`—produces non-deterministic arrays across parallel worker threads.
- ✅ **Right:** Always write `ARRAY_AGG(sku ORDER BY sku)` and `STRING_AGG(sku, ', ' ORDER BY sku)` (and add `DISTINCT` inside if duplicates should be removed: `STRING_AGG(DISTINCT sku, ', ' ORDER BY sku)`).

## When to Use & Comparisons

| Task | Correct Function | Key Edge Case / Caveat |
|---|---|---|
| Max across **rows** | `MAX(x)` | Aggregate/window; ignores `NULL`s |
| Max across **columns** (same row) | `GREATEST(a, b, c)` | Scalar; returns `NULL` if *any* argument is `NULL` |
| Extract JSON string cleanly | `JSON_EXTRACT_STRING(doc, '$.k')` / `->>` | Returns unquoted `VARCHAR`; JSON `null` → SQL `NULL` |
| Extract JSON number/object | `CAST(JSON_EXTRACT(doc, '$.n') AS INT)` | Keep `JSON_EXTRACT` / `->` for non-string types |
| Explode array to rows | `UNNEST(arr)` | Drops rows with `[]` or `NULL` arrays |
| Pack rows into array / text | `ARRAY_AGG(c ORDER BY c)` / `STRING_AGG(c, ', ' ORDER BY c)` | `ARRAY_AGG` keeps `NULL`s unless filtered; `STRING_AGG` skips `NULL`s |
| Guard remainder / division | `MOD(a, NULLIF(b, 0))` | `MOD(a, 0)` crashes with divide-by-zero |

## Key Takeaways

- `ROUND`, `CEIL`, `FLOOR`, `ABS`, `MOD`, and `POWER` all propagate `NULL`s; remember `FLOOR(-14.2) = -15` and `CEIL(-14.2) = -14`.
- `GREATEST` / `LEAST` compare horizontally across columns on one row and return `NULL` if *any* argument is `NULL` (guard with `COALESCE`).
- Use `JSON_EXTRACT_STRING` (`->>`) for unquoted text fields and `JSON_EXTRACT` (`->`) + `CAST` for numbers/booleans.
- `UNNEST(arr)` explodes arrays into rows and drops empty/null arrays; `ARRAY_AGG` and `STRING_AGG` pack rows back together (always add `ORDER BY` inside!).
- Guard `MOD(a, b)` denominators with `NULLIF(b, 0)` just like regular division.
