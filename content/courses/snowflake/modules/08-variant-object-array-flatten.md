---
id: sf-08-variant-object-array-flatten
moduleId: sf-mod-4
order: 2
title: "Semi-Structured Data: VARIANT, OBJECT, ARRAY & LATERAL FLATTEN"
estimatedMinutes: 16
tags: [VARIANT, OBJECT, ARRAY, LATERAL FLATTEN, JSON]
linkedChallengeIds: [sf-ch-1, sf-ch-2, sf-ch-7]
---

## Schema-on-Read Semi-Structured Analytics with `VARIANT` and `FLATTEN`

Modern data pipelines rarely receive flat, fixed-schema CSVs. Payment gateways, product telemetry SDKs, and webhook APIs emit deeply nested JSON documents containing optional attributes, evolving keys, and variable-length line-item arrays. Forcing every nested field into rigid relational columns before landing raw data breaks pipelines whenever an upstream service adds a new property.

Snowflake solves this natively with **`VARIANT`**, **`OBJECT`**, and **`ARRAY`** data types paired with **`LATERAL FLATTEN`**. Rather than treating JSON as an opaque text blob that requires full-string parsing on every query, Snowflake automatically decomposes uniform keys inside `VARIANT` columns into hidden **columnar sub-columns** with min/max zone maps—delivering schema-on-read agility alongside relational scan and pruning performance.

## `VARIANT` Storage Internals & Sub-Columnarization

A `VARIANT` column can store any semi-structured format (JSON, Avro, ORC, Parquet, XML) or any native Snowflake value up to **16 MB compressed per row**. When Snowflake writes a micro-partition containing a `VARIANT` column, it inspects every JSON key path across all rows in that partition:

```diagram title="VARIANT Sub-Columnarization & LATERAL FLATTEN"
[JSON Row in VARIANT (<= 16 MB compressed)]
   ├── Uniform key (customer.id = 101) ─▶ Sub-Column + Zone Map!
   ├── Mixed types ("101" vs 101)      ─▶ Raw blob (no pruning)
   └── Array (items = [{...}, {...}])  ─▶ Exploded via LATERAL FLATTEN
```

- **Uniform types -> Sub-columns:** If every row in the micro-partition stores `customer.id` as an integer, Snowflake extracts `customer.id` into a hidden native integer sub-column with its own dictionary compression and min/max pruning metadata. Selecting `payload:customer.id::INT` reads *only* those sub-column bytes!
- **Mixed types or sparse high-cardinality keys -> Raw fallback:** If half the rows store `"101"` (string) and half store `101` (integer), or if you store 5,000 arbitrary UUIDs as JSON *keys* (`{"user_uuid_1": ...}`), Snowflake cannot sub-columnarize them cleanly and scans the raw `VARIANT` payload instead.

## Path Traversal, Case Sensitivity & JSON `null` vs. SQL `NULL`

| Syntax / Function | Behavior & Critical Caveats | Example |
|---|---|---|
| `col:key.subkey` | Colon `:` enters `VARIANT`, dots `.` traverse nested keys (or `col['key']` for keys with spaces/hyphens). **Keys are strictly case-sensitive!** | `payload:customer.id` |
| `col:arr[0]` | Zero-based array indexing returns the first element as `VARIANT` | `payload:items[0].sku` |
| `expr::TYPE` | Casts extracted `VARIANT` to native SQL (`::STRING`, `::INT`, `::NUMBER(10,2)`). **Unquotes strings** (`"vip"` -> `vip`) and converts JSON `null` to SQL `NULL` | `payload:status::STRING` |
| `IS_NULL_VALUE(v)` | Returns `TRUE` for JSON `null`, `FALSE` for SQL `NULL` (missing key) | `IS_NULL_VALUE(payload:tier)` |
| `OBJECT` / `ARRAY` | Semi-structured key-value map (`{...}`) / ordered list (`[...]`); also supports **Structured `OBJECT(...)` / `ARRAY(...)`** on Iceberg & strict schemas | `payload:tags` (`ARRAY`) |

Watch out for the **JSON `null` vs. SQL `NULL` trap**:
- If a JSON document contains `{"tier": null}`, then `payload:tier` is **not** SQL `NULL`—it is a `VARIANT` holding the JSON token `null` (`payload:tier IS NULL` evaluates to `FALSE`!).
- If a JSON document omits `"tier"` completely, then `payload:tier` evaluates to **SQL `NULL`** (`payload:tier IS NULL` evaluates to `TRUE`).
- Casting with `::STRING` (or `::INT`, `AS_VARCHAR(v)`) normalizes **both** JSON `null` and missing keys to standard SQL `NULL`, making `NVL(...)` and `COALESCE(...)` safe and predictable.

## `LATERAL FLATTEN` Mechanics & Parameters

`LATERAL FLATTEN` is a table function that explodes an `ARRAY` or `OBJECT` inside each row into zero, one, or many child rows while preserving access to the parent row's columns:

```sql reference="LATERAL FLATTEN Signature"
LATERAL FLATTEN(
  INPUT => <variant_expr>
  [, PATH => '<constant_path>']
  [, OUTER => TRUE | FALSE]      -- FALSE (default) DROPS [] and NULL parents!
  [, RECURSIVE => TRUE | FALSE]  -- TRUE walks nested arrays/objects recursively
  [, MODE => 'OBJECT' | 'ARRAY' | 'BOTH']
)
```

Every `FLATTEN` call outputs **six fixed metadata columns**:
1. `SEQ`: Unique sequence ID representing the parent input record.
2. `KEY`: For `OBJECT`s, the string key name; `NULL` for `ARRAY`s.
3. `PATH`: Full dot/bracket path from the root (`[0].sku`, `customer.tier`).
4. `INDEX`: Zero-based integer position for `ARRAY` elements; `NULL` for `OBJECT`s.
5. `VALUE`: The extracted child element as a `VARIANT` (what you access via `f.value:sku::STRING`).
6. `THIS`: The entire array/object currently being flattened.

The single most dangerous parameter default is **`OUTER => FALSE`**: whenever a parent row has an empty array `[]`, a SQL `NULL`, or a JSON `null` in `INPUT`, `OUTER => FALSE` silently drops the entire parent order from the result set! Always pass **`OUTER => TRUE`** when parent rows must be retained (exact equivalent of a `LEFT JOIN`).

## Worked Examples

Look at `raw_orders` from `raw_orders_json`:

| order_id | payload summary |
|---|---|
| `ORD-1001` | `customer: {id:101, tier:"enterprise"}`, `status:"COMPLETED"`, `total_usd:420.50`, `tags:["priority","api"]`, `items:[SKU-A1 x2 @150, SKU-B2 x1 @120.50]` |
| `ORD-1002` | `customer: {id:102, tier:null}`, `status:"COMPLETED"`, `total_usd:89.00`, `tags:["web"]`, `items:[SKU-C3 x1 @89]` |
| `ORD-1003` | `customer: {id:101, tier:"enterprise"}`, `status:"CANCELLED"`, `total_usd:0.00`, `tags:[]`, `items:[]` |
| `ORD-1004` | `customer: {id:103, tier:"growth"}`, `status:"COMPLETED"`, `total_usd:240.00`, `tags:["api","vip","api"]`, `items:[SKU-A1 x1 @150, SKU-D4 x3 @30]` |
| `ORD-1005` | `customer: {id:104}` (missing `tier`), `status:"PENDING"`, `total_usd:65.00`, missing `tags`, `items:null` |

**Example 1: Basic — path extraction, explicit casting, and `NVL` coercion**

```sql runnable="snowflake" dataset="raw_orders_json"
SELECT
  order_id,
  payload:customer.id::INT AS customer_id,
  NVL(payload:customer.tier::STRING, 'unknown') AS tier,
  payload:status::STRING AS status,
  payload:total_usd::NUMBER AS total_usd
FROM raw_orders
WHERE payload:status::STRING IN ('COMPLETED', 'PENDING')
ORDER BY order_id;
```

**Expected output:**

| order_id | customer_id | tier | status | total_usd |
|---|---|---|---|---|
| ORD-1001 | 101 | enterprise | COMPLETED | 420.5 |
| ORD-1002 | 102 | unknown | COMPLETED | 89.0 |
| ORD-1004 | 103 | growth | COMPLETED | 240.0 |
| ORD-1005 | 104 | unknown | PENDING | 65.0 |

**Step-by-step trace:**
1. `WHERE payload:status::STRING IN ('COMPLETED', 'PENDING')` casts `status` to `STRING` (unquoting `"COMPLETED"` -> `COMPLETED`) and filters out `ORD-1003` (`'CANCELLED'`).
2. `payload:customer.id::INT` traverses two levels and casts to integer (`101`, `102`, `103`, `104`).
3. On `ORD-1002`, `"tier"` is JSON `null`; on `ORD-1005`, `"tier"` is absent entirely. Casting `payload:customer.tier::STRING` turns **both** into SQL `NULL`, allowing `NVL(..., 'unknown')` to normalize both rows uniformly to `'unknown'`.

**Example 2: Practical — exploding `items` arrays with `OUTER => TRUE`**

```sql runnable="snowflake" dataset="raw_orders_json"
SELECT
  o.order_id,
  o.payload:customer.id::INT AS customer_id,
  f.value:sku::STRING AS sku,
  NVL(f.value:qty::INT * f.value:unit_price::NUMBER, 0.0) AS line_total
FROM raw_orders o,
LATERAL FLATTEN(INPUT => o.payload:items, OUTER => TRUE) f
ORDER BY o.order_id, sku NULLS LAST;
```

**Expected output:**

| order_id | customer_id | sku | line_total |
|---|---|---|---|
| ORD-1001 | 101 | SKU-A1 | 300.0 |
| ORD-1001 | 101 | SKU-B2 | 120.5 |
| ORD-1002 | 102 | SKU-C3 | 89.0 |
| ORD-1003 | 101 | NULL | 0.0 |
| ORD-1004 | 103 | SKU-A1 | 150.0 |
| ORD-1004 | 103 | SKU-D4 | 90.0 |
| ORD-1005 | 104 | NULL | 0.0 |

**Step-by-step trace:**
1. `ORD-1001` and `ORD-1004` contain 2 objects in `items`, so `LATERAL FLATTEN` emits 2 rows for each (`2 * 150.0 = 300.0`, `1 * 120.5 = 120.5`; `1 * 150.0 = 150.0`, `3 * 30.0 = 90.0`).
2. `ORD-1002` has 1 item (`SKU-C3`), emitting 1 row (`89.0`).
3. `ORD-1003` has an empty array (`"items": []`) and `ORD-1005` has `"items": null`. Because `OUTER => TRUE` is specified, both parent orders emit 1 row with `f.value = NULL`; `f.value:sku::STRING` evaluates to `NULL`, and `NVL(NULL, 0.0)` outputs `0.0`. Had `OUTER => TRUE` been omitted, `ORD-1003` and `ORD-1005` would have disappeared silently!

**Example 3: Edge case — rolling up deduplicated JSON string arrays with `LISTAGG`**

```sql runnable="snowflake" dataset="raw_orders_json"
SELECT
  o.order_id,
  COUNT(DISTINCT f.value::STRING) AS distinct_tag_count,
  NVL(LISTAGG(DISTINCT f.value::STRING, ',' ORDER BY f.value::STRING), '') AS tags_csv
FROM raw_orders o,
LATERAL FLATTEN(INPUT => o.payload:tags, OUTER => TRUE) f
GROUP BY o.order_id
ORDER BY o.order_id;
```

**Expected output:**

| order_id | distinct_tag_count | tags_csv |
|---|---|---|
| ORD-1001 | 2 | api,priority |
| ORD-1002 | 1 | web |
| ORD-1003 | 0 | |
| ORD-1004 | 2 | api,vip |
| ORD-1005 | 0 | |

**Step-by-step trace:**
1. `LATERAL FLATTEN(..., OUTER => TRUE)` keeps `ORD-1003` (`tags: []`) and `ORD-1005` (missing `tags`) with `f.value = NULL`.
2. On `ORD-1004`, `"tags": ["api", "vip", "api"]` explodes into 3 rows; `COUNT(DISTINCT f.value::STRING)` collapses `"api"` to `2` distinct tags, and `LISTAGG(DISTINCT ..., ',' ORDER BY ...)` produces the sorted string `'api,vip'`.
3. For `ORD-1003` and `ORD-1005`, `COUNT(DISTINCT NULL)` returns `0`, while `LISTAGG` over `NULL` returns `NULL`, which `NVL(..., '')` converts cleanly to `''`.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Writing `, LATERAL FLATTEN(INPUT => o.payload:items) f` without `OUTER => TRUE` on an order-level join—silently deletes every order that has `[]` or `null` items!
- ✅ **Right:** Always specify `OUTER => TRUE` by default unless you intentionally want inner-join behavior dropping empty/null arrays.
- ❌ **Wrong:** Comparing untyped `VARIANT` directly (`WHERE payload:customer.id = '101'` or `WHERE payload:Customer.Id::INT = 101` with wrong key casing)—type mismatches and wrong JSON casing silently return 0 rows or bypass sub-column zone-map pruning.
- ✅ **Right:** Match exact JSON key casing and always cast explicitly (`WHERE payload:customer.id::INT = 101`).
- ❌ **Wrong:** Checking `WHERE payload:tier IS NULL` expecting to catch `{"tier": null}`—JSON `null` is a `VARIANT` value, so `IS NULL` evaluates to `FALSE`!
- ✅ **Right:** Cast to a native SQL type first (`WHERE payload:tier::STRING IS NULL`) or use `NVL(payload:tier::STRING, 'unknown')`.

## When to Use & Comparisons

| Medallion Layer | Keep Inside `VARIANT` | Promote to Typed Relational Columns |
|---|---|---|
| **Bronze (Raw Landing)** | **Yes** — store full webhook/API/Kafka JSON (`<= 16 MB/row`) untouched for replayability | Audit metadata (`loaded_at`, `file_name`, `record_hash`) |
| **Silver (Cleaned / Conformed)** | Rarely-queried long-tail attributes (`extra_metadata`) | Join keys, filter predicates, metrics (`customer_id`, `status`, `total_usd`) |
| **Gold (BI / Semantic Marts)** | **No** — avoid exposing nested JSON to BI tools | Fully flattened, typed tables (with exploded line-item facts) |

**Rules of Thumb:**
- Keep individual `VARIANT` rows well under the **16 MB compressed** ceiling; if an ingestion feed sends a 50 MB JSON array wrapping thousands of events, enable `STRIP_OUTER_ARRAY = TRUE` in the `FILE_FORMAT`.
- For ultra-strict schemas on Iceberg or typed pipelines, consider Snowflake's **Structured `OBJECT` and `ARRAY`** types (`OBJECT(id INT, tier VARCHAR)`), which enforce types at write time while preserving nested shape.

## Key Takeaways

- `VARIANT` stores JSON, Parquet, Avro, ORC, and XML up to **16 MB compressed per row** and automatically sub-columnarizes uniform keys for columnar scan speed and zone-map pruning.
- Mixed data types (`101` vs `"101"`) under the same JSON key disable sub-columnarization—cast and standardize types when moving from Bronze to Silver.
- JSON path traversal (`col:key.subkey`) is **case-sensitive**; casting via `::STRING` or `::INT` unquotes values and normalizes both JSON `null` and missing keys to SQL `NULL`.
- `LATERAL FLATTEN` defaults to `OUTER => FALSE`, which drops parent rows with `[]` or `NULL`; always pass `OUTER => TRUE` when parent records must survive.
