// Pomocniki testów: generowanie PDF-ów (pdf-lib) i odczyt tekstu stron (pdf.js w Node).
'use strict';
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const PDFLib = require('pdf-lib');

const OUT = path.join(__dirname, 'output');
fs.mkdirSync(OUT, { recursive: true });
/** Zapisuje wynik do test/output (w .gitignore), żeby można go było obejrzeć. */
function save(name, bytes) { fs.writeFileSync(path.join(OUT, name), bytes); return path.join(OUT, name); }

/**
 * PDF z `n` stronami; każda ma tekst `${label} ${i}` (ASCII – standardowa czcionka Helvetica).
 * size: [w, h] albo funkcja (i) => [w, h]; rot: obrót zapisany w pliku (dla każdej strony).
 */
async function makePdf(n, { label = 'Strona', size = [595.28, 841.89], rot = 0 } = {}) {
  const doc = await PDFLib.PDFDocument.create();
  const font = await doc.embedFont(PDFLib.StandardFonts.Helvetica);
  for (let i = 1; i <= n; i++) {
    const [w, h] = typeof size === 'function' ? size(i) : size;
    const p = doc.addPage([w, h]);
    p.drawText(`${label} ${i}`, { x: 40, y: h - 80, size: 24, font });
    if (rot) p.setRotation(PDFLib.degrees(rot));
  }
  return doc.save();
}

let pdfjsP;
function pdfjs() {
  if (!pdfjsP) pdfjsP = import(pathToFileURL(path.join(__dirname, '../node_modules/pdfjs-dist/legacy/build/pdf.mjs')).href);
  return pdfjsP;
}
const STD_FONTS = path.join(__dirname, '../node_modules/pdfjs-dist/standard_fonts').replace(/\\/g, '/') + '/';

/** Tekst każdej strony (pdf.js – tak jak zobaczy go przeglądarka PDF). */
async function pageTexts(bytes) {
  const lib = await pdfjs();
  const task = lib.getDocument({ data: new Uint8Array(bytes), standardFontDataUrl: STD_FONTS, verbosity: 0 });
  const doc = await task.promise;
  const out = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const tc = await (await doc.getPage(i)).getTextContent();
    out.push(tc.items.map(x => x.str).join(' ').replace(/\s+/g, ' ').trim());
  }
  await task.destroy();
  return out;
}

/** Strony wyniku: rozmiar (MediaBox) i obrót. */
async function pageInfo(bytes) {
  const doc = await PDFLib.PDFDocument.load(bytes);
  return doc.getPages().map(p => ({ w: Math.round(p.getWidth()), h: Math.round(p.getHeight()), rot: p.getRotation().angle }));
}

module.exports = { PDFLib, makePdf, pageTexts, pageInfo, save, OUT, pdfjs };
