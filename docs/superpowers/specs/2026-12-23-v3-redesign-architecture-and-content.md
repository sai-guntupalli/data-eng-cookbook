# Data Engineering Cookbook V3 — Architecture & Content Redesign Spec

Date: 2026-12-23
Status: Approved for execution

## 1. Product Vision & Audience

Data Engineering Cookbook is a one-stop handbook for learning Data Engineering from A to Z and preparing rapidly for interviews. It serves both learners building strong foundations in dependency order and experienced engineers reviewing architecture, internals, and coding patterns without browsing external documentation.

### Core Experience Goals
- **Easy to understand in dependency order:** Every track moves from fundamentals to production internals and tradeoffs, pairing concise prose with real-world examples and runnable code.
- **Google-grade calm workbench:** Clean Light mode default plus Dark mode, hairline borders, disciplined spacing, restrained Google-blue accent, crisp typography (`Plus Jakarta Sans` and `JetBrains Mono`), and zero visual clutter.
- **Fast navigation:** Global `⌘K` / `/` Command Palette, 3-column desktop editorial reader with instant lesson filter and scroll-spy TOC, Saved bookmarks view, and Resume recent strip.
- **Zero internal jargon:** No exposure of browser runtime implementation details (`DuckDB-Wasm`, `Pyodide`, `PySpark Shim`, `WASM Ready`, `localStorage`, `Senior Prep`, `5-Min Brush-Up`).

## 2. Future-Ready Platform Boundaries

The app runs purely as a static site on GitHub Pages today (`HashRouter`, `VITE_BASE_PATH`), while preserving clean adapter boundaries for self-hosting, subscriptions, and AI tutoring:

### 2.1 Auth & Subscription Adapter (`src/platform/auth.ts`)
- `SubscriptionTier`: `'free' | 'pro'`
- `UserSession`: `{ authenticated, userId, displayName, email?, tier }`
- `AuthAdapter`: `{ mode: 'guest' | 'remote', getSession(), signIn(), signOut(), canAccessTier(tier) }`
- Default implementation: `LocalGuestAuthAdapter` (all tracks open in static mode).
- Factory: `getAuthAdapter()` checks `import.meta.env.VITE_AUTH_MODE`.

### 2.2 AI Tutor Adapter (`src/platform/ai.ts`)
- `AiContextPayload`: `{ courseSlug, lessonId?, challengeId?, prompt?, userCode?, lastError? }`
- `AiResponse`: `{ text, references? }`
- `AiTutorAdapter`: `{ isAvailable(), explainConcept(ctx), reviewCode(ctx), generateHint(ctx) }`
- Default implementation: `NullAiAdapter` (`isAvailable()` returns `false`).
- Factory: `getAiTutorAdapter()` checks `import.meta.env.VITE_AI_API_URL`.

### 2.3 Backward-Compatible Storage Upgrade (`src/storage/types.ts`)
- Keep `UserProgress.version === 1` so existing JSON backups import cleanly.
- Add optional-with-default fields:
  - `bookmarks: BookmarkItem[]` (`kind: 'lesson' | 'challenge'`, `courseSlug`, `itemId`, `title`, `savedAt`)
  - `recentItems: RecentItem[]` (`kind: 'lesson' | 'challenge'`, `courseSlug`, `itemId`, `title`, `visitedAt`, deduplicated and capped at 12)
- Add `toggleBookmark()` and `recordRecentVisit()` to `ProgressStore` and `AppContext`.

## 3. Design System — Google Editorial Workbench

- **Token layer (`src/styles/tokens.css`):** OKLCH-based Light (`:root`) and Dark (`[data-theme='dark']`) color tokens, typography stacks, radii (`6px`–`16px`), elevation strictly reserved for floating popovers/modals, and motion curves.
- **Anti-slop craft floor (`src/index.css`):**
  - Hallmark app-screen header stamp on line 1.
  - `overflow-x: clip` on `html, body`, instant `:focus-visible` outlines, `prefers-reduced-motion: reduce`, `tabular-nums` on all metrics/counts/tables.
  - Sentence-case untracked labels and table headers (no `uppercase tracking-wide` eyebrows).
  - No middle-dot chains, no glued arrows (`Open →`), no decorative status dots, no hero radial glow blobs, no button drop shadows, no card-inside-card nesting, no `transition: all`.
  - Inline SVG status badges replace raw emoji glyphs inside Wrong/Right comparison strips while preserving Markdown validator markers.

## 4. Information Architecture & Routes

| Route | View | Key Capabilities |
|---|---|---|
| `#/` | Home Hub | Clean search omnibox, Continue Learning strip, Stage filter bar, 15 ordered track cards grouped into 6 Stages |
| `#/problems` | Global Problem Bank | Sortable cross-track table, category filter auto-sorting Easy → Medium → Hard, Random Unsolved |
| `#/saved` | Saved Items | Bookmarked lessons and coding challenges with one-click jump and remove |
| `#/course/:slug/learn/:itemId?` | 3-Column Editorial Reader | Filterable collapsible curriculum rail (`[`), centered `72ch` prose with Bookmark + Mark Reviewed + AI hook, sticky desktop right TOC rail with scroll-spy |
| `#/course/:slug/lab/:itemId?` | Practice Lab Studio | Slim browser bar + fullscreen Problem Bank modal, resizable split panes, Focus Mode, unified Example cards, guardrails, Stop button |
| `#/course/:slug/drills` | Interview Q&A | Difficulty filter, search, progress bar, model answers & rubric checklists |

Global overlay: `CommandPalette` (`⌘K` / `Ctrl+K` / `/`) searching Tracks, Lessons, Problems, and Interview Q&As with keyboard navigation.

## 5. Content Readability Contract (All 15 Tracks)

- **Zero loss of technical depth:** Preserve 100% of facts, metrics, formulas, tables, diagrams, frontmatter, runnable code blocks, and Wrong/Right entries.
- **Crisp scanability:** Target `<= 55` words per plain prose paragraph; enforce `<= 75` words maximum in `scripts/validate-content.ts` across **all 15 courses (335 lessons)**.
- **Structured grouping:** Use `###` subheadings, bold-lead bullet lists, compact comparison tables, and `> **Key Idea:**` / `> **Watch Out:**` callouts.
- **Depth floors:** Every non-Python lesson preserves `>= 1,100` total words, `>= 750` prose words, `>= 3` concept `## ` headings before `## Worked Examples`, `>= 2` Wrong and `>= 2` Right items, and zero `\`\`\`text` fences.
