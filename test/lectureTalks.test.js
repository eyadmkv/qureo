import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTalkSubmission, interactiveTalks, solveLectureTalks } from '../src/lectureTalks.js';

const tryTalk = {
  id: 9000103012,
  type: 'try',
  body: { codes: [{ code: 'console.log("");', editable: true, lang: 'javascript', model_answer: 'console.log("Hello");' }] }
};
const choiceTalk = { id: 9000101005, type: 'choice_question', body: { choices: [{ label: 'أ', value: '1' }, { label: 'ب', value: '2' }] } };
const surveyTalk = { id: 9000106016, type: 'choice_survey', body: { choices: [{ value: '1' }] } };
const demoTalk = { id: 9000104016, type: 'try_demo', body: { codes: [{ lang: 'javascript', model_answer: '' }] } };
const storyTalk = { id: 9000101003, type: 'student', body: { serif: 'مرحبا' } };

test('buildTalkSubmission matches the payloads QUREO lesson pages store', () => {
  assert.deepEqual(buildTalkSubmission(tryTalk), { value: { try: { answer: 'console.log("Hello");', lang: 'javascript' } } });
  assert.deepEqual(buildTalkSubmission(choiceTalk), { value: { choice_question: { value: '1' } } });
  assert.deepEqual(buildTalkSubmission(surveyTalk), { value: { choice_survey: { value: '1' } } });
  assert.deepEqual(buildTalkSubmission(demoTalk), { value: { try_demo: { answer: '', lang: 'javascript' } } });
  assert.equal(buildTalkSubmission(storyTalk), null);
});

test('buildTalkSubmission refuses a code exercise with no model answer', () => {
  const bare = { id: 1, type: 'try', body: { codes: [{ code: '', lang: 'javascript' }] } };
  assert.equal(buildTalkSubmission(bare), null);
});

test('interactiveTalks keeps only exercise talks', () => {
  const rows = interactiveTalks([tryTalk, storyTalk, choiceTalk, demoTalk]);
  assert.deepEqual(rows.map(row => row.type), ['try', 'choice_question', 'try_demo']);
});

function fakeClient(lectureTalks, storedRows = []) {
  const calls = [];
  const stored = new Map(storedRows.map(row => [String(row.talk_id), row]));
  return {
    calls,
    stored,
    async request(url, options = {}) {
      const path = url.replace('https://me-tp.qureo.education/api/study', '');
      if (path.startsWith('/lectures/')) {
        return jsonResponse({ lecture: { id: Number(path.split('/').pop()) }, talks: lectureTalks });
      }
      if (path.startsWith('/students/lectures/')) {
        return jsonResponse({ lecture: { lecture_id: 1 }, talks: [...stored.values()] });
      }
      if (path.startsWith('/students/lecture-talks/')) {
        const id = path.split('/').pop();
        const body = JSON.parse(options.body);
        calls.push({ id, body, method: options.method });
        stored.set(id, { talk_id: Number(id), value: body.value });
        return jsonResponse({});
      }
      throw new Error('unexpected path ' + path);
    }
  };
}

function jsonResponse(value) {
  return {
    ok: true,
    status: 200,
    async text() { return JSON.stringify(value); },
    async json() { return value; }
  };
}

test('solveLectureTalks writes one record per exercise and verifies them', async () => {
  const client = fakeClient([storyTalk, tryTalk, choiceTalk]);
  const result = await solveLectureTalks(client, { chapterId: 90001, lessonId: 90001030 });
  assert.equal(result.required, 2);
  assert.equal(result.submitted, 2);
  assert.equal(client.calls.length, 2);
  assert.deepEqual(client.calls.map(call => call.id), ['9000103012', '9000101005']);
  assert.equal(client.calls[0].method, 'PUT');
});

test('solveLectureTalks skips exercises already recorded', async () => {
  const client = fakeClient([tryTalk, choiceTalk], [{ talk_id: 9000103012, value: { try: { answer: 'console.log("Hello");', lang: 'javascript' } } }]);
  const result = await solveLectureTalks(client, { chapterId: 90001, lessonId: 90001030 });
  assert.equal(result.alreadyAnswered, 1);
  assert.equal(result.submitted, 1);
  assert.deepEqual(client.calls.map(call => call.id), ['9000101005']);
});

test('solveLectureTalks fails when a record does not stick', async () => {
  const client = fakeClient([tryTalk]);
  client.request = (function (inner) {
    return async function (url, options) {
      if (url.includes('/students/lecture-talks/')) return jsonResponse({});
      return inner.call(this, url, options);
    };
  })(client.request);
  await assert.rejects(
    () => solveLectureTalks(client, { chapterId: 90001, lessonId: 90001030 }),
    /did not store 1 of 1 exercise record/
  );
});

test('solveLectureTalks reports exercises it cannot answer instead of completing the lesson', async () => {
  const bare = { id: 555, type: 'try', body: { codes: [{ code: '', lang: 'javascript' }] } };
  const client = fakeClient([bare]);
  const result = await solveLectureTalks(client, { chapterId: 90001, lessonId: 90001030 });
  assert.equal(result.unresolved.length, 1);
  assert.equal(result.unresolved[0].talk_id, '555');
});

test('runJavascriptAnswer captures console output like the QUREO editor', async () => {
  const { runJavascriptAnswer, verifyJavascriptAnswer } = await import('../src/lectureTalks.js');
  assert.equal(runJavascriptAnswer('console.log(2 + 2);').output, '4');
  assert.equal(runJavascriptAnswer('console.log("Hello");').output, 'Hello');
  assert.match(runJavascriptAnswer('throw new Error("boom")').error, /boom/);
  assert.equal(verifyJavascriptAnswer('console.log(2 + 2);', 'console.log(2 + 2);').ok, true);
  const mismatch = verifyJavascriptAnswer('console.log(3);', 'console.log(4);');
  assert.equal(mismatch.ok, false);
  assert.match(mismatch.reason, /output does not match/);
});

test('solveLectureTalks refuses a code answer that does not run', async () => {
  const broken = { id: 778, type: 'try', body: { codes: [{ lang: 'javascript', model_answer: 'console.log(;' }] } };
  const client = fakeClient([broken]);
  const result = await solveLectureTalks(client, { chapterId: 1, lessonId: 778 });
  assert.equal(result.unresolved.length, 1);
  assert.match(result.unresolved[0].reason, /throws in node/);
  assert.equal(result.submitted, 0);
});
