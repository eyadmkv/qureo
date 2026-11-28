import fs from 'node:fs';
import path from 'node:path';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getStats, listApiCourses, listApiChapters } from './db.js';
import { DATA_DIR, SESSION_PATH } from './paths.js';

const SOURCE_DIR = path.dirname(fileURLToPath(import.meta.url));
const HTML_PATH = path.join(SOURCE_DIR, 'web-dashboard.html');
const SPRIX_DIR = path.join(DATA_DIR, 'sprix');
const SPRIX_SESSION_PATH = path.join(SPRIX_DIR, 'session.dpapi');
const SPRIX_CURRICULUM_PATH = path.join(SPRIX_DIR, 'curriculum.json');
const SPRIX_STUDY_PATH = path.join(SPRIX_DIR, 'study.json');
const HISTORY_PATH = path.join(DATA_DIR, 'command-history.json');
const CHECKPOINT_PATH = path.join(DATA_DIR, 'solve-checkpoint.json');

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

export async function startDashboardServer({ port = 4173, open = true } = {}) {
  const html = fs.readFileSync(HTML_PATH, 'utf8');

  const server = createServer((request, response) => {
    const hostname = String(request.headers.host || '').split(':')[0].replace(/^\[|\]$/gu, '').toLowerCase();
    if (!['127.0.0.1', 'localhost'].includes(hostname) || !isLoopback(request.socket.remoteAddress)) {
      response.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      response.end('Local access only.');
      return;
    }

    const headers = {
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"
    };
    for (const [name, value] of Object.entries(headers)) response.setHeader(name, value);

    const pathname = new URL(request.url || '/', 'http://127.0.0.1').pathname;
    if (request.method === 'GET' && pathname === '/') {
      response.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store'
      });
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

    if (request.method !== 'GET') {
      response.writeHead(405, { Allow: 'GET', 'Content-Type': 'text/plain; charset=utf-8' });
      response.end('Method not allowed.');
      return;
    }

    response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('Not found.');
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
  console.log('This server is bound to 127.0.0.1 and exposes read-only local data.');
  console.log('Press Ctrl+C in this terminal to stop it.');

  if (open) openBrowser(url);

  const shutdown = () => {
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
