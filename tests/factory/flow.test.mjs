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
  assert.deepEqual(validateSpec(flow(), catalog), []);
  const d = tmp(); writePack(d, files);
  assert.deepEqual(validatePack(d, catalog), []);
});
test('flow: the orchestrator is told how to leave a stage out, what a verdict does, and when to branch and commit', () => {
  const skill = files['skills/doc-pair/SKILL.md'];
  assert.match(skill, /run\.mjs skip api --by <their name> --why/);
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
  const pack = tmp(), proj = tmp(); writePack(pack, files);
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
  const pack = tmp(), proj = tmp(); writePack(pack, generate(resolved(s), catalog));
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
  ['after the review passed, on a task branch', () => git('git commit -m "Add the usage page"', passed()), 'pass'],
  ['on main', () => git('git commit -m x', passed('main')), 'deny'],
  ['on master', () => git('git commit -m x', passed('master')), 'deny'],
  ['when the branch cannot be read', () => git('git commit -m x', passed(null)), 'deny'],
  ['with git options first', () => git('git -C . -c user.name=x commit -m x', { stages: {}, branch: 'feature/a' }), 'deny'],
  ['chained after another command', () => git('git add docs && git commit -m x', { stages: {}, branch: 'feature/a' }), 'deny'],
  ['a merge counts as a commit', () => git('git merge other', { stages: {}, branch: 'feature/a' }), 'deny'],
  ['a cherry-pick counts as a commit', () => git('git cherry-pick abc123', { stages: {}, branch: 'feature/a' }), 'deny'],
  ['git add is not a commit', () => git('git add docs/usage.md', { stages: {}, branch: 'feature/a' }), 'pass'],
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
  fs.mkdirSync(path.join(p.proj, '.git')); fs.writeFileSync(path.join(p.proj, '.git/HEAD'), 'ref: refs/heads/feature/MT-1-pages\n');
  p.ok('start'); p.stage('draft', DRAFT); skipApi(p);
  assert.match(hook('git commit -m x'), /No commit until stage \\"review\\" of a run has passed/);
  p.stage('review', PASS);
  assert.equal(hook('git commit -m x'), '');
  fs.writeFileSync(path.join(p.proj, '.git/HEAD'), 'ref: refs/heads/main\n');
  assert.match(hook('git commit -m x'), /No commit on \\"main\\"/);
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
  const pack = tmp(), proj = tmp(); writePack(pack, gFiles);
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
  assert.deepEqual(validateSpec(grouped(), catalog), []);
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
  assert.deepEqual(validateSpec(s, catalog), []);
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
  const pack = tmp(), proj = tmp(); writePack(pack, generate(resolved(s), catalog));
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
