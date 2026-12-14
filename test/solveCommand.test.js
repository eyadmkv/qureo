import test from 'node:test';
import assert from 'node:assert/strict';
import { PYTHON_COURSE_ID, resolveSolveTarget } from '../src/solveCommand.js';

test('resolves the Python shortcut without a chapter range', () => {
  assert.deepEqual(resolveSolveTarget('python'), {
    courseId: PYTHON_COURSE_ID,
    targetChapter: null
  });
});

test('resolves the Python shortcut with a chapter range', () => {
  assert.deepEqual(resolveSolveTarget('python', '3-8'), {
    courseId: PYTHON_COURSE_ID,
    targetChapter: '3-8'
  });
});

test('preserves existing chapter-range and --course behavior', () => {
  assert.deepEqual(resolveSolveTarget('3-8', undefined, 'javascript_ar'), {
    courseId: 'javascript_ar',
    targetChapter: '3-8'
  });
  assert.deepEqual(resolveSolveTarget(undefined, undefined, 'python_short_ar'), {
    courseId: 'python_short_ar',
    targetChapter: null
  });
});

test('supports solve to and solve till aliases for the selected QUREO course', () => {
  assert.deepEqual(resolveSolveTarget('to', '10', 'javascript_en'), {
    courseId: 'javascript_en',
    targetChapter: '10'
  });
  assert.deepEqual(resolveSolveTarget('till', '12', 'javascript_ar'), {
    courseId: 'javascript_ar',
    targetChapter: '12'
  });
  assert.deepEqual(resolveSolveTarget('javascript', 'to', 'javascript_en', '14'), {
    courseId: 'javascript_en',
    targetChapter: '14'
  });
});

test('supports the Python solve to and till aliases', () => {
  assert.deepEqual(resolveSolveTarget('python', 'to', null, '9'), {
    courseId: PYTHON_COURSE_ID,
    targetChapter: '9'
  });
  assert.deepEqual(resolveSolveTarget('python', 'till', null, '11'), {
    courseId: PYTHON_COURSE_ID,
    targetChapter: '11'
  });
});

test('rejects ambiguous positional arguments and conflicting course selection', () => {
  assert.throws(() => resolveSolveTarget('3-8', 'javascript_ar'), /to <chapter>/);
  assert.throws(() => resolveSolveTarget('python', undefined, 'javascript_ar'), /different --course/);
  assert.throws(() => resolveSolveTarget('to'), /to <chapter>/);
  assert.throws(() => resolveSolveTarget('python', 'to'), /python to <chapter>/);
});
