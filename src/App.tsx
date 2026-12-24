import { lazy, Suspense, useEffect, useState } from 'react';
import { HashRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AppProvider } from './context/AppContext';
import { AppHeader } from './components/AppHeader';
import { CommandPalette } from './components/CommandPalette';
import { HomeHubPage } from './pages/HomeHubPage';

const CourseWorkspacePage = lazy(() =>
  import('./pages/CourseWorkspacePage').then((m) => ({ default: m.CourseWorkspacePage })),
);
const ProblemBankPage = lazy(() =>
  import('./pages/ProblemBankPage').then((m) => ({ default: m.ProblemBankPage })),
);
const SavedPage = lazy(() =>
  import('./pages/SavedPage').then((m) => ({ default: m.SavedPage })),
);
const MockInterviewPage = lazy(() =>
  import('./pages/MockInterviewPage').then((m) => ({ default: m.MockInterviewPage })),
);

function WorkspaceFallback() {
  return (
    <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-8">
      <div
        className="wb-panel p-8 space-y-3 animate-pulse"
        aria-label="Loading workspace"
      >
        <div className="h-5 w-44 rounded" style={{ backgroundColor: 'var(--bg-subtle)' }} />
        <div className="h-4 w-full max-w-xl rounded" style={{ backgroundColor: 'var(--bg-subtle)' }} />
        <div className="h-4 w-2/3 max-w-md rounded" style={{ backgroundColor: 'var(--bg-subtle)' }} />
      </div>
    </main>
  );
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  if (target.closest('.cm-editor')) return true;
  return false;
}

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' as ScrollBehavior });
  }, [pathname]);
  return null;
}

export function App() {
  const [paletteOpen, setPaletteOpen] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
      } else if (e.key === '/' && !isEditableTarget(e.target) && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        setPaletteOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <AppProvider>
      <HashRouter>
        <ScrollToTop />
        <div className="min-h-screen flex flex-col">
          <AppHeader onOpenSearch={() => setPaletteOpen(true)} />
          <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
          <div className="flex-1 flex flex-col min-w-0 overflow-x-clip">
            <Suspense fallback={<WorkspaceFallback />}>
              <Routes>
                <Route path="/" element={<HomeHubPage />} />
                <Route path="/problems" element={<ProblemBankPage />} />
                <Route path="/mock" element={<MockInterviewPage />} />
                <Route path="/saved" element={<SavedPage />} />
                <Route path="/course/:slug" element={<CourseWorkspacePage />} />
                <Route path="/course/:slug/:tab" element={<CourseWorkspacePage />} />
                <Route path="/course/:slug/:tab/:itemId" element={<CourseWorkspacePage />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </Suspense>
          </div>
        </div>
      </HashRouter>
    </AppProvider>
  );
}

export default App;
