#!/usr/bin/env node
// This pack's policy hook. The host runs it before every tool call and gives it the call as JSON on standard input.
// It decides from hooks/policy.json, which was generated from the pack's spec. It never runs the call itself.
// Limits: shell commands are matched against patterns, so an obfuscated command can avoid the match.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeClassifier } from './classify.mjs';

const READ_TOOLS = new Set(['Read', 'Glob', 'Grep', 'LS', 'NotebookRead']);
const EDIT_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
const SPAWN_TOOLS = new Set(['Agent', 'Task']);
const ORDER = ['allowed', 'gated', 'forbidden'];

const say = (decision, reason) => {
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: decision, permissionDecisionReason: reason } }));
};

export function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') { i++; if (glob[i + 1] === '/') { re += '(?:.*/)?'; i++; } else re += '.*'; }
    else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

/** Decides one call. Pure: no file access. `run` is the active run id or null. Returns { decision, reason, categories, caller } or null to pass. */
export function decide(policy, input, projectDir, run, real = (p) => p) {
  const tool = String(input.tool_name || '');
  const args = input.tool_input || {};
  const type = input.agent_type;
  let caller;
  if (type === undefined || type === null || type === '') {
    if (!run) return null; // the user's own session, with no run of this pack going on
    caller = 'orchestrator';
  } else if (String(type).startsWith(`${policy.pack}:`)) {
    caller = String(type).slice(policy.pack.length + 1);
  } else if (run) caller = 'orchestrator'; // some other agent, started while a run of this pack is active: the orchestrator's limits apply
  else return null; // another plugin's agent, and no run of this pack
  const who = policy.callers[caller];
  if (!who) return { decision: 'deny', reason: `"${caller}" is not a role of ${policy.pack}.`, categories: [], caller };

  const cats = new Set();
  const deny = (reason) => ({ decision: 'deny', reason, categories: [...cats].sort(), caller });
  const rel = (p) => path.relative(projectDir, real(path.resolve(projectDir, String(p)))).split(path.sep).join('/');
  const any = (list, s) => list.some((p) => new RegExp(p, 'i').test(s));
  const runBase = `.agent-factory/runs/${policy.pack}/`;

  if (SPAWN_TOOLS.has(tool)) {
    if (caller !== 'orchestrator') return deny('A role may not start another agent.');
    return null;
  }
  if (READ_TOOLS.has(tool)) {
    cats.add('read');
    const p = args.file_path ?? args.path ?? args.notebook_path ?? '';
    if (p && any(policy.secretPaths, ` ${rel(p)}`)) cats.add('secret-access');
  } else if (EDIT_TOOLS.has(tool)) {
    cats.add('local-write');
    const r = rel(args.file_path ?? args.notebook_path ?? '');
    if (!r || r.startsWith('..')) cats.add('delete-outside-scope');
    else if (any(policy.protectedPaths, r)) cats.add('privilege-change');
    else if (policy.forbiddenPaths.some((g) => globToRegExp(g).test(r))) return deny(`${r} is under a path your organisation's policy forbids changing.`);
    else if (r.startsWith(runBase)) {
      if (caller !== 'orchestrator') return deny('A role does not write in the run folder. It returns its result, and the orchestrator saves it.');
      if (/\/(approvals|receipts|log|snapshots)\/|\/run\.json$|\/ACTIVE$/.test(`/${r.slice(runBase.length)}`)) return deny('Approvals, receipts, snapshots and the log are written only by the pack\'s scripts.');
    } else if (who.writePaths && !who.writePaths.some((g) => globToRegExp(g).test(r))) {
      return deny(`${r} is outside this role's write paths (${who.writePaths.join(', ') || 'none: the role is read-only'}).`);
    }
    if (any(policy.secretPaths, ` ${r}`)) cats.add('secret-access');
  } else if (tool === 'Bash') {
    const c = makeClassifier(policy)(args.command ?? '');
    c.categories.forEach((k) => cats.add(k));
    const plain = String(args.command ?? '').replace(/["'\\]/g, '');
    const touchesRun = /run\.mjs|\.agent-factory|(^|[\s/])(approvals|receipts|snapshots)(\/|\s|$)|audit\.jsonl|run\.json|(^|[\s/])ACTIVE(\s|$)/.test(plain);
    if (touchesRun && caller !== 'orchestrator') return deny('A role does not run the pack\'s run script or touch the run folder through the shell.');
    // The orchestrator may run the run script, as one plain command and nothing else.
    if (touchesRun && !/^\s*node\s+[^\s;|&<>$`()]*run\.mjs(\s+[\p{L}\p{N}._@:-]+)*\s*$/u.test(plain)) return deny('The run folder is changed only by the pack\'s run script, called as one plain command.');
    if (c.opaque) return finish('gated', 'The command hides what it runs (inline code, a nested shell, or an option that starts another program).');
  } else if (Object.hasOwn(policy.tools, tool)) {
    const t = policy.tools[tool];
    cats.add(t.category);
    if (t.domains.length && typeof args.url === 'string') {
      let host = '';
      try { host = new URL(args.url).hostname; } catch { /* denied below */ }
      if (!t.domains.some((d) => host === d || host.endsWith(`.${d}`))) return deny(`${host || 'that address'} is not among the domains declared for ${tool}.`);
    }
  } else if (tool === 'WebFetch' || tool === 'WebSearch' || tool.startsWith('mcp__')) {
    if (caller !== 'orchestrator') return deny(`${tool} is not a declared tool of this pack.`);
    cats.add('network');
  } else return null;

  return finish('allowed', '');

  function finish(floor, why) {
    let level = floor, worst = '';
    for (const c of cats) {
      const l = who.levels[c] ?? 'forbidden';
      if (ORDER.indexOf(l) > ORDER.indexOf(level)) { level = l; worst = c; }
    }
    const categories = [...cats].sort();
    if (level === 'forbidden') return { decision: 'deny', reason: `${policy.pack} forbids "${worst}" for ${caller}.`, categories, caller };
    if (level === 'gated') return { decision: 'ask', reason: worst ? `${policy.pack}: "${worst}" needs your approval (${caller}).` : `${policy.pack}: ${why}`, categories, caller };
    return { decision: 'pass', reason: '', categories, caller };
  }
}

/** Appends one hash-chained entry to the run's audit log. Takes a lock folder; throws if it cannot. */
export function audit(runDir, entry) {
  const logDir = path.join(runDir, 'log');
  fs.mkdirSync(logDir, { recursive: true });
  const lock = path.join(logDir, '.lock');
  const until = Date.now() + 2000;
  for (;;) {
    try { fs.mkdirSync(lock); break; } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      try { if (Date.now() - fs.statSync(lock).mtimeMs > 10000) { fs.rmdirSync(lock); continue; } } catch { continue; } // a lock left by a call that died
      if (Date.now() > until) throw new Error('the audit log is locked');
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    }
  }
  try {
    const file = path.join(logDir, 'audit.jsonl');
    const lines = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean) : [];
    const prev = lines.length ? JSON.parse(lines.at(-1)).hash : '';
    const body = { n: lines.length + 1, ...entry, prev };
    const hash = crypto.createHash('sha256').update(JSON.stringify(body)).digest('hex');
    fs.appendFileSync(file, `${JSON.stringify({ ...body, hash })}\n`);
  } finally { fs.rmdirSync(lock); }
}

/** Resolves symbolic links in the deepest part of a path that exists, so a link cannot point a write somewhere else. */
function realParent(p) {
  let cur = p;
  const tail = [];
  for (;;) {
    try { return path.join(fs.realpathSync(cur), ...tail); } catch {
      const up = path.dirname(cur);
      if (up === cur) return p;
      tail.unshift(path.basename(cur)); cur = up;
    }
  }
}

function main() {
  let input, policy;
  try {
    input = JSON.parse(fs.readFileSync(0, 'utf8'));
    policy = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'policy.json'), 'utf8'));
    if (!input || typeof input !== 'object' || typeof input.tool_name !== 'string') throw new Error('no tool name');
  } catch (e) {
    say('deny', `The policy hook could not read its input or its policy, so it blocks the call: ${e.message}`);
    return;
  }
  try {
    const projectDir = process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
    const runsDir = path.join(projectDir, '.agent-factory', 'runs', policy.pack);
    let run = null;
    try { run = fs.readFileSync(path.join(runsDir, 'ACTIVE'), 'utf8').trim() || null; } catch (e) { if (e.code !== 'ENOENT') throw e; }
    if (run && !/^[A-Za-z0-9-]+$/.test(run)) throw new Error('bad run id');
    const d = decide(policy, input, fs.realpathSync(projectDir), run, realParent);
    if (!d) return;
    if (run) {
      audit(path.join(runsDir, run), {
        time: new Date().toISOString(), caller: d.caller, tool: input.tool_name, categories: d.categories, decision: d.decision,
        input: crypto.createHash('sha256').update(JSON.stringify(input.tool_input ?? null)).digest('hex'),
      });
    }
    if (d.decision !== 'pass') say(d.decision, d.reason);
  } catch (e) {
    say('deny', `The policy hook failed, so it blocks the call: ${e.message}`);
  }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main();
