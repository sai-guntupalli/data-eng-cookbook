# Data Engineering Cookbook V3 — Implementation Plan

Spec: [2026-12-23-v3-redesign-architecture-and-content.md](../specs/2026-12-23-v3-redesign-architecture-and-content.md)

## Phase 0 — Spec & Plan
- [x] Write V3 architecture & content spec
- [x] Write V3 execution plan

## Phase 1 — Platform Adapters, Storage Upgrade & Design System
- [ ] Create `src/platform/auth.ts` (`AuthAdapter`, `LocalGuestAuthAdapter`, `getAuthAdapter`)
- [ ] Create `src/platform/ai.ts` (`AiTutorAdapter`, `NullAiAdapter`, `getAiTutorAdapter`)
- [ ] Extend `src/storage/types.ts`, `src/storage/localStorageStore.ts`, `src/context/AppContext.tsx` with `bookmarks` and `recentItems` (v1-compatible)
- [ ] Update `tests/unit/localStorageStore.test.ts` with bookmark, recent visit cap, and legacy import tests
- [ ] Clean middle-dot subtitles in `scripts/build-search-index.ts` and regenerate `src/generated/*.json`
- [ ] Update `index.html` with `Plus Jakarta Sans` + `JetBrains Mono` and clean title/meta
- [ ] Create `src/styles/tokens.css` (OKLCH Light & Dark tokens)
- [ ] Rewrite `src/index.css` with Hallmark app-screen stamp, hairline surface system, editorial prose, SVG Wrong/Right badges, and lab resizer styles

## Phase 2 — Clean-Slate V3 UI Rebuild
- [ ] Build `src/components/CommandPalette.tsx` (`⌘K` / `Ctrl+K` / `/`)
- [ ] Rebuild `src/components/AppHeader.tsx` (`56px` single-row header with `Tracks`, `Problems`, `Saved`, Search trigger, tabular progress, Backup, Theme)
- [ ] Create `src/pages/SavedPage.tsx` (`#/saved`)
- [ ] Rebuild `src/pages/HomeHubPage.tsx` (editorial header, Continue strip, quick jumps, ordered Stage filters, hairline track cards)
- [ ] Rebuild `src/pages/CourseWorkspacePage.tsx` (breadcrumb + Google Material underline tabs `Learn`, `Practice`, `Interview`)
- [ ] Upgrade `src/components/MarkdownLessonRenderer.tsx` (exported `extractLessonHeadings`, SVG Wrong/Right badges, callout styling)
- [ ] Rebuild `src/components/course/CoreConceptsTab.tsx` (3-column desktop reader, lesson filter, `[` collapse shortcut, Bookmark toggle, scroll-spy right TOC rail)
- [ ] Rebuild `src/components/CodeBlock.tsx`, `DiagramBlock.tsx`, `DataTable.tsx`, `BackupModal.tsx`, `DrillsTab.tsx`
- [ ] Rebuild `src/components/course/ChallengeBrowser.tsx`, `PracticeLabTab.tsx`, `src/pages/ProblemBankPage.tsx`
- [ ] Update `src/App.tsx` (mount `CommandPalette` globally, add lazy `/saved` route)
- [ ] Update `tests/unit/ui.test.tsx` and `tests/e2e/cookbook.spec.ts`
- [ ] Verify Phase 1–2 (`lint`, `typecheck`, `test:unit`, `build`, `test:e2e`)

## Phase 3 — Global Content Paragraph Grouping (All 15 Tracks)
- [ ] Fix 6 long paragraphs in `content/courses/python/modules/*.md`
- [ ] Wave 1: `sql` (32L), `data-modeling` (20L), `pyspark` (30L)
- [ ] Wave 2: `kafka` (18L), `delta-lake` (17L), `snowflake` (25L), `databricks` (20L)
- [ ] Wave 3: `dbt` (17L), `airflow` (18L), `aws` (20L), `terraform` (17L), `docker-cicd` (14L), `system-design` (17L)
- [ ] Enable global `<= 75`-word plain prose paragraph guard across all 15 courses in `scripts/validate-content.ts`

## Phase 4 — Final Verification, Hallmark Audit & Deployment
- [ ] Run `lint`, `typecheck`, `validate:content`, `test:unit`, `test:pyshim`, `HOME=/tmp npm run test:solutions`, `build`, `test:e2e`
- [ ] Run Hallmark static craft audit across `src/`
- [ ] Update `docs/PROGRESS.md` and `README.md`
- [ ] Commit cleanly, push `origin main`, and confirm `CI` and `Deploy to GitHub Pages` succeed
