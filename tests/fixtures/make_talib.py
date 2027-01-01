"""Regenerates talib.json: random bars plus TA-Lib's answers, used as an independent reference.
   pip install TA-Lib numpy && python tests/fixtures/make_talib.py"""
import json, os
import numpy as np, talib as t
rng = np.random.default_rng(7)
n = 400
c = 100 * np.exp(np.cumsum(rng.normal(0, 0.012, n)))
o = np.concatenate([[100], c[:-1]]) * (1 + rng.normal(0, 0.002, n))
h = np.maximum(o, c) * (1 + np.abs(rng.normal(0, 0.005, n)))
l = np.minimum(o, c) * (1 - np.abs(rng.normal(0, 0.005, n)))
v = np.round(rng.lognormal(8, 0.6, n), 2)
o, h, l, c = [np.round(x, 4) for x in (o, h, l, c)]
m, s, hi = t.MACD(c)
bu, bm, bl = t.BBANDS(c, 20, 2, 2)
k, d = t.STOCH(h, l, c, 14, 3, 0, 3, 0)
ad, au = t.AROON(h, l, 14)
out = dict(
    sma=t.SMA(c, 20), ema=t.EMA(c, 20), wma=t.WMA(c, 20), dema=t.DEMA(c, 20), tema=t.TEMA(c, 20), kama=t.KAMA(c, 10), t3=t.T3(c, 8, 0.7),
    lsma=t.LINEARREG(c, 25), rsi=t.RSI(c, 14), macd=m, macds=s, macdh=hi, bbu=bu, bbl=bl, stochk=k, stochd=d, atr=t.ATR(h, l, c, 14),
    natr=t.NATR(h, l, c, 14), adx=t.ADX(h, l, c, 14), pdi=t.PLUS_DI(h, l, c, 14), mdi=t.MINUS_DI(h, l, c, 14), cci=t.CCI(h, l, c, 20),
    willr=t.WILLR(h, l, c, 14), roc=t.ROC(c, 9), mom=t.MOM(c, 10), uo=t.ULTOSC(h, l, c), obv=t.OBV(c, v), mfi=t.MFI(h, l, c, v, 14),
    ad=t.AD(h, l, c, v), chaikin=t.ADOSC(h, l, c, v, 3, 10), psar=t.SAR(h, l, 0.02, 0.2), aroonup=au, aroondn=ad, trix=t.TRIX(c, 18), stdev=t.STDDEV(c, 20),
    cmo=None, correl=t.CORREL(h, v, 20))
clean = lambda a: [None if np.isnan(x) else float(f"{x:.10g}") for x in a]
json.dump(dict(o=o.tolist(), h=h.tolist(), l=l.tolist(), c=c.tolist(), v=v.tolist(), out={k: clean(x) for k, x in out.items() if x is not None}),
          open(os.path.join(os.path.dirname(__file__), "talib.json"), "w"))
