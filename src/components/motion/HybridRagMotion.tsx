import { MotionExplainerPlayer, type MotionScene } from './MotionExplainerPlayer';
import { MOTION_COLORS } from './math';

const DURATION_SEC = 20;

const SCENES: MotionScene[] = [
  {
    id: 'dual',
    label: 'Dual Search',
    startSec: 0,
    endSec: 5,
    caption:
      'User asks "Spark ERR_4091 shuffle OOM". BM25 catches the exact error code ERR_4091 while dense vectors catch semantic shuffle-memory guides.',
    codeSnippet: 'bm25_top = search_bm25(q, k=20)   |   vec_top = search_vector(embed(q), k=20)',
  },
  {
    id: 'rrf',
    label: 'RRF Fusion',
    startSec: 5,
    endSec: 10,
    caption:
      'Reciprocal Rank Fusion (1 / (60 + rank)) merges both incompatible score scales cleanly — promoting chunks that rank strongly in BOTH engines.',
    codeSnippet: 'rrf_score(d) = 1 / (60 + rank_bm25) + 1 / (60 + rank_vec)',
  },
  {
    id: 'rerank',
    label: 'Reranker',
    startSec: 10,
    endSec: 15,
    caption:
      'A cross-encoder reranker scores the top fused candidates pairwise against the exact query and keeps only the 3 highest-precision chunks.',
    codeSnippet: 'top_3 = cross_encoder.rerank(query=q, docs=fused[:10])[:3]',
  },
  {
    id: 'prompt',
    label: 'Grounded LLM',
    startSec: 15,
    endSec: 20,
    caption:
      'Only the Top-3 verified chunks enter the LLM context window — boosting answer faithfulness while slashing token cost and latency.',
    codeSnippet: 'answer = llm.generate(system=RULES, context=top_3, query=q)',
  },
];

export function HybridRagMotion() {
  return (
    <MotionExplainerPlayer
      title="Hybrid RAG Retrieval — BM25 + Vectors + RRF + Rerank"
      subtitle="See how lexical search, semantic embeddings, Reciprocal Rank Fusion, and cross-encoder reranking combine into grounded context."
      durationSec={DURATION_SEC}
      posterTimeSec={7.5}
      scenes={SCENES}
      renderScene={(t) => {
        if (t < 5) {
          return (
            <g>
              <rect x="28" y="16" width="744" height="46" rx="10" fill="var(--bg-card)" stroke="var(--border-subtle)" />
              <text x="44" y="44" fontSize="13.5" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-sans)">
                Scene 1: Parallel Lexical (BM25) + Vector Search
              </text>
              <rect x="40" y="182" width="212" height="84" rx="12" fill="var(--accent-primary-tint)" stroke="var(--accent-primary)" strokeWidth="2" />
              <text x="146" y="218" textAnchor="middle" fontSize="12" fontWeight="800" fill="var(--accent-primary)" fontFamily="var(--font-sans)">
                USER QUERY
              </text>
              <text x="146" y="242" textAnchor="middle" fontSize="11" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-mono)">
                &quot;ERR_4091 shuffle OOM&quot;
              </text>

              <path d="M 252 212 C 310 212, 330 144, 390 144" fill="none" stroke={MOTION_COLORS[0]} strokeWidth="2.5" />
              <path d="M 252 236 C 310 236, 330 304, 390 304" fill="none" stroke={MOTION_COLORS[1]} strokeWidth="2.5" />

              <rect x="392" y="96" width="368" height="96" rx="12" fill="var(--bg-card)" stroke={MOTION_COLORS[0]} strokeWidth="2" />
              <text x="416" y="128" fontSize="13" fontWeight="700" fill={MOTION_COLORS[0]} fontFamily="var(--font-mono)">
                BM25 (Exact Keywords)
              </text>
              <text x="416" y="156" fontSize="11.5" fill="var(--text-primary)" fontFamily="var(--font-mono)">
                #1 doc_A (contains &quot;ERR_4091&quot;)
              </text>
              <text x="416" y="176" fontSize="11.5" fill="var(--text-secondary)" fontFamily="var(--font-mono)">
                #2 doc_C (mentions &quot;shuffle&quot;)
              </text>

              <rect x="392" y="256" width="368" height="96" rx="12" fill="var(--bg-card)" stroke={MOTION_COLORS[1]} strokeWidth="2" />
              <text x="416" y="288" fontSize="13" fontWeight="700" fill={MOTION_COLORS[1]} fontFamily="var(--font-mono)">
                Dense Vector (Semantics)
              </text>
              <text x="416" y="316" fontSize="11.5" fill="var(--text-primary)" fontFamily="var(--font-mono)">
                #1 doc_B (executor memory guide)
              </text>
              <text x="416" y="336" fontSize="11.5" fill="var(--text-secondary)" fontFamily="var(--font-mono)">
                #2 doc_A (Spark OOM runbook)
              </text>
            </g>
          );
        }
        if (t < 10) {
          const rows = [
            { doc: 'doc_A', calc: '1/61 + 1/62 = 0.0325', rank: '#1 (both lists!)', win: true },
            { doc: 'doc_B', calc: '0 + 1/61 = 0.0164', rank: '#2 (vector #1)', win: false },
            { doc: 'doc_C', calc: '1/62 + 0 = 0.0161', rank: '#3 (BM25 #2)', win: false },
          ];
          return (
            <g>
              <rect x="28" y="16" width="744" height="46" rx="10" fill="var(--bg-card)" stroke="var(--border-subtle)" />
              <text x="44" y="44" fontSize="13.5" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-sans)">
                Scene 2: Reciprocal Rank Fusion (RRF, k = 60)
              </text>
              {rows.map((r, i) => {
                const y = 112 + i * 86;
                return (
                  <g key={r.doc}>
                    <rect x="82" y={y} width="636" height="66" rx="12" fill={r.win ? 'var(--accent-success-tint)' : 'var(--bg-card)'} stroke={r.win ? 'var(--accent-success)' : 'var(--border-subtle)'} strokeWidth={r.win ? 2 : 1.5} />
                    <text x="112" y={y + 39} fontSize="14" fontWeight="800" fontFamily="var(--font-mono)" fill={r.win ? 'var(--accent-success)' : 'var(--text-primary)'}>
                      {r.doc}
                    </text>
                    <text x="236" y={y + 39} fontSize="12.5" fontFamily="var(--font-mono)" fill="var(--text-secondary)">
                      {r.calc}
                    </text>
                    <text x="692" y={y + 39} textAnchor="end" fontSize="12" fontWeight="700" fontFamily="var(--font-mono)" fill={r.win ? 'var(--accent-success)' : 'var(--text-muted)'}>
                      {r.rank}
                    </text>
                  </g>
                );
              })}
            </g>
          );
        }
        if (t < 15) {
          const items = [
            { name: 'doc_A · ERR_4091 runbook', score: '0.96', keep: true },
            { name: 'doc_B · Shuffle memory tuning', score: '0.91', keep: true },
            { name: 'doc_D · AQE spill config', score: '0.84', keep: true },
            { name: 'doc_C · General Spark overview', score: '0.28', keep: false },
          ];
          return (
            <g>
              <rect x="28" y="16" width="744" height="46" rx="10" fill="var(--bg-card)" stroke="var(--border-subtle)" />
              <text x="44" y="44" fontSize="13.5" fontWeight="700" fill="var(--text-primary)" fontFamily="var(--font-sans)">
                Scene 3: Cross-Encoder Reranking (Keep Top-3)
              </text>
              {items.map((it, i) => {
                const y = 96 + i * 74;
                return (
                  <g key={it.name} opacity={it.keep ? 1 : 0.42}>
                    <rect x="92" y={y} width="616" height="56" rx="10" fill={it.keep ? 'var(--accent-success-tint)' : 'var(--bg-card)'} stroke={it.keep ? 'var(--accent-success)' : 'var(--border-subtle)'} strokeWidth={it.keep ? 2 : 1.4} />
                    <text x="120" y={y + 33} fontSize="13" fontWeight="700" fontFamily="var(--font-mono)" fill="var(--text-primary)">
                      {it.name}
                    </text>
                    <text x="680" y={y + 33} textAnchor="end" fontSize="12.5" fontWeight="700" fontFamily="var(--font-mono)" fill={it.keep ? 'var(--accent-success)' : 'var(--accent-error)'}>
                      score {it.score} {it.keep ? '✓' : '✕'}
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
              Scene 4: Grounded Prompt Context → Cited Answer
            </text>
            <rect x="92" y="114" width="616" height="232" rx="14" fill="var(--accent-success-tint)" stroke="var(--accent-success)" strokeWidth="2" />
            <text x="400" y="168" textAnchor="middle" fontSize="18" fontWeight="800" fill="var(--accent-success)" fontFamily="var(--font-sans)">
              Top-3 Chunks Only (Low Noise, High Recall)
            </text>
            <text x="400" y="218" textAnchor="middle" fontSize="13" fill="var(--text-primary)" fontFamily="var(--font-mono)">
              doc_A + doc_B + doc_D  →  LLM Generator
            </text>
            <text x="400" y="264" textAnchor="middle" fontSize="12.5" fill="var(--text-secondary)" fontFamily="var(--font-sans)">
              Exact error codes caught by BM25 · Meaning caught by Vectors · Ranked by Cross-Encoder
            </text>
            <text x="400" y="308" textAnchor="middle" fontSize="12" fontWeight="700" fill="var(--accent-success)" fontFamily="var(--font-mono)">
              ✓ Fewer hallucinations · Lower token cost
            </text>
          </g>
        );
      }}
    />
  );
}
