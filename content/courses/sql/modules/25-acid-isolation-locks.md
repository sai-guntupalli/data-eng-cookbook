---
id: sql-25-acid-isolation-locks
moduleId: mod-8
order: 3
title: ACID Transactions, Isolation Levels & Locks
estimatedMinutes: 15
tags: [ACID, Transactions, Isolation Levels, MVCC, Locks, Concurrency]
---

## Atomic Transactions, MVCC Snapshots, and Isolation Guarantees

### Torn Writes and Partial Refresh Outages

Picture transferring `$100` from Account A to Account B: you execute `UPDATE accounts SET balance = balance - 100 WHERE id = 1`, and a millisecond later—before the second `UPDATE` runs—the server loses power. Without transaction guarantees, `$100` vanished into thin air! Or picture a daily ETL job running `DELETE FROM daily_kpis WHERE dt = '2025-01-15'` followed by `INSERT ...` as two auto-committed statements: for the 45 seconds between `DELETE` and `INSERT`, every executive refreshing the BI dashboard sees **`$0` revenue**!

### ACID Guarantees, Snapshots, and Locking

**Transactions** bundle one or more SQL statements into a single indivisible unit of work (`BEGIN ... COMMIT` or `ROLLBACK`), backed by **ACID** guarantees, **MVCC (Multi-Version Concurrency Control)** snapshots, and **isolation levels**.

Understanding how transactions, snapshots, and locks work under the hood lets you write zero-downtime analytical refreshes, prevent race conditions in financial ledgers, and debug production deadlocks cleanly.

## What ACID Guarantees

| Letter | Property | Plain-English Guarantee | Internal Engine Mechanism |
|---|---|---|---|
| **A** | **Atomicity** | All statements succeed together (`COMMIT`) or **zero** changes survive (`ROLLBACK`) | Undo log / MVCC uncommitted transaction IDs (`xmin`/`xmax`) |
| **C** | **Consistency** | Every committed transaction moves the DB from one valid constraint-satisfying state to another | Primary/Foreign Keys, `NOT NULL`, `CHECK` constraints, and triggers |
| **I** | **Isolation** | Concurrent transactions do not observe half-baked intermediate states or corrupt each other | MVCC snapshots, row/gap locks, or optimistic conflict detection |
| **D** | **Durability** | Once `COMMIT` returns success, data survives crashes and power loss | **Write-Ahead Log (WAL)** flushed (`fsync`) to durable disk before `COMMIT` acks |

```diagram title="Atomic Transaction Lifecycle (All-or-Nothing)"
BEGIN TRANSACTION
   ├── 1. UPDATE accounts SET bal = bal - 100 WHERE id = 1 (staged)
   ├── 2. UPDATE accounts SET bal = bal + 100 WHERE id = 2 (staged)
   │
   ├── Constraints OK? ──▶ COMMIT (WAL flush -> visible atomically!)
   └── Error/ROLLBACK? ──▶ ROLLBACK (both updates undone completely!)
```

## ANSI Isolation Levels & Concurrency Anomalies

Stronger isolation protects against increasingly subtle concurrency bugs—at the cost of memory/lock contention or serialization retries:

1. **Dirty Read:** Transaction A reads uncommitted changes from Transaction B, which later rolls back (A acted on data that "never existed").
2. **Non-Repeatable Read:** Transaction A reads a row (`bal = 500`), Transaction B updates and commits that row (`bal = 600`), and A re-reads the same row within the same transaction seeing `600`.
3. **Phantom Read:** Transaction A runs `WHERE dept = 10` (gets `4` rows), Transaction B inserts a 5th row into `dept = 10` and commits, and A re-runs `WHERE dept = 10` seeing a new "phantom" row.
4. **Write Skew (under Snapshot Isolation):** Two transactions read overlapping rows (`on_call_doctors = 2`), and each updates a *different* row (`doc_1` sets `off_call`, `doc_2` sets `off_call`), violating a cross-row invariant (`>= 1` doctor on call) even though no single row conflicted!

| Isolation Level | Dirty Read | Non-Repeatable Read | Phantom Read | Write Skew | Default In / Notes |
|---|---|---|---|---|---|
| **Read Uncommitted** | Possible | Possible | Possible | Possible | Rarely used (Postgres treats it as Read Committed) |
| **Read Committed** | Prevented | Possible | Possible | Possible | **PostgreSQL**, Oracle, SQL Server default; each statement sees latest committed snapshot |
| **Repeatable Read** | Prevented | Prevented | Possible (prevented in PG MVCC!) | Possible | **MySQL InnoDB** default; PG uses Snapshot Isolation |
| **Serializable** | Prevented | Prevented | Prevented | **Prevented** | Strictest; behaves as if transactions ran one-by-one (requires retry on conflict!) |

## MVCC Snapshots, Locks & Deadlocks

Modern databases (**PostgreSQL, DuckDB, Snowflake, Delta Lake, Iceberg**) rely on **MVCC (Multi-Version Concurrency Control)** rather than blocking readers with read locks:
- When you `UPDATE` or `DELETE`, the engine does not overwrite the old row in place—it writes a **new version** stamped with the writer's transaction ID (`xmax` / snapshot version).
- **Readers never block writers, and writers never block readers:** a long-running BI query reads the consistent snapshot from the moment it started, completely unaffected by concurrent `INSERT`s or `DELETE + INSERT` swaps until the writer executes `COMMIT`!
- **Two writers touching the same row** still coordinate via **row-level exclusive locks** (OLTP) or **optimistic concurrency control** (Snowflake/Delta/Iceberg—if two jobs commit conflicting writes to the same file/partition, one aborts with a conflict error and retries).
- **Deadlocks:** Occur when Session A locks Row `1` and waits for Row `2`, while Session B locks Row `2` and waits for Row `1`. Prevent deadlocks by always locking/updating rows in a **consistent sorted ID order** (`ORDER BY account_id`).

## Worked Examples

**Example 1: Basic — atomic `ROLLBACK` undoing an accidental `DELETE`**

Start an explicit transaction, delete `acct_id = 1`, then issue `ROLLBACK` and verify both rows remain intact:

```sql runnable="sql"
CREATE TABLE ledger (acct_id INT, balance DOUBLE);
INSERT INTO ledger VALUES (1, 500.0), (2, 300.0);

BEGIN TRANSACTION;
DELETE FROM ledger WHERE acct_id = 1;
ROLLBACK;

SELECT acct_id, balance
FROM ledger
ORDER BY acct_id;
```

**Expected Output:**

| `acct_id` | `balance` |
|---|---|
| `1` | `500.0` |
| `2` | `300.0` |

**Step-by-step trace:**
1. `INSERT INTO ledger` commits rows `(1, 500.0)` and `(2, 300.0)` (under default auto-commit mode outside an explicit `BEGIN`).
2. `BEGIN TRANSACTION` starts a single atomic boundary. `DELETE FROM ledger WHERE acct_id = 1` marks row `1` deleted *only inside this uncommitted transaction*.
3. `ROLLBACK` discards the uncommitted work completely (Atomicity), so the final `SELECT` observes both `acct_id = 1` (`500.0`) and `acct_id = 2` (`300.0`).

**Example 2: Practical pipeline case — atomic partition swap (`DELETE + INSERT` inside `COMMIT`)**

Refresh `'2025-01-15'` KPIs without exposing a zero-row gap to concurrent BI dashboard users:

```sql runnable="sql"
CREATE TABLE daily_kpis (dt DATE, revenue DOUBLE);
INSERT INTO daily_kpis VALUES (DATE '2025-01-15', 100.0);

BEGIN TRANSACTION;
DELETE FROM daily_kpis WHERE dt = DATE '2025-01-15';
INSERT INTO daily_kpis VALUES (DATE '2025-01-15', 250.0);
COMMIT;

SELECT CAST(dt AS VARCHAR) AS dt, revenue
FROM daily_kpis;
```

**Expected Output:**

| `dt` | `revenue` |
|---|---|
| `2025-01-15` | `250.0` |

**Step-by-step trace:**
1. Before `BEGIN TRANSACTION`, `daily_kpis` holds `(2025-01-15, 100.0)`.
2. Inside `BEGIN ... COMMIT`, `DELETE` removes `100.0` and `INSERT` stages `250.0`. Under MVCC Isolation, any dashboard querying `daily_kpis` while the `INSERT` is still running continues to read the pre-transaction snapshot `(2025-01-15, 100.0)`—never an empty table!
3. The instant `COMMIT` flushes to the WAL, new queries switch atomically from seeing `100.0` to seeing `250.0`. If the `INSERT` crashes (say due to a `NOT NULL` error), the whole transaction rolls back and `100.0` stays safely intact.

**Example 3: Edge case — Read Committed vs. Repeatable Read anomaly**

Consider two concurrent sessions checking a table's total balance while another commits an update in between:

```sql reference="Concurrent Anomaly: Non-Repeatable Read under Read Committed"
-- Session A (Read Committed)           -- Session B
BEGIN;
SELECT SUM(balance) FROM ledger; -- 800
                                        BEGIN;
                                        UPDATE ledger SET balance = 600 WHERE acct_id = 1;
                                        COMMIT;
SELECT SUM(balance) FROM ledger; -- 900! (changed mid-transaction!)
COMMIT;
```

Trace why the two isolation levels diverge:
1. Under **Read Committed** (Postgres default), every individual statement takes a fresh snapshot. Session A's first `SELECT` sees `500 + 300 = 800`; after Session B commits `600`, Session A's second `SELECT` takes a new snapshot and sees `600 + 300 = 900` (**non-repeatable read**!).
2. Under **Repeatable Read / Snapshot Isolation**, Session A freezes its snapshot at `BEGIN` (or first statement). Even after Session B commits, Session A's second `SELECT` still reads `800`—critical when generating multi-query financial reports that must reconcile across tables!

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Running `DELETE FROM daily_kpis ...;` followed by `INSERT INTO daily_kpis ...;` in auto-commit mode (no `BEGIN ... COMMIT`)—if the `INSERT` fails or BI users refresh mid-load, the dashboard renders `0` revenue!
- ✅ **Right:** Always wrap multi-step `DELETE + INSERT` refreshes inside an explicit `BEGIN ... COMMIT` transaction (or atomic `CREATE OR REPLACE TABLE` / `MERGE`).

- ❌ **Wrong:** Holding an open `BEGIN` transaction in an application while calling slow external REST APIs or running a 20-minute batch `UPDATE` across millions of rows (blocks concurrent OLTP writers, bloats MVCC dead tuples, and triggers lock timeouts).
- ✅ **Right:** Keep OLTP transactions short (milliseconds), batch massive backfills into chunks (`10,000` rows per commit), and do slow external API work *outside* database transactions.

- ❌ **Wrong:** Updating pairs of accounts (`from_id`, `to_id`) in caller-supplied order inside concurrent money-transfer transactions—causes `A->B` and `B->A` concurrent transfers to deadlock (`ERROR: deadlock detected`).
- ✅ **Right:** Always acquire row locks in deterministic sorted key order (`LEAST(from_id, to_id)` first, `GREATEST(from_id, to_id)` second) and implement exponential-backoff retries for `SerializationError` / `DeadlockDetected`.

- ❌ **Wrong:** Assuming `Repeatable Read` prevents **all** anomalies—under Snapshot Isolation (Postgres `Repeatable Read`), two transactions reading the same rows and updating *disjoint* rows can still cause **write skew**.
- ✅ **Right:** Use `SERIALIZABLE` isolation (with retry logic) or explicit `SELECT ... FOR UPDATE` pessimistic row locks whenever cross-row business invariants must hold under concurrency.

## When to Use & Comparisons

| Concurrency Mechanism | Best For | Trade-off |
|---|---|---|
| **Auto-commit (1 stmt)** | Single `MERGE`, `INSERT`, or `CREATE OR REPLACE` | Unsafe for 2+ dependent `DELETE + INSERT` steps |
| **Explicit `BEGIN ... COMMIT`** | Atomic `DELETE + INSERT` partition swaps & transfers | Must handle errors/`ROLLBACK` cleanly |
| **Read Committed** | Standard high-throughput OLTP web apps | Allows non-repeatable reads within multi-query transactions |
| **Repeatable Read / Snapshot (MVCC)** | Multi-query consistent analytical snapshots & exports | Can raise serialization/update conflict on concurrent row writes |
| **Serializable / `SELECT ... FOR UPDATE`** | Financial ledgers, inventory reservation, strict invariants | Highest contention; requires application retry loop on conflict |

**Rule of thumb:** Always wrap multi-statement pipeline writes in `BEGIN ... COMMIT`. Keep transactions under **Read Committed** or **Snapshot Isolation** for normal workloads, reach for **`SELECT ... FOR UPDATE`** (locking rows in sorted ID order) for single-table balance/inventory decrements, and use **`SERIALIZABLE` + retry** when multi-row invariants cannot tolerate write skew.

## Key Takeaways

- **ACID** guarantees **Atomicity** (all-or-nothing), **Consistency** (constraints hold), **Isolation** (concurrency safety), and **Durability** (WAL survives crashes).
- Wrap multi-step pipeline mutations (`DELETE + INSERT`) inside `BEGIN ... COMMIT` so readers never observe partial or empty-table states.
- **MVCC** keeps readers and writers non-blocking by giving every query a consistent point-in-time snapshot.
- Stronger **isolation levels** (`Read Committed` -> `Repeatable Read` -> `Serializable`) eliminate Dirty Reads, Non-Repeatable Reads, Phantoms, and Write Skew at the cost of retries/contention.
- Prevent deadlocks by acquiring locks in deterministic sorted ID order, and keep write transactions as brief as possible.
