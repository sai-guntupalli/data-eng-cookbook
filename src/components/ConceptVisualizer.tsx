import { useEffect, useRef, useState, type CSSProperties } from 'react';
import {
  ArrowDown,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Layers,
  Lightbulb,
  Pause,
  Play,
  RotateCcw,
  Shuffle,
} from 'lucide-react';
import type { ConceptVisual, VisualTone } from '../content/schemas';

interface ConceptVisualizerProps {
  visual: ConceptVisual;
}

type VisualViewMode = 'story' | 'steps';

function toneClass(tone: VisualTone = 'default'): string {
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

function slotToneClass(tone: VisualTone = 'primary'): string {
  switch (tone) {
    case 'success':
      return 'wb-cv-slot-success';
    case 'warning':
      return 'wb-cv-slot-warning';
    case 'danger':
      return 'wb-cv-slot-danger';
    case 'default':
      return 'wb-cv-slot-default';
    default:
      return 'wb-cv-slot-primary';
  }
}

function barToneClass(tone: VisualTone = 'primary'): string {
  switch (tone) {
    case 'success':
      return 'wb-wt-bar-matched';
    case 'warning':
      return 'wb-cv-bar-warning';
    case 'danger':
      return 'wb-cv-bar-danger';
    case 'default':
      return '';
    default:
      return 'wb-wt-bar-active';
  }
}

function staggerStyle(idx: number): CSSProperties {
  return { '--wt-delay': `${idx * 45}ms` } as CSSProperties;
}

function formatChapterNum(idx: number): string {
  return String(idx + 1).padStart(2, '0');
}

function getMaxBarValue(step: ConceptVisual['steps'][number]): number {
  if (!step.bars || step.bars.length === 0) return 1;
  return Math.max(1, ...step.bars.map((b) => b.value));
}

function renderStepContent(step: ConceptVisual['steps'][number], maxBar: number) {
  return (
    <>
      {/* LAYOUT: CLUSTER (Coordinator + Worker Nodes with Partition/Task Slots) */}
      {step.layout === 'cluster' && step.cluster && (
        <div className="wb-cv-cluster space-y-3">
          <div
            className="wb-wt-item rounded-xl border p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 wb-wt-node-primary"
            style={staggerStyle(0)}
          >
            <div className="min-w-0">
              <div className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                {step.cluster.coordinator.label}
              </div>
              {step.cluster.coordinator.detail && (
                <div
                  className="text-[11px] leading-snug mt-0.5"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {step.cluster.coordinator.detail}
                </div>
              )}
            </div>
            {step.cluster.coordinator.badges && step.cluster.coordinator.badges.length > 0 && (
              <div className="flex flex-wrap gap-1.5 shrink-0">
                {step.cluster.coordinator.badges.map((b) => (
                  <span
                    key={b}
                    className="px-2 py-0.5 rounded-md font-mono text-[10px] font-semibold border"
                    style={{
                      backgroundColor: 'var(--bg-card)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    {b}
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="flex justify-center" aria-hidden="true">
            <div className="wb-cv-connector-v" />
          </div>

          <div
            className={`grid gap-2.5 ${
              step.cluster.workers.length >= 3
                ? 'grid-cols-1 sm:grid-cols-3'
                : step.cluster.workers.length === 2
                  ? 'grid-cols-1 sm:grid-cols-2'
                  : 'grid-cols-1'
            }`}
          >
            {step.cluster.workers.map((worker, wIdx) => (
              <div
                key={worker.label}
                className="wb-wt-item rounded-lg border p-3 space-y-2"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-subtle)',
                  ...staggerStyle(wIdx + 1),
                }}
              >
                <div>
                  <div
                    className="text-xs font-semibold"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    {worker.label}
                  </div>
                  {worker.detail && (
                    <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      {worker.detail}
                    </div>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {worker.slots.map((slot, sIdx) => (
                    <span
                      key={`${worker.label}-${slot.label}-${sIdx}`}
                      className={`wb-wt-item px-2 py-1 rounded-md font-mono text-[10px] font-semibold border ${slotToneClass(slot.tone)}`}
                      style={staggerStyle(wIdx + sIdx + 2)}
                    >
                      {slot.label}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* LAYOUT: SHUFFLE (Partitions -> Network Exchange Boundary -> Repartitioned Keys) */}
      {step.layout === 'shuffle' && step.shuffle && (
        <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_1fr] gap-3 items-stretch">
          <div className="space-y-2">
            <div
              className="text-[11px] font-semibold"
              style={{ color: 'var(--text-secondary)' }}
            >
              {step.shuffle.leftTitle}
            </div>
            {step.shuffle.leftGroups.map((grp, gIdx) => (
              <div
                key={grp.label}
                className="wb-wt-item rounded-lg border p-2.5 space-y-1.5"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-subtle)',
                  ...staggerStyle(gIdx),
                }}
              >
                <div
                  className="font-mono text-[10px] font-semibold"
                  style={{ color: 'var(--text-muted)' }}
                >
                  {grp.label}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {grp.items.map((item, iIdx) => (
                    <span
                      key={`${grp.label}-${item.label}-${iIdx}`}
                      className={`wb-cv-packet wb-cv-key-${item.keyGroup} px-2 py-0.5 rounded font-mono text-[10px] font-semibold`}
                      style={staggerStyle(gIdx + iIdx)}
                    >
                      {item.label}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>

          <div className="wb-cv-boundary rounded-lg border px-3 py-2 flex md:flex-col items-center justify-center gap-1.5 text-center">
            <Shuffle size={15} className="wb-cv-shuffle-icon" />
            <span
              className="font-mono text-[10px] font-semibold md:max-w-[84px] leading-tight"
              style={{ color: 'var(--accent-warning)' }}
            >
              {step.shuffle.boundaryLabel}
            </span>
          </div>

          <div className="space-y-2">
            <div
              className="text-[11px] font-semibold"
              style={{ color: 'var(--text-secondary)' }}
            >
              {step.shuffle.rightTitle}
            </div>
            {step.shuffle.rightGroups.map((grp, gIdx) => (
              <div
                key={grp.label}
                className="wb-wt-item rounded-lg border p-2.5 space-y-1.5"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-subtle)',
                  ...staggerStyle(gIdx + 2),
                }}
              >
                <div
                  className="font-mono text-[10px] font-semibold"
                  style={{ color: 'var(--text-muted)' }}
                >
                  {grp.label}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {grp.items.map((item, iIdx) => (
                    <span
                      key={`${grp.label}-${item.label}-${iIdx}`}
                      className={`wb-cv-packet wb-cv-packet-arrive wb-cv-key-${item.keyGroup} px-2 py-0.5 rounded font-mono text-[10px] font-semibold`}
                      style={staggerStyle(gIdx + iIdx + 2)}
                    >
                      {item.label}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* LAYOUT: PIPELINE (Connected Stage Flow Cards) */}
      {step.layout === 'pipeline' && step.nodes && (
        <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch gap-2 min-w-0">
          {step.nodes.map((node, idx) => (
            <div
              key={`${node.label}-${idx}`}
              className="wb-wt-item flex sm:flex-1 sm:basis-[155px] min-w-0 max-w-full items-center gap-2"
              style={staggerStyle(idx)}
            >
              <div
                className={`flex-1 min-w-0 rounded-lg border px-3 py-2.5 space-y-1 ${toneClass(node.tone)}`}
              >
                <div className="flex flex-wrap items-center justify-between gap-1.5 min-w-0">
                  <span
                    className="text-xs font-semibold leading-snug break-words min-w-0"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    {node.label}
                  </span>
                  {node.badge && (
                    <span
                      className="px-1.5 py-0.5 rounded font-mono text-[10px] font-semibold shrink-0"
                      style={{
                        backgroundColor: 'var(--bg-card)',
                        color: 'var(--text-secondary)',
                      }}
                    >
                      {node.badge}
                    </span>
                  )}
                </div>
                {node.detail && (
                  <div
                    className="text-[11px] leading-snug break-words"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    {node.detail}
                  </div>
                )}
              </div>
              {idx < step.nodes!.length - 1 && (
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

      {/* LAYOUT: TABLE */}
      {step.layout === 'table' && step.table && (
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
                {step.table.columns.map((col) => (
                  <th
                    key={col}
                    className="px-3 py-2 font-mono font-semibold text-[11px] whitespace-nowrap"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    {col}
                  </th>
                ))}
                {step.table.rows.some((r) => r.badge) && (
                  <th
                    className="px-3 py-2 font-semibold text-[11px] whitespace-nowrap"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    Status
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {step.table.rows.map((row, rIdx) => (
                <tr
                  key={rIdx}
                  className={`wb-wt-item wb-wt-row-${row.state} border-b last:border-b-0`}
                  style={{ borderColor: 'var(--border-subtle)', ...staggerStyle(rIdx) }}
                >
                  {row.cells.map((val, cIdx) => (
                    <td
                      key={cIdx}
                      className="px-3 py-1.5 font-mono tabular-nums whitespace-nowrap"
                    >
                      {val === null ? (
                        <span style={{ color: 'var(--text-muted)' }}>NULL</span>
                      ) : (
                        String(val)
                      )}
                    </td>
                  ))}
                  {step.table!.rows.some((r) => r.badge) && (
                    <td className="px-3 py-1.5 whitespace-nowrap">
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

      {/* LAYOUT: BARS (Animated Comparison Metrics) */}
      {step.layout === 'bars' && step.bars && (
        <div
          className="rounded-lg border p-3.5 space-y-2.5"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
        >
          {step.bars.map((bar, bIdx) => {
            const pct = Math.max(4, Math.round((bar.value / maxBar) * 100));
            return (
              <div
                key={bar.label}
                className="wb-wt-item space-y-1"
                style={staggerStyle(bIdx)}
              >
                <div className="flex items-baseline justify-between gap-2 text-xs">
                  <span className="font-medium" style={{ color: 'var(--text-primary)' }}>
                    {bar.label}
                  </span>
                  <span
                    className="font-mono text-[11px] tabular-nums shrink-0"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    {bar.displayValue ?? bar.value}
                    {bar.note ? ` (${bar.note})` : ''}
                  </span>
                </div>
                <div
                  className="h-2.5 w-full rounded-full overflow-hidden"
                  style={{ backgroundColor: 'var(--bg-subtle)' }}
                >
                  <div
                    className={`wb-cv-hbar h-full rounded-full ${barToneClass(bar.tone)}`}
                    style={{ width: `${pct}%`, ...staggerStyle(bIdx) }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* LAYOUT: LANES (Parallel Execution / Swimlanes) */}
      {step.layout === 'lanes' && step.lanes && (
        <div className="space-y-2">
          {step.lanes.map((lane, lIdx) => (
            <div
              key={lane.label}
              className="wb-wt-item rounded-lg border p-2.5 flex flex-col sm:flex-row sm:items-center gap-2.5"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-subtle)',
                ...staggerStyle(lIdx),
              }}
            >
              <div
                className={`sm:w-32 shrink-0 text-[11px] font-semibold font-mono px-2 py-1 rounded border ${toneClass(
                  lane.tone,
                )}`}
                style={{ color: 'var(--text-primary)' }}
              >
                {lane.label}
              </div>
              <div className="flex-1 flex flex-wrap items-center gap-1.5">
                {lane.events.map((ev, eIdx) => (
                  <div
                    key={`${lane.label}-${ev.label}-${eIdx}`}
                    className="inline-flex items-center gap-1.5"
                  >
                    <span
                      className={`wb-cv-lane-chip wb-cv-lane-${ev.state} px-2 py-1 rounded-md border text-[11px]`}
                    >
                      <strong className="font-mono">{ev.label}</strong>
                      {ev.detail ? ` — ${ev.detail}` : ''}
                    </span>
                    {eIdx < lane.events.length - 1 && (
                      <ArrowRight
                        size={11}
                        style={{ color: 'var(--text-muted)' }}
                        aria-hidden="true"
                      />
                    )}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Optional Metric Pills */}
      {step.metrics && step.metrics.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {step.metrics.map((m, idx) => (
            <div
              key={m.key}
              className="wb-wt-item inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-mono"
              style={{
                borderColor: 'var(--border-subtle)',
                backgroundColor: 'var(--bg-canvas)',
                ...staggerStyle(idx),
              }}
            >
              <span className="whitespace-nowrap shrink-0" style={{ color: 'var(--text-muted)' }}>
                {m.key}:
              </span>
              <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                {m.value}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Takeaway */}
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
          <Lightbulb
            size={14}
            className="shrink-0 mt-0.5"
            style={{ color: 'var(--accent-warning)' }}
          />
          <span>{step.takeaway}</span>
        </div>
      )}
    </>
  );
}

export function ConceptVisualizer({ visual }: ConceptVisualizerProps) {
  const [mode, setMode] = useState<VisualViewMode>('story');
  const [stepIdx, setStepIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const beatRefs = useRef<(HTMLDivElement | null)[]>([]);

  useEffect(() => {
    setStepIdx(0);
    setPlaying(false);
    setMode('story');
  }, [visual.lessonId]);

  useEffect(() => {
    if (!playing) return;
    if (stepIdx >= visual.steps.length - 1) {
      setPlaying(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setStepIdx((prev) => {
        if (prev + 1 >= visual.steps.length) {
          setPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, 2600);
    return () => window.clearTimeout(timer);
  }, [playing, stepIdx, visual.steps.length]);

  useEffect(() => {
    if (mode !== 'story' || !playing) return;
    const node = beatRefs.current[stepIdx];
    if (node && typeof node.scrollIntoView === 'function') {
      node.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [mode, playing, stepIdx]);

  const safeIdx = Math.min(stepIdx, visual.steps.length - 1);
  const activeStep = visual.steps[safeIdx]!;
  const progressPct = ((safeIdx + 1) / visual.steps.length) * 100;

  const handleModeChange = (nextMode: VisualViewMode) => {
    if (nextMode === mode) return;
    setPlaying(false);
    setMode(nextMode);
  };

  const handleTogglePlay = () => {
    if (playing) {
      setPlaying(false);
      return;
    }
    if (safeIdx >= visual.steps.length - 1) {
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
    <figure
      data-testid="concept-visualizer"
      aria-label={`Interactive diagram: ${visual.title}`}
      className="wb-wt-shell my-5 rounded-xl border min-w-0"
    >
      {/* Top 3px Animated Progress Bar */}
      <div className="wb-wt-progress-track" aria-hidden="true">
        <div className="wb-wt-progress-fill" style={{ width: `${progressPct}%` }} />
      </div>

      <div className="p-4 sm:p-5 space-y-4">
        {/* Header */}
        <div className="flex flex-col gap-3 min-w-0">
          <div className="flex items-start gap-2.5 min-w-0">
            <span className="wb-wt-icon w-8 h-8 rounded-lg inline-flex items-center justify-center shrink-0 mt-0.5">
              {activeStep.layout === 'shuffle' ? <Shuffle size={15} /> : <Layers size={15} />}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className="text-sm font-semibold tracking-tight"
                  style={{ color: 'var(--text-primary)' }}
                >
                  {visual.title}
                </span>
                <span className="wb-wt-badge-custom text-[11px] font-medium px-2 py-0.5 rounded-md">
                  {mode === 'story' ? 'Visual Story' : 'Step-by-Step'}
                </span>
              </div>
              <p
                className="text-xs leading-relaxed mt-0.5"
                style={{ color: 'var(--text-secondary)' }}
              >
                {visual.subtitle}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="wb-story-switch" role="group" aria-label="Visualization view mode">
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
          aria-label={mode === 'steps' ? 'Concept visualization steps' : 'Story chapters'}
        >
          {visual.steps.map((s, idx) => {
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
                className={`wb-wt-pill h-7 px-2.5 rounded-md text-xs font-medium cursor-pointer border inline-flex items-center gap-1.5 ${
                  active ? 'wb-wt-pill-active' : done ? 'wb-wt-pill-done' : 'wb-wt-pill-idle'
                }`}
              >
                <span className="font-mono tabular-nums">{formatChapterNum(idx)}</span>
                <span className="max-w-[170px] truncate">{s.title}</span>
              </button>
            );
          })}
        </div>

        {/* VIEW: CONNECTED VISUAL STORY */}
        {mode === 'story' ? (
          <div data-testid="concept-story-list" className="space-y-2.5">
            {visual.steps.map((s, idx) => {
              const active = idx === safeIdx;
              const done = idx < safeIdx;
              const isLast = idx === visual.steps.length - 1;
              return (
                <div key={`${visual.lessonId}-story-${idx}`} className="flex gap-3">
                  {/* Left Timeline Rail (sm+) */}
                  <div className="hidden sm:flex flex-col items-center shrink-0 pt-3.5" aria-hidden="true">
                    <span
                      className={`inline-flex wb-story-node ${
                        active ? 'wb-story-node-active' : done ? 'wb-story-node-done' : ''
                      }`}
                    >
                      {formatChapterNum(idx)}
                    </span>
                    {!isLast && <div className="wb-story-rail-line" />}
                  </div>

                  {/* Chapter Card + Down Connector */}
                  <div className="flex-1 min-w-0 space-y-2">
                    <div
                      ref={(el) => {
                        beatRefs.current[idx] = el;
                      }}
                      onClick={() => {
                        setPlaying(false);
                        setStepIdx(idx);
                      }}
                      className={`wb-story-beat p-3.5 sm:p-4 space-y-3 cursor-pointer ${
                        active ? 'wb-story-beat-active' : ''
                      }`}
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <span
                          className={`inline-flex sm:hidden wb-story-node ${
                            active ? 'wb-story-node-active' : done ? 'wb-story-node-done' : ''
                          }`}
                          aria-hidden="true"
                        >
                          {formatChapterNum(idx)}
                        </span>
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                            {s.title}
                          </div>
                          <p
                            className="text-xs sm:text-[13px] leading-relaxed"
                            style={{ color: 'var(--text-secondary)' }}
                          >
                            {s.summary}
                          </p>
                        </div>
                      </div>

                      <div className="space-y-3 min-w-0">
                        {renderStepContent(s, getMaxBarValue(s))}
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
          <div key={`${visual.lessonId}-${safeIdx}`} className="wb-wt-stage space-y-3.5">
            <div className="space-y-1">
              <div className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                {safeIdx + 1}. {activeStep.title}
              </div>
              <p
                className="text-xs sm:text-[13px] leading-relaxed"
                style={{ color: 'var(--text-secondary)' }}
              >
                {activeStep.summary}
              </p>
            </div>
            {renderStepContent(activeStep, getMaxBarValue(activeStep))}
          </div>
        )}

        {/* Footer Controls */}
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
                {visual.steps.length}-part visual story
                {playing ? ` · Chapter ${safeIdx + 1} of ${visual.steps.length}` : ''}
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
                Step {safeIdx + 1} of {visual.steps.length}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleTogglePlay}
                  className="wb-btn-secondary h-7 px-2.5 inline-flex items-center gap-1 text-xs font-medium cursor-pointer"
                  aria-label={playing ? 'Pause visualization' : 'Auto-play visualization'}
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
                  disabled={safeIdx >= visual.steps.length - 1}
                  onClick={() => {
                    setPlaying(false);
                    setStepIdx((i) => Math.min(visual.steps.length - 1, i + 1));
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
    </figure>
  );
}
