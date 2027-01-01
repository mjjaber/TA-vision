/** One OHLCV bar. `t` is the bar's open time in epoch ms (UTC). */
export interface Bar {
  t: number
  o: number
  h: number
  l: number
  c: number
  v: number
  /** Taker-buy volume, when the exchange reports it. Lets delta/CVD be measured rather than guessed. */
  b?: number
}

export type Arr = Float64Array

export type ParamValue = number | boolean | string
export type Params = Record<string, ParamValue>

export interface ParamDef {
  k: string
  label: string
  type: 'int' | 'float' | 'bool' | 'source' | 'select' | 'color' | /** a day, or “year” for the beginning of each year */ 'date'
  def: ParamValue
  min?: number
  max?: number
  step?: number
  options?: { v: string; label: string }[]
}

export type PlotType = 'line' | 'step' | 'hist' | 'columns' | 'area' | 'dots' | 'cross' | 'none'

export interface PlotDef {
  k: string
  label: string
  color: string
  type?: PlotType
  width?: number
  dash?: number[]
}

export interface PlotData {
  k: string
  v: Arr
  /** Optional per-bar colour override. */
  colors?: (string | null)[]
  /** Break the line where the colour changes, for lines that jump to the other side of price. */
  split?: boolean
}

export interface Marker {
  i: number
  pos: 'above' | 'below' | 'at'
  price?: number
  shape: 'up' | 'down' | 'circle' | 'square' | 'diamond' | 'cross' | 'label' | 'flag' | 'none'
  color: string
  text?: string
  size?: number
}

export interface Seg {
  i1: number
  p1: number
  i2: number
  p2: number
  color: string
  width?: number
  dash?: number[]
  extend?: 'right' | 'left' | 'both'
  text?: string
  /** 0..1 position of the text along the segment, default end. */
  textAt?: number
}

export interface ZoneBox {
  i1: number
  p1: number
  i2: number
  p2: number
  fill: string
  stroke?: string
  text?: string
  extend?: boolean
}

/** An area that opens up to the right of bar `i`, such as where the price may go. Each layer has one low and one high per step. */
export interface Cone {
  i: number
  p: number
  layers: { lo: number[]; hi: number[]; fill: string }[]
  color: string
}

export interface ProfileRow {
  p1: number
  p2: number
  up: number
  dn: number
}

export interface Profile {
  i1: number
  i2: number
  rows: ProfileRow[]
  poc: number
  vah: number
  val: number
  /** Share of the i1..i2 width that the largest row may use. */
  width: number
  anchor: 'left' | 'right'
  /** TPO letters per row, if this is a market profile. */
  letters?: string[]
}

export interface Fill {
  a: string | number
  b: string | number
  color: string
  /** Colour when a < b. */
  color2?: string
}

export interface Signal {
  k: string
  label: string
  at: Uint8Array
}

export interface TableCell {
  text: string
  color?: string
  bold?: boolean
}

export interface IndicatorOutput {
  plots: PlotData[]
  hlines?: { v: number; color?: string; dash?: number[] }[]
  fills?: Fill[]
  markers?: Marker[]
  segs?: Seg[]
  boxes?: ZoneBox[]
  cones?: Cone[]
  profiles?: Profile[]
  bg?: (string | null)[]
  barColors?: (string | null)[]
  signals?: Signal[]
  table?: TableCell[][]
  /** Fixed y range for oscillators, e.g. [0,100]. */
  range?: [number, number]
}

export interface CalcCtx {
  bars: Bar[]
  /** the newest bar was the last one of its day */
  done: boolean
  n: number
  t: Arr
  o: Arr
  h: Arr
  l: Arr
  c: Arr
  v: Arr
  hl2: Arr
  hlc3: Arr
  ohlc4: Arr
  /** Resolve a source name: close, hl2, ... or an id of another indicator's plot. */
  src(name: string): Arr
  /** Visible index range, for view-dependent indicators. */
  view?: [number, number]
  /** Interval in ms. */
  ms: number
  /** The closes of each day, for a change that is counted from a day. */
  days?: { t: ArrayLike<number>; c: ArrayLike<number> }
  up: string
  down: string
}

export type IndicatorGroup =
  | 'Auto analysis'
  | 'Moving averages'
  | 'Trend'
  | 'Momentum'
  | 'Volatility'
  | 'Volume'
  | 'Levels & sessions'

export interface IndicatorDef {
  id: string
  name: string
  short: string
  group: IndicatorGroup
  desc: string
  overlay: boolean
  params: ParamDef[]
  plots: PlotDef[]
  /** Recompute only when a bar closes (expensive analyses). */
  heavy?: boolean
  /** Recompute when the visible range changes. */
  viewDependent?: boolean
  /** Draw in the lower part of the price pane on its own scale (volume). */
  underlay?: boolean
  /** Needs the prices that really traded at regular times, so averaged candles and bricks do not count. */
  real?: boolean
  /** Makes no sense on another timeframe than that of the chart. */
  own?: boolean
  /** Alertable events produced in `signals`. */
  signals?: { k: string; label: string }[]
  calc(ctx: CalcCtx, p: Params): IndicatorOutput
}

export type Dir = 1 | -1 | 0

/** What a company paid and how it cut its shares. Times are trading days, amounts are for one of today's shares. */
export interface Events { /** first day without the right to the payment, and the amount */ div: [number, number][]; /** new shares for each old one */ split: [number, number][] }
