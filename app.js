/* BNF Pulse — app shell, storage, screens. */
(function () {
  'use strict';
  const APP_VERSION = '2.1.0';
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const DEFAULT_SETTINGS = { name: '', mode: 'v11', lots: 1, lotQty: 30, chargePerLot: 150, marginPerLot: 250000, trailMul: 3, trailStart: 2 };
  const REDUCED = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---------- storage (IndexedDB, with in-memory fallback)
  const mem = new Map();
  let dbp = null;
  function db() {
    if (dbp) return dbp;
    dbp = new Promise((res) => {
      try {
        const req = indexedDB.open('bnf-pulse', 1);
        req.onupgradeneeded = () => req.result.createObjectStore('kv');
        req.onsuccess = () => res(req.result);
        req.onerror = () => res(null);
      } catch (e) { res(null); }
    });
    return dbp;
  }
  async function kvGet(key) {
    const d = await db();
    if (!d) return mem.get(key);
    return new Promise((res) => {
      try { const r = d.transaction('kv').objectStore('kv').get(key); r.onsuccess = () => res(r.result); r.onerror = () => res(mem.get(key)); } catch (e) { res(mem.get(key)); }
    });
  }
  async function kvSet(key, val) {
    mem.set(key, val);
    const d = await db();
    if (!d) return;
    return new Promise((res) => {
      try { const tx = d.transaction('kv', 'readwrite'); tx.objectStore('kv').put(val, key); tx.oncomplete = () => res(); tx.onerror = () => res(); } catch (e) { res(); }
    });
  }

  // ---------- state
  const S = { settings: { ...DEFAULT_SETTINGS }, bars: null, journal: [], cache: {}, calMonth: null, tradeFilter: 'all', tradeMonth: '', deferredPrompt: null };

  // ---------- helpers
  const $ = (sel, el = document) => el.querySelector(sel);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const inr = (v) => (v < 0 ? '-' : '') + '₹' + Math.abs(Math.round(v)).toLocaleString('en-IN');
  const inrSigned = (v) => (v > 0 ? '+' : '') + inr(v);
  const inrShort = (v) => {
    const a = Math.abs(v), s = v < 0 ? '-' : '';
    if (a >= 1e7) return s + '₹' + (a / 1e7).toFixed(2) + 'Cr';
    if (a >= 1e5) return s + '₹' + (a / 1e5).toFixed(a >= 1e6 ? 1 : 2) + 'L';
    if (a >= 1e3) return s + '₹' + (a / 1e3).toFixed(1) + 'K';
    return s + '₹' + Math.round(a);
  };
  const pct = (v, d = 1) => (Number.isFinite(v) ? v.toFixed(d) + '%' : '—');
  const num = (v, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : '—');
  const pts = (v) => Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fmtDate = (d) => { const [y, m, dd] = d.slice(0, 10).split('-'); return `${Number(dd)} ${MONTHS[Number(m) - 1]} ${y}`; };
  const fmtDT = (t) => { const [d, hm] = t.split(' '); const [y, m, dd] = d.split('-'); return `${Number(dd)} ${MONTHS[Number(m) - 1]} '${y.slice(2)}, ${hm}`; };
  const monthLabel = (m) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
  const tone = (v) => (v > 0 ? 'up' : v < 0 ? 'down' : '');
  const grad = (v) => (v >= 0 ? 'grad-up' : 'grad-down');
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  const ICON = {
    target: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/></svg>',
    scale: '<svg viewBox="0 0 24 24"><path d="M12 4v16M5 8h14M7 8l-3 6a3 3 0 0 0 6 0zM17 8l-3 6a3 3 0 0 0 6 0z"/></svg>',
    down: '<svg viewBox="0 0 24 24"><path d="M4 6l6 6 4-4 6 7"/><path d="M20 11v4h-4"/></svg>',
    wave: '<svg viewBox="0 0 24 24"><path d="M3 12h3l3-7 4 14 3-7h5"/></svg>',
    rocket: '<svg viewBox="0 0 24 24"><path d="M5 19l3-1 8-8a4 4 0 0 0-6-6l-8 8-1 3 4 4z"/><path d="M14 6l4 4"/></svg>',
    spark: '<svg viewBox="0 0 24 24"><path d="M12 3v5M12 16v5M3 12h5M16 12h5M6 6l3 3M15 15l3 3M18 6l-3 3M9 15l-3 3"/></svg>',
    share: '<svg viewBox="0 0 24 24"><path d="M12 15V4m0 0-4 4m4-4 4 4"/><path d="M6 11H5a1 1 0 0 0-1 1v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7a1 1 0 0 0-1-1h-1"/></svg>',
    plus: '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="4"/><path d="M12 8v8M8 12h8"/></svg>',
    dots: '<svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/></svg>',
  };

  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg; t.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { t.hidden = true; }, 3200);
  }

  // ---------- backtest + statistics
  function result(mode) {
    const st = S.settings;
    const key = `${mode}|${st.trailMul}|${st.trailStart}|${S.bars.t.length}|${S.bars.t[S.bars.t.length - 1]}`;
    if (!S.cache[key]) S.cache[key] = BNF.run(S.bars, mode, { trailMul: st.trailMul, trailStart: st.trailStart });
    return S.cache[key];
  }

  function derive(mode) {
    const st = S.settings;
    const r = result(mode);
    const lots = st.lots, qty = st.lotQty * lots, charge = st.chargePerLot * lots, capital = st.marginPerLot * lots;
    let cum = 0, peak = 0;
    const days = r.days.map((d) => {
      const gross = d.mtm * qty, charges = d.closed * charge;
      const net = Math.round(gross - charges);
      const base = capital + cum;
      cum += net; peak = Math.max(peak, cum);
      return { date: d.date, month: d.date.slice(0, 7), gross, charges, net, cum, dd: cum - peak, ddPct: 100 * (cum - peak) / (capital + peak), ret: net / base, closed: d.closed, active: d.inMarket || d.closed > 0 };
    });
    const log = r.trades.map((t, k) => ({
      n: k + 1, side: t.side === 1 ? 'BUY' : 'SELL', entryTime: t.entryTime, exitTime: t.exitTime, entry: t.entry, exit: t.exit,
      points: t.points, best: t.best, gross: t.points * qty, charges: charge, net: Math.round(t.points * qty - charge), why: t.why,
      hold: t.bars * 5 / 60, month: t.exitTime.slice(0, 7), date: t.exitTime.slice(0, 10),
    }));
    const months = [...new Set(days.map((d) => d.month))];
    let run = 0;
    const monthly = months.map((m) => {
      const ds = days.filter((d) => d.month === m), ts = log.filter((t) => t.month === m);
      const net = sum(ds.map((d) => d.net)); run += net;
      const wins = ts.filter((t) => t.net > 0).length;
      return { month: m, label: monthLabel(m), net, gross: sum(ds.map((d) => d.gross)), charges: sum(ds.map((d) => d.charges)), trades: ts.length, wins, winRate: ts.length ? 100 * wins / ts.length : 0, best: ds.length ? Math.max(...ds.map((d) => d.net)) : 0, worst: ds.length ? Math.min(...ds.map((d) => d.net)) : 0, cum: run };
    });
    const summary = stats(days, log, monthly, capital);
    const open = r.open ? { ...r.open, value: Math.round(r.open.points * qty) } : null;
    return { days, log, monthly, summary, open, lastBar: S.bars.t[S.bars.t.length - 1] };
  }

  function stats(days, log, monthly, capital) {
    if (!days.length) return null;
    const net = sum(days.map((d) => d.net)), gross = sum(days.map((d) => d.gross)), charges = sum(days.map((d) => d.charges));
    const first = days[0].date, last = days[days.length - 1].date;
    const years = Math.max(1 / 365, (Date.parse(last) - Date.parse(first)) / 864e5 / 365.25);
    const cagr = 100 * (Math.pow(Math.max(0.0001, (capital + net) / capital), 1 / years) - 1);
    const active = days.filter((d) => d.active);
    const win = active.filter((d) => d.net > 0), loss = active.filter((d) => d.net < 0), be = active.filter((d) => d.net === 0);
    const sorted = active.map((d) => d.net).sort((a, b) => a - b);
    const median = sorted.length ? (sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2) : 0;
    let best = days[0], worst = days[0], ddRow = days[0];
    days.forEach((d) => { if (d.net > best.net) best = d; if (d.net < worst.net) worst = d; if (d.dd < ddRow.dd) ddRow = d; });
    const rets = days.map((d) => d.ret), mean = sum(rets) / rets.length;
    const sd = Math.sqrt(sum(rets.map((r) => (r - mean) ** 2)) / Math.max(1, rets.length - 1));
    const dsd = Math.sqrt(sum(rets.map((r) => Math.min(r, 0) ** 2)) / rets.length);
    const sr = [...rets].sort((a, b) => a - b), k = Math.max(1, Math.floor(0.05 * sr.length));
    let runU = 0, longest = 0, recover = 0;
    days.forEach((d) => { if (d.dd < 0) { runU += 1; longest = Math.max(longest, runU); } else { if (runU > 0) recover = Math.max(recover, runU + 1); runU = 0; } });
    const tw = log.filter((t) => t.net > 0), tl = log.filter((t) => t.net <= 0);
    let cur = 0, bs = 0, ws = 0;
    log.forEach((t) => { cur = t.net > 0 ? (cur > 0 ? cur + 1 : 1) : (cur < 0 ? cur - 1 : -1); bs = Math.max(bs, cur); ws = Math.min(ws, cur); });
    const maxddPct = Math.min(...days.map((d) => d.ddPct));
    const lossSum = -sum(tl.map((t) => t.net));
    let bm = monthly[0], wm = monthly[0];
    monthly.forEach((m) => { if (m.net > bm.net) bm = m; if (m.net < wm.net) wm = m; });
    const top5 = sum(days.map((d) => d.net).filter((v) => v > 0).sort((a, b) => b - a).slice(0, 5));
    const lastD = days[days.length - 1];
    return {
      first, last, capital, gross, charges, net, grossPct: 100 * gross / capital, netPct: 100 * net / capital, cagr,
      avgMonth: net / monthly.length, avgDay: active.length ? net / active.length : 0,
      best, worst, bm, wm, posMonths: monthly.filter((m) => m.net > 0).length, totalMonths: monthly.length, top5: net > 0 ? 100 * top5 / net : 0,
      maxdd: ddRow.dd, maxddPct, maxddDate: ddRow.date, curdd: lastD.dd, curddPct: lastD.ddPct, longest, underwater: runU > 0, underwaterDays: runU, recover,
      var95: 100 * sr[k - 1], cvar95: 100 * sum(sr.slice(0, k)) / k, ulcer: Math.sqrt(sum(days.map((d) => d.ddPct ** 2)) / days.length),
      sharpe: sd > 0 ? mean / sd * Math.sqrt(252) : 0, sortino: dsd > 0 ? mean / dsd * Math.sqrt(252) : 0,
      calmar: maxddPct < 0 ? cagr / -maxddPct : 0, recovery: ddRow.dd < 0 ? net / -ddRow.dd : 0, vol: 100 * sd * Math.sqrt(252),
      pf: lossSum > 0 ? sum(tw.map((t) => t.net)) / lossSum : 0,
      winDays: win.length, lossDays: loss.length, beDays: be.length, winRateDays: active.length ? 100 * win.length / active.length : 0,
      median, tradingDays: days.length, activeDays: active.length, trades: log.length, perDay: log.length / days.length,
      longs: log.filter((t) => t.side === 'BUY').length, shorts: log.filter((t) => t.side === 'SELL').length,
      longNet: sum(log.filter((t) => t.side === 'BUY').map((t) => t.net)), shortNet: sum(log.filter((t) => t.side === 'SELL').map((t) => t.net)),
      trailExits: log.filter((t) => t.why === 'Trail stop').length, revExits: log.filter((t) => t.why !== 'Trail stop').length,
      avgWinDay: win.length ? sum(win.map((d) => d.net)) / win.length : 0, avgLossDay: loss.length ? sum(loss.map((d) => d.net)) / loss.length : 0,
      tradeWin: log.length ? 100 * tw.length / log.length : 0, avgTrade: log.length ? sum(log.map((t) => t.net)) / log.length : 0,
      avgWinTrade: tw.length ? sum(tw.map((t) => t.net)) / tw.length : 0, avgLossTrade: tl.length ? sum(tl.map((t) => t.net)) / tl.length : 0,
      bigWin: log.length ? Math.max(...log.map((t) => t.net)) : 0, bigLoss: log.length ? Math.min(...log.map((t) => t.net)) : 0,
      bestStreak: bs, worstStreak: -ws, hold: log.length ? sum(log.map((t) => t.hold)) / log.length : 0,
    };
  }

  // ---------- charts (plain SVG)
  let gid = 0;
  function glowChart(values, up) {
    if (values.length < 2) return '';
    const id = 'g' + (++gid), W = 360, H = 120;
    const min = Math.min(0, ...values), max = Math.max(...values), span = max - min || 1;
    const x = (i) => (i / (values.length - 1)) * W, y = (v) => 10 + (1 - (v - min) / span) * (H - 22);
    const line = values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
    const c1 = up ? '#7dffd1' : '#ffa07a', c2 = up ? '#24c7ff' : '#ff3d8b';
    const ex = x(values.length - 1), ey = y(values[values.length - 1]);
    return `<svg class="glow-chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Running net P&amp;L">
      <defs>
        <linearGradient id="${id}s" x1="0" x2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient>
        <linearGradient id="${id}f" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${c2}" stop-opacity=".35"/><stop offset="1" stop-color="${c2}" stop-opacity="0"/></linearGradient>
        <filter id="${id}b" x="-10%" y="-40%" width="120%" height="180%"><feGaussianBlur stdDeviation="5"/></filter>
      </defs>
      <path d="${line}L${W},${H}L0,${H}Z" fill="url(#${id}f)"/>
      <path d="${line}" fill="none" stroke="url(#${id}s)" stroke-width="6" opacity=".55" filter="url(#${id}b)" vector-effect="non-scaling-stroke"/>
      <path d="${line}" fill="none" stroke="url(#${id}s)" stroke-width="2.4" vector-effect="non-scaling-stroke"/>
      <circle cx="${ex}" cy="${ey}" r="9" fill="${c2}" opacity=".25"/><circle cx="${ex}" cy="${ey}" r="4" fill="#fff"/>
    </svg>`;
  }

  function ring(pctVal, label) {
    const r = 36, c = 2 * Math.PI * r, f = Math.max(0, Math.min(100, pctVal)) / 100;
    return `<svg class="ring" viewBox="0 0 86 86" role="img" aria-label="${esc(label)}">
      <defs><linearGradient id="rg" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stop-color="#7dffd1"/><stop offset="1" stop-color="#24c7ff"/></linearGradient></defs>
      <circle cx="43" cy="43" r="${r}" fill="none" stroke="rgba(255,255,255,.08)" stroke-width="8"/>
      <circle cx="43" cy="43" r="${r}" fill="none" stroke="url(#rg)" stroke-width="8" stroke-linecap="round" stroke-dasharray="${(c * f).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 43 43)"/>
      <text x="43" y="49" text-anchor="middle">${Math.round(pctVal)}%</text></svg>`;
  }

  function barsSVG(host, monthly) {
    const W = Math.max(280, host.clientWidth), H = 210, m = { t: 20, r: 2, b: 24, l: 2 };
    const pos = Math.max(0, ...monthly.map((r) => r.net)), neg = Math.max(0, ...monthly.map((r) => -r.net));
    const scale = (H - m.t - m.b) / ((pos + neg) || 1), zero = m.t + pos * scale;
    const bw = (W - m.l - m.r) / monthly.length;
    let out = `<svg class="chart" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Net P&amp;L by month">
      <defs><linearGradient id="bu" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#7dffd1"/><stop offset="1" stop-color="#24c7ff" stop-opacity=".55"/></linearGradient>
      <linearGradient id="bd" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#ff3d8b" stop-opacity=".55"/><stop offset="1" stop-color="#ff5f6d"/></linearGradient></defs>
      <line class="gridl" x1="${m.l}" x2="${W - m.r}" y1="${zero}" y2="${zero}"/>`;
    const every = Math.ceil(monthly.length / Math.max(1, Math.floor(W / 44)));
    monthly.forEach((r, i) => {
      const h = Math.max(3, Math.abs(r.net) * scale), x = m.l + i * bw + bw * 0.2, w = bw * 0.6;
      const y = r.net >= 0 ? zero - h : zero;
      out += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="${Math.min(6, w / 2).toFixed(1)}" fill="url(#${r.net >= 0 ? 'bu' : 'bd'})"/>`;
      if (bw >= 30) out += `<text x="${(x + w / 2).toFixed(1)}" y="${(r.net >= 0 ? y - 5 : y + h + 12).toFixed(1)}" text-anchor="middle">${esc(inrShort(r.net))}</text>`;
      if (i % every === 0) out += `<text x="${(i === 0 ? x : x + w / 2).toFixed(1)}" y="${H - 6}" text-anchor="${i === 0 ? 'start' : 'middle'}">${MONTHS[Number(r.month.slice(5, 7)) - 1]}${r.month.slice(5, 7) === '01' || i === 0 ? " '" + r.month.slice(2, 4) : ''}</text>`;
    });
    host.innerHTML = out + '</svg>';
  }

  function equitySVG(host, days) {
    const W = Math.max(280, host.clientWidth), H1 = 170, H2 = 70, G = 18, m = { t: 8, b: 18, l: 50, r: 6 };
    const H = m.t + H1 + G + H2 + m.b;
    const cmax = Math.max(...days.map((d) => d.cum)), cmin = Math.min(0, ...days.map((d) => d.cum));
    const dmin = Math.min(...days.map((d) => d.dd)) || -1;
    const x = (i) => m.l + (i / (days.length - 1)) * (W - m.l - m.r);
    const y = (v) => m.t + H1 - ((v - cmin) / (cmax - cmin || 1)) * H1;
    const y2 = (v) => m.t + H1 + G + (v / dmin) * H2;
    const line = days.map((d, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(d.cum).toFixed(1)}`).join('');
    const dd = days.map((d, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y2(d.dd).toFixed(1)}`).join('') + `L${x(days.length - 1)},${y2(0)}L${x(0)},${y2(0)}Z`;
    let out = `<svg class="chart" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Equity curve and drawdown">
      <defs><linearGradient id="eqs" x1="0" x2="1"><stop offset="0" stop-color="#ffcf6b"/><stop offset="1" stop-color="#ff5f6d"/></linearGradient>
      <linearGradient id="eqf" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#ff9f43" stop-opacity=".28"/><stop offset="1" stop-color="#ff9f43" stop-opacity="0"/></linearGradient></defs>`;
    [0, 0.5, 1].forEach((f) => { const v = cmin + f * (cmax - cmin); out += `<line class="gridl" x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}"/><text x="${m.l - 6}" y="${y(v) + 3}" text-anchor="end">${esc(inrShort(v))}</text>`; });
    out += `<text x="${m.l - 6}" y="${y2(dmin) + 3}" text-anchor="end">${esc(inrShort(dmin))}</text><text x="${m.l + 4}" y="${m.t + H1 + G - 5}">Drawdown</text>`;
    out += `<path d="${line}L${x(days.length - 1)},${y(cmin)}L${x(0)},${y(cmin)}Z" fill="url(#eqf)"/><path d="${line}" fill="none" stroke="url(#eqs)" stroke-width="2.4"/><path d="${dd}" fill="#ff5f6d" opacity=".4"/>`;
    const step = Math.max(1, Math.floor(days.length / Math.max(2, Math.floor(W / 80))));
    for (let i = 0; i < days.length; i += step) out += `<text x="${x(i)}" y="${H - 4}" text-anchor="middle">${MONTHS[Number(days[i].date.slice(5, 7)) - 1]} '${days[i].date.slice(2, 4)}</text>`;
    host.innerHTML = out + '</svg>';
  }

  function countUp(root) {
    if (REDUCED) return;
    root.querySelectorAll('[data-count]').forEach((el) => {
      const target = Number(el.dataset.count), kind = el.dataset.kind || 'inr';
      const fmt = (v) => (kind === 'inr' ? inr(v) : kind === 'signed' ? inrSigned(v) : pct(v));
      const t0 = performance.now(), dur = 900;
      const tick = (now) => {
        const p = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - p, 3);
        el.textContent = fmt(target * e);
        if (p < 1) requestAnimationFrame(tick); else el.textContent = fmt(target);
      };
      requestAnimationFrame(tick);
    });
  }

  // ---------- screens
  const tradeItem = (t) => `
    <button type="button" class="item" data-trade="${t.n}">
      <span class="item-main"><span class="badge ${t.side === 'BUY' ? 'buy' : 'sell'}">${t.side}</span>
        <span style="min-width:0"><span class="item-title">#${t.n} · ${esc(fmtDT(t.entryTime))}</span><span class="item-sub">${pts(t.entry)} → ${pts(t.exit)} · ${esc(t.why)}</span></span></span>
      <span class="item-val ${tone(t.net)}">${inrSigned(t.net)}<small>${t.points >= 0 ? '+' : ''}${pts(t.points)} pts</small></span>
    </button>`;

  function viewHome(D) {
    const s = D.summary, st = S.settings, o = D.open;
    const cm = D.monthly[D.monthly.length - 1];
    const side = o ? (o.side === 1 ? 'buy' : 'sell') : 'flat';
    const stopTxt = o ? (o.stop != null ? pts(o.stop) : (st.mode === 'v11' ? `after +${st.trailStart} ATR` : 'reverse only')) : '—';
    return `
      <section class="card signal ${side}" id="signal">
        <div class="card-head"><span class="live"><span class="live-dot"></span>Live signal</span><span class="tag">${esc(fmtDT(D.lastBar))}</span></div>
        <div class="sig-row"><span class="sig-side ${side}">${o ? (o.side === 1 ? 'BUY' : 'SELL') : 'Waiting'}</span>
          ${o ? `<span class="tag ${o.value >= 0 ? 'tag-up' : 'tag-down'}" style="font-size:14px;padding:7px 12px">${inrSigned(o.value)}</span>` : '<span class="tag">No open trade</span>'}</div>
        ${o ? `<div class="tiles"><div class="tile"><span>Entry</span><b>${pts(o.entry)}</b></div><div class="tile"><span>Since</span><b>${esc(fmtDT(o.entryTime))}</b></div><div class="tile"><span>Trail stop</span><b>${esc(stopTxt)}</b></div></div>` : ''}
        <p class="fine">${st.mode === 'v11' ? 'v11 · Combo + profit trail' : 'v7 · Final combo'} on the last candle in the app. Import new candles to refresh.</p>
      </section>

      <section class="card hero" id="hero">
        <div class="hero-top"><p class="eyebrow">Net P&amp;L · ${st.lots} lot${st.lots > 1 ? 's' : ''}</p><span class="tag tag-hot">${s.netPct >= 0 ? '▲' : '▼'} ${pct(Math.abs(s.netPct), 0)}</span></div>
        <div class="big ${grad(s.net)}" data-count="${s.net}">${inr(s.net)}</div>
        <div class="tags"><span>since ${esc(fmtDate(s.first))}</span><span class="tag">${s.trades} trades</span><span class="tag">${s.posMonths}/${s.totalMonths} green months</span></div>
        ${glowChart(D.days.map((d) => d.cum), s.net >= 0)}
      </section>

      <section class="metrics" id="metrics">
        <div class="metric wide">${ring(s.winRateDays, 'Winning days')}
          <div class="ring-meta"><span>Winning days</span><b>${s.winDays} won · ${s.lossDays} lost</b><small>Trade win rate ${pct(s.tradeWin)} · best streak ${s.bestStreak}</small></div></div>
        <div class="metric"><i class="ico ico-saffron">${ICON.scale}</i><span>Profit factor</span><b>${num(s.pf)}</b><small>avg trade ${inrShort(s.avgTrade)}</small></div>
        <div class="metric"><i class="ico ico-cyan">${ICON.wave}</i><span>Sharpe</span><b>${num(s.sharpe)}</b><small>Sortino ${num(s.sortino)}</small></div>
        <div class="metric"><i class="ico ico-coral">${ICON.down}</i><span>Max drawdown</span><b class="down">${inrShort(s.maxdd)}</b><small>${pct(s.maxddPct)} · ${esc(fmtDate(s.maxddDate))}</small></div>
        <div class="metric"><i class="ico ico-violet">${ICON.target}</i><span>From the high</span><b class="${s.curdd < 0 ? 'down' : 'up'}">${s.curdd < 0 ? inrShort(s.curdd) : 'New high'}</b><small>${s.underwater ? s.underwaterDays + ' days below peak' : 'at the top'}</small></div>
        <div class="metric"><i class="ico ico-mint">${ICON.rocket}</i><span>CAGR</span><b>${pct(s.cagr, 0)}</b><small>on ${inrShort(s.capital)} margin</small></div>
        <div class="metric"><i class="ico ico-saffron">${ICON.spark}</i><span>Best day</span><b class="up">${inrShort(s.best.net)}</b><small>${esc(fmtDate(s.best.date))}</small></div>
      </section>

      <section class="card" id="this-month">
        <div class="card-head"><p class="eyebrow">This month · ${esc(cm.label)}</p><a class="link" href="#months">All months →</a></div>
        <div class="big ${grad(cm.net)}" style="font-size:34px;margin:0 0 10px" data-count="${cm.net}">${inr(cm.net)}</div>
        <div class="score"><div><span>Trades</span><b>${cm.trades}</b></div><div><span>Won</span><b>${pct(cm.winRate, 0)}</b></div><div><span>Best day</span><b class="up" style="font-size:18px">${inrShort(cm.best)}</b></div></div>
      </section>

      <section class="card" id="recent">
        <div class="card-head"><p class="eyebrow">Recent trades</p><a class="link" href="#trades">See all →</a></div>
        <div class="list">${D.log.slice(-5).reverse().map(tradeItem).join('')}</div>
      </section>

      <section class="btn-row" id="more"><a class="btn btn-ghost" href="#stats">Full statistics</a><a class="btn" href="#settings">Update data</a></section>
      <p class="hint" style="text-align:center">Data till ${esc(fmtDT(D.lastBar))} · ${S.bars.t.length.toLocaleString('en-IN')} candles · ₹${st.chargePerLot}/lot/trade charges</p>`;
  }

  function viewMonths(D) {
    const max = Math.max(1, ...D.monthly.map((m) => Math.abs(m.net)));
    const posM = D.monthly.filter((m) => m.net > 0).length;
    const s = D.summary;
    return `
      <h1 class="page-title">Month by month</h1>
      <p class="page-sub">${posM} of ${D.monthly.length} months in profit · after charges</p>
      <section class="score"><div><span>Best month</span><b class="up" style="font-size:19px">${inrShort(s.bm.net)}</b><span>${esc(s.bm.label)}</span></div><div><span>Worst month</span><b class="down" style="font-size:19px">${inrShort(s.wm.net)}</b><span>${esc(s.wm.label)}</span></div><div><span>Average</span><b style="font-size:19px">${inrShort(s.avgMonth)}</b><span>per month</span></div></section>
      <section class="card"><div id="month-bars"></div></section>
      <section class="card"><div class="list">
        ${D.monthly.slice().reverse().map((m) => `
          <button type="button" class="month-card" data-month="${m.month}">
            <span><span class="item-title">${esc(m.label)}</span><span class="item-sub">${m.trades} trades · ${pct(m.winRate, 0)} won · worst day ${inrShort(m.worst)}</span></span>
            <span class="item-val ${tone(m.net)}">${inrSigned(m.net)}<small>total ${inrShort(m.cum)}</small></span>
            <span class="bar-track"><span class="bar-fill ${m.net >= 0 ? 'fill-up' : 'fill-down'}" style="width:${(100 * Math.abs(m.net) / max).toFixed(1)}%"></span></span>
          </button>`).join('')}
      </div></section>`;
  }

  function viewCalendar(D) {
    const months = D.monthly.map((m) => m.month);
    if (!S.calMonth || !months.includes(S.calMonth)) S.calMonth = months[months.length - 1];
    const m = D.monthly.find((x) => x.month === S.calMonth);
    const idx = months.indexOf(S.calMonth);
    const byDate = new Map(D.days.map((d) => [d.date, d]));
    const maxAbs = Math.max(1, ...D.days.map((d) => Math.abs(d.net)));
    const y = Number(S.calMonth.slice(0, 4)), mi = Number(S.calMonth.slice(5, 7)) - 1;
    const firstDow = (new Date(Date.UTC(y, mi, 1)).getUTCDay() + 6) % 7, nDays = new Date(Date.UTC(y, mi + 1, 0)).getUTCDate();
    let cells = ['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((w) => `<div class="cal-wd">${w}</div>`).join('');
    for (let i = 0; i < firstDow; i++) cells += '<div class="cal-day blank"></div>';
    for (let dd = 1; dd <= nDays; dd++) {
      const key = `${S.calMonth}-${String(dd).padStart(2, '0')}`, d = byDate.get(key);
      if (d && d.active) {
        const a = (0.22 + 0.7 * Math.sqrt(Math.abs(d.net) / maxAbs)).toFixed(2);
        const bg = d.net > 0 ? `linear-gradient(150deg, rgba(125,255,209,${a}), rgba(36,199,255,${(a * 0.7).toFixed(2)}))` : d.net < 0 ? `linear-gradient(150deg, rgba(255,160,122,${a}), rgba(255,61,139,${(a * 0.8).toFixed(2)}))` : 'rgba(255,207,107,.35)';
        cells += `<button type="button" class="cal-day has" data-day="${key}" style="background:${bg}" aria-label="${esc(fmtDate(key))}: ${esc(inr(d.net))}">${dd}<small>${esc(inrShort(d.net))}</small></button>`;
      } else cells += `<div class="cal-day">${dd}</div>`;
    }
    return `
      <h1 class="page-title">Daily P&amp;L</h1>
      <p class="page-sub">Each day marked to its close. Tap a day for details.</p>
      <section class="card">
        <div class="cal-head">
          <button type="button" class="round-btn" id="cal-prev" aria-label="Previous month" ${idx <= 0 ? 'disabled' : ''}>‹</button>
          <div style="text-align:center"><div class="cal-month">${esc(m.label)}</div><div class="cal-total ${tone(m.net)}">${inrSigned(m.net)}</div></div>
          <button type="button" class="round-btn" id="cal-next" aria-label="Next month" ${idx >= months.length - 1 ? 'disabled' : ''}>›</button>
        </div>
        <div class="cal-grid">${cells}</div>
        <div class="cal-legend"><span><i style="background:var(--mint-grad)"></i>Profit</span><span><i style="background:var(--coral-grad)"></i>Loss</span><span><i style="background:rgba(255,207,107,.6)"></i>Flat</span><span><i style="background:rgba(255,255,255,.08)"></i>No position</span></div>
      </section>
      <section class="metrics">
        <div class="metric"><span>Trades</span><b>${m.trades}</b><small>${pct(m.winRate, 0)} won</small></div>
        <div class="metric"><span>Charges</span><b>${inrShort(m.charges)}</b><small>gross ${inrShort(m.gross)}</small></div>
        <div class="metric"><span>Best day</span><b class="up">${inrShort(m.best)}</b></div>
        <div class="metric"><span>Worst day</span><b class="down">${inrShort(m.worst)}</b></div>
      </section>`;
  }

  function viewTrades(D) {
    const f = S.tradeFilter, mo = S.tradeMonth;
    const list = D.log.filter((t) => (!mo || t.month === mo) && (f === 'all' || (f === 'win' && t.net > 0) || (f === 'loss' && t.net <= 0) || (f === 'buy' && t.side === 'BUY') || (f === 'sell' && t.side === 'SELL')));
    const months = [...new Set(D.log.map((t) => t.month))].reverse();
    const chip = (k, label) => `<button type="button" class="chip" data-filter="${k}" aria-pressed="${f === k}">${label}</button>`;
    const net = sum(list.map((t) => t.net));
    return `
      <h1 class="page-title">Trades</h1>
      <p class="page-sub">${list.length} shown · <span class="${tone(net)}">${inrSigned(net)}</span></p>
      <div class="chips">${chip('all', 'All')}${chip('win', 'Winners')}${chip('loss', 'Losers')}${chip('buy', 'Buy')}${chip('sell', 'Sell')}</div>
      <select class="select" id="trade-month" aria-label="Month"><option value="">All months</option>${months.map((m) => `<option value="${m}" ${m === mo ? 'selected' : ''}>${esc(monthLabel(m))}</option>`).join('')}</select>
      <section class="card"><div class="list">${list.length ? list.slice().reverse().map(tradeItem).join('') : '<p class="empty">No trades match.</p>'}</div></section>`;
  }

  function journalPnl(e) {
    const st = S.settings;
    return Math.round((Number(e.exit) - Number(e.entry)) * (e.side === 'BUY' ? 1 : -1) * st.lotQty * Number(e.lots) - st.chargePerLot * Number(e.lots));
  }

  function viewJournal(D) {
    const st = S.settings;
    const entries = [...S.journal].sort((a, b) => (b.date + b.created).localeCompare(a.date + a.created));
    const pnls = entries.map(journalPnl);
    const total = sum(pnls), wins = pnls.filter((v) => v > 0).length;
    const byDate = new Map(D.days.map((d) => [d.date, d]));
    const today = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
    return `
      <h1 class="page-title">My journal</h1>
      <p class="page-sub">Log the trades you actually take. Saved on this phone.</p>
      <section class="card hero" style="padding-bottom:20px">
        <p class="eyebrow">Your real P&amp;L after charges</p>
        <div class="big ${grad(total)}" data-count="${total}">${inr(total)}</div>
        <div class="tags"><span class="tag">${entries.length} trades</span>${entries.length ? `<span class="tag ${wins / entries.length >= 0.5 ? 'tag-up' : 'tag-down'}">${pct(100 * wins / entries.length, 0)} won</span>` : ''}</div>
      </section>
      <section class="card">
        <div class="card-head"><p class="eyebrow">Add a trade</p></div>
        <form class="form" id="journal-form">
          <div class="row2">
            <div class="field"><label for="j-date">Date</label><input id="j-date" name="date" type="date" required value="${today}"></div>
            <div class="field"><label for="j-side">Side</label><select id="j-side" name="side"><option>BUY</option><option>SELL</option></select></div>
          </div>
          <div class="row2">
            <div class="field"><label for="j-entry">Entry price</label><input id="j-entry" name="entry" type="number" step="0.05" inputmode="decimal" required placeholder="63234.75"></div>
            <div class="field"><label for="j-exit">Exit price</label><input id="j-exit" name="exit" type="number" step="0.05" inputmode="decimal" required placeholder="63040.90"></div>
          </div>
          <div class="field"><label for="j-lots">Lots (1 lot = ${st.lotQty} qty)</label><input id="j-lots" name="lots" type="number" min="1" step="1" value="${st.lots}" required></div>
          <div class="field"><label for="j-notes">Notes</label><textarea id="j-notes" name="notes" placeholder="Why you took it, how it felt, what to fix"></textarea></div>
          <button class="btn" type="submit">Save trade</button>
        </form>
      </section>
      <section class="card">
        <div class="card-head"><p class="eyebrow">Logged trades</p></div>
        <div class="list">${entries.length ? entries.map((e, i) => {
          const bt = byDate.get(e.date);
          return `<div class="item" style="cursor:default">
            <span class="item-main"><span class="badge ${e.side === 'BUY' ? 'buy' : 'sell'}">${e.side}</span>
              <span style="min-width:0"><span class="item-title">${esc(fmtDate(e.date))} · ${esc(e.lots)} lot${Number(e.lots) > 1 ? 's' : ''}</span>
              <span class="item-sub">${pts(e.entry)} → ${pts(e.exit)}${bt ? ' · backtest that day ' + esc(inr(bt.net * Number(e.lots) / st.lots)) : ''}</span>
              ${e.notes ? `<span class="item-sub" style="white-space:normal">${esc(e.notes)}</span>` : ''}</span></span>
            <span class="item-val ${tone(pnls[i])}">${inrSigned(pnls[i])}<small><button type="button" class="link" data-del="${esc(e.id)}">Delete</button></small></span>
          </div>`;
        }).join('') : '<p class="empty">No trades yet. Add your first one above.</p>'}</div>
      </section>`;
  }

  function viewStats(D) {
    const s = D.summary;
    const row = (k, v) => `<div class="stat-row"><span>${k}</span><b>${v}</b></div>`;
    const block = (title, rows) => `<section class="card"><div class="card-head"><p class="eyebrow">${title}</p></div><div class="stats-list">${rows}</div></section>`;
    return `
      <h1 class="page-title">Full statistics</h1>
      <p class="page-sub">${esc(fmtDate(s.first))} to ${esc(fmtDate(s.last))} · ${S.settings.lots} lot${S.settings.lots > 1 ? 's' : ''}</p>
      <section class="card"><div class="card-head"><p class="eyebrow">Equity and drawdown</p></div><div id="equity-chart"></div></section>
      ${block('Returns', row('Gross P&amp;L', `${inr(s.gross)} (${pct(s.grossPct)})`) + row('Total charges', inr(s.charges)) + row('Net P&amp;L', `${inr(s.net)} (${pct(s.netPct)})`) + row('CAGR (annualized)', pct(s.cagr)) + row('Average month', inr(s.avgMonth)) + row('Average day in a position', inr(s.avgDay)) + row('Best day', `${inr(s.best.net)} · ${esc(fmtDate(s.best.date))}`) + row('Worst day', `${inr(s.worst.net)} · ${esc(fmtDate(s.worst.date))}`) + row('Best month', `${inr(s.bm.net)} · ${esc(s.bm.label)}`) + row('Worst month', `${inr(s.wm.net)} · ${esc(s.wm.label)}`) + row('Positive months', `${s.posMonths} of ${s.totalMonths}`) + row("Top five days' share of profit", pct(s.top5)))}
      ${block('Risk', row('Max drawdown', `${inr(s.maxdd)} (${pct(s.maxddPct)})`) + row('Max drawdown date', esc(fmtDate(s.maxddDate))) + row('Longest time below a high', `${s.longest} trading days${s.underwater ? ' · ongoing' : ''}`) + row('Longest time to recover', `${s.recover} trading days`) + row('Current drawdown', `${inr(s.curdd)} (${pct(s.curddPct)})`) + row('Daily VaR (95%)', pct(s.var95, 2)) + row('Average of worst 5% days', pct(s.cvar95, 2)) + row('Ulcer index', num(s.ulcer)) + row('Margin assumed', inr(s.capital)) + row('Largest losing trade', inr(s.bigLoss)))}
      ${block('Ratios and quality', row('Sharpe (annualized)', num(s.sharpe)) + row('Sortino (annualized)', num(s.sortino)) + row('Calmar', num(s.calmar)) + row('Profit factor', num(s.pf)) + row('Recovery factor', num(s.recovery)) + row('Annualized volatility', pct(s.vol)) + row('Win rate (days)', `${pct(s.winRateDays)} · ${s.winDays}W / ${s.lossDays}L / ${s.beDays}BE`) + row('Win rate (trades)', pct(s.tradeWin)) + row('Median day', inr(s.median)) + row('Average trade', inr(s.avgTrade)) + row('Largest winning trade', inr(s.bigWin)))}
      ${block('Trading activity', row('Trading days', s.tradingDays) + row('Days in a position', s.activeDays) + row('Closed trades', `${s.trades} · ${s.longs} buy / ${s.shorts} sell`) + row('Trades per day', num(s.perDay)) + row('Net from buy trades', inr(s.longNet)) + row('Net from sell trades', inr(s.shortNet)) + row('Exits by trail / reverse signal', `${s.trailExits} / ${s.revExits}`) + row('Average winning day', inr(s.avgWinDay)) + row('Average losing day', inr(s.avgLossDay)) + row('Average winning / losing trade', `${inr(s.avgWinTrade)} / ${inr(s.avgLossTrade)}`) + row('Best / worst streak', `${s.bestStreak} wins / ${s.worstStreak} losses`) + row('Average holding time', `${num(s.hold, 1)} market hours`))}`;
  }

  function viewSettings() {
    const st = S.settings;
    const field = (id, label, val, attrs = '') => `<div class="field"><label for="${id}">${label}</label><input id="${id}" name="${id}" value="${esc(val)}" ${attrs}></div>`;
    return `
      <h1 class="page-title">Settings</h1>
      ${isStandalone() ? '' : `<section class="card hero" style="padding-bottom:18px"><div class="app-chip"><img src="icon-192.png" alt=""><div><b style="font-family:var(--display);font-size:18px">BNF Pulse</b><p class="hint">Put it on your home screen like an app.</p></div></div><button class="btn" type="button" id="install-from-settings" style="margin-top:14px;width:100%">Get the app</button></section>`}
      <section class="card">
        <div class="card-head"><p class="eyebrow">You</p></div>
        <form class="form" id="settings-form">
          ${field('name', 'Your name (shown at the top)', st.name, 'type="text" autocomplete="nickname" placeholder="Your name"')}
          <div class="row2">${field('lotQty', 'Quantity per lot', st.lotQty, 'type="number" min="1" step="1" inputmode="numeric"')}${field('chargePerLot', 'Charges ₹ per lot per trade', st.chargePerLot, 'type="number" min="0" step="1" inputmode="numeric"')}</div>
          ${field('marginPerLot', 'Margin per lot (₹, used for % and CAGR)', st.marginPerLot, 'type="number" min="1000" step="1000" inputmode="numeric"')}
          <div class="row2">${field('trailMul', 'v11 trail distance (× ATR)', st.trailMul, 'type="number" min="0.5" step="0.5" inputmode="decimal"')}${field('trailStart', 'v11 trail starts after (× ATR profit)', st.trailStart, 'type="number" min="0" step="0.5" inputmode="decimal"')}</div>
          <p class="hint">Backtested defaults: 30 qty, ₹150 charges, ₹2,50,000 margin, trail 3 × ATR after 2 × ATR profit.</p>
          <button class="btn" type="submit">Save settings</button>
        </form>
      </section>
      <section class="card">
        <div class="card-head"><p class="eyebrow">Market data</p></div>
        <p class="hint">Data till ${esc(fmtDT(S.bars.t[S.bars.t.length - 1]))} · ${S.bars.t.length.toLocaleString('en-IN')} five-minute candles.</p>
        <p class="hint" style="margin-top:8px">Updates by itself: every trading day after 4:20 pm the day's candles are added online, and the app picks them up when you open it.</p>
        <p class="hint" style="margin-top:8px">You can still add candles yourself: export the 5-minute BankNifty chart from TradingView and import the CSV here.</p>
        <div class="btn-row" style="margin-top:14px"><label class="btn" for="csv-input">Import CSV</label><input id="csv-input" type="file" accept=".csv,text/csv" hidden></div>
      </section>
      <section class="card">
        <div class="card-head"><p class="eyebrow">Backup</p></div>
        <p class="hint">Everything is stored on this phone. Save a backup file to move it to another phone.</p>
        <div class="btn-row" style="margin-top:14px">
          <button class="btn btn-ghost" type="button" id="backup-btn">Save backup</button>
          <label class="btn btn-ghost" for="restore-input">Restore backup</label>
          <input id="restore-input" type="file" accept=".json,application/json" hidden>
        </div>
        <div class="btn-row" style="margin-top:10px"><button class="btn btn-danger" type="button" id="reset-btn">Reset market data</button></div>
        <p class="hint" style="margin-top:6px">Goes back to the bundled candles (27 Oct 2025 – 27 Nov 2026). Your journal and settings stay.</p>
      </section>
      <p class="hint" style="text-align:center">BNF Pulse ${APP_VERSION} · Backtest results are not a promise of future profit.</p>`;
  }

  // ---------- render + routing
  const ROUTES = { home: viewHome, months: viewMonths, calendar: viewCalendar, trades: viewTrades, journal: viewJournal, stats: viewStats, settings: viewSettings };
  function route() { const r = location.hash.replace('#', ''); return ROUTES[r] ? r : 'home'; }

  function paintShell() {
    const st = S.settings;
    const h = new Date(Date.now() + 19800000).getUTCHours();
    $('#hello').textContent = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
    $('#who-name').textContent = st.name || 'Trader';
    $('#avatar').textContent = (st.name || 'B').trim().charAt(0).toUpperCase() || 'B';
    document.querySelectorAll('.seg-btn').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === st.mode)));
    $('.seg').dataset.mode = st.mode;
    $('#lots-val').textContent = `${st.lots} lot${st.lots > 1 ? 's' : ''}`;
  }

  function render() {
    if (!S.bars) return;
    const r = route(), st = S.settings;
    const D = r === 'settings' ? null : derive(st.mode);
    S.lastD = D;
    const view = $('#view');
    view.innerHTML = ROUTES[r](D);
    document.querySelectorAll('.tab').forEach((a) => a.setAttribute('aria-current', a.dataset.tab === r || (r === 'stats' && a.dataset.tab === 'home') ? 'page' : 'false'));
    $('#controls').hidden = r === 'settings';
    paintShell();
    if (r === 'months') barsSVG($('#month-bars'), D.monthly);
    if (r === 'stats') equitySVG($('#equity-chart'), D.days);
    countUp(view);
    bindView(r, D);
  }

  function openSheet(title, html) {
    $('#sheet-title').textContent = title;
    $('#sheet-body').innerHTML = html;
    $('#sheet').hidden = false; $('#sheet-backdrop').hidden = false;
    $('#sheet-close').focus();
  }
  function closeSheet() { $('#sheet').hidden = true; $('#sheet-backdrop').hidden = true; document.querySelectorAll('.point-up,.point-down').forEach((n) => n.remove()); }

  function tradeSheet(D, n) {
    const t = D.log.find((x) => x.n === n);
    if (!t) return;
    const row = (k, v) => `<div class="stat-row"><span>${k}</span><b>${v}</b></div>`;
    openSheet(`Trade #${t.n} · ${t.side}`, `
      <div class="big ${grad(t.net)}" style="font-size:38px;margin:0">${inrSigned(t.net)}</div>
      <div class="stats-list">
        ${row('Entry', `${pts(t.entry)} · ${esc(fmtDT(t.entryTime))}`)}${row('Exit', `${pts(t.exit)} · ${esc(fmtDT(t.exitTime))}`)}
        ${row('Points', (t.points >= 0 ? '+' : '') + pts(t.points))}${row('Best points while open', pts(t.best))}
        ${row('Gross', inr(t.gross))}${row('Charges', inr(t.charges))}${row('Exit by', esc(t.why))}${row('Held', `${num(t.hold, 1)} market hours`)}
      </div>`);
  }

  function daySheet(D, key) {
    const d = D.days.find((x) => x.date === key);
    if (!d) return;
    const closedToday = D.log.filter((t) => t.date === key);
    openSheet(fmtDate(key), `
      <div class="big ${grad(d.net)}" style="font-size:38px;margin:0">${inrSigned(d.net)}</div>
      <p class="hint">Marked to the day's close. Running total ${inr(d.cum)}${d.dd < 0 ? ', ' + inr(d.dd) + ' below the high' : ', at a high'}.</p>
      <div class="list">${closedToday.length ? closedToday.map(tradeItem).join('') : '<p class="empty">No trade closed this day. The P&amp;L is the open position moving.</p>'}</div>`);
    $('#sheet-body').querySelectorAll('[data-trade]').forEach((b) => b.addEventListener('click', () => tradeSheet(D, Number(b.dataset.trade))));
  }

  function bindView(r, D) {
    const view = $('#view');
    view.querySelectorAll('[data-trade]').forEach((b) => b.addEventListener('click', () => tradeSheet(D, Number(b.dataset.trade))));
    if (r === 'months') view.querySelectorAll('[data-month]').forEach((b) => b.addEventListener('click', () => { S.calMonth = b.dataset.month; location.hash = '#calendar'; }));
    if (r === 'calendar') {
      const months = D.monthly.map((m) => m.month);
      $('#cal-prev').addEventListener('click', () => { const i = months.indexOf(S.calMonth); if (i > 0) { S.calMonth = months[i - 1]; render(); } });
      $('#cal-next').addEventListener('click', () => { const i = months.indexOf(S.calMonth); if (i < months.length - 1) { S.calMonth = months[i + 1]; render(); } });
      view.querySelectorAll('[data-day]').forEach((b) => b.addEventListener('click', () => daySheet(D, b.dataset.day)));
    }
    if (r === 'trades') {
      view.querySelectorAll('[data-filter]').forEach((b) => b.addEventListener('click', () => { S.tradeFilter = b.dataset.filter; render(); }));
      $('#trade-month').addEventListener('change', (e) => { S.tradeMonth = e.target.value; render(); });
    }
    if (r === 'journal') {
      $('#journal-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const f = new FormData(e.target);
        const entry = { id: String(Date.now()), created: new Date().toISOString(), date: f.get('date'), side: f.get('side'), entry: Number(f.get('entry')), exit: Number(f.get('exit')), lots: Math.max(1, Number(f.get('lots')) || 1), notes: String(f.get('notes') || '').slice(0, 500) };
        if (!entry.date || !Number.isFinite(entry.entry) || !Number.isFinite(entry.exit)) { toast('Fill in the date, entry and exit price.'); return; }
        S.journal.push(entry); await kvSet('journal', S.journal);
        toast(`Saved · ${inrSigned(journalPnl(entry))}`); render();
      });
      view.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
        if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Tap again to delete'; setTimeout(() => { b.dataset.armed = ''; b.textContent = 'Delete'; }, 3000); return; }
        S.journal = S.journal.filter((x) => x.id !== b.dataset.del); await kvSet('journal', S.journal);
        toast('Trade deleted'); render();
      }));
    }
    if (r === 'settings') bindSettings();
  }

  function bindSettings() {
    const inst = $('#install-from-settings');
    if (inst) inst.addEventListener('click', getApp);
    $('#settings-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = new FormData(e.target), st = S.settings;
      const pos = (k, min) => { const v = Number(f.get(k)); return Number.isFinite(v) && v >= min ? v : st[k]; };
      Object.assign(st, { name: String(f.get('name') || '').trim().slice(0, 30), lotQty: pos('lotQty', 1), chargePerLot: pos('chargePerLot', 0), marginPerLot: pos('marginPerLot', 1000), trailMul: pos('trailMul', 0.5), trailStart: pos('trailStart', 0) });
      await kvSet('settings', st); toast('Settings saved'); render();
    });
    $('#csv-input').addEventListener('change', async (e) => {
      const file = e.target.files[0]; if (!file) return;
      try {
        const rows = BNF.parseCSV(await file.text());
        const step = BNF.medianStepMinutes(rows);
        if (step !== 5) { toast(`This file looks like ${Number.isFinite(step) ? step + '-minute' : 'unknown'} candles. Export the 5-minute chart.`); return; }
        const { bars, added } = BNF.mergeBars(S.bars, rows);
        S.bars = bars; S.cache = {}; await kvSet('bars', bars);
        toast(added ? `Added ${added.toLocaleString('en-IN')} candles · data till ${fmtDT(bars.t[bars.t.length - 1])}` : 'No new candles in that file');
        render();
      } catch (err) { toast(err.message || 'Could not read that file'); }
      e.target.value = '';
    });
    $('#backup-btn').addEventListener('click', async () => {
      const blob = new Blob([JSON.stringify({ app: 'bnf-pulse', version: APP_VERSION, saved: new Date().toISOString(), settings: S.settings, journal: S.journal, bars: S.bars })], { type: 'application/json' });
      const name = `bnf-pulse-backup-${new Date().toISOString().slice(0, 10)}.json`;
      const file = new File([blob], name, { type: 'application/json' });
      try { if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: 'BNF Pulse backup' }); return; } } catch (err) { if (err && err.name === 'AbortError') return; }
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    });
    $('#restore-input').addEventListener('change', async (e) => {
      const file = e.target.files[0]; if (!file) return;
      try {
        const data = JSON.parse(await file.text());
        if (data.app !== 'bnf-pulse') throw new Error('That is not a BNF Pulse backup.');
        if (data.settings) S.settings = { ...DEFAULT_SETTINGS, ...data.settings };
        if (Array.isArray(data.journal)) S.journal = data.journal;
        if (data.bars && Array.isArray(data.bars.t)) S.bars = data.bars;
        S.cache = {};
        await Promise.all([kvSet('settings', S.settings), kvSet('journal', S.journal), kvSet('bars', S.bars)]);
        toast('Backup restored'); render();
      } catch (err) { toast(err.message || 'Could not read that backup'); }
      e.target.value = '';
    });
    $('#reset-btn').addEventListener('click', async (e) => {
      const b = e.currentTarget;
      if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Tap again to reset'; setTimeout(() => { b.dataset.armed = ''; b.textContent = 'Reset market data'; }, 3000); return; }
      S.bars = await fetchSeed(); S.cache = {}; await kvSet('bars', S.bars);
      toast('Market data reset'); render();
    });
  }

  async function fetchSeed() {
    const r = await fetch('candles.json');
    if (!r.ok) throw new Error('Could not load the bundled candles.');
    return r.json();
  }

  // ---------- daily auto-update: the site's candles.json gets new candles every evening
  let lastCheck = 0;
  async function refreshData(quiet) {
    if (!S.bars || Date.now() - lastCheck < 15 * 60 * 1000) return;
    lastCheck = Date.now();
    try {
      const r = await fetch('candles.json?ts=' + Date.now(), { cache: 'no-store' });
      if (!r.ok) return;
      const fresh = await r.json();
      if (!fresh || !Array.isArray(fresh.t) || !fresh.t.length) return;
      const lastHave = S.bars.t[S.bars.t.length - 1];
      if (fresh.t[fresh.t.length - 1] <= lastHave) return;
      const rows = [];
      for (let i = 0; i < fresh.t.length; i++) if (fresh.t[i] > lastHave) rows.push([fresh.t[i], fresh.o[i], fresh.h[i], fresh.l[i], fresh.c[i]]);
      const { bars, added } = BNF.mergeBars(S.bars, rows);
      if (!added) return;
      S.bars = bars; S.cache = {}; await kvSet('bars', bars);
      render();
      if (!quiet) toast(`Updated · ${added} new candles · data till ${fmtDT(bars.t[bars.t.length - 1])}`);
    } catch (e) { /* offline: keep what we have */ }
  }

  // ---------- get the app (install)
  function isStandalone() { return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true; }
  function platform() {
    const ua = navigator.userAgent;
    const ios = /iphone|ipad|ipod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    if (ios) return /CriOS/i.test(ua) ? 'ios-chrome' : /FxiOS|EdgiOS/i.test(ua) ? 'ios-other' : 'ios-safari';
    if (/android/i.test(ua)) return 'android';
    return 'desktop';
  }

  async function getApp() {
    if (S.deferredPrompt) {
      S.deferredPrompt.prompt();
      const choice = await S.deferredPrompt.userChoice;
      S.deferredPrompt = null;
      if (choice && choice.outcome === 'accepted') toast('Installing BNF Pulse…');
      return;
    }
    const p = platform();
    const k = (svg) => `<span class="kbd">${svg}</span>`;
    const steps = {
      'ios-chrome': [
        ['Tap Share', `Tap ${k(ICON.share)} at the top right, in Chrome's address bar.`],
        ['Add to Home Screen', `Scroll the list and tap ${k(ICON.plus)} <b style="display:inline">Add to Home Screen</b>.`],
        ['Tap Add', 'BNF Pulse appears on your home screen. Open it from there: full screen, works offline.'],
      ],
      'ios-safari': [
        ['Tap Share', `Tap ${k(ICON.share)} in Safari's bottom bar.`],
        ['Add to Home Screen', `Scroll down and tap ${k(ICON.plus)} <b style="display:inline">Add to Home Screen</b>.`],
        ['Tap Add', 'BNF Pulse appears on your home screen. Open it from there: full screen, works offline.'],
      ],
      'ios-other': [
        ['Open in Safari or Chrome', 'This browser cannot add apps to the home screen. Copy the link and open it in Safari or Chrome.'],
        ['Share → Add to Home Screen', `Tap ${k(ICON.share)}, then ${k(ICON.plus)} Add to Home Screen.`],
      ],
      android: [
        ['Open the menu', `Tap ${k(ICON.dots)} at the top right in Chrome.`],
        ['Install app', 'Tap “Install app” or “Add to Home screen”, then Install.'],
      ],
      desktop: [
        ['Open this link on your phone', 'Send this page’s link to your iPhone or Android phone and open it in Chrome or Safari.'],
        ['Add to Home Screen', `Tap ${k(ICON.share)} Share, then Add to Home Screen.`],
      ],
    }[p];
    openSheet('Get BNF Pulse', `
      <div class="app-chip"><img src="icon-192.png" alt=""><div><b style="font-family:var(--display);font-size:18px">BNF Pulse</b><p class="hint">Free · No App Store needed · ~1 MB</p></div></div>
      <div class="steps">${steps.map(([t, d]) => `<div class="step"><div><b>${t}</b><span>${d}</span></div></div>`).join('')}</div>
      <p class="hint">iPhones cannot install APK files from any browser; Apple only allows App Store apps. Adding to the Home Screen gives you the same full-screen app with an icon.</p>`);
    if (p === 'ios-chrome') document.body.insertAdjacentHTML('beforeend', '<div class="point-up">Share is up here ↑</div>');
    if (p === 'ios-safari') document.body.insertAdjacentHTML('beforeend', '<div class="point-down">Share is down here ↓</div>');
  }

  // ---------- global controls
  function bindShell() {
    document.querySelectorAll('.seg-btn').forEach((b) => b.addEventListener('click', async () => { S.settings.mode = b.dataset.mode; await kvSet('settings', S.settings); render(); }));
    $('#lots-minus').addEventListener('click', async () => { S.settings.lots = Math.max(1, S.settings.lots - 1); await kvSet('settings', S.settings); render(); });
    $('#lots-plus').addEventListener('click', async () => { S.settings.lots = Math.min(50, S.settings.lots + 1); await kvSet('settings', S.settings); render(); });
    $('#open-settings').addEventListener('click', () => { location.hash = '#settings'; });
    $('#get-app').addEventListener('click', getApp);
    $('#sheet-close').addEventListener('click', closeSheet);
    $('#sheet-backdrop').addEventListener('click', closeSheet);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSheet(); });
    window.addEventListener('hashchange', () => { closeSheet(); render(); window.scrollTo(0, 0); });
    let rt = null;
    let lastW = window.innerWidth;
    window.addEventListener('resize', () => {
      clearTimeout(rt);
      rt = setTimeout(() => {
        if (Math.abs(window.innerWidth - lastW) < 2 || !S.lastD) return;
        lastW = window.innerWidth;
        const mb = $('#month-bars'), eq = $('#equity-chart');
        if (mb) barsSVG(mb, S.lastD.monthly);
        if (eq) equitySVG(eq, S.lastD.days);
      }, 200);
    });
    if (!isStandalone()) $('#get-app').hidden = false;
    window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); S.deferredPrompt = e; $('#get-app').hidden = false; });
    window.addEventListener('appinstalled', () => { $('#get-app').hidden = true; toast('BNF Pulse installed'); });
  }

  function setupServiceWorker() {
    if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
    navigator.serviceWorker.register('sw.js').then((reg) => {
      const show = (w) => { $('#update-banner').hidden = false; $('#update-btn').onclick = () => w.postMessage('skip-waiting'); };
      if (reg.waiting && navigator.serviceWorker.controller) show(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const w = reg.installing;
        if (w) w.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) show(w); });
      });
      setInterval(() => reg.update().catch(() => {}), 60 * 60 * 1000);
    }).catch(() => {});
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloaded) { reloaded = true; location.reload(); } });
  }

  // ---------- start
  async function start() {
    bindShell();
    setupServiceWorker();
    try {
      const [settings, journal, bars] = await Promise.all([kvGet('settings'), kvGet('journal'), kvGet('bars')]);
      if (settings) S.settings = { ...DEFAULT_SETTINGS, ...settings };
      if (Array.isArray(journal)) S.journal = journal;
      S.bars = bars && Array.isArray(bars.t) && bars.t.length ? bars : await fetchSeed();
      if (!bars) await kvSet('bars', S.bars);
      render();
      refreshData(!bars);
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refreshData(false); });
    } catch (err) {
      $('#view').innerHTML = `<p class="empty">${esc(err.message || 'Something went wrong while loading.')} Check your connection and open the app again.</p>`;
    }
  }
  start();
})();
