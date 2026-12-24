import { useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, BookOpen, Clock, Code2, HelpCircle, Search, Target, Timer, X } from 'lucide-react';
import { courseManifest, searchIndex, type CourseManifestItem } from '../content/loader';
import type { SearchEntry } from '../content/schemas';
import { STUDY_SPRINTS } from '../content/studySprints';
import { useAppContext } from '../context/AppContext';
import { CourseIcon } from '../components/CourseIcon';

const CATEGORY_META = [
  {
    name: 'Foundations',
    summary: 'Query languages, Python scripting, and dimensional schema design.',
  },
  {
    name: 'Processing & Streaming',
    summary: 'Distributed batch processing with Spark and real-time event streaming.',
  },
  {
    name: 'Warehouses & Lakehouse',
    summary: 'Columnar formats, open table formats, cloud warehouses, and lakehouse platforms.',
  },
  {
    name: 'Orchestration & Transform',
    summary: 'SQL transformation workflows and reliable DAG orchestration.',
  },
  {
    name: 'Developer Systems & DevOps',
    summary: 'Linux shell fundamentals, Git internals, Docker containers, and CI/CD pipelines.',
  },
  {
    name: 'Cloud & Infrastructure',
    summary: 'Cloud data platforms on AWS and declarative Infrastructure as Code with Terraform.',
  },
  {
    name: 'ML, AI & Agentic Systems',
    summary: 'Supervised ML, MLOps, LLM & RAG pipelines, and production AI agents.',
  },
  {
    name: 'Architecture & System Design',
    summary: 'End-to-end platform architecture, FinOps tradeoffs, and interview blueprints.',
  },
] as const;

const QUICK_JUMPS = [
  'Window Functions',
  'Data Skew',
  'SCD Type 2',
  'Dynamic Tables',
  'Apache Iceberg',
];

function stripInlineMarkdown(text: string): string {
  return text
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .trim();
}

function cleanModuleLabel(title: string): string {
  return title
    .replace(/\s*\([^)]*\)/g, '')
    .replace(/\s*—\s*30\+\s*\w+/i, '')
    .trim();
}

function scoreSearchEntry(entry: SearchEntry, q: string): number {
  const title = entry.title.toLowerCase();
  const course = entry.courseTitle.toLowerCase();
  const subtitle = entry.subtitle.toLowerCase();
  const tags = entry.tags.map((t) => t.toLowerCase());

  let score = 0;
  if (title === q) score += 100;
  else if (title.startsWith(q)) score += 70;
  else if (title.includes(q)) score += 45;

  if (course === q) score += 40;
  else if (course.startsWith(q)) score += 25;
  else if (course.includes(q)) score += 15;

  if (tags.some((t) => t === q)) score += 30;
  else if (tags.some((t) => t.includes(q))) score += 18;

  if (subtitle.includes(q)) score += 12;

  if (score === 0) return 0;

  if (entry.kind === 'course') score += 20;
  else if (entry.kind === 'lesson') score += 10;
  else if (entry.kind === 'challenge') score += 6;
  return score;
}

export function HomeHubPage() {
  const navigate = useNavigate();
  const { progress } = useAppContext();
  const [activeCategory, setActiveCategory] = useState<string>('All');
  const [query, setQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const courseNameBySlug = useMemo(
    () => new Map(courseManifest.map((c) => [c.slug, c.shortTitle])),
    [],
  );

  const totals = useMemo(() => {
    const lessonsTotal = courseManifest.reduce((a, c) => a + c.lessonCount, 0);
    const labsTotal = courseManifest.reduce((a, c) => a + c.challengeCount, 0);
    const drillsTotal = courseManifest.reduce((a, c) => a + c.drillCount, 0);
    const lessonsDone = courseManifest.reduce(
      (a, c) => a + (progress.reviewedLessons[c.slug]?.length ?? 0),
      0,
    );
    const labsDone = courseManifest.reduce(
      (a, c) => a + (progress.solvedChallenges[c.slug]?.length ?? 0),
      0,
    );
    const drillsDone = courseManifest.reduce(
      (a, c) => a + (progress.masteredDrills[c.slug]?.length ?? 0),
      0,
    );
    const overallTotal = lessonsTotal + labsTotal + drillsTotal;
    const overallDone = lessonsDone + labsDone + drillsDone;
    return {
      lessonsTotal,
      labsTotal,
      drillsTotal,
      lessonsDone,
      labsDone,
      drillsDone,
      overallPct: overallTotal > 0 ? Math.round((overallDone / overallTotal) * 100) : 0,
    };
  }, [progress]);

  const filteredCourses = useMemo(() => {
    if (activeCategory === 'All') return courseManifest;
    return courseManifest.filter((c) => c.category === activeCategory);
  }, [activeCategory]);

  const liveMatches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return searchIndex
      .map((entry) => ({ entry, score: scoreSearchEntry(entry, q) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 8)
      .map((x) => x.entry);
  }, [query]);

  const recentItems = progress.recentItems.slice(0, 4);

  const dueReviewItems = useMemo(() => {
    const entries = Object.values(progress.reviewQueue);
    return entries
      .sort((a, b) => new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime())
      .slice(0, 4);
  }, [progress.reviewQueue]);

  const sprintCards = useMemo(() => {
    return STUDY_SPRINTS.map((sprint) => {
      let done = 0;
      let nextItem = sprint.items[0]!;
      let foundNext = false;
      for (const item of sprint.items) {
        const isDone =
          item.kind === 'lesson'
            ? (progress.reviewedLessons[item.courseSlug] ?? []).includes(item.itemId)
            : (progress.solvedChallenges[item.courseSlug] ?? []).includes(item.itemId);
        if (isDone) {
          done += 1;
        } else if (!foundNext) {
          nextItem = item;
          foundNext = true;
        }
      }
      const nextHref =
        nextItem.kind === 'lesson'
          ? `/course/${nextItem.courseSlug}/learn/${nextItem.itemId}`
          : `/course/${nextItem.courseSlug}/lab/${nextItem.itemId}`;
      return {
        sprint,
        done,
        total: sprint.items.length,
        pct: Math.round((done / sprint.items.length) * 100),
        nextItem,
        nextHref,
      };
    });
  }, [progress.reviewedLessons, progress.solvedChallenges]);

  const getTrackStats = (c: CourseManifestItem) => {
    const reviewed = progress.reviewedLessons[c.slug]?.length ?? 0;
    const solved = progress.solvedChallenges[c.slug]?.length ?? 0;
    const mastered = progress.masteredDrills[c.slug]?.length ?? 0;
    const total = c.lessonCount + c.challengeCount + c.drillCount;
    const done = reviewed + solved + mastered;
    const pct = total > 0 ? Math.round((done / total) * 100) : 0;
    return { reviewed, solved, mastered, pct };
  };

  const renderCourseCard = (c: CourseManifestItem, isFeaturedCapstone = false) => {
    const { pct } = getTrackStats(c);
    const moduleList = c.modules ?? [];
    const maxTopics = isFeaturedCapstone ? moduleList.length : 4;
    const visibleTopics = moduleList.slice(0, maxTopics);
    const remainingCount = Math.max(0, moduleList.length - visibleTopics.length);

    if (isFeaturedCapstone) {
      return (
        <div
          key={c.slug}
          data-testid={`track-card-${c.slug}`}
          className="wb-card overflow-hidden flex flex-col"
        >
          <div className="h-[3px] w-full" style={{ backgroundColor: 'var(--bg-subtle)' }}>
            <div
              className="h-full transition-[width]"
              style={{
                width: `${pct}%`,
                backgroundColor: c.accentColor,
              }}
            />
          </div>

          <div className="p-5 sm:p-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-5 flex flex-col justify-between gap-4">
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <CourseIcon slug={c.slug} accentColor={c.accentColor} size="sm" />
                    <div className="min-w-0">
                      <div
                        className="text-xs font-mono tabular-nums"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        Track {String(c.order).padStart(2, '0')}
                      </div>
                      <Link
                        to={`/course/${c.slug}/learn`}
                        className="text-lg font-semibold leading-snug no-underline hover:underline"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        {c.title}
                      </Link>
                    </div>
                  </div>
                  <span
                    className="text-xs font-mono font-semibold px-2 py-0.5 rounded-md tabular-nums shrink-0"
                    style={{
                      backgroundColor: 'var(--bg-subtle)',
                      color: pct > 0 ? 'var(--accent-primary)' : 'var(--text-muted)',
                    }}
                  >
                    {pct}%
                  </span>
                </div>

                <p className="text-sm leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                  {c.summary}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs tabular-nums">
                <Link
                  to={`/course/${c.slug}/learn`}
                  className="wb-btn-primary h-8 px-3 inline-flex items-center gap-1.5 font-medium no-underline"
                >
                  <BookOpen size={13} />
                  <span>Learn ({c.lessonCount})</span>
                </Link>
                <Link
                  to={`/course/${c.slug}/lab`}
                  className="wb-btn-secondary h-8 px-3 inline-flex items-center gap-1.5 font-medium no-underline"
                >
                  <Code2 size={13} />
                  <span>Practice ({c.challengeCount})</span>
                </Link>
                <Link
                  to={`/course/${c.slug}/drills`}
                  className="wb-btn-secondary h-8 px-3 inline-flex items-center gap-1.5 font-medium no-underline"
                >
                  <HelpCircle size={13} />
                  <span>Interview ({c.drillCount})</span>
                </Link>
              </div>
            </div>

            <div className="lg:col-span-7 space-y-2.5">
              <div className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
                Jump directly to a module
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {visibleTopics.map((mod) => (
                  <Link
                    key={mod.id}
                    to={`/course/${c.slug}/learn/${mod.firstLessonId}`}
                    className="px-3 py-2 rounded-md border flex items-center justify-between gap-2 text-xs no-underline transition-colors hover:bg-[var(--bg-hover)]"
                    style={{
                      backgroundColor: 'var(--bg-canvas)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    <span className="truncate font-medium">
                      {mod.order}. {cleanModuleLabel(mod.title)}
                    </span>
                    <ArrowRight size={12} className="shrink-0" style={{ color: 'var(--text-muted)' }} />
                  </Link>
                ))}
              </div>
            </div>
          </div>
        </div>
      );
    }

    return (
      <div
        key={c.slug}
        data-testid={`track-card-${c.slug}`}
        className="wb-card overflow-hidden flex flex-col justify-between"
      >
        {/* Top subtle progress bar */}
        <div className="h-[3px] w-full" style={{ backgroundColor: 'var(--bg-subtle)' }}>
          <div
            className="h-full transition-[width]"
            style={{
              width: `${pct}%`,
              backgroundColor: c.accentColor,
            }}
          />
        </div>

        <div className="p-5 flex-1 flex flex-col gap-3.5">
          {/* Header Row */}
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0 flex-1">
              <CourseIcon slug={c.slug} accentColor={c.accentColor} size="sm" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-xs">
                  <span className="font-mono tabular-nums" style={{ color: 'var(--text-muted)' }}>
                    Track {String(c.order).padStart(2, '0')}
                  </span>
                </div>
                <Link
                  to={`/course/${c.slug}/learn`}
                  className="block text-base font-semibold leading-snug break-words no-underline hover:underline"
                  style={{ color: 'var(--text-primary)' }}
                >
                  {c.title}
                </Link>
              </div>
            </div>
            <span
              className="text-xs font-mono font-semibold px-2 py-0.5 rounded-md tabular-nums shrink-0"
              style={{
                backgroundColor: pct > 0 ? 'var(--accent-primary-tint)' : 'var(--bg-subtle)',
                color: pct > 0 ? 'var(--accent-primary)' : 'var(--text-muted)',
              }}
              aria-label={`${pct}% complete`}
            >
              {pct}%
            </span>
          </div>

          {/* Crisp 2-line Summary */}
          <p
            className="text-sm leading-relaxed line-clamp-2"
            style={{ color: 'var(--text-secondary)' }}
          >
            {c.summary}
          </p>

          {/* Clickable Sub-Topics */}
          {visibleTopics.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-0.5 mt-auto">
              {visibleTopics.map((mod) => (
                <Link
                  key={mod.id}
                  to={`/course/${c.slug}/learn/${mod.firstLessonId}`}
                  className="text-xs px-2 py-1 rounded-md border no-underline transition-colors hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)] max-w-full truncate"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  {cleanModuleLabel(mod.title)}
                </Link>
              ))}
              {remainingCount > 0 && (
                <Link
                  to={`/course/${c.slug}/learn`}
                  className="text-xs px-2 py-1 rounded-md no-underline font-medium tabular-nums hover:underline"
                  style={{ color: 'var(--accent-primary)' }}
                >
                  +{remainingCount} more
                </Link>
              )}
            </div>
          )}
        </div>

        {/* Direct 3-Action Entry Footer */}
        <div
          className="px-3 py-2 border-t grid grid-cols-3 gap-1 text-xs tabular-nums"
          style={{
            borderColor: 'var(--border-subtle)',
            backgroundColor: 'var(--bg-canvas)',
          }}
        >
          <Link
            to={`/course/${c.slug}/learn`}
            className="h-8 px-2 rounded-md inline-flex items-center justify-center gap-1 font-medium no-underline transition-colors hover:bg-[var(--bg-hover)] whitespace-nowrap"
            style={{ color: 'var(--accent-primary)' }}
          >
            <BookOpen size={12} className="shrink-0" />
            <span>Learn ({c.lessonCount})</span>
          </Link>
          <Link
            to={`/course/${c.slug}/lab`}
            className="h-8 px-2 rounded-md inline-flex items-center justify-center gap-1 font-medium no-underline transition-colors hover:bg-[var(--bg-hover)] whitespace-nowrap"
            style={{ color: 'var(--text-primary)' }}
          >
            <Code2 size={12} className="shrink-0" />
            <span>Lab ({c.challengeCount})</span>
          </Link>
          <Link
            to={`/course/${c.slug}/drills`}
            className="h-8 px-2 rounded-md inline-flex items-center justify-center gap-1 font-medium no-underline transition-colors hover:bg-[var(--bg-hover)] whitespace-nowrap"
            style={{ color: 'var(--text-secondary)' }}
          >
            <HelpCircle size={12} className="shrink-0" />
            <span>Q&amp;A ({c.drillCount})</span>
          </Link>
        </div>
      </div>
    );
  };

  const showGroupedSections = activeCategory === 'All';

  const getStageGridClass = (count: number): string => {
    if (count === 1) return 'grid grid-cols-1 gap-4';
    if (count === 2 || count === 4) return 'grid grid-cols-1 md:grid-cols-2 gap-4';
    return 'grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4';
  };

  return (
    <main className="flex-1">
      {/* Compact Editorial Hero */}
      <section
        className="border-b px-4 sm:px-6 pt-8 sm:pt-10 pb-7"
        style={{
          backgroundColor: 'var(--bg-card)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className="max-w-3xl mx-auto space-y-4">
          <div className="space-y-1.5 text-center">
            <h1
              className="text-2xl sm:text-4xl font-bold tracking-tight"
              style={{ color: 'var(--text-primary)' }}
            >
              Data Engineering Cookbook
            </h1>
            <p
              className="text-sm sm:text-base max-w-xl mx-auto leading-relaxed"
              style={{ color: 'var(--text-secondary)' }}
            >
              Structured A–Z guides, runnable coding labs, and interview Q&amp;As across{' '}
              {courseManifest.length} core technologies.
            </p>
          </div>

          <div className="max-w-2xl mx-auto space-y-3 relative">
            <div
              className="wb-search-field h-11 rounded-lg border px-3.5 flex items-center gap-2.5"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-strong)',
              }}
            >
              <Search size={16} style={{ color: 'var(--text-muted)' }} className="shrink-0" />
              <input
                ref={searchInputRef}
                type="text"
                value={query}
                onFocus={() => setSearchFocused(true)}
                onBlur={() => setTimeout(() => setSearchFocused(false), 160)}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search tracks, concepts, or problems..."
                aria-label="Global search"
                className="wb-bare-input w-full bg-transparent text-sm"
                style={{ color: 'var(--text-primary)' }}
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Clear search"
                  className="wb-btn-ghost p-1 cursor-pointer shrink-0"
                >
                  <X size={14} />
                </button>
              )}
            </div>

            {liveMatches.length > 0 && (searchFocused || query.trim().length > 0) && (
              <div
                className="wb-floating p-1.5 text-left max-h-80 overflow-y-auto space-y-0.5 absolute left-0 right-0 top-[48px] z-30"
                data-testid="search-results"
              >
                {liveMatches.map((entry) => {
                  const dest = entry.itemId
                    ? `/course/${entry.courseSlug}/${entry.tab}/${entry.itemId}`
                    : `/course/${entry.courseSlug}/${entry.tab}`;
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        setQuery('');
                        navigate(dest);
                      }}
                      className="w-full text-left px-3 py-2 rounded-md flex items-center justify-between gap-3 cursor-pointer transition-colors hover:bg-[var(--bg-hover)]"
                    >
                      <div className="min-w-0">
                        <div
                          className="text-sm font-medium truncate"
                          style={{ color: 'var(--text-primary)' }}
                        >
                          {stripInlineMarkdown(entry.title)}
                        </div>
                        <div
                          className="text-xs truncate"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          {entry.courseTitle} — {entry.subtitle}
                        </div>
                      </div>
                      <span
                        className="text-xs px-2 py-0.5 rounded-md shrink-0 capitalize font-medium"
                        style={{
                          backgroundColor: 'var(--bg-subtle)',
                          color: 'var(--text-secondary)',
                        }}
                      >
                        {entry.kind}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-center gap-1.5 text-xs">
              <span className="mr-0.5" style={{ color: 'var(--text-muted)' }}>
                Popular:
              </span>
              {QUICK_JUMPS.map((topic) => (
                <button
                  key={topic}
                  type="button"
                  onClick={() => {
                    setQuery(topic);
                    setSearchFocused(true);
                    searchInputRef.current?.focus();
                  }}
                  className="px-2.5 py-1 rounded-md border cursor-pointer transition-colors hover:bg-[var(--bg-hover)] whitespace-nowrap"
                  style={{
                    borderColor: 'var(--border-subtle)',
                    backgroundColor: 'var(--bg-card)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  {topic}
                </button>
              ))}
            </div>
          </div>

          {/* Compact Study Stats Strip */}
          <div
            className="pt-2 flex flex-wrap items-center justify-center gap-x-5 gap-y-1 text-xs tabular-nums"
            style={{ color: 'var(--text-muted)' }}
          >
            <span>
              <strong style={{ color: 'var(--text-primary)' }}>{totals.lessonsTotal}</strong> A–Z
              lessons
            </span>
            <span>
              <strong style={{ color: 'var(--text-primary)' }}>{totals.labsTotal}</strong> coding
              challenges
            </span>
            <span>
              <strong style={{ color: 'var(--text-primary)' }}>{totals.drillsTotal}</strong>{' '}
              interview Q&amp;As
            </span>
            {totals.overallPct > 0 && (
              <span style={{ color: 'var(--accent-primary)' }} className="font-medium">
                {totals.overallPct}% complete
              </span>
            )}
          </div>
        </div>
      </section>

      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-6 sm:py-7 space-y-7">
        {/* Resume / Continue Learning */}
        {recentItems.length > 0 && (
          <section className="space-y-2.5" aria-label="Continue learning">
            <div
              className="flex items-center gap-2 text-xs font-semibold"
              style={{ color: 'var(--text-secondary)' }}
            >
              <Clock size={14} />
              <span>Continue learning</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {recentItems.map((item) => {
                const dest =
                  item.kind === 'lesson'
                    ? `/course/${item.courseSlug}/learn/${item.itemId}`
                    : `/course/${item.courseSlug}/lab/${item.itemId}`;
                const track = courseNameBySlug.get(item.courseSlug) ?? item.courseSlug;
                return (
                  <Link
                    key={`${item.kind}:${item.courseSlug}:${item.itemId}`}
                    to={dest}
                    className="wb-card px-3.5 py-3 flex items-center gap-3 no-underline"
                  >
                    <span
                      className="w-8 h-8 rounded-md flex items-center justify-center shrink-0"
                      style={{
                        backgroundColor: 'var(--bg-subtle)',
                        color: 'var(--accent-primary)',
                      }}
                    >
                      {item.kind === 'lesson' ? <BookOpen size={15} /> : <Code2 size={15} />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div
                        className="text-sm font-medium truncate"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        {item.title}
                      </div>
                      <div className="text-xs truncate" style={{ color: 'var(--text-muted)' }}>
                        {track}
                      </div>
                    </div>
                  </Link>
                );
              })}
            </div>
          </section>
        )}

        {/* Interview Prep Hub: Due Reviews, Mock Simulator & Curated Study Sprints */}
        <section className="space-y-3" aria-label="Interview prep tools">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              className="flex items-center gap-2 text-xs font-semibold"
              style={{ color: 'var(--text-secondary)' }}
            >
              <Target size={14} style={{ color: 'var(--accent-primary)' }} />
              <span>Interview prep &amp; sprints</span>
            </div>
            <Link
              to="/mock"
              className="wb-btn-secondary h-8 px-3 inline-flex items-center gap-1.5 text-xs font-medium no-underline"
              style={{ color: 'var(--accent-primary)' }}
            >
              <Timer size={13} />
              <span>
                Timed Mock Interview
                {progress.mockHistory[0]
                  ? ` (Last: ${progress.mockHistory[0].passedQuestions}/${progress.mockHistory[0].totalQuestions})`
                  : ''}
              </span>
            </Link>
          </div>

          {dueReviewItems.length > 0 && (
            <div
              data-testid="due-review-strip"
              className="wb-panel p-3.5 flex flex-col sm:flex-row sm:items-center gap-2.5 text-xs"
            >
              <span
                className="font-semibold inline-flex items-center gap-1.5 shrink-0"
                style={{ color: 'var(--accent-warning)' }}
              >
                <Clock size={13} />
                <span>Review Queue ({dueReviewItems.length})</span>
              </span>
              <div className="flex flex-wrap gap-1.5">
                {dueReviewItems.map((entry) => {
                  const dest =
                    entry.kind === 'challenge'
                      ? `/course/${entry.courseSlug}/lab/${entry.itemId}`
                      : `/course/${entry.courseSlug}/drills`;
                  const isDue = new Date(entry.dueAt).getTime() <= Date.now();
                  return (
                    <Link
                      key={`${entry.kind}:${entry.courseSlug}:${entry.itemId}`}
                      to={dest}
                      className="px-2.5 py-1 rounded-md border no-underline inline-flex items-center gap-1.5 font-medium"
                      style={{
                        backgroundColor: isDue ? 'var(--accent-warning-tint)' : 'var(--bg-canvas)',
                        borderColor: isDue ? 'var(--accent-warning-border)' : 'var(--border-subtle)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      <span>{entry.title}</span>
                      <span
                        className="font-mono text-[10px]"
                        style={{ color: isDue ? 'var(--accent-warning)' : 'var(--text-muted)' }}
                      >
                        {isDue ? 'Due' : `${entry.intervalDays}d`}
                      </span>
                    </Link>
                  );
                })}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {sprintCards.map(({ sprint, done, total, pct, nextItem, nextHref }) => (
              <div
                key={sprint.id}
                data-testid={`sprint-card-${sprint.id}`}
                className="wb-card overflow-hidden flex flex-col justify-between"
              >
                <div className="h-[3px] w-full" style={{ backgroundColor: 'var(--bg-subtle)' }}>
                  <div
                    className="h-full transition-[width]"
                    style={{ width: `${pct}%`, backgroundColor: 'var(--accent-primary)' }}
                  />
                </div>
                <div className="p-4 flex-1 flex flex-col gap-2.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-mono" style={{ color: 'var(--text-muted)' }}>
                      {sprint.durationLabel}
                    </span>
                    <span
                      className="font-mono font-semibold tabular-nums"
                      style={{ color: done > 0 ? 'var(--accent-primary)' : 'var(--text-muted)' }}
                    >
                      {done}/{total} done
                    </span>
                  </div>
                  <div className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                    {sprint.title}
                  </div>
                  <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                    {sprint.description}
                  </p>
                  <div className="pt-1 mt-auto">
                    <Link
                      to={nextHref}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold no-underline hover:underline"
                      style={{ color: 'var(--accent-primary)' }}
                    >
                      <span>{done > 0 ? `Continue: ${nextItem.title}` : `Start: ${nextItem.title}`}</span>
                      <ArrowRight size={12} />
                    </Link>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Horizontal Swipe Stage Filter Strip on Mobile */}
        <section
          aria-label="Filter tracks by stage"
          className="flex flex-nowrap md:flex-wrap items-center gap-1.5 overflow-x-auto no-scrollbar pb-1 -mx-4 px-4 md:mx-0 md:px-0 md:pb-0"
        >
          <button
            type="button"
            onClick={() => setActiveCategory('All')}
            className={`h-8 px-3 rounded-md text-xs font-medium cursor-pointer transition-colors border whitespace-nowrap shrink-0 tabular-nums ${
              activeCategory === 'All' ? 'wb-btn-primary' : 'wb-btn-secondary'
            }`}
          >
            All ({courseManifest.length})
          </button>
          {CATEGORY_META.map((cat, idx) => {
            const active = activeCategory === cat.name;
            return (
              <button
                key={cat.name}
                type="button"
                onClick={() => setActiveCategory(cat.name)}
                className={`h-8 px-3 rounded-md text-xs font-medium cursor-pointer transition-colors border whitespace-nowrap shrink-0 ${
                  active ? 'wb-btn-primary' : 'wb-btn-secondary'
                }`}
              >
                {idx + 1}. {cat.name}
              </button>
            );
          })}
        </section>

        {/* Ordered Learning Tracks Grid */}
        {showGroupedSections ? (
          <div className="space-y-9">
            {CATEGORY_META.map((cat, idx) => {
              const items = filteredCourses.filter((c) => c.category === cat.name);
              if (items.length === 0) return null;
              const isCapstone = items.length === 1 && cat.name === 'Architecture & System Design';
              return (
                <section key={cat.name} className="space-y-4">
                  <div
                    className="flex flex-wrap items-baseline justify-between gap-2 pb-2.5 border-b"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <div className="flex items-baseline gap-2.5">
                      <span
                        className="text-xs font-mono font-semibold tabular-nums"
                        style={{ color: 'var(--accent-primary)' }}
                      >
                        Stage {idx + 1}
                      </span>
                      <h2
                        className="text-lg font-semibold tracking-tight"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        {cat.name}
                      </h2>
                    </div>
                    <p className="text-xs sm:text-sm" style={{ color: 'var(--text-secondary)' }}>
                      {cat.summary}
                    </p>
                  </div>
                  <div className={getStageGridClass(items.length)}>
                    {items.map((c) => renderCourseCard(c, isCapstone))}
                  </div>
                </section>
              );
            })}
          </div>
        ) : (
          <section className={getStageGridClass(filteredCourses.length)}>
            {filteredCourses.map((c) =>
              renderCourseCard(
                c,
                filteredCourses.length === 1 && c.category === 'Architecture & System Design',
              ),
            )}
          </section>
        )}
      </div>
    </main>
  );
}
