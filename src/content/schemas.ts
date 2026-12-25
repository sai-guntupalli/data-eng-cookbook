import { z } from 'zod';

export const CourseCategorySchema = z.enum([
  'Foundations',
  'Processing & Streaming',
  'Warehouses & Lakehouse',
  'Orchestration & Transform',
  'Developer Systems & DevOps',
  'Cloud & Infrastructure',
  'ML, AI & Agentic Systems',
  'Architecture & System Design',
]);
export type CourseCategory = z.infer<typeof CourseCategorySchema>;

export const EngineTypeSchema = z.enum(['sql', 'snowflake', 'python', 'pyspark', 'hybrid']);
export type EngineType = z.infer<typeof EngineTypeSchema>;

export const RuntimeSchema = z.enum(['sql', 'snowflake', 'python', 'pyspark']);
export type RuntimeKind = z.infer<typeof RuntimeSchema>;

export const TableDataSchema = z.object({
  name: z.string().min(1).optional(),
  columns: z.array(z.string().min(1)).min(1),
  rows: z.array(z.array(z.union([z.string(), z.number(), z.boolean(), z.null()]))),
});
export type TableData = z.infer<typeof TableDataSchema>;

export const CourseLessonRefSchema = z.object({
  slug: z.string().min(1),
  title: z.string().min(1),
  file: z.string().min(1),
});

export const CourseModuleRefSchema = z.object({
  id: z.string().min(1),
  order: z.number().int().positive(),
  title: z.string().min(1),
  lessons: z.array(CourseLessonRefSchema).min(1),
});

export const CourseMetaSchema = z.object({
  slug: z.string().regex(/^[a-z0-9-]+$/),
  order: z.number().int().positive(),
  title: z.string().min(1),
  shortTitle: z.string().min(1),
  category: CourseCategorySchema,
  engineType: EngineTypeSchema,
  engineLabel: z.string().min(1),
  accentColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
  summary: z.string().min(10),
  tags: z.array(z.string().min(1)).min(2),
  modules: z.array(CourseModuleRefSchema).min(1),
});
export type CourseMeta = z.infer<typeof CourseMetaSchema>;

export const DatasetEntrySchema = z.object({
  description: z.string().min(1),
  setupSql: z.string().optional(),
  setupPython: z.string().optional(),
});

export const DatasetMapSchema = z.record(z.string().min(1), DatasetEntrySchema);
export type DatasetMap = z.infer<typeof DatasetMapSchema>;

export const LessonFrontmatterSchema = z.object({
  id: z.string().min(1),
  moduleId: z.string().min(1),
  order: z.number().int().positive(),
  title: z.string().min(1),
  estimatedMinutes: z.number().int().positive(),
  tags: z.array(z.string().min(1)).default([]),
  linkedChallengeIds: z.array(z.string().min(1)).default([]),
});
export type LessonFrontmatter = z.infer<typeof LessonFrontmatterSchema>;

export const ChallengeComparisonSchema = z.object({
  orderMatters: z.boolean().default(false),
  caseSensitiveColumns: z.boolean().default(false),
  floatTolerance: z.number().nonnegative().default(1e-6),
});
export type ChallengeComparison = z.infer<typeof ChallengeComparisonSchema>;

export const ChallengeTestSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  isHidden: z.boolean().default(false),
  setupSql: z.string().optional(),
  setupPython: z.string().optional(),
  argsJson: z.string().optional(),
  expected: z.union([
    TableDataSchema,
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(z.unknown()),
    z.record(z.unknown()),
  ]),
});
export type ChallengeTest = z.infer<typeof ChallengeTestSchema>;

export const WalkthroughArrayCellSchema = z.object({
  index: z.union([z.number(), z.string()]),
  value: z.union([z.string(), z.number(), z.boolean(), z.null()]),
  state: z.enum(['default', 'active', 'matched', 'window', 'muted']).default('default'),
  pointer: z.string().min(1).optional(),
});
export type WalkthroughArrayCell = z.infer<typeof WalkthroughArrayCellSchema>;

export const WalkthroughTableRowSchema = z.object({
  cells: z.array(z.union([z.string(), z.number(), z.boolean(), z.null()])),
  badge: z.string().min(1).optional(),
  state: z.enum(['default', 'active', 'matched', 'dropped']).default('default'),
});
export type WalkthroughTableRow = z.infer<typeof WalkthroughTableRowSchema>;

export const WalkthroughFlowNodeSchema = z.object({
  label: z.string().min(1),
  detail: z.string().optional(),
  tone: z.enum(['default', 'primary', 'success', 'warning', 'danger']).default('default'),
});
export type WalkthroughFlowNode = z.infer<typeof WalkthroughFlowNodeSchema>;

export const WalkthroughKVSchema = z.object({
  key: z.string().min(1),
  value: z.string(),
});
export type WalkthroughKV = z.infer<typeof WalkthroughKVSchema>;

export const WalkthroughStepSchema = z.object({
  title: z.string().min(1),
  summary: z.string().min(1),
  visualType: z.enum(['array', 'table', 'pipeline', 'bars', 'cards']).optional(),
  arrayCells: z.array(WalkthroughArrayCellSchema).optional(),
  tableRows: z
    .object({
      columns: z.array(z.string().min(1)).min(1),
      rows: z.array(WalkthroughTableRowSchema),
    })
    .optional(),
  flowNodes: z.array(WalkthroughFlowNodeSchema).optional(),
  keyValueState: z.array(WalkthroughKVSchema).optional(),
  takeaway: z.string().optional(),
});
export type WalkthroughStep = z.infer<typeof WalkthroughStepSchema>;

export const ChallengeWalkthroughSchema = z.object({
  mentalModel: z.string().min(1),
  timeComplexity: z.string().optional(),
  spaceComplexity: z.string().optional(),
  steps: z.array(WalkthroughStepSchema).min(2),
});
export type ChallengeWalkthrough = z.infer<typeof ChallengeWalkthroughSchema>;

export const ChallengeSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  difficulty: z.enum(['Easy', 'Medium', 'Hard']),
  pattern: z.string().min(1),
  style: z.enum(['leetcode', 'scenario']),
  runtime: RuntimeSchema,
  packages: z.array(z.string().min(1)).optional(),
  prompt: z.string().min(10),
  sampleInput: z.array(TableDataSchema).min(1),
  expectedOutput: TableDataSchema,
  hint: z.string().min(5),
  hints: z.array(z.string().min(5)).optional(),
  starterCode: z.string().min(1),
  solutionCode: z.string().min(1),
  solutionExplanation: z.string().min(10).optional(),
  walkthrough: ChallengeWalkthroughSchema.optional(),
  entryFn: z.string().min(1).optional(),
  setupSql: z.string().optional(),
  setupPython: z.string().optional(),
  comparison: ChallengeComparisonSchema.default({
    orderMatters: false,
    caseSensitiveColumns: false,
    floatTolerance: 1e-6,
  }),
  tests: z.array(ChallengeTestSchema).min(2),
});
export type Challenge = z.infer<typeof ChallengeSchema>;

export const ChallengeFileSchema = z.array(ChallengeSchema);

export const DrillDifficultySchema = z.enum(['Foundations', 'Intermediate', 'Deep Dive']);
export type DrillDifficulty = z.infer<typeof DrillDifficultySchema>;

export const DrillSchema = z.object({
  id: z.string().min(1),
  difficulty: DrillDifficultySchema,
  topic: z.string().min(1),
  question: z.string().min(10),
  interviewerLooksFor: z.string().min(5).optional(),
  modelAnswer: z.string().min(10).optional(),
  rubric: z.array(z.string().min(5)).min(1),
  relatedLesson: z.string().optional(),
});
export type Drill = z.infer<typeof DrillSchema>;

export const DrillFileSchema = z.array(DrillSchema);

export const SearchEntrySchema = z.object({
  id: z.string(),
  kind: z.enum(['course', 'lesson', 'challenge', 'drill']),
  courseSlug: z.string(),
  courseTitle: z.string(),
  title: z.string(),
  subtitle: z.string(),
  tags: z.array(z.string()),
  tab: z.enum(['learn', 'lab', 'drills']),
  itemId: z.string().optional(),
});
export type SearchEntry = z.infer<typeof SearchEntrySchema>;

export const VisualToneSchema = z.enum(['default', 'primary', 'success', 'warning', 'danger']);
export type VisualTone = z.infer<typeof VisualToneSchema>;

export const ConceptVisualStepSchema = z.object({
  layout: z.enum(['cluster', 'shuffle', 'pipeline', 'table', 'bars', 'lanes']),
  title: z.string().min(1),
  summary: z.string().min(1),
  takeaway: z.string().optional(),
  nodes: z
    .array(
      z.object({
        label: z.string().min(1),
        detail: z.string().optional(),
        badge: z.string().optional(),
        tone: VisualToneSchema.default('default'),
      }),
    )
    .optional(),
  cluster: z
    .object({
      coordinator: z.object({
        label: z.string().min(1),
        detail: z.string().optional(),
        badges: z.array(z.string()).optional(),
      }),
      workers: z.array(
        z.object({
          label: z.string().min(1),
          detail: z.string().optional(),
          slots: z.array(
            z.object({
              label: z.string().min(1),
              tone: VisualToneSchema.default('primary'),
            }),
          ),
        }),
      ),
    })
    .optional(),
  shuffle: z
    .object({
      leftTitle: z.string().min(1),
      rightTitle: z.string().min(1),
      boundaryLabel: z.string().min(1),
      leftGroups: z.array(
        z.object({
          label: z.string().min(1),
          items: z.array(
            z.object({
              label: z.string().min(1),
              keyGroup: z.enum(['a', 'b', 'c', 'd']),
            }),
          ),
        }),
      ),
      rightGroups: z.array(
        z.object({
          label: z.string().min(1),
          items: z.array(
            z.object({
              label: z.string().min(1),
              keyGroup: z.enum(['a', 'b', 'c', 'd']),
            }),
          ),
        }),
      ),
    })
    .optional(),
  table: z
    .object({
      columns: z.array(z.string().min(1)).min(1),
      rows: z.array(WalkthroughTableRowSchema),
    })
    .optional(),
  bars: z
    .array(
      z.object({
        label: z.string().min(1),
        value: z.number().nonnegative(),
        displayValue: z.string().optional(),
        tone: VisualToneSchema.default('primary'),
        note: z.string().optional(),
      }),
    )
    .optional(),
  lanes: z
    .array(
      z.object({
        label: z.string().min(1),
        tone: VisualToneSchema.default('primary'),
        events: z.array(
          z.object({
            label: z.string().min(1),
            detail: z.string().optional(),
            state: z.enum(['default', 'active', 'matched', 'warning', 'dropped']).default('default'),
          }),
        ),
      }),
    )
    .optional(),
  metrics: z.array(WalkthroughKVSchema).optional(),
});
export type ConceptVisualStep = z.infer<typeof ConceptVisualStepSchema>;

export const ConceptVisualSchema = z.object({
  lessonId: z.string().min(1),
  title: z.string().min(1),
  subtitle: z.string().min(1),
  anchorHeading: z.string().min(1).optional(),
  steps: z.array(ConceptVisualStepSchema).min(2),
});
export type ConceptVisual = z.infer<typeof ConceptVisualSchema>;

export const ConceptVisualMapSchema = z.array(ConceptVisualSchema);
