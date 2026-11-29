import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mergeBuiltInPythonLessonTalkAnswers,
  parsePythonLessonTalkArchive
} from '../src/pythonLessonTalkArchive.js';

test('loads talk answers by chapter and exact talk ID', () => {
  const result = parsePythonLessonTalkArchive({
    '511001': {
      name: 'Introduction',
      talks: {
        '51100102021': { kind: 'code', value: 'أكثر من 100 نوع' },
        '51100104004': { kind: 'code', value: 'المحرر' },
        '51100106008': {
          kind: 'partial',
          answers: [{ name: 'fitbBlock1', code: 'print("Bread")' }]
        },
        step_0: { kind: 'code', value: 'must be ignored' },
        '51100106099': { kind: 'code', value: '', run_only: true }
      }
    },
    '511002': {
      name: 'Calculations',
      talks: {
        '51100201013': { kind: 'code', value: 'print("Let us calculate")' },
        '51100202001': { kind: 'choice', value: 511002020101 }
      }
    }
  }, {
    minimumChapters: 2,
    minimumAnswers: 4
  });

  assert.equal(result.chapterCount, 2);
  assert.equal(result.answerCount, 5);
  assert.deepEqual(result.chapters['511001'].talks['51100102021'], {
    kind: 'code',
    value: 'أكثر من 100 نوع'
  });
  assert.deepEqual(result.chapters['511001'].talks['51100106008'], {
    kind: 'partial',
    answers: [{ name: 'fitbBlock1', code: 'print("Bread")' }]
  });
  assert.equal(result.chapters['511001'].talks.step_0, undefined);
  assert.equal(result.chapters['511001'].talks['51100106099'], undefined);
});

test('rejects an archive without enough chapter-specific talk answers', () => {
  assert.throws(() => parsePythonLessonTalkArchive({
    '511001': { talks: { '51100102021': { kind: 'code', value: 'answer' } } }
  }), /archive is incomplete/u);
});

test('ignores malformed and unsupported talk records', () => {
  const result = parsePythonLessonTalkArchive({
    '511001': {
      talks: {
        '51100101001': { kind: 'choice', choice_id: 0 },
        '51100101002': { kind: 'unknown', value: 'answer' },
        '51100101003': { kind: 'partial', answers: [{ name: 'fitbBlock1', code: '' }] },
        'step_0': { kind: 'code', value: 'answer' }
      }
    },
    '511002': {
      talks: {
        '51100201001': { kind: 'choice', choice_id: 511002010011 }
      }
    }
  }, {
    minimumChapters: 1,
    minimumAnswers: 1
  });

  assert.equal(result.answerCount, 1);
  assert.equal(result.chapters['511001'], undefined);
  assert.deepEqual(result.chapters['511002'].talks['51100201001'], {
    kind: 'choice',
    choice_id: 511002010011
  });
});


test('adds the exact built-in Python lesson answer without replacing an existing talk record', () => {
  const archive = {
    chapterCount: 1,
    answerCount: 1,
    kinds: { choice: 1, code: 0, partial: 0 },
    chapters: {
      '511001': {
        name: 'Introduction',
        talks: {
          '51100101008': { kind: 'choice', choice_id: 1 }
        }
      }
    }
  };

  const result = mergeBuiltInPythonLessonTalkAnswers(archive);

  assert.equal(result.chapterCount, 1);
  assert.equal(result.answerCount, 2);
  assert.deepEqual(result.chapters['511001'].talks['51100105006'], {
    kind: 'code',
    value: '#This is a practice memo\\nprint("Good morning")\\nprint("Hello")\\nprint("Good evening")'
  });

  const withExistingAnswer = mergeBuiltInPythonLessonTalkAnswers({
    ...archive,
    answerCount: 2,
    kinds: { choice: 1, code: 1, partial: 0 },
    chapters: {
      ...archive.chapters,
      '511001': {
        ...archive.chapters['511001'],
        talks: {
          ...archive.chapters['511001'].talks,
          '51100105006': { kind: 'code', value: 'existing source answer' }
        }
      }
    }
  });
  assert.equal(withExistingAnswer.chapters['511001'].talks['51100105006'].value, 'existing source answer');
  assert.equal(withExistingAnswer.answerCount, 2);
});
