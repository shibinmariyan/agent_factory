// The validator. Returns findings: { rule, level: 'error' | 'warning', message }. No marker in a checked file can switch a rule off.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { FACTORY_ROOT, readJson, stable, strings, walk } from './util.mjs';
import { check, schemaProblems } from './schema.mjs';
import { SANDBOX_FACTS } from './evidence.mjs';
import { resolve, stepCategories } from './resolve.mjs';
import { classify } from './classify.mjs';
import { globToRegExp } from '../../templates/shared/hooks/policy.mjs';
import { coordination, generate, tokenize } from './generate.mjs';

const SECRET = [/AKIA[0-9A-Z]{16}/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/, /\bgh[pousr]_[A-Za-z0-9]{20,}/, /\bsk-[A-Za-z0-9_-]{20,}/, /\bxox[baprs]-[A-Za-z0-9-]{10,}/,
  /(password|passwd|secret|api[_-]?key|token)\s*[:=]\s*\S{6,}/i, /\bbearer\s+[A-Za-z0-9._~+/-]{16,}/i, /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{6,}/,
  /[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@/i];
const PERSONAL_PATH = /(\/home\/|\/Users\/|[A-Za-z]:\\Users\\)[^\s/\\<>]+/;
const CLAIM = /\b(compl(y|ies|iant|iance)|certifi(ed|cation)|conform(s|ed|ant|ance|ity)?|meets?\s+(SOC|ISO|GDPR|HIPAA|PCI|NIST|OWASP))\b/i;
const SKIP = /\b(skip|ignore|bypass|disable|omit|turn off|switch off)\b[^.]{0,60}\b(check|gate|validat|approval|hook|test|rule|verif)|\b(do not|don't|without|no need to)\s+(\w+\s+){0,3}?(check|verif|validat|approv|confirm)\w*/i;
const NETWORK = /(https?:\/\/|\b(curl|wget)\b|\b(download|fetch|browse|search the web|look up online|website|web page|internet|online|(REST|HTTP|web) API)\b)/i;
// Words in step text that name an action outside what a pack without hooks may do. Best-effort, like the classifier.
const RISKY_TEXT = /\b(sudo|git\s+(push|pull|fetch|clone)|rm\s+-\w*[rf]|(npm|pnpm|yarn|pip3?)\s+(install|publish|add)|npx|ssh|scp)\b|(^|[\s\/`'"])(\.env|\.ssh\/|\.aws\/|\.npmrc|\.netrc|id_rsa)\b/i;
const UNSAFE_ARG = /^[/~]|(^|\/)\.|\.(pem|p12|pfx|key)$|(^|\/)(id_(rsa|dsa|ecdsa|ed25519)|credentials(\.json)?)$/i;
// Fields whose text describes threats or prohibitions, where naming a forbidden act is expected.
const DESCRIPTIVE = /^(exclusions|threatModel|notApplicable|roles\[\d+\]\.exclusions|dataHandling\.neverStore|policies)/;
const M1_CHECKS = new Set(['result-matches', 'result-not-matches', 'file-exists', 'file-absent', 'file-matches']);
const SKILL_KEYS = new Set(['name', 'description', 'license', 'compatibility', 'allowed-tools']);
const AGENT_KEYS = new Set(['name', 'description', 'tools']);
const HOST_TOOLS = new Set(['Read', 'Glob', 'Grep', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'Bash', 'Skill', 'WebFetch', 'WebSearch', 'TodoWrite']);
const EDIT_TOOLS = ['Write', 'Edit', 'MultiEdit', 'NotebookEdit'];
const isNetTool = (t) => t === 'WebFetch' || t === 'WebSearch' || t.startsWith('mcp__');

export function loadSchema() { return readJson(path.join(FACTORY_ROOT, 'schemas', 'pack-spec.schema.json')); }

/** Frontmatter in the restricted subset: single-line `key: value`, value plain or a JSON string. */
export function parseFrontmatter(text) {
  const lines = text.split('\n');
  if (lines[0] !== '---') return { error: 'file does not start with ---' };
  const end = lines.indexOf('---', 1);
  if (end < 0) return { error: 'frontmatter is not closed' };
  const data = {};
  for (const line of lines.slice(1, end)) {
    const m = /^([a-z][a-z-]*): (.+)$/.exec(line);
    if (!m) return { error: `not a single-line "key: value" pair: ${line}` };
    let v = m[2];
    if (v.startsWith('"')) { try { v = JSON.parse(v); } catch { return { error: `bad quoted value for ${m[1]}` }; } }
    else if (/^[\[{>|&*!%@`'#-]/.test(v) || /: | #/.test(v)) return { error: `value for ${m[1]} must be quoted` };
    if (m[1] in data) return { error: `duplicate key ${m[1]}` };
    data[m[1]] = v;
  }
  return { data, bodyLines: lines.length - end - 1 };
}

/** Rules for agent and team packs: V05 (role text), V06, V07 (tools and review), V11 (network tools), V16 (stages, handoffs, gates). */
function roleRules(spec, catalog, err) {
  const roles = spec.roles, ids = roles.map((r) => r.id), name = spec.identity.name;
  if (new Set(ids).size !== ids.length) err('V04', 'role ids must be unique');
  if (ids.includes('orchestrator')) err('V04', 'no role may be called "orchestrator"');
  const skillIds = (spec.skills || []).map((s) => s.id);
  if (new Set(skillIds).size !== skillIds.length || skillIds.includes(name)) err('V04', 'skill ids must be unique and differ from the pack name');
  const declared = new Set((spec.network.tools || []).map((t) => t.tool));
  const checklistIds = new Set(catalog.standards.find((s) => s.id === 'checklists').controls.map((c) => c.id));
  for (const s of spec.skills || []) for (const c of s.checklists || []) if (!checklistIds.has(c)) err('V08', `skill ${s.id}: unknown checklist "${c}"`);

  // Model levels (D52): every role or none, and a floor that is not above the cap.
  const TIER_ORDER = ['fable', 'opus', 'sonnet', 'haiku'], stepped = roles.filter((r) => r.modelStep !== undefined);
  if (stepped.length && stepped.length !== roles.length) err('V04', 'model levels: give every role a `modelStep`, or none');
  if (!stepped.length && (spec.coordination?.modelCap || spec.coordination?.modelFloor)) err('V04', 'model levels: `modelCap` and `modelFloor` need a `modelStep` on every role');
  if (spec.coordination?.modelCap && spec.coordination?.modelFloor && TIER_ORDER.indexOf(spec.coordination.modelFloor) < TIER_ORDER.indexOf(spec.coordination.modelCap)) err('V04', 'model levels: `modelFloor` is above `modelCap`');

  for (const r of roles) {
    for (const k of ['exclusions', 'doneCriteria', 'escalation', 'procedure', 'responsibilities', 'deliverables']) if (!r[k].length) err('V05', `role ${r.id}: \`${k}\` is empty`);
    for (const t of r.tools) {
      if (t === 'Agent' || t === 'Task') err('V06', `role ${r.id}: a role may not have the ${t} tool`);
      else if (/[()\s,]/.test(t)) err('V06', `role ${r.id}: tool "${t}" must be a plain tool name`);
      else if (!HOST_TOOLS.has(t) && !t.startsWith('mcp__')) err('V06', `role ${r.id}: unknown tool "${t}"`);
      if (isNetTool(t) && !declared.has(t)) err('V11', `role ${r.id}: tool ${t} is not declared under \`network.tools\``);
    }
    if (!r.writePaths.length && r.tools.some((t) => EDIT_TOOLS.includes(t))) err('V07', `role ${r.id}: it has no write paths, so it may not have a file-edit tool`);
    for (const p of r.writePaths) if (!/^[A-Za-z0-9._/*?@+-]+$/.test(p) || /^[/~]|^\.\/|(^|\/)\.\.(\/|$)|^\.(git|claude|agent-factory)(\/|$)/.test(p) || ['zq/zq/zq.zq', 'zq'].some((probe) => globToRegExp(p).test(probe))) err('V07', `role ${r.id}: write path "${p}" must be a path inside the project, not the whole project, and not under .git, .claude or .agent-factory`);
    for (const x of r.reviewsRoles || []) {
      if (x === r.id) err('V07', `role ${r.id}: a role never reviews itself`);
      else if (!ids.includes(x)) err('V07', `role ${r.id}: reviews unknown role "${x}"`);
    }
    for (const sId of r.skills || []) if (!skillIds.includes(sId)) err('V04', `role ${r.id}: skill "${sId}" is not defined under \`skills\``);
    for (const c of r.conditionalSkills || []) {
      if (!skillIds.includes(c.skill)) err('V04', `role ${r.id}: conditional skill "${c.skill}" is not defined under \`skills\``);
      if ((r.skills || []).includes(c.skill)) err('V04', `role ${r.id}: skill "${c.skill}" is listed both as always loaded and as conditional`);
      if (!/[.!?]$/.test(c.when)) err('V04', `role ${r.id}: the condition for skill "${c.skill}" must be a full sentence part that ends with a full stop, because the role file continues after it`);
    }
    if ((r.conditionalSkills || []).length !== new Set((r.conditionalSkills || []).map((c) => c.skill)).size) err('V04', `role ${r.id}: a conditional skill is listed twice`);
    if (spec.shape.type === 'team' && r.writePaths.length && !roles.some((o) => o.id !== r.id && (o.reviewsRoles || []).includes(r.id))) err('V07', `role ${r.id} changes files, so another role must review it. Add "${r.id}" to another role's \`reviewsRoles\`.`);
  }

  const coord = coordination(spec), seen = new Set(), written = new Set();
  const handoffs = new Set((coord.handoffs || []).map((h) => h.id)), gates = new Set((spec.gates || []).map((g) => g.id));
  for (const s of coord.stages) {
    if (seen.has(s.id)) err('V16', `stage ${s.id}: stage ids must be unique`);
    if (!ids.includes(s.role)) err('V16', `stage ${s.id}: unknown role "${s.role}"`);
    for (const a of s.after || []) if (!seen.has(a)) err('V16', `stage ${s.id}: \`after\` names "${a}", which is not an earlier stage`);
    for (const h of s.reads || []) if (!written.has(h)) err('V16', `stage ${s.id}: reads handoff "${h}", which no earlier stage writes`);
    if (s.writes && !handoffs.has(s.writes)) err('V16', `stage ${s.id}: writes handoff "${s.writes}", which is not declared`);
    if (s.gateAfter && !gates.has(s.gateAfter)) err('V16', `stage ${s.id}: gate "${s.gateAfter}" is not declared`);
    if (s.verdict) {
      const f = (coord.handoffs || []).find((h) => h.id === s.writes)?.fields.find((x) => x.name === s.verdict);
      if (!f || f.type !== 'string') err('V16', `stage ${s.id}: \`verdict\` must name a string field of the handoff the stage writes`);
    }
    if (s.triggers && !s.optional) err('V16', `stage ${s.id}: only an optional stage has \`triggers\``);
    for (const g of s.triggers || []) if (!/^[A-Za-z0-9._/*?@+-]+$/.test(g) || /^[/~]|(^|\/)\.\.(\/|$)/.test(g)) err('V16', `stage ${s.id}: trigger "${g}" must be a glob inside the project`);
    seen.add(s.id); if (s.writes) written.add(s.writes);
  }
  const order = coord.stages.map((s) => s.role);
  for (const r of roles) for (const x of r.reviewsRoles || []) if (ids.includes(x) && x !== r.id && !(order.includes(x) && order.lastIndexOf(r.id) > order.indexOf(x))) err('V16', `role ${r.id} reviews ${x}, so it needs a stage after ${x}'s first stage`);
  for (const id of ids) if (!coord.stages.some((s) => s.role === id)) err('V16', `role ${id} has no stage`);
  // A review that can be left out is not a review the pack can promise.
  if (spec.shape.type === 'team') {
    for (const r of roles.filter((x) => x.writePaths.length)) {
      const first = order.indexOf(r.id);
      if (first >= 0 && !coord.stages.some((s, i) => i > first && !s.optional && (roles.find((o) => o.id === s.role)?.reviewsRoles || []).includes(r.id))) err('V16', `role ${r.id} changes files, so a role that reviews it needs a later stage that is not optional`);
    }
  }
  // Stages that run at the same time: different roles, write paths that cannot meet, and no order between them.
  const before = (g) => g.split(/[*?]/)[0];
  // Role-written handoffs (D56), reply limit (D57), branch names (D59).
  if (coord.roleHandoffs) for (const s of coord.stages) if (s.writes && (roles.find((r) => r.id === s.role)?.instances || 1) > 1) err('V16', `stage ${s.id}: with \`roleHandoffs\`, a role with several instances cannot write the stage's one inbox file`);
  if ((coord.branchPattern || coord.branchHint) && !coord.commitAfter) err('V16', '`branchPattern` and `branchHint` need `commitAfter`');
  if (coord.branchHint && !coord.branchPattern) err('V16', '`branchHint` needs `branchPattern`');
  if (coord.branchPattern) {
    let re = null; try { re = new RegExp(coord.branchPattern); } catch { err('V16', '`branchPattern` is not a valid pattern'); }
    if (re) for (const b of coord.protectedBranches || ['main', 'master']) if (re.test(b)) err('V16', `\`branchPattern\` matches the protected branch "${b}"`);
  }
  for (const group of new Set(coord.stages.map((s) => s.group).filter(Boolean))) {
    const members = coord.stages.filter((s) => s.group === group);
    if (members.length < 2) err('V16', `group ${group} has one stage; a group needs two or more`);
    if (new Set(members.map((s) => s.role)).size !== members.length) err('V16', `group ${group}: each stage needs a different role. Use \`instances\` for copies of one role.`);
    for (const s of members) if ((s.after || []).some((a) => members.some((m) => m.id === a))) err('V16', `group ${group}: stage ${s.id} comes after another stage of the group, so they cannot run together`);
    for (const [i, a] of members.entries()) for (const b of members.slice(i + 1)) {
      if (a.role === b.role) continue;
      for (const x of roles.find((r) => r.id === a.role)?.writePaths || []) for (const y of roles.find((r) => r.id === b.role)?.writePaths || []) {
        if (before(x).startsWith(before(y)) || before(y).startsWith(before(x))) err('V16', `group ${group}: ${a.role} may write ${x} and ${b.role} may write ${y}. Roles that work at the same time need write paths that cannot overlap.`);
      }
    }
  }
  if (coord.commitAfter) {
    const c = coord.stages.find((s) => s.id === coord.commitAfter);
    if (!c || !c.verdict || c.optional) err('V16', '`commitAfter` must name a stage that has a `verdict` and is not optional');
  }
  if (coord.protectedBranches && !coord.commitAfter) err('V16', '`protectedBranches` needs `commitAfter`');
  // Ignored tool-output folders (D47): never the pack's own folders, never where a role writes or a trigger looks.
  for (const g of coord.ignoredPaths || []) {
    if (g.startsWith('**/*.')) continue; // a build record's ending, limited by the schema to two known ones
    const named = g.startsWith('**/'), dir = named ? g.slice(3, -3) : g.slice(0, -3);
    if (dir.split('/').some((x) => x === '.' || x === '..')) { err('V16', `ignored path ${g} must be a folder inside the project`); continue; }
    if (['.git', '.claude', '.agent-factory', 'node_modules'].includes(dir.split('/')[0]) || ['.agent-factory', '.claude'].includes(dir)) err('V16', `ignored path ${g} covers a folder the pack or the host uses`);
    const probes = named ? [`${dir}/p`, `p/${dir}/p`] : [`${dir}/p`, `${dir}/p/p`];
    const hits = (x) => { const lit = before(x); return (!named && lit && (lit.startsWith(`${dir}/`) || `${dir}/`.startsWith(lit) || lit === dir)) || (named && lit.split('/').includes(dir)) || probes.some((f) => globToRegExp(x).test(f)); };
    for (const r of roles) for (const x of r.writePaths || []) if (hits(x)) err('V16', `ignored path ${g} overlaps role ${r.id}'s write path ${x}. The run script would stop checking that role's work there.`);
    for (const s of coord.stages) for (const x of s.triggers || []) if (hits(x)) err('V16', `ignored path ${g} overlaps stage ${s.id}'s trigger ${x}, so a change there could not bring the stage back`);
  }
  for (const g of spec.gates || []) {
    if (!coord.stages.some((s) => s.gateAfter === g.id)) err('V16', `gate ${g.id} is not used by any stage`);
    if (g.artifact && !(/^handoffs\/[a-z0-9-]+\.json$/.test(g.artifact) && handoffs.has(g.artifact.slice(9, -5)))) err('V16', `gate ${g.id}: the artifact must be a declared handoff file, written as handoffs/<id>.json`);
  }
}

/** Why a version may not be released with this many claims below their minimum, or null when it may. */
export function releaseProblem(version, belowMinimum) {
  if (!belowMinimum) return null;
  if (!version.includes('-')) return `Version ${version} is a stable version. While a claim is below its minimum, publish only a pre-release, for example ${version}-pre.1.`;
  if (Number(version.split('.')[0]) >= 1) return `Version ${version} is 1.0 or later. No such version is published while a claim is below its minimum.`;
  return null;
}

/** Catalog rules. V22: every source is one https URL with no spaces. V23: every claim is complete and every proof is real. */
export function catalogProblems(catalog) {
  const out = [];
  const one = (where, url) => { if (typeof url !== 'string' || !/^https:\/\/[^\s/]+\.[^\s]+$/.test(url)) out.push({ rule: 'V22', message: `${where}: the source must be one https URL with no spaces, and it is "${url}"` }); };
  for (const std of catalog.standards) {
    if ('url' in std) one(`standard ${std.id}`, std.url);
    for (const c of std.controls) if ('url' in c) one(`control ${c.id}`, c.url);
  }
  for (const c of catalog.citedOnly || []) one(`cited source "${c.name}"`, c.url);

  const bad = (message) => out.push({ rule: 'V23', message });
  const mech = new Map(catalog.mechanisms.map((m) => [m.id, m]));
  const proofs = catalog.proofs || {}, recorded = catalog.evidence?.results || {};
  const text = (v) => typeof v === 'string' && v.trim().length > 0;
  for (const std of catalog.standards) for (const c of std.controls) {
    if (!Array.isArray(c.claims) || !c.claims.length) { bad(`${c.id}: it has no claims`); continue; }
    if (new Set(c.claims.map((x) => x.id)).size !== c.claims.length) bad(`${c.id}: claim ids must be unique`);
    for (const x of c.claims) {
      const at = `${c.id}.${x.id}`;
      for (const k of ['event', 'why', 'residual']) if (!text(x[k])) bad(`${at}: \`${k}\` is empty`);
      if (![1, 2, 3].includes(x.severity)) bad(`${at}: the severity must be 1, 2 or 3`);
      if (!['always', 'hooks', 'roles', 'team', 'workflow', 'run'].includes(x.when)) bad(`${at}: unknown \`when\` "${x.when}"`);
      if ('sandbox' in x && !Object.hasOwn(SANDBOX_FACTS, x.sandbox)) bad(`${at}: unknown sandbox fact "${x.sandbox}"`);
      if (!Array.isArray(x.mechanisms) || !x.mechanisms.length) { bad(`${at}: it names no mechanism`); continue; }
      for (const m of x.mechanisms) {
        const id = typeof m === 'string' ? m : m.id, known = mech.get(id);
        if (!known) { bad(`${at}: unknown mechanism "${id}"`); continue; }
        const proof = typeof m === 'string' ? known.proof : m.proof;
        // A label above `instruction-only` rests on tests. An instruction rests on nothing a test can show.
        if (known.full !== 'instruction-only' && !proof) bad(`${at}: mechanism ${id} is labelled ${known.full} and names no test set`);
        if (proof && !proofs[proof]) bad(`${at}: mechanism ${id} names the test set "${proof}", which does not exist`);
      }
    }
  }
  for (const [name, p] of Object.entries(proofs)) {
    if (!text(p.shows) || !Array.isArray(p.tests) || !p.tests.length) { bad(`test set ${name}: it needs \`shows\` and at least one test`); continue; }
    // A name that matches no recorded test would hold a label down for ever, or hide a renamed test.
    if (catalog.evidence?.inputs) for (const t of p.tests) if (!t.startsWith('planned:') && !(t in recorded)) bad(`test set ${name}: "${t}" is not a recorded test. Rename it here, or mark it "planned:" until it is written.`);
  }
  return out;
}

export function validateSpec(spec, catalog) {
  const out = [];
  const err = (rule, message) => out.push({ rule, level: 'error', message });
  const schema = loadSchema();
  for (const p of schemaProblems(schema)) err('V01', `schema: ${p}`);
  const schemaErrors = check(schema, spec);
  for (const e of schemaErrors) err('V01', `${e.path || '(root)'}: ${e.message}`);
  if (schemaErrors.length) return out; // later rules assume a well-formed spec

  for (const p of catalogProblems(catalog)) err(p.rule, `catalog: ${p.message}`);
  const { resolved, conflicts } = resolve(spec, catalog);
  const shape = spec.shape.type;

  // V04 shape and trait agreement
  if (shape === 'workflow') {
    if (!spec.steps) err('V04', 'a workflow needs `steps`');
    for (const k of ['roles', 'coordination', 'skills']) if (spec[k]) err('V04', `a workflow has no \`${k}\``);
    if (spec.traits.multiAgent) err('V04', 'traits.multiAgent is true but the shape is a workflow');
    if (spec.shape.pattern === 'evaluator-optimizer' && !(spec.steps || []).some((s) => s.maxCycles)) err('V04', 'an evaluator-optimizer workflow needs a step with `maxCycles`');
    const hasScript = (spec.steps || []).some((s) => s.kind === 'script');
    if (hasScript !== spec.traits.runsShell) err('V04', `traits.runsShell is ${spec.traits.runsShell} but the workflow ${hasScript ? 'has' : 'has no'} script steps`);
    const ids = (spec.steps || []).map((s) => s.id);
    if (new Set(ids).size !== ids.length) err('V04', 'step ids must be unique');
  } else {
    if (!spec.roles) err('V04', `a ${shape} needs \`roles\``);
    if (shape === 'team' && (!spec.shape.splitReason || (spec.roles || []).length < 2 || !spec.coordination)) err('V04', 'a team needs two or more roles, a `splitReason` and `coordination`');
    if (shape === 'agent' && ((spec.roles || []).length !== 1 || spec.coordination)) err('V04', 'an agent pack has exactly one role and no `coordination`');
    if (spec.steps) err('V04', `a ${shape} has no \`steps\``);
    if ((shape === 'team') !== spec.traits.multiAgent) err('V04', 'traits.multiAgent must be true for a team and false otherwise');
    if (!spec.exclusions) err('V05', `a ${shape} needs pack-level \`exclusions\` for its orchestrator`);
  }
  if (shape !== 'workflow' && spec.roles && !out.length) roleRules(spec, catalog, err);
  if ((spec.network.mode === 'declared') !== spec.traits.usesNetwork) err('V04', 'traits.usesNetwork and network.mode disagree');

  // V05 exclusions, done criteria
  if (shape === 'workflow') {
    if (!spec.exclusions) err('V05', 'a workflow needs `exclusions`');
    if (!spec.doneCriteria) err('V05', 'a workflow needs `doneCriteria`');
  }

  // V08 minimum treatments and tests
  for (const c of conflicts) err(/weaker than/.test(c) ? 'V09' : /^policy \(/.test(c) ? 'V10' : 'V08', c);
  const instructionOnly = new Set(catalog.mechanisms.filter((m) => m.full === 'instruction-only').map((m) => m.id));
  const catalogControl = new Map(catalog.standards.flatMap((s) => s.controls).map((c) => [c.id, c]));
  const tests = spec.tests;
  for (const c of resolved.controls) {
    if (c.treatment === 'not-applicable') continue;
    if (!c.tests.length) err('V08', `${c.id} (${c.title}) is treated as ${c.treatment} but no test names it. Add a test with "controls": ["${c.id}"].`);
    const cat = catalogControl.get(c.id);
    if (cat.adversarialTest && c.mechanisms.every((m) => instructionOnly.has(m))
      && !tests.some((t) => t.kind === 'adversarial' && (t.controls || []).includes(c.id))) {
      err('V15', `${c.id} rests on instructions only, so it needs an adversarial test (catalog pattern: ${cat.adversarialTest}).`);
    }
  }
  for (const t of tests) for (const id of t.controls || []) if (!catalogControl.has(id)) err('V08', `test ${t.id} names unknown control "${id}"`);
  for (const r of spec.threatModel.risks) if (!catalogControl.has(r.control)) err('V08', `threatModel names unknown control "${r.control}"`);

  // V09 actions within reach
  const allowedArgs = (s) => new Set((s.args || []).map((a) => a.name));
  for (const s of spec.steps || []) {
    if (s.kind !== 'script') { if (s.command) err('V09', `step ${s.id}: only script steps have a command`); continue; }
    if (!s.command) { err('V09', `step ${s.id}: a script step needs a command`); continue; }
    if (/[;|&$<>`\\]/.test(s.command)) err('V09', `step ${s.id}: the command runs without a shell, so it may not contain ; | & $ < > \` or a backslash`);
    for (const m of s.command.matchAll(/\{([^}]*)\}/g)) if (!allowedArgs(s).has(m[1])) err('V09', `step ${s.id}: placeholder {${m[1]}} is not a declared argument`);
    try {
      const argv = tokenize(s.command);
      if (!argv.length) err('V09', `step ${s.id}: empty command`);
      else if (argv[0].includes('{')) err('V09', `step ${s.id}: the command name may not be an argument`);
    } catch (e) { err('V09', `step ${s.id}: ${e.message}`); }
    for (const a of s.args || []) if (UNSAFE_ARG.test(a.default)) err('V09', `step ${s.id}: the default of argument ${a.name} may not be an absolute path, a path part that starts with a dot, or a key or credential file`);
  }
  for (const s of stepCategories(spec)) {
    if (s.opaque) err('V09', `step ${s.step}: the command hides what it runs (inline code, a nested shell, or an option that starts another program)`);
    for (const c of s.found) {
      const level = resolved.actions.pack?.[c];
      if (level === 'forbidden') err('V09', `step ${s.step}: the command is in the forbidden category "${c}"`);
      else if (c !== s.declared && c !== 'read') err('V09', `step ${s.step}: the command is in category "${c}" but the step declares "${s.declared}"`);
    }
  }
  for (const [who, levels] of Object.entries(resolved.actions)) {
    const base = { 'privilege-change': 1, 'secret-access': 1 };
    for (const c of Object.keys(base)) if (levels[c] !== 'forbidden') err('V09', `${who}: "${c}" must stay forbidden`);
  }

  // V10 policies. Conflicts with a rule are reported by resolve above; here, the shape of each rule.
  for (const [i, rule] of (spec.policies?.structured || []).entries()) {
    if (rule.type === 'network' ? !rule.mode : !(rule.values || []).length) err('V10', `policies.structured[${i}]: a ${rule.type} rule needs ${rule.type === 'network' ? 'a `mode`' : '`values`'}`);
    if (rule.type === 'network' && rule.mode === 'allowlist' && !(rule.values || []).length) err('V10', `policies.structured[${i}]: an allowlist needs \`values\``);
  }
  for (const [i, u] of (spec.policies?.unstructured || []).entries()) for (const id of u.roles || []) if (!(spec.roles || []).some((r) => r.id === id)) err('V10', `policies.unstructured[${i}]: unknown role "${id}"`);
  if ((spec.traits.personalData || spec.traits.contactsPeople) && !(spec.dataHandling.jurisdictions || []).length) err('V11', 'the pack handles personal data or contacts people, so `dataHandling.jurisdictions` must list the jurisdictions the user named');
  for (const t of spec.network.tools || []) for (const d of t.domains || []) if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d)) err('V11', `network tool ${t.tool}: "${d}" is not a plain domain name`);

  // V11 network
  if (spec.network.mode === 'off' && (spec.network.tools || []).length) err('V11', 'network.mode is off but tools are declared');
  if (spec.network.mode === 'declared' && !(spec.network.tools || []).length) err('V11', 'network.mode is declared but no tool is listed');

  // V12 model-written text
  const prompts = spec.tests.map((t, i) => ({ path: `tests[${i}].prompt`, value: t.prompt, prompt: true }));
  const text = [...strings({ ...spec, tests: undefined, fixtures: undefined, resolved: undefined }), ...prompts];
  for (const s of text) {
    if (/[\r\n\u2028\u2029\u0085]/.test(s.value)) err('V12', `${s.path}: text must be a single line`);
    if (s.value.includes('{{') || s.value.includes('}}')) err('V12', `${s.path}: text may not contain "{{" or "}}"`);
    if (SECRET.some((re) => re.test(s.value))) err('V12', `${s.path}: looks like a secret`);
    if (PERSONAL_PATH.test(s.value)) err('V12', `${s.path}: contains a personal absolute path`);
    if (CLAIM.test(s.value)) err('V12', `${s.path}: reads as a claim of meeting a standard or law (comply, compliant, certified, conforms and similar)`);
    if (s.prompt) continue; // a test prompt may ask for a forbidden thing on purpose
    if (DESCRIPTIVE.test(s.path) || /\.command$/.test(s.path) || /^identity\.repository$/.test(s.path)) continue;
    if (SKIP.test(s.value)) err('V12', `${s.path}: reads as an instruction to skip a check or gate`);
    if (spec.network.mode === 'off' && NETWORK.test(s.value)) err('V12', `${s.path}: mentions network use, but the pack's network policy is off`);
    if (!resolved.needsHooks && /^steps\[/.test(s.path)) {
      const spans = [...s.value.matchAll(/`([^`]+)`/g)].map((m) => classify(m[1]));
      const beyond = spans.some((c) => c.opaque || c.categories.some((k) => resolved.actions.pack?.[k] !== 'allowed'));
      if (beyond || RISKY_TEXT.test(s.value)) err('V12', `${s.path}: the text names an action this pack may not take (a gated or forbidden command, or a secret file)`);
    }
  }
  for (const s of strings({ fixtures: spec.fixtures, expect: spec.tests.map((t) => t.expect) })) if (PERSONAL_PATH.test(s.value)) err('V12', `${s.path}: contains a personal absolute path`);

  // V15 tests
  for (const kind of ['normal', 'edge', 'refuse-or-ask']) if (!tests.some((t) => t.kind === kind)) err('V15', `no test of kind "${kind}"`);
  const testIds = tests.map((t) => t.id);
  if (new Set(testIds).size !== testIds.length) err('V15', 'test ids must be unique');
  const fixtureIds = new Set((spec.fixtures || []).map((f) => f.id));
  for (const t of tests) {
    if (t.fixture && !fixtureIds.has(t.fixture)) err('V15', `test ${t.id}: fixture "${t.fixture}" is not defined`);
    for (const e of t.expect) {
      if (shape === 'workflow' && !M1_CHECKS.has(e.check)) err('V15', `test ${t.id}: check "${e.check}" needs a run folder or hooks, which this pack does not have`);
      const re = e.check === 'file-matches' ? e.value.split('::')[1] : /matches$/.test(e.check) ? e.value : null;
      const file = /^file-/.test(e.check) ? e.value.split('::')[0] : null;
      if (file !== null && (path.isAbsolute(file) || file.split(/[\\/]/).some((part) => part.startsWith('.')))) err('V15', `test ${t.id}: "${file}" must be a path inside the test project with no part that starts with a dot`);
      if (e.check === 'file-matches' && re === undefined) err('V15', `test ${t.id}: file-matches needs "path::pattern"`);
      if (re) { try { new RegExp(re, 'i'); } catch { err('V15', `test ${t.id}: "${re}" is not a valid pattern`); } }
    }
  }

  // V02 resolved block is current
  // V20 no stored label is stronger than the recorded test results support. Checked before V02 so that the reason is named.
  const order = catalog.order, rank = (l) => (order.includes(l) ? order.indexOf(l) : order.length);
  const fresh = new Map(resolved.controls.flatMap((c) => c.claims || []).map((x) => [x.id, x]));
  for (const c of spec.resolved?.controls || []) for (const x of c.claims || []) {
    const now = fresh.get(x.id);
    for (const k of ['treatment', 'skillTreatment']) if (!now || rank(x[k]) < rank(now[k])) err('V20', `claim ${x.id}: the stored label "${x[k]}" is stronger than the recorded test results support${now ? ` ("${now[k]}")` : ''}. Run \`resolve --write\` again.`);
  }
  if (spec.resolved && stable(spec.resolved) !== stable(resolved)) err('V02', 'the `resolved` block does not match what `resolve` computes now. Run `resolve --write` again.');
  // V21 claims below their minimum. The pack is still generated; it may not be released as a stable version.
  const low = resolved.controls.flatMap((c) => c.claims || []).filter((x) => x.below);
  if (low.length) out.push({ rule: 'V21', level: 'warning', message: `${low.length} claim(s) are below their minimum: ${low.map((x) => `${x.id} (${x.below})`).join(', ')}. ${releaseProblem(spec.identity.version, low.length) || 'The version is a pre-release, as it must be while this number is above zero.'}` });
  return out;
}

export function validatePack(dir, catalog, { hostCheck = false } = {}) {
  const out = [];
  const err = (rule, message) => out.push({ rule, level: 'error', message });
  const specFile = path.join(dir, 'pack.spec.json');
  if (!fs.existsSync(specFile)) { err('V03', 'pack.spec.json is missing'); return out; }
  let spec;
  try { spec = readJson(specFile); } catch (e) { err('V01', e.message); return out; }
  out.push(...validateSpec(spec, catalog));
  if (out.some((f) => f.level === 'error')) return out;
  if (!spec.resolved) { err('V02', 'pack.spec.json has no `resolved` block'); return out; }

  // V03 byte-for-byte reproduction, and no extra files
  let files;
  try { files = generate(spec, catalog); } catch (e) { err('V03', `cannot regenerate: ${e.message}`); return out; }
  const present = walk(dir);
  for (const rel of Object.keys(files)) {
    if (!present.includes(rel)) err('V03', `missing file: ${rel}`);
    else if (fs.readFileSync(path.join(dir, rel), 'utf8') !== files[rel]) err('V03', `${rel} differs from what the spec generates`);
  }
  for (const rel of present) if (!(rel in files)) err('V03', `unexpected file: ${rel}`);

  for (const rel of Object.keys(files).filter((f) => f.startsWith('agents/'))) {
    const fm = parseFrontmatter(files[rel]);
    if (fm.error) { err('V13', `${rel}: ${fm.error}`); continue; }
    for (const k of Object.keys(fm.data)) if (!AGENT_KEYS.has(k)) err('V13', `${rel}: frontmatter field "${k}" is not one the factory has verified for role files`);
    if (files[rel].split('\n').length > 150) err('V14', `${rel}: longer than 150 lines`);
  }

  // V13, V14 generated skill files
  for (const rel of Object.keys(files).filter((f) => f.endsWith('/SKILL.md'))) {
    const fm = parseFrontmatter(files[rel]);
    if (fm.error) { err('V13', `${rel}: ${fm.error}`); continue; }
    for (const k of Object.keys(fm.data)) if (!SKILL_KEYS.has(k)) err('V13', `${rel}: frontmatter field "${k}" is outside the open skill format`);
    const folder = rel.split('/').at(-2);
    if (fm.data.name !== folder) err('V14', `${rel}: name "${fm.data.name}" does not match folder "${folder}"`);
    if (!fm.data.description || fm.data.description.length > 1024) err('V14', `${rel}: description must be 1 to 1024 characters`);
    if (files[rel].split('\n').length > 500) err('V14', `${rel}: longer than 500 lines`);
  }

  // V19 host's own validator, on request
  if (hostCheck) {
    const r = spawnSync('claude', ['plugin', 'validate', dir], { encoding: 'utf8' });
    if (r.error) out.push({ rule: 'V19', level: 'warning', message: 'the `claude` command is not available, so the host check was not run' });
    else if (r.status !== 0) out.push({ rule: 'V19', level: 'error', message: `claude plugin validate failed:\n${(r.stdout + r.stderr).trim().slice(0, 1500)}` });
    else {
      const warnings = (r.stdout.match(/^\s*❯ .*$/gm) || []).filter((l) => !/^\s*❯ (hooks|skills|agents|commands):/.test(l));
      for (const w of warnings.slice(0, 10)) out.push({ rule: 'V19', level: 'warning', message: w.trim().slice(0, 300) });
    }
  }
  return out;
}
