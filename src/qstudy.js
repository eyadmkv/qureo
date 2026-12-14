import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { emitKeypressEvents } from 'node:readline';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { stdin, stdout } from 'node:process';
import { QureoHttpClient } from './http.js';
import { SprixHttpClient } from './sprixHttp.js';
import { askHidden } from './hiddenInput.js';
import { getStats, listApiCourses, listApiChapters } from './db.js';
import { DATA_DIR, SESSION_PATH } from './paths.js';

const SOURCE_DIR = path.dirname(fileURLToPath(import.meta.url));
const SPRIX_DIR = path.join(DATA_DIR, 'sprix');
const SPRIX_SESSION_PATH = path.join(SPRIX_DIR, 'session.dpapi');
const SPRIX_CURRICULUM_PATH = path.join(SPRIX_DIR, 'curriculum.json');
const SPRIX_STUDY_PATH = path.join(SPRIX_DIR, 'study.json');
const VERSION = '0.6.0';
const COLORS = {
  accent: '\u001b[36m',
  success: '\u001b[32m',
  warning: '\u001b[33m',
  muted: '\u001b[90m',
  reset: '\u001b[0m'
};

function color(value, tone = 'accent') {
  if (!stdout.isTTY || process.env.NO_COLOR !== undefined) return String(value);
  return COLORS[tone] + String(value) + COLORS.reset;
}

function readJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function sectionsOf(unit) {
  if (Array.isArray(unit?.sections) && unit.sections.length) return unit.sections;
  if (Array.isArray(unit?.items)) return [{ items: unit.items }];
  return [];
}

export function summarizeSprixCurriculum(snapshot) {
  if (!snapshot || snapshot.format !== 'sprix-curriculum-snapshot' || !Array.isArray(snapshot.units)) return null;
  const units = snapshot.units.map((unit, index) => {
    const items = sectionsOf(unit).flatMap(section => Array.isArray(section?.items) ? section.items : []);
    const completed = items.filter(item => Boolean(item?.is_completed)).length;
    return {
      id: unit.id ?? null,
      title: unit.title || unit.name || 'Unit ' + (index + 1),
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

export const DEFAULT_SOLVE_TARGETS = Object.freeze(['javascript', 'sprix']);

const SOLVE_OPTIONS = [
  { id: 'javascript', label: 'JavaScript (Arabic)', service: 'QUREO' },
  { id: 'javascript_en', label: 'JavaScript (English)', service: 'QUREO' },
  { id: 'python', label: 'Python', service: 'QUREO' },
  { id: 'sprix', label: 'SPRIX', service: 'SPRIX' }
];

export function createSolvePlan(selected, { dryRun = false, targetChapter = null } = {}) {
  if (!Array.isArray(selected)) throw new TypeError('Selected solve targets must be an array.');
  const selectedIds = new Set(selected);
  const validIds = new Set(SOLVE_OPTIONS.map(option => option.id));
  const unknown = [...selectedIds].filter(id => !validIds.has(id));
  if (unknown.length) throw new Error('Unknown solve target(s): ' + unknown.join(', '));
  if (targetChapter && !SOLVE_OPTIONS.some(option => selectedIds.has(option.id) && option.service === 'QUREO')) {
    throw new Error('A chapter target can only be used with a QUREO course.');
  }
  if (targetChapter && !/^\d+(?:\s*-\s*\d+)?$/u.test(String(targetChapter))) {
    throw new Error('Chapter target must be a positive chapter number or ascending range.');
  }
  const rangeMatch = String(targetChapter || '').match(/^(\d+)\s*-\s*(\d+)$/u);
  if (rangeMatch && Number(rangeMatch[1]) > Number(rangeMatch[2])) {
    throw new Error('Chapter range must be in ascending order.');
  }

  return SOLVE_OPTIONS.filter(option => selectedIds.has(option.id)).map(option => {
    let service;
    let args;
    if (option.id === 'javascript' || option.id === 'javascript_en') {
      service = 'qureo';
      args = ['solve', '--course', option.id === 'javascript_en' ? 'javascript_en' : 'javascript_ar'];
    } else if (option.id === 'python') {
      service = 'qureo';
      args = ['python', 'solve'];
    } else {
      service = 'sprix';
      args = ['solve'];
    }

    if (targetChapter && service === 'qureo') args.push(String(targetChapter));
    if (dryRun) args.push('--dry-run');
    else if (service === 'qureo') args.push('--interactive');

    return { id: option.id, label: option.label, service, args };
  });
}

export function splitSolvePlan(plan) {
  if (!Array.isArray(plan)) throw new TypeError('Solve plan must be an array.');
  return {
    qureo: plan.filter(task => task.service === 'qureo'),
    sprix: plan.filter(task => task.service === 'sprix')
  };
}

export function formatProgressBar(completed, total, width = 20) {
  const safeWidth = Number.isInteger(width) && width > 0 ? Math.min(width, 80) : 20;
  const ratio = total > 0 ? Math.max(0, Math.min(1, completed / total)) : 0;
  const filled = Math.round(ratio * safeWidth);
  const percent = total > 0 ? Math.round(ratio * 100) : 0;
  return '[' + '█'.repeat(filled) + '░'.repeat(safeWidth - filled) + '] ' + percent + '%';
}

function section(title) {
  console.log('');
  console.log(color('  ' + title, 'accent'));
  console.log(color('  ' + '─'.repeat(Math.max(22, title.length + 2)), 'muted'));
}

function printDashboard({ compact = false } = {}) {
  const stats = getStats();
  const courses = listApiCourses();
  const chapters = listApiChapters();
  const sprix = summarizeSprixCurriculum(readJson(SPRIX_CURRICULUM_PATH));
  const study = readJson(SPRIX_STUDY_PATH);
  const captures = Array.isArray(study?.captures) ? study.captures.length : 0;
  const capturedQuestions = Array.isArray(study?.questions) ? study.questions.length : 0;

  console.log('');
  console.log(color('  QSTUDY', 'accent') + color('  /  UNIFIED LEARNING DASHBOARD', 'muted'));
  console.log(color('  ' + '═'.repeat(38), 'muted'));

  section('CONNECTED SERVICES');
  console.log('  QUREO    ' + (fs.existsSync(SESSION_PATH) ? color('SESSION SAVED', 'success') : color('NOT CONNECTED', 'warning')));
  console.log('  SPRIX    ' + (fs.existsSync(SPRIX_SESSION_PATH) ? color('SESSION SAVED', 'success') : color('NOT CONNECTED', 'warning')));

  section('QUREO');
  console.log('  Cached courses: ' + stats.apiCourses + '   Chapters: ' + stats.apiChapters);
  if (courses.length) {
    for (const course of courses) {
      const rows = chapters.filter(row => String(row.course_id) === String(course.course_id));
      const completed = rows.filter(row => row.completed).length;
      console.log('  ' + (course.title || course.course_id));
      console.log('    ' + formatProgressBar(completed, rows.length, compact ? 12 : 20) +
        '  ' + completed + '/' + rows.length + ' chapters');
    }
  } else {
    console.log('  No cached course data. Run qstudy sync.');
  }

  section('SPRIX');
  if (sprix) {
    console.log('  Subject ' + (sprix.subjectId ?? 'unknown') + '  |  ' + sprix.completed + '/' + sprix.total + ' items');
    for (const unit of sprix.units) {
      console.log('  ' + unit.title);
      console.log('    ' + formatProgressBar(unit.completed, unit.total, compact ? 12 : 20) +
        '  ' + unit.completed + '/' + unit.total);
    }
    if (sprix.syncedAt) console.log('  Last sync: ' + sprix.syncedAt);
  } else {
    console.log('  No curriculum snapshot. Run qstudy sync.');
  }

  section('LOCAL DATA');
  console.log('  QUREO   ' + stats.apiQuestions + ' cached questions  |  ' + stats.customAnswers + ' saved answers');
  console.log('  SPRIX   ' + captures + ' captured lessons  |  ' + capturedQuestions + ' captured questions');
  console.log('  DATA    ' + DATA_DIR);
  console.log('');
  console.log(color('  qstudy qureo --help   qstudy sprix --help   qstudy status', 'muted'));
}

async function chooseSolveTargets() {
  if (!stdin.isTTY || !stdout.isTTY || typeof stdin.setRawMode !== 'function') {
    throw new Error('qstudy solve requires an interactive terminal. Run it from PowerShell 7 or use the individual qureo and sprix commands.');
  }

  return new Promise(resolve => {
    let cursor = 0;
    let rendered = false;
    let renderedRows = 0;
    let status = DEFAULT_SOLVE_TARGETS.length + ' target(s) selected by default.';
    const selected = new Set(DEFAULT_SOLVE_TARGETS);
    const wasRaw = Boolean(stdin.isRaw);

    const render = () => {
      const lines = [
        color('  What would you like to solve?', 'accent'),
        color('  Use ↑/↓ to move, Space to toggle, Enter to continue, Esc to cancel.', 'muted'),
        color('  Default: JavaScript + SPRIX. Add Python or change the selection as needed.', 'muted'),
        ''
      ];

      for (const [index, option] of SOLVE_OPTIONS.entries()) {
        const pointer = index === cursor ? color('❯', 'accent') : ' ';
        const checkbox = selected.has(option.id) ? color('x', 'success') : ' ';
        lines.push('  ' + pointer + ' [' + checkbox + '] ' + option.label + color('  (' + option.service + ')', 'muted'));
      }

      lines.push('');
      lines.push(color('  ' + status, status.startsWith('Select at least') ? 'warning' : 'muted'));

      if (rendered) stdout.write('\u001b[' + renderedRows + 'A');
      for (const line of lines) stdout.write('\u001b[2K' + line + '\n');
      renderedRows = lines.length;
      rendered = true;
    };

    const finish = value => {
      stdin.off('keypress', onKeypress);
      try {
        stdin.setRawMode(wasRaw);
      } catch {}
      if (!wasRaw) stdin.pause();
      stdout.write('\n');
      resolve(value);
    };

    const onKeypress = (character, key = {}) => {
      if (key.ctrl && key.name === 'c') {
        status = 'Cancelled.';
        finish([]);
        return;
      }
      if (key.name === 'escape' || character?.toLowerCase() === 'q') {
        status = 'Cancelled.';
        finish([]);
        return;
      }
      if (key.name === 'up') {
        cursor = (cursor + SOLVE_OPTIONS.length - 1) % SOLVE_OPTIONS.length;
        render();
        return;
      }
      if (key.name === 'down') {
        cursor = (cursor + 1) % SOLVE_OPTIONS.length;
        render();
        return;
      }
      if (key.name === 'space' || character === ' ') {
        const id = SOLVE_OPTIONS[cursor].id;
        if (selected.has(id)) selected.delete(id);
        else selected.add(id);
        status = selected.size + ' target(s) selected.';
        render();
        return;
      }
      if (key.name === 'return') {
        if (!selected.size) {
          status = 'Select at least one target, or press Esc to cancel.';
          render();
          return;
        }
        finish(SOLVE_OPTIONS.filter(option => selected.has(option.id)).map(option => option.id));
      }
    };

    emitKeypressEvents(stdin);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on('keypress', onKeypress);
    render();
  });
}

async function confirmParallelSolve(plan) {
  const groups = splitSolvePlan(plan);
  const qureoLabels = groups.qureo.map(task => task.label).join(', ');
  const sprixLabels = groups.sprix.map(task => task.label).join(', ');

  console.log('');
  console.log(color('  PARALLEL SOLVE', 'accent'));
  if (qureoLabels) console.log('  QUREO: ' + qureoLabels);
  if (sprixLabels) console.log('  SPRIX: ' + sprixLabels);
  console.log('  Both services will run at the same time. QUREO will keep its per-chapter confirmations.');
  console.log('  SPRIX will start after this confirmation and continue while QUREO is working.');

  const rl = readline.createInterface({ input: stdin, output: stdout });
  try {
    const response = await rl.question('  Start both solvers? [y/N] ');
    return /^(?:y|yes)$/iu.test(response.trim());
  } finally {
    rl.close();
  }
}

async function runServiceAsync(service, args = []) {
  const entry = path.join(SOURCE_DIR, service === 'qureo' ? 'entry.js' : 'sprix-entry.js');
  return new Promise(resolve => {
    let settled = false;
    const finish = statusCode => {
      if (settled) return;
      settled = true;
      resolve(statusCode);
    };

    let child;
    try {
      child = spawn(process.execPath, [entry, ...args], {
        stdio: 'inherit',
        windowsHide: false
      });
    } catch (error) {
      console.error('  ' + service.toUpperCase() + ' failed to start: ' + error.message);
      finish(1);
      return;
    }

    child.once('error', error => {
      console.error('  ' + service.toUpperCase() + ' failed to start: ' + error.message);
      finish(1);
    });
    child.once('close', code => finish(code === null ? 1 : code));
  });
}

async function solve({ dryRun = false, targetChapter = null } = {}) {
  const selected = await chooseSolveTargets();
  if (!selected.length) {
    console.log('Solve selection cancelled.');
    return;
  }

  if (targetChapter && !selected.some(target => target !== 'sprix')) {
    throw new Error('A chapter target can only be used with a QUREO course.');
  }
  const plan = createSolvePlan(selected, { dryRun, targetChapter });
  const groups = splitSolvePlan(plan);
  let failures = 0;

  if (groups.qureo.length && groups.sprix.length) {
    if (!dryRun && !await confirmParallelSolve(plan)) {
      console.log('Parallel solve cancelled. No answers were submitted.');
      return;
    }

    console.log('');
    console.log(color('  STARTING QUREO + SPRIX CONCURRENTLY', 'accent'));

    const sprixTask = groups.sprix[0];
    const sprixArgs = dryRun ? sprixTask.args : [...sprixTask.args, '--yes'];
    const sprixRun = runServiceAsync('sprix', sprixArgs);

    const qureoRun = (async () => {
      let qureoFailures = 0;
      for (const task of groups.qureo) {
        console.log('');
        console.log(color('  ' + (dryRun ? 'PREVIEW ' : 'SOLVE ') + task.label.toUpperCase(), 'accent'));
        const statusCode = await runServiceAsync('qureo', task.args);
        if (statusCode !== 0) {
          qureoFailures++;
          console.error('  ' + task.label + ' exited with status ' + statusCode + '.');
        }
      }
      return qureoFailures;
    })();

    const [qureoFailures, sprixStatus] = await Promise.all([qureoRun, sprixRun]);
    failures += qureoFailures;
    if (sprixStatus !== 0) {
      failures++;
      console.error('  SPRIX exited with status ' + sprixStatus + '.');
    }
  } else {
    for (const task of plan) {
      console.log('');
      console.log(color('  ' + (dryRun ? 'PREVIEW ' : 'SOLVE ') + task.label.toUpperCase(), 'accent'));
      const statusCode = runService(task.service, task.args);
      if (statusCode !== 0) {
        failures++;
        console.error('  ' + task.label + ' exited with status ' + statusCode + '.');
      }
    }
  }

  if (failures) process.exitCode = 1;
}

function printSolveHelp() {
  console.log('Usage: qstudy solve [<chapterRange> | to <chapter> | till <chapter>] [--dry-run]');
  console.log('');
  console.log('Choose one or more targets with the interactive checklist:');
  console.log('  JavaScript  QUREO Arabic JavaScript course');
  console.log('  JavaScript (English)  QUREO English JavaScript course');
  console.log('  Python      QUREO Python course');
  console.log('  SPRIX       SPRIX financial-literacy course');
  console.log('');
  console.log('Keyboard: ↑/↓ move, Space toggle, Enter start, Esc cancel.');
  console.log('--dry-run previews every selected target without submitting answers.');
}

async function promptStudentId() {
  if (!stdin.isTTY) throw new Error('Unified login requires an interactive terminal.');
  const rl = readline.createInterface({ input: stdin, output: stdout });
  try {
    return (await rl.question('Student ID / Login ID: ')).trim();
  } finally {
    rl.close();
  }
}

async function login() {
  const studentId = await promptStudentId();
  if (!studentId) throw new Error('Student ID / Login ID cannot be empty.');
  let password = await askHidden('Shared password (hidden): ');
  if (!password) throw new Error('Password cannot be empty.');

  const qureoClient = new QureoHttpClient();
  let results;
  try {
    results = await Promise.allSettled([
      (async () => {
        const user = await qureoClient.login(studentId, password);
        qureoClient.saveSession({ studentId, displayName: user?.name || user?.student?.name || '' });
        return user;
      })(),
      (async () => {
        const result = await SprixHttpClient.login({ loginId: studentId, password });
        result.session.saveSession({
          subjectId: result.subjectId,
          validated: true,
          authMethod: 'password',
          loginId: studentId
        });
        return result;
      })()
    ]);
  } finally {
    password = '';
  }

  const [qureoResult, sprixResult] = results;
  console.log('');
  if (qureoResult.status === 'fulfilled') {
    const name = qureoResult.value?.name || qureoResult.value?.student?.name;
    console.log(color('  QUREO  connected' + (name ? ' as ' + name : ''), 'success'));
  } else {
    console.error(color('  QUREO  failed: ' + qureoResult.reason.message, 'warning'));
  }

  if (sprixResult.status === 'fulfilled') {
    console.log(color('  SPRIX  connected to subject ' + sprixResult.value.subjectId, 'success'));
  } else {
    console.error(color('  SPRIX  failed: ' + sprixResult.reason.message, 'warning'));
  }

  if (results.some(result => result.status === 'rejected')) {
    console.log('  Successful sessions were saved. Run qstudy login again to retry the failed service.');
    process.exitCode = 1;
  } else {
    console.log('  Both sessions were encrypted with Windows DPAPI. The password was not saved.');
    console.log('  Next: qstudy sync');
  }
}

async function status() {
  const checks = await Promise.all([
    (async () => {
      if (!fs.existsSync(SESSION_PATH)) throw new Error('No saved QUREO session. Run qstudy login.');
      const user = await QureoHttpClient.loadSession().getUserInfo();
      return user?.name || user?.student?.name || 'Authenticated';
    })().then(value => ({ name: 'QUREO', value }), error => ({ name: 'QUREO', error })),
    (async () => {
      if (!SprixHttpClient.hasSession()) throw new Error('No saved SPRIX session. Run qstudy login.');
      const client = SprixHttpClient.loadSession();
      const subjectId = await client.resolveSubjectId();
      const units = await client.getCurriculum(subjectId);
      return 'Subject ' + subjectId + ', ' + units.length + ' unit(s)';
    })().then(value => ({ name: 'SPRIX', value }), error => ({ name: 'SPRIX', error }))
  ]);

  console.log('');
  console.log(color('  QSTUDY SERVICE CHECK', 'accent'));
  let failures = 0;
  for (const check of checks) {
    if (check.error) {
      failures++;
      console.log('  ' + color('FAIL', 'warning') + '  ' + check.name + '  ' + check.error.message);
    } else {
      console.log('  ' + color('PASS', 'success') + '  ' + check.name + '  ' + check.value);
    }
  }
  if (failures) process.exitCode = 1;
}

function runService(service, args = []) {
  const entry = path.join(SOURCE_DIR, service === 'qureo' ? 'entry.js' : 'sprix-entry.js');
  const result = spawnSync(process.execPath, [entry, ...args], { stdio: 'inherit', windowsHide: false });
  if (result.error) throw result.error;
  return result.status === null ? 1 : result.status;
}

function forwardService(service, args) {
  const statusCode = runService(service, args);
  if (statusCode !== 0) process.exitCode = statusCode;
}

function syncServices() {
  let failed = false;
  for (const service of ['qureo', 'sprix']) {
    console.log('');
    console.log(color('  SYNC ' + service.toUpperCase(), 'accent'));
    const statusCode = runService(service, ['sync']);
    if (statusCode !== 0) {
      failed = true;
      console.error('  ' + service.toUpperCase() + ' sync exited with status ' + statusCode + '.');
    }
  }
  if (failed) process.exitCode = 1;
}

function printHelp() {
  console.log('QStudy ' + VERSION + ' | unified QUREO + SPRIX CLI');
  console.log('');
  console.log('Usage:');
  console.log('  qstudy                       Start the combined solver (JavaScript + SPRIX by default)');
  console.log('  qstudy login                 Sign in to QUREO and SPRIX with one prompt');
  console.log('  qstudy logout                Remove both saved sessions');
  console.log('  qstudy dashboard             Show combined local progress and data');
  console.log('  qstudy dashboard --refresh  Sync both platforms before showing progress');
  console.log('  qstudy web                   Open the local browser dashboard');
  console.log('  qstudy web --port 4180       Choose a local port');
  console.log('  qstudy web --no-open         Do not launch a browser automatically');
  console.log('  qstudy sync                  Refresh QUREO and SPRIX progress');
  console.log('  qstudy status                Validate both saved sessions');
  console.log('  qstudy solve                 Choose JavaScript Arabic/English, Python and/or SPRIX');
  console.log('  qstudy solve to 10           Solve QUREO through chapter 10');
  console.log('  qstudy solve till 10         Alias for solve to 10');
  console.log('  qstudy solve 3-10            Solve QUREO chapters 3 through 10');
  console.log('  qstudy solve --dry-run       Preview selected solvers without submitting');
  console.log('  qstudy qureo <command>       Run an existing QUREO command');
  console.log('  qstudy sprix <command>       Run an existing SPRIX command');
  console.log('  qstudy --version             Print version');
  console.log('');
  console.log('The standalone qureo and sprix commands remain available.');
}

export async function runQStudy(args = process.argv.slice(2)) {
  const [command, ...rest] = args;
  if (!command) return solve();
  if (command === 'help' || command === '--help' || command === '-h') {
    printHelp();
    return;
  }
  if (command === '--version' || command === '-V') {
    console.log(VERSION);
    return;
  }
  if (command === 'qureo' || command === 'sprix') {
    forwardService(command, rest);
    return;
  }
  if (command === 'login') return login();
  if (command === 'logout') {
    QureoHttpClient.clearSession();
    SprixHttpClient.clearSession();
    console.log('QUREO and SPRIX sessions removed. Local study data was kept.');
    return;
  }
  if (command === 'status') return status();
  if (command === 'solve') {
    if (rest.includes('--help') || rest.includes('-h')) {
      printSolveHelp();
      return;
    }
    const positional = rest.filter(argument => !argument.startsWith('--'));
    const unsupported = rest.filter(argument => argument.startsWith('--') && argument !== '--dry-run');
    if (unsupported.length) throw new Error('Unsupported qstudy solve option(s): ' + unsupported.join(' '));
    let targetChapter = null;
    if (positional.length === 1) {
      targetChapter = positional[0];
    } else if (positional.length === 2 && ['to', 'till'].includes(positional[0].toLowerCase())) {
      targetChapter = positional[1];
    } else if (positional.length) {
      throw new Error('Usage: qstudy solve [<chapterRange> | to <chapter> | till <chapter>] [--dry-run]');
    }
    if (targetChapter && !/^\d+(?:\s*-\s*\d+)?$/u.test(targetChapter)) {
      throw new Error('Chapter target must be a positive chapter number or ascending range, for example 10 or 3-10.');
    }
    return solve({ dryRun: rest.includes('--dry-run'), targetChapter });
  }
  if (command === 'sync') {
    syncServices();
    return;
  }
  if (command === 'dashboard') {
    if (rest.includes('--refresh')) syncServices();
    printDashboard({ compact: rest.includes('--compact') });
    return;
  }
  if (command === 'web') {
    let port = 4173;
    let open = true;
    for (let index = 0; index < rest.length; index++) {
      const argument = rest[index];
      if (argument === '--no-open') {
        open = false;
      } else if (argument === '--port') {
        const value = rest[++index];
        if (value === undefined || !/^[0-9]+$/u.test(value)) {
          throw new Error('Usage: qstudy web [--port <number>] [--no-open]');
        }
        port = Number(value);
        if (!Number.isInteger(port) || port < 0 || port > 65535) {
          throw new Error('Port must be an integer from 0 to 65535.');
        }
      } else if (argument === '--help' || argument === '-h') {
        console.log('Usage: qstudy web [--port <number>] [--no-open]');
        console.log('Starts the local account and solver dashboard at http://127.0.0.1:4173 by default.');
        console.log('The server binds to loopback and reads only local QStudy data.');
        return;
      } else {
        throw new Error('Unknown qstudy web option: ' + argument);
      }
    }
    const { startDashboardServer } = await import('./dashboard-server.js');
    return startDashboardServer({ port, open });
  }
  if (command === 'doctor') {
    const node = process.versions.node.split('.').map(Number);
    const nodeSupported = node[0] > 22 || (node[0] === 22 && node[1] >= 12);
    console.log('Node.js ' + process.version + ': ' + (nodeSupported ? 'supported' : 'requires 22.12 or newer'));
    console.log('Platform: ' + process.platform + ' ' + process.arch);
    console.log('Windows DPAPI: ' + (process.platform === 'win32' ? 'available' : 'Windows required'));
    console.log('QUREO session: ' + (fs.existsSync(SESSION_PATH) ? 'saved' : 'missing'));
    console.log('SPRIX session: ' + (fs.existsSync(SPRIX_SESSION_PATH) ? 'saved' : 'missing'));
    console.log('Data directory: ' + DATA_DIR);
    if (!nodeSupported || process.platform !== 'win32') process.exitCode = 1;
    return;
  }
  console.error('Unknown qstudy command: ' + command);
  printHelp();
  process.exitCode = 2;
}
