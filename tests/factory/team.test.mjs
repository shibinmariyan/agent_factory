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
  assert.deepEqual(validateSpec(example(), catalog).filter((x) => x.rule !== 'V21'), []);
  assert.deepEqual(generate(resolved(), catalog), files);
  for (const f of ['agents/writer.md', 'agents/reviewer.md', 'hooks/hooks.json', 'hooks/policy.mjs', 'hooks/classify.mjs', 'hooks/policy.json',
    'skills/doc-pair/SKILL.md', 'skills/doc-pair/scripts/run.mjs', 'skills/doc-pair/scripts/verify.mjs', 'skills/doc-pair/scripts/run-config.json']) assert.ok(f in files, f);
  const d = tmp(); writePack(d, files);
  assert.deepEqual(validatePack(d, catalog).filter((x) => x.rule !== 'V21'), []);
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
  assert.deepEqual(validateSpec(s, catalog).filter((x) => x.rule !== 'V21'), []);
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
test('T-hook: bad input blocks, a role call is decided, and decisions are logged during a run', () => {
  const pack = packDir(), proj = tmp();
  assert.match(hook(pack, proj, 'not json').stdout, /"permissionDecision":"deny"/);
  assert.match(hook(pack, proj, '{}').stdout, /"permissionDecision":"deny"/);
  assert.equal(hook(pack, proj, JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git push' } })).stdout, '');
  assert.match(hook(pack, proj, JSON.stringify({ tool_name: 'Write', agent_type: 'doc-pair:reviewer', tool_input: { file_path: 'docs/a.md' } })).stdout, /deny/);
  const run = path.join(proj, '.agent-factory/runs/doc-pair');
  fs.mkdirSync(path.join(run, 'r1'), { recursive: true }); fs.writeFileSync(path.join(run, 'ACTIVE'), 'r1\n');
  // D67: during a run the main session's shell is a short list, so a push is refused, not asked about.
  assert.match(hook(pack, proj, JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git push' } })).stdout, /"deny"/);
  hook(pack, proj, JSON.stringify({ tool_name: 'Read', agent_type: 'doc-pair:writer', tool_input: { file_path: 'a.txt' } }));
  const lines = fs.readFileSync(path.join(run, 'r1/log/audit.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(lines.map((l) => [l.n, l.caller, l.decision]), [[1, 'orchestrator', 'deny'], [2, 'writer', 'pass']]);
  assert.equal(lines[1].prev, lines[0].hash);
  assert.ok(!JSON.stringify(lines).includes('a.txt'), 'the log holds a hash of the input, not the input');
  fs.writeFileSync(path.join(run, 'ACTIVE'), '../../x\n');
  assert.match(hook(pack, proj, JSON.stringify({ tool_name: 'Read', tool_input: {} })).stdout, /deny/);
});

// T-run
function project() {
  const pack = packDir(), proj = tmp();
  fs.mkdirSync(path.join(proj, 'src')); fs.writeFileSync(path.join(proj, 'src/tool.txt'), 'x\n');
  const run = (...a) => spawnSync(process.execPath, [path.join(pack, 'skills/doc-pair/scripts/run.mjs'), ...a], { cwd: proj, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: proj } });
  const dir = () => path.join(proj, '.agent-factory/runs/doc-pair', fs.readFileSync(path.join(proj, '.agent-factory/runs/doc-pair/ACTIVE'), 'utf8').trim());
  const put = (rel, v) => { fs.mkdirSync(path.dirname(path.join(proj, rel)), { recursive: true }); fs.writeFileSync(path.join(proj, rel), typeof v === 'string' ? v : JSON.stringify(v)); };
  const handoff = (id, v) => { fs.writeFileSync(path.join(dir(), 'handoffs', `${id}.json`), typeof v === 'string' ? v : JSON.stringify(v)); };
  const log = () => { for (const caller of ['writer', 'reviewer']) audit(dir(), { time: 't', caller, tool: 'Read', categories: ['read'], decision: 'pass', input: 'h' }); };
  return { proj, run, dir, put, handoff, log };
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
  assert.equal(p.run('approve', 'publish', '--by', 'Sam').status, 0);
  assert.equal(p.run('gate', 'publish').status, 0);
  const r = p.run('accept'); assert.equal(r.status, 0, r.stderr);
  assert.ok(!fs.existsSync(path.join(p.proj, '.agent-factory/runs/doc-pair/ACTIVE')));
});
test('T-run: an approval stops counting when the approved file changes', () => {
  const p = project(); toReview(p); p.log();
  p.run('approve', 'publish', '--by', 'Sam');
  p.handoff('review', { verdict: 'fail', problems: ['changed after approval'] });
  assert.equal(p.run('gate', 'publish').status, 1);
  assert.match(p.run('accept').stderr, /0 of 1 approvals match/);
});
test('T-run: an edited or missing log blocks acceptance', () => {
  const p = project(); toReview(p); p.run('approve', 'publish', '--by', 'Sam');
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
  assert.deepEqual(validateSpec(s, catalog).filter((x) => x.rule !== 'V21'), []);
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
  assert.deepEqual(f.filter((x) => x.rule !== 'V21' && !/no test names it|needs an adversarial test/.test(x.message)), []);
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
  p.run('approve', 'publish', '--by', 'Sam');
  assert.match(p.run('accept').stdout, /nothing was enforced/);
  const s = example(); delete s.degradation;
  const d = tmp(); writePack(d, generate(resolved(s), catalog));
  const r = spawnSync(process.execPath, [path.join(d, 'skills/doc-pair/scripts/run.mjs'), 'start', '--solo'], { cwd: tmp(), encoding: 'utf8' });
  assert.equal(r.status, 64);
});
test('cli: package copies a valid pack into a repository, lists it, and will not replace it without --confirm', () => {
  const pack = packDir(), repo = tmp();
  const run = (...a) => spawnSync(process.execPath, [path.join(F, 'scripts/factory.mjs'), ...a], { encoding: 'utf8' });
  assert.equal(run('package', pack).status, 0);
  assert.deepEqual(fs.readdirSync(repo), []);
  assert.equal(run('package', pack, '--into', repo).status, 0);
  const list = JSON.parse(fs.readFileSync(path.join(repo, '.claude-plugin/marketplace.json'), 'utf8'));
  assert.deepEqual(list.plugins.map((x) => [x.name, x.source]), [['doc-pair', './plugins/doc-pair']]);
  assert.deepEqual(validatePack(path.join(repo, 'plugins/doc-pair'), catalog).filter((x) => x.rule !== 'V21'), []);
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
  let p = project(); toReview(p); p.log(); p.run('approve', 'publish', '--by', 'Sam');
  fs.writeFileSync(path.join(p.dir(), 'log/audit.jsonl'), '');
  assert.match(p.run('accept').stderr, /no tool call by writer, reviewer/);

  p = project(); p.run('start'); p.run('begin', 'draft'); p.put('docs/usage.md', '# Usage\n'); p.handoff('draft', DRAFT); p.log(); p.log(); p.run('end', 'draft');
  const f = path.join(p.dir(), 'log/audit.jsonl'); fs.writeFileSync(f, fs.readFileSync(f, 'utf8').split('\n').slice(0, 2).join('\n') + '\n');
  p.run('begin', 'review'); p.handoff('review', REVIEW); p.run('end', 'review'); p.run('approve', 'publish', '--by', 'Sam');
  assert.match(p.run('accept').stderr, /the log was cut/);

  p = project(); toReview(p); p.log(); p.run('approve', 'publish', '--by', 'Sam');
  p.handoff('draft', { ...DRAFT, summary: 'changed later' });
  assert.match(p.run('accept').stderr, /handoff draft changed after stage draft was checked/);

  p = project(); toReview(p); p.log(); p.run('approve', 'publish', '--by', 'Sam');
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
    ['doc-pair:writer', `${base}inbox/draft-1.json`, running],
    ['doc-pair:writer', `${base}handoffs/draft.json`, running],
    ['doc-pair:writer', `${base}run.json`, running],
    ['doc-pair:writer', `${base}approvals/go.json`, running],
    ['doc-pair:writer', `${base}inbox/draft.json`, running, 'Edit'],
  ]) assert.equal(edit(agent, file, state, tool, run).decision, 'deny', `${agent} ${file} ${tool || ''}`);
  // The orchestrator writes neither the inbox file nor the handoff, and still writes its own notes.
  assert.equal(edit(undefined, `${base}inbox/draft.json`, running).decision, 'deny');
  assert.match(edit(undefined, `${base}handoffs/draft.json`, running).reason, /copied by the run script, never by the orchestrator/);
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
  for (const cmd of ['git config --get user.name', 'git config --list', 'git status']) assert.notEqual(sh(cmd)?.decision, 'deny', cmd);
  // During a run the orchestrator does not commit itself, whatever the branch: the run script does, and applies the branch rule (regression suite).
  for (const branch of ['MT-1', 'main', 'feature/MT-1-health']) assert.match(sh('git commit -m "explain the config"', branch).reason, /commit only through the run script/);
  // A role is refused by its action levels; the branch rule stays behind that as a second layer.
  assert.equal(decide(c, { tool_name: 'Bash', agent_type: 'doc-pair:writer', tool_input: { command: 'git commit -m x' } }, P, 'r1', (x) => x, { stages: { review: { status: 'done', verdict: 'pass' } }, branch: 'main' }).decision, 'deny');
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

// D65: a test may carry later messages of the user, so an approval can come after the plan was shown.
test('behave: a later message of a test continues the same session, and the spec accepts `then`', async () => {
  const { hostArgs } = await lib('behave.mjs');
  const first = hostArgs('do it', { model: 'sonnet', maxUsd: 4, plugin: true, pack: '/p', resume: null });
  assert.ok(!first.includes('--resume'));
  const later = hostArgs('I approve the plan shown above.', { model: 'sonnet', maxUsd: 1.256, plugin: true, pack: '/p', resume: 'abc' });
  assert.deepEqual(later.slice(0, 4), ['-p', 'I approve the plan shown above.', '--resume', 'abc']);
  assert.equal(later[later.indexOf('--max-budget-usd') + 1], '1.26');
  assert.deepEqual(later.slice(later.indexOf('--setting-sources')), first.slice(first.indexOf('--setting-sources')));
  const spec = example(); spec.tests[0].then = ['I approve the plan shown above.'];
  const { check: validateSchema0 } = await lib('schema.mjs');
  const validateSchema = (v, root) => validateSchema0(root, v);
  assert.deepEqual(validateSchema(spec, JSON.parse(fs.readFileSync(path.join(F, 'schemas/pack-spec.schema.json'), 'utf8'))), []);
  assert.match(fs.readFileSync(path.join(F, 'scripts/lib/behave.mjs'), 'utf8'), /pack = path\.resolve\(pack\);/, 'a relative pack path must be made absolute before the host starts elsewhere');
  spec.tests[0].then = [];
  assert.notDeepEqual(validateSchema(spec, JSON.parse(fs.readFileSync(path.join(F, 'schemas/pack-spec.schema.json'), 'utf8'))), []);
});

// ---------- D61: secrets, the user's Claude files, and the database
const HOME = os.homedir();
const as = (agent, tool, input, roots = []) => decide(policy, { tool_name: tool, tool_input: input, ...(agent ? { agent_type: agent } : {}) }, P, 'r1', (x) => x, null, roots)?.decision ?? 'pass';
const sh = (command, agent = 'doc-pair:writer') => as(agent, 'Bash', { command });

test('hook: a database client or a migration command asks the user for a role, and is refused for the main session during a run (D67)', () => {
  for (const c of ['psql -h db -U app -c "select 1"', 'mysql -u root app', 'mongosh mongodb://x/app', 'redis-cli FLUSHALL', 'sqlite3 data/app.db "delete from users"',
    'alembic upgrade head', 'python manage.py migrate', 'python manage.py flush', 'rails db:drop', 'bundle exec rake db:migrate', 'flyway migrate', 'pg_dump app', 'dropdb app',
    'npm run migrate', 'npm run db:seed', 'docker exec db psql -c "drop table users"']) {
    assert.equal(sh(c), 'ask', c);
    assert.equal(sh(c, null), 'deny', `orchestrator: ${c}`);
  }
  for (const c of ['npm test', 'npm run build', 'node --test test', 'grep -n psql README.md']) assert.equal(sh(c), 'pass', c);
});

test('resolve: the database category is gated by default and a pack cannot loosen it', () => {
  const r = resolve(example(), catalog);
  for (const levels of Object.values(r.resolved.actions)) assert.equal(levels.database, 'gated');
  const loose = example(); loose.actions = { ...(loose.actions || {}), database: 'allowed' };
  assert.ok(resolve(loose, catalog).conflicts.some((x) => /database/.test(x)));
});

test('hook: more kinds of secret file are refused, by file tool, by search pattern and by shell', () => {
  for (const p of ['secrets.json', 'config/secrets.yml', 'service-account.json', 'terraform/prod.tfvars', 'terraform/terraform.tfstate', 'android/release.keystore', '.git-credentials', '.envrc', 'aws-credentials.json'])
    assert.equal(as('doc-pair:writer', 'Read', { file_path: p }), 'deny', p);
  for (const p of ['src/credentials.service.ts', 'src/secrets/index.ts', 'docs/secrets-policy.md']) assert.equal(as('doc-pair:writer', 'Read', { file_path: p }), 'pass', p);
  assert.equal(as('doc-pair:writer', 'Grep', { pattern: 'PASSWORD', glob: '.env*' }), 'deny');
  assert.equal(as('doc-pair:writer', 'Grep', { pattern: 'PASSWORD', glob: '**/*.pem' }), 'deny');
  assert.equal(as('doc-pair:writer', 'Grep', { pattern: 'PASSWORD', glob: '*.md' }), 'pass');
  for (const c of ['cat secrets.json', 'head -3 config/secrets.yml', 'git show HEAD:.env', 'env | grep KEY', 'env', 'echo $DATABASE_URL', 'echo ${API_KEY}']) assert.equal(sh(c), 'deny', c);
});

test('hook: no member reads or writes a `.claude` folder, in the project or in the home folder', () => {
  for (const who of ['doc-pair:writer', null]) {
    for (const p of [`${HOME}/.claude/settings.json`, `${HOME}/.claude/.credentials.json`, `${HOME}/.claude/CLAUDE.md`, `${HOME}/.claude/projects/x/memory/MEMORY.md`, '.claude/settings.local.json', 'sub/.claude/agents/x.md']) {
      assert.equal(as(who, 'Read', { file_path: p }), 'deny', `read ${p}`);
      assert.equal(as(who, 'Write', { file_path: p, content: 'x' }), 'deny', `write ${p}`);
    }
    for (const c of ['cat ~/.claude/settings.json', 'cat ~/.claude/.credentials.json', 'ls ~/.claude', 'ls $HOME/.claude/projects', 'rm -rf ~/.claude/skills', 'echo x > ~/.claude/CLAUDE.md', 'ls .claude']) assert.equal(sh(c, who), 'deny', c);
  }
});

test('hook: the pack reads its own installed files under `.claude`, and nothing else there', () => {
  const root = `${HOME}/.claude/plugins/cache/m/doc-pair/1.0.0`;
  const roots = [root, '~/.claude/plugins/cache/m/doc-pair/1.0.0'];
  assert.equal(as('doc-pair:writer', 'Read', { file_path: `${root}/skills/doc-pair/SKILL.md` }, roots), 'pass');
  assert.equal(as('doc-pair:writer', 'Bash', { command: `cat ${root}/skills/doc-pair/SKILL.md` }, roots), 'pass');
  assert.equal(as('doc-pair:writer', 'Bash', { command: 'cat ~/.claude/plugins/cache/m/doc-pair/1.0.0/README.md' }, roots), 'pass');
  assert.equal(as('doc-pair:writer', 'Write', { file_path: `${root}/hooks/policy.json`, content: '{}' }, roots), 'deny');
  assert.equal(as('doc-pair:writer', 'Read', { file_path: `${HOME}/.claude/plugins/cache/m/other/README.md` }, roots), 'deny');
  assert.equal(as('doc-pair:writer', 'Bash', { command: `cat ${root}/../../other/README.md ~/.claude/settings.json` }, roots), 'deny');
});

test('hook: any member may read `CLAUDE.md` and `CLAUDE.local.md`; none may change, move or delete them', () => {
  for (const who of ['doc-pair:writer', null]) {
    for (const p of ['CLAUDE.md', 'CLAUDE.local.md', 'backend/CLAUDE.md']) {
      assert.equal(as(who, 'Read', { file_path: p }), 'pass', `read ${p}`);
      assert.equal(as(who, 'Write', { file_path: p, content: 'x' }), 'deny', `write ${p}`);
      assert.equal(as(who, 'Edit', { file_path: p, old_string: 'a', new_string: 'b' }), 'deny', `edit ${p}`);
    }
    for (const c of ['echo x >> CLAUDE.md', 'sed -i s/a/b/ CLAUDE.md', 'mv CLAUDE.md CLAUDE.bak', 'rm CLAUDE.local.md', 'cat notes.txt | tee CLAUDE.md', 'cp x.md backend/CLAUDE.md', 'git rm CLAUDE.md', 'cat CLAUDE.md > CLAUDE.local.md'])
      assert.equal(sh(c, who), 'deny', c);
    for (const c of ['cat CLAUDE.md', 'grep -n stack CLAUDE.local.md', 'git diff -- CLAUDE.md', 'wc -l CLAUDE.md']) assert.equal(sh(c, who), 'pass', c);
  }
});

// D63: a role's description says when to use it; its objective says the outcome, who uses it and the boundary.
test('team: a role\'s description goes to the agent file\'s frontmatter and its objective to the Objective section', () => {
  const s = example(); const w = s.roles.find((r) => r.id === 'writer');
  w.description = 'Writes the document for the draft stage of a run.';
  assert.deepEqual(validateSpec(s, catalog).filter((x) => x.rule !== 'V21'), []);
  const agent = generate(resolved(s), catalog)['agents/writer.md'];
  assert.equal(parseFrontmatter(agent).data.description, w.description);
  assert.match(agent, new RegExp(`## Objective\\n\\n${w.objective.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\n`));
  // Without a description the objective is used, as before.
  assert.equal(parseFrontmatter(files['agents/writer.md']).data.description, example().roles.find((r) => r.id === 'writer').objective);
});

// Found in the Sonnet run of 2026-12-08: the pack's last step, the commit, was refused because of its message.
test('hook: a commit message with an escaped quote is read as a hidden command and refused for the main session; a plain message is not', async () => {
  const { segments, normalise } = await lib('../../templates/shared/hooks/classify.mjs');
  const hidden = (c) => segments(c).some((seg) => normalise(seg).opaque);
  const refused = 'git commit -m "MT-1: add GET /health returning the service version" -m "Returns {\\"version\\": ...} read from backend/package.json, with tests." -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"';
  assert.equal(hidden(refused), true, 'the command the run was refused on');
  const plain = 'git commit -m "MT-1: add GET /health returning the service version" -m "Returns the version read from backend/package.json, with tests." -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"';
  assert.equal(hidden(plain), false);
  assert.equal(segments(plain).length, 1);
  assert.equal(sh(refused, null), 'deny');
  assert.equal(sh(refused, 'doc-pair:writer') === 'pass', false);
  assert.notEqual(sh(plain, null), 'ask');
});

// D67: during a run the main session changes no file and runs a short list of commands.
test('hook: during a run the main session edits nothing but its own notes, and its shell is a short list', () => {
  for (const tool of ['Write', 'Edit', 'NotebookEdit']) assert.equal(as(null, tool, { file_path: `${P}/src/a.txt`, notebook_path: `${P}/src/a.txt` }), 'deny', tool);
  assert.equal(as(null, 'Write', { file_path: `${P}/.agent-factory/runs/doc-pair/r1/plan.md` }), 'pass');
  assert.equal(as(null, 'Write', { file_path: `${P}/.agent-factory/runs/doc-pair/r1/decisions.md` }), 'pass');
  assert.equal(as(null, 'Write', { file_path: `${P}/.agent-factory/runs/doc-pair/other/plan.md` }), 'deny');
  assert.equal(as(null, 'Write', { file_path: `${P}/.agent-factory/runs/doc-pair/r1/receipts/draft.json` }), 'deny');
  for (const c of ['git status --short', 'git branch --show-current', 'git switch -c feature/MT-1-x', 'git add src/a.txt', 'git diff --stat', 'git worktree list', 'cat src/a.txt', 'ls -la src', 'grep -n x src/a.txt 2>/dev/null', 'cd src && ls'])
    assert.equal(sh(c, null), 'pass', c);
  for (const c of ['echo x > src/a.txt', 'cat a.txt >> src/b.txt', 'git diff --output=src/a.txt', 'ls | tee src/a.txt', 'sed -i s/a/b/ src/a.txt', 'cp a b', 'rm src/a.txt', 'npm test', 'node -e "1"', 'git stash', 'git reset --hard', 'git checkout main', 'python3 x.py', 'touch src/a.txt'])
    assert.equal(sh(c, null), 'deny', c);
  // Outside a run the main session is the user's own, and the hook says nothing.
  assert.equal(decide(policy, { tool_name: 'Write', tool_input: { file_path: `${P}/src/a.txt` } }, P, null), null);
  assert.equal(decide(policy, { tool_name: 'Bash', tool_input: { command: 'echo x > a' } }, P, null), null);
  // A role is not affected.
  assert.equal(sh('npm test'), 'pass');
});

// F4: the words of a command that could name a file, and one path part matched as a shell would.
const { pathWords, couldBe, hasSubstitution } = await import(path.join(F, 'templates', 'shared', 'hooks', 'classify.mjs'));
test('F4 pathWords: every word of every segment, with redirects and name=value split, and nothing expanded', () => {
  assert.deepEqual(pathWords('cat a/b.txt'), ['cat', 'a/b.txt']);
  assert.deepEqual(pathWords('echo x>out.txt 2>>err.log'), ['echo', 'x', 'out.txt', '2', 'err.log']);
  assert.deepEqual(pathWords('FOO=a/b tool --file=c/d "e f/g"'), ['FOO', 'a/b', 'tool', '--file', 'c/d', 'e f/g']);
  assert.deepEqual(pathWords('ls a && cat b | wc -l'), ['ls', 'a', 'cat', 'b', 'wc', '-l']);
});
test('F4 couldBe: a part matches by name, by wildcard, by class and by braces, without case, and a leading wildcard skips a leading dot', () => {
  for (const part of ['.agent-factory', '.Agent-Factory', '.agent-fa*', '.agent-f?ctory', '.[a-b]gent-factory', '.agent-{factory,x}', '.*']) assert.equal(couldBe(part, '.agent-factory'), true, part);
  for (const part of ['agent-factory', '*', '*factory', '?agent-factory', '[.]agent-factory', '.agent', 'approvals', '.agent-{x,y}', '.agent-factory2']) assert.equal(couldBe(part, '.agent-factory'), false, part);
  assert.equal(couldBe('run.mj?', 'run.mjs'), true);
  assert.equal(couldBe('rerun.mjs', 'run.mjs'), false);
});
test('F4 hasSubstitution: found outside single quotes only', () => {
  for (const c of ['a $(b)', 'a `b`', '"x $(b)"', 'diff <(a) <(b)']) assert.equal(hasSubstitution(c), true, c);
  for (const c of ["grep '$(' f", 'echo $HOME ${X}', "echo 'a `b`'", 'ls a > b']) assert.equal(hasSubstitution(c), false, c);
});

// F5: the secret patterns, in one module.
const { hasSecret } = await import(path.join(F, 'templates', 'shared', 'run', 'secrets.mjs'));
test('F5 an address with a stand-in for its password is not a secret, and one with a real password beside it still is', () => {
  for (const text of ['postgres://user:${DB_PASSWORD}@db/app', 'postgres://user:$DB_PASSWORD@db/app', 'mysql://root:<password>@host/db', 'redis://default:***@cache:6379', 'amqp://guest:xxxx@mq', 'postgres://app:changeme@db/app', 'postgres://app:PASSWORD@db/app', 'postgres://app:{{ db_password }}@db/app'.replace(/ /g, ''), 'smtp://mailer:%SMTP_PASS%@mail'])
    assert.equal(hasSecret(text), false, text);
  for (const text of ['postgres://user:${DB_PASSWORD}@db/app and postgres://user:Tr0ub4dor3@db/app', 'https://deploy:9f8e7d6c5b4a@git.example.com/repo.git', 'postgres://app:changeme1@db/app'])
    assert.equal(hasSecret(text), true, text);
});
test('F5 text with no secret shape is left alone', () => {
  for (const text of ['', 'https://example.com/a?b=c', 'see user@example.com', 'ssh://git@github.com/org/repo.git', 'sk_test', 'AccountKey=short', 'the secret is kept in the vault']) assert.equal(hasSecret(text), false, text);
});

// F10: the files a command plainly writes.
const { writeTargets } = await import(path.join(F, 'templates', 'shared', 'hooks', 'classify.mjs'));
test('F10 writeTargets: redirects and the usual writers, and nothing for a command that only reads', () => {
  const t = (c) => writeTargets(c);
  assert.deepEqual(t('echo x > a/b.txt'), ['a/b.txt']);
  assert.deepEqual(t('cmd 2>> "my log.txt" >out'), ['my log.txt', 'out']);
  assert.deepEqual(t("sed -i 's/a/b/' x.js y.js"), ['x.js', 'y.js']);
  assert.deepEqual(t("sed -i -e 's/a/b/' x.js"), ['x.js']);
  assert.deepEqual(t('cp a b c dest/'), ['dest/']);
  assert.deepEqual(t('mv old new'), ['new', 'old']);
  assert.deepEqual(t('ls | tee -a out.log'), ['out.log']);
  assert.deepEqual(t('rm -rf build tmp'), ['build', 'tmp']);
  assert.deepEqual(t('dd if=a of=b'), ['b']);
  for (const c of ['cat a > /dev/null', 'npm test 2>&1', 'grep ">" file', "sed -n 's/a/b/p' x.js", 'ls -la', 'diff a b']) assert.deepEqual(t(c), [], c);
});
