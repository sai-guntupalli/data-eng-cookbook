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
  updatedAt: string;
}

export interface ProgressStore {
  getProgress(): Promise<UserProgress>;
  setLessonReviewed(courseSlug: string, lessonId: string, reviewed: boolean): Promise<UserProgress>;
  setChallengeSolved(courseSlug: string, challengeId: string, solved: boolean): Promise<UserProgress>;
  setDrillMastered(courseSlug: string, drillId: string, mastered: boolean): Promise<UserProgress>;
  toggleBookmark(item: Omit<BookmarkItem, 'savedAt'>): Promise<UserProgress>;
  recordRecentVisit(item: Omit<RecentItem, 'visitedAt'>): Promise<UserProgress>;
  exportJson(): Promise<string>;
  importJson(rawJson: string): Promise<UserProgress>;
  reset(): Promise<UserProgress>;
}
