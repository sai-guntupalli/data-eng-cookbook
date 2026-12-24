---
id: dm-entities-attributes-er-diagrams
moduleId: mod-1
order: 1
title: Entities, Attributes, Relationships, Cardinality & ER Diagrams
estimatedMinutes: 14
tags: [ER Diagrams, Entities, Attributes, Cardinality, Crow's Foot]
---

## Translating Business Rules into Entity-Relationship Blueprints

### Entities, Attributes, and Cardinality Rules

Before writing a single `CREATE TABLE` statement, every engineering team needs a shared, unambiguous map of what the business tracks and how those pieces connect. **Entity-Relationship (ER) modeling** is that blueprint.

At its simplest, ER modeling translates messy spoken requirements—*"customers place orders that contain one or more products, and each order can ship in multiple boxes"*—into precise nouns (entities), properties (attributes), and connection rules (relationships and cardinality).

### Cost of Misread Cardinality in Production

In production data engineering, misreading a single relationship boundary causes some of the hardest bugs to unwind. Imagine an engineer who hears *"an order gets shipped to a customer"* and assumes a `1:1` link between `Order` and `Shipment`, placing `tracking_number` and `shipping_cost` directly on the `orders` table.

> **Watch Out:** Six months later, fulfillment splits heavy orders across two warehouses: the application database either overwrites the first tracking number or clones the order row, doubling reported revenue on executive dashboards.

### Role in the End-to-End Schema Lifecycle

End-to-end, ER modeling sits at the very start of the schema lifecycle:

- **Discovery:** Sketch an ER diagram with stakeholders to stress-test edge cases before coding.
- **Schema Translation:** Convert it into normalized operational tables or dimensional star schemas.
- **Pipeline Testing:** Use those verified cardinality rules to write automated uniqueness and foreign-key tests.

## Strong Entities, Weak Entities, and Subtypes

An **entity** is a distinct, identifiable object, actor, or event about which the business stores data—such as `Customer`, `Product`, `Order`, or `Warehouse`. Each concrete occurrence (for example, customer `C-1`, Ava Lin) is an **entity instance**, which maps physically to one row in a table.

Not all entities can stand on their own. Understanding entity strength tells you how primary keys must be constructed:

- **Strong (Independent) Entity:** Uniquely identified by its own primary key without borrowing identity from another table. `Customer` (`customer_id`) and `Product` (`sku`) are strong entities; a product exists in your catalog even if nobody has ordered it yet.
- **Weak (Dependent) Entity:** Cannot be uniquely identified by its own attributes alone and has no business meaning without a parent entity. `OrderItem` has a `line_num` (`1, 2, 3`), which repeats across every order. Its primary key is therefore a composite key `(order_id, line_num)` combining the parent's foreign key with a local discriminator.
- **Subtype / Supertype Entities:** When a general entity like `Payment` has shared fields (`payment_id`, `amount_usd`, `paid_at`) alongside specialized fields (`card_last4` for credit cards vs. `iban` for bank wires), you model a supertype connected to mutually exclusive subtypes.

## Attribute Taxonomy: Keys, Composite, Multi-Valued & Derived

**Attributes** are the properties that describe an entity. Treating every property as a plain string or number hides structural traps that surface later as parsing errors or stale totals:

- **Key vs. Non-Key Attributes:** A **candidate key** is any minimal set of attributes that uniquely identifies an instance (`customer_id` or `email`). You designate one as the **primary key (PK)** and enforce uniqueness on the others.
- **Simple vs. Composite Attributes:** A simple attribute cannot be divided meaningfully (`qty`), whereas a composite attribute bundles sub-parts (`full_address` = `street`, `city`, `postal_code`, `country`). Split composite attributes whenever queries need to filter or group by a sub-part such as `city`.
- **Single-Valued vs. Multi-Valued Attributes:** A single-valued attribute holds at most one value per instance (`order_date`). A multi-valued attribute (such as multiple `sku` items on one order) *cannot* live inside a single column (`'SKU-A,SKU-B'`); it must be promoted into a child or junction entity.
- **Stored vs. Derived Attributes:** `unit_price_usd` and `qty` are stored attributes; `line_total_usd = qty * unit_price_usd` is derived. In operational tables, avoid storing redundant derived header sums like `order_total_usd` unless you guard them inside atomic database transactions, because partial updates leave them out of sync.

## Relationships, Degree, and Crow's Foot Cardinality

A **relationship** expresses a business verb connecting entities (`Customer` *places* `Order`). Most enterprise models use **binary** relationships (degree 2, between two entities), alongside occasional **unary/recursive** relationships (`Employee` *reports to* `Employee`) and **ternary** relationships (`Supplier` *ships* `Part` *to* `Warehouse`).

Every end of a relationship carries two cardinality constraints in **Crow's Foot notation**: the **minimum participation** (optional `0` drawn as a circle `o`, vs. mandatory `1` drawn as a perpendicular bar `|`) and the **maximum participation** (one `|`, vs. many `<` crow's foot).

```diagram title="Crow's Foot Cardinality & Participation Notation"
[Customer] ||──────────o< [Order]
           1..1            0..N  (Customer places 0 or many Orders)

[Order]    ||──────────|< [OrderItem]
           1..1            1..N  (Order has 1 or many OrderItems)

[Order]    >o──────────o< [Product]  ──▶ Resolve via [OrderItem]
           0..N            0..N          (Associative / Junction)

[Employee] |o──────────o< [Employee] (Recursive: 1 manager -> 0..N)
```

| Notation | Minimum / Maximum | Real-World Example | Physical SQL Implementation |
| :--- | :--- | :--- | :--- |
| `\|\|──\|\|` (`1:1`) | Mandatory one to mandatory one | Order ↔ Fiscal Receipt (in strict jurisdictions) | Single table, or child table with `PK = FK` (`UNIQUE`) |
| `\|\|──o\|` (`1:0..1`) | Mandatory one to optional one | User ↔ Verified Seller Profile | Nullable `UNIQUE` FK or separate extension table |
| `\|\|──o<` (`1:0..N`) | Mandatory one to optional many | Customer → Orders (new users have 0 orders) | `NOT NULL` FK `customer_id` on `orders` |
| `\|\|──\|<` (`1:1..N`) | Mandatory one to mandatory many | Order → OrderItems (no empty orders allowed) | `NOT NULL` FK on `order_items` + app transaction check |
| `>o──o<` (`M:N`) | Optional many to optional many | Orders ↔ Products | Dedicated junction table (`order_items`) with two FKs |

## Resolving Many-to-Many (M:N) Relationships

Relational tables are two-dimensional grids: a single row in `orders` can hold only one scalar `sku` column value.

Whenever business analysis uncovers an `M:N` relationship—one order contains multiple products, and one product appears on multiple orders—you **always** resolve it by introducing an **associative (junction) entity** in the middle, transforming `Order >o──o< Product` into `Order ||──|< OrderItem >|──o| Product`.

Crucially, an associative entity is not just a pair of foreign keys `(order_id, sku)`. It is the *only* structurally correct home for **relationship-level attributes**—facts that belong neither to the order header alone nor to the catalog product alone.

- **`qty`:** Describes how many units of *that* product appeared on *that* order.
- **`unit_price_usd`:** Records the exact price paid at checkout before future catalog price changes overwrite `products.list_price_usd`.

## Worked Examples

Inspect the `oltp_orders` schema, which models four clean tables:

| Table | Role | Key Columns | Sample Rows |
| :--- | :--- | :--- | :--- |
| `oltp_customers` | Strong entity | `customer_id` (PK) | `C-1` (`Ava Lin`), `C-2` (`Ben Cruz`), `C-3` (`Cara Wu`) |
| `oltp_products` | Strong entity | `sku` (PK) | `SKU-A` (`$50`), `SKU-B` (`$80`), `SKU-C` (`$300`) |
| `oltp_orders` | Child of Customer (`1:N`) | `order_id` (PK), `customer_id` (FK) | `O-1` (`C-1`), `O-2` (`C-1`), `O-3` (`C-2`) |
| `oltp_order_items` | Associative / Weak entity | `(order_id, line_num)` (PK), `sku` (FK) | `O-1` line 1 (`SKU-A`, qty 2), `O-1` line 2 (`SKU-B`, qty 1), `O-2` line 1 (`SKU-B`, qty 1), `O-3` line 1 (`SKU-A`, qty 1) |

**Example 1: Navigating Optional 1:N Cardinality (`Customer` → `Order`)**

Because a newly registered customer may have zero orders (`0..N`), querying customer order counts requires a `LEFT JOIN` and counting the *child primary key* (`COUNT(o.order_id)`), never `COUNT(*)`.

*(Uses preloaded tables `oltp_customers` and `oltp_orders` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="oltp_orders"
SELECT
  c.customer_id,
  c.customer_name,
  COUNT(o.order_id) AS order_count
FROM oltp_customers c
LEFT JOIN oltp_orders o
  ON c.customer_id = o.customer_id
GROUP BY c.customer_id, c.customer_name
ORDER BY c.customer_id;
```

**Expected Output:**

| `customer_id` | `customer_name` | `order_count` |
| :--- | :--- | :--- |
| `C-1` | `Ava Lin` | `2` |
| `C-2` | `Ben Cruz` | `1` |
| `C-3` | `Cara Wu` | `0` |

**Step-by-step trace:**
1. `FROM oltp_customers c LEFT JOIN oltp_orders o ON c.customer_id = o.customer_id` preserves all three customer rows from the `1` side before grouping.
2. For `C-1`, the join matches two rows in `oltp_orders` (`O-1` and `O-2`). `COUNT(o.order_id)` sees two non-null values and returns `2`.
3. For `C-2`, the join matches one row (`O-3`), returning `1`.
4. For `C-3` (`Cara Wu`), no matching row exists in `oltp_orders`, so `LEFT JOIN` produces one row with `o.order_id = NULL`. Because SQL `COUNT(column)` ignores `NULL`s (whereas `COUNT(*)` counts rows including `NULL`-extended ones), `COUNT(o.order_id)` accurately returns `0`—honoring the optional `0..N` cardinality.

**Example 2: Resolving M:N (`Order` ↔ `Product`) via `oltp_order_items`**

Querying through the junction table joins `oltp_orders` (`1`) → `oltp_order_items` (`N`) → `oltp_products` (`1`), preserving exact line-level quantities and checkout prices.

*(Uses preloaded tables `oltp_orders`, `oltp_order_items`, and `oltp_products` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="oltp_orders"
SELECT
  o.order_id,
  p.product_name,
  i.qty,
  i.qty * i.unit_price_usd AS line_total_usd
FROM oltp_orders o
JOIN oltp_order_items i ON o.order_id = i.order_id
JOIN oltp_products p ON i.sku = p.sku
ORDER BY o.order_id, i.line_num;
```

**Expected Output:**

| `order_id` | `product_name` | `qty` | `line_total_usd` |
| :--- | :--- | :--- | :--- |
| `O-1` | `USB-C Hub` | `2` | `100.0` |
| `O-1` | `Mech Keyboard` | `1` | `80.0` |
| `O-2` | `Mech Keyboard` | `1` | `80.0` |
| `O-3` | `USB-C Hub` | `1` | `50.0` |

**Step-by-step trace:**
1. `oltp_orders` joins `oltp_order_items` on `order_id`: `O-1` expands into two rows (`line_num = 1` for `SKU-A`, `line_num = 2` for `SKU-B`), while `O-2` and `O-3` stay one row each.
2. Joining `oltp_products` on `i.sku = p.sku` is an `N:1` lookup (each item points to at most one product), so no extra row multiplication happens—only descriptive `product_name` is attached.
3. Multiplying `i.qty * i.unit_price_usd` uses the price stored on the associative entity `oltp_order_items` (`2 * 50.0 = 100.0`). Even if `oltp_products.list_price_usd` rises to `$65` next month, historical line totals on `O-1` remain `$100.0`.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Packing multiple child IDs into a delimited column (`sku_list = 'SKU-A,SKU-B'`) inside `orders` to avoid building a junction table. Foreign keys cannot enforce referential integrity on substrings, indexes cannot accelerate SKU lookups, and per-SKU quantity or price attributes have nowhere to live.
- ✅ **Right:** Resolve every `M:N` link with a dedicated associative table (`oltp_order_items`) keyed by `(order_id, line_num)` or `(order_id, sku)` that holds relationship-specific attributes (`qty`, `unit_price_usd`).
- ❌ **Wrong:** Placing the foreign key on the `1` side of a `1:N` relationship (putting `order_id` inside `customers`). Doing so limits every customer to a single order or forces duplicating the customer row for every new purchase.
- ✅ **Right:** Always place the foreign key (`customer_id`) on the **child (`N`)** table referencing the **parent (`1`)** primary key.
- ❌ **Wrong:** Using `COUNT(*)` after a `LEFT JOIN` when summarizing optional `0..N` relationships (`SELECT c.customer_id, COUNT(*) ... LEFT JOIN oltp_orders`). Customers with zero orders have one `NULL`-padded joined row, causing `COUNT(*)` to falsely report `1` order instead of `0`.
- ✅ **Right:** Count the non-nullable child key (`COUNT(o.order_id)`) so `NULL`-padded rows contribute `0` to the aggregate.
- ❌ **Wrong:** Storing current `list_price_usd` only on `products` and omitting `unit_price_usd` from `order_items`. Whenever merchandising runs a weekend discount or raises prices next quarter, every historical order total silently changes.
- ✅ **Right:** Snapshot transaction-time attributes (`unit_price_usd`, `discount_usd`, `tax_rate`) directly onto the associative `order_items` entity.

## When to Use & Comparisons

| Modeling Artifact | Primary Audience | Strengths | Best Used When |
| :--- | :--- | :--- | :--- |
| **Crow's Foot ER Diagram** | Engineers, Analysts, Product | Compact, explicitly shows optional (`o`) vs. mandatory (`\|`) bounds | Designing relational OLTP schemas and warehouse bus relationships |
| **Chen ER Notation** | Academic / Conceptual reviews | Separates entities (boxes), attributes (ovals), relationships (diamonds) | Early domain discovery with non-technical stakeholders (gets bulky > 10 entities) |
| **UML Class Diagram** | Backend & Domain-Driven teams | Captures methods, inheritance subtypes, and multiplicity (`0..*`) | Aligning microservice domain objects with persistence schemas |
| **Physical SQL DDL** | Database engines & CI/CD | Enforces exact types, `NOT NULL`, `UNIQUE`, and `FOREIGN KEY` constraints | Implementing and versioning production tables after cardinality is settled |

**Rule of thumb:** Spend 30 minutes validating Crow's Foot cardinality (`0` vs `1`, `1` vs `many`) on a whiteboard before writing DDL. Asking *"Can an entity on the left ever exist with zero matches on the right, and can one match on the right belong to more than one on the left?"* catches 90% of schema bugs before a single row is written.

## Key Takeaways

- Entities represent distinct business nouns (rows), attributes represent properties (columns), and relationships define how instances link across tables.
- Strong entities carry independent primary keys (`customer_id`), while weak entities borrow a parent key (`(order_id, line_num)`).
- Always check both **minimum** (`0` optional vs. `1` mandatory) and **maximum** (`1` vs. `many`) cardinality at each end of a relationship.
- Always place foreign keys on the **many (`N`)** side pointing to the **one (`1`)** side, and use `COUNT(child_pk)` with `LEFT JOIN` so zero-match rows count as `0`.
- Resolve every many-to-many (`M:N`) link using an associative junction entity that also stores relationship-time attributes like `qty` and checkout `unit_price_usd`.
