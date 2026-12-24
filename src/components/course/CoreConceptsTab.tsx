import { useEffect, useMemo, useState } from 'react';
import {
  Bookmark,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Code2,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Sparkles,
} from 'lucide-react';
import type { LoadedCourse } from '../../content/loader';
import { useAppContext } from '../../context/AppContext';
import { getAiTutorAdapter } from '../../platform/ai';
import { extractLessonHeadings, MarkdownLessonRenderer } from '../MarkdownLessonRenderer';

const LEARN_SIDEBAR_STORAGE_KEY = 'de-cookbook:learn-sidebar-collapsed';

function readSidebarCollapsed(): boolean {
  try {
    return (
      typeof localStorage !== 'undefined' &&
      localStorage.getItem(LEARN_SIDEBAR_STORAGE_KEY) === 'true'
    );
  } catch {
    return false;
  }
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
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
  const { progress, setLessonReviewed, toggleBookmark, isBookmarked, recordRecentVisit } =
    useAppContext();
  const [collapsedModules, setCollapsedModules] = useState<Record<string, boolean>>({});
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(readSidebarCollapsed);
  const [lessonFilter, setLessonFilter] = useState('');
  const [activeHeadingId, setActiveHeadingId] = useState<string>('');
  const aiAvailable = getAiTutorAdapter().isAvailable();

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

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === '[' && !isTypingTarget(e.target) && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        toggleSidebar();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const orderedLessons = useMemo(
    () =>
      course.meta.modules.flatMap((mod) =>
        mod.lessons
          .map((lref) => {
            const parsed = course.lessonsByFile[lref.file];
            return parsed ? { mod, lref, parsed } : null;
          })
          .filter((x): x is NonNullable<typeof x> => x !== null),
      ),
    [course],
  );

  const currentIdx = Math.max(
    0,
    orderedLessons.findIndex((item) => item.parsed.frontmatter.id === activeLessonId),
  );
  const current = orderedLessons[currentIdx];
  const currentLessonId = current?.parsed.frontmatter.id;
  const currentLessonTitle = current?.parsed.frontmatter.title;

  useEffect(() => {
    if (!currentLessonId || !currentLessonTitle) return;
    void recordRecentVisit({
      kind: 'lesson',
      courseSlug: course.meta.slug,
      itemId: currentLessonId,
      title: currentLessonTitle,
    });
  }, [course.meta.slug, currentLessonId, currentLessonTitle, recordRecentVisit]);

  const headings = useMemo(
    () => (current ? extractLessonHeadings(current.parsed.segments).allHeadings : []),
    [current],
  );

  useEffect(() => {
    if (headings.length === 0) {
      setActiveHeadingId('');
      return;
    }
    setActiveHeadingId(headings[0]?.id ?? '');
    if (typeof IntersectionObserver === 'undefined') return;

    const elements = headings
      .map((h) => document.getElementById(h.id))
      .filter((el): el is HTMLElement => el !== null);
    if (elements.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]?.target.id) {
          setActiveHeadingId(visible[0].target.id);
        }
      },
      { rootMargin: '-96px 0px -65% 0px', threshold: 0 },
    );

    elements.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [headings, currentLessonId]);

  if (!current) {
    return (
      <div className="wb-panel p-8 text-center text-sm" style={{ color: 'var(--text-secondary)' }}>
        No lessons available for this course yet.
      </div>
    );
  }

  const isReviewed = reviewedSet.has(current.parsed.frontmatter.id);
  const bookmarked = isBookmarked('lesson', course.meta.slug, current.parsed.frontmatter.id);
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

  const handleJumpHeading = (id: string) => {
    setActiveHeadingId(id);
    const target = document.getElementById(id);
    if (target && typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const q = lessonFilter.trim().toLowerCase();

  return (
    <div className="flex flex-col lg:flex-row gap-6 items-start">
      {/* Left Curriculum Navigation Rail */}
      {!sidebarCollapsed && (
        <aside
          data-testid="learn-sidebar"
          className="w-full lg:w-[272px] shrink-0 wb-panel flex flex-col self-start lg:sticky lg:top-[108px] max-h-[calc(100vh-132px)] overflow-hidden"
        >
          <div
            className="px-3.5 py-3 border-b space-y-2.5 shrink-0"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                Curriculum
              </span>
              <div className="flex items-center gap-2">
                <span
                  className="text-xs font-mono tabular-nums"
                  style={{ color: 'var(--text-muted)' }}
                >
                  {reviewedSet.size}/{orderedLessons.length}
                </span>
                <button
                  type="button"
                  onClick={toggleSidebar}
                  aria-label="Collapse curriculum sidebar"
                  title="Collapse sidebar ([)"
                  className="wb-btn-ghost p-1 cursor-pointer"
                >
                  <PanelLeftClose size={14} />
                </button>
              </div>
            </div>

            <div
              className="h-8 px-2.5 rounded-md border flex items-center gap-2"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <Search size={13} style={{ color: 'var(--text-muted)' }} className="shrink-0" />
              <input
                type="text"
                value={lessonFilter}
                onChange={(e) => setLessonFilter(e.target.value)}
                placeholder="Filter lessons..."
                aria-label="Filter lessons"
                className="w-full bg-transparent text-xs focus:outline-none"
                style={{ color: 'var(--text-primary)' }}
              />
            </div>
          </div>

          <div className="overflow-y-auto p-2.5 space-y-3 flex-1">
            {course.meta.modules.map((mod) => {
              const matchingLessons = mod.lessons.filter((lref) => {
                const parsed = course.lessonsByFile[lref.file];
                if (!parsed) return false;
                if (!q) return true;
                return (
                  parsed.frontmatter.title.toLowerCase().includes(q) ||
                  mod.title.toLowerCase().includes(q) ||
                  parsed.frontmatter.tags.some((t) => t.toLowerCase().includes(q))
                );
              });
              if (matchingLessons.length === 0) return null;

              const isCollapsed = !q && Boolean(collapsedModules[mod.id]);
              return (
                <div key={mod.id} className="space-y-1">
                  <button
                    type="button"
                    onClick={() => toggleModule(mod.id)}
                    className="w-full px-2 py-1 flex items-start justify-between gap-2 text-left text-xs font-semibold cursor-pointer rounded-md hover:bg-[var(--bg-hover)] transition-colors"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    <span className="whitespace-normal break-words leading-snug">
                      {mod.order}. {mod.title}
                    </span>
                    <ChevronDown
                      size={14}
                      className={`shrink-0 mt-0.5 transition-transform ${
                        isCollapsed ? '-rotate-90' : ''
                      }`}
                      style={{ color: 'var(--text-muted)' }}
                    />
                  </button>
                  {!isCollapsed && (
                    <div
                      className="ml-2 pl-2 border-l space-y-0.5"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      {matchingLessons.map((lref) => {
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
                            className="w-full text-left px-2.5 py-1.5 rounded-md text-xs cursor-pointer transition-colors flex items-start justify-between gap-2 relative"
                            style={{
                              backgroundColor: active
                                ? 'var(--accent-primary-tint)'
                                : 'transparent',
                              color: active ? 'var(--accent-primary)' : 'var(--text-secondary)',
                              fontWeight: active ? 600 : 400,
                            }}
                          >
                            {active && (
                              <span
                                className="absolute -left-[9px] top-1.5 bottom-1.5 w-[2px] rounded-full"
                                style={{ backgroundColor: 'var(--accent-primary)' }}
                                aria-hidden="true"
                              />
                            )}
                            <span className="whitespace-normal break-words leading-snug flex-1">
                              {mod.order}.{parsed.frontmatter.order} {parsed.frontmatter.title}
                            </span>
                            {done && (
                              <Check
                                size={13}
                                className="shrink-0 mt-0.5"
                                style={{ color: 'var(--accent-success)' }}
                                aria-label="Reviewed"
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

      {/* Center Editorial Article */}
      <article className="flex-1 min-w-0 w-full wb-panel px-5 sm:px-8 lg:px-10 py-6 sm:py-8">
        <div className="max-w-[72ch] mx-auto space-y-5">
          <div
            className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <div className="space-y-2 min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                {sidebarCollapsed && (
                  <button
                    type="button"
                    onClick={toggleSidebar}
                    aria-label="Expand curriculum sidebar"
                    className="wb-btn-secondary h-7 px-2.5 inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer tabular-nums"
                  >
                    <PanelLeftOpen size={13} />
                    <span>
                      Curriculum ({reviewedSet.size}/{orderedLessons.length})
                    </span>
                  </button>
                )}
                <span className="font-medium" style={{ color: 'var(--accent-primary)' }}>
                  Module {current.mod.order}: {current.mod.title}
                </span>
                <span style={{ color: 'var(--border-strong)' }} aria-hidden="true">
                  /
                </span>
                <span
                  className="inline-flex items-center gap-1 tabular-nums"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <Clock size={12} />
                  {current.parsed.frontmatter.estimatedMinutes} min read
                </span>
              </div>

              <h1
                className="text-2xl sm:text-[1.75rem] font-bold tracking-tight leading-tight"
                style={{ color: 'var(--text-primary)' }}
              >
                {current.parsed.frontmatter.title}
              </h1>

              {current.parsed.frontmatter.tags.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {current.parsed.frontmatter.tags.map((tag) => (
                    <span
                      key={tag}
                      className="text-xs px-2 py-0.5 rounded-md"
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

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() =>
                  void toggleBookmark({
                    kind: 'lesson',
                    courseSlug: course.meta.slug,
                    itemId: current.parsed.frontmatter.id,
                    title: current.parsed.frontmatter.title,
                  })
                }
                aria-label={bookmarked ? 'Remove lesson bookmark' : 'Bookmark lesson'}
                title={bookmarked ? 'Saved' : 'Save for review'}
                className="wb-btn-secondary h-8 w-8 inline-flex items-center justify-center cursor-pointer"
                style={{
                  color: bookmarked ? 'var(--accent-primary)' : 'var(--text-secondary)',
                  borderColor: bookmarked ? 'var(--accent-primary)' : 'var(--border-strong)',
                  backgroundColor: bookmarked ? 'var(--accent-primary-tint)' : 'var(--bg-card)',
                }}
              >
                <Bookmark size={14} fill={bookmarked ? 'currentColor' : 'none'} />
              </button>

              <button
                type="button"
                onClick={() =>
                  void setLessonReviewed(
                    course.meta.slug,
                    current.parsed.frontmatter.id,
                    !isReviewed,
                  )
                }
                className="h-8 px-3 rounded-md inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer border transition-colors"
                style={{
                  backgroundColor: isReviewed ? 'var(--accent-success-tint)' : 'var(--bg-card)',
                  borderColor: isReviewed ? 'var(--accent-success)' : 'var(--border-strong)',
                  color: isReviewed ? 'var(--accent-success)' : 'var(--text-primary)',
                }}
              >
                <Check size={14} />
                <span>{isReviewed ? 'Reviewed' : 'Mark reviewed'}</span>
              </button>

              {aiAvailable && (
                <button
                  type="button"
                  className="wb-btn-secondary h-8 px-3 inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer"
                >
                  <Sparkles size={13} />
                  <span>Ask AI</span>
                </button>
              )}
            </div>
          </div>

          <MarkdownLessonRenderer
            segments={current.parsed.segments}
            datasets={course.datasets}
            hideInlineTocOnXl={headings.length >= 3}
          />

          {/* Lesson Footer Navigation */}
          <div
            className="flex flex-wrap items-center justify-between gap-3 pt-6 mt-8 border-t"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <button
              type="button"
              disabled={!prevLesson}
              onClick={() => prevLesson && onSelectLesson(prevLesson.parsed.frontmatter.id)}
              className="wb-btn-secondary h-9 px-3.5 inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer disabled:opacity-40"
            >
              <ChevronLeft size={14} />
              <span className="max-w-[200px] truncate">
                {prevLesson ? prevLesson.parsed.frontmatter.title : 'Start of track'}
              </span>
            </button>

            <div className="flex flex-wrap items-center gap-2">
              {linkedChallengeId && onJumpToChallenge && (
                <button
                  type="button"
                  onClick={() => onJumpToChallenge(linkedChallengeId)}
                  className="wb-btn-secondary h-9 px-3.5 inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer"
                  style={{ color: 'var(--accent-primary)' }}
                >
                  <Code2 size={14} />
                  <span>Practice in lab</span>
                </button>
              )}

              <button
                type="button"
                disabled={!nextLesson}
                onClick={() => nextLesson && onSelectLesson(nextLesson.parsed.frontmatter.id)}
                className="wb-btn-primary h-9 px-4 inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer disabled:opacity-40"
              >
                <span className="max-w-[220px] truncate">
                  {nextLesson ? nextLesson.parsed.frontmatter.title : 'Track complete'}
                </span>
                <ChevronRight size={14} />
              </button>
            </div>
          </div>
        </div>
      </article>

      {/* Right Sticky Scroll-Spy TOC Rail (Desktop xl+) */}
      {headings.length >= 3 && (
        <aside
          data-testid="lesson-toc-rail"
          aria-label="On this page"
          className="hidden xl:block w-[220px] shrink-0 self-start sticky top-[108px] max-h-[calc(100vh-132px)] overflow-y-auto"
        >
          <div className="text-xs font-semibold mb-2.5 px-2" style={{ color: 'var(--text-primary)' }}>
            On this page
          </div>
          <ul
            className="space-y-1 m-0 p-0 list-none border-l"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            {headings.map((h) => {
              const active = activeHeadingId === h.id;
              return (
                <li key={h.id}>
                  <button
                    type="button"
                    onClick={() => handleJumpHeading(h.id)}
                    className="w-full text-left pl-3 pr-2 py-1 text-xs leading-snug cursor-pointer transition-colors -ml-px border-l-2"
                    style={{
                      borderColor: active ? 'var(--accent-primary)' : 'transparent',
                      color: active ? 'var(--accent-primary)' : 'var(--text-muted)',
                      fontWeight: active ? 600 : 400,
                    }}
                  >
                    {h.label}
                  </button>
                </li>
              );
            })}
          </ul>
        </aside>
      )}
    </div>
  );
}
