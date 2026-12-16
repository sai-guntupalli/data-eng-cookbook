# Data Engineering Cookbook

A self-contained, cloud-portable Data Engineering study handbook and interactive coding studio designed for structured A–Z learning, hands-on coding practice, and interview preparation—running **100% in the browser** on static hosting (GitHub Pages today, Docker/Nginx or remote execution backends anytime).

**Live Site:** https://sai-guntupalli.github.io/data-eng-cookbook/

## Curriculum & Practice Bank

- **15 Technology Tracks, 314 A–Z Lessons, 164 Interview Q&A Drills:** Ordered from Foundations (SQL, Python, Data Modeling) through Processing & Streaming (PySpark & Apache Spark, Apache Kafka), Warehouses & Lakehouse (Delta Lake & Parquet, Apache Iceberg, Snowflake, Databricks), Orchestration & Transform (dbt, Apache Airflow), Cloud/IaC/DevOps (AWS, Terraform, Docker/Git/CI/CD), and DE System Design.
- **282 Verified Coding Challenges & 588 Runnable Lesson Examples:** SQL (`70` challenges), Python (`70` challenges), and PySpark (`65` challenges) with `Easy → Medium → Hard` progressions, plus Snowflake, Data Modeling, dbt, Airflow, Kafka, Lakehouse, AWS, Terraform, Docker/CI/CD, and System Design labs—every challenge and runnable lesson snippet is executed and verified in CI (`npm run test:solutions`).
- **Standardized 3-Tab Course Workspace:** `1. Learn (A–Z Guide)` · `2. Practice Lab` · `3. Interview Q&A`, plus a global **Problem Bank** (`#/problems`), near-fullscreen track Problem Bank modal with sortable columns, pointer-resizable Coding Studio panes, Focus Mode, and interactive execution guardrails (timeouts, row/output caps, and Stop controls).
- **Material 3 Light (Default) & Dark Mode:** Persisted in `localStorage` with JSON progress export/import backup.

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

To point execution to a future remote API instead of browser Web Workers, build with `VITE_EXECUTION_MODE=remote` and `VITE_EXECUTION_API_URL=https://api.example.com`.
