# Changelog

Wszystkie istotne zmiany w tym projekcie. Format: [Keep a Changelog](https://keepachangelog.com/pl/1.1.0/), wersje: [Semantic Versioning](https://semver.org/lang/pl/).

## [1.0.0] - 2026-12-03

### Dodane
- Stół roboczy:
  - Pliki dodajesz przeciąganiem, z okna wyboru albo przez Ctrl+V.
  - Kolorowe miniatury stron są renderowane w Web Workerze (pdf.js).
  - Strony przestawiasz przeciąganiem, myszą i palcem.
  - Zaznaczanie, podgląd, cofanie i ponawianie, skróty klawiszowe.
- Operacje na stronach: łączenie, obracanie, usuwanie, duplikowanie, pusta strona, wyodrębnianie zaznaczonych.
- Dzielenie PDF: według zakresów, co N stron albo każda strona osobno. Kilka plików trafia do ZIP.
- Zdjęcia → PDF: obrót według EXIF, A4, Letter albo rozmiar zdjęcia, marginesy, jakość i zmniejszanie.
- PDF → obrazy: JPG lub PNG w 72, 150 albo 300 DPI, wszystkie strony albo zaznaczone.
- Numery stron: 6 pozycji, 3 formaty, polskie znaki, własny początek numeracji.
- Znak wodny z podglądem na żywo, na wszystkich stronach albo na zaznaczonych.
- Metadane: tytuł i autor albo usunięcie wszystkich.
- Office → PDF, szybki silnik: DOCX (docx-to-pdf-wasm), arkusze XLSX/XLSM/XLS/ODS/CSV (SheetJS), PPTX i TXT (własne renderery).
- Office → PDF, dokładny silnik LibreOffice (WebAssembly):
  - Pobierany na żądanie z unpkg (ok. 150 MB) z paskiem postępu i przyciskiem Anuluj.
  - Zapisywany w Cache Storage i działający potem offline.
  - Izolacja strony (COOP/COEP) zapewniana przez Service Workera.
- Pobieranie z własną nazwą pliku, „Pobierz zaznaczone”, udostępnianie (Web Share).
- Czytelny komunikat dla PDF-ów chronionych hasłem.
- Sekcja „Obsługiwane formaty” z listą wszystkich przyjmowanych rozszerzeń i silników konwersji.
- Interfejs po polsku i angielsku, dostępność z klawiatury i czytnika ekranu, wygodna obsługa na telefonie.
- Praca offline i instalacja na ekranie głównym (Service Worker, manifest, ikony).
- SEO:
  - Metadane OG/Twitter, og.png, dane strukturalne JSON-LD, robots.txt i sitemap.xml.
  - Sekcja „Pytania”.
  - Strony docelowe: połącz PDF, podziel PDF, Word na PDF, JPG na PDF, PDF na JPG.
- Testy: `node --test` na prawdziwych PDF-ach i dokumentach Office oraz testy w przeglądarce (Playwright), w tym pełny test dokładnej konwersji.

[1.0.0]: https://github.com/Grayekk/ownpdf/releases/tag/v1.0.0
