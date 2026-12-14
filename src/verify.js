import { COURSE_ORIGIN } from './http.js';
import { getChapterAssessmentResultPath, initializeLecture } from './solver.js';
import { QureoLectureBrowser } from './qureoBrowser.js';

function asArray(value) {
  if (Array.isArray(value)) return value;
  if (Array.isArray(value?.data)) return value.data;
  if (Array.isArray(value?.data?.chapters)) return value.data.chapters;
  if (Array.isArray(value?.chapters)) return value.chapters;
  if (Array.isArray(value?.section?.chapters)) return value.section.chapters;
  return [];
}

export function extractChapterLectures(chapterPayload, chapterRow = {}) {
  const candidates = [
    chapterPayload?.lectures,
    chapterPayload?.data?.lectures,
    chapterPayload?.chapter?.lectures,
    chapterPayload?.data?.chapter?.lectures,
    chapterRow?.lectures
  ];
  return candidates.find(Array.isArray) || [];
}

function courseIdOf(course) {
  if (typeof course === 'string') return course.trim();
  return String(course?.content_id ?? course?.course_id ?? course?.id ?? '').trim();
}

function isCompleted(progress, chapter = null) {
  const explicitlyCompleted = progress?.completed_at != null && progress.completed_at !== '' ||
    progress?.is_completed === true || progress?.is_completed === 1 ||
    progress?.completed === true || progress?.completed === 1;
  const questionCount = Number(chapter?.question_count ?? progress?.question_count ?? 0);
  const bestCorrectCount = Number(progress?.best_correct_count ?? 0);
  return Boolean(explicitlyCompleted ||
    (Number.isInteger(questionCount) && questionCount > 0 &&
      Number.isFinite(bestCorrectCount) && bestCorrectCount >= questionCount));
}

function numberOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function resultSummary(payload) {
  const result = payload?.result || payload || {};
  const correctCount = numberOrNull(result.correct_count);
  const choiceRows = Array.isArray(result.choice_results) ? result.choice_results : [];
  const descriptionRows = Array.isArray(result.description_results) ? result.description_results : [];
  const rows = [...choiceRows, ...descriptionRows];
  const observedCorrect = rows.filter(row => row.correct === true).length;
  const observedIncorrect = rows.filter(row => row.correct === false).length;
  return {
    correctCount: correctCount ?? (rows.length ? observedCorrect : null),
    observed: rows.length,
    observedCorrect,
    observedIncorrect
  };
}

async function readAssessmentResult(client, chapterId, testType) {
  const preferred = testType === 'test' ? ['test', 'review'] : ['review', 'test'];
  const failures = [];
  for (const type of preferred) {
    try {
      const payload = await client.json(getChapterAssessmentResultPath(chapterId, type));
      const summary = resultSummary(payload);
      if (summary.observed || summary.correctCount !== null) {
        return { ...summary, type, available: true, payload };
      }
    } catch (error) {
      if (error?.code === 'AUTH_EXPIRED') throw error;
      failures.push(error.message);
    }
  }
  return {
    correctCount: null,
    observed: 0,
    observedCorrect: 0,
    observedIncorrect: 0,
    type: null,
    available: false,
    payload: null,
    error: failures.join(' | ')
  };
}

const EXERCISE_ARRAY_KEYS = new Set([
  'exercises', 'exercise', 'activities', 'activity', 'tasks', 'task',
  'problems', 'problem', 'challenges', 'challenge', 'questions', 'question'
]);
const EXERCISE_TYPE = /(exercise|activity|task|problem|challenge|question|code|program|editor|coding)/i;
const CODE_TYPE = /(code|program|editor|javascript|python|coding|script)/i;
const SAVED_ANSWER_KEYS = new Set([
  'student_answer', 'user_answer', 'submitted_answer', 'saved_answer',
  'current_answer', 'student_response', 'user_response', 'answer_code',
  'code_answer', 'solution_code', 'student_code', 'user_code'
]);
const STUDENT_CONTEXT_KEYS = new Set([
  'student', 'user', 'attempt', 'progress', 'submission', 'response',
  'completed', 'is_completed', 'executed', 'is_executed', 'submitted',
  'is_submitted', 'answered', 'is_answered'
]);
const POSITIVE_STATES = new Set([
  'complete', 'completed', 'done', 'solved', 'passed', 'correct',
  'submitted', 'answered', 'executed', 'finished', 'success'
]);
const NEGATIVE_STATES = new Set([
  'incomplete', 'pending', 'not_started', 'not_started_yet', 'locked',
  'in_progress', 'unanswered', 'unsubmitted', 'incorrect', 'failed',
  'not_completed', 'not_solved', 'not_executed', 'empty'
]);

function normalizedKey(value) {
  return String(value || '').replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
}

function isEmptyAnswer(value) {
  if (value === null || value === undefined) return true;
  if (typeof value === 'string') return value.trim().length === 0;
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === 'object') {
    const solutionFields = Object.entries(value).filter(([key]) =>
      ['code', 'answer', 'solution', 'value', 'text', 'content'].includes(normalizedKey(key))
    );
    if (solutionFields.length) return solutionFields.every(([, nested]) => isEmptyAnswer(nested));
    return Object.keys(value).length === 0;
  }
  return false;
}

function statusOf(record) {
  const entries = Object.entries(record || {}).map(([key, value]) => [normalizedKey(key), value]);
  const values = new Map(entries);
  const falseFlags = [
    'completed', 'is_completed', 'solved', 'is_solved', 'passed', 'is_passed',
    'submitted', 'is_submitted', 'answered', 'is_answered', 'executed', 'is_executed',
    'is_correct'
  ];
  if (falseFlags.some(key => values.get(key) === false || values.get(key) === 0)) return 'incomplete';
  if (falseFlags.some(key => values.get(key) === true || values.get(key) === 1)) return 'complete';
  if (values.get('completed_at') || values.get('finished_at') || values.get('solved_at') ||
      values.get('submitted_at') || values.get('executed_at')) return 'complete';
  const raw = normalizedKey(values.get('status') ?? values.get('state') ?? values.get('progress_status'));
  if (POSITIVE_STATES.has(raw)) return 'complete';
  if (NEGATIVE_STATES.has(raw)) return 'incomplete';
  return 'unknown';
}

function isExerciseRecord(value, parentKey) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const keys = Object.keys(value).map(normalizedKey);
  const type = String(value.type ?? value.kind ?? value.exercise_type ?? value.activity_type ??
    value.question_type ?? value.content_type ?? '');
  const hasId = value.exercise_id !== undefined || value.activity_id !== undefined ||
    value.task_id !== undefined || value.question_id !== undefined || value.id !== undefined;
  const hasPrompt = keys.some(key => [
    'prompt', 'instruction', 'question', 'question_text', 'description', 'title', 'content', 'text'
  ].includes(key));
  return EXERCISE_TYPE.test(type) ||
    (EXERCISE_ARRAY_KEYS.has(normalizedKey(parentKey)) && hasId && (hasPrompt || type || keys.some(key => SAVED_ANSWER_KEYS.has(key))));
}

function studentContainers(record) {
  const keys = new Set(['student', 'user', 'attempt', 'attempts', 'progress', 'submission', 'submissions', 'response', 'responses', 'student_progress']);
  return Object.entries(record || {}).flatMap(([key, value]) => {
    const containerKey = normalizedKey(key);
    if (!keys.has(containerKey) || !value || typeof value !== 'object') return [];
    return (Array.isArray(value) ? value : [value])
      .filter(item => item && typeof item === 'object' && !Array.isArray(item))
      .map(item => ({ key: containerKey, value: item }));
  });
}

function executionStatusOf(record) {
  const executionFlags = [
    'executed', 'is_executed', 'ran', 'has_run', 'is_run',
    'execution_completed', 'completed', 'is_completed', 'passed', 'is_passed', 'correct', 'is_correct'
  ];
  const containers = [record, ...studentContainers(record).map(item => item.value)];
  let confirmedExecution = false;
  for (const container of containers) {
    const values = new Map(Object.entries(container).map(([key, value]) => [normalizedKey(key), value]));
    if (executionFlags.some(key => values.get(key) === false || values.get(key) === 0)) return 'incomplete';
    if (executionFlags.some(key => values.get(key) === true || values.get(key) === 1)) confirmedExecution = true;
    if (values.get('executed_at') || values.get('run_at') || values.get('last_run_at')) confirmedExecution = true;
    const state = normalizedKey(values.get('execution_status') ?? values.get('status') ?? values.get('state'));
    if (['executed', 'ran', 'run', 'passed', 'correct', 'completed', 'complete', 'success'].includes(state)) {
      confirmedExecution = true;
    }
    if (['not_run', 'not_executed', 'unrun', 'not_started', 'incomplete', 'pending', 'incorrect', 'failed'].includes(state)) {
      return 'incomplete';
    }
  }
  return confirmedExecution ? 'complete' : 'unknown';
}
function savedAnswerState(record, codeExercise) {
  const entries = Object.entries(record || {}).map(([key, value]) => [normalizedKey(key), value]);
  for (const [key, value] of entries) {
    if (SAVED_ANSWER_KEYS.has(key)) {
      return { known: true, blank: isEmptyAnswer(value), field: key };
    }
  }
  for (const { key: containerKey, value: container } of studentContainers(record)) {
    for (const [nestedKey, nestedValue] of Object.entries(container)) {
      const normalized = normalizedKey(nestedKey);
      if (['answer', 'answer_code', 'code', 'solution', 'solution_code', 'user_code', 'student_code'].includes(normalized)) {
        return { known: true, blank: isEmptyAnswer(nestedValue), field: containerKey + '.' + normalized };
      }
    }
  }
  const studentContext = entries.some(([key, value]) =>
    STUDENT_CONTEXT_KEYS.has(key) && value !== null && value !== undefined
  );
  if (codeExercise && studentContext) {
    for (const [key, value] of entries) {
      if (['code', 'answer', 'solution', 'response', 'value'].includes(key)) {
        return { known: true, blank: isEmptyAnswer(value), field: key };
      }
    }
  }
  return { known: false, blank: false, field: null };
}

function exerciseLabel(record, fallback) {
  return String(record.title ?? record.name ?? record.label ?? record.prompt ??
    record.instruction ?? record.question_text ?? fallback).replace(/\s+/g, ' ').trim().slice(0, 120);
}

export function collectLessonExercises(payloads) {
  const found = new Map();
  const visit = (value, path, parentKey = '', depth = 0) => {
    if (depth > 24 || value === null || value === undefined) return;
    if (Array.isArray(value)) {
      value.forEach((item, index) => visit(item, path + '[' + index + ']', parentKey, depth + 1));
      return;
    }
    if (typeof value !== 'object') return;

    if (isExerciseRecord(value, parentKey)) {
      const id = String(value.exercise_id ?? value.activity_id ?? value.task_id ??
        value.question_id ?? value.id ?? path);
      const type = String(value.type ?? value.kind ?? value.exercise_type ??
        value.activity_type ?? value.question_type ?? value.content_type ?? '');
      const code = CODE_TYPE.test(type) ||
        [value.language, value.programming_language, value.editor_type, value.input_type]
          .some(candidate => CODE_TYPE.test(String(candidate || ''))) ||
        Object.keys(value).some(key => /code_editor|programming_task|student_code|user_code/i.test(key));
      const answer = savedAnswerState(value, code);
      const directStatus = statusOf(value);
      const nestedStatuses = studentContainers(value).map(item => statusOf(item.value));
      const generalStatus = directStatus !== 'unknown'
        ? directStatus
        : nestedStatuses.includes('incomplete')
          ? 'incomplete'
          : nestedStatuses.includes('complete')
            ? 'complete'
            : 'unknown';
      const executionStatus = code ? executionStatusOf(value) : 'unknown';
      const status = answer.known && answer.blank
        ? 'incomplete'
        : code
          ? executionStatus
          : generalStatus;
      const issue = answer.known && answer.blank
        ? 'blank_saved_solution'
        : status === 'incomplete'
          ? 'not_completed'
          : null;
      const item = {
        id,
        title: exerciseLabel(value, id),
        type: type || (code ? 'code' : 'exercise'),
        code,
        status: issue ? 'incomplete' : status,
        savedAnswerKnown: answer.known,
        savedAnswerBlank: answer.blank,
        savedAnswerField: answer.field,
        issue,
        sourcePath: path
      };
      const previous = found.get(id);
      if (!previous || (previous.status === 'unknown' && item.status !== 'unknown') ||
          (item.issue && !previous.issue) || (item.code && !previous.code)) {
        found.set(id, item);
      }
    }

    for (const [key, nested] of Object.entries(value)) {
      if (nested && typeof nested === 'object') {
        visit(nested, path ? path + '.' + key : key, key, depth + 1);
      }
    }
  };

  for (const [index, item] of (payloads || []).entries()) {
    visit(item?.payload ?? item, item?.path || 'payload[' + index + ']');
  }
  return [...found.values()];
}

function findLessonProgress(payloads, lessonId) {
  const candidates = [];
  const visit = (value, path, sourcePath, depth = 0) => {
    if (depth > 20 || value === null || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      value.forEach((item, index) => visit(item, path + '[' + index + ']', sourcePath, depth + 1));
      return;
    }
    const ids = [
      value.lecture_id, value.lesson_id, value.lecture?.id, value.lesson?.id, value.id
    ].filter(item => item !== undefined && item !== null).map(String);
    if (ids.includes(String(lessonId))) {
      const status = statusOf(value);
      if (status !== 'unknown') candidates.push({ status, sourcePath, path });
    }
    for (const [key, nested] of Object.entries(value)) {
      if (nested && typeof nested === 'object') visit(nested, path + '.' + key, sourcePath, depth + 1);
    }
  };

  for (const item of payloads || []) {
    const payload = item?.payload ?? item;
    const sourcePath = item?.path || '';
    visit(payload, '', sourcePath);
    const normalizedSourcePath = sourcePath.replace(/^\/api\/study(?=\/)/, '');
    if (normalizedSourcePath === '/students/lectures/' + lessonId ||
        normalizedSourcePath === '/students/lectures/' + lessonId + '/progress') {
      const status = statusOf(payload?.lecture || payload?.data || payload);
      if (status !== 'unknown') candidates.push({ status, sourcePath, path: 'response' });
    }
  }
  if (!candidates.length) return 'unknown';
  if (candidates.some(item => item.status === 'incomplete')) return 'incomplete';
  return 'complete';
}

export function analyzeLessonSnapshot({ lessonId, lecturePayload, browserSnapshot }) {
  const payloads = [
    { path: '/lectures/' + lessonId, payload: lecturePayload },
    ...(browserSnapshot?.apiResponses || [])
  ].filter(item => item.payload !== null && item.payload !== undefined);
  const exercises = collectLessonExercises(payloads);
  const lessonProgress = findLessonProgress(payloads, lessonId);
  const page = browserSnapshot?.page || null;
  const pageInspected = Boolean(page?.href);
  const visibleEditorCount = numberOrNull(page?.editorCount) ?? 0;
  const detectedCodeExercises = exercises.filter(item => item.code).length;
  const hiddenCodeExercise = Boolean(page?.hasCodeEditor) && detectedCodeExercises === 0;
  const unknownExercises = exercises.filter(item => item.status === 'unknown').length;
  const incompleteExercises = exercises.filter(item => item.status === 'incomplete');
  const pageApiIdle = browserSnapshot?.pageIdle !== false;

  let status = 'unverified';
  let reason = 'QUREO did not expose a lesson completion state or enough exercise state to certify this lesson.';
  if (incompleteExercises.length || lessonProgress === 'incomplete') {
    status = 'incomplete';
    reason = incompleteExercises.length
      ? incompleteExercises.length + ' exercise(s) have an explicit incomplete state or blank saved solution'
      : 'QUREO reports this lesson as incomplete';
  } else if (lessonProgress === 'complete' && !unknownExercises && !hiddenCodeExercise && pageInspected && pageApiIdle) {
    status = 'complete';
    reason = exercises.length
      ? 'lesson completion and all detected exercise states are confirmed'
      : 'lesson completion is confirmed and no untracked code editor was detected';
  } else if (!pageInspected) {
    reason = 'the live lesson page could not be inspected; interactive editors or exercise state may be missing';
  } else if (!pageApiIdle) {
    reason = 'lesson page API requests did not settle before the audit timeout; completion evidence may be incomplete';
  } else if (hiddenCodeExercise) {
    reason = 'a code editor is present, but its saved solution or execution state was not exposed by the lesson API';
  } else if (unknownExercises) {
    reason = unknownExercises + ' detected exercise(s) have no confirmed completion state';
  }

  return {
    id: String(lessonId),
    title: String(page?.title || ''),
    status,
    reason,
    exerciseCount: exercises.length,
    incompleteExerciseCount: incompleteExercises.length,
    unknownExerciseCount: unknownExercises + (hiddenCodeExercise ? 1 : 0),
    codeEditorCount: visibleEditorCount,
    codeEditorLanguages: Array.isArray(page?.codeEditorLanguages)
      ? [...new Set(page.codeEditorLanguages.map(value => String(value).trim().toLowerCase()).filter(Boolean))]
      : [],
    pageApiIdle: typeof browserSnapshot?.pageIdle === 'boolean' ? browserSnapshot.pageIdle : null,
    codeExerciseCount: detectedCodeExercises,
    exercises,
    apiRequestCount: Number(browserSnapshot?.apiRequestCount || 0),
    apiRequests: Array.isArray(browserSnapshot?.apiRequests)
      ? browserSnapshot.apiRequests.map(item => ({
          path: String(item.path || ''),
          method: String(item.method || 'GET').toUpperCase(),
          status: numberOrNull(item.status),
          mimeType: String(item.mimeType || ''),
          finished: item.finished === true
        }))
      : [],
    blockedMutationCount: Number(browserSnapshot?.blockedMutationCount || 0),
    pageInspected
  };
}

export function extractJewelStatus(...sources) {
  const values = [];
  const flags = [];
  const visit = (value, path, depth = 0) => {
    if (depth > 16 || value === null || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      value.forEach((item, index) => visit(item, path + '[' + index + ']', depth + 1));
      return;
    }
    for (const [key, nested] of Object.entries(value)) {
      const normalized = normalizedKey(key);
      if (/^(is_)?perfect$|is_full_jewel|all_jewels_earned/.test(normalized) && typeof nested === 'boolean') {
        flags.push(nested);
      }
      if (/(diamond|gem|jewel|star)/.test(normalized)) {
        const number = numberOrNull(nested);
        if (number !== null) values.push({ key: normalized, value: number, path: path + '.' + key });
      }
      if (nested && typeof nested === 'object') visit(nested, path + '.' + key, depth + 1);
    }
  };
  sources.forEach((source, index) => visit(source, 'jewel_source_' + index));

  const maximum = values.find(item => /max|total|full/.test(item.key))?.value ?? null;
  const count = values.find(item => !/max|total|full/.test(item.key))?.value ?? null;
  const explicitPerfect = flags.includes(true);
  const explicitNotPerfect = flags.includes(false);
  const numericPerfect = maximum !== null && count !== null ? count >= maximum : null;
  const signals = [
    ...(explicitPerfect ? [true] : []),
    ...(explicitNotPerfect ? [false] : []),
    ...(numericPerfect !== null ? [numericPerfect] : [])
  ];
  const perfect = signals.length && signals.every(value => value === signals[0])
    ? signals[0]
    : null;
  return { available: values.length > 0 || flags.length > 0, count, maximum, perfect, values };
}

function lessonSummary(lessons) {
  return {
    total: lessons.length,
    complete: lessons.filter(item => item.status === 'complete').length,
    incomplete: lessons.filter(item => item.status === 'incomplete').length,
    unverified: lessons.filter(item => item.status === 'unverified').length,
    exercises: lessons.reduce((sum, item) => sum + item.exerciseCount, 0),
    incompleteExercises: lessons.reduce((sum, item) => sum + item.incompleteExerciseCount, 0),
    unverifiedExercises: lessons.reduce((sum, item) => sum + item.unknownExerciseCount, 0),
    codeEditors: lessons.reduce((sum, item) => sum + item.codeEditorCount, 0)
  };
}

function isAuthenticationError(error) {
  return error?.code === 'AUTH_EXPIRED' || error?.status === 401 ||
    /authentication expired \(HTTP 401\)/i.test(error?.message || '');
}

export async function verifyAccountCourses(client, user, {
  courseId = null,
  chapterId = null,
  onProgress = () => {}
} = {}) {
  const available = new Map();
  for (const item of user?.available_courses || []) {
    const id = courseIdOf(item);
    if (id) available.set(id, { id, name: item?.name || item?.title || id });
  }
  if (courseId && !available.has(String(courseId))) {
    available.set(String(courseId), { id: String(courseId), name: String(courseId) });
  }
  if (!available.size) throw new Error('QUREO returned no available courses for this account.');

  const browser = new QureoLectureBrowser(client, { onProgress });
  const courses = [];
  const totals = {
    courses: 0,
    chapters: 0,
    perfect: 0,
    complete: 0,
    repairable: 0,
    incomplete: 0,
    unverified: 0,
    lessons: 0,
    exercises: 0,
    incompleteExercises: 0,
    unverifiedExercises: 0,
    blockedMutations: 0,
    unavailableCourses: 0
  };
  const selected = courseId ? [available.get(String(courseId))] : [...available.values()];
  let browserUnavailableError = null;

  try {
    for (const accountCourse of selected) {
      onProgress('Scanning ' + accountCourse.name + ' (' + accountCourse.id + ')...');
      try {
        await client.request(`${COURSE_ORIGIN}/?content_id=${encodeURIComponent(accountCourse.id)}`, { method: 'GET' });
        const courseRaw = await client.json('/courses/' + encodeURIComponent(accountCourse.id));
        const sectionId = courseRaw?.basic_section?.id || courseRaw?.course?.basic_section?.id;
        if (!sectionId) throw new Error('Course response did not contain basic_section.id.');

        const [sectionRaw, progressRaw] = await Promise.all([
          client.json('/sections/' + encodeURIComponent(sectionId)),
          client.json('/students/sections/' + encodeURIComponent(sectionId) + '/chapters')
        ]);
        const chapters = asArray(sectionRaw).sort((a, b) =>
          Number(a.seq ?? a.sequence ?? 0) - Number(b.seq ?? b.sequence ?? 0)
        );
        if (!chapters.length) throw new Error('QUREO returned no chapter metadata for this course.');
        const selectedChapters = chapterId
          ? chapters.filter(chapter => String(chapter.id ?? chapter.chapter_id ?? '') === String(chapterId))
          : chapters;
        if (!selectedChapters.length) {
          if (chapterId) {
            onProgress('  Skipping ' + accountCourse.id + ': chapter ' + chapterId + ' is not in this course.');
            continue;
          }
          throw new Error('QUREO returned no chapter metadata for this course.');
        }
        const progressRows = asArray(progressRaw);
        const progressById = new Map(progressRows.map(row => [String(row.chapter_id), row]));
        const audited = [];

        for (const chapter of selectedChapters) {
          const id = String(chapter.id ?? chapter.chapter_id ?? '');
          if (!id) continue;
          const progress = progressById.get(id) || null;
          const sequence = chapter.seq ?? chapter.sequence ?? id;
          const title = chapter.name || chapter.title || 'Chapter ' + sequence;
          let detailPayload = null;
          let detail = null;
          let detailError = null;
          try {
            detailPayload = await client.json('/chapters/' + encodeURIComponent(id));
            detail = detailPayload?.chapter || detailPayload?.data?.chapter || detailPayload;
          } catch (error) {
            if (isAuthenticationError(error)) throw error;
            detailError = error.message;
          }

          const rawLessons = extractChapterLectures(detailPayload, chapter);
          const lessons = [];
          for (const [index, lesson] of rawLessons.entries()) {
            const lessonId = String(lesson.id ?? lesson.lecture_id ?? '');
            if (!lessonId) {
              lessons.push({
                id: 'unknown-' + index,
                title: lesson.title || lesson.name || 'Lesson ' + (index + 1),
                status: 'unverified',
                reason: 'QUREO did not return a lesson ID.',
                exerciseCount: 0,
                incompleteExerciseCount: 0,
                unknownExerciseCount: 1,
                codeEditorCount: 0,
                codeExerciseCount: 0,
                exercises: [],
                apiRequestCount: 0,
                pageInspected: false
              });
              continue;
            }

            const lessonTitle = lesson.title || lesson.name || 'Lesson ' + (index + 1);
            const lessonUrl = COURSE_ORIGIN + '/chapter/' + encodeURIComponent(id) +
              '/lecture/' + encodeURIComponent(lessonId);
            let lecturePayload = null;
            let lectureError = null;
            try {
              lecturePayload = await initializeLecture(client, lessonId, lessonUrl);
            } catch (error) {
              if (isAuthenticationError(error)) throw error;
              lectureError = error.message;
            }

            let browserSnapshot = null;
            let browserError = browserUnavailableError;
            if (!browserUnavailableError) {
              try {
                browserSnapshot = await browser.inspectLecture(lessonId, lessonUrl);
              } catch (error) {
                if (isAuthenticationError(error)) throw error;
                browserError = error.message;
                if (/Chrome or Edge was not found|requires Chrome or Edge|No active QUREO browser session|Could not prepare the hidden QUREO browser/i.test(error.message)) {
                  browserUnavailableError = error.message;
                  onProgress('  Hidden browser inspection is unavailable. Remaining lessons will be marked unverified without repeated browser startup attempts.');
                }
              }
            }

            const lessonAudit = analyzeLessonSnapshot({
              lessonId,
              lecturePayload,
              browserSnapshot
            });
            lessonAudit.title = lessonTitle;
            if (browserError || lectureError) {
              lessonAudit.reason += ' ' + [lectureError, browserError].filter(Boolean).join(' | ');
            }
            lessons.push(lessonAudit);
            onProgress('  ' + sequence + ' / ' + lessonTitle + ': ' + lessonAudit.status.toUpperCase() +
              ' | ' + lessonAudit.exerciseCount + ' exercise(s)' +
              (lessonAudit.codeEditorCount ? ' | ' + lessonAudit.codeEditorCount + ' editor(s)' : ''));
          }

          const expected = numberOrNull(detail?.question_count ?? chapter.question_count ?? progress?.question_count);
          const best = numberOrNull(progress?.best_correct_count);
          const completed = isCompleted(progress, { ...chapter, ...detail });
          const testType = detail?.test_type || chapter.test_type || 'review';
          const assessment = await readAssessmentResult(client, id, testType);
          const correct = assessment.correctCount ?? best;
          const totalQuestions = expected ?? numberOrNull(progress?.question_count);
          const assessmentKnown = totalQuestions !== null && correct !== null;
          const assessmentPerfect = assessmentKnown && correct === totalQuestions &&
            (assessment.observed === 0 ||
              (assessment.observed === totalQuestions && assessment.observedCorrect === totalQuestions &&
                assessment.observedIncorrect === 0));
          const assessmentIncomplete = assessmentKnown && correct < totalQuestions &&
            (assessment.available || (completed && best !== null));
          const lessonTotals = lessonSummary(lessons);
          const lessonsVerified = lessons.length > 0 && lessons.every(item => item.status === 'complete');
          const confirmedLessonIssues = lessons.some(item => item.status === 'incomplete');
          const unknownLessonData = lessons.length === 0 || lessons.some(item => item.status === 'unverified');
          const jewels = extractJewelStatus(progress, assessment.payload, detail, chapter);
          const contentIncomplete = confirmedLessonIssues || lessonTotals.incompleteExercises > 0;
          const allContentVerified = lessonsVerified && !unknownLessonData;

          let status = 'unverified';
          let reason = lessons.length === 0
            ? detailError
              ? 'Chapter lesson metadata could not be loaded: ' + detailError
              : 'QUREO returned no lesson records in the chapter metadata. Lesson and exercise inspection did not run.'
            : 'QUREO did not expose enough lesson, exercise or assessment data to certify this chapter.';
          let repairAction = null;
          if (contentIncomplete) {
            status = 'incomplete';
            reason = confirmedLessonIssues
              ? 'one or more lessons or exercises are explicitly incomplete'
              : 'one or more saved exercise solutions are blank';
          } else if (assessmentIncomplete && allContentVerified && jewels.perfect !== false) {
            status = 'repairable';
            reason = correct + '/' + totalQuestions + ' assessment questions correct; lesson and exercise state is verified';
            repairAction = 'chapter-assessment';
          } else if (assessmentIncomplete) {
            status = 'incomplete';
            reason = correct + '/' + totalQuestions + ' assessment questions correct; lesson or exercise state is not fully verified, so automatic repair is unsafe';
          } else if (jewels.perfect === false) {
            status = 'incomplete';
            reason = 'QUREO confirms this chapter did not earn its full jewel reward';
          } else if (assessmentPerfect && completed && allContentVerified && jewels.perfect === true) {
            status = 'perfect';
            reason = 'perfect assessment, all lessons and exercises completed, and full jewel status confirmed';
          } else if (assessmentPerfect && completed && allContentVerified) {
            status = 'complete';
            reason = 'assessment and all lesson exercises are complete; QUREO did not expose enough jewel data to certify full jewels';
          }

          const row = {
            id,
            sequence: String(sequence),
            title,
            status,
            reason,
            repairAction,
            completed,
            correct,
            totalQuestions,
            assessment: {
              available: assessment.available,
              correct,
              total: totalQuestions,
              perfect: assessmentPerfect,
              observedResults: assessment.observed,
              resultType: assessment.type
            },
            jewels,
            lessonSummary: lessonTotals,
            lessons,
            lessonMetadataError: detailError,
            resultType: assessment.type
          };
          audited.push(row);
          totals[status]++;
          totals.chapters++;
          totals.lessons += lessonTotals.total;
          totals.exercises += lessonTotals.exercises;
          totals.incompleteExercises += lessonTotals.incompleteExercises;
          totals.unverifiedExercises += lessonTotals.unverifiedExercises;
        }

        const courseName = courseRaw?.course?.name || courseRaw?.name || accountCourse.name;
        courses.push({
          id: accountCourse.id,
          name: courseName,
          sectionId: String(sectionId),
          accessible: true,
          chapters: audited,
          perfect: audited.filter(row => row.status === 'perfect').length,
          complete: audited.filter(row => row.status === 'complete').length,
          repairable: audited.filter(row => row.status === 'repairable').length,
          incomplete: audited.filter(row => row.status === 'incomplete').length,
          unverified: audited.filter(row => row.status === 'unverified').length
        });
        totals.courses++;
      } catch (error) {
        if (isAuthenticationError(error)) throw error;
        onProgress('Could not inspect ' + accountCourse.name + ': ' + error.message + ' (excluded from audit totals)');
        courses.push({
          id: accountCourse.id,
          name: accountCourse.name,
          accessible: false,
          unavailable: true,
          chapters: [],
          error: error.message
        });
        totals.unavailableCourses++;
      }
    }
  } finally {
    await browser.close();
  }

  if (chapterId && totals.chapters === 0) {
    throw new Error('Chapter ' + chapterId + ' was not found in the selected account course(s). Check the chapter ID or pass --course <id>.');
  }

  return { courses, totals };
}
