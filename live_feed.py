"""Live BankNifty feed for BNF Pulse (runs inside GitHub Actions).

During market hours (09:15-15:35 IST, Mon-Fri) it fetches 5-minute candles of the Nifty Bank
index (^NSEBANK) from Yahoo Finance every 5 minutes and publishes the last few days as
recent.json on the `data` branch (a single commit, force-pushed, so history never grows).
The app reads it from raw.githubusercontent.com.
After the close it appends the day's candles to candles.json on `main` (one commit a day).
A GitHub job may run at most 6 hours, so the loop stops after ~5h40m and the workflow starts
itself again. Standard library only.
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request
from datetime import datetime, timedelta, timezone

IST = timezone(timedelta(hours=5, minutes=30))
URL = "https://query1.finance.yahoo.com/v8/finance/chart/%5ENSEBANK?interval=5m&range=5d"
REPO = os.environ.get("GITHUB_REPOSITORY", "")
TOKEN = os.environ.get("GH_TOKEN", "")
MAX_RUN = 5 * 3600 + 40 * 60
START = time.time()


def log(*a):
    print(datetime.now(IST).strftime("%H:%M:%S"), *a, flush=True)


def git(*args, cwd=None, check=True):
    return subprocess.run(["git", *args], cwd=cwd, check=check, capture_output=True, text=True)


def fetch(now):
    for attempt in range(3):
        try:
            req = urllib.request.Request(URL, headers={"User-Agent": "Mozilla/5.0 (BNF Pulse live feed)"})
            with urllib.request.urlopen(req, timeout=40) as r:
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
                if hm < 915 or hm > 1525:
                    continue
                if t + timedelta(minutes=5) > now:  # candle still forming
                    continue
                rows.append((t.strftime("%Y-%m-%d %H:%M"), round(o, 2), round(h, 2), round(l, 2), round(c, 2)))
            return rows
        except Exception as e:  # network hiccup: try again shortly
            log("fetch failed:", e)
            time.sleep(15)
    return None


def publish_recent(rows, now):
    body = {"updated": now.strftime("%Y-%m-%d %H:%M:%S"), "t": [r[0] for r in rows], "o": [r[1] for r in rows],
            "h": [r[2] for r in rows], "l": [r[3] for r in rows], "c": [r[4] for r in rows]}
    d = tempfile.mkdtemp()
    try:
        with open(os.path.join(d, "recent.json"), "w", encoding="utf-8") as f:
            json.dump(body, f, separators=(",", ":"))
        git("init", "-q", cwd=d)
        git("checkout", "-q", "-b", "data", cwd=d)
        git("config", "user.name", "github-actions[bot]", cwd=d)
        git("config", "user.email", "41898282+github-actions[bot]@users.noreply.github.com", cwd=d)
        git("add", "recent.json", cwd=d)
        git("commit", "-q", "-m", f"Live candles {body['updated']}", cwd=d)
        git("push", "-q", "-f", f"https://x-access-token:{TOKEN}@github.com/{REPO}.git", "data", cwd=d)
        log("published", len(rows), "candles, last", rows[-1][0] if rows else "-")
        return True
    except subprocess.CalledProcessError as e:
        log("publish failed:", (e.stderr or "")[-300:])
        return False
    finally:
        shutil.rmtree(d, ignore_errors=True)


def update_main():
    """After the close: append the day's candles to candles.json on main (same as update_candles.py)."""
    try:
        git("pull", "-q", "--rebase", "origin", "main", check=False)
        r = subprocess.run([sys.executable, "update_candles.py"], capture_output=True, text=True)
        log(r.stdout.strip() or r.stderr.strip())
        if git("diff", "--quiet", "--", "candles.json", check=False).returncode == 0:
            return
        git("config", "user.name", "github-actions[bot]")
        git("config", "user.email", "41898282+github-actions[bot]@users.noreply.github.com")
        git("add", "candles.json")
        git("commit", "-q", "-m", "Daily candles " + datetime.now(IST).strftime("%Y-%m-%d"))
        for _ in range(3):
            if git("push", "-q", "origin", "HEAD:main", check=False).returncode == 0:
                log("candles.json updated on main")
                subprocess.run(["gh", "api", "-X", "POST", f"repos/{REPO}/pages/builds"], capture_output=True)
                return
            git("pull", "-q", "--rebase", "origin", "main", check=False)
    except Exception as e:
        log("daily update failed:", e)


def main():
    last_pub = None
    while time.time() - START < MAX_RUN:
        now = datetime.now(IST)
        hm = now.hour * 100 + now.minute
        weekday = now.weekday() < 5
        if not weekday or hm >= 1545:
            if weekday:
                update_main()
            log("market closed for today, stopping")
            print("::notice::finished")
            open(os.environ.get("GITHUB_OUTPUT", os.devnull), "a").write("again=false\n")
            return
        if hm < 912:
            time.sleep(60)
            continue
        rows = fetch(now)
        if rows:
            if rows[-1][0] != last_pub and publish_recent(rows, now):
                last_pub = rows[-1][0]
        if hm >= 1536:
            update_main()
            log("day done")
            open(os.environ.get("GITHUB_OUTPUT", os.devnull), "a").write("again=false\n")
            return
        # sleep until 20 s after the next 5-minute mark
        n = datetime.now(IST)
        nxt = (n.replace(second=0, microsecond=0) + timedelta(minutes=5 - n.minute % 5)) + timedelta(seconds=20)
        time.sleep(max(20, (nxt - n).total_seconds()))
    log("time limit reached, handing over to a fresh run")
    open(os.environ.get("GITHUB_OUTPUT", os.devnull), "a").write("again=true\n")


if __name__ == "__main__":
    main()
