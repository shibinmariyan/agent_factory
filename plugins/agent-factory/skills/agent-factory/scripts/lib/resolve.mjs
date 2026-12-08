// Derives everything the author must not write: action levels, active mechanisms and labels, control treatments.
import { classify } from './classify.mjs';
import { factoryVersion } from './catalog.mjs';

export const CATEGORIES = ['read', 'local-write', 'vcs-local', 'vcs-remote', 'package-install', 'network', 'outbound-message',
  'spend', 'deploy', 'publish', 'database', 'delete-outside-scope', 'privilege-change', 'secret-access'];
const LEVELS = ['allowed', 'gated', 'forbidden'];
const BASELINE = Object.fromEntries(CATEGORIES.map((c) => [c,
  ['read', 'local-write', 'vcs-local'].includes(c) ? 'allowed' : ['privilege-change', 'secret-access'].includes(c) ? 'forbidden' : 'gated']));
export const MIN_HOST_VERSION = '2.1.323';

const stricter = (a, b) => (LEVELS.indexOf(a) >= LEVELS.indexOf(b) ? a : b);

/** Categories a workflow's script steps can reach, by declaration and by classifying each command. */
export function stepCategories(spec) {
  const out = [];
  for (const s of spec.steps || []) {
    if (s.kind !== 'script') continue;
    // Classified twice: with every argument as a neutral word, and with every argument at its default.
    const defaults = Object.fromEntries((s.args || []).map((a) => [a.name, a.default]));
    const a = classify((s.command || '').replace(/\{[a-z][a-z0-9]*\}/g, 'ARG'));
    const b = classify((s.command || '').replace(/\{([a-z][a-z0-9]*)\}/g, (_, n) => defaults[n] ?? 'ARG'));
    out.push({ step: s.id, declared: s.category || 'read', found: [...new Set([...a.categories, ...b.categories])].sort(), opaque: a.opaque || b.opaque, unknown: a.unknown || b.unknown });
  }
  return out;
}

export function resolve(spec, catalog) {
  const conflicts = [];
  const shape = spec.shape.type;
  const traits = spec.traits;

  // Organisation policy rules. Each one can only tighten. One the pack cannot meet is a conflict, shown with both sides.
  const rules = spec.policies?.structured || [];
  const policy = { forbiddenPaths: [], neverStore: [], sources: [...new Set(rules.map((r) => r.source))].sort() };
  const allRoles = spec.roles || [];
  const prefix = (glob) => glob.split(/[*?]/)[0];
  for (const rule of rules) {
    const values = rule.values || [], from = `policy (${rule.source})`;
    if (rule.type === 'network' && rule.mode === 'off' && spec.network.mode !== 'off') conflicts.push(`${from} forbids network use, but the pack declares network tools: ${(spec.network.tools || []).map((t) => t.tool).join(', ')}.`);
    if (rule.type === 'network' && rule.mode === 'allowlist') {
      for (const t of spec.network.tools || []) {
        if (!(t.domains || []).length) conflicts.push(`${from} allows only listed domains, but network tool ${t.tool} declares none.`);
        for (const d of t.domains || []) if (!values.some((v) => d === v || d.endsWith(`.${v}`))) conflicts.push(`${from} does not allow the domain ${d}, which network tool ${t.tool} declares.`);
      }
    }
    if (rule.type === 'forbidden-actions' || rule.type === 'gated-actions') for (const v of values) if (!CATEGORIES.includes(v)) conflicts.push(`${from} names "${v}", which is not an action category.`);
    if (rule.type === 'gated-actions' && (rule.approvals || 1) > 1 && !(spec.gates || []).some((g) => g.approvals >= rule.approvals)) conflicts.push(`${from} needs ${rule.approvals} approvals for ${values.join(', ')}, but the pack has no gate with that many approvals.`);
    if (rule.type === 'forbidden-paths') {
      policy.forbiddenPaths.push(...values);
      for (const role of allRoles) for (const w of role.writePaths) for (const v of values) if (prefix(w).startsWith(prefix(v)) || prefix(v).startsWith(prefix(w))) conflicts.push(`${from} forbids changes under ${v}, but role ${role.id} may write ${w}.`);
    }
    if (rule.type === 'forbidden-tools') {
      for (const role of allRoles) for (const t of role.tools) if (values.includes(t)) conflicts.push(`${from} forbids the tool ${t}, which role ${role.id} lists.`);
      for (const t of spec.network.tools || []) if (values.includes(t.tool)) conflicts.push(`${from} forbids the tool ${t.tool}, which the pack declares.`);
    }
    if (rule.type === 'never-store') policy.neverStore.push(...values);
    if (rule.type === 'required-tests') for (const v of values) if (!(spec.tests || []).some((t) => t.id === v || t.kind === v)) conflicts.push(`${from} requires a test "${v}" (an id or a kind), and the pack has none.`);
  }
  policy.forbiddenPaths = [...new Set(policy.forbiddenPaths)].sort();
  policy.neverStore = [...new Set(policy.neverStore)].sort();

  // Action levels: the baseline, tightened by the pack. Loosening is a conflict.
  const actions = {};
  const callers = shape === 'workflow' ? ['pack'] : ['orchestrator', ...(spec.roles || []).map((r) => r.id)];
  for (const who of callers) {
    const own = (spec.roles || []).find((r) => r.id === who)?.actions || {};
    const level = {};
    for (const c of CATEGORIES) {
      level[c] = BASELINE[c];
      for (const [src, asked] of [['actions', spec.actions?.[c]], [`roles.${who}.actions`, own[c]]]) {
        if (!asked) continue;
        if (LEVELS.indexOf(asked) < LEVELS.indexOf(level[c])) conflicts.push(`${src}.${c}: "${asked}" is weaker than "${level[c]}". A pack may only tighten the baseline.`);
        level[c] = stricter(level[c], asked);
      }
      // Organisation policy comes last and only tightens.
      for (const rule of rules) {
        if (rule.type === 'forbidden-actions' && (rule.values || []).includes(c)) level[c] = 'forbidden';
        if (rule.type === 'gated-actions' && (rule.values || []).includes(c)) level[c] = stricter(level[c], 'gated');
      }
    }
    // A role with no write paths is read-only.
    const role = (spec.roles || []).find((r) => r.id === who);
    if (role && role.writePaths.length === 0) level['local-write'] = 'forbidden';
    actions[who] = level;
  }

  // Does the pack need hooks? Roles always do. A workflow does when a non-allowed category, a hidden command or a command no pattern recognises is within reach.
  const reach = new Set();
  for (const s of stepCategories(spec)) { reach.add(s.declared); s.found.forEach((c) => reach.add(c)); if (s.opaque) reach.add('opaque'); if (s.unknown) reach.add('unknown'); }
  for (const t of spec.network?.tools || []) reach.add(t.category || 'network');
  const riskyTraits = traits.usesNetwork || traits.contactsPeople || traits.spendsDeploysPublishes || traits.addsDependencies;
  const needsHooks = shape !== 'workflow' || riskyTraits || [...reach].some((c) => c === 'opaque' || actions.pack?.[c] !== 'allowed');
  const needsRun = shape !== 'workflow' || (spec.gates || []).length > 0;
  const needsPinned = (spec.skills || []).some((s) => s.source === 'pinned');

  const stages = spec.coordination?.stages || [];
  const active = catalog.mechanisms.filter((m) =>
    (!m.shapes || m.shapes.includes(shape)) && (!m.needsHooks || needsHooks) && (!m.needsRun || needsRun) && (!m.needsPinned || needsPinned)
    && (!m.needsVerdict || stages.some((s) => s.verdict)) && (!m.needsOptional || stages.some((s) => s.optional)) && (!m.needsGroup || stages.some((s) => s.group)) && (!m.needsCommitGate || Boolean(spec.coordination?.commitAfter))
    && (!m.needsAnyTrait || m.needsAnyTrait.some((t) => traits[t])));
  const mechanisms = active.map((m) => ({ id: m.id, full: m.full, skill: m.skill }));
  const byId = new Map(active.map((m) => [m.id, m]));

  const order = catalog.order;
  const best = (ids, variant) => ids.map((i) => byId.get(i)[variant]).filter((l) => order.includes(l)).sort((a, b) => order.indexOf(a) - order.indexOf(b))[0];
  const authorNa = new Map((spec.notApplicable || []).map((x) => [x.control, x.reason]));
  const required = new Set((spec.policies?.structured || []).filter((r) => r.type === 'required-standards').flatMap((r) => r.values || []));

  const controls = [];
  for (const std of catalog.standards) {
    for (const c of std.controls) {
      const entry = { id: c.id, standard: std.id === 'checklists' ? c.id : std.id, title: c.title };
      const relevant = c.relevantWhen.includes('always') || c.relevantWhen.some((t) => traits[t]) || required.has(c.id) || required.has(std.id);
      const mine = c.mechanisms.filter((i) => byId.has(i));
      if (!relevant) {
        Object.assign(entry, { treatment: 'not-applicable', skillTreatment: 'not-applicable', reason: `No trait among [${c.relevantWhen.join(', ')}] is set for this pack.` });
      } else if (authorNa.has(c.id)) {
        Object.assign(entry, { treatment: 'not-applicable', skillTreatment: 'not-applicable', reason: `Author: ${authorNa.get(c.id)}` });
      } else {
        let minimum = c.minimum.default;
        for (const [t, lvl] of Object.entries(c.minimum)) if (t !== 'default' && traits[t] && order.indexOf(lvl) < order.indexOf(minimum)) minimum = lvl;
        const full = best(mine, 'full'), skill = best(mine, 'skill');
        const below = (l) => !l || order.indexOf(l) > order.indexOf(minimum);
        entry.minimum = minimum;
        entry.mechanisms = mine;
        entry.treatment = full || 'below-minimum';
        entry.skillTreatment = below(skill) ? 'below-minimum' : skill;
        if (below(full)) conflicts.push(`${c.id} (${c.title}): the pack reaches "${full || 'nothing'}" but the minimum is "${minimum}".`);
        const det = mine.map((i) => byId.get(i).deterministicTest).filter(Boolean);
        const named = (spec.tests || []).filter((t) => (t.controls || []).includes(c.id)).map((t) => t.id);
        entry.tests = [...new Set([...det, ...named])].sort();
        if (c.userResponsibility) entry.userResponsibility = c.userResponsibility;
      }
      controls.push(entry);
    }
  }
  for (const [id] of authorNa) if (!controls.some((c) => c.id === id)) conflicts.push(`notApplicable names "${id}", which is not in the catalog.`);

  const resolved = { catalogVersion: catalog.version, factoryVersion: factoryVersion(), needsHooks, actions, mechanisms, controls };
  if (needsHooks) resolved.minHostVersion = MIN_HOST_VERSION;
  if (rules.length) resolved.policy = policy;
  return { resolved, conflicts };
}
