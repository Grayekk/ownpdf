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
    for (let i = 0; i < pages.length; i++) {
      const p = pages[i];
      let page;
      if (p.blank) {
        page = out.addPage([p.blank.w || Core.PAGE_SIZES.a4[0], p.blank.h || Core.PAGE_SIZES.a4[1]]);
      } else if (sources[p.src].type === 'image') {
        page = await addImagePage(PDFLib, out, sources[p.src], embedded, p.src, opts.images || {});
      } else {
        page = out.addPage(copies.get(i));
      }
      if (p.rot) page.setRotation(PDFLib.degrees(Core.addRotation(page.getRotation().angle, p.rot)));
    }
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
