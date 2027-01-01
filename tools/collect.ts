/**
 * Collects stock prices from Yahoo Finance into files that a page can read by itself. GitHub runs it on a schedule,
 * see .github/workflows/pages.yml. It keeps what it has: each run only asks for the last days again, and a stock
 * that fails keeps its older file.
 */
import { converted } from '../src/engine/dividends'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileOf, FILES, pack, packEvents, RECENT, unpack, unpackEvents, type Index, type Part, type Row } from '../src/data/files'
import { KINDS, quoteOf, SECTORS, tidy, yahooBars, yahooEvents } from '../src/data/stocks'
import { iv } from '../src/engine/intervals'
import type { Bar, Events } from '../src/engine/types'
// @ts-expect-error plain JavaScript module
import { ask, plan } from '../server/yahoo.mjs'

const DAY = 864e5
/** Nothing traded for this long means the session is over. Some exchanges are delayed by 15 minutes. */
const SETTLED = 20 * 6e4
/** Raise this when prices are read in another way. Everything is then collected anew. 2: fine old prices. */
const EDITION = 2
/** A company missing from the list of its sector stays this long, because Yahoo's lists have gaps. */
const PATIENCE = 4 * DAY
/** Shares with a fixed dividend, such as WFC-PC. They hardly move and are not the company. */
const preferred = (s: string) => /-P[A-Z]?$/.test(s)
/** How far back Yahoo goes, how much is asked for again on a normal run, and how many bars are kept. */
const SPAN: Record<string, { wire: string; full: number; again: number; keep: number }> = {
  '5m': { wire: '5m', full: 59, again: 5, keep: 8000 }, '1h': { wire: '60m', full: 729, again: 10, keep: 8000 }, '1D': { wire: '1d', full: 36500, again: 15, keep: 20000 },
}
export interface Options { out: string; largest: number; also: string[]; now?: number; /** questions at the same time, and the pause of each after an answer */ lanes?: number; pause?: number; get?: (path: string) => Promise<{ status: number; body: string }>; /** no more questions after this many milliseconds, so that what has arrived is still saved */ limit?: number; log?: (s: string) => void }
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

/**
 * A ticker can have belonged to another company before. Yahoo's daily prices are then those of the new one, but its short
 * bars can still begin with the old one. Bars up to the last day that does not fit are left out, as long as the newest fit.
 */
export function ours(short: Bar[], daily: Bar[]): Bar[] {
  const day = (b: Bar) => Math.floor(b.t / DAY), close = new Map(daily.map(b => [day(b), b.c]))
  let cut = 0, bad = 0
  short.forEach((b, k) => { const c = k === short.length - 1 || day(short[k + 1]) !== day(b) ? close.get(day(b)) : undefined; if (c && Math.abs(b.c / c - 1) > 0.25) { bad++; cut = k + 1 } })
  return bad >= 5 && short.length && day(short[short.length - 1]) - day(short[cut - 1]) > 7 ? short.slice(cut) : short
}

/** New dividends and splits over the known ones. After a split `whole` replaces them, because every older amount is for a different share. */
export function joinEvents(old: Events | null, fresh: Events, whole: boolean): Events {
  // An answer without any is more likely a gap at Yahoo than the end of decades of dividends.
  if (!old || (whole && (fresh.div.length || fresh.split.length))) return fresh
  // A date that was corrected by a day or two comes with the same amount.
  const put = (a: [number, number][], b: [number, number][]) => [...new Map([...a.filter(x => !b.some(y => y[1] === x[1] && Math.abs(y[0] - x[0]) <= 5 * 864e5)), ...b])].sort((x, y) => x[0] - y[0])
  return converted({ div: put(old.div, fresh.div), split: put(old.split, fresh.split) })
}

export async function collect(o: Options): Promise<Result> {
  const now = o.now ?? Date.now(), log = o.log ?? (() => {}), wait = (ms: number) => new Promise(r => setTimeout(r, ms)), pause = o.pause ?? 150
  const read = <T>(f: string, g: (b: Buffer) => T): T | null => { try { return g(readFileSync(join(o.out, f))) } catch { return null } }
  const write = (f: string, b: Uint8Array | string) => { const p = join(o.out, f); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, b) }
  const old = read('index.json', b => JSON.parse(String(b)) as Index), had = new Map((old?.rows ?? []).map(r => [r.s, r]))

  let refused = 0, silent = 0
  const t0 = performance.now(), limit = o.limit ?? 12 * 6e4, over = () => performance.now() - t0 > limit
  const get = o.get ?? ask
  /** One answer, or null. After several refusals or silences in a row, or when time is up, nothing more is asked in this run. */
  async function yahoo(path: string, q: Record<string, string | number>): Promise<any> {
    const p = plan(path, new URLSearchParams(Object.entries(q).map(([k, v]) => [k, String(v)])))
    if (p.error) return null
    for (let k = 0; k < 3 && refused < 8 && silent < 30 && !over(); k++) {
      const r = await get(p.url)
      await wait(pause)
      if (r.status < 429) silent = 0
      if (r.status === 200) { refused = 0; try { return JSON.parse(r.body) } catch { return null } }
      if (r.status === 404) return null
      if (r.status === 429) { refused++; await wait(pause * 60) } else { silent++; await wait(pause * 5) }
    }
    return null
  }
  async function lanes<T>(jobs: T[], f: (j: T) => Promise<void>) { const q = [...jobs]; await Promise.all(Array.from({ length: o.lanes ?? 4 }, async () => { for (let j = q.shift(); j !== undefined; j = q.shift()) await f(j) })) }

  /* Which stocks: the largest of all sectors together, and the fixed list. */
  const big = new Map<string, { c: string; m: number; u?: number }>()
  await lanes(SECTORS, async s => {
    const r = await yahoo('/api/yahoo/list', { id: s.id, count: 250 }), q = r?.finance?.result?.[0]?.quotes
    const listed = (Array.isArray(q) ? q : []).filter(x => x.symbol && x.marketCap > 0 && x.quoteType === 'EQUITY' && !preferred(x.symbol)), mine = [...had.values()].filter(x => x.c === s.label && x.m && !preferred(x.s))
    for (const x of listed) big.set(x.symbol, { c: s.label, m: x.marketCap })
    // An empty or very short list is a fault, not news about the companies.
    const fault = listed.length < mine.length / 2
    for (const x of mine) { const u = fault ? now : x.u ?? now; if (!big.has(x.s) && now - u < PATIENCE) big.set(x.s, { c: x.c!, m: x.m!, u }) }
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
  /** Is the trade that the price comes from in these bars as well? */
  const reaches = (q: Row, d: Bar[], m: Bar[], was?: Bar[]) => {
    const e = m[m.length - 1]
    if (q.k === 'Index') return true
    if (q.t - d[d.length - 1].t >= 30 * 36e5) return false
    // Some exchanges report the closing price again up to an hour after the close. Then the bars have that price already.
    return !was?.length || !e || q.t - e.t < 45 * 6e4 || e.t > was[was.length - 1].t || Math.abs(e.c / q.p - 1) < 5e-4
  }
  /** Dividends and splits come with the daily bars. `whole` after a question for all years. */
  const news = new Map<string, { e: Events; whole: boolean }>()
  const load = async (s: string, i: keyof typeof SPAN, days: number): Promise<Bar[] | null> => {
    const x = (await yahoo('/api/yahoo/chart', { symbol: s, interval: SPAN[i].wire, period1: Math.max(0, Math.floor((now - days * DAY) / 1000)), period2: Math.floor(now / 1000) + 60 }))?.chart?.result?.[0]
    if (x && i === '1D') news.set(s, { e: yahooEvents(x), whole: days === SPAN[i].full })
    return x ? yahooBars(x, iv(i as string)) : null
  }
  const kept = (s: string, p: Part) => read(fileOf(s, p), b => unpack(new Uint8Array(b))) ?? []
  async function bars(s: string, i: '5m' | '1h' | '1D', full: boolean, anew: boolean): Promise<Bar[] | null> {
    const file = (p: Part) => kept(s, p), was = i === '1D' ? [...file('old'), ...file('1D')] : file(i), keep = (b: Bar[]) => b.slice(-SPAN[i].keep)
    if (!full && was.length) { const tail = await load(s, i, SPAN[i].again), all = tail?.length ? join2(was, tail) : null; if (all) return keep(all) }
    const all = await load(s, i, SPAN[i].full)
    // Daily bars always come back to the first one. Of short bars, the old files know more than Yahoo.
    // No bars at all is an answer only for what never had any, as some indices within a day.
    return all && (all.length || !was.length) ? keep((was.length && !(anew && i === '1D') && join2(was, all)) || all) : null
  }
  // Indices and the fund first: everything else is compared with them.
  const turn = (s: string) => (s.startsWith('^') ? 0 : s === 'SPY' ? 1 : 2)
  await lanes([...want].sort((a, b) => turn(a) - turn(b)), async s => {
    const q = fresh.get(s), was = had.get(s), anew = was?.e !== EDITION, bare = !existsSync(join(o.out, fileOf(s, 'events')))
    // After the close everything is read once more, because the closing auction comes a little later.
    if (!q || (was && !anew && !bare && was.t === q.t && (was.z || !q.z))) { if (was) rows.set(s, { ...was, u: undefined, ...big.get(s) }); if (!was || !q) failed.push(s); return }
    const full = !was || anew || now - was.f > 7 * DAY, d = await bars(s, '1D', full || bare, anew), h = d && (await bars(s, '1h', full, anew)), m = h && (await bars(s, '5m', full, anew))
    if (!d?.length || !h || !m || !reaches(q, d, m, kept(s, '5m'))) { failed.push(s); if (was) rows.set(s, { ...was, u: undefined, ...big.get(s) }); return }
    write(fileOf(s, '1D'), pack(d.slice(-RECENT), now))
    write(fileOf(s, 'old'), pack(d.slice(0, -RECENT), now))
    write(fileOf(s, '1h'), pack(ours(h, d), now)); write(fileOf(s, '5m'), pack(ours(m, d), now))
    const n = news.get(s)
    if (n) write(fileOf(s, 'events'), packEvents(joinEvents(read(fileOf(s, 'events'), b => unpackEvents(new Uint8Array(b))), n.e, n.whole)))
    // On the day of a dividend Yahoo lowers the previous close by it. The chart does not, and both have to agree.
    const prev = d[d.length - 2]
    rows.set(s, { ...q, ...(prev && q.k !== 'Index' ? { g: +((q.p / prev.c - 1) * 100).toFixed(3) } : {}), f: full ? now : was!.f, w: now, e: EDITION }); updated++
  })
  const changed = updated > 0
  // Files of stocks that left the list would otherwise pile up.
  if (changed) for (const [part, dir] of Object.entries(FILES)) { const ours = new Set([...rows.keys()].map(s => fileOf(s, part as Part))); let all: string[] = []; try { all = readdirSync(join(o.out, dir)) } catch { /* not made yet */ } for (const f of all) if (f.endsWith('.bin') && !ours.has(`${dir}/${f}`)) rmSync(join(o.out, dir, f)) }
  if (changed) write('index.json', JSON.stringify({ at: now, rows: want.map(s => rows.get(s)).filter(Boolean) } satisfies { at: number; rows: (Row | undefined)[] }))
  return { changed, symbols: rows.size, updated, failed }
}
