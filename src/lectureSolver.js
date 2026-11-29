import { API_BASE, COURSE_ORIGIN } from './http.js';
import { normalizeText } from './db.js';
import { searchPythonAnswers } from './pythonAnswerGuide.js';

function text(value) {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number') return String(value);
  return '';
}

function firstText(values) {
  return values.map(text).find(Boolean) || '';
}

function talkType(talk) {
  const body = talkBody(talk);
  return String(firstText([
    talk?.type,
    talk?.kind,
    body.type,
    body.question?.type,
    body.question?.question?.type,
    body.question?.choice_question?.type,
    talk?.question?.type,
    talk?.question?.question?.type,
    talk?.question?.choice_question?.type,
    body.choice_question?.type,
    talk?.choice_question?.type
  ]))
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/gu, '_');
}

function talkBody(talk) {
  return talk?.body && typeof talk.body === 'object' ? talk.body : {};
}

function nestedChoiceArrays(value, path = 'talk', seen = new Set(), output = []) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || seen.has(value)) return output;
  seen.add(value);

  for (const [key, child] of Object.entries(value)) {
    const childPath = path + '.' + key;
    if ((key === 'choices' || key === 'options') && Array.isArray(child)) {
      output.push({ path: childPath, rows: child });
    } else if (child && typeof child === 'object' && !Array.isArray(child)) {
      nestedChoiceArrays(child, childPath, seen, output);
    }
  }

  return output;
}

function talkChoices(talk) {
  const body = talkBody(talk);
  const questions = [body.question, talk?.question].filter(row =>
    row && typeof row === 'object'
  );
  const choiceQuestions = [
    body.choice_question,
    talk?.choice_question,
    ...questions.map(question => question.choice_question)
  ].filter(row => row && typeof row === 'object');
  const preferred = [
    body.choices,
    talk?.choices,
    ...questions.flatMap(question => [question.choices, question.options]),
    body.options,
    talk?.options,
    ...choiceQuestions.flatMap(question => [question.choices, question.options])
  ];
  const candidates = [
    ...preferred.filter(Array.isArray).map(rows => ({ path: 'preferred', rows })),
    ...nestedChoiceArrays(talk)
  ];
  const unique = [];
  const seen = new Set();
  for (const candidate of candidates) {
    if (seen.has(candidate.rows)) continue;
    seen.add(candidate.rows);
    if (candidate.rows.length) unique.push(candidate);
  }
  if (!unique.length) return [];

  unique.sort((a, b) => {
    const usableA = a.rows.filter(choice => choiceValue(choice) !== null).length;
    const usableB = b.rows.filter(choice => choiceValue(choice) !== null).length;
    return usableB - usableA;
  });

  return unique[0].rows;
}

function talkQuestion(talk) {
  const body = talkBody(talk);
  const question = body.question || talk?.question || {};
  const codeRows = Array.isArray(body.codes) ? body.codes : [];
  return firstText([
    question.text,
    question.content,
    question.prompt,
    question.question_text,
    body.prompt,
    body.question_text,
    talk?.question_text,
    talk?.prompt,
    body.content,
    body.text,
    body.title,
    talk?.content,
    talk?.text,
    talk?.title,
    talk?.name,
    question.description,
    body.description,
    body.serif,
    ...codeRows.flatMap(row => [
      row?.question?.text,
      row?.question?.content,
      row?.prompt,
      row?.description
    ])
  ]).replace(/\s+/gu, ' ').trim();
}

function guideAnswerForTalk(talk, guideAnswers) {
  const query = talkQuestion(talk);
  const terms = normalizeText(query).split(/\s+/u).filter(term => term.length > 1);
  if (terms.length < 3 || !Array.isArray(guideAnswers) || !guideAnswers.length) return null;

  const candidates = searchPythonAnswers(guideAnswers, query, 10);
  if (!candidates.length) return null;

  const ranked = candidates.map(candidate => {
    const candidateQuestion = normalizeText(candidate.question || '');
    const matched = terms.filter(term => candidateQuestion.includes(term)).length;
    return { ...candidate, questionCoverage: matched / terms.length };
  }).sort((a, b) =>
    b.questionCoverage - a.questionCoverage ||
    b.score - a.score
  );

  const best = ranked[0];
  if (!best || best.questionCoverage < 0.72 || best.score < terms.length * 2) return null;

  const competing = ranked.find(candidate =>
    normalizeText(candidate.answer || '') !== normalizeText(best.answer || '') &&
    candidate.questionCoverage >= best.questionCoverage - 0.08 &&
    candidate.score >= best.score - 2
  );
  if (competing) return null;

  return best;
}

function compact(value) {
  return normalizeText(value).replace(/\s+/gu, '');
}

function choiceLayers(choice) {
  const rows = [];
  const queue = [choice];
  const seen = new Set();

  while (queue.length && rows.length < 12) {
    const current = queue.shift();
    if (!current || typeof current !== 'object' || seen.has(current)) continue;
    seen.add(current);
    rows.push(current);

    for (const key of ['choice', 'option', 'answer', 'data', 'item', 'payload', 'value']) {
      const child = current[key];
      if (child && typeof child === 'object' && !Array.isArray(child)) queue.push(child);
    }
  }

  return rows;
}

function choiceLabel(choice) {
  if (typeof choice === 'string' || typeof choice === 'number') return String(choice);
  for (const row of choiceLayers(choice)) {
    const value = firstText([row.text, row.content, row.label, row.name, row.value]);
    if (value) return value;
  }
  return '';
}

function choiceValue(choice) {
  if (typeof choice === 'string' || typeof choice === 'number') return String(choice);
  for (const row of choiceLayers(choice)) {
    for (const key of ['value', 'id', 'choice_id', 'option_id']) {
      const value = row[key];
      if (typeof value === 'string' || typeof value === 'number') return String(value);
    }
  }
  return null;
}

function explicitCorrectChoices(choices) {
  return choices.filter(choice => choiceLayers(choice).some(row =>
    row.correct === true ||
    row.is_correct === true ||
    row.answer_correct === true
  ));
}

function feedbackText(row) {
  return firstText([
    row?.body?.serif,
    row?.body?.text,
    row?.body?.content,
    row?.body?.message,
    row?.serif,
    row?.text,
    row?.content,
    row?.message
  ]);
}

function choiceHasCorrectFeedback(choice) {
  const feedbackRows = choiceLayers(choice).flatMap(row =>
    Array.isArray(row.after_talks) ? row.after_talks : []
  );
  return feedbackRows.some(row => {
    const message = feedbackText(row).normalize('NFKC').toLocaleLowerCase('ar');
    if (!message) return false;
    if (/(?:ليس صحيح|مش صحيح|غير صحيحة|غير صحيح|إجابة خاطئة|الاجابة خاطئة|خطأ|خاطئ|حاول مرة أخرى|أعد المحاولة|not correct|is not correct|isn't correct|incorrect|wrong|try again|not quite)/iu.test(message)) {
      return false;
    }
    return /(?:^|[^\p{L}])(?:صحيح|أحسنت|ممتاز|رائع|بالضبط|إجابة صحيحة|الاجابة صحيحة)(?:$|[^\p{L}])/iu.test(message) ||
      /\b(?:correct|right|great|excellent|bravo|well done|that's right|you are right)\b/iu.test(message);
  });
}

function feedbackCorrectChoices(choices) {
  return choices.filter(choice => {
    const flags = [
      choice?.correct,
      choice?.is_correct,
      choice?.answer_correct,
      choice?.choice?.correct
    ];
    if (flags.includes(false)) return false;
    return choiceHasCorrectFeedback(choice);
  });
}

function talkArchiveChoiceAnswer(talk, talkAnswer) {
  if (!talkAnswer || typeof talkAnswer !== 'object') return null;

  const type = talkType(talk);
  if (type === 'choice_survey' || type === 'survey') return null;

  const choices = talkChoices(talk);
  if (!choices.length) {
    return {
      required: true,
      reason: 'The talk-specific archive has an answer, but QUREO did not expose live choices to validate it.'
    };
  }

  if (talkAnswer.kind === 'choice') {
    const choiceId = text(talkAnswer.choice_id ?? talkAnswer.value);
    const matches = choices.filter(choice => [
      choice?.id,
      choice?.choice_id,
      choice?.option_id,
      choice?.value,
      choice?.choice?.id,
      choice?.choice?.value
    ].some(value => value !== undefined && value !== null && String(value) === choiceId));
    if (matches.length !== 1 || choiceValue(matches[0]) === null) {
      return {
        required: true,
        reason: 'The talk-specific archive choice ID does not match exactly one live QUREO option.'
      };
    }
    return {
      required: true,
      source: 'Python lesson talk archive (choice ID)',
      payload: { value: { choice_question: { value: choiceValue(matches[0]) } } }
    };
  }

  if (talkAnswer.kind === 'code') {
    const expected = compact(talkAnswer.value || '');
    if (!expected) return null;
    const matches = choices.filter(choice => compact(choiceLabel(choice)) === expected);
    if (matches.length !== 1 || choiceValue(matches[0]) === null) {
      return {
        required: true,
        reason: 'The talk-specific archive answer did not exactly match one live QUREO option.'
      };
    }
    return {
      required: true,
      source: 'Python lesson talk archive (exact option text)',
      payload: { value: { choice_question: { value: choiceValue(matches[0]) } } }
    };
  }

  return null;
}

const UNGRADED_PYTHON_CHOICE_TALK_IDS = new Set([
  '51100101008',
  '51100102021',
  '51100104004'
]);

const RUN_ONLY_PYTHON_TALK_IDS = new Set([
  '51100104017',
  '51100105009'
]);

const GUIDED_PYTHON_SURVEY_ANSWERS = new Map([
  ['51100106016', 'ممتاز']
]);

function guidedPythonSurveyAnswer(talk, choices) {
  const talkId = talkIdOf(talk);
  const expected = GUIDED_PYTHON_SURVEY_ANSWERS.get(talkId);
  if (!expected) return null;

  const expectedLabel = compact(expected);
  const matches = choices.filter(choice =>
    compact(choiceLabel(choice)) === expectedLabel
  );
  if (matches.length !== 1 || choiceValue(matches[0]) === null) {
    return {
      required: true,
      reason: 'The published answer for this exact survey did not match exactly one live QUREO option.'
    };
  }

  return {
    required: true,
    source: 'Python lesson guide (exact survey ID and option label)',
    payload: {
      value: {
        choice_question: {
          value: choiceValue(matches[0])
        }
      }
    }
  };
}

function ungradedPythonChoiceAnswer(talk, choices) {
  const talkId = String(talk?.id ?? talk?.talk_id ?? talk?.lecture_talk_id ?? '');
  if (!UNGRADED_PYTHON_CHOICE_TALK_IDS.has(talkId)) return null;

  const selected = choices.find(choice => choiceValue(choice) !== null);
  if (!selected) {
    return {
      required: true,
      reason: 'Known ungraded exercise ' + talkId +
        ' did not expose any option with a usable choice value.'
    };
  }

  return {
    required: true,
    ungraded: true,
    source: 'Python lesson practice choice (first available option)',
    payload: {
      value: {
        choice_question: {
          value: choiceValue(selected)
        }
      }
    }
  };
}

function extractGuideCode(answer) {
  const source = text(answer).replace(/\r/gu, '');
  const fenced = source.match(/^\s*\x60\x60\x60(?:python|py)?\s*([\s\S]*?)\s*\x60\x60\x60\s*$/iu);
  if (fenced) return fenced[1].trim();
  return source
    .replace(/^\s*(?:الإجابة|الاجابة|answer)\s*[:：]\s*/iu, '')
    .trim();
}

function codeLanguage(talk) {
  const body = talkBody(talk);
  const rows = Array.isArray(body.codes) ? body.codes : [];
  return firstText([
    ...rows.map(row => row?.lang ?? row?.language),
    body.lang,
    body.language,
    'python'
  ]).toLowerCase();
}

function modelCode(talk) {
  const body = talkBody(talk);
  const codes = Array.isArray(body.codes) ? body.codes : [];
  return firstText([
    ...codes.filter(row => row?.editable === true).map(row => row?.model_answer),
    ...codes.map(row => row?.model_answer),
    body.model_answer,
    body.answer_code,
    talk?.model_answer
  ]);
}

function placeholdersForTalk(talk) {
  const body = talkBody(talk);
  const codes = Array.isArray(body.codes) ? body.codes : [];
  const codeRow = codes.find(row => Array.isArray(row?.placeholders) && row.placeholders.length);
  if (codeRow) return codeRow.placeholders;
  return Array.isArray(body.placeholders) ? body.placeholders : [];
}

function answerFromGuide(talk, guideAnswers) {
  const match = guideAnswerForTalk(talk, guideAnswers);
  return match ? { answer: extractGuideCode(match.answer), match } : null;
}

function explicitPuzzleAnswer(talk) {
  const body = talkBody(talk);
  const value = body.model_answer ?? body.answer ?? talk?.model_answer;
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  return '';
}

export function buildPythonTalkAnswer(talk, guideAnswers = [], talkAnswer = null) {
  const type = talkType(talk);
  const body = talkBody(talk);
  const choices = talkChoices(talk);
  const placeholders = placeholdersForTalk(talk);
  const hasCodes = Array.isArray(body.codes) && body.codes.length > 0;
  const lang = codeLanguage(talk);

  if (type === 'choice_survey' || type === 'survey') {
    const guided = guidedPythonSurveyAnswer(talk, choices);
    if (guided) return guided;
    return {
      required: true,
      reason: 'This survey requires a learner-selected response.'
    };
  }

  if (type === 'choice_question' || type === 'choice' || (choices.length && !hasCodes)) {
    const flagged = explicitCorrectChoices(choices);
    const correct = flagged.length ? flagged : feedbackCorrectChoices(choices);
    if (correct.length === 1) {
      const value = choiceValue(correct[0]);
      if (value !== null) {
        return {
          required: true,
          source: 'QUREO model flag',
          payload: { value: { choice_question: { value } } }
        };
      }
    }

    const ungraded = ungradedPythonChoiceAnswer(talk, choices);
    if (ungraded) return ungraded;

    const guide = guideAnswerForTalk(talk, guideAnswers);
    if (guide) {
      const expected = compact(guide.answer);
      const matches = choices.filter(choice => {
        const label = compact(choiceLabel(choice));
        return label && expected && (label === expected || label.includes(expected) || expected.includes(label));
      });
      if (matches.length === 1 && choiceValue(matches[0]) !== null) {
        return {
          required: true,
          source: 'python answer guide',
          payload: { value: { choice_question: { value: choiceValue(matches[0]) } } }
        };
      }
    }

    const archived = talkArchiveChoiceAnswer(talk, talkAnswer);
    if (archived?.payload) return archived;

    return archived || {
      required: true,
      reason: 'No verified correct choice was exposed and neither the Python guide nor the talk-specific archive identified one unambiguous option.'
    };
  }

  if (type === 'puzzle') {
    const answer = explicitPuzzleAnswer(talk) || answerFromGuide(talk, guideAnswers)?.answer || '';
    if (!answer) {
      return {
        required: true,
        reason: 'QUREO did not expose a puzzle model answer and the guide did not produce a confident match.'
      };
    }
    return {
      required: true,
      source: explicitPuzzleAnswer(talk) ? 'QUREO model answer' : 'python answer guide',
      payload: { value: { puzzle: { answer } } }
    };
  }

  if (type === 'try_partial' || placeholders.length) {
    if (!placeholders.length) {
      return { required: true, reason: 'The partial-code task did not expose its placeholder list.' };
    }
    const answers = placeholders.map(placeholder => ({
      name: text(placeholder?.name),
      code: firstText([placeholder?.model_answer, placeholder?.alternative_code])
    }));
    if (answers.some(answer => !answer.name || !answer.code)) {
      return {
        required: true,
        reason: 'At least one code placeholder has no model answer or accepted alternative.'
      };
    }
    return {
      required: true,
      source: 'QUREO placeholder model answers',
      payload: { value: { try_partial: { lang, answers } } }
    };
  }

  if (['try', 'try_large', 'description', 'code', 'code_editor'].includes(type) || hasCodes) {
    const explicit = modelCode(talk);
    const archived = talkAnswer?.kind === 'code'
      ? extractGuideCode(talkAnswer.value)
      : '';
    const guide = explicit || archived ? null : answerFromGuide(talk, guideAnswers);
    const answer = explicit || archived || guide?.answer || '';
    if (!answer) {
      return {
        required: true,
        reason: 'No QUREO model code was exposed and the Python guide could not confidently match this prompt.'
      };
    }
    return {
      required: true,
      source: explicit
        ? 'QUREO model answer'
        : archived
          ? 'Python lesson talk archive (exact talk ID)'
          : 'python answer guide',
      payload: { value: { try: { lang, answer } } }
    };
  }

  if (type === 'teacher' || type === 'text' || type === 'message' ||
      type === 'title' || type === 'summary' || type === 'video' ||
      type === 'image' || type === 'serif' || type === 'explanation' ||
      type === 'header' || type === 'divider' || type === 'content') {
    return { required: false };
  }

  if (choices.length || hasCodes || body.question || body.prompt) {
    return {
      required: true,
      reason: 'The talk contains interactive content with an unsupported QUREO talk type: ' + (type || '(missing type)') + '.'
    };
  }

  return { required: false };
}

function lectureTalkRows(payload) {
  const candidates = [
    payload?.talks,
    payload?.lecture?.talks,
    payload?.data?.talks,
    payload?.data?.lecture?.talks
  ];
  return candidates.find(Array.isArray) || null;
}

function studentTalkRows(payload) {
  const candidates = [
    payload?.talks,
    payload?.lecture?.talks,
    payload?.data?.talks,
    payload?.data?.lecture?.talks
  ];
  const rows = candidates.find(Array.isArray);
  if (rows) return rows;
  for (const source of [payload?.talks, payload?.data?.talks]) {
    if (source && typeof source === 'object' && !Array.isArray(source)) {
      return Object.entries(source).map(([id, value]) => ({
        talk_id: id,
        value: value?.value ?? value
      }));
    }
  }
  return [];
}

function studentTalkRow(payload, id) {
  return studentTalkRows(payload).find(row =>
    String(row?.talk_id ?? row?.lecture_talk_id ?? row?.id ?? '') === String(id)
  ) || null;
}

function savedValue(row) {
  if (!row) return null;
  return row.value ?? row.answer ?? row.response ?? null;
}

function containsExpected(actual, expected) {
  if (expected === null || expected === undefined) return actual === expected;
  if (typeof expected !== 'object') return String(actual) === String(expected);
  if (!actual || typeof actual !== 'object') return false;
  if (Array.isArray(expected)) {
    return Array.isArray(actual) && expected.length === actual.length &&
      expected.every((value, index) => containsExpected(actual[index], value));
  }
  return Object.entries(expected).every(([key, value]) =>
    Object.hasOwn(actual, key) && containsExpected(actual[key], value)
  );
}

function explicitCorrectState(value) {
  if (!value || typeof value !== 'object') return null;
  if (Array.isArray(value)) {
    const states = value.map(explicitCorrectState).filter(state => state !== null);
    if (states.includes(false)) return false;
    if (states.includes(true)) return true;
    return null;
  }
  if (value.correct === false || value.is_correct === false) return false;
  if (value.correct === true || value.is_correct === true) return true;
  for (const child of Object.values(value)) {
    const state = explicitCorrectState(child);
    if (state !== null) return state;
  }
  return null;
}



function hasExecutionSignal(value, seen = new Set()) {
  if (!value || typeof value !== 'object' || seen.has(value)) return false;
  seen.add(value);
  if (Array.isArray(value)) return value.some(item => hasExecutionSignal(item, seen));

  const flags = [
    'executed', 'is_executed', 'ran', 'has_run', 'is_run', 'execution_completed'
  ];
  for (const key of flags) {
    if (value[key] === true || value[key] === 1) return true;
  }
  if (value.executed_at || value.run_at || value.last_run_at) return true;

  for (const key of ['execution_status', 'run_status', 'status', 'state']) {
    const status = String(value[key] ?? '').trim().toLowerCase().replace(/[\\s-]+/gu, '_');
    if (['executed', 'ran', 'run', 'passed', 'completed', 'complete', 'success'].includes(status)) {
      return true;
    }
  }

  return Object.values(value).some(child => hasExecutionSignal(child, seen));
}

function taskTitle(talk, id) {
  const body = talkBody(talk);
  return firstText([
    body.question?.text,
    body.question?.content,
    body.prompt,
    talk?.title,
    talk?.name,
    id
  ]).replace(/\s+/gu, ' ').slice(0, 120);
}

function parseResponseBody(raw) {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return { message: String(raw).slice(0, 300) };
  }
}

async function requestLectureApi(client, pathname, { method = 'GET', body, referer } = {}) {
  const headers = { Accept: 'application/json, text/plain, */*' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (referer) headers.Referer = referer;

  const response = await client.request(API_BASE + pathname, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  const payload = parseResponseBody(await response.text().catch(() => ''));
  if (!response.ok) {
    const error = new Error('QUREO rejected ' + method + ' ' + pathname + ' (HTTP ' + response.status + ').');
    error.status = response.status;
    error.payload = payload;
    error.code = response.status === 401 ? 'AUTH_EXPIRED' :
      response.status === 403 ? 'FORBIDDEN' : 'HTTP_ERROR';
    throw error;
  }
  return payload;
}

function talkIdOf(talk) {
  const value = talk?.id ?? talk?.talk_id ?? talk?.lecture_talk_id;
  return value === undefined || value === null ? '' : String(value);
}

function answerPayloadMatches(row, payload) {
  const current = savedValue(row);
  const expected = payload?.value;
  if (current === null || expected === undefined) return false;
  return containsExpected(current, expected);
}

export async function solvePythonLecture(client, chapterId, lesson, {
  guideAnswers = [],
  talkAnswers = {},
  dryRun = false,
  lectureBrowser = null,
  onProgress = () => {}
} = {}) {
  const lessonId = String(lesson?.id ?? lesson?.lecture_id ?? '');
  if (!lessonId) throw new Error('Cannot solve a Python lesson without a lesson ID.');

  const lessonPath = '/lectures/' + encodeURIComponent(lessonId);
  const studentPath = '/students/lectures/' + encodeURIComponent(lessonId);
  const completePath = studentPath + '/complete';
  const referer = COURSE_ORIGIN + '/chapter/' + encodeURIComponent(chapterId) +
    '/lecture/' + encodeURIComponent(lessonId);

  onProgress('  lesson ' + lessonId + ': loading ordered Python exercises' +
    (dryRun ? ' (dry-run)' : ''));

  if (!dryRun) {
    try {
      await requestLectureApi(client, studentPath, {
        method: 'PUT',
        body: {},
        referer
      });
    } catch (error) {
      if (error.status !== 400 && error.status !== 409) throw error;
    }
  }

  const lecturePayload = await requestLectureApi(client, lessonPath, { referer });
  const lecture = lecturePayload?.lecture ?? lecturePayload?.data?.lecture ?? lecturePayload;
  if (String(lecture?.id ?? lecture?.lecture_id ?? '') !== lessonId) {
    throw new Error('QUREO did not return the expected lecture content for lesson ' + lessonId + '.');
  }

  const talks = lectureTalkRows(lecturePayload);
  if (!talks) {
    throw new Error('QUREO did not expose the ordered talks array for lesson ' + lessonId + '.');
  }

  let studentPayload;
  try {
    studentPayload = await requestLectureApi(client, studentPath, { referer });
  } catch (error) {
    if (!dryRun || error.status !== 404) throw error;
    studentPayload = {};
  }
  let solved = 0;
  let readyToSubmit = 0;
  let alreadyAnswered = 0;
  let required = 0;

  for (const [index, talk] of talks.entries()) {
    const id = talkIdOf(talk);
    if (!id) {
      const result = buildPythonTalkAnswer(talk, guideAnswers);
      if (result.required) {
        throw new Error('Lesson ' + lessonId + ' contains an interactive talk without an ID at position ' + (index + 1) + '.');
      }
      continue;
    }

    const result = buildPythonTalkAnswer(talk, guideAnswers, talkAnswers[String(id)] ?? null);
    if (!result.required) continue;
    required++;

    const title = taskTitle(talk, id);
    const currentRow = studentTalkRow(studentPayload, id);
    if (!result.payload) {
      const prompt = talkQuestion(talk);
      if (!dryRun && RUN_ONLY_PYTHON_TALK_IDS.has(id)) {
        if (hasExecutionSignal(currentRow) || explicitCorrectState(currentRow) === true) {
          alreadyAnswered++;
          onProgress('    exercise ' + id + ': already executed');
          continue;
        }
        if (!lectureBrowser || typeof lectureBrowser.runCodeExercise !== 'function') {
          throw new Error(
            'Exercise ' + id + ' requires the QUREO Run code button. ' +
            'Automatic browser execution is unavailable; install Chrome or Edge and retry.'
          );
        }

        onProgress('    exercise ' + id + ': running the existing starter code through QUREO');
        const runResult = await lectureBrowser.runCodeExercise(lessonId, referer, {
          talkId: id,
          prompt
        });
        if (!runResult?.clicked) {
          throw new Error('QUREO did not confirm the Run code action for exercise ' + id + '.');
        }

        solved++;
        onProgress('    exercise ' + id + ': accepted (QUREO Run code action)');
        continue;
      }

      const promptDetail = prompt ? ' Prompt: ' + prompt.slice(0, 180) : '';
      const message = 'Lesson ' + lessonId + ', exercise ' + id + ' (' + title + '): ' +
        (result.reason || 'No reliable answer is available.') + promptDetail;
      if (dryRun) {
        onProgress('    [needs input] ' + message);
        break;
      }
      throw new Error(message + ' Lesson stopped here; later exercises were left untouched.');
    }

    const currentState = explicitCorrectState(currentRow);
    if (currentState === false && !result.ungraded) {
      if (!dryRun) {
        onProgress('    exercise ' + id + ': saved attempt is marked incorrect; replacing it with the matched answer');
      }
    } else if (currentState === true || answerPayloadMatches(currentRow, result.payload)) {
      alreadyAnswered++;
      onProgress('    exercise ' + id + ': already accepted');
      continue;
    }

    const answerPreview = result.payload.value.try?.answer ??
      result.payload.value.try_partial?.answers?.map(answer => answer.code).join(' | ') ??
      result.payload.value.choice_question?.value ??
      result.payload.value.puzzle?.answer ??
      '';
    if (dryRun) {
      readyToSubmit++;
      onProgress('    [dry-run] exercise ' + id + ': ' + result.source + ' | ' + String(answerPreview).slice(0, 100));
      continue;
    }

    let submitError = null;
    let submitPayload = null;
    try {
      submitPayload = await requestLectureApi(client, '/students/lecture-talks/' + encodeURIComponent(id), {
        method: 'PUT',
        body: result.payload,
        referer
      });
    } catch (error) {
      submitError = error;
    }

    const responseCorrect = explicitCorrectState(submitPayload);
    if (responseCorrect === false && !result.ungraded) {
      throw new Error('QUREO rejected exercise ' + id + ' in lesson ' + lessonId + '. The next exercise was not attempted.');
    }

    studentPayload = await requestLectureApi(client, studentPath, { referer });
    const refreshedRow = studentTalkRow(studentPayload, id);
    const refreshedState = explicitCorrectState(refreshedRow);
    if (refreshedState === false && !result.ungraded) {
      throw new Error('QUREO saved exercise ' + id + ' as incorrect. The next exercise was not attempted.');
    }

    const persisted = answerPayloadMatches(refreshedRow, result.payload);
    if (responseCorrect !== true && refreshedState !== true && !persisted) {
      const detail = submitError ? ' Submission error: ' + submitError.message : '';
      throw new Error(
        'Could not confirm QUREO accepted exercise ' + id + ' in lesson ' + lessonId + '.' +
        detail + ' The next exercise was not attempted.'
      );
    }

    solved++;
    onProgress('    exercise ' + id + ': accepted (' + result.source + ')');
  }

  if (dryRun) {
    onProgress('  [dry-run] lesson ' + lessonId + ': ' + required + ' exercise(s) inspected, ' +
      readyToSubmit + ' ready to submit, ' + alreadyAnswered + ' already accepted. No changes made.');
    return { dryRun: true, required, solved: readyToSubmit, alreadyAnswered, completed: false };
  }

  try {
    await requestLectureApi(client, completePath, {
      method: 'PUT',
      body: {},
      referer
    });
  } catch (error) {
    if (error.status !== 400 && error.status !== 409) throw error;
  }

  onProgress('  lesson ' + lessonId + ': all ' + required + ' interactive exercise(s) accepted; lesson completed');
  return { dryRun: false, required, solved, alreadyAnswered, completed: true };
}
