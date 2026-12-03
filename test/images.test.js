// Zdjęcia → PDF: nagłówki JPEG/PNG, orientacja EXIF, układ na stronie, szacowanie rozmiaru, składanie stron.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../lib/core.js');
const Ops = require('../lib/pdfops.js');
const { withExifOrientation } = require('./fixtures.js');
const { PDFLib, makePdf, makePng, pageInfo, pageTexts, pageContent, save, fixture } = require('./helpers.js');

const JPG = fixture('photo.jpg'); // 160×80, czerwony róg w lewym górnym rogu

test('imageInfo: JPEG – wymiary z SOF, orientacja z EXIF (little i big endian)', () => {
  assert.deepEqual(C.imageInfo(JPG), { mime: 'image/jpeg', w: 160, h: 80, orientation: 1 });
  for (let o = 1; o <= 8; o++) assert.equal(C.imageInfo(withExifOrientation(JPG, o)).orientation, o, 'LE ' + o);
  assert.equal(C.imageInfo(withExifOrientation(JPG, 6, true)).orientation, 6, 'BE');
  assert.equal(C.imageInfo(withExifOrientation(JPG, 6)).w, 160, 'wymiary nadal z nagłówka SOF');
});

test('imageInfo: PNG i nieobsługiwane dane', () => {
  assert.deepEqual(C.imageInfo(makePng(30, 20, () => [0, 0, 0, 255])), { mime: 'image/png', w: 30, h: 20, orientation: 1 });
  assert.equal(C.imageInfo(new TextEncoder().encode('RIFF....WEBPVP8 ')), null);
  assert.equal(C.imageInfo(new Uint8Array([0xff, 0xd8, 0xff])), null, 'ucięty JPEG');
});

test('orientedSize: 5–8 zamieniają wymiary', () => {
  assert.deepEqual(C.orientedSize(4000, 3000, 1), { w: 4000, h: 3000 });
  assert.deepEqual(C.orientedSize(4000, 3000, 3), { w: 4000, h: 3000 });
  assert.deepEqual(C.orientedSize(4000, 3000, 6), { w: 3000, h: 4000 });
  assert.deepEqual(C.orientedSize(4000, 3000, 8), { w: 3000, h: 4000 });
});

test('exifMatrix: narożniki zapisanego obrazu trafiają tam, gdzie wymaga orientacja 1–8', () => {
  const [x, y, W, H] = [10, 20, 100, 50];
  const apply = (m, u, v) => [m[0] * u + m[2] * v + m[4], m[1] * u + m[3] * v + m[5]];
  const TL = [x, y + H], TR = [x + W, y + H], BL = [x, y], BR = [x + W, y];
  // [gdzie ląduje lewy górny róg zapisanego obrazu, gdzie prawy górny]
  const expect = { 1: [TL, TR], 2: [TR, TL], 3: [BR, BL], 4: [BL, BR], 5: [TL, BL], 6: [TR, BR], 7: [BR, TR], 8: [BL, TL] };
  for (let o = 1; o <= 8; o++) {
    const m = C.exifMatrix(o, x, y, W, H);
    assert.deepEqual(apply(m, 0, 1), expect[o][0], 'orientacja ' + o + ': lewy górny róg');
    assert.deepEqual(apply(m, 1, 1), expect[o][1], 'orientacja ' + o + ': prawy górny róg');
  }
});

test('imageLayout: A4 automatycznie pionowo/poziomo, wyśrodkowane, z marginesem', () => {
  const p = C.imageLayout(3000, 4000, { page: 'a4', orient: 'auto', margin: 'none' });
  assert.deepEqual([p.pageW, p.pageH], [595.28, 841.89]);
  assert.ok(Math.abs(p.w - 595.28) < 0.01 && p.x === 0, 'pionowe zdjęcie wypełnia szerokość');
  const l = C.imageLayout(4000, 3000, { page: 'a4', orient: 'auto', margin: 'small' });
  assert.deepEqual([l.pageW, l.pageH], [841.89, 595.28], 'poziome zdjęcie → pozioma strona');
  assert.equal(l.y, 20, 'margines 20 pt');
  assert.ok(Math.abs(l.x - (841.89 - l.w) / 2) < 0.01, 'wyśrodkowane w poziomie');
  const f = C.imageLayout(4000, 3000, { page: 'a4', orient: 'portrait', margin: 'large' });
  assert.deepEqual([f.pageW, f.pageH], [595.28, 841.89], 'wymuszona orientacja pionowa');
  assert.equal(f.x, 50);
});

test('imageLayout: Letter i „dopasuj do zdjęcia”', () => {
  const l = C.imageLayout(100, 100, { page: 'letter', margin: 'none' });
  assert.deepEqual([l.pageW, l.pageH, l.w], [612, 792, 612]);
  const f = C.imageLayout(4000, 2000, { page: 'fit', margin: 'small' });
  assert.deepEqual([f.w, f.h, f.pageW, f.pageH, f.x, f.y], [841.89, 420.95, 881.89, 460.95, 20, 20]);
});

test('scaleToMax i estimateImagesSize: zmniejszanie i szacowany rozmiar PDF', () => {
  assert.deepEqual(C.scaleToMax(4000, 3000, 1600), { w: 1600, h: 1200 });
  assert.deepEqual(C.scaleToMax(800, 600, 1600), { w: 800, h: 600 }, 'nie powiększamy');
  const imgs = [{ size: 5e6, w: 4000, h: 3000 }, { size: 4e6, w: 4032, h: 3024 }];
  const orig = C.estimateImagesSize(imgs, 'original');
  const high = C.estimateImagesSize(imgs, 'high');
  const med = C.estimateImagesSize(imgs, 'medium');
  assert.ok(orig > 9e6 && orig < 9.01e6);
  assert.ok(high < orig && med < high, `${orig} > ${high} > ${med}`);
  assert.ok(med < 600e3, 'średnia: dwa zdjęcia z telefonu < 600 KB (' + med + ')');
  assert.equal(C.estimateImagesSize([{ size: 1000, w: 4000, h: 3000 }], 'medium'), 1000 + 1200 + 1500, 'nigdy więcej niż oryginał');
});

test('rasterSize i imageNames: PDF → obrazy', () => {
  assert.deepEqual(C.rasterSize(595.28, 841.89, 150), { w: 1240, h: 1753, scale: 150 / 72 });
  assert.deepEqual(C.rasterSize(595.28, 841.89, 72), { w: 595, h: 841, scale: 1 });
  const a3 = C.rasterSize(841.89, 1190.55, 300);
  assert.ok(a3.w * a3.h <= 16e6 && a3.w > 3000, 'A3 w 300 DPI ograniczone do 16 mln pikseli');
  assert.deepEqual(C.imageNames('Umowa.pdf', [1, 2, 10], 12, 'jpg'), ['Umowa-01.jpg', 'Umowa-02.jpg', 'Umowa-10.jpg']);
});

// ------------------------------------------------------------------ składanie PDF ze zdjęć
const imgSrc = (bytes, extra = {}) => Object.assign({ type: 'image', name: 'zdjecie.jpg' }, C.imageInfo(bytes), { bytes }, extra);

test('zdjęcie → PDF: poziome zdjęcie na poziomej stronie A4, JPEG bez ponownej kompresji', async () => {
  const out = await Ops.buildPdf(PDFLib, { sources: { i: imgSrc(JPG) }, pages: [{ src: 'i', index: 0 }], images: { page: 'a4', orient: 'auto', margin: 'none' } });
  save('zdjecie.pdf', out);
  assert.deepEqual((await pageInfo(out)).map(p => [p.w, p.h]), [[842, 595]]);
  assert.ok(Buffer.from(out).includes(Buffer.from(JPG.subarray(200, 400))), 'bajty JPEG skopiowane bez zmian');
  assert.match(await pageContent(out), /841\.89 0 0 420\.9[45] 0 87\.1[67] cm/);
});

test('zdjęcie z telefonu (EXIF 6) → pionowa strona i obrót w macierzy rysowania', async () => {
  const rotated = withExifOrientation(JPG, 6);
  const out = await Ops.buildPdf(PDFLib, { sources: { i: imgSrc(rotated) }, pages: [{ src: 'i', index: 0 }], images: { page: 'a4', orient: 'auto', margin: 'none' } });
  save('zdjecie-exif6.pdf', out);
  const [p] = await pageInfo(out);
  assert.deepEqual([p.w, p.h], [595, 842], 'zdjęcie 160×80 z orientacją 6 jest pionowe');
  const m = C.imageLayout(80, 160, { page: 'a4', orient: 'auto', margin: 'none' });
  const want = C.exifMatrix(6, m.x, m.y, m.w, m.h).map(v => +v.toFixed(2)).join(' ') + ' cm';
  assert.ok((await pageContent(out)).includes(want), 'macierz: ' + want);
});

test('PNG, „dopasuj do zdjęcia” i stół mieszany: PDF + zdjęcie + pusta strona', async () => {
  const png = makePng(40, 20, (x, y) => (x < 10 ? [255, 0, 0, 255] : [0, 128, 255, 128]));
  const sources = { a: { type: 'pdf', name: 'a.pdf', bytes: await makePdf(2, { label: 'A' }) }, p: imgSrc(png, { name: 'skan.png' }), j: imgSrc(JPG) };
  const pages = [{ src: 'a', index: 0 }, { src: 'p', index: 0 }, { blank: { w: 595.28, h: 841.89 } }, { src: 'j', index: 0, rot: 90 }, { src: 'j', index: 0 }, { src: 'a', index: 1 }];
  const out = await Ops.buildPdf(PDFLib, { sources, pages, images: { page: 'fit', margin: 'small' } });
  save('mieszany.pdf', out);
  const info = await pageInfo(out);
  assert.deepEqual(info.map(p => [p.w, p.h, p.rot]), [[595, 842, 0], [882, 461, 0], [595, 842, 0], [882, 461, 90], [882, 461, 0], [595, 842, 0]]);
  assert.deepEqual((await pageTexts(out))[5], 'A 2');
  const doc = await PDFLib.PDFDocument.load(out);
  const imgs = doc.context.enumerateIndirectObjects().filter(([, o]) => o.dict && String(o.dict.get(PDFLib.PDFName.of('Subtype'))) === '/Image');
  assert.equal(imgs.filter(([, o]) => String(o.dict.get(PDFLib.PDFName.of('Filter'))) === '/DCTDecode').length, 1, 'JPEG użyty dwa razy, osadzony raz');
});
