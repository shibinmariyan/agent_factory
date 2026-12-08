// The versioned source of the team pack: its spec must pass every rule and generate a pack that passes too,
// and the hand-written overlay files the publish step needs must be present.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PACK } from './harness.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const F = path.join(ROOT, 'plugins', 'agent-factory', 'skills', 'agent-factory');
const SRC = path.join(ROOT, 'packs', 'enterprise-software-engineering-team');
const { loadCatalog } = await import(path.join(F, 'scripts', 'lib', 'catalog.mjs'));
const { validateSpec, validatePack } = await import(path.join(F, 'scripts', 'lib', 'validate.mjs'));
const errors = (findings) => findings.filter((f) => f.level === 'error').map((f) => `${f.rule}: ${f.message}`);

test('team source: the versioned spec passes every spec rule', () => {
  assert.deepEqual(errors(validateSpec(JSON.parse(fs.readFileSync(path.join(SRC, 'spec.json'), 'utf8')), loadCatalog())), []);
});
test('team source: the pack generated from it passes every pack rule', () => {
  assert.deepEqual(errors(validatePack(PACK, loadCatalog())), []);
});
test('team source: the overlay files are present and carry no personal path', () => {
  for (const f of ['README.md', 'SECURITY.md', 'LIMITATIONS.md', 'CONTRIBUTING.md', 'GOVERNANCE.owasp.md']) {
    const text = fs.readFileSync(path.join(SRC, 'overlay', f), 'utf8');
    assert.ok(text.trim().length > 0, f);
    assert.doesNotMatch(text, /\/(home|Users)\/[A-Za-z0-9._-]+\//, f);
  }
  assert.ok(fs.statSync(path.join(SRC, 'apply-to-repo.sh')).mode & 0o100, 'apply-to-repo.sh is executable');
});
test('team source: the hand-written status line states the version and the count of claims below minimum that the spec resolves to', () => {
  const spec = JSON.parse(fs.readFileSync(path.join(SRC, 'spec.json'), 'utf8'));
  const total = spec.resolved.controls.reduce((n, c) => n + (c.claims || []).length, 0);
  const readme = fs.readFileSync(path.join(SRC, 'overlay', 'README.md'), 'utf8');
  assert.ok(readme.includes(`**Status: ${spec.identity.version}, a pre-release. No run has reached a commit yet.** ${spec.resolved.belowMinimum} of the pack's ${total} claims`), 'update the status line in overlay/README.md');
  assert.equal(spec.changelog[0].version, spec.identity.version);
  assert.doesNotMatch(fs.readFileSync(path.join(SRC, 'overlay', 'GOVERNANCE.owasp.md'), 'utf8'), /\| Enforced by/);
});
