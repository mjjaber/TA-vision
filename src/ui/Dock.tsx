import { useEffect, useMemo, useRef, useState } from 'react'
import { label } from '../data/feed'
import { monteCarlo, optimize, runRules, runStrategy, STRATEGIES, type BacktestResult, type OptRow, type Trade } from '../engine/backtest'
import { defaults } from '../engine/indicators'
import { endless, needs, dated } from '../engine/conditions'
import { iv } from '../engine/intervals'
import { runScript } from '../engine/script/run'
import { compile, errorOf } from '../state/scripts'
import { runtimes, type CellRuntime } from '../state/runtime'
import { activeCell, uid, useStore, type Dock as DockId, NOSAVE } from '../state/store'
import { csv, download } from '../state/share'
import { exportCsv, tableOf } from './ChartCell'
import { CondList } from './conds'
import { useActive } from './hooks'
import { Icon } from './icons'
import { cx, Empty, Field, IconBtn, money, Num, ParamFields, pct, Pop, px, Seg, tone } from './kit'

export const DOCKS: { id: DockId; icon: string; label: string }[] = [{ id: 'tester', icon: 'flask', label: 'Strategy tester' }, { id: 'script', icon: 'code', label: 'Script editor' }, { id: 'data', icon: 'table', label: 'Data table' }]

export function DockPanel({ d }: { d: DockId }) {
  const h = useStore(s => s.dockH), S = useStore.getState()
  const grab = (e: React.PointerEvent) => {
    const y = e.clientY, h0 = h, el = e.currentTarget
    el.setPointerCapture(e.pointerId)
    const mv = (q: Event) => S.set({ dockH: Math.max(140, Math.min(innerHeight - 220, h0 + y - (q as PointerEvent).clientY)) })
    const up = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up) }
    el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up)
  }
  return <section className="dock" style={{ height: h }} aria-label={DOCKS.find(x => x.id === d)!.label}><div className="grip" role="separator" aria-orientation="horizontal" aria-label="Resize panel" tabIndex={0} onPointerDown={grab} onKeyDown={e => { if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); S.set({ dockH: Math.max(140, Math.min(innerHeight - 220, h + (e.key === 'ArrowUp' ? 24 : -24))) }) } }} />{d === 'tester' ? <Tester /> : d === 'script' ? <ScriptEditor /> : <DataTable />}</section>
}

/* ------------------------------------------------------------ strategy tester */

const day = (t: number) => new Date(t).toISOString().slice(0, 10)

function Tester() {
  const t = useStore(s => s.tester), scripts = useStore(s => s.scripts), cell = useStore(activeCell), S = useStore.getState(), r = useActive(1000)
  const set = (p: Partial<typeof t>) => S.set({ tester: { ...useStore.getState().tester, ...p } })
  const [tab, setTab] = useState<'over' | 'trades' | 'opt'>('over'), [deep, setDeep] = useState(0), [busy, setBusy] = useState(false)
  const strats = useMemo(() => scripts.flatMap(s => { try { return compile(s).kind === 'strategy' ? [s] : [] } catch { return [] } }), [scripts])
  const def = STRATEGIES.find(x => x.id === t.strategy) ?? STRATEGIES[0], params = { ...defaults(def), ...t.params[def.id] }
  const script = strats.find(s => s.id === t.scriptId) ?? strats[0]
  const key = r?.raw.length ? `${r.cell.symbol}|${r.cell.interval}|${r.raw.length}|${r.raw[r.raw.length - 1].t}|${r.raw[0].t}|${r.raw[0].c}` : ''
  // The forming bar is left out: its close is not final.
  const all = useMemo(() => { const a = r?.raw.slice(0, -1) ?? [], end = t.to ? Date.parse(t.to) + 864e5 : Infinity; return a.length && a[a.length - 1].t >= end ? a.filter(b => b.t < end) : a }, [key, t.to])
  // Bars before the period only warm the rules up.
  const start = useMemo(() => { const at = t.from ? Date.parse(t.from) : -Infinity, k = all.findIndex(b => b.t >= at); return k < 0 ? all.length : k }, [all, t.from]), bars = useMemo(() => (start ? all.slice(start) : all), [all, start])
  // How far back to load: to the period and what its rules look back on before it, or to the first price for all-time highs.
  const rules = t.mode === 'rules' ? [...t.rules.long, ...t.rules.exitLong, ...t.rules.short, ...t.rules.exitShort] : [], ms0 = iv(cell.interval).ms
  const back = endless(rules) ? 0 : t.from ? Date.parse(t.from) - Math.max(t.mode === 'rules' ? 300 : 1000, needs(rules), ...(t.mode === 'preset' ? Object.values(params).map(v => 4 * Number(v) || 0) : [])) * ms0 * (ms0 < 864e5 ? 5.5 : ms0 < 6048e5 ? 1.5 : 1) : t.to ? 0 : Infinity
  useEffect(() => { const s = r?.series; if (s?.status === 'ready' && !s.done && r!.raw.length && r!.raw[0].t > back) void s.until(back, 20000) }, [back, key])
  // A change since a day is counted from daily closes, which the chart loads.
  const since = dated(rules).join(); useEffect(() => { r?.ask(since ? since.split(',') : []); return () => r?.ask([]) }, [r, since])
  const out = useMemo((): { res: BacktestResult | null; err?: string } => {
    if (all.length < 30) return { res: null }
    if (bars.length < 2) return { res: null, err: `There are no prices here for the period you chose. They go from ${day(r!.raw[0].t)} to ${day(r!.raw[r!.raw.length - 1].t)}.` }
    try {
      const ms = r!.iv.ms
      if (t.mode === 'preset') return { res: runStrategy(all, def, params, t.settings, ms, start) }
      if (t.mode === 'rules') return t.rules.long.length || t.rules.short.length ? { res: runRules(all, t.rules, t.settings, ms, start, r!.days) } : { res: null, err: 'Add at least one rule for entering a long or a short trade.' }
      if (!script) return { res: null, err: 'None of your scripts is a strategy. Start one with strategy("Name") in the script editor.' }
      const q = runScript(script.source, all, { ms, start, symbol: label(cell.symbol), interval: cell.interval, settings: {}, budget: 10000, params: t.params[`script:${script.id}`] })
      return { res: q.backtest ?? null }
    } catch (e) { return { res: null, err: errorOf(e).msg } }
  }, [all, start, t.mode, t.strategy, t.params, t.rules, t.settings, script, since && r?.days])
  const sp = useMemo(() => { try { return script ? compile(script).params : [] } catch { return [] } }, [script])
  useEffect(() => { const q = runtimes.get(cell.id); q?.setTrades(t.show ? out.res?.trades ?? null : null); return () => { q?.setTrades(null) } }, [out, t.show, cell.id])
  const more = async () => { if (!r?.series) return; setBusy(true); const n = r.series.bars.length; for (let k = 0; k < 10 && !r.series.done; k++) { await r.series.more(); setDeep(r.series.bars.length) } setBusy(false); if (r.series.bars.length === n) S.toast('The source has no older bars at this interval.') }
  const s = out.res?.stats
  return <div className="tester">
    <div className="tcfg scroll">
      <Seg label="Strategy source" value={t.mode} onChange={mode => set({ mode })} options={[{ v: 'preset', label: 'Ready-made' }, { v: 'rules', label: 'Rules' }, { v: 'script', label: 'Script' }]} />
      {t.mode === 'preset' && <><Field label="Strategy" hint={def.desc}><select className="in" value={def.id} onChange={e => set({ strategy: e.target.value })}>{STRATEGIES.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field><ParamFields defs={def.params} value={params} onChange={p => set({ params: { ...t.params, [def.id]: p } })} /></>}
      {t.mode === 'rules' && ([['long', 'Buy when'], ['exitLong', 'Close the buy when'], ['short', 'Sell short when'], ['exitShort', 'Close the short when']] as const).map(([k, n]) => <div key={k}><h3>{n}</h3><CondList value={t.rules[k]} price={+(bars.at(-1)?.c ?? 0).toPrecision(6)} add="Add rule" onChange={c => set({ rules: { ...t.rules, [k]: c } })} /></div>)}
      {t.mode === 'script' && script && <><Field label="Script"><select className="in" value={script.id} onChange={e => set({ scriptId: e.target.value })}>{strats.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field><ParamFields defs={sp} value={{ ...defaults({ params: sp }), ...t.params[`script:${script.id}`] }} onChange={p => set({ params: { ...t.params, [`script:${script.id}`]: p } })} /><p className="note">Size, fees and slippage come from the script’s strategy() line.</p></>}
      {t.mode !== 'script' && <><h3>Money and risk</h3><div className="params">
        <Field label="Start with"><Num value={t.settings.capital} min={1} onChange={capital => set({ settings: { ...t.settings, capital } })} /></Field>
        <Field label="Size"><span className="row"><Num label="Size" value={t.settings.size} min={0} onChange={size => set({ settings: { ...t.settings, size } })} /><select className="in" aria-label="Size unit" value={t.settings.sizeMode} onChange={e => set({ settings: { ...t.settings, sizeMode: e.target.value as 'percent' } })}><option value="percent">% equity</option><option value="cash">Money</option><option value="units">Units</option></select></span></Field>
        <Field label="Trade"><select className="in" value={t.settings.side} onChange={e => set({ settings: { ...t.settings, side: e.target.value as 'both' } })}><option value="both">Long and short</option><option value="long">Long only</option><option value="short">Short only</option></select></Field>
        {([['commission', 'Fee', 10], ['slippage', 'Slippage', 10], ['sl', 'Stop loss', 100], ['tp', 'Take profit', 1000], ['trail', 'Trailing stop', 100]] as const).map(([k, n, mx]) => <Field key={k} label={n}><Num suffix="%" value={t.settings[k]} min={0} max={mx} onChange={v => set({ settings: { ...t.settings, [k]: v } })} /></Field>)}
        <Field label="Close after"><Num suffix="bars" value={t.settings.hold} min={0} max={1e5} step={1} onChange={v => set({ settings: { ...t.settings, hold: Math.round(v) } })} /></Field>
        <Field label="Max entries"><Num value={t.settings.pyramiding} min={1} max={20} step={1} onChange={v => set({ settings: { ...t.settings, pyramiding: Math.round(v) } })} /></Field>
      </div></>}
      <h3>Period</h3><div className="params">
        <Field label="From"><input className="in" type="date" value={t.from} max={t.to || undefined} onChange={e => set({ from: e.target.value })} /></Field>
        <Field label="To"><input className="in" type="date" value={t.to} min={t.from || undefined} onChange={e => set({ to: e.target.value })} /></Field>
      </div>{t.from || t.to ? <button type="button" className="btn small" onClick={() => { set({ from: '', to: '' }); void r?.series?.until(0, 20000) }}>Use all history</button> : <p className="note">Empty means all loaded history.</p>}
    </div>
    <div className="tres">
      <div className="tbar one"><Seg label="Report" value={tab} onChange={setTab} options={[{ v: 'over', label: 'Overview' }, { v: 'trades', label: `Trades ${s?.trades ?? ''}` }, { v: 'opt', label: 'Optimise' }]} />
        <span className="note">{bars.length ? `${label(cell.symbol)}, ${iv(cell.interval).label}, ${bars.length.toLocaleString('en-US')} bars from ${day(bars[0].t)} to ${day(bars[bars.length - 1].t)}${r?.adj ? ', adjusted for dividends' : ''}` : ''}</span><span className="grow" />
        <button type="button" className="btn small" disabled={busy || !r?.series || r.series.done} onClick={() => void more()}>{busy ? `Loading ${deep.toLocaleString('en-US')} bars` : r?.series?.done ? 'All history loaded' : 'Load more history'}</button>
        <button type="button" className={cx('btn small', t.show && 'on')} aria-pressed={t.show} onClick={() => set({ show: !t.show })}>Trades on chart</button>
        <IconBtn n="x" size={16} label="Close" onClick={() => S.set({ dock: null })} /></div>
      <div className="scroll">
        {tab === 'opt' ? t.mode === 'preset' ? <Optimiser r={r} bars={all} start={start} defId={def.id} /> : <Empty title="Ready-made strategies only">Choose one on the left to search for better inputs.</Empty>
        : out.err ? <Empty title="Nothing to test yet">{out.err}</Empty> : !s || !out.res ? (r?.raw.length && (r.series?.done || r.raw.length >= 20000) ? <Empty title="Nothing to test yet">{`There are too few prices up to the end of this period. They go from ${day(r.raw[0].t)} to ${day(r.raw[r.raw.length - 1].t)}.`}</Empty> : <Empty title="Waiting for data" />) : !s.trades ? <Empty title="No trades in this period">{t.from || t.to ? 'Loosen the rules or choose a longer period.' : 'Loosen the rules or load more history.'}</Empty> : tab === 'over' ? <Overview res={out.res} bars={bars} /> : <Trades ts={out.res.trades} go={x => { const c = r?.chart; if (c) c.show(x.t1 - r!.iv.ms * 30, x.t2 + r!.iv.ms * 30) }} />}
      </div>
    </div>
  </div>
}
const Stat = ({ k, v, c, sub }: { k: string; v: string; c?: string; sub?: string }) => <div className="stat"><small>{k}</small><b className={c}>{v}</b>{sub && <small>{sub}</small>}</div>
const dec = (x: number) => (Number.isFinite(x) ? `${x < 0 ? '−' : ''}${Math.abs(x).toFixed(2)}` : 'n/a')
const pf = (x: number) => (x === Infinity ? 'No losses' : x.toFixed(2))
function Overview({ res, bars }: { res: BacktestResult; bars: { t: number; o: number; c: number }[] }) {
  const s = res.stats, cap = useStore(q => q.tester.settings), start = res.equity[0] || cap.capital
  const mc = useMemo(() => monteCarlo(res.trades, { ...cap, capital: start }), [res])
  return <>
    <div className="stats">
      <Stat k="Net result" v={pct(s.netPct)} c={tone(s.net)} sub={money(s.net)} /><Stat k="Buy and hold" v={pct(s.buyHoldPct)} sub={s.netPct > s.buyHoldPct ? 'Strategy did better' : 'Holding did better'} /><Stat k="Largest drop" v={pct(-s.maxDdPct)} sub={money(s.maxDd)} /><Stat k="Winning trades" v={`${s.winRate.toFixed(1)}%`} sub={`${s.wins} of ${s.trades}`} /><Stat k="Profit factor" v={pf(s.profitFactor)} /><Stat k="Sharpe ratio" v={dec(s.sharpe)} sub={`Sortino ${dec(s.sortino)}`} /><Stat k="Per trade" v={pct(s.expectancyPct)} sub={`${s.avgBars.toFixed(0)} ${s.avgBars.toFixed(0) === '1' ? 'bar' : 'bars'} on average`} /><Stat k="Fees paid" v={money(s.fees)} />
    </div>
    {res.ruined && <p className="note warn">This account ran out of money during the test.</p>}
    <Equity eq={res.equity} bars={bars} start={start} />
    <div className="two wide">
      <table className="tb"><tbody>{([['Long trades', `${s.longN}, ${money(s.longNet)}`], ['Short trades', `${s.shortN}, ${money(s.shortNet)}`], ['Average win', money(s.avgWin)], ['Average loss', money(-s.avgLoss)], ['Best trade', pct(s.bestPct)], ['Worst trade', pct(s.worstPct)]] as const).map(([a, b]) => <tr key={a}><td>{a}</td><td className="r">{b}</td></tr>)}</tbody></table>
      <table className="tb"><tbody>{([['Yearly growth', Number.isFinite(s.cagr) ? pct(s.cagr) : 'Period too short'], ['Time in the market', `${s.exposure.toFixed(0)}%`], ['Longest losing run', `${s.maxLossRun} ${s.maxLossRun === 1 ? 'trade' : 'trades'}`], ['If trades came in another order', mc ? `${pct(mc.p5, 0)} to ${pct(mc.p95, 0)}` : 'Needs 10 trades'], ['Drop to be ready for', mc ? pct(-mc.ddP95, 0) : 'Needs 10 trades'], ['Chance of a loss', mc ? `${mc.lossChance.toFixed(0)}%` : 'Needs 10 trades']] as const).map(([a, b]) => <tr key={a}><td>{a}</td><td className="r">{b}</td></tr>)}</tbody></table>
    </div>
    <p className="note">Orders fill at the next bar’s open, with your fee and slippage. When a stop and a target fall inside one bar, the stop is assumed to come first. The last three figures on the right come from 1,000 random reorderings of these trades. Past results do not predict future ones.</p>
  </>
}
/** Equity against buy-and-hold on one money axis. */
function Equity({ eq, bars, start }: { eq: Float64Array; bars: { t: number; o: number; c: number }[]; start: number }) {
  const ref = useRef<HTMLDivElement>(null), [w, setW] = useState(600), [h, setH] = useState<number | null>(null)
  useEffect(() => { const o = new ResizeObserver(e => setW(Math.max(200, e[0].contentRect.width))); o.observe(ref.current!); return () => o.disconnect() }, [])
  const H = 170, L = 56, n = eq.length, hold = useMemo(() => bars.map(b => (start * b.c) / bars[0].o), [bars, start])
  const { lo, hi, a, b } = useMemo(() => {
    let lo = Infinity, hi = -Infinity
    for (let i = 0; i < n; i++) { lo = Math.min(lo, eq[i], hold[i]); hi = Math.max(hi, eq[i], hold[i]) }
    const pad = (hi - lo) * 0.06 || 1; lo -= pad; hi += pad
    const path = (v: ArrayLike<number>) => { const st = Math.max(1, Math.floor(n / w)); let p = ''; for (let i = 0; i < n; i += st) p += `${p ? 'L' : 'M'}${(L + (i / (n - 1)) * (w - L - 4)).toFixed(1)} ${(4 + (1 - (v[i] - lo) / (hi - lo)) * (H - 26)).toFixed(1)}`; return p }
    return { lo, hi, a: path(eq), b: path(hold) }
  }, [eq, hold, w])
  const Y = (v: number) => 4 + (1 - (v - lo) / (hi - lo)) * (H - 26), X = (i: number) => L + (i / (n - 1)) * (w - L - 4)
  const ticks = [0.1, 0.5, 0.9].map(f => lo + (hi - lo) * f)
  return <div className="eq" ref={ref}>
    <div className="key"><span><i style={{ background: 'var(--s1)' }} />Strategy</span><span><i style={{ background: 'var(--mut2)' }} />Buy and hold</span>{h !== null && <span className="num">{new Date(bars[h].t).toISOString().slice(0, 10)}: {money(eq[h])} and {money(hold[h])}</span>}</div>
    <svg width={w} height={H} role="img" aria-label={`Account value from ${money(start)} to ${money(eq[n - 1])}. Buying and holding would have ended at ${money(hold[n - 1])}.`} onPointerMove={e => { const r = e.currentTarget.getBoundingClientRect(); setH(Math.max(0, Math.min(n - 1, Math.round(((e.clientX - r.left - L) / (w - L - 4)) * (n - 1))))) }} onPointerLeave={() => setH(null)}>
      {ticks.map(t => <g key={t}><line x1={L} x2={w} y1={Y(t)} y2={Y(t)} stroke="var(--line)" /><text x={L - 8} y={Y(t) + 4} textAnchor="end">{t >= 1e5 ? `${(t / 1e3).toFixed(0)}K` : t.toFixed(0)}</text></g>)}
      <line x1={L} x2={w} y1={Y(start)} y2={Y(start)} stroke="var(--mut2)" strokeDasharray="2 3" />
      <path d={b} fill="none" stroke="var(--mut2)" strokeWidth="1.500" /><path d={a} fill="none" stroke="var(--s1)" strokeWidth="2" />
      {[0, 0.5, 1].map(f => <text key={f} x={f === 0 ? L : f === 1 ? w - 4 : (L + w) / 2} y={H - 5} textAnchor={f === 0 ? 'start' : f === 1 ? 'end' : 'middle'}>{new Date(bars[Math.round(f * (n - 1))].t).toISOString().slice(0, 10)}</text>)}
      {h !== null && <><line x1={X(h)} x2={X(h)} y1="4" y2={H - 22} stroke="var(--mut)" strokeDasharray="3 3" /><circle cx={X(h)} cy={Y(eq[h])} r="4" fill="var(--s1)" stroke="var(--panel)" strokeWidth="2" /></>}
    </svg>
  </div>
}
function Trades({ ts, go }: { ts: Trade[]; go: (t: Trade) => void }) {
  const [n, setN] = useState(150), tm = (t: number) => new Date(t).toISOString().slice(0, 16).replace('T', ' ')
  return <><table className="tb hov"><thead><tr><th>#</th><th>Side</th><th>Entry (UTC)</th><th className="r">Price</th><th>Exit (UTC)</th><th className="r">Price</th><th className="r">Result</th><th className="r">%</th><th className="r" title="Best open profit during the trade">Best</th><th className="r" title="Worst open loss during the trade">Worst</th><th>Reason</th></tr></thead>
    <tbody>{[...ts].reverse().slice(0, n).map((t, k) => <tr key={k} onClick={() => go(t)}><td><button type="button" className="lnk" aria-label={`Show trade ${ts.length - k} on the chart`}>{ts.length - k}</button></td><td>{t.dir === 1 ? 'Long' : 'Short'}</td><td>{tm(t.t1)}</td><td className="r">{px(t.p1)}</td><td>{t.open ? 'Open' : tm(t.t2)}</td><td className="r">{px(t.p2)}</td><td className={cx('r', tone(t.pnl))}>{money(t.pnl)}</td><td className={cx('r', tone(t.pnl))}>{pct(t.pnlPct)}</td><td className="r mut">{pct(t.mfe)}</td><td className="r mut">{pct(t.mae)}</td><td className="mut">{t.why}</td></tr>)}</tbody></table>
    <div className="row pad">{ts.length > n && <button type="button" className="btn small" onClick={() => setN(n + 500)}>Show more</button>}<button type="button" className="btn small" hidden={NOSAVE} onClick={() => download('backtest-trades.csv', csv([['Side', 'Quantity', 'Entry time', 'Entry price', 'Exit time', 'Exit price', 'Result', 'Result %', 'Best %', 'Worst %', 'Fees', 'Reason'], ...ts.map(t => [t.dir === 1 ? 'Long' : 'Short', t.qty, new Date(t.t1).toISOString(), t.p1, new Date(t.t2).toISOString(), t.p2, t.pnl, t.pnlPct, t.mfe, t.mae, t.fees, t.why])]), 'text/csv')}>Download CSV</button></div></>
}
function Optimiser({ r, bars, start, defId }: { r: CellRuntime | null; bars: CellRuntime['raw']; start: number; defId: string }) {
  const def = STRATEGIES.find(x => x.id === defId)!, t = useStore(s => s.tester), S = useStore.getState(), ps = def.params.filter(p => p.type === 'int' || p.type === 'float')
  const [ax, setAx] = useState<Record<string, { a: number; b: number; s: number; on: boolean }>>({}), [rows, setRows] = useState<OptRow[] | null>(null), [prog, setProg] = useState<number | null>(null), stop = useRef(false)
  useEffect(() => { setRows(null); stop.current = true; setAx(Object.fromEntries(ps.map((p, k) => { const d = Number(p.def), st = p.type === 'int' ? Math.max(1, Math.round(d / 5)) : +(d / 5).toPrecision(1); return [p.k, { a: Math.max(p.min ?? 0, +(d - 2 * st).toPrecision(4)), b: Math.min(p.max ?? 1e9, +(d + 3 * st).toPrecision(4)), s: st, on: k < 2 }] }))) }, [defId])
  const vals = (k: string) => { const q = ax[k]; if (!q || !(q.s > 0) || q.b < q.a) return []; return Array.from({ length: Math.min(60, Math.floor((q.b - q.a) / q.s + 1e-9) + 1) }, (_, i) => +(q.a + i * q.s).toPrecision(8)) }
  const used = ps.filter(p => ax[p.k]?.on), total = used.reduce((n, p) => n * vals(p.k).length, used.length ? 1 : 0)
  const go = async () => { stop.current = false; setProg(0); setRows(null); const q = await optimize(bars, def, { ...defaults(def), ...t.params[def.id] }, used.map(p => ({ k: p.k, values: vals(p.k) })), t.settings, r!.iv.ms, 0.3, (d, n) => { setProg(d / n); return !stop.current }, start); setProg(null); setRows(q.filter(x => x.train.trades > 2).sort((a, b) => b.train.netPct - a.train.netPct).slice(0, 50)) }
  return <div className="opt">
    <p className="note">Tries every combination on the first 70% of the period, then checks each one on the last 30%, which the search never sees. A good first result with a bad second one means the inputs only fit the past.</p>
    <table className="tb"><thead><tr><th>Input</th><th>From</th><th>To</th><th>Step</th></tr></thead><tbody>{ps.map(p => { const q = ax[p.k]; return q && <tr key={p.k}><td><label className="ck"><input type="checkbox" checked={q.on} onChange={e => setAx({ ...ax, [p.k]: { ...q, on: e.target.checked } })} />{p.label}</label></td>{(['a', 'b', 's'] as const).map(f => <td key={f}><Num label={`${p.label} ${{ a: 'from', b: 'to', s: 'step' }[f]}`} value={q[f]} min={f === 's' ? 0.001 : p.min} max={p.max} onChange={v => setAx({ ...ax, [p.k]: { ...q, [f]: v } })} /></td>)}</tr> })}</tbody></table>
    <div className="row">{prog === null ? <button type="button" className="btn primary" disabled={!total || total > 5000 || bars.length - start < 100} onClick={() => void go()}>Test {total.toLocaleString('en-US')} combinations</button> : <><button type="button" className="btn" onClick={() => { stop.current = true }}>Stop</button><progress value={prog} max={1} aria-label="Progress" /></>}{total > 5000 && <span className="note warn">That is too many. Use larger steps.</span>}</div>
    {rows && (rows.length ? <table className="tb hov"><thead><tr>{used.map(p => <th key={p.k}>{p.label}</th>)}<th className="r">First 70%</th><th className="r">Last 30%</th><th className="r">Largest drop</th><th className="r">Trades</th><th /></tr></thead><tbody>{rows.map((q, k) => <tr key={k}>{used.map(p => <td key={p.k}>{String(q.p[p.k])}</td>)}<td className={cx('r', tone(q.train.netPct))}>{pct(q.train.netPct)}</td><td className={cx('r', tone(q.test.netPct))}>{pct(q.test.netPct)}</td><td className="r">{pct(-Math.max(q.train.maxDdPct, q.test.maxDdPct), 1)}</td><td className="r">{q.train.trades + q.test.trades}</td><td className="r"><button type="button" className="btn small" onClick={() => { S.set({ tester: { ...t, params: { ...t.params, [def.id]: q.p } } }); S.toast('Inputs applied.') }}>Use</button></td></tr>)}</tbody></table> : <Empty title="No combination made more than two trades" />)}
  </div>
}

/* ------------------------------------------------------------ script editor */

const KW = /(\/\/[^\n]*)|("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')|\b(if|else|for|to|by|while|in|switch|var|varip|and|or|not|true|false|na|break|continue|import|export|type|int|float|bool|string|color)\b(?![.(])|\b(\d+\.?\d*(?:e[+-]?\d+)?)\b|\b([a-z_]+(?:\.[a-z_]+)*)(?=\()/gi
function paint(src: string) {
  const out: React.ReactNode[] = []
  let last = 0, k = 0
  for (const m of src.matchAll(KW)) { if (m.index > last) out.push(src.slice(last, m.index)); out.push(<span key={k++} className={m[1] ? 'c' : m[2] ? 's' : m[3] ? 'k' : m[4] ? 'n' : 'f'}>{m[0]}</span>); last = m.index + m[0].length }
  out.push(src.slice(last), '\n')
  return out
}
function ScriptEditor() {
  const scripts = useStore(s => s.scripts), t = useStore(s => s.tester), S = useStore.getState(), cur = scripts.find(s => s.id === t.scriptId) ?? scripts[0]
  const [src, setSrc] = useState(cur?.source ?? ''), [msg, setMsg] = useState<{ ok: boolean; text: string; line?: number } | null>(null), [del, setDel] = useState(false), pre = useRef<HTMLPreElement>(null), num = useRef<HTMLDivElement>(null), ta = useRef<HTMLTextAreaElement>(null)
  const inds = useStore(s => activeCell(s).inds), on = inds.some(i => i.id === `script:${cur?.id}`), dirty = cur && src !== cur.source
  useEffect(() => { setSrc(cur?.source ?? ''); setMsg(null); setDel(false) }, [cur?.id])
  // Check while typing, without running on the chart until asked.
  useEffect(() => { if (!cur) return; const h = setTimeout(() => { try { const r = compile({ ...cur, source: src }); setMsg({ ok: true, text: `${r.kind === 'strategy' ? 'Strategy' : 'Indicator'} ready. ${r.plots.length} ${r.plots.length === 1 ? 'plot' : 'plots'}, ${r.params.length} ${r.params.length === 1 ? 'input' : 'inputs'}.` }) } catch (e) { const q = errorOf(e); setMsg({ ok: false, text: q.msg, line: q.line }) } }, 350); return () => clearTimeout(h) }, [src, cur?.id])
  const open = (id: string) => S.set({ tester: { ...useStore.getState().tester, scriptId: id } })
  const save = (): boolean => { if (!cur) return false; let name = cur.name; try { name = compile({ ...cur, source: src }).title || name } catch (e) { const q = errorOf(e); setMsg({ ok: false, text: q.msg, line: q.line }) } S.set({ scripts: scripts.map(s => (s.id === cur.id ? { ...s, name, source: src } : s)) }); return true }
  const run = () => {
    if (!cur || !save() || (msg && !msg.ok)) return
    try { const r = compile({ ...cur, source: src }); if (r.kind === 'strategy') S.set({ dock: 'tester', tester: { ...useStore.getState().tester, mode: 'script', scriptId: cur.id } }); else if (!on) S.addInd(`script:${cur.id}`) } catch { /* shown below the editor */ }
  }
  const add = (source = '//@version=5\nindicator("My indicator", overlay=true)\nlen = input.int(20, "Length", minval=1)\nplot(ta.sma(close, len), "Average", color=color.blue)\n', name = 'My indicator') => { const id = uid(); S.set({ scripts: [...scripts, { id, name, source }] }); open(id) }
  const lines = src.split('\n').length
  return <div className="sed">
    <div className="tbar">
      <select className="in" aria-label="Script" value={cur?.id ?? ''} onChange={e => { if (dirty) save(); open(e.target.value) }}>{scripts.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
      <button type="button" className="btn small" onClick={() => add()}><Icon n="plus" size={14} />New</button>
      {cur && <button type="button" className="btn small" onClick={() => add(src, `${cur.name} copy`)}>Duplicate</button>}
      {cur && (del ? <button type="button" className="btn small danger" onClick={() => { S.set({ scripts: scripts.filter(s => s.id !== cur.id) }); setDel(false) }}>Delete this script?</button> : <IconBtn n="trash" size={16} label="Delete script" onClick={() => setDel(true)} />)}
      <Pop label="Language reference" className="btn small ghost" trigger={<><Icon n="help" size={15} />Language</>} width={360} cls="pad"><Ref /></Pop>
      <span className="grow" />
      <button type="button" className="btn small" disabled={!dirty} onClick={save}>{dirty ? 'Save' : 'Saved'}</button>
      <button type="button" className="btn small primary" disabled={!cur || (msg ? !msg.ok : false)} onClick={run}><Icon n="play" size={13} />{on ? 'Update chart' : 'Run'}</button>
      <IconBtn n="x" size={16} label="Close" onClick={() => S.set({ dock: null })} />
    </div>
    {cur ? <div className="code"><div className="nums" ref={num} aria-hidden="true">{Array.from({ length: lines }, (_, i) => <span key={i} className={cx(msg?.line === i + 1 && !msg.ok && 'bad')}>{i + 1}</span>)}</div><div className="edit"><pre ref={pre} aria-hidden="true">{paint(src)}</pre><textarea ref={ta} value={src} spellCheck={false} autoCapitalize="off" autoCorrect="off" wrap="off" aria-label="Script source" onChange={e => setSrc(e.target.value)} onScroll={e => { const q = e.currentTarget; pre.current!.style.transform = `translate(${-q.scrollLeft}px,${-q.scrollTop}px)`; num.current!.style.transform = `translateY(${-q.scrollTop}px)` }} onKeyDown={e => {
      const q = e.currentTarget
      if (e.key === 'Tab' && !e.shiftKey) { e.preventDefault(); const a = q.selectionStart; setSrc(src.slice(0, a) + '    ' + src.slice(q.selectionEnd)); requestAnimationFrame(() => { q.selectionStart = q.selectionEnd = a + 4 }) }
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); run() }
      if (e.key === 's' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save() }
      if (e.key === 'Escape') q.blur()
    }} /></div></div> : <Empty title="No scripts">Create one to start.</Empty>}
    {cur && msg && <div className={cx('smsg', !msg.ok && 'bad')} role="status">{msg.line && !msg.ok ? <button type="button" className="lnk" onClick={() => { const q = ta.current!, at = src.split('\n').slice(0, msg.line! - 1).join('\n').length + (msg.line! > 1 ? 1 : 0); q.focus(); q.setSelectionRange(at, at + (src.split('\n')[msg.line! - 1]?.length ?? 0)) }}>Line {msg.line}: {msg.text}</button> : msg.text}</div>}
  </div>
}
function Ref() {
  return <div className="ref"><p>The language follows Pine Script version 5, and runs the common part of it. Many published scripts work after small edits.</p><h3>Works</h3><p><code>input.*</code>, <code>ta.*</code>, <code>math.*</code>, <code>str.*</code>, <code>array.*</code>, <code>plot</code>, <code>hline</code>, <code>fill</code>, <code>bgcolor</code>, <code>barcolor</code>, <code>plotshape</code>, <code>alertcondition</code>, <code>line</code>, <code>label</code>, <code>box</code>, <code>table</code>, <code>strategy.*</code>, functions, <code>var</code>, <code>if</code>, <code>for</code>, <code>while</code>, <code>switch</code>, history with <code>[n]</code>.</p><h3>Limits</h3><p><code>request.security</code> reads higher timeframes of the same symbol. Libraries, <code>map</code>, <code>matrix</code>, user types and other symbols are not available.</p><p>Ctrl + Enter runs the script.</p></div>
}

/* ------------------------------------------------------------ data table */

function DataTable() {
  const r = useActive(2000), S = useStore.getState(), tz = useStore(s => s.settings.tz)
  void tz
  const t = r?.bars.length ? tableOf(r) : null, rows = t?.rows.slice(-300).reverse() ?? []
  return <div className="sed"><div className="tbar"><b>{label(r?.cell.symbol ?? '')}</b><span className="note">{t ? `Latest ${rows.length} of ${t.rows.length.toLocaleString('en-US')} bars. Times in UTC.` : ''}</span><span className="grow" /><button type="button" className="btn small" disabled={!t} onClick={() => exportCsv(r!)}><Icon n="download" size={14} />Download all as CSV</button><IconBtn n="x" size={16} label="Close" onClick={() => S.set({ dock: null })} /></div>
    <div className="scroll">{t ? <table className="tb"><thead><tr>{t.head.map((h, k) => <th key={k} className={cx(k > 0 && 'r')}>{h}</th>)}</tr></thead><tbody>{rows.map(x => <tr key={x[0]}>{x.map((v, k) => <td key={k} className={cx(k > 0 && 'r')}>{typeof v === 'number' ? (Number.isFinite(v) ? px(v) : '') : v.slice(0, 16).replace('T', ' ')}</td>)}</tr>)}</tbody></table> : <Empty title="No data" />}</div></div>
}
