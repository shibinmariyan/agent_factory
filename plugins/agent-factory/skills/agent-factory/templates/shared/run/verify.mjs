#!/usr/bin/env node
// Reports which of this pack's protections are active on this machine. It changes nothing.
import fs from 'node:fs';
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
console.log('\nNot checked here: whether the plugin is enabled in your session, and whether the host sandbox is on.');
console.log('The policy hook matches shell commands against patterns. For a hard limit on files and network, turn on the host sandbox (in Claude Code: /sandbox).');
process.exit(rows.some((r) => r.startsWith('MISSING')) ? 1 : 0);
