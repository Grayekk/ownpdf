// Numery stron, znak wodny i metadane: logika położenia i prawdziwe PDF-y (polskie znaki, obrócone strony).
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const fontkit = require('@pdf-lib/fontkit');
const C = require('../lib/core.js');
const Ops = require('../lib/pdfops.js');
const { PDFLib, makePdf, pageTexts, textPositions, save } = require('./helpers.js');

const FONTS = { regular: new Uint8Array(fs.readFileSync(path.join(__dirname, '../vendor/fonts/NotoSans-Regular.ttf'))) };
const build = (pages, sources, extra) => Ops.buildPdf(PDFLib, Object.assign({ pages, sources, fonts: FONTS, fontkit }, extra));
const all = (src, n, extra = {}) => Array.from({ length: n }, (_, i) => Object.assign({ src, index: i }, extra));
const near = (a, b, eps = 0.5) => Math.abs(a - b) < eps;

test('numberLabel: trzy formaty, PL i EN', () => {
  assert.equal(C.numberLabel('n', 3, 10), '3');
  assert.equal(C.numberLabel('n/t', 3, 10), '3 / 10');
  assert.equal(C.numberLabel('page', 3, 10), 'Strona 3 z 10');
  assert.equal(C.numberLabel('page', 3, 10, 'en'), 'Page 3 of 10');
});

test('numberPlan: strona początkowa i numer początkowy', () => {
  assert.deepEqual(C.numberPlan(3), [{ n: 1, total: 3 }, { n: 2, total: 3 }, { n: 3, total: 3 }]);
  assert.deepEqual(C.numberPlan(4, { from: 2 }), [null, { n: 1, total: 3 }, { n: 2, total: 3 }, { n: 3, total: 3 }], 'okładka bez numeru');
  assert.deepEqual(C.numberPlan(3, { from: 2, first: 5 }), [null, { n: 5, total: 6 }, { n: 6, total: 6 }]);
  assert.deepEqual(C.numberPlan(2, { from: 5 }), [null, null], 'start za końcem → brak numerów');
  assert.deepEqual(C.numberPlan(2, { from: 'x', first: '' }).map(x => x.n), [1, 2], 'błędne wartości → domyślne');
});

test('visualToUser: rogi widoczne po obrocie trafiają w odpowiednie rogi strony', () => {
  const box = { x: 10, y: 20, w: 600, h: 800 };
  // widoczny lewy dolny róg (0,0) i prawy górny róg (szerokość × wysokość po obrocie)
  assert.deepEqual(C.visualToUser(0, box, 0, 0), { x: 10, y: 20 });
  assert.deepEqual(C.visualToUser(90, box, 0, 0), { x: 610, y: 20 });
  assert.deepEqual(C.visualToUser(90, box, 800, 600), { x: 10, y: 820 });
  assert.deepEqual(C.visualToUser(180, box, 0, 0), { x: 610, y: 820 });
  assert.deepEqual(C.visualToUser(270, box, 0, 0), { x: 10, y: 820 });
  assert.deepEqual(C.visualToUser(-90, box, 800, 600), { x: 610, y: 20 }, '-90 = 270');
});

test('numberSpot i watermarkSpot: sześć pozycji, znak wodny na środku i mieszczący się na stronie', () => {
  const s = (pos) => C.numberSpot(pos, 600, 800, 40, 10);
  assert.deepEqual(s('bl'), { vx: 28, vy: 28 });
  assert.deepEqual(s('br'), { vx: 532, vy: 28 });
  assert.deepEqual(s('bc'), { vx: 280, vy: 28 });
  assert.ok(near(s('tc').vy, 800 - 28 - 7.2) && s('tc').vx === 280);
  assert.equal(C.numberSpot('zz', 600, 800, 40, 10).vx, 280, 'nieznana pozycja → dół, środek');
  const flat = C.watermarkSpot(600, 800, 200, 40, 0);
  assert.ok(near(flat.vx, 200) && near(flat.vy, 386) && flat.size === 40, 'poziomo: wyśrodkowany');
  const big = C.watermarkSpot(600, 800, 2000, 100, 45);
  // 2000 pt pod kątem 45°: 2000·cos45 + 100·sin45 ≈ 1485 pt, a mieści się 0,9 × 600 = 540 pt → skala ≈ 0,364
  assert.ok(near(big.size, 36.36, 0.05), 'zbyt długi tekst jest zmniejszany (' + big.size.toFixed(2) + ')');
  assert.equal(C.numberPlan(2, { first: 0 })[0].n, 0, 'numeracja od 0 jest dozwolona');
  const a = 45 * Math.PI / 180, w = 2000 * big.size / 100;
  const cx = big.vx + Math.cos(a) * w / 2 - Math.sin(a) * big.size * 0.35, cy = big.vy + Math.sin(a) * w / 2 + Math.cos(a) * big.size * 0.35;
  assert.ok(near(cx, 300) && near(cy, 400), 'środek napisu w środku strony');
});

test('hexToRgb i propozycja znaku wodnego', () => {
  assert.deepEqual(C.hexToRgb('#ff7a1a'), [1, 0.478, 0.102]);
  assert.deepEqual(C.hexToRgb('#000'), [0, 0, 0]);
  assert.deepEqual(C.hexToRgb('zielony'), [0.5, 0.5, 0.5]);
  assert.equal(C.watermarkSuggestion('pl', new Date(2026, 11, 3)), 'Kopia dla [odbiorca] – tylko do weryfikacji – 03.12.2026');
});

// ------------------------------------------------------------------ prawdziwe PDF-y
test('numery stron „Strona 1 z 10” po polsku, od 2. strony, mała czcionka osadzona jako podzbiór', async () => {
  const sources = { a: { type: 'pdf', name: 'a.pdf', bytes: await makePdf(4, { label: 'A' }) } };
  const out = await build(all('a', 4), sources, { numbers: { pos: 'bc', format: 'page', from: 2, first: 1, size: 11, lang: 'pl' } });
  save('numery.pdf', out);
  assert.deepEqual(await pageTexts(out), ['A 1', 'A 2 Strona 1 z 3', 'A 3 Strona 2 z 3', 'A 4 Strona 3 z 3']);
  const pos = await textPositions(out);
  const num = pos[1].items.find(i => i.str.startsWith('Strona'));
  assert.ok(num.x > 0.4 && num.x < 0.5 && num.y > 0.95, 'na dole, pośrodku (' + num.x.toFixed(2) + ', ' + num.y.toFixed(2) + ')');
  assert.ok(out.length < 40000, 'czcionka jako podzbiór: ' + out.length + ' B');
});

test('numery na obróconych stronach są w dobrym rogu (tak, jak widzi je czytelnik)', async () => {
  const sources = { a: { type: 'pdf', name: 'a.pdf', bytes: await makePdf(4, { label: 'A' }) }, r: { type: 'pdf', name: 'r.pdf', bytes: await makePdf(1, { rot: 90 }) } };
  const pages = [{ src: 'a', index: 0 }, { src: 'a', index: 1, rot: 90 }, { src: 'a', index: 2, rot: 180 }, { src: 'a', index: 3, rot: 270 }, { src: 'r', index: 0 }, { blank: { w: 842, h: 595 }, rot: 90 }];
  const out = await build(pages, sources, { numbers: { pos: 'br', format: 'n/t' } });
  save('numery-obrocone.pdf', out);
  const pos = await textPositions(out);
  pos.forEach((p, i) => {
    const n = p.items.find(it => it.str === (i + 1) + ' / 6');
    assert.ok(n, 'strona ' + (i + 1) + ' ma numer');
    assert.ok(n.x > 0.75 && n.x < 0.98 && n.y > 0.93, `strona ${i + 1}: prawy dolny róg (${n.x.toFixed(2)}, ${n.y.toFixed(2)})`);
  });
});

test('niezamknięte przekształcenie w cudzym PDF nie przesuwa numeru', async () => {
  const src = await PDFLib.PDFDocument.create();
  const pg = src.addPage([595.28, 841.89]);
  pg.pushOperators(PDFLib.concatTransformationMatrix(0.3, 0, 0, 0.3, 300, 500)); // bez q/Q – jak w niektórych skanerach
  pg.drawText('X', { x: 10, y: 10, size: 20 });
  const out = await build([{ src: 's', index: 0 }], { s: { type: 'pdf', name: 's.pdf', bytes: await src.save() } }, { numbers: { pos: 'tl', format: 'n' } });
  const n = (await textPositions(out))[0].items.find(i => i.str === '1');
  assert.ok(n.x < 0.08 && n.y < 0.06, 'numer w lewym górnym rogu (' + n.x.toFixed(2) + ', ' + n.y.toFixed(2) + ')');
});

test('znak wodny z polskimi znakami: na środku, przezroczysty, tylko na wybranych stronach', async () => {
  const sources = { a: { type: 'pdf', name: 'a.pdf', bytes: await makePdf(3, { label: 'A' }) } };
  const text = 'Kopia dla Urzędu Gminy – tylko do weryfikacji – żółć ĄĘŚ';
  const pages = all('a', 3).map((p, i) => Object.assign(p, { wm: i !== 1 }));
  const out = await build(pages, sources, { watermark: { text, angle: 45, opacity: 0.3, size: 40, color: '#c0392b', all: false } });
  save('znak-wodny.pdf', out);
  const texts = await pageTexts(out);
  assert.ok(texts[0].includes(text) && texts[2].includes(text), 'tekst z ogonkami odczytywalny (ToUnicode)');
  assert.equal(texts[1], 'A 2', 'strona 2 bez znaku wodnego');
  const doc = await PDFLib.PDFDocument.load(out);
  const gs = doc.getPages()[0].node.Resources().lookup(PDFLib.PDFName.of('ExtGState'), PDFLib.PDFDict);
  const ca = gs.values().map(v => doc.context.lookup(v, PDFLib.PDFDict).get(PDFLib.PDFName.of('ca'))).filter(Boolean);
  assert.deepEqual(ca.map(n => n.asNumber()), [0.3], 'przezroczystość 30% (ExtGState /ca)');
  const pos = (await textPositions(out))[0].items.find(i => i.str.startsWith('Kopia'));
  assert.ok(pos.x > 0.03 && pos.x < 0.35 && pos.y > 0.6 && pos.y < 0.97, 'zaczyna się w lewym dolnym obszarze i idzie ukośnie (' + pos.x.toFixed(2) + ', ' + pos.y.toFixed(2) + ')');
});

test('numery i znak wodny razem, na zdjęciu i pustej stronie, z metadanymi', async () => {
  const sources = { a: { type: 'pdf', name: 'a.pdf', bytes: await makePdf(1) } };
  const pages = [{ src: 'a', index: 0 }, { blank: { w: 595.28, h: 841.89 } }];
  const out = await build(pages, sources, {
    numbers: { pos: 'tr', format: 'page', lang: 'en' }, watermark: { text: 'POUFNE', angle: 0 },
    meta: { title: 'Umowa – załącznik nr 2', author: 'Jan Kowalski-Żurawski' }
  });
  const texts = await pageTexts(out);
  assert.ok(texts[1].includes('POUFNE') && texts[1].includes('Page 2 of 2'));
  const doc = await PDFLib.PDFDocument.load(out);
  assert.equal(doc.getTitle(), 'Umowa – załącznik nr 2');
  assert.equal(doc.getAuthor(), 'Jan Kowalski-Żurawski');
});

test('usunięcie metadanych: brak słownika Info i XMP także po numerowaniu', async () => {
  const src = await PDFLib.PDFDocument.create();
  src.setTitle('Tajny tytuł'); src.setAuthor('Ktoś'); src.addPage();
  const out = await build([{ src: 's', index: 0 }], { s: { type: 'pdf', name: 's.pdf', bytes: await src.save() } }, { numbers: { format: 'n' }, meta: { strip: true } });
  const s = Buffer.from(out).toString('latin1');
  assert.ok(!/Tajny|Ktoś|\/Producer|\/Info|\/Metadata/.test(s), 'brak śladów metadanych');
  assert.deepEqual(await pageTexts(out), ['1']);
});

test('bez czcionki TTF: polskie znaki → czytelny błąd „font”', async () => {
  const sources = { a: { type: 'pdf', name: 'a.pdf', bytes: await makePdf(1) } };
  await assert.rejects(Ops.buildPdf(PDFLib, { sources, pages: [{ src: 'a', index: 0 }], watermark: { text: 'Żółw' } }), e => e.code === 'font');
});
