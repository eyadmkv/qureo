# Running the QUREO account smoke test

GitHub-hosted Windows runners are currently rejected by QUREO's CloudFront edge when the login endpoint is called. The hosted run returned HTTP 403 with the CloudFront error page. Run the authenticated smoke test from a trusted Windows machine on the same network where the QUREO CLI login works.

## Register a self-hosted runner

1. Open the repository's **Settings → Actions → Runners** page.
2. Select **New self-hosted runner**, then choose **Windows** and **x64**.
3. Follow GitHub's displayed download and configuration commands in PowerShell on the Windows machine.
4. Keep the runner online. The default labels should include `self-hosted`, `Windows`, and `X64`.

Do not paste the runner registration token into the repository, a workflow file, or a chat.

## Run the account check

1. Confirm the repository has the `USERID` and `PASSWORD` Actions secrets configured.
2. Set `USERID` to the numeric QUREO student ID only. Do not include terminal output or surrounding text.
3. In **Actions → QUREO account smoke test**, choose **Run workflow**.
4. The workflow authenticates, checks the learning API, then opens lesson 1-4 in read-only audit mode.

The audit blocks non-GET/HEAD requests. It does not click Run, submit answers, or change lesson progress. It prints status summaries only, never credentials or account response bodies.

The runner must have Chrome or Edge installed. The account test uses Node.js 24 and does not require `npm install`.
