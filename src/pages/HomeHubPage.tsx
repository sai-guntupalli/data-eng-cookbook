import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, BookOpen, Search, X } from 'lucide-react';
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

const QUICK_CHIPS = [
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

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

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
        className="group g-card rounded-2xl p-5 flex flex-col justify-between gap-4 no-underline"
      >
        <div className="space-y-3.5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0 flex-1">
              <CourseIcon slug={c.slug} accentColor={c.accentColor} />
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <span
                    className="px-2 py-0.5 rounded-full font-mono font-semibold"
                    style={{
                      backgroundColor: 'var(--accent-primary-tint)',
                      color: 'var(--accent-primary)',
                    }}
                  >
                    Track {String(c.order).padStart(2, '0')}
                  </span>
                  <span className="leading-tight" style={{ color: 'var(--text-secondary)' }}>
                    {c.category}
                  </span>
                </div>
                <h2
                  className="text-base font-bold leading-snug break-words"
                  style={{ color: 'var(--text-primary)' }}
                >
                  {c.title}
                </h2>
              </div>
            </div>
            <ProgressRing percent={pct} color={c.accentColor} />
          </div>

          <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
            {c.summary}
          </p>

          <div className="flex flex-wrap gap-1.5">
            {c.tags.slice(0, 4).map((tag) => (
              <span
                key={tag}
                className="text-xs px-2.5 py-0.5 rounded-full"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  color: 'var(--text-secondary)',
                }}
              >
                {tag}
              </span>
            ))}
          </div>
        </div>

        <div
          className="px-3 py-2.5 rounded-xl border flex items-center justify-between gap-2 text-xs"
          style={{
            backgroundColor: 'var(--bg-code)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div className="flex items-center gap-2 min-w-0">
            <span
              className="w-2 h-2 rounded-full shrink-0"
              style={{ backgroundColor: c.accentColor }}
            />
            <span className="font-medium" style={{ color: 'var(--text-secondary)' }}>
              {c.engineLabel}
            </span>
          </div>
          <span
            className="inline-flex items-center gap-1 font-medium shrink-0"
            style={{ color: 'var(--accent-primary)' }}
          >
            <span>
              {c.lessonCount} Lessons · {c.challengeCount} Labs
            </span>
            <ArrowRight size={12} />
          </span>
        </div>
      </Link>
    );
  };

  const showGroupedSections = activeCategory === 'All' && query.trim() === '';

  return (
    <main className="flex-1">
      {/* Clean Hero + Floating Omnibox Search */}
      <section
        className="hero-ambient border-b px-4 sm:px-6 pt-8 pb-8"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div className="max-w-4xl mx-auto text-center space-y-5">
          <div
            className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full text-xs font-medium"
            style={{
              backgroundColor: 'var(--accent-primary-tint)',
              color: 'var(--accent-primary)',
            }}
          >
            <BookOpen size={13} />
            <span>A–Z Data Engineering Handbook · Interactive Labs · Interview Prep</span>
          </div>

          <div className="space-y-2">
            <h1
              className="text-2xl sm:text-3xl font-bold tracking-tight"
              style={{ color: 'var(--text-primary)' }}
            >
              Data Engineering Cookbook
            </h1>
            <p
              className="text-xs sm:text-sm max-w-2xl mx-auto leading-relaxed"
              style={{ color: 'var(--text-secondary)' }}
            >
              Master every core data engineering skill from A to Z — clear step-by-step concepts,
              runnable coding labs, and structured interview prep in one ordered learning path.
            </p>
          </div>

          {/* Floating Pill Omnibox */}
          <div className="max-w-2xl mx-auto space-y-3 relative">
            <div className="g-omnibox rounded-full px-4 py-2.5 flex items-center gap-3">
              <Search size={18} style={{ color: 'var(--text-secondary)' }} className="shrink-0" />
              <input
                ref={searchInputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search SQL, Python, PySpark, Snowflake, Iceberg, AWS, Terraform..."
                aria-label="Global search"
                className="w-full bg-transparent text-xs sm:text-sm focus:outline-none"
                style={{ color: 'var(--text-primary)' }}
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Clear search"
                  className="p-1 rounded-full cursor-pointer"
                  style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
                >
                  <X size={14} />
                </button>
              )}
              <span
                className="hidden sm:inline-flex items-center px-2 py-0.5 rounded-md border text-xs font-mono shrink-0"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-secondary)',
                }}
              >
                ⌘K
              </span>
            </div>

            {/* Instant Search Results Dropdown */}
            {liveMatches.length > 0 && (
              <div
                className="g-elevated rounded-2xl p-2 text-left max-h-80 overflow-y-auto space-y-1"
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
                      className="w-full text-left px-3.5 py-2.5 rounded-xl flex items-center justify-between gap-3 cursor-pointer transition hover:opacity-90"
                      style={{ backgroundColor: 'var(--bg-code)' }}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                          {entry.title}
                        </div>
                        <div className="text-xs truncate" style={{ color: 'var(--text-secondary)' }}>
                          {entry.courseTitle} · {entry.subtitle}
                        </div>
                      </div>
                      <span
                        className="text-xs px-2.5 py-0.5 rounded-full shrink-0 capitalize font-medium"
                        style={{
                          backgroundColor: 'var(--accent-primary-tint)',
                          color: 'var(--accent-primary)',
                        }}
                      >
                        {entry.kind}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Quick Jump Chips */}
            <div className="flex flex-wrap items-center justify-center gap-2 text-xs">
              <span style={{ color: 'var(--text-secondary)' }}>Quick jump:</span>
              {QUICK_CHIPS.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => setQuery(chip)}
                  className="px-3 py-1 rounded-full g-surface cursor-pointer transition hover:border-[var(--accent-primary)]"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {chip}
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-7 space-y-8">
        {/* Ordered Category Filter Pills */}
        <section className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveCategory('All')}
              className={`px-3.5 py-1.5 rounded-full text-xs font-medium transition cursor-pointer ${
                activeCategory === 'All' ? 'g-pill-shadow' : 'g-surface'
              }`}
              style={{
                backgroundColor: activeCategory === 'All' ? 'var(--accent-primary)' : 'var(--bg-card)',
                color: activeCategory === 'All' ? '#ffffff' : 'var(--text-secondary)',
              }}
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
                  className={`px-3.5 py-1.5 rounded-full text-xs font-medium transition cursor-pointer ${
                    active ? 'g-pill-shadow' : 'g-surface'
                  }`}
                  style={{
                    backgroundColor: active ? 'var(--accent-primary)' : 'var(--bg-card)',
                    color: active ? '#ffffff' : 'var(--text-secondary)',
                  }}
                >
                  {idx + 1}. {cat.name}
                </button>
              );
            })}
          </div>
        </section>

        {/* Ordered Learning Tracks Grid */}
        {filteredCourses.length === 0 ? (
          <div className="g-surface rounded-2xl p-10 text-center space-y-2">
            <div className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              {courseManifest.length === 0 ? 'No courses loaded yet' : 'No matching technologies'}
            </div>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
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
                  <div className="flex flex-wrap items-baseline justify-between gap-2 border-b pb-2.5" style={{ borderColor: 'var(--border-subtle)' }}>
                    <div className="flex items-center gap-2.5">
                      <span
                        className="px-2.5 py-0.5 rounded-full text-xs font-mono font-semibold"
                        style={{
                          backgroundColor: 'var(--accent-primary-tint)',
                          color: 'var(--accent-primary)',
                        }}
                      >
                        Stage {idx + 1}
                      </span>
                      <h2 className="text-base sm:text-lg font-bold" style={{ color: 'var(--text-primary)' }}>
                        {cat.name}
                      </h2>
                    </div>
                    <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                      {cat.summary}
                    </p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
                    {items.map(renderCourseCard)}
                  </div>
                </section>
              );
            })}
          </div>
        ) : (
          <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {filteredCourses.map(renderCourseCard)}
          </section>
        )}
      </div>
    </main>
  );
}
