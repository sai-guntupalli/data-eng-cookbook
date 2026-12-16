import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import * as duckdbBlocking from '@duckdb/duckdb-wasm/blocking';
import {
  ChallengeFileSchema,
  CourseMetaSchema,
  DatasetMapSchema,
  TableDataSchema,
  type TableData,
} from '../src/content/schemas';
import { parseLessonMarkdown } from '../src/content/markdown';
import { translateSnowflakeSql } from '../src/engines/sql/snowflakeDialect';
import { gradeScalarOutput, gradeTableOutput } from '../src/engines/grader';
import { validatePythonSafety, validateSqlSafety } from '../src/engines/guardrails';

const require = createRequire(import.meta.url);
const COURSES_ROOT = path.resolve(process.cwd(), 'content/courses');
const SHIM_DIR = path.resolve(process.cwd(), 'src/engines/python');

type NodeDuckDb = Awaited<ReturnType<typeof duckdbBlocking.createDuckDB>>;

async function createNodeDuckDb(): Promise<NodeDuckDb> {
  const distDir = path.dirname(require.resolve('@duckdb/duckdb-wasm/blocking'));
  const bundle = await duckdbBlocking.selectBundle({
    mvp: {
      mainModule: path.join(distDir, 'duckdb-mvp.wasm'),
      mainWorker: path.join(distDir, 'duckdb-node-mvp.worker.cjs'),
    },
    eh: {
      mainModule: path.join(distDir, 'duckdb-eh.wasm'),
      mainWorker: path.join(distDir, 'duckdb-node-eh.worker.cjs'),
    },
  });
  const logger = new duckdbBlocking.VoidLogger();
  const db = await duckdbBlocking.createDuckDB(
    {
      mvp: { mainModule: bundle.mainModule, mainWorker: bundle.mainWorker! },
      eh: { mainModule: bundle.mainModule, mainWorker: bundle.mainWorker! },
    },
    logger,
    duckdbBlocking.NODE_RUNTIME,
  );
  await db.instantiate();
  return db;
}

function normalizeCell(val: unknown, fieldTypeStr?: string): string | number | boolean | null {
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
    const low = BigInt(val[0] ?? 0);
    const high = BigInt(val[1] ?? 0);
    return Number((high << 32n) | low);
  }
  if (val instanceof Date) return val.toISOString();
  return String(val);
}

function runNodeSql(
  db: NodeDuckDb,
  dialect: 'duckdb' | 'snowflake',
  setupSql: string | undefined,
  userSql: string,
): TableData {
  const conn = db.connect();
  const schemaName = `test_${Math.random().toString(36).slice(2, 10)}`;
  try {
    conn.query(`CREATE SCHEMA ${schemaName}; USE ${schemaName};`);
    if (setupSql && setupSql.trim()) {
      conn.query(setupSql);
    }
    const translated = dialect === 'snowflake' ? translateSnowflakeSql(userSql) : userSql;
    const result = conn.query(translated);
    const fields = result.schema.fields;
    const columns = fields.map((f) => f.name);
    const fieldTypes = fields.map((f) => String(f.type));
    const rows = result.toArray().map((rowObj) => {
      const rec = rowObj.toJSON() as Record<string, unknown>;
      return columns.map((c, idx) => normalizeCell(rec[c], fieldTypes[idx]));
    });
    return { columns, rows };
  } finally {
    try {
      conn.query(`USE main; DROP SCHEMA IF EXISTS ${schemaName} CASCADE;`);
    } catch {
      // ignore cleanup error
    }
    conn.close();
  }
}

const PYTHON_RUNNER = `
import contextlib, io, json, sys
sys.path.insert(0, sys.argv[1])
payload = json.loads(sys.stdin.read())
if payload["runtime"] == "pyspark":
    from pyspark_shim import install_pyspark_shim
    install_pyspark_shim()
    from pyspark.sql import SparkSession, Window, Row, functions as F
    spark = SparkSession.builder.appName("ci").getOrCreate()
else:
    spark = None

ns = {}
if spark is not None:
    ns.update({"spark": spark, "SparkSession": SparkSession, "Window": Window, "Row": Row, "F": F})

def to_jsonable(obj):
    if obj is None or isinstance(obj, (bool, int, float, str)):
        return obj
    if isinstance(obj, dict):
        return {str(k): to_jsonable(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [to_jsonable(x) for x in obj]
    return str(obj)

buf = io.StringIO()
with contextlib.redirect_stdout(buf):
    if payload.get("setupCode"):
        exec(compile(payload["setupCode"], "<setup>", "exec"), ns)
    exec(compile(payload["userCode"], "<solution>", "exec"), ns)
    entry_fn = payload.get("entryFn")
    out = {"kind": "none"}
    if entry_fn:
        fn = ns[entry_fn]
        args_raw = payload.get("argsJson")
        parsed_args = json.loads(args_raw) if args_raw else []
        if isinstance(parsed_args, dict):
            resolved = [spark.createDataFrame(a["rows"], a["columns"]) for a in parsed_args.get("dataframes", [])]
            resolved.extend(parsed_args.get("args", []))
            ret = fn(*resolved)
        elif isinstance(parsed_args, list):
            ret = fn(*parsed_args)
        else:
            ret = fn(parsed_args)
        if hasattr(ret, "toDictList") and hasattr(ret, "columns"):
            cols = list(ret.columns)
            rows = [[to_jsonable(r.get(c)) for c in cols] for r in ret.toDictList()]
            out = {"kind": "table", "table": {"columns": cols, "rows": rows}}
        else:
            out = {"kind": "value", "value": to_jsonable(ret)}
print(json.dumps(out))
`;

function runNodePython(req: {
  runtime: 'python' | 'pyspark';
  setupCode?: string;
  userCode: string;
  entryFn?: string;
  argsJson?: string;
}): { kind: 'none' | 'table' | 'value'; table?: TableData; value?: unknown } {
  const stdout = execFileSync('python3', ['-c', PYTHON_RUNNER, SHIM_DIR], {
    input: JSON.stringify(req),
    encoding: 'utf-8',
    maxBuffer: 10 * 1024 * 1024,
  });
  return JSON.parse(stdout.trim()) as {
    kind: 'none' | 'table' | 'value';
    table?: TableData;
    value?: unknown;
  };
}

async function main() {
  if (!fs.existsSync(COURSES_ROOT)) {
    console.log('No courses directory found yet; 0 solutions tested.');
    return;
  }

  const flag = process.argv.slice(2).find((a) => a.startsWith('--courses='));
  const courseFilter = flag
    ? new Set(
        flag
          .slice('--courses='.length)
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      )
    : null;

  let courseDirs = fs
    .readdirSync(COURSES_ROOT, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();

  if (courseFilter) {
    courseDirs = courseDirs.filter((d) => courseFilter.has(d));
    for (const req of courseFilter) {
      if (!courseDirs.includes(req)) {
        throw new Error(`Requested course folder "${req}" not found under ${COURSES_ROOT}`);
      }
    }
  }

  if (courseDirs.length === 0) {
    console.log('No courses present; 0 solutions tested.');
    return;
  }

  let db: NodeDuckDb | null = null;
  let passedLabs = 0;
  let passedRunnableExamples = 0;
  const failures: string[] = [];

  try {
    for (const dirName of courseDirs) {
      const courseDir = path.join(COURSES_ROOT, dirName);
      const meta = CourseMetaSchema.parse(
        JSON.parse(fs.readFileSync(path.join(courseDir, 'course.json'), 'utf-8')),
      );
      const datasetsPath = path.join(courseDir, 'datasets.json');
      const datasets = fs.existsSync(datasetsPath)
        ? DatasetMapSchema.parse(JSON.parse(fs.readFileSync(datasetsPath, 'utf-8')))
        : {};

      // 1. Test runnable lesson examples
      for (const mod of meta.modules) {
        for (const lref of mod.lessons) {
          const parsed = parseLessonMarkdown(
            fs.readFileSync(path.join(courseDir, 'modules', lref.file), 'utf-8'),
          );
          for (const block of parsed.runnableBlocks) {
            const ds = block.dataset ? datasets[block.dataset] : undefined;
            try {
              if (block.runtime === 'sql' || block.runtime === 'snowflake') {
                const safety = validateSqlSafety(block.code);
                if (!safety.allowed) {
                  throw new Error(`Guardrail blocked runnable example: ${safety.reason}`);
                }
                if (!db) db = await createNodeDuckDb();
                runNodeSql(
                  db,
                  block.runtime === 'snowflake' ? 'snowflake' : 'duckdb',
                  ds?.setupSql,
                  block.code,
                );
              } else if (block.runtime === 'python' || block.runtime === 'pyspark') {
                const safety = validatePythonSafety(block.code);
                if (!safety.allowed) {
                  throw new Error(`Guardrail blocked runnable example: ${safety.reason}`);
                }
                runNodePython({
                  runtime: block.runtime,
                  setupCode: ds?.setupPython,
                  userCode: block.code,
                });
              }
              passedRunnableExamples += 1;
            } catch (err) {
              failures.push(
                `Lesson runnable [${meta.slug}/${lref.file}#${block.index}]: ${err instanceof Error ? err.message : String(err)}`,
              );
            }
          }
        }
      }

      // 2. Test challenge solutions
      const challengesDir = path.join(courseDir, 'challenges');
      if (fs.existsSync(challengesDir)) {
        for (const file of fs
          .readdirSync(challengesDir)
          .filter((f) => f.endsWith('.json'))
          .sort()) {
          const challenges = ChallengeFileSchema.parse(
            JSON.parse(fs.readFileSync(path.join(challengesDir, file), 'utf-8')),
          );
          for (const ch of challenges) {
            let allTestsPassed = true;
            if (ch.runtime === 'sql' || ch.runtime === 'snowflake') {
              const safety = validateSqlSafety(ch.solutionCode);
              if (!safety.allowed) {
                allTestsPassed = false;
                failures.push(`Challenge [${meta.slug}/${ch.id}] guardrail: ${safety.reason}`);
                continue;
              }
            } else {
              const safety = validatePythonSafety(ch.solutionCode);
              if (!safety.allowed) {
                allTestsPassed = false;
                failures.push(`Challenge [${meta.slug}/${ch.id}] guardrail: ${safety.reason}`);
                continue;
              }
            }
            for (const t of ch.tests) {
              try {
                if (ch.runtime === 'sql' || ch.runtime === 'snowflake') {
                  if (!db) db = await createNodeDuckDb();
                  const actualTable = runNodeSql(
                    db,
                    ch.runtime === 'snowflake' ? 'snowflake' : 'duckdb',
                    t.setupSql ?? ch.setupSql,
                    ch.solutionCode,
                  );
                  const expectedTable = TableDataSchema.parse(t.expected);
                  const grade = gradeTableOutput(actualTable, expectedTable, ch.comparison);
                  if (!grade.passed) {
                    allTestsPassed = false;
                    failures.push(`Challenge [${meta.slug}/${ch.id}/${t.id}]: ${grade.message}`);
                  }
                } else {
                  const res = runNodePython({
                    runtime: ch.runtime,
                    setupCode: t.setupPython ?? ch.setupPython,
                    userCode: ch.solutionCode,
                    entryFn: ch.entryFn,
                    argsJson: t.argsJson,
                  });
                  const maybeTable = TableDataSchema.safeParse(t.expected);
                  if (maybeTable.success && res.table) {
                    const grade = gradeTableOutput(res.table, maybeTable.data, ch.comparison);
                    if (!grade.passed) {
                      allTestsPassed = false;
                      failures.push(`Challenge [${meta.slug}/${ch.id}/${t.id}]: ${grade.message}`);
                    }
                  } else {
                    const grade = gradeScalarOutput(
                      res.table ?? res.value,
                      t.expected,
                      ch.comparison.floatTolerance,
                    );
                    if (!grade.passed) {
                      allTestsPassed = false;
                      failures.push(`Challenge [${meta.slug}/${ch.id}/${t.id}]: ${grade.message}`);
                    }
                  }
                }
              } catch (err) {
                allTestsPassed = false;
                failures.push(
                  `Challenge [${meta.slug}/${ch.id}/${t.id}] threw: ${err instanceof Error ? err.message : String(err)}`,
                );
              }
            }
            if (allTestsPassed) passedLabs += 1;
          }
        }
      }
    }
  } finally {
    if (db) {
      db.reset();
    }
  }

  console.log(
    `Solutions passed: ${passedLabs} challenges, ${passedRunnableExamples} runnable lesson examples.`,
  );
  if (failures.length > 0) {
    console.error(`Failures (${failures.length}):\n` + failures.join('\n'));
    process.exit(1);
  }
}

void main();
