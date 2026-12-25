import fs from 'node:fs';
import path from 'node:path';
import {
  ChallengeFileSchema,
  ConceptVisualMapSchema,
  CourseMetaSchema,
  DatasetMapSchema,
  DrillFileSchema,
} from '../src/content/schemas';
import { parseLessonMarkdown } from '../src/content/markdown';

const COURSES_ROOT = path.resolve(process.cwd(), 'content/courses');

const BANNED_UI_TERMS = [
  'duckdb-wasm',
  'pyodide',
  'pyspark_shim',
  'pyspark shim',
  'senior prep',
  'wasm ready',
  '5-min brush-up',
  'localstorage',
];

const REQUIRED_LESSON_HEADINGS = [
  '## Worked Examples',
  '## Common Mistakes (Wrong vs. Right)',
  '## Key Takeaways',
];

const FORBIDDEN_LESSON_HEADINGS = new Set([
  '## what it is & why it matters',
  '## what it is',
  '## why it matters',
  '## how it works',
  '## overview',
  '## introduction',
]);

const FORBIDDEN_PROMPT_SPOILER_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: 'coalesce(', regex: /\bcoalesce\s*\(/i },
  { label: 'row_number(', regex: /\brow_number\s*\(/i },
  { label: 'dense_rank(', regex: /\bdense_rank\s*\(/i },
  { label: 'ntile(', regex: /\bntile\s*\(/i },
  { label: 'qualify', regex: /\bqualify\s+/i },
  { label: 'lateral flatten', regex: /\blateral\s+flatten\b/i },
  { label: 'explode_outer', regex: /\bexplode_outer\b/i },
  { label: 'posexplode', regex: /\bposexplode\b/i },
  { label: 'unionByName', regex: /\bunionbyname\b/i },
  { label: 'left_anti', regex: /\bleft_anti\b/i },
  { label: 'left_semi', regex: /\bleft_semi\b/i },
  { label: 'full outer join', regex: /\bfull\s+outer\s+join\b/i },
  { label: 'eqNullSafe', regex: /\beqnullsafe\b/i },
  { label: 'null-safely', regex: /\bnull-safely\b/i },
  { label: 'ignorenulls', regex: /\bignorenulls\b/i },
  { label: 'monotonic stack', regex: /\bmonotonic\s+stack\b/i },
  { label: 'min-heap', regex: /\bmin-heap\b/i },
  { label: 'two-pointer', regex: /\btwo-pointer\b/i },
  { label: "Kahn's", regex: /\bkahn['’]?s\b/i },
  { label: 'sweep-line', regex: /\bsweep-line\b/i },
];

function checkChallengePromptQuality(slug: string, challengeId: string, prompt: string): void {
  if (!prompt.includes('\n') || !/^\s*-\s+/m.test(prompt)) {
    throw new Error(
      `Challenge "${slug}/${challengeId}" prompt must be structured as a clear requirement with Markdown "- " bullets`,
    );
  }
  for (const { label, regex } of FORBIDDEN_PROMPT_SPOILER_PATTERNS) {
    if (regex.test(prompt)) {
      throw new Error(
        `Challenge "${slug}/${challengeId}" prompt leaks implementation spoiler "${label}" (move hints into hint/hints[])`,
      );
    }
  }
}

function countWords(text: string): number {
  return (text.match(/\b\w+\b/g) ?? []).length;
}

function checkLessonDepth(
  slug: string,
  file: string,
  body: string,
  runnableCount: number,
): void {
  const isAtomicPython = slug === 'python';
  const minTotalWords = isAtomicPython ? 650 : 1100;
  const minProseWords = isAtomicPython ? 450 : 750;

  const totalWords = countWords(body);
  if (totalWords < minTotalWords) {
    throw new Error(
      `Lesson "${slug}/${file}" has only ${totalWords} total words (minimum ${minTotalWords} required under strict depth)`,
    );
  }
  const proseOnly = body.replace(/```[\s\S]*?```/g, '');
  const proseWords = countWords(proseOnly);
  if (proseWords < minProseWords) {
    throw new Error(
      `Lesson "${slug}/${file}" has only ${proseWords} prose words (minimum ${minProseWords} required under strict depth)`,
    );
  }
  if (isAtomicPython && runnableCount < 3) {
    throw new Error(
      `Lesson "${slug}/${file}" has only ${runnableCount} runnable code blocks (minimum 3 required for atomic Python lessons)`,
    );
  }
  const trimmedStart = body.trimStart();
  if (!/^##\s+/.test(trimmedStart)) {
    throw new Error(`Lesson "${slug}/${file}" must begin with a concept "## " side heading`);
  }
  const h2Matches = proseOnly.match(/^##\s+.+$/gm) ?? [];
  for (const h2 of h2Matches) {
    if (FORBIDDEN_LESSON_HEADINGS.has(h2.trim().toLowerCase())) {
      throw new Error(
        `Lesson "${slug}/${file}" uses forbidden generic heading "${h2.trim()}" (use a concept-specific side heading instead)`,
      );
    }
  }
  const exIdx = proseOnly.indexOf('## Worked Examples');
  const preExamples = exIdx !== -1 ? proseOnly.slice(0, exIdx) : proseOnly;
  const preConceptHeadings = preExamples.match(/^##\s+.+$/gm) ?? [];
  const conceptHeadingCount = preConceptHeadings.length;
  if (conceptHeadingCount < 3) {
    throw new Error(
      `Lesson "${slug}/${file}" needs at least 3 concept "## " headings before "## Worked Examples" (found ${conceptHeadingCount})`,
    );
  }
  if (isAtomicPython) {
    for (const heading of preConceptHeadings) {
      if (/(?:\band\b|&).*\bvs\.?\b|\bvs\.?\b.*(?:\band\b|&)/i.test(heading)) {
        throw new Error(
          `Lesson "${slug}/${file}" heading "${heading.trim()}" bundles multiple unrelated concepts ("and/&" with "vs."); split into single-concept headings`,
        );
      }
    }
  }
  const paragraphs = proseOnly
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0 && !/^(?:#|\||-|\*|\d+\.|>)/.test(p));
  for (const para of paragraphs) {
    const pWords = countWords(para);
    if (pWords > 75) {
      throw new Error(
        `Lesson "${slug}/${file}" has a ${pWords}-word prose paragraph (max 75 words; break into grouped bullets, subheadings, or callouts without removing detail)`,
      );
    }
  }
  const wrongCount = (body.match(/❌\s*\*\*Wrong:/g) ?? []).length;
  const rightCount = (body.match(/✅\s*\*\*Right:/g) ?? []).length;
  if (wrongCount < 2 || rightCount < 2) {
    throw new Error(
      `Lesson "${slug}/${file}" needs at least 2 "❌ **Wrong:**" and 2 "✅ **Right:**" comparisons (found ${wrongCount}/${rightCount})`,
    );
  }
  if (/^```text\b/m.test(body)) {
    throw new Error(`Lesson "${slug}/${file}" uses forbidden \`\`\`text fence (use diagram or output)`);
  }
}

export interface ValidationSummary {
  courseCount: number;
  lessonCount: number;
  challengeCount: number;
  drillCount: number;
  runnableExampleCount: number;
}

function parseCoursesFilter(argv: string[]): Set<string> | null {
  const flag = argv.find((a) => a.startsWith('--courses='));
  if (!flag) return null;
  const list = flag
    .slice('--courses='.length)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return list.length > 0 ? new Set(list) : null;
}

export function validateAllContent(
  courseFilter?: Set<string> | null,
  strictDepth = true,
): ValidationSummary {
  if (!fs.existsSync(COURSES_ROOT)) {
    return {
      courseCount: 0,
      lessonCount: 0,
      challengeCount: 0,
      drillCount: 0,
      runnableExampleCount: 0,
    };
  }

  let courseDirs = fs
    .readdirSync(COURSES_ROOT, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();

  if (courseFilter) {
    courseDirs = courseDirs.filter((d) => courseFilter.has(d));
    for (const req of courseFilter) {
      if (!courseDirs.includes(req)) {
        throw new Error(`Requested course folder "${req}" not found under ${COURSES_ROOT}`);
      }
    }
  }

  const seenCourseSlugs = new Set<string>();
  const seenCourseOrders = new Set<number>();
  const seenChallengeIds = new Set<string>();
  const seenDrillIds = new Set<string>();
  const allLessonIds = new Set<string>();
  const lessonH2sById = new Map<string, string[]>();

  let lessonCount = 0;
  let challengeCount = 0;
  let drillCount = 0;
  let runnableExampleCount = 0;

  for (const dirName of courseDirs) {
    const courseDir = path.join(COURSES_ROOT, dirName);
    const metaPath = path.join(courseDir, 'course.json');
    if (!fs.existsSync(metaPath)) {
      throw new Error(`Missing course.json in ${courseDir}`);
    }

    const metaRaw: unknown = JSON.parse(fs.readFileSync(metaPath, 'utf-8'));
    const meta = CourseMetaSchema.parse(metaRaw);
    if (meta.slug !== dirName) {
      throw new Error(`Course slug "${meta.slug}" does not match folder name "${dirName}"`);
    }
    if (seenCourseSlugs.has(meta.slug)) {
      throw new Error(`Duplicate course slug: ${meta.slug}`);
    }
    seenCourseSlugs.add(meta.slug);

    if (seenCourseOrders.has(meta.order)) {
      throw new Error(`Duplicate course order ${meta.order} on "${meta.slug}"`);
    }
    seenCourseOrders.add(meta.order);

    for (const fieldValue of [meta.title, meta.shortTitle, meta.summary, meta.engineLabel]) {
      const lower = fieldValue.toLowerCase();
      for (const banned of BANNED_UI_TERMS) {
        if (lower.includes(banned)) {
          throw new Error(
            `Course "${meta.slug}" course.json contains banned internal UI term "${banned}" in "${fieldValue}"`,
          );
        }
      }
    }

    // Optional datasets.json
    const datasetsPath = path.join(courseDir, 'datasets.json');
    const datasets = fs.existsSync(datasetsPath)
      ? DatasetMapSchema.parse(JSON.parse(fs.readFileSync(datasetsPath, 'utf-8')))
      : {};

    // Validate challenges/*.json first so we can verify lesson linkedChallengeIds
    const courseChallengeIds = new Set<string>();
    const challengesDir = path.join(courseDir, 'challenges');
    if (fs.existsSync(challengesDir)) {
      const challengeFiles = fs
        .readdirSync(challengesDir)
        .filter((f) => f.endsWith('.json'))
        .sort();
      for (const file of challengeFiles) {
        const full = path.join(challengesDir, file);
        const parsed = ChallengeFileSchema.parse(JSON.parse(fs.readFileSync(full, 'utf-8')));
        for (const ch of parsed) {
          if (seenChallengeIds.has(ch.id)) {
            throw new Error(`Duplicate challenge id "${ch.id}" in ${full}`);
          }
          checkChallengePromptQuality(meta.slug, ch.id, ch.prompt);
          seenChallengeIds.add(ch.id);
          courseChallengeIds.add(ch.id);
          challengeCount += 1;
        }
      }
    }

    // Validate modules & lessons
    const seenLessonIds = new Set<string>();
    const moduleOrders = meta.modules.map((m) => m.order);
    moduleOrders.forEach((order, idx) => {
      if (order !== idx + 1) {
        throw new Error(
          `Course "${meta.slug}" module order gap/mismatch at index ${idx}: got ${order}`,
        );
      }
    });

    for (const mod of meta.modules) {
      for (const lref of mod.lessons) {
        const lessonPath = path.join(courseDir, 'modules', lref.file);
        if (!fs.existsSync(lessonPath)) {
          throw new Error(`Missing lesson file: ${lessonPath}`);
        }
        const rawLesson = fs.readFileSync(lessonPath, 'utf-8');
        const parsed = parseLessonMarkdown(rawLesson);
        if (seenLessonIds.has(parsed.frontmatter.id)) {
          throw new Error(`Duplicate lesson id "${parsed.frontmatter.id}" in ${meta.slug}`);
        }
        seenLessonIds.add(parsed.frontmatter.id);
        allLessonIds.add(parsed.frontmatter.id);
        const h2List = Array.from(rawLesson.matchAll(/^##\s+(.+)$/gm)).map((m) =>
          (m[1] ?? '').replace(/[`*]/g, '').trim(),
        );
        lessonH2sById.set(parsed.frontmatter.id, h2List);
        if (parsed.frontmatter.moduleId !== mod.id) {
          throw new Error(
            `Lesson "${lref.file}" moduleId "${parsed.frontmatter.moduleId}" != "${mod.id}"`,
          );
        }
        if (/^\d+\.\d+\s+/.test(parsed.frontmatter.title)) {
          throw new Error(
            `Lesson "${meta.slug}/${lref.file}" title "${parsed.frontmatter.title}" must not include redundant "M.L " numbering prefix`,
          );
        }

        for (const heading of REQUIRED_LESSON_HEADINGS) {
          if (!parsed.body.includes(heading)) {
            throw new Error(
              `Lesson "${meta.slug}/${lref.file}" is missing required V2 section heading "${heading}"`,
            );
          }
        }
        if (strictDepth) {
          checkLessonDepth(meta.slug, lref.file, parsed.body, parsed.runnableBlocks.length);
        }

        for (const cid of parsed.frontmatter.linkedChallengeIds) {
          if (!courseChallengeIds.has(cid)) {
            throw new Error(
              `Lesson "${meta.slug}/${lref.file}" references unknown challenge "${cid}" in linkedChallengeIds`,
            );
          }
        }

        for (const block of parsed.runnableBlocks) {
          if (block.dataset && !datasets[block.dataset]) {
            throw new Error(
              `Lesson "${lref.file}" references unknown dataset "${block.dataset}" in ${meta.slug}`,
            );
          }
          runnableExampleCount += 1;
        }
        lessonCount += 1;
      }
    }

    // Validate drills.json
    const drillsPath = path.join(courseDir, 'drills.json');
    if (fs.existsSync(drillsPath)) {
      const parsedDrills = DrillFileSchema.parse(
        JSON.parse(fs.readFileSync(drillsPath, 'utf-8')),
      );
      for (const dr of parsedDrills) {
        if (seenDrillIds.has(dr.id)) {
          throw new Error(`Duplicate drill id "${dr.id}" in ${drillsPath}`);
        }
        seenDrillIds.add(dr.id);
        if (dr.relatedLesson && !seenLessonIds.has(dr.relatedLesson)) {
          throw new Error(
            `Drill "${dr.id}" in "${meta.slug}" references unknown relatedLesson "${dr.relatedLesson}"`,
          );
        }
        drillCount += 1;
      }
    }
  }

  // On full validation runs, verify contiguous course order 1..N and concept visuals
  if (!courseFilter && courseDirs.length > 0) {
    const sortedOrders = Array.from(seenCourseOrders).sort((a, b) => a - b);
    sortedOrders.forEach((order, idx) => {
      if (order !== idx + 1) {
        throw new Error(
          `Course order sequence must be contiguous 1..${courseDirs.length}: found ${sortedOrders.join(', ')}`,
        );
      }
    });

    const visualsPath = path.resolve(process.cwd(), 'content/visuals/concept-visuals.json');
    if (fs.existsSync(visualsPath)) {
      const visuals = ConceptVisualMapSchema.parse(
        JSON.parse(fs.readFileSync(visualsPath, 'utf-8')),
      );
      const seenVisualLessons = new Set<string>();
      for (const v of visuals) {
        if (seenVisualLessons.has(v.lessonId)) {
          throw new Error(`Duplicate concept visual for lessonId "${v.lessonId}"`);
        }
        seenVisualLessons.add(v.lessonId);
        if (!allLessonIds.has(v.lessonId)) {
          throw new Error(
            `Concept visual references unknown lessonId "${v.lessonId}" in concept-visuals.json`,
          );
        }
        if (v.anchorHeading) {
          const headings = lessonH2sById.get(v.lessonId) ?? [];
          const needle = v.anchorHeading.toLowerCase();
          if (!headings.some((h) => h.toLowerCase().includes(needle))) {
            throw new Error(
              `Concept visual "${v.lessonId}" anchorHeading "${v.anchorHeading}" does not match any ## heading (${headings.join(' | ')})`,
            );
          }
        }
      }
    }
  }

  return {
    courseCount: courseDirs.length,
    lessonCount,
    challengeCount,
    drillCount,
    runnableExampleCount,
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]).endsWith('validate-content.ts');
if (isMain) {
  const args = process.argv.slice(2);
  const filter = parseCoursesFilter(args);
  const strictDepth = !args.includes('--no-strict-depth');
  const summary = validateAllContent(filter, strictDepth);
  console.log(
    `Validated ${summary.courseCount} courses, ${summary.lessonCount} lessons, ${summary.challengeCount} challenges, ${summary.drillCount} drills, ${summary.runnableExampleCount} runnable examples${strictDepth ? ' (strict depth passed)' : ''}.`,
  );
}
