/** What someone owns: every purchase and sale, what became of it, and how risky the mix is. */
import { falling, growth, parted, payer } from './dividends'
import type { Bar, Events } from './types'

const DAY = 864e5
export interface Deal { id: string; symbol: string; /** shares, negative for a sale */ qty: number; /** paid or received for one share on that day, before any later split */ price: number; /** the day, midnight UTC */ t: number }
export interface Asset { bars: Bar[]; ev: Events; /** its dividends and splits could not be loaded */ lost?: boolean; /** parts of the company that were handed out: day and value for one share, which is in the dividends too, and which part of the price it was */ given?: { pay: [number, number]; part: number }[]; /** the prices as if that had not happened */ flat?: Bar[]; /** the dividends of before, for a share without that part */ usual?: Events['div'] }
/**
 * After a spin-off nobody has more shares, but something of value was received. So the prices before it are brought back to
 * what they were, and the value on that day counts as paid out. What became of the new shares is not known here.
 */
export function apart(symbol: string, a: Asset): Asset {
  const given: NonNullable<Asset['given']> = [], split: [number, number][] = []
  let { bars } = a, { div } = a.ev
  for (const x of [...a.ev.split].sort((p, q) => q[0] - p[0])) {
    const [t, r] = x, [s, g] = parted(symbol, x), f = r / s, i = f === 1 && g === 1 ? 0 : falling(bars, [x])[0]?.[0]
    if (s !== 1) split.unshift([t, i || f === 1 ? s : r])
    if (!i) continue
    bars = bars.map((b, k) => (k < i ? { ...b, o: b.o * f, h: b.h * f, l: b.l * f, c: b.c * f } : b)); div = div.map(d => (d[0] < t ? [d[0], d[1] * f] : d))
    if (g > 1) given.unshift({ pay: [t, bars[i - 1].c * (1 - 1 / g)], part: 1 - 1 / g })
  }
  return bars === a.bars ? a : { ...a, bars, flat: a.bars, usual: a.ev.div, given, ev: { div: [...div, ...given.map(x => x.pay)].sort((x, y) => x[0] - y[0]), split } }
}

/** How many shares of today one share of that day has become. */
export function splitsSince(split: Events['split'], t: number): number { let f = 1; for (const [d, r] of split) if (d > t) f *= r; return f }
const inOrder = (deals: Deal[]) => [...deals].sort((a, b) => a.t - b.t || b.qty - a.qty)

export interface Holding {
  symbol: string
  /** shares of today */ qty: number
  /** money still in them, at the average price. The price of a part that was handed out has gone with it */ cost: number
  /** gain of what was sold or handed out */ real: number
  /** dividends received */ div: number
  /** the same for each year */ years: Record<number, number>
  /** value of the parts of the company received, on the day itself */ got: number
  /** a year's usual dividends for these shares */ income: number
  /** first purchase */ since: number
  /** more was sold than was there */ over: boolean
  /** days on which parts of the company were received */ parts: number[]
}
export function holding(symbol: string, deals: Deal[], { ev, given = [], usual = ev.div }: Pick<Asset, 'ev' | 'given' | 'usual'>, now: number): Holding {
  const h: Holding = { symbol, qty: 0, cost: 0, real: 0, div: 0, years: {}, got: 0, income: 0, since: 0, over: false, parts: [] }
  let k = 0
  // Who buys on the day itself does not get the dividend any more, and who sells on that day still does.
  const pay = (until: number) => { for (; k < ev.div.length && ev.div[k][0] <= until; k++) {
    const d = ev.div[k], sum = h.qty * d[1], g = given.find(x => x.pay === d)
    if (!g) { h.div += sum; if (sum) { const y = new Date(d[0]).getUTCFullYear(); h.years[y] = (h.years[y] ?? 0) + sum } } else if (h.qty) { h.got += sum; h.parts.push(d[0]); h.real += sum - h.cost * g.part; h.cost *= 1 - g.part }
  } }
  for (const d of inOrder(deals)) {
    pay(d.t)
    const f = splitsSince(ev.split, d.t), q = Math.abs(d.qty) * f, p = d.price / f
    if (d.qty > 0) { if (!h.qty) h.since = d.t; h.qty += q; h.cost += q * p; continue }
    const s = Math.min(q, h.qty)
    // A broker pays out the last piece of a share after an uneven split, so a little too much is no mistake.
    if (q > h.qty * 1.005 + 1e-9) h.over = true
    if (!s) continue
    const part = s / h.qty
    h.real += s * p - h.cost * part; h.cost *= 1 - part; h.qty = part > 1 - 1e-9 ? 0 : h.qty - s
    if (!h.qty) h.cost = 0
  }
  pay(now)
  const y = payer(usual, now)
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
  /** gain of the latest day, without what was already in the price when something was bought */ day: number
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
  const rows = syms.map(s => { const a = of(s)!; let i = a.bars.findIndex(b => b.t >= t[0]); if (i < 0) i = a.bars.length; return { a, i: i - 1, k: 0, qty: 0, /** of these, bought after the last close */ fresh: 0, deals: list.filter(d => d.symbol === s), j: 0 } })
  for (const r of rows) while (r.k < r.a.ev.div.length && r.a.ev.div[r.k][0] <= r.deals[0].t) r.k++
  const mk = market?.bars.length ? { b: market.bars, v: growth(market.bars, market.ev.div), i: -1, k: 0, units: 0, cash: 0 } : null
  if (mk) { while (mk.k < market!.ev.div.length && market!.ev.div[mk.k][0] <= t[0]) mk.k++ }
  const o: Past = { t, value: [], put: [], index: [], market: mk ? [] : null, bought: 0, sold: 0, paid: 0, instead: null, rate: null, day: 0 }, flows: [number, number][] = []
  let was = 0, put = 0, ix = 1, known = true
  for (let x = 0; x < n; x++) {
    const d = t[x]
    let value = 0, buy = 0, sell = 0, paid = 0, held = 0, late = 0, came = 0, went = 0
    for (const r of rows) {
      const b = r.a.bars, ev = r.a.ev
      while (r.i + 1 < b.length && b[r.i + 1].t <= d) r.i++
      // Dividends of this day belong to those who had the shares before it.
      const pay = (until: number) => { for (; r.k < ev.div.length && ev.div[r.k][0] <= until; r.k++) { paid += r.qty * ev.div[r.k][1]; late += r.fresh * ev.div[r.k][1] } }
      // Before its first day, a share counts as much as on that day.
      const c = b[Math.max(0, r.i)]?.c ?? 0
      held += r.qty * c; r.fresh = 0
      for (; r.j < r.deals.length && (r.deals[r.j].t <= d || x === n - 1); r.j++) {
        const q = r.deals[r.j], f = splitsSince(ev.split, q.t), s = Math.abs(q.qty) * f, p = q.price / f
        pay(q.t)
        if (q.qty > 0) { r.qty += s; r.fresh += s; buy += s * p; came += s * c } else { const k = Math.min(s, r.qty); r.qty = k > r.qty * (1 - 1e-9) ? 0 : r.qty - k; r.fresh = Math.min(r.fresh, r.qty); sell += k * p; went += k * c }
      }
      pay(d)
      value += r.qty * c
    }
    // First what was there already, then the difference between the prices of today's deals and the close.
    if (was > 0) ix *= (held + paid - late) / was
    if (held + buy > 0) ix *= (value + sell + late) / (held + buy)
    o.day = value + sell + paid - buy - was
    if (buy) flows.push([d, -buy]); if (sell + paid) flows.push([d, sell + paid])
    o.bought += buy; o.sold += sell; o.paid += paid; put += buy - sell
    o.value.push(value); o.put.push(put); o.index.push(ix)
    if (mk) {
      while (mk.i + 1 < mk.b.length && mk.b[mk.i + 1].t <= d) mk.i++
      const c = mk.b[mk.i]?.c, dv = market!.ev.div
      for (; mk.k < dv.length && dv[mk.k][0] <= d; mk.k++) mk.cash += mk.units * dv[mk.k][1]
      if (c) { mk.units += buy / c; if (sell) { const part = held + came > 0 ? Math.min(1, went / (held + came)) : 1; mk.cash += mk.units * part * c; mk.units *= 1 - part } } else if (buy) known = false
      o.market!.push(mk.i < 0 ? NaN : mk.v[mk.i])
    }
    was = value
  }
  if (mk && o.market) {
    // A fund that is younger than the first purchase starts where the portfolio was on that day.
    const k = o.market.findIndex(v => Number.isFinite(v)), s = o.market[k] / (k > 0 ? o.index[k] : 1); if (k < 0) o.market = null; else o.market = o.market.map(v => v / s)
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
  if (!flows.some(x => x[1] < 0)) return null
  if (!flows.some(x => x[1] > 0) || f(a) * f(b) > 0) return flows.some(x => x[1] > 0) ? null : -100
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

/**
 * What was entered for a day, in the shares of that day. Brokers often list lots with today's number of shares and the first
 * day. Then the price only fits that day if it is counted in today's shares, and both are turned back.
 */
export function onDay(d: { qty: number; price: number }, bar: { l: number; h: number } | null, f: number): { qty: number; price: number; /** it does not fit that day at all */ odd?: true } {
  const fits = (p: number) => !!bar && p >= bar.l * 0.85 && p <= bar.h * 1.15
  if (!bar || fits(d.price / f)) return { qty: d.qty, price: d.price }
  return f !== 1 && fits(d.price) ? { qty: +(d.qty / f).toPrecision(12), price: +(d.price * f).toPrecision(10) } : { qty: d.qty, price: d.price, odd: true }
}

/* ------------------------------------------------------------ reading a list */

const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ')
/** A day as people write it, or null. Of 3/4/2024, the month comes first, as in the US, unless it cannot. A time after it does not matter. */
export function dayOf(text: string): number | null {
  const at = (y: number, m: number, d: number) => { const t = Date.UTC(y < 100 ? 2000 + y : y, m - 1, d), x = new Date(t); return x.getUTCMonth() === m - 1 && x.getUTCDate() === d && x.getUTCFullYear() > 1900 ? t : null }
  const s = text.trim().replace(/(?:[T ]|, ?)\d{1,2}:\d{2}.*$/i, '').replace(/ as of .*$/i, '')
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/.exec(s)
  if (m) return at(+m[1], +m[2], +m[3])
  if ((m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(s))) return s.includes('.') || +m[1] > 12 ? at(+m[3], +m[2], +m[1]) : at(+m[3], +m[1], +m[2])
  const w = s.toLowerCase().replace(/(\d)(?:st|nd|rd|th)\b/, '$1').replace(/[,.]/g, ' ').trim()
  if ((m = /^([a-z]{3})[a-z]* (\d{1,2}) +(\d{4})$/.exec(w)) && MONTHS.includes(m[1])) return at(+m[3], MONTHS.indexOf(m[1]) + 1, +m[2])
  if ((m = /^(\d{1,2})[ -]([a-z]{3})[a-z]*(?:-(?=\d\d$)|[ -](?=\d{4}$))(\d{2,4})$/.exec(w)) && MONTHS.includes(m[2])) return at(+m[3], MONTHS.indexOf(m[2]) + 1, +m[1])
  return null
}
/** A price as typed: “1,050.25” with commas between thousands, or “150,50” as in much of Europe. */
export const amount = (s: string): number => { const x = s.trim().replace(/^[$€£] ?/, ''); return !x ? NaN : +(/^[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?$/.test(x) ? x.replace(/,/g, '') : x.replace(',', '.')) }

/** Headings and words of brokers in Germany, the Netherlands, France and Spain. */
const ABROAD: Record<string, string> = {
  datum: 'date', kaufdatum: 'purchase date', handelsdatum: 'trade date', aankoopdatum: 'purchase date', fecha: 'date', 'date d’achat': 'purchase date', "date d'achat": 'purchase date', anzahl: 'quantity', stück: 'quantity', stückzahl: 'quantity', aantal: 'quantity', quantité: 'quantity', cantidad: 'quantity', 'número': 'quantity',
  kurs: 'price', kaufkurs: 'purchase price', einstandskurs: 'purchase price', ausführungskurs: 'execution price', koers: 'price', cours: 'price', prix: 'price', precio: 'price', typ: 'type', transaktion: 'transaction', produkt: 'product', producto: 'product', produit: 'product', bezeichnung: 'name', wertpapier: 'name', titel: 'name', naam: 'name', nom: 'name', libellé: 'name', währung: 'currency', valuta: 'currency', devise: 'currency', divisa: 'currency',
  kauf: 'buy', gekauft: 'buy', verkauf: 'sell', verkauft: 'sell', koop: 'buy', aankoop: 'buy', verkoop: 'sell', achat: 'buy', vente: 'sell', compra: 'buy', venta: 'sell',
}
const GONE = /^(?:(?:sell|sold|sale|selling|exit|closed?|closing|disposal) ?(?:date|day|on)|(?:date|day) (?:sold|closed|of sale))$/i, GOT = /^(?:(?:sell|sold|sale|selling|exit) price|sold at|(?:sale )?proceeds (?:per|\/) ?share)$/i
/** Columns that only options have, and what they hold for a stock. */
const OPTION = /^(?:strike(?: price)?|(?:put|call) ?(?:\/|or) ?(?:put|call)|option type)$/i, NONE = /^(?:-*|—|0(?:\.0+)?|n\/?a|none|stocks?|shares?|equity)$/i
/** What a column of a broker file holds, and how well its name fits. A price of today or the day of payment is not what was paid. */
function column(name: string): [string, number] {
  const own = name.trim().replace(/\s+/g, ' ').replace(/^(.+?) (?:\(.*\)|[#$])$/, '$1'), c = ABROAD[own.toLowerCase()] ?? own
  if (/^(?:symbol|symbol ?\/ ?cusip|ticker|ticker symbol|stock symbol|stock|instrument)$/i.test(c)) return ['s', /symbol|ticker/i.test(c) ? 2 : 1]
  if (/^(?:shares|quantity|qty\.?|units|(?:amount|number|no\.?|#) (?:of )?shares|(?:total |current )?shares(?: (?:owned|held|bought|purchased|qty|quantity|count))?|number|count|share quantity|quantity of shares|(?:fill(?:ed)?|exec(?:uted)?|order|total) (?:qty\.?|quantity)|filled)$/i.test(c)) return ['q', /^(?:fill|exec)/i.test(c) ? 3 : /^(?:order|total) q/i.test(c) ? 1 : 2]
  if (/^(?:bought|purchased|acquired) at$/i.test(c)) return ['p', 2]
  // One row can have both the purchase and the sale.
  if (GONE.test(c)) return ['gt', 1]
  if (GOT.test(c)) return ['gp', 1]
  if (/^(?:(?:total|sales?|net) )?proceeds$/i.test(c)) return ['gc', 1]
  if (/price|cost (?:per|\/|basis)|average|\bavg\b|unit cost|^paid$/i.test(c) && !/current|\blast\b|market|clos|chang|limit|\bstop\b|\bhigh\b|\blow\b|\btotal\b|value/i.test(c) && !/^cost basis(?! ?(?:per|\/))/i.test(c)) return ['p', /purchase|buy|bought|entry|trade|t\. ?price|average|\bavg\b|unit|cost|paid|fill|exec/i.test(c) ? 2 : 1]
  if (/^(?:total cost(?: basis)?|cost basis(?: total)?)$/i.test(c)) return ['c', 1]
  // An order can be placed weeks before it is filled.
  if (/date|^day$|^(?:(?:placed|placing|fill(?:ed)?|closing|order|exec\w*|trade|activity|transaction) ?)?time$|^(?:trade|activity|transaction) day$|^(?:bought|purchased|acquired)(?: on)?$/i.test(c) && !/settle|expir|process|quote|update|price|\bex\b|ex-|div|\bpay|earn/i.test(c)) return ['t', (/date|day/i.test(c) ? 2 : 1) + (/trade|purchase|acquired|bought|activity|transaction|open|exec|run|fill|closing/i.test(c) ? 2 : 0)]
  if (/^(?:side|action|buy ?\/ ?sell|b ?\/ ?s|direction|operation|order ?side)$/i.test(c)) return ['a', 3]
  if (/^(?:trans(?:action)? ?code|transaction ?type|trade ?type|activity(?: ?type)?)$/i.test(c)) return ['a', 2]
  // Where there is no ticker, the name of the company has to do.
  if (/^(?:product|name|company|security|investment)(?: name)?$/i.test(c)) return ['n', 1]
  if (/^(?:currency|ccy|price currency)$/i.test(c)) return ['u', 1]
  if (/^sub[- ]?type$/i.test(c)) return ['b', 1]
  if (/^(?:order )?status$/i.test(c)) return ['o', 1]
  if (/^(?:description|details)$/i.test(c)) return ['d', 1]
  if (/^(?:data ?discriminator|level ?of ?detail)$/i.test(c)) return ['l', 1]
  return /^(?:type|transaction)$/i.test(c) ? ['a', 1] : ['', 0]
}
/** Words of a typed line that say nothing about the stock. “ON” is one. */
const FILL = /^(?:[Bb]uy|BUY|[Bb]ought|BOUGHT|shares?|of|at|on|for|@|[-–—]|each|USD|)$/
const NAME = /^(?!x\d|(?:buy|bought|sell|sold|sale|kauf|gekauft|verkauf|verkauft|koop|aankoop|verkoop|achat|vente|compra|venta|i|my|have|own|had|shares?|of|at|on|for|each|usd)(?: |$))(?:[a-z][a-z0-9&.'’-]*|&)(?: (?:[a-z][a-z0-9.'’-]*|&))*$/i
const KIND = /\b(?:(buy|bought|purchased?|reinvest\w*)|sell|sold|sale)\b|^(?:(b|bot)|s|sld)$/i
/** Rows that are no purchase and no sale. Dividends and splits are known here anyway. */
const ASIDE = /split|dividend|\bdiv\b|interest|\bfees?\b|\btax|withh|in lieu|deposit|withdraw|\bwire\b|\bach\b|^(?:spl|slip|cdiv|int|cash)$/i, MOVED = /spin|merge|transfer|journal|exchange|acat/i
/** How people sort their own holdings. */
const SORT = /^(?:dividends?|growth|value|income|core|cyclical|defensive|speculative|blue[- ]chips?|(?:long|short)[- ]term|swing|tech\w*)(?: stocks?)?$/i
/** What a column “Type” holds where it tells the kind of account or security, and nothing about buying. */
const PLAIN = /\b(?:cash|margin|stocks?|equit(?:y|ies)|eq|etfs?|funds?|shares?|adrs?|reits?|common|preferred|long|individual|ira|brokerage)\b/i

export interface Line { ticker: string; /** it can be the name of the company, in a column for names or in small letters */ name?: string; qty: number; price: number | null; t: number | null; /** the line has both the purchase and its sale */ trip?: true; /** the line itself */ raw: string }
/** How a file writes its days and numbers, and whether it names purchases. It is learned from all of it, so it is kept for the rows that are left. */
export interface Way { /** the day comes before the month */ swap: boolean; /** a comma before the decimals */ euro: boolean; told: boolean }
export interface Read { deals: Line[]; bad: string[]; /** rows that are no purchase and no sale, such as dividends, splits and cash */ aside: number; /** rows of a list of holdings in a file that has the purchases too */ held: number; heading?: string; /** columns that the heading does not have */ lacks: ('day' | 'price')[]; /** a column that can be the price of one share or of all */ cost?: string; /** rows in these currencies are in `bad`, because the prices here are in dollars */ money: string[]; way: Way }
/**
 * Lines such as “AAPL, 10, 150.25, 2023-05-01” or “sold 5 MSFT at 410 on 2024-03-01”, also with a heading as in files of a
 * broker. The first number is the count of shares, the second one the price of a share. What is not certain is named in `bad`,
 * and never replaced by a guess.
 */
export function readDeals(source: string, was?: Way): Read {
  // A cell in quotes can go over several lines.
  const text = source.replace(/^"[^"\n]*"[ \t]+,.*$/gm, l => l.replace(/"[ \t]+(?=,)/g, '"')).replace(/(?<=^|[,;\t])"[^"]*"(?=[,;\t]|\r?$)/gm, c => c.replace(/\s*\r?\n\s*/g, ' '))
  const rows: { at: number; deal?: Line; bad?: string }[] = [], lines = text.split(/\r?\n/), heads: { line: string; cells: string[]; order: string[]; sep: string; /** the description tells purchases from the rest */ spoken?: boolean }[] = []
  const money = new Set<string>()
  /** purchases and sales that were called off later */
  const off: { ticker: string; qty: number; price: number | null; raw: string; at: number }[] = []
  let order: string[] | null = null, told = !!was?.told, aside = 0, lost = false
  // A statement in parts names the part at the beginning of each row.
  const inParts = /^[^,\n]+,Header,/m.test(text)
  // One file writes all its days and prices in one way, so one that is certain tells how to read the others.
  const undated = text.replace(/\b\d{1,2}\.\d{1,2}\.\d{4}\b/g, '')
  // A comma before the decimals: “255,12” as a cell. “255,125” can be both, but not in a file that writes 22.04.2024 and no other point.
  const euro = was?.euro || (/[;\t]/.test(text) && /(?:^|[;\t])\s*"?[-+]?(?:\d{1,3}(?:\.\d{3})+|\d+),\d{1,2}\s*[€$£]?"?\s*(?:[;\t]|$)/m.test(text)) || /"[-+]?(?:\d{1,3}(?:\.\d{3})+|\d+),(?:\d{1,2}|\d{4,})(?: ?[€$£])?"/.test(text) || (undated !== text && /(?:^|[;\t"])\d{1,3},\d{3}(?:[";\t]|\r?$)/m.test(text) && !/\d\.\d/.test(undated))
  // Without a day after the 12th, the decimals, the language or a number that only European files have tell it.
  const abroad = lines.some(l => { const c = l.toLowerCase().split(/[,;\t]/).map(x => x.replace(/"/g, '').trim()); return c.filter(x => ABROAD[x]).length > 1 || (c.includes('isin') && !c.some(x => /^(?:cusip|conid)$/.test(x))) })
  const swap = was?.swap || /(?:^|[\s,;"])(?:1[3-9]|2\d|3[01])([/-])(?:0?[1-9]|1[0-2])\1(?:\d{4}|\d{2})(?!\d)/m.test(text) || ((euro || abroad) && !/(?:^|[\s,;"])(?:0?[1-9]|1[0-2])([/-])(?:1[3-9]|2\d|3[01])\1(?:\d{4}|\d{2})(?!\d)/m.test(text))
  const day = (s: string) => dayOf(swap ? s.trim().replace(/^(\d{1,2})([/-])(\d{1,2})(?=\2\d)/, '$3$2$1') : s), solid = (s: string) => s.replace(/^((?:19|20)\d\d)(\d\d)(\d\d)(?:[; ]\d{4,6})?$/, '$1-$2-$3')
  const num = (s: string) => { let x = s.replace(/^(?:usd |@)(?=[\d$])/i, '').replace(/ ?(?:shares?|usd|each)$/i, '').replace(/[$€£\s]/g, ''); x = euro ? x.replace(/\.(?=\d{3}(?:\D|$))/g, '').replace(',', '.') : x.replace(/,(?=\d{3}(?:\D|$))/g, ''); return /^[-+]?(?!0\d)\d*\.?\d+$/.test(x) ? +x : null }
  const minus = (s: string) => num(s.replace(/^\(([^()]+)\)$/, '-$1'))
  const split = (line: string, sep: string) => (sep ? [...line.matchAll(sep === ',' ? /"([^"]*)"|([^,]+)|(?<=,)(?=,|$)|^(?=,)/g : sep === ';' ? /"([^"]*)"|([^;]+)|(?<=;)(?=;|$)|^(?=;)/g : /"([^"]*)"|([^\t]+)|(?<=\t)(?=\t|$)|^(?=\t)/g)].map(m => (m[1] ?? m[2] ?? '').trim()) : line.split(/\s+/))
  const seen = new Map<string, boolean>(), other = (re: string) => { let v = seen.get(re); if (v === undefined) { const x = new RegExp(`(?:^|[,;\\t"])(?:${re})(?:[,;\\t"]|$)`, 'i'); seen.set(re, (v = lines.some(l => x.test(l)))) } return v }
  const english = (s: string) => s.replace(/^\p{L}+/u, w => ABROAD[w.toLowerCase()] ?? w)
  const parts = (raw: string): [string, string, string[]] => {
    // The first cell of a table can be empty.
    let line = (/^ *\t.*\S.*\t/.test(raw) ? raw.replace(/^ +|\s+$/g, '') : raw.trim()).replace(/\b((?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* \d{1,2}(?:st|nd|rd|th)?), ?(\d{4})\b/gi, '$1 $2')
    // “AAPL, 1,000, 168.50”: a comma without a space after it is part of the number, if the others have one.
    if (!order && !/[\t;"]/.test(line)) { const one = line.replace(/(?<=\b\d{1,3}|,\d{3}),(?=\d{3}(?!\d))/g, ''); if (one !== line && !/,(?! |$)/.test(one)) line = one; else if (/, /.test(line)) { const two = line.replace(/(?<=(?:^|[^\d.,])\d+),(?=\d{1,2}(?:,? |,?$))/g, '.'); if (two !== line && !/,(?! |$)/.test(two)) line = two } }
    // What is between quotes does not tell what separates the cells.
    const bare = line.replace(/"[^"]*"/g, ''), sep = /\t/.test(bare) ? '\t' : bare.includes(';') ? ';' : bare.includes(',') ? ',' : line.includes('"') ? (heads.at(-1)?.sep ?? ',') : ''
    return [line, sep, split(line, sep)]
  }
  for (const [n0, raw] of lines.entries()) {
    const [line, sep, cells] = parts(raw), at = heads.length - 1, no = () => rows.push({ at, bad: raw.trim() })
    if (!cells.some(Boolean) || (!order && inParts && /^(?:header|data)$/i.test(cells[1] ?? '') && !cells.some(c => column(c)[0] === 's'))) continue
    const cols = cells.map(column), best = (k: string) => cols.reduce((b, c, i) => (c[0] === k && (b < 0 || c[1] > cols[b][1]) ? i : b), -1)
    if ((best('s') >= 0 || best('n') >= 0) && best('q') >= 0) {
      const a = best('a')
      order = cells.map((_, i) => (best(cols[i][0]) === i ? cols[i][0] : ''))
      // The currency of a price can stand behind it, without a heading.
      if (best('p') >= 0 && cells[best('p') + 1] === '') order[best('p') + 1] = 'u'
      // Without a day it is a list of holdings. A plain “Price” beside the gains in it is the price of today.
      const p = best('p')
      if (p >= 0 && cols[p][1] < 2 && !order.includes('t') && cells.some(c => /gain|\bchang|chng|market (?:val|price)|mkt|cost/i.test(c))) order[p] = ''
      // Parts of a statement about dividends to come and about shares that are lent.
      if (cells.some(c => /^(?:gross ?rate|collateral ?amount)$/i.test(c))) order = order.map(() => '')
      heads.push({ line, cells, order, sep }); lost = false
      // A column “Type” can also hold “Stock” or “Cash”. It tells purchases from sales only if it does so somewhere.
      told = !!was?.told || (a >= 0 && (cols[a][1] > 1 || lines.slice(n0 + 1).some(l => KIND.test(english(parts(l)[2][a] ?? '')))))
      continue
    }
    // Rows below a heading that is not understood could be read in the wrong order.
    if (!order && !/\d/.test(line) && cols.filter(c => c[0]).length > 1) lost = true
    if (!order && lost) { no(); continue }
    // A line can be typed below the rows of a file.
    const typed = !!order && !sep && !!heads[at].sep && (/^(?:bought|buy|sold|sell)\b.*\d/i.test(line) || /^(?!TOTAL)[A-Z]{1,5}(?:[.-][A-Z])? +\$?\d/.test(line))
    let ticker = '', name = '', qty: number | null = null, price: number | null = null, t: number | null = null, sold = false
    if (order && !typed) {
      const g = (k: string) => { const c = cells[order!.indexOf(k)] ?? ''; return /^(?:-+|—|n\/?a)$/i.test(c) ? '' : c }, 
        // Best Buy is a company. Without a column for it, the description can begin with what was done.
        said = /^(?:you )?(?:bought|sold|buy|sell)\b/i.exec(g('d'))?.[0] ?? '', spoken = !order.includes('a') && (/^(?:stock split|(?:internal )?transfer|mandatory)\b/i.test(g('d')) || (order.includes('d') && (told || (heads[at].spoken ??= lines.some(l => /^(?:you )?(?:bought|sold) /i.test(parts(l)[2][order!.indexOf('d')] ?? '')))))),
        kind = (!told && !order.includes('t') && SORT.test(g('a')) ? 'stock' : english(g('a').replace(/_/g, ' '))).replace(/\bbest buy\b/gi, '') || (order.includes('a') ? '' : said || (spoken ? g('d') : '')), k = g('a') || said ? KIND.exec(kind) : null, sub = g('b'), p = g('p'), d = g('t'), level = g('l'), who = g('s') || g('n'), head = heads[at].cells
      if (inParts && cells[0] !== head[0]) continue
      // Sums, and the single pieces of what has a row of its own.
      if (cells.some(c => /^sub-?total$/i.test(c)) || (/lot$/i.test(level) && other('order|trade|execution|summary')) || (/symbol_?summary|wash/i.test(level) && other('order|trade|execution')) || (/^(?:trade|execution)$/i.test(level) && other('order'))) continue
      // No shares at all: money that moved, or an order that was cancelled.
      if (num(g('q')) === 0 || (num(g('q')) === null && cells.some(c => /^(?:grand |account )?total$/i.test(c))) || /^(?:cancel|reject|expire|pending|working|fail|queue|inactive|void)/i.test(g('o'))) { aside++; continue }
      // Cash has no ticker, and the payment of a dividend that is reinvested has a row of its own. A row with far fewer cells was not read right.
      if (!who && !g('q') && cells.length > 1 && cells.length * 2 < order.length && sep) { no(); continue }
      if ((!who && !g('q')) || (!sep && heads[at].sep) || (!g('q') && (/reinvest/i.test(kind) || /^(?:(?:account |grand )?total$|cash\b|pending activity$)/i.test(who) || (!p && cells.some(c => ASIDE.test(c) || /money market/i.test(c)))))) { aside++; continue }
      if (!k && ASIDE.test(kind) && (told || !/^cash$/i.test(kind))) { aside++; continue }
      // The new and the old shares of a split can be a purchase and a sale in the file.
      if (sub && !KIND.test(sub)) { if (ASIDE.test(sub)) { aside++; continue } if (MOVED.test(sub) || !PLAIN.test(sub)) { no(); continue } }
      if (head.some((c, i) => OPTION.test(c) && !NONE.test(cells[i] ?? ''))) { no(); continue }
      if (!k && kind && (told || spoken || MOVED.test(kind) || !PLAIN.test(kind))) { no(); continue }
      const unit = g('u').toUpperCase()
      if (/^[A-Z]{3}$/.test(unit) && unit !== 'USD') { money.add(unit); no(); continue }
      ticker = who; if (!g('s') || /[a-z]/.test(who)) name = who
      qty = minus(g('q')); price = minus(p.replace(/^[\d,.]+ ?@ ?/, '')); t = day(solid(d))
      // What is there but cannot be read must not turn into the close of the day, or into today. Shares for nothing were moved or split.
      if ((p && price === null) || (d && t === null) || (!k && price === 0) || cells.slice(order.length).some(Boolean)) { no(); continue }
      if (k && qty && /cancel|\(ca\.?\)/i.test(kind)) { off.push({ ticker: who.toUpperCase(), qty: Math.abs(qty) * (k[1] || k[2] ? 1 : -1), price: price === null ? null : Math.abs(price), raw: raw.trim(), at }); continue }
      if (k && qty !== null) { sold = !(k[1] || k[2]); qty = Math.abs(qty); if (price !== null) price = Math.abs(price) }
      // What all of them cost together.
      if (!order.includes('p') && g('c')) { const all = num(g('c')); if (all === null || !qty) { no(); continue } price = +Math.abs(all / qty).toPrecision(8) }
      if (g('gt') || g('gp')) {
        const end = day(solid(g('gt'))), all = num(g('gc')), got = g('gp') ? num(g('gp')) : all !== null && qty ? +(all / qty).toPrecision(8) : null
        if (!ticker || !qty || qty < 0 || sold || t === null || end === null || end < t || (g('gp') && got === null) || (price !== null && price < 0)) { no(); continue }
        const one = { ticker: ticker.toUpperCase(), ...(name ? { name } : {}), trip: true as const, raw: raw.trim() }
        rows.push({ at, deal: { ...one, qty, price, t } }, { at, deal: { ...one, qty: -qty, price: got === null ? null : Math.abs(got), t: end } }); continue
      }
    } else {
      let n = 0
      // “KO 100, 60” is “KO, 100, 60”.
      if (sep) for (let i = cells.length - 1; i >= 0; i--) { const m = /^([A-Z]{1,5}(?:[.-][A-Z])?) (\d[\d,.]*)$/.exec(cells[i]); if (m) cells.splice(i, 1, m[1], m[2]) }
      // “Home Depot 5 300”: words that stand together are one name.
      if (!sep) for (let i = 0; i < cells.length - 1;) { if (NAME.test(cells[i]) && NAME.test(cells[i + 1]) && !(MONTHS.includes(cells[i + 1].slice(0, 3).toLowerCase()) && /^\d/.test(cells[i + 2] ?? ''))) cells.splice(i, 2, `${cells[i]} ${cells[i + 1]}`); else if (NAME.test(cells[i]) && cells[i + 1] === 'of' && NAME.test(cells[i + 2] ?? '')) cells.splice(i, 3, cells.slice(i, i + 3).join(' ')); else i++ }
      for (let i = 0; i < cells.length; i++) {
        const c = solid(cells[i]).replace(/^x(?=\d)|(?<=^[\d,.]+)x$/i, ''), three = cells.slice(i, i + 3).join(' '), d = day(c) ?? (sep ? null : day(three)), v = num(c)
        if (d !== null) { t ??= d; if (day(c) === null) i += 2 } else if (v !== null) { n++; if (qty === null) qty = v; else price ??= v } else if (/^(?:sell|sold|sale)$/i.test(english(c))) { sold = true; if (qty !== null && num(cells[i + 1] ?? '') !== null) { ticker = ''; break } } else if (!FILL.test(english(c))) { if (!ticker && /^\^?[a-z][a-z0-9.^/-]{0,11}$/i.test(c)) { ticker = c; if (/[a-z]/.test(c)) name = c } else if (!ticker && /^[a-z][a-z0-9&.'’-]*(?: [a-z0-9&.'’-]+){1,5}$/i.test(c)) ticker = name = c; else { ticker = ''; break } }
      }
      // “AAPL,1,000,168.50” can mean one share or a thousand.
      if (n > 2 && /\d,\d{3}(?!\d)|(?<![.\d])\d+,\d{2}(?![\d.])/.test(line)) ticker = ''
    }
    if (!ticker || !qty || (price !== null && price < 0)) { no(); continue }
    rows.push({ at: typed ? -1 : at, deal: { ticker: ticker.toUpperCase(), ...(name ? { name } : {}), qty: sold ? -Math.abs(qty) : qty, price, t, raw: raw.trim() } })
  }
  // A purchase that was called off goes together with the row that says so.
  for (const c of off) {
    const i = rows.findLastIndex(x => x.deal && x.deal.ticker === c.ticker && x.deal.qty === c.qty && x.deal.price === c.price)
    if (i < 0) rows.push({ at: c.at, bad: c.raw }); else { rows.splice(i, 1); aside += 2 }
  }
  // A file that has the purchases and also a list of what they came to would count everything twice.
  const dated = heads.some(h => h.order.includes('t')), twice = (x: { at: number }) => dated && x.at >= 0 && !heads[x.at].order.includes('t'), use = rows.filter(x => !twice(x) && !(x.bad && x.at < 0 && heads.length && !/^\W*(?!total)[a-z]{1,5}\W+\d/i.test(x.bad))), head = heads[use.find(x => x.at >= 0)?.at ?? heads.length - 1]
  const cost = head && !head.order.includes('p') && !head.order.includes('c') ? head.cells.find(c => /^(?:cost|amount|price)$/i.test(c)) : undefined
  return {
    deals: use.flatMap(x => x.deal ?? []), bad: use.flatMap(x => x.bad ?? []), aside, money: [...money], held: rows.filter(x => twice(x) && x.deal).length, way: { swap, euro, told },
    lacks: head ? [...(head.order.includes('t') ? [] : ['day' as const]), ...(head.order.includes('p') || head.order.includes('c') ? [] : ['price' as const])] : [], ...(cost ? { cost } : {}), ...(head ? { heading: head.line } : {}),
  }
}
