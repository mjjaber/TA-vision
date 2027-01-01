/**
 * What past prices say about signals, and how far prices usually move. Used by the price collector for all stocks
 * together, and by the page for one chart.
 *
 * How a signal is tested: it is known at the close, so the stock is bought at the next open and sold at the close
 * `h` bars after the signal. From that result the average result of all stocks over the same days is taken away. What is
 * left is what the signal added. Signals of one month share the same news, so they count as one group when judging luck.
 */
import { american, closed, early, OPEN, SHORT } from './calendar'
import { yieldOf } from './dividends'
import { findRules, ruleById, RULES, type Hits } from './rules'
import * as ta from './ta'
import type { Arr, Bar, Events } from './types'

const DAY = 864e5
export const HORIZONS = [5, 20, 60] as const
/** Results are cut off here, so that a single wild stock or a wrong price does not decide the average. */
const CAP = 0.5
const cap = (r: number) => Math.max(-CAP, Math.min(CAP, r))

/** Result of buying at the open after bar i and selling at the close h bars after it. */
export const after = (b: Bar[], i: number, h: number) => { const e = b[i + 1], x = b[i + h]; return x && e ? x.c / (e.o > 0 ? e.o : b[i].c) - 1 : NaN }

/* ------------------------------------------------------------ luck or not */

/** Mean and its t value. Values of the same group are not independent, so the spread is taken between groups. */
export function grouped(xs: { v: number; g: number }[]): { n: number; mean: number; t: number } {
  const by = new Map<number, [number, number]>()
  let n = 0, s = 0
  for (const { v, g } of xs) { if (Number.isNaN(v)) continue; n++; s += v; const q = by.get(g); if (q) { q[0] += v; q[1]++ } else by.set(g, [v, 1]) }
  const mean = s / n, k = by.size
  let w = 0
  for (const [a, c] of by.values()) w += (a - c * mean) ** 2
  return { n, mean: n ? mean : NaN, t: k > 2 && w > 0 ? mean / (Math.sqrt((w * k) / (k - 1)) / n) : 0 }
}
/** Chance of a value at least this far from zero, if only luck is at work. */
export function chance(t: number): number {
  const x = Math.abs(t) / Math.SQRT2, k = 1 / (1 + 0.3275911 * x)
  return Math.min(1, k * (0.254829592 + k * (-0.284496736 + k * (1.421413741 + k * (-1.453152027 + k * 1.061405429)))) * Math.exp(-x * x))
}
/**
 * Which of many tests stand out (Benjamini and Hochberg). Of those picked, about `rate` are expected to be luck. Without
 * this, a few out of fifty useless signals would look good.
 */
export function standOut(p: number[], rate = 0.1): boolean[] {
  const o = p.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0])
  let last = -1
  o.forEach(([v], k) => { if (v <= (rate * (k + 1)) / p.length) last = k })
  const r = p.map(() => false)
  for (let k = 0; k <= last; k++) r[o[k][1]] = true
  return r
}

/* ------------------------------------------------------------ track record of every signal */

export interface Tested {
  id: string
  /** how often it happened */
  n: number
  /** average percent above or below the average stock after 5, 20 and 60 bars, and how sure that is */
  x: number[]; t: number[]
  /** standard error of the 20-bar result */
  se: number
  /** the same after 20 bars, in the earlier and the later half of the years */
  half: [number, number]
  /** percent of cases in which the price was higher after 20 bars, and the same for the average stock on those days */
  up: number; all: number
  /** 2: a clear difference. 1: a weak sign, which may well be luck. 0: none that stands out. */
  ok: 0 | 1 | 2
  /** the horizon this is about, as an index of HORIZONS */
  h: number
}
export interface Trial { from: number; to: number; stocks: number; rules: Tested[] }

const WARM = 250
/** Share of the picked results that may be luck. */
export const CLEAR = 0.01, WEAK = 0.1
/** Test all rules on all series. Each series holds finished daily bars. Days with fewer than `least` stocks do not count. */
export function trial(series: { bars: Bar[]; hits?: Hits }[], least = 50): Trial {
  const use = series.filter(s => s.bars.length > WARM + 21), day = (b: Bar) => Math.floor(b.t / DAY)
  const first = Math.min(...use.map(s => day(s.bars[WARM]))), last = Math.max(...use.map(s => day(s.bars.at(-1)!))), w = last - first + 1
  if (!use.length) return { from: 0, to: 0, stocks: 0, rules: RULES.map(r => ({ id: r.id, n: 0, x: [NaN, NaN, NaN], t: [0, 0, 0], se: NaN, half: [NaN, NaN], up: NaN, all: NaN, ok: 0, h: 1 })) }
  // What the average stock did from each day on.
  const sum = HORIZONS.map(() => new Float64Array(w)), up = new Float64Array(w), cnt = HORIZONS.map(() => new Float64Array(w))
  for (const { bars: b } of use) for (let i = WARM; i < b.length; i++) { const d = day(b[i]) - first; HORIZONS.forEach((h, k) => { const r = after(b, i, h); if (Number.isNaN(r)) return; cnt[k][d]++; sum[k][d] += cap(r); if (k === 1 && r > 0) up[d]++ }) }
  const ev = new Map(RULES.map((r): [string, { v: number; g: number; d: number }[][]] => [r.id, HORIZONS.map((): { v: number; g: number; d: number }[] => [])])), won = new Map(RULES.map(r => [r.id, [0, 0, 0]]))
  for (const s of use) {
    const b = s.bars, hits = s.hits ?? findRules(b)
    for (const r of RULES) for (const i of hits[r.id]) {
      if (i < WARM || i >= b.length) continue
      const d = day(b[i]) - first
      HORIZONS.forEach((h, k) => {
        const x = after(b, i, h)
        if (Number.isNaN(x) || cnt[k][d] < least) return
        ev.get(r.id)![k].push({ v: cap(x) - sum[k][d] / cnt[k][d], g: Math.floor(d / Math.max(30, h * 1.5)), d })
        if (k === 1) { const q = won.get(r.id)!; q[0]++; q[1] += +(x > 0); q[2] += up[d] / cnt[k][d] }
      })
    }
  }
  // Two halves with the same number of days.
  const mid = w / 2, res = RULES.map(r => { const e = ev.get(r.id)!; return { r, q: won.get(r.id)!, a: e.map(grouped), half: e.map(x => [grouped(x.filter(y => y.d < mid)).mean, grouped(x.filter(y => y.d >= mid)).mean]) } })
  // All horizons of all signals are judged together. A result also has to point the same way in both halves.
  const p = res.flatMap(x => x.a.map((z, k) => (z.n >= 100 && x.half[k].every(v => Math.sign(v) === Math.sign(z.mean)) ? chance(z.t) : 1))), clear = standOut(p, CLEAR), weak = standOut(p, WEAK)
  return {
    from: first * DAY, to: last * DAY, stocks: use.length,
    rules: res.map(({ r, q, a, half }, i): Tested => {
      const at = HORIZONS.map((_, k) => i * HORIZONS.length + k), best = [...at].sort((x, y) => p[x] - p[y])[0], ok = clear[best] ? 2 : weak[best] ? 1 : 0
      return { id: r.id, n: a[1].n, x: a.map(z => z.mean * 100), t: a.map(z => z.t), se: a[1].t ? Math.abs((a[1].mean / a[1].t) * 100) : NaN, half: [half[1][0] * 100, half[1][1] * 100], up: (100 * q[1]) / q[0], all: (100 * q[2]) / q[0], ok, h: ok ? best - at[0] : 1 }
    }),
  }
}

/** Rise over the last year in which recent months count more. Younger stocks use what they have, from half a year on. */
const strength = (c: Arr, i: number) => (i < 126 ? NaN : [[63, 0.4], [126, 0.2], [189, 0.2], [252, 0.2]].reduce((s, [k, w]) => s + w * (c[i] / c[Math.max(0, i - k)] - 1), 0))
/** Did the strongest and the weakest tenth stay ahead or behind in the 21 bars after each month? In percent, with t values. */
export interface Ranks { months: number; top: [number, number]; bottom: [number, number] }
export function ranks(series: Bar[][], least = 50): Ranks {
  const by = new Map<number, [number, number][]>()
  for (const b of series) {
    const c = ta.from(b, x => x.c)
    for (let i = 252; i + 21 < b.length; i++) { const m = (t: number) => { const d = new Date(t); return d.getUTCFullYear() * 12 + d.getUTCMonth() }, k = m(b[i].t); if (k === m(b[i + 1].t)) continue; const e = by.get(k); const v: [number, number] = [strength(c, i), cap(after(b, i, 21))]; if (e) e.push(v); else by.set(k, [v]) }
  }
  const top: { v: number; g: number }[] = [], bottom: typeof top = []
  for (const [g, e] of by) {
    if (e.length < least) continue
    e.sort((a, b) => a[0] - b[0])
    const avg = (x: typeof e) => x.reduce((s, v) => s + v[1], 0) / x.length, q = Math.max(1, Math.floor(e.length / 10)), all = avg(e)
    top.push({ v: avg(e.slice(-q)) - all, g }); bottom.push({ v: avg(e.slice(0, q)) - all, g })
  }
  const f = (x: typeof top): [number, number] => { const r = grouped(x); return [r.mean * 100, r.t] }
  return { months: top.length, top: f(top), bottom: f(bottom) }
}

/** How one signal did on one chart: how often, and how often the price was higher `h` bars later. */
export interface Own { n: number; up: number; /** the same for any bar of this chart, in percent */ any: number }
export function own(bars: Bar[], at: number[], h = 20): Own {
  let up = 0, n = 0, a = 0, k = 0
  for (const i of at) { const r = after(bars, i, h); if (!Number.isNaN(r)) { n++; if (r > 0) up++ } }
  for (let i = 0; i + h < bars.length; i++) { k++; if (after(bars, i, h) > 0) a++ }
  return { n, up, any: k ? (100 * a) / k : NaN }
}

/* ------------------------------------------------------------ expected range */

/**
 * Size of a usual one-bar move, as a logarithm. Calm and wild times last, so recent bars count more. A mix of short and
 * long windows was more accurate on 491 stocks than any single window.
 */
export function usual(c: Arr): Arr {
  return ta.map(mix(ta.map(c, (x, i) => (i && c[i - 1] > 0 && x > 0 ? Math.min(0.06, Math.log(x / c[i - 1]) ** 2) : NaN))), Math.sqrt)
}
/** Average over 20, 60 and 250 bars together. Bars without a value are left out. */
function mix(x: Arr): Arr {
  const win = [[20, 0.4], [60, 0.3], [250, 0.3]].map(([n, w]) => ({ n, w, s: 0, k: 0 }))
  return ta.map(x, (v, i) => {
    let s = 0, w = 0
    for (const q of win) {
      if (!Number.isNaN(v)) { q.s += v; q.k++ }
      const o = x[i - q.n]
      if (i >= q.n && !Number.isNaN(o)) { q.s -= o; q.k-- }
      if (q.k >= q.n * 0.9) { s += (q.w * Math.max(0, q.s)) / q.k; w += q.w }
    }
    return w ? s / w : NaN
  })
}
/**
 * Where prices ended, in units of usual move times the square root of the number of bars: the lowest tenth, the lowest
 * quarter, the highest quarter, the highest tenth. Measured on daily prices from 2003 to 2014, so the years since then
 * are a fair test. Daily bars of stocks lean upward over time. Short bars do not.
 */
const Z1 = [-1.13, -0.5, 0.64, 1.23], Z60 = [-1.04, -0.37, 0.8, 1.3], FLAT = [-1.2, -0.6, 0.59, 1.18]
export function band(h: number, daily: boolean): number[] {
  const k = Math.min(1, Math.max(0, (Math.sqrt(h) - 1) / (Math.sqrt(60) - 1)))
  return daily ? Z1.map((a, j) => a + (Z60[j] - a) * k) : FLAT
}
/** Price range expected `h` bars after a close: 8 of 10 cases end between the outer two, 5 of 10 between the inner two. */
export const range = (price: number, move: number, h: number, daily: boolean) => band(h, daily).map(z => price * Math.exp(z * move * Math.sqrt(h)))

/** How far a price usually gets from any bar of a chart. */
export interface Pace { daily: boolean; /** size of a usual move over the h bars after bar i, as a logarithm. NaN with too little history */ over(i: number, h: number): number }
/**
 * Within a day, the time matters: the step over night is many times larger than one of five minutes, and the first and
 * last half hour move more than noon. So every place in the day has its own usual size, learned from the days before,
 * and the recent bars say how wild it is at the moment. `done` tells that the newest bar was the last one of its day.
 */
export function pace(bars: Bar[], ms: number, c: Arr = ta.from(bars, b => b.c), done = false): Pace {
  const n = bars.length, plain = (daily: boolean): Pace => { const m = usual(c); return { daily, over: (i, h) => m[i] * Math.sqrt(h) } }
  if (ms >= DAY) return plain(true)
  const gap = Math.max(3.5 * 36e5, 1.5 * ms), start: number[] = [0]
  for (let i = 1; i < n; i++) if (bars[i].t - bars[i - 1].t > gap) start.push(i)
  // A market without a closing bell.
  if (start.length < 2 && n > 400) return plain(false)
  const day = new Int32Array(n), sq = new Float64Array(n).fill(NaN), rel = new Float64Array(n).fill(NaN), v: number[] = [], seen: number[] = [], len: number[] = [], span: number[] = []
  const often = (a: number[]) => [...a].sort((x, y) => a.filter(q => q === y).length - a.filter(q => q === x).length || y - x)[0] ?? 0
  /** For every day what was known when it began: bars per day, the time from the first to the last, the usual squared step over night, and running sums of the others. */
  const known: ({ size: number; span: number; night: number; sum: Float64Array } | null)[] = []
  for (let k = 0; k < start.length; k++) {
    const a = start[k], z = start[k + 1] ?? n, size = often(len.slice(-10))
    if (k >= 5 && size) {
      // Neighbouring places are averaged, because one place has few days to learn from.
      const sum = new Float64Array(size), R = size > 20 ? 3 : size > 8 ? 1 : 0
      for (let s = 1; s < size; s++) { let t = 0, w = 0; for (let j = Math.max(1, s - R); j <= s + R; j++) if (v[j] > 0) { t += v[j]; w++ } sum[s] = sum[s - 1] + (w ? t / w : 0) }
      known.push(v[0] > 0 && (size < 2 || sum[size - 1] > 0) ? { size, span: often(span.slice(-10)), night: v[0], sum } : null)
    } else known.push(null)
    const e = known[k]
    for (let i = a; i < z; i++) {
      const s = i - a
      day[i] = k
      if (i && c[i] > 0 && c[i - 1] > 0) sq[i] = Math.min(0.06, Math.log(c[i] / c[i - 1]) ** 2)
      if (e && !Number.isNaN(sq[i])) { const u = s ? (s < e.size ? e.sum[s] - e.sum[s - 1] : 0) : e.night; if (u > 0) rel[i] = Math.min(25, sq[i] / u) }
    }
    for (let i = a; i < z; i++) { const s = i - a; if (Number.isNaN(sq[i])) continue; seen[s] = (seen[s] ?? 0) + 1; v[s] = (v[s] ?? 0) + (sq[i] - (v[s] ?? 0)) / Math.min(30, seen[s]) }
    if (k < start.length - 1 && k) { len.push(z - a); span.push(bars[z - 1].t - bars[a].t) }
  }
  // An exchange that is open on US holidays is Toronto, with half a day only on Christmas Eve.
  const toronto = n > 0 && start.some(a => closed(bars[a].t))
  const level = mix(rel), whole = Math.ceil(OPEN / ms), short = start.map(a => n > 0 && american(bars[a].t) && early(bars[a].t, toronto))
  return {
    daily: false,
    over(i, h) {
      const e = known[day[i]]
      if (!e || !(level[i] > 0)) return NaN
      // On a short day the night comes sooner. Bars can be missing, so the time tells whether a day is over.
      const a = start[day[i]], brief = short[day[i]], over = (done && i === n - 1) || bars[i].t - bars[a].t >= (brief ? Math.min(e.span, SHORT - ms) : e.span)
      let size = brief ? Math.min(e.size, Math.ceil(SHORT / ms) + Math.max(0, e.size - whole)) : e.size, s = over ? size - 1 : Math.min(i - a, size - 1), left = h, t = 0
      while (left > 0) { const k = Math.min(left, size - 1 - s); t += e.sum[s + k] - e.sum[s]; left -= k; if (left > 0) { t += e.night; left--; s = 0; size = e.size } }
      return Math.sqrt(t * level[i])
    },
  }
}
/** Price range `h` bars after bar i. */
export const ahead = (p: Pace, price: number, i: number, h: number) => band(h, p.daily).map(z => price * Math.exp(z * p.over(i, h)))
/** Percent of past cases on these bars that ended inside the 8 of 10 range. */
export function held(c: Arr, p: Pace, h: number, from = WARM): { n: number; pct: number } {
  const [lo, , , hi] = band(h, p.daily)
  let n = 0, ok = 0
  for (let i = from; i + h < c.length; i++) { const m = p.over(i, h); if (!(m > 0)) continue; const r = Math.log(c[i + h] / c[i]) / m; n++; if (r >= lo && r <= hi) ok++ }
  return { n, pct: n ? (100 * ok) / n : NaN }
}

/* ------------------------------------------------------------ the whole market */

/** Half of all days move less than this part of `usual`, which a few wild days push up. (Companies since 2015.) */
export const TYPICAL = 0.55
/** One stock of data/market.json. */
export interface Mark {
  s: string
  /** price, percent since the previous close, and the time of both */
  p?: number
  g?: number
  t?: number
  /** a company that counts in everything about "stocks". Funds, indices and second share classes do not. */
  c?: 1
  /** its newest price is from another day than the rest */
  late?: 1 | 2
  /** 1 to 99: percent of the other companies that rose less over the last year, recent months counting more */
  k?: number
  /** percent over 5, 21, 63 and 252 bars */
  r: (number | null)[]
  /** size of its daily moves in percent, for ranges. Null with too little history. */
  u: number | null
  /** today's move in typical days: half of all days move less than 1 */
  z: number | null
  /** volume of the last finished day against its 20-day average */
  rv: number | null
  /** how much it moves with the S&P 500 */
  b?: number
  /** percent below the highest price of a year */
  hi: number
  /** above its 50-day and its 200-day average */
  a: [0 | 1 | null, 0 | 1 | null]
  /** signals of the last days, and how many bars ago */
  sig: [string, number][]
  /** the last year's usual dividends in percent of the price, 0 for a stock that pays none. Missing where they are not known. */
  y?: number
  /** the companies whose days were most like its own over the last year, once the move of the whole market is taken out, and the correlation in percent */
  like?: [string, number][]
}
export interface Breadth { t: number[]; a50: number[]; a200: number[]; hi: number[]; lo: number[] }
export interface Sector { name: string; n: number; /** percent over 1, 5, 21, 63 and 252 bars, by market value */ r: (number | null)[]; a50: number }
export interface Market { v: 2; at: number; /** the newest daily bar is still forming */ open: boolean; /** the day all this is about */ day: number; trial: Trial; ranks: Ranks; /** percent of moves since 2015 inside the expected range, after 1, 5, 20 and 60 days */ held: number[]; marks: Mark[]; breadth: Breadth; sectors: Sector[] }
export interface Stock { s: string; bars: Bar[]; sector?: string; cap?: number; /** a company, which counts in everything about "stocks" */ company: boolean; /** percent since the previous close */ chg: number; /** its dividends, if they are known */ div?: Events['div']; /** the newest price and its time */ price?: number; time?: number; /** the newest bar is finished */ done: boolean; name?: string; /** value of the shares traded on a usual day, to choose between two classes of one company */ traded?: number }

const r2 = (x: number, d = 2) => +x.toFixed(d)
/** Signals this many bars old are still shown. */
export const FRESH = 3
/** Several share classes of one company, each listed with the value of the whole. Only the most traded one counts. */
export function doubles(list: Pick<Stock, 's' | 'name' | 'traded' | 'company'>[]): Set<string> {
  const best = new Map<string, (typeof list)[number]>(), out = new Set<string>()
  for (const q of list) {
    const k = (q.name ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
    if (!q.company || !k) continue
    const was = best.get(k)
    if (!was) best.set(k, q)
    else if ((q.traded ?? 0) > (was.traded ?? 0)) { out.add(was.s); best.set(k, q) } else out.add(q.s)
  }
  return out
}
/** For each company the others that moved most like it. The average of all is taken out first, because in a bad week everything falls. */
export function alike(list: { s: string; bars: Bar[] }[], most = 6, least = 30): Map<string, [string, number][]> {
  const count = new Map<number, number>(), out = new Map<string, [string, number][]>()
  for (const q of list) for (const b of q.bars.slice(-253)) count.set(b.t, (count.get(b.t) ?? 0) + 1)
  const days = [...count].filter(x => x[1] > list.length * 0.5).map(x => x[0]).sort((a, b) => a - b).slice(-253), at = new Map(days.map((t, i) => [t, i])), D = days.length - 1
  if (D < 120 || list.length < least) return out
  const rows = list.map(q => { const r = new Float64Array(D).fill(NaN), b = q.bars; for (let i = Math.max(1, b.length - 253); i < b.length; i++) { const k = at.get(b[i].t); if (k && at.get(b[i - 1].t) === k - 1) r[k - 1] = Math.max(-0.2, Math.min(0.2, b[i].c / b[i - 1].c - 1)) } return r })
  for (let d = 0; d < D; d++) { let s = 0, n = 0; for (const r of rows) if (!Number.isNaN(r[d])) { s += r[d]; n++ } for (const r of rows) r[d] -= s / (n || 1) }
  // Ready for a plain product: mean zero, length one. A company with many missing days is left out.
  const ok = rows.map(r => { let s = 0, n = 0; for (const x of r) if (!Number.isNaN(x)) { s += x; n++ } const m = s / (n || 1); let q = 0; for (let d = 0; d < D; d++) { r[d] = Number.isNaN(r[d]) ? 0 : r[d] - m; q += r[d] ** 2 } const l = Math.sqrt(q); if (l > 0) for (let d = 0; d < D; d++) r[d] /= l; return n >= D * 0.9 && l > 0 })
  const near = list.map((): [string, number][] => [])
  for (let a = 0; a < list.length; a++) if (ok[a]) for (let b = a + 1; b < list.length; b++) if (ok[b]) { let s = 0; const x = rows[a], y = rows[b]; for (let d = 0; d < D; d++) s += x[d] * y[d]; if (s > 0.35) { near[a].push([list[b].s, s]); near[b].push([list[a].s, s]) } }
  list.forEach((q, i) => { if (ok[i]) out.set(q.s, near[i].sort((a, b) => b[1] - a[1]).slice(0, most).map(([s, v]) => [s, Math.round(v * 100)])) })
  return out
}
export function market(stocks: Stock[], spy: string, at: number, o: { least?: number; from?: number } = {}): Market {
  const twice = doubles(stocks), list = stocks.filter(q => q.bars.length > 1), counts = (q: Stock) => q.company && !twice.has(q.s), from = o.from ?? -Infinity, closes = new Map<string, Arr>()
  for (const q of list) closes.set(q.s, ta.from(q.bars, b => b.c))
  const ref = list.find(q => q.s === spy), refAt = new Map(ref?.bars.map((b, i) => [b.t, i])), rc = ref && closes.get(ref.s)!, co = list.filter(counts), newest = (q: Stock) => q.bars.at(-1)!.t
  // The day that most companies have. After a run that broke off, some are a day ahead of the others.
  const lasts = (co.length ? co : list).map(newest).sort((a, b) => a - b), day = lasts[Math.ceil(lasts.length / 2) - 1] ?? 0, today = co.filter(q => newest(q) === day)
  const score = new Map<string, number>(), tests: { bars: Bar[]; hits: Hits }[] = [], marks: Mark[] = [], inside = [1, 5, 20, 60].map(() => [0, 0])
  for (const q of list) {
    const b = q.bars, c = closes.get(q.s)!, n = b.length, i = n - 1, ret = (k: number) => (i >= k ? (c[i] / c[i - k] - 1) * 100 : null), mv = usual(c), hits = findRules(b), s50 = ta.sma(c, 50)[i], s200 = ta.sma(c, 200)[i], vol = ta.sma(ta.from(b, x => x.v), 20), d = q.done ? i : i - 1, side = (avg: number) => (Number.isNaN(avg) ? null : c[i] > avg ? 1 : 0)
    if (q.company && i >= 126) score.set(q.s, strength(c, i))
    if (counts(q)) {
      const cut = q.done ? n : n - 1, start = Math.max(0, b.findIndex(x => x.t >= from) - WARM)
      // The unfinished bar takes no part, and older years only warm up the averages.
      tests.push({ bars: b.slice(start, cut), hits: Object.fromEntries(Object.entries(hits).map(([id, a]) => [id, a.filter(x => x >= start && x < cut).map(x => x - start)])) })
      const t15 = b.findIndex(x => x.t >= Date.UTC(2015, 0, 1))
      if (t15 >= 0) [1, 5, 20, 60].forEach((h, k) => { const x = held(c, { daily: true, over: (j, m) => mv[j] * Math.sqrt(m) }, h, Math.max(WARM, t15)); if (x.n) { inside[k][0] += x.n; inside[k][1] += (x.n * x.pct) / 100 } })
    }
    // Shared moves with the index over the last year.
    let beta: number | undefined
    if (rc && q !== ref) {
      const xs: number[] = [], ys: number[] = []
      for (let k = Math.max(1, n - 252); k < n; k++) { const j = refAt.get(b[k].t); if (j && refAt.get(b[k - 1].t) === j - 1) { xs.push(rc[j] / rc[j - 1] - 1); ys.push(c[k] / c[k - 1] - 1) } }
      if (xs.length > 100) { const mx = xs.reduce((s, x) => s + x, 0) / xs.length, my = ys.reduce((s, x) => s + x, 0) / ys.length; let a = 0, v = 0; xs.forEach((x, k) => { a += (x - mx) * (ys[k] - my); v += (x - mx) ** 2 }); if (v) beta = r2(a / v) }
    }
    marks.push({
      s: q.s, ...(q.price !== undefined ? { p: q.price, g: q.chg, t: q.time } : {}), ...(counts(q) ? { c: 1 as const } : {}), ...(newest(q) === day ? {} : { late: newest(q) > day ? 2 as const : 1 as const }), r: [5, 21, 63, 252].map(k => { const x = ret(k); return x === null ? null : r2(x) }),
      u: mv[i] > 0 ? r2(mv[i] * 100, 3) : null, z: mv[i - 1] > 0 ? r2(Math.log(1 + q.chg / 100) / (mv[i - 1] * TYPICAL), 1) : null, rv: d > 0 && vol[d - 1] > 0 ? r2(b[d].v / vol[d - 1], 1) : null, b: beta,
      hi: r2((c[i] / b.slice(-252).reduce((m, x) => Math.max(m, x.h), 0) - 1) * 100, 1), a: [side(s50), side(s200)], ...(q.div && yieldOf(q.div, c[i], b[i].t) !== undefined ? { y: r2(yieldOf(q.div, c[i], b[i].t)!) } : {}),
      sig: Object.entries(hits).flatMap(([id, a]) => { const k = a.at(-1); return k !== undefined && i - k < FRESH ? [[id, i - k] as [string, number]] : [] }).sort((x, y) => x[1] - y[1]),
    })
  }
  // A second share class is placed among the companies without taking a place of its own.
  const rank = co.flatMap(q => score.get(q.s) ?? []).sort((a, b) => a - b)
  for (const m of marks) { const v = score.get(m.s); if (v === undefined || rank.length < 2) continue; const below = rank.findIndex(x => x >= v); m.k = Math.max(1, Math.min(99, Math.round((100 * (below < 0 ? rank.length : below)) / (rank.length - 1)))) }

  const like = alike(co, 6, o.least)
  for (const m of marks) { const l = like.get(m.s); if (l?.length) m.like = l }

  /* How many stocks take part, day by day for a year. */
  const days = [...new Set(co.flatMap(q => q.bars.slice(-260).map(b => b.t)))].sort((a, b) => a - b), cnt = new Map(days.map(t => [t, [0, 0, 0, 0, 0, 0]]))
  for (const q of co) {
    const c = closes.get(q.s)!, s50 = ta.sma(c, 50), s200 = ta.sma(c, 200), hi = ta.highest(c, 252), lo = ta.lowest(c, 252)
    for (let i = Math.max(0, c.length - 260); i < c.length; i++) { const e = cnt.get(q.bars[i].t)!; if (!Number.isNaN(s50[i])) { e[0]++; if (c[i] > s50[i]) e[1]++ } if (!Number.isNaN(s200[i])) { e[2]++; if (c[i] > s200[i]) e[3]++ } if (i >= 251) { if (c[i] === hi[i]) e[4]++; if (c[i] === lo[i]) e[5]++ } }
  }
  // A day on which only a few stocks have a price is a holiday or a fault.
  const good = days.filter(t => cnt.get(t)![0] > co.length * 0.5).slice(-252), g = (k: number, of?: number) => good.map(t => { const e = cnt.get(t)!; return of === undefined ? e[k] : e[of] ? r2((100 * e[k]) / e[of], 1) : 0 })
  const names = [...new Set(co.map(q => q.sector).filter((x): x is string => !!x))], markBy = new Map(marks.map(m => [m.s, m]))
  const sectors = names.map((name): Sector => {
    const xs = co.filter(q => q.sector === name), old = xs.filter(q => markBy.get(q.s)!.a[0] !== null), avg = (qs: Stock[], f: (q: Stock) => number | null) => { let s = 0, w = 0; for (const q of qs) { const v = f(q), k = q.cap ?? 0; if (v === null || !k) continue; const was = k / (1 + v / 100); s += k - was; w += was } return w ? r2((100 * s) / w) : null }
    return { name, n: xs.length, r: [avg(xs.filter(q => newest(q) === day), q => q.chg), ...[0, 1, 2, 3].map(k => avg(xs, q => markBy.get(q.s)!.r[k]))], a50: old.length ? r2((100 * old.filter(q => markBy.get(q.s)!.a[0]).length) / old.length, 0) : 0 }
  })
  const t = trial(tests, o.least), rk = ranks(tests.map(x => x.bars), o.least)
  return { v: 2, at, open: today.filter(q => !q.done).length > today.length / 2, day, trial: { ...t, rules: t.rules.map(x => ({ ...x, x: x.x.map(v => r2(v)), t: x.t.map(v => r2(v, 1)), se: r2(x.se, 3), half: [r2(x.half[0]), r2(x.half[1])], up: r2(x.up, 1), all: r2(x.all, 1) })) }, ranks: { months: rk.months, top: [r2(rk.top[0]), r2(rk.top[1], 1)], bottom: [r2(rk.bottom[0]), r2(rk.bottom[1], 1)] }, held: inside.map(([n, k]) => (n ? r2((100 * k) / n, 1) : NaN)), marks, breadth: { t: good, a50: g(1, 0), a200: g(3, 2), hi: g(4), lo: g(5) }, sectors }
}
export { ruleById, RULES }
