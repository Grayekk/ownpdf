/*
  OwnPDF – lib/pdfops.js: składanie wynikowego PDF z listy stron (pdf-lib).
  Ten sam kod działa w Web Workerze (worker.js) i w Node (testy) – biblioteka pdf-lib jest przekazywana jako argument.
  Strona na stole = { src, index, rot, blank? }:
    src   – identyfikator pliku źródłowego (sources[src] = { type: 'pdf', bytes })
    index – numer strony w źródle (od 0)
    rot   – dodatkowy obrót 0/90/180/270 (dodawany do obrotu zapisanego w pliku)
    blank – { w, h } dla pustej strony (wtedy src/index są pomijane)
*/
(function (root, factory) {
  const api = factory(typeof module === 'object' && module.exports ? require('./core.js') : root.OwnPDFCore);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.OwnPDFOps = api;
})(typeof self !== 'undefined' ? self : this, function (Core) {
  'use strict';

  class OwnPdfError extends Error {
    constructor(code, info) { super(code + (info ? ': ' + info : '')); this.code = code; this.info = info; }
  }

  /** Wczytuje źródła PDF (każde raz). Zaszyfrowane pliki → OwnPdfError('encrypted', nazwa). */
  async function loadSources(PDFLib, sources, needed) {
    const docs = {};
    for (const id of needed) {
      const s = sources[id];
      if (!s) throw new OwnPdfError('missing-source', id);
      if (s.type !== 'pdf') continue;
      docs[id] = s.doc || (s.doc = await loadPdf(PDFLib, s.bytes, s.name || id));
    }
    return docs;
  }

  /** Jeden plik PDF → PDFDocument. Zaszyfrowany (także samo hasło właściciela) → OwnPdfError('encrypted'). */
  async function loadPdf(PDFLib, bytes, name) {
    try {
      return await PDFLib.PDFDocument.load(bytes, { updateMetadata: false });
    } catch (e) {
      if (e && /encrypt/i.test(e.name + ' ' + e.message)) throw new OwnPdfError('encrypted', name);
      throw new OwnPdfError('broken', name + ' – ' + (e && e.message));
    }
  }

  /** Rozmiary stron (MediaBox, w punktach) i zapisany w pliku obrót. */
  function pageSizes(doc) {
    return doc.getPages().map(p => { const { width, height } = p.getSize(); return { w: width, h: height, rot: Core.addRotation(p.getRotation().angle, 0) }; });
  }

  /**
   * Kopiuje strony do dokumentu wynikowego. Każde wystąpienie strony (także duplikaty) to osobna kopia,
   * więc duplikat można obrócić niezależnie. Kopiujemy partiami (jedno copyPages na źródło i „rundę”),
   * żeby wspólne zasoby (czcionki, obrazy) nie były powielane przy każdej stronie.
   */
  async function copyAll(out, docs, pages) {
    const copies = new Map(); // klucz strony w liście → PDFPage
    const rounds = [];        // rounds[k][src] = [{ i, index }]
    const seen = new Map();
    pages.forEach((p, i) => {
      if (p.blank || !docs[p.src]) return;
      const key = p.src + ':' + p.index;
      const k = seen.get(key) || 0;
      seen.set(key, k + 1);
      (rounds[k] = rounds[k] || {});
      (rounds[k][p.src] = rounds[k][p.src] || []).push({ i, index: p.index });
    });
    for (const round of rounds) {
      for (const src of Object.keys(round)) {
        const list = round[src];
        const pc = docs[src].getPageCount();
        for (const it of list) if (it.index < 0 || it.index >= pc) throw new OwnPdfError('bad-page', src + '#' + it.index);
        const copied = await out.copyPages(docs[src], list.map(it => it.index));
        copied.forEach((pg, j) => copies.set(list[j].i, pg));
      }
    }
    return copies;
  }

  /**
   * Strona ze zdjęciem: s = { mime: 'image/jpeg'|'image/png', bytes, w, h, orientation }.
   * JPEG trafia do PDF bez ponownej kompresji (jakość jak w oryginale); orientacja EXIF przez macierz rysowania.
   * Ten sam obraz użyty kilka razy (duplikaty) jest osadzony raz.
   */
  async function addImagePage(PDFLib, out, s, embedded, key, imgOpts) {
    let img = embedded.get(key);
    if (!img) {
      try {
        img = s.mime === 'image/png' ? await out.embedPng(s.bytes) : await out.embedJpg(s.bytes);
      } catch (e) { throw new OwnPdfError('broken', (s.name || key) + ' – ' + (e && e.message)); }
      embedded.set(key, img);
    }
    const o = s.orientation || 1;
    const d = Core.orientedSize(s.w || img.width, s.h || img.height, o);
    const L = Core.imageLayout(d.w, d.h, imgOpts);
    const page = out.addPage([L.pageW, L.pageH]);
    const name = page.node.newXObject('Image', img.ref);
    page.pushOperators(
      PDFLib.pushGraphicsState(),
      PDFLib.concatTransformationMatrix(...Core.exifMatrix(o, L.x, L.y, L.w, L.h)),
      PDFLib.drawObject(name),
      PDFLib.popGraphicsState()
    );
    return page;
  }

  // ------------------------------------------------------------------ numery stron i znak wodny
  /*
    opts.numbers   = { pos: 'bc', format: 'n'|'n/t'|'page', size: 11, from: 1, first: 1, lang: 'pl' }
    opts.watermark = { text, angle: 45, opacity: 0.25, size: 48, color: '#c0392b', all: true }
                     (all: false → tylko strony z p.wm = true)
    opts.fonts     = { regular: Uint8Array (TTF/OTF) }, opts.fontkit = @pdf-lib/fontkit
    Bez czcionki TTF używamy Helvetiki – wtedy polskie znaki w znaku wodnym nie zadziałają (NoFont).
  */
  async function stampFont(PDFLib, out, opts) {
    if (opts.fonts && opts.fonts.regular && opts.fontkit) {
      out.registerFontkit(opts.fontkit);
      return out.embedFont(opts.fonts.regular, { subset: true });
    }
    return out.embedFont(PDFLib.StandardFonts.Helvetica);
  }

  /**
   * Oryginalna treść strony trafia do q … Q, a nasze rysowanie do osobnego strumienia za nią –
   * dzięki temu niezamknięte przekształcenia w cudzym PDF nie przesuną numeru ani znaku wodnego.
   */
  function isolateContent(PDFLib, page) {
    page.node.normalize();
    const ctx = page.doc.context;
    const q = ctx.register(PDFLib.PDFContentStream.of(ctx.obj({}), [PDFLib.pushGraphicsState()]));
    const Q = ctx.register(PDFLib.PDFContentStream.of(ctx.obj({}), [PDFLib.popGraphicsState()]));
    page.node.wrapContentStreams(q, Q);
  }

  function stampPage(PDFLib, page, font, st) {
    const rot = Core.addRotation(page.getRotation().angle, 0);
    const cb = page.getCropBox();
    const box = { x: cb.x, y: cb.y, w: cb.width, h: cb.height };
    const vis = Core.rotatedSize(box.w, box.h, rot);
    const draw = (text, vx, vy, size, angle, color, opacity) => {
      const u = Core.visualToUser(rot, box, vx, vy);
      page.drawText(text, { x: u.x, y: u.y, size, font, color: PDFLib.rgb(...color), opacity, rotate: PDFLib.degrees(Core.addRotation(angle + rot, 0) || 0) });
    };
    if (st.wm) {
      const w = st.wm;
      const tw = font.widthOfTextAtSize(w.text, w.size);
      const s = Core.watermarkSpot(vis.w, vis.h, tw, w.size, w.angle);
      // kąt może być dowolny (np. 30°) – addRotation zaokrągla do 90, więc liczymy go tu osobno
      const u = Core.visualToUser(rot, box, s.vx, s.vy);
      page.drawText(w.text, { x: u.x, y: u.y, size: s.size, font, color: PDFLib.rgb(...w.rgb), opacity: w.opacity, rotate: PDFLib.degrees(((w.angle + rot) % 360 + 360) % 360) });
    }
    if (st.label) {
      const n = st.numbers;
      const tw = font.widthOfTextAtSize(st.label, n.size);
      const s = Core.numberSpot(n.pos, vis.w, vis.h, tw, n.size);
      draw(st.label, s.vx, s.vy, n.size, 0, [0.16, 0.16, 0.18], 1);
    }
  }

  async function applyStamps(PDFLib, out, outPages, srcPages, opts) {
    const N = opts.numbers, W = opts.watermark;
    const wmText = W && String(W.text || '').replace(/\s+/g, ' ').trim();
    if (!N && !wmText) return;
    const font = await stampFont(PDFLib, out, opts);
    const plan = N ? Core.numberPlan(outPages.length, N) : [];
    const numbers = N && { pos: N.pos || 'bc', size: Math.min(36, Math.max(6, Number(N.size) || 11)) };
    const wm = wmText && {
      text: wmText,
      angle: Number.isFinite(Number(W.angle)) ? Number(W.angle) : 45,
      size: Math.min(200, Math.max(8, Number(W.size) || 48)),
      opacity: Math.min(1, Math.max(0.05, Number(W.opacity) || 0.25)),
      rgb: Core.hexToRgb(W.color || '#c0392b')
    };
    outPages.forEach((page, i) => {
      const label = plan[i] ? Core.numberLabel(N.format, plan[i].n, plan[i].total, N.lang) : null;
      const pageWm = wm && (W.all !== false || srcPages[i].wm) ? wm : null;
      if (!label && !pageWm) return;
      if (srcPages[i].copied) isolateContent(PDFLib, page);
      try {
        stampPage(PDFLib, page, font, { label, numbers, wm: pageWm });
      } catch (e) {
        // Helvetica (bez TTF) nie ma polskich liter – czytelny błąd zamiast „WinAnsi cannot encode”
        if (/cannot encode/i.test(e && e.message)) throw new OwnPdfError('font', e.message);
        throw e;
      }
    });
  }

  /** Domyślne metadane OwnPDF albo ich brak (strip). */
  function applyMeta(out, meta = {}) {
    if (meta.strip) return; // dokument utworzony z updateMetadata:false nie ma słownika Info – zero metadanych
    if (meta.title) out.setTitle(String(meta.title), { showInWindowTitleBar: true });
    if (meta.author) out.setAuthor(String(meta.author));
    out.setProducer('OwnPDF (pdf-lib)');
    out.setCreator('OwnPDF – https://grayekk.github.io/ownpdf/');
    const now = new Date();
    out.setCreationDate(now);
    out.setModificationDate(now);
  }

  /**
   * Buduje wynikowy PDF.
   * opts = { sources, pages, meta? }  →  Uint8Array
   */
  async function buildPdf(PDFLib, opts) {
    const { sources, pages } = opts;
    if (!pages || !pages.length) throw new OwnPdfError('empty');
    const needed = [...new Set(pages.filter(p => !p.blank).map(p => p.src))];
    const docs = await loadSources(PDFLib, sources, needed);
    const out = await PDFLib.PDFDocument.create({ updateMetadata: false });
    const copies = await copyAll(out, docs, pages);

    const embedded = new Map();
    const outPages = [], info = [];
    for (let i = 0; i < pages.length; i++) {
      const p = pages[i];
      let page, copied = false;
      if (p.blank) {
        page = out.addPage([p.blank.w || Core.PAGE_SIZES.a4[0], p.blank.h || Core.PAGE_SIZES.a4[1]]);
      } else if (sources[p.src].type === 'image') {
        page = await addImagePage(PDFLib, out, sources[p.src], embedded, p.src, opts.images || {});
      } else {
        page = out.addPage(copies.get(i));
        copied = true;
      }
      if (p.rot) page.setRotation(PDFLib.degrees(Core.addRotation(page.getRotation().angle, p.rot)));
      outPages.push(page);
      info.push({ copied, wm: !!p.wm });
    }
    await applyStamps(PDFLib, out, outPages, info, opts);
    applyMeta(out, opts.meta);
    return out.save({ useObjectStreams: true });
  }

  /**
   * Podział: groups = listy indeksów w `pages` (np. z Core.splitPlan); names = nazwy plików.
   * Zwraca [{ name, bytes }]. onProgress(i, n) po każdym pliku.
   */
  async function splitPdf(PDFLib, opts, onProgress) {
    const { pages, groups, names } = opts;
    const out = [];
    for (let i = 0; i < groups.length; i++) {
      const sub = groups[i].map(j => pages[j]);
      out.push({ name: names[i], bytes: await buildPdf(PDFLib, Object.assign({}, opts, { pages: sub })) });
      if (onProgress) onProgress(i + 1, groups.length);
    }
    return out;
  }

  /** Liczba stron i rozmiary (bez obrotu) – pomocnicze dla testów i Workera. */
  async function inspect(PDFLib, bytes) {
    return pageSizes(await loadPdf(PDFLib, bytes, 'pdf'));
  }

  return { buildPdf, splitPdf, inspect, loadPdf, pageSizes, OwnPdfError };
});
