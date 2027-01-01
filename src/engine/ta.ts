/**
 * Technical-analysis primitives over Float64Array.
 *
 * Conventions: NaN means "not available yet"; every function tolerates leading NaNs in
 * its input so that any indicator can be fed into any other. Recursive averages are seeded
 * with a simple average of the first `len` values, as in TA-Lib.
 */
import type { Arr, Bar } from './types'

export const arr = (n: number): Arr => new Float64Array(n).fill(NaN)
export const from = (bars: Bar[], f: (b: Bar) => number): Arr => {
  const r = new Float64Array(bars.length)
  for (let i = 0; i < bars.length; i++) r[i] = f(bars[i])
  return r
}
export const map = (a: Arr, f: (x: number, i: number) => number): Arr => {
  const r = new Float64Array(a.length)
  for (let i = 0; i < a.length; i++) r[i] = f(a[i], i)
  return r
}
export const zip = (a: Arr, b: Arr, f: (x: number, y: number) => number): Arr => {
  const r = new Float64Array(a.length)
  for (let i = 0; i < a.length; i++) r[i] = f(a[i], b[i])
  return r
}
export const sub = (a: Arr, b: Arr) => zip(a, b, (x, y) => x - y)
export const add = (a: Arr, b: Arr) => zip(a, b, (x, y) => x + y)
export const mul = (a: Arr, b: Arr) => zip(a, b, (x, y) => x * y)
export const scale = (a: Arr, k: number) => map(a, x => x * k)
/** a / b, empty while either input is, and 0 when the divisor is 0. */
export const ratio = (a: Arr, b: Arr, k = 1) => zip(a, b, (x, y) => (Number.isNaN(x) || Number.isNaN(y) ? NaN : y ? (k * x) / y : 0))
export const firstValid = (a: Arr) => { let i = 0; while (i < a.length && Number.isNaN(a[i])) i++; return i }

export function sma(a: Arr, len: number): Arr {
  const r = arr(a.length)
  let s = 0, cnt = 0
  for (let i = 0; i < a.length; i++) {
    const x = a[i]
    if (Number.isNaN(x)) { s = 0; cnt = 0; continue }
    s += x; cnt++
    if (cnt > len) { s -= a[i - len]; cnt = len }
    if (cnt === len) r[i] = s / len
  }
  return r
}

function recursive(a: Arr, len: number, k: number): Arr {
  const r = arr(a.length)
  let s = 0, cnt = 0, prev = NaN
  for (let i = 0; i < a.length; i++) {
    const x = a[i]
    if (Number.isNaN(x)) { if (Number.isNaN(prev)) { s = 0; cnt = 0 } else r[i] = prev; continue }
    if (Number.isNaN(prev)) {
      s += x; cnt++
      if (cnt === len) { prev = s / len; r[i] = prev }
    } else {
      prev += k * (x - prev)
      r[i] = prev
    }
  }
  return r
}
export const ema = (a: Arr, len: number) => recursive(a, len, 2 / (len + 1))
/** Wilder's smoothing (also known as RMA or SMMA). */
export const rma = (a: Arr, len: number) => recursive(a, len, 1 / len)

export function wma(a: Arr, len: number): Arr {
  const r = arr(a.length)
  const den = (len * (len + 1)) / 2
  for (let i = firstValid(a) + len - 1; i < a.length; i++) {
    let s = 0
    for (let j = 0; j < len; j++) s += a[i - j] * (len - j)
    r[i] = s / den
  }
  return r
}
export const hma = (a: Arr, len: number) => {
  const half = wma(a, Math.max(1, Math.floor(len / 2)))
  const full = wma(a, len)
  return wma(zip(half, full, (x, y) => 2 * x - y), Math.max(1, Math.round(Math.sqrt(len))))
}
export const dema = (a: Arr, len: number) => {
  const e1 = ema(a, len)
  return zip(e1, ema(e1, len), (x, y) => 2 * x - y)
}
export const tema = (a: Arr, len: number) => {
  const e1 = ema(a, len), e2 = ema(e1, len), e3 = ema(e2, len)
  return map(e1, (x, i) => 3 * x - 3 * e2[i] + e3[i])
}
export const vwma = (a: Arr, v: Arr, len: number) => zip(sma(mul(a, v), len), sma(v, len), (x, y) => (y ? x / y : NaN))
export function alma(a: Arr, len: number, offset = 0.85, sigma = 6): Arr {
  const r = arr(a.length)
  const m = offset * (len - 1), s = len / sigma
  const w = Array.from({ length: len }, (_, i) => Math.exp(-((i - m) ** 2) / (2 * s * s)))
  const norm = w.reduce((x, y) => x + y, 0)
  for (let i = firstValid(a) + len - 1; i < a.length; i++) {
    let t = 0
    for (let j = 0; j < len; j++) t += a[i - len + 1 + j] * w[j]
    r[i] = t / norm
  }
  return r
}
export function kama(a: Arr, len: number, fast = 2, slow = 30): Arr {
  const r = arr(a.length)
  const fc = 2 / (fast + 1), sc = 2 / (slow + 1)
  const s = firstValid(a) + len
  let prev = NaN
  for (let i = s; i < a.length; i++) {
    let vol = 0
    for (let j = i - len + 1; j <= i; j++) vol += Math.abs(a[j] - a[j - 1])
    const er = vol ? Math.abs(a[i] - a[i - len]) / vol : 0
    const k = (er * (fc - sc) + sc) ** 2
    if (Number.isNaN(prev)) prev = a[i - 1]
    prev += k * (a[i] - prev)
    r[i] = prev
  }
  return r
}
export function linreg(a: Arr, len: number): { value: Arr; slope: Arr; r2: Arr } {
  const value = arr(a.length), slope = arr(a.length), r2 = arr(a.length)
  const sx = (len * (len - 1)) / 2, sxx = ((len - 1) * len * (2 * len - 1)) / 6
  for (let i = firstValid(a) + len - 1; i < a.length; i++) {
    let sy = 0, sxy = 0, syy = 0
    for (let j = 0; j < len; j++) { const y = a[i - len + 1 + j]; sy += y; sxy += j * y; syy += y * y }
    const den = len * sxx - sx * sx
    const m = den ? (len * sxy - sx * sy) / den : 0
    slope[i] = m
    value[i] = (sy - m * sx) / len + m * (len - 1)
    const dy = len * syy - sy * sy
    r2[i] = dy > 0 && den ? (len * sxy - sx * sy) ** 2 / (den * dy) : 0
  }
  return { value, slope, r2 }
}
export const zlema = (a: Arr, len: number) => {
  const lag = Math.floor((len - 1) / 2)
  return ema(map(a, (x, i) => (i >= lag ? 2 * x - a[i - lag] : NaN)), len)
}
export function t3(a: Arr, len: number, b = 0.7): Arr {
  const e: Arr[] = []
  let s = a
  for (let i = 0; i < 6; i++) { s = ema(s, len); e.push(s) }
  const c1 = -(b ** 3), c2 = 3 * b * b + 3 * b ** 3, c3 = -6 * b * b - 3 * b - 3 * b ** 3, c4 = 1 + 3 * b + b ** 3 + 3 * b * b
  return map(e[5], (x, i) => c1 * x + c2 * e[4][i] + c3 * e[3][i] + c4 * e[2][i])
}
export function mcginley(a: Arr, len: number): Arr {
  const r = arr(a.length)
  let prev = NaN
  for (let i = firstValid(a); i < a.length; i++) {
    prev = Number.isNaN(prev) ? a[i] : prev + (a[i] - prev) / Math.max(1e-9, len * (a[i] / prev) ** 4)
    r[i] = prev
  }
  return r
}

export type MaType = 'SMA' | 'EMA' | 'WMA' | 'RMA' | 'HMA' | 'DEMA' | 'TEMA' | 'VWMA'
export function ma(type: string, a: Arr, len: number, v?: Arr): Arr {
  switch (type) {
    case 'EMA': return ema(a, len)
    case 'WMA': return wma(a, len)
    case 'RMA': return rma(a, len)
    case 'HMA': return hma(a, len)
    case 'DEMA': return dema(a, len)
    case 'TEMA': return tema(a, len)
    case 'VWMA': return v ? vwma(a, v, len) : sma(a, len)
    default: return sma(a, len)
  }
}

export function sum(a: Arr, len: number): Arr { return scale(sma(a, len), len) }
/** Population standard deviation, as Bollinger defined it. */
export function stdev(a: Arr, len: number): Arr {
  const m = sma(a, len)
  const r = arr(a.length)
  for (let i = 0; i < a.length; i++) {
    if (Number.isNaN(m[i])) continue
    let s = 0
    for (let j = i - len + 1; j <= i; j++) s += (a[j] - m[i]) ** 2
    r[i] = Math.sqrt(s / len)
  }
  return r
}
export function meanDev(a: Arr, len: number): Arr {
  const m = sma(a, len)
  const r = arr(a.length)
  for (let i = 0; i < a.length; i++) {
    if (Number.isNaN(m[i])) continue
    let s = 0
    for (let j = i - len + 1; j <= i; j++) s += Math.abs(a[j] - m[i])
    r[i] = s / len
  }
  return r
}

/** Rolling extreme with a monotonic queue, so long windows stay O(n). */
function extreme(a: Arr, len: number, sign: 1 | -1, wantIndex: boolean): Arr {
  const r = arr(a.length)
  const q: number[] = []
  let head = 0
  const s = firstValid(a)
  for (let i = s; i < a.length; i++) {
    while (q.length > head && sign * a[q[q.length - 1]] <= sign * a[i]) q.pop()
    q.push(i)
    if (q[head] <= i - len) head++
    if (head > 1024) { q.splice(0, head); head = 0 }
    if (i - s + 1 >= len) r[i] = wantIndex ? q[head] : a[q[head]]
  }
  return r
}
export const highest = (a: Arr, len: number) => extreme(a, len, 1, false)
export const lowest = (a: Arr, len: number) => extreme(a, len, -1, false)
export const highestIdx = (a: Arr, len: number) => extreme(a, len, 1, true)
export const lowestIdx = (a: Arr, len: number) => extreme(a, len, -1, true)

export const change = (a: Arr, len = 1) => map(a, (x, i) => (i >= len ? x - a[i - len] : NaN))
export const roc = (a: Arr, len: number) => map(a, (x, i) => (i >= len && a[i - len] ? (100 * (x - a[i - len])) / a[i - len] : NaN))
export function shift(a: Arr, k: number): Arr {
  return map(a, (_, i) => (i - k >= 0 && i - k < a.length ? a[i - k] : NaN))
}

export function trueRange(h: Arr, l: Arr, c: Arr): Arr {
  return map(h, (x, i) => (i ? Math.max(x - l[i], Math.abs(x - c[i - 1]), Math.abs(l[i] - c[i - 1])) : x - l[i]))
}
export function atr(h: Arr, l: Arr, c: Arr, len: number): Arr {
  const tr = trueRange(h, l, c)
  tr[0] = NaN // The first bar has no previous close, so it is not a true range.
  return rma(tr, len)
}

export function rsi(a: Arr, len: number): Arr {
  const d = change(a)
  const up = rma(map(d, x => (Number.isNaN(x) ? NaN : Math.max(x, 0))), len)
  const dn = rma(map(d, x => (Number.isNaN(x) ? NaN : Math.max(-x, 0))), len)
  return zip(up, dn, (u, w) => (Number.isNaN(u) ? NaN : w === 0 ? (u === 0 ? 50 : 100) : 100 - 100 / (1 + u / w)))
}
/** Raw %K. */
export function stoch(a: Arr, h: Arr, l: Arr, len: number): Arr {
  const hh = highest(h, len), ll = lowest(l, len)
  return map(a, (x, i) => (Number.isNaN(hh[i]) || Number.isNaN(x) ? NaN : hh[i] === ll[i] ? 50 : (100 * (x - ll[i])) / (hh[i] - ll[i])))
}
export function macd(a: Arr, fast = 12, slow = 26, sig = 9) {
  // Seed the fast average at the same bar as the slow one, as TA-Lib and most platforms do.
  const s = firstValid(a)
  const late = map(a, (x, i) => (i < s + slow - fast ? NaN : x))
  const line = sub(ema(late, fast), ema(a, slow))
  const signal = ema(line, sig)
  return { line, signal, hist: sub(line, signal) }
}
export function cci(a: Arr, len: number): Arr {
  const m = sma(a, len), d = meanDev(a, len)
  return map(a, (x, i) => (Number.isNaN(d[i]) ? NaN : d[i] ? (x - m[i]) / (0.015 * d[i]) : 0))
}

/** Wilder's directional movement. */
export function dmi(h: Arr, l: Arr, c: Arr, len: number, smooth = len) {
  const n = h.length
  const p = arr(n), m = arr(n), tr = trueRange(h, l, c)
  tr[0] = NaN
  for (let i = 1; i < n; i++) {
    const up = h[i] - h[i - 1], dn = l[i - 1] - l[i]
    p[i] = up > dn && up > 0 ? up : 0
    m[i] = dn > up && dn > 0 ? dn : 0
  }
  const a = rma(tr, len), ps = rma(p, len), ms = rma(m, len)
  const plus = zip(ps, a, (x, y) => (y ? (100 * x) / y : 0))
  const minus = zip(ms, a, (x, y) => (y ? (100 * x) / y : 0))
  for (let i = 0; i < n; i++) if (Number.isNaN(a[i])) plus[i] = minus[i] = NaN
  const dx = zip(plus, minus, (x, y) => (Number.isNaN(x) ? NaN : x + y ? (100 * Math.abs(x - y)) / (x + y) : 0))
  return { plus, minus, adx: rma(dx, smooth) }
}

export function supertrend(h: Arr, l: Arr, c: Arr, len: number, mult: number) {
  const n = h.length
  const a = atr(h, l, c, len)
  const line = arr(n)
  const dir = new Int8Array(n)
  let ub = NaN, lb = NaN, d = 1
  for (let i = 0; i < n; i++) {
    if (Number.isNaN(a[i])) continue
    const mid = (h[i] + l[i]) / 2
    const u = mid + mult * a[i], w = mid - mult * a[i]
    const pu = ub, pl = lb
    ub = Number.isNaN(pu) || u < pu || c[i - 1] > pu ? u : pu
    lb = Number.isNaN(pl) || w > pl || c[i - 1] < pl ? w : pl
    if (!Number.isNaN(pu)) {
      if (d === 1 && c[i] < lb) d = -1
      else if (d === -1 && c[i] > ub) d = 1
    }
    dir[i] = d
    line[i] = d === 1 ? lb : ub
  }
  return { line, dir }
}

export function psar(h: Arr, l: Arr, start = 0.02, inc = 0.02, max = 0.2): { sar: Arr; dir: Int8Array } {
  const n = h.length
  const r = arr(n), dir = new Int8Array(n)
  if (n < 2) return { sar: r, dir }
  const up = h[1] - h[0], dn = l[0] - l[1]
  let long = !(dn > up && dn > 0)
  let sar = long ? l[0] : h[0]
  let ep = long ? h[1] : l[1]
  let af = start
  for (let i = 1; i < n; i++) {
    if (long) {
      if (l[i] <= sar) {
        long = false
        sar = Math.max(ep, h[i], h[i - 1])
        r[i] = sar; dir[i] = -1
        af = start; ep = l[i]
        sar = Math.max(sar + af * (ep - sar), h[i], h[i - 1])
      } else {
        r[i] = sar; dir[i] = 1
        if (h[i] > ep) { ep = h[i]; af = Math.min(max, af + inc) }
        sar = Math.min(sar + af * (ep - sar), l[i], l[i - 1])
      }
    } else if (h[i] >= sar) {
      long = true
      sar = Math.min(ep, l[i], l[i - 1])
      r[i] = sar; dir[i] = 1
      af = start; ep = h[i]
      sar = Math.min(sar + af * (ep - sar), l[i], l[i - 1])
    } else {
      r[i] = sar; dir[i] = -1
      if (l[i] < ep) { ep = l[i]; af = Math.min(max, af + inc) }
      sar = Math.max(sar + af * (ep - sar), h[i], h[i - 1])
    }
  }
  return { sar: r, dir }
}

export const crossOver = (a: Arr, b: Arr | number, i: number) => {
  const y = typeof b === 'number' ? b : b[i], y1 = typeof b === 'number' ? b : b[i - 1]
  return i > 0 && a[i] > y && a[i - 1] <= y1
}
export const crossUnder = (a: Arr, b: Arr | number, i: number) => {
  const y = typeof b === 'number' ? b : b[i], y1 = typeof b === 'number' ? b : b[i - 1]
  return i > 0 && a[i] < y && a[i - 1] >= y1
}
export function crosses(a: Arr, b: Arr | number) {
  const up = new Uint8Array(a.length), down = new Uint8Array(a.length)
  for (let i = 1; i < a.length; i++) {
    if (crossOver(a, b, i)) up[i] = 1
    else if (crossUnder(a, b, i)) down[i] = 1
  }
  return { up, down }
}
export const last = (a: Arr) => a[a.length - 1]

export function correlation(a: Arr, b: Arr, len: number): Arr {
  const r = arr(a.length)
  for (let i = len - 1; i < a.length; i++) {
    let sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0
    for (let j = i - len + 1; j <= i; j++) { sa += a[j]; sb += b[j]; saa += a[j] ** 2; sbb += b[j] ** 2; sab += a[j] * b[j] }
    const d = Math.sqrt((len * saa - sa * sa) * (len * sbb - sb * sb))
    r[i] = d ? (len * sab - sa * sb) / d : 0
  }
  return r
}
