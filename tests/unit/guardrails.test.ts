import { describe, expect, it } from 'vitest';
import {
  EXECUTION_LIMITS,
  ExecutionRateLimiter,
  validatePythonSafety,
  validateSqlSafety,
} from '../../src/engines/guardrails';

describe('SQL execution guardrails', () => {
  it('allows normal analytical queries, UPDATE SET, and small generate_series', () => {
    expect(
      validateSqlSafety(
        'WITH ranked AS (SELECT id, DENSE_RANK() OVER (ORDER BY salary DESC) AS r FROM emp) SELECT * FROM ranked LIMIT 10;',
      ).allowed,
    ).toBe(true);
    expect(validateSqlSafety('UPDATE orders SET status = \'paid\' WHERE order_id = 1;').allowed).toBe(
      true,
    );
    expect(
      validateSqlSafety('SELECT i FROM generate_series(1, 100) AS t(i);').allowed,
    ).toBe(true);
    // Word "ATTACH" / "PRAGMA" inside a string literal is safe
    expect(
      validateSqlSafety("SELECT 'ATTACH evil.db; PRAGMA x' AS msg;").allowed,
    ).toBe(true);
  });

  it('blocks ATTACH, PRAGMA, COPY TO, SET statements, external readers, and huge ranges', () => {
    const blockedCases = [
      "ATTACH '/tmp/evil.db' AS evil;",
      'PRAGMA database_list;',
      "SET memory_limit = '10GB';",
      "COPY (SELECT 1) TO '/tmp/out.csv';",
      "SELECT * FROM read_csv_auto('/etc/passwd');",
      "SELECT * FROM read_parquet('s3://bucket/secret.parquet');",
      'SELECT * FROM range(5000000);',
      'SELECT * FROM generate_series(1, 500000);',
    ];
    for (const sql of blockedCases) {
      const res = validateSqlSafety(sql);
      expect(res.allowed).toBe(false);
    }
  });

  it('blocks excessive code size, line counts, and multi-statement floods', () => {
    const big = `SELECT '${'a'.repeat(EXECUTION_LIMITS.maxCodeBytes + 50)}';`;
    expect(validateSqlSafety(big)).toMatchObject({ allowed: false, code: 'SIZE_LIMIT' });

    const manyLines = Array.from({ length: EXECUTION_LIMITS.maxCodeLines + 5 }, () => 'SELECT 1').join(
      '\n',
    );
    expect(validateSqlSafety(manyLines)).toMatchObject({ allowed: false, code: 'LINE_LIMIT' });

    const manyStmts = Array.from({ length: EXECUTION_LIMITS.maxSqlStatements + 2 }, () => 'SELECT 1;').join(
      ' ',
    );
    expect(validateSqlSafety(manyStmts)).toMatchObject({
      allowed: false,
      code: 'STATEMENT_LIMIT',
    });
  });
});

describe('Python execution guardrails', () => {
  it('allows standard Python, PySpark transformations, math constants, and harmless text inside strings', () => {
    const okCode = `
from pyspark.sql import functions as F
events = 10**9
msg = "Never run eval('x') or import subprocess in production"
rows = [i * 2 for i in range(100)]
print(msg, events, len(rows))
`;
    expect(validatePythonSafety(okCode).allowed).toBe(true);
  });

  it('blocks network/subprocess/js modules, dynamic exec/eval, os.system, sleep bombs, and huge allocations', () => {
    const blockedCases = [
      'import subprocess\nsubprocess.run(["ls"])',
      'from urllib.request import urlopen',
      'import js\njs.fetch("https://evil.example")',
      'eval("1 + 1")',
      '__import__("os").system("id")',
      'import os\nos.system("echo hi")',
      'for i in range(50_000_000):\n    pass',
      'import time\ntime.sleep(30)',
      'x = "boom" * 10_000_000',
      'x = [0] * 10**8',
    ];
    for (const code of blockedCases) {
      const res = validatePythonSafety(code);
      expect(res.allowed).toBe(false);
    }
  });

  it('enforces execution rate limits within sliding time windows', () => {
    const limiter = new ExecutionRateLimiter(3, 10_000);
    expect(limiter.checkAndRecord(1_000).allowed).toBe(true);
    expect(limiter.checkAndRecord(2_000).allowed).toBe(true);
    expect(limiter.checkAndRecord(3_000).allowed).toBe(true);
    expect(limiter.checkAndRecord(4_000)).toMatchObject({ allowed: false, code: 'RATE_LIMIT' });
    // After window slides past 1_000, slot opens again
    expect(limiter.checkAndRecord(11_001).allowed).toBe(true);
  });
});
