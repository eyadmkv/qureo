import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const COURSE_ORIGIN = 'https://me-tp.qureo.education';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const CODE_EDITOR_METADATA = /(?:monaco|codemirror|cm-editor|ace_editor|code[\s_-]*editor|(?:^|[\s_-])code(?:$|[\s_-])|javascript|python(?:3)?|pyodide|program(?:ming)?|كود|بايثون)/iu;

export function isCodeEditorDescriptor(editor = {}) {
  const language = String(editor.language || '').trim().toLowerCase();
  if (['python', 'python3', 'py', 'javascript', 'js'].includes(language)) return true;
  const metadata = [
    editor.tag,
    editor.type,
    editor.role,
    editor.label,
    editor.className,
    editor.language,
    editor.name
  ].join(' ');
  return CODE_EDITOR_METADATA.test(metadata);
}

export function toCdpCookie(cookie) {
  const result = {
    name: cookie.name,
    value: cookie.value,
    path: cookie.path || '/',
    secure: Boolean(cookie.secure),
    httpOnly: Boolean(cookie.httpOnly)
  };

  if (Number.isFinite(cookie.expires) && cookie.expires > Date.now()) {
    result.expires = cookie.expires / 1000;
  }

  if (cookie.hostOnly) {
    result.url = `https://${cookie.domain}${cookie.path || '/'}`;
  } else {
    result.domain = `.${String(cookie.domain || '').replace(/^\./, '')}`;
  }

  if (cookie.sameSite && ['Strict', 'Lax', 'None'].includes(cookie.sameSite)) {
    result.sameSite = cookie.sameSite;
  }

  return result;
}

export function buildQureoLessonNavigationUrls(lectureUrl, contentId = '') {
  const lesson = new URL(lectureUrl);
  if (lesson.protocol !== 'https:' || lesson.origin !== COURSE_ORIGIN ||
      !lesson.pathname.startsWith('/chapter/') || !lesson.pathname.includes('/lecture/')) {
    throw new Error('Refusing to build navigation URLs for an unexpected QUREO lesson.');
  }

  const course = String(contentId || '').trim();
  if (!course) return { courseHomeUrl: null, lessonUrl: lesson.href };

  const home = new URL('/', COURSE_ORIGIN);
  home.searchParams.set('content_id', course);
  lesson.searchParams.set('content_id', course);
  return { courseHomeUrl: home.href, lessonUrl: lesson.href };
}

export function isQureoIframeTarget(targetInfo = {}) {
  if (targetInfo.type !== 'iframe') return false;
  try {
    const url = new URL(String(targetInfo.url || ''));
    return url.protocol === 'https:' &&
      (url.hostname === 'qureo.education' || url.hostname.endsWith('.qureo.education'));
  } catch {
    return false;
  }
}

export function buildRunCodeClickScript(prompt, talkId) {
  const phrase = String(prompt || '').split(/[.!?؟]/u)[0].trim() || String(prompt || '').trim();
  const script = String.raw`(() => {
    const normalize = value => String(value || '')
      .normalize('NFKC')
      .replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/gu, '')
      .replace(/[ًٌٍَُِّْـ]/gu, '')
      .replace(/\s+/gu, '')
      .toLocaleLowerCase('ar');
    const needle = normalize(__PROMPT__);
    const runLabels = [normalize('تشغيل الكود'), normalize('تشغيل'), normalize('run code'), normalize('execute')];
    const targetTalkId = __TALK_ID__;
    const roots = [document];

    for (let index = 0; index < roots.length && index < 40; index++) {
      const root = roots[index];
      for (const node of root.querySelectorAll('*')) {
        if (node.shadowRoot) roots.push(node.shadowRoot);
        if (node.tagName === 'IFRAME') {
          try {
            if (node.contentDocument) roots.push(node.contentDocument);
          } catch {
          }
        }
        if (roots.length >= 40) break;
      }
    }

    const elements = [];
    const seen = new Set();
    for (const root of roots) {
      for (const node of root.querySelectorAll('*')) {
        if (!seen.has(node)) {
          seen.add(node);
          elements.push(node);
        }
      }
    }

    const nodeText = node => String(node.innerText || node.textContent || '').replace(/\s+/gu, ' ').trim();
    const visible = node => {
      const rect = node.getBoundingClientRect?.();
      const style = node.ownerDocument?.defaultView?.getComputedStyle(node);
      return Boolean(rect && rect.width > 0 && rect.height > 0 &&
        style?.display !== 'none' && style?.visibility !== 'hidden');
    };
    const labelOf = node => normalize([
      node.innerText,
      node.textContent,
      node.getAttribute('aria-label'),
      node.getAttribute('title'),
      node.getAttribute('data-tooltip')
    ].filter(Boolean).join(' '));
    const isClickable = node =>
      node.tagName === 'BUTTON' || node.tagName === 'INPUT' ||
      node.getAttribute('role') === 'button' || node.hasAttribute('tabindex') ||
      node.hasAttribute('onclick') || node.hasAttribute('data-action');
    const hasClasses = (node, tokens) => tokens.every(token => node.classList?.contains(token));
    const directIdButtons = elements.filter(node =>
      node.matches?.('#code-exec') && visible(node) && isClickable(node)
    );
    const expectedButtonClasses = ['EyBp646g', 'ZNqls4I3', 'XmLR1VGG'];
    const knownButtons = directIdButtons.filter(node => {
      const label = labelOf(node);
      return runLabels.some(candidate => label.includes(candidate)) ||
        hasClasses(node, expectedButtonClasses);
    });
    const runButtons = elements.filter(node => {
      const label = labelOf(node);
      return visible(node) && label.length <= 100 &&
        runLabels.some(candidate => label.includes(candidate)) &&
        isClickable(node);
    });
    for (const button of knownButtons) {
      if (!runButtons.includes(button)) runButtons.push(button);
    }
    const exerciseCards = elements.filter(node =>
      hasClasses(node, ['mvZTpPcm', 'K5gnbTb6'])
    );

    const contains = (scope, node) => {
      let current = node;
      for (let depth = 0; current && depth < 32; depth++) {
        if (current === scope) return true;
        current = current.parentElement || current.getRootNode?.().host || null;
      }
      return false;
    };

    const talkIdFor = node => {
      let current = node;
      for (let depth = 0; current && depth < 16; depth++) {
        for (const key of ['data-talk-id', 'data-talkid', 'data-talk_id', 'id']) {
          if (String(current.getAttribute?.(key) || '') === targetTalkId) return targetTalkId;
        }
        current = current.parentElement || current.getRootNode?.().host || null;
      }
      return '';
    };

    const promptMatches = elements
      .filter(node => {
        const value = normalize(nodeText(node));
        return visible(node) && needle && value.includes(needle) && value.length <= 1800;
      })
      .sort((a, b) => normalize(nodeText(a)).length - normalize(nodeText(b)).length);

    let target = null;
    let matchedPrompt = null;
    for (const match of promptMatches) {
      let scope = match;
      for (let depth = 0; scope && depth < 16; depth++) {
        const controls = runButtons.filter(button => contains(scope, button));
        if (controls.length === 1) {
          target = controls[0];
          matchedPrompt = match;
          break;
        }
        if (controls.length > 1) {
          const scoped = controls.filter(button => talkIdFor(button) === targetTalkId);
          if (scoped.length === 1) {
            target = scoped[0];
            matchedPrompt = match;
          }
          break;
        }
        scope = scope.parentElement || scope.getRootNode?.().host || null;
      }
      if (target) break;
    }

    if (!target && knownButtons.length === 1 && exerciseCards.length <= 1) {
      target = knownButtons[0];
      matchedPrompt = promptMatches.length === 1 ? promptMatches[0] : null;
    }

    if (!target) {
      return {
        ok: false,
        reason: promptMatches.length
          ? 'The target exercise was visible, but its Run code button was missing or ambiguous.'
          : 'The target exercise prompt and exact Run code control were not found in the lesson page.',
        promptMatches: promptMatches.length,
        runButtonCount: runButtons.length,
        runButtonLabels: runButtons.slice(0, 8).map(nodeText),
        exactIdCount: directIdButtons.length,
        exactIdButtons: directIdButtons.slice(0, 5).map(node => ({
          label: labelOf(node).slice(0, 80),
          className: String(node.className || '').slice(0, 160)
        })),
        exerciseCardCount: exerciseCards.length
      };
    }

    target.scrollIntoView({ block: 'center', inline: 'center' });
    target.click();
    return {
      ok: true,
      talkId: targetTalkId,
      buttonId: target.id || '',
      buttonLabel: nodeText(target).slice(0, 80),
      matchedPrompt: matchedPrompt ? nodeText(matchedPrompt).slice(0, 180) : ''
    };
  })()`;
  return script
    .replace('__PROMPT__', JSON.stringify(phrase))
    .replace('__TALK_ID__', JSON.stringify(String(talkId || '')));
}

export function buildRunCodeReadinessScript(prompt) {
  const phrase = String(prompt || '').split(/[.!?؟]/u)[0].trim() || String(prompt || '').trim();
  const script = String.raw`(() => {
    const normalize = value => String(value || '')
      .normalize('NFKC')
      .replace(/[\\u200b-\\u200f\\u202a-\\u202e\\u2066-\\u2069\\ufeff]/gu, '')
      .replace(/[ًٌٍَُِّْـ]/gu, '')
      .replace(/\\s+/gu, '')
      .toLocaleLowerCase('ar');
    const needle = normalize(__PROMPT__);
    const runLabels = [
      normalize('تشغيل الكود'),
      normalize('تشغيل'),
      normalize('run code'),
      normalize('execute')
    ];
    const visible = node => {
      const rect = node.getBoundingClientRect?.();
      const style = node.ownerDocument?.defaultView?.getComputedStyle(node);
      return Boolean(rect && rect.width > 0 && rect.height > 0 &&
        style?.display !== 'none' && style?.visibility !== 'hidden');
    };
    const promptVisible = Boolean(needle &&
      normalize(document.body?.innerText || '').includes(needle));
    const runButtonVisible = [...document.querySelectorAll(
      '#code-exec,button,[role="button"],[tabindex],[onclick],[data-action]'
    )].some(node => {
      if (!visible(node)) return false;
      const label = normalize([
        node.innerText,
        node.textContent,
        node.getAttribute('aria-label'),
        node.getAttribute('title'),
        node.getAttribute('data-tooltip')
      ].filter(Boolean).join(' '));
      return runLabels.some(candidate => label.includes(candidate));
    });
    const frameReady = [...document.querySelectorAll('iframe')].some(frame => {
      if (!visible(frame)) return false;
      try {
        const url = new URL(frame.getAttribute('src') || frame.src, location.href);
        return url.protocol === 'https:' &&
          (url.hostname === 'qureo.education' || url.hostname.endsWith('.qureo.education'));
      } catch {
        return false;
      }
    });
    return { ready: promptVisible && runButtonVisible, frameReady, promptVisible, runButtonVisible };
  })()`;
  return script.replace('__PROMPT__', JSON.stringify(phrase));
}

export function buildLectureCompletionScript(lessonId) {
  const id = encodeURIComponent(String(lessonId));
  return `(async () => {
    const headers = { Accept: '*/*', 'Content-Type': 'application/json' };
    const started = await fetch('/api/study/students/lectures/${id}', {
      method: 'PUT',
      credentials: 'include',
      headers
    });
    const startBody = (await started.text()).slice(0, 500);
    if (!started.ok && started.status !== 400 && started.status !== 409) {
      return {
        stage: 'start',
        status: started.status,
        ok: false,
        body: startBody
      };
    }

    const response = await fetch('/api/study/students/lectures/${id}/complete', {
      method: 'PUT',
      credentials: 'include',
      headers
    });
    return {
      stage: 'complete',
      status: response.status,
      ok: response.ok,
      body: (await response.text()).slice(0, 500)
    };
  })()`;
}

function findChromeExecutable() {
  const candidates = [
    process.env.QUREO_CHROME_PATH,
    process.env.CHROME_PATH,
    path.join(process.env.PROGRAMFILES || 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(process.env.PROGRAMFILES || 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe')
  ].filter(Boolean);

  return candidates.find(candidate => fs.existsSync(candidate)) || null;
}

class CdpConnection {
  constructor(socket) {
    this.socket = socket;
    this.nextId = 0;
    this.pending = new Map();
    this.listeners = new Map();

    socket.addEventListener('message', event => {
      let message;
      try {
        message = JSON.parse(String(event.data));
      } catch {
        return;
      }

      if (message.id !== undefined) {
        const pending = this.pending.get(message.id);
        if (!pending) return;
        this.pending.delete(message.id);
        clearTimeout(pending.timer);
        if (message.error) pending.reject(new Error(message.error.message || 'Chrome DevTools Protocol error.'));
        else pending.resolve(message.result || {});
        return;
      }

      if (message.method) {
        for (const listener of this.listeners.get(message.method) || []) {
          if (listener.sessionId && listener.sessionId !== message.sessionId) continue;
          try {
            listener.callback(message.params || {});
          } catch {
          }
        }
      }
    });

    socket.addEventListener('close', () => {
      for (const pending of this.pending.values()) {
        clearTimeout(pending.timer);
        pending.reject(new Error('Chrome closed the DevTools connection.'));
      }
      this.pending.clear();
    });

    socket.addEventListener('error', () => {
      for (const pending of this.pending.values()) {
        clearTimeout(pending.timer);
        pending.reject(new Error('Chrome DevTools connection failed.'));
      }
      this.pending.clear();
    });
  }

  static async connect(url) {
    const socket = new WebSocket(url);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out connecting to Chrome.')), 10000);
      socket.addEventListener('open', () => {
        clearTimeout(timer);
        resolve();
      }, { once: true });
      socket.addEventListener('error', () => {
        clearTimeout(timer);
        reject(new Error('Could not connect to Chrome DevTools.'));
      }, { once: true });
    });
    return new CdpConnection(socket);
  }

  send(method, params = {}, sessionId, timeoutMs = 15000) {
    if (this.socket.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('Chrome DevTools connection is closed.'));
    }

    const id = ++this.nextId;
    const message = { id, method, params };
    if (sessionId) message.sessionId = sessionId;

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Chrome command timed out: ${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.socket.send(JSON.stringify(message));
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error);
      }
    });
  }

  on(method, callback, sessionId) {
    const listeners = this.listeners.get(method) || new Set();
    const entry = { callback, sessionId };
    listeners.add(entry);
    this.listeners.set(method, listeners);
    return () => {
      listeners.delete(entry);
      if (!listeners.size) this.listeners.delete(method);
    };
  }

  waitForEvent(method, sessionId, timeoutMs = 30000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        unsubscribe();
        reject(new Error(`Timed out waiting for Chrome event: ${method}`));
      }, timeoutMs);
      const unsubscribe = this.on(method, params => {
        clearTimeout(timer);
        unsubscribe();
        resolve(params);
      }, sessionId);
    });
  }

  close() {
    try {
      this.socket.close();
    } catch {
    }
  }
}

async function waitForDevTools(profileDir, child, getStartupError) {
  const activePortFile = path.join(profileDir, 'DevToolsActivePort');
  const deadline = Date.now() + 20000;
  let exitedAt = null;

  while (Date.now() < deadline) {
    if (child.exitCode !== null && exitedAt === null) exitedAt = Date.now();

    if (fs.existsSync(activePortFile)) {
      const [portText] = fs.readFileSync(activePortFile, 'utf8').trim().split(/\r?\n/);
      const port = Number(portText);
      if (Number.isInteger(port) && port > 0) {
        try {
          const response = await fetch(`http://127.0.0.1:${port}/json/version`);
          if (response.ok) {
            const details = await response.json();
            if (details.webSocketDebuggerUrl) return details.webSocketDebuggerUrl;
          }
        } catch {
        }
      }
    }

    if (exitedAt !== null && Date.now() - exitedAt >= 2000) {
      throw new Error(getStartupError());
    }

    await sleep(100);
  }

  throw new Error(getStartupError('Chrome did not expose its local automation interface within 20 seconds.'));
}

export async function waitForApiIdle({
  inFlightApi,
  getLastApiActivity,
  quietWindowMs = 650,
  timeoutMs = 15000,
  pollIntervalMs = 100,
  now = Date.now,
  sleepImpl = sleep
}) {
  const startedAt = now();
  while (now() - startedAt < timeoutMs) {
    const currentTime = now();
    const inFlightCount = inFlightApi.size;
    const quietForMs = currentTime - getLastApiActivity();
    if (inFlightCount === 0 && quietForMs >= quietWindowMs) return true;

    const remainingTimeoutMs = timeoutMs - (currentTime - startedAt);
    const remainingQuietMs = inFlightCount === 0
      ? Math.max(1, quietWindowMs - quietForMs)
      : pollIntervalMs;
    await sleepImpl(Math.min(pollIntervalMs, remainingQuietMs, remainingTimeoutMs));
  }
  return false;
}

export class QureoLectureBrowser {
  constructor(client, { onProgress = () => {}, contentId = null } = {}) {
    this.client = client;
    this.onProgress = onProgress;
    this.contentId = String(contentId || '').trim();
    this.child = null;
    this.profileDir = null;
    this.cdp = null;
    this.sessionId = null;
    this.targetId = null;
    this.inFlightApi = new Set();
    this.lastApiActivity = Date.now();
    this.removeNetworkListeners = [];
    this.apiObservations = new Map();
    this.started = false;
    this.closed = false;
  }

  async start() {
    if (this.started) return;
    if (process.platform !== 'win32') {
      throw new Error('Automatic lesson initialization currently requires Chrome or Edge on Windows.');
    }

    const cookies = this.client?.jar?.cookies || [];
    const hasCourseSession = this.client?.jar?.header?.(`${COURSE_ORIGIN}/chapter/`) || '';
    if (!cookies.length || !hasCourseSession) {
      throw new Error('No active QUREO browser session is available. Run qureo login and try again.');
    }

    const executable = findChromeExecutable();
    if (!executable) {
      throw new Error('Chrome or Edge was not found. Install Chrome or set QUREO_CHROME_PATH to its executable.');
    }

    this.profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qureo-lecture-'));
    const args = [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--disable-sync',
      '--metrics-recording-only',
      '--mute-audio',
      '--remote-debugging-port=0',
      '--remote-allow-origins=*',
      `--user-data-dir=${this.profileDir}`,
      'about:blank'
    ];

    this.child = spawn(executable, args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
    let stderr = '';
    this.child.stderr?.setEncoding('utf8');
    this.child.stderr?.on('data', chunk => {
      stderr = (stderr + chunk).slice(-6000);
    });
    let exitDetails = null;
    this.child.once('exit', (code, signal) => {
      exitDetails = { code, signal };
    });
    const getStartupError = fallback => {
      const exit = exitDetails
        ? `Chrome exited with code ${exitDetails.code ?? 'unknown'}${exitDetails.signal ? ` (signal ${exitDetails.signal})` : ''}.`
        : fallback || 'Chrome did not start its automation interface.';
      const diagnostic = stderr.trim();
      return [`Executable: ${executable}`, exit, diagnostic].filter(Boolean).join(' Chrome output: ');
    };
    const childError = new Promise((_, reject) => {
      this.child.once('error', reject);
    });

    try {
      const debuggerUrl = await Promise.race([
        waitForDevTools(this.profileDir, this.child, getStartupError),
        childError
      ]);
      this.cdp = await CdpConnection.connect(debuggerUrl);

      const target = await this.cdp.send('Target.createTarget', { url: 'about:blank' });
      this.targetId = target.targetId;
      const attached = await this.cdp.send('Target.attachToTarget', {
        targetId: this.targetId,
        flatten: true
      });
      this.sessionId = attached.sessionId;

      await Promise.all([
        this.cdp.send('Page.enable', {}, this.sessionId),
        this.cdp.send('Runtime.enable', {}, this.sessionId),
        this.cdp.send('Network.enable', {}, this.sessionId)
      ]);
      await Promise.all([
        this.cdp.send('Network.setUserAgentOverride', {
          userAgent: USER_AGENT,
          acceptLanguage: 'ar,en-US;q=0.9,en;q=0.8',
          platform: 'Windows'
        }, this.sessionId),
        this.cdp.send('Network.setCookies', {
          cookies: cookies.map(toCdpCookie)
        }, this.sessionId)
      ]);

      this.trackApiActivity();
      this.started = true;
    } catch (error) {
      await this.close();
      throw new Error(`Could not prepare the hidden QUREO browser: ${error.message}`);
    }
  }

  trackApiActivity() {
    const onRequest = params => {
      try {
        const url = new URL(params.request.url);
        if (url.origin !== COURSE_ORIGIN ||
            (!url.pathname.startsWith('/api/') && url.pathname !== '/oauth2/userinfo')) return;
        this.inFlightApi.add(params.requestId);
        this.apiObservations.set(params.requestId, {
          path: url.pathname,
          method: String(params.request.method || 'GET').toUpperCase(),
          status: null,
          mimeType: '',
          finished: false
        });
        this.lastApiActivity = Date.now();
      } catch {
      }
    };
    const onResponse = params => {
      const observation = this.apiObservations.get(params.requestId);
      if (!observation) return;
      observation.status = Number(params.response?.status ?? 0);
      observation.mimeType = String(params.response?.mimeType || '');
      this.lastApiActivity = Date.now();
    };
    const onFinished = params => {
      const observation = this.apiObservations.get(params.requestId);
      if (observation) observation.finished = true;
      if (this.inFlightApi.delete(params.requestId)) this.lastApiActivity = Date.now();
    };

    this.removeNetworkListeners.push(
      this.cdp.on('Network.requestWillBeSent', onRequest, this.sessionId),
      this.cdp.on('Network.responseReceived', onResponse, this.sessionId),
      this.cdp.on('Network.loadingFinished', onFinished, this.sessionId),
      this.cdp.on('Network.loadingFailed', onFinished, this.sessionId)
    );
  }

  async waitForApiIdle(quietWindowMs = 650, timeoutMs = 15000) {
    return waitForApiIdle({
      inFlightApi: this.inFlightApi,
      getLastApiActivity: () => this.lastApiActivity,
      quietWindowMs,
      timeoutMs
    });
  }

  async evaluate(expression) {
    const result = await this.cdp.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true
    }, this.sessionId, 30000);
    if (result.exceptionDetails) {
      const message = result.exceptionDetails.exception?.description ||
        result.exceptionDetails.text ||
        'A page-side operation failed.';
      throw new Error(message);
    }
    return result.result?.value;
  }

  async navigateToLesson(lessonId, lectureUrl) {
    const { courseHomeUrl, lessonUrl } = buildQureoLessonNavigationUrls(lectureUrl, this.contentId);

    if (courseHomeUrl) {
      this.onProgress('  lesson ' + lessonId + ': initializing QUREO course context');
      const homeLoaded = this.cdp.waitForEvent('Page.loadEventFired', this.sessionId, 30000);
      const homeNavigation = await this.cdp.send('Page.navigate', { url: courseHomeUrl }, this.sessionId);
      if (homeNavigation.errorText) {
        throw new Error('QUREO course initialization failed: ' + homeNavigation.errorText);
      }
      await homeLoaded;
      this.lastApiActivity = Date.now();
      const homeIdle = await this.waitForApiIdle(900, 18000);
      if (!homeIdle) {
        this.onProgress('  lesson ' + lessonId + ': course context requests did not fully settle');
      }
      await sleep(400);
    }

    const loaded = this.cdp.waitForEvent('Page.loadEventFired', this.sessionId, 30000);
    const navigation = await this.cdp.send('Page.navigate', { url: lessonUrl }, this.sessionId);
    if (navigation.errorText) throw new Error('QUREO lesson navigation failed: ' + navigation.errorText);
    await loaded;
    this.lastApiActivity = Date.now();
    return { courseHomeUrl, lessonUrl };
  }

  async inspectLecture(lessonId, lectureUrl) {
    await this.start();

    const parsed = new URL(lectureUrl);
    if (parsed.origin !== COURSE_ORIGIN || !parsed.pathname.startsWith('/chapter/') || !parsed.pathname.includes('/lecture/')) {
      throw new Error('Refusing to inspect an unexpected QUREO lesson URL.');
    }

    this.inFlightApi.clear();
    this.apiObservations.clear();
    this.lastApiActivity = Date.now();
    let blockedMutationCount = 0;
    const onPausedRequest = params => {
      const method = String(params.request?.method || 'GET').toUpperCase();
      if (method === 'GET' || method === 'HEAD') {
        this.cdp.send('Fetch.continueRequest', { requestId: params.requestId }, this.sessionId).catch(() => {});
      } else {
        blockedMutationCount++;
        this.cdp.send('Fetch.failRequest', { requestId: params.requestId, errorReason: 'BlockedByClient' }, this.sessionId).catch(() => {});
      }
    };
    const removePauseListener = this.cdp.on('Fetch.requestPaused', onPausedRequest, this.sessionId);

    try {
      await this.cdp.send('Fetch.enable', {
        patterns: [{ urlPattern: COURSE_ORIGIN + '/*', requestStage: 'Request' }]
      }, this.sessionId);

      this.onProgress(`  lesson ${lessonId}: opening the live lesson in read-only audit mode`);
      await this.navigateToLesson(lessonId, parsed.href);
      const pageIdle = await this.waitForApiIdle(900, 18000);
      if (!pageIdle) {
        this.onProgress(`  lesson ${lessonId}: page API requests did not fully settle; exercise state may remain unverified`);
      }

      const page = await this.evaluate(`(() => {
        const clean = value => String(value || '')
          .replaceAll(String.fromCharCode(10), ' ')
          .replaceAll(String.fromCharCode(13), ' ')
          .replaceAll(String.fromCharCode(9), ' ')
          .split(' ').filter(Boolean).join(' ').trim().slice(0, 180);
        const roots = [document];
        for (let index = 0; index < roots.length && index < 40; index++) {
          const root = roots[index];
          for (const node of root.querySelectorAll('*')) {
            if (node.shadowRoot) roots.push(node.shadowRoot);
            if (node.tagName === 'IFRAME') {
              try {
                if (node.contentDocument) roots.push(node.contentDocument);
              } catch {
              }
            }
            if (roots.length >= 40) break;
          }
        }
        const queryAll = selector => [...new Set(roots.flatMap(root => [...root.querySelectorAll(selector)]))];
        const nodes = queryAll(
          'textarea,input,[contenteditable="true"],[role="textbox"],.monaco-editor,.CodeMirror,.cm-editor,[data-language]'
        );
        const editors = nodes.map(node => ({
          tag: node.tagName.toLowerCase(),
          type: clean(node.getAttribute('type')),
          role: clean(node.getAttribute('role')),
          label: clean(node.getAttribute('aria-label') || node.getAttribute('placeholder') || node.getAttribute('name')),
          className: clean(typeof node.className === 'string' ? node.className : ''),
          language: clean(node.getAttribute('data-language') || node.getAttribute('data-mode') || node.getAttribute('lang')),
          name: clean(node.getAttribute('name')),
          contextUrl: clean((node.ownerDocument?.defaultView?.location?.href) || location.href),
          hasValue: typeof node.value === 'string' ? node.value.trim().length > 0 : Boolean(node.textContent?.trim()),
          valueLength: typeof node.value === 'string' ? node.value.length : (node.textContent || '').trim().length
        }));
        const buttons = queryAll('button,[role="button"]')
          .map(node => clean(node.innerText || node.getAttribute('aria-label') || node.getAttribute('title')))
          .filter(Boolean).slice(0, 80);
        const headings = queryAll('h1,h2,h3,[role="heading"]')
          .map(node => clean(node.innerText || node.textContent)).filter(Boolean).slice(0, 60);
        const body = clean(document.body?.innerText || '').slice(0, 12000);
        const controls = (body + ' ' + buttons.join(' ')).toLowerCase();
        return {
          href: location.href,
          title: document.title,
          readyState: document.readyState,
          headings,
          buttons,
          editors,
          visibleTextLength: body.length,
          hasRunControl: ['run', 'execute', 'تشغيل', 'تنفيذ'].some(word => controls.includes(word)),
          hasSubmitControl: ['submit', 'check', 'done', 'إرسال', 'تحقق', 'تم'].some(word => controls.includes(word))
        };
      })()`);

      if (!page?.href?.startsWith(COURSE_ORIGIN + '/chapter/')) {
        throw new Error('The hidden browser was redirected away from the QUREO lesson. Run qureo login to refresh the session.');
      }

      page.codeEditors = (Array.isArray(page.editors) ? page.editors : [])
        .filter(isCodeEditorDescriptor);
      page.editorCount = page.codeEditors.length;
      page.hasCodeEditor = page.editorCount > 0;
      page.codeEditorLanguages = [...new Set(page.codeEditors
        .map(editor => String(editor.language || '').trim().toLowerCase())
        .filter(Boolean))];

      const apiResponses = [];
      for (const [requestId, observation] of this.apiObservations) {
        if (observation.method !== 'GET' || !observation.finished ||
            observation.status === null || observation.status < 200 || observation.status >= 400 ||
            !observation.mimeType.toLowerCase().includes('json')) continue;
        if (apiResponses.length >= 100) break;
        try {
          const result = await this.cdp.send('Network.getResponseBody', { requestId }, this.sessionId, 5000);
          const body = result.base64Encoded
            ? Buffer.from(result.body, 'base64').toString('utf8')
            : result.body;
          if (typeof body !== 'string' || body.length > 1024 * 1024) continue;
          apiResponses.push({ path: observation.path, status: observation.status, payload: JSON.parse(body) });
        } catch {
        }
      }

      const apiRequests = [...this.apiObservations.values()].slice(0, 100).map(observation => ({
        path: observation.path,
        method: observation.method,
        status: observation.status,
        mimeType: observation.mimeType,
        finished: observation.finished
      }));

      return { page, apiResponses, apiRequests, apiRequestCount: this.apiObservations.size, pageIdle, blockedMutationCount };
    } finally {
      await this.cdp.send('Fetch.disable', {}, this.sessionId).catch(() => {});
      removePauseListener();
    }
  }

  async runCodeExercise(lessonId, lectureUrl, { talkId, prompt } = {}) {
    await this.start();

    const parsed = new URL(lectureUrl);
    if (parsed.origin !== COURSE_ORIGIN ||
        !parsed.pathname.startsWith('/chapter/') ||
        !parsed.pathname.endsWith('/lecture/' + String(lessonId))) {
      throw new Error('Refusing to run code for an unexpected QUREO lesson URL.');
    }
    if (!String(talkId || '').trim() || !String(prompt || '').trim()) {
      throw new Error('A QUREO talk ID and its exact prompt are required to locate the Run code control.');
    }

    this.inFlightApi.clear();
    this.apiObservations.clear();
    this.lastApiActivity = Date.now();

    this.onProgress('  lesson ' + lessonId + ': opening the exact exercise in a hidden browser');
    const browserErrors = [];
    const failedResources = [];
    const apiResponses = [];
    const cleanDiagnosticUrl = value => {
      try {
        const url = new URL(value);
        return url.origin + url.pathname;
      } catch {
        return String(value || '').slice(0, 240);
      }
    };
    const pushDiagnostic = (list, value) => {
      if (list.length < 30) list.push(value);
    };
    const removeDiagnostics = [
      this.cdp.on('Runtime.exceptionThrown', params => {
        const details = params.exceptionDetails || {};
        pushDiagnostic(browserErrors, {
          kind: 'exception',
          text: String(details.text || '').slice(0, 300),
          description: String(details.exception?.description || '').slice(0, 500),
          url: cleanDiagnosticUrl(details.url),
          line: details.lineNumber
        });
      }, this.sessionId),
      this.cdp.on('Runtime.consoleAPICalled', params => {
        if (params.type !== 'error') return;
        pushDiagnostic(browserErrors, {
          kind: 'console',
          text: (params.args || []).map(arg => String(arg.value ?? arg.description ?? '')).join(' ').slice(0, 500)
        });
      }, this.sessionId),
      this.cdp.on('Log.entryAdded', params => {
        const entry = params.entry || {};
        if (!['error', 'warning'].includes(entry.level)) return;
        pushDiagnostic(browserErrors, {
          kind: 'log',
          level: entry.level,
          text: String(entry.text || '').slice(0, 500),
          url: cleanDiagnosticUrl(entry.url)
        });
      }, this.sessionId),
      this.cdp.on('Network.loadingFailed', params => {
        pushDiagnostic(failedResources, {
          url: cleanDiagnosticUrl(this.apiObservations.get(params.requestId)?.path || ''),
          error: String(params.errorText || '').slice(0, 240),
          type: String(params.type || '')
        });
      }, this.sessionId),
      this.cdp.on('Network.responseReceived', params => {
        const response = params.response || {};
        let responseUrl;
        try {
          responseUrl = new URL(response.url);
        } catch {
          return;
        }
        if (responseUrl.origin !== COURSE_ORIGIN ||
            (!responseUrl.pathname.startsWith('/api/') && responseUrl.pathname !== '/oauth2/userinfo')) return;
        pushDiagnostic(apiResponses, {
          url: cleanDiagnosticUrl(response.url),
          status: Number(response.status || 0),
          mimeType: String(response.mimeType || '').slice(0, 100)
        });
      }, this.sessionId)
    ];
    await this.cdp.send('Log.enable', {}, this.sessionId).catch(() => {});
    await this.navigateToLesson(lessonId, parsed.href);
    const pageIdle = await this.waitForApiIdle(900, 18000);
    const waitForExerciseUi = async () => {
      const readinessScript = buildRunCodeReadinessScript(prompt);
      const deadline = Date.now() + 15000;
      let state = null;
      while (Date.now() < deadline) {
        state = await this.evaluate(readinessScript);
        if (state?.ready || state?.frameReady) return state;
        await sleep(250);
      }
      return state || { ready: false, frameReady: false };
    };
    let readiness = await waitForExerciseUi();
    if (!readiness.ready && !readiness.frameReady) {
      this.onProgress('  lesson ' + lessonId + ': QUREO opened without rendering the target exercise; retrying lesson navigation once');
      await this.navigateToLesson(lessonId, parsed.href);
      await this.waitForApiIdle(900, 18000);
      readiness = await waitForExerciseUi();
    }
    const uiReady = Boolean(readiness.ready || readiness.frameReady);
    if (!uiReady) {
      this.onProgress('  lesson ' + lessonId + ': target prompt and Run code control did not render after retry; collecting page diagnostics');
    }
    const page = await this.evaluate(`(() => ({
      href: location.href,
      title: document.title,
      readyState: document.readyState
    }))()`);
    if (!page?.href?.startsWith(COURSE_ORIGIN + '/chapter/')) {
      throw new Error('The hidden browser was redirected away from QUREO. Run qureo login to refresh the session.');
    }

    const previousRequests = new Set(this.apiObservations.keys());
    const clickScript = buildRunCodeClickScript(prompt, talkId);
    let click = await this.evaluate(clickScript);
    let clickedFrameUrl = null;
    const frameDiagnostics = [];
    const frameSessions = [];

    if (!click?.ok) {
      await this.cdp.send('Target.setDiscoverTargets', { discover: true }).catch(() => {});
      const discovered = await this.cdp.send('Target.getTargets').catch(() => ({ targetInfos: [] }));
      const targets = (Array.isArray(discovered.targetInfos) ? discovered.targetInfos : [])
        .filter(isQureoIframeTarget)
        .slice(0, 20);

      for (const targetInfo of targets) {
        let sessionId = null;
        const observations = new Map();
        const inFlight = new Set();
        let lastActivity = Date.now();
        const cleanup = [];
        try {
          const attached = await this.cdp.send('Target.attachToTarget', {
            targetId: targetInfo.targetId,
            flatten: true
          });
          sessionId = attached.sessionId;
          await Promise.all([
            this.cdp.send('Runtime.enable', {}, sessionId),
            this.cdp.send('Network.enable', {}, sessionId)
          ]);

          cleanup.push(
            this.cdp.on('Network.requestWillBeSent', params => {
              try {
                const url = new URL(params.request.url);
                if (url.protocol !== 'https:' ||
                    !(url.hostname === 'qureo.education' || url.hostname.endsWith('.qureo.education')) ||
                    !url.pathname.includes('/api/')) return;
                observations.set(params.requestId, {
                  method: String(params.request.method || 'GET').toUpperCase(),
                  path: url.pathname,
                  status: null,
                  finished: false
                });
                if (!['GET', 'HEAD'].includes(String(params.request.method || 'GET').toUpperCase())) {
                  inFlight.add(params.requestId);
                }
                lastActivity = Date.now();
              } catch {
              }
            }, sessionId),
            this.cdp.on('Network.responseReceived', params => {
              const observation = observations.get(params.requestId);
              if (!observation) return;
              observation.status = Number(params.response?.status ?? 0);
              lastActivity = Date.now();
            }, sessionId),
            this.cdp.on('Network.loadingFinished', params => {
              const observation = observations.get(params.requestId);
              if (observation) observation.finished = true;
              if (inFlight.delete(params.requestId)) lastActivity = Date.now();
            }, sessionId),
            this.cdp.on('Network.loadingFailed', params => {
              const observation = observations.get(params.requestId);
              if (observation) observation.finished = true;
              if (inFlight.delete(params.requestId)) lastActivity = Date.now();
            }, sessionId)
          );

          const evaluated = await this.cdp.send('Runtime.evaluate', {
            expression: clickScript,
            awaitPromise: true,
            returnByValue: true,
            userGesture: true
          }, sessionId, 30000);
          if (evaluated.exceptionDetails) {
            throw new Error(
              evaluated.exceptionDetails.exception?.description ||
              evaluated.exceptionDetails.text ||
              'The QUREO iframe script failed.'
            );
          }
          click = evaluated.result?.value || { ok: false, reason: 'The iframe returned no result.' };
          frameDiagnostics.push({
            url: String(targetInfo.url || '').slice(0, 240),
            title: String(targetInfo.title || '').slice(0, 120),
            reason: click.reason || null,
            promptMatches: Number(click.promptMatches || 0),
            runButtonCount: Number(click.runButtonCount || 0),
            runButtonLabels: click.runButtonLabels || [],
            exactIdCount: Number(click.exactIdCount || 0),
            exerciseCardCount: Number(click.exerciseCardCount || 0)
          });

          if (click.ok) {
            clickedFrameUrl = targetInfo.url || null;
            frameSessions.push({ sessionId, observations, inFlight, cleanup, getLastActivity: () => lastActivity });
            break;
          }
        } catch (error) {
          frameDiagnostics.push({
            url: String(targetInfo.url || '').slice(0, 240),
            error: String(error.message || error).slice(0, 240)
          });
        }

        for (const remove of cleanup) remove();
        if (sessionId) {
          await this.cdp.send('Target.detachFromTarget', { sessionId }).catch(() => {});
        }
      }
    }

    if (!click?.ok) {
      const pageDetails = await this.evaluate(`(() => {
        const clean = value => String(value || '').replace(/\\s+/gu, ' ').trim().slice(0, 220);
        return {
          href: location.href,
          title: document.title,
          readyState: document.readyState,
          text: clean(document.body?.innerText).slice(0, 900),
          htmlLength: document.documentElement?.outerHTML?.length || 0,
          bodyHtmlLength: document.body?.innerHTML?.length || 0,
          scriptCount: document.scripts.length,
          scriptSources: [...document.scripts].map(script => clean(script.src || 'inline script')).slice(0, 12),
          recentResources: performance.getEntriesByType('resource').slice(-16).map(resource => ({
            url: clean(resource.name),
            type: clean(resource.initiatorType),
            durationMs: Math.round(resource.duration)
          })),
          exactRunButtons: [...document.querySelectorAll('#code-exec')].slice(0, 8).map(button => ({
            label: clean(button.innerText || button.getAttribute('aria-label') || button.title),
            className: clean(button.className),
            visible: Boolean(button.getBoundingClientRect().width && button.getBoundingClientRect().height)
          })),
          exerciseCardCount: document.querySelectorAll('.mvZTpPcm.K5gnbTb6').length,
          bodyClasses: clean(document.body?.className),
          bodyChildren: [...(document.body?.children || [])].slice(0, 20).map(node => ({
            tag: node.tagName,
            id: clean(node.id),
            className: clean(typeof node.className === 'string' ? node.className : ''),
            text: clean(node.innerText || node.textContent).slice(0, 160)
          })),
          iframes: [...document.querySelectorAll('iframe')].slice(0, 12).map(frame => ({
            src: clean(frame.src),
            title: clean(frame.title),
            width: Math.round(frame.getBoundingClientRect().width),
            height: Math.round(frame.getBoundingClientRect().height)
          }))
        };
      })()`).catch(() => null);
      for (const remove of removeDiagnostics) remove();
      const frameSummary = frameDiagnostics.slice(0, 8).map(frame =>
        frame.url + ': ' + (frame.error || frame.reason || 'no matching control') +
        ' [' + Number(frame.promptMatches || 0) + ' prompt, ' +
        Number(frame.runButtonCount || 0) + ' button, ' +
        Number(frame.exactIdCount || 0) + ' #code-exec]'
      ).join(' | ');
      throw new Error(
        'Could not safely locate the Run code button for exercise ' + talkId + ': ' +
        String(click?.reason || 'unknown page structure') +
        ' (' + Number(click?.promptMatches || 0) + ' main-frame prompt match(es), ' +
        Number(click?.runButtonCount || 0) + ' main-frame Run code control(s)).' +
        (frameSummary ? ' QUREO iframe scan: ' + frameSummary : ' No QUREO iframe targets were available.') +
        ' Browser errors: ' + JSON.stringify(browserErrors) +
        ' Failed resources: ' + JSON.stringify(failedResources) +
        ' API responses: ' + JSON.stringify(apiResponses) +
        ' Page: ' + JSON.stringify(pageDetails)
      );
    }

    for (const remove of removeDiagnostics) remove();
    this.onProgress('  exercise ' + talkId + ': clicked ' + (click.buttonLabel || 'Run code') +
      (clickedFrameUrl ? ' inside QUREO iframe ' + clickedFrameUrl : ' in the lesson page'));

    const startedAt = Date.now();
    while (Date.now() - startedAt < 30000) {
      const frameBusy = frameSessions.some(frame => frame.inFlight.size > 0);
      const frameQuiet = frameSessions.every(frame =>
        frame.inFlight.size === 0 && Date.now() - frame.getLastActivity() >= 900
      );
      if (!frameBusy && frameQuiet && this.inFlightApi.size === 0 &&
          Date.now() - this.lastApiActivity >= 900) break;
      await sleep(100);
    }
    await sleep(300);

    const writes = [...this.apiObservations.entries()]
      .filter(([requestId, observation]) =>
        !previousRequests.has(requestId) &&
        observation.method !== 'GET' &&
        observation.method !== 'HEAD'
      )
      .map(([, observation]) => ({
        method: observation.method,
        path: observation.path,
        status: observation.status,
        finished: observation.finished
      }));

    for (const frame of frameSessions) {
      for (const observation of frame.observations.values()) {
        if (observation.method === 'GET' || observation.method === 'HEAD') continue;
        writes.push({
          method: observation.method,
          path: observation.path,
          status: observation.status,
          finished: observation.finished
        });
      }
      for (const remove of frame.cleanup) remove();
      await this.cdp.send('Target.detachFromTarget', { sessionId: frame.sessionId }).catch(() => {});
    }

    const successfulWrites = writes.filter(item =>
      Number.isInteger(item.status) && item.status >= 200 && item.status < 300
    );

    return {
      clicked: true,
      buttonLabel: click.buttonLabel,
      matchedPrompt: click.matchedPrompt,
      frameUrl: clickedFrameUrl,
      pageIdle,
      writes,
      successfulWrites
    };
  }


  async completeLecture(lessonId, lectureUrl) {
    await this.start();

    const parsed = new URL(lectureUrl);
    if (parsed.origin !== COURSE_ORIGIN || !parsed.pathname.includes(`/lecture/${lessonId}`)) {
      throw new Error('Refusing to open an unexpected QUREO lesson URL.');
    }

    this.onProgress(`  lesson ${lessonId}: opening the lesson in a hidden Chrome session to initialize QUREO`);
    await this.navigateToLesson(lessonId, parsed.href);
    const pageIdle = await this.waitForApiIdle();
    if (!pageIdle) {
      this.onProgress(`  lesson ${lessonId}: page API activity did not fully settle; continuing with bounded completion checks`);
    }

    const page = await this.evaluate(`({
      href: location.href,
      title: document.title,
      readyState: document.readyState,
      text: (document.body?.innerText || '').slice(0, 500)
    })`);

    if (!page?.href?.startsWith(COURSE_ORIGIN + '/chapter/')) {
      throw new Error('The hidden browser was redirected away from the QUREO lesson. Run qureo login to refresh the session.');
    }

    for (let attempt = 0; attempt <= 4; attempt++) {
      this.onProgress(attempt === 0
        ? `  lesson ${lessonId}: QUREO page initialized; submitting completion request`
        : `  lesson ${lessonId}: completion is still unavailable; retry ${attempt}/4 after page initialization`
      );
      const result = await this.evaluate(buildLectureCompletionScript(lessonId));
      if (!result || !Number.isInteger(result.status)) {
        throw new Error('The hidden browser did not return a valid lesson completion response.');
      }
      if (result.ok || result.status === 400 || result.status === 409 || result.status !== 404 || attempt === 4) {
        return result;
      }
      await this.waitForApiIdle(800, 4000);
    }
    throw new Error('The hidden browser exhausted its lesson completion attempts.');
  }

  async close() {
    if (this.closed) return;
    this.closed = true;

    for (const remove of this.removeNetworkListeners) remove();
    this.removeNetworkListeners = [];

    if (this.cdp) {
      await this.cdp.send('Browser.close', {}, undefined, 3000).catch(() => {});
      this.cdp.close();
      this.cdp = null;
    }

    if (this.child && this.child.exitCode === null) {
      await Promise.race([
        new Promise(resolve => this.child.once('exit', resolve)),
        sleep(3000)
      ]);
      if (this.child.exitCode === null && process.platform === 'win32' && this.child.pid) {
        await new Promise(resolve => {
          const killer = spawn('taskkill.exe', ['/PID', String(this.child.pid), '/T', '/F'], {
            stdio: 'ignore',
            windowsHide: true
          });
          killer.once('exit', resolve);
          killer.once('error', resolve);
        });
      }
    }

    if (this.profileDir) {
      try {
        fs.rmSync(this.profileDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
      } catch {
      }
      this.profileDir = null;
    }
  }
}
