// The factory's classifier: the shared core plus the factory's pattern table (catalog/action-patterns.json).
import path from 'node:path';
import { FACTORY_ROOT, readJson } from './util.mjs';
import { makeClassifier, segments, normalise } from '../../templates/shared/hooks/classify.mjs';

export { segments, normalise };
let fn;
export function patternTable() {
  const raw = readJson(path.join(FACTORY_ROOT, 'catalog', 'action-patterns.json'));
  return { opaque: raw.opaque, patterns: raw.patterns, secretPaths: raw.secretPaths, protectedPaths: raw.protectedPaths };
}
export function classify(command) {
  fn ??= makeClassifier(patternTable());
  return fn(command);
}
