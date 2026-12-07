// Two constructs only: {{path}} (or {{json path}}) and {{#each path}}...{{/each}}. No conditions, no nesting of each.
const get = (ctx, p) => (p === '.' ? ctx['.'] : p.split('.').reduce((o, k) => (o == null ? undefined : o[k]), ctx));

export function render(tpl, ctx) {
  const each = /\{\{#each ([\w.]+)\}\}\n?([\s\S]*?)\{\{\/each\}\}\n?/g;
  let out = '', last = 0, m;
  const vars = (text, c) => text.replace(/\{\{(json )?([\w.@]+)\}\}/g, (_, j, p) => {
    const v = get(c, p);
    if (v === undefined || v === null) throw new Error(`template: no value for "${p}"`);
    return j ? JSON.stringify(v) : String(v);
  });
  while ((m = each.exec(tpl))) {
    out += vars(tpl.slice(last, m.index), ctx);
    if (m[2].includes('{{#each')) throw new Error('template: nested each is not supported');
    const list = get(ctx, m[1]);
    if (!Array.isArray(list)) throw new Error(`template: "${m[1]}" is not a list`);
    list.forEach((item, i) => {
      const c = item && typeof item === 'object' ? { ...ctx, ...item, '@n': i + 1, '@n2': i + 2 } : { ...ctx, '.': item, '@n': i + 1, '@n2': i + 2 };
      out += vars(m[2], c);
    });
    last = each.lastIndex;
  }
  return out + vars(tpl.slice(last), ctx);
}
