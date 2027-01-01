/** What the past prices of one stock say about it. Everything here looks back; where it was tested whether it also looks ahead, the result is noted. */
import { lately, median, share, type Payer } from './dividends'
import { chance, standOut } from './study'
import * as ta from './ta'
import type { Arr, Bar } from './types'

const DAY = 864e5
/** Trading days of a year. */
export const YEAR = 252

/* ------------------------------------------------------------ returns */

/** The same day some months earlier. The 31st becomes the last day of a shorter month. */
export function monthsBack(t: number, n: number): number {
  const d = new Date(t), m = d.getUTCFullYear() * 12 + d.getUTCMonth() - n, y = Math.floor(m / 12), last = new Date(Date.UTC(y, (m % 12) + 1, 0)).getUTCDate()
  return Date.UTC(y, m % 12, Math.min(d.getUTCDate(), last))
}
/** The last bar at or before `t`, or -1. */
export function barAt(bars: Bar[], t: number): number { let a = 0, z = bars.length; while (a < z) { const m = (a + z) >> 1; if (bars[m].t <= t) a = m + 1; else z = m } return a - 1 }
/** Percent from `from` to the newest bar. Null if the prices begin later. */
export function gain(bars: Bar[], v: Arr, from: number, yearly = false): number | null {
  const i = barAt(bars, from), n = bars.length - 1, years = (bars[n]?.t - from) / (365.25 * DAY)
  if (i < 0 || !(v[i] > 0) || i === n) return null
  return ((v[n] / v[i]) ** (yearly && years > 1 ? 1 / years : 1) - 1) * 100
}
export const SPANS: { id: string; label: string; yearly?: boolean; from(t: number): number }[] = [
  { id: '1m', label: '1 month', from: t => monthsBack(t, 1) }, { id: '3m', label: '3 months', from: t => monthsBack(t, 3) }, { id: '6m', label: '6 months', from: t => monthsBack(t, 6) },
  { id: 'ytd', label: 'This year', from: t => Date.UTC(new Date(t).getUTCFullYear(), 0, 1) - 1 }, { id: '1y', label: '1 year', from: t => monthsBack(t, 12) },
  { id: '3y', label: '3 years', yearly: true, from: t => monthsBack(t, 36) }, { id: '5y', label: '5 years', yearly: true, from: t => monthsBack(t, 60) }, { id: '10y', label: '10 years', yearly: true, from: t => monthsBack(t, 120) }, { id: '20y', label: '20 years', yearly: true, from: t => monthsBack(t, 240) },
]

/* ------------------------------------------------------------ months of the year */

export interface Season { /** average in percent, share of months that rose, how many */ avg: number; up: number; n: number; /** further from this stock's other months than luck would explain */ odd: boolean }
export interface Seasons { years: { y: number; m: (number | null)[]; all: number | null }[]; months: Season[]; /** the average of any month */ any: number }
/**
 * Percent of every month, and whether any month of the year is different. Checked on 471 companies since 2010: months that
 * had been good ones for ten years were better than average again in 50.5 of 100 cases, so this says next to nothing about the next one.
 */
export function seasons(bars: Bar[], now: number): Seasons {
  const key = (t: number) => { const d = new Date(t); return d.getUTCFullYear() * 12 + d.getUTCMonth() }, close = new Map<number, number>(), by = new Map<number, number>(), cur = key(now)
  for (const b of bars) close.set(key(b.t), b.c)
  for (const [k, c] of close) { const p = close.get(k - 1); if (p && p > 0) by.set(k, (c / p - 1) * 100) }
  const done = [...by].filter(([k]) => k < cur), all = done.map(x => x[1]), any = all.reduce((s, x) => s + x, 0) / (all.length || 1)
  const raw = Array.from({ length: 12 }, (_, m) => {
    const r = done.filter(([k]) => k % 12 === m).map(x => x[1]), n = r.length, avg = r.reduce((s, x) => s + x, 0) / (n || 1), rest = done.filter(([k]) => k % 12 !== m).map(x => x[1]), other = rest.reduce((s, x) => s + x, 0) / (rest.length || 1)
    const v = (a: number[], q: number) => a.reduce((s, x) => s + (x - q) ** 2, 0) / Math.max(1, a.length - 1), se = Math.sqrt(v(r, avg) / (n || 1) + v(rest, other) / (rest.length || 1))
    return { n, avg: n ? avg : NaN, up: n ? (100 * r.filter(x => x > 0).length) / n : NaN, t: n >= 10 && se > 0 ? (avg - other) / se : 0 }
  })
  // With few years, a large value is less unusual than the normal distribution says. This is Wallace's correction for it, near enough.
  const wide = (t: number, n: number) => (t * (1 - 1 / (4 * (n - 1)))) / Math.sqrt(1 + (t * t) / (2 * (n - 1)))
  const odd = standOut(raw.map(x => (x.t ? chance(wide(x.t, x.n)) : 1)), 0.05), first = Math.floor(Math.min(...by.keys()) / 12), last = Math.floor(Math.max(...by.keys()) / 12)
  const years = by.size ? Array.from({ length: last - first + 1 }, (_, i) => {
    const y = first + i, m = Array.from({ length: 12 }, (_, k) => by.get(y * 12 + k) ?? null), end = [...Array(12).keys()].map(k => close.get(y * 12 + 11 - k)).find(c => c !== undefined), start = close.get(y * 12 - 1)
    return { y, m, all: start && end !== undefined ? (end / start - 1) * 100 : null }
  }).reverse() : []
  return { years, months: raw.map(({ t: _, ...x }, i) => ({ ...x, odd: odd[i] })), any }
}

/* ------------------------------------------------------------ falls */

export interface Fall { /** bar of the highest close before it, of the lowest, and of the first one back at the old height */ from: number; low: number; back: number | null; /** percent, below zero */ depth: number }
/** Every fall from a highest close until that close is reached again. The last one may still be open. */
export function falls(c: Arr): Fall[] {
  const out: Fall[] = []
  let p = 0, low = 0
  for (let i = 1; i < c.length; i++) {
    if (c[i] >= c[p]) { if (low > p) out.push({ from: p, low, back: i, depth: (c[low] / c[p] - 1) * 100 }); p = low = i } else if (low === p || c[i] < c[low]) low = i
  }
  if (low > p) out.push({ from: p, low, back: null, depth: (c[low] / c[p] - 1) * 100 })
  return out
}
/** Percent below the highest close so far, bar by bar. */
export function under(c: Arr): Arr { let m = -Infinity; return ta.map(c, x => { m = Math.max(m, x); return m > 0 ? (x / m - 1) * 100 : NaN }) }

/* ------------------------------------------------------------ risk */

export interface Risk { /** percent a year */ vol: number; /** how far it moves for each percent of the market, and how closely */ beta: number | null; corr: number | null; best: number; worst: number; /** share of days that rose */ up: number }
/** Size of the daily moves over the last year. `best` and `worst` are the bars of the largest ones ever. */
export function risk(bars: Bar[], market: Bar[] = []): Risk {
  const n = bars.length, r = (b: Bar[], i: number) => b[i].c / b[i - 1].c - 1
  let best = 1, worst = 1, up = 0
  for (let i = 1; i < n; i++) { const x = r(bars, i); if (x > r(bars, best)) best = i; if (x < r(bars, worst)) worst = i; if (x > 0) up++ }
  const sd = (a: number[]) => { const m = a.reduce((s, x) => s + x, 0) / a.length; return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / Math.max(1, a.length - 1)) }, year = Array.from({ length: Math.min(YEAR, n - 1) }, (_, k) => r(bars, n - 1 - k))
  const at = new Map(market.map((b, i) => [b.t, i])), xs: number[] = [], ys: number[] = []
  for (let i = Math.max(1, n - YEAR); i < n; i++) { const j = at.get(bars[i].t); if (j && market[j - 1].t === bars[i - 1].t) { xs.push(r(market, j)); ys.push(r(bars, i)) } }
  const k = xs.length, mx = xs.reduce((s, x) => s + x, 0) / k, my = ys.reduce((s, x) => s + x, 0) / k, cov = xs.reduce((s, x, i) => s + (x - mx) * (ys[i] - my), 0) / (k - 1), ok = k > 100 && sd(xs) > 0 && sd(ys) > 0
  return { vol: year.length > 20 ? sd(year) * Math.sqrt(YEAR) * 100 : NaN, beta: ok ? cov / sd(xs) ** 2 : null, corr: ok ? cov / (sd(xs) * sd(ys)) : null, best, worst, up: n > 1 ? (100 * up) / (n - 1) : NaN }
}

/* ------------------------------------------------------------ similar moments */

/** Bars compared, bars shown afterwards, and how many moments. */
export const LOOK = 40, NEXT = 20, MANY = 20
export interface Moments { at: number[]; /** percent from the moment on, for the bars from -LOOK to NEXT, as they really were */ paths: number[][]; now: number[]; /** share that rose, and the middle result, in percent */ up: number; mid: number; /** the same after any moment */ any: number; anyMid: number }
/**
 * The times at which the last bars looked most like the newest ones, measured in usual moves, so that calm and wild years can be
 * compared. Checked on 471 companies, each against its own past, on 176 days since 1999: whether the next 20 days
 * beat the market was told rightly in 50.3 of 100 cases. It is a picture of what can happen, not a forecast.
 */
export function moments(bars: Bar[]): Moments | null {
  const n = bars.length, q = n - 1, last = q - LOOK - NEXT, W = 20, step = LOOK / W
  if (last < LOOK + 400 || bars.some(b => !(b.c > 0))) return null
  const lc = Float64Array.from(bars, b => Math.log(b.c)), u = new Float64Array(n)
  let e = 0
  for (let i = 1; i < n; i++) { const x = (lc[i] - lc[i - 1]) ** 2; e = i < LOOK ? (e * (i - 1) + x) / i : e * 0.97 + x * 0.03; u[i] = Math.max(1e-4, Math.sqrt(e)) }
  const shape = (i: number, k: number) => (lc[i] - lc[i - (k + 1) * step]) / (u[i] * Math.sqrt((k + 1) * step)), mine = Array.from({ length: W }, (_, k) => shape(q, k)), d = new Float64Array(last + 1).fill(Infinity), rest: number[] = []
  for (let i = LOOK; i <= last; i++) { let s = 0; for (let k = 0; k < W; k++) s += (mine[k] - shape(i, k)) ** 2; d[i] = s; rest.push(lc[i + NEXT] - lc[i]) }
  const at: number[] = []
  while (at.length < MANY) {
    let m = -1
    for (let i = LOOK; i <= last; i++) if (d[i] < (m < 0 ? Infinity : d[m])) m = i
    if (m < 0) break
    at.push(m)
    // The days around it are the same moment.
    for (let i = Math.max(0, m - LOOK / 2); i <= Math.min(last, m + LOOK / 2); i++) d[i] = Infinity
  }
  const pc = (x: number) => (Math.exp(x) - 1) * 100, path = (i: number, to: number) => Array.from({ length: LOOK + to + 1 }, (_, k) => pc(lc[i - LOOK + k] - lc[i])), paths = at.map(i => path(i, NEXT)), ends = paths.map(p => p[LOOK + NEXT])
  return { at, paths, now: path(q, 0), up: (100 * ends.filter(x => x > 0).length) / ends.length, mid: median(ends), any: (100 * rest.filter(x => x > 0).length) / rest.length, anyMid: pc(median(rest)) }
}

/* ------------------------------------------------------------ in words */

export interface Facts { name: string; bars: Bar[]; /** with dividends */ value: Arr; market?: { name: string; bars: Bar[]; value: Arr }; pays?: Payer | null; /** are its dividends known? */ paysKnown: boolean; /** are the values without dividends for now? */ plain?: boolean; fmt(p: number): string }
const pc = (x: number, d = 1) => `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(x).toFixed(d)}%`, month = (t: number) => new Date(t).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', year: 'numeric' }), day = (t: number) => new Date(t).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', day: 'numeric', year: 'numeric' })
/** How long something took, in the largest unit that fits. */
export const lasted = (ms: number) => { const d = Math.round(ms / DAY); return d < 60 ? `${d} ${d === 1 ? 'day' : 'days'}` : d < 700 ? `${Math.round(d / 30.44)} months` : `${(d / 365.25).toFixed(1).replace(/\.0$/, '')} years` }
/** The stock in a few sentences. Each one comes from a number on the page, and none says what comes next. */
export function story(f: Facts): string[] {
  const { bars, value, market, pays, plain, fmt } = f, n = bars.length - 1, c = ta.from(bars, b => b.c), out: string[] = []
  if (n < 1) return out
  const last = bars[n].t, top = c.reduce((m, x, i) => (x >= c[m] ? i : m), 0), s50 = ta.sma(c, 50)[n], s200 = ta.sma(c, 200)[n], a = c[n] > s50, b = c[n] > s200
  const trend = Number.isNaN(s200) ? '' : a && b ? ' It is above both its 50-day and its 200-day average.' : !a && !b ? ' It is below both its 50-day and its 200-day average.' : ` It is ${a ? 'above' : 'below'} its 50-day average but ${b ? 'above' : 'below'} its 200-day average.`
  out.push(`The price is ${fmt(c[n])} as of ${day(last)}, ${top === n ? 'the highest close ever' : `${pc(Math.abs(c[n] / c[top] - 1) * 100).slice(1)} below the highest close, which was ${fmt(c[top])} on ${day(bars[top].t)}`}.${trend}`)
  const one = gain(bars, value, monthsBack(last, 12)), ten = gain(bars, value, monthsBack(last, 120), true), m1 = market ? gain(market.bars, market.value, monthsBack(last, 12)) : null, m10 = market ? gain(market.bars, market.value, monthsBack(last, 120), true) : null, div = pays && !pays.over && !plain ? ', dividends included' : ''
  if (one !== null) out.push(`Over the last year it returned ${pc(one)}${div}${m1 !== null ? `, and the ${market!.name} ${pc(m1)}` : ''}.${ten !== null ? ` Over ten years that was ${pc(ten)} a year${m10 !== null ? ` against ${pc(m10)}` : ''}.` : ''}`)
  const r = risk(bars, market?.bars), worst = falls(c).reduce<Fall | null>((w, x) => (!w || x.depth < w.depth ? x : w), null)
  const beta = r.beta === null || r.corr === null ? '' : Math.abs(r.corr) < 0.2 ? 'Over the last year it hardly moved with the market. ' : r.corr < 0 ? `Over the last year it moved against the market, by about ${Math.abs(r.beta).toFixed(1)}% for every 1%. ` : `Over the last year it moved about ${Math.abs(r.beta).toFixed(1)}% for every 1% of the market. `
  if (worst) out.push(`${beta}Its deepest fall was ${pc(worst.depth, 0)}, from ${month(bars[worst.from].t)} to ${month(bars[worst.low].t)}${worst.back === null ? ', and it has not been back at that height since' : `. It took ${lasted(bars[worst.back].t - bars[worst.from].t)} until it was back at the old height`}.`)
  if (f.paysKnown) out.push(!pays ? 'It has not paid a dividend in the time covered here.' : pays.over ? (lately(pays, last) ? `The last dividend known here is from ${month(pays.last[0])}. It may have stopped since, or the source may have a gap.` : `It used to pay a dividend, the last one in ${month(pays.last[0])}.`) : `Its dividends of the last year add up to ${share(pays.year)} a share, ${((pays.year / c[n]) * 100).toFixed(1)}% of the price${pays.extra > 0 ? `, with ${share(pays.extra)} paid on top of the usual ones` : ''}${pays.grew !== null && Math.abs(pays.grew) >= 0.5 ? `. They have ${pays.grew > 0 ? 'grown' : 'shrunk'} by ${Math.abs(pays.grew).toFixed(0)}% a year over five years` : ''}.`)
  return out
}
