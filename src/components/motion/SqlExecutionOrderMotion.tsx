import { MotionExplainerPlayer, type MotionScene } from './MotionExplainerPlayer';
import { easeInOut, MOTION_COLORS } from './math';

const DURATION_SEC = 22;

const SCENES: MotionScene[] = [
  {
    id: 'from',
    label: 'FROM / JOIN',
    startSec: 0,
    endSec: 4.5,
    caption:
      'SQL starts at FROM/JOIN — NOT SELECT. All 6 raw rows from orders enter the pipeline first.',
    codeSnippet: 'FROM orders  -- Step 1: load 6 raw rows',
  },
  {
    id: 'where',
    label: 'WHERE',
    startSec: 4.5,
    endSec: 9,
    caption:
      'WHERE filters individual rows BEFORE grouping. The 2 cancelled rows are dropped immediately; SELECT aliases do NOT exist yet!',
    codeSnippet: "WHERE status = 'paid'  -- Drops 2 cancelled rows; 4 remain",
  },
  {
    id: 'group',
    label: 'GROUP BY',
    startSec: 9,
    endSec: 13.5,
    caption:
      'GROUP BY folds the 4 surviving rows into 3 country buckets and computes SUM(amt) per bucket.',
    codeSnippet: 'GROUP BY country  -- US: 180, IN: 120, UK: 40',
  },
  {
    id: 'having',
    label: 'HAVING',
    startSec: 13.5,
    endSec: 17.5,
    caption:
      'HAVING filters entire grouped buckets (not raw rows). UK (total = 40 < 100) is dropped cleanly.',
    codeSnippet: 'HAVING SUM(amt) >= 100  -- Drops UK (40); keeps US & IN',
  },
  {
    id: 'select-order',
    label: 'SELECT / ORDER',
    startSec: 17.5,
    endSec: 22,
    caption:
      'Only NOW does SELECT compute expressions & aliases (rev), followed by ORDER BY rev DESC and LIMIT.',
    codeSnippet: 'SELECT country, SUM(amt) AS rev ORDER BY rev DESC LIMIT 2',
  },
];

const RAW_ROWS = [
  { id: 1, country: 'US', amt: 100, status: 'paid' },
  { id: 2, country: 'US', amt: 80, status: 'paid' },
  { id: 3, country: 'US', amt: 50, status: 'cancelled' },
  { id: 4, country: 'IN', amt: 120, status: 'paid' },
  { id: 5, country: 'UK', amt: 40, status: 'paid' },
  { id: 6, country: 'UK', amt: 90, status: 'cancelled' },
] as const;

function renderRows(t: number, dropCancelled: boolean) {
  const dropU = dropCancelled ? easeInOut((t - 5.0) / 1.4) : 0;
  return (
    <g>
      <rect x="28" y="16" width="744" height="46" rx="10" fill="var(--bg-card)" stroke="var(--border-subtle)" />
      <text x="44" y="44" fontSize="13.5" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-sans)">
        {dropCancelled ? "Scene 2: WHERE status = 'paid' (Row Filter)" : 'Scene 1: FROM orders (6 Raw Rows)'}
      </text>
      <text x="756" y="44" textAnchor="end" fontSize="12" fontWeight="700" fontFamily="var(--font-mono)" fill={dropCancelled ? 'var(--accent-error)' : 'var(--accent-primary)'}>
        {dropCancelled ? '4 kept · 2 dropped' : '6 rows enter'}
      </text>

      {RAW_ROWS.map((r, i) => {
        const y = 86 + i * 52;
        const isCancelled = r.status === 'cancelled';
        const dimOp = dropCancelled && isCancelled ? Math.max(0.28, 1 - dropU * 0.72) : 1;
        return (
          <g key={r.id} opacity={dimOp}>
            <rect
              x="76"
              y={y}
              width="648"
              height="40"
              rx="9"
              fill={dropCancelled && isCancelled ? 'var(--accent-error-tint)' : 'var(--bg-card)'}
              stroke={dropCancelled && isCancelled ? 'var(--accent-error)' : 'var(--border-subtle)'}
              strokeWidth="1.4"
            />
            <text x="104" y={y + 25} fontSize="12.5" fontWeight="700" fontFamily="var(--font-mono)" fill="var(--text-primary)">
              #{r.id}
            </text>
            <text x="180" y={y + 25} fontSize="12.5" fontWeight="700" fontFamily="var(--font-mono)" fill={MOTION_COLORS[r.country === 'US' ? 0 : r.country === 'IN' ? 1 : 2]}>
              {r.country}
            </text>
            <text x="290" y={y + 25} fontSize="12.5" fontFamily="var(--font-mono)" fill="var(--text-primary)">
              amt = {r.amt}
            </text>
            <text x="460" y={y + 25} fontSize="12" fontFamily="var(--font-mono)" fill={isCancelled ? 'var(--accent-error)' : 'var(--accent-success)'}>
              status = &apos;{r.status}&apos;
            </text>
            {dropCancelled && (
              <text x="696" y={y + 25} textAnchor="end" fontSize="11.5" fontWeight="700" fontFamily="var(--font-mono)" fill={isCancelled ? 'var(--accent-error)' : 'var(--accent-success)'}>
                {isCancelled ? '✕ DROPPED' : '✓ KEPT'}
              </text>
            )}
            {dropCancelled && isCancelled && dropU > 0.25 && (
              <line x1="94" y1={y + 20} x2="600" y2={y + 20} stroke="var(--accent-error)" strokeWidth="2.2" />
            )}
          </g>
        );
      })}
    </g>
  );
}

function renderGroups(t: number, applyHaving: boolean, showFinal: boolean) {
  const dropUkU = applyHaving ? easeInOut((t - 14.0) / 1.0) : 0;
  const groups = [
    { key: 'US', detail: '100 + 80', sum: 180, color: MOTION_COLORS[0], drop: false },
    { key: 'IN', detail: '120', sum: 120, color: MOTION_COLORS[1], drop: false },
    { key: 'UK', detail: '40', sum: 40, color: MOTION_COLORS[2], drop: true },
  ];

  const headerTitle = showFinal
    ? 'Scene 5: SELECT Alias, ORDER BY rev DESC, LIMIT 2'
    : applyHaving
      ? 'Scene 4: HAVING SUM(amt) >= 100 (Bucket Filter)'
      : 'Scene 3: GROUP BY country (3 Buckets)';

  return (
    <g>
      <rect x="28" y="16" width="744" height="46" rx="10" fill="var(--bg-card)" stroke={showFinal ? 'var(--accent-success)' : 'var(--border-subtle)'} strokeWidth="1.5" />
      <text x="44" y="44" fontSize="13.5" fontWeight="700" fill={showFinal ? 'var(--accent-success)' : 'var(--text-primary)'} fontFamily="var(--font-sans)">
        {headerTitle}
      </text>

      {groups.map((g, i) => {
        if (showFinal && g.drop) return null;
        const y = showFinal ? 132 + i * 96 : 108 + i * 92;
        const op = applyHaving && !showFinal && g.drop ? Math.max(0.3, 1 - dropUkU * 0.7) : 1;
        return (
          <g key={g.key} opacity={op}>
            <rect
              x="76"
              y={y}
              width="648"
              height="68"
              rx="12"
              fill={applyHaving && !showFinal && g.drop ? 'var(--accent-error-tint)' : 'var(--bg-card)'}
              stroke={showFinal ? 'var(--accent-success)' : g.color}
              strokeWidth="2"
            />
            <rect x="98" y={y + 18} width="66" height="32" rx="7" fill={g.color} />
            <text x="131" y={y + 39} textAnchor="middle" fontSize="13" fontWeight="700" fill="#fff" fontFamily="var(--font-mono)">
              {g.key}
            </text>
            <text x="196" y={y + 40} fontSize="13" fontFamily="var(--font-mono)" fill="var(--text-secondary)">
              {showFinal ? `rev = ${g.sum}` : `SUM(${g.detail}) = ${g.sum}`}
            </text>
            <text
              x="696"
              y={y + 40}
              textAnchor="end"
              fontSize="12.5"
              fontWeight="700"
              fontFamily="var(--font-mono)"
              fill={applyHaving && !showFinal && g.drop ? 'var(--accent-error)' : 'var(--accent-success)'}
            >
              {showFinal
                ? `Rank #${i + 1} ✓`
                : applyHaving
                  ? g.drop
                    ? '40 < 100 ✕'
                    : `${g.sum} >= 100 ✓`
                  : 'bucket ready'}
            </text>
          </g>
        );
      })}

      {showFinal && (
        <rect x="148" y="340" width="504" height="54" rx="10" fill="var(--accent-primary-tint)" stroke="var(--accent-primary)" strokeWidth="1.5" />
      )}
      {showFinal && (
        <text x="400" y="372" textAnchor="middle" fontSize="12.5" fontWeight="700" fill="var(--accent-primary)" fontFamily="var(--font-sans)">
          Aliases created in SELECT are visible in ORDER BY — NOT in WHERE!
        </text>
      )}
    </g>
  );
}

export function SqlExecutionOrderMotion() {
  return (
    <MotionExplainerPlayer
      title="SQL Logical Execution Order — Pipeline Animation"
      subtitle="Follow 6 real order rows through FROM → WHERE → GROUP BY → HAVING → SELECT → ORDER BY so alias errors never bite you."
      durationSec={DURATION_SEC}
      posterTimeSec={6.5}
      scenes={SCENES}
      renderScene={(t) => {
        if (t < 4.5) return renderRows(t, false);
        if (t < 9) return renderRows(t, true);
        if (t < 13.5) return renderGroups(t, false, false);
        if (t < 17.5) return renderGroups(t, true, false);
        return renderGroups(t, true, true);
      }}
    />
  );
}
