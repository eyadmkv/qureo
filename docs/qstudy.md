# QStudy command

QStudy is an additive entry point over the existing QUREO and SPRIX CLIs. The `qstudy`, `qureo` and `sprix` executables are installed together. Existing service commands and their argument syntax remain available unchanged.

## Unified account

```powershell
qstudy login
qstudy status
qstudy logout
```

`qstudy login` asks for the shared student ID/Login ID and password once. It sends independent login requests to QUREO and SPRIX, saves each successful session in its existing encrypted format, and reports partial success if one platform rejects the credentials or is unavailable. The password is not saved.

The service sessions remain separate because QUREO and SPRIX issue different cookies and authenticate against different hosts. `qstudy logout` clears both session files but keeps local course data and captured study material.

The original login commands remain available:

```powershell
qureo login
sprix login
```

## Dashboard and synchronization

```powershell
qstudy dashboard
qstudy sync
qstudy dashboard
qstudy status
```

The dashboard reads the local QUREO database and the most recently synced SPRIX curriculum snapshot. It does not make network requests. `qstudy dashboard --refresh` refreshes both sources first. `qstudy status` performs read-only authentication checks against both services.


## Local browser dashboard

Start the dashboard with:

```powershell
qstudy web
```

QStudy serves the page at `http://127.0.0.1:4173` and opens your default browser. Keep the terminal running while you use it. Press **Ctrl+C** in that terminal to stop the server.

The browser view includes QUREO chapter progress, the saved SPRIX curriculum snapshot, session-file status, cached questions, saved answers, captured study data, the latest QUREO solver checkpoint, recent QUREO CLI commands, a Tools section for inspection, search, export, database checks, and answer-bank workflows, plus a local QUREO answer editor. It also lets you capture SPRIX lessons from pasted text, add local reference keys, and practice captured questions offline. It refreshes the local snapshot automatically every ten seconds.

### Account controls

- Connect both services with one Student ID / Login ID and password, or connect to either service separately.
- Log out from QUREO, SPRIX, or both. Local course data and answer banks are kept.
- Validate saved sessions with read-only requests to each platform.
- Sync QUREO and SPRIX together or separately.

Passwords are sent directly to the selected platform login endpoint and are not written to disk or operation logs. Successful sessions use the same Windows DPAPI encryption as the CLI. The dashboard reports whether a session file exists; use **Validate sessions** to check whether the service still accepts it.

### Solver controls

Select JavaScript Arabic, JavaScript English, Python, and/or SPRIX. QUREO targets run sequentially, and SPRIX runs alongside them when selected. You can preview the selected work, solve through a chapter or chapter range, run the first unfinished chapter only, set a chapter limit, configure pauses, and enable Python guide matching. QUREO English uses its own `answers/javascript_en.json` bank. The repository includes an empty template; add verified English question-ID answers before attempting a real solve. The solver stops when required answers are missing.

A real solve requires a separate confirmation in the browser. The SPRIX course solver may submit tests for grading as part of its existing course-wide workflow, so inspect the dry-run output before starting a real run. The operation console shows worker output and task states. **Stop current run** terminates the selected worker process trees. An in-flight request may already have been accepted by the platform when the worker is stopped; sync and inspect progress before retrying.

The server binds to `127.0.0.1`. Mutating actions require a same-origin JSON request from the local dashboard, and the server does not expose the local database or sessions to a remote service. The page itself has no external assets or analytics.

Options:

```powershell
qstudy web --port 4180
qstudy web --no-open
qstudy web --port 0
```

Use `--port 0` to let Windows select an available local port. The selected URL is printed in the terminal. The dashboard reads cached data, so run `qstudy sync` in PowerShell when you need to refresh the source data from QUREO and SPRIX.

## Parallel solving

Run either command:

```powershell
qstudy
qstudy solve
```

The selector opens with **JavaScript** (QUREO) and **SPRIX** already selected. Press **Enter** to run both together. Use the arrow keys and **Space** to change the selection, including adding Python or running only one service. Press **Esc** or **q** to cancel.

QUREO and SPRIX run as separate workers at the same time. Each advances independently according to its platform's response speed. If both QUREO courses are selected, they run sequentially within the QUREO worker to avoid overlapping writes to the shared local QUREO state. SPRIX continues running while QUREO works or waits for its per-chapter confirmation.

A chapter target such as `qstudy solve to 10` or `qstudy solve till 10` applies to selected QUREO courses. `qstudy solve 3-10` selects an explicit chapter range. SPRIX retains its course-wide workflow.

Before a real combined run, QStudy asks once for confirmation. SPRIX uses that confirmation and does not prompt again. QUREO retains its existing confirmation before each chapter. A failure in either worker is reported after both workers have stopped.

Preview the same selected targets without submitting answers:

```powershell
qstudy --help
qstudy solve --dry-run
```

The QUREO targets need their local course answer banks and a valid QUREO session. SPRIX needs a valid SPRIX session and its local answer bank. The combined runner reuses both existing solvers and their answer matching, unlock checks, and progress logic.

## Run existing commands

All existing commands can be used through the unified executable:

```powershell
qstudy qureo solve --dry-run
qstudy qureo questions 511021
qstudy sprix curriculum
qstudy sprix solve --dry-run
```

The standalone commands remain supported:

```powershell
qureo solve --dry-run
sprix solve --dry-run
```


## Local data

On Windows, QStudy stores its runtime files under `%LOCALAPPDATA%\QStudy`. Existing source-checkout data under `data/`, local answer files under `answers/`, and the root `qureo.config.json` are copied to the new location when the application first starts.

Override the location with:

```powershell
$env:QSTUDY_DATA_DIR = "$HOME\QStudyData"
```
