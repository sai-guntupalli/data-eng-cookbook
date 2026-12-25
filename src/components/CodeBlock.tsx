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
        className="rounded-lg border px-3.5 py-2.5 my-3 font-mono text-xs overflow-x-auto whitespace-pre overscroll-x-contain leading-relaxed"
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
      ? `Runnable ${runtime.toUpperCase()}`
      : mode === 'reference'
        ? `Reference ${language.toUpperCase()}`
        : language.toUpperCase());

  return (
    <div
      data-testid="code-block"
      className="rounded-lg overflow-hidden border my-4 min-w-0 max-w-full"
      style={{
        backgroundColor: 'var(--bg-card)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      <div
        className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b text-xs"
        style={{
          backgroundColor: 'var(--bg-subtle)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <span
          className="inline-flex items-center px-2 py-0.5 rounded-md font-medium whitespace-nowrap"
          style={{
            backgroundColor:
              mode === 'runnable'
                ? 'var(--accent-success-tint)'
                : mode === 'reference'
                  ? 'var(--accent-warning-tint)'
                  : 'var(--bg-card)',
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

        <div className="flex flex-wrap items-center gap-1.5">
          {mode === 'runnable' && dsEntry && setupCode && (
            <button
              type="button"
              onClick={() => setShowSetup((s) => !s)}
              className="wb-btn-secondary h-7 px-2 sm:px-2.5 inline-flex items-center gap-1 text-xs font-medium cursor-pointer whitespace-nowrap shrink-0"
              style={{
                color: showSetup ? 'var(--accent-primary)' : 'var(--text-secondary)',
              }}
            >
              <Database size={12} className="shrink-0" />
              <span>{showSetup ? 'Hide setup' : 'View setup'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => void handleCopy()}
            className="wb-btn-secondary h-7 px-2 sm:px-2.5 inline-flex items-center gap-1 text-xs font-medium cursor-pointer whitespace-nowrap shrink-0"
            style={{
              color: copied ? 'var(--accent-success)' : 'var(--text-secondary)',
            }}
          >
            {copied ? <Check size={12} className="shrink-0" /> : <Copy size={12} className="shrink-0" />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>

          {mode === 'runnable' && runtime && (
            <>
              <button
                type="button"
                disabled={running}
                onClick={() => void handleRun()}
                className="wb-btn-primary h-7 px-2 sm:px-2.5 inline-flex items-center gap-1 text-xs font-medium cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                <Play size={12} className="shrink-0" />
                <span>{running ? 'Running...' : 'Run example'}</span>
              </button>
              {running && (
                <button
                  type="button"
                  onClick={handleStop}
                  aria-label="Stop example execution"
                  className="h-7 px-2 sm:px-2.5 rounded-md inline-flex items-center gap-1 text-xs font-medium cursor-pointer whitespace-nowrap shrink-0"
                  style={{
                    backgroundColor: 'var(--accent-error-tint)',
                    color: 'var(--accent-error)',
                  }}
                >
                  <Square size={11} className="shrink-0" />
                  <span>Stop</span>
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {showSetup && dsEntry && setupCode && (
        <div
          className="border-b p-3 space-y-2 text-xs"
          data-testid="dataset-setup-panel"
          style={{
            backgroundColor: 'var(--bg-card)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium" style={{ color: 'var(--text-secondary)' }}>
              Fixture (<code className="font-mono">{dataset}</code>): {dsEntry.description}
            </span>
            <button
              type="button"
              onClick={() => void handleCopySetup()}
              className="wb-btn-secondary h-6 px-2 inline-flex items-center gap-1 text-xs font-medium cursor-pointer whitespace-nowrap shrink-0"
              style={{
                color: copiedSetup ? 'var(--accent-success)' : 'var(--text-secondary)',
              }}
            >
              {copiedSetup ? <Check size={11} className="shrink-0" /> : <Copy size={11} className="shrink-0" />}
              <span>{copiedSetup ? 'Copied' : 'Copy setup'}</span>
            </button>
          </div>
          <pre
            className="p-3 rounded-md font-mono text-xs overflow-x-auto whitespace-pre overscroll-x-contain m-0 leading-relaxed border"
            style={{
              backgroundColor: 'var(--bg-code)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          >
            <code>{setupCode}</code>
          </pre>
        </div>
      )}

      <pre
        className="p-3 sm:p-4 text-xs sm:text-[13px] font-mono overflow-x-auto whitespace-pre overscroll-x-contain m-0 leading-relaxed"
        style={{
          backgroundColor: 'var(--bg-code)',
          color: 'var(--text-primary)',
        }}
      >
        <code>{code}</code>
      </pre>

      {result && (
        <div
          className="border-t p-3.5 space-y-2 text-xs min-w-0"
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
              {result.ok ? 'Output' : 'Execution error'}
            </span>
            <span className="font-mono tabular-nums" style={{ color: 'var(--text-muted)' }}>
              {result.durationMs} ms
            </span>
          </div>

          {result.error && (
            <pre
              className="p-2.5 rounded-md font-mono text-xs overflow-x-auto whitespace-pre-wrap break-words m-0 leading-relaxed"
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
              data-testid="codeblock-stdout"
              className="p-2.5 rounded-md font-mono text-xs overflow-x-auto whitespace-pre overscroll-x-contain m-0 leading-relaxed"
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
