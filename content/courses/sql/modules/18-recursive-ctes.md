---
id: sql-18-recursive-ctes
moduleId: mod-6
order: 3
title: Recursive CTEs (Hierarchies, Graphs & Date Series)
estimatedMinutes: 15
tags: [Recursive CTEs, Hierarchies, Graphs, Cycle Guard, Date Series]
linkedChallengeIds: [sql-ch-27, sql-ch-28]
---

## Traversing Arbitrary-Depth Hierarchies with Recursive CTEs

### Beyond Fixed-Depth Self-Joins

Standard SQL joins operate at a **fixed depth**. You can write one self-join for *"employee -> manager"*, or three self-joins for *"employee -> manager -> director -> VP"*, but real hierarchies never stay neatly capped at three levels. One engineering team sits 2 hops below the CEO while another sits 7 hops down; a server cluster's Bill of Materials (BOM) mixes 2-level and 5-level sub-assemblies; and a sparse clickstream table needs a continuous calendar spine across arbitrary date ranges.

### Iterative Self-Reference and Cycle Risks

**Recursive CTEs (`WITH RECURSIVE`)** allow a SQL query to reference its own output iteratively until no new rows are produced. They solve arbitrary-depth trees, directed graphs, transitive closure reachability, and portable sequence generation in pure SQL without procedural loops.

They are also one of the highest-signal Hard SQL interview topics—specifically because careless recursive queries crash production databases with **infinite loops** on cyclic data or drop multi-path quantities by using `UNION` instead of `UNION ALL`.

## Anatomy & Fixpoint Execution Lifecycle

A recursive CTE must contain `WITH RECURSIVE` (note: SQL Server uses `WITH` without `RECURSIVE`, while PostgreSQL, DuckDB, MySQL 8+, and Snowflake support `WITH RECURSIVE`) and exactly two branches connected by `UNION ALL` (or `UNION`):

1. **Anchor member (Base case):** Does **not** reference the CTE itself. Runs once to seed the initial **Working Table** (Level `0` rows, such as `WHERE manager_id IS NULL` or `DATE '2025-01-01'`).
2. **Recursive member:** References the CTE *once* in its `FROM` or `JOIN` clause. On iteration `k`, it reads **only the previous iteration's Working Table** (not the entire accumulated result!) to compute Level `k + 1`.
3. **Termination (Fixpoint):** When the recursive step produces **0 new rows**, execution stops and returns the union of all levels.

```diagram title="Recursive Fixpoint Execution Loop"
[Anchor Query] ──▶ Working Table (Level 0) ──▶ Result Accumulator
                        │
                        ▼
             ┌──▶ [Recursive Step reads ONLY Working Table]
             │          │
             │    0 rows returned? ──(Yes)──▶ STOP & Return Accumulator
             │          │ (No: new rows)
             └──── Replace Working Table = Level k+1 & Append
```

Because the recursive step only sees the *newest* working table rather than prior iterations, `depth + 1` and `chain_path || ' -> ' || name` advance cleanly by one hop per iteration.

## `UNION ALL` vs. `UNION` in Recursion

Choosing between `UNION ALL` and `UNION` inside `WITH RECURSIVE` changes both performance and correctness:

| Set Operator | Behavior Per Iteration | Performance | When to Use |
|---|---|---|---|
| **`UNION ALL`** | Appends all newly generated rows without deduplication | Fast (`O(1)` append per row) | **Trees, date series, and BOM quantity rollups** where every path must be preserved |
| **`UNION`** | Deduplicates newly generated rows against *all* previously accumulated rows | Slower (maintains hash set across all iterations) | **Graph reachability** on cyclic graphs when you only care *whether* a node is reachable (auto-stops cycles on identical rows!) |

Crucially, in a **Bill of Materials (BOM)** where `NIC` can be reached by two different parent assemblies (`ComputeNode` and `ControlPlane`) with different quantities, using `UNION` could collapse identical `(part, qty)` pairs and corrupt total counts. Always use `UNION ALL` for BOMs and path tracking.

## Cycle Detection & Depth Guards on Dirty Graphs

Real organizational charts and social graphs sometimes contain corrupt cycles (`Alice -> Bob -> Alice`) or diamond paths. If your recursive query joins `e.manager_id = w.emp_id` with `UNION ALL` and hits a cycle, it loops forever until the engine kills it with `Max recursion depth exceeded` or out-of-memory errors.

Always build **two defensive guards** into graph traversals:
1. **Path / Visited Array Guard:** Carry an array/string path of visited IDs from the anchor (`[emp_id]`), and filter `WHERE NOT LIST_CONTAINS(w.visited_ids, e.emp_id)` in DuckDB (or `WHERE e.emp_id <> ALL(w.visited_ids)` in PostgreSQL, or `CYCLE` clause in Postgres 14+/Oracle).
2. **Hard Depth Cap:** Add `AND w.depth < 20` (adjusted to your domain) as a safety circuit breaker against runaway explosion on dense graphs.

## Worked Examples

**Example 1: Basic — generating a continuous date calendar (`1..N` / date series)**

Generate a 5-day calendar spine from `2025-01-01` to `2025-01-05` in pure ANSI SQL:

```sql runnable="sql"
WITH RECURSIVE dates AS (
  SELECT DATE '2025-01-01' AS cal_date
  UNION ALL
  SELECT CAST(cal_date + INTERVAL 1 DAY AS DATE)
  FROM dates
  WHERE cal_date < DATE '2025-01-05'
)
SELECT cal_date
FROM dates
ORDER BY cal_date;
```

**Expected Output:**

| `cal_date` |
|---|
| `2025-01-01` |
| `2025-01-02` |
| `2025-01-03` |
| `2025-01-04` |
| `2025-01-05` |

**Step-by-step trace:**
1. Anchor emits `2025-01-01` into the working table and accumulator.
2. Iteration 1 reads `2025-01-01`, checks `2025-01-01 < 2025-01-05` (`TRUE`), and emits `2025-01-02`.
3. Iterations 2, 3, and 4 advance to `Jan 3`, `Jan 4`, and `Jan 5`.
4. Iteration 5 reads `2025-01-05`, checks `2025-01-05 < 2025-01-05` (`FALSE`), produces **0 rows**, and terminates cleanly. Notice why `<` (strict inequality) is mandatory: using `<=` would generate an extra unwanted `2025-01-06`!

**Example 2: Practical pipeline case — org hierarchy path, depth & cycle guard (`org_tree`)**

*(Uses preloaded table `org_employees` — click **View Setup** to inspect the full input data.)*

The input hierarchy in `org_employees` (`org_tree`):

| `emp_id` | `emp_name` | `manager_id` | `role` |
|---|---|---|---|
| `1` | `Elena` | `NULL` | `VP Data` |
| `2` | `Marcus` | `1` | `Director DE` |
| `3` | `Priya` | `1` | `Director Analytics` |
| `4` | `Liam` | `2` | `Staff DE` |
| `5` | `Noah` | `2` | `Senior DE` |
| `6` | `Maya` | `4` | `Data Engineer` |
| `7` | `Zoe` | `3` | `Staff Analytics Eng` |

Traverse top-down from `Elena` (`manager_id IS NULL`), computing each person's `depth` and full reporting chain:

```sql runnable="sql" dataset="org_tree"
WITH RECURSIVE org_walk AS (
  SELECT
    emp_id,
    emp_name,
    manager_id,
    0 AS depth,
    emp_name AS chain_path,
    [emp_id] AS visited_ids
  FROM org_employees
  WHERE manager_id IS NULL

  UNION ALL

  SELECT
    e.emp_id,
    e.emp_name,
    e.manager_id,
    w.depth + 1 AS depth,
    w.chain_path || ' -> ' || e.emp_name AS chain_path,
    LIST_APPEND(w.visited_ids, e.emp_id) AS visited_ids
  FROM org_employees e
  JOIN org_walk w
    ON e.manager_id = w.emp_id
  WHERE NOT LIST_CONTAINS(w.visited_ids, e.emp_id)
    AND w.depth < 20
)
SELECT emp_id, emp_name, depth, chain_path
FROM org_walk
ORDER BY depth, emp_id;
```

**Expected Output:**

| `emp_id` | `emp_name` | `depth` | `chain_path` |
|---|---|---|---|
| `1` | `Elena` | `0` | `Elena` |
| `2` | `Marcus` | `1` | `Elena -> Marcus` |
| `3` | `Priya` | `1` | `Elena -> Priya` |
| `4` | `Liam` | `2` | `Elena -> Marcus -> Liam` |
| `5` | `Noah` | `2` | `Elena -> Marcus -> Noah` |
| `7` | `Zoe` | `2` | `Elena -> Priya -> Zoe` |
| `6` | `Maya` | `3` | `Elena -> Marcus -> Liam -> Maya` |

**Step-by-step trace:**
1. **Level 0 (Anchor):** Picks `Elena (1)`, sets `depth = 0`, `chain_path = 'Elena'`, `visited_ids = [1]`.
2. **Level 1:** Joins `e.manager_id = 1`, emitting `Marcus (2)` (`[1, 2]`) and `Priya (3)` (`[1, 3]`) at `depth = 1`.
3. **Level 2:** Joins `e.manager_id IN (2, 3)`, emitting `Liam (4)` and `Noah (5)` under Marcus, plus `Zoe (7)` under Priya.
4. **Level 3:** Joins `e.manager_id IN (4, 5, 7)`, emitting `Maya (6)` under Liam with path `'Elena -> Marcus -> Liam -> Maya'`.
5. **Level 4:** Zero employees have `manager_id = 6`, so 0 rows return and recursion terminates. Even if corrupt data gave Elena `manager_id = 6`, `NOT LIST_CONTAINS([1, 2, 4, 6], 1)` evaluates to `FALSE` and stops the loop cleanly!

**Example 3: Edge case — Bill of Materials (BOM) multi-path quantity explosion (`org_tree`)**

*(Uses preloaded table `bom_components` — click **View Setup** to inspect the full input data.)*

In `bom_components`, a `Cluster` requires `4 ComputeNodes` (`2 NVMeDrives`, `2 NICs` each) and `1 ControlPlane` (`1 NIC`):

```sql runnable="sql" dataset="org_tree"
WITH RECURSIVE bom_walk AS (
  SELECT child_part AS part, qty AS total_qty
  FROM bom_components
  WHERE parent_part = 'Cluster'

  UNION ALL

  SELECT b.child_part, w.total_qty * b.qty
  FROM bom_walk w
  JOIN bom_components b
    ON b.parent_part = w.part
)
SELECT
  w.part AS leaf_component,
  SUM(w.total_qty) AS required_qty
FROM bom_walk w
WHERE NOT EXISTS (
  SELECT 1 FROM bom_components p WHERE p.parent_part = w.part
)
GROUP BY w.part
ORDER BY leaf_component;
```

**Expected Output:**

| `leaf_component` | `required_qty` |
|---|---|
| `NIC` | `9` |
| `NVMeDrive` | `8` |

**Step-by-step trace:**
1. **Level 0 (Anchor):** Emits `('ComputeNode', 4)` and `('ControlPlane', 1)`.
2. **Level 1:** `ComputeNode` (`4`) multiplies into `('NVMeDrive', 4 * 2 = 8)` and `('NIC', 4 * 2 = 8)`. Simultaneously, `ControlPlane` (`1`) multiplies into `('NIC', 1 * 1 = 1)`.
3. **Leaf filter + aggregation:** `NOT EXISTS (... p.parent_part = w.part)` drops intermediate assemblies (`ComputeNode`, `ControlPlane`) and keeps only raw leaf parts. `GROUP BY w.part` sums both `NIC` paths (`8 + 1 = 9`) and `NVMeDrive` (`8`).

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Traversing dirty graph or manager tables without a visited-ID cycle guard or depth limit—a single accidental cycle (`A -> B -> A`) loops until the database aborts with `max recursion depth exceeded`.
- ✅ **Right:** Maintain a `visited_ids` path array from the anchor and filter `WHERE NOT LIST_CONTAINS(w.visited_ids, e.emp_id) AND w.depth < 20` (or use `CYCLE` in Postgres 14+).

- ❌ **Wrong:** Using `UNION` instead of `UNION ALL` in a Bill of Materials or quantity explosion—if two branches happen to emit the exact same `(part, qty)` row, `UNION` deduplicates one away and undercounts inventory!
- ✅ **Right:** Always use `UNION ALL` for trees, date series, and BOM quantity multiplication; reserve `UNION` strictly for deduplicated graph reachability checks.

- ❌ **Wrong:** Writing `WHERE cal_date <= end_date` in a recursive date generator—when `cal_date` equals `end_date`, `<=` runs one extra iteration and emits `end_date + 1`.
- ✅ **Right:** Use strict inequality `WHERE cal_date < end_date` so the final valid date does not spawn an extra day beyond the boundary.

- ❌ **Wrong:** Running `WITH RECURSIVE` live inside a high-concurrency BI dashboard serving 500 QPS on a 100k-node org tree (forces iterative multi-round joins on every dashboard load).
- ✅ **Right:** Pre-compute a **Closure Table** `(ancestor_id, descendant_id, depth)` in batch ETL using `WITH RECURSIVE` once, then serve dashboard subtree rollups with a single fast indexed `JOIN`!

## When to Use & Comparisons

| Pattern / Construct | Best For | Performance Profile | Portability |
|---|---|---|---|
| **`WITH RECURSIVE` + `UNION ALL`** | Variable-depth trees, BOMs, path strings, small date spines | Iterative hops (`depth` rounds); great for `< 100k` nodes | High (Postgres, DuckDB, Snowflake, BigQuery, MySQL 8+, SQL Server) |
| **Closure Table (`ancestor, descendant, depth`)** | High-QPS BI dashboards needing fast subtree `SUM`/`COUNT` | **Instant `O(1)` indexed join** at query time; updated in batch | 100% portable |
| **`GENERATE_SERIES` / `RANGE`** | Dense integer or date/timestamp calendars | Single vectorized scan (much faster than recursion) | DuckDB / Postgres (`UNNEST(GENERATE_DATE_ARRAY(...))` in BigQuery) |
| **Fixed Self-Joins (`t1 JOIN t2 JOIN t3`)** | Strictly fixed 2-hop lookups (e.g., direct manager only) | Single pass hash join | 100% portable |

**Rule of thumb:** Use `WITH RECURSIVE` when depth is unknown or varies per branch in batch transformations; switch to `GENERATE_SERIES` / `RANGE` for large date spines in DuckDB/Postgres, and materialize a **Closure Table** if BI users query subtree rollups interactively.

## Key Takeaways

- Every `WITH RECURSIVE` CTE pairs an **anchor query** (`Level 0`) with a **recursive step** joined by `UNION ALL` (or `UNION`) that stops when 0 new rows are emitted.
- Each recursive iteration reads **only the previous iteration's working table**, not all accumulated rows so far.
- Always add a **cycle guard** (`visited_ids` array check) and a defensive `depth` cap when traversing arbitrary graph or manager tables.
- Use **`UNION ALL`** (never `UNION`) in BOM and quantity rollups so distinct paths to shared components sum accurately.
- For high-QPS analytical dashboards over trees, materialize a **Closure Table** `(ancestor_id, descendant_id, depth)` in ETL rather than running recursion live.
