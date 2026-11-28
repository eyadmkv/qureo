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

The browser view includes QUREO chapter progress, the saved SPRIX curriculum snapshot, session-file status, cached questions, saved answers, captured study data, the latest QUREO solver checkpoint, and recent QUREO CLI commands. It refreshes the local snapshot automatically every ten seconds.

The server binds to `127.0.0.1` and exposes read-only GET endpoints. It does not accept answer submissions, change account progress, or send your local database to a remote service. Session status means the encrypted session file exists; it does not guarantee that the remote service will still accept it.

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

## Package build

The package exposes `qstudy`, `qureo` and `sprix`. Inspect the npm package contents before publishing:

```powershell
npm pack --dry-run
```

The package allowlist includes application source and documentation. Local account sessions, databases, answer archives and exports are kept outside the package. Publishing to npm is a separate release step.

## Local data

On Windows, QStudy stores its runtime files under `%LOCALAPPDATA%\QStudy`. Existing source-checkout data under `data/`, local answer files under `answers/`, and the root `qureo.config.json` are copied to the new location when the application first starts.

Override the location with:

```powershell
$env:QSTUDY_DATA_DIR = "$HOME\QStudyData"
```
