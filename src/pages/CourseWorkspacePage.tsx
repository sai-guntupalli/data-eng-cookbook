import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, BookOpen, Code2, HelpCircle } from 'lucide-react';
import { courseManifest, loadCourseBundle, type LoadedCourse } from '../content/loader';
import { CoreConceptsTab } from '../components/course/CoreConceptsTab';
import { DrillsTab } from '../components/course/DrillsTab';
import { PracticeLabTab } from '../components/course/PracticeLabTab';

type TabKey = 'learn' | 'lab' | 'drills';

function normalizeTab(rawTab?: string): TabKey {
  if (rawTab === 'lab' || rawTab === 'drills') return rawTab;
  return 'learn';
}

function WorkspaceSkeleton() {
  return (
    <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-6">
      <div className="flex gap-6 items-start">
        <div
          className="hidden lg:block w-[280px] h-[520px] rounded-xl border animate-pulse"
          style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
        />
        <div
          className="flex-1 rounded-xl border p-8 space-y-4 animate-pulse"
          style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="h-4 w-48 rounded" style={{ backgroundColor: 'var(--bg-subtle)' }} />
          <div className="h-8 w-3/4 rounded" style={{ backgroundColor: 'var(--bg-subtle)' }} />
          <div className="h-4 w-full rounded" style={{ backgroundColor: 'var(--bg-subtle)' }} />
          <div className="h-4 w-5/6 rounded" style={{ backgroundColor: 'var(--bg-subtle)' }} />
          <div className="h-40 w-full rounded-lg mt-4" style={{ backgroundColor: 'var(--bg-subtle)' }} />
        </div>
      </div>
    </main>
  );
}

export function CourseWorkspacePage() {
  const { slug = '', tab = 'learn', itemId } = useParams<{
    slug: string;
    tab?: string;
    itemId?: string;
  }>();
  const navigate = useNavigate();

  const activeTab: TabKey = normalizeTab(tab);
  const [course, setCourse] = useState<LoadedCourse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setCourse(null);
    setError(null);
    void loadCourseBundle(slug)
      .then((bundle) => {
        if (active) setCourse(bundle);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load course');
      });
    return () => {
      active = false;
    };
  }, [slug]);

  const navigateTab = (nextTab: TabKey, nextItemId?: string) => {
    const dest = nextItemId
      ? `/course/${slug}/${nextTab}/${nextItemId}`
      : `/course/${slug}/${nextTab}`;
    navigate(dest);
  };

  if (error) {
    return (
      <main className="flex-1 max-w-4xl w-full mx-auto px-4 sm:px-6 py-10">
        <div className="wb-panel p-8 text-center space-y-3">
          <h1 className="text-lg font-bold" style={{ color: 'var(--text-primary)' }}>
            Course not found
          </h1>
          <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
            {error}
          </p>
          <Link
            to="/"
            className="wb-btn-primary h-9 px-4 inline-flex items-center gap-1.5 text-sm font-medium no-underline"
          >
            <ArrowLeft size={14} />
            <span>Back to tracks</span>
          </Link>
        </div>
      </main>
    );
  }

  if (!course) {
    return <WorkspaceSkeleton />;
  }

  const maxWidthClass = activeTab === 'lab' ? 'max-w-[1680px]' : 'max-w-[1440px]';

  return (
    <div className="flex-1 flex flex-col min-w-0">
      {/* Workspace Sub-Header with Google Material Underline Tabs */}
      <div
        className="border-b px-4 sm:px-6 pt-3"
        style={{
          backgroundColor: 'var(--bg-card)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className={`${maxWidthClass} mx-auto space-y-2 sm:space-y-2.5`}>
          <div className="flex items-center justify-between gap-2.5">
            <div className="flex items-center gap-2 text-xs min-w-0">
              <Link
                to="/"
                className="wb-btn-ghost h-7 px-2 inline-flex items-center gap-1 no-underline font-medium shrink-0"
              >
                <ArrowLeft size={13} />
                <span>Tracks</span>
              </Link>
              <span
                className="hidden sm:inline"
                style={{ color: 'var(--border-strong)' }}
                aria-hidden="true"
              >
                /
              </span>
              <span
                className="hidden sm:inline font-mono text-xs tabular-nums shrink-0"
                style={{ color: 'var(--text-muted)' }}
              >
                Track {String(course.meta.order).padStart(2, '0')}
              </span>
              <span
                className="hidden sm:inline font-semibold text-sm truncate"
                style={{ color: 'var(--text-primary)' }}
              >
                {course.meta.title}
              </span>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              <span className="hidden sm:inline text-xs" style={{ color: 'var(--text-muted)' }}>
                {course.meta.engineLabel}
              </span>

              {courseManifest.length > 1 && (
                <select
                  aria-label="Switch technology course"
                  value={course.meta.slug}
                  onChange={(e) => navigate(`/course/${e.target.value}/${activeTab}`)}
                  className="h-8 px-2.5 rounded-md border text-xs font-medium cursor-pointer max-w-[180px] sm:max-w-none"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    borderColor: 'var(--border-strong)',
                    color: 'var(--text-primary)',
                  }}
                >
                  {courseManifest.map((c) => (
                    <option key={c.slug} value={c.slug}>
                      {String(c.order).padStart(2, '0')}. {c.shortTitle}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>

          <div className="flex sm:hidden items-baseline gap-2 min-w-0">
            <span
              className="font-mono text-[11px] tabular-nums shrink-0"
              style={{ color: 'var(--text-muted)' }}
            >
              Track {String(course.meta.order).padStart(2, '0')}
            </span>
            <span
              className="font-semibold text-sm truncate"
              style={{ color: 'var(--text-primary)' }}
            >
              {course.meta.title}
            </span>
          </div>

          <nav aria-label="Course sections" className="flex items-center gap-5 overflow-x-auto no-scrollbar">
            {(
              [
                { key: 'learn', label: 'Learn', icon: BookOpen },
                { key: 'lab', label: `Practice (${course.challenges.length})`, icon: Code2 },
                { key: 'drills', label: `Interview (${course.drills.length})`, icon: HelpCircle },
              ] as const
            ).map(({ key, label, icon: Icon }) => {
              const active = activeTab === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => navigateTab(key)}
                  className={`wb-tab pb-2.5 pt-1 inline-flex items-center gap-1.5 text-sm font-medium whitespace-nowrap cursor-pointer tabular-nums shrink-0 ${
                    active ? 'wb-tab-active' : ''
                  }`}
                  aria-current={active ? 'page' : undefined}
                >
                  <Icon size={15} />
                  <span>{label}</span>
                </button>
              );
            })}
          </nav>
        </div>
      </div>

      {/* Active Tab Content */}
      <main className={`flex-1 ${maxWidthClass} w-full min-w-0 mx-auto px-4 sm:px-6 py-5 sm:py-6`}>
        {activeTab === 'learn' && (
          <CoreConceptsTab
            course={course}
            activeLessonId={itemId}
            onSelectLesson={(lid) => navigateTab('learn', lid)}
            onJumpToChallenge={(cid) => navigateTab('lab', cid)}
          />
        )}
        {activeTab === 'lab' && (
          <PracticeLabTab
            course={course}
            activeChallengeId={itemId}
            onSelectChallenge={(cid) => navigateTab('lab', cid)}
          />
        )}
        {activeTab === 'drills' && (
          <DrillsTab
            courseSlug={course.meta.slug}
            drills={course.drills}
            onJumpToLesson={(lid) => navigateTab('learn', lid)}
          />
        )}
      </main>
    </div>
  );
}
