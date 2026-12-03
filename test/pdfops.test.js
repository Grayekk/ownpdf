// Testy operacji na prawdziwych plikach PDF (pdf-lib w Node, odczyt wyniku przez pdf.js).
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Ops = require('../lib/pdfops.js');
const { PDFLib, makePdf, pageTexts, pageInfo, save } = require('./helpers.js');

async function sources() {
  return {
    a: { type: 'pdf', name: 'a.pdf', bytes: await makePdf(3, { label: 'A' }) },
    b: { type: 'pdf', name: 'b.pdf', bytes: await makePdf(2, { label: 'B', size: [842, 595] }) }
  };
}
const pg = (src, index, rot = 0) => ({ src, index, rot });

test('łączenie: dwa pliki w jeden, w zadanej kolejności', async () => {
  const out = await Ops.buildPdf(PDFLib, { sources: await sources(), pages: [pg('a', 0), pg('a', 1), pg('a', 2), pg('b', 0), pg('b', 1)] });
  save('polaczone.pdf', out);
  assert.deepEqual(await pageTexts(out), ['A 1', 'A 2', 'A 3', 'B 1', 'B 2']);
  const info = await pageInfo(out);
  assert.deepEqual(info.map(p => [p.w, p.h]), [[595, 842], [595, 842], [595, 842], [842, 595], [842, 595]]);
});

test('zmiana kolejności i przeplatanie stron z różnych plików', async () => {
  const out = await Ops.buildPdf(PDFLib, { sources: await sources(), pages: [pg('b', 1), pg('a', 2), pg('b', 0), pg('a', 0)] });
  assert.deepEqual(await pageTexts(out), ['B 2', 'A 3', 'B 1', 'A 1']);
});

test('usuwanie: pominięte strony nie trafiają do wyniku', async () => {
  const out = await Ops.buildPdf(PDFLib, { sources: await sources(), pages: [pg('a', 0), pg('a', 2)] });
  assert.deepEqual(await pageTexts(out), ['A 1', 'A 3']);
});

test('obracanie: 90/180/270 dodawane do obrotu zapisanego w pliku', async () => {
  const s = await sources();
  s.r = { type: 'pdf', name: 'r.pdf', bytes: await makePdf(1, { label: 'R', rot: 90 }) };
  const out = await Ops.buildPdf(PDFLib, { sources: s, pages: [pg('a', 0, 90), pg('a', 1, 180), pg('a', 2, 270), pg('r', 0, 90), pg('r', 0, 270)] });
  save('obrocone.pdf', out);
  assert.deepEqual((await pageInfo(out)).map(p => p.rot), [90, 180, 270, 180, 0]);
});

test('duplikat strony to niezależna kopia (inny obrót)', async () => {
  const out = await Ops.buildPdf(PDFLib, { sources: await sources(), pages: [pg('a', 0), pg('a', 0, 90), pg('a', 0, 180)] });
  assert.deepEqual(await pageTexts(out), ['A 1', 'A 1', 'A 1']);
  assert.deepEqual((await pageInfo(out)).map(p => p.rot), [0, 90, 180]);
  const doc = await PDFLib.PDFDocument.load(out);
  const refs = doc.getPages().map(p => p.ref.toString());
  assert.equal(new Set(refs).size, 3, 'każda strona to osobny obiekt');
});

test('pusta strona: rozmiar jak sąsiednia albo A4', async () => {
  const out = await Ops.buildPdf(PDFLib, { sources: await sources(), pages: [pg('b', 0), { blank: { w: 842, h: 595 } }, { blank: { w: 595.28, h: 841.89 } }] });
  assert.deepEqual((await pageInfo(out)).map(p => [p.w, p.h]), [[842, 595], [842, 595], [595, 842]]);
  assert.deepEqual(await pageTexts(out), ['B 1', '', '']);
});

test('metadane domyślne OwnPDF, a „strip” = brak słownika Info', async () => {
  const s = await sources();
  const out = await Ops.buildPdf(PDFLib, { sources: s, pages: [pg('a', 0)] });
  const d1 = await PDFLib.PDFDocument.load(out, { updateMetadata: false });
  assert.equal(d1.getProducer(), 'OwnPDF (pdf-lib)');
  const stripped = await Ops.buildPdf(PDFLib, { sources: s, pages: [pg('a', 0)], meta: { strip: true } });
  const d2 = await PDFLib.PDFDocument.load(stripped, { updateMetadata: false });
  assert.equal(d2.getProducer(), undefined);
  assert.equal(d2.getTitle(), undefined);
  assert.ok(!Buffer.from(stripped).toString('latin1').includes('/Producer'));
});

test('plik zaszyfrowany → błąd „encrypted” z nazwą pliku', async () => {
  const doc = await PDFLib.PDFDocument.create();
  doc.addPage();
  doc.context.trailerInfo.Encrypt = doc.context.obj({ Filter: 'Standard', V: 1, R: 2 });
  const bytes = await doc.save({ useObjectStreams: false });
  await assert.rejects(Ops.buildPdf(PDFLib, { sources: { x: { type: 'pdf', name: 'tajne.pdf', bytes } }, pages: [pg('x', 0)] }),
    e => e.code === 'encrypted' && e.info === 'tajne.pdf');
});

test('błędne dane: pusta lista, zły numer strony, uszkodzony plik', async () => {
  const s = await sources();
  await assert.rejects(Ops.buildPdf(PDFLib, { sources: s, pages: [] }), e => e.code === 'empty');
  await assert.rejects(Ops.buildPdf(PDFLib, { sources: s, pages: [pg('a', 7)] }), e => e.code === 'bad-page');
  await assert.rejects(Ops.buildPdf(PDFLib, { sources: { z: { type: 'pdf', name: 'z.pdf', bytes: new TextEncoder().encode('to nie jest PDF') } }, pages: [pg('z', 0)] }), e => e.code === 'broken');
});

test('dzielenie: co 2 strony, zakresy i każda strona osobno', async () => {
  const Core = require('../lib/core.js');
  const s = await sources();
  const pages = [pg('a', 0), pg('a', 1), pg('a', 2), pg('b', 0), pg('b', 1, 90)];
  let groups = Core.splitPlan('every', 5, { n: 2 });
  let files = await Ops.splitPdf(PDFLib, { sources: s, pages, groups, names: Core.splitNames('umowa', groups, 5) });
  assert.deepEqual(files.map(f => f.name), ['umowa-1-2.pdf', 'umowa-3-4.pdf', 'umowa-5.pdf']);
  assert.deepEqual(await pageTexts(files[1].bytes), ['A 3', 'B 1']);
  assert.equal((await pageInfo(files[2].bytes))[0].rot, 90, 'obrót zachowany po podziale');
  files.forEach(f => save('podzial-' + f.name, f.bytes));

  groups = Core.splitPlan('ranges', 5, { ranges: Core.parseRanges('1-3, 5', 5).ranges });
  files = await Ops.splitPdf(PDFLib, { sources: s, pages, groups, names: Core.splitNames('x', groups, 5) });
  assert.deepEqual(await Promise.all(files.map(f => pageTexts(f.bytes))), [['A 1', 'A 2', 'A 3'], ['B 2']]);

  const seen = [];
  groups = Core.splitPlan('single', 5);
  files = await Ops.splitPdf(PDFLib, { sources: s, pages, groups, names: Core.splitNames('x', groups, 5) }, (i, n) => seen.push(i + '/' + n));
  assert.equal(files.length, 5);
  assert.deepEqual(seen, ['1/5', '2/5', '3/5', '4/5', '5/5'], 'postęp po każdym pliku');
});

test('wyodrębnianie: zaznaczone strony (w kolejności stołu) do nowego pliku', async () => {
  const s = await sources();
  const out = await Ops.buildPdf(PDFLib, { sources: s, pages: [pg('b', 1), pg('a', 1)] });
  assert.deepEqual(await pageTexts(out), ['B 2', 'A 2']);
});

test('rozmiary stron i obrót z pliku (pageSizes)', async () => {
  const bytes = await makePdf(2, { size: i => (i === 1 ? [595.28, 841.89] : [612, 792]), rot: 90 });
  const sizes = await Ops.inspect(PDFLib, bytes);
  assert.deepEqual(sizes.map(s => [Math.round(s.w), Math.round(s.h), s.rot]), [[595, 842, 90], [612, 792, 90]]);
});

test('duży plik: 250 stron łączy się w rozsądnym czasie', async () => {
  const big = await makePdf(250, { label: 'Duzy' });
  const s = { big: { type: 'pdf', name: 'big.pdf', bytes: big } };
  const pages = Array.from({ length: 250 }, (_, i) => pg('big', 249 - i));
  const t0 = Date.now();
  const out = await Ops.buildPdf(PDFLib, { sources: s, pages });
  const ms = Date.now() - t0;
  const texts = await pageTexts(out);
  assert.equal(texts.length, 250);
  assert.equal(texts[0], 'Duzy 250');
  assert.equal(texts[249], 'Duzy 1');
  assert.ok(ms < 10000, 'czas ' + ms + ' ms');
});
