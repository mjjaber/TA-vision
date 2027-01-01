import { useEffect, useMemo, useRef, useState } from 'react'
import { fetchBars, label, PROVIDERS, providerOf, ticker, type Ticker } from '../data/feed'
import { ratingLabel } from '../engine/auto'
import { describe, type Cond } from '../engine/conditions'
import { ALL_INTERVALS, iv } from '../engine/intervals'
import { dull, heat, scan, treemap, type ScanRow } from '../state/scan'
import { DEMO, useStore } from '../state/store'
import { csv, download } from '../state/share'
import { CondList } from './conds'
import { useQuotes } from './hooks'
import { Icon } from './icons'
import { big, cx, Empty, IconBtn, pct, Pop, px, Seg, tone } from './kit'

const open = (s: string) => { const S = useStore.getState(); S.setSymbol(s); S.set({ view: 'charts' }) }
const P = (id: string) => PROVIDERS.find(p => p.id === id)!

/** Symbols to scan: an exchange's busiest pairs, or one of the person's own lists. */
async function universe(src: string, n: number): Promise<Ticker[] | string[]> {
  const S = useStore.getState()
  if (src.startsWith('list:')) return S.lists.find(l => l.id === src.slice(5))?.symbols ?? []
  const t = await P(src).tickers!()
  return t.filter(x => src === 'SIM' || (/USDT(\.P)?$/.test(x.symbol) && !dull(ticker(x.symbol).replace(/\.P$/, '')))).sort((a, b) => b.quoteVol - a.quoteVol).slice(0, n)
}
function Source({ v, set }: { v: string; set: (v: string) => void }) {
  const lists = useStore(s => s.lists)
  return <select className="in" aria-label="Market" value={v} onChange={e => set(e.target.value)}>{!DEMO && <optgroup label="Exchanges"><option value="BINANCE">Binance spot</option><option value="BINANCEF">Binance perpetuals</option></optgroup>}<optgroup label="Your lists">{lists.map(l => <option key={l.id} value={`list:${l.id}`}>{l.name}</option>)}</optgroup><optgroup label="Practice"><option value="SIM">Simulated market</option></optgroup></select>
}

/* ------------------------------------------------------------ screener */

const PRE: { name: string; f?: (r: ScanRow) => boolean }[] = [
  { name: 'All' }, { name: 'Strong buy', f: r => r.rating > 0.5 }, { name: 'Strong sell', f: r => r.rating < -0.5 }, { name: 'Oversold', f: r => r.rsi < 30 }, { name: 'Overbought', f: r => r.rsi > 70 },
  { name: 'Unusual volume', f: r => r.rvol > 2 }, { name: 'Near the high', f: r => r.hi > -2 }, { name: 'Trending', f: r => r.adx > 30 }, { name: 'Chart pattern', f: r => !!r.pattern },
]
type Key = keyof ScanRow
const COLS: { k: Key; t: string; tip?: string; r: (r: ScanRow) => React.ReactNode; c?: (r: ScanRow) => string }[] = [
  { k: 'price', t: 'Last', r: r => px(r.price) }, { k: 'chg', t: 'Change', tip: 'Over 24 hours', r: r => pct(r.chg), c: r => tone(r.chg) }, { k: 'vol', t: 'Volume', tip: 'Traded value over 24 hours', r: r => big(r.vol) }, { k: 'rvol', t: 'Rel. volume', tip: 'Last finished bar against its 20-bar average', r: r => (Number.isFinite(r.rvol) ? `${r.rvol.toFixed(1)}×` : '') },
  { k: 'rating', t: 'Rating', r: r => ratingLabel(r.rating), c: r => tone(Math.abs(r.rating) <= 0.1 ? 0 : r.rating) }, { k: 'rsi', t: 'RSI', r: r => r.rsi.toFixed(0) }, { k: 'adx', t: 'ADX', tip: 'Trend strength', r: r => r.adx.toFixed(0) }, { k: 'trend', t: 'vs EMA 50', r: r => pct(r.trend, 1), c: r => tone(r.trend) }, { k: 'atr', t: 'ATR', tip: 'Average range per bar', r: r => `${r.atr.toFixed(2)}%` }, { k: 'hi', t: 'From high', tip: 'Distance from the highest of the last 250 bars', r: r => pct(r.hi, 1) },
  { k: 'pattern', t: 'Pattern', r: r => r.pattern }, { k: 'candle', t: 'Candle', r: r => r.candle },
]
export function Screener() {
  const [src, setSrc] = useState(DEMO ? 'SIM' : 'BINANCE'), [n, setN] = useState(60), [i, setI] = useState('1h'), [conds, setConds] = useState<Cond[]>([]), [pre, setPre] = useState(0), [sort, setSort] = useState<{ k: Key; d: 1 | -1 }>({ k: 'vol', d: -1 }), [auto, setAuto] = useState(0), [q, setQ] = useState('')
  const [rows, setRows] = useState<ScanRow[]>([]), [st, setSt] = useState<{ done: number; total: number; fail: number; err?: string; at?: number } | null>(null), run = useRef(0)
  const go = async () => {
    const id = ++run.current
    setSt({ done: 0, total: 0, fail: 0 })
    let list: Ticker[] | string[]
    try { list = await universe(src, n) } catch (e) { if (id === run.current) { setSt({ done: 0, total: 0, fail: 0, err: (e as Error).message }); setRows([]) } return }
    const out: ScanRow[] = [], jobs = [...list]
    let done = 0, fail = 0
    const work = async () => {
      for (let j = jobs.shift(); j !== undefined && id === run.current; j = jobs.shift()) {
        const s = typeof j === 'string' ? j : j.symbol
        try { const r = scan(s, await fetchBars(s, i, 300), iv(i).ms, conds, typeof j === 'string' ? undefined : j); if (r) out.push(r); else fail++ } catch { fail++ }
        done++
        if (id === run.current && (done % 6 === 0 || done === list.length)) { setRows([...out]); setSt({ done, total: list.length, fail, at: done === list.length ? Date.now() : undefined }) }
      }
    }
    await Promise.all(Array.from({ length: 6 }, work))
    if (!list.length && id === run.current) { setRows([]); setSt({ done: 0, total: 0, fail: 0, at: Date.now() }) }
  }
  const ck = JSON.stringify(conds)
  useEffect(() => { const t = setTimeout(() => void go(), 250); return () => { clearTimeout(t); run.current++ } }, [src, n, i, ck])
  useEffect(() => { if (!auto) return; const t = setInterval(() => { if (!document.hidden) void go() }, auto * 1000); return () => clearInterval(t) }, [auto, src, n, i, ck])
  const busy = !!st && !st.err && st.at === undefined
  const view = useMemo(() => rows.filter(r => r.hit && (PRE[pre].f?.(r) ?? true) && (!q || label(r.symbol).includes(q.toUpperCase()))).sort((a, b) => { const x = a[sort.k], y = b[sort.k]; return (typeof x === 'string' ? (x === y ? 0 : !x ? 1 : !y ? -1 : x < (y as string) ? -1 : 1) * -sort.d : (Number.isNaN(x as number) ? 1 : Number.isNaN(y as number) ? -1 : (x as number) - (y as number)) * sort.d) }), [rows, pre, sort, q])
  return <main className="view">
    <div className="vbar">
      <Source v={src} set={setSrc} />
      {!src.startsWith('list:') && src !== 'SIM' && <select className="in" aria-label="How many" value={n} onChange={e => setN(+e.target.value)}>{[30, 60, 100, 200, 400].map(x => <option key={x} value={x}>Top {x} by volume</option>)}</select>}
      <select className="in" aria-label="Interval" value={i} onChange={e => setI(e.target.value)}>{ALL_INTERVALS.slice(1).flatMap(g => g.items).map(k => <option key={k} value={k}>{iv(k).label}</option>)}</select>
      <Pop label="Custom filter" className={cx('btn', conds.length > 0 && 'on')} trigger={<><Icon n="filter" size={15} />{conds.length ? `${conds.length} ${conds.length === 1 ? 'rule' : 'rules'}` : 'Add rules'}</>} cls="pad wide"><h3>Show symbols where</h3><CondList value={conds} onChange={setConds} price={0} /></Pop>
      <input className="in" type="search" value={q} placeholder="Filter by ticker" aria-label="Filter by ticker" onChange={e => setQ(e.target.value)} />
      <span className="grow" />
      <select className="in" aria-label="Refresh" value={auto} onChange={e => setAuto(+e.target.value)}><option value={0}>Refresh by hand</option><option value={30}>Every 30 seconds</option><option value={60}>Every minute</option><option value={300}>Every 5 minutes</option></select>
      <IconBtn n="refresh" label="Scan again" disabled={busy} onClick={() => void go()} />
      <IconBtn n="download" label="Download CSV" disabled={!view.length} onClick={() => download('screener.csv', csv([['Symbol', ...COLS.map(c => c.t)], ...view.map(r => [r.symbol, ...COLS.map(c => r[c.k])])]), 'text/csv')} />
      <button type="button" className="btn" disabled={!view.length} onClick={() => { const S = useStore.getState(), id = Math.random().toString(36).slice(2); S.set({ lists: [...S.lists, { id, name: `${PRE[pre].name === 'All' ? 'Screener' : PRE[pre].name} ${iv(i).key}`, symbols: view.slice(0, 100).map(r => r.symbol) }], list: id }); S.toast('Saved as a watchlist.') }}>Save as list</button>
    </div>
    <div className="chips" role="group" aria-label="Quick filters">{PRE.map((p, k) => <button type="button" key={p.name} className={cx(k === pre && 'on')} aria-pressed={k === pre} onClick={() => setPre(k)}>{p.name}</button>)}<span className="grow" /><span className="note" role="status">{busy ? `Scanning ${st!.done} of ${st!.total || '…'}` : st?.at ? `${view.length} of ${rows.length} symbols${st.fail ? `, ${st.fail} without enough data` : ''}, ${new Date(st.at).toLocaleTimeString()}` : ''}</span></div>
    {conds.length > 0 && <p className="note pad0">{conds.map(describe).join(', and ')}</p>}
    {st?.err ? <Empty title="The market list could not be loaded">{st.err} <button type="button" className="btn small" onClick={() => void go()}>Try again</button> <button type="button" className="btn small" onClick={() => setSrc('SIM')}>Use simulated data</button></Empty>
    : <div className="scroll"><table className="tb hov scr"><thead><tr><th>Symbol</th>{COLS.map(c => <th key={c.k} className={cx(!['pattern', 'candle'].includes(c.k) && 'r')} aria-sort={sort.k === c.k ? (sort.d === 1 ? 'ascending' : 'descending') : undefined}><button type="button" title={c.tip} className={cx(sort.k === c.k && 'on')} onClick={() => setSort({ k: c.k, d: sort.k === c.k ? (-sort.d as 1 | -1) : -1 })}>{c.t}{sort.k === c.k && <Icon n={sort.d === 1 ? 'up' : 'down'} size={12} />}</button></th>)}</tr></thead>
      <tbody>{view.map(r => <tr key={r.symbol} onClick={() => open(r.symbol)}><td><button type="button" className="lnk"><b>{label(r.symbol)}</b></button></td>{COLS.map(c => <td key={c.k} className={cx(!['pattern', 'candle'].includes(c.k) && 'r', c.c?.(r))}>{c.r(r)}</td>)}</tr>)}</tbody></table>
      {!busy && st?.at && !view.length && <Empty title="Nothing matches right now">{rows.length ? 'Try another filter or interval.' : 'This list is empty, or its source did not answer.'}</Empty>}</div>}
  </main>
}

/* ------------------------------------------------------------ heatmap */

export function Heatmap() {
  const lists = useStore(s => s.lists), dark = useStore(s => s.settings.theme === 'dark'), [src, setSrc] = useState(DEMO ? 'SIM' : 'BINANCE'), [n, setN] = useState(60), [size, setSize] = useState<'vol' | 'same'>('vol'), [data, setData] = useState<Ticker[]>([]), [err, setErr] = useState(''), [try_, again] = useState(0), ref = useRef<HTMLDivElement>(null), [box, setBox] = useState([0, 0]), [hov, setHov] = useState<{ t: Ticker; x: number; y: number } | null>(null), [table, setTable] = useState(false)
  const own = src.startsWith('list:') ? lists.find(l => l.id === src.slice(5))?.symbols ?? [] : [], q = useQuotes(own)
  useEffect(() => { const o = new ResizeObserver(e => setBox([e[0].contentRect.width, e[0].contentRect.height])); if (ref.current) o.observe(ref.current); return () => o.disconnect() }, [table, err])
  useEffect(() => { if (src.startsWith('list:')) { setErr(''); return } let off = false; setData([]); const go = () => universe(src, n).then(t => { if (!off) { setData(t as Ticker[]); setErr('') } }, e => { if (!off) setErr((e as Error).message) }); void go(); const t = setInterval(() => { if (!document.hidden) void go() }, 15000); return () => { off = true; clearInterval(t) } }, [src, n, try_])
  const items: Ticker[] = src.startsWith('list:') ? own.flatMap(s => { const x = q.get(s); return x ? [{ ...x, quoteVol: x.vol ?? 1 }] : [] }) : data
  const sorted = [...items].sort((a, b) => (size === 'vol' ? b.quoteVol - a.quoteVol : b.chg - a.chg))
  // Square-root sizing keeps small markets readable beside the giants.
  const cells = treemap(sorted.map(d => ({ v: size === 'vol' ? Math.sqrt(Math.max(1, d.quoteVol)) : 1, d })), box[0], box[1]), mx = src.startsWith('STOCK') ? 3 : 8
  const up = items.filter(x => x.chg > 0).length
  return <main className="view">
    <div className="vbar"><Source v={src} set={setSrc} />{!src.startsWith('list:') && src !== 'SIM' && <select className="in" aria-label="How many" value={n} onChange={e => setN(+e.target.value)}>{[30, 60, 100, 200].map(x => <option key={x} value={x}>Top {x}</option>)}</select>}
      <Seg label="Tile size" value={size} onChange={setSize} options={[{ v: 'vol', label: 'Size by volume' }, { v: 'same', label: 'Equal size' }]} /><Seg label="View as" value={table ? 't' : 'm'} onChange={v => setTable(v === 't')} options={[{ v: 'm', label: 'Map' }, { v: 't', label: 'Table' }]} />
      <span className="grow" />{items.length > 0 && <span className="note">{up} up, {items.length - up} down over 24 hours</span>}
      <span className="hkey" aria-hidden="true">−{mx}%{[-1, -0.5, -0.15, 0, 0.15, 0.5, 1].map(x => <i key={x} style={{ background: heat(x, 1, dark) }} />)}+{mx}%</span></div>
    {err ? <Empty title="The market list could not be loaded">{err} <button type="button" className="btn small" onClick={() => again(x => x + 1)}>Try again</button> <button type="button" className="btn small" onClick={() => setSrc('SIM')}>Use simulated data</button></Empty>
    : table ? <div className="scroll"><table className="tb hov"><thead><tr><th>Symbol</th><th className="r">Last</th><th className="r">Change</th><th className="r">Volume</th></tr></thead><tbody>{sorted.map(t => <tr key={t.symbol} onClick={() => open(t.symbol)}><td><button type="button" className="lnk">{label(t.symbol)}</button></td><td className="r">{px(t.price)}</td><td className={cx('r', tone(t.chg))}>{pct(t.chg)}</td><td className="r">{big(t.quoteVol)}</td></tr>)}</tbody></table></div>
    : <div className="heat" ref={ref} onPointerLeave={() => setHov(null)}>{cells.map(b => { const nm = label(b.d.symbol).replace(/-?USDT?(\.P)?$/, '') || label(b.d.symbol), fs = Math.min(b.w / (nm.length * 0.68 + 0.8), b.h / 2.6, 30); return <button type="button" key={b.d.symbol} style={{ left: b.x, top: b.y, width: Math.max(0, b.w - 2), height: Math.max(0, b.h - 2), background: heat(b.d.chg, mx, dark), fontSize: fs }} aria-label={`${label(b.d.symbol)}, ${pct(b.d.chg)}`} onClick={() => open(b.d.symbol)} onPointerMove={e => setHov({ t: b.d, x: e.clientX, y: e.clientY })}>{fs > 8 && <><b>{nm}</b>{b.h > fs * 2.6 && <span>{pct(b.d.chg)}</span>}</>}</button> })}{!cells.length && <div className="state"><span className="spin" />Loading the market</div>}
      {hov && <div className="tip" style={{ left: Math.min(hov.x + 14, innerWidth - 190), top: Math.min(hov.y + 14, innerHeight - 110) }}><b>{label(hov.t.symbol)}</b><span>{px(hov.t.price)} <em className={tone(hov.t.chg)}>{pct(hov.t.chg)}</em></span><small>Volume {big(hov.t.quoteVol)}</small><small>{hov.t.symbol.startsWith('SIM:') ? 'Simulated' : providerOf(hov.t.symbol)?.name}</small></div>}</div>}
  </main>
}
