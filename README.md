# Data Engineering Cookbook

A self-contained, cloud-portable Data Engineering study handbook and interactive coding studio designed for structured A–Z learning, hands-on coding practice, and interview preparation—running **100% in the browser** on static hosting (GitHub Pages today, Docker/Nginx or remote execution backends anytime).

**Live Site:** https://sai-guntupalli.github.io/data-eng-cookbook/

## Curriculum & Practice Bank

- **15 Technology Tracks, 335 A–Z Lessons, 164 Interview Q&A Drills:** Ordered from Foundations (SQL, Python, Data Modeling) through Processing & Streaming (PySpark & Apache Spark, Apache Kafka), Warehouses & Lakehouse (Delta Lake & Parquet, Apache Iceberg, Snowflake, Databricks), Orchestration & Transform (dbt, Apache Airflow), Cloud/IaC/DevOps (AWS, Terraform, Docker/Git/CI/CD), and DE System Design.
- **282 Verified Coding Challenges & 824 Runnable Lesson Examples:** SQL (`70`), Python (`70`), and PySpark (`65`) with `Easy → Medium → Hard` progressions, plus Snowflake, Data Modeling, dbt, Airflow, Kafka, Lakehouse, AWS, Terraform, Docker/CI/CD, and System Design labs—every challenge and runnable lesson snippet is verified in CI (`npm run test:solutions`).
- **Editorial V3 Reading & Practice Workspace:**
  - Google Editorial Workbench design system with OKLCH Light (default) and Dark modes, `Plus Jakarta Sans` and `JetBrains Mono` typography, and crisp hairline layout geometry.
  - Global **Command Palette** (`⌘K` / `Ctrl+K` / `/`) searching tracks, lessons, coding problems, and interview Q&As with keyboard navigation.
  - **3-Column Desktop Reader** (`Learn`) with instant lesson filter, collapsible curriculum rail (`[`), bookmarking, and sticky right scroll-spy table of contents.
  - **Saved View** (`#/saved`) and **Continue Learning** strip backed by v1-compatible progress export/import JSON.
  - Global **Problem Bank** (`#/problems`), fullscreen track Problem Bank modal with sortable columns, pointer-resizable **Practice Lab** panes, Focus Mode, execution guardrails, and Stop controls.
- **Readability Contract Across All 15 Tracks:** Every lesson keeps full technical depth while enforcing `<= 75` words per plain prose paragraph (`<= 55` target) via `npm run validate:content`.

## Future-Ready Extension Points

- **Execution (`src/engines/types.ts`):** Browser execution today (`BrowserExecutionAdapter`); set `VITE_EXECUTION_MODE=remote` and `VITE_EXECUTION_API_URL` for backend execution.
- **Authentication & Tiers (`src/platform/auth.ts`):** `AuthAdapter` interface defaulting to `LocalGuestAuthAdapter` (all tracks open on GitHub Pages); swap in `RemoteAuthAdapter` via `VITE_AUTH_MODE=remote`.
- **AI Tutoring (`src/platform/ai.ts`):** `AiTutorAdapter` interface defaulting to `NullAiAdapter`; connect via `VITE_AI_API_URL`.

## Local Development

```bash
npm install
npm run dev
```

## Verification Suite

```bash
npm run lint
npm run typecheck
npm run validate:content
npm run test:unit
npm run test:pyshim
npm run test:solutions
npm run build
npm run test:e2e
```

## Deployment

### GitHub Pages
`.github/workflows/deploy-pages.yml` builds with `VITE_BASE_PATH=/<repo-name>/` and publishes `dist/` via GitHub Pages Actions.

### Self-Hosted Cloud / Docker
```bash
docker build -t data-eng-cookbook .
docker run -p 8080:8080 data-eng-cookbook
```

For fully air-gapped cloud deployments without external Pyodide CDN fetches:
```bash
npm run vendor:pyodide
VITE_PYODIDE_INDEX_URL=./pyodide/ VITE_BASE_PATH=/ npm run build
```
