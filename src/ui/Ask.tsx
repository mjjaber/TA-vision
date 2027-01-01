import { useEffect, useState } from 'react'
import { available, label, lastQuote, searchSymbols } from '../data/feed'
import { fits, nameOf, single } from '../data/names'
import { hourly, markets, SECTORS } from '../data/stocks'
import { ask, tell, tellAlso, tellStudy, type Ask, type Study } from '../engine/ask'
import { dated } from '../engine/conditions'
import { bounds, sizeFor, tellPeriod, tellRank, type Period } from '../engine/lexicon'
import { iv } from '../engine/intervals'
import { stopReplay } from '../state/engine'
import { runtimes } from '../state/runtime'
import { activeCell, DEMO, inst, layoutOf, setGrid, useStore, type Cell } from '../state/store'
import { wanted } from './ChartCell'
import { enter, SRC } from './Portfolio'
import { section } from './Report'

/** A request in words, ready to be carried out. `go` is missing if something needed is not there. */
export interface Ready { title: string; lines: string[]; /** what was left out, or is still needed */ note: string; go?: () => void }

export const EXAMPLES = DEMO ? ['Stocks above the 50-day average with RSI below 60', 'Best performing stocks this month', 'Weekly chart with RSI and Bollinger Bands', 'Buy the golden cross, sell the death cross'] : ['Tech stocks above the 200-day average with RSI below 40', 'Best performing stocks this month', 'High dividend stocks in an uptrend', 'Alert me when Apple closes above 350', 'NVDA weekly with RSI and Bollinger Bands', 'Compare Apple and Microsoft since 2020', 'Test the golden cross on SPY over the last 10 years']

const date = (t: number) => new Date(t).toISOString().slice(0, 10)
const list = (a: string[]) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a.at(-1)}`)
const same = (i: { id: string; params: Record<string, unknown> }, s: Study) => i.id === s.id && Object.entries(s.p).every(([k, v]) => i.params[k] === v)

/** Adds indicators to a chart, without doubling one that is already there. */
function study(c: Cell, inds: Study[]): Cell['inds'] {
  const out = c.inds.map(i => (inds.some(s => same(i, s)) ? { ...i, hidden: false } : i))
  for (const s of inds) if (!out.some(i => same(i, s))) out.push(inst(s.id, s.p))
  return out
}

/** Someone who asks for another stock does not ask for the comparison with the one before. */
const alone = (c: Cell, symbol: string): Partial<Cell> => (c.symbol !== symbol && c.compares.length ? { compares: [], mode: c.mode === 'pct' ? 'linear' : c.mode } : {})

/** Changes charts, and shows a stretch of time in them as soon as the prices are there. */
function showing(p: Period | undefined, change: () => void) {
  const before = new Map(layoutOf(useStore.getState()).cells.map(c => [c.id, c]))
  change()
  if (!p) return
  const S = useStore.getState(), b = bounds(p, S.replay.on ? S.replay.now : undefined), l = layoutOf(S)
  for (const c of l.cells) {
    const was = before.get(c.id)
    if (was === c && c.id !== activeCell(S).id) continue
    wanted.set(c.id, [b.from, b.to, b.days])
    // Nothing else would tell a chart that keeps its prices.
    if (was && was.symbol === c.symbol && was.interval === c.interval) runtimes.get(c.id)?.compute(true)
  }
}

const size = (k: string) => `On ${{ '1D': 'daily', '1W': 'weekly', '1M': 'monthly', '1h': 'hourly' }[k] ?? iv(k).label.replace(/^(\d+) (\w+?)s?$/, '$1-$2')} bars`

/** The symbol a name stands for, and whether that is only a guess. */
async function find(said: string, src: string): Promise<{ said: string; id?: string; guess?: string; /** it is one company and no kind of company */ sure?: boolean; why?: string }[]> {
  let why = ''
  const look = async (q: string) => { const r = await searchSymbols(q, src); if (!r.results.length && r.failed[0]) why = r.failed[0].error.message; return r.results }
  let all = await look(said)
  if (!all.length && /['’]s$/.test(said)) all = await look(said.slice(0, -2))
  const r = all[0]
  if (r) return [{ said, id: r.id, sure: single(said, r, all), ...(fits(said, r, all) ? {} : { guess: r.name || label(r.id) }) }]
  // "AAPL MSFT NVDA"
  return /^[A-Z.]+(?: [A-Z.]+)+$/.test(said) && !why ? (await Promise.all(said.split(' ').map(w => find(w, src)))).flat() : [{ said, why }]
}

async function prepare(a: Ask, src: string): Promise<Ready> {
  const S = useStore.getState(), cur = activeCell(S), notes: string[] = [], said = a.k === 'screen' ? [] : a.names.slice(0, a.k === 'chart' ? 4 : 6)
  const found = (await Promise.all(said.map(n => find(n, src)))).flat(), ids = [...new Set(found.flatMap(f => f.id ?? []))].slice(0, a.k === 'chart' ? 4 : 6), lost = found.filter(f => !f.id).map(f => `“${f.said}”`), why = found.find(f => f.why)?.why
  for (const f of found) if (f.guess && !found.some(g => g.id === f.id && !g.guess)) notes.push(`“${f.said}” is taken for ${f.guess.replace(/\.$/, '')}.`)
  if (a.mixed) notes.push('One bar size is used for everything, so days, weeks and hours are counted in those bars.')
  const two = a.k === 'test' && ids.length > 1
  if (two) notes.push(`A test looks at one symbol, so the rules cannot be about both ${list(ids.map(label))}.`)
  if (lost.length) notes.push(why ? `${list(lost)} could not be looked up. ${why}` : `No symbol found for ${list(lost)}.`)
  if (a.k !== 'screen' && a.names.length > said.length) notes.push(`Only the first ${said.length} are used.`)
  if (a.unread.length) notes.push(`Not understood and left out: ${list(a.unread.map(u => `“${u}”`))}.`)
  if (a.turned) notes.push('That changes the meaning, so please say it another way.')
  if (a.never) notes.push('Nothing can pass all of this at once, so please say it another way.')
  notes.push(...(a.notes ?? []))
  // "Oil above 100" is about a barrel, and there is only a fund.
  const rules = a.k === 'alert' ? a.conds : a.k === 'test' ? [...a.buy, ...a.sell] : []
  if (rules.some(c => c.k === 'cmp' && c.a.k === 'price' && c.b.k === 'num')) for (const f of found) if (f.id && /^(?:gold|silver|oil)$/i.test(f.said)) { const q = lastQuote(f.id); notes.push(`“${f.said}” is the fund ${label(f.id)} here${q ? `, which is at ${q.price}` : ''}. That is not the price of ${f.said.toLowerCase()} itself.`) }
  const sym = ids[0] ?? cur.symbol, here = a.k !== 'screen' && !a.names.length, blocked = lost.length > 0 && !ids.length
  let bars = a.interval
  if (bars && !available(a.k === 'screen' ? (DEMO ? 'SIM:QUARTZ' : 'STOCK:AAPL') : sym, bars)) { notes.push(`There are no prices for ${iv(bars).label} here.`); bars = undefined }
  const time = a.period ? bounds(a.period) : undefined
  if (time && !bars && a.k !== 'screen' && a.k !== 'alert') {
    const k = sizeFor(time.from, time.to)
    if (a.k !== 'test') bars = available(sym, k) ? k : '1D'
    // Strategies are mostly meant for daily bars. A few years of weekly ones are too few.
    else if (cur.interval !== '1D' && (iv(cur.interval).ms > 864e5 || time.to - time.from > 60 * 864e5)) bars = '1D'
  }
  const when = a.period ? [tellPeriod(a.period)] : []
  const who = (id: string) => (blocked ? list(lost) : nameOf(id) ? `${label(id)}, ${nameOf(id)}` : label(id)), on = bars ? [size(bars)] : [], charts = () => S.set({ view: 'charts' })
  const apart = a.k === 'alert' && a.apart
  if (apart) notes.push('One alert has the same rule for all its symbols, so please ask for them one at a time.')
  const done = (title: string, body: string[], go: (() => void) | undefined): Ready => ({ title, lines: [...body, ...(a.info ?? [])], note: notes.join(' '), go: blocked || a.turned || a.never || apart || two ? undefined : go })
  switch (a.k) {
    case 'go': if (a.view === 'report') return done(`Open the report on ${who(sym)}`, [a.part ? { dividends: 'What it has paid, and how that grew', splits: 'When its shares were split, and what one of them became', months: 'How each month of the year went', falls: 'How deep it fell, and how long it took to come back', like: 'The stocks that moved most like it over the last year' }[a.part] : 'Returns, dividends, falls, months of the year, and the stocks that move like it'], () => { if (S.replay.on || S.replay.picking) stopReplay(); if (sym !== cur.symbol) S.setSymbol(sym); section.show(sym, a.part ?? 'top'); S.set({ view: 'report' }) })
      if (a.view === 'portfolio') return done('Open your portfolio', ['What it is worth, what it earned, and where the risk comes from'], () => S.set({ view: 'portfolio' }))
      return done(a.view === 'market' ? 'Open the Market page' : 'Open the heatmap', [a.view === 'market' ? 'How many stocks rise, which sectors are strong, and the signals of the day' : 'Every company as a tile, coloured by its change'], () => S.set({ view: a.view }))
    case 'own': {
      // A chart of the wrong company is seen at once. A wrong purchase is not, so a ticker that is not here stays one.
      const odd = found.find(f => f.guess && /^[A-Z][A-Z.]{0,5}$/.test(f.said))
      if (odd) return { title: `${odd.said} is not on this site`, lines: [`Only stocks with prices here can be in the portfolio. If you meant ${odd.guess!.replace(/\.$/, '')}, say so by its ticker, ${label(sym)}.`], note: '' }
      if (a.kind && found[0]?.id && !found[0].sure) return { title: `“${found[0].said}” can be many companies`, lines: [`If you meant ${(nameOf(sym) || label(sym)).replace(/\.$/, '')}, say so by its ticker, ${label(sym)}.`], note: '' }
      if (!a.names.length || sym.split(':')[0] !== SRC) notes.push('A portfolio needs a stock with daily prices.')
      return done(`Add to your portfolio: ${a.qty < 0 ? 'sold' : 'bought'} ${Math.abs(a.qty).toLocaleString('en-US')} ${who(sym)}`, [`${a.price === undefined ? 'At the closing price' : `At ${+a.price.toPrecision(8)} a share`}, ${a.t === undefined ? 'today. Say “on May 3, 2023” for another day' : `on ${new Date(a.t).toLocaleDateString(undefined, { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' })}`}`], sym.split(':')[0] !== SRC ? undefined : () => { S.set({ view: 'portfolio' }); void enter(sym, a.qty, a.price, a.t).then(e => { if (e) S.toast(e, 'error') }) })
    }
    case 'screen': {
      const sector = SECTORS.find(s => s.label === a.src), market = markets().find(m => m.id === a.src), named = DEMO ? undefined : sector ?? market
      if (a.src && !named) notes.push(DEMO ? 'The practice market has no such list.' : 'That list is not available here.')
      if (!DEMO && !hourly() && [...a.also, a.rank].some(x => x?.k === 'strength' || x?.k === 'yield')) notes.push('Strength and dividends need the collected prices of all companies.')
      const some = a.conds.length || a.also.length || named || a.rank, daily = (bars ?? '1D') === '1D'
      if (!some) notes.push('Say what to look for, such as “RSI below 30” or “above the 200-day average”.')
      return done(sector && named ? `Find ${sector.label.toLowerCase()} stocks` : named ? `Find stocks: ${named.label.toLowerCase()}` : 'Find stocks', [...a.conds.map(tell), ...a.also.map(tellAlso), ...(a.rank ? [tellRank(a.rank, daily ? 'trading days' : 'bars')] : []), ...(some ? [size(bars ?? '1D')] : [])], some ? () => S.set({ view: 'screener', screen: { ...S.screen, src: DEMO || src === 'SIM' ? 'SIM' : named?.id ?? 'all', n: hourly() ? 500 : 100, i: bars ?? '1D', conds: a.conds, also: a.also, pre: 0, over: a.rank?.over ?? dated(a.conds)[0] ?? 0, sort: a.rank ? { k: a.rank.k, d: a.rank.d } : S.screen.sort.k === 'over' ? { k: 'cap', d: -1 } : S.screen.sort } }) : undefined)
    }
    case 'alert': {
      if (!a.conds.length) notes.push('Say when, such as “closes above 350” or “RSI falls below 30”.')
      const many = ids.length > 1 ? `${ids.length} symbols` : label(sym)
      return done(`Set an alert on ${ids.length > 1 ? list(ids.map(label)) : who(sym)}`, [...a.conds.map(tell), size(bars ?? (here ? cur.interval : '1D')), ...(ids.length > 1 ? ['Each of them is watched on its own'] : [])], a.conds.length ? () => S.set({ modal: { k: 'alert', preset: { symbols: ids.length ? ids : [sym], ...(bars ? { interval: bars } : here ? {} : { interval: '1D' }), name: `${many}: ${a.conds.map(tell).join(', ')}`.slice(0, 120), conds: a.conds, freq: a.close ? 'close' : a.every ? 'bar' : 'once' } } }) : undefined)
    }
    case 'chart': {
      const n = Math.max(1, ids.length)
      return done(n > 1 ? `Open charts of ${list(ids.map(label))}` : here ? `Change the chart of ${label(sym)}` : `Open ${who(sym)}`, [...when, ...on, ...a.inds.map(tellStudy), ...(a.look?.name ? [`Drawn as ${a.look.name}`] : []), ...(a.look?.log ? ['On a logarithmic scale'] : []), ...(a.adj ? ['Prices adjusted for dividends'] : [])], () => showing(a.period, () => {
        charts()
        if (n > 1) setGrid({ 2: '2h', 3: '3l', 4: '4' }[n]!)
        const at = n > 1 ? 0 : useStore.getState().active
        S.edit(l => ({ ...l, sync: n > 1 ? { ...l.sync, symbol: false } : l.sync, cells: l.cells.map((c, k) => (n > 1 || k === at || (l.sync.symbol && ids.length > 0) || (l.sync.interval && bars) ? { ...c, symbol: ids.length && (n > 1 || k === at || l.sync.symbol) ? ids[n > 1 ? k : 0] : c.symbol, interval: bars && (n > 1 || k === at || l.sync.interval) ? bars : c.interval, inds: n > 1 || k === at ? study(c, a.inds) : c.inds, ...(a.adj && (n > 1 || k === at) ? { adj: true } : {}), ...(n > 1 && c.mode === 'pct' ? { compares: [], mode: 'linear' as const } : ids.length && k === at ? alone(c, ids[0]) : {}), ...(a.look && (n > 1 || k === at) ? { ...(a.look.type ? { type: a.look.type } : {}), ...(a.look.log ? { mode: 'log' as const } : {}) } : {}) } : c)) }))
      }))
    }
    case 'compare': {
      const [first, ...rest] = ids.length > 1 || a.names.length > 1 ? ids : [cur.symbol, ...ids]
      if (ids.length === 1 && a.names.length > 1 && !lost.length) { notes.push(`${list(said.map(n => `“${n}”`))} are the same stock, ${who(ids[0]).replace(/\.$/, '')}.`); return done('Compare symbols', [], undefined) }
      if (!rest.length || rest[0] === first) { notes.push('Name at least two symbols.'); return done('Compare symbols', [], undefined) }
      const colors = ['#ff9800', '#2962ff', '#ab47bc', '#26a69a', '#ec407a']
      return done(`Compare ${list([first, ...rest].map(label))}`, [list([first, ...rest].map(s => nameOf(s) || label(s))), a.adj ? `In percent, in one chart, dividends included${[first, ...rest].some(s => s.includes(':^')) ? ', except for the index, which counts none' : ''}` : 'In percent, in one chart', ...when, ...on], () => showing(a.period, () => { charts(); S.cell(cur.id, { symbol: first, ...(bars ? { interval: bars } : {}), mode: 'pct', adj: !!a.adj, compares: rest.map((symbol, k) => ({ symbol, color: colors[k % colors.length] })) }) }))
    }
    case 'test': {
      if (!a.buy.length) notes.push('Say when to enter, such as “buy when RSI crosses above 30”.')
      else if (!a.sell.length && !a.stop && !a.target && !a.trail && !a.hold && !a.turn) notes.push('Without a rule for leaving, the trade stays open until the end.')
      const [enter, leave] = a.short ? ['Sell short', 'Buy back'] : ['Buy', 'Sell']
      return done(`Test a strategy on ${who(sym)}`, [...(a.buy.length ? [`${enter} when: ${a.buy.map(tell).join(' and ')}`] : []), ...(a.sell.length ? [`${leave} when: ${a.sell.map(tell).join(' and ')}`] : []), ...(a.turn ? [`Sell short when: ${a.turn.buy.map(tell).join(' and ')}`, ...(a.turn.sell.length ? [`Buy back when: ${a.turn.sell.map(tell).join(' and ')}`] : []), ...(a.sell.length && a.turn.sell.length ? [] : ['Each side ends when the other begins'])] : []), ...(a.stop ? [`Stop loss ${a.stop}%`] : []), ...(a.target ? [`Profit target ${a.target}%`] : []), ...(a.trail ? [`Trailing stop ${a.trail}%`] : []), ...(a.hold ? [`${leave} after ${a.hold} ${a.hold === 1 ? 'bar' : 'bars'}${a.sell.length || a.stop || a.target || a.trail ? ' at the latest' : ''}`] : []), ...when, size(bars ?? cur.interval)], a.buy.length ? () => {
        charts()
        if (sym !== cur.symbol) { S.cell(cur.id, alone(cur, sym)); S.setSymbol(sym) }
        if (bars) S.setInterval(bars)
        const t = useStore.getState().tester
        S.set({ dock: 'tester', tester: { ...t, mode: 'rules', from: time ? date(time.from) : '', to: time && time.to < Date.now() - 864e5 ? date(time.to) : '', rules: a.short ? { long: [], exitLong: [], short: a.buy, exitShort: a.sell } : { long: a.buy, exitLong: a.sell, short: a.turn?.buy ?? [], exitShort: a.turn?.sell ?? [] }, settings: { ...t.settings, side: a.turn ? 'both' : a.short ? 'short' : 'long', sl: a.stop ?? 0, tp: a.target ?? 0, trail: a.trail ?? 0, hold: a.hold ?? 0 } } })
      } : undefined)
    }
  }
}

/** What the text asks for. `null`: nothing, so it is a plain search. `undefined`: symbols are still being looked up. */
export function useAsk(q: string, on: boolean, src: string): Ready | null | undefined {
  const a = on ? ask(q) : null, key = a ? `${src}|${JSON.stringify(a)}` : '', [r, set] = useState<{ key: string; r: Ready } | null>(null)
  useEffect(() => { if (!a) return; let off = false; const t = setTimeout(() => void prepare(a, src).then(r => { if (!off) set({ key, r }) }), 120); return () => { off = true; clearTimeout(t) } }, [key])
  return a ? (r?.key === key ? r.r : undefined) : null
}
