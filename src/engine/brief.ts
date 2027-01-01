/** The market in a few plain sentences. Every sentence comes from a number in the study, and none says what comes next. */
import { range, ruleById, type Market, type Mark } from './study'

export interface Price { price: number; chg: number; name?: string }
export interface Brief { title: string; lines: string[] }
const pc = (x: number, d = 2) => `${Math.abs(x).toFixed(d)}%`, signed = (x: number, d = 1) => `${x > 0 ? '+' : x < 0 ? '−' : ''}${pc(x, d)}`
const day = (t: number) => new Date(t).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric' })
const and = (a: string[]) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a.at(-1)}`)
/** A day's move compared with the usual one. */
export const size = (z: number) => { const a = Math.abs(z); return a < 0.4 ? 'less than on a usual day' : a < 1.6 ? 'about as much as on a usual day' : a < 2.6 ? 'more than on a usual day' : 'far more than on a usual day' }

export function brief(m: Market, price: (s: string) => Price | undefined, index: string, fmt: (p: number) => string, label = (s: string) => s): Brief {
  const co = m.marks.filter(x => x.k !== undefined), chg = (x: Mark) => price(x.s)?.chg ?? NaN, moved = co.filter(x => Number.isFinite(chg(x))), up = moved.filter(x => chg(x) > 0).length / (moved.length || 1)
  const ix = price(index), im = m.marks.find(x => x.s === index), c = ix?.chg ?? NaN, name = ix?.name || label(index), lines: string[] = [], now = m.open
  const flat = Math.abs(c) < 0.1, v = (past: string, pres: string) => (now ? pres : past)
  const title = !Number.isFinite(c) ? 'The market at a glance' : flat ? (up > 0.6 ? `The index ${v('stood', 'stands')} still while most stocks ${v('rose', 'rise')}` : up < 0.4 ? `The index ${v('stood', 'stands')} still while most stocks ${v('fell', 'fall')}` : `A quiet day${v('', ' so far')}, with no clear direction`)
    : c > 0 ? (up > 0.6 ? `Stocks ${v('rose', 'are rising')}, and most ${v('took', 'take')} part` : up < 0.45 ? `The index ${v('rose', 'is rising')}, but most stocks ${v('fell', 'are falling')}` : `Stocks ${v('rose', 'are rising')}, but only about half of them`)
    : up < 0.4 ? `Stocks ${v('fell', 'are falling')}, and most ${v('took', 'take')} part` : up > 0.55 ? `The index ${v('fell', 'is falling')}, but most stocks ${v('rose', 'are rising')}` : `Stocks ${v('fell', 'are falling')}, but only about half of them`
  if (ix && Number.isFinite(c)) lines.push(`${v('On', 'So far on')} ${day(m.day)}, the ${name} ${flat ? `barely moved (${signed(c, 2)})` : `${v(c > 0 ? 'rose' : 'fell', c > 0 ? 'is up' : 'is down')} ${pc(c)}`}${flat ? '' : ` to ${fmt(ix.price)}`}${im && !flat ? `, ${size(im.z)}` : ''}. ${Math.round(up * 100)}% of the ${moved.length} companies ${v('rose', 'are up')}.`)
  const b = m.breadth, n = b.t.length - 1, a = b.a50[n], week = b.a50[n - 5], rank = n > 100 ? b.a50.slice(0, n).filter(x => x < a).length / n : NaN
  if (im && n >= 0) {
    const where = im.a[0] && im.a[1] ? 'above both its 50-day and its 200-day average' : im.a[1] ? 'below its 50-day average but above its 200-day average' : im.a[0] ? 'above its 50-day average but below its 200-day average' : 'below both its 50-day and its 200-day average'
    lines.push(`The index is ${where}, ${im.hi > -0.05 ? 'at its highest close of the year' : `${pc(im.hi, 1)} below its highest close of the year`}. ${im.hi > -4 && a < 45 ? `Yet only ${Math.round(a)}%` : `${Math.round(a)}%`} of the companies are above their own 50-day average${week !== undefined && Math.abs(a - week) >= 3 ? `, ${a > week ? 'up' : 'down'} from ${Math.round(week)}% a week earlier` : ''}${rank <= 0.1 ? '. On nine of ten days of the last year it was more' : rank >= 0.9 ? '. On nine of ten days of the last year it was less' : ''}. ${b.hi[n]} ${v('closed', 'are')} at a one-year high, ${b.lo[n]} at a one-year low.`)
  }
  const s = [...m.sectors].filter(x => x.n > 2).sort((x, y) => y.r[0] - x.r[0]), l = [...s].sort((x, y) => y.r[3] - x.r[3])
  if (s.length > 2) lines.push(`${s[0].name} did best (${signed(s[0].r[0])}) and ${s.at(-1)!.name} worst (${signed(s.at(-1)!.r[0])}). Over three months ${l[0].name} comes first (${signed(l[0].r[3])}) and ${l.at(-1)!.name} last (${signed(l.at(-1)!.r[3])}).`)
  const odd = moved.filter(x => Math.abs(x.z) >= 3).sort((x, y) => Math.abs(y.z) - Math.abs(x.z)).slice(0, 3)
  if (odd.length) lines.push(`Furthest outside ${odd.length > 1 ? 'their' : 'its'} usual range: ${and(odd.map(x => `${label(x.s)} ${signed(chg(x))}, ${Math.abs(x.z).toFixed(1)} times its usual day`))}.`)
  if (im && ix && im.u > 0) { const r = range(ix.price, im.u / 100, 20, true); lines.push(`Judged by how much it usually moves, the ${name} ends the next 20 days between ${fmt(r[0])} and ${fmt(r[3])} in 8 of 10 cases.`) }
  const good = new Map(m.trial.rules.filter(r => r.ok === 1).map(r => [r.id, r])), hit = co.flatMap(x => x.sig.filter(([id, k]) => k === 0 && good.has(id)).map(([id]) => ({ x, id })))
  if (hit.length) { const by = new Map<string, string[]>(); for (const h of hit) by.set(h.id, [...(by.get(h.id) ?? []), label(h.x.s)]); lines.push(`Of the signals that held up on past prices, ${v('these appeared', 'these are there now')}: ${[...by].map(([id, who]) => `${ruleById.get(id)!.name} in ${and(who.length > 6 ? [...who.slice(0, 5), `${who.length - 5} more`] : who)}`).join('. ')}.`) }
  return { title, lines }
}
