# ArkSzept

E2E szyfrowany komunikator dla gry Arkadia MUD.

ArkSzept szyfruje całą komunikację między sparowanymi graczami end-to-end:
klucze sesji ustalają się automatycznie przy parowaniu (X25519 + HKDF-SHA256,
wiadomości w AES-256-GCM), bez haseł do przepisywania. Serwer gry widzi
wyłącznie zaszyfrowane ramki — treści nie zna nikt poza rozmówcami. Dla
pewności porównaj z rozmówcą kod bezpieczeństwa (4×4 cyfry) poza grą.

> E2E szyfrowany komunikator: teksty, obrazki i wiadomości głosowe między sparowanymi graczami. Serwer gry widzi wyłącznie zaszyfrowane ramki (alias /arkszept).

## Moduły

- **ToS** (Text over Szept) — teksty, emoji-reakcje, wiadomości czasowe;
  możliwość wysyłania do więcej niż jednej osoby na raz; nośnikiem jest
  szept lub telepatia. W treści możesz używać dowolnych znaków — polskich
  liter, emoji, innych alfabetów. Do gry i tak trafia wyłącznie zaszyfrowany
  zapis ASCII, więc ograniczenia gry nie dotyczą treści ArkSzeptu.
- **IoS** (Image over Szept) — obrazy w kolorze lub odcieniach szarości;
  wysyłka tylko do jednej osoby w danym momencie; nośnikiem jest szept lub telepatia
- **VoS** (Voice over Szept) — nagrania z mikrofonu lub pliki dźwiękowe;
  możliwość wysyłania do więcej niż jednej osoby na raz; nośnikiem jest
  szept lub telepatia (w przypadku telepatii tylko do jednej osoby
  w danym momencie)

Domyślnym nośnikiem jest szept. Telepatię wybiera się ręcznie i świadomie
dla danej rozmowy/kontaktu; odbiór działa zawsze, niezależnie od wybranego
nośnika. Telepatia jako nośnik opcjonalny ma „mniejszą pojemność” niż szept,
więc przesłane obrazki lub dźwięk muszą być mniejsze/krótsze.

Moduły protokołu (wire, ios, vos, webm, emoji, storage, character_context,
kodeki WASM i adapter audio) są wydzielone do biblioteki
[arkszept-js](https://github.com/Isithunzi000/arkszept-js).

Wiadomości czasowe (znikają po zadanym czasie): ToS i IoS.

**Multicast** — jedna wiadomość do kilku graczy naraz: cała drużyna,
wszyscy na lokacji albo wybrane osoby. Każdy odbiorca musi być kontaktem
i musi być sparowany. Działa dla tekstu i głosu.

## Możliwości IoS

- wejście AVIF/WebP/JPEG/PNG; przed wysłaniem obraz zawsze jest
  rekompresowany (AVIF albo WebP — dobór automatyczny)
- do 1024×1024 px, do 6 linii szeptu na obraz (~14 KB)
- 2 minuty przerwy między obrazami (ochrona antyspam)
- przełącznik kolor / odcienie szarości przy wysyłce i podglądzie

## Możliwości VoS

- nagrywanie z mikrofonu: do 30 s (solo), do 10 s (multicast)
- dołączanie plików: MP3/WAV/OGG/FLAC/M4A i inne formaty obsługiwane
  przez wtyczkę; plik dłuższy niż limit jest przycinany
  (solo do ok. 8,7 s) i wysyłany najlepszą jakością, jaką pozwala
  jego długość (cztery stopnie Opus 24k/12k/8k/6k, potem Codec2)
- nagrania z mikrofonu i pliki są kodowane z ustawieniami dobranymi
  do źródła
- odsłuch przed wysłaniem
- kodeki Opus i Codec2 dobierane automatycznie do długości i liczby odbiorców
- telepatia: głos tylko 1:1 — do ok. 5,4 s w jakości komunikatorowej;
  dłuższe nagranie: maksymalnie 15,5 s (przez telepatię przechodzi
  mniej linii niż przez szept)

## Użycie w skrócie

- Okno: alias `/arkszept`.
- Kontakt: imię + dopełniacz + celownik (odmiana imienia jest istotna
  dla poprawnych komend szeptu i telepatii; odmianę poprawisz później
  bez utraty parowania).
- **Sparuj** → rozmówca klika **Akceptuj** → porównajcie kod bezpieczeństwa
  poza grą i kliknijcie **Zweryfikuj**.
- Klient nie ma znaczenia — może być oficjalny WWW, Dargoth lub Mudlet.
  Każdy gracz może używać dowolnego z tych klientów.

## Instalacja

### Z paczki ZIP

1. Pobierz [arkszept.zip](https://github.com/Isithunzi000/arkadia-dargoth-arkszept/releases/latest/download/arkszept.zip)
2. W kliencie: menu → **Wtyczki** → **Dodaj plugin** → **Importuj ZIP**
   → wskaż pobrany plik (edytor pluginów nie jest potrzebny).
3. Zrestartuj klienta — plugin ładuje się automatycznie.

### Z adresu URL

1. W kliencie: menu → **Wtyczki** → **Dodaj plugin** → **Z adresu URL**
   → wklej: [https://isithunzi000.github.io/arkadia-dargoth-arkszept/arkszept.js](https://isithunzi000.github.io/arkadia-dargoth-arkszept/arkszept.js)
2. Zrestartuj klienta.

## Komendy

- `/arkszept` — otwiera okno wtyczki, a gdy okno jest otwarte, zamyka je.
- Okno można też otworzyć wpisem w menu klienta lub klawiszem na dolnym pasku.

## Aktualizacja

- Zainstalowano z **adresu URL** — aktualizacja automatyczna: klient
  pobiera aktualny kod przy każdym uruchomieniu.
- Zainstalowano z **ZIP-a** — aktualizacja ręczna, import nie nadpisuje
  starej wersji:
  1. **Wtyczki** → zakładka **Zainstalowane** → usuń starą wersję.
  2. **Dodaj plugin** → **Importuj ZIP** z nowej paczki.

## Wymagania

- Klient Dargoth z obsługą pluginów JavaScript i WebAssembly.
- Gra [Arkadia MUD](https://arkadia.rpg.pl/) (arkadia.rpg.pl).

## Licencje

ArkSzept: **AGPL-3.0** (plik `LICENSE`). W skład wchodzą m.in. Codec2 (LGPL-2.1),
libopus (BSD-3-Clause), enkoder AVIF — libavif (BSD-2-Clause) i @jsquash
(Apache-2.0) oraz glue Emscripten (MIT). Pełna lista komponentów i pełne teksty
licencji: `THIRD-PARTY-NOTICES.md`.
