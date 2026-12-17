import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { marked } from 'marked';
import {
  Check,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  Lightbulb,
  Maximize2,
  Minimize2,
  PanelLeftClose,
  PanelLeftOpen,
  Play,
  RotateCcw,
  ShieldCheck,
  Square,
  XCircle,
} from 'lucide-react';
import type { LoadedCourse } from '../../content/loader';
import { TableDataSchema } from '../../content/schemas';
import { useAppContext } from '../../context/AppContext';
import { getExecutionAdapter } from '../../engines/factory';
import { gradeScalarOutput, gradeTableOutput } from '../../engines/grader';
import { EXECUTION_LIMITS } from '../../engines/guardrails';
import { isSqlRuntime, type ExecutionResult } from '../../engines/types';
import { CodeEditor } from '../CodeEditor';
import { DataTable } from '../DataTable';
import { ChallengeBrowser } from './ChallengeBrowser';
import { formatDifficultyLabel } from './difficulty';
import { buildPySparkExamples, buildPythonExamples } from './pythonExamples';

interface PracticeLabTabProps {
  course: LoadedCourse;
  activeChallengeId?: string;
  onSelectChallenge: (challengeId: string) => void;
}

interface TestCaseOutcome {
  id: string;
  name: string;
  isHidden: boolean;
  passed: boolean;
  message: string;
}

interface LabLayoutPrefs {
  problemWidthPct: number;
  editorHeightPx: number;
  outputHeightPx: number;
  problemCollapsed: boolean;
  focusMode: boolean;
}

const LAB_LAYOUT_KEY = 'de-cookbook:lab-layout-v1';

const DEFAULT_LAYOUT: LabLayoutPrefs = {
  problemWidthPct: 40,
  editorHeightPx: 360,
  outputHeightPx: 220,
  problemCollapsed: false,
  focusMode: false,
};

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(val)));
}

function loadLayoutPrefs(): LabLayoutPrefs {
  try {
    if (typeof localStorage === 'undefined') return DEFAULT_LAYOUT;
    const raw = localStorage.getItem(LAB_LAYOUT_KEY);
    if (!raw) return DEFAULT_LAYOUT;
    const parsed = JSON.parse(raw) as Partial<LabLayoutPrefs>;
    return {
      problemWidthPct: clamp(
        typeof parsed.problemWidthPct === 'number'
          ? parsed.problemWidthPct
          : DEFAULT_LAYOUT.problemWidthPct,
        22,
        68,
      ),
      editorHeightPx: clamp(
        typeof parsed.editorHeightPx === 'number'
          ? parsed.editorHeightPx
          : DEFAULT_LAYOUT.editorHeightPx,
        200,
        760,
      ),
      outputHeightPx: clamp(
        typeof parsed.outputHeightPx === 'number'
          ? parsed.outputHeightPx
          : DEFAULT_LAYOUT.outputHeightPx,
        150,
        560,
      ),
      problemCollapsed: Boolean(parsed.problemCollapsed),
      focusMode: Boolean(parsed.focusMode),
    };
  } catch {
    return DEFAULT_LAYOUT;
  }
}

export function PracticeLabTab({
  course,
  activeChallengeId,
  onSelectChallenge,
}: PracticeLabTabProps) {
  const { theme, progress, setChallengeSolved } = useAppContext();
  const solvedIds = new Set(progress.solvedChallenges[course.meta.slug] ?? []);

  const activeChallenge =
    course.challenges.find((c) => c.id === activeChallengeId) ?? course.challenges[0];

  const [code, setCode] = useState(activeChallenge?.starterCode ?? '');
  const [showHint, setShowHint] = useState(false);
  const [showSolution, setShowSolution] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copiedSolution, setCopiedSolution] = useState(false);
  const [running, setRunning] = useState(false);
  const [runOutcome, setRunOutcome] = useState<ExecutionResult | null>(null);
  const [testOutcomes, setTestOutcomes] = useState<TestCaseOutcome[] | null>(null);
  const [layout, setLayout] = useState<LabLayoutPrefs>(loadLayoutPrefs);

  const abortRef = useRef(false);
  const studioRowRef = useRef<HTMLDivElement | null>(null);
  const pythonExamples = useMemo(
    () => (activeChallenge ? buildPythonExamples(activeChallenge) : []),
    [activeChallenge],
  );
  const pysparkExamples = useMemo(
    () => (activeChallenge ? buildPySparkExamples(activeChallenge) : []),
    [activeChallenge],
  );
  const visibleTestLabel = activeChallenge?.tests.find((t) => !t.isHidden)?.name;

  useEffect(() => {
    try {
      localStorage.setItem(LAB_LAYOUT_KEY, JSON.stringify(layout));
    } catch {
      // ignore storage quota errors
    }
  }, [layout]);

  useEffect(() => {
    if (activeChallenge) {
      setCode(activeChallenge.starterCode);
      setShowHint(false);
      setShowSolution(false);
      setRunOutcome(null);
      setTestOutcomes(null);
    }
  }, [activeChallenge]);

  if (!activeChallenge) {
    return (
      <div
        className="g-surface rounded-2xl p-8 text-center text-sm"
        style={{ color: 'var(--text-secondary)' }}
      >
        No coding challenges available for this course yet.
      </div>
    );
  }

  const editorLang: 'sql' | 'python' = isSqlRuntime(activeChallenge.runtime) ? 'sql' : 'python';
  const fileName = editorLang === 'sql' ? 'solution.sql' : 'solution.py';
  const hintItems =
    activeChallenge.hints && activeChallenge.hints.length > 0
      ? activeChallenge.hints
      : [activeChallenge.hint];

  const showProblemPanel = !layout.focusMode && !layout.problemCollapsed;
  const isCustomLayout =
    layout.problemWidthPct !== DEFAULT_LAYOUT.problemWidthPct ||
    layout.editorHeightPx !== DEFAULT_LAYOUT.editorHeightPx ||
    layout.outputHeightPx !== DEFAULT_LAYOUT.outputHeightPx ||
    layout.problemCollapsed ||
    layout.focusMode;

  const updateLayout = (patch: Partial<LabLayoutPrefs>) => {
    setLayout((prev) => ({ ...prev, ...patch }));
  };

  const resetLayout = () => {
    setLayout(DEFAULT_LAYOUT);
  };

  const handleStopExecution = () => {
    abortRef.current = true;
    getExecutionAdapter().cancel?.();
    setRunning(false);
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
    } catch {
      // ignore clipboard error
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  const handleCopySolution = async () => {
    try {
      await navigator.clipboard.writeText(activeChallenge.solutionCode);
    } catch {
      // ignore clipboard error
    }
    setCopiedSolution(true);
    setTimeout(() => setCopiedSolution(false), 1400);
  };

  const handleRunPreview = async () => {
    abortRef.current = false;
    setRunning(true);
    setTestOutcomes(null);
    try {
      const adapter = getExecutionAdapter();
      const firstTest = activeChallenge.tests[0];
      if (isSqlRuntime(activeChallenge.runtime)) {
        const res = await adapter.runSQL({
          dialect: activeChallenge.runtime === 'snowflake' ? 'snowflake' : 'duckdb',
          setupSql: firstTest?.setupSql ?? activeChallenge.setupSql,
          userSql: code,
        });
        setRunOutcome(res);
      } else {
        const res = await adapter.runPython({
          runtime: activeChallenge.runtime === 'pyspark' ? 'pyspark' : 'python',
          packages: activeChallenge.packages,
          setupCode: firstTest?.setupPython ?? activeChallenge.setupPython,
          userCode: code,
          entryFn: activeChallenge.entryFn,
          argsJson: firstTest?.argsJson,
        });
        setRunOutcome(res);
      }
    } finally {
      setRunning(false);
    }
  };

  const handleCheckTests = async () => {
    abortRef.current = false;
    setRunning(true);
    try {
      const adapter = getExecutionAdapter();
      const outcomes: TestCaseOutcome[] = [];
      let firstPreview: ExecutionResult | null = null;

      for (const test of activeChallenge.tests) {
        if (abortRef.current) break;

        let res: ExecutionResult;
        if (isSqlRuntime(activeChallenge.runtime)) {
          res = await adapter.runSQL({
            dialect: activeChallenge.runtime === 'snowflake' ? 'snowflake' : 'duckdb',
            setupSql: test.setupSql ?? activeChallenge.setupSql,
            userSql: code,
          });
        } else {
          res = await adapter.runPython({
            runtime: activeChallenge.runtime === 'pyspark' ? 'pyspark' : 'python',
            packages: activeChallenge.packages,
            setupCode: test.setupPython ?? activeChallenge.setupPython,
            userCode: code,
            entryFn: activeChallenge.entryFn,
            argsJson: test.argsJson,
          });
        }

        if (!firstPreview) firstPreview = res;

        if (!res.ok) {
          outcomes.push({
            id: test.id,
            name: test.name,
            isHidden: test.isHidden,
            passed: false,
            message: res.error ?? 'Execution failed',
          });
          if (res.guardrailBlocked || res.timedOut || res.cancelled) {
            firstPreview = res;
            break;
          }
          continue;
        }

        const expectedTable = TableDataSchema.safeParse(test.expected);
        if (expectedTable.success && res.table) {
          const grade = gradeTableOutput(
            res.table,
            expectedTable.data,
            activeChallenge.comparison,
          );
          outcomes.push({
            id: test.id,
            name: test.name,
            isHidden: test.isHidden,
            passed: grade.passed,
            message: grade.message,
          });
        } else {
          const grade = gradeScalarOutput(
            res.table ?? res.value,
            test.expected,
            activeChallenge.comparison.floatTolerance,
          );
          outcomes.push({
            id: test.id,
            name: test.name,
            isHidden: test.isHidden,
            passed: grade.passed,
            message: grade.message,
          });
        }
      }

      setRunOutcome(firstPreview);
      setTestOutcomes(outcomes);

      if (
        outcomes.length === activeChallenge.tests.length &&
        outcomes.length > 0 &&
        outcomes.every((o) => o.passed)
      ) {
        await setChallengeSolved(course.meta.slug, activeChallenge.id, true);
      }
    } finally {
      setRunning(false);
    }
  };

  // Drag handlers for horizontal (problem vs studio) and vertical (editor / output heights)
  const startHorizontalResize = (e: React.PointerEvent<HTMLDivElement>) => {
    const container = studioRowRef.current;
    if (!container) return;
    e.preventDefault();
    const target = e.currentTarget;
    target.setPointerCapture?.(e.pointerId);
    const rect = container.getBoundingClientRect();
    const startX = e.clientX;
    const startPct = layout.problemWidthPct;

    const onMove = (ev: PointerEvent) => {
      if (rect.width <= 0) return;
      const deltaPct = ((ev.clientX - startX) / rect.width) * 100;
      updateLayout({ problemWidthPct: clamp(startPct + deltaPct, 22, 68) });
    };
    const onUp = () => {
      target.releasePointerCapture?.(e.pointerId);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const startEditorResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const target = e.currentTarget;
    target.setPointerCapture?.(e.pointerId);
    const startY = e.clientY;
    const startHeight = layout.editorHeightPx;

    const onMove = (ev: PointerEvent) => {
      updateLayout({ editorHeightPx: clamp(startHeight + (ev.clientY - startY), 200, 760) });
    };
    const onUp = () => {
      target.releasePointerCapture?.(e.pointerId);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const startOutputResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const target = e.currentTarget;
    target.setPointerCapture?.(e.pointerId);
    const startY = e.clientY;
    const startHeight = layout.outputHeightPx;

    const onMove = (ev: PointerEvent) => {
      updateLayout({ outputHeightPx: clamp(startHeight + (ev.clientY - startY), 150, 560) });
    };
    const onUp = () => {
      target.releasePointerCapture?.(e.pointerId);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const allPassed =
    testOutcomes !== null &&
    testOutcomes.length === activeChallenge.tests.length &&
    testOutcomes.every((t) => t.passed);
  const passedCount = testOutcomes ? testOutcomes.filter((t) => t.passed).length : 0;

  const studioVars = {
    '--lab-problem-width': `${layout.problemWidthPct}%`,
    '--lab-studio-height': `${layout.editorHeightPx + layout.outputHeightPx + 120}px`,
  } as CSSProperties;

  return (
    <div className="space-y-4">
      <ChallengeBrowser
        challenges={course.challenges}
        activeChallengeId={activeChallenge.id}
        solvedIds={solvedIds}
        onSelect={onSelectChallenge}
      />

      <div
        ref={studioRowRef}
        style={studioVars}
        className="flex flex-col lg:flex-row items-stretch gap-4 lg:gap-0"
      >
        {/* Left Problem Description & Sample Tables */}
        {showProblemPanel && (
          <div
            data-testid="lab-problem-panel"
            className="lab-problem-pane shrink-0 g-surface rounded-2xl p-5 space-y-4 self-start"
          >
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span
                  className="px-2.5 py-0.5 rounded-full font-semibold"
                  style={{
                    backgroundColor:
                      activeChallenge.difficulty === 'Easy'
                        ? 'var(--accent-success-tint)'
                        : activeChallenge.difficulty === 'Hard'
                          ? 'var(--accent-error-tint)'
                          : 'var(--accent-warning-tint)',
                    color:
                      activeChallenge.difficulty === 'Easy'
                        ? 'var(--accent-success)'
                        : activeChallenge.difficulty === 'Hard'
                          ? 'var(--accent-error)'
                          : 'var(--accent-warning)',
                  }}
                >
                  {formatDifficultyLabel(activeChallenge.difficulty)}
                </span>
                <span
                  className="px-2.5 py-0.5 rounded-full font-medium"
                  style={{
                    backgroundColor: 'var(--accent-primary-tint)',
                    color: 'var(--accent-primary)',
                  }}
                >
                  {activeChallenge.pattern}
                </span>
                <span
                  className="px-2.5 py-0.5 rounded-full"
                  style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
                >
                  {activeChallenge.style === 'leetcode' ? 'Interview Coding' : 'DE Scenario'}
                </span>
              </div>

              <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
                {activeChallenge.title}
              </h2>
              <div
                data-testid="challenge-prompt"
                className="prose-prompt"
                dangerouslySetInnerHTML={{
                  __html: marked.parse(activeChallenge.prompt, { async: false, gfm: true }) as string,
                }}
              />
            </div>

            {pythonExamples.length > 0 ? (
              <div className="space-y-3" data-testid="python-examples-section">
                <div
                  className="text-xs font-semibold uppercase tracking-wide"
                  style={{ color: 'var(--text-muted)' }}
                >
                  {pythonExamples.length > 1 ? 'Examples' : 'Example'}
                </div>
                {pythonExamples.map((ex, idx) => (
                  <div
                    key={ex.id}
                    data-testid="python-example-card"
                    className="rounded-xl border p-3.5 space-y-2.5"
                    style={{
                      backgroundColor: 'var(--bg-code)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span
                        className="text-xs font-semibold"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        Example {idx + 1}
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {activeChallenge.entryFn && (
                          <code
                            className="text-[11px] px-2 py-0.5 rounded-full border font-mono"
                            style={{
                              backgroundColor: 'var(--bg-card)',
                              borderColor: 'var(--border-subtle)',
                              color: 'var(--text-secondary)',
                            }}
                          >
                            {activeChallenge.entryFn}({ex.inputs.map((i) => i.name).join(', ')})
                          </code>
                        )}
                        {ex.label && (
                          <span
                            className="text-[11px] px-2 py-0.5 rounded-full"
                            style={{
                              backgroundColor: 'var(--bg-subtle)',
                              color: 'var(--text-muted)',
                            }}
                          >
                            {ex.label}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="space-y-1">
                      <div
                        className="text-[11px] font-semibold uppercase tracking-wide"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        Input
                      </div>
                      <pre
                        className="p-2.5 rounded-lg border font-mono text-xs overflow-x-auto m-0 leading-relaxed"
                        style={{
                          backgroundColor: 'var(--bg-card)',
                          borderColor: 'var(--border-subtle)',
                          color: 'var(--text-primary)',
                        }}
                      >
                        <code>
                          {ex.inputs.map((inp) => `${inp.name} = ${inp.formatted}`).join('\n')}
                        </code>
                      </pre>
                    </div>

                    <div className="space-y-1">
                      <div
                        className="text-[11px] font-semibold uppercase tracking-wide"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        Output
                      </div>
                      <pre
                        className="p-2.5 rounded-lg border font-mono text-xs overflow-x-auto m-0 leading-relaxed"
                        style={{
                          backgroundColor: 'var(--bg-card)',
                          borderColor: 'var(--border-subtle)',
                          color: 'var(--text-primary)',
                        }}
                      >
                        <code>{ex.outputFormatted}</code>
                      </pre>
                    </div>
                  </div>
                ))}
              </div>
            ) : pysparkExamples.length > 0 ? (
              <div className="space-y-3" data-testid="pyspark-examples-section">
                <div
                  className="text-xs font-semibold uppercase tracking-wide"
                  style={{ color: 'var(--text-muted)' }}
                >
                  {pysparkExamples.length > 1 ? 'Examples' : 'Example'}
                </div>
                {pysparkExamples.map((ex, idx) => (
                  <div
                    key={ex.id}
                    data-testid="pyspark-example-card"
                    className="rounded-xl border p-3.5 space-y-3"
                    style={{
                      backgroundColor: 'var(--bg-code)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span
                        className="text-xs font-semibold"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        Example {idx + 1}
                      </span>
                      <code
                        className="text-[11px] px-2 py-0.5 rounded-full border font-mono max-w-full overflow-x-auto"
                        style={{
                          backgroundColor: 'var(--bg-card)',
                          borderColor: 'var(--border-subtle)',
                          color: 'var(--accent-primary)',
                        }}
                      >
                        {ex.callPreview}
                      </code>
                    </div>

                    <div className="space-y-2">
                      <div
                        className="text-[11px] font-semibold uppercase tracking-wide"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        {ex.dataframes.length > 1 ? 'Input DataFrames' : 'Input DataFrame'}
                      </div>
                      <div className="space-y-2">
                        {ex.dataframes.map((df, i) => (
                          <DataTable key={`${df.name}-${i}`} table={df.table} />
                        ))}
                      </div>
                    </div>

                    {ex.params.length > 0 && (
                      <div className="space-y-1" data-testid="pyspark-example-params">
                        <div
                          className="text-[11px] font-semibold uppercase tracking-wide"
                          style={{ color: 'var(--text-muted)' }}
                        >
                          Parameters
                        </div>
                        <pre
                          className="p-2.5 rounded-lg border font-mono text-xs overflow-x-auto m-0 leading-relaxed"
                          style={{
                            backgroundColor: 'var(--bg-card)',
                            borderColor: 'var(--border-subtle)',
                            color: 'var(--text-primary)',
                          }}
                        >
                          <code>
                            {ex.params.map((p) => `${p.name} = ${p.formatted}`).join('\n')}
                          </code>
                        </pre>
                      </div>
                    )}

                    <div className="space-y-2">
                      <div
                        className="text-[11px] font-semibold uppercase tracking-wide"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        Expected Output
                      </div>
                      <DataTable table={ex.expectedTable} />
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div
                data-testid="sql-example-card"
                className="rounded-xl border p-3.5 space-y-3"
                style={{
                  backgroundColor: 'var(--bg-code)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span
                    className="text-xs font-semibold"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    Example 1
                  </span>
                  {visibleTestLabel && (
                    <span
                      className="text-[11px] px-2 py-0.5 rounded-full"
                      style={{
                        backgroundColor: 'var(--bg-subtle)',
                        color: 'var(--text-muted)',
                      }}
                    >
                      {visibleTestLabel}
                    </span>
                  )}
                </div>

                <div className="space-y-2">
                  <div
                    className="text-[11px] font-semibold uppercase tracking-wide"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    {activeChallenge.sampleInput.length > 1 ? 'Input Tables' : 'Input Table'}
                  </div>
                  <div className="space-y-2">
                    {activeChallenge.sampleInput.map((tbl, i) => (
                      <DataTable key={`${tbl.name ?? 'in'}-${i}`} table={tbl} />
                    ))}
                  </div>
                </div>

                <div className="space-y-2">
                  <div
                    className="text-[11px] font-semibold uppercase tracking-wide"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    Expected Output
                  </div>
                  <DataTable table={activeChallenge.expectedOutput} />
                </div>
              </div>
            )}

            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowHint((h) => !h)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium border cursor-pointer"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                <Lightbulb size={13} />
                <span>{showHint ? 'Hide Hints' : 'Hints'}</span>
              </button>

              <button
                type="button"
                onClick={() => setShowSolution((s) => !s)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium cursor-pointer"
                style={{
                  backgroundColor: 'var(--accent-primary-tint)',
                  color: 'var(--accent-primary)',
                }}
              >
                {showSolution ? <EyeOff size={13} /> : <Eye size={13} />}
                <span>{showSolution ? 'Hide Solution' : 'Show Solution'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setCode(activeChallenge.starterCode);
                  setRunOutcome(null);
                  setTestOutcomes(null);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium border cursor-pointer"
                style={{
                  backgroundColor: 'var(--bg-card)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-secondary)',
                }}
              >
                <RotateCcw size={13} />
                <span>Reset</span>
              </button>
            </div>

            {showHint && (
              <div
                className="rounded-xl p-3.5 text-xs leading-relaxed border space-y-2"
                style={{
                  backgroundColor: 'var(--accent-warning-tint)',
                  borderColor: 'var(--accent-warning-border)',
                  color: 'var(--text-secondary)',
                }}
              >
                {hintItems.map((item, idx) => (
                  <div key={idx}>
                    <strong style={{ color: 'var(--accent-warning)' }}>
                      {hintItems.length > 1 ? `Hint ${idx + 1}: ` : 'Hint: '}
                    </strong>
                    {item}
                  </div>
                ))}
              </div>
            )}

            {showSolution && (
              <div
                className="rounded-xl p-3.5 text-xs border space-y-2.5"
                style={{
                  backgroundColor: 'var(--bg-code)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                    Reference Solution
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleCopySolution()}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium cursor-pointer border"
                      style={{
                        backgroundColor: 'var(--bg-card)',
                        borderColor: 'var(--border-subtle)',
                        color: copiedSolution ? 'var(--accent-success)' : 'var(--text-secondary)',
                      }}
                    >
                      {copiedSolution ? <Check size={12} /> : <Copy size={12} />}
                      <span>{copiedSolution ? 'Copied!' : 'Copy'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setCode(activeChallenge.solutionCode)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium cursor-pointer"
                      style={{
                        backgroundColor: 'var(--accent-primary-tint)',
                        color: 'var(--accent-primary)',
                      }}
                    >
                      <Check size={12} />
                      <span>Load into Editor</span>
                    </button>
                  </div>
                </div>

                {activeChallenge.solutionExplanation && (
                  <p className="leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                    {activeChallenge.solutionExplanation}
                  </p>
                )}

                <pre
                  className="p-3 rounded-lg font-mono text-xs overflow-x-auto m-0 leading-relaxed"
                  style={{
                    backgroundColor: 'var(--bg-card)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <code>{activeChallenge.solutionCode}</code>
                </pre>
              </div>
            )}
          </div>
        )}

        {/* Vertical Split Resizer between Problem Panel & Code Studio (desktop only) */}
        {showProblemPanel && (
          <div
            role="separator"
            tabIndex={0}
            aria-orientation="vertical"
            aria-label="Resize problem and editor panels"
            aria-valuemin={22}
            aria-valuemax={68}
            aria-valuenow={layout.problemWidthPct}
            data-testid="lab-horizontal-resizer"
            title="Drag to resize panel widths (double-click to reset)"
            onPointerDown={startHorizontalResize}
            onDoubleClick={() => updateLayout({ problemWidthPct: DEFAULT_LAYOUT.problemWidthPct })}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft') {
                e.preventDefault();
                updateLayout({ problemWidthPct: clamp(layout.problemWidthPct - 2, 22, 68) });
              } else if (e.key === 'ArrowRight') {
                e.preventDefault();
                updateLayout({ problemWidthPct: clamp(layout.problemWidthPct + 2, 22, 68) });
              }
            }}
            className="hidden lg:flex items-center justify-center w-3 shrink-0 lab-resizer-x"
          >
            <div
              className="w-1 h-12 rounded-full lab-resizer-grip"
              style={{ backgroundColor: 'var(--border-strong)' }}
            />
          </div>
        )}

        {/* Right Code Studio Card */}
        <div
          data-testid="lab-code-studio"
          className="flex-1 min-w-0 g-elevated rounded-2xl overflow-hidden flex flex-col self-start"
        >
          <div
            className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b text-xs"
            style={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <div className="flex flex-wrap items-center gap-2">
              {!layout.focusMode && (
                <button
                  type="button"
                  onClick={() => updateLayout({ problemCollapsed: !layout.problemCollapsed })}
                  aria-label={showProblemPanel ? 'Hide problem panel' : 'Show problem panel'}
                  title={showProblemPanel ? 'Hide problem panel' : 'Show problem panel'}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium border cursor-pointer"
                  style={{
                    backgroundColor: 'var(--bg-subtle)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  {showProblemPanel ? <PanelLeftClose size={12} /> : <PanelLeftOpen size={12} />}
                  <span className="hidden sm:inline">
                    {showProblemPanel ? 'Hide Problem' : 'Show Problem'}
                  </span>
                </button>
              )}

              <span
                className="w-2 h-2 rounded-full"
                style={{ backgroundColor: 'var(--accent-primary)' }}
              />
              <span className="font-mono font-semibold" style={{ color: 'var(--text-primary)' }}>
                {fileName}
              </span>
              <span
                className="px-2 py-0.5 rounded-full text-xs uppercase"
                style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-muted)' }}
              >
                {editorLang}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => updateLayout({ focusMode: !layout.focusMode })}
                aria-label={layout.focusMode ? 'Exit focus mode' : 'Enter focus mode'}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium border cursor-pointer"
                style={{
                  backgroundColor: layout.focusMode
                    ? 'var(--accent-primary-tint)'
                    : 'var(--bg-subtle)',
                  borderColor: layout.focusMode
                    ? 'var(--accent-primary)'
                    : 'var(--border-subtle)',
                  color: layout.focusMode ? 'var(--accent-primary)' : 'var(--text-secondary)',
                }}
              >
                {layout.focusMode ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
                <span>{layout.focusMode ? 'Exit Focus' : 'Focus Mode'}</span>
              </button>

              {isCustomLayout && (
                <button
                  type="button"
                  onClick={resetLayout}
                  aria-label="Reset studio layout"
                  title="Reset studio layout"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium border cursor-pointer"
                  style={{
                    backgroundColor: 'var(--bg-card)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  <RotateCcw size={11} />
                  <span className="hidden md:inline">Reset Layout</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => void handleCopy()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium cursor-pointer"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  color: copied ? 'var(--accent-success)' : 'var(--text-secondary)',
                }}
              >
                {copied ? <Check size={12} /> : <Copy size={12} />}
                <span>{copied ? 'Copied!' : 'Copy'}</span>
              </button>

              <button
                type="button"
                disabled={running}
                onClick={() => void handleRunPreview()}
                className="inline-flex items-center gap-1 px-3.5 py-1 rounded-full text-xs font-medium border cursor-pointer disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--bg-card)',
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-primary)',
                }}
              >
                <Play size={12} />
                <span>Run</span>
              </button>

              <button
                type="button"
                disabled={running}
                onClick={() => void handleCheckTests()}
                className="inline-flex items-center gap-1 px-4 py-1 rounded-full text-xs font-medium cursor-pointer g-pill-shadow disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--accent-primary)',
                  color: '#ffffff',
                }}
              >
                <Check size={12} />
                <span>{running ? 'Checking...' : 'Check Tests'}</span>
              </button>

              {running && (
                <button
                  type="button"
                  onClick={handleStopExecution}
                  aria-label="Stop execution"
                  className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-medium cursor-pointer"
                  style={{
                    backgroundColor: 'var(--accent-error-tint)',
                    color: 'var(--accent-error)',
                  }}
                >
                  <Square size={11} />
                  <span>Stop</span>
                </button>
              )}
            </div>
          </div>

          <div className="border-b" style={{ borderColor: 'var(--border-subtle)' }}>
            <CodeEditor
              value={code}
              onChange={setCode}
              language={editorLang}
              theme={theme}
              ariaLabel={`${activeChallenge.title} editor`}
              height={layout.editorHeightPx}
            />
          </div>

          {/* Horizontal Resizer for Code Editor Height */}
          <div
            role="separator"
            tabIndex={0}
            aria-orientation="horizontal"
            aria-label="Resize code editor height"
            aria-valuemin={200}
            aria-valuemax={760}
            aria-valuenow={layout.editorHeightPx}
            data-testid="lab-editor-resizer"
            title="Drag to adjust editor height (double-click to reset)"
            onPointerDown={startEditorResize}
            onDoubleClick={() => updateLayout({ editorHeightPx: DEFAULT_LAYOUT.editorHeightPx })}
            onKeyDown={(e) => {
              if (e.key === 'ArrowUp') {
                e.preventDefault();
                updateLayout({ editorHeightPx: clamp(layout.editorHeightPx - 24, 200, 760) });
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                updateLayout({ editorHeightPx: clamp(layout.editorHeightPx + 24, 200, 760) });
              }
            }}
            className="flex items-center justify-center h-2.5 border-b lab-resizer-y"
            style={{
              backgroundColor: 'var(--bg-subtle)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <div
              className="w-12 h-1 rounded-full lab-resizer-grip"
              style={{ backgroundColor: 'var(--border-strong)' }}
            />
          </div>

          {/* Execution & Test Suite Output */}
          <div
            className="p-4 space-y-3 overflow-y-auto"
            style={{
              backgroundColor: 'var(--bg-card)',
              height: `${layout.outputHeightPx}px`,
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className="font-semibold uppercase tracking-wide"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  Execution &amp; Test Suite
                </span>
                <span
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-mono text-[11px]"
                  style={{
                    backgroundColor: 'var(--bg-subtle)',
                    color: 'var(--text-muted)',
                  }}
                  title="Execution guardrails keep browser runs responsive"
                >
                  <ShieldCheck size={11} />
                  <span>
                    {EXECUTION_LIMITS.defaultTimeoutMs / 1000}s max ·{' '}
                    {EXECUTION_LIMITS.maxResultRows.toLocaleString()} rows ·{' '}
                    {Math.round(EXECUTION_LIMITS.maxStdoutChars / 1024)} KB output
                  </span>
                </span>
              </div>

              <span
                className="font-mono font-semibold"
                style={{
                  color: testOutcomes
                    ? allPassed
                      ? 'var(--accent-success)'
                      : 'var(--accent-error)'
                    : runOutcome
                      ? runOutcome.ok
                        ? 'var(--accent-primary)'
                        : 'var(--accent-error)'
                      : 'var(--text-muted)',
                }}
              >
                {testOutcomes
                  ? `${passedCount} / ${activeChallenge.tests.length} tests passed${runOutcome ? ` · ${runOutcome.durationMs} ms` : ''}`
                  : runOutcome
                    ? runOutcome.ok
                      ? `Executed in ${runOutcome.durationMs} ms`
                      : `Failed (${runOutcome.durationMs} ms)`
                    : 'Ready to run tests'}
              </span>
            </div>

            {testOutcomes && (
              <div className="flex flex-wrap gap-2 text-xs">
                {testOutcomes.map((t) => (
                  <span
                    key={t.id}
                    title={t.message}
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full font-medium"
                    style={{
                      backgroundColor: t.passed
                        ? 'var(--accent-success-tint)'
                        : 'var(--accent-error-tint)',
                      color: t.passed ? 'var(--accent-success)' : 'var(--accent-error)',
                    }}
                  >
                    {t.passed ? <CheckCircle2 size={13} /> : <XCircle size={13} />}
                    <span>{t.isHidden ? `${t.name} (Hidden)` : t.name}</span>
                  </span>
                ))}
              </div>
            )}

            {testOutcomes && !allPassed && (
              <div
                className="rounded-xl p-3 text-xs font-mono"
                style={{
                  backgroundColor: 'var(--accent-error-tint)',
                  color: 'var(--accent-error)',
                }}
              >
                {testOutcomes.find((t) => !t.passed)?.message}
              </div>
            )}

            {runOutcome?.error && !testOutcomes && (
              <pre
                className="rounded-xl p-3 text-xs font-mono overflow-x-auto whitespace-pre-wrap m-0"
                style={{
                  backgroundColor: 'var(--accent-error-tint)',
                  color: 'var(--accent-error)',
                }}
              >
                {runOutcome.error}
              </pre>
            )}

            {runOutcome?.stdout && (
              <div className="space-y-1">
                <div
                  className="text-[11px] font-semibold uppercase tracking-wide"
                  style={{ color: 'var(--text-muted)' }}
                >
                  Console Output (stdout)
                </div>
                <pre
                  className="rounded-xl p-3 text-xs font-mono overflow-x-auto whitespace-pre-wrap m-0"
                  style={{
                    backgroundColor: 'var(--bg-code)',
                    color: 'var(--text-primary)',
                  }}
                >
                  {runOutcome.stdout}
                </pre>
              </div>
            )}

            {runOutcome?.table && (
              <div className="space-y-1">
                <div
                  className="text-[11px] font-semibold uppercase tracking-wide"
                  style={{ color: 'var(--text-muted)' }}
                >
                  Result Table
                </div>
                <DataTable table={runOutcome.table} />
              </div>
            )}

            {runOutcome && runOutcome.value !== undefined && !runOutcome.table && (
              <div className="space-y-1">
                <div
                  className="text-[11px] font-semibold uppercase tracking-wide"
                  style={{ color: 'var(--text-muted)' }}
                >
                  Return Value
                </div>
                {editorLang === 'python' && runOutcome.value === null ? (
                  <div
                    className="rounded-xl p-3 text-xs flex flex-wrap items-center gap-2 border"
                    style={{
                      backgroundColor: 'var(--bg-code)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    <code className="font-mono font-semibold" style={{ color: 'var(--text-primary)' }}>
                      None
                    </code>
                    <span>— Function returned None (add a return statement to output your result).</span>
                  </div>
                ) : (
                  <pre
                    className="rounded-xl p-3 text-xs font-mono overflow-x-auto m-0"
                    style={{
                      backgroundColor: 'var(--bg-code)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    {JSON.stringify(runOutcome.value, null, 2)}
                  </pre>
                )}
              </div>
            )}

            {!runOutcome && !testOutcomes && (
              <div
                className="rounded-xl p-3 text-xs border"
                style={{
                  backgroundColor: 'var(--bg-code)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-secondary)',
                }}
              >
                Click <strong>Run</strong> to preview your output on the sample input, or{' '}
                <strong>Check Tests</strong> to validate against all test cases.
              </div>
            )}
          </div>

          {/* Horizontal Resizer for Output Height */}
          <div
            role="separator"
            tabIndex={0}
            aria-orientation="horizontal"
            aria-label="Resize output panel height"
            aria-valuemin={150}
            aria-valuemax={560}
            aria-valuenow={layout.outputHeightPx}
            data-testid="lab-output-resizer"
            title="Drag to adjust output panel height (double-click to reset)"
            onPointerDown={startOutputResize}
            onDoubleClick={() => updateLayout({ outputHeightPx: DEFAULT_LAYOUT.outputHeightPx })}
            onKeyDown={(e) => {
              if (e.key === 'ArrowUp') {
                e.preventDefault();
                updateLayout({ outputHeightPx: clamp(layout.outputHeightPx - 24, 150, 560) });
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                updateLayout({ outputHeightPx: clamp(layout.outputHeightPx + 24, 150, 560) });
              }
            }}
            className="flex items-center justify-center h-2.5 border-t lab-resizer-y"
            style={{
              backgroundColor: 'var(--bg-subtle)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <div
              className="w-12 h-1 rounded-full lab-resizer-grip"
              style={{ backgroundColor: 'var(--border-strong)' }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
