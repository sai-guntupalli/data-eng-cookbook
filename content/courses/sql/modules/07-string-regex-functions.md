---
id: sql-07-string-regex-functions
moduleId: mod-3
order: 1
title: String & Regex Functions (CONCAT, SUBSTRING, TRIM, REPLACE, SPLIT_PART, LOWER/UPPER, LENGTH, LEFT/RIGHT, REGEXP)
estimatedMinutes: 18
tags: [Strings, Regex, TRIM, SPLIT_PART, REGEXP_EXTRACT, Reference]
linkedChallengeIds: [sql-ch-32]
---

## Normalizing Dirty Strings and Extracting Patterns in the Warehouse

Raw ingestion tables rarely arrive clean: customer names carry leading or trailing whitespace, email addresses mix uppercase and lowercase (`'ALICE@ACME.COM'` vs `'bob@Beta.io '`), composite event keys pack multiple attributes into one string (`'org_42_us-east'`), and semi-structured log lines embed user IDs inside free text (`'dave_miller-99'`). If you join or `GROUP BY` uncleaned strings directly, `'Alice@Acme.com'` and `'alice@acme.com '` become two separate customers, inflating counts and breaking attribution.

SQL's built-in string and regular-expression (regex) functions let you standardize casing, strip invisible whitespace, slice fixed-width codes, split delimited paths, and extract structured patterns directly inside the warehouse—without exporting gigabytes to Python scripts. This reference chapter covers the **12+ everyday string and regex functions** used across staging and silver-layer data pipelines, including exact `NULL` and edge-input behavior.

## Concatenation & Case/Whitespace Normalization (`CONCAT`, `||`, `LOWER`, `UPPER`, `TRIM`)

Every string cleaning pipeline starts by normalizing whitespace and casing before joining or deduplicating:

| Function | Signature | `NULL` & Edge Behavior | Pipeline Use Case |
|---|---|---|---|
| `CONCAT` | `CONCAT(a, b, ...)` | **Skips `NULL`s** (`NULL` treated as `''`); auto-casts numbers/dates to text; `CONCAT(NULL, NULL)` returns `''` | Building composite keys or human-readable labels safely from nullable columns |
| `CONCAT_WS` | `CONCAT_WS(sep, a, b, ...)` | Skips `NULL` values *and* omits extra separators (`CONCAT_WS('-', 'a', NULL, 'b')` → `'a-b'`); `NULL` separator returns `NULL` | Cleanly joining address lines or hierarchical slugs without dangling dashes |
| `\|\|` operator | `a \|\| b` | **Strict `NULL` propagation:** `'id-' \|\| NULL` returns **`NULL`**! | Use when a missing component should invalidate the entire composite output |
| `LOWER` / `UPPER` | `LOWER(s)` / `UPPER(s)` | Returns `NULL` on `NULL`; `''` → `''`; respects Unicode case folding | Case-insensitive deduplication, email/SKU normalization, join-key standardization |
| `TRIM` / `LTRIM` / `RTRIM` | `TRIM(s)` or `TRIM(s, chars)` | Returns `NULL` on `NULL`; `TRIM('   ')` → `''`; **only strips outer edges**, never spaces inside the middle! | Removing accidental padding from CSVs/forms or stripping leading zeros (`LTRIM('0042', '0')` → `'42'`) |

```diagram title="Standard Staging String Cleaning Pipeline"
Raw Text ("  ALICE@ACME.COM ")
   │
   ▼  TRIM(...)               ──▶ "ALICE@ACME.COM"
   ▼  NULLIF(..., '')         ──▶ NULL if blank
   ▼  LOWER(...)              ──▶ "alice@acme.com" (join/group key)
   ▼  SPLIT_PART(..., '@', 2) ──▶ "acme.com"       (domain token)
```

Note a classic `TRIM` subtlety: `TRIM(s, 'xy')` removes *any* combination of `'x'` and `'y'` from either end (not just the exact substring `'xy'`), and `TRIM('Bob  Jones')` leaves the double space in the middle untouched.

## Slicing, Measuring & Delimiter Splitting (`LENGTH`, `LEFT`, `RIGHT`, `SUBSTRING`, `REPLACE`, `SPLIT_PART`)

Notice that SQL string positions are **1-indexed** (position `1` is the very first character), unlike Python or JavaScript (`0`-indexed):

| Function | Signature | `NULL` & Edge Behavior | Pipeline Use Case |
|---|---|---|---|
| `LENGTH` | `LENGTH(s)` | Returns `NULL` on `NULL`; `LENGTH('')` = `0`; counts **Unicode characters** (`LENGTH('café')` = `4`), whereas `OCTET_LENGTH` counts UTF-8 bytes | Validating fixed-length IDs/postal codes, detecting truncated fields |
| `LEFT` / `RIGHT` | `LEFT(s, n)` / `RIGHT(s, n)` | Returns `NULL` on `NULL`; if `n <= 0` returns `''`; if `n > LENGTH(s)` returns whole string without error | Extracting SKU prefixes (`LEFT('SKU-A10', 3)` → `'SKU'`) or year/month suffixes |
| `SUBSTRING` | `SUBSTRING(s, start, len)` | `1`-indexed! If `start > LENGTH(s)` returns `''`; omitting `len` slices to the end; `NULL` input → `NULL` | Pulling fixed-width date parts (`SUBSTRING('2025-01-15', 1, 7)` → `'2025-01'`) |
| `REPLACE` | `REPLACE(s, old, new)` | Literal (non-regex) swap of **all** occurrences; if `old = ''` returns `s`; `NULL` in any arg → `NULL` | Replacing delimiters (`'/'` → `'-'`), normalizing underscores, stripping known noise |
| `SPLIT_PART` | `SPLIT_PART(s, delim, idx)` | `1`-indexed; if `idx` exceeds token count returns **`''`** (not `NULL`!); if `s` is `NULL` returns `NULL`; negative `idx` counts from right in DuckDB/Postgres | Extracting email domain, URL path segments, or `org_42_us-east` tokens |

Pay special attention to `SPLIT_PART` when a delimiter is missing or `idx` is out of range: `SPLIT_PART('abc', '@', 2)` returns `''` (empty string), **not** `NULL`. Wrap in `NULLIF(SPLIT_PART(...), '')` if you want missing tokens treated as `NULL`.

## Pattern Matching & Extraction with Regex (`REGEXP_REPLACE`, `REGEXP_EXTRACT`, `REGEXP_MATCHES`)

When delimiters are irregular—variable numbers of spaces, mixed punctuation, or embedded digits inside free text—reach for regular expressions:

| Function | Signature | `NULL` & Edge Behavior | Pipeline Use Case |
|---|---|---|---|
| `REGEXP_REPLACE` | `REGEXP_REPLACE(s, pat, repl [, opts])` | Without `'g'` flag, replaces **only the first match**! Add `'g'` for global replace; `'i'` for case-insensitive; `NULL` → `NULL` | Collapsing internal whitespace (`'\s+'` → `' '`), stripping PII digits/punctuation |
| `REGEXP_EXTRACT` | `REGEXP_EXTRACT(s, pat [, grp])` | Extracts full match (`grp = 0`) or capture group `grp` (`1..N`); **returns `''` (empty string) on no match** in DuckDB (BigQuery also returns `''`; Postgres `SUBSTRING(s FROM pat)` returns `NULL`)! | Pulling numeric IDs (`'(\d+)'`), UTM query parameters, or version tags from URLs |
| `REGEXP_MATCHES` | `REGEXP_MATCHES(s, pat [, opts])` | Returns `BOOLEAN` (`TRUE`/`FALSE`, or `NULL` if `s` is `NULL`); matches anywhere unless anchored with `^...$` | Validating email/phone formats or routing anomalous log rows in `WHERE` / `CASE` |

**Performance rule:** Regex engines compile finite automata per pattern and run `5x–20x` slower than fixed-offset functions. Never use `REGEXP_REPLACE` when plain `REPLACE` works, and never use `REGEXP_EXTRACT` when `LEFT`, `RIGHT`, or `SPLIT_PART` solves the problem cleanly.

## Worked Examples

Using `raw_users` from `raw_logs_json` (`4` rows):

| raw_id | full_name | email | signup_str |
|---|---|---|---|
| 1 | `'  alice smith '` | `'ALICE@ACME.COM'` | `'2025-01-05'` |
| 2 | `'Bob  Jones'` | `'bob@Beta.io '` | `'2025-01-12'` |
| 3 | `'CAROL LEE'` | `NULL` | `'2025-02-01'` |
| 4 | `'dave_miller-99'` | `'dave@acme.com'` | `'2025-02-14'` |

**Example 1: Basic — normalizing names and extracting email domains**

```sql runnable="sql" dataset="raw_logs_json"
SELECT
  raw_id,
  TRIM(LOWER(full_name)) AS clean_name,
  LOWER(TRIM(email)) AS clean_email,
  SPLIT_PART(LOWER(TRIM(email)), '@', 2) AS email_domain,
  LENGTH(TRIM(full_name)) AS name_len
FROM raw_users
ORDER BY raw_id;
```

Expected output:

| raw_id | clean_name | clean_email | email_domain | name_len |
|---|---|---|---|---|
| 1 | alice smith | alice@acme.com | acme.com | 11 |
| 2 | bob  jones | bob@beta.io | beta.io | 10 |
| 3 | carol lee | NULL | NULL | 9 |
| 4 | dave_miller-99 | dave@acme.com | acme.com | 14 |

**Step-by-step trace:**
1. Row `1` (`'  alice smith '`, `'ALICE@ACME.COM'`): `TRIM` strips outer spaces → `'alice smith'` (`11` chars). `LOWER(TRIM(email))` yields `'alice@acme.com'`, and `SPLIT_PART(..., '@', 2)` splits on `'@'` into `['alice', 'acme.com']` and picks part `2` → `'acme.com'`.
2. Row `2` (`'Bob  Jones'`, `'bob@Beta.io '`): `TRIM(email)` removes the trailing space after `.io`, `LOWER` turns `'Beta'` into `'beta'`, and `clean_name` becomes `'bob  jones'`—notice the **double space** inside `'bob  jones'` remains (`10` chars) because `TRIM` only touches outer edges!
3. Row `3` (`email = NULL`): `TRIM(NULL)`, `LOWER(NULL)`, and `SPLIT_PART(NULL, '@', 2)` all propagate `NULL` cleanly without crashing.

**Example 2: Practical pipeline case — prefix/suffix slicing, `REPLACE`, and `CONCAT`**

Construct standardized user codes, year-month buckets, and underscore slugs from `raw_users`:

```sql runnable="sql" dataset="raw_logs_json"
SELECT
  raw_id,
  CONCAT('USR-', raw_id, '-', UPPER(LEFT(TRIM(full_name), 3))) AS user_code,
  SUBSTRING(signup_str, 1, 7) AS signup_month,
  REPLACE(TRIM(full_name), ' ', '_') AS slug_name,
  RIGHT(signup_str, 2) AS signup_day
FROM raw_users
ORDER BY raw_id;
```

Expected output:

| raw_id | user_code | signup_month | slug_name | signup_day |
|---|---|---|---|---|
| 1 | USR-1-ALI | 2025-01 | alice_smith | 05 |
| 2 | USR-2-BOB | 2025-01 | Bob__Jones | 12 |
| 3 | USR-3-CAR | 2025-02 | CAROL_LEE | 01 |
| 4 | USR-4-DAV | 2025-02 | dave_miller-99 | 14 |

**Step-by-step trace:**
1. `LEFT(TRIM(full_name), 3)` pulls `'ali'`, `'Bob'`, `'CAR'`, `'dav'`; `UPPER` normalizes them to 3 uppercase letters; `CONCAT('USR-', raw_id, '-', ...)` casts the integer `raw_id` automatically and joins into `'USR-1-ALI'`, `'USR-2-BOB'`, etc.
2. `SUBSTRING(signup_str, 1, 7)` starts at position `1` and takes `7` characters (`'2025-01'`), while `RIGHT(signup_str, 2)` grabs the last `2` characters (`'05'`, `'12'`, `'01'`, `'14'`).
3. Look closely at row `2`'s `slug_name`: `REPLACE('Bob  Jones', ' ', '_')` replaces *each* space literally, producing `'Bob__Jones'` (double underscore)—showing why collapsing whitespace with regex first matters when spaces vary!

**Example 3: Edge case — regex cleanup and capture group extraction**

Collapse multiple spaces, strip non-letter characters, and extract embedded numeric IDs:

```sql runnable="sql" dataset="raw_logs_json"
SELECT
  raw_id,
  full_name,
  REGEXP_REPLACE(TRIM(full_name), '\s+', ' ', 'g') AS collapsed_spaces,
  REGEXP_REPLACE(full_name, '[^a-zA-Z ]', '', 'g') AS letters_only,
  REGEXP_EXTRACT(full_name, '(\d+)', 1) AS extracted_digits
FROM raw_users
ORDER BY raw_id;
```

Expected output:

| raw_id | full_name | collapsed_spaces | letters_only | extracted_digits |
|---|---|---|---|---|
| 1 | `'  alice smith '` | alice smith |   alice smith  | `''` |
| 2 | `'Bob  Jones'` | Bob Jones | Bob  Jones | `''` |
| 3 | `'CAROL LEE'` | CAROL LEE | CAROL LEE | `''` |
| 4 | `'dave_miller-99'` | dave_miller-99 | davemiller | `'99'` |

**Step-by-step trace:**
1. On row `2` (`'Bob  Jones'`), `'\s+'` matches the 2-space run and replaces it with `' '`, yielding `'Bob Jones'`.
2. On row `4` (`'dave_miller-99'`), `'[^a-zA-Z ]'` with the `'g'` (global) flag strips `'_'`, `'-'`, `'9'`, `'9'`, returning `'davemiller'`.
3. Look at `extracted_digits`: row `4` matches capture group `1` (`(\d+)`) and returns `'99'`, whereas rows `1`–`3` contain no digits and return `''` (**empty string**, not `NULL`!). In downstream numeric casting, combine `TRY_CAST(NULLIF(REGEXP_EXTRACT(...), '') AS INT)` so non-matches become `NULL` cleanly.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Joining two tables on raw text (`ON a.email = b.email`) or calling `SPLIT_PART(email, '@', 2)` without trimming/lowercasing first. Trailing spaces and mixed case silently break joins and double-count domains (`'acme.com'` vs `'ACME.COM'`).
- ✅ **Right:** Standardize text keys once in your staging layer (`NULLIF(LOWER(TRIM(email)), '')`) so every downstream model joins and aggregates on clean canonical keys.

- ❌ **Wrong:** Using `a || '-' || b` to build composite keys when `b` can be `NULL`—if `b` is `NULL`, the entire expression turns into `NULL`!
- ✅ **Right:** Use `CONCAT_WS('-', a, b)` (which skips `NULL` arguments cleanly without leaving trailing dashes) or `CONCAT(a, '-', COALESCE(b, 'na'))` when `NULL` should not wipe out the key.

- ❌ **Wrong:** Calling `REGEXP_REPLACE(text, '\s+', ' ')` without the `'g'` flag in DuckDB/PostgreSQL. Without `'g'`, only the **first** match in each row gets replaced, leaving subsequent multi-space runs untouched!
- ✅ **Right:** Always pass `'g'` as the 4th argument (`REGEXP_REPLACE(text, '\s+', ' ', 'g')`) whenever you want all occurrences replaced, and use plain `REPLACE` for literal swaps.

- ❌ **Wrong:** Assuming `REGEXP_EXTRACT` or `SPLIT_PART` returns `NULL` when a pattern or delimiter is missing. Both return `''` (empty string) in DuckDB, causing `COUNT(extracted_col)` to count unmatched rows!
- ✅ **Right:** Wrap regex/split extractions in `NULLIF(..., '')` before counting or casting (`TRY_CAST(NULLIF(REGEXP_EXTRACT(s, '(\d+)', 1), '') AS INT)`).

## When to Use & Comparisons

| Need | Best Function | Avoid Using |
|---|---|---|
| Join non-`NULL` or nullable strings | `CONCAT(a, b)` or `CONCAT_WS(sep, a, b)` | `a \|\| b` (unless `NULL` propagation is desired) |
| Fixed prefix/suffix or fixed position | `LEFT`, `RIGHT`, `SUBSTRING` (1-indexed) | `REGEXP_EXTRACT` (much slower for fixed offsets) |
| Split on known single delimiter | `SPLIT_PART(s, ',', idx)` | Nested `SUBSTRING` + `STRPOS` |
| Literal substring replacement | `REPLACE(s, old, new)` | `REGEXP_REPLACE` (plain `REPLACE` avoids regex overhead) |
| Variable pattern / capture group | `REGEXP_EXTRACT`, `REGEXP_REPLACE(..., 'g')` | Fragile chains of 10 nested `REPLACE` calls |
| Treat no-match as `NULL` | `NULLIF(SPLIT_PART(...), '')` | Leaving `''` to pollute `COUNT(col)` or `COALESCE` |

## Key Takeaways

- Always normalize text keys with `NULLIF(LOWER(TRIM(col)), '')` in staging models before joining or grouping.
- SQL `SUBSTRING` and `SPLIT_PART` are **1-indexed** (`1` is the first character/part).
- `CONCAT` / `CONCAT_WS` skip `NULL`s cleanly, whereas `||` propagates `NULL` if any operand is `NULL`.
- `TRIM` only removes characters from the outer ends; use `REGEXP_REPLACE(s, '\s+', ' ', 'g')` to collapse internal whitespace.
- Both `SPLIT_PART` (out-of-range index) and `REGEXP_EXTRACT` (no match) return `''` rather than `NULL`—wrap in `NULLIF(..., '')` when `NULL` semantics are needed.
- Reserve `REGEXP_*` for genuine patterns; use `LEFT`, `RIGHT`, `SPLIT_PART`, and `REPLACE` for fixed delimiters and substrings.
