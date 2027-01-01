/**
 * Collects stock prices from Yahoo Finance into files that a page can read by itself. GitHub runs it on a schedule,
 * see .github/workflows/pages.yml. It keeps what it has: each run only asks for the last days again, and a stock
 * that fails keeps its older file.
 */
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileOf, FILES, pack, RECENT, unpack, type Index, type Part, type Row } from '../src/data/files'
import { KINDS, quoteOf, SECTORS, tidy, yahooBars } from '../src/data/stocks'
import { iv } from '../src/engine/intervals'
import type { Bar } from '../src/engine/types'
// @ts-expect-error plain JavaScript module
import { ask, plan } from '../server/yahoo.mjs'

const DAY = 864e5
/** Nothing traded for this long means the session is over. Some exchanges are delayed by 15 minutes. */
const SETTLED = 20 * 6e4
/** How far back Yahoo goes, how much is asked for again on a normal run, and how many bars are kept. */
const SPAN: Record<string, { wire: string; full: number; again: number; keep: number }> = {
  '5m': { wire: '5m', full: 59, again: 5, keep: 8000 }, '1h': { wire: '60m', full: 729, again: 10, keep: 8000 }, '1D': { wire: '1d', full: 36500, again: 15, keep: 20000 },
}
export interface Options { out: string; largest: number; also: string[]; now?: number; /** questions at the same time, and the pause of each after an answer */ lanes?: number; pause?: number; get?: (path: string) => Promise<{ status: number; body: string }>; log?: (s: string) => void }
export interface Result { changed: boolean; symbols: number; updated: number; failed: string[] }

/**
 * Put fresh bars over the old ones. Yahoo's servers do not all have the same gaps, so a bar that only the old ones have
 * is kept. Null if the two do not agree, as after a share split.
 */
export function join2(old: Bar[], fresh: Bar[]): Bar[] | null {
  if (!fresh.length || !old.length) return old.length ? old : fresh
  // The newest old bar may have been unfinished, so it proves nothing.
  const was = new Map(old.slice(0, -1).map(b => [b.t, b])), both = fresh.filter(b => was.has(b.t))
  if (!both.length || both.some(b => Math.abs(was.get(b.t)!.c / b.c - 1) > 0.02)) return null
  for (const b of fresh) was.set(b.t, b)
  return [...was.values()].sort((a, b) => a.t - b.t)
}

export async function collect(o: Options): Promise<Result> {
  const now = o.now ?? Date.now(), log = o.log ?? (() => {}), wait = (ms: number) => new Promise(r => setTimeout(r, ms)), pause = o.pause ?? 150
  const read = <T>(f: string, g: (b: Buffer) => T): T | null => { try { return g(readFileSync(join(o.out, f))) } catch { return null } }
  const write = (f: string, b: Uint8Array | string) => { const p = join(o.out, f); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, b) }
  const old = read('index.json', b => JSON.parse(String(b)) as Index), had = new Map((old?.rows ?? []).map(r => [r.s, r]))

  let refused = 0
  const get = o.get ?? ask
  /** One answer, or null. After several refusals in a row nothing more is asked in this run. */
  async function yahoo(path: string, q: Record<string, string | number>): Promise<any> {
    const p = plan(path, new URLSearchParams(Object.entries(q).map(([k, v]) => [k, String(v)])))
    if (p.error) return null
    for (let k = 0; k < 3 && refused < 8; k++) {
      const r = await get(p.url)
      await wait(pause)
      if (r.status === 200) { refused = 0; try { return JSON.parse(r.body) } catch { return null } }
      if (r.status === 404) return null
      if (r.status === 429) { refused++; await wait(pause * 60) } else await wait(pause * 5)
    }
    return null
  }
  async function lanes<T>(jobs: T[], f: (j: T) => Promise<void>) { const q = [...jobs]; await Promise.all(Array.from({ length: o.lanes ?? 4 }, async () => { for (let j = q.shift(); j !== undefined; j = q.shift()) await f(j) })) }

  /* Which stocks: the largest of all sectors together, and the fixed list. */
  const big = new Map<string, { c: string; m: number }>()
  await lanes(SECTORS, async s => {
    const r = await yahoo('/api/yahoo/list', { id: s.id, count: 250 }), q = r?.finance?.result?.[0]?.quotes
    if (Array.isArray(q)) { for (const x of q) if (x.symbol && x.marketCap > 0 && x.quoteType === 'EQUITY') big.set(x.symbol, { c: s.label, m: x.marketCap }) }
    else for (const x of had.values()) if (x.c === s.label && x.m) big.set(x.s, { c: x.c, m: x.m })
  })
  // A stock near the limit would come and go, so one that is already here may stay a little longer.
  const ranked = [...big].sort((a, b) => b[1].m - a[1].m).map(x => x[0]), want = [...new Set([...ranked.filter((s, k) => k < o.largest || (k < o.largest * 1.2 && had.has(s))), ...o.also.map(s => s.toUpperCase())])]

  /* Latest prices of all of them, which also tell what has traded since the last run. */
  const fresh = new Map<string, Row>(), parts: string[][] = []
  for (let k = 0; k < want.length; k += 20) parts.push(want.slice(k, k + 20))
  await lanes(parts, async ss => {
    for (const x of (await yahoo('/api/yahoo/quotes', { symbols: ss.join(',') }))?.spark?.result ?? []) {
      const m = x.response?.[0]?.meta, q = quoteOf({ symbol: x.symbol, ...m })
      if (q) fresh.set(x.symbol, { s: x.symbol, n: q.name ?? tidy(x.symbol), k: KINDS[m?.instrumentType] ?? 'Stock', ...big.get(x.symbol), p: q.price, g: +q.chg.toFixed(3), v: q.vol, h: q.high, l: q.low, t: q.t, ...(now - q.t > SETTLED ? { z: 1 as const } : {}), f: 0 })
    }
  })
  log(`${want.length} symbols wanted, ${fresh.size} answered`)

  /* Their bars. */
  const rows = new Map<string, Row>(), failed: string[] = []
  let updated = 0
  const load = async (s: string, i: keyof typeof SPAN, days: number): Promise<Bar[] | null> => {
    const x = (await yahoo('/api/yahoo/chart', { symbol: s, interval: SPAN[i].wire, period1: Math.max(0, Math.floor((now - days * DAY) / 1000)), period2: Math.floor(now / 1000) + 60 }))?.chart?.result?.[0]
    return x ? yahooBars(x, iv(i as string)) : null
  }
  async function bars(s: string, i: '5m' | '1h' | '1D', full: boolean): Promise<Bar[] | null> {
    const file = (p: Part) => read(fileOf(s, p), b => unpack(new Uint8Array(b))) ?? [], was = i === '1D' ? [...file('old'), ...file('1D')] : file(i), keep = (b: Bar[]) => b.slice(-SPAN[i].keep)
    if (!full && was.length) { const tail = await load(s, i, SPAN[i].again), all = tail && join2(was, tail); if (all) return keep(all) }
    const all = await load(s, i, SPAN[i].full)
    return all && keep((was.length && join2(was, all)) || all)
  }
  await lanes(want, async s => {
    const q = fresh.get(s), was = had.get(s)
    // After the close everything is read once more, because the closing auction comes a little later.
    if (!q || (was && was.t === q.t && (was.z || !q.z))) { if (was) rows.set(s, { ...was, ...big.get(s) }); else failed.push(s); return }
    const full = !was || now - was.f > 7 * DAY, d = await bars(s, '1D', full), h = d && (await bars(s, '1h', full)), m = h && (await bars(s, '5m', full))
    if (!d?.length || !h || !m) { failed.push(s); if (was) rows.set(s, was); return }
    write(fileOf(s, '1D'), pack(d.slice(-RECENT)))
    write(fileOf(s, 'old'), pack(d.slice(0, -RECENT)))
    write(fileOf(s, '1h'), pack(h)); write(fileOf(s, '5m'), pack(m))
    rows.set(s, { ...q, f: full ? now : was.f }); updated++
  })
  const changed = updated > 0
  // Files of stocks that left the list would otherwise pile up.
  if (changed) for (const [part, dir] of Object.entries(FILES)) { const ours = new Set([...rows.keys()].map(s => fileOf(s, part as Part))); let all: string[] = []; try { all = readdirSync(join(o.out, dir)) } catch { /* not made yet */ } for (const f of all) if (f.endsWith('.bin') && !ours.has(`${dir}/${f}`)) rmSync(join(o.out, dir, f)) }
  if (changed) write('index.json', JSON.stringify({ at: now, rows: want.map(s => rows.get(s)).filter(Boolean) } satisfies { at: number; rows: (Row | undefined)[] }))
  return { changed, symbols: rows.size, updated, failed }
}
