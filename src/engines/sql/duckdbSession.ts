import type { TableData } from '../../content/schemas';
import { EXECUTION_LIMITS } from '../guardrails';
import { translateSnowflakeSql } from './snowflakeDialect';

export interface DuckDbRunnerOptions {
  onBeforeExecute?: () => void;
}

interface DuckDbBundleAssets {
  mvpWasm: string;
  mvpWorker: string;
  ehWasm: string;
  ehWorker: string;
}

let cachedAssetsPromise: Promise<DuckDbBundleAssets> | null = null;

async function getAssets(): Promise<DuckDbBundleAssets> {
  if (!cachedAssetsPromise) {
    cachedAssetsPromise = Promise.all([
      import('@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm?url'),
      import('@duckdb/duckdb-wasm/dist/duckdb-browser-mvp.worker.js?url'),
      import('@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url'),
      import('@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url'),
    ]).then(([mvpWasm, mvpWorker, ehWasm, ehWorker]) => ({
      mvpWasm: mvpWasm.default,
      mvpWorker: mvpWorker.default,
      ehWasm: ehWasm.default,
      ehWorker: ehWorker.default,
    }));
  }
  return cachedAssetsPromise;
}

function normalizeArrowCell(val: unknown, fieldTypeStr?: string): string | number | boolean | null {
  if (val === null || val === undefined) return null;
  if (typeof val === 'bigint') return Number(val);
  if (typeof val === 'number') return Number.isNaN(val) ? null : val;
  if (typeof val === 'boolean') return val;
  if (typeof val === 'string') {
    if (
      fieldTypeStr &&
      /^(Decimal|Int|Uint|Float|FloatingPoint)/i.test(fieldTypeStr) &&
      /^-?\d+(?:\.\d+)?$/.test(val)
    ) {
      return Number(val);
    }
    return val;
  }
  if (val instanceof Uint32Array && val.length >= 2) {
    // Convert little-endian 64/128-bit Arrow integer array to Number
    const low = BigInt(val[0] ?? 0);
    const high = BigInt(val[1] ?? 0);
    return Number((high << 32n) | low);
  }
  if (val instanceof Date) return val.toISOString();
  return String(val);
}

export class DuckDbBrowserSession {
  private worker: Worker | null = null;
  private dbPromise: Promise<import('@duckdb/duckdb-wasm').AsyncDuckDB> | null = null;

  private async getDb(): Promise<import('@duckdb/duckdb-wasm').AsyncDuckDB> {
    if (!this.dbPromise) {
      this.dbPromise = (async () => {
        const duckdb = await import('@duckdb/duckdb-wasm');
        const assets = await getAssets();
        const bundle = await duckdb.selectBundle({
          mvp: {
            mainModule: assets.mvpWasm,
            mainWorker: assets.mvpWorker,
          },
          eh: {
            mainModule: assets.ehWasm,
            mainWorker: assets.ehWorker,
          },
        });
        const workerUrl = bundle.mainWorker;
        if (!workerUrl) {
          throw new Error('DuckDB-Wasm worker bundle unavailable');
        }
        this.worker = new Worker(workerUrl);
        const logger = new duckdb.VoidLogger();
        const db = new duckdb.AsyncDuckDB(logger, this.worker);
        await db.instantiate(bundle.mainModule, bundle.pthreadWorker);
        return db;
      })();
    }
    return this.dbPromise;
  }

  async execute(
    dialect: 'duckdb' | 'snowflake',
    setupSql: string | undefined,
    userSql: string,
  ): Promise<{ table?: TableData; error?: string; guardrailBlocked?: boolean }> {
    const db = await this.getDb();
    const conn = await db.connect();
    const schemaName = `run_${Math.random().toString(36).slice(2, 10)}`;
    try {
      // Fresh schema isolation per execution
      await conn.query(`CREATE SCHEMA ${schemaName}; USE ${schemaName};`);

      // Apply per-session resource guardrails inside the sandbox (ignore if unsupported)
      try {
        await conn.query(`SET memory_limit = '256MB';`);
        await conn.query(`SET max_expression_depth = 200;`);
      } catch {
        // ignore if setting is read-only or unsupported in this bundle
      }

      if (setupSql && setupSql.trim()) {
        await conn.query(setupSql);
      }

      const translated = dialect === 'snowflake' ? translateSnowflakeSql(userSql) : userSql;
      const arrowResult = await conn.query(translated);
      if (arrowResult.numRows > EXECUTION_LIMITS.maxResultRows) {
        return {
          error: `Query returned ${arrowResult.numRows.toLocaleString()} rows, exceeding the ${EXECUTION_LIMITS.maxResultRows.toLocaleString()}-row safety limit. Add a LIMIT clause or tighten your filter.`,
          guardrailBlocked: true,
        };
      }

      const fields = arrowResult.schema.fields;
      const columns = fields.map((f) => f.name);
      const fieldTypes = fields.map((f) => String(f.type));
      const rawRows = arrowResult.toArray();
      const rows = rawRows.map((rowObj) => {
        const rec = rowObj.toJSON() as Record<string, unknown>;
        return columns.map((col, idx) => normalizeArrowCell(rec[col], fieldTypes[idx]));
      });

      return { table: { columns, rows } };
    } catch (err) {
      return {
        error: err instanceof Error ? err.message : String(err),
      };
    } finally {
      try {
        await conn.query(`USE main; DROP SCHEMA IF EXISTS ${schemaName} CASCADE;`);
      } catch {
        // ignore cleanup failure if terminated
      }
      await conn.close();
    }
  }

  dispose(): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.dbPromise = null;
  }
}
