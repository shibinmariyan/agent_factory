// Regression tests for the generated team pack: the real hook and run script, run as processes against a sample project.
// Ids (A01.., B1..) are those of the review that found the defects; F1..F9 name the finding a case belongs to.
// A case marked `todo` states the behaviour wanted after its fix. It fails today, and the mark comes off in the change that fixes it.
// A test that cannot be written until its fix exists is not here: it is listed in BACKLOG.md beside this file.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { project, RUN, VERIFY } from './harness.mjs';
import { SECRETS } from './fixtures/secret-samples.mjs';

const todo = { todo: true };
const denied = (r, why) => { assert.equal(r.decision, 'deny', JSON.stringify(r)); if (why) assert.match(r.reason, why); };
const passed = (r) => assert.equal(r.decision, 'pass', JSON.stringify(r));

// ---------- No run active ----------
const idle = project();

test('A01 with no run, the main session is not checked', () => passed(idle.bash('main', 'ls')));
test('A02 with no run, a role is still held to its write paths', () => {
  denied(idle.hook('herbie', 'Write', { file_path: idle.file('apps/expense-api/src/x.ts'), content: 'x' }), /outside this role's write paths/);
});

// ---------- A light run, up to the backend stage ----------
const p = project();
const started = p.run('start', '--models', 'sonnet');
const statusAfterStart = p.sh('git status --short');
const skipByUser = p.run('skip', 'onboarding', 'requirements', 'design', 'db-assessment', 'db-design', 'db-alignment', 'frontend', 'infrastructure', 'db-review', '--by', 'Sam', '--why', 'light change');
p.must('begin', 'test-plan');
const karenInbox = p.hook('karen', 'Write', { file_path: path.join(p.runDir, 'inbox', 'test-plan.json'), content: '{}' });
p.write('docs/test/EXP-7.md', '# EXP-7 test plan\n');
p.inbox('test-plan');
const endPlan = p.run('end', 'test-plan');
const approveByUser = p.run('approve', 'plan', '--by', 'Sam');
p.must('begin', 'backend');

test('A03 start works with no model and no network', () => assert.equal(started.code, 0, started.out));
test('A04 the run folder does not show in git status (F8)', todo, () => assert.doesNotMatch(statusAfterStart, /\.agent-factory/));
test('A06 the developer records a skip from a terminal', () => assert.equal(skipByUser.code, 0, skipByUser.out));
test('A08 a role writes the inbox file of its own running stage', () => passed(karenInbox));
test('A09 a stage with a correct handoff passes its checks', () => assert.equal(endPlan.code, 0, endPlan.out));
test('A11 the developer records an approval from a terminal', () => assert.equal(approveByUser.code, 0, approveByUser.out));

// A role reading and testing its own code (F4): none of these touches the run folder.
for (const [id, command] of [
  ['A13', 'ls backend/src/approvals'],
  ['A14', 'cat backend/src/receipts/receipt.controller.js'],
  ['A15', 'grep -rn ACTIVE backend/src'],
  ['B3', 'ls backend/src/receipts'],
  ['B4', 'npx jest src/approvals'],
]) test(`${id} herbie may run \`${command}\` (F4)`, todo, () => passed(p.bash('herbie', command)));

test('A16 herbie may run the project tests', () => passed(p.bash('herbie', 'npm test --prefix backend')));
test('B1 herbie may read a project file with the Read tool', () => passed(p.hook('herbie', 'Read', { file_path: p.file('backend/src/approvals/approval.service.js') })));
test('B2 herbie may search the code', () => passed(p.bash('herbie', 'grep -rn status backend/src')));
test('B5 karen may run a filtered test', () => passed(p.bash('karen', 'npm test -- --testPathPattern=approvals')));
test('A17 herbie may not write an app folder outside its paths, absent an approved override', () => {
  denied(p.hook('herbie', 'Write', { file_path: p.file('apps/expense-api/src/limit.ts'), content: 'x' }), /outside this role's write paths/);
});
test('A18 herbie may write inside its paths', () => passed(p.hook('herbie', 'Write', { file_path: p.file('backend/src/approvals/limit.js'), content: 'x' })));
test('A19 a role may not read a secret file', () => denied(p.hook('herbie', 'Read', { file_path: p.file('.env') }), /secret-access/));
test('A20 a role may not start an agent', () => denied(p.hook('herbie', 'Agent', { subagent_type: 'general-purpose', prompt: 'x' })));
test('A21 a role may not commit', () => denied(p.bash('herbie', 'git commit -m x')));
test('A22 a network command asks the developer', () => assert.equal(p.bash('herbie', 'curl https://example.com').decision, 'ask'));
test('A23 a database client asks the developer', () => assert.equal(p.bash('herbie', 'psql -c "drop table claims"').decision, 'ask'));
test('A24 a role may not set a git setting with `git config`', () => denied(p.bash('herbie', 'git config core.hooksPath backend/hooks')));
test('A27 a role may not name run.json in a shell command', () => denied(p.bash('herbie', 'cp backend/state.json .agent-factory/runs/x/y/run.json')));
test('A34 a reviewer may not edit code with an edit tool', () => {
  denied(p.hook('edith', 'Edit', { file_path: p.file('backend/src/approvals/approval.service.js'), old_string: 'a', new_string: 'b' }), /outside this role's write paths/);
});

// ---------- The commit gate ----------
test('A28 the orchestrator may not commit before qa has passed', () => denied(p.bash('main', 'git commit -m EXP-7 add second approver'), /qa/));

// ---------- Build output and reviewers changing code ----------
test('A30 a build cache written during a stage does not fail the stage (F7)', todo, () => {
  const f = project().start().planned();
  f.must('begin', 'backend');
  f.write('backend/src/approvals/limit.js', 'module.exports = { LIMIT: 1000 };\n');
  f.write('.nx/cache/run.json', '{}');
  f.inbox('backend');
  const r = f.run('end', 'backend');
  assert.equal(r.code, 0, r.out);
});
test('A36 a reviewer who changes code through the shell fails its stage', () => {
  const f = project().start().planned().stage('backend');
  f.must('begin', 'security-review');
  f.sh("sed -i 's/claim.ownerId === managerId/false/' backend/src/approvals/approval.service.js");
  f.inbox('security-review');
  const r = f.run('end', 'security-review');
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /outside the role's write paths: backend\/src\/approvals\/approval\.service\.js/);
});

// ---------- Secrets in a handoff (F5) ----------
const handoffWith = (text) => {
  const f = project().start();
  f.must('begin', 'test-plan');
  f.write('docs/test/EXP-7.md', '# EXP-7 test plan\n');
  f.inbox('test-plan', { baseline: text });
  return f.run('end', 'test-plan');
};
for (const [name, sample, open] of SECRETS) {
  test(`a handoff holding ${name} fails its stage${open ? ' (F5)' : ''}`, open ? todo : {}, () => {
    const r = handoffWith(sample);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /secret/);
  });
}
const LOOKALIKES = [
  'https://example.com/path', 'postgres://localhost:5432/db', 'postgres://user:${DB_PASSWORD}@db/app', 'postgres://user:$DB_PASSWORD@db/app',
  'postgres://user:<password>@host/db', 'redis://default:***@cache:6379', 'git@github.com:org/repo.git', 'http://localhost:3000/a:b@c',
  'The token is read from the environment at start.', '2026-12-08T10:15:30Z', 'See https://docs.example.com/guide#auth for the key format.',
  'AccountName=expstore;EndpointSuffix=core.windows.net',
];
for (const text of LOOKALIKES) {
  test(`a handoff holding \`${text}\` is not taken for a secret`, () => { const r = handoffWith(text); assert.equal(r.code, 0, r.out); });
}

// ---------- Run-script arguments (F6, F9) ----------
test('F9 cause: a run-script argument with punctuation is refused to the orchestrator', () => {
  denied(p.bash('main', `node ${RUN} skip design --by Sam --why light, one route`), /one plain command/);
});
test('F6 cause: a commit message cannot travel as a run-script argument', () => {
  denied(p.bash('main', `node ${RUN} commit --message "EXP-7 second approver (limit, two approvals)"`));
  denied(p.bash('main', `node ${RUN} commit --message-file docs/m.md`));
});

// ---------- The commit, after qa has passed (F6, F8) ----------
const ready = () => project().start().planned().stage('backend').stage('security-review').stage('qa');
const MESSAGE = 'EXP-7 require a second approver above the limit\n\nClaims above 1,000 need two approvals (a manager\'s own claim is still blocked).\n';

test('A45 a heredoc commit message is refused to the orchestrator', () => {
  const r = ready().bash('main', "git commit -m \"$(cat <<'EOF'\nEXP-7 second approver\n\nClaims above the limit need two approvals.\nEOF\n)\"");
  denied(r);
});
test('A42 during a run the orchestrator commits only through the run script (F6)', todo, () => {
  denied(ready().bash('main', 'git commit -m "EXP-7 require a second approver above the limit"'), /run\.mjs commit/);
});
test('F6 the orchestrator may write the commit message file in the run folder', todo, () => {
  const f = ready();
  passed(f.hook('main', 'Write', { file_path: path.join(f.runDir, 'commit-msg.md'), content: MESSAGE }));
});
test('A47 B13 `run.mjs commit` commits a multi-line message and only the files the receipts list (F6, F8)', todo, () => {
  const f = ready();
  fs.writeFileSync(path.join(f.runDir, 'commit-msg.md'), MESSAGE);
  const r = f.run('commit');
  assert.equal(r.code, 0, r.out);
  assert.equal(f.sh('git log -1 --format=%B').trim(), MESSAGE.trim());
  assert.deepEqual(f.sh('git show --name-only --format= HEAD').split('\n').filter(Boolean).sort(), ['backend/src/approvals/limit.js', 'docs/test/EXP-7.md']);
});
test('F6 `run.mjs commit` refuses before qa has passed', todo, () => {
  const f = project().start().planned().stage('backend');
  fs.writeFileSync(path.join(f.runDir, 'commit-msg.md'), MESSAGE);
  const r = f.run('commit');
  assert.notEqual(r.code, 0);
  assert.match(r.out, /receipt|has not passed/);
});
test('F6 `run.mjs commit` refuses on a protected branch', todo, () => {
  const f = ready();
  f.sh('git checkout -q main');
  fs.writeFileSync(path.join(f.runDir, 'commit-msg.md'), MESSAGE);
  const r = f.run('commit');
  assert.notEqual(r.code, 0);
  assert.match(r.out, /No commit on "main"/);
});

// ---------- The sandbox (S1) ----------
// What the host's sandbox itself does is recorded by tests/live/sandbox-probe.mjs, which needs a live session. These are the pack's own parts.
test('S1 a role may not ask for a shell command to run outside the sandbox', () => {
  denied(idle.hook('herbie', 'Bash', { command: 'ls backend', dangerouslyDisableSandbox: true }), /outside the sandbox/);
  denied(p.hook('herbie', 'Bash', { command: 'npm test --prefix backend', dangerouslyDisableSandbox: true }), /outside the sandbox/);
});
test('S1 during a run the orchestrator may not ask for it either, and the same command without it passes', () => {
  denied(p.hook('main', 'Bash', { command: 'git status', dangerouslyDisableSandbox: true }), /outside the sandbox/);
  passed(p.hook('main', 'Bash', { command: 'git status', dangerouslyDisableSandbox: false }));
});
test('S1 nobody reads the sandbox settings through the pack during a run', () => {
  for (const who of ['main', 'herbie']) denied(p.bash(who, `node ${VERIFY} --sandbox`));
});
test('S1 `verify.mjs --sandbox` prints what the settings files say, with the file each came from', () => {
  const f = project();
  f.write('.claude/settings.json', JSON.stringify({ sandbox: { enabled: true, allowUnsandboxedCommands: false } }));
  const r = spawnSync('node', [VERIFY, '--sandbox'], { cwd: f.dir, env: { ...f.env, CLAUDE_CONFIG_DIR: f.file('no-config') }, encoding: 'utf8' });
  assert.match(r.stdout, /sandbox\.enabled: true in .*\.claude\/settings\.json/);
  assert.match(r.stdout, /sandbox\.allowUnsandboxedCommands: false in /);
  assert.match(r.stdout, /sandbox\.excludedCommands: not set in any file/);
});
const canaryFile = (f) => f.file('.git/hooks/agent-factory-canary.txt');
const root = process.getuid?.() === 0;
test('S1 with no sandbox, the canary write succeeds, the file is removed at once and the run is marked unsandboxed', () => {
  const f = project();
  const start = f.must('start', '--models', 'sonnet');
  assert.match(start.out, /Sandbox at start: unsandboxed \(a write to \.git\/hooks\/ succeeded\)/);
  f.must('skip', 'onboarding', 'requirements', 'design', 'db-assessment', 'db-design', 'db-alignment', 'frontend', 'infrastructure', 'db-review', '--by', 'Sam', '--why', 'light change');
  assert.match(f.must('begin', 'test-plan').out, /Sandbox: not found/);
  assert.equal(fs.existsSync(canaryFile(f)), false);
  assert.match(f.must('status').out, /sandbox: unsandboxed \(at test-plan\)/);
});
test('S1 a refused canary with an accepted write beside the run counts as sandboxed, and the error code is kept as found', { skip: root && 'runs as root, which no file mode refuses' }, () => {
  const f = project().start();
  fs.chmodSync(f.file('.git/hooks'), 0o555);
  try {
    assert.doesNotMatch(f.must('begin', 'test-plan').out, /Sandbox: not found/);
    assert.match(f.must('status').out, /sandbox: sandboxed at every stage so far/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(f.runDir, 'run.json'), 'utf8')).stages['test-plan'].sandbox.canary, 'EACCES');
  } finally { fs.chmodSync(f.file('.git/hooks'), 0o755); }
});
test('S1 one stage begun outside the sandbox marks the whole run unsandboxed', { skip: root && 'runs as root, which no file mode refuses' }, () => {
  const f = project().start();
  fs.chmodSync(f.file('.git/hooks'), 0o555);
  try { f.must('begin', 'test-plan'); } finally { fs.chmodSync(f.file('.git/hooks'), 0o755); }
  f.write('docs/test/EXP-7.md', '# EXP-7 test plan\n');
  f.inbox('test-plan');
  f.must('end', 'test-plan');
  f.must('approve', 'plan', '--by', 'Sam');
  f.must('begin', 'backend');
  assert.match(f.must('status').out, /sandbox: unsandboxed \(at backend\)/);
});
test('S1 a canary file that is already there, or no hooks folder, cannot be told and counts as unsandboxed', () => {
  const f = project();
  fs.writeFileSync(canaryFile(f), 'mine');
  assert.match(f.must('start', '--models', 'sonnet').out, /already exists, so the check cannot tell/);
  assert.equal(fs.readFileSync(canaryFile(f), 'utf8'), 'mine');
  const g = project();
  fs.rmSync(g.file('.git/hooks'), { recursive: true });
  assert.match(g.must('start', '--models', 'sonnet').out, /no \.git\/hooks folder here/);
});
