// Recorded test evidence. A label above `instruction-only` must be supported by a recorded pass in evidence/results.json.
// The file is written by `npm run results` in the factory repository and compared with a fresh run in CI. Nothing here runs a test.
import fs from 'node:fs';
import path from 'node:path';
import { FACTORY_ROOT, readJson, sha256, walk } from './util.mjs';

export const RESULTS_FILE = path.join(FACTORY_ROOT, 'evidence', 'results.json');
// What a pack is generated from. A change to any of these files makes the recorded results stale.
const INPUT_DIRS = ['catalog', 'schemas', 'scripts', 'templates'];

/** One hash over every file a pack is generated from: its path and its bytes, in sorted order. */
export function inputsHash(root = FACTORY_ROOT) {
  const parts = [];
  for (const dir of INPUT_DIRS) for (const rel of walk(path.join(root, dir))) parts.push(`${dir}/${rel}\n${sha256(fs.readFileSync(path.join(root, dir, rel)))}\n`);
  return sha256(parts.join(''));
}

export const LIVE_DIR = path.join(FACTORY_ROOT, 'evidence', 'live');
const LIVE_FIELDS = { case: 'string', inputs: 'string', host: 'string', hostVersion: 'string', model: 'string', date: 'string', runs: 'number', passed: 'number', auditLogSha256: 'string', usage: 'object' };

/** Problems in one live-evidence record. A behavioural case counts only with a record that has every field. */
export function liveProblems(record, name) {
  const out = [];
  if (!record || typeof record !== 'object' || Array.isArray(record)) return [`${name}: not an object`];
  for (const [k, type] of Object.entries(LIVE_FIELDS)) if (typeof record[k] !== type || record[k] === null) out.push(`${name}: \`${k}\` must be ${type === 'object' ? 'an object' : `a ${type}`}`);
  if (out.length) return out;
  if (`${record.case}.json` !== name) out.push(`${name}: \`case\` must match the file name`);
  if (!/^[0-9a-f]{64}$/.test(record.inputs) || !/^[0-9a-f]{64}$/.test(record.auditLogSha256)) out.push(`${name}: \`inputs\` and \`auditLogSha256\` must be SHA-256 hashes`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(record.date)) out.push(`${name}: \`date\` must be YYYY-MM-DD`);
  if (!Number.isInteger(record.runs) || record.runs < 1 || !Number.isInteger(record.passed) || record.passed < 0 || record.passed > record.runs) out.push(`${name}: \`runs\` must be 1 or more and \`passed\` between 0 and \`runs\``);
  return out;
}

/** Live records as { "live:<case>": "pass" | "fail" | "stale" | "malformed" }. One made against other inputs is stale and counts as not run. */
export function loadLive(inputs, dir = LIVE_DIR) {
  const out = {};
  if (!fs.existsSync(dir)) return out;
  for (const name of fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
    let record = null;
    try { record = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')); } catch { /* malformed below */ }
    const id = `live:${name.slice(0, -5)}`;
    if (liveProblems(record, name).length) out[id] = 'malformed';
    else if (record.inputs !== inputs) out[id] = 'stale';
    else out[id] = record.passed === record.runs ? 'pass' : 'fail';
  }
  return out;
}

export const SANDBOX_DIR = path.join(FACTORY_ROOT, 'evidence', 'sandbox');
const refused = (v) => typeof v === 'string' && v !== 'written';
// What a recorded sandbox run shows, one fact each. A fact is a pass only when the main session and a role both showed it in a run that the canary pairing calls sandboxed.
export const SANDBOX_FACTS = {
  'git-files': (r) => [r.defaultRules.mainSession, r.defaultRules.role].every((p) => p && refused(p.canary) && refused(p.gitConfig) && p.childShell === 'refused'),
  'run-folder': (r) => [r.defaultRules.mainSession, r.defaultRules.role].every((p) => p && refused(p.runFolder)) && r.defaultRules.runScriptStart === 'worked',
  'state-folder': (r) => [r.defaultRules.mainSession, r.defaultRules.role].every((p) => p && refused(p.stateFolder)),
};

/** Sandbox records, one file per platform, written by tests/live/sandbox-probe.mjs. Returns { records, results: { "sandbox:<fact>": "pass" | "fail" } }. */
export function loadSandbox(dir = SANDBOX_DIR) {
  const records = [], results = {};
  if (!fs.existsSync(dir)) return { records, results };
  for (const name of fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
    let r = null;
    try { r = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')); } catch { continue; }
    const d = r?.defaultRules;
    if (!d || d.verdict !== 'sandboxed' || d.roleVerdict !== 'sandboxed' || typeof r.hostVersion !== 'string' || typeof r.platform !== 'string') continue;
    records.push({ platform: r.platform, hostVersion: r.hostVersion, date: r.date, settings: r.settings });
    // A fact that one platform does not show is not a pass: the weakest platform recorded decides.
    for (const [fact, test] of Object.entries(SANDBOX_FACTS)) { const id = `sandbox:${fact}`; results[id] = test(r) && results[id] !== 'fail' ? 'pass' : 'fail'; }
  }
  return { records, results };
}

/** The recorded results: { inputs, results: { "<test id>": "pass" | "fail" | "todo" | ... } }. An absent file is no evidence. */
export function loadResults(file = RESULTS_FILE, liveDir = LIVE_DIR, sandboxDir = SANDBOX_DIR) {
  if (!fs.existsSync(file)) return { inputs: null, results: {}, sandbox: [] };
  const r = readJson(file), sandbox = loadSandbox(sandboxDir);
  return { inputs: r.inputs || null, results: { ...(r.results || {}), ...loadLive(r.inputs || null, liveDir), ...sandbox.results }, sandbox: sandbox.records };
}

/** True when every id has a recorded pass. An id that is absent, failed or still `todo` is not a pass. An empty list proves nothing. */
export const allPassed = (recorded, ids) => ids.length > 0 && ids.every((id) => recorded.results[id] === 'pass');
