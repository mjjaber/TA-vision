/**
 * What the free source gets wrong about single events of large companies, kept by hand. It knows most share splits and
 * spin-offs, but not all: some are missing, some are listed as a dividend, and after some it forgot to lower the older prices.
 * Where a part of a company was handed out, its worth is the value on the first day of trading, as far as it is known, or
 * what the price fell by on that day.
 */
import type { Bar, Events } from './types'

const DAY = 864e5
/**
 * The day; the number that the source divided the older prices by, or 1 if it did not know the event; how many shares one
 * share became; and by what the part that was handed out divides the older prices. Where there is something
 * to mend in the prices, the last number is that day's closing price in parts of the one before: if it is another one some day,
 * the source has mended it by itself.
 */
const EVENTS: Record<string, [string, number, number, number, number?][]> = {
  // Not in the source at all.
  TRP: [['2024-10-02', 1, 1, 1.0989, 0.91], ['1998-07-13', 1, 1, 1.247, 0.831]], UL: [['2025-12-08', 1, 1, 1.0541, 0.93]], SONY: [['2025-09-29', 1, 1, 1.041, 0.977]], NVS: [['2023-10-04', 1, 1, 1.0556, 0.967]], BIIB: [['2017-02-02', 1, 1, 1.0841, 0.938]],
  BTI: [['1998-09-08', 1, 0.5, 2.45, 0.809]], AME: [['1997-08-01', 1, 1, 1.227, 0.81]], TJX: [['1989-06-15', 1, 1, 1.378, 0.586]], ASML: [['2012-11-29', 0.77, 0.77, 1]],
  // Splits that the price shows beyond doubt.
  TRV: [['1986-06-09', 1, 2, 1, 0.479]], MRSH: [['1980-11-12', 1, 2, 1, 0.484]],
  // Listed as a dividend.
  A: [['2006-11-01', 1, 1, 1.0613, 0.958]], C: [['1995-10-03', 1.00402, 1, 1.00402], ['2002-08-21', 1, 1, 1.0724, 0.96]], CAH: [['2009-09-01', 1, 1, 1.3927, 0.726]], COR: [['2007-08-01', 1, 1, 1.0306, 0.98]], CVS: [['1996-10-16', 1, 1, 1.1549, 0.866]], GLW: [['1997-01-14', 1, 1, 1.1905, 0.852]], HPQ: [['2000-06-05', 1, 1, 1.281, 0.847]], HUM: [['1993-03-08', 1, 1, 3.2653, 0.344]], AIG: [['2011-01-20', 1, 1, 1.2056, 0.846]],
  LHX: [['1999-11-08', 1, 1, 1.1773, 0.926]], MDLZ: [['2012-10-02', 1, 1, 1.5, 0.659]], MMM: [['1996-07-16', 1, 1, 1.039, 0.996]], MO: [['2007-04-02', 1, 1, 1.3325, 0.777], ['2008-03-31', 1, 1, 3.2424, 0.301]], MRK: [['2003-08-20', 1, 1, 1.0566, 0.97]], MS: [['2007-07-02', 1, 1, 1.2047, 0.85]], PEP: [['1997-10-07', 1, 1, 1.0865, 0.964]], PUK: [['2019-11-01', 1, 1, 1.1491, 0.877]],
  QCOM: [['1998-09-24', 1, 1, 1.0224, 0.939]], ROK: [['1997-10-01', 1, 1, 1.1404, 0.88], ['1999-01-04', 1, 1, 1.24, 0.847], ['2001-07-02', 1, 1, 2.6092, 0.386]], SLB: [['1999-12-31', 1, 1, 1.1274, 0.963]], TMO: [['2001-08-09', 1, 1, 1.0407, 0.984], ['2001-11-16', 1, 1, 1.117, 0.921]], VLO: [['1997-08-01', 1, 1, 1.4701, 0.67]],
  // The split is there, and the part that was handed out on the same day is a dividend for an old share.
  EXPE: [['2011-12-21', 0.5, 0.5, 2.1266, 0.488]], JCI: [['2007-07-02', 0.25, 0.25, 2.5504, 0.395], ['2016-10-31', 1, 1, 1.1203, 0.921]],
  // The wrong number, and here the number upside down.
  FWONA: [['2016-04-18', 1.42399, 0.25, 8.21, 0.694], ['2023-07-20', 1.018, 1, 1.018]], FWONK: [['2016-04-18', 1.36594, 0.25, 8.43, 0.648], ['2023-07-20', 1.017, 1, 1.017]], VTR: [['2015-08-18', 0.8757, 1, 1.142, 0.764]],
  // No split at all, and nothing handed out. The second one was paid in cash, which is listed as a dividend as well.
  BN: [['2012-05-01', 1.12341, 1, 1, 1.138], ['2016-06-20', 1.016, 1, 1.016], ['2021-06-28', 1.007, 1, 1.007]], CNQ: [['2016-06-01', 1.013, 1, 1.013], ['2022-08-22', 1.021, 1, 1, 1.002]],
  // The number is right, but does not tell what happened: several shares became one, and a part was handed out on the same day,
  HON: [['2016-10-03', 1.00533, 1, 1.00533], ['2018-10-01', 1.011, 1, 1.011], ['2026-06-29', 0.9535, 0.5, 1.907]], HLT: [['2017-01-04', 0.487329, 1 / 3, 1.462]], MSI: [['2011-01-04', 0.247372, 1 / 7, 1.7316]], VOD: [['2014-02-24', 0.981, 6 / 11, 1.7985]],
  // a part was handed out, by a small number,
  DIS: [['2007-06-13', 1.01368, 1, 1.01368]], VZ: [['2008-04-01', 1.00465, 1, 1.00465]], OXY: [['2016-02-25', 1.0017, 1, 1.0017]],
  // the older prices and dividends were divided, but the event is not listed (MT 2016: rights to new shares),
  HWM: [['2020-04-01', 1.304, 1, 1.304]], MT: [['2011-01-26', 1.055, 1, 1.055], ['2016-03-14', 1.312, 1, 1.312]], BX: [['2015-10-01', 1.019, 1, 1.019]],
  // or there were new shares, by an uneven number.
  ASX: [['2018-04-18', 1, 1.25, 1, 0.811]], ITUB: [['2025-12-29', 1.03, 1.03, 1]], NWG: [['2008-09-10', 1.025, 1.025, 1]], BHP: [['2001-07-13', 2.0651, 2.0651, 1], ['2002-07-15', 1, 1, 1.0533, 0.931], ['2015-05-19', 1.055, 1, 1.0685, 0.95]], DELL: [['2018-12-28', 1.806, 1.806, 1]], LMT: [['1995-03-16', 1.63, 1.63, 1]], FER: [['2014-11-04', 1.024, 1.024, 1]], BAP: [['1996-04-19', 1.175, 1.175, 1]], IRM: [['2014-09-26', 1.082, 1.082, 1]],
}
/** Payments that are wrong: the day, by what to multiply the amount, and the right day. 0 for what was no dividend of this company. */
const PAYMENTS: Record<string, [string, number, string?][]> = {
  // A part of the company that is in the splits too.
  DHR: [['2016-07-05', 0]], ABT: [['2004-05-03', 0]], ETN: [['2001-01-02', 0]],
  // The source has it on the day on which the shares were exchanged, but the price did not fall for it.
  ASX: [['2018-04-18', 0]],
  // Dividends of another company that had the same ticker before.
  COR: ['2019-03-28', '2019-06-27', '2019-09-27', '2019-12-30', '2020-03-30', '2020-06-29', '2020-09-29', '2020-12-30', '2021-03-30', '2021-06-29', '2021-09-29', '2021-12-01'].map(d => [d, 0]), BNY: [['2026-01-20', 0], ['2026-02-06', 0]],
  // Cash for an old share, on a day on which several old shares became fewer new ones.
  TMUS: [['2013-05-01', 2]], ASML: [['2007-10-01', 9 / 8], ['2012-11-29', 1 / 0.77]], NGG: [['2017-05-17', 12 / 11, '2017-05-22']],
}
/** The older prices were divided here, but the event is not listed. */
const UNLISTED = new Set(['ASML 2012-11-29', 'BHP 2015-05-19', 'HWM 2020-04-01', 'MT 2011-01-26', 'MT 2016-03-14', 'BX 2015-10-01', 'CNQ 2016-06-01', 'BN 2021-06-28'])
/** Here the source forgot the older prices, but not the older dividends. */
const PAID = new Set(['TRP 2024-10-02'])
/** Here cash was paid on the day on which a part was handed out. */
const CASH = new Set(['TJX 1989-06-15'])
/** What comes before is not the price of this stock, or a mix of two. */
const START: Record<string, string> = { SU: '1993-12-01', SHEL: '1994-01-03' }
/** Single closing prices that were never paid, and what the shares were worth. */
const PRICES: Record<string, [string, number][]> = { UBS: [['2014-11-26', 17.55]], ING: [['1995-09-27', 11.69]] }

const key = (symbol: string) => symbol.replace(/^STOCK:/, '')
const near = (a: number, b: number, by = 0.01) => Math.abs(a / b - 1) < by
/** How many shares one became on that day, and by what a part that was handed out divided the price. Undefined if nothing is known about it here. */
export function known(symbol: string, [t, r]: [number, number]): [number, number] | undefined { const k = EVENTS[key(symbol)]?.find(x => Date.parse(x[0]) === t && near(r, x[2] * x[3])); return k && [k[2], k[3]] }

/** The dividends and splits of the source, corrected. */
export function mendEvents(symbol: string, e: Events): Events {
  const s = key(symbol), from = START[s] ? Date.parse(START[s]) : 0
  if (!EVENTS[s] && !PAYMENTS[s] && !from) return e
  let div = e.div.filter(x => x[0] >= from), split = e.split.filter(x => x[0] >= from)
  for (const [d, by, to] of PAYMENTS[s] ?? []) { const t = Date.parse(d); div = div.flatMap(x => (x[0] !== t ? [x] : by ? [[to ? Date.parse(to) : t, +(x[1] * by).toPrecision(6)] as [number, number]] : [])) }
  for (const [d, r, n, g] of EVENTS[s] ?? []) {
    const t = Date.parse(d), now = n * g, k = r / now, add = r === 1 || UNLISTED.has(`${s} ${d}`)
    const at = split.findIndex(x => (add ? Math.abs(x[0] - t) < 12 * DAY && near(x[1], now, 0.03) : x[0] === t && near(x[1], r)))
    if (add ? at >= 0 : at < 0 || near(k, 1, 1e-4)) continue
    split = [...split.filter((_, i) => i !== at), ...(near(now, 1, 1e-6) ? [] : [[t, +now.toPrecision(7)] as [number, number]])].sort((a, b) => a[0] - b[0])
    // What is handed out is in the splits now, so it is no dividend any more.
    div = div.filter(x => x[0] !== t || g === 1 || CASH.has(`${s} ${d}`)).map(x => (x[0] < t && !near(k, 1, 1e-4) && !PAID.has(`${s} ${d}`) ? [x[0], +(x[1] * k).toPrecision(6)] : x))
  }
  return { div: div.sort((a, b) => a[0] - b[0]), split }
}

/** Is there something about the older prices of this stock here? Then weeks and months have to be built from its days: the source's own ones mix both sides of an event. */
export const touched = (symbol: string) => { const s = key(symbol); return !!(EVENTS[s] || PRICES[s] || START[s]) }

/** The prices of the source, corrected: older ones are lowered by what was handed out. */
export function mendBars(symbol: string, bars: Bar[]): Bar[] {
  const s = key(symbol), from = START[s] ? Date.parse(START[s]) : 0
  if (!EVENTS[s] && !PRICES[s] && !from) return bars
  let out = from ? bars.filter(b => b.t >= from) : bars
  for (const [d, c] of PRICES[s] ?? []) { const t = Date.parse(d); out = out.map(b => (b.t === t && !near(b.c, c, 0.1) ? { ...b, o: c, h: c, l: c, c } : b)) }
  for (const [d, r, n, g, fell] of EVENTS[s] ?? []) {
    const t = Date.parse(d), k = r / (n * g)
    if (near(k, 1, 1e-4) || !out.length || out[0].t >= t) continue
    const i = out.findIndex(b => b.t >= t), p = out[i - 1]?.c, b = out[i]
    if (i > 0 && fell) { const of = out.filter(x => x.t >= t && x.t < t + DAY).at(-1); if (of && Math.abs(Math.log(of.c / p / fell)) > Math.abs(Math.log(k)) / 2) continue }
    out = out.map((x, j) => (i < 0 || j < i ? { ...x, o: x.o * k, h: x.h * k, l: x.l * k, c: x.c * k } : x))
    // Sometimes the day still opens at the old price.
    if (i > 0 && k < 0.85 && near(b.o, p, 0.005) && b.c < p * (1 + k) / 2) out[i] = { ...b, o: p * k, h: Math.max(p * k, b.c), l: Math.min(p * k, b.l) }
  }
  return out
}
