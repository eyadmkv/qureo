import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { startDashboardServer, summarizeSprixCurriculum, buildDashboardSnapshot } from '../src/dashboard-server.js';

test('dashboard SPRIX summary handles section and unit item layouts', () => {
  const summary = summarizeSprixCurriculum({
    format: 'sprix-curriculum-snapshot',
    subject_id: 7,
    synced_at: '2026-11-27T10:00:00.000Z',
    units: [
      {
        id: 1,
        title: 'Unit one',
        sections: [
          { items: [{ id: 1, is_completed: true }, { id: 2, is_completed: false }] },
          { items: [{ id: 3, is_completed: true }] }
        ]
      },
      {
        id: 2,
        name: 'Unit two',
        items: [{ id: 4, is_completed: false }]
      }
    ]
  });

  assert.equal(summary.completed, 2);
  assert.equal(summary.total, 4);
  assert.equal(summary.percent, 50);
  assert.equal(summary.subjectId, 7);
  assert.equal(summary.units[0].percent, 67);
  assert.equal(summary.units[1].title, 'Unit two');
});

test('dashboard summary rejects snapshots with an unsupported format', () => {
  assert.equal(summarizeSprixCurriculum(null), null);
  assert.equal(summarizeSprixCurriculum({ units: [] }), null);
});

test('overview exposes local summaries without session contents', () => {
  const overview = buildDashboardSnapshot();

  assert.equal(typeof overview.generatedAt, 'string');
  assert.equal(typeof overview.services.qureo.sessionStored, 'boolean');
  assert.equal(typeof overview.services.sprix.sessionStored, 'boolean');
  assert.equal(typeof overview.answerBanks.javascript_ar.installed, 'boolean');
  assert.equal(typeof overview.answerBanks.javascript_en.installed, 'boolean');
  assert.equal(typeof overview.answerBanks.javascript_en.answerCount, 'number');
  assert.ok(Array.isArray(overview.services.qureo.courses));
  assert.ok(Array.isArray(overview.recentActivity));
  assert.equal(typeof overview.localData.cachedQuestions, 'number');
  assert.ok(!JSON.stringify(overview).includes('session.dpapi'));
});

test('local dashboard serves its page and read-only overview endpoint', async t => {
  const server = await startDashboardServer({ port: 0, open: false });
  t.after(() => new Promise(resolve => server.close(resolve)));

  const address = server.address();
  const baseUrl = 'http://127.0.0.1:' + address.port;

  const page = await fetch(baseUrl + '/');
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Study overview/);

  const overview = await fetch(baseUrl + '/api/overview');
  assert.equal(overview.status, 200);
  const body = await overview.json();
  assert.equal(typeof body.services.qureo.sessionStored, 'boolean');

  const rejectedWrite = await fetch(baseUrl + '/api/overview', { method: 'POST' });
  assert.equal(rejectedWrite.status, 405);
});

test('dashboard exposes the current operation state', async t => {
  const server = await startDashboardServer({ port: 0, open: false });
  t.after(() => new Promise(resolve => server.close(resolve)));

  const address = server.address();
  const response = await fetch('http://127.0.0.1:' + address.port + '/api/job');
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.ok(Object.hasOwn(body, 'job'));
});

test('dashboard rejects login actions without a same-origin browser request', async t => {
  const server = await startDashboardServer({ port: 0, open: false });
  t.after(() => new Promise(resolve => server.close(resolve)));

  const baseUrl = 'http://127.0.0.1:' + server.address().port;
  const response = await fetch(baseUrl + '/api/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ studentId: '12345', password: 'secret', service: 'both' })
  });

  assert.equal(response.status, 403);
  assert.match((await response.json()).error, /local dashboard/);
});

test('dashboard refuses real solver runs without explicit confirmation', async t => {
  const server = await startDashboardServer({ port: 0, open: false });
  t.after(() => new Promise(resolve => server.close(resolve)));

  const baseUrl = 'http://127.0.0.1:' + server.address().port;
  const response = await fetch(baseUrl + '/api/solve', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: baseUrl,
      'Sec-Fetch-Site': 'same-origin'
    },
    body: JSON.stringify({ targets: ['javascript'], dryRun: false })
  });

  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /explicit confirmation/);
  const jobResponse = await fetch(baseUrl + '/api/job');
  assert.equal((await jobResponse.json()).job, null);
});

test('dashboard validates local answer submissions before starting a worker', async t => {
  const server = await startDashboardServer({ port: 0, open: false });
  t.after(() => new Promise(resolve => server.close(resolve)));

  const baseUrl = 'http://127.0.0.1:' + server.address().port;
  const response = await fetch(baseUrl + '/api/answer', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: baseUrl,
      'Sec-Fetch-Site': 'same-origin'
    },
    body: JSON.stringify({ questionKey: '123', answerType: 'unknown', answerText: 'answer' })
  });

  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /answer type/i);
  assert.equal((await (await fetch(baseUrl + '/api/job')).json()).job, null);
});

test('dashboard exposes SPRIX practice questions without answer keys', async t => {
  const server = await startDashboardServer({ port: 0, open: false });
  t.after(() => new Promise(resolve => server.close(resolve)));

  const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/sprix-practice');
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.ok(Array.isArray(payload.questions));
  assert.ok(Array.isArray(payload.keyCandidates));
  for (const question of [...payload.questions, ...payload.keyCandidates]) {
    assert.equal(Object.hasOwn(question, 'correctOption'), false);
  }
});

test('dashboard rejects incomplete SPRIX lesson captures before writing local data', async t => {
  const server = await startDashboardServer({ port: 0, open: false });
  t.after(() => new Promise(resolve => server.close(resolve)));

  const baseUrl = 'http://127.0.0.1:' + server.address().port;
  const response = await fetch(baseUrl + '/api/sprix-capture', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: baseUrl,
      'Sec-Fetch-Site': 'same-origin'
    },
    body: JSON.stringify({ title: 'Lesson', unit: 'Unit', rawText: 'too short' })
  });

  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /too short|500 characters/i);
});

test('dashboard rejects SPRIX practice mutations for unknown local questions', async t => {
  const server = await startDashboardServer({ port: 0, open: false });
  t.after(() => new Promise(resolve => server.close(resolve)));

  const baseUrl = 'http://127.0.0.1:' + server.address().port;
  for (const [pathname, body] of [
    ['/api/sprix-practice', { questionId: 'missing', option: 'A' }],
    ['/api/sprix-key', { questionId: 'missing', option: 'A' }]
  ]) {
    const response = await fetch(baseUrl + pathname, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: baseUrl,
        'Sec-Fetch-Site': 'same-origin'
      },
      body: JSON.stringify(body)
    });
    assert.equal(response.status, 400);
  }
});

test('dashboard rejects unknown tool actions without starting a worker', async t => {
  const server = await startDashboardServer({ port: 0, open: false });
  t.after(() => new Promise(resolve => server.close(resolve)));

  const baseUrl = 'http://127.0.0.1:' + server.address().port;
  const response = await fetch(baseUrl + '/api/tool', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: baseUrl,
      'Sec-Fetch-Site': 'same-origin'
    },
    body: JSON.stringify({ action: 'run-arbitrary-command', argument: 'whoami' })
  });

  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /supported tool action/i);
  assert.equal((await (await fetch(baseUrl + '/api/job')).json()).job, null);
});

test('dashboard rejects invalid chapter targets before starting a worker', async t => {
  const server = await startDashboardServer({ port: 0, open: false });
  t.after(() => new Promise(resolve => server.close(resolve)));

  const baseUrl = 'http://127.0.0.1:' + server.address().port;
  const response = await fetch(baseUrl + '/api/solve', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: baseUrl,
      'Sec-Fetch-Site': 'same-origin'
    },
    body: JSON.stringify({ targets: ['javascript_en'], dryRun: true, targetChapter: '10;bad' })
  });

  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /chapter target/i);
  assert.equal((await (await fetch(baseUrl + '/api/job')).json()).job, null);
});

test('dashboard rejects unknown mutation routes', async t => {
  const server = await startDashboardServer({ port: 0, open: false });
  t.after(() => new Promise(resolve => server.close(resolve)));

  const baseUrl = 'http://127.0.0.1:' + server.address().port;
  const response = await fetch(baseUrl + '/api/overview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: baseUrl },
    body: '{}'
  });

  assert.equal(response.status, 405);
});

test('embedded dashboard browser script has valid JavaScript syntax', () => {
  const html = fs.readFileSync(new URL('../src/web-dashboard.html', import.meta.url), 'utf8');
  const scriptStart = html.indexOf('<script>');
  const scriptEnd = html.lastIndexOf('</script>');
  assert.ok(scriptStart >= 0 && scriptEnd > scriptStart, 'dashboard script element should exist');
  const script = html.slice(scriptStart + '<script>'.length, scriptEnd);
  assert.doesNotThrow(() => new vm.Script(script));
});


test('dashboard layout keeps navigation, responsive controls, and accessible status output', () => {
  const html = fs.readFileSync(new URL('../src/web-dashboard.html', import.meta.url), 'utf8');
  const ids = [...html.matchAll(/\bid="([^"]+)"/gu)].map(match => match[1]);
  assert.equal(new Set(ids).size, ids.length, 'dashboard element IDs should be unique');

  const navTargets = [...html.matchAll(/href="#([^"]+)"[^>]*data-nav-link/gu)].map(match => match[1]);
  assert.equal(navTargets.length, 6);
  for (const target of navTargets) {
    assert.ok(ids.includes(target), 'navigation target should exist: ' + target);
  }

  assert.match(html, /id="themeButton"/);
  assert.match(html, /qstudy-dashboard-theme/);
  assert.match(html, /@media \(max-width: 860px\)/);
  assert.match(html, /@media \(max-width: 620px\)/);
  assert.match(html, /prefers-reduced-motion/);
  assert.match(html, /id="operationLogs" role="log"/);
  assert.match(html, /href="#mainContent">Skip to main content/);
  assert.match(html, /id="jobStatus" role="status" aria-live="polite"/);
  assert.match(html, /id="operationLogs" role="log"[^>]*aria-live="off"/);
});


test('dashboard avoids redundant KPI cards and generic solver filler', () => {
  const html = fs.readFileSync(new URL('../src/web-dashboard.html', import.meta.url), 'utf8');
  assert.match(html, /class="summary-strip"/);
  assert.doesNotMatch(html, /class="metric-card"/);
  assert.doesNotMatch(html, /Existing checkpoints remain|Execution behavior|Before you start/);
  assert.match(html, /QUREO chapter completion, SPRIX curriculum/);
  assert.match(html, /QUREO courses run one after another/);
  assert.match(html, /id="saveAnswerButton"/);
  assert.match(html, /id="sprixCaptureText"/);
  assert.match(html, /id="captureSprixLessonButton"/);
  assert.match(html, /id="sprixPracticeQuestion"/);
  assert.match(html, /id="saveSprixKeyButton"/);
  assert.match(html, /id="checkSprixPracticeButton"/);
  assert.match(html, /Answer saved locally/);
  assert.match(html, /id="answerQuestionKey"/);
  assert.match(html, /id="toolAction"/);
  assert.match(html, /id="runToolButton"/);
  assert.match(html, /id="targetJavascriptEnglish"/);
  assert.match(html, /id="targetChapter"/);
  assert.match(html, /QUREO English is selectable/);
  assert.match(html, /<fieldset class="target-group">/);
  assert.match(html, /<details class="advanced-options">/);
  assert.match(html, /<summary>Advanced options<\/summary>/);
});
