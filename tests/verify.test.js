import assert from 'node:assert/strict';
import test from 'node:test';
import {
  analyzeLessonSnapshot,
  collectLessonExercises,
  extractChapterLectures,
  extractJewelStatus,
  verifyAccountCourses
} from '../src/verify.js';

test('preserves lectures returned beside the chapter object', () => {
  const chapterPayload = {
    chapter: {
      id: 90001,
      name: 'مقدمة',
      question_count: 6
    },
    lectures: [
      { id: 90001010, seq: 1, title: 'ما هي البرمجة؟ (١)' },
      { id: 90001020, seq: 2, title: 'ما هي البرمجة؟ (٢)' },
      { id: 90001030, seq: 3, title: 'كيفية استخدام المحرر' }
    ],
    section: { id: 5, course_id: 'javascript_ar' }
  };

  assert.deepEqual(extractChapterLectures(chapterPayload), chapterPayload.lectures);
});

test('preserves lectures from a wrapped chapter metadata response', () => {
  const lectures = [{ id: 90001010, title: 'Lesson' }];
  assert.deepEqual(
    extractChapterLectures({ data: { chapter: { id: 90001 }, lectures } }),
    lectures
  );
});

test('verify audits lessons from the real chapter response shape', async () => {
  const lectureRequests = [];
  const client = {
    jar: { cookies: [], header: () => '' },
    async request(url) {
      const parsed = new URL(url);
      if (parsed.pathname === '/api/study/lectures/90001010') {
        lectureRequests.push('/lectures/90001010');
        return new Response(JSON.stringify({
          lecture: { id: 90001010 },
          exercises: [{
            id: 'code-1',
            type: 'javascript_code',
            title: 'Run the code',
            progress: {
              executed: false,
              studentCode: 'console.log(1);'
            }
          }]
        }), {
          status: 200,
          headers: { 'content-type': 'application/json' }
        });
      }
      return { ok: true };
    },
    async json(path) {
      if (path === '/courses/javascript_ar') {
        return { course: { name: 'JavaScript' }, basic_section: { id: 5 } };
      }
      if (path === '/sections/5') {
        return [
          { id: 90001, seq: 1, name: 'مقدمة', question_count: 1 },
          { id: 90002, seq: 2, name: 'فصل آخر', question_count: 2 }
        ];
      }
      if (path === '/students/sections/5/chapters') {
        return [{
          chapter_id: 90001,
          completed_at: '2026-11-20T10:00:00Z',
          best_correct_count: 1,
          question_count: 1
        }];
      }
      if (path === '/chapters/90001') {
        return {
          chapter: { id: 90001, name: 'مقدمة', question_count: 1, test_type: 'review' },
          lectures: [{ id: 90001010, seq: 1, title: 'كيفية استخدام المحرر' }],
          section: { id: 5, course_id: 'javascript_ar' }
        };
      }
      if (path === '/students/chapters/90001/review/result') {
        return { result: { correct_count: 1 } };
      }
      throw new Error('Unexpected API path: ' + path);
    }
  };

  const report = await verifyAccountCourses(client, {
    available_courses: [{ content_id: 'javascript_ar', name: 'JavaScript' }]
  }, { chapterId: '90001' });

  assert.deepEqual(lectureRequests, ['/lectures/90001010']);
  assert.equal(report.totals.chapters, 1);
  assert.equal(report.totals.lessons, 1);
  assert.equal(report.totals.exercises, 1);
  assert.equal(report.totals.incompleteExercises, 1);
  assert.equal(report.courses[0].chapters[0].status, 'incomplete');
  assert.equal(report.courses[0].chapters[0].lessons[0].exercises[0].issue, 'not_completed');
});

test('detects a blank saved answer in a JavaScript code exercise', () => {
  const exercises = collectLessonExercises([{
    path: '/lectures/123',
    payload: {
      lecture: {
        id: '123',
        exercises: [{
          id: 'js-1',
          type: 'javascript_code',
          title: 'Print the result',
          student_answer: '   ',
          completed: false
        }]
      }
    }
  }]);

  assert.equal(exercises.length, 1);
  assert.equal(exercises[0].code, true);
  assert.equal(exercises[0].status, 'incomplete');
  assert.equal(exercises[0].issue, 'blank_saved_solution');
});

test('detects blank saved code nested in student progress', () => {
  const exercises = collectLessonExercises([{
    payload: {
      lecture: {
        exercises: [{
          id: 'activity-2',
          type: 'code_editor',
          prompt: 'Run the program',
          progress: {
            isExecuted: false,
            studentCode: ''
          }
        }]
      }
    }
  }]);

  assert.equal(exercises.length, 1);
  assert.equal(exercises[0].status, 'incomplete');
  assert.equal(exercises[0].savedAnswerBlank, true);
  assert.equal(exercises[0].savedAnswerField, 'progress.student_code');
});

test('recognizes a completed code exercise when execution and saved code are present', () => {
  const exercises = collectLessonExercises([{
    payload: {
      activities: [{
        id: 'activity-3',
        type: 'javascript_editor',
        title: 'Log a message',
        progress: {
          isExecuted: true,
          studentCode: 'console.log("ready");'
        }
      }]
    }
  }]);

  assert.equal(exercises.length, 1);
  assert.equal(exercises[0].status, 'complete');
  assert.equal(exercises[0].savedAnswerKnown, true);
  assert.equal(exercises[0].savedAnswerBlank, false);
});

test('does not treat populated code as executed without an execution signal', () => {
  const exercises = collectLessonExercises([{
    payload: {
      exercises: [{
        id: 'js-2',
        type: 'editor',
        language: 'javascript',
        title: 'Run this code',
        progress: {
          studentCode: 'console.log("hello");',
          answered: true
        }
      }]
    }
  }]);

  assert.equal(exercises.length, 1);
  assert.equal(exercises[0].code, true);
  assert.equal(exercises[0].savedAnswerKnown, true);
  assert.equal(exercises[0].savedAnswerBlank, false);
  assert.equal(exercises[0].status, 'unknown');
});

test('does not let a completed parent hide an explicitly unrun nested code task', () => {
  const exercises = collectLessonExercises([{
    payload: {
      exercises: [{
        id: 'js-3',
        type: 'javascript_code',
        completed: true,
        progress: {
          executed: false,
          studentCode: 'console.log(3);'
        }
      }]
    }
  }]);

  assert.equal(exercises.length, 1);
  assert.equal(exercises[0].status, 'incomplete');
  assert.equal(exercises[0].issue, 'not_completed');
});

test('reads exposed jewel count and maximum', () => {
  const result = extractJewelStatus({
    jewels_earned: 2,
    max_jewels: 3
  }, null);

  assert.equal(result.available, true);
  assert.equal(result.count, 2);
  assert.equal(result.maximum, 3);
  assert.equal(result.perfect, false);
});

test('recognizes an explicit full-jewel flag', () => {
  const result = extractJewelStatus({ is_perfect: true }, null);

  assert.equal(result.available, true);
  assert.equal(result.perfect, true);
});

test('does not certify a lesson from API progress alone when the page is unavailable', () => {
  const result = analyzeLessonSnapshot({
    lessonId: '123',
    lecturePayload: { lecture: { id: '123', completed: true } },
    browserSnapshot: null
  });

  assert.equal(result.status, 'unverified');
  assert.equal(result.pageInspected, false);
  assert.match(result.reason, /live lesson page could not be inspected/u);
});

test('reads lesson completion from the API-prefixed student progress route', () => {
  const result = analyzeLessonSnapshot({
    lessonId: '123',
    lecturePayload: { lecture: { id: '123' } },
    browserSnapshot: {
      page: { href: 'https://me-tp.qureo.education/chapter/1/lecture/123', editorCount: 0, hasCodeEditor: false },
      apiResponses: [{
        path: '/api/study/students/lectures/123',
        status: 200,
        payload: { completed: true }
      }],
      apiRequests: [{
        path: '/api/study/students/lectures/123',
        method: 'GET',
        status: 200,
        mimeType: 'application/json',
        finished: true
      }],
      pageIdle: true
    }
  });

  assert.equal(result.status, 'complete');
  assert.deepEqual(result.apiRequests, [{
    path: '/api/study/students/lectures/123',
    method: 'GET',
    status: 200,
    mimeType: 'application/json',
    finished: true
  }]);
});

test('keeps a completed lesson unverified when Python page APIs do not settle', () => {
  const result = analyzeLessonSnapshot({
    lessonId: '123',
    lecturePayload: { lecture: { id: '123', completed: true } },
    browserSnapshot: {
      page: { href: 'https://me-tp.qureo.education/chapter/1/lecture/123', editorCount: 0, hasCodeEditor: false },
      apiResponses: [],
      pageIdle: false
    }
  });

  assert.equal(result.status, 'unverified');
  assert.equal(result.pageApiIdle, false);
  assert.match(result.reason, /API requests did not settle/u);
});

test('reports an unverified Python editor when its state is absent from the API payload', () => {
  const result = analyzeLessonSnapshot({
    lessonId: '123',
    lecturePayload: { lecture: { id: '123', completed: true } },
    browserSnapshot: {
      page: {
        href: 'https://me-tp.qureo.education/chapter/1/lecture/123',
        editorCount: 1,
        hasCodeEditor: true,
        codeEditorLanguages: ['python']
      },
      apiResponses: [],
      pageIdle: true
    }
  });

  assert.equal(result.status, 'unverified');
  assert.equal(result.codeEditorCount, 1);
  assert.deepEqual(result.codeEditorLanguages, ['python']);
  assert.equal(result.unknownExerciseCount, 1);
});

test('keeps a visible code editor unverified when QUREO exposes no saved state', () => {
  const result = analyzeLessonSnapshot({
    lessonId: '123',
    lecturePayload: null,
    browserSnapshot: {
      page: {
        href: 'https://me-tp.qureo.education/chapter/90001/lecture/123',
        title: 'JavaScript',
        editorCount: 1,
        hasCodeEditor: true
      },
      apiResponses: [],
      apiRequestCount: 4
    }
  });

  assert.equal(result.status, 'unverified');
  assert.equal(result.codeEditorCount, 1);
  assert.match(result.reason, /code editor is present/i);
});

test('requires both lesson and exercise completion before marking a lesson complete', () => {
  const result = analyzeLessonSnapshot({
    lessonId: '123',
    lecturePayload: {
      lecture: {
        id: '123',
        isCompleted: true,
        exercises: [{
          id: 'js-1',
          type: 'javascript_code',
          progress: {
            isExecuted: true,
            studentCode: 'console.log(1);'
          }
        }]
      }
    },
    browserSnapshot: {
      page: {
        href: 'https://me-tp.qureo.education/chapter/90001/lecture/123',
        title: 'JavaScript',
        editorCount: 0,
        hasCodeEditor: false
      },
      apiResponses: [],
      apiRequestCount: 0
    }
  });

  assert.equal(result.status, 'complete');
  assert.equal(result.exerciseCount, 1);
});

test('excludes inaccessible account courses from audit chapter totals', async () => {
  const client = {
    async request() {
      return { ok: true };
    },
    async json(path) {
      if (path === '/courses/unavailable-course') {
        const error = new Error('QUREO API request failed: HTTP 404');
        error.status = 404;
        throw error;
      }
      throw new Error('Unexpected request: ' + path);
    }
  };

  const result = await verifyAccountCourses(client, {
    available_courses: [{ content_id: 'unavailable-course', name: 'Unavailable course' }]
  });

  assert.equal(result.courses.length, 1);
  assert.equal(result.courses[0].accessible, false);
  assert.equal(result.totals.courses, 0);
  assert.equal(result.totals.chapters, 0);
  assert.equal(result.totals.unverified, 0);
  assert.equal(result.totals.unavailableCourses, 1);
});
