import type { TableData } from '../content/schemas';

interface DataTableProps {
  table: TableData;
  maxRows?: number;
}

export function DataTable({ table, maxRows = 50 }: DataTableProps) {
  const displayRows = table.rows.slice(0, maxRows);

  return (
    <div
      className="rounded-lg overflow-hidden border"
      style={{
        backgroundColor: 'var(--bg-card)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      {table.name && (
        <div
          className="px-3 py-1.5 text-xs font-mono font-semibold border-b flex items-center justify-between gap-2"
          style={{
            backgroundColor: 'var(--bg-subtle)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-secondary)',
          }}
        >
          <span>{table.name}</span>
          <span
            className="text-xs font-sans font-normal tabular-nums"
            style={{ color: 'var(--text-muted)' }}
          >
            {table.rows.length} {table.rows.length === 1 ? 'row' : 'rows'}
          </span>
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-xs tabular-nums">
          <thead>
            <tr style={{ backgroundColor: 'var(--bg-subtle)' }}>
              {table.columns.map((col, idx) => (
                <th
                  key={`${col}-${idx}`}
                  className="text-left px-3 py-2 font-semibold whitespace-nowrap border-b"
                  style={{
                    color: 'var(--text-secondary)',
                    borderColor: 'var(--border-strong)',
                  }}
                >
                  {col}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {displayRows.length === 0 ? (
              <tr>
                <td
                  colSpan={table.columns.length}
                  className="px-3 py-3 text-center font-mono"
                  style={{ color: 'var(--text-muted)' }}
                >
                  (0 rows)
                </td>
              </tr>
            ) : (
              displayRows.map((row, rIdx) => (
                <tr
                  key={rIdx}
                  className="border-b last:border-b-0"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  {row.map((cell, cIdx) => (
                    <td
                      key={cIdx}
                      className="px-3 py-1.5 font-mono whitespace-nowrap"
                      style={{
                        color: cell === null ? 'var(--text-muted)' : 'var(--text-primary)',
                      }}
                    >
                      {cell === null ? (
                        <span className="italic opacity-80">NULL</span>
                      ) : typeof cell === 'object' ? (
                        JSON.stringify(cell)
                      ) : (
                        String(cell)
                      )}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      {table.rows.length > maxRows && (
        <div
          className="px-3 py-1.5 text-xs border-t tabular-nums"
          style={{
            backgroundColor: 'var(--bg-subtle)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-muted)',
          }}
        >
          Showing {maxRows} of {table.rows.length} rows
        </div>
      )}
    </div>
  );
}
