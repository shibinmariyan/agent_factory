#!/usr/bin/env node
// Runs one fixed step of this skill. The commands are data in steps.json. Arguments are checked and no shell is used.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CAP = 20000;
const SAFE = /^[A-Za-z0-9._/@^~][A-Za-z0-9._/@^~-]{0,99}$/;
// Not allowed in a value: an absolute or home path, any path part that starts with a dot (.., .env, .git, .ssh), key and credential files.
const UNSAFE = /^[/~]|(^|\/)\.|\.(pem|p12|pfx|key)$|(^|\/)(id_(rsa|dsa|ecdsa|ed25519)|credentials(\.json)?)$/i;
const here = path.dirname(fileURLToPath(import.meta.url));
const steps = JSON.parse(fs.readFileSync(path.join(here, 'steps.json'), 'utf8')).steps;
const fail = (msg) => { console.error(msg); process.exit(64); };

const [id, ...rest] = process.argv.slice(2);
const step = id !== undefined && Object.hasOwn(steps, id) ? steps[id] : null;
if (!step) fail(`Unknown step "${id ?? ''}". Steps: ${Object.keys(steps).join(', ')}`);

const values = Object.fromEntries(step.args.map((a) => [a.name, a.default]));
for (const r of rest) {
  const m = /^([a-z][a-z0-9]*)=(.*)$/.exec(r);
  if (!m || !Object.hasOwn(values, m[1])) fail(`Unknown argument "${r}". Allowed: ${Object.keys(values).map((k) => `${k}=`).join(' ') || 'none'}`);
  if (!SAFE.test(m[2])) fail(`Argument ${m[1]} has characters that are not allowed.`);
  if (UNSAFE.test(m[2])) fail(`Argument ${m[1]} may not be an absolute path, a path part that starts with a dot, or a key or credential file.`);
  values[m[1]] = m[2];
}
const argv = step.argv.map((t) => t.replace(/\{([a-z][a-z0-9]*)\}/g, (_, n) => values[n]));

let out;
try {
  out = execFileSync(argv[0], argv.slice(1), { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
} catch (e) {
  console.error(String(e.stderr || e.message).slice(0, 2000));
  process.exit(typeof e.status === 'number' ? e.status : 1);
}
if (out.length > CAP) out = `${out.slice(0, CAP)}\n[output cut at ${CAP} of ${out.length} characters]\n`;
process.stdout.write(out);
