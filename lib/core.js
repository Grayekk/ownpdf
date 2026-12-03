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

  const OFFICE_EXT = ['docx', 'xlsx', 'xlsm', 'pptx', 'odt', 'ods', 'odp', 'rtf', 'txt', 'doc', 'xls', 'ppt', 'csv'];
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

  // ------------------------------------------------------------------ zdjęcia
  /**
   * Typ, wymiary (w pikselach zapisanych w pliku) i orientacja EXIF z nagłówka JPEG/PNG – bez dekodowania obrazu.
   * Zwraca { mime, w, h, orientation } albo null, gdy to nie JPEG ani PNG.
   */
  function imageInfo(bytes) {
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (b.length > 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
      const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
      return { mime: 'image/png', w: dv.getUint32(16), h: dv.getUint32(20), orientation: 1 };
    }
    if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
      const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
      let off = 2, orientation = 1, w = 0, h = 0;
      while (off + 4 <= b.length) {
        if (b[off] !== 0xff) { off++; continue; }
        const marker = b[off + 1];
        if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { off += 2; continue; }
        if (marker === 0xd9 || marker === 0xda) break;
        const len = dv.getUint16(off + 2);
        if (marker === 0xe1 && orientation === 1) orientation = exifOrientationAt(dv, off + 4, len - 2);
        if ((marker >= 0xc0 && marker <= 0xcf) && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          h = dv.getUint16(off + 5); w = dv.getUint16(off + 7);
          break;
        }
        off += 2 + len;
      }
      return w && h ? { mime: 'image/jpeg', w, h, orientation } : null;
    }
    return null;
  }
  /** Orientacja z segmentu APP1 (Exif\0\0 + TIFF). 1 gdy brak lub błąd. */
  function exifOrientationAt(dv, start, len) {
    try {
      if (dv.getUint32(start) !== 0x45786966 || dv.getUint16(start + 4) !== 0) return 1; // "Exif\0\0"
      const t = start + 6;
      const le = dv.getUint16(t) === 0x4949;
      if (dv.getUint16(t + 2, le) !== 42) return 1;
      const ifd = t + dv.getUint32(t + 4, le);
      const n = dv.getUint16(ifd, le);
      for (let i = 0; i < n; i++) {
        const e = ifd + 2 + i * 12;
        if (e + 12 > start + len) break;
        if (dv.getUint16(e, le) === 0x0112) {
          const v = dv.getUint16(e + 8, le);
          return v >= 1 && v <= 8 ? v : 1;
        }
      }
    } catch (e) { /* uszkodzony EXIF – ignorujemy */ }
    return 1;
  }

  /** Wymiary po zastosowaniu orientacji EXIF (5–8 zamieniają szerokość z wysokością). */
  const orientedSize = (w, h, o) => (o >= 5 && o <= 8 ? { w: h, h: w } : { w, h });

  /**
   * Macierz [a, b, c, d, e, f] rysująca zapisany obraz (kwadrat jednostkowy w PDF) tak, by w prostokącie
   * (x, y, W, H) – już w orientacji do wyświetlenia – był prosto, zgodnie z orientacją EXIF 1–8.
   */
  function exifMatrix(o, x, y, W, H) {
    switch (o) {
      case 2: return [-W, 0, 0, H, x + W, y];
      case 3: return [-W, 0, 0, -H, x + W, y + H];
      case 4: return [W, 0, 0, -H, x, y + H];
      case 5: return [0, -H, -W, 0, x + W, y + H];
      case 6: return [0, -H, W, 0, x, y + H];
      case 7: return [0, H, W, 0, x, y];
      case 8: return [0, H, -W, 0, x + W, y];
      default: return [W, 0, 0, H, x, y];
    }
  }

  /** Marginesy stron ze zdjęciami (pt): brak / małe ≈ 7 mm / duże ≈ 18 mm. */
  const MARGINS = { none: 0, small: 20, large: 50 };

  /**
   * Układ zdjęcia na stronie. w, h – wymiary zdjęcia po orientacji EXIF.
   * opts = { page: 'a4'|'letter'|'fit', orient: 'auto'|'portrait'|'landscape', margin: 'none'|'small'|'large' }
   * 'fit' – strona w proporcjach zdjęcia, dłuższy bok jak w A4 (842 pt), plus marginesy.
   * Zwraca { pageW, pageH, x, y, w, h } w punktach PDF.
   */
  function imageLayout(w, h, opts = {}) {
    const m = MARGINS[opts.margin] != null ? MARGINS[opts.margin] : 0;
    if (opts.page === 'fit') {
      const long = PAGE_SIZES.a4[1];
      const s = long / Math.max(w, h);
      const iw = round2(w * s), ih = round2(h * s);
      return { pageW: round2(iw + 2 * m), pageH: round2(ih + 2 * m), x: m, y: m, w: iw, h: ih };
    }
    let [pw, ph] = PAGE_SIZES[opts.page] || PAGE_SIZES.a4;
    const landscape = opts.orient === 'landscape' || (opts.orient !== 'portrait' && w > h);
    if (landscape) [pw, ph] = [ph, pw];
    const bw = pw - 2 * m, bh = ph - 2 * m;
    const s = Math.min(bw / w, bh / h);
    const iw = round2(w * s), ih = round2(h * s);
    return { pageW: pw, pageH: ph, x: round2((pw - iw) / 2), y: round2((ph - ih) / 2), w: iw, h: ih };
  }
  const round2 = v => Math.round(v * 100) / 100;

  /** Jakość zdjęć: oryginał (bez zmian) / wysoka (dłuższy bok ≤ 2480 px ≈ A4 przy 300 DPI) / średnia (≤ 1600 px). */
  const IMAGE_QUALITY = { original: null, high: { max: 2480, q: 0.85, bpp: 0.22 }, medium: { max: 1600, q: 0.72, bpp: 0.12 } };

  /** Wymiary po zmniejszeniu (nigdy nie powiększamy). */
  function scaleToMax(w, h, max) {
    const s = Math.min(1, max / Math.max(w, h));
    return { w: Math.max(1, Math.round(w * s)), h: Math.max(1, Math.round(h * s)) };
  }

  /**
   * Szacowany rozmiar PDF ze zdjęć: images = [{ size, w, h }], quality = 'original'|'high'|'medium'.
   * Oryginał: suma plików; zmniejszone: piksele × średnia liczba bajtów na piksel JPEG (nie więcej niż oryginał).
   */
  function estimateImagesSize(images, quality) {
    const q = IMAGE_QUALITY[quality];
    let total = 0;
    for (const im of images) {
      if (!q) { total += im.size; continue; }
      const d = scaleToMax(im.w, im.h, q.max);
      total += Math.min(im.size, Math.round(d.w * d.h * q.bpp));
    }
    return total + images.length * 1200 + 1500;
  }

  // ------------------------------------------------------------------ PDF → obrazy
  /**
   * Wymiary obrazu strony w pikselach przy danym DPI (strona w punktach, 72 pt = 1 cal).
   * Ograniczenie maxPixels (domyślnie 16 mln – limit płótna w Safari na iOS) zmniejsza skalę proporcjonalnie.
   */
  function rasterSize(wPt, hPt, dpi, maxPixels = 16e6) {
    let s = dpi / 72;
    if (wPt * s * hPt * s > maxPixels) s = Math.sqrt(maxPixels / (wPt * hPt));
    return { w: Math.max(1, Math.floor(wPt * s)), h: Math.max(1, Math.floor(hPt * s)), scale: s };
  }

  /** Nazwy obrazów stron: „umowa-01.jpg”. */
  function imageNames(base, positions, total, ext) {
    const b = sanitizeFileName(baseName(base)) || 'strona';
    const w = String(Math.max(total, 1)).length;
    return positions.map(n => b + '-' + String(n).padStart(w, '0') + '.' + ext);
  }

  // ------------------------------------------------------------------ dokumenty Office
  /** Szybki silnik dla rozszerzenia (docx/sheet/slides/text) albo null – wtedy tylko dokładna konwersja (LibreOffice). */
  const OFFICE_FAST = { docx: 'docx', xlsx: 'sheet', xlsm: 'sheet', xls: 'sheet', ods: 'sheet', csv: 'sheet', pptx: 'slides', txt: 'text' };
  const officeEngine = ext => OFFICE_FAST[String(ext || '').toLowerCase()] || null;
  /** Etykieta formatu do opisu „z DOCX – szybka konwersja”. */
  const officeLabel = ext => String(ext || '').toUpperCase();

  // ------------------------------------------------------------------ numery stron i znak wodny
  /*
    Współrzędne „wizualne” = tak, jak strona wygląda po obrocie (początek w lewym dolnym rogu, jednostki pt).
    PDF rysuje w przestrzeni nieobróconej strony (MediaBox/CropBox), a /Rotate obraca ją przy wyświetlaniu
    zgodnie z ruchem wskazówek zegara – visualToUser przelicza jedno na drugie.
  */
  const NUMBER_POSITIONS = ['tl', 'tc', 'tr', 'bl', 'bc', 'br'];
  const NUMBER_FORMATS = ['n', 'n/t', 'page'];
  const NUMBER_MARGIN = 28; // ≈ 1 cm od krawędzi

  /** Tekst numeru: „1”, „1 / 10”, „Strona 1 z 10” / „Page 1 of 10”. */
  function numberLabel(format, n, total, lang = 'pl') {
    if (format === 'n/t') return n + ' / ' + total;
    if (format === 'page') return lang === 'en' ? 'Page ' + n + ' of ' + total : 'Strona ' + n + ' z ' + total;
    return String(n);
  }

  /**
   * Plan numeracji dla `count` stron: od strony `from` (1 = pierwsza), zaczynając od numeru `first`.
   * Zwraca tablicę: null (strona bez numeru) albo { n, total } – total to numer ostatniej strony.
   */
  function numberPlan(count, opts = {}) {
    const from = Math.max(1, Math.floor(Number(opts.from) || 1));
    const raw = opts.first;
    const f = raw === '' || raw == null || !Number.isFinite(Number(raw)) ? 1 : Math.floor(Number(raw));
    const total = f + count - from;
    return Array.from({ length: count }, (_, i) => (i + 1 < from ? null : { n: f + i + 1 - from, total }));
  }

  /** Punkt wizualny (vx, vy) → przestrzeń strony. box = { x, y, w, h } nieobróconej strony (CropBox). */
  function visualToUser(rot, box, vx, vy) {
    const r = addRotation(rot, 0);
    let x, y;
    if (r === 90) { x = box.w - vy; y = vx; }
    else if (r === 180) { x = box.w - vx; y = box.h - vy; }
    else if (r === 270) { x = vy; y = box.h - vx; }
    else { x = vx; y = vy; }
    return { x: box.x + x, y: box.y + y };
  }

  /**
   * Początek linii bazowej numeru (we współrzędnych wizualnych) dla pozycji tl/tc/tr/bl/bc/br.
   * W, H – wymiary strony po obrocie; tw – szerokość tekstu; size – rozmiar czcionki.
   */
  function numberSpot(pos, W, H, tw, size, margin = NUMBER_MARGIN) {
    const p = NUMBER_POSITIONS.includes(pos) ? pos : 'bc';
    const m = Math.min(margin, W / 6, H / 6);
    const vx = p[1] === 'l' ? m : p[1] === 'r' ? W - m - tw : (W - tw) / 2;
    const vy = p[0] === 't' ? H - m - size * 0.72 : m;
    return { vx, vy };
  }

  /**
   * Znak wodny na środku strony pod kątem `angle` (stopnie, przeciwnie do wskazówek zegara).
   * Gdy tekst nie mieści się w 90% strony, rozmiar jest zmniejszany (scale ≤ 1).
   * Zwraca { vx, vy, size } – początek linii bazowej i użyty rozmiar.
   */
  function watermarkSpot(W, H, tw, size, angle) {
    const a = (angle * Math.PI) / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
    const scale = Math.min(1, (0.9 * W) / (tw * c + size * s || 1), (0.9 * H) / (tw * s + size * c || 1));
    const w = tw * scale, sz = size * scale;
    // środek tekstu (połowa szerokości, ~środek wysokości liter) ma wypaść na środku strony
    const dx = -w / 2, dy = -sz * 0.35;
    return { vx: W / 2 + dx * Math.cos(a) - dy * Math.sin(a), vy: H / 2 + dx * Math.sin(a) + dy * Math.cos(a), size: sz };
  }

  /** „#ff7a1a” / „#f70” → [r, g, b] w zakresie 0–1 (błędny kolor → szary). */
  function hexToRgb(hex) {
    let h = String(hex || '').trim().replace(/^#/, '');
    if (/^[0-9a-f]{3}$/i.test(h)) h = h.replace(/./g, c => c + c);
    if (!/^[0-9a-f]{6}$/i.test(h)) return [0.5, 0.5, 0.5];
    return [0, 2, 4].map(i => Math.round((parseInt(h.substr(i, 2), 16) / 255) * 1000) / 1000);
  }

  /** Domyślny tekst znaku wodnego dla skanu dokumentu: cel + data. */
  function watermarkSuggestion(lang = 'pl', date = new Date()) {
    const d = String(date.getDate()).padStart(2, '0') + '.' + String(date.getMonth() + 1).padStart(2, '0') + '.' + date.getFullYear();
    return lang === 'en' ? 'Copy for [recipient] – verification only – ' + d : 'Kopia dla [odbiorca] – tylko do weryfikacji – ' + d;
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
    parseRanges, splitPlan, splitNames, describeGroups,
    imageInfo, orientedSize, exifMatrix, MARGINS, imageLayout, IMAGE_QUALITY, scaleToMax, estimateImagesSize, rasterSize, imageNames,
    OFFICE_FAST, officeEngine, officeLabel,
    NUMBER_POSITIONS, NUMBER_FORMATS, NUMBER_MARGIN, numberLabel, numberPlan, visualToUser, numberSpot, watermarkSpot, hexToRgb, watermarkSuggestion
  };
});
