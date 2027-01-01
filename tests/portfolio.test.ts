import { describe, expect, it } from 'vitest'
import { amount, apart, dayOf, holding, mix, onDay, past, rate, readDeals, splitsSince, type Asset, type Deal } from '../src/engine/portfolio'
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
    const r = 1.25163, b = Array.from({ length: 20 }, (_, i) => { const c = 50 + (i >= 10 ? i - 10 : 0); return { t: D0 + i * DAY, o: c, h: c, l: c, c, v: 1 } }), a = { bars: b, ev: { split: [[D0 + 10 * DAY, r], [D0 + 15 * DAY, 2]] as [number, number][], div: [[D0 + 5 * DAY, 0.5]] as [number, number][] } }, x = apart('STOCK:X', a)
    expect(x.ev.split).toEqual([[D0 + 15 * DAY, 2]]); expect(x.bars[9].c).toBeCloseTo(50 * r); expect(x.bars[10].c).toBe(50); expect(x.given![0].pay[1]).toBeCloseTo(50 * (r - 1)); expect(x.ev.div[0][1]).toBeCloseTo(0.5 * r); expect(x.flat).toBe(b); expect(a.ev.split).toHaveLength(2)
    // Ten shares bought for 125.163 each are twenty today, and the value of both parts is where it was.
    const h = holding('A', [deal(0, 10, 100 * r)], x, D0 + 19 * DAY); expect(h.qty).toBe(20); expect(h.cost).toBeCloseTo(1000); expect(h.div).toBeCloseTo(20 * 0.5 * r); expect(h.got).toBeCloseTo(1000 * (r - 1)); expect(h.real).toBeCloseTo(0)
    const p = past([deal(0, 10, 100 * r)], () => x)!; expect(p.value[9]).toBeCloseTo(1000 * r); expect(p.value[10]).toBeCloseTo(1000); expect(p.index[10]).toBeCloseTo(p.index[9], 9); expect(h.income).toBeLessThan(20)
    const plain = { bars: b, ev: { split: [[D0 + 10 * DAY, 1.5], [D0 + 11 * DAY, 0.487], [D0 + 12 * DAY, 1.01]] as [number, number][], div: [] } }; expect(apart('STOCK:X', plain)).toBe(plain)
  })
  it('knows events that are more than their number', () => {
    const on = (day: string, r: number, more: [number, number][] = []) => { const t = Date.parse(day); return { bars: [-3, -2, -1, 0, 1, 2].map(i => ({ ...mk(0, 100), t: t + i * DAY })), ev: { ...none, split: [[t, r], ...more] as [number, number][] } } }, t = Date.parse('2026-06-29')
    // Two shares became one, and a part of the company was handed out on the same day.
    const h = apart('STOCK:HON', on('2026-06-29', 0.9535)); expect(h.ev.split).toEqual([[t, 0.5]]); expect(h.bars[2].c).toBeCloseTo(190.7); expect(h.given![0].pay[1]).toBeCloseTo(90.7)
    const own = holding('H', [{ id: 'a', symbol: 'H', qty: 100, price: 95.35, t: t - 3 * DAY }], h, t + 2 * DAY); expect(own).toMatchObject({ qty: 50, parts: [t] }); expect(own.qty * 100 + own.got).toBeCloseTo(9535); expect(own.cost).toBeCloseTo(5000)
    // Dividends in new shares of the same company, and a part handed out by a small number.
    expect(apart('STOCK:TSM', on('2004-06-14', 1.14)).ev.split[0][1]).toBe(1.14); expect(apart('STOCK:ITUB', on('2025-12-29', 1.03)).ev.split[0][1]).toBe(1.03); expect(apart('STOCK:ITUB', on('2021-10-04', 1.213)).ev.split).toEqual([])
    expect(apart('STOCK:HON', on('2018-10-01', 1.011)).ev.split).toEqual([]); expect(apart('STOCK:KO', on('2018-10-01', 1.011)).ev.split).toHaveLength(1)
    // A number that the source has changed is no longer the event that is known here.
    expect(apart('STOCK:HON', on('2026-06-29', 0.5)).ev.split).toEqual([[t, 0.5]])
    const v = apart('STOCK:VTR', on('2015-08-18', 1.142)); expect(v.ev.split).toEqual([]); expect(v.bars[0].c).toBeCloseTo(114.2); expect(v.given![0].pay[1]).toBeCloseTo(14.2)
  })
  it('names a sale of too much, but not the last piece of a share', () => {
    const o = (sold: number) => holding('A', [deal(0, 10, 100), deal(1, -sold, 90)], { ev: none }, D0 + 2 * DAY); expect([o(10.02).over, o(10.02).qty, o(10.2).over]).toEqual([false, 0, true])
    // What was received while nothing was held is not named.
    const g: [number, number] = [D0 + 5 * DAY, 3], a = { ev: { ...none, div: [g] }, given: [{ pay: g, part: 0.5 }] }; expect(holding('A', [deal(0, 1, 9), deal(3, -1, 9)], a, D0 + 9 * DAY).parts).toEqual([]); expect(holding('A', [deal(0, 1, 9)], a, D0 + 9 * DAY).parts).toEqual([g[0]])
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
  it('takes the same part out of the market, whatever the price of the sale was', () => {
    const a = asset([100, 120, 150, 180]); for (const price of [120, 110, 140]) expect(past([deal(0, 2, 100), deal(1, -2, price)], () => a, a)!.instead).toBeCloseTo(40)
    expect(past([deal(0, 2, 100), deal(1, -1, 90)], () => a, a)!.instead).toBeCloseTo(120 + 180 - 200)
  })
  it('is not disturbed by a stock without prices yet, or by a dividend right after a day off', () => {
    const late: Asset = { bars: [10, 11].map(i => mk(i, 20)), ev: none }, a = asset([50, 50, 55, 55, 55, 55, 55, 55, 55, 55, 55, 55]), p = past([deal(0, 10, 20, 'L'), deal(1, 1, 50)], s => (s === 'L' ? late : a))!; expect(p.index.at(-1)).toBeCloseTo(255 / 250); expect(p.index.every(x => x > 0.9)).toBe(true)
    // Bars on days 0, 1, 4, 5. The large purchase is on day 2, and a dividend of 10 on day 4.
    const b: Asset = { bars: [[0, 100], [1, 100], [4, 90], [5, 90]].map(([i, c]) => mk(i, c)), ev: { ...none, div: [[D0 + 4 * DAY, 10]] } }; expect(past([deal(0, 1, 100), deal(2, 50, 100)], () => b)!.index.map(x => +x.toFixed(9))).toEqual([1, 1, 1, 1])
  })
  it('compares from the first day of a younger fund, and knows the latest day', () => {
    const a = asset([100, 200, 300, 330]), m: Asset = { bars: [2, 3].map(i => mk(i, 50)), ev: none }, p = past([deal(0, 1, 100)], () => a, m)!; expect(p.market!.slice(2)).toEqual([3, 3]); expect(p.instead).toBeNull(); expect(p.day).toBeCloseTo(30)
    expect(past([deal(0, 1, 100), deal(3, 1, 320)], () => a)!.day).toBeCloseTo(40); expect(past([deal(9, 5, 330)], () => a)!.day).toBe(0)
  })
  it('has no rate for a sale without a purchase', () => { expect(rate([[0, 50], [400 * DAY, 0]], 400 * DAY)).toBeNull(); expect(past([deal(0, -5, 10)], () => asset([10, 11]))).toMatchObject({ bought: 0, sold: 0, rate: null }) })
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
    const r = readDeals('Trade Date,Action,Symbol,Description,Quantity,Price,Commission\n05/01/2023,Buy,AAPL,"APPLE, INC.",10,"1,150.25",0\n06/01/2023,Sell,AAPL,,4,180,\n,,,,,,\nTotal,,,,,,'); expect(r.deals.map(d => [d.ticker, d.qty, d.price, new Date(d.t!).toISOString().slice(0, 10)])).toEqual([['AAPL', 10, 1150.25, '2023-05-01'], ['AAPL', -4, 180, '2023-06-01']]); expect([r.bad, r.aside]).toEqual([[], 1])
    // What this app saves can be read again.
    expect(readDeals('Date,Type,Symbol,Shares,Price\n2023-05-01,Sell,KO,2.5,60').deals).toEqual([{ ticker: 'KO', qty: -2.5, price: 60, t: Date.UTC(2023, 4, 1), raw: '2023-05-01,Sell,KO,2.5,60' }])
  })
  const rows = (x: string) => { const r = readDeals(x); return [...r.deals.map(d => `${d.ticker} ${d.qty} ${d.price} ${d.t === null ? '' : new Date(d.t).toISOString().slice(0, 10)}`), ...r.bad.map(() => 'bad'), ...(r.aside ? [`${r.aside} aside`] : [])] }
  it('understands the files of brokers', () => {
    // Made-up purchases in the layouts of well-known brokers and sites.
    expect(rows('"Activity Date","Process Date","Settle Date","Instrument","Description","Trans Code","Quantity","Price","Amount"\n"6/3/2024","6/3/2024","6/4/2024","AAPL","Apple","Sell","10","$194.00","$1,940.00"\n"5/1/2023","5/1/2023","5/3/2023","AAPL","Apple","Buy","10","$169.00","($1,690.00)"\n"5/18/2023","5/18/2023","5/18/2023","AAPL","Cash Div","CDIV","","","$2.40"')).toEqual(['AAPL -10 194 2024-06-03', 'AAPL 10 169 2023-05-01', '1 aside'])
    expect(rows('"Date","Action","Symbol","Description","Quantity","Price","Fees & Comm","Amount"\n"06/10/2024","Stock Split","NVDA","NVIDIA CORP","90","","",""\n"01/03/2024 as of 01/02/2024","Buy","NVDA","NVIDIA CORP","10","$481.70","","-$4,817.00"\n"02/01/2024","Journaled Shares","NVDA","NVIDIA CORP","5","","",""\n"02/02/2024","Reinvest Dividend","NVDA","NVIDIA CORP","","","","$1.00"\n"02/02/2024","Reinvest Shares","NVDA","NVIDIA CORP","0.01","$100.00","","-$1.00"')).toEqual(['NVDA 10 481.7 2024-01-03', 'NVDA 0.01 100 2024-02-02', 'bad', '2 aside'])
    expect(rows('Run Date,Action,Symbol,Description,Type,Quantity,Price ($),Amount ($)\n05/01/2023,YOU BOUGHT ISHARES TR RUSSELL 2000 ETF (IWM) (Cash),IWM,ISHARES TR RUSSELL 2000 ETF,Cash,10,175.2,-1752\n05/02/2023,YOU SOLD APPLE INC (AAPL) (Cash),AAPL,APPLE INC,Cash,-4,170,680\n05/03/2023,DIVIDEND RECEIVED COCA-COLA CO (KO) (Cash),KO,COCA-COLA CO,Cash,0,,12')).toEqual(['IWM 10 175.2 2023-05-01', 'AAPL -4 170 2023-05-02', '1 aside'])
    expect(rows('Symbol,Current Price,Date,Time,Change,Open,High,Low,Volume,Trade Date,Purchase Price,Quantity,Commission,High Limit,Low Limit,Comment\nAAPL,337.33,2026/12/31,16:00 EST,-2.6,339,341,336,1000,20230501,169.59,10,,,,')).toEqual(['AAPL 10 169.59 2023-05-01'])
    expect(rows('Account,Symbol,Description,Quantity,Last Price,Current Value,Average Cost Basis,Type\nX1,AAPL,APPLE INC,10,$337.33,$3373.30,$168.50,Cash')).toEqual(['AAPL 10 168.5 '])
    expect(rows('Symbol,Date/Time,Quantity,T. Price,C. Price,Proceeds\nAAPL,"2023-05-01, 09:31:00",-10,168.5,169,1685')).toEqual(['AAPL -10 168.5 2023-05-01'])
    expect(rows('Date,Type,Side,Symbol,Quantity,Price\n2023-05-01,Market,Buy,KO,5,60\n2023-05-02,Limit,Sell,KO,2,61')).toEqual(['KO 5 60 2023-05-01', 'KO -2 61 2023-05-02'])
  })
  it('reads all days and prices of a file in one way', () => {
    expect(rows('Symbol,Quantity,Price,Date\nAAPL,10,169,13/05/2023\nAAPL,10,169,01/05/2023')).toEqual(['AAPL 10 169 2023-05-13', 'AAPL 10 169 2023-05-01']); expect(rows('Symbol,Quantity,Price,Date\nAAPL,10,169,05/13/2023\nAAPL,10,169,05/01/2023')).toEqual(['AAPL 10 169 2023-05-13', 'AAPL 10 169 2023-05-01'])
    expect(rows('Date;Type;Symbol;Quantity;Price\n01.05.2023;Buy;AAPL;1.000;150,50\n10.02.2025;Sell;AAPL;4;1.228,00')).toEqual(['AAPL 1000 150.5 2023-05-01', 'AAPL -4 1228 2025-02-10'])
  })
  it('names what is not certain, and never replaces it by a guess', () => {
    const head = 'Date,Symbol,Quantity,Price\n'
    for (const [x, want] of [[`${head}05/01/2023 09:31,AAPL,10,168.50`, ['AAPL 10 168.5 2023-05-01']], [`${head}5/1/2023 9:31:00 a.m.,AAPL,10,168.50`, ['AAPL 10 168.5 2023-05-01']], [`${head}20230501,AAPL,10,168.50`, ['AAPL 10 168.5 2023-05-01']], [`${head}last week,AAPL,10,168.50`, ['bad']], [`${head}2023-05-01,AAPL,10,about 168`, ['bad']], [`${head}2023-05-01,AAPL,10,--`, ['AAPL 10 null 2023-05-01']], [`${head},AAPL,10,168.50`, ['AAPL 10 168.5 ']], [`${head}2023-05-01,AAPL,1,000,168.50`, ['bad']],
      ['AAPL, 1,000, 168.50, 2023-05-01', ['AAPL 1000 168.5 2023-05-01']], ['bought 1,000 KO at 60 on 2023-05-01', ['KO 1000 60 2023-05-01']], ['LLY, 1, 1,050.25, 2026-12-30', ['LLY 1 1050.25 2026-12-30']], ['AAPL,1,000,168.50,2023-05-01', ['bad']], ['AAPL,10,150,2023-05-01', ['AAPL 10 150 2023-05-01']], ['AAPL,1,050', ['bad']], ['BRK/B,10,300,2023-05-01', ['BRK/B 10 300 2023-05-01']]] as [string, string[]][]) expect([x, rows(x)]).toEqual([x, want])
    expect(['1,050', '1,050.25', '150,50', '0,485', '$12.5', '1050,25', '1.050,25', ''].map(amount)).toEqual([1050, 1050.25, 150.5, 0.485, 12.5, 1050.25, NaN, NaN])
  })
  it('knows days', () => { expect(['2023-02-30', '2/30/2023', 'May', '150', 'May 3', '20230501', '2023-05-01T10:00:00Z', '5/1/2023 9:31 AM', '1.5.2023, 10:00'].map(dayOf)).toEqual([null, null, null, null, null, null, ...Array(3).fill(Date.UTC(2023, 4, 1))]) })
})
it('is kept, and a damaged entry is dropped', () => {
  const d = { id: 'a', symbol: 'SIM:MESA', qty: 2, price: 10, t: D0 }; expect(restore(JSON.stringify({ deals: [d, { ...d, qty: 0 }, { ...d, symbol: 'OLD:X' }, { ...d, price: 'x' }, null, 5] })).deals).toEqual([d]); expect(restore('{}').deals).toEqual([])
})

describe('files of brokers', () => {
  it('reads a whole statement once', () => {
    const on = (d: string) => Date.parse(d), short = (r: ReturnType<typeof readDeals>) => r.deals.map(d => [d.ticker, d.qty, d.price, d.t])
    // Sums, the parts of an order, the holdings at the end, and other parts of the statement.
    const ib = `Statement,Header,Field Name,Field Value
Statement,Data,BrokerName,Some Broker
Trades,Header,DataDiscriminator,Asset Category,Currency,Symbol,Date/Time,Quantity,T. Price
Trades,Data,Order,Stocks,USD,KO,"2024-01-03, 11:00:00","1,200",59.98
Trades,Data,Trade,Stocks,USD,KO,"2024-01-03, 11:00:00","1,200",59.98
Trades,Data,ClosedLot,Stocks,USD,KO,"2024-01-03",5,59
Trades,SubTotal,,Stocks,USD,KO,,"1,200",
Trades,Total,,Stocks,USD,,,,
Dividends,Header,Currency,Date,Description,Amount
Dividends,Data,USD,2024-02-01,KO cash dividend,5
Open Positions,Header,DataDiscriminator,Asset Category,Currency,Symbol,Quantity,Cost Price
Open Positions,Data,Summary,Stocks,USD,KO,"1,200",59.98`, a = readDeals(ib)
    expect(short(a)).toEqual([['KO', 1200, 59.98, on('2024-01-03')]]); expect(a).toMatchObject({ bad: [], held: 1, lacks: [] }); expect(a.heading).toMatch(/^Trades/)
    const v = readDeals('Account Number,Investment Name,Symbol,Shares,Share Price,Total Value\n1,COCA COLA,KO,10,70,700\n\nAccount Number,Trade Date,Transaction Type,Symbol,Shares,Share Price\n1,2024-01-03,Buy,KO,10,59.98')
    expect(short(v)).toEqual([['KO', 10, 59.98, on('2024-01-03')]]); expect(v.held).toBe(1)
    // Only holdings: then they count, with what they cost and not with the price of today.
    const h = readDeals('"Symbol","Qty (Quantity)","Price","Day Chng $ (Day Change $)","Cost Basis"\n"AAPL","10","337.33","-$26.00","$1,685.00"\n"Cash & Cash Investments","--","--","$0.00","--"\n"Account Total","--","--","-$26.00","$1,685.00"')
    expect(short(h)).toEqual([['AAPL', 10, 168.5, null]]); expect(h).toMatchObject({ bad: [], lacks: ['day'] })
  })
  it('never takes what it does not know for a purchase', () => {
    const rh = readDeals('"Activity Date","Instrument","Description","Trans Code","Quantity","Price"\n"6/14/2024","AAPL","Apple\nCUSIP: 037833100","Sell","5","$212.49"\n"6/7/2024","AAPL","AAPL 6/21/2024 Call $200.00","BTO","1","$3.15"\n"5/24/2024","TSLA","Option Expiration","OEXP","1S",""')
    expect(rh.deals.map(d => [d.ticker, d.qty])).toEqual([['AAPL', -5]]); expect(rh.bad).toHaveLength(2)
    const de = readDeals('Date;Type;Symbol;Shares;Price\n22.04.2024;Acquisto;AAPL;10;169,00\n14.06.2024;Vendita;AAPL;5;212,40'); expect(de.deals).toEqual([]); expect(de.bad).toHaveLength(2)
    expect(readDeals('Date,Type,Symbol,Shares,Price\n2024-04-22,Cash,AAPL,10,169').deals).toHaveLength(1)
    const et = readDeals('TransactionDate,TransactionType,SecurityType,Symbol,Quantity,Amount,Price\n06/10/24,Stock Split,EQ,NVDA,90,0,0\n02/01/24,Transfer,EQ,MSFT,10,0,0\n01/03/24,Bought,EQ,KO,5,-300,60'); expect(et.deals.map(d => d.ticker)).toEqual(['KO']); expect(et).toMatchObject({ aside: 1 }); expect(et.bad).toHaveLength(1)
    expect(readDeals('Symbol,Shares,Price\nKO,1,0').bad).toHaveLength(1); expect(readDeals('Date,Type,Symbol,Shares,Price\n2023-05-01,Buy,KO,1,0').deals).toHaveLength(1)
    // What was done can stand in the description, and the name of a company can hold “buy”.
    expect(readDeals('DATE,DESCRIPTION,QUANTITY,SYMBOL,PRICE\n06/14/2022,Sold 5 AAPL @ 132.76,5,AAPL,132.76\n06/15/2022,ORDINARY DIVIDEND (AAPL),,AAPL,').deals.map(d => d.qty)).toEqual([-5])
    const bb = readDeals('Run Date,Action,Symbol,Quantity,Price\n04/01/2024,TRANSFERRED FROM BEST BUY CO INC (BBY),BBY,20,\n04/02/2024,YOU SOLD BEST BUY CO INC (BBY),BBY,-5,80'); expect(bb.deals.map(d => d.qty)).toEqual([-5]); expect(bb.bad).toHaveLength(1)
    expect(readDeals('Date,Action,Symbol,Quantity,Average Price\n2024-04-22,BUY_TO_OPEN,AAPL,10,-169').deals[0]).toMatchObject({ qty: 10, price: 169 })
  })
  it('finds the day and the price under other names, and says what is not there', () => {
    const one = (s: string) => { const r = readDeals(s), d = r.deals[0]; return [d?.qty, d?.price, d?.t === null ? null : new Date(d.t).toISOString().slice(0, 10)] }
    expect(one('Symbol,Side,Filled,Price,Avg Price,Placed Time,Filled Time\nKO,Buy,1200,@60,59.98,12/20/2023 10:00:00 EST,01/03/2024 11:00:00 EST')).toEqual([1200, 59.98, '2024-01-03'])
    expect(one('Ticker\tPrice\tShares\tBuy price\tBuy date\nAAPL\t337.33\t10\t168.50\t5/1/2023')).toEqual([10, 168.5, '2023-05-01']); expect(one('Stock\tQty\tBought at\tBought on\nAAPL\t10\t168.50\t5/1/2023')).toEqual([10, 168.5, '2023-05-01'])
    expect(one('AAPL, 10, 168.50, 20230501')).toEqual([10, 168.5, '2023-05-01']); expect(one('"Symbol","DateTime","Quantity","TradePrice","Buy/Sell"\n"AAPL","20240614;100005","5","212.4","SELL"')).toEqual([-5, 212.4, '2024-06-14']); expect(one('Date,Ticker,Type,Quantity,Price per share\n2024-04-22T13:31:00.123456Z,AAPL,BUY - MARKET,10,USD 169')).toEqual([10, 169, '2024-04-22'])
    expect(readDeals('Ticker,Shares,Cost,Date\nAAPL,10,1685,5/1/2023')).toMatchObject({ lacks: ['price'], cost: 'Cost', deals: [{ price: null }] }); expect(readDeals('Ticker,Shares,Price\nAAPL,10,168.5')).toMatchObject({ lacks: ['day'], deals: [{ price: 168.5 }] })
    expect(one('Date,Type,Symbol,Shares,Price\n22.04.2024,Buy,VTI,"12,345","255,12"')).toEqual([12.345, 255.12, '2024-04-22']); expect(one('Date;Type;Symbol;Shares;Price\n22.04.2024;Buy;VTI;12,345;255,125')).toEqual([12.345, 255.125, '2024-04-22'])
  })
  it('adds up the dividends of each year for the shares of that day', () => {
    const at = (s: string) => Date.parse(s), ev = { div: [[at('2022-03-01'), 1], [at('2023-03-01'), 1], [at('2023-09-01'), 1], [at('2025-03-01'), 2]] as [number, number][], split: [] as [number, number][] }
    const h = holding('S:X', [{ id: 'a', symbol: 'S:X', qty: 10, price: 50, t: at('2022-06-01') }, { id: 'b', symbol: 'S:X', qty: 5, price: 50, t: at('2023-06-01') }, { id: 'c', symbol: 'S:X', qty: -15, price: 50, t: at('2024-06-01') }], { ev }, at('2026-01-01'))
    expect(h.years).toEqual({ 2023: 25 }); expect(h.div).toBe(25)
  })
  const brief = (s: string) => { const r = readDeals(s); return [r.deals.map(d => `${d.ticker} ${d.qty} @${d.price}${d.t === null ? '' : ` ${new Date(d.t).toISOString().slice(0, 10)}`}`), r.bad.length, r.aside] }
  it('makes no purchase of dividends to come, splits, options and orders that were called off', () => {
    const head = 'Trades,Header,DataDiscriminator,Asset Category,Currency,Symbol,Date/Time,Quantity,T. Price,C. Price,Code\nTrades,Data,Order,Stocks,USD,KO,"2024-01-03, 11:00:00","1,200",59.98,59.97,O\n'
    expect(brief(`${head}Change in Dividend Accruals,Header,Asset Category,Currency,Symbol,Date,Ex Date,Pay Date,Quantity,Tax,Fee,Gross Rate,Gross Amount,Net Amount,Code\nChange in Dividend Accruals,Data,Stocks,USD,KO,2024-03-13,2024-03-14,2024-04-01,1200,0,0,0.485,582,582,Po`)).toEqual([['KO 1200 @59.98 2024-01-03'], 0, 1])
    expect(brief('DATE,TRANSACTION ID,DESCRIPTION,QUANTITY,SYMBOL,PRICE,AMOUNT\n07/20/2021,1,STOCK SPLIT (NVDA),30,NVDA,,0.00\n01/04/2021,2,Bought 10 NVDA @ 524.54,10,NVDA,524.54,-5245.40\n02/01/2021,3,TRANSFER OF SECURITY OR OPTION IN (MSFT),10,MSFT,,0.00')).toEqual([['NVDA 10 @524.54 2021-01-04'], 1, 1])
    expect(brief('Date,Type,Sub Type,Action,Symbol,Instrument Type,Quantity,Average Price\n2024-06-10T09:00:00+0000,Receive Deliver,Forward Split,BUY_TO_OPEN,NVDA,Equity,100,-120.89\n2024-06-10T09:00:00+0000,Receive Deliver,Forward Split,SELL_TO_CLOSE,NVDA,Equity,10,1208.88\n2024-04-22T09:00:00+0000,Trade,Buy to Open,BUY_TO_OPEN,NVDA,Equity,10,-781.00')).toEqual([['NVDA 10 @781 2024-04-22'], 0, 2])
    expect(brief(',Exec Time,Spread,Side,Qty,Pos Effect,Symbol,Exp,Strike,Type,Price\n,6/7/24 10:00:05,SINGLE,BUY,+1,TO OPEN,AAPL,21 JUN 24,200,CALL,3.15\n,4/22/24 09:31:00,STOCK,BUY,+10,TO OPEN,AAPL,,,STOCK,169.00')).toEqual([['AAPL 10 @169 2024-04-22'], 1, 0])
    const buy = '"04/22/2024","Buy","AAPL","10","$169.00"', off = '"04/23/2024","Cancel Buy","AAPL","10","$169.00"', h = '"Date","Action","Symbol","Quantity","Price"'
    expect(brief([h, off, buy, buy].join('\n'))).toEqual([['AAPL 10 @169 2024-04-22'], 0, 2]); expect(brief([h, off].join('\n'))).toEqual([[], 1, 0])
    expect(brief('Date,Symbol,Side,Quantity,Price,Status\n2024-04-22,AAPL,Buy,10,169.00,Filled\n2024-04-22,TSLA,Buy,10,150.00,Cancelled')).toEqual([['AAPL 10 @169 2024-04-22'], 0, 1])
  })
  it('never reads the columns in the wrong order', () => {
    for (const q of ['# of shares', 'Shares owned', 'Quantity #', 'Total shares']) expect(brief(`Ticker\tBuy price\t${q}\tBuy date\nAAPL\t$168.50\t10\t5/1/2023`)).toEqual([['AAPL 10 @168.5 2023-05-01'], 0, 0])
    expect(brief('Ticker,Buy price,How many,Buy date\nAAPL,168.50,10,5/1/2023')).toEqual([[], 2, 0])
    expect(brief('Name\tTicker\tShares\tPrice\tDate\n\tAAPL\t10\t168.50\t5/1/2023')).toEqual([['AAPL 10 @168.5 2023-05-01'], 0, 0])
    expect(brief('Symbol,Exchange,Shares,Price\nAAPL,NASDAQ,10,168.50')).toEqual([['AAPL 10 @168.5'], 0, 0]); expect(brief('Symbol,Shares,Average cost,Ex-dividend date\nAAPL,10,168.50,2024-05-10')).toEqual([['AAPL 10 @168.5'], 0, 0])
    expect(brief('"Trade Date" ,"Type" ,"Symbol/ CUSIP" ,"Quantity" ,"Price" ,"Amount" ," "\n"06/14/2024" ,"Sale" ,"AAPL" ,"-5" ,"$212.49" ,"$1,062.43" ," "\n"" ,"" ,"" ,"" ,"Total" ,"($627.57)" ," "')).toEqual([['AAPL -5 @212.49 2024-06-14'], 0, 1])
    expect(brief('Date,Type,Symbol,Quantity,Price\n"Jun 14, 2024",Sell,AAPL,(5),212.49')).toEqual([['AAPL -5 @212.49 2024-06-14'], 0, 0]); expect(brief('Date,Action,Symbol,Name,Shares,Price\n2024-01-03,Buy,PSX,Phillips 66,1000,132.50')).toEqual([['PSX 1000 @132.5 2024-01-03'], 0, 0])
  })
  it('reads a purchase and its sale in one row, and a line typed below a file', () => {
    expect(brief('Ticker\tShares\tBuy date\tBuy price\tSell date\tSell price\tProfit\nAAPL\t10\t5/1/2023\t$168.50\t6/14/2024\t$212.49\t$439.90\nKO\t5\t1/3/2024\t$59.98\t\t\t')).toEqual([['AAPL 10 @168.5 2023-05-01', 'AAPL -10 @212.49 2024-06-14', 'KO 5 @59.98 2024-01-03'], 0, 0])
    expect(brief('Symbol,Shares,Sell date,Sell price\nAAPL,10,6/14/2024,212.49')).toEqual([[], 1, 0])
    expect(brief('Symbol,Quantity,Price,Date\nAAPL,10,168.50,2023-05-01\nsold 4 AAPL at 228 on 2025-02-10')).toEqual([['AAPL 10 @168.5 2023-05-01', 'AAPL -4 @228 2025-02-10'], 0, 0])
    expect(brief('AAPL, 10, 168,50, 01.05.2023\n20230501 AAPL 10 168.50\nAAPL x10 @168.50\nKO 100, 60, 1/3/2024\nKO,10,60,50,03.01.2024\nAAPL 10 sold 5')).toEqual([['AAPL 10 @168.5 2023-05-01', 'AAPL 10 @168.5 2023-05-01', 'AAPL 10 @168.5', 'KO 100 @60 2024-01-03'], 2, 0])
  })
  it('turns lots in the shares of today back into those of their day', () => {
    // 481.68 on a day before a split of one into ten is 48.17 in the bars of today.
    const bar = { l: 47.3, h: 49.3 }
    expect(onDay({ qty: 10, price: 481.7 }, bar, 10)).toEqual({ qty: 10, price: 481.7 }); expect(onDay({ qty: 100, price: 48.17 }, bar, 10)).toEqual({ qty: 10, price: 481.7 })
    expect(onDay({ qty: 10, price: 150 }, bar, 10)).toEqual({ qty: 10, price: 150, odd: true }); expect(onDay({ qty: 10, price: 50 }, bar, 1)).toEqual({ qty: 10, price: 50 }); expect(onDay({ qty: 10, price: 5 }, null, 1)).toEqual({ qty: 10, price: 5 })
  })
  it('takes the price of a sale from what it brought, and lists sorted by kind', () => {
    const one = readDeals('Symbol,Quantity,Date Acquired,Date Sold,Cost Basis,Proceeds\nAAPL,10,05/01/2023,06/14/2024,1685.00,2124.90'); expect(one.deals.map(d => [d.qty, d.price])).toEqual([[10, 168.5], [-10, 212.49]]); expect(one.bad).toEqual([])
    expect(readDeals('Ticker,Shares,Avg price,Type\nKO,100,59.98,Dividend\nNVDA,10,48,Growth\nVTI,5,200,ETF').deals.map(d => d.ticker)).toEqual(['KO', 'NVDA', 'VTI']); expect(readDeals('Date,Ticker,Shares,Price,Type\n2024-01-03,KO,100,59.98,Dividend').deals).toEqual([])
    expect(readDeals('Ticker,Count,Price,Date\nAAPL,10,168.50,2023-05-01').deals[0]).toMatchObject({ qty: 10, price: 168.5 })
  })
  it('takes the name of a company where there is no ticker, and headings in other languages', () => {
    const short = (s: string) => readDeals(s).deals.map(d => [d.ticker, d.name, d.qty, d.price, new Date(d.t ?? 0).toISOString().slice(0, 10)])
    expect(short('Datum,Tijd,Product,ISIN,Aantal,Koers,,Waarde\n14-06-2024,16:00,APPLE INC,US0378331005,-5,"212,4000",USD,"1062,00"')).toEqual([['APPLE INC', 'APPLE INC', -5, 212.4, '2024-06-14']])
    expect(short('Datum;Typ;Symbol;Anzahl;Kurs\n22.04.2024;Kauf;AAPL;10;169,00\n14.06.2024;Verkauf;AAPL;5;212,40')).toEqual([['AAPL', undefined, 10, 169, '2024-04-22'], ['AAPL', undefined, -5, 212.4, '2024-06-14']])
    expect(short('Home Depot, 5, 300, 2024-01-03\nApple, 10, 170, 2024-01-03\nKO, 1, 60, 2024-01-03').map(x => x[1])).toEqual(['Home Depot', 'Apple', undefined]); expect(readDeals('Symbol,Name,Shares\nKO,Coca-Cola,1').deals[0]).toMatchObject({ ticker: 'KO' })
    // The same without commas.
    expect(['Home Depot 5 300 2024-01-03', 'sold 5 Bank of America at 30 on May 3, 2023', 'bought 10 shares of Johnson & Johnson at 150 on 3 May 2023', 'AAPL May 3 2023 10 150', 'Verkauf 10 AAPL 150 2024-01-03'].flatMap(short)).toEqual([['HOME DEPOT', 'Home Depot', 5, 300, '2024-01-03'], ['BANK OF AMERICA', 'Bank of America', -5, 30, '2023-05-03'], ['JOHNSON & JOHNSON', 'Johnson & Johnson', 10, 150, '2023-05-03'], ['AAPL', undefined, 10, 150, '2023-05-03'], ['AAPL', undefined, -10, 150, '2024-01-03']])
    // The third of January, unless a day after the 12th says that the month comes first.
    expect(short('Datum;Name;Anzahl;Kurs\n03/01/2024;APPLE INC;1;184,20')[0][4]).toBe('2024-01-03'); expect(short('Date,Product,ISIN,Quantity,Price,\n03-01-2024,APPLE INC,US0378331005,1,184.20,USD')[0][4]).toBe('2024-01-03'); expect(short('Date,Product,ISIN,Quantity,Price,\n01-16-2024,APPLE INC,US0378331005,1,184.20,USD\n03-01-2024,APPLE INC,US0378331005,1,184.20,USD').map(x => x[4])).toEqual(['2024-01-16', '2024-03-01']); expect(short('Date,Symbol,Quantity,Price\n03/01/2024,AAPL,1,184.20')[0][4]).toBe('2024-03-01')
    // A price in euros would count as one in dollars.
    const r = readDeals('Date,Product,Quantity,Price,\n14-06-2024,SAP SE,5,170.20,EUR\n14-06-2024,APPLE INC,5,212.40,USD'); expect(r.deals.map(d => d.ticker)).toEqual(['APPLE INC']); expect(r.money).toEqual(['EUR']); expect(r.bad).toHaveLength(1)
  })
  it('reads the rows that are left as it read the whole file', () => {
    const r = readDeals('Symbol,Quantity,Price,Date\nAAPL,10,172.07,15/05/2023\nBRKB,3,312.40,03/04/2023'); expect(r.deals.map(d => d.t)).toEqual([Date.UTC(2023, 4, 15), Date.UTC(2023, 3, 3)])
    const left = 'Symbol,Quantity,Price,Date\nBRK-B,3,312.40,03/04/2023'; expect(readDeals(left).deals[0].t).toBe(Date.UTC(2023, 2, 4)); expect(readDeals(left, r.way).deals[0].t).toBe(Date.UTC(2023, 3, 3))
    const f = readDeals('Date,Type,Symbol,Quantity,Price\n01/03/2024,Buy,NVDA,10,481.7\n06/10/2024,Distribution,NVDA,90,'); expect(f.bad).toHaveLength(1); expect(readDeals(`${f.heading}\n${f.bad[0]}`, f.way)).toMatchObject({ deals: [], bad: f.bad })
    const long = `2024-05-02,Funds received,${'x'.repeat(200)},1,1`; expect(readDeals(`Date,Action,Symbol,Quantity,Price\n${long}`).bad).toEqual([long])
  })
})
