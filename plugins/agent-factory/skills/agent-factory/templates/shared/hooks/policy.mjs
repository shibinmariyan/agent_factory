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
const TIERS = ['fable', 'opus', 'sonnet', 'haiku'];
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

// A git command that records a commit: commit, merge, cherry-pick, revert or am, after any of git's own options.
// A git call that sets a setting or an identity: `git config` that is not a plain read, `git -c`, or an identity variable.
const GIT_SETS = /(^|[\s;&|(])git(\s+(-C\s+\S+|--?[A-Za-z][\w-]*(=\S+)?))*\s+config(?=\s|$)(?![^;&|]*\s(--get(-all|-regexp)?|--list|-l)(\s|$))|(^|[\s;&|(])git(\s+-C\s+\S+)*\s+-c(\s|$)|GIT_(AUTHOR|COMMITTER)_(NAME|EMAIL)=/;
const COMMITS = /(^|[\s;&|(])git(\s+(-[Cc]\s+\S+|--?[A-Za-z][\w-]*(=\S+)?))*\s+(commit|merge|cherry-pick|revert|am)(\s|$)/;

/** Decides one call. Pure: no file access. `run` is the active run id or null. `state` is the run's record and the current branch, read by the caller when the pack limits commits. Returns { decision, reason, categories, caller } or null to pass. */
export function decide(policy, input, projectDir, run, real = (p) => p, state = null) {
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
    const helperId = String(args.subagent_type || '').startsWith(`${policy.pack}:`) ? String(args.subagent_type).slice(policy.pack.length + 1) : '';
    const helper = policy.helpers?.[helperId];
    if (helper) {
      const asked = TIERS.find((t) => String(args.model || '').toLowerCase().includes(t));
      if (asked !== helper.model) return deny(`Start helper "${helperId}" with its fixed model tier ${helper.model}.`);
      if ((state?.helperCalls?.[helperId] || 0) >= helper.maxCallsPerRun) return deny(`Helper "${helperId}" has reached its limit of ${helper.maxCallsPerRun} calls in this run.`);
      return { decision: 'pass', reason: '', categories: [], caller, targetHelper: helperId };
    }
    // Model levels (D55): during a run, a role of this pack starts only on the tier the run script worked out for it.
    const target = String(args.subagent_type || '');
    if (policy.models && run && target.startsWith(`${policy.pack}:`)) {
      const role = target.slice(policy.pack.length + 1), table = state?.models;
      if (!table) return deny('No model table for this run. Run the run script\'s `models` command with your own tier first, then start the role.');
      const want = Object.hasOwn(table, role) ? table[role] : null;
      if (!TIERS.includes(want)) return deny(`The model table of this run has no tier for "${role}".`);
      const asked = TIERS.find((t) => String(args.model || '').toLowerCase().includes(t));
      if (!asked) return deny(`Start "${role}" with \`model\` set to \`${want}\`, the tier the run's model table gives it. A role is never started without one.`);
      if (asked !== want) return deny(`Start "${role}" with \`model\` set to \`${want}\`, the tier the run's model table gives it, not \`${asked}\`.`);
    }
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
      // A role writes only its active stage's inbox file. The runner validates and copies it into handoffs/.
      const m = policy.handoffs && run ? /^([A-Za-z0-9-]+)\/inbox\/([A-Za-z0-9-]+)(?:-\d+)?\.json$/.exec(r.slice(runBase.length)) : null;
      const owners = m && m[1] === run ? [[m[2], policy.handoffs[m[2]]]].filter(([, h]) => h) : [];
      if (caller !== 'orchestrator') {
        if (!owners.some(([stage, h]) => h.role === caller && state?.stages?.[stage]?.status === 'running')) return deny('A role writes only its own stage-scoped inbox JSON while that stage is running.');
        if (tool !== 'Write') return deny('Write the stage inbox JSON as one whole file with the Write tool.');
        return { decision: 'pass', reason: '', categories: ['handoff'], caller };
      }
      if (/\/(inbox|handoffs|approvals|receipts|log|snapshots)\/|\/run\.json$|\/ACTIVE$/.test(`/${r.slice(runBase.length)}`)) return deny('Inbox, handoffs, approvals, receipts, snapshots and the log are written only by the active role or the pack scripts.');
    } else if (who.writePaths && !activeWritePaths(state, caller, who).some((g) => globToRegExp(g).test(r))) {
      return deny(`${r} is outside this role's write paths (${who.writePaths.join(', ') || 'none: the role is read-only'}).`);
    }
    if (any(policy.secretPaths, ` ${r}`)) cats.add('secret-access');
  } else if (tool === 'Bash') {
    const plain = String(args.command ?? '').replace(/["'\\]/g, '');
    if (who.bashAllowlist?.length) {
      const match = /^engram\s+(summary|query|path|explain)(?:\s+[\p{L}\p{N}_.:/@+-]+)*$/u.exec(plain.trim());
      const allowed = match && who.bashAllowlist.includes(`engram-${match[1]}`) && !/[;&|<>$`()\n\r]/.test(String(args.command ?? ''));
      if (!allowed) return deny('This role may run only its declared plain, read-only Engram query commands.');
      return { decision: 'pass', reason: '', categories: ['read'], caller };
    }
    const c = makeClassifier(policy)(args.command ?? '');
    c.categories.forEach((k) => cats.add(k));
    const touchesRun = /run\.mjs|\.agent-factory|(^|[\s/])(approvals|receipts|snapshots)(\/|\s|$)|audit\.jsonl|run\.json|(^|[\s/])ACTIVE(\s|$)/.test(plain);
    if (touchesRun && caller !== 'orchestrator') return deny('A role does not run the pack\'s run script or touch the run folder through the shell.');
    const ignoredHit = (policy.ignoredPaths || []).some((g) => {
      const folder = g.replace(/^\*\*\//, '').replace(/\/\*\*$/, '');
      return folder && (plain.includes(folder) || (g.startsWith('**/') && new RegExp(`(?:^|/)${folder}(?:/|\\s|$)`).test(plain)));
    });
    if (ignoredHit && caller !== 'orchestrator') return deny('A role may not use shell commands to access a generated or ignored output folder.');
    // The orchestrator may run the run script, as one plain command and nothing else.
    if (touchesRun && !/^\s*node\s+[^\s;|&<>$`()]*run\.mjs(\s+[\p{L}\p{N}._@:-]+)*\s*$/u.test(plain)) return deny('The run folder is changed only by the pack\'s run script, called as one plain command.');
    if (policy.commit && GIT_SETS.test(plain)) return deny('Git settings and the commit identity are the user\'s. Do not set or pass them. If a commit fails because no identity is set, stop and tell the user.');
    if (policy.commit && COMMITS.test(plain)) {
      const st = state?.stages?.[policy.commit.after];
      if (!(st && st.status === 'done' && st.verdict === 'pass')) return deny(`No commit until stage "${policy.commit.after}" of a run has passed. Finish that stage first.`);
      if (!state.branch) return deny('No commit: the current branch could not be read.');
      if (policy.commit.protectedBranches.includes(state.branch)) return deny(`No commit on "${state.branch}". Work on a branch made for the task.`);
      if (policy.commit.branchPattern && !new RegExp(policy.commit.branchPattern).test(state.branch)) return deny(`No commit on "${state.branch}": a task branch here is named ${policy.commit.branchHint || policy.commit.branchPattern}. Rename it with \`git branch -m <name>\` and commit again.`);
    }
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

function activeWritePaths(state, caller, who) {
  const active = Object.entries(state?.stages || {}).filter(([, s]) => s?.status === 'running');
  const scoped = active.flatMap(([id]) => {
    const stage = (state?.stageDefs || []).find((s) => s.id === id);
    if (stage?.role !== caller) return [];
    return state.stages[id]?.sections?.length ? state.stages[id].sections : stage.writePaths?.length ? stage.writePaths : [];
  });
  return scoped.length ? scoped : (who.writePaths || []);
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

/** The branch that HEAD names, or null when it names none or cannot be read. Follows a worktree's `.git` file. */
function branchOf(projectDir) {
  try {
    let dir = path.join(projectDir, '.git');
    if (fs.statSync(dir).isFile()) dir = path.resolve(projectDir, /^gitdir: (.+)$/m.exec(fs.readFileSync(dir, 'utf8'))[1].trim());
    const m = /^ref: refs\/heads\/(.+)$/m.exec(fs.readFileSync(path.join(dir, 'HEAD'), 'utf8'));
    return m ? m[1].trim() : null;
  } catch { return null; }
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
    let state = null;
    if ((policy.commit || policy.handoffs) && run) {
      // A run record that cannot be read blocks the call, like any other failure here.
      state = { stages: JSON.parse(fs.readFileSync(path.join(runsDir, run, 'run.json'), 'utf8')).stages || {}, stageDefs: policy.stages || [], ...(policy.commit ? { branch: branchOf(projectDir) } : {}) };
    }
    if (policy.models && run) {
      // The table the run script wrote. Missing is not an error here: the decision says to run `models` first. A file that is there and cannot be read blocks.
      let models = null;
      try { models = JSON.parse(fs.readFileSync(path.join(runsDir, run, 'models.json'), 'utf8')).roles || null; } catch (e) { if (e.code !== 'ENOENT') throw e; }
      state = { ...(state || {}), models };
    }
    if (policy.helpers && run) {
      const file = path.join(runsDir, run, 'log', 'audit.jsonl');
      const calls = {};
      if (fs.existsSync(file)) for (const line of fs.readFileSync(file, 'utf8').split('\n').filter(Boolean)) {
        try { const row = JSON.parse(line); if (row.decision === 'pass' && row.targetHelper) calls[row.targetHelper] = (calls[row.targetHelper] || 0) + 1; } catch { throw new Error('the helper call audit is damaged'); }
      }
      state = { ...(state || {}), helperCalls: calls };
    }
    const d = decide(policy, input, fs.realpathSync(projectDir), run, realParent, state);
    if (!d) return;
    if (run) {
      audit(path.join(runsDir, run), {
        time: new Date().toISOString(), caller: d.caller, tool: input.tool_name, categories: d.categories, decision: d.decision,
        input: crypto.createHash('sha256').update(JSON.stringify(input.tool_input ?? null)).digest('hex'), ...(d.targetHelper ? { targetHelper: d.targetHelper } : {}),
      });
    }
    if (d.decision !== 'pass') say(d.decision, d.reason);
  } catch (e) {
    say('deny', `The policy hook failed, so it blocks the call: ${e.message}`);
  }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main();
