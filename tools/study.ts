/** Works through all collected prices and writes data/market.json, which the Market page shows. */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileOf, unpack, type Index, type Part } from '../src/data/files'
import { market, type Market } from '../src/engine/study'

/** Signals count from this day on. Older prices are patchy, and few of today's companies go back further. */
export const FROM = Date.UTC(2004, 0, 1)
export function study(out: string): Market {
  const x = JSON.parse(readFileSync(join(out, 'index.json'), 'utf8')) as Index
  const part = (s: string, p: Part) => { try { return unpack(new Uint8Array(readFileSync(join(out, fileOf(s, p))))) } catch { return [] } }
  // The averages need about a year before the first signal.
  const bars = (s: string) => [...part(s, 'old'), ...part(s, '1D')].filter(b => b.c > 0 && b.t >= FROM - 420 * 864e5)
  const m = market(x.rows.map(r => ({ s: r.s, bars: bars(r.s), sector: r.c, cap: r.m, company: r.k === 'Stock', chg: r.g, done: !!r.z })), '^GSPC', x.at, { from: FROM })
  writeFileSync(join(out, 'market.json'), JSON.stringify(m))
  return m
}
