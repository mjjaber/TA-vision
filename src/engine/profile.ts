import type { Bar, Profile, ProfileRow } from './types'

/** Round to 1, 2, 2.5 or 5 × 10ⁿ. */
export function niceStep(x: number): number {
  if (!(x > 0)) return 1
  const e = 10 ** Math.floor(Math.log10(x))
  const m = x / e
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * e
}

/** Buying share of a bar's volume: measured when the exchange reports it, else inferred from where it closed. */
export const buyVol = (b: Bar) => (b.b !== undefined ? b.b : b.h > b.l ? (b.v * (b.c - b.l)) / (b.h - b.l) : b.v / 2)

/**
 * Volume at price over bars [i1, i2]. Each bar's volume is spread evenly over its range,
 * so finer intervals give a finer profile.
 */
export function volumeProfile(bars: Bar[], i1: number, i2: number, rowCount: number, va = 0.7, opt: { width?: number; anchor?: 'left' | 'right' } = {}): Profile | null {
  i1 = Math.max(0, i1)
  i2 = Math.min(bars.length - 1, i2)
  if (i2 < i1) return null
  let lo = Infinity, hi = -Infinity
  for (let i = i1; i <= i2; i++) { lo = Math.min(lo, bars[i].l); hi = Math.max(hi, bars[i].h) }
  if (!(hi > lo)) return null
  const step = (hi - lo) / rowCount
  const rows: ProfileRow[] = Array.from({ length: rowCount }, (_, k) => ({ p1: lo + k * step, p2: lo + (k + 1) * step, up: 0, dn: 0 }))
  for (let i = i1; i <= i2; i++) {
    const b = bars[i]
    const buy = buyVol(b), sell = b.v - buy
    const a = Math.min(rowCount - 1, Math.floor((b.l - lo) / step))
    const z = Math.min(rowCount - 1, Math.floor((b.h - lo) / step))
    const range = b.h - b.l
    for (let k = a; k <= z; k++) {
      const share = range > 0 ? Math.max(0, Math.min(b.h, rows[k].p2) - Math.max(b.l, rows[k].p1)) / range : 1 / (z - a + 1)
      rows[k].up += buy * share
      rows[k].dn += sell * share
    }
  }
  return finish(rows, i1, i2, va, opt)
}

function finish(rows: ProfileRow[], i1: number, i2: number, va: number, opt: { width?: number; anchor?: 'left' | 'right' }, letters?: string[]): Profile {
  const tot = rows.map(r => r.up + r.dn)
  let poc = 0
  tot.forEach((x, k) => { if (x > tot[poc]) poc = k })
  const goal = tot.reduce((a, b) => a + b, 0) * va
  let a = poc, z = poc, s = tot[poc]
  while (s < goal && (a > 0 || z < rows.length - 1)) {
    const up = z < rows.length - 1 ? tot[z + 1] : -1
    const dn = a > 0 ? tot[a - 1] : -1
    if (up >= dn) { z++; s += up } else { a--; s += dn }
  }
  return { i1, i2, rows, poc: (rows[poc].p1 + rows[poc].p2) / 2, vah: rows[z].p2, val: rows[a].p1, width: opt.width ?? 0.3, anchor: opt.anchor ?? 'left', letters }
}

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'

/** Market profile: one letter per 30-minute period that traded at each price. */
export function timeProfile(bars: Bar[], i1: number, i2: number, step: number, periodMs: number): Profile | null {
  if (i2 < i1) return null
  let lo = Infinity, hi = -Infinity
  for (let i = i1; i <= i2; i++) { lo = Math.min(lo, bars[i].l); hi = Math.max(hi, bars[i].h) }
  const base = Math.floor(lo / step) * step
  const cnt = Math.max(1, Math.min(400, Math.floor((hi - base) / step) + 1))
  const seen = Array.from({ length: cnt }, () => new Set<number>())
  const t0 = bars[i1].t
  for (let i = i1; i <= i2; i++) {
    const per = Math.floor((bars[i].t - t0) / periodMs)
    const a = Math.floor((bars[i].l - base) / step), z = Math.floor((bars[i].h - base) / step)
    for (let k = a; k <= z && k < cnt; k++) seen[k].add(per)
  }
  const rows = seen.map((s, k) => ({ p1: base + k * step, p2: base + (k + 1) * step, up: s.size, dn: 0 }))
  return finish(rows, i1, i2, 0.7, { width: 0.9 }, seen.map(s => [...s].sort((a, b) => a - b).map(x => LETTERS[x % LETTERS.length]).join('')))
}

export interface FootprintCell { p: number; buy: number; sell: number }
export interface Footprint { cells: FootprintCell[]; step: number; poc: number; delta: number; vol: number }

/** Bid/ask volume at price inside one bar, built from the finer bars it contains. */
export function footprint(sub: Bar[], step: number): Footprint {
  const m = new Map<number, FootprintCell>()
  let delta = 0, vol = 0
  for (const b of sub) {
    const buy = buyVol(b), sell = b.v - buy
    delta += buy - sell
    vol += b.v
    const a = Math.floor(b.l / step + 1e-9), z = Math.floor(b.h / step + 1e-9)
    const k = z - a + 1
    for (let j = a; j <= z; j++) {
      const c = m.get(j) ?? { p: j * step, buy: 0, sell: 0 }
      c.buy += buy / k
      c.sell += sell / k
      m.set(j, c)
    }
  }
  const cells = [...m.values()].sort((x, y) => y.p - x.p)
  let poc = NaN, best = -1
  for (const c of cells) if (c.buy + c.sell > best) { best = c.buy + c.sell; poc = c.p }
  return { cells, step, poc, delta, vol }
}
