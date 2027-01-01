/** Word lists and small conversions for requests in plain English. */
import { iv } from './intervals'

/** What the list of the screener is ordered by: one of its columns, or the change over a number of bars. */
export interface Rank { k: string; /** -1 puts the largest first */ d: 1 | -1; over?: number }
const RANKED: Record<string, [string, string]> = {
  over: ['Largest rise', 'Largest fall'], chg: ['Largest rise today', 'Largest fall today'], atr: ['Most volatile', 'Least volatile'], cap: ['Largest market value', 'Smallest market value'], vol: ['Highest volume', 'Lowest volume'], rvol: ['Highest relative volume', 'Lowest relative volume'],
  hi: ['Nearest to the high', 'Farthest below the high'], rsi: ['Highest RSI', 'Lowest RSI'], adx: ['Highest ADX', 'Lowest ADX'], rating: ['Best rating', 'Worst rating'], strength: ['Strongest', 'Weakest'], price: ['Highest price', 'Lowest price'], sup: ['Farthest from support', 'Nearest to support'], res: ['Farthest from resistance', 'Nearest to resistance'],
}
export const tellRank = (r: Rank, unit = 'bars') => `${RANKED[r.k][r.d < 0 ? 0 : 1]}${r.over ? ` over ${r.over} ${unit}` : ''} first`
/** Columns to order by. The longer names come first. */
export const COLUMN: [RegExp, string][] = [
  [/relative volume|rvol|unusual volume/, 'rvol'], [/volume/, 'vol'], [/market (?:cap(?:itali[sz]ation)?|value)|size/, 'cap'], [/(?:relative strength index|rsi)/, 'rsi'], [/adx|trend strength/, 'adx'], [/volatility|atr/, 'atr'], [/rated|rating/, 'rating'], [/(?:relative )?strength/, 'strength'], [/(?:share )?price|priced/, 'price'], [/(?:daily )?change|(?:daily )?gains?|move/, 'chg'], [/performance|returns?/, 'over'],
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
export const BOOKS = /(?:(?:high|low|good|big|best|highest|lowest|with|paying|a|an|the) )*(?:(?:dividends?|dividend (?:stocks|yields?|payers?|paying))(?: paying| yields?)?|p\/?e(?: ratios?)?|price to earnings(?: ratios?)?|eps|earnings(?: growth)?|revenues?(?: growth)?|profits?|profitable|profit margins?|debt|undervalued|overvalued|book value|free cash flow|cash flow|short interest|insider buying|analyst ratings?|(?:value|growth)(?= (?:stocks|companies|shares)))(?: (?:is |are |of )?(?:(?:above|below|over|under|at least|(?:more|less|greater|higher|lower) than|[<>]=?) )?\$? ?\d[\d.,]*(?: ?(?:%|percent|x|mn?|bn?|million|billion)(?![a-z]))?)?/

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
