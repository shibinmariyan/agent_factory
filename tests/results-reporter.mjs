// A node:test reporter that prints one JSON line per finished test: its file, name, nesting and result.
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
export default async function* reporter(source) {
  for await (const { type, data } of source) {
    if (type !== 'test:pass' && type !== 'test:fail') continue;
    if (!data.file || data.details?.type === 'suite') continue;
    const file = path.relative(ROOT, data.file).split(path.sep).join('/');
    if (data.name === data.file || data.name === file) continue; // the file's own entry, on Node versions that report one
    const result = data.skip !== undefined ? 'skip' : data.todo !== undefined ? 'todo' : type === 'test:pass' ? 'pass' : 'fail';
    yield JSON.stringify({ file, name: data.name, nesting: data.nesting, result }) + '\n';
  }
}
