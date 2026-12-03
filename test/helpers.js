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

/**
 * Teksty stron z położeniem tak, jak widzi je czytelnik (po obrocie strony):
 * [{ W, H, items: [{ str, x, y }] }] – x, y to początek tekstu w ułamkach szerokości/wysokości, (0,0) = lewy górny róg.
 */
async function textPositions(bytes) {
  const lib = await pdfjs();
  const task = lib.getDocument({ data: new Uint8Array(bytes), standardFontDataUrl: STD_FONTS, verbosity: 0 });
  const doc = await task.promise;
  const out = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const vp = page.getViewport({ scale: 1 });
    const tc = await page.getTextContent();
    out.push({
      W: vp.width, H: vp.height,
      items: tc.items.filter(it => it.str.trim()).map(it => {
        const m = lib.Util.transform(vp.transform, it.transform);
        return { str: it.str, x: m[4] / vp.width, y: m[5] / vp.height };
      })
    });
  }
  await task.destroy();
  return out;
}

/** Strony wyniku: rozmiar (MediaBox) i obrót. */
async function pageInfo(bytes) {
  const doc = await PDFLib.PDFDocument.load(bytes);
  return doc.getPages().map(p => ({ w: Math.round(p.getWidth()), h: Math.round(p.getHeight()), rot: p.getRotation().angle }));
}

/** Prosty PNG (RGBA) z funkcji koloru (x, y) → [r, g, b, a] – bez zewnętrznych bibliotek. */
function makePng(w, h, color) {
  const zlib = require('node:zlib');
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    for (let x = 0; x < w; x++) { const c = color(x, y); raw.set(c, y * (w * 4 + 1) + 1 + x * 4); }
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = b => { let c = 0xffffffff; for (const v of b) c = crcTable[(c ^ v) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}

/** Zdekodowana treść (operatory) strony nr i – do sprawdzania macierzy rysowania. */
async function pageContent(bytes, i = 0) {
  const zlib = require('node:zlib');
  const doc = await PDFLib.PDFDocument.load(bytes);
  const node = doc.getPages()[i].node;
  const c = node.Contents();
  const streams = c instanceof PDFLib.PDFArray ? c.asArray().map(r => doc.context.lookup(r)) : [c];
  return streams.map(s => {
    const filter = s.dict.get(PDFLib.PDFName.of('Filter'));
    return Buffer.from(filter ? zlib.inflateSync(s.contents) : s.contents).toString('latin1');
  }).join('\n');
}

const fixture = name => new Uint8Array(fs.readFileSync(path.join(__dirname, 'fixtures', name)));

module.exports = { PDFLib, makePdf, makePng, pageTexts, textPositions, pageInfo, pageContent, save, fixture, OUT, pdfjs };
