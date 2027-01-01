import { useEffect, useMemo, useRef, useState } from 'react'
import { available, fetchBars, FeedError, getQuotes, label, lastQuote, quoteIssue, type Ticker } from '../data/feed'
import { learn, nameOf } from '../data/names'
import { loadStudy } from '../data/market'
import { simMarket } from '../data/sim'
import { hourly, marketList, marketMap, markets, SECTORS } from '../data/stocks'
import { ratingLabel } from '../engine/auto'
import { tell, tellAlso } from '../engine/ask'
import { dated, endless, needs, type Cond } from '../engine/conditions'
import { ALL_INTERVALS, iv } from '../engine/intervals'
import { daysBack, isFrom, sinceWords } from '../engine/since'
import { grouped, heat, passes, scan, treemap, type ScanRow } from '../state/scan'
import { DEMO, useStore, type Screen } from '../state/store'
import { csv, download } from '../state/share'
import { CondList } from './conds'
import { useIssue, useQuotes } from './hooks'
import { Icon } from './icons'
import { big, cx, Empty, IconBtn, pct, Pop, px, Seg, tone } from './kit'

const open = (s: string) => { const S = useStore.getState(); S.setSymbol(s); S.set({ view: 'charts' }) }
const ownList = (src: string) => (src.startsWith('list:') ? useStore.getState().lists.find(l => l.id === src.slice(5))?.symbols ?? [] : null)

/** Stocks to look at: a ready-made market list, or one of the person's own watchlists with its latest quotes. */
async function universe(src: string, n: number): Promise<(Partial<Ticker> & { symbol: string; strength?: number; yield?: number })[]> {
  const own = ownList(src)
  if (own) { await getQuotes(own); const e = quoteIssue(own); if (e && !own.some(lastQuote)) throw e; return own.map(s => ({ symbol: s, ...lastQuote(s) })) }
  const t = src === 'SIM' ? simMarket() : src === 'all' ? await marketMap(n) : await marketList(src, n)
  learn(t)
  return t.slice(0, n)
}
function Source({ v, set }: { v: string; set: (v: string) => void }) {
  const lists = useStore(s => s.lists)
  return <select className="in" aria-label="Which stocks" value={v} onChange={e => set(e.target.value)}>{!DEMO && <><optgroup label="US market"><option value="all">All sectors</option>{markets().map(m => <option key={m.id} value={m.id}>{m.label}</option>)}</optgroup><optgroup label="One sector">{SECTORS.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}</optgroup></>}<optgroup label="Your lists">{lists.map(l => <option key={l.id} value={`list:${l.id}`}>{l.name}</option>)}</optgroup><optgroup label="Practice"><option value="SIM">Simulated market</option></optgroup></select>
}
const fixed = (src: string) => src.startsWith('list:') || src === 'SIM'
/** What went wrong, with a way on. */
function Problem({ err, retry, sim }: { err: FeedError; retry: () => void; sim: () => void }) {
  return <Empty title="These stocks could not be loaded">{err.message} {err.kind === 'setup' && <button type="button" className="btn small primary" onClick={() => useStore.setState({ modal: { k: 'settings' } })}>Open settings</button>} <button type="button" className="btn small" onClick={retry}>Try again</button> <button type="button" className="btn small" onClick={sim}>Use simulated data</button></Empty>
}

/* ------------------------------------------------------------ screener */

const PRE: { name: string; f?: (r: ScanRow) => boolean }[] = [
  { name: 'All' }, { name: 'Strong buy', f: r => r.rating > 0.5 }, { name: 'Strong sell', f: r => r.rating < -0.5 }, { name: 'Oversold', f: r => r.rsi < 30 }, { name: 'Overbought', f: r => r.rsi > 70 },
  { name: 'Unusual volume', f: r => r.rvol > 2 }, { name: 'Near the high', f: r => r.hi > -2 }, { name: 'Trending', f: r => r.adx > 30 }, { name: 'Chart pattern', f: r => !!r.pattern }, { name: 'New signal', f: r => !!r.signal },
  { name: 'Strong stocks', f: r => r.strength >= 90 }, { name: 'Weak stocks', f: r => r.strength <= 10 }, { name: 'High dividends', f: r => r.yield >= 3 },
]
type Key = keyof ScanRow
type Col = { k: Key; t: string; tip?: string; r: (r: ScanRow) => React.ReactNode; c?: (r: ScanRow) => string }
const COLS: Col[] = [
  { k: 'price', t: 'Last', r: r => px(r.price) }, { k: 'chg', t: 'Change', tip: 'Since the previous close', r: r => pct(r.chg), c: r => tone(r.chg) }, { k: 'cap', t: 'Market value', tip: 'What the whole company is worth', r: r => (Number.isFinite(r.cap) ? big(r.cap) : '') }, { k: 'vol', t: 'Volume', tip: 'Shares traded in the latest session', r: r => big(r.vol) }, { k: 'rvol', t: 'Rel. volume', tip: 'Last finished bar against its 20-bar average', r: r => (Number.isFinite(r.rvol) ? `${r.rvol.toFixed(1)}×` : '') },
  { k: 'rating', t: 'Rating', r: r => ratingLabel(r.rating), c: r => tone(Math.abs(r.rating) <= 0.1 ? 0 : r.rating) }, { k: 'rsi', t: 'RSI', r: r => r.rsi.toFixed(0) }, { k: 'adx', t: 'ADX', tip: 'Trend strength', r: r => r.adx.toFixed(0) }, { k: 'trend', t: 'vs EMA 50', r: r => pct(r.trend, 1), c: r => tone(r.trend) }, { k: 'atr', t: 'ATR', tip: 'Average range per bar', r: r => `${r.atr.toFixed(2)}%` }, { k: 'hi', t: 'From high', tip: 'Distance from the highest of the last 250 bars', r: r => pct(r.hi, 1) },
  { k: 'strength', t: 'Strength', tip: 'Rise over the last year against the other companies, from 1 to 99', r: r => (Number.isFinite(r.strength) ? r.strength : '') },
  { k: 'yield', t: 'Dividend', tip: 'Dividends of the last year in percent of the price, without special ones', r: r => (Number.isFinite(r.yield) ? (r.yield ? `${r.yield.toFixed(1)}%` : '0') : '') },
  { k: 'signal', t: 'Signal', tip: 'Tested signals on the latest bar. Their record is on the Market page', r: r => r.signal }, { k: 'pattern', t: 'Pattern', r: r => r.pattern }, { k: 'candle', t: 'Candle', r: r => r.candle },
]
/** Strength and dividends come from the study of a whole market: the collected prices, or the practice market. */
const ranked = (src: string) => src === 'SIM' || hourly()
const STUDIED = ['strength', 'yield']
type State = { done: number; total: number; fail: number; err?: FeedError; why?: string; at?: number }
const span = (from: string) => { const w = sinceWords(from); return w[0].toUpperCase() + w.slice(1) }
/** The last complete scan, so that coming back from a chart shows it at once. */
let last: { cfg: string; key: string; rows: ScanRow[]; st: State } | null = null
export function Screener() {
  const { src, n, i, conds, also, pre, over, sort } = useStore(s => s.screen), put = (p: Partial<Screen>) => useStore.setState(s => ({ screen: { ...s.screen, ...p } }))
  const setSrc = (src: string) => put({ src }), setN = (n: number) => put({ n }), setI = (i: string) => put({ i }), setConds = (conds: Cond[]) => put({ conds }), setPre = (pre: number) => put({ pre }), setSort = (sort: Screen['sort']) => put({ sort })
  const [auto, setAuto] = useState(0), [q, setQ] = useState('')
  const ck = JSON.stringify(conds), cfg = `${src}|${n}|${i}|${ck}|${over}`, old = last?.cfg === cfg ? last : null
  const [rows, setRows] = useState<ScanRow[]>(old?.rows ?? []), [st, setSt] = useState<State | null>(old?.st ?? null), run = useRef(0)
  const newest = useRef(old?.key ?? ''), working = useRef(false)
  /** `quiet` is the automatic refresh. It does nothing while no price has changed, so that a closed market costs no requests. */
  const go = async (quiet = false) => {
    const id = ++run.current
    if (!quiet) setSt({ done: 0, total: 0, fail: 0 })
    let list: Awaited<ReturnType<typeof universe>>
    try {
      list = await universe(src, n)
      // Without the study the other columns still work.
      const study = ranked(src) ? await loadStudy(src === 'SIM').catch(() => null) : undefined, marks = study?.marks
      if (marks) list = list.map(x => ({ ...x, strength: marks.get(x.symbol)?.k, yield: marks.get(x.symbol)?.y }))
      // The own list can have changed, and the study may have failed to load the last time.
      const key = `${cfg}|${list.map(x => x.symbol).join()}|${study ? study.m.at : study}|${Math.max(...list.map(x => (x as Ticker).t ?? NaN))}`, same = key === newest.current && !key.endsWith('NaN')
      if (quiet && same) return
      newest.current = key
    } catch (e) { if (id === run.current) { setSt({ done: 0, total: 0, fail: 0, err: e as FeedError }); setRows([]) } return }
    const out: ScanRow[] = [], jobs = [...list], since = [...dated(conds), ...(typeof over === 'string' ? [over] : [])], back = (every: boolean) => Math.max(0, ...since.map(f => daysBack(f, every))), far = (every: boolean) => (endless(conds) ? 2e4 : Math.max(300, needs(conds), typeof over === 'string' ? 0 : over + 20, i === '1D' ? back(every) : 0)), want = far(false), wants = Math.min(far(true), since.length ? 2e4 : 5000)
    let done = 0, fail = 0, why = ''
    const work = async () => {
      for (let j = jobs.shift(); j !== undefined && id === run.current; j = jobs.shift()) {
        // Simulated prices are worked out on the spot, so the page needs breaks to answer.
        const sim = j.symbol.startsWith('SIM:')
        try { const [bars, daily] = await Promise.all([fetchBars(j.symbol, i, sim ? wants : want), since.length && i !== '1D' ? fetchBars(j.symbol, '1D', back(sim)) : undefined]), r = scan(j.symbol, bars, iv(i).ms, conds, j.chg === undefined ? undefined : { chg: j.chg, vol: j.vol, cap: j.cap, name: j.name, strength: j.strength, yield: j.yield }, undefined, over, daily); if (r) out.push(r); else fail++ } catch (e) { fail++; why ||= (e as Error).message }
        done++
        if (sim) await new Promise(r => setTimeout(r))
        if (id === run.current && (done % 6 === 0 || done === list.length)) { setRows([...out]); setSt({ done, total: list.length, fail, why, at: done === list.length ? Date.now() : undefined }) }
      }
    }
    working.current = true
    await Promise.all(Array.from({ length: src === 'SIM' ? 1 : 6 }, work))
    if (id === run.current) { working.current = false; if (list.length) last = { cfg, key: newest.current, rows: [...out], st: { done, total: list.length, fail, why, at: Date.now() } } }
    if (!list.length && id === run.current) { setRows([]); setSt({ done: 0, total: 0, fail: 0, at: Date.now() }) }
  }
  /** A stock can have several patterns. The ones asked for are shown. */
  const asked = (k: Key) => also.flatMap(a => ('is' in a && a.k === k ? a.is : []))
  const rules = conds.length + also.length, bars = i === '1D' ? 'days' : 'bars', cols = COLS.filter(c => !STUDIED.includes(c.k) || ranked(src)).flatMap((c): Col[] => (c.k === 'chg' && over ? [c, { k: 'over', ...(typeof over === 'string' ? { t: span(over), tip: over === 'year' ? 'Change from the last close of the year before' : `Change from the last close before that ${over.includes('/') ? 'time to the last one in it' : 'day'}. Stocks that came to the market later have none` } : { t: `${over} ${bars}`, tip: `Change over the last ${over} ${bars === 'days' ? 'trading days' : 'bars'}` }), r: (r: ScanRow) => (Number.isFinite(r.over) ? pct(r.over, 1) : ''), c: (r: ScanRow) => tone(r.over) }] : c.k === 'hi' ? [c, ...(['sup', 'res'] as const).filter(k => also.some(a => a.k === k)).map(k => ({ k, t: k === 'sup' ? 'To support' : 'To resistance', tip: 'How far the price has to go to get there', r: (r: ScanRow) => (Number.isFinite(r[k]) ? `${r[k].toFixed(1)}%` : '') }))] : asked(c.k).length ? [{ ...c, r: (r: ScanRow) => { const t = asked(c.k).filter(n => r[c.k === 'pattern' ? 'patterns' : 'candles'].includes(`|${n}|`)).join(', '); return t && t[0].toUpperCase() + t.slice(1) } }] : [c])), fits = (p: (typeof PRE)[number]) => ranked(src) || !/^(Strong|Weak) stocks$/.test(p.name)
  useEffect(() => { if (!fits(PRE[pre])) setPre(0) }, [src])
  useEffect(() => { const t = setTimeout(() => void go(last?.cfg === cfg), 250); return () => { clearTimeout(t); run.current++ } }, [src, n, i, ck, over])
  useEffect(() => { if (!auto) return; const t = setInterval(() => { if (!document.hidden && !working.current) void go(true) }, auto * 1000); return () => clearInterval(t) }, [auto, src, n, i, ck, over])
  // Without the market study nothing has a strength or a dividend.
  const blind = rows.length > 0 && (([['strength', /^(Strong|Weak) stocks$/], ['yield', /dividends/]] as const).find(([k, re]) => (re.test(PRE[pre].name) || also.some(a => a.k === k)) && rows.every(r => Number.isNaN(r[k])))?.[0] ?? false)
  const busy = !!st && !st.err && st.at === undefined
  // A column that is gone cannot order the list.
  const by = cols.some(c => c.k === sort.k) ? sort : { k: 'cap', d: -1 as const }
  const view = useMemo(() => rows.filter(r => r.hit && (PRE[pre].f?.(r) ?? true) && also.every(a => passes(r, a)) && (!q || `${label(r.symbol)} ${r.name}`.toUpperCase().includes(q.toUpperCase()))).sort((a, b) => { const k = by.k as Key, x = a[k], y = b[k]; return typeof x === 'string' ? (!x || !y ? +!x - +!y : x === y ? 0 : (x < (y as string) ? 1 : -1) * by.d) : Number.isNaN(x) || Number.isNaN(y) ? +Number.isNaN(x) - +Number.isNaN(y as number) : ((x as number) - (y as number)) * by.d }), [rows, pre, by.k, by.d, q, also])
  return <main className="view">
    <div className="vbar">
      <Source v={src} set={setSrc} />
      {!fixed(src) && <select className="in" aria-label="How many" value={n} onChange={e => setN(+e.target.value)}>{[25, 50, 100, 200, ...(hourly() ? [500] : [])].map(x => <option key={x} value={x}>First {x}</option>)}</select>}
      <select className="in" aria-label="Interval" value={i} onChange={e => setI(e.target.value)}>{ALL_INTERVALS.slice(1).flatMap(g => g.items).filter(k => available(src === 'SIM' ? 'SIM:QUARTZ' : 'STOCK:AAPL', k)).map(k => <option key={k} value={k}>{iv(k).label}</option>)}</select>
      <select className="in" aria-label="Column with the change over a longer time" value={over} onChange={e => { const s = e.target.value, v = isFrom(s) ? s : +s; put({ over: v, sort: v ? { k: 'over', d: -1 } : sort.k === 'over' ? { k: 'cap', d: -1 } : sort }) }}><option value={0}>Change: today</option>{[...new Set([5, 21, 63, 126, 250, ...(over && typeof over === 'number' ? [over] : [])])].sort((a, b) => a - b).map(x => <option key={x} value={x}>{`Change: ${x} ${bars}`}</option>)}{[...new Set(['year', ...(typeof over === 'string' ? [over] : [])])].map(x => <option key={x} value={x}>{`Change: ${sinceWords(x)}`}</option>)}</select>
      <Pop label="Custom filter" className={cx('btn', rules > 0 && 'on')} trigger={<><Icon n="filter" size={15} />{rules ? `${rules} ${rules === 1 ? 'rule' : 'rules'}` : 'Add rules'}</>} cls="pad wide"><h3>Show symbols where</h3><CondList value={conds} onChange={setConds} price={0} /></Pop>
      <input className="in" type="search" value={q} placeholder="Filter by name" aria-label="Filter by name or ticker" onChange={e => setQ(e.target.value)} />
      <span className="grow" />
      <select className="in" aria-label="Refresh" value={auto} onChange={e => setAuto(+e.target.value)}><option value={0}>Refresh by hand</option><option value={30}>Every 30 seconds</option><option value={60}>Every minute</option><option value={300}>Every 5 minutes</option></select>
      <IconBtn n="refresh" label="Scan again" disabled={busy} onClick={() => void go()} />
      <IconBtn n="download" label="Download CSV" disabled={!view.length} onClick={() => download('screener.csv', csv([['Symbol', 'Name', ...cols.map(c => c.t)], ...view.map(r => [r.symbol, r.name, ...cols.map(c => (asked(c.k).length ? String(c.r(r)) : r[c.k]))])]), 'text/csv')} />
      <button type="button" className="btn" disabled={!view.length} onClick={() => { const S = useStore.getState(), id = Math.random().toString(36).slice(2); S.set({ lists: [...S.lists, { id, name: `${PRE[pre].name === 'All' ? 'Screener' : PRE[pre].name} ${iv(i).key}`, symbols: view.slice(0, 100).map(r => r.symbol) }], list: id }); S.toast('Saved as a watchlist.') }}>Save as list</button>
    </div>
    <div className="chips" role="group" aria-label="Quick filters">{PRE.map((p, k) => fits(p) && <button type="button" key={p.name} className={cx(k === pre && 'on')} aria-pressed={k === pre} onClick={() => setPre(k)}>{p.name}</button>)}<span className="grow" /><span className="note" role="status">{busy ? `Scanning ${st!.done} of ${st!.total || '…'}` : st?.at ? `${view.length} of ${rows.length} symbols${st.fail ? `, ${st.fail} without enough data` : ''}, ${new Date(st.at).toLocaleTimeString()}` : ''}</span></div>
    {rules > 0 && <div className="chips" role="group" aria-label="Rules">{conds.map((c, k) => <button type="button" key={`c${k}`} className="on" title="Remove this rule" onClick={() => setConds(conds.filter((_, x) => x !== k))}>{tell(c)}<Icon n="x" size={12} /></button>)}{also.map((a, k) => <button type="button" key={`a${k}`} className="on" title="Remove this rule" onClick={() => put({ also: also.filter((_, x) => x !== k) })}>{tellAlso(a)}<Icon n="x" size={12} /></button>)}{rules > 1 && <button type="button" onClick={() => put({ conds: [], also: [] })}>Remove all</button>}</div>}
    {st?.err ? <Problem err={st.err} retry={() => void go()} sim={() => setSrc('SIM')} />
    : <div className="scroll"><table className="tb hov scr"><thead><tr><th>Symbol</th>{cols.map(c => <th key={c.k} className={cx(!['signal', 'pattern', 'candle'].includes(c.k) && 'r')} aria-sort={by.k === c.k ? (by.d === 1 ? 'ascending' : 'descending') : undefined}><button type="button" title={c.tip} className={cx(by.k === c.k && 'on')} onClick={() => setSort({ k: c.k, d: by.k === c.k ? (-by.d as 1 | -1) : -1 })}>{c.t}{by.k === c.k && <Icon n={by.d === 1 ? 'up' : 'down'} size={12} />}</button></th>)}</tr></thead>
      <tbody>{view.map(r => <tr key={r.symbol} onClick={() => open(r.symbol)}><td><button type="button" className="lnk"><b>{label(r.symbol)}</b>{r.name && <small>{r.name}</small>}</button></td>{cols.map(c => { const words = ['signal', 'pattern', 'candle'].includes(c.k), v = c.r(r); return <td key={c.k} className={cx(words ? 'words' : 'r', c.c?.(r))} title={words ? String(v) : undefined}>{v}</td> })}</tr>)}</tbody></table>
      {!busy && st?.at && !view.length && <Empty title="Nothing matches right now">{blind ? `${blind === 'yield' ? 'Dividends are' : 'The strength of stocks is'} not available right now, because the market study did not load. Try again in a few minutes.` : rows.length ? 'Try another filter or interval.' : st.why || (st.total ? 'These symbols do not have enough history at this interval.' : 'This list is empty.')}</Empty>}</div>}
  </main>
}

/* ------------------------------------------------------------ heatmap */

type Size = 'cap' | 'vol' | 'same'
export function Heatmap() {
  const dark = useStore(s => s.settings.theme === 'dark'), lists = useStore(s => s.lists), [src, setSrc] = useState(DEMO ? 'SIM' : 'all'), [n, setN] = useState(100), [want, setSize] = useState<Size>('cap'), [data, setData] = useState<Ticker[]>([]), [err, setErr] = useState<FeedError | null>(null), [busy, setBusy] = useState(true), [try_, again] = useState(0), ref = useRef<HTMLDivElement>(null), [box, setBox] = useState([0, 0]), [hov, setHov] = useState<{ t: Ticker; x: number; y: number } | null>(null), [table, setTable] = useState(false)
  const mine = src.startsWith('list:'), own = mine ? lists.find(l => l.id === src.slice(5))?.symbols ?? [] : [], q = useQuotes(own), issue = useIssue(own)
  const items: Ticker[] = mine ? own.flatMap(s => q.get(s) ?? []) : data, bad = mine ? (items.length ? null : issue) : data.length ? null : err
  useEffect(() => { const o = new ResizeObserver(e => setBox([e[0].contentRect.width, e[0].contentRect.height])); if (ref.current) o.observe(ref.current); return () => o.disconnect() }, [table, !!bad])
  useEffect(() => {
    setHov(null); setErr(null); setData([]); setBusy(true)
    if (mine) { const t = setTimeout(() => setBusy(false), 8000); return () => clearTimeout(t) }
    let off = false
    const go = () => universe(src, n).then(t => { if (!off) { setData(t as Ticker[]); setErr(null); setBusy(false) } }, e => { if (!off) { setErr(e as FeedError); setBusy(false) } })
    void go()
    const t = setInterval(() => { if (!document.hidden) void go() }, src === 'SIM' ? 5000 : 60000)
    return () => { off = true; clearInterval(t) }
  }, [src, n, try_])
  // Watchlist quotes carry no company size.
  const sized = items.some(x => x.cap), raw = (x: Ticker, k: Size) => (k === 'same' ? 1 : (k === 'cap' ? x.cap : x.vol) || 0), pick: Size = want === 'cap' && !sized ? 'vol' : want
  // Tiles need a size. Where most have none, all get the same. A few without one get the smallest.
  const size: Size = items.filter(x => raw(x, pick) > 0).length < items.length * 0.6 ? 'same' : pick, least = Math.min(...items.map(x => raw(x, size)).filter(v => v > 0)), val = (x: Ticker) => raw(x, size) || least
  const sorted = [...items].sort((a, b) => (size === 'same' ? b.chg - a.chg : val(b) - val(a))), sectors = new Set(items.map(x => x.sector)).size > 1, mx = 3
  const tiles = sorted.map(d => ({ v: val(d), d, g: d.sector ?? 'Other' })), { groups, cells } = sectors ? grouped(tiles, box[0], box[1]) : { groups: [], cells: treemap(tiles, box[0], box[1]) }
  const up = items.filter(x => x.chg > 0).length, down = items.filter(x => x.chg < 0).length
  return <main className="view">
    <div className="vbar"><Source v={src} set={setSrc} />{!fixed(src) && <select className="in" aria-label="How many" value={n} onChange={e => setN(+e.target.value)}>{[50, 100, 200, 500].map(x => <option key={x} value={x}>{x} stocks</option>)}</select>}
      <Seg label="Tile size" value={size} onChange={setSize} options={[...(sized ? [{ v: 'cap' as Size, label: 'Market value' }] : []), { v: 'vol', label: 'Volume' }, { v: 'same', label: 'Equal size' }]} /><Seg label="View as" value={table ? 't' : 'm'} onChange={v => setTable(v === 't')} options={[{ v: 'm', label: 'Map' }, { v: 't', label: 'Table' }]} />
      <span className="grow" />{items.length > 0 && <span className="note">{up} up, {down} down since the previous close</span>}
      <span className="hkey" aria-hidden="true">−{mx}%{[-1, -0.5, -0.15, 0, 0.15, 0.5, 1].map(x => <i key={x} style={{ background: heat(x, 1, dark) }} />)}+{mx}%</span></div>
    {bad ? <Problem err={bad} retry={() => { void getQuotes(own); again(x => x + 1) }} sim={() => setSrc('SIM')} />
    : table ? <div className="scroll"><table className="tb hov"><thead><tr><th>Symbol</th><th className="r">Last</th><th className="r">Change</th>{sized && <th className="r">Market value</th>}<th className="r">Volume</th>{sectors && <th>Sector</th>}</tr></thead><tbody>{sorted.map(t => <tr key={t.symbol} onClick={() => open(t.symbol)}><td><button type="button" className="lnk"><b>{label(t.symbol)}</b>{t.name && <small>{t.name}</small>}</button></td><td className="r">{px(t.price)}</td><td className={cx('r', tone(t.chg))}>{pct(t.chg)}</td>{sized && <td className="r">{t.cap ? big(t.cap) : ''}</td>}<td className="r">{t.vol ? big(t.vol) : ''}</td>{sectors && <td>{t.sector}</td>}</tr>)}</tbody></table></div>
    : <div className="heat" ref={ref} onPointerLeave={() => setHov(null)}>{groups.map(g => g.h > 45 && g.w > 40 && <span className="hg" key={g.d} style={{ left: g.x + 3, top: g.y, width: g.w - 6 }}>{g.d}</span>)}{cells.map(b => { const nm = label(b.d.symbol), fs = Math.min(b.w / (nm.length * 0.68 + 0.8), b.w / 3.5, b.h / 2.6, 30); return <button type="button" key={b.d.symbol} style={{ left: b.x, top: b.y, width: Math.max(0, b.w - 2), height: Math.max(0, b.h - 2), background: heat(b.d.chg, mx, dark), fontSize: fs }} aria-label={`${b.d.name || nm}, ${pct(b.d.chg)}`} onClick={() => open(b.d.symbol)} onPointerMove={e => setHov({ t: b.d, x: e.clientX, y: e.clientY })}>{fs > 8 && <><b>{nm}</b>{b.h >= fs * 2.5 && <span>{pct(b.d.chg)}</span>}</>}</button> })}
      {!cells.length && (mine && !own.length ? <Empty title="This list is empty">Add stocks to it in the watchlist panel beside the charts.</Empty> : busy ? <div className="state"><span className="spin" />Loading stocks</div> : <Empty title="No prices for this list">Its source did not send any.</Empty>)}
      {hov && <div className="tip" style={{ left: Math.min(hov.x + 14, innerWidth - 230), top: Math.min(hov.y + 14, innerHeight - 130) }}><b>{label(hov.t.symbol)}</b>{(hov.t.name || nameOf(hov.t.symbol)) && <small>{hov.t.name || nameOf(hov.t.symbol)}</small>}<span>{px(hov.t.price)} <em className={tone(hov.t.chg)}>{pct(hov.t.chg)}</em></span>{hov.t.cap && <small>Market value {big(hov.t.cap)}</small>}{hov.t.vol && <small>Volume {big(hov.t.vol)}</small>}{hov.t.symbol.startsWith('SIM:') && <small>Simulated</small>}</div>}</div>}
  </main>
}
