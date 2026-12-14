import test from 'node:test';
import { QureoHttpClient } from '../src/http.js';
import assert from 'node:assert/strict';
import { buildLectureCompletionScript, buildQureoLessonNavigationUrls, buildRunCodeClickScript, buildRunCodeReadinessScript, isCodeEditorDescriptor, isQureoIframeTarget, toCdpCookie, waitForApiIdle } from '../src/qureoBrowser.js';

test('maps host-only session cookies to an exact HTTPS URL', () => {
  const result = toCdpCookie({
    name: 'student_token',
    value: 'secret',
    domain: 'me-tp.qureo.education',
    hostOnly: true,
    path: '/',
    secure: true,
    expires: null
  });

  assert.deepEqual(result, {
    name: 'student_token',
    value: 'secret',
    path: '/',
    secure: true,
    httpOnly: false,
    url: 'https://me-tp.qureo.education/'
  });
});

test('preserves SameSite=None when importing QUREO cookies', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response('ok', {
    headers: { 'set-cookie': 'session=abc; Path=/; Secure; HttpOnly; SameSite=None' }
  });
  try {
    const client = new QureoHttpClient();
    await client.request('https://me-tp.qureo.education/', { method: 'GET' });
    assert.equal(client.jar.cookies[0]?.sameSite, 'None');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('maps domain cookies and converts expiry to CDP seconds', () => {
  const expires = Date.now() + 60000;
  const result = toCdpCookie({
    name: 'shared',
    value: 'value',
    domain: 'qureo.education',
    hostOnly: false,
    path: '/api',
    secure: true,
    httpOnly: true,
    sameSite: 'Lax',
    expires
  });

  assert.equal(result.domain, '.qureo.education');
  assert.equal(result.path, '/api');
  assert.equal(result.httpOnly, true);
  assert.equal(result.sameSite, 'Lax');
  assert.equal(result.expires, expires / 1000);
  assert.equal('url' in result, false);
});

test('recognizes Python editors through language metadata and Arabic labels', () => {
  assert.equal(isCodeEditorDescriptor({ tag: 'textarea', language: 'python' }), true);
  assert.equal(isCodeEditorDescriptor({ tag: 'textarea', label: 'محرر بايثون' }), true);
  assert.equal(isCodeEditorDescriptor({ tag: 'div', className: 'cm-editor' }), true);
  assert.equal(isCodeEditorDescriptor({ tag: 'input', type: 'email', label: 'البريد الإلكتروني' }), false);
});

test('builds a same-origin lesson completion request for the browser page', () => {
  const script = buildLectureCompletionScript('511002030');

  const startRequest = script.indexOf("fetch('/api/study/students/lectures/511002030'");
  const completionRequest = script.indexOf("fetch('/api/study/students/lectures/511002030/complete'");
  assert.notEqual(startRequest, -1);
  assert.notEqual(completionRequest, -1);
  assert.ok(startRequest < completionRequest);
  assert.match(script, /stage: 'start'/);
  assert.match(script, /stage: 'complete'/);
  assert.match(script, /method: 'PUT'/);
  assert.match(script, /credentials: 'include'/);
});


test('returns immediately when API requests have already been quiet long enough', async () => {
  let sleepCalls = 0;
  const result = await waitForApiIdle({
    inFlightApi: new Set(),
    getLastApiActivity: () => 9000,
    quietWindowMs: 650,
    timeoutMs: 1500,
    now: () => 10000,
    sleepImpl: async () => { sleepCalls++; }
  });

  assert.equal(result, true);
  assert.equal(sleepCalls, 0);
});

test('waits for active API requests and then the quiet window', async () => {
  let currentTime = 0;
  let lastActivity = 0;
  const inFlightApi = new Set(['request-1']);

  const result = await waitForApiIdle({
    inFlightApi,
    getLastApiActivity: () => lastActivity,
    quietWindowMs: 200,
    timeoutMs: 1000,
    pollIntervalMs: 50,
    now: () => currentTime,
    sleepImpl: async ms => {
      currentTime += ms;
      if (currentTime >= 150 && inFlightApi.size) {
        inFlightApi.clear();
        lastActivity = currentTime;
      }
    }
  });

  assert.equal(result, true);
  assert.equal(currentTime, 350);
});

test('returns false when API activity never becomes idle before timeout', async () => {
  let currentTime = 0;
  const result = await waitForApiIdle({
    inFlightApi: new Set(['request-1']),
    getLastApiActivity: () => 0,
    quietWindowMs: 200,
    timeoutMs: 250,
    pollIntervalMs: 50,
    now: () => currentTime,
    sleepImpl: async ms => { currentTime += ms; }
  });

  assert.equal(result, false);
  assert.equal(currentTime, 250);
});


test('bootstraps the selected course before opening a QUREO lesson route', () => {
  const urls = buildQureoLessonNavigationUrls(
    'https://me-tp.qureo.education/chapter/511001/lecture/511001040',
    'python_short_ar'
  );

  assert.equal(urls.courseHomeUrl, 'https://me-tp.qureo.education/?content_id=python_short_ar');
  assert.equal(
    urls.lessonUrl,
    'https://me-tp.qureo.education/chapter/511001/lecture/511001040?content_id=python_short_ar'
  );
});

test('does not add a course query when no course context is supplied', () => {
  const urls = buildQureoLessonNavigationUrls(
    'https://me-tp.qureo.education/chapter/511001/lecture/511001040'
  );

  assert.equal(urls.courseHomeUrl, null);
  assert.equal(urls.lessonUrl, 'https://me-tp.qureo.education/chapter/511001/lecture/511001040');
});

test('rejects lesson navigation URLs outside the QUREO learning host', () => {
  assert.throws(() =>
    buildQureoLessonNavigationUrls('https://example.com/chapter/1/lecture/2', 'python_short_ar'),
    /unexpected QUREO lesson/u
  );
});

test('builds a scoped Run code click script for the exact Python exercise prompt', () => {
  const prompt = 'ابحث عن الأخطاء في البرنامج. إذا وجدت خطأً، فاضغط على "تشغيل الكود".';
  const script = buildRunCodeClickScript(prompt, '51100104017');

  assert.match(script, /ابحث عن الأخطاء في البرنامج/u);
  assert.match(script, /تشغيل الكود/u);
  assert.match(script, /51100104017/u);
  assert.match(script, /target\.click\(\)/u);
  assert.doesNotMatch(script, /__PROMPT__|__TALK_ID__/u);
  assert.doesNotThrow(() => new Function(script));
});


test('waits for the exact exercise prompt and visible Run code control', () => {
  const prompt = 'انقر على "تشغيل الكود" دون تعديل البرنامج.';
  const script = buildRunCodeReadinessScript(prompt);

  assert.match(script, /انقر على/u);
  assert.match(script, /تشغيل الكود/u);
  assert.match(script, /promptVisible && runButtonVisible/u);
  assert.ok(script.includes('replace(/\\s+/gu'));
  assert.match(script, /frameReady/u);
  assert.doesNotMatch(script, /target\.click\(\)/u);
  assert.doesNotMatch(script, /__PROMPT__/u);
  assert.doesNotThrow(() => new Function(script));
});

test('only attaches to HTTPS QUREO iframe targets', () => {
  assert.equal(isQureoIframeTarget({
    type: 'iframe',
    url: 'https://me-tp.qureo.education/embed/python'
  }), true);
  assert.equal(isQureoIframeTarget({
    type: 'iframe',
    url: 'https://lesson.qureo.education/runtime'
  }), true);
  assert.equal(isQureoIframeTarget({
    type: 'iframe',
    url: 'http://me-tp.qureo.education/embed/python'
  }), false);
  assert.equal(isQureoIframeTarget({
    type: 'iframe',
    url: 'https://example.com/embed/python'
  }), false);
  assert.equal(isQureoIframeTarget({
    type: 'page',
    url: 'https://me-tp.qureo.education/chapter/511001/lecture/511001040'
  }), false);
});

test('recognizes the short Arabic Run button label in the generated script', () => {
  const script = buildRunCodeClickScript(
    'ابحث عن الأخطاء في البرنامج. إذا وجدت خطأً، فاضغط على تشغيل الكود.',
    '51100104017'
  );

  assert.match(script, /normalize\('تشغيل'\)/u);
  assert.match(script, /normalize\('execute'\)/u);
  assert.doesNotThrow(() => new Function(script));
});

test('uses QUREO exact Run code button and exercise card selectors', () => {
  const script = buildRunCodeClickScript(
    'ابحث عن الأخطاء في البرنامج. إذا وجدت خطأً، فاضغط على تشغيل الكود.',
    '51100104017'
  );

  assert.match(script, /#code-exec/u);
  assert.match(script, /EyBp646g/u);
  assert.match(script, /ZNqls4I3/u);
  assert.match(script, /XmLR1VGG/u);
  assert.match(script, /mvZTpPcm/u);
  assert.match(script, /K5gnbTb6/u);
  assert.match(script, /exactIdButtons/u);
  assert.doesNotThrow(() => new Function(script));
});


test('honors Max-Age over Expires regardless of attribute order', async () => {
  const originalFetch = globalThis.fetch;
  const headers = [
    'session=future; Max-Age=3600; Expires=Thu, 01 Jan 1970 00:00:00 GMT',
    'deleted=old; Expires=Fri, 01 Jan 2038 00:00:00 GMT; Max-Age=-1'
  ];
  globalThis.fetch = async () => new Response('ok', {
    headers: { 'set-cookie': headers.shift() }
  });
  try {
    const client = new QureoHttpClient();
    await client.request('https://me-tp.qureo.education/', { method: 'GET' });
    assert.equal(client.jar.header('https://me-tp.qureo.education/'), 'session=future');
    await client.request('https://me-tp.qureo.education/', { method: 'GET' });
    assert.equal(client.jar.header('https://me-tp.qureo.education/'), 'session=future');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('does not send a path-scoped cookie to a similarly prefixed path', async () => {
  const originalFetch = globalThis.fetch;
  const captured = [];
  let requestCount = 0;
  globalThis.fetch = async (_url, options) => {
    captured.push(new Headers(options.headers).get('cookie'));
    requestCount++;
    return requestCount === 1
      ? new Response('ok', { headers: { 'set-cookie': 'scoped=value; Path=/api' } })
      : new Response('ok');
  };
  try {
    const client = new QureoHttpClient();
    await client.request('https://me-tp.qureo.education/', { method: 'GET' });
    await client.request('https://me-tp.qureo.education/api/chapters', { method: 'GET' });
    await client.request('https://me-tp.qureo.education/apix/chapters', { method: 'GET' });
    assert.equal(captured[1], 'scoped=value');
    assert.equal(captured[2], null);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test('persists rotated QUREO cookies for a loaded session', async () => {
  const originalFetch = globalThis.fetch;
  let saves = 0;
  globalThis.fetch = async () => new Response('ok', {
    headers: { 'set-cookie': 'session=rotated; Path=/; Secure; HttpOnly' }
  });
  try {
    const client = new QureoHttpClient();
    client.persistSession = true;
    client.saveSession = () => { saves++; };
    await client.request('https://me-tp.qureo.education/', { method: 'GET' });
    assert.equal(client.jar.header('https://me-tp.qureo.education/'), 'session=rotated');
    assert.equal(saves, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('persists removal of expired QUREO cookies', async () => {
  const originalFetch = globalThis.fetch;
  let saves = 0;
  globalThis.fetch = async () => new Response('ok');
  try {
    const client = new QureoHttpClient([{
      name: 'expired',
      value: 'old',
      domain: 'me-tp.qureo.education',
      hostOnly: true,
      path: '/',
      secure: true,
      expires: Date.now() - 1000
    }]);
    client.persistSession = true;
    client.saveSession = () => { saves++; };
    await client.request('https://me-tp.qureo.education/', { method: 'GET' });
    assert.equal(client.jar.cookies.length, 0);
    assert.equal(saves, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test('retries a transient QUREO read response and honors Retry-After', async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    if (calls === 1) return new Response('busy', {
      status: 503,
      headers: { 'retry-after': '0' }
    });
    return new Response('ok', { status: 200 });
  };
  try {
    const client = new QureoHttpClient();
    const response = await client.request('https://me-tp.qureo.education/api/study/students/me', {
      method: 'GET',
      maxRetries: 2,
      retryDelayMs: 0
    });
    assert.equal(response.status, 200);
    assert.equal(calls, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('does not retry a failed QUREO state-changing request', async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return new Response('busy', { status: 503 });
  };
  try {
    const client = new QureoHttpClient();
    const response = await client.request('https://me-tp.qureo.education/api/study/students/chapters/1/test', {
      method: 'PUT',
      maxRetries: 5,
      retryDelayMs: 0
    });
    assert.equal(response.status, 503);
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
