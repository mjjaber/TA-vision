import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ended, touched, type Look } from '../src/state/alerts'
import { iv } from '../src/engine/intervals'
import type { Bar } from '../src/engine/types'

const MIN = 6e4, H = 36e5, bar = (t: number, o: number, h: number, l: number, c: number): Bar => ({ t, o, h, l, c, v: 1 })
const OPEN = Date.UTC(2026, 11, 30, 14, 30), CLOSE = Date.UTC(2026, 11, 30, 21)

describe('looking at new bars', () => {
  const look: Look = { t: 1, h: 101, l: 99, p: 100 }
  it('counts a level that was touched between two updates', () => {
    expect(touched('xup', 102, [bar(1, 100, 102.6, 99, 100)], look)).toMatchObject({ k: 0, look: { h: 102.6, p: 100 } })
    expect(touched('xdn', 98, [bar(1, 100, 101, 97, 100)], look).k).toBe(0); expect(touched('xup', 102, [bar(1, 100, 101.5, 99, 100)], look).k).toBeNull()
  })
  it('does not count highs that were there before', () => expect(touched('xup', 102, [bar(1, 100, 105, 99, 100.5)], { ...look, h: 105 }).k).toBeNull())
  it('looks at every bar that is new, and at gaps', () => {
    expect(touched('x', 102, [bar(0, 100, 110, 90, 100), bar(1, 100, 101, 99, 100), bar(2, 100, 103, 99, 101), bar(3, 101, 101, 100, 100)], look).k).toBe(2)
    expect(touched('xup', 102, [bar(1, 100, 101, 99, 100), bar(2, 110, 111, 109, 110)], look).k).toBe(1)
  })
  it('ignores guessed highs of formulas', () => expect(touched('xup', 102, [bar(1, 100, 103, 99, 100)], look, true).k).toBeNull())
  it('knows when a bar is over', () => {
    const b = [bar(OPEN, 1, 1, 1, 1), bar(OPEN + H, 1, 1, 1, 1)], i = iv('1h')
    expect(ended(b, 0, i, OPEN + H)).toBe(true); expect(ended(b, 1, i, OPEN + 1.9 * H)).toBe(false); expect(ended(b, 1, i, OPEN + 2 * H)).toBe(true); expect(ended(b, 1, i, OPEN + 2 * H, () => false)).toBe(false)
  })
})

/** The whole alert system against a made-up exchange: prices are a function of time. */
describe('alerts over a day', () => {
  let price: (t: number) => number, down = false, grain = 5000, mods: { a: typeof import('../src/state/alerts'); s: typeof import('../src/state/store') }
  const bars = (ms: number, from: number, to: number) => {
    const out: Bar[] = []
    for (let day = OPEN - 9 * 864e5; day <= to; day += 864e5) {
      const daily = ms >= 864e5
      for (let t = day; t < day + (CLOSE - OPEN); t += ms) {
        if (t > to) break
        // Nobody asked for it, so its prices are not worked out either.
        if (t + ms <= from) { if (daily) break; continue }
        const end = Math.min(t + ms, day + (CLOSE - OPEN), to + 1000), ps: number[] = []
        for (let q = t; q < end; q += grain) ps.push(price(q))
        out.push(bar(daily ? Math.floor(t / 864e5) * 864e5 : t, ps[0], Math.max(...ps), Math.min(...ps), ps.at(-1)!))
        if (daily) break
      }
    }
    return out
  }
  const store = new Map<string, string>()
  async function open() {
    vi.resetModules()
    mods = { s: await import('../src/state/store'), a: await import('../src/state/alerts') }
    mods.a.startAlerts()
  }
  /** Everything of the old page is gone. Only storage stays. */
  async function shut() { mods.s.save(); vi.clearAllTimers() }
  const run = (to: number) => vi.advanceTimersByTimeAsync(Math.max(0, to - Date.now()))
  // Called for every simulated price, so nothing slow here.
  const midnight = Date.UTC(2026, 11, 30), at = (h: number, m = 0, s = 0) => midnight + h * H + m * MIN + s * 1000
  const add = (p: object) => mods.s.useStore.setState(s => ({ alerts: [...s.alerts, { id: 'a1', name: 'A', symbols: ['STOCK:AAPL'], interval: '1D', conds: [{ k: 'cmp', a: { k: 'price', f: 'close' }, op: 'x', b: { k: 'num', v: 102 } }], freq: 'once', active: true, created: Date.now(), expires: null, note: '', webhook: '', sound: false, checked: {}, fired: 0, lastFired: null, ...p } as any] }))
  const log = () => mods.s.useStore.getState().log.map(e => `${new Date(e.t).toISOString().slice(8, 16)}${e.missed ? ' missed' : ''}`)
  const above = { conds: [{ k: 'cmp', a: { k: 'price', f: 'close' }, op: '>', b: { k: 'num', v: 102 } }] }

  beforeEach(() => {
    price = () => 100; down = false; grain = 5000; store.clear()
    vi.useFakeTimers({ now: at(15) })
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) })
    vi.stubGlobal('navigator', {})
    vi.stubGlobal('location', { origin: 'http://t.test', hostname: 't.test', href: 'http://t.test/' })
    vi.stubGlobal('fetch', async (u: string) => {
      if (down) throw new TypeError('offline')
      const q = new URL(u).searchParams, now = Date.now(), k = q.get('interval')!, ms = { '1m': MIN, '5m': 5 * MIN, '15m': 15 * MIN, '60m': H, '1d': 864e5 }[k]!, last = Math.min(now, now < OPEN ? now : Math.floor((now - OPEN) / 864e5) * 864e5 + CLOSE)
      const b = bars(ms, +q.get('period1')! * 1000, last), day = Math.floor(now / 864e5) * 864e5
      return new Response(JSON.stringify({ chart: { result: [{ meta: { symbol: 'AAPL', instrumentType: 'EQUITY', gmtoffset: 0, regularMarketTime: last / 1000, regularMarketPrice: price(last), currentTradingPeriod: { regular: { start: (day + 14.5 * H) / 1000, end: (day + 21 * H) / 1000 } } }, timestamp: b.map(x => x.t / 1000), indicators: { quote: [{ open: b.map(x => x.o), high: b.map(x => x.h), low: b.map(x => x.l), close: b.map(x => x.c), volume: b.map(() => 5) }] } }] } }))
    })
  })
  afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals() })

  it('fires for a spike of five seconds', async () => {
    await open(); add({}); price = t => (t >= at(15, 10, 1) && t < at(15, 10, 7) ? 102.6 : 100); await run(at(15, 12)); expect(log()).toEqual(['30T15:10'])
  })
  it('looks back after the computer slept with the page open', async () => {
    await open(); add({}); await run(at(15, 10)); price = t => (t > at(16) && t < at(17) ? 105 : 100); vi.setSystemTime(at(18)); await run(at(18, 3)); expect(log()).toHaveLength(1)
  })
  it('reports a level passed while the page was closed, once', async () => {
    await open(); add({ freq: 'bar' }); await run(at(15, 10)); await shut(); price = t => (t > at(16) && t < at(17) ? 105 : 100)
    vi.setSystemTime(at(18)); await open(); await run(at(18, 2)); expect(log()).toEqual(['30T16:01 missed']); await shut(); await open(); await run(at(18, 5)); expect(log()).toHaveLength(1)
  })
  it('does not report a live alert again after a reload', async () => {
    await open(); add({ freq: 'bar' }); await run(at(15, 10)); price = t => (t > at(15, 10) ? 103 : 100); await run(at(15, 11)); expect(log()).toHaveLength(1)
    await shut(); await open(); await run(at(15, 12)); expect(log()).toHaveLength(1)
  })
  it('fires a condition once per bar, however often the page is opened', async () => {
    price = () => 103; await open(); add({ ...above, freq: 'bar' }); await run(at(15, 5)); await shut(); await open(); await run(at(15, 20)); expect(log()).toHaveLength(1)
    await shut(); vi.setSystemTime(at(15) + 864e5); await open(); await run(at(15, 5) + 864e5); expect(log()).toHaveLength(2)
  })
  it('fires once for each of several symbols', async () => {
    price = t => (t > at(16) ? 103 : 100); await open(); add({ symbols: ['STOCK:AAPL', 'STOCK:MSFT'] }); await run(at(17)); expect(log()).toHaveLength(2)
    expect(mods.s.useStore.getState().alerts[0]).toMatchObject({ active: false, fired: 2 }); expect([...mods.s.useStore.getState().alerts[0].off!].sort()).toEqual(['STOCK:AAPL', 'STOCK:MSFT'])
    // One is through already: only the other is still watched, also after a reload.
    await shut(); store.clear(); price = t => (t > at(18) ? 103 : 100); await open(); add({ symbols: ['STOCK:AAPL', 'STOCK:MSFT'], off: ['STOCK:AAPL'] }); await run(at(19)); expect(mods.s.useStore.getState().log.map(e => e.symbol)).toEqual(['STOCK:MSFT'])
  })
  it('judges hourly bars when they really end', async () => {
    // Above the level only in the middle of a bar that runs from 14:30 to 15:30.
    price = t => (t > at(14, 50) && t < at(15, 20) ? 103 : 100); await open(); add({ ...above, freq: 'close', interval: '1h', created: at(14, 40) }); await run(at(15, 5)); await shut(); await open(); await run(at(15, 45)); expect(log()).toEqual([])
    // Above it at 16:30, when the page is shut.
    price = t => (t > at(16, 20) && t < at(16, 40) ? 103 : 100); await run(at(16, 10)); await shut(); vi.setSystemTime(at(17)); await open(); await run(at(17, 5)); expect(log()).toEqual(['30T16:30 missed'])
  })
  it('judges a day when it is over, and only once', async () => {
    grain = 10 * MIN
    price = t => (t > at(16) ? 103 : 100); await open(); add({ ...above, freq: 'close' }); await run(at(23, 50)); expect(log()).toEqual([]); await run(at(25, 0)); expect(log()).toEqual(['31T00:00'])
    price = () => 100; await shut(); await open(); await run(at(24 + 16)); expect(log()).toHaveLength(1)
  })
  it('starts to watch when the connection comes back', async () => {
    down = true; await open(); add({}); await run(at(15, 2)); expect(mods.a.alertState(mods.s.useStore.getState().alerts[0])).toBe('error')
    down = false; await run(at(15, 10)); expect(mods.a.alertState(mods.s.useStore.getState().alerts[0])).toBe('live'); price = t => (t > at(15, 30) ? 103 : 100); await run(at(15, 32)); expect(log()).toHaveLength(1)
  })
})

describe('two windows', () => {
  const store = new Map<string, string>()
  const window = async () => { vi.resetModules(); return await import('../src/state/store') }
  const al = (id: string, v = 1) => ({ id, name: id, symbols: ['STOCK:AAPL'], interval: '1D', conds: [{ k: 'cmp', a: { k: 'price', f: 'close' }, op: 'x', b: { k: 'num', v } }], freq: 'once', active: true, created: 1, expires: null, note: '', webhook: '', sound: false, checked: {}, seen: {}, done: {}, fired: 0, lastFired: null }) as any
  beforeEach(() => { store.clear(); vi.useFakeTimers(); vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) }) })
  afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals() })
  it('keep what the other one changed', async () => {
    const a = await window(); a.useStore.setState({ alerts: [al('one'), al('two')] }); a.save(); const b = await window(), raw = () => store.get('ta-vision:v1')!
    // The second window adds an alert, moves another one and changes its chart. The first one, also on screen, hears about it.
    b.useStore.setState(s => ({ alerts: [...s.alerts.map(x => (x.id === 'two' ? al('two', 9) : x)), al('three')] })); b.useStore.getState().setInterval('4h'); b.save(); a.adopt(raw(), false)
    expect(a.useStore.getState().alerts.map(x => x.id)).toEqual(['one', 'two', 'three'])
    // The first one notes how far it has checked, which must not undo anything.
    a.useStore.setState(s => ({ alerts: s.alerts.map(x => ({ ...x, checked: { 'STOCK:AAPL': 5 } })) })); a.save()
    const r = JSON.parse(raw()); expect(r.alerts.map((x: any) => [x.id, x.conds[0].b.v, x.checked['STOCK:AAPL']])).toEqual([['one', 1, 5], ['two', 9, 5], ['three', 1, 5]]); expect(r.layouts[0].cells[0].interval).toBe('4h')
    // Deleting in one window, drawing in the other.
    b.adopt(raw(), false); b.useStore.setState(s => ({ alerts: s.alerts.filter(x => x.id !== 'one') })); b.save(); a.useStore.getState().setting({ theme: 'light' }); a.save()
    const q = JSON.parse(raw()); expect(q.alerts.map((x: any) => x.id)).toEqual(['two', 'three']); expect(q.settings.theme).toBe('light'); expect(q.layouts[0].cells[0].interval).toBe('4h')
  })
  it('a window in the background follows completely', async () => {
    const a = await window(); a.save(); const b = await window(); b.useStore.getState().setSymbol('STOCK:KO'); b.save(); a.adopt(store.get('ta-vision:v1')!, true)
    expect(a.activeCell(a.useStore.getState()).symbol).toBe('STOCK:KO'); a.useStore.getState().setInterval('1h'); a.save(); expect(JSON.parse(store.get('ta-vision:v1')!).layouts[0].cells[0]).toMatchObject({ symbol: 'STOCK:KO', interval: '1h' })
  })
})
