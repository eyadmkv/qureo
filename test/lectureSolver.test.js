import assert from 'node:assert/strict';
import test from 'node:test';
import { buildPythonTalkAnswer, solvePythonLecture } from '../src/lectureSolver.js';
import { solveChapter } from '../src/solver.js';

const lectureId = '7001';
const chapterId = '700';

function response(payload, status = 200) {
  return new Response(payload === null ? '' : JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

function codeTalk(id, answer, prompt = 'Print the greeting') {
  return {
    id,
    type: 'try',
    body: {
      question: { text: prompt },
      codes: [{ editable: true, lang: 'python', model_answer: answer }]
    }
  };
}

function createClient({ talks, initialTalks = [], rejectedTalkId = null, ungradedFalseTalkId = null, studentProgressNotFound = false, assessment = null } = {}) {
  const saved = new Map(initialTalks.map(row => [
    String(row.talk_id ?? row.id),
    row.value ?? row
  ]));
  const calls = [];
  let assessmentAttempt = 0;
  const client = {
    async request(url, options = {}) {
      const parsed = new URL(url);
      const method = String(options.method || 'GET').toUpperCase();
      calls.push({ method, path: parsed.pathname, body: options.body ? JSON.parse(options.body) : null });

      if (parsed.pathname === '/api/study/lectures/' + lectureId && method === 'GET') {
        return response({ lecture: { id: lectureId }, talks });
      }

      if (parsed.pathname === '/api/study/students/lectures/' + lectureId && method === 'PUT') {
        return response({});
      }

      if (parsed.pathname === '/api/study/students/lectures/' + lectureId && method === 'GET') {
        if (studentProgressNotFound) return response({ message: 'Not found' }, 404);
        return response({
          talks: [...saved.entries()].map(([talk_id, value]) => ({ talk_id, value }))
        });
      }

      if (assessment && parsed.pathname === '/api/study/students/chapters/' + chapterId + '/test' && method === 'PUT') {
        assessmentAttempt++;
        return response({});
      }

      const assessmentMatch = parsed.pathname.match(/\/api\/study\/students\/review-questions\/(\d+)\/answer\/description$/u);
      if (assessment && assessmentMatch && method === 'PUT') {
        assessment.answers.push({
          questionId: assessmentMatch[1],
          attempt: assessmentAttempt,
          body: JSON.parse(options.body)
        });
        return response({ result: { correct: assessmentAttempt > 1 } });
      }

      const talkMatch = parsed.pathname.match(/\/api\/study\/students\/lecture-talks\/(\d+)$/u);
      if (talkMatch && method === 'PUT') {
        if (talkMatch[1] === String(rejectedTalkId)) {
          return response({ result: { correct: false } });
        }
        const submitted = JSON.parse(options.body).value;
        if (talkMatch[1] === String(ungradedFalseTalkId)) {
          saved.set(talkMatch[1], { ...submitted, correct: false });
          return response({ result: { correct: false } });
        }
        saved.set(talkMatch[1], submitted);
        return response({ result: { accepted: true } });
      }

      if (parsed.pathname === '/api/study/students/lectures/' + lectureId + '/complete' && method === 'PUT') {
        return response({});
      }

      throw new Error('Unexpected ' + method + ' ' + parsed.pathname);
    },
    async json(pathname) {
      if (assessment && pathname === '/students/chapters/' + chapterId + '/review/result') {
        return {
          result: {
            correct_count: assessmentAttempt > 1 ? 1 : 0,
            description_results: [{
              question_id: '79999',
              model_answer: assessment.modelAnswer
            }]
          }
        };
      }
      throw new Error('Unexpected JSON GET ' + pathname);
    }
  };

  return { client, calls, saved };
}

test('builds a full Python code answer from the QUREO model answer', () => {
  const result = buildPythonTalkAnswer(codeTalk('1', 'print("hello")'));

  assert.deepEqual(result, {
    required: true,
    source: 'QUREO model answer',
    payload: {
      value: {
        try: {
          lang: 'python',
          answer: 'print("hello")'
        }
      }
    }
  });
});

test('builds partial Python answers from each QUREO placeholder model answer', () => {
  const result = buildPythonTalkAnswer({
    id: '2',
    type: 'try_partial',
    body: {
      codes: [{
        lang: 'python',
        placeholders: [
          { name: 'fitbBlock1', model_answer: 'print' },
          { name: 'fitbBlock2', alternative_code: '"hello"' }
        ]
      }]
    }
  });

  assert.deepEqual(result.payload, {
    value: {
      try_partial: {
        lang: 'python',
        answers: [
          { name: 'fitbBlock1', code: 'print' },
          { name: 'fitbBlock2', code: '"hello"' }
        ]
      }
    }
  });
});

test('uses a unique explicitly correct choice and selects the first option for surveys', () => {
  const choice = buildPythonTalkAnswer({
    id: '3',
    type: 'choice_question',
    body: {
      choices: [
        { id: 10, value: 'wrong', text: 'Wrong', correct: false },
        { id: 11, value: 'right', text: 'Right', correct: true }
      ]
    }
  });
  assert.deepEqual(choice.payload, {
    value: { choice_question: { value: 'right' } }
  });

  const survey = buildPythonTalkAnswer({
    id: '4',
    type: 'choice_survey',
    body: {
      choices: [{ value: 'yes', correct: true }, { value: 'no' }]
    }
  });
  assert.equal(survey.ungraded, true);
  assert.equal(survey.source, 'QUREO ungraded survey (first available option)');
  assert.deepEqual(survey.payload, {
    value: { choice_question: { value: 'yes' } }
  });
});

test('selects the first available option for any survey and requires a usable choice value', () => {
  const survey = {
    id: '51100106016',
    type: 'choice_survey',
    body: {
      question: { text: 'هل كل شيء ممتاز حتى الآن؟' },
      choices: [
        { id: 601, value: 'جيد', text: 'جيد' },
        { id: 602, value: 'ممتاز', text: 'ممتاز.' }
      ]
    }
  };
  const result = buildPythonTalkAnswer(survey);

  assert.equal(result.ungraded, true);
  assert.deepEqual(result.payload, {
    value: { choice_question: { value: 'جيد' } }
  });

  const unrelatedSurvey = buildPythonTalkAnswer({
    ...survey,
    id: '51100201012'
  });
  assert.deepEqual(unrelatedSurvey.payload, {
    value: { choice_question: { value: 'جيد' } }
  });

  const noUsableOption = buildPythonTalkAnswer({
    ...survey,
    body: { choices: [{ text: 'No value' }] }
  });
  assert.equal(noUsableOption.payload, undefined);
  assert.match(noUsableOption.reason, /usable choice value/u);
});

test('submits the first available survey response and continues', async () => {
  const survey = {
    id: '51100106016',
    type: 'choice_survey',
    body: {
      question: { text: 'هل كل شيء ممتاز حتى الآن؟' },
      choices: [
        { id: 611, value: 'جيد', text: 'جيد' },
        { id: 612, value: 'ممتاز', text: 'ممتاز' }
      ]
    }
  };
  const { client, calls } = createClient({
    talks: [
      survey,
      codeTalk('95', 'print("after survey")')
    ]
  });

  const result = await solvePythonLecture(client, chapterId, { id: lectureId });

  assert.deepEqual(result, {
    dryRun: false,
    required: 2,
    solved: 2,
    alreadyAnswered: 0,
    completed: true
  });
  assert.deepEqual(
    calls.find(call => call.path.endsWith('/lecture-talks/51100106016')).body,
    { value: { choice_question: { value: 'جيد' } } }
  );
  assert.equal(calls.some(call => call.path.endsWith('/lecture-talks/95')), true);
  assert.equal(calls.at(-1).path, '/api/study/students/lectures/' + lectureId + '/complete');
});

test('selects the first option for a known ungraded Chapter 1 lesson choice', () => {
  for (const id of ['51100101008', '51100102021', '51100104004']) {
    const result = buildPythonTalkAnswer({
      id,
      type: 'choice_question',
      body: {
        choices: [
          { id: 301, value: 'first' },
          { id: 302, value: 'second' },
          { id: 303, value: 'third' }
        ]
      }
    });

    assert.equal(result.ungraded, true);
    assert.equal(result.source, 'Python lesson practice choice (first available option)');
    assert.deepEqual(result.payload, {
      value: { choice_question: { value: 'first' } }
    });
  }
});

test('selects the first available option for known ungraded talks with two options', () => {
  for (const id of ['51100101008', '51100102021', '51100104004']) {
    const result = buildPythonTalkAnswer({
      id,
      type: 'choice_question',
      body: {
        question: {
          choices: [
            { choice: { id: 371, text: 'first visible option' } },
            { choice: { id: 372, text: 'second visible option' } }
          ]
        }
      }
    });

    assert.equal(result.ungraded, true);
    assert.deepEqual(result.payload, {
      value: { choice_question: { value: '371' } }
    });
  }
});

test('skips malformed options and selects the first option with a usable value', () => {
  const result = buildPythonTalkAnswer({
    id: '51100101008',
    type: 'choice_question',
    body: {
      choices: [
        { text: 'unusable option without an identifier' },
        { option: { id: 381, text: 'first usable option' } },
        { option: { id: 382, text: 'second usable option' } }
      ]
    }
  });

  assert.equal(result.ungraded, true);
  assert.deepEqual(result.payload, {
    value: { choice_question: { value: '381' } }
  });

  const noUsableOption = buildPythonTalkAnswer({
    id: '51100101008',
    type: 'choice_question',
    body: {
      choices: [
        { text: 'first' },
        { label: 'second' }
      ]
    }
  });
  assert.equal(noUsableOption.payload, undefined);
  assert.match(noUsableOption.reason, /usable choice value/u);
});

test('reads lesson choices nested under either question field', () => {
  const bodyQuestion = buildPythonTalkAnswer({
    id: '51100101008',
    type: 'choice_question',
    body: {
      question: {
        text: 'Choose any option',
        choices: [
          { id: 341, value: 'first' },
          { id: 342, value: 'second' },
          { id: 343, value: 'third' }
        ]
      }
    }
  });
  assert.equal(bodyQuestion.ungraded, true);
  assert.deepEqual(bodyQuestion.payload, {
    value: { choice_question: { value: 'first' } }
  });

  const topLevelQuestion = buildPythonTalkAnswer({
    id: '51100101008',
    type: 'choice_question',
    question: {
      options: [
        { option: { id: 344, text: 'nested option' } },
        { option: { id: 345, text: 'another option' } },
        { option: { id: 346, text: 'third option' } }
      ]
    }
  });
  assert.equal(topLevelQuestion.ungraded, true);
  assert.deepEqual(topLevelQuestion.payload, {
    value: { choice_question: { value: '344' } }
  });
});

test('finds deeply nested Python lesson options and option identifiers', () => {
  const result = buildPythonTalkAnswer({
    id: '51100101008',
    body: {
      question: {
        data: {
          question: {
            multiple_choice: {
              options: [
                { option: { choice: { id: 951, text: 'first nested option' } } },
                { option: { choice: { id: 952, text: 'second nested option' } } },
                { option: { choice: { id: 953, text: 'third nested option' } } }
              ]
            }
          }
        }
      }
    }
  });

  assert.equal(result.ungraded, true);
  assert.deepEqual(result.payload, {
    value: { choice_question: { value: '951' } }
  });
});

test('detects correct flags and feedback through nested Python choice objects', () => {
  const result = buildPythonTalkAnswer({
    id: 'nested-correct',
    type: 'choice_question',
    body: {
      question: {
        data: {
          options: [
            { option: { choice: { id: 961, text: 'wrong', correct: false } } },
            { option: { choice: { id: 962, text: 'right', after_talks: [{ body: { text: 'أحسنت! إجابة صحيحة.' } }] } } }
          ]
        }
      }
    }
  });

  assert.deepEqual(result.payload, {
    value: { choice_question: { value: '962' } }
  });
});

test('keeps arbitrary-choice submission limited to the known ungraded talk IDs', () => {
  const otherThreeOptionChoice = buildPythonTalkAnswer({
    id: '51100101009',
    type: 'choice_question',
    body: {
      choices: [
        { id: 311, value: 'first' },
        { id: 312, value: 'second' },
        { id: 313, value: 'third' }
      ]
    }
  });
  assert.equal(otherThreeOptionChoice.payload, undefined);

  const explicitlyGraded = buildPythonTalkAnswer({
    id: '51100101008',
    type: 'choice_question',
    body: {
      choices: [
        { id: 321, value: 'first', correct: false },
        { id: 322, value: 'second', correct: false },
        { id: 323, value: 'third', correct: false }
      ]
    }
  });
  assert.equal(explicitlyGraded.ungraded, true);
  assert.deepEqual(explicitlyGraded.payload, {
    value: { choice_question: { value: 'first' } }
  });

  const feedback = buildPythonTalkAnswer({
    id: '51100101008',
    type: 'choice_question',
    body: {
      choices: [
        { id: 331, value: 'first', after_talks: [{ body: { text: 'Try again.' } }] },
        { id: 332, value: 'second' },
        { id: 333, value: 'third' }
      ]
    }
  });
  assert.equal(feedback.ungraded, true);
  assert.deepEqual(feedback.payload, {
    value: { choice_question: { value: 'first' } }
  });
});

test('uses unambiguous teacher praise in after_talks as the correct choice signal', () => {
  const result = buildPythonTalkAnswer({
    id: '4a',
    type: 'choice_question',
    body: {
      choices: [
        {
          id: 4101,
          value: 'first',
          after_talks: [{ body: { serif: 'أحسنت! هذه إجابة صحيحة.' } }]
        },
        {
          id: 4102,
          value: 'second',
          after_talks: [{ body: { serif: 'حاول مرة أخرى.' } }]
        }
      ]
    }
  });

  assert.deepEqual(result.payload, {
    value: { choice_question: { value: 'first' } }
  });

  const negative = buildPythonTalkAnswer({
    id: '4c-negative',
    type: 'choice_question',
    body: {
      choices: [
        { id: 4251, value: 'first', after_talks: [{ body: { serif: "That's not correct." } }] },
        { id: 4252, value: 'second', after_talks: [{ body: { serif: 'Try again.' } }] }
      ]
    }
  });
  assert.equal(negative.payload, undefined);

  const ambiguous = buildPythonTalkAnswer({
    id: '4b',
    type: 'choice_question',
    body: {
      choices: [
        { id: 4201, value: 'first', after_talks: [{ body: { serif: 'Correct!' } }] },
        { id: 4202, value: 'second', after_talks: [{ body: { serif: 'Great job!' } }] }
      ]
    }
  });
  assert.equal(ambiguous.payload, undefined);
});

test('uses a talk-ID choice record only when its stored option ID matches live QUREO choices', () => {
  const talk = {
    id: '51100102022',
    type: 'choice_question',
    body: {
      choices: [
        { id: 4301, value: 'أول اختيار' },
        { id: 4302, value: 'أكثر من 100 نوع' }
      ]
    }
  };

  const matched = buildPythonTalkAnswer(talk, [], {
    kind: 'choice',
    choice_id: 4302
  });
  assert.equal(matched.source, 'Python lesson talk archive (choice ID)');
  assert.deepEqual(matched.payload, {
    value: { choice_question: { value: 'أكثر من 100 نوع' } }
  });

  const stale = buildPythonTalkAnswer(talk, [], {
    kind: 'choice',
    choice_id: 9999
  });
  assert.equal(stale.payload, undefined);
});

test('maps talk-archive text to one exact live choice label', () => {
  const talk = {
    id: '51100104005',
    type: 'choice_question',
    body: {
      choices: [
        { id: 4401, value: 'المحرر' },
        { id: 4402, value: 'وحدة التحكم' }
      ]
    }
  };

  const result = buildPythonTalkAnswer(talk, [], {
    kind: 'code',
    value: 'المحرر'
  });
  assert.equal(result.source, 'Python lesson talk archive (exact option text)');
  assert.deepEqual(result.payload, {
    value: { choice_question: { value: 'المحرر' } }
  });

  const ambiguous = buildPythonTalkAnswer({
    ...talk,
    body: {
      choices: [
        { id: 4401, value: 'المحرر' },
        { id: 4402, value: 'المحرر' }
      ]
    }
  }, [], {
    kind: 'code',
    value: 'المحرر'
  });
  assert.equal(ambiguous.payload, undefined);
});

test('uses an exact talk-ID archive code answer when the guide cannot match the prompt', () => {
  const answer = '#This is a practice memo\nprint("Good morning")\nprint("Hello")\nprint("Good evening")';
  const result = buildPythonTalkAnswer({
    id: '51100105006',
    type: 'try',
    body: {
      question: { text: 'أضف تعليقًا في بداية البرنامج، ثم اطبع Good morning وHello وGood evening.' },
      codes: [{ lang: 'python' }]
    }
  }, [], { kind: 'code', value: answer });

  assert.equal(result.source, 'Python lesson talk archive (exact talk ID)');
  assert.deepEqual(result.payload, {
    value: {
      try: {
        lang: 'python',
        answer
      }
    }
  });
});

test('matches a Python guide answer only when the exercise prompt is specific and unambiguous', () => {
  const prompt = 'What does the len function return for a list of values?';
  const guide = [{
    question: prompt,
    answer: 'print(len(values))',
    lesson_title: 'Working with lists'
  }];
  const result = buildPythonTalkAnswer({
    id: '5',
    type: 'try',
    body: {
      question: { text: prompt },
      codes: [{ lang: 'python' }]
    }
  }, guide);

  assert.equal(result.source, 'python answer guide');
  assert.equal(result.payload.value.try.answer, 'print(len(values))');

  const ambiguous = buildPythonTalkAnswer({
    id: '6',
    type: 'try',
    body: {
      question: { text: prompt },
      codes: [{ lang: 'python' }]
    }
  }, [
    ...guide,
    { ...guide[0], answer: 'print(len(items))' }
  ]);
  assert.equal(ambiguous.payload, undefined);
});

test('submits ordered Python exercises and refreshes saved state before moving to the next', async () => {
  const { client, calls } = createClient({
    talks: [
      { id: '30', type: 'teacher', body: { serif: 'Introduction' } },
      codeTalk('31', 'print("first")', 'Print the first value'),
      {
        id: '32',
        type: 'choice_question',
        body: {
          choices: [
            { id: 3201, value: 'wrong', correct: false },
            { id: 3202, value: 'right', correct: true }
          ]
        }
      }
    ]
  });

  const result = await solvePythonLecture(client, chapterId, { id: lectureId, title: 'Lesson' });

  assert.deepEqual(result, {
    dryRun: false,
    required: 2,
    solved: 2,
    alreadyAnswered: 0,
    completed: true
  });
  assert.deepEqual(calls.map(call => call.method + ' ' + call.path), [
    'PUT /api/study/students/lectures/' + lectureId,
    'GET /api/study/lectures/' + lectureId,
    'GET /api/study/students/lectures/' + lectureId,
    'PUT /api/study/students/lecture-talks/31',
    'GET /api/study/students/lectures/' + lectureId,
    'PUT /api/study/students/lecture-talks/32',
    'GET /api/study/students/lectures/' + lectureId,
    'PUT /api/study/students/lectures/' + lectureId + '/complete'
  ]);
  assert.deepEqual(calls.find(call => call.path.endsWith('/lecture-talks/31')).body, {
    value: { try: { lang: 'python', answer: 'print("first")' } }
  });
  assert.deepEqual(calls.find(call => call.path.endsWith('/lecture-talks/32')).body, {
    value: { choice_question: { value: 'right' } }
  });
});

test('submits the first option when QUREO nests an ungraded lesson choice under its question', async () => {
  const { client, calls } = createClient({
    talks: [{
      id: '51100101008',
      type: 'choice_question',
      body: {
        question: {
          choices: [
            { id: 3501, value: 'first', correct: false },
            { id: 3502, value: 'second', correct: false },
            { id: 3503, value: 'third', correct: false }
          ]
        }
      }
    }]
  });

  const result = await solvePythonLecture(client, chapterId, { id: lectureId });

  assert.equal(result.solved, 1);
  assert.deepEqual(
    calls.find(call => call.path.endsWith('/lecture-talks/51100101008')).body,
    { value: { choice_question: { value: 'first' } } }
  );
  assert.equal(calls.at(-1).path, '/api/study/students/lectures/' + lectureId + '/complete');
});

test('accepts a persisted known ungraded choice when QUREO exposes false grading flags', async () => {
  const { client, calls } = createClient({
    talks: [{
      id: '51100101008',
      type: 'choice_question',
      body: {
        choices: [
          { id: 3551, value: 'first', correct: false },
          { id: 3552, value: 'second', correct: false },
          { id: 3553, value: 'third', correct: false }
        ]
      }
    }],
    ungradedFalseTalkId: '51100101008'
  });

  const result = await solvePythonLecture(client, chapterId, { id: lectureId });

  assert.equal(result.solved, 1);
  assert.equal(result.completed, true);
  assert.deepEqual(
    calls.find(call => call.path.endsWith('/lecture-talks/51100101008')).body,
    { value: { choice_question: { value: 'first' } } }
  );
  assert.equal(calls.at(-1).path, '/api/study/students/lectures/' + lectureId + '/complete');
});

test('stops immediately when QUREO rejects an exercise and leaves later tasks untouched', async () => {
  const { client, calls } = createClient({
    talks: [
      codeTalk('41', 'print("first")'),
      codeTalk('42', 'print("second")')
    ],
    rejectedTalkId: '41'
  });

  await assert.rejects(
    solvePythonLecture(client, chapterId, { id: lectureId }),
    /QUREO rejected exercise 41/u
  );

  assert.equal(calls.some(call => call.path.endsWith('/lecture-talks/42')), false);
  assert.equal(calls.some(call => call.path.endsWith('/lectures/' + lectureId + '/complete')), false);
});



test('runs the unchanged starter code for the known run-only Python exercise', async () => {
  const prompt = 'ابحث عن الأخطاء في البرنامج. إذا وجدت خطأً، فاضغط على "تشغيل الكود".';
  const { client, calls } = createClient({
    talks: [
      {
        id: '51100104017',
        type: 'try',
        body: {
          question: { text: prompt },
          codes: [{ lang: 'python' }]
        }
      },
      codeTalk('83', 'print("after run-only exercise")')
    ]
  });
  const browserCalls = [];
  const lectureBrowser = {
    async runCodeExercise(lessonId, lectureUrl, options) {
      browserCalls.push({ lessonId, lectureUrl, options });
      return { clicked: true };
    }
  };

  const result = await solvePythonLecture(client, chapterId, { id: lectureId }, {
    lectureBrowser
  });

  assert.deepEqual(result, {
    dryRun: false,
    required: 2,
    solved: 2,
    alreadyAnswered: 0,
    completed: true
  });
  assert.deepEqual(browserCalls, [{
    lessonId: lectureId,
    lectureUrl: 'https://me-tp.qureo.education/chapter/700/lecture/7001',
    options: { talkId: '51100104017', prompt }
  }]);
  assert.equal(calls.some(call => call.method === 'PUT' &&
    call.path.endsWith('/lecture-talks/51100104017')), false);
  assert.equal(calls.some(call => call.method === 'PUT' &&
    call.path.endsWith('/lecture-talks/83')), true);
  assert.equal(calls.at(-1).path, '/api/study/students/lectures/' + lectureId + '/complete');
});

test('runs the unchanged starter code for the exact run-only exercise in lesson 6', async () => {
  const prompt = 'انقر على "تشغيل الكود" دون تعديل البرنامج.';
  const { client, calls } = createClient({
    talks: [
      {
        id: '51100105009',
        type: 'try',
        body: {
          question: { text: prompt },
          codes: [{ lang: 'python' }]
        }
      },
      codeTalk('84', 'print("after lesson 6 run-only exercise")')
    ]
  });
  const browserCalls = [];
  const lectureBrowser = {
    async runCodeExercise(lessonId, lectureUrl, options) {
      browserCalls.push({ lessonId, lectureUrl, options });
      return { clicked: true };
    }
  };

  const result = await solvePythonLecture(client, chapterId, { id: lectureId }, {
    lectureBrowser
  });

  assert.deepEqual(result, {
    dryRun: false,
    required: 2,
    solved: 2,
    alreadyAnswered: 0,
    completed: true
  });
  assert.deepEqual(browserCalls, [{
    lessonId: lectureId,
    lectureUrl: 'https://me-tp.qureo.education/chapter/700/lecture/7001',
    options: { talkId: '51100105009', prompt }
  }]);
  assert.equal(calls.some(call => call.method === 'PUT' &&
    call.path.endsWith('/lecture-talks/51100105009')), false);
  assert.equal(calls.some(call => call.method === 'PUT' &&
    call.path.endsWith('/lecture-talks/84')), true);
  assert.equal(calls.at(-1).path, '/api/study/students/lectures/' + lectureId + '/complete');
});

test('runs the unchanged starter code for the second run-only Python exercise group', async () => {
  const prompt = 'افحص الكود واضغط تشغيل الكود دون تعديل الأسطر.';
  const { client, calls } = createClient({
    talks: [
      {
        id: '51100203005',
        type: 'try',
        body: {
          question: { text: prompt },
          codes: [{ lang: 'python' }]
        }
      },
      codeTalk('85', 'print("after second run-only group")')
    ]
  });
  const browserCalls = [];
  const lectureBrowser = {
    async runCodeExercise(lessonId, lectureUrl, options) {
      browserCalls.push({ lessonId, lectureUrl, options });
      return { clicked: true };
    }
  };

  const result = await solvePythonLecture(client, chapterId, { id: lectureId }, {
    lectureBrowser
  });

  assert.equal(result.solved, 2);
  assert.deepEqual(browserCalls, [{
    lessonId: lectureId,
    lectureUrl: 'https://me-tp.qureo.education/chapter/700/lecture/7001',
    options: { talkId: '51100203005', prompt }
  }]);
  assert.equal(calls.some(call => call.method === 'PUT' &&
    call.path.endsWith('/lecture-talks/51100203005')), false);
  assert.equal(calls.some(call => call.method === 'PUT' &&
    call.path.endsWith('/lecture-talks/85')), true);
});

test('skips the run-only Python exercise when QUREO already exposes its execution flag', async () => {
  const { client, calls } = createClient({
    talks: [{
      id: '51100104017',
      type: 'try',
      body: {
        question: { text: 'ابحث عن الأخطاء في البرنامج' },
        codes: [{ lang: 'python' }]
      }
    }],
    initialTalks: [{
      talk_id: '51100104017',
      value: { executed: true }
    }]
  });
  const lectureBrowser = {
    async runCodeExercise() {
      assert.fail('The browser should not rerun an exercise QUREO already marks as executed.');
    }
  };

  const result = await solvePythonLecture(client, chapterId, { id: lectureId }, {
    lectureBrowser
  });

  assert.equal(result.alreadyAnswered, 1);
  assert.equal(result.solved, 0);
  assert.equal(result.completed, true);
  assert.equal(calls.some(call => call.path.endsWith('/lecture-talks/51100104017')), false);
});

test('stops when QUREO does not confirm the exact Run code button click', async () => {
  const { client, calls } = createClient({
    talks: [
      {
        id: '51100104017',
        type: 'try',
        body: {
          question: { text: 'ابحث عن الأخطاء في البرنامج' },
          codes: [{ lang: 'python' }]
        }
      },
      codeTalk('83', 'print("must not run")')
    ]
  });
  const lectureBrowser = {
    async runCodeExercise() {
      return {
        clicked: false,
        successfulWrites: [{
          method: 'PUT',
          path: '/api/study/students/lectures/7001',
          status: 200
        }]
      };
    }
  };

  await assert.rejects(
    solvePythonLecture(client, chapterId, { id: lectureId }, { lectureBrowser }),
    /QUREO did not confirm the Run code action/u
  );
  assert.equal(calls.some(call => call.path.endsWith('/lecture-talks/83')), false);
  assert.equal(calls.some(call => call.path.endsWith('/lectures/' + lectureId + '/complete')), false);
});

test('stops at an exercise with no confident answer instead of submitting placeholders', async () => {
  const { client, calls } = createClient({
    talks: [
      { id: '51', type: 'try', body: { question: { text: 'Unknown task' }, codes: [{ lang: 'python' }] } },
      codeTalk('52', 'print("later")')
    ]
  });

  await assert.rejects(
    solvePythonLecture(client, chapterId, { id: lectureId }),
    /exercise 51/u
  );

  assert.equal(calls.some(call => call.method === 'PUT' && call.path.includes('/lecture-talks/')), false);
  assert.equal(calls.some(call => call.path.endsWith('/lectures/' + lectureId + '/complete')), false);
});

test('skips an already-saved matching answer but still processes the next exercise', async () => {
  const { client, calls } = createClient({
    talks: [
      codeTalk('61', 'print("saved")'),
      codeTalk('62', 'print("new")')
    ],
    initialTalks: [{
      talk_id: '61',
      value: { try: { lang: 'python', answer: 'print("saved")' } }
    }]
  });

  const result = await solvePythonLecture(client, chapterId, { id: lectureId });

  assert.equal(result.alreadyAnswered, 1);
  assert.equal(result.solved, 1);
  assert.equal(calls.some(call => call.path.endsWith('/lecture-talks/61')), false);
  assert.equal(calls.some(call => call.path.endsWith('/lecture-talks/62')), true);
  assert.equal(calls.at(-1).path, '/api/study/students/lectures/' + lectureId + '/complete');
});

test('uses a talk-ID archive answer for its matching lecture exercise', async () => {
  const choiceId = 811;
  const { client, calls } = createClient({
    talks: [{
      id: '8111',
      type: 'choice_question',
      body: {
        choices: [
          { id: choiceId, value: 'verified-choice' },
          { id: 812, value: 'other-choice' }
        ]
      }
    }]
  });

  const result = await solvePythonLecture(
    client,
    chapterId,
    { id: lectureId },
    {
      talkAnswers: {
        '8111': { kind: 'choice', choice_id: choiceId }
      }
    }
  );

  assert.equal(result.solved, 1);
  assert.deepEqual(
    calls.find(call => call.path.endsWith('/lecture-talks/8111')).body,
    { value: { choice_question: { value: 'verified-choice' } } }
  );
});

test('uses talk answers only for their exact talk IDs', async () => {
  const { client, calls } = createClient({
    talks: [
      {
        id: '8211',
        type: 'choice_question',
        body: { choices: [{ id: 821, value: 'first' }, { id: 822, value: 'second' }] }
      },
      {
        id: '8212',
        type: 'choice_question',
        body: { choices: [{ id: 823, value: 'third' }, { id: 824, value: 'fourth' }] }
      }
    ]
  });

  await assert.rejects(
    solvePythonLecture(client, chapterId, { id: lectureId }, {
      talkAnswers: {
        '8211': { kind: 'choice', choice_id: 821 }
      }
    }),
    /exercise 8212/u
  );
  assert.equal(calls.some(call => call.path.endsWith('/lecture-talks/8211')), true);
  assert.equal(calls.some(call => call.path.endsWith('/lecture-talks/8212')), false);
});

test('dry-run uses GET requests only and stops previewing after the first unresolved task', async () => {
  const { client, calls } = createClient({
    talks: [
      codeTalk('71', 'print("ready")'),
      { id: '72', type: 'try', body: { question: { text: 'Unknown task' }, codes: [{ lang: 'python' }] } },
      codeTalk('73', 'print("not reached")')
    ]
  });
  const messages = [];

  const result = await solvePythonLecture(client, chapterId, { id: lectureId }, {
    dryRun: true,
    onProgress: message => messages.push(message)
  });

  assert.equal(result.dryRun, true);
  assert.equal(result.solved, 1);
  assert.ok(calls.every(call => call.method === 'GET'));
  assert.match(messages.join('\n'), /exercise 71/u);
  assert.match(messages.join('\n'), /exercise 72/u);
  assert.doesNotMatch(messages.join('\n'), /exercise 73/u);
});


test('passes talk-ID answer records into Python lesson solving', async () => {
  const choiceId = 9101;
  const assessment = {
    modelAnswer: 'print("official assessment answer")',
    answers: []
  };
  const { client, calls } = createClient({
    talks: [{
      id: '91011',
      type: 'choice_question',
      body: {
        choices: [
          { id: choiceId, value: 'verified' },
          { id: 9102, value: 'other' }
        ]
      }
    }],
    assessment
  });

  const result = await solveChapter(
    client,
    { id: chapterId, seq: 1, name: 'Introduction', test_type: 'review' },
    { lectures: [{ id: lectureId, title: 'Lesson' }] },
    [{ question: { id: '79999', type: 'description' } }],
    {},
    {
      dryRun: false,
      lessonsAlreadyCompleted: false,
      courseId: 'python_short_ar',
      allowBootstrapAnswers: true,
      pythonGuideAnswers: [],
      pythonTalkAnswers: {
        '91011': { kind: 'choice', choice_id: choiceId }
      },
      onProgress: () => {}
    }
  );

  assert.equal(result.correct, 1);
  assert.deepEqual(
    calls.find(call => call.path.endsWith('/lecture-talks/91011')).body,
    { value: { choice_question: { value: 'verified' } } }
  );
  assert.deepEqual(
    assessment.answers.map(answer => answer.body.answer_code),
    ['print(1)', 'print("official assessment answer")']
  );
});

test('completes Python lesson exercises before bootstrapping a missing assessment answer', async () => {
  const modelAnswer = 'print("official QUREO answer")';
  const assessment = { modelAnswer, answers: [] };
  const { client, calls } = createClient({
    talks: [codeTalk('81', 'print("lesson complete")')],
    assessment
  });
  const answers = {};
  const persisted = [];

  const result = await solveChapter(
    client,
    { id: chapterId, seq: 1, name: 'Introduction', test_type: 'review' },
    { lectures: [{ id: lectureId, title: 'Lesson' }] },
    [{ question: { id: '79999', type: 'description' }, choices: [] }],
    answers,
    {
      dryRun: false,
      lessonsAlreadyCompleted: false,
      courseId: 'python_short_ar',
      allowBootstrapAnswers: true,
      pythonGuideAnswers: [],
      onProgress: () => {},
      persistRetrievedAnswer: record => {
        persisted.push(record);
        return { answer_id: persisted.length };
      }
    }
  );

  assert.deepEqual(result, {
    submitted: 2,
    correct: 1,
    total: 1,
    attempts: 2,
    dryRun: false
  });

  const lessonTalkIndex = calls.findIndex(call => call.path.endsWith('/lecture-talks/81'));
  const lessonCompleteIndex = calls.findIndex(call =>
    call.path.endsWith('/lectures/' + lectureId + '/complete')
  );
  const assessmentStartIndex = calls.findIndex(call =>
    call.path.endsWith('/students/chapters/' + chapterId + '/test')
  );
  const assessmentAnswerIndexes = calls
    .map((call, index) => call.path.endsWith('/review-questions/79999/answer/description') ? index : -1)
    .filter(index => index >= 0);

  assert.ok(lessonTalkIndex >= 0);
  assert.ok(lessonCompleteIndex > lessonTalkIndex);
  assert.ok(assessmentStartIndex > lessonCompleteIndex);
  assert.equal(assessmentAnswerIndexes.length, 2);
  assert.ok(assessmentAnswerIndexes[0] > assessmentStartIndex);
  assert.ok(assessmentAnswerIndexes[1] > assessmentAnswerIndexes[0]);

  assert.deepEqual(assessment.answers, [
    { questionId: '79999', attempt: 1, body: { answer_code: 'print(1)' } },
    { questionId: '79999', attempt: 2, body: { answer_code: modelAnswer } }
  ]);
  assert.equal(answers['79999'].answer_code, modelAnswer);
  assert.ok(persisted.some(record =>
    record.questionKey === '79999' && record.answerText === modelAnswer
  ));
});


test('dry-run treats missing student progress as empty and keeps requests read-only', async () => {
  const { client, calls } = createClient({
    talks: [codeTalk('74', 'print("ready")')],
    studentProgressNotFound: true
  });
  const messages = [];

  const result = await solvePythonLecture(client, chapterId, { id: lectureId }, {
    dryRun: true,
    onProgress: message => messages.push(message)
  });

  assert.deepEqual(result, {
    dryRun: true,
    required: 1,
    solved: 1,
    alreadyAnswered: 0,
    completed: false
  });
  assert.ok(calls.every(call => call.method === 'GET'));
  assert.equal(calls.some(call => call.method === 'PUT'), false);
  assert.match(messages.join('\n'), /\[dry-run\].*QUREO model answer/u);
});
