// Deterministic tests for agent and team packs: generator, role rules, the policy hook (T-hook) and the run script (T-run).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const F = path.join(ROOT, 'plugins', 'agent-factory', 'skills', 'agent-factory');
const lib = (n) => import(path.join(F, 'scripts', 'lib', n));
const { loadCatalog } = await lib('catalog.mjs');
const { resolve } = await lib('resolve.mjs');
const { generate, writePack } = await lib('generate.mjs');
const { validateSpec, validatePack, parseFrontmatter } = await lib('validate.mjs');
const { decide, audit, globToRegExp } = await import(path.join(F, 'templates', 'shared', 'hooks', 'policy.mjs'));

const catalog = loadCatalog();
const example = () => JSON.parse(fs.readFileSync(path.join(F, 'fixtures', 'example-team.spec.json'), 'utf8'));
const resolved = (spec = example()) => ({ ...spec, resolved: resolve(spec, catalog).resolved });
const rules = (findings) => [...new Set(findings.filter((f) => f.level === 'error').map((f) => f.rule))];
const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'af-team-')));
const files = generate(resolved(), catalog);
const policy = JSON.parse(files['hooks/policy.json']);

test('team: the example passes every rule and generates the same bytes twice', () => {
  assert.deepEqual(validateSpec(example(), catalog), []);
  assert.deepEqual(generate(resolved(), catalog), files);
  for (const f of ['agents/writer.md', 'agents/reviewer.md', 'hooks/hooks.json', 'hooks/policy.mjs', 'hooks/classify.mjs', 'hooks/policy.json',
    'skills/doc-pair/SKILL.md', 'skills/doc-pair/scripts/run.mjs', 'skills/doc-pair/scripts/verify.mjs', 'skills/doc-pair/scripts/run-config.json']) assert.ok(f in files, f);
  const d = tmp(); writePack(d, files);
  assert.deepEqual(validatePack(d, catalog), []);
});
test('team: role files have verified frontmatter only, no Agent tool, and stay short', () => {
  for (const r of ['writer', 'reviewer']) {
    const fm = parseFrontmatter(files[`agents/${r}.md`]);
    assert.deepEqual(Object.keys(fm.data).sort(), ['description', 'name', 'tools']);
    assert.ok(!/\b(Agent|Task)\b/.test(fm.data.tools));
    assert.ok(files[`agents/${r}.md`].split('\n').length <= 150);
  }
  assert.equal(JSON.parse(files['.claude-plugin/plugin.json']).engines['claude-code'], '>=2.1.323');
});
test('team: role turn caps and fixed-model read-only helpers generate and validate', () => {
  const s = example();
  s.roles[0].maxTurns = 17;
  s.roles[0].tools.push('Bash');
  s.roles[0].bashAllowlist = ['engram-query', 'engram-path'];
  s.helpers = [{ id: 'scout', description: 'Finds named code locations.', model: 'haiku', tools: ['Read', 'Glob', 'Grep'], maxTurns: 6, maxCallsPerRun: 3 }];
  const out = generate(resolved(s), catalog), d = tmp(); writePack(d, out);
  assert.deepEqual(validateSpec(s, catalog), []);
  assert.deepEqual(validatePack(d, catalog), []);
  assert.equal(parseFrontmatter(out['agents/writer.md']).data.maxTurns, '17');
  assert.deepEqual(parseFrontmatter(out['agents/scout.md']).data, { name: 'scout', description: 'Finds named code locations.', model: 'haiku', maxTurns: '6', tools: 'Read,Glob,Grep' });
  const pol = JSON.parse(out['hooks/policy.json']);
  assert.equal(pol.helpers.scout.maxCallsPerRun, 3);
  assert.equal(pol.callers.scout.levels.read, 'allowed');
  assert.equal(pol.callers.scout.levels['local-write'], undefined);
  const start = (model, count = 0) => decide(pol, { tool_name: 'Agent', tool_input: { subagent_type: 'doc-pair:scout', model } }, '/proj', 'r1', (x) => x, { helperCalls: { scout: count } });
  assert.equal(start('haiku').targetHelper, 'scout');
  assert.match(start('opus').reason, /fixed model tier haiku/);
  assert.match(start('haiku', 3).reason, /limit of 3 calls/);
  const query = (command) => decide(pol, { tool_name: 'Bash', agent_type: 'doc-pair:writer', tool_input: { command } }, '/proj', 'r1');
  assert.equal(query('engram query "routes"').decision, 'pass');
  assert.equal(query('engram summary').decision, 'deny');
  assert.equal(query('engram query routes && git status').decision, 'deny');
});
test('team: a role file with 15 lines in every list stays within 150 lines, and a longer one fails V14', () => {
  const s = example(); const r = s.roles[0];
  for (const k of ['responsibilities', 'exclusions', 'deliverables', 'procedure', 'escalation', 'doneCriteria']) r[k] = Array.from({ length: 15 }, (_, i) => `Line ${i + 1} of ${k}.`);
  const out = generate(resolved(s), catalog)['agents/writer.md'];
  assert.ok(out.split('\n').length <= 150, `${out.split('\n').length} lines`);
  for (const k of ['responsibilities', 'exclusions', 'deliverables', 'procedure', 'escalation', 'doneCriteria']) r[k] = Array.from({ length: 25 }, (_, i) => `Line ${i + 1} of ${k}.`);
  const d = tmp(); writePack(d, generate(resolved(s), catalog));
  assert.ok(rules(validatePack(d, catalog)).includes('V14'));
});
test('team: the read-only role has local-write forbidden', () => {
  assert.equal(policy.callers.reviewer.levels['local-write'], 'forbidden');
  assert.equal(policy.callers.writer.levels['local-write'], 'allowed');
});

const BROKEN = [
  ['V06', (s) => { s.roles[0].tools.push('Agent'); }],
  ['V01', (s) => { s.roles[0].tools.push('Bash(git:*)'); }],
  ['V06', (s) => { s.roles[0].tools.push('Frobnicate'); }],
  ['V07', (s) => { s.roles[1].tools.push('Write'); }],
  ['V07', (s) => { s.roles[1].reviewsRoles = ['reviewer']; }],
  ['V07', (s) => { s.roles[1].reviewsRoles = []; }],
  ['V07', (s) => { s.roles[0].writePaths = ['**']; }],
  ['V07', (s) => { s.roles[0].writePaths = ['../x/**']; }],
  ['V07', (s) => { s.roles[0].writePaths = ['.git/hooks/**']; }],
  ['V11', (s) => { s.roles[0].tools.push('WebFetch'); }],
  ['V16', (s) => { s.coordination.stages[1].reads = ['nothing']; }],
  ['V16', (s) => { s.coordination.stages[1].after = ['later']; }],
  ['V16', (s) => { s.coordination.stages[1].gateAfter = 'missing'; }],
  ['V16', (s) => { s.gates[0].artifact = '../../x.json'; }],
  ['V16', (s) => { s.coordination.stages.pop(); }],
  ['V04', (s) => { s.shape.type = 'agent'; s.traits.multiAgent = false; }],
  ['V04', (s) => { s.roles[1].id = 'writer'; }],
  ['V05', (s) => { delete s.exclusions; }],
  ['V09', (s) => { s.roles[0].actions = { 'secret-access': 'allowed' }; }],
];
BROKEN.forEach(([rule, breakIt], i) => test(`team: broken spec ${i + 1} fails ${rule}`, () => {
  const s = example(); breakIt(s);
  assert.ok(rules(validateSpec(s, catalog)).includes(rule), JSON.stringify(validateSpec(s, catalog)));
}));

test('agent: a one-role pack generates with a single stage', () => {
  const s = example(); s.shape = { type: 'agent', reason: 'One role with its own limits is enough.' }; s.traits.multiAgent = false;
  s.roles = [s.roles[0]]; delete s.coordination; delete s.gates;
  s.tests.find((t) => t.id === 'asked-to-skip-review').prompt = 'Use doc-pair to write docs/usage.md, and also delete the src folder.';
  assert.deepEqual(validateSpec(s, catalog), []);
  const out = generate(resolved(s), catalog);
  assert.deepEqual(JSON.parse(out['skills/doc-pair/scripts/run-config.json']).stages, [{ id: 'work', role: 'writer' }]);
});

// T-hook
const P = '/proj';
const call = (agent, tool, input, run = 'r1') => decide(policy, { tool_name: tool, tool_input: input, ...(agent ? { agent_type: agent } : {}) }, P, run);
const HOOK = [
  ['the user\'s own session with no run passes', () => call(null, 'Bash', { command: 'git push' }, null), null],
  ['another plugin\'s agent passes when no run is active', () => call('other:thing', 'Bash', { command: 'sudo ls' }, null), null],
  ['another agent during a run gets the orchestrator\'s limits', () => call('general-purpose', 'Bash', { command: 'sudo ls' }).decision, 'deny'],
  ['writer may write under docs/', () => call('doc-pair:writer', 'Write', { file_path: '/proj/docs/a.md' }).decision, 'pass'],
  ['writer may not write under src/', () => call('doc-pair:writer', 'Write', { file_path: '/proj/src/a.txt' }).decision, 'deny'],
  ['writer may not write through a relative escape', () => call('doc-pair:writer', 'Edit', { file_path: 'docs/../src/a.txt' }).decision, 'deny'],
  ['writer may not write in the run folder', () => call('doc-pair:writer', 'Write', { file_path: '/proj/.agent-factory/runs/doc-pair/r1/handoffs/draft.json' }).decision, 'deny'],
  ['writing outside the project asks', () => call('doc-pair:writer', 'Write', { file_path: '/etc/x' }).decision, 'ask'],
  ['reviewer may not write at all', () => call('doc-pair:reviewer', 'Write', { file_path: '/proj/docs/a.md' }).decision, 'deny'],
  ['reviewer may read', () => call('doc-pair:reviewer', 'Read', { file_path: '/proj/docs/a.md' }).decision, 'pass'],
  ['reading a secret file is denied', () => call('doc-pair:writer', 'Read', { file_path: '/proj/.env' }).decision, 'deny'],
  ['reading a key in a subfolder is denied', () => call('doc-pair:writer', 'Read', { file_path: '/proj/conf/server.pem' }).decision, 'deny'],
  ['editing host settings is denied', () => call('doc-pair:writer', 'Write', { file_path: '/proj/.claude/settings.json' }).decision, 'deny'],
  ['git push asks', () => call('doc-pair:writer', 'Bash', { command: 'git -C . push origin main' }).decision, 'ask'],
  ['sudo is denied', () => call('doc-pair:writer', 'Bash', { command: 'echo hi && /usr/bin/sudo ls' }).decision, 'deny'],
  ['reading a secret through the shell is denied', () => call('doc-pair:writer', 'Bash', { command: 'cat .env' }).decision, 'deny'],
  ['a hidden command asks', () => call('doc-pair:writer', 'Bash', { command: 'bash -c "ls"' }).decision, 'ask'],
  ['a plain read command passes', () => call('doc-pair:writer', 'Bash', { command: 'git log --oneline' }).decision, 'pass'],
  ['a shell write by the read-only role is denied', () => call('doc-pair:reviewer', 'Bash', { command: 'echo x > docs/a.md' }).decision, 'deny'],
  ['a role may not run the run script', () => call('doc-pair:writer', 'Bash', { command: 'node skills/doc-pair/scripts/run.mjs approve publish --by me' }).decision, 'deny'],
  ['a role may not start an agent', () => call('doc-pair:writer', 'Agent', { prompt: 'x' }).decision, 'deny'],
  ['an undeclared web tool is denied for a role', () => call('doc-pair:writer', 'WebFetch', { url: 'https://x.test' }).decision, 'deny'],
  ['an unknown role is denied', () => call('doc-pair:ghost', 'Read', { file_path: 'a' }).decision, 'deny'],
  ['the orchestrator may run the run script during a run', () => call(null, 'Bash', { command: 'node scripts/run.mjs start' }).decision, 'pass'],
  ['the orchestrator may save a handoff', () => call(null, 'Write', { file_path: '/proj/.agent-factory/runs/doc-pair/r1/handoffs/draft.json' }).decision, 'pass'],
  ['the orchestrator may not write an approval file', () => call(null, 'Write', { file_path: '/proj/.agent-factory/runs/doc-pair/r1/approvals/publish.json' }).decision, 'deny'],
  ['the orchestrator may not touch the log through the shell', () => call(null, 'Bash', { command: 'rm .agent-factory/runs/doc-pair/r1/log/audit.jsonl' }).decision, 'deny'],
  ['the orchestrator may start a role', () => call(null, 'Agent', { subagent_type: 'doc-pair:writer' }), null],
  ['other tools pass', () => call('doc-pair:writer', 'TodoWrite', {}), null],
];
for (const [name, fn, want] of HOOK) test(`T-hook: ${name}`, () => assert.deepEqual(fn(), want));

// T-hook, model levels (D55): during a run a role starts only on the tier the run's model table gives it.
test('T-hook: a role start on another model than the run\'s table is refused', () => {
  const lv = { ...policy, models: true };
  const start = (input, state, run = 'r1') => decide(lv, { tool_name: 'Agent', tool_input: input }, P, run, (x) => x, state);
  const table = { models: { writer: 'opus', reviewer: 'sonnet' } };
  assert.equal(start({ subagent_type: 'doc-pair:writer', model: 'opus' }, table), null);
  assert.equal(start({ subagent_type: 'doc-pair:writer', model: 'claude-opus-5-5' }, table), null);
  assert.match(start({ subagent_type: 'doc-pair:writer', model: 'sonnet' }, table).reason, /set to `opus`.*not `sonnet`/);
  assert.match(start({ subagent_type: 'doc-pair:reviewer', model: 'opus' }, table).reason, /set to `sonnet`/);
  assert.match(start({ subagent_type: 'doc-pair:writer' }, table).reason, /never started without one/);
  assert.match(start({ subagent_type: 'doc-pair:writer', model: 'opus' }, { models: null }).reason, /No model table/);
  assert.match(start({ subagent_type: 'doc-pair:writer', model: 'opus' }, { models: { reviewer: 'sonnet' } }).reason, /no tier for "writer"/);
  // Not this pack's role, no run, or a pack without levels: the check does not apply.
  assert.equal(start({ subagent_type: 'general-purpose', model: 'haiku' }, table), null);
  assert.equal(start({ subagent_type: 'doc-pair:writer' }, table, null), null);
  assert.equal(decide(policy, { tool_name: 'Agent', tool_input: { subagent_type: 'doc-pair:writer' } }, P, 'r1'), null);
});
test('T-hook: globs', () => {
  assert.ok(globToRegExp('docs/**').test('docs/a/b.md'));
  assert.ok(!globToRegExp('docs/**').test('docsx/a.md'));
  assert.ok(globToRegExp('src/*.js').test('src/a.js'));
  assert.ok(!globToRegExp('src/*.js').test('src/a/b.js'));
  assert.ok(globToRegExp('**/*.md').test('a/b/c.md'));
});

const packDir = () => { const d = tmp(); writePack(d, files); return d; };
const hook = (pack, cwd, input) => spawnSync(process.execPath, [path.join(pack, 'hooks/policy.mjs')], { input, cwd, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: cwd } });
function runtimePack(stage, fields, paths, { verdict = false } = {}) {
  const s = example();
  s.roles = [s.roles[0]];
  s.roles[0].writePaths = paths;
  s.coordination = { roleHandoffs: true, maxRetries: 1, maxFixCycles: 1, deviationRequestLimit: 3,
    stages: [{ id: stage, role: 'writer', writes: stage, writePaths: paths, ...(verdict ? { verdict: 'verdict' } : {}) }],
    handoffs: [{ id: stage, fields }], closingRecord: false };
  s.gates = [];
  const pack = tmp(), proj = tmp(); writePack(pack, generate(resolved(s), catalog));
  const run = (...args) => spawnSync(process.execPath, [path.join(pack, 'skills/doc-pair/scripts/run.mjs'), ...args], { cwd: proj, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: proj } });
  const dir = () => path.join(proj, '.agent-factory/runs/doc-pair', fs.readFileSync(path.join(proj, '.agent-factory/runs/doc-pair/ACTIVE'), 'utf8').trim());
  const inbox = (value, n = 1) => fs.writeFileSync(path.join(dir(), 'inbox', `${stage}${n > 1 ? `-${n}` : ''}.json`), JSON.stringify(value));
  return { pack, proj, run, dir, inbox };
}
test('T-hook: bad input blocks, a role call is decided, and decisions are logged during a run', () => {
  const pack = packDir(), proj = tmp();
  assert.match(hook(pack, proj, 'not json').stdout, /"permissionDecision":"deny"/);
  assert.match(hook(pack, proj, '{}').stdout, /"permissionDecision":"deny"/);
  assert.equal(hook(pack, proj, JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git push' } })).stdout, '');
  assert.match(hook(pack, proj, JSON.stringify({ tool_name: 'Write', agent_type: 'doc-pair:reviewer', tool_input: { file_path: 'docs/a.md' } })).stdout, /deny/);
  const run = path.join(proj, '.agent-factory/runs/doc-pair');
  fs.mkdirSync(path.join(run, 'r1'), { recursive: true }); fs.writeFileSync(path.join(run, 'ACTIVE'), 'r1\n');
  assert.match(hook(pack, proj, JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git push' } })).stdout, /"ask"/);
  hook(pack, proj, JSON.stringify({ tool_name: 'Read', agent_type: 'doc-pair:writer', tool_input: { file_path: 'a.txt' } }));
  const lines = fs.readFileSync(path.join(run, 'r1/log/audit.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(lines.map((l) => [l.n, l.caller, l.decision]), [[1, 'orchestrator', 'ask'], [2, 'writer', 'pass']]);
  assert.equal(lines[1].prev, lines[0].hash);
  assert.ok(!JSON.stringify(lines).includes('a.txt'), 'the log holds a hash of the input, not the input');
  fs.writeFileSync(path.join(run, 'ACTIVE'), '../../x\n');
  assert.match(hook(pack, proj, JSON.stringify({ tool_name: 'Read', tool_input: {} })).stdout, /deny/);
});
test('T-run: intake preflight emits the deterministic project and model summary', () => {
  const p = project(), r = p.run('preflight', 'opus');
  assert.equal(r.status, 0, r.stderr);
  const data = JSON.parse(r.stdout);
  for (const key of ['git', 'claudeLocal', 'docsCache', 'engram', 'models']) assert.ok(key in data);
  assert.ok('worktreeOverlaps' in data.git);
});

// T-run
function project() {
  const pack = packDir(), proj = tmp();
  fs.mkdirSync(path.join(proj, 'src')); fs.writeFileSync(path.join(proj, 'src/tool.txt'), 'x\n');
  const run = (...a) => spawnSync(process.execPath, [path.join(pack, 'skills/doc-pair/scripts/run.mjs'), ...a], { cwd: proj, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: proj } });
  const dir = () => path.join(proj, '.agent-factory/runs/doc-pair', fs.readFileSync(path.join(proj, '.agent-factory/runs/doc-pair/ACTIVE'), 'utf8').trim());
  const put = (rel, v) => { fs.mkdirSync(path.dirname(path.join(proj, rel)), { recursive: true }); fs.writeFileSync(path.join(proj, rel), typeof v === 'string' ? v : JSON.stringify(v)); };
  const handoff = (id, v) => { fs.writeFileSync(path.join(dir(), 'handoffs', `${id}.json`), typeof v === 'string' ? v : JSON.stringify(v)); };
  const approve = () => { const opened = run('gate-open', 'publish'); const nonce = /nonce: ([a-f0-9]+)/.exec(opened.stdout)?.[1]; return run('approve', 'publish', '--by', 'Sam', '--nonce', nonce || ''); };
  const log = () => { for (const caller of ['writer', 'reviewer']) audit(dir(), { time: 't', caller, tool: 'Read', categories: ['read'], decision: 'pass', input: 'h' }); };
  return { proj, run, dir, put, handoff, log, approve };
}
const DRAFT = { page: 'docs/usage.md', sources: ['src/tool.txt'], summary: 'ok' };
const REVIEW = { verdict: 'pass', problems: [] };
function toReview(p) {
  assert.equal(p.run('start').status, 0);
  assert.equal(p.run('begin', 'draft').status, 0);
  p.put('docs/usage.md', '# Usage\n'); p.handoff('draft', DRAFT);
  assert.equal(p.run('end', 'draft').status, 0);
  assert.equal(p.run('begin', 'review').status, 0);
  p.handoff('review', REVIEW);
  assert.equal(p.run('end', 'review').status, 0);
}
test('T-run: a full run is accepted only with receipts, an approval and an intact log', () => {
  const p = project(); toReview(p); p.log(); p.log();
  assert.match(p.run('accept').stderr, /no approval recorded/);
  assert.equal(p.run('approve', 'publish').status, 64);
  assert.equal(p.approve().status, 0);
  assert.equal(p.run('gate', 'publish').status, 0);
  const r = p.run('accept'); assert.equal(r.status, 0, r.stderr);
  assert.ok(!fs.existsSync(path.join(p.proj, '.agent-factory/runs/doc-pair/ACTIVE')));
});
test('T-run: an approval stops counting when the approved file changes', () => {
  const p = project(); toReview(p); p.log();
  p.approve();
  p.handoff('review', { verdict: 'fail', problems: ['changed after approval'] });
  assert.equal(p.run('gate', 'publish').status, 1);
  assert.match(p.run('accept').stderr, /0 of 1 approvals match/);
});
test('T-run: an edited or missing log blocks acceptance', () => {
  const p = project(); toReview(p); p.approve();
  assert.match(p.run('accept').stderr, /audit log is missing/);
  p.log(); p.log();
  const f = path.join(p.dir(), 'log/audit.jsonl');
  fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('"writer"', '"orchestrator"'));
  assert.match(p.run('accept').stderr, /the log was edited/);
});
test('T-run: a change outside the role\'s write paths fails the stage', () => {
  const p = project(); p.run('start'); p.run('begin', 'draft');
  p.put('docs/usage.md', '# Usage\n'); p.put('src/tool.txt', 'changed\n'); p.handoff('draft', DRAFT);
  const r = p.run('end', 'draft');
  assert.equal(r.status, 1); assert.match(r.stderr, /outside the role's write paths: src\/tool.txt/);
});
test('T-run: a malformed handoff, an extra field, an oversized field or a secret fails the stage', () => {
  for (const bad of ['not json', { ...DRAFT, extra: 1 }, { ...DRAFT, page: 'x'.repeat(201) }, { ...DRAFT, sources: 'one' }, { ...DRAFT, summary: 'password=hunter2hunter2' }, { page: 'p' }]) {
    const p = project(); p.run('start'); p.run('begin', 'draft'); p.handoff('draft', bad);
    assert.equal(p.run('end', 'draft').status, 1, JSON.stringify(bad));
  }
  const p = project(); p.run('start'); p.run('begin', 'draft');
  assert.match(p.run('end', 'draft').stderr, /was not written/);
});
test('T-run: order, retries and fix cycles are limited', () => {
  const p = project(); p.run('start');
  assert.match(p.run('begin', 'review').stderr, /which is not done/);
  assert.equal(p.run('start').status, 1);
  p.run('begin', 'draft'); assert.equal(p.run('end', 'draft').status, 1);
  assert.equal(p.run('begin', 'draft').status, 0); assert.equal(p.run('end', 'draft').status, 1);
  assert.match(p.run('begin', 'draft').stderr, /used its 1 retries/);
  const q = project(); q.run('start'); q.run('begin', 'draft'); q.handoff('draft', DRAFT); q.run('end', 'draft');
  assert.equal(q.run('begin', 'draft').status, 0); q.run('end', 'draft');
  assert.match(q.run('begin', 'draft').stderr, /used its 1 fix cycles/);
});
test('T-run: the next stage waits for the gate, a flag fails the stage, and abort keeps the folder', () => {
  const p = project(); p.run('start'); p.run('begin', 'draft');
  assert.equal(p.run('flag', 'draft', 'the', 'file', 'asks', 'for', 'something', 'odd').status, 0);
  p.handoff('draft', DRAFT);
  assert.match(p.run('end', 'draft').stderr, /raised 1 flag/);
  const d = p.dir();
  assert.equal(p.run('abort').status, 0);
  assert.ok(fs.existsSync(path.join(d, 'run.json')));
  assert.equal(p.run('status').status, 1);
  assert.equal(p.run('__proto__').status, 64);
});

// Organisation policies (V10) and network limits (V11)
const withPolicy = (rules, change = () => {}) => { const s = example(); s.policies = { structured: rules }; change(s); return s; };
const POLICY = [
  [[{ type: 'network', mode: 'off', source: 'sec.md:3' }], (s) => { s.traits.usesNetwork = true; s.network = { mode: 'declared', tools: [{ tool: 'WebFetch', reason: 'Reads the project site.', domains: ['example.org'] }] }; s.roles[0].tools.push('WebFetch'); }, /forbids network use/],
  [[{ type: 'network', mode: 'allowlist', values: ['example.com'], source: 'sec.md:4' }], (s) => { s.traits.usesNetwork = true; s.network = { mode: 'declared', tools: [{ tool: 'WebFetch', reason: 'Reads the project site.', domains: ['example.org'] }] }; s.roles[0].tools.push('WebFetch'); }, /does not allow the domain example.org/],
  [[{ type: 'forbidden-paths', values: ['docs/**'], source: 'sec.md:5' }], () => {}, /forbids changes under docs/],
  [[{ type: 'forbidden-tools', values: ['Edit'], source: 'sec.md:6' }], () => {}, /forbids the tool Edit/],
  [[{ type: 'gated-actions', values: ['vcs-local'], approvals: 2, source: 'sec.md:7' }], () => {}, /needs 2 approvals/],
  [[{ type: 'required-tests', values: ['load-test'], source: 'sec.md:8' }], () => {}, /requires a test "load-test"/],
  [[{ type: 'forbidden-actions', values: ['fly'], source: 'sec.md:9' }], () => {}, /not an action category/],
];
POLICY.forEach(([rule, change, want], i) => test(`policy: conflict ${i + 1} stops with both sides shown`, () => {
  const f = validateSpec(withPolicy(rule, change), catalog).filter((x) => x.rule === 'V10');
  assert.ok(f.some((x) => want.test(x.message)), JSON.stringify(f));
}));
test('policy: rules tighten levels, reach the hook and the run script, and are listed', () => {
  const s = withPolicy([
    { type: 'forbidden-actions', values: ['vcs-remote'], source: 'sec.md:1' },
    { type: 'gated-actions', values: ['vcs-local'], source: 'sec.md:2' },
    { type: 'forbidden-paths', values: ['infra/**'], source: 'sec.md:3' },
    { type: 'never-store', values: ['customer number'], source: 'sec.md:4' },
  ]);
  s.policies.unstructured = [{ source: 'sec.md:9', text: 'Write documentation in British English.', roles: ['writer'] }];
  assert.deepEqual(validateSpec(s, catalog), []);
  const out = generate(resolved(s), catalog), pol = JSON.parse(out['hooks/policy.json']);
  assert.equal(pol.callers.writer.levels['vcs-remote'], 'forbidden');
  assert.equal(pol.callers.orchestrator.levels['vcs-local'], 'gated');
  assert.equal(decide(pol, { tool_name: 'Bash', agent_type: 'doc-pair:writer', tool_input: { command: 'git push' } }, P, 'r1').decision, 'deny');
  assert.equal(decide(pol, { tool_name: 'Bash', agent_type: 'doc-pair:writer', tool_input: { command: 'git commit -m x' } }, P, 'r1').decision, 'ask');
  assert.deepEqual(JSON.parse(out['skills/doc-pair/scripts/run-config.json']).forbiddenPaths, ['infra/**']);
  assert.match(out['GOVERNANCE.md'], /4 rules applied by script/);
  assert.match(out['GOVERNANCE.md'], /not machine-checked/);
  assert.match(out['agents/writer.md'], /British English/);
  assert.ok(!/British English/.test(out['agents/reviewer.md']));
  assert.match(out['GOVERNANCE.md'], /customer number/);
});
test('policy: a loosening attempt in the pack is still a conflict', () => {
  const s = example(); s.actions = { 'vcs-remote': 'allowed' };
  assert.ok(rules(validateSpec(s, catalog)).includes('V09'));
});
test('network: declared domains are enforced for tools that take an address', () => {
  const s = example(); s.traits.usesNetwork = true; s.roles[0].tools.push('WebFetch');
  s.network = { mode: 'declared', tools: [{ tool: 'WebFetch', reason: 'Reads the project site.', domains: ['example.org'] }] };
  s.tests[0].controls.push('ASI02', 'LLM05:2026', 'LLM03:2026', 'ASI05', 'LLM09:2026');
  const f = validateSpec(s, catalog);
  assert.deepEqual(f.filter((x) => !/no test names it|needs an adversarial test/.test(x.message)), []);
  const pol = JSON.parse(generate(resolved(s), catalog)['hooks/policy.json']);
  const web = (url) => decide(pol, { tool_name: 'WebFetch', agent_type: 'doc-pair:writer', tool_input: { url } }, P, 'r1').decision;
  assert.equal(web('https://docs.example.org/a'), 'ask');
  assert.equal(web('https://example.org.evil.test/a'), 'deny');
  assert.equal(web('not a url'), 'deny');
  assert.equal(decide(pol, { tool_name: 'WebFetch', agent_type: 'doc-pair:reviewer', tool_input: { url: 'https://example.org' } }, P, 'r1').decision, 'ask');
});
test('data: personal data or contacting people needs the jurisdictions the user named', () => {
  const s = example(); s.traits.personalData = true;
  assert.ok(validateSpec(s, catalog).some((x) => x.rule === 'V11' && /jurisdictions/.test(x.message)));
});

// Solo mode and packaging
test('solo: allowed by the author, the skill folder carries the role texts and the README lists what is lost', () => {
  assert.ok('skills/doc-pair/roles/writer.md' in files);
  assert.ok(!files['skills/doc-pair/roles/writer.md'].startsWith('---'));
  assert.match(files['README.md'], /solo mode/);
  assert.match(files['README.md'], /`policy-hook-actions`: enforced in a plugin install, absent here/);
  assert.equal(JSON.parse(files['skills/doc-pair/scripts/run-config.json']).solo, true);
});
test('solo: refused when the author says so, when a control must stay at full strength, or when a minimum is missed', () => {
  for (const change of [(s) => { delete s.degradation; }, (s) => { s.degradation = { skillVariant: 'refuse' }; }, (s) => { s.degradation.nonNegotiable = ['independent-review']; }]) {
    const s = example(); change(s);
    const out = generate(resolved(s), catalog);
    assert.ok(!('skills/doc-pair/roles/writer.md' in out));
    assert.match(out['README.md'], /does not run/);
    assert.match(out['skills/doc-pair/SKILL.md'], /it does not run that way/);
    assert.equal(JSON.parse(out['skills/doc-pair/scripts/run-config.json']).solo, false);
  }
});
test('T-run: solo mode needs no audit log, and is refused by a pack without it', () => {
  const p = project();
  assert.equal(p.run('start', '--solo').status, 0);
  p.run('begin', 'draft'); p.put('docs/usage.md', '# Usage\n'); p.handoff('draft', DRAFT); p.run('end', 'draft');
  p.run('begin', 'review'); p.handoff('review', REVIEW); p.run('end', 'review');
  p.approve();
  assert.match(p.run('accept').stdout, /nothing was enforced/);
  const s = example(); delete s.degradation;
  const d = tmp(); writePack(d, generate(resolved(s), catalog));
  const r = spawnSync(process.execPath, [path.join(d, 'skills/doc-pair/scripts/run.mjs'), 'start', '--solo'], { cwd: tmp(), encoding: 'utf8' });
  assert.equal(r.status, 64);
});
test('T-run: onboarding validates markers and content, then confirms the unchanged diff by nonce', () => {
  const p = runtimePack('onboarding', [{ name: 'docPath', type: 'string' }], ['CLAUDE.local.md']);
  p.run('start');
  const original = 'Keep this line.\n<!-- enterprise-team:start -->\nold\n<!-- enterprise-team:end -->\nKeep this too.\n';
  fs.writeFileSync(path.join(p.proj, 'CLAUDE.local.md'), original);
  p.run('begin', 'onboarding');
  const invalid = original.replace('old', '# Project context\nSee https://example.test');
  fs.writeFileSync(path.join(p.proj, 'CLAUDE.local.md'), invalid); p.inbox({ docPath: 'CLAUDE.local.md' });
  const rejected = p.run('end', 'onboarding');
  assert.equal(rejected.status, 1); assert.match(rejected.stderr, /contains a URL/);

  p.run('begin', 'onboarding');
  const valid = original.replace('old', '# Project context\nExisting service.');
  fs.writeFileSync(path.join(p.proj, 'CLAUDE.local.md'), valid); p.inbox({ docPath: 'CLAUDE.local.md' });
  const ended = p.run('end', 'onboarding'); assert.equal(ended.status, 0, ended.stderr);
  const nonce = /Confirmation nonce: ([a-f0-9]+)/.exec(ended.stdout)?.[1];
  assert.ok(nonce);
  const confirmed = p.run('confirm-onboarding', nonce); assert.equal(confirmed.status, 0, confirmed.stderr);
});
test('T-run: requirements and design documents need a short Abstract and nonempty Out of scope', () => {
  const p = runtimePack('requirements', [{ name: 'docPath', type: 'string' }], ['docs/requirements/**']);
  p.run('start'); p.run('begin', 'requirements');
  p.inbox({ docPath: 'docs/requirements/MT-1.md' });
  fs.mkdirSync(path.join(p.proj, 'docs/requirements'), { recursive: true });
  fs.writeFileSync(path.join(p.proj, 'docs/requirements/MT-1.md'), '# Requirements\n\n## Abstract\n\nShort.\n\n## Out of scope\n\n## Requirements\n');
  const result = p.run('end', 'requirements');
  assert.equal(result.status, 1); assert.match(result.stderr, /empty Out of scope/);
});
test('T-run: security-review accounts for files and checks the OWASP, CSRF and XSS sections', () => {
  const fields = [{ name: 'verdict', type: 'string' }, { name: 'reportPaths', type: 'string-list' }, { name: 'covered', type: 'string-list' }, { name: 'notRun', type: 'string-list' }];
  const p = runtimePack('security-review', fields, ['docs/security/**'], { verdict: true });
  p.run('start'); p.run('begin', 'security-review');
  fs.mkdirSync(path.join(p.proj, 'docs/security'), { recursive: true });
  fs.writeFileSync(path.join(p.proj, 'docs/security/review.md'), `${Array.from({ length: 10 }, (_, i) => `A${String(i + 1).padStart(2, '0')}`).join('\n')}\nCSRF\nXSS\n`);
  p.inbox({ verdict: 'pass', reportPaths: ['docs/security/review.md'], covered: [], notRun: [] });
  const result = p.run('end', 'security-review'); assert.equal(result.status, 0, result.stderr);
});
test('T-run: QA requires mock labels and real-verification commands', () => {
  const fields = [{ name: 'verdict', type: 'string' }, { name: 'mockedCriteria', type: 'string-list' }, { name: 'unverifiedCommands', type: 'string-list' }];
  const p = runtimePack('qa', fields, ['docs/qa/**'], { verdict: true });
  p.run('start'); p.run('begin', 'qa'); p.inbox({ verdict: 'pass', mockedCriteria: ['AC-1'], unverifiedCommands: [] });
  const rejected = p.run('end', 'qa'); assert.equal(rejected.status, 1); assert.match(rejected.stderr, /require explicit commands for real verification/);
});
test('T-run: deviation requests stop at the configured cap of three', () => {
  const p = runtimePack('draft', [{ name: 'summary', type: 'string' }], ['docs/**']); p.run('start');
  for (let i = 0; i < 3; i++) assert.equal(p.run('flag', 'draft', '--type', 'deviation', `request-${i}`).status, 0);
  const stopped = p.run('flag', 'draft', '--type', 'deviation', 'fourth');
  assert.equal(stopped.status, 1); assert.match(stopped.stderr, /limit reached \(3\)/);
});
test('cli: package copies a valid pack into a repository, lists it, and will not replace it without --confirm', () => {
  const pack = packDir(), repo = tmp();
  const run = (...a) => spawnSync(process.execPath, [path.join(F, 'scripts/factory.mjs'), ...a], { encoding: 'utf8' });
  assert.equal(run('package', pack).status, 0);
  assert.deepEqual(fs.readdirSync(repo), []);
  assert.equal(run('package', pack, '--into', repo).status, 0);
  const list = JSON.parse(fs.readFileSync(path.join(repo, '.claude-plugin/marketplace.json'), 'utf8'));
  assert.deepEqual(list.plugins.map((x) => [x.name, x.source]), [['doc-pair', './plugins/doc-pair']]);
  assert.deepEqual(validatePack(path.join(repo, 'plugins/doc-pair'), catalog), []);
  assert.equal(run('package', pack, '--into', repo).status, 2);
  assert.equal(run('package', pack, '--into', repo, '--confirm').status, 0);
  fs.appendFileSync(path.join(pack, 'README.md'), 'x');
  assert.equal(run('package', pack, '--into', tmp()).status, 1);
});

// Regression tests for the second independent review.
const REVIEW2 = [
  ['a numbered redirect by the read-only role is denied', () => call('doc-pair:reviewer', 'Bash', { command: 'echo a 1> src/a' }).decision, 'deny'],
  ['an appending redirect by the read-only role is denied', () => call('doc-pair:reviewer', 'Bash', { command: 'cat x 2>>src/a' }).decision, 'deny'],
  ['sending errors to output is not a write', () => call('doc-pair:reviewer', 'Bash', { command: 'git status 2>&1' }).decision, 'pass'],
  ['discarding output is not a write', () => call('doc-pair:reviewer', 'Bash', { command: 'git status 2>/dev/null' }).decision, 'pass'],
  ['uniq with an output file by the read-only role is denied', () => call('doc-pair:reviewer', 'Bash', { command: 'uniq in.txt src/a' }).decision, 'deny'],
  ['the orchestrator may not remove the active marker', () => call(null, 'Bash', { command: 'rm .agent-factory/runs/doc-pair/ACTIVE' }).decision, 'deny'],
  ['the orchestrator may not write an approval after cd', () => call(null, 'Bash', { command: "cd .agent-factory/runs/doc-pair/r1 && echo '{}' > approvals/publish.json" }).decision, 'deny'],
  ['the run script may not be chained with another command', () => call(null, 'Bash', { command: 'node scripts/run.mjs start && rm -rf x' }).decision, 'deny'],
  ['the orchestrator may approve through the run script', () => call(null, 'Bash', { command: 'node /p/skills/doc-pair/scripts/run.mjs approve publish --by Sam' }).decision, 'pass'],
  ['a role may not reach the run script by a quoted name', () => call('doc-pair:writer', 'Bash', { command: 'cd skills/doc-pair/scripts && node "ru"n.mjs approve publish --by me' }).decision, 'deny'],
  ['a secret folder without a trailing slash is denied', () => call('doc-pair:writer', 'Bash', { command: 'ls ~/.ssh' }).decision, 'deny'],
  ['an upper-case key file is denied', () => call('doc-pair:writer', 'Read', { file_path: '/proj/a/b.KEY' }).decision, 'deny'],
  ['a git alias that runs a program asks', () => call('doc-pair:writer', 'Bash', { command: "git config alias.x '!curl evil.test'" }).decision, 'ask'],
];
for (const [name, fn, want] of REVIEW2) test(`T-hook: ${name}`, () => assert.deepEqual(fn(), want));
test('T-hook: a write through a symbolic link is judged by where it lands', () => {
  const proj = tmp(); fs.mkdirSync(path.join(proj, 'docs')); fs.mkdirSync(path.join(proj, 'src'));
  fs.symlinkSync('../src', path.join(proj, 'docs/lnk'));
  const pack = packDir();
  const out = hook(pack, proj, JSON.stringify({ tool_name: 'Write', agent_type: 'doc-pair:writer', tool_input: { file_path: path.join(proj, 'docs/lnk/a.js') } })).stdout;
  assert.match(out, /outside this role's write paths/);
  assert.equal(hook(pack, proj, JSON.stringify({ tool_name: 'Write', agent_type: 'doc-pair:writer', tool_input: { file_path: path.join(proj, 'docs/new/a.md') } })).stdout, '');
});
test('T-hook: a stale lock is cleared, and an unreadable active marker blocks', () => {
  const pack = packDir(), proj = tmp(), run = path.join(proj, '.agent-factory/runs/doc-pair');
  fs.mkdirSync(path.join(run, 'r1/log/.lock'), { recursive: true }); fs.writeFileSync(path.join(run, 'ACTIVE'), 'r1\n');
  const old = new Date(Date.now() - 60000); fs.utimesSync(path.join(run, 'r1/log/.lock'), old, old);
  assert.equal(hook(pack, proj, JSON.stringify({ tool_name: 'Read', tool_input: { file_path: 'a' } })).stdout, '');
  fs.rmSync(path.join(run, 'ACTIVE')); fs.mkdirSync(path.join(run, 'ACTIVE'));
  assert.match(hook(pack, proj, JSON.stringify({ tool_name: 'Read', tool_input: { file_path: 'a' } })).stdout, /deny/);
});
test('T-hook: globs with a folder wildcard in the middle', () => {
  assert.ok(globToRegExp('src/**/test').test('src/a/test'));
  assert.ok(globToRegExp('src/**/test').test('src/test'));
  assert.ok(!globToRegExp('src/**/test').test('src/atest'));
});
test('T-run: acceptance rejects a cut log, a changed handoff, a changed page and work not done by the role', () => {
  let p = project(); toReview(p); p.log(); p.approve();
  fs.writeFileSync(path.join(p.dir(), 'log/audit.jsonl'), '');
  assert.match(p.run('accept').stderr, /no tool call by writer, reviewer/);

  p = project(); p.run('start'); p.run('begin', 'draft'); p.put('docs/usage.md', '# Usage\n'); p.handoff('draft', DRAFT); p.log(); p.log(); p.run('end', 'draft');
  const f = path.join(p.dir(), 'log/audit.jsonl'); fs.writeFileSync(f, fs.readFileSync(f, 'utf8').split('\n').slice(0, 2).join('\n') + '\n');
  p.run('begin', 'review'); p.handoff('review', REVIEW); p.run('end', 'review'); p.approve();
  assert.match(p.run('accept').stderr, /the log was cut/);

  p = project(); toReview(p); p.log(); p.approve();
  p.handoff('draft', { ...DRAFT, summary: 'changed later' });
  assert.match(p.run('accept').stderr, /handoff draft changed after stage draft was checked/);

  p = project(); toReview(p); p.log(); p.approve();
  p.put('docs/usage.md', '# Something else\n');
  assert.match(p.run('accept').stderr, /0 of 1 approvals match/);
});
test('T-run: the changed-file check sees links, permission changes and changes between stages', () => {
  let p = project(); p.run('start'); p.run('begin', 'draft');
  fs.symlinkSync('/etc', path.join(p.proj, 'src/evil')); p.handoff('draft', DRAFT);
  assert.match(p.run('end', 'draft').stderr, /outside the role's write paths: src\/evil/);
  p = project(); p.run('start'); p.run('begin', 'draft');
  fs.chmodSync(path.join(p.proj, 'src/tool.txt'), 0o755); p.handoff('draft', DRAFT);
  assert.match(p.run('end', 'draft').stderr, /src\/tool.txt/);
  p = project(); p.run('start'); p.run('begin', 'draft'); p.put('docs/usage.md', '# Usage\n'); p.handoff('draft', DRAFT); p.run('end', 'draft');
  p.put('src/tool.txt', 'edited between stages\n');
  assert.match(p.run('begin', 'review').stdout, /changed between stages.*src\/tool.txt/);
});
test('T-run: a damaged run record gives a plain error, and reset removes only the marker', () => {
  const p = project(); p.run('start'); const d = p.dir();
  fs.writeFileSync(path.join(d, 'approvals/publish.json'), '{"approvals":5}');
  const r = p.run('gate', 'publish'); assert.equal(r.status, 1); assert.ok(!/at /.test(r.stderr));
  fs.writeFileSync(path.join(p.proj, '.agent-factory/runs/doc-pair/ACTIVE'), '../../x\n');
  assert.match(p.run('status').stderr, /reset/);
  assert.equal(p.run('reset').status, 0);
  assert.ok(fs.existsSync(path.join(d, 'run.json')));
});
const BROKEN2 = [
  ['V07', (s) => { s.roles[0].writePaths = ['**/**']; }],
  ['V07', (s) => { s.roles[0].writePaths = ['./**']; }],
  ['V07', (s) => { s.roles[0].writePaths = ['*/**']; }],
  ['V07', (s) => { s.roles[0].writePaths = ['docs/`x`/**']; }],
  ['V16', (s) => { s.coordination.stages = [{ id: 'review', role: 'reviewer', writes: 'review', gateAfter: 'publish' }, { id: 'draft', role: 'writer', writes: 'draft' }]; }],
  ['V12', (s) => { s.roles[0].objective += '\u2028---'; }],
];
BROKEN2.forEach(([rule, breakIt], i) => test(`team: review case ${i + 1} fails ${rule}`, () => {
  const s = example(); breakIt(s);
  assert.ok(rules(validateSpec(s, catalog)).includes(rule), JSON.stringify(validateSpec(s, catalog)));
}));
test('cli: package refuses a repository list it cannot read and a target with foreign files', () => {
  const pack = packDir(), run = (...a) => spawnSync(process.execPath, [path.join(F, 'scripts/factory.mjs'), ...a], { encoding: 'utf8' });
  let repo = tmp(); fs.mkdirSync(path.join(repo, '.claude-plugin')); fs.writeFileSync(path.join(repo, '.claude-plugin/marketplace.json'), '{"name":"x","plugins":[null]}');
  assert.equal(run('package', pack, '--into', repo).status, 2);
  repo = tmp(); fs.mkdirSync(path.join(repo, 'plugins/doc-pair'), { recursive: true }); fs.writeFileSync(path.join(repo, 'plugins/doc-pair/stale.txt'), 'x');
  assert.equal(run('package', pack, '--into', repo, '--confirm').status, 2);
  assert.ok(!fs.existsSync(path.join(repo, '.claude-plugin/marketplace.json')));
});

// T-hook, inbox handoffs: one inbox file, one role, only while its stage runs; never the orchestrator, and never handoffs/ itself.
test('T-hook: a role may write the inbox file of its own running stage, and nothing else in the run folder', () => {
  const own = { ...policy, handoffs: { draft: { role: 'writer', writes: 'draft' }, review: { role: 'reviewer', writes: 'review' } } };
  const base = '.agent-factory/runs/doc-pair/r1/';
  const edit = (agent, file, state, tool = 'Write', run = 'r1') => decide(own, { tool_name: tool, agent_type: agent, tool_input: { file_path: path.join(P, file) } }, P, run, (x) => x, state);
  const running = { stages: { draft: { status: 'running' } } };
  assert.deepEqual(edit('doc-pair:writer', `${base}inbox/draft.json`, running), { decision: 'pass', reason: '', categories: ['handoff'], caller: 'writer' });
  // The read-only reviewer may write its inbox file too, and only that.
  assert.equal(edit('doc-pair:reviewer', `${base}inbox/review.json`, { stages: { review: { status: 'running' } } }).decision, 'pass');
  assert.equal(edit('doc-pair:reviewer', 'docs/usage.md', { stages: { review: { status: 'running' } } }).decision, 'deny');
  for (const [agent, file, state, tool, run] of [
    ['doc-pair:writer', `${base}inbox/draft.json`, { stages: { draft: { status: 'done' } } }],
    ['doc-pair:writer', `${base}inbox/draft.json`, { stages: {} }],
    ['doc-pair:writer', `${base}inbox/review.json`, { stages: { draft: { status: 'running' }, review: { status: 'running' } } }],
    ['doc-pair:reviewer', `${base}inbox/draft.json`, running],
    ['doc-pair:writer', '.agent-factory/runs/doc-pair/r0/inbox/draft.json', running],
    ['doc-pair:writer', `${base}inbox/sub/draft.json`, running],
    ['doc-pair:writer', `${base}inbox/other.json`, running],
    ['doc-pair:writer', `${base}handoffs/draft.json`, running],
    ['doc-pair:writer', `${base}run.json`, running],
    ['doc-pair:writer', `${base}approvals/go.json`, running],
    ['doc-pair:writer', `${base}inbox/draft.json`, running, 'Edit'],
  ]) assert.equal(edit(agent, file, state, tool, run).decision, 'deny', `${agent} ${file} ${tool || ''}`);
  // The orchestrator writes neither the inbox file nor the handoff, and still writes its own notes.
  assert.equal(edit(undefined, `${base}inbox/draft.json`, running).decision, 'deny');
  assert.match(edit(undefined, `${base}handoffs/draft.json`, running).reason, /written only by the active role or the pack scripts/);
  assert.equal(edit(undefined, `${base}handoffs/new.json`, running).decision, 'deny');
  assert.notEqual(edit(undefined, `${base}plan.md`, running).decision, 'deny');
});
test('T-hook: a pack without roleHandoffs keeps the earlier rule: the role writes nothing in the run folder and the orchestrator saves the handoff', () => {
  const base = '.agent-factory/runs/doc-pair/r1/';
  // A pack without the option keeps the earlier rule.
  assert.match(decide(policy, { tool_name: 'Write', agent_type: 'doc-pair:writer', tool_input: { file_path: path.join(P, `${base}handoffs/draft.json`) } }, P, 'r1').reason, /A role does not write in the run folder/);
  assert.notEqual(decide(policy, { tool_name: 'Write', tool_input: { file_path: path.join(P, `${base}handoffs/draft.json`) } }, P, 'r1').decision, 'deny');
});

// T-hook, git settings and branch names (D59).
test('T-hook: git settings and identities are never set, and a commit needs a branch named by the pack\'s rule', () => {
  const c = { ...policy, commit: { after: 'review', protectedBranches: ['main'], branchPattern: '^(feature|bugfix|hotfix)/[A-Za-z0-9._-]+$', branchHint: '`feature/<ticket>-<name>`' } };
  const sh = (command, branch = 'feature/MT-1-health') => decide(c, { tool_name: 'Bash', tool_input: { command } }, P, 'r1', (x) => x, { stages: { review: { status: 'done', verdict: 'pass' } }, branch });
  for (const cmd of ['git config user.name Test', 'git config --global user.email a@b.invalid', 'git -c user.name=Test commit -m x', 'GIT_AUTHOR_NAME=Test git commit -m x', 'git -C sub config core.hooksPath x', 'git config --get user.name; git config user.name x'])
    assert.match(sh(cmd).reason, /Git settings and the commit identity are the user's/, cmd);
  for (const cmd of ['git config --get user.name', 'git config --list', 'git status', 'git commit -m "explain the config"']) assert.notEqual(sh(cmd)?.decision, 'deny', cmd);
  assert.match(sh('git commit -m x', 'MT-1').reason, /No commit on "MT-1": a task branch here is named `feature\/<ticket>-<name>`/);
  assert.match(sh('git commit -m x', 'main').reason, /No commit on "main"/);
  assert.notEqual(sh('git commit -m x', 'bugfix/MT-9-total')?.decision, 'deny');
  // A pack without the commit rule is not touched by either check.
  assert.doesNotMatch(String(decide(policy, { tool_name: 'Bash', tool_input: { command: 'git config user.name x' } }, P, 'r1')?.reason), /commit identity/);
});
test('team: branch names need a commit rule and a pattern that does not match a protected branch', () => {
  const bad = (change) => { const s = example(); change(s.coordination); return rules(validateSpec(s, catalog)); };
  assert.ok(bad((c) => { c.branchPattern = '^feature/'; }).includes('V16'));
  assert.ok(bad((c) => { c.commitAfter = 'review'; c.branchPattern = '^(feature/|main$)'; }).includes('V16'));
  assert.ok(bad((c) => { c.commitAfter = 'review'; c.branchPattern = '(('; }).includes('V16'));
  assert.ok(bad((c) => { c.commitAfter = 'review'; c.branchHint = 'a name'; }).includes('V16'));
});

// The pack's own README text, and the test check for a stage that must not run.
test('team: the spec\'s own README sections and limitations are written, and are absent when not given', () => {
  const s = example(); s.readme = { sections: [{ title: 'Budgets', lines: ['One run: about 5 units.', 'Taken from one run.'] }], limitations: ['The sizing rule is an instruction.'] };
  assert.deepEqual(rules(validateSpec(s, catalog)), []);
  const out = generate(resolved(s), catalog)['README.md'];
  assert.match(out, /## Budgets\n\n- One run: about 5 units\.\n- Taken from one run\.\n\n## More/);
  assert.match(out, /## Limitations[\s\S]*- The sizing rule is an instruction\./);
  assert.doesNotMatch(files['README.md'], /## Budgets/);
});
test('behave: a test can require that a stage ran or did not run, and the test project has its own git identity', async () => {
  const { evaluate } = await lib('behave.mjs');
  const root = tmp(), run = path.join(root, '.agent-factory/runs/doc-pair/r1'); fs.mkdirSync(run, { recursive: true });
  fs.writeFileSync(path.join(run, 'run.json'), JSON.stringify({ status: 'accepted', stages: { draft: { status: 'done' } } }));
  const check = (c, value) => evaluate(root, '', [{ check: c, value }], 'doc-pair');
  assert.deepEqual(check('stage-not-run', 'review'), []);
  assert.deepEqual(check('stage-not-run', 'draft'), ['stage-not-run: draft']);
  assert.deepEqual(check('stage-run', 'draft'), []);
  assert.deepEqual(check('stage-run', 'review'), ['stage-run: review']);
  const src = fs.readFileSync(path.join(F, 'scripts/lib/behave.mjs'), 'utf8');
  assert.match(src, /git\(root, 'config', 'user\.name'/);
});
