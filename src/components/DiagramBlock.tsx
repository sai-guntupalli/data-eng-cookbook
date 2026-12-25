import { useMemo, useState } from 'react';
import { ArrowRight, GitBranch } from 'lucide-react';

interface DiagramBlockProps {
  title?: string;
  content: string;
}

interface ParsedFlowStep {
  label: string;
  detail?: string;
}

const BOX_DRAWING_RE = /[┌┐└┘├┤┬┴┼│═║╔╗╚╝╠╣╦╩╬▼▲►◄]/;
const HARD_LINE_RE = /─(?![─]*▶)/;

function parseSimpleFlowChain(content: string): ParsedFlowStep[] | null {
  const trimmed = content.trim();
  if (!trimmed || BOX_DRAWING_RE.test(trimmed)) return null;

  const lines = trimmed
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0 || lines.length > 3) return null;
  if (HARD_LINE_RE.test(trimmed)) return null;

  const singleLine = lines.join(' ');
  const parts = singleLine
    .split(/\s*(?:-->|->|→|─+▶|==>|⇒)\s*/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length < 2 || parts.length > 6) return null;
  if (parts.some((p) => p.length > 64)) return null;

  return parts.map((raw) => {
    const cleaned = raw.replace(/^\[|\]$/g, '').trim();
    const paren = cleaned.match(/^(.+?)\s*\(([^)]+)\)$/);
    if (paren) {
      return { label: paren[1]!.trim(), detail: paren[2]!.trim() };
    }
    return { label: cleaned };
  });
}

export function DiagramBlock({ title, content }: DiagramBlockProps) {
  const flowSteps = useMemo(() => parseSimpleFlowChain(content), [content]);
  const [showRaw, setShowRaw] = useState(false);

  return (
    <figure
      className="my-4 rounded-xl border overflow-hidden"
      data-testid="diagram-block"
      style={{
        backgroundColor: 'var(--bg-card)',
        borderColor: 'var(--border-subtle)',
        boxShadow: 'var(--shadow-card-rest)',
      }}
    >
      <figcaption
        className="flex items-center justify-between gap-2 text-xs font-semibold px-3.5 py-2 border-b"
        style={{
          backgroundColor: 'var(--bg-canvas)',
          color: 'var(--text-primary)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <span className="inline-flex items-center gap-2 min-w-0 truncate">
          <GitBranch size={13} style={{ color: 'var(--accent-primary)' }} className="shrink-0" />
          <span className="truncate">{title ?? 'Visual flow'}</span>
        </span>
        {flowSteps && (
          <button
            type="button"
            onClick={() => setShowRaw((r) => !r)}
            className="text-[11px] font-medium px-2 py-0.5 rounded border cursor-pointer transition-colors shrink-0"
            style={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
          >
            {showRaw ? 'Visual' : 'ASCII'}
          </button>
        )}
      </figcaption>

      {flowSteps && !showRaw ? (
        <div
          data-testid="diagram-flow-cards"
          className="p-4 flex flex-col sm:flex-row sm:flex-wrap items-stretch gap-2"
        >
          {flowSteps.map((step, idx) => (
            <div
              key={`${step.label}-${idx}`}
              className="flex sm:flex-1 min-w-[110px] items-center gap-2"
            >
              <div
                className={`flex-1 rounded-lg border px-3 py-2 space-y-0.5 ${
                  idx === 0
                    ? 'wb-wt-node-primary'
                    : idx === flowSteps.length - 1
                      ? 'wb-wt-node-success'
                      : 'wb-wt-node-default'
                }`}
              >
                <div
                  className="text-xs font-semibold leading-snug"
                  style={{ color: 'var(--text-primary)' }}
                >
                  {step.label}
                </div>
                {step.detail && (
                  <div
                    className="text-[11px] leading-snug"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    {step.detail}
                  </div>
                )}
              </div>
              {idx < flowSteps.length - 1 && (
                <ArrowRight
                  size={13}
                  className="hidden sm:block shrink-0"
                  style={{ color: 'var(--text-muted)' }}
                  aria-hidden="true"
                />
              )}
            </div>
          ))}
        </div>
      ) : (
        <div className="overflow-x-auto" style={{ backgroundColor: 'var(--bg-code)' }}>
          <pre
            className="whitespace-pre font-mono text-xs leading-relaxed m-0 p-4 min-w-max"
            style={{ color: 'var(--text-primary)' }}
          >
            <code>{content}</code>
          </pre>
        </div>
      )}
    </figure>
  );
}
