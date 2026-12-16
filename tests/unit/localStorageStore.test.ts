import { beforeEach, describe, expect, it } from 'vitest';
import { LocalStorageProgressStore, PROGRESS_STORAGE_KEY } from '../../src/storage/localStorageStore';

describe('LocalStorageProgressStore', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('persists reviewed lessons, solved challenges, and mastered drills', async () => {
    const store = new LocalStorageProgressStore();
    await store.setLessonReviewed('sql', 'sql-windows', true);
    await store.setChallengeSolved('sql', 'sql-top-2', true);
    await store.setDrillMastered('sql', 'sql-d1', true);

    const progress = await store.getProgress();
    expect(progress.reviewedLessons['sql']).toEqual(['sql-windows']);
    expect(progress.solvedChallenges['sql']).toEqual(['sql-top-2']);
    expect(progress.masteredDrills['sql']).toEqual(['sql-d1']);
  });

  it('recovers gracefully from corrupted or unknown-version localStorage JSON', async () => {
    localStorage.setItem(PROGRESS_STORAGE_KEY, '{broken json!!!');
    const store = new LocalStorageProgressStore();
    const progress = await store.getProgress();
    expect(progress.version).toBe(1);
    expect(progress.reviewedLessons).toEqual({});

    localStorage.setItem(PROGRESS_STORAGE_KEY, JSON.stringify({ version: 999, foo: 'bar' }));
    const progress2 = await store.getProgress();
    expect(progress2.version).toBe(1);
    expect(progress2.solvedChallenges).toEqual({});
  });

  it('supports JSON export and import roundtrip', async () => {
    const store = new LocalStorageProgressStore();
    await store.setChallengeSolved('python', 'py-two-sum', true);
    const exported = await store.exportJson();

    await store.reset();
    expect((await store.getProgress()).solvedChallenges).toEqual({});

    await store.importJson(exported);
    expect((await store.getProgress()).solvedChallenges['python']).toEqual(['py-two-sum']);
  });
});
