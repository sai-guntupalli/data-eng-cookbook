# Data Engineering Cookbook V2 — Implementation Plan

> Spec: [`docs/superpowers/specs/2026-12-16-v2-complete-curriculum-and-ui-redesign.md`](../specs/2026-12-16-v2-complete-curriculum-and-ui-redesign.md)

## Milestones

- **Phase A (Architecture, UI & Build Pipeline):** V2 Zod schemas (`order`, 6 ordered categories, `linkedChallengeIds`, `hints[]`/`solutionExplanation`, `interviewerLooksFor`/`modelAnswer`), `<DiagramBlock>` (` ```diagram `), removal of `5-Min Brush-Up` & `IN-BROWSER RUNTIMES` Bento strip & internal runtime terms, 15 ordered track UI with zero title clipping, `--courses=` filter support in validator/test-runner, and `pyspark_shim.py` 40+ stdlib-only functions extension.
- **Phase B (Core Heavyweights — Tracks 01–04):** `sql` (10M/32L/40 labs/15 Q&A), `python` (10M/32L/40 labs/15 Q&A), `data-modeling` (8M/20L/12 labs/12 Q&A), `pyspark` (11M/30L/30 labs/12 Q&A).
- **Phase C (Streaming, Storage & Warehouses — Tracks 05–09):** Replace `lakehouse` with `delta-lake` (8M/17L/6 labs/10 Q&A) and `apache-iceberg` (8M/17L/6 labs/10 Q&A); update/add `kafka` (9M/18L/5 labs/10 Q&A), `snowflake` (10M/25L/10 labs/12 Q&A), `databricks` (9M/20L/6 labs/10 Q&A).
- **Phase D (Orchestration, Cloud, IaC, DevOps & Design — Tracks 10–15):** `dbt` (8M/17L/6 labs/10 Q&A), `airflow` (9M/18L/6 labs/10 Q&A), `aws` (9M/20L/6 labs/10 Q&A), `terraform` (8M/17L/5 labs/10 Q&A), `docker-cicd` (7M/14L/4 labs/8 Q&A), `system-design` (8M/17L/5 labs/10 Q&A).
- **Phase E (Verification & Documentation):** Updated unit & E2E tests, full `lint` + `typecheck` + `validate:content` + `test:unit` + `test:pyshim` + `test:solutions` + `build` + `test:e2e`, and `docs/PROGRESS.md` update.
