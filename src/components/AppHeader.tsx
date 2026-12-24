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
  const isMockActive = pathname === '/mock';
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
        className="fixed top-0 inset-x-0 z-30 border-b backdrop-blur-md"
        style={{
          backgroundColor: 'var(--bg-header)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        {/* Row 1: Primary Bar (Single row on md+, Top utility row on mobile) */}
        <div className="max-w-[1440px] w-full mx-auto h-12 md:h-14 px-4 sm:px-6 flex items-center justify-between gap-3">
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
                className="font-semibold text-sm tracking-tight whitespace-nowrap hidden sm:inline"
                style={{ color: 'var(--text-primary)' }}
              >
                Data Engineering Cookbook
              </span>
              <span
                className="font-semibold text-sm tracking-tight whitespace-nowrap sm:hidden"
                style={{ color: 'var(--text-primary)' }}
              >
                DE Cookbook
              </span>
            </Link>

            {/* Desktop Primary Navigation */}
            <nav
              aria-label="Primary navigation"
              className="hidden md:flex items-center gap-1 text-xs"
            >
              <Link
                to="/"
                className={`wb-nav-link px-2.5 py-1.5 font-medium no-underline whitespace-nowrap ${
                  isTracksActive ? 'wb-nav-link-active' : ''
                }`}
              >
                Tracks
              </Link>
              <Link
                to="/problems"
                className={`wb-nav-link px-2.5 py-1.5 font-medium no-underline whitespace-nowrap tabular-nums ${
                  isProblemsActive ? 'wb-nav-link-active' : ''
                }`}
              >
                Problems ({labsTotal})
              </Link>
              <Link
                to="/mock"
                className={`wb-nav-link px-2.5 py-1.5 font-medium no-underline whitespace-nowrap ${
                  isMockActive ? 'wb-nav-link-active' : ''
                }`}
              >
                Mock
              </Link>
              <Link
                to="/saved"
                className={`wb-nav-link px-2.5 py-1.5 font-medium no-underline inline-flex items-center gap-1.5 whitespace-nowrap tabular-nums ${
                  isSavedActive ? 'wb-nav-link-active' : ''
                }`}
              >
                <Bookmark size={13} />
                <span>Saved</span>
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

          <div className="flex items-center gap-1.5 sm:gap-2 text-xs shrink-0">
            <button
              type="button"
              onClick={onOpenSearch}
              aria-label="Open command palette"
              className="wb-btn-secondary h-8 w-8 md:w-auto md:px-2.5 inline-flex items-center justify-center gap-2 text-xs cursor-pointer shrink-0"
              style={{ color: 'var(--text-secondary)' }}
            >
              <Search size={14} />
              <span className="hidden lg:inline">Search</span>
              <kbd
                className="hidden md:inline font-mono text-[11px] px-1.5 py-0.2 rounded border"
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
              className="wb-btn-ghost h-8 w-8 md:w-auto md:px-2.5 inline-flex items-center justify-center gap-1.5 text-xs font-medium cursor-pointer shrink-0"
            >
              <HardDriveDownload size={14} />
              <span className="hidden md:inline">Backup</span>
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
              className="wb-btn-ghost h-8 w-8 md:w-auto md:px-2.5 inline-flex items-center justify-center gap-1.5 text-xs font-medium cursor-pointer shrink-0"
              style={{ color: 'var(--text-primary)' }}
            >
              {theme === 'light' ? <Moon size={14} /> : <Sun size={14} />}
              <span className="hidden md:inline">{theme === 'light' ? 'Dark' : 'Light'}</span>
            </button>
          </div>
        </div>

        {/* Row 2: Dedicated Mobile Navigation Strip (Zero collision at 320px–767px) */}
        <nav
          aria-label="Mobile navigation"
          className="md:hidden h-10 px-4 border-t flex items-center gap-4 overflow-x-auto no-scrollbar text-xs"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <Link
            to="/"
            className={`wb-tab h-full inline-flex items-center font-medium no-underline whitespace-nowrap shrink-0 ${
              isTracksActive ? 'wb-tab-active' : ''
            }`}
          >
            Tracks
          </Link>
          <Link
            to="/problems"
            className={`wb-tab h-full inline-flex items-center font-medium no-underline whitespace-nowrap shrink-0 tabular-nums ${
              isProblemsActive ? 'wb-tab-active' : ''
            }`}
          >
            <span>Problems</span>
            <span className="hidden sm:inline ml-1">({labsTotal})</span>
          </Link>
          <Link
            to="/mock"
            className={`wb-tab h-full inline-flex items-center font-medium no-underline whitespace-nowrap shrink-0 ${
              isMockActive ? 'wb-tab-active' : ''
            }`}
          >
            Mock
          </Link>
          <Link
            to="/saved"
            className={`wb-tab h-full inline-flex items-center gap-1.5 font-medium no-underline whitespace-nowrap shrink-0 tabular-nums ${
              isSavedActive ? 'wb-tab-active' : ''
            }`}
          >
            <Bookmark size={12} />
            <span>Saved{bookmarkCount > 0 ? ` (${bookmarkCount})` : ''}</span>
          </Link>
        </nav>
      </header>
      <div className="h-[89px] md:h-[57px] shrink-0" aria-hidden="true" />
      <BackupModal open={backupOpen} onClose={() => setBackupOpen(false)} />
    </>
  );
}
