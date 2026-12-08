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
  for (const f of ['README.md', 'SECURITY.md', 'GOVERNANCE.owasp.md']) {
    const text = fs.readFileSync(path.join(SRC, 'overlay', f), 'utf8');
    assert.ok(text.trim().length > 0, f);
    assert.doesNotMatch(text, /\/(home|Users)\/[A-Za-z0-9._-]+\//, f);
  }
  assert.ok(fs.statSync(path.join(SRC, 'apply-to-repo.sh')).mode & 0o100, 'apply-to-repo.sh is executable');
});
