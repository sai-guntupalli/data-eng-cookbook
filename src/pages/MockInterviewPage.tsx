import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  Code2,
  Flag,
  HelpCircle,
  Play,
  RotateCcw,
  Timer,
  Trophy,
  XCircle,
} from 'lucide-react';
import { loadCourseBundle } from '../content/loader';
import { TableDataSchema, type Challenge, type Drill } from '../content/schemas';
import { useAppContext } from '../context/AppContext';
import { getExecutionAdapter } from '../engines/factory';
import { gradeScalarOutput, gradeTableOutput, type GradeDiff } from '../engines/grader';
import { isSqlRuntime } from '../engines/types';
import { CodeEditor } from '../components/CodeEditor';
import { TestDiffView } from '../components/course/TestDiffView';

interface MockPreset {
  id: string;
  title: string;
  durationMin: number;
  description: string;
  codingSpec: { slug: string; difficulty?: 'Easy' | 'Medium' | 'Hard'; count: number }[];
  drillSlugs: string[];
}

const MOCK_PRESETS: MockPreset[] = [
  {
    id: 'senior-de-45',
    title: 'Senior DE Round',
    durationMin: 45,
    description:
      '1 SQL + 1 PySpark + 1 Python medium coding problem plus 2 core architecture & Spark Q&As.',
    codingSpec: [
      { slug: 'sql', difficulty: 'Medium', count: 1 },
      { slug: 'pyspark', difficulty: 'Medium', count: 1 },
      { slug: 'python', difficulty: 'Medium', count: 1 },
    ],
    drillSlugs: ['pyspark', 'system-design'],
  },
  {
    id: 'staff-de-60',
    title: 'Staff DE Round',
    durationMin: 60,
    description:
      '1 SQL + 1 PySpark + 1 Python hard coding problem plus 3 deep-dive Q&As across Iceberg, Kafka & System Design.',
    codingSpec: [
      { slug: 'sql', difficulty: 'Hard', count: 1 },
      { slug: 'pyspark', difficulty: 'Hard', count: 1 },
      { slug: 'python', difficulty: 'Hard', count: 1 },
    ],
    drillSlugs: ['apache-iceberg', 'kafka', 'system-design'],
  },
  {
    id: 'sql-pyspark-30',
    title: 'SQL & PySpark Rapid',
    durationMin: 30,
    description: '2 SQL + 2 PySpark coding challenges back-to-back to sharpen execution speed.',
    codingSpec: [
      { slug: 'sql', count: 2 },
      { slug: 'pyspark', count: 2 },
    ],
    drillSlugs: [],
  },
];

type MockItem =
  | {
      kind: 'coding';
      id: string;
      courseSlug: string;
      challenge: Challenge;
      code: string;
      passed: boolean;
      attempted: boolean;
      lastError?: string;
      lastDiff?: GradeDiff;
      lastDurationMs?: number;
    }
  | {
      kind: 'drill';
      id: string;
      courseSlug: string;
      drill: Drill;
      answer: string;
      selfPassed: boolean | null;
    };

function pickItems<T>(list: T[], count: number): T[] {
  const pool = list.slice();
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = pool[i]!;
    pool[i] = pool[j]!;
    pool[j] = tmp;
  }
  return pool.slice(0, count);
}

function formatTimer(totalSec: number): string {
  const clamped = Math.max(0, totalSec);
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function MockInterviewPage() {
  const { theme, progress, recordMockSession } = useAppContext();
  const [preferUnsolved, setPreferUnsolved] = useState(true);
  const [phase, setPhase] = useState<'setup' | 'loading' | 'active' | 'summary'>('setup');
  const [activePreset, setActivePreset] = useState<MockPreset | null>(null);
  const [items, setItems] = useState<MockItem[]>([]);
  const [activeIdx, setActiveIdx] = useState(0);
  const [remainingSec, setRemainingSec] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [runningCode, setRunningCode] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    if (phase !== 'active') return;
    const id = window.setInterval(() => {
      setElapsedSec((e) => e + 1);
      setRemainingSec((r) => {
        if (r <= 1) {
          window.clearInterval(id);
          return 0;
        }
        return r - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [phase]);

  const startPreset = async (preset: MockPreset) => {
    setLoadError(null);
    setActivePreset(preset);
    setPhase('loading');
    try {
      const slugs = Array.from(
        new Set([...preset.codingSpec.map((s) => s.slug), ...preset.drillSlugs]),
      );
      const bundles = new Map<string, Awaited<ReturnType<typeof loadCourseBundle>>>();
      await Promise.all(
        slugs.map(async (slug) => {
          bundles.set(slug, await loadCourseBundle(slug));
        }),
      );

      const selected: MockItem[] = [];
      for (const spec of preset.codingSpec) {
        const bundle = bundles.get(spec.slug);
        if (!bundle) continue;
        const solvedSet = new Set(progress.solvedChallenges[spec.slug] ?? []);
        let candidates = spec.difficulty
          ? bundle.challenges.filter((c) => c.difficulty === spec.difficulty)
          : bundle.challenges;
        if (candidates.length < spec.count) {
          candidates = bundle.challenges;
        }
        if (preferUnsolved) {
          const unsolved = candidates.filter((c) => !solvedSet.has(c.id));
          if (unsolved.length >= spec.count) {
            candidates = unsolved;
          }
        }
        for (const ch of pickItems(candidates, spec.count)) {
          selected.push({
            kind: 'coding',
            id: `${spec.slug}:${ch.id}`,
            courseSlug: spec.slug,
            challenge: ch,
            code: ch.starterCode,
            passed: false,
            attempted: false,
          });
        }
      }

      for (const slug of preset.drillSlugs) {
        const bundle = bundles.get(slug);
        if (!bundle || bundle.drills.length === 0) continue;
        const [drill] = pickItems(bundle.drills, 1);
        if (drill) {
          selected.push({
            kind: 'drill',
            id: `${slug}:${drill.id}`,
            courseSlug: slug,
            drill,
            answer: '',
            selfPassed: null,
          });
        }
      }

      setItems(selected);
      setActiveIdx(0);
      setRemainingSec(preset.durationMin * 60);
      setElapsedSec(0);
      setPhase('active');
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to start mock session');
      setPhase('setup');
    }
  };

  const activeItem = items[activeIdx];

  const handleCheckCoding = async (idx: number) => {
    const item = items[idx];
    if (!item || item.kind !== 'coding') return;
    setRunningCode(true);
    try {
      const adapter = getExecutionAdapter();
      const ch = item.challenge;
      let allPassed = ch.tests.length > 0;
      let firstError: string | undefined;
      let firstDiff: GradeDiff | undefined;
      let lastMs = 0;

      for (const test of ch.tests) {
        const res = isSqlRuntime(ch.runtime)
          ? await adapter.runSQL({
              dialect: ch.runtime === 'snowflake' ? 'snowflake' : 'duckdb',
              setupSql: test.setupSql ?? ch.setupSql,
              userSql: item.code,
            })
          : await adapter.runPython({
              runtime: ch.runtime === 'pyspark' ? 'pyspark' : 'python',
              packages: ch.packages,
              setupCode: test.setupPython ?? ch.setupPython,
              userCode: item.code,
              entryFn: ch.entryFn,
              argsJson: test.argsJson,
            });
        lastMs = res.durationMs;

        if (!res.ok) {
          allPassed = false;
          if (!firstError) firstError = res.error ?? 'Execution failed';
          break;
        }

        const expectedTable = TableDataSchema.safeParse(test.expected);
        const grade =
          expectedTable.success && res.table
            ? gradeTableOutput(res.table, expectedTable.data, ch.comparison)
            : gradeScalarOutput(res.table ?? res.value, test.expected, ch.comparison.floatTolerance);

        if (!grade.passed) {
          allPassed = false;
          if (!firstError) {
            firstError = `${test.name}: ${grade.message}`;
            firstDiff = grade.diff;
          }
        }
      }

      setItems((prev) =>
        prev.map((it, i) =>
          i === idx && it.kind === 'coding'
            ? {
                ...it,
                attempted: true,
                passed: allPassed,
                lastError: firstError,
                lastDiff: firstDiff,
                lastDurationMs: lastMs,
              }
            : it,
        ),
      );
    } finally {
      setRunningCode(false);
    }
  };

  const handleFinishSession = async () => {
    const passedCount = items.filter((it) =>
      it.kind === 'coding' ? it.passed : it.selfPassed === true,
    ).length;
    const weakSet = new Set<string>();
    for (const it of items) {
      if (it.kind === 'coding' && !it.passed) {
        weakSet.add(it.challenge.pattern);
      } else if (it.kind === 'drill' && it.selfPassed !== true) {
        weakSet.add(it.drill.topic);
      }
    }
    if (activePreset) {
      await recordMockSession({
        presetName: activePreset.title,
        durationSec: elapsedSec,
        totalQuestions: items.length,
        passedQuestions: passedCount,
        weakPatterns: Array.from(weakSet).slice(0, 5),
      });
    }
    setPhase('summary');
  };

  const summaryStats = useMemo(() => {
    const passed = items.filter((it) =>
      it.kind === 'coding' ? it.passed : it.selfPassed === true,
    ).length;
    const weak = new Set<string>();
    for (const it of items) {
      if (it.kind === 'coding' && !it.passed) weak.add(it.challenge.pattern);
      if (it.kind === 'drill' && it.selfPassed !== true) weak.add(it.drill.topic);
    }
    return { passed, total: items.length, weak: Array.from(weak) };
  }, [items]);

  if (phase === 'loading') {
    return (
      <main className="flex-1 max-w-4xl w-full mx-auto px-4 sm:px-6 py-12">
        <div className="wb-panel p-8 text-center space-y-2 animate-pulse">
          <div className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
            Preparing your mock interview round...
          </div>
          <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
            Selecting coding problems and architecture prompts.
          </p>
        </div>
      </main>
    );
  }

  if (phase === 'active' && activeItem && activePreset) {
    const isLowTime = remainingSec < 300;
    return (
      <main className="flex-1 max-w-[1440px] w-full min-w-0 mx-auto px-4 sm:px-6 py-5 space-y-4">
        {/* Sticky Control Bar */}
        <div
          data-testid="mock-timer-bar"
          className="wb-panel p-3.5 flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              {activePreset.title}
            </span>
            <span
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md font-mono text-xs font-semibold tabular-nums"
              style={{
                backgroundColor: isLowTime ? 'var(--accent-error-tint)' : 'var(--accent-primary-tint)',
                color: isLowTime ? 'var(--accent-error)' : 'var(--accent-primary)',
              }}
            >
              <Timer size={13} />
              <span>{formatTimer(remainingSec)}</span>
            </span>
            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
              Hints &amp; solutions hidden
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {items.map((it, idx) => {
              const active = idx === activeIdx;
              const isPassed = it.kind === 'coding' ? it.passed : it.selfPassed === true;
              return (
                <button
                  key={it.id}
                  type="button"
                  onClick={() => setActiveIdx(idx)}
                  className={`h-8 px-2.5 rounded-md border text-xs font-mono font-semibold cursor-pointer inline-flex items-center gap-1 ${
                    active ? 'wb-btn-primary' : 'wb-btn-secondary'
                  }`}
                >
                  <span>Q{idx + 1}</span>
                  {isPassed && <CheckCircle2 size={12} />}
                </button>
              );
            })}

            <button
              type="button"
              onClick={() => void handleFinishSession()}
              className="h-8 px-3 rounded-md border text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              style={{
                backgroundColor: 'var(--accent-success-tint)',
                borderColor: 'var(--accent-success)',
                color: 'var(--accent-success)',
              }}
            >
              <Flag size={13} />
              <span>Finish &amp; Score</span>
            </button>
          </div>
        </div>

        {/* Active Prompt & Workspace */}
        {activeItem.kind === 'coding' ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            <div className="lg:col-span-5 wb-panel p-5 space-y-3 min-w-0">
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span
                  className="px-2 py-0.5 rounded-md font-medium"
                  style={{
                    backgroundColor: 'var(--accent-primary-tint)',
                    color: 'var(--accent-primary)',
                  }}
                >
                  {activeItem.courseSlug.toUpperCase()}
                </span>
                <span
                  className="px-2 py-0.5 rounded-md"
                  style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
                >
                  {activeItem.challenge.pattern}
                </span>
              </div>
              <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
                {activeItem.challenge.title}
              </h2>
              <p
                className="text-xs sm:text-sm leading-relaxed whitespace-pre-wrap"
                style={{ color: 'var(--text-secondary)' }}
              >
                {activeItem.challenge.prompt}
              </p>
            </div>

            <div className="lg:col-span-7 wb-panel overflow-hidden min-w-0 flex flex-col">
              <div
                className="px-3.5 py-2.5 border-b flex items-center justify-between gap-2 text-xs"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <span className="font-mono font-semibold" style={{ color: 'var(--text-primary)' }}>
                  {isSqlRuntime(activeItem.challenge.runtime) ? 'solution.sql' : 'solution.py'}
                </span>
                <button
                  type="button"
                  disabled={runningCode}
                  onClick={() => void handleCheckCoding(activeIdx)}
                  className="wb-btn-primary h-7 px-3 inline-flex items-center gap-1 text-xs font-medium cursor-pointer disabled:opacity-50"
                >
                  <Play size={12} />
                  <span>{runningCode ? 'Checking...' : 'Check Tests'}</span>
                </button>
              </div>
              <CodeEditor
                value={activeItem.code}
                onChange={(next) =>
                  setItems((prev) =>
                    prev.map((it, i) =>
                      i === activeIdx && it.kind === 'coding' ? { ...it, code: next } : it,
                    ),
                  )
                }
                language={isSqlRuntime(activeItem.challenge.runtime) ? 'sql' : 'python'}
                theme={theme}
                height={340}
                onCheckTests={() => void handleCheckCoding(activeIdx)}
              />
              <div
                className="p-3.5 border-t space-y-2 text-xs"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)' }}
              >
                {!activeItem.attempted ? (
                  <span style={{ color: 'var(--text-muted)' }}>
                    Run Check Tests to validate your solution against hidden test cases.
                  </span>
                ) : activeItem.passed ? (
                  <div
                    className="inline-flex items-center gap-1.5 font-semibold"
                    style={{ color: 'var(--accent-success)' }}
                  >
                    <CheckCircle2 size={14} />
                    <span>All tests passed ({activeItem.lastDurationMs ?? 0} ms)</span>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div
                      className="inline-flex items-center gap-1.5 font-semibold"
                      style={{ color: 'var(--accent-error)' }}
                    >
                      <XCircle size={14} />
                      <span>{activeItem.lastError ?? 'Tests failed'}</span>
                    </div>
                    {activeItem.lastDiff && <TestDiffView diff={activeItem.lastDiff} />}
                  </div>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="wb-panel p-5 sm:p-6 space-y-4 max-w-3xl mx-auto">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span
                className="px-2 py-0.5 rounded-md font-medium"
                style={{
                  backgroundColor: 'var(--accent-primary-tint)',
                  color: 'var(--accent-primary)',
                }}
              >
                {activeItem.courseSlug}
              </span>
              <span
                className="px-2 py-0.5 rounded-md"
                style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
              >
                {activeItem.drill.topic}
              </span>
            </div>
            <h2 className="text-base sm:text-lg font-bold" style={{ color: 'var(--text-primary)' }}>
              {activeItem.drill.question}
            </h2>
            <textarea
              value={activeItem.answer}
              onChange={(e) => {
                const next = e.target.value;
                setItems((prev) =>
                  prev.map((it, i) =>
                    i === activeIdx && it.kind === 'drill' ? { ...it, answer: next } : it,
                  ),
                );
              }}
              rows={7}
              placeholder="Write your structured answer: tradeoffs, architecture choices, failure modes, and metrics..."
              aria-label="Mock interview answer"
              className="w-full rounded-lg border p-3 text-sm leading-relaxed"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-strong)',
                color: 'var(--text-primary)',
              }}
            />
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span style={{ color: 'var(--text-muted)' }}>Self-check readiness:</span>
              <button
                type="button"
                onClick={() =>
                  setItems((prev) =>
                    prev.map((it, i) =>
                      i === activeIdx && it.kind === 'drill' ? { ...it, selfPassed: true } : it,
                    ),
                  )
                }
                className="h-7 px-3 rounded-md border font-medium cursor-pointer whitespace-nowrap shrink-0"
                style={{
                  backgroundColor:
                    activeItem.selfPassed === true ? 'var(--accent-success-tint)' : 'var(--bg-card)',
                  borderColor:
                    activeItem.selfPassed === true ? 'var(--accent-success)' : 'var(--border-strong)',
                  color:
                    activeItem.selfPassed === true
                      ? 'var(--accent-success)'
                      : 'var(--text-primary)',
                }}
              >
                Confident
              </button>
              <button
                type="button"
                onClick={() =>
                  setItems((prev) =>
                    prev.map((it, i) =>
                      i === activeIdx && it.kind === 'drill' ? { ...it, selfPassed: false } : it,
                    ),
                  )
                }
                className="h-7 px-3 rounded-md border font-medium cursor-pointer whitespace-nowrap shrink-0"
                style={{
                  backgroundColor:
                    activeItem.selfPassed === false ? 'var(--accent-warning-tint)' : 'var(--bg-card)',
                  borderColor:
                    activeItem.selfPassed === false ? 'var(--accent-warning)' : 'var(--border-strong)',
                  color:
                    activeItem.selfPassed === false
                      ? 'var(--accent-warning)'
                      : 'var(--text-primary)',
                }}
              >
                Needs Review
              </button>
            </div>
          </div>
        )}
      </main>
    );
  }

  if (phase === 'summary' && activePreset) {
    return (
      <main className="flex-1 max-w-4xl w-full mx-auto px-4 sm:px-6 py-8 space-y-5">
        <div data-testid="mock-scorecard" className="wb-panel p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <span
                className="w-10 h-10 rounded-xl inline-flex items-center justify-center"
                style={{
                  backgroundColor: 'var(--accent-primary-tint)',
                  color: 'var(--accent-primary)',
                }}
              >
                <Trophy size={20} />
              </span>
              <div>
                <h1 className="text-xl font-bold" style={{ color: 'var(--text-primary)' }}>
                  {activePreset.title} — Readiness Report
                </h1>
                <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                  Completed in {formatTimer(elapsedSec)}
                </p>
              </div>
            </div>
            <div
              className="text-2xl font-mono font-bold tabular-nums"
              style={{ color: 'var(--accent-primary)' }}
            >
              {summaryStats.passed} / {summaryStats.total}
            </div>
          </div>

          {summaryStats.weak.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>
                Focus areas to review next:
              </div>
              <div className="flex flex-wrap gap-1.5">
                {summaryStats.weak.map((w) => (
                  <span
                    key={w}
                    className="px-2 py-0.5 rounded-md text-xs font-medium"
                    style={{
                      backgroundColor: 'var(--accent-warning-tint)',
                      color: 'var(--accent-warning)',
                    }}
                  >
                    {w}
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-2.5 pt-2">
            {items.map((it, idx) => {
              const passed = it.kind === 'coding' ? it.passed : it.selfPassed === true;
              return (
                <div
                  key={it.id}
                  className="rounded-lg border p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex items-center gap-2 text-xs font-semibold">
                      {passed ? (
                        <CheckCircle2 size={14} style={{ color: 'var(--accent-success)' }} />
                      ) : (
                        <XCircle size={14} style={{ color: 'var(--accent-error)' }} />
                      )}
                      <span style={{ color: 'var(--text-primary)' }}>
                        Q{idx + 1}. {it.kind === 'coding' ? it.challenge.title : it.drill.question}
                      </span>
                    </div>
                    <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      {it.kind === 'coding' ? it.challenge.pattern : it.drill.topic}
                    </div>
                  </div>

                  {it.kind === 'coding' ? (
                    <Link
                      to={`/course/${it.courseSlug}/lab/${it.challenge.id}`}
                      className="wb-btn-secondary h-7 px-2.5 inline-flex items-center gap-1 text-xs font-medium no-underline shrink-0"
                    >
                      <span>Review Solution</span>
                      <ArrowRight size={12} />
                    </Link>
                  ) : (
                    <Link
                      to={`/course/${it.courseSlug}/drills`}
                      className="wb-btn-secondary h-7 px-2.5 inline-flex items-center gap-1 text-xs font-medium no-underline shrink-0"
                    >
                      <span>Model Answer</span>
                      <ArrowRight size={12} />
                    </Link>
                  )}
                </div>
              );
            })}
          </div>

          <div className="pt-2">
            <button
              type="button"
              onClick={() => setPhase('setup')}
              className="wb-btn-primary h-9 px-4 inline-flex items-center gap-1.5 text-sm font-medium cursor-pointer"
            >
              <RotateCcw size={14} />
              <span>Start Another Mock</span>
            </button>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="space-y-2">
        <div className="flex items-center gap-2 text-xs font-semibold" style={{ color: 'var(--accent-primary)' }}>
          <Timer size={15} />
          <span>Timed Mock Interview Simulator</span>
        </div>
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight" style={{ color: 'var(--text-primary)' }}>
          Practice under real interview pressure
        </h1>
        <p className="text-sm max-w-2xl" style={{ color: 'var(--text-secondary)' }}>
          Pick a round format to draw random unseen coding challenges and architecture prompts with a
          live countdown timer — hints, solutions, and Visual Guides stay hidden until you finish.
        </p>
      </div>

      {loadError && (
        <div
          className="rounded-lg border p-3 text-xs"
          style={{
            backgroundColor: 'var(--accent-error-tint)',
            borderColor: 'var(--accent-error)',
            color: 'var(--accent-error)',
          }}
        >
          {loadError}
        </div>
      )}

      <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer" style={{ color: 'var(--text-secondary)' }}>
        <input
          type="checkbox"
          checked={preferUnsolved}
          onChange={(e) => setPreferUnsolved(e.target.checked)}
          className="accent-[var(--accent-primary)]"
        />
        <span>Prefer unsolved problems when available</span>
      </label>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {MOCK_PRESETS.map((preset) => {
          const codingCount = preset.codingSpec.reduce((a, b) => a + b.count, 0);
          return (
            <div key={preset.id} className="wb-card p-5 flex flex-col justify-between gap-4">
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-mono font-semibold"
                    style={{
                      backgroundColor: 'var(--accent-primary-tint)',
                      color: 'var(--accent-primary)',
                    }}
                  >
                    <Clock size={12} />
                    <span>{preset.durationMin} min</span>
                  </span>
                  <span style={{ color: 'var(--text-muted)' }}>
                    {codingCount} labs
                    {preset.drillSlugs.length > 0 ? ` · ${preset.drillSlugs.length} Q&As` : ''}
                  </span>
                </div>
                <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
                  {preset.title}
                </h2>
                <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                  {preset.description}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void startPreset(preset)}
                className="wb-btn-primary h-9 px-4 inline-flex items-center justify-center gap-1.5 text-xs font-semibold cursor-pointer"
              >
                <Play size={13} />
                <span>Start Round</span>
              </button>
            </div>
          );
        })}
      </div>

      {progress.mockHistory.length > 0 && (
        <section className="space-y-2.5 pt-2">
          <div className="text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>
            Recent mock sessions
          </div>
          <div className="wb-panel divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
            {progress.mockHistory.slice(0, 5).map((h) => (
              <div
                key={h.id}
                className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <div className="flex items-center gap-2">
                  <Code2 size={14} style={{ color: 'var(--accent-primary)' }} />
                  <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                    {h.presetName}
                  </span>
                  <span className="font-mono" style={{ color: 'var(--text-muted)' }}>
                    {formatTimer(h.durationSec)}
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  {h.weakPatterns.length > 0 && (
                    <span className="hidden sm:inline" style={{ color: 'var(--text-muted)' }}>
                      Review: {h.weakPatterns.slice(0, 2).join(', ')}
                    </span>
                  )}
                  <span className="font-mono font-semibold" style={{ color: 'var(--accent-success)' }}>
                    {h.passedQuestions} / {h.totalQuestions}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
      <div className="sr-only">
        <HelpCircle size={12} />
      </div>
    </main>
  );
}
