import { useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, BookOpen, Code2, Clock, Search, X } from 'lucide-react';
import { courseManifest, searchIndex, type CourseManifestItem } from '../content/loader';
import { useAppContext } from '../context/AppContext';
import { CourseIcon } from '../components/CourseIcon';
import { ProgressRing } from '../components/ProgressRing';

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
    name: 'Cloud, IaC & DevOps',
    summary: 'Cloud data infrastructure, Infrastructure as Code, containers, and CI/CD.',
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
  'Terraform',
];

export function HomeHubPage() {
  const navigate = useNavigate();
  const { progress } = useAppContext();
  const [activeCategory, setActiveCategory] = useState<string>('All');
  const [query, setQuery] = useState('');
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const courseNameBySlug = useMemo(
    () => new Map(courseManifest.map((c) => [c.slug, c.shortTitle])),
    [],
  );

  const filteredCourses = useMemo(() => {
    const q = query.trim().toLowerCase();
    return courseManifest.filter((c) => {
      if (activeCategory !== 'All' && c.category !== activeCategory) return false;
      if (!q) return true;
      return (
        c.title.toLowerCase().includes(q) ||
        c.summary.toLowerCase().includes(q) ||
        c.category.toLowerCase().includes(q) ||
        c.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [activeCategory, query]);

  const liveMatches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return searchIndex
      .filter(
        (item) =>
          item.title.toLowerCase().includes(q) ||
          item.subtitle.toLowerCase().includes(q) ||
          item.tags.some((t) => t.toLowerCase().includes(q)),
      )
      .slice(0, 8);
  }, [query]);

  const recentItems = progress.recentItems.slice(0, 4);

  const renderCourseCard = (c: CourseManifestItem) => {
    const total = c.lessonCount + c.challengeCount + c.drillCount;
    const done =
      (progress.reviewedLessons[c.slug]?.length ?? 0) +
      (progress.solvedChallenges[c.slug]?.length ?? 0) +
      (progress.masteredDrills[c.slug]?.length ?? 0);
    const pct = total > 0 ? Math.round((done / total) * 100) : 0;

    return (
      <Link
        key={c.slug}
        to={`/course/${c.slug}/learn`}
        className="wb-card group flex flex-col justify-between p-5 no-underline"
      >
        <div className="space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0 flex-1">
              <CourseIcon slug={c.slug} accentColor={c.accentColor} size="sm" />
              <div className="min-w-0 flex-1">
                <div
                  className="text-xs font-mono tabular-nums"
                  style={{ color: 'var(--text-muted)' }}
                >
                  Track {String(c.order).padStart(2, '0')}
                </div>
                <h2
                  className="text-base font-semibold leading-snug break-words"
                  style={{ color: 'var(--text-primary)' }}
                >
                  {c.title}
                </h2>
              </div>
            </div>
            <ProgressRing percent={pct} color={c.accentColor} size={36} strokeWidth={3} />
          </div>

          <p className="text-sm leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
            {c.summary}
          </p>
        </div>

        <div
          className="mt-4 pt-3 border-t flex items-center justify-between gap-2 text-xs tabular-nums"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <span className="truncate" style={{ color: 'var(--text-muted)' }}>
            {c.engineLabel}
          </span>
          <span
            className="inline-flex items-center gap-2 font-medium shrink-0"
            style={{ color: 'var(--accent-primary)' }}
          >
            <span>
              {c.lessonCount} lessons, {c.challengeCount} labs
            </span>
            <ArrowRight size={13} />
          </span>
        </div>
      </Link>
    );
  };

  const showGroupedSections = activeCategory === 'All' && query.trim() === '';

  return (
    <main className="flex-1">
      {/* Clean Editorial Header */}
      <section
        className="border-b px-4 sm:px-6 pt-10 pb-8"
        style={{
          backgroundColor: 'var(--bg-card)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className="max-w-4xl mx-auto space-y-5">
          <div className="space-y-2 text-center">
            <h1
              className="text-3xl sm:text-4xl font-bold tracking-tight"
              style={{ color: 'var(--text-primary)' }}
            >
              Data Engineering Cookbook
            </h1>
            <p
              className="text-sm sm:text-base max-w-2xl mx-auto leading-relaxed"
              style={{ color: 'var(--text-secondary)' }}
            >
              Learn every core data engineering technology in dependency order, practice with
              runnable coding labs, and review structured interview Q&amp;As in one workspace.
            </p>
          </div>

          <div className="max-w-2xl mx-auto space-y-3 relative">
            <div
              className="h-11 rounded-lg border px-3.5 flex items-center gap-2.5 transition-colors"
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
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search SQL, Python, PySpark, Snowflake, Iceberg, AWS, Terraform..."
                aria-label="Global search"
                className="w-full bg-transparent text-sm focus:outline-none"
                style={{ color: 'var(--text-primary)' }}
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Clear search"
                  className="wb-btn-ghost p-1 cursor-pointer"
                >
                  <X size={14} />
                </button>
              )}
            </div>

            {liveMatches.length > 0 && (
              <div
                className="wb-floating p-1.5 text-left max-h-80 overflow-y-auto space-y-0.5 absolute left-0 right-0 z-20"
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
                      onClick={() => {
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
                          {entry.title}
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
              <span className="mr-1" style={{ color: 'var(--text-muted)' }}>
                Jump to:
              </span>
              {QUICK_JUMPS.map((topic) => (
                <button
                  key={topic}
                  type="button"
                  onClick={() => setQuery(topic)}
                  className="px-2.5 py-1 rounded-md border cursor-pointer transition-colors hover:bg-[var(--bg-hover)]"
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
        </div>
      </section>

      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-7 space-y-8">
        {/* Resume / Continue Learning */}
        {recentItems.length > 0 && showGroupedSections && (
          <section className="space-y-3" aria-label="Continue learning">
            <div className="flex items-center gap-2 text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>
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
                    className="wb-card px-4 py-3 flex items-center gap-3 no-underline"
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

        {/* Ordered Stage Filter Bar */}
        <section className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setActiveCategory('All')}
            className={`h-8 px-3 rounded-md text-xs font-medium cursor-pointer transition-colors border tabular-nums ${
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
                className={`h-8 px-3 rounded-md text-xs font-medium cursor-pointer transition-colors border ${
                  active ? 'wb-btn-primary' : 'wb-btn-secondary'
                }`}
              >
                {idx + 1}. {cat.name}
              </button>
            );
          })}
        </section>

        {/* Ordered Learning Tracks Grid */}
        {filteredCourses.length === 0 ? (
          <div className="wb-panel p-10 text-center space-y-2">
            <div className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              {courseManifest.length === 0 ? 'No courses loaded yet' : 'No matching technologies'}
            </div>
            <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
              Try clearing your search or selecting All categories.
            </p>
          </div>
        ) : showGroupedSections ? (
          <div className="space-y-9">
            {CATEGORY_META.map((cat, idx) => {
              const items = filteredCourses.filter((c) => c.category === cat.name);
              if (items.length === 0) return null;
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
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    {items.map(renderCourseCard)}
                  </div>
                </section>
              );
            })}
          </div>
        ) : (
          <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredCourses.map(renderCourseCard)}
          </section>
        )}
      </div>
    </main>
  );
}
