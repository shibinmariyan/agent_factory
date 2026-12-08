// Writes or checks the recorded test evidence (evidence/results.json inside the factory skill).
//   node tests/results.mjs write   run the deterministic suites and record each test's result
//   node tests/results.mjs check   run them again and fail when a test fails, or when the committed file differs
// The file holds no time and no commit id, so the same inputs give the same bytes. No model and no network.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const { inputsHash, RESULTS_FILE, LIVE_DIR, liveProblems } = await import(path.join(ROOT, 'plugins', 'agent-factory', 'skills', 'agent-factory', 'scripts', 'lib', 'evidence.mjs'));
const { stable } = await import(path.join(ROOT, 'plugins', 'agent-factory', 'skills', 'agent-factory', 'scripts', 'lib', 'util.mjs'));
const SUITES = ['tests/factory', 'tests/regression'];

function run() {
  const files = SUITES.flatMap((d) => fs.readdirSync(path.join(ROOT, d)).filter((f) => f.endsWith('.test.mjs')).sort().map((f) => `${d}/${f}`));
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'af-results-')), 'lines');
  const r = spawnSync('node', ['--test', '--test-reporter=./tests/results-reporter.mjs', `--test-reporter-destination=${out}`, ...files], { cwd: ROOT, encoding: 'utf8' });
  const lines = fs.existsSync(out) ? fs.readFileSync(out, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  fs.rmSync(path.dirname(out), { recursive: true, force: true });
  if (!lines.length) throw new Error(`the test run reported nothing:\n${r.stdout}${r.stderr}`);
  const results = {}, twice = [];
  for (const t of lines) {
    const id = `${t.file}::${t.name}`;
    if (id in results) twice.push(id);
    results[id] = t.result;
  }
  if (twice.length) throw new Error(`test names must be unique within a file, so that each has one id:\n  ${[...new Set(twice)].join('\n  ')}`);
  return { inputs: inputsHash(), results };
}

// The packs kept in this repository store their labels, and the labels follow the results. Derive them again after a write.
function resolvePacks() {
  const dir = path.join(ROOT, 'packs');
  for (const name of fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []) {
    const spec = path.join(dir, name, 'spec.json');
    if (!fs.existsSync(spec)) continue;
    const r = spawnSync('node', [path.join(ROOT, 'plugins', 'agent-factory', 'skills', 'agent-factory', 'scripts', 'factory.mjs'), 'resolve', spec, '--write'], { cwd: ROOT, encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`cannot resolve ${spec}:\n${r.stdout}${r.stderr}`);
  }
}
function liveRecordProblems() {
  if (!fs.existsSync(LIVE_DIR)) return [];
  return fs.readdirSync(LIVE_DIR).filter((f) => f.endsWith('.json')).sort().flatMap((name) => {
    try { return liveProblems(JSON.parse(fs.readFileSync(path.join(LIVE_DIR, name), 'utf8')), name); } catch { return [`${name}: not valid JSON`]; }
  });
}

const mode = process.argv[2];
if (mode === 'write') {
  // A test may read this file, so the results can change once it is rewritten. Run until two runs agree.
  let text = fs.existsSync(RESULTS_FILE) ? fs.readFileSync(RESULTS_FILE, 'utf8') : '';
  for (let i = 1; ; i++) {
    const next = stable(run());
    if (next === text) break;
    if (i > 3) { console.error('The results do not settle: a test gives a different result from one run to the next.'); process.exit(1); }
    fs.mkdirSync(path.dirname(RESULTS_FILE), { recursive: true });
    fs.writeFileSync(RESULTS_FILE, text = next);
    resolvePacks();
  }
  const all = Object.values(JSON.parse(text).results);
  const count = (x) => all.filter((v) => v === x).length;
  console.log(`Recorded ${all.length} tests: ${count('pass')} pass, ${count('fail')} fail, ${count('todo')} todo, ${count('skip')} skipped.`);
  process.exit(count('fail') ? 1 : 0);
} else if (mode === 'check') {
  const fresh = run();
  const failed = Object.entries(fresh.results).filter(([, v]) => v === 'fail').map(([k]) => k);
  if (failed.length) { console.error(`Failing tests:\n  ${failed.join('\n  ')}`); process.exit(1); }
  const committed = fs.existsSync(RESULTS_FILE) ? JSON.parse(fs.readFileSync(RESULTS_FILE, 'utf8')) : { results: {} };
  const problems = liveRecordProblems().map((p) => `live evidence, ${p}`);
  if (committed.inputs !== fresh.inputs) problems.push('the inputs hash is stale: the catalog, templates, schemas or scripts changed after the results were recorded');
  for (const id of new Set([...Object.keys(fresh.results), ...Object.keys(committed.results)])) {
    if (fresh.results[id] !== committed.results[id]) problems.push(`${id}: recorded "${committed.results[id] ?? 'absent'}", now "${fresh.results[id] ?? 'absent'}"`);
  }
  if (problems.length) { console.error(`evidence/results.json does not match a fresh run. Run \`npm run results\` and commit the file.\n  ${problems.join('\n  ')}`); process.exit(1); }
  console.log(`evidence/results.json matches a fresh run of ${Object.keys(fresh.results).length} tests.`);
} else {
  console.error('Usage: node tests/results.mjs <write | check>');
  process.exit(2);
}
