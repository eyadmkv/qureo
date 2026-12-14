# Chapter solver

The solver works with the authenticated QUREO account. Run it without a course option to choose an available course interactively. It reads answers from \`answers/<course_id>.json\`.

## Basic usage

\`\`\`powershell
qureo solve
\`\`\`

The CLI lists supported courses and asks you to choose one. You can also select a course directly:

\`\`\`powershell
qureo solve --course javascript_ar
qureo python solve
qureo solve python
qureo python solve --dry-run
qureo solve --course python_short_ar
\`\`\`

A chapter number or range keeps its existing meaning after the course is selected:

\`\`\`powershell
qureo solve 20
qureo solve 18-30 --course javascript_ar
qureo solve --course python_short_ar --single
qureo solve --course python_short_ar --max-chapters 5
qureo solve 18-30 --course javascript_ar --interactive
qureo solve --course javascript_ar --pause-between-chapters 5 --pause-between-questions 1
\`\`\`

The solver starts at the first unfinished chapter and refuses to jump over an earlier unfinished chapter.

## Options

- \`--course <id>\`: choose a course without showing the interactive menu.
- \`--single\`: process only the current unfinished chapter.
- \`--max-chapters <count>\`: limit the number of chapters selected for this run.
- \`--pause-between-chapters <seconds>\`: pause after a completed chapter.
- \`--pause-between-questions <seconds>\`: pause between submissions.
- \`--interactive\`: request confirmation before starting each selected chapter.
- \`--no-skip-completed\`: allow completed chapters inside an explicit range to be selected again. QUREO may reject repeated assessments.
- \`--no-resume\`: ignore the previous local checkpoint for the startup message. QUREO's server progress remains authoritative.
- `--retry-uncertain`: permit a new assessment attempt after an interrupted assessment operation. Run `qureo verify` first and use this only after reconciling the account state.
- \`--dry-run\`: inspect the selected work without submitting answers or completing lessons.

## Python course support

Python uses the same solver flow as JavaScript. Both QUREO question types currently used by the Python course, \`choice\` and \`description\`, are supported. The description type submits the saved Python code through QUREO's answer endpoint.

The committed \`answers/python_short_ar.json\` contains the original course-specific Python answers. The community archive is also used as a fallback by exact QUREO question ID. The first Python solve automatically downloads that archive into the ignored local \`data/\` directory when it is missing. You can also download it explicitly with \`qureo answers sync-community\`. Your course-specific answers always take priority. Community choice answers are accepted only when their choice ID exists in the live question options; missing or mismatched answers stop the chapter before submission.

\`qureo python solve --auto-answers\` (or \`qureo solve python --auto-answers\`) loads the cached guide or downloads it when missing. For each selected chapter, it fetches the live QUREO assessment questions, matches guide review/test answers by level and question text, converts code answers, and resolves choice answers against the actual visible option IDs. When the assessment is locked, auto-answer mode completes that chapter's lessons to unlock the questions before matching. New mappings and their source metadata are saved into \`answers/python_short_ar.json\`, so completed mappings are reused on later runs.

The matcher uses review/test lesson order when the guide's review set has the same number of questions as the live assessment. Otherwise it uses question-text similarity and requires a suitable match. If it cannot map every question or find a valid visible choice ID, it stops before submitting any answers for that chapter. QUREO's response remains the final correctness check, and the solver stops if QUREO marks an answer incorrect.

Auto-answer mode changes lesson completion progress to unlock locked assessments. Do not use it with \`--dry-run\` when assessments are locked; dry-run never completes lessons or starts an assessment.

Some Python chapter assessments are unavailable through the API until the chapter lessons are completed. When QUREO returns this precondition response, the solver checks the local answer bank against the chapter's expected question count first. It completes the lessons and retries the assessment request only when the local bank has enough chapter-specific entries. If coverage is incomplete, the solver stops before completing lessons or changing assessment progress.

## Execution order and safeguards

1. Read QUREO progress and select the next eligible chapter.
2. Fetch the assessment questions when QUREO makes them available.
3. Verify that every question has a matching answer of the correct type and, for choices, a valid option ID.
4. Complete lessons sequentially.
5. Initialize the chapter assessment and submit answers from the selected course's local bank.
6. Mark the chapter complete only after QUREO confirms the result.

The solver stops when a required lesson, answer submission, or completion check fails. It does not skip forward after an error.

## Lesson initialization

Some QUREO lesson completion endpoints return HTTP 404 until the lesson page has initialized. In that case, the CLI requests the exact lesson URL through the saved authenticated QUREO session and retries the completion endpoint in the background. It does not open a browser tab. This request does not execute QUREO's frontend JavaScript, so the API may still reject initialization if the lesson requires client-side setup.

The hidden browser is started once per solve run and reused for later lessons. Its DevTools domains are enabled together, then the saved session cookies and browser identity are applied before navigation. After the lesson load event, the solver waits for tracked QUREO API requests to finish and for a short quiet window. The wait ends immediately once that condition is met; it does not impose an additional fixed startup delay. If lesson completion still returns HTTP 404, the solver retries after subsequent API activity settles.

## Recovery limitations

The local checkpoint records the last observed course, chapter, lesson, question and run state. If a request times out after QUREO may have accepted it, the checkpoint alone cannot prove the server-side result. Do not assume a timed-out submission failed or blindly retry it. Reconcile the account state before continuing.

## Community JavaScript prompt answers

The permissioned JavaScript chapter banks from Ahmed Ramey are indexed as a secondary fallback by exact normalized question prompt. Only non-empty `choice`, `code_replace`, and `code_fill` records are eligible. Duplicate prompts with conflicting answers are discarded. Choice answers must match exactly one live option's text and are submitted using that live option ID. Code answers are used only for a live code/description question with an exact prompt match. Source records in other modes remain available under `answers/community/` but are not auto-submitted. Course-specific question-ID answers and recovered QUREO answers take priority.

## Answer bank

The solver reads course-specific answer files from \`answers/<course_id>.json\`. Keep answer banks local and review them before use. A missing or incorrect answer can cause QUREO to reject a submission.

 
## Assessment bootstrap submissions

Temporary assessment answers used to retrieve QUREO's official model answers are disabled by default. When a Python question has no valid saved answer, the solver stops before starting the assessment and reports the missing question IDs.

Use `qureo python solve --bootstrap-answers` only when you intentionally accept that temporary answers will be submitted to your real QUREO account. A bootstrap submission can consume an attempt and may affect the assessment score. The solver then reads the official result and retries only when it has recovered new verified answers. This option is available only for the Python course.

## Network retries

QUREO and SPRIX retry transient failures on GET requests only. The clients honor the HTTP `Retry-After` header, otherwise use bounded exponential backoff. Assessment submissions, lesson completion, and other state-changing requests are never automatically retried because the server may have processed a request before the connection failed.

## Local database recovery

QStudy creates a SQLite backup after database initialization and schema setup. If the main database fails SQLite's integrity check on the next launch, the damaged file and its sidecars are preserved with a timestamp and the last valid backup is restored. If no valid backup exists, the damaged file is preserved and a fresh database is initialized. Run `qureo database --check` to inspect SQLite integrity and foreign-key violations.


### Python Run code exercises

Known run-only Python `try` exercises are handled through QUREO's own Run code control in a hidden Chrome or Edge browser. The solver opens the exact lesson and exercise, leaves its starter code unchanged, clicks Run code, and checks the resulting execution state before continuing. If the exercise is already recorded as executed, it skips the browser action. If Chrome or Edge is unavailable or QUREO does not confirm the action, the lesson stops at that exercise and leaves later exercises untouched.
