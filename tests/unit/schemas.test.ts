import { describe, expect, it } from 'vitest';
import {
  ChallengeSchema,
  CourseMetaSchema,
  DrillSchema,
} from '../../src/content/schemas';
import { parseLessonMarkdown } from '../../src/content/markdown';

describe('content schemas and markdown parser', () => {
  it('validates a V2 ordered course metadata definition', () => {
    const parsed = CourseMetaSchema.parse({
      slug: 'sql',
      order: 1,
      title: 'SQL',
      shortTitle: 'SQL',
      category: 'Foundations',
      engineType: 'sql',
      engineLabel: 'Interactive SQL Lab',
      accentColor: '#1A73E8',
      summary: 'Complete A-Z SQL mastery from query fundamentals to performance tuning.',
      tags: ['Window Functions', 'CTEs'],
      modules: [
        {
          id: 'mod-1',
          order: 1,
          title: 'Foundations',
          lessons: [{ slug: 'select-basics', title: 'SELECT Basics', file: '01-select.md' }],
        },
      ],
    });
    expect(parsed.slug).toBe('sql');
    expect(parsed.order).toBe(1);
  });

  it('rejects a challenge with fewer than 2 test cases', () => {
    expect(() =>
      ChallengeSchema.parse({
        id: 'sql-1',
        title: 'Test',
        difficulty: 'Easy',
        pattern: 'Window Functions',
        style: 'leetcode',
        runtime: 'sql',
        prompt: 'Find the top earners in each department.',
        sampleInput: [{ name: 'emp', columns: ['id'], rows: [[1]] }],
        expectedOutput: { columns: ['id'], rows: [[1]] },
        hint: 'Use DENSE_RANK().',
        starterCode: 'SELECT 1;',
        solutionCode: 'SELECT 1;',
        tests: [{ id: 't1', name: 'Only one', expected: { columns: ['id'], rows: [[1]] } }],
      }),
    ).toThrow();
  });

  it('validates V2 drill difficulties and optional structured modelAnswer', () => {
    const drill = DrillSchema.parse({
      id: 'd1',
      difficulty: 'Intermediate',
      topic: 'Joins',
      question: 'Why does a WHERE filter on the right table turn a LEFT JOIN into an INNER JOIN?',
      interviewerLooksFor: 'Clear explanation of ON vs WHERE evaluation order and NULL comparisons.',
      modelAnswer: 'Filter right-table rows in `ON` before NULL padding happens.',
      rubric: ['WHERE runs after the join.', 'Move predicate into ON.'],
    });
    expect(drill.id).toBe('d1');
    expect(drill.difficulty).toBe('Intermediate');
  });

  it('parses frontmatter linkedChallengeIds, diagram blocks, runnable blocks, and reference blocks', () => {
    const md = `---
id: sf-json
moduleId: mod-4
order: 2
title: Semi-Structured JSON & FLATTEN
estimatedMinutes: 8
tags: [VARIANT, FLATTEN, JSON]
linkedChallengeIds: [sf-lab-1]
---

## What It Is & Why It Matters
Query nested JSON payloads cleanly.

\`\`\`diagram title="JOIN Execution Flow"
[Left Table] + [Right Table filtered by ON] -> [WHERE]
\`\`\`

\`\`\`
Expected tabular output line
\`\`\`

\`\`\`sql runnable="snowflake" dataset="orders_json" label="Explode nested items"
SELECT order_id, payload:customer::STRING AS customer FROM raw_orders;
\`\`\`

\`\`\`sql reference="Snowflake DDL"
CREATE WAREHOUSE etl_wh WAREHOUSE_SIZE = 'LARGE';
\`\`\`
`;

    const parsed = parseLessonMarkdown(md);
    expect(parsed.frontmatter.id).toBe('sf-json');
    expect(parsed.frontmatter.tags).toEqual(['VARIANT', 'FLATTEN', 'JSON']);
    expect(parsed.frontmatter.linkedChallengeIds).toEqual(['sf-lab-1']);
    expect(parsed.runnableBlocks).toHaveLength(1);
    expect(parsed.runnableBlocks[0]?.runtime).toBe('snowflake');
    expect(parsed.runnableBlocks[0]?.dataset).toBe('orders_json');
    expect(parsed.segments.some((s) => s.type === 'code' && s.block.mode === 'diagram')).toBe(
      true,
    );
    expect(parsed.segments.some((s) => s.type === 'code' && s.block.mode === 'output')).toBe(
      true,
    );
    expect(parsed.segments.some((s) => s.type === 'code' && s.block.mode === 'reference')).toBe(
      true,
    );
  });
});
