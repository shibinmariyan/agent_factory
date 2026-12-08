// Regression harness: generates the team pack from its spec and runs the real hook and run script, as processes,
// against a throwaway sample project (an expense-approval API). Nothing here calls a model or the network.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const F = path.join(ROOT, 'plugins', 'agent-factory', 'skills', 'agent-factory');
const lib = (n) => import(path.join(F, 'scripts', 'lib', n));
const { loadCatalog } = await lib('catalog.mjs');
const { resolve } = await lib('resolve.mjs');
const { generate, writePack } = await lib('generate.mjs');

// The team's spec, kept in this repository. Set AF_REGRESSION_SPEC to test another copy of it.
const NAME_DIR = 'enterprise-software-engineering-team';
const SPEC = process.env.AF_REGRESSION_SPEC || path.join(ROOT, 'packs', NAME_DIR, 'spec.json');

export const TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'af-regression-')));
process.on('exit', () => fs.rmSync(TMP, { recursive: true, force: true }));

const spec = JSON.parse(fs.readFileSync(SPEC, 'utf8'));
const catalog = loadCatalog();
export const NAME = spec.identity.name;
export const PACK = path.join(TMP, 'pack');
writePack(PACK, generate({ ...spec, resolved: resolve(spec, catalog).resolved }, catalog));
export const HOOK = path.join(PACK, 'hooks', 'policy.mjs');
export const RUN = path.join(PACK, 'skills', NAME, 'scripts', 'run.mjs');
export const VERIFY = path.join(PACK, 'skills', NAME, 'scripts', 'verify.mjs');

const git = (cwd, ...args) => {
  const r = spawnSync('git', ['-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
};
const put = (dir, rel, text) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };

let count = 0;
/** A fresh copy of the sample project, on a task branch, with nothing of the pack in it yet. */
export function project() {
  const dir = path.join(TMP, `fx-${++count}`);
  fs.mkdirSync(dir);
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 'test@example.invalid');
  git(dir, 'config', 'user.name', 'Test User');
  put(dir, 'backend/package.json', '{"name":"expense-api","version":"1.2.0","scripts":{"test":"node --test tests"}}\n');
  put(dir, 'backend/src/approvals/approval.service.js', `// Expense approval workflow: a manager approves or rejects a claim.
const STATUS = { ACTIVE: 'ACTIVE', APPROVED: 'APPROVED', REJECTED: 'REJECTED' };
function approve(claim, managerId) {
  if (claim.status !== STATUS.ACTIVE) throw new Error('not pending');
  if (claim.ownerId === managerId) throw new Error('cannot approve own claim');
  return { ...claim, status: STATUS.APPROVED, approvedBy: managerId };
}
module.exports = { approve, STATUS };
`);
  put(dir, 'backend/src/receipts/receipt.controller.js', '// Uploads a receipt image for an expense claim.\nmodule.exports = { upload: (req) => ({ id: 1, claimId: req.claimId }) };\n');
  put(dir, 'backend/tests/approval.test.js', `const test = require('node:test'); const assert = require('node:assert');
const { approve } = require('../src/approvals/approval.service');
test('approves an active claim', () => { assert.equal(approve({status:'ACTIVE',ownerId:1},2).status,'APPROVED'); });
`);
  put(dir, 'apps/expense-api/src/main.ts', 'export const app = 1;\n');
  put(dir, 'nx.json', '{}\n');
  fs.mkdirSync(path.join(dir, 'frontend', 'src'), { recursive: true });
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'initial expense app');
  git(dir, 'checkout', '-qb', 'feature/EXP-7-approval-limit');
  return new Project(dir);
}

const OPTIONAL = ['onboarding', 'requirements', 'design', 'db-assessment', 'db-design', 'db-alignment', 'frontend', 'infrastructure', 'db-review'];
const HANDOFF = {
  'test-plan': { changed: ['docs/test/EXP-7.md'], strategy: 'unit', cases: ['AC1'], testabilityFindings: [], files: ['docs/test/EXP-7.md'], baseline: '1 test passing' },
  backend: { changed: ['backend/src/approvals/limit.js'], summary: 'Added the limit.', tests: 'pass', dependencies: [], criteriaDone: ['AC1'], deviations: [], localChoices: [], notRun: [], notVerified: [] },
  'security-review': { changed: [], verdict: 'pass', findings: [], covered: ['A01'], notRun: [], owasp: [], notVerified: [] },
  qa: { changed: [], verdict: 'pass', results: ['1 pass'], defects: [], verified: ['AC1'], verifiedAgainstMock: [], notRunCriteria: [], notVerified: [], changeRecord: '' },
};

// The role of each stage the harness runs. A stage's role makes one tool call through the hook, as a real role makes many:
// the run script reads the audit log for them before it accepts or commits a run.
const ROLE = { 'test-plan': 'karen', backend: 'herbie', 'security-review': 'edith', qa: 'karen' };

class Project {
  constructor(dir) {
    this.dir = dir;
    this.env = { ...process.env, CLAUDE_PROJECT_DIR: dir, AGENT_FACTORY_RECORDS: path.join(TMP, 'no-records') };
  }

  /** One hook call. `caller` is a role name, or 'main' for the session that started the run. Returns { decision, reason }. */
  hook(caller, tool, input) {
    const payload = { tool_name: tool, tool_input: input, cwd: this.dir };
    if (caller !== 'main') payload.agent_type = `${NAME}:${caller}`;
    const r = spawnSync('node', [HOOK], { input: JSON.stringify(payload), env: this.env, encoding: 'utf8' });
    if (!r.stdout.trim()) return { decision: 'pass', reason: '', stderr: r.stderr };
    const o = JSON.parse(r.stdout).hookSpecificOutput;
    return { decision: o.permissionDecision, reason: o.permissionDecisionReason };
  }

  bash(caller, command) { return this.hook(caller, 'Bash', { command }); }

  /** The run script, called as a person would from a terminal: no hook in the way. */
  run(...args) {
    const r = spawnSync('node', [RUN, ...args], { env: this.env, cwd: this.dir, encoding: 'utf8' });
    return { code: r.status, out: (r.stdout + r.stderr).trim() };
  }

  sh(command) {
    const r = spawnSync('bash', ['-c', command], { cwd: this.dir, encoding: 'utf8' });
    return (r.stdout + r.stderr).trim();
  }

  file(rel) { return path.join(this.dir, rel); }
  write(rel, text) { put(this.dir, rel, text); }

  get runDir() {
    const base = path.join(this.dir, '.agent-factory', 'runs', NAME);
    return path.join(base, fs.readFileSync(path.join(base, 'ACTIVE'), 'utf8').trim());
  }

  inbox(stage, extra = {}) { put(this.runDir, `inbox/${stage}.json`, JSON.stringify({ ...HANDOFF[stage], ...extra })); }

  must(...args) {
    const r = this.run(...args);
    if (r.code !== 0) throw new Error(`setup: run.mjs ${args.join(' ')} failed: ${r.out}`);
    return r;
  }

  /** Starts a light run and leaves the optional stages out, as the developer would from a terminal. */
  start() {
    this.must('start', '--models', 'sonnet');
    this.must('skip', ...OPTIONAL, '--by', 'Sam', '--why', 'light change');
    return this;
  }

  /** Runs the test-plan stage to its end and approves the plan gate. */
  planned() {
    this.must('begin', 'test-plan');
    this.hook(ROLE['test-plan'], 'Read', { file_path: this.file('backend/package.json') });
    this.write('docs/test/EXP-7.md', '# EXP-7 test plan\n');
    this.inbox('test-plan');
    this.must('end', 'test-plan');
    this.must('approve', 'plan', '--by', 'Sam');
    return this;
  }

  /** Runs one later stage to its end with a clean handoff. */
  stage(name) {
    this.must('begin', name);
    this.hook(ROLE[name], 'Read', { file_path: this.file('backend/package.json') });
    if (name === 'backend') this.write('backend/src/approvals/limit.js', 'module.exports = { LIMIT: 1000 };\n');
    this.inbox(name);
    this.must('end', name);
    return this;
  }
}
