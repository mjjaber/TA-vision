/** Company names, filled in by whatever mentions them first: a chart, a quote, a search or a list. */
const names = new Map<string, string>(), subs = new Set<() => void>()

export const nameOf = (symbol: string) => names.get(symbol) ?? ''
export const onNames = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
export function learn(rows: { symbol?: string; id?: string; name?: string }[]) {
  let news = false
  for (const r of rows) { const k = r.symbol ?? r.id; if (k && r.name && names.get(k) !== r.name) { names.set(k, r.name); news = true } }
  if (news) subs.forEach(f => f())
}

/** A name in a form that can be compared: no accents, marks or "The", and "and" is the same as "&". */
export const plain = (s: string) => s.normalize('NFD').replace(/\.com\b/gi, ' com').replace(/[\u0300-\u036f'’.]/g, '').toUpperCase().replace(/[^A-Z0-9&]+/g, ' ').replace(/ AND (?=.)/g, ' & ').trim().replace(/^THE (?=.)/, '')
/** How many words at the start of a name spell what was said. "JP Morgan" spells the first word of "JPMorgan Chase". */
export function starts(name: string, said: string): number {
  const want = said.replace(/[ &]/g, ''), ws = name.split(' ')
  let t = ''
  for (let k = 0; k < ws.length && t.length < want.length; k++) { t += ws[k].replace(/&/g, ''); if (t === want) return k + 1 }
  return 0
}
/** Whether a symbol found is surely the one that was named, and not just one that has the word somewhere. */
export function fits(said: string, r: { id: string; name: string; alias?: boolean }): boolean {
  const t = r.id.replace(/^\w+:\^?/, '').toUpperCase()
  return !!r.alias || [said.trim(), said.trim().replace(/['’]s$/, '')].some(q => t === q.toUpperCase().replace('.', '-') || starts(plain(r.name), plain(q)) > 0)
}
