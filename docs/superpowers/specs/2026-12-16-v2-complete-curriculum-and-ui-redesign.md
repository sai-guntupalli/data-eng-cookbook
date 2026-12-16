# Data Engineering Cookbook V2 — Complete A–Z Curriculum & UI Redesign Spec

**Date:** 2026-12-16  
**Status:** Proposed V2 Redesign (supersedes V1 curriculum depth, Home Hub layout, and workspace tab structure; retains V1 execution/storage core)  
**Target Workspace:** `data-eng-cookbook`

---

## 1. Context, Intent & What V2 Fixes

V1 proved that an offline-capable, static-first Data Engineering learning site with real in-browser SQL, Python, and PySpark execution works cleanly. However, reviewing V1 across the Home Hub, course cards, and lesson workspace revealed six concrete gaps that block the product from being a true single-stop **A–Z Data Engineering Handbook & Practice Studio**:

| # | V1 Issue Observed (Screenshots & Review) | V2 Resolution |
|---|---|---|
| 1 | **Internal tech-stack leakage in user UI** (`media_1797430777267_83be0705.png`, `media_1797430846730_d4346179.jpg`): Home Hub displays an `IN-BROWSER RUNTIMES` card naming `DuckDB-Wasm`, `Pyodide + PySpark Shim`, `Hybrid Platform Labs`, and `Saved automatically in local browser storage`; course cards show `Pyodide Python DAG Lab`, `DuckDB SQL Schema Lab`, `WASM Ready`, and `Senior Prep`. | **Zero internal engine or implementation terminology in the UI.** Replace the 3-card Bento strip completely. Replace `WASM Ready` and `Senior Prep` badges. Rename card footers and lab labels to plain user-facing descriptions (`Interactive SQL Lab`, `Interactive Python Lab`, `PySpark Practice Lab`, `SQL Schema Lab`, `Hands-On Lab`). Keep Backup/Export inside a compact header control or thin top progress bar without talking about `localStorage` or WASM internals. |
| 2 | **`5-Min Brush-Up` & `5-Min Warmup Drill` add noise rather than depth**: The V1 workspace opens on a `5-Min Brush-Up` mental-model tab (`BrushUpTab.tsx`) and Home Hub features a `5-MIN WARMUP DRILL` Bento card. Neither teaches concepts deeply or coherently. | **Remove `5-Min Brush-Up` and `5-Min Warmup Drill` everywhere** (UI components, schemas, `brushUp` field in `course.json`, and `warmup-drills.json`). Standardize every technology on **3 focused tabs**: `1. Learn (A–Z Guide)` (default on open), `2. Practice Lab`, `3. Interview Q&A`. |
| 3 | **No pedagogical ordering of technologies**: V1 sorts courses alphabetically (`Airflow`, `Data Modeling`, `dbt`, `Kafka`, `Lakehouse`, `PySpark`, `Python`, `Snowflake`, `SQL`, `System Design`). | **Explicit learning-path ordering (`order: 1..15`)** grouped under 6 clear category sections: Foundations (`SQL`, `Python`, `Data Modeling`) → Processing & Streaming (`PySpark & Apache Spark`, `Apache Kafka & Streaming`) → Warehouses & Lakehouse (`Delta Lake & Parquet`, `Apache Iceberg`, `Snowflake`, `Databricks`) → Orchestration & Transform (`dbt`, `Apache Airflow`) → Cloud, IaC & DevOps (`AWS for Data Engineering`, `Terraform & IaC`, `Docker, Git & CI/CD`) → Architecture (`Data Engineering System Design`), with strict A–Z ordering inside every track as well. |
| 4 | **Missing core Data Engineering technologies**: V1 omitted Databricks, dedicated Apache Iceberg, dedicated Delta Lake, AWS for Data Engineering, Terraform & IaC, and Docker/Git/CI/CD (and lumped Iceberg/Delta into one generic card). | **Expand from 10 to 15 full standalone courses**, splitting Lakehouse into dedicated **Apache Iceberg** and **Delta Lake & Parquet** courses and adding **Databricks**, **AWS for Data Engineering**, **Terraform & IaC**, and **Docker, Git & CI/CD**. |
| 5 | **Thin, senior-only, vague lessons (especially SQL & Python)**: V1 jumped straight to advanced internals (e.g., 3VL traps or Gil/descriptor trivia) with 10–12 dense lessons written "for senior engineers", leaving fundamentals uncovered and explanations abstract/hard to follow. | **Complete A–Z coverage for every technology**, starting from true fundamentals ("how `SELECT ... FROM` works", "variables, loops, lists, dicts") cleanly all the way to intermediate patterns and production internals, written in plain English with intuitive analogies, step-by-step worked examples, **Wrong vs. Right** comparisons, and line-by-line execution traces. Total curriculum grows from **130 → 314 lessons**, **125 → 187 labs**, and **90 → 164 Interview Q&As** (with dedicated 30+ Commonly Used Functions/Commands reference modules across every track and heavy practice concentration in SQL, Python, PySpark, Data Modeling, and Snowflake). |
| 6 | **UI truncation & broken ASCII diagram boxes** (`media_1797430846730_d4346179.jpg`, `media_1797431252352_ae3c4070.jpg`): Course card titles clip mid-word (`dbt & Analytics Enginee...`, `Apache Kafka & Streami...`), category labels clip (`Architecture & Stor...`), lesson sidebar titles clip (`2.1 LEFT JOIN Predicate Placement & Three-Val...`), and text diagrams render inside `<CodeBlock>` with a `TEXT` badge, `Copy` button, and right-edge horizontal overflow. | **Clean responsive card titles & wrapped sidebar titles** (no single-line ellipsis truncation on course headings or module lesson buttons). **Dedicated `<DiagramBlock>` component** for architecture/flow diagrams (` ```diagram` fenced blocks) that renders crisp wrapped monospace/structured flow cards with **no `TEXT` badge, no `Copy` button, and zero horizontal clipping**. |

---

## 2. Goals, Non-Goals, Anti-Goals & Constraints

### Goals
1. **Single-Stop A–Z Reference & Practice Studio:** A learner with zero context *or* a candidate brushing up before an interview can open any of the 15 technologies and read an ordered A–Z curriculum from fundamentals to advanced internals, copy clean code examples, run interactive examples/labs in-browser, and drill realistic interview Q&As.
2. **Clarity First:** Every lesson explains *what* the concept is in plain words, *why* it matters in real pipelines, *how* it works step by step, **worked examples (Basic → Practical → Edge Case)** with visible input/output tables and trace walkthroughs, and **Wrong vs. Right** comparisons.
3. **Clean Google-Inspired Light & Dark UI:** Preserve the crisp Material-surface card styling, soft shadows, high-contrast typography, light/dark toggle, and responsive layout—free of engineering jargon or clutter.
4. **Heavyweight Practice Coverage on Core Interview Tracks:** SQL (40 labs), Python (40 labs), PySpark (30 labs), Data Modeling (12 labs), and Snowflake (10 labs) lead the hands-on lab bank, while every single one of the 15 courses includes real executable labs on our shared engines.
5. **100% Static & Cloud-Portable:** Continue deploying cleanly to GitHub Pages or any static CDN/container with zero backend servers required at runtime.

### Non-Goals
- No user accounts, cloud auth, paid paywalls, or backend execution APIs in V2 (V1's `ExecutionAdapter` and `ProgressStore` abstractions remain ready for future swap).
- No live AWS/Databricks/Terraform/Docker daemon provisioning inside the browser (labs for platform/IaC/cloud courses simulate authentic configuration, DAG, policy, cost, plan-diff, and query-pruning semantics using deterministic Python/SQL datasets).
- No interactive flashcard timers or gamified streaks (`5-Min Brush-Up` / `5-Min Warmup` removed intentionally).

### Anti-Goals
- **Do NOT write "encyclopedia bullet lists" or vague hand-wavy summaries.** A 3-sentence "Core Concept" with jargon like *three-valued logic predicates* without first showing an example table is considered a defect.
- **Do NOT gate lessons on prior senior knowledge.** Fundamentals (`SELECT`, `JOIN`, Python `dict`, Spark transformations vs. actions) must be taught cleanly, not skipped.
- **Do NOT display internal library/runtime names** (`DuckDB-Wasm`, `Pyodide`, `pyspark_shim`, `localStorage`, `WASM`) anywhere in visible UI text, badges, tooltips, or footers.

### Constraints (Inherited from `AGENTS.md`)
1. Strict separation of content vs. code: all curriculum content lives under `content/courses/<slug>/`.
2. Every `course.json`, `datasets.json`, lesson frontmatter, `challenges/*.json`, and `drills.json` MUST pass `npm run validate:content`.
3. Every challenge and every `runnable` fenced block in `modules/*.md` MUST pass `npm run test:solutions`.
4. `src/engines/python/pyspark_shim.py` MUST stay pure Python 3.9+ stdlib-only.
5. UI uses `getExecutionAdapter()`, `ProgressStore`, `HashRouter`, and `VITE_BASE_PATH`.

---

## 3. Approaches Considered & Selected

### Approach A: Incremental Patching of V1 Lessons + Adding 5 Courses
- Keep existing V1 prose and append "Basics" modules at the front; leave existing `BrushUpTab` schema optional.
- *Rejected:* V1's existing prose carries a "senior-only, dense reference" voice (`3VL`, terse explanations, inconsistent depth across SQL/Python) and `BrushUpSchema` / `Bento` dead weight would persist across content and schemas.

### Approach B (Selected): Clean V2 Schema, UI Cleanup & Unified A–Z Curriculum Rewrite
- Update `src/content/schemas.ts`, `src/content/markdown.ts`, Home Hub UI, and Course Workspace UI cleanly for V2.
- Rewrite/expand all 10 existing courses to the canonical **6-part A–Z Lesson Standard** and add the 5 new courses (plus split Lakehouse cleanly into **Delta Lake & Parquet** and **Apache Iceberg**), reaching **15 ordered courses, 132 modules, 314 lessons, 187 labs, and 164 Interview Q&As**.
- Execute all 187 labs across the existing proven browser engines (DuckDB SQL engine with Snowflake dialect preprocessor, Python worker, and pure-Python `pyspark_shim.py`) with zero new WASM binaries required.
- *Why Selected:* Guarantees uniform A–Z quality across every single technology, eliminates all user-reported UI friction, stays 100% static/offline-ready, and avoids inflating client bundle/WASM startup size despite expanding from 10 to 15 courses (because course Markdown and lab JSON remain lazy-loaded per course chunk).

---

## 4. V2 UI & Information Architecture

### 4.1 Global Shell (`AppHeader` & Theme)
- **Top Header Bar:**
  - Left: Brand mark + `Data Engineering Cookbook` (clicking navigates to `#/`).
  - Center: Global search input (`Search concepts, SQL, Python, Spark, Snowflake, AWS…` + `⌘K` shortcut). Filters courses/lessons/labs/Q&As cleanly across all 15 technologies.
  - Right:
    - Overall Progress pill (`X / 314 Lessons · Y / 187 Labs · Backup`) — opens the existing Import/Export Progress modal cleanly without mentioning `localStorage` in copy (`"Export or restore your learning progress as a JSON file."`).
    - Light / Dark Mode toggle (`#FFFFFF` Google-app light mode default; `#0F1419` / `#161B22` slate dark mode).

### 4.2 Home Hub (`src/pages/HomeHubPage.tsx`)
- **Removed completely:**
  - The 3-card top Bento strip (`INTERVIEW READINESS` large card, `IN-BROWSER RUNTIMES` card listing DuckDB-Wasm / Pyodide + PySpark Shim / Hybrid Platform Labs, and `5-MIN WARMUP DRILL` card).
  - Any footer badge or pill mentioning `WASM Ready`, `Senior Prep`, `Lazy-loaded`, `Pyodide`, `DuckDB`, or `Shim`.
- **Hero + Quick Jump Strip (Compact, Clean):**
  - Clean title & subtitle:
    - Heading: **Data Engineering Cookbook**
    - Subtitle: *Master every core data engineering skill from A to Z — clear concepts, runnable labs, and interview prep in one place.*
  - Category Filter Pills (Ordered to match the learning path):
    - `All (15)` · `1. Foundations` · `2. Processing & Streaming` · `3. Warehouses & Lakehouse` · `4. Orchestration & Transform` · `5. Cloud, IaC & DevOps` · `6. Architecture`
  - **Ordered Track Grid (default view when `All` is selected):**
    - Courses render grouped under their **6 ordered category headers** (each header shows step badge + category name + brief 1-line summary), and sorted strictly by `course.order` (`1` through `15`).
    - When filtering by a single category or search query, only matching cards render in `course.order` ascending.

### 4.3 Course Card Design (No Truncation, Clean Copy)
Fixes `media_1797430846730_d4346179.jpg` clipping completely:
- **Top Row:**
  - Category icon tile (soft tinted square).
  - Right: Course step indicator (`Track 01` .. `Track 15`) + clean circular progress ring (`0%` .. `100%`). No `Flagship` / `Senior Prep` / `WASM` clutter badges.
- **Title & Category:**
  - Category label (`FOUNDATIONS`, `WAREHOUSES & LAKEHOUSE`, etc.): allowed to wrap cleanly (`leading-tight`), **no `truncate` / `text-overflow: ellipsis`**.
  - Course title (e.g., `dbt`, `Apache Kafka & Streaming`, `Delta Lake & Parquet`, `Data Engineering System Design`): full wrapping up to 2 lines (`line-clamp-2` max only if genuinely huge, otherwise natural fit on `text-[17px] font-semibold` so **none of the 15 course names ever clip mid-word**).
- **Description:** Concise 2–3 line plain-English summary covering A–Z scope (no `"Staff-level..."` gating language).
- **Topic Pills:** Up to 4 concise topic tags (`flex-wrap gap-1.5`, **no truncation**).
- **Card Footer (Bottom bar):**
  - Left: Plain lab label (`SQL Lab`, `Python Lab`, `PySpark Lab`, `SQL & Schema Lab`, `Hands-On Lab`) with subtle colored dot.
  - Right: `<N> Lessons · <M> Labs →` (e.g. `30 Lessons · 40 Labs →`).

### 4.4 Course Workspace (`src/pages/CourseWorkspacePage.tsx`)
- **Top Course Subheader:**
  - `← All Tracks` breadcrumb + Track badge (`Track 01 · Foundations`) + Course Title + completion summary (`X / N Lessons · Y / M Labs`).
  - **Exactly 3 Tabs** (replacing V1's 4 tabs; `1. Learn` is ALWAYS default when opening a course):
    1. **`1. Learn (A–Z Guide)`** (Default tab)
    2. **`2. Practice Lab`** (`<M>` count badge)
    3. **`3. Interview Q&A`** (`<K>` count badge)
- **URL Hash Query:**
  - `#/course/<slug>` defaults to `learn` tab (`tab=learn`).
  - `#/course/<slug>?tab=lab&challenge=<id>` opens Practice Lab directly.
  - `#/course/<slug>?tab=drills` opens Interview Q&A directly.
  - Backward compatibility guard: if an old link has `?tab=brushup`, silently redirect to `learn`.

#### Tab 1: `1. Learn (A–Z Guide)`
- **Left Sidebar (`w-72 lg:w-80`, collapsible on tablet/mobile):**
  - Lists all modules in `module.order` (`1..N`) with module title wrapped cleanly (`whitespace-normal text-left`, **no single-line ellipsis truncation**).
  - Each lesson button wraps naturally across up to 2–3 lines, shows lesson number (`1.1`, `1.2`), title, estimated reading minutes badge, and a clean green checkmark when reviewed.
  - Note: Keep `Module` groups cleanly collapsible (all expanded by default, or active module + ability to collapse/expand) for courses with 8–10 modules (SQL/Python).
- **Main Reading Pane:**
  - Module pill + reading time + `Mark Reviewed` / `Reviewed ✓` button.
  - Lesson Title + topic tags.
  - Clean structured Markdown prose following the **6-Part A–Z Lesson Standard** (Section 5).
  - **Interactive Code Blocks:**
    - `mode: 'plain'` → clean syntax-highlighted read-only block with **Copy** button.
    - `mode: 'reference'` (with `lang` such as `hcl`, `yaml`, `dockerfile`, `sql`, `python`) → syntax-highlighted block with language pill, **Copy** button, and `"Reference Example"` subtle label (no `"Simulated"` or tech jargon).
    - `mode: 'runnable'` → syntax-highlighted block + **Copy** button + **Run in Browser** (`Run`) button that executes directly against the lesson's configured datasets and renders a crisp inline output table or console stdout right below the block.
  - **Dedicated `<DiagramBlock>` (`mode: 'diagram'`) — Fixes `media_1797431252352_ae3c4070.jpg`:**
    - Triggered by fenced blocks ` ```diagram ` (optional `title="..."` attribute in the fence info string, e.g., ```` ```diagram title="LEFT JOIN Filtering Flow" ````).
    - Renders as a clean bordered slate/blue-tinted diagram container (`rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-900/60 p-4`).
    - Optional small diagram header row (`Visual Flow: <title>` or `Architecture Flow`) — **NO `TEXT` badge, NO `Copy` button**.
    - Inside: formatted lines with responsive wrapping (`whitespace-pre-wrap break-words font-mono text-[13px] leading-relaxed`) OR compact responsive step cards/arrows so diagrams **never clip or require horizontal scrolling** on desktop or tablet screens (`>= 768px`). Lines stay `<= 72` characters by authoring convention as well.
  - **Bottom Lesson Navigation:** `← Previous Lesson` | `Mark Reviewed & Continue →` + optional `"Practice this in Lab →"` button linking to `#/course/<slug>?tab=lab&challenge=<first-id>` whenever frontmatter `linkedChallengeIds` is non-empty (optional per-lesson).

#### Tab 2: `2. Practice Lab`
- Clean two-column Workbench:
  - **Left Pane:** Challenge selector grouped by difficulty (`Fundamentals` / `Intermediate` / `Advanced` — replacing senior-gated labels), full problem statement, clear **Input Schema / Sample Input Tables**, **Expected Output**, expandable **Hints** (`Hint 1`, `Hint 2`), and after submitting or clicking **Show Solution**, clean **Reference Solution + Explanation** with **Copy** button.
  - **Right Pane:** Dataset Schema / Table Preview strip (for SQL/Snowflake/Iceberg/Delta/Data Modeling) or Input Context preview, CodeMirror editor (`Copy`, `Reset`, `Run Code` for scratchpad runs, `Check Answer` to run visible + hidden test cases), Result Table / Stdout diff panel with clear per-test-case pass/fail diagnostics.
  - All copy uses plain labels (`Loading SQL workspace…`, `Loading Python workspace…`, `Running tests…` — never `"Initializing Pyodide + PySpark Shim"` or `"Booting DuckDB-Wasm"`).

#### Tab 3: `3. Interview Q&A`
- Filterable by Difficulty (`All`, `Foundations`, `Intermediate`, `Deep Dive`) and Search.
- Each Q&A card displays:
  - Difficulty tag + topic tags + **"What interviewers look for"** concise summary cue.
  - Question text.
  - Toggleable **Structured Model Answer** (clear explanation, tradeoff comparison table or example snippet where useful, and follow-up traps).
  - Self-assessment toggle: `Needs Review` / `Confident ✓` (persisted via `ProgressStore`).

---

## 5. A–Z Lesson Writing Standard (Authoring Contract)

Every single one of the **314 lessons** across all 15 technologies MUST follow this exact authoring standard.

### 5.1 Tone & Pedagogy Rules
1. **No assumed prior mastery within the topic:** Teach the mental model before naming the formal jargon. Introduce a concept like *three-valued logic* by first showing what happens when `NULL = 'paid'` is checked, then naming `UNKNOWN`.
2. **Concrete before abstract:** Show a 3–5 row tiny sample table first so the reader can trace every row in their head, then formalize the rule.
3. **Explain the *why*, not just syntax:** Explain *why* a `LEFT JOIN` filter in `WHERE` drops unmatched rows, *why* Snowflake micro-partitions skip files, or *why* Parquet row-group statistics help predicate pushdown.
4. **Target word count & structure:** **1,400–2,200 total words** (`>= 1,100` total words, `>= 750` prose-only words) per lesson, using **3+ concept-specific `## ` side headings before `## Worked Examples`** (replacing generic boilerplate headings like `## What It Is & Why It Matters` or `## How It Works`) and **3–4 concrete `❌ Wrong` vs. `✅ Right` patterns**, with zero fluff and strict **No-Forward-Syntax** ordering (early Modules 1–2 only use syntax already taught).
5. **Copyable & runnable:** All SQL, Python, PySpark, Data Modeling, Iceberg, and Delta lessons include at least one `runnable` fenced block verified by `npm run test:solutions`. Platform/IaC/Architecture lessons include clean copyable `reference` snippets (HCL, YAML, Dockerfile, IAM JSON, Kafka config, Airflow DAG) and/or runnable simulation helpers where specified.

### 5.2 Canonical Concept-by-Concept Lesson Structure

Every `modules/<M>.<L>-<slug>.md` MUST follow this structure in order:

1. **Concept-Specific `## ` Opening & Mechanics Headings (3+ `## ` sections before Worked Examples)** — explain concepts one by one under descriptive `## ` side headings (and optional `### ` subheadings), forbidding generic boilerplate titles (`What It Is & Why It Matters`, `How It Works`, `Overview`, `Introduction`), with Syntax/Option tables and ` ```diagram ` visual flows where helpful.
2. **`## Worked Examples`** (2–3 progressive examples: **Example 1: Basic**, **Example 2: Practical Pipeline Case**, **Example 3: Edge Case / Subtle Behavior**). Each worked example shows:
   - Tiny sample input table (or input data).
   - Clean fenced code block (`runnable` where executable on the course's runtime, `reference` otherwise).
   - Expected output table or printed result.
   - **Why this output happened (line-by-line trace)**: explains row-by-row or step-by-step how input became output.
4. **`## Common Mistakes (Wrong vs. Right)`** (Side-by-side ❌ Wrong vs. ✅ Right snippet or comparison explaining the silent bug or performance trap).
5. **`## When to Use & Comparisons`** (Compact Markdown comparison table comparing related approaches, e.g., `WHERE` vs. `HAVING` vs. `QUALIFY`, or `Iceberg` vs. `Delta Lake` vs. `Parquet`, when applicable; optional for pure single-syntax basics like Python variables).
6. **`## Key Takeaways`** (3–5 crisp summary bullets).
6. **`## Key Takeaways`** (3–5 crisp bullet points summarizing rules to remember).

### 5.3 Before (V1) vs. After (V2) Example — SQL `LEFT JOIN` & `NULL` Filtering

This comparison defines the exact quality bar every V2 lesson must hit:

**Before (V1 Style — Vague & Dense):**
> *Core Concept:* SQL uses three-valued logic (3VL): predicates evaluate to TRUE, FALSE, or UNKNOWN. WHERE retains only TRUE rows, rejecting both FALSE and UNKNOWN. Consequently, placing a filter on the nullable (right) side of a LEFT JOIN inside WHERE instead of ON silently converts the outer join into an INNER JOIN—unless you explicitly test IS NULL.

**After (V2 Style — Clear, Step-by-Step, Example-Driven):**
> ## What It Is & Why It Matters
> A `LEFT JOIN` promises to keep **every row from the left table**, even when the right table has no matching row. In data pipelines, you use it to combine customers with orders (without losing customers who never bought anything), or events with lookup tables.
>
> One of the most common SQL bugs happens when you filter columns from the right table in `WHERE` instead of `ON`—silently turning your `LEFT JOIN` into an `INNER JOIN` and dropping rows without any error message.
>
> ## How It Works
> SQL executes `ON` **during** the join match, and `WHERE` **after** the join finishes:
>
> ```diagram title="ON vs WHERE Execution Order in a LEFT JOIN"
> [Left Table] + [Right Table filtered by ON]
>        │
>        ├── Match found    ──▶ (Left cols, Right cols)
>        └── No match found ──▶ (Left cols, NULL, NULL...)
>                                      │
>                                      ▼
>                            [WHERE runs HERE]
>               Rows where WHERE evaluates FALSE or UNKNOWN are dropped!
> ```
>
> In SQL, comparing any value to `NULL` (`NULL = 'paid'` or `NULL != 'paid'`) never returns `TRUE` or `FALSE`—it returns `UNKNOWN` (SQL's third logical state alongside `TRUE` and `FALSE`). `WHERE` keeps **only `TRUE` rows**, so rows padded with `NULL` fail `WHERE o.status = 'paid'`.
>
> ## Worked Examples
> Suppose `customers` has `(1, 'Ava')` and `(2, 'Ben')`, and `orders` has `(101, customer_id=1, 'paid')` and `(102, customer_id=2, 'cancelled')`:
>
> **Example 1: Keeping all customers while counting only paid orders (`ON` filter)**
> ```sql runnable
> SELECT c.customer_id, c.name, o.order_id, o.status
> FROM customers c
> LEFT JOIN orders o
>   ON c.customer_id = o.customer_id
>  AND o.status = 'paid'
> ORDER BY c.customer_id;
> ```
> **Trace:** For Ava (`1`), order `101` matches both `customer_id = 1` and `status = 'paid'`. For Ben (`2`), order `102` is `cancelled`, so `ON` finds zero matching rows in `orders`—and `LEFT JOIN` still outputs `(2, 'Ben', NULL, NULL)`. Because there is no `WHERE` clause, Ben stays in the result.
>
> **Example 2: Anti-join pattern (finding customers with NO paid orders)**
> ```sql runnable
> SELECT c.customer_id, c.name
> FROM customers c
> LEFT JOIN orders o
>   ON c.customer_id = o.customer_id
>  AND o.status = 'paid'
> WHERE o.order_id IS NULL
> ORDER BY c.customer_id;
> ```
> **Trace:** After the `LEFT JOIN` pads Ben with `NULL`s, `WHERE o.order_id IS NULL` evaluates to `TRUE` for Ben and `FALSE` for Ava (`101`), cleanly returning Ben.
>
> ## Common Mistakes (Wrong vs. Right)
> - ❌ **Wrong:** Putting `WHERE o.status = 'paid'` after `LEFT JOIN orders o ON c.customer_id = o.customer_id`. Ben's row becomes `(2, 'Ben', NULL, NULL)`, then `NULL = 'paid'` becomes `UNKNOWN`, and `WHERE` drops Ben.
> - ✅ **Right:** Move right-table conditions you want applied *before* NULL-padding into `ON` (`AND o.status = 'paid'`), or keep `WHERE (o.status = 'paid' OR o.order_id IS NULL)`. Use `COALESCE(o.status, 'none')` or `IS DISTINCT FROM` when comparing nullable columns safely.

---

## 6. Complete Ordered 15-Technology Catalog & A–Z Syllabi

### 6.0 Pedagogical Ordering Standard (Cross-Track & In-Track)

V2 enforces strict **A–Z learning order** at two levels so a learner never hits an unexplained prerequisite:

1. **Cross-Track Dependency Order (`order: 1..15`):**
   - `SQL → Python → Data Modeling` builds query, scripting, and schema fundamentals first.
   - `PySpark & Apache Spark → Apache Kafka & Streaming` introduces distributed batch and event-stream processing next.
   - `Delta Lake & Parquet → Apache Iceberg → Snowflake → Databricks` teaches columnar storage and open table formats (`Parquet`/`Delta`/`Iceberg`) **before** the cloud warehouses and lakehouse platforms that run on them.
   - `dbt → Apache Airflow` layers analytics transformations and orchestration over those warehouses and lakehouses.
   - `AWS for Data Engineering → Terraform & IaC → Docker, Git & CI/CD` covers cloud infrastructure, Infrastructure-as-Code, containers, and deployment automation.
   - `Data Engineering System Design` synthesizes all 14 preceding tracks into end-to-end architecture interviews.
2. **Canonical 7-Stage In-Track Progression (Modules `1..N` Inside Every Track):**
   - **Stage 1 — Foundations & Mental Model:** What the technology is, core architecture/execution model, and first working example.
   - **Stage 2 — Core Building Blocks & Everyday Operations:** Schemas/types, basic syntax, reading/writing I/O, or core workflow commands.
   - **Stage 3 — Commonly Used Functions / Commands / Patterns Reference (30+ items):** Dedicated hands-on reference module covering the 30+ everyday functions, CLI commands, table properties, or patterns practitioners use constantly.
   - **Stage 4 — Intermediate Composition & Patterns:** Aggregations, joins, windowing, layered models, incremental syncs, or branching/mapping.
   - **Stage 5 — Advanced Features & Extensibility:** UDFs, custom macros/operators, streaming/CDC, semi-structured data, state surgery, or multi-environment scaling.
   - **Stage 6 — Under the Hood (Internals & Performance Tuning):** Query planners, storage pruning, clustering, skew/spill tuning, caching, and profiling/Spark UI.
   - **Stage 7 — Production Operations, Governance, FinOps & Case Studies:** Security/RBAC, CI/CD, observability, cost optimization, troubleshooting, and end-to-end interview walkthroughs.

### 6.1 Course Ordering & Inventory Summary

All courses have an integer `order` (`1..15`) and map to one of 6 ordered categories:

| Order | Category | Slug | Display Title | Modules | Lessons | Practice Labs | Interview Q&As | Lab Environment |
|---:|---|---|---|---:|---:|---:|---:|---|
| 1 | `Foundations` | `sql` | **SQL** | 10 | 32 | **40** | 15 | Interactive SQL Lab |
| 2 | `Foundations` | `python` | **Python** | 10 | 32 | **40** | 15 | Interactive Python Lab |
| 3 | `Foundations` | `data-modeling` | **Data Modeling** | 8 | 20 | **12** | 12 | SQL & Schema Lab |
| 4 | `Processing & Streaming` | `pyspark` | **PySpark & Apache Spark** | 11 | 30 | **30** | 12 | PySpark Practice Lab |
| 5 | `Processing & Streaming` | `kafka` | **Apache Kafka & Streaming** | 9 | 18 | 5 | 10 | Streaming Hands-On Lab |
| 6 | `Warehouses & Lakehouse` | `delta-lake` | **Delta Lake & Parquet** | 8 | 17 | 6 | 10 | Delta & Parquet Lab |
| 7 | `Warehouses & Lakehouse` | `apache-iceberg` | **Apache Iceberg** | 8 | 17 | 6 | 10 | Iceberg SQL Lab |
| 8 | `Warehouses & Lakehouse` | `snowflake` | **Snowflake** | 10 | 25 | **10** | 12 | Snowflake SQL Lab |
| 9 | `Warehouses & Lakehouse` | `databricks` | **Databricks** | 9 | 20 | 6 | 10 | Databricks Hands-On Lab |
| 10 | `Orchestration & Transform` | `dbt` | **dbt** | 8 | 17 | 6 | 10 | dbt SQL Lab |
| 11 | `Orchestration & Transform` | `airflow` | **Apache Airflow** | 9 | 18 | 6 | 10 | Airflow Python Lab |
| 12 | `Cloud, IaC & DevOps` | `aws` | **AWS for Data Engineering** | 9 | 20 | 6 | 10 | AWS Hands-On Lab |
| 13 | `Cloud, IaC & DevOps` | `terraform` | **Terraform & IaC** | 8 | 17 | 5 | 10 | Terraform Plan Lab |
| 14 | `Cloud, IaC & DevOps` | `docker-cicd` | **Docker, Git & CI/CD** | 7 | 14 | 4 | 8 | DevOps Hands-On Lab |
| 15 | `Architecture & System Design` | `system-design` | **Data Engineering System Design** | 8 | 17 | 5 | 10 | Architecture Lab |
| **Total** | **6 Categories** | **15 Tracks** | **A–Z DE Curriculum** | **132** | **314** | **187** | **164** | **All Offline & Browser-Ready** |

---

### 6.2 Track-by-Track A–Z Syllabi

#### Track 01 — SQL (`sql` · 10 Modules · 32 Lessons · 40 Labs · 15 Q&As)
*Follows strict A–Z order: query basics → types/NULLs → 35+ commonly used SQL functions → grouping → joins → subqueries/CTEs → window functions → DDL/DML/ACID → execution plans/indexing → production & interview patterns.*
- **Module 1: SQL Foundations & Query Basics (3L):** `1.1 Relational Tables, Schemas & SELECT Basics`, `1.2 Filtering Rows (WHERE, IN, BETWEEN, LIKE, Logical Operators)`, `1.3 Sorting, Deduplication & Pagination (ORDER BY, DISTINCT, LIMIT/OFFSET)`
- **Module 2: Data Types, Expressions, NULLs & Conditional Logic (3L):** `2.1 Data Types, Casting & NULL Semantics (IS NULL, Three-Valued Logic)`, `2.2 Conditional Expressions (CASE WHEN, Pivoting with CASE)`, `2.3 Safe Comparisons (COALESCE, NULLIF, IS DISTINCT FROM)`
- **Module 3: Commonly Used SQL Functions Reference — 35+ Functions (3L):**
  - `3.1 String & Regex Functions (CONCAT, SUBSTRING, TRIM, REPLACE, SPLIT_PART, LOWER/UPPER, LENGTH, LEFT/RIGHT, REGEXP_REPLACE, REGEXP_EXTRACT)`
  - `3.2 Date & Timestamp Functions (CURRENT_DATE, CURRENT_TIMESTAMP, DATE_TRUNC, DATE_DIFF, DATE_ADD, EXTRACT, TO_DATE, STRFTIME/TO_CHAR, INTERVAL)`
  - `3.3 Math, Null, Conditional & Semi-Structured Functions (ROUND, CEIL, FLOOR, ABS, MOD, POWER, COALESCE, NULLIF, GREATEST, LEAST, JSON_EXTRACT, UNNEST, ARRAY_AGG, STRING_AGG)`
- **Module 4: Aggregations & Grouping (3L):** `4.1 Aggregate Functions (COUNT, SUM, AVG, MIN, MAX & NULL Rules)`, `4.2 GROUP BY & HAVING vs WHERE`, `4.3 Multi-Level Aggregations (ROLLUP, CUBE, GROUPING SETS)`
- **Module 5: Joins & Set Operations (3L):** `5.1 INNER JOIN & Multi-Table Join Graphs`, `5.2 LEFT, RIGHT, FULL OUTER & CROSS JOIN (ON vs WHERE Rules)`, `5.3 Self-Joins, Non-Equi Joins, UNION / INTERSECT / EXCEPT`
- **Module 6: Subqueries, CTEs & Recursive SQL (3L):** `6.1 Scalar, List & Correlated Subqueries (EXISTS vs IN)`, `6.2 Common Table Expressions (WITH) & Chained Pipelines`, `6.3 Recursive CTEs (Hierarchies, Graphs & Date Series)`
- **Module 7: Window Functions A–Z (4L):** `7.1 OVER(), PARTITION BY & Running Aggregates`, `7.2 Ranking Functions (ROW_NUMBER, RANK, DENSE_RANK, NTILE)`, `7.3 Navigation & Value Functions (LAG, LEAD, FIRST_VALUE, LAST_VALUE)`, `7.4 Window Frames (ROWS vs RANGE vs GROUPS) & Rolling Windows`
- **Module 8: DDL, DML, Constraints & ACID Transactions (3L):** `8.1 DDL: CREATE, ALTER, Primary/Foreign Keys & Check Constraints`, `8.2 DML: INSERT, UPDATE, DELETE & MERGE (Upserts)`, `8.3 ACID Transactions, Isolation Levels & Locks`
- **Module 9: Execution Internals, Views, Indexing & Query Tuning (3L):** `9.1 Logical Query Execution Order (FROM → WHERE → GROUP BY → HAVING → SELECT → ORDER BY)`, `9.2 Views, Materialized Views & Indexes (B-Tree, Hash, Covering)`, `9.3 Reading EXPLAIN Plans, Join Strategies & Avoiding Fan-Out / Chasm Traps`
- **Module 10: Production DE, Semi-Structured & Interview Patterns (4L):** `10.1 Deduplication, Latest-Snapshot & QUALIFY Patterns`, `10.2 Gaps, Islands, Consecutive Streaks & Sessionization`, `10.3 Funnel Analysis, Retention Cohorts & Running Balances`, `10.4 Querying JSON/Arrays, Pivot/Unpivot & Maintainable SQL Style`
- **Practice Lab (40 Challenges):** Mix of Foundations (12 — basic filtering, aggregates, `CASE`, dates, `GROUP BY`), Intermediate (16 — multi-joins, anti-joins, CTEs, ranking, `LAG`/`LEAD`, rolling 7-day sums, `MERGE`/dedup, retention cohorts), and Hard Interview/LeetCode-style (12 — consecutive logins/gaps-and-islands, median/top-N per group, recursive org hierarchy, overlapping intervals, attribution funnels, running inventory FIFO, anomalous spike detection).

#### Track 02 — Python (`python` · 10 Modules · 32 Lessons · 40 Labs · 15 Q&As)
*Follows strict A–Z order: fundamentals → data structures → functions & decorators → 35+ commonly used built-ins & stdlib tools → files/APIs ETL → error handling/logging → OOP/dataclasses → iterators/generators → concurrency/testing/packaging → DE DSA algorithms.*
- **Module 1: Python Fundamentals & Control Flow (3L):** `1.1 Variables, Numbers, Strings & F-String Formatting`, `1.2 Conditionals, Truthiness & Comparisons (is vs ==)`, `1.3 Loops (for, while, enumerate, zip, break/continue)`
- **Module 2: Core Data Structures & Comprehensions (4L):** `2.1 Lists, Slicing, Sorting & Mutability Semantics`, `2.2 Tuples, NamedTuples & Sets (Membership & Set Math)`, `2.3 Dictionaries, Hashing Internals & Counting`, `2.4 List, Dict & Set Comprehensions Cleanly Written`
- **Module 3: Functions, Scope & Decorators (3L):** `3.1 Defining Functions, *args, **kwargs, Type Hints & Mutable Default Gotchas`, `3.2 Scope (LEGB), Closures & Decorators (Retry, Timing)`, `3.3 Lambdas, Callables & Functional Composition`
- **Module 4: Commonly Used Built-ins & Standard Library Reference — 35+ Functions & Tools (3L):**
  - `4.1 Core Built-ins & String/Regex Methods (len, range, enumerate, zip, sorted, min, max, sum, any, all, map, filter, isinstance, getattr, round, abs, divmod, split, join, strip, replace, startswith/endswith, re.search/findall/sub)`
  - `4.2 collections, itertools & functools (defaultdict, Counter, deque, namedtuple, chain, islice, groupby, product, combinations, lru_cache, partial, reduce, operator.itemgetter)`
  - `4.3 datetime, Timezones & Structured I/O Helpers (datetime, timedelta, zoneinfo, strptime/strftime, json.loads/dumps, csv.DictReader/Writer, pathlib.Path)`
- **Module 5: Files, Formats & API ETL Pipelines (3L):** `5.1 pathlib, Context Managers (with) & Streaming Large Files`, `5.2 CSV, TSV & JSON / JSONL Parsing and Schema Normalization`, `5.3 Flattening Nested API Payloads & Pagination Loops`
- **Module 6: Error Handling, Logging & Config Management (2L):** `6.1 Exceptions (try/except/else/finally) & Custom Error Classes`, `6.2 Structured Logging vs print & Environment Configuration`
- **Module 7: Object-Oriented Python & Data Classes (3L):** `7.1 Classes, __init__, Methods & Special (Dunder) Methods`, `7.2 @dataclass, Inheritance, Composition & ABC Protocols`, `7.3 Enums, Validation & Clean Pipeline Abstractions`
- **Module 8: Iterators, Generators & Memory Efficiency (3L):** `8.1 Iterables vs Iterators & the Iterator Protocol`, `8.2 Generators (yield) & Lazy ETL Streaming Pipelines`, `8.3 Streaming Chunking & Memory-Bounded Transformations`
- **Module 9: Concurrency, Testing & Modern Python Tooling (4L):** `9.1 GIL, Threading (I/O-Bound) vs Multiprocessing (CPU-Bound)`, `9.2 asyncio & Concurrent API Ingestion`, `9.3 pytest Unit Testing, Fixtures, Parametrize & Mocking`, `9.4 Virtual Environments, pyproject.toml, Ruff & Static Typing`
- **Module 10: Data Engineering DSA & Interview Algorithms (4L):** `10.1 Big-O Complexity & Hash Map / Frequency Patterns`, `10.2 Two Pointers, Sliding Window & Prefix Sums`, `10.3 Merging Intervals, Heaps (heapq) & LRU Cache`, `10.4 Graphs, Cycle Detection & DAG Topological Sort`
- **Practice Lab (40 Challenges):** Foundations (12 — dict frequency, dedup preserving order, JSON flattening, CSV cleaning, date bucketing, regex log extract), Intermediate (16 — generator chunking, retry decorator, nested API pagination normalizer, sliding window rate limiter, interval merge, schema diff validator, streaming top-K with `heapq`), Advanced/Interview DSA (12 — LRU cache, DAG cycle detection & topological sort, log anomaly two-pointer window, stream join buffer, checkpoint/watermark state reconciler, CDC apply log).

#### Track 03 — Data Modeling (`data-modeling` · 8 Modules · 20 Lessons · 12 Labs · 12 Q&As)
*Follows strict A–Z order: entities/ER → normalization & OLTP vs OLAP → Kimball star schemas → 30+ modeling patterns/keys/anti-patterns reference → SCD Types 0–6 → complex relationships → Data Vault/OBT/CDC/contracts → end-to-end case studies.*
- **Module 1: Modeling Foundations & ER Diagrams (2L):** `1.1 Entities, Attributes, Relationships, Cardinality & ER Diagrams`, `1.2 Conceptual vs Logical vs Physical Data Models`
- **Module 2: Normalization & OLTP vs OLAP (2L):** `2.1 1NF, 2NF, 3NF & BCNF — Why Normalization Stops Update Anomalies`, `2.2 OLTP vs OLAP: Choosing Normalized vs Dimensional Schemas`
- **Module 3: Kimball Dimensional Modeling Core (3L):** `3.1 Bus Matrix, Grain Declaration & Fact Types (Transaction, Periodic, Accumulating)`, `3.2 Fact Tables: Additive, Semi-Additive & Non-Additive Measures`, `3.3 Dimension Tables, Conformed Dimensions & Star vs Snowflake Schema`
- **Module 4: Commonly Used Modeling Patterns, Keys & Anti-Patterns Reference — 30+ Patterns & Checks (2L):**
  - `4.1 Key & Column Reference (Natural, Surrogate, Composite, Hash/MD5 Keys, Standard Audit Columns: created_at, updated_at, valid_from/to, is_current, _batch_id, _is_deleted)`
  - `4.2 Modeling Checklists & Anti-Patterns (Fan-Out, Chasm Trap, Mixed-Grain Facts, Null Foreign Keys, Over-Snowflaking, Centipede Facts, Factless Fact Tables, Junk/Degenerate/Mini-Dimensions)`
- **Module 5: Slowly Changing Dimensions (SCD Types 0–6) & Temporal Joins (3L):** `5.1 SCD Types 0, 1, 2 & 3 (Overwrite vs History Tracking)`, `5.2 SCD Types 4 & 6 (Mini-Dimensions & Hybrid) + Late-Arriving Facts/Dims`, `5.3 Temporal As-Of Joins & Point-in-Time Snapshot Tables`
- **Module 6: Complex Dimensional Relationships (2L):** `6.1 Many-to-Many Bridge Tables, Allocation Factors & Multi-Valued Dims`, `6.2 Recursive Hierarchies (Parent-Child) & Role-Playing Dimensions`
- **Module 7: Alternative & Modern Lakehouse Modeling Paradigms (4L):** `7.1 Inmon CIF & Data Vault 2.0 (Hubs, Links, Satellites, PIT & Bridge)`, `7.2 One Big Table (OBT) & Activity Schema for Cloud Warehouses`, `7.3 Modeling Semi-Structured Events (Arrays/Structs/JSON) & CDC Streams`, `7.4 Data Contracts, Backward-Compatible Schema Evolution & Semantic Layers`
- **Module 8: End-to-End Industry Modeling Case Studies (2L):** `8.1 Designing an E-Commerce & Two-Sided Marketplace Warehouse`, `8.2 Designing a SaaS Subscription Billing & Rideshare Warehouse`
- **Practice Lab (12 SQL/Schema Labs):** Normalize OLTP tables to Star Schema, build SCD Type 2 `valid_from`/`valid_to` history table, As-Of temporal join, bridge table weighted revenue allocation, accumulating snapshot milestone columns, semi-additive inventory snapshot balance, late-arriving dimension stub backfill, degenerate order-number fact design, Data Vault Hub/Link/Satellite SQL assembly, multi-currency FX conversion fact, role-playing date dimension query, grain fan-out repair.

#### Track 04 — PySpark & Apache Spark (`pyspark` · 11 Modules · 30 Lessons · 30 Labs · 12 Q&As)
*Follows strict A–Z order: Spark architecture → DataFrame basics & I/O → 40+ commonly used PySpark functions → aggregations & windows → joins & reshaping → UDFs/RDDs/accumulators/testing → Spark SQL & lakehouse interop → Catalyst/AQE/Spark UI → tuning/bucketing/memory → cluster sizing & `spark-submit` → Structured Streaming.*
- **Module 1: Spark Foundations & Core Execution Model (3L):** `1.1 Driver, Executors, Cluster Manager & Partitions`, `1.2 Transformations vs Actions, Lazy Evaluation & DAG Lineage`, `1.3 Jobs, Stages, Tasks & Wide vs Narrow Dependencies (Shuffle)`
- **Module 2: DataFrames Basics, Schemas & File I/O (3L):** `2.1 SparkSession, Creating DataFrames & Explicit Schemas (StructType/StructField)`, `2.2 Reading & Writing Files (CSV, JSON, Parquet, ORC, Save Modes & Corrupt Records)`, `2.3 Selecting, Filtering, Casting, Renaming & Column Operations (withColumn, selectExpr, drop)`
- **Module 3: Commonly Used PySpark Functions Reference — 40+ Functions (3L):**
  - `3.1 String, Regex & Math Functions (col, lit, concat, concat_ws, substring, split, trim, lower, upper, initcap, lpad, rpad, regexp_replace, regexp_extract, round, abs, sha2, expr)`
  - `3.2 Date, Timestamp, Null & Conditional Functions (to_date, to_timestamp, date_format, datediff, date_add, date_sub, add_months, date_trunc, current_timestamp, unix_timestamp, coalesce, nullif, isnull, isNotNull, when, otherwise, greatest, least, na.fill, na.drop)`
  - `3.3 Array, Map, Struct, JSON & Higher-Order Functions (explode, explode_outer, posexplode, array_contains, size, collect_list, collect_set, struct, from_json, to_json, get_json_object, transform, filter, monotonically_increasing_id)`
- **Module 4: Grouping, Aggregations & Window Functions (3L):** `4.1 groupBy, agg, rollup, cube & Built-in Aggregate Expressions`, `4.2 Window Specs (partitionBy, orderBy, rowsBetween / rangeBetween)`, `4.3 Ranking (row_number, rank, dense_rank, ntile), lag/lead, Running Totals & Deduplication`
- **Module 5: Joins, Set Operations & Reshaping (3L):** `5.1 inner, left, right, full, cross, left_semi & left_anti Joins + Column Disambiguation`, `5.2 Broadcast Hash Join vs Shuffle Hash Join vs Sort-Merge Join`, `5.3 Pivot, Unpivot (stack), unionByName, intersect & exceptAll`
- **Module 6: Extensibility, Low-Level APIs & Modular Testing (3L):** `6.1 Built-in Expressions vs Python UDFs vs Vectorized Pandas UDFs (Arrow)`, `6.2 Composable Transforms (DataFrame.transform) & Unit Testing PySpark with pytest`, `6.3 RDDs, Broadcast Variables & Accumulators (When Needed & Task-Retry Pitfalls)`
- **Module 7: Spark SQL, Catalog & Lakehouse Interop (1L):** `7.1 Spark SQL, TempViews, Catalog Metadata & Reading/Writing Parquet, Delta & Iceberg`
- **Module 8: Under the Hood — Catalyst, Tungsten, AQE & Spark UI (3L):** `8.1 Catalyst Optimizer (Logical Plans, Predicate Pushdown, Partition Pruning & Whole-Stage Codegen)`, `8.2 Adaptive Query Execution (AQE): Dynamic Coalescing, Join Switching & Skew Join Optimization`, `8.3 Reading explain() Plans & Debugging with the Spark UI (Stages, Shuffle, Spill & GC)`
- **Module 9: Performance Tuning, Partitioning, Bucketing & Memory (3L):** `9.1 Partition Sizing (repartition vs coalesce, Small-Files Problem, maxRecordsPerFile)`, `9.2 Data Skew (Salting, Isolated Broadcast), Bucketing & Dynamic Partition Pruning (DPP)`, `9.3 Caching/Persisting (StorageLevels), Checkpointing & Diagnosing Executor OOM / Spill`
- **Module 10: Cluster Operations, Deployment & Spark Connect (2L):** `10.1 Executor Sizing (Cores, Memory, memoryOverhead), Dynamic Allocation & spark-submit`, `10.2 YARN vs Kubernetes vs Serverless Spark & Spark Connect Architecture`
- **Module 11: Structured Streaming (3L):** `11.1 Micro-Batch Model, Triggers, Checkpoints & Output Modes (Append/Update/Complete)`, `11.2 Event-Time Watermarks, Stateful Windows, Deduplication & Stream-Static / Stream-Stream Joins`, `11.3 foreachBatch Idempotent Upserts, State Store Tuning & Production Recovery`
- **Practice Lab (30 Challenges):** Mix of Foundations (8 — filter/select/cast, null handling, basic groupBy, string/date cleans), Intermediate (12 — left_anti anti-join, window top-N per category, running totals, explode nested JSON arrays, multi-key join + disambiguation, pivot, unionByName), Hard (10 — sessionization with gap threshold, salted skewed join simulation, SCD2 diff detection, funnel conversion steps, deduplication tie-breaker, streak/island detection, inventory rolling balance).

#### Track 05 — Apache Kafka & Streaming (`kafka` · 9 Modules · 18 Lessons · 5 Labs · 10 Q&As)
*Follows strict A–Z order: commit-log basics → topics/replication/KRaft → 30+ CLI commands & configs reference → producers → consumers → delivery semantics & DLQs → Schema Registry → Kafka Connect & Debezium CDC → stateful stream processing.*
- **Module 1: Streaming Foundations & Commit-Log Architecture (2L):** `1.1 Batch vs Streaming & Why a Distributed Commit Log Exists`, `1.2 Brokers, Topics, Partitions, Offsets & Partition Ordering Guarantees`
- **Module 2: Replication, Durability & Cluster Coordination (2L):** `2.1 Leaders, Followers, ISR & min.insync.replicas`, `2.2 KRaft Consensus vs ZooKeeper & Log Retention / Compaction`
- **Module 3: Commonly Used Kafka CLI Commands & Config Reference — 30+ Commands & Configs (2L):**
  - `3.1 Essential CLI Tools (kafka-topics, kafka-console-producer, kafka-console-consumer, kafka-consumer-groups, kafka-configs, kafka-reassign-partitions, kafka-dump-log)`
  - `3.2 Producer, Consumer & Broker Config Cheatsheet (acks, retries, enable.idempotence, linger.ms, batch.size, compression.type, max.in.flight.requests.per.connection, auto.offset.reset, enable.auto.commit, max.poll.records, max.poll.interval.ms, session.timeout.ms, partition.assignment.strategy, isolation.level, retention.ms, cleanup.policy, min.insync.replicas)`
- **Module 4: Producers in Depth (2L):** `4.1 Partitioning Keys, Sticky Partitioner, Batching & Compression`, `4.2 acks (0/1/all), Retries, Idempotent Producers & Transactional Writes`
- **Module 5: Consumers & Consumer Groups (2L):** `5.1 Consumer Groups, Partition Assignment & Parallelism Limits`, `5.2 Offset Commits (Auto vs Manual), Rebalancing (Eager vs Cooperative) & Consumer Lag`
- **Module 6: Delivery Semantics & Reliability (2L):** `6.1 At-Most-Once, At-Least-Once & End-to-End Exactly-Once (EOS)`, `6.2 Dead Letter Queues (DLQ), Poison Pills & Backpressure`
- **Module 7: Serialization & Schema Registry (2L):** `7.1 JSON vs Avro vs Protobuf for Event Streams`, `7.2 Schema Registry & Backward/Forward/Full Compatibility Rules`
- **Module 8: Kafka Connect & CDC Pipelines (2L):** `8.1 Kafka Connect Architecture (Sources, Sinks, Converters & SMTs)`, `8.2 Change Data Capture (Debezium WAL/Binlog) & the Outbox Pattern`
- **Module 9: Stateful Stream Processing (2L):** `9.1 Event Time vs Processing Time, Tumbling/Sliding/Session Windows & Watermarks`, `9.2 Kafka Streams vs Apache Flink vs Spark Structured Streaming`
- **Practice Lab (5 Python Labs):** Deterministic partition key distribution & skew analyzer, consumer-group offset lag & rebalance assignment simulator, DLQ + idempotent deduplication consumer pipeline, Avro-style schema evolution compatibility validator, event-time watermark late-event router.

#### Track 06 — Delta Lake & Parquet (`delta-lake` · 8 Modules · 17 Lessons · 6 Labs · 10 Q&As)
*Follows strict A–Z order: Parquet columnar internals → `_delta_log` protocol → 30+ Delta SQL/PySpark commands & properties reference → ACID concurrency & schema evolution → time travel, MERGE & CDF → skipping, Z-ORDER, Liquid Clustering & deletion vectors → maintenance & UniForm → real-world troubleshooting.*
- **Module 1: Columnar Storage & Apache Parquet Anatomy (3L):** `1.1 Row-Oriented (CSV/Avro) vs Columnar (Parquet/ORC) Storage`, `1.2 Parquet Anatomy: Row Groups, Column Chunks, Pages & Footer Metadata`, `1.3 Encoding & Compression (Dictionary, RLE, Bit-Packing, Snappy vs ZSTD)`
- **Module 2: Delta Lake Foundations & `_delta_log` Protocol (2L):** `2.1 How the Transaction Log (_delta_log JSON & Parquet Checkpoints) Gives S3 ACID`, `2.2 Log Actions: add, remove, metaData, protocol & Log Replay Flow`
- **Module 3: Commonly Used Delta SQL, PySpark Commands & Properties Reference — 30+ Items (2L):**
  - `3.1 Core Delta DDL/DML & Maintenance Commands (CREATE TABLE USING DELTA, CONVERT TO DELTA, MERGE INTO, UPDATE, DELETE, OPTIMIZE, ZORDER BY, CLUSTER BY, VACUUM, RESTORE, DESCRIBE HISTORY, DESCRIBE DETAIL, SHALLOW/DEEP CLONE, replaceWhere)`
  - `3.2 Key Delta Table Properties & Write Options (delta.enableChangeDataFeed, delta.enableDeletionVectors, delta.logRetentionDuration, delta.deletedFileRetentionDuration, delta.targetFileSize, delta.autoOptimize.optimizeWrite, delta.autoOptimize.autoCompact, mergeSchema, overwriteSchema, versionAsOf, timestampAsOf)`
- **Module 4: ACID Transactions, Concurrency & Schema Evolution (2L):** `4.1 Optimistic Concurrency Control (OCC) & Write Conflict Isolation Levels`, `4.2 Schema Enforcement vs Schema Evolution & Column Mapping`
- **Module 5: Time Travel, Cloning, MERGE & Change Data Feed (2L):** `5.1 Time Travel, RESTORE & Cloning (Shallow vs Deep Clone)`, `5.2 MERGE INTO & Change Data Feed (_change_type Tracking)`
- **Module 6: Performance — Skipping, Z-ORDER, Liquid Clustering & Deletion Vectors (2L):** `6.1 Data Skipping Statistics, Partitioning Traps & Target File Sizing`, `6.2 Z-Ordering vs Liquid Clustering & Deletion Vectors (MoR in Delta)`
- **Module 7: Table Maintenance, Delta Sharing & UniForm (2L):** `7.1 OPTIMIZE, VACUUM, Retention Windows & Time-Travel Conflicts`, `7.2 Delta Sharing & Delta UniForm (Iceberg Interoperability)`
- **Module 8: Real-World Parquet + Delta Troubleshooting (2L):** `8.1 Fixing Small Files, High-Cardinality Partitions & Skewed Writers`, `8.2 Choosing Parquet Sizes, Row-Group Targets & Retention Policies`
- **Practice Lab (6 SQL/Python Labs):** Parquet row-group byte savings & predicate skipping query, `_delta_log` action log replay to reconstruct active files at version V, Change Data Feed (`_change_type`) downstream incremental sync query, `MERGE` upsert + soft-delete SQL, Z-order multi-column data skipping comparison, `VACUUM` safe retention window vs active snapshot validator.

#### Track 07 — Apache Iceberg (`apache-iceberg` · 8 Modules · 17 Lessons · 6 Labs · 10 Q&As)
*Follows strict A–Z order: why Iceberg replaced Hive → metadata tree → 30+ Iceberg SQL commands, procedures & properties reference → hidden partitioning & schema evolution → OCC & CoW vs MoR → time travel & WAP branching → compaction & maintenance → multi-engine interop & format comparison.*
- **Module 1: Why Table Formats Exist & Iceberg Catalogs (2L):** `1.1 Problems with Raw Hive Directories & Why Iceberg Replaced Hive Listing`, `1.2 Catalogs (REST, AWS Glue, Nessie, Unity) & Atomic Pointer Swaps`
- **Module 2: Iceberg Metadata Architecture (3L):** `2.1 Snapshots & Metadata Files (metadata.json) — Immutable State History`, `2.2 Manifest Lists (Partition Bounds) & Manifest Files (Column Min/Max/Null Counts)`, `2.3 How a Query Plans a Read: Two-Level Pruning Without File Listing`
- **Module 3: Commonly Used Iceberg SQL, Procedures & Properties Reference — 30+ Items (2L):**
  - `3.1 Core DDL, Partition Transforms & Inspection Metadata Tables (USING iceberg, bucket/truncate/years/months/days/hours, ADD/DROP/REPLACE PARTITION FIELD, FOR VERSION/TIMESTAMP AS OF, CREATE BRANCH/TAG, .snapshots, .history, .files, .manifests, .partitions)`
  - `3.2 Maintenance Stored Procedures & Table Properties (system.rewrite_data_files, expire_snapshots, remove_orphan_files, rewrite_manifests, rollback_to_snapshot, cherrypick_snapshot, write.delete.mode, write.update.mode, write.merge.mode, write.target-file-size-bytes, history.expire.max-snapshot-age-ms, format-version)`
- **Module 4: Hidden Partitioning & Schema Evolution (2L):** `4.1 Hidden Partitioning & In-Place Partition Evolution Without Rewrites`, `4.2 Column-ID-Based Schema Evolution (Rename, Reorder, Add, Drop Safely)`
- **Module 5: Writes, Concurrency & Delete Strategies (2L):** `5.1 Optimistic Concurrency Control (OCC) & Snapshot Conflict Resolution`, `5.2 Copy-on-Write (CoW) vs Merge-on-Read (MoR): Positional vs Equality Deletes`
- **Module 6: Branching, Tagging, Time Travel & WAP (2L):** `6.1 Time Travel Queries, Audits & Instant Rollbacks`, `6.2 Iceberg Branches & Tags (WAP — Write-Audit-Publish Workflow)`
- **Module 7: Table Maintenance & Optimization (2L):** `7.1 Compaction (Bin-Packing vs Sorting) & Orphan File Cleanup`, `7.2 Snapshot Expiration & Manifest Rewrites`
- **Module 8: Multi-Engine Interop & Iceberg v2/v3 (2L):** `8.1 Using Spark, Trino, Snowflake & DuckDB on One Iceberg Table`, `8.2 Iceberg vs Delta Lake vs Hudi — Choosing & Migrating`
- **Practice Lab (6 SQL/Python Labs):** Partition & manifest min/max file pruning simulation, snapshot time-travel diff query, Write-Audit-Publish branch merge validation, positional vs equality delete reconciliation query, small-file compaction bin-packing planner, schema column-ID mapping across renames.

#### Track 08 — Snowflake (`snowflake` · 10 Modules · 25 Lessons · 10 Labs · 12 Q&As)
*Follows strict A–Z order: architecture → virtual warehouses → data loading/Snowpipe → Snowflake SQL features → 35+ commonly used Snowflake functions, system commands & Account Usage views → views/MVs/cloning → Streams, Tasks & Dynamic Tables → micro-partitions, caching & clustering → governance/sharing → Query Profile, FinOps & Snowpark.*
- **Module 1: Snowflake Architecture & Object Hierarchy (2L):** `1.1 Decoupled Storage, Virtual Warehouses & Cloud Services Layer`, `1.2 Databases, Schemas, Stages, File Formats & Editions`
- **Module 2: Virtual Warehouses & Compute Scaling (2L):** `2.1 Warehouse Sizes (XS–6XL), Credits, Auto-Suspend & Auto-Resume`, `2.2 Multi-Cluster Scaling (Standard vs Economy) & Workload Isolation`
- **Module 3: Data Loading & Unloading (2L):** `3.1 COPY INTO, Internal/External Stages & Validation Modes`, `3.2 Snowpipe (Auto-Ingest SQS/Event) vs Snowpipe Streaming`
- **Module 4: Snowflake SQL Power Features (3L):** `4.1 QUALIFY, EXCLUDE/RENAME, GROUP BY ALL & Time Travel (AT/BEFORE)`, `4.2 Semi-Structured Data: VARIANT, OBJECT, ARRAY & LATERAL FLATTEN`, `4.3 MERGE Upserts, Multi-Table Inserts & Stored Procedures (SQL / Snowpark)`
- **Module 5: Commonly Used Snowflake Functions, System Commands & Account Usage Views — 35+ Items (3L):**
  - `5.1 Core Snowflake SQL Functions (TRY_CAST, IFF, NVL, ZEROIFNULL, PARSE_JSON, TO_VARIANT, OBJECT_CONSTRUCT, ARRAY_AGG, LISTAGG, SPLIT_TO_TABLE, DATE_TRUNC, DATEADD, DATEDIFF, HASH, MD5_HEX, REGEXP_SUBSTR)`
  - `5.2 Productivity & System Commands (RESULT_SCAN, LAST_QUERY_ID, GENERATOR, TABLE(FLATTEN(...)), CLONE, UNDROP, SHOW/DESCRIBE, SYSTEM$CLUSTERING_INFORMATION, SYSTEM$STREAM_HAS_DATA, SYSTEM$EXPLAIN_PLAN_JSON)`
  - `5.3 Essential ACCOUNT_USAGE Views (QUERY_HISTORY, WAREHOUSE_METERING_HISTORY, TABLE_STORAGE_METRICS, COPY_HISTORY, ACCESS_HISTORY, GRANTS_TO_ROLES, AUTOMATIC_CLUSTERING_HISTORY)`
- **Module 6: Views, Materialized Views & Zero-Copy Cloning (2L):** `6.1 Standard Views vs Secure Views vs Materialized Views (Cost & Limits)`, `6.2 Zero-Copy Cloning, Time Travel Retention & Fail-Safe Storage Tradeoffs`
- **Module 7: Continuous Pipelines — Streams, Tasks & Dynamic Tables (3L):** `7.1 Streams (Standard, Append-Only, Insert-Only) & METADATA$ACTION`, `7.2 Tasks, Task DAGs & Serverless Tasks`, `7.3 Dynamic Tables (TARGET_LAG, Incremental vs Full Refresh) vs Streams+Tasks`
- **Module 8: Storage Internals, Caching, Clustering & Pruning (3L):** `8.1 Micro-Partitions (50–500MB Compressed Columns) & Zone Maps (Min/Max)`, `8.2 Result Cache, Local SSD Warehouse Cache & Metadata Cache`, `8.3 Clustering Keys, Automatic Clustering & Search Optimization Service`
- **Module 9: Security, Governance & Data Sharing (3L):** `9.1 RBAC Hierarchy, Custom Roles & Least-Privilege Access Design`, `9.2 Dynamic Data Masking, Row Access Policies & Object Tagging`, `9.3 Secure Data Sharing, Reader Accounts & Clean Rooms`
- **Module 10: Query Profile Diagnostics, FinOps, Snowpark & Iceberg (2L):** `10.1 Query Profile Diagnostics (Spill, Pruning, Join Explosion) & Resource Monitors`, `10.2 Snowpark Python, Iceberg Tables on Snowflake & Cortex Overview`
- **Practice Lab (10 Snowflake SQL Labs):** `QUALIFY` latest record dedup, `LATERAL FLATTEN` nested JSON array extraction, `MERGE` upsert into target dimension, stream CDC action (`INSERT`/`UPDATE`/`DELETE`) simulation SQL, Dynamic Table target incremental aggregation, Time Travel / version comparison query, warehouse credit cost & utilization analysis SQL, pruning efficiency query rewrite (`CAST` on column anti-pattern fix), Zero-Copy clone diff audit, RBAC effective permission flattening.

#### Track 09 — Databricks (`databricks` · 9 Modules · 20 Lessons · 6 Labs · 10 Q&As)
*Follows strict A–Z order: lakehouse architecture → compute/Photon/SQL warehouses → 30+ `dbutils`, Databricks SQL, Auto Loader & CLI reference → Unity Catalog → Auto Loader ingestion → Medallion & DLT/Lakeflow → performance & Liquid Clustering → Workflows & Asset Bundles → MLflow/Feature Store.*
- **Module 1: Databricks Lakehouse Architecture (2L):** `1.1 Control Plane vs Compute Plane (Classic vs Serverless)`, `1.2 Workspaces, Git Folders, Notebooks & Databricks Connect`
- **Module 2: Compute, Photon & SQL Warehouses (3L):** `2.1 All-Purpose Clusters vs Job Clusters vs Serverless Compute`, `2.2 Photon Vectorized C++ Engine & Databricks Runtime (DBR)`, `2.3 Databricks SQL Warehouses (Pro vs Serverless) & Query Caching`
- **Module 3: Commonly Used `dbutils`, Databricks SQL, Auto Loader & CLI Reference — 30+ Items (2L):**
  - `3.1 dbutils & Notebook/SQL Essentials (dbutils.fs, dbutils.secrets, dbutils.widgets, dbutils.notebook.run, spark.readStream.format("cloudFiles"), cloudFiles.schemaLocation, cloudFiles.schemaHints, COPY INTO, CREATE STREAMING TABLE, CREATE MATERIALIZED VIEW, APPLY CHANGES INTO, CONSTRAINT ... EXPECT)`
  - `3.2 Unity Catalog, System Tables & Databricks CLI (GRANT/REVOKE, SHOW GRANTS, CREATE VOLUME, system.billing.usage, system.access.audit, system.access.table_lineage, system.lakeflow.job_run_timeline, databricks bundle validate/deploy/run, databricks jobs run-now, databricks fs)`
- **Module 4: Unity Catalog & Data Governance (3L):** `4.1 Three-Level Namespace (Catalog.Schema.Table) & Metastores`, `4.2 Managed vs External Tables, Volumes & Storage Credentials`, `4.3 Fine-Grained RBAC, Row/Column Security, Lineage & System Tables`
- **Module 5: Data Ingestion & Auto Loader (2L):** `5.1 COPY INTO vs Auto Loader (cloudFiles) — Directory Listing vs File Notifications`, `5.2 Schema Inference, Evolution (_rescued_data) & Corrupt Record Handling`
- **Module 6: Medallion Architecture & Delta Live Tables / Lakeflow (3L):** `6.1 Bronze, Silver & Gold Layers — Idempotency & Data Quality Contracts`, `6.2 Delta Live Tables (DLT): Streaming Tables, Materialized Views & Expectations`, `6.3 DLT Modes (Triggered vs Continuous) & CDC APPLY CHANGES`
- **Module 7: Performance & Storage Optimization on Databricks (2L):** `7.1 Predictive Optimization, Liquid Clustering vs Partitioning + Z-ORDER`, `7.2 Compute Sizing, Spot Instances, Photon Cost Analysis & Query Profiles`
- **Module 8: Databricks Workflows & CI/CD (2L):** `8.1 Databricks Jobs (Multi-Task DAGs, Parameters, Triggers & Repairs)`, `8.2 Databricks Asset Bundles (DABs) & Environment Promotion (Dev → Prod)`
- **Module 9: End-to-End Lakehouse & ML Serving Integration (1L):** `9.1 Connecting Ingestion, Unity Catalog, BI, MLflow & Feature Store End-to-End`
- **Practice Lab (6 PySpark/SQL Labs):** Bronze-to-Silver Medallion transform with `_rescued_data` and metadata tagging, SCD Type 1/2 `APPLY CHANGES` batch merge simulation, Auto Loader incremental state tracking, Liquid Clustering vs static partition cardinality analyzer, Unity Catalog 3-level grant hierarchy resolver, Workflow task failure retry & backfill calculation.

#### Track 10 — dbt (`dbt` · 8 Modules · 17 Lessons · 6 Labs · 10 Q&As)
*Follows strict A–Z order: dbt basics → layered architecture → 30+ CLI commands, selectors, Jinja & `dbt_utils` reference → materializations → incremental models & snapshots → testing/contracts → custom Jinja macros & hooks → Slim CI & dbt Mesh.*
- **Module 1: Analytics Engineering & dbt Core Foundations (2L):** `1.1 Why dbt Exists (SQL + Software Engineering Practices)`, `1.2 Project Structure, Profiles, ref(), source() & DAG Dependency Graph`
- **Module 2: Layered Architecture (Staging → Intermediate → Marts) (2L):** `2.1 Naming Conventions, Source Freshness & Clean Staging Layer`, `2.2 Intermediate Transformations & Business-Ready Marts`
- **Module 3: Commonly Used dbt CLI Commands, Selectors, Jinja & `dbt_utils` Reference — 30+ Items (2L):**
  - `3.1 Core CLI & Node Selection Syntax (dbt run, build, test, compile, snapshot, seed, source freshness, docs generate, retry, clone, debug, --full-refresh, +model, model+, @model, tag:, path:, state:modified+, result:error)`
  - `3.2 Essential Jinja Functions & dbt_utils Macros (ref, source, config, this, is_incremental, var, env_var, target, run_query, adapter.get_relation, generate_surrogate_key, date_spine, star, union_relations, pivot, deduplicate)`
- **Module 4: Materializations (2L):** `4.1 Ephemeral, View & Table — Latency vs Compute vs Storage Tradeoffs`, `4.2 Choosing Materializations Across Staging, Intermediate & Marts`
- **Module 5: Incremental Models & Snapshots (3L):** `5.1 is_incremental(), Unique Keys & Lookback Windows for Late Data`, `5.2 Incremental Strategies (merge, delete+insert, insert_overwrite, microbatch)`, `5.3 dbt Snapshots (timestamp vs check) for Automated SCD Type 2`
- **Module 6: Testing, Documentation & Model Contracts (2L):** `6.1 Generic Tests (unique, not_null, accepted_values, relationships) & Singular Tests`, `6.2 Model Contracts, Versions, Store Failures & Docs Lineage`
- **Module 7: Custom Jinja, Macros, Packages & Hooks (2L):** `7.1 Writing Jinja Loops, Conditionals & Custom Reusable Macros`, `7.2 Managing Packages (dbt-expectations), Pre/Post Hooks & On-Run-End`
- **Module 8: Production CI/CD, State Deferral & dbt Mesh (2L):** `8.1 Slim CI (state:modified+ & --defer) and Blue/Green Deployments`, `8.2 dbt Mesh, Public/Private Access & Cross-Project Refs`
- **Practice Lab (6 SQL/Python Labs):** Staging + Mart SQL transformation with grain test, incremental lookback window `MERGE` logic SQL, late-arriving event `delete+insert` partition rewrite SQL, snapshot SCD2 diff simulation, SQL singular test detecting orphaned foreign keys & fan-out sums, dbt graph selector (`+model`, `state:modified+`) resolver in Python.

#### Track 11 — Apache Airflow (`airflow` · 9 Modules · 18 Lessons · 6 Labs · 10 Q&As)
*Follows strict A–Z order: architecture & DagBag → writing DAGs & TaskFlow → 30+ operators, Jinja macros, trigger rules, CLI & configs reference → scheduling/intervals/backfills → branching & dynamic mapping → sensors & deferrables → connections/hooks/custom operators → executors & scaling → testing & production troubleshooting.*
- **Module 1: Airflow Architecture & Core Components (2L):** `1.1 Scheduler, Webserver, Triggerer, Workers & Metadata Database`, `1.2 How a DAG File Is Parsed (DagBag) & Why Top-Level Code Kills Schedulers`
- **Module 2: Writing DAGs & TaskFlow API (2L):** `2.1 Operators, Task Dependencies (>>, chain) & Context Variables`, `2.2 TaskFlow API (@dag, @task), XComs & Passing References vs Payloads`
- **Module 3: Commonly Used Operators, Jinja Macros, Trigger Rules, CLI & Config Reference — 30+ Items (2L):**
  - `3.1 Core Operators, Sensors & Trigger Rules (@dag, @task, BashOperator, PythonOperator, BranchPythonOperator, ShortCircuitOperator, EmptyOperator, TriggerDagRunOperator, S3KeySensor, ExternalTaskSensor, DateTimeSensorAsync, SQLExecuteQueryOperator, HttpOperator; Trigger Rules: all_success, all_done, all_failed, one_failed, none_failed_min_one_success)`
  - `3.2 Jinja Context Macros, CLI & Key Configs ({{ ds }}, {{ ds_nodash }}, {{ logical_date }}, {{ data_interval_start }}, {{ data_interval_end }}, {{ prev_ds }}, {{ params }}, {{ ti.xcom_pull(...) }}, airflow dags test/backfill/list-import-errors/pause, parallelism, max_active_runs, max_active_tasks, min_file_process_interval)`
- **Module 4: Scheduling, Data Intervals & Backfills (2L):** `4.1 Cron/Timetables, logical_date, data_interval_start/end & catchup=False`, `4.2 Idempotent Tasks, Backfills & Handling Late Upstream Data`
- **Module 5: Branching, Dynamic Task Mapping & Datasets (2L):** `5.1 BranchPythonOperator, ShortCircuitOperator & Trigger Rules in Practice`, `5.2 Dynamic Task Mapping (.expand, .partial) & Data-Aware Datasets`
- **Module 6: Sensors & Deferrable Operators (2L):** `6.1 Classic Sensors (poke vs reschedule) & Worker Slot Exhaustion`, `6.2 Deferrable Operators & Asyncio Triggers (Zero-Worker Waiting)`
- **Module 7: Connections, Secrets, Hooks & Custom Operators (2L):** `7.1 Managing Secrets Backends, Connections, Variables & Env Vars`, `7.2 Using Hooks & Writing Clean Custom Operators`
- **Module 8: Executors & Scaling Airflow (2L):** `8.1 LocalExecutor vs CeleryExecutor vs KubernetesExecutor (Tradeoffs)`, `8.2 Pools, Concurrency, Retries, SLAs & Alert Callbacks`
- **Module 9: Testing, CI/CD & Production Troubleshooting (2L):** `9.1 DAG Integrity Tests, Unit Testing Tasks & Local Dev Workflows`, `9.2 Diagnosing Stuck Tasks, Scheduler CPU Spikes & Zombie Tasks`
- **Practice Lab (6 Python Labs):** Compute `data_interval_start`/`end` & backfill windows across schedules, resolve Airflow trigger rules (`all_success`, `none_failed_min_one_success`, `one_failed`) across task states, simulate Dynamic Task Mapping chunk generation, DAG validation & cycle/import check linter, DagBag parse-time overhead detector, pool/concurrency slot scheduler simulator.

#### Track 12 — AWS for Data Engineering (`aws` · 9 Modules · 20 Lessons · 6 Labs · 10 Q&As)
*Follows strict A–Z order: IAM/KMS/VPC security → Amazon S3 data lake → 30+ AWS CLI commands, IAM patterns & service quotas reference → Glue & EMR → Athena & Redshift → Kinesis/MSK/Lambda/EventBridge → Step Functions & MWAA → Lake Formation & CloudWatch/CloudTrail → AWS Data FinOps.*
- **Module 1: AWS IAM, KMS & Networking Foundations (2L):** `1.1 IAM Users, Roles, Trust Policies, Least Privilege & Cross-Account Access`, `1.2 VPC Endpoints (S3 Gateway), Security Groups & KMS Envelope Encryption`
- **Module 2: Amazon S3 as a Data Lake Store (3L):** `2.1 Buckets, Prefixes, Object Keys, Consistency & Multipart Uploads`, `2.2 Partitioning Layout (Hive vs Hash), Small Files & S3 Storage Classes`, `2.3 S3 Lifecycle Policies, Intelligent-Tiering, Event Notifications & Replication`
- **Module 3: Commonly Used AWS CLI Commands, IAM Patterns & Service Limits Reference — 30+ Items (2L):**
  - `3.1 Essential AWS CLI Commands (aws s3 ls/cp/sync/presign, aws s3api list-objects-v2/put-bucket-lifecycle-configuration, aws sts get-caller-identity/assume-role, aws glue start-job-run/get-job-run/get-tables, aws athena start-query-execution/get-query-results, aws kinesis put-record/describe-stream-summary, aws stepfunctions start-execution, aws logs tail, aws ecr get-login-password)`
  - `3.2 IAM Policy Elements, Redshift Commands & Key Service Limits (Effect/Action/Resource/Condition, Explicit Deny precedence, Redshift COPY/UNLOAD/VACUUM/ANALYZE, S3 3,500 PUT / 5,500 GET per prefix, Kinesis 1 MB/s in / 2 MB/s out per shard, Athena 10 MB minimum scan, Glue DPU sizing)`
- **Module 4: AWS Glue, Data Catalog & EMR (3L):** `4.1 Glue Data Catalog, Crawlers (Pros/Cons) & Schema Registry`, `4.2 Glue ETL (DPUs, Bookmarks, Flex) vs Glue Ray/Python Shell`, `4.3 Amazon EMR (EC2 vs EMR on EKS vs EMR Serverless)`
- **Module 5: Serverless Query & Warehousing — Athena & Redshift (3L):** `5.1 Amazon Athena (Trino/Presto): Partition Projection & Cost per TB Scanned`, `5.2 Amazon Redshift Architecture: Distribution Styles (KEY/ALL/EVEN) & Sort Keys`, `5.3 Redshift Serverless, Spectrum & Concurrency Scaling`
- **Module 6: Streaming & Event-Driven Ingestion on AWS (2L):** `6.1 Kinesis Data Streams (Shards, Partition Keys, Resharding) vs Firehose vs MSK`, `6.2 AWS Lambda + SQS + EventBridge for Event-Driven Pipelines`
- **Module 7: Orchestration — Step Functions & MWAA (2L):** `7.1 AWS Step Functions (States, Distributed Map, Retries/Catch)`, `7.2 Amazon MWAA vs Step Functions — Choosing the Right Orchestrator`
- **Module 8: Governance, Auditing & Observability (2L):** `8.1 AWS Lake Formation: Fine-Grained Table/Column/Row Access & LF-Tags`, `8.2 CloudWatch Metrics/Alarms, CloudTrail Auditing & Pipeline Observability`
- **Module 9: AWS Data Platform FinOps Playbook (1L):** `9.1 Systematically Cutting S3, Athena, Glue, EMR & Redshift Costs`
- **Practice Lab (6 Python/SQL Labs):** IAM JSON policy evaluator (Explicit Deny vs Allow precedence), S3 storage class lifecycle TCO calculator, Athena partition-pruning byte-scanned & cost estimator, Glue job bookmark incremental file tracker, Kinesis shard capacity & hot-partition skew calculator, Redshift `DISTKEY`/`SORTKEY` bytes-transferred analyzer.

#### Track 13 — Terraform & IaC (`terraform` · 8 Modules · 17 Lessons · 5 Labs · 10 Q&As)
*Follows strict A–Z order: IaC workflow & providers → HCL essentials → 30+ Terraform CLI commands, HCL functions & meta-arguments reference → state & locking → `count`/`for_each` & modules → multi-environment layouts → lifecycle/drift/refactoring → policy-as-code, GitOps CI/CD & full data stack.*
- **Module 1: Why Infrastructure as Code & Terraform Workflow (2L):** `1.1 Imperative Scripts vs Declarative IaC (init, plan, apply, destroy)`, `1.2 Providers, Resources, Data Sources & Dependency Graph`
- **Module 2: HCL Language Essentials (2L):** `2.1 Variables, Locals, Outputs, Types & Input Validation`, `2.2 Expressions, Splat/For Loops & Dynamic Blocks`
- **Module 3: Commonly Used Terraform CLI Commands, HCL Functions & Meta-Arguments Reference — 30+ Items (2L):**
  - `3.1 Core CLI & State Commands (init, fmt, validate, plan, apply, destroy, output, show, state list/show/mv/rm, import, workspace, graph, providers lock, test)`
  - `3.2 Built-in HCL Functions & Meta-Arguments (merge, lookup, coalesce, try, can, format, join, split, flatten, distinct, toset, tomap, jsonencode, yamlencode, templatefile, cidrsubnet, file, md5; count, for_each, depends_on, provider, lifecycle)`
- **Module 4: Terraform State & Remote Backends (3L):** `4.1 What terraform.tfstate Tracks & Why Local State Fails Teams`, `4.2 Remote State (S3 + State Locking) & Sensitive Values Handling`, `4.3 State Surgery: state mv/rm, import & moved Blocks`
- **Module 5: Scaling Configs — `count`, `for_each` & Modules (2L):** `5.1 count vs for_each (Why Index Shifts Destroy Resources)`, `5.2 Reusable Modules, Versioning & Composition for Data Platforms`
- **Module 6: Multi-Environment Strategy & Workspaces (2L):** `6.1 Directory-per-Environment vs Workspaces vs Terragrunt`, `6.2 Managing Dev, Staging & Prod Snowflake/AWS/Databricks Stacks`
- **Module 7: Lifecycle Rules, Drift & Safe Refactoring (2L):** `7.1 create_before_destroy, prevent_destroy, ignore_changes & replace_triggered_by`, `7.2 Detecting Drift, Handling Manual Console Changes & Safe Refactors`
- **Module 8: Policy-as-Code, Testing & GitOps CI/CD (2L):** `8.1 Plan-on-PR, Apply-on-Merge, tflint, Checkov & OpenTofu Ecosystem`, `8.2 End-to-End Example: S3 Lake + Glue Catalog + IAM Role Module`
- **Practice Lab (5 Python Labs):** HCL dependency DAG topological planner (`plan` creation order), `count` index-shift destroy detector vs `for_each` key stability simulator, state-vs-actual drift diff generator (`add`, `in-place update`, `replace`, `destroy`), environment CIDR & naming-convention policy validator, module variable validation rule tester.

#### Track 14 — Docker, Git & CI/CD (`docker-cicd` · 7 Modules · 14 Lessons · 4 Labs · 8 Q&As)
*Follows strict A–Z order: Git mastery → Docker fundamentals → 35+ Git, Docker, Compose & `kubectl` commands reference → multi-stage builds & Compose stacks → linting/pre-commit → GitHub Actions CI/CD → container deployment & Kubernetes pod basics.*
- **Module 1: Git Mastery for Data Teams (2L):** `1.1 Commits, Branches, Merge vs Rebase & Resolving Conflicts Cleanly`, `1.2 Stash, Cherry-Pick, Reflog Recovery & Clean Commit History`
- **Module 2: Docker Fundamentals (2L):** `2.1 Containers vs VMs, Images, Layers & Build Caching`, `2.2 Writing Clean Dockerfiles (FROM, RUN, COPY, ENV, ENTRYPOINT vs CMD)`
- **Module 3: Commonly Used Git, Docker, Compose & `kubectl` Commands Reference — 35+ Commands (2L):**
  - `3.1 Everyday Git & Recovery Commands (init, clone, status, add -p, commit --amend, branch, switch, merge, rebase -i, cherry-pick, stash, reset --soft/--hard, revert, reflog, bisect, log --graph --oneline)`
  - `3.2 Everyday Docker, Compose & Kubernetes Debugging Commands (docker build -t, run --rm -it -e -v -p, ps, logs -f, exec -it, images, inspect, stats, system prune; docker compose up -d/down/logs/build; kubectl get/describe/logs/exec/apply/rollout)`
- **Module 4: Production Containers & Local Dev Stacks (2L):** `4.1 Multi-Stage Builds, Non-Root Users, .dockerignore & Image Security`, `4.2 Docker Compose for Local Spark, Postgres, Kafka & Airflow Dev Stacks`
- **Module 5: Code Quality & Pre-Commit Automation (2L):** `5.1 Linting, Formatting, Typing & SQLFluff for Python + SQL Repos`, `5.2 Pre-Commit Hooks, Secrets Scanning & Reproducible Dependency Locking`
- **Module 6: CI/CD Pipelines (GitHub Actions) (2L):** `6.1 Triggers, Matrix Builds, Caching & Running Unit/Integration Tests`, `6.2 OIDC Cloud Auth (Keyless AWS/GCP Deploy), Artifacts & Rollbacks`
- **Module 7: Packaging DE Jobs & Kubernetes Basics (2L):** `7.1 Packaging dbt, Python ETL & Airflow Tasks as Versioned Containers`, `7.2 Kubernetes Pod Basics (Requests/Limits, Liveness, OOMKilled) for DE Jobs`
- **Practice Lab (4 Python Labs):** Dockerfile layer-cache invalidation analyzer (predicting which build steps re-run when a file changes), CI affected-target selector from changed file paths + dependency graph, semantic version / git SHA image tag resolver, Kubernetes container CPU/memory limit vs OOMKill headroom calculator.

#### Track 15 — Data Engineering System Design (`system-design` · 8 Modules · 17 Lessons · 5 Labs · 10 Q&As)
*Follows strict A–Z order: interview framework & sizing → ingestion/CDC → 30+ architecture patterns, sizing formulas & tradeoff cheatsheet → storage/compute tiering → observability/SLAs → privacy & multi-region DR → FinOps & tool comparisons → end-to-end interview walkthroughs.*
- **Module 1: Structured Framework for DE System Design (2L):** `1.1 Clarifying Requirements (Volume, Velocity, Latency, SLAs, Schema)`, `1.2 Back-of-the-Envelope Sizing (Storage, Throughput, Shards, Compute)`
- **Module 2: Ingestion & Change Data Capture Architectures (2L):** `2.1 Batch API/File Ingestion vs Event Streaming vs Log-Based CDC`, `2.2 Schema Evolution, Idempotent Sinks & Replayability`
- **Module 3: Commonly Used Architecture Patterns, Sizing Formulas & Tradeoff Reference — 30+ Patterns & Formulas (2L):**
  - `3.1 Sizing Formulas & Latency Numbers Every DE Should Know (Events/sec → GB/day → TB/year with Parquet compression, Kafka partition/broker sizing, Kinesis shards, Warehouse concurrency/credit math, S3/SSD/Network/Cross-AZ latencies)`
  - `3.2 Core Architecture & Reliability Patterns Reference (Medallion, Kappa vs Lambda, Outbox, CDC, Dead Letter Queue, Idempotency Key, Circuit Breaker, Backpressure, Watermark, Write-Audit-Publish, Compaction, Cold Tiering, Data Mesh, Semantic Layer, Feature Store)`
- **Module 4: Storage & Compute Architecture Patterns (2L):** `4.1 Kappa vs Lambda vs Lakehouse Medallion Architecture`, `4.2 Hot / Warm / Cold Tiering, Retention & GDPR/CCPA Deletion`
- **Module 5: Data Quality, Observability & SLA Management (2L):** `5.1 Freshness, Volume, Schema & Distribution Checks (Circuit Breakers)`, `5.2 OpenLineage, Alerting & On-Call Runbooks`
- **Module 6: Privacy, Security & Multi-Region Resilience (2L):** `6.1 PII Tokenization, Pseudonymization & Encryption Boundaries`, `6.2 Multi-AZ vs Multi-Region Disaster Recovery (RPO / RTO)`
- **Module 7: FinOps & Objective Tool Tradeoff Matrices (2L):** `7.1 Warehouse vs Lakehouse vs Streaming Cost Drivers`, `7.2 How to Compare Tools Objectively in Interviews`
- **Module 8: Complete Interview Design Walkthroughs (3L):** `8.1 Design a Real-Time Fraud & Clickstream Analytics Platform`, `8.2 Design a Multi-Tenant SaaS Billing & Usage Metering Pipeline`, `8.3 Design an E-Commerce Order CDC + Feature Store Platform`
- **Practice Lab (5 Python/SQL Labs):** Storage/throughput/cost back-of-the-envelope capacity estimator, PII masking & deterministic tokenization check, GDPR right-to-be-forgotten deletion completeness audit, pipeline SLA critical-path latency calculator, multi-tier (Hot/Warm/Cold) S3 + Warehouse annual cost modeler.

---

## 7. Technical Schema & Migration Contract

This section specifies every file in the codebase that changes between V1 and V2 so implementation requires zero guesswork.

### 7.1 `src/content/schemas.ts` (Exact V1 → V2 Diff)
- **`CourseCategorySchema`**: Update enum from 4 values to the exact 6 ordered categories:
  ```ts
  export const CourseCategorySchema = z.enum([
    'Foundations',
    'Processing & Streaming',
    'Warehouses & Lakehouse',
    'Orchestration & Transform',
    'Cloud, IaC & DevOps',
    'Architecture & System Design',
  ]);
  ```
- **`CourseMetaSchema`**:
  - Add `order: z.number().int().positive()` (unique contiguous `1..15` across courses).
  - Keep existing `engineType: EngineTypeSchema` internally for routing execution (`sql`, `snowflake`, `python`, `pyspark`, `hybrid`) and repurpose `engineLabel` as the plain user-facing card footer label (e.g., `'Interactive SQL Lab'`, `'Interactive Python Lab'`, `'PySpark Practice Lab'`, `'Snowflake SQL Lab'`, `'Hands-On Lab'`), strictly free of banned runtime terms.
  - **Remove** `brushUp` (`BrushUpSchema`, `CheatSheetItemSchema`) and **remove** `tier` (since `Flagship`/`Senior Prep` badges are removed).
- **`LessonFrontmatterSchema`**:
  - Add optional `linkedChallengeIds: z.array(z.string().min(1)).default([])` (`(Our call)` — optional for lessons; conceptual/architecture lessons are not forced to declare 1:1 lab mappings, while `LearnTab.tsx` renders `"Practice this in Lab →"` whenever non-empty).
- **`ChallengeSchema`** *(Preserves existing IDs + backward-compatible extension — `(Our call)`)*:
  - Keep all existing V1 `challenge.id` values intact wherever the course continues (only `lakehouse` labs split cleanly into `apache-iceberg` / `delta-lake`), preserving saved user `solvedChallenges` progress.
  - Keep `difficulty: z.enum(['Easy', 'Medium', 'Hard'])` in JSON for zero churn; `PracticeLabTab.tsx` displays UI labels `Easy` → `Foundations`, `Medium` → `Intermediate`, `Hard` → `Advanced`.
  - Add optional `hints: z.array(z.string().min(5)).optional()` and `solutionExplanation: z.string().min(10).optional()` while keeping `hint` and `solutionCode`. UI renders `hints` (`Hint 1`, `Hint 2`, …) with `[hint]` fallback, and renders `solutionExplanation` (when present) above the copyable `solutionCode`.
  - Section 6.2 difficulty bucket distributions represent approximate composition targets (`±4` tolerance) when combining preserved V1 challenges and ~62 newly authored V2 challenges (187 total), prioritizing adding missing `Foundations` (`Easy`) and core interview patterns rather than deleting working V1 labs.
- **`DrillSchema`** *(Clean Q&A upgrade + graceful rubric compatibility — `(Our call)`)*:
  - Replace `'Senior' | 'Staff'` string difficulties with `difficulty: z.enum(['Foundations', 'Intermediate', 'Deep Dive'])` (remapping existing V1 `'Senior'` → `'Intermediate'` and `'Staff'` → `'Deep Dive'`).
  - Add optional `interviewerLooksFor: z.string().min(5).optional()` and `modelAnswer: z.string().min(10).optional()` alongside existing `rubric: z.array(z.string().min(5)).min(1)`.
  - `DrillsTab.tsx` displays `interviewerLooksFor` callout when present and renders `modelAnswer` via `<MarkdownRenderer>` (supporting prose, comparison tables, and snippets) alongside/falling back to `rubric` bullets. All ~74 newly authored V2 Q&As include both `interviewerLooksFor` and structured Markdown `modelAnswer`; existing V1 drills are remapped cleanly and enriched with `modelAnswer` where helpful.
- **`SearchEntrySchema`**:
  - Update `tab` from `z.enum(['brushup', 'concepts', 'lab', 'drills'])` to `z.enum(['learn', 'lab', 'drills'])`.

### 7.2 `src/content/markdown.ts` & `<DiagramBlock>`
- Extend `ParsedCodeBlock` mode from `'runnable' | 'reference' | 'plain'` to `'runnable' | 'reference' | 'diagram' | 'plain'`.
- Fence parsing rule:
  - If `lang === 'diagram'` (e.g., ```` ```diagram ```` or ```` ```diagram title="..." ````), set `mode = 'diagram'`, extract optional `title="..."` attribute if present, and do NOT emit `TEXT` badge or `Copy` button.
  - Update `MarkdownRenderer.tsx` to render `mode === 'diagram'` using a new `<DiagramBlock title={block.title} content={block.code} />` component.
  - `<DiagramBlock>` styling: wraps lines cleanly (`whitespace-pre-wrap break-words`), uses comfortable padding (`p-4`), rounded border, crisp dark/light surface contrast, and optional `Visual Flow` / `title` header — zero `TEXT` label, zero `Copy` button, zero horizontal scroll clipping.

### 7.3 `scripts/validate-content.ts` & `scripts/build-search-index.ts`
- `validate-content.ts`:
  - Assert every `course.json` has a unique positive integer `order` (`1..N` contiguous with zero gaps/duplicates).
  - Assert every lesson markdown file contains required structural headings (`## Worked Examples`, `## Common Mistakes (Wrong vs. Right)`, `## Key Takeaways`), 3+ concept-specific `## ` side headings before `## Worked Examples`, and zero forbidden generic headings (`## What It Is & Why It Matters`, `## How It Works`, `## Overview`, `## Introduction`) — catching thin or malformed lessons automatically in CI.
  - Assert zero banned internal runtime terms (`DuckDB-Wasm`, `Pyodide`, `pyspark_shim`, `Senior Prep`, `WASM Ready`, `5-Min Brush-Up`, `localStorage`) appear in `course.json` visible strings (`title`, `shortTitle`, `summary`, `engineLabel`).
  - If a lesson frontmatter specifies non-empty `linkedChallengeIds`, assert every referenced challenge ID exists in that course's `challenges/*.json`.
- `build-search-index.ts`:
  - Sort `course-manifest.json` strictly by `course.order` ascending (not filesystem directory name).
  - Stop generating `warmup-drills.json` (remove stale generation).
  - Exclude `'brushup'` entries from `search-index.json`.

### 7.4 `src/content/loader.ts` & Assets
- Register dynamic lazy chunk imports for all 15 course slugs (`sql`, `python`, `data-modeling`, `pyspark`, `kafka`, `delta-lake`, `apache-iceberg`, `snowflake`, `databricks`, `dbt`, `airflow`, `aws`, `terraform`, `docker-cicd`, `system-design`), removing old `lakehouse` slug cleanly (replaced by `delta-lake` and `apache-iceberg`).
- Add clean SVG icons in `CourseIcon.tsx` / `courseIcons.ts` for new slugs (`databricks`, `apache-iceberg`, `delta-lake`, `aws`, `terraform`, `docker-cicd`).
- Update `content/datasets/datasets.json` or per-course `datasets.json` with datasets for Databricks, Apache Iceberg (`iceberg_*` manifests/snapshots/files tables), Delta Lake (`delta_log_actions`, `delta_cdf_events`, `parquet_row_groups`), AWS (`iam_policies`, `s3_objects`, `athena_queries`), Terraform, and Docker/CI-CD simulations.

### 7.5 UI & Storage Migration Notes
- **Remove files:** `src/components/workspace/BrushUpTab.tsx` (and any `WarmupDrillCard` helper in `HomeHubPage.tsx`).
- **Update `HomeHubPage.tsx`:**
  - Remove top 3-card Bento section completely.
  - Render 6 ordered category sections (`Foundations` .. `Architecture & System Design`) or flat filtered grid sorted by `order`.
  - Ensure all course card titles, category labels, and topic chips wrap cleanly with zero mid-word ellipsis truncation.
  - Render `course.engineLabel` + `<lessonCount> Lessons · <labCount> Labs →` in card footers.
- **Update `CourseWorkspacePage.tsx` & `LearnTab.tsx`:**
  - Default active tab = `'learn'`; expose only 3 tabs (`1. Learn (A–Z Guide)`, `2. Practice Lab`, `3. Interview Q&A`).
  - Wrap module headings and lesson list buttons cleanly in the sidebar (`whitespace-normal text-left`, removing `truncate`).
- **Progress Compatibility (`ProgressStore` / `localStorageStore.ts`):**
  - Keep existing storage schema compatible (unknown/old `lakehouse` progress keys are harmlessly ignored or migrated cleanly without crashing `Export/Import`).
- **Update `tests/unit/` and `tests/e2e/cookbook.spec.ts`:**
  - Update unit/e2e assertions for 15 ordered courses, absence of `5-Min Brush-Up` / Bento runtime card / internal tech terms, `Learn` default tab, `<DiagramBlock>` rendering without `TEXT`/`Copy`, and interactive lab checks across SQL, Python, PySpark, Iceberg, Delta, Databricks, AWS, Terraform, Docker.

### 7.6 Phased V2 Execution Plan & Verification Gates

Because 15 courses with 314 rewritten A–Z lessons and 187 labs is large, build and verify in clean phases:

1. **Phase A — Schema, UI, Markdown Diagrams & Build Pipeline:** Update `schemas.ts`, `markdown.ts`, `<DiagramBlock>`, `HomeHubPage.tsx`, `CourseWorkspacePage.tsx`, `validate-content.ts`, `build-search-index.ts`, icons, and remove `BrushUpTab` / `lakehouse`. Verify `npm run lint && npm run typecheck && npm run build`.
2. **Phase B — Core Heavyweights (Tracks 01–04):** Author/rewrite **SQL** (32L / 40 labs / 15 Q&A), **Python** (32L / 40 labs / 15 Q&A), **Data Modeling** (20L / 12 labs / 12 Q&A), and **PySpark** (30L / 30 labs / 12 Q&A). Extend `src/engines/python/pyspark_shim.py` (remaining pure Python 3.9+ stdlib-only) with any additional `pyspark.sql.functions` needed by Module 3's runnable examples (`regexp_extract`, `initcap`, `lpad`, `rpad`, `date_trunc`, `add_months`, `explode_outer`, `posexplode`, `array_contains`, `size`, `from_json`, `to_json`, `get_json_object`, `sha2`, `monotonically_increasing_id`, `rollup`/`cube`, etc.) and unit-test via `npm run test:pyshim`. Verify `validate:content` + `test:solutions`.
3. **Phase C — Streaming & Lakehouse/Warehouse Tracks (Tracks 05–09):** Author/rewrite **Kafka** (18L / 5 labs / 10 Q&A), **Delta Lake & Parquet** (17L / 6 labs / 10 Q&A), **Apache Iceberg** (17L / 6 labs / 10 Q&A), **Snowflake** (25L / 10 labs / 12 Q&A), and **Databricks** (20L / 6 labs / 10 Q&A). Verify `validate:content` + `test:solutions`.
4. **Phase D — Orchestration, Cloud, IaC, DevOps & Architecture (Tracks 10–15):** Author/rewrite **dbt** (17L / 6 labs / 10 Q&A), **Airflow** (18L / 6 labs / 10 Q&A), **AWS** (20L / 6 labs / 10 Q&A), **Terraform** (17L / 5 labs / 10 Q&A), **Docker, Git & CI/CD** (14L / 4 labs / 8 Q&A), and **System Design** (17L / 5 labs / 10 Q&A). Verify `validate:content` + `test:solutions`.
5. **Phase E — Full Verification & Visual/E2E Sweep:** Run all required repo checks (`npm run lint`, `npm run typecheck`, `npm run validate:content`, `npm run test:unit`, `npm run test:pyshim`, `npm run test:solutions`, `npm run build`, `npm run test:e2e`), plus inspect rendered screenshots in headless browser at desktop and tablet viewports in both light and dark modes.

---

## 8. Decisions Left to the Builder

The implementation builder may choose directly without re-asking:
- Exact Tailwind spacing/palette shades for category headers, track badges, and `<DiagramBlock>` borders in light and dark mode.
- Exact collapsible-module state persistence strategy in `LearnTab.tsx` (e.g., auto-expanding the currently active module while remembering manual toggles within the session).
- Exact sample table names and dataset fixtures for the 6 new course slugs (`databricks`, `apache-iceberg`, `delta-lake`, `aws`, `terraform`, `docker-cicd`), provided every solution passes `npm run test:solutions` cleanly.
- Exact Playwright assertions and test fixtures used to verify the 15-course Home Hub and diagram rendering.
