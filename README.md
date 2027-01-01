# TA Vision

A free charting and technical analysis site that runs in your browser. There is no account, no paid plan and no limit on charts, indicators, alerts or layouts.

![TA Vision with automatic support, resistance and chart patterns](docs/screenshot.png)

The picture shows the built-in simulated market.

## Start it

You need Node.js 20 or later.

```sh
npm install
npm run build
npm start
```

Open <http://localhost:8080>. For development, run `npm run dev` and `npm start -- --port 8787` side by side.

## What you get

| Usually paid for | Here |
|---|---|
| More indicators per chart | 105 built in, as many at once as you like, also on a higher timeframe or on another indicator |
| Automatic analysis | Support and resistance, trendlines, chart patterns with targets, candlestick patterns, divergences, market structure, Fibonacci, anchored VWAP, signals, ratings and regime |
| Multi-chart layouts | 14 grids, 1 to 16 charts, with linked symbol, interval, crosshair and time |
| Custom and second intervals | Any length, such as `7m`, `3h` or `10s` (seconds depend on the source) |
| Advanced chart types | Renko, Kagi, line break, point and figure, range bars, volume footprint, Heikin Ashi and more |
| Volume tools | Volume profile, market profile, footprint, plus order book and live trades for Binance |
| Bar replay | On any interval, with practice trades |
| Alerts | Unlimited, on price, drawings, indicators or several conditions, with webhooks |
| Strategy testing | Ready-made, rule-based or scripted strategies, with fees, slippage and an optimiser |
| Scripts | A Pine-style language for your own indicators and strategies |
| Formulas | Spreads and ratios, such as `BINANCE:BTCUSDT / BINANCE:ETHUSDT` |
| Export | CSV, pictures and backup files |

It also has a screener, a heatmap, paper trading, watchlists, more than 40 drawing tools, light and dark themes, and share links that hold the whole layout.

## Where prices come from

| Source | Markets | Needs |
|---|---|---|
| Binance, Coinbase, Kraken | Crypto, some currencies | Nothing. The browser connects to the exchange directly |
| Yahoo Finance | Stocks, indices, funds, futures, currencies | The small proxy that `npm start` runs for you |
| Twelve Data | Stocks, currencies | Your own free key, in Settings |
| Simulated | Invented prices for practice | Nothing. Always labelled |

If a source fails, the chart says so. It never swaps in simulated prices.

## Limits

- **Stock prices may be delayed.** Real-time exchange feeds cost money. The Yahoo endpoints are unofficial, can change without notice, and have their own terms, so check those before you run a public site.
- **Alerts need an open tab.** There is no server to watch prices for you. When you come back, price alerts that were hit while you were away are reported as missed.
- **The script language is a subset of Pine Script.** Many simple scripts work as they are. Unsupported functions give an error with the line number.
- **Buy and sell volume is exact only on Binance.** Other sources do not publish it, so there it is estimated from each bar's shape.
- **Kraken gives the last 720 bars** of each interval. The other crypto sources go back much further.
- **Some exchanges block some countries.** Binance is the usual case. Coinbase and Kraken are alternatives.
- **Your data stays in your browser.** Clearing site data removes it, so use Settings to save a backup.
- **There is no live trading**, and no social network, news or company accounts.
- Patterns, ratings and signals are calculations on past prices. They are not financial advice.

## Put it online

**Your own server:** run `npm run build`, then `npm start -- --host 0.0.0.0 --port 8080` behind HTTPS.

**Static hosting:** upload `dist`. Crypto works straight away. For stocks, deploy `server/worker.mjs` as a free Cloudflare Worker (the command is at the top of that file) and enter its address in Settings.

**GitHub Pages:** in the repository settings, set Pages to use GitHub Actions, then run the Publish workflow. Pages on a private repository needs a paid GitHub plan.

`npm run build:single` makes one HTML file that runs on simulated data.

## Code

| Folder | Contents |
|---|---|
| `src/engine` | Indicators, automatic analysis, chart types, strategy tester and script language. No browser code |
| `src/data` | Price sources and the shared feed |
| `src/chart` | The canvas chart and drawing tools |
| `src/state` | Saved state, alerts, paper trading, replay and sharing |
| `src/ui` | The screens |
| `server` | Static server and stock proxy |
| `tests` | `npm test`. Core indicators are compared with TA-Lib results |
