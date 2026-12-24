import fs from 'node:fs';
import path from 'node:path';
import {
  ChallengeFileSchema,
  CourseMetaSchema,
  DrillFileSchema,
  type SearchEntry,
} from '../src/content/schemas';
import { parseLessonMarkdown } from '../src/content/markdown';

const COURSES_ROOT = path.resolve(process.cwd(), 'content/courses');
const GENERATED_DIR = path.resolve(process.cwd(), 'src/generated');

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

export function buildSearchAndManifest(): {
  manifest: CourseManifestItem[];
  searchIndex: SearchEntry[];
  challengeIndex: ChallengeIndexItem[];
} {
  fs.mkdirSync(GENERATED_DIR, { recursive: true });

  const staleWarmup = path.join(GENERATED_DIR, 'warmup-drills.json');
  if (fs.existsSync(staleWarmup)) {
    fs.unlinkSync(staleWarmup);
  }

  if (!fs.existsSync(COURSES_ROOT)) {
    fs.writeFileSync(path.join(GENERATED_DIR, 'course-manifest.json'), '[]\n');
    fs.writeFileSync(path.join(GENERATED_DIR, 'search-index.json'), '[]\n');
    fs.writeFileSync(path.join(GENERATED_DIR, 'challenge-index.json'), '[]\n');
    return { manifest: [], searchIndex: [], challengeIndex: [] };
  }

  const courseDirs = fs
    .readdirSync(COURSES_ROOT, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();

  const parsedCourses = courseDirs
    .map((dirName) => {
      const courseDir = path.join(COURSES_ROOT, dirName);
      const meta = CourseMetaSchema.parse(
        JSON.parse(fs.readFileSync(path.join(courseDir, 'course.json'), 'utf-8')),
      );
      return { courseDir, meta };
    })
    .sort((a, b) => a.meta.order - b.meta.order);

  const manifest: CourseManifestItem[] = [];
  const searchIndex: SearchEntry[] = [];
  const challengeIndex: ChallengeIndexItem[] = [];

  for (const { courseDir, meta } of parsedCourses) {
    let lessonCount = 0;
    const modulePreviews: CourseModulePreview[] = [];
    for (const mod of meta.modules) {
      let firstLessonId = '';
      for (const lref of mod.lessons) {
        const parsed = parseLessonMarkdown(
          fs.readFileSync(path.join(courseDir, 'modules', lref.file), 'utf-8'),
        );
        if (!firstLessonId) firstLessonId = parsed.frontmatter.id;
        lessonCount += 1;
        searchIndex.push({
          id: `lesson:${meta.slug}:${parsed.frontmatter.id}`,
          kind: 'lesson',
          courseSlug: meta.slug,
          courseTitle: meta.shortTitle,
          title: parsed.frontmatter.title,
          subtitle: `${mod.title} — Lesson ${parsed.frontmatter.order}`,
          tags: parsed.frontmatter.tags,
          tab: 'learn',
          itemId: parsed.frontmatter.id,
        });
      }
      modulePreviews.push({
        id: mod.id,
        order: mod.order,
        title: mod.title,
        firstLessonId,
        lessonCount: mod.lessons.length,
      });
    }

    let challengeCount = 0;
    const challengesDir = path.join(courseDir, 'challenges');
    if (fs.existsSync(challengesDir)) {
      for (const file of fs
        .readdirSync(challengesDir)
        .filter((f) => f.endsWith('.json'))
        .sort()) {
        const challenges = ChallengeFileSchema.parse(
          JSON.parse(fs.readFileSync(path.join(challengesDir, file), 'utf-8')),
        );
        for (const ch of challenges) {
          challengeCount += 1;
          challengeIndex.push({
            id: ch.id,
            indexInCourse: challengeCount,
            courseSlug: meta.slug,
            courseOrder: meta.order,
            courseShortTitle: meta.shortTitle,
            courseTitle: meta.title,
            accentColor: meta.accentColor,
            title: ch.title,
            difficulty: ch.difficulty,
            pattern: ch.pattern,
            style: ch.style,
            runtime: ch.runtime,
          });
          searchIndex.push({
            id: `challenge:${meta.slug}:${ch.id}`,
            kind: 'challenge',
            courseSlug: meta.slug,
            courseTitle: meta.shortTitle,
            title: ch.title,
            subtitle: `${ch.difficulty}, ${ch.pattern}`,
            tags: [ch.pattern, ch.style, ch.difficulty, ch.runtime],
            tab: 'lab',
            itemId: ch.id,
          });
        }
      }
    }

    let drillCount = 0;
    const drillsPath = path.join(courseDir, 'drills.json');
    if (fs.existsSync(drillsPath)) {
      const drills = DrillFileSchema.parse(JSON.parse(fs.readFileSync(drillsPath, 'utf-8')));
      for (const dr of drills) {
        drillCount += 1;
        searchIndex.push({
          id: `drill:${meta.slug}:${dr.id}`,
          kind: 'drill',
          courseSlug: meta.slug,
          courseTitle: meta.shortTitle,
          title: dr.question,
          subtitle: `${dr.difficulty}, ${dr.topic}`,
          tags: [dr.topic, dr.difficulty],
          tab: 'drills',
          itemId: dr.id,
        });
      }
    }

    manifest.push({
      slug: meta.slug,
      order: meta.order,
      title: meta.title,
      shortTitle: meta.shortTitle,
      category: meta.category,
      engineType: meta.engineType,
      engineLabel: meta.engineLabel,
      accentColor: meta.accentColor,
      summary: meta.summary,
      tags: meta.tags,
      lessonCount,
      challengeCount,
      drillCount,
      modules: modulePreviews,
    });

    searchIndex.unshift({
      id: `course:${meta.slug}`,
      kind: 'course',
      courseSlug: meta.slug,
      courseTitle: meta.shortTitle,
      title: meta.title,
      subtitle: `${meta.category} — ${meta.engineLabel}`,
      tags: meta.tags,
      tab: 'learn',
    });
  }

  fs.writeFileSync(
    path.join(GENERATED_DIR, 'course-manifest.json'),
    JSON.stringify(manifest, null, 2) + '\n',
  );
  fs.writeFileSync(
    path.join(GENERATED_DIR, 'search-index.json'),
    JSON.stringify(searchIndex, null, 2) + '\n',
  );
  fs.writeFileSync(
    path.join(GENERATED_DIR, 'challenge-index.json'),
    JSON.stringify(challengeIndex, null, 2) + '\n',
  );

  return { manifest, searchIndex, challengeIndex };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]).endsWith('build-search-index.ts');
if (isMain) {
  const { manifest, searchIndex, challengeIndex } = buildSearchAndManifest();
  console.log(
    `Built manifest (${manifest.length} courses sorted by order), search index (${searchIndex.length} entries), and challenge index (${challengeIndex.length} problems).`,
  );
}
