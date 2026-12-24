export type ReviewRating = 'hard' | 'good' | 'easy';

export interface ReviewEntry {
  kind: 'drill' | 'challenge';
  courseSlug: string;
  itemId: string;
  title: string;
  rating: ReviewRating;
  dueAt: string;
  lastReviewedAt: string;
  intervalDays: number;
}

export interface MockSessionSummary {
  id: string;
  presetName: string;
  completedAt: string;
  durationSec: number;
  totalQuestions: number;
  passedQuestions: number;
  weakPatterns: string[];
}

export interface BookmarkItem {
  kind: 'lesson' | 'challenge';
  courseSlug: string;
  itemId: string;
  title: string;
  savedAt: string;
}

export interface RecentItem {
  kind: 'lesson' | 'challenge';
  courseSlug: string;
  itemId: string;
  title: string;
  visitedAt: string;
}

export interface UserProgress {
  version: 1;
  reviewedLessons: Record<string, string[]>;
  solvedChallenges: Record<string, string[]>;
  masteredDrills: Record<string, string[]>;
  bookmarks: BookmarkItem[];
  recentItems: RecentItem[];
  codeDrafts: Record<string, string>;
  acceptedSolutions: Record<string, string>;
  notes: Record<string, string>;
  reviewQueue: Record<string, ReviewEntry>;
  mockHistory: MockSessionSummary[];
  updatedAt: string;
}

export interface ProgressStore {
  getProgress(): Promise<UserProgress>;
  setLessonReviewed(courseSlug: string, lessonId: string, reviewed: boolean): Promise<UserProgress>;
  setChallengeSolved(courseSlug: string, challengeId: string, solved: boolean): Promise<UserProgress>;
  setDrillMastered(courseSlug: string, drillId: string, mastered: boolean): Promise<UserProgress>;
  toggleBookmark(item: Omit<BookmarkItem, 'savedAt'>): Promise<UserProgress>;
  recordRecentVisit(item: Omit<RecentItem, 'visitedAt'>): Promise<UserProgress>;
  saveCodeDraft(courseSlug: string, challengeId: string, code: string): Promise<UserProgress>;
  saveAcceptedSolution(courseSlug: string, challengeId: string, code: string): Promise<UserProgress>;
  saveNote(noteKey: string, text: string): Promise<UserProgress>;
  scheduleReview(
    item: Omit<ReviewEntry, 'dueAt' | 'lastReviewedAt' | 'intervalDays'>,
  ): Promise<UserProgress>;
  recordMockSession(
    summary: Omit<MockSessionSummary, 'id' | 'completedAt'>,
  ): Promise<UserProgress>;
  exportJson(): Promise<string>;
  importJson(rawJson: string): Promise<UserProgress>;
  reset(): Promise<UserProgress>;
}
