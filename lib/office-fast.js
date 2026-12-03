/*
  OwnPDF – lib/office-fast.js: szybka konwersja dokumentów Office → PDF, w całości w przeglądarce.
    DOCX              → docx-to-pdf-wasm (Rust → WebAssembly, MIT): układ akapitów, tabele, czcionki z pliku
    XLSX/XLS/ODS/CSV  → SheetJS (odczyt) + własny układ tabeli w pdf-lib (Carlito = metryka Calibri)
    PPTX              → własny uproszczony renderer slajdów (kształty, tekst, obrazy PNG/JPEG, tabele)
    TXT               → własny układ tekstu
  Pozostałe formaty (DOC, ODT, ODP, RTF, PPT) obsługuje tylko dokładna konwersja (LibreOffice).
  Ten sam kod działa w Web Workerze i w Node (testy). Zależności przekazuje wywołujący:
    deps = { PDFLib, fontkit, JSZip, XLSX, loadFont(name) → Uint8Array, docxModule: WebAssembly.Module, lang: 'pl'|'en' }
*/
(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = node ? factory(require('./xml.js'), require('./core.js')) : factory(root.OwnPDFXml, root.OwnPDFCore);
  if (node) module.exports = api;
  else root.OwnPDFOffice = api;
})(typeof self !== 'undefined' ? self : this, function (X, Core) {
  'use strict';

  /** Silnik szybkiej konwersji dla rozszerzenia albo null (wtedy tylko dokładna konwersja). */
  const engineFor = Core.officeEngine;

  class OfficeError extends Error {
    constructor(code, info) { super(code + (info ? ': ' + info : '')); this.code = code; this.info = info; }
  }

  // ------------------------------------------------------------------ czcionki
  // Zamienniki o tych samych szerokościach znaków: Carlito ↔ Calibri, Caladea ↔ Cambria,
  // Liberation Sans ↔ Arial, Liberation Serif ↔ Times New Roman. Wszystkie mają polskie znaki.
  const FAMILIES = {
    carlito: ['Carlito-Regular', 'Carlito-Bold'],
    caladea: ['Caladea-Regular', 'Caladea-Bold'],
    lsans: ['LiberationSans-Regular', 'LiberationSans-Bold'],
    lserif: ['LiberationSerif-Regular', 'LiberationSerif-Bold']
  };
  function familyFor(name) {
    const n = String(name || '').toLowerCase();
    if (/cambria|caladea/.test(n)) return 'caladea';
    if (/times|georgia|garamond|palatino|book antiqua|liberation serif|serif$/.test(n)) return 'lserif';
    if (/arial|helvetica|liberation sans|verdana|tahoma|segoe|roboto|open sans|dejavu sans|lato/.test(n)) return 'lsans';
    return 'carlito';
  }
  class Fonts {
    constructor(deps, doc) { this.deps = deps; this.doc = doc; this.cache = new Map(); doc.registerFontkit(deps.fontkit); }
    async get(family, bold) {
      const file = (FAMILIES[family] || FAMILIES.carlito)[bold ? 1 : 0];
      if (!this.cache.has(file)) this.cache.set(file, this.doc.embedFont(await this.deps.loadFont(file), { subset: true }));
      return this.cache.get(file);
    }
  }

  const clean = s => String(s == null ? '' : s).replace(/\t/g, '    ').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f￾￿]/g, '');

  /** Łamanie tekstu na linie o szerokości ≤ maxW (zbyt długie słowa dzielone po znakach). */
  function wrap(text, font, size, maxW) {
    const out = [];
    const width = s => font.widthOfTextAtSize(s, size);
    for (const para of clean(text).split(/\r\n|\r|\n/)) {
      let line = '';
      for (const tok of para.split(/(\s+)/)) {
        if (!tok) continue;
        const cand = line + tok;
        if (width(cand.trimEnd()) <= maxW) { line = cand; continue; }
        if (line.trim()) { out.push(line.trimEnd()); line = ''; }
        if (/^\s+$/.test(tok)) continue;
        let w = tok;
        while (width(w) > maxW && w.length > 1) {
          let k = w.length - 1;
          while (k > 1 && width(w.slice(0, k)) > maxW) k--;
          out.push(w.slice(0, k));
          w = w.slice(k);
        }
        line = w;
      }
      out.push(line.trimEnd());
    }
    return out;
  }
  /** Tekst przycięty do szerokości (z „…”). */
  function fit(text, font, size, maxW) {
    const s = clean(text).replace(/\s*[\r\n]+\s*/g, ' ');
    if (font.widthOfTextAtSize(s, size) <= maxW) return s;
    let lo = 0, hi = s.length;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (font.widthOfTextAtSize(s.slice(0, mid) + '…', size) <= maxW) lo = mid; else hi = mid - 1; }
    return lo ? s.slice(0, lo) + '…' : '';
  }

  /** Bajty pliku tekstowego → tekst: UTF-8, a gdy to nie UTF-8 – Windows-1250 (polskie pliki z Notatnika/Excela). */
  function decodeText(bytes) {
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b.subarray(2));
    if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b.subarray(2));
    try { return new TextDecoder('utf-8', { fatal: true }).decode(b).replace(/^﻿/, ''); }
    catch (e) {
      try { return new TextDecoder('windows-1250').decode(b); } catch (e2) { return new TextDecoder('latin1').decode(b); }
    }
  }

  // ================================================================== DOCX (WebAssembly)
  async function docxToPdf(deps, bytes) {
    if (!deps.docxModule) throw new OfficeError('engine', 'docx');
    // nowa instancja dla każdego pliku: błąd w jednym dokumencie nie psuje następnego
    const inst = await WebAssembly.instantiate(deps.docxModule, {});
    const ex = inst.exports;
    const inPtr = ex.alloc(bytes.length);
    new Uint8Array(ex.memory.buffer, inPtr, bytes.length).set(bytes);
    let packed;
    try { packed = ex.convert_wasm(inPtr, bytes.length); }
    catch (e) { throw new OfficeError('convert', 'docx: ' + (e && e.message)); }
    const outPtr = Number(packed >> 32n), outLen = Number(packed & 0xffffffffn);
    if (!outLen) {
      const len = Number(ex.last_error_len());
      const msg = len ? new TextDecoder().decode(new Uint8Array(ex.memory.buffer, ex.last_error_ptr(), len)) : '?';
      throw new OfficeError('convert', 'docx: ' + msg);
    }
    const out = new Uint8Array(ex.memory.buffer, outPtr, outLen).slice();
    return { bytes: out, warnings: [] };
  }

  // ================================================================== Arkusze (SheetJS)
  const SHEET = { margin: 32, font: 9.5, pad: 3, maxCols: 60, maxRows: 20000, minScale: 0.55 };
  const GRID = [0.8, 0.8, 0.8], HEAD_BG = [0.95, 0.95, 0.95];

  function readWorkbook(deps, bytes, ext) {
    const XLSX = deps.XLSX;
    if (ext === 'csv') return XLSX.read(decodeText(bytes), { type: 'string', raw: false, cellDates: true });
    return XLSX.read(bytes, { type: 'array', cellDates: true, cellNF: true, cellStyles: false });
  }

  /** Tabela komórek arkusza: { rows: [[{ t, num, bold }]], widths: [pt], name } albo null dla pustego. */
  function sheetTable(XLSX, ws, name, warnings, opts = {}) {
    if (!ws || !ws['!ref']) return null;
    const range = XLSX.utils.decode_range(ws['!ref']);
    const colsInfo = ws['!cols'] || [], rowsInfo = ws['!rows'] || [];
    let r1 = range.e.r, c1 = range.e.c;
    if (c1 - range.s.c + 1 > SHEET.maxCols) { c1 = range.s.c + SHEET.maxCols - 1; warnings.push('sheet-cols'); }
    if (r1 - range.s.r + 1 > SHEET.maxRows) { r1 = range.s.r + SHEET.maxRows - 1; warnings.push('sheet-rows'); }
    const cols = [];
    for (let c = range.s.c; c <= c1; c++) if (!(colsInfo[c] && colsInfo[c].hidden)) cols.push(c);
    const rows = [];
    for (let r = range.s.r; r <= r1; r++) {
      if (rowsInfo[r] && rowsInfo[r].hidden) continue;
      rows.push(cols.map(c => {
        const cell = ws[XLSX.utils.encode_cell({ r, c })];
        if (!cell || cell.v == null || cell.t === 'z') return null;
        let t = cell.w != null ? cell.w : cell.v instanceof Date ? cell.v.toISOString().slice(0, 10) : String(cell.v);
        // format „Ogólny”: separator dziesiętny jak w polskim Excelu (7,31), inne formaty zostawiamy
        if (opts.comma && cell.t === 'n' && (!cell.z || cell.z === 'General')) t = t.replace('.', ',');
        if (cell.t === 'b') t = cell.v ? (opts.comma ? 'PRAWDA' : 'TRUE') : (opts.comma ? 'FAŁSZ' : 'FALSE');
        if (cell.t === 'e') t = cell.w || '#ERR';
        return { t: clean(t), num: cell.t === 'n' || cell.t === 'd' };
      }));
    }
    // obetnij puste wiersze i kolumny na końcu
    while (rows.length && rows[rows.length - 1].every(x => !x)) rows.pop();
    if (!rows.length) return null;
    let last = cols.length - 1;
    while (last > 0 && rows.every(r => !r[last])) last--;
    rows.forEach(r => { r.length = last + 1; });
    const widths = cols.slice(0, last + 1).map(c => {
      const ci = colsInfo[c];
      if (ci && (ci.wch || ci.width)) return Math.max(14, (ci.wch || ci.width) * 5.25 * (SHEET.font / 11) + 6);
      if (ci && ci.wpx) return Math.max(14, ci.wpx * 0.75 * (SHEET.font / 11));
      return null; // policzymy z treści
    });
    // poziome scalenia: tekst z lewej komórki może zająć całą szerokość scalenia
    const merges = ws['!merges'] || [];
    const header = rows.length > 2 && rows[0].filter(Boolean).length >= 2 && rows[0].every(x => !x || !x.num);
    if (header) rows[0].forEach(x => { if (x) x.bold = true; });
    return { name, rows, widths, header, merges, origin: { r: range.s.r, c: range.s.c }, cols: cols.slice(0, last + 1) };
  }

  async function sheetsToPdf(deps, bytes, ext) {
    const { PDFLib, XLSX } = deps;
    const warnings = [];
    let wb;
    try { wb = readWorkbook(deps, bytes, ext); } catch (e) { throw new OfficeError('convert', 'sheet: ' + (e && e.message)); }
    const doc = await PDFLib.PDFDocument.create();
    const fonts = new Fonts(deps, doc);
    const regular = await fonts.get('carlito', false), bold = await fonts.get('carlito', true);
    const meta = (wb.Workbook && wb.Workbook.Sheets) || [];
    let pagesBefore = 0;
    for (let si = 0; si < wb.SheetNames.length; si++) {
      if (meta[si] && meta[si].Hidden) continue;
      const name = wb.SheetNames[si];
      const tbl = sheetTable(XLSX, wb.Sheets[name], name, warnings, { comma: deps.lang !== 'en' });
      if (!tbl) continue;
      drawSheet(PDFLib, doc, tbl, regular, bold, wb.SheetNames.length > 1);
      pagesBefore = doc.getPageCount();
    }
    if (!pagesBefore) {
      const p = doc.addPage([595.28, 841.89]);
      p.drawText('(pusty arkusz)', { x: 40, y: 790, size: 12, font: regular, color: PDFLib.rgb(0.45, 0.45, 0.45) });
      warnings.push('sheet-empty');
    }
    return { bytes: await doc.save(), warnings: [...new Set(warnings)] };
  }

  function drawSheet(PDFLib, doc, tbl, regular, bold, showName) {
    const rgb = PDFLib.rgb;
    const nCols = tbl.widths.length;
    // szerokości kolumn bez zapisanej szerokości: z treści (maks. 200 pt)
    const widths = tbl.widths.map((w, c) => {
      if (w) return w;
      let m = 30;
      for (const r of tbl.rows) { const x = r[c]; if (x && x.t) m = Math.max(m, Math.min(200, (x.bold ? bold : regular).widthOfTextAtSize(x.t, SHEET.font) + SHEET.pad * 2 + 2)); }
      return m;
    });
    const total = widths.reduce((a, b) => a + b, 0);
    const A4 = [595.28, 841.89];
    let [pw, ph] = A4;
    const avail = w => w - 2 * SHEET.margin;
    let scale = 1;
    if (total > avail(pw)) { [pw, ph] = [A4[1], A4[0]]; if (total > avail(pw)) scale = Math.max(SHEET.minScale, avail(pw) / total); }
    // kolumny, które nadal się nie mieszczą, idą na kolejne strony (grupy kolumn)
    const groups = [];
    let cur = [], acc = 0;
    widths.forEach((w, c) => {
      if (cur.length && acc + w * scale > avail(pw)) { groups.push(cur); cur = []; acc = 0; }
      cur.push(c); acc += w * scale;
    });
    if (cur.length) groups.push(cur);
    const fs = SHEET.font * scale, pad = SHEET.pad * scale, rowH = fs * 1.25 + pad * 2;
    const nameH = showName ? 20 : 0;
    const mergeSpan = new Map(); // "r,c" → liczba kolumn scalenia
    for (const m of tbl.merges) {
      const ri = m.s.r - tbl.origin.r, ci = tbl.cols.indexOf(m.s.c);
      if (ri >= 0 && ci >= 0 && m.e.c > m.s.c) mergeSpan.set(ri + ',' + ci, m.e.c - m.s.c + 1);
    }
    for (const g of groups) {
      const gw = g.map(c => widths[c] * scale);
      let r = 0;
      let first = true;
      while (r < tbl.rows.length) {
        const page = doc.addPage([pw, ph]);
        let y = ph - SHEET.margin;
        if (showName) {
          page.drawText(fit(tbl.name + (groups.length > 1 ? ' (' + (groups.indexOf(g) + 1) + '/' + groups.length + ')' : ''), bold, 11, avail(pw)), { x: SHEET.margin, y: y - 11, size: 11, font: bold, color: rgb(0.3, 0.3, 0.3) });
          y -= nameH;
        }
        const rowsHere = [];
        if (!first && tbl.header) rowsHere.push(0);
        if (first) first = false;
        const capacity = Math.floor((y - SHEET.margin) / rowH);
        while (r < tbl.rows.length && rowsHere.length < capacity) rowsHere.push(r++);
        for (const ri of rowsHere) {
          const row = tbl.rows[ri];
          const isHead = tbl.header && ri === 0;
          let x = SHEET.margin;
          if (isHead) page.drawRectangle({ x, y: y - rowH, width: gw.reduce((a, b) => a + b, 0), height: rowH, color: rgb(...HEAD_BG) });
          g.forEach((c, k) => {
            const w = gw[k];
            page.drawRectangle({ x, y: y - rowH, width: w, height: rowH, borderColor: rgb(...GRID), borderWidth: 0.4 });
            const cell = row[c];
            if (cell && cell.t) {
              const font = cell.bold ? bold : regular;
              // tekst może zająć puste komórki obok (jak w Excelu) albo całe scalenie
              let room = w - pad * 2;
              const span = mergeSpan.get(ri + ',' + c);
              if (span) for (let j = 1; j < span && k + j < g.length; j++) room += gw[k + j];
              else if (!cell.num) for (let j = k + 1; j < g.length && !row[g[j]]; j++) room += gw[j];
              const s = fit(cell.t, font, fs, room);
              const tw = font.widthOfTextAtSize(s, fs);
              const tx = cell.num ? x + w - pad - tw : span ? x + (room + pad * 2 - tw) / 2 : x + pad;
              page.drawText(s, { x: tx, y: y - rowH + pad + fs * 0.22, size: fs, font, color: rgb(0.1, 0.1, 0.1) });
            }
            x += w;
          });
          y -= rowH;
        }
      }
    }
  }

  // ================================================================== Tekst
  async function textToPdf(deps, bytes) {
    const { PDFLib } = deps;
    const doc = await PDFLib.PDFDocument.create();
    const fonts = new Fonts(deps, doc);
    const font = await fonts.get('lsans', false);
    const size = 10.5, lh = size * 1.4, m = 56, [pw, ph] = [595.28, 841.89];
    const lines = wrap(decodeText(bytes), font, size, pw - 2 * m);
    let page = null, y = 0;
    for (const line of lines) {
      if (!page || y < m) { page = doc.addPage([pw, ph]); y = ph - m - size; }
      if (line) page.drawText(line, { x: m, y, size, font, color: PDFLib.rgb(0.1, 0.1, 0.1) });
      y -= lh;
    }
    if (!page) doc.addPage([pw, ph]);
    return { bytes: await doc.save(), warnings: [] };
  }

  // ================================================================== Slajdy (PPTX)
  const EMU = 12700; // EMU na punkt
  const emu = v => (Number(v) || 0) / EMU;

  function normPath(p) {
    const out = [];
    for (const seg of p.split('/')) { if (seg === '..') out.pop(); else if (seg && seg !== '.') out.push(seg); }
    return out.join('/');
  }

  /** Kolor DrawingML → [r, g, b] (0–1) albo null. el = element zawierający a:srgbClr / a:schemeClr / … */
  function colorOf(el, ctx) {
    if (!el) return null;
    const c = X.kids(el).find(k => /^a:(srgbClr|schemeClr|sysClr|prstClr|scrgbClr)$/.test(k.name));
    if (!c) return null;
    let hex = null;
    if (c.name === 'a:srgbClr') hex = c.attrs.val;
    else if (c.name === 'a:sysClr') hex = c.attrs.lastClr || (c.attrs.val === 'window' ? 'FFFFFF' : '000000');
    else if (c.name === 'a:prstClr') hex = { black: '000000', white: 'FFFFFF', red: 'FF0000', green: '00FF00', blue: '0000FF', gray: '808080', yellow: 'FFFF00' }[c.attrs.val] || '000000';
    else if (c.name === 'a:schemeClr') {
      let v = c.attrs.val;
      if (v === 'phClr' && ctx.phClr) return applyMods(ctx.phClr, c);
      v = ctx.clrMap[v] || v;
      hex = ctx.theme[v] || null;
    } else if (c.name === 'a:scrgbClr') {
      return applyMods(['r', 'g', 'b'].map(k => Math.min(1, (Number(c.attrs[k]) || 0) / 100000)), c);
    }
    if (!hex || !/^[0-9a-f]{6}$/i.test(hex)) return null;
    return applyMods([0, 2, 4].map(i => parseInt(hex.substr(i, 2), 16) / 255), c);
  }
  /** lumMod/lumOff/tint/shade – przybliżenie w przestrzeni HSL (jak PowerPoint). */
  function applyMods(rgb, c) {
    let [h, s, l] = rgbToHsl(rgb);
    let alpha = 1;
    for (const m of X.kids(c)) {
      const v = (Number(m.attrs.val) || 0) / 100000;
      if (m.name === 'a:lumMod') l *= v;
      else if (m.name === 'a:lumOff') l += v;
      else if (m.name === 'a:tint') l = l + (1 - l) * (1 - v);
      else if (m.name === 'a:shade') l *= v;
      else if (m.name === 'a:alpha') alpha = v;
    }
    const out = hslToRgb(h, s, Math.max(0, Math.min(1, l)));
    out.alpha = alpha;
    return out;
  }
  function rgbToHsl([r, g, b]) {
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
    if (mx === mn) return [0, 0, l];
    const d = mx - mn, s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    const h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [h / 6, s, l];
  }
  function hslToRgb(h, s, l) {
    if (!s) return [l, l, l];
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
    const f = t => { t = (t + 1) % 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; };
    return [f(h + 1 / 3), f(h), f(h - 1 / 3)];
  }

  async function slidesToPdf(deps, bytes) {
    const { PDFLib, JSZip } = deps;
    const warnings = new Set();
    let zip;
    try { zip = await JSZip.loadAsync(bytes); } catch (e) { throw new OfficeError('convert', 'pptx: ' + (e && e.message)); }
    const xmlCache = new Map();
    const read = async p => {
      if (!xmlCache.has(p)) { const f = zip.file(p); xmlCache.set(p, f ? X.parse(await f.async('string')) : null); }
      return xmlCache.get(p);
    };
    const rels = async part => {
      const dir = part.slice(0, part.lastIndexOf('/')), base = part.slice(part.lastIndexOf('/') + 1);
      const r = await read(dir + '/_rels/' + base + '.rels');
      const map = {};
      for (const rel of X.kids(r, '*:Relationship')) {
        map[rel.attrs.Id] = { type: (rel.attrs.Type || '').split('/').pop(), target: rel.attrs.TargetMode === 'External' ? null : normPath(dir + '/' + rel.attrs.Target), external: rel.attrs.TargetMode === 'External' };
      }
      return map;
    };
    const pres = await read('ppt/presentation.xml');
    if (!pres) throw new OfficeError('convert', 'pptx: no presentation.xml');
    const presRels = await rels('ppt/presentation.xml');
    const sz = X.child(pres, 'p:sldSz');
    const W = sz ? emu(sz.attrs.cx) : 720, H = sz ? emu(sz.attrs.cy) : 540;
    const slideParts = X.kids(X.child(pres, 'p:sldIdLst'), 'p:sldId').map(s => presRels[s.attrs['r:id']]).filter(r => r && r.target).map(r => r.target);

    const doc = await PDFLib.PDFDocument.create();
    const fonts = new Fonts(deps, doc);
    const images = new Map();
    const R = { PDFLib, doc, fonts, images, zip, warnings };

    for (const part of slideParts) {
      const slide = await read(part);
      if (!slide) continue;
      if (slide.attrs.show === '0') continue; // ukryty slajd
      const sRels = await rels(part);
      const layoutPart = Object.values(sRels).find(r => r.type === 'slideLayout');
      const layout = layoutPart ? await read(layoutPart.target) : null;
      const lRels = layoutPart ? await rels(layoutPart.target) : {};
      const masterPart = Object.values(lRels).find(r => r.type === 'slideMaster');
      const master = masterPart ? await read(masterPart.target) : null;
      const mRels = masterPart ? await rels(masterPart.target) : {};
      const themePart = Object.values(mRels).find(r => r.type === 'theme');
      const theme = themePart ? await read(themePart.target) : null;

      const ctx = {
        theme: themeColors(theme), clrMap: Object.assign({}, master && X.child(master, 'p:clrMap') ? X.child(master, 'p:clrMap').attrs : {}),
        layout, master, majorFont: themeFont(theme, 'a:majorFont'), minorFont: themeFont(theme, 'a:minorFont')
      };
      const ovr = X.path(slide, 'p:clrMapOvr', 'a:overrideClrMapping');
      if (ovr) Object.assign(ctx.clrMap, ovr.attrs);

      const page = doc.addPage([W, H]);
      const P = { page, H, ctx };
      // tło: slajd → układ → wzorzec
      const bg = [slide, layout, master].map(x => x && X.path(x, 'p:cSld', 'p:bg')).find(Boolean);
      const bgColor = bg ? colorOf(X.path(bg, 'p:bgPr', 'a:solidFill'), ctx) || bgRefColor(bg, ctx) : null;
      page.drawRectangle({ x: 0, y: 0, width: W, height: H, color: PDFLib.rgb(...(bgColor || [1, 1, 1]).slice(0, 3)) });
      if (bg && X.path(bg, 'p:bgPr', 'a:blipFill')) warnings.add('slides-bg-image');

      // kształty wzorca i układu (bez symboli zastępczych), potem slajdu
      if (master && slide.attrs.showMasterSp !== '0' && (!layout || layout.attrs.showMasterSp !== '0')) await drawTree(R, P, X.path(master, 'p:cSld', 'p:spTree'), mRels, null, true);
      if (layout && slide.attrs.showMasterSp !== '0') await drawTree(R, P, X.path(layout, 'p:cSld', 'p:spTree'), lRels, null, true);
      await drawTree(R, P, X.path(slide, 'p:cSld', 'p:spTree'), sRels, null, false);
    }
    if (!doc.getPageCount()) throw new OfficeError('convert', 'pptx: no slides');
    return { bytes: await doc.save(), warnings: [...warnings] };
  }

  function themeColors(theme) {
    const out = {};
    const cs = theme && X.all(theme, 'a:clrScheme')[0];
    for (const c of X.kids(cs)) {
      const v = X.kids(c)[0];
      if (!v) continue;
      out[X.local(c.name)] = v.name === 'a:sysClr' ? (v.attrs.lastClr || '000000') : v.attrs.val;
    }
    return out;
  }
  function themeFont(theme, which) {
    const f = theme && X.all(theme, which)[0];
    const l = f && X.child(f, 'a:latin');
    return l ? l.attrs.typeface : 'Calibri';
  }
  function bgRefColor(bg, ctx) {
    const ref = X.child(bg, 'p:bgRef');
    return ref ? colorOf(ref, ctx) : null;
  }

  /** Przekształcenie grupy: punkty dzieci (chOff/chExt) → współrzędne slajdu. */
  function groupMap(xfrm, parent) {
    const off = X.child(xfrm, 'a:off'), ext = X.child(xfrm, 'a:ext'), chOff = X.child(xfrm, 'a:chOff'), chExt = X.child(xfrm, 'a:chExt');
    if (!off || !ext || !chOff || !chExt) return parent;
    const sx = (Number(ext.attrs.cx) || 1) / (Number(chExt.attrs.cx) || 1), sy = (Number(ext.attrs.cy) || 1) / (Number(chExt.attrs.cy) || 1);
    const f = (x, y) => [Number(off.attrs.x) + (x - Number(chOff.attrs.x)) * sx, Number(off.attrs.y) + (y - Number(chOff.attrs.y)) * sy];
    const g = { pt: (x, y) => { const p = f(x, y); return parent ? parent.pt(p[0], p[1]) : p; }, sx: sx * (parent ? parent.sx : 1), sy: sy * (parent ? parent.sy : 1) };
    return g;
  }
  /** Prostokąt kształtu w punktach (lewy górny róg, od góry slajdu) albo null. */
  function boxOf(xfrm, group) {
    const off = X.child(xfrm, 'a:off'), ext = X.child(xfrm, 'a:ext');
    if (!off || !ext) return null;
    let [x, y] = [Number(off.attrs.x) || 0, Number(off.attrs.y) || 0];
    let [w, h] = [Number(ext.attrs.cx) || 0, Number(ext.attrs.cy) || 0];
    if (group) { [x, y] = group.pt(x, y); w *= group.sx; h *= group.sy; }
    return { x: x / EMU, y: y / EMU, w: w / EMU, h: h / EMU };
  }

  /** Symbol zastępczy kształtu (typ, indeks) i jego odpowiedniki w układzie i wzorcu. */
  function phInfo(sp) {
    const ph = X.path(sp, 'p:nvSpPr', 'p:nvPr', 'p:ph') || X.path(sp, 'p:nvPicPr', 'p:nvPr', 'p:ph') || X.path(sp, 'p:nvGraphicFramePr', 'p:nvPr', 'p:ph');
    if (!ph) return null;
    return { type: ph.attrs.type || 'body', idx: ph.attrs.idx };
  }
  const phKind = t => (t === 'title' || t === 'ctrTitle' ? 'title' : t === 'body' || t === 'subTitle' || t === 'obj' ? 'body' : t);
  function findPh(tree, ph) {
    if (!tree || !ph) return null;
    const shapes = X.all(X.path(tree, 'p:cSld', 'p:spTree'), 'p:sp');
    const info = shapes.map(s => ({ s, p: phInfo(s) })).filter(x => x.p);
    return (ph.idx != null && info.find(x => x.p.idx === ph.idx && phKind(x.p.type) === phKind(ph.type))) ||
      info.find(x => x.p.type === ph.type) || info.find(x => phKind(x.p.type) === phKind(ph.type)) ||
      (ph.idx != null && info.find(x => x.p.idx === ph.idx)) || null;
  }

  async function drawTree(R, P, tree, rels, group, skipPh) {
    if (!tree) return;
    for (const el of X.kids(tree)) {
      try {
        if (el.name === 'p:sp' || el.name === 'p:cxnSp') { if (!(skipPh && phInfo(el))) await drawShape(R, P, el, rels, group); }
        else if (el.name === 'p:pic') { if (!(skipPh && phInfo(el))) await drawPic(R, P, el, rels, group); }
        else if (el.name === 'p:grpSp') await drawTree(R, P, el, rels, groupMap(X.path(el, 'p:grpSpPr', 'a:xfrm'), group), skipPh);
        else if (el.name === 'p:graphicFrame') await drawFrame(R, P, el, group);
        else if (el.name === 'mc:AlternateContent') {
          const alt = X.child(el, 'mc:Fallback') || X.child(el, 'mc:Choice');
          if (alt) await drawTree(R, P, alt, rels, group, skipPh);
        }
      } catch (e) {
        R.warnings.add('slides-shape-error');
      }
    }
  }

  const rgbOf = (PDFLib, c) => PDFLib.rgb(c[0], c[1], c[2]);

  async function drawShape(R, P, sp, rels, group) {
    const { PDFLib } = R;
    const { ctx } = P;
    const ph = phInfo(sp);
    const layoutPh = ph ? findPh(ctx.layout, ph) : null;
    const masterPh = ph ? findPh(ctx.master, ph) : null;
    const chain = [sp, layoutPh && layoutPh.s, masterPh && masterPh.s].filter(Boolean);
    const spPr = X.child(sp, 'p:spPr');
    const xfrm = chain.map(s => X.path(s, 'p:spPr', 'a:xfrm')).find(x => x && X.child(x, 'a:off'));
    const box = xfrm ? boxOf(xfrm, xfrm === X.path(sp, 'p:spPr', 'a:xfrm') ? group : null) : null;
    if (!box) return;
    const style = X.child(sp, 'p:style');
    // wypełnienie i obrys
    let fill = null, line = null, lineW = 0.75;
    if (spPr && X.child(spPr, 'a:solidFill')) fill = colorOf(X.child(spPr, 'a:solidFill'), ctx);
    else if (spPr && X.child(spPr, 'a:gradFill')) { const gs = X.all(X.child(spPr, 'a:gradFill'), 'a:gs')[0]; fill = gs ? colorOf(gs, ctx) : null; R.warnings.add('slides-gradient'); }
    else if (!(spPr && X.child(spPr, 'a:noFill')) && style && Number((X.child(style, 'a:fillRef') || { attrs: {} }).attrs.idx) > 0) fill = colorOf(X.child(style, 'a:fillRef'), ctx);
    const ln = spPr && X.child(spPr, 'a:ln');
    if (ln && X.child(ln, 'a:noFill')) line = null;
    else if (ln && X.child(ln, 'a:solidFill')) line = colorOf(X.child(ln, 'a:solidFill'), ctx);
    else if (style && Number((X.child(style, 'a:lnRef') || { attrs: {} }).attrs.idx) > 0) line = colorOf(X.child(style, 'a:lnRef'), ctx);
    if (ln && ln.attrs.w) lineW = Math.max(0.25, emu(ln.attrs.w));
    const geom = (X.path(sp, 'p:spPr', 'a:prstGeom') || { attrs: {} }).attrs.prst || 'rect';
    const y = P.H - box.y - box.h;
    const opt = { borderColor: line ? rgbOf(PDFLib, line) : undefined, borderWidth: line ? lineW : 0 };
    if (fill && fill.alpha !== undefined && fill.alpha < 1) opt.opacity = fill.alpha;
    if (sp.name === 'p:cxnSp' || geom === 'line' || geom.startsWith('straightConnector')) {
      if (line || ln) {
        const flipH = xfrm.attrs.flipH === '1', flipV = xfrm.attrs.flipV === '1';
        const x1 = flipH ? box.x + box.w : box.x, x2 = flipH ? box.x : box.x + box.w;
        const y1 = flipV ? P.H - box.y - box.h : P.H - box.y, y2 = flipV ? P.H - box.y : P.H - box.y - box.h;
        P.page.drawLine({ start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness: lineW, color: rgbOf(PDFLib, line || [0, 0, 0]) });
      }
    } else if (fill || line) {
      if (geom === 'ellipse') P.page.drawEllipse(Object.assign({ x: box.x + box.w / 2, y: y + box.h / 2, xScale: box.w / 2, yScale: box.h / 2, color: fill ? rgbOf(PDFLib, fill) : undefined }, opt));
      else {
        if (!/^(rect|roundRect|snip|flowChartProcess|flowChartAlternateProcess)/.test(geom)) R.warnings.add('slides-shapes');
        P.page.drawRectangle(Object.assign({ x: box.x, y, width: box.w, height: box.h, color: fill ? rgbOf(PDFLib, fill) : undefined }, opt));
      }
    }
    const txBody = X.child(sp, 'p:txBody');
    if (txBody) await drawText(R, P, txBody, box, chain, ph, style);
  }

  /** Styl tekstu z łańcucha: kształt → układ → wzorzec → style wzorca (p:txStyles). */
  function levelProps(chain, ph, master, lvl) {
    const key = 'a:lvl' + (lvl + 1) + 'pPr';
    const list = [];
    for (const s of chain) { const l = X.path(s, 'p:txBody', 'a:lstStyle', key); if (l) list.push(l); }
    if (master) {
      const kind = ph ? phKind(ph.type) : 'other';
      const st = X.path(master, 'p:txStyles', kind === 'title' ? 'p:titleStyle' : kind === 'body' ? 'p:bodyStyle' : 'p:otherStyle', key);
      if (st) list.push(st);
    }
    return list;
  }
  const first = (list, f) => { for (const x of list) { const v = f(x); if (v != null) return v; } return null; };

  async function drawText(R, P, txBody, box, chain, ph, shapeStyle) {
    const { PDFLib } = R;
    const { ctx } = P;
    const bodyPrs = [X.child(txBody, 'a:bodyPr')].concat(chain.slice(1).map(s => X.path(s, 'p:txBody', 'a:bodyPr'))).filter(Boolean);
    const ins = (k, d) => { const v = first(bodyPrs, b => b.attrs[k]); return v != null ? emu(v) : d; };
    const l = ins('lIns', 7.2), r = ins('rIns', 7.2), t = ins('tIns', 3.6), b = ins('bIns', 3.6);
    const anchor = first(bodyPrs, x => x.attrs.anchor) || (ph && phKind(ph.type) === 'title' ? 'ctr' : 't');
    const autofit = first(bodyPrs, x => X.child(x, 'a:normAutofit'));
    const fontScale = autofit && autofit.attrs.fontScale ? Number(autofit.attrs.fontScale) / 100000 : 1;
    const lnReduce = autofit && autofit.attrs.lnSpcReduction ? Number(autofit.attrs.lnSpcReduction) / 100000 : 0;
    const noWrap = first(bodyPrs, x => x.attrs.wrap) === 'none';
    const vert = first(bodyPrs, x => x.attrs.vert);
    if (vert && vert !== 'horz') R.warnings.add('slides-vertical-text');
    const maxW = noWrap ? 1e6 : Math.max(10, box.w - l - r);
    const isTitle = ph && phKind(ph.type) === 'title';
    const fontColorRef = shapeStyle && X.child(shapeStyle, 'a:fontRef');

    // układ akapitów w linie
    const lines = [];
    let autoNum = {};
    for (const p of X.kids(txBody, 'a:p')) {
      const pPr = X.child(p, 'a:pPr');
      const lvl = pPr && pPr.attrs.lvl ? Number(pPr.attrs.lvl) : 0;
      const props = [pPr].concat(levelProps(chain, ph, ctx.master, lvl)).filter(Boolean);
      const algn = first(props, x => x.attrs.algn) || 'l';
      const marL = emu(first(props, x => x.attrs.marL) || 0);
      const indent = emu(first(props, x => x.attrs.indent) || 0);
      const defRPrs = props.map(x => X.child(x, 'a:defRPr')).filter(Boolean);
      const spcPct = first(props, x => { const s = X.path(x, 'a:lnSpc', 'a:spcPct'); return s ? Number(s.attrs.val) / 100000 : null; });
      const spcBef = first(props, x => { const s = X.path(x, 'a:spcBef', 'a:spcPts'); return s ? Number(s.attrs.val) / 100 : null; }) || 0;
      const spcAft = first(props, x => { const s = X.path(x, 'a:spcAft', 'a:spcPts'); return s ? Number(s.attrs.val) / 100 : null; }) || 0;
      const buNone = first(props, x => (X.child(x, 'a:buNone') ? true : X.child(x, 'a:buChar') || X.child(x, 'a:buAutoNum') ? false : null));
      const buChar = !buNone && first(props, x => (X.child(x, 'a:buChar') ? X.child(x, 'a:buChar').attrs.char : null));
      const buAuto = !buNone && !buChar && first(props, x => (X.child(x, 'a:buAutoNum') ? X.child(x, 'a:buAutoNum').attrs : null));

      const runStyle = rPr => {
        const all = [rPr].concat(defRPrs).filter(Boolean);
        const sz = first(all, x => (x.attrs.sz ? Number(x.attrs.sz) / 100 : null)) || (isTitle ? 44 : 18);
        const bold = first(all, x => (x.attrs.b != null ? x.attrs.b === '1' || x.attrs.b === 'true' : null)) || false;
        let color = first(all, x => colorOf(X.child(x, 'a:solidFill'), ctx));
        if (!color && fontColorRef) color = colorOf(fontColorRef, ctx);
        if (!color) color = colorOf({ children: [{ name: 'a:schemeClr', attrs: { val: 'tx1' }, children: [] }] }, ctx) || [0, 0, 0];
        let face = first(all, x => (X.child(x, 'a:latin') ? X.child(x, 'a:latin').attrs.typeface : null)) || (isTitle ? '+mj-lt' : '+mn-lt');
        if (face === '+mj-lt') face = ctx.majorFont; else if (face === '+mn-lt') face = ctx.minorFont;
        return { size: sz * fontScale, bold, color, family: familyFor(face), underline: first(all, x => (x.attrs.u && x.attrs.u !== 'none' ? true : null)) || false };
      };
      // ciągi tekstu z ich stylem; a:br = nowa linia
      const pieces = [];
      for (const k of X.kids(p)) {
        if (k.name === 'a:r' || k.name === 'a:fld') {
          const st = runStyle(X.child(k, 'a:rPr'));
          const txt = X.text(X.child(k, 'a:t'));
          if (txt) pieces.push({ text: k.name === 'a:fld' && k.attrs.type === 'slidenum' ? txt : txt, st });
        } else if (k.name === 'a:br') pieces.push({ br: true, st: runStyle(X.child(k, 'a:rPr')) });
      }
      const endSt = runStyle(X.child(p, 'a:endParaRPr'));
      const hasText = pieces.some(x => x.text && x.text.trim());
      let bullet = '';
      if (hasText && buChar) bullet = buChar;
      else if (hasText && buAuto) { autoNum[lvl] = (autoNum[lvl] || Number(buAuto.startAt || 1) - 1) + 1; bullet = autoNum[lvl] + (/Paren/.test(buAuto.type || '') ? ')' : '.'); }
      for (const piece of pieces) if (piece.st) piece.font = await R.fonts.get(piece.st.family, piece.st.bold);
      const endFont = await R.fonts.get(endSt.family, endSt.bold);
      const lineFactor = (spcPct || 1) * (1 - lnReduce);
      layoutParagraph(lines, pieces, { maxW: maxW - marL, marL, indent, algn, bullet, lineFactor, spcBef: spcBef * fontScale, spcAft: spcAft * fontScale, endSt, endFont });
    }
    if (!lines.length) return;
    const totalH = lines.reduce((a, ln) => a + ln.h + ln.before + ln.after, 0);
    const innerH = box.h - t - b;
    let cy = anchor === 'ctr' ? t + (innerH - totalH) / 2 : anchor === 'b' ? box.h - b - totalH : t;
    if (totalH > innerH + 2) R.warnings.add('slides-overflow');
    for (const ln of lines) {
      cy += ln.before;
      const baseline = P.H - (box.y + cy + ln.ascent);
      const contentW = ln.width;
      let x = box.x + l + ln.marL;
      const avail = box.w - l - r - ln.marL;
      if (ln.algn === 'ctr') x += (avail - contentW) / 2;
      else if (ln.algn === 'r') x += avail - contentW;
      for (const s of ln.segs) {
        if (s.text) {
          P.page.drawText(s.text, { x: x + s.dx, y: baseline, size: s.st.size, font: s.font, color: rgbOf(PDFLib, s.st.color) });
          if (s.st.underline) P.page.drawLine({ start: { x: x + s.dx, y: baseline - s.st.size * 0.12 }, end: { x: x + s.dx + s.w, y: baseline - s.st.size * 0.12 }, thickness: Math.max(0.5, s.st.size / 18), color: rgbOf(PDFLib, s.st.color) });
        }
      }
      cy += ln.h + ln.after;
    }
  }

  /** Dzieli akapit na linie: każda linia = segmenty tekstu o różnych stylach. */
  function layoutParagraph(lines, pieces, o) {
    const startLen = lines.length;
    let cur = null;
    const newLine = firstLine => {
      cur = { segs: [], width: 0, h: 0, ascent: 0, before: 0, after: 0, algn: o.algn, marL: o.marL + (firstLine ? o.indent : 0), maxW: o.maxW - (firstLine ? o.indent : 0) };
      lines.push(cur);
      if (firstLine && o.bullet) {
        const st = (pieces.find(p => p.text) || {}).st || o.endSt;
        const font = (pieces.find(p => p.text) || {}).font || o.endFont;
        addSeg(o.bullet + ' ', st, font);
        // wiszące wcięcie: wypunktowanie w miejscu wcięcia (zwykle ujemnego), tekst od marL
        if (o.indent < 0) { cur.marL = o.marL + o.indent; cur.maxW = o.maxW - o.indent; const bw = cur.width; cur.segs[0].pad = Math.max(0, -o.indent - bw); cur.width = Math.max(bw, -o.indent); }
      }
    };
    const grow = st => { const hh = st.size * 1.2 * o.lineFactor; if (hh > cur.h) cur.h = hh; const a = st.size * 0.95; if (a > cur.ascent) cur.ascent = a; };
    function addSeg(text, st, font) {
      const w = font.widthOfTextAtSize(text, st.size);
      const last = cur.segs[cur.segs.length - 1];
      if (last && last.st === st && last.font === font && !last.pad) { last.text += text; last.w += w; }
      else cur.segs.push({ text, st, font, w, dx: cur.width });
      cur.width += w;
      grow(st);
    }
    newLine(true);
    for (const p of pieces) {
      if (p.br) { if (!cur.h) grow(p.st); newLine(false); continue; }
      for (const tok of clean(p.text).split(/(\s+)/)) {
        if (!tok) continue;
        const w = p.font.widthOfTextAtSize(tok, p.st.size);
        if (cur.width + w > cur.maxW && cur.segs.some(s => s.text.trim()) && !/^\s+$/.test(tok)) {
          trimEnd(cur);
          newLine(false);
        }
        if (/^\s+$/.test(tok) && !cur.segs.some(s => s.text.trim())) continue; // spacja na początku linii
        if (w > cur.maxW) { // bardzo długie słowo – po znakach
          let rest = tok;
          while (rest) {
            let k = rest.length;
            while (k > 1 && cur.width + p.font.widthOfTextAtSize(rest.slice(0, k), p.st.size) > cur.maxW) k--;
            addSeg(rest.slice(0, k), p.st, p.font);
            rest = rest.slice(k);
            if (rest) newLine(false);
          }
          continue;
        }
        addSeg(tok, p.st, p.font);
      }
    }
    trimEnd(cur);
    // pusty akapit ma wysokość wg endParaRPr
    lines.slice(startLen).forEach(ln => { if (!ln.h) { ln.h = o.endSt.size * 1.2 * o.lineFactor; ln.ascent = o.endSt.size * 0.95; } });
    // przesunięcia segmentów (po wyrzuceniu końcowych spacji)
    lines.slice(startLen).forEach(ln => { let x = 0; ln.segs.forEach(s => { s.dx = x; x += s.w + (s.pad || 0); }); ln.width = x; });
    lines[startLen].before = o.spcBef;
    lines[lines.length - 1].after = o.spcAft;
  }
  function trimEnd(line) {
    while (line.segs.length) {
      const s = line.segs[line.segs.length - 1];
      const tt = s.text.replace(/\s+$/, '');
      if (tt === s.text) break;
      const w = s.font.widthOfTextAtSize(tt, s.st.size);
      line.width -= s.w - w;
      s.text = tt; s.w = w;
      if (!tt) line.segs.pop(); else break;
    }
  }

  async function drawPic(R, P, pic, rels, group) {
    const { PDFLib } = R;
    const xfrm = X.path(pic, 'p:spPr', 'a:xfrm');
    const box = xfrm ? boxOf(xfrm, group) : null;
    if (!box) return;
    const blip = X.path(pic, 'p:blipFill', 'a:blip');
    const rel = blip && rels[blip.attrs['r:embed']];
    const target = rel && rel.target;
    const y = P.H - box.y - box.h;
    let img = null;
    if (target) {
      if (!R.images.has(target)) {
        R.images.set(target, (async () => {
          const f = R.zip.file(target);
          if (!f) return null;
          const b = await f.async('uint8array');
          try {
            if (b[0] === 0x89 && b[1] === 0x50) return await R.doc.embedPng(b);
            if (b[0] === 0xff && b[1] === 0xd8) return await R.doc.embedJpg(b);
          } catch (e) { /* uszkodzony obraz */ }
          return null;
        })());
      }
      img = await R.images.get(target);
    }
    if (img) P.page.drawImage(img, { x: box.x, y, width: box.w, height: box.h });
    else {
      R.warnings.add('slides-images');
      P.page.drawRectangle({ x: box.x, y, width: box.w, height: box.h, color: PDFLib.rgb(0.93, 0.93, 0.93), borderColor: PDFLib.rgb(0.75, 0.75, 0.75), borderWidth: 0.5 });
    }
  }

  async function drawFrame(R, P, frame, group) {
    const { PDFLib } = R;
    const xfrm = X.child(frame, 'p:xfrm');
    const box = xfrm ? boxOf(xfrm, group) : null;
    if (!box) return;
    const data = X.path(frame, 'a:graphic', 'a:graphicData');
    const tbl = data && X.child(data, 'a:tbl');
    if (!tbl) {
      // wykres, SmartArt, obiekt osadzony – zostawiamy szare pole z opisem
      R.warnings.add(/chart/.test((data && data.attrs.uri) || '') ? 'slides-charts' : 'slides-objects');
      P.page.drawRectangle({ x: box.x, y: P.H - box.y - box.h, width: box.w, height: box.h, color: PDFLib.rgb(0.95, 0.95, 0.95), borderColor: PDFLib.rgb(0.8, 0.8, 0.8), borderWidth: 0.5 });
      return;
    }
    const cols = X.kids(X.child(tbl, 'a:tblGrid'), 'a:gridCol').map(c => emu(c.attrs.w));
    let y = box.y;
    for (const tr of X.kids(tbl, 'a:tr')) {
      const h = Math.max(emu(tr.attrs.h), 12);
      let x = box.x;
      const cells = X.kids(tr, 'a:tc');
      for (let i = 0; i < cells.length && i < cols.length; i++) {
        const tc = cells[i];
        const span = Number(tc.attrs.gridSpan) || 1;
        let w = 0;
        for (let k = 0; k < span && i + k < cols.length; k++) w += cols[i + k];
        if (tc.attrs.hMerge !== '1' && tc.attrs.vMerge !== '1') {
          const fill = colorOf(X.path(tc, 'a:tcPr', 'a:solidFill'), P.ctx);
          P.page.drawRectangle({ x, y: P.H - y - h, width: w, height: h, color: fill ? rgbOf(PDFLib, fill) : undefined, borderColor: PDFLib.rgb(0.6, 0.6, 0.6), borderWidth: 0.5 });
          const tx = X.child(tc, 'a:txBody');
          if (tx) await drawText(R, P, tx, { x, y, w, h }, [], null, null);
        }
        x += w;
        i += span - 1;
      }
      y += h;
    }
  }

  // ================================================================== wejście
  /**
   * Konwersja: ext = rozszerzenie pliku, bytes = Uint8Array. Zwraca { bytes (PDF), engine, warnings }.
   * Brak szybkiego silnika dla formatu → OfficeError('no-fast').
   */
  async function convert(deps, ext, bytes) {
    const engine = engineFor(ext);
    if (!engine) throw new OfficeError('no-fast', ext);
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let res;
    if (engine === 'docx') res = await docxToPdf(deps, b);
    else if (engine === 'sheet') res = await sheetsToPdf(deps, b, String(ext).toLowerCase());
    else if (engine === 'slides') res = await slidesToPdf(deps, b);
    else res = await textToPdf(deps, b);
    return Object.assign({ engine }, res);
  }

  return { convert, engineFor, familyFor, wrap, fit, decodeText, OfficeError, FAMILIES };
});
