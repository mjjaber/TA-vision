/** The study of the whole market, from the collected prices or, for practice, worked out here from simulated ones. */
import { market, type Mark, type Market } from '../engine/study'
import { eventsOf, fetchBars, FeedError, type Ticker } from './feed'
import { collected } from './files'
import { learn } from './names'
import { simMarket } from './sim'
import { hourly } from './stocks'

export interface Study { m: Market; q: Map<string, Ticker>; marks: Map<string, Mark>; sim: boolean; /** the index that stands for the market, and others to show */ index: string; more: string[] }
/** Ids in the study are plain tickers for stocks and full ids for simulated ones. */
export const idOf = (s: string) => (s.includes(':') ? s : `STOCK:${s}`)
const pack = (m: Market, t: Ticker[], sim: boolean, index: string, more: string[]): Study => ({ m, q: new Map(t.map(x => [x.symbol, x])), marks: new Map(m.marks.map(x => [idOf(x.s), x])), sim, index, more })

let made: { at: number; p: Promise<Study> } | null = null
/** The simulated market is small and keeps moving, so it is worked out again after a while. */
function simulated(): Promise<Study> {
  if (made && Date.now() - made.at < 10 * 6e4) return made.p
  const p = (async () => {
    const co = simMarket(), all = [...co, ...['SIM:ORBIT', 'SIM:ATLAS'].map((symbol): Ticker => ({ symbol, name: symbol === 'SIM:ORBIT' ? 'Orbit Composite' : 'Atlas Index', price: NaN, chg: NaN, t: Date.now() }))], list = []
    for (const t of all) {
      const bars = await fetchBars(t.symbol, '1D', 3000), a = bars.at(-2)!, b = bars.at(-1)!
      Object.assign(t, { price: b.c, chg: (b.c / a.c - 1) * 100, vol: b.v })
      list.push({ s: t.symbol, bars, sector: t.sector, cap: t.cap, company: !!t.cap, chg: t.chg, done: false, div: (await eventsOf(t.symbol).catch(() => null))?.div })
      // Leave the page room to react in between.
      await new Promise(r => setTimeout(r))
    }
    learn(all)
    return pack(market(list, 'SIM:ORBIT', Date.now(), { least: 10 }), all, true, 'SIM:ORBIT', ['SIM:ATLAS'])
  })()
  made = { at: Date.now(), p }
  p.catch(() => { made = null })
  return p
}
let last: Study | null = null
export async function loadStudy(sim: boolean): Promise<Study> {
  if (sim) return simulated()
  if (!hourly()) throw new FeedError('The market study needs the collected prices of the published site.', 'setup')
  const [m, all] = await Promise.all([collected.market(), collected.everything()])
  if (last?.m === m) return last
  learn(all)
  // The list of prices may be from before or after this study. What is told about a day needs the prices of that day.
  const by = new Map(m.marks.map(x => [idOf(x.s), x])), t = all.map(x => { const k = by.get(x.symbol); return k?.p === undefined ? x : { ...x, price: k.p, chg: k.g!, t: k.t ?? x.t } })
  return (last = pack(m, t, false, 'STOCK:^GSPC', ['^IXIC', '^DJI', '^RUT', '^VIX', '^TNX'].map(idOf)))
}
