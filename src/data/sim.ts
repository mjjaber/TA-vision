/**
 * Simulated market. A deterministic price function of time, so every interval, symbol and reload
 * agrees with every other. Used for trying the app offline; it is never substituted for a real
 * feed that fails.
 */
import { bucketEnd, bucketStart, iv, type Interval } from '../engine/intervals'
import type { Bar, Events } from '../engine/types'
import { loop, type Provider, type Quote, type Ticker } from './provider'

interface Spec { name: string; seed: number; base: number; vol: number; drift: number; volume: number; dp: number; /** company value in billions; none for an index */ cap?: number; sector?: string }
const co = (name: string, sector: string, seed: number, base: number, vol: number, drift: number, volume: number, cap: number): Spec => ({ name, sector, seed, base, vol, drift, volume, cap, dp: 2 })
const SPECS: Record<string, Spec> = {
  ORBIT: { name: 'Orbit Composite', seed: 11, base: 4210, vol: 0.022, drift: 0.16, volume: 900, dp: 2 },
  ATLAS: { name: 'Atlas Index', seed: 151, base: 17850, vol: 0.011, drift: 0.1, volume: 300, dp: 1 },
  QUARTZ: co('Quartz Semiconductors', 'Technology', 73, 268, 0.029, 0.28, 54000, 890),
  PIVOT: co('Pivot Software', 'Technology', 163, 312, 0.021, 0.14, 26000, 640),
  LATTICE: co('Lattice Cloud', 'Technology', 167, 94, 0.031, 0.18, 47000, 210),
  KESTREL: co('Kestrel Devices', 'Technology', 173, 41, 0.027, 0.03, 38000, 62),
  BRIAR: co('Briar Pharma', 'Healthcare', 179, 76, 0.015, 0.07, 24000, 330),
  EMBER: co('Ember Biotech', 'Healthcare', 53, 18.4, 0.045, 0.2, 210000, 24),
  CEDAR: co('Cedar Clinics', 'Healthcare', 181, 128, 0.014, 0.05, 12000, 145),
  HALCYON: co('Halcyon Bank', 'Financial', 191, 59, 0.016, 0.06, 61000, 280),
  MERIDIAN: co('Meridian Insurance', 'Financial', 193, 205, 0.012, 0.08, 9000, 160),
  MESA: co('Mesa Energy', 'Energy', 29, 86, 0.018, 0.04, 42000, 240),
  LUMEN: co('Lumen Grid', 'Energy', 89, 58, 0.016, 0.02, 33000, 95),
  HARBOR: co('Harbor Retail', 'Consumer', 103, 108.6, 0.014, 0.05, 31000, 350),
  FJORD: co('Fjord Foods', 'Consumer', 127, 47.3, 0.012, 0.05, 27000, 110),
  VERTE: co('Verte Apparel', 'Consumer', 197, 33.8, 0.025, -0.04, 44000, 38),
  NORTH: co('Northline Rail', 'Industrials', 61, 142, 0.013, 0.09, 21000, 130),
  TALON: co('Talon Aerospace', 'Industrials', 199, 221, 0.019, 0.12, 14000, 175),
  TIDAL: co('Tidal Shipping', 'Industrials', 37, 31.5, 0.026, -0.05, 88000, 29),
  ZEPHYR: co('Zephyr Airlines', 'Industrials', 139, 17.3, 0.035, -0.06, 160000, 21),
  COBALT: co('Cobalt Mining', 'Materials', 97, 24.7, 0.022, -0.02, 52000, 44),
  GRANITE: co('Granite Cement', 'Materials', 211, 69, 0.015, 0.04, 16000, 52),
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
const DAY = iv('1D')
const quote = (sym: string): Quote => { const s = spec(sym), now = Date.now(), d = simBar(s, bucketStart(now, DAY), DAY, now); return { symbol: `SIM:${sym}`, price: d.c, chg: (d.c / d.o - 1) * 100, vol: d.v, high: d.h, low: d.l, t: now, name: s.name } }

export const sim: Provider = {
  id: 'SIM', name: 'Simulated', note: 'Invented companies and prices for practice. Not a real market', every: 1000, intervals: ['1s', '5s', '1m', '5m', '15m', '30m', '1h', '4h', '1D', '1W', '1M'],
  async history(sym, i, { end, limit }) {
    const s = spec(sym), now = Date.now(), floor = Date.UTC(2015, 0, 1), out: Bar[] = []
    let t = bucketStart((end ?? now + 1) - 1, i)
    while (out.length < limit && t >= floor) { out.push(simBar(s, t, i, now)); t = bucketStart(t - 1, i) }
    return out.reverse()
  },
  stream(sym, i, from, cb, st, keep) {
    const s = spec(sym)
    st(true)
    let last = from
    return loop(() => { const now = Date.now(), t = bucketStart(now, i); for (let k = 0; last < t && k < 5000; k++) { cb(simBar(s, last, i, now)); last = bucketEnd(last, i) } last = t; cb(simBar(s, t, i, now)); return 500 }, keep)
  },
  // The older and calmer companies pay something every quarter.
  async events(sym) {
    const s = SPECS[sym], div: Events['div'] = []
    if (s?.cap && s.vol < 0.02) for (let q = 2015 * 4 + 1; ; q++) { const t = bucketStart(Date.UTC(Math.floor(q / 4), (q % 4) * 3 + 1, 8 + (s.seed % 15)), DAY); if (t > Date.now()) break; div.push([t, +(s.base * (0.004 + (s.seed % 5) * 0.001) * 1.012 ** (q - 2015 * 4)).toFixed(2)]) }
    return { div, split: [] }
  },
  quotes: async syms => syms.map(quote),
  async search(q) { const t = q.toUpperCase(); return Object.entries(SPECS).filter(([k, s]) => !t || k.includes(t) || s.name.toUpperCase().includes(t)).map(([k, s]) => ({ id: `SIM:${k}`, name: s.name, kind: 'Simulated', exchange: 'Practice' })) },
}
export const simMarket = (): Ticker[] => Object.entries(SPECS).filter(([, s]) => s.cap).map(([k, s]) => ({ ...quote(k), cap: s.cap! * 1e9 * (simPrice(s, Date.now()) / s.base), sector: s.sector }))
