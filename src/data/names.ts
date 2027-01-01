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
/** "Visa Inc." is called Visa. */
export const core = (name: string) => plain(name).replace(/(?: (?:INC|INCORPORATED|CORP|CORPORATION|COMPANY|CO|PLC|LTD|LIMITED|HOLDINGS?|GROUP|NV|SA|AG|SE|THE|&))+$/, '')
/** Words that many names begin with, so that one alone says little. */
const COMMON = /^(?:AMERICAN|UNITED|GENERAL|NATIONAL|INTERNATIONAL|ROYAL|FIRST|GLOBAL|BANK|DOLLAR|US|CAPITAL|PUBLIC|UNION|CONSOLIDATED|APPLIED|ADVANCED|DIGITAL|TEXAS|CANADIAN|ENERGY|FINANCIAL|HEALTH|TECHNOLOGY|SERVICE|WEST|WESTERN|NORTH|NORTHERN|EAST|SOUTH|NEW)$/
/** How many words at the start of a name spell what was said. "JP Morgan" spells the first word of "JPMorgan Chase". */
export function starts(name: string, said: string): number {
  const want = said.replace(/[ &]/g, ''), ws = name.split(' ')
  let t = ''
  for (let k = 0; k < ws.length && t.length < want.length; k++) { t += ws[k].replace(/&/g, ''); if (t === want) return k + 1 }
  return 0
}
interface Named { id: string; name: string; kind?: string; alias?: boolean }
/** Exactly the ticker, the name or another name of it. */
export const exact = (said: string, r: Named) => { const q = said.trim().replace(/['’]s$/, ''); return !!r.alias || r.id.replace(/^\w+:\^?/, '').toUpperCase() === q.toUpperCase().replace(/[. ](?=[A-Z]$)/, '-') || [core(r.name), plain(r.name)].includes(plain(q)) || core(r.name) === core(q) }
/** Kinds of companies and things that only one name here begins with. */
const KINDS = /^(?:STEEL|REALTY|SPACE|HOME|IRON|WASTE|WATER(?!S)|ROCKET|RESTAURANT|ROYALTY|GOLD|SILVER|OIL|BOND|RETAIL|TRAVEL|CRUISE|CASINO|CLOUD|CHIP|POWER|PIPELINE|FOOD|DRUG|AIR|BRITISH|TAIWAN)S?$/
/** “3 steel stocks” are some companies, and “3 Ford stocks” are shares of one. `all` is what was found. */
export const single = (said: string, r: Named, all: Named[]) => !KINDS.test(plain(said)) && !(r.alias && r.kind !== 'Stock') && fits(said, r, all)
/** Whether a symbol found is surely the one that was named, and not just one that has the word somewhere. `all` is what else was found: "United" begins the names of several companies. */
export function fits(said: string, r: Named, all: Named[] = []): boolean {
  const t = r.id.replace(/^\w+:\^?/, '').toUpperCase(), name = core(r.name)
  return !!r.alias || [said.trim(), said.trim().replace(/['’]s$/, '')].some(q => {
    const w = plain(q)
    if (t === q.toUpperCase().replace(/[. ](?=[A-Z]$)/, '-') || name === w || plain(r.name) === w) return true
    return starts(plain(r.name), w) > 0 && !COMMON.test(w) && !all.some(o => o.kind === r.kind && core(o.name) !== name && starts(plain(o.name), w) > 0)
  })
}
