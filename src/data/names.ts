/** Company names, filled in by whatever mentions them first: a chart, a quote, a search or a list. */
const names = new Map<string, string>(), subs = new Set<() => void>()

export const nameOf = (symbol: string) => names.get(symbol) ?? ''
export const onNames = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
export function learn(rows: { symbol?: string; id?: string; name?: string }[]) {
  let news = false
  for (const r of rows) { const k = r.symbol ?? r.id; if (k && r.name && names.get(k) !== r.name) { names.set(k, r.name); news = true } }
  if (news) subs.forEach(f => f())
}
