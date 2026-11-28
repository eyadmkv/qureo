import { COURSE_ORIGIN } from './http.js';
import { getChapterAssessmentResultPath } from './solver.js';

function asArray(value) {
  if (Array.isArray(value)) return value;
  if (Array.isArray(value?.data)) return value.data;
  if (Array.isArray(value?.data?.chapters)) return value.data.chapters;
  if (Array.isArray(value?.chapters)) return value.chapters;
  if (Array.isArray(value?.section?.chapters)) return value.section.chapters;
  return [];
}

function courseIdOf(course) {
  return String(course?.content_id ?? course?.course_id ?? course?.id ?? '').trim();
}

function isCompleted(progress) {
  return Boolean(progress?.completed_at || progress?.is_completed === true ||
    progress?.completed === true || progress?.completed === 1);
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
      if (summary.observed || summary.correctCount !== null) return { ...summary, type, available: true };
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
    error: failures.join(' | ')
  };
}

export async function verifyAccountCourses(client, user, {
  courseId = null,
  onProgress = () => {}
} = {}) {
  const available = new Map();
  for (const item of user?.available_courses || []) {
    const id = courseIdOf(item);
    if (id) available.set(id, { id, name: item.name || item.title || id });
  }
  if (courseId && !available.has(String(courseId))) {
    available.set(String(courseId), { id: String(courseId), name: String(courseId) });
  }
  if (!available.size) {
    throw new Error('QUREO returned no available courses for this account.');
  }

  const courses = [];
  const totals = { complete: 0, repairable: 0, unverified: 0, chapters: 0 };
  const selected = courseId ? [available.get(String(courseId))] : [...available.values()];

  for (const accountCourse of selected) {
    onProgress('Scanning ' + accountCourse.name + ' (' + accountCourse.id + ')...');
    try {
      await client.request(`${COURSE_ORIGIN}/?content_id=${encodeURIComponent(accountCourse.id)}`, { method: 'GET' });
      const courseRaw = await client.json(`/courses/${encodeURIComponent(accountCourse.id)}`);
      const sectionId = courseRaw?.basic_section?.id || courseRaw?.course?.basic_section?.id;
      if (!sectionId) throw new Error('Course response did not contain basic_section.id.');

      const [sectionRaw, progressRaw] = await Promise.all([
        client.json(`/sections/${encodeURIComponent(sectionId)}`),
        client.json(`/students/sections/${encodeURIComponent(sectionId)}/chapters`)
      ]);
      const chapters = asArray(sectionRaw).sort((a, b) =>
        Number(a.seq ?? a.sequence ?? 0) - Number(b.seq ?? b.sequence ?? 0)
      );
      const progressById = new Map(asArray(progressRaw).map(row => [String(row.chapter_id), row]));
      const audited = [];

      for (const chapter of chapters) {
        const id = String(chapter.id ?? '');
        if (!id) continue;
        const progress = progressById.get(id) || {};
        const detailRaw = await client.json('/chapters/' + encodeURIComponent(id)).catch(() => null);
        const detail = detailRaw?.chapter || detailRaw?.data?.chapter || detailRaw || {};
        const sequence = chapter.seq ?? chapter.sequence ?? id;
        const title = chapter.name || chapter.title || 'Chapter ' + sequence;
        const expected = numberOrNull(detail.question_count ?? chapter.question_count ?? progress.question_count);
        const best = numberOrNull(progress.best_correct_count);
        const completed = isCompleted(progress);
        const testType = detail.test_type || chapter.test_type || 'review';
        const result = await readAssessmentResult(client, id, testType);
        const correct = result.correctCount ?? best;
        const totalQuestions = expected ?? numberOrNull(progress.question_count);
        let status;
        let reason;

        if (totalQuestions !== null && correct !== null && correct >= totalQuestions) {
          status = 'complete';
          reason = 'QUREO result confirms all ' + totalQuestions + ' assessment questions correct';
        } else if (correct !== null && totalQuestions !== null && correct < totalQuestions) {
          status = 'repairable';
          reason = correct + '/' + totalQuestions + ' assessment questions correct';
        } else if (!completed) {
          status = 'repairable';
          reason = 'chapter is not marked complete by QUREO';
        } else {
          status = 'unverified';
          reason = 'chapter is marked complete, but QUREO did not expose a score sufficient to verify a perfect result';
        }

        const row = {
          id,
          sequence: String(sequence),
          title,
          status,
          reason,
          completed,
          correct,
          totalQuestions,
          gems: numberOrNull(progress.diamond ?? progress.diamonds ?? progress.gem ?? progress.gems),
          lessonCount: asArray(detail.lectures || chapter.lectures).length,
          resultType: result.type
        };
        audited.push(row);
        totals[status]++;
        totals.chapters++;
      }

      courses.push({
        id: accountCourse.id,
        name: courseRaw?.course?.name || courseRaw?.name || accountCourse.name,
        sectionId: String(sectionId),
        chapters: audited,
        complete: audited.filter(row => row.status === 'complete').length,
        repairable: audited.filter(row => row.status === 'repairable').length,
        unverified: audited.filter(row => row.status === 'unverified').length
      });
    } catch (error) {
      if (error?.code === 'AUTH_EXPIRED') throw error;
      onProgress('Could not inspect ' + accountCourse.name + ': ' + error.message);
      courses.push({
        id: accountCourse.id,
        name: accountCourse.name,
        chapters: [],
        complete: 0,
        repairable: 0,
        unverified: 1,
        error: error.message
      });
      totals.unverified++;
    }
  }

  return { courses, totals };
}
