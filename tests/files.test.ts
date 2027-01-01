import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { asOf } from '../src/data/feed'
import { collected, fileOf, pack, setFiles, unpack, type Index } from '../src/data/files'
import { hourly, marketList, marketMap, markets, setHourly, setProxy, yahooProvider } from '../src/data/stocks'
import { iv } from '../src/engine/intervals'
import { restore } from '../src/state/store'
import symbols from '../tools/symbols.json'
import type { Bar } from '../src/engine/types'
import { collect, join2, type Options } from '../tools/collect'

const DAY = 864e5, H = 36e5, T = Date.UTC(2026, 11, 31, 20, 20)
const mk = (t: number, c: number, v = 100): Bar => ({ t, o: c, h: c + 1, l: c - 1, c, v })

describe('price files', () => {
  it('keep every bar exactly, whatever the price looks like', () => {
    const odd = [879500, 0.0001, 337.33, 12.345678, 1e-8, 20.5, 20.5].map((c, k): Bar => ({ t: k * 3e5 + 17e11, o: c * 1.5, h: c * 2, l: c / 2, c, v: k * 1e9 }))
    const r = unpack(pack(odd.slice(0, 3))); r.forEach((b, k) => { for (const f of ['o', 'h', 'l', 'c', 'v', 't'] as const) expect(b[f]).toBeCloseTo(odd[k][f], 4) })
    const cents = Array.from({ length: 3000 }, (_, k) => { const c = Math.round(30000 + 500 * Math.sin(k / 50)) / 100; return { t: k * DAY, o: c, h: +(c + 0.37).toFixed(2), l: +(c - 0.11).toFixed(2), c, v: k * 7 } }), z = pack(cents)
    expect(unpack(z)).toEqual(cents); expect(z.length).toBeLessThan(3000 * 12); expect(unpack(pack([]))).toEqual([])
  })
  it('have safe and distinct names', () => { expect(fileOf('^GSPC', '1D')).toBe('d/_5eGSPC.bin'); expect(fileOf('BRK-B', '5m')).toBe('m/BRK-B.bin'); expect(fileOf('M&M.NS', 'old')).toBe('y/M_26M.NS.bin') })
  it('join old and new bars without gaps or doubles', () => {
    const old = [1, 2, 3, 4, 5].map(k => mk(k, 100 + k)), j = join2(old, [mk(4, 104), mk(5, 110), mk(6, 106)])!
    expect(j.map(b => [b.t, b.c])).toEqual([[1, 101], [2, 102], [3, 103], [4, 104], [5, 110], [6, 106]])
    // A hole in the new answer is filled from the old one, but an unfinished last bar is not trusted.
    expect(join2(old, [mk(2, 102), mk(4, 104), mk(6, 106)])!.map(b => b.t)).toEqual([1, 2, 3, 4, 6])
    // After a split, prices no longer match. The same goes for a gap in between.
    expect(join2(old, [mk(3, 51.5), mk(4, 52)])).toBeNull(); expect(join2(old, [mk(9, 109)])).toBeNull()
  })
})

/** A small Yahoo: two companies, a fund, and a switch for everything that can go wrong. */
function yahoo() {
  const w = { now: T, split: 1, down: new Set<string>(), status: 200, asked: [] as string[], more: [] as string[] }
  const price = (t: number) => Math.round((100 + 10 * Math.sin(t / (30 * DAY))) * 100) / 100 / w.split
  const get = async (path: string) => {
    w.asked.push(path)
    const u = new URL(path, 'http://x'), q = u.searchParams, ok = (o: unknown) => ({ status: 200, body: JSON.stringify(o) })
    if (w.status !== 200) return { status: w.status, body: '{}' }
    if (path.includes('/screener/')) return ok({ finance: { result: [{ quotes: q.get('scrIds') === 'ms_technology' ? ['AAA', 'BBB', ...w.more].map((symbol, k) => ({ symbol, quoteType: 'EQUITY', marketCap: 1000 - k })) : [] }] } })
    if (path.includes('/spark')) return ok({ spark: { result: q.get('symbols')!.split(',').filter(s => !w.down.has(s)).map(symbol => ({ symbol, response: [{ meta: { symbol, instrumentType: symbol === 'SPY' ? 'ETF' : 'EQUITY', regularMarketPrice: price(w.now), regularMarketChangePercent: 1.5, regularMarketTime: w.now / 1000, longName: `${symbol} Inc.` } }] })) } })
    const sym = decodeURIComponent(u.pathname.split('/').pop()!), ms = { '5m': 3e5, '60m': H, '1d': DAY }[q.get('interval')!]!, a = Math.max(+q.get('period1')! * 1000, w.now - (ms === DAY ? 1500 : 20) * DAY), ts: number[] = []
    if (w.down.has(sym + q.get('interval'))) return { status: 502, body: '{}' }
    for (let t = Math.ceil(a / ms) * ms; t <= Math.min(w.now, +q.get('period2')! * 1000); t += ms) ts.push(t)
    const c = ts.map(price)
    return ok({ chart: { result: [{ meta: { instrumentType: 'EQUITY', gmtoffset: 0, priceHint: 2, regularMarketTime: w.now / 1000 }, timestamp: ts.map(t => t / 1000), indicators: { quote: [{ open: c, high: c.map(x => x + 1), low: c.map(x => x - 1), close: c, volume: c.map(() => 10) }] } }] } })
  }
  return { w, get }
}

it('collects everything that the supplied lists of funds and indices show', () => {
  const have = new Set(symbols.also.map(s => `STOCK:${s}`)); for (const l of restore(null).lists.filter(l => l.id === 'index' || l.id === 'funds')) for (const s of l.symbols) expect(have).toContain(s)
})

describe('collecting', () => {
  let out = ''
  beforeEach(() => { out = mkdtempSync(join(tmpdir(), 'prices-')) })
  afterEach(() => { rmSync(out, { recursive: true }); setHourly(false); setFiles(''); setProxy(''); vi.unstubAllGlobals(); vi.useRealTimers() })
  const file = (s: string, p: '5m' | '1h' | '1D' | 'old') => unpack(new Uint8Array(readFileSync(join(out, fileOf(s, p)))))
  const go = (y: ReturnType<typeof yahoo>, o: Partial<Options> = {}) => collect({ out, largest: 2, also: ['SPY'], now: y.w.now, pause: 0, get: y.get, ...o })
  const index = () => JSON.parse(readFileSync(join(out, 'index.json'), 'utf8')) as Index

  it('collects everything once, then only what has traded since', async () => {
    const y = yahoo(), a = await go(y)
    expect(a).toMatchObject({ changed: true, symbols: 3, updated: 3, failed: [] }); expect(index().rows.map(r => [r.s, r.k, r.c])).toEqual([['AAA', 'Stock', 'Technology'], ['BBB', 'Stock', 'Technology'], ['SPY', 'Fund', undefined]])
    expect(file('AAA', '1D')).toHaveLength(800); expect(file('AAA', 'old').at(-1)!.t).toBe(file('AAA', '1D')[0].t - DAY)
    y.w.asked.length = 0; expect(await go(y)).toMatchObject({ changed: false, updated: 0, symbols: 3 }); expect(y.w.asked.some(p => p.includes('/chart/'))).toBe(false)
    const was = file('AAA', '5m'); y.w.now += H; y.w.asked.length = 0
    expect(await go(y)).toMatchObject({ changed: true, updated: 3 })
    const m = file('AAA', '5m'); expect(m[0]).toEqual(was[0]); expect(m).toHaveLength(was.length + 12); for (let k = 1; k < m.length; k++) expect(m[k].t - m[k - 1].t).toBe(3e5)
    // Only the last days were asked for again.
    for (const p of y.w.asked.filter(q => q.includes('/chart/'))) expect(y.w.now / 1000 - +new URL(p, 'http://x').searchParams.get('period1')!).toBeLessThan(16 * 86400)
  })
  it('reads a day once more after the close, and then calls it final', async () => {
    const y = yahoo(); await go(y); expect(index().rows[0].z).toBeUndefined(); y.w.asked.length = 0
    expect(await go(y, { now: y.w.now + 30 * 6e4 })).toMatchObject({ changed: true, updated: 3 }); expect(index().rows[0].z).toBe(1); expect(await go(y, { now: y.w.now + 90 * 6e4 })).toMatchObject({ changed: false })
  })
  it('reads all history again after a share split', async () => {
    const y = yahoo(); await go(y); const was = file('AAA', 'old')[0].c; y.w.now += H; y.w.split = 4; await go(y)
    expect(file('AAA', 'old')[0].c).toBeCloseTo(was / 4, 2); expect(file('AAA', '5m')[0].c).toBeLessThan(30)
  })
  it('keeps the old files of a stock that fails, and its old price with them', async () => {
    const y = yahoo(); await go(y); const was = index().rows[1]; y.w.now += H; y.w.down.add('BBB5m')
    expect(await go(y)).toMatchObject({ updated: 2, failed: ['BBB'], symbols: 3 }); expect(index().rows[1]).toEqual(was)
  })
  it('stops asking when Yahoo refuses, and changes nothing', async () => {
    const y = yahoo(); await go(y); const was = readFileSync(join(out, 'index.json'), 'utf8'); y.w.now += H; y.w.status = 429; y.w.asked.length = 0
    expect(await go(y)).toMatchObject({ changed: false, symbols: 3 }); expect(y.w.asked.length).toBeLessThan(15); expect(readFileSync(join(out, 'index.json'), 'utf8')).toBe(was)
  })
  it('removes files of stocks that left the list', async () => {
    const y = yahoo(); await go(y, { also: ['SPY', 'QQQ'] }); y.w.now += H; await go(y)
    expect(readdirSync(join(out, 'd')).sort()).toEqual(['AAA.bin', 'BBB.bin', 'SPY.bin'])
  })

  const serve = () => vi.fn(async (u: string) => { const p = new URL(u).pathname.slice(1); try { return new Response(readFileSync(join(out, p))) } catch { return new Response('<html>', { status: 404 }) } })
  it('gives the site charts, quotes, lists and search without any server', async () => {
    const y = yahoo(); await go(y); setHourly(true); setFiles('http://site.test/'); const f = serve(); vi.stubGlobal('fetch', f)
    expect(hourly()).toBe(true); expect(yahooProvider.intervals).toEqual(['5m', '1h', '1D'])
    expect(await yahooProvider.history('AAA', iv('1D'), { limit: 500 })).toEqual(file('AAA', '1D').slice(-500)); expect(f).toHaveBeenCalledTimes(2)
    const all = [...file('AAA', 'old'), ...file('AAA', '1D')], a = await yahooProvider.history('AAA', iv('1D'), { limit: 1000 }), b = await yahooProvider.history('AAA', iv('1D'), { limit: 1000, end: a[0].t })
    expect([...b, ...a]).toEqual(all); expect(await yahooProvider.history('AAA', iv('1D'), { limit: 1000, end: all[0].t })).toEqual([])
    expect(await yahooProvider.quotes(['AAA', 'NOPE'])).toMatchObject([{ symbol: 'STOCK:AAA', chg: 1.5, name: 'AAA Inc.', t: T }]); expect(asOf('STOCK:AAA / STOCK:SPY')).toBe(T)
    await expect(yahooProvider.history('NOPE', iv('1D'), { limit: 5 })).rejects.toThrow('not one of the 3')
    expect((await yahooProvider.search('bb')).map(r => r.id)).toEqual(['STOCK:BBB']); expect((await yahooProvider.search('inc'))).toHaveLength(3)
    expect((await marketMap(50)).map(r => r.symbol)).toEqual(['STOCK:AAA', 'STOCK:BBB']); expect(await marketList('ms_energy', 5)).toEqual([]); expect((await marketList('ms_technology', 1))[0].symbol).toBe('STOCK:AAA')
    expect(markets().map(m => m.id)).not.toContain('most_shorted_stocks')
    // A live connection takes over as soon as there is one.
    setProxy('http://live.test'); expect(hourly()).toBe(false); expect(yahooProvider.intervals).toContain('1m')
  })
  it('hands new bars to an open chart when the next collection arrives', async () => {
    const y = yahoo(); await go(y); setHourly(true); setFiles('http://site.test/'); vi.stubGlobal('fetch', serve()); vi.useFakeTimers({ now: T })
    const h = await collected.history('AAA', iv('5m'), { limit: 1000 }), got: Bar[] = [], stop = collected.stream('AAA', iv('5m'), h.at(-1)!.t, b => got.push(b), () => {}, () => true)
    await vi.advanceTimersByTimeAsync(20 * 6e4); expect(got).toEqual([])
    y.w.now += H; vi.useRealTimers(); await go(y); vi.useFakeTimers({ now: T + 21 * 6e4 }); stop()
    const s2 = collected.stream('AAA', iv('5m'), h.at(-1)!.t, b => got.push(b), () => {}, () => true); await vi.advanceTimersByTimeAsync(12 * 6e4); s2()
    expect(got.map(b => b.t)).toEqual(Array.from({ length: 13 }, (_, k) => h.at(-1)!.t + k * 3e5))
  })
  it('says so when nothing has been collected yet', async () => {
    setHourly(true); setFiles('http://site.test/'); vi.stubGlobal('fetch', serve())
    await expect(yahooProvider.quotes(['AAA'])).rejects.toThrow('still being collected')
  })
})
