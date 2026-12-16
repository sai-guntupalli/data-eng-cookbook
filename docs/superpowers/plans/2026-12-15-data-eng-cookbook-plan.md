# Data Engineering Cookbook Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a self-contained, cloud-portable Data Engineering study and interview prep SPA with 10 structured courses, 125 auto-graded in-browser coding challenges (DuckDB-Wasm + Pyodide + pure-Python PySpark shim), Google Material 3 Light (default) + Dark UI, and strict AI-maintainable documentation and validation.

**Architecture:** Content-as-data under `content/courses/<slug>/` is strictly separated from UI (`src/pages`, `src/components`), persistence (`ProgressStore` interface), and execution (`ExecutionAdapter` interface wrapping lazy-loaded persistent DuckDB-Wasm and Pyodide Web Workers). Build-time scripts validate every course with Zod, emit `course-manifest.json` + `search-index.json`, and execute all 125 challenge reference solutions and runnable lesson blocks against their own test suites.

**Tech Stack:** Vite 6, React 19, Strict TypeScript, Tailwind CSS v4, React Router (`HashRouter`), CodeMirror 6, Zod, DuckDB-Wasm, Pyodide + pure-Python `pyspark_shim.py`, Vitest, Python `unittest`, Playwright, Docker + Nginx, GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-15-data-eng-cookbook-design.md`

## Global Constraints

- Static GitHub Pages hosting today (`VITE_BASE_PATH`-aware assets, `HashRouter` default) and cloud-portable (`Dockerfile` + `nginx.conf`, `ExecutionAdapter`, `ProgressStore`).
- Initial homepage load stays lightweight (< 2 MB); course chunks lazy-load per route, and DuckDB-Wasm / Pyodide boot lazily on first execution inside dedicated singleton Web Workers with an 8-second hard timeout watchdog.
- Zero unpinned runtime PyPI (`micropip`) fetches: DuckDB-Wasm assets bundle locally; `pyspark_shim.py` uses Python 3.9+ standard library only; Pyodide uses configurable `VITE_PYODIDE_INDEX_URL`.
- Google Material 3 Light default (`#F8F9FA` canvas, `#FFFFFF` elevated cards, layered shadows, `#1A73E8` primary accent) plus persisted `[data-theme="dark"]` toggle, and one-click Copy buttons on every code block.
- Standardized 4-part course structure (`5-Min Brush-Up`, `Core Concepts`, `Practice Lab`, `Interview Drills`) across all 10 courses; 125 verified runnable labs (95 across SQL, Python, PySpark, Data Modeling; 8 in Snowflake; 22 across dbt, Airflow, Kafka, Lakehouse, System Design).
- Strict TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`), zero ESLint errors, living `docs/PROGRESS.md`, `AGENTS.md`, and `docs/CONTENT_AUTHORING_GUIDE.md`.

## Review Focus

1. **Infinite loops / runaway queries in user code:** A user writes `while True:` in Python or an unbounded recursive CTE in SQL -> `browserAdapter.ts` must terminate the worker at 8,000 ms, reject cleanly with a readable timeout message, and respawn a fresh worker on the next run.
2. **Grading false negatives on NULLs, floats, column casing, and row ordering:** SQL/PySpark queries return `NULL`/`None`/`NaN`, `0.3333333` vs `0.3333334`, uppercase vs lowercase SQL column aliases, or unordered rows when `orderMatters: false` -> `grader.ts` must normalize consistently and report exact row/column diffs on real mismatches.
3. **GitHub Pages subpath asset resolution (`/data-eng-cookbook/`):** Relative or hardcoded `/assets/...` paths break DuckDB-Wasm worker URLs or `search-index.json` under subpaths -> Vite `?url` worker/wasm imports and `import.meta.env.BASE_URL` must resolve cleanly on both `./` and `/repo-name/`.
4. **Snowflake dialect translation vs reference DDL:** `payload:customer::STRING` and `LATERAL FLATTEN(INPUT => ..., OUTER => TRUE)` must execute cleanly on DuckDB-Wasm without mangling string literals, while `CREATE WAREHOUSE` / `CREATE DYNAMIC TABLE` blocks must be marked `reference` so the UI never pretends to execute account DDL.
5. **Corrupted or outdated `localStorage` state:** Malformed JSON or an unknown schema version in `de-cookbook:progress:v1` or `de-cookbook:theme:v1` must never crash the Home Hub on boot -> `LocalStorageProgressStore` must safely fall back to defaults.

---

## Phase 1: Foundation, Schemas, Execution Engines & Verification Harness

### Task 1: Project Scaffolding & Configs
**Files:**
- Create: `package.json`, `tsconfig.json`, `tsconfig.app.json`, `tsconfig.node.json`, `vite.config.ts`, `vitest.config.ts`, `eslint.config.js`, `.prettierrc`, `.gitignore`, `index.html`, `src/main.tsx`, `src/index.css`, `src/App.tsx`
- **Verify:** `npm run typecheck`, `npm run lint`, `vite build` pass cleanly on empty shell.

### Task 2: Content Schemas & Pure-TS Markdown Parser
**Files:**
- Create: `src/content/schemas.ts`, `src/content/markdown.ts`
- Test: `tests/unit/schemas.test.ts`
- **Interfaces:** `CourseMeta`, `DatasetMap`, `LessonFrontmatter`, `ParsedLesson`, `CodeFenceMeta`, `Challenge`, `ChallengeTest`, `Drill`, `TableData`.
- **Tests:** Valid/invalid course, challenge, drill schemas; extracting YAML-like frontmatter + `runnable="snowflake" dataset="orders"` and `reference="ddl"` fenced blocks without Node `Buffer`.

### Task 3: Snowflake Dialect Normalizer & Deterministic Grader
**Files:**
- Create: `src/engines/sql/snowflakeDialect.ts`, `src/engines/grader.ts`
- Test: `tests/unit/snowflakeDialect.test.ts`, `tests/unit/grader.test.ts`
- **Interfaces:** `translateSnowflakeSql(sql: string): string`, `gradeTableOutput(...)`, `gradeScalarOutput(...)`, `GradeResult`.
- **Tests:** JSON colon paths + `::STRING`/`::INT`/`::FLOAT`, `LATERAL FLATTEN(..., OUTER => TRUE/FALSE)`, `NVL`/`IFF`/`LISTAGG`, string-literal preservation; NULL/NaN equivalence, float tolerance, case-insensitive columns, unordered row comparison, diff output.

### Task 4: Pure-Python PySpark Compatibility Shim (`pyspark_shim.py`)
**Files:**
- Create: `src/engines/python/pyspark_shim.py`
- Test: `tests/python/test_pyspark_shim.py`
- **Interfaces:** `install_pyspark_shim()`, `SparkSession`, `DataFrame`, `Column`, `Window`, `pyspark.sql.functions as F`.
- **Tests:** Python 3.9+ stdlib-only unit suite verifying all join types (`inner`, `left`, `right`, `full_outer`, `left_anti`, `left_semi`), window functions (`row_number`, `rank`, `dense_rank`, `lag`, `lead`, `first`/`last` with `ignorenulls=True`), `explode`/`explode_outer`/`posexplode`, `unionByName(allowMissingColumns=True)`, `groupBy().pivot().agg()`, `when().otherwise()`, and `fillna`/`dropna`.

### Task 5: Execution Adapters, Web Workers & ProgressStore
**Files:**
- Create: `src/engines/types.ts`, `src/engines/browserAdapter.ts`, `src/engines/remoteAdapter.ts`, `src/engines/factory.ts`, `src/engines/sql/duckdb.worker.ts`, `src/engines/python/pyodide.worker.ts`, `src/storage/types.ts`, `src/storage/localStorageStore.ts`
- Test: `tests/unit/browserAdapter.test.ts`, `tests/unit/localStorageStore.test.ts`
- **Interfaces:** `ExecutionAdapter`, `ProgressStore`, `UserProgress`.
- **Tests:** 8-second timeout watchdog terminates & respawns worker; `LocalStorageProgressStore` handles roundtrip export/import and recovers cleanly from corrupted JSON.

### Task 6: Content Scripts, CI/Docker & Living Docs
**Files:**
- Create: `scripts/validate-content.ts`, `scripts/build-search-index.ts`, `scripts/test-solutions.ts`, `scripts/vendor-pyodide.ts`, `Dockerfile`, `nginx.conf`, `.github/workflows/ci.yml`, `.github/workflows/deploy-pages.yml`, `AGENTS.md`, `docs/CONTENT_AUTHORING_GUIDE.md`, `docs/PROGRESS.md`
- **Verify:** `npm run typecheck`, `npm run lint`, `npm run test:unit`, `npm run test:pyshim`, `npm run build` all pass.

---

## Phase 2: Google Material 3 Light/Dark UI & Practice Lab Workspace

### Task 7: Design Tokens, Theme Provider, Core Shared Components & Content Loader
**Files:**
- Create/Modify: `src/index.css`, `src/storage/themeStore.ts`, `src/content/loader.ts`, `src/components/CodeBlock.tsx`, `src/components/DataTable.tsx`, `src/components/ProgressRing.tsx`, `src/components/CourseDiagram.tsx`, `src/components/CourseIcon.tsx`, `src/components/MarkdownLessonRenderer.tsx`, `src/components/BackupModal.tsx`
- Test: `tests/unit/components.test.tsx`

### Task 8: Home Hub Page & Course Workspace Page (All 4 Tabs + Filterable Practice Lab)
**Files:**
- Create/Modify: `src/pages/HomeHubPage.tsx`, `src/pages/CourseWorkspacePage.tsx`, `src/components/CodeEditor.tsx`, `src/components/PracticeLab.tsx`, `src/components/ChallengeBrowser.tsx`, `src/components/BrushUpTab.tsx`, `src/components/CoreConceptsTab.tsx`, `src/components/DrillsTab.tsx`, `src/App.tsx`
- Test: `tests/unit/practiceLab.test.tsx`, `tests/unit/homeHub.test.tsx`

---

## Phase 3: Full Curriculum & 125 Verified Runnable Challenges

### Task 9: Tier 1 Course — `sql` (6–8 modules, 14 lessons, 30 labs, 10 drills)
### Task 10: Tier 1 Course — `python` (6–8 modules, 14 lessons, 30 labs [15 LeetCode + 15 DE], 10 drills)
### Task 11: Tier 1 Course — `pyspark` (6–8 modules, 14 lessons, 25 labs, 10 drills)
### Task 12: Tier 1 Course — `data-modeling` (6 modules, 12 lessons + 4 case studies, 10 SQL labs, 10 drills)
### Task 13: Tier 1 Course — `snowflake` (8 modules, 16 lessons incl. MV/Dynamic Tables/Decision Matrix, 8 labs, 10 drills)
### Task 14: Tier 2 Courses — `dbt`, `airflow`, `kafka`, `lakehouse`, `system-design` (6–7 modules, 12 lessons, 4–5 labs, 8 drills each)
- **Gate:** `npm run validate:content` + `npm run test:solutions` pass 100% across all 125 labs and all `runnable` lesson examples.

---

## Phase 4: End-to-End Playwright Verification & Final Audit

### Task 15: Playwright E2E Suite & Production Build Verification
**Files:**
- Create: `playwright.config.ts`, `tests/e2e/cookbook.spec.ts`
- **Verify:** Real browser tests on built `dist/` covering Home Hub search (`⌘K`), theme toggle, SQL/Python/PySpark live execution + `Check Tests` pass/fail, and progress export/import; update `docs/PROGRESS.md` with final verified counts.
