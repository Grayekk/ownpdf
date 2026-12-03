// Testy czystej logiki (lib/core.js) – bez przeglądarki i bez plików.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../lib/core.js');

// ------------------------------------------------------------------ rozpoznawanie plików
test('detectKind: PDF, zdjęcia i Office po rozszerzeniu i typie MIME', () => {
  assert.deepEqual(C.detectKind('Umowa.PDF', ''), { kind: 'pdf', ext: 'pdf' });
  assert.deepEqual(C.detectKind('skan.jpeg', ''), { kind: 'image', ext: 'jpg' });
  assert.deepEqual(C.detectKind('zdjecie', 'image/webp'), { kind: 'image', ext: 'webp' });
  assert.deepEqual(C.detectKind('raport.docx', ''), { kind: 'office', ext: 'docx' });
  // każde rozszerzenie z pola wyboru pliku (accept w index.html) musi być rozpoznane
  const accept = /accept="([^"]+)"/.exec(require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'index.html'), 'utf8'))[1];
  for (const e of accept.split(',').filter(x => x.startsWith('.'))) assert.ok(C.detectKind('plik' + e, '').kind, e);
  assert.deepEqual(C.detectKind('makra.xlsm', ''), { kind: 'office', ext: 'xlsm' });
  assert.deepEqual(C.detectKind('budżet.ods', ''), { kind: 'office', ext: 'ods' });
  assert.deepEqual(C.detectKind('notatka', 'text/plain'), { kind: 'office', ext: 'txt' });
  assert.equal(C.detectKind('film.mp4', 'video/mp4').kind, null);
  assert.equal(C.detectKind('archiwum.zip', '').kind, null);
});

// ------------------------------------------------------------------ nazwy plików
test('baseName: bez ścieżki i rozszerzenia', () => {
  assert.equal(C.baseName('C:\\Dokumenty\\Umowa najmu.pdf'), 'Umowa najmu');
  assert.equal(C.baseName('a/b/skan.2026.jpg'), 'skan.2026');
  assert.equal(C.baseName('bez-rozszerzenia'), 'bez-rozszerzenia');
});

test('sanitizeFileName: usuwa znaki zabronione, zostawia polskie litery', () => {
  assert.equal(C.sanitizeFileName('Umowa: Łódź/Kraków?*'), 'Umowa- Łódź-Kraków-');
  assert.equal(C.sanitizeFileName('  ..ukryty.  '), 'ukryty');
  assert.equal(C.sanitizeFileName('CON'), '_CON');
  assert.equal(C.sanitizeFileName('a'.repeat(300)).length, 120);
  assert.equal(C.sanitizeFileName('zażółć\ngęślą'), 'zażółć-gęślą');
});

test('outputFileName: nazwa pierwszego pliku + „-ownpdf”', () => {
  assert.equal(C.outputFileName('Umowa najmu.pdf'), 'Umowa najmu-ownpdf.pdf');
  assert.equal(C.outputFileName('IMG_2041.JPG'), 'IMG_2041-ownpdf.pdf');
  assert.equal(C.outputFileName(''), 'dokument-ownpdf.pdf');
  assert.equal(C.outputFileName('???.pdf'), 'dokument-ownpdf.pdf', 'same znaki zabronione → nazwa domyślna');
});

test('ensureExt: dopisuje .pdf tylko gdy go brak', () => {
  assert.equal(C.ensureExt('wynik'), 'wynik.pdf');
  assert.equal(C.ensureExt('wynik.PDF'), 'wynik.PDF');
  assert.equal(C.ensureExt(''), 'dokument.pdf');
  assert.equal(C.ensureExt('strony', 'zip'), 'strony.zip');
});

// ------------------------------------------------------------------ kolejność i zaznaczanie
test('moveItems: przeniesienie jednej strony do przodu i do tyłu', () => {
  const a = ['A', 'B', 'C', 'D', 'E'];
  assert.deepEqual(C.moveItems(a, [3], 1), ['A', 'D', 'B', 'C', 'E']);
  assert.deepEqual(C.moveItems(a, [0], 3), ['B', 'C', 'A', 'D', 'E']);
  assert.deepEqual(C.moveItems(a, [1], 5), ['A', 'C', 'D', 'E', 'B']);
  assert.deepEqual(a, ['A', 'B', 'C', 'D', 'E'], 'oryginał bez zmian');
});

test('moveItems: kilka stron naraz zachowuje swoją kolejność', () => {
  const a = ['A', 'B', 'C', 'D', 'E', 'F'];
  assert.deepEqual(C.moveItems(a, [4, 1], 0), ['B', 'E', 'A', 'C', 'D', 'F']);
  assert.deepEqual(C.moveItems(a, [0, 2], 6), ['B', 'D', 'E', 'F', 'A', 'C']);
  assert.deepEqual(C.moveItems(a, [2, 3], 3), ['A', 'B', 'C', 'D', 'E', 'F'], 'upuszczenie w tym samym miejscu');
  assert.deepEqual(C.moveItems(a, [], 2), a);
});

test('shiftItems: Ctrl+strzałka przesuwa o jedną pozycję, na brzegu nic się nie dzieje', () => {
  const a = ['A', 'B', 'C', 'D'];
  assert.deepEqual(C.shiftItems(a, [2], -1), ['A', 'C', 'B', 'D']);
  assert.deepEqual(C.shiftItems(a, [1], 1), ['A', 'C', 'B', 'D']);
  assert.deepEqual(C.shiftItems(a, [0], -1), a);
  assert.deepEqual(C.shiftItems(a, [3], 1), a);
  assert.deepEqual(C.shiftItems(a, [0, 1], 1), ['C', 'A', 'B', 'D']);
  assert.deepEqual(C.shiftItems(['A', 'B', 'C', 'D', 'E', 'F'], [0], 3), ['B', 'C', 'D', 'A', 'E', 'F'], 'strzałka w dół o rząd (3 kolumny)');
});

test('rangeSelect: Shift+klik w obie strony', () => {
  const o = ['p1', 'p2', 'p3', 'p4', 'p5'];
  assert.deepEqual(C.rangeSelect(o, 'p2', 'p4'), ['p2', 'p3', 'p4']);
  assert.deepEqual(C.rangeSelect(o, 'p5', 'p3'), ['p3', 'p4', 'p5']);
  assert.deepEqual(C.rangeSelect(o, 'zniknął', 'p3'), ['p3']);
});

test('paritySelect: parzyste i nieparzyste liczone od 1', () => {
  const o = ['a', 'b', 'c', 'd', 'e'];
  assert.deepEqual(C.paritySelect(o, 'odd'), ['a', 'c', 'e']);
  assert.deepEqual(C.paritySelect(o, 'even'), ['b', 'd']);
});

test('addRotation i rotatedSize', () => {
  assert.equal(C.addRotation(0, 90), 90);
  assert.equal(C.addRotation(270, 90), 0);
  assert.equal(C.addRotation(0, -90), 270);
  assert.equal(C.addRotation(90, 180), 270);
  assert.equal(C.addRotation(-450, 0), 270);
  assert.deepEqual(C.rotatedSize(595, 842, 90), { w: 842, h: 595 });
  assert.deepEqual(C.rotatedSize(595, 842, 180), { w: 595, h: 842 });
});

// ------------------------------------------------------------------ zakresy i dzielenie
test('parseRanges: typowe wpisy', () => {
  assert.deepEqual(C.parseRanges('1-3, 5, 8-10', 12), { ok: true, ranges: [{ from: 1, to: 3 }, { from: 5, to: 5 }, { from: 8, to: 10 }] });
  assert.deepEqual(C.parseRanges(' 2 ', 3).ranges, [{ from: 2, to: 2 }]);
  assert.deepEqual(C.parseRanges('1 – 3;4', 5).ranges, [{ from: 1, to: 3 }, { from: 4, to: 4 }], 'półpauza i średnik');
  assert.deepEqual(C.parseRanges('1-2 4-5', 5).ranges, [{ from: 1, to: 2 }, { from: 4, to: 5 }], 'spacja jako separator');
});

test('parseRanges: „7-” do końca i „-3” od początku', () => {
  assert.deepEqual(C.parseRanges('7-', 10).ranges, [{ from: 7, to: 10 }]);
  assert.deepEqual(C.parseRanges('-3', 10).ranges, [{ from: 1, to: 3 }]);
});

test('parseRanges: błędy z kodem i fragmentem, który jest zły', () => {
  assert.deepEqual(C.parseRanges('', 5).error, { code: 'empty', token: '' });
  assert.deepEqual(C.parseRanges('1-3, abc', 5).error, { code: 'syntax', token: 'abc' });
  assert.deepEqual(C.parseRanges('1--3', 5).error, { code: 'syntax', token: '1--3' });
  assert.deepEqual(C.parseRanges('-', 5).error, { code: 'syntax', token: '-' });
  assert.deepEqual(C.parseRanges('0-2', 5).error, { code: 'zero', token: '0-2' });
  assert.deepEqual(C.parseRanges('4-9', 5).error, { code: 'range', token: '4-9' });
  assert.deepEqual(C.parseRanges('6', 5).error, { code: 'range', token: '6' });
  assert.deepEqual(C.parseRanges('5-2', 5).error, { code: 'reversed', token: '5-2' });
  assert.deepEqual(C.parseRanges('1.5', 5).error, { code: 'syntax', token: '1.5' });
});

test('splitPlan: co N stron (ostatni plik krótszy)', () => {
  assert.deepEqual(C.splitPlan('every', 7, { n: 3 }), [[0, 1, 2], [3, 4, 5], [6]]);
  assert.deepEqual(C.splitPlan('every', 4, { n: 10 }), [[0, 1, 2, 3]]);
  assert.throws(() => C.splitPlan('every', 4, { n: 0 }));
  assert.throws(() => C.splitPlan('every', 4, { n: 'x' }));
});

test('splitPlan: każda strona osobno i według zakresów', () => {
  assert.deepEqual(C.splitPlan('single', 3), [[0], [1], [2]]);
  const r = C.parseRanges('1-2, 4, 2-3', 4).ranges;
  assert.deepEqual(C.splitPlan('ranges', 4, { ranges: r }), [[0, 1], [3], [1, 2]], 'zakresy mogą się nakładać');
  assert.deepEqual(C.splitPlan('single', 0), []);
});

test('splitNames: zera wiodące, polskie litery, powtórzenia', () => {
  assert.deepEqual(C.splitNames('Umowa łódzka.pdf', [[0, 1, 2], [3]], 12), ['Umowa łódzka-01-03.pdf', 'Umowa łódzka-04.pdf']);
  assert.deepEqual(C.splitNames('x', [[0], [0]], 5), ['x-1.pdf', 'x-1(2).pdf']);
  assert.deepEqual(C.splitNames('', [[99]], 100), ['dokument-100.pdf']);
});

test('describeGroups: krótki opis planu', () => {
  assert.equal(C.describeGroups([[0, 1, 2], [3], [4, 5]]), '1–3, 4, 5–6');
  assert.equal(C.describeGroups(C.splitPlan('single', 9), 3), '1, 2, 3, …');
});

// ------------------------------------------------------------------ różne
test('formatBytes i plural po polsku i angielsku', () => {
  assert.equal(C.formatBytes(512), '512 B');
  assert.equal(C.formatBytes(1536), '1,5 KB');
  assert.equal(C.formatBytes(1536, 'en'), '1.5 KB');
  assert.equal(C.formatBytes(25 * 1024 * 1024), '25 MB');
  const f = ['strona', 'strony', 'stron'];
  assert.deepEqual([1, 2, 4, 5, 12, 22, 25, 112].map(n => C.plural(n, f)), ['strona', 'strony', 'strony', 'stron', 'stron', 'strony', 'stron', 'stron']);
  assert.equal(C.plural(1, ['page', 'pages'], 'en'), 'page');
  assert.equal(C.plural(3, ['page', 'pages'], 'en'), 'pages');
});

test('sourceColor: kolory plików się powtarzają cyklicznie', () => {
  assert.equal(C.sourceColor(0), '#ff7a1a');
  assert.equal(C.sourceColor(C.SOURCE_COLORS.length), C.sourceColor(0));
  assert.notEqual(C.sourceColor(1), C.sourceColor(0));
});
