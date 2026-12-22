/* AAP Insight: loads files, keeps the data in this browser (IndexedDB),
   and draws the wheel dashboard and a free-form table explorer. */
(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (n, d = 0) => Number(n || 0).toLocaleString('th-TH', { maximumFractionDigits: d });
  const baht = n => '฿' + fmt(n);
  const pad = n => String(n).padStart(2, '0');
  const monthKey = t => { const d = new Date(t); return d.getFullYear() + '-' + pad(d.getMonth() + 1); };
  const dayKey = t => { const d = new Date(t); return monthKey(t) + '-' + pad(d.getDate()); };
  const monthLabel = (k, long) => { const [y, m] = k.split('-'); return new Date(+y, +m - 1, 1).toLocaleDateString('th-TH', { month: long ? 'long' : 'short', year: long ? 'numeric' : '2-digit' }); };
  const when = t => new Date(t).toLocaleString('th-TH', { day: 'numeric', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit' });
  const ST = { choose: 'รอเลือกของ', won: 'รอรับที่สาขา', pts: 'รอสแกนแต้ม', 'pts-ok': 'รับแต้มแล้ว', done: 'รับของแล้ว' };
  const BORDER = ['ekkamai', 'chula', 'ramintra', 'fashion'];

  /* ---------- storage (this browser only) ---------- */
  const DBN = 'aap-insight', KEY = 'data';
  let state = { spin: [], tables: [], files: [] };
  function idb() {
    return new Promise((ok, no) => {
      const r = indexedDB.open(DBN, 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
    });
  }
  async function save() {
    try { const db = await idb(); await new Promise((ok, no) => { const tx = db.transaction('kv', 'readwrite'); tx.objectStore('kv').put(state, KEY); tx.oncomplete = ok; tx.onerror = () => no(tx.error); }); db.close(); return true; }
    catch { toast('เบราว์เซอร์นี้เก็บข้อมูลไว้ไม่ได้ เปิดใหม่ต้องเลือกไฟล์อีกครั้ง'); return false; }
  }
  async function restore() {
    try { const db = await idb(); const v = await new Promise((ok, no) => { const r = db.transaction('kv').objectStore('kv').get(KEY); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }); db.close();
      if (v && Array.isArray(v.spin)) state = { spin: v.spin, tables: v.tables || [], files: v.files || [] }; } catch {}
  }

  let toastT = 0;
  function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 3200); }
  function download(blob, name) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }

  /* ---------- loading files ---------- */
  async function addFiles(list) {
    const files = Array.from(list || []).filter(f => /\.(json|xlsx|csv|zip)$/i.test(f.name));
    if (!files.length) return toast('ไม่พบไฟล์ .json .xlsx .csv หรือ .zip');
    toast('กำลังอ่าน ' + files.length + ' ไฟล์…');
    const got = await Parse.readFiles(files);
    const before = state.spin.length;
    state.spin = Parse.mergeSpins(state.spin, got.spin);
    for (const t of got.tables) { state.tables = state.tables.filter(x => x.name !== t.name); state.tables.push(t); }
    const at = Date.now();
    state.files = got.report.map(r => ({ ...r, at })).concat(state.files).slice(0, 2000);
    await save();
    const bad = got.report.filter(r => r.error).length, added = state.spin.length - before;
    toast('อ่านแล้ว ' + (got.report.length - bad) + ' ไฟล์' + (added ? ' · วงล้อใหม่ ' + fmt(added) + ' รายการ' : '') +
      (got.tables.length ? ' · ตาราง ' + got.tables.length : '') + (bad ? ' · อ่านไม่ได้ ' + bad : ''));
    if (!state.spin.length && state.tables.length) tab = 'tables';
    if (bad && !got.spin.length && !got.tables.length) tab = 'files';
    render();
  }
  async function readDropped(dt) {
    const out = [];
    const walk = async entry => {
      if (!entry) return;
      if (entry.isFile) out.push(await new Promise(ok => entry.file(f => ok(f), () => ok(null))));
      else if (entry.isDirectory) {
        const reader = entry.createReader();
        let batch;
        do { batch = await new Promise(ok => reader.readEntries(ok, () => ok([]))); for (const e of batch) await walk(e); } while (batch.length);
      }
    };
    const items = Array.from(dt.items || []).map(i => i.webkitGetAsEntry && i.webkitGetAsEntry());
    if (items.length && items.every(Boolean)) { for (const e of items) await walk(e); return out.filter(Boolean); }
    return Array.from(dt.files || []);
  }

  /* ---------- member sync: the central list shared with the website's back office (Google Apps Script) ----------
     Read only. The URL and access code are typed once per device and kept in this browser, never in the code. */
  const LINK = 'aap-insight-members', MT = 'สมาชิก (ซิงค์)';
  const EXEC = /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/;
  const CH = { form: 'กรอกแบบฟอร์ม', google: 'Google', line: 'LINE', other: 'อื่น ๆ', test: 'สมาชิกทดลอง' };
  const WHY = { unauthorized: 'รหัสไม่ถูกต้อง', locked: 'ใส่รหัสผิดหลายครั้ง รอ 10 นาทีแล้วลองใหม่', not_configured: 'ยังไม่ได้ตั้ง MEMBERS_CODE ใน Apps Script' };
  const link = () => { try { const x = JSON.parse(localStorage.getItem(LINK)); return x && EXEC.test(x.url) && x.code ? x : null; } catch { return null; } };
  async function syncMembers(c = link(), loud = false) {
    if (!c) return false;
    const res = await fetch(c.url, { method: 'POST', body: JSON.stringify({ code: c.code, action: 'list' }), signal: AbortSignal.timeout(30000) })
      .then(r => r.json()).catch(() => null);
    if (!res?.ok || !Array.isArray(res.rows)) { if (loud) toast(WHY[res?.error] || 'ซิงค์ไม่ได้ ใช้ข้อมูลล่าสุดที่มีในเครื่อง'); return false; }
    try { localStorage.setItem(LINK, JSON.stringify(c)); } catch {}
    const old = state.tables.find(t => t.name === MT);
    if (old && old.at === res.at) { if (loud) toast('ข้อมูลล่าสุดแล้ว'); return true; }
    const cols = [['ชื่อ', 'text'], ['เบอร์', 'text'], ['อีเมล', 'text'], ['ช่องทาง', 'text'], ['สมัครเมื่อ', 'date'], ['แต้ม', 'number'], ['LINE', 'text'], ['แต้มบัตร LINE', 'number']].map(([key, type]) => ({ key, type }));
    const table = { name: MT, at: res.at, cols, rows: res.rows.map(r => ({ 'ชื่อ': r.name || null, 'เบอร์': r.phone || null, 'อีเมล': r.email || null, 'ช่องทาง': CH[r.channel] || r.channel || null,
      'สมัครเมื่อ': r.joined || null, 'แต้ม': r.points || 0, 'LINE': r.line ? 'ผูกแล้ว' : 'ยังไม่ผูก', 'แต้มบัตร LINE': r.card })) };
    if (old) state.tables[state.tables.indexOf(old)] = table; else state.tables.push(table);
    await save(); render();
    if (loud) toast('ซิงค์สมาชิก ' + fmt(res.rows.length) + ' คนแล้ว');
    return true;
  }

  /* ---------- wheel dashboard ---------- */
  const F = { from: '', to: '', branches: new Set(), type: 'real', staff: '', src: '' };
  let tab = 'spin', recQ = '', recLimit = 200, staffSort = { k: 'n', d: -1 };
  const charts = {};
  const css = v => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
  const bColor = b => css('--b-' + (BORDER.includes(b) ? b : 'other'));
  const months = () => [...new Set(state.spin.map(r => monthKey(r.at)))].sort();

  function filtered(opts = {}) {
    const from = opts.from ?? F.from, to = opts.to ?? F.to;
    return state.spin.filter(r => {
      if (F.type === 'real' && !r.real) return false;
      if (F.type === 'test' && r.real) return false;
      if (!opts.allBranches && F.branches.size && !F.branches.has(r.b)) return false;
      if (F.staff && r.staff !== F.staff) return false;
      if (F.src && r.src !== F.src) return false;
      const m = monthKey(r.at);
      if (from && m < from) return false;
      if (to && m > to) return false;
      return true;
    });
  }
  const isGift = r => !!r.item && !r.pts;
  function totals(rows) {
    const amt = rows.filter(r => Number.isFinite(r.amount) && r.amount !== null);
    return {
      n: rows.length, sales: amt.reduce((s, r) => s + r.amount, 0), bills: amt.length,
      pts: rows.filter(r => r.st === 'pts-ok').reduce((s, r) => s + (r.pts || 0), 0),
      ptsWait: rows.filter(r => r.st === 'pts').reduce((s, r) => s + (r.pts || 0), 0),
      gifts: rows.filter(r => isGift(r) && r.st !== 'choose').length,
      cust: new Set(rows.map(r => r.cust).filter(Boolean)).size
    };
  }
  const prevMonth = k => { const [y, m] = k.split('-').map(Number); const d = new Date(y, m - 2, 1); return d.getFullYear() + '-' + pad(d.getMonth() + 1); };

  function renderSlicers() {
    const ms = months();
    const branches = [...new Set(state.spin.map(r => r.b))].sort((a, b) => ((BORDER.indexOf(a) + 1) || 99) - ((BORDER.indexOf(b) + 1) || 99));
    const staff = [...new Set(state.spin.map(r => r.staff).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'th'));
    const opt = (v, l, sel) => `<option value="${esc(v)}"${v === sel ? ' selected' : ''}>${esc(l)}</option>`;
    $('#slicers').innerHTML = `
      <label class="sl"><span>ตั้งแต่เดือน</span><select id="fFrom">${opt('', 'เริ่มต้น', F.from)}${ms.map(m => opt(m, monthLabel(m, true), F.from)).join('')}</select></label>
      <label class="sl"><span>ถึงเดือน</span><select id="fTo">${opt('', 'ล่าสุด', F.to)}${ms.map(m => opt(m, monthLabel(m, true), F.to)).join('')}</select></label>
      <div class="sl"><span>สาขา</span><div class="chips">${branches.map(b => `<button type="button" class="chip" data-br="${esc(b)}" aria-pressed="${F.branches.has(b)}" style="--c:${bColor(b)}"><i></i>${esc(Parse.branchName(b))}</button>`).join('')}</div></div>
      <div class="sl"><span>ประเภท</span><div class="seg" role="group" aria-label="ประเภท">${[['real', 'จริง'], ['test', 'ทดลอง'], ['all', 'ทั้งหมด']].map(([v, l]) => `<button type="button" data-type="${v}" aria-pressed="${F.type === v}">${l}</button>`).join('')}</div></div>
      <label class="sl"><span>พนักงาน</span><select id="fStaff">${opt('', 'ทุกคน', F.staff)}${staff.map(s => opt(s, s, F.staff)).join('')}</select></label>
      <label class="sl"><span>ช่องทาง</span><select id="fSrc">${opt('', 'ทั้งหมด', F.src)}${opt('หน้าร้าน', 'หน้าร้าน', F.src)}${opt('ออนไลน์', 'ออนไลน์', F.src)}</select></label>
      <div class="sl end"><button type="button" class="btn sm ghost" id="fReset">ล้างตัวกรอง</button><button type="button" class="btn sm" id="xlsxBtn">ดาวน์โหลด Excel สรุป</button></div>`;
    $('#fFrom').onchange = e => { F.from = e.target.value; if (F.to && F.from > F.to) F.to = F.from; renderSpin(); };
    $('#fTo').onchange = e => { F.to = e.target.value; if (F.from && F.to && F.from > F.to) F.from = F.to; renderSpin(); };
    $('#fStaff').onchange = e => { F.staff = e.target.value; renderSpin(); };
    $('#fSrc').onchange = e => { F.src = e.target.value; renderSpin(); };
    document.querySelectorAll('[data-br]').forEach(b => b.onclick = () => { const k = b.dataset.br; F.branches.has(k) ? F.branches.delete(k) : F.branches.add(k); renderSpin(); });
    document.querySelectorAll('[data-type]').forEach(b => b.onclick = () => { F.type = b.dataset.type; renderSpin(); });
    $('#fReset').onclick = () => { Object.assign(F, { from: '', to: '', type: 'real', staff: '', src: '' }); F.branches.clear(); renderSpin(); };
    $('#xlsxBtn').onclick = exportExcel;
  }

  function delta(now, before, money) {
    if (!before) return '';
    const p = (now - before) / before * 100;
    if (!Number.isFinite(p)) return '';
    return ` · <span class="${p >= 0 ? 'up' : 'down'}">${p >= 0 ? '▲' : '▼'} ${fmt(Math.abs(p), 0)}%</span> จากเดือนก่อน`;
  }
  function renderKpis(rows) {
    const t = totals(rows);
    const single = F.from && F.from === F.to;
    const p = single ? totals(filtered({ from: prevMonth(F.from), to: prevMonth(F.from) })) : null;
    const k = (label, value, sub) => `<div class="kpi"><span>${label}</span><b title="${esc(value)}">${value}</b><small>${sub || '&nbsp;'}</small></div>`;
    $('#kpis').innerHTML =
      k('จำนวนครั้งที่หมุน', fmt(t.n), p ? 'เดือนก่อน ' + fmt(p.n) + delta(t.n, p.n) : t.n ? 'ใน ' + fmt(new Set(rows.map(r => dayKey(r.at))).size) + ' วัน' : '') +
      k('ยอดซื้อรวม', baht(t.sales), p ? delta(t.sales, p.sales).replace(/^ · /, '') : t.bills < t.n ? 'มียอดซื้อ ' + fmt(t.bills) + ' บิล' : '') +
      k('ยอดเฉลี่ยต่อบิล', t.bills ? baht(t.sales / t.bills) : '–', p && p.bills ? 'เดือนก่อน ' + baht(p.sales / p.bills) : '') +
      k('แต้มที่ให้', fmt(t.pts), t.ptsWait ? 'รอสแกนอีก ' + fmt(t.ptsWait) + ' แต้ม' : 'ยืนยันสแกนแล้ว') +
      k('ของรางวัลที่ให้', fmt(t.gifts), p ? 'เดือนก่อน ' + fmt(p.gifts) : '') +
      k('ลูกค้า (เบอร์ไม่ซ้ำ)', t.cust ? fmt(t.cust) : '–', t.cust ? 'นับจากไฟล์ JSON' : 'ไฟล์ Excel ไม่มีเบอร์ลูกค้า');
  }

  function themeChart() {
    Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
    Chart.defaults.font.size = 12.5;
    Chart.defaults.color = css('--muted');
    Chart.defaults.borderColor = css('--line');
    Chart.defaults.plugins.legend.labels.boxWidth = 10;
    Chart.defaults.plugins.legend.labels.boxHeight = 10;
    Chart.defaults.plugins.tooltip.backgroundColor = css('--ink');
    Chart.defaults.plugins.tooltip.titleColor = css('--bg');
    Chart.defaults.plugins.tooltip.bodyColor = css('--bg');
    Chart.defaults.plugins.tooltip.padding = 10;
    Chart.defaults.plugins.tooltip.cornerRadius = 8;
    Chart.defaults.maintainAspectRatio = false;
    Chart.defaults.animation.duration = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 350;
  }
  function draw(id, canvasId, config, empty) {
    const holder = document.getElementById(canvasId).parentNode;
    if (charts[id]) { charts[id].destroy(); delete charts[id]; }
    holder.querySelector('.nodata')?.remove();
    document.getElementById(canvasId).hidden = !!empty;
    if (empty) { holder.insertAdjacentHTML('beforeend', '<div class="nodata">ไม่มีข้อมูลในตัวกรองนี้</div>'); return; }
    charts[id] = new Chart(document.getElementById(canvasId), config);
  }
  const yGrid = { grid: { color: () => css('--line') }, border: { display: false }, ticks: { precision: 0 } };
  const xPlain = { grid: { display: false }, border: { color: () => css('--line') } };

  function renderCharts(rows) {
    themeChart();
    const accent = css('--accent');
    /* trend: months, or days when one month is selected */
    const byDay = F.from && F.from === F.to;
    $('#trendTitle').textContent = byDay ? 'รายวัน · ' + monthLabel(F.from, true) : 'แนวโน้มรายเดือน';
    const keys = byDay ? (() => { const [y, m] = F.from.split('-').map(Number); const n = new Date(y, m, 0).getDate(); return Array.from({ length: n }, (_, i) => F.from + '-' + pad(i + 1)); })()
      : (() => { const ms = [...new Set(rows.map(r => monthKey(r.at)))].sort(); if (!ms.length) return []; const out = []; let k = ms[0]; while (k <= ms[ms.length - 1]) { out.push(k); const [y, m] = k.split('-').map(Number); k = m === 12 ? (y + 1) + '-01' : y + '-' + pad(m + 1); } return out; })();
    const group = (r) => byDay ? dayKey(r.at) : monthKey(r.at);
    const cnt = Object.fromEntries(keys.map(k => [k, 0])), sales = Object.fromEntries(keys.map(k => [k, 0]));
    for (const r of rows) { const k = group(r); if (k in cnt) { cnt[k]++; sales[k] += r.amount || 0; } }
    draw('trend', 'cTrend', {
      data: { labels: keys.map(k => byDay ? String(+k.slice(-2)) : monthLabel(k)), datasets: [
        { type: 'bar', label: 'จำนวนหมุน', data: keys.map(k => cnt[k]), backgroundColor: accent, borderRadius: 5, maxBarThickness: 46, yAxisID: 'y', order: 2 },
        { type: 'line', label: 'ยอดซื้อ (บาท)', data: keys.map(k => sales[k]), borderColor: css('--b-chula'), backgroundColor: css('--b-chula'), pointRadius: keys.length > 40 ? 0 : 3, tension: .3, yAxisID: 'y2', order: 1 }] },
      options: {
        interaction: { mode: 'index', intersect: false },
        plugins: { legend: { position: 'top', align: 'end' }, tooltip: { callbacks: { label: c => c.dataset.yAxisID === 'y2' ? ' ยอดซื้อ ' + baht(c.raw) : ' หมุน ' + fmt(c.raw) + ' ครั้ง' } } },
        scales: { x: xPlain, y: { ...yGrid, beginAtZero: true, title: { display: true, text: 'ครั้ง' } }, y2: { position: 'right', beginAtZero: true, grid: { display: false }, border: { display: false }, ticks: { callback: v => fmt(v) }, title: { display: true, text: 'บาท' } } },
        onClick: (e, els) => { if (byDay || !els.length) return; const k = keys[els[0].index]; F.from = F.to = k; renderSpin(); },
        onHover: (e, els) => { e.native.target.style.cursor = !byDay && els.length ? 'pointer' : 'default'; }
      }
    }, !rows.length);

    /* branches (ignores the branch slicer so the chart can toggle it) */
    const allB = filtered({ allBranches: true });
    const bs = [...new Set(allB.map(r => r.b))].sort((a, b) => ((BORDER.indexOf(a) + 1) || 99) - ((BORDER.indexOf(b) + 1) || 99));
    const bN = bs.map(b => allB.filter(r => r.b === b).length), bS = bs.map(b => allB.filter(r => r.b === b).reduce((s, r) => s + (r.amount || 0), 0));
    draw('branch', 'cBranch', {
      type: 'bar',
      data: { labels: bs.map(Parse.branchName), datasets: [{ label: 'จำนวนหมุน', data: bN, borderRadius: 5, maxBarThickness: 56,
        backgroundColor: bs.map(b => !F.branches.size || F.branches.has(b) ? bColor(b) : css('--sunk')) }] },
      options: {
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => [' หมุน ' + fmt(c.raw) + ' ครั้ง', ' ยอดซื้อ ' + baht(bS[c.dataIndex])] } } },
        scales: { x: xPlain, y: { ...yGrid, beginAtZero: true } },
        onClick: (e, els) => { if (!els.length) return; const b = bs[els[0].index]; F.branches.has(b) ? F.branches.delete(b) : F.branches.add(b); renderSpin(); },
        onHover: (e, els) => { e.native.target.style.cursor = els.length ? 'pointer' : 'default'; }
      }
    }, !allB.length);

    /* result mix */
    const mix = {};
    for (const r of rows) { const k = r.pts ? '+' + r.pts + ' แต้ม' : r.item ? 'ของรางวัล' : (ST[r.st] || 'อื่นๆ'); mix[k] = (mix[k] || 0) + 1; }
    const mk = Object.keys(mix).sort((a, b) => mix[b] - mix[a]);
    const pal = [accent, css('--b-chula'), css('--b-ramintra'), css('--b-fashion'), css('--b-other'), '#C9A227'];
    draw('result', 'cResult', {
      type: 'doughnut',
      data: { labels: mk, datasets: [{ data: mk.map(k => mix[k]), backgroundColor: mk.map((_, i) => pal[i % pal.length]), borderColor: css('--surface'), borderWidth: 2 }] },
      options: { cutout: '62%', plugins: { legend: { position: 'right' }, tooltip: { callbacks: { label: c => ' ' + c.label + ' ' + fmt(c.raw) + ' ครั้ง (' + fmt(c.raw / rows.length * 100, 1) + '%)' } } } }
    }, !rows.length);

    /* prizes */
    const pz = {};
    for (const r of rows) if (isGift(r)) pz[r.item] = (pz[r.item] || 0) + 1;
    const pk = Object.keys(pz).sort((a, b) => pz[b] - pz[a]).slice(0, 15);
    draw('prize', 'cPrize', {
      type: 'bar',
      data: { labels: pk, datasets: [{ label: 'ชิ้น', data: pk.map(k => pz[k]), backgroundColor: css('--b-ramintra'), borderRadius: 4, maxBarThickness: 22 }] },
      options: { indexAxis: 'y', plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => ' ' + fmt(c.raw) + ' ชิ้น' } } },
        scales: { x: { ...yGrid, beginAtZero: true }, y: { grid: { display: false }, border: { display: false }, ticks: { autoSkip: false } } } }
    }, !pk.length);

    /* hour of day */
    const hr = Array(24).fill(0);
    for (const r of rows) hr[new Date(r.at).getHours()]++;
    const lo = Math.min(10, hr.findIndex(v => v)), hi = Math.max(21, 23 - [...hr].reverse().findIndex(v => v));
    const hrs = rows.length ? Array.from({ length: hi - lo + 1 }, (_, i) => lo + i) : [];
    draw('hour', 'cHour', {
      type: 'bar',
      data: { labels: hrs.map(h => pad(h) + ':00'), datasets: [{ label: 'ครั้ง', data: hrs.map(h => hr[h]), backgroundColor: css('--b-fashion'), borderRadius: 4, maxBarThickness: 30 }] },
      options: { plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => ' หมุน ' + fmt(c.raw) + ' ครั้ง' } } }, scales: { x: xPlain, y: { ...yGrid, beginAtZero: true } } }
    }, !rows.length);
  }

  function staffRows(rows) {
    const m = new Map();
    for (const r of rows) {
      const k = r.staff || '(ไม่ระบุ)';
      const o = m.get(k) || { staff: k, b: new Set(), n: 0, sales: 0, pts: 0, gifts: 0 };
      o.b.add(Parse.branchName(r.b)); o.n++; o.sales += r.amount || 0; if (r.st === 'pts-ok') o.pts += r.pts || 0; if (isGift(r) && r.st !== 'choose') o.gifts++;
      m.set(k, o);
    }
    return [...m.values()].map(o => ({ ...o, b: [...o.b].join(', ') }));
  }
  function renderStaff(rows) {
    const list = staffRows(rows).sort((a, b) => { const k = staffSort.k; return (typeof a[k] === 'string' ? a[k].localeCompare(b[k], 'th') : a[k] - b[k]) * staffSort.d; });
    const th = (k, l, n) => `<th class="${n ? 'n' : ''}"${staffSort.k === k ? ` aria-sort="${staffSort.d > 0 ? 'ascending' : 'descending'}"` : ''}><button type="button" data-sort="${k}">${l}${staffSort.k === k ? (staffSort.d > 0 ? ' ↑' : ' ↓') : ''}</button></th>`;
    $('#staffTbl').innerHTML = list.length ? `<table><thead><tr>${th('staff', 'พนักงาน')}${th('b', 'สาขา')}${th('n', 'หมุน', 1)}${th('sales', 'ยอดซื้อ', 1)}${th('pts', 'แต้มที่ให้', 1)}${th('gifts', 'ของรางวัล', 1)}</tr></thead><tbody>` +
      list.map(o => `<tr><td>${esc(o.staff)}</td><td>${esc(o.b)}</td><td class="n">${fmt(o.n)}</td><td class="n">${baht(o.sales)}</td><td class="n">${fmt(o.pts)}</td><td class="n">${fmt(o.gifts)}</td></tr>`).join('') + '</tbody></table>'
      : '<p class="note">ไม่มีข้อมูลในตัวกรองนี้</p>';
    $('#staffTbl').querySelectorAll('[data-sort]').forEach(b => b.onclick = () => { const k = b.dataset.sort; staffSort = { k, d: staffSort.k === k ? -staffSort.d : (k === 'staff' || k === 'b' ? 1 : -1) }; renderStaff(filtered()); });
  }
  const resultText = r => r.pts ? '+' + r.pts + ' แต้ม' : r.item || ST[r.st] || '';
  function renderRecords(rows) {
    const q = recQ.trim().toLowerCase();
    const list = (q ? rows.filter(r => [r.bill, r.item, r.staff, Parse.branchName(r.b), r.id].some(v => String(v || '').toLowerCase().includes(q))) : rows).slice().sort((a, b) => b.at - a.at);
    const shown = list.slice(0, recLimit);
    $('#recTbl').innerHTML = shown.length ? `<table><thead><tr><th>วันเวลา</th><th>สาขา</th><th>ใบเสร็จ</th><th class="n">ยอดซื้อ</th><th>ผล</th><th>สถานะ</th><th>พนักงาน</th><th>ช่องทาง</th></tr></thead><tbody>` +
      shown.map(r => `<tr><td>${esc(when(r.at))}</td><td><span class="dot" style="--c:${bColor(r.b)}"></span>${esc(Parse.branchName(r.b))}</td><td>${esc(r.bill)}${r.real ? '' : ' <span class="tag test">ทดลอง</span>'}</td><td class="n">${r.amount === null || r.amount === undefined ? '–' : baht(r.amount)}</td><td>${esc(resultText(r))}</td><td><span class="tag">${esc(ST[r.st] || r.st || '–')}</span></td><td>${esc(r.staff)}</td><td>${esc(r.src)}</td></tr>`).join('') +
      '</tbody></table>' + (list.length > shown.length ? `<p class="more">แสดง ${fmt(shown.length)} จาก ${fmt(list.length)} รายการ · <button type="button" class="link" id="recMore">แสดงเพิ่ม</button></p>` : '')
      : '<p class="note">ไม่พบรายการ</p>';
    $('#recMore')?.addEventListener('click', () => { recLimit += 500; renderRecords(filtered()); });
  }

  function renderSpin() {
    if (!state.spin.length) {
      $('#slicers').innerHTML = '<p class="note">ยังไม่มีข้อมูลวงล้อ เพิ่มไฟล์สำรองวงล้อ (.json) หรือ Excel ผลหมุนจาก Google Drive</p>';
      $('#kpis').innerHTML = ''; document.querySelector('#spinView .grid').hidden = true; return;
    }
    document.querySelector('#spinView .grid').hidden = false;
    const rows = filtered();
    renderSlicers(); renderKpis(rows); renderCharts(rows); renderStaff(rows); renderRecords(rows);
  }

  function periodName() {
    if (!F.from && !F.to) return 'ทั้งหมด';
    if (F.from && F.from === F.to) return monthLabel(F.from, true);
    return (F.from ? monthLabel(F.from, true) : 'เริ่มต้น') + ' – ' + (F.to ? monthLabel(F.to, true) : 'ล่าสุด');
  }
  function exportExcel() {
    const rows = filtered(), t = totals(rows);
    const byMonth = {};
    for (const r of rows) { const k = monthKey(r.at); const o = byMonth[k] ||= { n: 0, sales: 0, pts: 0, gifts: 0, b: {} }; o.n++; o.sales += r.amount || 0; if (r.st === 'pts-ok') o.pts += r.pts || 0; if (isGift(r) && r.st !== 'choose') o.gifts++; o.b[r.b] = (o.b[r.b] || 0) + 1; }
    const bs = [...new Set(rows.map(r => r.b))].sort((a, b) => ((BORDER.indexOf(a) + 1) || 99) - ((BORDER.indexOf(b) + 1) || 99));
    const pz = {}; for (const r of rows) if (isGift(r)) { const k = Parse.branchName(r.b) + '|' + r.item; pz[k] = (pz[k] || 0) + 1; }
    const filt = [['ช่วงเวลา', periodName()], ['สาขา', F.branches.size ? [...F.branches].map(Parse.branchName).join(', ') : 'ทุกสาขา'], ['ประเภท', { real: 'จริง', test: 'ทดลอง', all: 'ทั้งหมด' }[F.type]], ['พนักงาน', F.staff || 'ทุกคน'], ['ช่องทาง', F.src || 'ทั้งหมด'], ['สร้างไฟล์เมื่อ', new Date().toLocaleString('th-TH')]];
    const blob = XL.write([
      { name: 'สรุป', head: ['หัวข้อ', 'ค่า'], rows: [...filt, ['', ''], ['จำนวนครั้งที่หมุน', t.n], ['ยอดซื้อรวม (บาท)', t.sales], ['จำนวนบิลที่มียอด', t.bills], ['ยอดเฉลี่ยต่อบิล (บาท)', t.bills ? Math.round(t.sales / t.bills * 100) / 100 : ''], ['แต้มที่ให้ (ยืนยันแล้ว)', t.pts], ['แต้มรอสแกน', t.ptsWait], ['ของรางวัลที่ให้', t.gifts], ['ลูกค้า (เบอร์ไม่ซ้ำ)', t.cust]], cols: [26, 40] },
      { name: 'รายเดือน', head: ['เดือน', 'หมุน', 'ยอดซื้อ', 'แต้มที่ให้', 'ของรางวัล', ...bs.map(b => 'หมุน ' + Parse.branchName(b))], rows: Object.keys(byMonth).sort().map(k => [monthLabel(k, true), byMonth[k].n, byMonth[k].sales, byMonth[k].pts, byMonth[k].gifts, ...bs.map(b => byMonth[k].b[b] || 0)]) },
      { name: 'รายสาขา', head: ['สาขา', 'หมุน', 'ยอดซื้อ', 'แต้มที่ให้', 'ของรางวัล'], rows: bs.map(b => { const x = totals(rows.filter(r => r.b === b)); return [Parse.branchName(b), x.n, x.sales, x.pts, x.gifts]; }) },
      { name: 'ของรางวัล', head: ['สาขา', 'ของรางวัล', 'จำนวน'], rows: Object.keys(pz).sort().map(k => [...k.split('|'), pz[k]]) },
      { name: 'พนักงาน', head: ['พนักงาน', 'สาขา', 'หมุน', 'ยอดซื้อ', 'แต้มที่ให้', 'ของรางวัล'], rows: staffRows(rows).sort((a, b) => b.n - a.n).map(o => [o.staff, o.b, o.n, o.sales, o.pts, o.gifts]) },
      { name: 'รายการ', head: ['วันเวลา', 'สาขา', 'ใบเสร็จ', 'ยอดซื้อ', 'ผล', 'แต้ม', 'สถานะ', 'พนักงาน', 'ช่องทาง', 'ประเภท', 'รหัสรายการ'],
        rows: rows.map(r => { const d = new Date(r.at); return [d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()), Parse.branchName(r.b), r.bill, r.amount ?? '', resultText(r), r.pts || 0, ST[r.st] || r.st, r.staff, r.src, r.real ? 'จริง' : 'ทดลอง', r.id]; }) }
    ]);
    download(blob, 'สรุปวงล้อ_' + periodName().replace(/\s+/g, '') + '.xlsx');
  }

  /* ---------- table explorer ---------- */
  const X = { t: 0, by: '', bucket: 'month', measure: 'count', col: '', fcol: '', fval: '', chart: 'bar' };
  function renderTables() {
    const v = $('#tablesView');
    if (!state.tables.length) { v.innerHTML = '<article class="card"><p class="note">ยังไม่มีตารางอื่น เพิ่มไฟล์ .csv / .xlsx / .json ที่ export จากฐานข้อมูลหรือโปรแกรมอื่นได้ เช่น ข้อมูลสมาชิก ยอดขาย แต้ม</p></article>'; return; }
    if (X.t >= state.tables.length) X.t = 0;
    const t = state.tables[X.t];
    const has = k => t.cols.some(c => c.key === k);
    if (!has(X.by)) X.by = (t.cols.find(c => c.type === 'date') || t.cols.find(c => c.type === 'text') || t.cols[0]).key;
    if (X.measure !== 'count' && !t.cols.some(c => c.key === X.col && c.type === 'number')) { X.measure = 'count'; X.col = ''; }
    if (X.fcol && !has(X.fcol)) { X.fcol = ''; X.fval = ''; }
    const byCol = t.cols.find(c => c.key === X.by);
    const nums = t.cols.filter(c => c.type === 'number');
    const opt = (val, l, sel) => `<option value="${esc(val)}"${val === sel ? ' selected' : ''}>${esc(l)}</option>`;
    const fvals = X.fcol ? [...new Set(t.rows.map(r => r[X.fcol]).filter(x => x !== null))].slice(0, 500).sort() : [];
    const typeName = { number: 'ตัวเลข', date: 'วันที่', text: 'ข้อความ' };
    v.innerHTML = `
      <div class="slicers bar">
        <label class="ctl"><span>ตาราง</span><select id="xT">${state.tables.map((x, i) => opt(String(i), x.name + ' (' + fmt(x.rows.length) + ')', String(X.t))).join('')}</select></label>
        <label class="ctl"><span>จัดกลุ่มตาม</span><select id="xBy">${t.cols.map(c => opt(c.key, c.key, X.by)).join('')}</select></label>
        ${byCol.type === 'date' ? `<label class="ctl"><span>ช่วง</span><select id="xBucket">${opt('day', 'รายวัน', X.bucket)}${opt('month', 'รายเดือน', X.bucket)}${opt('year', 'รายปี', X.bucket)}</select></label>` : ''}
        <label class="ctl"><span>ค่าที่วัด</span><select id="xM">${opt('count', 'จำนวนแถว', X.measure === 'count' ? 'count' : '')}${nums.map(c => opt('sum|' + c.key, 'ผลรวม ' + c.key, X.measure + '|' + X.col) + opt('avg|' + c.key, 'ค่าเฉลี่ย ' + c.key, X.measure + '|' + X.col)).join('')}</select></label>
        <label class="ctl"><span>กรองคอลัมน์</span><select id="xF">${opt('', '—', X.fcol)}${t.cols.filter(c => c.type !== 'number').map(c => opt(c.key, c.key, X.fcol)).join('')}</select></label>
        ${X.fcol ? `<label class="ctl"><span>เท่ากับ</span><select id="xFv">${opt('', 'ทั้งหมด', X.fval)}${fvals.map(x => opt(String(x), byKeyLabel(t.cols.find(c => c.key === X.fcol), x, 'day'), X.fval)).join('')}</select></label>` : ''}
        <div class="ctl"><span>กราฟ</span><div class="seg">${[['bar', 'แท่ง'], ['line', 'เส้น'], ['doughnut', 'โดนัท']].map(([k, l]) => `<button type="button" data-ch="${k}" aria-pressed="${X.chart === k}">${l}</button>`).join('')}</div></div>
        <div class="sl end"><button type="button" class="btn sm" id="xX">ดาวน์โหลด Excel</button></div>
      </div>
      <article class="card"><header><h3>${esc(t.name)}</h3><p class="hint">${fmt(t.rows.length)} แถว · ${t.cols.length} คอลัมน์</p><button type="button" class="icon" data-png="explore" title="บันทึกรูปกราฟ" aria-label="บันทึกรูปกราฟ">⤓</button></header>
        <div class="cols">${t.cols.map(c => `<span><b>${esc(c.key)}</b> ${typeName[c.type]}</span>`).join('')}</div>
        <div class="chart tall" style="margin-top:14px"><canvas id="cExplore"></canvas></div></article>
      <div class="grid"><article class="card"><header><h3>ผลสรุป</h3></header><div class="tbl" id="xRes"></div></article>
      <article class="card"><header><h3>ตัวอย่างข้อมูล</h3><p class="hint">100 แถวแรก</p></header><div class="tbl" id="xPrev"></div></article></div>`;
    $('#xT').onchange = e => { X.t = +e.target.value; X.by = ''; X.fcol = ''; X.fval = ''; renderTables(); };
    $('#xBy').onchange = e => { X.by = e.target.value; renderTables(); };
    $('#xBucket')?.addEventListener('change', e => { X.bucket = e.target.value; renderTables(); });
    $('#xM').onchange = e => { const [m, c] = e.target.value.split('|'); X.measure = m; X.col = c || ''; renderTables(); };
    $('#xF').onchange = e => { X.fcol = e.target.value; X.fval = ''; renderTables(); };
    $('#xFv')?.addEventListener('change', e => { X.fval = e.target.value; renderTables(); });
    v.querySelectorAll('[data-ch]').forEach(b => b.onclick = () => { X.chart = b.dataset.ch; renderTables(); });
    const res = explore(t);
    $('#xX').onclick = () => download(XL.write([
      { name: 'ผลสรุป', head: [X.by, measureName()], rows: res.map(r => [r.label, r.value]) },
      { name: 'ข้อมูล', head: t.cols.map(c => c.key), rows: rowsOf(t).map(r => t.cols.map(c => c.type === 'date' && r[c.key] ? byKeyLabel(c, r[c.key], 'datetime') : r[c.key] ?? '')) }
    ]), t.name.replace(/[\\/:*?"<>|]+/g, '-') + '_สรุป.xlsx');
    $('#xRes').innerHTML = `<table><thead><tr><th>${esc(X.by)}</th><th class="n">${esc(measureName())}</th></tr></thead><tbody>${res.map(r => `<tr><td>${esc(r.label)}</td><td class="n">${fmt(r.value, 2)}</td></tr>`).join('')}</tbody></table>`;
    $('#xPrev').innerHTML = `<table><thead><tr>${t.cols.map(c => `<th class="${c.type === 'number' ? 'n' : ''}">${esc(c.key)}</th>`).join('')}</tr></thead><tbody>${t.rows.slice(0, 100).map(r => `<tr>${t.cols.map(c => `<td class="${c.type === 'number' ? 'n' : ''}">${r[c.key] === null ? '' : esc(c.type === 'date' ? byKeyLabel(c, r[c.key], 'datetime') : c.type === 'number' ? fmt(r[c.key], 2) : r[c.key])}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
    themeChart();
    const top = X.chart === 'doughnut' ? res.slice().sort((a, b) => b.value - a.value).slice(0, 12) : res.slice(0, byCol.type === 'date' ? 400 : 40);
    const pal = BORDER.map(bColor).concat([css('--b-other'), '#C9A227', '#3FA7D6', '#E4572E', '#6A994E', '#8E7DBE', '#D17A22', '#5C7AEA']);
    draw('explore', 'cExplore', {
      type: X.chart,
      data: { labels: top.map(r => r.label), datasets: [{ label: measureName(), data: top.map(r => r.value),
        backgroundColor: X.chart === 'doughnut' ? top.map((_, i) => pal[i % pal.length]) : css('--accent'), borderColor: X.chart === 'doughnut' ? css('--surface') : css('--accent'),
        borderRadius: X.chart === 'bar' ? 4 : 0, tension: .3, pointRadius: top.length > 60 ? 0 : 3, maxBarThickness: 40 }] },
      options: X.chart === 'doughnut' ? { cutout: '60%', plugins: { legend: { position: 'right' } } }
        : { plugins: { legend: { display: false } }, scales: { x: xPlain, y: { ...yGrid, beginAtZero: true, ticks: { callback: v => fmt(v) } } } }
    }, !top.length);
  }
  const measureName = () => X.measure === 'count' ? 'จำนวนแถว' : (X.measure === 'sum' ? 'ผลรวม ' : 'ค่าเฉลี่ย ') + X.col;
  function byKeyLabel(col, v, bucket) {
    if (v === null || v === undefined || v === '') return '(ว่าง)';
    if (!col || col.type !== 'date') return String(v);
    const d = new Date(v);
    if (bucket === 'year') return String(d.getFullYear() + 543);
    if (bucket === 'month') return monthLabel(monthKey(v), true);
    const ds = d.toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric' });
    return bucket === 'datetime' && (d.getHours() || d.getMinutes()) ? ds + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) : ds;
  }
  const rowsOf = t => X.fcol && X.fval !== '' ? t.rows.filter(r => String(r[X.fcol]) === X.fval) : t.rows;
  function explore(t) {
    const col = t.cols.find(c => c.key === X.by);
    const m = new Map();
    for (const r of rowsOf(t)) {
      const raw = r[X.by];
      let key, label;
      if (col.type === 'date' && raw !== null) {
        const d = new Date(raw);
        key = X.bucket === 'year' ? String(d.getFullYear()) : X.bucket === 'month' ? monthKey(raw) : dayKey(raw);
        label = byKeyLabel(col, raw, X.bucket);
      } else { key = raw === null ? '\uffff' : String(raw); label = byKeyLabel(col, raw); }
      const o = m.get(key) || { key, label, n: 0, s: 0, c: 0 };
      o.n++;
      if (X.measure !== 'count') { const v = r[X.col]; if (typeof v === 'number') { o.s += v; o.c++; } }
      m.set(key, o);
    }
    const out = [...m.values()].map(o => ({ key: o.key, label: o.label, value: X.measure === 'count' ? o.n : X.measure === 'sum' ? o.s : o.c ? o.s / o.c : 0 }));
    if (col.type === 'date' || col.type === 'number') out.sort((a, b) => col.type === 'number' ? Number(a.key) - Number(b.key) : a.key < b.key ? -1 : 1);
    else out.sort((a, b) => b.value - a.value);
    return out;
  }

  /* ---------- files ---------- */
  function renderFiles() {
    const v = $('#filesView'), f = state.files;
    const ok = f.filter(x => !x.error).length;
    v.innerHTML = `<article class="card"><header><h3>ข้อมูลในเครื่องนี้</h3></header>
      <p class="note">วงล้อ ${fmt(state.spin.length)} รายการ (${fmt(state.spin.filter(r => r.real).length)} จริง) · ตาราง ${state.tables.length} ตาราง · อ่านไฟล์แล้ว ${fmt(ok)} ไฟล์${f.length - ok ? ' · อ่านไม่ได้ ' + (f.length - ok) : ''}</p>
      <p class="note">ข้อมูลเก็บไว้ในเบราว์เซอร์ของเครื่องนี้เท่านั้น เปิดแอปครั้งหน้าก็ยังอยู่ ถ้าล้างข้อมูลเบราว์เซอร์หรือเปลี่ยนเครื่องต้องเลือกไฟล์ใหม่ เพิ่มไฟล์ซ้ำได้ ระบบตัดรายการซ้ำให้เอง</p>
      <div class="row" style="margin-top:12px"><button type="button" class="btn sm" data-pick="file">เพิ่มไฟล์</button><button type="button" class="btn sm" data-pick="dir">เพิ่มทั้งโฟลเดอร์</button><button type="button" class="btn sm" data-sync>ซิงค์สมาชิก</button>${link() ? '<button type="button" class="btn sm ghost" id="unlink">เลิกเชื่อมต่อสมาชิก</button>' : ''}${location.protocol === 'file:' ? '' : '<a class="btn sm" href="aap-insight-offline.html" download>ดาวน์โหลดแอปแบบไฟล์เดียว (สำรอง)</a>'}<button type="button" class="btn sm danger" id="wipe">ล้างข้อมูลทั้งหมด</button></div></article>
      ${state.tables.length ? `<article class="card"><header><h3>ตาราง</h3></header><ul class="files">${state.tables.map((t, i) => `<li><span class="nm">${esc(t.name)}</span><small>${fmt(t.rows.length)} แถว</small><button type="button" class="btn sm ghost danger" data-del="${i}">ลบ</button></li>`).join('')}</ul></article>` : ''}
      <article class="card"><header><h3>ไฟล์ที่อ่าน</h3><p class="hint">ล่าสุดก่อน</p></header>${f.length ? `<ul class="files">${f.slice(0, 300).map(x => `<li><span class="nm" title="${esc(x.name)}">${esc(x.name)}</span>${x.error ? `<span class="err">${esc(x.error)}</span>` : `<small>${esc(x.kind)} · ${fmt(x.count)}</small>`}<small>${esc(when(x.at))}</small></li>`).join('')}</ul>` : '<p class="note">ยังไม่มี</p>'}</article>`;
    $('#unlink')?.addEventListener('click', async () => { localStorage.removeItem(LINK); state.tables = state.tables.filter(t => t.name !== MT); await save(); render(); toast('เลิกเชื่อมต่อแล้ว'); });
    $('#wipe').onclick = async () => { if (!confirm('ล้างข้อมูลทั้งหมดในเครื่องนี้? (ไฟล์ต้นฉบับไม่ถูกลบ)')) return; state = { spin: [], tables: [], files: [] }; localStorage.removeItem(LINK); await save(); tab = 'spin'; render(); toast('ล้างข้อมูลแล้ว'); };
    v.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => { state.tables.splice(+b.dataset.del, 1); await save(); render(); });
  }

  /* ---------- shell ---------- */
  function render() {
    const any = state.spin.length || state.tables.length || state.files.length;
    $('#empty').hidden = !!any;
    document.querySelector('.tabs').hidden = !any;
    $('#tblCnt').textContent = state.tables.length || '';
    $('#fileCnt').textContent = state.files.length || '';
    document.querySelectorAll('[role="tab"]').forEach(b => b.setAttribute('aria-selected', b.dataset.tab === tab));
    $('#spinView').hidden = !any || tab !== 'spin';
    $('#tablesView').hidden = !any || tab !== 'tables';
    $('#filesView').hidden = !any || tab !== 'files';
    if (!any) return;
    if (tab === 'spin') renderSpin(); else if (tab === 'tables') renderTables(); else renderFiles();
  }

  document.addEventListener('click', e => {
    if (e.target.closest('[data-sync]')) { if (link()) syncMembers(link(), true); else $('#syncDlg').showModal(); return; }
    const p = e.target.closest('[data-pick]');
    if (p) { (p.dataset.pick === 'dir' ? $('#dirIn') : $('#fileIn')).click(); return; }
    const png = e.target.closest('[data-png]');
    if (png && charts[png.dataset.png]) {
      const c = charts[png.dataset.png], src = c.canvas, out = document.createElement('canvas');
      out.width = src.width; out.height = src.height;
      const g = out.getContext('2d'); g.fillStyle = css('--surface'); g.fillRect(0, 0, out.width, out.height); g.drawImage(src, 0, 0);
      out.toBlob(b => download(b, 'กราฟ_' + png.closest('.card').querySelector('h3').textContent.trim() + '.png'));
    }
  });
  $('#addBtn').onclick = () => $('#fileIn').click();
  $('#fileIn').onchange = e => { addFiles(e.target.files); e.target.value = ''; };
  $('#dirIn').onchange = e => { addFiles(e.target.files); e.target.value = ''; };
  document.querySelectorAll('[role="tab"]').forEach(b => b.onclick = () => { tab = b.dataset.tab; render(); });
  $('#recQ').oninput = e => { recQ = e.target.value; recLimit = 200; renderRecords(filtered()); };

  let depth = 0;
  const hasFiles = e => Array.from(e.dataTransfer?.types || []).includes('Files');
  addEventListener('dragenter', e => { if (!hasFiles(e)) return; e.preventDefault(); depth++; $('#dropover').hidden = false; });
  addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
  addEventListener('dragleave', e => { if (!hasFiles(e)) return; if (--depth <= 0) { depth = 0; $('#dropover').hidden = true; } });
  addEventListener('drop', async e => { if (!hasFiles(e)) return; e.preventDefault(); depth = 0; $('#dropover').hidden = true; addFiles(await readDropped(e.dataTransfer)); });

  let redraw = 0;
  matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => { clearTimeout(redraw); redraw = setTimeout(render, 50); });

  /* install as an app */
  let deferred = null;
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; $('#installBtn').hidden = false; });
  addEventListener('appinstalled', () => { $('#installBtn').hidden = true; toast('ติดตั้งแอปแล้ว'); });
  if (ios && !standalone && location.protocol === 'https:') $('#installBtn').hidden = false;
  $('#installBtn').onclick = async () => {
    if (deferred) { deferred.prompt(); await deferred.userChoice.catch(() => null); deferred = null; $('#installBtn').hidden = true; }
    else if (ios) $('#iosDlg').showModal();
  };
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }

  $('#syncForm').onsubmit = async e => {
    e.preventDefault();
    const c = { url: $('#syncUrl').value.trim(), code: $('#syncCode').value };
    if (!EXEC.test(c.url)) return $('#syncE').textContent = 'URL ต้องเป็น https://script.google.com/macros/s/…/exec';
    $('#syncE').textContent = 'กำลังเชื่อมต่อ…';
    if (await syncMembers(c, true)) { $('#syncE').textContent = ''; $('#syncCode').value = ''; $('#syncDlg').close(); tab = 'tables'; render(); }
    else $('#syncE').textContent = 'เชื่อมต่อไม่ได้ ตรวจ URL และรหัส';
  };
  $('#syncCancel').onclick = () => $('#syncDlg').close();
  setInterval(() => { if (!document.hidden) syncMembers(); }, 15000);

  restore().then(() => { render(); syncMembers(); });
})();
