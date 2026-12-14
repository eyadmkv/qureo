# Usage guide

This guide covers the commands most people use after installing the CLI. Run `qureo --help` for the complete command list.

## Authenticate

```powershell
qureo login
qureo me
qureo check
qureo logout
```

The password prompt is hidden. The CLI sends credentials to the QUREO login service, verifies the authenticated session and stores the returned cookies encrypted with Windows DPAPI. The password is not saved.


## Choose a course and solve chapters

Run \`qureo solve\` to choose a course from an interactive list. JavaScript Arabic and English are separate course IDs. You can bypass the menu with \`--course\`:

\`\`\`powershell
qureo solve
qureo solve --course python_short_ar --dry-run
qureo solve --course javascript_ar
qureo solve --course javascript_en --dry-run
qureo solve to 10 --course javascript_en
qureo solve till 10 --course javascript_ar
qureo solve 3-10 --course javascript_ar
qureo python solve to 10
\`\`\`

The solver reads the matching local file under \`answers/\`. The repository includes an empty \`answers/javascript_en.json\` template because no permissioned English QUREO answer bank is bundled. Populate it with verified English course question IDs and answers before solving; Arabic question IDs are not reused for English. Missing or ambiguous answers stop the run before assessment submission. Python choice and code-description questions are supported. See the [solver guide](solver.md) for Python assessment prerequisites and answer-bank coverage.

## Sync and inspect progress

```powershell
qureo sync
qureo courses
qureo progress
qureo progress --course javascript_ar
qureo dashboard
```

The dashboard and progress command read the local cache. Run `qureo sync` to refresh course and chapter metadata. If QUREO lists a course that its Learning API does not expose, the CLI reports the unavailable course and continues with accessible courses.

## Inspect chapters and fetch questions

```powershell
qureo chapter 90013
qureo lessons 90013
qureo questions 90013
qureo result 90013
```

Question retrieval caches question IDs, prompt text and visible choices returned by the API. The result command reads an existing attempt result when QUREO exposes it. It does not create an attempt or call an answer-reveal endpoint.

## Verify lesson and exercise progress

Run a read-only audit across every course QUREO makes available to the account:

```powershell
qureo verify --dry-run
```

The verifier reads chapter progress and assessment results, opens each lesson in a hidden Chrome or Edge session, and inspects the lesson page plus its readable API responses. It checks exercise completion fields, saved-answer fields, code-editor state, execution signals and any jewel counts or full-jewel flags exposed by QUREO. An inaccessible course is listed separately and excluded from chapter totals.

A chapter is marked **perfect** only when the assessment, all detected lessons and exercises, and full jewel status are confirmed. A chapter may be marked content-complete when the lesson and assessment data are confirmed but QUREO does not expose enough jewel information. Missing or ambiguous data stays **unverified**. A populated code editor is not considered executed unless QUREO exposes an execution signal.

The audit does not submit answers, run code, complete lessons or reset attempts. When a chapter assessment is confirmed incomplete and every lesson/exercise is verified, `qureo verify` can offer an explicit assessment retake after confirmation. Lesson-level code tasks and jewel-only gaps are reported, but are not sent to the chapter solver because it cannot safely replay those interactions.

## Export data

```powershell
qureo export
qureo export --course javascript_ar
qureo export --chapter 90017
```

Exports are written under `exports/`. They may contain course metadata, lesson identifiers and titles, assessment prompts and visible answer choices. Review the contents before sharing them. QUREO's lesson screens are client-rendered, so an API export may not contain every interactive step.

## Search and save answer notes

```powershell
qureo answers sync
qureo search "Math.floor"
qureo answer save --question-key "question-123" --question "Example prompt" --type code --answer 'console.log(1);'
qureo answers list
```

Public guide synchronization stores only material available without bypassing access controls. Personal answer notes are kept in the local database.

### Python public answer reference

Download the publicly available Python course answers:

```powershell
qureo answers sync-python
qureo answers search-python "print"
```

The importer follows the public index, level pages and lesson pages, then saves extracted question/answer pairs to `data/python_short_ar_answer_guide.json`. It also caches the lesson pages for local search. Use `qureo answers search-python "<question or answer>"` to display matching question/answer pairs without network access. The guide currently advertises 25 levels, 116 lessons and 448 answered questions. The downloaded reference is separate from `answers/python_short_ar.json`, which the solver uses by QUREO question ID. Review and map an answer to the exact QUREO question before adding it to that solver file.

To automatically match the downloaded guide to live assessment IDs and solve the remaining Python chapters, run:

```powershell
qureo solve --course python_short_ar --auto-answers
```

The guide is downloaded only when the local cache is missing. The solver saves each new question-ID mapping and source in \`answers/python_short_ar.json\`. If a chapter assessment is locked, this mode completes that chapter's lessons to unlock its question set. It stops before submitting if any question cannot be mapped or a choice answer does not match an actual option.

## Local files

- `data/qureo.db`: course metadata, cached questions and personal answer notes.
- `data/session.dpapi`: encrypted session cookies.
- `data/command-history.json`: command labels and timestamps.
- `%LOCALAPPDATA%\\QStudy\\solve-checkpoint.json`: last observed solver checkpoint.
- `%LOCALAPPDATA%\\QStudy\\exports/`: generated JSON exports.
- `%LOCALAPPDATA%\\QStudy\\answers/`: local answer-bank files used by the solver.
- `%LOCALAPPDATA%\\QStudy\\config.json`: local terminal preferences.

On Windows, these files live outside the source checkout under `%LOCALAPPDATA%\\QStudy`. Existing project-local data is copied there on first launch. Set `QSTUDY_DATA_DIR` to override the location.


## Study the SPRIX financial-literacy course

The SPRIX commands are a local companion for visible lesson material. In the signed-in browser, open a learning element, select and copy its visible text, then capture it:

```powershell
qureo sprix curriculum
qureo sprix capture --title "كيف نشأ المال" --unit "أساسيات المال والتمويل"
qureo sprix status
qureo sprix lessons
qureo sprix questions
```

You can import text from a file instead of the clipboard with `--file .\lesson.txt`. The capture parser extracts multiple-choice questions with four visible options while preserving the complete lesson text. It stores the capture under `data/sprix/`.

Inspect a question and save your own reference key with an explanation:

```powershell
qureo sprix question <question-id>
qureo sprix key <question-id> C --explanation "Why this option is correct"
qureo sprix practice
qureo sprix search "التضخم"
qureo sprix export
```

Practice mode compares your choices with keys that you saved locally. A saved key is your own study note, not a verified answer from SPRIX. The SPRIX commands do not submit answers or modify your platform progress. See the [SPRIX guide](sprix.md) for details.
