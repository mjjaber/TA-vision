# TA Vision

A free charting and technical analysis site for stocks, funds and indices. It runs in your browser. There is no account, no paid plan and no limit on charts, indicators, alerts or layouts.

![TA Vision with automatic support, resistance and chart patterns](docs/screenshot.png)

The picture shows the built-in simulated market.

## Start it

You need Node.js 20.19 or later, or 22.12 or later.

```sh
npm install
npm run build
npm start
```

Open <http://localhost:8080>. For development, run `npm run dev` and `npm start -- --port 8787` side by side.

## What you get

| Usually paid for | Here |
|---|---|
| More indicators per chart | 112 built in, as many at once as you like, also on a higher timeframe or on another indicator |
| Automatic analysis | Support and resistance, trendlines, chart patterns with targets, candlestick patterns, divergences, market structure, Fibonacci, anchored VWAP, signals, ratings, regime and the expected range |
| Tested signals | 48 chart signals, each tested on the past prices of about 500 companies against the average company, 5, 20 and 60 days later. The result is shown even when there is “no clear difference” |
| Report for each stock | Its price, returns, falls, months and dividends in plain words and pictures, next to the whole market, with its share splits and spin-offs, the stocks that move most like it, and the moments in the past that looked most like today. The page also says how little the last two help to see ahead |
| Dividends and splits | Marked on the chart. One click on “D” lowers older prices by the dividends paid since, so that the chart shows the real return. Also a dividend column and filter in the screener |
| Portfolio | Enter or paste what you bought and sold, or write `I bought 10 Apple at 150 on May 3, 2023`. It shows the gain with dividends, the dividends of each year, the yearly rate, what the same money in the S&P 500 would have done, and which stock brings how much of the risk. Share splits and spin-offs are taken care of. Files of most US brokers can be opened as they are, and lists that name the company instead of its ticker too. It stays in your browser |
| Market page | A written briefing for the day, breadth, sectors, unusual moves, strength ranks, and every signal of the day with its record |
| Requests in plain English | `tech stocks above the 200-day average with RSI below 40`, `alert me when Apple closes above 350`, `buy SPY when it breaks above the 20-day high, sell when it breaks below the 10-day low`. Also `stocks within 5% of the 200-day average`, `best performing stocks this month`, `tech stocks up more than 50% since January`, `best stocks since 2020`, `stocks that fell more than 20% in 2022 and rose more than 50% in 2023`, `20 largest tech stocks`, `stocks with a double bottom`, `stocks near support`, `stocks with a golden cross this week`, `stocks down 30% from their high`, `compare Apple and Microsoft since 2020`, `buy when RSI is below 30 and sell after 5 days`, `high dividend stocks above the 200-day average`, `compare Coca-Cola and Pepsi since 2010 with dividends`, `does Coca-Cola pay a dividend`, `when did Apple split its stock`, `stocks that move like KO`, `renko chart of Ford`, `Apple weekly on a log scale`, or just `test the golden cross on SPY over the last 10 years`, which uses the usual rules. Press Ctrl + K. It shows how it read your words before anything happens. No AI service is involved |
| Multi-chart layouts | 14 grids, 1 to 16 charts, with linked symbol, interval, crosshair and time |
| Custom intervals | Such as `7m` or `3h`. The site on GitHub Pages starts at 5 minutes, your own server at 1 |
| Advanced chart types | Renko, Kagi, line break, point and figure, range bars, volume footprint, Heikin Ashi and more |
| Volume tools | Volume profile, market profile and footprint |
| Market overview | A heatmap by sector, and a screener with market value, ratings, chart patterns, the change over a week to a year, and your own rules, for now, for any of the last days or for each of them |
| Bar replay | On any interval, with practice trades |
| Alerts | Unlimited, on price, drawings, indicators, the change since any day, or several conditions, with webhooks and notifications, also on phones |
| Strategy testing | Ready-made, rule-based or scripted strategies, long and short, over any period you choose, with stops, a limit on how long a trade is held, fees, slippage and an optimiser |
| Scripts | A Pine-style language for your own indicators and strategies |
| Formulas | Spreads and ratios, such as `AAPL / MSFT` |
| Export | CSV, pictures and backup files |
| App | Install it from the menu of your browser, and it opens in its own window or from the home screen of a phone. It is the same site, always the newest version, and it needs the internet |

It also has paper trading, watchlists, more than 40 drawing tools, light and dark themes, and share links that hold the whole layout.

## Where prices come from

| Source | Markets | Needs |
|---|---|---|
| Yahoo Finance, collected | The 500 largest US companies, and the main funds and indices | Nothing. GitHub collects them about once an hour while the US market is open, for the site on GitHub Pages |
| Yahoo Finance, live | Stocks, funds and indices worldwide | The small server that comes with this project, because web pages may not ask Yahoo directly |
| Twelve Data | Stocks and funds | Your own free key, in Settings |
| Simulated | Invented companies for practice | Nothing. Always labelled |

If a source fails, the chart says so. It never swaps in simulated prices.

## Limits

- **Stock prices may be delayed.** On GitHub Pages they can be an hour old, or more when GitHub starts a run late. The chart shows from when they are. With the small server they follow the market, some exchanges with a delay of 15 minutes. Real-time exchange feeds cost money. The Yahoo endpoints are unofficial, can change without notice, and have their own terms, so check those before you run a public site.
- **Alerts need an open tab.** There is no server to watch prices for you, and a phone stops pages and apps like this one soon after you leave them. They are as fresh as the prices, but a level that was only touched between two updates counts too. When you come back, price alerts that were hit while you were away are reported as missed.
- **The script language is a subset of Pine Script.** Many simple scripts work as they are. Unsupported functions give an error with the line number.
- **Short intervals go back a limited time.** Yahoo keeps about 7 days of 1-minute bars, 59 days of 5 to 30 minutes and 2 years of hourly bars. Daily bars go back decades.
- **Buy and sell volume is an estimate.** Free stock data does not say which trades were buys, so footprints and volume delta are worked out from finer bars and their shape.
- **There is no order book and no list of single trades.** Exchanges charge for both.
- **Your data stays in your browser.** Clearing site data removes it, so use Settings to save a backup.
- **There is no live trading**, and no social network, news or company accounts.
- **Most signals do not help.** The signal test measures it, and with the prices up to the end of 2026 none of the 48 clearly did what it promises. Companies that failed are missing from it, because the list holds today’s largest, and costs and dividends are left out.
- **The report looks back, not ahead.** Stocks that moved in the same way as today rose afterwards in about half of all cases, as stocks do anyway. Good months of the past were no better than others later. The dividend yield is what was paid in the last year without special payments, compared with the latest price, not a promise. Dates of coming dividends, earnings and debts are not known here. For some foreign companies, such as Toyota and Sony, the free source has no dividends after March 2025, and the report says so.
- **The free source has mistakes about spin-offs.** When a company hands out a part of itself, the source sometimes leaves it out or lists it as a dividend. `src/engine/mend.ts` corrects about 70 such events of the companies here, by what the part was worth on its first day. A new one that the source leaves out looks like a fall in price until it is added there, and money that foreign companies gave back with fewer shares can be missing.
- **The portfolio leaves out taxes, fees and currencies.** All amounts are added up as they are, and rows of a file in another currency than US dollars are not read. When a company hands out a part of itself, the value on that day counts as received. Whoever kept the new shares enters them as a purchase of that day. In files of brokers, rows that are no purchase and no sale are named and left out, such as shares moved from another broker. If a file has both the purchases and the holdings, only the purchases count. A file often goes back only some years, so add older purchases yourself. Its risk is that of today’s mix over the last year, which says little about a year that is different.
- **The expected range is about the size of moves, not their direction.** It held about 8 of 10 past moves. News can take a price far outside it.
- **Plain-English requests know a fixed set of words.** Look at the reading before you press Enter. Words it does not know are named, and a request with “or” or “not” is usually refused, because leaving the word out would turn the meaning round. An alert has one rule for all its stocks and watches each on its own, so ask for two stocks with two limits one at a time. All-time highs are only known in the screener and in strategy tests.
- Patterns, ratings and signals are calculations on past prices. They are not financial advice.

## Put it online

**Your own server:** run `npm run build`, then `npm start -- --host 0.0.0.0 --port 8080` behind HTTPS.

**Cloudflare, free, one step:** in the Cloudflare dashboard open Workers & Pages, create an application, import this repository and deploy it. `wrangler.jsonc` holds all the settings. The address you get is the complete site with stock prices.

**GitHub Pages, free:** in the repository settings, set Pages to use GitHub Actions. `.github/workflows/pages.yml` then publishes the site on every push to `main`, and again about once an hour while the US market is open, if there are new prices. If the tests fail or most prices are missing, nothing is published and the last good version stays. Nothing else is needed.

- `tools/symbols.json` holds the number of companies and the extra symbols to collect. Any Yahoo symbol works, such as `VOD.L`.
- GitHub may start a scheduled run late or leave one out. In a public repository it stops the schedule after 60 days without a commit. The Actions tab has a button to turn it on again, and one to run it by hand.
- For live prices of every stock, run the small server somewhere, for example on Cloudflare. Enter its address as `VITE_STOCK_PROXY` in the same file, and list the address of your site under `ALLOW` in `wrangler.jsonc`.

**Other static hosting:** build with `VITE_STOCK_PROXY` set to the Cloudflare address, then upload `dist`. Visitors can also enter an address in Settings.

`npm run build:single` makes one HTML file that runs on simulated data.

## Code

| Folder | Contents |
|---|---|
| `src/engine` | Indicators, automatic analysis, chart types, strategy tester and script language. No browser code |
| `src/data` | Price sources and the shared feed |
| `src/chart` | The canvas chart and drawing tools |
| `src/state` | Saved state, alerts, paper trading, replay and sharing |
| `src/ui` | The screens |
| `server` | The small server for stock prices, for Node.js and for Cloudflare |
| `tools` | Collects prices into files for GitHub Pages and runs the signal test on them. `npm run prices` does both by hand |
| `tests` | `npm test`. Core indicators are compared with TA-Lib results |
