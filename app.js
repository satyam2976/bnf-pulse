/* BNF Pulse — app shell, storage, screens. */
(function () {
  'use strict';
  const APP_VERSION = '4.0.0';
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const DEFAULT_SETTINGS = { name: '', mode: 'v11', lots: 1, lotQty: 30, chargePerLot: 150, marginPerLot: 250000, trailMul: 3, trailStart: 2 };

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
  const S = { settings: { ...DEFAULT_SETTINGS }, bars: null, journal: [], cache: {}, calMonth: null, tradeFilter: 'all', tradeMonth: '', range: 'ALL', deferredPrompt: null, lastD: null };

  // ---------- helpers
  const $ = (sel, el = document) => el.querySelector(sel);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const inr = (v) => (v < 0 ? '−' : '') + '₹' + Math.abs(Math.round(v)).toLocaleString('en-IN');
  const inrSigned = (v) => (v > 0 ? '+' : '') + inr(v);
  const inrShort = (v) => {
    const a = Math.abs(v), s = v < 0 ? '−' : '';
    if (a >= 1e7) return s + '₹' + (a / 1e7).toFixed(2) + 'Cr';
    if (a >= 1e5) return s + '₹' + (a / 1e5).toFixed(a >= 1e6 ? 1 : 2) + 'L';
    if (a >= 1e3) return s + '₹' + (a / 1e3).toFixed(1) + 'K';
    return s + '₹' + Math.round(a);
  };
  const pct = (v, d = 1) => (Number.isFinite(v) ? (v < 0 ? '−' : '') + Math.abs(v).toFixed(d) + '%' : '—');
  const num = (v, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : '—');
  const pts = (v) => (v < 0 ? '−' : '') + Math.abs(Number(v)).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const ptsSigned = (v) => (v > 0 ? '+' : '') + pts(v);
  const fmtDate = (d) => { const [y, m, dd] = d.slice(0, 10).split('-'); return `${Number(dd)} ${MONTHS[Number(m) - 1]} ${y}`; };
  const fmtDT = (t) => { const [d, hm] = t.split(' '); const [, m, dd] = d.split('-'); return `${Number(dd)} ${MONTHS[Number(m) - 1]}, ${hm}`; };
  const monthLabel = (m) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
  const tone = (v) => (v > 0 ? 'up' : v < 0 ? 'down' : '');
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  const ICON = {
    share: '<svg viewBox="0 0 24 24"><path d="M12 15V4m0 0-4 4m4-4 4 4"/><path d="M6 11H5a1 1 0 0 0-1 1v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7a1 1 0 0 0-1-1h-1"/></svg>',
    plus: '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="3"/><path d="M12 8v8M8 12h8"/></svg>',
    dots: '<svg viewBox="0 0 24 24"><circle cx="12" cy="5" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="12" cy="19" r="1.4"/></svg>',
  };

  // ---------- theme: 'dark' (default), 'light', or 'system'
  function themePref() { try { return localStorage.getItem('bnf-theme') || 'dark'; } catch (e) { return 'dark'; } }
  function applyTheme(pref) {
    try { localStorage.setItem('bnf-theme', pref); } catch (e) { /* private mode: still apply */ }
    const t = pref === 'system' ? (window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : pref;
    document.documentElement.setAttribute('data-theme', t);
    const meta = document.querySelector('#theme-color');
    if (meta) meta.setAttribute('content', t === 'light' ? '#efeff2' : '#0b0b0d');
  }
  window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => { if (themePref() === 'system') applyTheme('system'); });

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

  // ---------- charts (plain SVG, no effects)
  function rangeDays(days) {
    if (S.range === 'ALL' || !days.length) return days;
    const n = { '1M': 1, '3M': 3, '6M': 6 }[S.range];
    const last = new Date(days[days.length - 1].date + 'T00:00:00Z');
    last.setUTCMonth(last.getUTCMonth() - n);
    const cut = last.toISOString().slice(0, 10);
    const out = days.filter((d) => d.date > cut);
    return out.length > 1 ? out : days;
  }

  function lineChart(host, days) {
    const W = Math.max(280, host.clientWidth), H = 190, m = { t: 10, r: 58, b: 22, l: 8 };
    const base = days.length ? days[0].cum - days[0].net : 0;
    const vals = days.map((d) => d.cum - base);
    const min = Math.min(0, ...vals), max = Math.max(0, ...vals), span = max - min || 1;
    const x = (i) => m.l + (i / Math.max(1, vals.length - 1)) * (W - m.l - m.r);
    const y = (v) => m.t + (1 - (v - min) / span) * (H - m.t - m.b);
    const color = vals[vals.length - 1] >= 0 ? 'var(--up)' : 'var(--down)';
    const line = vals.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
    let out = `<svg class="chart" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Running net P&amp;L">`;
    [min, (min + max) / 2, max].forEach((v) => { out += `<line class="gl" x1="${m.l}" x2="${W - m.r}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}"/><text x="${W - m.r + 6}" y="${(y(v) + 3).toFixed(1)}">${esc(inrShort(v))}</text>`; });
    if (min < 0 && max > 0) out += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(0)}" y2="${y(0)}" stroke="var(--line-strong)" stroke-dasharray="3 3"/>`;
    out += `<path d="${line}" fill="none" stroke="${color}" stroke-width="1.6"/>`;
    out += `<circle cx="${x(vals.length - 1)}" cy="${y(vals[vals.length - 1])}" r="3" fill="${color}"/>`;
    const step = Math.max(1, Math.floor(days.length / Math.max(2, Math.floor((W - m.r) / 78))));
    for (let i = 0; i < days.length; i += step) out += `<text x="${x(i)}" y="${H - 6}" text-anchor="${i === 0 ? 'start' : 'middle'}">${Number(days[i].date.slice(8, 10))} ${MONTHS[Number(days[i].date.slice(5, 7)) - 1]}</text>`;
    host.innerHTML = out + '</svg>';
  }

  function barsSVG(host, monthly) {
    const W = Math.max(280, host.clientWidth), H = 180, m = { t: 12, r: 4, b: 22, l: 4 };
    const pos = Math.max(0, ...monthly.map((r) => r.net)), neg = Math.max(0, ...monthly.map((r) => -r.net));
    const scale = (H - m.t - m.b) / ((pos + neg) || 1), zero = m.t + pos * scale;
    const bw = (W - m.l - m.r) / monthly.length;
    let out = `<svg class="chart" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Net P&amp;L by month"><line x1="${m.l}" x2="${W - m.r}" y1="${zero}" y2="${zero}" stroke="var(--line-strong)"/>`;
    const every = Math.ceil(monthly.length / Math.max(1, Math.floor(W / 60)));
    monthly.forEach((r, i) => {
      const h = Math.max(2, Math.abs(r.net) * scale), x = m.l + i * bw + bw * 0.22, w = bw * 0.56;
      out += `<rect x="${x.toFixed(1)}" y="${(r.net >= 0 ? zero - h : zero).toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" fill="${r.net >= 0 ? 'var(--up)' : 'var(--down)'}"/>`;
      if (i % every === 0) out += `<text x="${(i === 0 ? x : x + w / 2).toFixed(1)}" y="${H - 6}" text-anchor="${i === 0 ? 'start' : 'middle'}">${MONTHS[Number(r.month.slice(5, 7)) - 1]}${r.month.slice(5, 7) === '01' || i === 0 ? " '" + r.month.slice(2, 4) : ''}</text>`;
    });
    host.innerHTML = out + '</svg>';
  }

  function ddChart(host, days) {
    const W = Math.max(280, host.clientWidth), H = 110, m = { t: 8, r: 58, b: 20, l: 8 };
    const dmin = Math.min(-1, ...days.map((d) => d.dd));
    const x = (i) => m.l + (i / Math.max(1, days.length - 1)) * (W - m.l - m.r);
    const y = (v) => m.t + (v / dmin) * (H - m.t - m.b);
    const area = days.map((d, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(d.dd).toFixed(1)}`).join('') + `L${x(days.length - 1)},${y(0)}L${x(0)},${y(0)}Z`;
    let out = `<svg class="chart" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Drawdown from the previous high">`;
    out += `<line class="gl" x1="${m.l}" x2="${W - m.r}" y1="${y(0)}" y2="${y(0)}"/><text x="${W - m.r + 6}" y="${y(0) + 3}">₹0</text>`;
    out += `<line class="gl" x1="${m.l}" x2="${W - m.r}" y1="${y(dmin)}" y2="${y(dmin)}"/><text x="${W - m.r + 6}" y="${y(dmin) + 3}">${esc(inrShort(dmin))}</text>`;
    out += `<path d="${area}" fill="var(--down)" opacity=".28"/>`;
    host.innerHTML = out + '</svg>';
  }

  // ---------- screens
  const tradeItem = (t) => `
    <button type="button" class="item" data-trade="${t.n}">
      <span class="tag ${t.side === 'BUY' ? 'buy' : 'sell'}">${t.side}</span>
      <span class="item-main"><span class="item-title">${esc(fmtDT(t.entryTime))} → ${esc(fmtDT(t.exitTime).split(', ')[1])}${t.exitTime.slice(0, 10) !== t.entryTime.slice(0, 10) ? ' <span class="muted">(' + esc(fmtDT(t.exitTime).split(',')[0]) + ')</span>' : ''}</span><span class="item-sub">${pts(t.entry)} → ${pts(t.exit)} · ${t.why === 'Trail stop' ? 'trail' : 'reverse'}</span></span>
      <span class="item-val ${tone(t.net)}">${inrSigned(t.net)}<small>${ptsSigned(t.points)}</small></span>
    </button>`;

  function viewHome(D) {
    const s = D.summary, st = S.settings, o = D.open;
    const rd = rangeDays(D.days);
    const rangePl = rd.length ? rd[rd.length - 1].cum - (rd[0].cum - rd[0].net) : 0;
    const recentMonths = D.monthly.slice(-3).reverse();
    const lastClose = S.bars.c[S.bars.c.length - 1];
    const lotsTxt = `${st.lots} lot${st.lots > 1 ? 's' : ''}`;
    let posHtml;
    if (o) {
      const side = o.side === 1 ? 'buy' : 'sell';
      const stop = o.stop;
      const stopTxt = stop != null ? pts(stop) : (st.mode === 'v11' ? `after ${st.trailStart}×ATR` : 'reverse only');
      // price track: where the last price sits between the stop (or entry) and the entry/best side
      const lo = Math.min(o.entry, lastClose, stop ?? o.entry), hi = Math.max(o.entry, lastClose, stop ?? o.entry);
      const span = hi - lo || 1, at = (v) => (8 + 84 * (v - lo) / span).toFixed(1);
      const fillFrom = Math.min(at(o.entry), at(lastClose)), fillTo = Math.max(at(o.entry), at(lastClose));
      posHtml = `
        <div class="pos-top"><span class="pill ${side}"><i></i>${side.toUpperCase()}</span><span class="sec-meta">${st.mode} · ${lotsTxt}</span></div>
        <div>
          <div class="pos-value ${tone(o.value)}">${inrSigned(o.value)}</div>
          <div class="pos-sub">${ptsSigned(o.points)} pts · since ${esc(fmtDT(o.entryTime))}</div>
        </div>
        <div class="track" aria-hidden="true">
          <span class="fill" style="left:${fillFrom}%;width:${(fillTo - fillFrom).toFixed(1)}%;background:${o.value >= 0 ? 'var(--up)' : 'var(--down)'}"></span>
          ${stop != null ? `<span class="dot" style="left:${at(stop)}%;background:var(--brand)"></span>` : ''}
          <span class="dot" style="left:${at(o.entry)}%;background:var(--muted)"></span>
          <span class="dot" style="left:${at(lastClose)}%;background:var(--ink)"></span>
        </div>
        <div class="track-labels">
          <div><span class="label">Entry</span><b>${pts(o.entry)}</b></div>
          <div><span class="label">Last</span><b>${pts(lastClose)}</b></div>
          <div><span class="label">Trail stop</span><b>${esc(stopTxt)}</b></div>
        </div>`;
    } else {
      posHtml = `<div class="pos-top"><span class="pill flat"><i></i>NO POSITION</span><span class="sec-meta">${st.mode} · ${lotsTxt}</span></div><p class="hint">Waiting for the next signal.</p>`;
    }
    const winW = s.winDays + s.lossDays ? (100 * s.winDays / (s.winDays + s.lossDays)).toFixed(1) : 50;
    return `
      <section class="sec pos" id="position">${posHtml}</section>

      <section class="sec" id="pnl">
        <div class="pl-head">
          <div class="pl-label">Net P&amp;L after charges</div>
          <div class="pl-value ${tone(s.net)}">${inr(s.net)}</div>
          <div class="pl-sub"><span class="delta ${tone(s.netPct)}">${s.netPct >= 0 ? '▲' : '▼'} ${pct(Math.abs(s.netPct))}</span><span>on ${inrShort(s.capital)} margin · since ${esc(fmtDate(s.first))}</span></div>
        </div>
        <div class="ranges" role="group" aria-label="Chart period">${['1M', '3M', '6M', 'ALL'].map((r) => `<button type="button" class="range" data-range="${r}" aria-pressed="${S.range === r}">${r}</button>`).join('')}<span class="sec-meta ${tone(rangePl)}" style="margin-left:auto;font-weight:800">${inrSigned(rangePl)}</span></div>
        <div class="chart-host" id="pl-chart"></div>
      </section>

      <section class="bento" id="summary">
        <div class="tile wide"><span class="label">Winning days</span><b>${pct(s.winRateDays)}</b><small>${s.winDays} green · ${s.lossDays} red days</small><div class="bar2" aria-hidden="true"><i style="width:${winW}%"></i></div></div>
        <div class="tile"><span class="label">Profit factor</span><b>${num(s.pf)}</b><small>${s.trades} trades</small></div>
        <div class="tile"><span class="label">Sharpe</span><b>${num(s.sharpe)}</b><small>Sortino ${num(s.sortino)}</small></div>
        <div class="tile"><span class="label">Max drawdown</span><b class="down">${inrShort(s.maxdd)}</b><small>${pct(s.maxddPct)}</small></div>
        <div class="tile"><span class="label">From last high</span><b class="${s.curdd < 0 ? 'down' : 'up'}">${s.curdd < 0 ? inrShort(s.curdd) : 'New high'}</b><small>${s.underwater ? s.underwaterDays + ' days below' : 'at the top'}</small></div>
      </section>

      <section class="sec" id="recent-months">
        <div class="sec-head"><h2 class="sec-title">Last 3 months</h2><a class="link" href="#months">All months</a></div>
        <div class="rows">${recentMonths.map((m) => `<div class="row"><span>${esc(m.label)} <small class="muted">· ${m.trades} trades</small></span><b class="${tone(m.net)}">${inrSigned(m.net)}</b></div>`).join('')}</div>
      </section>

      <section class="sec" id="recent">
        <div class="sec-head"><h2 class="sec-title">Recent trades</h2><a class="link" href="#trades">See all</a></div>
        <div class="list">${D.log.slice(-5).reverse().map(tradeItem).join('')}</div>
      </section>
      <a class="btn btn-ghost" href="#stats">All statistics</a>
      <p class="foot">Data till ${esc(fmtDT(D.lastBar))} ${esc(D.lastBar.slice(0, 4))} · ${S.bars.t.length.toLocaleString('en-IN')} candles · ₹${st.chargePerLot}/lot charges</p>`;
  }

  function viewMonths(D) {
    const max = Math.max(1, ...D.monthly.map((m) => Math.abs(m.net)));
    const s = D.summary;
    return `
      <h1 class="page-title">Months</h1>
      <p class="page-sub">${s.posMonths} of ${s.totalMonths} months in profit, after charges</p>
      <section class="tri"><div><span class="cell-k">Best</span><span class="cell-v up">${inrShort(s.bm.net)}</span><span class="hint">${esc(s.bm.label)}</span></div><div><span class="cell-k">Worst</span><span class="cell-v down">${inrShort(s.wm.net)}</span><span class="hint">${esc(s.wm.label)}</span></div><div><span class="cell-k">Average</span><span class="cell-v">${inrShort(s.avgMonth)}</span><span class="hint">per month</span></div></section>
      <section class="sec"><div class="chart-host" id="month-bars"></div></section>
      <section class="sec"><div class="list">
        ${D.monthly.slice().reverse().map((m) => `
          <button type="button" class="mrow" data-month="${m.month}">
            <span><span class="item-title">${esc(m.label)}</span><span class="item-sub">${m.trades} trades · ${pct(m.winRate, 0)} won · total ${inrShort(m.cum)}</span></span>
            <span class="item-val ${tone(m.net)}">${inrSigned(m.net)}</span>
            <span class="mbar"><i style="width:${(100 * Math.abs(m.net) / max).toFixed(1)}%;background:${m.net >= 0 ? 'var(--up)' : 'var(--down)'}"></i></span>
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
    let cells = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'].map((w) => `<div class="cal-wd">${w.slice(0, 2)}</div>`).join('');
    for (let i = 0; i < firstDow; i++) cells += '<div class="cal-day blank"></div>';
    for (let dd = 1; dd <= nDays; dd++) {
      const key = `${S.calMonth}-${String(dd).padStart(2, '0')}`, d = byDate.get(key);
      if (d && d.active) {
        const k = 14 + Math.round(56 * Math.sqrt(Math.abs(d.net) / maxAbs));
        const bg = d.net > 0 ? `color-mix(in srgb, var(--up) ${k}%, var(--surface))` : d.net < 0 ? `color-mix(in srgb, var(--down) ${k}%, var(--surface))` : 'var(--line-strong)';
        cells += `<button type="button" class="cal-day has" data-day="${key}" style="background:${bg}" aria-label="${esc(fmtDate(key))}: ${esc(inr(d.net))}">${dd}<small>${esc(inrShort(d.net).replace('₹', ''))}</small></button>`;
      } else cells += `<div class="cal-day">${dd}</div>`;
    }
    return `
      <h1 class="page-title">Days</h1>
      <p class="page-sub">Each day marked to its closing price. Tap a day for its trades.</p>
      <section class="sec">
        <div class="cal-head">
          <button type="button" class="icon-btn" id="cal-prev" aria-label="Previous month" ${idx <= 0 ? 'disabled' : ''}><svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg></button>
          <div class="cal-title"><b>${esc(m.label)}</b><span class="${tone(m.net)}">${inrSigned(m.net)}</span></div>
          <button type="button" class="icon-btn" id="cal-next" aria-label="Next month" ${idx >= months.length - 1 ? 'disabled' : ''}><svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg></button>
        </div>
        <div class="cal-grid">${cells}</div>
        <div class="legend"><span><i style="background:var(--up)"></i>Profit</span><span><i style="background:var(--down)"></i>Loss</span><span><i style="background:var(--surface-2);box-shadow:inset 0 0 0 1px var(--line-strong)"></i>No position</span></div>
      </section>
      <section class="sec"><div class="rows">
        <div class="row"><span>Trades closed</span><b>${m.trades} <small>${pct(m.winRate, 0)} won</small></b></div>
        <div class="row"><span>Best day</span><b class="up">${inr(m.best)}</b></div>
        <div class="row"><span>Worst day</span><b class="down">${inr(m.worst)}</b></div>
        <div class="row"><span>Charges</span><b>${inr(m.charges)}</b></div>
      </div></section>`;
  }

  function viewTrades(D) {
    const f = S.tradeFilter, mo = S.tradeMonth;
    const list = D.log.filter((t) => (!mo || t.month === mo) && (f === 'all' || (f === 'win' && t.net > 0) || (f === 'loss' && t.net <= 0) || (f === 'buy' && t.side === 'BUY') || (f === 'sell' && t.side === 'SELL')));
    const months = [...new Set(D.log.map((t) => t.month))].reverse();
    const tab = (k, label) => `<button type="button" class="tab-f" data-filter="${k}" aria-pressed="${f === k}">${label}</button>`;
    const net = sum(list.map((t) => t.net));
    return `
      <h1 class="page-title">Trades</h1>
      <p class="page-sub">${list.length} trades · <span class="mono ${tone(net)}">${inrSigned(net)}</span></p>
      <div class="tabs">${tab('all', 'All')}${tab('win', 'Winners')}${tab('loss', 'Losers')}${tab('buy', 'Buy')}${tab('sell', 'Sell')}</div>
      <select class="select" id="trade-month" aria-label="Month"><option value="">All months</option>${months.map((m) => `<option value="${m}" ${m === mo ? 'selected' : ''}>${esc(monthLabel(m))}</option>`).join('')}</select>
      <section class="sec"><div class="list">${list.length ? list.slice().reverse().map(tradeItem).join('') : '<p class="empty">No trades match.</p>'}</div></section>`;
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
      <h1 class="page-title">Journal</h1>
      <p class="page-sub">Trades you actually took. Saved on this phone only.</p>
      <section class="sec">
        <div class="pl-head" style="padding-bottom:14px">
          <div class="pl-label">Your real P&amp;L after charges</div>
          <div class="pl-value ${tone(total)}">${inr(total)}</div>
          <div class="pl-sub"><span>${entries.length} trades</span>${entries.length ? `<span>${pct(100 * wins / entries.length, 0)} won</span>` : ''}</div>
        </div>
      </section>
      <section class="sec">
        <div class="sec-head"><h2 class="sec-title">Add a trade</h2></div>
        <form class="form" id="journal-form">
          <div class="row2">
            <div class="field"><label for="j-date">Date</label><input id="j-date" name="date" type="date" required value="${today}"></div>
            <div class="field"><label for="j-side">Side</label><select id="j-side" name="side"><option>BUY</option><option>SELL</option></select></div>
          </div>
          <div class="row2">
            <div class="field"><label for="j-entry">Entry</label><input id="j-entry" name="entry" type="number" step="0.05" inputmode="decimal" required placeholder="63234.75"></div>
            <div class="field"><label for="j-exit">Exit</label><input id="j-exit" name="exit" type="number" step="0.05" inputmode="decimal" required placeholder="63040.90"></div>
          </div>
          <div class="field"><label for="j-lots">Lots (1 lot = ${st.lotQty} qty)</label><input id="j-lots" name="lots" type="number" min="1" step="1" value="${st.lots}" required></div>
          <div class="field"><label for="j-notes">Notes</label><textarea id="j-notes" name="notes" placeholder="Why you took it, what to do differently"></textarea></div>
          <button class="btn" type="submit">Save trade</button>
        </form>
      </section>
      <section class="sec">
        <div class="sec-head"><h2 class="sec-title">Logged trades</h2></div>
        <div class="list">${entries.length ? entries.map((e, i) => {
          const bt = byDate.get(e.date);
          return `<div class="item" style="cursor:default">
            <span class="tag ${e.side === 'BUY' ? 'buy' : 'sell'}">${e.side}</span>
            <span class="item-main"><span class="item-title">${esc(fmtDate(e.date))} · ${esc(e.lots)} lot${Number(e.lots) > 1 ? 's' : ''}</span>
              <span class="item-sub">${pts(e.entry)} → ${pts(e.exit)}${bt ? ' · system ' + esc(inrShort(bt.net * Number(e.lots) / st.lots)) : ''}</span>
              ${e.notes ? `<span class="hint" style="white-space:normal">${esc(e.notes)}</span>` : ''}</span>
            <span class="item-val ${tone(pnls[i])}">${inrSigned(pnls[i])}<small><button type="button" class="link" data-del="${esc(e.id)}">Delete</button></small></span>
          </div>`;
        }).join('') : '<p class="empty">Nothing logged yet.</p>'}</div>
      </section>`;
  }

  function viewStats(D) {
    const s = D.summary;
    const row = (k, v) => `<div class="row"><span>${k}</span><b>${v}</b></div>`;
    const block = (title, rows) => `<section class="sec"><div class="sec-head"><h2 class="sec-title">${title}</h2></div><div class="rows">${rows}</div></section>`;
    return `
      <h1 class="page-title">Statistics</h1>
      <p class="page-sub">${esc(fmtDate(s.first))} to ${esc(fmtDate(s.last))} · ${S.settings.lots} lot${S.settings.lots > 1 ? 's' : ''} · ${S.settings.mode}</p>
      <section class="sec"><div class="sec-head"><h2 class="sec-title">Drawdown from the previous high</h2></div><div class="chart-host" id="dd-chart" style="min-height:110px"></div></section>
      ${block('Returns', row('Gross P&amp;L', `${inr(s.gross)} <small>${pct(s.grossPct)}</small>`) + row('Charges', inr(s.charges)) + row('Net P&amp;L', `${inr(s.net)} <small>${pct(s.netPct)}</small>`) + row('CAGR', pct(s.cagr)) + row('Average month', inr(s.avgMonth)) + row('Average day in a position', inr(s.avgDay)) + row('Best day', `${inr(s.best.net)} <small>${esc(fmtDate(s.best.date))}</small>`) + row('Worst day', `${inr(s.worst.net)} <small>${esc(fmtDate(s.worst.date))}</small>`) + row('Best month', `${inr(s.bm.net)} <small>${esc(s.bm.label)}</small>`) + row('Worst month', `${inr(s.wm.net)} <small>${esc(s.wm.label)}</small>`) + row('Months in profit', `${s.posMonths} / ${s.totalMonths}`) + row("Top 5 days' share of profit", pct(s.top5)))}
      ${block('Risk', row('Max drawdown', `${inr(s.maxdd)} <small>${pct(s.maxddPct)}</small>`) + row('Max drawdown on', esc(fmtDate(s.maxddDate))) + row('Longest below a high', `${s.longest} days${s.underwater ? ' <small>ongoing</small>' : ''}`) + row('Longest recovery', `${s.recover} days`) + row('Current drawdown', `${inr(s.curdd)} <small>${pct(s.curddPct)}</small>`) + row('Daily VaR 95%', pct(s.var95, 2)) + row('Worst 5% days, average', pct(s.cvar95, 2)) + row('Ulcer index', num(s.ulcer)) + row('Margin assumed', inr(s.capital)) + row('Largest losing trade', inr(s.bigLoss)))}
      ${block('Ratios', row('Sharpe', num(s.sharpe)) + row('Sortino', num(s.sortino)) + row('Calmar', num(s.calmar)) + row('Profit factor', num(s.pf)) + row('Recovery factor', num(s.recovery)) + row('Volatility (yearly)', pct(s.vol)) + row('Winning days', `${pct(s.winRateDays)} <small>${s.winDays}W ${s.lossDays}L ${s.beDays}BE</small>`) + row('Winning trades', pct(s.tradeWin)) + row('Median day', inr(s.median)) + row('Average trade', inr(s.avgTrade)) + row('Largest winning trade', inr(s.bigWin)))}
      ${block('Activity', row('Trading days', s.tradingDays) + row('Days in a position', s.activeDays) + row('Closed trades', `${s.trades} <small>${s.longs} buy · ${s.shorts} sell</small>`) + row('Trades per day', num(s.perDay)) + row('Net from buys', inr(s.longNet)) + row('Net from sells', inr(s.shortNet)) + row('Exits: trail / reverse', `${s.trailExits} / ${s.revExits}`) + row('Average winning day', inr(s.avgWinDay)) + row('Average losing day', inr(s.avgLossDay)) + row('Avg win / loss trade', `${inr(s.avgWinTrade)} / ${inr(s.avgLossTrade)}`) + row('Best / worst streak', `${s.bestStreak}W / ${s.worstStreak}L`) + row('Average hold', `${num(s.hold, 1)} h`))}`;
  }

  function viewSettings() {
    const st = S.settings;
    const field = (id, label, val, attrs = '') => `<div class="field"><label for="${id}">${label}</label><input id="${id}" name="${id}" value="${esc(val)}" ${attrs}></div>`;
    return `
      <h1 class="page-title">Settings</h1>
      ${isStandalone() ? '' : `<section class="sec sec-pad"><div class="app-line"><img src="icon-192.png" alt=""><div><b>Install BNF Pulse</b><p class="hint">Add it to your home screen. No app store needed.</p></div></div><button class="btn" type="button" id="install-from-settings" style="margin-top:12px;width:100%">Install</button></section>`}
      <section class="sec">
        <div class="sec-head"><h2 class="sec-title">Look</h2></div>
        <div class="form">
          <div class="field"><label for="theme-pref">Theme</label>
            <select id="theme-pref" class="select">
              <option value="dark" ${themePref() === 'dark' ? 'selected' : ''}>Night (dark)</option>
              <option value="light" ${themePref() === 'light' ? 'selected' : ''}>Day (soft light)</option>
              <option value="system" ${themePref() === 'system' ? 'selected' : ''}>Same as phone</option>
            </select>
          </div>
        </div>
      </section>
      <section class="sec">
        <div class="sec-head"><h2 class="sec-title">Trading</h2></div>
        <form class="form" id="settings-form">
          ${field('name', 'Your name (optional)', st.name, 'type="text" autocomplete="nickname"')}
          <div class="row2">${field('lotQty', 'Quantity per lot', st.lotQty, 'type="number" min="1" step="1" inputmode="numeric"')}${field('chargePerLot', 'Charges ₹ / lot / trade', st.chargePerLot, 'type="number" min="0" step="1" inputmode="numeric"')}</div>
          ${field('marginPerLot', 'Margin per lot ₹ (for % and CAGR)', st.marginPerLot, 'type="number" min="1000" step="1000" inputmode="numeric"')}
          <div class="row2">${field('trailMul', 'v11 trail (× ATR)', st.trailMul, 'type="number" min="0.5" step="0.5" inputmode="decimal"')}${field('trailStart', 'Trail starts after (× ATR)', st.trailStart, 'type="number" min="0" step="0.5" inputmode="decimal"')}</div>
          <p class="hint">Backtested defaults: 30 qty, ₹150, ₹2,50,000, trail 3 × ATR after 2 × ATR.</p>
          <button class="btn" type="submit">Save</button>
        </form>
      </section>
      <section class="sec sec-pad">
        <h2 class="sec-title" style="margin-bottom:6px">Market data</h2>
        <p class="hint">Data till ${esc(fmtDT(S.bars.t[S.bars.t.length - 1]))} ${esc(S.bars.t[S.bars.t.length - 1].slice(0, 4))} · ${S.bars.t.length.toLocaleString('en-IN')} five-minute candles.</p>
        <p class="hint" style="margin-top:6px">During market hours new 5-minute candles arrive about every 5 minutes, and the app checks every 2 minutes while it is open. You can also import a 5-minute CSV exported from TradingView.</p>
        <div class="btn-row" style="margin-top:12px"><label class="btn btn-ghost" for="csv-input">Import CSV</label><input id="csv-input" type="file" accept=".csv,text/csv" hidden></div>
      </section>
      <section class="sec sec-pad">
        <h2 class="sec-title" style="margin-bottom:6px">Backup</h2>
        <p class="hint">Journal, settings and candles live on this phone. Save a backup to move them to another phone.</p>
        <div class="btn-row" style="margin-top:12px">
          <button class="btn btn-ghost" type="button" id="backup-btn">Save backup</button>
          <label class="btn btn-ghost" for="restore-input">Restore</label>
          <input id="restore-input" type="file" accept=".json,application/json" hidden>
        </div>
        <div class="btn-row" style="margin-top:10px"><button class="btn btn-danger" type="button" id="reset-btn">Reset market data</button></div>
      </section>
      <p class="foot">BNF Pulse ${APP_VERSION} · Backtest results are not a promise of future profit.</p>`;
  }

  // ---------- render + routing
  const ROUTES = { home: viewHome, months: viewMonths, calendar: viewCalendar, trades: viewTrades, journal: viewJournal, stats: viewStats, settings: viewSettings };
  function route() { const r = location.hash.replace('#', ''); return ROUTES[r] ? r : 'home'; }

  function paintShell() {
    const st = S.settings, b = S.bars;
    document.querySelectorAll('.seg-btn').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.mode === st.mode)));
    const li = $('#lots-input');
    if (document.activeElement !== li) { li.value = String(st.lots); li.style.width = Math.max(2, String(st.lots).length + 0.4) + 'ch'; }
    $('#lots-unit').textContent = st.lots > 1 ? 'lots' : 'lot';
    $('#who').textContent = st.name ? `· ${st.name}` : '';
    const n = b.c.length, last = b.c[n - 1], day = b.t[n - 1].slice(0, 10);
    let i = n - 1; while (i > 0 && b.t[i].slice(0, 10) === day) i--;
    const prev = b.t[i].slice(0, 10) !== day ? b.c[i] : null;
    $('#tk-ltp').textContent = pts(last);
    const chg = $('#tk-chg');
    if (prev) { const d = last - prev; chg.textContent = `${d >= 0 ? '+' : ''}${pct(100 * d / prev, 2)}`; chg.title = ptsSigned(d) + ' pts'; chg.className = 'chg ' + tone(d); } else chg.textContent = '';
    $('#tk-when').textContent = fmtDT(b.t[n - 1]);
  }

  function drawCharts(r, D) {
    if (r === 'home') lineChart($('#pl-chart'), rangeDays(D.days));
    if (r === 'months') barsSVG($('#month-bars'), D.monthly);
    if (r === 'stats') ddChart($('#dd-chart'), D.days);
  }

  function render() {
    if (!S.bars) return;
    const r = route(), st = S.settings;
    const D = r === 'settings' ? null : derive(st.mode);
    S.lastD = D;
    $('#view').innerHTML = ROUTES[r](D);
    document.querySelectorAll('.tab').forEach((a) => a.setAttribute('aria-current', a.dataset.tab === r || (r === 'stats' && a.dataset.tab === 'home') ? 'page' : 'false'));
    $('#controls').hidden = r === 'settings';
    paintShell();
    if (D) drawCharts(r, D);
    bindView(r, D);
  }

  function openSheet(title, html) {
    $('#sheet-title').textContent = title;
    $('#sheet-body').innerHTML = html;
    $('#sheet').hidden = false; $('#sheet-backdrop').hidden = false;
    $('#sheet-close').focus();
  }
  function closeSheet() { $('#sheet').hidden = true; $('#sheet-backdrop').hidden = true; document.querySelectorAll('.pointer').forEach((n) => n.remove()); }

  function tradeSheet(D, n) {
    const t = D.log.find((x) => x.n === n);
    if (!t) return;
    const row = (k, v) => `<div class="row"><span>${k}</span><b>${v}</b></div>`;
    openSheet(`Trade ${t.n} · ${t.side}`, `
      <div class="pl-value ${tone(t.net)}" style="margin:0">${inrSigned(t.net)}</div>
      <div class="rows">
        ${row('Entry', `${pts(t.entry)} <small>${esc(fmtDT(t.entryTime))}</small>`)}${row('Exit', `${pts(t.exit)} <small>${esc(fmtDT(t.exitTime))}</small>`)}
        ${row('Points', ptsSigned(t.points))}${row('Best while open', ptsSigned(t.best))}
        ${row('Gross', inr(t.gross))}${row('Charges', inr(t.charges))}${row('Exit by', t.why === 'Trail stop' ? 'trail stop' : 'reverse signal')}${row('Held', `${num(t.hold, 1)} h`)}
      </div>`);
  }

  function daySheet(D, key) {
    const d = D.days.find((x) => x.date === key);
    if (!d) return;
    const closedToday = D.log.filter((t) => t.date === key);
    openSheet(fmtDate(key), `
      <div class="pl-value ${tone(d.net)}" style="margin:0">${inrSigned(d.net)}</div>
      <p class="hint">Marked to the day's close. Running total ${inr(d.cum)}${d.dd < 0 ? ', ' + inr(d.dd) + ' below the high' : ', at a high'}.</p>
      <div class="list" style="border:1px solid var(--line);border-radius:6px">${closedToday.length ? closedToday.map(tradeItem).join('') : '<p class="empty">No trade closed this day. The P&amp;L is the open position moving.</p>'}</div>`);
    $('#sheet-body').querySelectorAll('[data-trade]').forEach((b) => b.addEventListener('click', () => tradeSheet(D, Number(b.dataset.trade))));
  }

  function bindView(r, D) {
    const view = $('#view');
    view.querySelectorAll('[data-trade]').forEach((b) => b.addEventListener('click', () => tradeSheet(D, Number(b.dataset.trade))));
    if (r === 'home') view.querySelectorAll('[data-range]').forEach((b) => b.addEventListener('click', () => { S.range = b.dataset.range; render(); }));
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
        if (!entry.date || !Number.isFinite(entry.entry) || !Number.isFinite(entry.exit)) { toast('Fill in the date, entry and exit.'); return; }
        S.journal.push(entry); await kvSet('journal', S.journal);
        toast(`Saved · ${inrSigned(journalPnl(entry))}`); render();
      });
      view.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
        if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Tap again'; setTimeout(() => { b.dataset.armed = ''; b.textContent = 'Delete'; }, 3000); return; }
        S.journal = S.journal.filter((x) => x.id !== b.dataset.del); await kvSet('journal', S.journal);
        toast('Deleted'); render();
      }));
    }
    if (r === 'settings') bindSettings();
  }

  function bindSettings() {
    const inst = $('#install-from-settings');
    if (inst) inst.addEventListener('click', getApp);
    $('#theme-pref').addEventListener('change', (e) => applyTheme(e.target.value));
    $('#settings-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = new FormData(e.target), st = S.settings;
      const pos = (k, min) => { const v = Number(f.get(k)); return Number.isFinite(v) && v >= min ? v : st[k]; };
      Object.assign(st, { name: String(f.get('name') || '').trim().slice(0, 30), lotQty: pos('lotQty', 1), chargePerLot: pos('chargePerLot', 0), marginPerLot: pos('marginPerLot', 1000), trailMul: pos('trailMul', 0.5), trailStart: pos('trailStart', 0) });
      await kvSet('settings', st); toast('Saved'); render();
    });
    $('#csv-input').addEventListener('change', async (e) => {
      const file = e.target.files[0]; if (!file) return;
      try {
        const rows = BNF.parseCSV(await file.text());
        const step = BNF.medianStepMinutes(rows);
        if (step !== 5) { toast(`This file has ${Number.isFinite(step) ? step + '-minute' : 'unknown'} candles. Export the 5-minute chart.`); return; }
        const { bars, added } = BNF.mergeBars(S.bars, rows);
        S.bars = bars; S.cache = {}; await kvSet('bars', bars);
        toast(added ? `Added ${added.toLocaleString('en-IN')} candles` : 'No new candles in that file');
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
    if (!r.ok) throw new Error('Could not load the candles.');
    return r.json();
  }

  // ---------- daily auto-update: the site's candles.json gets new candles every evening
  // Two sources: candles.json on the site (full history, added once a day after the close) and
  // recent.json on the repo's `data` branch (last few days, refreshed every 5 minutes in market hours).
  const LIVE_URL = 'https://raw.githubusercontent.com/satyam2976/bnf-pulse/data/recent.json';
  let lastCheck = 0, checking = false;
  async function getJSON(url) {
    try {
      const r = await fetch(url + (url.includes('?') ? '&' : '?') + 'ts=' + Date.now(), { cache: 'no-store' });
      return r.ok ? await r.json() : null;
    } catch (e) { return null; }
  }
  async function refreshData(quiet) {
    if (!S.bars || checking || Date.now() - lastCheck < 60 * 1000) return;
    checking = true; lastCheck = Date.now();
    try {
      const [daily, live] = await Promise.all([getJSON('candles.json'), getJSON(LIVE_URL)]);
      const lastHave = S.bars.t[S.bars.t.length - 1];
      const rows = [];
      [daily, live].forEach((src) => {
        if (!src || !Array.isArray(src.t)) return;
        for (let i = 0; i < src.t.length; i++) if (src.t[i] > lastHave) rows.push([src.t[i], src.o[i], src.h[i], src.l[i], src.c[i]]);
      });
      if (!rows.length) return;
      const { bars, added } = BNF.mergeBars(S.bars, rows);
      if (!added) return;
      S.bars = bars; S.cache = {}; await kvSet('bars', bars);
      render();
      if (!quiet) toast(`Updated · data till ${fmtDT(bars.t[bars.t.length - 1])}`);
    } finally { checking = false; }
  }

  // ---------- install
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
      if (choice && choice.outcome === 'accepted') toast('Installing…');
      return;
    }
    const p = platform();
    const k = (svg) => `<span class="kbd">${svg}</span>`;
    const steps = {
      'ios-chrome': [['Tap Share', `${k(ICON.share)} at the top right, in the address bar.`], ['Tap Add to Home Screen', `${k(ICON.plus)} in the list.`], ['Tap Add', 'Open BNF Pulse from your home screen from now on.']],
      'ios-safari': [['Tap Share', `${k(ICON.share)} in the bottom bar.`], ['Tap Add to Home Screen', `${k(ICON.plus)} in the list.`], ['Tap Add', 'Open BNF Pulse from your home screen from now on.']],
      'ios-other': [['Open this link in Safari or Chrome', 'This browser cannot add apps to the home screen.'], ['Share → Add to Home Screen', `${k(ICON.share)} then ${k(ICON.plus)}.`]],
      android: [['Open the Chrome menu', `${k(ICON.dots)} at the top right.`], ['Tap Install app', 'Or “Add to Home screen”, then Install.']],
      desktop: [['Open this link on your phone', 'In Chrome or Safari.'], ['Add it to the home screen', `${k(ICON.share)} Share → Add to Home Screen.`]],
    }[p];
    openSheet('Install BNF Pulse', `
      <div class="app-line"><img src="icon-192.png" alt=""><div><b>BNF Pulse</b><p class="hint">Free · no app store · about 1 MB</p></div></div>
      <ol class="steps">${steps.map(([t, d]) => `<li><b>${t}</b><span>${d}</span></li>`).join('')}</ol>
      <p class="hint">iPhones only install App Store apps, so there is no APK for iOS. The home-screen app opens full screen and works offline.</p>`);
    if (p === 'ios-chrome') document.body.insertAdjacentHTML('beforeend', '<div class="pointer top">Share is here ↑</div>');
    if (p === 'ios-safari') document.body.insertAdjacentHTML('beforeend', '<div class="pointer bottom">Share is here ↓</div>');
  }

  // ---------- global controls
  function blockZoom() {
    // iOS ignores user-scalable=no, so stop pinch zoom ourselves.
    // Double-tap zoom is turned off by `touch-action: manipulation` in app.css, which keeps fast taps (lots +/−) working.
    ['gesturestart', 'gesturechange', 'gestureend'].forEach((ev) => document.addEventListener(ev, (e) => e.preventDefault(), { passive: false }));
    document.addEventListener('touchmove', (e) => { if (e.touches && e.touches.length > 1) e.preventDefault(); }, { passive: false });
  }

  function bindShell() {
    blockZoom();
    document.querySelectorAll('.seg-btn').forEach((b) => b.addEventListener('click', async () => { S.settings.mode = b.dataset.mode; await kvSet('settings', S.settings); render(); }));
    const MAX_LOTS = 999;
    const setLots = async (n) => {
      const v = Math.min(MAX_LOTS, Math.max(1, Math.round(Number(n)) || 1));
      if (v === S.settings.lots) { paintShell(); return; }
      S.settings.lots = v; await kvSet('settings', S.settings); render();
    };
    $('#lots-minus').addEventListener('click', () => setLots(S.settings.lots - 1));
    $('#lots-plus').addEventListener('click', () => setLots(S.settings.lots + 1));
    const li = $('#lots-input');
    li.addEventListener('focus', () => { li.style.width = '4ch'; setTimeout(() => li.select(), 0); });
    li.addEventListener('input', () => { li.value = li.value.replace(/[^0-9]/g, '').slice(0, 3); });
    li.addEventListener('keydown', (e) => { if (e.key === 'Enter') li.blur(); });
    li.addEventListener('blur', () => setLots(li.value === '' ? S.settings.lots : li.value));
    $('#open-settings').addEventListener('click', () => { location.hash = '#settings'; });
    $('#theme-toggle').addEventListener('click', () => {
      const now = document.documentElement.getAttribute('data-theme');
      applyTheme(now === 'light' ? 'dark' : 'light');
      const sel = $('#theme-pref'); if (sel) sel.value = themePref();
    });
    $('#get-app').addEventListener('click', getApp);
    $('#sheet-close').addEventListener('click', closeSheet);
    $('#sheet-backdrop').addEventListener('click', closeSheet);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSheet(); });
    window.addEventListener('hashchange', () => { closeSheet(); render(); window.scrollTo(0, 0); });
    let rt = null, lastW = window.innerWidth;
    window.addEventListener('resize', () => {
      clearTimeout(rt);
      rt = setTimeout(() => {
        if (Math.abs(window.innerWidth - lastW) < 2 || !S.lastD) return;
        lastW = window.innerWidth;
        drawCharts(route(), S.lastD);
      }, 200);
    });
    if (!isStandalone()) $('#get-app').hidden = false;
    window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); S.deferredPrompt = e; $('#get-app').hidden = false; });
    window.addEventListener('appinstalled', () => { $('#get-app').hidden = true; toast('Installed'); });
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
      window.addEventListener('focus', () => refreshData(false));
      window.addEventListener('pageshow', () => refreshData(false));
      // while the app is open, look for new candles every 2 minutes
      setInterval(() => { if (document.visibilityState === 'visible') refreshData(false); }, 2 * 60 * 1000);
    } catch (err) {
      $('#view').innerHTML = `<p class="empty">${esc(err.message || 'Something went wrong while loading.')} Check your connection and open the app again.</p>`;
    }
  }
  start();
})();
