/** Scripts that new users start with. Each one shows a different part of the language. */
export const EXAMPLES: { name: string; source: string }[] = [
  { name: 'EMA cross with alerts', source: `//@version=5
indicator("EMA cross with alerts", overlay=true)
fastLen = input.int(12, "Fast", minval=1)
slowLen = input.int(26, "Slow", minval=1)

fast = ta.ema(close, fastLen)
slow = ta.ema(close, slowLen)
up = ta.crossover(fast, slow)
dn = ta.crossunder(fast, slow)

p1 = plot(fast, "Fast", color=color.aqua)
p2 = plot(slow, "Slow", color=color.orange)
fill(p1, p2, color=fast > slow ? color.new(color.teal, 85) : color.new(color.red, 85))

plotshape(up, "Buy", shape.triangleup, location.belowbar, color.teal, text="Buy")
plotshape(dn, "Sell", shape.triangledown, location.abovebar, color.red, text="Sell")
alertcondition(up, "EMA cross up")
alertcondition(dn, "EMA cross down")
` },
  { name: 'ATR breakout strategy', source: `//@version=5
strategy("ATR breakout strategy", overlay=true, initial_capital=10000, default_qty_type=strategy.percent_of_equity, default_qty_value=100, commission_value=0.1)
len    = input.int(20, "Channel length", minval=2)
stopX  = input.float(2.0, "Stop in ATRs", step=0.1)
takeX  = input.float(4.0, "Target in ATRs", step=0.1)
trendL = input.int(100, "Trend EMA", minval=1)

atr   = ta.atr(14)
trend = ta.ema(close, trendL)
hi    = ta.highest(high, len)[1]
lo    = ta.lowest(low, len)[1]

if close > hi and close > trend and strategy.position_size <= 0
    strategy.entry("Long", strategy.long)
    strategy.exit("Exit", "Long", stop=close - stopX * atr, limit=close + takeX * atr)
if close < lo and close < trend and strategy.position_size >= 0
    strategy.entry("Short", strategy.short)
    strategy.exit("Exit", "Short", stop=close + stopX * atr, limit=close - takeX * atr)

plot(hi, "Upper", color=color.new(color.teal, 40))
plot(lo, "Lower", color=color.new(color.red, 40))
plot(trend, "Trend", color=color.gray)
` },
  { name: 'Higher timeframe trend', source: `//@version=5
indicator("Higher timeframe trend", overlay=true)
tf  = input.string("4h", "Timeframe", options=["1h", "4h", "1D", "1W"])
len = input.int(20, "EMA length")

htf = request.security(syminfo.tickerid, tf, ta.ema(close, len))
plot(htf, "HTF EMA", color=close > htf ? color.teal : color.red, linewidth=2, style=plot.style_stepline)
bgcolor(close > htf ? color.new(color.teal, 94) : color.new(color.red, 94))
` },
  { name: 'Adaptive RSI zones', source: `//@version=5
indicator("Adaptive RSI zones")
len  = input.int(14, "RSI length")
look = input.int(100, "Zone lookback")

r    = ta.rsi(close, len)
mid  = ta.sma(r, look)
dev  = ta.stdev(r, look)
top  = mid + 1.5 * dev
bot  = mid - 1.5 * dev

// Count how long RSI has stayed outside its own normal range
var int streak = 0
if r > top or r < bot
    streak += 1
else
    streak := 0

plot(r, "RSI", color=r > top ? color.red : r < bot ? color.teal : color.purple)
a = plot(top, "Upper zone", color=color.new(color.gray, 50))
b = plot(bot, "Lower zone", color=color.new(color.gray, 50))
fill(a, b, color=color.new(color.purple, 94))
alertcondition(streak == 3, "RSI stretched for 3 bars")
` },
]
