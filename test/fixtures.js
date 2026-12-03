// Generator plików testowych (DOCX, XLSX, PPTX, JPEG z EXIF) – tylko do testów, bez zewnętrznych narzędzi.
// Minimalny, ale poprawny OOXML: Word, Excel i LibreOffice otwierają te pliki.
'use strict';
const JSZip = require('jszip');

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const zip = async files => {
  const z = new JSZip();
  for (const [name, body] of Object.entries(files)) z.file(name, body);
  return z.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
};

// ------------------------------------------------------------------ DOCX
function para(text, { bold = false, size = 22, font = 'Calibri', align } = {}) {
  const rpr = `<w:rPr><w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:cs="${font}"/>${bold ? '<w:b/>' : ''}<w:sz w:val="${size}"/></w:rPr>`;
  return `<w:p>${align ? `<w:pPr><w:jc w:val="${align}"/></w:pPr>` : ''}<w:r>${rpr}<w:t xml:space="preserve">${esc(text)}</w:t></w:r></w:p>`;
}
function table(rows) {
  const border = '<w:tblBorders>' + ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
    .map(b => `<w:${b} w:val="single" w:sz="4" w:space="0" w:color="000000"/>`).join('') + '</w:tblBorders>';
  const cols = rows[0].length;
  return `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/>${border}</w:tblPr><w:tblGrid>${'<w:gridCol w:w="2000"/>'.repeat(cols)}</w:tblGrid>` +
    rows.map((r, i) => '<w:tr>' + r.map(c => `<w:tc><w:tcPr><w:tcW w:w="2000" w:type="dxa"/></w:tcPr>${para(c, { bold: i === 0 })}</w:tc>`).join('') + '</w:tr>').join('') +
    '</w:tbl>';
}

/** DOCX z nagłówkiem, akapitami z polskimi znakami (Calibri, Cambria, Arial, Times) i tabelą. */
async function makeDocx() {
  const body = [
    para('Umowa najmu – Łódź, Żółkiewskiego 7', { bold: true, size: 36, font: 'Cambria' }),
    para('Zażółć gęślą jaźń. ZAŻÓŁĆ GĘŚLĄ JAŹŃ. Cena: 1 234,56 zł (słownie: tysiąc dwieście trzydzieści cztery złote).'),
    para('Akapit w Arial: Wynajmujący oświadcza, że lokal jest wolny od wad prawnych.', { font: 'Arial' }),
    para('Akapit w Times New Roman: Najemca zobowiązuje się płacić czynsz do 10. dnia miesiąca.', { font: 'Times New Roman' }),
    table([
      ['Lp.', 'Pozycja', 'Ilość', 'Kwota'],
      ['1', 'Czynsz za grudzień', '1', '2 500,00 zł'],
      ['2', 'Opłaty (woda, prąd, śmieci)', '1', '412,35 zł'],
      ['3', 'Kaucja zwrotna', '1', '5 000,00 zł']
    ]),
    para('Podpisy stron: ………………………… ………………………', { align: 'right' })
  ].join('');
  return zip({
    '[Content_Types].xml': XML + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    '_rels/.rels': XML + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    'word/_rels/document.xml.rels': XML + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>',
    'word/document.xml': XML + `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1417" w:right="1417" w:bottom="1417" w:left="1417" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`
  });
}

// ------------------------------------------------------------------ XLSX
const colName = i => { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = (i - m - 1) / 26; } return s; };
function sheetXml(rows) {
  const data = rows.map((r, ri) => `<row r="${ri + 1}">` + r.map((v, ci) => {
    const ref = colName(ci) + (ri + 1);
    return typeof v === 'number' ? `<c r="${ref}"><v>${v}</v></c>` : `<c r="${ref}" t="inlineStr"${ri === 0 ? ' s="1"' : ''}><is><t>${esc(v)}</t></is></c>`;
  }).join('') + '</row>').join('');
  return XML + `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols><col min="1" max="1" width="28" customWidth="1"/><col min="2" max="6" width="14" customWidth="1"/></cols><sheetData>${data}</sheetData></worksheet>`;
}

/** XLSX z trzema arkuszami (budżet, lista z polskimi nazwami, długa tabela na kilka stron). */
async function makeXlsx() {
  const sheets = {
    'Budżet': [['Kategoria', 'Styczeń', 'Luty', 'Marzec', 'Razem'],
      ['Czynsz', 2500, 2500, 2500, 7500], ['Jedzenie', 1320.5, 1210.3, 1405, 3935.8], ['Paliwo', 420, 380.9, 455.15, 1256.05], ['Rozrywka – kino, książki', 150, 99.99, 210, 459.99]],
    'Osoby': [['Imię i nazwisko', 'Miasto', 'Wiek'], ['Łukasz Żółkiewski', 'Łódź', 34], ['Zofia Gęślińska', 'Gdańsk', 29], ['Michał Ćwierć', 'Kraków', 41]],
    'Długa lista': [['Lp.', 'Opis pozycji', 'Wartość']].concat(Array.from({ length: 120 }, (_, i) => [i + 1, 'Pozycja magazynowa nr ' + (i + 1) + ' – śruba M' + (4 + i % 6), Math.round((i * 7.31) % 500 * 100) / 100]))
  };
  const names = Object.keys(sheets);
  const files = {
    '[Content_Types].xml': XML + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      names.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') + '</Types>',
    '_rels/.rels': XML + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    'xl/workbook.xml': XML + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
      names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') + '</sheets></workbook>',
    'xl/_rels/workbook.xml.rels': XML + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') +
      `<Relationship Id="rId${names.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml': XML + '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf fontId="0"/><xf fontId="1" applyFont="1"/></cellXfs></styleSheet>'
  };
  names.forEach((n, i) => { files[`xl/worksheets/sheet${i + 1}.xml`] = sheetXml(sheets[n]); });
  return zip(files);
}

// ------------------------------------------------------------------ PPTX
const EMU = 12700; // 1 pt
function textShape(id, name, x, y, w, h, paras) {
  const ps = paras.map(p => `<a:p>${p.align ? `<a:pPr algn="${p.align}"/>` : ''}<a:r><a:rPr lang="pl-PL" sz="${p.size * 100}"${p.bold ? ' b="1"' : ''}>${p.color ? `<a:solidFill><a:srgbClr val="${p.color}"/></a:solidFill>` : ''}<a:latin typeface="Calibri"/></a:rPr><a:t>${esc(p.text)}</a:t></a:r></a:p>`).join('');
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${x * EMU}" y="${y * EMU}"/><a:ext cx="${w * EMU}" cy="${h * EMU}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr wrap="square"/><a:lstStyle/>${ps}</p:txBody></p:sp>`;
}
function rectShape(id, x, y, w, h, color) {
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Prostokąt ${id}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${x * EMU}" y="${y * EMU}"/><a:ext cx="${w * EMU}" cy="${h * EMU}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="${color}"/></a:solidFill></p:spPr></p:sp>`;
}
const NS_P = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';

/** PPTX z dwiema slajdami 16:9 (tytuł + lista z polskimi znakami, kolorowy pasek). */
async function makePptx() {
  const slides = [
    [rectShape(2, 0, 0, 960, 24, 'FF7A1A'), textShape(3, 'Tytuł', 60, 160, 840, 100, [{ text: 'Raport kwartalny – Łódź', size: 44, bold: true, align: 'ctr' }]),
      textShape(4, 'Podtytuł', 60, 280, 840, 60, [{ text: 'Zażółć gęślą jaźń · grudzień 2026', size: 24, color: '555555', align: 'ctr' }])],
    [textShape(2, 'Nagłówek', 50, 30, 860, 70, [{ text: 'Najważniejsze wnioski', size: 36, bold: true }]),
      textShape(3, 'Lista', 50, 120, 860, 360, [{ text: '• Sprzedaż wzrosła o 12% (głównie Śląsk i Małopolska)', size: 24 }, { text: '• Koszty logistyki spadły – nowy magazyn w Łodzi', size: 24 }, { text: '• Następny krok: ekspansja do Gdańska', size: 24 }]),
      rectShape(4, 50, 480, 200, 20, '1F77B4')]
  ];
  const files = {
    '[Content_Types].xml': XML + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>' +
      slides.map((_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join('') + '</Types>',
    '_rels/.rels': XML + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/></Relationships>',
    'ppt/presentation.xml': XML + `<p:presentation ${NS_P}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId100"/></p:sldMasterIdLst><p:sldIdLst>` +
      slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 1}"/>`).join('') + `</p:sldIdLst><p:sldSz cx="${960 * EMU}" cy="${540 * EMU}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
    'ppt/_rels/presentation.xml.rels': XML + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      slides.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${i + 1}.xml"/>`).join('') +
      '<Relationship Id="rId100" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/><Relationship Id="rId101" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/></Relationships>',
    'ppt/slideMasters/slideMaster1.xml': XML + `<p:sldMaster ${NS_P}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`,
    'ppt/slideMasters/_rels/slideMaster1.xml.rels': XML + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/></Relationships>',
    'ppt/slideLayouts/slideLayout1.xml': XML + `<p:sldLayout ${NS_P} type="blank"><p:cSld name="Pusty"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld></p:sldLayout>`,
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels': XML + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>',
    'ppt/theme/theme1.xml': XML + '<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Motyw"><a:themeElements><a:clrScheme name="O"><a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="1F1F1F"/></a:dk2><a:lt2><a:srgbClr val="EEEEEE"/></a:lt2><a:accent1><a:srgbClr val="FF7A1A"/></a:accent1><a:accent2><a:srgbClr val="1F77B4"/></a:accent2><a:accent3><a:srgbClr val="2CA02C"/></a:accent3><a:accent4><a:srgbClr val="D62728"/></a:accent4><a:accent5><a:srgbClr val="9467BD"/></a:accent5><a:accent6><a:srgbClr val="8C564B"/></a:accent6><a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme><a:fontScheme name="O"><a:majorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="O"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>'
  };
  slides.forEach((shapes, i) => {
    files[`ppt/slides/slide${i + 1}.xml`] = XML + `<p:sld ${NS_P}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${shapes.join('')}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
    files[`ppt/slides/_rels/slide${i + 1}.xml.rels`] = XML + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/></Relationships>';
  });
  return zip(files);
}

// ------------------------------------------------------------------ JPEG z EXIF
/**
 * Wstawia segment APP1/EXIF z podaną orientacją (1–8) zaraz po SOI do istniejącego pliku JPEG.
 * Little-endian („II”), jeden wpis IFD0: 0x0112 Orientation.
 */
function withExifOrientation(jpeg, orientation, bigEndian = false) {
  const tiff = Buffer.alloc(26);
  const w16 = (v, o) => bigEndian ? tiff.writeUInt16BE(v, o) : tiff.writeUInt16LE(v, o);
  const w32 = (v, o) => bigEndian ? tiff.writeUInt32BE(v, o) : tiff.writeUInt32LE(v, o);
  tiff.write(bigEndian ? 'MM' : 'II', 0, 'ascii');
  w16(42, 2); w32(8, 4);          // nagłówek TIFF, IFD0 na offsecie 8
  w16(1, 8);                       // 1 wpis
  w16(0x0112, 10); w16(3, 12); w32(1, 14); w16(orientation, 18); w16(0, 20);
  w32(0, 22);                      // brak następnego IFD
  const payload = Buffer.concat([Buffer.from('Exif\0\0', 'binary'), tiff]);
  const seg = Buffer.alloc(4);
  seg.writeUInt16BE(0xFFE1, 0); seg.writeUInt16BE(payload.length + 2, 2);
  const src = Buffer.from(jpeg);
  return new Uint8Array(Buffer.concat([src.subarray(0, 2), seg, payload, src.subarray(2)]));
}

module.exports = { makeDocx, makeXlsx, makePptx, withExifOrientation };
