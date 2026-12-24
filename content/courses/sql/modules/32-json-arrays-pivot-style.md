---
id: sql-32-json-arrays-pivot-style
moduleId: mod-10
order: 4
title: Querying JSON/Arrays, Pivot/Unpivot & Maintainable SQL Style
estimatedMinutes: 15
tags: [JSON, Arrays, PIVOT, UNPIVOT, LATERAL, SQL Style]
linkedChallengeIds: [sql-ch-29, sql-ch-30, sql-ch-39]
---

## Reshaping Semi-Structured Payloads and Maintaining Clean Analytical SQL

Modern pipelines rarely consume tidy, third-normal-form tables. Webhook streams and API extracts land as raw **JSON strings/objects** and **nested arrays** inside warehouses, while reporting layers constantly reshape data between **tall** (normalized, one category per row) and **wide** (spreadsheet/BI matrix, one column per category) formats.

At the same time, messy SQL with 6 levels of nested subqueries, `SELECT *`, 12 `UNION ALL` branches for unpivoting, and undocumented magic filters becomes impossible for a team to maintain. Knowing clean, single-scan patterns for JSON/array extraction, `PIVOT`/`UNPIVOT`, and production SQL style turns raw semi-structured payloads into reliable, readable analytical models.

## Querying JSON & Nested Arrays Safely

Working with semi-structured columns requires respecting **type extraction** and **empty-array survival**:

- **JSON text vs. typed extraction:** `JSON_EXTRACT(payload, '$.plan')` (or `->` in Postgres/DuckDB) returns a **JSON value** (often still wrapped in quotes like `'"pro"'`!), whereas `JSON_EXTRACT_STRING(payload, '$.plan')` (or `->>`) returns a clean unquoted `VARCHAR`—and turns JSON `null` into SQL `NULL` rather than the 4-character string `'null'`! For numbers and booleans, extract and `CAST(... AS INT)` (or `TRY_CAST` on dirty logs).
- **Array exploding (`UNNEST`) outer-join trap:** Writing `SELECT id, UNNEST(tags) FROM docs` behaves like an **`INNER JOIN`**—any row whose `tags` array is empty `[]` or `NULL` **silently disappears** from the output! Whenever parent rows with empty arrays must be preserved, use **`LEFT JOIN UNNEST(arr) AS t(val) ON TRUE`** (in DuckDB/Postgres) or `OUTER FLATTEN` / `LEFT JOIN UNNEST` (Snowflake/BigQuery).

## Reshaping Data: Tall ↔ Wide (`PIVOT` & `UNPIVOT`)

```diagram title="Tall vs Wide Table Shapes"
TALL (normalized, filter-friendly):    WIDE (spreadsheet / BI ready):
(month, channel, rev)                  (month, web_rev, mobile_rev)
('2025-01', 'web',    100)    ◀────▶   ('2025-01', 100, 50)
('2025-01', 'mobile',  50)
```

Compare portable ANSI patterns against engine-specific shorthand:

| Transformation | 100% Portable ANSI Pattern (Single Scan!) | Engine Shorthand (DuckDB / Snowflake / Spark) |
|---|---|---|
| **Tall → Wide (`PIVOT`)** | `SUM(CASE WHEN cat = 'web' THEN val ELSE 0 END)` or `SUM(val) FILTER (WHERE cat = 'web')` | `PIVOT tbl ON channel USING SUM(rev)` |
| **Wide → Tall (`UNPIVOT`)** | `CROSS JOIN LATERAL (VALUES ('Q1', q1), ('Q2', q2)) AS v(q, val)` | `UNPIVOT tbl ON q1, q2 INTO NAME q VALUE val` |

Notice why **`CROSS JOIN LATERAL (VALUES ...)`** (or native `UNPIVOT`) beats stacking `SELECT id, 'Q1', q1 FROM t UNION ALL SELECT id, 'Q2', q2 FROM t ...`: a 12-branch `UNION ALL` reads the entire table **12 times** (`12x` I/O cost!), whereas `LATERAL (VALUES ...)` explodes all columns in **1 single table scan**!

## Maintainable Production SQL Style Checklist

Great data teams treat SQL like production software:

1. **Linear CTEs over nested subqueries:** Name every CTE after its **grain or stage** (`raw_events`, `deduped_orders`, `daily_kpis`).
2. **Explicit column lists:** Never leave `SELECT *` in final production models (schema drift upstream breaks downstream dashboards silently).
3. **One expression per line, uppercase keywords, consistent commas:** Makes `git diff` clean during PR reviews (`+1` line per added metric).
4. **Defensive arithmetic & NULL safety:** Protect every division with `NULLIF(denom, 0)`, compare nullable keys with `IS DISTINCT FROM`, and attach explicit tie-breakers to every window `ORDER BY`.

## Worked Examples

**Example 1: Basic — parsing JSON attributes & array lengths (`raw_logs_json`)**

*(Uses preloaded table `raw_users` — click **View Setup** to inspect the full input data.)*

In `raw_users` (`raw_logs_json`), `payload_json` holds JSON objects (`{"plan":"pro","seats":5,"region":"us-east"}` and row `4` has `"region":null`), while `tags` holds `VARCHAR[]` arrays:

```sql runnable="sql" dataset="raw_logs_json"
SELECT
  raw_id,
  TRIM(full_name) AS user_name,
  JSON_EXTRACT_STRING(payload_json, '$.plan') AS plan,
  CAST(JSON_EXTRACT(payload_json, '$.seats') AS INT) AS seats,
  COALESCE(JSON_EXTRACT_STRING(payload_json, '$.region'), 'unknown') AS region,
  ARRAY_LENGTH(tags) AS tag_count
FROM raw_users
ORDER BY raw_id;
```

**Expected Output:**

| `raw_id` | `user_name` | `plan` | `seats` | `region` | `tag_count` |
|---|---|---|---|---|---|
| `1` | `alice smith` | `pro` | `5` | `us-east` | `2` |
| `2` | `Bob  Jones` | `free` | `1` | `eu-west` | `1` |
| `3` | `CAROL LEE` | `enterprise` | `25` | `us-west` | `3` |
| `4` | `dave_miller-99` | `pro` | `3` | `unknown` | `1` |

**Step-by-step trace:**
1. `JSON_EXTRACT_STRING(payload_json, '$.plan')` extracts unquoted strings (`'pro'`, `'free'`, `'enterprise'`).
2. `CAST(JSON_EXTRACT(payload_json, '$.seats') AS INT)` parses JSON numbers (`5, 1, 25, 3`) into true integers suitable for `SUM()` or arithmetic.
3. On `raw_id = 4`, `payload_json` has `"region":null`. `JSON_EXTRACT_STRING` converts JSON `null` into SQL `NULL`, allowing `COALESCE(..., 'unknown')` to substitute `'unknown'` cleanly.
4. `ARRAY_LENGTH(tags)` returns element counts (`2, 1, 3, 1`) without changing row grain.

**Example 2: Practical pipeline case — single-scan `UNPIVOT` via `CROSS JOIN LATERAL (VALUES ...)`**

Reshape wide quarterly revenue columns `(q1, q2, q3, q4)` into tall `(product_id, quarter, revenue)` rows in **one scan**, dropping `NULL` quarters while keeping `0.0`:

```sql runnable="sql"
WITH wide_kpis AS (
  SELECT 1 AS product_id, 100.0 AS q1, 150.0 AS q2, NULL::DOUBLE AS q3, 200.0 AS q4
  UNION ALL
  SELECT 2, 0.0, NULL::DOUBLE, 90.0, NULL::DOUBLE
)
SELECT
  w.product_id,
  v.quarter,
  v.revenue
FROM wide_kpis w
CROSS JOIN LATERAL (
  VALUES
    ('Q1', w.q1),
    ('Q2', w.q2),
    ('Q3', w.q3),
    ('Q4', w.q4)
) AS v(quarter, revenue)
WHERE v.revenue IS NOT NULL
ORDER BY w.product_id, v.quarter;
```

**Expected Output:**

| `product_id` | `quarter` | `revenue` |
|---|---|---|
| `1` | `Q1` | `100.0` |
| `1` | `Q2` | `150.0` |
| `1` | `Q4` | `200.0` |
| `2` | `Q1` | `0.0` |
| `2` | `Q3` | `90.0` |

**Step-by-step trace:**
1. `LATERAL` allows the right-hand `VALUES` table constructor to reference columns from each left-hand row (`w.q1..w.q4`).
2. For `product_id = 1`, `VALUES` emits 4 rows (`Q1: 100`, `Q2: 150`, `Q3: NULL`, `Q4: 200`); `WHERE v.revenue IS NOT NULL` drops `Q3`.
3. For `product_id = 2`, `Q1` has `0.0` (`0.0 IS NOT NULL` is `TRUE`, so zero revenue survives!), while `Q2` and `Q4` (`NULL`) are dropped—all in **1 single scan** of `wide_kpis`!

**Example 3: Edge case — exploding arrays safely without losing empty-array rows**

Preserve `doc_id = 2` (which has an empty `[]` array) when flattening `tags` into rows:

```sql runnable="sql"
WITH docs AS (
  SELECT 1 AS doc_id, ['sql', 'etl'] AS tags
  UNION ALL
  SELECT 2, []::VARCHAR[]
)
SELECT
  d.doc_id,
  t.tag
FROM docs d
LEFT JOIN UNNEST(d.tags) AS t(tag) ON TRUE
ORDER BY d.doc_id, t.tag;
```

**Expected Output:**

| `doc_id` | `tag` |
|---|---|
| `1` | `etl` |
| `1` | `sql` |
| `2` | `NULL` |

**Step-by-step trace:**
1. `doc_id = 1` expands its 2-element array `['sql', 'etl']` into 2 rows.
2. `doc_id = 2` has an empty `[]` array, so `UNNEST(d.tags)` yields 0 rows for it. Because we wrote `LEFT JOIN UNNEST(...) ON TRUE` instead of `SELECT doc_id, UNNEST(tags)` (which acts like an `INNER JOIN`), `doc_id = 2` survives with `tag = NULL`!

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Writing `SELECT id, UNNEST(tags) FROM docs` when some rows have `[]` or `NULL` arrays—silently deletes every row with an empty array!
- ✅ **Right:** Use `LEFT JOIN UNNEST(d.tags) AS t(tag) ON TRUE` (or `OUTER => TRUE` in Snowflake `FLATTEN`) whenever empty/null array rows must remain in the output.

- ❌ **Wrong:** Unpivoting 12 monthly columns by writing 12 separate `SELECT ... UNION ALL SELECT ...` branches (forces `12x` full table scans and creates massive copy-paste bugs).
- ✅ **Right:** Use `CROSS JOIN LATERAL (VALUES ('m01', m01), ...)` or native `UNPIVOT` to reshape wide tables in **one single scan**.

- ❌ **Wrong:** Leaving `SELECT *` in production analytics models or comparing JSON extraction output from `JSON_EXTRACT` (`'"pro"'` with quotes!) against `'pro'` without unquoting.
- ✅ **Right:** Use `JSON_EXTRACT_STRING` / `->>` for text fields and explicit `CAST` / `TRY_CAST` for numeric/boolean JSON attributes, and always list explicit column names in production SQL models.

- ❌ **Wrong:** Using `COALESCE(val, 0)` in `UNPIVOT` before filtering `WHERE val IS NOT NULL` when `NULL` means *"not applicable"* rather than `0`—or dropping `0.0` alongside `NULL` via `WHERE val > 0`!
- ✅ **Right:** Preserve `NULL` vs. `0.0` distinction cleanly: filter `WHERE v.revenue IS NOT NULL` so genuine `0.0` activity stays visible while missing periods drop.

## When to Use & Comparisons

| Task | Portable ANSI Pattern | Engine Shorthand | Scan Cost / Safety |
|---|---|---|---|
| **Extract JSON text safely** | `JSON_EXTRACT_STRING(j, '$.k')` / `j->>'k'` | `payload:k::STRING` (Snowflake) | Returns SQL `NULL` on JSON `null` (no stray quotes!) |
| **Explode array preserving empties** | `LEFT JOIN UNNEST(arr) AS t(v) ON TRUE` | `LATERAL FLATTEN(input => arr, OUTER => TRUE)` (Snowflake) | Keeps empty `[]` / `NULL` parent rows intact |
| **Tall → Wide (`PIVOT`)** | `SUM(CASE WHEN c = 'x' THEN v ELSE 0 END)` | `PIVOT tbl ON c USING SUM(v)` | **1 scan**; `CASE` is 100% ANSI portable |
| **Wide → Tall (`UNPIVOT`)** | `CROSS JOIN LATERAL (VALUES ...)` | `UNPIVOT tbl ON c1, c2 INTO ...` | **1 scan** (vs. `K` scans for `UNION ALL`) |

**Rule of thumb:** Prefer **`SUM(CASE WHEN ...)`** for pivots and **`CROSS JOIN LATERAL (VALUES ...)`** (or native `UNPIVOT`) for unpivots—both run in a single scan and work predictably across modern engines. Pair every pipeline query with named CTEs, explicit column projections, and `NULL`-safe arithmetic.

## Key Takeaways

- Use `JSON_EXTRACT_STRING` (or `->>`) for unquoted strings and `CAST(JSON_EXTRACT(...) AS TYPE)` (or `TRY_CAST`) for typed numbers/booleans.
- `SELECT id, UNNEST(arr)` drops rows with empty `[]` or `NULL` arrays; use **`LEFT JOIN UNNEST(arr) AS t(val) ON TRUE`** to preserve them.
- Pivot tall tables with conditional `SUM(CASE WHEN ...)` / `FILTER`, and unpivot wide tables in **one scan** using `CROSS JOIN LATERAL (VALUES ...)`.
- Write maintainable SQL like production code: stage-named CTEs, explicit columns (never `SELECT *`), `NULLIF` division guards, and deterministic tie-breakers.
