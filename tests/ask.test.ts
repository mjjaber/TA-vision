import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { ask, tell, tellAlso, tellStudy, type Ask } from '../src/engine/ask'
import { CondEval, type Cond } from '../src/engine/conditions'
import { bounds, sizeFor, stretch, tellPeriod, tellRank } from '../src/engine/lexicon'
import { indicatorById } from '../src/engine/indicators'
import type { Bar } from '../src/engine/types'

/** The request in one line, so that a sentence and its reading stand side by side. */
function read(text: string): string {
  const a: Ask | null = ask(text)
  if (!a) return 'search'
  const c = (x: Cond[]) => x.map(tell).join(' & ')
  const body = a.k === 'screen' ? [a.src, c(a.conds), a.also.map(tellAlso).join(' & '), a.rank && tellRank(a.rank)] : a.k === 'alert' ? [a.names.join('|'), c(a.conds), a.close && 'on close', a.every && 'every time'] : a.k === 'chart' ? [a.names.join('|'), a.inds.map(tellStudy).join(' & '), a.adj && 'dividends in'] : a.k === 'compare' ? [a.names.join('|'), a.adj && 'dividends in'] : a.k === 'go' ? [a.view, a.names.join('|'), a.part] : a.k === 'own' ? [a.qty, a.names.join('|'), a.price !== undefined && `at ${a.price}`, a.t !== undefined && new Date(a.t).toISOString().slice(0, 10)] : [a.names.join('|'), a.short && 'short', c(a.buy), 'then', c(a.sell), a.stop && `stop ${a.stop}`, a.target && `target ${a.target}`, a.trail && `trail ${a.trail}`, a.hold && `hold ${a.hold}`, a.turn && `short ${c(a.turn.buy)} then ${c(a.turn.sell)}`]
  return [a.k, a.interval, ...body, a.period && `«${tellPeriod(a.period)}»`, a.unread.length && `?${a.unread.join('/')}`, a.turned && 'TURNED', a.mixed && 'MIXED', a.k === 'alert' && a.apart && 'APART', a.never && 'NEVER', a.notes?.length && `NOTE ${a.notes.join(' ')}`, a.info?.length && `INFO ${a.info.join(' | ')}`].filter(Boolean).join(' · ')
}
const all = (t: [string, string][]) => { for (const [text, want] of t) expect([text, read(text)]).toEqual([text, want]) }

const NOW = Date.UTC(2026, 6, 1, 20)
beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'], now: NOW }) }); afterAll(() => { vi.useRealTimers() })

describe('requests in words', () => {
  it('leaves names alone', () => { for (const t of ['apple', 'AAPL', 'V', 'Target', 'Best Buy', 'Visa', 'Home Depot', 'Berkshire Hathaway', 'energy', 'General Motors', '3M', 'NextEra Energy', 'Coca-Cola', 'Delta Air Lines', 'Bank of America', 'O\'Reilly', 'Trade Desk', 'buy', '', '  ', '123', '$$$', 'STOCK:AAPL / STOCK:MSFT', 'delete everything', 'Vanguard High Dividend Yield Index Fund ETF Shares']) expect([t, read(t)]).toEqual([t, 'search']) })
  it('finds stocks', () => all([
    ['tech stocks above the 200-day average with RSI below 40', 'screen · 1D · Technology · Close is above SMA 200 & RSI 14 is below 40'],
    ['which stocks are oversold', 'screen · RSI 14 is below 30'],
    ['energy stocks up more than 3% today', 'screen · Energy · Change today above 3%'],
    ['stocks up 20% this year and within 5% of the high', 'screen · 1D · Change this year is above 20% · Within 5% of the 250-bar high'],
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
    ['stocks at a new 50-day high', 'screen · 1D · Close is above the highest price of the 50 bars before'], ['stocks above the highest high of the last 30 days', 'screen · 1D · Close is above the highest price of the 30 bars before'], ['stocks making new 52 week highs', 'screen · 1D · Close is above the highest price of the 250 bars before'],
    ["alert me when aapl falls below yesterday's low", 'alert · 1D · aapl · Close crosses below the lowest price of the bar before'], ['alert me when aapl breaks its 3 month high', 'alert · 1D · aapl · Close is above the highest price of the 63 bars before'],
    ['stocks above the donchian channel', 'screen · Close is above the highest price of the 20 bars before'], ['stocks near their 52-week low', 'screen · 1D · Close is less than 2% above the lowest price of the last 250 bars'], ['stocks within 3% of the 20 day high', 'screen · 1D · Close is less than 3% below the highest price of the last 20 bars'],
  ]))
  it('gives a number to the thing it belongs to', () => all([
    ['stocks with volume above 50 day average', 'screen · 1D · Volume is above Vol 50 Average'], ['companies over 10 billion', 'screen · Market value above 10 billion'], ['stocks with over 1 million volume', 'screen · Volume is above 1 million'], ['stocks with under 30 rsi', 'screen · RSI 14 is below 30'],
    ['alert me when AAPL rsi is below 30 and it closes above 300', 'alert · AAPL · RSI 14 is below 30 & Close crosses above 300 · on close'], ['stocks price > 50 sma > 200 sma', 'screen · Close is above SMA 50 & SMA 50 is above SMA 200'], ['stocks above the 200', 'screen · Close is above SMA 200'], ['stocks above 200', 'screen · Close is above 200'],
    ['stocks with pe below 15', 'screen · ?with pe below 15 · NOTE Only prices, volume and dividends are known here, not earnings or debt.'], ['stocks with short interest above 20', 'screen · ?with short interest above 20 · NOTE Only prices, volume and dividends are known here, not earnings or debt.'], ['stocks up 10% in 10 minutes', 'screen · ?up 10% in 10 minutes'], ['alert aapl at $300', 'alert · aapl · Close crosses 300'],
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
    ['stocks not in an uptrend', 'screen · Close is above SMA 50 & SMA 50 is above SMA 200 · ?not · TURNED'], ['stocks above 200 or below 50', 'screen · Close is above 200 & Close is below 50 · ?or · TURNED · NEVER'], ["stocks that aren't oversold", "screen · RSI 14 is below 30 · ?aren't · TURNED"],
    ['stocks not above 200 day average', 'screen · 1D · Close is below SMA 200'], ['stocks no more than 5% below the high', 'screen · Within 5% of the 250-bar high'],
    ['stocks above their 200 day average with weekly rsi below 40', 'screen · 1W · Close is above SMA 200 & RSI 14 is below 40 · MIXED'], ['apple hits 300 and microsoft hits 500', 'alert · apple|microsoft · Close crosses 300 & Close crosses 500 · APART'],
  ]))
  it('names what it does not understand', () => all([
    ['stocks with pe ratio below 15 and rsi below 40', 'screen · RSI 14 is below 40 · ?with pe ratio below 15 · NOTE Only prices, volume and dividends are known here, not earnings or debt.'], ['find spicy stocks', 'screen · ?spicy'], ['does the golden cross work', 'screen · Golden cross · ?work'], ['stocks with low rsi', 'screen · ?low/RSI'],
  ]))
  it('finds stocks by what they pay', () => all([
    ['dividend stocks', 'screen · Pays a dividend'], ['stocks that pay dividends', 'screen · Pays a dividend'], ['dividend-paying tech stocks', 'screen · Technology · Pays a dividend'], ['oversold dividend stocks', 'screen · RSI 14 is below 30 · Pays a dividend'],
    ["stocks that don't pay dividends", 'screen · Pays no dividend'], ['stocks without dividends', 'screen · Pays no dividend'], ["tech stocks that don't pay a dividend and are above the 50-day average", 'screen · 1D · Technology · Close is above SMA 50 · Pays no dividend'],
    ['high dividend stocks', 'screen · Dividends of a year above 3% of the price · INFO High dividends are counted as more than 3% of the price in a year'], ['high-yield stocks', 'screen · Dividends of a year above 3% of the price · INFO High dividends are counted as more than 3% of the price in a year'],
    ['stocks with dividend yield above 4%', 'screen · Dividends of a year above 4% of the price'], ['dividend yield above 4%', 'screen · Dividends of a year above 4% of the price'], ['stocks yielding over 5%', 'screen · Dividends of a year above 5% of the price'], ['stocks with a dividend yield between 2 and 4%', 'screen · Dividends of a year above 2% of the price & Dividends of a year below 4% of the price'],
    ['highest dividend stocks', 'screen · Pays a dividend · Highest dividend first'], ['energy stocks sorted by dividend', 'screen · Energy · Highest dividend first'], ['which stocks pay the highest dividends', 'screen · Pays a dividend · Highest dividend first'], ['lowest dividend yield stocks', 'screen · Pays a dividend · Lowest dividend first'],
    ['dividend growth stocks', 'screen · ?dividend growth · NOTE How a dividend grew is on the report page of each stock.'], ['stocks that pay monthly dividends', 'screen · ?that pay monthly dividends · NOTE How often a stock pays is on its report page.'], ['stocks with a dividend above $2', 'screen · ?with a dividend above $2 · NOTE Dividends are compared in percent of the price, such as “dividend above 3%”.'],
    ['alert me when the 10 year yield crosses 5', 'alert · treasury yield · Close crosses 5'], ['high yield corporate bond', 'search'], ['10 year high', 'screen · 1D · Close is above the highest price of the 2500 bars before'],
  ]))
  it('puts dividends into the prices', () => all([
    ['chart KO with dividends', 'chart · KO · dividends in'], ['KO with dividends', 'chart · KO · dividends in'], ['KO dividend-adjusted weekly', 'chart · 1W · KO · dividends in'], ['Coca-Cola vs Pepsi including dividends', 'compare · Coca-Cola|Pepsi · dividends in'], ['show stocks with dividends near their 52-week high', 'screen · Pays a dividend & Within 2% of the 250-bar high'],
  ]))
  it('counts a change from a day, or over a year that is over', () => {
    all([
      ['best stocks since 2020', 'screen · 1D · Largest rise since Jan 1, 2020 first · INFO Stocks that came to the market later are at the end, without a figure'], ['worst tech stocks since March 2024', 'screen · 1D · Technology · Largest fall since Mar 1, 2024 first · INFO Stocks that came to the market later are at the end, without a figure'],
      ['stocks up more than 50% since January', 'screen · 1D · Change this year is above 50%'], ['biggest losers year to date', 'screen · 1D · Largest fall this year first'], ["this year's best stocks", 'screen · 1D · Largest rise this year first'], ['best stocks of this year', 'screen · 1D · Largest rise this year first'],
      ['stocks up 20% so far this year', 'screen · 1D · Change this year is above 20%'], ['stocks up 20% in 2026', 'screen · 1D · Change in 2026 is above 20%'], ['best stocks since mid 2022', 'screen · 1D · Largest rise since Jul 1, 2022 first · INFO Stocks that came to the market later are at the end, without a figure'], ['stocks down since late 2023', 'screen · 1D · Change since Oct 1, 2023 is below 0%'],
      ['stocks up since May 3, 2023', 'screen · 1D · Change since May 3, 2023 is above 0%'], ['stocks up since 3/15/2024', 'screen · 1D · Change since Mar 15, 2024 is above 0%'], ['stocks up since the end of 2024', 'screen · 1D · Change since Jan 1, 2025 is above 0%'],
      // Both limits are about the same time.
      ['stocks up between 10% and 20% since January', 'screen · 1D · Change this year is above 10% & Change this year is below 20%'], ['stocks up 10-20% since 2020', 'screen · 1D · Change since Jan 1, 2020 is above 10% & Change since Jan 1, 2020 is below 20%'],
      ['stocks up between 10% and 20% last month', 'screen · 1D · Change in June 2026 is above 10% & Change in June 2026 is below 20%'], ['stocks down between 5% and 15% in March 2025', 'screen · 1D · Change in March 2025 is below -5% & Change in March 2025 is above -15%'], ['stocks up 5-10% today', 'screen · Change today above 5% & Change today below 10%'], ['stocks down 10% to 20% from their high', 'screen · More than 10% below the 250-bar high & Within 20% of the 250-bar high'],
      // The time of a signal is not the one of the list, and the last list has its own.
      ['best stocks this year with a golden cross this month', 'screen · 1D · Golden cross, in the last 21 bars · Largest rise this year first · INFO “This month” is counted as the last 21 trading days'], ['biggest losers this year and this week', 'screen · 1D · Largest fall this year first · ?this week'],
      ['which stocks fell the most in 2022 and rose the most in 2023', 'screen · 1D · Largest rise in 2023 first · NOTE The list can only be in one order, so the last one counts. · INFO Stocks that came to the market later are at the end, without a figure'], ['best stocks since January sorted by performance this week', 'screen · 1D · Largest rise over 5 bars first · NOTE The list can only be in one order, so the last one counts. · INFO A week is counted as 5 trading days, up to now'],
      ['10 best stocks that rose since March', 'screen · 1D · Change since Mar 1, 2026 is above 0% · Largest rise since Mar 1, 2026 first · INFO The list is in order, so the first 10 are the ones you asked for | Stocks that came to the market later are at the end, without a figure'],
      ['best stocks in March last year', 'screen · 1D · Largest rise in March 2025 first · INFO Stocks that came to the market later are at the end, without a figure'], ['best stocks since February last year', 'screen · 1D · Largest rise since Feb 1, 2025 first · INFO Stocks that came to the market later are at the end, without a figure'], ['stocks that fell 30% in February and March 2020', 'screen · 1D · Change from Feb 1, 2020 to Mar 31, 2020 is below -30%'], ['best stocks since Sept. 2025', 'screen · 1D · Largest rise since Sep 1, 2025 first · INFO Stocks that came to the market later are at the end, without a figure'],
      ['stocks that gained 50% in 2023', 'screen · 1D · Change in 2023 is above 50%'],
      // The change of a rule orders the list only if it runs the same way, and not when the market value is asked for.
      ['top 50 stocks by market cap down 10% this month', 'screen · 1D · Change over 21 bars is below -10% · Largest market value first · INFO “This month” is counted as the last 21 trading days | The list is in order, so the first 50 are the ones you asked for'], ['best stocks that fell since March', 'screen · 1D · Change since Mar 1, 2026 is below 0% · Largest rise over 250 bars first · INFO You gave no time, so the change over the last 250 trading days counts'],
      ['20 largest tech stocks', 'screen · Technology · Largest market value first · INFO The list is in order, so the first 20 are the ones you asked for'], ['best stocks since 2020 sorted by performance', 'screen · 1D · Largest rise since Jan 1, 2020 first · INFO Stocks that came to the market later are at the end, without a figure'], ['best stocks this month sorted by performance', 'screen · 1D · Largest rise over 21 bars first · INFO A month is counted as 21 trading days, up to now'],
      // It is the same on bars of every size, so an average may choose them.
      ['stocks up 20% since March and above their 30 week average', 'screen · 1W · Change since Mar 1, 2026 is above 20% & Close is above SMA 30'],
      ['stocks down 10% to 20% from their 50-day high', 'screen · 1D · Close is more than 10% below the highest price of the last 50 bars & Close is less than 20% below the highest price of the last 50 bars'], ['stocks that fell 5% to 10% below their 50 day average', 'screen · 1D · Close is more than 5% below SMA 50 & Close is less than 10% below SMA 50'],
      ['buy Apple when RSI is below 30, sell when it falls 10% to 20% from its high', 'test · Apple · RSI 14 is below 30 · then · trail 10'],
      ['sell nvda when it drops 10 to 15% from its high and buy when it crosses above its 50 day average', 'test · 1D · nvda · Close crosses above SMA 50 · then · trail 10'],
      ['10 biggest gainers in energy stocks', 'screen · Energy · Largest rise today first · INFO The list is in order, so the first 10 are the ones you asked for'],
      ['top 10 stocks that are up this year by market cap', 'screen · 1D · Change this year is above 0% · Largest market value first · INFO The list is in order, so the first 10 are the ones you asked for'],
      ['worst stocks this month sorted by performance', 'screen · 1D · Largest fall over 21 bars first · INFO A month is counted as 21 trading days, up to now'],
      // “Over 20 days” is a time, “over the 20 day average” a line.
      ['stocks down 5% over 20 days', 'screen · 1D · Change over 20 bars is below -5% · INFO 20 days are counted as the last 20 trading days'], ['alert me when Apple is down 5% to 10% over 10 days', 'alert · 1D · Apple · Change over 10 bars is below -5% & Change over 10 bars is above -10%'],
      ['stocks with rsi below 30 largest companies', 'screen · large_cap_stocks · RSI 14 is below 30'],
      ['stocks that fell 10% to 20% from their high', 'screen · More than 10% below the 250-bar high & Within 20% of the 250-bar high'], ['alert me when Apple falls 10% to 15% from its high', 'alert · 1D · Apple · Close is more than 10% below the highest price of the last 250 bars & Close is less than 15% below the highest price of the last 250 bars'],
      ['stocks up 5% to 10% above their 50 day average', 'screen · 1D · Close is more than 5% above SMA 50 & Close is less than 10% above SMA 50'], ['stocks up 10% to 20% over the last month', 'screen · 1D · Change over 21 bars is above 10% & Change over 21 bars is below 20%'],
      // What comes after a year can begin with “that”, and it has a time of its own.
      ['best stocks of 2022 that fell in 2023', 'screen · 1D · Change in 2023 is below 0% · Largest rise in 2022 first · INFO Stocks that came to the market later are at the end, without a figure'], ['stocks up 50% in 2023 that pay a dividend', 'screen · 1D · Change in 2023 is above 50% · Pays a dividend'], ['best stocks of 2025 under $20', 'screen · 1D · Close is below 20 · Largest rise in 2025 first · INFO Stocks that came to the market later are at the end, without a figure'],
      // A time that has not begun.
      ['stocks up 10% in March 2027', 'screen · ?up 10% in March 2027'], ['best stocks in Q4 2026', 'screen · 1D · Largest rise over 250 bars first · ?in Q4 2026 · INFO You gave no time, so the change over the last 250 trading days counts'],
      ['best stocks since March sorted by market cap', 'screen · Largest market value first · NOTE The list can only be in one order, so the last one counts.'], ['largest tech stocks by market cap', 'screen · Technology · Largest market value first'], ['best stocks from 2015 to 2020', 'screen · 1D · Largest rise from Jan 1, 2015 to Dec 31, 2020 first · INFO Stocks that came to the market later are at the end, without a figure'], ['best stocks last year', 'screen · 1D · Largest rise in 2025 first · INFO Stocks that came to the market later are at the end, without a figure'], ['stocks up 10% last month', 'screen · 1D · Change in June 2026 is above 10%'],
      ['stocks that fell more than 20% in 2022 and rose more than 50% in 2023', 'screen · 1D · Change in 2022 is below -20% & Change in 2023 is above 50%'], ['best stocks in December', 'screen · 1D · Largest rise in December 2025 first · INFO Stocks that came to the market later are at the end, without a figure'],
      ['alert me when Apple is up 20% since January', 'alert · 1D · Apple · Change this year is above 20%'],
      // An alert does not see that far, and nothing is left of the rule without its time.
      ['alert me when Tesla is up 30% since 2010', 'alert · 1D · Tesla · Change since Jan 1, 2010 is above 30%'], ['stocks up 20% since 2029', 'screen · ?up 20% since 2029'],
      ['Apple since 2020', 'chart · Apple · «Since 2020»'], ['since 2020', 'chart · «Since 2020»'], ['is Apple up since 2020', 'chart · Apple · «Since 2020» · ?up'], ['Apple since mid 2022', 'chart · Apple · «Since July 2022»'],
      ['stocks with a golden cross this year', 'screen · 1D · Golden cross, in the last 124 bars · INFO “This year” is counted as the last 124 trading days'],
    ])
    // At any time of a trading day, and on the first of January.
    for (const t of [Date.UTC(2026, 6, 1, 13, 45), Date.UTC(2026, 6, 1, 15, 5), Date.UTC(2026, 11, 31, 20), Date.UTC(2027, 0, 1, 20)]) { vi.setSystemTime(t); all([['best stocks in 2026', 'screen · 1D · Largest rise in 2026 first · INFO Stocks that came to the market later are at the end, without a figure'], ['stocks up this year', 'screen · 1D · Change this year is above 0%']]) }
    vi.setSystemTime(NOW)
  })
  it('opens the splits of a stock', () => all([
    ...['when did Apple split its stock', 'has Apple ever split?', 'Apple split history', 'when was the last stock split of Apple', 'will Apple split', 'when was the last Apple split', 'did Apple have a stock split', 'did Apple do a stock split', 'is Apple planning a stock split', 'Apple 4-for-1 split', 'how many times has Apple split', 'how many stock splits has Apple had'].map((q): [string, string] => [q, 'go · report · Apple · splits']),
    ...['did the stock split', 'when will the stock split', 'did the company split', 'has it ever split', 'did it split', 'splits of the company', 'when was the last split', 'when was its last split', 'its splits', 'has its stock ever split', 'has there been a split', 'has this stock split'].map((q): [string, string] => [q, 'go · report · splits']), ['does the stock pay a dividend', 'go · report · dividends'], ['does it pay a dividend', 'go · report · dividends'], ['when was the last dividend', 'go · report · dividends'], ['IT dividend', 'go · report · IT · dividends'], ['what is its dividend', 'go · report · dividends'], ['what are its worst months', 'go · report · months'],
    ['First Solar stock split', 'go · report · First Solar · splits'], ['when was the last Apple dividend', 'go · report · Apple · dividends'],
    ['stock splits', 'search'], ['did Apple go up after the split', 'search'], ['buy Nvidia after the split', 'search'], ['Apple announced a stock split', 'search'],
  ]))
  it('opens the report of a stock at the right place', () => all([
    ['how much did KO pay in dividends last year', 'go · report · KO · dividends'], ['KO dividends 2023', 'go · report · KO · dividends'], ['dividends of Russell 2000', 'go · report · Russell 2000 · dividends'],
    ['report on Apple', 'go · report · Apple'], ['Apple report', 'go · report · Apple'], ['report', 'go · report'], ['tell me about Microsoft', 'go · report · Microsoft'], ['analyze Tesla', 'go · report · Tesla'], ['how risky is Tesla', 'go · report · Tesla'],
    ['does Coca-Cola pay a dividend', 'go · report · Coca-Cola · dividends'], ['when did KO last pay a dividend?', 'go · report · KO · dividends'], ['how much dividends does Apple pay', 'go · report · Apple · dividends'], ['dividends of Apple', 'go · report · Apple · dividends'], ['AAPL dividend yield', 'go · report · AAPL · dividends'],
    ['seasonality of Tesla', 'go · report · Tesla · months'], ['best months for Nvidia', 'go · report · Nvidia · months'], ['Tesla max drawdown', 'go · report · Tesla · falls'], ['worst drop of Netflix', 'go · report · Netflix · falls'], ['stocks like Nvidia', 'go · report · Nvidia · like'], ['stocks that move like KO', 'go · report · KO · like'],
    // No name, or more than a name.
    ['market report', 'go · market'], ['earnings report', 'search'], ['tech dividends', 'search'], ['what is a dividend', 'search'], ['best month for the market', 'search'], ['Microsoft falls', 'search'], ['tell me when Apple falls below 200', 'alert · Apple · Close crosses below 200'],
  ]))
  it('writes purchases and sales down', () => all([
    ['I bought 10 Apple at 150 on May 3, 2023', 'own · 10 · Apple · at 150 · 2023-05-03'], ['bought 10 shares of AAPL for $150.25 each on 2023-05-03', 'own · 10 · AAPL · at 150.25 · 2023-05-03'], ['sold 5 MSFT at 410 on 3/1/2024', 'own · -5 · MSFT · at 410 · 2024-03-01'], ['I own 1,200 shares of Coca-Cola bought at 58', 'own · 1200 · Coca-Cola · at 58'], ['add 20 KO at 60 to my portfolio', 'own · 20 · KO · at 60'],
    ['I bought 3 shares of berkshire hathaway for 1,500 in total on the 2nd of March 2024', 'own · 3 · berkshire hathaway · at 500 · 2024-03-02'], ["I've sold 2.5 NVDA", 'own · -2.5 · NVDA'],
    ['how is my portfolio doing', 'go · portfolio'], ['my portfolio', 'go · portfolio'], ['show my holdings', 'go · portfolio'], ['what is my portfolio worth?', 'go · portfolio'], ['portfolio', 'go · portfolio'],
    // Orders, rules and names are something else.
    ['buy 10 when rsi is below 30', 'test · RSI 14 is below 30 · then · ?10'], ['sold 10', 'search'], ['I have 3 questions', 'search'], ['I have 10 reasons to buy apple', 'search'], ['Portfolio Recovery Associates', 'search'],
  ]))
  it('puts a list in the order that was asked for', () => all([
    ['best performing stocks this month', 'screen · 1D · Largest rise over 21 bars first · INFO A month is counted as 21 trading days, up to now'], ['worst performers this week', 'screen · 1D · Largest fall over 5 bars first · INFO A week is counted as 5 trading days, up to now'],
    ["this week's top gainers", 'screen · 1D · Largest rise over 5 bars first · INFO A week is counted as 5 trading days, up to now'], ['the 20 best performing tech stocks over the last 6 months', 'screen · 1D · Technology · Largest rise over 126 bars first · INFO The list is in order, so the first 20 are the ones you asked for | 6 months are counted as 126 trading days, up to now'],
    ['best tech stocks', 'screen · 1D · Technology · Largest rise over 250 bars first · INFO You gave no time, so the change over the last 250 trading days counts'], ['best stocks over the last 20 years', 'screen · ?20 years'], ['biggest drop this month', 'screen · 1D · Largest fall over 21 bars first · INFO A month is counted as 21 trading days, up to now'],
    ['top gainers', 'screen · day_gainers'], ['top 10 gainers', 'screen · Largest rise today first · INFO The list is in order, so the first 10 are the ones you asked for'], ['most volatile tech stocks', 'screen · Technology · Most volatile first'], ['low volatility stocks', 'screen · Least volatile first'],
    ['most oversold stocks', 'screen · RSI 14 is below 30 · Lowest RSI first'], ['stocks above the 50-day average sorted by rsi', 'screen · 1D · Close is above SMA 50 · Highest RSI first'], ['find cheap stocks', 'screen · Lowest price first · INFO “Cheap” is counted by the price of one share, not by what the company earns'],
    ["stocks above last week's high", "screen · ?above/last week's high"], ['strongest stocks this month', 'screen · 1D · Largest rise over 21 bars first · INFO A month is counted as 21 trading days, up to now'], ['strongest stocks', 'screen · Strength above 89'], ['Best Buy', 'search'], ['AAPL biggest drop this month', 'search'],
  ]))
  it('knows chart patterns, candles and gaps', () => all([
    ['stocks with a double bottom', 'screen · Chart pattern: double bottom'], ['head and shoulders stocks', 'screen · Chart pattern: head and shoulders'], ['stocks in a triangle', 'screen · Chart pattern: ascending triangle or descending triangle or symmetrical triangle'], ['stocks with chart patterns', 'screen · Chart pattern: any'],
    ['stocks with a bull flag breakout', 'screen · Bull flag breaks upward · INFO It counts once the price breaks out: a steep rise, a small drift lower between parallel lines, then a close above the upper line'],
    ['alert me when AAPL forms a double top', 'alert · AAPL · Double or triple top · INFO It counts once the price breaks out: two or three highs at the same price, then a close below the low between them'],
    ['stocks forming a cup and handle', 'screen · ?cup and handle · NOTE That pattern is not looked for here. Known are double and triple tops and bottoms, head and shoulders, triangles, wedges, flags, rectangles and channels.'],
    ['stocks with a dragonfly doji', 'screen · Candle in the last 3 bars: dragonfly doji'], ['stocks with a hammer', 'screen · Hammer'], ['alert me when AAPL prints a doji', 'alert · AAPL · ?doji · NOTE That candle can only be searched for in the screener.'],
    ['stocks with an inside day', 'screen · High is below the highest price of the bar before & Low is above the lowest price of the bar before · INFO An inside bar stays within the bar before it'],
    ['stocks gapping down 3% or more today', 'screen · Gap is below -3 · INFO A gap is counted from the close before to the open'], ['alert me when NVDA gaps up', 'alert · NVDA · Open is above the highest price of the bar before · INFO A gap up is an open above the highest price of the bar before'],
    ['alert me when Gap goes up 5%', 'alert · 1D · Gap · Change over 1 bar is above 5%'], ['triangle', 'search'], ['channel', 'search'],
  ]))
  it('knows support and resistance', () => all([
    ['stocks near support', 'screen · Within 1% of support · Nearest to support first · INFO “Near” is counted as within 1% | Support is where the price turned three times or more'], ['stocks within 2% of resistance', 'screen · Within 2% of resistance · Nearest to resistance first · INFO Resistance is where the price turned three times or more'],
    ['stocks breaking resistance', 'screen · Breaks above resistance'], ['alert me when AAPL breaks below support', 'alert · AAPL · Breaks below support'], ['show AAPL with support and resistance', 'chart · AAPL · Auto Support & Resistance'],
    ['alert me when AAPL is near support', 'alert · AAPL · ?is near support · NOTE How near support is can only be searched for in the screener. An alert can watch for “breaks support”.'],
    ['buy when price breaks resistance and sell after 5 days', 'test · 1D · then · hold 5 · ?breaks resistance · NOTE Breaks of support and resistance can be searched for and watched, but not tested on past prices. · INFO “5 days” is counted as 5 trading days'],
  ]))
  it('counts how long a trade is held', () => all([
    ['buy when rsi is below 30 and sell after 5 days', 'test · 1D · RSI 14 is below 30 · then · hold 5 · INFO “5 days” is counted as 5 trading days'], ['buy spy on a golden cross and hold for 20 days', 'test · 1D · spy · Golden cross · then · hold 20 · INFO “20 days” is counted as 20 trading days'],
    ['buy when rsi is below 30, sell when rsi is above 70 or after 2 weeks', 'test · 1D · RSI 14 is below 30 · then · RSI 14 is above 70 · hold 10 · INFO “2 weeks” is counted as 10 trading days'], ['buy when rsi is below 30 and sell the next day', 'test · 1D · RSI 14 is below 30 · then · hold 1'],
    ['buy when rsi is below 30 then hold for 5 bars then sell', 'test · RSI 14 is below 30 · then · hold 5'], ['buy when macd crosses up on the 1h chart and hold for 2 days', 'test · 1h · MACD crosses above MACD Signal · then · hold 14 · INFO “2 days” is counted as 14 bars'],
    ['buy when rsi is below 30 on the weekly chart and sell after 2 days', 'test · 1W · RSI 14 is below 30 · then · ?2 days'], ['buy when rsi is below 30 and sell at 50 day average', 'test · 1D · RSI 14 is below 30 · then · Close crosses SMA 50'], ['buy when rsi is below 30 and hold until rsi is above 60', 'test · RSI 14 is below 30 · then · RSI 14 is above 60'],
    ['buy spy when it drops 2% in a day and sell when it gains 2% in a day', 'test · 1D · spy · Change over 1 bar is below -2% · then · Change over 1 bar is above 2%'], ['buy apple when it gaps up 3% and sell at the close', 'test · apple · Gap is above 3 · then · ?close · NOTE Selling at the close of the same day cannot be tested. Try “sell the next day”. · INFO A gap is counted from the close before to the open'],
  ]))
  it('tests buying and selling short in one', () => all([
    ['go long when macd crosses up, go short when macd crosses down', 'test · MACD crosses above MACD Signal · then · short MACD crosses below MACD Signal then '], ['long spy when rsi is below 30 and short when above 70', 'test · spy · RSI 14 is below 30 · then · short RSI 14 is above 70 then '],
    ['go short on a death cross and go long on a golden cross', 'test · Golden cross · then · short Death cross then '], ['short spy when rsi is above 70 and buy back when rsi is below 50', 'test · spy · short · RSI 14 is above 70 · then · RSI 14 is below 50'],
    ['buy spy when rsi below 30 and exit long when rsi above 70', 'test · spy · RSI 14 is below 30 · then · RSI 14 is above 70'],
  ]))
  it('knows which time to show or to test', () => all([
    ['nvidia versus amd this year', 'compare · nvidia|amd · «This year so far»'], ['compare walmart to target and costco over the last 3 years', 'compare · walmart|target|costco · «The last 3 years»'], ['coke and pepsi since 2020', 'compare · coke|pepsi · «Since 2020»'],
    ['tsla 5y', 'chart · tsla · «The last 5 years»'], ['jpm 3 month chart', 'chart · jpm · «The last 3 months»'], ['jpm 1 month chart', 'chart · 1M · jpm'], ['nvda between 2021 and 2023', 'chart · nvda · «From 2021 to 2023»'], ['booking between 2000 and 2050', 'alert · booking · Close is above 2000 & Close is below 2050'],
    ['show me SPY from 2007 to 2010 with the 200 day average', 'chart · 1D · SPY · SMA 200 · «From 2007 to 2010»'], ['alert me when booking is between 2000 and 2020', 'alert · booking · Close is above 2000 & Close is below 2020'],
    ['backtest golden cross on SPY over the last 10 years', 'test · SPY · Golden cross · then · Death cross · «The last 10 years» · INFO You did not say when to sell, so it is when the opposite happens'],
    ['buy AAPL when rsi below 30 and sell after 5 days since 2015', 'test · 1D · AAPL · RSI 14 is below 30 · then · hold 5 · «Since 2015» · INFO “5 days” is counted as 5 trading days'],
    ['buy tgt two days after a 52 week low', 'test · 1D · tgt · Close is below the lowest price of the 250 bars before · then · ?2 days'], ['walmart vs target from 2008 to 2012', 'compare · walmart|target · «From 2008 to 2012»'], ['compare walmart to target from march 2008 to june 2012', 'compare · walmart|target · «From March 2008 to June 2012»'], ['apple 2008-2012', 'chart · apple · «From 2008 to 2012»'], ['last 5 years', 'chart · «The last 5 years»'], ['show me this year', 'chart · «This year so far»'],
    ['Century 21', 'search'], ['Since Hardware', 'search'], ['mcdonalds and starbucks', 'search'],
  ]))
  it('counts back from now, from the start of the year and between dates', () => {
    const now = Date.UTC(2026, 2, 31, 15), day = (t: number) => new Date(t).toISOString().slice(0, 10), span = (text: string) => { const b = bounds(stretch(text)!.p, now); return [day(b.from), day(b.to), b.days, sizeFor(b.from, b.to, now)] }
    expect(span('last month')).toEqual(['2026-02-28', '2026-03-31', 0, '1h']); expect(span('last 5 days')).toEqual(['2026-03-26', '2026-03-31', 5, '15m']); expect(span('ytd')).toEqual(['2026-01-01', '2026-03-31', 0, '4h']); expect(span('this week')).toEqual(['2026-03-30', '2026-03-31', 0, '5m'])
    expect(span('since march 2020')).toEqual(['2020-03-01', '2026-03-31', 0, '1W']); expect(span('since october')).toEqual(['2025-10-01', '2026-03-31', 0, '1D']); expect(span('in 2008')).toEqual(['2008-01-01', '2008-12-31', 0, '1D']); expect(span('from 2021 to 2023')).toEqual(['2021-01-01', '2023-12-31', 0, '1D'])
    expect(span('over the last 20 years')).toEqual(['2006-03-31', '2026-03-31', 0, '1M']); expect(stretch('since yesterday')).toBe(null); expect(stretch('2 days after')).toBe(null)
  })
  it('tells once in some days from all of them', () => all([
    ['stocks with a golden cross this week', 'screen · 1D · Golden cross, in the last 5 bars · INFO “This week” is counted as the last 5 trading days'], ['stocks that recently had a golden cross', 'screen · 1D · Golden cross, in the last 5 bars · INFO “Recently” is counted as the last 5 trading days'],
    ['stocks with rsi under 30 in the last 10 days', 'screen · 1D · RSI 14 is below 30, in the last 10 bars · INFO “Last 10 days” is counted as the last 10 trading days'], ['stocks with rsi under 30 for 3 days', 'screen · 1D · RSI 14 is below 30, on each of the last 3 bars'],
    ['below the 200 day for more than 20 days', 'screen · 1D · Close is below SMA 200, on each of the last 21 bars'], ['alert me when apple closes under 300 two days in a row', 'alert · 1D · apple · Close is below 300, on each of the last 2 bars · on close'],
    ['golden cross for 3 days', 'screen · Golden cross · ?for 3 days'], ['look for 50 day crossing above 200 day', 'screen · 1D · SMA 50 crosses above SMA 200'],
  ]))
  it('reads periods however they are written', () => all([
    ['chevron from sept 2021', 'chart · chevron · «Since September 2021»'], ['backtest golden cross on spy from 2005', 'test · spy · Golden cross · then · Death cross · «Since 2005» · INFO You did not say when to sell, so it is when the opposite happens'], ['amazon from march to june 2022', 'chart · amazon · «From March 2022 to June 2022»'], ['amazon november to february 2022', 'chart · amazon · «From November 2021 to February 2022»'],
    ['netflix 2022', 'chart · netflix · «In 2022»'], ['nvda vs amd 2023', 'compare · nvda|amd · «In 2023»'], ['costco q1 2023', 'chart · costco · «From January 2023 to March 2023»'], ['home depot second half of 2022', 'chart · home depot · «From July 2022 to December 2022»'], ['ford 2019 to present', 'chart · ford · «Since 2019»'],
    ['how did tesla do in 2022', 'chart · tesla · «In 2022»'], ['performance of amazon since 2015', 'chart · amazon · «Since 2015»'], ['performance food group', 'search'], ['russell 2000', 'search'], ['autozone above 2020', 'alert · autozone · Close is above 2020'],
    ['buy aapl when rsi below 30 in 2020 and sell when rsi above 70 in 2022', 'test · aapl · RSI 14 is below 30 · then · RSI 14 is above 70 · «In 2020» · ?In 2022'], ['compare spy and qqq in 2008 and 2020', 'compare · spy|qqq · «In 2008» · ?2020'], ['aapl from 2022 to 2020', 'search'],
    ['ema 20 50 cross spy between 2010 and 2020', 'test · spy · EMA 20 crosses above EMA 50 · then · EMA 20 crosses below EMA 50 · «From 2010 to 2020» · INFO You did not say when to sell, so it is when the opposite happens'],
  ]))
  it('gives a time to every rule of a phrase', () => all([
    ['stocks above their 50 and 200 day averages for 30 days', 'screen · 1D · Close is above SMA 50, on each of the last 30 bars & Close is above SMA 200, on each of the last 30 bars'], ['stocks with rsi between 40 and 60 for 10 days', 'screen · 1D · RSI 14 is above 40, on each of the last 10 bars & RSI 14 is below 60, on each of the last 10 bars'],
    ['stocks that recently broke out', 'screen · 1D · Breaks above resistance, in the last 5 bars · INFO “Recently” is counted as the last 5 trading days'], ['stocks that recently dropped 10%', 'screen · 1D · Change over 5 bars is below -10% · INFO “Recently” is counted as the last 5 trading days'], ['stocks with an inside day yesterday', 'screen · High is below the highest price of the bar before & Low is above the lowest price of the bar before · ?yesterday · INFO An inside bar stays within the bar before it'],
    ['stocks that fell for 5 days in a row', 'screen · 1D · Close falls 5 bars in a row'], ['stocks that crossed the 200 day average this week', 'screen · 1D · Close crosses SMA 200, in the last 5 bars · INFO “This week” is counted as the last 5 trading days'], ['price crossed 50 day from above', 'screen · 1D · Close crosses below SMA 50'],
  ]))
  it('takes limits for limits and its for its', () => all([
    ['test rsi 20 80 on spy', 'test · spy · RSI 14 is below 20 · then · RSI 14 is above 80'], ['test rsi 14 60 min on spy', 'test · 1h · spy · RSI 14 is below 30 · then · RSI 14 is above 70 · INFO You gave no rules, so these are the usual ones'], ['apple with rsi 30 70', 'chart · apple · Relative Strength Index · ?30/70'], ['test bullish macd crossover on spy', 'test · spy · MACD crosses above MACD Signal · then · MACD crosses below MACD Signal · INFO You did not say when to sell, so it is when the opposite happens'],
    ["buy when it's oversold, sell when it's overbought", 'test · RSI 14 is below 30 · then · RSI 14 is above 70'], ["alert me when it's above 300", 'alert · Close is above 300'],
  ]))
  it('measures from highs, lows and averages', () => all([
    ['alert me when apple falls 10% below its 50 day average', 'alert · 1D · apple · Close is more than 10% below SMA 50'], ['between 5 and 10% above the 50 day', 'screen · 1D · Close is more than 5% above SMA 50 & Close is less than 10% above SMA 50'], ['stocks up between 5 and 10% today', 'screen · Change today above 5% & Change today below 10%'],
    ['alert me when tsla is down more than 10 percent from 52 week high', 'alert · 1D · tsla · Close is more than 10% below the highest price of the last 250 bars'], ['stocks up 50% from their lows', 'screen · 1D · Close is more than 50% above the lowest price of the last 250 bars'], ['stocks 30% below their all time high', 'screen · 1D · Close is more than 30% below the highest price of all bars'],
    ['backtest buying apple at all time highs', 'test · 1D · apple · Close is above the highest price of all bars before · then'],
    ['buy spy above the 200 day, sell when it falls 5% below the 200 day', 'test · 1D · spy · Close is above SMA 200 · then · Close is more than 5% below SMA 200'], ['buy spy when rsi is below 30, sell when it falls 5% below my entry', 'test · spy · RSI 14 is below 30 · then · stop 5'], ['buy spy when rsi below 30 sell when down 8% from the peak', 'test · spy · RSI 14 is below 30 · then · trail 8'],
    ['stocks with a rising 200 day', 'screen · 1D · SMA 200 rises 5 bars in a row · INFO “Rising” is counted as higher on each of the last 5 bars'], ['stocks up 12 days in a row', 'screen · 1D · Close rises 12 bars in a row'],
    ['buy when price is 5% below the 20 day and sell when it is above', 'test · 1D · Close is more than 5% below SMA 20 · then · Close is above SMA 20'], ['stocks near 52w high', 'screen · Within 2% of the 250-bar high'], ['52w low', 'screen · 1D · Close is below the lowest price of the 250 bars before'],
  ]))
  it('reads volume against its average, and lines of settings', () => all([
    ['stocks trading above average volume', 'screen · Volume is above Vol 20 Average'], ['buy when volume goes above average, sell when it falls below average', 'test · Volume crosses above Vol 20 Average · then · Volume crosses below Vol 20 Average'], ['volume twice the average', 'screen · RVOL 20 is above 2'], ['stocks with volume above 2 times the 50 day average', 'screen · RVOL 50 is above 2'],
    ['volume of 5m', 'screen · Volume is above 5 million'], ['nvda 5m with volume', 'chart · 5m · nvda · Volume'], ['aapl rsi 50 sma', 'chart · aapl · Relative Strength Index & SMA 50'], ['aapl rsi 14 sma 50', 'chart · aapl · RSI 14 & SMA 50'], ['tsla 5 min vwap 9 ema', 'chart · 5m · tsla · VWAP & EMA 9'],
    ['backtest donchian 55 20 on gold', 'test · 1D · gold · Close is above the highest price of the 55 bars before · then · Close is below the lowest price of the 20 bars before'],
  ]))
  it('tells a list from an alert, and an order from a list', () => all([
    ['let me know which stocks are oversold', 'screen · RSI 14 is below 30'], ['tell me apple shares above 300', 'alert · apple · Close is above 300'], ['let me know as soon as stocks are oversold', 'alert · RSI 14 is below 30 · NOTE This would watch one symbol, here the one on the chart. To look through all stocks, ask for “stocks with …”.'],
    ['buy golden cross, sell death cross', 'test · Golden cross · then · Death cross'], ['buy hammer stop 3% target 6%', 'test · Hammer · then · stop 3 · target 6'], ['strong buy stocks with golden cross', 'screen · Golden cross · Rated Strong buy'], ['best buy golden cross', 'alert · best buy · Golden cross'], ['enter on golden cross exit on death cross', 'test · Golden cross · then · Death cross'],
  ]))
  it('understands the everyday words for what a stock does', () => all([
    ['stocks that fell the most this week', 'screen · 1D · Largest fall over 5 bars first · INFO A week is counted as 5 trading days, up to now'], ['tech gainers', 'screen · Technology · Largest rise today first'], ['large cap tech stocks', 'screen · Technology · Largest market value first'], ['biggest companies', 'screen · large_cap_stocks'],
    ['stocks breaking out', 'screen · Breaks above resistance'], ['alert me when TSLA breaks out', 'alert · TSLA · Breaks above resistance'], ['alert me when AAPL breaks out above 350', 'alert · AAPL · Close crosses above 350'], ['alert me when apple breaks down 300', 'alert · apple · Close crosses below 300'], ['breakout', 'search'],
    ['stocks about to break out', 'screen · Within 1% of resistance · Nearest to resistance first · INFO “About to break out” is counted as within 1% below resistance'], ['stocks with the biggest drop from their high', 'screen · Farthest below the high first'], ['stocks going sideways', 'screen · ADX 14 is below 20 · INFO Going sideways is counted as an ADX below 20'],
    ['bullish tech stocks', 'screen · Technology · Rated Buy or Strong buy'], ['bearish engulfing stocks', 'screen · Bearish engulfing'], ['Flat Glass', 'search'], ['Value Line', 'search'],
    ['apple stock price', 'chart · apple'], ['how is apple doing', 'chart · apple'], ['show me apple price', 'chart · apple'], ['T. Rowe Price', 'search'], ['apple price 300', 'search'],
  ]))
  it('sends questions about the market to its pages, and promises nothing', () => all([
    ['how is the market doing', 'go · market'], ['strongest sectors this week', 'go · market'], ['show me the heatmap', 'go · heatmap'], ['MarketAxess', 'search'],
    ['best tech stocks to buy now', 'screen · Technology · Rated Strong buy · NOTE Nobody can tell which stocks will rise. This lists the ones that 26 averages and oscillators rate Strong buy today. In the past, such stocks did no better than others.'], ['should I buy AAPL', 'search'],
  ]))
  it('keeps each number with its own subject', () => all([
    ['stocks under $20, rsi below 30', 'screen · Close is below 20 & RSI 14 is below 30'],
    ['stocks above 100, adx above 25', 'screen · Close is above 100 & ADX 14 is above 25'],
    ['alert me when apple is above 350, rsi above 70', 'alert · apple · Close is above 350 & RSI 14 is above 70'],
    ['buy apple when rsi is below 30 and sell above 350', 'test · apple · RSI 14 is below 30 · then · Close is above 350'],
    ['market cap between 50 and 100 billion', 'screen · Market value above 50 billion & Market value below 100 billion'],
    ['stocks with volume between 5 and 10 million', 'screen · Volume is above 5 million & Volume is below 10 million'],
    ['stocks with market cap over 1,000 billion', 'screen · Market value above 1 trillion'],
    ['stocks with SMA 50 above 200', 'screen · SMA 50 is above SMA 200'],
    ['stocks above the 200-week average', 'screen · 1W · Close is above SMA 200'],
  ]))
  it('does not put the limits of two stocks on both', () => all([
    ['alert me when AAPL is above 350 and MSFT is above 500', 'alert · AAPL|MSFT · Close is above 350 & Close is above 500 · APART'],
    ['alert me when nasdaq falls below 20000 and dow falls below 40000', 'alert · NASDAQ|DOW · Close crosses below 20000 & Close crosses below 40000 · APART'],
    ['when AAPL is above 350 and MSFT is above 500 alert me', 'alert · AAPL|MSFT · Close is above 350 & Close is above 500 · APART'],
    ['alert me when AAPL and MSFT fall below their 200 day average', 'alert · 1D · AAPL|MSFT · Close crosses below SMA 200'],
  ]))
  it('says how it counts, and what it cannot do', () => all([
    ['stocks at an all time high', 'screen · 1D · Close is above the highest price of all bars before'],
    ['alert me when apple hits an all time high', 'alert · apple · ?all time high · NOTE All-time highs are only known in the screener and in strategy tests. Say “52-week high” instead.'],
    ['stocks up $5 today', 'screen · ?up $5 · NOTE Moves are counted in percent here, not in dollars or points.'],
    ['biotech stocks above the 200 day average', 'screen · 1D · Healthcare · Close is above SMA 200 · NOTE “biotech” is taken for the whole sector, Healthcare.'],
    ['stocks up 10% this year', 'screen · 1D · Change this year is above 10%'],
    ['stocks with RSI above 120', 'screen · RSI 14 is above 120 · NOTE RSI only goes from 0 to 100.'],
    ['buy when rsi is below 30 and above 70', 'test · RSI 14 is below 30 & RSI 14 is above 70 · then · NEVER'],
    ['stocks with rsi below 30 and above 70', 'screen · RSI 14 is below 30 & RSI 14 is above 70 · NEVER'],
    ['stocks up 5 days in a row', 'screen · 1D · Close rises 5 bars in a row'],
  ]))
  it('uses the usual rules when a test names none', () => all([
    ['test rsi on apple', 'test · apple · RSI 14 is below 30 · then · RSI 14 is above 70 · INFO You gave no rules, so these are the usual ones'],
    ['backtest macd on TSLA', 'test · TSLA · MACD: MACD crosses above signal · then · MACD: MACD crosses below signal · INFO You gave no rules, so these are the usual ones'],
    ['test bollinger bands on SPY', 'test · SPY · Close is below BB 20 Lower · then · Close is above BB 20 Basis · INFO You gave no rules, so these are the usual ones'],
    ['test supertrend on NVDA', 'test · NVDA · Supertrend: Flips to uptrend · then · Supertrend: Flips to downtrend · INFO You gave no rules, so these are the usual ones'],
    ['RSI 30/70 on QQQ', 'test · QQQ · RSI 14 is below 30 · then · RSI 14 is above 70'],
    ['test RSI 30/70 on QQQ with a 5% stop', 'test · QQQ · RSI 14 is below 30 · then · RSI 14 is above 70 · stop 5'],
    ['AAPL rsi 30/70', 'test · AAPL · RSI 14 is below 30 · then · RSI 14 is above 70'],
    ['golden cross strategy on SPY', 'test · SPY · Golden cross · then · Death cross · INFO You did not say when to sell, so it is when the opposite happens'],
    ['macd strategy on AAPL', 'test · AAPL · MACD: MACD crosses above signal · then · MACD: MACD crosses below signal · INFO You gave no rules, so these are the usual ones'],
    ['buy on a 20 day high and sell on a 10 day low', 'test · 1D · Close is above the highest price of the 20 bars before · then · Close is below the lowest price of the 10 bars before'],
    ['what if i bought spy when rsi was below 30 and sold when it was above 70', 'test · spy · RSI 14 is below 30 · then · RSI 14 is above 70'],
  ]))
  it('measures the distance from an average', () => all([
    ['stocks more than 10% above their 200 day average', 'screen · 1D · Close is more than 10% above SMA 200'],
    ['stocks within 5% of the 200 day average', 'screen · 1D · Close is less than 5% below SMA 200 & Close is less than 5% above SMA 200'],
    ['stocks near their 50 day average', 'screen · 1D · Close is less than 2% below SMA 50 & Close is less than 2% above SMA 50 · INFO “Near” is counted as within 2%'],
    ['stocks less than 5% above their 200 day average', 'screen · 1D · Close is above SMA 200 & Close is less than 5% above SMA 200'],
    ['stocks above their 50 day average by more than 10%', 'screen · 1D · Close is more than 10% above SMA 50'],
    ['alert me when apple is 10% below ema 50', 'alert · apple · Close is more than 10% below EMA 50'],
    ['stocks touching their 200 day average', 'screen · 1D · Low is below SMA 200 & High is above SMA 200'],
    ['stocks touching the lower bollinger band', 'screen · Low is below BB 20 Lower'],
    ['buy when the price is 5% below the 20 day average and sell when it is above the 20 day average', 'test · 1D · Close is more than 5% below SMA 20 · then · Close is above SMA 20'],
  ]))
  it('reads short alerts and everyday verbs', () => all([
    ['alert AAPL 350', 'alert · AAPL · Close crosses 350'],
    ['alert me when tesla is at 400', 'alert · tesla · Close crosses 400'],
    ['alert me every time apple crosses above its 50 day average', 'alert · 1D · apple · Close crosses above SMA 50 · every time'],
    ['alert me when NVDA loses the 50 day average', 'alert · 1D · NVDA · Close crosses below SMA 50'],
    ['alert me when NVDA reclaims the 200 day average', 'alert · 1D · NVDA · Close crosses above SMA 200'],
    ['stocks above their 20, 50 and 200 day averages', 'screen · 1D · Close is above SMA 20 & Close is above SMA 50 & Close is above SMA 200'],
    ['stocks with the 20 day average above the 50 day average above the 200 day average', 'screen · 1D · SMA 20 is above SMA 50 & SMA 50 is above SMA 200'],
  ]))
  it('never fails, whatever is typed', () => {
    const w = 'rsi above below 50 200 day average the crosses with stocks buy sell when alert me and or , % $ macd signal between up down today this week - ( ) & within of high NOW 15m weekly compare vs .5 1e9 -3 “x” é 日本 <= > =='.split(' ')
    let a = 7; const r = () => (a = (a * 48271) % 2147483647) / 2147483647
    const b: Bar[] = Array.from({ length: 300 }, (_, i) => ({ t: i * 864e5, o: 100 + Math.sin(i / 9) * 9, h: 112, l: 88, c: 100 + Math.sin(i / 9 + 0.2) * 9, v: 1000 + i })), ev = new CondEval(b, 864e5)
    for (let k = 0; k < 4000; k++) { const t = Array.from({ length: 2 + Math.floor(r() * 12) }, () => w[Math.floor(r() * w.length)]).join(' '), q = ask(t); if (q) for (const c of 'conds' in q ? q.conds : 'buy' in q ? [...q.buy, ...q.sell] : []) { expect(tell(c)).not.toMatch(/NaN|undefined/); ev.run(c) } }
    expect(ask('a '.repeat(5000))).toBeNull()
  }, 60000)

  it('takes no time or chart pattern for a company, and a low dividend for one that is paid', () => {
    for (const q of ['day', 'week', 'month', 'quarter', 'year']) expect(ask(`biggest drop of the ${q}`)).toMatchObject({ k: 'screen' })
    expect(ask('stocks trading with a double bottom')).toMatchObject({ k: 'screen', also: [{ k: 'pattern' }] }); expect(ask('best month of the year')).toBeNull(); expect(ask('report on Schwab U.S. Dividend Equity ETF')).toMatchObject({ k: 'go', view: 'report' }); expect(ask('biggest drop of Tesla')).toMatchObject({ k: 'go', view: 'report', part: 'falls', names: ['Tesla'] })
    for (const q of ['stocks that pay a dividend below 2%', 'stocks paying less than 2%', 'stocks with a dividend under 2%']) expect(ask(q)).toMatchObject({ also: [{ k: 'yield', op: '<', v: 2 }, { k: 'yield', op: '>', v: 0 }] }); expect(ask("stocks that don't pay dividends")).toMatchObject({ also: [{ k: 'yield', op: '<', v: 0.01 }] })
    for (const q of ['which stocks pay dividends monthly', 'stocks paying dividends weekly', 'stocks that pay dividends every month']) { const a = ask(q)!; expect(a.interval).toBeUndefined(); expect(a.notes?.[0]).toContain('How often a stock pays') }
  })

  it('draws the chart the way it is asked for', () => {
    const look = (q: string) => { const a = ask(q); return a?.k === 'chart' ? [a.names.join(), a.look?.type, a.look?.log, a.interval] : a && a.k }
    expect(look('renko chart of KO')).toEqual(['KO', 'renko', undefined, undefined]); expect(look('Apple in heikin ashi weekly')).toEqual(['Apple', 'heikin', undefined, '1W']); expect(look('show me a point and figure chart of Ford')).toEqual(['Ford', 'pnf', undefined, undefined])
    expect(look('line chart of Apple since 2015 on a log scale')).toEqual(['Apple', 'line', true, undefined]); expect(look('nvda candles weekly log scale')).toEqual(['nvda', undefined, true, '1W']); expect(look('switch to heikin ashi')).toEqual(['', 'heikin', undefined, undefined]); expect(look('Apple and Microsoft as line charts')).toEqual(['Apple,Microsoft', 'line', undefined, undefined])
    expect(look('candlestick patterns on Apple')).toEqual(['Apple', undefined, undefined, undefined]); for (const q of ['Bar Harbor', 'buy when heikin ashi turns green', 'Target']) expect(look(q)).toBeNull(); expect(look('stocks with a bullish candlestick')).toBe('screen')
  })
  it('reads names that hold a word for a chart, and purchases that are none', () => {
    const names = (t: string) => { const a = ask(t); return a && 'names' in a ? [a.names.join(), a.k === 'chart' ? a.look?.type : undefined] : a?.k ?? null }
    expect(names('Iron Mountain chart')).toEqual(['Iron Mountain', undefined]); expect(names('Old Dominion Freight Line chart')).toEqual(['Old Dominion Freight Line', undefined]); expect(names('mountain chart of Apple')).toEqual(['Apple', 'area']); expect(names('Iron Mountain mountain chart')).toEqual(['Iron Mountain', 'area'])
    for (const t of ['I have 5000 in SPY', 'I have 1000 in Apple', 'I own 5 S&P stocks']) expect(ask(t)?.k).not.toBe('own')
    const own = (t: string) => { const a = ask(t); return a?.k === 'own' ? [a.qty, a.names[0], !!a.kind] : null }
    expect(own('I own 3 steel stocks')).toEqual([3, 'steel', true]); expect(own('I have 3 brokers')).toEqual([3, 'brokers', true]); expect(own('I own 3 Apple stocks')).toEqual([3, 'Apple', false]); expect(own('i own 3 tesla shares')).toEqual([3, 'tesla', false]); expect(own('I bought 10 shares in Apple')).toEqual([10, 'Apple', false])
  })
  it('gives "far", "well" and "just" a number, and says which', () => {
    const c = (t: string) => { const a = ask(t) as Extract<Ask, { k: 'screen' }>; return [a.conds.map(tell), a.also, a.unread, a.info?.length ?? 0] }
    expect(c('stocks far below the 200-day average')).toEqual([['Close is more than 15% below SMA 200'], [], [], 1])
    expect(c('stocks just above the 50-day average')).toEqual([['Close is above SMA 50', 'Close is less than 2% above SMA 50'], [], [], 1])
    expect(c('stocks well above their 50 and 200-day averages')[0]).toEqual(['Close is more than 8% above SMA 50', 'Close is more than 15% above SMA 200'])
    expect(c('stocks far below their 52-week high')).toEqual([[], [{ k: 'hi', op: '<', v: -20 }], [], 1]); expect(c('stocks above the 200-day average')[3]).toBe(0)
    // What has no number of its own is named as not understood.
    expect(c('stocks just below their 52-week high')).toEqual([[], [{ k: 'hi', op: '>', v: -2 }], [], 0]); expect(c('stocks just above their 52-week low')).toEqual([['Close is less than 2% above the lowest price of the last 250 bars'], [], [], 0])
    const al = (t: string) => { const a = ask(t) as Extract<Ask, { k: 'alert' }>; return [a.conds.map(tell), a.unread] }
    expect(al('alert me when Tesla trades just below 300')).toEqual([['Close is below 300'], ['just']]); for (const v of ['falls', 'drops', 'goes', 'slips back']) expect(al(`alert me when Apple ${v} well below the 50-day average`)).toEqual([['Close is more than 8% below SMA 50'], []])
    expect(al('alert me when Apple falls below the 50-day average')).toEqual([['Close crosses below SMA 50'], []])
    expect(c('stocks far above vwap')[2]).toEqual(['far']); expect(c('stocks with RSI well below 30')[2]).toEqual(['well'])
  })
  it('reads "near" and "just" with a distance, a number of days or a crossing', () => all([
    ['stocks just below the high of the last 20 days', 'screen · 1D · Close is less than 2% below the highest price of the last 20 bars'],
    ['stocks near the 20-day high', 'screen · 1D · Close is less than 2% below the highest price of the last 20 bars'],
    ['stocks just below the high of today', 'screen · ?below/high'],
    ['stocks just 5% below their 52-week high', 'screen · Within 5% of the 250-bar high'],
    ['stocks 5% below their 52-week high', 'screen · More than 5% below the 250-bar high'],
    ['stocks just 2% above the 200-day average', 'screen · 1D · Close is above SMA 200 & Close is less than 2% above SMA 200'],
    ['stocks that have just crossed above the 50-day average', 'screen · 1D · Close crosses above SMA 50'],
    ['alert me when Apple rises just above 300', 'alert · Apple · Close crosses above 300 · ?just'],
    ['alert me when Apple is just below 300', 'alert · Apple · Close is below 300 · ?just'],
    ['stocks that rise just over 5% today', 'screen · ?just over 5%/rise'],
    ['Iron Mountain charts', 'chart · Iron Mountain'], ['IRON MOUNTAIN CHART', 'chart · IRON MOUNTAIN'], ['tesla graph', 'chart · tesla'], ['weekly graph of Nvidia', 'chart · 1W · Nvidia'], ['CHART AAPL', 'chart · AAPL'], ['GRAPH OF KO', 'chart · KO'], ['graph of KO vs PEP', 'compare · KO|PEP'], ['compare KO and PEP charts', 'compare · KO|PEP'],
  ]))
  it('knows companies with a word such as energy in their names', () => {
    for (const [t, n] of [['report on Duke Energy', 'Duke Energy'], ['does CVS Health pay a dividend', 'CVS Health'], ['stocks like Micron Technology', 'Micron Technology'], ['report on LOW', 'LOW'], ["seasonality of Lowe's Companies", "Lowe's Companies"]]) expect([t, ask(t)]).toMatchObject([t, { k: 'go', view: 'report', names: [n] }])
    for (const t of ['report on energy', 'report on technology', 'stocks like banks', 'report on energy companies', 'report on a', 'does energy pay a dividend']) expect([t, (ask(t) as { names?: string[] } | null)?.names ?? []]).toEqual([t, []])
    for (const [t, n] of [['bought 10 AT&T at 20', 'AT&T'], ['bought 10 Eli Lilly and Company at 500', 'Eli Lilly and Company'], ['bought 10 Dominion Energy at 50', 'Dominion Energy'], ['I own 20 Target at 100', 'Target']]) expect([t, ask(t)]).toMatchObject([t, { k: 'own', names: [n] }])
  })
  it('takes no ordinary sentence for a purchase, and no question for a wish', () => {
    for (const t of ['I own 5 energy stocks', 'I have 5 stocks in tech', 'I have 100 shares', 'I own 5 dividend stocks', 'bought 10 Apple and Microsoft']) expect([t, ask(t)?.k === 'own']).toEqual([t, false])
    expect(['what is a renko chart', 'how does a kagi chart work', 'explain heikin ashi candles'].map(ask)).toEqual([null, null, null]); expect(ask('renko chart of KO')).toMatchObject({ k: 'chart', look: { type: 'renko' } })
  })
})
