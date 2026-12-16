---
id: sf-21-rbac-hierarchy-least-privilege
moduleId: sf-mod-9
order: 1
title: RBAC Hierarchy, Custom Roles & Least-Privilege Access Design
estimatedMinutes: 15
tags: [RBAC, Security, Roles, Hierarchy, Least Privilege, SYSADMIN]
linkedChallengeIds: [sf-ch-10]
---

## Hybrid RBAC and Least-Privilege Role Hierarchy Design

In traditional databases or hasty cloud setups, teams grant table permissions directly to individual user accounts—or worse, give every engineer superuser admin privileges "just to unblock dbt." Within months, nobody knows who can read customer PII, offboarding a contractor breaks production pipelines, and one mistaken `DROP DATABASE` by an analyst wipes out core tables.

### Hybrid RBAC and Discretionary Access Control

Snowflake eliminates direct user-to-object permissions by enforcing a clean hybrid of **Role-Based Access Control (RBAC)** and **Discretionary Access Control (DAC)**. Users never hold privileges on databases, schemas, tables, or warehouses directly; instead, privileges are granted to **Roles**, and Roles are organized into an inheritance hierarchy assigned to Users.

### Separation of Duties and Custom Role Hierarchies

Designing a disciplined RBAC hierarchy—separating identity administration (`USERADMIN`), grant administration (`SECURITYADMIN`), object ownership (`SYSADMIN`), and custom **Access vs. Functional Roles** with **Future Grants**—prevents orphan objects, eliminates permission drift, and enforces least privilege from day one.

```diagram title="Recommended Snowflake Custom Role Hierarchy"
                  [ACCOUNTADMIN] (Billing / Org / Break-glass)
                    ^        ^
     ┌──────────────┘        └──────────────┐
[SECURITYADMIN]                        [SYSADMIN] (Owns DBs & WHs)
(Global Grants)                             ^
     ^                                      │ (Roll custom roles up!)
[USERADMIN]                         [ROLE_DATA_PLATFORM]
(Users & Roles)                      ^               ^
                              [ROLE_ETL]       [ROLE_BI_LEAD]
                                                    ^
                                              [ROLE_ANALYST]
                                                    ^
                                             [ROLE_PII_READER]
```

## System Roles & Strict Separation of Duties

Snowflake provisions five built-in system roles in every account (plus `ORGADMIN` at the organization level):

| System Role | Built-In Scope | Production Rule of Thumb |
|---|---|---|
| **`ACCOUNTADMIN`** | Top-level billing, Resource Monitors, Reader Accounts, Org/Account parameters | Restrict to 2–3 humans with mandatory MFA; **never** use for ETL, dbt, or object ownership |
| **`SECURITYADMIN`** | Holds global `MANAGE GRANTS`; can grant/revoke any object privilege across the account | Inherits `USERADMIN`; owns `FUTURE GRANTS` and role-to-role assignments |
| **`USERADMIN`** | Holds `CREATE USER` and `CREATE ROLE` only | Dedicated least-privilege identity/role creator (no data access!) |
| **`SYSADMIN`** | Creates warehouses, databases, and schemas | **Always grant every top custom role up to `SYSADMIN`** so admins never lose visibility |
| **`PUBLIC`** | Automatically inherited by **every** user and role in the account | Grant **nothing sensitive** to `PUBLIC` (reserve solely for shared utility UDFs if needed) |

**Why rolling custom roles up to `SYSADMIN` is mandatory:** Under Snowflake's **DAC** model, every object has exactly one **owning role** (`OWNERSHIP` privilege). Only the owning role (or `ACCOUNTADMIN` / `SECURITYADMIN` for grants) can `ALTER` or `DROP` that object. If `ROLE_DBT_PROD` creates `GOLD.FACT_ORDERS` and you forget `GRANT ROLE ROLE_DBT_PROD TO ROLE SYSADMIN;`, even `SYSADMIN` gets `SQL access control error: Insufficient privileges` when trying to alter or drop `FACT_ORDERS`! Rolling custom role trees into `SYSADMIN` keeps full operational manageability without touching `ACCOUNTADMIN`.

## Access Roles vs. Functional Roles + Future Grants

Enterprise Snowflake architectures split custom roles into two clean layers:
- **Access Roles (`AR_*`):** Tied strictly to *objects* and privilege tiers (e.g., `AR_ANALYTICS_GOLD_READ`, `AR_ANALYTICS_SILVER_WRITE`, `AR_TRANSFORM_WH_USAGE`). Access Roles are **never** granted directly to humans.
- **Functional Roles (`FR_*`):** Tied to *teams, personas, or service accounts* (e.g., `FR_ANALYST`, `FR_BI_LEAD`, `FR_DBT_PROD`). Functional Roles inherit one or more Access Roles (and lower Functional Roles) and are granted to Users—and rolled up into `SYSADMIN`.

To eliminate manual `GRANT SELECT` scripts after every dbt or ETL deployment, pair Access Roles with **Future Grants** and **Managed Access Schemas**:
- `GRANT SELECT ON FUTURE TABLES IN SCHEMA ANALYTICS_DB.GOLD TO ROLE AR_GOLD_READ;` automatically grants `SELECT` the instant any new table appears in `GOLD`.
- **Managed Access Schema (`CREATE SCHEMA ... WITH MANAGED ACCESS`):** Centralizes all `GRANT` authority to the schema owner and `SECURITYADMIN`—preventing individual table owners from ad-hoc sharing tables outside approved RBAC policies.
- **Important precedence rule:** Schema-level future grants take precedence over database-level future grants if both exist, and future grants require `SECURITYADMIN` (or `MANAGE GRANTS`).

## Primary Role vs. Secondary Roles (`USE SECONDARY ROLES ALL`)

By default, a Snowflake session activates **one primary role** at a time (`CURRENT_ROLE()`). If Alice holds both `ROLE_FINANCE_READ` and `ROLE_MARKETING_READ`, she would normally have to run `USE ROLE ...` back and forth and couldn't join a Finance table with a Marketing table in one query!

Enabling **`USE SECONDARY ROLES ALL`** (or `ALTER USER alice SET DEFAULT_SECONDARY_ROLES = ('ALL');`) activates **all** roles granted to Alice simultaneously for read/query authorization (`SELECT`, `USAGE`), while keeping `CREATE` object ownership tied strictly to her active **primary role**. Remember: inside security policies, `CURRENT_ROLE()` checks only the primary role, whereas `IS_ROLE_IN_SESSION()` checks the primary role, its inherited tree, *and* all active secondary roles.

## Worked Examples

Look at `role_grants` and `table_privileges` in the `rbac_governance` dataset:

**`role_grants` (5 rows):**

| parent_role | child_role |
|---|---|
| SYSADMIN | ROLE_DATA_PLATFORM |
| ROLE_DATA_PLATFORM | ROLE_ETL |
| ROLE_DATA_PLATFORM | ROLE_BI_LEAD |
| ROLE_BI_LEAD | ROLE_ANALYST |
| ROLE_ANALYST | ROLE_PII_READER |

**`table_privileges` (4 rows):**

| role_name | object_name | privilege |
|---|---|---|
| ROLE_ANALYST | SILVER.FACT_ORDERS | SELECT |
| ROLE_BI_LEAD | GOLD.DIM_CUSTOMERS | SELECT |
| ROLE_ETL | SILVER.FACT_ORDERS | INSERT |
| ROLE_PII_READER | GOLD.CUSTOMERS_PII | SELECT |

**Example 1: Basic — creating a clean custom role rolled up to `SYSADMIN` + `FUTURE GRANTS`**

```sql reference="Snowflake RBAC DDL"
-- 1. Create custom roles with USERADMIN (least privilege)
USE ROLE USERADMIN;
CREATE ROLE IF NOT EXISTS ROLE_ANALYST;
CREATE ROLE IF NOT EXISTS ROLE_BI_LEAD;

-- 2. Wire role hierarchy and Future Grants with SECURITYADMIN
USE ROLE SECURITYADMIN;
GRANT ROLE ROLE_ANALYST TO ROLE ROLE_BI_LEAD;
GRANT ROLE ROLE_BI_LEAD TO ROLE SYSADMIN; -- Critical rollup to SYSADMIN!

GRANT USAGE ON WAREHOUSE BI_WH TO ROLE ROLE_ANALYST;
GRANT USAGE ON DATABASE ANALYTICS_DB TO ROLE ROLE_ANALYST;
GRANT USAGE ON SCHEMA ANALYTICS_DB.GOLD TO ROLE ROLE_ANALYST;
GRANT SELECT ON ALL TABLES IN SCHEMA ANALYTICS_DB.GOLD TO ROLE ROLE_ANALYST;
GRANT SELECT ON FUTURE TABLES IN SCHEMA ANALYTICS_DB.GOLD TO ROLE ROLE_ANALYST;
GRANT SELECT ON FUTURE VIEWS IN SCHEMA ANALYTICS_DB.GOLD TO ROLE ROLE_ANALYST;
```

*Step-by-step trace:*
- `USERADMIN` creates `ROLE_ANALYST` and `ROLE_BI_LEAD` without holding any table-read privileges itself.
- `SECURITYADMIN` links `ROLE_ANALYST -> ROLE_BI_LEAD -> SYSADMIN`, ensuring `SYSADMIN` inherits every privilege and object created by either role.
- `GRANT USAGE` on the warehouse, database, and schema is mandatory alongside `GRANT SELECT`—without `USAGE` on *every* parent container (warehouse + DB + schema), `SELECT` on a table still fails with `Object does not exist or not authorized`.
- `FUTURE TABLES` and `FUTURE VIEWS` guarantee every newly deployed table/view in `GOLD` becomes readable automatically.

**Example 2: Practical — flattening effective RBAC permissions recursively (`WITH RECURSIVE`)**

Suppose a user logs in with primary role `ROLE_BI_LEAD`. Which objects and privileges does `ROLE_BI_LEAD` inherit across the entire downward role tree?

```sql runnable="snowflake" dataset="rbac_governance"
WITH RECURSIVE role_tree AS (
  SELECT 'ROLE_BI_LEAD' AS effective_role, 0 AS depth
  UNION ALL
  SELECT rg.child_role, rt.depth + 1
  FROM role_grants rg
  JOIN role_tree rt ON rg.parent_role = rt.effective_role
)
SELECT
  tp.object_name,
  tp.privilege,
  rt.effective_role AS granted_via_role,
  rt.depth
FROM role_tree rt
JOIN table_privileges tp ON tp.role_name = rt.effective_role
ORDER BY tp.object_name, tp.privilege, rt.depth;
```

*Expected output:*

| object_name | privilege | granted_via_role | depth |
|---|---|---|---|
| GOLD.CUSTOMERS_PII | SELECT | ROLE_PII_READER | 2 |
| GOLD.DIM_CUSTOMERS | SELECT | ROLE_BI_LEAD | 0 |
| SILVER.FACT_ORDERS | SELECT | ROLE_ANALYST | 1 |

*Step-by-step trace:*
1. The anchor member of `role_tree` starts at `'ROLE_BI_LEAD'` with `depth = 0`.
2. Iteration 1 joins `role_grants` where `parent_role = 'ROLE_BI_LEAD'`, discovering child `'ROLE_ANALYST'` at `depth = 1`.
3. Iteration 2 joins `parent_role = 'ROLE_ANALYST'`, discovering `'ROLE_PII_READER'` at `depth = 2`. Notice `'ROLE_ETL'` sits under `'ROLE_DATA_PLATFORM'` on a sibling branch and is **never** visited.
4. Joining `role_tree` to `table_privileges` maps each discovered role to its granted tables: `GOLD.DIM_CUSTOMERS` directly (`depth 0`), `SILVER.FACT_ORDERS` via `ROLE_ANALYST` (`depth 1`), and `GOLD.CUSTOMERS_PII` via `ROLE_PII_READER` (`depth 2`), while `ROLE_ETL`'s `INSERT` privilege on `SILVER.FACT_ORDERS` is cleanly excluded.

**Example 3: Edge case — Secondary Roles (`USE SECONDARY ROLES ALL`) and object creation**

When Alice has `DEFAULT_SECONDARY_ROLES = ('ALL')` and logs in with primary role `ROLE_ANALYST`, she can `SELECT` from tables readable by `ROLE_FINANCE` (a secondary role) and join them to `ROLE_ANALYST` tables. However, if she runs `CREATE TABLE ANALYTICS_DB.SANDBOX.MY_TMP AS ...`, the new table's `OWNERSHIP` goes strictly to her **primary role** (`ROLE_ANALYST`), and she must have `CREATE TABLE` privilege on `SANDBOX` via her primary role—secondary roles never confer `CREATE` or `OWNERSHIP` mutations!

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Creating databases, warehouses, or dbt tables while logged in as `ACCOUNTADMIN`, or creating custom roles without rolling them up to `SYSADMIN`.
  *Failure mechanic:* Objects become owned by `ACCOUNTADMIN` (forcing engineers to beg for `ACCOUNTADMIN` just to alter a table!) or become "orphan roles" invisible to `SYSADMIN` administration.
- ✅ **Right:** Own all databases, schemas, and warehouses with `SYSADMIN` or a dedicated `ROLE_DATA_PLATFORM` **rolled up to `SYSADMIN`**, and reserve `ACCOUNTADMIN` strictly for billing, org setup, and break-glass recovery.

- ❌ **Wrong:** Granting `SELECT` on a table without granting `USAGE` on its parent Database, Schema, and Virtual Warehouse—or granting `ALL PRIVILEGES` on `PUBLIC`.
  *Failure mechanic:* Missing container `USAGE` grants cause cryptic `Object does not exist or not authorized` errors; granting anything sensitive to `PUBLIC` exposes it to every single user and service account in the company automatically.
- ✅ **Right:** Package `USAGE` on DB + Schema + Warehouse together inside Access Roles, keep `PUBLIC` completely empty of data grants, and automate new tables with **`FUTURE GRANTS`**.

- ❌ **Wrong:** Granting privileges directly to `ROLE_ANALYST` using ad-hoc `GRANT SELECT ON TABLE ...` across 50 schemas manually.
  *Failure mechanic:* Every new dbt model fails for BI users on Monday morning until an admin manually runs `GRANT SELECT`, and auditing who owns what becomes impossible.
- ✅ **Right:** Use **`AR_*` Access Roles -> `FR_*` Functional Roles -> `SYSADMIN`** paired with **`WITH MANAGED ACCESS`** schemas and **`GRANT ... ON FUTURE TABLES/VIEWS`**.

## When to Use & Comparisons

| RBAC Pattern | Operational Overhead | Security & Auditability | Best Fit |
|---|---|---|---|
| **Direct Grants to Functional Roles** | Low initially, messy at scale | Moderate (tangled per-user/team grants) | Small startups (< 10 users, < 5 schemas) |
| **Access Roles -> Functional Roles -> `SYSADMIN`** | Moderate initial Terraform/DDL | **High** (clean *what* vs *who* separation) | Standard production Snowflake accounts |
| **Managed Access Schema + Future Grants** | Low ongoing maintenance | **Highest** (centralized `SECURITYADMIN` control) | Multi-team enterprise governance & dbt prod schemas |

**Rule of thumb:** Always manage Snowflake RBAC as declarative code (Terraform / Permifrost / Schemachange), keep `ACCOUNTADMIN` strictly for break-glass/billing, roll every custom hierarchy into `SYSADMIN`, and enforce `WITH MANAGED ACCESS` + `FUTURE GRANTS` on all shared schemas.

## Key Takeaways

- Snowflake combines **RBAC** (privileges granted to Roles, never directly to Users) and **DAC** (every object has a single owning Role).
- **Always roll custom role hierarchies up to `SYSADMIN`** so administrators retain ownership control without touching `ACCOUNTADMIN`.
- Never run daily pipelines, dbt builds, or ad-hoc queries as `ACCOUNTADMIN`, and never grant sensitive privileges to **`PUBLIC`**.
- Separate **`AR_*` Access Roles** (object privileges) from **`FR_*` Functional Roles** (team personas) and automate onboarding with **`FUTURE GRANTS`** and **`WITH MANAGED ACCESS`** schemas.
- Understand **`USE SECONDARY ROLES ALL`**: it combines read privileges across all granted roles for queries, while DDL object ownership always uses the active primary role.
