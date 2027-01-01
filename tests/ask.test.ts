import { describe, expect, it } from 'vitest'
import { ask, tell, tellAlso, tellStudy, type Ask } from '../src/engine/ask'
import { CondEval, type Cond } from '../src/engine/conditions'
import { indicatorById } from '../src/engine/indicators'
import type { Bar } from '../src/engine/types'

/** The request in one line, so that a sentence and its reading stand side by side. */
function read(text: string): string {
  const a: Ask | null = ask(text)
  if (!a) return 'search'
  const c = (x: Cond[]) => x.map(tell).join(' & ')
  const body = a.k === 'screen' ? [a.src, c(a.conds), a.also.map(tellAlso).join(' & ')] : a.k === 'alert' ? [a.names.join('|'), c(a.conds), a.close && 'on close'] : a.k === 'chart' ? [a.names.join('|'), a.inds.map(tellStudy).join(' & ')] : a.k === 'compare' ? [a.names.join('|')] : [a.names.join('|'), a.short && 'short', c(a.buy), 'then', c(a.sell), a.stop && `stop ${a.stop}`, a.target && `target ${a.target}`, a.trail && `trail ${a.trail}`]
  return [a.k, a.interval, ...body, a.unread.length && `?${a.unread.join('/')}`, a.turned && 'TURNED', a.mixed && 'MIXED', a.k === 'alert' && a.apart && 'APART'].filter(Boolean).join(' · ')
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
  it('keeps the subject from one half of a strategy to the other', () => all([
    ['buy when rsi goes below 30 then sell when it goes above 70', 'test · RSI 14 crosses below 30 · then · RSI 14 crosses above 70'], ['short when rsi above 70 cover below 50', 'test · short · RSI 14 is above 70 · then · RSI 14 is below 50'],
    ['buy aapl when rsi is below 30 and sell when rsi is above 70', 'test · aapl · RSI 14 is below 30 · then · RSI 14 is above 70'], ['sell when rsi is above 70, buy when rsi is below 30', 'test · RSI 14 is below 30 · then · RSI 14 is above 70'],
    ['buy rsi<30 sell rsi>70', 'test · RSI 14 is below 30 · then · RSI 14 is above 70'], ['tesla: buy when rsi is below 30, sell when rsi is above 70', 'test · tesla · RSI 14 is below 30 · then · RSI 14 is above 70'],
  ]))
  it('reads the usual ways to name a cross', () => all([
    ['buy SPY on a golden cross and sell on a death cross', 'test · SPY · Golden cross · then · Death cross'], ['buy SPY at the golden cross', 'test · SPY · Golden cross · then'], ['go long SPY on a golden cross and exit on a death cross', 'test · SPY · Golden cross · then · Death cross'],
    ['buy apple after a bullish macd cross and sell at a bearish macd cross', 'test · apple · MACD crosses above MACD Signal · then · MACD crosses below MACD Signal'], ['short TSLA on a macd cross, cover on a macd cross', 'test · TSLA · short · MACD crosses below MACD Signal · then · MACD crosses above MACD Signal'],
    ['stocks with macd crossing up', 'screen · MACD crosses above MACD Signal'], ['buy AAPL when macd crosses above zero', 'test · AAPL · MACD crosses above 0 · then'], ['alert me on a bearish macd crossover on TSLA', 'alert · TSLA · MACD crosses below MACD Signal'], ['buy Apple on Monday', 'search'],
  ]))
  it('repeats the line of the first half when the second only says below', () => all([
    ['buy AAPL when it is above the 200 day average, sell when it is below', 'test · 1D · AAPL · Close is above SMA 200 · then · Close is below SMA 200'], ['buy when rsi crosses above 30, sell when it falls back below', 'test · RSI 14 crosses above 30 · then · RSI 14 crosses below 30'],
    ['buy when rsi is above 50, sell when price falls below', 'test · RSI 14 is above 50 · then · ?falls below'],
  ]))
  it('takes capitals and dollar signs as people use them', () => all([
    ['alert me when $AAPL falls below 50', 'alert · AAPL · Close crosses below 50'], ['$NVDA vs $AMD', 'compare · NVDA|AMD'], ['buy ON when rsi is below 30', 'test · ON · RSI 14 is below 30 · then'], ['BUY SPY WHEN GOLDEN CROSS, SELL WHEN DEATH CROSS', 'test · spy · Golden cross · then · Death cross'],
    ['RSI ON AAPL', 'chart · aapl · Relative Strength Index'], ['STOCKS WITH VOLUME ABOVE 5M', 'screen · Volume is above 5 million'], ['AAPL MSFT NVDA', 'search'],
  ]))
  it('takes a gain or a loss in percent as one since the purchase', () => all([
    ['buy when rsi below 30, sell when up 10% or down 5%', 'test · RSI 14 is below 30 · then · stop 5 · target 10'], ['buy when rsi below 30, trailing stop 5%', 'test · RSI 14 is below 30 · then · trail 5'],
    ['short when rsi above 70, cover when down 10%', 'test · short · RSI 14 is above 70 · then · target 10'], ['buy when price drops 5% in a day, sell when it rises 5%', 'test · 1D · Change over 1 bar is below -5% · then · target 5'],
  ]))
  it('knows the highs and lows of the days before', () => all([
    ['buy when price breaks above the 20 day high, sell when it breaks below the 10 day low', 'test · 1D · Close crosses above the highest price of the 20 bars before · then · Close crosses below the lowest price of the 10 bars before'],
    ['stocks at a new 50-day high', 'screen · 1D · Close is above the highest price of the 50 bars before'], ['stocks above the highest high of the last 30 days', 'screen · 1D · Close is above the highest price of the 30 bars before'], ['stocks making new 52 week highs', 'screen · New 1-year high'],
    ["alert me when aapl falls below yesterday's low", 'alert · 1D · aapl · Close crosses below the lowest price of the bar before'], ['alert me when aapl breaks its 3 month high', 'alert · 1D · aapl · Close is above the highest price of the 63 bars before'],
    ['stocks above the donchian channel', 'screen · Close is above the highest price of the 20 bars before'], ['stocks near their 52-week low', 'screen · ?near their 52 week low'], ['stocks within 3% of the 20 day high', 'screen · ?within 3% of the 20 day high'],
  ]))
  it('gives a number to the thing it belongs to', () => all([
    ['stocks with volume above 50 day average', 'screen · 1D · Volume is above Vol 50 Average'], ['companies over 10 billion', 'screen · Market value above 10 billion'], ['stocks with over 1 million volume', 'screen · Volume is above 1 million'], ['stocks with under 30 rsi', 'screen · RSI 14 is below 30'],
    ['alert me when AAPL rsi is below 30 and it closes above 300', 'alert · AAPL · RSI 14 is below 30 & Close crosses above 300 · on close'], ['stocks price > 50 sma > 200 sma', 'screen · Close is above SMA 50 & SMA 50 is above SMA 200'], ['stocks above the 200', 'screen · Close is above SMA 200'], ['stocks above 200', 'screen · Close is above 200'],
    ['stocks with pe below 15', 'screen · ?below 15/pe'], ['stocks with short interest above 20', 'screen · ?above 20/short interest'], ['stocks up 10% in 10 minutes', 'screen · ?up 10% in 10 minutes'], ['alert aapl at $300', 'alert · aapl · Close crosses 300'],
  ]))
  it('leaves companies and indicators apart', () => all([
    ['alert me when williams falls below 50', 'alert · williams · Close crosses below 50'], ['aapl with BB and RSI', 'chart · aapl · Bollinger Bands & Relative Strength Index'], ['Tesla, Inc. weekly', 'chart · 1W · Tesla Inc'], ['eli lilly and company weekly', 'chart · 1W · eli lilly'], ['bank of america weekly', 'chart · 1W · bank of america'],
    ['american airlines weekly', 'chart · 1W · american airlines'], ['compare honeywell and 3m', 'compare · honeywell|3M'], ['compare low and hd', 'compare · LOW|hd'], ['alert me when now goes above 1000', 'alert · NOW · Close crosses above 1000'], ['go weekly', 'chart · 1W'], ['switch to the 4h chart', 'chart · 4h'], ['The Williams Companies, Inc.', 'search'], ['3m company', 'search'],
  ]))
  it('uses only lines that exist', () => {
    all([['stocks above the ichimoku cloud', 'screen · Close is above Ichimoku Lead A & Close is above Ichimoku Lead B'], ['alert me when AAPL crosses above the trendline', 'alert · AAPL · Auto lines: Breaks above trendline']])
    // Drawn with hindsight, so nothing for a test on the past.
    expect(read('buy when price crosses above the trendline, sell when rsi is above 70')).toMatch(/then · RSI 14 is above 70 · \?/)
    for (const t of ['above the pivots', 'above the volume profile', 'above support and resistance', 'above the cloud', 'below the bollinger bands', 'above the keltner channel']) { const a = ask(`stocks ${t}`); if (a?.k === 'screen') for (const c of a.conds) if (c.k === 'cmp' && c.b.k === 'ind') { const { id, plot } = c.b; expect([t, indicatorById.get(id)!.plots.some(p => p.k === plot)]).toEqual([t, true]) } }
  })
  it('stops where leaving out a word would turn the meaning round', () => all([
    ['stocks not in an uptrend', 'screen · Close is above SMA 50 & SMA 50 is above SMA 200 · ?not · TURNED'], ['stocks above 200 or below 50', 'screen · Close is above 200 & Close is below 50 · ?or · TURNED'], ["stocks that aren't oversold", "screen · RSI 14 is below 30 · ?aren't · TURNED"],
    ['stocks not above 200 day average', 'screen · 1D · Close is below SMA 200'], ['stocks no more than 5% below the high', 'screen · Within 5% of the 250-bar high'],
    ['stocks above their 200 day average with weekly rsi below 40', 'screen · 1W · Close is above SMA 200 & RSI 14 is below 40 · MIXED'], ['apple hits 300 and microsoft hits 500', 'alert · apple|microsoft · Close crosses 300 & Close crosses 500 · APART'],
  ]))
  it('names what it does not understand', () => all([
    ['find cheap stocks', 'screen · ?cheap'], ['best tech stocks', 'screen · Technology · ?best'], ['does the golden cross work', 'screen · Golden cross · ?work'], ['stocks with low rsi', 'screen · ?low/RSI'],
  ]))
  it('never fails, whatever is typed', () => {
    const w = 'rsi above below 50 200 day average the crosses with stocks buy sell when alert me and or , % $ macd signal between up down today this week - ( ) & within of high NOW 15m weekly compare vs .5 1e9 -3 “x” é 日本 <= > =='.split(' ')
    let a = 7; const r = () => (a = (a * 48271) % 2147483647) / 2147483647
    const b: Bar[] = Array.from({ length: 300 }, (_, i) => ({ t: i * 864e5, o: 100 + Math.sin(i / 9) * 9, h: 112, l: 88, c: 100 + Math.sin(i / 9 + 0.2) * 9, v: 1000 + i })), ev = new CondEval(b, 864e5)
    for (let k = 0; k < 4000; k++) { const t = Array.from({ length: 2 + Math.floor(r() * 12) }, () => w[Math.floor(r() * w.length)]).join(' '), q = ask(t); if (q) for (const c of 'conds' in q ? q.conds : 'buy' in q ? [...q.buy, ...q.sell] : []) { expect(tell(c)).not.toMatch(/NaN|undefined/); ev.run(c) } }
    expect(ask('a '.repeat(5000))).toBeNull()
  }, 60000)
})
