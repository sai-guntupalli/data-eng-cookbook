import { MotionExplainerPlayer, type MotionScene } from './MotionExplainerPlayer';

const DURATION_SEC = 24;

const SALTING_SCENES: MotionScene[] = [
  {
    id: 'skew',
    label: 'Skew',
    startSec: 0,
    endSec: 6,
    caption:
      'Without salting, every bot_01 row hashes to Executor 3. Executors 0–2 finish in 2s and sit idle while Executor 3 spills 6.2 GB to disk at 99% (95s).',
  },
  {
    id: 'salt',
    label: 'Salt Fact',
    startSec: 6,
    endSec: 11,
    caption:
      'Pass the big orders table through a salt gate that appends a random bucket #0..#3 to the hot key, splitting one hotspot into 4 equal streams.',
    codeSnippet:
      'fact_salted = fact.withColumn("join_key", F.concat(F.col("user_id"), F.lit("#"), (F.rand() * 4).cast("int")))',
  },
  {
    id: 'explode',
    label: 'Explode Dim',
    startSec: 11,
    endSec: 16,
    caption:
      'To keep the join exact, replicate the single small dimension row (bot_01 | BotCorp) across all 4 salt buckets (#0, #1, #2, #3).',
    codeSnippet:
      'dim_exp = dim.withColumn("s", F.explode(F.array(*[F.lit(i) for i in range(4)])))',
  },
  {
    id: 'shuffle',
    label: 'Parallel Join',
    startSec: 16,
    endSec: 21,
    caption:
      'Now all 4 salted fact streams and their matching dimension copies shuffle evenly to Executors 0–3 — finishing in lockstep in 5s with 0 disk spill.',
    codeSnippet: 'joined = fact_salted.join(dim_exp, on=["join_key"], how="left")',
  },
  {
    id: 'strip',
    label: 'Strip Salt',
    startSec: 21,
    endSec: 24,
    caption:
      'Drop the temporary #0..#3 suffix to emit clean joined rows. Same exact output — 95s + Disk Spill reduced to 5s (19× faster).',
    codeSnippet: 'result = joined.drop("salt", "join_key")',
  },
];

const SALT_COLORS = ['#2563eb', '#059669', '#d97706', '#7c3aed'] as const;

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function easeInOut(t: number): number {
  const u = clamp01(t);
  return u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;
}

function lerp(a: number, b: number, u: number): number {
  return a + (b - a) * u;
}

function cubicPoint(
  p0: [number, number],
  p1: [number, number],
  p2: [number, number],
  p3: [number, number],
  rawU: number,
): [number, number] {
  const u = clamp01(rawU);
  const m = 1 - u;
  const x = m * m * m * p0[0] + 3 * m * m * u * p1[0] + 3 * m * u * u * p2[0] + u * u * u * p3[0];
  const y = m * m * m * p0[1] + 3 * m * m * u * p1[1] + 3 * m * u * u * p2[1] + u * u * u * p3[1];
  return [x, y];
}

function executorY(idx: number): number {
  return 86 + idx * 80;
}

function renderSkewScene(t: number) {
  const localT = t;
  const jobPct =
    localT < 2.2
      ? Math.round(lerp(8, 75, localT / 2.2))
      : localT < 4.5
        ? Math.round(lerp(75, 99, (localT - 2.2) / 2.3))
        : 99;
  const exec3Sec =
    localT < 1.2
      ? Math.round(lerp(1, 14, localT / 1.2))
      : Math.round(lerp(14, 95, Math.min(1, (localT - 1.2) / 4.2)));
  const spillActive = localT > 2.3;
  const pulse = 0.78 + 0.22 * Math.sin(localT * 9);

  // Separate Y exit ports per lane so normal keys & hot bot_01 never collide at exit
  const laneStartY = [212, 226, 240, 274] as const;

  const normalPackets = [
    { id: 'n0', target: 0, label: 'u_12', start: 0.1, dur: 1.15 },
    { id: 'n1', target: 1, label: 'u_44', start: 0.32, dur: 1.15 },
    { id: 'n2', target: 2, label: 'u_73', start: 0.56, dur: 1.15 },
    { id: 'n3', target: 0, label: 'u_19', start: 0.92, dur: 1.1 },
    { id: 'n4', target: 1, label: 'u_58', start: 1.15, dur: 1.1 },
  ];

  const hotPackets = Array.from({ length: 6 }, (_, i) => ({
    id: `h${i}`,
    label: 'bot_01',
    start: 0.28 + i * 0.78,
    dur: 1.22,
  }));

  // Normal executors fill to 100%; Exec 3 stalls at 94% (never visually 100% while saying STALLED!)
  const execProgress = [
    easeInOut((localT - 0.5) / 1.45),
    easeInOut((localT - 0.65) / 1.45),
    easeInOut((localT - 0.8) / 1.45),
    Math.min(0.94, easeInOut((localT - 0.6) / 3.9)),
  ];

  return (
    <g>
      {/* Top Job Progress Bar */}
      <rect x="28" y="16" width="744" height="46" rx="10" fill="var(--bg-card)" stroke="var(--border-subtle)" />
      <text x="44" y="44" fontSize="13.5" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-sans)">
        Scene 1: Data Skew (Hash Partition by user_id)
      </text>
      <rect x="405" y="30" width="215" height="18" rx="9" fill="var(--bg-subtle)" />
      <rect
        x="405"
        y="30"
        width={Math.max(12, (jobPct / 100) * 215)}
        height="18"
        rx="9"
        fill={spillActive ? 'var(--accent-error)' : 'var(--accent-primary)'}
      />
      <text
        x="634"
        y="44"
        fontSize="12.5"
        fontWeight="700"
        fontFamily="var(--font-mono)"
        fill={spillActive ? 'var(--accent-error)' : 'var(--text-primary)'}
      >
        {jobPct}% {spillActive ? 'STALLED' : ''}
      </text>

      {/* Curved Shuffle Guide Lanes from distinct origin ports */}
      {[0, 1, 2, 3].map((i) => {
        const sy = laneStartY[i]!;
        const ty = executorY(i) + 33;
        return (
          <path
            key={`lane-${i}`}
            d={`M 188 ${sy} C 310 ${sy}, 365 ${ty}, 498 ${ty}`}
            fill="none"
            stroke={i === 3 ? 'var(--accent-error)' : 'var(--border-strong)'}
            strokeOpacity={i === 3 ? 0.6 : 0.35}
            strokeWidth={i === 3 ? 3 : 1.5}
            strokeDasharray={i === 3 ? '6 5' : undefined}
          />
        );
      })}

      {/* Source Table Box */}
      <rect x="28" y="138" width="160" height="214" rx="12" fill="var(--bg-card)" stroke="var(--border-strong)" strokeWidth="1.5" />
      <text x="44" y="168" fontSize="13.5" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-mono)">
        orders_fact
      </text>
      <text x="44" y="186" fontSize="11.5" fill="var(--text-muted)" fontFamily="var(--font-sans)">
        10M rows · Skewed
      </text>
      <rect x="42" y="200" width="132" height="46" rx="7" fill="var(--accent-primary-tint)" />
      <text x="52" y="220" fontSize="11" fontWeight="700" fill="var(--accent-primary)" fontFamily="var(--font-mono)">
        u_12, u_44, u_73
      </text>
      <text x="52" y="236" fontSize="10.5" fill="var(--accent-primary)" fontFamily="var(--font-sans)">
        Normal keys (20%)
      </text>
      <rect x="42" y="254" width="132" height="58" rx="7" fill="var(--accent-error-tint)" stroke="var(--accent-error)" strokeOpacity="0.6" />
      <text x="52" y="276" fontSize="12" fontWeight="700" fill="var(--accent-error)" fontFamily="var(--font-mono)">
        bot_01 (80%!)
      </text>
      <text x="52" y="295" fontSize="10.5" fill="var(--accent-error)" fontFamily="var(--font-sans)">
        All hash → Exec 3
      </text>
      <text x="44" y="334" fontSize="11" fill="var(--text-muted)" fontFamily="var(--font-mono)">
        hash(key) % 4
      </text>

      {/* Executors 0..3 */}
      {[0, 1, 2, 3].map((i) => {
        const ey = executorY(i);
        const pct = Math.round(execProgress[i]! * 100);
        const isHot = i === 3;
        const isDoneNormal = !isHot && pct >= 100;
        const fillCol =
          isHot && spillActive
            ? 'var(--accent-error)'
            : isDoneNormal
              ? 'var(--accent-success)'
              : 'var(--accent-primary)';
        return (
          <g key={`exec-${i}`}>
            <rect
              x="498"
              y={ey}
              width="274"
              height="66"
              rx="10"
              fill="var(--bg-card)"
              stroke={
                isHot && spillActive
                  ? 'var(--accent-error)'
                  : isDoneNormal
                    ? 'var(--accent-success)'
                    : 'var(--border-strong)'
              }
              strokeWidth={isHot && spillActive ? 2 : 1.25}
            />
            <text x="514" y={ey + 23} fontSize="13" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-mono)">
              Executor {i} {isHot ? '(HOT!)' : ''}
            </text>
            <text
              x="756"
              y={ey + 23}
              textAnchor="end"
              fontSize="11.5"
              fontWeight="700"
              fontFamily="var(--font-mono)"
              fill={
                isHot && spillActive
                  ? 'var(--accent-error)'
                  : isDoneNormal
                    ? 'var(--accent-success)'
                    : 'var(--text-muted)'
              }
            >
              {isHot ? `${exec3Sec}s · ${pct}%` : isDoneNormal ? '2s ✓ IDLE' : `${pct}%`}
            </text>
            <rect x="514" y={ey + 34} width="242" height="14" rx="7" fill="var(--bg-subtle)" />
            <rect
              x="514"
              y={ey + 34}
              width={Math.max(8, (pct / 100) * 242)}
              height="14"
              rx="7"
              fill={fillCol}
            />
            {isHot && spillActive && (
              <g opacity={pulse}>
                <rect x="514" y={ey + 51} width="144" height="13" rx="4" fill="var(--accent-error-tint)" />
                <text
                  x="521"
                  y={ey + 61}
                  fontSize="9.5"
                  fontWeight="700"
                  fontFamily="var(--font-mono)"
                  fill="var(--accent-error)"
                >
                  DISK SPILL · 6.2 GB
                </text>
              </g>
            )}
          </g>
        );
      })}

      {/* Flying Normal Packets */}
      {normalPackets.map((p) => {
        const u = (localT - p.start) / p.dur;
        if (u <= 0 || u >= 1) return null;
        const sy = laneStartY[p.target]!;
        const ty = executorY(p.target) + 33;
        const [px, py] = cubicPoint([192, sy], [310, sy], [365, ty], [492, ty], easeInOut(u));
        return (
          <g key={p.id} transform={`translate(${px - 28}, ${py - 12})`}>
            <rect width="56" height="24" rx="6" fill="var(--accent-primary)" />
            <text x="28" y="16" textAnchor="middle" fontSize="11" fontWeight="700" fill="#ffffff" fontFamily="var(--font-mono)">
              {p.label}
            </text>
          </g>
        );
      })}

      {/* Flying Hot bot_01 Packets */}
      {hotPackets.map((p) => {
        const u = (localT - p.start) / p.dur;
        if (u <= 0 || u >= 1) return null;
        const sy = laneStartY[3]!;
        const ty = executorY(3) + 33;
        const [px, py] = cubicPoint([192, sy], [310, sy], [365, ty], [492, ty], easeInOut(u));
        return (
          <g key={p.id} transform={`translate(${px - 32}, ${py - 13})`}>
            <rect width="64" height="26" rx="6" fill="#dc2626" />
            <text x="32" y="17" textAnchor="middle" fontSize="11" fontWeight="700" fill="#ffffff" fontFamily="var(--font-mono)">
              {p.label}
            </text>
          </g>
        );
      })}
    </g>
  );
}

function renderSaltGateScene(t: number) {
  const localT = t - 6; // 0..5s
  const gateDrop = easeInOut(localT / 0.7);
  const gateY = lerp(80, 120, gateDrop);

  // Incoming red bot_01 packets STOP cleanly at left edge of SALT GATE (x=312)
  const incoming = Array.from({ length: 5 }, (_, i) => ({
    id: `in-${i}`,
    start: 0.25 + i * 0.85,
    dur: 0.8,
  }));

  // Outgoing colored bot_01#N packets START cleanly at right edge of SALT GATE (x=462)
  const outgoing = Array.from({ length: 6 }, (_, i) => ({
    id: `out-${i}`,
    bucket: i % 4,
    start: 0.95 + i * 0.62,
    dur: 1.1,
  }));

  return (
    <g>
      <rect x="28" y="16" width="744" height="46" rx="10" fill="var(--bg-card)" stroke="var(--border-subtle)" />
      <text x="44" y="44" fontSize="13.5" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-sans)">
        Scene 2: Salt the Big Table (0..3)
      </text>
      <text x="756" y="44" textAnchor="end" fontSize="11.5" fontWeight="700" fontFamily="var(--font-mono)" fill="var(--accent-primary)">
        bot_01 → bot_01#0..#3
      </text>

      {/* Guide Lanes */}
      <line x1="184" y1="238" x2="320" y2="238" stroke="var(--accent-error)" strokeWidth="3" strokeDasharray="6 5" strokeOpacity="0.5" />
      {[0, 1, 2, 3].map((b) => {
        const ty = 126 + b * 74;
        return (
          <path
            key={`out-lane-${b}`}
            d={`M 456 238 C 515 238, 540 ${ty}, 615 ${ty}`}
            fill="none"
            stroke={SALT_COLORS[b]}
            strokeOpacity="0.45"
            strokeWidth="2.5"
          />
        );
      })}

      {/* Left Hot Stream Box */}
      <rect x="28" y="178" width="156" height="120" rx="12" fill="var(--bg-card)" stroke="var(--accent-error)" strokeWidth="1.5" />
      <text x="44" y="210" fontSize="13.5" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-mono)">
        orders_fact
      </text>
      <rect x="42" y="224" width="128" height="32" rx="7" fill="var(--accent-error-tint)" />
      <text x="106" y="245" textAnchor="middle" fontSize="12" fontWeight="700" fill="var(--accent-error)" fontFamily="var(--font-mono)">
        bot_01 (hot)
      </text>
      <text x="44" y="280" fontSize="11" fill="var(--text-muted)" fontFamily="var(--font-sans)">
        1 bottleneck key
      </text>

      {/* Right Salted Bucket Targets */}
      {[0, 1, 2, 3].map((b) => {
        const ty = 98 + b * 74;
        return (
          <g key={`tb-${b}`}>
            <rect x="615" y={ty} width="157" height="56" rx="10" fill="var(--bg-card)" stroke={SALT_COLORS[b]} strokeWidth="1.5" />
            <rect x="628" y={ty + 14} width="86" height="28" rx="6" fill={SALT_COLORS[b]} />
            <text x="671" y={ty + 32.5} textAnchor="middle" fontSize="11.5" fontWeight="700" fill="#ffffff" fontFamily="var(--font-mono)">
              bot_01#{b}
            </text>
            <text x="758" y={ty + 32.5} textAnchor="end" fontSize="12" fontWeight="700" fill={SALT_COLORS[b]} fontFamily="var(--font-mono)">
              25%
            </text>
          </g>
        );
      })}

      {/* Incoming Red Packets (behind gate edge, fading into gate) */}
      {incoming.map((p) => {
        const u = (localT - p.start) / p.dur;
        if (u <= 0 || u >= 1) return null;
        const px = lerp(196, 286, easeInOut(u));
        const op = u > 0.78 ? 1 - (u - 0.78) / 0.22 : 1;
        return (
          <g key={p.id} transform={`translate(${px - 30}, 225)`} opacity={op}>
            <rect width="60" height="26" rx="6" fill="#dc2626" />
            <text x="30" y="17" textAnchor="middle" fontSize="11" fontWeight="700" fill="#ffffff" fontFamily="var(--font-mono)">
              bot_01
            </text>
          </g>
        );
      })}

      {/* Outgoing Colored Packets (emerge cleanly after gate right edge x=460, fade before box x=608) */}
      {outgoing.map((p) => {
        const u = (localT - p.start) / p.dur;
        if (u <= 0 || u >= 1) return null;
        const ty = 126 + p.bucket * 74;
        const [px, py] = cubicPoint([488, 238], [525, 238], [542, ty], [582, ty], easeInOut(u));
        const op = u < 0.14 ? u / 0.14 : u > 0.8 ? 1 - (u - 0.8) / 0.2 : 1;
        return (
          <g key={p.id} transform={`translate(${px - 37}, ${py - 12})`} opacity={op}>
            <rect width="74" height="24" rx="6" fill={SALT_COLORS[p.bucket]} />
            <text x="37" y="16" textAnchor="middle" fontSize="10.5" fontWeight="700" fill="#ffffff" fontFamily="var(--font-mono)">
              bot_01#{p.bucket}
            </text>
          </g>
        );
      })}

      {/* Center Salt Gate (drawn ON TOP so packets cleanly enter/exit its sides) */}
      <g transform={`translate(320, ${gateY})`}>
        <rect width="136" height="236" rx="14" fill="var(--bg-card)" stroke="var(--accent-primary)" strokeWidth="2.4" />
        <rect width="136" height="236" rx="14" fill="var(--accent-primary-tint)" opacity="0.65" />
        <text x="68" y="34" textAnchor="middle" fontSize="12.5" fontWeight="800" fill="var(--accent-primary)" fontFamily="var(--font-sans)">
          SALT GATE
        </text>
        <rect x="16" y="48" width="104" height="28" rx="6" fill="var(--bg-card)" stroke="var(--accent-primary)" strokeOpacity="0.45" />
        <text x="68" y="66.5" textAnchor="middle" fontSize="11.5" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-mono)">
          rand() * 4
        </text>
        {[0, 1, 2, 3].map((b) => (
          <g key={`gb-${b}`} transform={`translate(22, ${92 + b * 33})`}>
            <rect width="92" height="24" rx="6" fill={SALT_COLORS[b]} />
            <text x="46" y="16" textAnchor="middle" fontSize="11" fontWeight="700" fill="#ffffff" fontFamily="var(--font-mono)">
              → #{b}
            </text>
          </g>
        ))}
      </g>
    </g>
  );
}

function renderExplodeDimScene(t: number) {
  const localT = t - 11; // 0..5s

  // Zero ghost pile-up! Right-side cards stay cleanly in their final slots and illuminate sequentially
  // as small glowing tokens travel along each curved branch from users_dim.
  return (
    <g>
      <rect x="28" y="16" width="744" height="46" rx="10" fill="var(--bg-card)" stroke="var(--border-subtle)" />
      <text x="44" y="44" fontSize="13.5" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-sans)">
        Scene 3: Explode Small Dimension Table (0..3)
      </text>
      <text x="756" y="44" textAnchor="end" fontSize="11.5" fontWeight="700" fontFamily="var(--font-mono)" fill="var(--accent-success)">
        1 row → 4 copies
      </text>

      {/* Left Original Dim Row */}
      <rect x="34" y="176" width="218" height="128" rx="12" fill="var(--bg-card)" stroke="var(--border-strong)" strokeWidth="1.5" />
      <text x="50" y="206" fontSize="13.5" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-mono)">
        users_dim (small)
      </text>
      <text x="50" y="226" fontSize="11.5" fill="var(--text-muted)" fontFamily="var(--font-sans)">
        1 row for hot key bot_01
      </text>
      <rect x="50" y="242" width="186" height="40" rx="8" fill="var(--accent-error-tint)" stroke="var(--accent-error)" strokeOpacity="0.6" />
      <text x="143" y="267" textAnchor="middle" fontSize="12.5" fontWeight="700" fill="var(--accent-error)" fontFamily="var(--font-mono)">
        bot_01 | BotCorp
      </text>

      {/* Curved Explode Lanes + Traveling Clone Tokens */}
      {[0, 1, 2, 3].map((b) => {
        const ty = 126 + b * 74;
        const startT = 0.35 + b * 0.65;
        const tokenU = (localT - startT) / 1.05;
        const arrived = easeInOut((localT - (startT + 0.85)) / 0.45);
        const [tx, tyPos] = cubicPoint(
          [252, 260],
          [340, 260],
          [365, ty],
          [454, ty],
          clamp01(tokenU),
        );

        return (
          <g key={`ex-${b}`}>
            <path
              d={`M 252 260 C 340 260, 365 ${ty}, 454 ${ty}`}
              fill="none"
              stroke={SALT_COLORS[b]}
              strokeOpacity={0.22 + 0.55 * arrived}
              strokeWidth={arrived > 0.5 ? 2.8 : 1.8}
              strokeDasharray={arrived > 0.5 ? undefined : '5 5'}
            />

            {tokenU > 0 && tokenU < 1 && (
              <g transform={`translate(${tx - 24}, ${tyPos - 12})`}>
                <rect width="48" height="24" rx="6" fill={SALT_COLORS[b]} />
                <text x="24" y="16" textAnchor="middle" fontSize="11" fontWeight="700" fill="#ffffff" fontFamily="var(--font-mono)">
                  #{b}
                </text>
              </g>
            )}

            {/* Clean fixed-slot target card lighting up sequentially */}
            <g transform={`translate(456, ${98 + b * 74})`} opacity={0.2 + 0.8 * arrived}>
              <rect
                width="314"
                height="56"
                rx="10"
                fill="var(--bg-card)"
                stroke={arrived > 0.5 ? SALT_COLORS[b] : 'var(--border-subtle)'}
                strokeWidth={arrived > 0.5 ? 2 : 1.25}
              />
              <rect x="14" y="14" width="104" height="28" rx="6" fill={SALT_COLORS[b]} />
              <text x="66" y="32.5" textAnchor="middle" fontSize="11.5" fontWeight="700" fill="#ffffff" fontFamily="var(--font-mono)">
                bot_01#{b}
              </text>
              <text x="130" y="32.5" fontSize="12" fontWeight="600" fill="var(--text-primary)" fontFamily="var(--font-mono)">
                | BotCorp
              </text>
              <text
                x="298"
                y="32.5"
                textAnchor="end"
                fontSize="11"
                fontWeight="700"
                fontFamily="var(--font-mono)"
                fill={arrived > 0.5 ? 'var(--accent-success)' : 'var(--text-muted)'}
              >
                {arrived > 0.5 ? `copy ${b + 1}/4 ✓` : `slot #${b}`}
              </text>
            </g>
          </g>
        );
      })}
    </g>
  );
}

function renderBalancedShuffleScene(t: number) {
  const localT = t - 16; // 0..5s
  const fillU = easeInOut((localT - 0.65) / 3.35);
  const pct = Math.round(fillU * 100);
  const secVal = Math.max(1, Math.round(lerp(0, 5, fillU)));
  const done = pct >= 100;

  return (
    <g>
      <rect x="28" y="16" width="744" height="46" rx="10" fill="var(--bg-card)" stroke="var(--border-subtle)" />
      <text x="44" y="44" fontSize="13.5" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-sans)">
        Scene 4: Balanced Parallel Join (4 Executors)
      </text>
      <rect x="400" y="30" width="218" height="18" rx="9" fill="var(--bg-subtle)" />
      <rect
        x="400"
        y="30"
        width={Math.max(12, fillU * 218)}
        height="18"
        rx="9"
        fill="var(--accent-success)"
      />
      <text x="632" y="44" fontSize="12.5" fontWeight="700" fontFamily="var(--font-mono)" fill="var(--accent-success)">
        {pct}% {done ? 'DONE (5s!)' : `· ${secVal}s`}
      </text>

      {/* Straight Parallel Join Lanes */}
      {[0, 1, 2, 3].map((b) => {
        const y = executorY(b) + 33;
        return (
          <line
            key={`par-lane-${b}`}
            x1="214"
            y1={y}
            x2="490"
            y2={y}
            stroke={SALT_COLORS[b]}
            strokeWidth="2.5"
            strokeOpacity="0.45"
          />
        );
      })}

      {/* Left Salted Bucket Sources */}
      {[0, 1, 2, 3].map((b) => {
        const y = executorY(b);
        return (
          <g key={`src-b-${b}`}>
            <rect x="28" y={y + 8} width="186" height="50" rx="10" fill="var(--bg-card)" stroke={SALT_COLORS[b]} strokeWidth="1.5" />
            <rect x="40" y={y + 19} width="86" height="28" rx="6" fill={SALT_COLORS[b]} />
            <text x="83" y={y + 37.5} textAnchor="middle" fontSize="11" fontWeight="700" fill="#ffffff" fontFamily="var(--font-mono)">
              bot_01#{b}
            </text>
            <text x="200" y={y + 37.5} textAnchor="end" fontSize="11" fill="var(--text-secondary)" fontFamily="var(--font-mono)">
              + dim#{b}
            </text>
          </g>
        );
      })}

      {/* Flying Paired Packets spaced cleanly between x=254 and x=450 */}
      {[0, 1, 2, 3].map((b) =>
        [0, 1].map((k) => {
          const u = (localT - (0.25 + k * 1.35)) / 1.55;
          if (u <= 0 || u >= 1) return null;
          const x = lerp(254, 450, easeInOut(u));
          const y = executorY(b) + 33;
          return (
            <g key={`fp-${b}-${k}`} transform={`translate(${x - 31}, ${y - 12})`}>
              <rect width="62" height="24" rx="6" fill={SALT_COLORS[b]} />
              <text x="31" y="16" textAnchor="middle" fontSize="10.5" fontWeight="700" fill="#ffffff" fontFamily="var(--font-mono)">
                #{b} join
              </text>
            </g>
          );
        }),
      )}

      {/* Right Executors — ALL Finishing Together! */}
      {[0, 1, 2, 3].map((b) => {
        const y = executorY(b);
        return (
          <g key={`bal-exec-${b}`}>
            <rect
              x="490"
              y={y}
              width="282"
              height="66"
              rx="10"
              fill="var(--bg-card)"
              stroke={done ? 'var(--accent-success)' : SALT_COLORS[b]}
              strokeWidth={done ? 2 : 1.5}
            />
            <text x="506" y={y + 23} fontSize="13" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-mono)">
              Executor {b} (salt #{b})
            </text>
            <text
              x="756"
              y={y + 23}
              textAnchor="end"
              fontSize="11.5"
              fontWeight="700"
              fontFamily="var(--font-mono)"
              fill={done ? 'var(--accent-success)' : 'var(--text-secondary)'}
            >
              {done ? '5s ✓ · 0 Spill' : `${pct}%`}
            </text>
            <rect x="506" y={y + 34} width="250" height="14" rx="7" fill="var(--bg-subtle)" />
            <rect
              x="506"
              y={y + 34}
              width={Math.max(10, fillU * 250)}
              height="14"
              rx="7"
              fill={done ? 'var(--accent-success)' : SALT_COLORS[b]}
            />
            <text x="506" y={y + 60} fontSize="10.5" fill="var(--text-muted)" fontFamily="var(--font-mono)">
              25% of bot_01 · Fits in RAM
            </text>
          </g>
        );
      })}
    </g>
  );
}

function renderStripResultScene(t: number) {
  const localT = t - 21; // 0..3s
  // Animate suffix badges sliding out & fading cleanly between 0.4s and 2.1s (never gone instantaneously)
  const fadeU = easeInOut((localT - 0.4) / 1.5);
  const badgeOpacity = Math.max(0, 1 - fadeU);
  const badgeShiftX = lerp(0, 26, fadeU);
  const popU = easeInOut((localT - 0.7) / 1.0);

  return (
    <g>
      <rect x="28" y="16" width="744" height="46" rx="10" fill="var(--bg-card)" stroke="var(--accent-success)" strokeWidth="1.5" />
      <text x="44" y="44" fontSize="13.5" fontWeight="700" fill="var(--accent-success)" fontFamily="var(--font-sans)">
        Scene 5: Strip Salt Suffix → Exact Clean Output
      </text>

      {/* Output Rows Card */}
      <rect x="92" y="84" width="616" height="228" rx="14" fill="var(--bg-card)" stroke="var(--border-strong)" strokeWidth="1.5" />
      <text x="118" y="114" fontSize="13" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-mono)">
        joined_orders (clean output)
      </text>

      {[0, 1, 2, 3].map((b) => {
        const ry = 130 + b * 42;
        return (
          <g key={`res-${b}`}>
            <rect x="118" y={ry} width="564" height="34" rx="8" fill="var(--bg-canvas)" stroke="var(--border-subtle)" />
            <text x="136" y={ry + 22} fontSize="12.5" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-mono)">
              bot_01
            </text>
            <g opacity={badgeOpacity} transform={`translate(${badgeShiftX}, 0)`}>
              <rect x="192" y={ry + 7} width="34" height="20" rx="5" fill={SALT_COLORS[b]} />
              <text x="209" y={ry + 21} textAnchor="middle" fontSize="11" fontWeight="700" fill="#ffffff" fontFamily="var(--font-mono)">
                #{b}
              </text>
              {fadeU > 0.15 && (
                <line
                  x1="190"
                  y1={ry + 17}
                  x2="228"
                  y2={ry + 17}
                  stroke="#dc2626"
                  strokeWidth="2.2"
                />
              )}
            </g>
            <text
              x={lerp(240, 200, fadeU)}
              y={ry + 22}
              fontSize="12.5"
              fill="var(--text-secondary)"
              fontFamily="var(--font-mono)"
            >
              → BotCorp · order_amt = ${140 + b * 25}
            </text>
            <text
              x="664"
              y={ry + 22}
              textAnchor="end"
              fontSize="11.5"
              fontWeight="700"
              fill="var(--accent-success)"
              fontFamily="var(--font-mono)"
            >
              ✓ exact
            </text>
          </g>
        );
      })}

      {/* Big Before -> After Scoreboard */}
      <g opacity={0.3 + 0.7 * popU} transform={`translate(0, ${lerp(10, 0, popU)})`}>
        <rect x="92" y="330" width="286" height="82" rx="12" fill="var(--accent-error-tint)" stroke="var(--accent-error)" strokeOpacity="0.6" />
        <text x="235" y="359" textAnchor="middle" fontSize="11.5" fontWeight="700" fill="var(--accent-error)" fontFamily="var(--font-sans)">
          BEFORE (NO SALT)
        </text>
        <text x="235" y="391" textAnchor="middle" fontSize="22" fontWeight="800" fill="var(--accent-error)" fontFamily="var(--font-mono)">
          95s · 6.2 GB spill
        </text>

        <text x="400" y="378" textAnchor="middle" fontSize="24" fontWeight="800" fill="var(--text-primary)">
          →
        </text>

        <rect x="422" y="330" width="286" height="82" rx="12" fill="var(--accent-success-tint)" stroke="var(--accent-success)" strokeWidth="1.5" />
        <text x="565" y="359" textAnchor="middle" fontSize="11.5" fontWeight="700" fill="var(--accent-success)" fontFamily="var(--font-sans)">
          AFTER (SALT 0..3)
        </text>
        <text x="565" y="391" textAnchor="middle" fontSize="22" fontWeight="800" fill="var(--accent-success)" fontFamily="var(--font-mono)">
          5s · 19× faster
        </text>
      </g>
    </g>
  );
}

export function SparkSaltingMotion() {
  return (
    <MotionExplainerPlayer
      title="Spark Key Salting — Live Execution Animation"
      subtitle="Watch a real hot key stall one executor at 99%, then get salted, exploded, shuffled evenly, and finish 19× faster."
      durationSec={DURATION_SEC}
      posterTimeSec={3.4}
      scenes={SALTING_SCENES}
      renderScene={(timeSec) => {
        if (timeSec < 6) return renderSkewScene(timeSec);
        if (timeSec < 11) return renderSaltGateScene(timeSec);
        if (timeSec < 16) return renderExplodeDimScene(timeSec);
        if (timeSec < 21) return renderBalancedShuffleScene(timeSec);
        return renderStripResultScene(timeSec);
      }}
    />
  );
}
