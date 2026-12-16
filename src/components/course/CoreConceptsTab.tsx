import { useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Code2,
  PanelLeftClose,
  PanelLeftOpen,
} from 'lucide-react';
import type { LoadedCourse } from '../../content/loader';
import { useAppContext } from '../../context/AppContext';
import { MarkdownLessonRenderer } from '../MarkdownLessonRenderer';

const LEARN_SIDEBAR_STORAGE_KEY = 'de-cookbook:learn-sidebar-collapsed';

function readSidebarCollapsed(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(LEARN_SIDEBAR_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

interface CoreConceptsTabProps {
  course: LoadedCourse;
  activeLessonId?: string;
  onSelectLesson: (lessonId: string) => void;
  onJumpToChallenge?: (challengeId: string) => void;
}

export function CoreConceptsTab({
  course,
  activeLessonId,
  onSelectLesson,
  onJumpToChallenge,
}: CoreConceptsTabProps) {
  const { progress, setLessonReviewed } = useAppContext();
  const [collapsedModules, setCollapsedModules] = useState<Record<string, boolean>>({});
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(readSidebarCollapsed);
  const reviewedSet = new Set(progress.reviewedLessons[course.meta.slug] ?? []);

  const toggleSidebar = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(LEARN_SIDEBAR_STORAGE_KEY, String(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const orderedLessons = course.meta.modules.flatMap((mod) =>
    mod.lessons
      .map((lref) => {
        const parsed = course.lessonsByFile[lref.file];
        return parsed ? { mod, lref, parsed } : null;
      })
      .filter((x): x is NonNullable<typeof x> => x !== null),
  );

  const currentIdx = Math.max(
    0,
    orderedLessons.findIndex((item) => item.parsed.frontmatter.id === activeLessonId),
  );
  const current = orderedLessons[currentIdx];

  if (!current) {
    return (
      <div className="g-surface rounded-2xl p-8 text-center text-sm" style={{ color: 'var(--text-secondary)' }}>
        No lessons available for this course yet.
      </div>
    );
  }

  const isReviewed = reviewedSet.has(current.parsed.frontmatter.id);
  const prevLesson = currentIdx > 0 ? orderedLessons[currentIdx - 1] : undefined;
  const nextLesson =
    currentIdx < orderedLessons.length - 1 ? orderedLessons[currentIdx + 1] : undefined;
  const linkedChallengeId = current.parsed.frontmatter.linkedChallengeIds[0];

  const toggleModule = (moduleId: string) => {
    setCollapsedModules((prev) => ({
      ...prev,
      [moduleId]: !prev[moduleId],
    }));
  };

  return (
    <div className="flex flex-col lg:flex-row gap-5 items-start">
      {/* Left Ordered Curriculum Outline */}
      {!sidebarCollapsed && (
        <aside
          data-testid="learn-sidebar"
          className="w-full lg:w-[272px] xl:w-[288px] shrink-0 g-surface rounded-2xl p-4 space-y-4 self-start lg:sticky lg:top-28 max-h-[80vh] overflow-y-auto"
        >
          <div className="flex items-center justify-between gap-2 px-1">
            <span
              className="text-xs font-semibold uppercase tracking-wide"
              style={{ color: 'var(--text-secondary)' }}
            >
              A–Z Curriculum
            </span>
            <div className="flex items-center gap-1.5">
              <span
                className="text-xs font-mono font-semibold"
                style={{ color: 'var(--accent-primary)' }}
              >
                {reviewedSet.size}/{orderedLessons.length}
              </span>
              <button
                type="button"
                onClick={toggleSidebar}
                aria-label="Collapse curriculum sidebar"
                title="Collapse curriculum sidebar"
                className="p-1 rounded-lg border cursor-pointer transition hover:opacity-80"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-secondary)',
                }}
              >
                <PanelLeftClose size={14} />
              </button>
            </div>
          </div>

          <div className="space-y-3">
            {course.meta.modules.map((mod) => {
              const isCollapsed = Boolean(collapsedModules[mod.id]);
              return (
                <div key={mod.id} className="space-y-1.5">
                  <button
                    type="button"
                    onClick={() => toggleModule(mod.id)}
                    className="w-full px-2 py-1 flex items-start justify-between gap-2 text-left text-xs font-bold uppercase tracking-wide cursor-pointer rounded-lg hover:opacity-80"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    <span className="whitespace-normal break-words leading-snug">
                      {mod.order}. {mod.title}
                    </span>
                    <ChevronDown
                      size={14}
                      className={`shrink-0 mt-0.5 transition-transform ${isCollapsed ? '-rotate-90' : ''}`}
                    />
                  </button>
                  {!isCollapsed && (
                    <div className="space-y-1">
                      {mod.lessons.map((lref) => {
                        const parsed = course.lessonsByFile[lref.file];
                        if (!parsed) return null;
                        const lid = parsed.frontmatter.id;
                        const active = lid === current.parsed.frontmatter.id;
                        const done = reviewedSet.has(lid);
                        return (
                          <button
                            key={lid}
                            type="button"
                            onClick={() => onSelectLesson(lid)}
                            className="w-full text-left px-3 py-2 rounded-xl text-xs cursor-pointer transition flex items-start justify-between gap-2 border"
                            style={{
                              backgroundColor: active ? 'var(--accent-primary-tint)' : 'var(--bg-code)',
                              borderColor: active ? 'var(--accent-primary)' : 'var(--border-subtle)',
                              color: active ? 'var(--accent-primary)' : 'var(--text-secondary)',
                              fontWeight: active ? 600 : 400,
                            }}
                          >
                            <span className="whitespace-normal break-words leading-snug flex-1">
                              {mod.order}.{parsed.frontmatter.order} {parsed.frontmatter.title}
                            </span>
                            {done && (
                              <Check
                                size={14}
                                className="shrink-0 mt-0.5"
                                style={{ color: 'var(--accent-success)' }}
                              />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </aside>
      )}

      {/* Right Reading Canvas */}
      <article
        className={`flex-1 min-w-0 w-full g-elevated rounded-2xl p-5 sm:p-6 space-y-4 ${
          sidebarCollapsed ? 'max-w-5xl mx-auto' : ''
        }`}
      >
        <div
          className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {sidebarCollapsed && (
                <button
                  type="button"
                  onClick={toggleSidebar}
                  aria-label="Expand curriculum sidebar"
                  className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full font-medium border cursor-pointer transition"
                  style={{
                    backgroundColor: 'var(--bg-subtle)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <PanelLeftOpen size={13} />
                  <span>
                    Curriculum ({reviewedSet.size}/{orderedLessons.length})
                  </span>
                </button>
              )}
              <span
                className="px-2.5 py-0.5 rounded-full font-medium"
                style={{
                  backgroundColor: 'var(--accent-primary-tint)',
                  color: 'var(--accent-primary)',
                }}
              >
                Module {current.mod.order}: {current.mod.title}
              </span>
              <span
                className="inline-flex items-center gap-1"
                style={{ color: 'var(--text-muted)' }}
              >
                <Clock size={12} />
                {current.parsed.frontmatter.estimatedMinutes} min
              </span>
            </div>
            <h1 className="text-lg sm:text-xl font-bold" style={{ color: 'var(--text-primary)' }}>
              {current.parsed.frontmatter.title}
            </h1>
            {current.parsed.frontmatter.tags.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {current.parsed.frontmatter.tags.map((tag) => (
                  <span
                    key={tag}
                    className="text-xs px-2 py-0.5 rounded-full"
                    style={{
                      backgroundColor: 'var(--bg-subtle)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    {tag}
                  </span>
                ))}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() =>
              void setLessonReviewed(
                course.meta.slug,
                current.parsed.frontmatter.id,
                !isReviewed,
              )
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium cursor-pointer border transition"
            style={{
              backgroundColor: isReviewed ? 'var(--accent-success-tint)' : 'var(--bg-subtle)',
              borderColor: isReviewed ? 'var(--accent-success)' : 'var(--border-subtle)',
              color: isReviewed ? 'var(--accent-success)' : 'var(--text-secondary)',
            }}
          >
            <Check size={14} />
            <span>{isReviewed ? 'Reviewed' : 'Mark Reviewed'}</span>
          </button>
        </div>

        <MarkdownLessonRenderer
          segments={current.parsed.segments}
          datasets={course.datasets}
        />

        {/* Lesson Footer Navigation */}
        <div
          className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <button
            type="button"
            disabled={!prevLesson}
            onClick={() => prevLesson && onSelectLesson(prevLesson.parsed.frontmatter.id)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-medium border cursor-pointer disabled:opacity-40"
            style={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          >
            <ChevronLeft size={14} />
            <span>{prevLesson ? prevLesson.parsed.frontmatter.title : 'Start of Course'}</span>
          </button>

          <div className="flex flex-wrap items-center gap-2">
            {linkedChallengeId && onJumpToChallenge && (
              <button
                type="button"
                onClick={() => onJumpToChallenge(linkedChallengeId)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-medium border cursor-pointer"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--accent-primary)',
                }}
              >
                <Code2 size={14} />
                <span>Practice this in Lab</span>
              </button>
            )}

            <button
              type="button"
              disabled={!nextLesson}
              onClick={() => nextLesson && onSelectLesson(nextLesson.parsed.frontmatter.id)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-medium cursor-pointer disabled:opacity-40 g-pill-shadow"
              style={{
                backgroundColor: 'var(--accent-primary)',
                color: '#ffffff',
              }}
            >
              <span>{nextLesson ? `Next: ${nextLesson.parsed.frontmatter.title}` : 'Course Complete'}</span>
              <ChevronRight size={14} />
            </button>
          </div>
        </div>
      </article>
    </div>
  );
}
