/** Works through all collected prices and writes data/market.json, which the Market page shows. */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileOf, unpack, unpackEvents, type Index, type Part } from '../src/data/files'
import { mendBars, mendEvents } from '../src/engine/mend'
import { market, type Market } from '../src/engine/study'

/** Signals count from this day on. Older prices are patchy, and few of today's companies go back further. */
export const FROM = Date.UTC(2004, 0, 1)
export function study(out: string): Market {
  const x = JSON.parse(readFileSync(join(out, 'index.json'), 'utf8')) as Index
  const part = (s: string, p: Part) => { try { return unpack(new Uint8Array(readFileSync(join(out, fileOf(s, p))))) } catch { return [] } }
  const paid = (s: string) => { try { return mendEvents(s, unpackEvents(new Uint8Array(readFileSync(join(out, fileOf(s, 'events')))))).div } catch { return undefined } }
  // The averages need about a year before the first signal.
  const bars = (s: string) => mendBars(s, [...part(s, 'old'), ...part(s, '1D')]).filter(b => b.c > 0 && b.t >= FROM - 420 * 864e5)
  const m = market(x.rows.map(r => {
    const b = bars(r.s), tail = b.slice(-120)
    return { s: r.s, bars: b, sector: r.c, cap: r.m, company: r.k === 'Stock', chg: r.g, price: r.p, time: r.t, done: !!r.z, div: paid(r.s), name: r.n, traded: tail.reduce((s, q) => s + q.v * q.c, 0) / (tail.length || 1) }
  }), '^GSPC', x.at, { from: FROM })
  writeFileSync(join(out, 'market.json'), JSON.stringify(m))
  return m
}
