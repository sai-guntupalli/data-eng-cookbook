# Data Engineering Cookbook — Design Specification

**Date:** 2026-12-15  
**Status:** Draft for Review  
**Target Hosting:** GitHub Pages (Static SPA in v1) · Cloud-Portable (CDN / Docker + Nginx / Optional API Adapters)

---

## 1. Overview, Intent & Audience

The **Data Engineering Cookbook** is a self-contained, zero-setup web application for learning Data Engineering technologies end-to-end and preparing efficiently for senior/staff Data Engineering interviews without browsing across scattered blogs or documentation.

### Target Audience & Calibration
- **Generic & Progressive:** Every course is structured like official documentation—ordered concept-by-concept from foundational mechanics to production internals—so any serious learner can study a technology systematically from top to bottom.
- **Senior/Staff Calibration:** Content is calibrated for an experienced engineer (**11+ years of experience**). Explanations skip beginner fluff and go straight to mental models, engine internals, copyable runnable examples, failure modes, cost/scale tradeoffs, and decision matrices.

---

## 2. Goals, Non-Goals, and Anti-Goals

### Goals
- **Standardized 4-Part Layout:** Every technology uses the exact same 4-tab workspace (`5-Min Brush-Up`, `Core Concepts`, `Practice Lab`, `Interview Drills`) so navigation and review feel uniform across all 10 courses.
- **Official-Docs Depth:** Each course follows an ordered module/lesson tree with canonical lesson structure, architecture diagrams, decision matrices, and copyable code examples.
- **In-Browser Executable Code:** SQL (including Snowflake dialect support), Python, and PySpark DataFrame code examples and challenges execute natively in the browser via WebAssembly Web Workers—zero backend, zero login, zero setup.
- **Auto-Graded Practice Labs:** Split-screen coding workspace with HTML sample input/expected tables, hints, reference solutions, and deterministic test-suite grading.
- **Universal Copyability:** Every code snippet (cheat sheets, concept examples, solutions, and editor) has a one-click Copy button with visual feedback.
- **Google Material 3 Light (Default) + Dark Mode:** Pure-white Material 3 Light UI (`#F8F9FA` canvas, `#FFFFFF` elevated cards, layered shadows) by default, with a persisted Light/Dark theme toggle in the header.
- **AI-Friendly Engineering & Progress Documentation:** Strict separation of content data and UI/execution code, Zod-validated content schemas, `AGENTS.md`, authoring guide, and a living `docs/PROGRESS.md` ledger so future human or AI contributors can extend courses safely.
- **Cloud Portability:** Zero GitHub-Pages-specific runtime lock-in; abstract execution and storage behind interfaces so future cloud deployment (Docker/Nginx, custom domain, remote cluster execution, or cloud user-progress sync) requires only swapping adapter implementations.

### Non-Goals (v1)
- User authentication, accounts, or server-side database persistence in v1.
- Running real JVM Spark clusters, Kafka brokers, Airflow schedulers, or Snowflake accounts inside the browser.
- Community comments, forums, or multi-language localization (i18n).
- Full mobile IDE code authoring (mobile viewports optimize for reading, brush-up, search, and drills; desktop/tablet optimize for split-screen coding labs).

### Anti-Goals (Failure Conditions)
- **Textbook bloat:** Long historical intros or superficial bullet lists without concrete code, numbers, or failure modes.
- **Heavy initial page load:** Eager-loading 15–25 MB WASM runtimes on homepage load instead of lazy-loading on first execution.
- **Fragile runtime network dependencies:** Fetching PyPI wheels via `micropip` at runtime during challenges, which breaks offline or behind corporate proxies.
- **Untested challenges:** Shipping coding problems whose reference solutions fail or lack automated CI verification.
- **Content coupled into React JSX:** Hardcoding lessons in components, making bulk content edits, search indexing, and AI maintenance error-prone.

---

## 3. Constraints

- **Static Deployment:** GitHub Pages serves static files over HTTPS, often under a repository subpath (e.g., `/data-eng-cookbook/`). All asset paths and routing must respect configurable `VITE_BASE_PATH` and work identically at `/` on a custom cloud domain or container.
- **Browser Memory & CPU Safety:**
  - Homepage & reading views stay lightweight (~1–2 MB static assets).
  - DuckDB-Wasm (~10–15 MB) and Pyodide (~15–25 MB) load lazily only when a user clicks **Run** or **Check Tests**, cached by the browser thereafter.
  - Runtimes execute inside dedicated singleton Web Workers with an **8-second execution timeout watchdog**; timed-out workers are terminated and cleanly respawned to protect the main UI thread from infinite loops.
  - Practice datasets remain interview-sized (5–100 rows) for sub-second test feedback.
- **No Unpinned Runtime PyPI Fetches:** Core challenges never rely on unpinned PyPI `micropip` fetches at runtime. DuckDB-Wasm static assets are bundled directly with the app (`VITE_BASE_PATH`-aware), and Pyodide loads from a configurable `VITE_PYODIDE_INDEX_URL` (defaulting to a pinned versioned CDN URL on GitHub Pages to keep artifacts slim, with an optional `scripts/vendor-pyodide.ts` step for fully air-gapped self-hosted cloud/Docker deployments). `(Our call)`

---

## 4. Approaches Considered & Selected

| Approach | Summary | Tradeoffs | Decision |
| :--- | :--- | :--- | :--- |
| **1. Vite 6 + React 19 + Strict TypeScript + Tailwind CSS v4 + Zod-Validated `/content`** | Static SPA with warm persistent WASM Web Workers, full control over Google Material 3 UI, and decoupled `ExecutionAdapter` / `ProgressStore` interfaces. | Requires building our own doc renderer & layout (designed per Section 6). Keeps WASM workers alive across routes; zero platform lock-in. | **Selected** |
| **2. Astro 5 + React Islands** | Multi-page static HTML with hydrated islands for labs and search. | Fastest raw HTML loads, but multi-page navigation destroys WASM Web Workers on page transitions, forcing costly re-initialization. | Not selected |
| **3. Next.js Static Export** | App Router with `output: 'export'`. | Extra framework/routing complexity for GitHub Pages subpaths and server/client boundary friction with no benefit for a client-executed app. | Not selected |

---

## 5. Curriculum & Standardized 4-Part Module Structure

### 5.1 Core v1 Catalog (10 Courses) & Priority Tiering

Target granularity across all 10 courses: **6–8 ordered modules and 12–16 focused, senior-calibrated lessons per course** (~130–150 lessons total), each matching Snowflake's module-by-module official-docs depth. `(Our call)`

- **Tier 1 Flagship Pillars (`sql`, `python`, `pyspark`, `data-modeling`, plus `snowflake`):** Deepest conceptual coverage, full end-to-end modeling case studies (E-Commerce Orders/Returns, Ride-Sharing Trips, SaaS Subscription Billing/MRR, Event/Engagement Streams), and the largest Practice Lab banks (**103 of 125 challenges**).
- **Tier 2 Core Platform & Architecture Pillars (`dbt`, `airflow`, `kafka`, `lakehouse`, `system-design`):** Full senior/staff official-docs depth without fluff, focused on internals, failure modes, decision matrices, and practical Python/SQL labs.

Grouped into 4 categories:

1. **Core Languages**
   - `sql` — **SQL (Analytics & Optimization)** `[Tier 1 · Live · DuckDB-Wasm · 30 Labs]`
     Logical execution order, JOIN semantics & grain traps, CTEs vs subqueries, Window functions (`ROW_NUMBER`, `RANK`, `DENSE_RANK`, `LAG`/`LEAD`, `ROWS` vs `RANGE`), `QUALIFY`, Gaps & Islands, cohort retention, pivoting, recursive CTEs, query execution plans & optimization.
   - `python` — **Python for Data Engineering** `[Tier 1 · Live · Pyodide CPython · 30 Labs]`
     Generators & streaming I/O, memory-safe JSON/CSV parsing, `collections` (`defaultdict`, `Counter`, `deque`), LeetCode-style algorithm & complexity patterns for DE screens (intervals, sliding windows, hash maps, heaps/top-K, graphs/topological sort, LRU/dedup), `pandas` vectorization vs anti-patterns, schema validation & idempotent ETL helpers.
2. **Distributed Processing**
   - `pyspark` — **PySpark & Spark Internals** `[Tier 1 · Live · Pyodide + Bundled PySpark Runtime · 25 Labs]`
     Spark architecture (Driver/Executors, Catalyst, Tungsten), Narrow vs Wide transformations, DAGs/Stages/Tasks, DataFrame API (`select`, `filter`, `withColumn`, `groupBy`/`agg`, `join`, `Window`, `explode`, `posexplode`, `unionByName`, `pivot`, `when`/`otherwise`), Broadcast joins vs SortMergeJoin, Data Skew & Salting, Adaptive Query Execution (AQE), `repartition` vs `coalesce`, memory tuning & OOM debugging, Structured Streaming & watermarks.
   - `kafka` — **Apache Kafka & Streaming** `[Hybrid · Live Python Stream-Sim Labs + Drills · 4 Labs]`
     Brokers/Topics/Partitions/Offsets, Producer internals (`acks`, batching, idempotent producer), Consumer groups & rebalancing, Replication & ISR, Delivery semantics (at-most-once, at-least-once, EOS), Event time vs Processing time, Tumbling/Sliding/Session windows, Watermarks & late-arriving events, Schema Registry & CDC (Debezium).
3. **Orchestration & Transform**
   - `dbt` — **dbt & Analytics Engineering** `[Hybrid · Live SQL Incremental Labs + Drills · 5 Labs]`
     Project layering (`staging` → `intermediate` → `marts`), `ref()`/`source()` & DAG lineage, Materializations (`view`, `table`, `incremental`, `ephemeral`), Incremental strategies (`append`, `merge`, `delete+insert`, `insert_overwrite`) & late-arriving lookback windows, Snapshots (SCD2), Generic & singular tests, Jinja macros, Slim CI & contracts.
   - `airflow` — **Apache Airflow** `[Hybrid · Live Python DAG/Backfill Labs + Drills · 5 Labs]`
     Architecture (Scheduler, Triggerer, Executor, Workers, Metadata DB), DAG parsing rules & pitfalls, `logical_date` / `data_interval_start`, Idempotency & safe backfilling, XCom limits & external storage pattern, Sensors (`poke` vs `reschedule` vs `deferrable=True`), Dynamic Task Mapping (`.expand`), Pools/SLAs/Retries.
4. **Architecture & Storage**
   - `snowflake` — **Snowflake** `[Tier 1 · Live SQL via DuckDB + Snowflake Dialect Normalizer · 8 Labs]`
     Ordered 8-module curriculum:
     1. *Architecture & Core Concepts:* 3-Layer Architecture (Storage, Compute, Cloud Services), Micro-Partitions & Pruning Metadata, Caching Hierarchy (Result Cache, Local SSD Cache, Metadata Cache).
     2. *Virtual Warehouses & Scaling:* Sizing (XS–6XL), Billing (60s min + per-second), Scale Up vs Scale Out (Multi-Cluster), Auto-Suspend/Resume & Cache-Warming tradeoffs, Resource Monitors.
     3. *Data Loading & Unloading:* Stages (User, Table, Named Internal/External), `COPY INTO` & File Formats, Snowpipe vs Snowpipe Streaming.
     4. *Semi-Structured Data:* `VARIANT`, `OBJECT`, `ARRAY`, `col:path::TYPE` casting, `LATERAL FLATTEN(OUTER => TRUE)`, Schema Evolution & Sub-Columnar extraction.
     5. *Data Protection & Dev Workflows:* Time Travel (`AT`/`BEFORE`), `UNDROP`, Fail-Safe & storage cost impact, Zero-Copy Cloning (metadata pointers & copy-on-write), Permanent vs Transient vs Temporary tables.
     6. *Performance Optimization:* Query Profile diagnostics (partition pruning, local/remote disk spill), Clustering Keys & Automatic Clustering costs, Search Optimization Service, **Materialized Views** (single-table constraint, serverless refresh, query rewrite).
     7. *Continuous Pipelines & CDC:* Streams (Standard, Append-Only, Insert-Only) & offset mechanics, Tasks & Task DAGs (`SYSTEM$STREAM_HAS_DATA`, Serverless vs Warehouse), **Dynamic Tables** (`TARGET_LAG`, `DOWNSTREAM`, `REFRESH_MODE = INCREMENTAL` vs `FULL`), **Decision Matrix: Standard/Secure View vs Materialized View vs Dynamic Table vs Streams+Tasks**.
     8. *Governance, Sharing & Modern Formats:* RBAC hierarchy, Dynamic Data Masking & Row Access Policies, Zero-Copy Data Sharing, Iceberg Tables & Hybrid Tables (Unistore), Cost Auditing via `ACCOUNT_USAGE`.
   - `data-modeling` — **Data Modeling** `[Tier 1 · Hybrid · Live SQL Schema Labs + Drills · 10 Labs]`
     4-Step Kimball design, Defining Grain, Fact table types (Transaction, Periodic Snapshot, Accumulating Snapshot, Factless), Dimension patterns (Conformed, Degenerate, Junk, Role-Playing, Bridge/Many-to-Many), SCD Types 1, 2, 3, 4, 6 & `MERGE` implementation, One Big Table (OBT) vs Star Schema vs Data Vault, plus end-to-end senior modeling case studies (E-Commerce Orders/Returns, Ride-Sharing Trips, SaaS Billing/MRR, Event Streams).
   - `lakehouse` — **Lakehouse & Table Formats** `[Hybrid · Live SQL/Pruning Labs + Drills · 4 Labs]`
     Row vs Columnar storage, Parquet file layout (Row Groups, Column Chunks, Pages, Min/Max/Dictionary/Bloom filters), Small-files problem, Apache Iceberg (Catalog, Metadata JSON, Manifest Lists, Manifest Files, Snapshot Isolation), Delta Lake (Transaction Log `_delta_log`, Checkpoints), Compaction, Z-Ordering / Liquid Clustering, `VACUUM` & Time Travel.
   - `system-design` — **DE System Design** `[Hybrid · Interactive Python Sizing Labs + Blueprints · 4 Labs]`
     45-minute structured interview framework, Back-of-the-envelope storage/throughput/cost math, Batch vs Streaming vs Lambda/Kappa, Medallion architecture, Schema evolution & Data Contracts, Data Quality gates (Write-Audit-Publish), Observability/SLAs/Backfill strategy, End-to-End Blueprints (Clickstream Analytics, Real-Time Fraud Scoring, Ad Attribution, Multi-Tenant SaaS CDC).

### 5.2 Standardized 4-Part Course Workspace

Every course renders the exact same 4 tabs:
1. **Tab 1 — `5-Min Brush-Up`:**
   - High-density mental model overview.
   - Tailored inline SVG execution/architecture diagram.
   - "If You Only Remember 5 Things" numbered summary.
   - Copyable Interview Pattern Cheat Sheet.
2. **Tab 2 — `Core Concepts` (Ordered Official-Docs Curriculum):**
   - Left sticky module/lesson outline with review progress (`X / Y reviewed`).
   - Canonical lesson structure:
     1. *Core Concept* (what it is and why it exists)
     2. *Mechanics / Internals* (how it works under the hood, with ASCII/SVG diagrams where helpful)
     3. *Syntax & Copyable Example* — explicitly badged **`Runnable`** (interactive `▶ Run` button executes in browser and displays HTML output table) or **`Reference Syntax`** (copyable production DDL/config clearly labeled so nothing misleads the learner). `Runnable` Markdown code blocks declare `runnable="sql|snowflake|python|pyspark"` and optional `dataset="<dataset-id>"` pointing to `content/courses/<slug>/datasets.json` (or self-contained inline setup) so the renderer passes the exact `setupSql`/`setupCode` to `ExecutionAdapter` `(Our call)`.
     4. *Decision Matrix / Tradeoffs* (when to use vs alternatives)
     5. *Common Interview Trap* (warning callout)
   - Per-lesson "Mark Reviewed" toggle.
3. **Tab 3 — `Practice Lab` (Split-Screen Coding Workspace & Filterable Challenge Browser):**
   - **Scalable Challenge Browser (Sidebar / Drawer):** Supports filtering by **Difficulty** (`Easy` / `Medium` / `Hard`), **Pattern** (`Window Functions`, `Gaps & Islands`, `Intervals`, `Skew`, `SCD2`, `Streaming`, etc.), **Style** (`LeetCode-Style` vs `DE Scenario`), and **Status** (`All` / `Unsolved` / `Solved`), plus text search, solved counter (`e.g. 12 / 30 solved`), and a `Next Unsolved →` button. Challenge metadata includes `pattern: string` and `style: 'leetcode' | 'scenario'`.
   - Left pane: Problem statement, styled HTML Sample Input table(s), styled HTML Expected Output table, `💡 Hint` toggle, `✓ Load Solution`, `Reset`.
   - Right pane: CodeMirror 6 editor (language mode, line numbers, Copy button), `▶ Run` (runs user code against sample dataset), `✓ Check Tests` (runs full visible + hidden test suite, renders pass/fail test-case pills + runtime + HTML output table).
   - **v1 Challenge Bank (125 Verified Runnable Labs, Heavily Weighted Toward Tier 1):**
     - **SQL (30 labs):** Top-N with ties, Nth highest salary, Gaps & Islands / consecutive streaks, overlapping date interval merges, 7-day rolling windows, YoY/MoM growth, median without built-in, cohort retention, anti-joins & fan-out/chasm traps, funnel conversion, first/last-touch attribution, 30-min clickstream sessionization, CDC latest-state dedup, SCD2 validity reconstruction, peak concurrent sessions, recursive hierarchy, market basket co-occurrence, pivot/unpivot, churn/reactivation.
     - **Python for DE (30 labs):**
       - *15 LeetCode-Style DSA patterns tested in Meta/Amazon/Google DE screens:* Two Sum / pair matching, valid delimiters, merge overlapping intervals, top-K frequent elements, canonical grouping, longest unique sliding window, subarray sum equals K, meeting rooms II (peak concurrency), product except self, LRU/bounded dedup cache, k-way merge of sorted streams, nested JSON flatten/iterator, missing/duplicate detection, dependency topological sort, rate limiter.
       - *15 Practical DE Scripting & Streaming patterns:* chunked streaming aggregator (generators), paginated API collector with dedup/retry, log error-rate windowing, CSV schema validator/coercer, rolling moving average class, O(n) stream sessionizer, sort-merge join of sorted streams, CDC source-vs-target diff (`I`/`U`/`D`), rolling z-score anomaly detector, percentile bucketer, composite-key latest-record dedup, nested event normalizer, sparse metric sketch, idempotent partition planner, schema evolution validator.
     - **PySpark & Spark SQL (25 labs):** LeetCode-to-PySpark translations + MNC scenario-based DataFrame problems: top-N per group, running cumulative totals, 7-day rolling averages, consecutive streaks/gaps-and-islands, 30-min sessionization, YoY/MoM growth with `lag`, latest-record dedup with tie-breaker, SCD2 change detection, forward-fill last non-null (`ignorenulls`), `explode` & `explode_outer`, `unionByName` schema alignment, broadcast enrichment join, `left_anti` orphan detection, two-stage salted skew aggregation, pre-join dedup against fan-out, point-in-time as-of join, cohort retention, attribution, funnel drop-off, overlapping subscriptions, market basket pairs, tag splitting & pivot counts, null-handling anomalies, multi-key window ranking, incremental upsert simulation.
     - **Data Modeling (10 runnable SQL labs):** SCD Type 2 `MERGE`/upsert, point-in-time historical dimension join, fact grain & fan-out trap detector, accumulating snapshot milestone lag, periodic monthly snapshot rollup, bridge table weighted allocation, conformed dimension multi-fact drill-across, late-arriving dimension stub backfill, degenerate dimension order analysis, SCD2 interval gap/overlap integrity audit.
     - **Remaining 6 Courses (30 labs):** Snowflake (8), dbt (5), Airflow (5), Kafka (4), Lakehouse (4), System Design (4).
   - **GitHub Research & Originality Note:** Public GitHub DE interview repositories were surveyed to ensure real-world archetype coverage (`OBenner/data-engineering-interview-questions`, `kailasneupane/LeetCode-SQL-PySpark-Solutions`, `rganesh203/Spark-SQL-and-Py-Spark-Scenario-Based-Interview-Questions`, `datadriven-io/awesome-data-engineering-interviews`, `Noman654/dataengineer_prep`, `subhiksha31706/leetcode-sql-solutions`, `datadriven-io/data-engineering-interview-handbook`, `liquidslr/leetcode-company-wise-problems`). All problem prompts, sample datasets, hints, reference solutions, and test suites in this repository are **original, freshly authored content** (zero verbatim copying).
4. **Tab 4 — `Interview Drills`:**
   - 8–10 senior/staff scenario & debugging drills per course, with difficulty/topic pill, expandable structured bullet-point grading rubric, and "Mark Mastered" toggle + mastery bar.

---

## 6. UI & Visual Design System

Inspired by Google Workspace, Google Cloud Console, and Google Colab:

- **Default Theme — Material 3 Light:**
  - Page canvas: `#F8F9FA` · Elevated cards & app bar: `#FFFFFF` · Hairline borders: `#E8EAED` / `#DADCE0`
  - Primary text: `#202124` · Secondary text: `#5F6368`
  - Layered resting shadow (`0 1px 2px rgba(60,64,67,.10), 0 4px 12px rgba(60,64,67,.06)`) and hover-lift (`translateY(-3px)`).
  - Google 4-color tonal accents (`#1A73E8`/`#E8F0FE`, `#188038`/`#E6F4EA`, `#B06000`/`#FEF7E0`, `#D93025`/`#FCE8E6`) plus `#8430CE`/`#F3E8FD` and `#007B83`/`#E4F7FB`.
  - Code studio & tables in Light mode follow Google Colab / Dev Docs light styling (`#F8F9FA` editor surface, `#F1F3F4` gutter & table headers, `#FFFFFF` toolbar).
- **Dark Mode Support (`[data-theme="dark"]`):**
  - Header theme toggle (`Light` / `Dark`, persisted in `localStorage` under `de-cookbook:theme:v1`, defaulting to `light`).
  - Material 3 Dark palette: `#121316` canvas, `#1C1E22` elevated cards, `#2A2D33` borders, `#E8EAED` primary ink, `#9AA0A6` secondary ink, `#8AB4F8` primary accent, `#181A1E` code surface.
  - All colors driven by semantic CSS variables (`--bg-canvas`, `--bg-card`, `--bg-subtle`, `--border-subtle`, `--text-primary`, `--text-secondary`, `--accent-primary`, etc.) so CodeMirror 6 and UI chrome switch themes cleanly without reload.
- **Home Hub Layout:**
  - Sticky App Bar with 4-dot geometric emblem, theme toggle, JSON progress backup/restore button, WebAssembly runtime status pill, and overall Readiness pill.
  - Centered Hero + Floating Pill Omnibox Search (`⌘K` / `Ctrl+K`) with quick-jump suggestion chips.
  - 3-Card Bento Dashboard Strip:
    1. **Overall Readiness Card:** SVG circular gauge + mastered concepts / solved labs counts.
    2. **In-Browser Runtimes Card:** Lazy-load status pills for DuckDB-Wasm, Pyodide + PySpark, and Hybrid Labs.
    3. **Interactive 5-Min Warmup Drill Card `(Our call)`:** Draws questions from the 10 courses' `drills.json` files (prioritizing unmastered drills first, then cycling all drills), displays the prompt + course/topic tag, `Reveal Answer` toggle (structured bullet rubric), `Mark Mastered` (persisted via `ProgressStore`), and `Next →` button—no timer lock or inline code editor.
  - Category filter pills + 9/10-course responsive grid (`1/2/3` columns) with tinted SVG icon tiles, circular progress rings, and engine badges.

---

## 7. Technical Architecture & Cloud Portability

### 7.1 Tech Stack
- **Build & UI:** Vite 6, React 19, TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`), Tailwind CSS v4, React Router (`HashRouter` by default for universal static portability across GitHub Pages subpaths, S3, and buckets; `(Our call)`).
- **Content Code-Splitting `(Our call)`:** Course Markdown lessons, datasets, challenges, and drills are dynamically code-split per course (lazy Vite chunks loaded on route entry). Only a compact `course-manifest.json` and `search-index.json` (< 200 KB combined) load on the Home Hub, honoring the ~1–2 MB initial load budget.
- **Editor:** CodeMirror 6 (`@codemirror/view`, `@codemirror/state`, `@codemirror/lang-sql`, `@codemirror/lang-python`) for lightweight, accessible editing with line numbers and Light/Dark themes.
- **Validation & Testing:** Zod (content & config schemas), Vitest + React Testing Library (unit/component/shim tests), Node solution-runner harness (`test:solutions`), Playwright (end-to-end browser tests including real WASM execution).
- **Code Quality:** ESLint (flat config + strict TS rules) + Prettier.

### 7.2 Repository Structure (AI-Friendly Separation of Concerns)

```text
data-eng-cookbook/
├── AGENTS.md                        # Invariants, commands & extension guide for AI agents
├── Dockerfile                       # Multi-stage Node build -> Nginx static serve (cloud-ready)
├── nginx.conf                       # Clean static caching & SPA headers for cloud deployment
├── .github/workflows/
│   ├── ci.yml                       # Lint, typecheck, validate:content, unit, solutions, e2e
│   └── deploy-pages.yml             # Build with VITE_BASE_PATH & deploy to GitHub Pages
├── docs/
│   ├── PROGRESS.md                  # Living build log, course completion & test matrix
│   ├── CONTENT_AUTHORING_GUIDE.md   # Exact content schemas, tone & lesson standards
│   └── superpowers/specs/           # Design specs & implementation plans
├── content/
│   └── courses/
│       └── <course-slug>/           # e.g. sql, python, pyspark, snowflake, ...
│           ├── course.json          # Metadata, icon, category, brushUp, diagram spec
│           ├── datasets.json        # Reusable setup fixtures for runnable lesson examples
│           ├── modules/             # Ordered markdown lessons (01-architecture.md, ...)
│           ├── challenges/          # Modular challenge JSON files by pattern (e.g. 01-windows.json)
│           └── drills.json          # Senior/staff Interview Drills + rubrics
├── scripts/
│   ├── validate-content.ts          # Zod validation + duplicate ID / broken ref checks
│   ├── build-search-index.ts        # Generates static search-index.json at build time
│   ├── vendor-pyodide.ts            # Optional script to vendor Pyodide assets for air-gapped cloud
│   └── test-solutions.ts            # Runs every challenge & runnable lesson example against tests
└── src/
    ├── engines/
    │   ├── types.ts                 # ExecutionAdapter, ExecutionRequest, ExecutionResult
    │   ├── factory.ts               # Selects BrowserWorkerAdapter vs RemoteHttpAdapter
    │   ├── sql/
    │   │   ├── duckdb.worker.ts     # Persistent DuckDB-Wasm worker
    │   │   └── snowflakeDialect.ts  # Deterministic Snowflake -> DuckDB SQL normalizer
    │   ├── python/
    │   │   ├── pyodide.worker.ts    # Persistent Pyodide worker
    │   │   └── pyspark_shim.py      # Bundled PySpark DataFrame compatibility runtime
    │   └── grader.ts                # Table/scalar output normalization & assertion engine
    ├── storage/
    │   ├── types.ts                 # ProgressStore interface (cloud-swappable)
    │   └── localStorageStore.ts     # Versioned localStorage + JSON export/import
    ├── content/
    │   ├── schemas.ts               # Shared Zod schemas (single source of truth)
    │   └── loader.ts                # Typed build-time imports from /content/courses
    ├── components/                  # Reusable UI (CodeBlock, DataTable, ProgressRing, etc.)
    └── pages/                       # HomeHubPage, CourseWorkspacePage
```

### 7.3 Execution Engine Details & Dialect/Shim Boundaries

1. **`ExecutionAdapter` Interface:**
   - `runSQL({ dialect: 'duckdb' | 'snowflake', setupSql, userSql, timeoutMs }): Promise<ExecutionResult>`
   - `runPython({ runtime: 'python' | 'pyspark', setupCode, userCode, entryFn, testInputs, timeoutMs }): Promise<ExecutionResult>`
   - `dispose(): void`
   - Configured via `VITE_EXECUTION_MODE` (`browser` default; `remote` calls `VITE_EXECUTION_API_URL` in future cloud deployments without altering UI or content).

2. **DuckDB-Wasm + Snowflake Dialect Normalizer:**
   - Runs in `duckdb.worker.ts`, initialized lazily on first SQL/Snowflake/Modeling/dbt/Lakehouse run.
   - `snowflakeDialect.ts` handles deterministic syntax translation for runnable Snowflake lessons/labs:
     - Colon JSON path + type cast (`payload:customer::STRING` → `CAST(json_extract_string(payload, '$.customer') AS VARCHAR)`, `::INT` → `CAST(json_extract(...) AS BIGINT)`).
     - `LATERAL FLATTEN(INPUT => expr, OUTER => TRUE)` → `LEFT JOIN LATERAL UNNEST(...)` (or `CROSS JOIN LATERAL` when `OUTER => FALSE`).
     - Common aliases: `NVL` → `COALESCE`, `IFF` → `IF`, `LISTAGG` → `STRING_AGG`, `TO_DATE` / `DATEADD` / `DATEDIFF` compatibility.
   - **Honest Boundary:** Account/infrastructure DDL (`CREATE WAREHOUSE`, `CREATE DYNAMIC TABLE`, `CREATE STREAM`, `COPY INTO`) is marked `mode: "reference"` in lesson metadata so it renders with Copy button + clear "Snowflake Reference DDL" pill rather than misleadingly claiming execution.

3. **Pyodide + Pure-Python PySpark DataFrame Shim (`pyspark_shim.py`) `(Our call)`:**
   - Core Pyodide (~12 MB) loads lazily in `pyodide.worker.ts` from `VITE_PYODIDE_INDEX_URL` (pinned jsDelivr URL by default for slim GitHub Pages deploys, or `<base>/pyodide/` via `scripts/vendor-pyodide.ts` for offline/air-gapped cloud deployments). Python challenges explicitly tagged `packages: ["pandas"]` load Pyodide's pinned built-in `pandas` wheel on demand via `pyodide.loadPackage()`—never unpinned PyPI `micropip`.
   - `pyspark_shim.py` is bundled directly as a local static asset and implemented **purely in the Python standard library** (no `pandas`/`numpy` dependency), keeping PySpark execution fast (<5 ms on interview datasets), lightweight, and directly testable in standard local Python CI. It implements the core PySpark DataFrame interview surface:
     - `SparkSession.builder.getOrCreate()`, `createDataFrame(rows, schema)`
     - `DataFrame`: `.select()`, `.filter()` / `.where()`, `.withColumn()`, `.withColumnRenamed()`, `.drop()`, `.distinct()`, `.dropDuplicates()`, `.groupBy().agg()`, `.groupBy().pivot()`, `.join(..., on=..., how=...)` (`inner`, `left`, `right`, `full_outer`, `left_anti`, `left_semi`), `.orderBy()` / `.sort()`, `.limit()`, `.union()`, `.unionByName(allowMissingColumns=True)`, `.fillna()`, `.dropna()`, `.show()`, `.collect()`, `.toDictList()`, `.explain()` (simulated plan summary)
     - `pyspark.sql.functions as F`: `col`, `lit`, `when`/`otherwise`, `sum`, `count`, `countDistinct`, `approx_count_distinct`, `avg`, `min`, `max`, `row_number`, `rank`, `dense_rank`, `lag`, `lead`, `first(..., ignorenulls=True)`, `last(..., ignorenulls=True)`, `explode`, `explode_outer`, `posexplode`, `collect_list`, `collect_set`, `array_contains`, `size`, `split`, `coalesce`, `broadcast` (no-op annotation), `rand`, `abs`, `round`, `concat`, `upper`, `lower`, `to_date`, `datediff`
     - `Window.partitionBy().orderBy().rowsBetween()` / `.rangeBetween()`
   - **Unit-tested in Vitest + Python** so shim semantics match Apache Spark (e.g., `NULL` handling in `lag`/`lead`, `rank` vs `dense_rank`, `LEFT` vs `INNER` vs `left_anti` join behavior, `ignorenulls=True`, `unionByName`).

4. **Hybrid Labs Runtime Contract (32 Labs Across 6 Hybrid Courses) `(Our call)`:**
   - All 125 v1 labs execute on the two core runtimes (`DuckDB-Wasm` or `Pyodide`) with no extra broker/scheduler shims required:
     - `data-modeling` (10 labs): Plain DuckDB SQL (`MERGE`/SCD2, point-in-time joins, grain validation, fact/dim rollups).
     - `dbt` (5 labs): Plain DuckDB SQL simulating incremental `merge`/`delete+insert`, lookback windows, and snapshot SCD2 logic against pre-seeded `raw_*`/`target_*` tables; dbt Jinja (`{{ ref() }}`, `{% if is_incremental() %}`) is taught in `Core Concepts` as copyable `reference` blocks (no custom Jinja compiler in v1).
     - `lakehouse` (4 labs): Plain DuckDB SQL (partition/min-max pruning & compaction/dedup queries) or standalone Python stdlib `entryFn`.
     - `airflow` (5 labs): Standalone Python `entryFn` challenges (DAG topological sort & cycle detection, backfill interval generator, idempotent partition planner, retry/backoff logic) using plain dicts/lists/stdlib (no `airflow_shim.py`).
     - `kafka` (4 labs): Standalone Python `entryFn` challenges (partition hashing & hot-key skew detector, event-time windowing with watermarks & late-event handling, idempotent consumer offset dedup) using plain dicts/lists/stdlib (no `kafka_shim.py`).
     - `system-design` (4 labs): Standalone Python `entryFn` challenges (storage/throughput/partition sizing calculator, backfill parallelism & SLA estimator, warehouse/lakehouse cost modeler) using plain Python stdlib.

5. **Deterministic Grading Engine (`grader.ts`):**
   - Each challenge specifies `setup`, `tests[]` (`id`, `name`, `isHidden`, `inputOverride?`, `expected`), and `comparison`:
     - `orderMatters: boolean` (when `false`, sorts rows canonically before comparing)
     - `caseSensitiveColumns: boolean` (default `false` for SQL)
     - `floatTolerance: number` (default `1e-6`)
   - Normalizes `NULL`/`None`/`NaN` consistently and returns per-test pass/fail status, diff summary on mismatch, execution time (ms), and rendered output table.

### 7.4 Persistence (`ProgressStore`)
- `ProgressStore` interface supports `getProgress()`, `setLessonReviewed()`, `setChallengeSolved()`, `setDrillMastered()`, `exportJson()`, `importJson()`, and `reset()`.
- Default `LocalStorageProgressStore` persists under `de-cookbook:progress:v1` with schema version migration guard.
- Header/Settings modal exposes **Export Progress (.json)** and **Import Progress (.json)** so users never lose study history across browsers or when migrating to cloud sync later.

### 7.5 Search
- `scripts/build-search-index.ts` emits a compact `search-index.json` during build containing course metadata, module/lesson titles, tags, key terms, challenge titles, and drill questions.
- Client-side fuzzy/token search ranks exact title/tag matches first and links directly to the target course, tab, and lesson/challenge anchor.

### 7.6 Deployment & Cloud Portability
- **GitHub Pages:** `.github/workflows/deploy-pages.yml` builds with `VITE_BASE_PATH=/<repo-name>/` and publishes `dist/` via `actions/deploy-pages`.
- **Self-Hosted Cloud:** Multi-stage `Dockerfile` builds static assets with `VITE_BASE_PATH=/` and serves via `nginx:alpine` with gzip/brotli, immutable hashed-asset caching, and `/healthz` endpoint—ready for Cloud Run, ECS, Kubernetes, Cloudflare, or any VPS.

---

## 8. AI-Friendly Standards & Living Documentation

- **`AGENTS.md`:** Concise repository map, architectural boundaries (never import UI into `/content`, never bypass `ExecutionAdapter` or `ProgressStore`), exact commands to validate before committing, and step-by-step recipe to add an 11th technology course.
- **`docs/CONTENT_AUTHORING_GUIDE.md`:** Exact Markdown frontmatter + JSON schemas, senior/staff tone checklist, rules for `runnable` vs `reference` code blocks, and SVG diagram rules.
- **`docs/PROGRESS.md`:** Updated at every milestone with course-by-course lesson counts, lab counts, CI verification status, and Architectural Decision Records (ADRs).

---

## 9. Verification Strategy

Every change and milestone is verified by automated checks—no "it looks right" claims without command evidence:

1. **`npm run lint` & `npm run typecheck`:** Zero ESLint warnings/errors; strict `tsc --noEmit` passes.
2. **`npm run validate:content`:** Zod validates every `course.json`, `datasets.json`, Markdown frontmatter, `challenges/*.json`, and `drills.json`; verifies unique IDs, contiguous module ordering, and valid cross-references.
3. **`npm run test:unit`:** Vitest covers `snowflakeDialect.ts`, `pyspark_shim.py` edge cases, `grader.ts`, `localStorageStore.ts`, and core React components.
4. **`npm run test:solutions`:** Automated harness executes **both** all **125 Practice Lab reference solutions** against their own challenge test suites **and** every `runnable` lesson example across all 10 courses (via DuckDB Node/WASM and Pyodide/Python) to guarantee 100% pass cleanly `(Our call)`.
5. **`npm run test:e2e`:** Playwright tests against built `dist/`: Home Hub search (`⌘K`), category filtering, Light/Dark theme toggle & reload persistence, opening Snowflake/SQL/PySpark/Airflow courses, running code, clicking `Check Tests` (both fail on starter and pass on solution), and JSON progress export/import.
6. **`npm run build`:** Clean Vite production build + `search-index.json` generation.

---

## 10. Decisions Left to the Builder

- Exact Vite manual-chunk splitting configuration for CodeMirror 6 and WASM worker assets.
- Exact `HashRouter` route structure (`#/`, `#/course/:slug/:tab/:itemId?`) vs optional `BrowserRouter` flag for Nginx/cloud deployments (`(Our call)`: default to `HashRouter` for zero-404 portability on GitHub Pages and static buckets).
- Exact inline SVG artwork for course icons and brush-up execution diagrams (following the Google Material 3 Light & Dark design system in Section 6).
- Specific Playwright DOM selectors (`data-testid` attributes) and Vitest fixture organization.
