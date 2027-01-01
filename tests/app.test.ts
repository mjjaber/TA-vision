import { afterEach, describe, expect, it, vi } from 'vitest'
import { combine, fetchBars, isFormula, label, parseFormula, tokens } from '../src/data/feed'
import { FeedError } from '../src/data/provider'
import { sim, simMarket } from '../src/data/sim'
import { isOpen, marketList, marketMap, setProxy, yahooBars, yahooProvider } from '../src/data/stocks'
import { toolById, TOOLS } from '../src/chart/drawings'
import { endless, reach, type Cond } from '../src/engine/conditions'
import { iv } from '../src/engine/intervals'
import type { Bar } from '../src/engine/types'
import { crossed, levelOf, missed, missedLevel, webhookBody } from '../src/state/alerts'
import { allowed, buyingPower, equity, fill, newAccount, onPrice } from '../src/state/paper'
import { CellRuntime, cut, lastDays, stretchOf } from '../src/state/runtime'
import { passes, grouped, heat, scan, treemap } from '../src/state/scan'
import { compile, registerScripts } from '../src/state/scripts'
import { csv, csvCell, decodeLayout, encodeLayout } from '../src/state/share'
import { cleanLayout, GRIDS, inst, newCell, newLayout, restore, setGrid, layoutOf, useStore } from '../src/state/store'
import { EXAMPLES } from '../src/state/examples'
import { color, conds, params, symbol } from '../src/state/clean'
import { indicatorById } from '../src/engine/indicators'
// @ts-expect-error plain JavaScript module
import { plan, ask } from '../server/yahoo.mjs'
// @ts-expect-error plain JavaScript module
import worker from '../server/worker.mjs'
// @ts-expect-error plain JavaScript module
import { makeServer } from '../server/index.mjs'

const H = 36e5
const bar = (t: number, o: number, h: number, l: number, c: number, v = 10): Bar => ({ t, o, h, l, c, v })
const flat = (n: number, p = 100): Bar[] => Array.from({ length: n }, (_, k) => bar(k * H, p, p + 1, p - 1, p))
afterEach(() => { vi.unstubAllGlobals() })

describe('symbols and formulas', () => {
  it('keeps a dash inside a ticker and reads a spaced minus as subtraction', () => {
    expect(tokens('STOCK:BRK-B')).toHaveLength(1)
    expect(isFormula('STOCK:BRK-B')).toBe(false)
    expect(parseFormula('A:X - A:Y')!.f([5, 2])).toBe(3)
  })
  it('follows operator precedence and brackets', () => {
    expect(parseFormula('A:X + A:Y * 2')!.f([1, 3])).toBe(7)
    expect(parseFormula('(A:X + A:Y) * 2')!.f([1, 3])).toBe(8)
    expect(parseFormula('A:X / A:Y / 2')!.f([12, 3])).toBe(2)
  })
  it('rejects broken formulas', () => { for (const s of ['A:X +', '(A:X', '1 + 2', 'A:X A:Y', 'A:X; alert(1)']) expect(parseFormula(s)).toBeNull() })
  it('combines only bars that exist in every leg, and keeps high and low in order', () => {
    const r = combine([[bar(1, 10, 12, 8, 11), bar(2, 11, 13, 9, 12)], [bar(2, 2, 3, 1, 2)]], ([a, b]) => a / b)
    expect(r.map(b => b.t)).toEqual([2])
    expect(r[0].h).toBeGreaterThanOrEqual(Math.max(r[0].o, r[0].c)); expect(r[0].l).toBeLessThanOrEqual(Math.min(r[0].o, r[0].c))
  })
  it('shortens labels', () => { expect(label('STOCK:AAPL')).toBe('AAPL'); expect(label('STOCK:AAPL / STOCK:MSFT')).toBe('AAPL / MSFT') })
})

describe('simulated feed', () => {
  it('gives the same finished bars on every call, without gaps', async () => {
    const end = Date.UTC(2026, 5, 1), a = await sim.history('ORBIT', iv('1h'), { limit: 100, end }), b = await sim.history('ORBIT', iv('1h'), { limit: 100, end })
    expect(a).toEqual(b); expect(a).toHaveLength(100); expect(a[99].t).toBe(end - H)
    for (let k = 1; k < 100; k++) { expect(a[k].t - a[k - 1].t).toBe(H); expect(Math.abs(a[k].o - a[k - 1].c)).toBeLessThan(0.02) }
  })
  it('agrees between intervals', async () => {
    const end = Date.UTC(2026, 5, 2), h = await sim.history('ORBIT', iv('1h'), { limit: 24, end }), d = await sim.history('ORBIT', iv('1D'), { limit: 1, end })
    expect(d[0].o).toBe(h[0].o); expect(d[0].c).toBe(h[23].c)
  })
  it('builds custom intervals from native ones', async () => {
    const b = await fetchBars('SIM:ORBIT', '7m', 50)
    expect(b.length).toBeGreaterThan(40); expect(b.every(x => x.h >= x.o && x.l <= x.c)).toBe(true)
  })
})

describe('live feed parsing', () => {
  const setNone = (error: string) => async () => new Response(JSON.stringify({ error }), { status: 404 })
  it('folds Yahoo price snapshots into the running bar', () => {
    const mk = (ts: string[], rows: number[][], meta = {}) => ({ meta: { gmtoffset: -18000, priceHint: 2, regularMarketTime: Date.parse(ts.at(-1)!) / 1000 + 1, ...meta }, timestamp: ts.map(t => Date.parse(t) / 1000), indicators: { quote: [{ open: rows.map(r => r[0]), high: rows.map(r => r[1]), low: rows.map(r => r[2]), close: rows.map(r => r[3]), volume: rows.map(r => r[4]) }] } })
    // After the close: the official closing price arrives as its own row.
    const a = yahooBars(mk(['2026-12-31T19:30:00Z', '2026-12-31T20:30:00Z', '2026-12-31T21:00:00Z'], [[336.71, 337.62, 336.37, 337.18, 5], [337.155, 338.22, 336.47, 336.84, 9], [337.3299865, 337.3299865, 337.3299865, 337.3299865, 0]]), iv('1h'))
    expect(a).toHaveLength(2); expect(a[1]).toMatchObject({ h: 338.22, l: 336.47, c: 337.33, v: 9 })
    const five = yahooBars(mk(['2026-12-31T20:50:00Z', '2026-12-31T20:55:00Z', '2026-12-31T21:00:00Z'], [[1, 2, 1, 2, 5], [2, 3, 2, 2, 5], [2.5, 2.5, 2.5, 2.5, 0]]), iv('5m'))
    expect(five).toHaveLength(2); expect(five[1].c).toBe(2.5)
    // During the session: a new bar starts on its slot, not at the second of the last trade.
    const live = yahooBars(mk(['2026-12-31T14:40:00Z', '2026-12-31T14:45:00Z', '2026-12-31T14:52:13Z'], [[1, 2, 1, 2, 5], [2, 3, 2, 2, 5], [2, 4, 2, 4, 3]]), iv('5m'))
    expect(live).toHaveLength(3); expect(new Date(live[2].t).toISOString()).toBe('2026-12-31T14:50:00.000Z')
    // Weekly: the current day comes as an extra row inside the running week, and is not counted twice.
    const w = yahooBars(mk(['2026-12-21T05:00:00Z', '2026-12-28T05:00:00Z', '2026-12-31T21:00:01Z'], [[336, 346, 336, 345, 108], [346, 348, 335, 337.33, 97], [339, 340, 335, 337.33, 26]]), iv('1W'))
    expect(w).toHaveLength(2); expect(w[1]).toMatchObject({ o: 346, h: 348, c: 337.33, v: 97 })
    // Until the day is settled, the week's own row ends the day before.
    expect(yahooBars(mk(['2026-12-28T00:00:00Z', '2026-12-31T12:50:00Z'], [[570, 578, 569, 575.7, 64], [583, 586, 580, 582.4, 16]], { gmtoffset: 0 }), iv('1W'))).toMatchObject([{ h: 586, c: 582.4, v: 80 }])
    // A day without a close takes the latest price. An older one without a close stays out.
    expect(yahooBars(mk(['2026-12-29T08:00:00Z', '2026-12-30T08:00:00Z', '2026-12-31T08:00:00Z'], [[570, 578, 569, null as never, 3], [576, 579, 575, 575.7, 2], [583.2, 585.9, 580, null as never, 16]], { gmtoffset: 0, regularMarketTime: Date.parse('2026-12-31T12:50:00Z') / 1000, regularMarketPrice: 582.4, regularMarketDayHigh: 586 }), iv('1D'))).toMatchObject([{ c: 575.7 }, { o: 583.2, h: 586, l: 580, c: 582.4, v: 16 }])
    // Zeros mean that a value is not known.
    expect(yahooBars(mk(['2026-12-30T08:00:00Z', '2026-12-31T08:00:00Z'], [[10, 12, 9, 11, 0], [0, 0, 0, 12.5, 0]], { gmtoffset: 0 }), iv('1D')).at(-1)).toMatchObject({ o: 12.5, h: 12.5, l: 12.5, c: 12.5 })
    // Dates follow the exchange: Tokyo weeks start on Sunday in UTC.
    expect(new Date(yahooBars(mk(['2026-12-20T15:00:00Z'], [[1, 1, 1, 1, 1]], { gmtoffset: 32400 }), iv('1W'))[0].t).getUTCDate()).toBe(21)
  })
  it('builds weeks and months from corrected days where the source is wrong about a day', async () => {
    setProxy('http://proxy.test'); const asked: string[] = []
    vi.stubGlobal('fetch', async (u: string) => {
      const q = new URL(u).searchParams; asked.push(q.get('interval')!); const ts: number[] = []; for (let t = Date.UTC(2008, 1, 1, 14, 30); t < Date.UTC(2008, 4, 1); t += 864e5) if (new Date(t).getUTCDay() % 6) ts.push(t / 1000)
      const c = ts.map(t => (t * 1000 < Date.UTC(2008, 2, 31) ? 73.8 : 22.2)); return new Response(JSON.stringify({ chart: { result: [{ meta: { gmtoffset: 0 }, timestamp: ts, indicators: { quote: [{ open: c, high: c, low: c, close: c, volume: c.map(() => 10) }] } }] } }))
    })
    for (const k of ['1W', '1M']) { const b = await yahooProvider.history('MO', iv(k), { limit: 50, end: Date.UTC(2008, 4, 1) }); expect(b.length).toBeGreaterThan(2); for (const x of b) { expect(x.c).toBeCloseTo(x.t < Date.UTC(2008, 2, 1) ? 22.76 : x.c > 22.5 ? 22.76 : 22.2, 1); expect(x.h).toBeLessThan(23) } }
    await yahooProvider.history('KO', iv('1W'), { limit: 50, end: Date.UTC(2008, 4, 1) }); expect(asked).toEqual(['1d', '1d', '1wk']); setProxy('')
  })
  it('reads Yahoo bars, skips empty ones and explains a missing proxy', async () => {
    setProxy('http://proxy.test')
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ chart: { result: [{ meta: {}, timestamp: [1767364200, 1767450600, 1767537000], indicators: { quote: [{ open: [1, null, 2], high: [3, null, 4], low: [0.5, null, 1], close: [2, null, 3], volume: [5, null, 6] }] } }] } })))
    const b = await yahooProvider.history('AAPL', iv('1D'), { limit: 10, end: 1767600000000 })
    const later = setNone('Data doesn\'t exist for startDate = 1, endDate = 2'); vi.stubGlobal('fetch', later); expect(await yahooProvider.history('META', iv('1D'), { limit: 10, end: 1767600000000 })).toEqual([])
    vi.stubGlobal('fetch', setNone('No data found, symbol may be delisted')); await expect(yahooProvider.history('XXXX', iv('1D'), { limit: 10 })).rejects.toThrow('delisted')
    expect(b).toHaveLength(2); expect(b[0].t % 864e5).toBe(0)
    vi.stubGlobal('fetch', async () => new Response('<!doctype html>'))
    await expect(yahooProvider.history('AAPL', iv('1D'), { limit: 10 })).rejects.toMatchObject({ kind: 'setup' })
    expect(new FeedError('x').kind).toBe('network')
    setProxy('')
  })
})

describe('stock quotes and lists', () => {
  const meta = (symbol: string, x = {}) => ({ symbol, response: [{ meta: { symbol, instrumentType: 'EQUITY', regularMarketPrice: 110, regularMarketChangePercent: 10, regularMarketVolume: 5, regularMarketTime: 1000, longName: `${symbol} Inc.   New York`, ...x } }] })
  const asked = (u: string) => new URL(u).searchParams.get('symbols')!.split(',')
  afterEach(() => setProxy(''))
  it('asks for at most 20 symbols at a time, and leaves out what is not a stock', async () => {
    setProxy('http://proxy.test/')
    const f = vi.fn(async (u: string) => new Response(JSON.stringify({ spark: { result: asked(u).map(s => meta(s, s === 'X1' ? { instrumentType: 'CRYPTOCURRENCY' } : {})) } }))); vi.stubGlobal('fetch', f)
    const r = await yahooProvider.quotes(Array.from({ length: 45 }, (_, k) => `X${k}`))
    expect(f.mock.calls.map(c => asked(c[0]).length)).toEqual([20, 20, 5]); expect(r).toHaveLength(44)
    expect(r.find(q => q.symbol === 'STOCK:X2')).toMatchObject({ price: 110, chg: 10, vol: 5, name: 'X2 Inc.', t: 1e6 })
  })
  it('takes an unknown symbol as an answer, and a dead connection as a failure', async () => {
    setProxy('http://proxy.test')
    vi.stubGlobal('fetch', async () => new Response('{"error":"Yahoo Finance does not list this symbol"}', { status: 404 }))
    expect(await yahooProvider.quotes(['NOPE'])).toEqual([])
    vi.stubGlobal('fetch', async () => { throw new TypeError('down') })
    await expect(yahooProvider.quotes(['AAPL'])).rejects.toMatchObject({ kind: 'setup' })
    vi.stubGlobal('fetch', async (u: string) => { if (asked(u).includes('A0')) throw new TypeError('down'); return new Response(JSON.stringify({ spark: { result: asked(u).map(s => meta(s)) } })) })
    expect(await yahooProvider.quotes(Array.from({ length: 25 }, (_, k) => `A${k}`))).toHaveLength(5)
  })
  it('finds stocks, funds and indices only', async () => {
    setProxy('http://proxy.test')
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ quotes: [{ symbol: 'BTC-USD', quoteType: 'CRYPTOCURRENCY' }, { symbol: 'EURUSD=X', quoteType: 'CURRENCY' }, { symbol: 'ES=F', quoteType: 'FUTURE' }, { symbol: 'AAPL', quoteType: 'EQUITY', longname: 'Apple Inc.', exchDisp: 'NASDAQ' }, { symbol: '^GSPC', quoteType: 'INDEX', shortname: 'S&P 500' }] })))
    expect((await yahooProvider.search('x')).map(r => [r.id, r.name, r.kind])).toEqual([['STOCK:AAPL', 'Apple Inc.', 'Stock'], ['STOCK:^GSPC', 'S&P 500', 'Index']])
  })
  it('refuses to chart a coin', async () => {
    setProxy('http://proxy.test')
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ chart: { result: [{ meta: { instrumentType: 'CRYPTOCURRENCY' }, timestamp: [], indicators: { quote: [{}] } }] } })))
    await expect(yahooProvider.history('BTC-USD', iv('1D'), { limit: 5 })).rejects.toThrow('not a stock')
  })
  it('joins the sectors into one map and survives a sector that fails', async () => {
    setProxy('http://proxy.test')
    const row = (id: string, k: number) => ({ symbol: `${id.slice(3).toUpperCase()}${k}`, quoteType: 'EQUITY', regularMarketPrice: 5, regularMarketChangePercent: 1, marketCap: 1000 - k })
    vi.stubGlobal('fetch', async (u: string) => { const q = new URL(u).searchParams, id = q.get('id')!; return id === 'ms_energy' ? new Response('{"error":"x"}', { status: 502 }) : new Response(JSON.stringify({ finance: { result: [{ quotes: Array.from({ length: +q.get('count')! }, (_, k) => row(id, k)) }] } })) })
    const r = await marketMap(50)
    expect(r).toHaveLength(50); expect(new Set(r.map(x => x.sector)).size).toBe(10); expect(r.every((x, k) => !k || r[k - 1].cap! >= x.cap!)).toBe(true)
    await expect(marketList('ms_energy', 5)).rejects.toBeInstanceOf(FeedError)
  })
  it('knows when an exchange is open', () => {
    const m = { currentTradingPeriod: { regular: { start: 1000, end: 2000 } } }
    expect(isOpen(m, 15e5)).toBe(true); expect(isOpen(m, 5e6)).toBe(false); expect(isOpen({}, 5)).toBe(true)
  })
  it('gives the practice market a sector and a size for each company', () => { const r = simMarket(); expect(r.length).toBeGreaterThan(15); expect(r.every(x => x.cap! > 0 && x.sector && x.symbol.startsWith('SIM:'))).toBe(true) })
})

describe('alerts', () => {
  const level = (op: 'x' | 'xup' | 'xdn', v: number): Cond[] => [{ k: 'cmp', a: { k: 'price', f: 'close' }, op, b: { k: 'num', v } }]
  it('recognises plain level alerts', () => { expect(levelOf({ conds: level('x', 5) })).toEqual({ op: 'x', v: 5 }); expect(levelOf({ conds: [...level('x', 5), ...level('x', 6)] })).toBeNull() })
  it('detects crossing in the asked direction only', () => {
    expect(crossed('xup', 10, 9, 11)).toBe(true); expect(crossed('xup', 10, 11, 9)).toBe(false); expect(crossed('x', 10, 11, 9)).toBe(true); expect(crossed('x', 10, 9, 9.5)).toBe(false); expect(crossed('xup', 10, 9, 10)).toBe(true); expect(crossed('xup', 10, 10, 11)).toBe(false)
  })
  it('finds a level passed while closed, also inside the bar that was running', () => {
    const b = flat(10); b[3] = bar(3 * H, 100, 120, 99, 100); b[7] = bar(7 * H, 100, 118, 99, 100)
    expect(missedLevel('x', 110, b, H, 0)).toEqual({ t: 4 * H, p: 100 })
    expect(missedLevel('x', 110, b, H, 5 * H)).toEqual({ t: 8 * H, p: 100 })
    expect(missedLevel('x', 110, b, H, 8 * H)).toBeNull()
    // Closed at 7:30: that bar's high may have come before, so it proves nothing.
    expect(missedLevel('x', 110, b, H, 7.5 * H, 100)).toBeNull()
    // Its close does, when the last price seen was on the other side.
    b[7] = bar(7 * H, 100, 118, 99, 115); expect(missedLevel('x', 110, b, H, 7.5 * H, 101)).toEqual({ t: 8 * H, p: 115 })
    expect(missedLevel('xdn', 110, b, H, 7.5 * H, 101)).toEqual({ t: 9 * H, p: 100 })
  })
  it('sees a gap over the level between two sessions', () => { const b = [bar(0, 100, 101, 99, 100), bar(20 * H, 130, 131, 129, 130)]; expect(missedLevel('xup', 110, b, H, H, 100)).toEqual({ t: 21 * H, p: 130 }) })
  it('finds other conditions on the first finished bar', () => {
    const b = flat(10); b[3] = bar(3 * H, 100, 120, 99, 115); b[7] = bar(7 * H, 100, 118, 99, 116)
    expect(missed({ conds: level('x', 110), interval: '1h' }, b, 0, 10 * H)).toBe(3)
    expect(missed({ conds: level('x', 110), interval: '1h' }, b, 5 * H, 7.5 * H)).toBeNull()
  })
  it('formats webhooks for each service', () => { expect(JSON.parse(webhookBody('https://discord.com/api/webhooks/1/a', 'hi').body)).toEqual({ content: 'hi' }); expect(webhookBody('https://ntfy.sh/topic', 'hi').body).toBe('hi') })
})

describe('paper trading', () => {
  const px = (p: number) => () => p
  it('opens, adds at an averaged price, and realises profit after fees', () => {
    let a = { ...newAccount(10000), fee: 0.1 }
    a = fill(a, 'S', 1, 10, 100, 1, 'x'); a = fill(a, 'S', 1, 10, 110, 2, 'x')
    expect(a.positions[0]).toMatchObject({ qty: 20, avg: 105 })
    a = fill(a, 'S', -1, 20, 120, 3, 'x')
    expect(a.positions).toHaveLength(0); expect(a.cash).toBeCloseTo(10000 + 300 - 1 - 1.1 - 2.4, 8)
  })
  it('flips from long to short at the new price', () => {
    let a = { ...newAccount(10000), fee: 0 }
    a = fill(a, 'S', 1, 5, 100, 1, 'x'); a = fill(a, 'S', -1, 8, 90, 2, 'x')
    expect(a.positions[0]).toMatchObject({ qty: -3, avg: 90 }); expect(a.cash).toBe(9950); expect(equity(a, px(80))).toBe(9980)
  })
  it('fills limit and stop orders on the right side, then works the stop loss', () => {
    let a = { ...newAccount(10000), fee: 0, orders: [{ id: '1', symbol: 'S', side: 1 as const, qty: 1, type: 'limit' as const, price: 95, sl: 90, tp: 110, t: 0 }] }
    expect(onPrice(a, 'S', 96, 1)).toBe(a)
    a = onPrice(a, 'S', 95, 2) as typeof a; expect(a.orders).toHaveLength(0); expect(a.positions[0]).toMatchObject({ qty: 1, sl: 90, tp: 110 })
    expect(onPrice(a, 'OTHER', 1, 3)).toBe(a)
    const r = onPrice(a, 'S', 89, 4); expect(r.positions).toHaveLength(0); expect(r.fills[0].why).toBe('Stop loss'); expect(r.fills[0].pnl).toBe(-6)
  })
  it('limits exposure but always allows closing', () => {
    const a = fill({ ...newAccount(1000), fee: 0 }, 'S', 1, 9, 100, 1, 'x')
    expect(buyingPower(a, px(100))).toBe(100); expect(allowed(a, 'S', 1, 2, 100, px(100))).toBe(false); expect(allowed(a, 'S', -1, 9, 100, px(100))).toBe(true)
  })
})

describe('replay', () => {
  it('does not take a rule about the last bars for a plain level', () => {
    const c = { k: 'cmp' as const, a: { k: 'price' as const, f: 'close' }, op: 'xdn' as const, b: { k: 'num' as const, v: 340 } }
    expect(levelOf({ conds: [c] })).toEqual({ op: 'xdn', v: 340 }); expect(levelOf({ conds: [{ ...c, past: 5 }] })).toBe(null); expect(levelOf({ conds: [{ ...c, past: 1 }] })).not.toBe(null)
  })
  it('takes a new scale together with a new symbol, and loads compared symbols as far back as the chart', async () => {
    vi.stubGlobal('requestAnimationFrame', (f: () => void) => setTimeout(f, 0)); vi.stubGlobal('cancelAnimationFrame', clearTimeout); const S = useStore.getState(), src = { settings: S.settings, replay: S.replay }, pen = new Proxy({} as Record<string, unknown>, { get: (o, k: string) => o[k] ?? (() => {}), set: (o, k: string, v) => { o[k] = v; return true } })
    const cell = { ...newCell('SIM:QUARTZ', '1D'), inds: [] }, r = new CellRuntime(cell, src), wait = (f: () => boolean) => vi.waitFor(() => expect(f()).toBe(true), 8000)
    r.attach(pen as never); await wait(() => r.bars.length > 500); expect(pen.mode).toBe('linear')
    r.update({ ...cell, symbol: 'SIM:ORBIT', mode: 'pct', type: 'line', compares: [{ symbol: 'SIM:QUARTZ', color: '#fff' }] }, src); expect([pen.mode, pen.type]).toEqual(['pct', 'line'])
    await wait(() => r.bars.length > 500 && !!r.compareState('SIM:QUARTZ')?.bars.length); const n = r.bars.length, first = r.bars[0].t
    await r.series!.until(first - 1500 * 24 * H); expect(r.bars.length).toBeGreaterThan(n + 1000); await wait(() => r.compareState('SIM:QUARTZ')!.bars[0].t <= r.bars[0].t)
    r.destroy()
  })
  it('shows the nearest bars when a stretch of time has none', () => {
    const D = 24 * H, day = Array.from({ length: 100 }, (_, k) => bar(k * D, 1, 1, 1, 1))
    expect(stretchOf(day, 10.5 * D, 20.5 * D, D)).toEqual({ from: 11 * D, to: 20 * D }); expect(stretchOf(day, 90 * D, 900 * D, D)).toEqual({ from: 90 * D, to: 99 * D })
    expect(stretchOf(day, 200 * D, 300 * D, D)).toEqual({ from: 79 * D, to: 99 * D, near: 'last' }); expect(stretchOf(day, -30 * D, -10 * D, D)).toEqual({ from: 0, to: 60 * D, near: 'first' }); expect(stretchOf(day.slice(0, 2), -9 * D, -D, D)).toEqual({ from: 0, to: D, near: 'first' })
    // On the first of January the day before is shown whole.
    const hours = [0, 1, 2].flatMap(d => [14, 15, 16].map(h => bar(d * D + h * H, 1, 1, 1, 1)))
    expect(stretchOf(hours, 3 * D, 3.5 * D, H)).toEqual({ from: 2 * D + 14 * H, to: 2 * D + 16 * H, near: 'last' }); expect(lastDays(hours, 2)).toBe(D + 14 * H); expect(lastDays(hours, 9)).toBe(14 * H)
  })
  it('never shows a bar before it has closed', () => { const b = flat(10); expect(cut(b, iv('1h'), 5 * H)).toHaveLength(5); expect(cut(b, iv('1h'), 5 * H + 1)).toHaveLength(5); expect(cut(b, iv('1h'), 99 * H)).toBe(b) })
})

describe('saving and sharing', () => {
  const l = () => ({ ...newLayout('Test', [newCell('SIM:ORBIT', '1h', [inst('rsi', { len: 7 })]), newCell('SIM:MESA', '5m')], '2h'), drawings: [{ id: 'd', tool: 'trend', pts: [{ t: 1, p: 2 }, { t: 3, p: 4 }], symbol: 'SIM:ORBIT', cell: 'x', pane: 'main', style: { color: '#fff', width: 1, dash: 0 as const, fill: false } }] })
  it('round-trips a layout through a link', () => { const a = l(), b = decodeLayout(encodeLayout(a))!; expect(b.cells).toEqual(a.cells); expect(b.drawings).toEqual(a.drawings); expect(b.id).not.toBe(a.id) })
  it('rejects damaged links', () => { expect(decodeLayout('nonsense')).toBeNull(); expect(decodeLayout(encodeLayout(l()).slice(0, 40))).toBeNull() })
  it('drops unknown indicators and repairs the grid', () => { const r = cleanLayout({ grid: '4', cells: [{ symbol: 'SIM:ORBIT', interval: '1h', inds: [{ id: 'nope' }, { id: 'rsi', params: { len: 9 } }] }] })!; expect(r.cells).toHaveLength(4); expect(r.cells[0].inds.map(i => i.id)).toEqual(['rsi']); expect(r.cells[0].inds[0].params.len).toBe(9) })
  it('starts cleanly from broken storage', () => { for (const s of ['{', '[]', 'null', '{"layouts":"x"}', '{"layouts":[{}],"cur":5,"lists":[]}']) { const r = restore(s); expect(r.layouts.length).toBeGreaterThan(0); expect(r.layouts.some(x => x.id === r.cur)).toBe(true); expect(r.lists.length).toBeGreaterThan(0) } })
  it('keeps a chart usable when its settings make no sense', () => {
    const bad = { symbol: 'BINANCE:BTCUSDT', interval: 'zz', type: 'nope', mode: 5, box: 1e-9, compares: [null, {}, { symbol: 5 }, { symbol: 'SIM:MESA', color: 'url(//evil.test/x)' }], inds: [{ id: 'rsi', tf: 'zz', params: { len: 1e9 }, style: { rsi: { color: 'url(//evil.test)', width: 1e9 } } }] }
    const r = cleanLayout({ cells: [bad], drawings: [{ tool: 'trend', symbol: 'SIM:MESA', pts: [null] }, { tool: 'nope', symbol: 'S', pts: [{ t: 1, p: 1 }] }, null] })!, c = r.cells[0]
    expect(c).toMatchObject({ symbol: 'STOCK:AAPL', interval: '1D', type: 'candles', mode: 'linear', box: 0.1, compares: [{ symbol: 'SIM:MESA', color: '#e76624' }] })
    expect(c.inds[0].tf).toBeUndefined(); expect(c.inds[0].params.len).toBeLessThan(1e4); expect(JSON.stringify(r)).not.toContain('evil'); expect(r.drawings).toEqual([])
    expect(cleanLayout({ cells: [{ symbol: 'SIM:MESA', inds: Array(500).fill({ id: 'rsi' }) }] })!.cells[0].inds).toHaveLength(200)
  })
  it('drops drawings that cannot be drawn, and keeps long notes and wide lines', () => {
    const d = (tool: string, ts: number[], style = {}) => ({ tool, symbol: 'S', pts: ts.map(t => ({ t, p: 1 })), style }), T = 17e11
    const r = cleanLayout({ cells: [{ symbol: 'SIM:MESA' }], drawings: [d('trend', [T]), d('hline', [1e17]), d('cycles', [-1e18, -1e18 + 4e8]), d('long', [T]), d('trend', [T, T + 1]), d('path', [T, T, T]), d('long', [T, T, T]), d('text', [T], { text: 'x'.repeat(5000) }), d('highlighter', [T, T], { width: 14 })] })!
    expect(r.drawings.map(x => x.tool)).toEqual(['trend', 'path', 'long', 'text', 'highlighter']); expect(r.drawings[3].style.text).toHaveLength(5000); expect(r.drawings[4].style.width).toBe(14)
  })
  it('gives charts of a source that is gone a stock each', () => {
    const r = cleanLayout({ grid: '4', cells: ['OLD:A', 'OLD:B', 'STOCK:KO', 'OLD:A'].map(symbol => ({ symbol })) })!.cells.map(c => c.symbol); expect(r).toEqual(['STOCK:AAPL', 'STOCK:MSFT', 'STOCK:KO', 'STOCK:AAPL'])
    expect(restore(JSON.stringify({ lists: [{ id: 'a', name: 'A', symbols: ['OLD:A'] }, { id: 'b', name: 'B', symbols: [] }] })).lists.map(l => l.symbols.length > 0)).toEqual([true, false])
    expect(() => restore('{"settings":{"proxy":{"toString":null,"valueOf":null}}}')).not.toThrow()
  })
  it('keeps every valid part of a saved state, and nothing else', () => {
    const S = restore(null), saved = { ...S, layouts: [newLayout('Mine', [newCell('STOCK:TSLA', '4h')])], alerts: [null, { symbols: ['STOCK:AAPL'], conds: [{ k: 'cmp', a: { k: 'price', f: 'close' }, op: '>', b: { k: 'num', v: 5 } }], webhook: 'javascript:alert(1)' }, { symbols: ['STOCK:AAPL'], conds: [{ k: 'cmp', a: null }] }], lists: [{ id: 'a', name: 'A', symbols: ['KRAKEN:BTCUSD', 'STOCK:MSFT', 7] }], settings: { ...S.settings, up: 'url(//evil.test)', tz: 'Mars/Base', proxy: 'ftp://x' } }
    const r = restore(JSON.stringify(saved))
    expect(r.layouts.map(l => [l.name, l.cells[0].symbol, l.cells[0].interval])).toEqual([['Mine', 'STOCK:TSLA', '4h']])
    expect(r.alerts).toHaveLength(1); expect(r.alerts[0]).toMatchObject({ webhook: '', interval: '1D', freq: 'once' }); expect(r.lists[0].symbols).toEqual(['STOCK:MSFT'])
    expect(r.settings).toMatchObject({ up: S.settings.up, tz: 'local', proxy: '' })
    for (const k of Object.keys(S)) expect(() => restore(JSON.stringify({ ...saved, [k]: null }))).not.toThrow()
    // A second pass changes nothing, so saving and loading never drifts.
    expect(restore(JSON.stringify(r))).toEqual(r)
  })
  it('accepts colours but no addresses, and only symbols that exist here', () => {
    for (const c of ['#fff', '#26a69a80', 'rgba(1, 2, 3, .5)', 'hsl(10 20% 30% / .5)', 'red']) expect(color(c, 'x')).toBe(c)
    for (const c of ['url(x)', 'rgb(url(x))', '#ggg', 'red;x', 5]) expect(color(c, 'x')).toBe('x')
    expect(symbol('stock:brk-b')).toBe('STOCK:BRK-B'); expect(symbol('STOCK:AAPL / STOCK:MSFT')).toBe('STOCK:AAPL / STOCK:MSFT'); expect(symbol('BINANCE:BTCUSDT')).toBeNull(); expect(symbol(Array(12).fill('STOCK:A').map((x, k) => x + k).join(' + '))).not.toBeNull(); expect(symbol(Array(50).fill('STOCK:A').map((x, k) => x + k).join(' + '))).toBeNull()
    expect(params('rsi', { len: NaN }).len).toBe(14); expect(conds([{ k: 'cmp' }])).toBeNull()
  })
  it('quotes CSV and defuses formulas', () => { expect(csvCell('a,"b"')).toBe('"a,""b"""'); expect(csvCell('=1+1')).toBe("'=1+1"); expect(csvCell(-5)).toBe('-5'); expect(csv([['a', NaN], [1, null]])).toBe('a,\n1,') })
  it('undoes layout edits', () => {
    const S = useStore.getState(), n = layoutOf(S).cells.length
    setGrid('4'); expect(layoutOf(useStore.getState()).cells).toHaveLength(4)
    expect(new Set(layoutOf(useStore.getState()).cells.map(c => c.id)).size).toBe(4)
    useStore.getState().step('undo'); expect(layoutOf(useStore.getState()).cells).toHaveLength(n)
    useStore.getState().step('redo'); expect(layoutOf(useStore.getState()).cells).toHaveLength(4)
  })
  it('has enough named areas for each grid', () => { for (const g of GRIDS) if (g.areas) expect(new Set(g.areas.match(/[a-z]/g)).size).toBe(g.n) })
})

describe('scripts as indicators', () => {
  it('compiles every example', () => { for (const e of EXAMPLES) expect(compile({ id: 'x', ...e }).title).toBe(e.name) })
  it('keeps the last good version when an edit breaks a script, and forgets deleted ones', () => {
    const a = { id: 'z', name: 'A', source: 'indicator("A")\nplot(close)' }
    registerScripts([a]); expect(indicatorById.get('script:z')!.name).toBe('A')
    registerScripts([{ ...a, source: 'indicator("A")\nplot(nope)' }]); expect(indicatorById.has('script:z')).toBe(true)
    registerScripts([]); expect(indicatorById.has('script:z')).toBe(false)
  })
})

describe('screener and heatmap', () => {
  it('scans real-looking bars and applies custom rules', async () => {
    const b = await sim.history('QUARTZ', iv('1h'), { limit: 300 }), r = scan('SIM:QUARTZ', b, H, [])!
    expect(r.rsi).toBeGreaterThan(0); expect(r.rsi).toBeLessThan(100); expect(r.hi).toBeLessThanOrEqual(0); expect(Math.abs(r.rating)).toBeLessThanOrEqual(1); expect(r.hit).toBe(true)
    expect(scan('S', b, H, [{ k: 'cmp', a: { k: 'price', f: 'close' }, op: '<', b: { k: 'num', v: 0 } }])!.hit).toBe(false)
    expect(scan('S', b.slice(0, 20), H, [])).toBeNull()
  })
  it('looks back as far as a rule needs, and leaves out what is too new', async () => {
    const sma = (len: number): Cond[] => [{ k: 'cmp', a: { k: 'price', f: 'close' }, op: '>', b: { k: 'ind', id: 'sma', p: { len }, plot: 'v' } }], top: Cond[] = [{ k: 'cmp', a: { k: 'price', f: 'close' }, op: '>', b: { k: 'ind', id: 'prior', p: { len: 0 }, plot: 'up' } }]
    expect(reach(sma(400))).toBe(400); expect(reach([])).toBe(0); expect(endless(sma(400))).toBe(false); expect(endless(top)).toBe(true)
    // It fell for 600 days and has risen for 100 since: above the averages of 50 and below the one of 400 days.
    const b = Array.from({ length: 700 }, (_, i) => { const c = i < 600 ? 300 - i * 0.4 : 60 + (i - 600) * 0.3; return { t: i * 864e5, o: c, h: c + 1, l: c - 1, c, v: 1000 } })
    expect(scan('X', b, 864e5, sma(50))!.hit).toBe(true); expect(scan('X', b, 864e5, sma(400))!.hit).toBe(false); expect(scan('X', b.slice(-350), 864e5, sma(400))).toBeNull(); expect(scan('X', b.slice(-350), 864e5, sma(50))!.hit).toBe(true)
    // The highest price of the last 100 days is no all-time high.
    expect(scan('X', b, 864e5, top)!.hit).toBe(false); expect(scan('X', b.slice(-99).map((x, i) => ({ ...x, h: x.c, c: x.c + i })), 864e5, top)!.hit).toBe(true)
  })
  it('knows patterns, support and the change over a longer time', () => {
    // It swings between 100 and 110 and has come down to 100.4.
    const b = Array.from({ length: 330 }, (_, i) => { const k = (i + 10) % 40, c = 100.4 + (k < 20 ? k : 40 - k) * 0.5; return { t: i * 864e5, o: c, h: c + 0.4, l: c - 0.4, c, v: 1000 } }), r = scan('X', b.slice(0, 311), 864e5, [], undefined, undefined, 20)!
    expect(r.price).toBe(100.4); expect(r.sup).toBeLessThan(1); expect(r.res).toBeGreaterThan(5); expect(r.over).toBeCloseTo((100.4 / 110.4 - 1) * 100, 6); expect(passes(r, { k: 'sup', op: '<', v: 1 })).toBe(true); expect(passes(r, { k: 'res', op: '<', v: 1 })).toBe(false)
    expect(scan('X', b.slice(0, 311), 864e5, [], undefined, undefined, 2000)!.over).toBeNaN(); expect(scan('X', b.slice(0, 311), 864e5, [])!.over).toBeNaN()
    const q = { ...r, pattern: 'Bull flag', patterns: '|inverse head and shoulders|bull flag|', candle: '', candles: '||' }
    expect([['bull flag'], ['head and shoulders'], ['double top', 'inverse head and shoulders'], []].map(is => passes(q, { k: 'pattern', is }))).toEqual([true, false, true, true]); expect(passes(q, { k: 'candle', is: [] })).toBe(false)
  })
  it('counts the move and the volume of the latest session only', () => {
    // 40 sessions of 7 hourly bars. The last one has traded for 3 hours and its third bar is still running.
    const b = Array.from({ length: 40 }, (_, d) => Array.from({ length: d === 39 ? 3 : 7 }, (_, k) => bar((d * 24 + 14 + k) * H, 100 + d, 101 + d, 99 + d, 100 + d, k === 2 && d === 39 ? 1 : 10))).flat()
    const r = scan('S', b, H, [], undefined, b[b.length - 1].t + H / 4)!
    expect(r.chg).toBeCloseTo((139 / 138 - 1) * 100, 8); expect(r.vol).toBe(21); expect(r.rvol).toBe(1)
    expect(scan('S', b, H, [], { chg: 4, vol: 9, cap: 7, name: 'N' })).toMatchObject({ chg: 4, vol: 9, cap: 7, name: 'N' })
  })
  it('groups boxes under their sector', () => {
    const r = grouped([['a', 30], ['a', 20], ['b', 40], ['b', 10]].map(([g, v], k) => ({ g: g as string, v: v as number, d: k })), 600, 400)
    expect(r.groups).toHaveLength(2); expect(r.cells).toHaveLength(4)
    for (const c of r.cells) { const g = r.groups.find(q => q.d === (c.d < 2 ? 'a' : 'b'))!; expect(c.x).toBeGreaterThanOrEqual(g.x - 1e-6); expect(c.y).toBeGreaterThanOrEqual(g.y + 18 - 1e-6); expect(c.x + c.w).toBeLessThanOrEqual(g.x + g.w + 1e-6); expect(c.y + c.h).toBeLessThanOrEqual(g.y + g.h + 1e-6) }
  })
  it('fills the whole area without overlap', () => {
    const t = treemap([50, 30, 10, 5, 3, 2].map(v => ({ v, d: v })), 600, 400)
    expect(t.reduce((s, b) => s + b.w * b.h, 0)).toBeCloseTo(240000, 3)
    for (const b of t) { expect(b.w * b.h).toBeCloseTo(b.d * 2400, 3); expect(b.x + b.w).toBeLessThanOrEqual(600.001); expect(b.y + b.h).toBeLessThanOrEqual(400.001) }
  })
  it('uses a neutral colour at zero', () => { expect(heat(0, 5, true)).toBe('rgb(52,54,59)'); expect(heat(99, 5, true)).toBe('rgb(18,128,112)') })
})

describe('drawing tools', () => {
  it('produce drawable shapes for any points', () => {
    const P = { x: (t: number) => t, y: (p: number) => 500 - p, t: (x: number) => x, p: (y: number) => 500 - y, i: (t: number) => t / 10, w: 800, top: 0, h: 500, bars: Array.from({ length: 80 }, (_, k) => bar(k * 10, 100, 110, 90, 105)), fmt: String, fmtTime: String, up: '#0f0', down: '#f00', text: '#fff', bg: '#000', bw: 10, ms: 10 }
    for (const t of TOOLS) {
      const n = t.n > 0 ? t.n : 4, base = Array.from({ length: n }, (_, k) => ({ t: 100 + k * 60, p: 100 + (k % 2) * 40 })), pts = t.seed ? t.seed(base[0], P) : base
      const d = { id: 'a', tool: t.id, pts, symbol: 'S', cell: 'c', pane: 'main', style: { color: '#338ced', width: 1, dash: 0 as const, fill: true, text: 'note', ...t.style } }
      const prims = toolById.get(t.id)!.prims(d, P, pts.map(p => ({ x: P.x(p.t), y: P.y(p.p) })))
      expect(prims.length, t.id).toBeGreaterThan(0); expect(JSON.stringify(prims), t.id).not.toMatch(/null/)
    }
  })
})

describe('stock proxy', () => {
  const q = (s: string) => new URLSearchParams(s)
  it('forwards only known paths with clean inputs', () => {
    expect(plan('/api/yahoo/chart', q('symbol=^GSPC&interval=1d&period1=1&period2=2')).url).toContain('/v8/finance/chart/%5EGSPC?')
    for (const s of ['../../x', 'a/b', '', 'A?x=1', 'http://evil']) expect(plan('/api/yahoo/chart', q(`symbol=${encodeURIComponent(s)}&interval=1d&period1=1&period2=2`)).status).toBe(400)
    expect(plan('/api/yahoo/chart', q('symbol=A&interval=2d&period1=1&period2=2')).status).toBe(400)
    expect(plan('/api/other', q('')).status).toBe(404)
  })
  it('tries the second host and explains failures', async () => {
    const seen: string[] = []
    expect(await ask('/x', async (u: string) => { seen.push(u); if (u.includes('query1')) throw new Error('down'); return new Response('{"a":1}') })).toEqual({ status: 200, body: '{"a":1}' }); expect(seen).toHaveLength(2)
    expect((await ask('/x', async () => new Response('{}', { status: 429 }))).status).toBe(429)
  })
  it('serves answers once to many callers and blocks path tricks', async () => {
    let n = 0
    const s = makeServer({ fetcher: async () => { n++; return new Response('{"chart":{}}') } })
    await new Promise<void>(r => s.listen(0, '127.0.0.1', () => r()))
    const base = `http://127.0.0.1:${s.address().port}`
    const now = Math.floor(Date.now() / 1e4) * 10
    const rs = await Promise.all([0, 0, 0].map(() => fetch(`${base}/api/yahoo/chart?symbol=AAPL&interval=1d&period1=60&period2=${now}`)))
    expect(rs.map(r => r.status)).toEqual([200, 200, 200]); expect(n).toBe(1)
    expect((await fetch(`${base}/..%2f..%2fpackage.json`)).status).toBe(403)
    expect((await fetch(`${base}/api/health`)).status).toBe(200)
    expect((await fetch(`${base}/`, { method: 'POST' })).status).toBe(405)
    await new Promise(r => s.close(r))
  })
  it('keeps quotes and lists to what Yahoo accepts', () => {
    expect(plan('/api/yahoo/quotes', q('symbols=AAPL,^GSPC')).url).toContain('symbols=AAPL,%5EGSPC&')
    expect(plan('/api/yahoo/quotes', q(`symbols=${Array(21).fill('A').join(',')}`)).status).toBe(400)
    expect(plan('/api/yahoo/quotes', q('symbols=A,,B')).status).toBe(400)
    expect(plan('/api/yahoo/list', q('id=ms_energy&count=50')).url).toContain('scrIds=ms_energy&count=50')
    expect(plan('/api/yahoo/list', q('id=other')).status).toBe(400); expect(plan('/api/yahoo/list', q('id=ms_energy&count=9999')).status).toBe(400)
  })
  it('works as a Cloudflare Worker for its own page and for allowed sites only', async () => {
    const kept = new Map<string, string>(), later: Promise<unknown>[] = []
    vi.stubGlobal('caches', { default: { match: async (r: Request) => (kept.has(r.url) ? new Response(kept.get(r.url)) : undefined), put: async (r: Request, v: Response) => { kept.set(r.url, await v.text()) } } })
    const up = vi.fn(async (_u: string) => new Response('{"chart":{}}')); vi.stubGlobal('fetch', up)
    const env = { ALLOW: 'https://Someone.github.io/TA-vision/', ASSETS: { fetch: async () => new Response('page') } }, now = Math.floor(Date.now() / 6e4) * 60
    const go = (headers: Record<string, string>, path = `/api/yahoo/chart?symbol=AAPL&interval=1d&period1=60&period2=${now}`) => worker.fetch({ url: `https://app.test${path}`, method: 'GET', headers: new Headers(headers) }, env, { waitUntil: (p: Promise<unknown>) => later.push(p) }) as Promise<Response>
    const a = await go({ origin: 'https://someone.github.io' }); expect(a.status).toBe(200); expect(a.headers.get('access-control-allow-origin')).toBe('https://someone.github.io')
    expect((await go({ 'sec-fetch-site': 'same-origin' })).status).toBe(200)
    expect((await go({ origin: 'https://other.test' })).status).toBe(403); expect((await go({})).status).toBe(403)
    expect(up).toHaveBeenCalledTimes(1); await Promise.all(later); expect(kept.size).toBe(1)
    expect(await (await go({}, '/')).text()).toBe('page')
  })
})
