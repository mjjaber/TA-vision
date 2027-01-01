import { useEffect, useMemo, useRef, useState } from 'react'
import { toolById } from '../chart/drawings'
import { allDays, fetchBars, isFormula, label } from '../data/feed'
import { nameOf } from '../data/names'
import { analyze, ratingLabel, type Analysis } from '../engine/auto'
import { indicatorById } from '../engine/indicators'
import { findRules, RULES } from '../engine/rules'
import { ahead, held, own, pace, TYPICAL } from '../engine/study'
import * as ta from '../engine/ta'
import type { Bar } from '../engine/types'
import { iv } from '../engine/intervals'
import { alertState, alertText } from '../state/alerts'
import { priceOf } from '../state/engine'
import { allowed, buyingPower, equity, fill, newAccount } from '../state/paper'
import { activeCell, layoutOf, uid, useStore, type Panel, NOSAVE } from '../state/store'
import { download, csv } from '../state/share'
import { hourly } from '../data/stocks'
import { useActive, useIssue, useQuotes } from './hooks'
import { Icon } from './icons'
import { openSignal, Strength, useStudy, verdict, since } from './Market'
import { big, cx, Empty, Field, Group, IconBtn, Item, money, Num, pct, Pop, px, Seg, tone } from './kit'

export const PANELS: { id: Panel; icon: string; label: string }[] = [
  { id: 'watch', icon: 'list', label: 'Watchlists' }, { id: 'analysis', icon: 'spark', label: 'Auto analysis' }, { id: 'alerts', icon: 'bell', label: 'Alerts' }, { id: 'trade', icon: 'wallet', label: 'Paper trading' }, { id: 'objects', icon: 'layers', label: 'Objects on this chart' },
]
export function SidePanel({ p }: { p: Panel }) {
  const t = PANELS.find(x => x.id === p)!
  return <aside className="side" aria-label={t.label}>{p === 'watch' ? <Watch /> : p === 'analysis' ? <AnalysisPanel /> : p === 'alerts' ? <Alerts /> : p === 'trade' ? <Trade /> : <Objects />}</aside>
}
const Head = ({ title, children }: { title: React.ReactNode; children?: React.ReactNode }) => <header className="ph"><h2>{title}</h2><span className="grow" />{children}<IconBtn n="x" size={16} label="Close panel" onClick={() => useStore.setState({ panel: null })} /></header>

/* ------------------------------------------------------------ watchlists */

function Watch() {
  const lists = useStore(s => s.lists), cur = useStore(s => s.list), sym = useStore(s => activeCell(s).symbol), S = useStore.getState(), l = lists.find(x => x.id === cur) ?? lists[0]
  const q = useQuotes(l.symbols), issue = useIssue(l.symbols), [sort, setSort] = useState<'' | 'name' | 'chg' | 'vol'>(''), [edit, setEdit] = useState(false), drag = useRef(-1)
  const save = (p: Partial<typeof l>) => S.set({ lists: lists.map(x => (x.id === l.id ? { ...x, ...p } : x)) })
  const rows = sort ? [...l.symbols].sort((a, b) => (sort === 'name' ? label(a).localeCompare(label(b)) : (q.get(b)?.[sort] ?? -Infinity) - (q.get(a)?.[sort] ?? -Infinity))) : l.symbols
  const add = () => { const id = uid(); S.set({ lists: [...lists, { id, name: `List ${lists.length + 1}`, symbols: [] }], list: id }); setEdit(true) }
  return <>
    <Head title={edit ? <input className="in bare" value={l.name} autoFocus aria-label="List name" onChange={e => save({ name: e.target.value })} onBlur={() => setEdit(false)} onKeyDown={e => { if (e.key === 'Enter' || e.key === 'Escape') { e.stopPropagation(); setEdit(false) } }} /> : <Pop label="Choose a watchlist" className="btn ghost tt" trigger={<>{l.name}<Icon n="down" size={14} /></>}>
      {lists.map(x => <Item key={x.id} on={x.id === l.id} onClick={() => S.set({ list: x.id })}>{x.name} <small>{x.symbols.length}</small></Item>)}
      <Group>This list</Group>
      <Item icon="edit" onClick={() => setEdit(true)}>Rename</Item>
      <Item icon="download" onClick={() => download(`${l.name}.txt`, l.symbols.join('\n'))}>Save to a file</Item>
      {lists.length > 1 && <Item icon="trash" danger onClick={() => S.set({ lists: lists.filter(x => x !== l), list: lists.find(x => x !== l)!.id })}>Delete list</Item>}
      <Group>More</Group>
      <Item icon="plus" onClick={add}>New list</Item>
    </Pop>}>
      <IconBtn n="plus" size={17} label="Add symbol" onClick={() => S.set({ modal: { k: 'search', for: 'watch' } })} />
    </Head>
    <div className="wh">{([['name', 'Symbol'], ['', 'Last'], ['chg', 'Change'], ['vol', 'Volume']] as const).map(([k, t], i) => k ? <button type="button" key={t} aria-pressed={sort === k} className={cx(sort === k && 'on', i > 0 && 'r')} onClick={() => setSort(sort === k ? '' : k)}>{t}</button> : <span key={t} className="r">{t}</span>)}</div>
    {issue && <p className="note warn pad0">{issue.message} {issue.kind === 'setup' && <button type="button" className="btn small" onClick={() => S.set({ modal: { k: 'settings' } })}>Open settings</button>}</p>}
    <div className="scroll">
      {rows.map((s, k) => { const t = q.get(s); return <div key={s} className={cx('wr', s === sym && 'on')} draggable={!sort} onDragStart={() => { drag.current = k }} onDragOver={e => e.preventDefault()} onDrop={() => { const a = [...l.symbols], [m] = a.splice(drag.current, 1); a.splice(k, 0, m); save({ symbols: a }) }}>
        <button type="button" onClick={() => S.setSymbol(s)}><span className="wn"><b>{label(s)}</b><small title={nameOf(s)}>{s.includes('SIM:') ? 'Simulated' : nameOf(s) || (/\s/.test(s) ? 'Formula' : '')}</small></span><Flash v={t?.price}>{t ? px(t.price) : 'n/a'}</Flash><span className={cx('r', t && tone(t.chg))}>{t ? pct(t.chg) : ''}</span><span className="r mut">{t?.vol ? big(t.vol) : ''}</span></button>
        <IconBtn n="x" size={13} label={`Remove ${label(s)}`} className="rm" onClick={() => save({ symbols: l.symbols.filter(x => x !== s) })} />
      </div> })}
      {!rows.length && <Empty title="This list is empty">Add a symbol with the plus button.</Empty>}
    </div>
  </>
}
/** Briefly tints a price when it changes. */
function Flash({ v, children }: { v?: number; children: React.ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null), was = useRef(v)
  useEffect(() => { if (v !== undefined && was.current !== undefined && v !== was.current && ref.current) { const el = ref.current, c = v > was.current ? 'fup' : 'fdn'; el.classList.remove('fup', 'fdn'); void el.offsetWidth; el.classList.add(c) } was.current = v }, [v])
  return <span ref={ref} className="r fl1">{children}</span>
}

/* ------------------------------------------------------------ automatic analysis */

const MTF = ['5m', '15m', '1h', '4h', '1D', '1W']
/** A −1 to +1 rating on a scale with a neutral middle. */
function Meter({ v, title }: { v: number; title: string }) {
  const ok = Number.isFinite(v)
  return <div className="meter"><div className="ml"><span>{title}</span><b className={ok ? tone(Math.abs(v) <= 0.1 ? 0 : v) : ''}>{ratingLabel(v)}</b></div><div className="mt" role="img" aria-label={`${title}: ${ratingLabel(v)}, ${ok ? v.toFixed(2) : 'not available'} on a scale from minus one to one`}><i /><i /><i /><i /><i />{ok && <u style={{ left: `${(v + 1) * 50}%` }} />}</div></div>
}
function AnalysisPanel() {
  const r = useActive(1500), S = useStore.getState(), sym = useStore(s => activeCell(s).symbol), key = r?.bars.length ? `${r.cell.symbol}|${r.cell.interval}|${r.bars.length}|${r.bars[r.bars.length - 1].t}|${r.bars[0].c}` : ''
  // Runs again when a bar closes, not on every tick.
  const a = useMemo((): Analysis | null => (r?.raw.length ? analyze(r.raw, p => r.chart?.fmt(p) ?? String(p)) : null), [key])
  const [mtf, setMtf] = useState<Record<string, number | null>>({}), replaying = useStore(s => s.replay.on)
  useEffect(() => {
    let off = false
    setMtf({})
    if (replaying) return
    const run = () => MTF.forEach((k, j) => setTimeout(() => { if (!off) fetchBars(sym, k, 300).then(b => { if (!off) setMtf(m => ({ ...m, [k]: b.length > 60 ? analyze(b, String)?.rating ?? NaN : NaN })) }, () => { if (!off) setMtf(m => ({ ...m, [k]: NaN })) }) }, j * 120))
    run()
    const t = setInterval(() => { if (!document.hidden) run() }, 60000)
    return () => { off = true; clearInterval(t) }
  }, [sym, replaying])
  const inds = useStore(s => activeCell(s).inds), has = (id: string) => inds.some(i => i.id === id)
  const toggle = (id: string) => { const i = inds.find(x => x.id === id); if (i) S.ind(i.uid, null); else S.addInd(id) }
  const f = (p: number) => r?.chart?.fmt(p) ?? px(p)
  // What the past of this chart says: signals of the last bars with their record, and how far the price usually moves.
  const daily = r?.cell.interval === '1D', [past, setPast] = useState<{ sym: string; bars: Bar[] } | null>(null)
  // The chart holds the newest bars only. How a signal did before needs all of them.
  useEffect(() => {
    if (!daily || !sym.startsWith('STOCK:') || isFormula(sym)) return
    let off = false
    allDays(sym).then(bars => { if (!off) setPast({ sym, bars }) }, () => {})
    return () => { off = true }
  }, [sym, daily])
  const done = !!r?.done, whole = daily && past?.sym === sym, next = useMemo(() => {
    const b = r?.raw ?? []
    if (b.length < 60) return null
    const c = ta.from(b, x => x.c), i = b.length - 1, w = pace(b, iv(r!.cell.interval).ms, c, done), old = whole ? past!.bars.filter(x => x.t < b[0].t) : [], all = old.length ? [...old, ...b] : b, hits = findRules(all), n = all.length - 1
    return {
      from: all[0].t, known: w.over(i, 20) > 0, steps: [1, 5, 20].map(h => ({ h, g: ahead(w, c[i], i, h), ok: held(c, w, h) })),
      sig: RULES.flatMap(u => { const at = hits[u.id], k = n - (at.at(-1) ?? -Infinity); return k < 5 ? [{ u, k, o: own(all, at), more: at.length > 1 }] : [] }).sort((x, y) => x.k - y.k),
    }
  }, [key, whole, done])
  // Today's figures would show the future during replay.
  const real = hourly() && !replaying && sym.startsWith('STOCK:'), { d: study } = useStudy(real, false), mark = real ? study?.marks.get(sym) : undefined, test = new Map(study?.m.trial.rules.map(x => [x.id, x]))
  const auto = [['auto_sr', 'Support and resistance'], ['auto_tl', 'Trendlines'], ['auto_patterns', 'Chart patterns'], ['auto_candles', 'Candlestick patterns'], ['auto_div', 'Divergences'], ['auto_smc', 'Market structure'], ['auto_fib', 'Fib retracement'], ['auto_range', 'Expected range'], ['auto_rules', 'Tested signals'], ['auto_signal', 'Signals that agree']].filter(([id]) => indicatorById.has(id))
  return <>
    <Head title="Auto analysis" />
    <div className="scroll pad">
      {!a ? <Empty title={r?.series?.status === 'error' ? 'No data to analyse' : 'Waiting for enough bars'}>This needs at least 60 bars on the active chart.</Empty> : <>
        <p className="lead">{label(sym)}, {iv(r!.cell.interval).label}</p>
        <Meter v={a.rating} title="Overall" /><Meter v={a.maRating} title="Moving averages" /><Meter v={a.oscRating} title="Oscillators" />
        {mark && <dl className="facts">{mark.k !== undefined && <><dt title="Rise over the last year against the other companies, recent months counting more">Strength, 1 to 99</dt><dd><Strength k={mark.k} /></dd></>}{mark.u !== null && <><dt title="Half of all days move less than this">Usual day</dt><dd>{(mark.u * TYPICAL).toFixed(1)}% up or down</dd></>}{mark.b !== undefined && <><dt title="How far it usually moves when the S&P 500 moves 1%">Against the S&P 500</dt><dd>{mark.b.toFixed(1)}×</dd></>}<dt>Below its one-year high</dt><dd>{Math.abs(mark.hi).toFixed(1)}%</dd></dl>}
        <h3>What the chart shows</h3>
        <ul className="notes">{a.notes.map((n, k) => <li key={k} className={tone(n.bias)}><i aria-hidden="true">{n.bias > 0 ? '▲' : n.bias < 0 ? '▼' : '•'}</i><span>{n.text}</span></li>)}</ul>
        {a.patterns.length > 0 && <><h3>Patterns</h3><table className="tb"><thead><tr><th>Pattern</th><th>Status</th><th className="r">Target</th></tr></thead><tbody>{a.patterns.slice(-5).reverse().map((p, k) => <tr key={k}><td><button type="button" className="lnk" onClick={() => r!.chart?.show(r!.raw[Math.max(0, p.i1 - 15)].t, r!.raw[Math.min(r!.raw.length - 1, p.i2 + 25)].t)}>{p.name}</button></td><td>{{ forming: 'Forming', confirmed: 'Confirmed', target: 'Target hit', failed: 'Failed' }[p.status]}</td><td className="r">{p.target ? f(p.target) : ''}</td></tr>)}</tbody></table></>}
        {a.levels.length > 0 && <><h3>Key levels</h3><table className="tb"><thead><tr><th>Price</th><th className="r">Touches</th><th className="r">Away</th><th /></tr></thead><tbody>{[...a.levels].sort((x, y) => y.p - x.p).map((l, k) => <tr key={k}><td className={l.p > a.price ? 'dn' : 'up'}>{f(l.p)}</td><td className="r">{l.touches}</td><td className="r mut">{pct((l.p / a.price - 1) * 100)}</td><td className="r"><IconBtn n="bell" size={14} label={`Alert at ${f(l.p)}`} onClick={() => S.set({ modal: { k: 'alert', preset: { symbols: [sym], name: `${label(sym)} level ${f(l.p)}`, conds: [{ k: 'cmp', a: { k: 'price', f: 'close' }, op: 'x', b: { k: 'num', v: +l.p.toPrecision(8) } }] } } })} /></td></tr>)}</tbody></table></>}
        {next && <>
          <h3>Signals of the last 5 bars</h3>
          {next.sig.length ? <ul className="sigs">{next.sig.map(({ u, k, o, more }) => { const t = daily && real ? test.get(u.id) : undefined; return <li key={u.id}><span className={u.dir > 0 ? 'up' : 'dn'} aria-label={u.dir > 0 ? 'Bullish' : 'Bearish'}>{u.dir > 0 ? '▲' : '▼'}</span><div><button type="button" className="lnk" title={u.text} onClick={() => (daily ? openSignal(sym, u.id) : S.addInd('auto_rules', { rule: u.id }))}>{u.name}</button> <small>{k ? `${k} ${k === 1 ? 'bar' : 'bars'} ago` : 'on the latest bar'}</small>{t && <small className={cx('blk', t.ok === 2 && 'on')}>All companies: {verdict(t).toLowerCase()} {since(t)}</small>}<small className="blk">This chart: {o.n ? `higher 20 bars later in ${o.up} of ${o.n} cases${o.n < 20 ? ', too few to judge' : ''}` : more ? 'the earlier cases are less than 20 bars old' : whole ? 'never before' : 'not before in the loaded bars'}</small></div></li> })}</ul> : <p className="note">None of the {RULES.length} tested signals.</p>}
          {next.sig.length > 0 && <p className="note">Counted since {new Date(next.from).toLocaleDateString(undefined, { timeZone: 'UTC', year: 'numeric', month: 'long', ...(daily ? {} : { day: 'numeric' }) })}.{next.sig.some(x => x.o.n) ? ` After any bar, the price was higher 20 bars later in ${Math.round(next.sig[0].o.any)}% of cases.` : ''}</p>}
          <h3>Expected range</h3>
          {next.known ? <><table className="tb"><thead><tr><th>After</th><th className="r">Lowest</th><th className="r">Highest</th><th className="r" title="How often past prices of this chart ended inside such a range. The aim is 80%.">Held</th></tr></thead><tbody>{next.steps.map(({ h, g, ok }) => <tr key={h}><td>{h} {h === 1 ? 'bar' : 'bars'}</td><td className="r">{f(g[0])}</td><td className="r">{f(g[3])}</td><td className="r mut">{ok.n >= 100 ? `${Math.round(ok.pct)}%` : 'n/a'}</td></tr>)}</tbody></table>
            <p className="note">The price should end between these two in about 8 of 10 cases, judged by how much it usually moves. {has('auto_range') ? '' : <button type="button" className="lnk" onClick={() => toggle('auto_range')}>Show it on the chart</button>}</p></> : <p className="note">{a.price > 0 ? 'This needs a longer history.' : 'This only works for prices above zero.'}</p>}
        </>}
      </>}
      <h3>Other timeframes</h3>
      {replaying ? <p className="note">Hidden during replay, because it would show the future.</p> : <table className="tb"><tbody>{MTF.map(k => { const v = mtf[k]; return <tr key={k}><td><button type="button" className="lnk" onClick={() => S.setInterval(k)}>{iv(k).label}</button></td><td className="w50"><div className="mini"><i style={v && Number.isFinite(v) ? { left: v < 0 ? `${50 + v * 50}%` : '50%', width: `${Math.abs(v) * 50}%`, background: v > 0 ? 'var(--up)' : 'var(--down)' } : { width: 0 }} /></div></td><td className={cx('r', v && Number.isFinite(v) ? tone(Math.abs(v) <= 0.1 ? 0 : v) : 'mut')}>{v === undefined ? '…' : ratingLabel(v ?? NaN)}</td></tr> })}</tbody></table>}
      <h3>Draw it on the chart</h3>
      <div className="autos">{auto.map(([id, t]) => <button type="button" key={id} className={cx('chip', has(id) && 'on')} aria-pressed={has(id)} onClick={() => toggle(id)}>{t}</button>)}</div>
      <p className="note">These are rules applied to past prices. They describe what happened and do not predict what comes next. Not financial advice.</p>
    </div>
  </>
}

/* ------------------------------------------------------------ alerts */

function Alerts() {
  const alerts = useStore(s => s.alerts), log = useStore(s => s.log), S = useStore.getState(), [tab, setTab] = useState<'on' | 'log'>('on'), [, tick] = useState(0)
  useEffect(() => { const t = setInterval(() => tick(x => x + 1), 2000); return () => clearInterval(t) }, [])
  return <>
    <Head title="Alerts"><IconBtn n="plus" size={17} label="New alert" onClick={() => S.set({ modal: { k: 'alert' } })} /></Head>
    <div className="pad0"><Seg label="Alerts view" value={tab} onChange={setTab} options={[{ v: 'on', label: `Alerts ${alerts.length || ''}` }, { v: 'log', label: `History ${log.length || ''}` }]} /></div>
    <div className="scroll">
      {tab === 'on' ? alerts.length ? alerts.map(a => { const st = alertState(a); return <div className={cx('al', !a.active && 'off')} key={a.id}>
        <button type="button" className="alb" onClick={() => S.set({ modal: { k: 'alert', alert: a } })}><b>{a.name}</b><span>{alertText(a.conds)}</span><small>{a.symbols.length > 1 ? `${a.symbols.length} symbols` : label(a.symbols[0])}, {iv(a.interval).label}. {!a.active ? (a.fired ? 'Triggered and stopped' : 'Paused') : st === 'live' ? 'Watching' : st === 'error' ? 'Source not available' : st === 'other' ? 'Watched by another tab' : st === 'paused' ? 'Not watching here. Keep this layout first' : 'Connecting'}{a.fired > 0 && a.active ? `, triggered ${a.fired}×` : ''}</small></button>
        <IconBtn n={a.active ? 'pause' : 'play'} size={15} label={a.active ? 'Pause' : 'Turn on'} onClick={() => S.set({ alerts: alerts.map(x => (x.id === a.id ? { ...x, active: !x.active, checked: {}, seen: {}, off: [], created: Date.now() } : x)) })} />
        <IconBtn n="trash" size={15} label={`Delete ${a.name}`} onClick={() => S.set({ alerts: alerts.filter(x => x.id !== a.id) })} />
      </div> }) : <Empty title="No alerts yet">Right-click a price on the chart, or use the plus button. There is no limit.</Empty>
      : log.length ? <>{log.map(e => <button type="button" className="lg" key={e.id} onClick={() => S.setSymbol(e.symbol)}><b>{label(e.symbol)}</b><span>{e.text}</span><small>{new Date(e.t).toLocaleString()}{e.missed ? ', while this page was closed' : ''}</small></button>)}<button type="button" className="btn small m" onClick={() => S.set({ log: [] })}>Clear history</button></> : <Empty title="Nothing has triggered yet" />}
    </div>
  </>
}

/* ------------------------------------------------------------ paper trading */

function Trade() {
  const a = useStore(s => s.account), sym = useStore(s => activeCell(s).symbol), S = useStore.getState(), r = useActive(400), replaying = useStore(s => s.replay.on)
  const q = useQuotes(useMemo(() => [...new Set(a.positions.map(p => p.symbol))], [a.positions]))
  void q
  const now = priceOf(sym) ?? NaN, [type, setType] = useState<'market' | 'limit' | 'stop'>('market'), [qty, setQty] = useState(0), [price, setPrice] = useState(0), [sl, setSl] = useState(0), [tp, setTp] = useState(0), [tab, setTab] = useState<'pos' | 'hist' | 'acc'>('pos')
  const eq = equity(a, priceOf), bp = buyingPower(a, priceOf), at = type === 'market' ? now : price || now, fmt = (p: number) => r?.chart?.fmt(p) ?? px(p)
  useEffect(() => { setQty(0); setPrice(0); setSl(0); setTp(0) }, [sym])
  const go = (side: 1 | -1) => {
    if (!(qty > 0) || !Number.isFinite(at)) { S.toast('Enter a quantity first.', 'error'); return }
    if (sl && (at - sl) * side <= 0) { S.toast(`A ${side === 1 ? 'buy' : 'sell'} needs its stop loss ${side === 1 ? 'below' : 'above'} the entry price.`, 'error'); return }
    if (tp && (tp - at) * side <= 0) { S.toast(`A ${side === 1 ? 'buy' : 'sell'} needs its take profit ${side === 1 ? 'above' : 'below'} the entry price.`, 'error'); return }
    if (type === 'limit' && (at - now) * side > 0 || type === 'stop' && (at - now) * side < 0) { S.toast(`At this price that would be a ${type === 'limit' ? 'stop' : 'limit'} order. Change the type or the price.`, 'error'); return }
    if (!allowed(a, sym, side, qty, at, priceOf)) { S.toast(`That needs ${money(qty * at)}. You have ${money(bp)} of buying power.`, 'error'); return }
    const br = { sl: sl || undefined, tp: tp || undefined }
    if (type === 'market') S.set({ account: fill(a, sym, side, qty, now, Date.now(), 'Market', br) })
    else S.set({ account: { ...a, orders: [...a.orders, { id: uid(), symbol: sym, side, qty, type, price: at, ...br, t: Date.now() }] } })
    S.toast(type === 'market' ? `Paper ${side === 1 ? 'buy' : 'sell'} of ${qty} ${label(sym)} at ${fmt(now)}` : 'Order placed.')
  }
  return <>
    <Head title="Paper trading" />
    <div className="scroll">
      <div className="acct"><div><small>Equity</small><b>{money(eq)}</b></div><div><small>Total result</small><b className={tone(eq - a.start)}>{pct((eq / a.start - 1) * 100)}</b></div><div><small>Buying power</small><b>{money(bp)}</b></div></div>
      {replaying ? <p className="note pad">Replay has its own buy and sell buttons below the chart. This account follows live prices.</p> : <div className="pad ticket">
        <div className="row"><b>{label(sym)}</b><span className="grow" /><span className="num">{Number.isFinite(now) ? fmt(now) : 'No price'}</span></div>
        <Seg label="Order type" value={type} onChange={t => { setType(t); if (t !== 'market' && !price) setPrice(+now.toPrecision(8)) }} options={[{ v: 'market', label: 'Market' }, { v: 'limit', label: 'Limit' }, { v: 'stop', label: 'Stop' }]} />
        {type !== 'market' && <Field label="Price"><Num value={price} min={0} onChange={setPrice} /></Field>}
        <Field label="Quantity"><Num value={qty} min={0} onChange={setQty} /></Field>
        <div className="quick">{[10, 25, 50, 100].map(p => <button type="button" key={p} className="btn small" onClick={() => setQty(Math.floor(((bp * p) / 100 / at / (1 + a.fee / 100)) * 1e6) / 1e6)}>{p}%</button>)}</div>
        <div className="two"><Field label="Stop loss"><Num value={sl} min={0} onChange={setSl} /></Field><Field label="Take profit"><Num value={tp} min={0} onChange={setTp} /></Field></div>
        <p className="note">{qty > 0 && Number.isFinite(at) ? `Value ${money(qty * at)}, fee ${money((qty * at * a.fee) / 100)}${sl ? `, risk ${money(Math.abs(at - sl) * qty)}` : ''}` : 'Zero means no stop or target.'}</p>
        <div className="bs"><button type="button" className="btn buy" onClick={() => go(1)}>Buy</button><button type="button" className="btn sell" onClick={() => go(-1)}>Sell</button></div>
      </div>}
      <div className="pad0"><Seg label="Account view" value={tab} onChange={setTab} options={[{ v: 'pos', label: `Open ${a.positions.length + a.orders.length || ''}` }, { v: 'hist', label: 'History' }, { v: 'acc', label: 'Account' }]} /></div>
      {tab === 'pos' && <>{a.positions.map(p => { const c = priceOf(p.symbol) ?? p.avg, u = p.qty * (c - p.avg); return <div className="al" key={p.symbol}><button type="button" className="alb" onClick={() => S.setSymbol(p.symbol)}><b>{label(p.symbol)} <span className={tone(p.qty)}>{p.qty > 0 ? 'Long' : 'Short'} {+Math.abs(p.qty).toPrecision(6)}</span></b><span>Entry {px(p.avg)}, now {px(c)}</span><small className={tone(u)}>{u >= 0 ? '+' : ''}{money(u)} ({pct(((c / p.avg - 1) * 100) * Math.sign(p.qty))})</small></button><button type="button" className="btn small" onClick={() => S.set({ account: fill(useStore.getState().account, p.symbol, p.qty > 0 ? -1 : 1, Math.abs(p.qty), c, Date.now(), 'Closed') })}>Close</button></div> })}
        {a.orders.map(o => <div className="al" key={o.id}><div className="alb"><b>{label(o.symbol)} <span className={tone(o.side)}>{o.side === 1 ? 'Buy' : 'Sell'} {o.type}</span></b><span>{+o.qty.toPrecision(6)} at {px(o.price)}</span><small>Waiting</small></div><button type="button" className="btn small" onClick={() => S.set({ account: { ...a, orders: a.orders.filter(x => x.id !== o.id) } })}>Cancel</button></div>)}
        {!a.positions.length && !a.orders.length && <Empty title="No open positions">Practise with live prices and no real money.</Empty>}</>}
      {tab === 'hist' && (a.fills.length ? <div className="pad"><table className="tb"><thead><tr><th>Trade</th><th className="r">Price</th><th className="r">Result</th></tr></thead><tbody>{a.fills.slice(0, 100).map(f => <tr key={f.id} title={`${new Date(f.t).toLocaleString()}, ${f.why}`}><td>{f.side === 1 ? 'Bought' : 'Sold'} {+f.qty.toPrecision(5)} {label(f.symbol)}<br /><small>{f.why}, {new Date(f.t).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</small></td><td className="r">{px(f.price)}</td><td className={cx('r', f.pnl !== null && tone(f.pnl))}>{f.pnl === null ? '' : money(f.pnl)}</td></tr>)}</tbody></table><button type="button" className="btn small" hidden={NOSAVE} onClick={() => download('paper-trades.csv', csv([['Time', 'Symbol', 'Side', 'Quantity', 'Price', 'Fee', 'Result', 'Reason'], ...a.fills.map(f => [new Date(f.t).toISOString(), f.symbol, f.side === 1 ? 'Buy' : 'Sell', f.qty, f.price, f.fee, f.pnl, f.why])]), 'text/csv')}>Download CSV</button></div> : <Empty title="No trades yet" />)}
      {tab === 'acc' && <AccountForm />}
    </div>
  </>
}
function AccountForm() {
  const a = useStore(s => s.account), S = useStore.getState(), [cap, setCap] = useState(a.start)
  return <div className="pad"><Field label="Fee per trade" hint="Percent of the trade value."><Num value={a.fee} min={0} max={5} onChange={fee => S.set({ account: { ...a, fee } })} /></Field><Field label="Leverage" hint="Multiplies buying power. Liquidation is not simulated."><Num value={a.leverage} min={1} max={100} onChange={leverage => S.set({ account: { ...a, leverage } })} /></Field><Field label="Starting balance"><Num value={cap} min={1} onChange={setCap} /></Field><button type="button" className="btn danger" onClick={() => S.set({ account: { ...newAccount(cap), fee: a.fee, leverage: a.leverage } })}>Start again with {money(cap)}</button></div>
}

/* ------------------------------------------------------------ objects */

function Objects() {
  const cell = useStore(activeCell), ds = useStore(s => layoutOf(s).drawings), sel = useStore(s => s.selected), S = useStore.getState(), list = ds.filter(d => d.symbol === cell.symbol)
  const move = (k: number, by: number) => S.cell(cell.id, c => { const a = [...c.inds], [m] = a.splice(k, 1); a.splice(k + by, 0, m); return { inds: a } })
  return <>
    <Head title="Objects" />
    <div className="scroll">
      <div className="grp">Indicators on this chart</div>
      {cell.inds.map((i, k) => <div className={cx('ob', i.hidden && 'off')} key={i.uid}><button type="button" onClick={() => S.set({ modal: { k: 'indicator', uid: i.uid } })}>{indicatorById.get(i.id)?.name ?? 'Missing script'}{i.tf && <small> {i.tf}</small>}</button><IconBtn n="up" size={14} label="Move up" disabled={!k} onClick={() => move(k, -1)} /><IconBtn n="down" size={14} label="Move down" disabled={k === cell.inds.length - 1} onClick={() => move(k, 1)} /><IconBtn n={i.hidden ? 'eyeoff' : 'eye'} size={14} label={i.hidden ? 'Show' : 'Hide'} onClick={() => S.ind(i.uid, { hidden: !i.hidden })} /><IconBtn n="trash" size={14} label="Remove" onClick={() => S.ind(i.uid, null)} /></div>)}
      {!cell.inds.length && <p className="note pad">No indicators.</p>}
      <div className="grp">Drawings on {label(cell.symbol)}</div>
      {list.map(d => <div className={cx('ob', d.hidden && 'off', d.id === sel && 'on')} key={d.id}><button type="button" onClick={() => S.set({ selected: d.id })} onDoubleClick={() => S.set({ modal: { k: 'drawing', id: d.id } })}><i className="mk" style={{ backgroundColor: d.style.color }} />{toolById.get(d.tool)?.name}{d.style.text && <small> {d.style.text.slice(0, 24)}</small>}</button><IconBtn n={d.locked ? 'lock' : 'unlock'} size={14} label={d.locked ? 'Unlock' : 'Lock'} onClick={() => S.draw({ ...d, locked: !d.locked })} /><IconBtn n={d.hidden ? 'eyeoff' : 'eye'} size={14} label={d.hidden ? 'Show' : 'Hide'} onClick={() => S.draw({ ...d, hidden: !d.hidden })} /><IconBtn n="trash" size={14} label="Delete" onClick={() => S.erase(d.id)} /></div>)}
      {!list.length && <p className="note pad">No drawings. Pick a tool on the left.</p>}
    </div>
  </>
}
