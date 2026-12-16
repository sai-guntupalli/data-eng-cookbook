---
id: sql-06-safe-comparisons
moduleId: mod-2
order: 3
title: Safe Comparisons (COALESCE, NULLIF, IS DISTINCT FROM)
estimatedMinutes: 15
tags: [COALESCE, NULLIF, IS DISTINCT FROM, Division by Zero]
linkedChallengeIds: [sql-ch-26, sql-ch-38]
---

## Null-Safe Comparisons and Zero-Division Guards in Dirty Datasets

Production datasets rarely look as clean as textbook schemas: customers sign up without referral codes, CRM fields arrive as empty strings `''` instead of `NULL`, ad campaigns log `0` impressions on paused days, and Slowly Changing Dimension (SCD) snapshots compare nullable attributes from yesterday against today. Relying on naive `=`, `<>`, or `/` operators on these columns produces two classic production failures: **division-by-zero runtime crashes** that abort batch jobs, and **silent comparison bugs** where `NULL <> 'pro'` returns `UNKNOWN` and fails to detect real data changes.

Three concise ANSI SQL constructs—`COALESCE`, `NULLIF`, and `IS DISTINCT FROM` / `IS NOT DISTINCT FROM`—eliminate these bugs cleanly without verbose `CASE WHEN` boilerplate.

## `COALESCE`: Short-Circuit Fallback Chains

`COALESCE(expr1, expr2, ..., exprN)` evaluates arguments left-to-right and returns the **first expression that is not `NULL`**. If every argument is `NULL`, `COALESCE` returns `NULL`.

Two subtle mechanics make `COALESCE` special:
1. **Short-circuiting:** Once SQL finds a non-`NULL` argument, it stops evaluating later arguments (useful when later arguments are expensive expressions).
2. **Type compatibility:** Like `CASE WHEN`, all arguments to `COALESCE` must resolve to a common compatible data type—`COALESCE(customer_id, 'unknown')` fails unless you `CAST(customer_id AS VARCHAR)`.

## `NULLIF`: Guarding Division by Zero & Normalizing Sentinels

`NULLIF(a, b)` compares `a` and `b`:
- If `a = b`, `NULLIF` returns **`NULL`**.
- Otherwise (including if `a` is already `NULL`), `NULLIF` returns **`a`**.

Why is that so powerful? Because in SQL, dividing any number by `NULL` returns **`NULL`** cleanly instead of throwing a fatal `Division by zero` error! Wrapping denominators in `NULLIF(denominator, 0)` (for example, `clicks / NULLIF(impressions, 0)`) turns every zero-denominator row into `NULL` (or `0.0` if further wrapped in `COALESCE(..., 0.0)`).

`NULLIF` is equally handy in data cleaning for converting sentinel values (`''`, `'N/A'`, `-1`) into true SQL `NULL`s: `NULLIF(TRIM(note), '')` ensures blank whitespace strings become `NULL` so `COUNT(note)` and `COALESCE(note, 'default')` handle them consistently.

```diagram title="How NULLIF Prevents Division by Zero"
impressions = 0  ──▶ NULLIF(0, 0)  = NULL ──▶ clicks / NULL = NULL
impressions = 50 ──▶ NULLIF(50, 0) = 50   ──▶ clicks / 50   = 0.50
```

## `IS DISTINCT FROM` & `IS NOT DISTINCT FROM`: Null-Safe Equality

Remember from three-valued logic that `old_tier <> new_tier` evaluates to `UNKNOWN` whenever *either* side is `NULL`. `IS DISTINCT FROM` and `IS NOT DISTINCT FROM` upgrade SQL comparison to true two-valued (`TRUE`/`FALSE`) null-safe semantics:

| `a` | `b` | `a = b` | `a IS NOT DISTINCT FROM b` | `a <> b` | `a IS DISTINCT FROM b` |
|---|---|---|---|---|---|
| `'pro'` | `'pro'` | `TRUE` | **`TRUE`** | `FALSE` | **`FALSE`** |
| `'pro'` | `'free'` | `FALSE` | **`FALSE`** | `TRUE` | **`TRUE`** |
| `'pro'` | `NULL` | `UNKNOWN` | **`FALSE`** | `UNKNOWN` | **`TRUE`** |
| `NULL` | `NULL` | `UNKNOWN` | **`TRUE`** | `UNKNOWN` | **`FALSE`** |

Notice the magic row at the bottom: `NULL IS NOT DISTINCT FROM NULL` is **`TRUE`**, and `'pro' IS DISTINCT FROM NULL` is **`TRUE`**. That makes `IS DISTINCT FROM` the gold standard for incremental change detection (`WHERE old.tier IS DISTINCT FROM new.tier`)—capturing transitions from `NULL → 'pro'`, `'pro' → NULL`, and `'free' → 'pro'` while skipping unchanged `(NULL, NULL)` pairs!

*(Note: MySQL uses the spaceship operator `<=>` for `IS NOT DISTINCT FROM`, and BigQuery supports `IS DISTINCT FROM` natively in modern Standard SQL.)*

## Worked Examples

**Example 1: Basic — `COALESCE` fallback chains on `raw_users`**

In `raw_users` (`raw_logs_json`), Carol (`raw_id = 3`) has `email = NULL` and `score = NULL`:

| raw_id | full_name | email | score |
|---|---|---|---|
| 1 | `'  alice smith '` | `'ALICE@ACME.COM'` | `92.456` |
| 2 | `'Bob  Jones'` | `'bob@Beta.io '` | `88.5` |
| 3 | `'CAROL LEE'` | `NULL` | `NULL` |
| 4 | `'dave_miller-99'` | `'dave@acme.com'` | `-14.2` |

Supply safe defaults for missing email and score:

```sql runnable="sql" dataset="raw_logs_json"
SELECT
  raw_id,
  TRIM(full_name) AS clean_name,
  COALESCE(email, 'no-email@missing.local') AS contact_email,
  COALESCE(score, 0.0) AS safe_score
FROM raw_users
ORDER BY raw_id;
```

Expected output:

| raw_id | clean_name | contact_email | safe_score |
|---|---|---|---|
| 1 | alice smith | ALICE@ACME.COM | 92.456 |
| 2 | Bob  Jones | bob@Beta.io  | 88.5 |
| 3 | CAROL LEE | no-email@missing.local | 0.0 |
| 4 | dave_miller-99 | dave@acme.com | -14.2 |

**Step-by-step trace:**
1. For rows `1`, `2`, and `4`, `email` and `score` are non-`NULL`, so `COALESCE` immediately returns the original values.
2. For row `3` (`CAROL LEE`), `email` is `NULL`, so `COALESCE` skips argument 1 and returns `'no-email@missing.local'`. Similarly, `score` (`NULL`) falls back to `0.0`.
3. Notice that `COALESCE` works strictly on SQL `NULL`s: if row `2` had an empty string `''` instead of `NULL`, `COALESCE('', 'fallback')` would return `''` unless combined with `NULLIF(TRIM(email), '')` first!

**Example 2: Practical pipeline case — guarding division by zero and blank strings with `NULLIF`**

Compute click-through rate (`CTR %`) across ad campaigns where `'display'` has `0` impressions and `'search'` has an empty string `''` note:

```sql runnable="sql"
WITH ad_stats AS (
  SELECT 'search' AS channel, 25 AS clicks, 1000 AS impressions, '' AS note
  UNION ALL
  SELECT 'display', 0, 0, 'paused'
)
SELECT
  channel,
  NULLIF(note, '') AS clean_note,
  ROUND(100.0 * clicks / NULLIF(impressions, 0), 2) AS ctr_pct
FROM ad_stats;
```

Expected output:

| channel | clean_note | ctr_pct |
|---|---|---|
| search | NULL | 2.5 |
| display | paused | NULL |

**Step-by-step trace:**
1. For `'search'`: `note` is `''`, so `NULLIF('', '')` matches `a = b` and converts it into a true SQL `NULL`. For `ctr_pct`, `NULLIF(1000, 0)` returns `1000`, so `ROUND(100.0 * 25 / 1000, 2)` evaluates to `2.5` (`2.50`).
2. For `'display'`: `note` is `'paused'` (`'paused' <> ''`), so `NULLIF('paused', '')` returns `'paused'`. For `ctr_pct`, `impressions` is `0`, so `NULLIF(0, 0)` returns `NULL`, making `100.0 * 0 / NULL` evaluate to `NULL` cleanly instead of raising a zero-division error.

**Example 3: Edge case — comparing nullable columns with `IS DISTINCT FROM`**

Compare naive `referrer_id <> 1` against `referrer_id IS DISTINCT FROM 1` across `customers` (`orders_basic`):

```sql runnable="sql" dataset="orders_basic"
SELECT
  customer_id,
  customer_name,
  referrer_id,
  (referrer_id <> 1) AS naive_not_1,
  (referrer_id IS DISTINCT FROM 1) AS null_safe_not_1
FROM customers
ORDER BY customer_id;
```

Expected output:

| customer_id | customer_name | referrer_id | naive_not_1 | null_safe_not_1 |
|---|---|---|---|---|
| 1 | Alice | NULL | NULL | true |
| 2 | Bob | 1 | false | false |
| 3 | Carol | 1 | false | false |
| 4 | Dave | 2 | true | true |
| 5 | Eve | NULL | NULL | true |

**Step-by-step trace:**
1. Alice (`1`) and Eve (`5`) have `referrer_id = NULL`. `referrer_id <> 1` produces `NULL` (`UNKNOWN`), which a `WHERE` clause would silently discard!
2. `referrer_id IS DISTINCT FROM 1` treats `NULL` as a distinct value from `1`, returning **`true`** (`TRUE`) for Alice and Eve, **`false`** (`FALSE`) for Bob and Carol (`1 = 1`), and **`true`** for Dave (`2 <> 1`).
3. Every single row produces a deterministic `TRUE` or `FALSE`—zero `UNKNOWN` leaks.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Detecting attribute changes in Slowly Changing Dimensions (SCD) or CDC pipelines with `WHERE old.tier <> new.tier`. Whenever a customer's `tier` changes from `NULL` to `'pro'` or `'pro'` to `NULL`, `<>` evaluates to `UNKNOWN` and misses the update!
- ✅ **Right:** Always compare nullable attributes in change-detection filters using `old.tier IS DISTINCT FROM new.tier`.

- ❌ **Wrong:** Replacing `NULL` keys with magic sentinel constants for comparisons or joins (`COALESCE(a.key, -1) = COALESCE(b.key, -1)`). If `-1` ever appears as a legitimate source value, unrelated rows collide—and wrapping columns in `COALESCE` prevents query optimizers from using indexes cleanly.
- ✅ **Right:** Use `a.key IS NOT DISTINCT FROM b.key` when `NULL` should match `NULL`, keeping the comparison exact without magic numbers.

- ❌ **Wrong:** Dividing directly (`revenue / orders`) without protecting the denominator, or using `CASE WHEN orders = 0 THEN 0 ELSE revenue / orders END` everywhere when `NULL` is actually the mathematically accurate result for zero-order rows.
- ✅ **Right:** Wrap denominators in `NULLIF(orders, 0)`. If downstream reporting requires `0` instead of `NULL`, chain `COALESCE(revenue / NULLIF(orders, 0), 0.0)` explicitly.

- ❌ **Wrong:** Expecting `COALESCE(email, 'missing')` to replace whitespace or empty strings `''` with `'missing'`. `''` is not `NULL`, so `COALESCE` passes `''` straight through.
- ✅ **Right:** Combine `COALESCE(NULLIF(TRIM(email), ''), 'missing')` to normalize blank or whitespace-only text to `NULL` before applying the fallback.

## When to Use & Comparisons

| Task | Naive / Buggy Pattern | Clean Null-Safe Pattern |
|---|---|---|
| Provide default for `NULL` | `CASE WHEN x IS NOT NULL THEN x ELSE y END` | `COALESCE(x, y)` |
| Normalize `''` or whitespace to default | `COALESCE(s, 'N/A')` (keeps `''`!) | `COALESCE(NULLIF(TRIM(s), ''), 'N/A')` |
| Guard division by zero | `n / d` (crashes when `d = 0`) | `n / NULLIF(d, 0)` |
| Compare nullable values for inequality | `a <> b` (drops `NULL` changes) | `a IS DISTINCT FROM b` |
| Compare nullable values for equality | `COALESCE(a, -1) = COALESCE(b, -1)` | `a IS NOT DISTINCT FROM b` |

## Key Takeaways

- `COALESCE(a, b, ...)` short-circuits left-to-right and returns the first non-`NULL` value (all arguments must share a compatible type).
- `NULLIF(a, b)` returns `NULL` when `a = b`, making `num / NULLIF(denom, 0)` the universal guard against division-by-zero crashes.
- Chain `NULLIF(TRIM(col), '')` before `COALESCE` when dirty source strings contain empty `''` or whitespace-only values.
- `IS DISTINCT FROM` and `IS NOT DISTINCT FROM` guarantee two-valued (`TRUE`/`FALSE`) null-safe comparisons where `NULL` equals `NULL`.
- Never invent sentinel values like `-1` or `'__NULL__'` for equality checks when `IS NOT DISTINCT FROM` expresses exact null-equality cleanly.
