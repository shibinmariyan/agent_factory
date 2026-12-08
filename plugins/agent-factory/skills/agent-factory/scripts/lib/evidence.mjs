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

/** The recorded results: { inputs, results: { "<test id>": "pass" | "fail" | "todo" | ... } }. An absent file is no evidence. */
export function loadResults(file = RESULTS_FILE, liveDir = LIVE_DIR) {
  if (!fs.existsSync(file)) return { inputs: null, results: {} };
  const r = readJson(file);
  return { inputs: r.inputs || null, results: { ...(r.results || {}), ...loadLive(r.inputs || null, liveDir) } };
}

/** True when every id has a recorded pass. An id that is absent, failed or still `todo` is not a pass. An empty list proves nothing. */
export const allPassed = (recorded, ids) => ids.length > 0 && ids.every((id) => recorded.results[id] === 'pass');
