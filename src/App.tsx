import { lazy, Suspense } from 'react';
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppProvider } from './context/AppContext';
import { AppHeader } from './components/AppHeader';
import { HomeHubPage } from './pages/HomeHubPage';

const CourseWorkspacePage = lazy(() =>
  import('./pages/CourseWorkspacePage').then((m) => ({ default: m.CourseWorkspacePage })),
);
const ProblemBankPage = lazy(() =>
  import('./pages/ProblemBankPage').then((m) => ({ default: m.ProblemBankPage })),
);

function WorkspaceFallback() {
  return (
    <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-8">
      <div
        className="g-surface rounded-2xl p-8 text-center text-xs"
        style={{ color: 'var(--text-secondary)' }}
      >
        Loading course workspace...
      </div>
    </main>
  );
}

export function App() {
  return (
    <AppProvider>
      <HashRouter>
        <div className="min-h-screen flex flex-col">
          <AppHeader />
          <Suspense fallback={<WorkspaceFallback />}>
            <Routes>
              <Route path="/" element={<HomeHubPage />} />
              <Route path="/problems" element={<ProblemBankPage />} />
              <Route path="/course/:slug" element={<CourseWorkspacePage />} />
              <Route path="/course/:slug/:tab" element={<CourseWorkspacePage />} />
              <Route path="/course/:slug/:tab/:itemId" element={<CourseWorkspacePage />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
        </div>
      </HashRouter>
    </AppProvider>
  );
}

export default App;
