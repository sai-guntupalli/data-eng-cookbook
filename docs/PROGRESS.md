# Project Progress & Architecture Log

**Last Updated:** 2026-12-23  
**Current Phase:** V3.1 Complete — Home/Mobile/Reader Data-Presentation Redesign, 15-Track Technical Audit Fixes, Reordered Reference Modules & 827 Verified Runnable Examples

## Milestone Checklist

- [x] V1 Design Specification (`docs/superpowers/specs/2026-12-15-data-eng-cookbook-design.md`)
- [x] V2 Redesign Specification (`docs/superpowers/specs/2026-12-16-v2-complete-curriculum-and-ui-redesign.md`)
- [x] V2 Implementation Plan (`docs/superpowers/plans/2026-12-16-v2-complete-curriculum-and-ui-redesign.md`)
- [x] Phase A: V2 Zod schemas (`order`, 6 ordered categories, `linkedChallengeIds`, `hints[]`, `solutionExplanation`, `interviewerLooksFor`, `modelAnswer`), `<DiagramBlock>` component, clean Home Hub + 3-tab Course Workspace (removed `5-Min Brush-Up`, `IN-BROWSER RUNTIMES` Bento, and banned runtime terms), and extended stdlib-only `pyspark_shim.py`
- [x] Phase B: Tracks 01–04 (`sql`, `python`, `data-modeling`, `pyspark`) — 114 A–Z lessons, 122 verified labs, 54 Interview Q&As
- [x] Phase C: Tracks 05–09 (`kafka`, `delta-lake`, `apache-iceberg`, `snowflake`, `databricks`, replacing legacy `lakehouse`) — 97 A–Z lessons, 33 verified labs, 52 Interview Q&As
- [x] Phase D: Tracks 10–15 (`dbt`, `airflow`, `aws`, `terraform`, `docker-cicd`, `system-design`) — 103 A–Z lessons, 32 verified labs, 58 Interview Q&As
- [x] Phase E: Full verification (`lint`, `typecheck`, `validate:content`, `test:unit`, `test:pyshim`, `test:solutions`, `build`, `test:e2e`)
- [x] Phase F: Textbook-depth content enrichment across all 314 lessons (15 tracks), structured `###` mechanics subsections, execution traces, `>= 1,100` total / `>= 750` prose words enforced by default in `scripts/validate-content.ts`
- [x] Phase G: Concept-by-concept side headings across all 314 lessons (removed generic `What It Is & Why It Matters` / `How It Works` headings), collapsible A–Z curriculum sidebar & challenge bank, focus-mode & pointer-resizable Practice Lab panes (width + editor/output heights), Stop execution button, and SQL/Python sandbox abuse guardrails (`src/engines/guardrails.ts`, worker row/output/recursion limits, sliding-window rate limiter)
- [x] Phase H: LeetCode-style Problem Discovery — generated `src/generated/challenge-index.json`, created global `/problems` directory page (`ProblemBankPage.tsx`) with Track/Level/Pattern/Style/Status filters & `Random Unsolved`, plus `Problems (252)` nav link in `AppHeader.tsx`
- [x] Phase I: Fullscreen Problem Picker Modal (`ChallengeBrowser.tsx` slim toolbar + centered `max-w-6xl` `Problem Bank` modal with 1-click Category chips, sortable table headers, and Easy -> Hard ordering per category) + **+65 real-world DE & DSA interview problems** (`pyspark` +25 -> 55, `sql` +20 -> 60, `python` +20 -> 60; **252 total verified challenges**) across consolidated flat top-level categories (`<= 8` per track)
- [x] Phase J: Requirement-first Challenge Prompts across all 252 problems — rewrote all prompts into plain-English business requirements (goal + `- ` requirement bullets + output schema/sort order, zero API/algorithm spoilers) with formatted Markdown rendering in `PracticeLabTab.tsx` and automated validation in `scripts/validate-content.ts`
- [x] Phase K: Standardized challenge difficulty labels to `Easy / Medium / Hard` (`src/components/course/difficulty.ts`, `ChallengeBrowser.tsx`, `ProblemBankPage.tsx`) and authored **+30 Easy starter challenges** (`pyspark` +10 -> 65, `sql` +10 -> 70, `python` +10 -> 70; **282 total verified challenges**) so every category across SQL, Python, and PySpark has Easy → Medium → Hard progression
- [x] Phase L: Rewrote the Python track (`14` modules / `53` atomic single-concept lessons, `328` inline runnable examples) modeled on *Automate the Boring Stuff with Python* (3rd Ed.), organizing `enumerate`/`zip` and list comprehensions directly inside Module 6 Lists, keeping zero forward references across Part I, and enforcing atomic rules (`>= 650` total / `>= 450` prose words, `>= 3` inline runnable examples, single-concept heading guards) in `scripts/validate-content.ts` (`335` lessons and `824` runnable examples total)
- [x] Phase M (V3 Spec & Platform Boundaries): Created `docs/superpowers/specs/2026-12-23-v3-redesign-architecture-and-content.md` and `docs/superpowers/plans/2026-12-23-v3-redesign-plan.md`; added `src/platform/auth.ts` (`AuthAdapter` / `LocalGuestAuthAdapter`) and `src/platform/ai.ts` (`AiTutorAdapter` / `NullAiAdapter`); upgraded `UserProgress` (`version: 1` backward-compatible) with `bookmarks` and capped `recentItems` (12) in `src/storage/types.ts`, `src/storage/localStorageStore.ts`, and `src/context/AppContext.tsx`
- [x] Phase N (V3 Google Editorial Workbench UI): Rebuilt design system (`src/styles/tokens.css` OKLCH Light/Dark tokens + Hallmark `src/index.css`, `Plus Jakarta Sans` + `JetBrains Mono`), built global `CommandPalette` (`⌘K` / `Ctrl+K` / `/`) and `SavedPage` (`#/saved`), rebuilt `AppHeader`, `HomeHubPage` (with Continue Learning strip & hairline Stage cards), `CourseWorkspacePage` (Material underline tabs `Learn`, `Practice`, `Interview`), 3-column `CoreConceptsTab` (instant lesson filter, `[` collapse shortcut, Bookmark toggle, sticky right scroll-spy TOC), `MarkdownLessonRenderer` (inline SVG Wrong/Right status badges), `PracticeLabTab`, `ChallengeBrowser`, `ProblemBankPage`, `DrillsTab`, `CodeBlock`, `DiagramBlock`, `DataTable`, and `BackupModal`
- [x] Phase O (Global Content Readability Rollout): Refactored dense prose paragraphs across all 15 tracks (335 lessons, zero loss of technical depth, frontmatter, code blocks, tables, or Wrong/Right pairs), cleaned pre-existing stray draft text in `content/courses/delta-lake/modules/05-log-actions-and-replay-flow.md`, and enabled the global `<= 75`-word plain prose paragraph guard across all 15 courses in `scripts/validate-content.ts`
- [x] Phase P (V3.1 Polish, Mobile/Data-Presentation Redesign & 15-Track Technical Audit Fixes): Redesigned 2-row collision-free mobile header (`AppHeader.tsx`), mobile Curriculum slide-over drawer + stacked header + single-row action bar (`CoreConceptsTab.tsx`), Home Hub track cards with clickable sub-topic module links, `Learn`/`Lab`/`Q&A` footers, balanced 5-chip quick jumps, zero-orphan grids & featured System Design capstone card (`HomeHubPage.tsx`), ranked Command Palette (`CommandPalette.tsx`), inline Markdown + `"Review related lesson"` links (`DrillsTab.tsx`), `h2`+`h3` rAF scroll-spy & `*args`/`**kwargs` TOC fix (`MarkdownLessonRenderer.tsx`), outer-only `.wb-search-field` focus rings, and upgraded Snowflake transpiler (`LISTAGG ... WITHIN GROUP`, `MD5_HEX`, `REGEXP_SUBSTR`); fixed all P0/P1 technical accuracy, pricing, LaTeX, outdated API (Airflow 3.0, Databricks Lakeflow, dbt 1.9+ YAML snapshots/Fusion/MetricFlow, AWS S3 Tables/`SYS_QUERY_HISTORY`, Terraform `terraform_data`, Kafka KIP-848/Tiered Storage, Iceberg Manifest-List time travel `lh-ch-4`), and leaked-draft issues across all 15 tracks; reordered premature Module 3 reference chapters to the end of tracks, tightened all 15 `course.json` summaries & bloated titles, rebuilt search index (`796` entries), and verified all 8 gates (`15` courses, `335` lessons, `282` challenges, `164` drills, **827 runnable examples**, `43` unit tests, `7` pyshim tests, `6/6` E2E tests, desktop + mobile screenshots)

## V2 Ordered Course Inventory

| Order | Category | Slug | Title | Modules / Lessons | Labs | Interview Q&As | Status |
|---:|---|---|---|---:|---:|---:|---|
| 01 | Foundations | `sql` | SQL | 10 / 32 | 70 | 15 | Verified |
| 02 | Foundations | `python` | Python | 14 / 53 | 70 | 15 | Verified |
| 03 | Foundations | `data-modeling` | Data Modeling | 8 / 20 | 12 | 12 | Verified |
| 04 | Processing & Streaming | `pyspark` | PySpark & Apache Spark | 11 / 30 | 65 | 12 | Verified |
| 05 | Processing & Streaming | `kafka` | Apache Kafka & Streaming | 9 / 18 | 5 | 10 | Verified |
| 06 | Warehouses & Lakehouse | `delta-lake` | Delta Lake & Parquet | 8 / 17 | 6 | 10 | Verified |
| 07 | Warehouses & Lakehouse | `apache-iceberg` | Apache Iceberg | 8 / 17 | 6 | 10 | Verified |
| 08 | Warehouses & Lakehouse | `snowflake` | Snowflake | 10 / 25 | 10 | 12 | Verified |
| 09 | Warehouses & Lakehouse | `databricks` | Databricks | 9 / 20 | 6 | 10 | Verified |
| 10 | Orchestration & Transform | `dbt` | dbt | 8 / 17 | 6 | 10 | Verified |
| 11 | Orchestration & Transform | `airflow` | Apache Airflow | 9 / 18 | 6 | 10 | Verified |
| 12 | Cloud, IaC & DevOps | `aws` | AWS for Data Engineering | 9 / 20 | 6 | 10 | Verified |
| 13 | Cloud, IaC & DevOps | `terraform` | Terraform & IaC | 8 / 17 | 5 | 10 | Verified |
| 14 | Cloud, IaC & DevOps | `docker-cicd` | Docker, Git & CI/CD | 7 / 14 | 4 | 8 | Verified |
| 15 | Architecture & System Design | `system-design` | Data Engineering System Design | 8 / 17 | 5 | 10 | Verified |
| **Total** | **6 Categories** | **15 Tracks** | **A–Z Curriculum** | **136 / 335** | **282** | **164** | **All Passing** |

## Key Architectural Decisions (ADRs)

1. **Zero Internal Jargon in User UI:** Home Hub removes the V1 Bento runtime card and `5-Min Warmup`; workspaces standardize on 3 tabs (`1. Learn (A–Z Guide)`, `2. Practice Lab`, `3. Interview Q&A`) with clean labels (`Interactive SQL Lab`, `PySpark Practice Lab`, etc.).
2. **A–Z 6-Part Lesson Standard + `<DiagramBlock>`:** Every lesson teaches fundamentals through production internals with input/output tables, execution traces, Wrong vs. Right examples, a dedicated 30+ functions/commands reference module per track, and wrapped `<DiagramBlock>` visual flows (` ```diagram `) without horizontal clipping or `TEXT`/`Copy` UI chrome.
3. **Pure-Python 3.9+ `pyspark_shim.py`:** Extended with 30+ additional stdlib-only PySpark expressions (`substring`, `trim`, `initcap`, `lpad`, `rpad`, `regexp_extract`, `date_trunc`, `add_months`, `date_format`, `from_json`, `get_json_object`, `transform`, `filter`, `ntile`, `sha2`, etc.) tested offline by `test:pyshim`.
4. **Cloud-Portable Core & Future Extensions:** `ExecutionAdapter` (`src/engines/types.ts`), `ProgressStore` (`src/storage/types.ts`), `AuthAdapter` (`src/platform/auth.ts`), and `AiTutorAdapter` (`src/platform/ai.ts`) keep the static GitHub Pages bundle cleanly portable to self-hosted backends, subscriptions, and AI tutoring.
5. **Hallmark App-Screen Discipline:** Zero tracked all-caps labels, zero middle-dot chains, zero glued arrows, zero decorative status dots, zero hero glow blobs, zero card-in-card nesting, zero `transition: all`, and inline SVG status badges instead of raw emoji glyphs in comparison strips.
