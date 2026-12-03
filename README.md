<p align="center">
  <img src="icons/icon-192.png" width="120" alt="OwnPDF">
</p>

<h1 align="center">OwnPDF – narzędzia PDF, które nie wysyłają Twoich plików</h1>

<p align="center">
  <a href="https://grayekk.github.io/ownpdf/?lang=pl"><b>🇵🇱 Otwórz po polsku</b></a>
  &nbsp;·&nbsp;
  <a href="https://grayekk.github.io/ownpdf/?lang=en"><b>🇬🇧 Open in English</b></a>
</p>

<p align="center"><a href="#-polski">Polski</a> · <a href="#-english">English</a></p>

<!-- TODO: zrzuty ekranu – wrzuć do docs/ i odkomentuj:
<p align="center">
  <img src="docs/screenshot-desktop.png" width="720" alt="OwnPDF na komputerze">
  <img src="docs/screenshot-mobile.png" width="240" alt="OwnPDF na telefonie">
</p>
-->

---

## 🇵🇱 Polski

Darmowe narzędzia PDF i konwersja dokumentów, które działają **w 100% w Twojej przeglądarce**.
Popularne serwisy „PDF online” wysyłają umowy, skany dowodów i faktury na swoje serwery. Tutaj pliki nie opuszczają urządzenia, bo nie ma serwera, na który mogłyby trafić.

### Co potrafi

| | |
|---|---|
| **Stół roboczy** | Przeciągnij pliki albo wklej je Ctrl+V. Każdy plik ma swój kolor miniatur. Strony przestawiasz przeciąganiem (także palcem na telefonie). Możesz zaznaczać strony, oglądać je w podglądzie, cofać i ponawiać zmiany (Ctrl+Z / Ctrl+Y) i używać skrótów klawiszowych. |
| **Strony** | Łączenie plików, obracanie, usuwanie, duplikowanie, pusta strona, wyodrębnianie zaznaczonych stron. |
| **Podział** | Według zakresów (`1-3, 5, 8-10`), co N stron albo każda strona osobno. Kilka plików pobierasz jako ZIP. |
| **Zdjęcia → PDF** | JPG, PNG i WebP, także zdjęcia z telefonu: obrót według EXIF, strona A4, Letter albo dopasowana do zdjęcia, marginesy, zmniejszanie dużych zdjęć. |
| **PDF → obrazy** | JPG lub PNG w 72, 150 albo 300 DPI. Wszystkie strony albo tylko zaznaczone. |
| **Numery stron** | 6 pozycji i 3 formaty („1”, „1/10”, „Strona 1 z 10”), z polskimi znakami. Numerację możesz zacząć od dowolnej strony i liczby. |
| **Znak wodny** | Tekst, kąt, przezroczystość, kolor, rozmiar. Na wszystkich stronach albo tylko na zaznaczonych. Podgląd na żywo. |
| **Metadane** | Tytuł i autor, albo całkowite usunięcie metadanych. |
| **Office → PDF** | DOCX, XLSX/XLSM/XLS/ODS/CSV, PPTX i TXT od razu w szybkim silniku. ODT, ODP, RTF, DOC i PPT oraz trudne dokumenty obsługuje dokładny silnik LibreOffice. |
| **Pobieranie** | Własna nazwa pliku, „Pobierz zaznaczone” i udostępnianie z telefonu (Web Share). |

### Obsługiwane formaty

| Rodzaj | Rozszerzenia | Silnik |
|---|---|---|
| PDF | `.pdf` | bez konwersji (bez plików chronionych hasłem) |
| Zdjęcia i skany | `.jpg` `.jpeg` `.png` `.webp` (także wklejone Ctrl+V) | każde zdjęcie to jedna strona |
| Word | `.docx` | szybki + dokładny |
| Excel i arkusze | `.xlsx` `.xlsm` `.xls` `.ods` `.csv` | szybki + dokładny |
| PowerPoint | `.pptx` | szybki + dokładny |
| Zwykły tekst | `.txt` | szybki + dokładny |
| OpenDocument | `.odt` `.odp` | tylko dokładny |
| Starszy Word i PowerPoint, RTF | `.doc` `.ppt` `.rtf` | tylko dokładny |

Wynik pobierasz jako PDF, a strony także jako JPG lub PNG (kilka plików w ZIP).

### Prywatność

Żadne zapytanie sieciowe nie zawiera Twoich plików. Bez konta, ciasteczek, reklam i analityki.
Polityka bezpieczeństwa (CSP) pozwala stronie łączyć się tylko z nią samą i z `unpkg.com`. To jedyny wyjątek: **jednorazowe pobranie silnika LibreOffice**, czyli samego programu. Twoje dokumenty nigdy tam nie trafiają.

### Dwa silniki konwersji dokumentów

- **Szybki**, wbudowany i działający od razu:
  - DOCX: [docx-to-pdf-wasm](https://www.npmjs.com/package/docx-to-pdf-wasm) (WebAssembly, ok. 2 MB).
  - Arkusze: [SheetJS](https://sheetjs.com/) i własny skład tabel.
  - PPTX i TXT: własne renderery na pdf-lib.

  Dokument pojawia się na stole w ułamku sekundy, nawet na telefonie. Ma swoje ograniczenia: proste układy, brak wykresów i SmartArt.
  Strony z tego silnika mają etykietę **„z DOCX – szybka konwersja”**.
- **Dokładny**, czyli LibreOffice skompilowany do WebAssembly ([@matbee/libreoffice-converter](https://www.npmjs.com/package/@matbee/libreoffice-converter) 2.7.2).
  - Kliknij **„Wygląda źle? Dokładna konwersja”**.
  - Za pierwszym razem przeglądarka pobiera silnik: **ok. 150 MB** (po rozpakowaniu ok. 247 MB). Postęp widać na pasku, pobieranie można anulować.
  - Silnik zostaje w pamięci przeglądarki (Cache Storage), więc potem działa **offline**.
  - Na słabszych urządzeniach (mało RAM, telefony) strona ostrzega przed pobraniem.
  - Dokładna wersja zastępuje szybką w tym samym miejscu. Ctrl+Z ją przywraca.

### Bez internetu i na telefonie jak aplikacja

Otwórz stronę w telefonie i wybierz **Dodaj do ekranu głównego** (Safari: przycisk Udostępnij, Chrome: menu ⋮).
OwnPDF uruchomi się na pełnym ekranie, z własną ikoną, i **działa bez internetu**: Service Worker trzyma całą aplikację w pamięci.

### Uczciwie: czego OwnPDF nie robi

- **Nie otwiera PDF-ów chronionych hasłem.** Zobaczysz komunikat z wyjaśnieniem; najpierw zdejmij hasło w programie, w którym je znasz.
- **Nie kompresuje PDF-ów.** Zmniejsza tylko zdjęcia przy zamianie zdjęć na PDF.
- **Nie edytuje tekstu w PDF.**
- **Nie zamienia PDF na Worda.**

Wszystko to opisuje też sekcja „Pytania” na stronie.

---

## 🇬🇧 English

Free PDF tools and document conversion that run **100% in your browser**: your files never leave your device.

- **Workbench**: drag & drop or paste files, colour-coded thumbnails, reorder pages by dragging (touch too), selection, preview, undo/redo and keyboard shortcuts.
- **Pages**: merge, rotate, delete, duplicate, insert a blank page, extract. **Split** by ranges, every N pages or one file per page (multiple files come as a ZIP).
- **Images → PDF** (EXIF rotation, A4/Letter/fit, margins, downscaling) and **PDF → JPG/PNG** (72/150/300 DPI).
- **Page numbers**, **watermark** (live preview) and **metadata** (title, author, or strip all of them).
- **Office → PDF** with two engines:
  - A **fast** built-in one: docx-to-pdf-wasm, SheetJS, and our own PPTX/TXT renderers.
  - An **exact** one: LibreOffice in WebAssembly. It is a one-time ~150 MB download, works offline afterwards and never sees anything but your own browser.
- **Private**: no uploads, no account, cookies, ads or analytics. The only network request apart from the site itself is the optional LibreOffice engine download.
- **Accepted files**: `.pdf`, `.jpg` `.jpeg` `.png` `.webp`, `.docx`, `.xlsx` `.xlsm` `.xls` `.ods` `.csv`, `.pptx`, `.txt` (fast + exact engine) and `.odt` `.odp` `.doc` `.ppt` `.rtf` (exact engine only).
- **Offline & installable** via *Add to Home Screen*.
- **Honest limits**: OwnPDF does not open password-protected PDFs, compress PDFs, edit PDF text or convert PDF to Word.

---

## Dla programistów / For developers

Czysty HTML, CSS i JavaScript, bez frameworków i bez kroku budowania. Wystarczy dowolny serwer statyczny.
Biblioteki leżą w `vendor/` razem z licencjami. Nic z `node_modules` nie trafia na stronę.

| Plik | Co robi |
|---|---|
| `index.html`, `style.css`, `i18n.js` | strona, style, SEO, tłumaczenia PL/EN |
| `app.js` | stół roboczy, zakładki narzędzi, pobieranie, Service Worker |
| `worker.js` | miniatury (pdf.js), budowanie PDF, podział, obrazy, szybka konwersja Office – wszystko w Web Workerze |
| `lib/core.js` | czyste funkcje: zakresy stron, plan numeracji, pozycje stempli, nazwy plików |
| `lib/pdfops.js` | operacje na PDF (pdf-lib): składanie, obrót, zdjęcia → PDF, numery, znak wodny, metadane |
| `lib/office-fast.js`, `lib/xml.js` | szybki silnik Office (DOCX, arkusze, PPTX, TXT) |
| `lib/libreoffice.js` | dokładna konwersja: pobieranie silnika, Cache Storage, okno z postępem |
| `sw.js`, `manifest.webmanifest` | praca offline, izolacja COOP/COEP potrzebna LibreOffice, instalacja |
| `polacz-pdf/`, `podziel-pdf/`, … | statyczne strony docelowe (generuje `tools/landings.mjs`) |

```bash
npm install        # tylko narzędzia testowe (pdf-lib, playwright-core …)
npm test           # node --test: operacje na prawdziwych PDF-ach, obrazy, stemple, Office (wyniki w test/output/)
npm run check      # node --check wszystkich plików JS
npm run smoke      # test w przeglądarce (Chrome/Edge z systemu)
npm run smoke:lo   # dokładna konwersja LibreOffice od pobrania po offline (pobiera ~150 MB)
npm run assets     # ikony PNG i og.png z logo.svg
npm run vendor     # odtworzenie vendor/ z npm (z sumami kontrolnymi)
npm run serve      # lokalny podgląd na http://localhost:8080
```

## Licencja / License

[MIT](LICENSE) © 2026 Grayekk.

Biblioteki i czcionki w `vendor/` mają własne licencje. Ich pliki licencji są w odpowiednich podfolderach.

| Składnik | Licencja |
|---|---|
| [pdf-lib](https://github.com/Hopding/pdf-lib) 1.17.1 | MIT |
| [@pdf-lib/fontkit](https://github.com/Hopding/fontkit) 1.1.1 | MIT |
| [pdf.js](https://github.com/mozilla/pdf.js) 6.5.438 (Mozilla) | Apache-2.0 |
| [JSZip](https://github.com/Stuk/jszip) 3.10.2 | MIT (lub GPLv3 – wybrano MIT) |
| [SheetJS CE](https://sheetjs.com/) 0.20.3 | Apache-2.0 |
| [docx-to-pdf-wasm](https://www.npmjs.com/package/docx-to-pdf-wasm) 0.1.0 | MIT |
| [@matbee/libreoffice-converter](https://www.npmjs.com/package/@matbee/libreoffice-converter) 2.7.2 – nakładka w `vendor/libreoffice/`, silnik pobierany z unpkg | MPL-2.0 (LibreOffice: MPL-2.0) |
| Noto Sans | SIL OFL 1.1 |
| Carlito (tyPoland, oryginalne wydanie 2013), Caladea | SIL OFL 1.1 |
| Liberation Sans / Serif | SIL OFL 1.1 |
