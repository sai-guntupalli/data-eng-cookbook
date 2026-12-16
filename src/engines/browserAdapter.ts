import {
  EXECUTION_LIMITS,
  ExecutionRateLimiter,
  validatePythonSafety,
  validateSqlSafety,
} from './guardrails';
import { DuckDbBrowserSession } from './sql/duckdbSession';
import type {
  ExecutionAdapter,
  ExecutionResult,
  PythonExecutionRequest,
  SqlExecutionRequest,
} from './types';

export const DEFAULT_EXECUTION_TIMEOUT_MS = EXECUTION_LIMITS.defaultTimeoutMs;
export const DEFAULT_PYODIDE_INDEX_URL = 'https://cdn.jsdelivr.net/pyodide/v0.27.5/full/';

export interface WorkerLike {
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage(message: unknown): void;
  terminate(): void;
}

export interface BrowserAdapterDeps {
  createPythonWorker?: () => WorkerLike;
  createDuckDbSession?: () => Pick<DuckDbBrowserSession, 'execute' | 'dispose'>;
  pyodideIndexUrl?: string;
  rateLimit?: { maxRuns: number; windowMs: number } | false;
}

interface PythonWorkerResponse {
  id: string;
  ok: boolean;
  guardrailBlocked?: boolean;
  table?: ExecutionResult['table'];
  value?: unknown;
  stdout: string;
  error?: string;
  durationMs: number;
}

export class BrowserWorkerAdapter implements ExecutionAdapter {
  readonly mode = 'browser' as const;
  private readonly createPythonWorker: () => WorkerLike;
  private readonly createDuckDbSession: () => Pick<DuckDbBrowserSession, 'execute' | 'dispose'>;
  private readonly pyodideIndexUrl: string;
  private readonly rateLimiter: ExecutionRateLimiter | null;

  private pythonWorker: WorkerLike | null = null;
  private duckSession: Pick<DuckDbBrowserSession, 'execute' | 'dispose'> | null = null;
  private reqCounter = 0;
  private activeCancel: (() => void) | null = null;

  constructor(deps: BrowserAdapterDeps = {}) {
    this.createPythonWorker =
      deps.createPythonWorker ??
      (() =>
        new Worker(new URL('./python/pyodide.worker.ts', import.meta.url), {
          type: 'module',
        }));
    this.createDuckDbSession = deps.createDuckDbSession ?? (() => new DuckDbBrowserSession());
    this.pyodideIndexUrl =
      deps.pyodideIndexUrl ??
      (import.meta.env.VITE_PYODIDE_INDEX_URL as string | undefined) ??
      DEFAULT_PYODIDE_INDEX_URL;
    if (deps.rateLimit === false) {
      this.rateLimiter = null;
    } else if (deps.rateLimit) {
      this.rateLimiter = new ExecutionRateLimiter(deps.rateLimit.maxRuns, deps.rateLimit.windowMs);
    } else {
      this.rateLimiter = new ExecutionRateLimiter();
    }
  }

  cancel(): void {
    if (this.activeCancel) {
      const fn = this.activeCancel;
      this.activeCancel = null;
      fn();
    }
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

    if (this.rateLimiter) {
      const rl = this.rateLimiter.checkAndRecord();
      if (!rl.allowed) {
        return {
          ok: false,
          stdout: '',
          error: rl.reason,
          guardrailBlocked: true,
          durationMs: 0,
        };
      }
    }

    this.cancel();

    const start = performance.now();
    const timeoutMs = request.timeoutMs ?? DEFAULT_EXECUTION_TIMEOUT_MS;

    if (!this.duckSession) {
      this.duckSession = this.createDuckDbSession();
    }

    const session = this.duckSession;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let settleEarly:
      | ((outcome: { error: string; timedOut?: boolean; cancelled?: boolean }) => void)
      | null = null;

    const cancelThisRun = () => {
      session.dispose();
      if (this.duckSession === session) {
        this.duckSession = null;
      }
      settleEarly?.({
        error: 'Execution stopped by user. The SQL worker was reset.',
        cancelled: true,
      });
    };
    this.activeCancel = cancelThisRun;

    try {
      const execPromise = session.execute(request.dialect, request.setupSql, request.userSql);
      const controlPromise = new Promise<{
        table?: ExecutionResult['table'];
        error: string;
        guardrailBlocked?: boolean;
        timedOut?: boolean;
        cancelled?: boolean;
      }>((resolve) => {
        settleEarly = resolve;
        timer = setTimeout(() => {
          session.dispose();
          if (this.duckSession === session) {
            this.duckSession = null;
          }
          resolve({
            error: `Execution timed out after ${timeoutMs / 1000}s. The SQL worker was reset.`,
            timedOut: true,
          });
        }, timeoutMs);
      });

      const outcome = await Promise.race([execPromise, controlPromise]);
      const durationMs = Math.round(performance.now() - start);

      if (outcome.error) {
        return {
          ok: false,
          stdout: '',
          error: outcome.error,
          guardrailBlocked: outcome.guardrailBlocked,
          timedOut: 'timedOut' in outcome ? outcome.timedOut : undefined,
          cancelled: 'cancelled' in outcome ? outcome.cancelled : undefined,
          durationMs,
        };
      }
      return { ok: true, table: outcome.table, stdout: '', durationMs };
    } finally {
      if (timer !== null) clearTimeout(timer);
      if (this.activeCancel === cancelThisRun) {
        this.activeCancel = null;
      }
    }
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

    if (this.rateLimiter) {
      const rl = this.rateLimiter.checkAndRecord();
      if (!rl.allowed) {
        return {
          ok: false,
          stdout: '',
          error: rl.reason,
          guardrailBlocked: true,
          durationMs: 0,
        };
      }
    }

    this.cancel();

    const start = performance.now();
    const timeoutMs = request.timeoutMs ?? DEFAULT_EXECUTION_TIMEOUT_MS;
    const reqId = `py-${++this.reqCounter}`;

    if (!this.pythonWorker) {
      this.pythonWorker = this.createPythonWorker();
    }
    const worker = this.pythonWorker;

    return new Promise<ExecutionResult>((resolve) => {
      let settled = false;

      const cleanup = () => {
        clearTimeout(timer);
        if (worker.onmessage === onMessage) worker.onmessage = null;
        if (worker.onerror === onError) worker.onerror = null;
        if (this.activeCancel === cancelThisRun) {
          this.activeCancel = null;
        }
      };

      const cancelThisRun = () => {
        if (settled) return;
        settled = true;
        cleanup();
        worker.terminate();
        if (this.pythonWorker === worker) {
          this.pythonWorker = null;
        }
        resolve({
          ok: false,
          stdout: '',
          error: 'Execution stopped by user. The Python worker was restarted.',
          cancelled: true,
          durationMs: Math.round(performance.now() - start),
        });
      };

      this.activeCancel = cancelThisRun;

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        worker.terminate();
        if (this.pythonWorker === worker) {
          this.pythonWorker = null;
        }
        resolve({
          ok: false,
          stdout: '',
          error: `Execution timed out after ${timeoutMs / 1000}s (possible infinite loop). The Python worker was terminated and will restart on your next run.`,
          timedOut: true,
          durationMs: Math.round(performance.now() - start),
        });
      }, timeoutMs);

      const onMessage = (event: MessageEvent<unknown>) => {
        const msg = event.data as PythonWorkerResponse;
        if (!msg || msg.id !== reqId || settled) return;
        settled = true;
        cleanup();
        resolve({
          ok: msg.ok,
          guardrailBlocked: msg.guardrailBlocked,
          table: msg.table,
          value: msg.value,
          stdout: msg.stdout ?? '',
          error: msg.error,
          durationMs: msg.durationMs ?? Math.round(performance.now() - start),
        });
      };

      const onError = (err: ErrorEvent) => {
        if (settled) return;
        settled = true;
        cleanup();
        worker.terminate();
        if (this.pythonWorker === worker) {
          this.pythonWorker = null;
        }
        resolve({
          ok: false,
          stdout: '',
          error: err.message || 'Python worker crashed unexpectedly.',
          durationMs: Math.round(performance.now() - start),
        });
      };

      worker.onmessage = onMessage;
      worker.onerror = onError;

      worker.postMessage({
        id: reqId,
        runtime: request.runtime,
        indexUrl: this.pyodideIndexUrl,
        packages: request.packages,
        setupCode: request.setupCode,
        userCode: request.userCode,
        entryFn: request.entryFn,
        argsJson: request.argsJson,
      });
    });
  }

  dispose(): void {
    this.cancel();
    if (this.pythonWorker) {
      this.pythonWorker.terminate();
      this.pythonWorker = null;
    }
    if (this.duckSession) {
      this.duckSession.dispose();
      this.duckSession = null;
    }
  }
}
