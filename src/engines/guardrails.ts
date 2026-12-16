export const EXECUTION_LIMITS = {
  maxCodeBytes: 24_000,
  maxCodeLines: 400,
  maxSqlStatements: 12,
  maxResultRows: 2_000,
  maxStdoutChars: 32_768,
  maxJsonResultBytes: 262_144,
  maxRecursionDepth: 200,
  maxSqlRangeLiteral: 200_000,
  maxPythonRangeLiteral: 1_000_000,
  maxSleepSeconds: 5,
  defaultTimeoutMs: 8_000,
  rateLimitMaxRuns: 30,
  rateLimitWindowMs: 15_000,
} as const;

export type GuardrailViolationCode =
  | 'SIZE_LIMIT'
  | 'LINE_LIMIT'
  | 'STATEMENT_LIMIT'
  | 'FORBIDDEN_SQL'
  | 'FORBIDDEN_PYTHON'
  | 'RESOURCE_BOMB'
  | 'RATE_LIMIT';

export type GuardrailCheckResult =
  | { allowed: true }
  | { allowed: false; code: GuardrailViolationCode; reason: string };

const utf8Encoder = new TextEncoder();

function checkSizeAndLines(code: string, label: string): GuardrailCheckResult | null {
  const bytes = utf8Encoder.encode(code).length;
  if (bytes > EXECUTION_LIMITS.maxCodeBytes) {
    return {
      allowed: false,
      code: 'SIZE_LIMIT',
      reason: `${label} exceeds the ${EXECUTION_LIMITS.maxCodeBytes.toLocaleString()}-byte size limit (${bytes.toLocaleString()} bytes).`,
    };
  }
  const lines = code.split(/\r?\n/).length;
  if (lines > EXECUTION_LIMITS.maxCodeLines) {
    return {
      allowed: false,
      code: 'LINE_LIMIT',
      reason: `${label} exceeds the ${EXECUTION_LIMITS.maxCodeLines}-line safety limit (${lines} lines).`,
    };
  }
  return null;
}

function stripSqlComments(sql: string): string {
  // Replace -- comments and /* */ block comments outside single-quoted string literals
  let out = '';
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i];
    const next = sql[i + 1];
    if (ch === "'") {
      out += ch;
      i += 1;
      while (i < sql.length) {
        out += sql[i];
        if (sql[i] === "'") {
          if (sql[i + 1] === "'") {
            out += sql[i + 1];
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }
    if (ch === '-' && next === '-') {
      while (i < sql.length && sql[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < sql.length && !(sql[i] === '*' && sql[i + 1] === '/')) i += 1;
      i += 2;
      out += ' ';
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function stripSqlStringsAndComments(sql: string): string {
  const noComments = stripSqlComments(sql);
  return noComments.replace(/'(?:''|[^'])*'/g, "''");
}

function parseNumericToken(raw: string): number {
  return Number(raw.replace(/_/g, ''));
}

/**
 * Validates SQL code before sending it to the database engine.
 * Blocks external I/O, session/engine mutations, multi-statement floods, and huge generators.
 */
export function validateSqlSafety(userSql: string): GuardrailCheckResult {
  const sizeErr = checkSizeAndLines(userSql, 'SQL query');
  if (sizeErr) return sizeErr;

  const withoutComments = stripSqlComments(userSql);
  if (
    /\b(?:read_csv|read_csv_auto|read_parquet|read_json|read_json_auto|read_ndjson|read_text|read_blob|glob|httpfs)\b/i.test(
      withoutComments,
    ) ||
    /(?:https?|s3|gs|file):\/\//i.test(withoutComments)
  ) {
    return {
      allowed: false,
      code: 'FORBIDDEN_SQL',
      reason: 'External file or network table functions and URIs are disabled in the sandbox.',
    };
  }

  const sanitized = stripSqlStringsAndComments(userSql);
  const statements = sanitized
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
  if (statements.length > EXECUTION_LIMITS.maxSqlStatements) {
    return {
      allowed: false,
      code: 'STATEMENT_LIMIT',
      reason: `SQL batch has ${statements.length} statements (maximum ${EXECUTION_LIMITS.maxSqlStatements} per run).`,
    };
  }

  if (
    /(?:^|;)\s*(?:ATTACH|DETACH|EXPORT\s+DATABASE|IMPORT\s+DATABASE|INSTALL|LOAD|PRAGMA|SET)\b/i.test(
      sanitized,
    ) ||
    /\bCOPY\b[\s\S]*\bTO\b/i.test(sanitized) ||
    /\bCALL\s+pragma_/i.test(sanitized)
  ) {
    return {
      allowed: false,
      code: 'FORBIDDEN_SQL',
      reason:
        'Database attachment, extension loading, PRAGMA, COPY TO, and session SET commands are disabled in the sandbox.',
    };
  }

  const rangeRegex = /\brange\s*\(\s*([\d_]+)/gi;
  let m: RegExpExecArray | null;
  while ((m = rangeRegex.exec(sanitized)) !== null) {
    const val = parseNumericToken(m[1] ?? '0');
    if (val > EXECUTION_LIMITS.maxSqlRangeLiteral) {
      return {
        allowed: false,
        code: 'RESOURCE_BOMB',
        reason: `range(${m[1]}) exceeds the ${EXECUTION_LIMITS.maxSqlRangeLiteral.toLocaleString()}-row safety limit.`,
      };
    }
  }

  const seriesRegex = /\bgenerate_series\s*\(\s*[\d_]+\s*,\s*([\d_]+)/gi;
  while ((m = seriesRegex.exec(sanitized)) !== null) {
    const val = parseNumericToken(m[1] ?? '0');
    if (val > EXECUTION_LIMITS.maxSqlRangeLiteral) {
      return {
        allowed: false,
        code: 'RESOURCE_BOMB',
        reason: `generate_series(..., ${m[1]}) exceeds the ${EXECUTION_LIMITS.maxSqlRangeLiteral.toLocaleString()}-row safety limit.`,
      };
    }
  }

  return { allowed: true };
}

function stripPythonStringsAndComments(code: string): string {
  // Replace Python string literals and # comments with spaces so text inside strings isn't flagged
  let out = '';
  let i = 0;
  const n = code.length;
  while (i < n) {
    const ch = code[i];
    if (ch === '#') {
      while (i < n && code[i] !== '\n') i += 1;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const triple = code[i + 1] === ch && code[i + 2] === ch;
      if (triple) {
        i += 3;
        while (i < n) {
          if (code[i] === '\\') {
            i += 2;
            continue;
          }
          if (code[i] === ch && code[i + 1] === ch && code[i + 2] === ch) {
            i += 3;
            break;
          }
          if (code[i] === '\n') out += '\n';
          i += 1;
        }
        out += "''";
      } else {
        i += 1;
        while (i < n) {
          if (code[i] === '\\') {
            i += 2;
            continue;
          }
          if (code[i] === ch || code[i] === '\n') {
            if (code[i] === '\n') out += '\n';
            i += 1;
            break;
          }
          i += 1;
        }
        out += "''";
      }
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

const BLOCKED_PY_MODULES = new Set([
  'subprocess',
  'ctypes',
  'socket',
  'http',
  'urllib',
  'ftplib',
  'smtplib',
  'webbrowser',
  'multiprocessing',
  'pty',
  'fcntl',
  'mmap',
  'signal',
  'resource',
  'js',
  'pyodide',
  'micropip',
]);

/**
 * Validates Python / PySpark code before running it inside the worker sandbox.
 * Blocks dangerous OS/network/dynamic execution calls and obvious CPU/memory bomb literals.
 */
export function validatePythonSafety(userCode: string): GuardrailCheckResult {
  const sizeErr = checkSizeAndLines(userCode, 'Python script');
  if (sizeErr) return sizeErr;

  const sanitized = stripPythonStringsAndComments(userCode);

  const importFromRegex = /(?:^|[;\n])\s*from\s+([a-zA-Z0-9_.]+)\s+import\b/gm;
  let m: RegExpExecArray | null;
  while ((m = importFromRegex.exec(sanitized)) !== null) {
    const topPkg = (m[1] ?? '').split('.')[0] ?? '';
    if (BLOCKED_PY_MODULES.has(topPkg)) {
      return {
        allowed: false,
        code: 'FORBIDDEN_PYTHON',
        reason: `Importing "${topPkg}" is disabled in the browser coding sandbox.`,
      };
    }
  }

  const importStmtRegex = /(?:^|[;\n])\s*import\s+([^\n;#]+)/gm;
  while ((m = importStmtRegex.exec(sanitized)) !== null) {
    const clause = m[1] ?? '';
    const mods = clause.split(',').map((part) =>
      part
        .trim()
        .split(/\s+/)[0]
        ?.split('.')[0] ?? '',
    );
    for (const topPkg of mods) {
      if (BLOCKED_PY_MODULES.has(topPkg)) {
        return {
          allowed: false,
          code: 'FORBIDDEN_PYTHON',
          reason: `Importing "${topPkg}" is disabled in the browser coding sandbox.`,
        };
      }
    }
  }

  if (
    /\bos\.(?:system|popen|fork|exec\w*|spawn\w*|kill|remove|unlink|rmdir)\s*\(/.test(sanitized) ||
    /\bshutil\.rmtree\s*\(/.test(sanitized) ||
    /(?<![.\w])(?:__import__|eval|exec|compile)\s*\(/.test(sanitized)
  ) {
    return {
      allowed: false,
      code: 'FORBIDDEN_PYTHON',
      reason:
        'Dynamic code execution (__import__/eval/exec/compile) and destructive OS process/file calls are disabled in the sandbox.',
    };
  }

  const rangeRegex = /\brange\s*\(\s*(?:[\d_]+\s*,\s*)?([\d_]+)/g;
  while ((m = rangeRegex.exec(sanitized)) !== null) {
    const bound = parseNumericToken(m[1] ?? '0');
    if (bound >= EXECUTION_LIMITS.maxPythonRangeLiteral) {
      return {
        allowed: false,
        code: 'RESOURCE_BOMB',
        reason: `range(${m[1]}) exceeds the ${(EXECUTION_LIMITS.maxPythonRangeLiteral - 1).toLocaleString()} iteration literal limit.`,
      };
    }
  }

  const sleepRegex = /\bsleep\s*\(\s*([\d._]+)/g;
  while ((m = sleepRegex.exec(sanitized)) !== null) {
    const secs = parseNumericToken(m[1] ?? '0');
    if (secs > EXECUTION_LIMITS.maxSleepSeconds) {
      return {
        allowed: false,
        code: 'RESOURCE_BOMB',
        reason: `time.sleep(${m[1]}) exceeds the ${EXECUTION_LIMITS.maxSleepSeconds}s sleep limit.`,
      };
    }
  }

  if (/(?:[\])'"])\s*\*\s*(?:10\s*\*\*\s*(?:[7-9]|\d{2,})|[\d_]{7,})/.test(sanitized)) {
    return {
      allowed: false,
      code: 'RESOURCE_BOMB',
      reason: 'Large sequence/string multiplication allocation blocked by memory safety guardrail.',
    };
  }

  return { allowed: true };
}

/** Sliding-window execution rate limiter to prevent rapid run-spam / resource exhaustion. */
export class ExecutionRateLimiter {
  private readonly maxRuns: number;
  private readonly windowMs: number;
  private timestamps: number[] = [];

  constructor(
    maxRuns: number = EXECUTION_LIMITS.rateLimitMaxRuns,
    windowMs: number = EXECUTION_LIMITS.rateLimitWindowMs,
  ) {
    this.maxRuns = maxRuns;
    this.windowMs = windowMs;
  }

  checkAndRecord(now: number = Date.now()): GuardrailCheckResult {
    const cutoff = now - this.windowMs;
    this.timestamps = this.timestamps.filter((t) => t > cutoff);
    if (this.timestamps.length >= this.maxRuns) {
      return {
        allowed: false,
        code: 'RATE_LIMIT',
        reason: `Execution rate limit reached (${this.maxRuns} runs per ${Math.round(this.windowMs / 1000)}s). Pause a moment before running again.`,
      };
    }
    this.timestamps.push(now);
    return { allowed: true };
  }
}
