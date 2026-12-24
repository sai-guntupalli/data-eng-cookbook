import manifestRaw from '../generated/course-manifest.json';
import searchIndexRaw from '../generated/search-index.json';
import challengeIndexRaw from '../generated/challenge-index.json';
import conceptVisualsRaw from '../../content/visuals/concept-visuals.json';
import {
  ChallengeFileSchema,
  ConceptVisualMapSchema,
  CourseMetaSchema,
  DatasetMapSchema,
  DrillFileSchema,
  type Challenge,
  type ConceptVisual,
  type CourseMeta,
  type DatasetMap,
  type Drill,
  type SearchEntry,
} from './schemas';
import { parseLessonMarkdown, type ParsedLesson } from './markdown';

export interface CourseModulePreview {
  id: string;
  order: number;
  title: string;
  firstLessonId: string;
  lessonCount: number;
}

export interface CourseManifestItem {
  slug: string;
  order: number;
  title: string;
  shortTitle: string;
  category: string;
  engineType: string;
  engineLabel: string;
  accentColor: string;
  summary: string;
  tags: string[];
  lessonCount: number;
  challengeCount: number;
  drillCount: number;
  modules: CourseModulePreview[];
}

export interface LoadedCourse {
  meta: CourseMeta;
  datasets: DatasetMap;
  lessonsByFile: Record<string, ParsedLesson>;
  challenges: Challenge[];
  drills: Drill[];
}

export interface ChallengeIndexItem {
  id: string;
  indexInCourse: number;
  courseSlug: string;
  courseOrder: number;
  courseShortTitle: string;
  courseTitle: string;
  accentColor: string;
  title: string;
  difficulty: 'Easy' | 'Medium' | 'Hard';
  pattern: string;
  style: 'leetcode' | 'scenario';
  runtime: 'sql' | 'snowflake' | 'python' | 'pyspark';
}

export const courseManifest: CourseManifestItem[] = (
  manifestRaw as unknown as CourseManifestItem[]
)
  .slice()
  .sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
export const searchIndex: SearchEntry[] = searchIndexRaw as unknown as SearchEntry[];
export const challengeIndex: ChallengeIndexItem[] =
  challengeIndexRaw as unknown as ChallengeIndexItem[];

export const conceptVisualsByLessonId: Record<string, ConceptVisual> = Object.fromEntries(
  ConceptVisualMapSchema.parse(conceptVisualsRaw).map((v) => [v.lessonId, v]),
);

const courseJsonGlobs = import.meta.glob('../../content/courses/*/course.json');
const datasetJsonGlobs = import.meta.glob('../../content/courses/*/datasets.json');
const lessonMdGlobs = import.meta.glob('../../content/courses/*/modules/*.md', {
  query: '?raw',
  import: 'default',
});
const challengeJsonGlobs = import.meta.glob('../../content/courses/*/challenges/*.json');
const drillJsonGlobs = import.meta.glob('../../content/courses/*/drills.json');

const courseCache = new Map<string, Promise<LoadedCourse>>();

function unwrapDefault(mod: unknown): unknown {
  if (mod && typeof mod === 'object' && 'default' in mod) {
    return (mod as { default: unknown }).default;
  }
  return mod;
}

export function loadCourseBundle(slug: string): Promise<LoadedCourse> {
  const existing = courseCache.get(slug);
  if (existing) return existing;

  const promise = (async () => {
    const courseKey = `../../content/courses/${slug}/course.json`;
    const courseLoader = courseJsonGlobs[courseKey];
    if (!courseLoader) {
      throw new Error(`Unknown course: ${slug}`);
    }
    const meta = CourseMetaSchema.parse(unwrapDefault(await courseLoader()));

    const datasetKey = `../../content/courses/${slug}/datasets.json`;
    const datasetLoader = datasetJsonGlobs[datasetKey];
    const datasets = datasetLoader
      ? DatasetMapSchema.parse(unwrapDefault(await datasetLoader()))
      : {};

    const lessonsByFile: Record<string, ParsedLesson> = {};
    const lessonEntries = await Promise.all(
      meta.modules.flatMap((mod) =>
        mod.lessons.map(async (lref) => {
          const lessonKey = `../../content/courses/${slug}/modules/${lref.file}`;
          const lessonLoader = lessonMdGlobs[lessonKey];
          if (!lessonLoader) {
            throw new Error(`Missing lesson chunk: ${lessonKey}`);
          }
          const raw = (await lessonLoader()) as string;
          return [lref.file, parseLessonMarkdown(raw)] as const;
        }),
      ),
    );
    for (const [file, parsed] of lessonEntries) {
      lessonsByFile[file] = parsed;
    }

    const challengeKeys = Object.keys(challengeJsonGlobs)
      .filter((k) => k.startsWith(`../../content/courses/${slug}/challenges/`))
      .sort();
    const challengeArrays = await Promise.all(
      challengeKeys.map(async (k) => {
        const loader = challengeJsonGlobs[k];
        if (!loader) return [];
        return ChallengeFileSchema.parse(unwrapDefault(await loader()));
      }),
    );
    const challenges = challengeArrays.flat();

    const drillKey = `../../content/courses/${slug}/drills.json`;
    const drillLoader = drillJsonGlobs[drillKey];
    const drills = drillLoader ? DrillFileSchema.parse(unwrapDefault(await drillLoader())) : [];

    return {
      meta,
      datasets,
      lessonsByFile,
      challenges,
      drills,
    };
  })();

  courseCache.set(slug, promise);
  return promise;
}
