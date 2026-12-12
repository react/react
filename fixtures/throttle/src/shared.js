// Used by both the client (main.jsx) and the server (ssr.jsx).

export function parseMs(text) {
  if (text === '' || text == null) {
    return undefined;
  }
  // Allow invalid values through so the DEV warnings can be checked too.
  const n = Number(text);
  return Number.isNaN(n) ? text : n;
}

export function toTree(flat) {
  const byParent = new Map();
  for (const b of flat) {
    const list = byParent.get(b.parent) || [];
    list.push(b);
    byParent.set(b.parent, list);
  }
  const build = parent =>
    (byParent.get(parent) || []).map(b => ({
      id: b.id,
      throttle: parseMs(b.throttle),
      resolveAt: Number(b.resolveAt) || 0,
      children: byParent.has(b.id) ? build(b.id) : null,
    }));
  return build('');
}
