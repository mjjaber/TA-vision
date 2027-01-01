/** Dividends and share splits: what they did to the value of a share, and how much a stock pays. */
import { bucketEnd, iv, type Interval } from './intervals'
import { known } from './mend'
import * as ta from './ta'
import type { Arr, Bar, Events } from './types'

const DAY = 864e5, D1 = iv('1D')
export const median = (a: number[]) => { if (!a.length) return NaN; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 }

/** Where payments fall in a row of bars: the index of the first bar without the right to each, and the amount. */
export function falling(bars: Bar[], list: [number, number][], by: Interval = D1): [number, number][] {
  const out: [number, number][] = [], n = bars.length
  let i = 0
  for (const [t, a] of list) {
    if (!n || t < bars[0].t) continue
    while (i < n && bars[i].t < t) i++
    let k = i
    // A bar of a week or a month holds the days after its own start too.
    if (by.ms > DAY) { if (i && bars[i]?.t !== t && t < bucketEnd(bars[i - 1].t, by)) k-- }
    // In Sydney and Tokyo a trading day begins before midnight in London, which is the time that dates stand for here.
    else if (by.ms < DAY && i) { while (k && bars[k - 1].t > t - DAY && (k === n || bars[k].t - bars[k - 1].t < 7 * 36e5)) k--; if (k === n || bars[k].t < t - 4 * 36e5) k = i }
    if (k < n) out.push([k, a])
  }
  return out
}
/**
 * What each payment did to the price: the bar it falls on, and the part of the value of a share that was left afterwards.
 * More than the whole price, or a large payment without a fall of the price, is a mistake in the data and left out.
 */
function cuts(bars: Bar[], div: Events['div'], by?: Interval): [number, number][] {
  const sum = new Map<number, number>()
  for (const [i, a] of falling(bars, div, by)) if (i) sum.set(i, (sum.get(i) ?? 0) + a)
  return [...sum].flatMap(([i, a]): [number, number][] => { const p = bars[i - 1].c, c = bars[i].c; return !(c > 0) || a >= p || (a > p * 0.2 && p - c < a / 2) ? [] : [[i, c / (c + a)]] })
}
/** Value over time of one share bought at the start, with every dividend put back into the same stock. */
export function growth(bars: Bar[], div: Events['div'] = []): Arr {
  const v = ta.from(bars, b => b.c), by = new Map(cuts(bars, div))
  let n = 1
  for (let i = 0; i < v.length; i++) { n /= by.get(i) ?? 1; v[i] *= n }
  return v
}
/** Prices as if every dividend had stayed in the company: older prices are lowered by what was paid since. The newest ones stay as they are. Gives the same returns as `growth`. */
export function adjusted(bars: Bar[], div: Events['div'], i?: Interval): Bar[] {
  const by = new Map(cuts(bars, div, i)), first = new Set(div.map(d => d[0]))
  if (!by.size) return bars
  const out = bars.slice()
  let f = 1
  for (let k = bars.length - 1; k >= 0; k--) {
    const b = bars[k], q = by.get(k) ?? 1
    if (f !== 1) out[k] = { ...b, o: b.o * f, h: b.h * f, l: b.l * f, c: b.c * f }
    // The days of a long bar before the payment still had the right to it. What they were is not known, so this is as near as it gets.
    if (q !== 1 && i && i.ms > DAY && !first.has(b.t)) { const x = out[k], o = x.o * q; out[k] = { ...x, o, h: Math.max(x.h * q, o, x.c), l: Math.min(x.l, o) } }
    f *= q
  }
  return out
}
/** Older prices without what was paid out in very large pieces, as when a company is split up, because that is no fall. The older dividends are lowered with them. */
export function even(bars: Bar[], div: Events['div']): { bars: Bar[]; div: Events['div']; /** day, amount, and its part of the price */ big: [number, number, number][] } {
  const at = new Map(falling(bars, div).map(([i, a]) => [`${bars[i].t}|${a}`, i])), big = div.filter(([t, a]) => { const i = at.get(`${t}|${a}`) ?? falling(bars, [[t, a]])[0]?.[0]; return !!i && a > bars[i - 1].c * 0.1 && cuts(bars, [[t, a]]).length > 0 })
  if (!big.length) return { bars, div, big: [] }
  const by = cuts(bars, big).map(([i, f]): [number, number] => [bars[i].t, f])
  return { bars: adjusted(bars, big), div: div.filter(d => !big.includes(d)).map(([t, a]) => [t, by.reduce((x, [u, f]) => (u > t ? x * f : x), a)]), big: big.map(d => [...d, d[1] / bars[falling(bars, [d])[0][0] - 1].c]) }
}

/**
 * When a company hands a part of itself to its holders, the source divides the older prices by an uneven number such as 1.281,
 * as if it were a split. Nobody has more shares afterwards. The small ones are dividends paid in shares.
 */
const spun = (r: number) => r >= 1.02 && !Array.from({ length: 20 }, (_, k) => r * (k + 1)).some(x => Math.abs(x - Math.round(x)) < 2e-3)
/** These pay dividends in new shares of their own, often by uneven numbers. */
const INSHARES = new Set(['TSM', 'ASX', 'UMC', 'CHT', 'DHI', 'KB'])
/** How many shares one became on that day, and by what a part of the company that was handed out divided the price: 1 if there was none. */
export function parted(symbol: string, [t, r]: [number, number]): [number, number] {
  return known(symbol, [t, r]) ?? (INSHARES.has(symbol.replace(/^STOCK:/, '')) || !spun(r) ? [r, 1] : [1, r])
}
/** The same in words: “4 for 1”, “5% more shares”, “a spin-off or similar worth 22% of the price”. */
export function splitWords(symbol: string, x: [number, number]): string { const [s, g] = parted(symbol, x); return [s !== 1 || g === 1 ? splitText(s) : '', g > 1 ? `a spin-off or similar worth ${+((1 - 1 / g) * 100).toFixed(g < 1.02 ? 1 : 0)}% of the price` : ''].filter(Boolean).join(' and ') }
/**
 * Before a spin-off, prices are divided by an uneven number such as 1.324, and the source sometimes forgets to do the same
 * with the dividends. Those that were not divided are still round amounts.
 */
export function converted(e: Events): Events {
  const tidy = (v: number, k: number) => Math.abs(v * k - Math.round(v * k)) < 1e-6 * k, plain = (r: number) => [1, 2, 3, 4, 5].some(k => Math.abs(r * k - Math.round(r * k)) < 2e-3)
  // A spin-off and a split in the same days are one event for what came before.
  const steps: [number, number][] = []
  for (const [t, r] of e.split) { const p = steps.at(-1); if (p && t - p[0] < 15 * DAY) { p[0] = t; p[1] *= r } else steps.push([t, r]) }
  let div = e.div
  for (const [t, r] of steps) {
    const was = div.filter(d => d[0] < t).slice(-8).map(d => d[1])
    if (plain(r) || plain(1 / r) || !was.length || !was.every(v => tidy(v, 1000)) || was.every(v => tidy(v / r, 1000))) continue
    div = div.map(d => (d[0] < t ? [d[0], +(d[1] / r).toPrecision(6)] : d))
  }
  // Some payments are listed on two days in a row.
  return { div: div.filter((d, i) => !i || d[0] - div[i - 1][0] > 5 * DAY || Math.abs(d[1] / div[i - 1][1] - 1) > 1e-3), split: e.split }
}

/** Payments far above the usual ones, without one like it at the same time of another year. The large one at the end of every year of a fund is usual. */
function special(div: Events['div']): boolean[] {
  const Y = 365.25 * DAY
  return div.map(([t, a]) => {
    const m = median(div.filter(d => Math.abs(d[0] - t) < 345 * DAY).map(d => d[1])), like = (part: number) => div.some(([u, b]) => b > a * part && [1, 2].some(k => Math.abs(Math.abs(u - t) - k * Y) < 45 * DAY))
    // One that comes within weeks of a usual one is on top of it, so it need not be as large.
    return (a > 2.5 * m && !like(0.4)) || (a > 1.5 * m && !like(0.7) && div.some(([u, b]) => u !== t && Math.abs(u - t) < 32 * DAY && Math.abs(b / m - 1) < 0.3))
  })
}
export interface Payer { /** payments in a year */ often: number; /** sum of the last twelve months, for one share, and how much of it was paid on top of the usual ones */ year: number; extra: number; last: [number, number]; /** percent a year that the usual payments grew over five years */ grew: number | null; /** sum of each calendar year */ years: [number, number][]; /** nothing for more than a year. It stopped, or the source has a gap */ over: boolean }
export function payer(div: Events['div'], now: number): Payer | null {
  const n = div.length
  if (!n) return null
  // A special payment often comes within days of a usual one, so short gaps do not count.
  const gaps = div.slice(-9).map((d, i, a) => (i ? (d[0] - a[i - 1][0]) / DAY : NaN)).filter(x => x > 20), gap = median(gaps)
  const last = div[n - 1], sum = (a: Events['div']) => a.reduce((s, x) => s + x[1], 0), odd = special(div), usual = div.filter((_, i) => !odd[i])
  // Once or twice a year at uneven distances can look like every quarter, so two full years with the same number of payments count more.
  const of = (back: number) => usual.filter(d => new Date(d[0]).getUTCFullYear() === new Date(now).getUTCFullYear() - back).length, few = of(1) > 0 && of(1) < 3 && of(1) === of(2) && usual.filter(d => d[0] > last[0] - 345 * DAY).length <= of(1)
  const often = few ? of(1) : !gaps.length ? 1 : gap < 45 ? 12 : gap < 135 ? 4 : gap < 270 ? 2 : 1
  // The dates move by some days from year to year, and for who pays once a year by more. The payment of a year before the last one does not count again.
  const from = Math.max(now - (now - last[0] > 379 * DAY ? 400 : 379) * DAY, last[0] - 345 * DAY), year = div.filter(d => d[0] > from), over = !year.length
  // All of a year up to its last payment. Of twelve, one can slip into the next year.
  const yearTo = (to: number): [number, number, Events['div']] => {
    const z = usual.reduce((a, d) => (Math.abs(d[0] - to) < Math.abs(a - to) ? d[0] : a), -Infinity), within = (days: number) => usual.filter(d => d[0] <= z && d[0] > z - days * DAY)
    // Who pays once or twice a year, and now at another time of the year: everything that was paid around then.
    if (often < 4 && z - to > 90 * DAY) { const a = usual.filter(d => d[0] > to - 320 * DAY && d[0] < to + 45 * DAY); return [to, a.length ? sum(a) : NaN, a] }
    // A date that moved by some weeks must not bring in a payment of the year before. Of twelve, the first would be lost.
    const a = within(345).length > 9 ? within(345) : within(320)
    return [z, Math.abs(z - to) < (180 / often + 60) * DAY && a.length >= often * 0.9 ? sum(a) : NaN, a]
  }
  // What one of four payments was above the others, if it was far above them: a special one that was paid together with a usual one.
  const above = (a: Events['div']) => { const v = a.map(x => x[1]).sort((x, y) => x - y); return often === 4 && v.length === 4 && v[3] > 2.5 * v[1] && v[2] < 1.25 * v[0] ? v[3] - v[1] : 0 }
  const [t1, sum1, a1] = yearTo(last[0]), [t0, sum0, a0] = yearTo(last[0] - 5 * 365.25 * DAY), n1 = a1.length, n0 = a0.length, only = !above(a1) !== !above(a0), now1 = only ? sum1 - above(a1) : sum1, was1 = only ? sum0 - above(a0) : sum0
  // Of twelve payments, one can fall out of a year. With more than that, the amounts are not all alike, so only their sum tells.
  const each = often === 12 && Math.max(n0, n1) < 14 && Math.abs(n1 - n0) < 2, is = each ? now1 / n1 : now1, was = each ? was1 / n0 : was1
  const years = new Map<number, number>()
  for (const [t, a] of div) { const y = new Date(t).getUTCFullYear(); years.set(y, (years.get(y) ?? 0) + a) }
  // Years without a payment belong in the row too.
  for (let y = new Date(div[0][0]).getUTCFullYear(); y < new Date(now).getUTCFullYear(); y++) if (!years.has(y)) years.set(y, 0)
  // A usual payment that is missing around a special one is a part of it.
  const near = (365 / often) * 0.6 * DAY, within = (t: number, a: number) => { const b = usual.filter(d => d[0] <= t).at(-1); return b && t - b[0] > near && !usual.some(d => Math.abs(d[0] - t) <= near) ? Math.min(a, b[1]) : 0 }
  return { often, year: sum(year), extra: div.reduce((x, [t, a], i) => (odd[i] && t > from ? x + a - within(t, a) : x), 0), last, grew: !over && was > 0 && is > 0 && t1 > t0 ? ((is / was) ** ((365.25 * DAY) / (t1 - t0)) - 1) * 100 : null, years: [...years].sort((a, b) => a[0] - b[0]), over }
}
/** Did it pay until not long ago? Then a missing payment may also be a gap in the source. */
export const lately = (p: Payer, now: number) => p.over && now - p.last[0] < 3 * 365.25 * DAY
/** An amount for one share, without needless zeros. */
export const share = (v: number) => (v >= 1 ? v.toFixed(2) : String(+v.toPrecision(3)))
/** "2 for 1", "3 for 2", "1 for 10", and "5% more shares" for a dividend in shares */
export function splitText(r: number): string { if (r > 1 && r < 1.34 && [3, 4, 5].every(d => Math.abs(r * d - Math.round(r * d)) > 2e-3)) return `${+((r - 1) * 100).toFixed(1)}% more shares`; for (let d = 1; d <= 50; d++) { const n = r * d; if (n > 0.99 && Math.abs(n - Math.round(n)) < 1e-4 * Math.max(1, r)) return `${Math.round(n)} for ${d}` } return `${+r.toPrecision(4)} for 1` }
/** Percent of the price that the usual dividends of the last year were. 0 for a stock that pays none, and undefined if that is not clear. A special payment says nothing about the next year, so it does not count. */
export function yieldOf(div: Events['div'], price: number, now: number): number | undefined { const p = payer(div, now); return !p || !(price > 0) ? 0 : p.over ? (lately(p, now) ? undefined : 0) : ((p.year - p.extra) / price) * 100 }
