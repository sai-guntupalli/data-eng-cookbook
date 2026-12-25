import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Bookmark,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Code2,
  NotebookPen,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { conceptVisualsByLessonId, type LoadedCourse } from '../../content/loader';
import { useAppContext } from '../../context/AppContext';
import { getAiTutorAdapter } from '../../platform/ai';
import { makeNoteKey } from '../../storage/localStorageStore';
import { ConceptVisualizer } from '../ConceptVisualizer';
import { getMotionExplainer } from '../motion';
import { extractLessonHeadings, MarkdownLessonRenderer } from '../MarkdownLessonRenderer';
import { formatDifficultyLabel } from './difficulty';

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
  const {
    progress,
    setLessonReviewed,
    toggleBookmark,
    isBookmarked,
    recordRecentVisit,
    saveNote,
  } = useAppContext();
  const [collapsedModules, setCollapsedModules] = useState<Record<string, boolean>>({});
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(readSidebarCollapsed);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [lessonFilter, setLessonFilter] = useState('');
  const [activeHeadingId, setActiveHeadingId] = useState<string>('');
  const [notesOpen, setNotesOpen] = useState(false);
  const [noteDraft, setNoteDraft] = useState('');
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
      } else if (e.key === 'Escape' && mobileDrawerOpen) {
        setMobileDrawerOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileDrawerOpen]);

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
  const currentModuleId = current?.mod.id;

  // Auto-expand the module containing the active lesson
  useEffect(() => {
    if (!currentModuleId) return;
    setCollapsedModules((prev) =>
      prev[currentModuleId] ? { ...prev, [currentModuleId]: false } : prev,
    );
  }, [currentModuleId]);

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

  const topLevelHeadingCount = useMemo(
    () => headings.filter((h) => h.level === 2).length,
    [headings],
  );

  // Accurate scroll-spy via passive scroll listener + rAF
  useEffect(() => {
    if (headings.length === 0) {
      setActiveHeadingId('');
      return;
    }

    let rafId = 0;
    const updateActiveHeading = () => {
      const elements = headings
        .map((h) => ({ id: h.id, el: document.getElementById(h.id) }))
        .filter((x): x is { id: string; el: HTMLElement } => x.el !== null);
      if (elements.length === 0) return;

      const activationY = 140;
      let chosen = elements[0]!.id;
      for (const item of elements) {
        if (item.el.getBoundingClientRect().top <= activationY) {
          chosen = item.id;
        } else {
          break;
        }
      }
      setActiveHeadingId(chosen);
    };

    updateActiveHeading();

    const onScroll = () => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        updateActiveHeading();
      });
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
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

  const linkedChallenges = current.parsed.frontmatter.linkedChallengeIds
    .map((cid) => course.challenges.find((ch) => ch.id === cid))
    .filter((ch): ch is NonNullable<typeof ch> => ch !== undefined);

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

  const handlePickLesson = (lessonId: string) => {
    setMobileDrawerOpen(false);
    onSelectLesson(lessonId);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const q = lessonFilter.trim().toLowerCase();

  const renderCurriculumContent = (inDrawer: boolean) => (
    <>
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
            {inDrawer ? (
              <button
                type="button"
                onClick={() => setMobileDrawerOpen(false)}
                aria-label="Close curriculum menu"
                className="wb-btn-ghost p-1 cursor-pointer"
              >
                <X size={15} />
              </button>
            ) : (
              <button
                type="button"
                onClick={toggleSidebar}
                aria-label="Collapse curriculum sidebar"
                title="Collapse sidebar ([)"
                className="wb-btn-ghost p-1 cursor-pointer"
              >
                <PanelLeftClose size={14} />
              </button>
            )}
          </div>
        </div>

        <div
          className="wb-search-field h-8 px-2.5 rounded-md border flex items-center gap-2"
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
            aria-label={inDrawer ? 'Filter lessons in drawer' : 'Filter lessons'}
            className="wb-bare-input w-full bg-transparent text-xs"
            style={{ color: 'var(--text-primary)' }}
          />
          {lessonFilter && (
            <button
              type="button"
              onClick={() => setLessonFilter('')}
              aria-label="Clear lesson filter"
              className="p-0.5 cursor-pointer"
              style={{ color: 'var(--text-muted)' }}
            >
              <X size={12} />
            </button>
          )}
        </div>
      </div>

      <div className="overflow-y-auto p-2.5 space-y-3 flex-1">
        {course.meta.modules.map((mod) => {
          const allModLessons = mod.lessons
            .map((lref) => course.lessonsByFile[lref.file])
            .filter((p): p is NonNullable<typeof p> => Boolean(p));
          const modDone = allModLessons.filter((p) => reviewedSet.has(p.frontmatter.id)).length;
          const modPct =
            allModLessons.length > 0 ? Math.round((modDone / allModLessons.length) * 100) : 0;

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
                className="w-full px-2 py-1.5 text-left cursor-pointer rounded-md hover:bg-[var(--bg-hover)] transition-colors space-y-1"
              >
                <div className="flex items-start justify-between gap-2 text-xs font-semibold">
                  <span
                    className="whitespace-normal break-words leading-snug"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    {mod.order}. {mod.title}
                  </span>
                  <div className="flex items-center gap-1 shrink-0 mt-0.5">
                    <span
                      className="font-mono text-[11px] font-normal tabular-nums"
                      style={{ color: modDone === allModLessons.length && modDone > 0 ? 'var(--accent-success)' : 'var(--text-muted)' }}
                    >
                      {modDone}/{allModLessons.length}
                    </span>
                    <ChevronDown
                      size={13}
                      className={`transition-transform ${isCollapsed ? '-rotate-90' : ''}`}
                      style={{ color: 'var(--text-muted)' }}
                    />
                  </div>
                </div>
                {modPct > 0 && (
                  <div
                    className="h-[2px] w-full rounded-full overflow-hidden"
                    style={{ backgroundColor: 'var(--border-subtle)' }}
                  >
                    <div
                      className="h-full transition-[width]"
                      style={{
                        width: `${modPct}%`,
                        backgroundColor: 'var(--accent-success)',
                      }}
                    />
                  </div>
                )}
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
                        onClick={() => handlePickLesson(lid)}
                        className="w-full text-left px-2.5 py-1.5 rounded-md text-xs cursor-pointer transition-colors flex items-start justify-between gap-2 relative"
                        style={{
                          backgroundColor: active ? 'var(--accent-primary-tint)' : 'transparent',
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
    </>
  );

  return (
    <div className="flex flex-col lg:flex-row gap-6 items-start">
      {/* Desktop Left Curriculum Rail */}
      {!sidebarCollapsed && (
        <aside
          data-testid="learn-sidebar"
          className="hidden lg:flex w-[280px] shrink-0 wb-panel flex-col self-start sticky top-[73px] max-h-[calc(100vh-93px)] overflow-hidden"
        >
          {renderCurriculumContent(false)}
        </aside>
      )}

      {/* Mobile Slide-Over Curriculum Drawer */}
      {mobileDrawerOpen && (
        <div
          className="fixed inset-0 z-50 lg:hidden flex"
          style={{ backgroundColor: 'var(--bg-backdrop)', backdropFilter: 'blur(2px)' }}
          onClick={() => setMobileDrawerOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Curriculum menu"
            onClick={(e) => e.stopPropagation()}
            className="w-[86vw] max-w-[340px] h-full flex flex-col border-r"
            style={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border-strong)',
            }}
          >
            {renderCurriculumContent(true)}
          </div>
        </div>
      )}

      {/* Center Editorial Article */}
      <article className="flex-1 min-w-0 w-full wb-panel px-4 sm:px-8 lg:px-10 py-5 sm:py-8">
        <div className="max-w-[72ch] mx-auto space-y-5">
          {/* Clean Stacked Header (Zero squeeze on mobile!) */}
          <div
            className="space-y-3 pb-5 border-b"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            {/* Row 1: Module & Read Time */}
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
              <span className="font-medium" style={{ color: 'var(--accent-primary)' }}>
                Module {current.mod.order}: {current.mod.title}
              </span>
              <span
                className="hidden sm:inline"
                style={{ color: 'var(--border-strong)' }}
                aria-hidden="true"
              >
                /
              </span>
              <span
                className="inline-flex items-center gap-1 tabular-nums whitespace-nowrap"
                style={{ color: 'var(--text-muted)' }}
              >
                <Clock size={12} />
                {current.parsed.frontmatter.estimatedMinutes} min read
              </span>
            </div>

            {/* Row 2: Full-width Lesson Heading */}
            <h1
              className="text-xl sm:text-[1.75rem] font-bold tracking-tight leading-snug"
              style={{ color: 'var(--text-primary)' }}
            >
              {current.parsed.frontmatter.title}
            </h1>

            {/* Row 3: Tags */}
            {current.parsed.frontmatter.tags.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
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

            {/* Row 4: Dedicated Single-Row Action Bar (Fits 375px–390px cleanly) */}
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 pt-1">
              <button
                type="button"
                onClick={() => setMobileDrawerOpen(true)}
                aria-label="Open curriculum menu"
                className="lg:hidden wb-btn-secondary h-8 px-2 sm:px-2.5 inline-flex items-center gap-1 text-xs font-medium cursor-pointer whitespace-nowrap tabular-nums shrink-0"
              >
                <PanelLeftOpen size={13} />
                <span className="sm:hidden">
                  Topics ({reviewedSet.size}/{orderedLessons.length})
                </span>
                <span className="hidden sm:inline">
                  Curriculum ({reviewedSet.size}/{orderedLessons.length})
                </span>
              </button>

              {sidebarCollapsed && (
                <button
                  type="button"
                  onClick={toggleSidebar}
                  aria-label="Expand curriculum sidebar"
                  className="hidden lg:inline-flex wb-btn-secondary h-8 px-2.5 items-center gap-1.5 text-xs font-medium cursor-pointer whitespace-nowrap tabular-nums"
                >
                  <PanelLeftOpen size={13} />
                  <span>
                    Curriculum ({reviewedSet.size}/{orderedLessons.length})
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() =>
                  void setLessonReviewed(
                    course.meta.slug,
                    current.parsed.frontmatter.id,
                    !isReviewed,
                  )
                }
                className="h-8 px-2 sm:px-3 rounded-md inline-flex items-center gap-1 text-xs font-medium cursor-pointer border transition-colors whitespace-nowrap shrink-0"
                style={{
                  backgroundColor: isReviewed ? 'var(--accent-success-tint)' : 'var(--bg-card)',
                  borderColor: isReviewed ? 'var(--accent-success)' : 'var(--border-strong)',
                  color: isReviewed ? 'var(--accent-success)' : 'var(--text-primary)',
                }}
              >
                <Check size={14} />
                <span className="sm:hidden">{isReviewed ? 'Reviewed' : 'Mark done'}</span>
                <span className="hidden sm:inline">{isReviewed ? 'Reviewed' : 'Mark reviewed'}</span>
              </button>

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
                className="h-8 w-8 px-0 sm:w-auto sm:px-2.5 rounded-md inline-flex items-center justify-center gap-1.5 text-xs font-medium border cursor-pointer transition-colors whitespace-nowrap shrink-0"
                style={{
                  color: bookmarked ? 'var(--accent-primary)' : 'var(--text-secondary)',
                  borderColor: bookmarked ? 'var(--accent-primary)' : 'var(--border-strong)',
                  backgroundColor: bookmarked ? 'var(--accent-primary-tint)' : 'var(--bg-card)',
                }}
              >
                <Bookmark size={13} fill={bookmarked ? 'currentColor' : 'none'} />
                <span className="hidden sm:inline">{bookmarked ? 'Saved' : 'Save'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const key = makeNoteKey(
                    'lesson',
                    course.meta.slug,
                    current.parsed.frontmatter.id,
                  );
                  if (!notesOpen) {
                    setNoteDraft(progress.notes[key] ?? '');
                  }
                  setNotesOpen((prev) => !prev);
                }}
                aria-label="Lesson notes"
                title="Personal notes"
                className="h-8 w-8 px-0 sm:w-auto sm:px-2.5 rounded-md inline-flex items-center justify-center gap-1.5 text-xs font-medium border cursor-pointer transition-colors whitespace-nowrap shrink-0"
                style={{
                  color:
                    notesOpen ||
                    Boolean(
                      progress.notes[
                        makeNoteKey('lesson', course.meta.slug, current.parsed.frontmatter.id)
                      ],
                    )
                      ? 'var(--accent-primary)'
                      : 'var(--text-secondary)',
                  borderColor: notesOpen ? 'var(--accent-primary)' : 'var(--border-strong)',
                  backgroundColor: notesOpen ? 'var(--accent-primary-tint)' : 'var(--bg-card)',
                }}
              >
                <NotebookPen size={13} />
                <span className="hidden sm:inline">Notes</span>
              </button>

              {aiAvailable && (
                <button
                  type="button"
                  className="wb-btn-secondary h-8 px-3 inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer whitespace-nowrap"
                >
                  <Sparkles size={13} />
                  <span>Ask AI</span>
                </button>
              )}
            </div>

            {notesOpen && (
              <div
                className="mt-2 rounded-lg border p-3 space-y-2"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <div className="flex items-center justify-between gap-2 text-xs">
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
                    void saveNote(
                      makeNoteKey('lesson', course.meta.slug, current.parsed.frontmatter.id),
                      next,
                    );
                  }}
                  rows={3}
                  placeholder="Jot down key tradeoffs, gotchas, or interview talking points..."
                  aria-label="Lesson personal notes"
                  className="w-full rounded-md border p-2.5 text-xs leading-relaxed resize-y"
                  style={{
                    backgroundColor: 'var(--bg-card)',
                    borderColor: 'var(--border-strong)',
                    color: 'var(--text-primary)',
                  }}
                />
              </div>
            )}
          </div>

          <MarkdownLessonRenderer
            segments={current.parsed.segments}
            datasets={course.datasets}
            hideInlineTocOnXl={topLevelHeadingCount >= 3}
            inlineVisual={
              current
                ? (getMotionExplainer(current.parsed.frontmatter.id) ??
                  (conceptVisualsByLessonId[current.parsed.frontmatter.id]
                    ? {
                        node: (
                          <ConceptVisualizer
                            visual={conceptVisualsByLessonId[current.parsed.frontmatter.id]!}
                          />
                        ),
                        afterHeading:
                          conceptVisualsByLessonId[current.parsed.frontmatter.id]!.anchorHeading,
                      }
                    : null))
                : null
            }
          />

          {/* Linked Practice Labs Section */}
          {linkedChallenges.length > 0 && onJumpToChallenge && (
            <section
              className="mt-8 pt-6 border-t space-y-3"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex items-center gap-2">
                <Code2 size={15} style={{ color: 'var(--accent-primary)' }} />
                <h2 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                  Practice what you learned
                </h2>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {linkedChallenges.map((ch) => (
                  <button
                    key={ch.id}
                    type="button"
                    onClick={() => onJumpToChallenge(ch.id)}
                    className="p-3 rounded-lg border text-left flex items-center justify-between gap-3 cursor-pointer transition-colors hover:bg-[var(--bg-hover)]"
                    style={{
                      backgroundColor: 'var(--bg-canvas)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    <div className="min-w-0">
                      <div
                        className="text-sm font-medium truncate"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        {ch.title}
                      </div>
                      <div className="text-xs flex items-center gap-2 mt-0.5">
                        <span
                          className="font-medium"
                          style={{
                            color:
                              ch.difficulty === 'Easy'
                                ? 'var(--accent-success)'
                                : ch.difficulty === 'Hard'
                                  ? 'var(--accent-error)'
                                  : 'var(--accent-warning)',
                          }}
                        >
                          {formatDifficultyLabel(ch.difficulty)}
                        </span>
                        <span style={{ color: 'var(--text-muted)' }}>{ch.pattern}</span>
                      </div>
                    </div>
                    <ArrowRight
                      size={14}
                      className="shrink-0"
                      style={{ color: 'var(--accent-primary)' }}
                    />
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Lesson Footer Navigation */}
          <div
            className="flex flex-wrap items-center justify-between gap-3 pt-6 mt-6 border-t"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <button
              type="button"
              disabled={!prevLesson}
              onClick={() => prevLesson && handlePickLesson(prevLesson.parsed.frontmatter.id)}
              className="wb-btn-secondary h-9 px-3.5 inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer disabled:opacity-40"
            >
              <ChevronLeft size={14} />
              <span className="max-w-[180px] sm:max-w-[240px] truncate">
                {prevLesson ? prevLesson.parsed.frontmatter.title : 'Start of track'}
              </span>
            </button>

            <button
              type="button"
              disabled={!nextLesson}
              onClick={() => nextLesson && handlePickLesson(nextLesson.parsed.frontmatter.id)}
              className="wb-btn-primary h-9 px-4 inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer disabled:opacity-40"
            >
              <span className="max-w-[180px] sm:max-w-[240px] truncate">
                {nextLesson ? nextLesson.parsed.frontmatter.title : 'Track complete'}
              </span>
              <ChevronRight size={14} />
            </button>
          </div>
        </div>
      </article>

      {/* Right Sticky Scroll-Spy TOC Rail (Desktop xl+, h2 + indented h3!) */}
      {topLevelHeadingCount >= 3 && (
        <aside
          data-testid="lesson-toc-rail"
          aria-label="On this page"
          className="hidden xl:block w-[232px] shrink-0 self-start sticky top-[73px] max-h-[calc(100vh-93px)] overflow-y-auto"
        >
          <div
            className="text-xs font-semibold mb-2.5 px-2"
            style={{ color: 'var(--text-primary)' }}
          >
            On this page
          </div>
          <ul
            className="space-y-0.5 m-0 p-0 list-none border-l"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            {headings.map((h) => {
              const active = activeHeadingId === h.id;
              return (
                <li key={h.id}>
                  <button
                    type="button"
                    onClick={() => handleJumpHeading(h.id)}
                    className={`w-full text-left pr-2 py-1 text-xs leading-snug cursor-pointer transition-colors -ml-px border-l-2 ${
                      h.level === 3 ? 'pl-5' : 'pl-3'
                    }`}
                    style={{
                      borderColor: active ? 'var(--accent-primary)' : 'transparent',
                      color: active
                        ? 'var(--accent-primary)'
                        : h.level === 3
                          ? 'var(--text-muted)'
                          : 'var(--text-secondary)',
                      fontWeight: active ? 600 : h.level === 2 ? 500 : 400,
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
