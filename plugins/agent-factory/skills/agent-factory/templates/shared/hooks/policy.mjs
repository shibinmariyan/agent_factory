#!/usr/bin/env node
// This pack's policy hook. The host runs it before every tool call and gives it the call as JSON on standard input.
// It decides from hooks/policy.json, which was generated from the pack's spec. It never runs the call itself.
// Limits: shell commands are matched against patterns, so an obfuscated command can avoid the match.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeClassifier, segments, normalise, pathWords, couldBe, hasSubstitution, writeTargets } from './classify.mjs';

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
// The user's instruction files. Any member may read them; none may change, move or delete them (D61).
const CLAUDE_FILE = /(^|[\s/=>:])CLAUDE(\.local)?\.md(\s|$)/i;
const READS_ONLY = /^(cat|head|tail|grep|egrep|fgrep|rg|wc|ls|stat|file|diff|cmp|less|more|git (log|show|diff|status|blame))(\s|$)/;
const CLAUDE_DIR = /(^|\/)\.claude(\/|$)/;
// During a run the main session's shell is a short list (D67): reading, and the git commands the stages name. The run script is checked apart.
const MAIN_SHELL = /^(cat|head|tail|grep|egrep|fgrep|rg|wc|ls|stat|file|diff|cmp|pwd|cd|which|command -v|node (--version|-v)|git (status|diff|log|show|blame|rev-parse|ls-files|add|commit|worktree list|config (--get|--list|-l)|branch --show-current|branch -m \S+|switch -c \S+|checkout -b \S+))(\s|$)/;
const REDIRECT = /(^|[^0-9&])>(?!&)|[0-9]>(?!&[0-9]|\s*\/dev\/null)|<\(|\btee\b/;
const MAIN_EDIT = 'During a run the main session changes no file with a file tool, except `plan.md`, `decisions.md`, `commit-msg.md` and the notes the run script reads (`notes/skip.md`, `notes/flag-<stage>.md`) in the run folder. A change to a project file goes to the role that owns it.';
const STAGES = /(^|[\s;&|(])git(\s+(-[Cc]\s+\S+|--?[A-Za-z][\w-]*(=\S+)?))*\s+(add|stage)(\s|$)/;
const COMMITS = /(^|[\s;&|(])git(\s+(-[Cc]\s+\S+|--?[A-Za-z][\w-]*(=\S+)?))*\s+(commit|merge|cherry-pick|revert|am)(\s|$)/;

/** Decides one call. Pure: no file access. `run` is the active run id or null. `state` is the run's record and the current branch, read by the caller when the pack limits commits. Returns { decision, reason, categories, caller } or null to pass. */
export function decide(policy, input, projectDir, run, real = (p) => p, state = null, packRoots = []) {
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
  const inPack = (abs) => packRoots.some((root) => root.startsWith('/') && (abs === root || abs.startsWith(`${root}/`)));
  // A `.claude` folder, in the project or anywhere else (D61). The pack's own installed files are the one exception, for reading.
  const claudeDir = (p, forRead) => {
    const abs = real(path.resolve(projectDir, String(p))), r = rel(p);
    return r && !r.startsWith('..') ? CLAUDE_DIR.test(r) : CLAUDE_DIR.test(abs.split(path.sep).join('/')) && !(forRead && inPack(abs));
  };

  if (SPAWN_TOOLS.has(tool)) {
    if (caller !== 'orchestrator') return deny('A role may not start another agent.');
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
    if (p && claudeDir(p, true)) cats.add('secret-access');
    // A search limited to secret files by its file pattern reads them as surely as opening one.
    const glob = tool === 'Grep' && typeof args.glob === 'string' ? args.glob : '';
    if (glob && [glob.replace(/[*?]/g, ''), glob.replace(/[*?]+/g, 'x')].some((g) => any(policy.secretPaths, ` ${g}`))) cats.add('secret-access');
  } else if (EDIT_TOOLS.has(tool)) {
    cats.add('local-write');
    const r = rel(args.file_path ?? args.notebook_path ?? '');
    // The main session changes no file during a run (D67). Its own notes in the run folder are the exception, checked below.
    if (caller === 'orchestrator' && run && !r.startsWith(runBase)) return deny(MAIN_EDIT);
    if (!r || r.startsWith('..')) {
      cats.add('delete-outside-scope');
      if (r && (claudeDir(args.file_path ?? args.notebook_path, false) || any(policy.protectedPaths, r))) cats.add('privilege-change');
    }
    else if (any(policy.protectedPaths, r)) cats.add('privilege-change');
    else if (policy.forbiddenPaths.some((g) => globToRegExp(g).test(r))) return deny(`${r} is under a path your organisation's policy forbids changing.`);
    else if (r.startsWith(runBase)) {
      // Role-written handoffs (D56, D60): a role writes one file here, the inbox file of its own stage, while that stage is running in the active run.
      // The run script checks that file and copies it into handoffs/. Nobody writes handoffs/ through an edit tool in such a pack.
      const inside = `/${r.slice(runBase.length)}`;
      const m = policy.handoffs && run ? /^\/([A-Za-z0-9-]+)\/inbox\/([A-Za-z0-9-]+)\.json$/.exec(inside) : null;
      const h = m && m[1] === run && Object.hasOwn(policy.handoffs, m[2]) ? policy.handoffs[m[2]] : null;
      if (caller !== 'orchestrator') {
        if (!policy.handoffs) return deny('A role does not write in the run folder. It returns its result, and the orchestrator saves it.');
        if (!(h && h.role === caller && state?.stages?.[m[2]]?.status === 'running')) return deny('A role writes one file in the run folder: the inbox file of its own stage, at the path the orchestrator gave it, while that stage is running.');
        if (tool !== 'Write') return deny('Write the inbox file whole, with the Write tool.');
        return { decision: 'pass', reason: '', categories: ['handoff'], caller };
      }
      if (policy.handoffs && /\/(inbox|handoffs)\//.test(inside)) return deny('A stage\'s handoff is written by its role into the inbox and copied by the run script, never by the orchestrator. If it is missing or wrong, begin the stage again.');
      if (/\/(approvals|receipts|log|snapshots)\/|\/run\.json$|\/ACTIVE$/.test(inside)) return deny('Approvals, receipts, snapshots and the log are written only by the pack\'s scripts.');
      if (run && !(new RegExp(`^/${run}/(plan\\.md|decisions\\.md|commit-msg\\.md|notes/(skip|flag-[A-Za-z0-9-]+)\\.md)$`).test(inside) || (!policy.handoffs && new RegExp(`^/${run}/handoffs/[A-Za-z0-9-]+\\.json$`).test(inside)))) return deny(MAIN_EDIT);
    } else if (who.writePaths && !who.writePaths.some((g) => globToRegExp(g).test(r))) {
      return deny(`${r} is outside this role's write paths (${who.writePaths.join(', ') || 'none: the role is read-only'}).`);
    }
    if (any(policy.secretPaths, ` ${r}`)) cats.add('secret-access');
  } else if (tool === 'Bash') {
    // A shell call may ask the host to run it outside the sandbox. The host ignores that only when the user's settings say so, so the pack refuses it too.
    if (args.dangerouslyDisableSandbox && (run || caller !== 'orchestrator')) return deny('No shell command of this pack runs outside the sandbox. Run the command again without `dangerouslyDisableSandbox`; if it then fails, stop and tell the user what failed.');
    // The sandbox settings are the user's, and they are read only by the user, in a terminal.
    if (run && /verify\.mjs[^;|&]*--sandbox/.test(String(args.command ?? ''))) return deny('`verify.mjs --sandbox` reads the user\'s Claude settings. Only the user runs it, in a terminal.');
    // The pack's own folder may sit under `.claude` when installed. Its path is not a reach into the user's Claude files.
    const shown = packRoots.reduce((text, root) => text.split(root).join('/PACK'), String(args.command ?? ''));
    const c = makeClassifier(policy)(shown);
    c.categories.forEach((k) => cats.add(k));
    const plain = String(args.command ?? '').replace(/["'\\]/g, '');
    // Whether the command reaches the run folder or the run script is decided from the paths it names, not from words in its text:
    // a word reaches the folder when one of its parts could be `.agent-factory` as a shell would match it (a wildcard that could
    // match counts, whether or not anything matches yet), or when it resolves, through a link, to a place inside that folder.
    // A path built from a variable is not seen here. Detected, not prevented: see the run script's checks.
    const stateDir = real(path.resolve(projectDir, '.agent-factory'));
    const named = pathWords(shown);
    const reachesRun = (w) => {
      const parts = w.split('/').filter(Boolean);
      if (parts.some((part) => couldBe(part, '.agent-factory'))) return true;
      if (/[*?[{$~]/.test(w)) return false;
      const abs = real(path.resolve(projectDir, w));
      return abs === stateDir || abs.startsWith(`${stateDir}${path.sep}`);
    };
    const touchesRun = named.some((w) => reachesRun(w) || couldBe(w.split('/').pop(), 'run.mjs'));
    if (touchesRun && caller !== 'orchestrator') return deny('A role does not run the pack\'s run script or touch the run folder through the shell.');
    // A role's command substitution would run before the hook could read what it gives. Refused, not asked: the user cannot see it either.
    if (caller !== 'orchestrator' && hasSubstitution(String(args.command ?? ''))) return deny('A role\'s shell command may not hold a command substitution (`$(...)` or backticks): the hook cannot read what it would give. Run the inner command on its own first, then use its result.');
    if (touchesRun && /\baccept\b[^;|&]*--allow\b/.test(plain)) return deny('`accept --allow` is the user\'s alone, run in a terminal. Show the user the file\'s diff and the exact command, and wait.');
    // The orchestrator may run the run script, as one plain command and nothing else.
    if (touchesRun && !/^\s*node\s+[^\s;|&<>$`()]*run\.mjs(\s+[\p{L}\p{N}._@:-]+)*\s*$/u.test(plain)) return deny('The run folder is changed only by the pack\'s run script, called as one plain command.');
    // A role's plain shell write is held to its write paths, as its file tools are. Only the usual writers and redirects are read,
    // and only a target inside the project that is written out in full: a wildcard, a variable or a script is left to the run
    // script's changed-file check, which is the control. Detected there, not prevented here.
    if (caller !== 'orchestrator' && who.writePaths) {
      const skip = (policy.ignoredPaths || []).map((g) => globToRegExp(g));
      for (const t of writeTargets(shown)) {
        if (/[*?[{$~`]/.test(t)) continue;
        const r = rel(t);
        if (!r || r.startsWith('..') || r.startsWith(runBase) || skip.some((re) => re.test(r) || re.test(`${r}/x`))) continue;
        if (!who.writePaths.some((g) => globToRegExp(g).test(r) || globToRegExp(g).test(`${r}/x`))) return deny(`${r} is outside this role's write paths (${who.writePaths.join(', ') || 'none: the role is read-only'}).`);
      }
    }
    for (const seg of segments(shown)) {
      const n = normalise(seg).text;
      if (CLAUDE_FILE.test(n) && (!READS_ONLY.test(n) || />/.test(seg))) return deny('`CLAUDE.md` and `CLAUDE.local.md` are the user\'s. No member of the team changes, moves or deletes them.');
    }
    if (policy.commit && GIT_SETS.test(plain)) return deny('Git settings and the commit identity are the user\'s. Do not set or pass them. If a commit fails because no identity is set, stop and tell the user.');
    // During a run the commit is the run script's: it stages what the receipts list and nothing else. Outside a run the rule below still holds for a role.
    if (policy.commit && caller === 'orchestrator' && run && (COMMITS.test(plain) || STAGES.test(plain))) return deny(`During a run, commit only through the run script: write the message to \`commit-msg.md\` in the run folder, then run \`node <the script's full path>/run.mjs commit\` with no arguments. It stages the files this run changed and refuses until stage "${policy.commit.after}" has passed.`);
    if (policy.commit && COMMITS.test(plain)) {
      const st = state?.stages?.[policy.commit.after];
      if (!(st && st.status === 'done' && st.verdict === 'pass')) return deny(`No commit until stage "${policy.commit.after}" of a run has passed. Finish that stage first.`);
      if (!state.branch) return deny('No commit: the current branch could not be read.');
      if (policy.commit.protectedBranches.includes(state.branch)) return deny(`No commit on "${state.branch}". Work on a branch made for the task.`);
      if (policy.commit.branchPattern && !new RegExp(policy.commit.branchPattern).test(state.branch)) return deny(`No commit on "${state.branch}": a task branch here is named ${policy.commit.branchHint || policy.commit.branchPattern}. Rename it with \`git branch -m <name>\` and commit again.`);
    }
    if (caller === 'orchestrator' && run && !touchesRun) {
      if (c.opaque) return deny('During a run the main session runs only plain commands: this one hides what it runs.');
      for (const seg of segments(shown)) {
        if (REDIRECT.test(seg.replace(/"[^"]*"|'[^']*'/g, ''))) return deny('During a run the main session does not write through the shell: no redirect into a file.');
        const n = normalise(seg).text;
        if (!MAIN_SHELL.test(n) || /\s--output(=|\s|$)/.test(n)) return deny(`During a run the main session runs only the run script, the git commands its stages name, and commands that read. Not allowed: ${n.split(/\s+/).slice(0, 2).join(' ')}.`);
      }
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
      state = { stages: JSON.parse(fs.readFileSync(path.join(runsDir, run, 'run.json'), 'utf8')).stages || {}, ...(policy.commit ? { branch: branchOf(projectDir) } : {}) };
    }
    if (policy.models && run) {
      // The table the run script wrote. Missing is not an error here: the decision says to run `models` first. A file that is there and cannot be read blocks.
      let models = null;
      try { models = JSON.parse(fs.readFileSync(path.join(runsDir, run, 'models.json'), 'utf8')).roles || null; } catch (e) { if (e.code !== 'ENOENT') throw e; }
      state = { ...(state || {}), models };
    }
    // The pack's own folder, in the forms a command may write it.
    const packRoot = fs.realpathSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
    const home = os.homedir();
    const packRoots = [packRoot, ...(home && packRoot.startsWith(`${home}/`) ? ['~', '$HOME', '${HOME}'].map((h) => h + packRoot.slice(home.length)) : [])];
    const d = decide(policy, input, fs.realpathSync(projectDir), run, realParent, state, packRoots);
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
