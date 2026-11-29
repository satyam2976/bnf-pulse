"""Daily BankNifty 5-minute candle update for BNF Pulse.

Runs on GitHub Actions after market close. Fetches the last month of 5-minute
candles for the Nifty Bank index (^NSEBANK) from Yahoo Finance and appends
every candle newer than the last one in candles.json. Older candles are never
changed, so the backtest history stays exactly as it was.
Standard library only.
"""
import json
import sys
import urllib.request
from datetime import datetime, timedelta, timezone

URL = "https://query1.finance.yahoo.com/v8/finance/chart/%5ENSEBANK?interval=5m&range=1mo"
FILE = "candles.json"
IST = timezone(timedelta(hours=5, minutes=30))


def fetch():
    req = urllib.request.Request(URL, headers={"User-Agent": "Mozilla/5.0 (BNF Pulse candle updater)"})
    with urllib.request.urlopen(req, timeout=60) as r:
        data = json.load(r)
    res = data["chart"]["result"][0]
    q = res["indicators"]["quote"][0]
    rows = []
    for i, ts in enumerate(res.get("timestamp") or []):
        o, h, l, c = q["open"][i], q["high"][i], q["low"][i], q["close"][i]
        if None in (o, h, l, c):
            continue
        t = datetime.fromtimestamp(ts, IST)
        hm = t.hour * 100 + t.minute
        if hm < 915 or hm > 1525:  # regular session candles only, same as the TradingView export
            continue
        rows.append((t.strftime("%Y-%m-%d %H:%M"), round(o, 2), round(h, 2), round(l, 2), round(c, 2)))
    return rows


def main():
    with open(FILE, encoding="utf-8") as f:
        bars = json.load(f)
    last = bars["t"][-1]
    now = datetime.now(IST)
    today = now.strftime("%Y-%m-%d")
    rows = fetch()
    added = 0
    for t, o, h, l, c in rows:
        if t <= last:
            continue
        # skip today's candles while the market is still open (they are not final yet)
        if t.startswith(today) and now.hour * 100 + now.minute < 1535:
            continue
        bars["t"].append(t); bars["o"].append(o); bars["h"].append(h); bars["l"].append(l); bars["c"].append(c)
        added += 1
    if not added:
        print(f"No new candles. Data still ends at {last}.")
        return 0
    with open(FILE, "w", encoding="utf-8") as f:
        json.dump(bars, f, separators=(",", ":"))
    print(f"Added {added} candles. Data now ends at {bars['t'][-1]}.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
