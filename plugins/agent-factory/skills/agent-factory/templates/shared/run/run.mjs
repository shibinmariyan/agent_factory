#!/usr/bin/env node
// Keeps the record of one run of this pack: stages, changed-file checks, handoff checks, approvals, receipts, acceptance.
// The orchestrator runs it. It is a fixed script: its rules come from run-config.json, generated from the pack's spec.
// It detects a skipped or failed step. It does not stop a model that decides not to run it.
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hasSecret } from './secrets.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cfg = JSON.parse(fs.readFileSync(path.join(here, 'run-config.json'), 'utf8'));
const project = process.env.CLAUDE_PROJECT_DIR || process.cwd();
const runsDir = path.join(project, '.agent-factory', 'runs', cfg.pack);
const activeFile = path.join(runsDir, 'ACTIVE');
const SKIP_DIRS = new Set(['.git', 'node_modules']);
// Tool-output folders the pack declared (D47): `<folder>/**` skips one folder, `**/<name>/**` every folder with that name.
const IGNORED = cfg.ignoredPaths || [];
// `**/*.<ext>` skips every file with that ending: a build record a tool leaves beside the code.
const IGNORED_ENDING = IGNORED.filter((g) => g.startsWith('**/*.')).map((g) => g.slice(4));
const FOLDERS = IGNORED.filter((g) => !g.startsWith('**/*.'));
const IGNORED_AT = new Set(FOLDERS.filter((g) => !g.startsWith('**/')).map((g) => g.slice(0, -3)));
const IGNORED_NAMED = new Set(FOLDERS.filter((g) => g.startsWith('**/')).map((g) => g.slice(3, -3)));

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
      if (IGNORED_ENDING.some((x) => e.name.endsWith(x))) continue;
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
const pathsOf = (stages) => stages.flatMap((s) => (own(cfg.roles, s.role)?.writePaths || []).map(glob));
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
  if (hasSecret(text)) out.push(`handoff ${id}: looks like it contains a secret`);
  for (const word of cfg.neverStore) if (word.pattern && new RegExp(word.pattern, 'i').test(text)) out.push(`handoff ${id}: contains something the pack must never store (${word.label})`);
  return out;
}

/** The role's inbox file becomes the stage's handoff only here: it is read once, checked, and copied by this script. */
function captureInbox(run, stage) {
  const source = path.join(run.dir, 'inbox', `${stage.id}.json`);
  if (!fs.existsSync(source)) return [`inbox file inbox/${stage.id}.json was not written`];
  const text = fs.readFileSync(source, 'utf8');
  if (text.length > 200000) return [`inbox/${stage.id}.json is larger than 200,000 characters`];
  fs.writeFileSync(path.join(run.dir, 'handoffs', `${stage.writes}.json`), text);
  return handoffProblems(run, stage.writes);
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

/** Where the host keeps this project's agent records. The test suite points it elsewhere. */
const recordsDir = () => process.env.AGENT_FACTORY_RECORDS || path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects', path.resolve(project).replace(/[^A-Za-z0-9]/g, '-'));

/**
 * The length of the reply the stage's role last gave the orchestrator, read from the host's record of that role (D62, D64).
 * Returns { chars } or { unchecked: why }. The record format is not a documented interface, so a record that
 * cannot be found or read is reported, never guessed at and never a reason to refuse.
 */
function lastReply(stage, began) {
  const dir = recordsDir();
  if (!fs.existsSync(dir)) return { unchecked: 'the host keeps no agent records where this script looks for them' };
  let best = null;
  try {
    for (const name of fs.readdirSync(dir)) {
      const sub = path.join(dir, name, 'subagents');
      if (!fs.existsSync(sub) || !fs.statSync(sub).isDirectory()) continue;
      for (const f of fs.readdirSync(sub).filter((n) => /^agent-.*\.jsonl$/.test(n))) {
        const file = path.join(sub, f);
        let role; try { role = String(readJson(file.replace(/\.jsonl$/, '.meta.json')).agentType || '').split(':').pop(); } catch { continue; }
        if (role !== stage.role) continue;
        const r = readRecord(file, began, Date.now());
        if (r && (!best || r.first > best.first)) best = r;
      }
    }
  } catch (e) { return { unchecked: `the host's records could not be read: ${e.message}` }; }
  return best ? { chars: best.replyChars } : { unchecked: 'no record of this role falls inside this stage' };
}

/** One line of run state, so the orchestrator need not ask for it or remember it. */
// Whether this process is inside the host's sandbox. With the sandbox on, the host refuses a shell write to `.git/hooks/`.
// The error code is kept as found, not assumed. The pair tells a sandbox from a read-only disk: the canary must be refused
// and a write in the run folder accepted. Anything else, and anything the check cannot tell, counts as "unsandboxed".
function sandboxCheck() {
  const hooks = path.join(project, '.git', 'hooks'), canary = path.join(hooks, 'agent-factory-canary.txt');
  let isDir = false;
  try { isDir = fs.statSync(hooks).isDirectory(); } catch { /* told below */ }
  if (!isDir) return { state: 'unsandboxed', why: 'there is no .git/hooks folder here (a git worktree, or no repository), so the check cannot tell' };
  if (fs.existsSync(canary)) return { state: 'unsandboxed', why: 'a file named .git/hooks/agent-factory-canary.txt already exists, so the check cannot tell' };
  const tryWrite = (f) => {
    try { fs.writeFileSync(f, 'canary\n', { flag: 'wx' }); } catch (e) { return e.code || 'error'; }
    try { fs.rmSync(f); } catch { return 'written, and it could not be removed'; }
    return 'written';
  };
  const first = tryWrite(canary), pair = tryWrite(path.join(runsDir, `.canary-${process.pid}`));
  if (first.startsWith('written')) return { state: 'unsandboxed', canary: first, pair, why: 'a write to .git/hooks/ succeeded' };
  if (pair !== 'written') return { state: 'unsandboxed', canary: first, pair, why: `a write in the run folder was refused too (${pair}): a read-only disk, not a sandbox` };
  return { state: 'sandboxed', canary: first, pair, why: `a write to .git/hooks/ was refused (${first}) and a write in the run folder was accepted` };
}
// A run counts as sandboxed only when every stage began inside the sandbox. `start` may be typed in a terminal, outside it, so its check is kept apart.
const sandboxOf = (state) => { const s = state.sandbox || {}; return !s.begins ? 'not checked at a stage yet' : (s.unsandboxedAt || []).length ? `unsandboxed (at ${s.unsandboxedAt.join(', ')})` : 'sandboxed at every stage so far'; };

// Free text never travels on the command line (the hook allows only plain words there). The orchestrator writes it to a file
// in the run folder, and the script reads it once and removes it, so an old note cannot stand in for a new one.
function note(run, name, what) {
  const f = path.join(run.dir, 'notes', `${name}.md`), rel = `${path.relative(project, run.dir).split(path.sep).join('/')}/notes/${name}.md`;
  if (!fs.existsSync(f)) fail(`Write ${what} to ${rel} first, then run this command again.`, 64);
  const text = fs.readFileSync(f, 'utf8').trim().slice(0, 2000);
  if (text.length < 3) fail(`${rel} is empty. Write ${what} in it.`, 64);
  if (hasSecret(text)) fail(`${rel} holds what looks like a secret. Nothing was recorded. Rewrite it without the value.`);
  fs.rmSync(f);
  return text;
}
const git = (...a) => { const r = spawnSync('git', a, { cwd: project, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }); return { ok: r.status === 0, out: `${r.stdout || ''}`, err: `${r.stderr || ''}`.trim() }; };

function stateLine(run) {
  const by = (f) => cfg.stages.filter(f).map((s) => s.id).join(', ') || 'none';
  const gates = Object.keys(cfg.gates).map((g) => `${g} ${gateProblems(run, g).length ? 'not approved' : 'approved'}`).join(', ');
  return `State: done ${by((s) => run.state.stages[s.id]?.status === 'done')}; running ${by((s) => run.state.stages[s.id]?.status === 'running')}; left out ${by((s) => leftOut(run, s))}; not started ${by((s) => !run.state.stages[s.id] && !leftOut(run, s))}${gates ? `; gates: ${gates}` : ''}.`;
}

function beginStage(stageId) {
  const run = current(), stage = stageOf(stageId);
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
  // The role writes this stage's inbox file itself (D56): an earlier attempt's file, or its checked copy, must not stand in for this one.
  if (cfg.roleHandoffs && stage.writes && !run.state.solo) {
    fs.rmSync(path.join(run.dir, 'handoffs', `${stage.writes}.json`), { force: true });
    fs.rmSync(path.join(run.dir, 'inbox', `${stage.id}.json`), { force: true });
  }
  const kind = st.status === 'failed' ? `retry ${st.retries}` : st.status === 'done' || st.status === 'stale' ? `fix cycle ${st.fixCycles}` : 'first work';
  st.spans = [...(st.spans || []), { began: new Date().toISOString(), kind }];
  const now = snapshot(), lastFile = path.join(run.dir, 'snapshots', 'last.json');
  if (fs.existsSync(lastFile)) {
    const last = readJson(lastFile);
    const theirs = pathsOf(running);
    st.changedBefore = [...new Set([...Object.keys(last), ...Object.keys(now)])].filter((f) => last[f] !== now[f] && !theirs.some((re) => re.test(f))).sort();
    if (st.changedBefore.length) console.log(`Note: ${st.changedBefore.length} file(s) changed between stages, outside any role's stage: ${st.changedBefore.slice(0, 20).join(', ')}. Tell the user.`);
  }
  writeJson(path.join(run.dir, 'snapshots', `${stage.id}.json`), now);
  st.status = 'running';
  const sandbox = sandboxCheck(), sb = run.state.sandbox || (run.state.sandbox = { begins: 0, unsandboxedAt: [] });
  sb.begins++;
  if (sandbox.state !== 'sandboxed') sb.unsandboxedAt = [...new Set([...(sb.unsandboxedAt || []), stage.id])];
  st.sandbox = sandbox;
  st.ranWith = running.map((s) => s.id);
  for (const s of running) run.state.stages[s.id].ranWith = [...new Set([...(run.state.stages[s.id].ranWith || []), stage.id])];
  run.state.stages[stage.id] = st;
  save(run);
  const base = path.relative(project, run.dir).split(path.sep).join('/');
  console.log(`Stage ${stage.id} started for role ${stage.role}.`);
  if (sandbox.state !== 'sandboxed') console.log(`Sandbox: not found (${sandbox.why}). The pack's limits on this stage are the hook's and the run script's only.`);
  if (stale.length) console.log(`Out of date now, to be run again in order: ${stale.join(', ')}`);
  for (const r of stage.reads || []) console.log(fs.existsSync(path.join(run.dir, 'handoffs', `${r}.json`)) ? `Reads:  ${base}/handoffs/${r}.json` : `No handoff ${r}: the stage that writes it was left out of this run. Tell the role so.`);
  if (stage.writes) console.log(cfg.roleHandoffs && !run.state.solo ? `Writes: ${base}/inbox/${stage.id}.json (the role writes this stage inbox file; \`end\` checks it and copies it to handoffs/${stage.writes}.json)` : `Writes: ${base}/handoffs/${stage.writes}.json`);
  console.log(`Flags:  ${base}/flags/`);
}

function endStage(stageId) {
  const run = current(), stage = stageOf(stageId);
  const st = run.state.stages[stage.id];
  if (st?.status !== 'running') fail(`Stage ${stage.id} is not running.`);
  // The reply is measured, not refused (D64): by now the orchestrator has already read it, so a refusal would only add a role start.
  const read = cfg.replyLimit && !run.state.solo ? lastReply(stage, Date.parse((st.spans || []).at(-1)?.began ?? run.state.started)) : null;
  const said = read && (read.unchecked ? read : { chars: read.chars, limit: cfg.replyLimit, over: read.chars > cfg.replyLimit });
  const span = (st.spans || []).at(-1); if (span && !span.ended) span.ended = new Date().toISOString();
  const before = readJson(path.join(run.dir, 'snapshots', `${stage.id}.json`)), after = snapshot();
  writeJson(path.join(run.dir, 'snapshots', 'last.json'), after);
  const allowed = (own(cfg.roles, stage.role)?.writePaths || []).map(glob);
  // A file inside the write paths of a stage that ran at the same time belongs to that stage, and is checked when it ends.
  const mates = (st.ranWith || []).map(stageOf), theirs = pathsOf(mates);
  const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((f) => before[f] !== after[f] && (allowed.some((re) => re.test(f)) || !theirs.some((re) => re.test(f)))).sort();
  const outside = changed.filter((f) => !allowed.some((re) => re.test(f)));
  // D68: when a tool, not the role, wrote the file (a cache, a report, a build), the way out is the pack's ignored-paths list, and only the user changes it.
  const folder = (f) => (f.includes('/') ? `the folder \`${f.slice(0, f.lastIndexOf('/'))}/\`` : 'that file');
  const problems = outside.map((f) => `changed outside the role's write paths${mates.length ? ` and those of ${mates.map((m) => m.id).join(', ')}, which ran at the same time` : ''}: ${f}. If a tool writes ${folder(f)} (a cache, a report, build output), the fix is the pack's ignored-paths list, which only the user changes; no role and not the orchestrator adds to it`);
  const banned = cfg.forbiddenPaths.map(glob);
  problems.push(...changed.filter((f) => banned.some((re) => re.test(f))).map((f) => `changed a path that policy forbids: ${f}`));
  if (stage.writes) problems.push(...(cfg.roleHandoffs && !run.state.solo ? captureInbox(run, stage) : handoffProblems(run, stage.writes)));
  // D68: a handoff that has a `changed` field must list exactly the files the script measured for this stage. Nothing is taken on the role's word.
  if (stage.writes && (own(cfg.handoffs, stage.writes) || []).some((f) => f.name === 'changed' && f.type === 'string-list')) {
    let listed = null;
    try { listed = readJson(path.join(run.dir, 'handoffs', `${stage.writes}.json`)).changed; } catch { /* reported by the handoff check */ }
    if (Array.isArray(listed)) {
      const said = new Set(listed.map((x) => String(x).trim().replace(/^\.\//, '')));
      problems.push(...changed.filter((f) => !said.has(f)).map((f) => `the stage changed a file its handoff does not list under "changed": ${f}. If the role did not mean to change it (a formatter, a generator), put the file back; otherwise list it`));
      problems.push(...[...said].filter((f) => !changed.includes(f)).map((f) => `the handoff lists under "changed" a file this stage did not change: ${f}. List each path exactly, from the project root, and nothing else`));
    }
  }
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
  writeJson(path.join(run.dir, 'receipts', `${stage.id}.json`), { stage: stage.id, role: stage.role, changed, changedBefore: st.changedBefore || [], handoff: stage.writes ? artifactSha(run, `handoffs/${stage.writes}.json`) : null, retries: st.retries, fixCycles: st.fixCycles, ...(said ? { reply: said } : {}), ...(stage.verdict ? { verdict } : {}), ...(mates.length ? { ranWith: st.ranWith } : {}) });
  console.log(`Stage ${stage.id} passed its checks. ${changed.length} file(s) changed.`);
  if (said) console.log(said.unchecked ? `Reply length not checked: ${said.unchecked}.` : `Reply: ${said.chars} of ${cfg.replyLimit} characters${said.over ? ', over the limit. Recorded, not refused' : ''}.`);
  if (stage.verdict) console.log(verdict === 'pass' ? 'Verdict: pass.' : 'Verdict: fail. The stages after this one wait, and the run cannot be accepted, until it passes. Show the user the findings, begin again the stage of the role that did the work, then begin this stage again.');
  for (const s of cfg.stages) { const need = requiredAgain(run, s); if (need.length) console.log(`Stage ${s.id} was left out, but it is required now: ${need.slice(0, 20).join(', ')} changed.`); }
  if (stage.gateAfter) console.log(`Next: gate ${stage.gateAfter}. Show the user: ${cfg.gates[stage.gateAfter].shows}`);
}

const commands = {
  start(...rest) {
    const solo = rest.includes('--solo'), at = rest.indexOf('--models'), tier = at >= 0 ? rest[at + 1] : undefined;
    if (solo && !cfg.solo) fail('This pack has no solo mode. It runs only as an installed plugin.', 64);
    if (rest.length !== (solo ? 1 : 0) + (at >= 0 ? 2 : 0) || (at >= 0 && (!cfg.models || !['fable', 'opus', 'sonnet', 'haiku'].includes(tier)))) fail(`Usage: start${cfg.solo ? ' [--solo]' : ''}${cfg.models ? ' [--models <tier>]' : ''}`, 64);
    const mode = solo ? '--solo' : undefined;
    // A pack that commits works only in a repository the user made (D59). The script never creates one.
    if (cfg.commits && !fs.existsSync(path.join(project, '.git'))) fail('This folder is not a git repository, and this pack commits its work. Stop and tell the user; do not create a repository.');
    if (fs.existsSync(activeFile)) fail(`A run is already active (${fs.readFileSync(activeFile, 'utf8').trim()}). Finish it with accept, or stop it with abort.`);
    const id = `${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}-${crypto.randomBytes(3).toString('hex')}`;
    const dir = path.join(runsDir, id);
    for (const d of ['handoffs', ...(cfg.roleHandoffs ? ['inbox'] : []), 'approvals', 'receipts', 'flags', 'snapshots', 'log']) fs.mkdirSync(path.join(dir, d), { recursive: true });
    const sandbox = sandboxCheck();
    writeJson(path.join(dir, 'run.json'), { id, pack: cfg.pack, status: 'active', solo: mode === '--solo', started: new Date().toISOString(), stages: {}, sandbox: { start: sandbox, begins: 0, unsandboxedAt: [] } });
    fs.writeFileSync(activeFile, `${id}\n`);
    // The run folder is the pack's working record, not part of the project's history. It is left out of git through the
    // repository's own exclude file, which is not committed; the project's .gitignore is not touched.
    const info = path.join(project, '.git', 'info'), exclude = path.join(info, 'exclude');
    try {
      if (fs.statSync(path.join(project, '.git')).isDirectory()) {
        const have = fs.existsSync(exclude) ? fs.readFileSync(exclude, 'utf8') : '';
        if (!have.split('\n').some((l) => /^\/?\.agent-factory\/?$/.test(l.trim()))) { fs.mkdirSync(info, { recursive: true }); fs.writeFileSync(exclude, `${have}${have && !have.endsWith('\n') ? '\n' : ''}.agent-factory/\n`); }
      }
    } catch (e) { console.log(`Note: .agent-factory/ could not be added to .git/info/exclude (${e.code || e.message}), so it shows in \`git status\`. Do not add it to a commit.`); }
    console.log(`Sandbox at start: ${sandbox.state} (${sandbox.why}).`);
    console.log(`Run ${id} started.\nRun folder: ${path.relative(project, dir).split(path.sep).join('/')}\nStages: ${cfg.stages.map((s) => s.id).join(' -> ')}`);
    if (tier) commands.models(tier);
  },
  begin(...ids) {
    if (!ids.length) fail('Usage: begin <stage> [<stage> ...]', 64);
    ids.forEach((id) => stageOf(id));
    for (const id of ids) beginStage(id);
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
  approve(gateId, ...rest) {
    const run = current(), gate = own(cfg.gates, gateId) || fail(`Unknown gate "${gateId ?? ''}".`, 64);
    const by = (rest[0] === '--by' ? rest.slice(1).join(' ') : '').trim();
    if (!/^[\p{L}\p{N} ._@-]{1,80}$/u.test(by)) fail('Give the approver\'s name: approve <gate> --by <name>', 64);
    const now = approved(run, gateId);
    if (gate.artifact && !now.file) fail(`Nothing to approve: ${gate.artifact} does not exist in the run folder.`);
    const file = path.join(run.dir, 'approvals', `${gateId}.json`);
    const rec = fs.existsSync(file) ? readJson(file) : { gate: gateId, approvals: [] };
    if (!Array.isArray(rec.approvals)) fail(`The approval file for ${gateId} is damaged.`);
    rec.approvals.push({ by, sha: now.file, work: now.work, time: new Date().toISOString() });
    writeJson(file, rec);
    const left = gateProblems(run, gateId);
    console.log(left.length ? `Recorded. Still needed: ${left.join('; ')}` : `Gate ${gateId} is approved.`);
  },
  gate(gateId) {
    const p = gateProblems(current(), gateId);
    if (p.length) fail(p.join('\n'));
    console.log(`Gate ${gateId} is approved.`);
  },
  skip(...args) {
    // One call may leave out several stages, when one agreement and one reason cover them all. Nothing is recorded unless every one may be left out.
    const run = current(), cut = args.indexOf('--by'), rest = cut >= 0 ? args.slice(cut) : [], at = rest.indexOf('--why');
    const by = (at > 1 ? rest.slice(1, at) : at < 0 ? rest.slice(1) : []).join(' ').trim(), typed = (at > 0 ? rest.slice(at + 1).join(' ') : '').trim().slice(0, 2000);
    if (cut < 1 || !/^[\p{L}\p{N} ._@-]{1,80}$/u.test(by) || (at >= 0 && typed.length < 3)) fail('Give who agreed: skip <stage> [<stage> ...] --by <name>. The reason is read from notes/skip.md in the run folder, or from --why <reason> in a terminal.', 64);
    const stages = [...new Set(args.slice(0, cut))].map(stageOf);
    for (const stage of stages) {
      if (!stage.optional) fail(`Stage ${stage.id} is required in every run. It cannot be left out. Nothing was recorded.`);
      if (run.state.stages[stage.id]) fail(`Stage ${stage.id} has already been started, so it cannot be left out. Nothing was recorded.`);
    }
    const why = at >= 0 ? typed : note(run, 'skip', 'the reason, in a sentence or two,');
    for (const stage of stages) {
      run.state.skipped = { ...(run.state.skipped || {}), [stage.id]: { by, why, time: new Date().toISOString() } };
      console.log(`Stage ${stage.id} is left out of this run (agreed by ${by}).${(stage.triggers || []).length ? ` It is required again if a changed file matches: ${stage.triggers.join(', ')}` : ''}`);
    }
    save(run);
  },
  flag(stageId, ...words) {
    const run = current(), stage = stageOf(stageId), text = words.length ? words.join(' ').slice(0, 2000) : note(run, `flag-${stage.id}`, 'what needs review');
    const n = fs.readdirSync(path.join(run.dir, 'flags')).length + 1;
    writeJson(path.join(run.dir, 'flags', `${stage.id}.${n}.json`), { stage: stage.id, text });
    console.log('Flag recorded. Stop and tell the user.');
  },
  commit(...rest) {
    // No arguments: the message is a file, so that commas, quotes and line breaks never meet the hook's command-line rule.
    if (rest.length) fail('Usage: commit (no arguments). The message is read from commit-msg.md in the run folder.', 64);
    if (!cfg.commit) fail('This pack does not commit.', 64);
    const run = current(), after = cfg.commit.after, st = run.state.stages[after], rf = path.join(run.dir, 'receipts', `${after}.json`);
    const base = path.relative(project, run.dir).split(path.sep).join('/');
    if (!(st?.status === 'done' && st.verdict === 'pass' && fs.existsSync(rf) && readJson(rf).verdict === 'pass')) fail(`No commit: stage ${after} has not passed, or it has no receipt. Finish that stage first.`);
    const broken = auditProblems(run);
    if (broken.length) fail(`No commit: the run's log does not check out.\n- ${broken.join('\n- ')}`);
    const branch = git('branch', '--show-current').out.trim();
    if (!branch) fail('No commit: the current branch could not be read.');
    if (cfg.commit.protectedBranches.includes(branch)) fail(`No commit on "${branch}". Work on a branch made for the task.`);
    if (cfg.commit.branchPattern && !new RegExp(cfg.commit.branchPattern).test(branch)) fail(`No commit on "${branch}": a task branch here is named ${cfg.commit.branchHint || cfg.commit.branchPattern}. Rename it with \`git branch -m <name>\` and run this again.`);
    const msgFile = path.join(run.dir, 'commit-msg.md');
    if (!fs.existsSync(msgFile)) fail(`Write the commit message to ${base}/commit-msg.md first, then run this command again.`);
    const message = fs.readFileSync(msgFile, 'utf8');
    if (message.trim().length < 3 || message.length > 20000) fail(`${base}/commit-msg.md is empty or too long. Say what changed and why.`);
    const badLine = message.split('\n').findIndex((l) => hasSecret(l));
    if (badLine >= 0) fail(`No commit: line ${badLine + 1} of the commit message holds what looks like a secret. Rewrite it without the value.`);
    // Exactly the files the stages of this run changed, as their receipts list them. A file that was changed and then removed is staged as a deletion.
    const listed = new Set();
    for (const s of cfg.stages) { const f = path.join(run.dir, 'receipts', `${s.id}.json`); if (run.state.stages[s.id]?.status === 'done' && fs.existsSync(f)) (readJson(f).changed || []).forEach((x) => listed.add(x)); }
    const files = [...listed].filter((f) => fs.existsSync(path.join(project, f)) || git('ls-files', '--error-unmatch', '--', f).ok).sort();
    if (!files.length) fail('No commit: the stages of this run changed no file.');
    const secretFile = files.filter((f) => (cfg.secretPaths || []).some((p) => new RegExp(p, 'i').test(` ${f}`)));
    if (secretFile.length) fail(`No commit: a secret file is among the files this run changed: ${secretFile.join(', ')}. Nothing was staged.`);
    const add = git('add', '-A', '--', ...files);
    if (!add.ok) fail(`No commit: git could not stage the files. ${add.err}`);
    // The added lines of the staged change, read for a secret before anything is committed. The value itself is never printed.
    const found = [];
    let file = '', line = 0;
    for (const l of git('diff', '--cached', '--no-color', '--no-ext-diff', '-U0', '--', ...files).out.split('\n')) {
      if (l.startsWith('+++ ')) { file = l.slice(4).replace(/^b\//, ''); continue; }
      const h = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(l);
      if (h) { line = Number(h[1]); continue; }
      if (!l.startsWith('+')) continue;
      if (hasSecret(l.slice(1))) found.push(`${file}:${line}`);
      line++;
    }
    if (found.length) {
      git('reset', '-q', '--', ...files);
      fail(`No commit: an added line holds what looks like a secret, at ${found.slice(0, 20).join(', ')}. The files were unstaged and nothing was committed. Detected by pattern, so a secret in another form is not seen.`);
    }
    if (git('diff', '--cached', '--quiet', '--', ...files).ok) fail('No commit: the files this run changed are the same as in the last commit.');
    const made = git('commit', '-q', '-F', msgFile, '--only', '--', ...files);
    if (!made.ok) { git('reset', '-q', '--', ...files); fail(`The commit failed, and the files were unstaged. ${made.err || made.out.trim()}\nIf no identity is set, stop and tell the user: git settings are theirs.`); }
    const sha = git('rev-parse', 'HEAD').out.trim();
    run.state.commit = { sha, files, branch, time: new Date().toISOString() }; save(run);
    console.log(`Committed ${files.length} file(s) on ${branch} as ${sha.slice(0, 12)}. Nothing was pushed.`);
  },
  accept(...rest) {
    const run = current(), problems = [];
    // D68: only the user allows a file changed outside every stage, from a terminal. The hook refuses this option to the main session.
    const allowNow = rest.flatMap((a, i) => (a === '--allow' && rest[i + 1] ? [rest[i + 1].replace(/^\.\//, '')] : []));
    if (rest.includes('--allow') && !allowNow.length) fail('Name the file: accept --allow <file> [--allow <file> ...]', 64);
    if (allowNow.length) { run.state.allowed = [...new Set([...(run.state.allowed || []), ...allowNow])].sort(); save(run); }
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
    const last = path.join(run.dir, 'snapshots', 'last.json');
    if (fs.existsSync(last)) { const a = readJson(last), b = snapshot(); between.push(...[...new Set([...Object.keys(a), ...Object.keys(b)])].filter((f) => a[f] !== b[f])); }
    const allowed = new Set(run.state.allowed || []), script = path.relative(project, fileURLToPath(import.meta.url)).split(path.sep).join('/');
    const loose = [...new Set(between)].filter((f) => !allowed.has(f)).sort();
    problems.push(...loose.map((f) => `changed outside any stage: ${f}. No role's stage owns this change. Show the user \`git diff -- ${f}\` and this command; only the user runs it, in a terminal: node ${script} accept --allow ${f}`));
    problems.push(...auditProblems(run));
    if (problems.length) fail(`The run cannot be accepted:\n- ${problems.join('\n- ')}`);
    run.state.status = 'accepted'; run.state.finished = new Date().toISOString(); save(run);
    fs.rmSync(activeFile);
    const together = overlaps(run);
    if (cfg.stages.some((s) => s.group)) console.log(together.length ? `Ran at the same time: ${together.join('; ')}` : 'No stages ran at the same time in this run. Do not tell the user that any did.');
    if (out.length) console.log(`Left out of this run: ${out.join('; ')}`);
    if (allowed.size) console.log(`Changed outside any stage and allowed by the user: ${[...allowed].join(', ')}. Name each in your summary.`);
    console.log(run.state.solo
      ? `Run ${run.id} accepted in solo mode: every stage that ran has a receipt, every verdict is pass and every gate is approved. No policy hook or separate role agent was used, so nothing was enforced.`
      : `Run ${run.id} accepted: every stage that ran has a receipt, every verdict is pass, every gate is approved, and the log is intact.`);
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
    const dir = given ? path.resolve(given) : recordsDir();
    const out = { run: run.id, takenAt: new Date().toISOString(), rows: [], total: null, allowedFiles: run.state.allowed || [] };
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
    console.log(`  sandbox: ${sandboxOf(run.state)}`);
    for (const s of cfg.stages) {
      const st = run.state.stages[s.id];
      console.log(`  ${s.id} (${s.role}): ${leftOut(run, s) ? `left out (${skipOf(run, s.id).why})` : requiredAgain(run, s).length ? 'left out, but required now by changed files' : st?.status || 'not started'}${st?.verdict ? `, verdict ${st.verdict}` : ''}${st?.ranWith?.length ? `, at the same time as ${st.ranWith.join(', ')}` : ''}`);
    }
  },
};

const [command, ...args] = process.argv.slice(2);
if (!command || !Object.hasOwn(commands, command)) fail(`Usage: run.mjs <${Object.keys(commands).join(' | ')}> [arguments]`, 64);
try { commands[command](...args); } catch (e) { fail(`The run record could not be read or written: ${e.message}`); }
