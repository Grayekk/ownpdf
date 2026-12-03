/*
  OwnPDF – worker.js: ciężka praca poza wątkiem strony (składanie PDF, dzielenie, ZIP, konwersje).
  Pliki użytkownika trafiają tu tylko z karty przeglądarki (postMessage) i nigdy nie wychodzą do sieci.
  Protokół: { id, cmd, args } → { id, ok: true, result } | { id, ok: false, error: { code, message } } | { id, progress }
*/
'use strict';
importScripts('vendor/pdf-lib/pdf-lib.min.js', 'lib/core.js', 'lib/pdfops.js');

const sources = Object.create(null); // id → { type, name, bytes, ... }
const loaded = new Set();
function need(...scripts) {
  const todo = scripts.filter(s => !loaded.has(s));
  if (todo.length) { importScripts(...todo); todo.forEach(s => loaded.add(s)); }
}

const handlers = {
  /** Dodaje plik źródłowy. PDF jest od razu parsowany (wykrycie zabezpieczeń, rozmiary stron). */
  async put({ id, source }) {
    if (source.type === 'pdf') {
      source.doc = await OwnPDFOps.loadPdf(PDFLib, source.bytes, source.name);
      sources[id] = source;
      return { sizes: OwnPDFOps.pageSizes(source.doc) };
    }
    sources[id] = source;
    return true;
  },
  drop({ ids }) { for (const id of ids) delete sources[id]; return true; },
  clear() { for (const k of Object.keys(sources)) delete sources[k]; return true; },

  /** Jeden PDF z listy stron. */
  async build(args) {
    const src = await withImageQuality(args.pages, args.images);
    return OwnPDFOps.buildPdf(PDFLib, Object.assign({}, args, await stampOptions(args), { sources: src }));
  },

  /** Podział na kilka plików → jeden PDF (gdy grupa jest jedna) albo ZIP. */
  async split(args, progress) {
    const src = await withImageQuality(args.pages, args.images);
    const opts = Object.assign({}, args, await stampOptions(args), { sources: src });
    const files = await OwnPDFOps.splitPdf(PDFLib, opts, (i, n) => progress({ step: 'pdf', i, n }));
    if (files.length === 1) return { single: files[0] };
    return { zip: await zipFiles(files, progress) };
  },

  /** Spakowanie gotowych plików (np. obrazów stron) do ZIP. */
  async zip({ files }, progress) {
    return zipFiles(files, progress);
  },

  /** Szybka konwersja dokumentu Office → { bytes (PDF), engine, warnings }. Biblioteki ładujemy dopiero przy pierwszym pliku. */
  async office({ ext, bytes, lang }) {
    need('vendor/fontkit/fontkit.umd.min.js', 'lib/xml.js', 'lib/office-fast.js');
    const engine = OwnPDFOffice.engineFor(ext);
    if (engine === 'sheet') need('vendor/sheetjs/xlsx.full.min.js');
    if (engine === 'slides') need('vendor/jszip/jszip.min.js');
    const deps = { PDFLib, fontkit: self.fontkit, JSZip: self.JSZip, XLSX: self.XLSX, loadFont, lang };
    if (engine === 'docx') deps.docxModule = await docxModule();
    return OwnPDFOffice.convert(deps, ext, bytes);
  }
};

// czcionki zamienne i moduł WebAssembly – z vendor/ (ten sam serwer; offline z pamięci Service Workera)
const fontCache = new Map();
function loadFont(name) {
  if (!fontCache.has(name)) {
    const p = fetch('vendor/fonts/' + name + '.ttf').then(r => { if (!r.ok) throw new Error('font ' + name + ' ' + r.status); return r.arrayBuffer(); }).then(b => new Uint8Array(b));
    p.catch(() => fontCache.delete(name));
    fontCache.set(name, p);
  }
  return fontCache.get(name);
}
let docxP = null;
function docxModule() {
  if (!docxP) {
    docxP = fetch('vendor/docx-to-pdf/docx-to-pdf.wasm').then(r => { if (!r.ok) throw new Error('docx wasm ' + r.status); return r.arrayBuffer(); }).then(b => WebAssembly.compile(b));
    docxP.catch(() => { docxP = null; });
  }
  return docxP;
}

/**
 * Numery stron i znak wodny potrzebują czcionki z polskimi znakami (Noto Sans, OFL) i fontkit –
 * ładujemy je z vendor/ (ten sam serwer, w trybie offline z pamięci Service Workera) dopiero przy pierwszym użyciu.
 */
let fontP = null;
async function stampOptions(args) {
  if (!args.numbers && !(args.watermark && String(args.watermark.text || '').trim())) return {};
  need('vendor/fontkit/fontkit.umd.min.js');
  if (!fontP) {
    fontP = fetch('vendor/fonts/NotoSans-Regular.ttf').then(r => {
      if (!r.ok) throw new Error('font ' + r.status);
      return r.arrayBuffer();
    }).then(b => new Uint8Array(b));
    fontP.catch(() => { fontP = null; });
  }
  return { fontkit: self.fontkit, fonts: { regular: await fontP } };
}

/**
 * Zmniejszone wersje zdjęć dla jakości „wysoka”/„średnia” (JPEG na białym tle, przez OffscreenCanvas).
 * Wersje są pamiętane – ponowne pobranie nie koduje zdjęć od nowa. Bez OffscreenCanvas: oryginały.
 */
async function withImageQuality(pages, images) {
  const quality = images && images.quality;
  const q = OwnPDFCore.IMAGE_QUALITY[quality];
  if (!q || typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap === 'undefined') return sources;
  const out = Object.assign(Object.create(null), sources);
  for (const id of new Set(pages.filter(p => !p.blank).map(p => p.src))) {
    const s = sources[id];
    if (!s || s.type !== 'image') continue;
    s.variants = s.variants || {};
    if (!s.variants[quality]) s.variants[quality] = await shrink(s, q);
    out[id] = s.variants[quality];
  }
  return out;
}

async function shrink(s, q) {
  const o = s.orientation || 1;
  const target = OwnPDFCore.scaleToMax(s.w, s.h, q.max);
  // nie ma czego zmniejszać, a JPEG już jest lekki – zostaw oryginał
  if (target.w === s.w && s.mime === 'image/jpeg' && s.bytes.length <= s.w * s.h * q.bpp * 1.4) return s;
  const bmp = await createImageBitmap(new Blob([s.bytes], { type: s.mime }), { imageOrientation: 'from-image' });
  // Współczesne przeglądarki stosują orientację EXIF; gdyby nie (dla 5–8 widać to po wymiarach), zostawiamy ją dla PDF.
  const notApplied = o >= 5 && s.w !== s.h && bmp.width === s.w && bmp.height === s.h;
  const d = OwnPDFCore.scaleToMax(bmp.width, bmp.height, q.max);
  const cv = new OffscreenCanvas(d.w, d.h);
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, d.w, d.h);
  ctx.drawImage(bmp, 0, 0, d.w, d.h);
  bmp.close();
  const blob = await cv.convertToBlob({ type: 'image/jpeg', quality: q.q });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (bytes.length >= s.bytes.length && target.w === s.w) return s;
  return { type: 'image', name: s.name, mime: 'image/jpeg', bytes, w: d.w, h: d.h, orientation: notApplied ? o : 1 };
}

async function zipFiles(files, progress) {
  need('vendor/jszip/jszip.min.js');
  const z = new JSZip();
  for (const f of files) z.file(f.name, f.bytes, { binary: true });
  // PDF-y i obrazy są już skompresowane – STORE jest szybsze i daje prawie ten sam rozmiar
  return z.generateAsync({ type: 'uint8array', compression: 'STORE' }, m => progress && progress({ step: 'zip', percent: Math.round(m.percent) }));
}

self.onmessage = async e => {
  const { id, cmd, args } = e.data || {};
  const progress = p => self.postMessage({ id, progress: p });
  try {
    if (!handlers[cmd]) throw Object.assign(new Error('unknown command ' + cmd), { code: 'unknown' });
    const result = await handlers[cmd](args || {}, progress);
    const transfer = [];
    if (result instanceof Uint8Array) transfer.push(result.buffer);
    else if (result && result.engine && result.bytes instanceof Uint8Array) transfer.push(result.bytes.buffer);
    else if (result && result.zip instanceof Uint8Array) transfer.push(result.zip.buffer);
    else if (result && result.single && result.single.bytes instanceof Uint8Array) transfer.push(result.single.bytes.buffer);
    self.postMessage({ id, ok: true, result }, transfer);
  } catch (err) {
    self.postMessage({ id, ok: false, error: { code: (err && err.code) || 'error', info: err && err.info, message: String((err && err.message) || err) } });
  }
};
