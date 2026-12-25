import { MotionExplainerPlayer, type MotionScene } from './MotionExplainerPlayer';
import { clamp01, cubicPoint, easeInOut, lerp, MOTION_COLORS } from './math';

const DURATION_SEC = 20;

const SCENES: MotionScene[] = [
  {
    id: 'problem',
    label: 'Join Setup',
    startSec: 0,
    endSec: 5,
    caption:
      'Joining a 500 GB orders fact table with an 8 MB countries dimension table. Shuffling 500 GB across the network wastes minutes when one side fits in RAM.',
    codeSnippet: 'orders.join(countries_dim, on="country_code", how="left")',
  },
  {
    id: 'broadcast',
    label: 'Broadcast Hash',
    startSec: 5,
    endSec: 10,
    caption:
      'BroadcastHashJoin collects the tiny 8 MB dimension to the Driver and copies it to every executor once. Zero bytes of the 500 GB orders table shuffle!',
    codeSnippet: 'orders.join(F.broadcast(countries_dim), on="country_code", how="left")',
  },
  {
    id: 'sort-merge',
    label: 'Sort-Merge Join',
    startSec: 10,
    endSec: 15,
    caption:
      'When BOTH tables are huge (500 GB × 120 GB), Spark falls back to SortMergeJoin: both sides shuffle across the network, sort by key, and merge linearly.',
    codeSnippet: 'orders.join(customers_big, on="customer_id", how="inner")  # 2 Exchanges + 2 Sorts',
  },
  {
    id: 'compare',
    label: 'Takeaway',
    startSec: 15,
    endSec: 20,
    caption:
      'Default autoBroadcastJoinThreshold is 10 MB. Broadcast when the small side fits comfortably in executor memory; use SortMergeJoin or Bucketing for huge-to-huge joins.',
    codeSnippet: 'spark.conf.get("spark.sql.autoBroadcastJoinThreshold")  # 10 MB default',
  },
];

function renderProblem(t: number) {
  const pulse = 0.78 + 0.22 * Math.sin(t * 5);
  return (
    <g>
      <rect x="28" y="16" width="744" height="46" rx="10" fill="var(--bg-card)" stroke="var(--border-subtle)" />
      <text x="44" y="44" fontSize="13.5" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-sans)">
        Scene 1: Asymmetric Join (500 GB × 8 MB)
      </text>

      <rect x="52" y="128" width="286" height="214" rx="14" fill="var(--bg-card)" stroke="var(--accent-error)" strokeWidth="2" />
      <text x="195" y="170" textAnchor="middle" fontSize="15" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-mono)">
        orders_fact
      </text>
      <text x="195" y="218" textAnchor="middle" fontSize="34" fontWeight="800" fill="var(--accent-error)" fontFamily="var(--font-mono)">
        500 GB
      </text>
      <text x="195" y="256" textAnchor="middle" fontSize="12.5" fill="var(--text-secondary)" fontFamily="var(--font-sans)">
        Do NOT shuffle this across network
      </text>
      <rect x="108" y="280" width="174" height="32" rx="8" fill="var(--accent-error-tint)" opacity={pulse} />
      <text x="195" y="301" textAnchor="middle" fontSize="11.5" fontWeight="700" fill="var(--accent-error)" fontFamily="var(--font-mono)">
        12 billion rows
      </text>

      <text x="400" y="244" textAnchor="middle" fontSize="32" fontWeight="800" fill="var(--text-muted)">
        ⋈
      </text>

      <rect x="462" y="166" width="286" height="138" rx="14" fill="var(--bg-card)" stroke="var(--accent-success)" strokeWidth="2" />
      <text x="605" y="206" textAnchor="middle" fontSize="15" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-mono)">
        countries_dim
      </text>
      <text x="605" y="248" textAnchor="middle" fontSize="30" fontWeight="800" fill="var(--accent-success)" fontFamily="var(--font-mono)">
        8 MB
      </text>
      <text x="605" y="278" textAnchor="middle" fontSize="12" fill="var(--text-secondary)" fontFamily="var(--font-sans)">
        Fits easily in every executor RAM
      </text>
    </g>
  );
}

function renderBroadcast(t: number) {
  const lt = t - 5;
  const flyU = easeInOut((lt - 0.3) / 1.8);
  const done = lt > 2.6;
  const exYs = [132, 232, 332];

  return (
    <g>
      <rect x="28" y="16" width="744" height="46" rx="10" fill="var(--bg-card)" stroke="var(--accent-success)" strokeWidth="1.5" />
      <text x="44" y="44" fontSize="13.5" fontWeight="700" fill="var(--accent-success)" fontFamily="var(--font-sans)">
        Scene 2: BroadcastHashJoin — 0 Bytes of Fact Shuffled!
      </text>

      {/* Driver Broadcast Box */}
      <rect x="36" y="190" width="206" height="122" rx="12" fill="var(--accent-primary-tint)" stroke="var(--accent-primary)" strokeWidth="2" />
      <text x="139" y="226" textAnchor="middle" fontSize="13" fontWeight="700" fill="var(--accent-primary)" fontFamily="var(--font-mono)">
        Driver JVM
      </text>
      <rect x="64" y="242" width="150" height="32" rx="7" fill={MOTION_COLORS[1]} />
      <text x="139" y="262.5" textAnchor="middle" fontSize="11.5" fontWeight="700" fill="#fff" fontFamily="var(--font-mono)">
        countries (8 MB)
      </text>
      <text x="139" y="295" textAnchor="middle" fontSize="10.5" fill="var(--text-secondary)" fontFamily="var(--font-sans)">
        Broadcasted once
      </text>

      {/* Broadcast Paths + Flying Dim Copies */}
      {exYs.map((ey, i) => {
        const ty = ey + 28;
        const [px, py] = cubicPoint([242, 252], [320, 252], [360, ty], [446, ty], flyU);
        return (
          <g key={`bc-${i}`}>
            <path d={`M 242 252 C 320 252, 360 ${ty}, 446 ${ty}`} fill="none" stroke={MOTION_COLORS[1]} strokeWidth="2.5" strokeOpacity="0.45" />
            {flyU > 0 && flyU < 1 && (
              <g transform={`translate(${px - 28}, ${py - 12})`}>
                <rect width="56" height="24" rx="6" fill={MOTION_COLORS[1]} />
                <text x="28" y="16" textAnchor="middle" fontSize="10.5" fontWeight="700" fill="#fff" fontFamily="var(--font-mono)">
                  8 MB
                </text>
              </g>
            )}
            <rect x="448" y={ey - 12} width="320" height="80" rx="12" fill="var(--bg-card)" stroke={done ? 'var(--accent-success)' : 'var(--border-strong)'} strokeWidth={done ? 2 : 1.5} />
            <text x="466" y={ey + 18} fontSize="12.5" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-mono)">
              Executor {i} (orders Part {i})
            </text>
            <text x="466" y={ey + 40} fontSize="11.5" fill="var(--text-secondary)" fontFamily="var(--font-sans)">
              {done ? 'Local HashMap lookup · 3s ✓' : 'Waiting for broadcast copy…'}
            </text>
            <rect x="466" y={ey + 50} width="280" height="10" rx="5" fill="var(--bg-subtle)" />
            <rect x="466" y={ey + 50} width={Math.max(10, clamp01((lt - 1.5) / 1.4) * 280)} height="10" rx="5" fill="var(--accent-success)" />
          </g>
        );
      })}
    </g>
  );
}

function renderSortMerge(t: number) {
  const lt = t - 10;
  const u = easeInOut((lt - 0.3) / 3.0);
  const leftP = lerp(192, 344, u);
  const rightP = lerp(608, 456, u);

  return (
    <g>
      <rect x="28" y="16" width="744" height="46" rx="10" fill="var(--bg-card)" stroke="var(--accent-warning)" strokeWidth="1.5" />
      <text x="44" y="44" fontSize="13.5" fontWeight="700" fill="var(--accent-warning)" fontFamily="var(--font-sans)">
        Scene 3: SortMergeJoin — Both Huge Tables Shuffle &amp; Sort
      </text>

      {/* Left Huge Table */}
      <rect x="28" y="124" width="164" height="222" rx="12" fill="var(--bg-card)" stroke={MOTION_COLORS[0]} strokeWidth="1.8" />
      <text x="110" y="164" textAnchor="middle" fontSize="13" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-mono)">
        orders
      </text>
      <text x="110" y="190" textAnchor="middle" fontSize="18" fontWeight="800" fill={MOTION_COLORS[0]} fontFamily="var(--font-mono)">
        500 GB
      </text>
      <text x="110" y="232" textAnchor="middle" fontSize="11" fill="var(--text-secondary)" fontFamily="var(--font-sans)">
        1. Shuffle by key
      </text>
      <text x="110" y="252" textAnchor="middle" fontSize="11" fill="var(--text-secondary)" fontFamily="var(--font-sans)">
        2. Sort locally
      </text>

      {/* Right Huge Table */}
      <rect x="608" y="124" width="164" height="222" rx="12" fill="var(--bg-card)" stroke={MOTION_COLORS[3]} strokeWidth="1.8" />
      <text x="690" y="164" textAnchor="middle" fontSize="13" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-mono)">
        customers
      </text>
      <text x="690" y="190" textAnchor="middle" fontSize="18" fontWeight="800" fill={MOTION_COLORS[3]} fontFamily="var(--font-mono)">
        120 GB
      </text>
      <text x="690" y="232" textAnchor="middle" fontSize="11" fill="var(--text-secondary)" fontFamily="var(--font-sans)">
        1. Shuffle by key
      </text>
      <text x="690" y="252" textAnchor="middle" fontSize="11" fill="var(--text-secondary)" fontFamily="var(--font-sans)">
        2. Sort locally
      </text>

      {/* Center Zipper Merge Box */}
      <rect x="336" y="124" width="128" height="222" rx="12" fill="var(--accent-warning-tint)" stroke="var(--accent-warning)" strokeWidth="2" />
      <text x="400" y="164" textAnchor="middle" fontSize="12.5" fontWeight="800" fill="var(--accent-warning)" fontFamily="var(--font-sans)">
        ZIPPER MERGE
      </text>
      {[0, 1, 2, 3].map((k) => (
        <text key={`zm-${k}`} x="400" y={208 + k * 30} textAnchor="middle" fontSize="11.5" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-mono)">
          c_{10 + k} == c_{10 + k}
        </text>
      ))}
      <text x="400" y="330" textAnchor="middle" fontSize="11" fontWeight="700" fill="var(--accent-warning)" fontFamily="var(--font-mono)">
        42s · 2 shuffles
      </text>

      {/* Moving Shuffle Packets */}
      {u > 0.05 && u < 0.95 && (
        <>
          <g transform={`translate(${leftP - 28}, 222)`}>
            <rect width="56" height="26" rx="6" fill={MOTION_COLORS[0]} />
            <text x="28" y="17" textAnchor="middle" fontSize="10.5" fontWeight="700" fill="#fff" fontFamily="var(--font-mono)">
              c_12
            </text>
          </g>
          <g transform={`translate(${rightP - 28}, 222)`}>
            <rect width="56" height="26" rx="6" fill={MOTION_COLORS[3]} />
            <text x="28" y="17" textAnchor="middle" fontSize="10.5" fontWeight="700" fill="#fff" fontFamily="var(--font-mono)">
              c_12
            </text>
          </g>
        </>
      )}
    </g>
  );
}

function renderCompare(t: number) {
  const pop = easeInOut((t - 15.2) / 0.8);
  return (
    <g opacity={0.25 + 0.75 * pop}>
      <rect x="28" y="16" width="744" height="46" rx="10" fill="var(--bg-card)" stroke="var(--border-subtle)" />
      <text x="44" y="44" fontSize="13.5" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-sans)">
        Scene 4: Choosing the Right Join Strategy
      </text>

      <rect x="44" y="108" width="336" height="264" rx="14" fill="var(--accent-success-tint)" stroke="var(--accent-success)" strokeWidth="2" />
      <text x="212" y="150" textAnchor="middle" fontSize="16" fontWeight="800" fill="var(--accent-success)" fontFamily="var(--font-sans)">
        BroadcastHashJoin
      </text>
      <text x="212" y="204" textAnchor="middle" fontSize="34" fontWeight="800" fill="var(--accent-success)" fontFamily="var(--font-mono)">
        3s
      </text>
      <text x="212" y="246" textAnchor="middle" fontSize="12.5" fontWeight="600" fill="var(--text-primary)" fontFamily="var(--font-sans)">
        0 bytes of fact table shuffled
      </text>
      <text x="212" y="276" textAnchor="middle" fontSize="12" fill="var(--text-secondary)" fontFamily="var(--font-sans)">
        When small side ≤ 10 MB (default)
      </text>
      <text x="212" y="302" textAnchor="middle" fontSize="12" fill="var(--text-secondary)" fontFamily="var(--font-sans)">
        Watch out: Driver/Exec OOM if too large
      </text>

      <rect x="420" y="108" width="336" height="264" rx="14" fill="var(--accent-warning-tint)" stroke="var(--accent-warning)" strokeWidth="2" />
      <text x="588" y="150" textAnchor="middle" fontSize="16" fontWeight="800" fill="var(--accent-warning)" fontFamily="var(--font-sans)">
        SortMergeJoin
      </text>
      <text x="588" y="204" textAnchor="middle" fontSize="34" fontWeight="800" fill="var(--accent-warning)" fontFamily="var(--font-mono)">
        42s
      </text>
      <text x="588" y="246" textAnchor="middle" fontSize="12.5" fontWeight="600" fill="var(--text-primary)" fontFamily="var(--font-sans)">
        2 network shuffles + local sorts
      </text>
      <text x="588" y="276" textAnchor="middle" fontSize="12" fill="var(--text-secondary)" fontFamily="var(--font-sans)">
        Scales safely to multi-TB equi-joins
      </text>
      <text x="588" y="302" textAnchor="middle" fontSize="12" fill="var(--text-secondary)" fontFamily="var(--font-sans)">
        Skip shuffles via bucketing when repeated
      </text>
    </g>
  );
}

export function SparkJoinMotion() {
  return (
    <MotionExplainerPlayer
      title="Broadcast Hash Join vs. Sort-Merge Join"
      subtitle="Watch why broadcasting an 8 MB dimension keeps a 500 GB fact table completely stationary — versus shuffling both sides."
      durationSec={DURATION_SEC}
      posterTimeSec={7.4}
      scenes={SCENES}
      renderScene={(t) => {
        if (t < 5) return renderProblem(t);
        if (t < 10) return renderBroadcast(t);
        if (t < 15) return renderSortMerge(t);
        return renderCompare(t);
      }}
    />
  );
}
