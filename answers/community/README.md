# Community answer-bank imports

These source datasets were imported with the repository maintainer's stated permission from both upstream authors. Preserve source attribution and provenance when modifying or redistributing them.

## Sources

- [kky84rgkjy-maker/mohammad](https://github.com/kky84rgkjy-maker/mohammad), source commit `9e73d17e0667c6eb8f358ceda53c2abec2e9a7db`
  - `qureo_answers.json`: 884 question-ID answers across 143 chapter groups (choice and code).
  - `answers_archive_ar.json`: 678 answered Arabic financial-literacy questions across 73 lessons.
  - `answers_archive_en.json`: 141 answered English financial-literacy questions across 46 lessons.
  - `spx_api_bank*.json`: SPX test/block identifier maps, not answer text.
- [ahmedramey1985-collab/Qureo-Solver](https://github.com/ahmedramey1985-collab/Qureo-Solver), source commit `64e7566cca630d06a07d831e176b110525726c81`
  - `financial_answers_ar.json`: 655 Arabic financial-literacy answer records.
  - `javascript/chapter_01.json` through `chapter_08.json`: 125 JavaScript question records with answer objects and source-review flags.

## Import and answer-safety notes

- These files are preserved as source datasets. Their contents are not silently merged into the course-specific answer files.
- The QUREO ID bank can be parsed by the existing community-answer parser. Lesson archives use prompt/option/answer records and need question matching before they can be used as automatic submissions.
- The JavaScript chapter bank uses source IDs and ordinal positions rather than live QUREO question IDs. QUREO indexes 105 eligible choice/code entries by exact normalized prompt, rejects ambiguous duplicate prompts, and verifies choice answers against the live option text and ID. Blank, free-response, and text records are retained as source data but are not auto-submitted.
- Keep imported answers attributed to their source. Do not mark them as QUREO-verified unless an actual accepted result confirms them.
