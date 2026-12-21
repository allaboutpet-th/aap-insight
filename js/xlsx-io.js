/* Minimal .xlsx reader and writer (no SheetJS). Reads every sheet into rows of
   plain values; dates come back as "YYYY-MM-DD HH:MM:SS" wall-clock text.
   Writes simple workbooks with a bold header row. Needs fflate (vendor/). */
(function () {
  'use strict';
  const td = new TextDecoder();
  const xml = s => new DOMParser().parseFromString(s, 'application/xml');
  const all = (node, name) => Array.from(node.getElementsByTagNameNS('*', name));
  const text = node => all(node, 't').map(t => t.textContent).join('');
  const BUILTIN_DATE = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);

  function colIndex(ref) {
    let n = 0;
    for (const ch of ref) { const c = ch.charCodeAt(0); if (c < 65 || c > 90) break; n = n * 26 + (c - 64); }
    return n - 1;
  }
  const pad = n => String(n).padStart(2, '0');
  function serialToText(v) {
    const ms = Math.round((v - 25569) * 86400000);
    const d = new Date(ms);
    const date = d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
    const t = pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()) + ':' + pad(d.getUTCSeconds());
    return v % 1 === 0 ? date : date + ' ' + t;
  }

  function read(bytes) {
    const files = fflate.unzipSync(bytes, { filter: f => /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|styles\.xml|worksheets\/[^/]+\.xml)$/.test(f.name) });
    const get = p => files[p] ? xml(td.decode(files[p])) : null;
    const wb = get('xl/workbook.xml');
    if (!wb) throw new Error('ไฟล์นี้ไม่ใช่ Excel (.xlsx)');
    const rels = {};
    const relDoc = get('xl/_rels/workbook.xml.rels');
    if (relDoc) for (const r of all(relDoc, 'Relationship')) rels[r.getAttribute('Id')] = r.getAttribute('Target');
    const shared = [];
    const ss = get('xl/sharedStrings.xml');
    if (ss) for (const si of all(ss, 'si')) shared.push(text(si));
    const dateStyle = [];
    const st = get('xl/styles.xml');
    if (st) {
      const custom = {};
      for (const f of all(st, 'numFmt')) custom[+f.getAttribute('numFmtId')] = f.getAttribute('formatCode') || '';
      const xfs = all(st, 'cellXfs')[0];
      if (xfs) for (const xf of Array.from(xfs.children)) {
        const id = +xf.getAttribute('numFmtId') || 0;
        const code = (custom[id] || '').replace(/"[^"]*"|\[[^\]]*\]/g, '');
        dateStyle.push(BUILTIN_DATE.has(id) || /[dy]/i.test(code) || /h.*m|m.*s/i.test(code));
      }
    }
    const sheets = [];
    for (const s of all(wb, 'sheet')) {
      const rid = s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') || s.getAttribute('r:id');
      let target = rels[rid] || '';
      target = target.replace(/^\/?xl\//, '').replace(/^\//, '');
      const doc = get('xl/' + target);
      if (!doc) continue;
      const rows = [];
      for (const row of all(doc, 'row')) {
        const out = [];
        let next = 0;
        for (const c of all(row, 'c')) {
          const ref = c.getAttribute('r');
          const i = ref ? colIndex(ref) : next;
          next = i + 1;
          const t = c.getAttribute('t');
          const vEl = all(c, 'v')[0];
          const raw = vEl ? vEl.textContent : '';
          let v;
          if (t === 's') v = shared[+raw] ?? '';
          else if (t === 'inlineStr') v = text(c);
          else if (t === 'str' || t === 'e') v = raw;
          else if (t === 'b') v = raw === '1';
          else if (raw === '') v = '';
          else {
            const n = Number(raw);
            v = Number.isFinite(n) && dateStyle[+c.getAttribute('s') || 0] && n > 0 && n < 2958466 ? serialToText(n) : n;
          }
          out[i] = v;
        }
        const rIdx = (+row.getAttribute('r') || rows.length + 1) - 1;
        rows[rIdx] = Array.from(out, v => v === undefined ? '' : v);
      }
      sheets.push({ name: s.getAttribute('name') || 'Sheet', rows: Array.from(rows, r => r || []) });
    }
    return sheets;
  }

  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
  const colName = i => { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = (i - m - 1) / 26; } return s; };

  /* sheets: [{ name, head: [..], rows: [[..]], cols?: [width..] }] → Blob */
  function write(sheets) {
    const enc = fflate.strToU8;
    const f = {};
    const n = sheets.length;
    f['[Content_Types].xml'] = enc('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      sheets.map((_, i) => '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('') + '</Types>');
    f['_rels/.rels'] = enc('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>');
    const used = new Set();
    const names = sheets.map(s => {
      let base = String(s.name || 'Sheet').replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Sheet', name = base, k = 2;
      while (used.has(name)) name = base.slice(0, 28) + ' ' + k++;
      used.add(name); return name;
    });
    f['xl/workbook.xml'] = enc('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
      names.map((nm, i) => '<sheet name="' + esc(nm) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>').join('') + '</sheets></workbook>');
    f['xl/_rels/workbook.xml.rels'] = enc('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      sheets.map((_, i) => '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>').join('') +
      '<Relationship Id="rId' + (n + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>');
    f['xl/styles.xml'] = enc('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.##"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Tahoma"/></font><font><b/><sz val="11"/><name val="Tahoma"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE8EEF8"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="3"><xf/><xf fontId="1" fillId="2" applyFont="1" applyFill="1"/><xf numFmtId="164" applyNumberFormat="1"/></cellXfs></styleSheet>');
    sheets.forEach((s, i) => {
      const rows = [s.head, ...s.rows];
      const cell = (v, r, c, style) => {
        const ref = colName(c) + (r + 1);
        if (typeof v === 'number' && Number.isFinite(v)) return '<c r="' + ref + '"' + (style ? ' s="' + style + '"' : ' s="2"') + '><v>' + v + '</v></c>';
        if (v === null || v === undefined || v === '') return '';
        return '<c r="' + ref + '" t="inlineStr"' + (style ? ' s="' + style + '"' : '') + '><is><t xml:space="preserve">' + esc(v) + '</t></is></c>';
      };
      const widths = s.cols || s.head.map((h, c) => Math.min(48, Math.max(10, ...rows.slice(0, 200).map(r => String(r[c] ?? '').length + 2))));
      f['xl/worksheets/sheet' + (i + 1) + '.xml'] = enc('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>' +
        widths.map((w, c) => '<col min="' + (c + 1) + '" max="' + (c + 1) + '" width="' + w + '" customWidth="1"/>').join('') + '</cols><sheetData>' +
        rows.map((r, ri) => '<row r="' + (ri + 1) + '">' + r.map((v, c) => cell(v, ri, c, ri === 0 ? 1 : 0)).join('') + '</row>').join('') +
        '</sheetData></worksheet>');
    });
    return new Blob([fflate.zipSync(f, { level: 6 })], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }

  window.XL = { read, write };
})();
