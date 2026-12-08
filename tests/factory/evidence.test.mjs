// Tests for the recorded-evidence module and for the catalog source rule (V22).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const F = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'plugins', 'agent-factory', 'skills', 'agent-factory');
const lib = (n) => import(path.join(F, 'scripts', 'lib', n));
const { inputsHash, loadResults, allPassed } = await lib('evidence.mjs');
const { loadCatalog } = await lib('catalog.mjs');
const { catalogProblems } = await lib('validate.mjs');

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'af-evidence-')));
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
const tree = (name, files) => {
  const root = path.join(tmp, name);
  for (const d of ['catalog', 'schemas', 'scripts', 'templates']) fs.mkdirSync(path.join(root, d), { recursive: true });
  for (const [rel, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); }
  return root;
};

test('evidence: the inputs hash is the same for the same files', () => {
  assert.equal(inputsHash(tree('a', { 'catalog/c.json': '{}', 'templates/t.tpl': 'x' })), inputsHash(tree('b', { 'catalog/c.json': '{}', 'templates/t.tpl': 'x' })));
});
test('evidence: the inputs hash changes when a template changes, is renamed or is added', () => {
  const base = inputsHash(tree('c', { 'templates/t.tpl': 'x' }));
  assert.notEqual(base, inputsHash(tree('d', { 'templates/t.tpl': 'y' })));
  assert.notEqual(base, inputsHash(tree('e', { 'templates/u.tpl': 'x' })));
  assert.notEqual(base, inputsHash(tree('f', { 'templates/t.tpl': 'x', 'scripts/new.mjs': '' })));
});
test('evidence: the results file itself is not an input, so recording results does not make them stale', () => {
  const root = tree('g', { 'templates/t.tpl': 'x' });
  const before = inputsHash(root);
  fs.mkdirSync(path.join(root, 'evidence'));
  fs.writeFileSync(path.join(root, 'evidence', 'results.json'), '{}');
  assert.equal(inputsHash(root), before);
});
test('evidence: an absent results file is no evidence', () => {
  assert.deepEqual(loadResults(path.join(tmp, 'none.json')), { inputs: null, results: {} });
});
test('evidence: only a recorded pass counts; absent, failed and todo do not, and no test proves nothing', () => {
  const recorded = { inputs: 'h', results: { a: 'pass', b: 'pass', c: 'todo', d: 'fail' } };
  assert.equal(allPassed(recorded, ['a', 'b']), true);
  assert.equal(allPassed(recorded, ['a', 'c']), false);
  assert.equal(allPassed(recorded, ['a', 'd']), false);
  assert.equal(allPassed(recorded, ['a', 'never-ran']), false);
  assert.equal(allPassed(recorded, []), false);
});

test('V22: every source in the shipped catalog is one https URL', () => assert.deepEqual(catalogProblems(loadCatalog()), []));
test('V22: a source that is a note, has a space, or is not https is refused', () => {
  const catalog = loadCatalog();
  for (const bad of ['https://openssf.org (exact page to confirm)', 'http://example.org/a', 'see the standard', 'https://', '']) {
    const copy = structuredClone(catalog);
    copy.standards.find((s) => s.id === 'checklists').controls[0].url = bad;
    assert.equal(catalogProblems(copy).length, 1, bad);
  }
});
