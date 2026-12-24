---
id: dm-data-contracts-and-semantic-layers
moduleId: mod-7
order: 4
title: Data Contracts, Backward-Compatible Schema Evolution & Semantic Layers
estimatedMinutes: 14
tags: [Data Contracts, Schema Evolution, Semantic Layer, Governance, Metrics]
---

## Governing Producer Schemas with Data Contracts and Metric Definitions with Semantic Layers

Picture a familiar Monday-morning incident: an application engineer refactors the checkout service, renaming `amount_cents` to `total_cents` or adding a new `'PARTIAL_REFUND'` enum to `status`. The microservice deploy passes all backend unit tests—and silently breaks 14 downstream warehouse models, executive revenue dashboards, and ML churn features.

Two complementary architectural boundaries solve this organizational disconnect:

1. **Data Contracts** treat analytical schemas as **versioned public APIs** between data producers (app teams, CDC topics) and consumers (warehouse pipelines)—enforcing column types, non-null invariants, allowed enums, freshness SLAs, and backward-compatible schema evolution right in producer CI/CD.
2. **A Semantic Layer** sits downstream of your Gold Star Schema and defines business metrics (`gross_revenue_usd`, `avg_order_value_usd`, `gross_margin_pct`) **once in governed code**, ensuring Looker, Tableau, Python notebooks, and AI agents never invent conflicting SQL formulas.

## Data Contract Anatomy & Enforcement Boundary

```diagram title="Producer Contract Boundary -> Warehouse -> Semantic Layer"
[App / CDC Producer]
        │  Data Contract (YAML/Protobuf: Types + Not-Null + Enums + SLA)
        ▼  (Breaking change blocked in Producer CI!)
[Silver / Gold Star Schema]
        │  Governed Joins + Additive/Ratio Metric Definitions
        ▼
[Semantic Layer] ──▶ Looker / Tableau / Notebooks / AI Agents
```

A production-ready Data Contract specifies five enforceable commitments:

- **Ownership & Escalation:** Named producer team email/Slack channel and consumer SLA (`freshness_max_minutes: 30`).
- **Physical Schema & Units:** Explicit column names, SQL types (`BIGINT` vs `VARCHAR`), and unit suffixes (`_cents`, `_utc`).
- **Semantic Invariants:** Domain constraints such as `not_null`, `unique`, `value >= 0`, or strict `accepted_values` enums (`['PAID', 'VOIDED', 'OPEN']`).
- **PII / Privacy Classification:** Explicit tagging (`pii: true`, `retention_days: 90`) so masking and GDPR deletion pipelines trigger automatically.
- **Evolution Policy:** Clear rules separating safe additive changes from breaking mutations that require versioning.

## Backward-Compatible Schema Evolution Matrix

| Schema Change | Backward-Compatible? | Impact on Existing Readers | Safe Migration Protocol |
| :--- | :--- | :--- | :--- |
| **Add nullable column** (`promo_code VARCHAR`) | **Yes** | Old `SELECT col_a, col_b` readers ignore it safely | Append column directly (avoid `SELECT *` in downstream prod models!) |
| **Widen numeric type** (`INT` → `BIGINT`, `DECIMAL(10,2)` → `DECIMAL(18,2)`) | **Yes** | Existing readers fit cleanly | Widen safely; confirm downstream Parquet/BI drivers support `BIGINT` |
| **Rename or drop a column** (`tier` → `plan_tier`) | **No (Breaking)** | Downstream SQL crashes with `Column not found` | **Expand-and-Contract** (dual-column transition + deprecation notice) |
| **Narrow type or shift units** (`dollars` → `cents`) | **No (Breaking)** | **Worst failure:** SQL runs without error while inflating metrics `100×`! | **Never** mutate meaning in place; introduce new column (`amount_cents`) or `v2` table |
| **Add new enum value** (`'REFUND_PENDING'`) | **Conditional** | `CASE` statements without `ELSE` fall into wrong buckets or `NULL` | Update contract `accepted_values` first; notify consumers before producer emits |

## The Expand-and-Contract Zero-Downtime Migration Workflow

Whenever a breaking rename or semantic change is genuinely needed, execute **Expand-and-Contract** over three deliberate phases:

1. **Expand:** Add the new column (`unit_list_price_usd`) alongside the old column (`list_price_usd`), populate both identically (via dual-write or a SQL contract view), and mark `list_price_usd` deprecated with a sunset date.
2. **Migrate:** Consumers update their queries and dashboards at their own pace from v1 to v2 while zero pipelines break; monitor query logs until v1 column reads drop to zero.
3. **Contract:** After the agreed deprecation window (e.g., 30–60 days) and zero active readers remain, drop `list_price_usd` cleanly.

## Why the Semantic Layer Completes the Stack

Even with clean Data Contracts and a rock-solid Star Schema, BI teams still break numbers if `gross_margin_pct` or `avg_order_value_usd` is re-typed inside 12 separate dashboard workbooks:
- Workbook A computes `AVG(margin_pct)` (wrong non-additive average!).
- Workbook B forgets to filter out `'VOIDED'` invoices.
- Workbook C joins `fct_order_lines` directly to `fct_shipments` (Chasm Trap!).

A **Semantic Layer** (such as dbt Semantic Layer / MetricFlow, Cube, or LookML) encodes entities, join paths, semi-additive time rules (`eop_mrr`), and ratio-of-sums numerators/denominators (`SUM(gross_profit) / SUM(revenue)`) in one Git-versioned registry—generating safe SQL dynamically for every BI tool, notebook, and natural-language AI interface.

## Worked Examples

**Example 1: Backward-Compatible Expand-and-Contract View (`oltp_orders`)**

Suppose upstream merchandising wants to rename `oltp_products.list_price_usd` to `unit_list_price_usd` and enforce a non-negative price contract. During the deprecation window, expose both columns side by side and validate the `>= 0` boundary invariant:

*(Uses preloaded table `oltp_products` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="oltp_orders"
SELECT
  sku,
  product_name,
  category,
  list_price_usd,                        -- Deprecated alias (v1 consumers)
  list_price_usd AS unit_list_price_usd  -- New canonical column (v2 consumers)
FROM oltp_products
WHERE list_price_usd >= 0;
```

**Expected Output:**

| `sku` | `product_name` | `category` | `list_price_usd` | `unit_list_price_usd` |
| :--- | :--- | :--- | :--- | :--- |
| `SKU-A` | `USB-C Hub` | `Accessories` | `50.0` | `50.0` |
| `SKU-B` | `Mech Keyboard` | `Peripherals` | `80.0` | `80.0` |
| `SKU-C` | `4K Monitor` | `Displays` | `300.0` | `300.0` |

**Step-by-step trace:**
1. Legacy v1 pipelines selecting `list_price_usd` keep running with zero downtime, while migrated v2 pipelines read `unit_list_price_usd`.
2. In production, pair `WHERE list_price_usd >= 0` with a contract test (`assert list_price_usd >= 0` failing CI/quarantining corrupt negative prices) rather than silently filtering out bad rows without alerting.
3. Once query-audit logs confirm zero queries reference `list_price_usd`, Phase 3 drops the deprecated alias safely.

**Example 2: Machine-Readable Data Contract & Semantic Metric Spec**

In modern data engineering, contracts and semantic definitions live as Git-reviewed YAML enforced in CI/CD before merges hit production:

```yaml reference="Data Contract & Semantic Layer Spec (YAML)"
model: fct_order_lines
version: 2
owner: checkout-platform@company.com
sla:
  freshness_max_minutes: 30
columns:
  - name: order_line_sk
    type: varchar
    constraints: [not_null, unique]
  - name: order_id
    type: varchar
    constraints: [not_null]
  - name: line_gross_cents
    type: bigint
    constraints: [not_null, "value >= 0"]
  - name: status
    type: varchar
    constraints:
      accepted_values: ["PAID", "REFUNDED", "VOIDED"]
semantic_metrics:
  gross_revenue_usd:
    type: simple
    expr: "SUM(line_gross_cents) / 100.0"
  avg_order_value_usd:
    type: ratio
    numerator: "SUM(line_gross_cents) / 100.0"
    denominator: "COUNT(DISTINCT order_id)"
```

**Step-by-step trace:**
1. The `columns` contract ensures no upstream service can quietly turn `line_gross_cents` into dollars (`unit` invariant), emit `NULL` line keys, or invent an undocumented `'CANCELLED_V2'` status without updating the contract PR.
2. The `semantic_metrics` spec locks `avg_order_value_usd` as a ratio of `SUM(line_gross_cents) / 100.0` divided by `COUNT(DISTINCT order_id)`—preventing any BI analyst from mistakenly running `AVG(line_gross_cents)` across line items!

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Letting backend teams change a column's unit (`amount` from dollars to cents) or rename a field directly in production tables while claiming *"the data team will notice and fix dbt."* Metrics silently skew `100×` for weeks before anyone catches it.
- ✅ **Right:** Require versioned **Data Contracts** in producer CI: additive nullable fields are allowed; renames, drops, and semantic/unit changes must go through **Expand-and-Contract** (`amount_cents` added alongside `amount`) or a `v2` model.
- ❌ **Wrong:** Using `SELECT *` in production downstream warehouse models. Even "safe" additive nullable column additions upstream break `UNION ALL` schemas or silently alter positional column mappings!
- ✅ **Right:** Explicitly enumerate every projected column (`SELECT sku, product_name, ...`) in Silver and Gold SQL models.
- ❌ **Wrong:** Re-implementing KPI definitions (`Net Retention`, `Gross Margin %`, `Active Customers`) independently inside 15 Tableau workbooks, Looker explores, and Python scripts.
- ✅ **Right:** Define non-additive ratios, semi-additive snapshot rules, and drill-across joins **once** inside a Git-versioned **Semantic Layer** backed by your Star Schema.
- ❌ **Wrong:** Writing a Data Contract document in Confluence and never wiring automated tests into CI/CD or pipeline execution.
- ✅ **Right:** Enforce schema, `not_null`, `unique`, enum, and freshness contracts automatically in CI and runtime quarantine gates.

## When to Use & Comparisons

| Governance Mechanism | Protects Which Boundary? | Primary Failure Mode Prevented |
| :--- | :--- | :--- |
| **Data Contract** | Producer App / CDC → Warehouse Ingestion | Breaking renames, silent unit shifts, undocumented enums, stale feeds |
| **Schema Registry (Protobuf / Avro)** | Streaming Kafka / Event Producers → Bronze | Wire-level incompatible type mutations at message publish time |
| **Semantic Layer** | Gold Star Schema → BI Tools, Notebooks & AI | Conflicting metric formulas, `AVG()` ratio bugs, accidental Chasm Traps |

**Rule of thumb:** Apply **Data Contracts** on every cross-team boundary (especially microservice CDC topics and core product events entering Silver) and centralize every shared company KPI inside a **Semantic Layer** over your Gold Star Schema so producers cannot break pipelines and consumers cannot miscompute metrics.

## Key Takeaways

- Treat analytical tables as **public APIs**: **Data Contracts** bind producers and consumers on schema, types, units, quality invariants, and freshness SLAs.
- Use **Expand-and-Contract** (add new column/alias → migrate readers → deprecate old column after TTL) for every breaking rename or unit change—never mutate semantics in place.
- Avoid `SELECT *` in production pipelines so safe additive upstream columns never break downstream `UNION`s or schemas.
- Centralize non-additive ratios, distinct counts, semi-additive balances, and approved join paths inside a governed **Semantic Layer** so every BI tool and AI agent reports one truth.
