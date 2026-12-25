import { MotionExplainerPlayer, type MotionScene } from './MotionExplainerPlayer';
import { easeInOut, lerp, MOTION_COLORS } from './math';

const DURATION_SEC = 20;

const SCENES: MotionScene[] = [
  {
    id: 'initial',
    label: 'Active Row',
    startSec: 0,
    endSec: 5,
    caption:
      'cust_42 starts on the Basic plan with a half-open validity interval [2025-01-01, 9999-12-31) and is_current = true.',
    codeSnippet: "('cust_42', 'Basic', '2025-01-01', '9999-12-31', True)",
  },
  {
    id: 'cdc',
    label: 'CDC Change',
    startSec: 5,
    endSec: 10,
    caption:
      'On 2025-03-15, cust_42 upgrades from Basic to Pro. Overwriting in place (SCD Type 1) would permanently erase the Basic history.',
    codeSnippet: "event = {'cust_id': 'cust_42', 'plan': 'Pro', 'event_dt': '2025-03-15'}",
  },
  {
    id: 'expire-insert',
    label: 'Expire & Insert',
    startSec: 10,
    endSec: 15,
    caption:
      'Atomically close the old row at valid_to = 2025-03-15 (is_current = false) and insert the new row starting at [2025-03-15, 9999-12-31). Zero gap, zero overlap!',
    codeSnippet: 'WHEN MATCHED THEN UPDATE SET valid_to = src.dt, is_current = false',
  },
  {
    id: 'pit-join',
    label: 'Point-in-Time Join',
    startSec: 15,
    endSec: 20,
    caption:
      'An order placed on 2025-02-10 joins strictly to Basic using order_dt >= valid_from AND order_dt < valid_to (half-open boundary prevents double counting).',
    codeSnippet: 'ON f.cust_id = d.cust_id AND f.order_dt >= d.valid_from AND f.order_dt < d.valid_to',
  },
];

export function ScdType2Motion() {
  return (
    <MotionExplainerPlayer
      title="SCD Type 2 — Half-Open Validity Windows"
      subtitle="See how atomic expire-and-insert preserves exact history with zero gaps, zero overlaps, and deterministic point-in-time joins."
      durationSec={DURATION_SEC}
      posterTimeSec={12.4}
      scenes={SCENES}
      renderScene={(t) => {
        if (t < 5) {
          return (
            <g>
              <rect x="28" y="16" width="744" height="46" rx="10" fill="var(--bg-card)" stroke="var(--border-subtle)" />
              <text x="44" y="44" fontSize="13.5" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-sans)">
                Scene 1: Initial Active Dimension Record
              </text>
              <rect x="52" y="150" width="696" height="90" rx="12" fill="var(--accent-primary-tint)" stroke="var(--accent-primary)" strokeWidth="2" />
              <text x="78" y="188" fontSize="14" fontWeight="700" fill="var(--accent-primary)" fontFamily="var(--font-mono)">
                v1 · cust_42 | Basic | is_current = true
              </text>
              <text x="78" y="216" fontSize="13" fill="var(--text-primary)" fontFamily="var(--font-mono)">
                valid_from = 2025-01-01   →   valid_to = 9999-12-31 (open)
              </text>
            </g>
          );
        }
        if (t < 10) {
          const drop = easeInOut((t - 5.2) / 1.4);
          return (
            <g>
              <rect x="28" y="16" width="744" height="46" rx="10" fill="var(--bg-card)" stroke="var(--accent-warning)" strokeWidth="1.5" />
              <text x="44" y="44" fontSize="13.5" fontWeight="700" fill="var(--accent-warning)" fontFamily="var(--font-sans)">
                Scene 2: CDC Upgrade Event Arrives (2025-03-15)
              </text>
              <g transform={`translate(0, ${lerp(-24, 0, drop)})`}>
                <rect x="150" y="102" width="500" height="70" rx="12" fill="var(--accent-warning-tint)" stroke="var(--accent-warning)" strokeWidth="2" />
                <text x="400" y="132" textAnchor="middle" fontSize="13" fontWeight="800" fill="var(--accent-warning)" fontFamily="var(--font-mono)">
                  NEW CDC EVENT: cust_42 → plan = &apos;Pro&apos;
                </text>
                <text x="400" y="156" textAnchor="middle" fontSize="12" fill="var(--text-primary)" fontFamily="var(--font-mono)">
                  effective_date = 2025-03-15
                </text>
              </g>
              <rect x="52" y="232" width="696" height="84" rx="12" fill="var(--bg-card)" stroke="var(--border-strong)" strokeWidth="1.5" />
              <text x="78" y="268" fontSize="13.5" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-mono)">
                v1 · cust_42 | Basic | [2025-01-01, 9999-12-31)
              </text>
              <text x="78" y="294" fontSize="12" fill="var(--text-secondary)" fontFamily="var(--font-sans)">
                Must preserve v1 so past revenue reports stay accurate
              </text>
            </g>
          );
        }
        const splitU = easeInOut((t - 10.4) / 1.4);
        const showPit = t >= 15;
        return (
          <g>
            <rect x="28" y="16" width="744" height="46" rx="10" fill="var(--bg-card)" stroke="var(--accent-success)" strokeWidth="1.5" />
            <text x="44" y="44" fontSize="13.5" fontWeight="700" fill="var(--accent-success)" fontFamily="var(--font-sans)">
              {showPit ? 'Scene 4: Point-in-Time Historical Lookup' : 'Scene 3: Atomic Expire Old Row + Insert New Row'}
            </text>

            {/* Timeline Bar */}
            <rect x="60" y="128" width="320" height="58" rx="10" fill="var(--bg-subtle)" stroke={showPit ? 'var(--accent-primary)' : 'var(--border-strong)'} strokeWidth={showPit ? 2.5 : 1.5} />
            <text x="220" y="153" textAnchor="middle" fontSize="13" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-mono)">
              v1: Basic (closed)
            </text>
            <text x="220" y="173" textAnchor="middle" fontSize="11.5" fill="var(--text-secondary)" fontFamily="var(--font-mono)">
              [2025-01-01, 2025-03-15)
            </text>

            <rect x="380" y="128" width="360" height="58" rx="10" fill="var(--accent-success-tint)" stroke="var(--accent-success)" strokeWidth="2" opacity={showPit ? 1 : 0.25 + 0.75 * splitU} />
            <text x="560" y="153" textAnchor="middle" fontSize="13" fontWeight="700" fill="var(--accent-success)" fontFamily="var(--font-mono)">
              v2: Pro (is_current = true)
            </text>
            <text x="560" y="173" textAnchor="middle" fontSize="11.5" fill="var(--text-primary)" fontFamily="var(--font-mono)">
              [2025-03-15, 9999-12-31)
            </text>

            {/* Seam Marker */}
            <line x1="380" y1="108" x2="380" y2="206" stroke={MOTION_COLORS[2]} strokeWidth="2.5" strokeDasharray="5 4" />
            <text x="380" y="102" textAnchor="middle" fontSize="11" fontWeight="700" fill={MOTION_COLORS[2]} fontFamily="var(--font-mono)">
              2025-03-15 (exclusive end / inclusive start)
            </text>

            {showPit && (
              <g>
                <rect x="108" y="232" width="584" height="122" rx="12" fill="var(--accent-primary-tint)" stroke="var(--accent-primary)" strokeWidth="2" />
                <text x="400" y="268" textAnchor="middle" fontSize="13.5" fontWeight="800" fill="var(--accent-primary)" fontFamily="var(--font-mono)">
                  order_dt = 2025-02-10
                </text>
                <text x="400" y="298" textAnchor="middle" fontSize="12.5" fill="var(--text-primary)" fontFamily="var(--font-mono)">
                  2025-01-01 &lt;= 2025-02-10 &lt; 2025-03-15  →  Matches v1 (Basic) ✓
                </text>
                <text x="400" y="328" textAnchor="middle" fontSize="11.5" fill="var(--text-secondary)" fontFamily="var(--font-sans)">
                  Half-open [from, to) guarantees exactly ONE matching version on boundary days!
                </text>
              </g>
            )}
          </g>
        );
      }}
    />
  );
}
