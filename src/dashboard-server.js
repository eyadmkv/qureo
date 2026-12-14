import fs from 'node:fs';
import path from 'node:path';
import { createServer } from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getStats, listApiCourses, listApiChapters } from './db.js';
import { DATA_DIR, SESSION_PATH } from './paths.js';
import { QureoHttpClient } from './http.js';
import { SprixHttpClient } from './sprixHttp.js';
import { captureSprixLesson, gradeSprixPracticeAnswer, listSprixKeyCandidates, listSprixPracticeQuestions, saveSprixReferenceKey } from './sprix.js';

const SOURCE_DIR = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_DIR = path.dirname(SOURCE_DIR);
const HTML_PATH = path.join(SOURCE_DIR, 'web-dashboard.html');
const SPRIX_DIR = path.join(DATA_DIR, 'sprix');
const SPRIX_SESSION_PATH = path.join(SPRIX_DIR, 'session.dpapi');
const SPRIX_CURRICULUM_PATH = path.join(SPRIX_DIR, 'curriculum.json');
const SPRIX_STUDY_PATH = path.join(SPRIX_DIR, 'study.json');
const HISTORY_PATH = path.join(DATA_DIR, 'command-history.json');
const CHECKPOINT_PATH = path.join(DATA_DIR, 'solve-checkpoint.json');
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_LOG_LINES = 600;
const MAX_LOG_CHARS = 90000;
const SOLVE_TARGETS = new Set(['javascript', 'javascript_en', 'python', 'sprix']);
const TOOL_ACTIONS = Object.freeze({
  'qureo-verify-preview': { service: 'qureo', label: 'QUREO verification preview', args: ['verify', '--dry-run'] },
  'qureo-courses': { service: 'qureo', label: 'QUREO courses', args: ['courses'] },
  'qureo-me': { service: 'qureo', label: 'QUREO account profile', args: ['me'] },
  'qureo-check': { service: 'qureo', label: 'QUREO session check', args: ['check'] },
  'qureo-public-guide-sync': { service: 'qureo', label: 'QUREO public guide sync', args: ['answers', 'sync'] },
  'qureo-python-guide-sync': { service: 'qureo', label: 'QUREO Python guide sync', args: ['answers', 'sync-python'] },
  'qureo-python-guide-search': { service: 'qureo', label: 'QUREO Python guide search', args: ['answers', 'search-python'], requiresArgument: true },
  'qureo-result': { service: 'qureo', label: 'QUREO chapter result', args: ['result'], requiresArgument: true },
  'qureo-history': { service: 'qureo', label: 'QUREO command history', args: ['history'] },
  'qureo-answer-list': { service: 'qureo', label: 'Saved QUREO answers', args: ['answers', 'list'] },
  'qureo-status': { service: 'qureo', label: 'QUREO local status', args: ['status'] },
  'qureo-doctor': { service: 'qureo', label: 'QUREO setup diagnostics', args: ['doctor'] },
  'qureo-config-show': { service: 'qureo', label: 'QUREO configuration', args: ['config', 'show'] },
  'qureo-exercises': { service: 'qureo', label: 'QUREO exercises', args: ['exercises'] },
  'qureo-export': { service: 'qureo', label: 'QUREO export', args: ['export'] },
  'qureo-progress': { service: 'qureo', label: 'QUREO progress', args: ['progress'] },
  'qureo-stats': { service: 'qureo', label: 'QUREO statistics', args: ['stats'] },
  'qureo-database-check': { service: 'qureo', label: 'QUREO database integrity', args: ['database', '--check'] },
  'qureo-community-sync': { service: 'qureo', label: 'Community answer sync', args: ['answers', 'sync-community'] },
  'qureo-search': { service: 'qureo', label: 'QUREO search', args: ['search'], requiresArgument: true },
  'qureo-chapter': { service: 'qureo', label: 'QUREO chapter details', args: ['chapter'], requiresArgument: true },
  'qureo-lessons': { service: 'qureo', label: 'QUREO lesson list', args: ['lessons'], requiresArgument: true },
  'qureo-questions': { service: 'qureo', label: 'QUREO chapter questions', args: ['questions'], requiresArgument: true },
  'sprix-curriculum': { service: 'sprix', label: 'SPRIX curriculum', args: ['curriculum'] },
  'sprix-sync': { service: 'sprix', label: 'SPRIX curriculum sync', args: ['sync'] },
  'sprix-catalog': { service: 'sprix', label: 'SPRIX course catalog', args: ['catalog'] },
  'sprix-status': { service: 'sprix', label: 'SPRIX local study status', args: ['status'] },
  'sprix-session-status': { service: 'sprix', label: 'SPRIX session status', args: ['session', 'status'] },
  'sprix-clipboard': { service: 'sprix', label: 'SPRIX clipboard inspection', args: ['clipboard'] },
  'sprix-lessons': { service: 'sprix', label: 'SPRIX captured lessons', args: ['lessons'] },
  'sprix-lesson': { service: 'sprix', label: 'SPRIX captured lesson', args: ['lesson'], requiresArgument: true },
  'sprix-questions': { service: 'sprix', label: 'SPRIX captured questions', args: ['questions'] },
  'sprix-question': { service: 'sprix', label: 'SPRIX captured question', args: ['question'], requiresArgument: true },
  'sprix-export': { service: 'sprix', label: 'SPRIX local export', args: ['export'] },
  'sprix-chapter': { service: 'sprix', label: 'SPRIX chapter details', args: ['chapter'], requiresArgument: true },
  'sprix-review-items': { service: 'sprix', label: 'SPRIX review items', args: ['review', 'items'], requiresArgument: true },
  'sprix-progress': { service: 'sprix', label: 'SPRIX progress', args: ['progress'] },
  'sprix-bank-status': { service: 'sprix', label: 'SPRIX answer-bank status', args: ['bank', 'status'] },
  'sprix-bank-import-english': { service: 'sprix', label: 'SPRIX English bank import', args: ['bank', 'import-english'] },
  'sprix-bank-import-arabic': { service: 'sprix', label: 'SPRIX Arabic bank import', args: ['bank', 'import-arabic'] },
  'sprix-bank-harvest': { service: 'sprix', label: 'SPRIX question harvest', args: ['bank', 'harvest'] },
  'sprix-bank-build': { service: 'sprix', label: 'SPRIX answer-bank build', args: ['bank', 'build'] },
  'sprix-search': { service: 'sprix', label: 'SPRIX local search', args: ['search'], requiresArgument: true }
});

let currentJob = null;
let jobSequence = 0;

function readJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function itemsOf(unit) {
  if (Array.isArray(unit?.sections) && unit.sections.length) {
    return unit.sections.flatMap(section => Array.isArray(section?.items) ? section.items : []);
  }
  return Array.isArray(unit?.items) ? unit.items : [];
}

export function summarizeSprixCurriculum(snapshot) {
  if (!snapshot || snapshot.format !== 'sprix-curriculum-snapshot' || !Array.isArray(snapshot.units)) {
    return null;
  }

  const units = snapshot.units.map((unit, index) => {
    const items = itemsOf(unit);
    const completed = items.filter(item => Boolean(item?.is_completed)).length;
    return {
      id: unit.id ?? null,
      title: String(unit.title || unit.name || 'Unit ' + (index + 1)),
      completed,
      total: items.length,
      percent: items.length ? Math.round(completed * 100 / items.length) : 0
    };
  });
  const completed = units.reduce((sum, unit) => sum + unit.completed, 0);
  const total = units.reduce((sum, unit) => sum + unit.total, 0);

  return {
    units,
    completed,
    total,
    percent: total ? Math.round(completed * 100 / total) : 0,
    syncedAt: snapshot.synced_at || null,
    subjectId: snapshot.subject_id ?? null
  };
}

export function buildDashboardSnapshot() {
  const stats = getStats();
  const courses = listApiCourses();
  const chapters = listApiChapters();
  const sprix = summarizeSprixCurriculum(readJson(SPRIX_CURRICULUM_PATH));
  const study = readJson(SPRIX_STUDY_PATH);
  const history = readJson(HISTORY_PATH);
  const checkpoint = readJson(CHECKPOINT_PATH);

  const qureoCourses = courses.map(course => {
    const rows = chapters.filter(row => String(row.course_id) === String(course.course_id));
    const completed = rows.filter(row => Number(row.completed) === 1 || row.completed === true).length;
    return {
      id: String(course.course_id),
      title: String(course.title || course.course_id),
      completed,
      total: rows.length,
      percent: rows.length ? Math.round(completed * 100 / rows.length) : 0,
      updatedAt: course.updated_at || null
    };
  });

  const recentActivity = Array.isArray(history)
    ? history.slice(-8).reverse().map(row => ({
      command: String(row?.command || 'command'),
      at: row?.at || null
    }))
    : [];

  const safeCheckpoint = checkpoint && typeof checkpoint === 'object' ? {
    state: String(checkpoint.state || 'unknown'),
    stage: String(checkpoint.stage || ''),
    courseId: checkpoint.course_id ? String(checkpoint.course_id) : null,
    chapterSequence: checkpoint.chapter_sequence ?? null,
    chapterTitle: checkpoint.chapter_title ? String(checkpoint.chapter_title) : null,
    lessonId: checkpoint.lesson_id ? String(checkpoint.lesson_id) : null,
    questionIndex: checkpoint.question_index ?? null,
    completedChapters: Number(checkpoint.completed_chapters || 0),
    questionsSubmitted: Number(checkpoint.questions_submitted || 0),
    updatedAt: checkpoint.updated_at || null,
    lastError: checkpoint.last_error ? String(checkpoint.last_error).slice(0, 500) : null
  } : null;

  return {
    generatedAt: new Date().toISOString(),
    services: {
      qureo: {
        sessionStored: fs.existsSync(SESSION_PATH),
        courses: qureoCourses,
        courseCount: stats.apiCourses,
        chapterCount: stats.apiChapters,
        completedChapters: qureoCourses.reduce((sum, course) => sum + course.completed, 0)
      },
      sprix: {
        sessionStored: fs.existsSync(SPRIX_SESSION_PATH),
        progress: sprix
      }
    },
    answerBanks: Object.fromEntries(['javascript_ar', 'javascript_en', 'python_short_ar'].map(courseId => {
      const file = path.join(DATA_DIR, 'answers', courseId + '.json');
      const bank = readJson(file);
      return [courseId, {
        installed: fs.existsSync(file),
        answerCount: bank?.answers && typeof bank.answers === 'object' ? Object.keys(bank.answers).length : 0
      }];
    })),
    localData: {
      cachedQuestions: stats.apiQuestions,
      savedAnswers: stats.customAnswers,
      captures: Array.isArray(study?.captures) ? study.captures.length : 0,
      capturedQuestions: Array.isArray(study?.questions) ? study.questions.length : 0,
      exercises: stats.exercises,
      verifiedSolutions: stats.verified
    },
    recentActivity,
    checkpoint: safeCheckpoint
  };
}

function sendJson(response, statusCode, value) {
  response.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  response.end(JSON.stringify(value));
}

function isLoopback(address = '') {
  return address === '127.0.0.1' ||
    address === '::1' ||
    address === '::ffff:127.0.0.1';
}

function requestHostname(request) {
  try {
    return new URL('http://' + String(request.headers.host || '')).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function assertSameOrigin(request) {
  const origin = request.headers.origin;
  if (typeof origin !== 'string') {
    const error = new Error('Mutation requests must come from the local dashboard.');
    error.statusCode = 403;
    throw error;
  }

  let parsed;
  try {
    parsed = new URL(origin);
  } catch {
    const error = new Error('Invalid request origin.');
    error.statusCode = 403;
    throw error;
  }

  let expected;
  try {
    expected = new URL('http://' + String(request.headers.host || '')).origin;
  } catch {
    expected = '';
  }

  if (parsed.origin !== expected || parsed.protocol !== 'http:' ||
      (request.headers['sec-fetch-site'] && request.headers['sec-fetch-site'] !== 'same-origin')) {
    const error = new Error('Cross-origin dashboard actions are blocked.');
    error.statusCode = 403;
    throw error;
  }

  if (!String(request.headers['content-type'] || '').toLowerCase().startsWith('application/json')) {
    const error = new Error('Dashboard actions require an application/json request.');
    error.statusCode = 415;
    throw error;
  }
}

async function readJsonBody(request) {
  const contentLength = Number(request.headers['content-length'] || 0);
  if (contentLength > MAX_BODY_BYTES) {
    const error = new Error('Request body is too large.');
    error.statusCode = 413;
    throw error;
  }

  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      const error = new Error('Request body is too large.');
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }

  if (!size) return {};
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected a JSON object.');
    return value;
  } catch {
    const error = new Error('Request body must be a valid JSON object.');
    error.statusCode = 400;
    throw error;
  }
}

function isJobActive(job) {
  return Boolean(job && ['queued', 'running', 'stopping'].includes(job.status));
}

function createJob(kind, { cancellable = false, details = '' } = {}) {
  if (isJobActive(currentJob)) {
    const error = new Error('Another QStudy operation is already running.');
    error.statusCode = 409;
    throw error;
  }

  const job = {
    id: ++jobSequence,
    kind,
    status: 'running',
    details,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    finishedAt: null,
    exitCode: null,
    cancellable,
    stopRequested: false,
    children: new Set(),
    redactions: [],
    tasks: [],
    logs: [],
    logChars: 0,
    error: null
  };
  currentJob = job;
  appendLog(job, 'Started ' + kind + (details ? ': ' + details : '') + '.');
  return job;
}

function appendLog(job, message, stream = 'info', task = '') {
  const lines = String(message ?? '').replace(/\r/gu, '').split('\n');
  for (const rawLine of lines) {
    if (!rawLine) continue;
    let line = rawLine.slice(0, 1400);
    for (const secret of job.redactions) {
      if (secret) line = line.split(secret).join('[redacted]');
    }
    const entry = {
      at: new Date().toISOString(),
      stream,
      task,
      message: line
    };
    job.logs.push(entry);
    job.logChars += line.length;
  }

  while (job.logs.length > MAX_LOG_LINES || job.logChars > MAX_LOG_CHARS) {
    const removed = job.logs.shift();
    if (!removed) break;
    job.logChars -= removed.message.length;
  }
  job.updatedAt = new Date().toISOString();
}

function publicJob(job = currentJob) {
  if (!job) return null;
  return {
    id: job.id,
    kind: job.kind,
    status: job.status,
    details: job.details,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    finishedAt: job.finishedAt,
    exitCode: job.exitCode,
    cancellable: job.cancellable,
    tasks: job.tasks.map(task => ({
      id: task.id,
      label: task.label,
      service: task.service,
      status: task.status,
      startedAt: task.startedAt,
      finishedAt: task.finishedAt,
      exitCode: task.exitCode
    })),
    logs: job.logs,
    error: job.error
  };
}

function finishJob(job, status, exitCode = null) {
  job.status = status;
  job.exitCode = exitCode;
  job.finishedAt = new Date().toISOString();
  job.updatedAt = job.finishedAt;
  job.redactions = [];
  job.children.clear();
}

function startJob(job, runner) {
  void (async () => {
    try {
      await runner();
      if (job.stopRequested) {
        appendLog(job, 'Operation stopped. Check platform progress before retrying any interrupted submission.');
        finishJob(job, 'cancelled', 130);
      } else if (job.status === 'running') {
        appendLog(job, 'Operation finished.');
        finishJob(job, 'completed', 0);
      }
    } catch (error) {
      const message = String(error?.message || 'Unknown error').slice(0, 1000);
      job.error = message;
      appendLog(job, 'Operation failed: ' + message, 'error');
      finishJob(job, job.stopRequested ? 'cancelled' : 'failed', 1);
    }
  })();
}

function validateService(value, allowed = ['qureo', 'sprix', 'both']) {
  const service = String(value || 'both').toLowerCase();
  if (!allowed.includes(service)) {
    const error = new Error('Service must be qureo, sprix, or both.');
    error.statusCode = 400;
    throw error;
  }
  return service;
}

function serviceList(service) {
  return service === 'both' ? ['qureo', 'sprix'] : [service];
}

function startLogin({ studentId, password, service }) {
  const job = createJob('login', { details: service === 'both' ? 'QUREO + SPRIX' : service.toUpperCase() });
  job.redactions.push(password);
  startJob(job, async () => {
    let secret = password;
    const results = await Promise.all(serviceList(service).map(async selected => {
      try {
        if (selected === 'qureo') {
          const client = new QureoHttpClient();
          const user = await client.login(studentId, secret);
          client.saveSession({
            studentId,
            displayName: user?.name || user?.student?.name || ''
          });
          appendLog(job, 'QUREO login succeeded. Encrypted session saved for this Windows account.', 'success');
          return { service: selected, ok: true };
        }

        const result = await SprixHttpClient.login({ loginId: studentId, password: secret });
        result.session.saveSession({
          subjectId: result.subjectId,
          validated: true,
          authMethod: 'password',
          loginId: studentId
        });
        appendLog(job, 'SPRIX login succeeded for subject ' + result.subjectId + '. Encrypted session saved.', 'success');
        return { service: selected, ok: true };
      } catch (error) {
        appendLog(job, selected.toUpperCase() + ' login failed: ' + String(error?.message || 'Unknown error').slice(0, 700), 'error');
        return { service: selected, ok: false };
      }
    }));

    secret = '';
    password = '';
    const failed = results.filter(result => !result.ok).length;
    if (failed && failed < results.length) {
      appendLog(job, 'Login partially completed. The successful service session was kept; retry the failed service.');
      finishJob(job, 'partial', 1);
    } else if (failed) {
      throw new Error('No service accepted the supplied credentials.');
    }
  });
  return job;
}

function runChild(job, service, args, label) {
  return new Promise(resolve => {
    if (job.stopRequested) {
      resolve(130);
      return;
    }

    const entry = path.join(SOURCE_DIR, service === 'qureo' ? 'entry.js' : 'sprix-entry.js');
    const task = {
      id: job.tasks.length + 1,
      label,
      service,
      status: 'running',
      startedAt: new Date().toISOString(),
      finishedAt: null,
      exitCode: null
    };
    job.tasks.push(task);
    appendLog(job, '[' + label + '] Starting ' + service.toUpperCase() + ' worker.', 'info', label);

    let child;
    try {
      child = spawn(process.execPath, [entry, ...args], {
        cwd: PROJECT_DIR,
        env: process.env,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true
      });
    } catch (error) {
      task.status = 'failed';
      task.finishedAt = new Date().toISOString();
      task.exitCode = 1;
      appendLog(job, '[' + label + '] Could not start worker: ' + error.message, 'error', label);
      resolve(1);
      return;
    }

    job.children.add(child);
    const consume = (stream, name) => {
      let pending = '';
      stream.setEncoding('utf8');
      stream.on('data', chunk => {
        pending += chunk;
        const lines = pending.split('\n');
        pending = lines.pop() || '';
        for (const line of lines) appendLog(job, line, name, label);
        if (pending.length > 5000) {
          appendLog(job, pending.slice(0, 5000), name, label);
          pending = pending.slice(5000);
        }
      });
      return () => {
        if (pending.trim()) appendLog(job, pending, name, label);
      };
    };
    const flushStdout = consume(child.stdout, 'stdout');
    const flushStderr = consume(child.stderr, 'stderr');
    let spawnError = null;

    child.once('error', error => {
      spawnError = error;
    });
    child.once('close', code => {
      flushStdout();
      flushStderr();
      job.children.delete(child);
      const exitCode = code === null ? (job.stopRequested ? 130 : 1) : code;
      task.exitCode = exitCode;
      task.finishedAt = new Date().toISOString();
      task.status = job.stopRequested ? 'cancelled' : exitCode === 0 && !spawnError ? 'completed' : 'failed';
      if (spawnError) appendLog(job, '[' + label + '] Worker error: ' + spawnError.message, 'error', label);
      appendLog(job, '[' + label + '] Finished with exit code ' + exitCode + '.', exitCode === 0 ? 'success' : 'error', label);
      resolve(exitCode);
    });
  });
}

function taskArgs(target, options) {
  const args = target === 'javascript' || target === 'javascript_en'
    ? ['solve', '--course', target === 'javascript_en' ? 'javascript_en' : 'javascript_ar']
    : target === 'python'
      ? ['python', 'solve']
      : ['solve'];

  if (options.targetChapter && target !== 'sprix') args.push(options.targetChapter);
  if (options.dryRun) args.push('--dry-run');
  else if (target === 'sprix') args.push('--yes');

  if (options.single) args.push('--single');
  if (options.maxChapters) args.push('--max-chapters', String(options.maxChapters));
  if (options.pauseBetweenChapters > 0) args.push('--pause-between-chapters', String(options.pauseBetweenChapters));
  if (options.pauseBetweenQuestions > 0) args.push('--pause-between-questions', String(options.pauseBetweenQuestions));
  if (target === 'python' && options.autoAnswers) args.push('--auto-answers');
  return args;
}

function startSolve({ targets, options }) {
  const dryRun = Boolean(options.dryRun);
  const details = targets.join(', ') + (dryRun ? ' · dry run' : ' · real solve');
  const job = createJob(dryRun ? 'dry-run' : 'solve', { cancellable: true, details });

  startJob(job, async () => {
    const qureoTargets = targets.filter(target => target === 'javascript' || target === 'javascript_en' || target === 'python');
    const sprixTarget = targets.includes('sprix') ? 'sprix' : null;

    const workers = [];
    if (sprixTarget) {
      workers.push(runChild(job, 'sprix', taskArgs('sprix', options), 'SPRIX'));
    }
    for (const target of qureoTargets) {
      const label = target === 'javascript'
        ? 'QUREO JavaScript (Arabic)'
        : target === 'javascript_en'
          ? 'QUREO JavaScript (English)'
          : 'QUREO Python';
      const code = await runChild(job, 'qureo', taskArgs(target, options), label);
      if (code !== 0 && !job.stopRequested) {
        appendLog(job, 'A QUREO worker failed. The next selected QUREO course will still be attempted.', 'warning');
      }
    }

    if (workers.length) await Promise.all(workers);
    const failures = job.tasks.filter(task => task.status === 'failed').length;
    if (failures && !job.stopRequested) {
      const error = new Error(failures + ' solver task(s) failed. See the run log.');
      error.statusCode = 500;
      throw error;
    }
  });
  return job;
}

function startSaveAnswer({ questionKey, question, answerType, answerText, explanation, source }) {
  const key = String(questionKey || '').trim();
  const prompt = String(question || '').trim();
  const type = String(answerType || '').trim();
  const answer = String(answerText || '');
  const note = String(explanation || '');
  const sourceUrl = String(source || '').trim();

  if (!key && !prompt) {
    const error = new Error('Enter a QUREO question ID or its prompt.');
    error.statusCode = 400;
    throw error;
  }
  if (key.length > 128 || prompt.length > 2000 || !['code', 'text', 'choice'].includes(type) ||
      !answer.trim() || answer.length > 6000 || note.length > 2000 || sourceUrl.length > 1024 ||
      [key, prompt, answer, note, sourceUrl].some(value => value.includes('\0'))) {
    const error = new Error('Check the answer type and field lengths. Answers are limited to 6,000 characters.');
    error.statusCode = 400;
    throw error;
  }
  if (sourceUrl) {
    let parsed;
    try { parsed = new URL(sourceUrl); } catch {
      const error = new Error('Source must be a valid HTTP or HTTPS URL.');
      error.statusCode = 400;
      throw error;
    }
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      const error = new Error('Source must be a valid HTTP or HTTPS URL.');
      error.statusCode = 400;
      throw error;
    }
  }

  const args = ['answer', 'save', '--answer=' + answer, '--type=' + type];
  if (key) args.push('--question-key=' + key);
  if (prompt) args.push('--question=' + prompt);
  if (note) args.push('--explanation=' + note);
  if (sourceUrl) args.push('--source=' + sourceUrl);

  const job = createJob('answer-save', { details: key || prompt.slice(0, 80) });
  startJob(job, async () => {
    const code = await runChild(job, 'qureo', args, 'Save QUREO answer');
    if (code !== 0) throw new Error('Could not save the answer. See the operation log.');
  });
  return job;
}

function startToolCommand({ action, argument = '' }) {
  const tool = TOOL_ACTIONS[action];
  if (!tool) {
    const error = new Error('Choose a supported tool action.');
    error.statusCode = 400;
    throw error;
  }
  const value = String(argument || '').trim();
  if (tool.requiresArgument && !value) {
    const error = new Error('This tool requires a search term, chapter ID, or question ID.');
    error.statusCode = 400;
    throw error;
  }
  if (!tool.requiresArgument && !tool.optionalArgument && value) {
    const error = new Error('This tool does not accept an additional argument.');
    error.statusCode = 400;
    throw error;
  }
  if (value.length > 256 || value.startsWith('-') || /[\u0000-\u001f\u007f]/u.test(value)) {
    const error = new Error('Tool arguments must be plain text up to 256 characters.');
    error.statusCode = 400;
    throw error;
  }

  const job = createJob('tool', { cancellable: true, details: tool.label });
  startJob(job, async () => {
    const code = await runChild(job, tool.service, [...tool.args, ...(value ? [value] : [])], tool.label);
    if (code !== 0 && !job.stopRequested) {
      throw new Error(tool.label + ' failed. See the operation log.');
    }
  });
  return job;
}

function startSync({ service }) {
  const job = createJob('sync', { cancellable: true, details: service.toUpperCase() });
  startJob(job, async () => {
    const services = serviceList(service);
    const results = await Promise.all(services.map(selected =>
      runChild(job, selected, ['sync'], selected.toUpperCase())
    ));
    if (results.some(code => code !== 0) && !job.stopRequested) {
      throw new Error('One or more sync workers failed. See the run log.');
    }
  });
  return job;
}

function startValidation() {
  const job = createJob('validate', { details: 'Read-only session checks' });
  startJob(job, async () => {
    const results = await Promise.all([
      (async () => {
        try {
          if (!fs.existsSync(SESSION_PATH)) throw new Error('No saved session.');
          const user = await QureoHttpClient.loadSession().getUserInfo();
          appendLog(job, 'QUREO session: valid' + (user?.name ? ' · ' + user.name : '') + '.', 'success');
          return true;
        } catch (error) {
          appendLog(job, 'QUREO session: ' + error.message, 'error');
          return false;
        }
      })(),
      (async () => {
        try {
          if (!SprixHttpClient.hasSession()) throw new Error('No saved session.');
          const client = SprixHttpClient.loadSession();
          const subjectId = await client.resolveSubjectId();
          const units = await client.getCurriculum(subjectId);
          appendLog(job, 'SPRIX session: valid · subject ' + subjectId + ' · ' + units.length + ' unit(s).', 'success');
          return true;
        } catch (error) {
          appendLog(job, 'SPRIX session: ' + error.message, 'error');
          return false;
        }
      })()
    ]);

    if (!results.every(Boolean)) throw new Error('One or more saved sessions failed validation.');
  });
  return job;
}

function terminateChildTree(child) {
  if (!child?.pid) return;
  if (process.platform === 'win32') {
    const result = spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 5000
    });
    if (result.status === 0) return;
  }
  try {
    child.kill('SIGTERM');
  } catch {
    // The process may already have exited.
  }
}

function stopCurrentJob() {
  const job = currentJob;
  if (!isJobActive(job)) {
    const error = new Error('There is no active QStudy operation.');
    error.statusCode = 409;
    throw error;
  }
  if (!job.cancellable) {
    const error = new Error('This operation cannot be stopped safely from the dashboard.');
    error.statusCode = 409;
    throw error;
  }

  job.stopRequested = true;
  job.status = 'stopping';
  appendLog(job, 'Stop requested. Terminating the selected worker processes.');
  for (const child of job.children) terminateChildTree(child);
  return job;
}

function openBrowser(url) {
  if (process.platform !== 'win32') return;
  try {
    const child = spawn('cmd.exe', ['/c', 'start', '', url], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true
    });
    child.unref();
  } catch {
    // The dashboard remains available at the printed URL.
  }
}

async function handleRequest(request, response, html) {
  const hostname = requestHostname(request);
  if (!['127.0.0.1', 'localhost'].includes(hostname) || !isLoopback(request.socket.remoteAddress)) {
    response.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('Local access only.');
    return;
  }

  const headers = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
  };
  for (const [name, value] of Object.entries(headers)) response.setHeader(name, value);

  const pathname = new URL(request.url || '/', 'http://127.0.0.1').pathname;
  if (request.method === 'GET' && pathname === '/') {
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    response.end(html);
    return;
  }

  if (request.method === 'GET' && pathname === '/api/overview') {
    try {
      sendJson(response, 200, buildDashboardSnapshot());
    } catch (error) {
      sendJson(response, 500, { error: 'Could not read local QStudy data.', detail: error.message });
    }
    return;
  }

  if (request.method === 'GET' && pathname === '/api/sprix-practice') {
    try {
      sendJson(response, 200, {
        questions: listSprixPracticeQuestions(),
        keyCandidates: listSprixKeyCandidates()
      });
    } catch (error) {
      sendJson(response, 500, { error: 'Could not load local SPRIX practice questions.', detail: error.message });
    }
    return;
  }

  if (request.method === 'GET' && pathname === '/api/job') {
    sendJson(response, 200, { job: publicJob() });
    return;
  }

  if (request.method === 'POST' && pathname.startsWith('/api/')) {
    if (!['/api/login', '/api/logout', '/api/sync', '/api/validate', '/api/solve', '/api/tool', '/api/answer', '/api/sprix-practice', '/api/sprix-key', '/api/sprix-capture', '/api/stop'].includes(pathname)) {
      sendJson(response, 405, { error: 'Method not allowed.' });
      return;
    }
    try {
      assertSameOrigin(request);
      const body = await readJsonBody(request);

      if (pathname === '/api/login') {
        const studentId = String(body.studentId || '').trim();
        const password = String(body.password || '');
        const service = validateService(body.service || 'both');
        if (!studentId || studentId.length > 128) {
          const error = new Error('Enter a valid Student ID / Login ID.');
          error.statusCode = 400;
          throw error;
        }
        if (!password || password.length > 4096) {
          const error = new Error('Enter a valid password.');
          error.statusCode = 400;
          throw error;
        }
        const job = startLogin({ studentId, password, service });
        body.password = '';
        sendJson(response, 202, { job: publicJob(job) });
        return;
      }

      if (pathname === '/api/logout') {
        const service = validateService(body.service || 'both');
        if (isJobActive(currentJob)) {
          const error = new Error('Stop the current operation before logging out.');
          error.statusCode = 409;
          throw error;
        }
        if (service === 'qureo' || service === 'both') QureoHttpClient.clearSession();
        if (service === 'sprix' || service === 'both') SprixHttpClient.clearSession();
        const job = createJob('logout', { details: service.toUpperCase() });
        appendLog(job, service.toUpperCase() + ' session file(s) removed. Local study data was kept.', 'success');
        finishJob(job, 'completed', 0);
        sendJson(response, 200, { job: publicJob(job) });
        return;
      }

      if (pathname === '/api/sync') {
        const service = validateService(body.service || 'both');
        const job = startSync({ service });
        sendJson(response, 202, { job: publicJob(job) });
        return;
      }

      if (pathname === '/api/validate') {
        const job = startValidation();
        sendJson(response, 202, { job: publicJob(job) });
        return;
      }

      if (pathname === '/api/solve') {
        const targets = Array.isArray(body.targets)
          ? [...new Set(body.targets.map(value => String(value).toLowerCase()))]
          : [];
        if (!targets.length || targets.length > SOLVE_TARGETS.size || targets.some(target => !SOLVE_TARGETS.has(target))) {
          const error = new Error('Select at least one supported solve target.');
          error.statusCode = 400;
          throw error;
        }

        const dryRun = Boolean(body.dryRun);
        if (!dryRun && body.confirmed !== true) {
          const error = new Error('A real solve requires explicit confirmation from the dashboard.');
          error.statusCode = 400;
          throw error;
        }

        const targetChapter = String(body.targetChapter || '').trim();
        if (targetChapter && !/^\d+(?:\s*-\s*\d+)?$/u.test(targetChapter)) {
          const error = new Error('Chapter target must be a positive chapter number or range, for example 10 or 3-10.');
          error.statusCode = 400;
          throw error;
        }
        const rangeParts = targetChapter.split('-').map(value => Number(value.trim()));
        if (rangeParts.length === 2 && rangeParts[0] > rangeParts[1]) {
          const error = new Error('Chapter range must be in ascending order.');
          error.statusCode = 400;
          throw error;
        }
        if (targetChapter && !targets.some(target => target !== 'sprix')) {
          const error = new Error('A chapter target can only be used with a QUREO course.');
          error.statusCode = 400;
          throw error;
        }
        if (targetChapter && body.single) {
          const error = new Error('Choose either a chapter target or first unfinished chapter only.');
          error.statusCode = 400;
          throw error;
        }

        const maxChapters = body.maxChapters === '' || body.maxChapters === null || body.maxChapters === undefined
          ? null
          : Number(body.maxChapters);
        if (maxChapters !== null && (!Number.isInteger(maxChapters) || maxChapters < 1 || maxChapters > 500)) {
          const error = new Error('Maximum chapters must be between 1 and 500.');
          error.statusCode = 400;
          throw error;
        }

        const pauseBetweenChapters = Number(body.pauseBetweenChapters || 0);
        const pauseBetweenQuestions = Number(body.pauseBetweenQuestions || 0);
        for (const [label, value] of [
          ['Chapter pause', pauseBetweenChapters],
          ['Question pause', pauseBetweenQuestions]
        ]) {
          if (!Number.isFinite(value) || value < 0 || value > 3600) {
            const error = new Error(label + ' must be between 0 and 3600 seconds.');
            error.statusCode = 400;
            throw error;
          }
        }

        const options = {
          dryRun,
          single: Boolean(body.single),
          targetChapter: targetChapter || null,
          maxChapters,
          pauseBetweenChapters,
          pauseBetweenQuestions,
          autoAnswers: Boolean(body.autoAnswers)
        };
        const job = startSolve({ targets, options });
        sendJson(response, 202, { job: publicJob(job) });
        return;
      }

      if (pathname === '/api/tool') {
        const action = String(body.action || '');
        const argument = String(body.argument || '');
        const job = startToolCommand({ action, argument });
        sendJson(response, 202, { job: publicJob(job) });
        return;
      }

      if (pathname === '/api/answer') {
        const job = startSaveAnswer({
          questionKey: body.questionKey,
          question: body.question,
          answerType: body.answerType,
          answerText: body.answerText,
          explanation: body.explanation,
          source: body.source
        });
        sendJson(response, 202, { job: publicJob(job) });
        return;
      }

      if (pathname === '/api/sprix-practice') {
        try {
          const result = gradeSprixPracticeAnswer(body.questionId, body.option);
          sendJson(response, 200, result);
        } catch (error) {
          error.statusCode = 400;
          throw error;
        }
        return;
      }

      if (pathname === '/api/sprix-capture') {
        if (isJobActive(currentJob)) {
          const error = new Error('Wait for the current operation to finish before saving a SPRIX lesson.');
          error.statusCode = 409;
          throw error;
        }
        const title = String(body.title || '').trim();
        const unit = String(body.unit || '').trim();
        const rawText = String(body.rawText || '');
        if (!title || title.length > 256 || unit.length > 256 || rawText.length > 200000) {
          const error = new Error('Enter a lesson title and unit under 256 characters, with lesson text under 200,000 characters.');
          error.statusCode = 400;
          throw error;
        }
        try {
          const result = captureSprixLesson({
            title,
            unit,
            rawText,
            source: 'dashboard'
          });
          sendJson(response, 201, {
            capture: {
              id: result.capture.id,
              title: result.capture.title,
              unit: result.capture.unit,
              characterCount: result.capture.character_count,
              questionCount: result.questions.length
            }
          });
        } catch (error) {
          error.statusCode = 400;
          throw error;
        }
        return;
      }

      if (pathname === '/api/sprix-key') {
        if (isJobActive(currentJob)) {
          const error = new Error('Wait for the current operation to finish before changing local SPRIX reference keys.');
          error.statusCode = 409;
          throw error;
        }
        try {
          const result = saveSprixReferenceKey(body.questionId, body.option, body.explanation);
          sendJson(response, 200, result);
        } catch (error) {
          error.statusCode = 400;
          throw error;
        }
        return;
      }

      if (pathname === '/api/stop') {
        const job = stopCurrentJob();
        sendJson(response, 202, { job: publicJob(job) });
        return;
      }

      sendJson(response, 404, { error: 'Unknown dashboard action.' });
      return;
    } catch (error) {
      sendJson(response, error.statusCode || 400, { error: String(error?.message || 'Dashboard action failed.').slice(0, 1000) });
      return;
    }
  }

  if (request.method !== 'GET') {
    response.writeHead(405, { Allow: 'GET, POST', 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('Method not allowed.');
    return;
  }

  response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  response.end('Not found.');
}

export async function startDashboardServer({ port = 4173, open = true } = {}) {
  const html = fs.readFileSync(HTML_PATH, 'utf8');
  const server = createServer((request, response) => {
    void handleRequest(request, response, html).catch(error => {
      if (response.headersSent) {
        response.destroy();
        return;
      }
      sendJson(response, 500, { error: String(error?.message || 'Dashboard server error.').slice(0, 500) });
    });
  });

  await new Promise((resolve, reject) => {
    const onError = error => {
      server.off('listening', onListening);
      reject(error);
    };
    const onListening = () => {
      server.off('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, '127.0.0.1');
  });

  const address = server.address();
  const url = 'http://127.0.0.1:' + address.port;
  console.log('');
  console.log('QStudy local dashboard: ' + url);
  console.log('This server is bound to 127.0.0.1. Account and solver controls act on your local QStudy sessions.');
  console.log('Press Ctrl+C in this terminal to stop it.');

  if (open) openBrowser(url);

  const shutdown = () => {
    if (isJobActive(currentJob) && currentJob.cancellable) {
      currentJob.stopRequested = true;
      for (const child of currentJob.children) terminateChildTree(child);
    }
    server.close();
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  server.once('close', () => {
    process.off('SIGINT', shutdown);
    process.off('SIGTERM', shutdown);
  });

  return server;
}
