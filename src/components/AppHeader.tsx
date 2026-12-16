import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { HardDriveDownload, ListChecks, Moon, Sun } from 'lucide-react';
import { useAppContext } from '../context/AppContext';
import { courseManifest } from '../content/loader';
import { BackupModal } from './BackupModal';

export function AppHeader() {
  const { theme, toggleTheme, progress } = useAppContext();
  const [backupOpen, setBackupOpen] = useState(false);
  const { pathname } = useLocation();
  const isProblemsActive = pathname === '/problems';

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

  return (
    <>
      <header
        className="sticky top-0 z-30 backdrop-blur-md border-b px-4 sm:px-6 py-3"
        style={{
          backgroundColor: 'var(--bg-header)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <Link to="/" className="flex items-center gap-3 min-w-0 no-underline">
            <div className="w-9 h-9 rounded-xl g-surface flex items-center justify-center shrink-0">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <circle cx="7.5" cy="7.5" r="3.2" fill="#4285F4" />
                <circle cx="16.5" cy="7.5" r="3.2" fill="#EA4335" />
                <circle cx="7.5" cy="16.5" r="3.2" fill="#FBBC05" />
                <circle cx="16.5" cy="16.5" r="3.2" fill="#34A853" />
              </svg>
            </div>
            <div className="min-w-0">
              <span
                className="font-semibold text-sm tracking-tight block"
                style={{ color: 'var(--text-primary)' }}
              >
                Data Engineering Cookbook
              </span>
              <div className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                Complete A–Z guide, interactive labs &amp; interview prep
              </div>
            </div>
          </Link>

          <div className="flex items-center gap-2 text-xs">
            <Link
              to="/problems"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full font-medium no-underline border transition"
              style={{
                backgroundColor: isProblemsActive ? 'var(--accent-primary-tint)' : 'var(--bg-card)',
                borderColor: isProblemsActive ? 'var(--accent-primary)' : 'var(--border-subtle)',
                color: isProblemsActive ? 'var(--accent-primary)' : 'var(--text-primary)',
              }}
            >
              <ListChecks size={14} />
              <span>Problems ({labsTotal})</span>
            </Link>

            <div
              className="hidden sm:inline-flex items-center gap-2 px-3 py-1.5 rounded-full font-medium"
              style={{
                backgroundColor: 'var(--accent-primary-tint)',
                color: 'var(--accent-primary)',
              }}
            >
              <span
                className="w-2 h-2 rounded-full"
                style={{ backgroundColor: 'var(--accent-primary)' }}
              />
              <span className="font-mono">
                {lessonsDone}/{lessonsTotal} Lessons · {labsDone}/{labsTotal} Labs
              </span>
            </div>

            <button
              type="button"
              onClick={() => setBackupOpen(true)}
              aria-label="Backup progress"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full font-medium cursor-pointer border transition"
              style={{
                backgroundColor: 'var(--bg-card)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-secondary)',
              }}
            >
              <HardDriveDownload size={14} />
              <span className="hidden sm:inline">Backup</span>
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full font-medium cursor-pointer border transition"
              style={{
                backgroundColor: 'var(--bg-card)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            >
              {theme === 'light' ? <Moon size={14} /> : <Sun size={14} />}
              <span className="hidden sm:inline">{theme === 'light' ? 'Dark' : 'Light'}</span>
            </button>
          </div>
        </div>
      </header>
      <BackupModal open={backupOpen} onClose={() => setBackupOpen(false)} />
    </>
  );
}
