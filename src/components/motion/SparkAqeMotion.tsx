import { MotionExplainerPlayer, type MotionScene } from './MotionExplainerPlayer';
import { clamp01, easeInOut, lerp, MOTION_COLORS } from './math';

const DURATION_SEC = 20;

const SCENES: MotionScene[] = [
  {
    id: 'static-plan',
    label: 'Static Blindness',
    startSec: 0,
    endSec: 5,
    caption:
      'Before running Stage 0, Spark only guesses table sizes. Default shuffle.partitions = 200 creates 200 tiny tasks even when only 24 MB survives filtering.',
    codeSnippet: 'spark.conf.set("spark.sql.adaptive.enabled", True)  # default in Spark 3.2+',
  },
  {
    id: 'coalesce',
    label: 'Coalesce',
    startSec: 5,
    endSec: 10,
    caption:
      'After Stage 0 finishes, AQE inspects real shuffle bytes and coalesces 200 tiny 120 KB partitions into 4 healthy ~6 MB/64 MB partitions automatically.',
    codeSnippet: 'spark.sql.adaptive.coalescePartitions.enabled = True',
  },
  {
    id: 'join-switch',
    label: 'Join Switch',
    startSec: 10,
    endSec: 15,
    caption:
      'When a post-filter table shrinks below 10 MB at runtime (e.g., 6 MB), AQE replaces SortMergeJoin with BroadcastHashJoin mid-query!',
    codeSnippet: 'SortMergeJoin (planned) ──[runtime size = 6 MB]──▶ BroadcastHashJoin',
  },
  {
    id: 'skew-split',
    label: 'Skew Split',
    startSec: 15,
    endSec: 20,
    caption:
      'If one join partition exceeds 5× median AND 256 MB, AQE splits it into balanced sub-tasks and replicates the matching side automatically.',
    codeSnippet: 'spark.sql.adaptive.skewJoin.enabled = True',
  },
];

function renderStatic(t: number) {
  const count = 16;
  const active = Math.floor(clamp01(t / 3.0) * count);
  return (
    <g>
      <rect x="28" y="16" width="744" height="46" rx="10" fill="var(--bg-card)" stroke="var(--border-subtle)" />
      <text x="44" y="44" fontSize="13.5" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-sans)">
        Scene 1: Static Plan Spawns 200 Tiny Shuffle Partitions
      </text>

      <rect x="44" y="114" width="712" height="256" rx="14" fill="var(--bg-card)" stroke="var(--accent-warning)" strokeWidth="1.8" />
      <text x="400" y="150" textAnchor="middle" fontSize="13" fontWeight="700" fill="var(--accent-warning)" fontFamily="var(--font-mono)">
        spark.sql.shuffle.partitions = 200 (120 KB each!)
      </text>
      {Array.from({ length: count }, (_, i) => {
        const col = i % 8;
        const row = Math.floor(i / 8);
        const x = 86 + col * 80;
        const y = 186 + row * 72;
        const lit = i <= active;
        return (
          <g key={`tiny-${i}`} opacity={lit ? 1 : 0.25}>
            <rect x={x} y={y} width="64" height="48" rx="8" fill="var(--accent-warning-tint)" stroke="var(--accent-warning)" strokeWidth="1.4" />
            <text x={x + 32} y={y + 22} textAnchor="middle" fontSize="10.5" fontWeight="700" fill="var(--accent-warning)" fontFamily="var(--font-mono)">
              P{i}
            </text>
            <text x={x + 32} y={y + 38} textAnchor="middle" fontSize="9.5" fill="var(--text-secondary)" fontFamily="var(--font-mono)">
              120 KB
            </text>
          </g>
        );
      })}
      <text x="400" y="346" textAnchor="middle" fontSize="12" fill="var(--text-secondary)" fontFamily="var(--font-sans)">
        Heavy scheduling overhead &amp; tiny output files
      </text>
    </g>
  );
}

function renderCoalesce(t: number) {
  const lt = t - 5;
  const u = easeInOut((lt - 0.5) / 2.2);
  return (
    <g>
      <rect x="28" y="16" width="744" height="46" rx="10" fill="var(--bg-card)" stroke="var(--accent-success)" strokeWidth="1.5" />
      <text x="44" y="44" fontSize="13.5" fontWeight="700" fill="var(--accent-success)" fontFamily="var(--font-sans)">
        Scene 2: AQE Coalesces Tiny Partitions Between Stages
      </text>

      {/* Left Tiny Group */}
      <g opacity={1 - u * 0.45}>
        <rect x="44" y="116" width="220" height="252" rx="12" fill="var(--bg-card)" stroke="var(--border-strong)" strokeWidth="1.5" />
        <text x="154" y="148" textAnchor="middle" fontSize="12" fontWeight="700" fill="var(--text-secondary)" fontFamily="var(--font-mono)">
          200 tiny partitions
        </text>
        {Array.from({ length: 12 }, (_, i) => {
          const x = 68 + (i % 3) * 60;
          const y = 172 + Math.floor(i / 3) * 44;
          return <rect key={`c-${i}`} x={x} y={y} width="48" height="30" rx="6" fill="var(--accent-warning-tint)" stroke="var(--accent-warning)" />;
        })}
      </g>

      {/* Center AQE Engine */}
      <rect x="316" y="182" width="168" height="120" rx="14" fill="var(--accent-primary-tint)" stroke="var(--accent-primary)" strokeWidth="2.2" />
      <text x="400" y="232" textAnchor="middle" fontSize="14" fontWeight="800" fill="var(--accent-primary)" fontFamily="var(--font-sans)">
        AQE
      </text>
      <text x="400" y="256" textAnchor="middle" fontSize="11" fontWeight="600" fill="var(--text-primary)" fontFamily="var(--font-mono)">
        read map stats
      </text>
      <text x="400" y="276" textAnchor="middle" fontSize="11" fill="var(--text-secondary)" fontFamily="var(--font-sans)">
        merge adjacent
      </text>

      {/* Right Healthy Partitions */}
      {[0, 1, 2, 3].map((i) => {
        const y = 122 + i * 62;
        return (
          <g key={`hp-${i}`} opacity={0.2 + 0.8 * u}>
            <rect x="536" y={y} width="220" height="48" rx="10" fill="var(--accent-success-tint)" stroke="var(--accent-success)" strokeWidth="1.8" />
            <text x="556" y={y + 29} fontSize="12.5" fontWeight="700" fill="var(--accent-success)" fontFamily="var(--font-mono)">
              Coalesced Part {i}
            </text>
            <text x="740" y={y + 29} textAnchor="end" fontSize="11.5" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-mono)">
              64 MB ✓
            </text>
          </g>
        );
      })}
    </g>
  );
}

function renderJoinSwitch(t: number) {
  const lt = t - 10;
  const switched = lt > 2.2;
  return (
    <g>
      <rect x="28" y="16" width="744" height="46" rx="10" fill="var(--bg-card)" stroke="var(--border-subtle)" />
      <text x="44" y="44" fontSize="13.5" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-sans)">
        Scene 3: Runtime Join Strategy Conversion
      </text>

      <rect x="44" y="132" width="290" height="220" rx="14" fill={switched ? 'var(--bg-subtle)' : 'var(--accent-warning-tint)'} stroke={switched ? 'var(--border-strong)' : 'var(--accent-warning)'} strokeWidth="2" opacity={switched ? 0.5 : 1} />
      <text x="189" y="176" textAnchor="middle" fontSize="12" fontWeight="700" fill="var(--text-muted)" fontFamily="var(--font-sans)">
        INITIAL STATIC PLAN
      </text>
      <text x="189" y="228" textAnchor="middle" fontSize="17" fontWeight="800" fill="var(--accent-warning)" fontFamily="var(--font-mono)">
        SortMergeJoin
      </text>
      <text x="189" y="264" textAnchor="middle" fontSize="12" fill="var(--text-secondary)" fontFamily="var(--font-sans)">
        Assumed right side = 500 MB
      </text>
      {switched && (
        <line x1="78" y1="224" x2="300" y2="224" stroke="var(--accent-error)" strokeWidth="4" />
      )}

      <text x="400" y="246" textAnchor="middle" fontSize="28" fontWeight="800" fill="var(--accent-primary)">
        →
      </text>

      <rect x="466" y="132" width="290" height="220" rx="14" fill={switched ? 'var(--accent-success-tint)' : 'var(--bg-card)'} stroke={switched ? 'var(--accent-success)' : 'var(--border-subtle)'} strokeWidth="2" opacity={switched ? 1 : 0.4} />
      <text x="611" y="176" textAnchor="middle" fontSize="12" fontWeight="700" fill="var(--accent-success)" fontFamily="var(--font-sans)">
        AQE RUNTIME PLAN
      </text>
      <text x="611" y="228" textAnchor="middle" fontSize="17" fontWeight="800" fill="var(--accent-success)" fontFamily="var(--font-mono)">
        BroadcastHashJoin
      </text>
      <text x="611" y="264" textAnchor="middle" fontSize="12" fill="var(--text-primary)" fontFamily="var(--font-sans)">
        Measured size after filter = 6 MB!
      </text>
      <text x="611" y="294" textAnchor="middle" fontSize="11.5" fontWeight="700" fill="var(--accent-success)" fontFamily="var(--font-mono)">
        {switched ? '✓ Converted mid-query' : 'Checking Stage 0 stats…'}
      </text>
    </g>
  );
}

function renderSkewSplit(t: number) {
  const lt = t - 15;
  const u = easeInOut((lt - 0.5) / 2.0);
  return (
    <g>
      <rect x="28" y="16" width="744" height="46" rx="10" fill="var(--bg-card)" stroke="var(--accent-success)" strokeWidth="1.5" />
      <text x="44" y="44" fontSize="13.5" fontWeight="700" fill="var(--accent-success)" fontFamily="var(--font-sans)">
        Scene 4: AQE Automatically Splits Skewed Join Partition
      </text>

      {/* Oversized Partition */}
      <rect x="44" y="138" width="232" height="206" rx="14" fill="var(--accent-error-tint)" stroke="var(--accent-error)" strokeWidth="2" />
      <text x="160" y="182" textAnchor="middle" fontSize="13.5" fontWeight="700" fill="var(--accent-error)" fontFamily="var(--font-mono)">
        Skewed Part 7
      </text>
      <text x="160" y="232" textAnchor="middle" fontSize="30" fontWeight="800" fill="var(--accent-error)" fontFamily="var(--font-mono)">
        1.2 GB
      </text>
      <text x="160" y="268" textAnchor="middle" fontSize="11.5" fill="var(--accent-error)" fontFamily="var(--font-sans)">
        &gt; 5× median &amp; &gt; 256 MB
      </text>
      <text x="160" y="294" textAnchor="middle" fontSize="11" fill="var(--text-secondary)" fontFamily="var(--font-sans)">
        Triggers AQE split
      </text>

      {/* Split Connectors */}
      {[0, 1, 2].map((i) => {
        const y = 148 + i * 74;
        return (
          <g key={`sq-${i}`}>
            <path d={`M 276 241 C 350 241, 380 ${y + 28}, 456 ${y + 28}`} fill="none" stroke={MOTION_COLORS[i]} strokeWidth="2.5" strokeOpacity={0.3 + 0.6 * u} />
            <g transform={`translate(${lerp(428, 456, u)}, ${y})`} opacity={0.25 + 0.75 * u}>
              <rect width="300" height="56" rx="10" fill="var(--bg-card)" stroke={MOTION_COLORS[i]} strokeWidth="2" />
              <text x="18" y="33" fontSize="12.5" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-mono)">
                Sub-task 7.{i} (400 MB)
              </text>
              <text x="282" y="33" textAnchor="end" fontSize="11.5" fontWeight="700" fill="var(--accent-success)" fontFamily="var(--font-mono)">
                balanced ✓
              </text>
            </g>
          </g>
        );
      })}
    </g>
  );
}

export function SparkAqeMotion() {
  return (
    <MotionExplainerPlayer
      title="Adaptive Query Execution (AQE) — Runtime Re-Optimization"
      subtitle="See how Spark 3 rewrites query plans mid-flight: coalescing tiny partitions, switching joins, and splitting skewed tasks."
      durationSec={DURATION_SEC}
      posterTimeSec={12.8}
      scenes={SCENES}
      renderScene={(t) => {
        if (t < 5) return renderStatic(t);
        if (t < 10) return renderCoalesce(t);
        if (t < 15) return renderJoinSwitch(t);
        return renderSkewSplit(t);
      }}
    />
  );
}
