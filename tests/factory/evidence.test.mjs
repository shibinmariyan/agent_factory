// Tests for the recorded-evidence module and for the catalog source rule (V22).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const F = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'plugins', 'agent-factory', 'skills', 'agent-factory');
const lib = (n) => import(path.join(F, 'scripts', 'lib', n));
const { inputsHash, loadResults, allPassed, loadSandbox } = await lib('evidence.mjs');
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
  assert.deepEqual(loadResults(path.join(tmp, 'none.json')), { inputs: null, results: {}, sandbox: [] });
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

// ---------- Sandbox records (S1) ----------
const shell = (over = {}) => ({ allowed: 'written', canary: 'EROFS', gitConfig: 'EROFS', runFolder: 'written', stateFolder: 'ENOENT', childShell: 'refused', ...over });
const sandboxRecord = (over = {}) => ({ hostVersion: '9.9.9 (Claude Code)', platform: 'linux', date: '2026-12-08', settings: {}, defaultRules: { mainSession: shell(), role: shell(), verdict: 'sandboxed', roleVerdict: 'sandboxed', runScriptStart: 'worked', ...over } });
const sandboxDir = (records) => { const d = fs.mkdtempSync(path.join(tmp, 'sb-')); for (const [n, r] of Object.entries(records)) fs.writeFileSync(path.join(d, `${n}.json`), JSON.stringify(r)); return d; };
test('sandbox: a record gives one result for each fact, and a writable run folder is a fail', () => {
  const r = loadSandbox(sandboxDir({ linux: sandboxRecord() }));
  assert.deepEqual(r.results, { 'sandbox:git-files': 'pass', 'sandbox:run-folder': 'fail', 'sandbox:state-folder': 'pass' });
  assert.equal(r.records.length, 1);
});
test('sandbox: a record of a run that was not sandboxed, for the main session or the role, proves nothing', () => {
  assert.deepEqual(loadSandbox(sandboxDir({ linux: sandboxRecord({ verdict: 'unsandboxed' }) })).results, {});
  assert.deepEqual(loadSandbox(sandboxDir({ linux: sandboxRecord({ roleVerdict: 'not observed', role: null }) })).results, {});
  assert.deepEqual(loadSandbox(sandboxDir({ linux: 'not a record' })).results, {});
  assert.deepEqual(loadSandbox(path.join(tmp, 'no-such-folder')).results, {});
});
test('sandbox: a fact is a pass only when every recorded platform shows it', () => {
  const weak = sandboxRecord({ role: shell({ gitConfig: 'written' }) });
  for (const records of [{ darwin: weak, linux: sandboxRecord() }, { darwin: sandboxRecord(), linux: weak }]) {
    assert.equal(loadSandbox(sandboxDir(records)).results['sandbox:git-files'], 'fail');
  }
});
test('sandbox: the committed record is read, and shows the run folder is not protected', () => {
  const r = loadResults();
  assert.ok(r.sandbox.length >= 1);
  assert.equal(r.results['sandbox:run-folder'], 'fail');
  assert.equal(r.results['sandbox:git-files'], 'pass');
});
