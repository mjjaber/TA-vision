import { fits, single } from '../src/data/names'
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { asOf, over } from '../src/data/feed'
import { collected, fileOf, pack, setFiles, unpack, unpackEvents, type Index } from '../src/data/files'
import { hourly, marketList, marketMap, markets, setHourly, setProxy, yahooEvents, yahooProvider } from '../src/data/stocks'
import { iv } from '../src/engine/intervals'
import { restore } from '../src/state/store'
import symbols from '../tools/symbols.json'
import type { Bar } from '../src/engine/types'
import { collect, join2, joinEvents, ours, type Options } from '../tools/collect'
import { publishing } from '../tools/publishing'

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
  it('leave out short bars of the company that had the ticker before', () => {
    const D = 864e5, daily = Array.from({ length: 40 }, (_, k) => mk(k * D, 100 + k)), hours = (c: (k: number) => number) => daily.flatMap((b, k) => [0, 1, 2].map(h => mk(b.t + h * 36e5, c(k))))
    expect(ours(hours(k => (k < 20 ? 10 : 100 + k)), daily).map(b => b.t)[0]).toBe(20 * D); expect(ours(hours(k => (k < 20 ? 10 : 100 + k)), daily)).toHaveLength(60)
    // A bad day is no other company, and if the newest do not fit, it is the daily ones that may be wrong.
    expect(ours(hours(k => (k === 20 ? 10 : 100 + k)), daily)).toHaveLength(120); expect(ours(hours(k => (100 + k) * 2), daily)).toHaveLength(120); expect(ours([], daily)).toEqual([])
  })
})

describe('dividends of Yahoo', () => {
  it('are on the days of the exchange and for one share of today', () => {
    const at = (iso: string) => Date.parse(iso) / 1000, r = yahooEvents({ meta: { gmtoffset: -18000 }, events: { dividends: { b: { amount: 0.27, date: at('2026-11-12T14:30:00Z') }, a: { amount: 0.2612345678, date: at('2026-08-11T13:30:00Z') }, x: { amount: 0, date: 5 }, y: { amount: 1 } }, splits: { s: { date: at('2020-08-31T13:30:00Z'), numerator: 4, denominator: 1 }, t: { date: at('2000-06-21T13:30:00Z'), numerator: 1, denominator: 3 }, same: { date: 9, numerator: 1, denominator: 1 } } } })
    expect(r).toEqual({ div: [[Date.UTC(2026, 7, 11), 0.261235], [Date.UTC(2026, 10, 12), 0.27]], split: [[Date.UTC(2000, 5, 21), 0.333333], [Date.UTC(2020, 7, 31), 4]] })
    expect(yahooEvents({})).toEqual({ div: [], split: [] }); expect(yahooEvents(undefined)).toEqual({ div: [], split: [] })
  })
  it('are joined with the known ones', () => {
    const e = (...d: [number, number][]) => ({ div: d, split: [] }); expect(joinEvents(null, e([1, 1]), false)).toEqual(e([1, 1])); expect(joinEvents(e([1, 1], [2, 2]), e([2, 3], [4, 4]), false)).toEqual(e([1, 1], [2, 3], [4, 4])); expect(joinEvents(e([1, 1]), e([4, 4]), true)).toEqual(e([4, 4])); expect(joinEvents(e([1, 1]), e(), true)).toEqual(e([1, 1]))
  })
})

/** A small Yahoo: two companies, a fund, and a switch for everything that can go wrong. */
function yahoo() {
  const w = { now: T, split: 1, down: new Set<string>(), status: 200, asked: [] as string[], more: [] as string[], lists: true, capless: new Set<string>(), hollow: new Set<string>(), wait: 0, close: Infinity, echo: 1, mute: false }
  const price = (t: number) => Math.round((100 + 10 * Math.sin(t / (30 * DAY))) * 100) / 100 / w.split
  const get = async (path: string) => {
    w.asked.push(path)
    if (w.wait) await new Promise(r => setTimeout(r, w.wait))
    const u = new URL(path, 'http://x'), q = u.searchParams, ok = (o: unknown) => ({ status: 200, body: JSON.stringify(o) })
    if (w.status !== 200) return { status: w.status, body: '{}' }
    if (path.includes('/screener/')) return ok({ finance: { result: [{ quotes: w.lists && q.get('scrIds') === 'ms_technology' ? ['AAA', 'BBB', ...w.more].map((symbol, k) => ({ symbol, quoteType: 'EQUITY', marketCap: w.capless.has(symbol) ? undefined : 1000 - k })) : [] }] } })
    if (path.includes('/spark')) return ok({ spark: { result: q.get('symbols')!.split(',').filter(s => !w.down.has(s)).map(symbol => ({ symbol, response: [{ meta: { symbol, instrumentType: symbol === 'SPY' ? 'ETF' : 'EQUITY', regularMarketPrice: price(Math.min(w.now, w.close)) * w.echo, regularMarketChangePercent: 1.5, regularMarketTime: w.now / 1000, longName: `${symbol} Inc.` } }] })) } })
    const sym = decodeURIComponent(u.pathname.split('/').pop()!), ms = { '5m': 3e5, '60m': H, '1d': DAY }[q.get('interval')!]!, a = Math.max(+q.get('period1')! * 1000, w.now - (ms === DAY ? 1500 : 20) * DAY), ts: number[] = []
    if (w.down.has(sym + q.get('interval'))) return { status: 502, body: '{}' }
    if (w.hollow.has(sym)) return ok({ chart: { result: [{ meta: { instrumentType: 'EQUITY' }, indicators: { quote: [{}] } }] } })
    for (let t = Math.ceil(a / ms) * ms; t <= Math.min(w.now, w.close, +q.get('period2')! * 1000); t += ms) ts.push(t)
    const c = ts.map(price), paid = Object.fromEntries([400, 300, 200, 100, 3].map(d => T - d * DAY).filter(t => t >= a && t <= w.now).map(t => [String(t / 1000), { amount: 1 / w.split, date: t / 1000 }]))
    return ok({ chart: { result: [{ meta: { instrumentType: 'EQUITY', gmtoffset: 0, priceHint: 2, regularMarketTime: w.now / 1000 }, timestamp: ts.map(t => t / 1000), ...(q.get('events') && sym !== 'BBB' && !w.mute ? { events: { dividends: paid, ...(w.split > 1 ? { splits: { [T / 1000]: { date: T / 1000, numerator: w.split, denominator: 1 } } } : {}) } } : {}), indicators: { quote: [{ open: c, high: c.map(x => x + 1), low: c.map(x => x - 1), close: c, volume: c.map(() => 10) }] } }] } })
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
  it('collects dividends and splits with the daily prices', async () => {
    const y = yahoo(), ev = (s: string) => unpackEvents(new Uint8Array(readFileSync(join(out, fileOf(s, 'events'))))), on = (d: number) => Math.floor((T - d * DAY) / DAY) * DAY; await go(y)
    expect(ev('AAA')).toEqual({ div: [400, 300, 200, 100, 3].map(d => [on(d), 1]), split: [] }); expect(ev('BBB')).toEqual({ div: [], split: [] })
    // The short answer of a later run only adds to them, and an answer without any takes nothing away.
    y.w.now += H; await go(y); expect(ev('AAA').div).toHaveLength(5); y.w.mute = true; y.w.now += 8 * DAY; await go(y); expect(ev('AAA').div).toHaveLength(5)
    // After a split every old amount is for a different share.
    y.w.mute = false; y.w.split = 4; y.w.now += H; await go(y); expect(ev('AAA').div.map(d => d[1])).toEqual([0.25, 0.25, 0.25, 0.25, 0.25]); expect(ev('AAA').split).toEqual([[on(0), 4]])
    // A copy from before dividends were collected reads all years once more, even when nothing has traded.
    rmSync(join(out, 'e'), { recursive: true }); y.w.asked.length = 0; expect(await go(y)).toMatchObject({ changed: true }); expect(ev('AAA').div).toHaveLength(5); expect(y.w.asked.filter(p => p.includes('/chart/') && p.includes('interval=1d')).every(p => +new URL(p, 'http://x').searchParams.get('period1')! === 0)).toBe(true)
    setFiles('http://x/data/'); vi.stubGlobal('fetch', async (u: string) => { const f = join(out, new URL(u).pathname.slice(6)); try { return new Response(readFileSync(f)) } catch { return new Response('', { status: 404 }) } })
    expect((await collected.events!('AAA')).div).toHaveLength(5); rmSync(join(out, 'e'), { recursive: true }); await expect(collected.events!('AAA')).rejects.toThrow('not collected yet')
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

  it('loses nothing when a list comes back empty or a company is missing for a moment', async () => {
    const y = yahoo(); await go(y); y.w.now += H; y.w.lists = false
    expect(await go(y)).toMatchObject({ updated: 3, symbols: 3 }); expect(index().rows.map(r => [r.s, r.c, r.m])).toEqual([['AAA', 'Technology', 1000], ['BBB', 'Technology', 999], ['SPY', undefined, undefined]])
    y.w.lists = true; y.w.capless.add('BBB')
    for (let d = 0; d < 2; d++) { y.w.now += DAY; expect(await go(y)).toMatchObject({ symbols: 3 }) }
    // It is back in the list, and then it is gone for good.
    y.w.capless.clear(); y.w.now += DAY; await go(y); expect(index().rows[1].u).toBeUndefined(); y.w.capless.add('BBB'); y.w.now += 2 * DAY; await go(y); expect(index().rows).toHaveLength(3); y.w.now += 4 * DAY; await go(y); expect(index().rows.map(r => r.s)).toEqual(['AAA', 'SPY'])
  })
  it('keeps a company that is missing in the first run after a long weekend', async () => {
    const y = yahoo(); await go(y); y.w.now += 4.5 * DAY; y.w.capless.add('BBB'); await go(y); expect(index().rows.map(r => r.s)).toContain('BBB')
    y.w.capless.clear(); y.w.now += H; await go(y); expect(index().rows.find(r => r.s === 'BBB')!.u).toBeUndefined()
  })
  it('does not take preferred shares for companies', async () => { const y = yahoo(); y.w.more = ['WFC-PC', 'PBR-A']; await go(y, { largest: 9 }); expect(index().rows.map(r => r.s)).toEqual(['AAA', 'BBB', 'PBR-A', 'SPY']) })
  it('does not put a new price above an old chart', async () => {
    const y = yahoo(); await go(y); const was = index().rows[0]; y.w.now += H; y.w.hollow.add('AAA'); expect(await go(y)).toMatchObject({ updated: 2, failed: ['AAA'] }); expect(index().rows[0]).toEqual(was)
  })
  it('accepts a closing price that an exchange reports again an hour later, and no other', async () => {
    const again = () => { const x = index(); for (const r of x.rows) delete r.e; writeFileSync(join(out, 'index.json'), JSON.stringify(x)) }
    const y = yahoo(); y.w.close = y.w.now; await go(y); again(); y.w.now += 57 * 6e4
    expect(await go(y)).toMatchObject({ updated: 3, failed: [] }); again(); y.w.now += 6e4; y.w.echo = 1.02; expect((await go(y)).failed).toEqual(['SPY', 'AAA', 'BBB'])
  })
  it('measures the change of the day by the closing prices of the chart', async () => {
    const y = yahoo(); await go(y); const d = file('AAA', '1D'), r = index().rows[0]; expect(r.g).toBeCloseTo((r.p / d.at(-2)!.c - 1) * 100, 2); expect(r.g).not.toBe(1.5)
  })
  it('collects everything anew when prices are read in another way', async () => {
    const y = yahoo(); await go(y); const x = index(); for (const r of x.rows) delete r.e; writeFileSync(join(out, 'index.json'), JSON.stringify(x)); y.w.asked.length = 0
    expect(await go(y)).toMatchObject({ updated: 3 }); expect(y.w.asked.filter(p => p.includes('interval=1d&period1=0')).length).toBe(3); expect(await go(y)).toMatchObject({ updated: 0 })
  })
  it('stops in time and keeps what has arrived', async () => {
    const y = yahoo(); await go(y); y.w.now += H; y.w.wait = 20
    expect(await go(y, { limit: 1 })).toMatchObject({ updated: 0, symbols: 3 }); expect(index().rows).toHaveLength(3)
    const z = yahoo(); z.w.status = 502; z.w.more = Array.from({ length: 40 }, (_, k) => `M${k}`); await go(z, { largest: 50 }); expect(z.w.asked.length).toBeLessThan(40)
  })
  it('publishes what is newer than the site, and never a part of it', () => {
    const live = (at: number, n: number) => ({ at, rows: Array(n) }), got = (symbols: number, at: number, changed = true) => ({ symbols, at, changed })
    expect(publishing(got(559, 20), live(10, 559), 559)).toEqual({ enough: true, newer: true }); expect(publishing(got(559, 20, false), live(20, 559), 559)).toEqual({ enough: true, newer: false })
    // Collected, but the last upload failed. Then a collection that broke off, and a shorter list on purpose.
    expect(publishing(got(559, 20, false), live(10, 559), 559).newer).toBe(true); expect(publishing(got(28, 20), live(10, 559), 559).enough).toBe(false); expect(publishing(got(259, 20), live(10, 559), 259).enough).toBe(true)
    expect(publishing(got(28, 20), null, 559).enough).toBe(true); expect(publishing(got(28, 20), undefined, 559).enough).toBe(false); expect(publishing(got(559, 20, false), undefined, 559).newer).toBe(false)
  })

  const serve = () => vi.fn(async (u: string) => { const p = new URL(u).pathname.slice(1); try { return new Response(readFileSync(join(out, p))) } catch { return new Response('<html>', { status: 404 }) } })
  it('gives the site charts, quotes, lists and search without any server', async () => {
    const y = yahoo(); await go(y); setHourly(true); setFiles('http://site.test/'); const f = serve(); vi.stubGlobal('fetch', f)
    expect(hourly()).toBe(true); expect(yahooProvider.intervals).toEqual(['5m', '1h', '1D'])
    expect(await yahooProvider.history('AAA', iv('1D'), { limit: 500 })).toEqual(file('AAA', '1D').slice(-500)); expect(f).toHaveBeenCalledTimes(2)
    const all = [...file('AAA', 'old'), ...file('AAA', '1D')], a = await yahooProvider.history('AAA', iv('1D'), { limit: 1000 }), b = await yahooProvider.history('AAA', iv('1D'), { limit: 1000, end: a[0].t })
    expect([...b, ...a]).toEqual(all); expect(await yahooProvider.history('AAA', iv('1D'), { limit: 1000, end: all[0].t })).toEqual([])
    expect(await yahooProvider.quotes(['AAA', 'NOPE'])).toMatchObject([{ symbol: 'STOCK:AAA', chg: index().rows[0].g, name: 'AAA Inc.', t: T }]); expect(asOf('STOCK:AAA / STOCK:SPY')).toBe(T)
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
  it('loads an open chart again after a share split, and only then', async () => {
    const y = yahoo(), was = mkdtempSync(join(tmpdir(), 'before-')); await go(y); cpSync(out, was, { recursive: true }); y.w.now += H
    for (const split of [1, 4]) {
      y.w.split = split; await go(y)
      let from = was; setHourly(true); setFiles('http://site.test/'); vi.stubGlobal('fetch', vi.fn(async (u: string) => new Response(readFileSync(join(from, new URL(u).pathname.slice(1)))))); vi.useFakeTimers({ now: T })
      const h = await collected.history('AAA', iv('1h'), { limit: 300 }), got: Bar[] = [], redo = vi.fn(), stop = collected.stream('AAA', iv('1h'), h.at(-1)!.t, b => got.push(b), () => {}, () => true, redo)
      await vi.advanceTimersByTimeAsync(11 * 6e4); expect(got).toEqual([]); from = out; await vi.advanceTimersByTimeAsync(11 * 6e4); stop(); vi.useRealTimers()
      if (split === 1) { expect(redo).not.toHaveBeenCalled(); expect(got.length).toBeGreaterThan(1); y.w.now += H } else { expect(redo).toHaveBeenCalled(); expect(got).toEqual([]) }
    }
    rmSync(was, { recursive: true })
  })
  it('completes a chart that was opened from the file before', async () => {
    const y = yahoo(); await go(y); const before = readFileSync(join(out, fileOf('AAA', '5m'))); y.w.now += H; await go(y)
    setHourly(true); setFiles('http://site.test/'); let old = true; vi.stubGlobal('fetch', vi.fn(async (u: string) => { const p = new URL(u).pathname.slice(1); return new Response(old && p === 'm/AAA.bin' ? before : readFileSync(join(out, p))) })); vi.useFakeTimers({ now: T + H })
    const h = await collected.history('AAA', iv('5m'), { limit: 1000 }), got: Bar[] = [], stop = collected.stream('AAA', iv('5m'), h.at(-1)!.t, b => got.push(b), () => {}, () => true); old = false
    await vi.advanceTimersByTimeAsync(12 * 6e4); stop(); expect(got.at(-1)!.t).toBe(file('AAA', '5m').at(-1)!.t); expect(got).toHaveLength(13)
  })
  it('knows that a day is over from the final mark of the list', async () => {
    const y = yahoo(); await go(y); setHourly(true); setFiles('http://site.test/'); vi.stubGlobal('fetch', serve()); const b = (await collected.history('AAA', iv('1h'), { limit: 300 })).at(-1)!, is = (s: string, t = b.t) => over(s, t, t + H)
    expect(is('STOCK:AAA')).toBe(false); await go(y, { now: y.w.now + 30 * 6e4 }); setFiles('http://site.test/'); await collected.quotes(['AAA'])
    expect(is('STOCK:AAA')).toBe(true); expect(is('STOCK:AAA / STOCK:SPY')).toBe(true); expect(is('STOCK:AAA', b.t - 3 * H)).toBe(false); expect(is('STOCK:AAA', b.t + DAY)).toBe(false); expect(is('SIM:ORBIT')).toBe(false); expect(is('')).toBe(false)
  })
  it('asks again when the host still sends the file before', async () => {
    const y = yahoo(); await go(y); const before = readFileSync(join(out, fileOf('AAA', '5m'))), n = unpack(new Uint8Array(before)).length; y.w.now += H; await go(y)
    setHourly(true); setFiles('http://site.test/'); let old = true; const f = vi.fn(async (u: string) => { const p = new URL(u).pathname.slice(1); return new Response(old && p === 'm/AAA.bin' ? before : readFileSync(join(out, p))) }); vi.stubGlobal('fetch', f)
    expect(await collected.history('AAA', iv('5m'), { limit: 9000 })).toHaveLength(n); old = false; expect(await collected.history('AAA', iv('5m'), { limit: 9000 })).toHaveLength(n + 12); expect(f.mock.lastCall![1 as never]).toMatchObject({ cache: 'reload' })
    const k = f.mock.calls.length; await collected.history('AAA', iv('5m'), { limit: 9000 }); expect(f).toHaveBeenCalledTimes(k)
  })
  it('says so when nothing has been collected yet', async () => {
    setHourly(true); setFiles('http://site.test/'); vi.stubGlobal('fetch', serve())
    await expect(yahooProvider.quotes(['AAA'])).rejects.toThrow('still being collected')
  })
  it('tells a company that was named from a mere guess', () => {
    const r = (id: string, name: string, alias?: boolean) => ({ id: `STOCK:${id}`, name, ...(alias ? { alias } : {}) })
    for (const [said, x] of [['apple', r('AAPL', 'Apple Inc.')], ["apple's", r('AAPL', 'Apple Inc.')], ['aapl', r('AAPL', 'Apple Inc.')], ['amazon', r('AMZN', 'Amazon.com, Inc.')], ['jp morgan', r('JPM', 'JPMorgan Chase & Co.')], ["mcdonald's", r('MCD', "McDonald's Corporation")], ['johnson and johnson', r('JNJ', 'Johnson & Johnson')], ['att', r('T', 'AT&T Inc.')], ['estee lauder', r('EL', 'The Estée Lauder Companies Inc.')], ['brk.b', r('BRK-B', 'Berkshire Hathaway Inc.')], ['google', r('GOOGL', 'Alphabet Inc.', true)]] as const) expect([said, fits(said, x)]).toEqual([said, true])
    for (const [said, x] of [['trade desk', r('ADSK', 'Autodesk, Inc.')], ['american airlines', r('UAL', 'United Airlines Holdings, Inc.')], ['work', r('WDAY', 'Workday, Inc.')], ['hp', r('HPE', 'Hewlett Packard Enterprise Company')], ['sell', r('DB', 'Deutsche Bank Aktiengesellschaft')]] as const) expect([said, fits(said, x)]).toEqual([said, false])
    // Several names begin with the same word. The whole name is sure all the same.
    const all = [r('UAL', 'United Airlines Holdings, Inc.'), r('UNH', 'UnitedHealth Group Incorporated'), r('UPS', 'United Parcel Service, Inc.')]; expect(fits('united', all[0], all)).toBe(false); expect(fits('united airlines', all[0], all)).toBe(true); expect(fits('unitedhealth', all[1], all)).toBe(true); expect(fits('brk b', r('BRK-B', 'Berkshire Hathaway Inc.'))).toBe(true)
    // “3 steel stocks” are some companies, “3 amazon stocks” are shares of one.
    for (const [said, x, want] of [['amazon', r('AMZN', 'Amazon.com, Inc.'), true], ['ford', r('F', 'Ford Motor Company'), true], ['waters', r('WAT', 'Waters Corporation'), true], ['steel', r('STLD', 'Steel Dynamics, Inc.'), false], ['united', all[0], false], ['gold', { ...r('GLD', 'SPDR Gold Shares'), kind: 'Fund', alias: true }, false], ['google', { ...r('GOOGL', 'Alphabet Inc.'), kind: 'Stock', alias: true }, true]] as const) expect([said, single(said, x, said === 'united' ? all : [x])]).toEqual([said, want])
  })
})
