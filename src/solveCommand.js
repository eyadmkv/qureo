export const PYTHON_COURSE_ID = 'python_short_ar';

export function resolveSolveTarget(courseOrRange, chapterRange, selectedCourse = null, endChapter = null) {
  const first = String(courseOrRange ?? '').toLowerCase();
  const second = String(chapterRange ?? '').toLowerCase();

  if (first === 'python') {
    if (selectedCourse && selectedCourse !== PYTHON_COURSE_ID) {
      throw new Error('The Python shortcut cannot be combined with a different --course value.');
    }
    if (second === 'to' || second === 'till') {
      if (!endChapter) throw new Error('Use "qureo solve python to <chapter>" or "qureo solve python till <chapter>".');
      return { courseId: PYTHON_COURSE_ID, targetChapter: String(endChapter) };
    }
    if (endChapter !== null && endChapter !== undefined) {
      throw new Error('Use one chapter range, or the "to"/"till" keyword followed by an end chapter.');
    }
    return { courseId: PYTHON_COURSE_ID, targetChapter: chapterRange || null };
  }

  if (first === 'to' || first === 'till') {
    if (!chapterRange || (endChapter !== null && endChapter !== undefined)) {
      throw new Error('Use "qureo solve to <chapter>" or "qureo solve till <chapter>".');
    }
    return { courseId: selectedCourse || null, targetChapter: String(chapterRange) };
  }

  if (second === 'to' || second === 'till') {
    if (!endChapter) throw new Error('Add the chapter number after "to" or "till".');
    return { courseId: selectedCourse || null, targetChapter: String(endChapter) };
  }

  if (chapterRange !== undefined || (endChapter !== null && endChapter !== undefined)) {
    throw new Error('Use "qureo solve to <chapter>" or "qureo solve till <chapter>" for an end chapter.');
  }

  return {
    courseId: selectedCourse || null,
    targetChapter: courseOrRange || null
  };
}
