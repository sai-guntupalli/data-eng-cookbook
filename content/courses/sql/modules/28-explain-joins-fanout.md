---
id: sql-28-explain-joins-fanout
moduleId: mod-9
order: 3
title: Reading EXPLAIN Plans, Join Strategies & Avoiding Fan-Out / Chasm Traps
estimatedMinutes: 16
tags: [EXPLAIN, EXPLAIN ANALYZE, Hash Join, Skew, Sargability, Fan-Out]
linkedChallengeIds: [sql-ch-17]
---

## Diagnosing Query Plans with EXPLAIN and Preventing Cost & Fan-Out Traps

When a dashboard query suddenly takes 18 minutes instead of 800 milliseconds—or silently reports `$4.2M` in revenue when actual Stripe cash is `$1.8M`—guessing at random fixes wastes hours and cluster dollars. **`EXPLAIN`** (which prints the optimizer's *estimated* operator tree) and **`EXPLAIN ANALYZE`** (which executes the query and reports *actual* row counts, wall-clock timings, and disk spills per operator) give you X-ray vision into the database engine.

At the same time, two silent architectural traps account for the majority of analytical SQL performance and correctness outages:
1. **Performance traps:** Nested-loop joins on missing stats, non-sargable `WHERE` filters disabling zone-map pruning, and **join key skew** (`NULL` or `-1` guest IDs spilling 90% of data onto one worker).
2. **Correctness traps (Fan-Out & Chasm Traps):** Joining two independent `1:N` child tables (`orders -> order_items` AND `orders -> payments`) in the same query multiplies rows (`M * N`), silently double- or triple-counting revenue!

## Physical Join Algorithms: How Engines Actually Combine Tables

SQL's `JOIN` keyword describes *logical* matching; at runtime, the query optimizer chooses one of four physical execution strategies:

| Physical Join Algorithm | How It Executes | Complexity | When Chosen / Best For |
|---|---|---|---|
| **Hash Join** | Builds an in-memory hash table on the smaller (**Build**) input, then streams the larger (**Probe**) input through it | `O(N + M)` | Default for unsorted medium/large equi-joins (`a.id = b.id`) |
| **Broadcast Hash Join** | Replicates a small dimension table (`< 100MB`) to every distributed worker node; zero shuffle of the billion-row fact table! | `O(N)` local | Huge Fact (`1B` rows) joined to small Dimension (`< 100MB`) in Spark/Snowflake/BigQuery |
| **Sort-Merge Join** | Sorts both inputs on the join key (or reads pre-sorted indexes) and walks both streams in lockstep | `O(N log N)` or `O(N + M)` if pre-sorted | Massive table-to-table joins that exceed hash-table RAM |
| **Nested Loop Join** | For every outer row, scans or index-probes the inner table | `O(N * M)` (or `O(N log M)` with index) | Tiny tables or **non-equi** joins (`BETWEEN`, `<`). **Catastrophic if inner lacks index!** |

## Reading `EXPLAIN` / `EXPLAIN ANALYZE` Bottom-Up

Execution plans form trees where **data flows upward** from table scans at the bottom/leaves to the final `PROJECTION`/`ORDER BY` at the root:

```diagram title="Reading EXPLAIN ANALYZE Bottom-Up (Data Flows Upward)"
PROJECTION / HASH_GROUP_BY             ◀── 4. Check rows & spill
   ▲
HASH_JOIN (orders.cust_id = c.cust_id) ◀── 3. Watch for M:N fan-out!
   ├── Probe: SEQ_SCAN orders          ◀── 1. Check filter pushdown
   └── Build: SEQ_SCAN customers       ◀── 2. Smaller side = Build!
```

When auditing an `EXPLAIN ANALYZE` output, scan bottom-up for these **4 classic red flags**:
1. **Huge Estimated vs. Actual Row Mismatch (`est=10, actual=50,000,000`):** Stale table statistics (`ANALYZE table`) tricked the planner into putting the 50M-row table on the **Build** side of a Hash Join (causing Out-Of-Memory/disk spill) or picking a `NESTED_LOOP_JOIN`!
2. **Row Count Explodes Across a Join:** Input tables had `100k` and `200k` rows, yet `HASH_JOIN` outputs `1.4M` rows—you just hit an accidental **fan-out / chasm trap**.
3. **`SEQ_SCAN` Reading 100% of Files/Partitions:** A non-sargable filter (`DATE_TRUNC('day', ts) = ...`) disabled partition pruning and Parquet/Iceberg min/max zone maps.
4. **Disk Spill / Single Straggler Worker (`99/100` tasks finish in 2s, task #100 takes 12m):** **Data skew**—millions of rows share `NULL`, `-1`, or a bot ID, hashing onto one worker node!

## Fan-Out & Chasm Traps Explained (`1:N` Joined to `1:N`)

A **Fan-Out Trap** occurs when joining a parent (`orders`) to a `1:N` child (`order_items`) and then summing a parent-level column (`orders.amount`). A **Chasm Trap** occurs when joining a parent (`orders`) simultaneously to **two** independent `1:N` children (`order_items` AND `payments`):

```diagram title="Why Joining Two 1:N Children Causes a Chasm Trap"
Order 101 (amount = 250.0):
  ├── order_items: 2 rows (SKU-A, SKU-B)
  └── payments:    2 rows (card 200, gift_card 50)

Naive 3-way JOIN (orders ⋈ order_items ⋈ payments):
  Produces 2 x 2 = 4 rows for Order 101!
  SUM(orders.amount)    = 4 x 250 = 1000.0  (WRONG! Actual = 250.0)
  SUM(payments.paid)    = 2 x 250 =  500.0  (WRONG! Actual = 250.0)

Fix: Pre-aggregate each 1:N branch to order_id in CTEs BEFORE joining!
```

Every table in a `JOIN` should ideally be **`1:1`** or **`N:1`** relative to your target output grain. Whenever you must combine two `1:N` branches, **aggregate each child independently to the parent key in separate CTEs first**, then `LEFT JOIN` those `1:1` CTEs!

## Worked Examples

**Example 1: Basic — inspecting a query plan with `EXPLAIN` (`orders_basic`)**

*(Uses preloaded table(s) `orders`, `customers` — click **View Setup** to inspect the full input data.)*

Run `EXPLAIN` on a filtered aggregation join in `orders_basic` to inspect scan pushdown and join choices:

```sql runnable="sql" dataset="orders_basic"
EXPLAIN
SELECT c.customer_name, SUM(o.amount) AS total_spend
FROM orders o
JOIN customers c ON c.customer_id = o.customer_id
WHERE o.status = 'completed'
GROUP BY c.customer_name;
```

**Step-by-step trace:**
1. Notice `EXPLAIN` does **not** return customer rows—it outputs the physical operator plan (`physical_plan`).
2. Reading **bottom-up**, look at the leaf scan on `orders`: the optimizer pushed `status = 'completed'` straight down into the scan operator (`Filters: status='completed'`) *before* the join, dropping cancelled/pending orders early.
3. Next up, `HASH_JOIN` combines the filtered `orders` rows with `customers` on `customer_id = customer_id`, feeding cleanly into `HASH_GROUP_BY` (`c.customer_name`) and final `PROJECTION`. In production, replacing `EXPLAIN` with `EXPLAIN ANALYZE` prints actual row counts and milliseconds at every arrow!

**Example 2: Practical pipeline case — sargable half-open timestamp bounds (`events_stream`)**

*(Uses preloaded table `events` — click **View Setup** to inspect the full input data.)*

Suppose `events` is partitioned by `event_date` and sorted/clustered by `event_ts`. Filter events on `'2025-01-01'` between `09:00` and `09:30` using sargable raw column comparisons:

```sql runnable="sql" dataset="events_stream"
-- Sargable: pushes clean range directly to storage zone maps & partitions
SELECT event_id, user_id, event_ts
FROM events
WHERE event_date = DATE '2025-01-01'
  AND event_ts >= TIMESTAMP '2025-01-01 09:00:00'
  AND event_ts < TIMESTAMP '2025-01-01 09:30:00'
ORDER BY event_ts;
```

**Expected Output:**

| `event_id` | `user_id` | `event_ts` |
|---|---|---|
| `e1` | `1` | `2025-01-01 09:00:00` |
| `e2` | `1` | `2025-01-01 09:10:00` |

**Step-by-step trace:**
1. `event_date = DATE '2025-01-01'` allows **partition pruning** (skipping `Jan 02..Jan 05` files completely without reading a single byte).
2. `event_ts >= TIMESTAMP '2025-01-01 09:00:00' AND event_ts < TIMESTAMP '2025-01-01 09:30:00'` uses bare `event_ts` comparisons—enabling **zone-map (min/max) pruning** inside `Jan 01` row groups (`e3` at `09:50:00` is excluded cleanly, whereas `e7`/`e8` at `08:00` fall below `09:00`).
3. Contrast this with `WHERE STRFTIME(event_ts, '%Y-%m-%d %H') = '2025-01-01 09'`: wrapping `event_ts` in `STRFTIME` hides min/max bounds from storage metadata and forces a full scan!

**Example 3: Edge case — resolving skewed join keys and chasm traps in `orders_basic`**

Consider two massive edge cases you will hit in distributed SQL interviews and production pipelines:
1. **Resolving a Chasm Trap in `orders_basic`:** In `orders_basic`, Order `101` (`$250`) has `2` rows in `order_items` (`2*100 + 1*50 = 250`) and `2` rows in `payments` (`200 + 50 = 250`). A naive `orders JOIN order_items JOIN payments` produces `2 * 2 = 4` rows—doubling `payments.paid_amount` to `$500` and quadrupling `orders.amount` to `$1,000`! Always pre-aggregate `items_by_order` and `payments_by_order` in separate CTEs before joining back to `orders`.
2. **Resolving Skewed `NULL` / Sentinel Join Keys:** If `fact_clicks` has `2B` rows and `500M` have `user_id IS NULL` (or `-1` guest ID), a distributed `HASH_JOIN` hashes all `500M` rows onto **one** worker node, spilling 80GB to disk! For `INNER JOIN`, filter `WHERE user_id IS NOT NULL` before joining (since `NULL` never matches anyway!). For `LEFT JOIN` with a hot sentinel like `-1`, split the `-1` rows into a separate `UNION ALL` branch (no join needed!) or **salt** hot keys across `0..K-1` buckets!

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Running only `EXPLAIN` (estimated plan) when diagnosing a slow query in production—if table statistics are stale, `EXPLAIN` happily shows `est=12 rows` while the real execution processes `120M` rows in a `NESTED_LOOP_JOIN`!
- ✅ **Right:** Use `EXPLAIN ANALYZE` (in staging or on representative slices) to compare **estimated vs. actual** rows, pinpoint unexpected `NESTED_LOOP_JOIN`s or disk spills, and run `ANALYZE table` when stats drift.

- ❌ **Wrong:** Joining two `1:N` child tables directly (`orders JOIN order_items JOIN payments`) and summing measures from either table without realizing the Cartesian `M * N` fan-out!
- ✅ **Right:** Pre-aggregate each `1:N` branch (`items_by_order`, `payments_by_order`) down to strict `order_id` grain in separate CTEs before joining `1:1` onto `orders`.

- ❌ **Wrong:** Writing non-sargable predicates on partitioned/clustered timestamp columns (`WHERE DATE(event_ts) = '2025-01-01'`) or forgetting to filter `WHERE join_key IS NOT NULL` on skewed `INNER JOIN`s.
- ✅ **Right:** Use sargable half-open intervals (`event_ts >= '2025-01-01' AND event_ts < '2025-01-02'`) plus explicit partition columns (`AND event_date = ...`), and pre-filter/split skewed `NULL` or sentinel join keys.

- ❌ **Wrong:** Using `SELECT DISTINCT` as a band-aid to "fix" a fan-out join when you actually wanted to sum metrics (`SUM` after `DISTINCT` only hides duplicate text rows—or worse, deduplicates two *legitimately equal* `$50` payments!).
- ✅ **Right:** Fix the join grain structurally via pre-aggregation CTEs or `EXISTS` semi-joins instead of masking bad joins with `DISTINCT`.

## When to Use & Comparisons

| `EXPLAIN ANALYZE` Symptom | Root Cause | Exact Fix |
|---|---|---|
| **`NESTED_LOOP_JOIN`** on millions of rows | Non-equi join (`BETWEEN`) or huge est/actual row error | Run `ANALYZE` stats; rewrite non-equi lookup using range window / equi-join |
| **`HASH_JOIN` builds hash table on the bigger table** | Stale table statistics or bad CTE cardinality guess | Run `ANALYZE table` or reorder/hint smaller table on build side |
| **`SEQ_SCAN` reads 100% of partitions/files** | Non-sargable filter (`FUNC(col) = val`) or missing partition filter | Rewrite as `col >= a AND col < b` + add partition key filter |
| **99 tasks finish fast; 1 task spills GBs to disk** | Join key skew (`NULL`, `-1`, bot account) | Filter `IS NOT NULL` for `INNER JOIN`; split/salt hot keys for `LEFT JOIN` |
| **Row count & `SUM()` jump unexpectedly after `JOIN`** | `M:N` fan-out or chasm trap (`1:N` x `1:N`) | Aggregate each `1:N` table to parent grain in CTEs *before* joining |

**Rule of thumb:** Always validate join **grain** first (row counts before vs. after `JOIN`), then inspect `EXPLAIN ANALYZE` bottom-up for scan pruning, join algorithm choice, and single-node memory spills.

## Key Takeaways

- `EXPLAIN` prints the optimizer's *estimated* plan; `EXPLAIN ANALYZE` runs the query and exposes *actual* rows, timings, and disk spills.
- Read plans **bottom-up**: verify filter pushdown and partition pruning at scans, ensure smaller tables sit on the **Build** side of Hash Joins, and watch for accidental **Nested Loop Joins**.
- **Fan-out / Chasm traps** happen when joining two `1:N` tables simultaneously—always pre-aggregate each child branch to the parent grain in CTEs first.
- Keep `WHERE` predicates **sargable** (`>= start AND < end`) so storage zone maps and partition pruning skip irrelevant data.
- Defeat **join skew** by filtering `NULL` keys before `INNER JOIN`s and splitting or salting hot sentinel keys.
