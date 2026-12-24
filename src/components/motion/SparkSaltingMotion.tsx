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
  },
  {
    id: 'explode',
    label: 'Explode Dim',
    startSec: 11,
    endSec: 16,
    caption:
      'To keep the join exact, replicate the single small dimension row (bot_01 | BotCorp) across all 4 salt buckets (#0, #1, #2, #3).',
  },
  {
    id: 'shuffle',
    label: 'Parallel Join',
    startSec: 16,
    endSec: 21,
    caption:
      'Now all 4 salted fact streams and their matching dimension copies shuffle evenly to Executors 0–3 — finishing in lockstep in 5s with 0 disk spill.',
  },
  {
    id: 'strip',
    label: 'Strip Salt',
    startSec: 21,
    endSec: 24,
    caption:
      'Drop the temporary #0..#3 suffix to emit clean joined rows. Same exact output — 95s + Disk Spill reduced to 5s (19× faster).',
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
  return 92 + idx * 82;
}

function renderSkewScene(t: number) {
  const localT = t;
  const jobPct =
    localT < 2.2
      ? Math.round(lerp(8, 75, localT / 2.2))
      : localT < 4.5
        ? Math.round(lerp(75, 99, (localT - 2.2) / 2.3))
        : 99;
  const exec3Sec = localT < 1.2 ? Math.round(lerp(1, 12, localT / 1.2)) : Math.round(lerp(12, 95, (localT - 1.2) / 4.3));
  const spillActive = localT > 2.4;
  const pulse = 0.78 + 0.22 * Math.sin(localT * 9);

  // Packets flying from source (170, 240) to executors (510, y)
  const normalPackets = [
    { id: 'n0', target: 0, label: 'u_12', start: 0.15, dur: 1.05 },
    { id: 'n1', target: 1, label: 'u_44', start: 0.25, dur: 1.05 },
    { id: 'n2', target: 2, label: 'u_73', start: 0.35, dur: 1.05 },
    { id: 'n3', target: 0, label: 'u_19', start: 0.65, dur: 1.05 },
    { id: 'n4', target: 1, label: 'u_58', start: 0.78, dur: 1.05 },
    { id: 'n5', target: 2, label: 'u_81', start: 0.9, dur: 1.05 },
  ];

  const hotPackets = Array.from({ length: 8 }, (_, i) => ({
    id: `h${i}`,
    label: 'bot_01',
    start: 0.3 + i * 0.52,
    dur: 1.15,
  }));

  const execProgress = [
    easeInOut((localT - 0.5) / 1.4),
    easeInOut((localT - 0.6) / 1.4),
    easeInOut((localT - 0.7) / 1.4),
    easeInOut((localT - 0.6) / 3.8),
  ];

  return (
    <g>
      {/* Top Job Progress Bar */}
      <rect x="28" y="18" width="744" height="44" rx="10" fill="var(--bg-card)" stroke="var(--border-subtle)" />
      <text x="44" y="44" fontSize="12" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-sans)">
        Spark Stage 1 (Hash Partition by user_id)
      </text>
      <rect x="360" y="31" width="265" height="18" rx="9" fill="var(--bg-subtle)" />
      <rect
        x="360"
        y="31"
        width={Math.max(12, (jobPct / 100) * 265)}
        height="18"
        rx="9"
        fill={spillActive ? 'var(--accent-error)' : 'var(--accent-primary)'}
      />
      <text
        x="638"
        y="44"
        fontSize="12"
        fontWeight="700"
        fontFamily="var(--font-mono)"
        fill={spillActive ? 'var(--accent-error)' : 'var(--text-primary)'}
      >
        {jobPct}% {spillActive ? '(STALLED!)' : ''}
      </text>

      {/* Curved Shuffle Guide Lanes */}
      {[0, 1, 2, 3].map((i) => {
        const ty = executorY(i) + 32;
        return (
          <path
            key={`lane-${i}`}
            d={`M 184 252 C 310 252, 360 ${ty}, 500 ${ty}`}
            fill="none"
            stroke={i === 3 ? 'var(--accent-error)' : 'var(--border-strong)'}
            strokeOpacity={i === 3 ? 0.55 : 0.35}
            strokeWidth={i === 3 ? 3 : 1.5}
            strokeDasharray={i === 3 ? '6 5' : undefined}
          />
        );
      })}

      {/* Source Table Box */}
      <rect x="28" y="148" width="156" height="208" rx="12" fill="var(--bg-card)" stroke="var(--border-strong)" strokeWidth="1.5" />
      <text x="44" y="176" fontSize="12" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-mono)">
        orders_fact
      </text>
      <text x="44" y="194" fontSize="10.5" fill="var(--text-muted)" fontFamily="var(--font-sans)">
        10M rows · Skewed
      </text>
      <rect x="44" y="210" width="124" height="24" rx="6" fill="var(--accent-primary-tint)" />
      <text x="54" y="226" fontSize="10.5" fontWeight="600" fill="var(--accent-primary)" fontFamily="var(--font-mono)">
        u_12, u_44 (20%)
      </text>
      <rect x="44" y="242" width="124" height="58" rx="6" fill="var(--accent-error-tint)" stroke="var(--accent-error)" strokeOpacity="0.6" />
      <text x="54" y="264" fontSize="11" fontWeight="700" fill="var(--accent-error)" fontFamily="var(--font-mono)">
        bot_01 (80%!)
      </text>
      <text x="54" y="282" fontSize="10" fill="var(--accent-error)" fontFamily="var(--font-sans)">
        Same hash → Exec 3
      </text>
      <text x="44" y="330" fontSize="10" fill="var(--text-muted)" fontFamily="var(--font-mono)">
        hash(key) % 4
      </text>

      {/* Executors 0..3 */}
      {[0, 1, 2, 3].map((i) => {
        const ey = executorY(i);
        const pct = Math.round(execProgress[i]! * 100);
        const isHot = i === 3;
        const isDoneNormal = !isHot && pct >= 100;
        const fillCol = isHot && spillActive ? 'var(--accent-error)' : isDoneNormal ? 'var(--accent-success)' : 'var(--accent-primary)';
        return (
          <g key={`exec-${i}`}>
            <rect
              x="500"
              y={ey}
              width="272"
              height="66"
              rx="10"
              fill="var(--bg-card)"
              stroke={isHot && spillActive ? 'var(--accent-error)' : isDoneNormal ? 'var(--accent-success)' : 'var(--border-strong)'}
              strokeWidth={isHot && spillActive ? 2 : 1.25}
            />
            <text x="516" y={ey + 22} fontSize="12" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-mono)">
              Executor {i} {isHot ? '(HOT!)' : ''}
            </text>
            <text
              x="756"
              y={ey + 22}
              textAnchor="end"
              fontSize="11"
              fontWeight="700"
              fontFamily="var(--font-mono)"
              fill={isHot && spillActive ? 'var(--accent-error)' : isDoneNormal ? 'var(--accent-success)' : 'var(--text-muted)'}
            >
              {isHot ? `${exec3Sec}s` : isDoneNormal ? '2s ✓ IDLE' : `${pct}%`}
            </text>
            <rect x="516" y={ey + 34} width="240" height="14" rx="7" fill="var(--bg-subtle)" />
            <rect x="516" y={ey + 34} width={Math.max(8, (pct / 100) * 240)} height="14" rx="7" fill={fillCol} />
            {isHot && spillActive && (
              <g opacity={pulse}>
                <rect x="516" y={ey + 51} width="128" height="13" rx="4" fill="var(--accent-error-tint)" />
                <text x="522" y={ey + 60.5} fontSize="8.8" fontWeight="700" fontFamily="var(--font-mono)" fill="var(--accent-error)">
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
        const ty = executorY(p.target) + 32;
        const [px, py] = cubicPoint([184, 252], [310, 252], [360, ty], [500, ty], easeInOut(u));
        return (
          <g key={p.id} transform={`translate(${px - 26}, ${py - 11})`}>
            <rect width="52" height="22" rx="6" fill="var(--accent-primary)" />
            <text x="26" y="14.5" textAnchor="middle" fontSize="10" fontWeight="700" fill="#ffffff" fontFamily="var(--font-mono)">
              {p.label}
            </text>
          </g>
        );
      })}

      {/* Flying Hot bot_01 Packets */}
      {hotPackets.map((p) => {
        const u = (localT - p.start) / p.dur;
        if (u <= 0 || u >= 1) return null;
        const ty = executorY(3) + 32;
        const [px, py] = cubicPoint([184, 252], [310, 252], [360, ty], [500, ty], easeInOut(u));
        return (
          <g key={p.id} transform={`translate(${px - 30}, ${py - 12})`}>
            <rect width="60" height="24" rx="6" fill="#dc2626" />
            <text x="30" y="15.5" textAnchor="middle" fontSize="10" fontWeight="700" fill="#ffffff" fontFamily="var(--font-mono)">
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
  const gateDrop = easeInOut(localT / 0.8);
  const gateY = lerp(-90, 128, gateDrop);

  // 7 bot_01 packets flow left -> gate (380) -> split into 4 colored streams (615+)
  const packets = Array.from({ length: 7 }, (_, i) => ({
    id: `s-${i}`,
    bucket: i % 4,
    start: 0.35 + i * 0.56,
    dur: 2.35,
  }));

  return (
    <g>
      {/* Title Banner */}
      <rect x="28" y="18" width="744" height="44" rx="10" fill="var(--bg-card)" stroke="var(--border-subtle)" />
      <text x="44" y="44" fontSize="12" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-sans)">
        Step 1 of Salting: Add Random Salt (0..3) to Hot Key on Big Table
      </text>
      <text x="756" y="44" textAnchor="end" fontSize="10.5" fontWeight="700" fontFamily="var(--font-mono)" fill="var(--accent-primary)">
        concat(key, &apos;#&apos;, rand(0..3))
      </text>

      {/* Guide Lanes out of Salt Gate */}
      {[0, 1, 2, 3].map((b) => {
        const ty = 132 + b * 74;
        return (
          <path
            key={`out-${b}`}
            d={`M 455 244 C 520 244, 540 ${ty}, 615 ${ty}`}
            fill="none"
            stroke={SALT_COLORS[b]}
            strokeOpacity="0.45"
            strokeWidth="2.5"
          />
        );
      })}
      <line x1="184" y1="244" x2="320" y2="244" stroke="var(--accent-error)" strokeWidth="3" strokeDasharray="6 5" strokeOpacity="0.55" />

      {/* Left Hot Stream Box */}
      <rect x="28" y="186" width="156" height="116" rx="12" fill="var(--bg-card)" stroke="var(--accent-error)" strokeWidth="1.5" />
      <text x="44" y="218" fontSize="12" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-mono)">
        orders_fact
      </text>
      <rect x="44" y="232" width="124" height="30" rx="6" fill="var(--accent-error-tint)" />
      <text x="106" y="251" textAnchor="middle" fontSize="11.5" fontWeight="700" fill="var(--accent-error)" fontFamily="var(--font-mono)">
        bot_01 (100% hot)
      </text>
      <text x="44" y="284" fontSize="10" fill="var(--text-muted)" fontFamily="var(--font-sans)">
        Single key bottleneck
      </text>

      {/* Center Salt Gate */}
      <g transform={`translate(320, ${gateY})`}>
        <rect width="136" height="232" rx="14" fill="var(--accent-primary-tint)" stroke="var(--accent-primary)" strokeWidth="2.2" />
        <text x="68" y="34" textAnchor="middle" fontSize="11.5" fontWeight="800" fill="var(--accent-primary)" fontFamily="var(--font-sans)">
          SALT GATE
        </text>
        <rect x="16" y="48" width="104" height="28" rx="6" fill="var(--bg-card)" stroke="var(--accent-primary)" strokeOpacity="0.4" />
        <text x="68" y="66" textAnchor="middle" fontSize="10.5" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-mono)">
          rand() * 4
        </text>
        {[0, 1, 2, 3].map((b) => (
          <g key={`gb-${b}`} transform={`translate(22, ${92 + b * 32})`}>
            <rect width="92" height="22" rx="6" fill={SALT_COLORS[b]} />
            <text x="46" y="14.5" textAnchor="middle" fontSize="10" fontWeight="700" fill="#ffffff" fontFamily="var(--font-mono)">
              → #{b}
            </text>
          </g>
        ))}
      </g>

      {/* Right Salted Bucket Targets */}
      {[0, 1, 2, 3].map((b) => {
        const ty = 104 + b * 74;
        return (
          <g key={`tb-${b}`}>
            <rect x="615" y={ty} width="157" height="56" rx="10" fill="var(--bg-card)" stroke={SALT_COLORS[b]} strokeWidth="1.5" />
            <rect x="629" y={ty + 14} width="84" height="28" rx="6" fill={SALT_COLORS[b]} />
            <text x="671" y={ty + 32} textAnchor="middle" fontSize="11" fontWeight="700" fill="#ffffff" fontFamily="var(--font-mono)">
              bot_01#{b}
            </text>
            <text x="758" y={ty + 32} textAnchor="end" fontSize="11" fontWeight="700" fill={SALT_COLORS[b]} fontFamily="var(--font-mono)">
              25%
            </text>
          </g>
        );
      })}

      {/* Packets morphing from red bot_01 -> colored bot_01#N */}
      {packets.map((p) => {
        const u = (localT - p.start) / p.dur;
        if (u <= 0 || u >= 1) return null;
        let px = 0;
        let py = 244;
        let col = '#dc2626';
        let label = 'bot_01';
        if (u < 0.42) {
          px = lerp(184, 345, u / 0.42);
        } else {
          const outU = easeInOut((u - 0.42) / 0.58);
          const ty = 132 + p.bucket * 74;
          [px, py] = cubicPoint([430, 244], [510, 244], [535, ty], [615, ty], outU);
          col = SALT_COLORS[p.bucket]!;
          label = `bot_01#${p.bucket}`;
        }
        return (
          <g key={p.id} transform={`translate(${px - 38}, ${py - 12})`}>
            <rect width="76" height="24" rx="6" fill={col} />
            <text x="38" y="15.5" textAnchor="middle" fontSize="10" fontWeight="700" fill="#ffffff" fontFamily="var(--font-mono)">
              {label}
            </text>
          </g>
        );
      })}

      {/* Bottom Code Strip */}
      <rect x="28" y="408" width="744" height="34" rx="8" fill="var(--bg-card)" stroke="var(--border-subtle)" />
      <text x="400" y="429" textAnchor="middle" fontSize="11" fontFamily="var(--font-mono)" fill="var(--text-primary)">
        fact_salted = fact.withColumn(&quot;join_key&quot;, F.concat(F.col(&quot;user_id&quot;), F.lit(&quot;#&quot;), (F.rand()*4).cast(&quot;int&quot;)))
      </text>
    </g>
  );
}

function renderExplodeDimScene(t: number) {
  const localT = t - 11; // 0..5s
  const splitU = easeInOut((localT - 0.6) / 1.8);

  return (
    <g>
      <rect x="28" y="18" width="744" height="44" rx="10" fill="var(--bg-card)" stroke="var(--border-subtle)" />
      <text x="44" y="44" fontSize="12" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-sans)">
        Step 2 of Salting: Explode Small Dimension Key Across 0..3
      </text>
      <text x="756" y="44" textAnchor="end" fontSize="10.5" fontWeight="700" fontFamily="var(--font-mono)" fill="var(--accent-success)">
        explode(array(0, 1, 2, 3))
      </text>

      {/* Left Original Dim Row */}
      <rect x="34" y="176" width="212" height="120" rx="12" fill="var(--bg-card)" stroke="var(--border-strong)" strokeWidth="1.5" />
      <text x="50" y="204" fontSize="12" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-mono)">
        users_dim (small)
      </text>
      <text x="50" y="222" fontSize="10.5" fill="var(--text-muted)" fontFamily="var(--font-sans)">
        1 row for hot key bot_01
      </text>
      <rect x="50" y="236" width="180" height="38" rx="8" fill="var(--accent-error-tint)" stroke="var(--accent-error)" strokeOpacity="0.6" />
      <text x="140" y="259" textAnchor="middle" fontSize="11.5" fontWeight="700" fill="var(--accent-error)" fontFamily="var(--font-mono)">
        bot_01 | BotCorp
      </text>

      {/* Connecting Explode Lines */}
      {[0, 1, 2, 3].map((b) => {
        const ty = 132 + b * 74;
        return (
          <path
            key={`ex-line-${b}`}
            d={`M 246 254 C 340 254, 370 ${ty}, 456 ${ty}`}
            fill="none"
            stroke={SALT_COLORS[b]}
            strokeOpacity={0.25 + 0.55 * splitU}
            strokeWidth="2.5"
          />
        );
      })}

      {/* Animated Cloned Dim Rows */}
      {[0, 1, 2, 3].map((b) => {
        const startX = 140;
        const startY = 236;
        const endX = 456;
        const endY = 104 + b * 74;
        const x = lerp(startX, endX, splitU);
        const y = lerp(startY, endY, splitU);
        const opacity = clamp01(0.2 + splitU * 0.9);
        return (
          <g key={`dim-copy-${b}`} transform={`translate(${x}, ${y})`} opacity={opacity}>
            <rect width="310" height="54" rx="10" fill="var(--bg-card)" stroke={SALT_COLORS[b]} strokeWidth="2" />
            <rect x="14" y="13" width="102" height="28" rx="6" fill={SALT_COLORS[b]} />
            <text x="65" y="31" textAnchor="middle" fontSize="11" fontWeight="700" fill="#ffffff" fontFamily="var(--font-mono)">
              bot_01#{b}
            </text>
            <text x="130" y="31" fontSize="11.5" fontWeight="600" fill="var(--text-primary)" fontFamily="var(--font-mono)">
              | BotCorp
            </text>
            <text x="296" y="31" textAnchor="end" fontSize="10" fontWeight="700" fill="var(--accent-success)" fontFamily="var(--font-mono)">
              copy {b + 1}/4
            </text>
          </g>
        );
      })}

      {/* Bottom Code Strip */}
      <rect x="28" y="408" width="744" height="34" rx="8" fill="var(--bg-card)" stroke="var(--border-subtle)" />
      <text x="400" y="429" textAnchor="middle" fontSize="11" fontFamily="var(--font-mono)" fill="var(--text-primary)">
        dim_exp = dim.withColumn(&quot;s&quot;, F.explode(F.array(*[F.lit(i) for i in range(4)])))
      </text>
    </g>
  );
}

function renderBalancedShuffleScene(t: number) {
  const localT = t - 16; // 0..5s
  const fillU = easeInOut((localT - 0.8) / 3.2);
  const pct = Math.round(fillU * 100);
  const secVal = Math.max(1, Math.round(lerp(0, 5, fillU)));
  const done = pct >= 100;

  return (
    <g>
      <rect x="28" y="18" width="744" height="44" rx="10" fill="var(--bg-card)" stroke="var(--border-subtle)" />
      <text x="44" y="44" fontSize="12" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-sans)">
        Step 3: Balanced Parallel Join Across All 4 Executors
      </text>
      <rect x="380" y="31" width="245" height="18" rx="9" fill="var(--bg-subtle)" />
      <rect
        x="380"
        y="31"
        width={Math.max(12, fillU * 245)}
        height="18"
        rx="9"
        fill="var(--accent-success)"
      />
      <text x="638" y="44" fontSize="12" fontWeight="700" fontFamily="var(--font-mono)" fill="var(--accent-success)">
        {pct}% {done ? 'DONE (5s!)' : `${secVal}s`}
      </text>

      {/* Straight Parallel Join Lanes */}
      {[0, 1, 2, 3].map((b) => {
        const y = executorY(b) + 33;
        return (
          <line
            key={`par-lane-${b}`}
            x1="210"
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
            <rect x="28" y={y + 8} width="182" height="50" rx="10" fill="var(--bg-card)" stroke={SALT_COLORS[b]} strokeWidth="1.5" />
            <rect x="40" y={y + 19} width="82" height="28" rx="6" fill={SALT_COLORS[b]} />
            <text x="81" y={y + 37} textAnchor="middle" fontSize="10.5" fontWeight="700" fill="#ffffff" fontFamily="var(--font-mono)">
              bot_01#{b}
            </text>
            <text x="198" y={y + 37} textAnchor="end" fontSize="10" fill="var(--text-secondary)" fontFamily="var(--font-mono)">
              + dim#{b}
            </text>
          </g>
        );
      })}

      {/* Flying Paired Packets on ALL 4 Lanes Simultaneously */}
      {[0, 1, 2, 3].map((b) =>
        [0, 1].map((k) => {
          const u = (localT - (0.3 + k * 1.15)) / 1.7;
          if (u <= 0 || u >= 1) return null;
          const x = lerp(246, 456, easeInOut(u));
          const y = executorY(b) + 33;
          return (
            <g key={`fp-${b}-${k}`} transform={`translate(${x - 30}, ${y - 12})`}>
              <rect width="60" height="24" rx="6" fill={SALT_COLORS[b]} />
              <text x="30" y="15.5" textAnchor="middle" fontSize="10" fontWeight="700" fill="#ffffff" fontFamily="var(--font-mono)">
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
            <text x="506" y={y + 23} fontSize="12" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-mono)">
              Executor {b} (salt #{b})
            </text>
            <text x="756" y={y + 23} textAnchor="end" fontSize="11" fontWeight="700" fontFamily="var(--font-mono)" fill={done ? 'var(--accent-success)' : 'var(--text-secondary)'}>
              {done ? '5s ✓ · 0 Spill' : `${pct}%`}
            </text>
            <rect x="506" y={y + 35} width="250" height="14" rx="7" fill="var(--bg-subtle)" />
            <rect x="506" y={y + 35} width={Math.max(10, fillU * 250)} height="14" rx="7" fill={done ? 'var(--accent-success)' : SALT_COLORS[b]} />
            <text x="506" y={y + 60} fontSize="9.5" fill="var(--text-muted)" fontFamily="var(--font-mono)">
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
  const fadeU = easeInOut(localT / 1.4);
  const badgeOpacity = Math.max(0, 1 - fadeU * 1.15);
  const popU = easeInOut((localT - 0.8) / 1.0);

  return (
    <g>
      <rect x="28" y="18" width="744" height="44" rx="10" fill="var(--bg-card)" stroke="var(--accent-success)" strokeWidth="1.5" />
      <text x="44" y="44" fontSize="12" fontWeight="700" fill="var(--accent-success)" fontFamily="var(--font-sans)">
        Step 4: Drop Temporary Salt Suffix → Exact Clean Output
      </text>

      {/* Output Rows Card */}
      <rect x="110" y="92" width="580" height="236" rx="14" fill="var(--bg-card)" stroke="var(--border-strong)" strokeWidth="1.5" />
      <text x="136" y="124" fontSize="12" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-mono)">
        joined_orders (clean output)
      </text>

      {[0, 1, 2, 3].map((b) => {
        const ry = 142 + b * 42;
        return (
          <g key={`res-${b}`}>
            <rect x="136" y={ry} width="528" height="34" rx="8" fill="var(--bg-canvas)" stroke="var(--border-subtle)" />
            <text x="154" y={ry + 21} fontSize="12" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-mono)">
              bot_01
            </text>
            <g opacity={badgeOpacity}>
              <rect x="205" y={ry + 7} width="32" height="20" rx="5" fill={SALT_COLORS[b]} />
              <text x="221" y={ry + 21} textAnchor="middle" fontSize="10.5" fontWeight="700" fill="#ffffff" fontFamily="var(--font-mono)">
                #{b}
              </text>
            </g>
            <text x={lerp(252, 214, fadeU)} y={ry + 21} fontSize="12" fill="var(--text-secondary)" fontFamily="var(--font-mono)">
              → BotCorp · order_amt = ${140 + b * 25}
            </text>
            <text x="646" y={ry + 21} textAnchor="end" fontSize="10.5" fontWeight="700" fill="var(--accent-success)" fontFamily="var(--font-mono)">
              ✓ exact
            </text>
          </g>
        );
      })}

      {/* Big Before -> After Scoreboard */}
      <g opacity={0.25 + 0.75 * popU} transform={`translate(0, ${lerp(12, 0, popU)})`}>
        <rect x="110" y="348" width="268" height="84" rx="12" fill="var(--accent-error-tint)" stroke="var(--accent-error)" strokeOpacity="0.6" />
        <text x="244" y="378" textAnchor="middle" fontSize="11" fontWeight="700" fill="var(--accent-error)" fontFamily="var(--font-sans)">
          BEFORE (NO SALT)
        </text>
        <text x="244" y="408" textAnchor="middle" fontSize="22" fontWeight="800" fill="var(--accent-error)" fontFamily="var(--font-mono)">
          95s · 6.2 GB spill
        </text>

        <text x="400" y="398" textAnchor="middle" fontSize="24" fontWeight="800" fill="var(--text-primary)">
          →
        </text>

        <rect x="422" y="348" width="268" height="84" rx="12" fill="var(--accent-success-tint)" stroke="var(--accent-success)" strokeWidth="1.5" />
        <text x="556" y="378" textAnchor="middle" fontSize="11" fontWeight="700" fill="var(--accent-success)" fontFamily="var(--font-sans)">
          AFTER (SALT 0..3)
        </text>
        <text x="556" y="408" textAnchor="middle" fontSize="22" fontWeight="800" fill="var(--accent-success)" fontFamily="var(--font-mono)">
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
