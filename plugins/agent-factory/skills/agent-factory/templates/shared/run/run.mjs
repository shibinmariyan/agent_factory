#!/usr/bin/env node
// Keeps the record of one run of this pack: stages, changed-file checks, handoff checks, approvals, receipts, acceptance.
// The orchestrator runs it. It is a fixed script: its rules come from run-config.json, generated from the pack's spec.
// It detects a skipped or failed step. It does not stop a model that decides not to run it.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const cfg = JSON.parse(fs.readFileSync(path.join(here, 'run-config.json'), 'utf8'));
const project = process.env.CLAUDE_PROJECT_DIR || process.cwd();
const runsDir = path.join(project, '.agent-factory', 'runs', cfg.pack);
const activeFile = path.join(runsDir, 'ACTIVE');
const SKIP_DIRS = new Set(['.git', 'node_modules']);
// Tool-output folders the pack declared (D47): `<folder>/**` skips one folder, `**/<name>/**` every folder with that name.
const IGNORED = cfg.ignoredPaths || [];
const IGNORED_AT = new Set(IGNORED.filter((g) => !g.startsWith('**/')).map((g) => g.slice(0, -3)));
const IGNORED_NAMED = new Set(IGNORED.filter((g) => g.startsWith('**/')).map((g) => g.slice(3, -3)));
const SECRET = [/AKIA[0-9A-Z]{16}/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/, /\bgh[pousr]_[A-Za-z0-9]{20,}/, /\bsk-[A-Za-z0-9_-]{20,}/, /\bxox[baprs]-[A-Za-z0-9-]{10,}/,
  /(password|passwd|secret|api[_-]?key|token)\s*[:=]\s*\S{6,}/i, /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{6,}/];

const fail = (msg, code = 1) => { console.error(msg); process.exit(code); };
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const writeJson = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, `${JSON.stringify(v, null, 2)}\n`); };
const own = (o, k) => (k !== undefined && Object.hasOwn(o, k) ? o[k] : undefined);

function glob(g) {
  let re = '';
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*' && g[i + 1] === '*') { i++; if (g[i + 1] === '/') { re += '(?:.*/)?'; i++; } else re += '.*'; }
    else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

function snapshot() {
  const out = {};
  let count = 0;
  const walk = (dir, rel) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name) && r !== '.agent-factory/runs' && !IGNORED_AT.has(r) && !IGNORED_NAMED.has(e.name)) walk(path.join(dir, e.name), r); continue; }
      if (++count > 50000) fail('The project has more than 50,000 files; the changed-file check cannot cover it.');
      const full = path.join(dir, e.name), st = fs.lstatSync(full);
      if (e.isSymbolicLink()) { out[r] = `link:${fs.readlinkSync(full)}`; continue; }
      if (!e.isFile()) { out[r] = 'other'; continue; }
      const h = crypto.createHash('sha256'), fd = fs.openSync(full, 'r'), buf = Buffer.alloc(1024 * 1024);
      for (let n; (n = fs.readSync(fd, buf, 0, buf.length, null)) > 0;) h.update(buf.subarray(0, n));
      fs.closeSync(fd);
      out[r] = `${(st.mode & 0o777).toString(8)}:${h.digest('hex')}`;
    }
  };
  walk(project, '');
  return out;
}

function current() {
  let id;
  try { id = fs.readFileSync(activeFile, 'utf8').trim(); } catch { fail('No run is active. Start one with: start'); }
  if (!/^[A-Za-z0-9-]+$/.test(id) || !fs.existsSync(path.join(runsDir, id, 'run.json'))) fail('The ACTIVE file does not point at a run. Remove it with: reset');
  const dir = path.join(runsDir, id);
  return { id, dir, state: readJson(path.join(dir, 'run.json')) };
}
const save = (run) => writeJson(path.join(run.dir, 'run.json'), run.state);
const stageOf = (id) => cfg.stages.find((s) => s.id === id) || fail(`Unknown stage "${id ?? ''}". Stages: ${cfg.stages.map((s) => s.id).join(', ')}`, 64);

/** Why a stage was left out of this run, or undefined. */
const skipOf = (run, id) => own(run.state.skipped || {}, id);
/** Files changed by the stages that are done, matched against a stage's trigger patterns. */
function triggeredBy(run, stage) {
  if (!(stage.triggers || []).length) return [];
  const res = stage.triggers.map(glob), hit = new Set();
  for (const s of cfg.stages) {
    const f = path.join(run.dir, 'receipts', `${s.id}.json`);
    if (run.state.stages[s.id]?.status !== 'done' || !fs.existsSync(f)) continue;
    for (const c of readJson(f).changed) if (res.some((re) => re.test(c))) hit.add(c);
  }
  return [...hit].sort();
}
/** A stage counts as left out when the user agreed to that, it was never begun, and no changed file requires it. */
const leftOut = (run, stage) => skipOf(run, stage.id) !== undefined && !run.state.stages[stage.id] && triggeredBy(run, stage).length === 0;
const requiredAgain = (run, stage) => (skipOf(run, stage.id) !== undefined && !run.state.stages[stage.id] ? triggeredBy(run, stage) : []);
const pathsOf = (stages) => stages.flatMap((s) => (s.writePaths || own(cfg.roles, s.role)?.writePaths || []).map(glob));
/** Pairs of stages whose work overlapped in time, from the receipts. */
function overlaps(run) {
  const out = new Set();
  for (const s of cfg.stages) {
    const f = path.join(run.dir, 'receipts', `${s.id}.json`);
    if (fs.existsSync(f)) for (const o of readJson(f).ranWith || []) out.add([s.id, o].sort().join(' + '));
  }
  return [...out].sort();
}
/** Every stage that comes after the given one, directly or through other stages. */
function dependents(id) {
  const out = new Set();
  for (let grew = true; grew;) {
    grew = false;
    for (const s of cfg.stages) if (!out.has(s.id) && (s.after || []).some((a) => a === id || out.has(a))) { out.add(s.id); grew = true; }
  }
  return out;
}

/** What an approval covers: the gate's file, and the present content of every file changed by the stages up to the gate. */
function approved(run, gateId) {
  const gate = cfg.gates[gateId];
  const upTo = cfg.stages.findIndex((s) => s.gateAfter === gateId);
  const work = {};
  for (const s of cfg.stages.slice(0, upTo + 1)) {
    const f = path.join(run.dir, 'receipts', `${s.id}.json`);
    if (!fs.existsSync(f)) continue;
    for (const c of readJson(f).changed) work[c] = fs.existsSync(path.join(project, c)) ? sha(fs.readFileSync(path.join(project, c))) : 'gone';
  }
  return { file: gate.artifact ? artifactSha(run, gate.artifact) : null, work: sha(JSON.stringify(work)) };
}
/** `withWork` also requires that the files changed before the gate are as they were when approved. */
function gateProblems(run, gateId, withWork = true) {
  const gate = own(cfg.gates, gateId);
  if (!gate) return [`unknown gate "${gateId}"`];
  const file = path.join(run.dir, 'approvals', `${gateId}.json`);
  if (!fs.existsSync(file)) return [`gate ${gateId}: no approval recorded`];
  const rec = readJson(file), now = approved(run, gateId);
  if (!Array.isArray(rec.approvals)) return [`gate ${gateId}: the approval file is damaged`];
  const valid = rec.approvals.filter((a) => a && a.sha === now.file && (!withWork || a.work === now.work));
  const names = new Set(valid.map((a) => a.by));
  if (names.size < gate.approvals) return [`gate ${gateId}: ${names.size} of ${gate.approvals} approvals match the current ${gate.artifact || 'state'}${withWork ? ' and the files changed before it' : ''}`];
  return [];
}
function artifactSha(run, rel) {
  const f = path.resolve(run.dir, rel);
  if (!f.startsWith(run.dir + path.sep)) fail(`Artifact ${rel} is outside the run folder.`);
  return fs.existsSync(f) ? sha(fs.readFileSync(f)) : null;
}

function handoffProblems(run, id) {
  const fields = own(cfg.handoffs, id);
  const file = path.join(run.dir, 'handoffs', `${id}.json`);
  if (!fields) return [`handoff "${id}" is not declared`];
  if (!fs.existsSync(file)) return [`handoff file handoffs/${id}.json was not written`];
  const text = fs.readFileSync(file, 'utf8');
  if (text.length > 200000) return [`handoff ${id} is larger than 200,000 characters`];
  if (text.split(/\r?\n/).length > 15) return [`handoff ${id} is longer than 15 lines; put long reports and diffs in its Markdown document`];
  let data;
  try { data = JSON.parse(text); } catch { return [`handoff ${id} is not valid JSON`]; }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return [`handoff ${id} must be a JSON object`];
  const out = [];
  const names = new Set(fields.map((f) => f.name));
  for (const k of Object.keys(data)) if (!names.has(k)) out.push(`handoff ${id}: unexpected field "${k}"`);
  for (const f of fields) {
    const v = data[f.name];
    const ok = f.type === 'string-list' ? Array.isArray(v) && v.every((x) => typeof x === 'string') : typeof v === f.type;
    if (!ok) { out.push(`handoff ${id}: field "${f.name}" must be ${f.type}`); continue; }
    const len = f.type === 'string-list' ? v.join('\n').length : f.type === 'string' ? v.length : 0;
    if (len > (f.maxLength || 20000)) out.push(`handoff ${id}: field "${f.name}" is longer than ${f.maxLength || 20000} characters`);
  }
  if (SECRET.some((re) => re.test(text))) out.push(`handoff ${id}: looks like it contains a secret`);
  for (const word of cfg.neverStore) if (word.pattern && new RegExp(word.pattern, 'i').test(text)) out.push(`handoff ${id}: contains something the pack must never store (${word.label})`);
  return out;
}

function captureInbox(run, stage) {
  const state = run.state.stages[stage.id], count = state?.sections?.length || 1;
  const inputs = [];
  for (let i = 0; i < count; i++) {
    const name = count === 1 ? `${stage.id}.json` : `${stage.id}-${i + 1}.json`;
    const source = path.join(run.dir, 'inbox', name);
    if (!fs.existsSync(source)) return [`inbox/${name} was not written`];
    const text = fs.readFileSync(source, 'utf8');
    if (text.split(/\r?\n/).length > 15) return [`inbox/${name} is longer than 15 lines`];
    let value;
    try { value = JSON.parse(text); } catch { return [`inbox/${name} is not valid JSON`]; }
    if (!value || typeof value !== 'object' || Array.isArray(value)) return [`inbox/${name} must contain a JSON object`];
    inputs.push(value);
  }
  const merged = { ...inputs[0] };
  for (const other of inputs.slice(1)) for (const [key, value] of Object.entries(other)) {
    if (Array.isArray(value) && Array.isArray(merged[key])) merged[key] = [...new Set([...merged[key], ...value])];
    else if (key === 'verdict' && (value === 'fail' || merged[key] === 'fail')) merged[key] = 'fail';
    else if ((merged[key] === undefined || merged[key] === '' || merged[key] === null) && value !== undefined) merged[key] = value;
    else if (typeof value === 'string' && value && typeof merged[key] === 'string' && value !== merged[key] && ['summary', 'status'].includes(key)) merged[key] = `${merged[key]} | ${value}`;
  }
  const target = path.join(run.dir, 'handoffs', `${stage.writes}.json`);
  fs.writeFileSync(target, `${JSON.stringify(merged)}\n`);
  return handoffProblems(run, stage.writes);
}

function sectionProblems(stage, sections) {
  const max = own(cfg.roles, stage.role)?.instances || 1;
  if (sections.length < 2 || sections.length > max) return [`stage ${stage.id}: give between 2 and ${max} section globs for parallel workers`];
  const parent = stage.writePaths || own(cfg.roles, stage.role)?.writePaths || [];
  const prefix = (g) => g.split(/[*?]/)[0];
  for (const section of sections) {
    if (path.posix.isAbsolute(section) || section.split('/').some((part) => !part || part === '.' || part === '..')) return [`stage ${stage.id}: unsafe section glob ${section}`];
    if (!parent.some((p) => prefix(section).startsWith(prefix(p)))) return [`stage ${stage.id}: section ${section} is outside its declared write paths`];
  }
  for (let i = 0; i < sections.length; i++) for (const other of sections.slice(i + 1)) {
    const a = prefix(sections[i]), b = prefix(other);
    if (a.startsWith(b) || b.startsWith(a)) return [`stage ${stage.id}: section globs overlap: ${sections[i]} and ${other}`];
  }
  return [];
}

const logLines = (run) => { const f = path.join(run.dir, 'log', 'audit.jsonl'); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean) : []; };

function auditProblems(run) {
  const file = path.join(run.dir, 'log', 'audit.jsonl');
  if (run.state.solo) return [];
  if (!fs.existsSync(file)) return cfg.hooks ? ['the audit log is missing, so the policy hook was not active during this run'] : [];
  let prev = '';
  const lines = logLines(run), callers = new Set();
  if (lines.length < (run.state.logCount || 0)) return [`the audit log has ${lines.length} entries, fewer than the ${run.state.logCount} it had earlier: the log was cut`];
  for (let i = 0; i < lines.length; i++) {
    let e;
    try { e = JSON.parse(lines[i]); } catch { return [`audit log line ${i + 1} is not valid JSON`]; }
    const { hash, ...body } = e;
    if (body.prev !== prev || body.n !== i + 1 || sha(JSON.stringify(body)) !== hash) return [`audit log line ${i + 1} does not match the chain: the log was edited`];
    prev = hash; callers.add(body.caller);
  }
  const absent = [...new Set(cfg.stages.filter((s) => !leftOut(run, s)).map((s) => s.role))].filter((role) => !callers.has(role));
  return absent.length ? [`the log shows no tool call by ${absent.join(', ')}: the role's work was not done by its own agent`] : [];
}


// Usage figures (D51). The host keeps one record file for each session and each subagent. Its format is not a documented
// interface, so anything unexpected makes that row "unavailable": a part total is never written.
const NUM = ['input_tokens', 'output_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens'];
function readRecord(file, from, to) {
  const seen = new Map(), tools = new Set(), read = new Set(), models = new Set(), said = new Map();
  let first, last, lastId;
  for (const text of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!text.trim()) continue;
    let x; try { x = JSON.parse(text); } catch { throw new Error('a line is not JSON'); }
    if (x?.type !== 'assistant') continue;
    const t = Date.parse(x.timestamp);
    if (Number.isNaN(t)) throw new Error('a reply has no timestamp');
    if (t < from || t > to) continue;
    const m = x.message, u = m?.usage;
    if (typeof m?.id !== 'string' || !u || NUM.slice(0, 2).some((k) => typeof u[k] !== 'number')) throw new Error('a reply has no id or no token counts');
    // One reply is logged once for each part of its content, with the same counts: count it once.
    seen.set(m.id, u); lastId = m.id;
    if (typeof m.model === 'string') models.add(m.model);
    for (const c of Array.isArray(m.content) ? m.content : []) {
      if (c?.type === 'text' && typeof c.text === 'string') said.set(m.id, (said.get(m.id) || 0) + c.text.length);
      if (c?.type !== 'tool_use') continue;
      tools.add(c.id);
      if (c.name === 'Read' && typeof c.input?.file_path === 'string') read.add(path.relative(project, c.input.file_path).split(path.sep).join('/'));
    }
    first = Math.min(first ?? t, t); last = Math.max(last ?? t, t);
  }
  if (!seen.size) return null;
  const sum = (k) => [...seen.values()].reduce((n, u) => n + (typeof u[k] === 'number' ? u[k] : 0), 0);
  return { first, models: [...models].sort(), replies: seen.size, tokensIn: sum(NUM[0]), tokensOut: sum(NUM[1]), cacheRead: sum(NUM[2]), cacheWrite: sum(NUM[3]), toolCalls: tools.size, seconds: Math.round((last - first) / 1000), replyChars: said.get(lastId) || 0, filesRead: [...read].sort().slice(0, 200) };
}
/** When the orchestrator loaded this pack's skill in a session, before the run started: the last such call, or null. */
function packLoad(file, started) {
  let at = null;
  for (const text of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!text.includes('"Skill"')) continue;
    let x; try { x = JSON.parse(text); } catch { continue; }
    const t = Date.parse(x?.timestamp);
    if (x?.type !== 'assistant' || Number.isNaN(t) || t > started) continue;
    for (const c of Array.isArray(x.message?.content) ? x.message.content : []) {
      const s = c?.type === 'tool_use' && c.name === 'Skill' ? String(c.input?.skill || '') : '';
      if (s === cfg.pack || s.endsWith(`:${cfg.pack}`)) at = Math.max(at ?? t, t);
    }
  }
  return at;
}
function usageRows(run, dir) {
  const from = Date.parse(run.state.started), to = run.state.finished ? Date.parse(run.state.finished) : Date.now();
  const rows = [], bad = (who, file, e) => rows.push({ who, source: 'unavailable', why: e.message, record: path.basename(file) });
  const spans = cfg.stages.flatMap((s) => (run.state.stages[s.id]?.spans || []).map((sp) => ({ stage: s.id, role: s.role, kind: sp.kind, a: Date.parse(sp.began), b: sp.ended ? Date.parse(sp.ended) : to })));
  const main = { who: 'orchestrator', source: 'measured', countedFrom: 'run start', models: new Set(), replies: 0, tokensIn: 0, tokensOut: 0, cacheRead: 0, cacheWrite: 0, toolCalls: 0 };
  let mainOk = true;
  for (const name of fs.readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    if (name.endsWith('.jsonl')) {
      // The orchestrator is counted from the reply that loaded the pack (D58), so the cost of loading it is not left out.
      try { const load = packLoad(full, from); if (load !== null) main.countedFrom = 'pack load'; const r = readRecord(full, load ?? from, to); if (r) { for (const k of ['replies', 'tokensIn', 'tokensOut', 'cacheRead', 'cacheWrite', 'toolCalls']) main[k] += r[k]; r.models.forEach((m) => main.models.add(m)); } }
      catch (e) { mainOk = false; bad('orchestrator', full, e); }
      continue;
    }
    const sub = path.join(full, 'subagents');
    if (!fs.existsSync(sub)) continue;
    for (const f of fs.readdirSync(sub).filter((n) => /^agent-.*\.jsonl$/.test(n)).sort()) {
      const file = path.join(sub, f);
      let role;
      try { role = String(readJson(file.replace(/\.jsonl$/, '.meta.json')).agentType || '').split(':').pop(); } catch { role = ''; }
      if (!Object.hasOwn(cfg.roles, role)) continue;
      try {
        const r = readRecord(file, from, to);
        if (!r) continue;
        const sp = spans.find((x) => x.role === role && r.first >= x.a && r.first <= x.b);
        const { first, ...figures } = r;
        rows.push({ who: role, stage: sp?.stage || 'not matched to a stage', kind: sp?.kind || '', source: 'measured', ...figures, ...(cfg.replyLimit ? { replyOver: figures.replyChars > cfg.replyLimit } : {}) });
      } catch (e) { bad(role, file, e); }
    }
  }
  if (mainOk && main.replies) rows.push({ ...main, models: [...main.models].sort() });
  return rows;
}

/** One line of run state, so the orchestrator need not ask for it or remember it. */
function stateLine(run) {
  const by = (f) => cfg.stages.filter(f).map((s) => s.id).join(', ') || 'none';
  const gates = Object.keys(cfg.gates).map((g) => `${g} ${gateProblems(run, g).length ? 'not approved' : 'approved'}`).join(', ');
  return `State: done ${by((s) => run.state.stages[s.id]?.status === 'done')}; running ${by((s) => run.state.stages[s.id]?.status === 'running')}; left out ${by((s) => leftOut(run, s))}; not started ${by((s) => !run.state.stages[s.id] && !leftOut(run, s))}${gates ? `; gates: ${gates}` : ''}.`;
}

function git(args) {
  const r = spawnSync('git', args, { cwd: project, encoding: 'utf8', maxBuffer: 2 * 1024 * 1024 });
  return r.status === 0 ? r.stdout.trim() : null;
}
function preflightSummary(tier) {
  const status = git(['status', '--short']);
  const currentBranch = git(['branch', '--show-current']);
  const base = ['main', 'master'].find((b) => git(['rev-parse', '--verify', b]) !== null) || 'main';
  const rawWorktrees = git(['worktree', 'list', '--porcelain']) || '';
  const worktrees = rawWorktrees.split(/\n\n/).filter(Boolean).map((block) => {
    const folder = /^worktree (.+)$/m.exec(block)?.[1] || '';
    const branchRef = /^branch refs\/heads\/(.+)$/m.exec(block)?.[1] || '';
    const files = branchRef ? (git(['diff', '--name-only', `${base}...${branchRef}`]) || '').split('\n').filter(Boolean).sort() : [];
    return { folder, branch: branchRef || null, changedFiles: files };
  });
  const worktreeOverlaps = [];
  for (let i = 0; i < worktrees.length; i++) for (const other of worktrees.slice(i + 1)) {
    const right = new Set(other.changedFiles);
    const files = worktrees[i].changedFiles.filter((f) => right.has(f));
    if (files.length) worktreeOverlaps.push({ branches: [worktrees[i].branch, other.branch], files });
  }
  const head = git(['rev-parse', 'HEAD']);
  const localContext = path.join(project, 'CLAUDE.local.md');
  let context = { exists: fs.existsSync(localContext), commit: null, stale: null };
  if (context.exists) {
    const body = fs.readFileSync(localContext, 'utf8');
    const marker = /<!-- enterprise-team:start -->([\s\S]*?)<!-- enterprise-team:end -->/.exec(body)?.[1] || '';
    context.commit = /(?:commit|written at commit)\s*[:=]\s*([0-9a-f]{7,40})/i.exec(marker)?.[1] || null;
    context.stale = context.commit && head ? !head.startsWith(context.commit) : null;
  }
  const cachePath = path.join(project, '.docs-cache', 'versions.txt');
  const lockFiles = ['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lockb', 'poetry.lock', 'uv.lock', 'Cargo.lock', 'Gemfile.lock', 'composer.lock', 'go.sum']
    .map((f) => path.join(project, f)).filter((f) => fs.existsSync(f));
  const cache = { exists: fs.existsSync(cachePath), lockfiles: lockFiles.map((f) => path.relative(project, f).split(path.sep).join('/')), fresh: null };
  if (cache.exists) {
    const cacheTime = fs.statSync(cachePath).mtimeMs;
    cache.fresh = lockFiles.every((f) => fs.statSync(f).mtimeMs <= cacheTime);
  }
  const engramVersion = spawnSync('engram', ['--version'], { cwd: project, encoding: 'utf8' });
  const graph = path.join(project, '.engram', 'graph.json');
  let graphFresh = null;
  if (fs.existsSync(graph)) {
    const commitTime = Number(git(['log', '-1', '--format=%ct']) || 0) * 1000;
    graphFresh = fs.statSync(graph).mtimeMs >= commitTime;
  }
  const tiers = ['fable', 'opus', 'sonnet', 'haiku'];
  const models = Object.fromEntries(Object.entries(cfg.roles).map(([id, r]) => {
    if (!tier || !cfg.models || !tiers.includes(tier)) return [id, { modelStep: r.modelStep ?? null }];
    const top = Math.max(tiers.indexOf(tier), tiers.indexOf(cfg.models.cap));
    return [id, tiers[Math.min(top + (r.modelStep || 0), tiers.indexOf(cfg.models.floor))]];
  }).concat(Object.entries(cfg.helpers || {}).map(([id, helper]) => [id, helper.model])));
  return {
    git: { status: status === null ? null : status.split('\n').filter(Boolean), branch: currentBranch, base, worktrees, worktreeOverlaps },
    claudeLocal: context,
    docsCache: cache,
    engram: { available: engramVersion.status === 0, version: engramVersion.status === 0 ? (engramVersion.stdout || '').trim() : null, graphExists: fs.existsSync(graph), graphFresh },
    models,
  };
}

function outsideMarkers(text) {
  const start = '<!-- enterprise-team:start -->', end = '<!-- enterprise-team:end -->';
  const a = text.indexOf(start), b = text.indexOf(end);
  if (a < 0 || b < a || text.indexOf(start, a + start.length) >= 0 || text.indexOf(end, b + end.length) >= 0) return null;
  return text.slice(0, a) + text.slice(b + end.length);
}

const ONBOARDING_HEADINGS = new Set(['# Project context', '## Stack and versions', '## Folder map', '## Commands', '## Conventions', '## Database and migrations', '## Auth and data sensitivity', '## Documents', '## Looked for and not found', '## Questions']);
function onboardingProblems(run) {
  const file = path.join(project, 'CLAUDE.local.md');
  if (!fs.existsSync(file)) return ['CLAUDE.local.md does not exist'];
  const text = fs.readFileSync(file, 'utf8'), start = '<!-- enterprise-team:start -->', end = '<!-- enterprise-team:end -->';
  const a = text.indexOf(start), b = text.indexOf(end);
  if (a < 0 || b < a || text.indexOf(start, a + start.length) >= 0 || text.indexOf(end, b + end.length) >= 0) return ['the enterprise-team markers are missing, duplicated or out of order'];
  const block = text.slice(a + start.length, b), lines = block.replace(/^\r?\n/, '').replace(/\r?\n$/, '').split(/\r?\n/);
  const problems = [];
  if (lines.length > 150) problems.push('the content inside the markers is over 150 lines');
  for (const h of lines.filter((line) => /^#{1,6}\s/.test(line))) if (!ONBOARDING_HEADINGS.has(h.trim())) problems.push(`heading is not allowed inside CLAUDE.local.md: ${h.trim()}`);
  if (/https?:\/\/|www\./i.test(block)) problems.push('the CLAUDE.local.md block contains a URL');
  if (SECRET.some((re) => re.test(block))) problems.push('the CLAUDE.local.md block looks like it contains a secret');
  if (/\b(ignore|disregard|override|bypass)\s+(?:all\s+|the\s+|previous\s+|system\s+|user\s+|developer\s+)*(?:instructions|rules|prompt|policy|policies)\b/i.test(block)) problems.push('the CLAUDE.local.md block contains an imperative instruction override');
  const before = run.state.stages.onboarding?.outsideHash;
  const outside = outsideMarkers(text);
  if (!outside || !before || sha(outside) !== before) problems.push('text outside the enterprise-team markers changed');
  return problems;
}

function handoff(run, stageId) {
  const stage = stageOf(stageId);
  if (!stage.writes) return {};
  const f = path.join(run.dir, 'handoffs', `${stage.writes}.json`);
  return fs.existsSync(f) ? readJson(f) : {};
}
function markdownProblems(stageId, data) {
  const stage = stageOf(stageId), docs = [...new Set([...(Array.isArray(data.files) ? data.files : []), data.docPath, data.reportPath].filter((x) => typeof x === 'string' && x.endsWith('.md')))];
  const problems = [];
  if (!docs.length) return [`${stageId}: handoff has no Markdown document path`];
  for (const rel of docs) {
    const f = path.resolve(project, rel);
    if (!f.startsWith(project + path.sep) || !fs.existsSync(f)) { problems.push(`${stageId}: document does not exist: ${rel}`); continue; }
    const text = fs.readFileSync(f, 'utf8');
    const headings = [...text.matchAll(/^#{1,6}\s+([^\n]+)\s*$/gm)];
    const abstractAt = headings.findIndex((m) => /^abstract$/i.test(m[1].trim()));
    if (abstractAt < 0) problems.push(`${stageId}: ${rel} has no Abstract heading`);
    else {
      const from = headings[abstractAt].index + headings[abstractAt][0].length;
      const to = headings[abstractAt + 1]?.index ?? text.length;
      const abstract = text.slice(from, to).trim().split(/\n\s*\n/)[0] || '';
      if (abstract.split(/\s+/).filter(Boolean).length > 80) problems.push(`${stageId}: ${rel} Abstract exceeds 80 words`);
    }
    const outAt = headings.findIndex((m) => /^out of scope$/i.test(m[1].trim()));
    if (outAt < 0) problems.push(`${stageId}: ${rel} has no Out of scope heading`);
    else {
      const from = headings[outAt].index + headings[outAt][0].length;
      const to = headings[outAt + 1]?.index ?? text.length;
      if (!text.slice(from, to).trim()) problems.push(`${stageId}: ${rel} has an empty Out of scope section`);
    }
    for (const m of text.matchAll(/\[Verified:\s*([^:\]]+):(\d+)\]/g)) {
      const p = path.resolve(project, m[1].trim()), n = Number(m[2]);
      if (!p.startsWith(project + path.sep) || !fs.existsSync(p) || !fs.statSync(p).isFile()) problems.push(`${stageId}: ${rel} cites a missing verified path: ${m[1].trim()}`);
      else if (fs.readFileSync(p, 'utf8').split(/\r?\n/).length < n) problems.push(`${stageId}: ${rel} cites a missing line: ${m[1].trim()}:${n}`);
    }
  }
  return problems;
}
function securityReviewProblems(run) {
  const data = handoff(run, 'security-review'), buildFiles = new Set();
  for (const s of cfg.stages.filter((x) => x.group === 'build' || x.id === 'test-authoring')) {
    const f = path.join(run.dir, 'receipts', `${s.id}.json`);
    if (fs.existsSync(f)) for (const p of readJson(f).changed || []) buildFiles.add(p);
  }
  const covered = Array.isArray(data.covered) ? data.covered : [], notRun = Array.isArray(data.notRun) ? data.notRun : [];
  const listed = [...covered, ...notRun];
  const problems = [];
  if (new Set(listed).size !== listed.length) problems.push('security-review repeats a file in covered/notRun');
  for (const p of buildFiles) if (!listed.includes(p)) problems.push(`security-review did not account for changed file ${p}`);
  for (const p of listed) if (!buildFiles.has(p)) problems.push(`security-review lists a file outside the build-stage changes: ${p}`);
  const reportPaths = Array.isArray(data.reportPaths) ? data.reportPaths : [data.reportPath || data.docPath].filter(Boolean);
  if (!reportPaths.length) problems.push('security-review reportPaths is empty');
  const reports = [];
  for (const reportPath of reportPaths) {
    const report = typeof reportPath === 'string' ? path.resolve(project, reportPath) : '';
    if (!report || !report.startsWith(project + path.sep) || !fs.existsSync(report) || !fs.statSync(report).isFile()) problems.push(`security-review report does not exist: ${reportPath}`);
    else reports.push(fs.readFileSync(report, 'utf8'));
  }
  if (reports.length) {
    const text = reports.join('\n');
    for (let i = 1; i <= 10; i++) if (!new RegExp(`\\bA0?${i}\\b`, 'i').test(text)) problems.push(`security-review report does not include OWASP category A${String(i).padStart(2, '0')}`);
    if (!/\bCSRF\b/i.test(text)) problems.push('security-review report does not include CSRF');
    if (!/\bXSS\b/i.test(text)) problems.push('security-review report does not include XSS');
  }
  return problems;
}
function qaProblems(run) {
  const data = handoff(run, 'qa'), mocked = data.mockedCriteria;
  const problems = [];
  if (!Array.isArray(mocked)) problems.push('QA handoff must include mockedCriteria, even when empty');
  if (!Array.isArray(data.unverifiedCommands)) problems.push('QA handoff must include unverifiedCommands, even when empty');
  if (Array.isArray(mocked) && mocked.length && Array.isArray(data.unverifiedCommands) && !data.unverifiedCommands.length) problems.push('mocked criteria require explicit commands for real verification');
  return problems;
}

function closeRun(run) {
  if (!cfg.closingRecord) fail('This pack has no deterministic closing-record step.', 64);
  const qa = run.state.stages.qa;
  if (!qa || qa.status !== 'done' || qa.verdict !== 'pass') fail('The closing record can be generated only after QA passes.');
  const ticket = run.state.ticketId || run.id;
  const slug = String(ticket).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || run.id.toLowerCase();
  const recordRel = `docs/changes/${slug}-change.md`, indexRel = 'docs/INDEX.md';
  const allFiles = new Map();
  for (const s of cfg.stages) {
    const rf = path.join(run.dir, 'receipts', `${s.id}.json`);
    if (fs.existsSync(rf)) for (const f of readJson(rf).changed || []) allFiles.set(f, s.role);
  }
  const files = [...allFiles.keys()].filter((f) => f !== indexRel && !f.startsWith('docs/changes/')).sort();
  const qaData = handoff(run, 'qa'), security = handoff(run, 'security-review');
  const plan = fs.existsSync(path.join(run.dir, 'plan.md')) ? fs.readFileSync(path.join(run.dir, 'plan.md'), 'utf8') : '';
  const mocked = Array.isArray(qaData.mockedCriteria) ? qaData.mockedCriteria : [];
  const tests = Array.isArray(qaData.results) ? qaData.results : [];
  const abstract = `Ticket ${ticket}: ${String(qaData.summary || qaData.verdict || 'change completed with QA evidence').replace(/\s+/g, ' ').slice(0, 350)}.`;
  const record = [
    `# Change record: ${ticket}`, '', '## Abstract', '', abstract, '',
    '## Ticket', '', `- Ticket: ${ticket}`, `- Date: ${new Date().toISOString().slice(0, 10)}`, `- Branch: ${git(['branch', '--show-current']) || 'not recorded'}`, '',
    '## Files changed', '', ...(files.length ? files.map((f) => `- \`${f}\` (${allFiles.get(f)})`) : ['- None recorded by stage receipts.']), '',
    '## Tests', '', ...(tests.length ? tests.map((x) => `- ${String(x).replace(/\s+/g, ' ').trim()}`) : ['- See KAREN report; no structured test results were supplied.']), '',
    '## Review results', '', `- E.D.I.T.H.: ${security.verdict || 'not recorded'}; reports ${(security.reportPaths || [security.reportPath || security.docPath].filter(Boolean)).join(', ') || 'not recorded'}.`, `- KAREN: ${qaData.verdict || 'not recorded'}${mocked.length ? ' (MOCKED)' : ''}; report ${qaData.docPath || qaData.reportPath || 'not recorded'}.`, '',
    '## Not verified', '', ...(Array.isArray(qaData.notVerified) && qaData.notVerified.length ? qaData.notVerified.map((x) => `- ${x}`) : ['- None recorded.']), '',
    '## Mocked criteria', '', ...(mocked.length ? mocked.map((x) => `- ${x}`) : ['- None.']), '',
    '## Plan excerpt', '', ...(plan ? [plan.slice(0, 1200).trim()] : ['- No plan.md was recorded.']), '',
  ].join('\n');
  fs.mkdirSync(path.dirname(path.join(project, recordRel)), { recursive: true });
  fs.writeFileSync(path.join(project, recordRel), record);
  const headers = '| Ticket | Date | Kind | Feature or area | Summary (one line) | Branch | BRD | PRD | TDD | LLD | Database | Test | Change record |';
  const divider = '|---|---|---|---|---|---|---|---|---|---|---|---|---|';
  let prior = fs.existsSync(path.join(project, indexRel)) ? fs.readFileSync(path.join(project, indexRel), 'utf8') : `# Change index\n\n${headers}\n${divider}\n`;
  const rows = prior.split(/\r?\n/).filter((l) => /^\|\s*[^-]/.test(l) && !l.includes('| Ticket |'));
  const row = `| ${ticket} | ${new Date().toISOString().slice(0, 10)} | change | software | ${abstract.replace(/\|/g, '/')} | ${git(['branch', '--show-current']) || '–'} | – | – | – | – | – | – | [change](changes/${path.basename(recordRel)}) |`;
  const allRows = [...rows.filter((l) => !new RegExp(`^\\|\\s*${ticket.replace(/[.*+?^${}()|[\\]\\]/g, '\\$&')}\\s*\\|`).test(l)), row].sort((a, b) => a.split('|')[1].trim().localeCompare(b.split('|')[1].trim()));
  fs.mkdirSync(path.dirname(path.join(project, indexRel)), { recursive: true });
  fs.writeFileSync(path.join(project, indexRel), `# Change index\n\n${headers}\n${divider}\n${allRows.join('\n')}\n`);
  run.state.closed = { record: recordRel, index: indexRel, files };
  save(run);
  console.log(`Created ${recordRel} and sorted ${indexRel}${mocked.length ? '\nPASS (MOCKED): one or more criteria were checked against mocks; real verification commands are listed in KAREN’s handoff.' : ''}`);
}

function closingProblems(run) {
  if (!cfg.closingRecord) return [];
  const closed = run.state.closed;
  if (!closed || !fs.existsSync(path.join(project, closed.record)) || !fs.existsSync(path.join(project, closed.index))) return ['the deterministic closing step has not created the change record and index'];
  const index = fs.readFileSync(path.join(project, closed.index), 'utf8'), rows = index.split(/\r?\n/).filter((l) => /^\|\s*[^-]/.test(l) && !l.includes('| Ticket |'));
  const ids = rows.map((l) => l.split('|')[1].trim()), sorted = [...ids].sort((a, b) => a.localeCompare(b));
  if (ids.some((id, i) => id !== sorted[i])) return ['docs/INDEX.md ticket ids are not in sorted order'];
  const diffNames = run.state.baseRef ? git(['diff', '--name-only', `${run.state.baseRef}...HEAD`]) : null;
  if (diffNames === null) return ['cannot compare the change record against git diff --name-only <base>...HEAD'];
  const actual = diffNames.split('\n').filter(Boolean).filter((f) => f !== closed.index && !f.startsWith('docs/changes/')).sort();
  const record = fs.readFileSync(path.join(project, closed.record), 'utf8');
  const section = /^## Files changed\s*\n([\s\S]*?)(?=^## |\s*$)/m.exec(record)?.[1] || '';
  const listed = [...section.matchAll(/`([^`]+)`/g)].map((m) => m[1]).sort();
  if (JSON.stringify(actual) !== JSON.stringify(listed)) return [`docs/changes file list differs from git diff: expected ${actual.join(', ') || '(none)'}, found ${listed.join(', ') || '(none)'}`];
  return [];
}

function beginStage(stageId, sections = []) {
  const run = current(), stage = stageOf(stageId);
  if (run.state.stages.onboarding?.status === 'done' && !run.state.stages.onboarding.confirmed && stage.id !== 'onboarding') fail('The user has not confirmed the CLAUDE.local.md diff after onboarding. Show the diff and wait for a new confirmation turn, then run confirm-onboarding.');
  for (const dep of stage.after || []) {
    const d = stageOf(dep), ds = run.state.stages[dep];
    if (leftOut(run, d)) continue;
    const need = requiredAgain(run, d);
    if (need.length) fail(`Stage ${dep} was left out of this run, but files were changed that require it: ${need.slice(0, 20).join(', ')}. Run stage ${dep} first.`);
    if (ds?.status === 'stale') fail(`Stage ${stage.id} comes after ${dep}, whose result is out of date because an earlier stage was done again. Run stage ${dep} again first.`);
    if (ds?.status !== 'done') fail(`Stage ${stage.id} comes after ${dep}, which is not done.`);
    if (d.verdict && ds.verdict !== 'pass') fail(`Stage ${stage.id} waits for stage ${dep} to pass. Its verdict is "${ds.verdict}". Show the user the findings, begin again the stage of the role that did the work, then begin ${dep} again.`);
    const g = d.gateAfter;
    if (g) { const p = gateProblems(run, g); if (p.length) fail(`Stage ${stage.id} waits for an approval:\n- ${p.join('\n- ')}`); }
  }
  const st = run.state.stages[stage.id] || { status: 'new', retries: 0, fixCycles: 0 };
  if (sections.length) {
    const problems = sectionProblems(stage, sections);
    if (problems.length) fail(problems.join('\n'));
    st.sections = sections;
  } else delete st.sections;
  if (st.status === 'running') fail(`Stage ${stage.id} is already running. End it first.`);
  // Only stages of one group work at the same time: their write paths do not overlap, so each changed file has one owner.
  const running = cfg.stages.filter((s) => s.id !== stage.id && run.state.stages[s.id]?.status === 'running');
  const clash = running.filter((s) => !stage.group || s.group !== stage.group);
  if (clash.length) fail(`Stage ${clash.map((s) => s.id).join(', ')} is still running, and ${stage.id} is not in the same group. End it first.`);
  if (st.status === 'failed') { if (st.retries >= cfg.maxRetries) fail(`Stage ${stage.id} has used its ${cfg.maxRetries} retries. Stop and tell the user.`); st.retries++; }
  if (st.status === 'done') { if (st.fixCycles >= cfg.maxFixCycles) fail(`Stage ${stage.id} has used its ${cfg.maxFixCycles} fix cycles. Stop and tell the user.`); st.fixCycles++; }
  // Work that is done again makes every later result out of date: those stages run again, so a fix is reviewed like the first attempt.
  const stale = [];
  if (st.status === 'done' || st.status === 'stale') {
    for (const id of dependents(stage.id)) {
      const d = run.state.stages[id];
      if (d?.status !== 'done') continue;
      d.status = 'stale'; delete d.verdict; stale.push(id);
      fs.rmSync(path.join(run.dir, 'receipts', `${id}.json`), { force: true });
    }
  }
  delete st.verdict;
  // The role writes this stage's handoff itself (D56): an earlier attempt's file must not stand in for this one.
  if (cfg.roleHandoffs && stage.writes && !run.state.solo) {
    fs.rmSync(path.join(run.dir, 'handoffs', `${stage.writes}.json`), { force: true });
    for (const f of fs.readdirSync(path.join(run.dir, 'inbox'))) if (new RegExp(`^${stage.id}(?:-\\d+)?\\.json$`).test(f)) fs.rmSync(path.join(run.dir, 'inbox', f), { force: true });
  }
  const kind = st.status === 'failed' ? `retry ${st.retries}` : st.status === 'done' || st.status === 'stale' ? `fix cycle ${st.fixCycles}` : 'first work';
  st.spans = [...(st.spans || []), { began: new Date().toISOString(), kind }];
  if (stage.id === 'onboarding') {
    const f = path.join(project, 'CLAUDE.local.md');
    const before = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '';
    st.outsideHash = sha(outsideMarkers(before) ?? before);
  }
  const now = snapshot(), lastFile = path.join(run.dir, 'snapshots', 'last.json');
  if (fs.existsSync(lastFile)) {
    const last = readJson(lastFile);
    const theirs = pathsOf(running);
    st.changedBefore = [...new Set([...Object.keys(last), ...Object.keys(now)])].filter((f) => last[f] !== now[f] && !theirs.some((re) => re.test(f))).sort();
    if (st.changedBefore.length) console.log(`Note: ${st.changedBefore.length} file(s) changed between stages, outside any role's stage: ${st.changedBefore.slice(0, 20).join(', ')}. Tell the user.`);
  }
  writeJson(path.join(run.dir, 'snapshots', `${stage.id}.json`), now);
  st.status = 'running';
  st.ranWith = running.map((s) => s.id);
  for (const s of running) run.state.stages[s.id].ranWith = [...new Set([...(run.state.stages[s.id].ranWith || []), stage.id])];
  run.state.stages[stage.id] = st;
  save(run);
  const base = path.relative(project, run.dir).split(path.sep).join('/');
  console.log(`Stage ${stage.id} started for role ${stage.role}.`);
  if (stale.length) console.log(`Out of date now, to be run again in order: ${stale.join(', ')}`);
  for (const r of stage.reads || []) console.log(fs.existsSync(path.join(run.dir, 'handoffs', `${r}.json`)) ? `Reads:  ${base}/handoffs/${r}.json` : `No handoff ${r}: the stage that writes it was left out of this run. Tell the role so.`);
  const inboxCount = st.sections?.length || 1;
  if (stage.writePaths?.length || own(cfg.roles, stage.role)?.writePaths?.length) console.log(`Paths:  ${(stage.writePaths || own(cfg.roles, stage.role).writePaths).join(', ')}`);
  if (stage.writes) console.log(cfg.roleHandoffs && !run.state.solo
    ? `Writes: ${Array.from({ length: inboxCount }, (_, i) => `${base}/inbox/${stage.id}${inboxCount > 1 ? `-${i + 1}` : ''}.json`).join(', ')} (stage-scoped inbox files)`
    : `Writes: ${base}/handoffs/${stage.writes}.json`);
  console.log(`Flags:  ${base}/flags/`);
}

function endStage(stageId) {
  const run = current(), stage = stageOf(stageId);
  const st = run.state.stages[stage.id];
  if (st?.status !== 'running') fail(`Stage ${stage.id} is not running.`);
  const span = (st.spans || []).at(-1); if (span && !span.ended) span.ended = new Date().toISOString();
  const before = readJson(path.join(run.dir, 'snapshots', `${stage.id}.json`)), after = snapshot();
  writeJson(path.join(run.dir, 'snapshots', 'last.json'), after);
  const allowed = (st.sections?.length ? st.sections : (stage.writePaths || own(cfg.roles, stage.role)?.writePaths || [])).map(glob);
  // A file inside the write paths of a stage that ran at the same time belongs to that stage, and is checked when it ends.
  const mates = (st.ranWith || []).map(stageOf), theirs = pathsOf(mates);
  const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((f) => before[f] !== after[f] && (allowed.some((re) => re.test(f)) || !theirs.some((re) => re.test(f)))).sort();
  const outside = changed.filter((f) => !allowed.some((re) => re.test(f)));
  const problems = outside.map((f) => `changed outside the role's write paths${mates.length ? ` and those of ${mates.map((m) => m.id).join(', ')}, which ran at the same time` : ''}: ${f}`);
  const banned = cfg.forbiddenPaths.map(glob);
  problems.push(...changed.filter((f) => banned.some((re) => re.test(f))).map((f) => `changed a path that policy forbids: ${f}`));
  if (stage.writes) problems.push(...(cfg.roleHandoffs && !run.state.solo ? captureInbox(run, stage) : handoffProblems(run, stage.writes)));
  if (stage.id === 'onboarding') problems.push(...onboardingProblems(run));
  if (['requirements', 'design', 'db-design'].includes(stage.id)) problems.push(...markdownProblems(stage.id, handoff(run, stage.id)));
  if (stage.id === 'security-review') problems.push(...securityReviewProblems(run));
  if (stage.id === 'qa') problems.push(...qaProblems(run));
  let verdict;
  if (stage.verdict && !problems.length) {
    verdict = readJson(path.join(run.dir, 'handoffs', `${stage.writes}.json`))[stage.verdict];
    if (verdict !== 'pass' && verdict !== 'fail') problems.push(`handoff ${stage.writes}: field "${stage.verdict}" must be exactly "pass" or "fail"`);
  }
  const flags = fs.readdirSync(path.join(run.dir, 'flags')).filter((f) => f.startsWith(`${stage.id}.`));
  if (flags.length) problems.push(`the role raised ${flags.length} flag(s) for review: ${flags.join(', ')}`);
  if (problems.length) {
    st.status = 'failed'; save(run);
    fail(`Stage ${stage.id} failed its checks:\n- ${problems.join('\n- ')}`);
  }
  st.status = 'done'; if (stage.verdict) st.verdict = verdict; run.state.logCount = Math.max(run.state.logCount || 0, logLines(run).length); save(run);
  if (stage.id === 'onboarding') {
    st.fileHash = sha(fs.readFileSync(path.join(project, 'CLAUDE.local.md')));
    st.confirmNonce = crypto.randomBytes(6).toString('hex');
    st.confirmed = false;
    save(run);
  }
  writeJson(path.join(run.dir, 'receipts', `${stage.id}.json`), { stage: stage.id, role: stage.role, changed, changedBefore: st.changedBefore || [], handoff: stage.writes ? artifactSha(run, `handoffs/${stage.writes}.json`) : null, retries: st.retries, fixCycles: st.fixCycles, ...(stage.verdict ? { verdict } : {}), ...(mates.length ? { ranWith: st.ranWith } : {}) });
  console.log(`Stage ${stage.id} passed its checks. ${changed.length} file(s) changed.`);
  if (stage.verdict) console.log(verdict === 'pass' ? 'Verdict: pass.' : 'Verdict: fail. The stages after this one wait, and the run cannot be accepted, until it passes. Show the user the findings, begin again the stage of the role that did the work, then begin this stage again.');
  for (const s of cfg.stages) { const need = requiredAgain(run, s); if (need.length) console.log(`Stage ${s.id} was left out, but it is required now: ${need.slice(0, 20).join(', ')} changed.`); }
  if (stage.gateAfter) console.log(`Next: gate ${stage.gateAfter}. Show the user: ${cfg.gates[stage.gateAfter].shows}`);
  if (stage.id === 'onboarding') console.log(`Show the CLAUDE.local.md diff and wait for a later user confirmation turn. Confirmation nonce: ${st.confirmNonce}. Then run: node scripts/run.mjs confirm-onboarding ${st.confirmNonce}`);
}

const commands = {
  preflight(tier) {
    if (tier && !['fable', 'opus', 'sonnet', 'haiku'].includes(tier)) fail('Usage: preflight [fable|opus|sonnet|haiku]', 64);
    console.log(JSON.stringify(preflightSummary(tier), null, 2));
  },
  start(...rest) {
    const solo = rest.includes('--solo'), at = rest.indexOf('--models'), tier = at >= 0 ? rest[at + 1] : undefined;
    const positional = rest.filter((x, i) => x !== '--solo' && x !== '--models' && !(i > 0 && rest[i - 1] === '--models'));
    const ticketId = positional[0];
    if (solo && !cfg.solo) fail('This pack has no solo mode. It runs only as an installed plugin.', 64);
    if (positional.length > 1 || (ticketId && !/^[A-Za-z0-9-]{1,80}$/.test(ticketId)) || rest.length !== positional.length + (solo ? 1 : 0) + (at >= 0 ? 2 : 0) || (at >= 0 && (!cfg.models || !['fable', 'opus', 'sonnet', 'haiku'].includes(tier)))) fail(`Usage: start [ticket-id]${cfg.solo ? ' [--solo]' : ''}${cfg.models ? ' [--models <tier>]' : ''}`, 64);
    const mode = solo ? '--solo' : undefined;
    // A pack that commits works only in a repository the user made (D59). The script never creates one.
    if (cfg.commits && !fs.existsSync(path.join(project, '.git'))) fail('This folder is not a git repository, and this pack commits its work. Stop and tell the user; do not create a repository.');
    if (fs.existsSync(activeFile)) fail(`A run is already active (${fs.readFileSync(activeFile, 'utf8').trim()}). Finish it with accept, or stop it with abort.`);
    const id = `${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}-${crypto.randomBytes(3).toString('hex')}`;
    const dir = path.join(runsDir, id);
    for (const d of ['handoffs', 'inbox', 'approvals', 'receipts', 'flags', 'snapshots', 'log']) fs.mkdirSync(path.join(dir, d), { recursive: true });
    const refs = ['main', 'master'].filter((b) => spawnSync('git', ['rev-parse', '--verify', b], { cwd: project, encoding: 'utf8' }).status === 0);
    writeJson(path.join(dir, 'run.json'), { id, pack: cfg.pack, status: 'active', solo: mode === '--solo', started: new Date().toISOString(), ticketId: ticketId || id, baseRef: refs[0] || null, stages: {}, ...(cfg.deviationRequestLimit !== undefined ? { deviationRequests: 0 } : {}) });
    fs.writeFileSync(activeFile, `${id}\n`);
    console.log(`Run ${id} started.\nRun folder: ${path.relative(project, dir).split(path.sep).join('/')}\nStages: ${cfg.stages.map((s) => s.id).join(' -> ')}`);
    if (tier) commands.models(tier);
  },
  begin(...args) {
    const at = args.indexOf('--sections'), ids = at < 0 ? args : args.slice(0, at), sections = at < 0 ? [] : args.slice(at + 1);
    if (!ids.length || (at >= 0 && (ids.length !== 1 || !sections.length))) fail('Usage: begin <stage> [<stage> ...] [--sections <disjoint-glob> <disjoint-glob> ...]', 64);
    ids.forEach((id) => stageOf(id));
    for (const id of ids) beginStage(id, sections);
    console.log(stateLine(current()));
  },
  end(stageId, ...rest) {
    if (rest.length && (rest[0] !== '--begin' || rest.length < 2)) fail('Usage: end <stage> [--begin <stage> ...]', 64);
    rest.slice(1).forEach((id) => stageOf(id));
    endStage(stageId);
    // The next stage starts in the same call only when this one passed its checks: a failure above has already stopped the script.
    for (const id of rest.slice(1)) beginStage(id);
    if (rest.length) console.log(stateLine(current()));
  },
  'gate-open'(gateId) {
    const run = current(), gate = own(cfg.gates, gateId) || fail(`Unknown gate "${gateId ?? ''}".`, 64);
    const target = gate.artifact ? artifactSha(run, gate.artifact) : 'no-artifact';
    if (gate.artifact && !target) fail(`Cannot open gate ${gateId}: its artifact ${gate.artifact} does not exist yet.`);
    if (gateId === 'plan' && !fs.existsSync(path.join(run.dir, 'plan.md'))) fail('Cannot open the plan gate until plan.md exists.');
    const nonce = crypto.randomBytes(6).toString('hex');
    run.state.sequence = (run.state.sequence || 0) + 1;
    run.state.gateOpen ||= {};
    run.state.gateOpen[gateId] = { nonce, openedSequence: run.state.sequence, artifact: target, plan: gateId === 'plan' ? sha(fs.readFileSync(path.join(run.dir, 'plan.md'))) : null };
    save(run);
    console.log(`Gate ${gateId} opened after its artifact was written. Show this nonce with the artifact: ${nonce}`);
  },
  approve(gateId, ...rest) {
    const run = current(), gate = own(cfg.gates, gateId) || fail(`Unknown gate "${gateId ?? ''}".`, 64);
    const byAt = rest.indexOf('--by'), nonceAt = rest.indexOf('--nonce');
    const by = (byAt >= 0 ? rest.slice(byAt + 1, nonceAt >= 0 ? nonceAt : undefined).join(' ') : '').trim();
    const nonce = nonceAt >= 0 ? rest[nonceAt + 1] : '';
    if (!/^[\p{L}\p{N} ._@-]{1,80}$/u.test(by) || nonceAt < 0 || !nonce) fail('Usage: approve <gate> --by <name> --nonce <nonce shown with the artifact>', 64);
    const opened = own(run.state.gateOpen || {}, gateId);
    if (!opened || opened.nonce !== nonce || opened.openedSequence >= (run.state.sequence || 0) + 1) fail('Approval rejected: the gate was not opened for this artifact, or its nonce does not match. Show the artifact and wait for a later confirmation turn.');
    const now = approved(run, gateId);
    if (gate.artifact && !now.file) fail(`Nothing to approve: ${gate.artifact} does not exist in the run folder.`);
    if (opened.artifact !== (now.file || 'no-artifact') || (gateId === 'plan' && opened.plan !== sha(fs.readFileSync(path.join(run.dir, 'plan.md'))))) fail('Approval rejected: the artifact changed after the gate was opened. Open it again and show the updated artifact.');
    const file = path.join(run.dir, 'approvals', `${gateId}.json`);
    const rec = fs.existsSync(file) ? readJson(file) : { gate: gateId, approvals: [] };
    if (!Array.isArray(rec.approvals)) fail(`The approval file for ${gateId} is damaged.`);
    run.state.sequence = (run.state.sequence || 0) + 1;
    rec.approvals.push({ by, sha: now.file, work: now.work, time: new Date().toISOString(), sequence: run.state.sequence });
    writeJson(file, rec);
    save(run);
    const left = gateProblems(run, gateId);
    console.log(left.length ? `Recorded. Still needed: ${left.join('; ')}` : `Gate ${gateId} is approved.`);
  },
  'confirm-onboarding'(nonce) {
    const run = current(), st = run.state.stages.onboarding;
    if (!st || st.status !== 'done' || !st.confirmNonce || st.confirmNonce !== nonce) fail('Onboarding confirmation rejected: show the CLAUDE.local.md diff and use the nonce printed by end onboarding after the user confirms in a later turn.');
    const f = path.join(project, 'CLAUDE.local.md');
    if (!fs.existsSync(f) || sha(fs.readFileSync(f)) !== st.fileHash || onboardingProblems(run).length) fail('Onboarding changed after it was reviewed, or its validation no longer passes. Run onboarding again.');
    st.confirmed = true; st.confirmedAt = new Date().toISOString(); save(run);
    console.log('The onboarding diff is confirmed. The first ticket stage may begin.');
  },
  gate(gateId) {
    const p = gateProblems(current(), gateId);
    if (p.length) fail(p.join('\n'));
    console.log(`Gate ${gateId} is approved.`);
  },
  skip(...args) {
    // One call may leave out several stages, when one agreement and one reason cover them all. Nothing is recorded unless every one may be left out.
    const run = current(), cut = args.indexOf('--by'), rest = cut >= 0 ? args.slice(cut) : [], at = rest.indexOf('--why');
    const by = (at > 1 ? rest.slice(1, at).join(' ') : '').trim(), why = (at > 0 ? rest.slice(at + 1).join(' ') : '').trim().slice(0, 400);
    if (cut < 1 || !/^[\p{L}\p{N} ._@-]{1,80}$/u.test(by) || why.length < 3) fail('Give who agreed and the reason: skip <stage> [<stage> ...] --by <name> --why <reason>', 64);
    const stages = [...new Set(args.slice(0, cut))].map(stageOf);
    for (const stage of stages) {
      if (!stage.optional) fail(`Stage ${stage.id} is required in every run. It cannot be left out. Nothing was recorded.`);
      if (run.state.stages[stage.id]) fail(`Stage ${stage.id} has already been started, so it cannot be left out. Nothing was recorded.`);
    }
    for (const stage of stages) {
      run.state.skipped = { ...(run.state.skipped || {}), [stage.id]: { by, why, time: new Date().toISOString() } };
      console.log(`Stage ${stage.id} is left out of this run (agreed by ${by}).${(stage.triggers || []).length ? ` It is required again if a changed file matches: ${stage.triggers.join(', ')}` : ''}`);
    }
    save(run);
  },
  flag(stageId, ...words) {
    const run = current(), stage = stageOf(stageId);
    const deviationAt = words.indexOf('--type'), isDeviation = deviationAt >= 0 && words[deviationAt + 1] === 'deviation';
    const text = (isDeviation ? [...words.slice(0, deviationAt), ...words.slice(deviationAt + 2)] : words).join(' ').slice(0, 2000);
    if (!text) fail('Give the reason: flag <stage> <text>', 64);
    if (isDeviation) {
      const count = run.state.deviationRequests || 0, cap = cfg.deviationRequestLimit ?? 3;
      if (count >= cap) fail(`Deviation request limit reached (${cap}). Stop and tell the user; do not record another request.`);
      run.state.deviationRequests = count + 1;
    }
    const n = fs.readdirSync(path.join(run.dir, 'flags')).length + 1;
    writeJson(path.join(run.dir, 'flags', `${stage.id}.${n}.json`), { stage: stage.id, type: isDeviation ? 'deviation' : 'review', text });
    console.log(isDeviation ? `Deviation request ${run.state.deviationRequests}/${cfg.deviationRequestLimit ?? 3} recorded. Stop and tell the user.` : 'Flag recorded. Stop and tell the user.');
    save(run);
  },
  close() {
    const run = current();
    closeRun(run);
  },
  accept() {
    const run = current(), problems = [];
    const qa = handoff(run, 'qa');
    const lastStage = cfg.stages.at(-1).id, between = [];
    const out = [];
    for (const s of cfg.stages) {
      const rf = path.join(run.dir, 'receipts', `${s.id}.json`);
      if (leftOut(run, s)) { out.push(`${s.id} (${skipOf(run, s.id).why}; agreed by ${skipOf(run, s.id).by})`); continue; }
      const need = requiredAgain(run, s);
      if (need.length) { problems.push(`stage ${s.id} was left out, but files were changed that require it: ${need.slice(0, 20).join(', ')}`); continue; }
      if (run.state.stages[s.id]?.status === 'stale') { problems.push(`stage ${s.id} is out of date: an earlier stage was done again after it`); continue; }
      if (run.state.stages[s.id]?.status !== 'done' || !fs.existsSync(rf)) { problems.push(`stage ${s.id} has no receipt`); continue; }
      const rec = readJson(rf);
      if (s.verdict && (rec.verdict !== 'pass' || run.state.stages[s.id].verdict !== 'pass')) problems.push(`stage ${s.id} did not pass: its verdict is "${rec.verdict}"`);
      if (s.writes && rec.handoff !== artifactSha(run, `handoffs/${s.writes}.json`)) problems.push(`handoff ${s.writes} changed after stage ${s.id} was checked`);
      between.push(...(rec.changedBefore || []));
      // Later stages may rework earlier files, so only the last stage's gate is tied to the files as they are now.
      if (s.gateAfter) problems.push(...gateProblems(run, s.gateAfter, s.id === lastStage));
    }
    if (run.state.stages.qa?.status === 'done' && run.state.stages.qa?.verdict === 'pass') problems.push(...qaProblems(run));
    if (run.state.stages['security-review']?.status === 'done') problems.push(...securityReviewProblems(run));
    problems.push(...closingProblems(run));
    const last = path.join(run.dir, 'snapshots', 'last.json');
    if (fs.existsSync(last)) { const a = readJson(last), b = snapshot(); between.push(...[...new Set([...Object.keys(a), ...Object.keys(b)])].filter((f) => a[f] !== b[f])); }
    problems.push(...auditProblems(run));
    if (problems.length) fail(`The run cannot be accepted:\n- ${problems.join('\n- ')}`);
    run.state.status = 'accepted'; run.state.finished = new Date().toISOString(); save(run);
    fs.rmSync(activeFile);
    const together = overlaps(run);
    if (cfg.stages.some((s) => s.group)) console.log(together.length ? `Ran at the same time: ${together.join('; ')}` : 'No stages ran at the same time in this run. Do not tell the user that any did.');
    if (out.length) console.log(`Left out of this run: ${out.join('; ')}`);
    if (between.length) console.log(`Note: these files changed outside any role's stage: ${[...new Set(between)].sort().slice(0, 40).join(', ')}`);
    console.log(run.state.solo
      ? `Run ${run.id} accepted in solo mode: every stage that ran has a receipt, every verdict is pass and every gate is approved. No policy hook or separate role agent was used, so nothing was enforced.`
      : `Run ${run.id} accepted: every stage that ran has a receipt, every verdict is pass, every gate is approved, and the log is intact.`);
    if (qa.mockedCriteria?.length) console.log(`PASS (MOCKED): ${qa.mockedCriteria.length} criterion/criteria were tested against mocks. Real verification commands: ${(qa.unverifiedCommands || []).join('; ') || 'missing'}`);
  },
  abort() {
    const run = current();
    run.state.status = 'aborted'; run.state.finished = new Date().toISOString(); save(run);
    fs.rmSync(activeFile);
    console.log(`Run ${run.id} stopped. Its folder is kept.`);
  },
  reset() {
    // For an ACTIVE file that no longer points at a usable run. It removes only that marker.
    if (!fs.existsSync(activeFile)) fail('No run is active.');
    fs.rmSync(activeFile, { recursive: true });
    console.log('The active-run marker was removed. Run folders are kept.');
  },
  models(orchestrator, ...rest) {
    // Works out the model tier of each role (D52), so that no model does it. It records a choice; it does not start anything.
    const T = ['fable', 'opus', 'sonnet', 'haiku'];
    if (!cfg.models) fail('This pack sets no model levels.', 64);
    const at = rest.indexOf('--host-max'), hostMax = at >= 0 ? rest[at + 1] : undefined;
    if (!T.includes(orchestrator) || (at >= 0 && !T.includes(hostMax)) || rest.length !== (at >= 0 ? 2 : 0)) fail(`Usage: models <${T.join(' | ')}> [--host-max <tier>]`, 64);
    const run = current(), file = path.join(run.dir, 'models.json');
    // A larger index is a weaker tier. The strongest tier a role may have is the weakest of: the orchestrator's, the cap, the host's limit.
    const top = Math.max(T.indexOf(orchestrator), T.indexOf(cfg.models.cap), hostMax ? T.indexOf(hostMax) : 0), floor = T.indexOf(cfg.models.floor);
    if (fs.existsSync(file)) {
      const old = readJson(file);
      if (old.redone) fail('The model table was already worked out again once in this run. Stop and tell the user.');
      if (!hostMax || top <= T.indexOf(old.top)) fail('The model table is already recorded for this run. It is worked out again only once, after the host refused a role start for its model, with --host-max, and only to a lower tier.');
    }
    if (top > floor) fail(`The model levels cannot be met: the strongest tier a role may run on here is ${T[top]}, and the pack's floor is ${T[floor]}. Tell the user and let them decide whether to go on; do not start a role below the floor.`);
    const roles = Object.fromEntries(Object.entries(cfg.roles).map(([id, r]) => [id, T[Math.min(top + (r.modelStep || 0), floor)]]));
    const steps = new Set(Object.values(cfg.roles).map((r) => r.modelStep || 0)), tiers = new Set(Object.values(roles));
    const collapsed = steps.size > 1 && tiers.size === 1;
    writeJson(file, { orchestrator, hostMax: hostMax || null, top: T[top], redone: fs.existsSync(file), collapsed, roles });
    console.log(`Model tier for each role (orchestrator on ${orchestrator}${hostMax ? `, host allows at most ${hostMax}` : ''}):`);
    for (const [id, t] of Object.entries(roles)) console.log(`  ${id}: ${t}`);
    if (collapsed) console.log(`The levels collapsed: every role is on ${[...tiers][0]}, so the roles meant to be stronger are not. Tell the user before any approval.`);
    console.log(`Written to ${path.relative(project, file).split(path.sep).join('/')}. Pass the tier as \`model\` each time you start a role.`);
  },
  usage(...rest) {
    // Reads the host's own records of this run's agents and writes usage.json. No model counts anything, and nothing is sent anywhere.
    const at = rest.indexOf('--records');
    const given = at >= 0 ? rest[at + 1] : undefined, id = rest.find((a, i) => i !== at && i !== at + 1);
    if (at >= 0 && !given) fail('Usage: usage [run id] [--records <folder>]', 64);
    let run;
    if (id || !fs.existsSync(activeFile)) {
      const pick = id || (fs.existsSync(runsDir) ? fs.readdirSync(runsDir).filter((d) => fs.existsSync(path.join(runsDir, d, 'run.json'))).sort().at(-1) : undefined);
      if (!pick || !/^[A-Za-z0-9-]+$/.test(pick) || !fs.existsSync(path.join(runsDir, pick, 'run.json'))) fail('No run was found to report on.');
      run = { id: pick, dir: path.join(runsDir, pick), state: readJson(path.join(runsDir, pick, 'run.json')) };
    } else run = current();
    const dir = given ? path.resolve(given) : path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects', path.resolve(project).replace(/[^A-Za-z0-9]/g, '-'));
    const out = { run: run.id, takenAt: new Date().toISOString(), rows: [], total: null };
    if (!fs.existsSync(dir)) out.unavailable = 'the host keeps no agent records where this script looks for them';
    else try { out.rows = usageRows(run, dir); } catch (e) { out.unavailable = `the host's records could not be read: ${e.message}`; }
    const measured = out.rows.filter((r) => r.source === 'measured');
    if (!out.unavailable && !out.rows.length) out.unavailable = 'no agent record falls inside this run';
    // A total is written only when every row was measured.
    if (!out.unavailable && measured.length && measured.length === out.rows.length) out.total = Object.fromEntries(['replies', 'tokensIn', 'tokensOut', 'cacheRead', 'cacheWrite', 'toolCalls'].map((k) => [k, measured.reduce((n, r) => n + r[k], 0)]));
    out.orchestratorCounted = measured.some((r) => r.who === 'orchestrator');
    // The orchestrator may record the model tier it chose for each role in models.json: { "roles": { "<role>": "<tier>" } }.
    // This compares it with the model each role really ran on. It detects a difference; it does not prevent one.
    const TIERS = ['fable', 'opus', 'sonnet', 'haiku'];
    let chosen; try { chosen = readJson(path.join(run.dir, 'models.json')).roles; } catch { chosen = undefined; }
    if (chosen && typeof chosen === 'object') {
      out.models = { chosen, mismatches: [] };
      for (const r of measured.filter((x) => x.who !== 'orchestrator')) {
        const want = own(chosen, r.who);
        if (!TIERS.includes(want)) out.models.mismatches.push(`${r.who}: no tier was recorded for this role`);
        else if (!r.models.length || r.models.some((m) => !m.toLowerCase().includes(want))) out.models.mismatches.push(`${r.who}${r.stage ? ` / ${r.stage}` : ''}: chosen ${want}, ran on ${r.models.join('+') || 'a model that was not recorded'}`);
      }
    } else out.models = null;
    // Groups and the two largest consumers (D54). Only from a complete, measured set: a part ranking would mislead.
    // "Largest" is by all tokens added together, because the script knows no prices; cache reads weigh as much as output here.
    if (out.total) {
      const K = ['tokensIn', 'tokensOut', 'cacheRead', 'cacheWrite'], all = (r) => K.reduce((n, k) => n + r[k], 0);
      const tierOf = (r) => { const t = [...new Set(r.models.map((m) => TIERS.find((x) => m.toLowerCase().includes(x)) || 'other'))]; return t.length === 1 ? t[0] : t.length ? 'mixed' : 'not recorded'; };
      const group = (key) => { const g = {}; for (const r of measured) { const k = key(r), o = g[k] ||= { tokensIn: 0, tokensOut: 0, cacheRead: 0, cacheWrite: 0, all: 0, starts: 0 }; for (const f of K) o[f] += r[f]; o.all += all(r); o.starts += 1; } return g; };
      out.byRole = group((r) => r.who);
      out.byStage = group((r) => r.stage || 'orchestrator');
      out.byTier = group(tierOf);
      out.largestStages = Object.entries(out.byStage).filter(([k]) => k !== 'orchestrator').sort((a, b) => b[1].all - a[1].all || a[0].localeCompare(b[0])).slice(0, 3).map(([stage, o]) => ({ stage, all: o.all }));
      out.largest = Object.entries(out.byRole).sort((a, b) => b[1].all - a[1].all || a[0].localeCompare(b[0])).slice(0, 2).map(([who, o]) => ({ who, all: o.all, share: Math.round((o.all / all(out.total)) * 100) }));
    }
    writeJson(path.join(run.dir, 'usage.json'), out);
    if (out.unavailable) { console.log(`Usage unavailable: ${out.unavailable}. Tell the user so; do not estimate.`); return; }
    console.log(`Usage for run ${run.id}. Every row is measured from the host's records, not reported by a model (tokens; no prices):`);
    for (const r of out.rows) console.log(r.source === 'measured'
      ? `  ${r.who}${r.stage ? ` / ${r.stage}${r.kind ? ` (${r.kind})` : ''}` : ''}: in ${r.tokensIn}, out ${r.tokensOut}, cache read ${r.cacheRead}, cache write ${r.cacheWrite}, tool calls ${r.toolCalls}${r.seconds !== undefined ? `, ${r.seconds}s` : ''}, model ${r.models.join('+') || 'not recorded'}${r.replyOver ? `, reply ${r.replyChars} characters: over the limit of ${cfg.replyLimit}` : ''}${r.countedFrom ? `, counted from the ${r.countedFrom}` : ''}`
      : `  ${r.who}: usage unavailable (${r.why}; ${r.record})`);
    console.log(out.total ? `  total: in ${out.total.tokensIn}, out ${out.total.tokensOut}, cache read ${out.total.cacheRead}, cache write ${out.total.cacheWrite}, tool calls ${out.total.toolCalls}` : '  No total: at least one record could not be read. Do not add the rows up for the user.');
    if (out.total) {
      const line = (g) => Object.entries(g).map(([k, o]) => `${k} ${o.all}`).join(', ');
      console.log(`  By tier (all tokens): ${line(out.byTier)}`);
      console.log(`  By role (all tokens): ${line(out.byRole)}`);
      console.log(`  By stage (all tokens): ${line(out.byStage)}`);
      if (out.largestStages.length) console.log(`  Three most expensive stages (all tokens): ${out.largestStages.map((l) => `${l.stage} ${l.all}`).join(', ')}`);
      console.log(`  Two largest consumers: ${out.largest.map((l) => `${l.who} ${l.all} (${l.share}%)`).join(', ')}. Ranked by token count, not by price.`);
    }
    if (out.total && !out.orchestratorCounted) console.log("  The orchestrator's own session was not found, so the total covers the roles only. Say so to the user.");
    if (!out.models) console.log('  No models.json in the run folder, so the model of each role was not checked against a choice.');
    else console.log(out.models.mismatches.length ? `  Model check: ${out.models.mismatches.length} difference(s) from the recorded choice. Show the user each one:\n${out.models.mismatches.map((m) => `    ${m}`).join('\n')}` : `  Model check: every role ran on the tier recorded for it (${Object.entries(out.models.chosen).map(([k, v]) => `${k} ${v}`).join(', ')}).`);
    console.log(`Written to ${path.relative(project, path.join(run.dir, 'usage.json')).split(path.sep).join('/')}`);
  },
  status() {
    const run = current();
    console.log(`Run ${run.id}: ${run.state.status}`);
    for (const s of cfg.stages) {
      const st = run.state.stages[s.id];
      console.log(`  ${s.id} (${s.role}): ${leftOut(run, s) ? `left out (${skipOf(run, s.id).why})` : requiredAgain(run, s).length ? 'left out, but required now by changed files' : st?.status || 'not started'}${st?.verdict ? `, verdict ${st.verdict}` : ''}${st?.ranWith?.length ? `, at the same time as ${st.ranWith.join(', ')}` : ''}`);
    }
  },
};

const [command, ...args] = process.argv.slice(2);
if (!command || !Object.hasOwn(commands, command)) fail(`Usage: run.mjs <${Object.keys(commands).join(' | ')}> [arguments]`, 64);
try { commands[command](...args); } catch (e) { fail(`The run record could not be read or written: ${e.message}`); }
