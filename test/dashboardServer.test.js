import test from 'node:test';
import assert from 'node:assert/strict';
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
  assert.match(await page.text(), /Your learning, at a glance/);

  const overview = await fetch(baseUrl + '/api/overview');
  assert.equal(overview.status, 200);
  const body = await overview.json();
  assert.equal(typeof body.services.qureo.sessionStored, 'boolean');

  const rejectedWrite = await fetch(baseUrl + '/api/overview', { method: 'POST' });
  assert.equal(rejectedWrite.status, 405);
});
