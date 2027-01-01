/** Paper trading. Pure functions: a price comes in, a new account comes out. */
export interface Position { symbol: string; qty: number; avg: number; sl?: number; tp?: number; opened: number }
export interface Order { id: string; symbol: string; side: 1 | -1; qty: number; type: 'limit' | 'stop'; price: number; sl?: number; tp?: number; t: number }
export interface FillRec { id: string; t: number; symbol: string; side: 1 | -1; qty: number; price: number; fee: number; pnl: number | null; why: string }
export interface Account { start: number; cash: number; fee: number; leverage: number; positions: Position[]; orders: Order[]; fills: FillRec[] }

export const newAccount = (start = 100000): Account => ({ start, cash: start, fee: 0.05, leverage: 1, positions: [], orders: [], fills: [] })
const rid = () => Math.random().toString(36).slice(2, 9)

/** Cash holds realised money only; open profit is added from the latest prices. */
export function equity(a: Account, px: (s: string) => number | undefined) { return a.positions.reduce((s, p) => s + p.qty * ((px(p.symbol) ?? p.avg) - p.avg), a.cash) }
export function exposure(a: Account, px: (s: string) => number | undefined) { return a.positions.reduce((s, p) => s + Math.abs(p.qty) * (px(p.symbol) ?? p.avg), 0) }

export function fill(a: Account, symbol: string, side: 1 | -1, qty: number, price: number, t: number, why: string, br: { sl?: number; tp?: number } = {}): Account {
  const p = a.positions.find(x => x.symbol === symbol), fee = (qty * price * a.fee) / 100
  let pnl: number | null = null, next: Position | null
  const had = p?.qty ?? 0, now = had + side * qty
  if (p && Math.sign(had) !== side) {
    const closed = Math.min(qty, Math.abs(had))
    pnl = Math.sign(had) * closed * (price - p.avg)
  }
  if (Math.abs(now) < 1e-12) next = null
  else if (!p || Math.sign(had) !== Math.sign(now)) next = { symbol, qty: now, avg: price, opened: t, ...br }
  else if (Math.sign(had) === side) next = { ...p, qty: now, avg: (p.avg * Math.abs(had) + price * qty) / Math.abs(now), sl: br.sl ?? p.sl, tp: br.tp ?? p.tp }
  else next = { ...p, qty: now }
  return { ...a, cash: a.cash + (pnl ?? 0) - fee, positions: [...a.positions.filter(x => x.symbol !== symbol), ...(next ? [next] : [])], fills: [{ id: rid(), t, symbol, side, qty, price, fee, pnl, why }, ...a.fills].slice(0, 500) }
}

/** Apply one price update: fills waiting orders, then stops and targets. Returns the same object when nothing happened. */
export function onPrice(a: Account, symbol: string, price: number, t: number): Account {
  let r = a
  for (const o of a.orders) {
    if (o.symbol !== symbol) continue
    const go = o.type === 'limit' ? (o.side === 1 ? price <= o.price : price >= o.price) : o.side === 1 ? price >= o.price : price <= o.price
    if (!go) continue
    // A limit never fills worse than its price; a stop fills at the market.
    r = fill({ ...r, orders: r.orders.filter(x => x.id !== o.id) }, symbol, o.side, o.qty, price, t, o.type === 'limit' ? 'Limit' : 'Stop', { sl: o.sl, tp: o.tp })
  }
  const p = r.positions.find(x => x.symbol === symbol)
  if (p) {
    const d = Math.sign(p.qty)
    if (p.sl !== undefined && d * (price - p.sl) <= 0) r = fill(r, symbol, (-d) as 1 | -1, Math.abs(p.qty), price, t, 'Stop loss')
    else if (p.tp !== undefined && d * (price - p.tp) >= 0) r = fill(r, symbol, (-d) as 1 | -1, Math.abs(p.qty), price, t, 'Take profit')
  }
  return r
}
export function buyingPower(a: Account, px: (s: string) => number | undefined) { return Math.max(0, equity(a, px) * a.leverage - exposure(a, px)) }
/** Would this order exceed buying power? Orders that reduce a position are always allowed. */
export function allowed(a: Account, symbol: string, side: 1 | -1, qty: number, price: number, px: (s: string) => number | undefined): boolean {
  const had = a.positions.find(p => p.symbol === symbol)?.qty ?? 0
  const add = Math.abs(had + side * qty) - Math.abs(had)
  return add <= 0 || add * price <= buyingPower(a, px) * 1.0001
}
