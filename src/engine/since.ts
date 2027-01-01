/**
 * “Since 2020”, “this year”: a change that is counted from a day, and not over a number of bars. Where it begins is looked up
 * in the prices of each stock, so that it stays right whether or not the bar of today is there yet.
 */
import { sessions } from './calendar'
import { DAY } from './intervals'
import type { Arr, Bar } from './types'

/** A day such as “2020-01-01”, two of them for a time that has an end, “2024-01-01/2024-12-31”, or “year” for the year that a bar is in. */
export type From = string
const isDay = (x: string) => /^(?:19|20)\d\d-\d\d-\d\d$/.test(x) && Number.isFinite(Date.parse(x)) && new Date(x).toISOString().startsWith(x), iso = (t: number) => new Date(t).toISOString().slice(0, 10)
export const isFrom = (x: unknown): x is From => { if (typeof x !== 'string') return false; const d = x.split('/'); return x === 'year' || (d.length < 3 && d.every(isDay) && (d.length < 2 || d[0] <= d[1])) }
export const spanOf = (from: number, to: number): From => `${iso(from)}/${iso(to)}`
const show = (d: string, o: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', year: 'numeric' }) => new Date(d).toLocaleDateString('en-US', { timeZone: 'UTC', ...o })
export function sinceWords(from: From): string {
  if (!isFrom(from)) return 'since an unknown day'
  if (from === 'year') return 'this year'
  const [a, b] = from.split('/')
  if (!b) return `since ${show(a)}`
  const [y, m] = a.split('-').map(Number), whole = (n: number) => a.endsWith('-01') && b === iso(Date.UTC(y, m - 1 + n, 0))
  return whole(12) && m === 1 ? `in ${y}` : whole(1) ? `in ${show(a, { month: 'long', year: 'numeric' })}` : `from ${show(a)} to ${show(b)}`
}

/** The closes of each day. */
export interface Days { t: ArrayLike<number>; c: ArrayLike<number> }
export const daysOf = (b: Bar[]): Days => ({ t: b.map(x => x.t), c: b.map(x => x.c) })
/**
 * Percent change from the last close before the day. It is counted from the closes of `days`, so that bars of every size
 * tell the same, and hourly ones need not reach back to it. Without them only bars of a day or less can tell. Bars have
 * none if there is no close before the day. After the end of a time it stays as it was.
 */
export function changeSince(t: ArrayLike<number>, c: ArrayLike<number>, ms: number, from: From, days?: Days): Arr {
  const n = t.length, out = new Float64Array(n).fill(NaN)
  if (!days && ms > DAY) return out
  const { t: T, c: C } = days ?? { t, c }
  /** How many closes there are before that time. */
  const before = (at: number) => { let lo = 0, hi = T.length; while (lo < hi) { const m = (lo + hi) >> 1; if (T[m] < at) lo = m + 1; else hi = m } return lo }
  const close = (at: number) => { const k = before(at) - 1; return k >= 0 && C[k] > 0 ? C[k] : NaN }
  // The close of a week, month or quarter belongs to its last day.
  const months = ms < 28 * DAY ? 0 : Math.round(ms / (30.4375 * DAY)), start = (i: number) => Math.floor(t[i] / DAY) * DAY
  const end = (i: number) => { const a = start(i), d = new Date(a), e = months ? Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1) : a + ms; return i < n - 1 ? Math.min(e, t[i + 1]) : e }
  const at = (i: number) => { if (ms <= DAY) return t[i]; const k = before(end(i)) - 1; return k >= 0 && T[k] >= start(i) ? T[k] : t[i] }
  if (from === 'year') { for (let i = 0, y = NaN, b = NaN; i < n; i++) { const q = new Date(at(i)).getUTCFullYear(); if (q !== y) b = close(Date.UTC((y = q), 0, 1)); out[i] = (c[i] / b - 1) * 100 } return out }
  const [day, to = Infinity] = from.split('/').map((d, k) => Date.parse(d) + k * DAY), b = close(day), z = before(to) > before(day) ? close(to) : NaN
  for (let i = 0; i < n; i++) { const d = at(i); if (d >= day) out[i] = ((d >= to ? z : c[i]) / b - 1) * 100 }
  return out
}
/** How many days of trading reach back to before the day. Simulated markets are open `every` day. */
export function daysBack(from: From, every = false, now = Date.now()): number {
  // At the beginning of a year the newest bar can still be one of the year before.
  const start = from === 'year' ? Date.UTC(new Date(now - 7 * DAY).getUTCFullYear(), 0, 1) : Date.parse(from.split('/')[0])
  return Math.ceil((Math.max(0, now - start) / DAY + 12) * (every ? 1 : 0.7)) + 5
}

const MONTHS = ['jan(?:uary|\\.)?', 'feb(?:ruary|\\.)?', 'mar(?:ch|\\.)?', 'apr(?:il|\\.)?', 'may', 'june?', 'july?', 'aug(?:ust|\\.)?', 'sep(?:tember|t?\\.?)', 'oct(?:ober|\\.)?', 'nov(?:ember|\\.)?', 'dec(?:ember|\\.)?'], MON = `(?:${MONTHS.join('|')})`, YEAR = '(?:19[5-9]|20[0-2])\\d'
/** “Since” with a day, a month or a year, as it is written. */
export const SINCE_DAY = `(?:since|starting(?: (?:in|from|on))?) (?:the )?(?:(?:early|mid|middle|late|start|beginning|end)(?:[ -](?:of|in))?(?: the)?[ -])?(?:(?:this )?year|${MON}(?:(?: the)? \\d{1,2}(?:st|nd|rd|th)?)?(?:,?(?: of)? (?:${YEAR}|(?:last|this) year))?|\\d{1,2}(?:st|nd|rd|th)?(?: of)? ${MON}(?:,?(?: of)? (?:${YEAR}|(?:last|this) year))?|${YEAR}-\\d\\d-\\d\\d|${YEAR}|\\d{1,2}\\/\\d{1,2}\\/(?:\\d{4}|\\d\\d))(?![\\w%$-])`
const READ = new RegExp(`^(?:since|starting(?: (?:in|from|on))?) (?:the )?(?:(?<part>early|mid|middle|late|start|beginning|end)(?:[ -](?:of|in))?(?: the)?[ -])?(?:(?<yr>(?:this )?year)|(?<m>${MON})(?:(?: the)? (?<d>\\d{1,2})(?:st|nd|rd|th)?)?(?:,?(?: of)? (?<y>${YEAR}|(?:last|this) year))?|(?<d2>\\d{1,2})(?:st|nd|rd|th)?(?: of)? (?<m2>${MON})(?:,?(?: of)? (?<y2>${YEAR}|(?:last|this) year))?|(?<iso>${YEAR}-\\d\\d-\\d\\d)|(?<y3>${YEAR})|(?<us>\\d{1,2}\\/\\d{1,2}\\/(?:\\d{4}|\\d\\d)))(?![\\w%$-])`)
const yearIn = (w: string | undefined, now: number) => (!w ? 0 : w.endsWith('year') ? new Date(now).getUTCFullYear() - +w.startsWith('last') : +w), monthIn = (w: string) => MONTHS.findIndex(x => new RegExp(`^${x}$`).test(w))
/** “Since mid 2022” at the front of a text, as the day it begins, and how long the words are. Null if no trading day has passed since. */
export function readSince(text: string, now = Date.now()): { from: From; size: number } | null {
  const m = READ.exec(text), g = m?.groups
  if (!m || !g) return null
  const part = /^mid/.test(g.part ?? '') ? 'mid' : g.part === 'late' || g.part === 'end' ? g.part : '', size = m[0].length
  if (g.yr) return part ? null : { from: 'year', size }
  const mo = monthIn(g.m ?? g.m2 ?? ''), day = +(g.d ?? g.d2 ?? 0), said = yearIn(g.y ?? g.y2 ?? g.y3, now)
  const at = (y: number) => (mo < 0 ? Date.UTC(part === 'end' ? y + 1 : y, part === 'mid' ? 6 : part === 'late' ? 9 : 0, 1) : Date.UTC(y, part === 'end' ? mo + 1 : mo, day || (part === 'mid' ? 15 : part === 'late' ? 21 : 1)))
  let t: number
  if (g.iso || g.us) { const [a, b, c] = (g.iso ?? g.us).split(/[-/]/).map(Number), [y, x, z] = g.iso ? [a, b, c] : [c < 100 ? 2000 + c : c, a, b]; t = Date.UTC(y, x - 1, z); if (x < 1 || x > 12 || new Date(t).getUTCDate() !== z) return null }
  else if (said) t = at(said)
  else {
    // “Since January” is this year. “Since July”, said on the first of July, is the one of last year.
    if (mo === 0 && !part && day < 2) return { from: 'year', size }
    const y = new Date(now).getUTCFullYear(); t = at(y)
    if (!sessions(t, now - 21.5 * 36e5)) t = at(y - 1)
  }
  if (day && new Date(t).getUTCDate() !== day) return null
  return sessions(t, now - 13.5 * 36e5) ? { from: new Date(t).toISOString().slice(0, 10), size } : null
}
/** The calendar month, quarter or year before this one. */
export function unitBefore(unit: 'month' | 'quarter' | 'year', now = Date.now()): From { const d = new Date(now), y = d.getUTCFullYear(), m = d.getUTCMonth(), n = { month: 1, quarter: 3, year: 12 }[unit], a = Math.floor(m / n) * n; return spanOf(Date.UTC(y, a - n, 1), Date.UTC(y, a, 0)) }
/** “In March”, “in February and March 2020”, “from October to March 2025”. Without a year it is the last one that had a trading day. */
export function readIn(text: string, now = Date.now()): { from: From; size: number } | null {
  const m = new RegExp(`^(?:in|of|during|from|between) (?<a>${MON})(?: ?(?<w>and|to|through|until|till|-|–) ?(?<b>${MON}))?(?:,?(?: of)? (?<y>${YEAR}|(?:last|this) year))?(?![\\w%$'-]| \\d| ?(?:and|to|through|until|till|or|-|–) ?(?:${MON}|${YEAR})(?![a-z]))`).exec(text), g = m?.groups
  if (!m || !g || (/^(?:from|between)/.test(text) && !g.b)) return null
  // “In March and June” is no stretch of time.
  const a = monthIn(g.a), b = g.b ? monthIn(g.b) : a, across = b < a, said = yearIn(g.y, now)
  if (g.w === 'and' && !/^between/.test(text) && (b - a + 12) % 12 !== 1) return null
  const y = new Date(now).getUTCFullYear(), at = (y: number) => Date.UTC(y, a, 1), last = now - 13.5 * 36e5, z = said ? said - +across : sessions(at(y), last) ? y : y - 1
  return sessions(at(z), last) ? { from: spanOf(at(z), Date.UTC(z + +across, b + 1, 0)), size: m[0].length } : null
}
/** Trading days of this year so far. Before the first one is over, those of the year before. */
export function yearDays(now = Date.now()): number { const y = new Date(now).getUTCFullYear(), last = now - 15.5 * 36e5; return sessions(Date.UTC(y, 0, 1), last) || sessions(Date.UTC(y - 1, 0, 1), last) }
