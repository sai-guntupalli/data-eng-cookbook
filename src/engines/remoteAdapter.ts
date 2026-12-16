import { validatePythonSafety, validateSqlSafety } from './guardrails';
import type {
  ExecutionAdapter,
  ExecutionResult,
  PythonExecutionRequest,
  SqlExecutionRequest,
} from './types';

export class RemoteHttpExecutionAdapter implements ExecutionAdapter {
  readonly mode = 'remote' as const;
  private readonly apiUrl: string;
  private activeController: AbortController | null = null;

  constructor(apiUrl: string) {
    this.apiUrl = apiUrl.replace(/\/+$/, '');
  }

  cancel(): void {
    this.activeController?.abort();
    this.activeController = null;
  }

  async runSQL(request: SqlExecutionRequest): Promise<ExecutionResult> {
    const safety = validateSqlSafety(request.userSql);
    if (!safety.allowed) {
      return {
        ok: false,
        stdout: '',
        error: safety.reason,
        guardrailBlocked: true,
        durationMs: 0,
      };
    }
    return this.post('/execute/sql', request);
  }

  async runPython(request: PythonExecutionRequest): Promise<ExecutionResult> {
    const safety = validatePythonSafety(request.userCode);
    if (!safety.allowed) {
      return {
        ok: false,
        stdout: '',
        error: safety.reason,
        guardrailBlocked: true,
        durationMs: 0,
      };
    }
    return this.post('/execute/python', request);
  }

  private async post(path: string, body: unknown): Promise<ExecutionResult> {
    this.cancel();
    const controller = new AbortController();
    this.activeController = controller;
    const start = performance.now();
    try {
      const resp = await fetch(`${this.apiUrl}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (!resp.ok) {
        return {
          ok: false,
          stdout: '',
          error: `Remote execution error (${resp.status} ${resp.statusText})`,
          durationMs: Math.round(performance.now() - start),
        };
      }
      return (await resp.json()) as ExecutionResult;
    } catch (err) {
      const aborted = err instanceof DOMException && err.name === 'AbortError';
      return {
        ok: false,
        stdout: '',
        error: aborted
          ? 'Execution stopped by user.'
          : err instanceof Error
            ? err.message
            : 'Remote execution network failure',
        cancelled: aborted || undefined,
        durationMs: Math.round(performance.now() - start),
      };
    } finally {
      if (this.activeController === controller) {
        this.activeController = null;
      }
    }
  }

  dispose(): void {
    this.cancel();
  }
}
