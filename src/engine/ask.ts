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
export type Ask = { /** words that were not understood */ unread: string[]; interval?: string; /** days, weeks or intervals were named that do not fit one bar size */ mixed?: true; /** a word such as "not" or "or" was left out, so the rest may mean the opposite */ turned?: true } & (
  | { k: 'screen'; /** sector or ready-made list */ src?: string; conds: Cond[]; also: Also[] }
  | { k: 'alert'; names: string[]; conds: Cond[]; /** judged on closed bars only */ close: boolean; /** two symbols have a condition each, which one alert cannot hold */ apart?: true }
  | { k: 'chart'; names: string[]; inds: Study[] }
  | { k: 'compare'; names: string[] }
  | { k: 'test'; names: string[]; /** sells short first */ short: boolean; buy: Cond[]; sell: Cond[]; stop?: number; target?: number; /** trailing stop */ trail?: number })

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
const NOISE = new RegExp(`^(?:the|a|an|its|their|his|of|for|in|on|at|is|are|was|be|been|being|that|which|who|whose|with|and|when|whenever|if|once|please|me|my|i|want|would like|like to|to|see|show|find|list|give|get|search|look|looking|open|chart|plot|add|draw|display|all|any|every|each|stock|price|prices|now|right now|currently|has|have|having|had|there|trading|trade|trades|it|they|gets|becomes|hits|makes|making|can|could|would|will|you|do|does|did|also|but|plus|where|whose|some|both|worth|valued|priced|costing|using|use|basis|strategy|${WORDS})$`)
const OSC: [RegExp, string, string][] = [
  [/macd histogram/, 'macd', 'hist'], [/macd signal(?: line)?/, 'macd', 'signal'], [/macd(?: line)?/, 'macd', 'line'], [/(?:relative strength index|rsi)/, 'rsi', 'v'], [/(?:average directional index|adx)/, 'adx', 'adx'], [/stoch(?:astic)?s?/, 'stoch', 'k'], [/stoch(?:astic)? rsi/, 'stochrsi', 'k'],
  [/(?:commodity channel index|cci)/, 'cci', 'v'], [/(?:money flow index|mfi)/, 'mfi', 'v'], [/relative volume|rvol/, 'rvol', 'v'], [/williams ?%? ?r/, 'willr', 'v'], [/vwap/, 'vwap', 'mid'], [/supertrend|super trend/, 'supertrend', 'v'], [/parabolic sar|psar/, 'psar', 'v'],
  [/upper bollinger(?: band)?s?|upper band/, 'bb', 'up'], [/lower bollinger(?: band)?s?|lower band/, 'bb', 'dn'], [/middle bollinger(?: band)?|middle band/, 'bb', 'mid'], [/bollinger(?: bands?)?|bb(?! ?[.\/])/, 'bb', ''], [/keltner(?: channels?)?/, 'kc', ''], [/donchian(?: channels?)?/, 'donchian', ''],
  [/ichimoku(?: cloud)?/, 'ichimoku', ''], [/atr percent/, 'natr', 'v'], [/(?:average true range|atr)/, 'atr', 'v'], [/obv|on balance volume/, 'obv', 'v'], [/volume profile/, 'vrvp', ''], [/pivots?(?: points)?/, 'pivots', ''], [/aroon/, 'aroon', 'osc'],
  [/(?:auto(?:matic)? )?support (?:and|&) resistance/, 'auto_sr', ''], [/(?:auto(?:matic)? )?trend ?lines?/, 'auto_tl', ''], [/(?:chart )?patterns?/, 'auto_patterns', ''], [/candle(?:stick)? patterns?/, 'auto_candles', ''], [/divergences?/, 'auto_div', ''], [/expected range/, 'auto_range', ''], [/(?:tested )?signals?/, 'auto_rules', ''],
  [/fib(?:onacci)?(?: retracements?| levels)?/, 'auto_fib', ''], [/smart money(?: structure)?|market structure/, 'auto_smc', ''],
]
/** Every indicator also answers to its full name. */
for (const d of INDICATORS) { const n = d.name.toLowerCase().replace(/ma$/, ' ma').replace(/[^a-z0-9 ]+/g, ' ').replace(/ +/g, ' ').trim(); if (n.length > 4 && !['ichimoku', 'bb', 'kc', 'donchian'].includes(d.id) && n !== 'volume' && n !== 'delta') OSC.push([new RegExp(n), d.id, d.plots[0]?.k ?? '']) }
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
/** "within 3% of the 20-day high", "near the 52-week low" */
const near = (but: string) => new RegExp(`^(?:(?:within |more than |less than |over |under )?\\d+(?:\\.\\d+)? ?(?:%|percent) (?:of|from|below|above|off|under|over)|near|close to)(?: (?:the|its|their|a|an))?(?: (?:(?:\\d{1,3} ?(?:day|week|month|year|bar|hour)s?|one year|yearly) )?lows?| ${but}\\d{1,3} ?(?:day|week|month|year|bar|hour)s? highs?)\\b`)
const NEAR = near('(?!52 week|1 year)'), NEAR_ANY = near('')
/** Something the screener knows that is not on a chart. */
type Left = Operand | { k: 'col'; c: Column }

/** The patterns as whole words at the front, made once. */
const WHOLE = new Map<string, RegExp>()

class Reader {
  conds: Cond[] = []; also: Also[] = []; inds: Study[] = []; names: string[][] = [[]]; unread: string[] = []; interval?: string; src?: string; close = false; mixed = false; /** two symbols, each with a condition of its own */ apart = false
  private s: string; private last: Left | null = null; private hint?: string; /** an unknown word was just read */ private odd = false; /** the right side of what was just read, for "price > SMA 50 > SMA 200" */ private chain: { at: number; o: Operand } | null = null; /** conditions read before a further name */ private told = 0; /** what the other half compared, for "sell when it is below again" */ private was: Cond | null = null
  /** `after` is the part read before, so that "sell when it goes above 70" still means the RSI. */
  constructor(private raw: string, private want: Ask['k'] | '', after?: Reader) {
    this.last = after?.last ?? null; const w = after?.conds.length === 1 ? after.conds[0] : null
    // "Sell when the price falls below" says nothing about an RSI.
    this.was = w?.k === 'cmp' && (w.a.k === 'price' || !/\b(?:price|closes?|stock|shares?)\b/i.test(raw)) ? w : null
    // "200-day" and "one-year" are two words each. "Coca-Cola" stays one.
    this.raw = raw.replace(/[‘’]/g, "'").replace(/(\d)-(?=[a-z])/gi, '$1 ').replace(new RegExp(`\\b(${PARTS})-(?=[a-z])`, 'gi'), '$1 ').replace(new RegExp(`-(?=(?:${PARTS})\\b)`, 'gi'), ' ').replace(/:(?=\s|$)/g, ' ,').replace(/,? s\.a\.b\. de c\.v\.?| \(publ\)/gi, '').replace(/([<>]=?)/g, ' $1 ').replace(/\b([A-Z])\. (?=[A-Z]\b|[A-Z][a-z])/g, '$1 ').replace(/,? (?:co\.?)?,? (?=ltd\b)/gi, ' ').replace(/, (?=(?:inc|ltd|corp|llc|plc|pbc|lp|l\.p|s\.a|n\.v)\b)/gi, ' ').replace(/(?: &| and) co(?:mpany|\.)?(?=[ ,]|$)/gi, '').replace(/\s+/g, ' ').trim()
    // "the 50-day and 200-day moving averages" are two averages.
    this.raw = this.raw.replace(/(\d)\/(?=\d{1,4}(?:\/\d{1,4})* ?(?:(?:day|week|bar)s? )?(?:simple |exponential )?(?:moving |averages?|avgs?|[sew]?mas?\b))/gi, '$1 and ')
    for (let was = ''; was !== this.raw;) { was = this.raw; this.raw = was.replace(/(?<![\d.$])(\d{1,4})( (?:day|week|bar)s?)?(?=(?:,? (?:and |or )?|, ?)\d{1,4}(?: (?:day|week|bar)s?)? ((?:(?:simple|exponential) )?(?:moving )?(?:averages?|avgs?)|[sew]?mas?)\b)/i, '$1$2 $3') }
    this.s = this.raw.toLowerCase()
    this.read()
    if (this.interval && this.hint && this.interval !== this.hint) this.mixed = true
    this.interval ??= this.hint
    this.apart = this.told > 0 && this.conds.length > this.told
  }
  /** Days, weeks or hours in the text say which bars are meant. */
  private size(k: string) { if (this.hint && this.hint !== k) this.mixed = true; this.hint ??= k }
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
    const m = /^(\$ ?)?([-−+]?(?:\d[\d,]*(?:\.\d+)?|\.\d+))(?: ?(%|percent(?![a-z])|(?:k|mn|m|bn|b|t|thousand|million|billion|trillion)(?![a-z])))?( ?(?:\$|dollars?|bucks|usd)(?![a-z]))?(?! ?(?:\$|dollars?|bucks|usd))(?![\d.]*[a-z])/.exec(this.s)
    if (!m) return null
    this.skip(m[0].length)
    const pct = /^(%|p)/.test(m[3] ?? '')
    return { v: +m[2].replace(/,/g, '').replace('−', '-') * (pct ? 1 : SCALE[m[3]] ?? 1), pct, money: !!(m[1] || m[4]) }
  }
  /** Moving averages: "50-day average", "EMA 20", "200 DMA". After a comparison also just "200 day". */
  private average(after: boolean): Operand | null {
    const unit = (u?: string) => { if (u && /^w/.test(u)) this.size('1W'); else if (u && /^d/.test(u)) this.size('1D'); else if (u && /^mo/.test(u)) this.size('1M'); else if (u && /^h/.test(u)) this.size('1h') }
    let m = this.eat(new RegExp(`(\\d{1,4}) ?(${UNIT})? ?(simple|exponential|weighted|hull)? ?(?:(?:moving )?(?:average|avg)|d?ma|(sma|ema|wma|hma|vwma))s?(?: line)?`))
    if (m) { unit(m[2] ?? (/dma/.test(m[0]) ? 'd' : undefined)); return ind(AVG[m[3] ?? m[4] ?? ''] ?? 'sma', 'v', { len: +m[1] }) }
    m = this.eat(/(sma|ema|wma|hma|vwma|ma|(?:(simple|exponential|weighted|hull) )?moving averages?(?: of)?) ?\(?(\d{1,4})\)?/)
    if (m) return ind(AVG[m[2] ?? m[1]] ?? 'sma', 'v', { len: +m[3] })
    m = this.eat(/(sma|ema|wma|hma|vwma)|(?:(simple|exponential|weighted|hull) )?moving averages?/)
    if (m) return ind(AVG[m[1] ?? m[2] ?? ''] ?? 'sma', 'v')
    if ((m = this.eat(after ? /(\d{2,4}) ?(day|week)s?(?! (?:highs?|lows?|ago|range|change|return))/ : /(\d{2,4}) ?(day|week)(?= (?:line )?(?:is |are )?(?:cross|above|below|over|under|rises|falls|goes|moves|breaks))/))) { unit(m[2]); return ind('sma', 'v', { len: +m[1] }) }
    return null
  }
  /** "the 20-day high", "the lowest low of the last 10 bars", "yesterday's high". The bar itself does not count, or nothing could be above it. */
  private extreme(): Operand | null {
    const unit = '(day|week|month|year|hour|bar)s?', many = '(?:(?:the )?(?:last|past|previous|prior) )?'
    const a = this.eat(/(?:yesterday's|(?:previous|prior|last) (?:day|session)(?:'s)?) (high|low)/), b = a ? null : this.eat(new RegExp(`${many}(\\d{1,3}|one) ?${unit}(?:'s)? (high|low)s?(?: price)?`)), c = a || b ? null : this.eat(new RegExp(`(high|low)(?:est)?(?: (?:high|low|price|close))? (?:of|in|over|for) ${many}(\\d{1,3}) ${unit}`))
    if (!a && !b && !c) return null
    const n = a ? 1 : +(b ? b[1].replace('one', '1') : c![2]), u = a ? 'day' : b ? b[2] : c![3], up = /^high/.test(a ? a[1] : b ? b[3] : c![1])
    if (u !== 'bar') this.size(u === 'hour' ? '1h' : '1D')
    return ind('prior', up ? 'up' : 'dn', { len: Math.min(1000, Math.max(1, u === 'week' && n === 52 ? 250 : n * ({ week: 5, month: 21, year: 250 }[u] ?? 1))) })
  }
  private operand(after = false): Left | null {
    const from = [this.raw, this.s, this.hint] as const
    if (this.eat(/average volume/)) return ind('vol', 'ma')
    const x = after ? this.extreme() : null
    if (x) return x
    const a = this.average(after)
    if (a) return a
    if (this.eat(/market (?:cap(?:itali[sz]ation)?|value)|company value/)) return { k: 'col', c: 'cap' }
    if (this.eat(/(?:relative )?strength(?: rank)?(?! index)/)) return { k: 'col', c: 'strength' }
    if (this.eat(/(?:daily |day )?change(?: today)?/)) return { k: 'col', c: 'chg' }
    if (this.eat(/volume(?! (?:profile|delta|weighted|oscillator|price))/)) return price('volume')
    if (this.eat(/(?:the )?(?:closing )?price|(?:the )?close/)) return price()
    for (const f of ['high', 'low', 'open']) if (this.eat(new RegExp(`(?:the )?(?:day's |daily )?${f}(?= (?:is|above|below|over|under|crosses))`))) return price(f)
    // "14-day RSI". After a comparison the number is the limit: "under 30 RSI".
    const n = this.sign(after ? /^(\d{1,3}) ?(?:days?|bars?|periods?) (?=[a-z])/ : /^(\d{1,3}) ?(?:days?|bars?|periods?)? (?=[a-z])/)
    for (const [re, id, plot] of OSC) {
      if (!this.eat(re)) continue
      const d = indicatorById.get(id)!, ints = d.params.filter(p => p.type === 'int' || p.type === 'float'), p: Params = {}
      if (n && ints[0]) p[ints[0].k] = +n[1]
      else if (ints.length) { const m = this.eat(/\(?\d{1,3}(?:\.\d+)?(?:(?:, ?| )\d{1,3}(?:\.\d+)?){0,3}\)?(?! ?(?:%|days?|min|hour|bars|or\b))/); m?.[0].match(/\d+(?:\.\d+)?/g)!.forEach((v, i) => { if (ints[i]) p[ints[i].k] = +v }) }
      return ind(id, plot, p)
    }
    ;[this.raw, this.s, this.hint] = from
    return null
  }
  private op(): Op | 'btw' | 'rise' | 'fall' | null {
    const at = () => this.want === 'alert' && /^at \$? ?\d[\d.,]*(?! ?(?:%|percent|[ap]m\b)|[\d:])/.test(this.s) && !!this.eat(/at/)
    if (at()) return 'x'
    this.eat(/(?:is|are|was|has|have|stays?|trades?|trading|sits?|currently|now|be|to be|it|its|price|a|an|the|of|at(?! (?:least|most|or)))(?: (?:now|currently|trading))?(?: (?:well|just|way|far))?/)
    this.eat(/(?:well|just|way|far)(?= (?:above|below|over|under)\b)/)
    if (at()) return 'x'
    if (this.eat(/between/)) return 'btw'
    const verb = 'cross(?:es|ed|ing)?|breaks?|broke|breaking|goes|go|going|moves?|moving|gets?|comes?|turns?', up = 'rises?|rising|rose|climbs?|jumps?|recovers?', dn = 'falls?|falling|fell|drops?|dropped|dips?|sinks?|slips?'
    let m = this.eat(new RegExp(`(?:clos(?:es?|ed|ing)) (?:back )?(above|over|below|under)`))
    if (m) { this.close = true; const o = /above|over/.test(m[1]); return this.want === 'screen' ? (o ? '>' : '<') : o ? 'xup' : 'xdn' }
    if (this.eat(new RegExp(`(?:${verb}|${up}|moves? up)(?: (?:back|up|out))* (?:above|over|past|through|to)|crosses up|breaks? out(?: above)?`))) return 'xup'
    if (this.eat(new RegExp(`(?:${verb}|${dn}|moves? down)(?: (?:back|down|out))* (?:below|under|to)|crosses down|breaks? down(?: below)?`))) return 'xdn'
    if (this.eat(/hits?|reach(?:es)?|touch(?:es)?|cross(?:es|ing)?|gets to/)) return 'x'
    if (this.eat(/(?:at least|not below|(?:no|not) less than|at or (?:above|over)|(?:above|over) or at|(?:greater|more|higher) than or equal(?: to)?)/)) return '>'
    if (this.eat(/(?:at most|not above|(?:no|not) more than|at or (?:below|under)|(?:below|under) or at|(?:less|lower) than or equal(?: to)?)/)) return '<'
    if (this.eat(/above|over|(?:greater|higher|more|bigger|larger) th[ae]n|exceeds?|exceeding/) || this.sign(/^>=?/)) return '>'
    if (this.eat(/bell?ow|under|(?:less|lower|smaller|fewer) th[ae]n|beneath/) || this.sign(/^<=?/)) return '<'
    if ((m = this.eat(new RegExp(`(?:${up}|goes up|going up)(?= (?:for )?\\d+ ${UNIT}\\b)`)))) return 'rise'
    if ((m = this.eat(new RegExp(`(?:${dn}|goes down|going down)(?= (?:for )?\\d+ ${UNIT}\\b)`)))) return 'fall'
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
    const odd = this.odd, shut = this.close; this.close = false
    const link = this.chain?.at === this.s.length && /^[<>]/.test(this.s) ? this.chain.o : null
    const back = [this.raw, this.s, this.hint] as const, left = link ?? this.operand(), mid = [this.raw, this.s] as const, op = this.op(), closes = this.close, undo = () => { this.close = shut; if (left) [this.raw, this.s] = mid; else [this.raw, this.s, this.hint] = back }
    const alone = () => { if (!left) return false; this.study(left); return true }
    if (!op) { undo(); return alone() }
    this.close ||= shut
    if (op === 'rise' || op === 'fall') { this.eat(/for/); const n = this.number()!; { const k = { d: '1D', w: '1W', h: '1h', mo: '1M' }[/^(?:mo|[dwh])/.exec(this.s)?.[0] ?? '']; if (k) this.size(k) } this.eat(new RegExp(`${UNIT}(?: (?:in a row|straight|running|in succession))?`)); this.conds.push(cmp(left && left.k !== 'col' ? left : price(), op, num(n.v))); return true }
    const own = this.eat(/(?:both )?(?:its|their|the|a|an)(?: own)?|both/), known = own && (!left || left.k === 'price') ? this.sign(/^(20|50|100|150|200)(?= ?(?:$|[,;.]|and\b|with\b|but\b))/) : null
    // "above the 200" is the average. Without "the" it is a price.
    if (known && op !== 'btw') { const l = left ?? price(); this.last = l; return this.put(l, op, ind('sma', 'v', { len: +known[1] })) }
    const line = left && left.k === 'ind' ? left : this.last?.k === 'ind' ? this.last : null
    if (line && this.eat(/(?:own )?signal(?: line)?/)) { const plot = indicatorById.get(line.id)?.plots.find(p => /^sig/.test(p.k))?.k; if (plot) { this.last = line; return this.put(line, op === 'btw' ? 'x' : op, { ...line, plot }) } }
    // An average or another line stands for itself. A bare number belongs to what was talked about last.
    if (this.eat(/average(?! (?:true|directional))/) && left?.k === 'price' && left.f === 'volume') { this.eat(/volume/); return this.put(left, op === 'btw' ? '>' : op, ind('vol', 'ma')) }
    let line2 = this.operand(true)
    if (line2?.k === 'ind' && line2.id === 'sma' && left?.k === 'price' && left.f === 'volume') line2 = ind('vol', 'ma', line2.p.len ? { ma: line2.p.len } : {})
    if (line2?.k === 'ind' && !line2.plot && !this.lines(line2.id, op)) { if (!left && this.want !== 'test' && (line2.id === 'auto_sr' || line2.id === 'auto_tl') && (op === 'xup' || op === 'xdn')) { this.conds.push({ k: 'signal', id: line2.id, p: {}, sig: op === 'xup' ? 'up' : 'dn' }); return true } if (!left && line2.id === 'ichimoku' && op !== 'btw' && op !== 'x') { const o = op === '>' || op === 'xup' ? '>' : '<'; this.conds.push(cmp(price(), o, { ...line2, plot: 'a' }), cmp(price(), o, { ...line2, plot: 'b' })); return true } undo(); return alone() }
    // A channel that includes the bar itself has nothing above it, so the bars before count.
    if (line2?.k === 'ind' && line2.id === 'donchian' && line2.plot !== 'mid') line2 = { ...line2, id: 'prior', p: line2.p.len ? { len: line2.p.len } : {} }
    if (line2 && line2.k !== 'col' && op !== 'btw') {
      if (line2.k === 'ind' && line2.id === 'vol' && !left) return this.put(price('volume'), op, line2)
      const l = left ?? price(), ma = (o: Left | null) => o?.k === 'ind' && /^(?:sma|ema|wma|hma|vwma)$/.test(o.id)
      this.last = l
      // "above its 50 and 200-day averages"
      if (ma(line2)) {
        const at = [this.raw, this.s, this.hint] as const, more = this.eat(/(?:,? ?and|,)(?: (?:its|their|the))?/) ? this.average(true) : null
        if (more?.k === 'ind' && more.id === (line2 as { id: string }).id && more.p.len && !/^ ?(?:is|are|above|below|over|under|cross|[<>])/.test(this.s)) this.put(l, op, more)
        else [this.raw, this.s, this.hint] = at
      }
      const b = line2.k === 'ind' && !line2.plot ? { ...line2, plot: op === '<' || op === 'xdn' ? 'dn' : 'up' } : line2
      this.chain = { at: this.s.length, o: b }
      return this.put(l, op, b)
    }
    const n = /^\d+ ?(?:days?|weeks?|months?|years?|bars?)\b/.test(this.s) ? null : this.number()
    if (!n) {
      const w = this.was
      if (w?.k === 'cmp' && op !== 'btw' && !['rise', 'fall'].includes(w.op) && (!left || (left.k === 'price' && w.a.k === 'price') || (left.k === 'ind' && w.a.k === 'ind' && left.id === w.a.id)) && this.sign(/^(?:(?:it|that|this|them|there|the (?:line|average|level))\b ?)?(?:again ?)?(?=$|[,;.]|and\b)/)) return this.put(w.a, op, w.b)
      // "falls below" and then nothing: no company is called that.
      if (!left && (op === 'xup' || op === 'xdn') && /^(?:$|[,;.])/.test(this.s)) { this.unread.push(back[0].slice(0, back[0].length - this.raw.length).trim()); this.close = shut; return true }
      undo(); return alone()
    }
    // "PE below 15": the number belongs to a word that is not known, not to the price.
    if (!left && odd && this.want === 'screen' && !n.money) { this.unread.push(back[0].slice(0, back[0].length - this.raw.length).trim()); return true }
    // "over 5 million volume", "over 10 billion market cap", "over 10 billion"
    let by: RegExpExecArray | null = null
    const noun: Left | null = left ? null : this.eat(/(?:in )?(?:average )?(?:volume|shares)(?: traded)?/) ? price('volume') : this.eat(/(?:in )?market (?:cap(?:itali[sz]ation)?|value)|(?:dollar )?companies/) || (this.want === 'screen' && n.v >= 1e8 && !this.last) ? { k: 'col', c: 'cap' } : (by = this.eat(/(rsi|adx|cci|mfi)/)) ? ind(by[1], by[1] === 'adx' ? 'adx' : 'v') : null
    if (!left && !noun && this.want !== 'screen' && n.v >= 1e9 && !this.last) { this.unread.push(back[0].slice(0, back[0].length - this.raw.length).trim()); return true }
    let l: Left = left ?? noun ?? (n.money || closes ? price() : this.last ?? price())
    // "or lower" after "below 30" adds nothing.
    this.eat(op === '<' || op === 'xdn' ? /or (?:lower|less|below|under)/ : /or (?:higher|more|above|over|better)/)
    if (n.pct && l.k === 'price' && l.f === 'close') { undo(); return alone() }
    if (n.pct && l.k === 'ind' && l.id === 'atr') l = ind('natr', 'v', l.p)
    if (l.k === 'ind' && !l.plot) { undo(); return alone() }
    this.last = l; if (closes && l.k === 'price') this.close = true
    if (op === 'btw') { if (!this.eat(/and|to/) && !this.sign(/^[-–]/)) { undo(); return alone() } const z = this.number(); if (!z) { undo(); return alone() } return this.put(l, '>', num(Math.min(n.v, z.v))) && this.put(l, '<', num(Math.max(n.v, z.v))) }
    return this.put(l, op, num(n.v))
  }
  /** Whether an indicator has a line that a price can be above or below. */
  private lines(id: string, op: string) { return indicatorById.get(id)!.plots.some(p => p.k === (op === '<' || op === 'xdn' ? 'dn' : 'up')) }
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
    this.eat(up ? /or (?:more|higher|better)/ : /or (?:more|worse|lower)/)
    const quick = this.sign(/^(?:in|over|within|during|for)?(?: the)? ?(?:last|past)? ?(?:\d{1,3}|an?|one)? ?(?:minutes?|mins?|hours?|hrs?)\b/)
    if (quick) { this.unread.push(back[0].slice(0, back[0].length - this.raw.length).trim()); return true }
    const p = this.eat(/(today|on the day|in a day|this session)|(?:in|over|for|within|during|since)?(?: the)? ?(?:last|past|this|a|one)? ?(?:(\d{1,3}) )?(day|week|month|quarter|year)s?(?! to date)|(year to date|ytd)/)
    if (!n && !p) { [this.raw, this.s] = back; return false }
    if (/^(?:from|off|below) (?:(?:its|their|the|a)(?: own)? )?(?:(?:52 week|1 year|all time|yearly|recent|session)s? )?(?:highs?|lows?|tops?|peaks?|bottoms?)\b/.test(this.s)) { [this.raw, this.s] = back; if (up || !n) return false; this.eat(/(?:is |are |has |have )?(?:down|off|fallen|fell|lower|dropped)(?: by)?/); return this.state() }
    const days = !p || p[1] ? 1 : p[4] ? 0 : (+(p[2] ?? 1)) * { day: 1, week: 5, month: 21, quarter: 63, year: 250 }[p[3] as 'day']
    if (!days || days > 280) { [this.raw, this.s] = back; return false }
    const v = (up ? 1 : -1) * Math.abs(n?.v ?? 0), op = up !== !!less ? '>' : '<'
    if (days === 1 && this.want === 'screen') this.also.push({ k: 'chg', op, v })
    else { this.conds.push(cmp(ind('roc', 'v', { len: days }), op, num(v))); this.size('1D') }
    if (less) this.conds.push(cmp(ind('roc', 'v', { len: days }), up ? '>' : '<', num(0)))
    return true
  }
  private state(): boolean {
    const rsi = (op: Op, v: number) => this.conds.push(cmp(ind('rsi', 'v'), op, num(v))), sma = (len: number) => ind('sma', 'v', { len })
    let m
    if (this.eat(/oversold/)) return !!rsi('<', 30)
    if (this.eat(/overbought/)) return !!rsi('>', 70)
    if (this.eat(/(?:unusual|unusually high|heavy|high|huge|strong)(?: trading)? volume|volume spikes?/)) return !!this.conds.push(cmp(ind('rvol', 'v'), '>', num(2)))
    if (this.eat(/(?:below average|low) volume/)) return !!this.conds.push(cmp(ind('rvol', 'v'), '<', num(1)))
    if (this.eat(/above average volume/)) return !!this.conds.push(cmp(ind('rvol', 'v'), '>', num(1)))
    if (this.eat(/(?:in )?(?:an |a )?(?:strong )?up ?trends?|trending up/)) return !!this.conds.push(cmp(price(), '>', sma(50)), cmp(sma(50), '>', sma(200)))
    if (this.eat(/(?:in )?(?:an |a )?(?:strong )?down ?trends?|trending down/)) return !!this.conds.push(cmp(price(), '<', sma(50)), cmp(sma(50), '<', sma(200)))
    if (this.eat(/trending/)) return !!this.conds.push(cmp(ind('adx', 'adx'), '>', num(30)))
    if (this.want === 'screen' || this.want === '') {
      if (this.eat(/(?:rated )?(?:a )?strong buys?/)) return !!this.also.push({ k: 'rating', op: '>', v: 0.5 })
      if (this.eat(/(?:rated )?(?:a )?strong sells?/)) return !!this.also.push({ k: 'rating', op: '<', v: -0.5 })
      const high = '(?:(?:its|their|the|a)(?: own)? )?(?:(?:52 week|1 year|one year|yearly|year\'s) )?highs?'
      if ((m = this.eat(new RegExp(`(?:within|(?:no|not) more than|less than|at most|under) (\\d+(?:\\.\\d+)?) ?(?:%|percent) (?:of|from|below|off|under) ${high}`)))) return !!this.also.push({ k: 'hi', op: '>', v: -m[1] })
      if ((m = this.eat(new RegExp(`(?:more than |at least |over )?(\\d+(?:\\.\\d+)?) ?(?:%|percent) (?:below|under|off|from) ${high}`)))) return !!this.also.push({ k: 'hi', op: '<', v: -m[1] })
      if (this.eat(/(?:at )(?:a |an |their |its )?(?:52 week|1 year|one year|yearly) highs?/)) return !!this.also.push({ k: 'hi', op: '>', v: -1 })
      if (this.eat(new RegExp(`(?:near|close to) ${high}`))) return !!this.also.push({ k: 'hi', op: '>', v: -2 })
      if (this.eat(/(?:the )?strong(?:est)?(?=(?: [a-z]+){0,3} (?:stocks|companies|shares))/)) return !!this.also.push({ k: 'strength', op: '>', v: 89 })
      if (this.eat(/(?:the )?weak(?:est)?(?=(?: [a-z]+){0,3} (?:stocks|companies|shares))/)) return !!this.also.push({ k: 'strength', op: '<', v: 11 })
    }
    for (const [re, id] of SIGNALS) if (this.eat(re)) return !!this.conds.push(rule(id))
    // "at a new 20-day high", "breaks its 20-day high"
    const back = [this.raw, this.s, this.hint] as const
    this.eat(/(?:at|hits?|hitting|mak(?:es?|ing)|made|reach(?:es|ed|ing)?|sets?|setting|breaks?|breaking|broke|clears?|takes? out)(?= )/); this.eat(/(?:a|an|its|their|the)(?= )/)
    for (const [re, id] of SIGNALS) if (this.eat(re)) return !!this.conds.push(rule(id))
    this.eat(/new(?= )/)
    const x = this.extreme()
    if (x) return !!this.conds.push(cmp(price(), x.k === 'ind' && x.plot === 'up' ? '>' : '<', x))
    ;[this.raw, this.s, this.hint] = back
    return false
  }
  private list(): boolean {
    if (this.want && this.want !== 'screen') return false
    for (const [re, id] of LISTS) if (this.eat(new RegExp(`(?:(?:the )?(?:${re.source})(?: sector)? (?:${WORDS}|sector))|(?:from|in|within) (?:the )?(?:${re.source})(?: sector)?`))) { if (this.src && this.src !== id) this.unread.push(this.src); this.src = id; return true }
    for (const [re, id] of MARKETS) if (this.eat(re)) { if (this.src && this.src !== id) this.unread.push(this.src); this.src = id; return true }
    return !!this.eat(/s&p(?: ?500)?(?: (?:stocks|companies|shares|members))/)
  }
  private bars(): boolean {
    const was = this.raw.replace(/^(?:on |using )?(?:the |a |an )?/i, '')
    const end = '(?: (?:charts?|bars?|candles?|candlesticks?|timeframe|interval|time frame))', on = '(?:on |using )?(?:the |a |an )?'
    let m = this.eat(new RegExp(`${on}(daily|weekly|monthly|hourly)${end}?`))
    const use = (k: string) => { if (this.interval && this.interval !== k) this.mixed = true; this.interval = k; return true }
    if (m) return use({ daily: '1D', weekly: '1W', monthly: '1M', hourly: '1h' }[m[1]]!)
    m = this.eat(new RegExp(`${on}(\\d{1,3}) ?(m|mins?|minutes?|h|hrs?|hours?)${end}?`)) ?? this.eat(new RegExp(`${on}(\\d{1,2})(d|w)${end}?`)) ?? this.eat(new RegExp(`${on}(\\d{1,2}) ?(d|days?|w|weeks?|months?)${end}`))
    if (!m) return false
    const n = +m[1], u = m[2]
    if (u === 'm' && /^\d+ ?M/.test(was)) return use(`${n}M`)
    return use(/^mo/.test(u) ? `${n}M` : /^m/.test(u) ? (n % 60 ? `${n}m` : `${n / 60}h`) : /^h/.test(u) ? `${n}h` : /^d/.test(u) ? `${n}D` : `${n}W`)
  }
  private read() {
    let word = ''
    for (let guard = 0; this.s && guard < 400; guard++) {
      if (this.sign(/^[,;.!?"()]+/) || this.sign(/^(?:&|\+)(?= )/)) { this.cut(); continue }
      // The company, not three minutes.
      if (/^on 3M(?! ?(?:chart|bars|candles))\b/.test(this.raw)) this.skip(3)
      if (/^3M(?! ?(?:chart|bars|candles))\b/.test(this.raw) || (/^3m(?! ?(?:chart|bars|candles))\b/.test(this.raw) && !(this.want === 'compare' ? this.names.at(-1)! : this.names[0]).length && this.want !== 'screen')) { this.names.at(-1)!.push('3M'); this.skip(2); continue }
      // How near a price is to a high or low is only known for the high of a year, and only in the screener.
      const far = this.sign(this.want === 'screen' || !this.want ? NEAR : NEAR_ANY)
      if (far) { this.unread.push(far[0]); continue }
      const index = this.want === 'screen' ? null : this.eat(/s&p ?500|s&p|nasdaq(?:[ -]?100| composite)?|russell ?2000|dow(?: jones)?/)
      if (index) { this.names.at(-1)!.push(index[0].toUpperCase()); continue }
      // A word in capitals inside a sentence is a ticker, even when it is also a common word: "alert me when NOW falls".
      const w = /^\S+?(?=[,;!?"()]|\.(?:\s|$)|\s|$)/.exec(this.raw)?.[0] ?? this.raw, caps = /^[A-Z][A-Z.\-]*$/.test(w) && w !== 'I' && !KNOWN.has(w.toLowerCase())
      if (caps) { this.names.at(-1)!.push(w); this.skip(w.length); continue }
      // Relations the rules cannot express. Ignoring them would turn the meaning around.
      if (!/^(?:no|not) (?:(?:more|less) than|above|below)\b/.test(this.s) && (word = this.eat(/or|then|not|no|non|don't|doesn't|didn't|haven't|hasn't|won't|cannot|can't|wasn't|weren't|nor|without|except|unless|never|either|neither|isn't|aren't|excluding/)?.[0] ?? '')) { this.unread.push(word); continue }
      if (this.change() || this.state() || this.list() || this.bars() || this.compare()) { this.odd = false; continue }
      const clean = w.toLowerCase()
      if (/^(?:us|american)$/.test(clean) && !new RegExp(`^\\S+ (?:${WORDS}|market)\\b`).test(this.s)) { this.names.at(-1)!.push(w); this.skip(w.length); continue }
      // Words of a question, and no company: "does the golden cross work".
      const asks = this.sign(/^(?:how(?: (?:well|good|often|much|many))?|why|should|works?(?= (?:on|for|with|in|at)\b|[?.!]?$))(?![\w'])/)
      if (asks) { this.unread.push(asks[0]); continue }
      if (/^(?:sell|buy|go|tell|hold)$/.test(clean) && (!this.names.at(-1)!.length || clean === 'sell')) { this.unread.push(w); this.skip(w.length); continue }
      if (/^(?:and|vs|versus|with|on)$/.test(clean)) this.cut()
      // "Trade Desk", "Bank of America"
      if (clean === 'trade' && /^trade desk\b/.test(this.s)) { this.names.at(-1)!.push(w); this.skip(w.length); continue }
      if (clean === 'of' && this.names.at(-1)!.length && /^bank/i.test(this.names.at(-1)!.at(-1)!)) { this.names.at(-1)!.push(w); this.skip(w.length); continue }
      if (!NOISE.test(clean) && clean !== 'vs' && clean !== 'versus' && clean !== 'today' && clean !== 'today\'s') { if (/^[\d.,%$<>=+\-−]+$/.test(w) || /^(?:above|below|over|under|between|up|down)$/.test(clean)) this.unread.push(w); else { if (!this.names.at(-1)!.length && this.names.length > 1) this.told = this.conds.length; this.names.at(-1)!.push(w); this.odd = true } } else if (!/^(?:is|are|of|a|an|the|ratio)$/.test(clean)) this.odd = false
      this.skip(w.length)
    }
  }
  private cut() { if (this.names.at(-1)!.length) this.names.push([]) }
  get said() { return this.names.filter(n => n.length).map(n => n.join(' ').replace(/^\$(?=[a-z])/i, '')) }
}
/** Written in capitals just as often, and not tickers in such a sentence. */
const KNOWN = new Set(['rsi', 'macd', 'adx', 'ema', 'sma', 'wma', 'hma', 'vwma', 'atr', 'cci', 'mfi', 'obv', 'vwap', 'sar', 'psar', 'bb', 'etf', 'etfs', 'us', 'ytd', 'rvol', 'dma', 'and', 'or', 'not'])

const ALERT = /^(?:please )?(?:(?:can you |could you )?(?:alert|notify|tell|warn|ping|remind|message|text|email|let) me(?: know)?|(?:set|create|make|add)(?: up)?(?: me)?(?: an?)?(?: price)? alert|alert)(?: (?:when|whenever|if|once|as soon as|each time|every time|for|on|that))?(?= |$)/i
const TEST = /^(?:please )?(?:(?:back ?)?test(?: (?:a |the )?strategy)?:?(?: (?:that|to|of|for|on))? ?)?(?:(.*?) )?(buy(?:ing|s)?|(?:go(?:ing)? )?long(?![ -]term)|(?:sell(?:ing)? |go(?:ing)? )?short(?:ing)?(?! (?:interest|term|float|ratio|squeeze)))(?:(?: (?:it|when|whenever|if|on|at|after|a|an|the))+ |((?: (?!when|if|sell)\S+){1,8}?)? (?:(?:when|whenever|if|(?:on|at|after)(?: (?:an?|the))?) |(?=(?:rsi|macd|close|price|above|below|oversold|overbought)\b)))/i
const SELL = /[,;]? ?(?:\b(?:and|then) )*\b(?:sell(?:ing|s)?|exit(?:ing|s)?|cover(?:ing)?|get out|clos(?:e|ing) (?:it|the trade|the position))(?: (?:it|when|if|on|at|after|the|a|an))* /i
const SCREEN = new RegExp(`^(?:please )?(?:screen|scan)\\b|\\b(?:${WORDS}|etfs|gainers|losers|risers|fallers|large ?caps?)\\b|^(?:which|what)\\b`, 'i')
const COMPARE = /^(?:please )?compare\b|\b(?:vs\.?|versus|against|compared (?:with|to))\b/i

/** Words that turn the meaning round. Without them a request would do something else. */
const TURNS = /^(?:or|not|no|non|without|except|unless|never|either|neither|nor|excluding|then|(?:is|are|do|does|did|has|have|wo|ca|was|were)n't|cannot)$/
const shorts = (a: Study[]) => a.map(i => indicatorById.get(i.id)!.short)
/** What every kind of request carries: the bar size, and what was left out. */
function rest(rs: Reader[], more: string[] = []): Pick<Ask, 'interval' | 'unread' | 'mixed' | 'turned'> {
  const all = rs.flatMap(r => r.interval ?? []), unread = rs.flatMap(r => r.unread)
  return { interval: all[0], unread: [...unread, ...more], ...(rs.some(r => r.mixed) || new Set(all).size > 1 ? { mixed: true } : {}), ...(unread.some(u => TURNS.test(u)) ? { turned: true } : {}) }
}

const PCT = '(\\d+(?:\\.\\d+)?) ?(?:%|percent)', LEAVE = '(stop(?: loss)?|target|take profit|profit target)', LEAD = '[,;]? ?(?:\\b(?:and|with|or) )*(?:an? )?'
const TRAIL = new RegExp(`${LEAD}(?:${PCT} trailing stop(?: loss)?|trailing stop(?: loss)?(?: (?:of|at))? ${PCT})`, 'gi'), EXIT = new RegExp(`${LEAD}(?:${PCT} ${LEAVE}|${LEAVE}(?: (?:of|at))? ${PCT})`, 'gi')
interface Exits { text: string; stop?: number; target?: number; trail?: number }
/** Takes "5% stop", "target of 20%" and "trailing stop 8%" out of a text. */
function exits(text: string): Exits {
  const x: Exits = { text: '' }
  x.text = text.replace(TRAIL, (_, a, b) => { x.trail = +(a ?? b); return ' ' }).replace(EXIT, (_, a, b, c, d) => { x[/^stop/i.test(b ?? c) ? 'stop' : 'target'] = +(a ?? d); return ' ' })
  return x
}
/** "sell when up 10%" means since the purchase, unless a time is given. */
const gain = (text: string, short: boolean) => text
  .replace(new RegExp(`(?:^|(?<= ))(?:it(?:'s| is| has)? )?(up|gains?|rises?|down|drops?|falls?|loses?)(?: by)? ${PCT}(?! (?:in|over|within|today|this|from|on)\\b)`, 'gi'), (_, w, n) => `${/^(?:up|g|r)/i.test(w) !== short ? 'target' : 'stop'} ${n}%`)
  .replace(new RegExp(`${PCT} (?:profit|gain)`, 'gi'), '$1% target').replace(new RegExp(`${PCT} loss`, 'gi'), '$1% stop').replace(/(%(?: (?:stop|target))?) or (?=(?:stop|target|\d))/gi, '$1 ')

const MACD = /\b(?:an? )?macd cross(?:over|es|ing)?(?= ?(?:$|[,;]| (?:and|with|stop|target|or)\b))/gi, macd = (up: boolean) => `macd crosses ${up ? 'above' : 'below'} macd signal`
/** "buy when ..., sell when ..." in either order. */
function trade(text: string): Ask | null {
  const t = text.replace(/([<>]=?)/g, ' $1 ').replace(/ +/g, ' '), m = TEST.exec(t)
  if (!m) return null
  const short = /short/i.test(m[2]), after = t.slice(m[0].length), before = (m[1] ?? '').replace(/(?:^| )(?:go|going|sell|selling)$/i, ''), cut = SELL.exec(after), first = !cut && !short && /^(?:sell|exit)\b/i.test(before) ? SELL.exec(`${before} `) : null
  // "Buy on a MACD cross, sell on a MACD cross": each side has its own direction.
  const sided = (s: string, up: boolean) => s.replace(MACD, macd(up))
  const enter = exits(sided(cut ? after.slice(0, cut.index) : after, !short)), leave = exits(gain(sided(cut ? after.slice(cut.index + cut[0].length) : first ? before.slice(first[0].length).replace(/[,;]? ?(?:and|then)?$/, '') : '', short), short))
  // What leaves may speak of what entered: "sell when it goes above 70".
  const x = new Reader(enter.text, 'test'), y = new Reader(leave.text, 'test', x), who = new Reader(first ? '' : [before, m[3]].filter(Boolean).join(' , '), 'chart'), rs = [who, x, y]
  if (!x.conds.length && !cut) return null
  const trail = enter.trail ?? leave.trail
  return { k: 'test', names: rs.flatMap(r => r.said), short, buy: x.conds, sell: y.conds, stop: enter.stop ?? leave.stop, target: enter.target ?? leave.target, ...(trail ? { trail } : {}), ...rest(rs, [...who.conds.map(describe), ...rs.flatMap(r => shorts(r.inds))]) }
}
const alert = (r: Reader): Ask => ({ k: 'alert', names: r.said, conds: r.conds, close: r.close, ...(r.apart ? { apart: true } : {}), ...rest([r], [...shorts(r.inds), ...r.also.map(tellAlso)]) })
const screen = (r: Reader): Ask => ({ k: 'screen', src: r.src, conds: r.conds, also: r.also, ...rest([r], [...r.said, ...shorts(r.inds)]) })

/** What a request asks for, or null if it is no request but, say, the name of a company. */
export function ask(text: string): Ask | null {
  const t = text.trim().slice(0, 300).replace(/^(?:please )?(?:switch|change|go|move)(?: (?:it|this|the chart|this chart))?(?: (?:in)?to)?(?= (?:an? |the )?(?:daily|weekly|monthly|hourly|\d+ ?(?:m|mins?|minutes?|h|hours?|d|days?|w|weeks?))\b)/i, 'chart')
    .replace(/\b(?:an? )?(?:(bullish|bearish) (?:macd cross(?:over|ing)?|cross(?:over|ing)? (?:of|in|on) (?:the )?macd)|macd (bullish|bearish) cross(?:over|ing)?|macd cross(?:es|ed|ing)? (up|down)(?:wards?)?(?! (?:through|above|below|past|to)\b))(?= |[,;.]|$)/gi, (_, a, b, c) => macd(/^(?:bull|up)/i.test(a ?? b ?? c)))
    // Companies whose tickers are common words.
    .replace(/\bon semi(?:conductors?)?\b/gi, 'ON').replace(/(?<![$:])\bON\b/g, s => (/[a-z]/.test(text) ? `$${s}` : s))
    .replace(/\b(when|if) (now|all|be|a) (?=(?:goes|falls|rises|drops|is|crosses|closes|hits|reaches|breaks)\b)/i, (_, w, s) => `${w} ${s.toUpperCase()} `)
  if (t.length < 3 || !/[a-z]/i.test(t)) return null
  // A whole sentence in capitals says nothing about which words are tickers.
  if (!/[a-z]/.test(t) && /\b(?:WHEN|IF|ME|THE|ABOVE|BELOW|STOCKS|WITH|SHOW|BUY|SELL|CROSS|[A-Z]+ ON [A-Z]+)\b/.test(t)) return ask(t.replace(/\b[A-Z']+\b/g, w => w.toLowerCase()))
  const al = ALERT.exec(t), test = al ? null : trade(t)
  if (test) return test
  if (al) return alert(new Reader(t.slice(al[0].length), 'alert'))
  const plainly = /^(?:please )?compare\b/i.test(t)
  if (COMPARE.test(t)) {
    const r = new Reader(t.replace(/^(?:please )?compare\b/i, '').replace(/\b(?:vs\.?|versus|against|compared (?:with|to)|to)\b/gi, ',').split(/(,|\band\b)/i).map(p => (/^ *(?:now|all|be|low|on|key|see|a) *$/i.test(p) ? p.toUpperCase() : p)).join(''), 'compare')
    if (r.said.length > 1 || plainly) return { k: 'compare', names: r.said, ...rest([r], [...r.conds.map(describe), ...shorts(r.inds)]) }
  }
  if (SCREEN.test(t)) {
    const r = new Reader(t.replace(/^(?:please )?(?:screen|scan)(?: for)?\b/i, '').replace(/^(?:which|what)\b/i, ''), 'screen')
    if (r.conds.length || r.also.length || r.src || /^(?:please )?(?:screen|scan|which|find|list)\b/i.test(t) || (/\bstocks\b/i.test(t) && (r.inds.length || r.unread.length || r.interval)) || r.unread.some(u => / \d/.test(u))) return screen(r)
  }
  const r = new Reader(t, '')
  if (r.conds.length || r.also.length) return r.said.length || r.inds.length ? alert(new Reader(t, 'alert')) : screen(new Reader(t, 'screen'))
  // A company may be called like an interval or an indicator, so a lone word stays a search.
  if ((r.interval || r.inds.length) && (r.said.length || r.inds.length + +!!r.interval > 1 || /\b(?:chart|show|open|add|draw|plot|with)\b/i.test(t))) return { k: 'chart', names: r.said, inds: r.inds, ...rest([r]) }
  if (r.said.length && !r.unread.length && /^(?:please )?(?:show|open|chart|plot|draw|display|pull up)\b(?! text)|\bcharts?$/i.test(t)) return { k: 'chart', names: r.said, inds: [], unread: [] }
  return null
}

const short = (v: number) => (Math.abs(v) >= 1e12 ? `${+(v / 1e12).toFixed(2)} trillion` : Math.abs(v) >= 1e9 ? `${+(v / 1e9).toFixed(2)} billion` : Math.abs(v) >= 1e6 ? `${+(v / 1e6).toFixed(2)} million` : String(v))
/** A condition in words a visitor knows. */
export function tell(c: Cond): string {
  if (c.k === 'signal') return describe(c).replace(/^Signals: /, '')
  if (c.a.k === 'ind' && c.a.id === 'roc' && c.b.k === 'num') { const n = Number(c.a.p.len ?? 9); return `Change over ${n} ${n === 1 ? 'bar' : 'bars'} ${{ '>': 'is above', '<': 'is below' }[c.op as '>'] ?? 'crosses'} ${c.b.v}%` }
  if (c.a.k === 'price' && c.a.f === 'volume' && c.b.k === 'num') return `Volume ${c.op === '<' ? 'is below' : 'is above'} ${short(c.b.v)}`
  if (c.a.k === 'ind' && c.a.id === 'vol' && c.b.k === 'num' && c.k === 'cmp') return describe({ ...c, b: num(0) }).replace(/0$/, short(c.b.v))
  return describe(c).replace(/Previous (\d+) (High|Low)/g, (_, n, w) => `the ${w === 'High' ? 'highest' : 'lowest'} price of the ${n === '1' ? 'bar' : `${n} bars`} before`)
}
export function tellAlso(a: Also): string {
  const w = a.op === '>' ? 'above' : 'below'
  return a.k === 'cap' ? `Market value ${w} ${short(a.v)}` : a.k === 'chg' ? `Change today ${w} ${a.v}%` : a.k === 'hi' ? (a.op === '>' ? `Within ${-a.v}% of the 250-bar high` : `More than ${-a.v}% below the 250-bar high`) : a.k === 'strength' ? `Strength ${w} ${a.v}` : a.op === '>' ? 'Rated Strong buy' : 'Rated Strong sell'
}
/** How an indicator is called with its settings. */
export const tellStudy = (s: Study): string => { const d = indicatorById.get(s.id)!, v = d.params.filter(p => p.k in s.p).map(p => s.p[p.k]); return v.length ? `${d.short} ${v.join(' ')}` : d.name }
