/** Word lists and small conversions for requests in plain English. */
import { iv } from './intervals'
import { sinceWords } from './since'

/** What the list of the screener is ordered by: one of its columns, or the change over a number of bars or since a day. */
export interface Rank { k: string; /** -1 puts the largest first */ d: 1 | -1; over?: number | string }
const RANKED: Record<string, [string, string]> = {
  over: ['Largest rise', 'Largest fall'], chg: ['Largest rise today', 'Largest fall today'], atr: ['Most volatile', 'Least volatile'], cap: ['Largest market value', 'Smallest market value'], vol: ['Highest volume', 'Lowest volume'], rvol: ['Highest relative volume', 'Lowest relative volume'],
  hi: ['Nearest to the high', 'Farthest below the high'], rsi: ['Highest RSI', 'Lowest RSI'], adx: ['Highest ADX', 'Lowest ADX'], rating: ['Best rating', 'Worst rating'], strength: ['Strongest', 'Weakest'], yield: ['Highest dividend', 'Lowest dividend'], price: ['Highest price', 'Lowest price'], sup: ['Farthest from support', 'Nearest to support'], res: ['Farthest from resistance', 'Nearest to resistance'],
}
export const tellRank = (r: Rank, unit = 'bars') => `${RANKED[r.k][r.d < 0 ? 0 : 1]}${typeof r.over === 'string' ? ` ${sinceWords(r.over)}` : r.over ? ` over ${r.over} ${unit}` : ''} first`
/** Columns to order by. The longer names come first. */
export const COLUMN: [RegExp, string][] = [
  [/relative volume|rvol|unusual volume/, 'rvol'], [/volume/, 'vol'], [/market (?:cap(?:itali[sz]ation)?|value)|size/, 'cap'], [/(?:relative strength index|rsi)/, 'rsi'], [/adx|trend strength/, 'adx'], [/volatility|atr/, 'atr'], [/rated|rating/, 'rating'], [/(?:relative )?strength/, 'strength'], [/dividends?(?: (?:yields?|payers?|payouts?))?|(?:dividend )?yields?/, 'yield'], [/(?:share )?price|priced/, 'price'], [/(?:daily )?change|(?:daily )?gains?|move/, 'chg'], [/performance|returns?/, 'over'],
]

/** Chart patterns: how people call them, the names that are searched for, and the tested signal for the moment they are complete. */
export const SHAPES: [RegExp, string[], string?][] = [
  [/double bottoms?/, ['double bottom'], 'p_db'], [/triple bottoms?/, ['triple bottom'], 'p_db'], [/double tops?/, ['double top'], 'p_dt'], [/triple tops?/, ['triple top'], 'p_dt'],
  [/(?:inverse|inverted|reverse|upside down) (?:head (?:and|&|n) shoulders?|h&s)/, ['inverse head and shoulders'], 'p_ihs'], [/head (?:and|&|n) shoulders?(?: tops?)?/, ['head and shoulders'], 'p_hs'],
  [/(?:ascending|rising) triangles?/, ['ascending triangle'], 'p_tri_up'], [/(?:descending|falling) triangles?/, ['descending triangle'], 'p_tri_dn'], [/symmetric(?:al)? triangles?/, ['symmetrical triangle']],
  [/(?:falling|descending) wedges?/, ['falling wedge'], 'p_tri_up'], [/(?:rising|ascending) wedges?/, ['rising wedge'], 'p_tri_dn'], [/bull(?:ish)? flags?/, ['bull flag'], 'p_flag_up'], [/bear(?:ish)? flags?/, ['bear flag'], 'p_flag_dn'],
  [/(?:ascending|rising|up(?:ward)?) channels?/, ['ascending channel']], [/(?:descending|falling|down(?:ward)?) channels?/, ['descending channel']],
]
/** Plain words that only mean a pattern when stocks are searched for. */
export const PLAIN: typeof SHAPES = [
  [/bullish (?:(?:chart|reversal) )?patterns?/, ['double bottom', 'triple bottom', 'inverse head and shoulders', 'ascending triangle', 'falling wedge', 'bull flag']], [/bearish (?:(?:chart|reversal) )?patterns?/, ['double top', 'triple top', 'head and shoulders', 'descending triangle', 'rising wedge', 'bear flag']],
  [/triangles?/, ['ascending triangle', 'descending triangle', 'symmetrical triangle']], [/wedges?/, ['rising wedge', 'falling wedge']], [/flags?/, ['bull flag', 'bear flag']], [/channels?/, ['ascending channel', 'descending channel']], [/rectangles?/, ['rectangle']], [/(?:any |a )?(?:chart|price) patterns?/, []],
]
/** Candles that are no tested signal. */
export const CANDLES: typeof SHAPES = [
  [/dragonfly doji(?:s|es)?/, ['dragonfly doji']], [/gravestone doji(?:s|es)?/, ['gravestone doji']], [/doji(?:s|es)?/, ['doji', 'dragonfly doji', 'gravestone doji']], [/hanging m[ae]n/, ['hanging man']], [/inverted hammers?/, ['inverted hammer']], [/piercing(?: line)?/, ['piercing line']], [/dark cloud(?: cover)?/, ['dark cloud cover']],
  [/bullish (?:reversal )?candles?(?:ticks?)?/, ['hammer', 'inverted hammer', 'bullish engulfing', 'piercing line', 'tweezer bottom', 'dragonfly doji', 'three inside up', 'three white soldiers']], [/bearish (?:reversal )?candles?(?:ticks?)?/, ['shooting star', 'hanging man', 'bearish engulfing', 'dark cloud cover', 'tweezer top', 'gravestone doji', 'three inside down', 'three black crows']],
  [/tweezer bottoms?/, ['tweezer bottom']], [/tweezer tops?/, ['tweezer top']], [/three inside up/, ['three inside up']], [/three inside down/, ['three inside down']], [/(?:any )?candle(?:stick)? patterns?/, []],
]
/** Well known, but not looked for. */
export const ABSENT = /(?:(?:an? |the )?(?:inverse |inverted )?cups?(?: (?:and|&|with|n)(?: an?)? handles?)?(?! [a-z]+ (?:inc|corp))|(?:bull(?:ish)? |bear(?:ish)? )?pennants?|rounding (?:bottom|top)s?|rounded (?:bottom|top)s?|saucers?|diamond (?:top|bottom)s?|broadening [a-z]+|megaphones?|harmonic(?: patterns?)?|gartleys?|(?:elliott? )?wave(?: [1-5])? patterns?|elliott? waves?|wolfe waves?|(?:bullish |bearish )?harami(?: cross)?|marubozus?|spinning tops?)(?: patterns?| formations?)?/

/** About the business, which prices do not tell. */
export const BOOKS = /(?:(?:high|low|good|big|best|highest|lowest|with|paying|a|an|the) )*(?:(?:dividend )?payout ratios?|p\/?e(?: ratios?)?|price to earnings(?: ratios?)?|eps|earnings(?: growth)?|revenues?(?: growth)?|profits?|profitable|profit margins?|debt|undervalued|overvalued|book value|free cash flow|cash flow|short interest|insider buying|analyst ratings?|(?:value|growth)(?= (?:stocks|companies|shares)))(?: (?:is |are |of )?(?:(?:above|below|over|under|at least|(?:more|less|greater|higher|lower) than|[<>]=?) )?\$? ?\d[\d.,]*(?: ?(?:%|percent|x|mn?|bn?|million|billion)(?![a-z]))?)?/

const DAYS: Record<string, number> = { day: 1, week: 5, month: 21, quarter: 63, year: 250 }
/** Trading days in a stretch of time. */
export const days = (n: number, unit: string) => n * DAYS[unit]
export interface Span { n: number; /** bar, minute, hour, day, week, month, quarter or year */ u: string; said: string }
/** The bar size that suits a stretch of time when none was given. */
export const suits = (s: Span) => (s.u === 'bar' ? undefined : s.u === 'hour' ? '1h' : s.u === 'minute' ? (s.n % 15 ? '5m' : '15m') : '1D')
/** How many bars a stretch of time is. Null where it is less than one. */
export function barsIn(s: Span, interval: string): number | null {
  if (s.u === 'bar') return s.n
  const min = iv(interval).ms / 6e4, far = min / 1440
  // A trading day has six and a half hours.
  const k = far >= 1 ? (s.u in DAYS ? days(s.n, s.u) / (far >= 28 ? (21 * far) / 30.4375 : far >= 7 ? (5 * far) / 7 : far) : 0) : s.u in DAYS ? days(s.n, s.u) * Math.ceil(390 / min) : (s.n * (s.u === 'hour' ? 60 : 1)) / min
  return k > 0.5 ? Math.round(k) : null
}

/** A stretch of time: so far back from now, the current week or month so far, or between two dates ("2021" or "2021-03"). */
export type Period = { back: [n: number, unit: string] } | { now: string } | { from: string; to?: string }
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'], MON = `(?:${MONTHS.join('|')})[a-z]*`, YEAR = '(?:19[5-9]|20[0-2])\\d'
/** "To 2012" in "from 2008 to 2012" */
export const TILL = `(?:${MON} )?${YEAR}(?!\\d)`
/** A year at the end, as in "Netflix 2022", and the words before it that make something else of it. */
export const BARE = new RegExp(`^(?:${MON} )?${YEAR}[?.!]*$`), UNBARE = new RegExp(`^(?:since|before|until|till|after|to|by|and|or|vs|versus|in|of|at|on|than|above|below|over|under|up|down|late|early|mid|end|around|summer|winter|spring|fall|autumn|throughout|through|last|next|${MON})$|[^\\p{L}&.'-]`, 'iu')
const STRETCH = new RegExp(`^(?:(?:(?:over|for|in|during|within|from|of) )?(?:the )?(?:(?:last|past|previous) (?:(?<n>\\d{1,3}|few|couple of) )?(?<u>day|week|month|quarter|year|decade)s?|(?<n2>\\d{1,3}) ?(?<u2>years?|yrs?|y|months?|mos?|weeks|wks?|days)|(?:this|current) (?<now>week|month|quarter|year)(?: so far)?|(?<ytd>ytd|year to date))|(?:since|starting(?: (?:in|from|since))?) (?:(?:the )?(?:start|beginning) of (?:the |this )?(?<start>year|quarter|month|week)|(?:(?<part2>early|mid|late)[ -])?(?=[a-z\\d])(?<m>${MON})? ?(?<y>${YEAR})?)|(?:from |between |in )?(?<m3>${MON}) ?(?:to|and|-|–|until|till|through) ?(?<m4>${MON}),? (?<y3>${YEAR})|(?:(?:in|for|from|during|over) )?(?:the )?(?<part>q[1-4]|h[12]|(?:first|second|third|fourth|last|1st|2nd|3rd|4th) (?:quarter|half))(?: of)? (?<y4>${YEAR})|(?:(?<m5>${MON}) )?(?<y5>${YEAR})(?=[?.!]*$)|(?:(?:from|between|in|during) |(?=(?:${MON} )?${YEAR} ?(?:to|and|-|–|until|till|through) ?(?:${MON} )?(?:${YEAR}|now|today|present|date)))(?:(?<m1>${MON}) )?(?<y1>${YEAR})(?: ?(?:to|and|-|–|until|till|through) ?(?:(?<m2>${MON}) )?(?<y2>${YEAR}|now|today|present|date))?(?: onwards?)?(?! ?(?:to|and|-|–|until|till|through) ?\\$?\\d))(?<chart> charts?)?(?= ?(?:$|[,;.?!)]|(?:and|with|but|compared?|on|in(?! a row)|using|daily|weekly|monthly|hourly|that|which|who|whose|paying|yielding|trading|above|below|near|under|over|sorted|ranked|ordered)(?![a-z])))`)
/** The stretch of time a text begins with, and how long the words are. */
export function stretch(text: string): { p: Period; size: number } | null {
  const m = STRETCH.exec(text), g = m?.groups
  if (!m || !g) return null
  const unit = (u: string) => (/^d/.test(u) ? (u.startsWith('dec') ? 'decade' : 'day') : /^w/.test(u) ? 'week' : /^m/.test(u) ? 'month' : /^q/.test(u) ? 'quarter' : 'year'), at = (mo: string | undefined, y: string) => y + (mo ? `-${String(MONTHS.indexOf(mo.slice(0, 3)) + 1).padStart(2, '0')}` : '')
  const done = (p: Period) => ({ p, size: m[0].length })
  if (g.u) return done({ back: [g.n === 'few' ? 3 : g.n === 'couple of' ? 2 : +(g.n ?? 1), unit(g.u)] })
  // "1 month chart" is about the size of the bars.
  if (g.u2) return g.chart && g.n2 === '1' && unit(g.u2) !== 'year' ? null : done({ back: [+g.n2, unit(g.u2)] })
  if (g.y3) return g.m3.slice(0, 3) === g.m4.slice(0, 3) || at(g.m3, g.y3) < at(g.m4, g.y3) ? done({ from: at(g.m3, g.y3), to: at(g.m4, g.y3) }) : done({ from: at(g.m3, String(+g.y3 - 1)), to: at(g.m4, g.y3) })
  if (g.y4) { const long = /^h|half/.test(g.part) ? 6 : 3, k = /4|fourth/.test(g.part) ? 4 : /3|third/.test(g.part) ? 3 : /2|second/.test(g.part) ? 2 : /last/.test(g.part) ? 12 / long : 1, mm = (n: number) => `${g.y4}-${String(n).padStart(2, '0')}`; return done({ from: mm((k - 1) * long + 1), to: mm(k * long) }) }
  if (g.y5) return done({ from: at(g.m5, g.y5), to: at(g.m5, g.y5) })
  if (g.ytd || g.now || g.start) return done({ now: g.ytd ? 'year' : g.now ?? g.start })
  if (+(g.y2 ?? NaN) < +g.y1) return null
  // "In 2008 and 2020" are two years, and not the time between them. Only one can be shown, so the second is left for the note.
  if (g.y1 && !g.m2 && +(g.y2 ?? 0) > +g.y1 + 1 && /^(?!between |from ).* and /.test(m[0])) return { p: { from: at(g.m1, g.y1), to: at(g.m1, g.y1) }, size: m[0].search(/ and /) }
  if (g.y1) return done({ from: at(g.m1, g.y1), to: !g.y2 ? (/^from /.test(m[0]) ? undefined : at(g.m1, g.y1)) : /^\d/.test(g.y2) ? at(g.m2, g.y2) : undefined })
  // “Since mid 2022” begins in July, “since late 2023” in October.
  return g.y ? done({ from: g.m || !g.part2 || g.part2 === 'early' ? at(g.m, g.y) : `${g.y}-${g.part2 === 'mid' ? '07' : '10'}` }) : g.m ? done({ from: at(g.m, '0') }) : null
}
/** Where a stretch of time begins and ends. `days` is set when so many trading days are meant. */
export function bounds(p: Period, now = Date.now()): { from: number; to: number; days: number } {
  const d = new Date(now), y = d.getUTCFullYear(), m = d.getUTCMonth(), day = d.getUTCDate()
  if ('back' in p) { const [n, u] = p.back, k = { month: 1, quarter: 3, year: 12, decade: 120 }[u]; return { from: k ? Date.UTC(y, m - n * k, Math.min(day, new Date(Date.UTC(y, m - n * k + 1, 0)).getUTCDate())) : now - n * (u === 'week' ? 7 : 1) * 864e5, to: now, days: u === 'day' && n < 7 ? n : 0 } }
  if ('now' in p) return { from: p.now === 'year' ? Date.UTC(y, 0, 1) : p.now === 'quarter' ? Date.UTC(y, m - (m % 3), 1) : p.now === 'month' ? Date.UTC(y, m, 1) : Date.UTC(y, m, day - ((d.getUTCDay() + 6) % 7)), to: now, days: 0 }
  const part = (s: string, end: number) => { const [a, b] = s.split('-').map(Number), yy = a || (b - 1 > m ? y - 1 : y); return b ? Date.UTC(yy, b - 1 + end, 1) : Date.UTC(yy + end, 0, 1) }
  return { from: Math.min(part(p.from, 0), now), to: p.to ? Math.min(part(p.to, 1) - 1, now) : now, days: 0 }
}
export function tellPeriod(p: Period): string {
  if ('back' in p) return `The last ${p.back[0] === 1 ? p.back[1] : `${p.back[0]} ${p.back[1]}s`}`
  if ('now' in p) return `This ${p.now} so far`
  const say = (s: string) => { const [y, m] = s.split('-').map(Number); return `${m ? ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][m - 1] : ''}${m && y ? ' ' : ''}${y || ''}` }
  return !p.to ? `Since ${say(p.from)}` : p.from === p.to ? `In ${say(p.from)}` : `From ${say(p.from)} to ${say(p.to)}`
}
/** The bar size that shows so much time well. */
export function sizeFor(from: number, to: number, now = Date.now()): string {
  const n = (to - from) / 864e5
  // There are no small bars of years ago.
  return now - to > 3 * 864e5 || n > 95 ? (n > 4100 ? '1M' : n > 1100 ? '1W' : '1D') : n > 33 ? '4h' : n > 8 ? '1h' : n > 2 ? '15m' : '5m'
}
