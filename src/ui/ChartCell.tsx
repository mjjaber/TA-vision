import { memo, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { Chart, fmtTime, type PaneBox, type PriceLine, type Theme } from '../chart/Chart'
import { DEFAULT_STYLE, toolById, type Drawing } from '../chart/drawings'
import { available, isFormula, label, providerOf } from '../data/feed'
import { indicatorById } from '../engine/indicators'
import { ALL_INTERVALS, iv } from '../engine/intervals'
import { sinceWords } from '../engine/since'
import { levelOf } from '../state/alerts'
import { startReplay } from '../state/engine'
import { allowed, buyingPower } from '../state/paper'
import { priceOf } from '../state/engine'
import { CellRuntime, lastDays, register, stretchOf, type IndResult } from '../state/runtime'
import { layoutOf, uid, useStore, type Cell, type Settings } from '../state/store'
import { useAge, useName } from './hooks'
import { Icon } from './icons'
import { big, Color, cx, Float, Group, IconBtn, Item, px, tone } from './kit'
import { download, csv } from '../state/share'

export const chartTheme = (s: Settings): Theme => s.theme === 'light'
  ? { bg: '#fbfbfa', grid: '#eceae6', line: '#dad8d3', text: '#23241f', muted: '#6f6e69', label: '#3a3b38', labelText: '#ffffff', up: s.up, down: s.down, accent: '#a67c00' }
  : { bg: '#131416', grid: '#1e1f22', line: '#2a2c30', text: '#e7e6e3', muted: '#94959a', label: '#3b3d42', labelText: '#f4f3f0', up: s.up, down: s.down, accent: '#e8c547' }

/** Crosshair and time range shared between charts. */
type Link = { from: string; t: number | null; range?: [number, number] }
const links = new Set<(m: Link) => void>()
const send = (m: Link) => links.forEach(f => f(m))
/** Ranges asked for before the data arrived. */
export const wanted = new Map<string, [from: number, to: number, /** or the last so many trading days */ days: number]>()
/** Last style used with each tool in this session. */
const lastStyle = new Map<string, Drawing['style']>()

const useTick = () => useReducer((x: number) => x + 1, 0)
const visibleFor = (d: Drawing, c: Cell, shared: boolean) => d.symbol === c.symbol && (d.cell === c.id || (shared && d.pane === 'main'))

export const ChartCell = memo(function ChartCell({ cell, index, many, area }: { cell: Cell; index: number; many: boolean; area?: string }) {
  const host = useRef<HTMLDivElement>(null), chart = useRef<Chart | null>(null), rt = useRef<CellRuntime | null>(null), cellRef = useRef(cell)
  cellRef.current = cell
  const inside = useRef(false), hover = useRef<{ i: number | null; subs: Set<() => void> }>({ i: null, subs: new Set() })
  const [panes, setPanes] = useState<{ list: PaneBox[]; axis: number }>({ list: [], axis: 60 })
  const [menu, setMenu] = useState<{ x: number; y: number; price: number; d: string | null } | null>(null)
  const [edge, setEdge] = useState(true), [auto, setAuto] = useState(true), [, bump] = useTick()
  const settings = useStore(s => s.settings), replay = useStore(s => s.replay), active = useStore(s => s.active === index), tool = useStore(s => s.tool), selected = useStore(s => s.selected)
  const drawings = useStore(s => layoutOf(s).drawings), shared = useStore(s => layoutOf(s).sync.drawings), alerts = useStore(s => s.alerts), account = useStore(s => s.account), maxed = useStore(s => s.maxed)

  useEffect(() => {
    const S = useStore.getState
    const r = (rt.current = new CellRuntime(cellRef.current, S()))
    const sync = () => layoutOf(S()).sync
    const c = (chart.current = new Chart(host.current!, {
      hover(h) {
        const i = h ? h.i : null
        if (i !== hover.current.i) { hover.current.i = i; hover.current.subs.forEach(f => f()) }
        inside.current = !!h
        if (sync().crosshair) send({ from: cellRef.current.id, t: h ? h.t : null })
      },
      view(a, b) {
        r.onView(a, b)
        setEdge(c.atEdge)
        if (inside.current && sync().time) send({ from: cellRef.current.id, t: null, range: c.range })
      },
      more() { void r.series?.more() },
      panes(list, axis) { setPanes(p => (p.axis === axis && JSON.stringify(p.list) === JSON.stringify(list) ? p : { list, axis })) },
      drawn(d) {
        const st = S()
        st.draw({ ...d, symbol: cellRef.current.symbol, cell: cellRef.current.id })
      },
      edited(d) { S().draw({ ...d, symbol: cellRef.current.symbol }) },
      select(id) { useStore.setState({ selected: id }) },
      context(x, y, price, d) { focus(); setMenu({ x, y, price, d }) },
      editText(d) { useStore.setState({ modal: { k: 'drawing', id: d.id } }) },
      lineMoved(id, price) { moveLine(id, price, c) },
      focus,
      weights(w) { S().cell(cellRef.current.id, { weights: w }, true) },
      toolDone() { const st = S(); if (!st.settings.stayInTool && st.tool) useStore.setState({ tool: null }) },
      scaleAuto: setAuto,
      pick(t) { focus(); startReplay(t) },
    }, chartTheme(S().settings)))
    function focus() { const k = layoutOf(S()).cells.findIndex(q => q.id === cellRef.current.id); if (k >= 0 && S().active !== k) useStore.setState({ active: k, selected: null }) }
    c.cell = cellRef.current.id
    r.attach(c)
    register(cellRef.current.id, r)
    const off = r.on(() => {
      bump()
      const w = wanted.get(cellRef.current.id)
      if (w && r.series?.status === 'ready' && r.bars.length) {
        wanted.delete(cellRef.current.id)
        void r.series.until(w[0], 20000).then(() => requestAnimationFrame(() => { 
          const b = r.bars, days = w[2] && !isFormula(cellRef.current.symbol) && providerOf(cellRef.current.symbol)?.session
          if (!b.length) return
          const p = days ? { from: lastDays(b, w[2]), to: w[1], near: undefined } : stretchOf(b, w[0], w[1], r.iv.ms)
          c.show(p.from, Math.min(p.to, b[b.length - 1].t) + r.iv.ms * 3, true)
          if (p.near) useStore.getState().toast(p.near === 'first' ? 'The prices begin after that time, so the first ones are shown.' : 'There was no trading in that time yet, so the latest prices before it are shown.')
        }))
      }
    })
    const hear = (m: Link) => {
      if (m.from === cellRef.current.id) return
      if (m.range) c.show(...m.range); else c.setGhost(m.t)
    }
    links.add(hear)
    return () => { links.delete(hear); off(); register(cellRef.current.id, null); r.destroy(); c.destroy(); chart.current = null }
  }, [])

  useEffect(() => { rt.current?.update(cell, { settings, replay }); if (chart.current) { chart.current.symbol = cell.symbol; chart.current.cell = cell.id } }, [cell, settings, replay])
  useEffect(() => {
    const c = chart.current!
    c.th = chartTheme(settings); c.tz = settings.tz; c.grid = settings.grid; c.countdown = settings.countdown; c.magnet = settings.magnet; c.hideDrawings = settings.hideDrawings
    c.watermark = settings.watermark ? `${label(cell.symbol)}, ${iv(cell.interval).label}` : ''
    c.draw(2)
  }, [settings, cell.symbol, cell.interval])
  useEffect(() => { const c = chart.current!; c.drawings = drawings.filter(d => visibleFor(d, cell, shared)).map(d => (shared && d.cell !== cell.id ? { ...d, pane: 'main' } : d)); c.draw(2) }, [drawings, shared, cell.symbol, cell.id])
  useEffect(() => { const c = chart.current!; c.selected = active ? selected : null; c.draw(2) }, [selected, active])
  useEffect(() => { const c = chart.current!; if (c.tool !== tool) { c.tool = tool; c.toolStyle = tool ? { ...toolById.get(tool)?.style, ...lastStyle.get(tool), text: undefined } : {}; c.draw(1) } host.current!.style.cursor = tool ? 'crosshair' : '' }, [tool])
  useEffect(() => { const c = chart.current!; c.picking = replay.picking; c.draw(1) }, [replay.picking])
  useEffect(() => { rt.current?.setMarks(replay.on && active ? replay.trades : []) }, [replay.trades, replay.on, active])
  const lines = useMemo((): PriceLine[] => {
    const out: PriceLine[] = []
    if (replay.on) { if (active && replay.pos) out.push({ id: 'replay', price: replay.avg, color: '#338ced', text: `${replay.pos > 0 ? 'Long' : 'Short'} ${Math.abs(replay.pos)}` }); return out }
    for (const a of alerts) { const L = levelOf(a); if (a.active && L && a.symbols.includes(cell.symbol) && !(a.freq === 'once' && a.off?.includes(cell.symbol))) out.push({ id: `alert:${a.id}`, price: L.v, color: '#d28e05', text: 'Alert', drag: true, dash: [2, 3] }) }
    for (const p of account.positions) if (p.symbol === cell.symbol) {
      out.push({ id: 'pos', price: p.avg, color: '#338ced', text: `${p.qty > 0 ? 'Long' : 'Short'} ${+Math.abs(p.qty).toPrecision(6)}` })
      if (p.sl !== undefined) out.push({ id: 'sl', price: p.sl, color: settings.down, text: 'Stop loss', drag: true })
      if (p.tp !== undefined) out.push({ id: 'tp', price: p.tp, color: settings.up, text: 'Take profit', drag: true })
    }
    for (const o of account.orders) if (o.symbol === cell.symbol) out.push({ id: `ord:${o.id}`, price: o.price, color: o.side === 1 ? settings.up : settings.down, text: `${o.side === 1 ? 'Buy' : 'Sell'} ${o.type} ${+o.qty.toPrecision(6)}`, drag: true })
    return out
  }, [alerts, account.positions, account.orders, cell.symbol, settings.up, settings.down, replay, active])
  useEffect(() => { const c = chart.current!; c.priceLines = lines; c.draw(1) }, [lines])

  const r = rt.current, s = r?.series, err = s?.status === 'error' ? s.error : null
  // An interval that this stock does not have: offer the next longer one that it has.
  const fits = err && !available(cell.symbol, cell.interval) ? ALL_INTERVALS.flatMap(g => g.items).find(k => iv(k).ms >= iv(cell.interval).ms && available(cell.symbol, k)) : undefined
  const sel = active && selected ? drawings.find(d => d.id === selected && visibleFor(d, cell, shared)) : null
  const S = useStore.getState()
  return (
    <section className={cx('cell', active && many && 'active')} style={{ gridArea: area }} aria-label={`Chart of ${label(cell.symbol)}, ${iv(cell.interval).label}`}>
      <div className="canvas" ref={host} onPointerLeave={() => { inside.current = false }} />
      {r && <Legend cell={cell} r={r} panes={panes.list} hover={hover.current} />}
      {r && <Tables r={r} axis={panes.axis} />}
      {many && <div className="cellbtns" style={{ right: panes.axis + 6 }}><IconBtn n={maxed ? 'min' : 'max'} size={14} label={maxed ? 'Show all charts' : 'Maximise this chart'} onClick={() => useStore.setState({ active: index, maxed: !maxed })} /></div>}
      {sel && <DrawBar d={sel} />}
      {s?.status === 'loading' && <div className="state" role="status"><span className="spin" />Loading {label(cell.symbol)}{isFormula(cell.symbol) ? '' : ` from ${providerOf(cell.symbol)?.name ?? 'the source'}`}</div>}
      {err && <div className="state err" role="alert"><b>{label(cell.symbol)} could not be loaded</b><p>{err.message}</p><div className="row">
        {fits && <button type="button" className="btn primary" onClick={() => S.setInterval(fits, cell.id)}>Use {iv(fits).label}</button>}
        {err.kind === 'setup' && <button type="button" className="btn primary" onClick={() => S.set({ modal: { k: 'settings' } })}>Open settings</button>}
        {!fits && <button type="button" className={cx('btn', err.kind !== 'setup' && 'primary')} onClick={() => s!.retry()}>Try again</button>}
        <button type="button" className="btn" onClick={() => S.set({ active: index, modal: { k: 'search', for: 'symbol' } })}>Pick another symbol</button>
        <button type="button" className="btn" onClick={() => S.setSymbol('SIM:QUARTZ', cell.id)}>Use simulated data</button>
      </div></div>}
      {s?.status === 'ready' && !r!.bars.length && <div className="state">Not enough history for this chart type here.</div>}
      {!edge && s?.status === 'ready' && <button type="button" className="latest" style={{ right: panes.axis + 10 }} onClick={() => chart.current?.reset()} aria-label="Go to the latest bar" title="Go to the latest bar"><Icon n="stepf" size={16} /></button>}
      <div className="scale" style={{ width: panes.axis }}>
        <button type="button" className={cx(auto && 'on')} aria-pressed={auto} title="Fit prices automatically" onClick={() => chart.current?.setAuto(!auto)}>A</button>
        <button type="button" className={cx(cell.mode === 'log' && 'on')} aria-pressed={cell.mode === 'log'} title="Logarithmic scale" onClick={() => S.cell(cell.id, { mode: cell.mode === 'log' ? 'linear' : 'log' })}>L</button>
        <button type="button" className={cx(cell.mode === 'pct' && 'on')} aria-pressed={cell.mode === 'pct'} title="Percent scale" onClick={() => S.cell(cell.id, { mode: cell.mode === 'pct' ? 'linear' : 'pct' })}>%</button>
        {(r?.pays || (cell.adj && !!r?.bare.length)) && cell.type !== 'footprint' && <button type="button" className={cx(cell.adj && 'on')} aria-pressed={!!cell.adj} aria-label="Adjust prices for dividends" title="Adjust for dividends: older prices are lowered by what was paid since, so that the chart shows the whole return. Alerts keep using the plain prices." onClick={() => S.cell(cell.id, { adj: !cell.adj })}>D</button>}
      </div>
      {menu && <Float at={() => menu} onClose={() => setMenu(null)}><CellMenu cell={cell} menu={menu} chart={chart.current!} r={r!} /></Float>}
    </section>
  )
})

function moveLine(id: string, price: number, c: Chart) {
  const s = useStore.getState(), p = +price.toFixed(c.dp), [k, v] = id.split(':'), symbol = c.symbol
  if (k === 'alert') s.set({ alerts: s.alerts.map(a => { const q = a.conds[0]; return a.id === v && q.k === 'cmp' ? { ...a, conds: [{ ...q, b: { k: 'num', v: p } }], checked: {}, seen: {}, done: {}, off: [], created: Date.now() } : a }) })
  else if (k === 'ord') s.set({ account: { ...s.account, orders: s.account.orders.map(o => (o.id === v ? { ...o, price: p } : o)) } })
  else if (k === 'sl' || k === 'tp') s.set({ account: { ...s.account, positions: s.account.positions.map(x => (x.symbol === symbol ? { ...x, [k]: p } : x)) } })
}

/* ------------------------------------------------------------ legend */

const val = (x: number | undefined, dp: number, main: boolean) => (x === undefined || Number.isNaN(x) ? 'n/a' : main ? x.toFixed(dp) : Math.abs(x) >= 1e4 ? big(x) : px(x, Math.abs(x) >= 100 ? 1 : Math.abs(x) < 0.01 && x !== 0 ? Math.min(8, 2 - Math.floor(Math.log10(Math.abs(x)))) : 2))

function Legend({ cell, r, panes, hover }: { cell: Cell; r: CellRuntime; panes: PaneBox[]; hover: { i: number | null; subs: Set<() => void> } }) {
  const [, tick] = useTick(), [pick, setPick] = useState<boolean | null>(null)
  useEffect(() => { hover.subs.add(tick); return () => { hover.subs.delete(tick) } }, [hover])
  const b = r.bars, n = b.length, i = hover.i !== null && hover.i >= 0 && hover.i < n ? hover.i : n - 1, q = b[i], dp = r.chart?.digits(q?.c ?? 1) ?? 2
  const prev = b[i - 1]?.c ?? q?.o, chg = q ? (q.c / prev - 1) * 100 : 0
  const S = useStore.getState(), live = r.series?.live, replaying = useStore(s => s.replay.on), name = useName(cell.symbol)
  const p = isFormula(cell.symbol) ? null : providerOf(cell.symbol), age = useAge(cell.symbol)
  const main = [...r.results.values()].filter(x => x.pane === 'main')
  // Keep the candles visible: in small charts, and when the list is long, it starts folded.
  const room = panes[0]?.h ?? 400, tiny = room < 170, shut = pick ?? (innerWidth < 700 || 48 + 20 * (main.length + cell.compares.length) > room * 0.55)
  return <>
    <div className="legend" style={{ maxHeight: room - 6 }}>
      <div className="sym">
        <button type="button" className="lsym" onClick={() => S.set({ active: layoutOf(S).cells.findIndex(c => c.id === cell.id), modal: { k: 'search', for: 'symbol' } })} title="Change symbol">{label(cell.symbol)}</button>
        <span className="liv">{iv(cell.interval).key}</span>
        {name && !tiny && <span className="lsrc lname1">{name}</span>}
        {cell.symbol.includes('SIM:') ? <span className="tag sim">Simulated</span> : replaying ? <span className="tag">Replay</span> : r.series?.status === 'ready' && <span className={cx('dot', live ? 'live' : 'off')} title={!live ? 'No answer from the source. Trying again.' : age ? `Collected about once an hour while the US market is open. Newest price: ${age}` : `Updating from ${p?.name ?? 'the sources'}. Some exchanges are delayed.`} />}
        {q && <span className="ohlc">{!tiny && <><i>O</i>{q.o.toFixed(dp)} <i>H</i>{q.h.toFixed(dp)} <i>L</i>{q.l.toFixed(dp)} </>}<i>C</i>{q.c.toFixed(dp)} <em className={tone(chg)}>{chg >= 0 ? '+' : '−'}{Math.abs(chg).toFixed(2)}%</em></span>}
        {r.adj && <span className="tag" title="Older prices are lowered by the dividends paid since. The newest price is the real one.">{tiny ? 'Adj.' : 'Dividend-adjusted'}</span>}
        {r.bare.map(b => <span key={b.symbol} className={cx('tag', b.failed && 'sim')} title={b.failed ? 'The dividends could not be loaded. Trying again.' : 'An index does not count the dividends of its companies. A fund that follows it, such as SPY, does.'}>{b.failed ? `No dividends of ${label(b.symbol)} yet` : `${label(b.symbol)} without dividends`}</span>)}
        {r.boxSize > 0 && <span className="lsrc">Box {px(r.boxSize)}</span>}
      </div>
      {!shut && cell.compares.map(c => { const e = r.compareState(c.symbol), k = r.chart?.compares.find(x => x.symbol === c.symbol)?.v[i]; return <div className="lrow" key={c.symbol}><i className="mk" style={{ backgroundColor: c.color }} /><span className="ln">{label(c.symbol)}</span><span className="lv">{e?.status === 'error' ? 'Not available' : val(k, 2, false)}</span><span className="la"><IconBtn n="x" size={14} label={`Remove ${label(c.symbol)}`} onClick={() => S.cell(cell.id, { compares: cell.compares.filter(x => x !== c) })} /></span></div> })}
      {!shut && main.map(x => <Row key={x.inst.uid} x={x} i={i} dp={dp} />)}
      {main.length + cell.compares.length > 0 && <button type="button" className="lshut" onClick={() => setPick(!shut)} aria-expanded={!shut} aria-label={shut ? 'Show indicator list' : 'Hide indicator list'}><Icon n={shut ? 'down' : 'up'} size={14} />{shut && main.length + cell.compares.length}</button>}
    </div>
    {panes.slice(1).map(pn => <div className="legend sub" key={pn.id} style={{ top: pn.top + 2 }}>{[...r.results.values()].filter(x => x.pane === pn.id).map(x => <Row key={x.inst.uid} x={x} i={i} dp={dp} />)}</div>)}
  </>
}
function Row({ x, i, dp }: { x: IndResult; i: number; dp: number }) {
  const S = useStore.getState(), d = x.def
  const args = d?.params.filter(p => p.type === 'int' || p.type === 'float' || p.type === 'date').slice(0, 4).map(p => { const v = x.inst.params[p.k] ?? p.def; return p.type === 'date' ? sinceWords(String(v)) : v }).join(' ')
  const pick = d?.id === 'auto_rules' && x.inst.params.rule !== 'all' ? d.params[0].options?.find(o => o.v === x.inst.params.rule)?.label : undefined
  const shown = x.inst.hidden ? [] : (x.out?.plots ?? []).map(p => ({ p, f: d?.plots.find(q => q.k === p.k) })).filter(q => q.f && q.f.type !== 'none' && !x.inst.style[q.p.k]?.hidden)
    // A plot with nothing at this bar is left out, unless the whole indicator is empty here.
    .filter((q, _, all) => !Number.isNaN(q.p.v[i]) || all.every(z => Number.isNaN(z.p.v[i]))).slice(0, 4)
  const open = () => S.set({ modal: { k: 'indicator', uid: x.inst.uid } })
  return <div className={cx('lrow', x.inst.hidden && 'hid')}>
    <button type="button" className="ln" onClick={open} title={`${d?.name ?? 'Indicator'} settings`}>{pick ?? d?.short ?? 'Missing script'} {args && <small>{args}</small>}{x.inst.tf && !d?.own && <small> {x.inst.tf}</small>}</button>
    {x.error ? <span className="lerr" title={x.error}>{x.error}</span> : shown.map(({ p, f }) => <span className="lv" key={p.k} title={f!.label}><i className="mk" style={{ backgroundColor: x.inst.style[p.k]?.color ?? p.colors?.[i] ?? f!.color }} />{d?.underlay ? big(p.v[i]) : val(p.v[i], dp, x.pane === 'main')}</span>)}
    <span className="la"><IconBtn n={x.inst.hidden ? 'eyeoff' : 'eye'} size={14} label={x.inst.hidden ? 'Show' : 'Hide'} onClick={() => S.ind(x.inst.uid, { hidden: !x.inst.hidden })} /><IconBtn n="gear" size={14} label="Settings" onClick={open} /><IconBtn n="trash" size={14} label="Remove" onClick={() => S.ind(x.inst.uid, null)} /></span>
  </div>
}
/** Tables drawn by indicators and scripts. */
function Tables({ r, axis }: { r: CellRuntime; axis: number }) {
  const ts = [...r.results.values()].filter(x => x.out?.table?.length && !x.inst.hidden)
  return ts.length ? <div className="itables" style={{ right: axis + 8 }}>{ts.map(x => <table key={x.inst.uid}><tbody>{x.out!.table!.map((row, a) => <tr key={a}>{row.map((c, b) => <td key={b} style={{ color: c.color, fontWeight: c.bold ? 600 : undefined }}>{c.text}</td>)}</tr>)}</tbody></table>)}</div> : null
}

/* ------------------------------------------------------------ selected drawing */

const LINES = new Set(['trend', 'ray', 'extended', 'hline', 'hray'])
export function alertFromDrawing(d: Drawing) {
  const [a, b] = d.pts, flat = d.tool === 'hline' || d.tool === 'hray'
  return { symbols: [d.symbol], name: `${label(d.symbol)} ${flat ? 'level' : 'trendline'}`, conds: [{ k: 'cmp' as const, a: { k: 'price' as const, f: 'close' }, op: 'x' as const, b: flat ? { k: 'num' as const, v: a.p } : { k: 'line' as const, t1: a.t, p1: a.p, t2: b.t, p2: b.p } }] }
}
function DrawBar({ d }: { d: Drawing }) {
  const S = useStore.getState(), set = (p: Partial<Drawing['style']>) => { const q = { ...d, style: { ...d.style, ...p } }; lastStyle.set(d.tool, q.style); S.draw(q) }
  return <div className="drawbar" role="toolbar" aria-label={`${toolById.get(d.tool)?.name} options`}>
    <Color label="Colour" value={d.style.color} onChange={color => set({ color })} />
    <button type="button" className="ib" title="Line width" aria-label={`Line width ${d.style.width}`} onClick={() => set({ width: d.style.width >= 4 ? 1 : d.style.width + 1 })}><i className="lw" style={{ height: d.style.width }} /></button>
    <button type="button" className="ib" title="Line style" aria-label="Line style" onClick={() => set({ dash: ((d.style.dash + 1) % 3) as 0 | 1 | 2 })}><svg width="18" height="18" aria-hidden="true"><line x1="1" x2="17" y1="9" y2="9" stroke="currentColor" strokeWidth="1.600" strokeDasharray={['', '4 3', '1.500 2.500'][d.style.dash]} /></svg></button>
    {LINES.has(d.tool) && <IconBtn n="bell" size={16} label="Alert when price crosses this line" onClick={() => S.set({ modal: { k: 'alert', preset: alertFromDrawing(d) } })} />}
    <IconBtn n="gear" size={16} label="Settings" onClick={() => S.set({ modal: { k: 'drawing', id: d.id } })} />
    <IconBtn n="copy" size={16} label="Duplicate" onClick={() => clone(d)} />
    <IconBtn n={d.locked ? 'lock' : 'unlock'} size={16} on={d.locked} label={d.locked ? 'Unlock' : 'Lock'} onClick={() => S.draw({ ...d, locked: !d.locked })} />
    <IconBtn n="trash" size={16} label="Delete" kbd="Del" onClick={() => S.erase(d.id)} />
  </div>
}
function clone(d: Drawing) { const q = { ...d, id: uid(), locked: false, pts: d.pts.map(p => ({ t: p.t, p: p.p * 1.004 })) }; useStore.getState().draw(q); useStore.setState({ selected: q.id }) }

/* ------------------------------------------------------------ right-click menu */

function CellMenu({ cell, menu, chart, r }: { cell: Cell; menu: { price: number; d: string | null }; chart: Chart; r: CellRuntime }) {
  const s = useStore.getState(), d = menu.d ? layoutOf(s).drawings.find(x => x.id === menu.d) : null
  if (d) return <>
    <Item icon="gear" onClick={() => s.set({ modal: { k: 'drawing', id: d.id } })}>Settings</Item>
    {LINES.has(d.tool) && <Item icon="bell" onClick={() => s.set({ modal: { k: 'alert', preset: alertFromDrawing(d) } })}>Add alert on this line</Item>}
    <Item icon="copy" onClick={() => clone(d)}>Duplicate</Item>
    <Item icon={d.locked ? 'unlock' : 'lock'} onClick={() => s.draw({ ...d, locked: !d.locked })}>{d.locked ? 'Unlock' : 'Lock'}</Item>
    <Item icon="eyeoff" onClick={() => s.draw({ ...d, hidden: true })}>Hide</Item>
    <Item icon="trash" danger kbd="Del" onClick={() => s.erase(d.id)}>Delete</Item>
  </>
  const price = +menu.price.toFixed(chart.dp), now = priceOf(cell.symbol) ?? price, t = s.account
  // A sensible starting size: a tenth of buying power.
  const qty = +((buyingPower(t, priceOf) * 0.1) / price).toPrecision(3)
  const order = (side: 1 | -1) => {
    if (!(qty > 0) || !allowed(t, cell.symbol, side, qty, price, priceOf)) { s.toast('The paper account has no buying power left.', 'error'); return }
    const type = side === 1 ? (price < now ? 'limit' : 'stop') : price > now ? 'limit' : 'stop'
    s.set({ account: { ...t, orders: [...t.orders, { id: uid(), symbol: cell.symbol, side, qty, type, price, t: Date.now() }] }, panel: 'trade' })
  }
  return <>
    <Item icon="bell" onClick={() => s.set({ modal: { k: 'alert', preset: { symbols: [cell.symbol], name: `${label(cell.symbol)} at ${price}`, conds: [{ k: 'cmp', a: { k: 'price', f: 'close' }, op: 'x', b: { k: 'num', v: price } }] } } })}>Add alert at {chart.fmt(price)}</Item>
    <Item icon="hline" onClick={() => s.draw({ id: uid(), tool: 'hline', pts: [{ t: r.bars.at(-1)?.t ?? Date.now(), p: price }], symbol: cell.symbol, cell: cell.id, pane: 'main', style: { ...DEFAULT_STYLE } })}>Draw line at {chart.fmt(price)}</Item>
    <Group>Paper trade {qty || ''}</Group>
    <Item icon="up" onClick={() => order(1)}>Buy {price < now ? 'limit' : 'stop'} at {chart.fmt(price)}</Item>
    <Item icon="down" onClick={() => order(-1)}>Sell {price > now ? 'limit' : 'stop'} at {chart.fmt(price)}</Item>
    <Group>Chart</Group>
    {!isFormula(cell.symbol) && <Item icon="list" onClick={() => s.set({ view: 'report' })}>Report on {label(cell.symbol)}</Item>}
    <Item icon="refresh" kbd="Home" onClick={() => chart.reset()}>Reset view</Item>
    {(r.pays || (cell.adj && r.bare.length > 0)) && cell.type !== 'footprint' && <Item icon="wallet" on={!!cell.adj} onClick={() => s.cell(cell.id, { adj: !cell.adj })}>Adjust for dividends</Item>}
    <Item icon="flip" on={cell.invert} onClick={() => s.cell(cell.id, { invert: !cell.invert })}>Invert scale</Item>
    <Item icon="copy" onClick={() => { void navigator.clipboard?.writeText(String(price)).catch(() => {}) }}>Copy price</Item>
    <Item icon="download" onClick={() => exportCsv(r)}>Download data as CSV</Item>
    <Item icon="eyeoff" onClick={() => s.edit(l => ({ ...l, drawings: l.drawings.map(x => ({ ...x, hidden: false })) }))}>Show hidden drawings</Item>
    <Item icon="trash" danger onClick={() => s.edit(l => ({ ...l, drawings: l.drawings.filter(x => x.symbol !== cell.symbol) }))}>Delete all drawings on {label(cell.symbol)}</Item>
  </>
}
/** Bars with every visible indicator value, one column each. */
export function tableOf(r: CellRuntime): { head: string[]; rows: (string | number)[][] } {
  const cols = [...r.results.values()].filter(x => x.def && x.out && !x.inst.hidden).flatMap(x => x.out!.plots.filter(p => x.def!.plots.some(q => q.k === p.k && q.type !== 'none')).map(p => ({ name: `${x.def!.short}${x.def!.plots.length > 1 ? ` ${x.def!.plots.find(q => q.k === p.k)!.label}` : ''}`, v: p.v })))
  return { head: ['Time', 'Open', 'High', 'Low', 'Close', 'Volume', ...cols.map(c => c.name)], rows: r.bars.map((b, i) => [new Date(b.t).toISOString(), b.o, b.h, b.l, b.c, b.v, ...cols.map(c => c.v[i] ?? NaN)]) }
}
export function exportCsv(r: CellRuntime) {
  const t = tableOf(r)
  download(`${label(r.cell.symbol).replace(/[^\w.-]+/g, '_')}-${r.cell.interval}${r.adj ? '-dividend-adjusted' : ''}.csv`, csv([t.head, ...t.rows]), 'text/csv')
}
export { fmtTime, indicatorById }
