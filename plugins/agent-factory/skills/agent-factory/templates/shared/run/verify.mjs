#!/usr/bin/env node
// Reports which of this pack's protections are active on this machine. It changes nothing.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const cfg = JSON.parse(fs.readFileSync(path.join(here, 'run-config.json'), 'utf8'));
const newer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return true; };
const rows = [];
const row = (ok, what, note) => rows.push(`${ok ? 'ok     ' : 'MISSING'} ${what}${note ? `: ${note}` : ''}`);

row(newer(process.versions.node, '22.0.0'), 'Node.js 22 or later', `found ${process.versions.node}`);
const v = (spawnSync('claude', ['--version'], { encoding: 'utf8' }).stdout || '').trim().split(' ')[0];
row(!!v && newer(v, cfg.minHostVersion), `Claude Code ${cfg.minHostVersion} or later`, v ? `found ${v}` : 'the claude command was not found');
const pluginRoot = path.resolve(here, '..', '..', '..');
const asPlugin = fs.existsSync(path.join(pluginRoot, '.claude-plugin', 'plugin.json'));
row(asPlugin && fs.existsSync(path.join(pluginRoot, 'hooks', 'policy.mjs')), 'Policy hook files', asPlugin ? 'installed as a plugin' : 'this is a skills-only copy: nothing is enforced, the limits are instructions');
row(asPlugin && fs.existsSync(path.join(pluginRoot, 'agents')), 'Role agents', asPlugin ? '' : 'not present in a skills-only copy');
console.log(rows.join('\n'));
// `--sandbox`: what the user's own settings files say about the sandbox. Read-only, and for the user to run in a terminal:
// the pack's hook refuses this option to every member of the team during a run. It prints what the files say, not what is in force.
if (process.argv.includes('--sandbox')) {
  const project = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  const home = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  const files = [
    process.platform === 'darwin' ? '/Library/Application Support/ClaudeCode/managed-settings.json' : '/etc/claude-code/managed-settings.json',
    path.join(project, '.claude', 'settings.local.json'), path.join(project, '.claude', 'settings.json'), path.join(home, 'settings.json'),
  ];
  console.log('\nSandbox settings, as written in your settings files (the first file that sets a value is usually the one in force):');
  for (const key of ['enabled', 'allowUnsandboxedCommands', 'excludedCommands', 'failIfUnavailable']) {
    const found = [];
    for (const f of files) {
      let s = null;
      try { s = JSON.parse(fs.readFileSync(f, 'utf8')).sandbox; } catch { continue; }
      if (s && typeof s === 'object' && key in s) found.push(`${JSON.stringify(s[key])} in ${f}`);
    }
    console.log(`  sandbox.${key}: ${found.join('; ') || 'not set in any file'}`);
  }
  console.log('The pack\'s sandbox column was recorded with `enabled: true`, `allowUnsandboxedCommands: false` and no `excludedCommands`.');
  console.log('A session can differ from these files (a `--settings` option, or `/sandbox`). The proof for a run is the line `sandbox:` printed by `run.mjs status`.');
}
console.log('\nNot checked here: whether the plugin is enabled in your session, and whether the host sandbox is on.');
console.log('The policy hook matches shell commands against patterns. The host sandbox (in Claude Code: /sandbox) stops a shell command from writing outside the project and from changing .git/config or .git/hooks/. It does not protect files inside the project.');
process.exit(rows.some((r) => r.startsWith('MISSING')) ? 1 : 0);
