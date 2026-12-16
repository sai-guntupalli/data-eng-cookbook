import type { RuntimeKind, TableData } from '../content/schemas';

export interface SqlExecutionRequest {
  dialect: 'duckdb' | 'snowflake';
  setupSql?: string;
  userSql: string;
  timeoutMs?: number;
}

export interface PythonExecutionRequest {
  runtime: 'python' | 'pyspark';
  packages?: string[];
  setupCode?: string;
  userCode: string;
  entryFn?: string;
  argsJson?: string;
  timeoutMs?: number;
}

export interface ExecutionResult {
  ok: boolean;
  table?: TableData;
  value?: unknown;
  stdout: string;
  error?: string;
  durationMs: number;
  guardrailBlocked?: boolean;
  timedOut?: boolean;
  cancelled?: boolean;
  truncated?: boolean;
}

export interface ExecutionAdapter {
  readonly mode: 'browser' | 'remote';
  runSQL(request: SqlExecutionRequest): Promise<ExecutionResult>;
  runPython(request: PythonExecutionRequest): Promise<ExecutionResult>;
  cancel?(): void;
  dispose(): void;
}

export function isSqlRuntime(runtime: RuntimeKind): boolean {
  return runtime === 'sql' || runtime === 'snowflake';
}
