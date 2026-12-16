import { z } from 'zod';
import type { ProgressStore, UserProgress } from './types';

export const PROGRESS_STORAGE_KEY = 'de-cookbook:progress:v1';

const UserProgressSchema = z.object({
  version: z.literal(1),
  reviewedLessons: z.record(z.string(), z.array(z.string())).default({}),
  solvedChallenges: z.record(z.string(), z.array(z.string())).default({}),
  masteredDrills: z.record(z.string(), z.array(z.string())).default({}),
  updatedAt: z.string().default(() => new Date().toISOString()),
});

function createEmptyProgress(): UserProgress {
  return {
    version: 1,
    reviewedLessons: {},
    solvedChallenges: {},
    masteredDrills: {},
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
