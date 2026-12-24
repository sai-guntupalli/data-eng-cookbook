import { beforeEach, describe, expect, it } from 'vitest';
import {
  LocalStorageProgressStore,
  MAX_RECENT_ITEMS,
  PROGRESS_STORAGE_KEY,
} from '../../src/storage/localStorageStore';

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
    expect(progress.bookmarks).toEqual([]);
    expect(progress.recentItems).toEqual([]);
  });

  it('toggles bookmarks on and off with newest first', async () => {
    const store = new LocalStorageProgressStore();
    await store.toggleBookmark({
      kind: 'lesson',
      courseSlug: 'sql',
      itemId: 'sql-1',
      title: 'Query Order',
    });
    await store.toggleBookmark({
      kind: 'challenge',
      courseSlug: 'python',
      itemId: 'py-two-sum',
      title: 'Two Sum',
    });

    let progress = await store.getProgress();
    expect(progress.bookmarks.map((b) => b.itemId)).toEqual(['py-two-sum', 'sql-1']);

    await store.toggleBookmark({
      kind: 'lesson',
      courseSlug: 'sql',
      itemId: 'sql-1',
      title: 'Query Order',
    });
    progress = await store.getProgress();
    expect(progress.bookmarks.map((b) => b.itemId)).toEqual(['py-two-sum']);
  });

  it('deduplicates and caps recent visits at MAX_RECENT_ITEMS', async () => {
    const store = new LocalStorageProgressStore();
    for (let i = 1; i <= MAX_RECENT_ITEMS + 4; i += 1) {
      await store.recordRecentVisit({
        kind: 'lesson',
        courseSlug: 'sql',
        itemId: `l-${i}`,
        title: `Lesson ${i}`,
      });
    }
    let progress = await store.getProgress();
    expect(progress.recentItems).toHaveLength(MAX_RECENT_ITEMS);
    expect(progress.recentItems[0]?.itemId).toBe(`l-${MAX_RECENT_ITEMS + 4}`);

    await store.recordRecentVisit({
      kind: 'lesson',
      courseSlug: 'sql',
      itemId: `l-${MAX_RECENT_ITEMS}`,
      title: `Lesson ${MAX_RECENT_ITEMS}`,
    });
    progress = await store.getProgress();
    expect(progress.recentItems).toHaveLength(MAX_RECENT_ITEMS);
    expect(progress.recentItems[0]?.itemId).toBe(`l-${MAX_RECENT_ITEMS}`);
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

  it('imports legacy v1 JSON exports without bookmarks or recentItems', async () => {
    const store = new LocalStorageProgressStore();
    const legacy = JSON.stringify({
      version: 1,
      reviewedLessons: { sql: ['sql-1'] },
      solvedChallenges: { python: ['py-1'] },
      masteredDrills: {},
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
    await store.importJson(legacy);
    const progress = await store.getProgress();
    expect(progress.reviewedLessons['sql']).toEqual(['sql-1']);
    expect(progress.solvedChallenges['python']).toEqual(['py-1']);
    expect(progress.bookmarks).toEqual([]);
    expect(progress.recentItems).toEqual([]);
  });

  it('supports JSON export and import roundtrip', async () => {
    const store = new LocalStorageProgressStore();
    await store.setChallengeSolved('python', 'py-two-sum', true);
    await store.toggleBookmark({
      kind: 'challenge',
      courseSlug: 'python',
      itemId: 'py-two-sum',
      title: 'Two Sum',
    });
    const exported = await store.exportJson();

    await store.reset();
    expect((await store.getProgress()).solvedChallenges).toEqual({});
    expect((await store.getProgress()).bookmarks).toEqual([]);

    await store.importJson(exported);
    expect((await store.getProgress()).solvedChallenges['python']).toEqual(['py-two-sum']);
    expect((await store.getProgress()).bookmarks).toHaveLength(1);
  });
});
