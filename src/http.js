import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { SESSION_PATH } from './paths.js';
import { isRetryableNetworkError, isRetryableStatus, retryDelayMs, waitForRetry } from './retry.js';

export const PORTAL = 'https://me-portal.qureo.education';
export const COURSE_ORIGIN = 'https://me-tp.qureo.education';
export const API_BASE = `${COURSE_ORIGIN}/api/study`;
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';

function runPowerShell(script, input) {
  if (process.platform !== 'win32') throw new Error('Encrypted session storage currently requires Windows DPAPI.');
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const result = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
    input, encoding: 'utf8', windowsHide: true, maxBuffer: 1024 * 1024
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error((result.stderr || 'PowerShell DPAPI operation failed.').trim());
  return result.stdout;
}

function protect(text) {
  const script = [
    '$plain = [Console]::In.ReadToEnd()',
    '$secure = ConvertTo-SecureString -String $plain -AsPlainText -Force',
    '$encrypted = ConvertFrom-SecureString -SecureString $secure',
    '[Console]::Out.Write($encrypted)',
    '$plain = $null'
  ].join('; ');
  return runPowerShell(script, text).trim();
}

function unprotect(text) {
  const script = [
    '$encrypted = [Console]::In.ReadToEnd().Trim()',
    '$secure = ConvertTo-SecureString -String $encrypted',
    '$plain = ConvertFrom-SecureString -SecureString $secure -AsPlainText',
    '[Console]::Out.Write($plain)',
    '$secure.Dispose()'
  ].join('; ');
  return runPowerShell(script, text);
}

function parseSetCookie(header, requestUrl) {
  const [first, ...attrs] = header.split(';');
  const split = first.indexOf('=');
  if (split < 1) return null;
  const url = new URL(requestUrl);
  const cookie = {
    name: first.slice(0, split).trim(), value: first.slice(split + 1).trim(),
    domain: url.hostname, hostOnly: true, path: '/', secure: false, expires: null
  };
  let maxAgeExpiry = null;
  let expiresAttribute = null;
  for (const raw of attrs) {
    const [name, ...valueParts] = raw.trim().split('=');
    const key = name.toLowerCase();
    const value = valueParts.join('=').trim();
    if (key === 'domain' && value) { cookie.domain = value.replace(/^\./, '').toLowerCase(); cookie.hostOnly = false; }
    if (key === 'path' && value.startsWith('/')) cookie.path = value;
    if (key === 'secure') cookie.secure = true;
    if (key === 'samesite') {
      const sameSite = value.toLowerCase();
      if (['strict', 'lax', 'none'].includes(sameSite)) {
        cookie.sameSite = sameSite[0].toUpperCase() + sameSite.slice(1);
      }
    }
    if (key === 'max-age' && /^-?\d+$/u.test(value)) {
      const seconds = Number(value);
      if (Number.isSafeInteger(seconds)) maxAgeExpiry = Date.now() + Math.max(0, seconds) * 1000;
    }
    if (key === 'expires' && value) {
      const date = Date.parse(value);
      if (Number.isFinite(date)) expiresAttribute = date;
    }
  }
  cookie.expires = maxAgeExpiry ?? expiresAttribute;
  return cookie;
}

class CookieJar {
  constructor(cookies = []) { this.cookies = cookies; }
  absorb(response, url) {
    const values = response.headers.getSetCookie?.() || [];
    for (const header of values) {
      const cookie = parseSetCookie(header, url);
      if (!cookie) continue;
      this.cookies = this.cookies.filter(c => !(c.name === cookie.name && c.domain === cookie.domain && c.path === cookie.path));
      const expired = /(?:^|;)\s*max-age\s*=\s*0(?:;|$)/i.test(header) ||
        (cookie.expires !== null && cookie.expires <= Date.now());
      if (!expired) this.cookies.push(cookie);
    }
  }
  header(url) {
    const u = new URL(url);
    const now = Date.now();
    this.cookies = this.cookies.filter(c => !c.expires || c.expires > now);
    return this.cookies.filter(c => {
      const domainOk = c.hostOnly ? u.hostname === c.domain : (u.hostname === c.domain || u.hostname.endsWith(`.${c.domain}`));
      const pathOk = u.pathname === c.path || u.pathname.startsWith(c.path.endsWith('/') ? c.path : c.path + '/');
      return domainOk && pathOk && (!c.secure || u.protocol === 'https:');
    }).map(c => `${c.name}=${c.value}`).join('; ');
  }
}

function assertQureoUrl(url) {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || !['me-portal.qureo.education', 'me-tp.qureo.education'].includes(parsed.hostname)) {
    throw new Error('Blocked request outside the known QUREO HTTPS hosts.');
  }
  return parsed.href;
}

export class QureoHttpClient {
  constructor(cookies = [], { persistSession = false, metadata = {} } = {}) {
    this.jar = new CookieJar(cookies);
    this.persistSession = Boolean(persistSession);
    this.metadata = metadata && typeof metadata === 'object' ? metadata : {};
  }

  async request(url, options = {}) {
    let currentUrl = assertQureoUrl(url);
    const redirectMode = options.redirect || 'follow';
    let method = options.method || 'GET';
    let body = options.body;
    const baseHeaders = {
      'User-Agent': USER_AGENT,
      'Accept': 'application/json, text/plain, */*',
      'Referer': currentUrl.startsWith(COURSE_ORIGIN) ? `${COURSE_ORIGIN}/` : `${PORTAL}/login`,
      ...(options.headers || {})
    };

    const timeoutMs = Number.isFinite(Number(options.timeoutMs))
      ? Math.min(120000, Math.max(1000, Number(options.timeoutMs)))
      : 30000;
    const fetchOptions = { ...options };
    const maxRetries = ['GET', 'HEAD'].includes(String(method).toUpperCase())
      ? Math.min(5, Math.max(0, Number.isInteger(options.maxRetries) ? options.maxRetries : 2))
      : 0;
    const retryBaseDelayMs = Math.min(5000, Math.max(0, Number(options.retryDelayMs) || 250));
    delete fetchOptions.timeoutMs;
    delete fetchOptions.maxRetries;
    delete fetchOptions.retryDelayMs;

    for (let hop = 0; hop <= 5; hop++) {
      let response;
      for (let attempt = 0; ; attempt++) {
        const headers = { ...baseHeaders };
        const previousCookies = JSON.stringify(this.jar.cookies);
        const cookie = this.jar.header(currentUrl);
        if (cookie) headers.Cookie = cookie;
        try {
          response = await fetch(currentUrl, {
            ...fetchOptions,
            method,
            body,
            headers,
            redirect: 'manual',
            signal: AbortSignal.timeout(timeoutMs)
          });
        } catch (error) {
          if (attempt >= maxRetries || !isRetryableNetworkError(error)) throw error;
          await waitForRetry(retryDelayMs(null, attempt, retryBaseDelayMs));
          continue;
        }
        this.jar.absorb(response, currentUrl);
        if (this.persistSession && JSON.stringify(this.jar.cookies) !== previousCookies) {
          this.saveSession();
        }
        if (attempt < maxRetries && isRetryableStatus(response.status)) {
          const delay = retryDelayMs(response, attempt, retryBaseDelayMs);
          await response.body?.cancel().catch(() => {});
          await waitForRetry(delay);
          continue;
        }
        break;
      }
      if (this.persistSession && JSON.stringify(this.jar.cookies) !== previousCookies) {
        this.saveSession();
      }

      const location = response.headers.get('location');
      const isRedirect = [301, 302, 303, 307, 308].includes(response.status) && location;
      if (!isRedirect || redirectMode === 'manual') return response;
      await response.body?.cancel().catch(() => {});
      if (hop === 5) throw new Error('QUREO redirected too many times.');

      currentUrl = assertQureoUrl(new URL(location, currentUrl).href);
      if (response.status === 303 || ((response.status === 301 || response.status === 302) && method === 'POST')) {
        method = 'GET';
        body = undefined;
        delete baseHeaders['Content-Type'];
      }
      baseHeaders.Referer = currentUrl.startsWith(COURSE_ORIGIN) ? `${COURSE_ORIGIN}/` : `${PORTAL}/login`;
    }
    throw new Error('QUREO request redirect handling failed.');
  }

  async json(path) {
    const response = await this.request(`${API_BASE}${path}`, { method: 'GET' });
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      const code = data?.not_fulfill_preconditions
        ? 'PRECONDITION_NOT_FULFILLED'
        : response.status === 401
          ? 'AUTH_EXPIRED'
          : response.status === 403
            ? 'FORBIDDEN'
            : 'HTTP_ERROR';
      const message = code === 'PRECONDITION_NOT_FULFILLED'
        ? `QUREO preconditions are not fulfilled for GET ${path} (HTTP 403).`
        : code === 'AUTH_EXPIRED'
          ? `QUREO API authentication expired (HTTP 401). Run qureo login again.`
          : code === 'FORBIDDEN'
            ? `QUREO denied access to GET ${path} (HTTP 403).`
            : `QUREO API request failed: GET ${path} returned HTTP ${response.status}.`;
      const error = new Error(message);
      error.code = code;
      error.status = response.status;
      error.payload = data;
      throw error;
    }
    if (data === null) throw new Error(`QUREO returned a non-JSON response for ${path}.`);
    return data;
  }

  async login(studentId, password) {
    const response = await this.request(`${PORTAL}/oauth2/password-login`, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        'Content-Type': 'application/json',
        'Origin': PORTAL,
        'Referer': `${PORTAL}/login`
      },
      body: JSON.stringify({
        student_id: String(studentId).trim(),
        password: String(password).replace(/[\r\n]+$/u, '')
      })
    });
    const loginContentType = response.headers.get('content-type') || 'missing';
    const loginServer = response.headers.get('server') || '';
    const loginCookieCount = response.headers.getSetCookie?.().length || 0;

    if (![200, 201, 202, 204, 302, 303].includes(response.status)) {
      const loginBody = await response.clone().text().catch(() => '');
      const lowerBody = loginBody.toLowerCase();
      const titleStart = lowerBody.indexOf('<title');
      const titleContentStart = titleStart >= 0 ? loginBody.indexOf('>', titleStart) + 1 : -1;
      const titleEnd = titleContentStart > 0 ? lowerBody.indexOf('</title>', titleContentStart) : -1;
      const title = titleEnd > titleContentStart ? loginBody.slice(titleContentStart, titleEnd).trim().slice(0, 100) : '';
      throw new Error(
        `QUREO login failed (HTTP ${response.status}, content-type: ${loginContentType}` +
        (loginServer ? `, server: ${loginServer}` : '') +
        (title ? `, page title: ${title}` : '') + '). Check the student ID/password and try again.'
      );
    }

    const userResponse = await this.request(`${PORTAL}/oauth2/userinfo`, { method: 'GET' });
    if (!userResponse.ok) {
      throw new Error(`Login request returned HTTP ${response.status}, but account verification failed (HTTP ${userResponse.status}). Check the ID/password or complete any required account step.`);
    }
    const contentType = userResponse.headers.get('content-type') || '';
    if (!contentType.toLowerCase().includes('json')) {
      const body = await userResponse.text().catch(() => '');
      const lowerBody = body.toLowerCase();
      const titleStart = lowerBody.indexOf('<title');
      const titleContentStart = titleStart >= 0 ? body.indexOf('>', titleStart) + 1 : -1;
      const titleEnd = titleContentStart > 0 ? lowerBody.indexOf('</title>', titleContentStart) : -1;
      const title = titleEnd > titleContentStart ? body.slice(titleContentStart, titleEnd).trim().slice(0, 100) : '';
      const server = userResponse.headers.get('server') || '';
      const challenge = userResponse.headers.get('cf-mitigated') || '';
      throw new Error(
        `QUREO login verification did not return JSON (HTTP ${userResponse.status}, content-type: ${contentType || 'missing'}` +
        (server ? `, server: ${server}` : '') +
        (challenge ? `, challenge: ${challenge}` : '') +
        (title ? `, page title: ${title}` : '') +
        `; password-login response: HTTP ${response.status}, content-type: ${loginContentType}` +
        (loginServer ? `, server: ${loginServer}` : '') +
        `, set-cookie headers: ${loginCookieCount}).`
      );
    }
    const userInfo = await userResponse.json().catch(() => ({}));

    // Some accounts establish the learning-host session only after the portal handshake.
    try {
      await this.request(`${COURSE_ORIGIN}/?content_id=javascript_ar`, { method: 'GET' });
    } catch {
      // Keep the verified portal session and let the first course/API request surface any issue.
    }

    return userInfo;
  }

  async getUserInfo() {
    const response = await this.request(`${PORTAL}/oauth2/userinfo`, { method: 'GET' });
    if (!response.ok) throw new Error(`Not logged in or session expired (HTTP ${response.status}). Run qureo login.`);
    if (!(response.headers.get('content-type') || '').toLowerCase().includes('json')) {
      throw new Error(`QUREO returned a non-JSON user-info response (HTTP ${response.status}, content-type: ${response.headers.get('content-type') || 'missing'}, server: ${response.headers.get('server') || 'unknown'}). Run qureo login again.`);
    }
    return response.json();
  }

  saveSession(metadata = {}) {
    this.metadata = { ...this.metadata, ...metadata };
    const payload = JSON.stringify({
      version: 1,
      savedAt: new Date().toISOString(),
      cookies: this.jar.cookies,
      metadata: this.metadata
    });
    const temporaryPath = SESSION_PATH + '.tmp';
    fs.writeFileSync(temporaryPath, protect(payload), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(temporaryPath, SESSION_PATH);
    this.persistSession = true;
  }

  static loadSession() {
    if (!fs.existsSync(SESSION_PATH)) throw new Error('No saved QUREO session. Run `qureo login` first.');
    let payload;
    try { payload = JSON.parse(unprotect(fs.readFileSync(SESSION_PATH, 'utf8'))); }
    catch { throw new Error('Could not decrypt the saved session. Log in again under the same Windows user account.'); }
    if (payload?.version !== 1 || !Array.isArray(payload.cookies) ||
        payload.cookies.some(cookie => !cookie || typeof cookie.name !== 'string' ||
          typeof cookie.value !== 'string' || typeof cookie.domain !== 'string' ||
          typeof cookie.path !== 'string')) {
      throw new Error('Saved session is invalid. Run qureo login again.');
    }
    return new QureoHttpClient(payload.cookies, {
      persistSession: true,
      metadata: payload.metadata
    });
  }

  static clearSession() {
    if (fs.existsSync(SESSION_PATH)) fs.rmSync(SESSION_PATH, { force: true });
  }
}

