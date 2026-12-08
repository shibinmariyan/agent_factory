// The pack's secret patterns, in one place. The run script reads a handoff, a note, a commit message and the added lines
// of a staged change with them. A match is by shape only: a secret in a form no pattern knows is not seen.
const PATTERNS = [
  /AKIA[0-9A-Z]{16}/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/, /\bgh[pousr]_[A-Za-z0-9]{20,}/, /\bsk-[A-Za-z0-9_-]{20,}/, /\bxox[baprs]-[A-Za-z0-9-]{10,}/,
  /(password|passwd|secret|api[_-]?key|token)\s*[:=]\s*\S{6,}/i, /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{6,}/,
  /AccountKey=[A-Za-z0-9+/=]{20,}/, /SharedAccessKey=[A-Za-z0-9+/=]{20,}/, /\b[rs]k_(live|test)_[A-Za-z0-9]{16,}/, /\bAIza[0-9A-Za-z_-]{35}\b/,
];
// An address that carries a password: scheme://user:password@host. Documents are full of examples of these with a stand-in
// for the password, so a stand-in is not taken for a secret: a variable, a marker in brackets, stars or x's, or a stock word.
const URL_WITH_PASSWORD = /\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:([^\s@/]+)@/gi;
const STAND_IN = /^(\$\{[^}]*\}|\$[A-Za-z_][A-Za-z0-9_]*|<[^>]*>|\{\{[^}]*\}\}|%[A-Za-z0-9_]+%|\*+|x{3,}|password|pass|secret|changeme)$/i;

/** True when the text holds something shaped like a secret. */
export function hasSecret(text) {
  const s = String(text);
  if (PATTERNS.some((re) => re.test(s))) return true;
  for (const m of s.matchAll(URL_WITH_PASSWORD)) if (!STAND_IN.test(m[1])) return true;
  return false;
}
