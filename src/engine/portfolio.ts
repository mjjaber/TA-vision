/** What someone owns: every purchase and sale, what became of it, and how risky the mix is. */
import { falling, growth, payer, spun } from './dividends'
import type { Bar, Events } from './types'

const DAY = 864e5
export interface Deal { id: string; symbol: string; /** shares, negative for a sale */ qty: number; /** paid or received for one share on that day, before any later split */ price: number; /** the day, midnight UTC */ t: number }
export interface Asset { bars: Bar[]; ev: Events; /** its dividends and splits could not be loaded */ lost?: boolean; /** parts of the company that were handed out: day and value for one share. They are in the dividends too */ given?: [number, number][]; /** the prices as if that had not happened */ flat?: Bar[] }
/**
 * After a spin-off nobody has more shares, but something of value was received. So the prices before it are brought back to
 * what they were, and the value on that day counts as paid out. What became of the new shares is not known here.
 */
export function apart(a: Asset): Asset {
  const out = a.ev.split.filter(s => spun(s[1]) && s[0] > (a.bars[0]?.t ?? Infinity)).sort((x, y) => y[0] - x[0])
  if (!out.length) return a
  const given: [number, number][] = []
  let { bars } = a, { div } = a.ev
  for (const s of out) {
    const i = falling(bars, [s])[0]?.[0], [t, r] = s
    if (!i) continue
    given.unshift([t, bars[i - 1].c * (r - 1)])
    bars = bars.map((b, k) => (k < i ? { ...b, o: b.o * r, h: b.h * r, l: b.l * r, c: b.c * r } : b)); div = div.map(d => (d[0] < t ? [d[0], d[1] * r] : d))
  }
  return { ...a, bars, flat: a.bars, given, ev: { div: [...div, ...given].sort((x, y) => x[0] - y[0]), split: a.ev.split.filter(s => !out.includes(s)) } }
}

/** How many shares of today one share of that day has become. */
export function splitsSince(split: Events['split'], t: number): number { let f = 1; for (const [d, r] of split) if (d > t) f *= r; return f }
const inOrder = (deals: Deal[]) => [...deals].sort((a, b) => a.t - b.t || b.qty - a.qty)

export interface Holding {
  symbol: string
  /** shares of today */ qty: number
  /** money still in them, at the average price */ cost: number
  /** gain of what was sold */ real: number
  /** dividends received */ div: number
  /** a year's usual dividends for these shares */ income: number
  /** first purchase */ since: number
  /** more was sold than was there */ over: boolean
}
export function holding(symbol: string, deals: Deal[], { ev, given = [] }: Pick<Asset, 'ev' | 'given'>, now: number): Holding {
  const h: Holding = { symbol, qty: 0, cost: 0, real: 0, div: 0, income: 0, since: 0, over: false }
  let k = 0
  // Who buys on the day itself does not get the dividend any more, and who sells on that day still does.
  const pay = (until: number) => { for (; k < ev.div.length && ev.div[k][0] <= until; k++) h.div += h.qty * ev.div[k][1] }
  for (const d of inOrder(deals)) {
    pay(d.t)
    const f = splitsSince(ev.split, d.t), q = Math.abs(d.qty) * f, p = d.price / f
    if (d.qty > 0) { if (!h.qty) h.since = d.t; h.qty += q; h.cost += q * p; continue }
    const s = Math.min(q, h.qty)
    if (q > h.qty * (1 + 1e-9)) h.over = true
    if (!s) continue
    const part = s / h.qty
    h.real += s * p - h.cost * part; h.cost *= 1 - part; h.qty = part > 1 - 1e-9 ? 0 : h.qty - s
    if (!h.qty) h.cost = 0
  }
  pay(now)
  const y = payer(ev.div.filter(d => !given.includes(d)), now)
  h.income = y && !y.over ? h.qty * (y.year - y.extra) : 0
  return h
}

export interface Past {
  t: number[]
  value: number[]
  /** purchases minus sales up to that day */ put: number[]
  /** what 1 became, whatever was added or taken out later, dividends included */ index: number[]
  /** the same for the market */ market: number[] | null
  /** all purchases, all sales and all dividends */ bought: number; sold: number; paid: number
  /** gain if the same money had gone into the market at the same times, and the same part of it had been sold */ instead: number | null
  /** percent a year on the money, for the time it was in */ rate: number | null
}
/** Day by day since the first purchase. Every symbol in `deals` needs its daily bars. */
export function past(deals: Deal[], of: (symbol: string) => Asset | undefined, market?: Asset | null): Past | null {
  const list = inOrder(deals).filter(d => of(d.symbol)?.bars.length)
  if (!list.length) return null
  const syms = [...new Set(list.map(d => d.symbol))], from = list[0].t, days = new Set<number>()
  for (const s of syms) for (const b of of(s)!.bars) if (b.t >= from) days.add(b.t)
  // Bought today, before the first bar of the day is there.
  if (!days.size) days.add(Math.max(...syms.map(s => of(s)!.bars.at(-1)!.t)))
  const t = [...days].sort((a, b) => a - b), n = t.length, end = t[n - 1]
  const rows = syms.map(s => { const a = of(s)!; let i = a.bars.findIndex(b => b.t >= t[0]); if (i < 0) i = a.bars.length; return { a, i: i - 1, k: 0, qty: 0, deals: list.filter(d => d.symbol === s), j: 0 } })
  for (const r of rows) while (r.k < r.a.ev.div.length && r.a.ev.div[r.k][0] <= r.deals[0].t) r.k++
  const mk = market?.bars.length ? { b: market.bars, v: growth(market.bars, market.ev.div), i: -1, k: 0, units: 0, cash: 0 } : null
  if (mk) { while (mk.k < market!.ev.div.length && market!.ev.div[mk.k][0] <= t[0]) mk.k++ }
  const o: Past = { t, value: [], put: [], index: [], market: mk ? [] : null, bought: 0, sold: 0, paid: 0, instead: null, rate: null }, flows: [number, number][] = []
  let was = 0, put = 0, ix = 1, known = true
  for (let x = 0; x < n; x++) {
    const d = t[x]
    let value = 0, buy = 0, sell = 0, paid = 0, held = 0
    for (const r of rows) {
      const b = r.a.bars, ev = r.a.ev
      while (r.i + 1 < b.length && b[r.i + 1].t <= d) r.i++
      // Dividends of this day belong to those who had the shares before it.
      const pay = (until: number) => { for (; r.k < ev.div.length && ev.div[r.k][0] <= until; r.k++) paid += r.qty * ev.div[r.k][1] }
      held += r.qty * (b[r.i]?.c ?? 0)
      for (; r.j < r.deals.length && (r.deals[r.j].t <= d || x === n - 1); r.j++) {
        const q = r.deals[r.j], f = splitsSince(ev.split, q.t), s = Math.abs(q.qty) * f, p = q.price / f
        pay(q.t)
        if (q.qty > 0) { r.qty += s; buy += s * p } else { const k = Math.min(s, r.qty); r.qty = k > r.qty * (1 - 1e-9) ? 0 : r.qty - k; sell += k * p }
      }
      pay(d)
      value += r.qty * (b[Math.max(0, r.i)]?.c ?? 0)
    }
    // First what was there already, then the difference between the prices of today's deals and the close.
    if (was > 0) ix *= (held + paid) / was
    if (held + buy > 0) ix *= (value + sell) / (held + buy)
    if (buy) flows.push([d, -buy]); if (sell + paid) flows.push([d, sell + paid])
    o.bought += buy; o.sold += sell; o.paid += paid; put += buy - sell
    o.value.push(value); o.put.push(put); o.index.push(ix)
    if (mk) {
      while (mk.i + 1 < mk.b.length && mk.b[mk.i + 1].t <= d) mk.i++
      const c = mk.b[mk.i]?.c, dv = market!.ev.div
      for (; mk.k < dv.length && dv[mk.k][0] <= d; mk.k++) mk.cash += mk.units * dv[mk.k][1]
      if (c) { mk.units += buy / c; if (sell) { const part = Math.min(1, sell / Math.max(sell, held + buy)); mk.cash += mk.units * part * c; mk.units *= 1 - part } } else if (buy) known = false
      o.market!.push(mk.i < 0 ? NaN : mk.v[mk.i])
    }
    was = value
  }
  if (mk && o.market) {
    const s = o.market.find(v => Number.isFinite(v)); if (!s) o.market = null; else o.market = o.market.map(v => v / s)
    if (known && mk.i >= 0) o.instead = mk.units * mk.b[mk.i].c + mk.cash - o.bought
  }
  // For less than a year, a rate for a whole year would only be a guess.
  if (end - t[0] > 360 * DAY) o.rate = rate([...flows, [end, was]], end)
  return o
}
/** Percent a year at which all that was paid in grows to all that came out. */
export function rate(flows: [number, number][], end: number): number | null {
  const f = (r: number) => flows.reduce((s, [t, a]) => s + a * (1 + r) ** ((end - t) / (365.25 * DAY)), 0)
  let a = -0.9999, b = 100
  if (!flows.some(x => x[1] < 0) || !flows.some(x => x[1] > 0) || f(a) * f(b) > 0) return flows.some(x => x[1] > 0) ? null : -100
  for (let k = 0; k < 200; k++) { const m = (a + b) / 2; if (f(a) * f(m) <= 0) b = m; else a = m }
  return a * 100
}

export interface Mix {
  /** days that were looked at */ n: number
  /** size of the moves, percent over a year */ vol: number
  /** percent for 1% of the market */ beta: number | null
  worst: { t: number; v: number }
  /** deepest fall from a high, percent */ fall: number
  /** part of all the ups and downs that comes from each, in percent of the whole */ risk: Map<string, number>
  /** percent of the single moves that cancel each other out */ calm: number
}
/** How today's mix would have moved over the last year. */
export function mix(parts: { symbol: string; value: number; bars: Bar[] }[], market?: Bar[] | null, n = 250): Mix | null {
  const all = parts.reduce((s, p) => s + p.value, 0), own = parts.filter(p => p.value > 0 && p.bars.length > 40)
  if (!own.length || all <= 0) return null
  // The days of the one with the longest history count. Who was not there yet stands still.
  const days = own.reduce((a, p) => (p.bars.length > a.length ? p.bars : a), own[0].bars).slice(-n - 1).map(b => b.t), N = days.length - 1
  const moves = (b: Bar[]) => { const at = new Map(b.map((x, i) => [x.t, i])), r = new Float64Array(N); let last = -1; days.forEach((t, k) => { const i = at.get(t); if (i === undefined) return; if (k && last >= 0) r[k - 1] = b[i].c / b[last].c - 1; else if (k && i > 0) r[k - 1] = b[i].c / b[i - 1].c - 1; last = i }); return r }
  const rs = own.map(p => moves(p.bars)), w = own.map(p => p.value / all), sum = new Float64Array(N)
  rs.forEach((r, k) => { for (let i = 0; i < N; i++) sum[i] += w[k] * r[i] })
  const mean = (a: Float64Array) => a.reduce((s, x) => s + x, 0) / N, cov = (a: Float64Array, b: Float64Array) => { const p = mean(a), q = mean(b); let s = 0; for (let i = 0; i < N; i++) s += (a[i] - p) * (b[i] - q); return s / (N - 1) }
  const v = cov(sum, sum)
  if (!(v > 0)) return null
  let top = 1, now = 1, fall = 0, k = 0
  for (let i = 0; i < N; i++) { now *= 1 + sum[i]; top = Math.max(top, now); fall = Math.min(fall, now / top - 1); if (sum[i] < sum[k]) k = i }
  const m = market?.length ? moves(market) : null, mv = m ? cov(m, m) : 0, single = rs.reduce((s, r, j) => s + w[j] * Math.sqrt(cov(r, r)), 0)
  return { n: N, vol: Math.sqrt(v * 252) * 100, beta: m && mv > 0 && N > 60 ? cov(sum, m) / mv : null, worst: { t: days[k + 1], v: sum[k] * 100 }, fall: fall * 100, risk: new Map(own.map((p, j) => [p.symbol, (w[j] * cov(rs[j], sum) * 100) / v])), calm: single > 0 ? (1 - Math.sqrt(v) / single) * 100 : 0 }
}

/* ------------------------------------------------------------ reading a list */

const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ')
/** A day as people write it, or null. Of 3/4/2024, the month comes first, as in the US, unless it cannot. */
export function dayOf(s: string): number | null {
  const at = (y: number, m: number, d: number) => { const t = Date.UTC(y < 100 ? 2000 + y : y, m - 1, d), x = new Date(t); return x.getUTCMonth() === m - 1 && x.getUTCDate() === d && x.getUTCFullYear() > 1900 ? t : null }
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(s)
  if (m) return at(+m[1], +m[2], +m[3])
  if ((m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(s))) return s.includes('.') || +m[1] > 12 ? at(+m[3], +m[2], +m[1]) : at(+m[3], +m[1], +m[2])
  const w = s.toLowerCase().replace(/(\d)(?:st|nd|rd|th)\b/, '$1').replace(/[,.]/g, ' ').trim()
  if ((m = /^([a-z]{3})[a-z]* (\d{1,2}) +(\d{4})$/.exec(w)) && MONTHS.includes(m[1])) return at(+m[3], MONTHS.indexOf(m[1]) + 1, +m[2])
  if ((m = /^(\d{1,2})[ -]([a-z]{3})[a-z]*(?:-(?=\d\d$)|[ -](?=\d{4}$))(\d{2,4})$/.exec(w)) && MONTHS.includes(m[2])) return at(+m[3], MONTHS.indexOf(m[2]) + 1, +m[1])
  return null
}
export interface Line { ticker: string; qty: number; price: number | null; t: number | null; /** the line itself */ raw: string }
/**
 * Lines such as “AAPL, 10, 150.25, 2023-05-01” or “sold 5 MSFT at 410 on 2024-03-01”, also with a heading as in files of a
 * broker. The first number is the count of shares, the second one the price of a share.
 */
export function readDeals(text: string): { deals: Line[]; bad: string[]; heading?: string } {
  const deals: Line[] = [], bad: string[] = []
  let order: string[] | null = null, heading: string | undefined
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim().replace(/\b([a-z]{3,9} \d{1,2}(?:st|nd|rd|th)?), ?(\d{4})\b/gi, '$1 $2')
    if (!line) continue
    const sep = line.includes('\t') ? '\t' : line.includes(';') ? ';' : line.includes(',') ? ',' : '', cells = sep ? [...line.matchAll(sep === ',' ? /"([^"]*)"|([^,]+)|(?<=,)(?=,|$)|^(?=,)/g : sep === ';' ? /"([^"]*)"|([^;]+)|(?<=;)(?=;|$)|^(?=;)/g : /"([^"]*)"|([^\t]+)|(?<=\t)(?=\t|$)|^(?=\t)/g)].map(m => (m[1] ?? m[2] ?? '').trim()) : line.split(/\s+/)
    const head = cells.map(c => (/^(symbol|ticker|stock|instrument)$/i.test(c) ? 's' : /^(shares|quantity|qty|units|amount of shares|number)$/i.test(c) ? 'q' : /price|cost (?:per|\/)|^paid$/i.test(c) ? 'p' : /date|^day$|^time$/i.test(c) ? 't' : /^(side|type|action|transaction)/i.test(c) ? 'a' : ''))
    if (head.includes('s') && head.includes('q')) { order = head; heading = line; continue }
    const num = (s: string) => { const x = s.replace(/ ?(?:shares?|usd|each)$/i, '').replace(/[$€£\s]/g, '').replace(/,(?=\d{3}(?:\D|$))/g, ''); return /^[-+]?\d*\.?\d+$/.test(x) ? +x : null }
    let ticker = '', qty: number | null = null, price: number | null = null, t: number | null = null, sold = false
    if (order) { const g = (k: string) => cells[order!.indexOf(k)] ?? ''; ticker = g('s'); qty = num(g('q')); price = num(g('p')); t = dayOf(g('t')); sold = /sell|sold/i.test(g('a')) || /^s$/i.test(g('a')) }
    else for (let i = 0; i < cells.length; i++) {
      const c = cells[i], three = cells.slice(i, i + 3).join(' '), d = dayOf(c) ?? (sep ? null : dayOf(three)), v = num(c)
      if (d !== null) { t ??= d; if (dayOf(c) === null) i += 2 } else if (v !== null) { if (qty === null) qty = v; else price ??= v } else if (/^(?:sell|sold|sale)$/i.test(c)) sold = true; else if (!/^(?:[Bb]uy|BUY|[Bb]ought|BOUGHT|shares?|of|at|on|for|@|each|USD)$/.test(c)) { if (!ticker && /^\^?[a-z][a-z0-9.^-]{0,11}$/i.test(c)) ticker = c; else { ticker = ''; break } }
    }
    if (!ticker || !qty || (price !== null && price < 0)) { bad.push(line.slice(0, 120)); continue }
    deals.push({ ticker: ticker.toUpperCase(), qty: sold ? -Math.abs(qty) : qty, price, t, raw: raw.trim() })
  }
  return { deals, bad, ...(heading ? { heading } : {}) }
}
