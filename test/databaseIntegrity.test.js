import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');

function runDatabaseScript(script) {
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'qstudy-db-integrity-'));
  try {
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, QSTUDY_DATA_DIR: dataDirectory }
    });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    return JSON.parse(result.stdout.trim());
  } finally {
    fs.rmSync(dataDirectory, { recursive: true, force: true });
  }
}

test('reports a newly initialized SQLite database as healthy', () => {
  const result = runDatabaseScript(`
    import { checkDatabaseIntegrity } from './src/db.js';
    console.log(JSON.stringify(checkDatabaseIntegrity()));
  `);

  assert.equal(result.ok, true);
  assert.equal(result.integrity, 'ok');
  assert.deepEqual(result.foreignKeyViolations, []);
});

test('detects orphaned rows with SQLite foreign_key_check', () => {
  const result = runDatabaseScript(`
    import { db, checkDatabaseIntegrity } from './src/db.js';
    db.pragma('foreign_keys = OFF');
    db.prepare("INSERT INTO chapters(chapter_id, course_id) VALUES('orphan', 'missing-course')").run();
    db.pragma('foreign_keys = ON');
    console.log(JSON.stringify(checkDatabaseIntegrity()));
  `);

  assert.equal(result.ok, false);
  assert.equal(result.integrity, 'ok');
  assert.equal(result.foreignKeyViolations.length, 1);
  assert.equal(result.foreignKeyViolations[0].table, 'chapters');
});


test('restores a damaged database from the last automatic backup', () => {
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'qstudy-db-recovery-'));
  const databasePath = path.join(dataDirectory, 'qureo.db');
  try {
    const create = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import { db, createDatabaseBackup } from './src/db.js';
      db.prepare("INSERT INTO courses(course_id, title) VALUES('javascript_ar', 'JavaScript')").run();
      await createDatabaseBackup();
      db.close();
    `], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, QSTUDY_DATA_DIR: dataDirectory }
    });
    assert.equal(create.status, 0, create.stderr || create.stdout);
    assert.equal(fs.existsSync(databasePath + '.backup'), true);

    fs.writeFileSync(databasePath, Buffer.from('not a sqlite database'));

    const recover = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import { db, checkDatabaseIntegrity } from './src/db.js';
      const course = db.prepare("SELECT course_id, title FROM courses WHERE course_id='javascript_ar'").get();
      console.log(JSON.stringify({ course, integrity: checkDatabaseIntegrity() }));
      db.close();
    `], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, QSTUDY_DATA_DIR: dataDirectory }
    });
    assert.equal(recover.status, 0, recover.stderr || recover.stdout);
    const output = JSON.parse(recover.stdout.trim().split(/\\r?\\n/u).at(-1));
    assert.deepEqual(output.course, { course_id: 'javascript_ar', title: 'JavaScript' });
    assert.equal(output.integrity.ok, true);
    assert.equal(fs.readdirSync(dataDirectory).some(name => name.startsWith('qureo.db.corrupt-')), true);
  } finally {
    fs.rmSync(dataDirectory, { recursive: true, force: true });
  }
});
