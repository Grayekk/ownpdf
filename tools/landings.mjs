// Generuje lekkie strony docelowe pod wyszukiwarki (/polacz-pdf/, /word-na-pdf/ …) i sitemap.xml.
// Strony są statyczne, bez skryptów – przycisk prowadzi do aplikacji z otwartym narzędziem (?tool=…).
// Użycie: node tools/landings.mjs
import { writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { ROOT } from './serve.mjs';

const U = 'https://grayekk.github.io/ownpdf/';
const PAGES = [
  { slug: 'polacz-pdf', tool: 'merge', title: 'Połącz PDF – za darmo, bez wysyłania plików', h1: 'Połącz pliki PDF w jeden',
    desc: 'Połącz kilka plików PDF w jeden w przeglądarce. Ustal kolejność stron przeciąganiem, obróć lub usuń strony. Pliki nie opuszczają urządzenia.',
    steps: ['Dodaj pliki PDF (albo przeciągnij je na stół).', 'Przeciągnij strony lub całe pliki w potrzebnej kolejności.', 'Kliknij „Pobierz PDF” – gotowe.'] },
  { slug: 'podziel-pdf', tool: 'split', title: 'Podziel PDF – zakresy stron, co N stron', h1: 'Podziel PDF na kilka plików',
    desc: 'Podziel PDF według zakresów (np. 1-3, 5, 8-10), co N stron albo na pojedyncze strony. Wiele plików pobierzesz jako ZIP. Wszystko lokalnie w przeglądarce.',
    steps: ['Dodaj plik PDF.', 'W zakładce „Podziel” wpisz zakresy albo wybierz „co N stron”.', 'Pobierz pliki – kilka naraz trafi do ZIP.'] },
  { slug: 'word-na-pdf', tool: 'office', title: 'Word na PDF – DOCX na PDF bez wysyłania pliku', h1: 'Zamień Worda (DOCX) na PDF',
    desc: 'Zamień DOCX, XLSX, PPTX, ODT i RTF na PDF w przeglądarce. Szybki silnik działa od razu, dokładny (LibreOffice) – offline po jednorazowym pobraniu. Dokument nie opuszcza urządzenia.',
    steps: ['Dodaj dokument Word, Excel lub PowerPoint.', 'Szybka konwersja jest od razu na stole; gdy coś wygląda źle, kliknij „Dokładna konwersja”.', 'Połącz z innymi plikami lub od razu pobierz PDF.'] },
  { slug: 'jpg-na-pdf', tool: 'img2pdf', title: 'JPG na PDF – zdjęcia i skany z telefonu na PDF', h1: 'Zamień zdjęcia (JPG, PNG) na PDF',
    desc: 'Zamień zdjęcia i skany z telefonu na PDF: A4 lub Letter, marginesy, automatyczny obrót z EXIF i zmniejszanie zdjęć. Bez wysyłania plików.',
    steps: ['Dodaj zdjęcia (JPG, PNG, WebP) albo wklej je Ctrl+V.', 'W zakładce „Zdjęcia” wybierz rozmiar strony, marginesy i jakość.', 'Pobierz jeden PDF ze wszystkimi zdjęciami.'] },
  { slug: 'pdf-na-jpg', tool: 'pdf2img', title: 'PDF na JPG – strony PDF jako obrazy', h1: 'Zamień strony PDF na obrazy JPG lub PNG',
    desc: 'Zapisz strony PDF jako JPG lub PNG w 72, 150 albo 300 DPI – wszystkie lub zaznaczone, w paczce ZIP. W całości w przeglądarce.',
    steps: ['Dodaj plik PDF.', 'W zakładce „PDF → obrazy” wybierz format i rozdzielczość.', 'Pobierz obrazy – kilka naraz w ZIP.'] }
];
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

for (const p of PAGES) {
  const url = U + p.slug + '/';
  const others = PAGES.filter(x => x !== p).map(x => `<li><a href="../${x.slug}/">${esc(x.h1)}</a></li>`).join('');
  const html = `<!DOCTYPE html>
<html lang="pl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'none'; style-src 'self'; img-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">
<title>${esc(p.title)} | OwnPDF</title>
<meta name="description" content="${esc(p.desc)}">
<link rel="canonical" href="${url}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="OwnPDF">
<meta property="og:url" content="${url}">
<meta property="og:title" content="${esc(p.title)}">
<meta property="og:description" content="${esc(p.desc)}">
<meta property="og:image" content="${U}og.png">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#ff7a1a">
<meta name="color-scheme" content="light dark">
<link rel="icon" href="../logo.svg" type="image/svg+xml">
<link rel="stylesheet" href="../style.css">
</head>
<body class="landing">
<header class="wrap top"><a class="brand" href="../"><img src="../logo.svg" width="36" height="36" alt="">OwnPDF</a></header>
<main class="wrap land">
  <h1>${esc(p.h1)}</h1>
  <p class="lead">${esc(p.desc)}</p>
  <p><a class="btn primary big" href="../?tool=${p.tool}">Otwórz OwnPDF</a></p>
  <h2>Jak to zrobić</h2>
  <ol class="steps">${p.steps.map(s => `<li>${esc(s)}</li>`).join('')}</ol>
  <h2>Dlaczego tutaj</h2>
  <ul class="checks">
    <li><b>Pliki nie opuszczają urządzenia</b> – wszystko liczy Twoja przeglądarka, nie ma serwera, na który coś by trafiło.</li>
    <li><b>Bez konta, limitów i reklam</b> – żadnych znaków wodnych „wersji darmowej”.</li>
    <li><b>Działa offline</b> – sprawdź w trybie samolotowym; na telefonie dodaj do ekranu głównego.</li>
  </ul>
  <h2>Inne narzędzia</h2>
  <ul class="others">${others}</ul>
</main>
<footer><div class="wrap"><span>OwnPDF · darmowy i otwarty (MIT) · <a href="https://github.com/Grayekk/ownpdf">kod źródłowy</a></span><span><a href="../?lang=en">English version</a></span></div></footer>
</body>
</html>
`;
  await mkdir(join(ROOT, p.slug), { recursive: true });
  await writeFile(join(ROOT, p.slug, 'index.html'), html);
  console.log(p.slug + '/index.html');
}

const today = new Date().toISOString().slice(0, 10);
const urls = [U].concat(PAGES.map(p => U + p.slug + '/'));
await writeFile(join(ROOT, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map(u => `  <url><loc>${u}</loc><lastmod>${today}</lastmod></url>`).join('\n')}
</urlset>
`);
console.log('sitemap.xml');
