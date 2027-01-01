import { describe, expect, it } from 'vitest'
import { ask, tell, tellAlso, tellStudy, type Ask } from '../src/engine/ask'
import { CondEval, type Cond } from '../src/engine/conditions'
import type { Bar } from '../src/engine/types'

/** The request in one line, so that a sentence and its reading stand side by side. */
function read(text: string): string {
  const a: Ask | null = ask(text)
  if (!a) return 'search'
  const c = (x: Cond[]) => x.map(tell).join(' & ')
  const body = a.k === 'screen' ? [a.src, c(a.conds), a.also.map(tellAlso).join(' & ')] : a.k === 'alert' ? [a.names.join('|'), c(a.conds), a.close && 'on close'] : a.k === 'chart' ? [a.names.join('|'), a.inds.map(tellStudy).join(' & ')] : a.k === 'compare' ? [a.names.join('|')] : [a.names.join('|'), a.short && 'short', c(a.buy), 'then', c(a.sell), a.stop && `stop ${a.stop}`, a.target && `target ${a.target}`]
  return [a.k, a.interval, ...body, a.unread.length && `?${a.unread.join('/')}`].filter(Boolean).join(' · ')
}
const all = (t: [string, string][]) => { for (const [text, want] of t) expect([text, read(text)]).toEqual([text, want]) }

describe('requests in words', () => {
  it('leaves names alone', () => { for (const t of ['apple', 'AAPL', 'V', 'Target', 'Best Buy', 'Visa', 'Home Depot', 'Berkshire Hathaway', 'energy', 'General Motors', '3M', 'NextEra Energy', 'Coca-Cola', 'Delta Air Lines', 'Bank of America', 'O\'Reilly', 'Trade Desk', 'buy', '', '  ', '123', '$$$', 'STOCK:AAPL / STOCK:MSFT', 'delete everything']) expect([t, read(t)]).toEqual([t, 'search']) })
  it('finds stocks', () => all([
    ['tech stocks above the 200-day average with RSI below 40', 'screen · 1D · Technology · Close is above SMA 200 & RSI 14 is below 40'],
    ['which stocks are oversold', 'screen · RSI 14 is below 30'],
    ['energy stocks up more than 3% today', 'screen · Energy · Change today above 3%'],
    ['stocks up 20% this year and within 5% of the high', 'screen · 1D · Change over 250 bars is above 20% · Within 5% of the 250-bar high'],
    ['real estate stocks down 10% in a month', 'screen · 1D · Real estate · Change over 21 bars is below -10%'],
    ['healthcare companies with market cap over 100 billion in an uptrend', 'screen · Healthcare · Close is above SMA 50 & SMA 50 is above SMA 200 · Market value above 100 billion'],
    ['stocks with RSI between 30 and 50 and above the 50 day average', 'screen · 1D · RSI 14 is above 30 & RSI 14 is below 50 & Close is above SMA 50'],
    ['strongest stocks with unusual volume', 'screen · RVOL 20 is above 2 · Strength above 89'],
    ['stocks with a golden cross', 'screen · Golden cross'], ['stocks falling for 5 days', 'screen · 1D · Close falls 5 bars in a row'],
    ['stocks that closed above their 200-day average', 'screen · 1D · Close is above SMA 200'],
    ['stocks crossing above the 200 day moving average today', 'screen · 1D · Close crosses above SMA 200'],
    ['stocks with volume above 5 million and price below 20', 'screen · Volume is above 5 million & Close is below 20'],
    ['stocks with ATR above 4%', 'screen · ATR% 14 is above 4'], ['stocks with macd above signal', 'screen · MACD is above MACD Signal'],
    ['stocks with RSI(2) below 5 and price above SMA(200)', 'screen · RSI 2 is below 5 & Close is above SMA 200'],
    ['stocks with ADX over 25 and price above EMA 50 and EMA 50 above EMA 200', 'screen · ADX 14 is above 25 & Close is above EMA 50 & EMA 50 is above EMA 200'],
    ['biggest losers with RSI under 30', 'screen · day_losers · RSI 14 is below 30'], ['stocks 30% off their 52-week high', 'screen · More than 30% below the 250-bar high'],
    ['most active stocks below VWAP on the 15 minute chart', 'screen · 15m · most_actives · Close is below VWAP 1'], ['50 day average crosses above 200 day average', 'screen · 1D · SMA 50 crosses above SMA 200'],
  ]))
  it('sets alerts', () => all([
    ['alert me when AAPL closes above 350', 'alert · AAPL · Close crosses above 350 · on close'], ['let me know when Tesla drops below $300', 'alert · Tesla · Close crosses below 300'],
    ['tell me if NVDA RSI goes under 30 on the 4h chart', 'alert · 4h · NVDA · RSI 14 crosses below 30'], ['alert me when NOW falls below 800', 'alert · NOW · Close crosses below 800'],
    ['alert when NVDA hits 150', 'alert · NVDA · Close crosses 150'], ['microsoft 14 day rsi above 70', 'alert · microsoft · RSI 14 is above 70'],
    ['alert me when the 50 day crosses above the 200 day on TSLA', 'alert · 1D · TSLA · SMA 50 crosses above SMA 200'], ['alert me when S&P 500 falls below 7,000.50', 'alert · S&P 500 · Close crosses below 7000.5'],
    ['tell me when nvidia has an RSI of less than 25', 'alert · nvidia · RSI 14 is below 25'], ['alert me when volume is above average on AAPL', 'alert · AAPL · Volume is above Vol 20 Average'],
  ]))
  it('opens and compares charts', () => all([
    ['NVDA weekly with RSI', 'chart · 1W · NVDA · Relative Strength Index'], ['AAPL 15m with EMA 20, 50 and 200 and bollinger bands', 'chart · 15m · AAPL · EMA 20 & EMA 50 & EMA 200 & Bollinger Bands'],
    ['show me apple with the 50-day and 200-day moving averages', 'chart · 1D · apple · SMA 50 & SMA 200'], ['AAPL with 20, 50 and 200 day averages', 'chart · 1D · AAPL · SMA 20 & SMA 50 & SMA 200'],
    ['AAPL, MSFT and NVDA weekly', 'chart · 1W · AAPL|MSFT|NVDA'], ['Chart of Coca-Cola on a weekly basis', 'chart · 1W · Coca-Cola'], ['weekly with rsi 7', 'chart · 1W · RSI 7'], ['3M weekly', 'chart · 1W · 3M'], ['add bollinger bands', 'chart · Bollinger Bands'],
    ['S&P 500 weekly', 'chart · 1W · S&P 500'], ['delta air lines hourly', 'chart · 1h · delta air lines'], ['compare apple and microsoft', 'compare · apple|microsoft'], ['NVDA vs AMD', 'compare · NVDA|AMD'], ['Costco versus Walmart weekly', 'compare · 1W · Costco|Walmart'],
  ]))
  it('sets up strategies', () => all([
    ['buy when RSI crosses above 30, sell when RSI crosses above 70', 'test · RSI 14 crosses above 30 · then · RSI 14 crosses above 70'], ['test buying the golden cross and selling the death cross on AAPL', 'test · AAPL · Golden cross · then · Death cross'],
    ['backtest MSFT: buy when the price crosses above the 50 day average and sell when it falls below the 20 day average with a 5% stop', 'test · 1D · MSFT · Close crosses above SMA 50 · then · Close crosses below SMA 20 · stop 5'],
    ['buy when macd crosses above its signal line with 8% stop loss and 20% target', 'test · MACD crosses above MACD Signal · then · stop 8 · target 20'],
    ['short when RSI is above 70 and cover when RSI is below 50', 'test · short · RSI 14 is above 70 · then · RSI 14 is below 50'], ['buy when 20 ema crosses over 50 ema, exit when 20 ema crosses under 50 ema on SPY 4h', 'test · 4h · SPY · EMA 20 crosses above EMA 50 · then · EMA 20 crosses below EMA 50'],
  ]))
  it('names what it does not understand', () => all([
    ['find cheap stocks', 'screen · ?cheap'], ['stocks not in an uptrend', 'screen · Close is above SMA 50 & SMA 50 is above SMA 200 · ?not'], ['stocks above 200 or below 50', 'screen · Close is above 200 & Close is below 50 · ?or'], ['best tech stocks', 'screen · Technology · ?best'],
  ]))
  it('never fails, whatever is typed', () => {
    const w = 'rsi above below 50 200 day average the crosses with stocks buy sell when alert me and or , % $ macd signal between up down today this week - ( ) & within of high NOW 15m weekly compare vs .5 1e9 -3 “x” é 日本 <= > =='.split(' ')
    let a = 7; const r = () => (a = (a * 48271) % 2147483647) / 2147483647
    const b: Bar[] = Array.from({ length: 300 }, (_, i) => ({ t: i * 864e5, o: 100 + Math.sin(i / 9) * 9, h: 112, l: 88, c: 100 + Math.sin(i / 9 + 0.2) * 9, v: 1000 + i })), ev = new CondEval(b, 864e5)
    for (let k = 0; k < 4000; k++) { const t = Array.from({ length: 2 + Math.floor(r() * 12) }, () => w[Math.floor(r() * w.length)]).join(' '), q = ask(t); if (q) for (const c of 'conds' in q ? q.conds : 'buy' in q ? [...q.buy, ...q.sell] : []) { expect(tell(c)).not.toMatch(/NaN|undefined/); ev.run(c) } }
    expect(ask('a '.repeat(5000))).toBeNull()
  }, 60000)
})
