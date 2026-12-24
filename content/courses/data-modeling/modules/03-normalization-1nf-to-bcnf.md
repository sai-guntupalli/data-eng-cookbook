---
id: dm-normalization-1nf-to-bcnf
moduleId: mod-2
order: 1
title: 1NF, 2NF, 3NF & BCNF — Why Normalization Stops Update Anomalies
estimatedMinutes: 15
tags: [Normalization, 1NF, 2NF, 3NF, BCNF, Update Anomalies]
---

## Eliminating Redundant Facts and Mutation Anomalies via Normalization

### Functional Dependencies and Single-Place Truth

Imagine an operations team tracking sales in a single flat spreadsheet where every order row repeats the customer's full name, shipping city, and a comma-separated list of SKUs.

When customer `Ava Lin` moves from Seattle to Portland, someone updates two recent rows and misses a third—leaving the database contradicting itself about where Ava actually lives.

**Normalization** is a formal progression of schema rules (**1NF → 2NF → 3NF → BCNF**) grounded in **functional dependencies** (`X → Y`, meaning "knowing `X` uniquely determines `Y`"). Its sole goal is to ensure that every independent business fact lives in **exactly one canonical place**.

### Insert, Update, and Delete Anomalies Prevented

By eliminating duplicate non-key attributes, normalization structurally prevents three notorious data-corruption bugs known as **anomalies**:

1. **Insert Anomaly:** You cannot record a brand-new product (`SKU-C`) or customer (`C-3`) until an order exists to host their row.
2. **Update Anomaly:** Changing one customer's city requires hunting down and rewriting thousands of historical order rows; missing even one row corrupts truth.
3. **Delete Anomaly:** Canceling and deleting Ben Cruz's only order (`O-3`) accidentally erases Ben's entire customer record from the company database.

## The Normalization Ladder and Functional Dependencies

A **functional dependency** `X → Y` holds when every value of attribute(s) `X` corresponds to at most one value of `Y`. For example, `customer_id → customer_city` means each customer has one current city; knowing `customer_id` determines `customer_city`. Each normal form removes a progressively subtler form of redundant dependency:

```diagram title="Normalization Ladder: 1NF -> 2NF -> 3NF -> BCNF"
[Raw Flat Table]
   │  Eliminate repeating groups & comma lists (atomic cells)
   ▼
[1NF] Atomic cell values, unique rows, defined primary key
   │  Remove partial dependencies (col depends on PART of PK)
   ▼
[2NF] Every non-key col depends on the WHOLE primary key
   │  Remove transitive dependencies (PK -> A -> B)
   ▼
[3NF] Every non-key col depends ONLY on key ("nothing but")
   │  Remove non-superkey determinants on candidate keys
   ▼
[BCNF] For every non-trivial X -> Y, X is a superkey
```

## First and Second Normal Forms (1NF & 2NF)

- **First Normal Form (1NF):** Every column must contain a single **atomic** (indivisible) scalar value, there must be no repeating column groups (`sku_1, sku_2, sku_3`), and every row must be uniquely identifiable by a primary key. Notice that storing `'SKU-A,SKU-B'` in one cell violates 1NF—you cannot enforce a foreign key to `products` or count units sold per SKU with standard relational joins.
- **Second Normal Form (2NF):** The table must already be in 1NF, *and* every non-key attribute must depend on the **entire** primary key, never on just a subset of a composite primary key (**no partial dependencies**). Suppose `order_items` has composite primary key `(order_id, sku)` and also stores `product_name` and `order_date`. Because `sku → product_name` uses only half the key and `order_id → order_date` uses the other half, both violate 2NF. Moving `product_name` to `products(sku)` and `order_date` to `orders(order_id)` brings the schema to 2NF. (Any 1NF table with a single-column primary key is automatically in 2NF!)

## Third Normal Form (3NF) and Boyce-Codd Normal Form (BCNF)

- **Third Normal Form (3NF):** The table must be in 2NF, *and* no non-key attribute may depend on another non-key attribute (**no transitive dependencies**). If `orders(order_id, customer_id, customer_city)` has `order_id → customer_id` and `customer_id → customer_city`, then `customer_city` depends transitively on `order_id` via `customer_id`. Moving `customer_city` into `customers(customer_id)` eliminates the update, insert, and delete anomalies.
- **Boyce-Codd Normal Form (BCNF):** A slightly stricter refinement of 3NF: for *every* non-trivial functional dependency `X → Y`, `X` must be a **superkey** (a column or set of columns that uniquely identifies a whole row). Standard 3NF permits `X → Y` if `Y` is a *prime attribute* (part of a candidate key), which still leaves a narrow anomaly when a table has overlapping multi-column candidate keys.

| Normal Form | Formal Rule | Plain-English Test | Anomaly Stopped |
| :--- | :--- | :--- | :--- |
| **1NF** | Atomic domains, no repeating groups | One value per cell; unique rows | Unparseable lists, fixed `item_1..item_3` limits |
| **2NF** | 1NF + no partial PK dependencies | Depends on **the whole key** | Duplicating `product_name` across order lines |
| **3NF** | 2NF + no transitive non-key dependencies | Depends on **nothing but the key** | Repeating `customer_city` on every order |
| **BCNF** | Every determinant `X` in `X → Y` is a superkey | Every arrow starts from a unique row key | Overlapping candidate-key update anomalies |

## Lossless Decomposition Check

Whenever you split a table `R` into `R1` and `R2` to reach 3NF or BCNF, the split must be **lossless**: joining `R1` and `R2` back together on their shared column(s) must reproduce the exact original rows without inventing spurious combinations.

> **Key Idea:** Mathematically, a decomposition is lossless if the shared column(s) `(R1 ∩ R2)` form a superkey of either `R1` or `R2` (for example, `customer_id` is the PK of `oltp_customers`).

## Worked Examples

Inspect `raw_order_sheet` alongside the normalized tables (`oltp_customers`, `oltp_orders`, `oltp_order_items`, `oltp_products`) in `oltp_orders`.

| Table | Rows in `oltp_orders` Dataset | Normal Form |
| :--- | :--- | :--- |
| `raw_order_sheet` | `O-1` (`C-1`, `Ava Lin`, `Seattle`, `'SKU-A,SKU-B'`, `180.0`), `O-2` (`C-1`, `Ava Lin`, `Seattle`, `'SKU-B'`, `80.0`), `O-3` (`C-2`, `Ben Cruz`, `Austin`, `'SKU-A'`, `50.0`) | Unnormalized (violates 1NF & 3NF) |
| `oltp_customers` | `C-1` (`Ava Lin`, `Seattle`, `PRO`), `C-2` (`Ben Cruz`, `Austin`, `FREE`), `C-3` (`Cara Wu`, `Denver`, `ENT`) | 3NF / BCNF |
| `oltp_orders` | `O-1`, `O-2`, `O-3` | 3NF / BCNF |
| `oltp_order_items` | `4` atomic lines keyed by `(order_id, line_num)` | 3NF / BCNF |

**Example 1: Diagnosing 1NF & 3NF Violations in Raw Data**

*(Uses preloaded table `raw_order_sheet` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="oltp_orders"
SELECT
  order_id,
  customer_id,
  customer_name,
  customer_city,
  sku_list,
  order_total_usd
FROM raw_order_sheet
ORDER BY order_id;
```

**Expected Output:**

| `order_id` | `customer_id` | `customer_name` | `customer_city` | `sku_list` | `order_total_usd` |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `O-1` | `C-1` | `Ava Lin` | `Seattle` | `SKU-A,SKU-B` | `180.0` |
| `O-2` | `C-1` | `Ava Lin` | `Seattle` | `SKU-B` | `80.0` |
| `O-3` | `C-2` | `Ben Cruz` | `Austin` | `SKU-A` | `50.0` |

**Step-by-step trace:**
1. **1NF failure:** Row `O-1` stores `'SKU-A,SKU-B'` inside `sku_list`. You cannot join `sku_list` to `oltp_products.sku` or ask *"how many units of `SKU-A` sold?"* without fragile string splitting, and per-SKU quantities are completely lost.
2. **3NF failure (Update anomaly):** Both `O-1` and `O-2` store `customer_id = 'C-1'` alongside `'Ava Lin'` and `'Seattle'`. Because `order_id → customer_id → (customer_name, customer_city)`, moving Ava to Portland forces updating two rows—and if `O-1` is missed, the table contradicts itself.
3. **Insert & Delete anomalies:** Customer `C-3` (`Cara Wu`, `Denver`) cannot exist in `raw_order_sheet` because she has placed zero orders (insert anomaly). Deleting `O-3` erases `Ben Cruz` and `Austin` completely (delete anomaly).

**Example 2: Querying the Normalized 3NF Decomposition**

When decomposed into `oltp_customers`, `oltp_orders`, `oltp_order_items`, and `oltp_products`, every fact lives once and joins losslessly:

*(Uses preloaded table(s) `oltp_orders`, `oltp_customers`, `oltp_order_items`, `oltp_products` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="oltp_orders"
SELECT
  o.order_id,
  c.customer_name,
  c.city,
  STRING_AGG(p.sku, ',' ORDER BY i.line_num) AS skus,
  SUM(i.qty * i.unit_price_usd) AS order_total_usd
FROM oltp_orders o
JOIN oltp_customers c ON o.customer_id = c.customer_id
JOIN oltp_order_items i ON o.order_id = i.order_id
JOIN oltp_products p ON i.sku = p.sku
GROUP BY o.order_id, c.customer_name, c.city
ORDER BY o.order_id;
```

**Expected Output:**

| `order_id` | `customer_name` | `city` | `skus` | `order_total_usd` |
| :--- | :--- | :--- | :--- | :--- |
| `O-1` | `Ava Lin` | `Seattle` | `SKU-A,SKU-B` | `180.0` |
| `O-2` | `Ava Lin` | `Seattle` | `SKU-B` | `80.0` |
| `O-3` | `Ben Cruz` | `Austin` | `SKU-A` | `50.0` |

**Step-by-step trace:**
1. Each `oltp_orders` row joins `oltp_customers` on `customer_id` (`N:1`), reading `Ava Lin` and `Seattle` from `C-1`'s single authoritative row. Updating `C-1` once updates every order view immediately.
2. Joining `oltp_order_items` resolves `O-1` into its two atomic lines (`line_num = 1` and `2`), and `oltp_products` attaches product attributes on `sku`.
3. `GROUP BY o.order_id, c.customer_name, c.city` re-assembles the presentation string `'SKU-A,SKU-B'` deterministically via `STRING_AGG(..., ORDER BY i.line_num)` and sums exact line revenue (`$180.0`). Storage stays 3NF while reporting gets any display layout needed.

**Example 3: The BCNF Edge Case (Overlapping Candidate Keys)**

Consider a university table `course_assignments(student_id, subject, instructor)` with two business rules: (1) each student has one instructor per subject (`(student_id, subject) → instructor`), and (2) each instructor teaches *only one* subject (`instructor → subject`). Candidate keys are `(student_id, subject)` and `(student_id, instructor)`.

- **Why it passes 3NF:** In `instructor → subject`, `subject` is part of a candidate key (a prime attribute), so 3NF allows it.
- **Why it fails BCNF:** `instructor` is *not* a superkey (multiple students have the same instructor). If Prof. Lee switches from `Math` to `Physics`—or if Prof. Lee's only student drops out—you hit an update or delete anomaly!
- **BCNF Fix:** Split into `instructor_subjects(instructor [PK], subject)` and `enrollments(student_id, instructor [PK])`. Both tables now have superkey determinants only, eliminating every anomaly.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Believing that adding an auto-increment `row_id` surrogate primary key automatically puts a messy table into 2NF or 3NF. Adding `row_id` to `raw_order_sheet` still leaves `customer_id → customer_city` intact, preserving the exact same update anomaly.
- ✅ **Right:** Check functional dependencies among *all* non-key attributes (`A → B`) regardless of primary key style, and extract dependent entities (`customers`) into their own tables.
- ❌ **Wrong:** Over-normalizing analytical data warehouses to 4NF/5NF, forcing BI analysts to write 14-table joins for simple regional sales summaries.
- ✅ **Right:** Normalize **OLTP** transactional databases to **3NF/BCNF** for safe writes, then intentionally denormalize dimension tables (`2NF` flat dimensions in a **Star Schema**) for fast OLAP analytics.
- ❌ **Wrong:** Splitting a table without verifying a **lossless join** (for example, decomposing `(student_id, subject, instructor)` into `(student_id, subject)` and `(subject, instructor)` when multiple instructors teach the same subject). Joining back on `subject` creates false student-instructor pairs!
- ✅ **Right:** Always verify that the shared column(s) between decomposed tables form a candidate/primary key on at least one of the two resulting tables.
- ❌ **Wrong:** Storing `order_total_usd` alongside `order_items` without transaction-level reconciliation, letting refunds or quantity edits leave the cached total stale.
- ✅ **Right:** Compute derived totals from atomic 3NF line items (or maintain them strictly inside atomic DB transactions/materialized views).

## When to Use & Comparisons

| Target System / Layer | Recommended Normal Form | Reason |
| :--- | :--- | :--- |
| **OLTP App Database (Postgres / MySQL)** | **3NF / BCNF** | Zero update anomalies, compact row locks, strong FK integrity |
| **Bronze / Raw Ingestion Layer** | **Unnormalized / Raw JSON** | Captures exact upstream payloads faithfully before schema evolution |
| **Data Vault 2.0 (Raw Vault)** | **Ensemble (Hub/Link/Sat)** | Splits business keys from history for parallel insert-only ingestion |
| **OLAP Analytical Marts (Star Schema)** | **Denormalized Dimensions (2NF) + Atomic Facts (3NF)** | Eliminates multi-hop dimension joins during multi-TB columnar scans |

**Rule of thumb:** Normalize until it hurts, then denormalize only where measurements prove read latency demands it. In OLTP, default strictly to 3NF/BCNF. In OLAP, keep **fact tables** normalized to their atomic grain + foreign keys, and flatten **dimension tables** one level to remove snowflake hops.

## Key Takeaways

- Remember 3NF with the classic engineering test: every non-key attribute must depend on **"the key (1NF), the whole key (2NF), and nothing but the key (3NF)"**.
- Normalization eliminates **insert**, **update**, and **delete anomalies** by giving every independent fact one authoritative table.
- **1NF** bans comma-packed lists and repeating column groups; **2NF** removes partial dependencies on composite keys; **3NF** removes transitive dependencies (`PK → A → B`).
- **BCNF** closes the rare 3NF loophole where a non-superkey column determines part of an overlapping candidate key.
- Always verify decompositions are **lossless** by ensuring the join column is a superkey of at least one split table.
