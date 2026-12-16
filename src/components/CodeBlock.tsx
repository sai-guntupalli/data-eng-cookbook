import { useState } from 'react';
import { Check, Copy, Database, Play, Square } from 'lucide-react';
import type { DatasetMap, RuntimeKind } from '../content/schemas';
import { getExecutionAdapter } from '../engines/factory';
import type { ExecutionResult } from '../engines/types';
import { DataTable } from './DataTable';

interface CodeBlockProps {
  code: string;
  language: string;
  mode?: 'runnable' | 'reference' | 'output' | 'plain';
  runtime?: RuntimeKind;
  dataset?: string;
  datasets?: DatasetMap;
  label?: string;
}

export function CodeBlock({
  code,
  language,
  mode = 'plain',
  runtime,
  dataset,
  datasets,
  label,
}: CodeBlockProps) {
  const [copied, setCopied] = useState(false);
  const [copiedSetup, setCopiedSetup] = useState(false);
  const [showSetup, setShowSetup] = useState(false);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<ExecutionResult | null>(null);

  if (mode === 'output') {
    return (
      <pre
        data-testid="output-block"
        className="rounded-xl border px-3.5 py-2.5 my-2.5 font-mono text-xs overflow-x-auto leading-relaxed"
        style={{
          backgroundColor: 'var(--bg-code)',
          borderColor: 'var(--border-subtle)',
          color: 'var(--text-primary)',
        }}
      >
        <code>{code}</code>
      </pre>
    );
  }

  const dsEntry = dataset && datasets ? datasets[dataset] : undefined;
  const setupCode = dsEntry?.setupSql ?? dsEntry?.setupPython;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
    } catch {
      // ignore clipboard errors in headless environments
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  const handleCopySetup = async () => {
    if (!setupCode) return;
    try {
      await navigator.clipboard.writeText(setupCode);
    } catch {
      // ignore clipboard errors in headless environments
    }
    setCopiedSetup(true);
    setTimeout(() => setCopiedSetup(false), 1400);
  };

  const handleRun = async () => {
    if (!runtime || running) return;
    setRunning(true);
    try {
      const adapter = getExecutionAdapter();
      if (runtime === 'sql' || runtime === 'snowflake') {
        const res = await adapter.runSQL({
          dialect: runtime === 'snowflake' ? 'snowflake' : 'duckdb',
          setupSql: dsEntry?.setupSql,
          userSql: code,
        });
        setResult(res);
      } else {
        const res = await adapter.runPython({
          runtime,
          setupCode: dsEntry?.setupPython,
          userCode: code,
        });
        setResult(res);
      }
    } finally {
      setRunning(false);
    }
  };

  const handleStop = () => {
    getExecutionAdapter().cancel?.();
    setRunning(false);
  };

  const badgeText =
    label ??
    (mode === 'runnable' && runtime
      ? `Runnable · ${runtime.toUpperCase()}`
      : mode === 'reference'
        ? `Reference Example · ${language.toUpperCase()}`
        : language.toUpperCase());

  return (
    <div
      className="rounded-xl overflow-hidden border my-3"
      style={{
        backgroundColor: 'var(--bg-card)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      <div
        className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 border-b text-xs"
        style={{
          backgroundColor: 'var(--bg-card)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <span
          className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full font-medium"
          style={{
            backgroundColor:
              mode === 'runnable'
                ? 'var(--accent-success-tint)'
                : mode === 'reference'
                  ? 'var(--accent-warning-tint)'
                  : 'var(--bg-subtle)',
            color:
              mode === 'runnable'
                ? 'var(--accent-success)'
                : mode === 'reference'
                  ? 'var(--accent-warning)'
                  : 'var(--text-secondary)',
          }}
        >
          {badgeText}
        </span>

        <div className="flex items-center gap-2">
          {mode === 'runnable' && dsEntry && setupCode && (
            <button
              type="button"
              onClick={() => setShowSetup((s) => !s)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium cursor-pointer transition"
              style={{
                backgroundColor: showSetup ? 'var(--accent-primary-tint)' : 'var(--bg-subtle)',
                color: showSetup ? 'var(--accent-primary)' : 'var(--text-secondary)',
              }}
            >
              <Database size={12} />
              <span>{showSetup ? 'Hide Setup' : 'View Setup'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => void handleCopy()}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium cursor-pointer transition"
            style={{
              backgroundColor: 'var(--bg-subtle)',
              color: copied ? 'var(--accent-success)' : 'var(--text-secondary)',
            }}
          >
            {copied ? <Check size={12} /> : <Copy size={12} />}
            <span>{copied ? 'Copied!' : 'Copy'}</span>
          </button>

          {mode === 'runnable' && runtime && (
            <>
              <button
                type="button"
                disabled={running}
                onClick={() => void handleRun()}
                className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-medium cursor-pointer transition g-pill-shadow disabled:opacity-60"
                style={{
                  backgroundColor: 'var(--accent-primary)',
                  color: '#ffffff',
                }}
              >
                <Play size={12} />
                <span>{running ? 'Running...' : 'Run Example'}</span>
              </button>
              {running && (
                <button
                  type="button"
                  onClick={handleStop}
                  aria-label="Stop example execution"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium cursor-pointer transition"
                  style={{
                    backgroundColor: 'var(--accent-error-tint)',
                    color: 'var(--accent-error)',
                  }}
                >
                  <Square size={11} />
                  <span>Stop</span>
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {showSetup && dsEntry && setupCode && (
        <div
          className="border-b p-3.5 space-y-2 text-xs"
          data-testid="dataset-setup-panel"
          style={{
            backgroundColor: 'var(--bg-card)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium" style={{ color: 'var(--text-secondary)' }}>
              Preloaded fixture (<code className="font-mono">{dataset}</code>): {dsEntry.description}
            </span>
            <button
              type="button"
              onClick={() => void handleCopySetup()}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium cursor-pointer"
              style={{
                backgroundColor: 'var(--bg-subtle)',
                color: copiedSetup ? 'var(--accent-success)' : 'var(--text-secondary)',
              }}
            >
              {copiedSetup ? <Check size={11} /> : <Copy size={11} />}
              <span>{copiedSetup ? 'Copied Setup' : 'Copy Setup'}</span>
            </button>
          </div>
          <pre
            className="p-3 rounded-lg font-mono text-xs overflow-x-auto m-0 leading-relaxed"
            style={{
              backgroundColor: 'var(--bg-code)',
              color: 'var(--text-primary)',
            }}
          >
            <code>{setupCode}</code>
          </pre>
        </div>
      )}

      <pre
        className="p-3.5 text-xs font-mono overflow-x-auto m-0 leading-relaxed"
        style={{
          backgroundColor: 'var(--bg-code)',
          color: 'var(--text-primary)',
        }}
      >
        <code>{code}</code>
      </pre>

      {result && (
        <div
          className="border-t p-3.5 space-y-2 text-xs"
          style={{
            backgroundColor: 'var(--bg-card)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div className="flex items-center justify-between">
            <span
              className="font-semibold"
              style={{ color: result.ok ? 'var(--accent-success)' : 'var(--accent-error)' }}
            >
              {result.ok ? 'Output' : 'Execution Error'}
            </span>
            <span className="font-mono" style={{ color: 'var(--text-muted)' }}>
              {result.durationMs} ms
            </span>
          </div>

          {result.error && (
            <pre
              className="p-2.5 rounded-lg font-mono text-xs overflow-x-auto whitespace-pre-wrap m-0"
              style={{
                backgroundColor: 'var(--accent-error-tint)',
                color: 'var(--accent-error)',
              }}
            >
              {result.error}
            </pre>
          )}

          {result.stdout && (
            <pre
              className="p-2.5 rounded-lg font-mono text-xs overflow-x-auto whitespace-pre-wrap m-0"
              style={{
                backgroundColor: 'var(--bg-code)',
                color: 'var(--text-primary)',
              }}
            >
              {result.stdout}
            </pre>
          )}

          {result.table && <DataTable table={result.table} />}
        </div>
      )}
    </div>
  );
}
