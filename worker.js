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
    return OwnPDFOps.buildPdf(PDFLib, Object.assign({}, args, { sources }));
  },

  /** Podział na kilka plików → jeden PDF (gdy grupa jest jedna) albo ZIP. */
  async split(args, progress) {
    const files = await OwnPDFOps.splitPdf(PDFLib, Object.assign({}, args, { sources }), (i, n) => progress({ step: 'pdf', i, n }));
    if (files.length === 1) return { single: files[0] };
    return { zip: await zipFiles(files, progress) };
  },

  /** Spakowanie gotowych plików (np. obrazów stron) do ZIP. */
  async zip({ files }, progress) {
    return zipFiles(files, progress);
  }
};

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
    else if (result && result.zip instanceof Uint8Array) transfer.push(result.zip.buffer);
    else if (result && result.single && result.single.bytes instanceof Uint8Array) transfer.push(result.single.bytes.buffer);
    self.postMessage({ id, ok: true, result }, transfer);
  } catch (err) {
    self.postMessage({ id, ok: false, error: { code: (err && err.code) || 'error', info: err && err.info, message: String((err && err.message) || err) } });
  }
};
