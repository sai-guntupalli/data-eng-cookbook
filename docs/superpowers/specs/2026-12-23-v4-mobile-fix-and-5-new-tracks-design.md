# V4 Design: iOS Mobile Fix & 5 New Core Tracks (Linux, Git, ML/MLOps, GenAI/RAG, AI Agents)

**Date:** 2026-12-23  
**Status:** Approved

## Goals
1. **Fix iOS Mobile Cropping & Navigation Bugs (Wave 0):**
   - Eliminate the iOS WebKit sticky-header + `overflow-x: clip` cropping defect where the top header overlaps the PySpark course sub-header/switcher even when pulling down.
   - Reset `window.scrollY` to `0` on route transitions so entering any track from mid-scroll starts cleanly at the top.
   - Keep all 3 mobile lesson action buttons (`Curriculum`, `Mark reviewed`, Bookmark icon) on one single row down to `350px` viewport width.
2. **Wave 1 — Developer Systems & DevOps (15 → 17 Tracks):**
   - Add **Track 12: Linux & Shell Scripting** (`content/courses/linux/`, 8 modules / 16 lessons, 8 Python labs, 10 Q&As).
   - Add **Track 13: Git & Version Control** (`content/courses/git/`, 7 modules / 14 lessons, 6 Python labs, 10 Q&As).
   - Refocus **Track 14: Docker, Containers & CI/CD** (`content/courses/docker-cicd/`, removing duplicate Git lessons & updating Git-linked drills).
   - Split `'Cloud, IaC & DevOps'` into `'Developer Systems & DevOps'` (Stage 5: Linux, Git, Docker & CI/CD) and `'Cloud & Infrastructure'` (Stage 6: AWS, Terraform).
3. **Wave 2 — ML, AI & Agentic Systems (17 → 20 Tracks):**
   - Add Stage 7 `'ML, AI & Agentic Systems'` (3 balanced cards):
     - **Track 17: Machine Learning & MLOps** (`content/courses/machine-learning/`, 9 modules / 18 lessons, 10 Python labs, 12 Q&As).
     - **Track 18: Generative AI, LLMs & RAG** (`content/courses/genai-llm/`, 9 modules / 18 lessons, 10 Python labs, 12 Q&As).
     - **Track 19: AI Agents & Agentic Systems** (`content/courses/ai-agents/`, 8 modules / 16 lessons, 8 Python labs, 12 Q&As).
   - Move `system-design` to Stage 8 (`order: 20`).

## Non-Goals & Constraints
- Static-first browser architecture preserved: labs for Linux/Git/ML/GenAI/Agents use stdlib-only deterministic Python simulators/evaluators verified by `npm run test:solutions`, paired with copyable real-world CLI/SDK/YAML `reference` blocks.
- No new runtime dependencies or paid API keys required.
- Every lesson passes `npm run validate:content` strict depth (`>= 1,100` total words, `>= 750` prose words, `>= 3` concept `## ` headings before `## Worked Examples`, `>= 2` Wrong/Right pairs, `<= 75`-word plain prose paragraphs, zero ` ```text ` fences).
