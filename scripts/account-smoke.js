import assert from 'node:assert/strict';
import { QureoHttpClient } from '../src/http.js';
import { QureoLectureBrowser } from '../src/qureoBrowser.js';

const userId = process.env.USERID?.trim();
const password = process.env.PASSWORD;

assert.ok(userId, 'Missing USERID repository secret.');
assert.ok(/^\d+$/u.test(userId), 'USERID must contain only the numeric QUREO student ID. The secret value was not printed.');
assert.ok(password, 'Missing PASSWORD repository secret.');

const client = new QureoHttpClient();
const loginInfo = await client.login(userId, password);
assert.ok(loginInfo && typeof loginInfo === 'object', 'Portal login did not return account information.');

const verifiedUser = await client.getUserInfo();
assert.ok(verifiedUser && typeof verifiedUser === 'object', 'Portal user-info response was invalid.');

const student = await client.json('/students/me');
assert.ok(student && typeof student === 'object', 'Learning API student response was invalid.');

const browser = new QureoLectureBrowser(client, { contentId: 'python_short_ar' });
let audit;
try {
  audit = await browser.inspectLecture(
    '511001040',
    'https://me-tp.qureo.education/chapter/511001/lecture/511001040'
  );
} finally {
  await browser.close();
}

const oauthRequests = audit.apiRequests.filter(request => request.path === '/oauth2/userinfo');
const studentRequests = audit.apiRequests.filter(request => request.path === '/api/study/students/me');
const summary = {
  portalLogin: 'passed',
  portalUserInfo: 'passed',
  learningApiStudent: 'passed',
  browserLesson: audit.page.href,
  browserPageTitle: audit.page.title,
  pageIdle: audit.pageIdle,
  visibleTextLength: audit.page.visibleTextLength,
  hasCodeEditor: audit.page.hasCodeEditor,
  codeEditorCount: audit.page.editorCount,
  hasRunControl: audit.page.hasRunControl,
  oauthUserInfoStatuses: oauthRequests.map(request => request.status),
  learningStudentStatuses: studentRequests.map(request => request.status),
  blockedMutations: audit.blockedMutationCount
};

console.log(JSON.stringify(summary, null, 2));
assert.ok(audit.page.hasCodeEditor, 'The authenticated lesson page did not render a code editor.');
assert.ok(audit.page.hasRunControl, 'The authenticated lesson page did not render a Run code control.');
assert.ok(oauthRequests.some(request => request.status >= 200 && request.status < 300),
  'The lesson page did not successfully load /oauth2/userinfo.');
console.log('QUREO account and read-only lesson smoke test passed.');
