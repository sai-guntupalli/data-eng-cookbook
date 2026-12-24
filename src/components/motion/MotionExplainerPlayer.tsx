import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Film, Maximize2, Pause, Play, RotateCcw, X } from 'lucide-react';

export interface MotionScene {
  id: string;
  label: string;
  startSec: number;
  endSec: number;
  caption: string;
  codeSnippet?: string;
}

interface MotionExplainerPlayerProps {
  title: string;
  subtitle: string;
  durationSec: number;
  scenes: MotionScene[];
  renderScene: (timeSec: number) => ReactNode;
  initialTimeSec?: number;
  posterTimeSec?: number;
  badgeLabel?: string;
}

const SPEED_OPTIONS = [0.75, 1, 1.5] as const;

function formatClock(sec: number): string {
  const clamped = Math.max(0, Math.floor(sec));
  const mins = Math.floor(clamped / 60);
  const rem = clamped % 60;
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

export function MotionExplainerPlayer({
  title,
  subtitle,
  durationSec,
  scenes,
  renderScene,
  initialTimeSec,
  posterTimeSec = 2.8,
  badgeLabel = '60fps Motion Explainer',
}: MotionExplainerPlayerProps) {
  const reducedMotion =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const [timeSec, setTimeSec] = useState(() => {
    const start = initialTimeSec ?? (reducedMotion ? posterTimeSec : 0);
    return Math.min(durationSec, Math.max(0, start));
  });
  const [playing, setPlaying] = useState(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    return !reducedMotion;
  });
  const [expanded, setExpanded] = useState(false);
  const [speedIdx, setSpeedIdx] = useState(1); // 1x
  const lastFrameRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);

  const speed = SPEED_OPTIONS[speedIdx] ?? 1;

  useEffect(() => {
    if (!expanded) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpanded(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [expanded]);

  useEffect(() => {
    if (!playing) {
      lastFrameRef.current = null;
      return;
    }

    const onVisibility = () => {
      if (document.hidden) {
        setPlaying(false);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    const tick = (now: number) => {
      if (lastFrameRef.current === null) {
        lastFrameRef.current = now;
      }
      const deltaSec = Math.min(0.1, (now - lastFrameRef.current) / 1000);
      lastFrameRef.current = now;

      setTimeSec((prev) => {
        const next = prev + deltaSec * speed;
        if (next >= durationSec) {
          setPlaying(false);
          return durationSec;
        }
        return next;
      });

      rafRef.current = window.requestAnimationFrame(tick);
    };

    rafRef.current = window.requestAnimationFrame(tick);

    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      lastFrameRef.current = null;
    };
  }, [playing, speed, durationSec]);

  const activeSceneIdx = useMemo(() => {
    for (let i = scenes.length - 1; i >= 0; i -= 1) {
      if (timeSec >= scenes[i]!.startSec) return i;
    }
    return 0;
  }, [scenes, timeSec]);

  const activeScene = scenes[activeSceneIdx] ?? scenes[0]!;
  const progressPct = durationSec > 0 ? Math.min(100, (timeSec / durationSec) * 100) : 0;
  const isFinished = timeSec >= durationSec - 0.01;

  const handleTogglePlay = () => {
    if (playing) {
      setPlaying(false);
      return;
    }
    if (isFinished) {
      setTimeSec(0);
    }
    setPlaying(true);
  };

  const handleReplay = () => {
    setTimeSec(0);
    setPlaying(true);
  };

  const handleSeek = (val: number) => {
    setTimeSec(Math.min(durationSec, Math.max(0, val)));
  };

  const handleJumpScene = (scene: MotionScene) => {
    setTimeSec(scene.startSec);
    setPlaying(true);
  };

  const handleCycleSpeed = () => {
    setSpeedIdx((prev) => (prev + 1) % SPEED_OPTIONS.length);
  };

  const renderPlayerBody = (isModal: boolean) => (
    <div className={isModal ? 'p-4 sm:p-6 space-y-3.5' : 'p-3.5 sm:p-5 space-y-3.5'}>
      {/* Header */}
      <div className="flex items-start justify-between gap-2.5 min-w-0">
        <div className="flex items-start gap-2.5 min-w-0 flex-1">
          <span className="wb-wt-icon w-8 h-8 rounded-lg inline-flex items-center justify-center shrink-0 mt-0.5">
            <Film size={15} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className="text-sm font-semibold tracking-tight"
                style={{ color: 'var(--text-primary)' }}
              >
                {title}
              </span>
              <span className="wb-wt-badge-custom text-[11px] font-medium px-2 py-0.5 rounded-md">
                {badgeLabel}
              </span>
            </div>
            <p
              className="text-xs leading-relaxed mt-0.5"
              style={{ color: 'var(--text-secondary)' }}
            >
              {subtitle}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          aria-label={isModal ? 'Close expanded animation' : 'Expand animation'}
          title={isModal ? 'Close fullscreen' : 'Expand animation'}
          className="wb-btn-secondary h-8 w-8 shrink-0 inline-flex items-center justify-center cursor-pointer"
        >
          {isModal ? <X size={14} /> : <Maximize2 size={14} />}
        </button>
      </div>

      {/* Clickable Scene Chapter Pills */}
      <div
        className="flex flex-wrap items-center gap-1.5"
        role="group"
        aria-label="Animation scenes"
      >
        {scenes.map((sc, idx) => {
          const active = idx === activeSceneIdx;
          const done = idx < activeSceneIdx;
          return (
            <button
              key={sc.id}
              type="button"
              onClick={() => handleJumpScene(sc)}
              aria-current={active ? 'step' : undefined}
              className={`wb-wt-pill h-7 px-2.5 rounded-md text-[11px] font-medium cursor-pointer border inline-flex items-center gap-1.5 ${
                active ? 'wb-wt-pill-active' : done ? 'wb-wt-pill-done' : 'wb-wt-pill-idle'
              }`}
            >
              <span className="font-mono tabular-nums">{String(idx + 1).padStart(2, '0')}</span>
              <span>{sc.label}</span>
            </button>
          );
        })}
      </div>

      {/* 16:9.2 Responsive Animated SVG Stage */}
      <div
        className="relative w-full rounded-xl border overflow-hidden"
        style={{
          backgroundColor: 'var(--bg-code)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <svg
          viewBox="0 0 800 430"
          className="w-full h-auto block select-none"
          role="img"
          aria-label={`${title} — ${activeScene.label}`}
        >
          {renderScene(timeSec)}
        </svg>
      </div>

      {/* Readable HTML Code Strip (never tiny SVG text on phones) */}
      {activeScene.codeSnippet && (
        <div
          className="rounded-lg border px-3 py-2 overflow-x-auto"
          style={{
            backgroundColor: 'var(--bg-code)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <code
            className="font-mono text-[11px] sm:text-xs whitespace-pre"
            style={{ color: 'var(--text-primary)' }}
          >
            {activeScene.codeSnippet}
          </code>
        </div>
      )}

      {/* Synchronized Subtitle / Caption Bar */}
      <div
        className="rounded-lg border px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center gap-2 text-xs leading-relaxed"
        style={{
          backgroundColor: 'var(--bg-canvas)',
          borderColor: 'var(--border-subtle)',
        }}
        aria-live="polite"
      >
        <span
          className="px-2 py-0.5 rounded font-mono text-[10px] font-semibold shrink-0 self-start sm:self-center whitespace-nowrap"
          style={{
            backgroundColor: 'var(--accent-primary-tint)',
            color: 'var(--accent-primary)',
          }}
        >
          Scene {activeSceneIdx + 1}/{scenes.length} · {activeScene.label}
        </span>
        <span style={{ color: 'var(--text-primary)' }}>{activeScene.caption}</span>
      </div>

      {/* Video Controls Bar */}
      <div
        className="flex flex-wrap items-center gap-2 sm:gap-3 pt-2 border-t"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleTogglePlay}
            aria-label={playing ? 'Pause animation' : 'Play animation'}
            className="wb-btn-primary h-8 px-3 inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer"
          >
            {playing ? <Pause size={13} /> : <Play size={13} />}
            <span>{playing ? 'Pause' : isFinished ? 'Replay' : 'Play'}</span>
          </button>

          <button
            type="button"
            onClick={handleReplay}
            aria-label="Replay animation"
            title="Restart from 0:00"
            className="wb-btn-secondary h-8 w-8 inline-flex items-center justify-center cursor-pointer"
          >
            <RotateCcw size={13} />
          </button>
        </div>

        {/* Draggable Timeline Scrubber */}
        <div className="flex-1 min-w-[140px] flex items-center gap-2.5">
          <input
            type="range"
            min={0}
            max={durationSec}
            step={0.05}
            value={timeSec}
            onChange={(e) => handleSeek(Number(e.target.value))}
            aria-label="Animation timeline"
            className="w-full h-1.5 rounded-full cursor-pointer accent-[var(--accent-primary)]"
          />
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span
            className="font-mono text-[11px] tabular-nums whitespace-nowrap"
            style={{ color: 'var(--text-secondary)' }}
          >
            {formatClock(timeSec)} / {formatClock(durationSec)}
          </span>

          <button
            type="button"
            onClick={handleCycleSpeed}
            aria-label={`Playback speed ${speed}x`}
            title="Cycle playback speed"
            className="wb-btn-secondary h-7 px-2 font-mono text-[11px] font-semibold tabular-nums cursor-pointer"
          >
            {speed}x
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <>
      <figure
        data-testid="motion-explainer-player"
        aria-label={`Animated explainer: ${title}`}
        className="wb-wt-shell my-5 rounded-xl border min-w-0 overflow-hidden"
      >
        <div className="wb-wt-progress-track" aria-hidden="true">
          <div
            className="h-full"
            style={{
              width: `${progressPct}%`,
              backgroundColor: 'var(--accent-primary)',
            }}
          />
        </div>
        {renderPlayerBody(false)}
      </figure>

      {expanded && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 backdrop-blur-sm"
          style={{ backgroundColor: 'var(--bg-backdrop)' }}
          role="dialog"
          aria-modal="true"
          aria-label={`Expanded animation: ${title}`}
          onClick={() => setExpanded(false)}
        >
          <div
            className="wb-modal w-full max-w-5xl max-h-[92vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="wb-wt-progress-track" aria-hidden="true">
              <div
                className="h-full"
                style={{
                  width: `${progressPct}%`,
                  backgroundColor: 'var(--accent-primary)',
                }}
              />
            </div>
            {renderPlayerBody(true)}
          </div>
        </div>
      )}
    </>
  );
}
