import { Link } from 'react-router-dom';
import { ArrowRight, Bookmark, BookOpen, Code2, Trash2 } from 'lucide-react';
import { courseManifest } from '../content/loader';
import { useAppContext } from '../context/AppContext';

export function SavedPage() {
  const { progress, toggleBookmark } = useAppContext();

  const courseNameBySlug = new Map(courseManifest.map((c) => [c.slug, c.shortTitle]));
  const savedLessons = progress.bookmarks.filter((b) => b.kind === 'lesson');
  const savedChallenges = progress.bookmarks.filter((b) => b.kind === 'challenge');

  return (
    <main className="flex-1 max-w-4xl w-full mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-bold tracking-tight" style={{ color: 'var(--text-primary)' }}>
          Saved
        </h1>
        <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
          Bookmarked lessons and coding problems kept in one place for fast review.
        </p>
      </div>

      {progress.bookmarks.length === 0 ? (
        <div className="wb-panel p-10 text-center space-y-4">
          <div
            className="w-10 h-10 rounded-lg mx-auto flex items-center justify-center"
            style={{
              backgroundColor: 'var(--bg-subtle)',
              color: 'var(--text-muted)',
            }}
          >
            <Bookmark size={18} />
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-semibold" style={{ color: 'var(--text-primary)' }}>
              No saved items yet
            </h2>
            <p className="text-sm max-w-md mx-auto" style={{ color: 'var(--text-secondary)' }}>
              Select the bookmark icon inside any lesson or coding problem to keep it handy for
              interview review.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <Link
              to="/"
              className="wb-btn-primary h-9 px-4 inline-flex items-center gap-1.5 text-sm font-medium no-underline"
            >
              <span>Browse tracks</span>
              <ArrowRight size={14} />
            </Link>
            <Link
              to="/problems"
              className="wb-btn-secondary h-9 px-4 inline-flex items-center gap-1.5 text-sm font-medium no-underline"
            >
              <span>Open problem bank</span>
            </Link>
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          {savedLessons.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-center gap-2">
                <BookOpen size={15} style={{ color: 'var(--accent-primary)' }} />
                <h2 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                  Lessons ({savedLessons.length})
                </h2>
              </div>
              <div className="wb-panel divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                {savedLessons.map((item) => {
                  const dest = `/course/${item.courseSlug}/learn/${item.itemId}`;
                  const trackLabel = courseNameBySlug.get(item.courseSlug) ?? item.courseSlug;
                  return (
                    <div
                      key={`${item.kind}:${item.courseSlug}:${item.itemId}`}
                      className="px-4 py-3 flex items-center justify-between gap-3"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <Link to={dest} className="min-w-0 flex-1 no-underline group">
                        <div
                          className="text-sm font-medium truncate group-hover:underline"
                          style={{ color: 'var(--text-primary)' }}
                        >
                          {item.title}
                        </div>
                        <div className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                          {trackLabel}
                        </div>
                      </Link>
                      <div className="flex items-center gap-2 shrink-0">
                        <Link
                          to={dest}
                          className="wb-btn-secondary h-8 px-3 inline-flex items-center gap-1 text-xs font-medium no-underline"
                        >
                          <span>Open</span>
                          <ArrowRight size={12} />
                        </Link>
                        <button
                          type="button"
                          onClick={() =>
                            void toggleBookmark({
                              kind: item.kind,
                              courseSlug: item.courseSlug,
                              itemId: item.itemId,
                              title: item.title,
                            })
                          }
                          aria-label={`Remove ${item.title} from saved`}
                          className="wb-btn-ghost h-8 w-8 inline-flex items-center justify-center cursor-pointer"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {savedChallenges.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-center gap-2">
                <Code2 size={15} style={{ color: 'var(--accent-primary)' }} />
                <h2 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                  Coding problems ({savedChallenges.length})
                </h2>
              </div>
              <div className="wb-panel divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                {savedChallenges.map((item) => {
                  const dest = `/course/${item.courseSlug}/lab/${item.itemId}`;
                  const trackLabel = courseNameBySlug.get(item.courseSlug) ?? item.courseSlug;
                  return (
                    <div
                      key={`${item.kind}:${item.courseSlug}:${item.itemId}`}
                      className="px-4 py-3 flex items-center justify-between gap-3"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <Link to={dest} className="min-w-0 flex-1 no-underline group">
                        <div
                          className="text-sm font-medium truncate group-hover:underline"
                          style={{ color: 'var(--text-primary)' }}
                        >
                          {item.title}
                        </div>
                        <div className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                          {trackLabel}
                        </div>
                      </Link>
                      <div className="flex items-center gap-2 shrink-0">
                        <Link
                          to={dest}
                          className="wb-btn-secondary h-8 px-3 inline-flex items-center gap-1 text-xs font-medium no-underline"
                        >
                          <span>Solve</span>
                          <ArrowRight size={12} />
                        </Link>
                        <button
                          type="button"
                          onClick={() =>
                            void toggleBookmark({
                              kind: item.kind,
                              courseSlug: item.courseSlug,
                              itemId: item.itemId,
                              title: item.title,
                            })
                          }
                          aria-label={`Remove ${item.title} from saved`}
                          className="wb-btn-ghost h-8 w-8 inline-flex items-center justify-center cursor-pointer"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      )}
    </main>
  );
}
