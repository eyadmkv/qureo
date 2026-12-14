import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSprixQuestions, normalizeSprixText, captureSprixLesson } from '../src/sprix.js';

test('parses four-option Arabic multiple-choice questions', () => {
  const source = [
    'في رأيك، ما السبب الرئيسي الذي حال دون انتشار نظام المقايضة في المجتمع ككل؟',
    'اختار إجابة واحدة!',
    '',
    'A',
    'كان من الصعب حمل الأشياء المراد تبادلها، فكانت التجارة مع أشخاص بعيدين أمرًا صعبًا',
    'B',
    'كانت الأشياء تختلف في حجمها ووزنها، مما جعل من الضروري وجود أدوات للقياس',
    'C',
    'من الصعب أن تجد شخصًا يملك ما تريده ويريد ما تملكه',
    'D',
    'كانت الفصول والأحوال المناخية تحدّ من نوعية الأشياء التي يمكن تبادلها عند الحاجة',
    'ورّيني تلميح (فاضل 1)',
    'راجع إجابتي',
    'المحاولات السابقة'
  ].join('\n');

  const questions = parseSprixQuestions(source);
  assert.equal(questions.length, 1);
  assert.match(questions[0].id, /^spx_[a-f0-9]{16}$/u);
  assert.equal(questions[0].prompt, 'في رأيك، ما السبب الرئيسي الذي حال دون انتشار نظام المقايضة في المجتمع ككل؟');
  assert.deepEqual(questions[0].choices.map(choice => choice.label), ['A', 'B', 'C', 'D']);
  assert.match(questions[0].choices[2].text, /شخصًا يملك/u);
});

test('parses multiple questions from one captured lesson', () => {
  const source = [
    'ما هو دور المال؟',
    'اختار إجابة واحدة!',
    'A',
    'الخيار الأول',
    'B',
    'الخيار الثاني',
    'C',
    'الخيار الثالث',
    'D',
    'الخيار الرابع',
    'ورّيني تلميح',
    'ما الذي يدعم قيمة الأوراق النقدية؟',
    'اختر إجابة واحدة!',
    'A',
    'خيار أول',
    'B',
    'خيار ثان',
    'C',
    'خيار ثالث',
    'D',
    'خيار رابع',
    'راجع إجابتي'
  ].join('\n');

  assert.equal(parseSprixQuestions(source).length, 2);
});

test('ignores incomplete and non-question content', () => {
  const source = [
    'نص الدرس من دون سؤال.',
    'اختار إجابة واحدة!',
    'A',
    'خيار واحد فقط',
    'ورّيني تلميح'
  ].join('\n');

  assert.deepEqual(parseSprixQuestions(source), []);
});

test('normalizes Arabic diacritics and letter variants for search', () => {
  assert.equal(normalizeSprixText('إِدَارَةُ الْمَالِ'), 'ادارة المال');
});


test('parses options when labels and option text share a line', () => {
  const source = [
    'ما الذي يدعم قيمة الأوراق النقدية الحديثة؟',
    'اختار إجابة واحدة!',
    'A جودة الورق الخاص المستخدم والتقنيات المتطورة لمنع التزييف',
    'B كمية المعادن النادرة مثل الذهب والفضة الموجودة في مادة الورقة النقدية',
    'C ضمان الحكومة وثقة المجتمع المشتركة بأن يمكن استخدامها لشراء الأشياء',
    'D حجم شركات الطباعة وسجلّها في إنتاج الأوراق النقدية وإدارتها',
    'ورّيني تلميح (فاضل 1)',
    'راجع إجابتي'
  ].join('\n');

  const questions = parseSprixQuestions(source);
  assert.equal(questions.length, 1);
  assert.deepEqual(questions[0].choices.map(choice => choice.label), ['A', 'B', 'C', 'D']);
  assert.match(questions[0].choices[2].text, /ثقة المجتمع/u);
});


test('rejects a partial clipboard selection by default', () => {
  assert.throws(
    () => captureSprixLesson({ title: 'كيف نشأ المال', unit: 'أساسيات المال والتمويل', rawText: 'نص قصير منسوخ من جزء صغير في الصفحة'.repeat(3) }),
    /Only \d+ characters were read from the clipboard/u
  );
});


test('saves local SPRIX reference keys and grades practice without exposing the key in question lists', async () => {
  const { spawnSync } = await import('node:child_process');
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { fileURLToPath, pathToFileURL } = await import('node:url');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'sprix-practice-'));
  const moduleUrl = pathToFileURL(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/sprix.js')).href;
  const script = `
    import {
      saveSprixStore,
      saveSprixReferenceKey,
      listSprixPracticeQuestions,
      listSprixKeyCandidates,
      gradeSprixPracticeAnswer
    } from ${JSON.stringify(moduleUrl)};

    saveSprixStore({
      format: 'qureo-sprix-study',
      schema_version: 1,
      updated_at: null,
      captures: [],
      questions: [{
        id: 'spx_test_1',
        lesson_title: 'Lesson',
        unit: 'Unit',
        prompt: 'Which option is correct?',
        choices: [
          { label: 'A', text: 'First option' },
          { label: 'B', text: 'Second option' }
        ]
      }]
    });

    if (listSprixPracticeQuestions().length !== 0) throw new Error('Unkeyed questions must not appear in practice.');
    saveSprixReferenceKey('spx_test_1', 'A', 'Verified from the lesson.');
    const candidates = listSprixKeyCandidates();
    if (candidates.length !== 1 || !candidates[0].hasReferenceKey || Object.hasOwn(candidates[0], 'correctOption')) {
      throw new Error('Key candidates must identify saved keys without exposing their values.');
    }
    const questions = listSprixPracticeQuestions();
    if (questions.length !== 1 || Object.hasOwn(questions[0], 'correctOption')) {
      throw new Error('Practice list must omit the saved answer key.');
    }
    const incorrect = gradeSprixPracticeAnswer('spx_test_1', 'B');
    const correct = gradeSprixPracticeAnswer('spx_test_1', 'A');
    if (incorrect.correct || !correct.correct || correct.correctOption !== 'A') {
      throw new Error('Practice grading returned an incorrect result.');
    }
    if (correct.explanation !== 'Verified from the lesson.') throw new Error('Saved explanation was not returned.');
    console.log(JSON.stringify({ questions: questions.length, incorrect: incorrect.correct, correct: correct.correct }));
  `;
  try {
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      encoding: 'utf8',
      env: { ...process.env, QSTUDY_DATA_DIR: directory }
    });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.deepEqual(JSON.parse(result.stdout), { questions: 1, incorrect: false, correct: true });
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
