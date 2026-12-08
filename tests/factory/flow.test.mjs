// Deterministic tests for review verdicts, out-of-date stages, optional stages with triggers, and the commit rule (D43 to D47).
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
const { validateSpec, validatePack } = await lib('validate.mjs');
const { decide, audit } = await import(path.join(F, 'templates', 'shared', 'hooks', 'policy.mjs'));

const catalog = loadCatalog();
const example = () => JSON.parse(fs.readFileSync(path.join(F, 'fixtures', 'example-team.spec.json'), 'utf8'));
const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'af-flow-')));
// A project folder that is a git repository: a pack that commits refuses to start a run anywhere else.
const repo = () => { const d = tmp(); fs.mkdirSync(path.join(d, '.git')); return d; };
const rules = (findings) => [...new Set(findings.filter((f) => f.level === 'error').map((f) => f.rule))];
const resolved = (spec) => ({ ...spec, resolved: resolve(spec, catalog).resolved });

/** draft -> api (optional, required again by docs/api/**) -> review (verdict, gate) -> polish; commit after review. */
function flow(change = () => {}) {
  const s = example(), c = s.coordination;
  const [draft, review] = c.stages;
  c.stages = [
    draft,
    { id: 'api', role: 'writer', after: ['draft'], writes: 'api', optional: true, triggers: ['docs/api/**'] },
    { ...review, after: ['draft', 'api'], reads: ['draft', 'api'] },
    { id: 'polish', role: 'writer', after: ['review'], reads: ['review'] },
  ];
  c.handoffs.push({ id: 'api', fields: [{ name: 'pages', type: 'string-list', maxLength: 2000 }] });
  c.commitAfter = 'review';
  c.maxFixCycles = 2;
  change(s);
  return s;
}
const files = generate(resolved(flow()), catalog);
const policy = JSON.parse(files['hooks/policy.json']);

test('flow: the spec passes every rule, and the pack regenerates', () => {
  assert.deepEqual(validateSpec(flow(), catalog).filter((x) => x.rule !== 'V21'), []);
  const d = tmp(); writePack(d, files);
  assert.deepEqual(validatePack(d, catalog).filter((x) => x.rule !== 'V21'), []);
});
test('flow: the orchestrator is told how to leave a stage out, what a verdict does, and when to branch and commit', () => {
  const skill = files['skills/doc-pair/SKILL.md'];
  assert.match(skill, /notes\/skip\.md[^\n]*run\.mjs skip api --by <their name>`/);
  assert.match(skill, /requires it after all if a file matching `docs\/api\/\*\*`/);
  assert.match(skill, /\*\*Verdict:\*\* the field `verdict` must be exactly `pass` or `fail`/);
  assert.match(skill, /^2\. \*\*Branch\.\*\*/m);
  assert.match(skill, /^7\. \*\*Commit\.\*\* Only after stage `review` has passed/m);
  assert.match(skill, /^8\. Run `node scripts\/run\.mjs accept`/m);
  assert.deepEqual(policy.commit, { after: 'review', protectedBranches: ['main', 'master'] });
  for (const id of ['verdict-gate', 'planned-skips', 'commit-block']) assert.match(files['README.md'], new RegExp(`\`${id}\``));
  const plain = generate(resolved(example()), catalog);
  assert.match(plain['README.md'], /`verdict-gate`/);
  assert.ok(!/planned-skips|commit-block/.test(plain['README.md']));
  assert.ok(!('commit' in JSON.parse(plain['hooks/policy.json'])));
});

const BROKEN = [
  (s) => { s.coordination.stages[2].verdict = 'missing'; },
  (s) => { s.coordination.stages[2].verdict = 'problems'; },
  (s) => { delete s.coordination.stages[1].optional; },
  (s) => { s.coordination.stages[1].triggers = ['/etc/**']; },
  (s) => { s.coordination.stages[1].triggers = ['../x/**']; },
  (s) => { s.coordination.stages[2].optional = true; },
  (s) => { s.coordination.commitAfter = 'draft'; },
  (s) => { s.coordination.commitAfter = 'nowhere'; },
  (s) => { delete s.coordination.commitAfter; s.coordination.protectedBranches = ['main']; },
];
BROKEN.forEach((breakIt, i) => test(`flow: broken spec ${i + 1} fails V16`, () => {
  const f = validateSpec(flow(breakIt), catalog);
  assert.ok(rules(f).includes('V16'), JSON.stringify(f));
}));
test('flow: a commit rule on an optional reviewing stage is refused', () => {
  const s = flow((x) => { x.coordination.stages[1].verdict = 'pages'; x.coordination.commitAfter = 'api'; });
  assert.ok(rules(validateSpec(s, catalog)).includes('V16'));
});

// T-run
function project() {
  const pack = tmp(), proj = repo(); writePack(pack, files);
  const run = (...a) => spawnSync(process.execPath, [path.join(pack, 'skills/doc-pair/scripts/run.mjs'), ...a], { cwd: proj, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: proj } });
  const dir = () => path.join(proj, '.agent-factory/runs/doc-pair', fs.readFileSync(path.join(proj, '.agent-factory/runs/doc-pair/ACTIVE'), 'utf8').trim());
  const put = (rel, v) => { fs.mkdirSync(path.dirname(path.join(proj, rel)), { recursive: true }); fs.writeFileSync(path.join(proj, rel), v); };
  const handoff = (id, v) => fs.writeFileSync(path.join(dir(), 'handoffs', `${id}.json`), JSON.stringify(v));
  const log = () => { for (const caller of ['writer', 'reviewer']) audit(dir(), { time: 't', caller, tool: 'Read', categories: ['read'], decision: 'pass', input: 'h' }); };
  const ok = (...a) => { const r = run(...a); assert.equal(r.status, 0, `${a.join(' ')}: ${r.stderr}`); return r.stdout; };
  const stage = (id, v) => { ok('begin', id); if (v) handoff(id, v); return ok('end', id); };
  return { pack, proj, run, dir, put, handoff, log, ok, stage };
}
const DRAFT = { page: 'docs/usage.md', sources: ['src/tool.txt'], summary: 'ok' };
const PASS = { verdict: 'pass', problems: [] }, FAIL = { verdict: 'fail', problems: ['The page names an option the tool does not have.'] };
const skipApi = (p) => p.ok('skip', 'api', '--by', 'Sam', '--why', 'no', 'API', 'pages', 'in', 'this', 'request');

test('T-run: a failed verdict holds the later stages and the run, and a fix is reviewed again', () => {
  const p = project(); p.ok('start'); p.put('docs/usage.md', '# Usage\n');
  p.stage('draft', DRAFT); skipApi(p);
  assert.match(p.stage('review', FAIL), /Verdict: fail/);
  assert.match(p.run('begin', 'polish').stderr, /waits for stage review to pass/);
  assert.match(p.run('accept').stderr, /stage review did not pass: its verdict is "fail"/);

  assert.match(p.ok('begin', 'draft'), /Out of date now, to be run again in order: review/);
  assert.match(p.run('begin', 'polish').stderr, /which is not done|out of date/);
  p.put('docs/usage.md', '# Usage, corrected\n'); p.handoff('draft', DRAFT); p.ok('end', 'draft');
  assert.match(p.run('begin', 'polish').stderr, /out of date because an earlier stage was done again/);
  assert.match(p.run('accept').stderr, /stage review is out of date/);
  assert.match(p.stage('review', PASS), /Verdict: pass/);
  assert.match(p.run('begin', 'polish').stderr, /waits for an approval/);
  p.ok('approve', 'publish', '--by', 'Sam');
  p.stage('polish'); p.log();
  assert.match(p.ok('accept'), /Left out of this run: api \(no API pages in this request; agreed by Sam\)[\s\S]*every verdict is pass/);
});
test('T-run: a verdict that is neither pass nor fail fails the stage', () => {
  const p = project(); p.ok('start'); p.stage('draft', DRAFT); skipApi(p);
  p.ok('begin', 'review'); p.handoff('review', { verdict: 'maybe', problems: [] });
  assert.match(p.run('end', 'review').stderr, /field "verdict" must be exactly "pass" or "fail"/);
});
test('T-run: a verdict changed after the stage was checked blocks acceptance', () => {
  const p = project(); p.ok('start'); p.stage('draft', DRAFT); skipApi(p);
  p.stage('review', FAIL); p.handoff('review', PASS);
  assert.match(p.run('accept').stderr, /handoff review changed after stage review was checked/);
});
test('T-run: only an optional stage that has not started can be left out, with a name and a reason', () => {
  const p = project(); p.ok('start');
  assert.match(p.run('skip', 'review', '--by', 'Sam', '--why', 'quick', 'change').stderr, /required in every run/);
  assert.equal(p.run('skip', 'api', '--by', 'Sam').status, 64);
  assert.equal(p.run('skip', 'api', '--why', 'not', 'needed').status, 64);
  p.stage('draft', DRAFT);
  assert.match(p.run('begin', 'review').stderr, /comes after api, which is not done/);
  p.ok('begin', 'api');
  assert.match(p.run('skip', 'api', '--by', 'Sam', '--why', 'changed', 'my', 'mind').stderr, /already been started/);
});
test('T-run: a stage that was left out is required again when a changed file matches its triggers', () => {
  const p = project(); p.ok('start'); skipApi(p);
  assert.match(p.ok('status'), /api \(writer\): left out/);
  p.ok('begin', 'draft'); p.put('docs/api/list.md', '# List\n'); p.handoff('draft', DRAFT);
  assert.match(p.ok('end', 'draft'), /Stage api was left out, but it is required now: docs\/api\/list.md changed/);
  assert.match(p.run('begin', 'review').stderr, /Stage api was left out of this run, but files were changed that require it: docs\/api\/list.md/);
  assert.match(p.run('accept').stderr, /stage api was left out, but files were changed that require it/);
  p.stage('api', { pages: ['docs/api/list.md'] });
  p.stage('review', PASS); p.ok('approve', 'publish', '--by', 'Sam'); p.stage('polish'); p.log();
  assert.ok(!/Left out/.test(p.ok('accept')));
});
test('T-run: a role whose only stage was left out need not appear in the log', () => {
  const s = flow((x) => { x.coordination.stages[3] = { id: 'polish', role: 'writer', after: ['review'], optional: true }; });
  const pack = tmp(), proj = repo(); writePack(pack, generate(resolved(s), catalog));
  const run = (...a) => spawnSync(process.execPath, [path.join(pack, 'skills/doc-pair/scripts/run.mjs'), ...a], { cwd: proj, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: proj } });
  assert.equal(run('start').status, 0);
  assert.equal(run('skip', 'polish', '--by', 'Sam', '--why', 'nothing', 'to', 'polish').status, 0);
  assert.match(run('accept').stderr, /stage draft has no receipt/);
});

// T-hook
const P = '/proj';
const git = (command, state, agent = null, run = 'r1') => decide(policy, { tool_name: 'Bash', tool_input: { command }, ...(agent ? { agent_type: agent } : {}) }, P, run, (x) => x, state)?.decision;
const passed = (branch = 'feature/MT-1-pages') => ({ stages: { review: { status: 'done', verdict: 'pass' } }, branch });
const COMMIT = [
  ['before the review has run', () => git('git commit -m x', { stages: {}, branch: 'feature/a' }), 'deny'],
  ['after a failed review', () => git('git commit -m x', { stages: { review: { status: 'done', verdict: 'fail' } }, branch: 'feature/a' }), 'deny'],
  ['while the review is out of date', () => git('git commit -m x', { stages: { review: { status: 'stale' } }, branch: 'feature/a' }), 'deny'],
  ['after the review passed, on a task branch: still the run script\'s, not the orchestrator\'s', () => git('git commit -m "Add the usage page"', passed()), 'deny'],
  ['on main', () => git('git commit -m x', passed('main')), 'deny'],
  ['on master', () => git('git commit -m x', passed('master')), 'deny'],
  ['when the branch cannot be read', () => git('git commit -m x', passed(null)), 'deny'],
  ['with git options first', () => git('git -C . -c user.name=x commit -m x', { stages: {}, branch: 'feature/a' }), 'deny'],
  ['chained after another command', () => git('git add docs && git commit -m x', { stages: {}, branch: 'feature/a' }), 'deny'],
  ['a merge counts as a commit', () => git('git merge other', { stages: {}, branch: 'feature/a' }), 'deny'],
  ['a cherry-pick counts as a commit', () => git('git cherry-pick abc123', { stages: {}, branch: 'feature/a' }), 'deny'],
  ['git add is the run script\'s during a run', () => git('git add docs/usage.md', { stages: {}, branch: 'feature/a' }), 'deny'],
  ['searching the log for the word commit is not a commit', () => git('git log --grep commit', { stages: {}, branch: 'main' }), 'pass'],
  ['a role outside any run', () => git('git commit -m x', null, 'doc-pair:writer', null), 'deny'],
  ['a role during a run before the review', () => git('git commit -m x', { stages: {}, branch: 'feature/a' }, 'doc-pair:writer'), 'deny'],
];
for (const [name, fn, want] of COMMIT) test(`T-hook: commit ${name}`, () => assert.equal(fn(), want));
test('T-hook: the orchestrator may leave a stage out through the run script, and a role may not', () => {
  const skip = { command: 'node scripts/run.mjs skip api --by Sam --why no API pages in this request' };
  assert.equal(decide(policy, { tool_name: 'Bash', tool_input: skip }, P, 'r1', (x) => x, passed()).decision, 'pass');
  assert.equal(decide(policy, { tool_name: 'Bash', agent_type: 'doc-pair:writer', tool_input: skip }, P, 'r1', (x) => x, passed()).decision, 'deny');
});
test('T-hook: a pack without the commit rule leaves commits to the action levels', () => {
  const plain = JSON.parse(generate(resolved(example()), catalog)['hooks/policy.json']);
  assert.equal(decide(plain, { tool_name: 'Bash', tool_input: { command: 'git commit -m x' } }, P, 'r1').decision, 'pass');
});
test('T-hook: the hook reads the run record and the branch itself', () => {
  const p = project();
  const hook = (command) => spawnSync(process.execPath, [path.join(p.pack, 'hooks/policy.mjs')], { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command } }), cwd: p.proj, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: p.proj } }).stdout;
  fs.writeFileSync(path.join(p.proj, '.git/HEAD'), 'ref: refs/heads/feature/MT-1-pages\n');
  p.ok('start'); p.stage('draft', DRAFT); skipApi(p);
  assert.match(hook('git commit -m x'), /commit only through the run script[^\n]*refuses until stage \\"review\\" has passed/);
  p.stage('review', PASS);
  // After the review too: during a run the commit is the run script's, which reads the same record and branch.
  assert.match(hook('git commit -m x'), /commit only through the run script/);
  fs.writeFileSync(path.join(p.dir(), 'run.json'), 'not json');
  assert.match(hook('git status'), /The policy hook failed, so it blocks the call/);
});

// Stages that run at the same time (D46).
/** draft (writer, docs) and code (coder, src) in one group -> notes (reviewer, on its own) -> review. */
function grouped(change = () => {}) {
  const s = example(), c = s.coordination;
  const [draft, review] = c.stages;
  s.roles.splice(1, 0, { ...JSON.parse(JSON.stringify(s.roles[0])), id: 'coder', writePaths: ['src/**'] });
  s.roles[2].reviewsRoles = ['writer', 'coder'];
  c.stages = [
    { ...draft, group: 'build' },
    { id: 'code', role: 'coder', group: 'build' },
    { id: 'notes', role: 'reviewer' },
    { ...review, after: ['draft', 'code', 'notes'] },
  ];
  change(s);
  return s;
}
const gFiles = generate(resolved(grouped()), catalog);
function groupProject() {
  const pack = tmp(), proj = repo(); writePack(pack, gFiles);
  const run = (...a) => spawnSync(process.execPath, [path.join(pack, 'skills/doc-pair/scripts/run.mjs'), ...a], { cwd: proj, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: proj } });
  const dir = () => path.join(proj, '.agent-factory/runs/doc-pair', fs.readFileSync(path.join(proj, '.agent-factory/runs/doc-pair/ACTIVE'), 'utf8').trim());
  const put = (rel, v) => { fs.mkdirSync(path.dirname(path.join(proj, rel)), { recursive: true }); fs.writeFileSync(path.join(proj, rel), v); };
  const handoff = (id, v) => fs.writeFileSync(path.join(dir(), 'handoffs', `${id}.json`), JSON.stringify(v));
  const ok = (...a) => { const r = run(...a); assert.equal(r.status, 0, `${a.join(' ')}: ${r.stderr}`); return r.stdout; };
  const finish = () => {
    ok('begin', 'notes'); ok('end', 'notes'); ok('begin', 'review'); handoff('review', PASS); ok('end', 'review'); ok('approve', 'publish', '--by', 'Sam');
    for (const caller of ['writer', 'coder', 'reviewer']) audit(dir(), { time: 't', caller, tool: 'Read', categories: ['read'], decision: 'pass', input: 'h' });
    return ok('accept');
  };
  const receipt = (id) => JSON.parse(fs.readFileSync(path.join(dir(), 'receipts', `${id}.json`), 'utf8'));
  return { run, put, handoff, ok, finish, receipt };
}

test('group: the spec passes, and the orchestrator is told to start the group together', () => {
  assert.deepEqual(validateSpec(grouped(), catalog).filter((x) => x.rule !== 'V21'), []);
  const skill = gFiles['skills/doc-pair/SKILL.md'];
  assert.match(skill, /Stage `draft`, role `writer`\.\*\* This stage is in the group `build` with `code`, and they work at the same time/);
  assert.match(skill, /start all their subagents in one message/);
  assert.match(skill, /ran at the same time only when/);
  assert.match(gFiles['README.md'], /`parallel-groups`/);
  assert.ok(!/parallel-groups/.test(files['README.md']));
});
const BAD_GROUP = [
  (s) => { delete s.coordination.stages[1].group; },
  (s) => { s.coordination.stages[1].role = 'writer'; s.coordination.stages.splice(2, 0, { id: 'code2', role: 'coder' }); },
  (s) => { s.roles[1].writePaths = ['docs/api/**']; },
  (s) => { s.roles[1].writePaths = ['**/*.md']; },
  (s) => { s.coordination.stages[1].after = ['draft']; },
];
BAD_GROUP.forEach((breakIt, i) => test(`group: broken spec ${i + 1} fails V16`, () => {
  const f = validateSpec(grouped(breakIt), catalog);
  assert.ok(rules(f).includes('V16'), JSON.stringify(f));
}));
test('T-run: stages of one group overlap, each changed file goes to its owner, and the overlap is recorded', () => {
  const p = groupProject(); p.ok('start');
  p.ok('begin', 'draft'); p.ok('begin', 'code');
  assert.match(p.ok('status'), /draft \(writer\): running, at the same time as code/);
  p.put('docs/usage.md', '# Usage\n'); p.put('src/a.js', '1\n'); p.handoff('draft', DRAFT);
  assert.match(p.ok('end', 'draft'), /1 file\(s\) changed/);
  p.put('src/b.js', '2\n');
  assert.match(p.ok('end', 'code'), /2 file\(s\) changed/);
  assert.deepEqual(p.receipt('draft').changed, ['docs/usage.md']);
  assert.deepEqual(p.receipt('code').changed, ['src/a.js', 'src/b.js']);
  assert.deepEqual(p.receipt('code').ranWith, ['draft']);
  assert.match(p.finish(), /Ran at the same time: code \+ draft/);
});
test('T-run: a stage outside the group cannot overlap, and a file nobody owns fails the stage that ends', () => {
  const p = groupProject(); p.ok('start'); p.ok('begin', 'draft');
  assert.match(p.run('begin', 'notes').stderr, /Stage draft is still running, and notes is not in the same group/);
  p.ok('begin', 'code'); p.put('README.md', 'x\n'); p.handoff('draft', DRAFT);
  assert.match(p.run('end', 'draft').stderr, /changed outside the role's write paths and those of code, which ran at the same time: README.md/);
});
test('T-run: grouped stages run one after another are not reported as parallel', () => {
  const p = groupProject(); p.ok('start');
  p.ok('begin', 'draft'); p.put('docs/usage.md', '# Usage\n'); p.handoff('draft', DRAFT); p.ok('end', 'draft');
  p.ok('begin', 'code'); p.put('src/a.js', '1\n'); p.ok('end', 'code');
  assert.equal(p.receipt('code').ranWith, undefined);
  assert.match(p.finish(), /No stages ran at the same time in this run/);
});
test('T-run: a stage that worked alone and wrote into another role\'s paths is caught', () => {
  const p = groupProject(); p.ok('start');
  p.ok('begin', 'draft'); p.put('src/a.js', 'by the writer\n'); p.handoff('draft', DRAFT);
  assert.match(p.run('end', 'draft').stderr, /changed outside the role's write paths: src\/a.js/);
});

// Tool-output folders the changed-file check ignores (D47).
const IGNORE = ['.engram/**', '**/__pycache__/**'];
test('ignored: the spec passes, the run script gets the folders, and the README says what is not checked', () => {
  const s = grouped((x) => { x.coordination.ignoredPaths = IGNORE; });
  assert.deepEqual(validateSpec(s, catalog).filter((x) => x.rule !== 'V21'), []);
  const out = generate(resolved(s), catalog);
  assert.deepEqual(JSON.parse(out['skills/doc-pair/scripts/run-config.json']).ignoredPaths, IGNORE);
  assert.match(out['README.md'], /does not check files under `\.engram\/\*\*`, `\*\*\/__pycache__\/\*\*`/);
  assert.equal(JSON.parse(gFiles['skills/doc-pair/scripts/run-config.json']).ignoredPaths, undefined);
});
const BAD_IGNORE = [['docs/**'], ['docs/api/x/**'], ['**/docs/**'], ['src/**'], ['.agent-factory/**'], ['.claude/**'], ['../outside/**'], ['a/./b/**']];
BAD_IGNORE.forEach((paths, i) => test(`ignored: unsafe folder ${paths[0]} fails V16 (${i + 1})`, () => {
  const f = validateSpec(grouped((x) => { x.coordination.ignoredPaths = paths; }), catalog);
  assert.ok(rules(f).includes('V16'), JSON.stringify(f));
}));
test('ignored: a folder that a trigger looks in is refused', () => {
  const f = validateSpec(flow((x) => { x.roles[0].writePaths = ['docs/guide/**']; x.coordination.ignoredPaths = ['docs/api/**']; }), catalog);
  assert.ok(f.some((x) => /overlaps stage api's trigger/.test(x.message)), JSON.stringify(f));
});
test('ignored: a malformed entry fails the schema', () => {
  for (const g of ['.engram', '.engram/*', '/abs/**', '**/a/b/**']) {
    const f = validateSpec(grouped((x) => { x.coordination.ignoredPaths = [g]; }), catalog);
    assert.ok(f.some((x) => x.level === 'error'), g);
  }
});
test('T-run: files a tool writes into an ignored folder neither fail a stage nor count as its work', () => {
  const s = grouped((x) => { x.coordination.ignoredPaths = IGNORE; });
  const pack = tmp(), proj = repo(); writePack(pack, generate(resolved(s), catalog));
  const run = (...a) => spawnSync(process.execPath, [path.join(pack, 'skills/doc-pair/scripts/run.mjs'), ...a], { cwd: proj, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: proj } });
  const ok = (...a) => { const r = run(...a); assert.equal(r.status, 0, `${a.join(' ')}: ${r.stderr}`); return r.stdout; };
  const put = (rel, v) => { fs.mkdirSync(path.dirname(path.join(proj, rel)), { recursive: true }); fs.writeFileSync(path.join(proj, rel), v); };
  const dir = () => path.join(proj, '.agent-factory/runs/doc-pair', fs.readFileSync(path.join(proj, '.agent-factory/runs/doc-pair/ACTIVE'), 'utf8').trim());
  put('.engram/graph.json', '{}');
  ok('start'); ok('begin', 'code');
  put('src/a.py', '1\n'); put('src/__pycache__/a.pyc', 'x'); put('.engram/graph.json', '{"n":1}'); put('.engram/cache/k', 'y');
  ok('end', 'code');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir(), 'receipts', 'code.json'), 'utf8')).changed, ['src/a.py']);
  put('.engram/graph.json', '{"n":2}');
  ok('begin', 'draft'); put('docs/x.md', '#\n');
  fs.writeFileSync(path.join(dir(), 'handoffs', 'draft.json'), JSON.stringify(DRAFT));
  assert.match(ok('end', 'draft'), /1 file\(s\) changed/);
  assert.doesNotMatch(ok('status'), /\.engram/);
});

// D49: skills a role loads only when a condition holds.
function conditional(change = () => {}) {
  const s = example();
  const role = s.roles[0], sid = 'stack-rules';
  s.skills = [...(s.skills || []), { id: sid, description: 'Rules for one stack, applied only on a project that uses it.', source: 'generated', whenToUse: ['Working on a project that uses that stack.'], procedure: ['Follow the project conventions first.'], checks: ['The change follows the rules above.'] }];
  role.conditionalSkills = [{ skill: sid, when: 'the project uses that stack.' }];
  change(s, role, sid);
  return { s, role, sid };
}

test('conditional skill: the spec passes and the role file loads it only on its condition', () => {
  const { s, role, sid } = conditional();
  assert.deepEqual(rules(validateSpec(s, catalog)), []);
  const files = generate(resolved(s), catalog);
  const roleFile = String(files[`agents/${role.id}.md`]);
  assert.match(roleFile, new RegExp(`${sid}\\\` \\(named[^\\n]*only when the project uses that stack\\. Otherwise do not load it\\.`));
  assert.doesNotMatch(roleFile, new RegExp(`${sid}\\\` \\(named[^\\n]*before you start`));
  assert.match(roleFile, /^tools: .*\bSkill\b/m);
});

test('conditional skill: an unknown skill, one listed twice, and a condition with no full stop are refused', () => {
  assert.ok(rules(validateSpec(conditional((s, role) => { role.conditionalSkills[0].skill = 'no-such-skill'; }).s, catalog)).includes('V04'));
  assert.ok(rules(validateSpec(conditional((s, role, sid) => { role.skills = [sid]; }).s, catalog)).includes('V04'));
  assert.ok(rules(validateSpec(conditional((s, role) => { role.conditionalSkills[0].when = 'the project uses that stack'; }).s, catalog)).includes('V04'));
});


// T-usage (D51): figures come from the host's own records. The fixture below is the shape the host wrote on 2026-12-08;
// if a host update changes that shape, these tests are where it shows.
function records(p, { role = 'doc-pair:writer', lines }) {
  const dir = tmp(), sub = path.join(dir, 'session-1', 'subagents'); fs.mkdirSync(sub, { recursive: true });
  fs.writeFileSync(path.join(sub, 'agent-a1.meta.json'), JSON.stringify({ agentType: role }));
  fs.writeFileSync(path.join(sub, 'agent-a1.jsonl'), lines.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n'));
  return dir;
}
const reply = (id, usage, content = [{ type: 'text', text: 'x' }]) => ({ type: 'assistant', isSidechain: true, timestamp: new Date().toISOString(), message: { id, model: 'claude-sonnet-5-5', usage, content } });
const USE = { input_tokens: 10, output_tokens: 20, cache_read_input_tokens: 300, cache_creation_input_tokens: 40 };

test('T-usage: a reply logged twice is counted once, and the row is tied to its stage', () => {
  const p = project(); p.ok('start'); p.ok('begin', 'draft');
  const dir = records(p, { lines: [
    { type: 'user', timestamp: new Date().toISOString() },
    reply('msg_1', USE), reply('msg_1', USE, [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: path.join(p.proj, 'src/tool.txt') } }]),
    reply('msg_2', USE),
  ] });
  const out = p.ok('usage', '--records', dir);
  assert.match(out, /writer \/ draft \(first work\): in 20, out 40, cache read 600, cache write 80, tool calls 1/);
  const saved = JSON.parse(fs.readFileSync(path.join(p.dir(), 'usage.json'), 'utf8'));
  assert.equal(saved.rows[0].replies, 2);
  assert.deepEqual(saved.rows[0].filesRead, ['src/tool.txt']);
  assert.equal(saved.total.tokensOut, 40);
});
test('T-usage: a record in a shape the script does not know gives "unavailable" and no total', () => {
  const p = project(); p.ok('start'); p.ok('begin', 'draft');
  const dir = records(p, { lines: [reply('msg_1', USE), reply('msg_2', { tokens: 5 })] });
  const out = p.ok('usage', '--records', dir);
  assert.match(out, /writer: usage unavailable/);
  assert.match(out, /No total/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(p.dir(), 'usage.json'), 'utf8')).total, null);
});
test('T-usage: records of other agents and other times are left out, and no records means unavailable', () => {
  const p = project(); p.ok('start'); p.ok('begin', 'draft');
  const old = { ...reply('msg_0', USE), timestamp: '2020-01-01T00:00:00.000Z' };
  assert.match(p.ok('usage', '--records', records(p, { lines: [old] })), /Usage unavailable: no agent record falls inside this run/);
  assert.match(p.ok('usage', '--records', records(p, { role: 'web-fetch', lines: [reply('msg_1', USE)] })), /Usage unavailable/);
  assert.match(p.ok('usage', '--records', path.join(tmp(), 'missing')), /Usage unavailable: the host keeps no agent records/);
});
test('T-usage: a role that ran on another tier than the one recorded for it is reported', () => {
  const p = project(); p.ok('start'); p.ok('begin', 'draft');
  const dir = records(p, { lines: [reply('msg_1', USE)] });
  assert.match(p.ok('usage', '--records', dir), /No models\.json/);
  fs.writeFileSync(path.join(p.dir(), 'models.json'), JSON.stringify({ roles: { writer: 'sonnet' } }));
  assert.match(p.ok('usage', '--records', dir), /every role ran on the tier recorded for it \(writer sonnet\)/);
  fs.writeFileSync(path.join(p.dir(), 'models.json'), JSON.stringify({ roles: { writer: 'opus' } }));
  assert.match(p.ok('usage', '--records', dir), /1 difference\(s\)[\s\S]*writer \/ draft: chosen opus, ran on claude-sonnet-5-5/);
  fs.writeFileSync(path.join(p.dir(), 'models.json'), JSON.stringify({ roles: {} }));
  assert.match(p.ok('usage', '--records', dir), /writer: no tier was recorded for this role/);
});
test('T-usage: tokens are grouped by role, stage and tier, and the two largest consumers are named', () => {
  const p = project(); p.ok('start'); p.ok('begin', 'draft');
  const dir = records(p, { lines: [reply('msg_1', USE)] });
  const out = p.ok('usage', '--records', dir);
  assert.match(out, /By tier \(all tokens\): sonnet 370/);
  assert.match(out, /Two largest consumers: writer 370 \(100%\)\. Ranked by token count, not by price\./);
  const saved = JSON.parse(fs.readFileSync(path.join(p.dir(), 'usage.json'), 'utf8'));
  assert.equal(saved.byRole.writer.all, 370);
  assert.equal(saved.byStage.draft.starts, 1);
  assert.equal(saved.byTier.sonnet.cacheRead, 300);
  // No groups and no ranking from a set that could not be read in full.
  const bad = p.ok('usage', '--records', records(p, { lines: [reply('msg_1', USE), reply('msg_2', { tokens: 5 })] }));
  assert.doesNotMatch(bad, /largest/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(p.dir(), 'usage.json'), 'utf8')).largest, undefined);
});

// T-models (D52): the script works the tier of each role out; the orchestrator only passes it on.
function levelled(cap = 'opus', floor = 'sonnet') {
  const s = flow((x) => { x.roles.find((r) => r.id === 'reviewer').modelStep = 0; x.roles.find((r) => r.id === 'writer').modelStep = 1; x.coordination.modelCap = cap; x.coordination.modelFloor = floor; });
  assert.deepEqual(rules(validateSpec(s, catalog)), []);
  const pack = tmp(), proj = repo(), out = generate(resolved(s), catalog); writePack(pack, out);
  const run = (...a) => spawnSync(process.execPath, [path.join(pack, 'skills/doc-pair/scripts/run.mjs'), ...a], { cwd: proj, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: proj } });
  assert.equal(run('start').status, 0);
  const saved = () => JSON.parse(fs.readFileSync(path.join(proj, '.agent-factory/runs/doc-pair', fs.readFileSync(path.join(proj, '.agent-factory/runs/doc-pair/ACTIVE'), 'utf8').trim(), 'models.json'), 'utf8'));
  return { run, saved, out };
}
test('T-models: the three expected tables, and a floor that cannot be kept', () => {
  let p = levelled(); assert.equal(p.run('models', 'fable').status, 0);
  assert.deepEqual(p.saved().roles, { reviewer: 'opus', writer: 'sonnet' });
  p = levelled(); assert.equal(p.run('models', 'opus').status, 0);
  assert.deepEqual(p.saved().roles, { reviewer: 'opus', writer: 'sonnet' });
  p = levelled(); assert.match(p.run('models', 'opus', '--host-max', 'sonnet').stdout, /The levels collapsed: every role is on sonnet/);
  assert.deepEqual(p.saved().roles, { reviewer: 'sonnet', writer: 'sonnet' });
  p = levelled(); assert.match(p.run('models', 'sonnet', '--host-max', 'haiku').stderr, /cannot be met/);
  assert.match(p.out['skills/doc-pair/SKILL.md'], /Pass as `model` the tier that `models\.json`/);
});
test('T-models: the table is worked out again once, only after a host limit, only downwards', () => {
  const p = levelled(); assert.equal(p.run('models', 'opus').status, 0);
  assert.match(p.run('models', 'opus').stderr, /already recorded/);
  assert.match(p.run('models', 'fable', '--host-max', 'opus').stderr, /already recorded/);
  assert.equal(p.run('models', 'opus', '--host-max', 'sonnet').status, 0);
  assert.match(p.run('models', 'opus', '--host-max', 'sonnet').stderr, /already worked out again once/);
});
test('T-models: levels are for every role or none, and a pack without them has no models command', () => {
  assert.ok(rules(validateSpec(flow((x) => { x.roles[0].modelStep = 0; }), catalog)).includes('V04'));
  assert.ok(rules(validateSpec(flow((x) => { x.coordination.modelCap = 'opus'; }), catalog)).includes('V04'));
  const p = project(); p.ok('start');
  assert.match(p.run('models', 'opus').stderr, /sets no model levels/);
});

// Fewer turns (D56): one call may end a stage and begin the next, begin several, or leave several out.
test('T-run: one call ends a stage and begins the next only if the first passed, and prints the state', () => {
  const p = project(); p.ok('start'); p.ok('begin', 'draft'); p.handoff('draft', DRAFT);
  const out = p.ok('end', 'draft', '--begin', 'api');
  assert.match(out, /Stage draft passed its checks[\s\S]*Stage api started for role writer[\s\S]*State: done draft; running api; left out none; not started review, polish; gates: /);
  // A stage that fails its checks begins nothing.
  const bad = p.run('end', 'api', '--begin', 'review');
  assert.notEqual(bad.status, 0);
  assert.match(bad.stderr, /handoff file handoffs\/api\.json was not written/);
  assert.doesNotMatch(p.ok('status'), /review \(reviewer\): running/);
  assert.match(p.run('end', 'draft', 'api').stderr, /Usage: end <stage> \[--begin <stage> \.\.\.\]/);
  assert.match(p.run('end', 'draft', '--begin', 'nowhere').stderr, /Unknown stage/);
});
test('T-run: several stages are left out in one call, or none of them', () => {
  const s = flow((x) => { x.coordination.stages.splice(2, 0, { id: 'extra', role: 'writer', after: ['draft'], optional: true }); x.coordination.stages[3].after = ['draft', 'api']; });
  assert.deepEqual(rules(validateSpec(s, catalog)), []);
  const pack = tmp(), proj = repo(); writePack(pack, generate(resolved(s), catalog));
  const run = (...a) => spawnSync(process.execPath, [path.join(pack, 'skills/doc-pair/scripts/run.mjs'), ...a], { cwd: proj, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: proj } });
  assert.equal(run('start').status, 0);
  const none = run('skip', 'api', 'draft', '--by', 'Sam', '--why', 'not', 'needed');
  assert.match(none.stderr, /Stage draft is required in every run[\s\S]*Nothing was recorded/);
  assert.doesNotMatch(run('status').stdout, /left out/);
  const both = run('skip', 'api', 'extra', '--by', 'Sam', '--why', 'not', 'needed');
  assert.equal(both.status, 0, both.stderr);
  assert.match(both.stdout, /Stage api is left out[\s\S]*Stage extra is left out/);
  assert.match(run('skip', '--by', 'Sam', '--why', 'not needed').stderr, /skip <stage> \[<stage> \.\.\.\]/);
});
test('T-run: a pack that commits starts a run only in a git repository, and never makes one', () => {
  const pack = tmp(), proj = tmp(); writePack(pack, files);
  const r = spawnSync(process.execPath, [path.join(pack, 'skills/doc-pair/scripts/run.mjs'), 'start'], { cwd: proj, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: proj } });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /not a git repository[\s\S]*do not create a repository/);
  assert.ok(!fs.existsSync(path.join(proj, '.git')) && !fs.existsSync(path.join(proj, '.agent-factory')));
});
test('T-models: start can record the model table in the same call, and refuses a tier it does not know', () => {
  const s = flow((x) => { x.roles.find((r) => r.id === 'reviewer').modelStep = 0; x.roles.find((r) => r.id === 'writer').modelStep = 1; x.coordination.modelCap = 'opus'; x.coordination.modelFloor = 'sonnet'; });
  const pack = tmp(), proj = repo(); writePack(pack, generate(resolved(s), catalog));
  const run = (...a) => spawnSync(process.execPath, [path.join(pack, 'skills/doc-pair/scripts/run.mjs'), ...a], { cwd: proj, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: proj } });
  assert.match(run('start', '--models', 'best').stderr, /Usage: start/);
  assert.ok(!fs.existsSync(path.join(proj, '.agent-factory')));
  assert.match(run('start', '--models', 'opus').stdout, /Run \S+ started[\s\S]*reviewer: opus[\s\S]*writer: sonnet/);
  assert.match(project().run('start', '--models', 'opus').stderr, /Usage: start/);
});

// Role-written handoffs (D56) and the reply limit (D57).
function ownHandoffs(change = () => {}) {
  const s = flow((x) => { x.coordination.roleHandoffs = true; x.coordination.replyLimit = 2000; change(x); });
  const out = generate(resolved(s), catalog);
  return { s, out, policy: JSON.parse(out['hooks/policy.json']), cfg: JSON.parse(out['skills/doc-pair/scripts/run-config.json']) };
}
test('handoffs: with roleHandoffs the role is told to write its file and to reply briefly, and the orchestrator is told not to', () => {
  const { s, out, policy: pol, cfg } = ownHandoffs();
  assert.deepEqual(rules(validateSpec(s, catalog)), []);
  assert.deepEqual(pol.handoffs.draft, { role: 'writer', writes: 'draft' });
  assert.equal(cfg.roleHandoffs, true); assert.equal(cfg.replyLimit, 2000);
  const reviewer = out['agents/reviewer.md'];
  assert.match(reviewer, /^tools: .*\bWrite\b/m);
  // Inbox design: the role writes to the stage's inbox file; the run script checks it and copies it into handoffs/.
  assert.match(reviewer, /Write it with the Write tool to the inbox path the orchestrator gave you; that file is the one place outside your write paths you may write/);
  assert.match(reviewer, /A script checks it and copies it into the run's handoffs/);
  assert.match(reviewer, /at most 2000 characters/);
  const skill = out['skills/doc-pair/SKILL.md'];
  assert.match(skill, /Give it the inbox path printed after `Writes:`\. The role writes its handoff there itself; `end` checks that file and copies it into `handoffs\/`\. Never write or change either file/);
  assert.doesNotMatch(skill, /Save it unchanged as/);
  // Without the option nothing changes for a pack.
  assert.doesNotMatch(files['agents/reviewer.md'], /inbox path/);
  assert.equal(policy.handoffs, undefined);
  // One stage has one inbox file, so a role started as several copies cannot use it.
  assert.ok(rules(validateSpec(ownHandoffs((x) => { x.roles.find((r) => r.id === 'writer').instances = 2; }).s, catalog)).includes('V16'));
});
// Owner decision (2026-12-08): a role never drops a finding to fit the reply limit.
test('handoffs: with a reply limit the role is told never to drop a finding to fit', () => {
  assert.match(ownHandoffs().out['agents/reviewer.md'], /at most 2000 characters[\s\S]*Never drop a finding to fit: the reply gives the count, the inbox file holds all of them\./);
});
test('T-run: with roleHandoffs, beginning a stage again removes the earlier handoff, so the role must write it again', () => {
  const { out } = ownHandoffs();
  const pack = tmp(), proj = repo(); writePack(pack, out);
  const run = (...a) => spawnSync(process.execPath, [path.join(pack, 'skills/doc-pair/scripts/run.mjs'), ...a], { cwd: proj, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: proj } });
  const dir = () => path.join(proj, '.agent-factory/runs/doc-pair', fs.readFileSync(path.join(proj, '.agent-factory/runs/doc-pair/ACTIVE'), 'utf8').trim());
  assert.equal(run('start').status, 0);
  assert.match(run('begin', 'draft').stdout, /Writes: \S+inbox\/draft\.json \(the role writes this stage inbox file; `end` checks it and copies it to handoffs\/draft\.json\)/);
  // A file put straight into handoffs/ does not count: the run script takes the handoff only from the inbox.
  fs.writeFileSync(path.join(dir(), 'handoffs/draft.json'), JSON.stringify(DRAFT));
  assert.match(run('end', 'draft').stderr, /inbox\/draft\.json was not written/);
  assert.equal(run('begin', 'draft').status, 0);
  fs.writeFileSync(path.join(dir(), 'inbox/draft.json'), JSON.stringify(DRAFT));
  assert.equal(run('end', 'draft').status, 0);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir(), 'handoffs/draft.json'), 'utf8')), DRAFT);
  assert.equal(run('begin', 'draft').status, 0);
  assert.ok(!fs.existsSync(path.join(dir(), 'handoffs/draft.json')));
  assert.ok(!fs.existsSync(path.join(dir(), 'inbox/draft.json')));
  assert.match(run('end', 'draft').stderr, /inbox\/draft\.json was not written/);
});

test('T-usage: the orchestrator is counted from the reply that loaded the pack, and a long reply is reported', () => {
  const { out } = ownHandoffs();
  const pack = tmp(), proj = repo(); writePack(pack, out);
  const run = (...a) => spawnSync(process.execPath, [path.join(pack, 'skills/doc-pair/scripts/run.mjs'), ...a], { cwd: proj, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: proj } });
  const before = new Date(Date.now() - 5000).toISOString(), earlier = new Date(Date.now() - 60000).toISOString();
  assert.equal(run('start').status, 0); assert.equal(run('begin', 'draft').status, 0);
  const dir = tmp(), sub = path.join(dir, 'session-1', 'subagents'); fs.mkdirSync(sub, { recursive: true });
  const main = (id, timestamp, content) => ({ type: 'assistant', timestamp, message: { id, model: 'claude-opus-5-5', usage: USE, content } });
  fs.writeFileSync(path.join(dir, 'session-1.jsonl'), [
    main('m0', earlier, [{ type: 'text', text: 'something else, before the pack' }]),
    main('m1', before, [{ type: 'tool_use', id: 's1', name: 'Skill', input: { skill: 'doc-pair:doc-pair' } }]),
    main('m2', new Date().toISOString(), [{ type: 'text', text: 'working' }]),
  ].map((l) => JSON.stringify(l)).join('\n'));
  fs.writeFileSync(path.join(sub, 'agent-a1.meta.json'), JSON.stringify({ agentType: 'doc-pair:writer' }));
  fs.writeFileSync(path.join(sub, 'agent-a1.jsonl'), JSON.stringify(reply('r1', USE, [{ type: 'text', text: 'y'.repeat(2500) }])));
  const text = run('usage', '--records', dir).stdout;
  // m1 (the pack load) and m2 are counted; m0, before the pack was loaded, is not.
  assert.match(text, /orchestrator: in 20, out 40, .*counted from the pack load/);
  assert.match(text, /writer \/ draft .*reply 2500 characters: over the limit of 2000/);
  assert.match(text, /Three most expensive stages \(all tokens\): draft 370/);
  assert.match(text, /Every row is measured from the host's records, not reported by a model/);
  // No pack load in the record (the user typed the command): the count starts at the run, and says so.
  fs.writeFileSync(path.join(dir, 'session-1.jsonl'), [main('m0', earlier, [{ type: 'text', text: 'x' }]), main('m2', new Date().toISOString(), [{ type: 'text', text: 'working' }])].map((l) => JSON.stringify(l)).join('\n'));
  assert.match(run('usage', '--records', dir).stdout, /orchestrator: in 10, out 20, .*counted from the run start/);
});

// D64 (replaces the refusal of D62): the run script measures the reply and flags one over the limit; it refuses only handoff fields.
test('T-run: a reply over the limit is recorded and flagged, not refused; one within it is recorded; no record is reported', () => {
  const { out } = ownHandoffs();
  const pack = tmp(), proj = repo(), recs = tmp(); writePack(pack, out);
  const run = (...a) => spawnSync(process.execPath, [path.join(pack, 'skills/doc-pair/scripts/run.mjs'), ...a], { cwd: proj, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: proj, AGENT_FACTORY_RECORDS: recs } });
  const dir = () => path.join(proj, '.agent-factory/runs/doc-pair', fs.readFileSync(path.join(proj, '.agent-factory/runs/doc-pair/ACTIVE'), 'utf8').trim());
  const receipt = () => JSON.parse(fs.readFileSync(path.join(dir(), 'receipts/draft.json'), 'utf8')).reply;
  const sub = path.join(recs, 'session-1', 'subagents'); fs.mkdirSync(sub, { recursive: true });
  const said = (n, chars, role = 'doc-pair:writer') => {
    fs.writeFileSync(path.join(sub, `agent-a${n}.meta.json`), JSON.stringify({ agentType: role }));
    fs.writeFileSync(path.join(sub, `agent-a${n}.jsonl`), JSON.stringify(reply(`r${n}`, USE, [{ type: 'text', text: 'y'.repeat(chars) }])));
  };
  assert.equal(run('start').status, 0); assert.equal(run('begin', 'draft').status, 0);
  fs.writeFileSync(path.join(dir(), 'inbox/draft.json'), JSON.stringify(DRAFT));
  said(1, 2001);
  const long = run('end', 'draft');
  assert.equal(long.status, 0, long.stderr);
  assert.match(long.stdout, /Reply: 2001 of 2000 characters, over the limit\. Recorded, not refused\./);
  assert.deepEqual(receipt(), { chars: 2001, limit: 2000, over: true });
  assert.ok(fs.existsSync(path.join(dir(), 'handoffs/draft.json')), 'a long reply must not hold back the handoff');
  assert.match(run('usage', '--records', recs).stdout, /writer \/ draft .*reply 2001 characters: over the limit of 2000/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir(), 'usage.json'), 'utf8')).rows.find((r) => r.who === 'writer').replyOver, true);
  // Another role's long reply is not this stage's, and a later reply within the limit is the one that counts.
  said(2, 9000, 'doc-pair:reviewer');
  assert.equal(run('begin', 'draft').status, 0);
  fs.writeFileSync(path.join(dir(), 'inbox/draft.json'), JSON.stringify(DRAFT));
  said(3, 2000);
  const ok = run('end', 'draft');
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /Reply: 2000 of 2000 characters\./);
  assert.deepEqual(receipt(), { chars: 2000, limit: 2000, over: false });
  // With no record of the role the script says so and does not refuse: the format is the host's, not the pack's.
  fs.rmSync(sub, { recursive: true });
  assert.equal(run('begin', 'draft').status, 0);
  fs.writeFileSync(path.join(dir(), 'inbox/draft.json'), JSON.stringify(DRAFT));
  assert.match(run('end', 'draft').stdout, /Reply length not checked: /);
});
test('T-run: a handoff field over its declared length is refused when the handoff is accepted', () => {
  const { out, cfg } = ownHandoffs();
  const pack = tmp(), proj = repo(); writePack(pack, out);
  const run = (...a) => spawnSync(process.execPath, [path.join(pack, 'skills/doc-pair/scripts/run.mjs'), ...a], { cwd: proj, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: proj, AGENT_FACTORY_RECORDS: tmp() } });
  const dir = () => path.join(proj, '.agent-factory/runs/doc-pair', fs.readFileSync(path.join(proj, '.agent-factory/runs/doc-pair/ACTIVE'), 'utf8').trim());
  const field = cfg.handoffs.draft.find((f) => f.type === 'string' || f.type === 'string-list');
  const over = 'z'.repeat((field.maxLength || 20000) + 1);
  assert.equal(run('start').status, 0); assert.equal(run('begin', 'draft').status, 0);
  fs.writeFileSync(path.join(dir(), 'inbox/draft.json'), JSON.stringify({ ...DRAFT, [field.name]: field.type === 'string' ? over : [over] }));
  assert.match(run('end', 'draft').stderr, new RegExp(`field "${field.name}" is longer than ${field.maxLength || 20000} characters`));
});

// D68: the changed-file check is the control. The role's `changed` list is checked against what the script measured, and a file no stage owns blocks acceptance.
function changedPack() {
  const { out } = ownHandoffs((x) => { x.coordination.handoffs.find((h) => h.id === 'draft').fields.push({ name: 'changed', type: 'string-list', maxLength: 4000 }); });
  const pack = tmp(), proj = repo(); writePack(pack, out);
  const script = path.join(pack, 'skills/doc-pair/scripts/run.mjs');
  const run = (...a) => spawnSync(process.execPath, [script, ...a], { cwd: proj, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: proj, AGENT_FACTORY_RECORDS: tmp() } });
  const dir = () => path.join(proj, '.agent-factory/runs/doc-pair', fs.readFileSync(path.join(proj, '.agent-factory/runs/doc-pair/ACTIVE'), 'utf8').trim());
  const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(proj, rel)), { recursive: true }); fs.writeFileSync(path.join(proj, rel), text); };
  const inbox = (stage, data) => fs.writeFileSync(path.join(dir(), `inbox/${stage}.json`), JSON.stringify(data));
  return { out, proj, run, dir, put, inbox };
}
test('T-run: a formatter rewrites a file the role did not list; the stage is refused and the message names the file', () => {
  const p = changedPack();
  p.put('docs/other.md', 'a  b\n');
  assert.equal(p.run('start').status, 0); assert.equal(p.run('begin', 'draft').status, 0);
  p.put('docs/usage.md', 'usage\n');
  p.put('docs/other.md', 'a b\n'); // the formatter
  p.inbox('draft', { ...DRAFT, changed: ['docs/usage.md'] });
  const refused = p.run('end', 'draft');
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /changed a file its handoff does not list under "changed": docs\/other\.md/);
  // A list padded with a file that did not change is refused too.
  assert.equal(p.run('begin', 'draft').status, 0);
  p.put('docs/usage.md', 'usage 2\n');
  p.inbox('draft', { ...DRAFT, changed: ['docs/usage.md', 'docs/never.md'] });
  assert.match(p.run('end', 'draft').stderr, /lists under "changed" a file this stage did not change: docs\/never\.md/);
});
test('T-run: a file a tool wrote outside the write paths is refused, and the message names the folder and the ignored-paths list', () => {
  const p = changedPack();
  assert.equal(p.run('start').status, 0); assert.equal(p.run('begin', 'draft').status, 0);
  p.put('docs/usage.md', 'usage\n'); p.put('reports/lint/out.txt', 'x\n');
  p.inbox('draft', { ...DRAFT, changed: ['docs/usage.md', 'reports/lint/out.txt'] });
  assert.match(p.run('end', 'draft').stderr, /changed outside the role's write paths: reports\/lint\/out\.txt\. If a tool writes the folder `reports\/lint\/` .*the fix is the pack's ignored-paths list, which only the user changes/);
});
test('T-run: a file changed between stages is detected and blocks acceptance until the user allows it by name', () => {
  const p = changedPack();
  assert.equal(p.run('start').status, 0); assert.equal(p.run('begin', 'draft').status, 0);
  p.put('docs/usage.md', 'usage\n');
  p.inbox('draft', { ...DRAFT, changed: ['docs/usage.md'] });
  assert.equal(p.run('end', 'draft').status, 0);
  p.put('src/sneak.js', 'x\n'); // nobody's stage is running
  assert.equal(p.run('skip', 'api', '--by', 'Sam', '--why', 'no', 'API', 'pages').status, 0);
  const begun = p.run('begin', 'review');
  assert.equal(begun.status, 0, begun.stderr);
  assert.match(begun.stdout, /1 file\(s\) changed between stages, outside any role's stage: src\/sneak\.js/);
  p.inbox('review', PASS);
  assert.equal(p.run('end', 'review').status, 0);
  assert.equal(p.run('approve', 'publish', '--by', 'Sam').status, 0);
  assert.equal(p.run('begin', 'polish').status, 0); assert.equal(p.run('end', 'polish').status, 0);
  for (const caller of ['writer', 'reviewer']) audit(p.dir(), { time: 't', caller, tool: 'Read', categories: ['read'], decision: 'pass', input: 'h' });
  const refused = p.run('accept');
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /changed outside any stage: src\/sneak\.js\..*only the user runs it, in a terminal: node \S+run\.mjs accept --allow src\/sneak\.js/);
  const ok = p.run('accept', '--allow', 'src/sneak.js');
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /allowed by the user: src\/sneak\.js/);
});
test('T-hook: `accept --allow` is refused to the main session and to a role', () => {
  const { policy } = ownHandoffs();
  const ask = (agent) => decide(policy, { tool_name: 'Bash', tool_input: { command: 'node /p/skills/doc-pair/scripts/run.mjs accept --allow src/sneak.js' }, ...(agent ? { agent_type: agent } : {}) }, '/proj', 'r1', (x) => x, { stages: {} });
  assert.equal(ask(null).decision, 'deny'); assert.match(ask(null).reason, /is the user's alone, run in a terminal/);
  assert.equal(ask('doc-pair:writer').decision, 'deny');
  assert.notEqual(decide(policy, { tool_name: 'Bash', tool_input: { command: 'node /p/skills/doc-pair/scripts/run.mjs accept' } }, '/proj', 'r1', (x) => x, { stages: {} })?.decision, 'deny');
});
