import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Bookmark, HardDriveDownload, Moon, Search, Sun } from 'lucide-react';
import { useAppContext } from '../context/AppContext';
import { courseManifest } from '../content/loader';
import { BackupModal } from './BackupModal';

interface AppHeaderProps {
  onOpenSearch: () => void;
}

export function AppHeader({ onOpenSearch }: AppHeaderProps) {
  const { theme, toggleTheme, progress } = useAppContext();
  const [backupOpen, setBackupOpen] = useState(false);
  const { pathname } = useLocation();

  const isTracksActive = pathname === '/' || pathname.startsWith('/course/');
  const isProblemsActive = pathname === '/problems';
  const isSavedActive = pathname === '/saved';

  const lessonsTotal = courseManifest.reduce((acc, c) => acc + c.lessonCount, 0);
  const labsTotal = courseManifest.reduce((acc, c) => acc + c.challengeCount, 0);
  const lessonsDone = courseManifest.reduce(
    (acc, c) => acc + (progress.reviewedLessons[c.slug]?.length ?? 0),
    0,
  );
  const labsDone = courseManifest.reduce(
    (acc, c) => acc + (progress.solvedChallenges[c.slug]?.length ?? 0),
    0,
  );
  const bookmarkCount = progress.bookmarks.length;

  return (
    <>
      <header
        className="sticky top-0 z-30 h-14 border-b backdrop-blur-md px-4 sm:px-6 flex items-center"
        style={{
          backgroundColor: 'var(--bg-header)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className="max-w-[1440px] w-full mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-5 min-w-0">
            <Link to="/" className="flex items-center gap-2.5 no-underline shrink-0">
              <span
                className="w-7 h-7 rounded-md flex items-center justify-center shrink-0"
                style={{
                  backgroundColor: 'var(--accent-primary-tint)',
                  color: 'var(--accent-primary)',
                }}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <rect x="3" y="4" width="8" height="7" rx="1.5" fill="currentColor" />
                  <rect
                    x="13"
                    y="4"
                    width="8"
                    height="7"
                    rx="1.5"
                    fill="currentColor"
                    opacity="0.55"
                  />
                  <rect
                    x="3"
                    y="13"
                    width="8"
                    height="7"
                    rx="1.5"
                    fill="currentColor"
                    opacity="0.55"
                  />
                  <rect x="13" y="13" width="8" height="7" rx="1.5" fill="currentColor" />
                </svg>
              </span>
              <span
                className="font-semibold text-sm tracking-tight hidden sm:inline"
                style={{ color: 'var(--text-primary)' }}
              >
                Data Engineering Cookbook
              </span>
              <span
                className="font-semibold text-sm tracking-tight sm:hidden"
                style={{ color: 'var(--text-primary)' }}
              >
                DE Cookbook
              </span>
            </Link>

            <nav aria-label="Primary navigation" className="flex items-center gap-1 text-xs">
              <Link
                to="/"
                className={`wb-nav-link px-2.5 py-1.5 font-medium no-underline ${
                  isTracksActive ? 'wb-nav-link-active' : ''
                }`}
              >
                Tracks
              </Link>
              <Link
                to="/problems"
                className={`wb-nav-link px-2.5 py-1.5 font-medium no-underline tabular-nums ${
                  isProblemsActive ? 'wb-nav-link-active' : ''
                }`}
              >
                Problems ({labsTotal})
              </Link>
              <Link
                to="/saved"
                className={`wb-nav-link px-2.5 py-1.5 font-medium no-underline inline-flex items-center gap-1.5 tabular-nums ${
                  isSavedActive ? 'wb-nav-link-active' : ''
                }`}
              >
                <Bookmark size={13} />
                <span className="hidden md:inline">Saved</span>
                {bookmarkCount > 0 && (
                  <span
                    className="px-1.5 py-0.2 rounded text-[11px] font-semibold"
                    style={{
                      backgroundColor: 'var(--bg-subtle)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    {bookmarkCount}
                  </span>
                )}
              </Link>
            </nav>
          </div>

          <div className="flex items-center gap-2 text-xs shrink-0">
            <button
              type="button"
              onClick={onOpenSearch}
              aria-label="Open command palette"
              className="wb-btn-secondary h-8 px-2.5 inline-flex items-center gap-2 text-xs cursor-pointer"
              style={{ color: 'var(--text-secondary)' }}
            >
              <Search size={13} />
              <span className="hidden lg:inline">Search</span>
              <kbd
                className="hidden sm:inline font-mono text-[11px] px-1.5 py-0.2 rounded border"
                style={{
                  borderColor: 'var(--border-subtle)',
                  backgroundColor: 'var(--bg-subtle)',
                  color: 'var(--text-muted)',
                }}
              >
                ⌘K
              </kbd>
            </button>

            <div
              className="hidden xl:flex items-center gap-3 px-2.5 h-8 rounded-md text-xs tabular-nums"
              style={{ color: 'var(--text-secondary)' }}
              aria-label="Overall study progress"
            >
              <span>
                <strong style={{ color: 'var(--text-primary)' }}>{lessonsDone}</strong>/{lessonsTotal}{' '}
                lessons
              </span>
              <span
                className="w-px h-3.5"
                style={{ backgroundColor: 'var(--border-strong)' }}
                aria-hidden="true"
              />
              <span>
                <strong style={{ color: 'var(--text-primary)' }}>{labsDone}</strong>/{labsTotal} labs
              </span>
            </div>

            <button
              type="button"
              onClick={() => setBackupOpen(true)}
              aria-label="Backup progress"
              className="wb-btn-ghost h-8 px-2.5 inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer"
            >
              <HardDriveDownload size={14} />
              <span className="hidden md:inline">Backup</span>
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
              className="wb-btn-ghost h-8 px-2.5 inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer"
              style={{ color: 'var(--text-primary)' }}
            >
              {theme === 'light' ? <Moon size={14} /> : <Sun size={14} />}
              <span className="hidden md:inline">{theme === 'light' ? 'Dark' : 'Light'}</span>
            </button>
          </div>
        </div>
      </header>
      <BackupModal open={backupOpen} onClose={() => setBackupOpen(false)} />
    </>
  );
}
