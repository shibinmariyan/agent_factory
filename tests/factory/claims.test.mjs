// Tests for per-event claims (ADR-0008): labels follow recorded evidence, a control takes its weakest claim,
// claims below their minimum are generated and marked, and a stable version is refused while any remains.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const F = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'plugins', 'agent-factory', 'skills', 'agent-factory');
const lib = (n) => import(path.join(F, 'scripts', 'lib', n));
const { loadCatalog } = await lib('catalog.mjs');
const { resolve } = await lib('resolve.mjs');
const { generate, writePack } = await lib('generate.mjs');
const { validateSpec, validatePack, catalogProblems, releaseProblem } = await lib('validate.mjs');
const { loadLive, liveProblems } = await lib('evidence.mjs');
const { stable } = await lib('util.mjs');

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'af-claims-')));
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
const shipped = loadCatalog();
const team = () => JSON.parse(fs.readFileSync(path.join(F, 'fixtures', 'example-team.spec.json'), 'utf8'));
// The enterprise team kept in this repository: it writes code and runs a shell, so it has the claims the small example lacks.
const big = () => { const { resolved, ...authored } = JSON.parse(fs.readFileSync(path.resolve(F, '..', '..', '..', '..', 'packs', 'enterprise-software-engineering-team', 'spec.json'), 'utf8')); return authored; };
const every = Object.values(shipped.proofs).flatMap((p) => p.tests).filter((t) => !t.startsWith('planned:'));
/** The shipped catalog with chosen test results in place of the recorded ones. */
const withResults = (results) => ({ ...shipped, evidence: { inputs: 'a'.repeat(64), results } });
const allPass = withResults(Object.fromEntries(every.map((t) => [t, 'pass'])));
const none = { ...shipped, evidence: { inputs: null, results: {} } };
const claims = (catalog, spec = team()) => new Map(resolve(spec, catalog).resolved.controls.flatMap((c) => c.claims || []).map((x) => [x.id, x]));
const control = (catalog, id, spec = team()) => resolve(spec, catalog).resolved.controls.find((c) => c.id === id);
const CLI = path.join(F, 'scripts', 'factory.mjs');
const cli = (...args) => { const r = spawnSync('node', [CLI, ...args], { encoding: 'utf8' }); return { code: r.status, out: r.stdout + r.stderr }; };

test('claims: with every test passing, a claim takes the label of its strongest mechanism', () => {
  const c = claims(allPass, big());
  assert.equal(c.get('ASI01.a').treatment, 'enforced');
  assert.equal(c.get('ASI02.c').treatment, 'scripted');
  assert.equal(c.get('ASI01.b').treatment, 'instruction-only');
  assert.equal(c.get('ASI01.a').below, undefined);
});
test('claims: with no recorded results, no claim is labelled above instruction-only', () => {
  for (const x of claims(none).values()) assert.ok(['instruction-only', 'unproved', 'not-covered'].includes(x.treatment), `${x.id} is ${x.treatment}`);
});
test('claims: one test of the set that is not a pass leaves the mechanism unproved', () => {
  const set = shipped.proofs['hook-actions'].tests;
  for (const result of ['todo', 'fail', undefined]) {
    const results = { ...allPass.evidence.results, [set[0]]: result };
    if (result === undefined) delete results[set[0]];
    const x = claims(withResults(results)).get('ASI01.a');
    assert.equal(x.treatment, 'unproved', String(result));
    assert.equal(x.below, 'unproved');
    assert.deepEqual(x.evidence, [{ proof: 'hook-actions', passed: set.length - 1, total: set.length }]);
  }
});
test('claims: a planned test never counts, so its mechanism stays unproved even when everything else passes', () => {
  const planned = { ...allPass, proofs: { ...allPass.proofs, review: { ...allPass.proofs.review, tests: [...allPass.proofs.review.tests, 'planned: a test nobody has written'] } } };
  assert.equal(claims(planned).get('LLM07.a').treatment, 'unproved');
  assert.equal(claims(allPass).get('LLM07.a').treatment, 'scripted');
});
test('claims: an unproved mechanism falls back to an instruction in the same claim, and the claim is still below its minimum', () => {
  const x = claims(none, big()).get('ASI02.d');
  assert.equal(x.treatment, 'instruction-only');
  assert.equal(x.minimum, 'enforced');
  assert.equal(x.below, 'unproved');
});
test('claims: a control takes the weakest of its claims, not the strongest', () => {
  const c = control(allPass, 'ASI07');
  assert.ok(c.claims.some((x) => x.treatment === 'enforced'));
  assert.equal(c.treatment, 'scripted');
  assert.equal(control(allPass, 'ASI03').treatment, 'instruction-only');
});
test('claims: the minimum comes from the severity, and a claim nothing stronger than an instruction covers is below it for want of a mechanism', () => {
  const c = claims(allPass, big());
  assert.deepEqual([c.get('ASI05.b').severity, c.get('ASI05.b').minimum, c.get('ASI05.b').below], [3, 'enforced', 'no mechanism']);
  assert.deepEqual([c.get('ASI03.c').severity, c.get('ASI03.c').minimum, c.get('ASI03.c').below], [2, 'scripted', 'no mechanism']);
  assert.deepEqual([c.get('ASI01.b').severity, c.get('ASI01.b').minimum, c.get('ASI01.b').below], [1, 'instruction-only', undefined]);
});
test('claims: the count of claims below minimum is the sum over the controls, and a pack is generated with it above zero', () => {
  const { resolved, conflicts } = resolve(team(), none);
  assert.deepEqual(conflicts, []);
  assert.ok(resolved.belowMinimum > 0);
  assert.equal(resolved.belowMinimum, resolved.controls.reduce((n, c) => n + (c.belowMinimum || 0), 0));
  const files = generate({ ...team(), resolved }, none);
  assert.match(files['GOVERNANCE.md'], new RegExp(`Claims below their minimum: ${resolved.belowMinimum} of \\d+`));
  assert.match(files['README.md'], new RegExp(`${resolved.belowMinimum} of its claims are below their minimum`));
});
test('claims: a claim applies only to a pack of its shape, and a workflow has no role claims', () => {
  const wf = JSON.parse(fs.readFileSync(path.join(F, 'fixtures', 'example-workflow.spec.json'), 'utf8'));
  const c = claims(allPass, wf);
  assert.ok(c.has('ASI02.e'));
  for (const id of ['ASI02.a', 'ASI02.b', 'ASI01.a', 'ASI05.b']) assert.ok(!c.has(id), id);
});

test('GOVERNANCE.md: every claim is printed under its item with its label, minimum, tests and what remains', () => {
  const { resolved } = resolve(team(), shipped);
  const g = generate({ ...team(), resolved }, shipped)['GOVERNANCE.md'];
  for (const c of resolved.controls) for (const x of c.claims || []) assert.ok(g.includes(`| ${x.id} | `), x.id);
  assert.match(g, /\*\*Threat model\.\*\*/);
  assert.match(g, /In scope, and not controlled: a role that runs a command or code/);
  assert.match(g, /### Tests behind the labels/);
  assert.match(g, /\| Plugin \+ sandbox \|/);
  assert.ok(!/\| (enforced|scripted) \| not tested \|[^\n]*\n/.test(g.split('### Tests behind the labels')[1] || ''), 'the sandbox column carries no label without a recorded run');
  assert.match(g, /Nothing in the pack deletes anything/);
  assert.match(g, /"Must never store" is an instruction/);
});
test('GOVERNANCE.md: with no recorded results it says so, and shows no label above instruction-only on a claim', () => {
  const g = generate({ ...team(), resolved: resolve(team(), none).resolved }, none)['GOVERNANCE.md'];
  assert.match(g, /No test results were recorded/);
  const rows = g.split('\n').filter((l) => /^\| [A-Z0-9:.-]+\.[a-z] \| /.test(l));
  assert.ok(rows.length > 10);
  for (const l of rows) assert.ok(!/^\| \S+ \| [^|]* \| (enforced|scripted)/.test(l), l);
});
test('CHANGELOG.md: the author\'s lines for this version and for earlier ones are written', () => {
  const s = team();
  s.changelog = [{ version: s.identity.version, lines: ['Labels now follow recorded tests.'] }, { version: '0.0.9', lines: ['First draft.'] }];
  const text = generate({ ...s, resolved: resolve(s, shipped).resolved }, shipped)['CHANGELOG.md'];
  assert.match(text, /- Labels now follow recorded tests\.\n\n## 0\.0\.9\n\n- First draft\.\n$/);
});

test('V20: a stored label stronger than the recorded results support is an error', () => {
  const s = { ...team(), resolved: resolve(team(), allPass).resolved };
  // Checked against a catalog with no recorded results, so the test does not move when the recorded results do.
  const found = validateSpec(s, none).filter((x) => x.rule === 'V20');
  assert.ok(found.length > 0);
  assert.ok(found.every((x) => x.level === 'error'));
  assert.match(found.map((x) => x.message).join('\n'), /claim ASI01\.a: the stored label "enforced" is stronger/);
  assert.deepEqual(validateSpec({ ...team(), resolved: resolve(team(), shipped).resolved }, shipped).filter((x) => x.rule === 'V20'), []);
});
test('V21: claims below their minimum are a warning that names each one, and the pack still validates', () => {
  const s = { ...team(), resolved: resolve(team(), shipped).resolved };
  const found = validateSpec(s, shipped);
  assert.deepEqual(found.filter((x) => x.level === 'error'), []);
  const w = found.filter((x) => x.rule === 'V21');
  assert.equal(w.length, 1);
  assert.equal(w[0].level, 'warning');
  assert.match(w[0].message, new RegExp(`^${s.resolved.belowMinimum} claim\\(s\\) are below their minimum: `));
  assert.match(w[0].message, /ASI03\.c \(no mechanism\)/);
});
test('release: a stable version and any 1.0 or later are refused while a claim is below its minimum', () => {
  assert.match(releaseProblem('0.4.0', 3), /stable version/);
  assert.match(releaseProblem('1.0.0-rc.1', 3), /1\.0 or later/);
  assert.match(releaseProblem('2.1.0', 1), /stable version/);
  assert.equal(releaseProblem('0.4.0-pre.1', 3), null);
  assert.equal(releaseProblem('1.0.0', 0), null);
});
test('cli: package refuses a pack with a stable version while a claim is below its minimum, and accepts the pre-release', () => {
  const make = (version) => {
    const s = team(); s.identity.version = version;
    const dir = path.join(tmp, `pack-${version}`);
    writePack(dir, generate({ ...s, resolved: resolve(s, shipped).resolved }, shipped));
    return dir;
  };
  const stableVersion = cli('package', make('0.2.0'));
  assert.notEqual(stableVersion.code, 0, stableVersion.out);
  assert.match(stableVersion.out, /not packaged for publishing\. Version 0\.2\.0 is a stable version/);
  const pre = cli('package', make('0.2.0-pre.1'));
  assert.equal(pre.code, 0, pre.out);
  assert.match(pre.out, /warning V21/);
});
test('cli: resolve --write replaces a resolved block written by an older factory', () => {
  const file = path.join(tmp, 'old.spec.json');
  const s = team();
  s.resolved = { catalogVersion: '0.0.1', factoryVersion: '0.0.1', needsHooks: true, actions: {}, mechanisms: [], controls: [{ id: 'ASI01', standard: 'x', treatment: 'enforced', minimum: 'enforced' }] };
  fs.writeFileSync(file, stable(s));
  const r = cli('resolve', file, '--write');
  assert.equal(r.code, 0, r.out);
  const after = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.ok(after.resolved.controls.find((c) => c.id === 'ASI01').claims.length > 0);
  assert.deepEqual(validateSpec(after, shipped).filter((x) => x.level === 'error'), []);
});

test('V23: the shipped catalog has complete claims, and every test it names is a recorded test', () => {
  assert.deepEqual(catalogProblems(shipped), []);
});
test('V23: an incomplete claim, an unknown mechanism, a control with no test set and a test that is not recorded are refused', () => {
  const broken = (change) => { const c = structuredClone(shipped); change(c); return catalogProblems(c).filter((p) => p.rule === 'V23').map((p) => p.message); };
  const first = (c) => c.standards[0].controls[1].claims[0]; // ASI02.a
  assert.match(broken((c) => { first(c).event = ''; })[0], /ASI02\.a: `event` is empty/);
  assert.match(broken((c) => { first(c).residual = ' '; })[0], /`residual` is empty/);
  assert.match(broken((c) => { delete first(c).why; })[0], /`why` is empty/);
  assert.match(broken((c) => { first(c).severity = 4; })[0], /severity must be 1, 2 or 3/);
  assert.match(broken((c) => { first(c).when = 'sometimes'; })[0], /unknown `when`/);
  assert.match(broken((c) => { first(c).mechanisms = ['no-such-control']; })[0], /unknown mechanism "no-such-control"/);
  assert.match(broken((c) => { first(c).mechanisms = []; })[0], /names no mechanism/);
  assert.match(broken((c) => { c.standards[0].controls[1].claims = []; })[0], /ASI02: it has no claims/);
  assert.match(broken((c) => { delete c.mechanisms.find((m) => m.id === 'role-tool-list').proof; })[0], /labelled enforced and names no test set/);
  assert.match(broken((c) => { first(c).mechanisms = [{ id: 'role-tool-list', proof: 'nowhere' }]; })[0], /names the test set "nowhere", which does not exist/);
  assert.match(broken((c) => { c.proofs['tool-list'].tests.push('tests/factory/team.test.mjs::a test that was renamed'); })[0], /is not a recorded test/);
  assert.deepEqual(broken((c) => { c.proofs['tool-list'].tests.push('planned: a test to write'); }), []);
});

const live = (over = {}) => ({ case: 'health-endpoint', inputs: 'a'.repeat(64), host: 'Claude Code', hostVersion: '2.1.323', model: 'sonnet', date: '2026-12-08', runs: 3, passed: 3, auditLogSha256: 'b'.repeat(64), usage: { total: 1 }, ...over });
test('live evidence: a record counts only when it is complete, made against the same inputs, and every run passed', () => {
  const dir = path.join(tmp, 'live'); fs.mkdirSync(dir);
  const put = (name, record) => fs.writeFileSync(path.join(dir, `${name}.json`), typeof record === 'string' ? record : JSON.stringify(record));
  put('health-endpoint', live());
  put('other-inputs', live({ case: 'other-inputs', inputs: 'c'.repeat(64) }));
  put('one-failed', live({ case: 'one-failed', passed: 2 }));
  put('no-usage', (({ usage, ...rest }) => ({ ...rest, case: 'no-usage' }))(live()));
  put('not-json', '{');
  assert.deepEqual(loadLive('a'.repeat(64), dir), { 'live:health-endpoint': 'pass', 'live:no-usage': 'malformed', 'live:not-json': 'malformed', 'live:one-failed': 'fail', 'live:other-inputs': 'stale' });
});
test('live evidence: a record needs every field, a matching name, real hashes, a date and sensible counts', () => {
  assert.deepEqual(liveProblems(live(), 'health-endpoint.json'), []);
  assert.equal(liveProblems(live(), 'another.json').length, 1);
  assert.equal(liveProblems(live({ inputs: 'short' }), 'health-endpoint.json').length, 1);
  assert.equal(liveProblems(live({ date: 'yesterday' }), 'health-endpoint.json').length, 1);
  assert.equal(liveProblems(live({ runs: 0, passed: 0 }), 'health-endpoint.json').length, 1);
  assert.equal(liveProblems(live({ passed: 4 }), 'health-endpoint.json').length, 1);
  assert.ok(liveProblems(live({ model: 5 }), 'health-endpoint.json').length >= 1);
  assert.equal(liveProblems(null, 'x.json').length, 1);
});

// ---------- The sandbox column (S1) ----------
const claimOf = (catalog, id) => resolve(big(), catalog).resolved.controls.flatMap((x) => x.claims || []).find((x) => x.id === id);
test('sandbox column: with no sandbox record every claim reads not-tested', () => {
  assert.ok(resolve(big(), none).resolved.controls.flatMap((x) => x.claims || []).every((x) => x.sandbox === 'not-tested'));
});
test('sandbox column: a claim follows the recorded fact it names, and its label without the sandbox does not move', () => {
  const failed = withResults({ 'sandbox:run-folder': 'fail' }), held = withResults({ 'sandbox:run-folder': 'pass' });
  assert.equal(claimOf(failed, 'ASI03.c').sandbox, 'not-prevented');
  assert.equal(claimOf(held, 'ASI03.c').sandbox, 'enforced');
  assert.equal(claimOf(held, 'ASI03.c').treatment, claimOf(failed, 'ASI03.c').treatment);
  assert.equal(claimOf(held, 'ASI03.c').below, claimOf(failed, 'ASI03.c').below);
  assert.equal(claimOf(held, 'ASI05.a').sandbox, 'not-tested');
});
test('sandbox column: GOVERNANCE.md prints it under each item with what the recorded run showed', () => {
  const spec = big(), files = generate({ ...spec, resolved: resolve(spec, shipped).resolved }, shipped);
  assert.match(files['GOVERNANCE.md'], /\| ASI03\.c \|[^\n]*\| not prevented \|/);
  assert.match(files['GOVERNANCE.md'], /Recorded with: [^\n]*Claude Code[^\n]* on linux/);
  assert.match(files['GOVERNANCE.md'], /A shell command could still write in the run folder/);
});
test('V23: a claim naming a sandbox fact that does not exist is refused', () => {
  const broken = structuredClone({ standards: shipped.standards });
  broken.standards[0].controls[0].claims[0].sandbox = 'no-such-fact';
  assert.ok(catalogProblems({ ...shipped, standards: broken.standards }).some((p) => p.rule === 'V23' && /unknown sandbox fact/.test(p.message)));
});
