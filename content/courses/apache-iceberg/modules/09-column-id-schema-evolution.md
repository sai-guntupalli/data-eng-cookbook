---
id: ice-09-column-id-schema-evolution
moduleId: mod-4
order: 2
title: "Column-ID-Based Schema Evolution (Rename, Reorder, Add, Drop Safely)"
estimatedMinutes: 15
tags: [Schema Evolution, Field ID, Rename, Drop, Type Widening]
linkedChallengeIds: [ice-ch-6]
---

## Immutable Field IDs for Safe Schema Evolution

In traditional Hive/Parquet tables, evolving a table schema is notorious for silent data corruption. If you rename `user_id` to `account_id`, older Parquet files still store `user_id` in their footers, so Hive readers return `NULL` for every historical row. If you reorder columns in an ORC/CSV table mapped by ordinal position, columns swap values silently. Worse still, if you drop a deprecated column `legacy_tag` and six months later add a brand-new column that happens to reuse the name `legacy_tag`, old Parquet files suddenly **resurrect deleted historical data**!

Apache Iceberg makes `ADD`, `DROP`, `RENAME`, `REORDER`, and safe type widening **100% metadata-only, instantaneous, and bug-free** by identifying every column (and every nested struct field, list element, and map key/value) with an **immutable integer `field_id`**, never by column name or positional index.

## Monotonic `field_id` Allocation & Parquet Header Embedding

Inside `metadata.json`, Iceberg stores a monotonic counter `last-column-id` alongside the `schemas[]` array. Every column receives a unique integer `id` when created, and every Parquet/ORC data file written by Iceberg embeds those exact `field_id`s inside its file-level schema footer (`PARQUET:field_id`). Even nested structures receive distinct IDs:
- A `STRUCT<city STRING, zip STRING>` gets one `field_id` for the struct column itself plus separate `field_id`s for `city` and `zip`—so renaming or adding fields *inside* nested structs is equally safe!
- A `LIST<T>` allocates an `element-id`, and a `MAP<K, V>` allocates `key-id` and `value-id`.

## How Each Schema Operation Executes in Metadata

1. **Rename (`RENAME COLUMN user_id TO account_id`):** Updates only the human-readable `name` for `field_id = 2` in a new `schema-id` inside `metadata.json`. When reading `f-v1.parquet`, Iceberg looks up `field_id = 2` (stored as `user_id` inside `f-v1.parquet`) and projects it as `account_id` seamlessly.
2. **Drop + Re-add Same Name:** `DROP COLUMN legacy_tag` omits `field_id = 3` from the new schema, retiring `3` permanently (`last-column-id` never goes backward). Months later, `ADD COLUMN legacy_tag STRING` allocates `field_id = 6`. Because `f-v1.parquet` only contains IDs `{1, 2, 3, 4}` and has no `field_id = 6`, Iceberg cleanly returns `NULL` (or the v3 `initial-default`) for historical rows—zero zombie data from retired `field_id = 3`!
3. **Reorder (`ALTER COLUMN trace_id FIRST` / `ADD COLUMN ... AFTER account_id`):** Changes only the display order in the active schema definition; Parquet readers resolve columns by `field_id`, never ordinal offset.
4. **Type Widening & Nullability:** Safe, lossless promotions (`INT -> BIGINT`, `FLOAT -> DOUBLE`, `DECIMAL(9, 2) -> DECIMAL(18, 2)` with the same scale) and `DROP NOT NULL` (`required -> optional`) are metadata-only. Narrowing types (`BIGINT -> INT`, `DOUBLE -> FLOAT`) or adding `NOT NULL` (`optional -> required`) on populated tables is rejected to prevent silent overflow or null-constraint corruption.

```diagram title="Field-ID Resolution Across v1 and v2 Parquet Files"
Schema Registry (last-column-id = 6):
  id=1: event_id   (ACTIVE)
  id=2: account_id (ACTIVE — renamed from user_id)
  id=3: legacy_tag (DROPPED — retired forever!)
  id=6: legacy_tag (ACTIVE — brand-new column!)

Reading f-v1.parquet [has id=1, id=2(user_id), id=3(legacy_tag)]:
  ├── id=1 ──▶ reads event_id
  ├── id=2 ──▶ reads user_id as account_id (Rename works!)
  └── id=6 ──▶ not in f-v1 ──▶ returns NULL (No zombie from id=3!)
```

## Onboarding Legacy Parquet Files (`schema.name-mapping.default`) & Iceberg v3 Defaults

What if you import pre-existing Parquet files from an older Hive/Spark pipeline via `CALL system.add_files(...)` or `system.migrate(...)` that were written *without* Iceberg `PARQUET:field_id` metadata? Iceberg solves this with the table property **`schema.name-mapping.default`**, a JSON fallback list mapping physical Parquet column names to Iceberg `field_id`s whenever a file lacks embedded IDs. Meanwhile, Iceberg **v3** goes one step further by introducing **`initial-default`** (returned for historical files written before a new column existed, instead of `NULL`) and **`write-default`** (substituted on new writes when omitted).

## Worked Examples

Using `iceberg_schema_evolution` (`table_schema_fields` and `parquet_file_columns`), let's trace how Iceberg maps active schema fields across historical and newer Parquet files.

Sample input table `table_schema_fields`:

| field_id | current_col_name | field_status | data_type | display_order |
|---|---|---|---|---|
| 1 | `event_id` | `ACTIVE` | `STRING` | 1 |
| 2 | `account_id` | `ACTIVE` | `BIGINT` | 2 |
| 3 | `legacy_tag` | `DROPPED` | `STRING` | NULL |
| 4 | `amount_cents` | `ACTIVE` | `BIGINT` | 3 |
| 5 | `trace_id` | `ACTIVE` | `STRING` | 4 |
| 6 | `legacy_tag` | `ACTIVE` | `STRING` | 5 |

**Example 1: Basic — inspecting active vs. dropped field IDs in the schema registry**

*(Uses preloaded table `table_schema_fields` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="iceberg_schema_evolution"
SELECT
  field_id,
  current_col_name,
  field_status,
  data_type,
  display_order
FROM table_schema_fields
ORDER BY field_id;
```

*Expected output:* Six rows ordered by `field_id` `1..6`, showing `field_id = 3` (`legacy_tag`, `DROPPED`, `display_order = NULL`) alongside `field_id = 6` (`legacy_tag`, `ACTIVE`, `display_order = 5`).

*Step-by-step trace:*
1. `FROM table_schema_fields` inspects the table's complete `field_id` history.
2. `field_id = 2` (`account_id`, `BIGINT`) reflects the evolved name and widened type, while `field_id = 3` stays permanently marked `DROPPED` so Iceberg never reassigns ID `3` to a later column.
3. Newly added `legacy_tag` receives monotonic ID `6`.

*Why this output happened:* Notice `field_id = 3` (`legacy_tag`) is `DROPPED`, while `field_id = 6` (`legacy_tag`) is a distinct `ACTIVE` column. Because Iceberg never reuses IDs, the two columns cannot collide.

**Example 2: Practical pipeline case — resolving `f-v1.parquet` and `f-v2.parquet` strictly by `field_id`**

*(Uses preloaded table(s) `table_schema_fields`, `parquet_file_columns` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="iceberg_schema_evolution"
WITH files AS (
  SELECT DISTINCT file_id FROM parquet_file_columns
),
active_fields AS (
  SELECT field_id, current_col_name, data_type, display_order
  FROM table_schema_fields
  WHERE field_status = 'ACTIVE'
)
SELECT
  f.file_id,
  a.field_id,
  a.current_col_name,
  p.stored_col_name,
  p.stored_type,
  CASE
    WHEN p.field_id IS NULL THEN 'DEFAULT_NULL'
    WHEN p.stored_col_name <> a.current_col_name THEN 'MAPPED_RENAMED'
    ELSE 'DIRECT_MATCH'
  END AS resolution_mode
FROM files f
CROSS JOIN active_fields a
LEFT JOIN parquet_file_columns p
  ON p.file_id = f.file_id
 AND p.field_id = a.field_id
ORDER BY f.file_id, a.display_order;
```

*Expected output:* Ten rows (`2` files x `5` active columns), showing `f-v1.parquet` mapping `user_id -> account_id` (`MAPPED_RENAMED`) and returning `DEFAULT_NULL` for `trace_id` (`5`) and `legacy_tag` (`6`), while `f-v2.parquet` shows `DIRECT_MATCH` for all `5` active columns.

*Step-by-step trace:*
1. `active_fields` filters out `field_id = 3` (`DROPPED`), leaving the `5` active schema columns `{1, 2, 4, 5, 6}`.
2. `CROSS JOIN` pairs both `f-v1.parquet` and `f-v2.parquet` with every active column; `LEFT JOIN parquet_file_columns` joins strictly on **`p.field_id = a.field_id`** (never `stored_col_name = current_col_name`!).
3. For `f-v1.parquet`: `field_id = 2` matches stored `user_id` (`INT`) -> `MAPPED_RENAMED`; `field_id = 4` matches `amount_cents` (`INT` promoted safely to `BIGINT`); `field_id = 3` inside `f-v1.parquet` is completely ignored because `3` is not in `active_fields`; and `field_id = 5` & `6` do not exist in `f-v1.parquet` -> `DEFAULT_NULL`.
4. For `f-v2.parquet`: all `5` active IDs match directly (`DIRECT_MATCH`).

*Why this output happened:* In `f-v1.parquet`, `account_id` (`field_id = 2`) maps cleanly to `stored_col_name = 'user_id'` (`MAPPED_RENAMED`), `amount_cents` (`field_id = 4`) widens `INT -> BIGINT`, and both `trace_id` (`5`) and the new `legacy_tag` (`6`) safely return `DEFAULT_NULL`—zero zombie values from dropped `field_id = 3`!

**Example 3: Edge case — performing safe metadata-only evolution in Iceberg SQL**

```sql reference="Iceberg SQL"
ALTER TABLE prod.events RENAME COLUMN user_id TO account_id;
ALTER TABLE prod.events ALTER COLUMN amount_cents TYPE BIGINT;
ALTER TABLE prod.events ADD COLUMN trace_id STRING AFTER account_id;
ALTER TABLE prod.events DROP COLUMN legacy_tag;
ALTER TABLE prod.events ALTER COLUMN trace_id FIRST;
```

*Why this matters:* Every one of these five `ALTER TABLE` statements finishes in milliseconds as a pure `metadata.json` update—even on a 500 TB table—and because manifest column `lower_bounds`/`upper_bounds` are also keyed by `field_id`, Level 2 pruning continues working immediately after renames!

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Importing legacy Parquet files created outside Iceberg (via `CALL system.add_files(...)`) when those Parquet files have no `PARQUET:field_id` metadata, causing every column to read back as `NULL` (or failing validation).
- ✅ **Right:** Before calling `add_files`, configure `schema.name-mapping.default` on the Iceberg table so Iceberg maps physical Parquet column names to the table's integer `field_id`s whenever embedded IDs are absent.
- ❌ **Wrong:** Trying to change a column from `BIGINT -> INT`, `DOUBLE -> FLOAT`, or `STRING -> BIGINT` in place with `ALTER TABLE ... ALTER COLUMN ... TYPE ...` and expecting Iceberg to cast historical files on read.
- ✅ **Right:** Iceberg permits only lossless type widening (`INT -> BIGINT`, `FLOAT -> DOUBLE`, widening `DECIMAL` precision at constant scale); arbitrary type conversions require adding a new column (`ADD COLUMN amount_v2 ...`), backfilling, or `CREATE OR REPLACE TABLE`.
- ❌ **Wrong:** Renaming a column (`RENAME COLUMN user_id TO account_id`) right after an upstream Spark job already failed or before checking downstream consumers that hardcode `SELECT user_id`.
- ✅ **Right:** Verify downstream views/dbt models or evolve additively (`ADD COLUMN account_id`, backfill/coalesce, then drop `user_id` later) if external SQL consumers cannot switch atomically.

## When to Use & Comparisons

| Evolution Operation | Hive / Raw Parquet | Apache Iceberg |
|---|---|---|
| **Rename column** | Breaks historical reads (`NULL`) or requires table rewrite | Safe metadata-only (`field_id` unchanged) |
| **Drop + re-add same name** | **Resurrects old deleted data!** | Safe (`new field_id`, old files return `NULL`) |
| **Reorder / `ADD ... AFTER`** | Corrupts ordinal-based readers | Safe metadata-only (`display_order` decoupled) |
| **Widen type (`INT -> BIGINT`)** | Often fails Parquet schema merge in Spark/Presto | Safe metadata-only promotion |
| **Narrow type (`BIGINT -> INT`)** | Silent truncation or runtime crash | Disallowed online (requires explicit rewrite) |

**Rule of thumb:** Treat Iceberg `ADD`, `DROP`, `RENAME`, `REORDER`, and widening (`INT -> BIGINT`, `FLOAT -> DOUBLE`) as zero-cost operations, while reserving `CREATE OR REPLACE TABLE` solely for destructive narrowing or incompatible type changes.

## Key Takeaways

- Iceberg resolves every column—including nested `STRUCT`, `LIST`, and `MAP` fields—by immutable integer **`field_id`**, never by column name or positional offset.
- Dropped `field_id`s are retired permanently (`last-column-id` only increases), so re-adding a dropped column name never resurrects historical data.
- `ADD`, `DROP`, `RENAME`, `REORDER`, `DROP NOT NULL`, and lossless type widening (`INT -> BIGINT`, `FLOAT -> DOUBLE`) execute instantaneously in `metadata.json`.
- Manifest column statistics (`lower_bounds`, `upper_bounds`, `null_value_counts`) are keyed by `field_id`, preserving query pruning across renames.
- Configure `schema.name-mapping.default` when onboarding external Parquet files that lack embedded `PARQUET:field_id` annotations.
