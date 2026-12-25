import { MotionExplainerPlayer, type MotionScene } from './MotionExplainerPlayer';
import { clamp01, cubicPoint, easeInOut, lerp, MOTION_COLORS } from './math';

const DURATION_SEC = 20;

const SCENES: MotionScene[] = [
  {
    id: 'narrow',
    label: 'Narrow Pipeline',
    startSec: 0,
    endSec: 5,
    caption:
      'Narrow transforms like filter() and withColumn() stay inside the same partition in memory. Spark fuses them into one Stage with zero network I/O.',
    codeSnippet: 'df.filter(F.col("amount") > 0).withColumn("tax", F.col("amount") * 0.08)',
  },
  {
    id: 'map-write',
    label: 'Map Spill',
    startSec: 5,
    endSec: 10,
    caption:
      'A wide transform like groupBy("country") requires all identical keys to meet on the same executor. Stage 0 hashes each row and writes shuffle files to local disk.',
    codeSnippet: 'df.groupBy("country").agg(F.sum("amount").alias("total"))',
  },
  {
    id: 'exchange',
    label: 'Network Shuffle',
    startSec: 10,
    endSec: 15,
    caption:
      'At the Stage barrier, Executors 0–2 fetch matching hash buckets over the network. All US rows travel to Reducer 0, IN to Reducer 1, and UK to Reducer 2.',
    codeSnippet: 'hash("US") % N -> Reduce Part 0   |   hash("IN") % N -> Reduce Part 1',
  },
  {
    id: 'reduce',
    label: 'Stage 1 Reduce',
    startSec: 15,
    endSec: 20,
    caption:
      'Each reducer aggregates its complete keys locally in parallel. Cutting rows/columns BEFORE wide transforms shrinks what crosses the network.',
    codeSnippet: 'spark.conf.set("spark.sql.shuffle.partitions", 64)  # avoid 200 tiny tasks',
  },
];

const KEY_COLORS = {
  US: MOTION_COLORS[0],
  IN: MOTION_COLORS[1],
  UK: MOTION_COLORS[2],
} as const;

function laneY(idx: number): number {
  return 102 + idx * 102;
}

function renderNarrow(t: number) {
  const flowU = easeInOut(t / 3.4);
  const done = t > 3.6;

  return (
    <g>
      <rect x="28" y="16" width="744" height="46" rx="10" fill="var(--bg-card)" stroke="var(--border-subtle)" />
      <text x="44" y="44" fontSize="13.5" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-sans)">
        Scene 1: Narrow Pipeline — Fused Inside Stage 0
      </text>
      <text x="756" y="44" textAnchor="end" fontSize="12" fontWeight="700" fontFamily="var(--font-mono)" fill="var(--accent-success)">
        Network I/O: 0 bytes
      </text>

      {[0, 1, 2].map((i) => {
        const y = laneY(i);
        const px = lerp(166, 670, clamp01(flowU - i * 0.08));
        return (
          <g key={`nr-${i}`}>
            <rect x="28" y={y} width="744" height="74" rx="12" fill="var(--bg-card)" stroke="var(--border-subtle)" strokeWidth="1.5" />
            <text x="46" y={y + 26} fontSize="12.5" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-mono)">
              Part {i}
            </text>
            <text x="46" y={y + 44} fontSize="11" fill="var(--text-muted)" fontFamily="var(--font-sans)">
              Executor {i} RAM
            </text>

            <rect x="148" y={y + 11} width="120" height="34" rx="8" fill="var(--accent-primary-tint)" stroke="var(--accent-primary)" strokeOpacity="0.45" />
            <text x="208" y={y + 32} textAnchor="middle" fontSize="11.5" fontWeight="700" fill="var(--accent-primary)" fontFamily="var(--font-mono)">
              scan()
            </text>

            <line x1="268" y1={y + 28} x2="338" y2={y + 28} stroke="var(--border-strong)" strokeWidth="2" />
            <rect x="338" y={y + 11} width="136" height="34" rx="8" fill="var(--accent-primary-tint)" stroke="var(--accent-primary)" strokeOpacity="0.45" />
            <text x="406" y={y + 32} textAnchor="middle" fontSize="11.5" fontWeight="700" fill="var(--accent-primary)" fontFamily="var(--font-mono)">
              filter(&gt;0)
            </text>

            <line x1="474" y1={y + 28} x2="544" y2={y + 28} stroke="var(--border-strong)" strokeWidth="2" />
            <rect x="544" y={y + 11} width="144" height="34" rx="8" fill={done ? 'var(--accent-success-tint)' : 'var(--accent-primary-tint)'} stroke={done ? 'var(--accent-success)' : 'var(--accent-primary)'} strokeOpacity="0.55" />
            <text x="616" y={y + 32} textAnchor="middle" fontSize="11.5" fontWeight="700" fill={done ? 'var(--accent-success)' : 'var(--accent-primary)'} fontFamily="var(--font-mono)">
              withColumn()
            </text>

            <text x="748" y={y + 32} textAnchor="end" fontSize="11" fontWeight="700" fontFamily="var(--font-mono)" fill="var(--accent-success)">
              {done ? '✓' : '…'}
            </text>

            <line x1="160" y1={y + 60} x2="676" y2={y + 60} stroke="var(--border-subtle)" strokeWidth="2.5" strokeLinecap="round" />
            {flowU > i * 0.08 && flowU < 0.99 && (
              <circle cx={px} cy={y + 60} r="5.5" fill="var(--accent-success)" />
            )}
          </g>
        );
      })}
    </g>
  );
}

function renderMapWrite(t: number) {
  const lt = t - 5;
  const fill = easeInOut((lt - 0.5) / 2.8);
  const buckets: { label: string; items: (keyof typeof KEY_COLORS)[] }[] = [
    { label: 'Exec 0 (Map 0)', items: ['US', 'IN', 'UK'] },
    { label: 'Exec 1 (Map 1)', items: ['US', 'UK', 'US'] },
    { label: 'Exec 2 (Map 2)', items: ['IN', 'US', 'UK'] },
  ];

  return (
    <g>
      <rect x="28" y="16" width="744" height="46" rx="10" fill="var(--bg-card)" stroke="var(--border-subtle)" />
      <text x="44" y="44" fontSize="13.5" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-sans)">
        Scene 2: Map Side Writes Hash Buckets to Local Disk
      </text>
      <text x="756" y="44" textAnchor="end" fontSize="11.5" fontWeight="700" fontFamily="var(--font-mono)" fill="var(--accent-warning)">
        Stage 0 → Shuffle Write
      </text>

      {buckets.map((b, i) => {
        const y = laneY(i);
        return (
          <g key={`mw-${i}`}>
            <rect x="28" y={y} width="260" height="74" rx="12" fill="var(--bg-card)" stroke="var(--border-strong)" strokeWidth="1.5" />
            <text x="46" y={y + 28} fontSize="12.5" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-mono)">
              {b.label}
            </text>
            <g>
              {b.items.map((k, ki) => (
                <g key={`${i}-${ki}`} transform={`translate(${46 + ki * 72}, ${y + 39})`}>
                  <rect width="60" height="24" rx="6" fill={KEY_COLORS[k]} />
                  <text x="30" y="16" textAnchor="middle" fontSize="11" fontWeight="700" fill="#fff" fontFamily="var(--font-mono)">
                    {k}
                  </text>
                </g>
              ))}
            </g>

            {/* Arrow into disk shuffle file */}
            <path d={`M 288 ${y + 37} L 368 ${y + 37}`} stroke="var(--accent-warning)" strokeWidth="2.5" strokeDasharray="6 4" />

            {/* Local Disk Shuffle File */}
            <rect x="368" y={y} width="404" height="74" rx="12" fill="var(--bg-card)" stroke="var(--accent-warning)" strokeOpacity="0.65" strokeWidth="1.5" />
            <text x="386" y={y + 27} fontSize="12" fontWeight="700" fill="var(--accent-warning)" fontFamily="var(--font-mono)">
              shuffle_{i}.data (sorted by bucket)
            </text>
            <g opacity={0.25 + 0.75 * fill}>
              {(['US', 'IN', 'UK'] as const).map((k, ki) => {
                const count = b.items.filter((x) => x === k).length;
                return (
                  <g key={`dk-${i}-${ki}`} transform={`translate(${386 + ki * 124}, ${y + 38})`}>
                    <rect width="112" height="25" rx="6" fill="var(--bg-canvas)" stroke={KEY_COLORS[k]} strokeWidth="1.4" />
                    <text x="56" y="16.5" textAnchor="middle" fontSize="11" fontWeight="700" fill={KEY_COLORS[k]} fontFamily="var(--font-mono)">
                      {k} ({count} row{count === 1 ? '' : 's'})
                    </text>
                  </g>
                );
              })}
            </g>
          </g>
        );
      })}
    </g>
  );
}

function renderExchange(t: number) {
  const lt = t - 10;
  const routes: { from: number; to: number; key: keyof typeof KEY_COLORS; start: number }[] = [
    { from: 0, to: 0, key: 'US', start: 0.2 },
    { from: 0, to: 1, key: 'IN', start: 0.55 },
    { from: 0, to: 2, key: 'UK', start: 0.9 },
    { from: 1, to: 0, key: 'US', start: 1.35 },
    { from: 1, to: 2, key: 'UK', start: 1.7 },
    { from: 2, to: 1, key: 'IN', start: 2.05 },
    { from: 2, to: 0, key: 'US', start: 2.4 },
    { from: 2, to: 2, key: 'UK', start: 2.75 },
  ];

  const targets: { title: string; key: keyof typeof KEY_COLORS; rows: string }[] = [
    { title: 'Reducer 0 (US)', key: 'US', rows: 'All US rows' },
    { title: 'Reducer 1 (IN)', key: 'IN', rows: 'All IN rows' },
    { title: 'Reducer 2 (UK)', key: 'UK', rows: 'All UK rows' },
  ];

  return (
    <g>
      <rect x="28" y="16" width="744" height="46" rx="10" fill="var(--bg-card)" stroke="var(--border-subtle)" />
      <text x="44" y="44" fontSize="13.5" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-sans)">
        Scene 3: Network Shuffle Exchange (Stage Barrier)
      </text>
      <text x="756" y="44" textAnchor="end" fontSize="11.5" fontWeight="700" fontFamily="var(--font-mono)" fill="var(--accent-warning)">
        Stage 0 ── Network ──▶ Stage 1
      </text>

      {/* Center Network Exchange Divider */}
      <rect x="348" y="92" width="104" height="294" rx="12" fill="var(--accent-warning-tint)" stroke="var(--accent-warning)" strokeDasharray="6 4" strokeWidth="1.5" />
      <text x="400" y="230" textAnchor="middle" fontSize="11.5" fontWeight="800" fill="var(--accent-warning)" fontFamily="var(--font-sans)">
        NETWORK
      </text>
      <text x="400" y="248" textAnchor="middle" fontSize="11" fontWeight="700" fill="var(--accent-warning)" fontFamily="var(--font-mono)">
        EXCHANGE
      </text>

      {/* Guide Lines */}
      {routes.map((r, i) => {
        const sy = laneY(r.from) + 37;
        const ty = laneY(r.to) + 37;
        return (
          <path
            key={`gl-${i}`}
            d={`M 214 ${sy} C 310 ${sy}, 490 ${ty}, 586 ${ty}`}
            fill="none"
            stroke={KEY_COLORS[r.key]}
            strokeOpacity="0.25"
            strokeWidth="1.8"
          />
        );
      })}

      {/* Left Map Boxes */}
      {[0, 1, 2].map((i) => {
        const y = laneY(i);
        return (
          <g key={`mp-${i}`}>
            <rect x="28" y={y} width="186" height="74" rx="12" fill="var(--bg-card)" stroke="var(--border-strong)" strokeWidth="1.5" />
            <text x="46" y={y + 32} fontSize="12.5" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-mono)">
              Map Part {i}
            </text>
            <text x="46" y={y + 52} fontSize="11" fill="var(--text-muted)" fontFamily="var(--font-sans)">
              shuffle_{i}.data
            </text>
          </g>
        );
      })}

      {/* Right Reduce Boxes */}
      {targets.map((tg, i) => {
        const y = laneY(i);
        return (
          <g key={`rd-${i}`}>
            <rect x="586" y={y} width="186" height="74" rx="12" fill="var(--bg-card)" stroke={KEY_COLORS[tg.key]} strokeWidth="2" />
            <text x="604" y={y + 32} fontSize="12.5" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-mono)">
              {tg.title}
            </text>
            <text x="604" y={y + 52} fontSize="11" fontWeight="600" fill={KEY_COLORS[tg.key]} fontFamily="var(--font-sans)">
              {tg.rows}
            </text>
          </g>
        );
      })}

      {/* Flying Colored Key Packets */}
      {routes.map((r, i) => {
        const u = (lt - r.start) / 1.5;
        if (u <= 0 || u >= 1) return null;
        const sy = laneY(r.from) + 37;
        const ty = laneY(r.to) + 37;
        const [px, py] = cubicPoint([220, sy], [315, sy], [485, ty], [580, ty], easeInOut(u));
        const op = u < 0.12 ? u / 0.12 : u > 0.88 ? (1 - u) / 0.12 : 1;
        return (
          <g key={`pk-${i}`} transform={`translate(${px - 24}, ${py - 12})`} opacity={op}>
            <rect width="48" height="24" rx="6" fill={KEY_COLORS[r.key]} />
            <text x="24" y="16" textAnchor="middle" fontSize="11" fontWeight="700" fill="#fff" fontFamily="var(--font-mono)">
              {r.key}
            </text>
          </g>
        );
      })}
    </g>
  );
}

function renderReduce(t: number) {
  const lt = t - 15;
  const fill = easeInOut((lt - 0.3) / 2.2);
  const done = fill >= 0.99;
  const results = [
    { name: 'Reducer 0 (US)', out: 'US → $12,480', key: 'US' as const, detail: '4 rows aggregated' },
    { name: 'Reducer 1 (IN)', out: 'IN → $4,920', key: 'IN' as const, detail: '2 rows aggregated' },
    { name: 'Reducer 2 (UK)', out: 'UK → $6,110', key: 'UK' as const, detail: '3 rows aggregated' },
  ];

  return (
    <g>
      <rect x="28" y="16" width="744" height="46" rx="10" fill="var(--bg-card)" stroke="var(--accent-success)" strokeWidth="1.5" />
      <text x="44" y="44" fontSize="13.5" fontWeight="700" fill="var(--accent-success)" fontFamily="var(--font-sans)">
        Scene 4: Stage 1 Reduce Complete — Same Keys Summed Locally
      </text>

      {results.map((r, i) => {
        const y = laneY(i);
        return (
          <g key={`done-${i}`}>
            <rect x="28" y={y} width="744" height="74" rx="12" fill="var(--bg-card)" stroke={done ? 'var(--accent-success)' : KEY_COLORS[r.key]} strokeWidth="1.8" />
            <text x="48" y={y + 30} fontSize="13" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-mono)">
              {r.name}
            </text>
            <text x="48" y={y + 52} fontSize="11.5" fill="var(--text-muted)" fontFamily="var(--font-sans)">
              {r.detail}
            </text>

            <rect x="250" y={y + 29} width="280" height="16" rx="8" fill="var(--bg-subtle)" />
            <rect x="250" y={y + 29} width={Math.max(12, fill * 280)} height="16" rx="8" fill={done ? 'var(--accent-success)' : KEY_COLORS[r.key]} />

            <rect x="556" y={y + 19} width="194" height="36" rx="8" fill={done ? 'var(--accent-success-tint)' : 'var(--bg-canvas)'} stroke={done ? 'var(--accent-success)' : 'var(--border-subtle)'} />
            <text x="653" y={y + 42} textAnchor="middle" fontSize="13" fontWeight="700" fontFamily="var(--font-mono)" fill={done ? 'var(--accent-success)' : 'var(--text-secondary)'}>
              {done ? `${r.out} ✓` : `${Math.round(fill * 100)}%`}
            </text>
          </g>
        );
      })}
    </g>
  );
}

export function SparkShuffleMotion() {
  return (
    <MotionExplainerPlayer
      title="Spark Jobs, Stages & Shuffle Exchange"
      subtitle="See why narrow transforms stay fused in memory while groupBy() triggers a disk write, network exchange, and Stage barrier."
      durationSec={DURATION_SEC}
      posterTimeSec={12.6}
      scenes={SCENES}
      renderScene={(t) => {
        if (t < 5) return renderNarrow(t);
        if (t < 10) return renderMapWrite(t);
        if (t < 15) return renderExchange(t);
        return renderReduce(t);
      }}
    />
  );
}
