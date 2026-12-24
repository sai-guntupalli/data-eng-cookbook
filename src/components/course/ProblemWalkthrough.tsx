import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  ArrowDown,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Compass,
  Lightbulb,
  Pause,
  Play,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react';
import type {
  Challenge,
  ChallengeWalkthrough,
  WalkthroughFlowNode,
  WalkthroughStep,
} from '../../content/schemas';

interface ProblemWalkthroughProps {
  challenge: Challenge;
}

function getPatternFlowNodes(pattern: string): WalkthroughFlowNode[] {
  const p = pattern.toLowerCase();
  if (p.includes('window')) {
    return [
      { label: 'Partition', detail: 'Group rows by partition key', tone: 'primary' },
      { label: 'Sort', detail: 'Order deterministically inside each group', tone: 'warning' },
      { label: 'Frame / Rank', detail: 'Evaluate row rank or rolling bounds', tone: 'default' },
      { label: 'Filter & Output', detail: 'Keep matching rows & exact columns', tone: 'success' },
    ];
  }
  if (p.includes('gap') || p.includes('session') || p.includes('interval')) {
    return [
      { label: 'Order Events', detail: 'Sort by entity + timestamp / start', tone: 'primary' },
      { label: 'Compare Previous', detail: 'Check gap or overlap against prior row', tone: 'warning' },
      { label: 'Assign Group ID', detail: 'Running sum of new-group flags', tone: 'default' },
      { label: 'Aggregate Group', detail: 'Compute start, end, count, or length', tone: 'success' },
    ];
  }
  if (p.includes('join') || p.includes('cdc') || p.includes('scd')) {
    return [
      { label: 'Normalize Keys', detail: 'Align grain & handle NULL keys', tone: 'primary' },
      { label: 'Deduplicate / Order', detail: 'Pick latest event or active version', tone: 'warning' },
      { label: 'Match / Merge', detail: 'Join sides or close prior validity window', tone: 'default' },
      { label: 'Filter Tombstones', detail: 'Drop deletes & format output grain', tone: 'success' },
    ];
  }
  if (p.includes('sliding') || p.includes('two pointer')) {
    return [
      { label: 'Init Pointers', detail: 'Start left = 0, right = 0 (or ends)', tone: 'primary' },
      { label: 'Expand Window', detail: 'Include right element & update state', tone: 'default' },
      { label: 'Shrink While Invalid', detail: 'Advance left until invariant holds', tone: 'warning' },
      { label: 'Track Best', detail: 'Record max/min valid answer in O(N)', tone: 'success' },
    ];
  }
  if (p.includes('hash') || p.includes('set')) {
    return [
      { label: 'Choose Key', detail: 'Identify lookup value or canonical signature', tone: 'primary' },
      { label: 'Single Scan', detail: 'Check seen map/set in O(1) average time', tone: 'default' },
      { label: 'Update State', detail: 'Store index, count, or first position', tone: 'warning' },
      { label: 'Emit Result', detail: 'Return match in deterministic order', tone: 'success' },
    ];
  }
  if (p.includes('binary search') || p.includes('sorting')) {
    return [
      { label: 'Check Monotonicity', detail: 'Confirm sorted order or answer predicate', tone: 'primary' },
      { label: 'Pick Midpoint', detail: 'Compute lo + (hi - lo) // 2', tone: 'default' },
      { label: 'Halve Space', detail: 'Discard impossible half on predicate', tone: 'warning' },
      { label: 'Verify Boundary', detail: 'Confirm lo/hi after loop terminates', tone: 'success' },
    ];
  }
  if (p.includes('heap') || p.includes('queue') || p.includes('stack')) {
    return [
      { label: 'Model Frontier', detail: 'Pick LIFO, FIFO, or bounded priority queue', tone: 'primary' },
      { label: 'Process Item', detail: 'Push/pop elements while preserving order', tone: 'default' },
      { label: 'Enforce Bound', detail: 'Evict stale or lowest-priority entries', tone: 'warning' },
      { label: 'Finalize Output', detail: 'Drain remaining items in target order', tone: 'success' },
    ];
  }
  if (p.includes('graph') || p.includes('tree') || p.includes('recursive')) {
    return [
      { label: 'Build Adjacency', detail: 'Map nodes, edges, or parent links', tone: 'primary' },
      { label: 'Track Visited', detail: 'Prevent cycles & repeated work', tone: 'warning' },
      { label: 'Traverse / Base', detail: 'BFS/DFS or anchor recursive base case', tone: 'default' },
      { label: 'Collect Output', detail: 'Sort deterministically before returning', tone: 'success' },
    ];
  }
  if (p.includes('dynamic') || p.includes('recursion')) {
    return [
      { label: 'Define State', detail: 'Name what dp[i] or subproblem represents', tone: 'primary' },
      { label: 'Base Cases', detail: 'Anchor empty, zero, or single-item inputs', tone: 'warning' },
      { label: 'Transition', detail: 'Express current state from smaller states', tone: 'default' },
      { label: 'Extract Answer', detail: 'Read final cell or optimize space to O(1)', tone: 'success' },
    ];
  }
  return [
    { label: 'Inspect Input', detail: 'Verify types, keys, and sample grain', tone: 'primary' },
    { label: 'Apply Rules', detail: 'Encode each business requirement cleanly', tone: 'default' },
    { label: 'Handle Edges', detail: 'Guard NULLs, ties, empty & zero inputs', tone: 'warning' },
    { label: 'Format & Sort', detail: 'Match exact output columns & ordering', tone: 'success' },
  ];
}

function extractBullets(prompt: string): string[] {
  return prompt
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('- '))
    .map((line) => line.slice(2).trim())
    .slice(0, 4);
}

function buildAutoWalkthrough(challenge: Challenge): ChallengeWalkthrough {
  const inputSummary = challenge.sampleInput
    .map((t) => `${t.name ?? 'input'} (${t.columns.length} cols, ${t.rows.length} rows)`)
    .join(' + ');

  const step1Nodes: WalkthroughFlowNode[] = [
    ...challenge.sampleInput.slice(0, 3).map((t) => ({
      label: t.name ?? 'Input',
      detail: `${t.columns.join(', ')} · ${t.rows.length} sample row${t.rows.length === 1 ? '' : 's'}`,
      tone: 'primary' as const,
    })),
    {
      label: 'Expected Output',
      detail: `${challenge.expectedOutput.columns.join(', ')} (${challenge.expectedOutput.rows.length} row${challenge.expectedOutput.rows.length === 1 ? '' : 's'})`,
      tone: 'success' as const,
    },
  ];

  const hintList =
    challenge.hints && challenge.hints.length > 0 ? challenge.hints : [challenge.hint];
  const bullets = extractBullets(challenge.prompt);
  const planNodes: WalkthroughFlowNode[] = (
    hintList.length >= 2
      ? hintList.slice(0, 4).map((h, i) => ({
          label: `Step ${i + 1}`,
          detail: h,
          tone: i === hintList.length - 1 ? ('success' as const) : ('default' as const),
        }))
      : [
          ...bullets.slice(0, 3).map((b, i) => ({
            label: `Rule ${i + 1}`,
            detail: b.replace(/`/g, ''),
            tone: 'default' as const,
          })),
          {
            label: 'Key Insight',
            detail: challenge.hint,
            tone: 'primary' as const,
          },
        ]
  ).slice(0, 4);

  const edgeNodes: WalkthroughFlowNode[] = [
    {
      label: 'Nulls & Empty',
      detail: 'Test empty tables/lists, zero values, and missing/NULL fields.',
      tone: 'warning',
    },
    {
      label: 'Ties & Boundaries',
      detail: 'Check exact equality thresholds, duplicate keys, and single-row inputs.',
      tone: 'warning',
    },
    {
      label: 'Column Order & Sort',
      detail: challenge.comparison.orderMatters
        ? 'Output row ordering IS checked strictly — sort deterministically.'
        : 'Match exact column names, types, and rounding rules.',
      tone: 'success',
    },
  ];

  const steps: WalkthroughStep[] = [
    {
      title: 'Input → Output Blueprint',
      summary: `Map ${inputSummary} into the target output shape before writing any code.`,
      visualType: 'pipeline',
      flowNodes: step1Nodes,
      keyValueState: [
        { key: 'Category', value: challenge.pattern },
        { key: 'Difficulty', value: challenge.difficulty },
        {
          key: 'Order checked',
          value: challenge.comparison.orderMatters ? 'Yes (strict)' : 'Flexible',
        },
      ],
      takeaway:
        'Lock down the exact output grain (what one output row represents) first—most bugs come from wrong grain or duplicates.',
    },
    {
      title: `${challenge.pattern} Mental Model`,
      summary: `Follow this standard execution flow for ${challenge.pattern} problems.`,
      visualType: 'pipeline',
      flowNodes: getPatternFlowNodes(challenge.pattern),
      takeaway:
        'Trace the sample input through these 4 boxes on paper first, checking intermediate state before coding.',
    },
    {
      title: 'Step-by-Step Strategy',
      summary: 'Break the requirement into small, testable building blocks.',
      visualType: 'cards',
      flowNodes: planNodes,
      takeaway:
        challenge.solutionExplanation ??
        'Build the core transformation first, run it on the visible sample, then tighten edge cases.',
    },
    {
      title: 'Edge Cases Before Submitting',
      summary: 'Hidden tests check the exact failure modes below.',
      visualType: 'cards',
      flowNodes: edgeNodes,
      keyValueState: [
        { key: 'Hidden tests', value: String(challenge.tests.filter((t) => t.isHidden).length) },
        { key: 'Float tol', value: String(challenge.comparison.floatTolerance) },
      ],
      takeaway: 'Verify every requirement bullet passes cleanly, then click Check Tests.',
    },
  ];

  return {
    mentalModel: `Visual blueprint for ${challenge.title} (${challenge.pattern}).`,
    steps,
  };
}

function getToneClasses(tone: WalkthroughFlowNode['tone']): string {
  switch (tone) {
    case 'primary':
      return 'wb-wt-node-primary';
    case 'success':
      return 'wb-wt-node-success';
    case 'warning':
      return 'wb-wt-node-warning';
    case 'danger':
      return 'wb-wt-node-danger';
    default:
      return 'wb-wt-node-default';
  }
}

function staggerStyle(idx: number): CSSProperties {
  return { '--wt-delay': `${idx * 45}ms` } as CSSProperties;
}

type WalkthroughViewMode = 'story' | 'steps';

function formatChapterNum(idx: number): string {
  return String(idx + 1).padStart(2, '0');
}

function getMaxBarValue(step: WalkthroughStep): number {
  if (!step.arrayCells || step.arrayCells.length === 0) return 1;
  const nums = step.arrayCells.map((c) => Number(c.value)).filter((n) => Number.isFinite(n));
  return Math.max(1, ...nums);
}

function renderWalkthroughStepBody(
  step: WalkthroughStep,
  idx: number,
  totalSteps: number,
) {
  const maxBarValue = getMaxBarValue(step);

  return (
    <>
      {/* Visual Proportional Vertical Bars */}
      {step.visualType === 'bars' && step.arrayCells && step.arrayCells.length > 0 && (
        <div className="overflow-x-auto pb-1">
          <div
            className="inline-flex items-end gap-1.5 min-w-fit pt-7 px-2.5 pb-2 rounded-lg border"
            style={{
              borderColor: 'var(--border-subtle)',
              backgroundColor: 'var(--bg-canvas)',
            }}
          >
            {step.arrayCells.map((cell, cIdx) => {
              const val = Math.max(0, Number(cell.value) || 0);
              const barHeightPx =
                val === 0 ? 6 : Math.max(16, Math.round((val / maxBarValue) * 84));
              const barToneClass =
                cell.state === 'active'
                  ? 'wb-wt-bar-active'
                  : cell.state === 'matched'
                    ? 'wb-wt-bar-matched'
                    : cell.state === 'window'
                      ? 'wb-wt-bar-window'
                      : cell.state === 'muted'
                        ? 'wb-wt-bar-muted'
                        : '';
              return (
                <div
                  key={`${cell.index}-${cell.value}`}
                  className="flex flex-col items-center gap-1 relative min-w-[26px]"
                >
                  {cell.pointer && (
                    <span
                      className="wb-wt-pointer absolute -top-6 px-1.5 py-0.5 rounded font-mono text-[10px] font-semibold whitespace-nowrap"
                      style={staggerStyle(cIdx)}
                    >
                      {cell.pointer}
                    </span>
                  )}
                  <span
                    className="font-mono text-[10px] tabular-nums"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    {cell.value}
                  </span>
                  <div
                    className="h-[86px] flex items-end justify-center w-6"
                    aria-label={`Index ${cell.index}, value ${cell.value}`}
                  >
                    <div
                      className={`wb-wt-bar-fill w-5 rounded-t-sm ${barToneClass}`}
                      style={{
                        height: `${barHeightPx}px`,
                        ...staggerStyle(cIdx),
                      }}
                    />
                  </div>
                  <span
                    className="font-mono text-[10px] tabular-nums"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    {cell.index}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Visual Indexed Array Cells */}
      {step.visualType !== 'bars' && step.arrayCells && step.arrayCells.length > 0 && (
        <div className="overflow-x-auto pb-1">
          <div className="inline-flex items-end gap-1.5 min-w-fit pt-7">
            {step.arrayCells.map((cell, cIdx) => (
              <div
                key={`${cell.index}-${cell.value}`}
                className="wb-wt-item flex flex-col items-center gap-1 relative min-w-[44px]"
                style={staggerStyle(cIdx)}
              >
                {cell.pointer && (
                  <span
                    className="wb-wt-pointer absolute -top-7 px-1.5 py-0.5 rounded font-mono text-[10px] font-semibold whitespace-nowrap"
                    style={staggerStyle(cIdx)}
                  >
                    {cell.pointer}
                  </span>
                )}
                <div
                  className={`wb-wt-cell wb-wt-cell-${cell.state} w-11 h-11 rounded-lg border flex items-center justify-center font-mono text-xs font-semibold tabular-nums`}
                >
                  {cell.value === null ? 'NULL' : String(cell.value)}
                </div>
                <span
                  className="font-mono text-[10px] tabular-nums"
                  style={{ color: 'var(--text-muted)' }}
                >
                  {cell.index}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Visual Table Trace */}
      {step.tableRows && step.tableRows.rows.length > 0 && (
        <div
          className="overflow-x-auto rounded-lg border"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
        >
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr
                className="border-b"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                {step.tableRows.columns.map((col) => (
                  <th
                    key={col}
                    className="px-2.5 py-1.5 font-mono font-semibold text-[11px] whitespace-nowrap"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    {col}
                  </th>
                ))}
                {step.tableRows.rows.some((r) => r.badge) && (
                  <th
                    className="px-2.5 py-1.5 font-semibold text-[11px] whitespace-nowrap"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    Note
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {step.tableRows.rows.map((row, rIdx) => (
                <tr
                  key={rIdx}
                  className={`wb-wt-item wb-wt-row-${row.state} border-b last:border-b-0`}
                  style={{ borderColor: 'var(--border-subtle)', ...staggerStyle(rIdx) }}
                >
                  {row.cells.map((val, cIdx) => (
                    <td
                      key={cIdx}
                      className="px-2.5 py-1.5 font-mono tabular-nums whitespace-nowrap"
                    >
                      {val === null ? (
                        <span style={{ color: 'var(--text-muted)' }}>NULL</span>
                      ) : (
                        String(val)
                      )}
                    </td>
                  ))}
                  {step.tableRows!.rows.some((r) => r.badge) && (
                    <td className="px-2.5 py-1.5 whitespace-nowrap">
                      {row.badge && (
                        <span
                          className={`wb-wt-badge-${row.state} px-1.5 py-0.5 rounded text-[10px] font-semibold`}
                        >
                          {row.badge}
                        </span>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Flow Pipeline or Strategy Cards */}
      {step.flowNodes && step.flowNodes.length > 0 && (
        <div
          className={
            step.visualType === 'pipeline'
              ? 'flex flex-col sm:flex-row sm:flex-wrap items-stretch gap-2'
              : 'grid grid-cols-1 sm:grid-cols-2 gap-2'
          }
        >
          {step.flowNodes.map((node, nIdx) => (
            <div
              key={`${node.label}-${nIdx}`}
              className={
                step.visualType === 'pipeline'
                  ? 'wb-wt-item flex sm:flex-1 min-w-[125px] items-center gap-2'
                  : 'wb-wt-item flex'
              }
              style={staggerStyle(nIdx)}
            >
              <div
                className={`flex-1 rounded-lg border px-3 py-2 space-y-0.5 ${getToneClasses(
                  node.tone,
                )}`}
              >
                <div className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                  {node.label}
                </div>
                {node.detail && (
                  <div
                    className="text-[11px] leading-snug"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    {node.detail}
                  </div>
                )}
              </div>
              {step.visualType === 'pipeline' && nIdx < step.flowNodes!.length - 1 && (
                <ArrowRight
                  size={13}
                  className="hidden sm:block shrink-0"
                  style={{ color: 'var(--text-muted)' }}
                  aria-hidden="true"
                />
              )}
            </div>
          ))}
        </div>
      )}

      {/* Watch Variables / State Pills */}
      {step.keyValueState && step.keyValueState.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {step.keyValueState.map((kv, kIdx) => (
            <div
              key={kv.key}
              className="wb-wt-item inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-mono"
              style={{
                borderColor: 'var(--border-subtle)',
                backgroundColor: 'var(--bg-canvas)',
                ...staggerStyle(kIdx),
              }}
            >
              <span style={{ color: 'var(--text-muted)' }}>{kv.key}:</span>
              <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                {kv.value}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Step Takeaway */}
      {step.takeaway && (
        <div
          className="wb-wt-item rounded-lg border px-3 py-2 flex items-start gap-2 text-xs leading-relaxed"
          style={{
            backgroundColor: 'var(--bg-canvas)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-secondary)',
            ...staggerStyle(3),
          }}
        >
          {idx === totalSteps - 1 ? (
            <ShieldCheck
              size={14}
              className="shrink-0 mt-0.5"
              style={{ color: 'var(--accent-success)' }}
            />
          ) : (
            <Lightbulb
              size={14}
              className="shrink-0 mt-0.5"
              style={{ color: 'var(--accent-warning)' }}
            />
          )}
          <span>{step.takeaway}</span>
        </div>
      )}
    </>
  );
}

export function ProblemWalkthrough({ challenge }: ProblemWalkthroughProps) {
  const walkthrough = useMemo(
    () => challenge.walkthrough ?? buildAutoWalkthrough(challenge),
    [challenge],
  );
  const [mode, setMode] = useState<WalkthroughViewMode>('story');
  const [stepIdx, setStepIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const beatRefs = useRef<(HTMLDivElement | null)[]>([]);

  useEffect(() => {
    setStepIdx(0);
    setPlaying(false);
    setMode('story');
  }, [challenge.id]);

  useEffect(() => {
    if (!playing) return;
    if (stepIdx >= walkthrough.steps.length - 1) {
      setPlaying(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setStepIdx((prev) => {
        if (prev + 1 >= walkthrough.steps.length) {
          setPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, 2400);
    return () => window.clearTimeout(timer);
  }, [playing, stepIdx, walkthrough.steps.length]);

  useEffect(() => {
    if (mode !== 'story' || !playing) return;
    const node = beatRefs.current[stepIdx];
    if (node && typeof node.scrollIntoView === 'function') {
      node.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [mode, playing, stepIdx]);

  const safeIdx = Math.min(stepIdx, walkthrough.steps.length - 1);
  const step = walkthrough.steps[safeIdx]!;
  const isCustom = Boolean(challenge.walkthrough);
  const progressPct = ((safeIdx + 1) / walkthrough.steps.length) * 100;

  const handleModeChange = (nextMode: WalkthroughViewMode) => {
    if (nextMode === mode) return;
    setPlaying(false);
    setMode(nextMode);
  };

  const handleTogglePlay = () => {
    if (playing) {
      setPlaying(false);
      return;
    }
    if (safeIdx >= walkthrough.steps.length - 1) {
      setStepIdx(0);
    }
    setPlaying(true);
  };

  const handleJumpToChapter = (idx: number) => {
    setPlaying(false);
    setStepIdx(idx);
    if (mode === 'story') {
      const node = beatRefs.current[idx];
      if (node && typeof node.scrollIntoView === 'function') {
        node.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    }
  };

  return (
    <section
      data-testid="problem-walkthrough"
      aria-label="Visual problem-solving guide"
      className="wb-wt-shell rounded-xl border min-w-0"
    >
      {/* Top 3px Animated Progress Bar */}
      <div className="wb-wt-progress-track" aria-hidden="true">
        <div className="wb-wt-progress-fill" style={{ width: `${progressPct}%` }} />
      </div>

      <div className="p-3.5 sm:p-4 space-y-3.5">
        {/* Header Row */}
        <div className="flex flex-col gap-2.5 min-w-0">
          <div className="flex items-start gap-2.5 min-w-0">
            <span className="wb-wt-icon w-7 h-7 rounded-lg inline-flex items-center justify-center shrink-0 mt-0.5">
              <Compass size={14} />
            </span>
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                  Visual Guide
                </span>
                <span className="wb-wt-badge-custom text-[10px] font-medium px-1.5 py-0.5 rounded">
                  {mode === 'story' ? 'Visual Story' : isCustom ? 'Interactive Trace' : 'Step-by-Step'}
                </span>
                {mode === 'story' && isCustom && (
                  <span className="wb-wt-badge-custom text-[10px] font-medium px-1.5 py-0.5 rounded">
                    Interactive Trace
                  </span>
                )}
              </div>
              <p className="text-[11px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                {walkthrough.mentalModel}
              </p>
            </div>
          </div>

          {(walkthrough.timeComplexity || walkthrough.spaceComplexity) && (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
              {walkthrough.timeComplexity && (
                <span
                  className="px-2 py-0.5 rounded border"
                  style={{
                    borderColor: 'var(--border-subtle)',
                    backgroundColor: 'var(--bg-canvas)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  Time: {walkthrough.timeComplexity}
                </span>
              )}
              {walkthrough.spaceComplexity && (
                <span
                  className="px-2 py-0.5 rounded border"
                  style={{
                    borderColor: 'var(--border-subtle)',
                    backgroundColor: 'var(--bg-canvas)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  Space: {walkthrough.spaceComplexity}
                </span>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <div className="wb-story-switch" role="group" aria-label="Walkthrough view mode">
              <button
                type="button"
                aria-pressed={mode === 'story'}
                onClick={() => handleModeChange('story')}
                className={`wb-story-switch-btn ${mode === 'story' ? 'wb-story-switch-btn-active' : ''}`}
              >
                Story
              </button>
              <button
                type="button"
                aria-pressed={mode === 'steps'}
                onClick={() => handleModeChange('steps')}
                className={`wb-story-switch-btn ${mode === 'steps' ? 'wb-story-switch-btn-active' : ''}`}
              >
                Step-by-step
              </button>
            </div>

            {mode === 'story' && (
              <button
                type="button"
                onClick={handleTogglePlay}
                className="wb-btn-secondary h-7 px-2.5 inline-flex items-center gap-1 text-xs font-medium cursor-pointer"
                aria-label={playing ? 'Pause story' : 'Play story'}
              >
                {playing ? <Pause size={12} /> : <Play size={12} />}
                <span>{playing ? 'Pause' : 'Play story'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Chapter Jump Pills / Step Tabs */}
        <div
          className="flex flex-wrap items-center gap-1.5 pt-2.5 border-t"
          style={{ borderColor: 'var(--border-subtle)' }}
          role={mode === 'steps' ? 'tablist' : 'navigation'}
          aria-label={mode === 'steps' ? 'Walkthrough steps' : 'Story chapters'}
        >
          {walkthrough.steps.map((s, idx) => {
            const active = idx === safeIdx;
            const done = idx < safeIdx;
            return (
              <button
                key={s.title}
                type="button"
                role={mode === 'steps' ? 'tab' : undefined}
                aria-selected={mode === 'steps' ? active : undefined}
                aria-current={mode === 'story' && active ? 'step' : undefined}
                onClick={() => handleJumpToChapter(idx)}
                className={`wb-wt-pill h-7 px-2.5 rounded-md text-[11px] font-medium cursor-pointer border inline-flex items-center gap-1.5 ${
                  active ? 'wb-wt-pill-active' : done ? 'wb-wt-pill-done' : 'wb-wt-pill-idle'
                }`}
              >
                <span className="font-mono tabular-nums">{formatChapterNum(idx)}</span>
                <span className="hidden sm:inline max-w-[140px] truncate">{s.title}</span>
              </button>
            );
          })}
        </div>

        {/* VIEW: CONNECTED VISUAL STORY */}
        {mode === 'story' ? (
          <div data-testid="walkthrough-story-list" className="space-y-2.5">
            {walkthrough.steps.map((s, idx) => {
              const active = idx === safeIdx;
              const done = idx < safeIdx;
              const isLast = idx === walkthrough.steps.length - 1;
              return (
                <div key={`${challenge.id}-story-${idx}`} className="flex gap-2.5 sm:gap-3">
                  {/* Left Timeline Rail (sm+) */}
                  <div
                    className="hidden sm:flex flex-col items-center shrink-0 pt-3"
                    aria-hidden="true"
                  >
                    <span
                      className={`inline-flex wb-story-node ${
                        active ? 'wb-story-node-active' : done ? 'wb-story-node-done' : ''
                      }`}
                    >
                      {formatChapterNum(idx)}
                    </span>
                    {!isLast && <div className="wb-story-rail-line" />}
                  </div>

                  {/* Chapter Card */}
                  <div className="flex-1 min-w-0 space-y-2">
                    <div
                      ref={(el) => {
                        beatRefs.current[idx] = el;
                      }}
                      onClick={() => {
                        setPlaying(false);
                        setStepIdx(idx);
                      }}
                      className={`wb-story-beat p-3 sm:p-3.5 space-y-3 cursor-pointer ${
                        active ? 'wb-story-beat-active' : ''
                      }`}
                    >
                      <div className="flex items-start gap-2 min-w-0">
                        <span
                          className={`inline-flex sm:hidden wb-story-node ${
                            active ? 'wb-story-node-active' : done ? 'wb-story-node-done' : ''
                          }`}
                          aria-hidden="true"
                        >
                          {formatChapterNum(idx)}
                        </span>
                        <div className="min-w-0 flex-1 space-y-1">
                          <h3
                            className="text-sm font-semibold"
                            style={{ color: 'var(--text-primary)' }}
                          >
                            {s.title}
                          </h3>
                          <p
                            className="text-xs leading-relaxed"
                            style={{ color: 'var(--text-secondary)' }}
                          >
                            {s.summary}
                          </p>
                        </div>
                      </div>

                      <div className="space-y-3 min-w-0">
                        {renderWalkthroughStepBody(s, idx, walkthrough.steps.length)}
                      </div>
                    </div>

                    {!isLast && (
                      <div className="flex justify-center sm:hidden" aria-hidden="true">
                        <span className="wb-story-connector">
                          <ArrowDown size={12} />
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          /* VIEW: FOCUSED STEP-BY-STEP STAGE */
          <div key={`${challenge.id}-${safeIdx}`} className="wb-wt-stage space-y-3">
            <div className="space-y-1">
              <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                Step {safeIdx + 1}: {step.title}
              </h3>
              <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                {step.summary}
              </p>
            </div>
            {renderWalkthroughStepBody(step, safeIdx, walkthrough.steps.length)}
          </div>
        )}

        {/* Footer Playback & Prev / Next Controls */}
        <div
          className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          {mode === 'story' ? (
            <>
              <span
                className="text-[11px] font-mono tabular-nums"
                style={{ color: 'var(--text-muted)' }}
              >
                {walkthrough.steps.length}-part visual story
                {playing ? ` · Chapter ${safeIdx + 1} of ${walkthrough.steps.length}` : ''}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setStepIdx(0);
                    setPlaying(true);
                  }}
                  className="wb-btn-secondary h-7 px-2.5 inline-flex items-center gap-1 text-xs font-medium cursor-pointer"
                >
                  <RotateCcw size={11} />
                  <span>Replay story</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleModeChange('steps')}
                  className="wb-btn-secondary h-7 px-2.5 inline-flex items-center gap-1 text-xs font-medium cursor-pointer"
                >
                  <span>Step-by-step mode</span>
                </button>
              </div>
            </>
          ) : (
            <>
              <span
                className="text-[11px] font-mono tabular-nums"
                style={{ color: 'var(--text-muted)' }}
              >
                Step {safeIdx + 1} of {walkthrough.steps.length}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleTogglePlay}
                  className="wb-btn-secondary h-7 px-2.5 inline-flex items-center gap-1 text-xs font-medium cursor-pointer"
                  aria-label={playing ? 'Pause walkthrough' : 'Auto-play walkthrough'}
                >
                  {playing ? <Pause size={12} /> : <Play size={12} />}
                  <span>{playing ? 'Pause' : 'Play'}</span>
                </button>
                <button
                  type="button"
                  disabled={safeIdx === 0}
                  onClick={() => {
                    setPlaying(false);
                    setStepIdx((i) => Math.max(0, i - 1));
                  }}
                  className="wb-btn-secondary h-7 px-2.5 inline-flex items-center gap-1 text-xs font-medium cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <ChevronLeft size={13} />
                  <span>Prev</span>
                </button>
                <button
                  type="button"
                  disabled={safeIdx >= walkthrough.steps.length - 1}
                  onClick={() => {
                    setPlaying(false);
                    setStepIdx((i) => Math.min(walkthrough.steps.length - 1, i + 1));
                  }}
                  className="wb-btn-primary h-7 px-2.5 inline-flex items-center gap-1 text-xs font-medium cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <span>Next</span>
                  <ChevronRight size={13} />
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
