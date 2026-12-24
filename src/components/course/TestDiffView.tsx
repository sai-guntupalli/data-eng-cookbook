import type { DiffCellValue, GradeDiff } from '../../engines/grader';

interface TestDiffViewProps {
  diff: GradeDiff;
  testName?: string;
}

function fmtCell(val: DiffCellValue | undefined): string {
  if (val === undefined) return '—';
  if (val === null) return 'NULL';
  return String(val);
}

function fmtScalar(val: unknown): string {
  if (val === undefined) return 'undefined';
  try {
    return JSON.stringify(val, null, 2);
  } catch {
    return String(val);
  }
}

export function TestDiffView({ diff, testName }: TestDiffViewProps) {
  if (diff.kind === 'scalar') {
    return (
      <div
        data-testid="test-diff-view"
        className="rounded-lg border p-3 space-y-2 text-xs"
        style={{
          backgroundColor: 'var(--bg-canvas)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
            Output Diff{testName ? ` · ${testName}` : ''}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div
            className="rounded-md border p-2.5 space-y-1 min-w-0"
            style={{
              backgroundColor: 'var(--accent-error-tint)',
              borderColor: 'color-mix(in srgb, var(--accent-error) 35%, transparent)',
            }}
          >
            <div className="font-semibold text-[11px]" style={{ color: 'var(--accent-error)' }}>
              Your Output
            </div>
            <pre
              className="font-mono text-[11px] overflow-x-auto m-0 leading-relaxed whitespace-pre-wrap break-all"
              style={{ color: 'var(--text-primary)' }}
            >
              {fmtScalar(diff.actual)}
            </pre>
          </div>

          <div
            className="rounded-md border p-2.5 space-y-1 min-w-0"
            style={{
              backgroundColor: 'var(--accent-success-tint)',
              borderColor: 'color-mix(in srgb, var(--accent-success) 35%, transparent)',
            }}
          >
            <div className="font-semibold text-[11px]" style={{ color: 'var(--accent-success)' }}>
              Expected Output
            </div>
            <pre
              className="font-mono text-[11px] overflow-x-auto m-0 leading-relaxed whitespace-pre-wrap break-all"
              style={{ color: 'var(--text-primary)' }}
            >
              {fmtScalar(diff.expected)}
            </pre>
          </div>
        </div>
      </div>
    );
  }

  const colMismatch =
    diff.columns.length !== diff.actualColumns.length ||
    diff.columns.some((c, idx) => c.toLowerCase() !== (diff.actualColumns[idx] ?? '').toLowerCase());

  return (
    <div
      data-testid="test-diff-view"
      className="rounded-lg border p-3 space-y-2.5 text-xs"
      style={{
        backgroundColor: 'var(--bg-canvas)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
          Expected vs. Actual Diff{testName ? ` · ${testName}` : ''}
        </span>
        <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-semibold">
          <span
            className="px-1.5 py-0.5 rounded"
            style={{ backgroundColor: 'var(--accent-error-tint)', color: 'var(--accent-error)' }}
          >
            Actual / Extra
          </span>
          <span
            className="px-1.5 py-0.5 rounded"
            style={{
              backgroundColor: 'var(--accent-success-tint)',
              color: 'var(--accent-success)',
            }}
          >
            Expected / Missing
          </span>
        </div>
      </div>

      {colMismatch && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] font-mono">
          <div
            className="rounded border px-2.5 py-1.5"
            style={{
              backgroundColor: 'var(--accent-error-tint)',
              borderColor: 'color-mix(in srgb, var(--accent-error) 35%, transparent)',
              color: 'var(--text-primary)',
            }}
          >
            <span className="font-sans font-semibold mr-1.5" style={{ color: 'var(--accent-error)' }}>
              Got cols:
            </span>
            [{diff.actualColumns.join(', ')}]
          </div>
          <div
            className="rounded border px-2.5 py-1.5"
            style={{
              backgroundColor: 'var(--accent-success-tint)',
              borderColor: 'color-mix(in srgb, var(--accent-success) 35%, transparent)',
              color: 'var(--text-primary)',
            }}
          >
            <span
              className="font-sans font-semibold mr-1.5"
              style={{ color: 'var(--accent-success)' }}
            >
              Expected cols:
            </span>
            [{diff.columns.join(', ')}]
          </div>
        </div>
      )}

      <div
        className="overflow-x-auto rounded-md border"
        style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)' }}
      >
        <table className="w-full text-left border-collapse text-[11px] tabular-nums">
          <thead>
            <tr
              className="border-b"
              style={{
                backgroundColor: 'var(--bg-subtle)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <th
                className="px-2.5 py-1.5 font-semibold whitespace-nowrap"
                style={{ color: 'var(--text-secondary)' }}
              >
                Row
              </th>
              <th
                className="px-2.5 py-1.5 font-semibold whitespace-nowrap"
                style={{ color: 'var(--text-secondary)' }}
              >
                Status
              </th>
              {diff.columns.map((col, idx) => (
                <th
                  key={`${col}-${idx}`}
                  className="px-2.5 py-1.5 font-mono font-semibold whitespace-nowrap"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {col}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {diff.rows.map((row) => {
              const rowBg =
                row.status === 'missing'
                  ? 'var(--accent-success-tint)'
                  : row.status === 'extra'
                    ? 'var(--accent-error-tint)'
                    : row.status === 'mismatch'
                      ? 'var(--accent-warning-tint)'
                      : 'transparent';
              const badgeColor =
                row.status === 'missing'
                  ? 'var(--accent-success)'
                  : row.status === 'extra'
                    ? 'var(--accent-error)'
                    : row.status === 'mismatch'
                      ? 'var(--accent-warning)'
                      : 'var(--text-muted)';
              const statusLabel =
                row.status === 'missing'
                  ? 'Missing'
                  : row.status === 'extra'
                    ? 'Extra'
                    : row.status === 'mismatch'
                      ? 'Mismatch'
                      : 'Match';
              const mismatchSet = new Set(row.mismatchedCols);

              return (
                <tr
                  key={row.rowIndex}
                  className="border-b last:border-b-0"
                  style={{ backgroundColor: rowBg, borderColor: 'var(--border-subtle)' }}
                >
                  <td
                    className="px-2.5 py-1.5 font-mono whitespace-nowrap"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    {row.rowIndex + 1}
                  </td>
                  <td className="px-2.5 py-1.5 whitespace-nowrap font-semibold" style={{ color: badgeColor }}>
                    {statusLabel}
                  </td>
                  {diff.columns.map((_, cIdx) => {
                    const isDiffCell = mismatchSet.has(cIdx);
                    const actVal = row.actualRow?.[cIdx];
                    const expVal = row.expectedRow?.[cIdx];
                    return (
                      <td key={cIdx} className="px-2.5 py-1.5 font-mono whitespace-nowrap">
                        {row.status === 'missing' ? (
                          <span style={{ color: 'var(--accent-success)' }}>
                            {fmtCell(expVal)}
                          </span>
                        ) : row.status === 'extra' ? (
                          <span style={{ color: 'var(--accent-error)' }}>
                            {fmtCell(actVal)}
                          </span>
                        ) : isDiffCell ? (
                          <span className="inline-flex flex-col leading-tight gap-0.5">
                            <span
                              className="px-1 rounded"
                              style={{
                                backgroundColor: 'var(--accent-error-tint)',
                                color: 'var(--accent-error)',
                              }}
                            >
                              Got: {fmtCell(actVal)}
                            </span>
                            <span
                              className="px-1 rounded"
                              style={{
                                backgroundColor: 'var(--accent-success-tint)',
                                color: 'var(--accent-success)',
                              }}
                            >
                              Exp: {fmtCell(expVal)}
                            </span>
                          </span>
                        ) : (
                          <span style={{ color: 'var(--text-primary)' }}>
                            {fmtCell(expVal ?? actVal)}
                          </span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
