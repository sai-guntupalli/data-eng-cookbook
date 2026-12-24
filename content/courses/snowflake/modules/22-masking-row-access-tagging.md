---
id: sf-22-masking-row-access-tagging
moduleId: sf-mod-9
order: 2
title: Dynamic Data Masking, Row Access Policies & Object Tagging
estimatedMinutes: 15
tags: [Data Masking, Row Access Policy, Object Tagging, Governance, PII]
---

## Fine-Grained Governance: Masking, Row Access Policies, and Tags

Standard `GRANT SELECT` is binary: either an analyst can read every row and every column of `GOLD.CUSTOMERS_PII`, or they get blocked completely. Without fine-grained controls, teams end up copying tables into dozens of sanitized clones (`CUSTOMERS_EU_MASKED`, `CUSTOMERS_US_NO_EMAIL`)—doubling pipelines, fracturing metrics, and creating compliance nightmares under GDPR, HIPAA, and SOC 2.

### Composable Column Masking, Row Policies, and Object Tags

On **Enterprise Edition+**, Snowflake solves fine-grained security natively at query time with zero table duplication using three composable features:

- **Dynamic Data Masking:** Column-level redaction based on caller role.
- **Row Access Policies:** Row-level filtering via role or entitlement mapping tables.
- **Object Tagging:** Classifying columns once (e.g., `PII_CLASS = 'EMAIL'`) so policies attach automatically across hundreds of tables.

### Session Role Resolution and Policy Evaluation Order

Getting the policy mechanics right—especially choosing `IS_ROLE_IN_SESSION()` over `CURRENT_ROLE()`, matching column return types, and understanding policy evaluation order—is critical so role inheritance never silently bypasses or breaks your security layer.

```diagram title="Policy Evaluation Order at Query Time (Zero Copies)"
[SELECT customer_id, region, email FROM customers_pii]
   │
   ├── 1. Row Access Policy (IS_ROLE_IN_SESSION() / mapping table)
   │      (Filters rows FIRST—before masking or outer WHERE runs!)
   │
   └── 2. Dynamic Masking Policy evaluates projected/filtered columns
          ├── ROLE_PII_READER in session? ─▶ 'ava@acme.io'
          └── Ordinary analyst?           ─▶ '***@acme.io'
```

## Dynamic Data Masking & Type-Preserving Rules

A **Masking Policy** is a schema-level object containing a SQL `CASE` expression that runs dynamically whenever a protected column is referenced:

- **Zero Duplicate Storage:** The underlying micro-partitions store the real unmasked value encrypted on disk; redaction happens on the fly inside the execution plan based on who is querying.
- **Strict Return-Type Matching:** A masking policy's `RETURNS` type **must match the exact data type** of the column it masks! You cannot return the string `'***REDACTED***'` from a masking policy attached to a `NUMBER`, `DATE`, or `TIMESTAMP` column—that fails compilation. Instead, return `NULL`, `0`, `-1`, `'1900-01-01'::DATE`, or a deterministic type-compatible hash (`SHA2(val)` for strings).
- **Masked Columns in `WHERE` / `JOIN`:** Note that Snowflake applies the masking expression *before* evaluating user-level `WHERE`, `GROUP BY`, or `JOIN` predicates on that column—meaning an unprivileged analyst who sees `'***@acme.io'` cannot run `WHERE email = 'ava@acme.io'` to infer hidden rows!

## Row Access Policies & Entitlement Mapping Tables

A **Row Access Policy** acts like an invisible, mandatory `WHERE` filter enforced on the base table before *any* user `WHERE` clause, `JOIN`, or masking policy runs—blocking side-channel error-probe attacks (like `1 / (ltv - 3200)`) identically to a Secure View:

- **Inline Role Logic:** Good for 2–3 static regions (`WHEN IS_ROLE_IN_SESSION('ROLE_US') AND region = 'US' THEN TRUE`).
- **Mapping Table Pattern (Production Standard):** For 50 tenants or 100 sales territories, hardcoding `CASE` branches inside a policy doesn't scale. Instead, store entitlements in a locked-down table `GOVERNANCE_DB.POLICIES.ENTITLEMENT_MAP (role_name, allowed_region)` and let the Row Access Policy run `EXISTS (SELECT 1 FROM entitlement_map m WHERE IS_ROLE_IN_SESSION(m.role_name) AND m.allowed_region = region)`. When a new tenant onboards, you `INSERT` one row into the mapping table—zero policy DDL changes!
- **Note on Cache & Performance:** Queries touching tables with Row Access Policies or Masking Policies bypass Metadata Cache `COUNT(*)` optimizations (because different roles see different row counts!) and can restrict cross-role Result Cache reuse. Keep entitlement mapping tables tiny so Snowflake broadcasts them cleanly.

## `IS_ROLE_IN_SESSION()` vs. `CURRENT_ROLE()` & Tag-Based Masking

| Governance Feature | Scope | Critical Implementation Detail |
|---|---|---|
| **Dynamic Masking Policy** | Column-level redaction | Must use `IS_ROLE_IN_SESSION('ROLE')` and match column data type |
| **Row Access Policy** | Row-level multi-tenant / regional filter | Runs **before** user `WHERE` and masking; supports mapping tables |
| **Object Tagging (`CREATE TAG`)** | Metadata labels (`PII_CLASS`, `COST_CENTER`) | Tracked in `ACCOUNT_USAGE.TAG_REFERENCES` for compliance & FinOps |
| **Tag-Based Masking** | Binds Masking Policy directly to a Tag | Tagging any new column `PII_CLASS = 'EMAIL'` auto-applies `MASK_EMAIL`! |

**Why `IS_ROLE_IN_SESSION('ROLE_PII_READER')` is mandatory:**
- **`CURRENT_ROLE()`** returns *only* the user's active primary role string. If `ROLE_PII_READER` is granted *under* `ROLE_BI_LEAD` (or active via `USE SECONDARY ROLES ALL`), `CURRENT_ROLE()` equals `'ROLE_BI_LEAD'`—causing `CURRENT_ROLE() = 'ROLE_PII_READER'` to evaluate **`FALSE`** and lock out authorized leads!
- **`IS_ROLE_IN_SESSION('ROLE_PII_READER')`** returns `TRUE` whenever `'ROLE_PII_READER'` is the primary role, inherited anywhere in the active primary role hierarchy, **or** enabled as a Secondary Role. (For Row Access Policies or Masking Policies, `IS_ROLE_IN_SESSION()` is the gold standard; note that policy bodies referencing `IS_ROLE_IN_SESSION` check the querying user's active session roles cleanly.)

## Worked Examples

Look at `customers_pii` in the `rbac_governance` dataset:

| customer_id | region | email | tier | ltv_usd |
|---|---|---|---|---|
| C-101 | US | ava@acme.io | enterprise | 12400.0 |
| C-102 | EU | ben@beta.de | growth | 3200.0 |
| C-103 | US | claire@gamma.com | starter | 450.0 |

**Example 1: Basic — Dynamic Masking Policy + Tag-Based Masking**

```sql reference="Snowflake Masking & Tagging DDL"
-- 1. Centralize policies & tags in a locked-down governance schema
CREATE OR REPLACE MASKING POLICY GOVERNANCE_DB.POLICIES.MASK_EMAIL
AS (val STRING) RETURNS STRING ->
  CASE
    WHEN IS_ROLE_IN_SESSION('ROLE_PII_READER') THEN val
    WHEN val IS NULL THEN NULL
    ELSE '***@' || SPLIT_PART(val, '@', 2)
  END;

-- 2. Bind policy to an Object Tag (scales to 1,000+ tables automatically!)
CREATE OR REPLACE TAG GOVERNANCE_DB.TAGS.PII_CLASS
  ALLOWED_VALUES 'EMAIL', 'PHONE', 'SSN', 'NONE';

ALTER TAG GOVERNANCE_DB.TAGS.PII_CLASS
  SET MASKING POLICY GOVERNANCE_DB.POLICIES.MASK_EMAIL;

-- 3. Tag columns on any table; policy applies immediately!
ALTER TABLE ANALYTICS_DB.GOLD.CUSTOMERS_PII
  MODIFY COLUMN email SET TAG GOVERNANCE_DB.TAGS.PII_CLASS = 'EMAIL';
```

*Step-by-step trace:*
- Notice the `WHEN val IS NULL THEN NULL` branch—preserving `NULL`s rather than turning missing emails into `'***@'` keeps `COUNT(email)` and null-rate checks accurate!
- Attaching `MASK_EMAIL` to `PII_CLASS` via `ALTER TAG ... SET MASKING POLICY` means any future table column tagged `PII_CLASS = 'EMAIL'` inherits email masking automatically (note: Snowflake allows one masking policy per data type per tag).

**Example 2: Practical — simulating Row Access + Dynamic Masking output for an EU analyst**

Using `customers_pii(customer_id, region, email, tier, ltv_usd)`:

```sql runnable="snowflake" dataset="rbac_governance"
WITH session_ctx AS (
  SELECT 'ROLE_EU_ANALYST' AS active_role, 'EU' AS allowed_region, FALSE AS can_see_pii
)
SELECT
  c.customer_id,
  c.region,
  IFF(ctx.can_see_pii, c.email, CONCAT('***@', SPLIT_PART(c.email, '@', 2))) AS masked_email,
  c.tier,
  c.ltv_usd
FROM customers_pii c
CROSS JOIN session_ctx ctx
WHERE c.region = ctx.allowed_region
ORDER BY c.customer_id;
```

*Expected output:*

| customer_id | region | masked_email | tier | ltv_usd |
|---|---|---|---|---|
| C-102 | EU | `***@beta.de` | growth | 3200.0 |

*Step-by-step trace:*
1. `session_ctx` models an EU analyst (`allowed_region = 'EU'`, `can_see_pii = FALSE` because `IS_ROLE_IN_SESSION('ROLE_PII_READER')` is false).
2. The Row Access predicate (`c.region = ctx.allowed_region`) runs first, eliminating `C-101` (`US`) and `C-103` (`US`) and keeping only `C-102` (`EU`).
3. Next, Dynamic Masking evaluates `email` (`'ben@beta.de'`): `SPLIT_PART('ben@beta.de', '@', 2)` extracts `'beta.de'` and prepends `'***@'`, outputting `'***@beta.de'`. The analyst still computes exact `tier` and `ltv_usd` metrics by email domain without seeing Ben's personal identifier!

**Example 3: Edge case — Masking Policy return-type constraint & multi-column conditional masking**

Suppose you need to mask `ltv_usd` (`NUMBER(12,2)`) for non-finance users, **or** show `email` unmasked *only* when `region = 'US'` and `IS_ROLE_IN_SESSION('ROLE_US_PII')`:

- For `ltv_usd`, a policy returning `'REDACTED'` fails immediately because `ltv_usd` is numeric—use `AS (val NUMBER) RETURNS NUMBER -> CASE WHEN IS_ROLE_IN_SESSION('ROLE_FINANCE') THEN val ELSE NULL END`.
- For conditional masking based on another column (`region`), Snowflake supports **conditional columns** in Masking Policies: `AS (val STRING, region_col STRING) RETURNS STRING -> CASE WHEN IS_ROLE_IN_SESSION('ROLE_US_PII') AND region_col = 'US' THEN val ELSE '***' END`, attached via `USING (email, region)`.

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Writing `WHEN CURRENT_ROLE() = 'ROLE_PII_READER' THEN val` inside a Masking Policy or Row Access Policy.
  *Failure mechanic:* `CURRENT_ROLE()` ignores role inheritance and Secondary Roles. If `ROLE_BI_LEAD` inherits `ROLE_PII_READER`, or an analyst uses `SECONDARY ROLES ALL`, `CURRENT_ROLE()` fails the equality check and masks data unexpectedly (or worse, breaks a Row Access rule).
- ✅ **Right:** Always use **`IS_ROLE_IN_SESSION('ROLE_PII_READER')`** inside Masking and Row Access Policies so inherited and secondary roles resolve consistently.

- ❌ **Wrong:** Allowing table owners (`ROLE_DBT_PROD` / `SYSADMIN`) to run `ALTER TABLE ... UNSET MASKING POLICY` on governed tables.
  *Failure mechanic:* A developer or ETL role that owns a table can detach a masking policy unless centralized governance privileges are separated, or a `CREATE OR REPLACE TABLE` deployment silently wipes column-level policies attached directly to the old table!
- ✅ **Right:** Store all policies and tags in a locked-down `GOVERNANCE_DB` owned by a dedicated `ROLE_GOVERNANCE_ADMIN` (holding `APPLY MASKING POLICY ON ACCOUNT` and `APPLY ROW ACCESS POLICY ON ACCOUNT`), use **`CREATE OR ALTER`** / `INSERT OVERWRITE` rather than dropping governed tables, and prefer **Tag-Based Masking** or dbt post-hooks.

- ❌ **Wrong:** Trying to return `'***'` from a Masking Policy bound to an `INT`, `DATE`, or `TIMESTAMP` column.
  *Failure mechanic:* Snowflake enforces strict static type equality between input column and policy `RETURNS` type (`SQL compilation error: Policy return type does not match column type`).
- ✅ **Right:** Return type-compatible redactions (`NULL`, `0`, or sentinel dates like `'1900-01-01'::DATE`), or use `SHA2(val)` only on `VARCHAR` columns.

## When to Use & Comparisons

| Governance Control | Protects | Enterprise Edition Required? | Key Strength |
|---|---|---|---|
| **Dynamic Data Masking** | Sensitive columns (email, SSN, salary) | Yes | Zero copies; role-aware & conditional column masking |
| **Row Access Policy** | Multi-tenant / regional row subsets | Yes | Runs before user `WHERE`; scales via mapping tables |
| **Tag-Based Masking (`CREATE TAG`)** | Policy assignment across 100s of tables | Yes | Classify columns once (`PII_CLASS = 'EMAIL'`) -> auto-enforced |
| **Secure View** | Custom multi-column joins/hiding & Data Sharing | **No** (Standard+) | Works on Standard Edition and inside Shares |

**Rule of thumb:** On Enterprise Edition+, use **Row Access Policies** (backed by entitlement mapping tables) for row isolation and **Tag-Based Dynamic Data Masking** for PII columns; keep **Secure Views** for Data Sharing or Standard Edition accounts.

## Key Takeaways

- Always use **`IS_ROLE_IN_SESSION('ROLE')`**—never `CURRENT_ROLE()`—inside Masking and Row Access Policies so role hierarchy inheritance and Secondary Roles work reliably.
- **Row Access Policies** execute before user `WHERE` filters and column masking, blocking inference attacks cleanly.
- **Tag-Based Masking** binds a Masking Policy to an Object Tag (`PII_CLASS`), automatically protecting every newly tagged column across the account.
- Masking Policies must return the **exact same data type** as the target column (and should preserve `NULL` inputs cleanly).
- Centralize policy ownership in a dedicated `GOVERNANCE_DB` schema so pipeline roles cannot accidentally drop or unset security controls.
