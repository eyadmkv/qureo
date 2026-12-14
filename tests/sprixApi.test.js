import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSprixCookieHeader, parseSprixCurlRequest, selectSprixSubjectId, SprixHttpClient } from '../src/sprixHttp.js';

test('parses a Cookie request header', () => {
  assert.equal(
    parseSprixCookieHeader('Cookie: session=abc123; XSRF-TOKEN=xyz'),
    'session=abc123; XSRF-TOKEN=xyz'
  );
});

test('extracts cookies from a copied cURL command', () => {
  const curl = "curl 'https://egy.app.spx-learning-square.com/api/v1/subjects/7/curriculum' -H 'accept: application/json' -H 'cookie: session=abc123; XSRF-TOKEN=xyz'";
  assert.equal(parseSprixCookieHeader(curl), 'session=abc123; XSRF-TOKEN=xyz');
});

test('accepts a raw single-line cookie string', () => {
  assert.equal(parseSprixCookieHeader('session=abc123; token=xyz'), 'session=abc123; token=xyz');
});

test('rejects missing or multiline cookie values', () => {
  assert.throws(() => parseSprixCookieHeader(''), /Clipboard is empty/u);
  assert.throws(() => parseSprixCookieHeader('Authorization: Bearer token'), /No Cookie header/u);
  assert.throws(() => parseSprixCookieHeader('session=abc\nSet-Cookie: leaked=value'), /No Cookie header/u);
});

test('restricts the client to HTTPS SPRIX origins', () => {
  assert.throws(() => new SprixHttpClient({ cookie: 'session=x', origin: 'https://example.com' }), /Only HTTPS/u);
  assert.throws(() => new SprixHttpClient({ cookie: 'session=x', origin: 'http://egy.app.spx-learning-square.com' }), /Only HTTPS/u);
});

test('selects the active Financial Literacy course and ignores game subjects', () => {
  assert.equal(selectSprixSubjectId([
    {
      id: 3,
      name: 'Financial Literacy',
      subject_type: 'financial_literacy',
      course_code: 'financial_literacy',
      kind: 'normal',
      status: 'active',
      total_items: 134
    },
    {
      id: 8,
      name: 'Global Finance Quest',
      kind: 'game',
      status: 'active',
      total_items: 0
    }
  ]), 3);
});

test('requires an explicit subject when multiple Financial Literacy courses are available', () => {
  assert.throws(() => selectSprixSubjectId([
    { id: 3, name: 'Financial Literacy', subject_type: 'financial_literacy', kind: 'normal', status: 'active', total_items: 134 },
    { id: 9, name: 'Financial Literacy 2', course_code: 'financial_literacy', kind: 'normal', status: 'active', total_items: 134 }
  ]), /Choose one with --subject/u);
});

test('fetches curriculum with the saved cookie and expected origin', async () => {
  let captured;
  const fetchImpl = async (url, options) => {
    captured = { url, options };
    return new Response(JSON.stringify({ success: true, data: [{ id: 1, title: 'Unit' }] }), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    });
  };
  const http = new SprixHttpClient({ cookie: 'session=abc123', fetchImpl });
  const result = await http.getCurriculum(7);
  assert.equal(result.length, 1);
  assert.equal(captured.url, 'https://egy.app.spx-learning-square.com/api/v1/subjects/7/curriculum');
  assert.equal(captured.options.method, 'GET');
  assert.equal(new Headers(captured.options.headers).get('cookie'), 'session=abc123');
  assert.equal(new Headers(captured.options.headers).get('origin'), 'https://egy.app.spx-learning-square.com');
  assert.equal(captured.options.redirect, 'manual');
});

test('blocks requests outside the same-origin SPRIX API path', async () => {
  const http = new SprixHttpClient({ cookie: 'session=x', fetchImpl: async () => {
    throw new Error('fetch should not run');
  } });
  await assert.rejects(() => http.request('https://example.com/api/v1/subjects/7/curriculum'), /Blocked SPRIX request/u);
  await assert.rejects(() => http.request('/account/profile'), /Blocked SPRIX request/u);
});

test('submits a chapter answer with the observed POST payload', async () => {
  let captured;
  const fetchImpl = async (url, options) => {
    captured = { url, options };
    return new Response(JSON.stringify({ success: true, data: { is_correct: true } }), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    });
  };
  const http = new SprixHttpClient({ cookie: 'session=x', fetchImpl });
  const result = await http.answerChapterQuestion(120, 8, 4001, 1);
  assert.equal(result.data.is_correct, true);
  assert.equal(captured.options.method, 'POST');
  assert.equal(captured.url, 'https://egy.app.spx-learning-square.com/api/v1/chapters/120/answer');
  assert.deepEqual(JSON.parse(captured.options.body), {
    block_id: 8,
    selected_option_id: 4001,
    hint_used: 1
  });
});

test('submits a test answer with the observed PUT payload', async () => {
  let captured;
  const fetchImpl = async (url, options) => {
    captured = { url, options };
    return new Response(JSON.stringify({ success: true, data: {} }), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    });
  };
  const http = new SprixHttpClient({ cookie: 'session=x', fetchImpl });
  await http.answerTestQuestion(77, 9001, 8002);
  assert.equal(captured.options.method, 'PUT');
  assert.equal(captured.url, 'https://egy.app.spx-learning-square.com/api/v1/tests/77/questions/9001/answer');
  assert.deepEqual(JSON.parse(captured.options.body), { selected_option_id: 8002 });
});

test('does not retry a failed state-changing request', async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls++;
    throw new Error('connection lost');
  };
  const http = new SprixHttpClient({ cookie: 'session=x', fetchImpl });
  await assert.rejects(() => http.completeChapter(120), /network request failed/u);
  assert.equal(calls, 1);
});


test('logs in with a Login ID and password, stores returned cookies in memory, and validates the curriculum', async () => {
  const loginHeaders = new Headers({ 'content-type': 'application/json' });
  loginHeaders.append('set-cookie', 'learning_token=learning123; Path=/; HttpOnly; Secure');
  loginHeaders.append('set-cookie', 'game_token=game123; Path=/; HttpOnly; Secure');
  const requests = [];

  const fetchImpl = async (url, options) => {
    requests.push({ url, options });
    if (url.endsWith('/api/v1/auth/login')) {
      return new Response(JSON.stringify({ success: true, data: {} }), {
        status: 200,
        headers: loginHeaders
      });
    }
    if (url.endsWith('/api/v1/subjects')) {
      return new Response(JSON.stringify({
        success: true,
        data: [
          {
            id: 3,
            name: 'Financial Literacy',
            subject_type: 'financial_literacy',
            course_code: 'financial_literacy',
            kind: 'normal',
            status: 'active',
            total_items: 134
          },
          {
            id: 8,
            name: 'Global Finance Quest',
            kind: 'game',
            status: 'active',
            total_items: 0
          }
        ]
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify({ success: true, data: [{ id: 1, title: 'Unit' }] }), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    });
  };

  const result = await SprixHttpClient.login({
    loginId: 'student-code',
    password: 'test-password',
    fetchImpl
  });

  assert.equal(requests.length, 3);
  assert.equal(requests[0].url, 'https://egy.app.spx-learning-square.com/api/v1/auth/login');
  assert.equal(requests[0].options.method, 'POST');
  assert.deepEqual(JSON.parse(requests[0].options.body), {
    login_id: 'student-code',
    password: 'test-password'
  });
  assert.equal(requests[1].url, 'https://egy.app.spx-learning-square.com/api/v1/subjects');
  assert.equal(requests[2].url, 'https://egy.app.spx-learning-square.com/api/v1/subjects/3/curriculum');
  assert.equal(new Headers(requests[2].options.headers).get('cookie'),
    'learning_token=learning123; game_token=game123');
  assert.equal(result.subjectId, 3);
  assert.equal(result.session.metadata.subjectId, 3);
  assert.equal(result.curriculum.length, 1);
  assert.equal(result.session.cookie.includes('learning_token=learning123'), true);
  assert.equal(result.session.cookie.includes('game_token=game123'), true);
  assert.equal(result.session.cookie.includes('test-password'), false);
});

test('does not accept a successful login response that returns no session cookies', async () => {
  const fetchImpl = async () => new Response(JSON.stringify({ success: true, data: {} }), {
    status: 200,
    headers: { 'content-type': 'application/json' }
  });

  await assert.rejects(
    () => SprixHttpClient.login({ loginId: 'student-code', password: 'test-password', fetchImpl }),
    /did not return session cookies/u
  );
});


test('inspects a copied SPRIX cURL request while redacting cookies, CSRF headers and sensitive body fields', () => {
  const body = JSON.stringify({ reviewed: true, key_point_id: 501, password: 'secret-password' });
  const curl = [
    "curl 'https://egy.app.spx-learning-square.com/api/v1/chapters/76/key-points/501/review?lang=ar&token=private'",
    "-H 'accept: application/json'",
    "-H 'content-type: application/json'",
    "-H 'cookie: session=secret-cookie'",
    "-H 'x-xsrf-token: secret-xsrf'",
    "--data-raw '" + body + "'"
  ].join(' ');
  const parsed = parseSprixCurlRequest(curl);

  assert.equal(parsed.method, 'POST');
  assert.equal(parsed.url, 'https://egy.app.spx-learning-square.com/api/v1/chapters/76/key-points/501/review?lang=ar&token=%5BREDACTED%5D');
  assert.deepEqual(parsed.headers, {
    accept: 'application/json',
    'content-type': 'application/json'
  });
  assert.deepEqual(parsed.redactedHeaders, ['cookie', 'x-xsrf-token']);
  assert.deepEqual(parsed.body, {
    reviewed: true,
    key_point_id: 501,
    password: '[REDACTED]'
  });
  assert.equal(parsed.bodyFormat, 'json');
});

test('supports explicit request methods, line continuations and omits non-JSON bodies', () => {
  const slash = String.fromCharCode(92);
  const curl = "curl 'https://egy.app.spx-learning-square.com/api/v1/chapters/76/read-state' " +
    slash + "\n  -X PATCH " + slash + "\n  --data-raw 'reviewed=1'";
  const parsed = parseSprixCurlRequest(curl);
  assert.equal(parsed.method, 'PATCH');
  assert.equal(parsed.bodyFormat, 'non-json');
  assert.equal(parsed.body, '[non-JSON body omitted]');
});

test('rejects cURL requests outside the SPRIX HTTPS origin', () => {
  assert.throws(
    () => parseSprixCurlRequest("curl 'https://example.com/api/v1/action' -X POST"),
    /Only HTTPS SPRIX/u
  );
  assert.throws(
    () => parseSprixCurlRequest("curl 'http://egy.app.spx-learning-square.com/api/v1/action'"),
    /Only HTTPS SPRIX/u
  );
});


test('SPRIX cookie refresh honors Max-Age over Expires', async () => {
  const futureMaxAge = new SprixHttpClient({
    cookie: 'session=old',
    fetchImpl: async () => new Response('{}', {
      headers: { 'set-cookie': 'session=new; Max-Age=3600; Expires=Thu, 01 Jan 1970 00:00:00 GMT' }
    })
  });
  await futureMaxAge.request('/api/v1/subjects');
  assert.equal(futureMaxAge.cookie, 'session=new');

  const expiredMaxAge = new SprixHttpClient({
    cookie: 'session=old; keep=yes',
    fetchImpl: async () => new Response('{}', {
      headers: { 'set-cookie': 'session=; Expires=Fri, 01 Jan 2038 00:00:00 GMT; Max-Age=-1' }
    })
  });
  await expiredMaxAge.request('/api/v1/subjects');
  assert.equal(expiredMaxAge.cookie, 'keep=yes');
});


test('clears persisted SPRIX sessions when the server expires every cookie', async () => {
  const originalClear = SprixHttpClient.clearSession;
  let clearCalls = 0;
  SprixHttpClient.clearSession = () => { clearCalls++; };
  try {
    const client = new SprixHttpClient({
      cookie: 'session=old',
      fetchImpl: async () => new Response('{}', {
        headers: { 'set-cookie': 'session=; Max-Age=0' }
      })
    });
    client.persistSession = true;
    await assert.rejects(() => client.request('/api/v1/subjects'), error => error.code === 'AUTH_EXPIRED');
    assert.equal(client.cookie, '');
    assert.equal(client.persistSession, false);
    assert.equal(clearCalls, 1);
  } finally {
    SprixHttpClient.clearSession = originalClear;
  }
});


test('retries transient SPRIX GET responses and honors Retry-After', async () => {
  let calls = 0;
  const http = new SprixHttpClient({
    cookie: 'session=x',
    fetchImpl: async () => {
      calls++;
      if (calls === 1) return new Response('busy', {
        status: 503,
        headers: { 'retry-after': '0' }
      });
      return new Response(JSON.stringify({ success: true, data: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    }
  });
  const result = await http.request('/api/v1/subjects', {
    method: 'GET',
    retryDelayMs: 0
  });
  assert.deepEqual(result.data, []);
  assert.equal(calls, 2);
});

test('does not retry a failed SPRIX state-changing request', async () => {
  let calls = 0;
  const http = new SprixHttpClient({
    cookie: 'session=x',
    fetchImpl: async () => {
      calls++;
      return new Response('{}', { status: 503 });
    }
  });
  await assert.rejects(
    () => http.request('/api/v1/chapters/120/complete', {
      method: 'PUT',
      retryDelayMs: 0
    }),
    error => error.code === 'HTTP_ERROR'
  );
  assert.equal(calls, 1);
});


test('uses rotated SPRIX cookies on the next retry attempt', async () => {
  let calls = 0;
  let secondCookie = null;
  const http = new SprixHttpClient({
    cookie: 'session=old',
    fetchImpl: async (_url, options) => {
      calls++;
      if (calls === 1) return new Response('busy', {
        status: 503,
        headers: {
          'retry-after': '0',
          'set-cookie': 'session=new; Path=/; Secure'
        }
      });
      secondCookie = new Headers(options.headers).get('cookie');
      return new Response(JSON.stringify({ success: true, data: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    }
  });
  await http.request('/api/v1/subjects', { method: 'GET', retryDelayMs: 0 });
  assert.equal(secondCookie, 'session=new');
  assert.equal(http.cookie, 'session=new');
});
