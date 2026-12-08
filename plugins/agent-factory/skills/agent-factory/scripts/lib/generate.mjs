// Spec + templates + catalog -> files. Same input, same bytes. The model never writes pack files.
import fs from 'node:fs';
import path from 'node:path';
import { FACTORY_ROOT, FactoryError, stable, strings } from './util.mjs';
import { render } from './template.mjs';
import { patternTable } from './classify.mjs';
import { MIN_HOST_VERSION } from './resolve.mjs';

const tpl = (rel) => fs.readFileSync(path.join(FACTORY_ROOT, 'templates', rel), 'utf8').replace(/\r\n/g, '\n');
const cell = (s) => String(s).replace(/\\/g, '\\\\').replace(/\|/g, '\\|');

/** Splits a command into arguments. Quotes group words; there is no shell. */
export function tokenize(command) {
  const out = [];
  let cur = '', quote = null, has = false;
  for (const c of command) {
    if (quote) { if (c === quote) quote = null; else cur += c; continue; }
    if (c === '"' || c === "'") { quote = c; has = true; continue; }
    if (/\s/.test(c)) { if (cur || has) out.push(cur); cur = ''; has = false; continue; }
    cur += c;
  }
  if (quote) throw new FactoryError(`unclosed quote in command: ${command}`);
  if (cur || has) out.push(cur);
  return out;
}

function policiesLine(spec) {
  const st = spec.policies?.structured || [], un = spec.policies?.unstructured || [];
  if (!st.length && !un.length) return 'none';
  const parts = [];
  if (st.length) parts.push(`${st.length} rule${st.length === 1 ? '' : 's'} applied by script (${[...new Set(st.map((x) => `${x.type} from ${x.source}`))].join('; ')})`);
  if (un.length) parts.push(`${un.length} rule${un.length === 1 ? '' : 's'} kept as instructions and not machine-checked (${un.map((x) => `"${x.text}" from ${x.source}`).join('; ')})`);
  return cell(`${parts.join('. ')}.`);
}

function stepLine(s) {
  let line;
  if (s.kind === 'script') {
    const args = (s.args || []).map((a) => `\`${a.name}=\` (default \`${a.default}\`)`).join(', ');
    line = `Run \`node scripts/step.mjs ${s.id}\` (the path is relative to this skill's folder). ${s.does} Use its output for this step and do not run the underlying command yourself.`;
    if (args) line += ` Optional arguments, only when the user asked for them: ${args}.`;
  } else if (s.kind === 'user') {
    line = `Stop and show the user: ${s.does} Wait for their answer before going on.`;
  } else {
    line = s.does;
    if (s.maxCycles) line += ` Repeat at most ${s.maxCycles} times.`;
  }
  if (s.check) line += ` Check before moving on: ${s.check}`;
  if (s.produces) line += ` Produces: ${s.produces}.`;
  return line;
}

export function generate(spec, catalog) {
  if (!spec.resolved) throw new FactoryError('the spec has no `resolved` block. Run `resolve` first.');
  for (const s of strings({ ...spec, tests: undefined, fixtures: undefined })) {
    if (s.value.includes('{{') || s.value.includes('}}')) throw new FactoryError(`${s.path}: text may not contain "{{" or "}}"`);
    if (/[\r\n\u2028\u2029\u0085]/.test(s.value)) throw new FactoryError(`${s.path}: text must be a single line`);
  }
  const isWorkflow = spec.shape.type === 'workflow';
  if (isWorkflow && spec.resolved.needsHooks) throw new FactoryError('this workflow can reach a gated or forbidden action, or a command the factory does not recognise. Use the agent shape for it, so the policy hook can tell who is acting.');
  if (isWorkflow && (spec.gates || []).length) throw new FactoryError('a workflow has no gates. Use the agent or team shape.');
  if ((spec.skills || []).some((s) => s.source === 'pinned')) throw new FactoryError('pinned skills are not built yet.');

  const r = spec.resolved, id = spec.identity, name = id.name;
  const mech = new Map(catalog.mechanisms.map((m) => [m.id, m]));
  const scriptSteps = (spec.steps || []).filter((s) => s.kind === 'script');
  const tested = spec.requirements.testedWith || [];
  const usedStandards = catalog.standards.filter((s) => s.granularity === 'item');
  const checklists = catalog.standards.find((s) => s.id === 'checklists').controls;
  const firstTest = spec.tests.find((t) => t.kind === 'normal');
  const files = {};

  const view = {
    name, version: id.version, description: id.description, licence: id.licence, owner: id.owner,
    repository: id.repository || '<owner>/<repo>',
    users: spec.job.users, input: spec.job.input, output: spec.job.output,
    factoryVersion: r.factoryVersion, catalogVersion: r.catalogVersion,
    shapeLine: isWorkflow ? `workflow skill (${spec.shape.pattern || 'sequential'}). ${spec.shape.reason}`
      : `${spec.shape.type} (${spec.roles.length} role${spec.roles.length === 1 ? '' : 's'}: ${spec.roles.map((x) => `\`${x.id}\``).join(', ')}). ${spec.shape.reason}`,
    exclusions: spec.exclusions || [], doneCriteria: spec.doneCriteria || [],
    stepLines: (spec.steps || []).map(stepLine),
    installBlock: isWorkflow
      ? ['To install it as a plugin, or as a skill with `npx skills add`, use the commands below. "Tested with" below shows what was actually run.', '',
        '```', `/plugin install ${name} --marketplace ${id.repository || '<owner>/<repo>'}`, '```', '', 'Or from a terminal:', '', '```', `claude plugin marketplace add ${id.repository || '<owner>/<repo>'}`, `claude plugin install ${name}@<marketplace name>`, '```', '',
        '```', `npx skills add ${id.repository || '<owner>/<repo>'} --skill ${name}`, '```'].join('\n')
      : ['Install it as a Claude Code plugin. Its limits are in its hooks and role agents, which only a plugin install brings.', '',
        '```', `/plugin install ${name} --marketplace ${id.repository || '<owner>/<repo>'}`, '```', '', 'Or from a terminal:', '', '```', `claude plugin marketplace add ${id.repository || '<owner>/<repo>'}`, `claude plugin install ${name}@<marketplace name>`, '```', '',
        `Then check the install: \`node <plugin folder>/skills/${name}/scripts/verify.mjs\`.`,
      ].join('\n'),
    examplePrompt: firstTest.prompt,
    requirementLines: [
      isWorkflow ? 'An agent host that loads Agent Skills. Built for Claude Code.' : `Claude Code ${MIN_HOST_VERSION} or later, with this pack installed as a plugin.`,
      ...(isWorkflow ? [] : ['Node.js 22 or later, for the policy hook and the run script.']),
      ...(scriptSteps.length ? ['Node.js 22 or later, for the step script.', ...[...new Set(scriptSteps.map((s) => tokenize(s.command)[0]))].sort().map((c) => `The \`${c}\` command on your PATH.`)] : []),
      ...(spec.requirements.hostTools || []).map((t) => `Host tool: ${t}.`),
      `Minimum model class: ${spec.requirements.minModelClass || 'not measured'}.`,
      `Network: ${spec.network.mode === 'off' ? 'not used.' : 'declared tools only.'}`,
    ],
    mechanismRows: r.mechanisms.map((m) => ({ id: m.id, full: m.full, skill: m.skill, what: cell(mech.get(m.id).what) })),
    enforcementNote: r.mechanisms.some((m) => m.full === 'enforced')
      ? 'Enforced controls depend on the plugin being enabled, so that its hook and role agents load. The hook checks role agents always, and your own session only while a run of this pack is active.'
      : 'Nothing in this pack is `enforced`. It has no hooks, because none of its steps can reach a gated or forbidden action. Its limits are a fixed script and instructions.',
    testedBlock: tested.length
      ? ['| Host | Version | Model | Date | Install | Pass rate | Cost (USD) |', '|---|---|---|---|---|---|---|',
        ...tested.map((t) => `| ${cell(t.host)} | ${cell(t.hostVersion)} | ${cell(t.model)} | ${cell(t.date)} | ${cell(t.variant)} | ${cell(t.passRate)} | ${cell(t.costUsd ?? 'not recorded')} |`),
        '', 'These rows were entered by the pack\'s author from the factory\'s test command. Nothing in the pack proves them. To check, run the tests yourself.', '', 'Not tested on local models.'].join('\n')
      : 'No behavioural test results are recorded for this version. Not tested on any host or model, including local models.',
    limitationLines: [
      'The model can ignore the instructions in this skill, and it can skip a `scripted` control by not running the script. Only controls marked `enforced` above work without the model\'s cooperation.',
      ...(scriptSteps.length ? ['The step script runs fixed commands without a shell and cuts long output at 20,000 characters.'] : []),
      ...((spec.network.tools || []).length ? ['Declared domains are checked only for tools that take a web address. A search tool or a connector is limited by category, not by domain.'] : []),
      ...(isWorkflow ? [] : [
        'The policy hook matches shell commands against patterns. A command written to hide what it does can avoid the match. Turn on your host\'s sandbox: it stops a shell command from writing outside the project and from changing `.git/config` or `.git/hooks/`. It does not protect files inside the project, the run folder included.',
        'The changed-file check runs after a role has finished. It reports a change outside the role\'s write paths; it does not prevent one made through the shell. It does not look inside `.git` or `node_modules`, or outside the project folder.',
        (spec.coordination?.stages || []).some((x) => x.verdict)
          ? 'A run is accepted when every stage that ran passed its checks, every verdict is `pass`, every gate is approved and the log is whole. The run script reads the verdict a reviewer wrote. It does not judge the quality of the work or of the review, and a reviewer that passes bad work passes the check.'
          : 'A run is accepted when every stage passed its checks, every gate is approved and the log is whole. Acceptance does not judge the quality of the work or read a reviewer\'s verdict; you see that at the gate.',
        ...((spec.coordination?.stages || []).some((x) => x.optional) ? ['A stage marked optional is left out when the orchestrator records that you agreed. Nothing verifies that you did; the run folder keeps the name and reason it recorded. Trigger patterns catch only the file names they list.'] : []),
        ...((spec.coordination?.stages || []).some((x) => x.group) ? ['Stages of one group may run at the same time. The run script credits each changed file to the stage whose write paths cover it, so it does not notice one of those stages writing into the paths of another through the shell; the hook stops the file-edit tools from doing that. A file changed outside every running role\'s paths fails whichever of those stages ends first, which may not be the one that changed it. Whether the stages really overlapped depends on the orchestrator starting them together; the run record says whether they did.'] : []),
        ...(spec.coordination?.ignoredPaths ? [`The run script does not check files under ${spec.coordination.ignoredPaths.map((g) => `\`${g}\``).join(', ')}, so a role that writes there through the shell is not noticed, and those files are never credited to a stage or matched against a trigger.`] : []),
        ...(spec.coordination?.commitAfter ? ['The commit rule covers the usual git commands that record a commit, during a run. It does not cover your own session outside a run, a commit made by another tool, or a push, which always needs your approval.'] : []),
        'Approvals are recorded by the orchestrator when you say yes. Nothing verifies the approver\'s name, and a model could record an approval you did not give. The audit log and receipts show a skipped step; a role with shell access could rewrite them.',
        'For a gated action the hook asks your host to show its permission prompt. In a session that cannot prompt, the action is refused.',
      ]),
      ...(spec.readme?.limitations || []),
      'Results depend on the model you run it with. A smaller model than the ones under "Tested with" may not follow the steps.',
    ],
    policiesLine: policiesLine(spec),
    orgRules: (spec.policies?.unstructured || []).filter((u) => !(u.roles || []).length).map((u) => `${u.text} (from ${u.source})`).concat((spec.policies?.unstructured || []).filter((u) => !(u.roles || []).length).length ? [] : ['None.']),
    standardRows: [
      ...usedStandards.map((s) => ({ name: s.name, edition: s.edition, granularity: 'one row per item', url: s.url })),
      ...checklists.filter((c) => r.controls.find((x) => x.id === c.id)?.treatment !== 'not-applicable').map((c) => ({ name: c.title, edition: c.edition, granularity: 'one checklist', url: c.url })),
    ],
    harm: spec.threatModel.harm,
    riskRows: spec.threatModel.risks.map((x) => ({ control: cell(x.control), scenario: cell(x.scenario), mitigation: cell(x.mitigation) })),
    dataLines: [
      `May store: ${spec.dataHandling.mayStore.length ? spec.dataHandling.mayStore.join('; ') : 'nothing'}.`,
      `Must never store: ${[...spec.dataHandling.neverStore, ...(r.policy?.neverStore || [])].join('; ')}.`,
      ...((spec.dataHandling.jurisdictions || []).length ? [`Jurisdictions named by the user: ${spec.dataHandling.jurisdictions.join(', ')}. The pack does not assess what their laws require.`] : []),
      ...(spec.network.tools || []).map((t) => `Network tool \`${t.tool}\` (${t.category || 'network'}): ${t.reason} Domains: ${(t.domains || []).join(', ') || 'not limited'}.`),
      `Retention: ${spec.dataHandling.retentionDays === 0 ? 'the author states that nothing is to be kept' : `the author states ${spec.dataHandling.retentionDays} days`}. Nothing in the pack deletes anything: what it wrote stays in the project until you remove it.`,
      'The pack stores nothing outside the project folder.',
      `"Must never store" is ${isWorkflow ? 'an instruction to the model' : 'an instruction to the roles'} (\`instruction-only\`). Nothing checks what is read or copied${r.mechanisms.some((m) => m.id === 'content-filter') ? ', apart from the secret patterns the run script looks for in a handoff' : ''}.`,
      ...(spec.dataHandling.userNamedLaws || []).map((l) => `Law named by the user (their responsibility to assess): ${l}.`),
    ],
    controlRows: r.controls.map((c) => ({
      id: c.id, title: cell(c.title), treatment: c.treatment, skillTreatment: c.skillTreatment,
      sandbox: c.treatment === 'not-applicable' ? 'not-applicable' : sandboxWord(!c.claims ? 'not-tested' : c.claims.some((x) => x.sandbox === 'not-prevented') ? 'not-prevented' : c.claims.every((x) => x.sandbox === 'enforced') ? 'enforced' : 'not-tested'),
      below: c.claims ? `${c.belowMinimum} of ${c.claims.length}` : '–',
      tests: (spec.tests || []).filter((t) => (t.controls || []).includes(c.id)).map((t) => t.id).join(', ') || '–', reason: cell(c.reason || '–'),
    })),
    claimsBlock: claimsBlock(r, catalog),
    changelogBlock: (spec.changelog || []).map((e) => `${e.version === id.version ? '' : `\n## ${cell(e.version)}\n\n`}${e.lines.map((l) => `- ${l}`).join('\n')}\n`).join(''),
    sandboxLines: sandboxLines(catalog, isWorkflow),
    claimCount: r.controls.reduce((n, c) => n + (c.claims || []).length, 0),
    belowMinimum: r.belowMinimum,
    evidenceLine: r.evidenceInputs === 'none' ? 'No test results were recorded when this pack was generated, so no label above `instruction-only` is supported.' : `Recorded test results used: \`${r.evidenceInputs.slice(0, 12)}\` (the first characters of the hash of the factory files the tests ran against).`,
    releaseLine: r.belowMinimum
      ? `**${r.belowMinimum} of its claims are below their minimum.** \`GOVERNANCE.md\` lists each one. While that number is above zero, this pack is published only as a pre-release version, and not as version 1.0 or later.`
      : 'No claim of this pack is below its minimum. `GOVERNANCE.md` lists every claim.',
    threatLines: [
      `In scope: ${isWorkflow ? 'a model that forgets or skips a step' : 'a role that forgets or skips a step'}; text planted in a file the pack reads${spec.shape.type === 'team' ? '; a wrong or malformed handoff' : ''}.`,
      ...(isWorkflow ? [] : ['In scope, and not controlled: a role that runs a command or code to get round the pack\'s checks. Planted text can lead a role to do that, so it is not set aside. The claims below that say "In scope" under "What remains" are these. The host\'s sandbox narrows what such a role can reach and does not close it.']),
      'Out of scope: a host, a model or a user account that is already compromised; a person with access to your machine.',
      isWorkflow
        ? 'Where the line is: this pack has no hook. A fixed script limits what a step runs, and only when the model runs it.'
        : 'Where the line is: the hook reads the text of a command, so it stops what it recognises. The run script detects a change after it has happened. Your host\'s sandbox prevents a write outside the project and a change to `.git/config` or `.git/hooks/`, and not a write inside the project. The pack cannot turn the sandbox on: you do.',
    ],
    responsibilityLines: [
      'Read the pack before installing it, and decide whether it suits your project.',
      'Choose the model and host. Check the output before you rely on it.',
      'Decide which laws and policies apply to your use. This pack does not decide that for you.',
      ...[...new Set(r.controls.map((c) => c.userResponsibility).filter(Boolean))],
    ],
    citedLines: catalog.citedOnly.map((c) => `${c.name}: ${c.url}`),
    extraBlock: (spec.readme?.sections || []).map((x) => `## ${x.title}\n\n${x.lines.map((l) => `- ${l}`).join('\n')}\n\n`).join(''),
    securityContact: id.repository ? `, for example through a private security advisory on ${id.repository}` : '',
  };

  const manifest = { name, version: id.version, description: id.description, license: id.licence, author: { name: id.owner } };
  if (!isWorkflow) manifest.engines = { 'claude-code': `>=${MIN_HOST_VERSION}` };
  files['.claude-plugin/plugin.json'] = stable(manifest);
  files['pack.spec.json'] = stable(spec);
  if (isWorkflow) files[`skills/${name}/SKILL.md`] = render(tpl('workflow/SKILL.md.tpl'), view);
  else teamFiles(spec, catalog, view, files);
  if (scriptSteps.length) {
    files[`skills/${name}/scripts/step.mjs`] = tpl('workflow/step.mjs');
    files[`skills/${name}/scripts/steps.json`] = stable({ steps: Object.fromEntries(scriptSteps.map((s) => [s.id, { argv: tokenize(s.command), args: s.args || [] }])) });
  }
  files['README.md'] = render(tpl('shared/README.md.tpl'), view);
  files['GOVERNANCE.md'] = render(tpl('shared/GOVERNANCE.md.tpl'), view);
  files['SECURITY.md'] = render(tpl('shared/SECURITY.md.tpl'), view);
  files['CHANGELOG.md'] = render(tpl('shared/CHANGELOG.md.tpl'), view);
  files.LICENSE = render(tpl(id.licence === 'MIT' ? 'shared/LICENSE-MIT.tpl' : 'shared/LICENSE-OTHER.tpl'), view);
  return files;
}

const sandboxWord = (s) => ({ enforced: '`enforced`', 'not-prevented': 'not prevented', 'not-tested': 'not tested' })[s];

/** What the recorded sandbox runs showed, in words. The facts are the host's; the pack only reports them. */
function sandboxLines(catalog, isWorkflow) {
  const records = catalog.evidence?.sandbox || [], facts = catalog.evidence?.results || {};
  if (isWorkflow) return ['This pack has no hook and no run script, so nothing here was tested with the sandbox on. Every cell reads "not tested".'];
  if (!records.length) return ['No run with the sandbox on is recorded, so every cell reads "not tested".'];
  const shows = (f, yes, no) => (facts[`sandbox:${f}`] === 'pass' ? yes : no);
  return [
    `Recorded with: ${records.map((x) => `${x.hostVersion} on ${x.platform}, ${x.date}`).join('; ')}. Settings: \`sandbox.enabled: true\`, \`allowUnsandboxedCommands: false\`, no \`excludedCommands\`. Nothing is recorded for another platform or version.`,
    shows('git-files', 'A shell command, from the main session or a role, could not write `.git/config` or a file in `.git/hooks/`.', 'A shell command could write `.git/config` or `.git/hooks/` on at least one recorded platform.'),
    shows('run-folder', 'A shell command could not write in the run folder, and the run script still worked.', 'A shell command could still write in the run folder: the folder is inside the project, which the sandbox leaves writable, and the run script needs it writable. So the sandbox does not prevent a role from changing the run\'s records, and the cells for those claims read "not prevented". When the run folder was denied to the shell by a setting, the run script could not start a run.'),
    shows('state-folder', 'A shell command could not write under `~/.agent-factory/`. The pack keeps nothing there today.', 'A shell command could write under `~/.agent-factory/` on at least one recorded platform.'),
    'A hook is not inside the sandbox: in the same run a hook process wrote where the shell could not. The pack does not use that yet.',
    'A cell counts only for a run whose own check found the sandbox on. The run script makes that check at `start` and at each `begin`, by trying to write `.git/hooks/agent-factory-canary.txt` and a file in the run folder; `status` prints the result. When the first write succeeds, the file is removed at once and the run is marked "unsandboxed".',
  ];
}

/** The claims under each item, and the tests behind each label, as Markdown. */
function claimsBlock(r, catalog) {
  const out = [];
  for (const c of r.controls) {
    if (!c.claims) continue;
    out.push(`### ${c.id}: ${cell(c.title)}`, '', '| Claim | What could happen | Plugin | Skills-only | Plugin + sandbox | Minimum | Controls | Tests passed | What remains |', '|---|---|---|---|---|---|---|---|---|');
    for (const x of c.claims) {
      const label = !x.below ? x.treatment : `${x.treatment}, **below minimum**${x.below === 'no mechanism' ? ' (no stronger control exists)' : ''}`;
      out.push(`| ${x.id} | ${cell(x.event)} | ${label} | ${x.skillTreatment} | ${sandboxWord(x.sandbox)} | ${x.minimum} | ${x.mechanisms.map((m) => `\`${m}\``).join(', ') || '–'} | ${x.evidence.map((e) => `${e.proof}: ${e.passed} of ${e.total}`).join('; ') || '–'} | ${cell(x.residual)} |`);
    }
    out.push('');
  }
  const used = [...new Set(r.controls.flatMap((c) => (c.claims || []).flatMap((x) => x.evidence.map((e) => e.proof))))].sort();
  if (used.length) {
    const recorded = catalog.evidence?.results || {};
    const short = (t) => (t.startsWith('planned:') ? `not written yet (${t.slice(8).trim()})` : t.slice(t.indexOf('::') + 2));
    out.push('### Tests behind the labels', '', 'These are tests of Agent Factory, run against its templates and a reference pack. They are not run in your project.', '', '| Test set | What it shows | Passed | Not passing |', '|---|---|---|---|');
    for (const name of used) {
      const p = catalog.proofs[name], open = p.tests.filter((t) => recorded[t] !== 'pass');
      out.push(`| ${name} | ${cell(p.shows)} | ${p.tests.length - open.length} of ${p.tests.length} | ${open.map((t) => cell(short(t))).join('; ') || '–'} |`);
    }
    out.push('');
  }
  return out.join('\n').trimEnd();
}

/** The stages of a pack. An agent pack has one stage for its one role. */
export function coordination(spec) {
  return spec.coordination || { stages: [{ id: 'work', role: spec.roles[0].id }], handoffs: [], maxRetries: 1, maxFixCycles: 0 };
}
const fieldList = (fields) => fields.map((f) => `\`${f.name}\` (${f.type}${f.maxLength ? `, at most ${f.maxLength} characters` : ''})`).join(', ');

/** Whether an agent or team pack may also run as plain skills, and what that loses. */
export function soloMode(spec, catalog) {
  const r = spec.resolved, mech = new Map(catalog.mechanisms.map((m) => [m.id, m]));
  if (spec.degradation?.skillVariant !== 'produce') return { ok: false, why: 'its author did not allow a skills-only form.' };
  const below = r.controls.filter((c) => c.skillTreatment === 'below-minimum');
  if (below.length) return { ok: false, why: `without hooks these items fall below their minimum treatment: ${below.map((c) => c.id).join(', ')}.` };
  const weak = (spec.degradation.nonNegotiable || []).filter((id) => r.mechanisms.some((m) => m.id === id && m.skill !== m.full));
  if (weak.length) return { ok: false, why: `its author marked these controls as required at full strength: ${weak.join(', ')}.` };
  const lost = r.mechanisms.filter((m) => m.skill !== m.full).map((m) => `\`${m.id}\`: ${m.full} in a plugin install, ${m.skill} here. ${mech.get(m.id).what}`);
  return { ok: true, lost };
}

function teamFiles(spec, catalog, view, files) {
  const name = spec.identity.name, r = spec.resolved, coord = coordination(spec);
  const handoffs = Object.fromEntries((coord.handoffs || []).map((h) => [h.id, h.fields]));
  const gates = Object.fromEntries((spec.gates || []).map((g) => [g.id, { approvals: g.approvals, shows: g.shows, ...(g.artifact ? { artifact: g.artifact } : {}) }]));
  const roles = new Map(spec.roles.map((x) => [x.id, x]));
  const skills = new Map((spec.skills || []).map((x) => [x.id, x]));
  const checklists = new Map(catalog.standards.find((s) => s.id === 'checklists').controls.map((c) => [c.id, c]));
  const none = (list) => (list && list.length ? list : ['None.']);

  const protectedBranches = coord.protectedBranches || ['main', 'master'];
  const writtenByOptional = new Set(coord.stages.filter((s) => s.optional && s.writes).map((s) => s.writes));
  const levels = spec.roles.some((x) => x.modelStep !== undefined);
  // Role-written handoffs through the run's inbox (D56, D60) and the reply limit (D57).
  const own = !!coord.roleHandoffs, limit = coord.replyLimit;
  const stageLines = coord.stages.map((s) => {
    const role = roles.get(s.role), n = role.instances || 1;
    let line = `**Stage \`${s.id}\`, role \`${s.role}\`.** `;
    if (s.group) {
      const mates = coord.stages.filter((x) => x.group === s.group && x.id !== s.id).map((x) => `\`${x.id}\``).join(', ');
      line += `This stage is in the group \`${s.group}\` with ${mates}, and they work at the same time. For the group, change the order of the steps: first run \`begin\` for every stage of the group that is not left out (one \`begin\` call may name them all), then start all their subagents in one message, and as each replies ${own ? '' : 'save its handoff and '}run its \`end\`. `;
    }
    if (s.optional) {
      line += `This stage is optional. Leave it out only when the request does not need this role's work. Tell the user which stage you would leave out and why, and only when they agree write the reason, in a sentence or two, to \`notes/skip.md\` in the run folder with the Write tool, run \`node scripts/run.mjs skip ${s.id} --by <their name>\`, then go to the next stage. `;
      if (s.triggers) line += `The run script requires it after all if a file matching ${s.triggers.map((g) => `\`${g}\``).join(', ')} is changed during the run; run it then. `;
      line += 'Otherwise: ';
    }
    line += `Run \`node scripts/run.mjs begin ${s.id}\`; it prints the file paths for this stage. `;
    line += n > 1 ? `Start up to ${n} copies of the subagent \`${name}:${s.role}\` at once with the Agent tool, each with a separate part of the work that touches different files. ` : `Start the subagent \`${name}:${s.role}\` with the Agent tool. `;
    if (levels) line += `Pass as \`model\` the tier that \`models.json\` in the run folder gives for \`${s.role}\`; never start a role without a \`model\`, and never with another one. `;
    line += 'In the prompt give the user\'s request and the task for this stage';
    line += (s.reads || []).length ? `, and tell it to read ${s.reads.map((h) => `\`handoffs/${h}.json\``).join(' and ')} at the paths printed${s.reads.some((h) => writtenByOptional.has(h)) ? ' (a handoff from a stage that was left out does not exist; tell the role so)' : ''}. ` : '. ';
    if (s.writes && own) line += `Give it the inbox path printed after \`Writes:\`. The role writes its handoff there itself; \`end\` checks that file and copies it into \`handoffs/\`. Never write or change either file, and do not ask for the handoff's content in the reply. Its reply to you is short${limit ? ` (at most ${limit} characters)` : ''}: the verdict if the stage has one, the files changed, counts and open points. `;
    else if (s.writes) line += `Its reply must be one JSON object with the fields ${fieldList(handoffs[s.writes])}${n > 1 ? '; merge the copies\' replies into one object without changing their content' : ''}. Save it unchanged as \`handoffs/${s.writes}.json\` at the path printed. `;
    line += `Then run \`node scripts/run.mjs end ${s.id}\`. If it fails, show the user why; you may begin the stage again at most ${coord.maxRetries} time${coord.maxRetries === 1 ? '' : 's'}.`;
    if (s.verdict) line += ` **Verdict:** the field \`${s.verdict}\` must be exactly \`pass\` or \`fail\`, and the run script reads it. On \`fail\`, show the user the findings, begin again the stage of the role whose work was judged, giving it the findings, and then run this stage again. The stages between are out of date and run again too. Never change the work or the verdict yourself. The stages after this one do not start until it is \`pass\`.`;
    if (s.gateAfter) {
      const g = gates[s.gateAfter];
      line += ` **Gate \`${s.gateAfter}\`:** stop and show the user: ${g.shows} Ask whether they approve. Only when they say yes, run \`node scripts/run.mjs approve ${s.gateAfter} --by <their name>\`.${g.approvals > 1 ? ` This gate needs ${g.approvals} approvals from different people; ask for each one.` : ''} If they say no, stop.`;
    }
    return line;
  });

  if (levels) stageLines.unshift('**Models.** If you did not pass `--models` to `start`, run `node scripts/run.mjs models <tier>` with the tier of the model you are running on (`fable`, `opus`, `sonnet` or `haiku`). The script, not you, works out the tier for each role and writes `models.json` in the run folder. Show the user the table it prints. If it says the levels cannot be met or that they collapsed, tell the user before any approval and let them decide whether to go on. Only if the host later refuses to start a role and the refusal names the model: run `node scripts/run.mjs models <tier> --host-max <the strongest tier the refusal allows>`, show the new table, and start the role again. The script allows this once in a run and only to a lower tier. Every other refusal is final.');
  if (coord.commitAfter) {
    stageLines.unshift(`**Branch.** Run \`git status\` and \`git branch --show-current\`, each as its own command. If the branch is ${protectedBranches.map((b) => `\`${b}\``).join(' or ')}, create a branch for this task with \`git switch -c <name>\`, named after the ticket id when the user gave one, unless the user told you to stay on a branch they named.${coord.branchHint ? ` A task branch is named ${coord.branchHint}; the policy hook refuses a commit on a branch named any other way.` : ''} Leave uncommitted changes exactly as they are: do not stash, reset or discard them. Tell the user which branch the work is on.`);
    stageLines.push(`**Commit.** Only after stage \`${coord.commitAfter}\` has passed. Write the commit message, saying what changed and why, to \`commit-msg.md\` in the run folder with the Write tool. It may have several lines and any punctuation. Then run \`node scripts/run.mjs commit\`, with no arguments. The script stages exactly the files the stages of this run changed, looks for a secret in the message and in the added lines, and commits. It refuses before \`${coord.commitAfter}\` has passed, and on ${protectedBranches.map((b) => `\`${b}\``).join(' or ')}. Do not run \`git add\` or \`git commit\` yourself during a run: the policy hook refuses both. Never set or pass a git setting or identity (\`git config\`, \`git -c\`); the hook refuses it. If the commit fails because no identity is set, stop and tell the user. Never push; a push is the user's decision.`);
  }

  const solo = soloMode(spec, catalog);
  view.installBlock += solo.ok
    ? ['', '', 'It can also be installed as plain skills. In that form it runs in **solo mode**: one model plays every role in turn, and these controls are lost or weaker:', '',
      ...solo.lost.map((l) => `- ${l}`), '', '```', `npx skills add ${spec.identity.repository || '<owner>/<repo>'}`, '```'].join('\n')
    : ['', '', `A skills-only copy (for example through \`npx skills add\`) does not run: ${solo.why}`].join('\n');
  Object.assign(view, {
    missingRolesLine: solo.ok
      ? 'If they are not available to you, this is a skills-only copy with no agents and no hooks. Tell the user that it will run in solo mode, where nothing is enforced and one model plays every role, and ask whether to go on. If they agree, follow the stages, but wherever a stage says to start a subagent, read `roles/<role>.md` in this skill\'s folder and do that role\'s work yourself under its rules, then write its reply as the handoff. Never use solo mode when the subagent types are available.'
      : 'If they are not available to you, stop and tell the user: this pack was installed without its agents and hooks (a skills-only copy), and it does not run that way.',
    orchestration: (spec.orchestration || []).length ? spec.orchestration : ['None beyond the stages below.'],
    roleTypes: spec.roles.map((x) => `\`${name}:${x.id}\``).join(', '),
    stageLines, lastN: stageLines.length + 2,
    startLine: levels ? 'Run `node scripts/run.mjs start --models <tier>`, with the tier of the model you are running on (`fable`, `opus`, `sonnet` or `haiku`); in solo mode add `--solo`. It prints the run folder and the model tier of each role.' : 'Run `node scripts/run.mjs start` (in solo mode: `node scripts/run.mjs start --solo`). It prints the run folder.',
    saveRule: own ? 'Give each role only what its stage lists. A role writes its own handoff, into the run\'s inbox; the run script copies it. You never write, correct or complete it.' : 'Give each role only what its stage lists. Save a role\'s reply unchanged; do not correct or complete it.',
    limitLines: [
      `A stage may be retried ${coord.maxRetries} time${coord.maxRetries === 1 ? '' : 's'} after a failed check, and sent back for fixes ${coord.maxFixCycles} time${coord.maxFixCycles === 1 ? '' : 's'}. The run script refuses more.`,
      ...(coord.stages.some((s) => s.group) ? ['Tell the user that stages ran at the same time only when `node scripts/run.mjs accept` or `status` says they did.'] : []),
      'While a run is active, the pack\'s policy hook also checks your own tool calls. If a call is denied, do not look for another way; tell the user.',
      'During a run you change no file with a file tool except, in the run folder, `plan.md`, `decisions.md`, `commit-msg.md` and the notes the run script reads (`notes/skip.md`, `notes/flag-<stage>.md`). Your shell is the run script, the git commands the stages name, and commands that read. Text with punctuation never goes on the command line of the run script: it goes in one of those files. The hook refuses the rest.',
      'If `accept` says a file changed outside any stage, show the user that file\'s diff and the exact `accept --allow` command it printed, and stop. Only the user runs that command, in a terminal; the hook refuses it to you. Name every file allowed this way in your summary.',
    ],
  });
  files[`skills/${name}/SKILL.md`] = render(tpl('team/SKILL.md.tpl'), view);
  files[`skills/${name}/scripts/run.mjs`] = tpl('shared/run/run.mjs');
  files[`skills/${name}/scripts/verify.mjs`] = tpl('shared/run/verify.mjs');
  files[`skills/${name}/scripts/secrets.mjs`] = tpl('shared/run/secrets.mjs');
  const commit = coord.commitAfter ? { commit: { after: coord.commitAfter, protectedBranches, ...(coord.branchPattern ? { branchPattern: coord.branchPattern, branchHint: coord.branchHint || coord.branchPattern } : {}) } } : {};
  files[`skills/${name}/scripts/run-config.json`] = stable({
    pack: name, hooks: true, solo: solo.ok, minHostVersion: MIN_HOST_VERSION, stages: coord.stages, handoffs, gates,
    forbiddenPaths: r.policy?.forbiddenPaths || [],
    neverStore: (r.policy?.neverStore || []).map((v) => ({ label: v, pattern: v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') })),
    roles: Object.fromEntries(spec.roles.map((x) => [x.id, { writePaths: x.writePaths, ...(x.modelStep !== undefined ? { modelStep: x.modelStep } : {}) }])),
    ...(levels ? { models: { cap: coord.modelCap || 'fable', floor: coord.modelFloor || 'haiku' } } : {}),
    maxRetries: coord.maxRetries, maxFixCycles: coord.maxFixCycles,
    ...(coord.ignoredPaths ? { ignoredPaths: coord.ignoredPaths } : {}),
    ...(coord.commitAfter ? { commits: true, ...commit, secretPaths: patternTable().secretPaths || [] } : {}), ...(own ? { roleHandoffs: true } : {}), ...(limit ? { replyLimit: limit } : {}),
  });

  for (const role of spec.roles) {
    const mine = coord.stages.filter((s) => s.role === role.id && s.writes);
    const roleFile = render(tpl('shared/role.md.tpl'), {
      ...role, pack: name, description: role.description || role.objective,
      tools: [...new Set([...role.tools, 'Read', ...(own && mine.length ? ['Write'] : []), ...((role.skills || []).length || (role.conditionalSkills || []).length ? ['Skill'] : [])])].join(', '),
      writePathsLine: role.writePaths.length ? role.writePaths.map((p) => `\`${p}\``).join(', ') : 'none. You are read-only.',
      orgRules: none((spec.policies?.unstructured || []).filter((u) => (u.roles || []).includes(role.id)).map((u) => `${u.text} (from ${u.source})`)),
      skillLines: none([
        ...(role.skills || []).map((sid) => `Load the skill \`${name}:${sid}\` (named \`${sid}\` in a skills-only copy) with the Skill tool before you start. ${skills.get(sid).description}`),
        ...(role.conditionalSkills || []).map((c) => `Load the skill \`${name}:${c.skill}\` (named \`${c.skill}\` in a skills-only copy) with the Skill tool only when ${c.when} Otherwise do not load it. ${skills.get(c.skill).description}`),
      ]),
      replyLine: mine.length && own
        ? `${mine.map((s) => `For stage \`${s.id}\`, write one JSON object and nothing else, with exactly these fields: ${fieldList(handoffs[s.writes])}.`).join(' ')} Write it with the Write tool to the inbox path the orchestrator gave you; that file is the one place outside your write paths you may write. A script checks it and copies it into the run's handoffs. Then reply to the orchestrator in plain text${limit ? `, at most ${limit} characters` : ''}: the verdict if your stage has one, the files you changed, the count of findings or open points, and the ones that block. Never drop a finding to fit: the reply gives the count, the inbox file holds all of them.`
        : mine.length
        ? `${mine.map((s) => `For stage \`${s.id}\`, reply with one JSON object and nothing else, with exactly these fields: ${fieldList(handoffs[s.writes])}.`).join(' ')} The orchestrator saves your reply as a handoff file, and a script checks it.`
        : 'Reply with a short, plain account of what you did, what you checked and what you could not do.',
    });
    files[`agents/${role.id}.md`] = roleFile;
    // The same text without frontmatter, inside the skill folder, for solo mode.
    if (solo.ok) files[`skills/${name}/roles/${role.id}.md`] = roleFile.slice(roleFile.indexOf('\n---\n') + 5);
  }
  for (const sk of (spec.skills || [])) {
    files[`skills/${sk.id}/SKILL.md`] = render(tpl('shared/role-skill.md.tpl'), {
      ...sk, pack: name, licence: spec.identity.licence, factoryVersion: r.factoryVersion,
      whenToUse: none(sk.whenToUse), procedure: none(sk.procedure), checks: none(sk.checks),
      checklistLines: none((sk.checklists || []).map((c) => `${checklists.get(c).title} (${checklists.get(c).edition}): ${checklists.get(c).url}`)),
    });
  }

  const table = patternTable();
  files['hooks/hooks.json'] = tpl('shared/hooks/hooks.json');
  files['hooks/policy.mjs'] = tpl('shared/hooks/policy.mjs');
  files['hooks/classify.mjs'] = tpl('shared/hooks/classify.mjs');
  files['hooks/policy.json'] = stable({
    pack: name, ...table, ...commit,
    ...(coord.ignoredPaths ? { ignoredPaths: coord.ignoredPaths } : {}),
    ...(spec.roles.some((x) => x.modelStep !== undefined) ? { models: true } : {}),
    ...(own ? { handoffs: Object.fromEntries(coord.stages.filter((s) => s.writes).map((s) => [s.id, { role: s.role, writes: s.writes }])) } : {}),
    callers: Object.fromEntries(Object.entries(r.actions).map(([who, levels]) => [who, { levels, writePaths: roles.has(who) ? roles.get(who).writePaths : null }])),
    forbiddenPaths: r.policy?.forbiddenPaths || [],
    tools: Object.fromEntries((spec.network.tools || []).map((t) => [t.tool, { category: t.category || 'network', domains: t.domains || [] }])),
  });
}

/** Writes files. Refuses to touch a non-empty folder unless confirm is set, and then only replaces generated paths. */
export function writePack(dir, files, { confirm = false } = {}) {
  if (fs.existsSync(dir) && fs.readdirSync(dir).length && !confirm) throw new FactoryError(`${dir} is not empty. Re-run with --confirm to overwrite generated files there.`);
  for (const [rel, content] of Object.entries(files)) {
    const p = path.join(dir, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, content);
  }
}
