import { z } from 'zod';
import type {
  BookmarkItem,
  MockSessionSummary,
  ProgressStore,
  RecentItem,
  ReviewEntry,
  ReviewRating,
  UserProgress,
} from './types';

export const PROGRESS_STORAGE_KEY = 'de-cookbook:progress:v1';
export const MAX_RECENT_ITEMS = 12;
export const MAX_MOCK_HISTORY = 20;
const MAX_CODE_BYTES = 64_000;

export function makeChallengeKey(courseSlug: string, challengeId: string): string {
  return `${courseSlug}:${challengeId}`;
}

export function makeReviewKey(kind: 'drill' | 'challenge', courseSlug: string, itemId: string): string {
  return `${kind}:${courseSlug}:${itemId}`;
}

export function makeNoteKey(kind: 'lesson' | 'challenge', courseSlug: string, itemId: string): string {
  return `${kind}:${courseSlug}:${itemId}`;
}

const RATING_INTERVAL_DAYS: Record<ReviewRating, number> = {
  hard: 1,
  good: 3,
  easy: 7,
};

const BookmarkItemSchema = z.object({
  kind: z.enum(['lesson', 'challenge']),
  courseSlug: z.string().min(1),
  itemId: z.string().min(1),
  title: z.string().min(1),
  savedAt: z.string(),
});

const RecentItemSchema = z.object({
  kind: z.enum(['lesson', 'challenge']),
  courseSlug: z.string().min(1),
  itemId: z.string().min(1),
  title: z.string().min(1),
  visitedAt: z.string(),
});

const ReviewEntrySchema = z.object({
  kind: z.enum(['drill', 'challenge']),
  courseSlug: z.string().min(1),
  itemId: z.string().min(1),
  title: z.string().min(1),
  rating: z.enum(['hard', 'good', 'easy']),
  dueAt: z.string(),
  lastReviewedAt: z.string(),
  intervalDays: z.number().int().positive(),
});

const MockSessionSummarySchema = z.object({
  id: z.string().min(1),
  presetName: z.string().min(1),
  completedAt: z.string(),
  durationSec: z.number().nonnegative(),
  totalQuestions: z.number().int().nonnegative(),
  passedQuestions: z.number().int().nonnegative(),
  weakPatterns: z.array(z.string()).default([]),
});

const UserProgressSchema = z.object({
  version: z.literal(1),
  reviewedLessons: z.record(z.string(), z.array(z.string())).default({}),
  solvedChallenges: z.record(z.string(), z.array(z.string())).default({}),
  masteredDrills: z.record(z.string(), z.array(z.string())).default({}),
  bookmarks: z.array(BookmarkItemSchema).default([]),
  recentItems: z.array(RecentItemSchema).default([]),
  codeDrafts: z.record(z.string(), z.string()).default({}),
  acceptedSolutions: z.record(z.string(), z.string()).default({}),
  notes: z.record(z.string(), z.string()).default({}),
  reviewQueue: z.record(z.string(), ReviewEntrySchema).default({}),
  mockHistory: z.array(MockSessionSummarySchema).default([]),
  updatedAt: z.string().default(() => new Date().toISOString()),
});

export function createEmptyProgress(): UserProgress {
  return {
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
    updatedAt: new Date().toISOString(),
  };
}

function toggleItem(
  bucket: Record<string, string[]>,
  courseSlug: string,
  itemId: string,
  enabled: boolean,
): Record<string, string[]> {
  const existing = bucket[courseSlug] ?? [];
  const nextSet = new Set(existing);
  if (enabled) {
    nextSet.add(itemId);
  } else {
    nextSet.delete(itemId);
  }
  return {
    ...bucket,
    [courseSlug]: Array.from(nextSet),
  };
}

function sameEntry(
  a: { kind: string; courseSlug: string; itemId: string },
  b: { kind: string; courseSlug: string; itemId: string },
): boolean {
  return a.kind === b.kind && a.courseSlug === b.courseSlug && a.itemId === b.itemId;
}

export class LocalStorageProgressStore implements ProgressStore {
  private readRaw(): UserProgress {
    try {
      const raw = localStorage.getItem(PROGRESS_STORAGE_KEY);
      if (!raw) return createEmptyProgress();
      const parsed: unknown = JSON.parse(raw);
      const validated = UserProgressSchema.safeParse(parsed);
      return validated.success ? validated.data : createEmptyProgress();
    } catch {
      return createEmptyProgress();
    }
  }

  private writeRaw(progress: UserProgress): UserProgress {
    const next: UserProgress = {
      ...progress,
      updatedAt: new Date().toISOString(),
    };
    try {
      localStorage.setItem(PROGRESS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore quota errors cleanly without crashing UI
    }
    return next;
  }

  async getProgress(): Promise<UserProgress> {
    return this.readRaw();
  }

  async setLessonReviewed(
    courseSlug: string,
    lessonId: string,
    reviewed: boolean,
  ): Promise<UserProgress> {
    const current = this.readRaw();
    return this.writeRaw({
      ...current,
      reviewedLessons: toggleItem(current.reviewedLessons, courseSlug, lessonId, reviewed),
    });
  }

  async setChallengeSolved(
    courseSlug: string,
    challengeId: string,
    solved: boolean,
  ): Promise<UserProgress> {
    const current = this.readRaw();
    return this.writeRaw({
      ...current,
      solvedChallenges: toggleItem(current.solvedChallenges, courseSlug, challengeId, solved),
    });
  }

  async setDrillMastered(
    courseSlug: string,
    drillId: string,
    mastered: boolean,
  ): Promise<UserProgress> {
    const current = this.readRaw();
    return this.writeRaw({
      ...current,
      masteredDrills: toggleItem(current.masteredDrills, courseSlug, drillId, mastered),
    });
  }

  async toggleBookmark(item: Omit<BookmarkItem, 'savedAt'>): Promise<UserProgress> {
    const current = this.readRaw();
    const exists = current.bookmarks.some((b) => sameEntry(b, item));
    const bookmarks = exists
      ? current.bookmarks.filter((b) => !sameEntry(b, item))
      : [{ ...item, savedAt: new Date().toISOString() }, ...current.bookmarks];
    return this.writeRaw({
      ...current,
      bookmarks,
    });
  }

  async recordRecentVisit(item: Omit<RecentItem, 'visitedAt'>): Promise<UserProgress> {
    const current = this.readRaw();
    const filtered = current.recentItems.filter((r) => !sameEntry(r, item));
    const recentItems: RecentItem[] = [
      { ...item, visitedAt: new Date().toISOString() },
      ...filtered,
    ].slice(0, MAX_RECENT_ITEMS);
    return this.writeRaw({
      ...current,
      recentItems,
    });
  }

  async saveCodeDraft(
    courseSlug: string,
    challengeId: string,
    code: string,
  ): Promise<UserProgress> {
    const current = this.readRaw();
    const key = makeChallengeKey(courseSlug, challengeId);
    const nextDrafts = { ...current.codeDrafts };
    if (!code.trim()) {
      delete nextDrafts[key];
    } else {
      nextDrafts[key] = code.slice(0, MAX_CODE_BYTES);
    }
    return this.writeRaw({
      ...current,
      codeDrafts: nextDrafts,
    });
  }

  async saveAcceptedSolution(
    courseSlug: string,
    challengeId: string,
    code: string,
  ): Promise<UserProgress> {
    const current = this.readRaw();
    const key = makeChallengeKey(courseSlug, challengeId);
    return this.writeRaw({
      ...current,
      acceptedSolutions: {
        ...current.acceptedSolutions,
        [key]: code.slice(0, MAX_CODE_BYTES),
      },
    });
  }

  async saveNote(noteKey: string, text: string): Promise<UserProgress> {
    const current = this.readRaw();
    const nextNotes = { ...current.notes };
    if (!text.trim()) {
      delete nextNotes[noteKey];
    } else {
      nextNotes[noteKey] = text.slice(0, 16_000);
    }
    return this.writeRaw({
      ...current,
      notes: nextNotes,
    });
  }

  async scheduleReview(
    item: Omit<ReviewEntry, 'dueAt' | 'lastReviewedAt' | 'intervalDays'>,
  ): Promise<UserProgress> {
    const current = this.readRaw();
    const key = makeReviewKey(item.kind, item.courseSlug, item.itemId);
    const now = new Date();
    const intervalDays = RATING_INTERVAL_DAYS[item.rating];
    const dueAt = new Date(now.getTime() + intervalDays * 86_400_000).toISOString();
    return this.writeRaw({
      ...current,
      reviewQueue: {
        ...current.reviewQueue,
        [key]: {
          ...item,
          intervalDays,
          lastReviewedAt: now.toISOString(),
          dueAt,
        },
      },
    });
  }

  async recordMockSession(
    summary: Omit<MockSessionSummary, 'id' | 'completedAt'>,
  ): Promise<UserProgress> {
    const current = this.readRaw();
    const now = new Date();
    const entry: MockSessionSummary = {
      ...summary,
      id: `mock-${now.getTime()}-${Math.random().toString(36).slice(2, 7)}`,
      completedAt: now.toISOString(),
    };
    return this.writeRaw({
      ...current,
      mockHistory: [entry, ...current.mockHistory].slice(0, MAX_MOCK_HISTORY),
    });
  }

  async exportJson(): Promise<string> {
    return JSON.stringify(this.readRaw(), null, 2);
  }

  async importJson(rawJson: string): Promise<UserProgress> {
    const parsed: unknown = JSON.parse(rawJson);
    const validated = UserProgressSchema.parse(parsed);
    return this.writeRaw(validated);
  }

  async reset(): Promise<UserProgress> {
    const empty = createEmptyProgress();
    return this.writeRaw(empty);
  }
}
