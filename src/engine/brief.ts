/** The market in a few plain sentences. Every sentence comes from a number in the study, and none says what comes next. */
import { range, ruleById, type Market, type Mark, type Tested } from './study'

export interface Price { price: number; chg: number; name?: string }
export interface Brief { title: string; lines: string[] }
const pc = (x: number, d = 2) => `${Math.abs(x).toFixed(d)}%`, signed = (x: number, d = 1) => `${x > 0 ? '+' : x < 0 ? '−' : ''}${pc(x, d)}`
const day = (t: number) => new Date(t).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric' })
const and = (a: string[]) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a.at(-1)}`)
/** A day's move compared with the usual one. Half of all days move less than 1. */
export const size = (z: number) => { const a = Math.abs(z); return a < 0.5 ? 'less than on a usual day' : a < 2 ? 'about as much as on a usual day' : a < 4 ? 'more than on a usual day' : 'far more than on a usual day' }
/** Did it do what traders expect of it? */
export const promised = (r: Tested) => (r.x[r.h] ?? 0) * (ruleById.get(r.id)?.dir ?? 0) > 0

export function brief(m: Market, price: (s: string) => Price | undefined, index: string, fmt: (p: number) => string, label = (s: string) => s): Brief {
  // Everything here is about one day. What has not been updated since is left out.
  const co = m.marks.filter(x => x.c), chg = (x: Mark) => price(x.s)?.chg ?? NaN, moved = co.filter(x => !x.late && Number.isFinite(chg(x))), up = moved.filter(x => chg(x) > 0).length / (moved.length || 1), now = m.open, lines: string[] = []
  const ix = price(index), im = m.marks.find(x => x.s === index), known = !im?.late, c = known ? ix?.chg ?? NaN : NaN, name = ix?.name || label(index)
  const flat = Math.abs(c) < 0.1, v = (past: string, pres: string) => (now ? pres : past)
  const title = !moved.length && !Number.isFinite(c) ? 'The market at a glance' : !Number.isFinite(c) ? (up > 0.6 ? `Most stocks ${v('rose', 'are rising')}` : up < 0.4 ? `Most stocks ${v('fell', 'are falling')}` : `Stocks ${v('went', 'are going')} both ways`) : flat ? (up > 0.6 ? `The index ${v('stood', 'stands')} still while most stocks ${v('rose', 'rise')}` : up < 0.4 ? `The index ${v('stood', 'stands')} still while most stocks ${v('fell', 'fall')}` : `A quiet day${v('', ' so far')}, with no clear direction`)
    : c > 0 ? (up > 0.6 ? `Stocks ${v('rose', 'are rising')}, and most ${v('took', 'take')} part` : up < 0.45 ? `The index ${v('rose', 'is rising')}, but most stocks ${v('fell', 'are falling')}` : `Stocks ${v('rose', 'are rising')}, but only about half of them`)
    : up < 0.4 ? `Stocks ${v('fell', 'are falling')}, and most ${v('took', 'take')} part` : up > 0.55 ? `The index ${v('fell', 'is falling')}, but most stocks ${v('rose', 'are rising')}` : `Stocks ${v('fell', 'are falling')}, but only about half of them`
  if (ix && Number.isFinite(c)) lines.push(`${v('On', 'So far on')} ${day(m.day)}, the ${name} ${flat ? `barely moved (${signed(c, 2)})` : `${v(c > 0 ? 'rose' : 'fell', c > 0 ? 'is up' : 'is down')} ${pc(c)}`}${flat ? '' : ` to ${fmt(ix.price)}`}${im?.z != null && !flat ? `, ${size(im.z)}` : ''}.${moved.length ? ` ${Math.round(up * 100)}% of the ${moved.length} companies ${v('rose', 'are up')}.` : ''}`)
  else if (moved.length) lines.push(`${v('On', 'So far on')} ${day(m.day)}, ${Math.round(up * 100)}% of the ${moved.length} companies ${v('rose', 'are up')}.${ix && im?.late === 1 ? ` There is no newer price for the ${name} yet.` : ''}`)
  const ahead = co.filter(x => x.late === 2).length
  if (ahead || im?.late === 2) lines.push(`Newer prices are still coming in${ahead ? `, so far for ${ahead} of ${co.length} companies` : ''}. They are shown here once most companies have one.`)
  else if (moved.length && moved.length < co.length * 0.9) lines.push(`Only ${moved.length} of ${co.length} companies have a price of this day so far. The others are left out.`)
  const b = m.breadth, n = b.t.length - 1, a = b.a50[n], week = b.a50[n - 5], rank = n > 100 ? b.a50.slice(0, n).filter(x => x < a).length / n : NaN
  if (n >= 0) {
    const where = !im || !known || im.a.includes(null) ? '' : im.a[0] && im.a[1] ? 'above both its 50-day and its 200-day average' : im.a[1] ? 'below its 50-day average but above its 200-day average' : im.a[0] ? 'above its 50-day average but below its 200-day average' : 'below both its 50-day and its 200-day average'
    lines.push(`${where ? `The index is ${where}, ${im!.hi > -0.05 ? 'at its highest price of the year' : `${pc(im!.hi, 1)} below its highest price of the year`}. ` : ''}${where && im!.hi > -4 && a < 45 ? `Yet only ${Math.round(a)}%` : `${Math.round(a)}%`} of the companies are above their own 50-day average${week !== undefined && Math.abs(a - week) >= 3 ? `, ${a > week ? 'up' : 'down'} from ${Math.round(week)}% a week earlier` : ''}${rank <= 0.1 ? '. On nine of ten days of the last year it was more' : rank >= 0.9 ? '. On nine of ten days of the last year it was less' : ''}. ${b.hi[n]} ${v('closed', b.hi[n] === 1 ? 'is' : 'are')} at a one-year high, ${b.lo[n]} at a one-year low.`)
  }
  const by = (k: number) => m.sectors.flatMap(x => (x.r[k] === null ? [] : [{ name: x.name, r: x.r[k] }])).sort((x, y) => y.r - x.r), s = by(0), l = by(3)
  const ends = (x: typeof s, first: string, last: string) => `${x[0].name} ${first} (${signed(x[0].r)}) and ${x.at(-1)!.name} ${last} (${signed(x.at(-1)!.r)}).`
  if (s.length > 2 || l.length > 2) lines.push([s.length > 2 && ends(s, v('did best', 'does best'), 'worst'), l.length > 2 && `Over three months ${ends(l, 'comes first', 'last')}`].filter(Boolean).join(' '))
  const odd = moved.flatMap(x => (Math.abs(x.z ?? 0) >= 5 ? [{ ...x, z: x.z! }] : [])).sort((x, y) => Math.abs(y.z) - Math.abs(x.z)).slice(0, 3)
  if (odd.length) lines.push(`Furthest outside ${odd.length > 1 ? 'their' : 'its'} usual range: ${and(odd.map(x => `${label(x.s)} ${signed(chg(x))}, ${Math.round(Math.abs(x.z))} times its usual day`))}.`)
  if (known && im?.u && ix) { const r = range(ix.price, im.u / 100, 20, true); lines.push(`Judged by how much it usually moves, the ${name} ends the next 20 trading days between ${fmt(r[0])} and ${fmt(r[3])} in 8 of 10 cases.`) }
  const good = new Map(m.trial.rules.filter(r => r.ok === 2 && promised(r)).map(r => [r.id, r])), hit = moved.flatMap(x => x.sig.filter(([id, k]) => k === 0 && good.has(id)).map(([id]) => ({ x, id })))
  if (hit.length) { const by = new Map<string, string[]>(); for (const h of hit) by.set(h.id, [...(by.get(h.id) ?? []), label(h.x.s)]); lines.push(`Of the signals that held up on past prices, ${v('these appeared', 'these are there now')}: ${[...by].map(([id, who]) => `${ruleById.get(id)!.name} in ${and(who.length > 6 ? [...who.slice(0, 5), `${who.length - 5} more`] : who)}`).join('. ')}.`) }
  return { title, lines }
}
