import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DataTable } from '../../src/components/DataTable';
import { CodeBlock } from '../../src/components/CodeBlock';
import { ConceptVisualizer } from '../../src/components/ConceptVisualizer';
import { SparkSaltingMotion } from '../../src/components/motion/SparkSaltingMotion';
import { getMotionExplainer, MOTION_EXPLAINER_IDS } from '../../src/components/motion';
import { TestDiffView } from '../../src/components/course/TestDiffView';
import { DiagramBlock } from '../../src/components/DiagramBlock';
import { ChallengeBrowser } from '../../src/components/course/ChallengeBrowser';
import { CoreConceptsTab } from '../../src/components/course/CoreConceptsTab';
import { MarkdownLessonRenderer } from '../../src/components/MarkdownLessonRenderer';
import { PracticeLabTab } from '../../src/components/course/PracticeLabTab';
import {
  buildPySparkExamples,
  extractPythonParamNames,
  formatPythonLiteral,
} from '../../src/components/course/pythonExamples';
import { AppProvider } from '../../src/context/AppContext';
import { AppHeader } from '../../src/components/AppHeader';
import { CommandPalette } from '../../src/components/CommandPalette';
import { HomeHubPage } from '../../src/pages/HomeHubPage';
import { MockInterviewPage } from '../../src/pages/MockInterviewPage';
import { ProblemBankPage } from '../../src/pages/ProblemBankPage';
import { SavedPage } from '../../src/pages/SavedPage';
import { DrillsTab } from '../../src/components/course/DrillsTab';
import type { LoadedCourse } from '../../src/content/loader';
import type { Challenge } from '../../src/content/schemas';
import * as engineFactory from '../../src/engines/factory';

const SAMPLE_CHALLENGES: Challenge[] = [
  {
    id: 'sql-1',
    title: 'Top 2 Earners',
    difficulty: 'Medium',
    pattern: 'Window Functions',
    style: 'leetcode',
    runtime: 'sql',
    prompt: 'Return the top 2 salaries per department.',
    sampleInput: [{ name: 'employees', columns: ['id', 'salary'], rows: [[1, 100]] }],
    expectedOutput: { columns: ['id', 'salary'], rows: [[1, 100]] },
    hint: 'Use DENSE_RANK().',
    hints: ['Partition by department.', 'Use DENSE_RANK().'],
    starterCode: 'SELECT 1;',
    solutionCode: 'SELECT 1;',
    solutionExplanation: 'Rank salaries per department using DENSE_RANK().',
    comparison: { orderMatters: false, caseSensitiveColumns: false, floatTolerance: 1e-6 },
    tests: [
      { id: 't1', name: 'Sample', isHidden: false, expected: { columns: ['id'], rows: [[1]] } },
      { id: 't2', name: 'Ties', isHidden: true, expected: { columns: ['id'], rows: [[1]] } },
    ],
  },
  {
    id: 'sql-2',
    title: 'Deduplicate CDC Events',
    difficulty: 'Hard',
    pattern: 'Deduplication',
    style: 'scenario',
    runtime: 'sql',
    prompt: 'Keep the latest event per ID.',
    sampleInput: [{ name: 'events', columns: ['id'], rows: [[1]] }],
    expectedOutput: { columns: ['id'], rows: [[1]] },
    hint: 'Use ROW_NUMBER().',
    starterCode: 'SELECT 1;',
    solutionCode: 'SELECT 1;',
    comparison: { orderMatters: false, caseSensitiveColumns: false, floatTolerance: 1e-6 },
    tests: [
      { id: 't1', name: 'Sample', isHidden: false, expected: { columns: ['id'], rows: [[1]] } },
      { id: 't2', name: 'Ties', isHidden: true, expected: { columns: ['id'], rows: [[1]] } },
    ],
  },
];

describe('UI components', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.dataset.theme = 'light';
  });

  it('DataTable renders columns, rows, and NULL cells', () => {
    render(
      <DataTable
        table={{
          name: 'orders',
          columns: ['order_id', 'sku'],
          rows: [
            [101, 'A1'],
            [102, null],
          ],
        }}
      />,
    );
    expect(screen.getByText('orders')).toBeInTheDocument();
    expect(screen.getByText('order_id')).toBeInTheDocument();
    expect(screen.getByText('101')).toBeInTheDocument();
    expect(screen.getByText('NULL')).toBeInTheDocument();
  });

  it('DiagramBlock renders visual flow cleanly without TEXT badge or Copy button', () => {
    render(<DiagramBlock title="Pipeline Flow" content="Source -> Transform -> Sink" />);
    expect(screen.getByText('Pipeline Flow')).toBeInTheDocument();
    expect(screen.getByTestId('diagram-flow-cards')).toHaveTextContent('Source');
    expect(screen.getByTestId('diagram-flow-cards')).toHaveTextContent('Transform');
    expect(screen.getByTestId('diagram-flow-cards')).toHaveTextContent('Sink');
    fireEvent.click(screen.getByRole('button', { name: 'ASCII' }));
    expect(screen.getByText('Source -> Transform -> Sink')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /copy/i })).not.toBeInTheDocument();
    expect(screen.queryByText('TEXT')).not.toBeInTheDocument();
  });

  it('CodeBlock copies code, toggles View Setup, renders output cleanly, and runs via ExecutionAdapter', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });

    const runSQL = vi.fn().mockResolvedValue({
      ok: true,
      stdout: '',
      durationMs: 12,
      table: { columns: ['res'], rows: [[99]] },
    });
    vi.spyOn(engineFactory, 'getExecutionAdapter').mockReturnValue({
      mode: 'browser',
      runSQL,
      runPython: vi.fn(),
      dispose: vi.fn(),
    });

    render(
      <>
        <CodeBlock
          code="SELECT res FROM sample_tbl;"
          language="sql"
          mode="runnable"
          runtime="sql"
          dataset="sample"
          datasets={{
            sample: {
              description: 'Sample table',
              setupSql: 'CREATE TABLE sample_tbl (res INT); INSERT INTO sample_tbl VALUES (99);',
            },
          }}
        />
        <CodeBlock code="99" language="text" mode="output" />
      </>,
    );

    expect(screen.queryByText('TEXT')).not.toBeInTheDocument();
    expect(screen.getByTestId('output-block')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /view setup/i }));
    expect(screen.getByTestId('dataset-setup-panel')).toBeInTheDocument();
    expect(screen.getByText(/CREATE TABLE sample_tbl/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^copy$/i }));
    expect(writeText).toHaveBeenCalledWith('SELECT res FROM sample_tbl;');

    fireEvent.click(screen.getByRole('button', { name: /run example/i }));
    await waitFor(() => {
      expect(screen.getAllByText('99').length).toBeGreaterThanOrEqual(2);
    });
    expect(runSQL).toHaveBeenCalledTimes(1);
  });

  it('ChallengeBrowser opens fullscreen Problem Bank modal and filters by difficulty, style, and solved status', () => {
    const onSelect = vi.fn();
    render(
      <ChallengeBrowser
        challenges={SAMPLE_CHALLENGES}
        activeChallengeId="sql-1"
        solvedIds={new Set(['sql-1'])}
        onSelect={onSelect}
      />,
    );

    expect(screen.getByText('1 / 2 solved')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open problem list' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open problem list' }));

    const modal = screen.getByTestId('problem-list-modal');
    expect(modal).toBeInTheDocument();
    expect(modal).toHaveTextContent('Problem Bank (2 of 2)');
    expect(modal).toHaveTextContent('Top 2 Earners');
    expect(modal).toHaveTextContent('Deduplicate CDC Events');

    fireEvent.change(screen.getByLabelText('Filter by style'), {
      target: { value: 'scenario' },
    });
    expect(modal).not.toHaveTextContent('Top 2 Earners');
    expect(modal).toHaveTextContent('Deduplicate CDC Events');

    fireEvent.change(screen.getByLabelText('Filter by style'), { target: { value: 'All' } });
    fireEvent.click(screen.getByRole('button', { name: /^Solved$/ }));
    expect(modal).toHaveTextContent('Top 2 Earners');
    expect(modal).not.toHaveTextContent('Deduplicate CDC Events');

    fireEvent.click(screen.getByRole('button', { name: 'Top 2 Earners' }));
    expect(onSelect).toHaveBeenCalledWith('sql-1');
    expect(screen.queryByTestId('problem-list-modal')).not.toBeInTheDocument();
  });

  it('AppHeader toggles Light/Dark theme and HomeHubPage omits internal tech clutter', async () => {
    render(
      <MemoryRouter>
        <AppProvider>
          <AppHeader onOpenSearch={vi.fn()} />
          <HomeHubPage />
        </AppProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByLabelText('Global search')).toBeInTheDocument();
    });
    expect(screen.queryByText(/In-Browser Runtimes/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/5-Min Warmup/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/WASM Ready/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Senior Prep/i)).not.toBeInTheDocument();

    expect(document.documentElement.dataset.theme).toBe('light');
    fireEvent.click(screen.getByRole('button', { name: /switch to dark mode/i }));
    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  it('CoreConceptsTab toggles collapsible curriculum sidebar and persists state', async () => {
    const mockCourse: LoadedCourse = {
      meta: {
        slug: 'sql',
        order: 1,
        title: 'SQL',
        shortTitle: 'SQL',
        category: 'Foundations',
        engineType: 'sql',
        engineLabel: 'SQL Lab',
        accentColor: '#1a73e8',
        summary: 'SQL mastery across query fundamentals and tuning.',
        tags: ['SQL', 'Queries'],
        modules: [
          {
            id: 'mod-1',
            order: 1,
            title: 'Core Foundations',
            lessons: [{ slug: 'query-order', title: 'Query Order', file: '1.1-test.md' }],
          },
        ],
      },
      datasets: {},
      lessonsByFile: {
        '1.1-test.md': {
          frontmatter: {
            id: 'sql-1',
            moduleId: 'mod-1',
            order: 1,
            title: 'Query Order',
            estimatedMinutes: 10,
            tags: ['SQL'],
            linkedChallengeIds: [],
          },
          body: '## Why Query Order Matters\n\nText here.',
          segments: [{ type: 'markdown', content: '## Why Query Order Matters\n\nText here.' }],
          runnableBlocks: [],
        },
      },
      challenges: [],
      drills: [],
    };

    render(
      <MemoryRouter>
        <AppProvider>
          <CoreConceptsTab course={mockCourse} onSelectLesson={vi.fn()} />
        </AppProvider>
      </MemoryRouter>,
    );

    expect(screen.getByTestId('learn-sidebar')).toBeInTheDocument();
    expect(screen.getByLabelText('Filter lessons')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Collapse curriculum sidebar' }));
    expect(screen.queryByTestId('learn-sidebar')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Expand curriculum sidebar' }));
    expect(screen.getByTestId('learn-sidebar')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Bookmark lesson' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Remove lesson bookmark' })).toBeInTheDocument();
    });
  });

  it('CommandPalette searches tracks/lessons and SavedPage lists bookmarked items', async () => {
    const onClose = vi.fn();
    const { unmount } = render(
      <MemoryRouter>
        <AppProvider>
          <CommandPalette open onClose={onClose} />
        </AppProvider>
      </MemoryRouter>,
    );

    const palette = screen.getByTestId('command-palette');
    expect(palette).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Search cookbook'), {
      target: { value: 'Snowflake' },
    });
    expect(palette).toHaveTextContent('Snowflake');
    const firstResultBtn = palette.querySelector('ul button');
    expect(firstResultBtn).toHaveTextContent(/^Snowflake/);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    unmount();

    const { unmount: unmountSaved } = render(
      <MemoryRouter>
        <AppProvider>
          <SavedPage />
        </AppProvider>
      </MemoryRouter>,
    );
    expect(screen.getByText('No saved items yet')).toBeInTheDocument();
    unmountSaved();

    const onJump = vi.fn();
    render(
      <MemoryRouter>
        <AppProvider>
          <DrillsTab
            courseSlug="sql"
            onJumpToLesson={onJump}
            drills={[
              {
                id: 'd-test',
                difficulty: 'Intermediate',
                topic: 'Joins',
                question: 'Why does `LEFT JOIN` with `WHERE` drop rows?',
                interviewerLooksFor: 'Check `ON` vs `WHERE` order.',
                rubric: ['Explain `ON` null padding.'],
                relatedLesson: 'sql-outer-joins',
              },
            ]}
          />
        </AppProvider>
      </MemoryRouter>,
    );
    expect(screen.getByText('LEFT JOIN')).toBeInTheDocument();
    expect(screen.getByText('LEFT JOIN').tagName).toBe('CODE');
    fireEvent.click(screen.getByRole('button', { name: /review related lesson/i }));
    expect(onJump).toHaveBeenCalledWith('sql-outer-joins');
  });

  it('ChallengeBrowser collapses filter list while keeping bank header visible, and PracticeLabTab supports Focus Mode & resizers', () => {
    const courseForLab: LoadedCourse = {
      meta: {
        slug: 'sql',
        order: 1,
        title: 'SQL',
        shortTitle: 'SQL',
        category: 'Foundations',
        engineType: 'sql',
        engineLabel: 'SQL Lab',
        accentColor: '#1a73e8',
        summary: 'SQL mastery across query fundamentals and tuning.',
        tags: ['SQL', 'Queries'],
        modules: [],
      },
      datasets: {},
      lessonsByFile: {},
      challenges: SAMPLE_CHALLENGES,
      drills: [],
    };

    render(
      <MemoryRouter>
        <AppProvider>
          <PracticeLabTab
            course={courseForLab}
            activeChallengeId="sql-1"
            onSelectChallenge={vi.fn()}
          />
        </AppProvider>
      </MemoryRouter>,
    );

    expect(screen.getByText('0 / 2 solved')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open problem list' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previous challenge' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Next challenge' })).toBeEnabled();

    expect(screen.getByTestId('lab-problem-panel')).toBeInTheDocument();
    expect(screen.getByTestId('lab-horizontal-resizer')).toBeInTheDocument();
    expect(screen.getByTestId('lab-editor-resizer')).toBeInTheDocument();
    expect(screen.getByTestId('lab-output-resizer')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Enter focus mode' }));
    expect(screen.queryByTestId('lab-problem-panel')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Exit focus mode' }));
    expect(screen.getByTestId('lab-problem-panel')).toBeInTheDocument();
  });

  it('PracticeLabTab clearly labels Console Output and formats Python null return value as None', async () => {
    const runPython = vi.fn().mockResolvedValue({
      ok: true,
      stdout: 'hi\n',
      value: null,
      durationMs: 2,
    });
    vi.spyOn(engineFactory, 'getExecutionAdapter').mockReturnValue({
      mode: 'browser',
      runSQL: vi.fn(),
      runPython,
      dispose: vi.fn(),
    });

    const pyCourse: LoadedCourse = {
      meta: {
        slug: 'pyspark',
        order: 4,
        title: 'PySpark',
        shortTitle: 'PySpark',
        category: 'Processing & Streaming',
        engineType: 'pyspark',
        engineLabel: 'PySpark Practice Lab',
        accentColor: '#e37400',
        summary: 'PySpark fundamentals and transformations.',
        tags: ['PySpark', 'Spark'],
        modules: [],
      },
      datasets: {},
      lessonsByFile: {},
      challenges: [
        {
          id: 'spark-1',
          title: 'Top K Salaries',
          difficulty: 'Medium',
          pattern: 'Window Functions',
          style: 'leetcode',
          runtime: 'pyspark',
          prompt:
            'Find the highest-paid employees per department.\n\n- Keep only the top `k` earners in each department.\n- Return columns `id` ordered ascending.',
          sampleInput: [{ name: 'employees_df', columns: ['id'], rows: [[1]] }],
          expectedOutput: { columns: ['id'], rows: [[1]] },
          hint: 'Use Window.',
          starterCode: 'def top_k(employees_df, k):\n    print("hi")\n    pass',
          solutionCode: 'def top_k(employees_df, k):\n    return employees_df',
          entryFn: 'top_k',
          comparison: { orderMatters: false, caseSensitiveColumns: false, floatTolerance: 1e-6 },
          tests: [{ id: 't1', name: 'Sample', isHidden: false, expected: { columns: ['id'], rows: [[1]] } }],
        },
      ],
      drills: [],
    };

    render(
      <MemoryRouter>
        <AppProvider>
          <PracticeLabTab
            course={pyCourse}
            activeChallengeId="spark-1"
            onSelectChallenge={vi.fn()}
          />
        </AppProvider>
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Run' }));
    await waitFor(() => {
      expect(screen.getByText('Console Output (stdout)')).toBeInTheDocument();
    });
    const promptEl = screen.getByTestId('challenge-prompt');
    expect(promptEl.querySelectorAll('li')).toHaveLength(2);
    expect(promptEl.querySelector('code')).toHaveTextContent('k');
    expect(screen.getByText('hi')).toBeInTheDocument();
    expect(screen.getByText('Return Value')).toBeInTheDocument();
    expect(screen.getByText('None')).toBeInTheDocument();
    expect(screen.queryByText(/^null$/)).not.toBeInTheDocument();
  });

  it('ChallengeBrowser supports Prev/Next navigation across problems and Easy-to-Hard category sorting + sortable headers', () => {
    const onSelect = vi.fn();
    const multiDifficulty: Challenge[] = [
      { ...SAMPLE_CHALLENGES[1]!, id: 'c-hard', title: 'Hard Window', difficulty: 'Hard', pattern: 'Joins' },
      { ...SAMPLE_CHALLENGES[0]!, id: 'c-easy', title: 'Easy Join', difficulty: 'Easy', pattern: 'Joins' },
      { ...SAMPLE_CHALLENGES[0]!, id: 'c-med', title: 'Medium Join', difficulty: 'Medium', pattern: 'Joins' },
    ];
    render(
      <ChallengeBrowser
        challenges={multiDifficulty}
        activeChallengeId="c-hard"
        solvedIds={new Set()}
        onSelect={onSelect}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Next challenge' }));
    expect(onSelect).toHaveBeenCalledWith('c-easy');

    fireEvent.click(screen.getByRole('button', { name: 'Open problem list' }));
    const modal = screen.getByTestId('problem-list-modal');
    expect(modal).toBeInTheDocument();

    // Clicking the Category chip auto-sorts Easy -> Medium -> Hard
    fireEvent.click(screen.getByRole('button', { name: 'Joins (3)' }));
    const rowsAfterCat = Array.from(modal.querySelectorAll('tbody tr'));
    expect(rowsAfterCat[0]).toHaveTextContent('Easy Join');
    expect(rowsAfterCat[1]).toHaveTextContent('Medium Join');
    expect(rowsAfterCat[2]).toHaveTextContent('Hard Window');

    // Clicking the Level header toggles descending (Hard -> Medium -> Easy)
    const levelHeaderBtn = modal.querySelector('th:nth-child(6) button')!;
    fireEvent.click(levelHeaderBtn);
    const rowsDesc = Array.from(modal.querySelectorAll('tbody tr'));
    expect(rowsDesc[0]).toHaveTextContent('Hard Window');
    expect(rowsDesc[2]).toHaveTextContent('Easy Join');
  });

  it('ProblemBankPage lists all coding problems across tracks and supports Track/Category filters & sortable headers', () => {
    render(
      <MemoryRouter>
        <AppProvider>
          <ProblemBankPage />
        </AppProvider>
      </MemoryRouter>,
    );

    const table = screen.getByTestId('global-problem-table');
    expect(table).toBeInTheDocument();
    expect(screen.getByText(/All Coding Problems \(\d+\)/)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Filter by track'), { target: { value: 'pyspark' } });
    expect(screen.getByText(/Showing 65 of \d+ problems/)).toBeInTheDocument();
    expect(table).toHaveTextContent('PySpark');

    fireEvent.change(screen.getByLabelText('Filter all by category'), {
      target: { value: 'Joins' },
    });
    expect(table).toHaveTextContent('Joins');
    expect(table.querySelector('th[aria-sort="ascending"]')).toBeInTheDocument();
  });

  it('MarkdownLessonRenderer renders section jump pills and Wrong/Right card classes', () => {
    const { container } = render(
      <MarkdownLessonRenderer
        datasets={{}}
        segments={[
          {
            type: 'markdown',
            content: [
              '## First Topic',
              '',
              'Short summary paragraph.',
              '',
              '## Second Topic',
              '',
              '> **Key Idea:** Concise callout note.',
              '',
              '## Common Mistakes (Wrong vs. Right)',
              '',
              '- ❌ **Wrong:** Mixing old files.',
              '- ✅ **Right:** Swapping one metadata pointer atomically.',
            ].join('\n'),
          },
        ]}
      />,
    );

    const toc = screen.getByTestId('lesson-toc');
    expect(toc.tagName).toBe('DETAILS');
    expect(toc).not.toHaveAttribute('open');
    expect(toc).toHaveTextContent('On this page');
    expect(toc).toHaveTextContent('3 sections');
    expect(toc).toHaveTextContent('First Topic');
    expect(toc).toHaveTextContent('Second Topic');
    expect(container.querySelectorAll('h2[id^="sec-"]')).toHaveLength(3);
    expect(container.querySelectorAll('li.lesson-wrong-item')).toHaveLength(1);
    expect(container.querySelectorAll('li.lesson-right-item')).toHaveLength(1);
  });

  it('MarkdownLessonRenderer injects inlineVisual right inside the matching topic section', () => {
    render(
      <MarkdownLessonRenderer
        datasets={{}}
        inlineVisual={{
          node: <div data-testid="custom-inline-viz">Inline Salting Explainer</div>,
          afterHeading: 'Key Salting',
        }}
        segments={[
          {
            type: 'markdown',
            content: [
              '## Intro',
              '',
              'Opening context paragraph.',
              '',
              '## Technique 1: Key Salting',
              '',
              'Salting breaks hot keys into buckets.',
              '',
              '- Stage 1 distributes rows.',
            ].join('\n'),
          },
        ]}
      />,
    );

    const visual = screen.getByTestId('inline-lesson-visual');
    expect(visual).toHaveTextContent('Inline Salting Explainer');
    const heading = screen.getByRole('heading', { name: /Key Salting/i });
    const listItem = screen.getByText(/Stage 1 distributes rows/i);
    // Heading precedes visual, and visual precedes the bullet list inside that section
    expect(heading.compareDocumentPosition(visual) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(visual.compareDocumentPosition(listItem) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('extractPythonParamNames and formatPythonLiteral format Python examples cleanly', () => {
    expect(
      extractPythonParamNames(
        'def flatten_json(doc: dict[str, list[int]], sep: str = ".") -> dict:',
        'flatten_json',
      ),
    ).toEqual(['doc', 'sep']);

    expect(formatPythonLiteral([2, 7, 11, 15])).toBe('[2, 7, 11, 15]');
    expect(formatPythonLiteral({ ok: true, missing: null })).toBe('{"ok": True, "missing": None}');
  });

  it('PracticeLabTab renders LeetCode-style Python Example cards instead of fake tabular input/output', () => {
    const pyChallenge: Challenge = {
      id: 'py-lc-two-sum',
      title: 'Two Sum / Pair Reconciliation',
      difficulty: 'Easy',
      pattern: 'Hash Maps & Sets',
      style: 'leetcode',
      runtime: 'python',
      prompt: 'Find indices `[i, j]` whose values sum to `target`.',
      sampleInput: [
        {
          name: 'nums & target',
          columns: ['idx', 'val', 'target'],
          rows: [
            [0, 2, 9],
            [1, 7, 9],
          ],
        },
      ],
      expectedOutput: { name: 'indices', columns: ['i', 'j'], rows: [[0, 1]] },
      hint: 'Store seen values.',
      starterCode: 'def two_sum(nums: list[int], target: int) -> list[int]:\n    pass\n',
      solutionCode: 'def two_sum(nums: list[int], target: int) -> list[int]:\n    return [0, 1]\n',
      entryFn: 'two_sum',
      comparison: { orderMatters: true, caseSensitiveColumns: false, floatTolerance: 1e-6 },
      tests: [
        {
          id: 't1',
          name: 'basic match',
          isHidden: false,
          argsJson: '[[2, 7, 11, 15], 9]',
          expected: [0, 1],
        },
      ],
    };

    const pythonCourse: LoadedCourse = {
      meta: {
        slug: 'python',
        order: 2,
        title: 'Python',
        shortTitle: 'Python',
        category: 'Foundations',
        engineType: 'python',
        engineLabel: 'Interactive Python Lab',
        accentColor: '#0F9D58',
        summary: 'Python curriculum.',
        tags: ['Python', 'Algorithms'],
        modules: [],
      },
      datasets: {},
      lessonsByFile: {},
      challenges: [pyChallenge],
      drills: [],
    };

    render(
      <MemoryRouter>
        <AppProvider>
          <PracticeLabTab
            course={pythonCourse}
            activeChallengeId="py-lc-two-sum"
            onSelectChallenge={vi.fn()}
          />
        </AppProvider>
      </MemoryRouter>,
    );

    const card = screen.getByTestId('python-example-card');
    expect(card).toHaveTextContent('nums = [2, 7, 11, 15]');
    expect(card).toHaveTextContent('target = 9');
    expect(card).toHaveTextContent('[0, 1]');
    expect(screen.queryByText('Sample Input')).not.toBeInTheDocument();
  });

  it('PracticeLabTab renders unified PySpark Example card with Parameters and SQL Example card cleanly', () => {
    const sparkChallenge: Challenge = {
      id: 'spark-top-k',
      title: 'Top-K Salaries',
      difficulty: 'Medium',
      pattern: 'Window Functions',
      style: 'leetcode',
      runtime: 'pyspark',
      prompt: 'Return top `k` employees per department.',
      sampleInput: [
        {
          name: 'employees_df',
          columns: ['dept', 'salary'],
          rows: [['eng', 180]],
        },
      ],
      expectedOutput: { name: 'output', columns: ['dept', 'salary'], rows: [['eng', 180]] },
      hint: 'Use dense_rank().',
      starterCode: 'def top_k_per_dept(employees_df, k):\n    pass\n',
      solutionCode: 'def top_k_per_dept(employees_df, k):\n    return employees_df\n',
      entryFn: 'top_k_per_dept',
      comparison: { orderMatters: true, caseSensitiveColumns: false, floatTolerance: 1e-6 },
      tests: [
        {
          id: 't1',
          name: 'top 2 per dept',
          isHidden: false,
          argsJson: JSON.stringify({
            dataframes: [{ columns: ['dept', 'salary'], rows: [['eng', 180]] }],
            args: [2],
          }),
          expected: { columns: ['dept', 'salary'], rows: [['eng', 180]] },
        },
      ],
    };

    const built = buildPySparkExamples(sparkChallenge);
    expect(built).toHaveLength(1);
    expect(built[0]?.callPreview).toBe('top_k_per_dept(employees_df, k=2)');
    expect(built[0]?.params).toEqual([{ name: 'k', formatted: '2', isMultiline: false }]);

    const sparkCourse: LoadedCourse = {
      meta: {
        slug: 'pyspark',
        order: 4,
        title: 'PySpark',
        shortTitle: 'PySpark',
        category: 'Processing & Streaming',
        engineType: 'pyspark',
        engineLabel: 'PySpark Lab',
        accentColor: '#EA4335',
        summary: 'PySpark mastery.',
        tags: ['PySpark', 'Spark'],
        modules: [],
      },
      datasets: {},
      lessonsByFile: {},
      challenges: [sparkChallenge],
      drills: [],
    };

    const { unmount } = render(
      <MemoryRouter>
        <AppProvider>
          <PracticeLabTab
            course={sparkCourse}
            activeChallengeId="spark-top-k"
            onSelectChallenge={vi.fn()}
          />
        </AppProvider>
      </MemoryRouter>,
    );

    expect(screen.getByTestId('pyspark-example-card')).toHaveTextContent(
      'top_k_per_dept(employees_df, k=2)',
    );
    expect(screen.getByTestId('pyspark-example-params')).toHaveTextContent('k = 2');
    unmount();

    const sqlCourse: LoadedCourse = {
      ...sparkCourse,
      meta: { ...sparkCourse.meta, slug: 'sql', engineType: 'sql', engineLabel: 'SQL Lab' },
      challenges: SAMPLE_CHALLENGES,
    };
    const { unmount: unmountSql } = render(
      <MemoryRouter>
        <AppProvider>
          <PracticeLabTab
            course={sqlCourse}
            activeChallengeId="sql-1"
            onSelectChallenge={vi.fn()}
          />
        </AppProvider>
      </MemoryRouter>,
    );
    expect(screen.getByTestId('sql-example-card')).toHaveTextContent('Input Table');
    expect(screen.getByTestId('sql-example-card')).toHaveTextContent('Expected Output');
    unmountSql();

    render(
      <DataTable
        table={{
          name: 'users_df',
          columns: ['user_id', 'tags'],
          rows: [['u1', ['spark', 'sql'] as unknown as string]],
        }}
      />,
    );
    expect(screen.getByText('["spark","sql"]')).toBeInTheDocument();
  });

  it('PracticeLabTab opens interactive Visual Guide with bespoke traces and auto fallback', () => {
    const base = SAMPLE_CHALLENGES[0]!;
    const withWalkthrough: Challenge = {
      ...base,
      id: 'wt-custom',
      title: 'Two Sum Visual',
      walkthrough: {
        mentalModel: 'Scan once with a hash map.',
        timeComplexity: 'O(N)',
        spaceComplexity: 'O(N)',
        steps: [
          {
            title: 'Inspect first element',
            summary: 'Check complement for index 0.',
            visualType: 'array',
            arrayCells: [
              { index: 0, value: 2, state: 'active', pointer: 'i=0' },
              { index: 1, value: 7, state: 'default' },
            ],
            keyValueState: [{ key: 'seen', value: '{2: 0}' }],
          },
          {
            title: 'Match found',
            summary: 'Complement hit at index 1.',
            visualType: 'array',
            arrayCells: [
              { index: 0, value: 2, state: 'matched', pointer: 'seen[2]' },
              { index: 1, value: 7, state: 'matched', pointer: 'i=1' },
            ],
            keyValueState: [{ key: 'return', value: '[0, 1]' }],
          },
        ],
      },
    };
    const courseWithWt: LoadedCourse = {
      meta: {
        slug: 'python',
        order: 2,
        title: 'Python',
        shortTitle: 'Python',
        category: 'Foundations',
        engineType: 'python',
        engineLabel: 'Python Lab',
        accentColor: '#3776AB',
        summary: 'Python algorithms and data pipelines.',
        tags: ['Python', 'Algorithms'],
        modules: [],
      },
      datasets: {},
      lessonsByFile: {},
      challenges: [withWalkthrough, base],
      drills: [],
    };

    const { unmount } = render(
      <MemoryRouter>
        <AppProvider>
          <PracticeLabTab
            course={courseWithWt}
            activeChallengeId="wt-custom"
            onSelectChallenge={vi.fn()}
          />
        </AppProvider>
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Visual Guide' }));
    const panel = screen.getByTestId('problem-walkthrough');
    expect(panel).toHaveTextContent('Visual Story');
    expect(panel).toHaveTextContent('Interactive Trace');
    expect(screen.getByTestId('walkthrough-story-list')).toBeInTheDocument();
    // Both chapters visible simultaneously in Story mode
    expect(panel).toHaveTextContent('{2: 0}');
    expect(panel).toHaveTextContent('i=0');
    expect(panel).toHaveTextContent('[0, 1]');

    fireEvent.click(screen.getByRole('button', { name: 'Play story' }));
    expect(screen.getByRole('button', { name: 'Pause story' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Pause story' }));
    expect(screen.getByRole('button', { name: 'Play story' })).toBeInTheDocument();

    // Switch to Step-by-step mode
    fireEvent.click(screen.getByRole('button', { name: 'Step-by-step' }));
    expect(panel).toHaveTextContent('Step 1 of 2');
    expect(panel).toHaveTextContent('{2: 0}');

    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(panel).toHaveTextContent('Step 2 of 2');
    expect(panel).toHaveTextContent('[0, 1]');

    fireEvent.click(screen.getByRole('button', { name: 'Prev' }));
    expect(panel).toHaveTextContent('Step 1 of 2');

    fireEvent.click(screen.getByRole('button', { name: 'Auto-play walkthrough' }));
    expect(screen.getByRole('button', { name: 'Pause walkthrough' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Pause walkthrough' }));
    expect(screen.getByRole('button', { name: 'Auto-play walkthrough' })).toBeInTheDocument();
    unmount();

    // Auto fallback for challenge without custom walkthrough defaults to 4-part Visual Story
    render(
      <MemoryRouter>
        <AppProvider>
          <PracticeLabTab
            course={courseWithWt}
            activeChallengeId={base.id}
            onSelectChallenge={vi.fn()}
          />
        </AppProvider>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Visual Guide' }));
    const autoPanel = screen.getByTestId('problem-walkthrough');
    expect(autoPanel).toHaveTextContent('4-part visual story');
    expect(autoPanel).toHaveTextContent('Input → Output Blueprint');
    expect(autoPanel).toHaveTextContent('Edge Cases Before Submitting');
    expect(autoPanel).not.toHaveTextContent('Interactive Trace');
  });

  it('ConceptVisualizer renders shuffle/cluster steps and DiagramBlock upgrades simple arrow chains', () => {
    render(
      <ConceptVisualizer
        visual={{
          lessonId: 'spark-shuffle-test',
          title: 'Shuffle Exchange',
          subtitle: 'Keys regroup across executors.',
          steps: [
            {
              layout: 'shuffle',
              title: 'Exchange',
              summary: 'Map outputs redistribute by key.',
              shuffle: {
                leftTitle: 'Map',
                rightTitle: 'Reduce',
                boundaryLabel: 'Network',
                leftGroups: [{ label: 'P0', items: [{ label: 'US:1', keyGroup: 'a' }] }],
                rightGroups: [{ label: 'R0', items: [{ label: 'US:1', keyGroup: 'a' }] }],
              },
            },
            {
              layout: 'cluster',
              title: 'Cluster',
              summary: 'Driver coordinates workers.',
              cluster: {
                coordinator: { label: 'Driver JVM' },
                workers: [{ label: 'Exec 1', slots: [{ label: 'Part 0', tone: 'primary' }] }],
              },
            },
          ],
        }}
      />,
    );

    const viz = screen.getByTestId('concept-visualizer');
    expect(viz).toHaveTextContent('Shuffle Exchange');
    // Story mode is default: both chapters visible simultaneously
    expect(screen.getByTestId('concept-story-list')).toBeInTheDocument();
    expect(viz).toHaveTextContent('Network');
    expect(viz).toHaveTextContent('Driver JVM');
    fireEvent.click(screen.getByRole('button', { name: 'Play story' }));
    expect(screen.getByRole('button', { name: 'Pause story' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Pause story' }));

    // Toggle to Step-by-step mode
    fireEvent.click(screen.getByRole('button', { name: 'Step-by-step' }));
    expect(viz).toHaveTextContent('Step 1 of 2');
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(viz).toHaveTextContent('Driver JVM');
    expect(viz).toHaveTextContent('Step 2 of 2');
    fireEvent.click(screen.getByRole('button', { name: 'Auto-play visualization' }));
    expect(screen.getByRole('button', { name: 'Pause visualization' })).toBeInTheDocument();

    const { unmount } = render(
      <DiagramBlock title="Simple Pipeline" content="[Read] -> [Transform] -> [Write]" />,
    );
    expect(screen.getByTestId('diagram-flow-cards')).toHaveTextContent('Transform');
    fireEvent.click(screen.getByRole('button', { name: 'ASCII' }));
    expect(screen.queryByTestId('diagram-flow-cards')).toBeNull();
    unmount();

    render(<DiagramBlock title="Box Tree" content="┌─ Driver\n└─ Executor" />);
    expect(screen.queryByTestId('diagram-flow-cards')).toBeNull();
    const asciiPre = screen.getByTestId('diagram-block').querySelector('pre');
    expect(asciiPre).toHaveClass('whitespace-pre');
  });

  it('DiagramBlock upgrades Unicode single-line arrows and getMotionExplainer serves all 9 flagship lessons', () => {
    const { unmount } = render(
      <DiagramBlock title="Lint Chain" content="Python (.py) ─▶ ruff check ─▶ ruff format ─▶ mypy" />,
    );
    expect(screen.getByTestId('diagram-flow-cards')).toHaveTextContent('ruff check');
    unmount();

    expect(MOTION_EXPLAINER_IDS).toHaveLength(9);
    for (const id of MOTION_EXPLAINER_IDS) {
      const entry = getMotionExplainer(id);
      expect(entry).not.toBeNull();
      expect(entry!.afterHeading).toBeTruthy();
      const { unmount: u } = render(<>{entry!.node}</>);
      expect(screen.getByTestId('motion-explainer-player')).toBeInTheDocument();
      u();
    }
  });

  it('SparkSaltingMotion plays through scenes, TestDiffView renders mismatches, and MockInterviewPage renders presets', () => {
    const { unmount: unmountMotion } = render(<SparkSaltingMotion />);
    const player = screen.getByTestId('motion-explainer-player');
    expect(player).toHaveTextContent('Spark Key Salting');
    expect(player).toHaveTextContent('Scene 1/5');

    fireEvent.click(screen.getByRole('button', { name: /02\s*Salt Fact/i }));
    expect(player).toHaveTextContent('Scene 2/5');
    expect(player).toHaveTextContent('fact_salted = fact.withColumn');

    fireEvent.click(screen.getByRole('button', { name: 'Expand animation' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close expanded animation' }));
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /04\s*Parallel Join/i }));
    expect(player).toHaveTextContent('Scene 4/5');
    fireEvent.click(screen.getByRole('button', { name: 'Pause animation' }));
    expect(screen.getByRole('button', { name: 'Play animation' })).toBeInTheDocument();
    unmountMotion();

    const { unmount: unmountDiff } = render(
      <TestDiffView
        testName="Sample"
        diff={{
          kind: 'table',
          columns: ['id', 'amt'],
          actualColumns: ['id', 'amt'],
          rows: [
            {
              rowIndex: 0,
              status: 'mismatch',
              actualRow: [1, 50],
              expectedRow: [1, 75],
              mismatchedCols: [1],
            },
          ],
        }}
      />,
    );
    expect(screen.getByTestId('test-diff-view')).toHaveTextContent('Got: 50');
    expect(screen.getByTestId('test-diff-view')).toHaveTextContent('Exp: 75');
    unmountDiff();

    render(
      <MemoryRouter>
        <AppProvider>
          <MockInterviewPage />
        </AppProvider>
      </MemoryRouter>,
    );
    expect(screen.getByText('Senior DE Round')).toBeInTheDocument();
    expect(screen.getByText('Staff DE Round')).toBeInTheDocument();
    expect(screen.getByText('SQL & PySpark Rapid')).toBeInTheDocument();
  });

  it('CodeBlock keeps runnable toolbar buttons single-line and preserves whitespace-pre on tabular stdout', async () => {
    const spy = vi.spyOn(engineFactory, 'getExecutionAdapter').mockReturnValue({
      mode: 'browser',
      runSQL: vi.fn(),
      runPython: vi.fn().mockResolvedValue({
        ok: true,
        stdout: '+----------+---------+\n| order_id | amount  |\n+----------+---------+\n| 101      | 120.0   |\n+----------+---------+',
        durationMs: 42,
      }),
      dispose: vi.fn(),
    });

    try {
      render(
        <CodeBlock
          code="narrow_df.show()"
          language="python"
          mode="runnable"
          runtime="pyspark"
          dataset="orders"
          datasets={{
            orders: {
              description: 'Orders fixture',
              setupPython: 'orders_df = spark.createDataFrame([])',
            },
          }}
        />,
      );

      const viewSetupBtn = screen.getByRole('button', { name: 'View setup' });
      const copyBtn = screen.getByRole('button', { name: 'Copy' });
      const runBtn = screen.getByRole('button', { name: 'Run example' });

      expect(viewSetupBtn).toHaveClass('whitespace-nowrap', 'shrink-0');
      expect(copyBtn).toHaveClass('whitespace-nowrap', 'shrink-0');
      expect(runBtn).toHaveClass('whitespace-nowrap', 'shrink-0');
      expect(viewSetupBtn.parentElement).toHaveClass('flex-wrap');

      fireEvent.click(runBtn);
      const stdoutEl = await screen.findByTestId('codeblock-stdout');
      expect(stdoutEl).toHaveClass('whitespace-pre');
      expect(stdoutEl).not.toHaveClass('whitespace-pre-wrap');
    } finally {
      spy.mockRestore();
    }
  });
});
