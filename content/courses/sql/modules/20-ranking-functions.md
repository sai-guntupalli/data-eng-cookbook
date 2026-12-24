---
id: sql-20-ranking-functions
moduleId: mod-7
order: 2
title: Ranking Functions (ROW_NUMBER, RANK, DENSE_RANK, NTILE)
estimatedMinutes: 13
tags: [ROW_NUMBER, RANK, DENSE_RANK, NTILE, Top-N]
linkedChallengeIds: [sql-ch-01, sql-ch-02, sql-ch-04]
---

## Per-Partition Top-N Ranking and Tie-Handling Semantics

### Why Global LIMIT Fails Per-Group Top-N Queries

Analytical SQL revolves around Top-N and partitioning questions: *"Return the top 3 earners in every department"*, *"Keep only the single latest event per user"*, or *"Assign customers into 4 equal spending quartiles."*

Standard `ORDER BY ... LIMIT 3` only returns 3 rows for the **entire query**, not 3 rows per category—and it offers no clean way to handle tied values.

### Partitioned Ranking and Tie-Breaking Pitfalls

**Ranking window functions** (`ROW_NUMBER()`, `RANK()`, `DENSE_RANK()`, and `NTILE(n)`) solve per-partition ordering cleanly. Every row stays intact while receiving an integer rank inside its `PARTITION BY` bucket.

However, the subtle difference in how these four functions treat **ties** and **non-deterministic ordering** is one of the top sources of bugs in SQL interviews and production deduplication jobs.

## Tie-Handling Semantics: `ROW_NUMBER` vs. `RANK` vs. `DENSE_RANK`

Suppose a department has four employees earning `[220k, 185k, 185k, 155k]`. Look closely at how each function assigns numbers to the tied `185k` rows and the following `155k` row:

| Employee | Salary | `ROW_NUMBER()` | `RANK()` | `DENSE_RANK()` |
|---|---|---|---|---|
| Grace | `220,000` | `1` | `1` | `1` |
| Heidi | `185,000` | `2` (tie broken arbitrarily without tie-breaker!) | `2` | `2` |
| Ivan | `185,000` | `3` | `2` | `2` |
| Judy | `155,000` | `4` | **`4`** (skips `3`!) | **`3`** (no gaps!) |

Notice the exact rule for each:

- **`ROW_NUMBER()`:** Assigns strictly unique consecutive integers `1, 2, 3, 4` inside each partition. If `ORDER BY` has ties, the winner between tied rows is **arbitrary (non-deterministic)** unless you append a unique tie-breaker column (`emp_id ASC`).
- **`RANK()`:** Assigns identical ranks to ties (`2, 2`), then jumps ahead by the count of tied rows (`1 + 2 + 1 = 4`), leaving gaps just like Olympic medals.
- **`DENSE_RANK()`:** Assigns identical ranks to ties (`2, 2`), then increments by exactly `+1` (`3`), leaving **zero gaps**. Whenever a problem says *"Nth highest distinct salary"* or *"top 2 salary tiers per department"*, you need `DENSE_RANK()`.

```diagram title="Choosing the Right Ranking Function"
Need exactly 1 row per group (dedup / latest)?
   ──▶ ROW_NUMBER() + unique tie-breaker (e.g., ts DESC, id DESC)

Need Olympic ties (1, 2, 2, 4)?
   ──▶ RANK()

Need Top K distinct values (1, 2, 2, 3)?
   ──▶ DENSE_RANK()

Need N equal-count buckets (quartiles/deciles)?
   ──▶ NTILE(N) + unique tie-breaker
```

## How `NTILE(n)` Distributes Remainder Rows

`NTILE(n)` splits `R` ordered rows in a partition into `n` buckets as evenly as possible:

- Let `q = R / n` (integer quotient) and `rem = R % n` (remainder).
- The **first `rem` buckets** receive `q + 1` rows each; the remaining `n - rem` buckets receive `q` rows each.
- Example: `9` rows into `NTILE(4)` gives `9 / 4 = 2` remainder `1` -> bucket sizes `[3, 2, 2, 2]`.
- **Important edge case:** `NTILE(n)` ignores value ties when drawing bucket boundaries! If two tied `185k` rows straddle the boundary between bucket 1 and bucket 2, one gets `1` and the other gets `2`. If `R < n` (say 2 rows in `NTILE(4)`), only buckets `1` and `2` are emitted.

## Sorting `NULL`s and Frame Rules

All ranking functions (`ROW_NUMBER`, `RANK`, `DENSE_RANK`, `NTILE`) **operate on the entire partition** and **ignore any window frame clause** (`ROWS`/`RANGE`)—you should never specify a frame on them.

Be mindful of `NULL`s in `ORDER BY`: PostgreSQL and DuckDB default to `NULLS LAST` on `ASC` and `NULLS FIRST` on `DESC`! If a nullable column like `score` is ranked `ORDER BY score DESC`, `NULL` scores can jump straight to **Rank #1** unless you explicitly write `ORDER BY score DESC NULLS LAST`!

## Worked Examples

**Example 1: Basic — comparing `ROW_NUMBER`, `RANK`, and `DENSE_RANK` on tied salaries (`employees_dept`)**

*(Uses preloaded table `employees` — click **View Setup** to inspect the full input data.)*

In department `10`, Heidi (`emp_id=2`) and Ivan (`emp_id=3`) both earn `185,000.0`:

```sql runnable="sql" dataset="employees_dept"
SELECT
  dept_id,
  emp_name,
  salary,
  ROW_NUMBER() OVER (PARTITION BY dept_id ORDER BY salary DESC, emp_id ASC) AS row_num,
  RANK()       OVER (PARTITION BY dept_id ORDER BY salary DESC) AS rnk,
  DENSE_RANK() OVER (PARTITION BY dept_id ORDER BY salary DESC) AS dense_rnk
FROM employees
WHERE dept_id = 10
ORDER BY salary DESC, emp_id ASC;
```

**Expected Output:**

| `dept_id` | `emp_name` | `salary` | `row_num` | `rnk` | `dense_rnk` |
|---|---|---|---|---|---|
| `10` | `Grace` | `220000.0` | `1` | `1` | `1` |
| `10` | `Heidi` | `185000.0` | `2` | `2` | `2` |
| `10` | `Ivan` | `185000.0` | `3` | `2` | `2` |
| `10` | `Judy` | `155000.0` | `4` | `4` | `3` |

**Step-by-step trace:**
1. `WHERE dept_id = 10` keeps the 4 employees in Data Platform sorted `[220k, 185k, 185k, 155k]`.
2. Grace (`220k`) gets `1` from all three functions.
3. Heidi (`185k, emp_id=2`) and Ivan (`185k, emp_id=3`) tie on `salary`: `ROW_NUMBER` resolves the tie deterministically via `emp_id ASC` (`2` and `3`), whereas `RANK` and `DENSE_RANK` assign `2` to both.
4. Judy (`155k`) receives `row_num = 4`, `rnk = 4` (skipping `3` because 2 people tied at `2`), and `dense_rnk = 3` (no gap).

**Example 2: Practical pipeline case — Department Top-2 Distinct Salaries (`employees_dept`)**

*(Uses preloaded tables `departments` and `employees` — click **View Setup** to inspect the full input data.)*

Find every employee earning one of the top 2 *distinct* salaries in their department (`10`, `20`, `30`):

```sql runnable="sql" dataset="employees_dept"
WITH ranked AS (
  SELECT
    d.dept_name,
    e.emp_name,
    e.salary,
    DENSE_RANK() OVER (PARTITION BY e.dept_id ORDER BY e.salary DESC) AS sal_rank
  FROM employees e
  JOIN departments d ON d.dept_id = e.dept_id
)
SELECT dept_name, emp_name, salary, sal_rank
FROM ranked
WHERE sal_rank <= 2
ORDER BY dept_name, salary DESC, emp_name;
```

**Expected Output:**

| `dept_name` | `emp_name` | `salary` | `sal_rank` |
|---|---|---|---|
| `Analytics` | `Peggy` | `170000.0` | `1` |
| `Analytics` | `Sybil` | `140000.0` | `2` |
| `Data Platform` | `Grace` | `220000.0` | `1` |
| `Data Platform` | `Heidi` | `185000.0` | `2` |
| `Data Platform` | `Ivan` | `185000.0` | `2` |
| `ML Infra` | `Mallory` | `210000.0` | `1` |
| `ML Infra` | `Niaj` | `175000.0` | `2` |

**Step-by-step trace:**
1. Inside `ranked`, `DENSE_RANK() OVER (PARTITION BY e.dept_id ORDER BY e.salary DESC)` assigns `Grace=1`, `Heidi=2`, `Ivan=2`, `Judy=3` in Data Platform; `Mallory=1`, `Niaj=2`, `Olivia=3` in ML Infra; and `Peggy=1`, `Sybil=2` in Analytics.
2. The outer `WHERE sal_rank <= 2` keeps **3** employees in Data Platform (`Grace`, `Heidi`, `Ivan`) because both Heidi and Ivan share the 2nd distinct salary (`185k`). Using `ROW_NUMBER()` here would have wrongly dropped Ivan!

**Example 3: Edge case — `NTILE(4)` quartiles & deterministic tie-breaking (`employees_dept`)**

Divide all `9` employees into `4` salary quartiles:

```sql runnable="sql" dataset="employees_dept"
SELECT
  emp_id,
  emp_name,
  salary,
  NTILE(4) OVER (ORDER BY salary DESC, emp_id ASC) AS salary_quartile
FROM employees
ORDER BY salary DESC, emp_id ASC;
```

**Expected Output:**

| `emp_id` | `emp_name` | `salary` | `salary_quartile` |
|---|---|---|---|
| `1` | `Grace` | `220000.0` | `1` |
| `5` | `Mallory` | `210000.0` | `1` |
| `2` | `Heidi` | `185000.0` | `1` |
| `3` | `Ivan` | `185000.0` | `2` |
| `6` | `Niaj` | `175000.0` | `2` |
| `8` | `Peggy` | `170000.0` | `3` |
| `7` | `Olivia` | `160000.0` | `3` |
| `4` | `Judy` | `155000.0` | `4` |
| `9` | `Sybil` | `140000.0` | `4` |

**Step-by-step trace:**
1. With `9` total rows and `4` buckets, `9 / 4 = 2` remainder `1`, so bucket `1` receives `3` rows (`Grace, Mallory, Heidi`) while buckets `2, 3, 4` receive `2` rows each.
2. Notice the boundary split: `Heidi` and `Ivan` have identical `185,000` salaries, yet `Heidi` lands in quartile `1` and `Ivan` lands in quartile `2`! Adding `emp_id ASC` ensures Heidi always gets quartile `1` rather than flipping randomly between runs.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Writing `ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY updated_at DESC)` without a tie-breaker column—if two events arrive in the same millisecond, different query runs or worker shuffles pick different "winners" (**non-idempotent pipeline**).
- ✅ **Right:** Always append a unique deterministic tie-breaker (`ORDER BY updated_at DESC, event_id DESC`).

- ❌ **Wrong:** Using `RANK()` for *"2nd highest distinct salary"* or *"Top 3 salary tiers"*—if two people tie for 1st place (`1, 1`), `RANK()` jumps straight to `3`, returning zero rows for rank `2`!
- ✅ **Right:** Use `DENSE_RANK()` whenever ties should not create gaps in rank numbering.

- ❌ **Wrong:** Writing `ORDER BY score DESC` when `score` can be `NULL` in PostgreSQL/DuckDB—because `DESC` defaults to `NULLS FIRST`, missing `NULL` scores silently claim Rank #1!
- ✅ **Right:** Always specify `ORDER BY score DESC NULLS LAST` when sorting descending on nullable metrics.

- ❌ **Wrong:** Assuming `NTILE(4)` produces strict statistical quartiles where tied values always stay in the same bucket.
- ✅ **Right:** Use `NTILE(n)` only when equal row counts per bucket are desired; if tied values must stay together, use `PERCENT_RANK()` or `CUME_DIST()`.

## When to Use & Comparisons

| Question Pattern | Best Function | Tie Behavior | Tie-Breaker Required? |
|---|---|---|---|
| *"Deduplicate / keep latest 1 row per key"* | `ROW_NUMBER() ... = 1` | Forces `1, 2, 3` | **Yes** (`ts DESC, id DESC`) |
| *"Top K distinct values per category"* | `DENSE_RANK() ... <= K` | `1, 2, 2, 3` (no gaps) | No (ties share rank intentionally) |
| *"Olympic podium / competition standings"* | `RANK()` | `1, 2, 2, 4` (gaps) | No |
| *"Split rows into N even-sized buckets"* | `NTILE(N)` | Splits ties across buckets | Recommended (`ORDER BY val DESC, id ASC`) |
| *"Exact statistical percentile of each value"* | `PERCENT_RANK()` / `CUME_DIST()` | Ties get identical scores | No |

**Rule of thumb:** Memorize the 3-way split: `ROW_NUMBER` for **1 row per key**, `DENSE_RANK` for **Top-K distinct values**, and `RANK` only when **gap skipping** is explicitly requested.

## Key Takeaways

- `ROW_NUMBER()` assigns unique sequential numbers `1, 2, 3, 4`—always pair it with a **unique tie-breaker** in `ORDER BY` for deterministic deduplication.
- `RANK()` gives ties the same rank and **skips** subsequent ranks (`1, 2, 2, 4`); `DENSE_RANK()` gives ties the same rank with **no gaps** (`1, 2, 2, 3`).
- Use `DENSE_RANK()` for *"Nth highest distinct"* and *"Top-K distinct per group"* problems.
- `NTILE(N)` distributes remainder rows (`R % N`) into the first buckets (`[3, 2, 2, 2]` for 9 rows) and can split tied values across boundaries.
- Always guard nullable descending ranks with `NULLS LAST` so `NULL`s never sneak into Rank #1.
