/**
 * When the next bars will come. A chart needs this right of its newest bar: for the dates under an expected range, and for
 * lines drawn into the future, which have to stay on the same date when the real bars arrive.
 */
import { bucketEnd, DAY, type Interval } from './intervals'
import type { Bar } from './types'

const nth = (y: number, m: number, wd: number, n: number) => { const f = new Date(Date.UTC(y, m, 1)).getUTCDay(); return Date.UTC(y, m, 1 + ((wd - f + 7) % 7) + 7 * (n - 1)) }
/** Good Friday, from the date of Easter (Meeus, Jones and Butcher). */
function goodFriday(y: number): number {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, g = Math.floor((8 * b + 13) / 25), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451), q = h + l - 7 * m + 114
  return Date.UTC(y, Math.floor(q / 31) - 1, (q % 31) + 1) - 2 * DAY
}
const years = new Map<number, Set<number>>()
/** Days on which the US stock exchanges stay closed, apart from weekends. */
function holidays(y: number): Set<number> {
  const hit = years.get(y)
  if (hit) return hit
  // A fixed date on a Saturday is kept on Friday, one on a Sunday on Monday. New Year's Day on a Saturday is not made up for.
  const near = (m: number, d: number) => { const t = Date.UTC(y, m, d), w = new Date(t).getUTCDay(); return w === 6 ? (m === 0 ? t : t - DAY) : w === 0 ? t + DAY : t }
  const last = nth(y, 4, 1, 5), may = new Date(last).getUTCMonth() === 4 ? last : last - 7 * DAY
  const r = new Set([near(0, 1), nth(y, 0, 1, 3), nth(y, 1, 1, 3), goodFriday(y), may, near(5, 19), near(6, 4), nth(y, 8, 1, 1), nth(y, 10, 4, 4), near(11, 25)])
  years.set(y, r)
  return r
}
export const closed = (day: number) => { const d = new Date(day), w = d.getUTCDay(); return w === 0 || w === 6 || holidays(d.getUTCFullYear()).has(Math.floor(day / DAY) * DAY) }

const MAX = 3000
/** Maps places right of the newest bar to times and back. Place 0 is the newest bar itself. */
export interface Future { time(k: number): number; place(t: number): number }
export function future(bars: Bar[], i: Interval): Future {
  const n = bars.length, t0 = bars[n - 1]?.t ?? 0, flat: Future = { time: k => t0 + k * i.ms, place: t => (t - t0) / i.ms }
  if (!n) return flat
  const next = after(bars, i)
  if (!next) return flat
  const ts = [t0], more = () => { const a = ts[ts.length - 1], b = next(a); if (!(b > a)) return false; ts.push(b); return true }
  const far = () => { while (ts.length < MAX && more()) { /* fill up */ } const k = ts.length - 1; return { k, step: k ? (ts[k] - t0) / k : i.ms } }
  return {
    time(k) {
      const a = Math.floor(k)
      while (ts.length < Math.min(MAX, a + 2) && more()) { /* as far as needed */ }
      if (a + 1 < ts.length) return ts[a] + (ts[a + 1] - ts[a]) * (k - a)
      const f = far()
      return ts[f.k] + (k - f.k) * f.step
    },
    place(t) {
      while (ts[ts.length - 1] < t && ts.length < MAX && more()) { /* as far as needed */ }
      const last = ts.length - 1
      if (t >= ts[last]) { if (t === ts[last]) return last; const f = far(); return f.k + (t - ts[f.k]) / f.step }
      let lo = 0, hi = last
      while (lo < hi) { const m = (lo + hi + 1) >> 1; if (ts[m] <= t) lo = m; else hi = m - 1 }
      return lo + (t - ts[lo]) / (ts[lo + 1] - ts[lo])
    },
  }
}
/** The step from one bar to the next, or null if these bars keep no regular time, as with Renko bricks. */
function after(bars: Bar[], i: Interval): ((t: number) => number) | null {
  const n = bars.length, tail = bars.slice(-60), gaps = tail.slice(1).map((b, k) => b.t - tail[k].t)
  if (gaps.length < 5 || gaps.some(g => g <= 0)) return null
  if (i.unit === 'D' && i.n === 1) {
    if (tail.some(b => [0, 6].includes(new Date(b.t).getUTCDay())) || gaps.filter(g => g === DAY).length < gaps.length / 2) return null
    return t => { let x = t + DAY; while (closed(x)) x += DAY; return x }
  }
  if (i.ms >= DAY) return t => bucketEnd(t, i)
  // The bar times of a whole session, from the days before. The length seen most often is a whole one.
  const gap = Math.max(3.5 * 36e5, 1.5 * i.ms), days: number[][] = [[]]
  for (const b of bars.slice(-Math.min(n, 4000))) { const d = days[days.length - 1], p = d[d.length - 1]; if (p !== undefined && b.t - p > gap) days.push([b.t]); else d.push(b.t) }
  if (days.length < 3) return null
  const whole = days.slice(1, -1).slice(-10), size = (k: number) => whole.filter(d => d.length === k).length, most = whole.reduce((a, d) => (size(d.length) > size(a.length) || (size(d.length) === size(a.length) && d.length >= a.length) ? d : a), whole[0])
  const from = Math.floor(most[0] / DAY) * DAY, at = most.map(t => t - from)
  if (at.slice(1).some((x, k) => x - at[k] < i.ms * 0.9) || at[at.length - 1] >= DAY * 1.5) return null
  const weekend = bars.slice(-4000).some(b => [0, 6].includes(new Date(b.t).getUTCDay()))
  return t => {
    const day = Math.floor(t / DAY) * DAY
    // A session in Asia or Australia can run over midnight, so it may belong to the day before.
    for (const a of [day - DAY, day]) { const x = at.find(q => a + q > t); if (x !== undefined && (a === day || a + at[0] <= t)) return a + x }
    let d = day + DAY
    while (!weekend && closed(d)) d += DAY
    return d + at[0]
  }
}
