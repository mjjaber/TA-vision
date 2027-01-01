import { create } from 'zustand'
import type { ChartType, PlotStyle, ScaleMode } from '../chart/Chart'
import type { Drawing } from '../chart/drawings'
import type { BacktestSettings, RuleSet } from '../engine/backtest'
import { DEFAULT_SETTINGS } from '../engine/backtest'
import type { Cond } from '../engine/conditions'
import type { Also } from '../engine/ask'
import { defaults, indicatorById } from '../engine/indicators'
import type { Params } from '../engine/types'
import { retryFailed } from '../data/feed'
import { setProxy, setTwelveKey } from '../data/stocks'
import * as clean from './clean'
import { EXAMPLES } from './examples'
import type { Deal } from '../engine/portfolio'
import { newAccount, type Account } from './paper'

export const uid = () => Math.random().toString(36).slice(2, 10)

export interface IndInst { uid: string; id: string; params: Params; style: Record<string, PlotStyle>; hidden?: boolean; tf?: string; wait?: boolean; pane?: string }
export interface Cell { id: string; symbol: string; interval: string; type: ChartType; mode: ScaleMode; invert: boolean; inds: IndInst[]; compares: { symbol: string; color: string }[]; weights: Record<string, number>; box: number; /** older prices are lowered by the dividends paid since */ adj?: boolean }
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
  /** Price at that time, per symbol. */
  seen?: Record<string, number>
  /** Time of the newest bar that has fired, per symbol, so that a reload does not report it again. */
  done?: Record<string, number>
  /** Symbols for which a one-time alert is over. Each of several symbols fires once. */
  off?: string[]
  fired: number; lastFired: number | null
  /** Price of a plain level alert, so that it can be drawn and dragged on the chart. */
  level?: number
}
export interface LogEntry { id: string; t: number; name: string; symbol: string; text: string; missed?: boolean }
export interface Script { id: string; name: string; source: string }
export interface Settings { theme: 'dark' | 'light'; up: string; down: string; tz: string; grid: boolean; countdown: boolean; /** dividends and splits on the chart */ events: boolean; watermark: boolean; magnet: boolean; stayInTool: boolean; proxy: string; tdKey: string; hideDrawings: boolean }
export type Panel = 'watch' | 'analysis' | 'alerts' | 'trade' | 'objects'
export type Dock = 'tester' | 'script' | 'data'
export type View = 'charts' | 'report' | 'portfolio' | 'market' | 'screener' | 'heatmap'
export interface Tester { mode: 'preset' | 'rules' | 'script'; strategy: string; params: Record<string, Params>; rules: RuleSet; scriptId: string; settings: BacktestSettings; show: boolean; /** the period that is tested, as dates; empty for no limit */ from: string; to: string }

export interface Persisted {
  layouts: Layout[]; cur: string; active: number; settings: Settings; lists: Watchlist[]; list: string; alerts: Alert[]; log: LogEntry[]; scripts: Script[]
  templates: { name: string; inds: IndInst[] }[]; favInds: string[]; favIvs: string[]; panel: Panel | null; dock: Dock | null; dockH: number; view: View; account: Account; tester: Tester; recent: string[]; toolFav: Record<string, string>; /** purchases and sales that the person entered */ deals: Deal[]
}
export interface Replay { on: boolean; picking: boolean; now: number; playing: boolean; speed: number; trades: { dir: 1 | -1; p: number; t: number }[]; pos: number; avg: number; pnl: number }
export type Modal = null | { k: 'search'; seed?: string; for: 'symbol' | 'compare' | 'watch' } | { k: 'indicators' } | { k: 'indicator'; uid: string } | { k: 'alert'; alert?: Alert; preset?: Partial<Alert> } | { k: 'settings' } | { k: 'layouts' } | { k: 'drawing'; id: string } | { k: 'goto' } | { k: 'share' } | { k: 'help' } | { k: 'interval'; seed?: string }
/** What the screener is set to. Kept while the page is open. */
export interface MarketView { tab: 'today' | 'signals' | 'test'; rule: string; when: '0' | '2'; dir: 'all' | 'up' | 'dn'; sector: string; sort: 'rec' | 'str' | 'chg' | 'hi' }
export interface Screen { src: string; n: number; i: string; conds: Cond[]; also: Also[]; pre: number; /** bars of an extra column with the change, or the day it is counted from, 0 for none */ over: number | string; sort: { k: string; d: 1 | -1 } }
export interface Toast { id: string; text: string; kind: 'info' | 'alert' | 'error' }

export interface State extends Persisted {
  tool: string | null
  selected: string | null
  modal: Modal
  toasts: Toast[]
  screen: Screen
  /** what the Market page shows, kept while the app is open */
  market: MarketView
  replay: Replay
  maxed: boolean
  undo: Layout[]
  redo: Layout[]
  /** Opened from a shared link: nothing is saved until the person keeps it. */
  guest: boolean
  /** This window was opened by the app itself, to show one chart. Also a guest: the main window does the saving. */
  popped: boolean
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
export const newCell = (symbol: string, interval = '1D', inds: IndInst[] = [inst('vol')]): Cell => ({ id: uid(), symbol, interval, type: 'candles', mode: 'linear', invert: false, inds, compares: [], weights: {}, box: 1 })
export const newLayout = (name: string, cells: Cell[], grid = '1'): Layout => ({ id: uid(), name, grid, cells, sync: { symbol: false, interval: false, crosshair: true, time: false, drawings: true }, drawings: [] })

/** The preview build has no network, so it starts on the simulated market. */
export const DEMO = import.meta.env.MODE === 'single'
/** The demo inside another page, where the browser drops downloads without a word. Buttons that save files are left out. */
export const NOSAVE = DEMO && typeof window !== 'undefined' && window.self !== window.top
const stocks = (t: string) => t.split(' ').map(x => `STOCK:${x}`)
const MAIN = DEMO ? ['SIM:QUARTZ', 'SIM:PIVOT', 'SIM:HARBOR', 'SIM:BRIAR', 'SIM:HALCYON', 'SIM:MESA', 'SIM:TALON', 'SIM:EMBER', 'SIM:NORTH', 'SIM:ORBIT'] : stocks('AAPL MSFT NVDA AMZN GOOGL META TSLA AVGO JPM LLY WMT XOM')
const LISTS: Watchlist[] = DEMO ? [{ id: 'main', name: 'Practice', symbols: MAIN }] : [
  { id: 'main', name: 'My stocks', symbols: MAIN },
  { id: 'index', name: 'Indices', symbols: stocks('^GSPC ^IXIC ^DJI ^RUT ^VIX ^FTSE ^GDAXI ^N225 ^HSI') },
  { id: 'funds', name: 'Funds', symbols: stocks('SPY QQQ DIA IWM VTI XLK XLF XLV XLE XLI XLY XLP XLU') },
  { id: 'sim', name: 'Practice', symbols: ['SIM:QUARTZ', 'SIM:PIVOT', 'SIM:HARBOR', 'SIM:BRIAR', 'SIM:MESA'] },
]

function initial(): Persisted {
  const first = newLayout('Overview', [newCell(MAIN[0], '1D', [inst('vol'), inst('ema', { len: 50 }), inst('auto_sr'), inst('auto_patterns', { max: 3 }), inst('rsi')])])
  const multi = newLayout('Multi-timeframe', ['15m', '1h', '1D', '1W'].map(i => newCell(MAIN[0], i, [inst('vol'), inst('supertrend')])), '4')
  multi.sync = { ...multi.sync, symbol: true }
  const market = newLayout('Six stocks', MAIN.slice(0, 6).map(s => newCell(s, '1D', [inst('vol'), inst('ribbon')])), '6')
  return {
    layouts: [first, multi, market], cur: first.id, active: 0,
    settings: { theme: 'dark', up: '#26a69a', down: '#ef5350', tz: 'local', grid: true, countdown: true, events: true, watermark: false, magnet: false, stayInTool: false, proxy: '', tdKey: '', hideDrawings: false },
    lists: LISTS.map(l => ({ ...l, symbols: [...l.symbols] })),
    list: 'main', alerts: [], log: [], scripts: EXAMPLES.map(e => ({ ...e, id: uid() })), templates: [], favInds: ['rsi', 'macd', 'ema', 'auto_sr', 'auto_patterns'], favIvs: ['1m', '5m', '15m', '1h', '4h', '1D', '1W'],
    panel: typeof innerWidth !== 'undefined' && innerWidth > 1000 ? 'watch' : null, dock: null, dockH: 300, view: 'charts', account: newAccount(),
    tester: { mode: 'preset', strategy: 'supertrend', params: {}, rules: { long: [], exitLong: [], short: [], exitShort: [] }, scriptId: '', settings: { ...DEFAULT_SETTINGS }, show: true, from: '', to: '' }, recent: [], toolFav: {}, deals: [],
  }
}

const KEY = 'ta-vision:v1'
export const PERSIST = ['layouts', 'cur', 'active', 'settings', 'lists', 'list', 'alerts', 'log', 'scripts', 'templates', 'favInds', 'favIvs', 'panel', 'dock', 'dockH', 'view', 'account', 'tester', 'recent', 'toolFav', 'deals'] as const

const obj = (x: unknown): x is Record<string, any> => !!x && typeof x === 'object' && !Array.isArray(x)
const oneOf = <T>(x: unknown, ok: readonly T[], or: T): T => (ok.includes(x as T) ? (x as T) : or)
const strings = (x: unknown, n: number) => clean.list(x).filter((v): v is string => typeof v === 'string' && v.length < 2000).slice(0, n)

export function cleanAlert(x: any): Alert | null {
  const symbols = clean.symbols(x?.symbols), conds = clean.conds(x?.conds)
  if (!obj(x) || !symbols.length || !conds?.length) return null
  const times = (v: unknown) => Object.fromEntries(Object.entries(obj(v) ? v : {}).filter(([k, t]) => symbols.includes(k) && Number.isFinite(t))) as Record<string, number>
  return {
    id: clean.text(x.id, 40) || uid(), name: clean.text(x.name, 120, 'Alert'), symbols, interval: clean.interval(x.interval, '1D'), conds, freq: oneOf(x.freq, ['once', 'bar', 'close'] as const, 'once'),
    active: !!x.active, created: clean.num(x.created, 0, 4e12, Date.now()), expires: x.expires == null ? null : clean.num(x.expires, 0, 4e12, 0), note: clean.text(x.note, 500), webhook: typeof x.webhook === 'string' && /^https?:\/\//.test(x.webhook) ? clean.text(x.webhook, 500) : '', sound: x.sound !== false,
    checked: times(x.checked), seen: times(x.seen), done: times(x.done), off: strings(x.off, 500).filter(s => symbols.includes(s)), fired: clean.num(x.fired, 0, 1e9, 0), lastFired: x.lastFired == null ? null : clean.num(x.lastFired, 0, 4e12, 0), ...(Number.isFinite(x.level) ? { level: x.level } : {}),
  }
}
function cleanAccount(x: any, or: Account): Account {
  if (!obj(x)) return or
  const n = clean.num, opt = (k: 'sl' | 'tp', v: unknown) => (Number.isFinite(v) ? { [k]: v as number } : {}), has = (o: any) => obj(o) && !!clean.symbol(o.symbol) && Number.isFinite(o.qty)
  return {
    start: n(x.start, 1, 1e15, or.start), cash: n(x.cash, -1e15, 1e15, or.cash), fee: n(x.fee, 0, 5, or.fee), leverage: n(x.leverage, 1, 100, or.leverage),
    positions: clean.list(x.positions).filter(p => has(p) && Number.isFinite(p.avg)).slice(0, 500).map(p => ({ symbol: clean.symbol(p.symbol)!, qty: p.qty, avg: p.avg, opened: n(p.opened, 0, 4e12, 0), ...opt('sl', p.sl), ...opt('tp', p.tp) })),
    orders: clean.list(x.orders).filter(o => has(o) && Number.isFinite(o.price)).slice(0, 500).map(o => ({ id: clean.text(o.id, 40) || uid(), symbol: clean.symbol(o.symbol)!, side: o.side === -1 ? -1 : 1, qty: o.qty, type: oneOf(o.type, ['limit', 'stop'] as const, 'limit'), price: o.price, t: n(o.t, 0, 4e12, 0), ...opt('sl', o.sl), ...opt('tp', o.tp) })),
    fills: clean.list(x.fills).filter(f => has(f) && Number.isFinite(f.price)).slice(0, 500).map(f => ({ id: clean.text(f.id, 40) || uid(), t: n(f.t, 0, 4e12, 0), symbol: clean.symbol(f.symbol)!, side: f.side === -1 ? -1 : 1, qty: f.qty, price: f.price, fee: n(f.fee, 0, 1e12, 0), pnl: Number.isFinite(f.pnl) ? f.pnl : null, why: clean.text(f.why, 60) })),
  }
}
function cleanTester(x: any, or: Tester): Tester {
  if (!obj(x)) return or
  const r = obj(x.rules) ? x.rules : {}, s = obj(x.settings) ? x.settings : {}, d = or.settings, n = clean.num
  return {
    mode: oneOf(x.mode, ['preset', 'rules', 'script'] as const, or.mode), strategy: clean.text(x.strategy, 60, or.strategy), scriptId: clean.text(x.scriptId, 40), show: x.show !== false, from: clean.date(x.from), to: clean.date(x.to),
    params: Object.fromEntries(Object.entries(obj(x.params) ? x.params : {}).slice(0, 100).filter(([, v]) => obj(v)).map(([k, v]) => [k, Object.fromEntries(Object.entries(v as object).filter(([, q]) => ['string', 'boolean'].includes(typeof q) || Number.isFinite(q)))])),
    rules: { long: clean.conds(r.long) ?? [], exitLong: clean.conds(r.exitLong) ?? [], short: clean.conds(r.short) ?? [], exitShort: clean.conds(r.exitShort) ?? [] },
    settings: { capital: n(s.capital, 1, 1e15, d.capital), sizeMode: oneOf(s.sizeMode, ['percent', 'cash', 'units'] as const, d.sizeMode), size: n(s.size, 0, 1e12, d.size), commission: n(s.commission, 0, 10, d.commission), slippage: n(s.slippage, 0, 10, d.slippage), side: oneOf(s.side, ['both', 'long', 'short'] as const, d.side), sl: n(s.sl, 0, 100, d.sl), tp: n(s.tp, 0, 1000, d.tp), trail: n(s.trail, 0, 100, d.trail), hold: Math.round(n(s.hold, 0, 1e5, d.hold)), pyramiding: Math.round(n(s.pyramiding, 1, 20, d.pyramiding)) },
  }
}
function cleanSettings(x: any, or: Settings): Settings {
  if (!obj(x)) return or
  const r = { ...or }
  for (const k of ['grid', 'countdown', 'events', 'watermark', 'magnet', 'stayInTool', 'hideDrawings'] as const) if (typeof x[k] === 'boolean') r[k] = x[k]
  let tz = or.tz
  if (typeof x.tz === 'string') try { if (x.tz !== 'local') new Intl.DateTimeFormat('en', { timeZone: x.tz }); tz = x.tz } catch { /* not a time zone */ }
  return { ...r, theme: oneOf(x.theme, ['dark', 'light'] as const, or.theme), up: clean.color(x.up, or.up), down: clean.color(x.down, or.down), tz, proxy: typeof x.proxy === 'string' && /^https?:\/\//.test(x.proxy) ? clean.text(x.proxy, 300) : '', tdKey: clean.text(x.tdKey, 100) }
}

/** Saved state with every part checked. Anything malformed is dropped or replaced instead of stopping the app. */
export function restore(raw: string | null): Persisted {
  const base = initial()
  let s: any = null
  try { s = JSON.parse(raw ?? 'null') } catch { /* start fresh */ }
  if (!obj(s)) return base
  const layouts = clean.list(s.layouts).map(cleanLayout).filter((l): l is Layout => !!l)
  const lists = clean.list(s.lists).filter(obj).map((l): Watchlist => ({ id: clean.text(l.id, 40) || uid(), name: clean.text(l.name, 60, 'List'), symbols: clean.symbols(l.symbols) })).map((l, k): Watchlist => (l.symbols.length || !clean.list(clean.list(s.lists)[k]?.symbols).length ? l : { ...l, symbols: [...MAIN] }))
  const m: Persisted = {
    layouts: layouts.length ? layouts : base.layouts, cur: clean.text(s.cur, 60), active: clean.num(s.active, 0, 15, 0) | 0, settings: cleanSettings(s.settings, base.settings), lists: lists.length ? lists : base.lists, list: clean.text(s.list, 60),
    alerts: clean.list(s.alerts).map(cleanAlert).filter((a): a is Alert => !!a), log: clean.list(s.log).filter(obj).slice(0, 300).map(e => ({ id: clean.text(e.id, 40) || uid(), t: clean.num(e.t, 0, 4e12, 0), name: clean.text(e.name, 120), symbol: clean.text(e.symbol, 2000), text: clean.text(e.text, 500), ...(e.missed ? { missed: true } : {}) })),
    scripts: Array.isArray(s.scripts) ? s.scripts.filter((e: any) => obj(e) && typeof e.id === 'string' && typeof e.source === 'string').slice(0, 200).map((e: any) => ({ id: e.id.slice(0, 40), name: clean.text(e.name, 120, 'Script'), source: e.source.slice(0, 200000) })) : base.scripts,
    templates: clean.list(s.templates).filter(obj).slice(0, 200).map(t => ({ name: clean.text(t.name, 60, 'Template'), inds: clean.indicators(t.inds, uid) })), favInds: Array.isArray(s.favInds) ? strings(s.favInds, 300) : base.favInds,
    favIvs: Array.isArray(s.favIvs) ? [...new Set(strings(s.favIvs, 40).map(k => clean.interval(k, '')).filter(Boolean))] : base.favIvs, panel: s.panel === null ? null : oneOf(s.panel, ['watch', 'analysis', 'alerts', 'trade', 'objects'] as const, base.panel as 'watch'), dock: oneOf(s.dock, ['tester', 'script', 'data', null] as const, null), dockH: clean.num(s.dockH, 120, 2000, base.dockH),
    view: oneOf(s.view, ['charts', 'report', 'portfolio', 'market', 'screener', 'heatmap'] as const, 'charts'), account: cleanAccount(s.account, base.account), tester: cleanTester(s.tester, base.tester), recent: clean.symbols(s.recent, 12), toolFav: Object.fromEntries(Object.entries(obj(s.toolFav) ? s.toolFav : {}).filter(([, v]) => typeof v === 'string').slice(0, 40)) as Record<string, string>,
    deals: clean.list(s.deals).filter(d => obj(d) && !!clean.symbol(d.symbol) && Number.isFinite(d.qty) && d.qty !== 0 && Number.isFinite(d.price) && d.price >= 0 && Number.isFinite(d.t)).slice(0, 5000).map(d => ({ id: clean.text(d.id, 40) || uid(), symbol: clean.symbol(d.symbol)!, qty: d.qty, price: d.price, t: clean.num(d.t, -1e12, 4e12, 0) })),
  }
  if (!m.layouts.some(l => l.id === m.cur)) m.cur = m.layouts[0].id
  m.active = Math.min(m.active, m.layouts.find(l => l.id === m.cur)!.cells.length - 1)
  if (!m.lists.some(l => l.id === m.list)) m.list = m.lists[0].id
  return m
}
/** Check a layout from storage, a file or a link. A symbol whose source does not exist here becomes the first stock of the default list. */
export function cleanLayout(x: any): Layout | null {
  if (!obj(x) || !Array.isArray(x.cells)) return null
  const t = newLayout('', []), ids = new Set<string>()
  // Charts whose source is gone get different stocks, unless they all showed the same one.
  const lost = [...new Set(x.cells.filter((c: any) => obj(c) && !clean.symbol(c.symbol)).map((c: any) => String(c.symbol)))]
  const cells: Cell[] = x.cells.filter((c: any) => obj(c) && typeof c.symbol === 'string').slice(0, 16).map((c: any): Cell => {
    let id = clean.text(c.id, 40)
    if (!id || ids.has(id)) id = uid()
    ids.add(id)
    return { id, symbol: clean.symbol(c.symbol) ?? MAIN[lost.indexOf(c.symbol) % MAIN.length], interval: clean.interval(c.interval, '1D'), type: clean.chartType(c.type), mode: clean.scaleMode(c.mode), invert: !!c.invert, inds: clean.indicators(c.inds, uid), compares: clean.compares(c.compares), weights: clean.weights(c.weights), box: clean.num(c.box, 0.1, 20, 1), ...(c.adj === true ? { adj: true } : {}) }
  })
  if (!cells.length) return null
  const g = GRIDS.find(q => q.id === x.grid) ?? GRIDS[0], s = obj(x.sync) ? x.sync : {}
  while (cells.length < g.n) cells.push({ ...newCell(cells[0].symbol, cells[0].interval) })
  return { ...t, name: clean.text(x.name, 60, 'Layout'), id: clean.text(x.id, 60) || uid(), grid: g.id, cells: cells.slice(0, g.n), sync: Object.fromEntries(Object.entries(t.sync).map(([k, v]) => [k, typeof s[k] === 'boolean' ? s[k] : v])) as unknown as Sync, drawings: clean.drawings(x.drawings, uid) }
}

const load = () => { try { return localStorage.getItem(KEY) } catch { return null } }

/** What was saved, or a fresh start if it cannot be read. The unreadable text is kept under another name. */
function first(): Persisted { const raw = load(); try { return restore(raw) } catch { try { localStorage.setItem(`${KEY}:unreadable`, raw ?? '') } catch { /* no room */ } return restore(null) } }
export const useStore = create<State>()((set, get) => ({
  ...first(),
  tool: null, selected: null, modal: null, toasts: [], maxed: false, undo: [], redo: [], guest: false, popped: false,
  screen: { src: DEMO ? 'SIM' : 'large_cap_stocks', n: 50, i: '1D', conds: [], also: [], pre: 0, over: 0, sort: { k: 'cap', d: -1 } },
  market: { tab: 'today', rule: '', when: '0', dir: 'all', sector: '', sort: 'rec' },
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
/* ------------------------------------------------------------ saving, with several windows open at once */

const mine = (s: Persisted): Persisted => Object.fromEntries(PERSIST.map(k => [k, s[k]])) as unknown as Persisted
/** What this window had when it last agreed with storage. Anything that is no longer the same object was changed here. */
let synced = mine(useStore.getState())
/** What storage held then. */
let stored = load()
const withIds = (x: unknown): x is { id: string }[] => Array.isArray(x) && x.every(e => obj(e) && typeof e.id === 'string')
/** Bring two sets of changes together. What only one side changed is taken from that side. If both did, this window wins. */
export function merge<T>(base: T, here: T, there: T, deep = true): T {
  if (here === base || there === undefined) return there === undefined ? here : there
  if (withIds(here) && withIds(there)) {
    const b = new Map((withIds(base) ? base : []).map(x => [x.id, x])), t = new Map(there.map(x => [x.id, x])), h = new Set(here.map(x => x.id))
    return [...here.filter(x => t.has(x.id) || x !== b.get(x.id)).map(x => (t.has(x.id) ? merge(b.get(x.id), x, t.get(x.id), deep) : x)), ...there.filter(x => !h.has(x.id) && !b.has(x.id))] as T
  }
  if (deep && obj(here) && obj(there) && obj(base)) return Object.fromEntries([...new Set([...Object.keys(there), ...Object.keys(here)])].map(k => [k, merge((base as any)[k], (here as any)[k], (there as any)[k], false)])) as T
  return here
}
/** Alerts and settings are merged field by field. A layout or an account only makes sense as a whole. */
function mergeAll(here: Persisted, there: Partial<Persisted>): Persisted {
  const r = Object.fromEntries(PERSIST.map(k => [k, merge<any>(synced[k], here[k], there[k], k === 'alerts' || k === 'settings')])) as unknown as Persisted
  if (r.log !== here.log) r.log = [...r.log].sort((a, b) => b.t - a.t).slice(0, 300)
  if (!r.layouts.length) r.layouts = here.layouts
  if (!r.layouts.some(l => l.id === r.cur)) { r.cur = r.layouts[0].id; r.active = 0 }
  return r
}
let timer: ReturnType<typeof setTimeout> | null = null
let full = false
/** True while taking over changes saved by another tab, so that they are not saved straight back. */
let adopting = false
/** `all` replaces what is stored, also what other windows have changed. */
export function save(all = false) {
  const s = useStore.getState()
  if (s.guest) return
  const now = load()
  let out = mine(s)
  if (!all && now !== null && now !== stored) try { const t = JSON.parse(now); if (obj(t)) out = mergeAll(out, t) } catch { /* damaged, so it is replaced */ }
  try { const raw = JSON.stringify(out); localStorage.setItem(KEY, raw); synced = mine(s); full = false; if (all || now === null || now === stored) stored = raw } catch { if (!full) { full = true; s.toast('Browser storage is full or blocked, so changes are not being saved. Export your layouts to keep them.', 'error') } }
}
/** Take over what another window saved. One that is on screen keeps its own charts. */
export function adopt(raw: string, hidden: boolean) {
  const s = useStore.getState(), n = restore(raw), all = mergeAll(mine(s), n), keys: readonly (keyof Persisted)[] = hidden ? PERSIST : ['alerts', 'log', 'account', 'lists', 'scripts', 'templates', 'settings', 'deals']
  adopting = true
  useStore.setState({ ...Object.fromEntries(keys.map(k => [k, all[k]])), ...(hidden && all.layouts !== s.layouts ? { undo: [], redo: [] } : {}) })
  adopting = false
  synced = { ...synced, ...Object.fromEntries(keys.map(k => [k, n[k]])) }
  if (hidden) stored = raw
}
useStore.subscribe((s, p) => {
  if (s.settings !== p.settings) { apply(s.settings); if (s.settings.proxy !== p.settings.proxy || s.settings.tdKey !== p.settings.tdKey) retryFailed() }
  if (adopting || !PERSIST.some(k => s[k] !== p[k])) return
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => { timer = null; save() }, 400)
})
/** Put other data in place of everything that is saved here. A shared layout that is open makes way for it. */
export function replaceAll(p: Persisted) {
  useStore.setState({ ...p, guest: false, undo: [], redo: [], modal: null })
  if (typeof history !== 'undefined') history.replaceState(null, '', location.pathname + location.search)
  save(true)
}
/** Keep a shared layout: add it to what is stored now, which other tabs may have changed since this page opened. */
export function keepShared() {
  const l = layoutOf(useStore.getState()), now = restore(load())
  synced = mine(now); stored = load()
  useStore.setState({ ...now, layouts: [...now.layouts.filter(x => x.id !== l.id), l], cur: l.id, active: 0, guest: false })
  // The address carried the layout so that a reload would show it again. Now it is stored instead.
  if (typeof history !== 'undefined') history.replaceState(null, '', location.pathname + location.search)
  save()
}
/** Set when this tab is the one that runs the alerts. */
export const leader = { on: false }
if (typeof addEventListener !== 'undefined') {
  addEventListener('pagehide', () => { if (timer) { clearTimeout(timer); timer = null; save() } })
  addEventListener('storage', e => {
    if (e.key !== KEY || !e.newValue || useStore.getState().guest) return
    adopt(e.newValue, document.hidden)
  })
}
