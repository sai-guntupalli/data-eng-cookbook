import { MotionExplainerPlayer, type MotionScene } from './MotionExplainerPlayer';
import { MOTION_COLORS } from './math';

const DURATION_SEC = 20;

const SCENES: MotionScene[] = [
  {
    id: 'log',
    label: 'Commit Log',
    startSec: 0,
    endSec: 5,
    caption:
      'A Kafka topic is split into 4 ordered, append-only partitions (P0–P3). Ordering is guaranteed ONLY within a single partition.',
    codeSnippet: 'kafka-topics.sh --create --topic orders --partitions 4 --replication-factor 3',
  },
  {
    id: 'two-consumers',
    label: '2 Consumers',
    startSec: 5,
    endSec: 10,
    caption:
      'With 2 consumers in the same group, Consumer A owns P0+P1 and Consumer B owns P2+P3. Each partition is read by exactly ONE consumer.',
    codeSnippet: 'group.id = "billing-service"  # A -> [P0, P1], B -> [P2, P3]',
  },
  {
    id: 'rebalance',
    label: 'Cooperative Rebalance',
    startSec: 10,
    endSec: 15,
    caption:
      'When Consumer C joins, CooperativeSticky revokes ONLY P2 from Consumer B — P0, P1, and P3 keep streaming with zero stop-the-world pause!',
    codeSnippet: 'partition.assignment.strategy = CooperativeStickyAssignor',
  },
  {
    id: 'ceiling',
    label: 'Ceiling (C > P)',
    startSec: 15,
    endSec: 20,
    caption:
      'When consumers exceed partitions (5 consumers, 4 partitions), Consumer E sits completely IDLE. Max consumer parallelism = partition count.',
    codeSnippet: 'max_parallel_consumers == topic_partition_count  (4 here)',
  },
];

function renderAssignments(
  title: string,
  assignments: { name: string; parts: number[]; color: string; idle?: boolean }[],
  note: string,
  highlightMove?: boolean,
) {
  return (
    <g>
      <rect x="28" y="16" width="744" height="46" rx="10" fill="var(--bg-card)" stroke="var(--border-subtle)" />
      <text x="44" y="44" fontSize="13.5" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-sans)">
        {title}
      </text>

      {/* Partitions Row */}
      {[0, 1, 2, 3].map((p) => {
        const px = 64 + p * 176;
        return (
          <g key={`pt-${p}`}>
            <rect x={px} y="92" width="144" height="62" rx="10" fill="var(--bg-card)" stroke={MOTION_COLORS[p]} strokeWidth="2" />
            <text x={px + 72} y="120" textAnchor="middle" fontSize="13" fontWeight="700" fill={MOTION_COLORS[p]} fontFamily="var(--font-mono)">
              Partition P{p}
            </text>
            <text x={px + 72} y="140" textAnchor="middle" fontSize="10.5" fill="var(--text-muted)" fontFamily="var(--font-mono)">
              off: 0 → 1 → 2 → 3
            </text>
          </g>
        );
      })}

      {/* Consumer Cards */}
      {assignments.map((c, i) => {
        const w = Math.floor(696 / assignments.length) - 12;
        const x = 52 + i * (w + 12);
        return (
          <g key={c.name}>
            <rect
              x={x}
              y="222"
              width={w}
              height="128"
              rx="12"
              fill={c.idle ? 'var(--bg-subtle)' : 'var(--bg-card)'}
              stroke={c.idle ? 'var(--border-strong)' : c.color}
              strokeWidth={c.idle ? 1.4 : 2}
              strokeDasharray={c.idle ? '6 4' : undefined}
            />
            <text x={x + w / 2} y="256" textAnchor="middle" fontSize="13" fontWeight="700" fill={c.idle ? 'var(--text-muted)' : 'var(--text-primary)'} fontFamily="var(--font-mono)">
              {c.name}
            </text>
            {c.idle ? (
              <text x={x + w / 2} y="298" textAnchor="middle" fontSize="12" fontWeight="700" fill="var(--accent-warning)" fontFamily="var(--font-mono)">
                IDLE (no part!)
              </text>
            ) : (
              <g>
                {c.parts.map((p, pi) => (
                  <g key={`${c.name}-${p}`} transform={`translate(${x + 14 + pi * 54}, 276)`}>
                    <rect width="46" height="28" rx="6" fill={MOTION_COLORS[p]} />
                    <text x="23" y="18.5" textAnchor="middle" fontSize="11" fontWeight="700" fill="#fff" fontFamily="var(--font-mono)">
                      P{p}
                    </text>
                  </g>
                ))}
                <text x={x + w / 2} y="330" textAnchor="middle" fontSize="10.5" fill="var(--accent-success)" fontFamily="var(--font-sans)">
                  {highlightMove && c.name === 'Consumer C' ? 'Moved P2 only' : 'Streaming ✓'}
                </text>
              </g>
            )}
          </g>
        );
      })}

      <text x="400" y="392" textAnchor="middle" fontSize="12" fontWeight="600" fill="var(--text-secondary)" fontFamily="var(--font-sans)">
        {note}
      </text>
    </g>
  );
}

export function KafkaRebalanceMotion() {
  return (
    <MotionExplainerPlayer
      title="Kafka Partitions & Consumer Group Parallelism"
      subtitle="See how partitions map to consumers, why CooperativeSticky avoids stop-the-world pauses, and why extra consumers sit idle."
      durationSec={DURATION_SEC}
      posterTimeSec={12.0}
      scenes={SCENES}
      renderScene={(t) => {
        if (t < 5) {
          return renderAssignments(
            'Scene 1: Ordered Partitions (P0–P3)',
            [{ name: 'Consumer Group: billing-service', parts: [0, 1, 2, 3], color: MOTION_COLORS[0] }],
            '4 ordered partitions ready to be assigned to consumers',
          );
        }
        if (t < 10) {
          return renderAssignments(
            'Scene 2: 2 Consumers Share 4 Partitions',
            [
              { name: 'Consumer A', parts: [0, 1], color: MOTION_COLORS[0] },
              { name: 'Consumer B', parts: [2, 3], color: MOTION_COLORS[1] },
            ],
            'Every partition is owned by at most 1 consumer inside the group',
          );
        }
        if (t < 15) {
          return renderAssignments(
            'Scene 3: CooperativeSticky Rebalance (+Consumer C)',
            [
              { name: 'Consumer A', parts: [0, 1], color: MOTION_COLORS[0] },
              { name: 'Consumer B', parts: [3], color: MOTION_COLORS[1] },
              { name: 'Consumer C', parts: [2], color: MOTION_COLORS[2] },
            ],
            'Only P2 moved from B → C; P0, P1, and P3 never stopped!',
            true,
          );
        }
        return renderAssignments(
          'Scene 4: Parallelism Ceiling (5 Consumers > 4 Partitions)',
          [
            { name: 'A', parts: [0], color: MOTION_COLORS[0] },
            { name: 'B', parts: [1], color: MOTION_COLORS[1] },
            { name: 'C', parts: [2], color: MOTION_COLORS[2] },
            { name: 'D', parts: [3], color: MOTION_COLORS[3] },
            { name: 'E', parts: [], color: MOTION_COLORS[0], idle: true },
          ],
          'To scale past 4 active consumers, you must increase topic partition count!',
        );
      }}
    />
  );
}
