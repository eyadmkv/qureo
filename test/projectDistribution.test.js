import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const projectRoot = new URL('../', import.meta.url);
const packageJson = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

test('QStudy is a private source checkout with no npm publish lifecycle', () => {
  assert.equal(packageJson.private, true);
  assert.equal(packageJson.name, 'qstudy-cli-local');
  assert.equal(Object.hasOwn(packageJson, 'publishConfig'), false);
  assert.equal(Object.hasOwn(packageJson.scripts, 'prepublishOnly'), false);
  assert.equal(packageJson.bin.qstudy, 'src/qstudy-entry.js');
  assert.equal(packageJson.bin.qureo, 'src/entry.js');
  assert.equal(packageJson.bin.sprix, 'src/sprix-entry.js');
});

test('project documentation does not advertise an npm registry release', () => {
  const readme = fs.readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  const qstudyGuide = fs.readFileSync(new URL('../docs/qstudy.md', import.meta.url), 'utf8');

  for (const document of [readme, qstudyGuide]) {
    assert.doesNotMatch(document, /npm pack|npm install\s+-g|publish(?:ed|ing)? to npm|npm package is prepared/iu);
  }

  assert.match(readme, /maintained as a source checkout/iu);
  assert.match(readme, /npm link/iu);
});
