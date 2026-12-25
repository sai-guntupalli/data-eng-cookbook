import { MotionExplainerPlayer, type MotionScene } from './MotionExplainerPlayer';
import { MOTION_COLORS } from './math';

const DURATION_SEC = 20;

const SCENES: MotionScene[] = [
  {
    id: 'catalog',
    label: 'Catalog Pointer',
    startSec: 0,
    endSec: 5,
    caption:
      'Instead of calling S3 ListObjectsV2 across thousands of folders, the engine reads ONE atomic catalog pointer to metadata.json → Snapshot S42.',
    codeSnippet: "SELECT * FROM orders WHERE dt = '2025-03-02' AND amt > 500",
  },
  {
    id: 'manifest-list',
    label: 'Manifest List',
    startSec: 5,
    endSec: 10,
    caption:
      'Layer 1 (Manifest List) checks partition bounds: M1 (03-01) and M3 (03-03) are pruned immediately without even opening them!',
    codeSnippet: 'snap-42.avro  ->  PRUNE M1 (03-01), PRUNE M3 (03-03), OPEN M2 (03-02)',
  },
  {
    id: 'manifest-file',
    label: 'Manifest File',
    startSec: 10,
    endSec: 15,
    caption:
      'Layer 2 (Manifest File) checks column-level min/max stats for amt > 500. Three Parquet files are skipped; only part-03.parquet matches.',
    codeSnippet: 'part-03.parquet: amt min=120, max=980  (OVERLAPS > 500 -> READ)',
  },
  {
    id: 'summary',
    label: 'I/O Saved',
    startSec: 15,
    endSec: 20,
    caption:
      'Iceberg opens 1 of 12 Parquet files (92% I/O skipped) with zero S3 directory listing calls — identical snapshot semantics across Spark, Trino, and Snowflake.',
    codeSnippet: 'Files scanned: 1 / 12   |   S3 ListObjectsV2 calls: 0',
  },
];

export function IcebergPruningMotion() {
  return (
    <MotionExplainerPlayer
      title="Apache Iceberg — Two-Level Metadata Pruning"
      subtitle="Follow a selective query from catalog pointer → Manifest List → Manifest File to see how 92% of Parquet files are skipped."
      durationSec={DURATION_SEC}
      posterTimeSec={12.0}
      scenes={SCENES}
      renderScene={(t) => {
        if (t < 5) {
          return (
            <g>
              <rect x="28" y="16" width="744" height="46" rx="10" fill="var(--bg-card)" stroke="var(--border-subtle)" />
              <text x="44" y="44" fontSize="13.5" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-sans)">
                Scene 1: Atomic Catalog Pointer (Zero S3 Listing)
              </text>
              <rect x="58" y="156" width="184" height="112" rx="12" fill="var(--accent-primary-tint)" stroke="var(--accent-primary)" strokeWidth="2" />
              <text x="150" y="204" textAnchor="middle" fontSize="13.5" fontWeight="700" fill="var(--accent-primary)" fontFamily="var(--font-mono)">
                REST Catalog
              </text>
              <text x="150" y="232" textAnchor="middle" fontSize="11.5" fill="var(--text-secondary)" fontFamily="var(--font-sans)">
                1 HTTP lookup
              </text>

              <line x1="242" y1="212" x2="306" y2="212" stroke={MOTION_COLORS[0]} strokeWidth="2.5" />

              <rect x="306" y="156" width="204" height="112" rx="12" fill="var(--bg-card)" stroke="var(--border-strong)" strokeWidth="1.8" />
              <text x="408" y="202" textAnchor="middle" fontSize="13" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-mono)">
                metadata.json
              </text>
              <text x="408" y="230" textAnchor="middle" fontSize="11.5" fill="var(--text-muted)" fontFamily="var(--font-mono)">
                current_snapshot = S42
              </text>

              <line x1="510" y1="212" x2="574" y2="212" stroke={MOTION_COLORS[1]} strokeWidth="2.5" />

              <rect x="574" y="156" width="168" height="112" rx="12" fill="var(--accent-success-tint)" stroke="var(--accent-success)" strokeWidth="2" />
              <text x="658" y="204" textAnchor="middle" fontSize="13.5" fontWeight="700" fill="var(--accent-success)" fontFamily="var(--font-mono)">
                Snapshot S42
              </text>
              <text x="658" y="232" textAnchor="middle" fontSize="11.5" fill="var(--text-primary)" fontFamily="var(--font-mono)">
                12 total files
              </text>
            </g>
          );
        }
        if (t < 10) {
          const manifests = [
            { id: 'M1', bounds: 'dt: 2025-03-01', keep: false },
            { id: 'M2', bounds: 'dt: 2025-03-02', keep: true },
            { id: 'M3', bounds: 'dt: 2025-03-03', keep: false },
          ];
          return (
            <g>
              <rect x="28" y="16" width="744" height="46" rx="10" fill="var(--bg-card)" stroke="var(--border-subtle)" />
              <text x="44" y="44" fontSize="13.5" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-sans)">
                Scene 2: Layer 1 — Manifest List Partition Pruning
              </text>
              {manifests.map((m, i) => {
                const y = 112 + i * 92;
                return (
                  <g key={m.id} opacity={m.keep ? 1 : 0.42}>
                    <rect
                      x="110"
                      y={y}
                      width="580"
                      height="68"
                      rx="12"
                      fill={m.keep ? 'var(--accent-success-tint)' : 'var(--accent-error-tint)'}
                      stroke={m.keep ? 'var(--accent-success)' : 'var(--accent-error)'}
                      strokeWidth="2"
                    />
                    <text x="142" y={y + 39} fontSize="14" fontWeight="800" fontFamily="var(--font-mono)" fill={m.keep ? 'var(--accent-success)' : 'var(--accent-error)'}>
                      {m.id} · {m.bounds}
                    </text>
                    <text x="662" y={y + 39} textAnchor="end" fontSize="12.5" fontWeight="700" fontFamily="var(--font-mono)" fill={m.keep ? 'var(--accent-success)' : 'var(--accent-error)'}>
                      {m.keep ? 'OPEN (4 files) ✓' : 'PRUNED ✕'}
                    </text>
                  </g>
                );
              })}
            </g>
          );
        }
        if (t < 15) {
          const files = [
            { name: 'part-01.parquet', range: 'amt: 10..240', keep: false },
            { name: 'part-02.parquet', range: 'amt: 40..490', keep: false },
            { name: 'part-03.parquet', range: 'amt: 120..980', keep: true },
            { name: 'part-04.parquet', range: 'amt: 15..310', keep: false },
          ];
          return (
            <g>
              <rect x="28" y="16" width="744" height="46" rx="10" fill="var(--bg-card)" stroke="var(--border-subtle)" />
              <text x="44" y="44" fontSize="13.5" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-sans)">
                Scene 3: Layer 2 — Column Min/Max Pruning (amt &gt; 500)
              </text>
              {files.map((f, i) => {
                const y = 96 + i * 74;
                return (
                  <g key={f.name} opacity={f.keep ? 1 : 0.42}>
                    <rect
                      x="96"
                      y={y}
                      width="608"
                      height="56"
                      rx="10"
                      fill={f.keep ? 'var(--accent-success-tint)' : 'var(--bg-card)'}
                      stroke={f.keep ? 'var(--accent-success)' : 'var(--border-subtle)'}
                      strokeWidth={f.keep ? 2 : 1.4}
                    />
                    <text x="122" y={y + 33} fontSize="13" fontWeight="700" fontFamily="var(--font-mono)" fill="var(--text-primary)">
                      {f.name}
                    </text>
                    <text x="348" y={y + 33} fontSize="12.5" fontFamily="var(--font-mono)" fill="var(--text-secondary)">
                      {f.range}
                    </text>
                    <text x="680" y={y + 33} textAnchor="end" fontSize="12" fontWeight="700" fontFamily="var(--font-mono)" fill={f.keep ? 'var(--accent-success)' : 'var(--accent-error)'}>
                      {f.keep ? 'READ ✓' : 'SKIPPED ✕'}
                    </text>
                  </g>
                );
              })}
            </g>
          );
        }
        return (
          <g>
            <rect x="28" y="16" width="744" height="46" rx="10" fill="var(--bg-card)" stroke="var(--accent-success)" strokeWidth="1.5" />
            <text x="44" y="44" fontSize="13.5" fontWeight="700" fill="var(--accent-success)" fontFamily="var(--font-sans)">
              Scene 4: Query Planning Complete — 92% I/O Skipped
            </text>
            <rect x="76" y="138" width="292" height="170" rx="14" fill="var(--accent-error-tint)" stroke="var(--accent-error)" strokeOpacity="0.6" />
            <text x="222" y="182" textAnchor="middle" fontSize="12" fontWeight="700" fill="var(--accent-error)" fontFamily="var(--font-sans)">
              RAW HIVE DIRECTORY
            </text>
            <text x="222" y="232" textAnchor="middle" fontSize="28" fontWeight="800" fill="var(--accent-error)" fontFamily="var(--font-mono)">
              12 / 12 files
            </text>
            <text x="222" y="268" textAnchor="middle" fontSize="12" fill="var(--accent-error)" fontFamily="var(--font-sans)">
              + S3 ListObjectsV2 stalls
            </text>

            <text x="400" y="230" textAnchor="middle" fontSize="26" fontWeight="800" fill="var(--text-primary)">
              →
            </text>

            <rect x="432" y="138" width="292" height="170" rx="14" fill="var(--accent-success-tint)" stroke="var(--accent-success)" strokeWidth="2" />
            <text x="578" y="182" textAnchor="middle" fontSize="12" fontWeight="700" fill="var(--accent-success)" fontFamily="var(--font-sans)">
              APACHE ICEBERG
            </text>
            <text x="578" y="232" textAnchor="middle" fontSize="28" fontWeight="800" fill="var(--accent-success)" fontFamily="var(--font-mono)">
              1 / 12 files
            </text>
            <text x="578" y="268" textAnchor="middle" fontSize="12" fill="var(--accent-success)" fontFamily="var(--font-sans)">
              0 directory listing calls ✓
            </text>
          </g>
        );
      }}
    />
  );
}
