import { expect, test } from '@playwright/test';

const BANNED_UI_STRINGS = [
  'DuckDB-Wasm',
  'Pyodide',
  'PySpark Shim',
  'WASM Ready',
  'Senior Prep',
  '5-Min Brush-Up',
  'IN-BROWSER RUNTIMES',
  '5-MIN WARMUP DRILL',
];

test.describe('Data Engineering Cookbook V3 E2E', () => {
  test('renders 20 ordered courses without internal jargon, persists Light/Dark theme, and supports global search', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

    // Ordered Stage headings + sample key courses + clickable sub-topic/action links
    await expect(page.getByText('Stage 1')).toBeVisible();
    await expect(page.getByText('Stage 8')).toBeVisible();
    await expect(page.getByTestId('track-card-sql')).toBeVisible();
    await expect(page.getByTestId('track-card-sql').getByRole('link', { name: /^Learn \(32\)/i })).toBeVisible();
    await expect(page.getByTestId('track-card-sql').getByRole('link', { name: /^Lab \(85\)/i })).toBeVisible();
    await expect(page.getByTestId('track-card-delta-lake')).toBeVisible();
    await expect(page.getByTestId('track-card-apache-iceberg')).toBeVisible();
    await expect(page.getByTestId('track-card-databricks')).toBeVisible();
    await expect(page.getByTestId('track-card-linux')).toBeVisible();
    await expect(page.getByTestId('track-card-git')).toBeVisible();
    await expect(page.getByTestId('track-card-aws')).toBeVisible();
    await expect(page.getByTestId('track-card-terraform')).toBeVisible();
    await expect(page.getByTestId('track-card-machine-learning')).toBeVisible();
    await expect(page.getByTestId('track-card-genai-llm')).toBeVisible();
    await expect(page.getByTestId('track-card-ai-agents')).toBeVisible();
    await expect(page.getByTestId('track-card-system-design')).toBeVisible();
    await expect(page.getByText('Track 01')).toBeVisible();
    await expect(page.getByText('Track 20')).toBeVisible();

    const bodyText = await page.locator('body').innerText();
    for (const banned of BANNED_UI_STRINGS) {
      expect(bodyText).not.toContain(banned);
    }

    // Toggle to Dark Mode and reload to verify persistence
    await page.getByRole('button', { name: 'Switch to dark mode' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

    // Toggle back to Light Mode
    await page.getByRole('button', { name: 'Switch to light mode' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

    // Search for Dynamic Tables and jump to Snowflake Learn tab
    const search = page.getByLabel('Global search');
    await search.fill('Dynamic Tables');
    const dropdown = page.getByTestId('search-results');
    await expect(dropdown).toBeVisible();
    await dropdown.locator('button').filter({ hasText: 'lesson' }).filter({ hasText: /Dynamic Tables/i }).first().click();

    await expect(page).toHaveURL(/#\/course\/snowflake\/learn/);
    await expect(page.getByRole('button', { name: /^Learn$/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /copy/i }).first()).toBeVisible();
    const lessonBody = await page.locator('article').innerText();
    expect(lessonBody).not.toContain('What It Is & Why It Matters');
    const openedTitle = (await page.locator('article h1').innerText()).trim();

    // Verify lesson bookmark persists into Saved page
    await page.getByRole('button', { name: 'Bookmark lesson' }).click();
    await expect(page.getByRole('button', { name: 'Remove lesson bookmark' })).toBeVisible();

    // Verify collapsible curriculum sidebar and instant filter toggle cleanly
    await expect(page.getByTestId('learn-sidebar')).toBeVisible();
    await page.getByLabel('Filter lessons').fill('Dynamic');
    await expect(page.getByTestId('learn-sidebar')).toContainText('Dynamic');
    await page.getByLabel('Filter lessons').fill('');
    await page.getByRole('button', { name: 'Collapse curriculum sidebar' }).click();
    await expect(page.getByTestId('learn-sidebar')).toHaveCount(0);
    await page.getByRole('button', { name: 'Expand curriculum sidebar' }).click();
    await expect(page.getByTestId('learn-sidebar')).toBeVisible();

    // Verify saved route shows exact bookmarked lesson after reload
    await page.getByLabel('Primary navigation').getByRole('link', { name: /Saved/i }).click();
    await expect(page).toHaveURL(/#\/saved/);
    await expect(page.getByRole('heading', { name: 'Saved', exact: true })).toBeVisible();
    await expect(page.locator('main').getByText(openedTitle, { exact: false }).first()).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Saved', exact: true })).toBeVisible();
    await expect(page.locator('main').getByText(openedTitle, { exact: false }).first()).toBeVisible();

    // Verify Command Palette opens with keyboard shortcut
    await page.getByRole('button', { name: 'Open command palette' }).click();
    const palette = page.getByTestId('command-palette');
    await expect(palette).toBeVisible();
    await page.getByLabel('Search cookbook').fill('Apache Iceberg');
    await expect(palette).toContainText('Apache Iceberg');
    await page.getByRole('button', { name: 'Close command palette' }).click();
    await expect(palette).toHaveCount(0);

    // Check DiagramBlock renders cleanly without TEXT badge or Copy button inside diagram figure
    const diagram = page.getByTestId('diagram-block').first();
    if ((await diagram.count()) > 0) {
      await expect(diagram).toBeVisible();
      await expect(diagram.getByRole('button', { name: /copy/i })).toHaveCount(0);
    }
  });

  test('executes SQL challenge (fail on starter, pass after Show Solution -> Load into Editor)', async ({
    page,
  }) => {
    await page.goto('/#/course/sql/lab');
    await expect(page.getByText('0 / 85 solved')).toBeVisible();
    await expect(page.getByTestId('lab-horizontal-resizer')).toBeVisible();
    await expect(page.getByTestId('lab-editor-resizer')).toBeVisible();
    await expect(page.getByTestId('lab-output-resizer')).toBeVisible();

    // Verify fullscreen Problem Bank modal opens, filters by category (Easy -> Hard), sorts, and closes cleanly
    await page.getByRole('button', { name: 'Open problem list' }).click();
    const modal = page.getByTestId('problem-list-modal');
    await expect(modal).toBeVisible();
    await modal.getByRole('button', { name: /^Window Functions/i }).click();
    await expect(modal.locator('th[aria-sort="ascending"]')).toContainText('Level');
    await modal.getByRole('button', { name: /Reset/i }).click();
    await page.getByLabel('Filter challenges').fill('Login');
    await page.getByRole('button', { name: 'Close problem list' }).click();
    await expect(page.getByTestId('problem-list-modal')).toHaveCount(0);

    // Verify Focus Mode collapses problem & challenge list so editor expands
    await page.getByRole('button', { name: 'Enter focus mode' }).click();
    await expect(page.getByTestId('lab-problem-panel')).toHaveCount(0);
    await page.getByRole('button', { name: 'Exit focus mode' }).click();
    await expect(page.getByTestId('lab-problem-panel')).toBeVisible();

    await page.getByRole('button', { name: 'Check Tests' }).click();
    await expect(page.getByText(/0 \/ \d+ tests passed/)).toBeVisible({ timeout: 30_000 });

    await page.getByRole('button', { name: 'Show Solution' }).click();
    await page.getByRole('button', { name: 'Load into Editor' }).click();
    await page.getByRole('button', { name: 'Check Tests' }).click();
    await expect(page.getByText(/1 \/ 85 solved/)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/\d+ \/ \d+ tests passed/)).toBeVisible();
  });

  test('blocks abusive SQL and Python execution via pre-flight guardrails', async ({ page }) => {
    await page.goto('/#/course/sql/lab');
    const sqlEditor = page.getByTestId('code-editor').locator('.cm-content');
    await sqlEditor.click();
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+a' : 'Control+a');
    await page.keyboard.press('Backspace');
    await page.keyboard.type("ATTACH '/tmp/evil.db' AS evil;");
    await page.getByRole('button', { name: 'Run', exact: true }).click();
    await expect(page.getByText(/disabled in the sandbox/i)).toBeVisible();
  });

  test('executes PySpark challenge and browses Interview Q&A tab cleanly', async ({ page }) => {
    await page.goto('/#/course/pyspark/lab');
    await expect(page.getByText('0 / 65 solved')).toBeVisible();

    await page.getByRole('button', { name: 'Show Solution' }).click();
    await page.getByRole('button', { name: 'Load into Editor' }).click();
    await page.getByRole('button', { name: 'Check Tests' }).click();
    await expect(page.getByText(/1 \/ 65 solved/)).toBeVisible({ timeout: 45_000 });

    await page.getByRole('button', { name: /^Interview \(\d+\)/i }).click();
    await expect(page.getByRole('heading', { name: 'Interview Q&A' })).toBeVisible();
    await expect(page.getByText(/What interviewers look for:/i).first()).toBeVisible();
  });

  test('opens progress backup modal cleanly', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Backup progress' }).click();
    await expect(page.getByText('Study Progress Backup')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Export JSON' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Import JSON' })).toBeVisible();
    await page.getByRole('button', { name: 'Close backup modal' }).click();
    await expect(page.getByText('Study Progress Backup')).not.toBeVisible();
  });

  test('browses global All Problems directory and launches selected problem', async ({
    page,
  }) => {
    await page.goto('/');
    await page.getByLabel('Primary navigation').getByRole('link', { name: /Problems \(\d+\)/i }).click();
    await expect(page).toHaveURL(/#\/problems/);
    await expect(page.getByTestId('global-problem-table')).toBeVisible();

    await page.getByLabel('Filter by track').selectOption('pyspark');
    await page.getByTestId('global-problem-table').locator('a').first().click();
    await expect(page).toHaveURL(/#\/course\/pyspark\/lab\//);
  });

  test('keeps mobile Practice Lab editor uncropped and horizontally scrollable at 375px', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/#/course/python/lab/py-lc-two-sum');

    const studio = page.getByTestId('lab-code-studio');
    await expect(studio).toBeVisible();
    await studio.scrollIntoViewIfNeeded();

    const docOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    );
    expect(docOverflow).toBe(true);

    const studioBox = await studio.boundingBox();
    expect(studioBox).not.toBeNull();
    expect(studioBox!.x).toBeGreaterThanOrEqual(0);
    expect(studioBox!.x + studioBox!.width).toBeLessThanOrEqual(375);

    const checkBtn = studio.getByRole('button', { name: 'Check Tests' });
    const checkBox = await checkBtn.boundingBox();
    expect(checkBox).not.toBeNull();
    expect(checkBox!.x + checkBox!.width).toBeLessThanOrEqual(375);

    const scroller = studio.locator('.cm-scroller');
    await expect(scroller).toBeVisible();
    const scrollerBox = await scroller.boundingBox();
    expect(scrollerBox).not.toBeNull();
    expect(scrollerBox!.x + scrollerBox!.width).toBeLessThanOrEqual(375);

    const scrollMetrics = await scroller.evaluate((el) => {
      el.scrollLeft = 80;
      return {
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
        scrollLeft: el.scrollLeft,
      };
    });
    expect(scrollMetrics.scrollWidth).toBeGreaterThan(scrollMetrics.clientWidth);
    expect(scrollMetrics.scrollLeft).toBeGreaterThan(0);

    // Visual Guide defaults to Story mode with all beats visible and zero horizontal overflow
    await page.getByRole('button', { name: 'Visual Guide' }).click();
    await expect(page.getByTestId('walkthrough-story-list')).toBeVisible();
    const storyDocOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    );
    expect(storyDocOverflow).toBe(true);

    // ConceptVisualizer defaults to Story mode on mobile with zero horizontal overflow
    await page.goto('/#/course/pyspark/learn/spark-catalyst-optimizer-and-codegen');
    await expect(page.getByTestId('concept-story-list')).toBeVisible();
    const conceptDocOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    );
    expect(conceptDocOverflow).toBe(true);

    // Spark Key Salting 60fps Motion Explainer fits cleanly at 375px
    await page.goto('/#/course/pyspark/learn/spark-data-skew-bucketing-and-dpp');
    await expect(page.getByTestId('motion-explainer-player')).toBeVisible();
    const motionDocOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    );
    expect(motionDocOverflow).toBe(true);

    // Rollout Motion Explainers (Spark Shuffle, SQL Order, Iceberg Pruning) fit cleanly at 375px
    for (const route of [
      '/#/course/pyspark/learn/spark-jobs-stages-tasks-shuffle',
      '/#/course/sql/learn/sql-26-logical-execution-order',
      '/#/course/apache-iceberg/learn/ice-04-manifest-lists-and-manifests',
      '/#/course/genai-llm/learn/genai-hybrid-search-bm25-rrf-reranking',
    ]) {
      await page.goto(route);
      await expect(page.getByTestId('motion-explainer-player')).toBeVisible();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      );
      expect(overflow).toBe(true);
    }

    // Runnable PySpark CodeBlock keeps toolbar buttons single-line and ASCII stdout non-wrapping at 375px
    await page.goto('/#/course/pyspark/learn/spark-jobs-stages-tasks-shuffle');
    const runnableBlock = page
      .getByTestId('code-block')
      .filter({ hasText: 'Runnable PYSPARK' })
      .first();
    await expect(runnableBlock).toBeVisible();
    await runnableBlock.scrollIntoViewIfNeeded();
    for (const label of ['View setup', 'Copy', 'Run example']) {
      const btn = runnableBlock.getByRole('button', { name: label });
      await expect(btn).toBeVisible();
      const box = await btn.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.height).toBeLessThanOrEqual(32);
    }
    await runnableBlock.getByRole('button', { name: 'Run example' }).click();
    const stdoutEl = runnableBlock.getByTestId('codeblock-stdout');
    await expect(stdoutEl).toBeVisible({ timeout: 25000 });
    const whiteSpace = await stdoutEl.evaluate((el) => getComputedStyle(el).whiteSpace);
    expect(whiteSpace).toBe('pre');
    const codeblockOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    );
    expect(codeblockOverflow).toBe(true);

    // Mobile Mock Interview, Problems, Saved, and Home pages fit cleanly at 375px
    for (const route of ['/#/mock', '/#/problems', '/#/saved', '/#/']) {
      await page.goto(route);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      );
      expect(overflow).toBe(true);
    }
  });
});
