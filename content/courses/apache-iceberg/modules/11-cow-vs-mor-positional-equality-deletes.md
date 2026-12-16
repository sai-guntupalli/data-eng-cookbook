---
id: ice-11-cow-vs-mor-positional-equality-deletes
moduleId: mod-5
order: 2
title: "Copy-on-Write (CoW) vs Merge-on-Read (MoR): Positional vs Equality Deletes"
estimatedMinutes: 16
tags: [Copy-on-Write, Merge-on-Read, Positional Deletes, Equality Deletes, Sequence Numbers]
linkedChallengeIds: [lh-ch-3]
---

## Row-Level Mutations on Immutable Parquet: Copy-on-Write vs. Merge-on-Read

Because Parquet files on cloud object stores like S3 and GCS are **immutable**, you cannot edit a single byte inside an existing `256 MB` Parquet file to delete or update one customer's row. Every open table format therefore faces a fundamental engineering tradeoff between **write amplification** and **read amplification**:

1. **Copy-on-Write (CoW):** To delete or update even 1 row inside a `256 MB` Parquet file, CoW reads the entire `256 MB` file, applies the change in memory, and writes a brand-new `256 MB` Parquet file minus that row. Reads stay blazingly fast (`0` merge overhead), but frequent sparse updates (`10` GDPR deletes per hour across `20` files) waste gigabytes of CPU and S3 write I/O.
2. **Merge-on-Read (MoR):** Leaves the `256 MB` base Parquet file completely untouched and writes a tiny **delete marker file** (~4 KB). Writes finish in seconds with near-zero write amplification, while readers exclude deleted rows on the fly at query time until periodic compaction folds those delete markers into clean base files.

## Positional Delete Files (`(file_path, pos)`)

In Iceberg v2 (`format-version = 2`), **Positional Deletes** (`content = 1` in manifests) store sorted pairs of **`(file_path, pos)`**—the exact S3 URI of the target Parquet file and the 0-based row ordinal (`0, 1, 2, ...`) within that file—plus an optional `row` struct for auditing.

- **How writers produce them:** When Spark or Trino runs `DELETE` or `MERGE` in MoR mode, it scans the matching rows to discover each row's exact `(file_path, pos)` coordinate, sorts the coordinates, and writes a tiny positional delete Parquet file (`~4–50 KB`).
- **How readers reconcile them:** Because positional deletes are sorted by `(file_path, pos)`, a reader scanning `d1.parquet` performs a fast **streaming merge-anti-join** by row ordinal (`delete_seq >= data_seq`), skipping deleted row positions with minimal memory and CPU overhead (`~5–15 ms`).
- **Read amplification risk:** If hundreds of micro-batches emit separate positional delete files pointing to the same data file, readers must open many small delete files until `rewrite_position_delete_files` or `rewrite_data_files` consolidates them (which is why Iceberg v3 replaces multiple positional delete files with a single Puffin **Deletion Vector** bitmap per data file).

## Equality Delete Files & Sequence-Number Ordering (`delete_seq > data_seq`)

**Equality Deletes** (`content = 2` in manifests) store only key column values (such as `order_id = 'ORD-11'`, tracked via `equality_ids` field IDs)—without specifying `file_path` or `pos`. Why? A high-throughput **Apache Flink** CDC pipeline ingesting Kafka Debezium events needs to emit thousands of upserts per second *without* performing expensive point lookups against S3 Parquet files first! An equality delete lets Flink write a tiny delete file blindly (`ORD-11`) alongside the new inserted row (`ORD-11`, updated amount).

Critically, equality deletes rely on Iceberg v2's monotonically increasing commit **sequence numbers** (`data_seq` vs `delete_seq`) using a **strict inequality**:
- A **Positional Delete** applies to `(file_path, pos)` when **`delete_seq >= data_seq`** (it can even be written in the exact same commit snapshot as the data file it targets, or a later snapshot).
- An **Equality Delete** applies to a matching key **only** when **`delete_seq > data_seq`** (strictly greater!).

Why is strict `>` mandatory for equality deletes? Suppose Flink commits a Kafka upsert for `'ORD-11'` in snapshot `seq = 4` (writing equality delete `ORD-11` at `seq = 4` and new row `ORD-11` in `d2.parquet` at `seq = 5`, or in the same snapshot `seq = 4` where `data_seq = 4` and `delete_seq = 4`). Because `4 > 4` is **false** (and `4 > 5` is **false**), the freshly inserted `'ORD-11'` **survives**, while older `'ORD-11'` rows in `d1.parquet` (`data_seq = 1 < 4`) are **deleted**!

```diagram title="CoW vs MoR on Deleting 1 Row From a 256 MB File"
Copy-on-Write (CoW):
  Write: Read 256 MB ──▶ drop 1 row ──▶ Rewrite 256 MB Parquet
  Read : Direct scan (0 reconciliation overhead)

Merge-on-Read (MoR):
  ├── Positional Delete: write ('d1.parquet', pos=0, seq=2) [~4 KB]
  └── Equality Delete  : write (order_id='ORD-11', seq=4)   [~4 KB]
  Read : Exclude rows if pos_del(seq >= data) or eq_del(seq > data)
```

## Read Amplification & Engine Compatibility

Equality deletes maximize write speed at the cost of **high read amplification**: every reader task scanning *any* data file in that partition with `data_seq < delete_seq` must load the equality delete keys into memory and hash-probe every scanned row! If 50 uncompacted equality delete files accumulate across a partition, BI query latency in Trino or Snowflake can degrade `10x–50x` (in fact, several cloud warehouses restrict or penalize uncompacted equality deletes). Always pair streaming equality deletes with frequent `rewrite_data_files` compaction.

## Worked Examples

Using `mor_reconciliation`, let's compare CoW vs. MoR write amplification and reconcile active rows across positional and equality deletes.

Sample input tables (`base_data_rows`, `positional_deletes`, `equality_deletes`):

| `base_data_rows` (`file_path`, `row_pos`, `data_seq`, `order_id`, `amount_usd`) | `positional_deletes` | `equality_deletes` |
|---|---|---|
| `('d1.parquet', 0, 1, 'ORD-10', 120.0)` | `('d1.parquet', 0, seq=2)` | `('ORD-11', seq=4)` |
| `('d1.parquet', 1, 1, 'ORD-11', 250.0)` | | `('ORD-13', seq=4)` |
| `('d1.parquet', 2, 1, 'ORD-12', 75.0)` | | |
| `('d2.parquet', 0, 3, 'ORD-13', 410.0)` | | |
| `('d2.parquet', 1, 5, 'ORD-11', 295.0)` | | |

**Example 1: Basic — comparing write amplification vs. read overhead across strategies**

*(Uses preloaded table `write_amp_metrics` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="mor_reconciliation"
SELECT
  strategy,
  rows_deleted,
  files_touched,
  bytes_written_mb,
  read_anti_join_ms
FROM write_amp_metrics
ORDER BY bytes_written_mb DESC;
```

*Expected output:* Three rows ordered from `Copy-on-Write (CoW)` (`512.0 MB` written, `0 ms` read anti-join) -> `MoR Positional Delete` (`0.04 MB`, `12 ms`) -> `MoR Equality Delete` (`0.02 MB`, `85 ms`).

*Step-by-step trace:*
1. `FROM write_amp_metrics` compares deleting the exact same `3` rows across two `256 MB` base files (`512 MB` total).
2. `Copy-on-Write (CoW)` rewrites both `256 MB` files (`512.0 MB` written) so readers pay `0 ms` reconciliation cost.
3. `MoR Positional Delete` touches `2` files to look up row positions and writes `0.04 MB` of delete coordinates (`12 ms` sorted skip on read).
4. `MoR Equality Delete` touches `0` data files during write (`0.02 MB` written), shifting `85 ms` of hash-probe anti-join work onto readers.

*Why this output happened:* Deleting just `3` rows under CoW rewrote `512 MB` of Parquet files (`0 ms` read overhead), whereas MoR Positional Deletes wrote `0.04 MB` and MoR Equality Deletes wrote `0.02 MB` while pushing anti-join cost to readers (`12 ms` vs `85 ms`).

**Example 2: Practical pipeline case — reconciling active rows with sequence-number rules**

*(Uses preloaded table(s) `base_data_rows`, `positional_deletes`, `equality_deletes` — click **View Setup** to inspect the full input data.)*

```sql runnable="sql" dataset="mor_reconciliation"
SELECT
  b.file_path,
  b.row_pos,
  b.data_seq,
  b.order_id,
  b.account_id,
  b.amount_usd
FROM base_data_rows b
WHERE NOT EXISTS (
  SELECT 1
  FROM positional_deletes p
  WHERE p.file_path = b.file_path
    AND p.row_pos = b.row_pos
    AND p.delete_seq >= b.data_seq
)
AND NOT EXISTS (
  SELECT 1
  FROM equality_deletes e
  WHERE e.order_id = b.order_id
    AND e.delete_seq > b.data_seq
)
ORDER BY b.order_id, b.row_pos;
```

*Expected output:* Two surviving rows: `ORD-11` (`d2.parquet`, `pos 1`, `data_seq = 5`, `$295.0`) and `ORD-12` (`d1.parquet`, `pos 2`, `data_seq = 1`, `$75.0`).

*Step-by-step trace:*
1. `('d1.parquet', pos 0, seq 1, 'ORD-10')`: matched in `positional_deletes` (`d1.parquet, pos 0, delete_seq 2 >= 1`) -> **deleted**.
2. `('d1.parquet', pos 1, seq 1, 'ORD-11')`: matched in `equality_deletes` (`'ORD-11', delete_seq 4 > 1`) -> **deleted**.
3. `('d1.parquet', pos 2, seq 1, 'ORD-12')`: no positional or equality match -> **survives**.
4. `('d2.parquet', pos 0, seq 3, 'ORD-13')`: matched in `equality_deletes` (`'ORD-13', delete_seq 4 > 3`) -> **deleted**.
5. `('d2.parquet', pos 1, seq 5, 'ORD-11')`: key `'ORD-11'` exists in `equality_deletes` (`delete_seq = 4`), **but** `4 > 5` is **FALSE**! The newer re-inserted `ORD-11` (`$295.0`) **survives**!

*Why this output happened:* Look at every row:
- `ORD-10` (`d1.parquet, pos 0, seq 1`) is removed by `pos_deletes` (`seq 2 >= 1`).
- `ORD-11` (`d1.parquet, pos 1, seq 1`) and `ORD-13` (`d2.parquet, pos 0, seq 3`) are removed by `eq_deletes` (`seq 4 > 1` and `4 > 3`).
- `ORD-11` (`d2.parquet, pos 1, seq 5`) **survives** because its `data_seq = 5` is higher than `delete_seq = 4`!
- `ORD-12` survives untouched.

**Example 3: Edge case — configuring MoR in Iceberg v2 and compacting delete files**

```sql reference="Iceberg SQL"
ALTER TABLE prod.orders SET TBLPROPERTIES (
  'format-version' = '2',
  'write.delete.mode' = 'merge-on-read',
  'write.update.mode' = 'merge-on-read',
  'write.merge.mode'  = 'merge-on-read'
);

-- Periodically fold delete files into clean base Parquet files:
CALL system.rewrite_data_files(table => 'prod.orders');
CALL system.rewrite_position_delete_files(table => 'prod.orders');
```

*Why this matters:* Without periodic compaction, uncompacted equality deletes force every reader task to hash-probe all active equality delete files on every query, and uncompacted positional deletes fragment S3 reads across hundreds of tiny delete files!

## Common Mistakes (Wrong vs. Right)

- ❌ **Wrong:** Leaving `'write.delete.mode' = 'copy-on-write'` (the default!) on tables receiving hourly GDPR deletes or frequent sparse `MERGE` updates, rewriting gigabytes or terabytes of Parquet files just to change a handful of rows.
- ✅ **Right:** Switch `'write.delete.mode'`, `'write.update.mode'`, and `'write.merge.mode'` to `'merge-on-read'` for sparse/frequent mutations, and reserve `'copy-on-write'` for coarse daily batch rewrites or read-only BI marts.
- ❌ **Wrong:** Enabling Flink **equality deletes** on a high-throughput CDC table without scheduling frequent compaction (`rewrite_data_files`), causing Trino, Spark, or Snowflake query latencies to spike `10x–50x` (or fail unsupported-equality-delete checks in downstream readers).
- ✅ **Right:** Reserve equality deletes strictly for streaming CDC writers (Flink) that cannot afford read-before-write lookups, and pair them with aggressive scheduled `rewrite_data_files` compaction (which converts/folds deletes into clean base files).
- ❌ **Wrong:** Implementing custom sequence-number reconciliation using `delete_seq >= data_seq` for equality deletes, which accidentally deletes newly inserted rows committed in the same or higher sequence number!
- ✅ **Right:** Always enforce **`delete_seq >= data_seq` for positional deletes** and strictly **`delete_seq > data_seq` for equality deletes**.

## When to Use & Comparisons

| Dimension | Copy-on-Write (CoW) | MoR Positional Deletes | MoR Equality Deletes |
|---|---|---|---|
| **Write Speed / Amp** | Slowest (rewrites full Parquet files) | Fast (writes tiny `(file, pos)` file) | **Fastest** (zero table lookup on write) |
| **Read Speed / Amp** | **Fastest** (`0` reconciliation cost) | Fast (sorted positional skip) | **Slowest** if uncompacted (hash anti-join) |
| **Engine Support** | Universal | Wide (Spark, Trino, Snowflake, DuckDB) | Restricted/penalized in some warehouses |
| **Best Workload** | Daily batch `MERGE`, read-heavy BI | Frequent `UPDATE`/`DELETE`/`MERGE` (Spark/Trino) | Flink streaming CDC + frequent compaction |

**Rule of thumb:** Choose **CoW** when `< 1` mutation batch runs per day per partition or reads outnumber writes 100:1; choose **MoR Positional Deletes** as your default for interactive `DELETE`/`UPDATE`/`MERGE`; choose **MoR Equality Deletes** only for continuous Flink/Kafka CDC streams backed by automated compaction every 15–60 minutes.

## Key Takeaways

- CoW pays rewrite amplification at write time (`0` read overhead); MoR defers reconciliation to read time via tiny delete marker files.
- **Positional deletes** record sorted `(file_path, row_pos)` coordinates and apply when **`delete_seq >= data_seq`**.
- **Equality deletes** record key column values (`equality_ids`) without scanning base files and apply strictly when **`delete_seq > data_seq`**, preserving re-inserted keys at higher sequence numbers.
- Uncompacted equality deletes cause severe read amplification and limited cross-engine support—always pair MoR tables with scheduled `rewrite_data_files` (and `rewrite_position_delete_files`) compaction.
