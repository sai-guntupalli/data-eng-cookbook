import { useMemo, useState } from 'react';
import { marked } from 'marked';
import { BookOpen, Check, Clock, Search } from 'lucide-react';
import type { Drill } from '../../content/schemas';
import { useAppContext } from '../../context/AppContext';
import { makeReviewKey } from '../../storage/localStorageStore';
import type { ReviewRating } from '../../storage/types';

const DIFFICULTIES = ['All', 'Foundations', 'Intermediate', 'Deep Dive'] as const;

interface DrillsTabProps {
  courseSlug: string;
  drills: Drill[];
  onJumpToLesson?: (lessonId: string) => void;
}

function renderInline(text: string): string {
  return marked.parseInline(text) as string;
}

function formatDueLabel(dueAt: string): string {
  const diffMs = new Date(dueAt).getTime() - Date.now();
  const days = Math.ceil(diffMs / 86_400_000);
  if (days <= 0) return 'Due today';
  if (days === 1) return 'Due in 1d';
  return `Due in ${days}d`;
}

export function DrillsTab({ courseSlug, drills, onJumpToLesson }: DrillsTabProps) {
  const { progress, setDrillMastered, scheduleReview } = useAppContext();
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
            <h2
              className="text-lg font-bold tracking-tight"
              style={{ color: 'var(--text-primary)' }}
            >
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
            className="wb-search-field h-8 flex items-center gap-2 px-3 rounded-md border text-xs w-full sm:w-64"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-strong)',
            }}
          >
            <Search size={13} style={{ color: 'var(--text-muted)' }} className="shrink-0" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter questions or topics..."
              aria-label="Filter interview questions"
              className="wb-bare-input w-full bg-transparent text-xs"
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
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                <div className="space-y-2 flex-1 min-w-0">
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
                    className="prose-inline text-sm sm:text-base font-semibold leading-snug"
                    style={{ color: 'var(--text-primary)' }}
                    dangerouslySetInnerHTML={{
                      __html: `${idx + 1}. ${renderInline(d.question)}`,
                    }}
                  />
                  {d.interviewerLooksFor && (
                    <div
                      className="prose-inline text-xs px-3 py-2 rounded-md border"
                      style={{
                        backgroundColor: 'var(--bg-canvas)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-secondary)',
                      }}
                    >
                      <strong style={{ color: 'var(--text-primary)' }}>
                        What interviewers look for:{' '}
                      </strong>
                      <span
                        dangerouslySetInnerHTML={{
                          __html: renderInline(d.interviewerLooksFor),
                        }}
                      />
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => void setDrillMastered(courseSlug, d.id, !mastered)}
                  className="h-8 px-3 rounded-md inline-flex items-center justify-center gap-1.5 text-xs font-medium cursor-pointer border transition-colors self-start shrink-0 whitespace-nowrap"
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

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <details className="text-sm flex-1 min-w-[200px]">
                  <summary
                    className="cursor-pointer text-xs font-medium select-none inline-flex items-center gap-1"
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
                    <ul className="space-y-1.5 list-disc pl-5 m-0 text-xs sm:text-sm prose-inline">
                      {d.rubric.map((point, pIdx) => (
                        <li
                          key={pIdx}
                          className="leading-relaxed"
                          dangerouslySetInnerHTML={{ __html: renderInline(point) }}
                        />
                      ))}
                    </ul>
                    {d.relatedLesson && onJumpToLesson && (
                      <div
                        className="pt-2 border-t"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      >
                        <button
                          type="button"
                          onClick={() => onJumpToLesson(d.relatedLesson!)}
                          className="wb-btn-secondary h-7 px-2.5 inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer"
                          style={{ color: 'var(--accent-primary)' }}
                        >
                          <BookOpen size={12} />
                          <span>Review related lesson</span>
                        </button>
                      </div>
                    )}
                  </div>
                </details>

                <div className="flex flex-wrap items-center gap-1.5 text-[11px] shrink-0">
                  {(() => {
                    const entry = progress.reviewQueue[makeReviewKey('drill', courseSlug, d.id)];
                    const ratings: { rating: ReviewRating; label: string }[] = [
                      { rating: 'hard', label: 'Hard 1d' },
                      { rating: 'good', label: 'Good 3d' },
                      { rating: 'easy', label: 'Easy 7d' },
                    ];
                    return (
                      <>
                        {entry && (
                          <span
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-mono"
                            style={{
                              backgroundColor: 'var(--bg-subtle)',
                              color: 'var(--text-secondary)',
                            }}
                          >
                            <Clock size={11} />
                            <span>{formatDueLabel(entry.dueAt)}</span>
                          </span>
                        )}
                        {ratings.map(({ rating, label }) => {
                          const selected = entry?.rating === rating;
                          return (
                            <button
                              key={rating}
                              type="button"
                              onClick={() =>
                                void scheduleReview({
                                  kind: 'drill',
                                  courseSlug,
                                  itemId: d.id,
                                  title: d.topic,
                                  rating,
                                })
                              }
                              className="h-6 px-2 rounded-md border font-medium cursor-pointer transition-colors whitespace-nowrap shrink-0"
                              style={{
                                backgroundColor: selected
                                  ? 'var(--accent-primary-tint)'
                                  : 'var(--bg-card)',
                                borderColor: selected
                                  ? 'var(--accent-primary)'
                                  : 'var(--border-subtle)',
                                color: selected ? 'var(--accent-primary)' : 'var(--text-secondary)',
                              }}
                            >
                              {label}
                            </button>
                          );
                        })}
                      </>
                    );
                  })()}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
