// Places a shell command into action categories. Best-effort: an obfuscated command can avoid the match.
// No imports: the factory uses this file, and every pack with hooks carries a copy.

/** Splits on unquoted ; & | and new lines, and lifts $(...) and `...` bodies out as their own segments. */
export function segments(command) {
  const out = [];
  let cur = '', quote = null;
  const push = () => { if (cur.trim()) out.push(cur.trim()); cur = ''; };
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (quote) {
      if (c === quote) quote = null;
      else if (quote === '"' && (c === '`' || (c === '$' && command[i + 1] === '('))) { out.push(...substitution(command, i).segs); }
      cur += c; continue;
    }
    if (c === "'" || c === '"') { quote = c; cur += c; continue; }
    if (c === '\\') { cur += c + (command[i + 1] ?? ''); i++; continue; }
    if (c === '`' || (c === '$' && command[i + 1] === '(')) {
      const s = substitution(command, i); out.push(...s.segs); cur += ' $SUBST '; i = s.end; continue;
    }
    if (c === '&' && (command[i - 1] === '>' || command[i + 1] === '>')) { cur += c; continue; } // 2>&1, &>file
    if (c === '{' && command[i - 1] === '$') { // ${NAME} is one word, unless its body runs something
      const end = command.indexOf('}', i);
      const body = end > i ? command.slice(i, end + 1) : '';
      if (body && !/[`;|&()]/.test(body)) { cur += body; i = end; continue; }
    }
    if (c === ';' || c === '\n' || c === '|' || c === '&' || c === '(' || c === ')' || c === '{' || c === '}') { push(); continue; }
    cur += c;
  }
  push();
  return out;
}
function substitution(command, i) {
  const tick = command[i] === '`';
  let depth = 0, j = tick ? i + 1 : i + 2, body = '';
  for (; j < command.length; j++) {
    const c = command[j];
    if (tick ? c === '`' : c === ')' && depth === 0) break;
    if (!tick && c === '(') depth++;
    if (!tick && c === ')') depth--;
    body += c;
  }
  return { segs: segments(body), end: j };
}

/** Splits one segment into words the way a shell would: quotes group and are removed. Returns null on an unclosed quote. */
export function words(seg) {
  const out = [];
  let cur = '', quote = null, has = false;
  for (let i = 0; i < seg.length; i++) {
    const c = seg[i];
    if (quote) { if (c === quote) quote = null; else cur += c; continue; }
    if (c === '"' || c === "'") { quote = c; has = true; continue; }
    if (c === '\\') { cur += seg[i + 1] ?? ''; i++; has = true; continue; }
    if (/\s/.test(c)) { if (cur || has) out.push(cur); cur = ''; has = false; continue; }
    cur += c;
  }
  if (quote) return null;
  if (cur || has) out.push(cur);
  return out;
}

/** True when the command holds a command substitution, `$(...)` or backticks, outside single quotes. */
export function hasSubstitution(command) {
  let quote = null;
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (quote === "'") { if (c === "'") quote = null; continue; }
    if (c === '\\') { i++; continue; }
    if (quote === '"') { if (c === '"') quote = null; else if (c === '`' || (c === '$' && command[i + 1] === '(')) return true; continue; }
    if (c === "'" || c === '"') { quote = c; continue; }
    if (c === '`' || (c === '$' && command[i + 1] === '(') || ((c === '<' || c === '>') && command[i + 1] === '(')) return true;
  }
  return false;
}

/**
 * The words of a command that could name a file: every word of every segment, with redirect signs taken off and
 * `name=value` split, so that `>out`, `--file=x` and `VAR=x` all give `x`. It reads text only and expands nothing.
 */
export function pathWords(command) {
  const out = [];
  for (const seg of segments(String(command))) {
    for (const w of words(seg) ?? seg.split(/[\s"']+/)) for (const part of w.split(/[<>]+&?|=/)) if (part && part !== '$SUBST') out.push(part);
  }
  return out;
}

/** One path component as a shell would match it, without case: `*`, `?`, `[...]` and `{a,b}`. A leading wildcard does not match a leading dot. */
export function couldBe(component, name) {
  const want = name.toLowerCase(), got = component.toLowerCase();
  if (got === want) return true;
  if (!/[*?[{]/.test(got)) return false;
  if (want.startsWith('.') && /^[*?[]/.test(got)) return false;
  let re = '', brace = 0;
  for (let i = 0; i < got.length; i++) {
    const ch = got[i];
    if (ch === '*') re += '.*';
    else if (ch === '?') re += '.';
    else if (ch === '[') { const end = got.indexOf(']', i + 2); if (end < 0) { re += '\\['; continue; } re += `[${got.slice(i + 1, end).replace(/^!/, '^').replace(/\\/g, '\\\\')}]`; i = end; }
    else if (ch === '{') { brace++; re += '(?:'; }
    else if (ch === '}' && brace) { brace--; re += ')'; }
    else if (ch === ',' && brace) re += '|';
    else re += ch.replace(/[.+^$()|\\\]{}]/g, '\\$&');
  }
  // A pattern that cannot be read counts as a match: the check fails closed.
  try { return new RegExp(`^${re}${')'.repeat(brace)}$`).test(want); } catch { return true; }
}

/**
 * The files a command plainly writes: the target of a redirect, and the file arguments of the usual writers
 * (`sed -i`, `cp`, `mv`, `rm`, `tee`, `touch`, `mkdir`, `truncate`, `ln`, `install`, `dd of=`). Text only, nothing expanded.
 * A script or an interpreter is not looked into: what it writes is found when the stage ends.
 */
export function writeTargets(command) {
  const out = [];
  for (const seg of segments(String(command))) {
    const bare = seg.replace(/"[^"]*"|'[^']*'/g, (q) => q.replace(/[<>]/g, ' '));
    for (const m of bare.matchAll(/(?:^|[^0-9&<>])(?:[0-9]|&)?>{1,2}(?!&)\s*("[^"]*"|'[^']*'|[^\s;|&<>]+)/g)) out.push(m[1].replace(/^["']|["']$/g, ''));
    const w = (words(normalise(seg).text) || []).flatMap((x) => (/[<>]/.test(x) ? [] : [x]));
    const cmd = w[0], args = w.slice(1), plain = args.filter((a) => !a.startsWith('-'));
    if (!cmd) continue;
    if (cmd === 'sed' && args.some((a) => /^(-[a-zA-Z]*i|--in-place)/.test(a))) {
      // With -e or -f the script is that option's value; without, it is the first plain word. The rest are the files.
      const named = args.some((a) => /^(-e|-f|--expression|--file)$/.test(a) || /^--(expression|file)=/.test(a));
      out.push(...(named ? args.filter((a, i) => !a.startsWith('-') && !/^(-e|-f|--expression|--file)$/.test(args[i - 1] || '')) : plain.slice(1)));
    }
    else if (cmd === 'tee' || cmd === 'touch' || cmd === 'rm' || cmd === 'rmdir' || cmd === 'mkdir' || cmd === 'truncate' || cmd === 'unlink' || cmd === 'shred') out.push(...plain);
    else if (cmd === 'cp' || cmd === 'mv' || cmd === 'ln' || cmd === 'install' || cmd === 'rsync') {
      const t = args.findIndex((a) => a === '-t' || a === '--target-directory');
      if (t >= 0 && args[t + 1]) out.push(args[t + 1]);
      else if (plain.length > 1) out.push(plain.at(-1));
      if (cmd === 'mv') out.push(...plain.slice(0, -1));
    } else if (cmd === 'dd') out.push(...args.filter((a) => a.startsWith('of=')).map((a) => a.slice(3)));
  }
  return out.filter((t) => t && t !== '/dev/null' && !/^&?[0-9]$/.test(t));
}

const WRAPPERS = new Set(['command', 'exec', 'time', 'nohup', 'nice', 'ionice', 'env', 'timeout', 'stdbuf', 'setsid', 'builtin']);
const ASSIGN = /^[A-Za-z_][A-Za-z0-9_]*=/;
// git options that come before the subcommand and take a separate value
const GIT_VALUE_OPTS = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path', '--super-prefix', '--config-env']);
// git options that can make git run another program
const GIT_EXEC_OPTS = /^(-c|--exec-path|--config-env)(=|$)/;

/**
 * Reduces a segment to the form the patterns are written for: quotes removed, leading assignments and wrapper
 * commands (with their options) dropped, the command reduced to its base name, git's global options dropped.
 * Returns { text, opaque }.
 */
export function normalise(seg) {
  let w = words(seg);
  if (!w) return { text: seg, opaque: true };
  let opaque = false, wrapper = null;
  for (;;) {
    while (w.length && ASSIGN.test(w[0])) w.shift();
    if (!w.length) break;
    const base = w[0].split('/').pop();
    if (!WRAPPERS.has(base)) { w[0] = base; break; }
    wrapper = base; w.shift();
    while (w.length && (w[0].startsWith('-') || ASSIGN.test(w[0]) || /^[0-9.]+[smhd]?$/.test(w[0]))) w.shift();
  }
  // A wrapper with nothing after it is the command itself: `env` alone prints the environment.
  if (!w.length && wrapper) w = [wrapper];
  if (w[0] === 'git') {
    let i = 1;
    while (i < w.length && w[i].startsWith('-')) {
      if (GIT_EXEC_OPTS.test(w[i])) opaque = true;
      i += GIT_VALUE_OPTS.has(w[i]) ? 2 : 1;
    }
    w = ['git', ...w.slice(i)];
  }
  return { text: w.join(' '), opaque };
}

/**
 * Builds a classifier from a pattern table: { opaque: string[], patterns: [{ category, pattern }] }.
 * The classifier returns { categories: string[], opaque: boolean, unknown: boolean }.
 * A segment no pattern recognises counts as local-write and sets `unknown`.
 */
export function makeClassifier(raw) {
  const opaque = raw.opaque.map((p) => new RegExp(p));
  const patterns = raw.patterns.map((x) => ({ category: x.category, re: new RegExp(x.pattern) }));
  return function classify(command) {
    const cats = new Set();
    let isOpaque = false, unknown = false;
    for (const part of segments(String(command))) {
      const n = normalise(part);
      const seg = n.text;
      if (!seg) continue;
      if (n.opaque || opaque.some((re) => re.test(seg))) isOpaque = true;
      const hit = patterns.filter((x) => x.re.test(seg)).map((x) => x.category);
      if (hit.length === 0) { hit.push('local-write'); unknown = true; }
      if (/>{1,2}(?!&)(?!\s*\/dev\/null(\s|$))/.test(part.replace(/>&\d/g, '')) || /\btee\b/.test(seg)) hit.push('local-write');
      hit.forEach((h) => cats.add(h));
    }
    if (cats.size > 1) cats.delete('read');
    if (cats.size === 0) cats.add('read');
    return { categories: [...cats].sort(), opaque: isOpaque, unknown };
  };
}
