import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { marked } from 'marked';
import {
  Bookmark,
  Check,
  CheckCircle2,
  Clock,
  Compass,
  Copy,
  Database,
  Eye,
  EyeOff,
  History,
  Lightbulb,
  Maximize2,
  Minimize2,
  NotebookPen,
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
import { gradeScalarOutput, gradeTableOutput, type GradeDiff } from '../../engines/grader';
import { EXECUTION_LIMITS } from '../../engines/guardrails';
import { isSqlRuntime, type ExecutionResult } from '../../engines/types';
import { makeChallengeKey, makeNoteKey, makeReviewKey } from '../../storage/localStorageStore';
import type { ReviewRating } from '../../storage/types';
import { CodeEditor } from '../CodeEditor';
import { DataTable } from '../DataTable';
import { ChallengeBrowser } from './ChallengeBrowser';
import { formatDifficultyLabel } from './difficulty';
import { ProblemWalkthrough } from './ProblemWalkthrough';
import { buildPySparkExamples, buildPythonExamples } from './pythonExamples';
import { TestDiffView } from './TestDiffView';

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
  diff?: GradeDiff;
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
  const {
    theme,
    progress,
    setChallengeSolved,
    toggleBookmark,
    isBookmarked,
    recordRecentVisit,
    saveCodeDraft,
    saveAcceptedSolution,
    saveNote,
    scheduleReview,
  } = useAppContext();
  const solvedIds = new Set(progress.solvedChallenges[course.meta.slug] ?? []);

  const activeChallenge =
    course.challenges.find((c) => c.id === activeChallengeId) ?? course.challenges[0];

  const [code, setCode] = useState(activeChallenge?.starterCode ?? '');
  const [showHint, setShowHint] = useState(false);
  const [showSolution, setShowSolution] = useState(false);
  const [showWalkthrough, setShowWalkthrough] = useState(false);
  const [showNotes, setShowNotes] = useState(false);
  const [noteDraft, setNoteDraft] = useState('');
  const [showSchema, setShowSchema] = useState(false);
  const [draftSaved, setDraftSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copiedSolution, setCopiedSolution] = useState(false);
  const [running, setRunning] = useState(false);
  const [runOutcome, setRunOutcome] = useState<ExecutionResult | null>(null);
  const [testOutcomes, setTestOutcomes] = useState<TestCaseOutcome[] | null>(null);
  const [layout, setLayout] = useState<LabLayoutPrefs>(loadLayoutPrefs);

  const abortRef = useRef(false);
  const studioRowRef = useRef<HTMLDivElement | null>(null);
  const lastLoadedKeyRef = useRef<string | null>(null);
  const progressDraftsRef = useRef(progress.codeDrafts);
  progressDraftsRef.current = progress.codeDrafts;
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

  const activeChallengeKey = activeChallenge?.id;
  const activeChallengeTitle = activeChallenge?.title;
  const activeStarterCode = activeChallenge?.starterCode ?? '';
  const storageKey = activeChallengeKey ? makeChallengeKey(course.meta.slug, activeChallengeKey) : '';
  const noteKey = activeChallengeKey ? makeNoteKey('challenge', course.meta.slug, activeChallengeKey) : '';
  const acceptedCode = storageKey ? progress.acceptedSolutions[storageKey] : undefined;
  const reviewEntry = activeChallengeKey
    ? progress.reviewQueue[makeReviewKey('challenge', course.meta.slug, activeChallengeKey)]
    : undefined;

  useEffect(() => {
    if (!activeChallengeKey || !storageKey) return;
    if (lastLoadedKeyRef.current === storageKey) return;
    lastLoadedKeyRef.current = storageKey;
    const savedDraft = progressDraftsRef.current[storageKey];
    setCode(savedDraft ?? activeStarterCode);
    setDraftSaved(Boolean(savedDraft && savedDraft !== activeStarterCode));
    setShowHint(false);
    setShowSolution(false);
    setShowWalkthrough(false);
    setShowNotes(false);
    setRunOutcome(null);
    setTestOutcomes(null);
  }, [activeChallengeKey, storageKey, activeStarterCode]);

  // Debounced auto-save for code drafts
  useEffect(() => {
    if (!activeChallengeKey || !storageKey) return;
    if (code === activeStarterCode) {
      setDraftSaved(false);
      return;
    }
    const timer = window.setTimeout(() => {
      void saveCodeDraft(course.meta.slug, activeChallengeKey, code).then(() => {
        setDraftSaved(true);
      });
    }, 450);
    return () => window.clearTimeout(timer);
  }, [code, activeStarterCode, activeChallengeKey, storageKey, course.meta.slug, saveCodeDraft]);

  useEffect(() => {
    if (!activeChallengeKey || !activeChallengeTitle) return;
    void recordRecentVisit({
      kind: 'challenge',
      courseSlug: course.meta.slug,
      itemId: activeChallengeKey,
      title: activeChallengeTitle,
    });
  }, [course.meta.slug, activeChallengeKey, activeChallengeTitle, recordRecentVisit]);

  if (!activeChallenge) {
    return (
      <div className="wb-panel p-8 text-center text-sm" style={{ color: 'var(--text-secondary)' }}>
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

  const bookmarked = isBookmarked('challenge', course.meta.slug, activeChallenge.id);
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
            diff: grade.diff,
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
            diff: grade.diff,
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
        await saveAcceptedSolution(course.meta.slug, activeChallenge.id, code);
      }
    } finally {
      setRunning(false);
    }
  };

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
        className="flex flex-col lg:flex-row items-stretch gap-4 lg:gap-0 min-w-0"
      >
        {/* Left Problem Description */}
        {showProblemPanel && (
          <div
            data-testid="lab-problem-panel"
            className="lab-problem-pane w-full min-w-0 shrink-0 wb-panel p-4 sm:p-5 space-y-4 lg:self-start"
          >
            <div className="space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <span
                    className="px-2 py-0.5 rounded-md font-medium"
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
                    className="px-2 py-0.5 rounded-md font-medium"
                    style={{
                      backgroundColor: 'var(--accent-primary-tint)',
                      color: 'var(--accent-primary)',
                    }}
                  >
                    {activeChallenge.pattern}
                  </span>
                  <span
                    className="px-2 py-0.5 rounded-md"
                    style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
                  >
                    {activeChallenge.style === 'leetcode' ? 'Interview coding' : 'DE scenario'}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() =>
                    void toggleBookmark({
                      kind: 'challenge',
                      courseSlug: course.meta.slug,
                      itemId: activeChallenge.id,
                      title: activeChallenge.title,
                    })
                  }
                  aria-label={bookmarked ? 'Remove challenge bookmark' : 'Bookmark challenge'}
                  title={bookmarked ? 'Saved' : 'Save problem'}
                  className="wb-btn-secondary h-7 w-7 shrink-0 inline-flex items-center justify-center cursor-pointer"
                  style={{
                    color: bookmarked ? 'var(--accent-primary)' : 'var(--text-secondary)',
                    borderColor: bookmarked ? 'var(--accent-primary)' : 'var(--border-strong)',
                    backgroundColor: bookmarked ? 'var(--accent-primary-tint)' : 'var(--bg-card)',
                  }}
                >
                  <Bookmark size={13} fill={bookmarked ? 'currentColor' : 'none'} />
                </button>
              </div>

              <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
                {activeChallenge.title}
              </h2>
              <div
                data-testid="challenge-prompt"
                className="prose-prompt"
                dangerouslySetInnerHTML={{
                  __html: marked.parse(activeChallenge.prompt, {
                    async: false,
                    gfm: true,
                  }) as string,
                }}
              />
            </div>

            {pythonExamples.length > 0 ? (
              <div className="space-y-3" data-testid="python-examples-section">
                <div className="text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>
                  {pythonExamples.length > 1 ? 'Examples' : 'Example'}
                </div>
                {pythonExamples.map((ex, idx) => (
                  <div
                    key={ex.id}
                    data-testid="python-example-card"
                    className="rounded-lg border p-3.5 space-y-2.5"
                    style={{
                      backgroundColor: 'var(--bg-code)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                        Example {idx + 1}
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {activeChallenge.entryFn && (
                          <code
                            className="text-xs px-2 py-0.5 rounded-md border font-mono"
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
                            className="text-xs px-2 py-0.5 rounded-md"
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
                      <div className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
                        Input
                      </div>
                      <pre
                        className="p-2.5 rounded-md border font-mono text-xs overflow-x-auto whitespace-pre overscroll-x-contain m-0 leading-relaxed"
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
                      <div className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
                        Output
                      </div>
                      <pre
                        className="p-2.5 rounded-md border font-mono text-xs overflow-x-auto whitespace-pre overscroll-x-contain m-0 leading-relaxed"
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
                <div className="text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>
                  {pysparkExamples.length > 1 ? 'Examples' : 'Example'}
                </div>
                {pysparkExamples.map((ex, idx) => (
                  <div
                    key={ex.id}
                    data-testid="pyspark-example-card"
                    className="rounded-lg border p-3.5 space-y-3"
                    style={{
                      backgroundColor: 'var(--bg-code)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                        Example {idx + 1}
                      </span>
                      <code
                        className="text-xs px-2 py-0.5 rounded-md border font-mono max-w-full overflow-x-auto"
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
                      <div className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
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
                        <div className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
                          Parameters
                        </div>
                        <pre
                          className="p-2.5 rounded-md border font-mono text-xs overflow-x-auto whitespace-pre overscroll-x-contain m-0 leading-relaxed"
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
                      <div className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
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
                className="rounded-lg border p-3.5 space-y-3"
                style={{
                  backgroundColor: 'var(--bg-code)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                    Example 1
                  </span>
                  {visibleTestLabel && (
                    <span
                      className="text-xs px-2 py-0.5 rounded-md"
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
                  <div className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
                    {activeChallenge.sampleInput.length > 1 ? 'Input Table' + 's' : 'Input Table'}
                  </div>
                  <div className="space-y-2">
                    {activeChallenge.sampleInput.map((tbl, i) => (
                      <DataTable key={`${tbl.name ?? 'in'}-${i}`} table={tbl} />
                    ))}
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
                    Expected Output
                  </div>
                  <DataTable table={activeChallenge.expectedOutput} />
                </div>
              </div>
            )}

            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowWalkthrough((w) => !w)}
                className="h-8 px-3 rounded-md inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer border transition-colors whitespace-nowrap shrink-0"
                style={{
                  backgroundColor: showWalkthrough
                    ? 'var(--accent-primary-tint)'
                    : 'var(--bg-card)',
                  borderColor: showWalkthrough
                    ? 'var(--accent-primary)'
                    : 'var(--border-strong)',
                  color: showWalkthrough ? 'var(--accent-primary)' : 'var(--text-primary)',
                }}
              >
                <Compass size={13} className="shrink-0" />
                <span>{showWalkthrough ? 'Hide Visual Guide' : 'Visual Guide'}</span>
              </button>

              <button
                type="button"
                onClick={() => setShowHint((h) => !h)}
                className="wb-btn-secondary h-8 px-3 inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer"
              >
                <Lightbulb size={13} />
                <span>{showHint ? 'Hide hints' : 'Hints'}</span>
              </button>

              <button
                type="button"
                onClick={() => setShowSolution((s) => !s)}
                className="h-8 px-3 rounded-md inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer border whitespace-nowrap shrink-0"
                style={{
                  backgroundColor: 'var(--accent-primary-tint)',
                  borderColor: 'transparent',
                  color: 'var(--accent-primary)',
                }}
              >
                {showSolution ? <EyeOff size={13} className="shrink-0" /> : <Eye size={13} className="shrink-0" />}
                <span>{showSolution ? 'Hide Solution' : 'Show Solution'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  if (!showNotes) {
                    setNoteDraft(progress.notes[noteKey] ?? '');
                  }
                  setShowNotes((n) => !n);
                }}
                className="h-8 px-3 rounded-md inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer border transition-colors whitespace-nowrap shrink-0"
                style={{
                  backgroundColor: showNotes ? 'var(--accent-primary-tint)' : 'var(--bg-card)',
                  borderColor: showNotes ? 'var(--accent-primary)' : 'var(--border-strong)',
                  color:
                    showNotes || Boolean(progress.notes[noteKey])
                      ? 'var(--accent-primary)'
                      : 'var(--text-primary)',
                }}
              >
                <NotebookPen size={13} className="shrink-0" />
                <span>Notes</span>
              </button>

              {acceptedCode && acceptedCode !== code && (
                <button
                  type="button"
                  onClick={() => setCode(acceptedCode)}
                  className="wb-btn-secondary h-8 px-3 inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer"
                  style={{ color: 'var(--accent-success)' }}
                >
                  <History size={13} />
                  <span>Last passed</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setCode(activeChallenge.starterCode);
                  void saveCodeDraft(course.meta.slug, activeChallenge.id, '');
                  setDraftSaved(false);
                  setRunOutcome(null);
                  setTestOutcomes(null);
                }}
                className="wb-btn-secondary h-8 px-3 inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer"
              >
                <RotateCcw size={13} />
                <span>Reset</span>
              </button>
            </div>

            {showNotes && (
              <div
                className="rounded-lg p-3 border space-y-2"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                    Personal Notes
                  </span>
                  <span style={{ color: 'var(--text-muted)' }}>Saved automatically</span>
                </div>
                <textarea
                  value={noteDraft}
                  onChange={(e) => {
                    const next = e.target.value;
                    setNoteDraft(next);
                    void saveNote(noteKey, next);
                  }}
                  rows={3}
                  placeholder="Write your approach, edge cases, or complexity notes..."
                  aria-label="Challenge personal notes"
                  className="w-full rounded-md border p-2.5 text-xs leading-relaxed resize-y"
                  style={{
                    backgroundColor: 'var(--bg-card)',
                    borderColor: 'var(--border-strong)',
                    color: 'var(--text-primary)',
                  }}
                />
              </div>
            )}

            {showWalkthrough && <ProblemWalkthrough challenge={activeChallenge} />}

            {showHint && (
              <div
                className="rounded-lg p-3.5 text-xs leading-relaxed border space-y-2"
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
                className="rounded-lg p-3.5 text-xs border space-y-2.5"
                style={{
                  backgroundColor: 'var(--bg-code)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                    Reference solution
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleCopySolution()}
                      className="wb-btn-secondary h-7 px-2.5 inline-flex items-center gap-1 text-xs font-medium cursor-pointer"
                      style={{
                        color: copiedSolution ? 'var(--accent-success)' : 'var(--text-secondary)',
                      }}
                    >
                      {copiedSolution ? <Check size={12} /> : <Copy size={12} />}
                      <span>{copiedSolution ? 'Copied' : 'Copy'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setCode(activeChallenge.solutionCode)}
                      className="h-7 px-2.5 rounded-md inline-flex items-center gap-1 text-xs font-medium cursor-pointer whitespace-nowrap shrink-0"
                      style={{
                        backgroundColor: 'var(--accent-primary-tint)',
                        color: 'var(--accent-primary)',
                      }}
                    >
                      <Check size={12} className="shrink-0" />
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
                  className="p-3 rounded-md font-mono text-xs overflow-x-auto whitespace-pre overscroll-x-contain m-0 leading-relaxed border"
                  style={{
                    backgroundColor: 'var(--bg-card)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <code>{activeChallenge.solutionCode}</code>
                </pre>
              </div>
            )}
          </div>
        )}

        {/* Vertical Split Resizer */}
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

        {/* Right Code Studio */}
        <div
          data-testid="lab-code-studio"
          className="w-full lg:w-auto flex-1 min-w-0 wb-panel overflow-hidden flex flex-col lg:self-start"
        >
          <div
            className="flex flex-wrap items-center justify-between gap-2 px-3 sm:px-3.5 py-2.5 border-b text-xs"
            style={{
              backgroundColor: 'var(--bg-subtle)',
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
                  className="wb-btn-secondary h-7 px-2.5 inline-flex items-center gap-1 text-xs font-medium cursor-pointer"
                >
                  {showProblemPanel ? <PanelLeftClose size={12} /> : <PanelLeftOpen size={12} />}
                  <span className="hidden sm:inline">
                    {showProblemPanel ? 'Hide problem' : 'Show problem'}
                  </span>
                </button>
              )}

              <span className="font-mono font-semibold" style={{ color: 'var(--text-primary)' }}>
                {fileName}
              </span>
              <span
                className="px-2 py-0.5 rounded-md text-xs font-medium"
                style={{ backgroundColor: 'var(--bg-card)', color: 'var(--text-muted)' }}
              >
                {editorLang.toUpperCase()}
              </span>
              {draftSaved && (
                <span
                  data-testid="draft-saved-badge"
                  className="text-[11px] font-medium"
                  style={{ color: 'var(--accent-success)' }}
                >
                  Saved
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {activeChallenge.sampleInput.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowSchema((s) => !s)}
                  aria-label="Toggle input schema"
                  className="h-7 px-2 sm:px-2.5 rounded-md inline-flex items-center gap-1 text-xs font-medium border cursor-pointer whitespace-nowrap shrink-0"
                  style={{
                    backgroundColor: showSchema ? 'var(--accent-primary-tint)' : 'var(--bg-card)',
                    borderColor: showSchema ? 'var(--accent-primary)' : 'var(--border-strong)',
                    color: showSchema ? 'var(--accent-primary)' : 'var(--text-secondary)',
                  }}
                >
                  <Database size={12} className="shrink-0" />
                  <span className="hidden sm:inline">Schema</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => updateLayout({ focusMode: !layout.focusMode })}
                aria-label={layout.focusMode ? 'Exit focus mode' : 'Enter focus mode'}
                className="h-7 px-2 sm:px-2.5 rounded-md inline-flex items-center gap-1 text-xs font-medium border cursor-pointer whitespace-nowrap shrink-0"
                style={{
                  backgroundColor: layout.focusMode
                    ? 'var(--accent-primary-tint)'
                    : 'var(--bg-card)',
                  borderColor: layout.focusMode
                    ? 'var(--accent-primary)'
                    : 'var(--border-strong)',
                  color: layout.focusMode ? 'var(--accent-primary)' : 'var(--text-secondary)',
                }}
              >
                {layout.focusMode ? <Minimize2 size={12} className="shrink-0" /> : <Maximize2 size={12} className="shrink-0" />}
                <span>
                  {layout.focusMode ? (
                    <>
                      Exit<span className="hidden sm:inline"> focus</span>
                    </>
                  ) : (
                    <>
                      Focus<span className="hidden sm:inline"> mode</span>
                    </>
                  )}
                </span>
              </button>

              {isCustomLayout && (
                <button
                  type="button"
                  onClick={resetLayout}
                  aria-label="Reset studio layout"
                  title="Reset studio layout"
                  className="wb-btn-secondary h-7 px-2 sm:px-2.5 inline-flex items-center gap-1 text-xs font-medium cursor-pointer"
                >
                  <RotateCcw size={11} />
                  <span className="hidden md:inline">Reset layout</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => void handleCopy()}
                className="wb-btn-secondary h-7 px-2 sm:px-2.5 inline-flex items-center gap-1 text-xs font-medium cursor-pointer"
                style={{
                  color: copied ? 'var(--accent-success)' : 'var(--text-secondary)',
                }}
              >
                {copied ? <Check size={12} /> : <Copy size={12} />}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>

              <button
                type="button"
                disabled={running}
                onClick={() => void handleRunPreview()}
                title="Run preview (Cmd/Ctrl+Enter)"
                className="wb-btn-secondary h-7 px-2.5 sm:px-3 inline-flex items-center gap-1 text-xs font-medium cursor-pointer disabled:opacity-50"
              >
                <Play size={12} />
                <span>Run</span>
              </button>

              <button
                type="button"
                disabled={running}
                onClick={() => void handleCheckTests()}
                title="Check all tests (Cmd/Ctrl+Shift+Enter)"
                className="wb-btn-primary h-7 px-2.5 sm:px-3 inline-flex items-center gap-1 text-xs font-medium cursor-pointer disabled:opacity-50"
              >
                <Check size={12} />
                <span>{running ? 'Checking...' : 'Check Tests'}</span>
              </button>

              {running && (
                <button
                  type="button"
                  onClick={handleStopExecution}
                  aria-label="Stop execution"
                  className="h-7 px-2 sm:px-2.5 rounded-md inline-flex items-center gap-1 text-xs font-medium cursor-pointer whitespace-nowrap shrink-0"
                  style={{
                    backgroundColor: 'var(--accent-error-tint)',
                    color: 'var(--accent-error)',
                  }}
                >
                  <Square size={11} className="shrink-0" />
                  <span>Stop</span>
                </button>
              )}
            </div>
          </div>

          {showSchema && activeChallenge.sampleInput.length > 0 && (
            <div
              data-testid="schema-quick-peek"
              className="flex flex-wrap items-center gap-1.5 px-3 py-2 border-b text-[11px] font-mono"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              {activeChallenge.sampleInput.map((tbl, i) => (
                <span
                  key={`${tbl.name ?? 'in'}-${i}`}
                  className="px-2 py-0.5 rounded border"
                  style={{
                    backgroundColor: 'var(--bg-card)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <strong style={{ color: 'var(--accent-primary)' }}>
                    {tbl.name ?? `input_${i + 1}`}
                  </strong>
                  ({tbl.columns.join(', ')})
                </span>
              ))}
            </div>
          )}

          <div className="border-b w-full min-w-0" style={{ borderColor: 'var(--border-subtle)' }}>
            <CodeEditor
              value={code}
              onChange={setCode}
              language={editorLang}
              theme={theme}
              ariaLabel={`${activeChallenge.title} editor`}
              height={layout.editorHeightPx}
              onRun={() => void handleRunPreview()}
              onCheckTests={() => void handleCheckTests()}
            />
          </div>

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

          <div
            className="p-4 space-y-3 overflow-y-auto tabular-nums"
            style={{
              backgroundColor: 'var(--bg-card)',
              height: `${layout.outputHeightPx}px`,
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                  Execution and test suite
                </span>
                <span
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-mono text-xs"
                  style={{
                    backgroundColor: 'var(--bg-subtle)',
                    color: 'var(--text-muted)',
                  }}
                  title="Execution guardrails keep browser runs responsive"
                >
                  <ShieldCheck size={11} />
                  <span>{EXECUTION_LIMITS.defaultTimeoutMs / 1000}s limit</span>
                </span>
                <span
                  className="px-2 py-0.5 rounded-md font-mono text-xs"
                  style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-muted)' }}
                >
                  {EXECUTION_LIMITS.maxResultRows.toLocaleString()} rows
                </span>
                <span
                  className="px-2 py-0.5 rounded-md font-mono text-xs"
                  style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-muted)' }}
                >
                  {Math.round(EXECUTION_LIMITS.maxStdoutChars / 1024)} KB output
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
                  ? `${passedCount} / ${activeChallenge.tests.length} tests passed${
                      runOutcome ? ` (${runOutcome.durationMs} ms)` : ''
                    }`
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
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md font-medium"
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

            {testOutcomes && allPassed && (
              <div
                className="rounded-md p-2.5 border flex flex-wrap items-center justify-between gap-2 text-xs"
                style={{
                  backgroundColor: 'var(--accent-success-tint)',
                  borderColor: 'color-mix(in srgb, var(--accent-success) 35%, transparent)',
                }}
              >
                <span className="inline-flex items-center gap-1.5 font-medium" style={{ color: 'var(--accent-success)' }}>
                  <Clock size={13} />
                  <span>All tests passed! Schedule next review:</span>
                </span>
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  {(
                    [
                      { rating: 'hard', label: 'Hard (1d)' },
                      { rating: 'good', label: 'Good (3d)' },
                      { rating: 'easy', label: 'Easy (7d)' },
                    ] as { rating: ReviewRating; label: string }[]
                  ).map(({ rating, label }) => {
                    const selected = reviewEntry?.rating === rating;
                    return (
                      <button
                        key={rating}
                        type="button"
                        onClick={() =>
                          void scheduleReview({
                            kind: 'challenge',
                            courseSlug: course.meta.slug,
                            itemId: activeChallenge.id,
                            title: activeChallenge.title,
                            rating,
                          })
                        }
                        className="h-6 px-2 rounded-md border font-medium cursor-pointer whitespace-nowrap shrink-0"
                        style={{
                          backgroundColor: selected ? 'var(--accent-primary)' : 'var(--bg-card)',
                          borderColor: selected ? 'var(--accent-primary)' : 'var(--border-strong)',
                          color: selected ? 'var(--accent-on-primary)' : 'var(--text-primary)',
                        }}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {testOutcomes && !allPassed && (() => {
              const firstFail = testOutcomes.find((t) => !t.passed);
              if (!firstFail) return null;
              return (
                <div className="space-y-2">
                  <div
                    className="rounded-md p-3 text-xs font-mono break-words"
                    style={{
                      backgroundColor: 'var(--accent-error-tint)',
                      color: 'var(--accent-error)',
                    }}
                  >
                    {firstFail.message}
                  </div>
                  {firstFail.diff && <TestDiffView diff={firstFail.diff} testName={firstFail.name} />}
                </div>
              );
            })()}

            {runOutcome?.error && !testOutcomes && (
              <pre
                className="rounded-md p-3 text-xs font-mono overflow-x-auto whitespace-pre-wrap break-words leading-relaxed m-0"
                style={{
                  backgroundColor: 'var(--accent-error-tint)',
                  color: 'var(--accent-error)',
                }}
              >
                {runOutcome.error}
              </pre>
            )}

            {runOutcome?.stdout && (
              <div className="space-y-1 min-w-0">
                <div className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
                  Console Output (stdout)
                </div>
                <pre
                  className="rounded-md p-3 text-xs font-mono overflow-x-auto whitespace-pre overscroll-x-contain leading-relaxed m-0 border"
                  style={{
                    backgroundColor: 'var(--bg-code)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                >
                  {runOutcome.stdout}
                </pre>
              </div>
            )}

            {runOutcome?.table && (
              <div className="space-y-1">
                <div className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
                  Result Table
                </div>
                <DataTable table={runOutcome.table} />
              </div>
            )}

            {runOutcome && runOutcome.value !== undefined && !runOutcome.table && (
              <div className="space-y-1">
                <div className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
                  Return Value
                </div>
                {editorLang === 'python' && runOutcome.value === null ? (
                  <div
                    className="rounded-md p-3 text-xs flex flex-wrap items-center gap-2 border"
                    style={{
                      backgroundColor: 'var(--bg-code)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    <code
                      className="font-mono font-semibold"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      None
                    </code>
                    <span>Function returned None. Add a return statement to output your result.</span>
                  </div>
                ) : (
                  <pre
                    className="rounded-md p-3 text-xs font-mono overflow-x-auto whitespace-pre overscroll-x-contain m-0 border"
                    style={{
                      backgroundColor: 'var(--bg-code)',
                      borderColor: 'var(--border-subtle)',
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
                className="rounded-md p-3 text-xs border"
                style={{
                  backgroundColor: 'var(--bg-code)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-secondary)',
                }}
              >
                Select <strong>Run</strong> to preview your output on the sample input, or{' '}
                <strong>Check Tests</strong> to validate against all test cases.
              </div>
            )}
          </div>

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
