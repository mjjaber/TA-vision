/** Screener and heatmap logic, kept free of the page so that it can be tested. */
import { chartPatterns, candlePatterns, levels, technicalRating } from '../engine/auto'
import type { Also } from '../engine/ask'
import { CondEval, reach, type Cond } from '../engine/conditions'
import { findRules, RULES } from '../engine/rules'
import { changeSince, daysOf, type From } from '../engine/since'
import * as ta from '../engine/ta'
import type { Bar } from '../engine/types'

export interface ScanRow { symbol: string; name: string; price: number; chg: number; vol: number; cap: number; rvol: number; rsi: number; atr: number; adx: number; trend: number; rating: number; hi: number; pattern: string; candle: string; /** signals of the last bar */ signal: string; /** 1 to 99 against the other companies, on daily prices */ strength: number; /** the last year's usual dividends in percent of the price */ yield: number; hit: boolean
  /** every name found, as "|double bottom|bull flag|" */ patterns: string; candles: string; /** percent down to the next support and up to the next resistance */ sup: number; res: number; /** change in percent over the bars, or since the day, that were asked for */ over: number }

/** Does a stock pass a limit that is not part of a chart? */
export const passes = (r: ScanRow, a: Also) => ('is' in a ? (a.is.length ? a.is.some(n => r[a.k === 'pattern' ? 'patterns' : 'candles'].includes(`|${n}|`)) : !!r[a.k]) : a.op === '>' ? r[a.k] > a.v : r[a.k] < a.v)

export function scan(symbol: string, all: Bar[], ms: number, conds: Cond[], quote?: { chg: number; vol?: number; cap?: number; name?: string; strength?: number; yield?: number }, now = Date.now(), over: number | From = 0, daily?: Bar[]): ScanRow | null {
  // A rule about 400 bars says nothing about a stock with 300. Only the rules need more than the last 300.
  const bars = all.slice(-300), n = bars.length
  if (n < 60 || all.length <= reach(conds)) return null
  const f = (g: (b: Bar) => number) => Float64Array.from(bars, g), h = f(b => b.h), l = f(b => b.l), c = f(b => b.c), v = f(b => b.v), i = n - 1
  const days = daily && daysOf(daily), ema = ta.ema(c, 50), last = bars[i], day = (k: number) => Math.floor(bars[k].t / 864e5)
  // Without a quote, today's move is counted from the last bar of the day before.
  let back = n - 2
  while (back > 0 && day(back) === day(i)) back--
  // Volume is judged on a finished bar. The last one may still be filling up.
  const d = last.t + ms <= now ? i : i - 1
  const hits = findRules(bars), av = ta.sma(v, 20), win = h.slice(-250)
  const pats = chartPatterns(h, l, c).filter(p => p.i2 > n - 30 && (p.status === 'forming' || p.status === 'confirmed')), pat = pats.at(-1), cds = candlePatterns(bars, n - 3), cd = cds.at(-1), named = (a: { name: string }[]) => `|${[...new Set(a.map(x => x.name.toLowerCase()))].join('|')}|`
  // How far the next zone is where the price turned three times or more, below and above. With two, half of all stocks are near one.
  const zones = levels(h, l, c, v), gap = (kind: 'support' | 'resistance', far: (z: (typeof zones)[number]) => number) => zones.filter(z => z.kind === kind && z.touches > 2).reduce((m, z) => Math.min(Number.isNaN(m) ? Infinity : m, Math.max(0, (far(z) / last.c) * 100)), NaN), from = over && typeof over === 'number' ? all[all.length - 1 - over]?.c : undefined
  return {
    symbol, name: quote?.name ?? '', price: last.c, chg: quote?.chg ?? (last.c / c[back] - 1) * 100, vol: quote?.vol ?? bars.slice(back + 1).reduce((t, b) => t + b.v, 0), cap: quote?.cap ?? NaN,
    rvol: av[d - 1] ? v[d] / av[d - 1] : NaN, rsi: ta.rsi(c, 14)[i], atr: (ta.atr(h, l, c, 14)[i] / last.c) * 100, adx: ta.dmi(h, l, c, 14).adx[i],
    trend: (last.c / ema[i] - 1) * 100, rating: technicalRating(h, l, c, v).all[i], hi: (last.c / Math.max(...win) - 1) * 100, pattern: pat ? pat.name : '', candle: cd?.name ?? '', signal: RULES.filter(r => (hits[r.id].at(-1) ?? -1) === i).map(r => r.name).join(', '), strength: quote?.strength ?? NaN, yield: quote?.yield ?? NaN,
    hit: conds.length ? !!new CondEval(all, ms, days).all(conds)[all.length - 1] : true, patterns: named(pats), candles: named(cds), sup: gap('support', z => last.c - z.hi), res: gap('resistance', z => z.lo - last.c), over: typeof over === 'string' ? changeSince([last.t], [last.c], ms, over, days ?? (ms > 864e5 ? undefined : daysOf(all))).at(-1)! : from ? (last.c / from - 1) * 100 : NaN,
  }
}

export interface Box<T> { x: number; y: number; w: number; h: number; d: T }
/** Squarified treemap. Items must be sorted from large to small. */
export function treemap<T>(items: { v: number; d: T }[], W: number, H: number): Box<T>[] {
  const out: Box<T>[] = [], tot = items.reduce((s, i) => s + i.v, 0)
  if (!(tot > 0) || W <= 0 || H <= 0) return out
  const k = (W * H) / tot
  let x = 0, y = 0, w = W, h = H, row: { v: number; d: T }[] = [], sum = 0
  const worst = (r: typeof row, s: number, side: number) => { if (!r.length) return Infinity; const a = r[0].v * k, b = r[r.length - 1].v * k, q = s * k; return Math.max((side * side * a) / (q * q), (q * q) / (side * side * b)) }
  const flush = () => {
    const side = Math.min(w, h), t = (sum * k) / side
    let p = 0
    for (const r of row) { const len = (r.v * k) / t; out.push(w >= h ? { x, y: y + p, w: t, h: len, d: r.d } : { x: x + p, y, w: len, h: t, d: r.d }); p += len }
    if (w >= h) { x += t; w -= t } else { y += t; h -= t }
    row = []; sum = 0
  }
  for (const i of items) {
    if (!(i.v > 0)) continue
    const side = Math.min(w, h)
    if (row.length && worst([...row, i], sum + i.v, side) > worst(row, sum, side)) flush()
    row.push(i); sum += i.v
  }
  if (row.length) flush()
  return out
}
/** Boxes grouped under a heading each. Groups and items are sized by their values. */
export function grouped<T>(items: { v: number; d: T; g: string }[], W: number, H: number, head = 18): { groups: Box<string>[]; cells: Box<T>[] } {
  const by = new Map<string, { v: number; d: T }[]>()
  for (const i of items) if (i.v > 0) by.set(i.g, [...(by.get(i.g) ?? []), i])
  const gs = [...by].map(([g, xs]) => ({ v: xs.reduce((s, x) => s + x.v, 0), d: g })).sort((a, b) => b.v - a.v), groups = treemap(gs, W, H)
  return { groups, cells: groups.flatMap(b => { const top = b.h > head * 2.5 ? head : 0; return treemap([...by.get(b.d)!].sort((x, y) => y.v - x.v), b.w, b.h - top).map(c => ({ ...c, x: c.x + b.x, y: c.y + b.y + top })) }) }
}
/** Diverging scale with a neutral middle. */
export function heat(x: number, max: number, dark: boolean): string {
  const t = Math.max(-1, Math.min(1, x / max)), a = Math.sqrt(Math.abs(t)), mid = dark ? [52, 54, 59] : [214, 213, 209], end = t >= 0 ? (dark ? [18, 128, 112] : [94, 190, 176]) : dark ? [184, 54, 52] : [240, 138, 134]
  return `rgb(${mid.map((m, i) => Math.round(m + (end[i] - m) * a)).join(',')})`
}
