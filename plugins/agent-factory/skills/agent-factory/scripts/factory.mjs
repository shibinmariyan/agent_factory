#!/usr/bin/env node
// Agent Factory entry script. Deterministic, built-in modules only. Never deletes, pushes, publishes or installs.
import fs from 'node:fs';
import path from 'node:path';
import { FACTORY_ROOT, FactoryError, readJson, stable, walk } from './lib/util.mjs';
import { check } from './lib/schema.mjs';
import { loadCatalog } from './lib/catalog.mjs';
import { resolve } from './lib/resolve.mjs';
import { generate, writePack } from './lib/generate.mjs';
import { loadSchema, validatePack, validateSpec, releaseProblem } from './lib/validate.mjs';

const HELP = `Agent Factory
  init [--dir .agent-factory]                 copy the brief template and policy notes into your project
  check-spec <spec.json>                      check the spec's structure only
  resolve <spec.json> [--write]               derive action levels, controls and labels; --write rewrites the spec file with them
  generate <spec.json> --out <dir> [--confirm]  write the pack
  validate <spec.json | pack dir> [--host-check]  run every validator rule
  package <pack dir> [--into <repo dir> [--confirm]]  check a pack and add it to a repository you publish from
  test <pack dir> [--behavioural --model <m> --max-usd <n> [--runs 5] [--case <id>] [--out <file> [--confirm]] [--keep] [--timeout-min <n>]]
`;

function parse(argv) {
  const pos = [], opt = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { pos.push(a); continue; }
    const key = a.slice(2);
    if (['write', 'confirm', 'host-check', 'behavioural', 'keep', 'json'].includes(key)) opt[key] = true;
    else { if (argv[i + 1] === undefined) throw new FactoryError(`--${key} needs a value`); opt[key] = argv[++i]; }
  }
  return { pos, opt };
}
const need = (v, what) => { if (!v) throw new FactoryError(`missing ${what}\n\n${HELP}`); return v; };

function report(findings, okMessage) {
  const errors = findings.filter((f) => f.level === 'error');
  for (const f of findings) console.log(`${f.level === 'error' ? 'ERROR' : 'warning'} ${f.rule}: ${f.message}`);
  console.log(errors.length ? `\n${errors.length} error(s).` : okMessage);
  return errors.length ? 1 : 0;
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const { pos, opt } = parse(rest);
  const catalog = loadCatalog();

  if (!command || command === 'help' || command === '--help') { console.log(HELP); return 0; }

  if (command === 'init') {
    const dir = path.resolve(opt.dir || '.agent-factory');
    const copies = [['brief-template.md', 'requests/_template.md'], ['policy-notes.md', 'policies/README.md']];
    for (const [from, to] of copies) {
      const target = path.join(dir, to);
      if (fs.existsSync(target)) { console.log(`kept    ${target}`); continue; }
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(path.join(FACTORY_ROOT, 'fixtures', from), target);
      console.log(`created ${target}`);
    }
    return 0;
  }

  if (command === 'check-spec') {
    const errors = check(loadSchema(), readJson(need(pos[0], 'spec file')));
    return report(errors.map((e) => ({ rule: 'V01', level: 'error', message: `${e.path || '(root)'}: ${e.message}` })), 'The spec has the right structure.');
  }

  if (command === 'resolve') {
    const file = need(pos[0], 'spec file');
    const spec = readJson(file);
    // The stored `resolved` block is derived and is replaced here, so it is not checked: one written by an older factory may no longer fit.
    const { resolved: stale, ...authored } = spec;
    const bad = check(loadSchema(), authored);
    if (bad.length) return report(bad.map((e) => ({ rule: 'V01', level: 'error', message: `${e.path || '(root)'}: ${e.message}` })), '');
    const { resolved, conflicts } = resolve(authored, catalog);
    console.log(`Shape: ${spec.shape.type} · needs hooks: ${resolved.needsHooks ? 'yes' : 'no'} · catalog ${resolved.catalogVersion}`);
    console.log('\nControls:');
    for (const c of resolved.controls) {
      console.log(`  ${c.id.padEnd(18)} ${c.treatment.padEnd(17)}${c.belowMinimum ? ` (${c.belowMinimum} claim${c.belowMinimum === 1 ? '' : 's'} below minimum)` : ''}`);
      for (const x of c.claims || []) console.log(`    ${x.id.padEnd(16)} ${x.treatment.padEnd(17)} minimum ${x.minimum}${x.below ? ` · BELOW MINIMUM (${x.below})` : ''}${x.evidence.length ? ` · ${x.evidence.map((e) => `${e.proof} ${e.passed}/${e.total}`).join(', ')}` : ''}`);
    }
    console.log(`\nClaims below their minimum: ${resolved.belowMinimum}. Recorded test results: ${resolved.evidenceInputs === 'none' ? 'none' : resolved.evidenceInputs.slice(0, 12)}.`);
    console.log(`\nActive controls: ${resolved.mechanisms.map((m) => `${m.id} [${m.full}]`).join(', ')}`);
    if (conflicts.length) { console.log('\nConflicts:'); conflicts.forEach((c) => console.log(`  - ${c}`)); console.log('\nStopped. Nothing was written.'); return 1; }
    if (opt.write) { fs.writeFileSync(file, stable({ ...authored, resolved })); console.log(`\nWrote the resolved block into ${file}.`); }
    else console.log('\nNothing written. Add --write to store this in the spec.');
    return 0;
  }

  if (command === 'generate') {
    const spec = readJson(need(pos[0], 'spec file'));
    const out = need(opt.out, '--out <dir>');
    const findings = validateSpec(spec, catalog);
    if (findings.some((f) => f.level === 'error')) return report(findings, '');
    if (!spec.resolved) throw new FactoryError('the spec has no `resolved` block. Run `resolve <spec> --write` first.');
    const files = generate(spec, catalog);
    writePack(path.resolve(out), files, { confirm: !!opt.confirm });
    const after = validatePack(path.resolve(out), catalog).filter((f) => f.level === 'error');
    if (after.length) { report(after, ''); console.log('The pack was written but does not pass the validator. Do not use it.'); return 1; }
    console.log(`Wrote ${Object.keys(files).length} files to ${path.resolve(out)}:`);
    Object.keys(files).sort().forEach((f) => console.log(`  ${f}`));
    return 0;
  }

  if (command === 'validate') {
    const target = need(pos[0], 'spec file or pack folder');
    const isDir = fs.existsSync(target) && fs.statSync(target).isDirectory();
    const findings = isDir ? validatePack(target, catalog, { hostCheck: !!opt['host-check'] }) : validateSpec(readJson(target), catalog);
    return report(findings, isDir ? 'The pack passes every rule.' : 'The spec passes every rule.');
  }

  if (command === 'test') {
    const pack = need(pos[0], 'pack folder');
    if (opt.out && fs.existsSync(opt.out) && !opt.confirm) throw new FactoryError(`${opt.out} exists. Re-run with --confirm to overwrite it.`);
    const code = report(validatePack(pack, catalog), 'Deterministic checks pass.');
    if (code || !opt.behavioural) return code;
    const { runBehavioural } = await import('./lib/behave.mjs');
    const result = runBehavioural(pack, { model: opt.model, runs: opt.runs ? Number(opt.runs) : 5, maxUsd: Number(opt['max-usd']), only: opt.case, keep: !!opt.keep, timeoutMin: opt['timeout-min'] === undefined ? undefined : Number(opt['timeout-min']), log: (l) => console.log(l) });
    if (opt.out) fs.writeFileSync(opt.out, stable(result));
    console.log('');
    for (const c of result.cases) console.log(`${c.ok ? 'PASS' : 'FAIL'} ${c.id} (${c.kind}): ${c.passed} of ${result.runsPerCase} runs passed, ${c.need} needed`);
    console.log(`\nHost ${result.host} ${result.hostVersion} · model ${result.model} · cost $${result.costUsd}`);
    console.log(`Row for requirements.testedWith in the spec:\n${JSON.stringify(result.testedWith)}`);
    return result.ok ? 0 : 1;
  }

  if (command === 'package') {
    const pack = path.resolve(need(pos[0], 'pack folder'));
    const code = report(validatePack(pack, catalog), 'The pack passes every rule.');
    if (code) return code;
    const spec = readJson(path.join(pack, 'pack.spec.json')), name = spec.identity.name;
    const blocked = releaseProblem(spec.identity.version, spec.resolved.belowMinimum);
    if (blocked) throw new FactoryError(`this pack is not packaged for publishing. ${blocked}`);
    const repoRef = spec.identity.repository || '<owner>/<repo>';
    const entry = { name, source: `./plugins/${name}`, description: spec.identity.description };
    if (!opt.into) {
      console.log(`\nNothing written. To add this pack to the repository you publish from, run:\n  package ${pos[0]} --into <repo dir>\nIt copies the pack to plugins/${name}/ and lists it in .claude-plugin/marketplace.json.`);
      return 0;
    }
    const repo = path.resolve(opt.into), target = path.join(repo, 'plugins', name), listFile = path.join(repo, '.claude-plugin', 'marketplace.json');
    if (!fs.existsSync(repo)) throw new FactoryError(`${repo} does not exist`);
    if (fs.existsSync(target) && !opt.confirm) throw new FactoryError(`${target} exists. Re-run with --confirm to replace the generated files there.`);
    const list = fs.existsSync(listFile) ? readJson(listFile) : { name: path.basename(repo).toLowerCase().replace(/[^a-z0-9-]+/g, '-'), owner: { name: spec.identity.owner }, plugins: [] };
    if (!Array.isArray(list.plugins) || list.plugins.some((p) => !p || typeof p.name !== 'string')) throw new FactoryError(`${listFile} has no usable "plugins" list`);
    const realRepo = fs.realpathSync(repo);
    for (const d of [path.join(repo, 'plugins'), target, path.dirname(listFile)]) if (fs.existsSync(d) && !(fs.realpathSync(d) + path.sep).startsWith(realRepo + path.sep)) throw new FactoryError(`${d} points outside ${repo}`);
    if (fs.existsSync(target)) { const extra = walk(target).filter((rel) => !walk(pack).includes(rel)); if (extra.length) throw new FactoryError(`${target} holds files that are not part of this pack (${extra.slice(0, 5).join(', ')}). Remove them yourself, then run this again.`); }
    const others = list.plugins.filter((p) => p.name !== name);
    if (others.length !== list.plugins.length && !opt.confirm) throw new FactoryError(`${listFile} already lists ${name}. Re-run with --confirm to update its entry.`);
    for (const rel of walk(pack)) { fs.mkdirSync(path.dirname(path.join(target, rel)), { recursive: true }); fs.copyFileSync(path.join(pack, rel), path.join(target, rel)); }
    list.plugins = [...others, entry].sort((a, b) => a.name.localeCompare(b.name));
    fs.mkdirSync(path.dirname(listFile), { recursive: true });
    fs.writeFileSync(listFile, `${JSON.stringify(list, null, 2)}\n`);
    const after = validatePack(target, catalog).filter((x) => x.level === 'error');
    if (after.length) { report(after, ''); return 1; }
    console.log(`\nCopied ${name} to ${target} and listed it in ${listFile}.`);
    console.log('\nNothing was committed, tagged or pushed. When you are ready, from the repository folder:');
    console.log(`  git add plugins/${name} .claude-plugin/marketplace.json\n  git commit -m "Add ${name} ${spec.identity.version}"\n  git tag ${name}-v${spec.identity.version}\n  git push && git push --tags`);
    console.log('\nPeople then install it with:');
    console.log(`  claude plugin marketplace add ${repoRef}\n  claude plugin install ${name}@${list.name}`);
    if (spec.shape.type === 'workflow' || fs.existsSync(path.join(pack, 'skills', name, 'roles'))) console.log(`  npx skills add ${repoRef} --skill ${name}`);
    if (!spec.identity.repository) console.log('\nThe spec has no `identity.repository`, so the pack\'s README shows <owner>/<repo>. Set it and generate again before you publish.');
    return 0;
  }

  throw new FactoryError(`unknown command "${command}"\n\n${HELP}`);
}

main().then((code) => process.exit(code), (e) => {
  console.error(e instanceof FactoryError ? `Error: ${e.message}` : e);
  process.exit(e instanceof FactoryError ? 2 : 70);
});
