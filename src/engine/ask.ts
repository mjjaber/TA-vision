/**
 * Understands short requests in plain English, such as "tech stocks above the 200-day average with RSI below 40".
 * Nothing is done without showing first how the words were read, and words without a meaning here are named.
 */
import type { ChartType } from '../chart/Chart'
import { sessions } from './calendar'
import { dayOf } from './portfolio'
import { describe, type Cond, type Op, type Operand } from './conditions'
import { indicatorById, INDICATORS } from './indicators'
import { ABSENT, BARE, barsIn, bounds, BOOKS, CANDLES, COLUMN, days as inDays, PLAIN, SHAPES, stretch, suits, tellPeriod, TILL, UNBARE, type Period, type Rank, type Span } from './lexicon'
import { RULES } from './rules'
import { readIn, readSince, SINCE_DAY, sinceWords, spanOf, unitBefore, yearDays, type From } from './since'
import type { Params } from './types'

/** A limit on a column of the screener that is not part of a chart. */
export type Column = 'chg' | 'cap' | 'rating' | 'hi' | 'strength' | 'yield' | 'sup' | 'res'
export type Also = { k: Column; op: '>' | '<'; v: number } | { k: 'pattern' | 'candle'; /** any of these names, or any at all */ is: string[] }
export interface Study { id: string; p: Params }
export type Part = 'dividends' | 'splits' | 'months' | 'falls' | 'like'
export type Ask = { /** words that were not understood */ unread: string[]; interval?: string; /** days, weeks or intervals were named that do not fit one bar size */ mixed?: true; /** a word such as "not" or "or" was left out, so the rest may mean the opposite */ turned?: true; /** no bar can ever pass all of it */ never?: true; /** the time it is about */ period?: Period; /** to be read before it is run */ notes?: string[]; /** how a word was counted */ info?: string[] } & (
  | { k: 'screen'; /** sector or ready-made list */ src?: string; conds: Cond[]; also: Also[]; rank?: Rank }
  | { k: 'go'; names: string[]; view: 'market' | 'heatmap' | 'report' | 'portfolio'; /** the part of the report that was asked for */ part?: Part }
  | { k: 'own'; names: string[]; /** shares, negative for a sale */ qty: number; /** for one share, if it was said */ price?: number; /** the day, if it was said */ t?: number; /** “3 steel stocks” and “3 brokers” can be about a kind of company, so the name has to be exact */ kind?: true }
  | { k: 'alert'; names: string[]; conds: Cond[]; /** judged on closed bars only */ close: boolean; /** two symbols have a condition each, which one alert cannot hold */ apart?: true; /** again and again */ every?: true }
  | { k: 'chart'; names: string[]; inds: Study[]; adj?: true; look?: Look }
  | { k: 'compare'; names: string[]; /** with dividends put into the prices */ adj?: true }
  | { k: 'test'; names: string[]; /** sells short first */ short: boolean; buy: Cond[]; sell: Cond[]; stop?: number; target?: number; /** trailing stop */ trail?: number; /** leaves after so many bars */ hold?: number; /** sells short on rules of its own, besides buying */ turn?: { buy: Cond[]; sell: Cond[] } })

const LISTS: [RegExp, string][] = [
  [/tech(?:nology)?/, 'Technology'], [/communications?|media|telecom/, 'Communication'], [/consumer(?: goods)?|retail/, 'Consumer goods'], [/financ(?:ial|ials|e)|banks?|banking/, 'Financial'], [/health(?: ?care)?|pharma|medical|biotech/, 'Healthcare'], [/industrials?/, 'Industrials'],
  [/everyday goods|staples|food/, 'Everyday goods'], [/energy|oil(?: and gas)?/, 'Energy'], [/materials?|mining/, 'Materials'], [/utilit(?:y|ies)/, 'Utilities'], [/real estate|property/, 'Real estate'],
]
/** Parts of a sector. The lists only know the whole. */
const PART = /^(?:the )?(media|telecom|retail|banks?|banking|pharma|medical|biotech|food|oil(?: and gas)?|mining|property)\b/
const MARKETS: [RegExp, string][] = [
  [/(?:the )?(?:most (?:traded|active)|most actives)(?: (?:stocks|companies|shares))?/, 'most_actives'], [/(?:the |today's )?(?:top |biggest |largest )?(?:gainers|risers|winners)/, 'day_gainers'], [/(?:the |today's )?(?:top |biggest |largest )?(?:losers|fallers)/, 'day_losers'],
  [/(?:the )?(?:largest|biggest|large|big)(?: ?caps?)?(?: (?:stocks|companies|shares))|large ?caps?/, 'large_cap_stocks'], [/etfs|(?:exchange traded )?funds/, 'most_actives_etfs'],
]
/** What a ready-made list is ordered by, for when it is asked for within a sector. */
const AS: Record<string, [string, 1 | -1]> = { day_gainers: ['chg', -1], day_losers: ['chg', 1], most_actives: ['vol', -1], large_cap_stocks: ['cap', -1] }
const WORDS = 'stocks|companies|shares|names|firms|tickers|symbols'
/** Words that carry no meaning of their own here. */
const NOISE = new RegExp(`^(?:the|a|an|its|their|his|of|for|in|on|at|is|are|was|be|been|being|that|which|who|whose|with|and|when|whenever|if|once|please|me|my|i|want|would like|like to|to|see|show|find|list|give|get|search|look|looking|open|chart|plot|add|draw|display|all|any|every|each|stock|price|prices|now|right now|currently|has|have|having|had|there|trading|trade|trades|it|they|gets|becomes|hits|makes|making|can|could|would|will|you|do|does|did|also|but|plus|where|whose|some|both|just|worth|valued|priced|costing|using|use|basis|strategy|${WORDS})$`)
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
  // The tested signals for new highs and lows count only the first one in a while. Someone who asks for a new high means every one.
  ...RULES.filter(r => !/^(?:high|low)\d/.test(r.id)).map((r): [RegExp, string] => [new RegExp(`(?:a |an )?${r.name.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ')}s?`), r.id]),
  [/bullish divergences?/, 'div_up'], [/bearish divergences?/, 'div_dn'], [/bullish structure|change of character up/, 'choch_up'], [/squeeze breakouts?/, 'sq_up'],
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
type Ind = Extract<Operand, { k: 'ind' }>
/** How far the price is from an average, in percent. */
const distance = (a: Ind): Operand => ({ k: 'ind', id: 'madist', plot: 'v', p: { len: a.p.len ?? 20, ...(a.id === 'sma' ? {} : { type: a.id.toUpperCase() }) } })
type Left = Operand | { k: 'col'; c: Column }

/** A time such as "this month" further on. */
const AGO = / (?:this|last|past|over the last|in the last|over the past|in the past|in a|over a)(?: \d{1,3})? (?:week|month|quarter|year)s?\b| (?:since|in|from) (?:[a-z]+ ){0,2}(?:19|20)\d\d\b| since (?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)| (?:ytd|year to date)\b/
/** A time with a beginning of its own, up to now. */
const SINCE = /^(?:since (?!yesterday)|(?:starting|in|of|during|from|between) |(?:so far )?(?:this|the current) year(?![\w'-])|year to date|ytd\b)/, FAR = Date.UTC(2096, 0, 1)
/** What these can reach at most. */
const ENDS: Record<string, [number, number]> = { rsi: [0, 100], stoch: [0, 100], stochrsi: [0, 100], adx: [0, 100], mfi: [0, 100], aroon: [-100, 100], willr: [-100, 0] }

/** "RSI 30 70" names the two limits, and not a length of 30 with a smoothing of 70. */
const limits = (lo = 0, hi = 0) => lo > 0 && lo < 50 && hi > 50 && lo % 5 === 0 && hi % 5 === 0

/** The patterns as whole words at the front, made once. */
const WHOLE = new Map<string, RegExp>()

/** A number to compare with follows. */
const LIMIT = ' ?(?:(?:is |are |of |that is )?(?:(?:above|over|below|under|at least|at most|between|from|(?:more|less|greater|higher|lower) than) )?\\$? ?\\d|[<>=])'
/** How a dividend went on over the years, which the screener does not know. */
const LASTING = 'growth|growers?|growing|raisers?|aristocrats?|kings?|champions?|achievers?|contenders?|safety|coverage|cover|dates?|calendar|history|payout ratios?|increases?'
class Reader {
  conds: Cond[] = []; also: Also[] = []; inds: Study[] = []; names: string[][] = [[]]; unread: string[] = []; notes: string[] = []; info: string[] = []; /** the time it is about */ period?: Period; interval?: string; src?: string; close = false; mixed = false; /** two symbols, each with a condition of its own */ apart = false
  private s: string; /** the text from its beginning */ private whole: string; private held = 0; /** "far", "well" or "just" before the last "above" or "below" */ private far = ''; /** the day in “since 2020” */ private span: From | null = null; /** that time stands before what it belongs to */ private led = false; /** the time of a first order that the second one may mean too */ private kept?: { span: From | null; ago?: [number, string]; notes: number; d: 1 | -1 }; /** and a word of movement before it */ private moved = false; private split = false; private last: Left | null = null; private hint?: string; /** an unknown word was just read */ private odd = false; /** the right side of what was just read, for "price > SMA 50 > SMA 200" */ private chain: { at: number; o: Operand; /** of averages, which also go on in words */ op?: string } | null = null; /** what to order by */ rank?: Rank; private best = ''; /** a time named before what it belongs to, "this week's best" */ private ago?: [number, string]; private first = 0; /** "strategy" was said, which is also a company */ private plan = false; /** conditions read before a further name */ private told = 0; /** how many rules there were when "recently" was said before the one it belongs to */ private soon = -1; private when: [c: Cond, n: number, unit: string, words: string, all?: true][] = []; /** the rules that the last phrase made: "above its 50 and 200-day averages" are two */ private newest: Cond[] = []; /** what the other half compared, for "sell when it is below again" */ private was: Cond | null = null
  /** `after` is the part read before, so that "sell when it goes above 70" still means the RSI. */
  constructor(private raw: string, readonly want: Ask['k'] | '', after?: Reader) {
    this.last = after?.last ?? null; const w = after?.conds.length === 1 ? after.conds[0] : null
    // "Sell when the price falls below" says nothing about an RSI.
    this.was = w?.k === 'cmp' && (w.a.k === 'price' || !/\b(?:price|closes?|stock|shares?)\b/i.test(raw)) ? w : null
    // "200-day" and "one-year" are two words each. "Coca-Cola" stays one.
    this.raw = raw.replace(/[‘’]/g, "'").replace(/(\d)-(?=[a-z])/gi, '$1 ').replace(new RegExp(`\\b(${PARTS})-(?=[a-z])`, 'gi'), '$1 ').replace(new RegExp(`-(?=(?:${PARTS})\\b)`, 'gi'), ' ').replace(/:(?=\s|$)/g, ' ,').replace(/,? s\.a\.b\. de c\.v\.?| \(publ\)/gi, '').replace(/([<>]=?)/g, ' $1 ').replace(/\b([A-Z])\. (?=[A-Z]\b|[A-Z][a-z])/g, '$1 ').replace(/,? (?:co\.?)?,? (?=ltd\b)/gi, ' ').replace(/, (?=(?:inc|ltd|corp|llc|plc|pbc|lp|l\.p|s\.a|n\.v)\b)/gi, ' ').replace(/(?: &| and) co(?:mpany|\.)?(?=[ ,]|$)/gi, '').replace(/\s+/g, ' ').trim()
    // "the 50-day and 200-day moving averages" are two averages.
    this.raw = this.raw.replace(/(\d)\/(?=\d{1,4}(?:\/\d{1,4})* ?(?:(?:day|week|bar)s? )?(?:simple |exponential )?(?:moving |averages?|avgs?|[sew]?mas?\b))/gi, '$1 and ')
    for (let was = ''; was !== this.raw;) { was = this.raw; this.raw = was.replace(/(?<![\d.$]|\b(?:rsi|adx|atr|cci|mfi) (?=(?:\d|1\d|2[0-5])\b))(\d{1,4})( (?:day|week|bar)s?)?(?=(?:,? (?:and |or )?|, ?)\d{1,4}(?: (?:day|week|bar)s?)? ((?:(?:simple|exponential) )?(?:moving )?(?:averages?|avgs?)|[sew]?mas?)\b)/i, '$1$2 $3') }
    this.s = this.raw.toLowerCase(); this.whole = this.raw
    this.read()
    if (this.soon >= 0) { this.newest = this.conds.slice(this.soon); if (this.newest.length) this.lasting(1, 'week', 'Recently'); else this.unread.push('recently') }
    this.late()
    if (this.plan) { if (!this.said.length && (want === 'alert' || want === 'compare' || (!this.inds.length && !this.conds.length))) this.names.push(['strategy']); else this.unread.push('strategy') }
    if (this.interval && this.hint && this.interval !== this.hint) this.mixed = true
    this.ranked()
    this.interval ??= this.hint ?? (this.daily ? '1D' : undefined)
    this.apart = this.split || (this.told > 0 && this.conds.length > this.told)
  }
  /** Days, weeks or hours in the text say which bars are meant. */
  /** Days, if nothing else is asked for: what is counted from a day is the same on bars of every size. */ private daily = false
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
  private number(): { v: number; pct: boolean; money: boolean; /** million and so on */ k: number } | null {
    if (this.eat(/zero/)) return { v: 0, pct: false, money: false, k: 1 }
    const m = /^(\$ ?)?([-−+]?(?:(?:\d{1,3}(?:,\d{3})+(?!\d)|\d+)(?:\.\d+)?|\.\d+))(?: ?(%|percent(?![a-z])|(?:k|mn|m|bn|b|t|thousand|million|billion|trillion)(?![a-z])))?( ?(?:\$|dollars?|bucks|usd)(?![a-z]))?(?! ?(?:\$|dollars?|bucks|usd))(?![\d.]*[a-z])/.exec(this.s)
    if (!m) return null
    this.skip(m[0].length)
    const pct = /^(%|p)/.test(m[3] ?? '')
    const k = pct ? 1 : SCALE[m[3]] ?? 1, v = +m[2].replace(/,/g, '').replace('−', '-')
    // In much of Europe this is one thousand two hundred.
    if (/^[1-9]\d{0,2}\.\d{3}$/.test(m[2])) this.notes.push(`“${m[2]}” is read as ${v}.`)
    return { v: v * k, pct, money: !!(m[1] || m[4]), k }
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
    const a = this.eat(/(?:yesterday's|(?:previous|prior|last) (?:day|session)(?:'s)?) (high|low)/), b = a ? null : this.eat(new RegExp(`${many}(\\d{1,3}|one) ?${unit}(?:'s)? (high|low)s?(?: price)?`)) ?? this.eat(/(yearly) ?(?:)(high|low)s?/), c = a || b ? null : this.eat(new RegExp(`(high|low)(?:est)?(?: (?:high|low|price|(close)))? (?:of|in|over|for) ${many}(\\d{1,3}) ${unit}`))
    if (!a && !b && !c) {
      const ever = this.eat(/all time (high|low)s?/)
      if (!ever) return null
      // An alert only holds the recent bars.
      if (this.want === 'alert') { this.unread.push(ever[0]); this.notes.push(`All-time ${ever[1]}s are only known in the screener and in strategy tests. Say “52-week ${ever[1]}” instead.`); return null }
      this.size('1D')
      return ind('prior', ever[1] === 'high' ? 'up' : 'dn', { len: 0 })
    }
    const year = b?.[1] === 'yearly', n = a || year ? 1 : +(b ? b[1].replace('one', '1') : c![3]), u = a ? 'day' : year ? 'year' : b ? b[2] : c![4], up = /^high/.test(a ? a[1] : b ? b[year ? 2 : 3] : c![1]), far = n * ({ week: 5, month: 21, year: 250 }[u] ?? 1)
    // The screener can look back further than a chart.
    const most = this.want && this.want !== 'screen' ? 1000 : 2600
    if (far > most) this.unread.push(`${n} ${u}`)
    if (c?.[2]) this.notes.push(`Counted from the ${up ? 'highest' : 'lowest'} price of those bars, not the ${up ? 'highest' : 'lowest'} close.`)
    if (u !== 'bar') this.size(u === 'hour' ? '1h' : '1D')
    return ind('prior', up ? 'up' : 'dn', { len: Math.min(most, Math.max(1, u === 'week' && n === 52 ? 250 : far)) })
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
    if (this.eat(this.want === 'screen' ? new RegExp(`(?:(?:that|which) )?(?:(?:pays?|paying|have|has|having|offers?|offering|with) )?(?:(?:a|an|the|any|high|good) )*(?:dividends?(?: (?:yields?|yielding|payouts?))?|yield(?:s|ing)?)(?=${LIMIT})|(?:(?:that|which) )?pay(?:s|ing)?(?: out)?(?= (?:over|above|at least|more than|under|below|less than) \\d[\\d.]* ?(?:%|percent))`) : /(?:the )?dividend yields?/)) return { k: 'col', c: 'yield' }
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
      else if (ints.length) { const m = this.eat(/\(?\d{1,3}(?:\.\d+)?(?:(?:, ?| )\d{1,3}(?:\.\d+)?){0,3}\)?(?! ?(?:%|days?|min|hour|bars|or\b|(?:(?:simple|exponential|weighted|hull) )?(?:moving )?(?:averages?|[sewhd]?ma|vwma)\b(?! ?\(?\d{1,4}(?!\d)\)?(?! ?(?:days? )?(?:(?:simple|exponential|moving) |average|[sewhd]?ma\b|vwma)))))/); const vs = (m?.[0].match(/\d+(?:\.\d+)?/g) ?? []).map(Number), keep = /^(?:rsi|mfi|stoch|stochrsi)$/.test(id) && limits(vs.at(-2), vs.at(-1)) ? vs.length - 2 : 9; vs.forEach((v, i) => { if (i < keep && ints[i]) p[ints[i].k] = v; else this.unread.push(String(v)) }) }
      return ind(id, plot, p)
    }
    ;[this.raw, this.s, this.hint] = from
    return null
  }
  private op(): Op | 'btw' | 'rise' | 'fall' | null {
    const at = () => this.want === 'alert' && /^at \$? ?\d[\d.,]*(?! ?(?:%|percent|[ap]m\b)|[\d:])/.test(this.s) && !!this.eat(/at/)
    if (at()) return 'x'
    const q = this.eat(/(?:is|are|was|has|have|stays?|trades?|trading|sits?|currently|now|be|to be|it|its|price|a|an|the|of|at(?! (?:least|most|or)))(?: (?:now|currently|trading))?(?: (well|just|way|far))?/)
    const moved = this.eat(/(?:(?:falls?|drops?|dips?|sinks?|slides?|slips?|rises?|climbs?|jumps?|goes|moves?|gets?)(?: back)? )?(well|just|way|far)(?= (?:above|below|over|under)\b)/)
    this.far = moved?.[1] ?? q?.[1] ?? ''; this.moved = !!moved && moved[0] !== moved[1]
    if (at()) return 'x'
    if (this.eat(/between/)) return 'btw'
    const verb = 'cross(?:es|ed|ing)?|breaks?|broke|breaking|goes|go|going|moves?|moving|gets?|comes?|turns?', up = 'rises?|rising|risen|rose|climbs?|jumps?|recovers?', dn = 'falls?|falling|fell|drops?|dropped|dips?|sinks?|slips?|slides?|slid'
    let m = this.eat(new RegExp(`(?:clos(?:es?|ed|ing)) (?:back )?(above|over|below|under)`))
    if (m) { this.close = true; const o = /above|over/.test(m[1]); return this.want === 'screen' ? (o ? '>' : '<') : o ? 'xup' : 'xdn' }
    // "Goes to 300" says nothing about the side it comes from.
    if (this.eat(/(?:goes|go|going|gets?|comes?|coming|moves?|moving|returns?)(?: back)? to/)) return 'x'
    if (this.eat(new RegExp(`(?:${verb}|${up}|moves? up)(?: (?:back|up|out))* (?:above|over|past|through|to)|crosses up|breaks? out(?: above)?`))) return 'xup'
    if (this.eat(new RegExp(`(?:${verb}|${dn}|moves? down)(?: (?:back|down|out))* (?:below|under|beneath|to|past|through)|crosses down|breaks? down(?: below)?`))) return 'xdn'
    if (this.eat(/hits?|reach(?:es)?|touch(?:es)?|cross(?:e[sd]|ing)?|gets to/)) return 'x'
    // "Breaks 300", "= 300", "loses the 200-day"
    const level = '(?= (?:the |its )?\\$? ?\\d[\\d.,]*(?![\\d.,]| ?(?:%|percent|points?|dollars?|bucks?|(?:day|week|month|year|bar)s? (?:high|low)s?)))'
    if (this.eat(new RegExp(`(?:breaks?|broke|breaking|pass(?:es|ed)?|equals?|is exactly)${level}`)) || this.sign(/^==? ?(?=\$? ?\d)/)) return 'x'
    if (this.eat(new RegExp(`(?:clears?|cleared|reclaims?|regains?|retakes?|tops)${level}`))) return 'xup'
    if (this.want !== 'screen' && this.eat(new RegExp(`(?:loses?|lost)${level}`))) return 'xdn'
    if (this.eat(/(?:loses?|lost)(?= (?:the |its |their )?(?:\d{1,3}[ -]?(?:days?|weeks?|bars?|[dwse]?ma)|[dse]?ma|average|moving))/)) return 'xdn'
    if (this.eat(/(?:at least|not below|(?:no|not) less than|at or (?:above|over)|(?:above|over) or at|(?:greater|more|higher) than or equal(?: to)?)/)) return '>'
    if (this.eat(/(?:at most|not above|(?:no|not) more than|at or (?:below|under)|(?:below|under) or at|(?:less|lower) than or equal(?: to)?)/)) return '<'
    if (this.eat(/above|over|(?:greater|higher|more|bigger|larger|more expensive) th[ae]n|exceeds?|exceeding/) || this.sign(/^>=?/)) return '>'
    if (this.eat(/bell?ow|under|(?:less|lower|smaller|fewer|cheaper) th[ae]n|beneath/) || this.sign(/^<=?/)) return '<'
    if ((m = this.eat(new RegExp(`(?:${up}|goes up|going up|up|higher|gain(?:s|ed|ing))(?= (?:for )?\\d+ ${UNIT}\\b)(?! \\d{2,3} (?:day|week)\\b(?! in a row| streak))`)))) return 'rise'
    if ((m = this.eat(new RegExp(`(?:${dn}|goes down|going down|down|lower|fallen|los(?:es?|t|ing)|declin(?:es?|ed|ing))(?= (?:for )?\\d+ ${UNIT}\\b)(?! \\d{2,3} (?:day|week)\\b(?! in a row| streak))`)))) return 'fall'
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
    const link = this.chain?.at === this.s.length && (/^[<>]/.test(this.s) || (this.chain.op && (this.chain.op === '>' ? /^(?:above|over)\b/ : /^(?:below|under)\b/).test(this.s) && !/^\S+ (?:the |its )?\$? ?\d[\d.,]*(?! ?(?:[sew]?ma\b|day|week|bar|period|month|hour)|[\d.,])/.test(this.s))) ? this.chain.o : null
    const back = [this.raw, this.s, this.hint] as const, left = link ?? this.operand(), mid = [this.raw, this.s] as const; let op = this.op(); const { far, moved } = this, closes = this.close, undo = () => { this.close = shut; if (left) [this.raw, this.s] = mid; else [this.raw, this.s, this.hint] = back }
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
    if (this.eat(/average(?! (?:true|directional|volume))/) && left?.k === 'price' && left.f === 'volume') { this.eat(/volume/); return this.put(left, op === 'btw' ? '>' : op, ind('vol', 'ma')) }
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
      const too: Operand[] = []
      while (ma(line2)) {
        const at = [this.raw, this.s, this.hint] as const, more = this.eat(/(?:,? ?and|,)(?: (?:its|their|the))?/) ? this.average(true) : null
        if (more?.k === 'ind' && more.id === (line2 as { id: string }).id && more.p.len && !/^ ?(?:is|are|above|below|over|under|cross|[<>])/.test(this.s)) { too.push(more); continue }
        [this.raw, this.s, this.hint] = at
        break
      }
      // "Above the 50-day average by 5%"
      const by = ma(line2) && l.k === 'price' && l.f === 'close' && !too.length && (op === '>' || op === '<') ? this.eat(/by (?:(?:more than|at least|over) )?(\d{1,3}(?:\.\d+)?) ?(?:%|percent)/) : null
      if (by) return this.put(distance(line2 as Ind), op, num(op === '>' ? +by[1] : -by[1]))
      if (far && ma(line2) && l.k === 'price' && l.f === 'close' && (op === '>' || op === '<')) {
        const up = op === '>', all = [line2, ...too] as Ind[], by = (a: Ind) => (far === 'just' ? 2 : +(a.p.len ?? 20) >= 100 ? 15 : +(a.p.len ?? 20) >= 40 ? 8 : 5), side = up ? 'above' : 'below'
        this.info.push(`“${far[0].toUpperCase()}${far.slice(1)} ${side}” is counted as ${far === 'just' ? 'less' : 'more'} than ${[...new Set(all.map(by))].join('% and ')}% ${side}`)
        for (const a of all) { if (far === 'just') this.put(l, op, a); this.put(distance(a), up === (far === 'just') ? '<' : '>', num(up ? by(a) : -by(a))) }
        return true
      }
      // “Has just crossed” is what a crossing means. Without “just”, “falls just below” is a fall through the line.
      if (far && !(far === 'just' && op[0] === 'x')) this.unread.push(far)
      if (moved && far && this.want !== 'screen' && (op === '>' || op === '<')) op = op === '>' ? 'xup' : 'xdn'
      const b = line2.k === 'ind' && !line2.plot ? { ...line2, plot: op === '<' || op === 'xdn' ? 'dn' : 'up' } : line2
      this.chain = { at: this.s.length, o: b, ...(ma(line2) && (op === '>' || op === '<') ? { op } : {}) }
      const ok = this.put(l, op, b)
      for (const o of too) this.put(l, op, o)
      return ok
    }
    const n = /^\d+ ?(?:days?|weeks?|months?|years?|bars?)\b/.test(this.s) ? null : this.number()
    const size = this.unread.length
    if (n && far && !(far === 'just' && op[0] === 'x')) this.unread.push(far)
    if (n && !n.pct && moved && far && this.want !== 'screen' && (op === '>' || op === '<')) op = op === '>' ? 'xup' : 'xdn'
    if (!n) {
      const w = this.was
      if (w?.k === 'cmp' && op !== 'btw' && !['rise', 'fall'].includes(w.op) && (!left || (left.k === 'price' && w.a.k === 'price') || (left.k === 'ind' && w.a.k === 'ind' && left.id === w.a.id)) && this.sign(/^(?:(?:it|that|this|them|there|the (?:line|average|level))\b ?)?(?:again ?)?(?=$|[,;.]|and\b)/)) return w.a.k === 'ind' && w.a.id === 'madist' ? this.put(price(), op, ind(String(w.a.p.type ?? 'sma').toLowerCase(), 'v', { len: w.a.p.len })) : this.put(w.a, op, w.b)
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
    const ends = l.k === 'ind' ? ENDS[l.id] : undefined, out = !!ends && (n.v < ends[0] || n.v > ends[1])
    // "SMA 50 above 200" compares two averages.
    if (l.k === 'ind' && /^(?:sma|ema|wma|hma|vwma)$/.test(l.id) && op !== 'btw' && !n.money && n.k === 1 && [5, 8, 9, 10, 12, 13, 20, 21, 26, 30, 34, 50, 55, 89, 100, 144, 150, 200, 250, 300].includes(n.v) && n.v !== (l.p.len ?? indicatorById.get(l.id)!.params.find(p => p.k === 'len')?.def)) { this.last = l; for (let v: number | undefined = n.v; v; v = +(this.sign(/^(?:,? ?and|,) ?(\d{1,3})(?![\d.%]|,\d| ?(?:%|percent|(?!and\b)[a-z]))/)?.[1] ?? 0)) this.put(l, op, { ...l, p: { ...l.p, len: v } }); return true }
    // "RSI below 30 and sell above 350": no RSI gets there, so the price is meant. The same goes for a volume of 20.
    if (!left && !noun && (out || (l.k === 'price' && l.f === 'volume' && n.k === 1 && n.v < 1e4))) l = price()
    else if (out && l.k === 'ind') this.notes.push(`${indicatorById.get(l.id)!.short} only goes from ${ends![0]} to ${ends![1]}.`)
    // "or lower" after "below 30" adds nothing.
    this.eat(op === '<' || op === 'xdn' ? /or (?:lower|less|below|under)/ : /or (?:higher|more|above|over|better)/)
    if (n.money && l.k === 'col' && l.c === 'yield') { this.unread.push(back[0].slice(0, back[0].length - this.raw.length).trim()); this.notes.push('Dividends are compared in percent of the price, such as “dividend above 3%”.'); return true }
    if (n.pct && l.k === 'price' && l.f === 'close') { this.unread.length = size; undo(); return alone() }
    if (n.pct && l.k === 'ind' && l.id === 'atr') l = ind('natr', 'v', l.p)
    if (l.k === 'ind' && !l.plot) { this.unread.length = size; undo(); return alone() }
    this.last = l; if (closes && l.k === 'price') this.close = true
    if (op === 'btw') { if (!this.eat(/and|to/) && !this.sign(/^[-–]/)) { undo(); return alone() } const z = this.number(); if (!z || (z.pct && l.k === 'price')) { undo(); return alone() } if (n.k === 1 && z.k > 1) { if (n.v * z.k < z.v) n.v *= z.k; else this.unread.push(String(n.v)) } return this.put(l, '>', num(Math.min(n.v, z.v))) && this.put(l, '<', num(Math.max(n.v, z.v))) }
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
    else if (o.k === 'col') this.unread.push({ cap: 'market value', strength: 'strength', yield: 'dividend yield', chg: 'change', rating: 'rating', hi: 'high', sup: 'support', res: 'resistance' }[o.c])
  }
  /** “Since 2020”, “this year” or “in 2024”: the time over which a change is counted. */
  private since(peek = false): From | null {
    if (!SINCE.test(this.s)) return null
    const y = /^(?:so far )?(?:this|the current) year(?: so far)?(?![\w'-])|^(?:year to date|ytd)(?![\w-])/.exec(this.s), d = y ? { from: 'year', size: y[0].length } : readSince(this.s) ?? (this.want === 'alert' ? null : readIn(this.s))
    if (d) { if (!peek) this.skip(d.size); return d.from }
    const t = /^since/.test(this.s) ? null : stretch(this.s.replace(/^of /, 'in ')), p = t?.p
    if (!t || !p || !('from' in p) || this.want === 'alert') return null
    // The end of the time it is about, and not of what has passed of it.
    const a = bounds(p, +p.from.split('-')[0] ? FAR : undefined).from, from = p.to ? spanOf(a, bounds({ from: p.to, to: p.to }, FAR).to) : new Date(a).toISOString().slice(0, 10)
    if (!sessions(a, Date.now() - 13.5 * 36e5)) return null
    if (!peek) this.skip(t.size)
    return from
  }
  /** "up more than 5% this week" */
  private change(): boolean {
    const back = [this.raw, this.s] as const, m = this.eat(/(?:has |have |is |are )?(?:(?:goes|go|going|gone|went|moves?|moved) )?(up|gained|gains?|jump(?:s|ed)?|climb(?:s|ed)?|rose|rises?|risen|higher|down|lost|loses?|fell|falls?|fallen|lower|dropped|drops?)(?: by)?/)
    if (!m) return false
    const up = /^(up|ga|ro|ri|hi|ju|cl)/.test(m[1]), more = this.eat(/(?:more|greater) than|at least|over|above|by/), less = more ? null : this.eat(/less than|under|below/), two = more || less ? null : this.sign(/^(?:between |from )?(\d+(?:\.\d+)?) ?%? ?(?:and|to|-|–) ?(\d+(?:\.\d+)?) ?(?:%|percent)(?![\w%])(?! (?:from|above|below|over|under|off|of) (?!(?:the )?(?:last|past|previous|current)\b|(?:\d{1,3}|an?|one) (?:day|week|month|quarter|year)s?\b|(?:january|february|march|april|may|june|july|august|september|october|november|december|this|last|q\d|h\d|(?:19|20)\d\d)\b))/), n = two ? { v: +two[1], pct: true } : this.number()
    // "Falls below the 20-day average" is no change in percent.
    if (n ? !n.pct : more || less) { [this.raw, this.s] = back; return false }
    this.eat(up ? /or (?:more|higher|better)/ : /or (?:more|worse|lower)/)
    const quick = this.sign(/^(?:in|over|within|during|for)?(?: the)? ?(?:last|past)? ?(?:\d{1,3}|an?|one)? ?(?:minutes?|mins?|hours?|hrs?)\b/)
    if (quick) { this.unread.push(back[0].slice(0, back[0].length - this.raw.length).trim()); return true }
    const far = this.want === 'screen' || this.want === 'alert' ? this.since() : null, p = far ? null : this.eat(/(today|on the day|in a day|this session)|(?:(in|over|for|within|during|since)(?: the)? )?(?:(last|previous|past|this|a|one) )?(?:(\d{1,3}) )?(day|week|month|quarter|year)s?(?! to date)|(year to date|ytd)/), soon = !!n && !p && !far && (this.soon >= 0 || !!this.eat(/recently|lately/))
    // A time that cannot be counted leaves nothing of the rule: without it, the change of today would be looked for.
    const lost = n && !p && !far && !/^(?:in|of|during) [a-z]+(?![a-z]| (?:19|20)\d\d)/.test(this.s) && (this.want === 'screen' || this.want === 'alert') ? this.eat(new RegExp(`(?:${SINCE_DAY}|(?:in|of|during|from) (?:[a-z]+ )?(?:19|20)\\d\\d(?![\\d%.])(?: to (?:[a-z]+ )?(?:19|20)\\d\\d)?)`)) : null
    if (lost) { this.unread.push(back[0].slice(0, back[0].length - this.raw.length).trim()); return true }
    if (!n && !p && !far) { [this.raw, this.s] = back; return false }
    // "Has fallen for 4 days" is each of them, like "4 days in a row".
    if (!n && p?.[2] === 'for' && !p[3] && +(p[4] ?? 0) > 1 && /^(?:day|week|month)$/.test(p[5] ?? '') && (this.eat(/in a row|straight|running|in succession/) || (p[5] === 'day' && +p[4] < 10))) { this.size({ day: '1D', week: '1W', month: '1M' }[p[5] as 'day']); return !!this.conds.push(cmp(price(), up ? 'rise' : 'fall', num(+p[4]))) }
    if (/^(?:from|off|below) (?:(?:its|their|the|a)(?: own)? )?(?:(?:52 week|1 year|all time|yearly|recent|session)s? )?(?:highs?|lows?|tops?|peaks?|bottoms?)\b/.test(this.s)) { [this.raw, this.s] = back; if (up || !n) return false; this.eat(/(?:is |are |has |have )?(?:down|off|fallen|fell|lower|dropped)(?: by)?/); if (this.state()) return true; [this.raw, this.s] = back; return false }
    if (n && !p && !far && !/^(?:up|down|higher|lower)$/.test(m[1]) && /^(?:above|below|over|under)\b/.test(this.s)) { this.unread.push(back[0].slice(0, back[0].length - this.raw.length).trim()); return true }
    const days = far ? 0 : soon ? 5 : !p || p[1] ? 1 : p[6] ? 0 : (+(p[4] ?? 1)) * { day: 1, week: 5, month: 21, quarter: 63, year: 250 }[p[5] as 'day']
    if (!far && (!days || days > 280)) { [this.raw, this.s] = back; return false }
    // "Last month" is the calendar month before. "In the last month" is the time up to now.
    const past = this.want === 'screen' && p && !p[4] && !p[2] && /^(?:last|previous)$/.test(p[3] ?? '') && /^(?:month|quarter|year)$/.test(p[5] ?? '') ? unitBefore(p[5] as 'year') : null
    if (past) { /* the month, quarter or year before this one */ } else if (p?.[5] && p[5] !== 'day' && !p[4] && !p[2] && /^(?:last|previous)$/.test(p[3] ?? '')) this.notes.push(`“${p[3]} ${p[5]}” is counted as the last ${days} trading days, up to now.`)
    else if (p?.[5] && (p[5] === 'day' ? days > 13 : p[3] === 'this')) this.info.push(`${p[5] === 'day' ? `${days} days are` : `“This ${p[5]}” is`} counted as the last ${days} trading days`)
    if (soon) { this.soon = -1; this.info.push('“Recently” is counted as the last 5 trading days') }
    const move = far ?? past ? ind('since', 'v', { from: (far ?? past)! }) : ind('roc', 'v', { len: days }), v = (up ? 1 : -1) * Math.abs(n?.v ?? 0), op = up !== !!less ? '>' : '<'
    if (days === 1 && this.want === 'screen') this.also.push({ k: 'chg', op, v })
    else { this.conds.push(cmp(move, op, num(v))); if (far ?? past) this.daily = true; else this.size('1D') }
    // "Up between 10% and 20%": both limits are about the same time.
    if (two) { const end = (up ? 1 : -1) * +two[2], o = up ? '<' : '>'; if (days === 1 && this.want === 'screen') this.also.push({ k: 'chg', op: o, v: end }); else this.conds.push(cmp(move, o, num(end))) }
    // "Up less than 10%" is up all the same.
    const side = up ? '>' : '<', now = days === 1 && this.want === 'screen', known = now ? this.also.some(a => a.k === 'chg' && a.op === side) : this.conds.some(c => c.k === 'cmp' && c.op === side && JSON.stringify(c.a) === JSON.stringify(move))
    if (less && !known) { if (now) this.also.push({ k: 'chg', op: side, v: 0 }); else this.conds.push(cmp(move, side, num(0))) }
    return true
  }
  /** "best performers this month", "the 10 most volatile", "sorted by RSI": what the list is ordered by. */
  private order(): boolean {
    if (this.want && this.want !== 'screen') return false
    const put = (k: string, d: 1 | -1, over?: number) => { const timeless = !this.span && !this.ago; if (this.rank && !this.led) { this.kept = this.rank.k === 'over' && k === 'over' ? { span: this.span, ago: this.ago, notes: this.notes.length, d: this.rank.d } : undefined; this.span = null; this.ago = undefined } this.led = false; if (this.rank && !/^(?:sup|res)$/.test(this.rank.k) && !(this.rank.k === 'over' && /^(?:top|best)$/.test(this.best ?? '') && timeless)) this.notes.push('The list can only be in one order, so the last one counts.'); this.rank = { k, d, ...(over ? { over } : {}) }; return true }
    const col = `(${COLUMN.map(c => c[0].source).join('|')})`, which = (w: string) => COLUMN.find(([re]) => re.test(w))![1], many = (n?: string) => { if (n) this.first = +n }
    const ahead = `(?=(?: [a-z]+){0,3} (?:${WORDS}|etfs|funds)(?![a-z]))`, back = [this.raw, this.s, this.hint] as const
    const pays = this.want === 'screen' ? this.eat(/(?:(?:pays?|paying|with|offer(?:s|ing)?|have|has) )?(?:the )?(?:(\d{1,3}) )?(best|top|highest|biggest|largest|most|lowest|smallest)(?: (\d{1,3}))?(?: paying| yielding)?(?= (?:dividends?|yield(?:s|ing|ers?)?)(?! (?:growth|growers?|raisers?|aristocrats?|kings?|champions?|achievers?|safety|cover)))/) : null
    if (pays) { many(pays[1] ?? pays[3]); this.eat(/(?:dividends?(?: yields?)?|yield(?:s|ing|ers?)?)(?: (?:paying|payers?|payouts?))?/); const low = /^(?:lo|sm)/.test(pays[2]); this.also.push({ k: 'yield', op: '>', v: 0 }); return put('yield', low ? 1 : -1) }
    let m = this.eat(/(today|this week|this month|this quarter|this year|last week|last month|last quarter|last year)'s(?= (?:\d+ |top |best |worst |biggest |largest )*(?:stocks|gain|los|ris|fall|winn|perform|mover|top|best|worst|biggest|largest))/) ?? this.eat(/(daily|weekly|monthly|yearly|annual)(?= (?:top |best |worst |biggest )?(?:gainers?|losers?|risers?|fallers?|winners?|performers?|movers?|gains?|losses))/)
    if (m) { const u = /day|dai/.test(m[1]) ? 'day' : /(week|month|quarter|year|annual)/.exec(m[1])![1].replace('annual', 'year'); this.ago = [1, u]; this.span = null; this.led = true; if (m[1] === 'this year') this.span = 'year'; else if (/^last (?:month|quarter|year)$/.test(m[1])) this.span = unitBefore(u as 'year'); return true }
    if (this.rank?.k === 'over' && !this.rank.over && !this.ago && !this.span && (this.span = this.since())) return true
    if (this.rank?.k === 'over' && !this.rank.over && !this.ago && !this.span && (m = this.eat(/(?:(?:of|in|from|for|during) )?(?:last|previous) (month|quarter|year)(?!s| to date)/))) { this.span = unitBefore(m[1] as 'year'); return true }
    if (this.rank?.k === 'over' && !this.rank.over && !this.ago && !this.span && (m = this.eat(/(today|on the day)|(?:(?:in|over|for|of|during|within|from)(?: the)? )?(?:(?:last|past|previous|this|a|one) )?(?:(\d{1,3}) )?(day|week|month|quarter|year)s?(?! to date)/))) { this.ago = m[1] ? [1, 'day'] : [+(m[2] ?? 1), m[3]]; return true }
    if ((m = this.eat(new RegExp(`(?:(?:and|then) )?(?:sort(?:ed)?|rank(?:ed)?|order(?:ed)?)(?: (?:them|it|these|those))? by (?:the )?(highest |largest |most |lowest |smallest |least )?${col}(?: (ascending|low(?:est)? to high(?:est)?|(?:low|small)(?:est)? first)|(?: (?:descending|high(?:est)? to low(?:est)?|(?:high|larg)(?:est)? first)))?`)))) return put(which(m[2]), (m[1] && /^(?:lo|sm|le)/.test(m[1])) || m[3] ? 1 : -1)
    if ((m = this.eat(/(?:the )?(?:(\d{1,3}) )?(?:(most|least|highly|very|high|low|highest|lowest) )?volatil(?:e|ity)/))) { many(m[1]); return put('atr', /^(?:least|low)/.test(m[2] ?? '') ? 1 : -1) }
    if ((m = this.eat(new RegExp(`(?:the )?(?:calm|calmest|quietest|stable|most stable)${ahead}`)))) return put('atr', 1)
    if ((m = this.eat(/(?:the )?most(?= over(?:sold|bought))/))) return put('rsi', /^ ?oversold/.test(this.s) ? 1 : -1)
    if ((m = this.eat(new RegExp(`(?:the )?(highest|lowest|most|least|best|worst)(?= ${col}(?! (?:of|in|over|for|since|low|high)\\b)(?![a-z]))`)))) { const k = this.eat(new RegExp(col))!; return put(which(k[0]), /^(?:low|least|worst)/.test(m[1]) ? 1 : -1) }
    if ((m = this.eat(new RegExp(`(?:the )?(cheap(?:est)?|most expensive|expensive|lowest priced|highest priced)${ahead}`)))) { this.info.push(`“${m[1][0].toUpperCase()}${m[1].slice(1)}” is counted by the price of one share, not by what the company earns`); return put('price', /^(?:cheap|low)/.test(m[1]) ? 1 : -1) }
    if (AGO.test(this.s) && (m = this.eat(new RegExp(`(?:the )?(strongest|weakest)${ahead}`)))) { this.best = 'performing'; return put('over', m[1] === 'weakest' ? 1 : -1) }
    if ((m = this.eat(/(?:the )?(?:(\d{1,3}) )?(best|top|worst|poorest)(?: (\d{1,3}))?(?=(?: [a-z]+){0,3} perform(?:ing|ers?|ance)(?![a-z]))/))) { many(m[1] ?? m[3]); this.best = 'performing'; return put('over', /^(?:b|t)/.test(m[2]) ? -1 : 1) }
    if (this.rank && this.eat(/perform(?:ing|ers?|ance)/)) return true
    // "stocks that fell the most this week"
    if ((m = this.eat(/(?:(?:has|have|is|are|went|gone|going|moved) )*(up|rose|risen|gained|jumped|climbed|rallied|down|fell|fallen|dropped|lost|declined|moved) (?:the )?most/))) { this.best = m[1] === 'moved' ? 'movers' : 'gainers'; return put('over', /^(?:d|f|l)/.test(m[1]) ? 1 : -1) }
    if ((m = this.eat(/(?:the )?(?:(?:biggest|largest|furthest|farthest|most) )?(?:(?:drops?|falls?|distance|down|far|furthest|farthest) )?(?:(?:away )?from|below|off) (?:(?:its|their|the) )?(?:(?:52 week|1 year|yearly|recent) )?highs?/)) && /most|biggest|largest|furthest|farthest/.test(m[0])) return put('hi', 1)
    if (m) { ;[this.raw, this.s, this.hint] = back; return false }
    if (this.eat(/closest to (?:(?:its|their|the) )?(?:(?:52 week|1 year|yearly) )?highs?/)) return put('hi', -1)
    if (this.eat(/blue ?chips?(?= stocks|$)/)) { this.info.push('The largest companies come first'); return put('cap', -1) }
    if ((m = this.eat(new RegExp(`(?:(?:the )?smallest(?=(?: [a-z]+){0,2} (?:${WORDS})(?![a-z]))|(?:small|micro|mid) ?caps?)`)))) { this.info.push('Only about 500 of the largest companies are known here. The smallest of them come first'); return put('cap', 1) }
    if (this.eat(new RegExp(`(?:the )?(?:largest|biggest)(?=(?: (?!(?:${WORDS}|cap)(?![a-z]))[a-z]+){1,2} (?:${WORDS})(?![a-z]))`))) return put('cap', -1)
    if ((m = this.eat(new RegExp(`(?:the )?(?:(\\d{1,3}) )?(best|top|worst)(?! buy )(?: (\\d{1,3}))?${ahead}`)))) { many(m[1] ?? m[3]); this.best = m[2]; return put('over', m[2] === 'worst' ? 1 : -1) }
    m = this.eat(/(?:the )?(?:(\d{1,3}) )?(?:(top|best|biggest|largest|worst) )?(?:(\d{1,3}) )?(?:(biggest|largest) )?(?:(gainers?|risers?|winners?|advancers?|movers?)|(losers?|fallers?|decliners?)|(gains?|rises|jumps?|rall(?:y|ies))|(losses|drops?|falls?|declines?))(?: (?:stocks|shares))?/)
    if (m) {
      const n = m[1] ?? m[3], time = !!this.ago || /^(?:(?:in|over|for|of|during|within|from)(?: the)? )?(?:(?:last|past|previous|this|a|one) )?(?:\d{1,3} )?(?:week|month|quarter|year)s?\b(?! to date)/.test(this.s) || this.since(true) !== null, plain = m[5] || m[6], mover = /^mover/.test(m[5] ?? '')
      // The lists of today's gainers and losers exist already. "Falls" alone is no request for a list.
      if (plain ? n || time || mover : (m[2] || m[4]) && (n || time || /^(?:$|[?.!,]|today|stocks|of the day)/.test(this.s))) { many(n); this.best = mover ? 'movers' : 'gainers'; return put('over', m[5] || m[7] ? -1 : 1) }
      ;[this.raw, this.s, this.hint] = back
    }
    return false
  }
  /** Fills in the time of "best performers", which can stand before or after it. */
  private ranked() {
    const r = this.rank
    if (this.first) this.info.push(`The list is in order, so the first ${this.first} are the ones you asked for`)
    if (r?.k !== 'over') return
    // “The best of this month sorted by performance” says it twice.
    if (this.kept && (this.kept.span || this.kept.ago) && !this.span && !this.ago) {
      this.span = this.kept.span; this.ago = this.kept.ago
      // “The worst sorted by performance” begins with the worst, unless it says “by best performance”.
      if (!/\bby (?:the )?(?:best|highest|largest|biggest|top|worst|lowest|smallest)\b/i.test(this.whole)) { r.d = this.kept.d; this.notes.splice(this.kept.notes, 1) }
    }
    // “The best stocks that rose since March” are the best since March. “The best that fell” are not.
    const rose = this.conds.flatMap(c => (c.k === 'cmp' && c.a.k === 'ind' && /^(?:since|roc)$/.test(c.a.id) && c.b.k === 'num' && (r.d < 0 ? c.op === '>' && c.b.v >= 0 : c.op === '<' && c.b.v <= 0) ? [c.a] : [])).at(-1), len = Number(rose?.p.len)
    if (!this.span && !this.ago && rose?.id === 'since') this.span = String(rose.p.from)
    if (!this.span && !this.ago && rose?.id === 'roc' && len > 1) { r.over = len; this.size('1D'); return }
    if (this.span) { if (this.span !== 'year') this.info.push('Stocks that came to the market later are at the end, without a figure'); if (this.best === 'movers') this.info.push('The largest rises come first. Ask for losers to see the largest falls'); r.over = this.span; this.daily = true; return }
    const [n, u] = this.ago ?? (this.best === 'performing' || this.best === 'best' || this.best === 'worst' ? [1, 'year'] : [0, '']), bars = u ? inDays(n, u) : 0
    if (bars > 2500) { this.unread.push(`${n} ${u}s`); this.rank = undefined; return }
    if (this.best === 'movers') this.info.push('The largest rises come first. Ask for losers to see the largest falls')
    if (!this.ago && u) this.info.push(`You gave no time, so the change over the last ${bars} trading days counts`)
    else if (bars > 1) this.info.push(`${n > 1 ? `${n} ${u}s are` : `A ${u} is`} counted as ${bars} trading days, up to now`)
    if (bars < 2 && this.best === 'top') this.info.push('You gave no time, so the largest companies come first')
    if (bars < 2) this.rank = this.best === 'top' ? { k: 'cap', d: -1 } : { k: 'chg', d: r.d }
    else { r.over = bars; this.size('1D') }
  }
  /** "Dividend stocks", "stocks that pay nothing": what a stock pays, in words. */
  private pays(): boolean {
    if (this.want !== 'screen') return false
    const word = 'dividends?(?:[ -](?:yields?|yielding|payers?|payors?|paying|payments?|payouts?|income))?', end = `(?![a-z]| (?:${LASTING}|yield|payout|pay))(?!${LIMIT})`, add = (op: '>' | '<', v: number) => !!this.also.push({ k: 'yield', op, v })
    if (this.eat(new RegExp(`(?:(?:with|has|have|having|pay(?:s|ing)?) )?(?:(?:no|zero)|without(?: (?:a|any))?|(?:(?:that|which|who) )?(?:do(?:es)?(?:n't| not)|never|not) (?:pay(?:ing|s)?|have|offer)(?: (?:a|any|out))*|non)[ -]${word}${end}`))) return add('<', 0.01)
    let m = this.eat(new RegExp(`(?:(?:that|which|with|a|an|pay(?:s|ing)?) )*(?:monthly|quarterly|weekly) ${word}${end}`)) ?? this.eat(new RegExp(`(?:(?:that|which|who|do|pay|pays|paying|a|their|out|have|with) )*${word} (?:monthly|quarterly|weekly|(?:every|each|once an?|per) (?:month|quarter|week)|twice a year)(?![a-z])`))
    if (m) { this.unread.push(m[0]); this.notes.push('How often a stock pays is on its report page.'); return true }
    if ((m = this.eat(new RegExp(`(?:(?:with|a|an|the|good|best|top|high) )*(?:dividends? )(?:${LASTING})(?![a-z])`)))) { this.unread.push(m[0]); this.notes.push('How a dividend grew is on the report page of each stock.'); return true }
    if (this.eat(new RegExp(`(?:(?:with|pay(?:s|ing)?|that|which|have|has|having|offer(?:s|ing)?|a|an|the) )*(?:high|higher|good|big|large|great|decent|strong|juicy)[ -](?:${word}|yield(?:s|ing|ers?)?)${end}`))) { this.info.push('High dividends are counted as more than 3% of the price in a year'); return add('>', 3) }
    return !!this.eat(new RegExp(`(?:(?:that|which|who|are|with|pay|pays|paying|have|has|having|offer|offers|offering|a|an|the|any|regular|some|out) )*${word}${end}`)) && add('>', 0)
  }
  /** Chart patterns, candles, gaps, and support and resistance. */
  private shape(): boolean {
    const scr = this.want === 'screen' || this.want === '', lead = '(?:(?:forms?|forming|formed|makes?|making|made|shows?|showing|completes?|completing|completed|has|have|having|in|with|prints?|printed|confirms?|confirmed|breaks?(?: out)?(?: of| from)?|broke(?: out)?(?: of| from)|breaking out(?: of| from)) )?(?:(?:an?|the|its) )?(?:(?:new|possible|potential|classic|clear) )?', tail = '(?: (?:chart )?(?:patterns?|formations?|setups?))?', whole = '(?! (?:or (?:triple|wedge)|breaks? (?:up|down)))'
    const broken = `(?: (?:break ?outs?|break ?downs?|breaks? out|breaks? down|breaking (?:out|down)))?`, none = (said: string, note: string) => { this.unread.push(said); this.notes.push(note); return true }
    let m: RegExpExecArray | null
    for (const [re, is, id] of this.want === 'screen' ? [...SHAPES, ...PLAIN] : SHAPES) if ((m = this.eat(new RegExp(`${lead}(?:${re.source})${whole}${tail}${broken}`)))) {
      const out = /break/.test(m[0])
      if (scr && !(out && id)) { if (out) this.info.push('Those that are still forming are listed as well'); return !!this.also.push({ k: 'pattern', is }) }
      if (!id) return none(is[0], 'That pattern can only be searched for in the screener.')
      const r = RULES.find(x => x.id === id)!
      this.info.push(`It counts once the price breaks out: ${r.text[0].toLowerCase()}${r.text.slice(1).replace(/\.$/, '')}`)
      return !!this.conds.push(rule(id))
    }
    if ((m = this.eat(new RegExp(`${lead}(${ABSENT.source})`)))) return none(m[1], 'That pattern is not looked for here. Known are double and triple tops and bottoms, head and shoulders, triangles, wedges, flags, rectangles and channels.')
    for (const [re, is] of CANDLES) if ((is.length || this.want === 'screen') && (m = this.eat(new RegExp(`${lead}(?:${re.source})(?: (?:candles?(?:tick)?s?|patterns?))*`)))) return scr ? !!this.also.push({ k: 'candle', is }) : none(is[0], 'That candle can only be searched for in the screener.')
    const one = { len: 1 }
    if ((m = this.eat(new RegExp(`${lead}(inside|outside) (?:bar|day|candle)s?`)))) { const i = m[1] === 'inside'; this.info.push(i ? 'An inside bar stays within the bar before it' : 'An outside bar reaches beyond the bar before it on both sides'); return !!this.conds.push(cmp(price('high'), i ? '<' : '>', ind('prior', 'up', one)), cmp(price('low'), i ? '>' : '<', ind('prior', 'dn', one))) }
    if (scr || /^[^A-Z]*gap/.test(this.raw)) {
      if ((m = this.eat(/(?:(?:has|have|with|is|are|was|were|on) )?(?:an? )?gap(?:s|ped|ping)?(?: (?:to the )?(up|upside|upwards?|higher|down|downside|downwards?|lower))(?! on heavy)(?: (?:at the open|today))?/))) {
        const how = this.sign(/^ ?(?:by )?(?:(more than|at least|over|>=?|less than|under|<=?) ?)?(\d+(?:\.\d+)?) ?(?:%|percent)(?: or more)?(?: (?:at the open|today|this morning))?/), up = /^(?:up|hi)/.test(m[1])
        this.sign(/^ ?this morning/)
        if (how) { const few = /^(?:less|under|<)/.test(how[1] ?? ''), v = up ? +how[2] : -how[2]; this.info.push('A gap is counted from the close before to the open'); this.conds.push(cmp(ind('gap', 'v'), up !== few ? '>' : '<', num(v))); if (few) this.conds.push(cmp(ind('gap', 'v'), up ? '>' : '<', num(0))); return true }
        this.info.push(`A gap ${up ? 'up is an open above the highest' : 'down is an open below the lowest'} price of the bar before`)
        return !!this.conds.push(cmp(price('open'), up ? '>' : '<', ind('prior', up ? 'up' : 'dn', one)))
      }
    }
    const level = '(?:(?:an?|its|their|the|key|major|strong) )*(support|resistance)(?! (?:and|&))(?: (?:levels?|zones?|areas?|lines?))?'
    if ((m = this.eat(new RegExp(`(?:(?:is|are|trading|sitting) )?(?:within (\\d{1,2}(?:\\.\\d+)?) ?(?:%|percent) (?:of|from)|(near|close to|around|at|(?:about|ready|going|set) to break(?: out)?(?: (?:above|of|through|below))?|testing|tests?|touching|touches|on|approaching|nearing|(?:hit|reach)(?:s|es|ing)?|holding(?: above| at)?|holds|bounc(?:es?|ing|ed) (?:off|from)|(?:falls?|falling|fell|drops?|dropping|pulls?|pulling|comes?|gets?|goes|rises?|rising|rose|returns?|returning|moves?)(?: (?:back|down|up))* to)) ${level}`)))) {
      const close = m[1] ? +m[1] : /^(?:at|t|on|hi|re|f|d|p|c|g|ri|m)(?!lose to)/.test(m[2]) ? 0.3 : 1, off = /^bounc/.test(m[2]), k = m[3] === 'support' ? 'sup' as const : 'res' as const
      if (!scr) return none(m[0], `How near ${m[3]} is can only be searched for in the screener. An alert can watch for “breaks ${m[3]}”.`)
      if (off) { this.info.push(`“${m[2][0].toUpperCase()}${m[2].slice(1)} ${m[3]}” is counted as within ${close}% of it and ${k === 'sup' ? 'up' : 'down'} today`); this.also.push({ k: 'chg', op: k === 'sup' ? '>' : '<', v: 0 }) }
      else if (!m[1]) this.info.push(`“${m[2][0].toUpperCase()}${m[2].slice(1)}” is counted as within ${close}%`)
      this.info.push(`${m[3][0].toUpperCase()}${m[3].slice(1)} is where the price turned three times or more`); this.rank ??= { k, d: 1 }
      return !!this.also.push({ k, op: '<', v: close })
    }
    if ((m = this.eat(new RegExp(`(?:breaks?|breaking|broke|broken|clears?|clearing|cross(?:es|ing)?|clos(?:es?|ing)|moves?|moving|goes|going|rises?|rising|falls?|falling|drops?|dropping|break ?outs?|break ?downs?|loses?|losing)((?: (?:out|through|above|below|over|under|past|up|down|of|from))*) ${level}`)))) {
      const up = m[2] === 'resistance'
      if ((up ? /below|under|down/ : /above|over|up/).test(m[1])) return none(m[0], `Only a break above resistance or below support is looked for.`)
      if (this.want === 'test') return none(m[0], 'Breaks of support and resistance can be searched for and watched, but not tested on past prices.')
      return !!this.conds.push({ k: 'signal', id: 'auto_sr', p: {}, sig: up ? 'up' : 'dn' })
    }
    if (!scr && (m = this.eat(new RegExp(level)))) return none(m[0], 'Support and resistance can be searched for, and an alert can watch for “breaks support”, but they cannot be tested on past prices.')
    if (this.want === 'screen' && this.eat(/(?:about|ready|going|close|set) to break ?out/)) { this.info.push('“About to break out” is counted as within 1% below resistance'); this.rank ??= { k: 'res', d: 1 }; return !!this.also.push({ k: 'res', op: '<', v: 1 }) }
    // Without a name for what it breaks out of, it is the next resistance.
    if ((m = this.eat(new RegExp(`(?:(?:has|have|is|are|that|just${scr ? '' : '|recently'}) )*(?:break(?:ing|s)|broke|broken) (out|down)(?! (?:of|above|below|from|through|to|under|over|at|\\$? ?\\d))${this.want === 'screen' ? '|break ?(out|down)s?(?! (?:of|above|below|from|through|to|under|over))' : ''}`)))) { if (this.want === 'test') return none(m[0], 'Breaks of support and resistance can be searched for and watched, but not tested on past prices.');  return !!this.conds.push({ k: 'signal', id: 'auto_sr', p: {}, sig: (m[1] ?? m[2]) === 'out' ? 'up' : 'dn' }) }
    return false
  }
  /** "more than 10% above its 200-day average", "within 5% of the 50-day average", "near the 50-day average" */
  private gap(): boolean {
    const back = [this.raw, this.s, this.hint] as const
    const span = this.eat(/(?:between |from )?(\d{1,3}(?:\.\d+)?) ?(?:%|percent)? ?(?:and|to|-|–) ?(\d{1,3}(?:\.\d+)?) ?(?:%|percent) (above|over|below|under)(?: (?:the|its|their))?/), of = span && this.average(true)
    if (span && of?.k === 'ind' && of.p.len) { const up = /above|over/.test(span[3]), [lo, hi] = [+span[1], +span[2]].sort((a, b) => a - b), d = distance(of); this.conds.push(lo ? cmp(d, up ? '>' : '<', num(up ? lo : -lo)) : cmp(price(), up ? '>' : '<', of), cmp(d, up ? '<' : '>', num(up ? hi : -hi))); return true }
    ;[this.raw, this.s, this.hint] = back
    const m = this.eat(/(?:has |have |is |are )?(?:(?:extended|stretched|down|up|off|falls?|falling|fell|fallen|drops?|dropped|dips?|sinks?|slips?|slides?|rises?|rising|rose|risen|climbs?|climbed|jumps?|jumped|gains?|gained|goes|gets|moves?|moved) )?(?:(more than|at least|over|within|less than|at most|under|up to|no more than|not more than|just|only) )?(\d{1,3}(?:\.\d+)?) ?(?:%|percent) (?:or (more|less) )?(above|over|below|under|beneath|from|of|off|away from)(?: (?:the|its|their))?/), close = m ? null : this.eat(/(?:near(?:ing)?|close to|around)(?: (?:the|its|their))?/)
    const a = m || close ? this.average(true) : null
    if (a?.k !== 'ind' || !a.p.len) { [this.raw, this.s, this.hint] = back; return false }
    const v = m ? +m[2] : 2, side = m?.[4] ?? 'of', few = !m || m[3] === 'less' || /within|less|most|under|up to|no|just|only/.test(m[1] ?? ''), any = /from|of|off/.test(side), up = /above|over/.test(side), d = distance(a)
    // Further away on either side would need an "or".
    if (any && !few && !/\b(?:down|up|off)\b/.test(m![0].slice(0, 5))) { this.unread.push(back[0].slice(0, back[0].length - this.raw.length).trim()); return true }
    if (close) this.info.push('“Near” is counted as within 2%')
    if (any && few) this.conds.push(cmp(d, '>', num(-v)), cmp(d, '<', num(v)))
    else { const over = any ? /^up/.test(m![0]) : up; this.conds.push(few ? cmp(price(), over ? '>' : '<', a) : cmp(d, over ? '>' : '<', num(over ? v : -v))); if (few) this.conds.push(cmp(d, over ? '<' : '>', num(over ? v : -v))) }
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
      const scr = this.want === 'screen'
      if (scr && this.eat(/(?:(?:the )?(?:strong(?:est)?|high(?:est)?|good|best|most) )?(?:price )?momentum(?= (?:stocks|companies|shares)|$)/)) { this.info.push('Momentum is counted as the rise over the last year against the other companies'); return !!this.also.push({ k: 'strength', op: '>', v: 89 }) }
      if (scr && this.eat(/(?:(?:are|is|that|moving|trading|going) )*(?:consolidating|in consolidation|range ?bound|sideways|ranging|in a (?:tight )?range)(?= |$|[,;.])/)) { this.info.push('Going sideways is counted as an ADX below 20'); return !!this.conds.push(cmp(ind('adx', 'adx'), '<', num(20))) }
      const books = scr ? this.eat(BOOKS) : null
      if (books) { this.unread.push(books[0]); this.notes.push('Only prices, volume and dividends are known here, not earnings or debt.'); return true }
      if (this.eat(/(?:rated )?(?:a )?strong buys?/)) return !!this.also.push({ k: 'rating', op: '>', v: 0.5 })
      if (this.eat(/(?:rated )?(?:a )?strong sells?/)) return !!this.also.push({ k: 'rating', op: '<', v: -0.5 })
      const high = '(?:(?:its|their|the|a)(?: own)? )?(?:(?:52 week|1 year|one year|yearly|year\'s) )?highs?', alone = '(?![a-z]| (?:of|in|from|for|over|today|yesterday)(?![a-z]))'
      if ((m = this.eat(new RegExp(`(?:(?:is|are|trading) )?(?:within|(?:no|not) more than|less than|at most|under|just|only) (\\d+(?:\\.\\d+)?) ?(?:%|percent) (?:of|from|below|off|under) ${high}`)))) return !!this.also.push({ k: 'hi', op: '>', v: -m[1] })
      if ((m = this.eat(new RegExp(`(?:more than |at least |over )?(\\d+(?:\\.\\d+)?) ?(?:%|percent) (?:below|under|off|from) ${high}`)))) return !!this.also.push({ k: 'hi', op: '<', v: -m[1] })
      if (this.eat(/(?:at )(?:a |an |their |its )?(?:52 week|1 year|one year|yearly) highs?/)) return !!this.also.push({ k: 'hi', op: '>', v: -1 })
      if (this.eat(new RegExp(`(?:near|close to|(?:(?:is|are|trading) )?just (?:below|under|off|from)) ${high}${alone}`))) return !!this.also.push({ k: 'hi', op: '>', v: -2 })
      if ((m = this.eat(new RegExp(`(?:(?:is|are|trading) )?(far|well|way) (?:below|under|off|from) ${high}${alone}`)))) { this.info.push(`“${m[1][0].toUpperCase()}${m[1].slice(1)} below the high” is counted as more than 20%`); return !!this.also.push({ k: 'hi', op: '<', v: -20 }) }
      if (this.eat(/(?:the )?strong(?:est)?(?=(?: [a-z]+){0,3} (?:stocks|companies|shares))/)) return !!this.also.push({ k: 'strength', op: '>', v: 89 })
      if (this.eat(/(?:the )?weak(?:est)?(?=(?: [a-z]+){0,3} (?:stocks|companies|shares))/)) return !!this.also.push({ k: 'strength', op: '<', v: 11 })
    }
    if (this.want === 'screen' && this.eat(/penny stocks?/)) { this.info.push('Penny stocks are counted as those below $5'); return !!this.conds.push(cmp(price(), '<', num(5))) }
    for (const [re, id] of SIGNALS) if (this.eat(re)) return !!this.conds.push(rule(id))
    let w: RegExpExecArray | null
    if (this.want === 'screen' && (w = this.eat(new RegExp(`(?:bullish|bearish)(?= (?:[a-z]+ ){0,2}(?:${WORDS})(?![a-z]))|(?:are |look |looking )(?:bullish|bearish)|(?:rated |with )(?:a )?(?:buy|sell)(?: rating)?`)))) { const up = /bull|buy/.test(w[0]); return !!this.also.push({ k: 'rating', op: up ? '>' : '<', v: up ? 0.1 : -0.1 }) }
    // "at a new 20-day high", "breaks its 20-day high"
    const back = [this.raw, this.s, this.hint] as const
    this.eat(/(?:at|hits?|hitting|mak(?:es?|ing)|made|reach(?:es|ed|ing)?|sets?|setting|breaks?|breaking|broke|clears?|takes? out)(?= )/); this.eat(/(?:a|an|its|their|the)(?= )/)
    for (const [re, id] of SIGNALS) if (this.eat(re)) return !!this.conds.push(rule(id))
    this.eat(/new(?= )/)
    const size = this.unread.length, x = this.extreme()
    if (!x && this.unread.length > size) return true
    if (x) return !!this.conds.push(cmp(price(), x.k === 'ind' && x.plot === 'up' ? '>' : '<', x))
    ;[this.raw, this.s, this.hint] = back
    return false
  }
  private list(): boolean {
    if (this.want && this.want !== 'screen') return false
    const said = PART.exec(this.s.replace(/^(?:from|in|within) /, ''))?.[1]
    const both = (id: string) => { const a = [this.src, id].find(x => x && AS[x]), b = [this.src, id].find(x => x && !AS[x]); if (!a || !b) return false; this.rank ??= { k: AS[a][0], d: AS[a][1] }; this.src = b; return true }
    for (const [re, id] of LISTS) if (this.eat(new RegExp(`(?:(?:the )?(?:${re.source})(?: sector)? (?:${WORDS}|sector))|(?:from|in|within) (?:the )?(?:${re.source})(?: sector)?`))) { if (said) this.notes.push(`“${said}” is taken for the whole sector, ${id}.`); if (both(id)) return true; if (this.src && this.src !== id) this.unread.push(this.src); this.src = id; return true }
    for (const [re, id] of MARKETS) if (this.eat(re)) { if (both(id)) return true; if (this.src && this.src !== id) this.unread.push(this.src); this.src = id; return true }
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
    let word = '', seen = 0
    for (let guard = 0; this.s && guard < 400; guard++) {
      const grew = this.conds.length > seen
      if (grew) { this.newest = this.conds.slice(seen); if (this.soon >= 0) { this.soon = -1; this.lasting(1, 'week', 'Recently') } }
      seen = this.conds.length
      if (this.sign(/^[,;.!?"()]+/) || this.sign(/^(?:&|\+)(?= )/)) { this.cut(); continue }
      // The company, not three minutes.
      if (/^on 3M(?! ?(?:chart|bars|candles))\b/.test(this.raw)) this.skip(3)
      if (/^3M(?! ?(?:chart|bars|candles))\b/.test(this.raw) || (/^3m(?! ?(?:chart|bars|candles))\b/.test(this.raw) && !(this.want === 'compare' ? this.names.at(-1)! : this.names[0]).length && this.want !== 'screen')) { this.name('3M'); this.skip(2); continue }
      if (this.away()) { this.odd = false; continue }
      const off = this.sign(/^(?:(?:is |are |has |have )?(?:down|up|falls?|fallen|drops?|dropped)(?: by)? )?(?:(?:within |more than |less than |over |under |at least )?\d+(?:\.\d+)? ?(?:%|percent) (?:of|from|below|above|off|under|over)|near|close to|from|off) (?:(?:the|its|their|an?) )?(?:new )?all time (?:high|low)s?(?![\w'])/)
      if (off) { this.unread.push(off[0]); this.notes.push('The highest price of all time is only known in the screener and in strategy tests. Say “52-week high” instead.'); continue }
      // How near a price is to a high or low is only known for the high of a year, and only in the screener.
      if (this.order() || this.pays() || this.shape() || this.gap() || this.slope()) { this.odd = false; continue }
      const far = this.sign(this.want === 'screen' || !this.want ? NEAR : NEAR_ANY)
      if (far) { this.unread.push(far[0]); continue }
      const index = this.want === 'screen' ? null : this.eat(/s&p ?500|s&p|nasdaq(?:[ -]?100| composite)?|russell ?2000|dow(?: jones)?/)
      if (index) { this.name(index[0].toUpperCase()); continue }
      // A word in capitals inside a sentence is a ticker, even when it is also a common word: "alert me when NOW falls".
      const w = /^\S+?(?=[,;!?"()]|\.(?:\s|$)|\s|$)/.exec(this.raw)?.[0] ?? this.raw, caps = /^[A-Z][A-Z.\-]*$/.test(w) && w !== 'I' && !KNOWN.has(w.toLowerCase())
      if (caps) { this.name(w); this.skip(w.length); continue }
      // Relations the rules cannot express. Ignoring them would turn the meaning around.
      if (!/^(?:no|not) (?:(?:more|less) than|above|below)\b/.test(this.s) && (word = this.eat(/or|then|not|no|non|don't|doesn't|didn't|haven't|hasn't|won't|cannot|can't|wasn't|weren't|nor|without|except|unless|never|either|neither|isn't|aren't|excluding/)?.[0] ?? '')) { this.unread.push(word); continue }
      if (this.time(grew)) continue
      if (this.change() || this.state() || this.list() || this.bars() || this.compare()) { this.odd = false; continue }
      const clean = w.toLowerCase()
      // "Drops 10 dollars": moves are only counted in percent here.
      const by = this.sign(/^(?:is |are |has |have )?(?:(?:goes|moves) )?(?:falls?|fell|fallen|drops?|dropped|dips?|sinks?|los(?:es?|t)|rises?|rose|risen|climbs?|jumps?|gains?|gained|up|down)(?: by)?(?: \$ ?\d[\d.,]*| \d[\d.,]* ?(?:points?|pts|dollars?|bucks?|usd))(?![\p{L}\p{N}])/u)
      if (by) { this.unread.push(by[0].replace(/[.,]$/, '')); this.notes.push('Moves are counted in percent here, not in dollars or points.'); continue }
      // Shares times price, which nothing here knows. The number belongs to it.
      const sum = this.sign(/^dollar volume(?: (?:is )?(?:above|over|below|under|(?:more|less) than|at least|of) \$? ?[\d.,]+ ?(?:k|mn?|bn?|thousand|million|billion)?)?(?![\p{L}\p{N}])/u)
      if (sum) { this.unread.push(sum[0]); continue }
      if (clean === 'strategy' && this.want !== 'test') { this.plan = true; this.skip(w.length); continue }
      if (/^(?:us|american)$/.test(clean) && !new RegExp(`^\\S+ (?:${WORDS}|market)\\b`).test(this.s)) { this.names.at(-1)!.push(w); this.skip(w.length); continue }
      // Words of a question, and no company: "does the golden cross work".
      const asks = this.sign(/^(?:how(?: (?:well|good|often|much|many))?|why|should|works?(?= (?:on|for|with|in|at)\b|[?.!]?$))(?![\w'])/)
      if (asks) { this.unread.push(asks[0]); continue }
      if (/^(?:sell|buy|go|tell|hold)$/.test(clean) && (!this.names.at(-1)!.length || clean === 'sell')) { this.unread.push(w); this.skip(w.length); continue }
      if (/^(?:and|vs|versus|with|on)$/.test(clean)) this.cut()
      // "Trade Desk", "Bank of America"
      if (clean === 'trade' && /^trade desk\b/.test(this.s)) { this.names.at(-1)!.push(w); this.skip(w.length); continue }
      if (clean === 'of' && this.names.at(-1)!.length && /^bank/i.test(this.names.at(-1)!.at(-1)!)) { this.names.at(-1)!.push(w); this.skip(w.length); continue }
      if (!NOISE.test(clean) && clean !== 'vs' && clean !== 'versus' && clean !== 'today' && clean !== 'today\'s') { if (/^[\d.,%$<>=+\-−]+$/.test(w) || /^(?:above|below|over|under|between|up|down)$/.test(clean)) this.unread.push(w); else { this.name(w); this.odd = true } } else if (!/^(?:is|are|of|a|an|the|ratio)$/.test(clean)) this.odd = false
      this.skip(w.length)
    }
  }
  /** "20% below its all-time high", "up 30% from the 52-week low" */
  private away(): boolean {
    const back = [this.raw, this.s] as const
    // “Near the 20-day high”, “just below the high of the last 3 months”
    const by = this.eat(/(?:(?:is|are|that|trading|it) )*(?:near(?:ing)?|close to|just (?:below|under|off|from)(?=.* (?:high|peak|top))|just (?:above|over|off|from)(?=.* (?:low|bottom)))(?= (?:(?:the|its|their|an?)(?: own)? )?(?:\d{1,3} ?(?:day|week|month|year|bar)s? (?:high|low|peak|top|bottom)s?|(?:high|low|peak|top|bottom)s? (?:of|in|over|from) (?:the )?(?:last |past )?\d{1,3} ?(?:day|week|month|year|bar)s?)(?![a-z]))/)
    if (by) { this.raw = `2% from ${this.raw}`; this.s = `2% from ${this.s}` }
    const m = this.eat(/(?:(?:has|have|is|are|that|it) )*(?:(?:trading|down|up|off|falls?|falling|fallen|fell|drops?|dropping|dropped|rises?|rising|risen|rose|gains?|gained|climbs?|climbed|higher|lower)(?: by)? )?(?:(more than|at least|over|within|less than|at most|under|up to|no more than|not more than|just|only) )?(\d{1,4}(?:\.\d+)?) ?(?:%|percent)(?: or (more|less))? (?:above|over|below|under|from|off|of|away from) (?:(?:the|its|their|an?)(?: own)? )?(?:(\d{1,3}|one) ?(day|week|month|year|bar)(?:'s)? |(all time) |(?:yearly|annual|recent) )?(high|low|peak|top|bottom)s?(?: (?:of|in|over) (?:the )?(?:last |past )?(\d{1,3}) ?(day|week|month|year|bar)s?)?/)
    if (!m) return false
    const [n, u] = m[4] ? [+m[4].replace('one', '1'), m[5]] : m[8] ? [+m[8], m[9]] : [1, 'year'], len = m[6] ? 0 : Math.round(n * ({ week: n === 52 ? 250 / 52 : 5, month: 21, year: 250 }[u] ?? 1)), up = /^(?:high|peak|top)/.test(m[7])
    // The screener has a column of its own for the high of a year.
    if ((up && len === 250 && (this.want === 'screen' || !this.want)) || len > (this.want && this.want !== 'screen' ? 1000 : 2600) || (!len && this.want === 'alert')) { [this.raw, this.s] = back; return false }
    const few = !!by || m[3] === 'less' || /within|less|most|under|up to|no|just|only/.test(m[1] ?? ''), v = +m[2]
    if (u !== 'bar') this.size('1D')
    return !!this.conds.push(cmp(ind('fromhl', up ? 'hi' : 'lo', { len }), up === few ? '>' : '<', num(up ? -v : v)))
  }
  /** "A rising 200-day average", "the 50-day average is falling" */
  private slope(): boolean {
    const back = [this.raw, this.s, this.hint] as const
    const m = this.eat(/(?:(?:an?|the|its|their) )?(rising|falling|increasing|decreasing|climbing|declining|upward sloping|downward sloping|up ?sloping|down ?sloping)(?= )/), a = this.average(true)
    const w = a?.k !== 'ind' || !a.p.len ? null : m ?? this.eat(/(?:(?:is|are|that is) )?((?:slop|trend|point|head|mov|go)(?:es|s|ing)? (?:up|down)(?:wards?)?|rising|falling|increasing|decreasing|climbing|declining)(?! (?:above|below|through|over|under|for|to|by|\d))/)
    if (!w || a?.k !== 'ind') { [this.raw, this.s, this.hint] = back; return false }
    const up = /ris|incr|climb|up/.test(w[1])
    this.info.push(`“${w[1][0].toUpperCase()}${w[1].slice(1)}” is counted as ${up ? 'higher' : 'lower'} on each of the last 5 bars`)
    return !!this.conds.push(cmp(a, up ? 'rise' : 'fall', num(5)))
  }
  /** "Over the last five years" is the time to show or to test. After a rule, "this week" is when it happened. */
  private time(grew: boolean): boolean {
    const scr = this.want === 'screen', c = grew ? this.conds.at(-1) : undefined, event = c && (c.k === 'signal' || ['x', 'xup', 'xdn'].includes(c.op))
    if ((scr || (this.want === 'test' && c)) && this.eat(/(?:(?:just|very|quite|only) )?recent(?:ly)?/)) { if (c) this.lasting(1, 'week', 'Recently'); else this.soon = this.conds.length; return true }
    // "Above the 200-day average for 30 days", "under 300 two days in a row": on each of them.
    const was = [this.raw, this.s] as const, held = this.sign(/^(?:for )?(?:(?:at least|(more than|over)|the last|the past|all of the last) )*(\d{1,3}) ?(day|week|month|year|bar|hour)(?:s|(?<=\b1 ?\w+))( in a row| straight| running)?(?![\p{L}\p{N}])(?! ?(?:simple|exponential|moving|average|avg|[sew]?ma\b|high|low|break|chart|rsi|ago|later|after))/u)
    if (held && (held[4] || /^for (?!the)/.test(held[0]) ? c || scr || this.want === 'alert' : /^for the/.test(held?.[0] ?? '') && c?.k === 'cmp' && /^[<>]$/.test(c.op) && inDays(+held![2], held![3]) <= 250)) {
      if (!c || c.k !== 'cmp' || c.op === 'x' || c.op === 'rise' || c.op === 'fall') this.unread.push(held[0])
      else { for (const x of this.newest) if (x.k === 'cmp') x.op = x.op === 'xup' ? '>' : x.op === 'xdn' ? '<' : x.op; this.lasting(+held[2] + (held[1] ? 1 : 0), held[3], held[0].trim(), true) }
      return true
    }
    ;[this.raw, this.s] = was
    if (c && (scr || this.want === 'test') && this.eat(/(?:(?:since|from) )?yesterday/)) { this.lasting(2, 'day', 'Yesterday or today'); return true }
    const t = this.sign(/^(?:yesterday|(?:\d+ )?(?:day|week|month)s? ago)(?![\p{L}\p{N}])/u) ?? (stretch(this.s) ? null : undefined)
    if (t) { this.unread.push(t[0]); return true }
    if (t === undefined || (BARE.test(this.s) && (!this.said.length || UNBARE.test(this.whole.slice(0, -this.raw.length).trim().split(' ').at(-1)!)))) return false
    // "Alert me when it is between 2000 and 2020" is about the price.
    if ((scr || this.want === 'alert') && /^(?:from|between|(?:19|20)\d\d)/.test(this.s)) return false
    const { p, size } = stretch(this.s)!, words = this.raw.slice(0, size), n = 'back' in p ? inDays(...p.back) : 'now' in p ? (p.now === 'year' && scr ? yearDays() : inDays(1, p.now)) : 0
    if (c && (scr || (this.want === 'test' && n < 21)) && n && n <= (event ? 262 : 21)) { this.skip(size); if ('now' in p && p.now === 'year') this.lasting(n, 'day', words); else if (n > 1) this.lasting('back' in p ? p.back[0] : 1, 'back' in p ? p.back[1] : (p as { now: string }).now, words); return true }
    this.skip(size)
    // "Two days after" is no time to test.
    if (scr || ((this.want === 'test' || this.want === 'chart') && n && n < 21) || this.want === 'alert' || this.period) this.unread.push(words); else this.period = p
    return true
  }
  /** Gives the rules of the last phrase a time. */
  private lasting(n: number, unit: string, words: string, all?: true) {
    // An inside bar has to be both at once, and each rule looks at the days on its own.
    if (!all && this.newest.length > 1 && this.newest.some(c => c.k === 'cmp' && c.b.k === 'ind' && c.b.id === 'prior')) { this.unread.push(words.toLowerCase().replace(/ or today$/, '')); return }
    for (const c of this.newest) this.when.push([c, n, unit, words, all])
  }
  /** It is enough that a rule held on one of the last days. */
  private late() {
    for (const [c, n, u, words, all] of this.when) {
      const k = barsIn({ n, u, said: words }, (this.interval ??= '1D')) ?? 1, w = words.replace(/^(?:over|for|in|during|within|from|of) /i, '').replace(/^the /i, '')
      if (u !== 'bar' && !(all && u === 'day')) this.info.push(`“${w[0].toUpperCase()}${w.slice(1)}” is counted as the last ${k} ${this.interval === '1D' ? 'trading days' : k === 1 ? 'bar' : 'bars'}`)
      // "Touched the 50-day average" is two rules about one bar: the low is below it and the high above.
      const i = this.conds.indexOf(c), line = (x?: Cond) => (x?.k === 'cmp' && x.a.k === 'price' && /^(?:low|high)$/.test(x.a.f) ? JSON.stringify(x.b) : '')
      if (k > 1) for (const x of [this.conds[i - 1], c, this.conds[i + 1]]) if (x === c || (line(x) && line(x) === line(c))) { x.past = k; if (all) x.all = true }
    }
  }
  /** A further name after a condition: "AAPL above 350 and MSFT above 500". */
  private name(w: string) {
    if (!this.names.at(-1)!.length) {
      // "RSI below 30 on Apple and above 70 on Microsoft": each name has its own.
      if (this.names.length > 1 && this.conds.length > this.held) { if (this.held) this.split = true; this.told = this.conds.length }
      this.held = this.conds.length
    }
    this.names.at(-1)!.push(w)
  }
  private cut() { if (this.names.at(-1)!.length) this.names.push([]) }
  get said() { return this.names.filter(n => n.length).map(n => n.join(' ').replace(/^\$(?=[a-z])/i, '')) }
}
/** Written in capitals just as often, and not tickers in such a sentence. */
const KNOWN = new Set(['rsi', 'macd', 'adx', 'ema', 'sma', 'wma', 'hma', 'vwma', 'atr', 'cci', 'mfi', 'obv', 'vwap', 'sar', 'psar', 'bb', 'etf', 'etfs', 'us', 'ytd', 'rvol', 'dma', 'and', 'or', 'not'])

const ALERT = /^(?:please )?(?:(?:can you |could you )?(?:alert|notify|tell|warn|ping|remind|message|text|email|let) me(?: know)?|(?:set|create|make|add)(?: up)?(?: me)?(?: an?)?(?: price)? alert|alert)(?: (?:when|whenever|if|once|as soon as|each time|every time|for|on|that))?(?= |$)/i
const TEST = /^(?:please )?(?:(?:back ?)?test(?: (?:a |the )?strategy)?:?(?: (?:that|to|of|for|on))? ?)?(?:(.*?) )??(buy(?:ing|s)?|(?:go(?:ing)? )?long(?![ -]term)|(?:sell(?:ing)? |go(?:ing)? )?short(?:ing)?(?! (?:interest|term|float|ratio|squeeze)))(?:(?: (?:it|when|whenever|if|on|at|after|a|an|the))+ |((?: (?!when|if|sell)\S+){1,8}?)? (?:(?:when|whenever|if|(?:on|at|after)(?: (?:an?|the))?) |(?=(?:rsi|macd|close|price|above|below|oversold|overbought)\b)))/i
/** "Buy golden cross", without the "when" */
const ORDER = /^((?:please )?(?:(?:my |a |the )?(?:strategy|idea|rules?|plan|system)(?: is)? ?[:,]? ?)?(?:back ?test:? (?:[a-z.$]{1,12} )?)?)((?:buy|go long|short)(?: (?!(?:signals?|new|golden|death|the|an?|squeeze|interest|term|float|ratio)\b)[a-z.$]{1,12})?) (?:(?:every|each|any) )?(?=(?:golden|death) cross|new \d|\d{1,3}[ -](?:day|week|month) (?:high|low)|hammer|shooting star|(?:bullish|bearish) engulfing)/i
const SELL = /[,;]? ?(?:\b(?:and|then) )*\b(?:sell(?:ing|s)?|exit(?:ing|s)?|cover(?:ing)?|buy(?:ing)?(?: it| them)? back|buy to cover|get out|clos(?:e|ing) (?:it|(?:the |my )?(?:trade|position|long|short)))(?: (?:it|when|if|on|at|after|the|a|an|long|position|everything|all))* /i
const SCREEN = new RegExp(`^(?:please )?(?:screen|scan)\\b|\\b(?:${WORDS}|etfs|gainers|losers|(?:big(?:gest)?|largest|top|best|(?:this|last) (?:week|month|year)'?s?) winners|winners (?:since|in|of|this|over)|risers|fallers|large ?caps?|performers?|movers?|decliners?|dividend (?:payers?|${LASTING.split('|safety')[0]})|(?:high(?:est)?|best|top|good|monthly)[ -](?:dividends?|yield(?:s|ers?)?)(?! (?:yield )?(?:index|bonds?|corporate|etfs?|funds?|equity|muni)))\\b|^(?:which|what)\\b|^dividends?$`, 'i')
const COMPARE = /^(?:please )?compare\b|\b(?:vs\.?|versus|against|compared (?:with|to))\b/i

/** Words that turn the meaning round. Without them a request would do something else. */
const TURNS = /^(?:or|not|no|non|without|except|unless|never|either|neither|nor|excluding|then|(?:is|are|do|does|did|has|have|wo|ca|was|were)n't|cannot)$/
/** Indicators that were named and that no rule uses. */
const shorts = (r: Reader) => r.inds.filter(i => !r.conds.some(c => c.k === 'cmp' && [c.a, c.b].some(o => o.k === 'ind' && o.id === i.id && Object.entries(i.p).every(([k, v]) => o.p[k] === v)))).map(i => indicatorById.get(i.id)!.short)
/** Rules that no bar can pass together: "RSI below 30 and above 40". */
function clash(cs: Cond[], also: Also[] = []): boolean {
  const by = new Map<string, [number, number]>(), put = (k: string, op: string, v: number) => { const x = by.get(k) ?? [-Infinity, Infinity]; if (/^(?:>|xup)$/.test(op)) x[0] = Math.max(x[0], v); else if (/^(?:<|xdn)$/.test(op)) x[1] = Math.min(x[1], v); by.set(k, x) }
  for (const c of cs) if (c.k === 'cmp' && !(c.past && !c.all)) { if (c.b.k === 'num') put(JSON.stringify(c.a), c.op, c.b.v); else put(JSON.stringify([c.a, c.b]), c.op, 0) }
  for (const a of also) if ('op' in a) put(a.k, a.op, a.v)
  return [...by.values()].some(([lo, hi]) => lo >= hi)
}
const crossing = (cs: Cond[]) => cs.filter(c => !(c.past && !c.all) && (c.k === 'signal' || ['xup', 'xdn', 'x'].includes(c.op))).length > 1
/** What every kind of request carries: the bar size, and what was left out. */
function rest(rs: Reader[], more: string[] = [], rules: Cond[][] = [], also: Also[] = []): Pick<Ask, 'interval' | 'unread' | 'mixed' | 'turned' | 'never' | 'notes' | 'info' | 'period'> {
  const all = rs.flatMap(r => r.interval ?? []), every = [...new Set(rs.flatMap(r => r.unread))], unread = every.filter(u => !every.some(o => o !== u && o.split(' ').includes(u))), notes = [...new Set(rs.flatMap(r => r.notes))], info = [...new Set(rs.flatMap(r => r.info))]
  const apart = rs.some(r => r.apart && r.want === 'alert'), times = rs.flatMap(r => r.period ?? []), period = times[0]
  // "Buy in 2020, sell in 2022": there is only one stretch of time.
  unread.push(...times.slice(1).filter(p => tellPeriod(p) !== tellPeriod(times[0])).map(tellPeriod))
  if (!apart && rules.some(crossing)) notes.push('All of it has to happen on the same bar, which is rare.')
  return { interval: all[0], unread: [...unread, ...more], ...(rs.some(r => r.mixed) || new Set(all).size > 1 ? { mixed: true } : {}), ...(unread.some(u => TURNS.test(u)) ? { turned: true } : {}), ...(period ? { period } : {}), ...(!apart && rules.some((c, k) => clash(c, k ? [] : also)) ? { never: true } : {}), ...(notes.length ? { notes } : {}), ...(info.length ? { info } : {}) }
}

const PCT = '(?<![\\d.,])(\\d+(?:\\.\\d+)?) ?(?:%|percent)', LEAVE = '(stop(?: loss)?|target|take profit|profit target)', LEAD = '[,;]? ?(?:\\b(?:and|with|or) )*(?:an? )?'
const TRAIL = new RegExp(`${LEAD}(?:${PCT} trailing stop(?: loss)?|trailing stop(?: loss)?(?: (?:of|at))? ${PCT})`, 'gi'), EXIT = new RegExp(`${LEAD}(?:${PCT} ${LEAVE}|${LEAVE}(?: (?:of|at))? ${PCT})`, 'gi')
/** "5 days", "a week" */
const SPAN = '(?:(\\d{1,3}|an?|one|next) )?(?:trading )?(bar|candle|min(?:ute)?|hour|hr|day|week|month|quarter|year)s?'
const HOLD = new RegExp(`${LEAD}(?:then )?(?:(?:hold(?:ing)?|keep(?:ing)?)(?: (?:it|them|the (?:stock|shares|position|trade)))?(?: for)?(?: (?:the next|up to|at most|exactly))? ${SPAN}|(?:an? )?${SPAN} hold(?:ing period)?)(?![\\p{L}])`, 'iu')
const LATER = new RegExp(`^ *(?:it )?(?:after |in )?${SPAN}(?: (?:later|after(?:wards)?|of holding|have passed|has passed))?(?= *(?:$|[,;.]|(?:or|and|with|stop|target|over the|since|during|in (?:19|20)\\d)(?![\\p{L}])))`, 'iu'), OR = new RegExp(`(?:[,;] ?| or )(?:or )?(?:else )?(?:after|in) ${SPAN}(?: (?:later|at the latest))?(?= *(?:$|[,;.]|(?:or|and|with)(?![\\p{L}])))`, 'iu')
interface Exits { text: string; stop?: number; target?: number; trail?: number }
/** Takes "5% stop", "target of 20%" and "trailing stop 8%" out of a text. */
/** Takes how long a trade is held out of a text. `leaving` is the part after "sell", where "5 days" alone says it. */
function timed(text: string, leaving = false): { text: string; hold?: Span } {
  const m = HOLD.exec(text) ?? (leaving ? LATER.exec(text) ?? OR.exec(text) : null), [n, u] = m ? [m[1] ?? m[3], (m[2] ?? m[4]).toLowerCase()] : []
  if (!m || !u) return { text }
  return { hold: { n: /^\d/.test(n ?? '') ? +n! : 1, u: /^(?:bar|candle)/.test(u) ? 'bar' : /^min/.test(u) ? 'minute' : /^h/.test(u) ? 'hour' : u, said: `${n && !/^next/i.test(n) ? n : /^hour/.test(u) ? 'an' : 'a'} ${m[2] ?? m[4]}${+(n ?? 1) > 1 ? 's' : ''}` }, text: `${text.slice(0, m.index)} ${text.slice(m.index + m[0].length).replace(/^ *(?:or|and)(?![\p{L}])(?: (?:when|if|once))?/iu, '').replace(/^[,;]? ?(?:and |then )*(?:sell|exit|close|cover)(?: it)?[.! ]*$/i, '')}`.trim() }
}
function exits(text: string): Exits {
  const x: Exits = { text: '' }
  x.text = text.replace(TRAIL, (_, a, b) => { x.trail = +(a ?? b); return ' ' }).replace(EXIT, (_, a, b, c, d) => { x[/^stop/i.test(b ?? c) ? 'stop' : 'target'] = +(a ?? d); return ' ' })
  return x
}
/** Counts the time a trade is held in bars. */
function stay(h: Span | undefined, x: ReturnType<typeof rest>): Partial<Ask> & { hold?: number } {
  if (!h) return {}
  const interval = x.interval ?? suits(h), n = interval ? barsIn(h, interval) : h.n
  if (!n) return { interval, unread: [...x.unread, h.said] }
  return { hold: n, interval, ...(h.u === 'bar' || (n === 1 && h.u === 'day') ? {} : { info: [...(x.info ?? []), `“${h.said}” is counted as ${n} ${interval === '1D' ? 'trading day' : 'bar'}${n === 1 ? '' : 's'}`] }) }
}
/** "sell when up 10%" means since the purchase, unless a time is given. */
const gain = (text: string, short: boolean) => text
  .replace(new RegExp(`${PCT} (?:above|below|over|under|from|of|on) (?:(?:my|the|our) )?(?:entry|purchase|buy(?:ing)?|cost)(?: (?:price|point|basis|level))?(?![a-z])`, 'gi'), '$1%').replace(/(?:^|(?<= ))(?:it )?(?:goes|going|gone|moves?|gets) (?=(?:up|down)\b)/gi, '')
  .replace(new RegExp(`(?:^|(?<= ))(?:it(?:'s| is| has)? )?(up|gains?|rises?|down|drops?|falls?|loses?)(?: by)? ${PCT}(?! (?:in|over|within|today|this|from|on)\\b| (?:above|below|under)(?: (?:the|its|their|a))?(?: (?:\\d|[sew]?ma\\b|average|moving)| *(?:$|[,;.])))`, 'gi'), (_, w, n) => `${/^(?:up|g|r)/i.test(w) !== short ? 'target' : 'stop'} ${n}%`)
  .replace(new RegExp(`${PCT} (?:profit|gain)`, 'gi'), '$1% target').replace(new RegExp(`${PCT} loss`, 'gi'), '$1% stop').replace(/(%(?: (?:stop|target))?) or (?=(?:stop|target|\d))/gi, '$1 ')

const MACD = /\b(?:an? )?macd cross(?:over|es|ing)?(?= ?(?:$|[,;]| (?:and|with|stop|target|or)\b))/gi, macd = (up: boolean) => `macd crosses ${up ? 'above' : 'below'} macd signal`
/** "Crosses" without a side: into a trade it is upward, out of it downward. Only for two lines, because a level can be met from both sides. */
const sides = (cs: Cond[], up: boolean, text: string) => /\b(?:touch|hit|reach)/i.test(text) ? cs : cs.map(c => (c.k === 'cmp' && c.op === 'x' && c.b.k === 'ind' ? { ...c, op: up ? 'xup' as const : 'xdn' as const } : c))
/** What ends a trade that was entered on this: the other of two signals, or the same comparison the other way. */
function flip(c: Cond): Cond | null {
  // In on a 20-day high, out on a 10-day low.
  if (c.k === 'cmp' && c.b.k === 'ind' && c.b.id === 'prior') { const up = c.b.plot === 'up'; return cmp(c.a, up ? '<' : '>', ind('prior', up ? 'dn' : 'up', { len: Math.max(1, Math.round(+(c.b.p.len ?? 20) / 2)) })) }
  if (c.k === 'cmp') return c.op === 'x' ? null : { ...c, op: ({ '>': '<', '<': '>', xup: 'xdn', xdn: 'xup', rise: 'fall', fall: 'rise' } as const)[c.op] }
  const i = RULES.findIndex(r => r.id === c.sig)
  return c.id === 'auto_rules' ? (i < 0 ? null : rule(RULES[i ^ 1].id)) : c.sig === 'up' || c.sig === 'dn' ? { ...c, sig: c.sig === 'up' ? 'dn' : 'up' } : null
}
/** What people mean by "the RSI strategy", when no rules are given. */
function usual(a: Study[]): [Cond, Cond] | null {
  const i = a.at(-1)
  if (!i) return null
  const d = indicatorById.get(i.id)!, p = i.p, two = a.length === 2 && a[0].id === i.id && typeof a[0].p.len === 'number' && typeof p.len === 'number' && a[0].p.len !== p.len ? [...a].sort((x, y) => +x.p.len - +y.p.len).map(x => ind(x.id, 'v', x.p)) : null
  if (two) return [cmp(two[0], 'xup', two[1]), cmp(two[0], 'xdn', two[1])]
  const ends = ({ rsi: [30, 70, 'v'], stoch: [20, 80, 'k'], stochrsi: [20, 80, 'k'], mfi: [20, 80, 'v'], cci: [-100, 100, 'v'], willr: [-80, -20, 'v'] } as Record<string, [number, number, string]>)[i.id]
  if (ends) return [cmp(ind(i.id, ends[2], p), '<', num(ends[0])), cmp(ind(i.id, ends[2], p), '>', num(ends[1]))]
  if (/^(?:bb|kc|env)$/.test(i.id)) return [cmp(price(), '<', ind(i.id, 'dn', p)), cmp(price(), '>', ind(i.id, 'mid', p))]
  if (i.id === 'donchian') { const len = +(p.len ?? 20); return [cmp(price(), '>', ind('prior', 'up', { len })), cmp(price(), '<', ind('prior', 'dn', { len: Math.max(1, Math.round(len / 2)) }))] }
  const has = (k: string) => d.signals?.some(s => s.k === k)
  if (d.signals?.[0]?.label === 'Price crosses above') return [cmp(price(), 'xup', ind(i.id, 'v', p)), cmp(price(), 'xdn', ind(i.id, 'v', p))]
  // Lines drawn by looking back would know the future in a test.
  return has('up') && has('dn') && !d.heavy ? [{ k: 'signal', id: i.id, p, sig: 'up' }, { k: 'signal', id: i.id, p, sig: 'dn' }] : null
}
/** "Sell when it crosses back", "sell on the opposite" */
const BACK = /^(?:when |if |on |at )*(?:it |they |the |this |that |price )*(?:cross(?:es)?|goes|turns|comes|falls) ?(?:back|again|the other way(?: round)?)(?: (?:down|under|below))?[.! ]*$|^(?:when |if |on |at |in |crosses |down(?:ward)?s? )*(?:the )?(?:opposite|reverse|inverse|downwards?)(?: (?:happens|cross|signal|case|is true))?[.! ]*$/i
/** "Buy at 300", "sell at the upper band": a place the price gets to. */
const spot = (text: string) => text.replace(/^(?:an? |the )?(rsi|mfi|stoch(?:astic)?) (?:of |at )?(\d{1,2})(?= *(?:$|,))/i, (_, i, n) => `${i} is ${+n < 50 ? 'below' : 'above'} ${n}`).replace(/^(?= *(?:the |its |their )?(?:(?:upper|lower|middle)(?: [a-z]+)* band|\$ ?\d[\d.,]*|\d[\d,]*(?:\.\d+)?(?! ?(?:%|percent|days?|weeks?|bars?|[a-z]))|\d{1,3}[ -]?(?:day|week|bar|sma|ema)(?: (?:sma|ema|ma|(?:moving )?average|line))*|(?:sma|ema) ?\d+) *(?:$|,))/i, 'price touches ')
/** "Go long when …, go short when …" */
const WHEN = '(?: (?!when|if|on|at)\\S+){0,2} (?:(?:when|whenever|if|on|at) |(?=(?:below|above|rsi|macd|price)\\b))', LONG = '(?:buy(?:ing)?|(?:go(?:ing)? )?long)(?! (?:it |them )?(?:back|to cover|term)\\b)', SHORT = '(?:go(?:ing)? |sell(?:ing)? )?short(?:ing)?'
const BOTH = [[LONG, SHORT], [SHORT, LONG]].map(([a, b]) => new RegExp(`^(.*?\\b${a}${WHEN}.+?)[,;.]? ?(?:\\b(?:and|then|but) )*\\b(${b}${WHEN}.+)$`, 'i'))
function both(t: string): Ask | null {
  const k = BOTH.findIndex(re => re.test(t)), m = k < 0 ? null : BOTH[k].exec(t)
  if (!m) return null
  // What comes second may speak of what came first: "long when RSI is below 30, short when above 70".
  const seen: { x?: Reader } = {}, one = trade(m[1], undefined, seen), two = trade(m[2], seen.x)
  if (one?.k !== 'test' || two?.k !== 'test' || one.short === two.short || !one.buy.length || !two.buy.length) return null
  const [a, b] = k ? [two, one] : [one, two], say = (f: 'notes' | 'info') => { const l = [...new Set([...(a[f] ?? []), ...(b[f] ?? [])])]; return l.length ? { [f]: l } : {} }
  const time = one.period ?? two.period, other = one.period && two.period && tellPeriod(one.period) !== tellPeriod(two.period) ? [tellPeriod(two.period)] : []
  return { ...one, ...two, short: false, names: [...new Set([...one.names, ...two.names])], buy: a.buy, sell: a.sell, turn: { buy: b.buy, sell: b.sell }, stop: one.stop ?? two.stop, target: one.target ?? two.target, interval: one.interval ?? two.interval, unread: [...one.unread, ...two.unread, ...other], ...(time ? { period: time } : {}), ...(one.interval && two.interval && one.interval !== two.interval ? { mixed: true } : {}), ...say('notes'), ...say('info') }
}
/** "buy when ..., sell when ..." in either order. */
function trade(text: string, after0?: Reader, seen?: { x?: Reader }): Ask | null {
  const t = text.replace(ORDER, '$1$2 when ').replace(/([<>]=?)/g, ' $1 ').replace(/ +/g, ' ').replace(/\b(?:enter(?:ing)?|entry)(?: (?:long|a trade|the trade|is))?:?(?= (?:when|if|on|at|once|above|below)\b)/i, 'buy').replace(/^(.*\bbuy\b.*?[,;.]? )exit(?:ing)?(?= (?:above|below)\b)/i, '$1sell when price').replace(/[,;]? (?:and |then )*hold(?:ing)?(?: (?:it|them))? (?:until|till|til) /i, ', sell when ').replace(/ (?:every|each|any) time(?: that)?(?= )/gi, ' when'), m = TEST.exec(t)
  if (!m) return trial(t)
  const two = after0 || seen ? null : both(t)
  if (two) return two
  const short = /short/i.test(m[2]), after = t.slice(m[0].length), before = (m[1] ?? '').replace(/(?:^| )(?:go|going|sell|selling)$/i, '').replace(/^(?:(?:my|a|the|this|new) )?(?:strategy|idea|rules?|plan|system)(?: is)?:?(?= |$)/i, '').trim(), cut = SELL.exec(after), first = !cut && !short && /^(?:sell|exit)\b/i.test(before) ? SELL.exec(`${before} `) : null
  // "Buy on a MACD cross, sell on a MACD cross": each side has its own direction.
  const sided = (s: string, up: boolean) => s.replace(MACD, macd(up))
  // The high since it was bought is what a trailing stop watches.
  const peak = (s: string) => s.replace(new RegExp(`(?:it(?:'s| is| has)? )?(?:is )?(?:down|off|falls?|fallen|drops?|dropped|loses?|pulls? back|gives? back)(?: by)?(?: more than)? ${PCT} (?:from|below|off) (?:the|its|a) (?:recent )?(?:high(?:est)?(?: (?:point|price|close))?|peak|top)(?! of)(?: since [\\w ]+)?`, 'gi'), '$1% trailing stop')
  const t1 = timed(cut ? after.slice(0, cut.index) : after), t2 = timed(cut ? after.slice(cut.index + cut[0].length) : first ? before.slice(first[0].length).replace(/[,;]? ?(?:and|then)?$/, '') : '', !/\bat\b/i.test((cut ?? first)?.[0] ?? '')), hold = t1.hold ?? t2.hold
  const enter = exits(spot(sided(t1.text, !short))), leave = exits(gain(spot(sided(short ? t2.text : peak(t2.text), short)), short))
  // "Buy when RSI is below 30, sell at 70"
  const of = (text: string, c?: Cond) => { const n = /^price touches (\d{1,3}(?:\.\d+)?) *$/.exec(text), e = c?.k === 'cmp' && c.a.k === 'ind' ? ENDS[c.a.id] : undefined; return n && e && +n[1] >= e[0] && +n[1] <= e[1] && c?.k === 'cmp' && c.b.k === 'num' && c.b.v !== +n[1] ? cmp(c.a, +n[1] > c.b.v ? '>' : '<', num(+n[1])) : null }
  // What leaves may speak of what entered: "sell when it goes above 70".
  // Orders fill at the next open, so a trade cannot end at the close of the day it began.
  const close = /^ *(?:(?:at|by|on|before) )?(?:the )?(?:end of (?:the )?(?:day|session)|(?:market |day's )?close|eod)(?: of (?:the )?(?:day|session))?[.! ]*$/i.exec(leave.text); if (close) leave.text = ''
  const x = new Reader(enter.text, 'test', after0), y = new Reader(leave.text, 'test', x), who = new Reader(first ? '' : [before, m[3]].filter(Boolean).join(' , '), 'chart'), rs = [who, x, y]
  if (!x.conds.length && !cut) return trial(t)
  if (seen) seen.x = x
  const trail = enter.trail ?? leave.trail, buy = sides(x.conds, !short, enter.text), back = BACK.test(leave.text) && buy.length === 1 ? flip(buy[0]) : null, sell = back ? [back] : sides(y.conds, short, leave.text)
  const at = of(leave.text, buy.at(-1))
  if (at) sell.splice(0, sell.length, at)
  if (back) { y.names = [[]]; y.unread = [] }
  const all = rest(rs, [...who.conds.map(describe), ...rs.flatMap(shorts), ...(close ? [close[0].trim()] : [])], [buy, sell])
  if (close) all.notes = [...(all.notes ?? []), 'Selling at the close of the same day cannot be tested. Try “sell the next day”.']
  return { k: 'test', names: rs.flatMap(r => r.said), short, buy, sell, stop: enter.stop ?? leave.stop, target: enter.target ?? leave.target, ...(trail ? { trail } : {}), ...all, ...stay(hold, all) } as Ask
}
const TRY = /^(?:please )?(?:can you )?(?:back ?)?test(?:ing)?(?: (?:a|an|the|my|this))?(?: strategy)?(?: (?:of|for|with|using|on|that uses))?:? (?=\S)/i
/** "Test the golden cross on SPY" */
function trial(t: string): Ask | null {
  const m = TRY.exec(t)
  if (!m) return null
  // "Test RSI 30/70 on AAPL"
  const pair = /\b((?:\d{1,2}[ -]?(?:day )?)?(?:(?:stoch(?:astic)? )?rsi|mfi|stoch(?:astic)?)(?: ?\(?\d{1,2}\)?)?) (\d{1,2})(?: ?(\/|-|and) ?| )(\d{1,2})\b(?! ?(?:%|[mhd]\b|min|hour|hr|day|bar|[sew]?ma\b|\/))/i.exec(t)
  if (pair && (pair[3] ? +pair[2] < +pair[4] : limits(+pair[2], +pair[4]))) return trade(t.slice(m[0].length).replace(pair[0], `buy when ${pair[1]} is below ${pair[2]} and sell when ${pair[1]} is above ${pair[4]}`).replace(/ strateg(?:y|ies)\b/i, ''))
  // The turtles went in on 55 days and out on 20.
  const turtle = /\bdonchian(?: channels?)? (\d{1,3})(?: ?[,/] ?| | and )(\d{1,3})\b/i.exec(t)
  if (turtle) return trade(t.slice(m[0].length).replace(turtle[0], `buy at ${turtle[1]} day high and sell at ${turtle[2]} day low`).replace(/ strateg(?:y|ies)\b/i, ''))
  const { text: left, hold } = timed(t.slice(m[0].length)), e = exits(left.replace(/\b(sma|ema|wma|ma) ?(\d{1,3})(?: ?\/ ?|, ?| | and )(\d{1,3})(?! ?%|[\d.])\b/i, (_, k, a, b) => `${/^ma$/i.test(k) ? 'sma' : k} ${a} and ${/^ma$/i.test(k) ? 'sma' : k} ${b}`).replace(/ strateg(?:y|ies)\b/i, '').replace(/\b((?:sma|ema|wma|ma) ?\d+|\d+[ -]?(?:day|sma|ema|ma)(?: (?:moving )?average)?) cross(?:over|es|ing)?(?= (?!above|below|over|under|up|down|the|its|\d|[se]ma)|$)/i, '$1').replace(/(?<!\b(?:above|below) (?:the )?)\b(?:an? )?macd (?:cross(?:over|es|ing)?|signal)(?! (?:above|below|up|down|over|under|signal|the|its|line|zero|\d))(?![\p{L}])/iu, macd(true))), r = new Reader(e.text, 'test')
  let buy = sides(r.conds, true, e.text), sell: Cond[] = [], own = ''
  const back = buy.length === 1 && !e.stop && !e.target && !e.trail && !hold ? flip(buy[0]) : null, known = buy.length ? null : usual(r.inds)
  if (known) { buy = [known[0]]; sell = hold ? [] : [known[1]]; own = 'You gave no rules, so these are the usual ones' } else if (back) { sell = [back]; own = 'You did not say when to sell, so it is when the opposite happens' }
  const x = rest([r], known ? [] : shorts(r), [buy, sell])
  return { k: 'test', names: r.said, short: false, buy, sell, stop: e.stop, target: e.target, ...(e.trail ? { trail: e.trail } : {}), ...x, ...(own ? { info: [...(x.info ?? []), own] } : {}), ...stay(hold, own ? { ...x, info: [...(x.info ?? []), own] } : x) } as Ask
}
function alert(r: Reader, t: string): Ask {
  // "Alert NVDA 180"
  const bare = r.conds.length || r.also.length || !r.said.length || /\b(?:up|down|by|falls?|drops?|rises?|gains?|loses?|in a row|red|green|not|hold|moves?|points?)\b/i.test(t) ? [] : r.unread.filter(u => /^\$?\d[\d,]*(?:\.\d+)?$/.test(u)), level = bare.length === 1 ? cmp(price(), 'x', num(+bare[0].replace(/[$,]/g, ''))) : null
  if (level) { r.conds.push(level); r.unread = r.unread.filter(u => u !== bare[0]) }
  if (r.said.length > 1 && /\b(?:both|all of them|(?:at|on) the same (?:time|day)|together|simultaneously)\b/i.test(t)) r.notes.push('Each symbol is watched on its own, so this does not wait for all of them.')
  return { k: 'alert', names: r.said, conds: r.conds, close: r.close || /\b(?:(?:at|on)(?: the| a)?(?: daily| weekly| monthly)? close|(?:daily|weekly|monthly) close)\b/i.test(t), ...(r.apart ? { apart: true } : {}), ...(/\b(?:every|each) time\b/i.test(t) ? { every: true } : {}), ...rest([r], [...shorts(r), ...r.also.map(tellAlso)], [r.conds]) }
}
/** Who asks for a dividend below some number means stocks that pay one. */
const screen = (r: Reader): Ask => (r.also.some(a => a.k === 'yield' && a.op === '<' && a.v > 0.01) && !r.also.some(a => a.k === 'yield' && a.op === '>') && r.also.push({ k: 'yield', op: '>', v: 0 }), { k: 'screen', src: r.src, conds: r.conds, also: r.also, ...(r.rank ? { rank: r.rank } : {}), ...rest([r], [...r.said, ...shorts(r)], [r.conds], r.also) })

const TYPOS: [RegExp, string][] = [[/\b(do|does|did|is|are|was|were|has|have|wo|ca)nt\b/gi, "$1n't"], [/\b(?:beetwe+n|betwen|bet?ewen|beetwen)\b/gi, 'between'], [/\b(?:abve|abov|aboce|abouve|aobve)\b/gi, 'above'], [/\b(?:belwo|bleow|belov|blow)\b(?= \$?\d| the| its)/gi, 'below'], [/\b(?:over|under)[ -]?(?:bougth|bougt|bouth|brought)\b/gi, 'overbought'], [/\bover bought\b/gi, 'overbought'], [/\b(?:over sold|oversolt|oversould)\b/gi, 'oversold'], [/\b(?:averge|avarage|averege|avrage|averag)(s?)\b/gi, 'average$1'], [/\bwich\b/gi, 'which'], [/\b(?:crosess|croses|crossses)\b/gi, 'crosses'], [/\bcorss\b/gi, 'cross'], [/\b(?:stoks|stcks|stokcs|sotcks)\b/gi, 'stocks'], [/\b(?:alrt|alart|allert)\b/gi, 'alert'], [/\b(?:volum|volumne|volme)\b/gi, 'volume'], [/\bwekly\b/gi, 'weekly'], [/\b(?:dayly|dialy|daly)\b/gi, 'daily'], [/\bmonthy\b/gi, 'monthly'], [/\b(?:percant|precent|pct)\b/gi, 'percent']]
const DIGITS = ['two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']
const ASKED = 'send me an? (?:alert|message|notification|email|text)|(?:give|set) me an alert|set an alert|alert me|let me know|notify me|tell me|ping me|warn me|message me|remind me'
/** Sectors that can stand without the word "stocks", when something is said about them. */
const ALONE = /^((?:(?:show(?: me)?|find(?: me)?|list|give me|get)(?: the| all)? |any |all )?)(tech|technology|financials|banks|health ?care|pharma|biotech|industrials|staples|utilities|materials|telecom|media|energy|real estate)(?= (?:above|below|with|under|over|up|down|near|at|in an?|trading|that|which|having|where|oversold|overbought|making|hitting|breaking|crossing|close to)\b)/i
/** Whether the words at this place say when to get out: a word for selling stands last before them, and one for buying is somewhere. */
function wayOut(all: string, at: number): boolean {
  const out = [...all.slice(0, at).matchAll(/\b(?:(buy|buys|bought|buying|long|enter|entered|entering|short|get in)|sell|sells|sold|selling|exit|exits|exited|exiting|get out|got out|(?<!\b(?:the|a|its|daily|last|when|if|and) )close(?= (?:it|when|if|once|after|the|my|out)\b))\b/gi)].at(-1)
  return !!out && !out[1] && /\b(?:buy|buys|bought|buying|long|enter|entered|entering|short|get in)\b/i.test(all)
}
/** Brings the many ways to write something into one. */
function tidy(text: string): string {
  let t = text.trim().slice(0, 300).replace(/\s+/g, ' ')
  for (const [re, w] of TYPOS) t = t.replace(re, w)
  t = t.replace(/(?<!\b(?:start|beginning|middle|end|rest|half|quarter|lows?|highs?|months?|weeks?|days?|top|bottom|peak) )\b(?:in|of|during|over|for|within|so far) (?:this|the current) year\b(?!['’])/gi, 'this year')
  // "When it's above 300" is no company, and "above it's 200-day average" means "its".
  t = t.replace(/\bit['’]s (?=\d{1,4}[ -]?(?:day|week|month|year|bar|[sewd]?ma)|(?:upper|lower|average|moving)\b)/g, 'its ').replace(/\b([Ii]t|[Tt]hey|[Tt]hat)['’](?:s|re)\b/g, (_, w) => `${w} ${/^they/i.test(w) ? 'are' : 'is'}`)
  t = t.replace(/\b(?:(?:us|u\.s\.) )?(?:10|ten)[ -]?(?:year|yr)s? (?:(?:us )?(?:treasury|government|bond) )?(?:yields?|rates?|treasur(?:y|ies)|notes?)\b/gi, 'treasury yield')
  t = t.replace(/\bjohnson ?(?:and|&|\+) ?johnson\b/gi, 'JNJ').replace(/\bprocter ?(?:and|&|\+) ?gamble\b/gi, 'PG').replace(/ ?@ ?(?=\$? ?\d)/g, ' at ').replace(/\ball-?time\b/gi, 'all time').replace(/\b(?:aths?|all time highs)\b/gi, 'all time high')
    .replace(/\b(?:m(?:ar)?ke?t ?cap|mcap)(?:itali[sz]ation)?\b/gi, 'market cap').replace(/\b52 ?-?w(?:(?:ee)?ks?)?(?: |-)?(?:hi|h|high)(s?)\b/gi, '52 week high$1').replace(/\b52 ?-?w(?:(?:ee)?ks?)?(?: |-)?(?:lo|l|low)(s?)\b/gi, '52 week low$1')
    // “Down 5% over 10 days” is a time. Only “over the 10 day average” is a line.
    .replace(/\b((?:down|off|up|f[ae]lls?|fallen|drop(?:s|ped)?|lost|loses?|declined?|rose|rises?|risen|climb(?:s|ed)?|gain(?:s|ed)?)(?: by)?(?: (?:more than|less than|at least|over|under|between|from))? \d+(?:\.\d+)? ?%?(?: ?(?:and|to|-|–) ?\d+(?:\.\d+)? ?%?)?(?: percent| or more)?) over (?=\d{1,3} (?:trading |business )?(?:days|weeks|months|years)\b(?! ?(?:simple|exponential|moving|averages?|avg|[sew]?ma|highs?|lows?)\b))/gi, '$1 over the last ')
    .replace(/\b(?:(?:has|have|is|are) )?(down|off|up|f[ae]lls?|fallen|drop(?:s|ped)?|lost|loses?|declined?|rose|rises?|risen|climb(?:s|ed)?|gain(?:s|ed)?)(?: by)? (?:between |from )?(\d+(?:\.\d+)?) ?%? ?(?:and|to|-|–) ?(\d+(?:\.\d+)?) ?(?:%|percent) ((?:from|below|off|above) (?:(?:the|its|their|an?) )?(?:(?:52 week|(?:1|one)[ -]year|all time|yearly|recent|\d{1,3}[ -]?(?:day|week|month)) )?(?:highs?|lows?|peaks?|tops?|bottoms?))\b/gi, (_, w, a, b, of, at, all) => {
      const d = /^(?:down|off|f|dr|lo|de)/i.test(w) ? 'down' : 'up', o = of.replace(/\ban? (?=\S)/, 'the ')
      // As a way out, it is over at the first limit.
      return wayOut(all, at) ? `is ${d} ${a}% ${o}` : `is ${d} more than ${a}% ${o} and is ${d} less than ${b}% ${o}`
    })
    .replace(/\b(?:(?:has|have|is|are) )?(down|off|up|f[ae]lls?|fallen|drop(?:s|ped)?|lost|loses?|declined?|rose|rises?|risen|climb(?:s|ed)?|gain(?:s|ed)?)(?: by)? (?:between )?(\d+(?:\.\d+)?) ?%? ?(?:and|to|-|–) ?(\d+(?:\.\d+)?) ?(?:%|percent) (above|below|over|under) (?=(?:(?:the|its|their|an?) )?(?:\d{1,3}[ -]?(?:day|week|month|bar)|[sew]?ma\b|vwap|moving|average))/gi, (_, _w, a, b, o) => `is ${a}% to ${b}% ${/^[au]?(?:above|over)/i.test(o) ? 'above' : 'below'} `)
    .replace(/\b(?:(?:more than|at least|over) )?(doubled|tripled|halved)(?: in (?:price|value))?\b/gi, (_, w) => ({ d: 'up 100%', t: 'up 200%', h: 'down 50%' }[w[0].toLowerCase() as 'd']))
    .replace(/\b(above|below|over|under) (?:an? |the |its |their )?(rising|falling) (\d{1,3}[ -]?(?:day|week|bar)s?(?: (?:simple|exponential))?(?: moving)?(?: average)?|[sew]ma ?\d{1,3}|\d{1,3} ?[sew]ma)\b/gi, '$1 the $3 and $2 $3')
    .replace(/\b(?:breaking|breaks?|broke) out to (?=(?:an? )?new )/gi, 'making ').replace(/\b(tech(?:nology)?|energy|oil|banks?|financials?|health ?care|pharma|biotech|industrials?|consumer|utilit(?:y|ies)|materials?|real estate) (?=(?:gainers|losers|winners|risers|fallers|decliners|movers|performers)\b)/gi, '$1 stocks ')
    .replace(/\b((?:top|best)(?: \d{1,3})?(?: (?!(?:gainers?|losers?|winners?|risers?|fallers?|decliners?|movers?|performers?)\b)[a-z&-]+){0,4}?)(?<! (?:sort|rank|order)(?:ed)?(?: (?:them|it|these|those))?) by (?=(?:market cap(?:italization)?|market value|size)\b)/gi, '$1 sorted by ')
    // “Biggest” is the size only before companies, and not in “biggest gainers” or “biggest dividend stocks”.
    .replace(/(?<!\b(?:above|below|over|under|than|near|at|to|is) )\b(?:top )?(?:(\d{1,3}) (?:largest|biggest)|(?:largest|biggest) (\d{1,3}))((?: (?:us|u\.s\.|american|public|listed|tech|technology|software|semiconductor|semi|chip|energy|oil|gas|and|&|banks?|banking|financials?|insurance|health|healthcare|health-care|care|pharma|pharmaceutical|biotech|industrials?|consumer|retail|utilit(?:y|ies)|materials?|mining|real|estate|media|communications?|telecom|internet|car|auto|airline|defen[cs]e)){0,4} (?:stocks|companies|shares|firms)\b)(?: by (?:market cap(?:italization)?|market value|size)\b)?/gi, (_, a, b, x) => `top ${a ?? b}${x} sorted by market cap`)
    .replace(/(?<!\b(?:sort|rank|order)(?:ed)?(?: (?:them|it|these|those))?),? by (?:market cap(?:italization)?|market value|size)\b/gi, (_, at, all) => (/\b(?:top|best)\b(?: \d{1,3})?(?: (?!(?:gainers?|losers?|winners?|risers?|fallers?|decliners?|movers?|performers?)\b)[a-z&-]+){0,3} (?:stocks|companies|shares|firms)\b/i.test(all.slice(0, at)) && !/\bsorted by\b/i.test(all) ? ' sorted by market cap' : ''))
    .replace(/\b(?:anything|everything|any|all)(?= (?:(?:that|which)(?: (?:is|are|has|have|was))? |with |up |down |above |below |over |under |near |at a ))/gi, 'stocks')
    .replace(/\b(hammer|doji|engulfing|star|harami|marubozu|soldiers|crows|piercing line|cloud cover) (?:candle(?:stick)?s?|patterns?)(?: patterns?)?\b/gi, '$1')
    .replace(/\b(?:a |the )?break ?outs? (?:of|above|over|from) (?=(?:an? |the |its )?\d{1,3}[ -]?(?:days?|weeks?|months?|years?)[ -]highs?\b)/gi, '').replace(/\b(?:a |the )?break ?downs? (?:of|below|under|from) (?=(?:an? |the |its )?\d{1,3}[ -]?(?:days?|weeks?|months?|years?)[ -]lows?\b)/gi, '')
    .replace(/\b(\d{1,3})[ -]?(day|week|month)s?[ -]break ?outs?\b/gi, 'new $1 $2 high').replace(/\b(\d{1,3})[ -]?(day|week|month)s?[ -]break ?downs?\b/gi, 'new $1 $2 low')
    .replace(/\b(?:fails? to hold|(?:does not|doesn't|does n't|can't|cannot|can not) hold)\b(?: above)?/gi, 'falls below').replace(/\b(?:hits?|reach(?:es)?|gets to) my (?:price )?(?:target|goal|level)(?: price)?(?: (?:of|at))?(?= \$? ?\d)/gi, 'hits')
    .replace(/\b(?:is |at |is at |hits |reaches |gets to |goes to |falls to |drops to |rises to |costs )(\$? ?\d[\d,]*(?:\.\d+)?)(?: dollars)? or (?:(less|lower|below|under|cheaper)|(?:more|higher|above|over))\b/gi, (_, n, d) => `is ${d ? 'below' : 'above'} ${n}`)
    .replace(/\b(crosse[sd]?|crossing) ((?:the |its )?(?:[se]?ma ?\d+|\d+[ -]?(?:day|[se]?ma)(?: (?:moving )?average)?)) (up(?:wards?)?|down(?:wards?)?|from (?:above|below))\b/gi, (_, c, x, d) => `${c} ${/up|below/i.test(d) ? 'above' : 'below'} ${x}`)
  const often = (n: string) => ({ twice: 2, double: 2, triple: 3 }[n.toLowerCase()] ?? parseFloat(n)), times = '(\\d+(?:\\.\\d+)?(?= ?(?:x|times)\\b)|twice|double|triple)(?: ?(?:x|times))?', than = '(?: (?:the|its|their|as much as|higher than|more than|of|\\*))*(?: ?(\\d+)[ -]day)?', rvol = (who: string, n: string, d?: string) => `${d ? `${d} day ` : ''}relative volume${who} above ${often(n)}`
  t = t.replace(new RegExp(`\\b(?<!(?:relative|dollar) )volume((?: (?:on|of|for|in) [\\w.]+)?)(?: (?:is|was|at|of))?(?: ?(?:>=?|at least|(?:more|greater|higher) than|over|above))? ?(?:at least )?${times}${than} ?(?:(?:average|avg|normal|usual)(?: volume)?)?(?= |$|[,.)])`, 'gi'), (_, who, n, d) => rvol(who, n, d)).replace(new RegExp(`\\b${times}${than}(?: (?:average|avg|normal|usual))? volume\\b`, 'gi'), (_, n, d) => rvol('', n, d))
  t = t.replace(/\bvolume of (?=\d+(?:\.\d+)? ?(?:k|m|mn|b|bn|million|thousand)\b(?! (?:chart|bars|candles)))/gi, 'volume above ')
  t = t.replace(/^(?:hi|hey|hello)[, ]+(?=\S+ \S)/i, '').replace(/[,;]? (?:thanks|thank you|thx|pls|please|plz)[.! ]*$/i, '').replace(/ (?:right now|at the moment|as of now)\b/gi, '')
    // "up 1,5%", "above 350,50"
    .replace(/(?<![\d.,])(\d+),(\d{1,2})(?= ?(?:%|(?:percent|thousand|million|billion|trillion|mn|bn)\b))/gi, '$1.$2').replace(/((?:\$|\b(?:above|below|over|under|at|to|than|hits?|reach(?:es)?|touch(?:es)?|cross(?:es)?) \$?) ?\d+),(\d{1,2})(?![\d,%]|\.\d| ?(?:and|or|&|[,/]|days?|weeks?|bars?|[sew]?ma)(?![a-z]))/gi, '$1.$2')
    .replace(new RegExp(`\\b(${DIGITS.join('|')})(?= (?:straight |consecutive )?(?:percent|(?:day|week|month|year|bar|hour|session|candle)s?)\\b)`, 'gi'), w => String(DIGITS.indexOf(w.toLowerCase()) + 2))
    .replace(/\b(\d{1,3}) ((?:straight |consecutive )?)sessions?\b/gi, '$1 $2days').replace(/\b(\d{1,2}) (?:straight|consecutive) (day|week|month|bar|hour|candle)s?\b/gi, '$1 $2s in a row').replace(/\b(\d{1,2}) (up|down|green|red|positive|negative) (day|week|month|bar|candle)s?(?: in a row)?\b/gi, '$2 $1 $3s in a row').replace(/\b(\d{1,2}) (day|week|month|bar)s straight\b/gi, '$1 $2s in a row')
    .replace(/\b(?:(?:has |have |was |were |is |are |been |it )*(?:clos(?:es?|ed|ing)|gone|goes|finish(?:es|ed)?|been|ends?|ended) )?(up|down|green|red|higher|lower|positive|negative) (\d{1,2} (?:day|week|month|bar|candle)s in a row)/gi, (_, w, n) => `${/^(?:up|gr|hi|po)/i.test(w) ? 'up' : 'down'} ${n}`)
    // "50/200 SMA cross", "EMA 9/21 crossover"
    .replace(/\b(sma|ema|wma|ma) cross(?:over|es|ing)?(?: of)? (\d{1,3})(?: ?\/ ?|,? and | x |,? )(\d{1,3})\b/gi, (_, k, a, b) => `${/^ma$/i.test(k) ? 'sma' : k} ${a} crosses ${/^ma$/i.test(k) ? 'sma' : k} ${b}`)
    .replace(/\b(\d{1,3})(?:[ -]?days?)? ?(?:\/|x|and|&) ?(\d{1,3})(?:[ -]?days?)? ?(?:(sma|ema|wma)|d?ma|(?:moving )?averages?)? ?cross(?:over|es|ing)?\b(?! (?:above|below|over|under|up|down))/gi, (_, a, b, k) => `${k ?? 'sma'} ${a} crosses ${k ?? 'sma'} ${b}`)
    .replace(/\b(sma|ema|wma|ma) ?(\d{1,3}) ?(?:\/|,|x|and|&| ) ?(\d{1,3}) ?cross(?:over|es|ing)?\b(?! (?:above|below|over|under|up|down))/gi, (_, k, a, b) => `${/^ma$/i.test(k) ? 'sma' : k} ${a} crosses ${/^ma$/i.test(k) ? 'sma' : k} ${b}`)
  // "When Apple hits 300 send me an alert"
  const end = new RegExp(`[,;.]? ?(?:\\b(?:then|please|and|just) )*\\b(?:${ASKED})[.! ]*$`, 'i').exec(t)
  if (end?.index) { const s = t.slice(0, end.index); t = ALERT.test(s) ? s : `alert me when ${s.replace(/^(?:please )?(?:when|whenever|if|once|as soon as) /i, '')}` }
  // "What if I bought SPY when RSI was below 30 and sold when it was above 70", "enter SPY when …, exit when …"
  t = t.replace(/^(?:and )?what (?:if|happens if|happens when|would happen if|would have happened if) (?:i|we|you|someone) (?:had |would |only |always )*(?:bought|buys?)\b(.*)$/i, (_, s) => `buy${s.replace(/\bsold\b/gi, 'sell')}`).replace(/^enter(?: long| a long)?(?: (?:on|in|into))?(?= .*\bexit\b)/i, 'buy')
  return t.replace(ALONE, '$1$2 stocks')
    .replace(/^(?:please )?(?:switch|change|go|move)(?: (?:it|this|the chart|this chart))?(?: (?:in)?to)?(?= (?:an? |the )?(?:daily|weekly|monthly|hourly|\d+ ?(?:m|mins?|minutes?|h|hours?|d|days?|w|weeks?))\b)/i, 'chart')
    .replace(/\b(?:an? )?(?:(bullish|bearish) (?:macd cross(?:over|ing)?|cross(?:over|ing)? (?:of|in|on) (?:the )?macd)|macd (bullish|bearish) cross(?:over|ing)?|macd cross(?:es|ed|ing)? (up|down)(?:wards?)?(?! (?:through|above|below|past|to)\b))(?= |[,;.]|$)/gi, (_, a, b, c) => macd(/^(?:bull|up)/i.test(a ?? b ?? c)))
    // Companies whose tickers are common words.
    .replace(/\bon semi(?:conductors?)?\b/gi, 'ON').replace(/(?<![$:])\bON\b/g, s => (/[a-z]/.test(text) ? `$${s}` : s))
    .replace(/\b(when|if) (now|all|be|a) (?=(?:goes|falls|rises|drops|is|crosses|closes|hits|reaches|breaks)\b)/i, (_, w, s) => `${w} ${s.toUpperCase()} `)
}
const AT = '(?:(?:that|which) )?(?:(?:are|is|have|has|just) )*(?:touch(?:ing|es|ed)?|hit(?:s|ting)?|test(?:ing|s|ed)?|at)(?: (?:the|its|their))?'
/** "Any stock", "all stocks", "a stock": more than the one on the chart. */
const ANY = /\b(?:an?|any|every|each|some) (?:[a-z]+ )?(?:stock|company)\b|\b(?:stocks|companies)\b|\bany (?!price|close|time|day|bar|move)/i
const SAYS = new RegExp(`\\b(?:${WORDS}|sector)\\b`, 'i')

/** "How is the market doing", "strongest sectors": there are pages for these. */
const PORTFOLIO = /^(?:(?:show|open|see|view|go to|check|analy[sz]e|how(?:'s| is| are| did| much is| risky is)?|what(?:'s| is| are)?)(?: me)? )?(?:the (?:value|performance|risk|returns?|dividends) of )?my (?:portfolio|holdings?|investments?|own stocks|stocks (?=doing|worth))(?: ?(?:doing|do|worth|page|performance|returns?|risk|value|up|down|today|now|right now|overall|so far|this year))*[?.! ]*$|^what do i own[?.! ]*$|^(?:open |show )?portfolio[?.! ]*$/i
/** Words that are said of many stocks and name none. */
const COMMON = /^(?:s&p|stocks?|shares?|companies|funds?|etfs?|dividends?|growth|value|tech|blue|chips?|small|mid|large|mega|caps?|index|different|other|good|bad|new|old|us|american|foreign|in|of|the|my)$/i
const OWN = /^(?:please )?(?:(?:i|we)(?:'ve| have)?(?: just| also)? (bought|sold|purchased|own|hold|have|got)|(?:just )?(bought|sold|purchased)|(add)(?=.* to (?:my |the )?(?:portfolio|holdings)[.! ]*$))(?: another)? (\d[\d,]*(?:\.\d+)?) (?:more )?(?:(?:shares?|stocks?|units?) (?:in )?)?(?:of )?(?!in\b)(.+)$/i
/** “I bought 10 Apple at 150 on May 3, 2023”. Only the past: “buy” is about a rule or an order. */
function own(text: string, now = Date.now()): Ask | null {
  const m = OWN.exec(text)
  if (!m) return null
  const qty = +m[4].replace(/,/g, ''), day = new Date(now), today = Date.UTC(day.getFullYear(), day.getMonth(), day.getDate())
  let s = ` ${m[5].replace(/ to (?:my |the )?(?:portfolio|holdings)[.! ]*$/i, '').replace(/[.! ]+$/, '')} `, price: number | undefined, t: number | undefined
  const cut = (re: RegExp) => { const x = re.exec(s); if (x) s = `${s.slice(0, x.index)} ${s.slice(x.index + x[0].length)}`; return x }, ago = cut(/ (?:about )?(\d{1,3}|a|an|one|two|three|four|five) (day|week|month|year)s? ago(?= )/i)
  if (ago) { const n = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5 }[ago[1].toLowerCase()] ?? +ago[1], d = new Date(today), u = ago[2].toLowerCase(); if (u === 'day' || u === 'week') d.setUTCDate(d.getUTCDate() - n * (u === 'week' ? 7 : 1)); else d.setUTCMonth(d.getUTCMonth() - n * (u === 'year' ? 12 : 1)); t = d.getTime() }
  else if (cut(/ yesterday(?= )/i)) t = today - 864e5
  else if (cut(/ today(?= )/i)) t = today
  else { const x = / (?:on |back on |from )?(?:the )?(\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[/.]\d{1,2}[/.]\d{2,4}|[a-z]{3,9} \d{1,2}(?:st|nd|rd|th)?,? \d{4}|\d{1,2}(?:st|nd|rd|th)?(?: of)? [a-z]{3,9},? \d{4})(?= )/i.exec(s), d = x && dayOf(x[1].replace(/ of /i, ' ').replace(/,/g, '')); if (x && d) { t = d; s = `${s.slice(0, x.index)} ${s.slice(x.index + x[0].length)}` } }
  const p = cut(/ (?:bought |sold )?(?:at|for|@|priced at) ?(?:about |around |an average of |an average price of )?[$€£]?(\d[\d,]*(?:\.\d+)?)[$€£]?( ?(?:in total|total|altogether|in all))?(?: ?(?:dollars?|usd|bucks|each|apiece|a share|per share|a piece|on average))*(?= )/i)
  if (p) price = +p[1].replace(/,/g, '') / (p[2] ? qty : 1)
  const whole = s.replace(/ +/g, ' ').trim(), name = whole.replace(/ (?:shares?|stocks?)$/i, '')
  // Anything else in there was not understood, so a name has to look like one.
  if (!(qty > 0) || !name || !/[a-z]/i.test(name) || name.split(' ').length > 5 || /\b(?:when|if|at(?!&)|(?<!\$)on|for|above|below|percent|and(?! co(?:mpany|\.)?(?: |$))|or|after|before|days?|weeks?|months?|years?|last|reasons?|questions?|problems?)\b|[%\d]{3}/i.test(name)) return null
  // “5 energy stocks”, “100 shares”: nobody is named.
  if (name.split(' ').every(w => COMMON.test(w))) return null
  const all = new Reader(`${name} stocks`, 'screen')
  if (all.src && !all.said.length) return null
  const sold = /sold/i.test(m[1] ?? m[2] ?? '')
  return { k: 'own', names: [name.replace(/^\$(?=[A-Z])/, '')], qty: sold ? -qty : qty, ...(price !== undefined ? { price } : {}), ...(t !== undefined ? { t } : {}), ...(name === name.toLowerCase() && (/ stocks$/i.test(whole) || /^[a-z]+s$/.test(name)) ? { kind: true } : {}), unread: [] }
}
const MARKET = /^(?:(?:show|open|see|view|give|go to|what(?:'s| is| are)?|how(?:'s| is| are| did| was)?|which(?: are)?)(?: me)?(?: the)? )?(?:(?:stock )?markets? (?:overview|summary|today|doing(?: today)?|breadth|brief(?:ing)?|page|report|health|do today|going|mood)|stock market|(?:strongest|weakest|best|worst|top|leading|lagging|hottest)(?: performing)? sectors?(?: (?:today|this (?:week|month|year)|right now|now|are (?:leading|strongest|weakest)))?|sectors? (?:performance|strength|rotation|rankings?|are (?:strongest|weakest|leading|lagging)|is (?:strongest|weakest|leading|lagging)))[?.! ]*$/i
const HEAT = /^(?:(?:show|open|see|view|go to)(?: me)?(?: the| a)? )?(?:(?:stock )?(?:market )?heat ?map|(?:market|sector) map)(?: of (?:the )?(?:market|stocks|sectors|s&p ?500))?[?.! ]*$/i
/** "Price of Apple", "how is Apple doing": the chart shows it. */
const PRICE = /^(?:what(?:'s| is) |show(?: me)? |get )?(?:the )?(?:current |latest |live )?(?:stock |share )?price (?:of|for) (?:an? )?(.{1,40}?)(?: (?:stock|shares?))?(?: (?:today|now|right now))?[?.! ]*$|^(?:what(?:'s| is) |show(?: me)? |get )?(?:the )?(.{1,40}?)(?:'s)? (?:(?:stock |share )?price|stock quote|quote)(?: (?:today|now|right now))?[?.! ]*$|^how(?:'s| is| are| did) (.{1,40}?)(?: (?:stock|shares?))? (?:doing|performing|trading|do)(?: (?:today|now|right now|this week))?[?.! ]*$/i
const DID = /^(?:show(?: me)? )?(?:how(?:'s| is| has| have| did| does) (.{1,40}?)(?: (?:stock|shares?))? (?:do|done|doing|been doing|perform(?:ed|ing)?|trad(?:ed|ing)|go|gone)|(?:the )?(?:(?:(?:stock |share )?price )?(?:performance|history)|returns?) (?:of|for) (.{1,40}?)|(?!(?:the )?(?:best|worst|top|strongest|weakest|sectors?|stocks?|total)\b)(.{1,40}?)(?:['’]s)? (?:(?:stock |share )?(?:price )?)?(?:performance|history|returns?)) ((?:over|in|since|during|from|between|this|last|the last|the past|past|for|ytd|year to date)\b.+?)[?.! ]*$/i
/** "What should I buy?" Nothing can answer that, so what the list is and what it is not is said with it. */
const ADVICE = /^(?:(?:what|which)(?: (?:are|is))?(?: the| some)? |(?:show|give|find|tell)(?: me)?(?: the| some)? |the |some )?(?:(?:best|good|top|hot|great|right) )?((?:[a-z]+ ){0,2}?)(?:(?:stocks?|shares|companies) )?(?:(?:that )?(?:should|can|do|could|would) i (?:buy|invest in|trade)|to (?:buy|invest in|own|trade|watch)|(?:are|is) (?:good|best|worth|right|the best)(?: (?:to buy|buys?|buying|to invest in)))(?: (?:right now|now|today)| ((?:tomorrow|next|this|in|for|under|below|above|over|with|near|at|that|which|from) .{2,80}?))?[?.! ]*$/i

/** "Report on Apple", "does Coca-Cola pay a dividend", "stocks like Nvidia": one page tells what the past says about a stock. */
const TOPIC = '(report|analysis|deep dive|profile|seasonality|seasonals?|(?:best|worst|strongest|weakest|good|bad) months?|drawdowns?|(?:max(?:imum)?|biggest|worst|largest|deepest) (?:drawdowns?|falls?|drops?|crash(?:es)?)|(?:(?:next|last|latest|recent) )?dividends?(?: (?:history|yields?|payments?|growth|dates?))?)'
/** “First Solar” and the like are names, and no first dividend. */
const WHICH = '(?:(?:most recent|last|next|latest|upcoming|previous|first(?! (?:solar|horizon|american|citizens|industrial|majestic|republic|financial|hawaiian|foundation|interstate|bancorp|merchants|trust|quantum))) )*'
const REPORT: RegExp[] = [
  new RegExp(`^(?:(?:show|open|see|view|give|get|make|write|create|run|pull up|go to)(?: me)?(?: (?:the|a|an))? )?(?:the |(?:what|when) (?:is|are|was|were) (?:the )?|what's the )?(?:(?:full|complete|detailed|stock|company|risk) )?${TOPIC} (?:on|of|for|about|from) (?:the )?(.{1,40}?)(?: stock| shares?)?[?.! ]*$`, 'i'),
  new RegExp(`^(?:(?:show|open|see|view|give|get|(?:what|when) (?:is|are|was|were)|what's)(?: me)? )?(?:the )?${WHICH}(.{1,40}?)(?:['’]s?)? (?:(?:full|stock|risk|share|company) )?${TOPIC}[?.! ]*$`, 'i'),
  /^(?:does|do|did|has|is|will|when (?:does|did|do|will)|how (?:much|often|many)(?: (?:in )?(dividends?))? (?:does|did|do|has|is)) (.{1,40}?)(?: stock| shares?)? (?:(?:ever|last|still|even) )?(?:pay|paying|paid)(?: (?:any|a|its|the|out|in|next|of|as))*(?: (dividends?))?(?: (?:next|now|today|every (?:month|quarter|year)|a year|per (?:year|share)))*[?.! ]*$/i,
]
/** “When did Apple split its stock”, “has Costco ever had a stock split”, “last split of Tesla”, “NVDA 10 for 1 split”. */
const RATIO = '\\d{1,3} ?(?:-|:| )?(?:for|to)?(?:-|:| )? ?\\d{1,3}', SPLITS: RegExp[] = [
  `(?:(?:show|open|see|view|give|get|list|find)(?: me)? |(?:what|when) (?:is|are|was|were) |what's )?(?:the |all )?${WHICH}(.{1,40}?)(?:['’]s?)?(?: (?:last|first|latest|next|most recent|recent|upcoming|previous|past|stock|share|reverse|forward|${RATIO}))* splits?(?: (?:history|dates?|ratios?|records?))?`,
  `(?:(?:when|how often|how many times|how|(?:in )?what years?|on what (?:day|date)) )?(?:did|does|do|has|have|had|is|was|will|would|could) (.{1,40}?)(?: (?:stocks?|shares?|ever|never|last|first|just|recently|previously|still|even|have|had|do|done|doing|been|be|get|go(?:ing|ne)? through|going|planning|plan|about|likely|expected|due|announced?|announcing|considering|to|on|a|an|another|any|its|their|the|new|reverse|forward|${RATIO}))*[ -](?:splits?|splitting)(?: (?:its|the|their|stocks?|shares?|before|again|lately|recently|yet|next|last|soon|ever|history|in the past|${RATIO}))*`,
  `how many (?:times (?:has|have|did) (.{1,40}?) split|(?:stock |share )?splits (?:has|have|did|does) (.{1,40}?)(?: stock| shares?)?(?: (?:had|have|done|do|made|gone through))?)(?: (?:its (?:stock|shares)|so far|in total|ever))*`,
  `(?:(?:show|open|see|view|give|get|list|find)(?: me)? |(?:what|when) (?:is|are|was|were) |what's )?(?:the |all |all the )?(?:(?:last|first|latest|next|most recent|recent|upcoming|previous|past|stock|share|reverse|forward|${RATIO}) )*splits?(?: (?:history|dates?|ratios?|records?))? (?:of|for|by|in|on|from) (?:the )?(.{1,40}?)(?: stock| shares?)?`,
].map(p => new RegExp(`^${p}[?.! ]*$`, 'i'))
/** What stands before “split” and is more than a name: “did Apple go up after the split”. */
const NOSPLIT = /\b(?:after|before|since|during|around|vs|versus|and|or|go|goes|went|up|down|rise|rose|fall|fell|if|how|that|into|between|like|price|chart|banana|announce[sd]?|announcing|planning|plans|ever|again|have|had|having)\b|^(?:buy|sell|short|hold|test|alert|chart|compare|stocks?|shares?|list)\b/
/** The stock on the chart. */
const HERE = /^(?:it|they|there|(?:(?:the|this|that|its|their) )?(?:own )?(?:stock|company|shares?)|its|their|(?:the|this|that)(?: one)?|(?:the )?(?:last|first|latest|next|most recent))$/i
const LIKE = /^(?:(?:show|find|list|give|get|see)(?: me)? |(?:what|which)(?: (?:are|other))? )?(?:(?:the )?(?:(?:other|some|all|most) )?(?:stocks|companies|shares|tickers|names) )?(?:(?:that|which) )?(?:(?:are|is) )?(?:(?:the )?(?:most )?(?:like|similar to|comparable to|correlated (?:with|to))|(?:moves?|moving|trades?|trading|behaves?|behaving) (?:the )?(?:most )?(?:like|(?:together |the same )?(?:with|as)|similar(?:ly)? to)|peers of|alternatives to) (?:the )?(.{1,40}?)(?: stock| shares?)?[?.! ]*$/i
const TELL = /^(?:please )?(?:analy[sz]e|(?:can you )?tell me (?:(?:all|everything|more|something) )?about|(?:everything|all|info|information|facts) (?:about|on)|research|look into|how (?:risky|volatile|safe|dangerous) (?:is|are)) (?:the )?(.{1,40}?)(?: stock| shares?)?[?.! ]*$/i
/** Words that no name of a company is made of. */
const NONAME = new RegExp(`\\b(?:${WORDS}|market|sectors?|industry|earnings|when|if|whenever|which|what|that|above|below|over|under|with|without|no|my|this|these|those|high|highest|low|lowest|best|worst|top|biggest|largest|good|monthly|weekly|daily|quarterly|yearly|annual|all|any|every|today|tomorrow|alerts?|strategy|backtest|chart|crossover|rsi|macd|[es]ma|average|ex|next|upcoming|recent|latest|reverse|patterns?|it|pay|pays|paying)\\b|^(?:an?$|does|do|did|is|are|was|has|how|why|who|whose|will|would|could|should)\\b`, 'i')
/** “Of the week”, “of all time”: a time and no company. */
const ATIME = /^(?:(?:the|a|an|one|last|past|single|whole|entire|all|\d+) )*(?:days?|weeks?|months?|quarters?|years?|decades?|centur(?:y|ies)|sessions?|stocks?|me|risk|max|time|times|history|record|ever)$/i
function report(t: string): Ask | null {
  // One name and nothing else: no time, no indicator, no sector.
  const named = (n?: string) => { if (!n || n.split(' ').length > 5 || !/[a-z]/i.test(n) || (NONAME.test(/^[A-Z]/.test(n) ? n.replace(/(?<=\w) (?:Companies|Company)$/, '') : n) && !/^(?:LOW|ALL|A|IT)$/.test(n)) || ATIME.test(n)) return false; const r = new Reader(n, ''), s = new Reader(`${n} stocks`, 'screen'), w = new Reader(`stocks with ${n}`, 'screen'); return !r.inds.length && !r.conds.length && !r.interval && !r.period && !(s.src && !s.said.length) && !w.conds.length && ![...s.also, ...w.also].some(a => a.k === 'pattern' || a.k === 'candle') }
  const go = (name: string, part?: Part): Ask => ({ k: 'go', names: [name], view: 'report', ...(part ? { part } : {}), unread: [] })
  // In capitals it is the ticker of Gartner.
  const here = (n?: string) => !!n && n !== 'IT' && HERE.test(n), current = (part?: Part): Ask => ({ k: 'go', names: [], view: 'report', ...(part ? { part } : {}), unread: [] })
  const like = LIKE.exec(t), on = TELL.exec(t)
  if (like && named(like[1])) return go(like[1], 'like')
  if (on && named(on[1])) return go(on[1])
  const bare = t.replace(/ (?:(?:since|from|after) \d{4}|(?:over|in|for|during) the (?:last|past) [\w ]{1,20})[?.! ]*$/i, '').replace(/(?<=\b(?:dividend|split|pay|paid).*)(?<!russell)(?: (?:in|for|during|of))? (?:(?:19|20)\d\d|(?:last|this) (?:year|quarter))[?.! ]*$/i, '')
  if (/\bsplit/i.test(bare)) for (const re of SPLITS) {
    const name = re.exec(bare)?.slice(1).find(Boolean)
    if (!name || NOSPLIT.test(name)) continue
    if (here(name)) return current('splits')
    if (named(name)) return go(name, 'splits')
  }
  for (const [i, re] of REPORT.entries()) {
    const m = re.exec(bare), name = m?.[i % 2 ? 1 : 2]
    if (!m || (i === 2 && !m[1] && !m[3])) continue
    const topic = i === 2 ? 'dividend' : m[i ? 2 : 1].toLowerCase()
    const part: Part | undefined = /dividend/.test(topic) ? 'dividends' : /season|month/.test(topic) ? 'months' : /draw|fall|drop|crash/.test(topic) ? 'falls' : undefined
    if (part === 'dividends' ? here(name) : /^(?:it|the|(?:(?:the|this|that) )?(?:stock|company)|(?:its|their)(?: (?:stock|company))?)$/i.test(name!) && name !== 'IT') return current(part)
    if (named(name)) return go(name!, part)
  }
  return null
}
/** "With dividends": the prices before each payment are lowered by it. For a list of stocks it means those that pay. */
const WITHDIV = /(?:,? ?(?:\band |\bbut )?\b(?:(?:adjust(?:ed|ing)?(?: (?:it|them|prices?|the prices?))? for|with|including|includes?|incl\.?|counting|reinvest(?:ed|ing)?) (?:the |all |re ?invested )?dividends?(?: (?:included|reinvested|adjust(?:ed|ment)))?|dividends? (?:included|reinvested|adjusted)|dividend-adjusted|total return)\b)/i

/** How the prices are drawn: “renko chart of KO”, “Apple on a log scale”. */
export interface Look { type?: ChartType; name?: string; log?: true }
const DRAWN = '(?: (?:charts?|graphs?|bars|candles(?:ticks)?|bricks|boxes|style|view))*', LOOKS: [RegExp, Look][] = ([
  [`heiki?n[- ]?ashi${DRAWN}`, { type: 'heikin', name: 'Heikin Ashi' }], [`renko${DRAWN}`, { type: 'renko', name: 'Renko' }], [`kagi${DRAWN}`, { type: 'kagi', name: 'Kagi' }], [`(?:point (?:and|&) figure|p&f|pnf)${DRAWN}`, { type: 'pnf', name: 'Point and figure' }],
  [`(?:(?:three|3)[- ])?line[- ]?break${DRAWN}`, { type: 'linebreak', name: 'Line break' }], ['range (?:bars|charts?)', { type: 'range', name: 'Range bars' }], [`(?:volume )?footprint${DRAWN}`, { type: 'footprint', name: 'Volume footprint' }], [`hollow candle(?:stick)?s?${DRAWN}`, { type: 'hollow', name: 'Hollow candles' }], [`volume candle(?:stick)?s?${DRAWN}`, { type: 'volcandles', name: 'Volume candles' }],
  ['(?:step(?:ped)?[- ]?line|step) (?:chart|graph)s?', { type: 'step', name: 'Step line' }], ['(?<!freight )line (?:chart|graph)s?', { type: 'line', name: 'Line' }], ['(?:area|(?<!iron )mountain) (?:chart|graph)s?', { type: 'area', name: 'Area' }], ['(?:ohlc |hlc )?bar (?:chart|graph)s?', { type: 'bars', name: 'Bars' }], ['baseline (?:chart|graph)s?', { type: 'baseline', name: 'Baseline' }], ['column (?:chart|graph)s?', { type: 'columns', name: 'Columns' }], ['candle(?:stick)?s? (?:chart|graph|view)s?', { type: 'candles', name: 'Candles' }],
  ['(?:log(?:arithmic)?|semi[- ]?log)(?: (?:scale|axis|charts?|graphs?|view))+', { log: true }],
] as [string, Look][]).map(([s, l]) => [new RegExp(`(?:,? (?:as|in|on|with|using|to|into|and))?(?: (?:an?|the))? (?:${s})(?=[ ,.?!])`, 'i'), l])
function drawn(t: string): Ask | null {
  if (new RegExp(`\\b(?:when|whenever|if|buy|sell|alert|tell|test|backtest|strateg(?:y|ies)|compare|vs|patterns?|${WORDS})\\b`, 'i').test(t)) return null
  let s = ` ${t} `, look = null as Look | null
  for (const [re, l] of LOOKS) { const m = re.exec(s); if (m && !(l.type && look?.type)) { look = { ...look, ...l }; s = `${s.slice(0, m.index)} ${s.slice(m.index + m[0].length)}` } }
  if (!look) return null
  if (!look.type) s = s.replace(/ candles(?:ticks)?(?= )/i, '')
  s = s.replace(/^ *(?:(?:please|can you|could you|show|open|see|view|give|get|draw|plot|make|display|switch|change|set|turn|put|use|pull up|chart|me|it|this|the|an?|to|of|for) )+/i, ' ').replace(/ (?:charts?|graphs?|scale)(?= |[.?!])/gi, ' ').replace(/^ *(?:of|for) /i, ' ').replace(/ {2,}/g, ' ').replace(/[ .?!]+$/, '').trim()
  if (!s) return { k: 'chart', names: [], inds: [], look, unread: [] }
  const r = request(`chart ${s}`)
  return r?.k === 'chart' && (r.names.length || !r.unread.length) ? { ...r, look } : null
}

/** What a request asks for, or null if it is no request but, say, the name of a company. */
export function ask(text: string): Ask | null {
  // At the end, before “of” and at the beginning, “charts”, “graph” and “CHART” are the same as “chart”, and no part of a name.
  const t = tidy(text).replace(/(?<=[^ ] )(?:charts|graphs?|CHARTS?|GRAPHS?|Charts?|Graphs?)(?=[ .?!]*$)/, 'chart').replace(/(?<![\w-])(?:graphs?|GRAPHS?|CHARTS?|Graphs?|Charts?)(?= (?:of|for|OF|FOR) )|^(?:(?:graphs?|GRAPHS?|Graphs?)(?= )|CHARTS?(?= [A-Z^]))/, 'chart').replace(/(?<=\bchart )(?:OF|FOR)(?= )/, w => w.toLowerCase())
  if (t.length < 3 || !/[a-z]/i.test(t)) return null
  // A whole sentence in capitals says nothing about which words are tickers.
  if (!/[a-z]/.test(t) && /\b(?:WHEN|IF|ME|THE|ABOVE|BELOW|STOCKS|WITH|SHOW|BUY|SELL|CROSS|[A-Z]+ ON [A-Z]+)\b/.test(t)) return ask(t.replace(/\b[A-Z']+\b/g, w => w.toLowerCase()))
  if (PORTFOLIO.test(t)) return { k: 'go', names: [], view: 'portfolio', unread: [] }
  const mine = own(t)
  if (mine) return mine
  if (MARKET.test(t) || HEAT.test(t)) return { k: 'go', names: [], view: HEAT.test(t) ? 'heatmap' : 'market', unread: [] }
  if (/^(?:(?:show|open|see|view|go to)(?: me)?(?: the)? )?(?:stock )?report[?.! ]*$/i.test(t)) return { k: 'go', names: [], view: 'report', unread: [] }
  const bare = WITHDIV.test(t) && !new RegExp(`\\b(?:${WORDS})\\b`, 'i').test(t) ? t.replace(WITHDIV, ' ').replace(/ {2,}/g, ' ').trim() : ''
  if (bare) {
    const r = ask(bare), one = r ? null : new Reader(bare.replace(/^(?:please )?(?:show|open|chart|plot|draw)(?: me)?\b/i, '').trim(), '')
    if (r?.k === 'chart' || r?.k === 'compare') return { ...r, adj: true }
    if (one && one.said.length === 1 && !one.unread.length) return { k: 'chart', names: one.said, inds: [], adj: true, unread: [] }
  }
  // The full name of a fund, not a question about shares.
  if (/\b(?:fund|trust|etf)(?: (?:etf|class [a-z]|investor|admiral))* shares$/i.test(t)) return null
  // What something is called is no wish to see it.
  if (/^(?:what(?:'s| is| are| does| do)|how (?:do|does|to|can)|why|explain|define|meaning of) /i.test(t) && LOOKS.some(([re]) => re.test(` ${t} `))) return null
  const page = report(t) ?? drawn(t)
  if (page) return page
  const tip = ADVICE.exec(t)
  if (tip && /\b(?:what|which|best|good|top|hot|great|right|stocks?|shares|companies)\b/i.test(t)) {
    const r = screen(new Reader(`${tip[1]}stocks rated strong buy ${tip[2] ?? ''}`, 'screen'))
    return { ...r, notes: [...(r.notes ?? []), 'Nobody can tell which stocks will rise. This lists the ones that 26 averages and oscillators rate Strong buy today. In the past, such stocks did no better than others.'] }
  }
  const name = PRICE.exec(t)?.slice(1).find(Boolean)
  if (name && !/\b(?:rowe|when|if|above|below|over|under|stocks|closing|average)$|\b(?:of|and|vs|when|if|above|below|stocks)\b/i.test(name)) return { k: 'chart', names: [name], inds: [], unread: [] }
  // "How did Tesla do in 2022", "performance of Amazon since 2015"
  const did = DID.exec(t), past = did && request(`chart ${did[1] ?? did[2] ?? did[3]} ${did[4]}`)
  if (past?.k === 'chart' && past.period && past.names.length === 1 && !past.unread.length) return past
  const al = ALERT.exec(t), test = al ? null : trade(t)
  const one = (a: Ask): Ask => (a.k !== 'screen' && !a.names.length && ANY.test(t) ? { ...a, notes: [...(a.notes ?? []), `${a.k === 'test' ? 'A test looks at' : 'This would watch'} one symbol, here the one on the chart. To look through all stocks, ask for “stocks with …”.`] } : a)
  if (test) return one(test)
  // "Tell me which stocks are oversold" wants the list, "tell me when" wants to wait.
  if (al && /^(?:please )?(?:(?:can|could) you )?(?:(?:tell|let) me\b|(?:notify|alert|message|ping|text|email) me (?:(?:of|about) )?(?:which|what|(?:all )?(?:the )?stocks)\b)/i.test(t) && /\b(?:which|what|stocks|companies)\b/i.test(t) && !/\b(?:when|whenever|if|once|as soon as|(?:each|every) time)\b/i.test(t)) { const r = request(t.slice(al[0].length).trim()); if (r?.k === 'screen') return r }
  if (al) return one(alert(new Reader(t.slice(al[0].length), 'alert'), t))
  // "Golden cross strategy on SPY", "QQQ RSI 30/70"
  const plan = !TRY.test(t) && (/^(?!.*\b(?:compare|stocks)\b).+(?<!\b(?:of|on|for|in|with|open|show|and|vs)) strateg(?:y|ies)(?= (?:on|for|with|using)\b|$)/i.test(t) || /\brsi(?: ?\(?\d{1,2}\)?)? \d{1,2} ?\/ ?\d{2}\b(?! ?\/)/i.test(t)) ? trial(`test ${t}`) : null
  if (plan?.k === 'test' && plan.buy.length) return plan
  // "What is a golden cross" wants an explanation, and there is none here.
  const why = !SAYS.test(t) && /^(?:what(?:'s| is| are| does| do)|how|why|explain|define|meaning of)\b/i.test(t), r = request(t)
  if (why && r?.k !== 'compare' && (r?.k !== 'chart' || !/^what/i.test(t))) return null
  if (r?.k === 'alert' && (/^(?:is|are|was|were|has|have|had|did|does|do|will|can|should)\b/i.test(t) || /\?$/.test(t))) r.notes = [...(r.notes ?? []), 'Questions are not answered here, but an alert can watch for it.']
  return r
}
function request(t: string): Ask | null {
  const plainly = /^(?:please )?compare\b/i.test(t)
  if (COMPARE.test(t)) {
    const r = new Reader(t.replace(/^(?:please )?compare\b/i, '').replace(/\b(?:vs\.?|versus|against|compared (?:with|to))\b/gi, ',').replace(new RegExp(`\\bto\\b(?! (?:now|today|present|date|${TILL}))`, 'gi'), ',').split(new RegExp(`(,|\\band\\b(?! ${TILL}))`, 'i')).map(p => (/^ *(?:now|all|be|low|on|key|see|a) *$/i.test(p) ? p.toUpperCase() : p)).join(''), 'compare')
    if (r.said.length > 1 || plainly) return { k: 'compare', names: r.said, ...rest([r], [...r.conds.map(describe), ...shorts(r)]) }
  }
  if (SCREEN.test(t)) {
    const r = new Reader(t.replace(/^(?:please )?(?:screen|scan)(?: for)?\b/i, '').replace(/^(?:which|what)\b/i, '')
      // To touch a line, a bar only has to reach it.
      .replace(new RegExp(`${AT} (upper|lower) (?=(?:bollinger |keltner |bb )?bands?\\b)`, 'i'), (_, s) => (/u/i.test(s) ? 'with high above the upper ' : 'with low below the lower '))
      .replace(new RegExp(`${AT} (\\d{1,3}[ -]?(?:(?:day|week)s? (?:(?:simple|exponential) )?(?:(?:moving )?average|[se]?ma)|[sed]?ma)|[se]ma ?\\d{1,3})(?![\\d\\p{L}])`, 'iu'), 'with low below the $1 and high above the $1'), 'screen')
    if (r.conds.length || r.also.length || r.src || r.rank || /^(?:please )?(?:screen|scan|which|find|list)\b/i.test(t) || (/\bstocks\b/i.test(t) && (r.inds.length || r.unread.length || r.interval)) || r.unread.some(u => / \d/.test(u) || /\bdividend/i.test(u))) return screen(r)
  }
  const r = new Reader(t, '')
  if (r.rank) return r.said.length ? null : screen(new Reader(t, 'screen'))
  if (r.conds.length || r.also.length) {
    // "Show me Apple with RSI above 70" is about the chart.
    if (r.said.length && /^(?:please )?(?:show|open|chart|plot|draw|display|pull up)\b/i.test(t) && !/\b(?:when|if)\b/i.test(t)) return { k: 'chart', names: r.said, inds: r.inds, ...rest([r], [...r.conds.map(tell), ...r.also.map(tellAlso)]) }
    // No alert can watch the past: "golden cross SPY since 1995", "EMA 20 50 cross SPY between 2010 and 2020". A price or a change "in 2022" is no strategy.
    const ago = r.period && ('from' in r.period ? /^[12]/.test(r.period.from) && +r.period.from.slice(0, 4) < new Date().getUTCFullYear() : 'back' in r.period && /^(?:year|decade)$/.test(r.period.back[1]))
    if (ago && r.said.length && !/\b(?:buy|sell|short|cover|exit)\b/i.test(t) && r.conds.every(c => c.k === 'signal' || !(c.a.k === 'price' && c.b.k === 'num') && !(c.a.k === 'ind' && /^(?:roc|since)$/.test(c.a.id)))) { const p = trial(`test ${t.replace(/^(?:did|does|do|is|was|has|when|how)(?: (?:well|often))?(?: (?:did|does|do|was|is|has))? /i, '')}`); if (p?.k === 'test' && p.buy.length && p.period) return p }
    return r.said.length || r.inds.length ? alert(new Reader(t, 'alert'), t) : screen(new Reader(t, 'screen'))
  }
  // A company may be called like an interval or an indicator, so a lone word stays a search.
  if ((r.interval || r.inds.length) && (r.said.length || r.inds.length + +!!r.interval > 1 || /\b(?:chart|show|open|add|draw|plot|with)\b/i.test(t))) return { k: 'chart', names: r.said, inds: r.inds, ...rest([r]) }
  if (r.said.length > 1 && r.period && !r.unread.length) return { k: 'compare', names: r.said, ...rest([r]) }
  if (r.said.length < 2 && r.period && !r.rank && (r.said.length || !r.unread.length)) return { k: 'chart', names: r.said, inds: [], ...rest([r]) }
  if (r.said.length && !r.unread.length && /^(?:please )?(?:show|open|chart|plot|draw|display|pull up)\b(?! text)|\bcharts?$/i.test(t)) return { k: 'chart', names: r.said, inds: [], unread: [] }
  return null
}

const short = (v: number) => (Math.abs(v) >= 1e12 ? `${+(v / 1e12).toFixed(2)} trillion` : Math.abs(v) >= 1e9 ? `${+(v / 1e9).toFixed(2)} billion` : Math.abs(v) >= 1e6 ? `${+(v / 1e6).toFixed(2)} million` : String(v))
/** A condition in words a visitor knows. */
export function tell(c: Cond): string {
  if (c.past && c.past > 1) return `${tell({ ...c, past: undefined })}, ${c.all ? 'on each of' : 'in'} the last ${c.past} bars`
  if (c.k === 'signal' && c.id === 'auto_sr') return `Breaks ${c.sig === 'up' ? 'above resistance' : 'below support'}`
  if (c.k === 'signal') return describe(c).replace(/^Signals: /, '')
  if (c.a.k === 'ind' && c.a.id === 'since' && c.b.k === 'num') return `Change ${sinceWords(String(c.a.p.from))} ${{ '>': 'is above', '<': 'is below' }[c.op as '>'] ?? 'crosses'} ${c.b.v}%`
  if (c.a.k === 'ind' && c.a.id === 'roc' && c.b.k === 'num') { const n = Number(c.a.p.len ?? 9); return `Change over ${n} ${n === 1 ? 'bar' : 'bars'} ${{ '>': 'is above', '<': 'is below' }[c.op as '>'] ?? 'crosses'} ${c.b.v}%` }
  if (c.a.k === 'ind' && c.a.id === 'fromhl' && c.b.k === 'num' && (c.op === '>' || c.op === '<')) { const up = c.a.plot === 'hi', len = Number(c.a.p.len ?? 250); return `Close is ${(c.op === '>') === up ? 'less' : 'more'} than ${Math.abs(c.b.v)}% ${up ? 'below the highest' : 'above the lowest'} price of ${len ? `the last ${len} bars` : 'all bars'}` }
  if (c.a.k === 'ind' && c.a.id === 'madist' && c.b.k === 'num' && c.b.v && (c.op === '>' || c.op === '<')) return `Close is ${(c.op === '>') === c.b.v > 0 ? 'more' : 'less'} than ${Math.abs(c.b.v)}% ${c.b.v > 0 ? 'above' : 'below'} ${c.a.p.type ?? 'SMA'} ${c.a.p.len ?? 50}`
  if (((c.a.k === 'price' && c.a.f === 'volume') || (c.a.k === 'ind' && c.a.id === 'vol')) && c.b.k === 'num' && c.op !== 'rise' && c.op !== 'fall') return describe({ ...c, b: num(0) }).replace(/0$/, short(c.b.v))
  return describe(c).replace(/Previous (\d+) (High|Low)/g, (_, n, w) => `the ${w === 'High' ? 'highest' : 'lowest'} price of ${n === '0' ? 'all bars' : n === '1' ? 'the bar' : `the ${n} bars`} before`)
}
export function tellAlso(a: Also): string {
  if ('is' in a) return `${a.k === 'pattern' ? 'Chart pattern' : 'Candle in the last 3 bars'}: ${a.is.length ? a.is.join(' or ') : 'any'}`
  if (a.k === 'sup' || a.k === 'res') return `Within ${a.v}% of ${a.k === 'sup' ? 'support' : 'resistance'}`
  const w = a.op === '>' ? 'above' : 'below'
  return a.k === 'cap' ? `Market value ${w} ${short(a.v)}` : a.k === 'chg' ? `Change today ${w} ${a.v}%` : a.k === 'hi' ? (a.op === '>' ? `Within ${-a.v}% of the 250-bar high` : `More than ${-a.v}% below the 250-bar high`) : a.k === 'strength' ? `Strength ${w} ${a.v}` : a.k === 'yield' ? (a.op === '>' && a.v <= 0 ? 'Pays a dividend' : a.op === '<' && a.v <= 0.01 ? 'Pays no dividend' : `Dividends of a year ${w} ${a.v}% of the price`) : Math.abs(a.v) < 0.5 ? `Rated ${a.op === '>' ? 'Buy or Strong buy' : 'Sell or Strong sell'}` : a.op === '>' ? 'Rated Strong buy' : 'Rated Strong sell'
}
/** How an indicator is called with its settings. */
export const tellStudy = (s: Study): string => { const d = indicatorById.get(s.id)!, v = d.params.filter(p => p.k in s.p).map(p => s.p[p.k]); return v.length ? `${d.short} ${v.join(' ')}` : d.name }
