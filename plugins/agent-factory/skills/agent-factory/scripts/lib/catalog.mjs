// Loads the standards catalog shipped with the factory.
import path from 'node:path';
import { FACTORY_ROOT, readJson } from './util.mjs';
import { loadResults } from './evidence.mjs';

export function loadCatalog(dir = path.join(FACTORY_ROOT, 'catalog')) {
  const index = readJson(path.join(dir, 'catalog.json'));
  const mech = readJson(path.join(dir, index.mechanisms));
  const standards = index.standards.map((s) => ({ ...s, ...readJson(path.join(dir, s.file)) }));
  // The recorded test results are an input to every label, like the catalog itself. A test may pass its own in `evidence`.
  return { version: index.catalogVersion, order: index.treatmentOrder, citedOnly: index.citedOnly, mechanisms: mech.mechanisms, standards, proofs: readJson(path.join(dir, index.proofs)).proofs, evidence: loadResults() };
}
export const factoryVersion = () => readJson(path.join(FACTORY_ROOT, '..', '..', '.claude-plugin', 'plugin.json')).version;
