import { afterEach, describe, expect, it, vi } from 'vitest';
import { BrowserWorkerAdapter, type WorkerLike } from '../../src/engines/browserAdapter';

describe('BrowserWorkerAdapter timeout watchdog and respawn', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('terminates hung Python worker after timeout and respawns fresh worker on next run', async () => {
    vi.useFakeTimers();
    const spawned: Array<{ terminated: boolean; worker: WorkerLike }> = [];

    const adapter = new BrowserWorkerAdapter({
      createPythonWorker: () => {
        const record = {
          terminated: false,
          worker: null as unknown as WorkerLike,
        };
        const w: WorkerLike = {
          onmessage: null,
          onerror: null,
          postMessage(msg: unknown) {
            const req = msg as { id: string; userCode: string };
            if (!req.userCode.includes('while True')) {
              setTimeout(() => {
                w.onmessage?.({
                  data: { id: req.id, ok: true, stdout: 'ok\n', durationMs: 5 },
                } as MessageEvent);
              }, 10);
            }
          },
          terminate() {
            record.terminated = true;
          },
        };
        record.worker = w;
        spawned.push(record);
        return w;
      },
    });

    // 1. Trigger infinite loop -> timeout at 8000ms
    const hungPromise = adapter.runPython({
      runtime: 'python',
      userCode: 'while True: pass',
      timeoutMs: 8000,
    });
    await vi.advanceTimersByTimeAsync(8001);
    const hungResult = await hungPromise;

    expect(hungResult.ok).toBe(false);
    expect(hungResult.error).toContain('timed out');
    expect(spawned).toHaveLength(1);
    expect(spawned[0]?.terminated).toBe(true);

    // 2. Next execution spawns a fresh worker and succeeds
    const nextPromise = adapter.runPython({
      runtime: 'python',
      userCode: 'print("ok")',
    });
    await vi.advanceTimersByTimeAsync(20);
    const nextResult = await nextPromise;

    expect(nextResult.ok).toBe(true);
    expect(nextResult.stdout).toBe('ok\n');
    expect(spawned).toHaveLength(2);
    expect(spawned[1]?.terminated).toBe(false);
  });

  it('terminates hung SQL session after timeout and respawns cleanly', async () => {
    vi.useFakeTimers();
    let disposeCount = 0;
    let createCount = 0;

    const adapter = new BrowserWorkerAdapter({
      createDuckDbSession: () => {
        createCount += 1;
        const idx = createCount;
        return {
          execute: async () => {
            if (idx === 1) {
              return new Promise(() => {
                // never resolves
              });
            }
            return { table: { columns: ['v'], rows: [[42]] } };
          },
          dispose: () => {
            disposeCount += 1;
          },
        };
      },
    });

    const p1 = adapter.runSQL({ dialect: 'duckdb', userSql: 'SELECT 1;', timeoutMs: 8000 });
    await vi.advanceTimersByTimeAsync(8001);
    const r1 = await p1;
    expect(r1.ok).toBe(false);
    expect(r1.error).toContain('timed out');
    expect(disposeCount).toBe(1);

    const r2 = await adapter.runSQL({ dialect: 'duckdb', userSql: 'SELECT 42 AS v;' });
    expect(r2.ok).toBe(true);
    expect(r2.table?.rows).toEqual([[42]]);
    expect(createCount).toBe(2);
  });

  it('blocks unsafe SQL/Python via guardrails before touching workers and supports manual cancel()', async () => {
    let pySpawnCount = 0;
    let duckExecuteCount = 0;
    let cancelledWorkerTerminated = false;

    const adapter = new BrowserWorkerAdapter({
      rateLimit: { maxRuns: 2, windowMs: 10_000 },
      createDuckDbSession: () => ({
        execute: async () => {
          duckExecuteCount += 1;
          return { table: { columns: ['v'], rows: [[1]] } };
        },
        dispose: () => {},
      }),
      createPythonWorker: () => {
        pySpawnCount += 1;
        const idx = pySpawnCount;
        const w: WorkerLike = {
          onmessage: null,
          onerror: null,
          postMessage(msg: unknown) {
            const req = msg as { id: string; userCode: string };
            if (idx >= 2) {
              w.onmessage?.({
                data: { id: req.id, ok: true, stdout: 'recovered\n', durationMs: 2 },
              } as MessageEvent);
            }
          },
          terminate() {
            if (idx === 1) cancelledWorkerTerminated = true;
          },
        };
        return w;
      },
    });

    // 1. Blocked SQL & Python never invoke underlying engines or consume rate-limit quota
    const blockedSql = await adapter.runSQL({
      dialect: 'duckdb',
      userSql: "ATTACH '/tmp/bad.db' AS bad;",
    });
    expect(blockedSql.ok).toBe(false);
    expect(blockedSql.guardrailBlocked).toBe(true);
    expect(duckExecuteCount).toBe(0);

    const blockedPy = await adapter.runPython({
      runtime: 'python',
      userCode: 'import subprocess',
    });
    expect(blockedPy.ok).toBe(false);
    expect(blockedPy.guardrailBlocked).toBe(true);
    expect(pySpawnCount).toBe(0);

    // 2. Manual cancel() settles active run immediately and terminates worker
    const pendingRun = adapter.runPython({
      runtime: 'python',
      userCode: 'x = 1',
    });
    adapter.cancel();
    const cancelledRes = await pendingRun;
    expect(cancelledRes.ok).toBe(false);
    expect(cancelledRes.cancelled).toBe(true);
    expect(cancelledWorkerTerminated).toBe(true);

    // 3. Respawns cleanly for second allowed run, then rate-limits 3rd within window
    const okRun = await adapter.runPython({
      runtime: 'python',
      userCode: 'print("recovered")',
    });
    expect(okRun.ok).toBe(true);
    expect(okRun.stdout).toBe('recovered\n');

    const rateLimited = await adapter.runPython({
      runtime: 'python',
      userCode: 'print("third")',
    });
    expect(rateLimited.ok).toBe(false);
    expect(rateLimited.guardrailBlocked).toBe(true);
    expect(rateLimited.error).toContain('rate limit');
  });
});
