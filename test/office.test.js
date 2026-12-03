// Szybka konwersja Office → PDF: parser XML, DOCX (WebAssembly), XLSX/CSV (SheetJS), PPTX i TXT (własne renderery).
// Wyniki są zapisywane w test/output (office-*.pdf), żeby można je było obejrzeć.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const fontkit = require('@pdf-lib/fontkit');
const JSZip = require('jszip');
const X = require('../lib/xml.js');
const Office = require('../lib/office-fast.js');
const { makeDocx, makeXlsx, makePptx } = require('./fixtures.js');
const { PDFLib, pageTexts, textPositions, pageInfo, save } = require('./helpers.js');

const VENDOR = path.join(__dirname, '../vendor');
const XLSX = require(path.join(VENDOR, 'sheetjs/xlsx.full.min.js'));
const deps = {
  PDFLib, fontkit, JSZip, XLSX,
  loadFont: async name => new Uint8Array(fs.readFileSync(path.join(VENDOR, 'fonts', name + '.ttf'))),
  docxModule: new WebAssembly.Module(fs.readFileSync(path.join(VENDOR, 'docx-to-pdf/docx-to-pdf.wasm')))
};
const all = texts => texts.join('\n');

test('xml: encje, CDATA, komentarze, atrybuty z „>” i elementy samozamykające', () => {
  const doc = X.parse('﻿<?xml version="1.0"?><!-- c --><w:document a="1 &gt; 0" b=\'x\'><w:t xml:space="preserve">Zaż&#243;łć &amp; &#x105;</w:t><w:br/><w:t><![CDATA[<b>]]></w:t></w:document>');
  assert.equal(doc.name, 'w:document');
  assert.deepEqual(doc.attrs, { a: '1 > 0', b: 'x' });
  const ts = X.all(doc, 'w:t');
  assert.equal(X.text(ts[0]), 'Zażółć & ą');
  assert.equal(X.text(ts[1]), '<b>');
  assert.ok(X.child(doc, 'w:br') && X.kids(doc).length === 3);
  assert.equal(X.all(doc, '*:t').length, 2, 'wyszukiwanie po nazwie lokalnej');
  assert.equal(X.path(doc, 'w:t').attrs['xml:space'], 'preserve');
});

test('engineFor: szybki silnik dla DOCX/XLSX/PPTX/CSV/TXT, reszta tylko dokładna konwersja', () => {
  assert.deepEqual(['docx', 'XLSX', 'xls', 'ods', 'csv', 'pptx', 'txt'].map(Office.engineFor), ['docx', 'sheet', 'sheet', 'sheet', 'sheet', 'slides', 'text']);
  assert.deepEqual(['odt', 'odp', 'rtf', 'doc', 'ppt', 'pdf'].map(Office.engineFor), [null, null, null, null, null, null]);
  assert.equal(Office.familyFor('Calibri'), 'carlito');
  assert.equal(Office.familyFor('Cambria Math'), 'caladea');
  assert.equal(Office.familyFor('Times New Roman'), 'lserif');
  assert.equal(Office.familyFor('Arial Narrow'), 'lsans');
});

test('decodeText: UTF-8, UTF-8 z BOM, Windows-1250 (polski Notatnik/Excel)', () => {
  assert.equal(Office.decodeText(new TextEncoder().encode('﻿Żółw')), 'Żółw');
  assert.equal(Office.decodeText(new Uint8Array([0xaf, 0xf3, 0xb3, 0x77, 0x20, 0xb9, 0xea])), 'Żółw ąę', 'cp1250');
  assert.equal(Office.decodeText(new Uint8Array([0xff, 0xfe, 0x7b, 0x01, 0x42, 0x01])), 'Żł', 'UTF-16LE');
});

test('wrap i fit: łamanie po słowach, długie słowa, przycinanie z „…”', async () => {
  const doc = await PDFLib.PDFDocument.create();
  const f = await doc.embedFont(PDFLib.StandardFonts.Helvetica);
  const lines = Office.wrap('Ala ma kota a kot ma Ale\n\nkoniec', f, 10, 60);
  assert.ok(lines.length >= 4 && lines.every(l => f.widthOfTextAtSize(l, 10) <= 60), lines.join('|'));
  assert.ok(lines.includes(''), 'pusta linia zachowana');
  const long = Office.wrap('x'.repeat(100), f, 10, 50);
  assert.ok(long.length > 1 && long.join('') === 'x'.repeat(100));
  const s = Office.fit('Bardzo dlugi opis pozycji', f, 10, 60); // Helvetica (WinAnsi) – bez polskich liter
  assert.ok(s.endsWith('…') && f.widthOfTextAtSize(s, 10) <= 60, s);
  assert.equal(Office.fit('krótki', f, 10, 100), 'krótki');
});

test('DOCX → PDF (WebAssembly): akapity z polskimi znakami, tabela, rozmiar A4', async () => {
  const t0 = Date.now();
  const res = await Office.convert(deps, 'docx', await makeDocx());
  save('office-docx.pdf', res.bytes);
  assert.equal(res.engine, 'docx');
  const info = await pageInfo(res.bytes);
  assert.ok(info.length >= 1 && info[0].w === 595 && info[0].h === 842, JSON.stringify(info[0]));
  const text = all(await pageTexts(res.bytes));
  for (const s of ['Umowa najmu', 'Łódź', 'Zażółć gęślą jaźń', 'ZAŻÓŁĆ GĘŚLĄ JAŹŃ', 'Czynsz za grudzień', '412,35 zł', 'Kaucja zwrotna'])
    assert.ok(text.includes(s), 'brak „' + s + '” w: ' + text.slice(0, 300));
  assert.ok(Date.now() - t0 < 5000, 'szybko: ' + (Date.now() - t0) + ' ms');
});

test('DOCX uszkodzony → czytelny błąd, a następny plik nadal się konwertuje', async () => {
  await assert.rejects(Office.convert(deps, 'docx', new Uint8Array([80, 75, 3, 4, 1, 2, 3])), e => e.code === 'convert');
  const ok = await Office.convert(deps, 'docx', await makeDocx());
  assert.ok(ok.bytes.length > 1000);
});

test('XLSX → PDF: wszystkie arkusze, polskie nazwy, długa lista na kilku stronach z powtórzonym nagłówkiem', async () => {
  const res = await Office.convert(deps, 'xlsx', await makeXlsx());
  save('office-xlsx.pdf', res.bytes);
  assert.equal(res.engine, 'sheet');
  const texts = await pageTexts(res.bytes);
  assert.ok(texts.length >= 4, 'stron: ' + texts.length);
  assert.ok(texts[0].startsWith('Budżet') && texts[0].includes('Rozrywka – kino, książki') && texts[0].includes('7500'), texts[0]);
  assert.ok(texts[1].includes('Łukasz Żółkiewski') && texts[1].includes('Łódź'), texts[1]);
  const listPages = texts.filter(s => s.startsWith('Długa lista'));
  assert.ok(listPages.length >= 2, 'długa lista na ' + listPages.length + ' stronach');
  assert.ok(listPages.every(s => s.includes('Lp. Opis pozycji Wartość')), 'nagłówek tabeli na każdej stronie');
  assert.ok(all(texts).includes('Pozycja magazynowa nr 120'), 'ostatni wiersz');
  assert.ok(texts[0].includes('1320,5') && texts[0].includes('99,99'), 'przecinek dziesiętny jak w polskim Excelu');
  // liczby wyrównane do prawej: „7500” zaczyna się dalej w prawo niż „Czynsz” w tej samej tabeli
  const pos = (await textPositions(res.bytes))[0].items;
  const czynsz = pos.find(i => i.str === 'Czynsz'), sum = pos.find(i => i.str === '7500');
  assert.ok(czynsz && sum && sum.x > czynsz.x + 0.3, 'kolumna „Razem” po prawej');
});

test('CSV w Windows-1250 i szeroki arkusz → strona pozioma', async () => {
  const csv = 'Imię;Miasto\r\nŻaneta;Łódź\r\n';
  const bytes = Uint8Array.from(csv, ch => ({ 'Ż': 0xaf, 'ę': 0xea, 'ó': 0xf3, 'ł': 0xb3, 'Ł': 0xa3, 'ź': 0x9f }[ch] || ch.charCodeAt(0)));
  const res = await Office.convert(deps, 'csv', bytes);
  assert.match((await pageTexts(res.bytes))[0], /Imię Miasto Żaneta Łódź/);
  const wide = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wide, XLSX.utils.aoa_to_sheet([Array.from({ length: 14 }, (_, i) => 'Kolumna numer ' + (i + 1)), Array.from({ length: 14 }, (_, i) => i * 1000)]), 'Szeroki');
  const out = await Office.convert(deps, 'xlsx', new Uint8Array(XLSX.write(wide, { type: 'array', bookType: 'xlsx' })));
  save('office-szeroki.pdf', out.bytes);
  const info = await pageInfo(out.bytes);
  assert.ok(info[0].w > info[0].h, 'poziomo');
  assert.ok(all(await pageTexts(out.bytes)).includes('Kolumna numer 14'), 'ostatnia kolumna jest w PDF');
});

test('PPTX → PDF: slajdy 16:9, tytuł wyśrodkowany, lista, kolorowe kształty', async () => {
  const res = await Office.convert(deps, 'pptx', await makePptx());
  save('office-pptx.pdf', res.bytes);
  assert.equal(res.engine, 'slides');
  assert.deepEqual((await pageInfo(res.bytes)).map(p => [p.w, p.h]), [[960, 540], [960, 540]]);
  const texts = await pageTexts(res.bytes);
  assert.ok(texts[0].includes('Raport kwartalny – Łódź') && texts[0].includes('Zażółć gęślą jaźń · grudzień 2026'), texts[0]);
  assert.ok(texts[1].includes('Najważniejsze wnioski') && texts[1].includes('Koszty logistyki spadły – nowy magazyn w Łodzi'), texts[1]);
  const pos = await textPositions(res.bytes);
  const title = pos[0].items.find(i => i.str.startsWith('Raport'));
  // pole tytułu: 160–260 pt z 540 (0,30–0,48 wysokości), tekst wyśrodkowany w poziomie i w pionie
  assert.ok(title.x > 0.2 && title.x < 0.45 && title.y > 0.33 && title.y < 0.45, `tytuł na środku pola (${title.x.toFixed(2)}, ${title.y.toFixed(2)})`);
  const head = pos[1].items.find(i => i.str.startsWith('Najważniejsze'));
  assert.ok(head.x < 0.1 && head.y < 0.2, 'nagłówek u góry po lewej');
  const s = Buffer.from(res.bytes).toString('latin1');
  assert.ok(!/slides-shape-error/.test(res.warnings.join()), res.warnings.join());
  assert.ok(s.length < 200000, 'czcionki jako podzbiór: ' + s.length);
});

test('TXT → PDF: polskie znaki i podział na strony', async () => {
  const txt = 'Notatka – Łódź\n' + Array.from({ length: 120 }, (_, i) => 'Linia ' + (i + 1) + ': zażółć gęślą jaźń').join('\n');
  const res = await Office.convert(deps, 'txt', new TextEncoder().encode(txt));
  save('office-txt.pdf', res.bytes);
  const texts = await pageTexts(res.bytes);
  assert.ok(texts.length === 3, 'stron: ' + texts.length);
  assert.ok(texts[0].startsWith('Notatka – Łódź') && texts[2].includes('Linia 120: zażółć gęślą jaźń'));
});

test('formaty bez szybkiego silnika → błąd „no-fast” (zaproponujemy dokładną konwersję)', async () => {
  await assert.rejects(Office.convert(deps, 'odt', new Uint8Array(10)), e => e.code === 'no-fast');
});
