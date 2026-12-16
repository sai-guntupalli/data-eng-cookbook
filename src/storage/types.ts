export interface UserProgress {
  version: 1;
  reviewedLessons: Record<string, string[]>;
  solvedChallenges: Record<string, string[]>;
  masteredDrills: Record<string, string[]>;
  updatedAt: string;
}

export interface ProgressStore {
  getProgress(): Promise<UserProgress>;
  setLessonReviewed(courseSlug: string, lessonId: string, reviewed: boolean): Promise<UserProgress>;
  setChallengeSolved(courseSlug: string, challengeId: string, solved: boolean): Promise<UserProgress>;
  setDrillMastered(courseSlug: string, drillId: string, mastered: boolean): Promise<UserProgress>;
  exportJson(): Promise<string>;
  importJson(rawJson: string): Promise<UserProgress>;
  reset(): Promise<UserProgress>;
}
