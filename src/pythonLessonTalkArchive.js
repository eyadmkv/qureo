import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './paths.js';

export const PYTHON_LESSON_TALK_ARCHIVE_URL =
  'https://raw.githubusercontent.com/mn22tt33/Neloxia-Branding/af45e5a31334b50752c0c339ae56bf2432c39bf6/data/answers/python_grade2.json';
export const PYTHON_LESSON_TALK_ARCHIVE_PATH =
  path.join(DATA_DIR, 'python-lesson-talk-answers.json');

const BUILT_IN_PYTHON_LESSON_TALK_ANSWERS = {
  '511001': {
    name: 'أساسيات البرمجة والطباعة والتعليقات',
    talks: {
      '51100105006': {
        kind: 'code',
        value: '#This is a practice memo\nprint("Good morning")\nprint("Hello")\nprint("Good evening")'
      }
    }
  }
};

function normalizeTalkAnswer(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  if (value.run_only === true) return null;

  const kind = String(value.kind || value.type || '').trim().toLowerCase();
  if (kind === 'choice') {
    const choiceId = Number(value.choice_id ?? value.value);
    if (!Number.isSafeInteger(choiceId) || choiceId <= 0) return null;
    return { kind: 'choice', choice_id: choiceId };
  }

  if (kind === 'partial') {
    if (!Array.isArray(value.answers) || !value.answers.length) return null;
    const answers = value.answers.map(answer => ({
      name: String(answer?.name || '').trim(),
      code: String(answer?.code || '').replace(/\r/gu, '').trim()
    }));
    if (answers.some(answer => !answer.name || !answer.code)) return null;
    if (new Set(answers.map(answer => answer.name)).size !== answers.length) return null;
    return { kind: 'partial', answers };
  }

  if (kind === 'code') {
    const answer = String(value.value ?? value.code ?? value.answer ?? '').replace(/\r/gu, '').trim();
    if (!answer) return null;
    return { kind: 'code', value: answer };
  }

  return null;
}

export function parsePythonLessonTalkArchive(value, {
  minimumChapters = 20,
  minimumAnswers = 100
} = {}) {
  const archive = typeof value === 'string' ? JSON.parse(value) : value;
  if (!archive || typeof archive !== 'object' || Array.isArray(archive)) {
    throw new Error('Python lesson talk archive must be an object grouped by chapter ID.');
  }

  const chapters = {};
  let chapterCount = 0;
  let answerCount = 0;
  const kinds = { choice: 0, code: 0, partial: 0 };

  for (const [chapterId, chapter] of Object.entries(archive)) {
    if (!/^5110(?:0[1-9]|1[0-9]|2[0-5])$/u.test(chapterId)) continue;
    const sourceTalks = chapter?.talks;
    if (!sourceTalks || typeof sourceTalks !== 'object' || Array.isArray(sourceTalks)) continue;

    const talks = {};
    for (const [talkId, rawAnswer] of Object.entries(sourceTalks)) {
      if (!/^\d{7,12}$/u.test(talkId)) continue;
      const answer = normalizeTalkAnswer(rawAnswer);
      if (!answer) continue;
      talks[talkId] = answer;
      kinds[answer.kind]++;
      answerCount++;
    }

    if (!Object.keys(talks).length) continue;
    chapters[chapterId] = {
      name: String(chapter.name || '').trim(),
      talks
    };
    chapterCount++;
  }

  if (chapterCount < minimumChapters || answerCount < minimumAnswers) {
    throw new Error(
      `Python lesson talk archive is incomplete: ${answerCount} answers across ${chapterCount} chapters.`
    );
  }

  return {
    chapters,
    chapterCount,
    answerCount,
    kinds
  };
}

export async function syncPythonLessonTalkArchive({
  fetchImpl = fetch,
  outputPath = PYTHON_LESSON_TALK_ARCHIVE_PATH
} = {}) {
  const response = await fetchImpl(PYTHON_LESSON_TALK_ARCHIVE_URL, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(30000)
  });
  if (!response.ok) {
    throw new Error(`Python lesson talk archive download failed: HTTP ${response.status}.`);
  }

  const finalUrl = new URL(response.url || PYTHON_LESSON_TALK_ARCHIVE_URL);
  if (finalUrl.protocol !== 'https:' || finalUrl.hostname !== 'raw.githubusercontent.com') {
    throw new Error('Python lesson talk archive redirected outside raw.githubusercontent.com.');
  }

  const content = await response.text();
  const parsed = parsePythonLessonTalkArchive(content);
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const temporaryPath = outputPath + '.tmp';
  fs.writeFileSync(temporaryPath, content, { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(temporaryPath, outputPath);

  return {
    ...parsed,
    chapters: undefined,
    outputPath,
    sourceUrl: PYTHON_LESSON_TALK_ARCHIVE_URL
  };
}

export function mergeBuiltInPythonLessonTalkAnswers(archive) {
  if (!archive || typeof archive !== 'object' || !archive.chapters ||
      typeof archive.chapters !== 'object') return archive;

  const chapters = { ...archive.chapters };
  const kinds = { choice: 0, code: 0, partial: 0, ...(archive.kinds || {}) };
  let chapterCount = Number(archive.chapterCount) || Object.keys(chapters).length;
  let answerCount = Number(archive.answerCount) || 0;

  for (const [chapterId, builtInChapter] of Object.entries(BUILT_IN_PYTHON_LESSON_TALK_ANSWERS)) {
    const existingChapter = chapters[chapterId];
    const talks = { ...(existingChapter?.talks || {}) };
    for (const [talkId, answer] of Object.entries(builtInChapter.talks)) {
      if (Object.hasOwn(talks, talkId)) continue;
      talks[talkId] = answer;
      answerCount++;
      kinds[answer.kind] = (kinds[answer.kind] || 0) + 1;
    }
    if (!existingChapter && Object.keys(talks).length) chapterCount++;
    if (Object.keys(talks).length) {
      chapters[chapterId] = {
        name: existingChapter?.name || builtInChapter.name,
        talks
      };
    }
  }

  return { ...archive, chapters, chapterCount, answerCount, kinds };
}

export function loadSavedPythonLessonTalkArchive(filePath = PYTHON_LESSON_TALK_ARCHIVE_PATH) {
  if (!fs.existsSync(filePath)) return null;
  return mergeBuiltInPythonLessonTalkAnswers(
    parsePythonLessonTalkArchive(fs.readFileSync(filePath, 'utf8'))
  );
}
