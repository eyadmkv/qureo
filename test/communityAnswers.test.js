import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { mergeCommunityAnswers, parseCommunityAnswerArchive, syncCommunityAnswers, loadCommunityPromptAnswers } from '../src/communityAnswers.js';
import { getQuestionAnswer } from '../src/solver.js';

test('parses community choice and description answers into solver records', () => {
  const result = parseCommunityAnswerArchive({
    '90001': {
      '90001010': ['choice', 900010101],
      '90001020': ['description', 'console.log("Hello");']
    },
    '511001': {
      '511001010': ['choice', 5110010101]
    }
  }, { minimumAnswers: 1 });

  assert.equal(result.chapterCount, 2);
  assert.equal(result.answerCount, 3);
  assert.equal(result.choiceCount, 2);
  assert.equal(result.descriptionCount, 1);
  assert.deepEqual(result.answers['90001010'], {
    type: 'choice',
    choice_id: 900010101
  });
  assert.deepEqual(result.answers['90001020'], {
    type: 'description',
    answer_code: 'console.log("Hello");'
  });
});

test('rejects malformed or unexpectedly small community archives', () => {
  assert.throws(() => parseCommunityAnswerArchive({}), /unexpectedly small or empty/);
  assert.throws(() => parseCommunityAnswerArchive({
    '90001': { '90001010': ['unknown', 'answer'] }
  }), /Unsupported answer type/);
  assert.throws(() => parseCommunityAnswerArchive({
    '90001': { '90001010': ['choice', 'not-an-id'] }
  }), /Invalid choice ID/);
});

test('rejects conflicting duplicate question IDs', () => {
  assert.throws(() => parseCommunityAnswerArchive({
    '90001': { '90001010': ['choice', 900010101] },
    '90002': { '90001010': ['choice', 900010102] }
  }), /Conflicting duplicate answer/);
});

test('course-specific answers take precedence over community fallback answers', () => {
  const merged = mergeCommunityAnswers(
    { '90001010': { type: 'choice', choice_id: 900010102 } },
    {
      '90001010': { type: 'choice', choice_id: 900010101 },
      '90001020': { type: 'description', answer_code: 'console.log("fallback");' }
    }
  );

  assert.deepEqual(merged['90001010'], { type: 'choice', choice_id: 900010102 });
  assert.deepEqual(merged['90001020'], {
    type: 'description',
    answer_code: 'console.log("fallback");'
  });
});

test('community choice IDs are accepted only when present in live question choices', () => {
  const answers = {
    '90001010': { type: 'choice', choice_id: 900010101 }
  };

  assert.deepEqual(getQuestionAnswer({
    question: { id: 90001010, type: 'choice' },
    choices: [{ id: 900010101 }, { id: 900010102 }]
  }, answers), { type: 'choice', choice_id: 900010101 });

  assert.equal(getQuestionAnswer({
    question: { id: 90001010, type: 'choice' },
    choices: [{ id: 900010102 }]
  }, answers), null);
});


test('preserves complete archived Chapter 9 programs until QUREO supplies its model answer', () => {
  const answers = {
    '511009040': {
      type: 'description',
      answer_code: 'a = 5\nb = 10\nif a == 5 or b == 10:\n    print("The condition is met")'
    },
    '511009050': {
      type: 'description',
      answer_code: 'a = 4\nb = 3\nif a >= 2 and b >= 3:\n    print("The condition is met")'
    }
  };

  assert.deepEqual(getQuestionAnswer({
    question: {
      id: 511009040,
      type: 'description',
      content: 'أنهي سطر يتحط مكان الفراغ؟\na = 5\nb = 10\n____'
    }
  }, answers), {
    type: 'description',
    answer_code: 'a = 5\nb = 10\nif a == 5 or b == 10:\n    print("The condition is met")'
  });

  assert.deepEqual(getQuestionAnswer({
    question: {
      id: 511009050,
      type: 'description',
      content: 'كمّل السطر الناقص.\na = 4\nb = 3\n____'
    }
  }, answers), {
    type: 'description',
    answer_code: 'a = 4\nb = 3\nif a >= 2 and b >= 3:\n    print("The condition is met")'
  });
});


test('resolves archived answers when QUREO uses alternate answer type names and nested options', () => {
  const answers = {
    '511021030': {
      type: 'description',
      answer_code: 'math = 100\\nenglish = 100\\nif math == 100:\\n    print("Math is 100 points")\\nif english == 100:\\n    print("Math and English are 100 points")'
    },
    '511021050': {
      type: 'choice',
      choice_id: 5110210501
    }
  };

  assert.deepEqual(getQuestionAnswer({
    question: { id: 511021030, type: 'programming' },
    choices: []
  }, answers), {
    type: 'description',
    answer_code: answers['511021030'].answer_code
  });

  assert.deepEqual(getQuestionAnswer({
    question: {
      id: 511021050,
      type: 'single_select',
      options: [{ id: 5110210501 }, { id: 5110210502 }]
    }
  }, answers), {
    type: 'choice',
    choice_id: 5110210501
  });
});

test('does not accept an archived choice when the live option IDs disagree', () => {
  assert.equal(getQuestionAnswer({
    question: {
      id: 511021050,
      type: 'single_select',
      options: [{ id: 5110210502 }, { id: 5110210503 }]
    }
  }, {
    '511021050': { type: 'choice', choice_id: 5110210501 }
  }), null);
});

test('infers description answers from an answer-capable question with no choice options', () => {
  assert.deepEqual(getQuestionAnswer({
    question: { id: 511021030, type: 'fill_in_the_blank' },
    options: []
  }, {
    '511021030': { type: 'description', answer_code: 'print("ok")' }
  }), {
    type: 'description',
    answer_code: 'print("ok")'
  });
});


test('accepts an archived description when QUREO includes non-answer option metadata', () => {
  const answers = {
    '511021030': {
      type: 'description',
      answer_code: 'math = 100\\nenglish = 100\\nif math == 100:\\n    print("Math is 100 points")'
    }
  };

  assert.deepEqual(getQuestionAnswer({
    question: { id: 511021030, type: 'fill_in_the_blank', options: [{ label: 'Code editor' }] }
  }, answers), {
    type: 'description',
    answer_code: answers['511021030'].answer_code
  });
});

test('matches community choice IDs stored under choice_id or option_id', () => {
  const answers = {
    '511021050': { type: 'choice', choice_id: 5110210501 }
  };

  assert.deepEqual(getQuestionAnswer({
    question: {
      id: 511021050,
      type: 'single_select',
      options: [{ choice_id: 5110210501 }, { option_id: 5110210502 }]
    }
  }, answers), {
    type: 'choice',
    choice_id: 5110210501
  });
});

test('keeps rejecting community answers when the live question type conflicts', () => {
  assert.equal(getQuestionAnswer({
    question: { id: 511021030, type: 'single_select' },
    options: [{ id: 5110210301 }]
  }, {
    '511021030': { type: 'description', answer_code: 'print("wrong type")' }
  }), null);
});


test('syncs the bundled community answer bank without requiring network access', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'qstudy-community-'));
  const outputPath = path.join(directory, 'community-answers.json');
  try {
    const result = await syncCommunityAnswers({
      outputPath,
      fetchImpl: async () => { throw new Error('Network access should not be used for bundled data.'); }
    });
    assert.equal(result.answerCount, 884);
    assert.equal(result.chapterCount, 143);
    assert.ok(fs.existsSync(outputPath));
    assert.equal(JSON.parse(fs.readFileSync(outputPath, 'utf8'))['30001']['30001010'][0], 'choice');
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});


test('indexes safe JavaScript answers by exact prompt and preserves source metadata', () => {
  const promptAnswers = loadCommunityPromptAnswers();
  assert.ok(Object.keys(promptAnswers).length >= 80);
  assert.ok(Object.values(promptAnswers).every(answer => answer.source === 'ahmedramey1985-collab/Qureo-Solver'));

  const codePrompt = 'أدخل نفس البرنامج كما في الأسفل.\nconsole.log("Hello");';
  assert.deepEqual(getQuestionAnswer({
    question: { id: 999001, type: 'description', content: codePrompt }
  }, { __promptAnswers: promptAnswers }), {
    type: 'description',
    answer_code: 'console.log("Hello");'
  });

  const choicePrompt = 'اختر البرنامج الصحيح لعرض "Hello" في وحدة التحكم.';
  assert.deepEqual(getQuestionAnswer({
    question: { id: 999002, type: 'choice', content: choicePrompt },
    choices: [{ id: 99900201, text: 'console.log("Hello");' }, { id: 99900202, text: 'console.log("Hi");' }]
  }, { __promptAnswers: promptAnswers }), {
    type: 'choice',
    choice_id: 99900201
  });

  assert.equal(getQuestionAnswer({
    question: { id: 999003, type: 'choice', content: choicePrompt + ' سؤال مختلف' },
    choices: [{ id: 99900301, text: 'console.log("Hello");' }]
  }, { __promptAnswers: promptAnswers }), null);

  assert.equal(getQuestionAnswer({
    question: { id: 999004, type: 'choice', content: choicePrompt },
    choices: [{ id: 99900401, text: 'console.log("Hello");' }, { id: 99900402, text: 'console.log("Hello");' }]
  }, { __promptAnswers: promptAnswers }), null);

  assert.deepEqual(getQuestionAnswer({
    question: { id: 999005, type: 'description', content: codePrompt }
  }, {
    __promptAnswers: promptAnswers,
    999005: { type: 'description', answer_code: 'print("course-specific")' }
  }), {
    type: 'description',
    answer_code: 'print("course-specific")'
  });
});
