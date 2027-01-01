import { describe, expect, it } from 'vitest'
import { apart, dayOf, holding, mix, past, rate, readDeals, splitsSince, type Asset, type Deal } from '../src/engine/portfolio'
import { restore } from '../src/state/store'
import type { Bar, Events } from '../src/engine/types'

const DAY = 864e5, D0 = Date.UTC(2024, 0, 1), none: Events = { div: [], split: [] }
const mk = (i: number, c: number): Bar => ({ t: D0 + i * DAY, o: c, h: c, l: c, c, v: 1 })
const asset = (c: number[], ev: Partial<Events> = {}): Asset => ({ bars: c.map((x, i) => mk(i, x)), ev: { ...none, ...ev } })
const deal = (i: number, qty: number, price: number, symbol = 'A'): Deal => ({ id: `${symbol}${i}${qty}`, symbol, qty, price, t: D0 + i * DAY })

describe('a holding', () => {
  it('keeps the average price, and the gain of what was sold', () => {
    const h = holding('A', [deal(0, 10, 100), deal(2, 10, 200), deal(4, -5, 180)], { ev: none }, D0 + 9 * DAY)
    expect(h).toMatchObject({ qty: 15, cost: 2250, real: 5 * (180 - 150), div: 0, over: false }); expect(holding('A', [deal(0, 10, 100), deal(1, -10, 90)], { ev: none }, D0)).toMatchObject({ qty: 0, cost: 0, real: -100 })
    expect(holding('A', [deal(0, 1, 100), deal(1, -3, 90)], { ev: none }, D0)).toMatchObject({ qty: 0, over: true, real: -10 })
  })
  it('counts a part of the company that was handed out as received, not as more shares', () => {
    // 125 before, 100 after 20% of it was handed out. The source divided what came before by 1.25163, and then doubled the shares.
    const r = 1.25163, b = Array.from({ length: 20 }, (_, i) => { const c = 50 + (i >= 10 ? i - 10 : 0); return { t: D0 + i * DAY, o: c, h: c, l: c, c, v: 1 } }), a = { bars: b, ev: { split: [[D0 + 10 * DAY, r], [D0 + 15 * DAY, 2]] as [number, number][], div: [[D0 + 5 * DAY, 0.5]] as [number, number][] } }, x = apart(a)
    expect(x.ev.split).toEqual([[D0 + 15 * DAY, 2]]); expect(x.bars[9].c).toBeCloseTo(50 * r); expect(x.bars[10].c).toBe(50); expect(x.given![0][1]).toBeCloseTo(50 * (r - 1)); expect(x.ev.div[0][1]).toBeCloseTo(0.5 * r); expect(x.flat).toBe(b); expect(a.ev.split).toHaveLength(2)
    // Ten shares bought for 125.163 each are twenty today, and the value of both parts is where it was.
    const h = holding('A', [deal(0, 10, 100 * r)], x, D0 + 19 * DAY); expect(h.qty).toBe(20); expect(h.cost).toBeCloseTo(1000 * r); expect(h.div).toBeCloseTo(20 * (0.5 * r + 50 * (r - 1)))
    const p = past([deal(0, 10, 100 * r)], () => x)!; expect(p.value[9]).toBeCloseTo(1000 * r); expect(p.value[10]).toBeCloseTo(1000); expect(p.index[10]).toBeCloseTo(p.index[9], 9); expect(h.income).toBeLessThan(20)
    const plain = { bars: b, ev: { split: [[D0 + 10 * DAY, 1.5], [D0 + 11 * DAY, 0.487], [D0 + 12 * DAY, 1.01]] as [number, number][], div: [] } }; expect(apart(plain)).toBe(plain)
  })
  it('follows share splits', () => {
    // Ten shares at 1,000 before a split of 4 for 1 are forty at 250. Who buys on the day of the split pays the new price.
    const ev = { ...none, split: [[D0 + 5 * DAY, 4]] as [number, number][] }; expect(splitsSince(ev.split, D0)).toBe(4); expect(splitsSince(ev.split, D0 + 5 * DAY)).toBe(1)
    expect(holding('A', [deal(0, 10, 1000), deal(5, 2, 260), deal(3, -5, 1200)], { ev }, D0 + 9 * DAY)).toMatchObject({ qty: 22, cost: 20 * 250 + 520, real: 1000 })
  })
  it('gets dividends only for shares that were there the day before', () => {
    const ev = { ...none, div: [1, 3, 5, 7].map((i): [number, number] => [D0 + i * DAY, 1]) }
    expect(holding('A', [deal(3, 10, 50), deal(5, -4, 50)], { ev }, D0 + 6 * DAY).div).toBe(10); expect(holding('A', [deal(3, 10, 50), deal(5, -4, 50)], { ev }, D0 + 8 * DAY).div).toBe(16)
  })
})

describe('the past of a portfolio', () => {
  it('is measured without the effect of money that came later', () => {
    const a = asset([100, 110, 121, 121, 133.1]), p = past([deal(0, 1, 100), deal(2, 99, 121)], () => a, a)!
    expect(p.index.map(x => +x.toFixed(6))).toEqual([1, 1.1, 1.21, 1.21, 1.331]); expect(p.value.at(-1)).toBeCloseTo(13310); expect(p.put).toEqual([100, 100, 12079, 12079, 12079]); expect(p.market!.map(x => +x.toFixed(6))).toEqual([1, 1.1, 1.21, 1.21, 1.331])
    // The same stock instead of itself gives the same gain.
    expect(p.instead).toBeCloseTo(13310 - 12079); expect(p.rate).toBeNull()
  })
  it('counts dividends, sales and the price that was really paid', () => {
    const a = asset([100, 100, 90, 90], { div: [[D0 + 2 * DAY, 10]] }), p = past([deal(0, 2, 95), deal(3, -1, 92)], () => a, a)!
    expect(p.index.map(x => +x.toFixed(6))).toEqual([1.052632, 1.052632, 1.052632, 1.064327]); expect(p).toMatchObject({ bought: 190, sold: 92, paid: 20 }); expect(p.value).toEqual([200, 200, 180, 90])
  })
  it('adds up to the same as the holdings', () => {
    let s = 7; const r = () => { s = (s * 16807) % 2147483647; return s / 2147483647 }
    for (let k = 0; k < 40; k++) {
      const m = new Map(['A', 'B', 'C'].map(x => { let c = 50 + 100 * r(); return [x, asset(Array.from({ length: 300 }, () => (c *= 0.97 + 0.0603 * r())), { div: [40, 130, 220].map((i): [number, number] => [D0 + Math.floor(i + 30 * r()) * DAY, +r().toFixed(2)]), split: r() < 0.5 ? [[D0 + Math.floor(300 * r()) * DAY, r() < 0.5 ? 3 : 0.5]] : [] })] as const })), deals: Deal[] = []
      for (let i = 0; i < 12; i++) deals.push(deal(Math.floor(r() * 300), Math.round((r() < 0.3 ? -1 : 1) * (1 + 20 * r())), 20 + 100 * r(), 'ABC'[Math.floor(r() * 3)]))
      const p = past(deals, x => m.get(x), m.get('A'))!, end = D0 + 299 * DAY, h = [...new Set(deals.map(d => d.symbol))].map(x => holding(x, deals.filter(d => d.symbol === x), m.get(x)!, end)), v = h.reduce((q, x) => q + x.qty * m.get(x.symbol)!.bars.at(-1)!.c, 0)
      expect(p.value.at(-1)).toBeCloseTo(v, 4); expect(p.paid).toBeCloseTo(h.reduce((q, x) => q + x.div, 0), 4); expect(v + p.sold + p.paid - p.bought).toBeCloseTo(h.reduce((q, x) => q + x.qty * m.get(x.symbol)!.bars.at(-1)!.c - x.cost + x.real + x.div, 0), 4); expect(p.index.every(x => x > 0 && Number.isFinite(x))).toBe(true)
    }
  })
  it('works for a purchase of today, on a day off, and for a stock that came later', () => {
    const a = asset([100, 101, 102]); expect(past([deal(9, 1, 50)], () => a)).toMatchObject({ value: [102], put: [50], index: [2.04], market: null }); expect(past([], () => a)).toBeNull(); expect(past([deal(0, 1, 1)], () => undefined)).toBeNull()
    const b: Asset = { bars: [0, 1, 4, 5].map(i => mk(i, 10 + i)), ev: none }, p = past([deal(2, 1, 11)], () => b)!; expect(p.t).toEqual([4, 5].map(i => D0 + i * DAY)); expect(p.value).toEqual([14, 15])
  })
  it('has a yearly rate for the money', () => {
    const y = 365.25 * DAY; expect(rate([[0, -100], [y * 2, 121]], y * 2)).toBeCloseTo(10, 6); expect(rate([[0, -100], [y, -100], [y * 2, 231]], y * 2)).toBeCloseTo(10, 6); expect(rate([[0, -100], [y, 50]], y)).toBeCloseTo(-50, 6); expect(rate([[0, -100], [y, 0]], y)).toBe(-100)
  })
})

it('tells where the risk of a mix comes from', () => {
  let s = 11; const r = () => { s = (s * 16807) % 2147483647; return s / 2147483647 - 0.5 }, M = [100], A = [100], B = [100]; for (let i = 1; i < 251; i++) { const m = 0.02 * r(), x = 0.02 * r(); M.push(M[i - 1] * (1 + m)); A.push(A[i - 1] * (1 + 3 * m)); B.push(B[i - 1] * (1 + x)) }
  const b = (c: number[]) => c.map((x, i) => mk(i, x)), m = mix([{ symbol: 'A', value: 50, bars: b(A) }, { symbol: 'B', value: 50, bars: b(B) }], b(M))!
  expect(m.n).toBe(250); expect(m.beta).toBeCloseTo(1.5, 0); expect(m.risk.get('A')! + m.risk.get('B')!).toBeCloseTo(100, 6); expect(m.risk.get('A')).toBeGreaterThan(80); expect(m.calm).toBeGreaterThan(10); expect(m.worst.v).toBeLessThan(-1); expect(m.fall).toBeLessThan(0)
  const one = mix([{ symbol: 'A', value: 5, bars: b(A) }], b(M))!; expect(one.calm).toBeCloseTo(0, 6); expect(one.beta).toBeCloseTo(3, 6); expect(one.risk.get('A')).toBeCloseTo(100, 6); expect(mix([], null)).toBeNull()
})

describe('a list of purchases', () => {
  const one = (x: string) => { const r = readDeals(x); return r.deals[0] ? [r.deals[0].ticker, r.deals[0].qty, r.deals[0].price, r.deals[0].t === null ? null : new Date(r.deals[0].t).toISOString().slice(0, 10)] : r.bad }
  it('is read as people write it', () => {
    for (const [x, want] of [['AAPL, 10, 150.25, 2023-05-01', ['AAPL', 10, 150.25, '2023-05-01']], ['aapl 10 150.25 2023-05-01', ['AAPL', 10, 150.25, '2023-05-01']], ['bought 10 AAPL at $150 on May 3, 2023', ['AAPL', 10, 150, '2023-05-03']], ['sold 5 MSFT at 410 on 3/1/2024', ['MSFT', -5, 410, '2024-03-01']], ['KO\t1,200\t$58.10\t13/02/2024', ['KO', 1200, 58.1, '2024-02-13']], ['BRK-B;2;410;1.3.2024', ['BRK-B', 2, 410, '2024-03-01']], ['ON 10 75', ['ON', 10, 75, null]], ['10 shares of NVDA', ['NVDA', 10, null, null]], ['AAPL 10 May 12 2023', ['AAPL', 10, null, '2023-05-12']], ['AAPL 10 150 12 May 2023', ['AAPL', 10, 150, '2023-05-12']], ['"KO","1,000","58.10","2024-02-13"', ['KO', 1000, 58.1, '2024-02-13']]] as [string, unknown[]][]) expect([x, one(x)]).toEqual([x, want])
    for (const x of ['hello world', 'AAPL', '10 20', 'my apple shares 10']) expect([x, readDeals(x).deals]).toEqual([x, []])
  })
  it('may have a heading', () => {
    const r = readDeals('Trade Date,Action,Symbol,Description,Quantity,Price,Commission\n05/01/2023,Buy,AAPL,"APPLE, INC.",10,"1,150.25",0\n06/01/2023,Sell,AAPL,,4,180,\n,,,,,,\nTotal,,,,,,'); expect(r.deals.map(d => [d.ticker, d.qty, d.price, new Date(d.t!).toISOString().slice(0, 10)])).toEqual([['AAPL', 10, 1150.25, '2023-05-01'], ['AAPL', -4, 180, '2023-06-01']]); expect(r.bad).toHaveLength(2)
    // What this app saves can be read again.
    expect(readDeals('Date,Type,Symbol,Shares,Price\n2023-05-01,Sell,KO,2.5,60').deals).toEqual([{ ticker: 'KO', qty: -2.5, price: 60, t: Date.UTC(2023, 4, 1), raw: '2023-05-01,Sell,KO,2.5,60' }])
  })
  it('knows days', () => { expect(['2023-02-30', '2/30/2023', 'May', '150', 'May 3', '2023-05-01T10:00:00Z'].map(dayOf)).toEqual([null, null, null, null, null, Date.UTC(2023, 4, 1)]) })
})
it('is kept, and a damaged entry is dropped', () => {
  const d = { id: 'a', symbol: 'SIM:MESA', qty: 2, price: 10, t: D0 }; expect(restore(JSON.stringify({ deals: [d, { ...d, qty: 0 }, { ...d, symbol: 'OLD:X' }, { ...d, price: 'x' }, null, 5] })).deals).toEqual([d]); expect(restore('{}').deals).toEqual([])
})
