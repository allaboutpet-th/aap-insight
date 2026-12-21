/* Turns dropped files into data: wheel-spin rows (from desk JSON backups and
   the Drive Excel reports) and generic tables (any other CSV / Excel / JSON).
   Everything runs in the browser; nothing is uploaded. */
(function () {
  'use strict';
  const td = new TextDecoder();
  const BRANCH = { ekkamai: 'เอกมัย', chula: 'จุฬา', ramintra: 'รามอินทรา', fashion: 'แฟชั่นไอส์แลนด์' };
  function branchId(name) {
    const s = String(name || '').trim();
    if (BRANCH[s]) return s;
    if (/เอกมัย/.test(s)) return 'ekkamai';
    if (/จุฬา/.test(s)) return 'chula';
    if (/รามอินทรา/.test(s)) return 'ramintra';
    if (/แฟชั่น/.test(s)) return 'fashion';
    return s || 'ไม่ระบุ';
  }
  const branchName = id => BRANCH[id] || id;
  const num = v => {
    if (typeof v === 'number') return Number.isFinite(v) ? v : null;
    if (typeof v !== 'string') return null;
    const s = v.replace(/[,฿\s]/g, '').replace(/บาท$/, '');
    if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
    return Number(s);
  };

  /* "2026-12-21 13:49:43", ISO, "21/12/2026 13:49", Excel-converted text; Buddhist years are converted */
  function toTime(v, assumeBangkok) {
    if (v instanceof Date) return v.getTime();
    if (typeof v === 'number') return v > 1e11 ? v : null;
    if (typeof v !== 'string') return null;
    const s = v.trim();
    let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/.exec(s);
    if (!m) {
      const d = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?:[ T,]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(s);
      if (d) m = [s, d[3], d[2], d[1], d[4], d[5], d[6], null];
    }
    if (!m) return null;
    let y = +m[1]; if (y > 2400) y -= 543;
    const mo = +m[2], da = +m[3], h = +(m[4] || 0), mi = +(m[5] || 0), se = +(m[6] || 0);
    if (mo < 1 || mo > 12 || da < 1 || da > 31 || h > 23 || mi > 59) return null;
    if (m[7]) return Date.parse(s.replace(' ', 'T'));
    if (assumeBangkok) return Date.UTC(y, mo - 1, da, h - 7, mi, se);
    return new Date(y, mo - 1, da, h, mi, se).getTime();
  }

  const RANK = { done: 4, 'pts-ok': 4, won: 3, pts: 2, choose: 1 };
  function spinFromRecord(r, test) {
    if (!r || typeof r !== 'object' || !r.id || !Number.isFinite(+r.at)) return null;
    const b = branchId(r.b);
    return {
      id: String(r.id), at: +r.at, b, real: !(test || r.src === 'test' || r.real === false || /^t-/.test(r.id)),
      src: r.src === 'web' ? 'ออนไลน์' : 'หน้าร้าน', bill: r.bill || '', amount: num(r.amount),
      pts: num(r.pts) || 0, item: r.itemName || null, st: r.st || '', staff: String(r.staff || r.givenBy || r.okBy || '').trim(),
      cust: r.acct ? String(r.acct) : null
    };
  }
  function spinFromReport(rep) {
    if (!rep || !rep.spin_id) return null;
    const at = Date.parse(rep.occurred_at);
    if (!Number.isFinite(at)) return null;
    return {
      id: String(rep.spin_id), at, b: branchId(rep.branch_id || rep.branch), real: rep.mode !== 'test',
      src: 'หน้าร้าน', bill: rep.receipt || '', amount: num(rep.amount_thb), pts: num(rep.points) || 0,
      item: rep.points ? null : (rep.result || null), st: rep.status || '', staff: String(rep.staff || '').trim(), cust: null
    };
  }
  const SPIN_HEAD = ['วันเวลา', 'สาขา', 'ประเภท', 'รหัสรายการ'];
  function spinFromSheet(rows) {
    const h = rows.findIndex(r => SPIN_HEAD.every(x => r.includes(x)));
    if (h < 0) return null;
    const head = rows[h], col = k => head.indexOf(k);
    const out = [];
    for (const r of rows.slice(h + 1)) {
      const id = r[col('รหัสรายการ')], at = toTime(r[col('วันเวลา')], true);
      if (!id || at === null) continue;
      const status = String(r[col('สถานะ')] || '');
      out.push({
        id: String(id), at, b: branchId(r[col('สาขา')]), real: r[col('ประเภท')] !== 'ทดลอง', src: 'หน้าร้าน',
        bill: String(r[col('ใบเสร็จ')] || ''), amount: num(r[col('ยอดซื้อ')]), pts: num(r[col('แต้ม')]) || 0,
        item: r[col('ของรางวัล')] ? String(r[col('ของรางวัล')]) : null,
        st: /สแกน/.test(status) ? 'pts-ok' : /รับของ/.test(status) ? 'done' : status, staff: String(r[col('พนักงาน')] || '').trim(), cust: null
      });
    }
    return out;
  }

  /* generic tables */
  function inferTable(name, objects) {
    const keys = [];
    for (const o of objects.slice(0, 2000)) for (const k of Object.keys(o)) if (!keys.includes(k)) keys.push(k);
    const cols = keys.map(key => {
      const sample = [];
      for (const o of objects) { const v = o[key]; if (v !== '' && v !== null && v !== undefined) sample.push(v); if (sample.length >= 400) break; }
      let type = 'text';
      if (sample.length && sample.every(v => typeof v !== 'object' && num(v) !== null)) type = 'number';
      else if (sample.length && sample.every(v => typeof v === 'string' && toTime(v) !== null)) type = 'date';
      return { key: String(key), type };
    });
    const rows = objects.map(o => {
      const r = {};
      for (const c of cols) {
        let v = o[c.key];
        if (v === undefined || v === null || v === '') v = null;
        else if (c.type === 'number') v = num(v);
        else if (c.type === 'date') v = toTime(String(v));
        else if (typeof v === 'object') v = JSON.stringify(v);
        else v = String(v);
        r[c.key] = v;
      }
      return r;
    });
    return { name, cols, rows };
  }
  function tableFromRows(name, rows) {
    const h = rows.findIndex(r => r.filter(v => v !== '' && v !== null).length >= 2);
    if (h < 0) return null;
    const head = rows[h].map((v, i) => String(v || '').trim() || 'คอลัมน์ ' + (i + 1));
    const seen = {};
    const keys = head.map(k => seen[k] ? k + ' (' + (++seen[k]) + ')' : (seen[k] = 1, k));
    const objects = rows.slice(h + 1).filter(r => r.some(v => v !== '' && v !== null)).map(r => Object.fromEntries(keys.map((k, i) => [k, r[i] ?? ''])));
    return objects.length ? inferTable(name, objects) : null;
  }
  function parseCsv(text) {
    text = text.replace(/^\uFEFF/, '');
    const first = text.slice(0, text.indexOf('\n') + 1 || text.length);
    const d = [',', ';', '\t'].sort((a, b) => first.split(b).length - first.split(a).length)[0];
    const rows = []; let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
      else if (c === '"') q = true;
      else if (c === d) { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
      else cell += c;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }

  const base = n => n.split('/').pop().replace(/\.[^.]+$/, '');
  function fromJson(name, value, out) {
    if (value && Array.isArray(value.records)) {
      const test = value.mode === 'test';
      let n = 0;
      for (const r of value.records) { const s = spinFromRecord(r, test); if (s) { out.spin.push(s); n++; } }
      const rep = value.report && spinFromReport(value.report);
      if (rep) { out.spin.push(rep); n++; }
      return { kind: 'วงล้อ (JSON)', count: n };
    }
    if (value && value.report && value.report.spin_id) {
      const rep = spinFromReport(value.report); if (rep) out.spin.push(rep);
      return { kind: 'วงล้อ (JSON)', count: rep ? 1 : 0 };
    }
    const lists = Array.isArray(value) ? [[base(name), value]] :
      value && typeof value === 'object' ? Object.entries(value).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [base(name) + ' · ' + k, v]) : [];
    let n = 0;
    for (const [nm, list] of lists) {
      const objs = list.filter(o => o && typeof o === 'object' && !Array.isArray(o));
      if (objs.length) { out.tables.push(inferTable(nm, objs)); n += objs.length; }
    }
    if (!n) throw new Error('ไม่พบข้อมูลที่อ่านได้');
    return { kind: 'ตาราง (JSON)', count: n };
  }

  async function entry(name, bytes, out, report) {
    const ext = (name.match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase();
    try {
      if (ext === 'zip') {
        const files = fflate.unzipSync(bytes, { filter: f => /\.(json|xlsx|csv)$/i.test(f.name) && !/(^|\/)(__MACOSX|\.)/.test(f.name) });
        const names = Object.keys(files).sort();
        if (!names.length) throw new Error('ใน zip ไม่มีไฟล์ที่อ่านได้');
        for (const n of names) await entry(name + ' › ' + n, files[n], out, report);
        return;
      }
      if (ext === 'json') { report.push({ name, ...fromJson(name, JSON.parse(td.decode(bytes)), out) }); return; }
      if (ext === 'csv') {
        const t = tableFromRows(base(name), parseCsv(td.decode(bytes)));
        if (!t) throw new Error('ไฟล์ว่าง');
        const spin = spinFromSheet([t.cols.map(c => c.key)].concat(t.rows.map(r => t.cols.map(c => r[c.key]))));
        if (spin && spin.length) { out.spin.push(...spin); report.push({ name, kind: 'วงล้อ (CSV)', count: spin.length }); }
        else { out.tables.push(t); report.push({ name, kind: 'ตาราง (CSV)', count: t.rows.length }); }
        return;
      }
      if (ext === 'xlsx') {
        let spinCount = 0, tableCount = 0;
        const sheets = XL.read(bytes);
        for (const s of sheets) {
          const spin = spinFromSheet(s.rows);
          if (spin) { out.spin.push(...spin); spinCount += spin.length; continue; }
          const t = tableFromRows(base(name) + (sheets.length > 1 ? ' · ' + s.name : ''), s.rows);
          if (t) { out.tables.push(t); tableCount += t.rows.length; }
        }
        if (!spinCount && !tableCount) throw new Error('ไม่พบข้อมูลในไฟล์');
        report.push({ name, kind: spinCount ? 'วงล้อ (Excel)' : 'ตาราง (Excel)', count: spinCount || tableCount });
        return;
      }
      throw new Error('ยังไม่รองรับไฟล์ชนิดนี้ (ใช้ .json .xlsx .csv หรือ .zip)');
    } catch (e) {
      report.push({ name, error: e.message || 'อ่านไฟล์ไม่ได้' });
    }
  }

  async function readFiles(files) {
    const out = { spin: [], tables: [] }, report = [];
    for (const f of files) await entry(f.webkitRelativePath || f.name, new Uint8Array(await f.arrayBuffer()), out, report);
    return { ...out, report };
  }

  /* one row per spin id; the furthest-along status wins, then the newer non-empty fields */
  function mergeSpins(oldRows, newRows) {
    const map = new Map(oldRows.map(r => [r.id, r]));
    for (const r of newRows) {
      const o = map.get(r.id);
      if (!o) { map.set(r.id, r); continue; }
      const ro = RANK[r.st] || 0, oo = RANK[o.st] || 0;
      /* same progress: keep the desk's own JSON copy (it has the customer and exact time) over an Excel report row */
      const win = ro > oo ? r : ro < oo ? o : (o.cust && !r.cust ? o : r), lose = win === r ? o : r;
      const m = { ...lose };
      for (const [k, v] of Object.entries(win)) if (v !== null && v !== '' && v !== undefined) m[k] = v;
      m.real = o.real && r.real;
      map.set(r.id, m);
    }
    return [...map.values()].sort((a, b) => a.at - b.at);
  }

  window.Parse = { readFiles, mergeSpins, branchName, branchId, toTime, parseCsv, BRANCH };
})();
