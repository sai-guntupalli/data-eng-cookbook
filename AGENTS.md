# AGENTS.md — Contributor & AI Engineering Guide

This repository hosts **Data Engineering Cookbook**, a static-first, cloud-portable web app for senior/staff Data Engineering learning and interview prep.

## Core Architectural Invariants

1. **Strict Separation of Content vs. Code:**
   - All course curricula, Markdown lessons, datasets, Practice Lab challenges, and drills live under `content/courses/<course-slug>/`.
   - Never hardcode lesson prose, SQL/Python challenges, or drill questions inside React JSX under `src/`.
2. **Schema-First Content (`src/content/schemas.ts`):**
   - Every `course.json`, `datasets.json`, lesson frontmatter, `challenges/*.json`, and `drills.json` MUST pass `npm run validate:content`.
3. **Adapter Boundaries (Cloud Portability):**
   - UI components MUST invoke code execution exclusively through `getExecutionAdapter()` (`src/engines/types.ts`).
   - Progress persistence MUST go through `ProgressStore` (`src/storage/types.ts`).
   - Routing uses `HashRouter` and asset URLs respect `VITE_BASE_PATH` / `import.meta.env.BASE_URL`.
4. **Pure-Python PySpark Shim:**
   - `src/engines/python/pyspark_shim.py` MUST remain Python 3.9+ stdlib-only (no `pandas`/`numpy` dependencies) so it executes deterministically in Pyodide and CI without external wheel fetches.
5. **No Unverified Challenges:**
   - Every challenge in `challenges/*.json` and every `runnable` fenced block in `modules/*.md` MUST pass `npm run test:solutions`.

## Required Verification Commands

Run these before declaring any change complete:
- `npm run lint`
- `npm run typecheck`
- `npm run validate:content`
- `npm run test:unit`
- `npm run test:pyshim`
- `npm run test:solutions`
- `npm run build`

## Adding a New Technology Course

1. Create `content/courses/<slug>/` with `course.json`, `datasets.json`, `modules/`, `challenges/`, and `drills.json` following `docs/CONTENT_AUTHORING_GUIDE.md`.
2. Register the course chunk import in `src/content/loader.ts` (and optional icon/diagram key if adding custom SVG artwork).
3. Run `npm run validate:content && npm run test:solutions && npm run build`.
4. Update `docs/PROGRESS.md`.
