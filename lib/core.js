/*
  OwnPDF – lib/core.js: czysta logika bez DOM i bez bibliotek PDF.
  Działa w przeglądarce (window.OwnPDFCore), w Web Workerze (self.OwnPDFCore) i w Node (require) – testy: test/core.test.js.
*/
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.OwnPDFCore = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ------------------------------------------------------------------ pliki
  /** Kolory plików źródłowych na stole – rozróżnialne także w ciemnym motywie. */
  const SOURCE_COLORS = ['#ff7a1a', '#2f7cf6', '#16a34a', '#d63384', '#8b5cf6', '#0d9488', '#ca8a04', '#dc2626', '#4f46e5', '#65a30d'];
  const sourceColor = i => SOURCE_COLORS[((i % SOURCE_COLORS.length) + SOURCE_COLORS.length) % SOURCE_COLORS.length];

  const OFFICE_EXT = ['docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp', 'rtf', 'txt', 'doc', 'xls', 'ppt', 'csv'];
  const IMAGE_EXT = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

  const extOf = name => { const m = /\.([a-z0-9]{1,5})$/i.exec(String(name || '')); return m ? m[1].toLowerCase() : ''; };

  /**
   * Rodzaj pliku po nazwie i typie MIME: 'pdf' | 'image' | 'office' | null.
   * Zwraca { kind, ext }; ext dla obrazów to jpg/png/webp, dla Office – rozszerzenie (docx, xlsx…).
   */
  function detectKind(name, mime) {
    const ext = extOf(name);
    mime = String(mime || '').toLowerCase();
    if (ext === 'pdf' || mime === 'application/pdf') return { kind: 'pdf', ext: 'pdf' };
    if (IMAGE_EXT[ext]) return { kind: 'image', ext: ext === 'jpeg' ? 'jpg' : ext };
    if (mime === 'image/jpeg') return { kind: 'image', ext: 'jpg' };
    if (mime === 'image/png') return { kind: 'image', ext: 'png' };
    if (mime === 'image/webp') return { kind: 'image', ext: 'webp' };
    if (OFFICE_EXT.includes(ext)) return { kind: 'office', ext };
    if (mime === 'text/plain') return { kind: 'office', ext: 'txt' };
    return { kind: null, ext };
  }

  /** Nazwa bez rozszerzenia i bez ścieżki. */
  function baseName(name) {
    const n = String(name || '').split(/[\\/]/).pop();
    return n.replace(/\.[a-z0-9]{1,5}$/i, '');
  }

  /**
   * Bezpieczna nazwa pliku: bez znaków zabronionych w Windows/macOS, bez kropek i spacji na końcach,
   * maks. 120 znaków. Polskie litery zostają.
   */
  function sanitizeFileName(name) {
    let s = String(name || '').normalize('NFC')
      .replace(/[\u0000-\u001f<>:"/\\|?*\u007f]+/g, '-')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^[.\s-]+|[.\s]+$/g, '');
    if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(s)) s = '_' + s;
    return s.slice(0, 120).trim();
  }

  /** Domyślna nazwa wyniku: nazwa pierwszego pliku + „-ownpdf.pdf”. */
  function outputFileName(firstName, suffix = '-ownpdf') {
    const b = sanitizeFileName(baseName(firstName)) || 'dokument';
    return b + suffix + '.pdf';
  }

  /** Dopisuje .pdf (albo inne rozszerzenie), jeśli go brakuje; czyści nazwę. */
  function ensureExt(name, ext = 'pdf') {
    let s = sanitizeFileName(name);
    if (!s) s = 'dokument';
    return new RegExp('\\.' + ext + '$', 'i').test(s) ? s : s + '.' + ext;
  }

  // ------------------------------------------------------------------ lista stron
  /**
   * Przenosi elementy o podanych indeksach tak, by stanęły (w dotychczasowej kolejności) przed elementem,
   * który przed przeniesieniem był na pozycji `target` (0…length; length = na koniec). Zwraca nową tablicę.
   */
  function moveItems(arr, indices, target) {
    const set = new Set(indices.filter(i => i >= 0 && i < arr.length));
    if (!set.size) return arr.slice();
    const moving = arr.filter((_, i) => set.has(i));
    const rest = [];
    let insertAt = 0;
    arr.forEach((x, i) => {
      if (i === target) insertAt = rest.length;
      if (!set.has(i)) rest.push(x);
    });
    if (target >= arr.length) insertAt = rest.length;
    return rest.slice(0, insertAt).concat(moving, rest.slice(insertAt));
  }

  /**
   * Przesunięcie zaznaczonych o jedną pozycję (Ctrl+strzałka): dir = -1 (w lewo) albo +1 (w prawo) lub o `step`.
   * Zwraca nową tablicę; gdy nie da się przesunąć (już na brzegu) – kopię bez zmian.
   */
  function shiftItems(arr, indices, delta) {
    const idx = indices.slice().sort((a, b) => a - b);
    if (!idx.length) return arr.slice();
    if (delta < 0) {
      const first = idx[0];
      if (first === 0) return arr.slice();
      const target = Math.max(0, first + delta);
      return moveItems(arr, idx, target);
    }
    const last = idx[idx.length - 1];
    if (last === arr.length - 1) return arr.slice();
    // po usunięciu przenoszonych: wstawiamy za element, który był `delta` pozycji za ostatnim zaznaczonym
    const target = Math.min(arr.length, last + delta + 1);
    return moveItems(arr, idx, target);
  }

  /** Zakres zaznaczenia (Shift+klik) między dwoma identyfikatorami w kolejności `order`. */
  function rangeSelect(order, anchorId, targetId) {
    const a = order.indexOf(anchorId), b = order.indexOf(targetId);
    if (b < 0) return [];
    if (a < 0) return [targetId];
    const [from, to] = a < b ? [a, b] : [b, a];
    return order.slice(from, to + 1);
  }

  /** Strony parzyste / nieparzyste (numeracja od 1, jak w drukarce). */
  function paritySelect(order, parity) {
    return order.filter((_, i) => (parity === 'even' ? (i + 1) % 2 === 0 : (i + 1) % 2 === 1));
  }

  /** Dodaje obrót (wielokrotność 90°) i normalizuje do 0/90/180/270. */
  function addRotation(rot, delta) {
    const r = (((Number(rot) || 0) + (Number(delta) || 0)) % 360 + 360) % 360;
    return Math.round(r / 90) * 90 % 360;
  }

  /** Wymiary strony po obrocie (do miniatur i rozmiaru pustej strony). */
  function rotatedSize(w, h, rot) {
    return addRotation(rot, 0) % 180 === 0 ? { w, h } : { w: h, h: w };
  }

  // ------------------------------------------------------------------ dzielenie
  /**
   * Zakresy stron wpisane przez człowieka: „1-3, 5, 8-10”, „7-” (do końca), „-3” (od początku).
   * Akceptuje półpauzy (–, —), spacje wokół myślnika, przecinki, średniki i spacje jako separatory.
   * Zwraca { ok: true, ranges: [{ from, to }] } (numeracja od 1) albo
   * { ok: false, error: { code: 'empty'|'syntax'|'zero'|'range'|'reversed', token } }.
   */
  function parseRanges(input, total) {
    const s = String(input == null ? '' : input).replace(/[‒-―−]/g, '-').replace(/\s*-\s*/g, '-').trim();
    if (!s) return { ok: false, error: { code: 'empty', token: '' } };
    const tokens = s.split(/[,;\s]+/).filter(Boolean);
    const ranges = [];
    for (const tok of tokens) {
      const m = /^(\d*)-(\d*)$/.exec(tok) || /^(\d+)()$/.exec(tok);
      if (!m || (m[1] === '' && m[2] === '')) return { ok: false, error: { code: 'syntax', token: tok } };
      const single = !tok.includes('-');
      let from = m[1] === '' ? 1 : parseInt(m[1], 10);
      let to = single ? from : m[2] === '' ? total : parseInt(m[2], 10);
      if (from === 0 || to === 0) return { ok: false, error: { code: 'zero', token: tok } };
      if (from > total || to > total) return { ok: false, error: { code: 'range', token: tok } };
      if (from > to) return { ok: false, error: { code: 'reversed', token: tok } };
      ranges.push({ from, to });
    }
    return { ok: true, ranges };
  }

  /**
   * Plan podziału: lista grup numerów stron (od 0) – każda grupa to jeden plik wynikowy.
   * mode: 'every' (opts.n stron w pliku) | 'single' (każda strona osobno) | 'ranges' (opts.ranges z parseRanges)
   */
  function splitPlan(mode, total, opts = {}) {
    const groups = [];
    if (total < 1) return groups;
    if (mode === 'single') {
      for (let i = 0; i < total; i++) groups.push([i]);
    } else if (mode === 'every') {
      const n = Math.floor(Number(opts.n));
      if (!(n >= 1)) throw new RangeError('n');
      for (let i = 0; i < total; i += n) groups.push(range(i, Math.min(total, i + n) - 1));
    } else if (mode === 'ranges') {
      for (const r of opts.ranges || []) groups.push(range(r.from - 1, r.to - 1));
    }
    return groups;
  }
  const range = (a, b) => { const out = []; for (let i = a; i <= b; i++) out.push(i); return out; };

  /** Nazwy plików po podziale: „umowa-01-03.pdf”, „umowa-05.pdf” (zera wiodące wg liczby stron). */
  function splitNames(base, groups, total) {
    const b = sanitizeFileName(baseName(base)) || 'dokument';
    const w = String(Math.max(total, 1)).length;
    const pad = n => String(n).padStart(w, '0');
    const used = new Map();
    return groups.map(g => {
      const from = g[0] + 1, to = g[g.length - 1] + 1;
      let name = b + '-' + (from === to ? pad(from) : pad(from) + '-' + pad(to));
      const k = used.get(name) || 0;
      used.set(name, k + 1);
      if (k) name += '(' + (k + 1) + ')';
      return name + '.pdf';
    });
  }

  /** Krótki opis grup do podglądu: „1–3, 4–6, 7”. */
  function describeGroups(groups, max = 6) {
    const parts = groups.slice(0, max).map(g => (g.length === 1 ? String(g[0] + 1) : (g[0] + 1) + '–' + (g[g.length - 1] + 1)));
    return parts.join(', ') + (groups.length > max ? ', …' : '');
  }

  // ------------------------------------------------------------------ różne
  /** Rozmiar pliku po ludzku: 1,2 MB / 1.2 MB. */
  function formatBytes(n, lang = 'pl') {
    const units = ['B', 'KB', 'MB', 'GB'];
    let i = 0, v = Number(n) || 0;
    while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
    const s = (i === 0 ? Math.round(v) : v < 10 ? v.toFixed(1) : Math.round(v)).toString();
    return (lang === 'pl' ? s.replace('.', ',') : s) + ' ' + units[i];
  }

  /** Polska odmiana: 1 strona, 2 strony, 5 stron (forms = [1, 2–4, 5+]). */
  function plural(n, forms, lang = 'pl') {
    if (lang !== 'pl') return n === 1 ? forms[0] : forms[1];
    const a = Math.abs(n), d = a % 10, dd = a % 100;
    if (a === 1) return forms[0];
    if (d >= 2 && d <= 4 && !(dd >= 12 && dd <= 14)) return forms[1];
    return forms[2];
  }

  /** Standardowe rozmiary stron w punktach PDF (1 pt = 1/72 cala). */
  const PAGE_SIZES = { a4: [595.28, 841.89], letter: [612, 792] };

  return {
    SOURCE_COLORS, sourceColor, OFFICE_EXT, IMAGE_EXT, extOf, detectKind, baseName, sanitizeFileName, outputFileName, ensureExt,
    moveItems, shiftItems, rangeSelect, paritySelect, addRotation, rotatedSize, formatBytes, plural, PAGE_SIZES,
    parseRanges, splitPlan, splitNames, describeGroups
  };
});
