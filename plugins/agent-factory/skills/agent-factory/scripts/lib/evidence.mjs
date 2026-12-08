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

/** The recorded results: { inputs, results: { "<test id>": "pass" | "fail" | "todo" } }. An absent file is no evidence. */
export function loadResults(file = RESULTS_FILE) {
  if (!fs.existsSync(file)) return { inputs: null, results: {} };
  const r = readJson(file);
  return { inputs: r.inputs || null, results: r.results || {} };
}

/** True when every id has a recorded pass. An id that is absent, failed or still `todo` is not a pass. An empty list proves nothing. */
export const allPassed = (recorded, ids) => ids.length > 0 && ids.every((id) => recorded.results[id] === 'pass');
