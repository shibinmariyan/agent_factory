// Shared helpers. Built-in modules only.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const FACTORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const sha256 = (s) => createHash('sha256').update(s).digest('hex');

function sortKeys(v) {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === 'object') {
    const o = {};
    for (const k of Object.keys(v).sort()) o[k] = sortKeys(v[k]);
    return o;
  }
  return v;
}
/** Canonical JSON: sorted keys, two spaces, LF, trailing newline. */
export const stable = (v) => JSON.stringify(sortKeys(v), null, 2) + '\n';

export class FactoryError extends Error {}

export function readJson(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { throw new FactoryError(`cannot read ${file}`); }
  try { return JSON.parse(text); } catch (e) { throw new FactoryError(`${file} is not valid JSON: ${e.message}`); }
}

/** Sorted relative POSIX paths of every file under dir. */
export function walk(dir, rel = '') {
  const out = [];
  for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...walk(dir, r));
    else out.push(r);
  }
  return out;
}

/** Every string in a value, with its JSON path. */
export function strings(v, p = '', out = []) {
  if (typeof v === 'string') out.push({ path: p, value: v });
  else if (Array.isArray(v)) v.forEach((x, i) => strings(x, `${p}[${i}]`, out));
  else if (v && typeof v === 'object') for (const k of Object.keys(v)) strings(v[k], p ? `${p}.${k}` : k, out);
  return out;
}
