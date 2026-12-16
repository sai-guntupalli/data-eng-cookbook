import type { Challenge } from '../../content/schemas';

export function formatDifficultyLabel(diff: Challenge['difficulty']): string {
  return diff;
}

export function difficultyRank(diff: Challenge['difficulty']): number {
  switch (diff) {
    case 'Easy':
      return 1;
    case 'Medium':
      return 2;
    case 'Hard':
      return 3;
  }
}
