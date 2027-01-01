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
/** Attacks, hurricanes, a power cut, elections, and days of mourning for presidents. */
const ONCE = ['1972-11-07', '1972-12-28', '1973-01-25', '1976-11-02', '1977-07-14', '1980-11-04', '1985-09-27', '1994-04-27', '2001-09-11', '2001-09-12', '2001-09-13', '2001-09-14', '2004-06-11', '2007-01-02', '2012-10-29', '2012-10-30', '2018-12-05', '2025-01-09'].map(d => Date.parse(d))
/** Days on which the US stock exchanges stay closed, apart from weekends. */
function holidays(y: number): Set<number> {
  const hit = years.get(y)
  if (hit) return hit
  // A fixed date on a Saturday is kept on Friday, one on a Sunday on Monday. New Year's Day on a Saturday is not made up for.
  const near = (m: number, d: number) => { const t = Date.UTC(y, m, d), w = new Date(t).getUTCDay(); return w === 6 ? (m === 0 ? t : t - DAY) : w === 0 ? t + DAY : t }
  const last = nth(y, 4, 1, 5), may = new Date(last).getUTCMonth() === 4 ? last : last - 7 * DAY
  const r = new Set([near(0, 1), ...(y > 1997 ? [nth(y, 0, 1, 3)] : []), nth(y, 1, 1, 3), goodFriday(y), may, ...(y > 2021 ? [near(5, 19)] : []), near(6, 4), nth(y, 8, 1, 1), nth(y, 10, 4, 4), near(11, 25), ...ONCE.filter(t => new Date(t).getUTCFullYear() === y)])
  years.set(y, r)
  return r
}
export const closed = (day: number) => { const d = new Date(day), w = d.getUTCDay(); return w === 0 || w === 6 || holidays(d.getUTCFullYear()).has(Math.floor(day / DAY) * DAY) }

/** How many trading days there are from one day to another, both included. */
export function sessions(from: number, to: number): number { let n = 0; for (let t = Math.floor(from / DAY) * DAY; t <= to; t += DAY) if (!closed(t)) n++; return n }

/** Days on which the US stock exchanges close at one o'clock: before Independence Day, after Thanksgiving, and on Christmas Eve. Toronto only knows the last of them. */
export const early = (day: number, toronto = false) => {
  const t = Math.floor(day / DAY) * DAY, d = new Date(t), m = d.getUTCMonth(), n = d.getUTCDate(), w = d.getUTCDay()
  return !closed(t) && ((!toronto && ((m === 6 && n === 3 && w < 5) || (m === 10 && t - DAY === nth(d.getUTCFullYear(), 10, 4, 4)))) || (m === 11 && n === 24))
}
const H = 36e5
/** Does a session that starts at this time belong to the US exchanges? */
export const american = (t: number) => { const o = t % DAY; return o === 13.5 * H || o === 14.5 * H }
/** How long the US exchanges are open on a whole day, and on a short one. */
export const OPEN = 6.5 * H, SHORT = 3.5 * H

/** First and last day of summer time in New York, in Europe and in Sydney, where it lasts over New Year. */
const SUMMER: Record<string, (y: number) => [number, number]> = {
  us: y => [nth(y, 2, 0, 2), nth(y, 10, 0, 1)], eu: y => [nth(y, 3, 0, 1) - 7 * DAY, nth(y, 10, 0, 1) - 7 * DAY], au: y => [nth(y, 9, 0, 1), nth(y, 3, 0, 1)],
}
const summer = (zone: string | null, day: number) => { if (!zone) return 0; const [a, b] = SUMMER[zone](new Date(day).getUTCFullYear()); return +(a < b ? day >= a && day < b : day >= a || day < b) }
/** Where an exchange is, as far as its opening time tells. Only places that change their clocks matter. */
const zoneOf = (day: number, open: number) => { const at = (z: string) => open / H + summer(z, day); return at('us') >= 13 && at('us') <= 15.5 ? 'us' : at('eu') >= 6.5 && at('eu') <= 9.5 ? 'eu' : open === 23 * H && summer('au', day) ? 'au' : null }

/** Exchanges elsewhere have holidays of their own. Only New Year, Good Friday and Christmas are kept nearly everywhere. */
const abroad = (day: number) => { const d = new Date(day), w = d.getUTCDay(), m = d.getUTCMonth(), n = d.getUTCDate(); return w === 0 || w === 6 || (m === 0 && n === 1) || (m === 11 && n === 25) || Math.floor(day / DAY) * DAY === goodFriday(d.getUTCFullYear()) }
/** Toronto keeps Family Day, Victoria Day, Canada Day, the first Monday of August, Labour Day, its own Thanksgiving and Boxing Day too. What falls on a weekend is made up for. */
const canada = (day: number) => {
  const d = new Date(day), w = d.getUTCDay(), m = d.getUTCMonth(), n = d.getUTCDate(), monday = (a: number, z: number) => w === 1 && n >= a && n <= z
  return abroad(day) || (m === 0 && monday(2, 3)) || (m === 1 && monday(15, 21)) || (m === 4 && monday(18, 24)) || (m === 6 && (n === 1 || monday(2, 3))) || ((m === 7 || m === 8) && monday(1, 7)) || (m === 9 && monday(8, 14)) || (m === 11 && (n === 26 || monday(27, 28) || (w === 2 && (n === 27 || n === 28))))
}

const MAX = 3000
/** Maps places right of the newest bar to times and back. Place 0 is the newest bar itself. */
export interface Future { time(k: number): number; place(t: number): number }
/** `done` tells that the newest bar was the last one of its day, however early that was. */
export function future(bars: Bar[], i: Interval, done = false): Future {
  const n = bars.length, t0 = bars[n - 1]?.t ?? 0, flat: Future = { time: k => t0 + k * i.ms, place: t => (t - t0) / i.ms }
  if (!n) return flat
  const next = after(bars, i)
  if (!next) return flat
  const ts = [t0], more = () => { const a = ts[ts.length - 1], b = next(a, done && ts.length === 1); if (!(b > a)) return false; ts.push(b); return true }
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
function after(bars: Bar[], i: Interval): ((t: number, done: boolean) => number) | null {
  const n = bars.length, tail = bars.slice(-60), gaps = tail.slice(1).map((b, k) => b.t - tail[k].t)
  if (gaps.length < 5 || gaps.some(g => g <= 0)) return null
  if (i.unit === 'D' && i.n === 1) {
    if (tail.some(b => [0, 6].includes(new Date(b.t).getUTCDay())) || gaps.filter(g => g === DAY).length < gaps.length / 2) return null
    // Bars on US holidays belong to an exchange elsewhere.
    const off = bars.slice(-300).some(b => closed(b.t)) ? abroad : closed
    return t => { let x = t + DAY; while (off(x)) x += DAY; return x }
  }
  if (i.ms >= DAY) return t => bucketEnd(t, i)
  // The bar times of a whole session, from the days before. The length seen most often is a whole one.
  const gap = Math.max(3.5 * 36e5, 1.5 * i.ms), days: number[][] = [[]]
  for (const b of bars.slice(-Math.min(n, 4000))) { const d = days[days.length - 1], p = d[d.length - 1]; if (p !== undefined && b.t - p > gap) days.push([b.t]); else d.push(b.t) }
  if (days.length < 3) return null
  const whole = days.slice(1, -1).slice(-10), size = (k: number) => whole.filter(d => d.length === k).length, most = whole.reduce((a, d) => (size(d.length) > size(a.length) || (size(d.length) === size(a.length) && d.length >= a.length) ? d : a), whole[0])
  const from = Math.floor(most[0] / DAY) * DAY, at = most.map(t => t - from)
  if (at.slice(1).some((x, k) => x - at[k] < i.ms * 0.9) || at[at.length - 1] >= DAY * 1.5) return null
  // In Sydney Monday begins on Sunday evening in London, so the middle of a session tells its day.
  const mid = (at[0] + at[at.length - 1]) / 2, dayOf = (d: number) => Math.floor((d + mid) / DAY) * DAY, weekend = days.some(d => [0, 6].includes(new Date((d[0] + d[d.length - 1]) / 2).getUTCDay()))
  // Toronto opens with New York, but works on Thanksgiving and the whole day after it.
  const zone = zoneOf(from, at[0]), us = zone === 'us' && american(most[0]), toronto = us && !weekend && days.some(d => closed(d[0])), shut = (d: number) => !weekend && (toronto ? canada : zone === 'us' ? closed : abroad)(dayOf(d)), past = at[at.length - 1] - at[0] >= OPEN
  let known = NaN, list: number[] = []
  /** The bar times of a day: an hour earlier or later after the clocks change, and fewer before some holidays. */
  const on = (d: number) => {
    if (d === known) return list
    const move = (summer(zone, from) - summer(zone, d)) * H
    known = d
    return (list = (us && early(d, toronto) ? at.filter(q => q - at[0] < SHORT || (past && q - at[0] === SHORT)) : at).map(q => q + move))
  }
  return (t, done) => {
    const day = Math.floor(t / DAY) * DAY
    // A session in Asia or Australia can run over midnight, so it may belong to the day before.
    for (const a of [day - DAY, day]) { const s = on(a), x = s.find(q => a + q > t); if (x !== undefined && (a + s[0] <= t ? !done : a === day && !shut(a))) return a + x }
    let d = day + DAY
    while (shut(d)) d += DAY
    return d + on(d)[0]
  }
}
