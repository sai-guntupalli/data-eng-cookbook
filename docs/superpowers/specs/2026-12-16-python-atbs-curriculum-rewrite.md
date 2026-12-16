# Python Track Rewrite Spec — *Automate the Boring Stuff* (3rd Ed.) Atomic Curriculum

**Date:** 2026-12-16  
**Target Course:** `content/courses/python/`  
**Reference Pedagogy:** [*Automate the Boring Stuff with Python* (3rd Edition)](https://automatetheboringstuff.com/) by Al Sweigart  
**Status:** Proposed Spec (Pending User Approval)

---

## 1. Problem Diagnosis: Why the Current Python Track Is Unusable

Reviewing `content/courses/python/modules/1.1` through `1.3` and the live rendered page for `1.2 Conditionals, Truthiness & Comparisons (is vs ==)` exposes four structural defects that make the Python course hard to read and unusable for step-by-step learning:

1. **Multi-topic cramming in both lessons and `##` headings:**  
   Lesson `1.2` combines boolean values, comparison operators, logical operators, `if / elif / else` flow control, ternary expressions, truthiness rules, CPython `is` vs `==` small-integer interning (`200` vs `1001`), chained comparisons, and `bool` subclassing `int` onto one page. Its very first heading is `## Truthiness Pitfalls and Value Equality vs. Object Identity`, jumping straight into `$0.00` promotional-order bugs and object identity before the reader has even seen `True`, `False`, `==`, or an `if` statement.
2. **Prose-wall-first, code-last layout:**  
   Lessons `1.1`–`1.3` front-load 600–800 words of abstract explanation, dense 4-column reference tables, and heap diagrams before showing the first runnable Python snippet near the bottom under `## Worked Examples`. In contrast, *Automate the Boring Stuff* introduces each single idea in 2–4 plain sentences, runs tiny interactive examples immediately, and shows the exact output right underneath.
3. **Premature advanced jargon and forward references:**  
   Module 1 currently references `Decimal`, S3 Parquet partition paths, IEEE-754 mantissa drift, CPython `[-5, 256]` caching, `isinstance(True, int)`, and f-string formatting before fundamentals (variables, booleans, branches, loops, lists, functions) are built cleanly.
4. **Validator-driven padding (`scripts/validate-content.ts`):**  
   `checkLessonDepth()` currently enforces a uniform floor of `>= 1,100` total words and `>= 750` prose words across every course in the repository. To clear 1,100 words per page, Python fundamentals lessons packed 3–4 separate chapters into a single file and added verbose filler.

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- Make the Python track genuinely readable, scannable, and self-contained from Lesson `1.1` onward, modeled on the teaching cadence of *Automate the Boring Stuff with Python* (3rd Edition).
- Teach **one concept per lesson** and **one sub-concept per `##` heading**, ordered so nothing relies on syntax not yet introduced.
- Embed **small runnable Python examples directly inside every concept section** (not relegated to the bottom), followed by exact expected output and a brief trace.
- Preserve a clean progression from core Python basics (Part I) to files, strings, regex, and structured data (Part II), to production Data Engineering stdlib, OOP, generators, concurrency, testing, and coding interview algorithms (Part III).

### Non-Goals
- **Do NOT alter or break existing Practice Lab challenges or drills:** Keep all `70` verified coding challenges (`content/courses/python/challenges/*.json`) and `15` Interview Q&A drills (`drills.json`) intact; only update `linkedChallengeIds` in the rewritten lesson frontmatter so each lesson links cleanly to matching Easy/Medium/Hard problems.
- **Do NOT use interactive stdin (`input()`) inside `runnable="python"` code blocks:** The in-browser Python runner executes non-interactively without a terminal prompt. Explain what `input()` returns in plain prose + a non-runnable reference block where relevant, while using direct variable assignments in all `runnable="python"` snippets so every block runs cleanly in both the browser and CI (`npm run test:solutions`).
- **Do NOT copy copyrighted prose or exercises verbatim:** Follow the chapter sequence, granularity, and explanatory clarity of *Automate the Boring Stuff* (3rd Edition) with 100% original Data Engineering–aware prose and runnable examples. (GUI/desktop automation chapters like Excel/Google Sheets GUI, PDF/Word, mouse/keyboard control, and TTS/OCR are intentionally excluded in favor of Data Engineering tooling.)

### Anti-Goals
- No compound concept headings combining multiple unrelated topics (e.g., `## Truthiness Pitfalls and Value Equality vs. Object Identity`).
- No 300-word prose walls without a runnable Python snippet.
- No CPython heap/caching internals, `Decimal` precision traps, S3 partition examples, or Big-O notation in Part I beginner lessons.

---

## 3. Approaches Considered

| Approach | Description | Trade-offs | Decision |
|---|---|---|---|
| **A. In-place prose polish (keep 32 lessons)** | Rewrite headings and shorten paragraphs inside existing 32 files without changing module/lesson splits. | Existing files (`1.1`, `1.2`, `1.3`, `2.1`, `3.1`, `4.1`) inherently bundle 3–4 chapters together; keeping 32 files still leaves bloated multi-topic pages. | Rejected |
| **B. Pure ATBS beginner rewrite (drop DE/interview topics)** | Rewrite only Part I & II and remove generators, `collections`/`itertools`, concurrency, `pytest`, and DSA algorithms. | Breaks A–Z completeness, leaves Part III Practice Lab challenges unanchored, and weakens interview prep. | Rejected |
| **C. 3-Part Atomic Rewrite (14 Modules / 51 Lessons)** | Split bundled fundamentals into single-concept atomic lessons following ATBS 3rd Ed. Part I–II, then rewrite Part III (Stdlib, OOP, Generators, Concurrency/Testing, DSA) in the same atomic code-first style. | Increases Python lesson count from `32` to `51` and requires adjusting `validate-content.ts` depth thresholds so atomic lessons stay concise rather than padded. | **Recommended** |

---

## 4. Pedagogical Blueprint (Lesson Template & Authoring Rules)

### 4.1 The "Explain -> Run -> See Output -> Trace" Rhythm
Every `##` concept heading covers **exactly one idea** with a short, unmistakable title (e.g., `## Boolean Values`, `## Comparison Operators`, `## if Statements`, `## elif Statements`).

Inside each concept section:
1. **Plain explanation (2–4 sentences):** State what the construct does, why it exists, and show a 1-line mental model if helpful.
2. **Immediate runnable micro-example (2–10 lines):** A ` ```python runnable="python" ` block directly under the explanation (mirroring ATBS's interactive shell lines, using clear `print(...)` calls).
3. **Exact output + 2–3 bullet trace:** Show the exact printed lines and briefly explain each step in execution order.
4. **Optional visual aid:** Use a concise ` ```diagram ` flowchart (for `if/elif/else` and loop branching) or a small focused table (e.g., comparison operator table, truth table, slice index ruler).

### 4.2 Standard Lesson Structure
Every Python lesson follows this uniform layout:

1. **YAML Frontmatter:** `id`, `moduleId`, `order`, `title`, `estimatedMinutes` (`6–12` min per atomic lesson), `tags`, `linkedChallengeIds`.
2. **3–5 Atomic Concept `##` Headings:** Focused single-topic sections, each containing inline runnable micro-examples.
3. **`## Worked Examples`:** 1–2 short end-to-end mini-programs:
   - *Example 1 (Core Pattern):* A simple, everyday Python task using only concepts from `1.1..current`.
   - *Example 2 (Pipeline Application):* A clean, beginner-friendly Data Engineering task using only concepts taught so far.
4. **`## Common Mistakes (Wrong vs. Right)`:** 2–3 concrete bug patterns formatted with `❌ **Wrong:**` and `✅ **Right:**` pairs.
5. **`## Key Takeaways`:** 4–6 crisp bullets summarizing the lesson, followed by a `### Quick Self-Check` subsection with 3–4 short conceptual Q&A checks (matching ATBS's end-of-chapter Practice Questions, without needing an interactive widget).

### 4.3 Strict Zero-Forward-References Rule
Lesson `N` may **only** use syntax, built-ins, and data types introduced in lessons `1..N`:
- **Formatting in Part I & Modules 6–7 (`1.1`–`7.4`):** Use multi-argument `print("Total:", total)` (or simple `str(...)` + `+` concatenation once taught in `1.3`). Dedicated **f-strings** are taught cleanly in `8.3 String Formatting with F-Strings`, matching ATBS 3rd Ed. Chapter 8, so learners do not hit `{var:.2f}` formatting mini-language syntax in Lesson `1.1`.
- **Lists (`6.1`), Dicts (`7.1`), Functions (`4.1`), `try/except` (`5.1`):** Never used in Modules 1–3 before they are introduced.
- **Target Lesson Size:** `650–1,200` total words (`450–850` prose words) with **`>= 3` inline `runnable="python"` code blocks** per lesson. Every runnable snippet must execute deterministically and pass `npm run test:solutions`.

---

## 5. Complete 14-Module / 51-Lesson Curriculum Map

### Part I — Python Basics & Control Flow *(ATBS 3rd Ed. Chapters 1–5)*

| Module | New Lesson | Replaces Old Lesson(s) | ATBS 3e Source |
|---|---|---|---|
| **1. Python Basics** | `1.1` Expressions, Math Operators & Data Types (`int`, `float`, `str`) | Part of old `1.1` | Ch. 1 |
| **1. Python Basics** | `1.2` Variables, Assignment & Naming Rules | Part of old `1.1` | Ch. 1 |
| **1. Python Basics** | `1.3` Writing Your First Program: `print()`, Comments, `len()` & `str()`/`int()`/`float()` | Part of old `1.1` | Ch. 1 |
| **2. Booleans & Flow Control** | `2.1` Boolean Values & Comparison Operators (`==`, `!=`, `<`, `>`, `<=`, `>=`) | Part of old `1.2` | Ch. 2 |
| **2. Booleans & Flow Control** | `2.2` Boolean Operators (`and`, `or`, `not`) & Mixing Conditions | Part of old `1.2` | Ch. 2 |
| **2. Booleans & Flow Control** | `2.3` Flow Control: `if`, `else` & `elif` Statements | Part of old `1.2` | Ch. 2 |
| **2. Booleans & Flow Control** | `2.4` `None`, Truthy/Falsy Values & `is` vs. `==` | Part of old `1.2` | Ch. 2 + Ch. 4 |
| **3. Loops** | `3.1` `while` Loops, `break` & `continue` | Part of old `1.3` | Ch. 3 |
| **3. Loops** | `3.2` `for` Loops & the `range()` Function | Part of old `1.3` | Ch. 3 |
| **3. Loops** | `3.3` Looping Helpers: `enumerate()`, `zip()` & Nested Loops | Part of old `1.3` | Ch. 3 + Ch. 6 |
| **4. Functions & Scope** | `4.1` Defining Functions (`def`), Parameters & `return` Values | Part of old `3.1` | Ch. 4 |
| **4. Functions & Scope** | `4.2` Default Arguments, Keyword Arguments, `*args` & `**kwargs` | Part of old `3.1` | Ch. 4 |
| **4. Functions & Scope** | `4.3` Local vs. Global Scope (LEGB) & the Call Stack | Part of old `3.2` | Ch. 4 |
| **4. Functions & Scope** | `4.4` Lambdas, Closures & Decorators | Old `3.2` + `3.3` | Beyond Ch. 4 |
| **5. Debugging & Error Handling** | `5.1` Handling Errors with `try`, `except`, `else` & `finally` | Part of old `6.1` | Ch. 4–5 |
| **5. Debugging & Error Handling** | `5.2` Raising Exceptions, Assertions (`assert`) & Custom Error Classes | Part of old `6.1` | Ch. 5 |
| **5. Debugging & Error Handling** | `5.3` Reading Tracebacks & Logging (`logging` vs. `print`) | Old `6.2` | Ch. 5 |

### Part II — Data Structures, Strings, Regex & Files *(ATBS 3rd Ed. Chapters 6–11, 18)*

| Module | New Lesson | Replaces Old Lesson(s) | ATBS 3e Source |
|---|---|---|---|
| **6. Lists & Tuples** | `6.1` Lists: Indexing, Negative Indexes & Slicing | Part of old `2.1` | Ch. 6 |
| **6. Lists & Tuples** | `6.2` Modifying Lists & List Methods (`append`, `insert`, `remove`, `pop`, `sort`) | Part of old `2.1` | Ch. 6 |
| **6. Lists & Tuples** | `6.3` References, Mutability, `copy`/`deepcopy` & Tuples | Part of old `2.1` + `2.2` | Ch. 6 |
| **7. Dictionaries, Sets & Comprehensions** | `7.1` Dictionaries: Keys, Values, `.get()`, `.items()` & `.setdefault()` | Part of old `2.3` | Ch. 7 |
| **7. Dictionaries, Sets & Comprehensions** | `7.2` Nested Dictionaries, Counting & Grouping Data | Part of old `2.3` | Ch. 7 |
| **7. Dictionaries, Sets & Comprehensions** | `7.3` Sets: Uniqueness, Fast Membership & Set Math | Part of old `2.2` | Core Python |
| **7. Dictionaries, Sets & Comprehensions** | `7.4` List, Dictionary & Set Comprehensions | Old `2.4` | Core Python |
| **8. Strings, Formatting & Regex** | `8.1` Strings: Escape Characters, Raw Strings, Multiline Text & Slicing | Part of old `4.1` | Ch. 8 |
| **8. Strings, Formatting & Regex** | `8.2` Essential String Methods (`strip`, `split`, `join`, `replace`, `startswith`) | Part of old `4.1` | Ch. 8 |
| **8. Strings, Formatting & Regex** | `8.3` String Formatting with F-Strings | Part of old `1.1` | Ch. 8 |
| **8. Strings, Formatting & Regex** | `8.4` Regular Expressions Basics (`re.search`, `findall`, Groups & Quantifiers) | Part of old `4.1` | Ch. 9 |
| **8. Strings, Formatting & Regex** | `8.5` Regular Expressions in Practice (Character Classes, Flags & `re.sub`) | Part of old `4.1` | Ch. 9 |
| **9. Reading, Writing & Structuring Files** | `9.1` File Paths (`pathlib`) & Reading/Writing Text Files (`with open`) | Old `5.1` | Ch. 10–11 |
| **9. Reading, Writing & Structuring Files** | `9.2` Working with CSV & TSV Files (`csv.reader`, `DictReader`, `DictWriter`) | Part of old `5.2` | Ch. 18 |
| **9. Reading, Writing & Structuring Files** | `9.3` Working with JSON & JSONL Data | Part of old `5.2` | Ch. 18 |
| **9. Reading, Writing & Structuring Files** | `9.4` Flattening Nested API Payloads & Pagination Loops | Old `5.3` | Ch. 18 + DE |

### Part III — Standard Library, Production Python & Interview Algorithms *(DE Bridge)*

Rewritten in the exact same single-concept, inline-runnable, zero-prose-wall style:

| Module | New Lesson | Replaces Old Lesson(s) |
|---|---|---|
| **10. Essential Standard Library Reference** | `10.1` Core Built-in Functions (`map`, `filter`, `any`, `all`, `sorted`, `min`, `max`, `sum`) | Part of old `4.1` |
| **10. Essential Standard Library Reference** | `10.2` `collections` (`Counter`, `defaultdict`, `deque`, `namedtuple`) | Part of old `4.2` |
| **10. Essential Standard Library Reference** | `10.3` `itertools` & `functools` (`islice`, `chain`, `groupby`, `lru_cache`, `partial`) | Part of old `4.2` |
| **10. Essential Standard Library Reference** | `10.4` Dates, Times & Timezones (`datetime`, `timedelta`, `zoneinfo`) | Old `4.3` |
| **11. Object-Oriented Python & Data Models** | `11.1` Classes, `__init__`, Attributes & Methods | Part of old `7.1` |
| **11. Object-Oriented Python & Data Models** | `11.2` Special (Dunder) Methods & `@dataclass` | Old `7.1` + `7.2` |
| **11. Object-Oriented Python & Data Models** | `11.3` Inheritance, Composition, `Enum` & Type Hints | Old `7.2` + `7.3` |
| **12. Iterators, Generators & Memory-Safe Pipelines** | `12.1` Iterables vs. Iterators & the Iterator Protocol | Old `8.1` |
| **12. Iterators, Generators & Memory-Safe Pipelines** | `12.2` Generators (`yield`) & Generator Expressions | Old `8.2` |
| **12. Iterators, Generators & Memory-Safe Pipelines** | `12.3` Streaming & Chunking Large Datasets in Bounded Memory | Old `8.3` |
| **13. Concurrency, Testing & Modern Tooling** | `13.1` Threading vs. Multiprocessing & the GIL | Old `9.1` |
| **13. Concurrency, Testing & Modern Tooling** | `13.2` `asyncio` for Concurrent I/O & API Calls | Old `9.2` |
| **13. Concurrency, Testing & Modern Tooling** | `13.3` Unit Testing with `pytest` (Fixtures, Parametrize & Mocking) | Old `9.3` |
| **13. Concurrency, Testing & Modern Tooling** | `13.4` Virtual Environments, `pyproject.toml` & Code Quality (`ruff`, typing) | Old `9.4` |
| **14. Coding Interview Patterns & Algorithms** | `14.1` Big-O Complexity & Hash Map / Frequency Patterns | Old `10.1` |
| **14. Coding Interview Patterns & Algorithms** | `14.2` Two Pointers, Sliding Window & Prefix Sums | Old `10.2` |
| **14. Coding Interview Patterns & Algorithms** | `14.3` Merging Intervals, Heaps (`heapq`) & LRU Cache | Old `10.3` |
| **14. Coding Interview Patterns & Algorithms** | `14.4` Graphs, Cycle Detection & Topological Sort | Old `10.4` |

*(Total: **14 modules, 51 atomic lessons**, replacing the 10-module / 32-lesson Python track.)*

---

## 6. Concrete Before-vs.-After Sample (Fixing the Screenshot's Lesson)

### Before (`1.2-conditionals-truthiness-comparisons.md`)
- Title: `1.2 Conditionals, Truthiness & Comparisons (is vs ==)`
- Opening `##` heading: `## Truthiness Pitfalls and Value Equality vs. Object Identity`
- Jumps straight into `$0.00` ingestion boundaries, CPython `[-5, 256]` caching, `type(flag) is int`, and f-strings (`print(f"country={country}...")`) before teaching `True`/`False`, `==`, `and`/`or`/`not`, or `if / elif / else` syntax.

### After (Split Cleanly into `2.1`–`2.4`)
- **`2.1` Boolean Values & Comparison Operators**
- **`2.2` Boolean Operators (`and`, `or`, `not`) & Mixing Conditions**
- **`2.3` Flow Control: `if`, `else` & `elif` Statements**
- **`2.4` `None`, Truthy/Falsy Values & `is` vs. `==`**

Example excerpt from **Lesson `2.1 Boolean Values & Comparison Operators`** showing the target ATBS rhythm:

````markdown
## Boolean Values (`True` and `False`)

Every decision in a Python program starts with a **Boolean** value. Unlike integers or strings, which have endless possibilities, the `bool` data type has only two values: `True` and `False`. Note the capital `T` and `F`—writing `true` or `false` causes a `NameError` unless you defined variables with those names.

```python runnable="python"
is_active = True
has_errors = False
print("Active:", is_active)
print("Type:", type(is_active))
```

**Expected Output:**
`Active: True`  
`Type: <class 'bool'>`

## Comparison Operators (`==`, `!=`, `<`, `>`, `<=`, `>=`)

Comparison operators inspect two values and always evaluate to a Boolean (`True` or `False`). Use `==` (two equal signs) to ask *"are these two values equal?"*, while a single `=` stores a value in a variable.

```python runnable="python"
print("42 == 42:", 42 == 42)
print("42 != 99:", 42 != 99)
print("'hello' == 'Hello':", "hello" == "Hello")
print("42 == '42':", 42 == "42")
```

**Expected Output:**
`42 == 42: True`  
`42 != 99: True`  
`'hello' == 'Hello': False`  
`42 == '42': False`
````

And in **`2.3 Flow Control: if, else & elif Statements`**, the learner builds branching step by step (`if` alone → `if/else` → `if/elif/else` order + flowchart) with runnable code under each heading—and only in **`2.4`** (after mastering `if/elif/else`) do they learn `None`, falsy `0`/`""`, and why `is None` differs from `==`.

---

## 7. Technical & Validator Changes Required

### 7.1 `scripts/validate-content.ts` Updates
To prevent padding and enforce inline runnable code inside the rewritten Python track, update `checkLessonDepth()` in `scripts/validate-content.ts`:

- **Keep strict `1,100` total / `750` prose word floor for all other 14 courses** (unchanged).
- **Add an `"atomic"` depth profile for `python`** (applied when `slug === 'python'`):
  - `totalWords >= 650` and `proseWords >= 450` (allows crisp, focused single-concept pages without filler).
  - Require **`>= 3` `runnable` code fences** per Python lesson (verified via `runnableBlocks.length >= 3`), enforcing the inline Explain → Run rhythm.
  - Keep all existing structural invariants: starts with `## `, no forbidden generic headings (`## What It Is & Why It Matters`, `## Overview`, etc.), `>= 3` concept `##` headings before `## Worked Examples`, `>= 2` `❌ **Wrong:**` / `✅ **Right:**` pairs, `## Key Takeaways`, and no ` ```text ` fences.
  - Add a heading-bundling guard on `python` concept `##` headings rejecting over-stuffed titles that combine both `&`/`and` and `vs.` in the same `##` heading (preventing regressions back to headings like `Truthiness Pitfalls and Value Equality vs. Object Identity`).

### 7.2 File Migration & Metadata Sync
- Replace the 32 old markdown files in `content/courses/python/modules/` with the 51 new `.md` files (removing the superseded old files cleanly so no orphaned lessons remain).
- Update `content/courses/python/course.json` with the 14 modules (`mod-1`..`mod-14`) and 51 lessons, preserving `"slug": "python"`, `"order": 2`, and updating `summary`.
- Update `linkedChallengeIds` across the 51 lessons so every one of the 70 Python challenges in `content/courses/python/challenges/*.json` remains reachable and linked to relevant lessons.
- Update global curriculum counts in `docs/PROGRESS.md` and `README.md` (`314` → `333` total lessons across 15 tracks; `588` → updated runnable example count).
- Rebuild `src/generated/course-manifest.json`, `src/generated/search-index.json`, and `src/generated/challenge-index.json` via `npm run build`.

### 7.3 Required Verification Gates
Before declaring the rewrite complete:
1. `npm run lint`
2. `npm run typecheck`
3. `npm run validate:content`
4. `npm run test:unit`
5. `npm run test:pyshim`
6. `HOME=/tmp npm run test:solutions` *(executes every runnable snippet across all 51 Python lessons + all 70 Python challenges)*
7. `npm run build`
8. `npm run test:e2e`

---

## 8. Phased Implementation Plan (After Spec Approval)

1. **Phase 1 — Validator Update + Pilot (Modules 1–3, 10 lessons):**  
   Update `scripts/validate-content.ts` for the atomic Python profile, author Modules 1–3 (`1.1`–`3.3`) completely, and test them locally.
2. **Phase 2 — Core Language & File Automation (Modules 4–9, 23 lessons):**  
   Author Modules 4–9 (`4.1`–`9.4`: functions, errors/logging, lists/tuples, dicts/sets/comprehensions, strings/f-strings/regex, pathlib/CSV/JSON/APIs).
3. **Phase 3 — Data Engineering & Interview Bridge (Modules 10–14, 18 lessons):**  
   Rewrite Modules 10–14 (`10.1`–`14.4`: built-ins, `collections`/`itertools`/`datetime`, OOP/`@dataclass`, iterators/generators, concurrency/`pytest`/tooling, DSA patterns) in the same atomic code-first format.
4. **Phase 4 — Cutover, Verification & Deploy:**  
   Swap `content/courses/python/course.json`, delete superseded old lesson files, update `docs/PROGRESS.md` and `README.md`, run all 8 verification commands + Playwright E2E, and push to `main` for GitHub Pages deployment.
