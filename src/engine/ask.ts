/**
 * Understands short requests in plain English, such as "tech stocks above the 200-day average with RSI below 40".
 * Nothing is done without showing first how the words were read, and words without a meaning here are named.
 */
import { describe, type Cond, type Op, type Operand } from './conditions'
import { indicatorById, INDICATORS } from './indicators'
import { RULES } from './rules'
import type { Params } from './types'

/** A limit on a column of the screener that is not part of a chart. */
export type Column = 'chg' | 'cap' | 'rating' | 'hi' | 'strength'
export interface Also { k: Column; op: '>' | '<'; v: number }
export interface Study { id: string; p: Params }
export type Ask = { /** words that were not understood */ unread: string[]; interval?: string } & (
  | { k: 'screen'; /** sector or ready-made list */ src?: string; conds: Cond[]; also: Also[] }
  | { k: 'alert'; names: string[]; conds: Cond[]; /** judged on closed bars only */ close: boolean }
  | { k: 'chart'; names: string[]; inds: Study[] }
  | { k: 'compare'; names: string[] }
  | { k: 'test'; names: string[]; /** sells short first */ short: boolean; buy: Cond[]; sell: Cond[]; stop?: number; target?: number })

const LISTS: [RegExp, string][] = [
  [/tech(?:nology)?/, 'Technology'], [/communications?|media|telecom/, 'Communication'], [/consumer(?: goods)?|retail/, 'Consumer goods'], [/financ(?:ial|ials|e)|banks?|banking/, 'Financial'], [/health(?: ?care)?|pharma|medical|biotech/, 'Healthcare'], [/industrials?/, 'Industrials'],
  [/everyday goods|staples|food/, 'Everyday goods'], [/energy|oil(?: and gas)?/, 'Energy'], [/materials?|mining/, 'Materials'], [/utilit(?:y|ies)/, 'Utilities'], [/real estate|property/, 'Real estate'],
]
const MARKETS: [RegExp, string][] = [
  [/(?:the )?(?:most (?:traded|active)|most actives)(?: (?:stocks|companies|shares))?/, 'most_actives'], [/(?:the |today's )?(?:top |biggest |largest )?(?:gainers|risers|winners)/, 'day_gainers'], [/(?:the |today's )?(?:top |biggest |largest )?(?:losers|fallers)/, 'day_losers'],
  [/(?:the )?(?:largest|biggest|large|big)(?: ?caps?)?(?: (?:stocks|companies|shares))|large ?caps?/, 'large_cap_stocks'], [/etfs|(?:exchange traded )?funds/, 'most_actives_etfs'],
]
const WORDS = 'stocks|companies|shares|names|firms|tickers|symbols'
/** Words that carry no meaning of their own here. */
const NOISE = new RegExp(`^(?:the|a|an|its|their|his|of|for|in|on|at|is|are|was|be|been|being|that|which|who|whose|with|and|when|whenever|if|once|please|me|my|i|want|would like|like to|to|see|show|find|list|give|get|search|look|looking|open|chart|plot|add|draw|display|all|any|every|each|stock|price|prices|now|right now|currently|has|have|having|had|there|trading|trade|trades|it|they|us|american|then|also|but|plus|using|use|basis|strategy|${WORDS})$`)
const OSC: [RegExp, string, string][] = [
  [/macd histogram/, 'macd', 'hist'], [/macd signal(?: line)?/, 'macd', 'signal'], [/macd(?: line)?/, 'macd', 'line'], [/(?:relative strength index|rsi)/, 'rsi', 'v'], [/(?:average directional index|adx)/, 'adx', 'adx'], [/stoch(?:astic)?s?/, 'stoch', 'k'], [/stoch(?:astic)? rsi/, 'stochrsi', 'k'],
  [/(?:commodity channel index|cci)/, 'cci', 'v'], [/(?:money flow index|mfi)/, 'mfi', 'v'], [/relative volume|rvol/, 'rvol', 'v'], [/williams(?: %?r)?/, 'willr', 'v'], [/vwap/, 'vwap', 'mid'], [/supertrend|super trend/, 'supertrend', 'v'], [/parabolic sar|psar/, 'psar', 'v'],
  [/upper bollinger(?: band)?s?|upper band/, 'bb', 'up'], [/lower bollinger(?: band)?s?|lower band/, 'bb', 'dn'], [/middle bollinger(?: band)?|middle band/, 'bb', 'mid'], [/bollinger(?: bands?)?/, 'bb', ''], [/keltner(?: channels?)?/, 'kc', ''], [/donchian(?: channels?)?/, 'donchian', ''],
  [/ichimoku(?: cloud)?/, 'ichimoku', ''], [/atr percent/, 'natr', 'v'], [/(?:average true range|atr)/, 'atr', 'v'], [/obv|on balance volume/, 'obv', 'v'], [/volume profile/, 'vrvp', ''], [/pivots?(?: points)?/, 'pivots', ''], [/aroon/, 'aroon', 'osc'],
  [/(?:auto(?:matic)? )?support (?:and|&) resistance/, 'auto_sr', ''], [/(?:auto(?:matic)? )?trend ?lines?/, 'auto_tl', ''], [/(?:chart )?patterns?/, 'auto_patterns', ''], [/candle(?:stick)? patterns?/, 'auto_candles', ''], [/divergences?/, 'auto_div', ''], [/expected range/, 'auto_range', ''], [/(?:tested )?signals?/, 'auto_rules', ''],
  [/fib(?:onacci)?(?: retracements?| levels)?/, 'auto_fib', ''], [/smart money(?: structure)?|market structure/, 'auto_smc', ''],
]
/** Every indicator also answers to its full name. */
for (const d of INDICATORS) { const n = d.name.toLowerCase().replace(/ma$/, ' ma').replace(/[^a-z0-9 ]+/g, ' ').replace(/ +/g, ' ').trim(); if (n.length > 4 && n !== 'volume' && n !== 'delta') OSC.push([new RegExp(n), d.id, d.plots[0]?.k ?? '']) }
// "Stochastic RSI" has to be tried before "Stochastic".
OSC.sort((a, b) => b[0].source.length - a[0].source.length)
const AVG: Record<string, string> = { simple: 'sma', exponential: 'ema', weighted: 'wma', hull: 'hma', sma: 'sma', ema: 'ema', wma: 'wma', hma: 'hma', vwma: 'vwma' }
const SIGNALS: [RegExp, string][] = [
  ...RULES.map((r): [RegExp, string] => [new RegExp(`(?:a |an )?${r.name.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ')}s?`), r.id]),
  [/(?:at |near )?(?:a |an )?(?:new )?(?:52 week|1 year|one year|yearly) highs?/, 'high250'], [/(?:at )?(?:a |an )?(?:new )?(?:52 week|1 year|one year|yearly) lows?/, 'low250'], [/bullish divergences?/, 'div_up'], [/bearish divergences?/, 'div_dn'], [/bullish structure|change of character up/, 'choch_up'], [/squeeze breakouts?/, 'sq_up'],
]
const num = (v: number): Operand => ({ k: 'num', v }), price = (f = 'close'): Operand => ({ k: 'price', f }), ind = (id: string, plot: string, p: Params = {}): Operand => ({ k: 'ind', id, p, plot })
const cmp = (a: Operand, op: Op, b: Operand): Cond => ({ k: 'cmp', a, op, b }), rule = (sig: string): Cond => ({ k: 'signal', id: 'auto_rules', p: {}, sig })
const SCALE: Record<string, number> = { k: 1e3, thousand: 1e3, m: 1e6, mn: 1e6, million: 1e6, b: 1e9, bn: 1e9, billion: 1e9, t: 1e12, trillion: 1e12 }
const UNIT = '(?:minutes?|mins?|hours?|hrs?|days?|weeks?|months?|bars?|periods?|candles?|d|w)'
const PARTS = 'one|year|week|day|month|quarter|hour|minute|bar|period|moving|above|below|average|large|big|mega|real|up|down|strong|cross|over|candle|trend|break|high|low|heavy|relative|volume'
/** Something the screener knows that is not on a chart. */
type Left = Operand | { k: 'col'; c: Column }

/** The patterns as whole words at the front, made once. */
const WHOLE = new Map<string, RegExp>()

class Reader {
  conds: Cond[] = []; also: Also[] = []; inds: Study[] = []; names: string[][] = [[]]; unread: string[] = []; interval?: string; src?: string; close = false
  private s: string; private last: Left | null = null; private hint?: string
  constructor(private raw: string, private want: Ask['k'] | '') {
    // "200-day" and "one-year" are two words each. "Coca-Cola" stays one.
    this.raw = raw.replace(/[‘’]/g, "'").replace(/(\d)-(?=[a-z])/gi, '$1 ').replace(new RegExp(`\\b(${PARTS})-(?=[a-z])`, 'gi'), '$1 ').replace(new RegExp(`-(?=(?:${PARTS})\\b)`, 'gi'), ' ').replace(/:(?=\s|$)/g, ' ,').replace(/\s+/g, ' ').trim()
    // "the 50-day and 200-day moving averages" are two averages.
    for (let was = ''; was !== this.raw;) { was = this.raw; this.raw = was.replace(/(?<![\d.$])(\d{1,4})( (?:day|week|bar)s?)?(?=(?:,? (?:and |or )?|, ?|\/)\d{1,4}(?: (?:day|week|bar)s?)? (?:(?:simple|exponential) )?(?:moving )?averages?\b)/i, '$1$2 average') }
    this.s = this.raw.toLowerCase()
    this.read()
    this.interval ??= this.hint
  }
  private skip(n: number) { const r = this.raw.slice(n), t = r.trimStart(); this.raw = t; this.s = t.toLowerCase() }
  /** Takes the words at the front if they match as whole words. */
  private eat(re: RegExp): RegExpExecArray | null {
    let r = WHOLE.get(re.source)
    if (!r) WHOLE.set(re.source, (r = new RegExp(`^(?:${re.source})(?![\\p{L}\\p{N}])`, 'u')))
    const m = r.exec(this.s)
    if (!m || !m[0]) return null
    this.skip(m[0].length)
    return m
  }
  private number(): { v: number; pct: boolean; money: boolean } | null {
    if (this.eat(/zero/)) return { v: 0, pct: false, money: false }
    const m = /^(\$ ?)?([-−+]?(?:\d[\d,]*(?:\.\d+)?|\.\d+))(?: ?(%|percent(?![a-z])|(?:k|mn|m|bn|b|t|thousand|million|billion|trillion)(?![a-z])))?(?![\d.]*[a-z])/.exec(this.s)
    if (!m) return null
    this.skip(m[0].length)
    const pct = /^(%|p)/.test(m[3] ?? '')
    return { v: +m[2].replace(/,/g, '').replace('−', '-') * (pct ? 1 : SCALE[m[3]] ?? 1), pct, money: !!m[1] }
  }
  /** Moving averages: "50-day average", "EMA 20", "200 DMA". After a comparison also just "200 day". */
  private average(after: boolean): Operand | null {
    const unit = (u?: string) => { if (u && /^w/.test(u)) this.hint ??= '1W'; else if (u && /^d/.test(u)) this.hint ??= '1D'; else if (u && /^mo/.test(u)) this.hint ??= '1M' }
    let m = this.eat(new RegExp(`(\\d{1,4}) ?(${UNIT})? ?(simple|exponential|weighted|hull)? ?(?:(?:moving )?(?:average|avg)|d?ma|(sma|ema|wma|hma|vwma))s?(?: line)?`))
    if (m) { unit(m[2] ?? (/dma/.test(m[0]) ? 'd' : undefined)); return ind(AVG[m[3] ?? m[4] ?? ''] ?? 'sma', 'v', { len: +m[1] }) }
    m = this.eat(/(sma|ema|wma|hma|vwma|ma|(?:(simple|exponential|weighted|hull) )?moving averages?(?: of)?) ?\(?(\d{1,4})\)?/)
    if (m) return ind(AVG[m[2] ?? m[1]] ?? 'sma', 'v', { len: +m[3] })
    m = this.eat(/(sma|ema|wma|hma|vwma)|(?:(simple|exponential|weighted|hull) )?moving averages?/)
    if (m) return ind(AVG[m[1] ?? m[2] ?? ''] ?? 'sma', 'v')
    if ((m = this.eat(after ? /(\d{2,4}) ?(day|week)s?/ : /(\d{2,4}) ?(day|week)(?= (?:line )?(?:is |are )?(?:cross|above|below|over|under|rises|falls|goes|moves|breaks))/))) { unit(m[2]); return ind('sma', 'v', { len: +m[1] }) }
    return null
  }
  private operand(after = false): Left | null {
    const from = [this.raw, this.s, this.hint] as const
    if (this.eat(/average volume/)) return ind('vol', 'ma')
    const a = this.average(after)
    if (a) return a
    if (this.eat(/market (?:cap(?:itali[sz]ation)?|value)|company value/)) return { k: 'col', c: 'cap' }
    if (this.eat(/(?:relative )?strength(?: rank)?(?! index)/)) return { k: 'col', c: 'strength' }
    if (this.eat(/(?:daily |day )?change(?: today)?/)) return { k: 'col', c: 'chg' }
    if (this.eat(/volume(?! (?:profile|delta|weighted|oscillator|price))/)) return price('volume')
    if (this.eat(/(?:the )?(?:closing )?price|(?:the )?close/)) return price()
    for (const f of ['high', 'low', 'open']) if (this.eat(new RegExp(`(?:the )?(?:day's |daily )?${f}(?= (?:is|above|below|over|under|crosses))`))) return price(f)
    const n = this.sign(/^(\d{1,3}) ?(?:days?|bars?|periods?)? (?=[a-z])/)
    for (const [re, id, plot] of OSC) {
      if (!this.eat(re)) continue
      const d = indicatorById.get(id)!, ints = d.params.filter(p => p.type === 'int'), p: Params = {}
      if (n && ints[0]) p[ints[0].k] = +n[1]
      else if (ints.length) { const m = this.eat(/\(?\d{1,3}(?:(?:,? ?)\d{1,3}){0,3}\)?(?! ?(?:%|days?|min|hour|bars))/); m?.[0].match(/\d+/g)!.forEach((v, i) => { if (ints[i]) p[ints[i].k] = +v }) }
      return ind(id, plot, p)
    }
    ;[this.raw, this.s, this.hint] = from
    return null
  }
  private op(): Op | 'btw' | 'rise' | 'fall' | null {
    this.eat(/(?:is|are|was|has|have|stays?|trades?|trading|sits?|currently|now|be|to be|it|its|price|a|an|the|of|at)(?: (?:now|currently|trading))?/)
    if (this.eat(/between/)) return 'btw'
    const verb = 'cross(?:es|ed|ing)?|breaks?|broke|breaking|goes|go|going|moves?|moving|gets?|comes?|turns?', up = 'rises?|rising|rose|climbs?|jumps?|recovers?', dn = 'falls?|falling|fell|drops?|dropped|dips?|sinks?|slips?'
    let m = this.eat(new RegExp(`(?:clos(?:es?|ed|ing)) (?:back )?(above|over|below|under)`))
    if (m) { this.close = true; const o = /above|over/.test(m[1]); return this.want === 'screen' ? (o ? '>' : '<') : o ? 'xup' : 'xdn' }
    if (this.eat(new RegExp(`(?:${verb}|${up}|moves? up)(?: (?:back|up|out))* (?:above|over|past|through|to)|crosses up|breaks? out(?: above)?`))) return 'xup'
    if (this.eat(new RegExp(`(?:${verb}|${dn}|moves? down)(?: (?:back|down|out))* (?:below|under|to)|crosses down|breaks? down(?: below)?`))) return 'xdn'
    if (this.eat(/hits?|reach(?:es)?|touch(?:es)?|cross(?:es|ing)?|gets to/)) return 'x'
    if (this.eat(/(?:at least|not below|no less than)/)) return '>'
    if (this.eat(/(?:at most|not above|no more than)/)) return '<'
    if (this.eat(/above|over|(?:greater|higher|more|bigger|larger) than|exceeds?|exceeding/) || this.sign(/^>=?/)) return '>'
    if (this.eat(/below|under|(?:less|lower|smaller|fewer) than|beneath/) || this.sign(/^<=?/)) return '<'
    if ((m = this.eat(new RegExp(`(?:${up}|goes up|going up)(?= (?:for )?\\d+ ${UNIT})`)))) return 'rise'
    if ((m = this.eat(new RegExp(`(?:${dn}|goes down|going down)(?= (?:for )?\\d+ ${UNIT})`)))) return 'fall'
    return null
  }
  private sign(re: RegExp) { const m = re.exec(this.s); if (m) this.skip(m[0].length); return m }
  private put(a: Left, op: Op, b: Operand): boolean {
    if (a.k === 'col') { if (b.k !== 'num' || !['>', '<', 'xup', 'xdn'].includes(op)) return false; this.also.push({ k: a.c, op: op === '>' || op === 'xup' ? '>' : '<', v: b.v }) }
    else this.conds.push(cmp(a, op, b))
    return true
  }
  /** Something compared with something: "RSI below 40", "above the 200-day average". */
  private compare(): boolean {
    const back = [this.raw, this.s, this.hint] as const, left = this.operand(), mid = [this.raw, this.s] as const, op = this.op(), undo = () => { if (left) [this.raw, this.s] = mid; else [this.raw, this.s, this.hint] = back }
    const alone = () => { if (!left) return false; this.study(left); return true }
    if (!op) { undo(); return alone() }
    if (op === 'rise' || op === 'fall') { this.eat(/for/); const n = this.number()!; if (/^d/.test(this.s)) this.hint ??= '1D'; this.eat(new RegExp(`${UNIT}(?: (?:in a row|straight|running|in succession))?`)); this.conds.push(cmp(left && left.k !== 'col' ? left : price(), op, num(n.v))); return true }
    this.eat(/(?:its|their|the|a|an)(?: own)?/)
    const line = left && left.k === 'ind' ? left : this.last?.k === 'ind' ? this.last : null
    if (line && this.eat(/(?:own )?signal(?: line)?/)) { const plot = indicatorById.get(line.id)?.plots.find(p => /^sig/.test(p.k))?.k; if (plot) { this.last = line; return this.put(line, op === 'btw' ? 'x' : op, { ...line, plot }) } }
    // An average or another line stands for itself. A bare number belongs to what was talked about last.
    if (this.eat(/average(?! (?:true|directional))/) && left?.k === 'price' && left.f === 'volume') { this.eat(/volume/); return this.put(left, op === 'btw' ? '>' : op, ind('vol', 'ma')) }
    const line2 = this.operand(true)
    if (line2 && line2.k !== 'col' && op !== 'btw') { if (line2.k === 'ind' && line2.id === 'vol' && !left) return this.put(price('volume'), op, line2); const l = left ?? price(); this.last = l; return this.put(l, op, line2.k === 'ind' && !line2.plot ? { ...line2, plot: op === '<' || op === 'xdn' ? 'dn' : 'up' } : line2) }
    const n = this.number()
    if (!n) { undo(); return alone() }
    let l: Left = left ?? (n.money ? price() : this.last ?? price())
    if (n.pct && l.k === 'price' && l.f === 'close') { undo(); return alone() }
    if (n.pct && l.k === 'ind' && l.id === 'atr') l = ind('natr', 'v', l.p)
    if (l.k === 'ind' && !l.plot) { undo(); return alone() }
    this.last = l
    if (op === 'btw') { if (!this.eat(/and|to/) && !this.sign(/^[-–]/)) { undo(); return alone() } const z = this.number(); if (!z) { undo(); return alone() } return this.put(l, '>', num(Math.min(n.v, z.v))) && this.put(l, '<', num(Math.max(n.v, z.v))) }
    return this.put(l, op, num(n.v))
  }
  /** An indicator without a comparison is something to draw. */
  private study(o: Left) {
    if (o.k === 'ind') {
      this.inds.push({ id: o.id, p: o.p }); this.last = o
      // "EMA 20, 50 and 200"
      if (/^(sma|ema|wma|hma|vwma)$/.test(o.id) && o.p.len) for (let m; (m = /^(?:, ?(?:and )?|and |\/ ?)(\d{1,4})(?![\d.%]| ?(?:min|hour|day|week|average|avg|[sewh]ma|[dwhm]\b))/.exec(this.s));) { this.skip(m[0].length); this.inds.push({ id: o.id, p: { len: +m[1] } }) }
    } else if (o.k === 'price' && o.f === 'volume') this.inds.push({ id: 'vol', p: {} })
    else if (o.k === 'col') this.unread.push({ cap: 'market value', strength: 'strength', chg: 'change', rating: 'rating', hi: 'high' }[o.c])
  }
  /** "up more than 5% this week" */
  private change(): boolean {
    const back = [this.raw, this.s] as const, m = this.eat(/(?:has |have |is |are )?(up|gained|gains|rose|rises|risen|higher|down|lost|fell|falls|fallen|lower|dropped|drops)(?: by)?/)
    if (!m) return false
    const up = /^(up|ga|ro|ri|hi)/.test(m[1]), more = this.eat(/(?:more|greater) than|at least|over|above|by/), less = more ? null : this.eat(/less than|under|below/), n = this.number()
    if (n && !n.pct) { [this.raw, this.s] = back; return false }
    const p = this.eat(/(today|on the day|in a day|this session)|(?:in|over|for|within|during|since)?(?: the)? ?(?:last|past|this|a|one)? ?(?:(\d{1,3}) )?(day|week|month|quarter|year)s?|(year to date|ytd)/)
    if (!n && !p) { [this.raw, this.s] = back; return false }
    const days = !p || p[1] ? 1 : p[4] ? 0 : (+(p[2] ?? 1)) * { day: 1, week: 5, month: 21, quarter: 63, year: 250 }[p[3] as 'day']
    if (!days || days > 280) { [this.raw, this.s] = back; return false }
    const v = (up ? 1 : -1) * Math.abs(n?.v ?? 0), op = up !== !!less ? '>' : '<'
    if (days === 1 && this.want === 'screen') this.also.push({ k: 'chg', op, v })
    else { this.conds.push(cmp(ind('roc', 'v', { len: days }), op, num(v))); this.hint ??= '1D' }
    if (less) this.conds.push(cmp(ind('roc', 'v', { len: days }), up ? '>' : '<', num(0)))
    return true
  }
  private state(): boolean {
    const rsi = (op: Op, v: number) => this.conds.push(cmp(ind('rsi', 'v'), op, num(v))), sma = (len: number) => ind('sma', 'v', { len })
    let m
    if (this.eat(/oversold/)) return !!rsi('<', 30)
    if (this.eat(/overbought/)) return !!rsi('>', 70)
    if (this.eat(/(?:unusual|unusually high|heavy|high|huge|strong)(?: trading)? volume|volume spikes?/)) return !!this.conds.push(cmp(ind('rvol', 'v'), '>', num(2)))
    if (this.eat(/above average volume/)) return !!this.conds.push(cmp(ind('rvol', 'v'), '>', num(1)))
    if (this.eat(/(?:in )?(?:an |a )?(?:strong )?up ?trends?|trending up/)) return !!this.conds.push(cmp(price(), '>', sma(50)), cmp(sma(50), '>', sma(200)))
    if (this.eat(/(?:in )?(?:an |a )?(?:strong )?down ?trends?|trending down/)) return !!this.conds.push(cmp(price(), '<', sma(50)), cmp(sma(50), '<', sma(200)))
    if (this.eat(/trending/)) return !!this.conds.push(cmp(ind('adx', 'adx'), '>', num(30)))
    if (this.want === 'screen' || this.want === '') {
      if (this.eat(/(?:rated )?(?:a )?strong buys?/)) return !!this.also.push({ k: 'rating', op: '>', v: 0.5 })
      if (this.eat(/(?:rated )?(?:a )?strong sells?/)) return !!this.also.push({ k: 'rating', op: '<', v: -0.5 })
      const high = '(?:(?:its|their|the|a)(?: own)? )?(?:(?:52 week|1 year|one year|yearly|year\'s) )?highs?'
      if ((m = this.eat(new RegExp(`within (\\d+(?:\\.\\d+)?) ?(?:%|percent) (?:of|from) ${high}`)))) return !!this.also.push({ k: 'hi', op: '>', v: -m[1] })
      if ((m = this.eat(new RegExp(`(?:more than |at least |over )?(\\d+(?:\\.\\d+)?) ?(?:%|percent) (?:below|under|off|from) ${high}`)))) return !!this.also.push({ k: 'hi', op: '<', v: -m[1] })
      if (this.eat(/(?:at )(?:a |an |their |its )?(?:52 week|1 year|one year|yearly) highs?/)) return !!this.also.push({ k: 'hi', op: '>', v: -1 })
      if (this.eat(new RegExp(`(?:near|close to) ${high}`))) return !!this.also.push({ k: 'hi', op: '>', v: -2 })
      if (this.eat(/(?:the )?strong(?:est)?(?=(?: [a-z]+){0,3} (?:stocks|companies|shares))/)) return !!this.also.push({ k: 'strength', op: '>', v: 89 })
      if (this.eat(/(?:the )?weak(?:est)?(?=(?: [a-z]+){0,3} (?:stocks|companies|shares))/)) return !!this.also.push({ k: 'strength', op: '<', v: 11 })
    }
    for (const [re, id] of SIGNALS) if (this.eat(re)) return !!this.conds.push(rule(id))
    return false
  }
  private list(): boolean {
    if (this.want && this.want !== 'screen') return false
    for (const [re, id] of LISTS) if (this.eat(new RegExp(`(?:(?:the )?(?:${re.source})(?: sector)? (?:${WORDS}|sector))|(?:from|in|within) (?:the )?(?:${re.source})(?: sector)?`))) { this.src = id; return true }
    for (const [re, id] of MARKETS) if (this.eat(re)) { this.src = id; return true }
    return !!this.eat(/s&p(?: ?500)?(?: (?:stocks|companies|shares|members))/)
  }
  private bars(): boolean {
    const end = '(?: (?:charts?|bars?|candles?|candlesticks?|timeframe|interval|time frame))', on = '(?:on |using )?(?:the |a |an )?'
    let m = this.eat(new RegExp(`${on}(daily|weekly|monthly|hourly)${end}?`))
    if (m) { this.interval = { daily: '1D', weekly: '1W', monthly: '1M', hourly: '1h' }[m[1]]; return true }
    m = this.eat(new RegExp(`${on}(\\d{1,3}) ?(m|mins?|minutes?|h|hrs?|hours?)${end}?`)) ?? this.eat(new RegExp(`${on}(\\d{1,2})(d|w)${end}?`)) ?? this.eat(new RegExp(`${on}(\\d{1,2}) ?(d|days?|w|weeks?|months?)${end}`))
    if (!m) return false
    const n = +m[1], u = m[2]
    this.interval = /^mo/.test(u) ? `${n}M` : /^m/.test(u) ? (n % 60 ? `${n}m` : `${n / 60}h`) : /^h/.test(u) ? `${n}h` : /^d/.test(u) ? `${n}D` : `${n}W`
    return true
  }
  private read() {
    let word = ''
    for (let guard = 0; this.s && guard < 400; guard++) {
      if (this.sign(/^[,;.!?"()]+/) || this.sign(/^(?:&|\+)(?= )/)) { this.cut(); continue }
      // The company, not three minutes.
      if (/^3M(?! ?(?:chart|bars|candles))\b/.test(this.raw)) { this.names.at(-1)!.push('3M'); this.skip(2); continue }
      const index = this.want === 'screen' ? null : this.eat(/s&p ?500|s&p|nasdaq(?: ?100| composite)?|russell ?2000|dow(?: jones)?/)
      if (index) { this.names.at(-1)!.push(index[0].toUpperCase()); continue }
      // A word in capitals inside a sentence is a ticker, even when it is also a common word: "alert me when NOW falls".
      const w = /^\S+?(?=[,;!?"()]|\.(?:\s|$)|\s|$)/.exec(this.raw)?.[0] ?? this.raw, caps = /^[A-Z][A-Z.\-]*$/.test(w) && w !== 'I' && !KNOWN.has(w.toLowerCase())
      if (caps) { this.names.at(-1)!.push(w); this.skip(w.length); continue }
      // Relations the rules cannot express. Ignoring them would turn the meaning around.
      if ((word = this.eat(/or|not|no|without|except|unless|never|either|neither|isn't|aren't|excluding/)?.[0] ?? '')) { this.unread.push(word); continue }
      if (this.change() || this.state() || this.list() || this.bars() || this.compare()) continue
      const clean = w.toLowerCase()
      if (/^(?:and|vs|versus|with)$/.test(clean)) this.cut()
      if (!NOISE.test(clean) && clean !== 'vs' && clean !== 'versus' && clean !== 'today' && clean !== 'today\'s') { if (/^[\d.,%$<>=+\-−]+$/.test(w) || /^(?:above|below|over|under|between|up|down)$/.test(clean)) this.unread.push(w); else this.names.at(-1)!.push(w) }
      this.skip(w.length)
    }
  }
  private cut() { if (this.names.at(-1)!.length) this.names.push([]) }
  get said() { return this.names.filter(n => n.length).map(n => n.join(' ')) }
}
/** Written in capitals just as often, and not tickers in such a sentence. */
const KNOWN = new Set(['rsi', 'macd', 'adx', 'ema', 'sma', 'wma', 'hma', 'vwma', 'atr', 'cci', 'mfi', 'obv', 'vwap', 'sar', 'psar', 'bb', 'etf', 'etfs', 'us', 'ytd', 'rvol', 'dma', 'and', 'or', 'not'])

const ALERT = /^(?:please )?(?:(?:can you |could you )?(?:alert|notify|tell|warn|ping|remind|message|let) me(?: know)?|(?:set|create|make|add)(?: up)?(?: me)? an? alert|alert)(?: (?:when|whenever|if|once|as soon as|for|on|that))?(?= |$)/i
const TEST = /^(?:please )?(?:(?:back ?)?test(?: (?:a |the )?strategy)?:?(?: (?:that|to|of|for|on))? ?)?(?:(.*?) )?(buy(?:ing|s)?|(?:sell(?:ing)? )?short(?:ing)?)(?: (?:it|when|if|on|at|after|a|an|the))+ /i
const SELL = /[,;]? ?(?:\b(?:and|then) )*\b(?:sell(?:ing|s)?|exit(?:ing|s)?|cover(?:ing)?|get out|clos(?:e|ing) (?:it|the trade|the position))(?: (?:it|when|if|on|at|after|the|a|an))* /i
const SCREEN = new RegExp(`^(?:please )?(?:screen|scan)\\b|\\b(?:${WORDS}|etfs|gainers|losers|risers|fallers|large ?caps?)\\b|^(?:which|what)\\b`, 'i')
const COMPARE = /^(?:please )?compare\b|\b(?:vs\.?|versus|against|compared (?:with|to))\b/i

/** What a request asks for, or null if it is no request but, say, the name of a company. */
export function ask(text: string): Ask | null {
  const t = text.trim().slice(0, 300)
  if (t.length < 3 || !/[a-z]/i.test(t)) return null
  const test = TEST.exec(t)
  if (test) {
    const rest = t.slice(test[0].length), cut = SELL.exec(rest), tail = (s: string) => { let stop: number | undefined, target: number | undefined; const u = s.replace(/[,;]? ?(?:\b(?:and|with|or) )*(?:an? )?(?:(\d+(?:\.\d+)?) ?(?:%|percent) (stop(?: loss)?|target|take profit|profit target)|(stop(?: loss)?|target|take profit|profit target)(?: (?:of|at))? (\d+(?:\.\d+)?) ?(?:%|percent))/gi, (_, a, b, c, d) => { const v = +(a ?? d); if (/^stop/i.test(b ?? c)) stop = v; else target = v; return ' ' }); return { u, stop, target } }
    const a = tail(cut ? rest.slice(0, cut.index) : rest), b = tail(cut ? rest.slice(cut.index + cut[0].length) : ''), x = new Reader(a.u, 'test'), y = new Reader(b.u, 'test'), who = new Reader(test[1] ?? '', 'chart')
    if (x.conds.length || cut) { const names = [...who.said, ...x.said, ...y.said]; return { k: 'test', names, short: /short/i.test(test[2]), buy: x.conds, sell: y.conds, stop: a.stop ?? b.stop, target: a.target ?? b.target, interval: who.interval ?? x.interval ?? y.interval, unread: [...who.unread, ...x.unread, ...y.unread, ...[...who.inds, ...x.inds, ...y.inds].map(i => indicatorById.get(i.id)!.short)] } }
  }
  const al = ALERT.exec(t)
  if (al) { const r = new Reader(t.slice(al[0].length), 'alert'); return { k: 'alert', names: r.said, conds: r.conds, close: r.close, interval: r.interval, unread: [...r.unread, ...r.inds.map(i => indicatorById.get(i.id)!.short), ...r.also.map(tellAlso)] } }
  if (COMPARE.test(t)) { const r = new Reader(t.replace(/^(?:please )?compare\b/i, '').replace(/\b(?:vs\.?|versus|against|compared (?:with|to)|to)\b/gi, ','), 'compare'); if (r.said.length > 1 || /^(?:please )?compare\b/i.test(t)) return { k: 'compare', names: r.said, interval: r.interval, unread: [...r.unread, ...r.conds.map(describe)] } }
  if (SCREEN.test(t)) { const r = new Reader(t.replace(/^(?:please )?(?:screen|scan)(?: for)?\b/i, '').replace(/^(?:which|what)\b/i, ''), 'screen'); if (r.conds.length || r.also.length || r.src || /^(?:please )?(?:screen|scan|which|what|show|find|list)\b/i.test(t)) return { k: 'screen', src: r.src, conds: r.conds, also: r.also, interval: r.interval, unread: [...r.unread, ...r.said, ...r.inds.map(i => indicatorById.get(i.id)!.short)] } }
  const r = new Reader(t, '')
  if (r.conds.length || r.also.length) {
    if (r.said.length || r.inds.length) { const q = new Reader(t, 'alert'); return { k: 'alert', names: q.said, conds: q.conds, close: q.close, interval: q.interval, unread: [...q.unread, ...q.inds.map(i => indicatorById.get(i.id)!.short)] } }
    const q = new Reader(t, 'screen')
    return { k: 'screen', src: q.src, conds: q.conds, also: q.also, interval: q.interval, unread: q.unread }
  }
  // A company may be called like an interval or an indicator, so a lone word stays a search.
  if ((r.interval || r.inds.length) && (r.said.length || r.inds.length + +!!r.interval > 1 || /\b(?:chart|show|open|add|draw|plot|with)\b/i.test(t))) return { k: 'chart', names: r.said, inds: r.inds, interval: r.interval, unread: r.unread }
  return null
}

const short = (v: number) => (Math.abs(v) >= 1e12 ? `${+(v / 1e12).toFixed(2)} trillion` : Math.abs(v) >= 1e9 ? `${+(v / 1e9).toFixed(2)} billion` : Math.abs(v) >= 1e6 ? `${+(v / 1e6).toFixed(2)} million` : String(v))
/** A condition in words a visitor knows. */
export function tell(c: Cond): string {
  if (c.k === 'signal') return describe(c).replace(/^Signals: /, '')
  if (c.a.k === 'ind' && c.a.id === 'roc' && c.b.k === 'num') { const n = Number(c.a.p.len ?? 9); return `Change over ${n} ${n === 1 ? 'bar' : 'bars'} ${{ '>': 'is above', '<': 'is below' }[c.op as '>'] ?? 'crosses'} ${c.b.v}%` }
  if (c.a.k === 'price' && c.a.f === 'volume' && c.b.k === 'num') return `Volume ${c.op === '<' ? 'is below' : 'is above'} ${short(c.b.v)}`
  return describe(c)
}
export function tellAlso(a: Also): string {
  const w = a.op === '>' ? 'above' : 'below'
  return a.k === 'cap' ? `Market value ${w} ${short(a.v)}` : a.k === 'chg' ? `Change today ${w} ${a.v}%` : a.k === 'hi' ? (a.op === '>' ? `Within ${-a.v}% of the 250-bar high` : `More than ${-a.v}% below the 250-bar high`) : a.k === 'strength' ? `Strength ${w} ${a.v}` : a.op === '>' ? 'Rated Strong buy' : 'Rated Strong sell'
}
/** How an indicator is called with its settings. */
export const tellStudy = (s: Study): string => { const d = indicatorById.get(s.id)!, v = d.params.filter(p => p.k in s.p).map(p => s.p[p.k]); return v.length ? `${d.short} ${v.join(' ')}` : d.name }
