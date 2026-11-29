/* BankNifty Combo backtest engine.
 * JavaScript port of the Python backtest used for the report:
 *   Final combo (v7): Fast SuperTrend 21/3.5 + EXCAVO adaptive SuperTrend 20/3.0 + MACD 12/26 filter,
 *                     always in the market, exits only on the opposite signal.
 *   v11:              same entries + profit trail (after 2 ATR(14) profit, stop = best price - 3 ATR, touch = exit).
 * Bars: {t: ["YYYY-MM-DD HH:MM", ...], o: [], h: [], l: [], c: []} in IST.
 */
(function (root) {
  'use strict';
  const NaNs = (n) => new Float64Array(n).fill(NaN);

  function rmaSeed(x, n) {
    const out = NaNs(x.length);
    let start = -1;
    for (let i = 0; i < x.length; i++) {
      if (Number.isNaN(x[i])) continue;
      if (start < 0) start = i;
      const cnt = i - start + 1;
      if (cnt === n) {
        let s = 0;
        for (let j = start; j <= i; j++) s += x[j];
        out[i] = s / n;
      } else if (cnt > n) {
        out[i] = (out[i - 1] * (n - 1) + x[i]) / n;
      }
    }
    return out;
  }

  function ema(x, n) {
    const out = NaNs(x.length);
    const a = 2 / (n + 1);
    for (let i = 0; i < x.length; i++) {
      if (i === n - 1) {
        let s = 0;
        for (let j = 0; j < n; j++) s += x[j];
        out[i] = s / n;
      } else if (i >= n) {
        out[i] = a * x[i] + (1 - a) * out[i - 1];
      }
    }
    return out;
  }

  function atr(h, l, c, n) {
    const tr = new Float64Array(c.length);
    for (let i = 0; i < c.length; i++) {
      if (i === 0) { tr[i] = h[i] - l[i]; continue; }
      const pc = c[i - 1];
      tr[i] = Math.max(h[i] - l[i], Math.max(Math.abs(h[i] - pc), Math.abs(l[i] - pc)));
    }
    return rmaSeed(tr, n);
  }

  function percentrank(x, n) {
    const out = NaNs(x.length);
    for (let i = n; i < x.length; i++) {
      if (Number.isNaN(x[i])) continue;
      let bad = false, cnt = 0;
      for (let j = i - n; j < i; j++) {
        if (Number.isNaN(x[j])) { bad = true; break; }
        if (x[j] <= x[i]) cnt++;
      }
      if (!bad) out[i] = 100 * cnt / n;
    }
    return out;
  }

  function supertrend(src, c, a, mult) {
    const n = c.length;
    const up = NaNs(n), lo = NaNs(n), dr = new Int8Array(n).fill(1);
    for (let i = 0; i < n; i++) {
      const ur = src[i] + mult[i] * a[i];
      const lr = src[i] - mult[i] * a[i];
      const pu = i ? up[i - 1] : NaN, pl = i ? lo[i - 1] : NaN, pc = i ? c[i - 1] : NaN;
      up[i] = Number.isNaN(pu) ? ur : (pc < pu ? Math.min(ur, pu) : ur);
      lo[i] = Number.isNaN(pl) ? lr : (pc > pl ? Math.max(lr, pl) : lr);
      const cu = Number.isNaN(pu) ? up[i] : pu;
      const cl = Number.isNaN(pl) ? lo[i] : pl;
      const prev = i ? dr[i - 1] : 1;
      dr[i] = c[i] > cu ? 1 : (c[i] < cl ? -1 : prev);
    }
    return { up, lo, dir: dr };
  }

  const DEFAULTS = {
    fastLen: 21, fastMul: 3.5, excLen: 20, excBase: 3.0, rankLen: 200,
    rankLo: 0.35, rankHi: 0.65, compress: 0.65, expand: 1.55,
    macdFast: 12, macdSlow: 26, useMacd: true, exitAtrLen: 14,
    trailMul: 3.0, trailStart: 2.0,
  };

  function indicators(bars, P) {
    P = Object.assign({}, DEFAULTS, P || {});
    const { h, l, c } = bars;
    const n = c.length;
    const hl2 = new Float64Array(n);
    for (let i = 0; i < n; i++) hl2[i] = (h[i] + l[i]) / 2;
    const fa = atr(h, l, c, P.fastLen);
    const fast = supertrend(hl2, c, fa, new Float64Array(n).fill(P.fastMul));
    const ea = atr(h, l, c, P.excLen);
    const rk = percentrank(ea, P.rankLen);
    const em = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const r = rk[i] / 100;
      const t = Math.min(1, Math.max(0, (r - P.rankLo) / Math.max(P.rankHi - P.rankLo, 0.01)));
      em[i] = Number.isNaN(r) ? NaN : P.excBase * (P.compress + t * (P.expand - P.compress));
    }
    const exc = supertrend(hl2, c, ea, em);
    const e1 = ema(c, P.macdFast), e2 = ema(c, P.macdSlow);
    const macd = new Float64Array(n);
    for (let i = 0; i < n; i++) macd[i] = e1[i] - e2[i];
    const xatr = atr(h, l, c, P.exitAtrLen);
    const ready = new Uint8Array(n), longSetup = new Uint8Array(n), shortSetup = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const ok = !Number.isNaN(exc.up[i]) && !Number.isNaN(exc.lo[i]) && !Number.isNaN(fast.up[i]) && !Number.isNaN(xatr[i]) && !Number.isNaN(macd[i]);
      ready[i] = ok ? 1 : 0;
      longSetup[i] = ok && fast.dir[i] === 1 && exc.dir[i] === 1 && (!P.useMacd || macd[i] > 0) ? 1 : 0;
      shortSetup[i] = ok && fast.dir[i] === -1 && exc.dir[i] === -1 && (!P.useMacd || macd[i] < 0) ? 1 : 0;
    }
    return { fastDir: fast.dir, excDir: exc.dir, fastLine: fast, excLine: exc, macd, atr: xatr, ready, longSetup, shortSetup, P };
  }

  /* mode: 'v7' (reverse only) or 'v11' (reverse + profit trail, touch = exit). Points are before costs. */
  function simulate(bars, ind, mode, P) {
    P = Object.assign({}, DEFAULTS, P || {});
    const { o, h, l, c, t } = bars;
    const A = ind.atr, LS = ind.longSetup, SS = ind.shortSetup, rd = ind.ready;
    const trail = mode === 'v11';
    let pos = 0, la = true, sa = true;
    let ent = NaN, eat = NaN, stop = NaN, ext = NaN, i0 = -1;
    const trades = [];
    const close = (px, i, why) => trades.push({
      i0, i1: i, side: pos, entry: ent, exit: px, points: (px - ent) * pos, why,
      best: (ext - ent) * pos, entryTime: t[i0], exitTime: t[i], bars: i - i0,
    });
    for (let i = 0; i < c.length; i++) {
      if (!rd[i]) continue;
      const ls = LS[i] === 1, ss = SS[i] === 1;
      if (!ls) la = true;
      if (!ss) sa = true;
      const Lsig = ls && pos !== 1 && la;
      const Ssig = ss && pos !== -1 && sa;
      let exPx = null;
      if (pos !== 0 && !(pos === 1 ? Ssig : Lsig)) {
        const adv = pos === 1 ? l[i] : h[i];
        if (!Number.isNaN(stop) && (adv - stop) * pos <= 0) {
          exPx = pos === 1 ? Math.min(o[i], stop) : Math.max(o[i], stop);
        }
      }
      if (Lsig || Ssig) {
        if (pos !== 0) close(c[i], i, 'Reverse signal');
        pos = Lsig ? 1 : -1;
        ent = c[i]; eat = A[i]; ext = c[i]; i0 = i; stop = NaN;
        if (Lsig) la = false; else sa = false;
        continue;
      }
      if (exPx !== null) {
        close(exPx, i, 'Trail stop');
        if (pos === 1) la = false; else sa = false;
        pos = 0; ent = eat = stop = ext = NaN;
        continue;
      }
      if (pos !== 0 && trail) {
        ext = pos === 1 ? Math.max(ext, h[i]) : Math.min(ext, l[i]);
        const mfe = (ext - ent) * pos;
        if (mfe >= P.trailStart * eat) {
          const s = ext - pos * P.trailMul * A[i];
          stop = Number.isNaN(stop) ? s : (pos === 1 ? Math.max(stop, s) : Math.min(stop, s));
        }
      } else if (pos !== 0) {
        ext = pos === 1 ? Math.max(ext, h[i]) : Math.min(ext, l[i]);
      }
    }
    // open position at the end (shown in the app, not counted as closed)
    const open = pos !== 0 ? { side: pos, entry: ent, entryTime: t[i0], i0, last: c[c.length - 1], points: (c[c.length - 1] - ent) * pos, stop: Number.isNaN(stop) ? null : stop, best: (ext - ent) * pos } : null;
    return { trades, open };
  }

  /* Mark-to-market points per trading day (open positions valued at each day's last close). */
  function daily(bars, trades) {
    const { t, c } = bars;
    const n = c.length;
    const day = new Array(n), lastOfDay = new Uint8Array(n);
    for (let i = 0; i < n; i++) day[i] = t[i].slice(0, 10);
    for (let i = 0; i < n; i++) lastOfDay[i] = (i === n - 1 || day[i + 1] !== day[i]) ? 1 : 0;
    const mtm = new Map(), closed = new Map(), inMkt = new Set();
    for (const tr of trades) {
      let ref = tr.entry;
      for (let i = tr.i0; i <= tr.i1; i++) {
        inMkt.add(day[i]);
        if (i === tr.i1) mtm.set(day[i], (mtm.get(day[i]) || 0) + (tr.exit - ref) * tr.side);
        else if (lastOfDay[i]) { mtm.set(day[i], (mtm.get(day[i]) || 0) + (c[i] - ref) * tr.side); ref = c[i]; }
      }
      const d = day[tr.i1];
      closed.set(d, (closed.get(d) || 0) + 1);
    }
    if (!trades.length) return [];
    const first = day[trades[0].i0];
    const days = [...new Set(day)].filter((d) => d >= first);
    return days.map((d) => ({ date: d, mtm: mtm.get(d) || 0, closed: closed.get(d) || 0, inMarket: inMkt.has(d) }));
  }

  /* Open-position mark-to-market after the last closed trade (so today's running P&L is visible). */
  function openDaily(bars, open) {
    if (!open) return new Map();
    const { t, c } = bars;
    const out = new Map();
    let ref = open.entry;
    for (let i = open.i0; i < c.length; i++) {
      const d = t[i].slice(0, 10);
      const last = i === c.length - 1 || t[i + 1].slice(0, 10) !== d;
      if (last) { out.set(d, (out.get(d) || 0) + (c[i] - ref) * open.side); ref = c[i]; }
    }
    return out;
  }

  function run(bars, mode, P) {
    const ind = indicators(bars, P);
    const { trades, open } = simulate(bars, ind, mode, P);
    const days = daily(bars, trades);
    const extra = openDaily(bars, open);
    const byDate = new Map(days.map((d) => [d.date, d]));
    extra.forEach((v, d) => {
      const row = byDate.get(d);
      if (row) { row.mtm += v; row.inMarket = true; row.openPart = v; }
    });
    return { trades, open, days };
  }

  /* CSV -> bars. Accepts TradingView "Export chart data" (ISO or UNIX time) and similar files. */
  function parseCSV(text) {
    const lines = text.replace(/\r/g, '').split('\n').filter((s) => s.trim());
    if (lines.length < 2) throw new Error('The file has no rows.');
    const head = lines[0].split(',').map((s) => s.trim().toLowerCase().replace(/"/g, ''));
    const col = (names) => head.findIndex((hname) => names.includes(hname));
    const it = col(['time', 'date', 'datetime', 'timestamp']);
    const io = col(['open']), ih = col(['high']), il = col(['low']), ic = col(['close']);
    if ([it, io, ih, il, ic].some((k) => k < 0)) throw new Error('Could not find time, open, high, low and close columns.');
    const pad = (x) => String(x).padStart(2, '0');
    const toIST = (raw) => {
      const s = raw.replace(/"/g, '').trim();
      if (/^\d{9,11}$/.test(s)) {
        const d = new Date((Number(s) + 19800) * 1000);
        return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
      }
      const m = s.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
      if (!m) return null;
      const tz = s.match(/([+-])(\d{2}):?(\d{2})$/);
      if (tz && !(tz[1] === '+' && tz[2] === '05' && tz[3] === '30')) {
        const ms = Date.parse(s);
        if (Number.isNaN(ms)) return null;
        const d = new Date(ms + 19800000);
        return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
      }
      return `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}`;
    };
    const rows = [];
    for (let k = 1; k < lines.length; k++) {
      const p = lines[k].split(',');
      const tt = toIST(p[it] || '');
      const vals = [p[io], p[ih], p[il], p[ic]].map(Number);
      if (!tt || vals.some((v) => !Number.isFinite(v))) continue;
      rows.push([tt, ...vals]);
    }
    if (!rows.length) throw new Error('No usable rows in the file.');
    return rows;
  }

  function mergeBars(bars, rows) {
    const map = new Map();
    if (bars) for (let i = 0; i < bars.t.length; i++) map.set(bars.t[i], [bars.o[i], bars.h[i], bars.l[i], bars.c[i]]);
    let added = 0;
    for (const r of rows) { if (!map.has(r[0])) added++; map.set(r[0], [r[1], r[2], r[3], r[4]]); }
    const keys = [...map.keys()].sort();
    const out = { t: [], o: [], h: [], l: [], c: [] };
    for (const k of keys) { const v = map.get(k); out.t.push(k); out.o.push(v[0]); out.h.push(v[1]); out.l.push(v[2]); out.c.push(v[3]); }
    return { bars: out, added };
  }

  function medianStepMinutes(rows) {
    const toMin = (s) => Date.parse(s.replace(' ', 'T') + ':00Z') / 60000;
    const diffs = [];
    for (let i = 1; i < Math.min(rows.length, 400); i++) {
      if (rows[i][0].slice(0, 10) === rows[i - 1][0].slice(0, 10)) diffs.push(toMin(rows[i][0]) - toMin(rows[i - 1][0]));
    }
    diffs.sort((a, b) => a - b);
    return diffs.length ? diffs[Math.floor(diffs.length / 2)] : NaN;
  }

  root.BNF = { DEFAULTS, indicators, simulate, daily, run, parseCSV, mergeBars, medianStepMinutes };
})(typeof window !== 'undefined' ? window : globalThis);
