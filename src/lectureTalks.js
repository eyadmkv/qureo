import { API_BASE, COURSE_ORIGIN } from './http.js';

// Exercise ("talk") types that QUREO records as a student answer inside a lesson.
export const INTERACTIVE_TALK_TYPES = new Set([
  'try',
  'try_demo',
  'puzzle',
  'choice_question',
  'choice_survey'
]);

function parseBody(raw) {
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
  const payload = parseBody(await response.text().catch(() => ''));
  if (!response.ok) {
    const error = new Error('QUREO rejected ' + method + ' ' + pathname + ' (HTTP ' + response.status + ').');
    error.status = response.status;
    error.payload = payload;
    error.code = response.status === 401 ? 'AUTH_EXPIRED'
      : response.status === 403 ? 'FORBIDDEN'
        : 'HTTP_ERROR';
    throw error;
  }
  return payload;
}

function talkId(talk) {
  const value = talk?.id ?? talk?.talk_id ?? talk?.lecture_talk_id;
  return value === undefined || value === null ? '' : String(value);
}

function modelAnswer(talk) {
  const codes = Array.isArray(talk?.body?.codes) ? talk.body.codes : [];
  const entry = codes.find(code => typeof code?.model_answer === 'string' && code.model_answer.trim());
  if (!entry) return null;
  return { answer: entry.model_answer, lang: entry.lang || 'javascript' };
}

function firstChoiceValue(talk) {
  const choices = Array.isArray(talk?.body?.choices) ? talk.body.choices : [];
  const choice = choices.find(item => item && item.value !== undefined && item.value !== null && String(item.value) !== '');
  return choice ? String(choice.value) : null;
}

// Builds the exact request body QUREO's own lesson UI sends when the student
// completes one interactive exercise, using the model answer the lesson
// payload already carries. Returns null when the exercise cannot be answered.
export function buildTalkSubmission(talk) {
  const type = String(talk?.type || '').trim().toLowerCase();
  if (!INTERACTIVE_TALK_TYPES.has(type)) return null;

  if (type === 'try' || type === 'try_demo' || type === 'puzzle') {
    const model = modelAnswer(talk);
    const lang = model?.lang || 'javascript';
    if (type === 'try_demo') return { value: { try_demo: { answer: '', lang } } };
    if (!model) return null;
    const key = type === 'puzzle' ? 'try' : type;
    return { value: { [key]: { answer: model.answer, lang } } };
  }

  const value = firstChoiceValue(talk);
  if (value === null) return null;
  return { value: { [type]: { value } } };
}

export function interactiveTalks(talks) {
  return (Array.isArray(talks) ? talks : []).filter(talk => INTERACTIVE_TALK_TYPES.has(String(talk?.type || '').trim().toLowerCase()));
}

// Records every interactive exercise in a lesson through the same endpoint the
// QUREO lesson page uses (PUT /students/lecture-talks/{talk_id}), then verifies
// from the student lesson payload that each record is actually stored.
export async function solveLectureTalks(client, { chapterId, lessonId, dryRun = false, onProgress = () => {} } = {}) {
  if (!lessonId) throw new Error('Cannot record lesson exercises without a lesson ID.');
  const referer = COURSE_ORIGIN + '/chapter/' + encodeURIComponent(chapterId) + '/lecture/' + encodeURIComponent(lessonId);
  const lessonPath = '/lectures/' + encodeURIComponent(lessonId);
  const studentPath = '/students/lectures/' + encodeURIComponent(lessonId);

  const lecturePayload = await requestLectureApi(client, lessonPath, { referer });
  const lecture = lecturePayload?.lecture ?? lecturePayload?.data?.lecture ?? lecturePayload;
  if (String(lecture?.id ?? lecture?.lecture_id ?? '') !== String(lessonId)) {
    throw new Error('QUREO did not return the expected lesson content for lesson ' + lessonId + '.');
  }
  const required = interactiveTalks(lecturePayload?.talks);
  if (!required.length) return { required: 0, submitted: 0, alreadyAnswered: 0, unresolved: [] };

  const studentPayload = await requestLectureApi(client, studentPath, { referer }).catch(error => {
    if (error.status === 404) return { talks: [] };
    throw error;
  });
  const stored = new Set((studentPayload?.talks || []).map(row => String(row?.talk_id ?? row?.id ?? '')));

  let submitted = 0;
  let alreadyAnswered = 0;
  const unresolved = [];

  for (const talk of required) {
    const id = talkId(talk);
    const payload = buildTalkSubmission(talk);
    if (!id || !payload) {
      unresolved.push({ talk_id: id || null, type: talk?.type || null, reason: id ? 'no model answer available' : 'exercise has no ID' });
      continue;
    }
    if (stored.has(id)) {
      alreadyAnswered++;
      continue;
    }
    if (dryRun) {
      onProgress('    [dry-run] would record exercise ' + id + ' (' + talk.type + ')');
      continue;
    }
    await requestLectureApi(client, '/students/lecture-talks/' + encodeURIComponent(id), {
      method: 'PUT',
      body: payload,
      referer
    });
    submitted++;
  }

  if (dryRun) return { required: required.length, submitted: 0, alreadyAnswered, unresolved, dryRun: true };

  const verified = await requestLectureApi(client, studentPath, { referer });
  const verifiedIds = new Set((verified?.talks || []).map(row => String(row?.talk_id ?? row?.id ?? '')));
  const unresolvedIds = new Set(unresolved.map(item => String(item.talk_id || '')));
  const missing = required
    .map(talk => talkId(talk))
    .filter(id => id && !unresolvedIds.has(id) && !verifiedIds.has(id));

  if (missing.length) {
    const error = new Error(
      'QUREO did not store ' + missing.length + ' of ' + required.length +
      ' exercise record(s) for lesson ' + lessonId + ' (missing: ' + missing.join(', ') + ').'
    );
    error.code = 'LECTURE_TALKS_UNCONFIRMED';
    error.missing = missing;
    throw error;
  }

  if (submitted) onProgress('  lesson ' + lessonId + ': recorded ' + submitted + ' exercise(s), ' + alreadyAnswered + ' already stored');
  return { required: required.length, submitted, alreadyAnswered, unresolved };
}
