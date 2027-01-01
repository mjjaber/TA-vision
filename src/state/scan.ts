/** Screener and heatmap logic, kept free of the page so that it can be tested. */
import { chartPatterns, candlePatterns, technicalRating } from '../engine/auto'
import { CondEval, type Cond } from '../engine/conditions'
import * as ta from '../engine/ta'
import type { Bar } from '../engine/types'

export interface ScanRow { symbol: string; price: number; chg: number; vol: number; rvol: number; rsi: number; atr: number; adx: number; trend: number; rating: number; hi: number; pattern: string; candle: string; hit: boolean }

export function scan(symbol: string, bars: Bar[], ms: number, conds: Cond[], quote?: { chg: number; quoteVol?: number }): ScanRow | null {
  const n = bars.length
  if (n < 60) return null
  const f = (g: (b: Bar) => number) => Float64Array.from(bars, g), h = f(b => b.h), l = f(b => b.l), c = f(b => b.c), v = f(b => b.v), i = n - 1
  const ema = ta.ema(c, 50), last = bars[i], back = Math.max(0, n - 1 - Math.max(1, Math.round(864e5 / ms)))
  const av = ta.sma(v, 20), win = h.slice(-250)
  const pat = chartPatterns(h, l, c).filter(p => p.i2 > n - 30 && (p.status === 'forming' || p.status === 'confirmed')).at(-1), cd = candlePatterns(bars, n - 3).at(-1)
  return {
    symbol, price: last.c, chg: quote?.chg ?? (last.c / c[back] - 1) * 100, vol: quote?.quoteVol ?? bars.slice(back + 1).reduce((s, b) => s + b.v * b.c, 0),
    // The last bar is still forming, so the one before it is compared with its own average.
    rvol: av[i - 1] ? v[i - 1] / av[i - 1] : NaN, rsi: ta.rsi(c, 14)[i], atr: (ta.atr(h, l, c, 14)[i] / last.c) * 100, adx: ta.dmi(h, l, c, 14).adx[i],
    trend: (last.c / ema[i] - 1) * 100, rating: technicalRating(h, l, c, v).all[i], hi: (last.c / Math.max(...win) - 1) * 100, pattern: pat ? pat.name : '', candle: cd?.name ?? '',
    hit: conds.length ? !!new CondEval(bars, ms).all(conds)[i] : true,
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
/** Diverging scale with a neutral middle. */
export function heat(x: number, max: number, dark: boolean): string {
  const t = Math.max(-1, Math.min(1, x / max)), a = Math.sqrt(Math.abs(t)), mid = dark ? [52, 54, 59] : [214, 213, 209], end = t >= 0 ? (dark ? [18, 128, 112] : [94, 190, 176]) : dark ? [184, 54, 52] : [240, 138, 134]
  return `rgb(${mid.map((m, i) => Math.round(m + (end[i] - m) * a)).join(',')})`
}
/** Stablecoins and wrapped duplicates add nothing to a market overview. */
export const dull = (s: string) => /^(USDC|FDUSD|TUSD|USDP|BUSD|DAI|EUR|AEUR|EURI|USD1|USDE|XUSD|BFUSD|RLUSD|WBTC|WBETH|BNSOL|PAXG|XAUT|USDS?|PYUSD|U)-?USD[TC]?$/.test(s)
