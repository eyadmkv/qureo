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
