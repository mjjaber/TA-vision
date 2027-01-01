/**
 * What past prices say about signals, and how far prices usually move. Used by the price collector for all stocks
 * together, and by the page for one chart.
 *
 * How a signal is tested: it is known at the close, so the stock is bought at the next open and sold at the close
 * `h` bars after the signal. From that result the average result of all stocks over the same days is taken away. What is
 * left is what the signal added. Signals of one month share the same news, so they count as one group when judging luck.
 */
import { findRules, ruleById, RULES, type Hits } from './rules'
import * as ta from './ta'
import type { Arr, Bar } from './types'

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
  /** 1: did what traders expect of it. -1: did the opposite. 0: no difference that stands out from luck. */
  ok: 1 | 0 | -1
}
export interface Trial { from: number; to: number; stocks: number; rules: Tested[] }

const WARM = 250
/** Test all rules on all series. Each series holds finished daily bars. Days with fewer than `least` stocks do not count. */
export function trial(series: { bars: Bar[]; hits?: Hits }[], least = 50): Trial {
  const use = series.filter(s => s.bars.length > WARM + 21), day = (b: Bar) => Math.floor(b.t / DAY)
  const first = Math.min(...use.map(s => day(s.bars[WARM]))), last = Math.max(...use.map(s => day(s.bars.at(-1)!))), w = last - first + 1
  if (!use.length) return { from: 0, to: 0, stocks: 0, rules: RULES.map(r => ({ id: r.id, n: 0, x: [NaN, NaN, NaN], t: [0, 0, 0], se: NaN, half: [NaN, NaN], up: NaN, all: NaN, ok: 0 })) }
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
  const mid = w / 2, res = RULES.map(r => { const e = ev.get(r.id)!, q = won.get(r.id)!, a = e.map(grouped); return { r, e, q, a, early: grouped(e[1].filter(x => x.d < mid)).mean, late: grouped(e[1].filter(x => x.d >= mid)).mean } })
  const out = standOut(res.map(x => (x.a[1].n >= 100 ? chance(x.a[1].t) : 1)))
  return {
    from: first * DAY, to: last * DAY, stocks: use.length,
    rules: res.map(({ r, q, a, early, late }, k): Tested => {
      const m = a[1].mean, real = out[k] && Math.sign(early) === Math.sign(m) && Math.sign(late) === Math.sign(m)
      return { id: r.id, n: a[1].n, x: a.map(z => z.mean * 100), t: a.map(z => z.t), se: a[1].t ? Math.abs((m / a[1].t) * 100) : NaN, half: [early * 100, late * 100], up: (100 * q[1]) / q[0], all: (100 * q[2]) / q[0], ok: real ? (Math.sign(m) === r.dir ? 1 : -1) : 0 }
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
  const sq = ta.map(c, (x, i) => (i && c[i - 1] > 0 && x > 0 ? Math.min(0.06, Math.log(x / c[i - 1]) ** 2) : NaN)), win = [[20, 0.4], [60, 0.3], [250, 0.3]].map(([n, w]) => ({ w, v: ta.sma(sq, n) }))
  return ta.map(c, (_, i) => { let s = 0, w = 0; for (const q of win) if (!Number.isNaN(q.v[i])) { s += q.w * q.v[i]; w += q.w } return w ? Math.sqrt(s / w) : NaN })
}
/**
 * Where prices ended, in units of usual move times the square root of the number of bars: the lowest tenth, the lowest
 * quarter, the highest quarter, the highest tenth. Measured on daily prices from 2003 to 2014, so the years since then
 * are a fair test. Daily bars of stocks lean upward over time. Short bars do not.
 */
const Z1 = [-1.13, -0.5, 0.64, 1.23], Z60 = [-1.04, -0.37, 0.8, 1.3], FLAT = [-1.17, -0.56, 0.56, 1.17]
export function band(h: number, daily: boolean): number[] {
  const k = Math.min(1, Math.max(0, (Math.sqrt(h) - 1) / (Math.sqrt(60) - 1)))
  return daily ? Z1.map((a, j) => a + (Z60[j] - a) * k) : FLAT
}
/** Price range expected `h` bars after a close: 8 of 10 cases end between the outer two, 5 of 10 between the inner two. */
export const range = (price: number, move: number, h: number, daily: boolean) => band(h, daily).map(z => price * Math.exp(z * move * Math.sqrt(h)))
/** Percent of past cases on these bars that ended inside the 8 of 10 range. */
export function held(c: Arr, move: Arr, h: number, daily: boolean, from = WARM): { n: number; pct: number } {
  const [lo, , , hi] = band(h, daily), k = Math.sqrt(h)
  let n = 0, ok = 0
  for (let i = from; i + h < c.length; i++) { if (!(move[i] > 0)) continue; const r = Math.log(c[i + h] / c[i]) / (move[i] * k); n++; if (r >= lo && r <= hi) ok++ }
  return { n, pct: n ? (100 * ok) / n : NaN }
}

/* ------------------------------------------------------------ the whole market */

/** One stock of data/market.json. */
export interface Mark {
  s: string
  /** 1 to 99: percent of the other stocks that rose less over the last year, recent months counting more */
  k?: number
  /** percent over 5, 21, 63 and 252 bars */
  r: (number | null)[]
  /** usual move per day in percent */
  u: number
  /** today's move in usual moves */
  z: number
  /** volume of the last finished day against its 20-day average */
  rv: number | null
  /** how much it moves with the S&P 500 */
  b?: number
  /** percent below the highest close of a year */
  hi: number
  /** above its 50-day and its 200-day average */
  a: [0 | 1, 0 | 1 | null]
  /** signals of the last days, and how many bars ago */
  sig: [string, number][]
}
export interface Breadth { t: number[]; a50: number[]; a200: number[]; hi: number[]; lo: number[] }
export interface Sector { name: string; n: number; /** percent over 1, 5, 21, 63 and 252 bars, by market value */ r: number[]; a50: number }
export interface Market { v: 1; at: number; /** the newest daily bar is still forming */ open: boolean; day: number; trial: Trial; ranks: Ranks; /** percent of moves since 2015 inside the expected range, after 1, 5, 20 and 60 days */ held: number[]; marks: Mark[]; breadth: Breadth; sectors: Sector[] }
export interface Stock { s: string; bars: Bar[]; sector?: string; cap?: number; /** a company, which counts in everything about "stocks" */ company: boolean; /** percent since the previous close */ chg: number; /** the newest bar is finished */ done: boolean }

const r2 = (x: number, d = 2) => +x.toFixed(d)
/** Signals this many bars old are still shown. */
export const FRESH = 3
export function market(list: Stock[], spy: string, at: number, o: { least?: number; from?: number } = {}): Market {
  const from = o.from ?? -Infinity, closes = new Map<string, Arr>(), all = list.filter(q => q.bars.length > 60)
  for (const q of all) closes.set(q.s, ta.from(q.bars, b => b.c))
  const ref = all.find(q => q.s === spy), refAt = new Map(ref?.bars.map((b, i) => [b.t, i])), rc = ref && closes.get(ref.s)!
  const day = Math.max(...all.filter(q => q.company).map(q => q.bars.at(-1)!.t)), score = new Map<string, number>(), tests: { bars: Bar[]; hits: Hits }[] = [], marks: Mark[] = []
  const inside = [1, 5, 20, 60].map(() => [0, 0])
  for (const q of all) {
    const b = q.bars, c = closes.get(q.s)!, n = b.length, i = n - 1, ret = (k: number) => (i >= k ? (c[i] / c[i - k] - 1) * 100 : null), mv = usual(c), hits = findRules(b), s50 = ta.sma(c, 50)[i], s200 = ta.sma(c, 200)[i], vol = ta.sma(ta.from(b, x => x.v), 20), d = q.done ? i : i - 1
    if (q.company) {
      const cut = q.done ? n : n - 1, start = Math.max(0, b.findIndex(x => x.t >= from) - WARM)
      // The unfinished bar takes no part, and older years only warm up the averages.
      tests.push({ bars: b.slice(start, cut), hits: Object.fromEntries(Object.entries(hits).map(([id, a]) => [id, a.filter(x => x >= start && x < cut).map(x => x - start)])) })
      if (i >= 126) score.set(q.s, strength(c, i))
      const t15 = b.findIndex(x => x.t >= Date.UTC(2015, 0, 1))
      if (t15 >= 0) [1, 5, 20, 60].forEach((h, k) => { const x = held(c, mv, h, true, Math.max(WARM, t15)); if (x.n) { inside[k][0] += x.n; inside[k][1] += (x.n * x.pct) / 100 } })
    }
    // Shared moves with the index over the last year.
    let beta: number | undefined
    if (rc && q !== ref) {
      const xs: number[] = [], ys: number[] = []
      for (let k = Math.max(1, n - 252); k < n; k++) { const j = refAt.get(b[k].t); if (j && refAt.get(b[k - 1].t) === j - 1) { xs.push(rc[j] / rc[j - 1] - 1); ys.push(c[k] / c[k - 1] - 1) } }
      if (xs.length > 100) { const mx = xs.reduce((s, x) => s + x, 0) / xs.length, my = ys.reduce((s, x) => s + x, 0) / ys.length; let a = 0, v = 0; xs.forEach((x, k) => { a += (x - mx) * (ys[k] - my); v += (x - mx) ** 2 }); if (v) beta = r2(a / v) }
    }
    marks.push({
      s: q.s, r: [5, 21, 63, 252].map(k => { const x = ret(k); return x === null ? null : r2(x) }), u: r2(mv[i - 1] * 100), z: mv[i - 1] ? r2(Math.log(1 + q.chg / 100) / mv[i - 1], 1) : 0, rv: vol[d - 1] > 0 ? r2(b[d].v / vol[d - 1], 1) : null, b: beta,
      hi: r2((c[i] / Math.max(...c.slice(-252)) - 1) * 100, 1), a: [c[i] > s50 ? 1 : 0, Number.isNaN(s200) ? null : c[i] > s200 ? 1 : 0],
      sig: Object.entries(hits).flatMap(([id, a]) => { const k = a.at(-1); return k !== undefined && i - k < FRESH ? [[id, i - k] as [string, number]] : [] }).sort((x, y) => x[1] - y[1]),
    })
  }
  const rank = [...score].sort((a, b) => a[1] - b[1]).map(x => x[0]), place = new Map(rank.map((s, k) => [s, Math.max(1, Math.min(99, Math.round((100 * k) / Math.max(1, rank.length - 1))))]))
  for (const m of marks) if (place.has(m.s)) m.k = place.get(m.s)

  /* How many stocks take part, day by day for a year. */
  const co = all.filter(q => q.company), days = [...new Set(co.flatMap(q => q.bars.slice(-260).map(b => b.t)))].sort((a, b) => a - b), cnt = new Map(days.map(t => [t, [0, 0, 0, 0, 0, 0]]))
  for (const q of co) {
    const c = closes.get(q.s)!, s50 = ta.sma(c, 50), s200 = ta.sma(c, 200), hi = ta.highest(c, 252), lo = ta.lowest(c, 252)
    for (let i = Math.max(0, c.length - 260); i < c.length; i++) { const e = cnt.get(q.bars[i].t)!; if (!Number.isNaN(s50[i])) { e[0]++; if (c[i] > s50[i]) e[1]++ } if (!Number.isNaN(s200[i])) { e[2]++; if (c[i] > s200[i]) e[3]++ } if (i >= 251) { if (c[i] === hi[i]) e[4]++; if (c[i] === lo[i]) e[5]++ } }
  }
  // A day on which only a few stocks have a price is a holiday or a fault.
  const good = days.filter(t => cnt.get(t)![0] > co.length * 0.5).slice(-252), g = (k: number, of?: number) => good.map(t => { const e = cnt.get(t)!; return of === undefined ? e[k] : e[of] ? r2((100 * e[k]) / e[of], 1) : 0 })
  const names = [...new Set(co.map(q => q.sector).filter((x): x is string => !!x))], markBy = new Map(marks.map(m => [m.s, m]))
  const sectors = names.map((name): Sector => {
    const xs = co.filter(q => q.sector === name), avg = (f: (q: Stock) => number | null) => { let s = 0, w = 0; for (const q of xs) { const v = f(q), k = q.cap ?? 0; if (v === null || !k) continue; const was = k / (1 + v / 100); s += k - was; w += was } return w ? r2((100 * s) / w) : 0 }
    return { name, n: xs.length, r: [avg(q => q.chg), ...[0, 1, 2, 3].map(k => avg(q => markBy.get(q.s)!.r[k]))], a50: r2((100 * xs.filter(q => markBy.get(q.s)!.a[0]).length) / xs.length, 0) }
  })
  const t = trial(tests, o.least), rk = ranks(tests.map(x => x.bars), o.least)
  return { v: 1, at, open: co.filter(q => !q.done).length > co.length / 2, day, trial: { ...t, rules: t.rules.map(x => ({ ...x, x: x.x.map(v => r2(v)), t: x.t.map(v => r2(v, 1)), se: r2(x.se, 3), half: [r2(x.half[0]), r2(x.half[1])], up: r2(x.up, 1), all: r2(x.all, 1) })) }, ranks: { months: rk.months, top: [r2(rk.top[0]), r2(rk.top[1], 1)], bottom: [r2(rk.bottom[0]), r2(rk.bottom[1], 1)] }, held: inside.map(([n, k]) => (n ? r2((100 * k) / n, 1) : NaN)), marks, breadth: { t: good, a50: g(1, 0), a200: g(3, 2), hi: g(4), lo: g(5) }, sectors }
}
export { ruleById, RULES }
