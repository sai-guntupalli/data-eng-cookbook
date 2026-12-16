---
id: sql-05-conditional-case-when
moduleId: mod-2
order: 2
title: Conditional Expressions (CASE WHEN, Pivoting with CASE)
estimatedMinutes: 15
tags: [CASE WHEN, Conditional Aggregation, Pivoting, Bucketing]
linkedChallengeIds: [sql-ch-29, sql-ch-33]
---

## Branching Logic and Single-Scan Conditional Aggregation with CASE WHEN

`CASE WHEN` is SQL's built-in `if / else if / else` decision expression. Rather than pulling raw data out into Python or Spark just to classify rows, `CASE WHEN` lets you bucket numeric metrics into business tiers (`'small'`, `'medium'`, `'large'`), normalize inconsistent upstream status strings into canonical enums, and apply custom tie-breaking logic directly inside `SELECT`, `WHERE`, or `ORDER BY`.

Even more powerfully, placing `CASE WHEN` *inside* aggregate functions like `SUM()` or `COUNT()` creates **conditional aggregation**—the standard SQL technique for pivoting long event or order tables into wide reporting columns (`completed_rev`, `cancelled_rev`, `pending_rev`) in a **single table scan**. Nearly every production analytics model relies on `CASE WHEN` for classification, data cleaning, and wide KPI tables.

## Two Forms of `CASE`: Searched vs. Simple

SQL supports two syntaxes for `CASE`, and knowing the difference prevents subtle `NULL` bugs:

| Form | Syntax | Best Used For | `NULL` Trap |
|---|---|---|---|
| **Searched `CASE`** | `CASE WHEN cond1 THEN val1 WHEN cond2 THEN val2 ELSE fallback END` | Inequality ranges (`amount >= 300`), `IS NULL`, multi-column rules | Safe—supports `WHEN col IS NULL` explicitly |
| **Simple `CASE`** | `CASE col WHEN 'a' THEN 1 WHEN 'b' THEN 2 ELSE 0 END` | Exact equality checks against one single column | **Cannot match `NULL`** (`WHEN NULL` checks `col = NULL`, which is always `UNKNOWN`!) |

Because searched `CASE WHEN` handles equality, ranges, `IN`, `LIKE`, and `IS NULL` uniformly, most senior engineers standardize exclusively on searched `CASE WHEN`.

## Top-to-Bottom Short-Circuit Evaluation & Type Rules

Every `CASE` expression evaluates its `WHEN` predicates strictly from top to bottom and **stops immediately at the first `TRUE` match**:

```diagram title="Top-to-Bottom Short-Circuit Evaluation"
Row enters CASE
   ├── WHEN cond_1 is TRUE?  ──▶ Return result_1 (STOP checking!)
   ├── WHEN cond_2 is TRUE?  ──▶ Return result_2 (STOP checking!)
   └── No branch was TRUE    ──▶ Return ELSE (or NULL if omitted)
```

Three important mechanics govern `CASE`:
1. **Branch ordering matters:** If you write `WHEN amount >= 150 THEN 'medium'` *above* `WHEN amount >= 300 THEN 'large'`, an order of `400.0` matches `>= 150` first, returns `'medium'`, and never reaches `'large'`! Always order overlapping thresholds from most specific/highest to broadest, or write non-overlapping bounds (`amount >= 150 AND amount < 300`).
2. **Default `ELSE` is `NULL`:** If no `WHEN` branch returns `TRUE` (including when a branch evaluates to `UNKNOWN`) and you omit `ELSE`, `CASE` returns `NULL`.
3. **Return-type unification:** All `THEN` and `ELSE` outputs in a single `CASE` expression must share a compatible data type (for example, all `VARCHAR`, or all `DOUBLE`). Mixing `'large'` (`VARCHAR`) and `0` (`INT`) in the same `CASE` fails with a type mismatch error.

## Conditional Aggregation: `SUM(CASE ...)` vs. `COUNT(CASE ...)`

When you wrap `CASE WHEN` inside an aggregate function, SQL evaluates the `CASE` on every row first and then aggregates the resulting values:
- **`SUM(CASE WHEN cond THEN amount ELSE 0.0 END)`**: Emits `amount` for matching rows and `0.0` for non-matching rows. Using `ELSE 0.0` ensures a group with zero matches returns `0.0` rather than `NULL`.
- **`COUNT(CASE WHEN cond THEN 1 END)`**: Remember that `COUNT(expr)` counts **every non-`NULL` value—including `0`!** Therefore, inside `COUNT(CASE ...)`, you **must omit `ELSE` (or write `ELSE NULL`)** so non-matching rows produce `NULL` and are skipped. Putting `ELSE 0` inside `COUNT(CASE ...)` causes every row in the table to be counted!

## Using `CASE` in `ORDER BY` for Custom Sort Priority

`CASE` isn't limited to `SELECT`. You can sort rows by business priority rather than alphabetical order—for example, placing `'pending'` orders ahead of `'completed'` and `'cancelled'`:
`ORDER BY CASE status WHEN 'pending' THEN 1 WHEN 'completed' THEN 2 ELSE 3 END`.

## Worked Examples

Using `orders` (`7` rows) from `orders_basic`:

| order_id | customer_id | order_date | status | amount |
|---|---|---|---|---|
| 101 | 1 | 2024-01-10 | completed | 250.0 |
| 102 | 1 | 2024-02-15 | completed | 400.0 |
| 103 | 2 | 2024-02-18 | completed | 150.0 |
| 104 | 2 | 2024-03-01 | cancelled | 300.0 |
| 105 | 3 | 2024-03-05 | completed | 80.0 |
| 106 | 1 | 2024-03-10 | completed | 500.0 |
| 107 | 4 | 2024-03-12 | pending | 120.0 |

**Example 1: Basic — bucketing orders by size**

Label each order as `'large'` (`>= 300`), `'medium'` (`>= 150`), `'small'` (non-null `< 150`), or `'unknown'` (`NULL`):

```sql runnable="sql" dataset="orders_basic"
SELECT
  order_id,
  amount,
  CASE
    WHEN amount >= 300 THEN 'large'
    WHEN amount >= 150 THEN 'medium'
    WHEN amount IS NOT NULL THEN 'small'
    ELSE 'unknown'
  END AS order_size
FROM orders
ORDER BY order_id;
```

Expected output:

| order_id | amount | order_size |
|---|---|---|
| 101 | 250.0 | medium |
| 102 | 400.0 | large |
| 103 | 150.0 | medium |
| 104 | 300.0 | large |
| 105 | 80.0 | small |
| 106 | 500.0 | large |
| 107 | 120.0 | small |

**Step-by-step trace:**
1. Row `101` (`250.0`): `250.0 >= 300` is `FALSE`; `250.0 >= 150` is `TRUE` → short-circuits and returns `'medium'`.
2. Row `102` (`400.0`): `400.0 >= 300` is `TRUE` → short-circuits immediately and returns `'large'` (never evaluates `>= 150`).
3. Row `104` (`300.0`): `300.0 >= 300` is `TRUE` (boundary inclusive) → `'large'`.
4. Row `105` (`80.0`): fails `>= 300` and `>= 150`, passes `80.0 IS NOT NULL` → `'small'`.
5. Notice why `WHEN amount IS NOT NULL THEN 'small'` beats putting `'small'` in `ELSE`: if a future record had `amount = NULL`, `NULL >= 300` and `NULL >= 150` would be `UNKNOWN`, and `ELSE 'small'` would falsely label a missing price as a `'small'` order!

**Example 2: Practical pipeline case — pivoting status revenue with conditional aggregation**

Compute one row per `customer_id` showing `completed_rev`, `cancelled_rev`, and `pending_rev`:

```sql runnable="sql" dataset="orders_basic"
SELECT
  customer_id,
  SUM(CASE WHEN status = 'completed' THEN amount ELSE 0.0 END) AS completed_rev,
  SUM(CASE WHEN status = 'cancelled' THEN amount ELSE 0.0 END) AS cancelled_rev,
  SUM(CASE WHEN status = 'pending'   THEN amount ELSE 0.0 END) AS pending_rev
FROM orders
GROUP BY customer_id
ORDER BY customer_id;
```

Expected output:

| customer_id | completed_rev | cancelled_rev | pending_rev |
|---|---|---|---|
| 1 | 1150.0 | 0.0 | 0.0 |
| 2 | 150.0 | 300.0 | 0.0 |
| 3 | 80.0 | 0.0 | 0.0 |
| 4 | 0.0 | 0.0 | 120.0 |

**Step-by-step trace:**
1. For customer `1` (orders `101: 250`, `102: 400`, `106: 500`, all `'completed'`), the first `CASE` emits `250.0, 400.0, 500.0` (sum `1150.0`), while the second and third `CASE` expressions emit `0.0, 0.0, 0.0` (sum `0.0`).
2. For customer `2`, order `103` (`150.0`, `'completed'`) feeds `completed_rev` (`150.0`), while order `104` (`300.0`, `'cancelled'`) feeds `cancelled_rev` (`300.0`).
3. Customer `4` has only pending order `107` (`120.0`), so `completed_rev` sums `0.0` instead of returning `NULL` thanks to `ELSE 0.0`.

**Example 3: Edge case — `COUNT(CASE ...)` vs. `SUM(CASE ...)`**

Compare counting matching rows with `COUNT(CASE ... THEN 1 END)` versus the buggy `ELSE 0` inside `COUNT`:

```sql runnable="sql" dataset="orders_basic"
SELECT
  COUNT(CASE WHEN status = 'completed' THEN 1 END) AS correct_completed_cnt,
  COUNT(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS buggy_counts_zeros_too,
  SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS correct_sum_cnt
FROM orders;
```

Expected output:

| correct_completed_cnt | buggy_counts_zeros_too | correct_sum_cnt |
|---|---|---|
| 5 | 7 | 5 |

**Step-by-step trace:**
1. Five of the seven orders have `status = 'completed'` (`101, 102, 103, 105, 106`), while `104` and `107` do not.
2. In column 1 (`COUNT(CASE ... THEN 1 END)`), `104` and `107` fall through to the implicit `ELSE NULL`. `COUNT` ignores `NULL` and counts only the five `1`s → `5`.
3. In column 2 (`COUNT(CASE ... THEN 1 ELSE 0 END)`), `104` and `107` emit `0`. Because `0` is **not `NULL`**, `COUNT` counts all 7 values (`1, 1, 1, 0, 1, 1, 0`) → `7`!
4. In column 3 (`SUM(CASE ... THEN 1 ELSE 0 END)`), `SUM` adds `1 + 1 + 1 + 0 + 1 + 1 + 0` → `5`.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Writing simple `CASE status WHEN NULL THEN 'missing' ELSE status END`. SQL translates `WHEN NULL` into `status = NULL`, which is always `UNKNOWN`, so `'missing'` is never returned!
- ✅ **Right:** Always use searched `CASE WHEN status IS NULL THEN 'missing' ELSE status END` (or `COALESCE(status, 'missing')`).

- ❌ **Wrong:** Putting broad thresholds before narrow ones (`WHEN amount >= 100 THEN 'mid' WHEN amount >= 500 THEN 'vip'`). Every VIP order (`>= 500`) stops at the first branch and gets labeled `'mid'`.
- ✅ **Right:** Order overlapping `WHEN` thresholds strictly from tightest/highest to lowest (`>= 500` before `>= 100`), or specify explicit intervals (`amount >= 100 AND amount < 500`).

- ❌ **Wrong:** Writing `COUNT(CASE WHEN status = 'completed' THEN 1 ELSE 0 END)` and getting total row count instead of filtered count.
- ✅ **Right:** Omit `ELSE` inside `COUNT(CASE ... THEN 1 END)`, or use `SUM(CASE WHEN ... THEN 1 ELSE 0 END)`—never put `ELSE 0` inside `COUNT(...)`.

- ❌ **Wrong:** Using `CASE` to replace a simple `NULL` fallback (`CASE WHEN discount IS NOT NULL THEN discount ELSE 0.0 END`) or mixing types (`THEN 'missing' ELSE 0`).
- ✅ **Right:** Use `COALESCE(discount, 0.0)` for simple `NULL` fallbacks, and verify every `THEN` / `ELSE` branch returns the exact same data type.

## When to Use & Comparisons

| Pattern | Portability | Best Used For |
|---|---|---|
| `CASE WHEN cond THEN a ELSE b END` | 100% ANSI SQL | Multi-branch logic, ranges, and conditional bucketing |
| `SUM(CASE WHEN cond THEN val ELSE 0 END)` | 100% ANSI SQL | Portable conditional sums & pivoting across all warehouses |
| `COUNT(CASE WHEN cond THEN 1 END)` | 100% ANSI SQL | Portable conditional row counts (remember: no `ELSE 0`!) |
| `SUM(val) FILTER (WHERE cond)` | DuckDB, Postgres (partial in Spark/Snowflake) | Cleaner alternative to `SUM(CASE ...)`, though returns `NULL` if 0 rows match |
| `COALESCE(a, b)` | 100% ANSI SQL | Simple `NULL` fallback—shorter and clearer than `CASE` |

## Key Takeaways

- `CASE WHEN` evaluates conditions strictly top-to-bottom and short-circuits on the first `TRUE` branch.
- Prefer **searched `CASE WHEN`** over simple `CASE col WHEN ...` so `IS NULL` and range checks behave safely.
- Order overlapping numeric thresholds from highest/narrowest to lowest/broadest, and guard against `NULL` before falling into a catch-all `ELSE`.
- Conditional aggregation (`SUM(CASE WHEN ... THEN val ELSE 0 END)`) pivots rows into wide columns in one table scan.
- Never write `ELSE 0` inside `COUNT(CASE ...)`—`COUNT` treats `0` as a valid non-`NULL` value.
