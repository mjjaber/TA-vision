import { useEffect, useRef, useState } from 'react'
import type { ChartType } from '../chart/Chart'
import { TOOLS } from '../chart/drawings'
import { available, label } from '../data/feed'
import { indicatorById } from '../engine/indicators'
import { ALL_INTERVALS, iv } from '../engine/intervals'
import { replayTrade, startReplay, stepReplay, stopReplay } from '../state/engine'
import { runtimes } from '../state/runtime'
import { download, shareUrl } from '../state/share'
import { activeCell, DEMO, GRIDS, keepShared, layoutOf, save, useStore, type View } from '../state/store'
import { ChartCell, wanted } from './ChartCell'
import { GridIcon, GridPicker, Modals, remap } from './dialogs'
import { DockPanel, DOCKS } from './Dock'
import { useAge } from './hooks'
import { Icon, Logo } from './icons'
import { cx, Group, IconBtn, Item, Num, Pop, px, tone, useClose } from './kit'
import { MarketPage } from './Market'
import { PANELS, SidePanel } from './panels'
import { PortfolioPage } from './Portfolio'
import { ReportPage } from './Report'
import { Heatmap, Screener } from './Scan'

const TYPES: { v: ChartType; label: string; icon: string; g: string }[] = [
  { v: 'candles', label: 'Candles', icon: 'candles', g: 'Bars' }, { v: 'hollow', label: 'Hollow candles', icon: 'candles', g: 'Bars' }, { v: 'volcandles', label: 'Volume candles', icon: 'candles', g: 'Bars' }, { v: 'bars', label: 'Bars', icon: 'bars', g: 'Bars' }, { v: 'hlc', label: 'HLC area', icon: 'hlc', g: 'Bars' }, { v: 'highlow', label: 'High-low', icon: 'bars', g: 'Bars' }, { v: 'footprint', label: 'Volume footprint', icon: 'footprint', g: 'Bars' },
  { v: 'line', label: 'Line', icon: 'line', g: 'Lines' }, { v: 'step', label: 'Step line', icon: 'step', g: 'Lines' }, { v: 'area', label: 'Area', icon: 'area', g: 'Lines' }, { v: 'baseline', label: 'Baseline', icon: 'baseline', g: 'Lines' }, { v: 'columns', label: 'Columns', icon: 'columns', g: 'Lines' },
  { v: 'heikin', label: 'Heikin Ashi', icon: 'candles', g: 'Price-based' }, { v: 'renko', label: 'Renko', icon: 'renko', g: 'Price-based' }, { v: 'range', label: 'Range bars', icon: 'renko', g: 'Price-based' }, { v: 'linebreak', label: 'Line break', icon: 'linebreak', g: 'Price-based' }, { v: 'kagi', label: 'Kagi', icon: 'kagi', g: 'Price-based' }, { v: 'pnf', label: 'Point and figure', icon: 'pnf', g: 'Price-based' },
]
const AUTO = ['auto_sr', 'auto_tl', 'auto_patterns', 'auto_candles', 'auto_div', 'auto_smc', 'auto_fib', 'auto_avwap', 'auto_signal', 'auto_range', 'auto_rules', 'auto_rating', 'auto_regime']
const VIEWS: { v: View; label: string }[] = [{ v: 'charts', label: 'Charts' }, { v: 'report', label: 'Report' }, { v: 'portfolio', label: 'Portfolio' }, { v: 'market', label: 'Market' }, { v: 'screener', label: 'Screener' }, { v: 'heatmap', label: 'Heatmap' }]
const activeRt = () => runtimes.get(activeCell(useStore.getState()).id)

export async function picture() {
  const s = useStore.getState(), r = activeRt(), c = r?.chart
  if (!c || !r.bars.length) return
  const src = c.snapshot(), k = src.width / c.W, out = document.createElement('canvas'), H = 34 * k, b = r.bars[r.bars.length - 1]
  out.width = src.width; out.height = src.height + H
  const g = out.getContext('2d')!
  g.fillStyle = c.th.bg; g.fillRect(0, 0, out.width, out.height); g.drawImage(src, 0, H)
  g.fillStyle = c.th.text; g.font = `600 ${14 * k}px 'IBM Plex Sans', sans-serif`; g.textBaseline = 'middle'
  const t = `${label(r.cell.symbol)}, ${r.iv.label}`
  g.fillText(t, 12 * k, H / 2)
  const w = g.measureText(t).width
  g.fillStyle = c.th.muted; g.font = `${12 * k}px 'IBM Plex Sans', sans-serif`
  g.fillText(`${c.fmt(b.c)}   ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC${r.cell.symbol.includes('SIM:') ? '   Simulated data' : ''}`, 24 * k + w, H / 2)
  out.toBlob(x => { if (x && download(`${label(r.cell.symbol).replace(/[^\w.-]+/g, '_')}-${r.cell.interval}.png`, x)) s.toast('Picture saved.') })
}
function popOut() {
  const s = useStore.getState(), c = activeCell(s), l = layoutOf(s)
  save()
  const id = `${c.id}p`, w = window.open(shareUrl({ ...l, name: label(c.symbol), grid: '1', cells: [{ ...c, id, inds: remap(c.inds), weights: {} }], drawings: l.drawings.filter(d => d.symbol === c.symbol && (l.sync.drawings || d.cell === c.id)).map(d => ({ ...d, cell: id, pane: 'main' })) }).replace('#s=', '#w='), '_blank', 'popup,width=1000,height=680')
  if (!w) s.toast('The browser blocked the new window. Allow pop-ups for this page.', 'error')
}

/* ------------------------------------------------------------ top bar */

function Top() {
  const view = useStore(s => s.view), cell = useStore(activeCell), l = useStore(layoutOf), favs = useStore(s => s.favIvs), undo = useStore(s => s.undo.length), redo = useStore(s => s.redo.length), replay = useStore(s => s.replay), layouts = useStore(s => s.layouts), guest = useStore(s => s.guest), S = useStore.getState()
  const type = TYPES.find(t => t.v === cell.type)!, autos = cell.inds.filter(i => AUTO.includes(i.id)).length, chart = view === 'charts'
  const tabs = useRef<HTMLElement>(null)
  // On a phone not all tabs fit, so the open one comes into view.
  useEffect(() => { const n = tabs.current, e = n?.querySelector<HTMLElement>('.on'); if (n && e) n.scrollTo({ left: e.offsetLeft - n.offsetLeft - (n.clientWidth - e.offsetWidth) / 2 }) }, [view])
  const fits = favs.filter(k => available(cell.symbol, k)), shown = fits.includes(cell.interval) ? fits : [...fits, cell.interval]
  return <header className="top">
    <div className="brand"><Logo /><span>TA Vision</span></div>
    <nav className="tabs" ref={tabs} aria-label="Views">{VIEWS.map(v => <button type="button" key={v.v} className={cx(view === v.v && 'on')} aria-current={view === v.v ? 'page' : undefined} onClick={() => S.set({ view: v.v })}>{v.label}</button>)}</nav>
    {chart && <div className="tools">
      <button type="button" className="btn sym1" onClick={() => S.set({ modal: { k: 'search', for: 'symbol' } })} title="Change symbol, or say what you want (Ctrl + K)"><Icon n="search" size={15} />{label(cell.symbol)}</button>
      <IconBtn n="compare" label="Compare symbols" onClick={() => S.set({ modal: { k: 'search', for: 'compare' } })} />
      <span className="sep" />
      <div className="ivs" role="group" aria-label="Interval">{shown.map(k => <button type="button" key={k} className={cx(k === cell.interval && 'on')} aria-pressed={k === cell.interval} title={iv(k).label} onClick={() => S.setInterval(k)}>{k}</button>)}</div>
      <Pop label="All intervals" className="ib" trigger={<><span className="iv1">{cell.interval}</span><Icon n="down" size={15} /></>} width={230}><Intervals /></Pop>
      <span className="sep" />
      <Pop label={`Chart type: ${type.label}`} className="ib" trigger={<Icon n={type.icon} />}>{['Bars', 'Lines', 'Price-based'].map(g => <div key={g}><Group>{g}</Group>{TYPES.filter(t => t.g === g).map(t => <Item key={t.v} icon={t.icon} on={t.v === cell.type} onClick={() => S.cell(cell.id, { type: t.v })}>{t.label}</Item>)}</div>)}{['renko', 'range', 'kagi', 'pnf'].includes(cell.type) && <><Group>Box size, as a multiple of ATR</Group><div className="pad0"><Num label="Box size" value={cell.box} min={0.1} max={20} step={0.1} onChange={box => S.cell(cell.id, { box })} /></div></>}</Pop>
      <button type="button" className="btn ghost" onClick={() => S.set({ modal: { k: 'indicators' } })} title="Indicators (/)"><Icon n="fx" /><span className="lbl">Indicators</span></button>
      <Pop label="Automatic analysis" className={cx('btn ghost', autos > 0 && 'lit')} trigger={<><Icon n="spark" /><span className="lbl">Auto</span>{autos > 0 && <span className="cnt">{autos}</span>}</>} width={290} cls="pad0y"><AutoMenu /></Pop>
      <span className="sep" />
      <Pop label="Chart grid" className="ib" trigger={<GridIcon id={l.grid} />} width={264} cls="pad"><GridDone /></Pop>
      <Pop label="Layouts" className="btn ghost lname" trigger={<><span>{l.name}</span><Icon n="down" size={14} /></>}>{layouts.slice(0, 14).map(x => <Item key={x.id} on={x.id === l.id} onClick={() => S.set({ cur: x.id, active: 0, selected: null, maxed: false, undo: [], redo: [] })}>{x.name}</Item>)}<Group>More</Group><Item icon="gear" onClick={() => S.set({ modal: { k: 'layouts' } })}>Manage layouts</Item></Pop>
      <span className="sep" />
      <IconBtn n="bell" label="New alert" kbd="Alt + A" onClick={() => S.set({ modal: { k: 'alert' } })} />
      <IconBtn n="replay" label={replay.on ? 'Leave replay' : 'Bar replay'} on={replay.on || replay.picking} onClick={() => { if (replay.on || replay.picking) stopReplay(); else S.set({ replay: { ...replay, picking: true } }) }} />
      <IconBtn n="undo" label="Undo" kbd="Ctrl + Z" disabled={!undo} onClick={() => S.step('undo')} /><IconBtn n="redo" label="Redo" kbd="Ctrl + Y" disabled={!redo} onClick={() => S.step('redo')} />
    </div>}
    {!chart && <button type="button" className="btn askb" title="Search or ask (Ctrl + K)" onClick={() => S.set({ modal: { k: 'search', for: 'symbol' } })}><Icon n="search" size={15} /><span className="lbl">Search or ask</span></button>}
    <span className="grow" />
    <div className="tend">
      {guest && <button type="button" className="btn primary" onClick={() => { keepShared(); S.toast('Layout added to yours.') }}>Keep this layout</button>}
      {chart && <><IconBtn n="camera" label="Save a picture" kbd="Alt + S" onClick={() => void picture()} className="hide-s" />{!DEMO && <IconBtn n="popout" label="Open this chart in its own window" onClick={popOut} className="hide-s" />}<IconBtn n="share" label="Share layout" onClick={() => S.set({ modal: { k: 'share' } })} className="hide-s" /></>}
      <IconBtn n="help" label="Shortcuts" onClick={() => S.set({ modal: { k: 'help' } })} className="hide-s" /><Pop label="More" className="ib only-s" align="right" trigger={<Icon n="more" />} width={230}>{chart && <><Item icon="camera" onClick={() => void picture()}>Save a picture</Item>{!DEMO && <Item icon="popout" onClick={popOut}>Open in its own window</Item>}<Item icon="share" onClick={() => S.set({ modal: { k: 'share' } })}>Share layout</Item></>}<Item icon="help" onClick={() => S.set({ modal: { k: 'help' } })}>Shortcuts</Item></Pop><IconBtn n="gear" label="Settings" onClick={() => S.set({ modal: { k: 'settings' } })} />
    </div>
  </header>
}
function GridDone() { const close = useClose(); return <GridPicker done={close} /> }
function Intervals() {
  const favs = useStore(s => s.favIvs), cur = useStore(s => activeCell(s).interval), S = useStore.getState()
  const sym = useStore(s => activeCell(s).symbol), groups = ALL_INTERVALS.map(g => ({ ...g, items: g.items.filter(k => available(sym, k)) })).filter(g => g.items.length)
  return <>{groups.map(g => <div key={g.group}><Group>{g.group}</Group>{g.items.map(k => <div className="favi" key={k}><Item on={k === cur} onClick={() => S.setInterval(k)}>{iv(k).label}</Item><IconBtn n="star" size={14} on={favs.includes(k)} label={favs.includes(k) ? 'Hide from the bar' : 'Show in the bar'} onClick={() => S.set({ favIvs: favs.includes(k) ? favs.filter(x => x !== k) : [...favs, k].sort((a, b) => iv(a).ms - iv(b).ms) })} /></div>)}</div>)}<Group>Other</Group><Item icon="edit" onClick={() => S.set({ modal: { k: 'interval' } })}>Type any interval</Item></>
}
/** One switch per automatic study on the active chart. */
function AutoMenu() {
  const c = useStore(activeCell), S = useStore.getState(), has = (id: string) => c.inds.find(i => i.id === id)
  const full = ['auto_sr', 'auto_tl', 'auto_patterns', 'auto_signal'], all = full.every(has)
  return <div className="auto">
    <p className="note">Let the chart analyse itself. Each study updates as bars close.</p>
    {AUTO.filter(id => indicatorById.has(id)).map(id => { const d = indicatorById.get(id)!, i = has(id); return <label className="tgl" key={id} title={d.desc}><input type="checkbox" role="switch" checked={!!i} onChange={() => (i ? S.ind(i.uid, null) : S.addInd(id))} /><span className="sw" /><span>{d.name}</span></label> })}
    <div className="row"><button type="button" className="btn small" onClick={() => { if (all) S.cell(c.id, q => ({ inds: q.inds.filter(i => !AUTO.includes(i.id)) })); else full.forEach(id => { if (!has(id)) S.addInd(id) }) }}>{all ? 'Turn all off' : 'Turn on the main four'}</button><button type="button" className="btn small" onClick={() => S.set({ panel: 'analysis' })}>Read the summary</button></div>
  </div>
}

/* ------------------------------------------------------------ drawing tools */

const GROUPS = [...new Set(TOOLS.map(t => t.group))]
function Tools() {
  const tool = useStore(s => s.tool), fav = useStore(s => s.toolFav), set = useStore(s => s.settings), n = useStore(s => layoutOf(s).drawings.length), S = useStore.getState(), [open, setOpen] = useState(false)
  const pick = (g: string, id: string) => { S.set({ tool: tool === id ? null : id, toolFav: { ...fav, [g]: id }, selected: null }); setOpen(false) }
  return <><button type="button" className={cx('fab', tool && 'on')} aria-label="Drawing tools" aria-expanded={open} onClick={() => { if (tool) S.set({ tool: null }); else setOpen(!open) }}><Icon n={tool ? 'x' : 'edit'} size={20} /></button>
    <div className={cx('toolbar', open && 'open')} role="toolbar" aria-label="Drawing tools" aria-orientation="vertical">
      <IconBtn n="cursor" label="Pointer" kbd="Esc" on={!tool} onClick={() => { S.set({ tool: null }); setOpen(false) }} />
      {GROUPS.map(g => { const ts = TOOLS.filter(t => t.group === g), cur = ts.find(t => t.id === tool) ?? ts.find(t => t.id === fav[g]) ?? ts[0]; return <div className="tg" key={g}><IconBtn n={cur.id} label={cur.name} on={tool === cur.id} onClick={() => pick(g, cur.id)} /><Pop label={`More ${g.toLowerCase()} tools`} className="tmore" trigger={<Icon n="right" size={10} />}><Group>{g}</Group>{ts.map(t => <Item key={t.id} icon={t.id} on={tool === t.id} onClick={() => pick(g, t.id)}>{t.name}</Item>)}</Pop></div> })}
      <span className="sep h" />
      <IconBtn n="magnet" label="Snap to prices" on={set.magnet} onClick={() => S.setting({ magnet: !set.magnet })} />
      <IconBtn n="repeat" label="Keep the tool after drawing" on={set.stayInTool} onClick={() => S.setting({ stayInTool: !set.stayInTool })} />
      <IconBtn n={set.hideDrawings ? 'eyeoff' : 'eye'} label={set.hideDrawings ? 'Show drawings' : 'Hide drawings'} on={set.hideDrawings} onClick={() => S.setting({ hideDrawings: !set.hideDrawings })} />
      <Pop label="Delete" className="ib" disabled={!n && !activeCell(S).inds.length} trigger={<Icon n="trash" />}><Clear /></Pop>
    </div></>
}
function Clear() {
  const c = activeCell(useStore.getState()), S = useStore.getState(), n = layoutOf(S).drawings.filter(d => d.symbol === c.symbol).length
  return <><Item icon="trash" disabled={!n} onClick={() => S.edit(l => ({ ...l, drawings: l.drawings.filter(d => d.symbol !== c.symbol) }))}>{n} {n === 1 ? 'drawing' : 'drawings'} on {label(c.symbol)}</Item><Item icon="trash" disabled={!c.inds.length} onClick={() => S.cell(c.id, { inds: [] })}>{c.inds.length} {c.inds.length === 1 ? 'indicator' : 'indicators'} on this chart</Item></>
}

/* ------------------------------------------------------------ replay */

function ReplayBar() {
  const r = useStore(s => s.replay), S = useStore.getState(), set = (p: Partial<typeof r>) => S.set({ replay: { ...useStore.getState().replay, ...p } }), [qty, setQty] = useState(1)
  if (!r.on && !r.picking) return null
  if (r.picking) return <div className="replay" role="status"><Icon n="replay" />Click the bar where the replay should start<button type="button" className="btn small" onClick={() => { const q = activeRt(); if (q?.raw.length) startReplay(q.raw[Math.floor(q.raw.length * (0.45 + Math.random() * 0.4))].t) }}>Random bar</button><button type="button" className="btn small" onClick={stopReplay}>Cancel</button></div>
  const rt = activeRt(), last = rt?.raw.at(-1)?.c ?? 0, open = r.pos * (last - r.avg)
  return <div className="replay">
    <IconBtn n="left" label="Back one bar" onClick={() => stepReplay(-1)} /><IconBtn n={r.playing ? 'pause' : 'play'} label={r.playing ? 'Pause' : 'Play'} kbd="Space" onClick={() => set({ playing: !r.playing })} /><IconBtn n="stepf" label="Next bar" kbd="Shift + →" onClick={() => stepReplay(1)} />
    <select className="in" aria-label="Speed" value={r.speed} onChange={e => set({ speed: +e.target.value })}>{[0.5, 1, 2, 5, 10, 20].map(x => <option key={x} value={x}>{x} {x === 1 ? 'bar' : 'bars'}/s</option>)}</select>
    <span className="num">{new Date(r.now).toISOString().slice(0, 16).replace('T', ' ')} UTC</span><span className="sep" />
    <Num label="Quantity" value={qty} min={0} onChange={setQty} className="q" /><button type="button" className="btn small buy" onClick={() => replayTrade(1, qty)}>Buy</button><button type="button" className="btn small sell" onClick={() => replayTrade(-1, qty)}>Sell</button>{!!r.pos && <button type="button" className="btn small" onClick={() => replayTrade(0)}>Close</button>}
    <span className={cx('num', tone(r.pnl + open))} title="Closed and open result">{r.pos ? `${r.pos > 0 ? 'Long' : 'Short'} ${+Math.abs(r.pos).toPrecision(5)}, ` : ''}{r.pnl + open >= 0 ? '+' : '−'}{px(Math.abs(r.pnl + open))}</span>
    <button type="button" className="btn small" onClick={() => set({ on: false, picking: true, playing: false })}>Jump</button><IconBtn n="x" label="Leave replay" onClick={stopReplay} />
  </div>
}

/* ------------------------------------------------------------ bottom bar */

const RANGES: [string, string, number][] = [['1D', '5m', 1], ['5D', '15m', 5], ['1M', '1h', 30], ['3M', '4h', 91], ['6M', '1D', 182], ['YTD', '1D', 0], ['1Y', '1D', 365], ['5Y', '1W', 1826], ['All', '1M', 36500]]
function Bottom() {
  const dock = useStore(s => s.dock), tz = useStore(s => s.settings.tz), S = useStore.getState(), clock = useRef<HTMLSpanElement>(null), age = useAge(useStore(s => activeCell(s).symbol))
  useEffect(() => { const f = () => { if (clock.current) clock.current.textContent = new Date().toLocaleTimeString([], { hour12: false, timeZone: tz === 'local' ? undefined : tz }) }; f(); const t = setInterval(f, 1000); return () => clearInterval(t) }, [tz])
  const range = ([name, k, d]: (typeof RANGES)[number]) => {
    const c = activeCell(S), replay = useStore.getState().replay, now = replay.on ? replay.now : Date.now(), from = name === 'YTD' ? Date.UTC(new Date(now).getUTCFullYear(), 0, 1) : now - d * 864e5
    // Short ranges count trading days, because on a weekend the last 24 hours are empty.
    wanted.set(c.id, [from, now, d > 0 && d < 7 ? d : 0])
    if (c.interval !== k) S.setInterval(k); else runtimes.get(c.id)?.compute(true)
  }
  return <footer className="bot"><div className="rng" role="group" aria-label="Time range">{RANGES.map(r => <button type="button" key={r[0]} title={`${r[0] === 'All' ? 'All history' : r[0]}, in ${iv(r[1]).label} bars`} onClick={() => range(r)}>{r[0]}</button>)}<IconBtn n="clock" size={15} label="Go to date" kbd="Alt + G" onClick={() => S.set({ modal: { k: 'goto' } })} /></div><span className="grow" />
    {DOCKS.map(d => <button type="button" key={d.id} className={cx('db', dock === d.id && 'on')} aria-pressed={dock === d.id} onClick={() => S.set({ dock: dock === d.id ? null : d.id })}><Icon n={d.icon} size={15} />{d.label}</button>)}<span className="grow" />{age && <span className="age" title="Prices are collected about once an hour while the US market is open">Prices from {age}</span>}<button type="button" className="clk" title="Time zone" onClick={() => S.set({ modal: { k: 'settings' } })}><span ref={clock} /> {tz === 'local' ? 'local' : tz === 'UTC' ? 'UTC' : tz.split('/').pop()!.replace(/_/g, ' ')}</button></footer>
}

/* ------------------------------------------------------------ app */

function Keys() {
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const S = useStore.getState(), el = e.target as HTMLElement
      const typing = el.tagName === 'TEXTAREA' || el.isContentEditable
      if (S.modal || document.querySelector('.pop')) return
      const mod = e.ctrlKey || e.metaKey, k = e.key, c = activeRt()?.chart, go = (f: () => void) => { e.preventDefault(); f() }
      // Searching also works from a number or a date that was just filled in.
      if (mod && k.toLowerCase() === 'k' && !typing) return go(() => S.set({ modal: { k: 'search', for: 'symbol' } }))
      if (typing || /^(INPUT|SELECT)$/.test(el.tagName) || S.view !== 'charts') return
      if (mod && k.toLowerCase() === 'z') return go(() => S.step(e.shiftKey ? 'redo' : 'undo'))
      if (mod && k.toLowerCase() === 'y') return go(() => S.step('redo'))
      if (mod) return
      if (e.altKey) {
        const t = ({ KeyT: 'trend', KeyH: 'hline', KeyV: 'vline', KeyF: 'fibret', KeyR: 'rect' } as Record<string, string>)[e.code]
        if (t) return go(() => S.set({ tool: t, selected: null }))
        if (e.code === 'KeyA') return go(() => S.set({ modal: { k: 'alert' } }))
        if (e.code === 'KeyG') return go(() => S.set({ modal: { k: 'goto' } }))
        if (e.code === 'KeyS') return go(() => void picture())
        return
      }
      const btn = el.tagName === 'BUTTON'
      switch (k) {
        case 'Escape': if (S.tool) { runtimes.forEach(r => r.chart?.cancel()); S.set({ tool: null }) } else if (S.replay.picking) stopReplay(); else if (S.selected) S.set({ selected: null }); return
        case 'Delete': case 'Backspace': if (S.selected) go(() => S.erase(S.selected!)); return
        case 'ArrowLeft': case 'ArrowRight': { const d = k === 'ArrowRight' ? 1 : -1; if (S.replay.on && e.shiftKey) return go(() => { stepReplay(d) }); return go(() => c?.scroll(d * (e.shiftKey ? 20 : 3))) }
        case '+': case '=': return go(() => c?.zoom(1.2))
        case '-': case '_': return go(() => c?.zoom(1 / 1.2))
        case 'Home': case 'End': return go(() => c?.reset())
        case '/': return go(() => S.set({ modal: { k: 'indicators' } }))
        case '?': return go(() => S.set({ modal: { k: 'help' } }))
        case ' ': if (S.replay.on && !btn) go(() => S.set({ replay: { ...S.replay, playing: !S.replay.playing } })); return
        case 'Tab': { const n = layoutOf(S).cells.length; if (n > 1 && (el === document.body || el.closest('.cell'))) go(() => S.set({ active: (S.active + (e.shiftKey ? n - 1 : 1)) % n, selected: null })); return }
      }
      if (e.shiftKey && k === 'F') return go(() => S.set({ maxed: !S.maxed }))
      if (/^[a-z]$/i.test(k)) return go(() => S.set({ modal: { k: 'search', for: 'symbol', seed: k.toUpperCase() } }))
      if (/^\d$/.test(k)) go(() => S.set({ modal: { k: 'interval', seed: k } }))
    }
    addEventListener('keydown', on)
    return () => removeEventListener('keydown', on)
  }, [])
  return null
}
function Toasts() {
  const ts = useStore(s => s.toasts)
  return <div className="toasts" role="status" aria-live="polite">{ts.map(t => <div key={t.id} className={cx('toast', t.kind)}><Icon n={t.kind === 'alert' ? 'bell' : t.kind === 'error' ? 'help' : 'check'} size={16} /><span>{t.text}</span><IconBtn n="x" size={14} label="Dismiss" onClick={() => useStore.setState(s => ({ toasts: s.toasts.filter(x => x.id !== t.id) }))} /></div>)}</div>
}
export function App() {
  const l = useStore(layoutOf), view = useStore(s => s.view), panel = useStore(s => s.panel), dock = useStore(s => s.dock), set = useStore(s => s.settings), maxed = useStore(s => s.maxed), active = useStore(s => s.active), fired = useStore(s => s.alerts.filter(a => a.active).length), S = useStore.getState()
  const g = GRIDS.find(x => x.id === l.grid)!, one = maxed && l.cells.length > 1
  useEffect(() => { const r = document.documentElement; r.dataset.theme = set.theme; r.style.setProperty('--up', set.up); r.style.setProperty('--down', set.down); document.querySelector('meta[name=theme-color]')?.setAttribute('content', set.theme === 'dark' ? '#1a1b1e' : '#f3f2ef') }, [set.theme, set.up, set.down])
  return <div className="app">
    <Keys /><Top />
    {view === 'report' ? <ReportPage /> : view === 'portfolio' ? <PortfolioPage /> : view === 'market' ? <MarketPage /> : view === 'screener' ? <Screener /> : view === 'heatmap' ? <Heatmap /> : <div className="work">
      <Tools />
      <div className="mid">
        <main className="grid" style={one ? { gridTemplateColumns: '1fr', gridTemplateRows: '1fr' } : { gridTemplateColumns: g.cols, gridTemplateRows: g.rows, gridTemplateAreas: g.areas }} data-n={one ? 1 : g.n}>
          {l.cells.map((c, k) => (one && k !== active ? null : <ChartCell key={c.id} cell={c} index={k} many={l.cells.length > 1} area={!one && g.areas ? 'abcde'[k] : undefined} />))}
        </main>
        <ReplayBar />
        {dock && <DockPanel d={dock} />}
        <Bottom />
      </div>
      {panel && <SidePanel p={panel} />}
      <nav className="rail" aria-label="Panels">{PANELS.map(p => <IconBtn key={p.id} n={p.icon} label={p.label} on={panel === p.id} badge={p.id === 'alerts' ? fired : 0} onClick={() => S.set({ panel: panel === p.id ? null : p.id })} />)}</nav>
    </div>}
    <Modals /><Toasts />
  </div>
}
