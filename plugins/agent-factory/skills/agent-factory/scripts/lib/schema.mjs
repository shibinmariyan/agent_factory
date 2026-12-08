// Checker for the fixed JSON Schema subset described in schemas/README.md.
const KEYWORDS = new Set(['type', 'properties', 'required', 'additionalProperties', 'items', 'enum', 'const', 'pattern',
  'minLength', 'maxLength', 'minItems', 'maxItems', 'uniqueItems', 'minimum', 'maximum', '$defs', '$ref', 'description']);
const TYPES = new Set(['object', 'array', 'string', 'integer', 'number', 'boolean']);

/** Problems with the schema itself: any keyword the checker does not implement. */
export function schemaProblems(schema, p = '#', out = []) {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) { out.push(`${p}: schema must be an object`); return out; }
  for (const k of Object.keys(schema)) if (!KEYWORDS.has(k)) out.push(`${p}: unsupported keyword "${k}"`);
  if ('type' in schema && !TYPES.has(schema.type)) out.push(`${p}: unsupported type "${schema.type}"`);
  if ('additionalProperties' in schema && schema.additionalProperties !== false) out.push(`${p}: additionalProperties may only be false`);
  if ('$ref' in schema && !/^#\/\$defs\/[A-Za-z0-9]+$/.test(schema.$ref)) out.push(`${p}: $ref must be a local #/$defs/ reference`);
  for (const k of ['properties', '$defs']) if (schema[k]) for (const n of Object.keys(schema[k])) schemaProblems(schema[k][n], `${p}/${k}/${n}`, out);
  if (schema.items) schemaProblems(schema.items, `${p}/items`, out);
  return out;
}

const typeOf = (v) => (Array.isArray(v) ? 'array' : v === null ? 'null' : Number.isInteger(v) ? 'integer' : typeof v);

/** Returns a list of { path, message }. Empty means valid. */
export function check(root, value) {
  const errors = [];
  const visit = (schema, v, p) => {
    if (schema.$ref) {
      const target = root.$defs?.[schema.$ref.slice('#/$defs/'.length)];
      if (!target) { errors.push({ path: p, message: `schema reference ${schema.$ref} not found` }); return; }
      visit(target, v, p);
    }
    const t = typeOf(v);
    if (schema.type) {
      const ok = schema.type === t || (schema.type === 'number' && t === 'integer');
      if (!ok) { errors.push({ path: p, message: `expected ${schema.type}, found ${t}` }); return; }
    }
    if ('const' in schema && v !== schema.const) errors.push({ path: p, message: `must be ${JSON.stringify(schema.const)}` });
    if (schema.enum && !schema.enum.includes(v)) errors.push({ path: p, message: `must be one of: ${schema.enum.join(', ')}` });
    if (t === 'string') {
      if (schema.minLength !== undefined && v.length < schema.minLength) errors.push({ path: p, message: `shorter than ${schema.minLength} characters` });
      if (schema.maxLength !== undefined && v.length > schema.maxLength) errors.push({ path: p, message: `longer than ${schema.maxLength} characters` });
      if (schema.pattern && !new RegExp(schema.pattern).test(v)) errors.push({ path: p, message: `does not match ${schema.pattern}` });
    }
    if (t === 'integer' || t === 'number') {
      if (schema.minimum !== undefined && v < schema.minimum) errors.push({ path: p, message: `below ${schema.minimum}` });
      if (schema.maximum !== undefined && v > schema.maximum) errors.push({ path: p, message: `above ${schema.maximum}` });
    }
    if (t === 'array') {
      if (schema.minItems !== undefined && v.length < schema.minItems) errors.push({ path: p, message: `fewer than ${schema.minItems} items` });
      if (schema.maxItems !== undefined && v.length > schema.maxItems) errors.push({ path: p, message: `more than ${schema.maxItems} items` });
      if (schema.uniqueItems && new Set(v.map((x) => JSON.stringify(x))).size !== v.length) errors.push({ path: p, message: 'items must be unique' });
      if (schema.items) v.forEach((x, i) => visit(schema.items, x, `${p}[${i}]`));
    }
    if (t === 'object') {
      for (const r of schema.required || []) if (!(r in v)) errors.push({ path: p, message: `missing "${r}"` });
      const props = schema.properties || {};
      for (const k of Object.keys(v)) {
        if (props[k]) visit(props[k], v[k], p ? `${p}.${k}` : k);
        else if (schema.additionalProperties === false) errors.push({ path: p ? `${p}.${k}` : k, message: 'unknown field' });
      }
    }
  };
  visit(root, value, '');
  return errors;
}
