import { useEffect, useMemo, useRef, useState } from 'react'
import { DEFAULT_STYLE, toolById } from '../chart/drawings'
import { nameOf } from '../data/names'
import { available, isFormula, label, loose, parseFormula, shortFormula, PROVIDERS, searchSymbols, type SymbolInfo } from '../data/feed'
import { builtIn, hourly } from '../data/stocks'
import { defaults, INDICATORS, indicatorById } from '../engine/indicators'
import { ALL_INTERVALS, iv, parseInterval } from '../engine/intervals'
import type { IndicatorDef } from '../engine/types'
import { alertText, beep, canNotify, sendWebhook } from '../state/alerts'
import { priceOf } from '../state/engine'
import { runtimes } from '../state/runtime'
import { FORMULA, symbol as symbolOk } from '../state/clean'
import { scriptError } from '../state/scripts'
import { cleanLayout, activeCell, DEMO, GRIDS, layoutOf, newCell, newLayout, NOSAVE, replaceAll, restore, setGrid, uid, useStore, type Alert, type IndInst, type Layout, type Modal, type Persisted } from '../state/store'
import { decodeLayout, download, shareUrl } from '../state/share'
import { EXAMPLES, useAsk } from './Ask'
import { dated, endless } from '../engine/conditions'
import { sinceWords } from '../engine/since'
import { CondList, defCond } from './conds'
import { backup } from './Crash'
import { Icon } from './icons'
import { Color, cx, Dialog, Empty, Field, IconBtn, Num, ParamFields, Seg, Toggle, type SourceOpt } from './kit'

const close = () => useStore.setState({ modal: null })

export function Modals() {
  const m = useStore(s => s.modal)
  if (!m) return null
  switch (m.k) {
    case 'search': return <Search m={m} />
    case 'indicators': return <Indicators />
    case 'indicator': return <IndSettings uid={m.uid} />
    case 'alert': return <AlertEdit alert={m.alert} preset={m.preset} />
    case 'settings': return <SettingsDlg />
    case 'layouts': return <Layouts />
    case 'drawing': return <DrawingDlg id={m.id} />
    case 'goto': return <Goto />
    case 'share': return <Share />
    case 'help': return <Help />
    case 'interval': return <IntervalDlg seed={m.seed} />
  }
}

/* ------------------------------------------------------------ symbol search */

const COLORS = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#9887ef']
function Search({ m }: { m: Extract<NonNullable<Modal>, { k: 'search' }> }) {
  const [q, setQ] = useState(m.seed ?? ''), [src, setSrc] = useState(DEMO ? 'SIM' : 'STOCK'), [res, setRes] = useState<SymbolInfo[]>([]), [failed, setFailed] = useState<string[]>([]), [busy, setBusy] = useState(false), [hi, setHi] = useState(0), [made, setMade] = useState(''), enter = useRef(false)
  const recent = useStore(s => s.recent), S = useStore.getState(), ref = useRef<HTMLInputElement>(null), list = useRef<HTMLDivElement>(null)
  const typed = shortFormula(q, src || 'STOCK', id => !!nameOf(id)) ?? q, formula = isFormula(typed) ? parseFormula(typed) : null
  const direct = /^[A-Za-z]+:[^\s]+$/.test(q.trim()) && PROVIDERS.some(p => p.id === q.split(':')[0].trim().toUpperCase()) ? q.trim().toUpperCase() : null
  // A request in words takes the first place in the list.
  const req = useAsk(q, m.for === 'symbol' && !formula && !direct, src || 'STOCK'), off = req !== null ? 1 : 0, due = useRef(false)
  const act = () => { if (!req?.go) return; const go = req.go; close(); go() }
  useEffect(() => { if (due.current && req?.go && !req.note) { due.current = false; act() } else if (req) due.current = false }, [req])
  useEffect(() => { ref.current?.focus(); const n = ref.current?.value.length ?? 0; ref.current?.setSelectionRange(n, n) }, [])
  useEffect(() => {
    let off = false
    const text = q.includes(':') ? q.split(':').pop()! : q
    enter.current = false
    if (!text.trim() && src !== 'SIM') { setRes([]); setFailed([]); setBusy(false); setMade(`${src}|${q}`); return }
    // Not at once: an update from here for every key would reach React's limit of 50 nested updates on a slow device.
    const t = setTimeout(async () => {
      setBusy(true)
      // Tickers without a source make a formula once each of them is known.
      const from = src || 'STOCK', some = loose(q), parts = some.length < 9 ? some.filter(x => !nameOf(`${from}:${x}`)) : []
      await Promise.all(parts.map(x => searchSymbols(x, from).catch(() => null)))
      if (off) return
      const f = shortFormula(q, from, id => !!nameOf(id))
      if (f) { setRes([]); setFailed([]); setBusy(false); setMade(`${src}|${q}`); if (enter.current && symbolOk(f)) pickRef.current(f); return }
      searchSymbols(text.trim(), src || undefined).then(r => { if (off) return; setRes(r.results); setFailed(r.failed.map(f => f.error.message)); setHi(0); setBusy(false); setMade(`${src}|${q}`); if (enter.current && r.results[0]) pickRef.current(r.results[0].id) })
    }, 180)
    return () => { off = true; clearTimeout(t) }
  }, [q, src])
  const pick = (id: string) => {
    if (m.for === 'symbol') { S.setSymbol(id); if (S.view !== 'charts' && (S.view !== 'report' || isFormula(id))) S.set({ view: 'charts' }) }
    else if (m.for === 'watch') S.set({ lists: S.lists.map(l => (l.id === S.list && !l.symbols.includes(id) ? { ...l, symbols: [...l.symbols, id] } : l)) })
    else { const c = activeCell(S); if (id !== c.symbol && !c.compares.some(x => x.symbol === id)) S.cell(c.id, { compares: [...c.compares, { symbol: id, color: COLORS.find(x => !c.compares.some(y => y.color === x)) ?? COLORS[0] }], mode: 'pct' }) }
    if (m.for === 'watch') setQ('')
    else close()
  }
  const pickRef = useRef(pick)
  pickRef.current = pick
  const long = !!formula && !symbolOk(typed)
  const rows = formula || direct ? [] : res.length || q || src === 'SIM' ? res : recent.map(r => ({ id: r, name: nameOf(r) || 'Recent', kind: '', exchange: r.startsWith('SIM:') ? 'Practice' : '' }))
  const key = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const n = Math.max(0, Math.min(rows.length - 1 + off, hi + (e.key === 'ArrowDown' ? 1 : -1))); setHi(n); list.current?.children[n - off]?.scrollIntoView({ block: 'nearest' }) }
    // Without preventDefault the same key press would also click the button that gets focus back.
    if (e.key === 'Enter') { e.preventDefault(); if (long) return
      if (off && hi === 0) { if (req === undefined) due.current = true; else act(); return }
      // The list may still be the one for the text before. Then the first match is opened as soon as it arrives.
      if (!formula && !direct && made !== `${src}|${q}`) { enter.current = true; return }
      const id = formula ? typed.trim().toUpperCase() : direct ?? rows[hi - off]?.id; if (id) pick(id) }
  }
  return <Dialog title={m.for === 'compare' ? 'Compare with' : m.for === 'watch' ? 'Add to watchlist' : 'Search or ask'} onClose={close} width={600} className="search">
    <div className="sbox"><Icon n="search" /><input ref={ref} data-autofocus className="in" value={q} placeholder={m.for === 'symbol' ? 'Name, ticker, or what you want to do' : 'Name, ticker or formula'} aria-label={m.for === 'symbol' ? 'Search or ask' : 'Search symbols'} onChange={e => { setQ(e.target.value); setHi(0); due.current = false }} onKeyDown={key} autoComplete="off" spellCheck={false} />{busy && <span className="spin" />}</div>
    <div className="chips" role="group" aria-label="Source">{PROVIDERS.filter(p => !DEMO || p.id === 'SIM').map(p => <button type="button" key={p.id} className={cx(src === p.id && 'on')} aria-pressed={src === p.id} title={p.note} onClick={() => setSrc(p.id)}>{p.name}</button>)}</div>
    <p className="note">{PROVIDERS.find(p => p.id === src)!.note}.</p>
    {long && <p className="note warn">This formula is too long. It can have up to {FORMULA.symbols} symbols.</p>}
    {formula && !long && <button type="button" className="sres on" onClick={() => pick(typed.trim().toUpperCase())}><Icon n="fx" /><span><b>{label(typed.toUpperCase())}</b><small>Formula chart of {formula.syms.length} {formula.syms.length === 1 ? 'symbol' : 'symbols'}</small></span></button>}
    {direct && <button type="button" className="sres on" onClick={() => pick(direct)}><Icon n="candles" /><span><b>{label(direct)}</b><small>Open {direct}</small></span></button>}
    {req && <div className="askr"><button type="button" className={cx('sres', hi === 0 && 'on')} disabled={!req.go} onPointerMove={() => { if (hi) setHi(0) }} onClick={act}><Icon n="spark" /><span><b>{req.title}</b>{req.lines.map((l, k) => <small key={k}>{l}</small>)}</span>{req.go && <em>Enter</em>}</button>{req.note && <p className="note warn" role="status">{req.note}</p>}</div>}
    <div className="sl" ref={list} role="listbox" aria-label="Results">{rows.map((r, k) => <button type="button" role="option" aria-selected={k + off === hi} key={r.id} className={cx('sres', k + off === hi && 'on')} onPointerMove={() => { if (hi !== k + off) setHi(k + off) }} onClick={() => pick(r.id)}><span><b>{label(r.id)}</b><small>{r.name}</small></span><em>{r.kind}{r.kind && r.exchange ? ', ' : ''}{r.exchange}</em></button>)}</div>
    {!busy && made === `${src}|${q}` && !rows.length && !formula && !direct && !off && (q || src === 'SIM') && !failed.length && <Empty title={q.trim().split(/\s+/).length > 3 && m.for === 'symbol' ? 'This was not understood' : 'No match'}>{failed.length ? null : q.trim().split(/\s+/).length > 3 && m.for === 'symbol' ? 'No company is called that, and it is no request that this site knows. Try one of these: “stocks with RSI below 30”, “alert me when Apple hits 350”, “buy SPY on a golden cross”.' : hourly() && src === 'STOCK' ? 'This site collects the 500 largest US companies and the main funds and indices.' : 'Try fewer letters, or choose another source.'}</Empty>}
    {failed.length > 0 && <p className="note warn">{failed[0]}</p>}
    {!q && m.for === 'symbol' && <div className="exs"><h3>Or say what you want</h3>{EXAMPLES.map(x => <button type="button" key={x} className="sres" onClick={() => { setQ(x); setHi(0); ref.current?.focus() }}><Icon n="spark" size={15} /><span>{x}</span></button>)}</div>}
    {!q && !DEMO && <p className="note">Formulas work too: <code>STOCK:AAPL / STOCK:MSFT</code>. Put spaces around a minus sign.</p>}
  </Dialog>
}

/* ------------------------------------------------------------ indicator library */

const GROUPS = ['Favourites', 'Auto analysis', 'Moving averages', 'Trend', 'Momentum', 'Volatility', 'Volume', 'Levels & sessions', 'My scripts', 'Templates'] as const
function Indicators() {
  const [q, setQ] = useState(''), [g, setG] = useState<(typeof GROUPS)[number]>('Auto analysis'), [added, setAdded] = useState<Record<string, number>>({}), [name, setName] = useState('')
  const fav = useStore(s => s.favInds), scripts = useStore(s => s.scripts), templates = useStore(s => s.templates), S = useStore.getState()
  const t = q.trim().toLowerCase()
  const list = useMemo((): IndicatorDef[] => (t ? INDICATORS.filter(d => `${d.name} ${d.short} ${d.desc}`.toLowerCase().includes(t)).sort((a, b) => +!a.name.toLowerCase().startsWith(t) - +!b.name.toLowerCase().startsWith(t) || +!a.short.toLowerCase().startsWith(t) - +!b.short.toLowerCase().startsWith(t)) : g === 'Favourites' ? INDICATORS.filter(d => fav.includes(d.id)) : INDICATORS.filter(d => d.group === g)), [t, g, fav])
  const add = (id: string) => { S.addInd(id); setAdded(a => ({ ...a, [id]: (a[id] ?? 0) + 1 })) }
  const mine = scripts.filter(s => (t ? s.name.toLowerCase().includes(t) : g === 'My scripts'))
  const star = (id: string) => S.set({ favInds: fav.includes(id) ? fav.filter(x => x !== id) : [...fav, id] })
  return <Dialog title="Indicators" onClose={close} width={760} className="lib">
    <div className="sbox"><Icon n="search" /><input data-autofocus className="in" value={q} onChange={e => setQ(e.target.value)} placeholder={`Search ${INDICATORS.length} indicators`} aria-label="Search indicators" /></div>
    <div className="libb">
      <nav aria-label="Groups">{GROUPS.map(x => <button type="button" key={x} className={cx(!t && g === x && 'on')} aria-pressed={!t && g === x} onClick={() => { setG(x); setQ('') }}>{x}</button>)}</nav>
      <div className="libl">
        {g === 'Auto analysis' && !t && <p className="note">These read the chart for you: they find levels, patterns and structure, and redraw as new bars close.</p>}
        {(t || (g !== 'My scripts' && g !== 'Templates')) && list.map(d => <div className="lib1" key={d.id}>
          <button type="button" className="liba" onClick={() => add(d.id)}><b>{d.name}</b><small>{d.desc}</small></button>
          {added[d.id] && <span className="ok">Added{added[d.id] > 1 ? ` ×${added[d.id]}` : ''}</span>}
          <IconBtn n="star" size={16} on={fav.includes(d.id)} label={fav.includes(d.id) ? 'Remove from favourites' : 'Add to favourites'} onClick={() => star(d.id)} />
        </div>)}
        {mine.map(s => { const e = scriptError(s.id); return <div className="lib1" key={s.id}><button type="button" className="liba" disabled={!!e} onClick={() => add(`script:${s.id}`)}><b>{s.name}</b><small>{e ? `Has an error: ${e.msg}` : 'Your script'}</small></button>{added[`script:${s.id}`] && <span className="ok">Added</span>}<IconBtn n="edit" size={16} label="Edit script" onClick={() => S.set({ modal: null, dock: 'script', tester: { ...S.tester, scriptId: s.id } })} /></div> })}
        {g === 'Templates' && !t && <>
          <p className="note">A template saves every indicator on the active chart, with its settings.</p>
          <form className="row" onSubmit={e => { e.preventDefault(); if (!name.trim()) return; S.set({ templates: [...templates.filter(x => x.name !== name.trim()), { name: name.trim(), inds: activeCell(S).inds }] }); setName('') }}><input className="in" value={name} onChange={e => setName(e.target.value)} placeholder="Template name" aria-label="Template name" /><button className="btn primary" disabled={!name.trim()}>Save current</button></form>
          {templates.map(x => <div className="lib1" key={x.name}><button type="button" className="liba" onClick={() => { S.cell(activeCell(S).id, { inds: remap(x.inds), weights: {} }); close() }}><b>{x.name}</b><small>{x.inds.map(i => indicatorById.get(i.id)?.short ?? 'Script').join(', ') || 'No indicators'}</small></button><IconBtn n="trash" size={16} label={`Delete ${x.name}`} onClick={() => S.set({ templates: templates.filter(y => y !== x) })} /></div>)}
        </>}
        {((t && !list.length && !mine.length) || (g === 'Favourites' && !t && !list.length)) && <Empty title={t ? 'No indicator matches' : 'No favourites yet'}>{t ? 'You can write your own in the script editor.' : 'Use the star beside an indicator to keep it here.'}</Empty>}
      </div>
    </div>
  </Dialog>
}
/** Copy indicators with new ids, keeping links between them. */
export function remap(inds: IndInst[]): IndInst[] {
  const m = new Map(inds.map(i => [i.uid, uid()]))
  return inds.map(i => ({ ...i, uid: m.get(i.uid)!, pane: i.pane && (m.get(i.pane) ?? i.pane), params: Object.fromEntries(Object.entries(i.params).map(([k, v]) => { const p = typeof v === 'string' && v.startsWith('ind:') ? v.split(':') : null; return [k, p && m.has(p[1]) ? `ind:${m.get(p[1])}:${p.slice(2).join(':')}` : v] })) }))
}

function IndSettings({ uid: u }: { uid: string }) {
  const layouts = useStore(s => s.layouts), S = useStore.getState()
  const cell = layoutOf(S).cells.find(c => c.inds.some(i => i.uid === u)), i = cell?.inds.find(x => x.uid === u), d = i && indicatorById.get(i.id)
  const [tab, setTab] = useState<'inputs' | 'style'>('inputs')
  void layouts
  if (!cell || !i) return null
  if (!d) return <Dialog title="Indicator" onClose={close} foot={<button type="button" className="btn" onClick={() => { S.ind(u, null); close() }}>Remove</button>}><p>This script was deleted or does not run.</p></Dialog>
  const others = cell.inds.filter(x => x.uid !== u && indicatorById.has(x.id))
  const sources: SourceOpt[] = others.flatMap(x => { const q = indicatorById.get(x.id)!; return q.plots.filter(p => p.type !== 'none').map(p => ({ v: `ind:${x.uid}:${p.k}`, label: `${q.short}${q.plots.length > 1 ? `: ${p.label}` : ''}` })) })
  const higher = ALL_INTERVALS.flatMap(g => g.items).filter(k => iv(k).ms > iv(cell.interval).ms)
  return <Dialog title={d.name} onClose={close} width={440} foot={<><button type="button" className="btn danger" onClick={() => { S.ind(u, null); close() }}>Remove</button><span className="grow" /><button type="button" className="btn" onClick={() => S.ind(u, { params: defaults(d), style: {}, tf: undefined, wait: undefined, pane: undefined })}>Reset</button><button type="button" className="btn primary" onClick={close}>Done</button></>}>
    <p className="note">{d.desc}</p>
    <Seg label="Section" value={tab} onChange={setTab} options={[{ v: 'inputs', label: 'Inputs' }, { v: 'style', label: 'Style' }]} />
    {tab === 'inputs' ? <>
      <ParamFields defs={d.params} sources={sources} value={{ ...defaults(d), ...i.params }} onChange={params => S.ind(u, { params })} />
      {!d.viewDependent && !d.own && <div className="params">
        <Field label="Timeframe"><select className="in" value={i.tf ?? ''} onChange={e => S.ind(u, { tf: e.target.value || undefined })}><option value="">Same as chart</option>{higher.map(k => <option key={k} value={k}>{iv(k).label}</option>)}</select></Field>
        {i.tf && <Toggle on={i.wait ?? true} onChange={wait => S.ind(u, { wait })} hint="Off shows the unfinished bar, so past values can look better than they were.">Wait for the higher bar to close</Toggle>}
      </div>}
      {(d.signals?.length ?? 0) > 0 && <button type="button" className="btn" onClick={() => S.set({ modal: { k: 'alert', preset: { symbols: [cell.symbol], interval: cell.interval, name: `${d.short} on ${label(cell.symbol)}`, freq: 'close', conds: [{ k: 'signal', id: d.id, p: i.params, sig: d.signals![0].k }] } } })}><Icon n="bell" size={16} />Add alert on this indicator</button>}
    </> : <>
      <div className="params">{d.plots.filter(p => p.type !== 'none').map(p => { const st = i.style[p.k] ?? {}, set = (q: object) => S.ind(u, { style: { ...i.style, [p.k]: { ...st, ...q } } }); return <div className="plot" key={p.k}><Toggle on={!st.hidden} onChange={v => set({ hidden: !v })}>{p.label}</Toggle><Color label={`${p.label} colour`} value={st.color ?? p.color} onChange={color => set({ color })} /><Num label={`${p.label} width`} value={st.width ?? p.width ?? 1.5} min={0.5} max={8} step={0.5} onChange={width => set({ width })} /><select className="in" aria-label={`${p.label} type`} value={st.type ?? p.type ?? 'line'} onChange={e => set({ type: e.target.value })}>{['line', 'step', 'area', 'hist', 'columns', 'dots', 'cross'].map(x => <option key={x} value={x}>{{ line: 'Line', step: 'Steps', area: 'Area', hist: 'Histogram', columns: 'Columns', dots: 'Dots', cross: 'Crosses' }[x]}</option>)}</select></div> })}</div>
      {!d.plots.some(p => p.type !== 'none') && <p className="note">This indicator draws shapes and has no lines to style.</p>}
      <Field label="Show in"><select className="in" value={i.pane ?? (d.overlay ? 'main' : u)} onChange={e => S.ind(u, { pane: e.target.value })}><option value="main">Price pane</option><option value={u}>Its own pane</option>{others.filter(x => !(x.pane ?? (indicatorById.get(x.id)!.overlay ? 'main' : '')) || x.pane === x.uid).map(x => <option key={x.uid} value={x.uid}>With {indicatorById.get(x.id)!.short}</option>)}</select></Field>
    </>}
  </Dialog>
}

/* ------------------------------------------------------------ alerts */

function AlertEdit({ alert, preset }: { alert?: Alert; preset?: Partial<Alert> }) {
  const S = useStore.getState(), c = activeCell(S), px = priceOf(preset?.symbols?.[0] ?? alert?.symbols[0] ?? c.symbol) ?? 0
  const price = +px.toPrecision(6)
  const [a, setA] = useState<Alert>(() => alert ?? { id: uid(), name: `${label(c.symbol)} alert`, symbols: [c.symbol], interval: c.interval, conds: [defCond(price)], freq: 'once', active: true, created: Date.now(), expires: null, note: '', webhook: '', sound: true, checked: {}, fired: 0, lastFired: null, ...preset })
  const [perm, setPerm] = useState(() => (canNotify() ? Notification.permission : 'none')), [hook, setHook] = useState<string | null>(null), lists = useStore(s => s.lists)
  const set = (p: Partial<Alert>) => setA(q => ({ ...q, ...p }))
  const guest = useStore(q => q.guest), popped = useStore(q => q.popped)
  const scope = a.symbols.length === 1 ? 'one' : lists.find(l => l.symbols.join() === a.symbols.join())?.id ?? 'custom'
  const save = () => {
    // Changed conditions start fresh, so that old bars do not trigger them.
    const q = { ...a, active: true, created: Date.now(), checked: {}, seen: {}, done: {}, off: [] }
    S.set({ alerts: alert ? S.alerts.map(x => (x.id === a.id ? q : x)) : [q, ...S.alerts], modal: null, panel: innerWidth > 1000 ? 'alerts' : S.panel })
    S.toast('Alert is on. Keep this site open in a tab so that it can watch.')
  }
  return <Dialog title={alert ? 'Edit alert' : 'New alert'} onClose={close} width={620} foot={<>{guest && <span className="note warn">{popped ? 'Create alerts in the main window.' : 'Press “Keep this layout” first. Alerts only run in your own copy.'}</span>}<span className="grow" /><button type="button" className="btn" onClick={close}>Cancel</button><button type="button" className="btn primary" disabled={guest || !a.conds.length || !a.symbols.length} onClick={save}>{alert ? 'Save alert' : 'Create alert'}</button></>}>
    <div className="two">
      <Field label="Watch"><select className="in" value={scope} onChange={e => set({ symbols: e.target.value === 'one' ? [a.symbols[0] ?? c.symbol] : lists.find(l => l.id === e.target.value)?.symbols ?? a.symbols })}><option value="one">{label(a.symbols[0] ?? c.symbol)}</option>{scope === 'custom' && <option value="custom">{a.symbols.length} symbols</option>}{lists.map(l => <option key={l.id} value={l.id}>Every symbol in {l.name} ({l.symbols.length})</option>)}</select></Field>
      <Field label="Interval"><select className="in" value={a.interval} onChange={e => set({ interval: e.target.value })}>{[...new Set([a.interval, ...ALL_INTERVALS.flatMap(g => g.items).filter(k => available(a.symbols[0] ?? c.symbol, k))])].map(k => <option key={k} value={k}>{iv(k).label}</option>)}</select></Field>
    </div>
    <h3>When all of these are true</h3>
    <CondList value={a.conds} onChange={conds => set({ conds })} price={price} min={1} />
    {endless(a.conds) && <p className="note">An alert looks back over the newest 1,000 bars, not over all of history. An all-time high from before that is missed.</p>}
    {dated(a.conds).filter(f => Date.parse(f.split('/')[1]) + 864e5 < Date.now()).slice(0, 1).map(f => <p key={f} className="note warn">The change {sinceWords(f)} no longer moves, because that time is over. This alert has nothing to wait for.</p>)}
    <div className="two">
      <Field label="Trigger"><select className="in" value={a.freq} onChange={e => set({ freq: e.target.value as Alert['freq'] })}><option value="once">{a.symbols.length > 1 ? 'Once for each symbol' : 'Once, then stop'}</option><option value="bar">Up to once per bar</option><option value="close">When a bar closes</option></select></Field>
      <Field label="Stop after"><select className="in" value={a.expires ? 'x' : ''} onChange={e => set({ expires: e.target.value ? Date.now() + +e.target.value * 864e5 : null })}><option value="">Never</option>{a.expires && <option value="x">{new Date(a.expires).toLocaleDateString()}</option>}<option value="1">1 day</option><option value="7">7 days</option><option value="30">30 days</option></select></Field>
    </div>
    <Field label="Name"><input className="in" value={a.name} onChange={e => set({ name: e.target.value })} /></Field>
    <Field label="Message"><input className="in" value={a.note} placeholder={alertText(a.conds)} onChange={e => set({ note: e.target.value })} /></Field>
    <Toggle on={a.sound} onChange={sound => { set({ sound }); if (sound) beep() }}>Play a sound</Toggle>
    {perm === 'default' && <button type="button" className="btn" onClick={() => void Notification.requestPermission().then(setPerm)}><Icon n="bell" size={16} />Allow notifications</button>}
    {perm === 'denied' && <p className="note">Desktop notifications are blocked in this browser’s site settings. Alerts still show and sound on the page.</p>}
    {!DEMO && <Field label="Webhook" hint="Optional. Sends the message to your phone or chat through ntfy.sh, Discord or Slack."><span className="row"><input className="in" value={a.webhook} placeholder="https://ntfy.sh/your-private-topic" onChange={e => { set({ webhook: e.target.value.trim() }); setHook(null) }} /><button type="button" className="btn" disabled={!/^https?:\/\//.test(a.webhook)} onClick={() => void sendWebhook(a.webhook, 'Test message from TA Vision').then(e => setHook(e ?? 'Test sent.'))}>Test</button></span></Field>}
    {hook && <p className="note" role="status">{hook}</p>}
    <p className="note">Alerts run while this site is open in a tab, also in the background. If you close it, missed ones are reported when you return.</p>
    {hourly() && a.symbols.some(x => x.includes('STOCK:')) && <p className="note warn">Prices on this site arrive about once an hour, so an alert can come an hour or more after the price was reached. It does catch prices that were only touched in between.</p>}
    {perm === 'none' && <p className="note">This browser cannot show notifications outside the page. To be told elsewhere, use the webhook field.</p>}
  </Dialog>
}

/* ------------------------------------------------------------ settings */

const ZONES = ['UTC', 'America/New_York', 'America/Chicago', 'America/Los_Angeles', 'America/Sao_Paulo', 'Europe/London', 'Europe/Berlin', 'Europe/Istanbul', 'Africa/Johannesburg', 'Asia/Riyadh', 'Asia/Dubai', 'Asia/Karachi', 'Asia/Kolkata', 'Asia/Singapore', 'Asia/Hong_Kong', 'Asia/Tokyo', 'Australia/Sydney']
const PAIRS: [string, string, string][] = [['Teal and red', '#26a69a', '#ef5350'], ['Blue and orange, colour-blind safe', '#338ced', '#e76624'], ['Green and red', '#0aac23', '#eb6263'], ['Grey and violet', '#8b8d93', '#9887ef']]
function SettingsDlg() {
  const s = useStore(q => q.settings), popped = useStore(q => q.popped), S = useStore.getState(), set = S.setting, file = useRef<HTMLInputElement>(null), [wipe, setWipe] = useState(false)
  const [next, setNext] = useState<Persisted | null>(null), [asIs, setAsIs] = useState(false)
  const load = async (f?: File) => {
    if (!f) return
    const t = await f.text()
    let j: unknown = null
    try { j = JSON.parse(t) } catch { /* reported below */ }
    if (!j || typeof j !== 'object' || !('layouts' in j)) { S.toast('That file is not a TA Vision backup.', 'error'); return }
    setAsIs(false); setNext(restore(t))
  }
  const host = (u: string) => { try { return new URL(u).host } catch { return u } }
  // Addresses in a backup decide who receives this person's symbols and alert messages, so they are named before use.
  const hosts = next ? [...new Set([...(next.settings.proxy && next.settings.proxy !== s.proxy ? [host(next.settings.proxy)] : []), ...next.alerts.filter(a => a.webhook && !S.alerts.some(x => x.webhook === a.webhook)).map(a => host(a.webhook))])] : []
  const use = () => {
    if (!next) return
    const own = new Set(S.alerts.map(a => a.webhook))
    replaceAll({ ...next, settings: { ...next.settings, tdKey: next.settings.tdKey || s.tdKey, proxy: asIs ? next.settings.proxy : s.proxy }, alerts: asIs ? next.alerts : next.alerts.map(a => (a.webhook && !own.has(a.webhook) ? { ...a, webhook: '' } : a)) })
    S.toast('Backup restored.')
  }
  return <Dialog title="Settings" onClose={close} width={520} foot={<><span className="grow" /><button type="button" className="btn primary" onClick={close}>Done</button></>}>
    <h3>Appearance</h3>
    <Seg label="Theme" value={s.theme} onChange={theme => set({ theme })} options={[{ v: 'dark', label: 'Dark' }, { v: 'light', label: 'Light' }]} />
    <div className="pairs" role="group" aria-label="Candle colours">{PAIRS.map(([n, up, down]) => <button type="button" key={n} className={cx(s.up === up && s.down === down && 'on')} aria-pressed={s.up === up && s.down === down} onClick={() => set({ up, down })}><i style={{ background: up }} /><i style={{ background: down }} />{n}</button>)}</div>
    <div className="row"><span className="fl">Your own</span><Color label="Rising colour" value={s.up} onChange={up => set({ up })} /><Color label="Falling colour" value={s.down} onChange={down => set({ down })} /></div>
    <Field label="Time zone"><select className="in" value={s.tz} onChange={e => set({ tz: e.target.value })}><option value="local">This device</option>{ZONES.map(z => <option key={z} value={z}>{z.replace(/_/g, ' ')}</option>)}</select></Field>
    <Toggle on={s.grid} onChange={grid => set({ grid })}>Grid lines</Toggle>
    <Toggle on={s.countdown} onChange={countdown => set({ countdown })}>Countdown to bar close</Toggle>
    <Toggle on={s.events} onChange={events => set({ events })}>Dividends and splits on the chart</Toggle>
    <Toggle on={s.watermark} onChange={watermark => set({ watermark })}>Symbol watermark</Toggle>
    {!DEMO && <><h3>Market data</h3>
    <p className="note">{hourly() ? 'Prices come from Yahoo Finance and are collected about once an hour while the US market is open, for the 500 largest US companies and the main funds and indices.' : 'Stock prices come from Yahoo Finance. Web pages may not ask Yahoo directly, so the questions go through a small server.'}</p>
    <Field label="Stock connection" hint={hourly() ? 'Optional. With your own connection you get every stock worldwide, and prices that update by themselves. The README explains how to set one up.' : builtIn() ? 'Leave empty to use the one this site comes with.' : 'Leave empty if this site runs on the server in this project.'}><input className="in" type="url" value={s.proxy} placeholder="https://your-connection.workers.dev" onChange={e => set({ proxy: e.target.value.trim() })} /></Field>
    <Field label="Twelve Data key" hint="Optional second source, with your own free key from twelvedata.com. Then choose Twelve Data when you search for a stock. The key stays in this browser."><input className="in" type="password" autoComplete="off" value={s.tdKey} onChange={e => set({ tdKey: e.target.value.trim() })} /></Field></>}
    {!popped && <><h3>Your data</h3>
    <p className="note">{NOSAVE ? 'This demo may forget your changes. Everything stays in this browser.' : 'Everything is saved in this browser only. Keep a backup if it matters to you.'}</p>
    <div className="row wrap"><button type="button" className="btn" hidden={NOSAVE} onClick={backup}><Icon n="download" size={16} />Save backup</button><button type="button" className="btn" onClick={() => file.current?.click()}>Restore backup</button><input ref={file} type="file" accept="application/json,.json" hidden onChange={e => { void load(e.target.files?.[0]); e.target.value = '' }} />
      {next ? null : wipe ? <><button type="button" className="btn danger" onClick={() => { replaceAll(restore(null)); S.toast('Everything was reset.') }}>Yes, erase it all</button><button type="button" className="btn" onClick={() => setWipe(false)}>Keep it</button></> : <button type="button" className="btn danger" onClick={() => setWipe(true)}>Erase everything</button>}</div>
    {next && <div className="ask" role="alert" ref={box => box?.scrollIntoView({ block: 'nearest' })}>
      <p>This replaces everything you have saved here with {next.layouts.length} {next.layouts.length === 1 ? 'layout' : 'layouts'}, {next.lists.length} {next.lists.length === 1 ? 'watchlist' : 'watchlists'} and {next.alerts.length} {next.alerts.length === 1 ? 'alert' : 'alerts'} from the file.</p>
      {hosts.length > 0 && <Toggle on={asIs} onChange={setAsIs} hint="Turn this on only if you know them. They would receive the symbols you open or your alert messages.">Also use its addresses: {hosts.join(', ')}</Toggle>}
      <div className="row"><button type="button" className="btn danger" onClick={use}>Replace my data</button><button type="button" className="btn" onClick={() => setNext(null)}>Cancel</button></div>
    </div>}
    </>}
  </Dialog>
}

/* ------------------------------------------------------------ layouts */

function Layouts() {
  const layouts = useStore(s => s.layouts), cur = useStore(s => s.cur), S = useStore.getState(), file = useRef<HTMLInputElement>(null), [del, setDel] = useState('')
  const open = (l: Layout) => S.set({ cur: l.id, active: 0, selected: null, maxed: false, undo: [], redo: [], view: 'charts' })
  const add = (l: Layout) => { S.set({ layouts: [...useStore.getState().layouts, l] }); open(l) }
  const name = (id: string, v: string) => S.set({ layouts: layouts.map(l => (l.id === id ? { ...l, name: v } : l)) })
  const load = async (f?: File) => { if (!f) return; let l: Layout | null = null; try { l = cleanLayout(JSON.parse(await f.text())) } catch { /* reported below */ } if (l) add({ ...l, id: uid() }); else S.toast('That file is not a layout.', 'error') }
  return <Dialog title="Layouts" onClose={close} width={560} foot={<><button type="button" className="btn" onClick={() => file.current?.click()}>Import file</button><input ref={file} type="file" accept="application/json,.json" hidden onChange={e => { void load(e.target.files?.[0]); e.target.value = '' }} /><span className="grow" /><button type="button" className="btn primary" onClick={() => add(newLayout(`Layout ${layouts.length + 1}`, [newCell(activeCell(S).symbol, activeCell(S).interval)]))}>New layout</button></>}>
    <p className="note">A layout keeps its charts, indicators and drawings. Changes save as you make them, and you can have as many as you like.</p>
    <div className="lays">{layouts.map(l => <div key={l.id} className={cx('lay', l.id === cur && 'on')}>
      <GridIcon id={l.grid} />
      <input className="in bare" value={l.name} aria-label="Layout name" onChange={e => name(l.id, e.target.value)} />
      <small>{[...new Set(l.cells.map(c => label(c.symbol)))].slice(0, 3).join(', ')}</small>
      {l.id === cur ? <span className="ok">Open</span> : <button type="button" className="btn small" onClick={() => { open(l); close() }}>Open</button>}
      <IconBtn n="copy" size={16} label={`Duplicate ${l.name}`} onClick={() => add(copyLayout(l))} />
      <IconBtn n="download" size={16} label={`Save ${l.name} to a file`} onClick={() => download(`${l.name.replace(/[^\w-]+/g, '-')}.layout.json`, JSON.stringify(l, null, 1), 'application/json')} />
      {layouts.length > 1 && (del === l.id ? <button type="button" className="btn small danger" onClick={() => { const rest = layouts.filter(x => x.id !== l.id); S.set({ layouts: rest }); if (l.id === cur) open(rest[0]); setDel('') }}>Delete?</button> : <IconBtn n="trash" size={16} label={`Delete ${l.name}`} onClick={() => setDel(l.id)} />)}
    </div>)}</div>
  </Dialog>
}
function copyLayout(l: Layout): Layout {
  const ids = new Map(l.cells.map(c => [c.id, uid()]))
  return { ...l, id: uid(), name: `${l.name} copy`, cells: l.cells.map(c => ({ ...c, id: ids.get(c.id)!, weights: {}, inds: remap(c.inds) })), drawings: l.drawings.map(d => ({ ...d, id: uid(), cell: ids.get(d.cell) ?? d.cell })) }
}
export function GridIcon({ id, size = 22 }: { id: string; size?: number }) {
  const g = GRIDS.find(x => x.id === id)!
  return <span className="gi" style={{ width: size, height: size * 0.8, gridTemplateColumns: g.cols, gridTemplateRows: g.rows, gridTemplateAreas: g.areas }}>{Array.from({ length: g.n }, (_, k) => <i key={k} style={{ gridArea: g.areas ? 'abcde'[k] : undefined }} />)}</span>
}
export function GridPicker({ done }: { done: () => void }) {
  const l = useStore(layoutOf), S = useStore.getState()
  const sync = (k: keyof Layout['sync'], text: string) => <Toggle on={l.sync[k]} onChange={v => S.edit(q => ({ ...q, sync: { ...q.sync, [k]: v }, ...(v && k === 'symbol' ? { cells: q.cells.map(c => ({ ...c, symbol: activeCell(S).symbol })) } : v && k === 'interval' ? { cells: q.cells.map(c => ({ ...c, interval: activeCell(S).interval })) } : {}) }))}>{text}</Toggle>
  return <div className="gp"><div className="grids">{GRIDS.map(g => <button type="button" key={g.id} className={cx(l.grid === g.id && 'on')} aria-label={g.label} aria-pressed={l.grid === g.id} title={g.label} onClick={() => { setGrid(g.id); done() }}><GridIcon id={g.id} size={34} /></button>)}</div>
    <div className="grp">Keep in step</div>{sync('symbol', 'Symbol')}{sync('interval', 'Interval')}{sync('crosshair', 'Crosshair')}{sync('time', 'Time range')}{sync('drawings', 'Drawings')}</div>
}

/* ------------------------------------------------------------ small dialogs */

function DrawingDlg({ id }: { id: string }) {
  const d = useStore(s => layoutOf(s).drawings.find(x => x.id === id)), tz = useStore(s => s.settings.tz), S = useStore.getState()
  if (!d) return null
  const t = toolById.get(d.tool)!, st = d.style, set = (p: Partial<typeof st>) => S.draw({ ...d, style: { ...st, ...p } })
  const trade = d.tool === 'long' || d.tool === 'short', fib = d.tool.startsWith('fibret') || d.tool === 'fibext' || d.tool === 'fibchannel'
  void tz
  return <Dialog title={t.name} onClose={close} width={420} foot={<><button type="button" className="btn danger" onClick={() => { S.erase(id); close() }}>Delete</button><span className="grow" /><button type="button" className="btn primary" onClick={close}>Done</button></>}>
    <Field label="Text"><textarea className="in" rows={2} data-autofocus value={st.text ?? ''} placeholder={['text', 'callout'].includes(d.tool) ? 'Write a note' : 'Optional label'} onChange={e => set({ text: e.target.value })} /></Field>
    <div className="row wrap"><span className="fl">Colour</span><Color label="Colour" value={st.color} onChange={color => set({ color })} /><span className="fl">Width</span><Num label="Width" value={st.width} min={1} max={12} step={1} onChange={width => set({ width })} /><span className="fl">Text size</span><Num label="Text size" value={st.size ?? 12} min={8} max={48} step={1} onChange={size => set({ size })} /></div>
    <Seg label="Line style" value={String(st.dash)} onChange={v => set({ dash: +v as 0 | 1 | 2 })} options={[{ v: '0', label: 'Solid' }, { v: '1', label: 'Dashed' }, { v: '2', label: 'Dotted' }]} />
    <Toggle on={st.fill} onChange={fill => set({ fill })}>Fill</Toggle>
    {trade && <Field label="Quantity"><Num value={st.qty ?? 1} min={0} onChange={qty => set({ qty })} /></Field>}
    {fib && <Field label="Levels" hint="Ratios separated by commas."><Levels value={st.levels} onChange={levels => set({ levels })} /></Field>}
    <h3>Points</h3>
    <div className="pts">{d.pts.slice(0, 8).map((p, k) => <div className="row" key={k}><span className="fl">{k + 1}</span><Num label={`Point ${k + 1} price`} value={+p.p.toPrecision(10)} onChange={v => S.draw({ ...d, pts: d.pts.map((q, j) => (j === k ? { ...q, p: v } : q)) })} /><input className="in" type="datetime-local" aria-label={`Point ${k + 1} time in UTC`} value={new Date(p.t).toISOString().slice(0, 16)} onChange={e => { const v = Date.parse(`${e.target.value}Z`); if (v) S.draw({ ...d, pts: d.pts.map((q, j) => (j === k ? { ...q, t: v } : q)) }) }} /></div>)}</div>
    <p className="note">Times here are in UTC.</p>
    <Toggle on={!!d.locked} onChange={locked => S.draw({ ...d, locked })}>Lock in place</Toggle>
    <button type="button" className="btn small" onClick={() => S.draw({ ...d, style: { ...DEFAULT_STYLE, ...t.style, text: st.text } })}>Reset style</button>
  </Dialog>
}
function Levels({ value, onChange }: { value?: number[]; onChange: (v: number[] | undefined) => void }) {
  const [s, setS] = useState(value?.join(', ') ?? '')
  const p = s.split(',').map(x => x.trim()).filter(Boolean).map(Number), bad = p.some(x => !Number.isFinite(x))
  return <input className="in" aria-invalid={bad} value={s} placeholder="0, 0.236, 0.382, 0.5, 0.618, 0.786, 1" onChange={e => { setS(e.target.value); const q = e.target.value.split(',').map(x => x.trim()).filter(Boolean).map(Number); if (!q.some(x => !Number.isFinite(x))) onChange(q.length ? q : undefined) }} />
}
function Goto() {
  const S = useStore.getState(), r = runtimes.get(activeCell(S).id), [d, setD] = useState(() => new Date(r?.chart?.range[1] ?? Date.now()).toISOString().slice(0, 16)), [busy, setBusy] = useState(false)
  const go = async () => {
    const t = Date.parse(`${d}Z`)
    if (!t || !r?.series || !r.chart) return
    setBusy(true)
    await r.series.until(t - r.iv.ms * 50)
    const first = r.bars[0]?.t ?? t
    if (t < first) S.toast(`History starts on ${new Date(first).toISOString().slice(0, 10)}.`)
    requestAnimationFrame(() => r.chart?.goto(Math.max(t, first)))
    close()
  }
  return <Dialog title="Go to date" onClose={close} width={360} foot={<><span className="grow" /><button type="button" className="btn primary" disabled={busy || !d} onClick={() => void go()}>{busy ? 'Loading history' : 'Go'}</button></>}><Field label="Date and time (UTC)"><input className="in" type="datetime-local" data-autofocus value={d} onChange={e => setD(e.target.value)} /></Field></Dialog>
}
function Share() {
  const l = useStore(layoutOf), S = useStore.getState(), [done, setDone] = useState(false), url = useMemo(() => shareUrl(l), [l]), ref = useRef<HTMLTextAreaElement>(null), [code, setCode] = useState('')
  const copy = async () => { try { await navigator.clipboard.writeText(DEMO ? url.split('#s=')[1] : url); setDone(true) } catch { ref.current?.select(); S.toast('Copy the selected text with your keyboard.') } }
  const open = () => { const q = decodeLayout(code.trim().split('#s=').pop()!); if (!q) { S.toast('That is not a layout link.', 'error'); return } S.set({ layouts: [...S.layouts, q], cur: q.id, active: 0, modal: null, undo: [], redo: [] }) }
  return <Dialog title="Share this layout" onClose={close} width={500} foot={<><span className="grow" /><button type="button" className="btn primary" onClick={() => void copy()}>{done ? 'Copied' : DEMO ? 'Copy code' : 'Copy link'}</button></>}>
    <p className="note">The whole layout is inside the {DEMO ? 'code' : 'link'}: charts, indicators and drawings. Nothing is uploaded. Your scripts, alerts and paper trades are not included.</p>
    <textarea ref={ref} className="in mono" rows={4} readOnly value={DEMO ? url.split('#s=')[1] : url} aria-label="Layout link" onFocus={e => e.target.select()} />
    <Field label="Open a layout someone sent you"><span className="row"><input className="in" value={code} onChange={e => setCode(e.target.value)} placeholder="Paste a link or code" /><button type="button" className="btn" disabled={!code.trim()} onClick={open}>Open</button></span></Field>
  </Dialog>
}
function IntervalDlg({ seed }: { seed?: string }) {
  const [v, setV] = useState(seed ?? ''), p = parseInterval(v), S = useStore.getState()
  return <Dialog title="Change interval" onClose={close} width={340}><form onSubmit={e => { e.preventDefault(); if (p) { S.setInterval(p.key); close() } }}>
    <input className="in big" data-autofocus autoFocus value={v} aria-label="Interval" aria-invalid={!!v && !p} placeholder="5, 90m, 4h, 3D, 2W" onChange={e => setV(e.target.value)} />
    <p className="note" role="status">{p ? p.label : v ? 'Not an interval. Try 7m, 2h or D.' : 'A plain number means minutes. Use capital M for months.'}</p>
  </form></Dialog>
}
const KEYS: [string, string][] = [['Ctrl + K', 'Search, or say what you want'], ['Any letter', 'Find a symbol'], ['Any digit', 'Change interval'], ['/', 'Indicators'], ['← →', 'Move through time (Shift for faster)'], ['+ −', 'Zoom'], ['Home', 'Go to the latest bar'], ['Tab', 'Next chart'], ['Shift + F', 'Maximise the active chart'], ['Alt + T', 'Trend line'], ['Alt + H', 'Horizontal line'], ['Alt + V', 'Vertical line'], ['Alt + F', 'Fib retracement'], ['Alt + R', 'Rectangle'], ['Alt + A', 'New alert'], ['Alt + G', 'Go to date'], ['Alt + S', 'Save a picture'], ['Ctrl + Z', 'Undo'], ['Ctrl + Y', 'Redo'], ['Delete', 'Delete the selected drawing'], ['Esc', 'Cancel'], ['Space', 'Play or pause replay'], ['Shift + →', 'Next bar in replay']]
function Help() {
  return <Dialog title="Shortcuts" onClose={close} width={520}><dl className="keys">{KEYS.map(([k, v]) => <div key={k}><dt><kbd>{k}</kbd></dt><dd>{v}</dd></div>)}</dl>
    <p className="note">Hold Shift while drawing for straight lines. Drag the time or price axis to stretch it, and double-click it to reset. Right-click the chart for alerts and orders at a price.</p></Dialog>
}
