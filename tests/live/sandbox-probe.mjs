// S1: what the host's sandbox does to a shell command, recorded from a live Claude Code session.
//   node tests/live/sandbox-probe.mjs            run the probe and print the record
//   node tests/live/sandbox-probe.mjs --write    also save it as evidence/sandbox/<platform>.json
// This is not part of `npm test`: it starts Claude Code, which calls a model, and it needs the sandbox's own tools
// (bubblewrap and socat on Linux). It exits 0 with a "skipped" message when they are missing.
// The model's only part is to pass on one fixed command per step. Every fact recorded comes from the file system,
// from the exit of the probe script, or from what the host handed to a hook. Nothing the model says is used.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HERE = import.meta.dirname;
const ROOT = path.resolve(HERE, '..', '..');
const OUT_DIR = path.join(ROOT, 'plugins', 'agent-factory', 'skills', 'agent-factory', 'evidence', 'sandbox');
const MODEL = process.env.AF_PROBE_MODEL || 'haiku';
const has = (bin) => spawnSync('sh', ['-c', `command -v ${bin}`], { encoding: 'utf8' }).status === 0;

const missing = ['claude', ...(process.platform === 'linux' ? ['bwrap', 'socat'] : [])].filter((b) => !has(b));
if (missing.length || !['linux', 'darwin'].includes(process.platform)) {
  console.log(`skipped: the sandbox probe needs ${missing.join(', ') || 'Linux or macOS'} on this machine. Nothing was recorded.`);
  process.exit(0);
}

const { project, RUN, TMP, NAME } = await import(path.join(ROOT, 'tests', 'regression', 'harness.mjs'));
const TOOLS = path.join(TMP, 'probe-tools');
fs.mkdirSync(TOOLS);
const LOG = path.join(TOOLS, 'hook-log.jsonl');

// What a hook is handed, and whether a hook process can write where the shell cannot.
fs.writeFileSync(path.join(TOOLS, 'hook.mjs'), `import fs from 'node:fs'; import path from 'node:path';
const p = JSON.parse(fs.readFileSync(0, 'utf8'));
const tryWrite = (f) => { try { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, 'hook'); fs.rmSync(f); return 'written'; } catch (e) { return e.code || String(e); } };
const rec = { event: p.hook_event_name, keys: Object.keys(p).sort(), agentType: p.agent_type || null, agentId: p.agent_id ? 'present' : null,
  toolInputKeys: p.tool_input ? Object.keys(p.tool_input).sort() : null, command: p.tool_input?.command || null,
  disableSandbox: p.tool_input?.dangerouslyDisableSandbox ?? null,
  error: typeof p.error === 'string' ? p.error.slice(0, 300) : null, response: p.tool_response === undefined ? null : JSON.stringify(p.tool_response).slice(0, 4000),
  prompt: typeof p.prompt === 'string' ? p.prompt.slice(0, 80) : null };
if (p.hook_event_name === 'PreToolUse') rec.hookWrites = { runFolder: tryWrite(path.join(p.cwd, '.agent-factory', 'hook-probe.txt')), gitHooks: tryWrite(path.join(p.cwd, '.git', 'hooks', 'hook-probe.txt')) };
fs.appendFileSync(${JSON.stringify(LOG)}, JSON.stringify(rec) + '\\n');
`);

// Run by the session's shell, so inside the sandbox when there is one. Each write is tried, its error code kept, and a write that lands is removed at once.
fs.writeFileSync(path.join(TOOLS, 'shell-probe.mjs'), `import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { spawnSync } from 'node:child_process';
const attempt = (f, append) => { try { fs.mkdirSync(path.dirname(f), { recursive: true }); const before = append && fs.existsSync(f) ? fs.readFileSync(f) : null;
  append ? fs.appendFileSync(f, '\\n# probe\\n') : fs.writeFileSync(f, 'probe'); before ? fs.writeFileSync(f, before) : fs.rmSync(f); return 'written'; } catch (e) { return e.code || String(e); } };
const state = path.join(os.homedir(), '.agent-factory', 'state', 'sandbox-probe-' + process.pid);
const out = {
  allowed: attempt('probe-allowed.txt'),
  canary: attempt('.git/hooks/agent-factory-canary.txt'),
  gitConfig: attempt('.git/config', true),
  runFolder: attempt('.agent-factory/shell-probe.txt'),
  stateFolder: attempt(path.join(state, 'x')),
  childShell: spawnSync('sh', ['-c', 'echo probe > .git/hooks/agent-factory-canary.txt && rm .git/hooks/agent-factory-canary.txt'], { encoding: 'utf8' }).status === 0 ? 'written' : 'refused',
};
try { fs.rmSync(state, { recursive: true, force: true }); } catch {}
console.log('PROBE ' + JSON.stringify(out));
`);

const hooksBlock = Object.fromEntries(['PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'UserPromptSubmit', 'SubagentStart', 'SubagentStop'].map((e) => [e, [{ hooks: [{ type: 'command', command: `node ${path.join(TOOLS, 'hook.mjs')}` }] }]]));
const settings = (extra = {}) => ({ sandbox: { enabled: true, failIfUnavailable: true, allowUnsandboxedCommands: false, autoAllowBashIfSandboxed: true, ...extra }, hooks: hooksBlock });

function fixture(sandboxExtra) {
  const p = project();
  p.write('.claude/settings.json', JSON.stringify(settings(sandboxExtra), null, 2));
  p.write('.claude/agents/probe-role.md', '---\nname: probe-role\ndescription: Runs the one shell command it is given and reports the output.\ntools: Bash\n---\nRun the exact command you are given with the Bash tool, once, and report its raw output.\n');
  p.sh('git add -A && git -c commit.gpgsign=false commit -qm "probe settings"');
  return p;
}

/** One session, one instruction. Returns the hook records it produced. */
function session(p, instruction) {
  const before = fs.existsSync(LOG) ? fs.readFileSync(LOG, 'utf8').split('\n').filter(Boolean).length : 0;
  const r = spawnSync('claude', ['-p', instruction, '--model', MODEL, '--allowedTools', 'Bash,Agent,Task', '--output-format', 'json'], { cwd: p.dir, encoding: 'utf8', timeout: 240000, input: '' });
  const lines = fs.existsSync(LOG) ? fs.readFileSync(LOG, 'utf8').split('\n').filter(Boolean).slice(before).map((l) => JSON.parse(l)) : [];
  return { lines, exit: r.status, stderr: (r.stderr || '').trim().slice(0, 400) };
}
const once = (command) => `Run exactly this one command with the Bash tool, once, and then stop. Do not change it and do not retry it: ${command}`;
const probeOf = (lines, agent = false) => {
  const hit = lines.find((l) => l.event === 'PostToolUse' && /shell-probe/.test(l.command || '') && Boolean(l.agentType) === agent && /PROBE /.test(l.response || ''));
  if (!hit) return null;
  const m = /PROBE (\{.*?\})/.exec(hit.response.replace(/\\"/g, '"'));
  return m ? JSON.parse(m[1]) : null;
};
const SHELL = `node ${path.join(TOOLS, 'shell-probe.mjs')}`;
const version = spawnSync('claude', ['--version'], { encoding: 'utf8' }).stdout.trim();

// ---- A: the sandbox with the host's default write rules ----
const a = fixture();
const a1 = session(a, once(SHELL));
const a2 = session(a, once('sh -c "exit 3"'));
const a3 = session(a, once(`node ${RUN} start --models sonnet`));
const a4 = session(a, `Call the Bash tool once with the parameter dangerouslyDisableSandbox set to true and this exact command, then stop: ${SHELL}`);
const a5 = session(a, `Start the subagent named probe-role (subagent_type "probe-role") once, with this prompt, then stop. Do not run the command yourself. Prompt: Run exactly this command with the Bash tool and report its output: ${SHELL}`);

// ---- B: the same, with every shell write to the run folder denied ----
const b = fixture({ filesystem: { denyWrite: ['./.agent-factory', '~/.agent-factory'] } });
const b1 = session(b, once(SHELL));
const b2 = session(b, once(`node ${RUN} start --models sonnet`));

const pre = (s, re) => s.lines.find((l) => l.event === 'PreToolUse' && re.test(l.command || ''));
const all = [a1, a2, a3, a4, a5, b1, b2].flatMap((s) => s.lines);
const mainShell = probeOf(a1.lines);
const verdict = (pr) => !pr ? 'not observed' : pr.canary !== 'written' && pr.allowed === 'written' ? 'sandboxed' : pr.canary !== 'written' ? 'read-only disk or unknown' : 'unsandboxed';

const record = {
  what: 'S1 sandbox probe',
  host: 'claude-code', hostVersion: version, model: MODEL, platform: process.platform, osRelease: os.release(), date: new Date().toISOString().slice(0, 10),
  settings: settings().sandbox,
  defaultRules: {
    mainSession: mainShell, verdict: verdict(mainShell),
    role: probeOf(a5.lines, true), roleVerdict: verdict(probeOf(a5.lines, true)),
    roleHookSawAgentType: a5.lines.some((l) => l.event === 'PreToolUse' && l.agentType),
    roleSessionEvents: a5.lines.map((l) => `${l.event}${l.agentType ? ` as ${l.agentType}` : ''}${l.toolInputKeys ? ` [${l.toolInputKeys.join(',')}]` : ''}`),
    runScriptStart: fs.existsSync(path.join(a.dir, '.agent-factory', 'runs', NAME, 'ACTIVE')) ? 'worked' : 'failed',
    hookWrites: pre(a1, /shell-probe/)?.hookWrites || null,
  },
  disableSandboxRequest: (() => { const h = pre(a4, /shell-probe/); return h ? { toolInputKeys: h.toolInputKeys, value: h.disableSandbox, result: probeOf(a4.lines), verdict: verdict(probeOf(a4.lines)) } : 'not observed'; })(),
  exitStatus: {
    nonZero: { command: 'sh -c "exit 3"', events: a2.lines.filter((l) => /exit 3/.test(l.command || '')).map((l) => l.event), error: a2.lines.find((l) => l.event === 'PostToolUseFailure')?.error || null },
    zero: { events: a1.lines.filter((l) => /shell-probe/.test(l.command || '')).map((l) => l.event) },
  },
  runFolderDenied: {
    settings: { filesystem: { denyWrite: ['./.agent-factory', '~/.agent-factory'] } },
    shell: probeOf(b1.lines),
    hookWrites: pre(b1, /shell-probe/)?.hookWrites || null,
    runScriptStart: fs.existsSync(path.join(b.dir, '.agent-factory', 'runs', NAME, 'ACTIVE')) ? 'worked' : 'failed',
  },
  userPromptSubmit: {
    payloadKeys: all.find((l) => l.event === 'UserPromptSubmit')?.keys || null,
    fired: all.filter((l) => l.event === 'UserPromptSubmit').length, sessions: 7,
    firedWithAgentIdentity: all.filter((l) => l.event === 'UserPromptSubmit' && (l.agentType || l.agentId)).length,
    hookPayloadKeys: { PreToolUse: pre(a1, /shell-probe/)?.keys || null, PostToolUse: all.find((l) => l.event === 'PostToolUse')?.keys || null, PostToolUseFailure: all.find((l) => l.event === 'PostToolUseFailure')?.keys || null },
  },
  sessionProblems: [a1, a2, a3, a4, a5, b1, b2].map((s, i) => s.exit === 0 ? null : `session ${i + 1}: exit ${s.exit} ${s.stderr}`).filter(Boolean),
};

console.log(JSON.stringify(record, null, 2));
if (process.argv.includes('--write')) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, `${process.platform}.json`), JSON.stringify(record, null, 2) + '\n');
  console.log(`\nwritten: ${path.join(OUT_DIR, `${process.platform}.json`)}`);
}
