/**
 * Simulated market. A deterministic price function of time, so every interval, symbol and reload
 * agrees with every other. Used for trying the app offline; it is never substituted for a real
 * feed that fails.
 */
import { bucketEnd, bucketStart, iv, type Interval } from '../engine/intervals'
import type { Bar } from '../engine/types'
import { poll, type Provider, type Quote } from './provider'

interface Spec { name: string; seed: number; base: number; vol: number; drift: number; volume: number; dp: number }
const SPECS: Record<string, Spec> = {
  ORBIT: { name: 'Orbit Composite', seed: 11, base: 4210, vol: 0.022, drift: 0.16, volume: 900, dp: 2 },
  MESA: { name: 'Mesa Energy', seed: 29, base: 86, vol: 0.018, drift: 0.04, volume: 42000, dp: 2 },
  TIDAL: { name: 'Tidal Shipping', seed: 37, base: 31.5, vol: 0.026, drift: -0.05, volume: 88000, dp: 2 },
  EMBER: { name: 'Ember Token', seed: 53, base: 1.84, vol: 0.05, drift: 0.2, volume: 2.1e6, dp: 4 },
  NORTH: { name: 'Northline Rail', seed: 61, base: 142, vol: 0.013, drift: 0.09, volume: 21000, dp: 2 },
  QUARTZ: { name: 'Quartz Semiconductors', seed: 73, base: 268, vol: 0.029, drift: 0.28, volume: 54000, dp: 2 },
  LUMEN: { name: 'Lumen Grid', seed: 89, base: 58, vol: 0.016, drift: 0.02, volume: 33000, dp: 2 },
  COBALT: { name: 'Cobalt Spot', seed: 97, base: 24.7, vol: 0.02, drift: -0.02, volume: 15000, dp: 3 },
  HARBOR: { name: 'Harbor / Mainland FX', seed: 103, base: 1.0862, vol: 0.005, drift: 0, volume: 4e6, dp: 5 },
  FJORD: { name: 'Fjord Foods', seed: 127, base: 47.3, vol: 0.012, drift: 0.05, volume: 27000, dp: 2 },
  ZEPHYR: { name: 'Zephyr Coin', seed: 139, base: 0.0731, vol: 0.065, drift: -0.1, volume: 6e7, dp: 5 },
  ATLAS: { name: 'Atlas Index', seed: 151, base: 17850, vol: 0.011, drift: 0.1, volume: 300, dp: 1 },
}
const hash = (a: number, b: number, c: number) => {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x7f4a7c15, 0xc2b2ae35) ^ Math.imul(c | 0, 0x27d4eb2f) ^ Math.imul((c / 4294967296) | 0, 0x165667b1)
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d); h = Math.imul(h ^ (h >>> 12), 0x297a2d39)
  return ((h ^ (h >>> 15)) >>> 0) / 2147483648 - 1
}
const OCT = 24, P0 = 8000, EPOCH = Date.UTC(2024, 0, 1)
/** Octaves whose size grows with the square root of their period: a smooth stand-in for a random walk. */
export function simPrice(s: Spec, t: number): number {
  let x = 0
  for (let j = 0; j < OCT; j++) {
    const per = P0 * 2 ** j, u = t / per, k = Math.floor(u), f = u - k, w = f * f * (3 - 2 * f)
    const a = hash(s.seed, j, k), b = hash(s.seed, j, k + 1)
    x += s.vol * 0.55 * Math.sqrt(per / 864e5) * (a + (b - a) * w)
  }
  return s.base * Math.exp(x + (s.drift * (t - EPOCH)) / (365 * 864e5))
}
function simBar(s: Spec, t: number, i: Interval, now: number): Bar {
  const end = Math.min(bucketEnd(t, i), now), span = Math.max(1, end - t), rd = (x: number) => +x.toFixed(s.dp)
  const o = simPrice(s, t), c = simPrice(s, end)
  let h = Math.max(o, c), l = Math.min(o, c)
  const m = Math.min(24, Math.max(4, Math.round(span / 4000)))
  for (let k = 1; k < m; k++) { const p = simPrice(s, t + (span * k) / m); if (p > h) h = p; if (p < l) l = p }
  const sig = s.vol * Math.sqrt(span / 864e5), move = (h - l) / o / (sig || 1), dir = (c - o) / o / (sig || 1), hr = ((t / 36e5) % 24) / 24
  const n = (hash(s.seed, 99, Math.floor(t / 1000)) + 1) / 2
  const v = s.volume * (span / 6e4) * (0.45 + 0.9 * n) * (0.35 + 0.65 * move) * (i.ms < 864e5 ? 1 + 0.55 * Math.sin((hr - 0.35) * 2 * Math.PI) : 1)
  return { t, o: rd(o), h: rd(h), l: rd(l), c: rd(c), v: +v.toPrecision(6), b: +(v * Math.max(0.08, Math.min(0.92, 0.5 + 0.22 * Math.tanh(dir) + 0.12 * hash(s.seed, 98, Math.floor(t / 1000))))).toPrecision(6) }
}
const spec = (sym: string): Spec => SPECS[sym] ?? { name: sym, seed: [...sym].reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, 7) >>> 0, base: 100, vol: 0.02, drift: 0.05, volume: 20000, dp: 2 }
const quote = (sym: string): Quote => { const s = spec(sym), now = Date.now(), p = +simPrice(s, now).toFixed(s.dp), a = simPrice(s, now - 864e5); const d = simBar(s, now - 864e5, { ...iv('1D') }, now); return { symbol: `SIM:${sym}`, price: p, chg: (p / a - 1) * 100, vol: s.volume * 1440 * p, high: d.h, low: d.l, t: now } }

export const sim: Provider = {
  id: 'SIM', name: 'Simulated', note: 'Invented prices for practice. Not a real market.', intervals: ['1s', '5s', '1m', '5m', '15m', '30m', '1h', '4h', '1D', '1W', '1M'],
  async history(sym, i, { end, limit }) {
    const s = spec(sym), now = Date.now(), floor = Date.UTC(2015, 0, 1), out: Bar[] = []
    let t = bucketStart((end ?? now + 1) - 1, i)
    while (out.length < limit && t >= floor) { out.push(simBar(s, t, i, now)); t = bucketStart(t - 1, i) }
    return out.reverse()
  },
  stream(sym, i, cb, st) {
    const s = spec(sym)
    st(true)
    let last = bucketStart(Date.now(), i)
    return poll(() => { const now = Date.now(), t = bucketStart(now, i); if (t !== last) { cb(simBar(s, last, i, now)); last = t } cb(simBar(s, t, i, now)) }, 500)
  },
  quotes: (syms, cb) => poll(() => syms.forEach(s => cb(quote(s))), 1000),
  async search(q) { const t = q.toUpperCase(); return Object.entries(SPECS).filter(([k, s]) => !t || k.includes(t) || s.name.toUpperCase().includes(t)).map(([k, s]) => ({ id: `SIM:${k}`, name: s.name, kind: 'Simulated', exchange: 'Practice' })) },
  async tickers() { return Object.keys(SPECS).map(k => { const q = quote(k); return { ...q, quoteVol: q.vol! } }) },
  depth(sym, cb) {
    const s = spec(sym)
    return poll(() => {
      const now = Date.now(), p = simPrice(s, now), tick = Math.max(10 ** -s.dp, p * 0.00006), b = Math.floor(p / tick)
      const side = (d: number) => Array.from({ length: 20 }, (_, k) => [+((b + (d > 0 ? 1 + k : -k)) * tick).toFixed(s.dp), +(s.volume * 0.02 * (1 + hash(s.seed, b + d * k, Math.floor(now / 1500))) * (1 + k * 0.12)).toPrecision(4)] as [number, number])
      cb({ bids: side(-1), asks: side(1) })
    }, 500)
  },
  tape(sym, cb) {
    const s = spec(sym)
    let prev = simPrice(s, Date.now())
    return poll(() => { const now = Date.now(), p = simPrice(s, now), h = hash(s.seed, 5, Math.floor(now / 100)); cb({ t: now, p: +p.toFixed(s.dp), q: +(s.volume * 0.004 * (1.1 + h)).toPrecision(3), buy: p > prev ? h > -0.6 : h > 0.6 }); prev = p }, 400)
  },
}
export const SIM_SYMBOLS = Object.keys(SPECS).map(k => `SIM:${k}`)
