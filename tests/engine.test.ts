import { describe, expect, it } from 'vitest'
import { aggregate, baseInterval, bucketEnd, bucketStart, iv, parseInterval } from '../src/engine/intervals'
import { Broker, DEFAULT_SETTINGS, monteCarlo, optimize, runRules, runStrategy, STRATEGIES, type BacktestSettings } from '../src/engine/backtest'
import { CondEval, describe as describe_, needs } from '../src/engine/conditions'
import { conds } from '../src/state/clean'
import { heikinAshi, kagi, lineBreak, pointFigure, rangeBars, renko } from '../src/engine/transforms'
import { footprint, volumeProfile } from '../src/engine/profile'
import { candlePatterns, chartPatterns, divergences, fairValueGaps, levels, marketStructure, trendlines } from '../src/engine/auto'
import * as ta from '../src/engine/ta'
import type { Bar } from '../src/engine/types'

const H = 36e5
const mk = (rows: number[][]): Bar[] => rows.map(([o, h, l, c, v = 1], i) => ({ t: i * H, o, h, l, c, v }))
/** Walk through the given swing prices, `leg` bars per move, with small wicks. */
const path = (pts: number[], leg = 10, wick = 0.15): Bar[] => {
  const c: number[] = []
  for (let k = 1; k < pts.length; k++) for (let j = 0; j < leg; j++) c.push(pts[k - 1] + ((pts[k] - pts[k - 1]) * (j + 1)) / leg)
  return c.map((x, i) => { const o = i ? c[i - 1] : pts[0]; return { t: i * H, o, c: x, h: Math.max(o, x) + wick, l: Math.min(o, x) - wick, v: 10 } })
}
const cols = (b: Bar[]) => [ta.from(b, x => x.h), ta.from(b, x => x.l), ta.from(b, x => x.c)] as const

describe('intervals', () => {
  it('parses what people type', () => {
    expect(['5', '90', '60', '4h', 'D', '3d', '15s', '120s', 'W', 'M', '1mo', '24h'].map(x => parseInterval(x)?.key)).toEqual(['5m', '90m', '1h', '4h', '1D', '3D', '15s', '2m', '1W', '1M', '1M', '1D'])
    for (const bad of ['', '0m', 'abc', '5x', '-5', '99999']) expect(parseInterval(bad)).toBeNull()
  })
  it('aligns buckets to calendar boundaries', () => {
    const t = Date.UTC(2024, 4, 15, 13, 47)
    expect(new Date(bucketStart(t, iv('1W'))).toISOString()).toBe('2024-05-13T00:00:00.000Z')
    expect(new Date(bucketStart(t, iv('1M'))).toISOString()).toBe('2024-05-01T00:00:00.000Z')
    expect(new Date(bucketStart(t, iv('3M'))).toISOString()).toBe('2024-04-01T00:00:00.000Z')
    expect(new Date(bucketEnd(t, iv('1M'))).toISOString()).toBe('2024-06-01T00:00:00.000Z')
    expect(new Date(bucketStart(t, iv('7m'))).toISOString()).toBe('2024-05-15T13:46:00.000Z')
    expect(new Date(bucketEnd(Date.UTC(2024, 4, 15, 23, 55), iv('7m'))).toISOString()).toBe('2024-05-16T00:00:00.000Z')
  })
  it('ends bars that start off the clock after their full length', () => {
    const t = Date.UTC(2026, 11, 31, 14, 30)
    expect(bucketEnd(t, iv('1h')) - t).toBe(36e5); expect(bucketEnd(t, iv('4h')) - t).toBe(4 * 36e5); expect(bucketEnd(t, iv('30m')) - t).toBe(18e5)
  })
  it('aggregates without losing volume', () => {
    const b = path([100, 110, 90], 30).map(x => ({ ...x, b: 4 })), a = aggregate(b, iv('4h'))
    expect(a.reduce((s, x) => s + x.v, 0)).toBe(600)
    expect(a.reduce((s, x) => s + x.b!, 0)).toBe(240)
    expect(a[1]).toMatchObject({ o: b[4].o, c: b[7].c, h: Math.max(...b.slice(4, 8).map(x => x.h)) })
  })
  it('anchors stock sessions to the first bar', () => {
    const open = Date.UTC(2024, 4, 15, 13, 30), b = Array.from({ length: 13 }, (_, i) => ({ t: open + i * 30 * 6e4, o: 1, h: 1, l: 1, c: 1, v: 1 }))
    expect(aggregate(b, iv('1h'), true).map(x => (x.t - open) / H)).toEqual([0, 1, 2, 3, 4, 5, 6])
  })
  it('keeps a session whole when it runs past midnight UTC, and starts a new one after each night', () => {
    const days = [0, 1].flatMap(d => Array.from({ length: 8 }, (_, i) => ({ t: Date.UTC(2024, 4, 15 + d, 20) + i * H, o: 1, h: 1, l: 1, c: 1, v: 1 }))), a = aggregate(days, iv('3h'), true)
    expect(a.map(x => [x.t, x.v])).toEqual([0, 24].flatMap(d => [[0, 3], [3, 3], [6, 2]].map(([h, v]) => [Date.UTC(2024, 4, 15, 20) + (d + h) * H, v])))
  })
  it('picks the largest usable native interval', () => {
    const nat = ['1s', '1m', '3m', '5m', '15m', '30m', '1h', '4h', '1D', '1W', '1M']
    expect([['45m', '15m'], ['7m', '1m'], ['10s', '1s'], ['3h', '1h'], ['2W', '1W'], ['3M', '1M'], ['3D', '1D'], ['12h', '4h']].map(([a]) => baseInterval(iv(a), nat)?.key)).toEqual(['15m', '1m', '1s', '1h', '1W', '1M', '1D', '4h'])
  })
})

describe('broker', () => {
  const S: BacktestSettings = { ...DEFAULT_SETTINGS, capital: 1000, sizeMode: 'units', size: 1, commission: 0, slippage: 0 }
  const go = (b: Bar[], s: Partial<BacktestSettings>, f: (k: Broker, i: number) => void) => { const k = new Broker(b, { ...S, ...s }); b.forEach((_, i) => { k.step(i); f(k, i) }); return k.finish(H) }
  const flat = mk([[100, 101, 99, 100], [100, 101, 99, 100], [100, 120, 80, 100], [100, 101, 99, 100]])
  it('assumes the stop fills first when both are inside one bar', () => {
    const r = go(flat, { sl: 10, tp: 10 }, (k, i) => { if (i === 0) k.order('L', 1) })
    expect(r.trades[0]).toMatchObject({ why: 'Stop loss', p2: 90, pnl: -10 })
  })
  it('fills gaps at the open, not at the stop', () => {
    const r = go(mk([[100, 101, 99, 100], [100, 101, 99, 100], [85, 86, 84, 85]]), { sl: 10 }, (k, i) => { if (i === 0) k.order('L', 1) })
    expect(r.trades[0].p2).toBe(85)
  })
  it('charges commission and slippage on both sides', () => {
    const r = go(flat, { commission: 1, slippage: 1 }, (k, i) => { if (i === 0) k.order('L', 1); if (i === 2) k.close() })
    // Buys at 101, sells at 99, pays 1% of each
    expect(r.trades[0].pnl).toBeCloseTo(99 - 101 - 1.01 - 0.99, 9)
    expect(r.stats.net).toBeCloseTo(-4, 9)
  })
  it('profits from shorts and reverses in one step', () => {
    const b = mk([[100, 100, 100, 100], [100, 100, 90, 90], [90, 90, 80, 80], [80, 95, 80, 95], [95, 95, 95, 95]])
    const r = go(b, {}, (k, i) => { if (i === 0) k.order('S', -1); if (i === 2) k.order('L', 1) })
    expect(r.trades.map(t => [t.dir, t.p1, t.p2, t.pnl])).toEqual([[-1, 100, 80, 20], [1, 80, 95, 15]])
    expect(r.trades[1].open).toBe(true)
    expect(r.equity[4]).toBe(1035)
  })
  it('fills limit and stop entries at their price', () => {
    const b = mk([[100, 101, 99, 100], [100, 101, 95, 96], [96, 110, 96, 109]])
    expect(go(b, {}, (k, i) => { if (i === 0) k.order('L', 1, { limit: 97 }) }).trades[0].p1).toBe(97)
    expect(go(b, {}, (k, i) => { if (i === 0) k.order('L', 1, { stop: 105 }) }).trades[0]).toMatchObject({ p1: 105, i1: 2 })
  })
  it('trails from the best price seen on earlier bars', () => {
    const b = mk([[100, 100, 100, 100], [100, 110, 100, 110], [110, 120, 109, 120], [120, 121, 105, 106]])
    const r = go(b, { trail: 10 }, (k, i) => { if (i === 0) k.order('L', 1) })
    expect(r.trades[0]).toMatchObject({ why: 'Trailing stop', p2: 110 })
  })
  it('closes each entry after the bars it may be held', () => {
    const b = mk(Array.from({ length: 12 }, (_, i) => [100 + i, 101 + i, 99 + i, 100.5 + i]))
    const r = go(b, { hold: 3 }, (k, i) => { if (i === 0) k.order('L', 1) })
    expect(r.trades).toHaveLength(1); expect(r.trades[0]).toMatchObject({ i1: 1, p1: 101, i2: 4, p2: 104, why: 'After 3 bars' })
    expect(go(b, { hold: 1 }, (k, i) => { if (i === 0) k.order('S', -1) }).trades[0]).toMatchObject({ dir: -1, i1: 1, i2: 2, why: 'After 1 bar' })
    // The second entry has its own time.
    const two = go(b, { hold: 4, size: 1, pyramiding: 2 }, (k, i) => { if (i === 0) k.order('A', 1); if (i === 2) k.order('B', 1) })
    expect(two.trades.map(t => [t.i1, t.i2])).toEqual([[1, 5], [3, 7]])
    expect(go(b, { hold: 0 }, (k, i) => { if (i === 0) k.order('L', 1) }).trades[0].open).toBe(true)
  })
  it('tests a period after warming up on what came before', () => {
    const bars = path([100, 130, 105, 135, 110, 140, 115, 145], 12), rules = { long: [{ k: 'cmp' as const, a: { k: 'ind' as const, id: 'sma', plot: 'v', p: { len: 3 } }, op: 'xup' as const, b: { k: 'ind' as const, id: 'sma', plot: 'v', p: { len: 20 } } }], exitLong: [{ k: 'cmp' as const, a: { k: 'ind' as const, id: 'sma', plot: 'v', p: { len: 3 } }, op: 'xdn' as const, b: { k: 'ind' as const, id: 'sma', plot: 'v', p: { len: 20 } } }], short: [], exitShort: [] }
    const all = runRules(bars, rules, DEFAULT_SETTINGS, H), late = runRules(bars, rules, DEFAULT_SETTINGS, H, 40), want = all.trades.filter(t => t.i1 > 40)
    expect(want.length).toBeGreaterThan(0); expect(late.trades.map(t => [t.t1, t.t2, t.p1, t.why])).toEqual(want.map(t => [t.t1, t.t2, t.p1, t.why])); expect(late.trades[0].i1).toBe(want[0].i1 - 40)
    expect(late.equity).toHaveLength(bars.length - 40); expect(late.equity[0]).toBe(DEFAULT_SETTINGS.capital); expect(late.stats.buyHoldPct).toBeCloseTo((bars.at(-1)!.c / bars[40].o - 1) * 100, 9)
    expect(runRules(bars, rules, DEFAULT_SETTINGS, H, bars.length).trades).toEqual([])
  })
  it('remembers that a rule held on any or on each of the last bars', () => {
    const b = mk([1, 2, 3, 9, 9, 9, 2, 2, 2, 2].map(c => [c, c, c, c])), e = new CondEval(b, H), c = { k: 'cmp' as const, a: { k: 'price' as const, f: 'close' }, op: '>' as const, b: { k: 'num' as const, v: 5 } }
    expect([...e.run(c)]).toEqual([0, 0, 0, 1, 1, 1, 0, 0, 0, 0]); expect([...e.run({ ...c, past: 3 })]).toEqual([0, 0, 0, 1, 1, 1, 1, 1, 0, 0]); expect([...e.run({ ...c, past: 3, all: true })]).toEqual([0, 0, 0, 0, 0, 1, 0, 0, 0, 0])
    expect(describe_({ ...c, past: 3 })).toBe('Close is above 5, in the last 3 bars'); expect(describe_({ ...c, past: 3, all: true })).toBe('Close is above 5, on each of the last 3 bars')
    expect(conds([{ ...c, past: 3, all: true }, { ...c, past: 'x' }])).toEqual([{ ...c, past: 3, all: true }, c])
  })
  it('finds breaks of resistance on the days before, each judged by what was known then', () => {
    const b = path([100, 110, 101, 110, 102, 110, 101, 118], 10), c = { k: 'signal' as const, id: 'auto_sr', p: {}, sig: 'up' }, last = (n: number, past?: number) => new CondEval(b.slice(0, n), H).run({ ...c, past }).at(-1)
    const day = Array.from({ length: 20 }, (_, k) => 51 + k).find(n => last(n))!; expect(day).toBeGreaterThan(60)
    expect(last(day + 3)).toBe(0); expect(last(day + 3, 3)).toBe(0); expect(last(day + 3, 4)).toBe(1); expect(last(day + 3, 9)).toBe(1)
  })
  it('asks for more bars when an average never quite forgets its start', () => {
    const c = (id: string, p: Record<string, number | string>) => [{ k: 'cmp' as const, a: { k: 'price' as const, f: 'close' }, op: '>' as const, b: { k: 'ind' as const, id, plot: 'v', p } }]
    expect(needs(c('sma', { len: 400 }))).toBe(460); expect(needs(c('ema', { len: 400 }))).toBe(1600); expect(needs(c('madist', { len: 200, type: 'EMA' }))).toBe(800); expect(needs(c('madist', { len: 200, type: 'SMA' }))).toBe(240); expect(needs([])).toBe(0)
    const s = (id: string, past?: number) => [{ k: 'signal' as const, id, p: {}, sig: 'x', past }]; expect(needs(s('auto_rules'))).toBe(0); expect(needs(s('auto_rules', 126))).toBe(426); expect(needs(c('bb', { len: 200, type: 'EMA' }))).toBe(800)
  })
  it('never spends more than equity at 100%', () => {
    const r = go(flat, { sizeMode: 'percent', size: 100, commission: 1 }, (k, i) => { if (i === 0) k.order('L', 1) })
    const t = r.trades[0]
    expect(t.qty * t.p1 * 1.01).toBeCloseTo(1000, 6)
  })
  const up = mk([[100, 100, 100, 100], [100, 101, 99, 100], [100, 112, 100, 111], [111, 124, 110, 123], [123, 124, 90, 92], [92, 93, 91, 92]])
  const part = (t: { qty: number; p2: number; why: string }[]) => t.map(x => [x.qty, x.p2, x.why])
  it('takes each partial target once and leaves the rest running', () => {
    const r = go(up, { size: 10 }, (k, i) => { if (i === 0) k.order('L', 1); k.exit({ id: 'a', from: 'L', pct: 50, limit: 110, stop: 95 }); k.exit({ id: 'b', from: 'L', limit: 120, stop: 95 }) })
    expect(part(r.trades)).toEqual([[5, 110, 'Take profit'], [5, 120, 'Take profit']]); expect(r.stats.net).toBe(150); expect(r.equity[5]).toBe(1150)
    const s = go(up, { size: 10 }, (k, i) => { if (i === 0) k.order('L', 1); k.exit({ id: 'a', qty: 3, limit: 110 }); k.exit({ id: 'b', stop: 95 }) })
    expect(part(s.trades)).toEqual([[3, 110, 'Take profit'], [7, 95, 'Stop loss']])
  })
  it('splits entry fees over partial exits without losing any', () => {
    const r = go(up, { size: 10, commission: 1 }, (k, i) => { if (i === 0) k.order('L', 1); k.exit({ id: 'a', pct: 30, limit: 110 }); if (i === 3) k.close('x', { pct: 50 }); if (i === 4) k.close() })
    expect(r.trades.reduce((t, x) => t + x.pnl, 0)).toBeCloseTo(r.equity[5] - 1000, 8); expect(r.trades.map(t => t.qty)).toEqual([3, 3.5, 3.5])
  })
  it('keeps the exits of an entry that still waits, whatever happens to the others', () => {
    // Opening-range breakout: both entries wait, each with its own exits. L fills, then S turns it around and reaches its target.
    const b = [[100, 101, 99, 100], [100, 106, 99, 105], [104, 104, 94, 95], [95, 96, 84, 86], [86, 110, 86, 108]].map(([o, h, l, c], k) => ({ t: k * 864e5, o, h, l, c, v: 1 }))
    const r = go(b, { size: 1 }, (k, i) => { if (i === 0) { k.order('L', 1, { stop: 105 }); k.order('S', -1, { stop: 95 }); k.exit({ id: 'XL', from: 'L', stop: 80, limit: 130 }); k.exit({ id: 'XS', from: 'S', stop: 105, limit: 85 }) } })
    expect(r.trades.map(t => [t.dir, t.p1, t.p2])).toEqual([[1, 105, 95], [-1, 95, 85]])
    // An exit without a name belongs to whichever entry fills, also the second one.
    const u = go(b, { size: 1 }, (k, i) => { if (i === 0) { k.order('L', 1, { stop: 105 }); k.order('S', -1, { stop: 95 }); k.exit({ id: 'X', profit: 10 }) } }); expect(u.trades.map(t => [t.dir, t.p2])).toEqual([[1, 95], [-1, 85]])
    // A new stop for the open position counts at once, also while an opposite entry waits.
    const q = go(b.slice(0, 2).concat([[104, 109, 104, 108], [108, 108, 103, 104]].map(([o, h, l, c], k) => ({ t: (k + 2) * 864e5, o, h, l, c, v: 1 }))), { size: 1 }, (k, i) => { if (i === 0) k.order('L', 1); if (i >= 1) { k.order('S', -1, { stop: 50 }); k.exit({ id: 'X', stop: i === 1 ? 90 : 106 }) } })
    expect(q.trades[0]).toMatchObject({ p2: 106, why: 'Stop loss' })
  })
  it('measures distances from each entry, and closes at once when a trail has no distance', () => {
    const b = [100, 100, 108, 109, 111, 119, 101].map((p, k, a) => ({ t: k * 864e5, o: a[Math.max(0, k - 1)], h: Math.max(p, a[Math.max(0, k - 1)]), l: Math.min(p, a[Math.max(0, k - 1)]), c: p, v: 1 }))
    const r = go(b, { size: 1, pyramiding: 3 }, (k, i) => { if (i === 0) k.order('A', 1); if (i === 2) k.order('B', 1); if (i >= 2) { k.exit({ id: 'XA', from: 'A', profit: 10 }); k.exit({ id: 'XB', from: 'B', profit: 10 }) } })
    expect(r.trades.map(t => [t.p1, t.p2])).toEqual([[100, 110], [108, 118]])
    const q = go(b, { size: 1 }, (k, i) => { if (i === 0) k.order('A', 1); if (i >= 1) k.exit({ id: 'X', trail: 0, gain: 5 }) }); expect(q.trades[0]).toMatchObject({ p1: 100, p2: 105, why: 'Trailing stop' })
  })
  it('lets a stop-limit entry wait for its stop first', () => {
    const b = [[100, 101, 99, 100], [100, 101, 99, 100], [100, 107, 100, 107], [107, 108, 106.5, 107], [107, 107, 105, 106]].map(([o, h, l, c], k) => ({ t: k * 864e5, o, h, l, c, v: 1 })), at = (limit: number) => { const r = go(b, { size: 1 }, (k, i) => { if (i === 0) k.order('L', 1, { stop: 105, limit }) }); return r.trades.map(t => [t.i1, t.p1]) }
    expect(at(106)).toEqual([[2, 105]]); expect(at(104)).toEqual([[2, 104]]); expect(at(99)).toEqual([])
  })
  it('closes only the named entry', () => {
    const r = go(up, { size: 1, pyramiding: 2 }, (k, i) => { if (i === 0) k.order('A', 1); if (i === 1) k.order('B', 1); if (i === 2) { k.close('x', { from: 'A' }); k.close('y', { from: 'nobody' }) } })
    expect(r.trades.map(t => [t.i1, t.i2, t.open ?? false])).toEqual([[1, 3, false], [2, 5, true]])
  })
  it('nets a plain order against the position instead of turning it around', () => {
    const r = go(up, { size: 5 }, (k, i) => { if (i === 0) k.order('L', 1); if (i === 1) k.order('o', -1, { qty: 2, net: true }); if (i === 2) k.order('p', -1, { qty: 4, net: true }) })
    expect(r.trades.map(t => [t.dir, t.qty, t.i2, t.open ?? false])).toEqual([[1, 2, 2, false], [1, 3, 3, false], [-1, 1, 5, true]])
  })
  it('starts a trail only after price has come far enough', () => {
    const b = mk([[100, 100, 100, 100], [100, 102, 97, 101], [101, 103, 96, 102], [102, 111, 101, 110], [110, 111, 105, 106]]), f = (gain?: number) => go(b, {}, (k, i) => { if (i === 0) k.order('L', 1); k.exit({ id: 'x', trail: 5, gain }) }).trades[0]
    expect(f()).toMatchObject({ i2: 2, p2: 97 }); expect(f(10)).toMatchObject({ i2: 4, p2: 106, why: 'Trailing stop' })
  })
  const wave = path([100, 120, 95, 130, 90, 125, 100, 140, 85, 120, 100], 30)
  it('every built-in strategy trades and its equity equals the sum of its trades', () => {
    for (const d of STRATEGIES) {
      const r = runStrategy(wave, d, Object.fromEntries(d.params.map(p => [p.k, p.def])), { ...DEFAULT_SETTINGS, size: 50 }, H)
      const sum = r.trades.reduce((s, t) => s + t.pnl, 0), open = r.trades.find(t => t.open)
      // The open trade is shown after its exit fee, which equity has not paid yet.
      const fee = open ? (open.qty * open.p2 * DEFAULT_SETTINGS.commission) / 100 : 0
      expect(Math.abs(r.stats.net - (sum + fee)), d.id).toBeLessThan(1e-6)
    }
  })
  it('optimises on one part and reports the untouched rest', async () => {
    const rows = await optimize(wave, STRATEGIES[0], { fast: 5, slow: 20 }, [{ k: 'fast', values: [3, 5] }, { k: 'slow', values: [15, 20, 30] }], DEFAULT_SETTINGS, H)
    expect(rows).toHaveLength(6)
    expect(rows.every(r => r.train.trades + r.test.trades > 0)).toBe(true)
  })
  it('runs no-code rules', () => {
    const e = (len: number) => ({ k: 'ind' as const, id: 'ema', p: { len }, plot: 'v' })
    const r = runRules(wave, { long: [{ k: 'cmp', a: e(5), op: 'xup', b: e(20) }], exitLong: [{ k: 'cmp', a: e(5), op: 'xdn', b: e(20) }], short: [], exitShort: [] }, DEFAULT_SETTINGS, H)
    expect(r.trades.length).toBeGreaterThan(2)
    expect(r.trades.every(t => t.dir === 1)).toBe(true)
  })
  it('monte carlo is repeatable and brackets the median', () => {
    const r = runStrategy(path([100, 120, 95, 130, 90, 125, 100, 140, 85, 120, 100, 130, 95, 125, 90, 120], 20), STRATEGIES[0], { fast: 3, slow: 8 }, DEFAULT_SETTINGS, H), m = monteCarlo(r.trades, DEFAULT_SETTINGS)!
    expect(m).toEqual(monteCarlo(r.trades, DEFAULT_SETTINGS))
    expect(m.p5).toBeLessThanOrEqual(m.p50)
    expect(m.p50).toBeLessThanOrEqual(m.p95)
  })
})

describe('conditions', () => {
  it('evaluates crosses, runs, lines and signals', () => {
    const b = path([100, 110, 90, 110], 20), e = new CondEval(b, H)
    const up = e.run({ k: 'cmp', a: { k: 'price', f: 'close' }, op: 'xup', b: { k: 'num', v: 105.2 } })
    expect(up.reduce((s, x) => s + x, 0)).toBe(2)
    expect(e.run({ k: 'cmp', a: { k: 'price', f: 'close' }, op: 'rise', b: { k: 'num', v: 5 } })[10]).toBe(1)
    expect(e.run({ k: 'cmp', a: { k: 'price', f: 'close' }, op: 'rise', b: { k: 'num', v: 5 } })[22]).toBe(0)
    const line = e.series({ k: 'line', t1: 0, p1: 100, t2: 10 * H, p2: 110 })
    expect(line[20]).toBeCloseTo(120, 9)
  })
})

describe('chart constructions', () => {
  const b = path([100, 112, 97, 120], 24)
  it('heikin ashi keeps the OHLC ordering', () => { for (const x of heikinAshi(b)) { expect(x.h).toBeGreaterThanOrEqual(Math.max(x.o, x.c)); expect(x.l).toBeLessThanOrEqual(Math.min(x.o, x.c)) } })
  it('renko bricks are uniform, contiguous, and reverse by two boxes', () => {
    const r = renko(b, 2)
    expect(r.length).toBeGreaterThan(10)
    r.forEach((x, i) => {
      expect(Math.abs(x.c - x.o)).toBeCloseTo(2, 9)
      if (i) expect(Math.sign(x.c - x.o) === Math.sign(r[i - 1].c - r[i - 1].o) ? x.o : Math.abs(x.o - r[i - 1].c)).toBeCloseTo(Math.sign(x.c - x.o) === Math.sign(r[i - 1].c - r[i - 1].o) ? r[i - 1].c : 2, 9)
    })
    expect(r.reduce((s, x) => s + x.v, 0)).toBeLessThanOrEqual(b.length * 10)
  })
  it('completed range bars all span the range', () => { const r = rangeBars(b, 1.5); for (const x of r.slice(0, -1)) expect(x.h - x.l).toBeCloseTo(1.5, 9) })
  it('line break, kagi and P&F reverse only on real reversals', () => {
    expect(lineBreak(b).some((x, i, a) => i > 0 && Math.sign(x.c - x.o) !== Math.sign(a[i - 1].c - a[i - 1].o))).toBe(true)
    expect(kagi(b, 5)).toHaveLength(3)
    const p = pointFigure(b, 1, 3)
    expect(p.map(x => Math.sign(x.c - x.o))).toEqual([1, -1, 1])
  })
})

describe('profiles', () => {
  const b = path([100, 110, 100], 20).map(x => ({ ...x, b: 7 }))
  it('conserves volume and contains the POC in the value area', () => {
    const p = volumeProfile(b, 0, b.length - 1, 24)!
    expect(p.rows.reduce((s, r) => s + r.up + r.dn, 0)).toBeCloseTo(400, 6)
    expect(p.rows.reduce((s, r) => s + r.up, 0)).toBeCloseTo(280, 6)
    expect(p.poc).toBeGreaterThanOrEqual(p.val)
    expect(p.poc).toBeLessThanOrEqual(p.vah)
  })
  it('footprint totals match the bars it was built from', () => { const f = footprint(b.slice(0, 10), 0.5); expect(f.vol).toBeCloseTo(100, 9); expect(f.delta).toBeCloseTo(40, 9); expect(f.cells.reduce((s, c) => s + c.buy, 0)).toBeCloseTo(70, 9) })
})

describe('automated analysis finds textbook shapes', () => {
  /** A lead-in lets the 14-bar ATR warm up before the shape starts. */
  const lead = (pts: number[]) => [pts[0] - Math.sign(pts[1] - pts[0]) * 30, ...pts]
  const names = (pts: number[], leg = 10) => chartPatterns(...cols(path(lead(pts), leg)), { sens: 2.5 })
  it('head and shoulders with neckline break', () => {
    const p = names([80, 100, 92, 110, 92, 100, 80])
    const q = p.find(x => x.name === 'Head and shoulders')!
    expect(q).toBeTruthy()
    expect(q.bias).toBe(-1)
    expect(['confirmed', 'target']).toContain(q.status)
    expect(q.target!).toBeGreaterThan(70)
    expect(q.target!).toBeLessThan(77)
  })
  it('inverse head and shoulders', () => expect(names([120, 100, 108, 90, 108, 100, 120]).some(x => x.name === 'Inverse head and shoulders' && x.bias === 1)).toBe(true))
  it('double top and double bottom', () => {
    expect(names([70, 110, 98, 110, 85]).some(x => x.name === 'Double top' && x.bias === -1)).toBe(true)
    expect(names([150, 110, 122, 110, 135]).some(x => x.name === 'Double bottom' && x.bias === 1)).toBe(true)
  })
  it('ascending triangle', () => expect(names([80, 110, 92, 110, 99, 110, 104, 125]).some(x => /Ascending triangle|Triple top/.test(x.name))).toBe(true))
  it('nothing in a straight line', () => expect(names([100, 140])).toHaveLength(0))
  it('support and resistance at repeated turning points', () => {
    const b = path([105, 120, 100, 120, 100, 120, 100, 110], 12), lv = levels(...cols(b), ta.from(b, x => x.v))
    expect(lv.some(l => Math.abs(l.p - 120) < 0.6 && l.kind === 'resistance')).toBe(true)
    expect(lv.some(l => Math.abs(l.p - 100) < 0.6 && l.kind === 'support')).toBe(true)
  })
  it('a rising support line through three lows', () => {
    const t = trendlines(...cols(path([100, 115, 105, 120, 110, 125, 115, 124], 12))).filter(x => x.kind === 'support')
    expect(t.some(x => x.touches >= 3 && x.p2 > x.p1 && x.broken === null)).toBe(true)
  })
  it('bearish RSI divergence on a weaker high', () => {
    const c = [...path([80, 84, 82, 100], 8), ...path([100, 130], 12), ...path([130, 118], 12), ...path([118, 131.5], 40), ...path([131.5, 115], 12)].map((b, i) => ({ ...b, t: i * H }))
    const [h, l, cl] = cols(c)
    expect(divergences(h, l, ta.rsi(cl, 14), 'RSI').some(d => d.bias === -1 && !d.hidden)).toBe(true)
  })
  it('break of structure, then change of character', () => {
    const m = marketStructure(path([100, 110, 104, 116, 109, 122, 95], 12), 5)
    expect(m.breaks.some(b => b.type === 'BOS' && b.dir === 1)).toBe(true)
    expect(m.breaks[m.breaks.length - 1]).toMatchObject({ type: 'CHoCH', dir: -1 })
  })
  it('fair value gap and its fill', () => {
    const base = path([100, 101], 20, 0.5), t = base.length
    const add = [[101, 101.4, 100.6, 101.2], [101.2, 106, 101.1, 106], [106, 107, 104, 106.5], [106.5, 107, 106, 106.6]].map(([o, h, l, c], i) => ({ t: (t + i) * H, o, h, l, c, v: 1 }))
    const g = fairValueGaps(...cols([...base, ...add]))
    expect(g).toHaveLength(1)
    expect(g[0]).toMatchObject({ dir: 1, lo: 101.4, hi: 104, filled: null })
  })
  it('engulfing and hammer after a decline', () => {
    const d = path([120, 100], 30, 0.2), n = d.length, l = d[n - 1]
    const eng = [...d, { t: n * H, o: l.c - 0.05, c: l.o + 1.5, h: l.o + 1.6, l: l.c - 0.1, v: 1 }]
    expect(candlePatterns(eng, n).map(x => x.name)).toContain('Bullish engulfing')
    const ham = [...d, { t: n * H, o: l.c, c: l.c + 0.25, h: l.c + 0.27, l: l.c - 1.4, v: 1 }]
    expect(candlePatterns(ham, n).map(x => x.name)).toContain('Hammer')
  })
})
