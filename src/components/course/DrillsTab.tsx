import { useMemo, useState } from 'react';
import { marked } from 'marked';
import { Check, Search } from 'lucide-react';
import type { Drill } from '../../content/schemas';
import { useAppContext } from '../../context/AppContext';

const DIFFICULTIES = ['All', 'Foundations', 'Intermediate', 'Deep Dive'] as const;

interface DrillsTabProps {
  courseSlug: string;
  drills: Drill[];
}

export function DrillsTab({ courseSlug, drills }: DrillsTabProps) {
  const { progress, setDrillMastered } = useAppContext();
  const [difficulty, setDifficulty] = useState<(typeof DIFFICULTIES)[number]>('All');
  const [query, setQuery] = useState('');

  const masteredSet = new Set(progress.masteredDrills[courseSlug] ?? []);
  const pct = drills.length > 0 ? Math.round((masteredSet.size / drills.length) * 100) : 0;

  const filteredDrills = useMemo(() => {
    const q = query.trim().toLowerCase();
    return drills.filter((d) => {
      if (difficulty !== 'All' && d.difficulty !== difficulty) return false;
      if (!q) return true;
      return (
        d.question.toLowerCase().includes(q) ||
        d.topic.toLowerCase().includes(q) ||
        (d.interviewerLooksFor ?? '').toLowerCase().includes(q)
      );
    });
  }, [drills, difficulty, query]);

  return (
    <div className="max-w-4xl mx-auto space-y-5">
      <div className="wb-panel p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold tracking-tight" style={{ color: 'var(--text-primary)' }}>
              Interview Q&amp;A
            </h2>
            <p className="text-sm mt-0.5" style={{ color: 'var(--text-secondary)' }}>
              Practice explaining core concepts, tradeoffs, and failure modes before revealing the
              answer.
            </p>
          </div>

          <div className="flex items-center gap-3 min-w-[200px]">
            <div
              className="flex-1 h-2 rounded-full overflow-hidden"
              style={{ backgroundColor: 'var(--bg-subtle)' }}
            >
              <div
                className="h-full rounded-full transition-[width]"
                style={{ width: `${pct}%`, backgroundColor: 'var(--accent-success)' }}
              />
            </div>
            <span
              className="text-xs font-mono font-semibold tabular-nums"
              style={{ color: 'var(--text-primary)' }}
            >
              {masteredSet.size} / {drills.length}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {DIFFICULTIES.map((level) => {
              const active = difficulty === level;
              return (
                <button
                  key={level}
                  type="button"
                  onClick={() => setDifficulty(level)}
                  className={`h-8 px-3 rounded-md text-xs font-medium cursor-pointer transition-colors border ${
                    active ? 'wb-btn-primary' : 'wb-btn-secondary'
                  }`}
                >
                  {level}
                </button>
              );
            })}
          </div>

          <div
            className="h-8 flex items-center gap-2 px-3 rounded-md border text-xs w-full sm:w-64"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <Search size={13} style={{ color: 'var(--text-muted)' }} />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter questions or topics..."
              aria-label="Filter interview questions"
              className="w-full bg-transparent text-xs focus:outline-none"
              style={{ color: 'var(--text-primary)' }}
            />
          </div>
        </div>
      </div>

      <div className="space-y-3">
        {filteredDrills.map((d, idx) => {
          const mastered = masteredSet.has(d.id);
          const modelAnswerHtml = d.modelAnswer
            ? (marked.parse(d.modelAnswer, { async: false, gfm: true }) as string)
            : null;
          return (
            <div key={d.id} className="wb-panel p-5 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-2 flex-1 min-w-[220px]">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span
                      className="px-2 py-0.5 rounded-md font-medium"
                      style={{
                        backgroundColor: 'var(--accent-primary-tint)',
                        color: 'var(--accent-primary)',
                      }}
                    >
                      {d.topic}
                    </span>
                    <span
                      className="px-2 py-0.5 rounded-md"
                      style={{
                        backgroundColor: 'var(--bg-subtle)',
                        color: 'var(--text-secondary)',
                      }}
                    >
                      {d.difficulty}
                    </span>
                  </div>
                  <div
                    className="text-sm sm:text-base font-semibold leading-snug"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    {idx + 1}. {d.question}
                  </div>
                  {d.interviewerLooksFor && (
                    <div
                      className="text-xs px-3 py-2 rounded-md border"
                      style={{
                        backgroundColor: 'var(--bg-canvas)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-secondary)',
                      }}
                    >
                      <strong style={{ color: 'var(--text-primary)' }}>
                        What interviewers look for:{' '}
                      </strong>
                      {d.interviewerLooksFor}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => void setDrillMastered(courseSlug, d.id, !mastered)}
                  className="h-8 px-3 rounded-md inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer border transition-colors"
                  style={{
                    backgroundColor: mastered ? 'var(--accent-success-tint)' : 'var(--bg-card)',
                    borderColor: mastered ? 'var(--accent-success)' : 'var(--border-strong)',
                    color: mastered ? 'var(--accent-success)' : 'var(--text-secondary)',
                  }}
                >
                  {mastered && <Check size={13} />}
                  <span>{mastered ? 'Confident' : 'Needs review'}</span>
                </button>
              </div>

              <details className="text-sm">
                <summary
                  className="cursor-pointer text-xs font-medium select-none"
                  style={{ color: 'var(--accent-primary)' }}
                >
                  Reveal model answer and key points
                </summary>
                <div
                  className="mt-3 p-4 rounded-lg border space-y-3"
                  style={{
                    backgroundColor: 'var(--bg-code)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  {modelAnswerHtml && (
                    <div
                      className="prose-lesson text-sm"
                      dangerouslySetInnerHTML={{ __html: modelAnswerHtml }}
                    />
                  )}
                  <ul className="space-y-1.5 list-disc pl-5 m-0 text-xs sm:text-sm">
                    {d.rubric.map((point, pIdx) => (
                      <li key={pIdx} className="leading-relaxed">
                        {point}
                      </li>
                    ))}
                  </ul>
                </div>
              </details>
            </div>
          );
        })}
      </div>
    </div>
  );
}
