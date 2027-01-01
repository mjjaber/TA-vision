/** Dividends and share splits: what they did to the value of a share, and how much a stock pays. */
import * as ta from './ta'
import type { Arr, Bar, Events } from './types'

const DAY = 864e5
export const median = (a: number[]) => { if (!a.length) return NaN; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 }

/** Where payments fall in a row of bars: the index of the first bar without the right to each, and the amount. `ms` is the length of a bar. */
export function falling(bars: Bar[], list: [number, number][], ms = DAY): [number, number][] {
  const out: [number, number][] = [], n = bars.length
  let i = 0
  for (const [t, a] of list) {
    if (!n || t < bars[0].t) continue
    while (i < n && bars[i].t < t) i++
    // A bar of a week or a month holds the days after its own start too. The newest one ends at some point.
    const k = ms > DAY && bars[i]?.t !== t && (i < n || t < bars[n - 1].t + ms * 1.04) ? i - 1 : i
    if (k < n) out.push([k, a])
  }
  return out
}
/** Value over time of one share bought at the start, with every dividend put back into the same stock. */
export function growth(bars: Bar[], div: Events['div'] = []): Arr {
  const v = ta.from(bars, b => b.c), add = new Map<number, number>()
  for (const [i, a] of falling(bars, div)) if (i) add.set(i, (add.get(i) ?? 0) + a)
  let n = 1
  for (let i = 0; i < v.length; i++) { const a = add.get(i); if (a && v[i] > 0) n *= 1 + a / v[i]; v[i] *= n }
  return v
}
/** Prices as if every dividend had stayed in the company: older prices are lowered by what was paid since. The newest ones stay as they are. */
export function adjusted(bars: Bar[], div: Events['div'], ms = DAY): Bar[] {
  const at = falling(bars, div, ms).filter(x => x[0] > 0)
  if (!at.length) return bars
  const out = bars.slice()
  let f = 1, k = at.length - 1
  for (let i = bars.length - 1; i >= 0; i--) {
    if (f !== 1) { const b = bars[i]; out[i] = { ...b, o: b.o * f, h: b.h * f, l: b.l * f, c: b.c * f } }
    // A payment of more than the price itself is a mistake in the data.
    for (; k >= 0 && at[k][0] === i; k--) { const c = bars[i - 1].c, r = 1 - at[k][1] / c; if (r > 0.2) f *= r }
  }
  return out
}
export interface Payer { /** payments in a year */ often: number; /** sum of the last year's payments, for one share, and how much of it was paid on top of the usual ones */ year: number; extra: number; last: [number, number]; /** percent a year that the usual payments grew over five years */ grew: number | null; /** sum of each calendar year */ years: [number, number][]; /** none for so long that it seems to have ended */ over: boolean }
export function payer(div: Events['div'], now: number): Payer | null {
  const n = div.length
  if (!n) return null
  // A special payment often comes within days of a usual one, so short gaps do not count.
  const gaps = div.slice(-9).map((d, i, a) => (i ? (d[0] - a[i - 1][0]) / DAY : NaN)).filter(x => x > 20), gap = median(gaps), often = !gaps.length ? 1 : gap < 45 ? 12 : gap < 135 ? 4 : gap < 270 ? 2 : 1
  const last = div[n - 1], sum = (a: number[]) => a.reduce((s, x) => s + x, 0), over = now - last[0] > (365 / often) * 1.6 * DAY + 20 * DAY
  // The dates move by some days from year to year.
  const until = (t: number) => { const a = div.filter(d => d[0] <= t && d[0] > t - 345 * DAY).map(d => d[1]), m = median(a); return { all: sum(a), usual: sum(a.filter(x => x <= m * 2.5)), extra: sum(a.filter(x => x > m * 2.5)), n: a.length } }
  const year = until(last[0]), then = until(last[0] - 5 * 365.25 * DAY + 20 * DAY), years = new Map<number, number>()
  for (const [t, a] of div) { const y = new Date(t).getUTCFullYear(); years.set(y, (years.get(y) ?? 0) + a) }
  // Years without a payment belong in the row too.
  for (let y = new Date(div[0][0]).getUTCFullYear(); y < new Date(now).getUTCFullYear(); y++) if (!years.has(y)) years.set(y, 0)
  return { often, year: year.all, extra: year.extra, last, grew: then.n >= often && !over ? ((year.usual / then.usual) ** 0.2 - 1) * 100 : null, years: [...years].sort((a, b) => a[0] - b[0]), over }
}
/** An amount for one share, without needless zeros. */
export const share = (v: number) => (v >= 1 ? v.toFixed(2) : String(+v.toPrecision(3)))
/** "2 for 1", "3 for 2", "1 for 10" */
export function splitText(r: number): string { for (let d = 1; d <= 50; d++) { const n = r * d; if (n > 0.99 && Math.abs(n - Math.round(n)) < 1e-4 * Math.max(1, r)) return `${Math.round(n)} for ${d}` } return `${+r.toPrecision(4)} for 1` }
/** Percent of the price that the usual dividends of the last year were. 0 for a stock that pays none. A special payment says nothing about the next year, so it does not count. */
export function yieldOf(div: Events['div'], price: number, now: number): number { const p = payer(div, now); return p && !p.over && price > 0 ? ((p.year - p.extra) / price) * 100 : 0 }
