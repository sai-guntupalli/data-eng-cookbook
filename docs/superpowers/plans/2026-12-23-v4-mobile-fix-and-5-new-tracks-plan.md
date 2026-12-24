# V4 Implementation Plan: Mobile Fix & 5 New Tracks (15 → 20)

**Spec:** `docs/superpowers/specs/2026-12-23-v4-mobile-fix-and-5-new-tracks-design.md`

- [ ] **Wave 0 — Immediate iOS Mobile Fix**
  - [ ] Remove `overflow-x: clip` from `html, body` in `src/index.css`; adjust `scroll-margin-top` for fixed header (`6.5rem` mobile, `5rem` md+).
  - [ ] Switch `AppHeader` to `fixed top-0 inset-x-0` with exact flow spacer (`h-[89px] md:h-[57px]`).
  - [ ] Add `ScrollToTop` and wrap route `<Suspense>` in `overflow-x-clip` inside `src/App.tsx`.
  - [ ] Tighten mobile `CourseWorkspacePage` sub-header and `CoreConceptsTab` action bar (single row down to `350px`, desktop sticky `top-[73px]`).
  - [ ] Verify via Playwright (`375×812`, `390×844`, `1440×900`), inspect screenshot, commit & push live.
- [ ] **Wave 1 — Linux, Git & Docker Refocus (15 → 17 Tracks)**
  - [ ] Update `CourseCategorySchema` (`schemas.ts`), `CATEGORY_META` (`HomeHubPage.tsx`), `CourseIcon.tsx`, and existing `course.json` orders/categories.
  - [ ] Refocus `docker-cicd` → `Docker, Containers & CI/CD` (remove 3 Git lessons, renumber modules `1..6`, update 2 drills).
  - [ ] Author `content/courses/linux/` (16 lessons, 8 Python labs, 10 Q&As).
  - [ ] Author `content/courses/git/` (14 lessons, 6 Python labs, 10 Q&As).
  - [ ] Rebuild search index, run all 8 verification gates, update `PROGRESS.md`, commit & push live.
- [ ] **Wave 2 — ML/MLOps, GenAI/RAG & AI Agents (17 → 20 Tracks)**
  - [ ] Add `'ML, AI & Agentic Systems'` to `CourseCategorySchema`, `CATEGORY_META`, icons in `CourseIcon.tsx`, set `system-design` `order: 20`.
  - [ ] Author `content/courses/machine-learning/` (18 lessons, 10 Python labs, 12 Q&As).
  - [ ] Author `content/courses/genai-llm/` (18 lessons, 10 Python labs, 12 Q&As).
  - [ ] Author `content/courses/ai-agents/` (16 lessons, 8 Python labs, 12 Q&As).
  - [ ] Rebuild search index, run all 8 verification gates, capture & inspect desktop/mobile screenshots, update `PROGRESS.md`, commit & push live.
