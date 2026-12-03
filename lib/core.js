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
    moveItems, shiftItems, rangeSelect, paritySelect, addRotation, rotatedSize, formatBytes, plural, PAGE_SIZES
  };
});
