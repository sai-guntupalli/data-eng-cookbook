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
        <div className="g-surface rounded-2xl p-8 text-center space-y-3">
          <h1 className="text-lg font-bold" style={{ color: 'var(--text-primary)' }}>
            Course Not Found
          </h1>
          <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
            {error}
          </p>
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-medium no-underline g-pill-shadow"
            style={{ backgroundColor: 'var(--accent-primary)', color: '#ffffff' }}
          >
            <ArrowLeft size={14} />
            <span>Back to All Tracks</span>
          </Link>
        </div>
      </main>
    );
  }

  if (!course) {
    return (
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-8">
        <div className="g-surface rounded-2xl p-8 text-center text-xs" style={{ color: 'var(--text-secondary)' }}>
          Loading course workspace...
        </div>
      </main>
    );
  }

  return (
    <div className="flex-1 flex flex-col">
      {/* Workspace Sub-Header */}
      <div
        className="border-b px-4 sm:px-6 py-3"
        style={{
          backgroundColor: 'var(--bg-card)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className={`${activeTab === 'lab' ? 'max-w-[1680px]' : 'max-w-7xl'} mx-auto space-y-3`}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <Link
                to="/"
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full no-underline font-medium"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  color: 'var(--text-secondary)',
                }}
              >
                <ArrowLeft size={13} />
                <span>All Tracks</span>
              </Link>
              <span
                className="px-2.5 py-0.5 rounded-full font-mono font-semibold"
                style={{
                  backgroundColor: 'var(--accent-primary-tint)',
                  color: 'var(--accent-primary)',
                }}
              >
                Track {String(course.meta.order).padStart(2, '0')} · {course.meta.category}
              </span>
              <span className="font-semibold text-sm" style={{ color: 'var(--text-primary)' }}>
                {course.meta.title}
              </span>
            </div>

            <div className="flex items-center gap-2.5 flex-wrap">
              {courseManifest.length > 1 && (
                <select
                  aria-label="Switch technology course"
                  value={course.meta.slug}
                  onChange={(e) => navigate(`/course/${e.target.value}/${activeTab}`)}
                  className="px-3 py-1 rounded-full border text-xs font-medium cursor-pointer"
                  style={{
                    backgroundColor: 'var(--bg-subtle)',
                    borderColor: 'var(--border-subtle)',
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

              <div
                className="inline-flex items-center gap-2 text-xs px-3 py-1 rounded-full font-medium"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  color: 'var(--text-secondary)',
                }}
              >
                <span
                  className="w-2 h-2 rounded-full"
                  style={{ backgroundColor: course.meta.accentColor }}
                />
                <span>{course.meta.engineLabel}</span>
              </div>
            </div>
          </div>

          {/* Clean 3-Tab Segmented Control */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div
              className="inline-flex items-center p-1 rounded-2xl border overflow-x-auto whitespace-nowrap gap-1"
              style={{
                backgroundColor: 'var(--bg-subtle)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              {(
                [
                  { key: 'learn', label: '1. Learn (A–Z Guide)', icon: BookOpen },
                  { key: 'lab', label: `2. Practice Lab (${course.challenges.length})`, icon: Code2 },
                  { key: 'drills', label: `3. Interview Q&A (${course.drills.length})`, icon: HelpCircle },
                ] as const
              ).map(({ key, label, icon: Icon }) => {
                const active = activeTab === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => navigateTab(key)}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-medium cursor-pointer transition ${
                      active ? 'g-seg-active' : ''
                    }`}
                    style={{
                      color: active ? 'var(--accent-primary)' : 'var(--text-secondary)',
                    }}
                  >
                    <Icon size={13} />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Active Tab Content */}
      <main
        className={`flex-1 ${activeTab === 'lab' ? 'max-w-[1680px]' : 'max-w-7xl'} w-full mx-auto px-4 sm:px-6 py-6`}
      >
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
          <DrillsTab courseSlug={course.meta.slug} drills={course.drills} />
        )}
      </main>
    </div>
  );
}
