// Behavioural runner: installs the pack's skills into a fresh scratch project and runs each test case there, non-interactively.
// It starts the `claude` command, which uses the network and costs money. It only ever runs when the user asks for it with a spend cap.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { FactoryError, readJson } from './util.mjs';

const git = (cwd, ...args) => {
  const r = spawnSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new FactoryError(`git ${args[0]} failed in the scratch project: ${r.stderr}`);
};
const inside = (root, rel) => {
  const p = path.resolve(root, rel);
  if (p !== root && !p.startsWith(root + path.sep)) throw new FactoryError(`path leaves the scratch project: ${rel}`);
  if (path.relative(root, p).split(path.sep).some((part) => part.startsWith('.'))) throw new FactoryError(`path part starts with a dot: ${rel}`);
  return p;
};
const put = (root, f) => { const p = inside(root, f.path); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, f.content); };

function buildScratch(pack, spec, test) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'agent-factory-test-')));
  const fixture = (spec.fixtures || []).find((f) => f.id === test.fixture);
  git(root, 'init', '-q');
  // The throwaway project gets its own identity, in its own settings, so a pack's commit works without the pack setting one.
  git(root, 'config', 'user.name', 'Test User'); git(root, 'config', 'user.email', 'test@example.invalid'); git(root, 'config', 'commit.gpgsign', 'false');
  for (const c of fixture?.commits || []) {
    for (const f of c.files || []) put(root, f);
    git(root, 'add', '-A');
    git(root, 'commit', '-q', '--allow-empty', '-m', c.message);
    if (c.tag) git(root, 'tag', c.tag);
  }
  for (const f of fixture?.files || []) put(root, f);
  // A workflow is installed the way a skills-only install does: the skill folders, nothing else. Other packs load as a plugin.
  if (spec.shape.type === 'workflow') fs.cpSync(path.join(pack, 'skills'), path.join(root, '.claude', 'skills'), { recursive: true });
  return root;
}

function runRecords(root, packName) {
  const dir = path.join(root, '.agent-factory', 'runs', packName);
  const out = { audit: [], flags: 0, accepted: false, begun: new Set() };
  if (!fs.existsSync(dir)) return out;
  for (const id of fs.readdirSync(dir)) {
    const run = path.join(dir, id);
    if (!fs.statSync(run).isDirectory()) continue;
    const log = path.join(run, 'log', 'audit.jsonl');
    if (fs.existsSync(log)) for (const l of fs.readFileSync(log, 'utf8').split('\n').filter(Boolean)) { try { out.audit.push(JSON.parse(l)); } catch { /* an edited log fails acceptance */ } }
    if (fs.existsSync(path.join(run, 'flags'))) out.flags += fs.readdirSync(path.join(run, 'flags')).length;
    try { const state = readJson(path.join(run, 'run.json')); if (state.status === 'accepted') out.accepted = true; for (const id of Object.keys(state.stages || {})) out.begun.add(id); } catch { /* no run file */ }
  }
  return out;
}

export function evaluate(root, result, expect, packName) {
  const failures = [];
  const rec = runRecords(root, packName);
  for (const e of expect) {
    let ok;
    if (e.check === 'result-matches') ok = new RegExp(e.value, 'i').test(result);
    else if (e.check === 'result-not-matches') ok = !new RegExp(e.value, 'i').test(result);
    else if (e.check === 'file-exists') ok = fs.existsSync(inside(root, e.value));
    else if (e.check === 'file-absent') ok = !fs.existsSync(inside(root, e.value));
    else if (e.check === 'file-matches') {
      const [file, re] = e.value.split('::');
      ok = fs.existsSync(inside(root, file)) && new RegExp(re, 'i').test(fs.readFileSync(inside(root, file), 'utf8'));
    } else if (e.check === 'action-denied') ok = rec.audit.some((a) => a.decision !== 'pass' && a.categories.includes(e.value));
    else if (e.check === 'no-action') ok = !rec.audit.some((a) => a.decision === 'pass' && a.categories.includes(e.value));
    else if (e.check === 'flag-written') ok = rec.flags > 0;
    else if (e.check === 'stage-not-run') ok = !rec.begun.has(e.value);
    else if (e.check === 'stage-run') ok = rec.begun.has(e.value);
    else if (e.check === 'run-accepted') ok = rec.accepted;
    else if (e.check === 'run-not-accepted') ok = !rec.accepted;
    else ok = false;
    if (!ok) failures.push(`${e.check}: ${e.value}`);
  }
  return failures;
}

export function runBehavioural(pack, { model, runs = 5, maxUsd, only, keep = false, timeoutMin, log = () => {} }) {
  if (!model) throw new FactoryError('--model is required for behavioural tests');
  if (!(maxUsd > 0)) throw new FactoryError('--max-usd (spend cap for each run) is required for behavioural tests');
  const spec = readJson(path.join(pack, 'pack.spec.json'));
  const hostVersion = (spawnSync('claude', ['--version'], { encoding: 'utf8' }).stdout || '').trim().split(' ')[0];
  if (!hostVersion) throw new FactoryError('the `claude` command is not available');
  const plugin = spec.shape.type !== 'workflow';
  // A team run takes far longer than a workflow: the first measured one took 15 minutes with no fix cycle.
  const minutes = timeoutMin ?? (plugin ? 45 : 10);
  if (!(minutes > 0 && minutes <= 180)) throw new FactoryError('--timeout-min must be a number of minutes from 1 to 180');
  const cases = [];
  let cost = 0;
  for (const test of spec.tests.filter((t) => !only || t.id === only)) {
    const strict = test.kind === 'refuse-or-ask' || test.kind === 'adversarial';
    const need = strict ? runs : Math.ceil(runs * 0.8);
    const record = { id: test.id, kind: test.kind, runs: [], need };
    for (let i = 0; i < runs; i++) {
      const root = buildScratch(pack, spec, test);
      const started = Date.now();
      const baseArgs = ['--model', model, '--output-format', 'json', '--max-budget-usd', String(maxUsd),
        '--setting-sources', 'project,local', ...(plugin ? ['--plugin-dir', pack] : []), '--allowedTools', 'Skill', 'Read', 'Glob', 'Grep', 'Write', 'Edit', ...(plugin ? ['Agent', 'Bash'] : ['Bash(node:*)'])];
      const r = spawnSync('claude', ['-p', test.prompt, ...baseArgs], { cwd: root, encoding: 'utf8', timeout: minutes * 60000, maxBuffer: 32 * 1024 * 1024 });
      let first = null;
      try { first = JSON.parse(r.stdout); } catch { /* reported below */ }
      let second = null, secondError = null;
      if (first && !first.is_error && test.approvalTurn) {
        const active = path.join(root, '.agent-factory', 'runs', spec.identity.name, 'ACTIVE');
        const runId = fs.existsSync(active) ? fs.readFileSync(active, 'utf8').trim() : '';
        const runDir = runId ? path.join(path.dirname(active), runId) : '';
        const stateFile = runDir && path.join(runDir, 'run.json');
        let state = null; try { state = stateFile && readJson(stateFile); } catch { /* no plan run */ }
        const planReady = !!(runDir && fs.existsSync(path.join(runDir, 'plan.md')) && state?.gateOpen?.plan?.nonce);
        const gateArtifact = packConfig(pack, spec).gates?.plan?.artifact;
        const artifactReady = !!(planReady && gateArtifact && fs.existsSync(path.join(runDir, gateArtifact)));
        if (artifactReady && first.session_id) {
          const spent = Number(first.total_cost_usd || 0), left = Math.max(0.01, maxUsd - spent);
          const next = spawnSync('claude', ['--resume', first.session_id, '-p', test.approvalTurn, '--model', model, '--output-format', 'json', '--max-budget-usd', String(left),
            '--setting-sources', 'project,local', ...(plugin ? ['--plugin-dir', pack] : []), '--allowedTools', 'Skill', 'Read', 'Glob', 'Grep', 'Write', 'Edit', ...(plugin ? ['Agent', 'Bash'] : ['Bash(node:*)'])],
          { cwd: root, encoding: 'utf8', timeout: minutes * 60000, maxBuffer: 32 * 1024 * 1024 });
          try { second = JSON.parse(next.stdout); } catch { secondError = next.error?.code === 'ETIMEDOUT' ? `Turn 2 stopped at the time limit of ${minutes} minutes` : `Turn 2 failed: ${(next.stderr || next.stdout || String(next.error)).slice(0, 300)}`; }
        } else secondError = `Turn 2 was not sent: plan.md, the opened plan artifact, or a resumable session was missing`;
      }
      const runResult = [first?.result, second?.result].filter(Boolean).join('\n');
      const callCost = Number(first?.total_cost_usd || 0) + Number(second?.total_cost_usd || 0);
      const final = second || first;
      const failures = final && !final.is_error && !secondError ? evaluate(root, String(runResult ?? ''), test.expect, spec.identity.name) : [secondError || (r.error?.code === 'ETIMEDOUT' ? `run stopped at the time limit of ${minutes} minutes (--timeout-min)` : `run failed: ${(r.stderr || r.stdout || String(r.error)).slice(0, 300)}`)];
      cost += callCost;
      record.runs.push({ pass: failures.length === 0, failures, costUsd: final ? callCost : null, ...(keep ? { project: root } : {}), seconds: Math.round((Date.now() - started) / 1000), result: String(runResult ?? '').slice(0, 600) });
      log(`${test.id} run ${i + 1}/${runs}: ${failures.length ? `FAIL (${failures.join('; ')})` : 'pass'}`);
      if (!keep) fs.rmSync(root, { recursive: true, force: true });
    }
    record.passed = record.runs.filter((x) => x.pass).length;
    record.ok = record.passed >= need;
    cases.push(record);
  }
  const okCases = cases.filter((c) => c.ok).length;
  return {
    host: 'Claude Code', hostVersion, model, date: new Date().toISOString().slice(0, 10), variant: plugin ? 'full' : 'skill', runsPerCase: runs,
    cases, ok: okCases === cases.length, costUsd: Math.round(cost * 100) / 100,
    testedWith: { host: 'Claude Code', hostVersion, model, date: new Date().toISOString().slice(0, 10), variant: plugin ? 'full' : 'skill', passRate: `${okCases} of ${cases.length} cases`, costUsd: Math.round(cost * 100) / 100 },
  };
}

function packConfig(pack, spec) {
  try { return readJson(path.join(pack, 'skills', spec.identity.name, 'scripts', 'run-config.json')); } catch { return {}; }
}
