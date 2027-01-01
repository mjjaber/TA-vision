import { create } from 'zustand'
import type { ChartType, PlotStyle, ScaleMode } from '../chart/Chart'
import type { Drawing } from '../chart/drawings'
import type { BacktestSettings, RuleSet } from '../engine/backtest'
import { DEFAULT_SETTINGS } from '../engine/backtest'
import type { Cond } from '../engine/conditions'
import { defaults, indicatorById } from '../engine/indicators'
import type { Params } from '../engine/types'
import { setProxy, setTwelveKey } from '../data/others'
import { EXAMPLES } from './examples'
import { newAccount, type Account } from './paper'

export const uid = () => Math.random().toString(36).slice(2, 10)

export interface IndInst { uid: string; id: string; params: Params; style: Record<string, PlotStyle>; hidden?: boolean; tf?: string; wait?: boolean; pane?: string }
export interface Cell { id: string; symbol: string; interval: string; type: ChartType; mode: ScaleMode; invert: boolean; inds: IndInst[]; compares: { symbol: string; color: string }[]; weights: Record<string, number>; box: number }
export interface Sync { symbol: boolean; interval: boolean; crosshair: boolean; time: boolean; drawings: boolean }
export interface Layout { id: string; name: string; grid: string; cells: Cell[]; sync: Sync; drawings: Drawing[] }
export interface Watchlist { id: string; name: string; symbols: string[] }
export interface Alert {
  id: string; name: string; symbols: string[]; interval: string; conds: Cond[]
  /** once: fire and stop. bar: at most once per bar. close: judged when a bar closes. */
  freq: 'once' | 'bar' | 'close'
  active: boolean; created: number; expires: number | null; note: string; webhook: string; sound: boolean
  /** Time up to which bars have been checked, per symbol. Used to catch up after the page was closed. */
  checked: Record<string, number>
  fired: number; lastFired: number | null
  /** Price of a plain level alert, so that it can be drawn and dragged on the chart. */
  level?: number
}
export interface LogEntry { id: string; t: number; name: string; symbol: string; text: string; missed?: boolean }
export interface Script { id: string; name: string; source: string }
export interface Settings { theme: 'dark' | 'light'; up: string; down: string; tz: string; grid: boolean; countdown: boolean; watermark: boolean; magnet: boolean; stayInTool: boolean; proxy: string; tdKey: string; hideDrawings: boolean }
export type Panel = 'watch' | 'analysis' | 'alerts' | 'trade' | 'depth' | 'objects'
export type Dock = 'tester' | 'script' | 'data'
export type View = 'charts' | 'screener' | 'heatmap'
export interface Tester { mode: 'preset' | 'rules' | 'script'; strategy: string; params: Record<string, Params>; rules: RuleSet; scriptId: string; settings: BacktestSettings; show: boolean }

export interface Persisted {
  layouts: Layout[]; cur: string; active: number; settings: Settings; lists: Watchlist[]; list: string; alerts: Alert[]; log: LogEntry[]; scripts: Script[]
  templates: { name: string; inds: IndInst[] }[]; favInds: string[]; favIvs: string[]; panel: Panel | null; dock: Dock | null; dockH: number; view: View; account: Account; tester: Tester; recent: string[]; toolFav: Record<string, string>
}
export interface Replay { on: boolean; picking: boolean; now: number; playing: boolean; speed: number; trades: { dir: 1 | -1; p: number; t: number }[]; pos: number; avg: number; pnl: number }
export type Modal = null | { k: 'search'; seed?: string; for: 'symbol' | 'compare' | 'watch' } | { k: 'indicators' } | { k: 'indicator'; uid: string } | { k: 'alert'; alert?: Alert; preset?: Partial<Alert> } | { k: 'settings' } | { k: 'layouts' } | { k: 'drawing'; id: string } | { k: 'goto' } | { k: 'share' } | { k: 'help' } | { k: 'interval'; seed?: string }
export interface Toast { id: string; text: string; kind: 'info' | 'alert' | 'error' }

export interface State extends Persisted {
  tool: string | null
  selected: string | null
  modal: Modal
  toasts: Toast[]
  replay: Replay
  maxed: boolean
  undo: Layout[]
  redo: Layout[]
  /** Opened from a shared link: nothing is saved until the person keeps it. */
  guest: boolean
  set(p: Partial<State>): void
  toast(text: string, kind?: Toast['kind']): void
  /** Change the open layout. Recorded for undo unless `quiet`. */
  edit(f: (l: Layout) => Layout, quiet?: boolean): void
  cell(id: string, p: Partial<Cell> | ((c: Cell) => Partial<Cell>), quiet?: boolean): void
  setSymbol(symbol: string, cellId?: string): void
  setInterval(key: string, cellId?: string): void
  addInd(id: string, params?: Params): void
  ind(uid: string, p: Partial<IndInst> | null): void
  draw(d: Drawing): void
  erase(id: string): void
  step(dir: 'undo' | 'redo'): void
  setting(p: Partial<Settings>): void
}

export const GRIDS: { id: string; label: string; n: number; cols: string; rows: string; areas?: string }[] = [
  { id: '1', label: '1 chart', n: 1, cols: '1fr', rows: '1fr' },
  { id: '2h', label: '2 side by side', n: 2, cols: '1fr 1fr', rows: '1fr' },
  { id: '2v', label: '2 stacked', n: 2, cols: '1fr', rows: '1fr 1fr' },
  { id: '3h', label: '3 columns', n: 3, cols: '1fr 1fr 1fr', rows: '1fr' },
  { id: '3l', label: '1 large, 2 right', n: 3, cols: '2fr 1fr', rows: '1fr 1fr', areas: '"a b" "a c"' },
  { id: '3t', label: '1 large, 2 below', n: 3, cols: '1fr 1fr', rows: '2fr 1fr', areas: '"a a" "b c"' },
  { id: '4', label: '2 × 2', n: 4, cols: '1fr 1fr', rows: '1fr 1fr' },
  { id: '4l', label: '1 large, 3 right', n: 4, cols: '2.4fr 1fr', rows: '1fr 1fr 1fr', areas: '"a b" "a c" "a d"' },
  { id: '5', label: '1 large, 4 below', n: 5, cols: 'repeat(4,1fr)', rows: '2fr 1fr', areas: '"a a a a" "b c d e"' },
  { id: '6', label: '3 × 2', n: 6, cols: 'repeat(3,1fr)', rows: '1fr 1fr' },
  { id: '8', label: '4 × 2', n: 8, cols: 'repeat(4,1fr)', rows: '1fr 1fr' },
  { id: '9', label: '3 × 3', n: 9, cols: 'repeat(3,1fr)', rows: 'repeat(3,1fr)' },
  { id: '12', label: '4 × 3', n: 12, cols: 'repeat(4,1fr)', rows: 'repeat(3,1fr)' },
  { id: '16', label: '4 × 4', n: 16, cols: 'repeat(4,1fr)', rows: 'repeat(4,1fr)' },
]

export const inst = (id: string, params: Params = {}): IndInst => ({ uid: uid(), id, params: { ...(indicatorById.has(id) ? defaults(indicatorById.get(id)!) : {}), ...params }, style: {} })
export const newCell = (symbol: string, interval = '1h', inds: IndInst[] = [inst('vol')]): Cell => ({ id: uid(), symbol, interval, type: 'candles', mode: 'linear', invert: false, inds, compares: [], weights: {}, box: 1 })
export const newLayout = (name: string, cells: Cell[], grid = '1'): Layout => ({ id: uid(), name, grid, cells, sync: { symbol: false, interval: false, crosshair: true, time: false, drawings: true }, drawings: [] })

/** The preview build has no network, so it starts on the simulated market. */
export const DEMO = import.meta.env.MODE === 'single'
/** The demo inside another page, where the browser drops downloads without a word. Buttons that save files are left out. */
export const NOSAVE = DEMO && typeof window !== 'undefined' && window.self !== window.top
const SEED = DEMO ? ['SIM:ORBIT', 'SIM:QUARTZ', 'SIM:EMBER', 'SIM:MESA', 'SIM:NORTH', 'SIM:TIDAL', 'SIM:HARBOR', 'SIM:ATLAS'] : ['BINANCE:BTCUSDT', 'BINANCE:ETHUSDT', 'BINANCE:SOLUSDT', 'BINANCE:BNBUSDT', 'BINANCE:XRPUSDT', 'BINANCE:DOGEUSDT', 'COINBASE:BTC-USD', 'KRAKEN:EURUSD', 'KRAKEN:GBPUSD']

function initial(): Persisted {
  const first = newLayout('Overview', [newCell(SEED[0], '1h', [inst('vol'), inst('ema', { len: 50 }), inst('auto_sr'), inst('auto_patterns', { max: 3 }), inst('rsi')])])
  const multi = newLayout('Multi-timeframe', ['15m', '1h', '4h', '1D'].map(i => newCell(SEED[0], i, [inst('vol'), inst('supertrend')])), '4')
  multi.sync = { ...multi.sync, symbol: true }
  const market = newLayout('Market wall', SEED.slice(0, 6).map(s => newCell(s, '1h', [inst('vol'), inst('ribbon')])), '6')
  return {
    layouts: [first, multi, market], cur: first.id, active: 0,
    settings: { theme: 'dark', up: '#26a69a', down: '#ef5350', tz: 'local', grid: true, countdown: true, watermark: false, magnet: false, stayInTool: false, proxy: '', tdKey: '', hideDrawings: false },
    lists: [{ id: 'main', name: DEMO ? 'Simulated' : 'Main', symbols: SEED }, ...(DEMO ? [] : [{ id: 'stocks', name: 'Stocks', symbols: ['STOCK:^GSPC', 'STOCK:AAPL', 'STOCK:MSFT', 'STOCK:NVDA', 'STOCK:TSLA', 'STOCK:AMZN', 'STOCK:GC=F'] }, { id: 'sim', name: 'Practice', symbols: ['SIM:ORBIT', 'SIM:QUARTZ', 'SIM:EMBER', 'SIM:MESA', 'SIM:HARBOR'] }])],
    list: 'main', alerts: [], log: [], scripts: EXAMPLES.map(e => ({ ...e, id: uid() })), templates: [], favInds: ['rsi', 'macd', 'ema', 'auto_sr', 'auto_patterns'], favIvs: ['1m', '5m', '15m', '1h', '4h', '1D', '1W'],
    panel: typeof innerWidth !== 'undefined' && innerWidth > 1000 ? 'watch' : null, dock: null, dockH: 300, view: 'charts', account: newAccount(),
    tester: { mode: 'preset', strategy: 'supertrend', params: {}, rules: { long: [], exitLong: [], short: [], exitShort: [] }, scriptId: '', settings: { ...DEFAULT_SETTINGS }, show: true }, recent: [], toolFav: {},
  }
}

const KEY = 'ta-vision:v1'
export const PERSIST = ['layouts', 'cur', 'active', 'settings', 'lists', 'list', 'alerts', 'log', 'scripts', 'templates', 'favInds', 'favIvs', 'panel', 'dock', 'dockH', 'view', 'account', 'tester', 'recent', 'toolFav'] as const

/** Merge saved state over defaults, dropping anything malformed instead of failing to start. */
export function restore(raw: string | null): Persisted {
  const base = initial()
  if (!raw) return base
  try {
    const s = JSON.parse(raw) as Partial<Persisted>
    const layouts = (Array.isArray(s.layouts) ? s.layouts : []).map(cleanLayout).filter((l): l is Layout => !!l)
    const m: Persisted = { ...base, ...Object.fromEntries(PERSIST.filter(k => s[k] !== undefined && typeof s[k] === typeof base[k] || (k === 'panel' || k === 'dock') && s[k] === null).map(k => [k, s[k]])), layouts: layouts.length ? layouts : base.layouts, settings: { ...base.settings, ...s.settings }, tester: { ...base.tester, ...s.tester, settings: { ...base.tester.settings, ...s.tester?.settings } }, account: { ...base.account, ...s.account } }
    if (!m.layouts.some(l => l.id === m.cur)) m.cur = m.layouts[0].id
    m.active = Math.min(m.active, m.layouts.find(l => l.id === m.cur)!.cells.length - 1)
    if (!m.lists.length) m.lists = base.lists
    if (!m.lists.some(l => l.id === m.list)) m.list = m.lists[0].id
    return m
  } catch { return base }
}
/** Validate a layout from storage, a file or a link. */
export function cleanLayout(x: any): Layout | null {
  if (!x || !Array.isArray(x.cells) || !x.cells.length) return null
  const t = newLayout('', [])
  const cells: Cell[] = x.cells.filter((c: any) => c && typeof c.symbol === 'string' && typeof c.interval === 'string').slice(0, 16).map((c: any) => ({ ...newCell(c.symbol, c.interval, []), ...c, inds: (Array.isArray(c.inds) ? c.inds : []).filter((i: any) => i && typeof i.id === 'string' && (i.id.startsWith('script:') || indicatorById.has(i.id))).map((i: any) => ({ ...i, uid: i.uid ?? uid(), params: { ...(indicatorById.has(i.id) ? defaults(indicatorById.get(i.id)!) : {}), ...i.params }, style: i.style ?? {} })), compares: Array.isArray(c.compares) ? c.compares : [], weights: c.weights ?? {} }))
  if (!cells.length) return null
  const g = GRIDS.find(q => q.id === x.grid) ?? GRIDS[0]
  while (cells.length < g.n) cells.push({ ...newCell(cells[0].symbol, cells[0].interval) })
  return { ...t, ...x, name: String(x.name ?? 'Layout').slice(0, 60), id: typeof x.id === 'string' ? x.id : uid(), grid: g.id, cells: cells.slice(0, g.n), sync: { ...t.sync, ...x.sync }, drawings: (Array.isArray(x.drawings) ? x.drawings : []).filter((d: any) => d && typeof d.tool === 'string' && Array.isArray(d.pts) && d.style) }
}

const load = () => { try { return localStorage.getItem(KEY) } catch { return null } }

export const useStore = create<State>()((set, get) => ({
  ...restore(load()),
  tool: null, selected: null, modal: null, toasts: [], maxed: false, undo: [], redo: [], guest: false,
  replay: { on: false, picking: false, now: 0, playing: false, speed: 2, trades: [], pos: 0, avg: 0, pnl: 0 },
  set: p => set(p),
  toast(text, kind = 'info') { const t = { id: uid(), text, kind }; set(s => ({ toasts: [...s.toasts.slice(-3), t] })); setTimeout(() => set(s => ({ toasts: s.toasts.filter(x => x.id !== t.id) })), kind === 'alert' ? 12000 : 5000) },
  edit(f, quiet) {
    set(s => {
      const l = s.layouts.find(x => x.id === s.cur)!, n = f(l)
      if (n === l) return s
      return { layouts: s.layouts.map(x => (x === l ? n : x)), ...(quiet ? {} : { undo: [...s.undo.slice(-99), l], redo: [] }) }
    })
  },
  cell(id, p, quiet) { get().edit(l => ({ ...l, cells: l.cells.map(c => (c.id === id ? { ...c, ...(typeof p === 'function' ? p(c) : p) } : c)) }), quiet) },
  setSymbol(symbol, cellId) {
    const s = get(), l = layoutOf(s), id = cellId ?? l.cells[s.active]?.id
    s.edit(q => ({ ...q, cells: q.cells.map(c => (c.id === id || q.sync.symbol ? { ...c, symbol } : c)) }))
    set(q => ({ recent: [symbol, ...q.recent.filter(x => x !== symbol)].slice(0, 12), selected: null }))
  },
  setInterval(key, cellId) {
    const s = get(), l = layoutOf(s), id = cellId ?? l.cells[s.active]?.id
    s.edit(q => ({ ...q, cells: q.cells.map(c => (c.id === id || q.sync.interval ? { ...c, interval: key } : c)) }))
  },
  addInd(id, params) { const s = get(), c = activeCell(s); s.cell(c.id, q => ({ inds: [...q.inds, inst(id, params)] })) },
  ind(u, p) { const s = get(), c = layoutOf(s).cells.find(q => q.inds.some(i => i.uid === u)); if (c) s.cell(c.id, q => ({ inds: p === null ? q.inds.filter(i => i.uid !== u) : q.inds.map(i => (i.uid === u ? { ...i, ...p } : i)) })) },
  draw(d) { get().edit(l => ({ ...l, drawings: l.drawings.some(x => x.id === d.id) ? l.drawings.map(x => (x.id === d.id ? d : x)) : [...l.drawings, d] })) },
  erase(id) { get().edit(l => ({ ...l, drawings: l.drawings.filter(x => x.id !== id) })); if (get().selected === id) set({ selected: null }) },
  step(dir) {
    set(s => {
      const from = dir === 'undo' ? s.undo : s.redo, p = from[from.length - 1], l = layoutOf(s)
      if (!p) return s
      // History belongs to the layout it was made in.
      if (p.id !== l.id) return { [dir]: from.slice(0, -1) } as Partial<State>
      return { layouts: s.layouts.map(x => (x.id === l.id ? p : x)), active: Math.min(s.active, p.cells.length - 1), undo: dir === 'undo' ? s.undo.slice(0, -1) : [...s.undo, l], redo: dir === 'redo' ? s.redo.slice(0, -1) : [...s.redo, l], selected: null }
    })
  },
  setting(p) { set(s => ({ settings: { ...s.settings, ...p } })) },
}))

export const layoutOf = (s: Pick<State, 'layouts' | 'cur'>) => s.layouts.find(l => l.id === s.cur) ?? s.layouts[0]
export const activeCell = (s: Pick<State, 'layouts' | 'cur' | 'active'>) => { const l = layoutOf(s); return l.cells[s.active] ?? l.cells[0] }

/** Change the grid, keeping existing charts and filling new slots from them. */
export function setGrid(id: string) {
  const g = GRIDS.find(q => q.id === id)!, s = useStore.getState()
  s.edit(l => {
    const cells = l.cells.slice(0, g.n)
    while (cells.length < g.n) { const src = l.cells[cells.length % l.cells.length]; cells.push({ ...src, id: uid(), inds: src.inds.map(i => ({ ...i, uid: uid() })), compares: [], weights: {} }) }
    return { ...l, grid: id, cells }
  })
  useStore.setState({ active: Math.min(s.active, g.n - 1), maxed: false })
}

const apply = (s: Settings) => { setProxy(s.proxy); setTwelveKey(s.tdKey) }
apply(useStore.getState().settings)
let timer: ReturnType<typeof setTimeout> | null = null
let full = false
/** True while taking over changes saved by another tab, so that they are not saved straight back. */
let adopting = false
export function save() {
  const s = useStore.getState()
  if (s.guest) return
  try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(PERSIST.map(k => [k, s[k]])))); full = false } catch { if (!full) { full = true; s.toast('Browser storage is full or blocked, so changes are not being saved. Export your layouts to keep them.', 'error') } }
}
useStore.subscribe((s, p) => {
  if (s.settings !== p.settings) apply(s.settings)
  if (adopting || !PERSIST.some(k => s[k] !== p[k])) return
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => { timer = null; save() }, 400)
})
/** Keep a shared layout: add it to what is stored now, which other tabs may have changed since this page opened. */
export function keepShared() {
  const l = layoutOf(useStore.getState()), now = restore(load())
  useStore.setState({ ...now, layouts: [...now.layouts.filter(x => x.id !== l.id), l], cur: l.id, active: 0, guest: false })
  save()
}
/** Set when this tab is the one that runs the alerts. */
export const leader = { on: false }
if (typeof addEventListener !== 'undefined') {
  addEventListener('pagehide', () => { if (timer) { clearTimeout(timer); timer = null; save() } })
  addEventListener('storage', e => {
    if (e.key !== KEY || !e.newValue || useStore.getState().guest) return
    const n = restore(e.newValue)
    adopting = true
    // A tab in the background follows the one in use. The one in use only takes alert results.
    if (document.hidden) useStore.setState({ ...n, undo: [], redo: [] })
    else if (!leader.on) useStore.setState({ alerts: n.alerts, log: n.log })
    adopting = false
  })
}
