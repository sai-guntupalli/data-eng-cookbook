# Content Authoring Guide

Every course in `content/courses/<slug>/` follows an official-documentation structure calibrated for **senior/staff Data Engineers (11+ years of experience)**: concise, technically deep, zero fluff, and immediately practical.

## Directory Layout per Course

```text
content/courses/<slug>/
├── course.json          # Course metadata, brushUp cheat sheet, ordered module/lesson index
├── datasets.json        # Reusable setup fixtures for runnable Markdown code blocks
├── modules/             # Ordered Markdown lessons (e.g., 01-architecture.md)
├── challenges/          # Modular Practice Lab JSON arrays (e.g., 01-windows.json)
└── drills.json          # Senior/staff interview scenario drills with rubrics
```

## Canonical Lesson Structure (Markdown)

Every lesson file starts with YAML frontmatter:

```yaml
---
id: unique-lesson-id
moduleId: mod-1
order: 1
title: Lesson Title
estimatedMinutes: 7
tags: [Tag1, Tag2]
---
```

Follow this section flow in every lesson:
1. `## Core Concept` — Crisp definition and mental model (no beginner filler).
2. `## Internals & Mechanics` — How the engine/system works under the hood (ASCII/table diagrams welcome).
3. `## Syntax & Example` — Copyable code block tagged either:
   - `runnable="sql|snowflake|python|pyspark"` (plus optional `dataset="<id>"` from `datasets.json`) — executed in-browser and verified in CI!
   - `reference="<Label>"` — production DDL/YAML/config that is copyable but does not pretend to execute in-browser (e.g., Snowflake `CREATE WAREHOUSE`).
4. `## Production Tradeoffs` — Scale, latency, cost, or decision matrix vs. alternatives.
5. `## Common Interview Trap` — Specific pitfall interviewers probe and how to avoid it.

## Practice Lab Challenge Rules (`challenges/*.json`)

- Include `pattern` (e.g., `"Window Functions"`, `"Intervals"`, `"Data Skew"`) and `style` (`"leetcode"` or `"scenario"`).
- Always provide at least **2 tests** (1 visible sample matching `sampleInput`/`expectedOutput`, plus 1+ hidden edge-case tests covering ties, empty/null inputs, or boundary conditions).
- For Python/PySpark challenges, define `entryFn` and pass `argsJson` in each test (use `{"dataframes": [{"columns": [...], "rows": [...]}], "args": [...]}` for PySpark DataFrame inputs, or a JSON array `[arg1, arg2]` for plain Python functions).
