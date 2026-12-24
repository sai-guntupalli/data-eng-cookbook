import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { LocalStorageProgressStore } from '../storage/localStorageStore';
import type {
  BookmarkItem,
  MockSessionSummary,
  ProgressStore,
  RecentItem,
  ReviewEntry,
  UserProgress,
} from '../storage/types';
import { applyTheme, readStoredTheme, type ThemeMode } from '../storage/themeStore';

interface AppContextValue {
  theme: ThemeMode;
  toggleTheme: () => void;
  progress: UserProgress;
  setLessonReviewed: (courseSlug: string, lessonId: string, reviewed: boolean) => Promise<void>;
  setChallengeSolved: (courseSlug: string, challengeId: string, solved: boolean) => Promise<void>;
  setDrillMastered: (courseSlug: string, drillId: string, mastered: boolean) => Promise<void>;
  toggleBookmark: (item: Omit<BookmarkItem, 'savedAt'>) => Promise<void>;
  isBookmarked: (kind: 'lesson' | 'challenge', courseSlug: string, itemId: string) => boolean;
  recordRecentVisit: (item: Omit<RecentItem, 'visitedAt'>) => Promise<void>;
  saveCodeDraft: (courseSlug: string, challengeId: string, code: string) => Promise<void>;
  saveAcceptedSolution: (courseSlug: string, challengeId: string, code: string) => Promise<void>;
  saveNote: (noteKey: string, text: string) => Promise<void>;
  scheduleReview: (
    item: Omit<ReviewEntry, 'dueAt' | 'lastReviewedAt' | 'intervalDays'>,
  ) => Promise<void>;
  recordMockSession: (
    summary: Omit<MockSessionSummary, 'id' | 'completedAt'>,
  ) => Promise<void>;
  exportProgress: () => Promise<string>;
  importProgress: (rawJson: string) => Promise<void>;
  resetProgress: () => Promise<void>;
}

const AppContext = createContext<AppContextValue | null>(null);

const EMPTY_PROGRESS: UserProgress = {
  version: 1,
  reviewedLessons: {},
  solvedChallenges: {},
  masteredDrills: {},
  bookmarks: [],
  recentItems: [],
  codeDrafts: {},
  acceptedSolutions: {},
  notes: {},
  reviewQueue: {},
  mockHistory: [],
  updatedAt: '',
};

export function AppProvider({
  children,
  store,
}: {
  children: React.ReactNode;
  store?: ProgressStore;
}) {
  const progressStore = useMemo(() => store ?? new LocalStorageProgressStore(), [store]);
  const [theme, setTheme] = useState<ThemeMode>(() => readStoredTheme());
  const [progress, setProgress] = useState<UserProgress>(EMPTY_PROGRESS);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  useEffect(() => {
    let active = true;
    void progressStore.getProgress().then((loaded) => {
      if (active) setProgress(loaded);
    });
    return () => {
      active = false;
    };
  }, [progressStore]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'light' ? 'dark' : 'light'));
  }, []);

  const setLessonReviewed = useCallback(
    async (courseSlug: string, lessonId: string, reviewed: boolean) => {
      const next = await progressStore.setLessonReviewed(courseSlug, lessonId, reviewed);
      setProgress(next);
    },
    [progressStore],
  );

  const setChallengeSolved = useCallback(
    async (courseSlug: string, challengeId: string, solved: boolean) => {
      const next = await progressStore.setChallengeSolved(courseSlug, challengeId, solved);
      setProgress(next);
    },
    [progressStore],
  );

  const setDrillMastered = useCallback(
    async (courseSlug: string, drillId: string, mastered: boolean) => {
      const next = await progressStore.setDrillMastered(courseSlug, drillId, mastered);
      setProgress(next);
    },
    [progressStore],
  );

  const toggleBookmark = useCallback(
    async (item: Omit<BookmarkItem, 'savedAt'>) => {
      const next = await progressStore.toggleBookmark(item);
      setProgress(next);
    },
    [progressStore],
  );

  const isBookmarked = useCallback(
    (kind: 'lesson' | 'challenge', courseSlug: string, itemId: string) =>
      progress.bookmarks.some(
        (b) => b.kind === kind && b.courseSlug === courseSlug && b.itemId === itemId,
      ),
    [progress.bookmarks],
  );

  const recordRecentVisit = useCallback(
    async (item: Omit<RecentItem, 'visitedAt'>) => {
      const next = await progressStore.recordRecentVisit(item);
      setProgress(next);
    },
    [progressStore],
  );

  const saveCodeDraft = useCallback(
    async (courseSlug: string, challengeId: string, code: string) => {
      const next = await progressStore.saveCodeDraft(courseSlug, challengeId, code);
      setProgress(next);
    },
    [progressStore],
  );

  const saveAcceptedSolution = useCallback(
    async (courseSlug: string, challengeId: string, code: string) => {
      const next = await progressStore.saveAcceptedSolution(courseSlug, challengeId, code);
      setProgress(next);
    },
    [progressStore],
  );

  const saveNote = useCallback(
    async (noteKey: string, text: string) => {
      const next = await progressStore.saveNote(noteKey, text);
      setProgress(next);
    },
    [progressStore],
  );

  const scheduleReview = useCallback(
    async (item: Omit<ReviewEntry, 'dueAt' | 'lastReviewedAt' | 'intervalDays'>) => {
      const next = await progressStore.scheduleReview(item);
      setProgress(next);
    },
    [progressStore],
  );

  const recordMockSession = useCallback(
    async (summary: Omit<MockSessionSummary, 'id' | 'completedAt'>) => {
      const next = await progressStore.recordMockSession(summary);
      setProgress(next);
    },
    [progressStore],
  );

  const exportProgress = useCallback(() => progressStore.exportJson(), [progressStore]);

  const importProgress = useCallback(
    async (rawJson: string) => {
      const next = await progressStore.importJson(rawJson);
      setProgress(next);
    },
    [progressStore],
  );

  const resetProgress = useCallback(async () => {
    const next = await progressStore.reset();
    setProgress(next);
  }, [progressStore]);

  const value = useMemo<AppContextValue>(
    () => ({
      theme,
      toggleTheme,
      progress,
      setLessonReviewed,
      setChallengeSolved,
      setDrillMastered,
      toggleBookmark,
      isBookmarked,
      recordRecentVisit,
      saveCodeDraft,
      saveAcceptedSolution,
      saveNote,
      scheduleReview,
      recordMockSession,
      exportProgress,
      importProgress,
      resetProgress,
    }),
    [
      theme,
      toggleTheme,
      progress,
      setLessonReviewed,
      setChallengeSolved,
      setDrillMastered,
      toggleBookmark,
      isBookmarked,
      recordRecentVisit,
      saveCodeDraft,
      saveAcceptedSolution,
      saveNote,
      scheduleReview,
      recordMockSession,
      exportProgress,
      importProgress,
      resetProgress,
    ],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAppContext(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error('useAppContext must be used inside AppProvider');
  }
  return ctx;
}
