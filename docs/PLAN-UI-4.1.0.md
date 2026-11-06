# PLAN-UI-4.1.0 — interfejs na zmiennych i kontrolkach klienta

Punkt wyjscia: main @ 376c4c98, wersja 4.0.28, 433 testy jednostkowe zielone.
Wersja docelowa: 4.1.0. Zakres: trzy poziomy pracy — kolory, skalowanie,
kontrolki. Bez publikacji poza GitHub.

Decyzja (2026-11-06): wariant B z analizy, drabina B0 -> B1 -> B2.
Wariant A (pelna wymiana klas ukladowych) odrzucony: nad poziomem B2
doklada wylacznie przenoszenie klas ukladu przy polowie powierzchni
(babelki, pickery, audio, menu rozmowy) zawsze wlasnej, bo klient nie ma
dla niej odpowiednikow.

## Etap 1 — kolory ze zmiennych motywu klienta

- RED: nowy tests/test_ui_kolory_natywne.py, skan zrodla index.ts:
  (a) zaden arkusz (STYLE_CSS + definicje zmiennych) nie zawiera wartosci
      hex; (b) kazda z dziewieciu zmiennych --arkszept-* zdefiniowana jako
      var(--popup-*) zgodnie z mapowaniem rol; (c) rgba() wystepuje
      dokladnie w czterech znanych miejscach (pin zakresu).
  Na starym kodzie pada od razu (9 heksow tokenow, heksy poza tokenami,
  zmienne nie z var()).
- Implementacja: ARKSZEPT_CSS_VARS przepiete wg rol:
  bg -> --popup-bg, surface -> --popup-section-bg,
  surface-2 -> --popup-control-hover-bg, text -> --popup-text,
  text-dim -> --popup-text-dim, accent -> --popup-accent,
  ok -> --popup-success, danger -> --popup-danger,
  border -> --popup-border. Heks #8a8a8a (L2669) -> var(--arkszept-text-dim).
  ORANGE_HEX zostaje (barwienie tekstu gry — dozwolone).
  Cztery rgba(0,0,0,*) zostaja jako cienie z komentarzem (ciemne scrimy
  dzialaja na obu motywach), pin w tescie.
  AVATAR_COLORS -> var(--popup-data-gold / -green / -blue / -purple)
  (kolory danych klienta, podazaja za motywem).
  ARKSZEPT_TOKENS usuniete (martwe po zmianach).
  Aktualizacja pinu palety w tests/test_ui.py w tym samym commicie.
  Aktualizacja sekcji tokenow docs/UI-v3.md i docs/UI-v2.md w tym samym
  commicie.
- Zielony: python3 -m unittest discover -s tests -t . oraz
  npx -y node@24 --test tests/*.test.mjs lokalnie; workflow Tests
  (pushowy, jednostkowy) zielony. Bez pelnej macierzy scenariuszowej
  per etap — decyzja wlasciciela 2026-11-06.
- Commit: "interfejs: kolory ze zmiennych motywu klienta"

## Etap 2 — skalowanie rozmiarow czcionka okna

- RED: nowy tests/test_skalowanie_ui.py: kazdy font-size i kazda dlugosc
  px w arkuszu STYLE_CSS opakowane w calc(<wartosc> * var(--window-font-scale, 1))
  (wyjatek: 0px). Pada na 71 sztywnych font-size i 167 dlugosciach px.
- Implementacja: czysto mechaniczne opakowanie w arkuszu; zero zmian w JS
  (zweryfikowane: brak fontSize inline i style=" w HTML). Aktualizacja
  pinow w istniejacych testach w tym samym commicie, jesli trzeba.
- Zielony: jak wyzej (bramki lokalne + workflow Tests pushowy).
- Commit: "interfejs: rozmiary skalowane czcionka okna"

## Etap 3 — przyciski na klasach natywne

- RED: test kontrolny: klasy .arkszept-btn, .arkszept-icon-btn,
  .arkszept-tool-btn i .arkszept-btn-danger nie wystepuja w zrodle; kazdy
  createElement("button") dostaje klase z rodziny popup-btn (warianty:
  --control bazowo, --solid dla glownej akcji widoku, --ghost dla cichych,
  --danger dla destrukcyjnych, --sm/--icon dla ikonowych). Pada na starym
  kodzie.
- Implementacja: podmiana klas przy budowaniu DOM; reguly CSS tych klas
  usuniete albo zredukowane z komentarzem tam, gdzie geometria nie ma
  odpowiednika natywnego; aktualizacja selektorow w test_ui.py,
  helperach E2E i auditach w tym samym commicie.
- Zielony: bramki lokalne + workflow Tests pushowy (jak kazdy etap).
  Selektory scenariuszy sa aktualizowane w tym samym commicie; walidacja
  na zywym kliencie doklada sie raz, po wszystkich etapach.
- Commit: "interfejs: przyciski na klasach natywnych"

## Etap 4 — pola tekstowe na klasy natywne

- RED: test: brak .arkszept-input w zrodle; kazde createElement("input")
  i textarea z klasa popup-input popup-input--control.
- Implementacja: podmiana klas (inputy, kompozer); reguly wlasnych pol
  wygaszone (placeholder i fokus bierze motyw); pin, ze reguly wlasne
  nie nadpisuja kolorow pol.
- Zielony: jak etap 3.
- Commit: "interfejs: pola tekstowe na klasach natywnych"

## Etap 5 — pozostale kontrolki z odpowiednikami

- Zakres do zamkniecia w trakcie: checkboxy (popup-check), ewentualne
  zakladki (dialog-tabs / dialog-tab + is-active); elementy bez
  odpowiednika (menu rozmowy, pick emoji, widok SAS, elementy audio)
  zostaja wlasne — dopisek w docs/UI-v3.md uzasadniajacy.
- Zielony + commit: zaleznie od ksztaltu (jeden lub dwa commity).

## Etap 6 — porzadki arkusza

- RED: test martwego CSS: kazdy selektor w arkuszu ma odpowiednik
  className/classList w zrodle (analogia do deadCss z innego repo).
  Pada na regulach ocalałych z poprzednich etapow bez DOM.
- Implementacja: usuniecie martwych regul i zmiennych; aktualizacja
  komentarzy w arkuszu; spojna redakcja docs/UI-v3.md (tokeny ->
  zmienne klienta, lista celowo wlasnych elementow).
- Zielony: macierz jednostkowa lokalnie.
- Commit: "interfejs: porzadki arkusza po przeniesieniu"

## Etap 7 — wydanie 4.1.0

- RED: pin wersji w tescie wersji, potem podbicie wersji w index.ts
  i plugin.json.
- python3 scripts/build_zip.py (kontrola: zaden plik zrodlowy niepusty),
  pelna macierz jednostkowa, commit ze zipem, tag v4.1.0, release przez
  REST API zgodnie z procedura repo, usuniecie tego planu w ostatnim
  commicie. Bez marketplace.
- Commit: "wydanie wersji 4.1.0"

## Lista weryfikacji po wydaniu (po stronie wlasciciela)

1. Okno na jasnym motywie klienta — cala powierzchnia, szczegolnie
   banery, pigulki, puste stany, cienie.
2. Ustawienie wlasnego rozmiaru czcionki okna (menu okna) — czy wszystko
   skaluje sie poprawnie.
3. Kolory awatarow po mapowaniu na kolory danych klienta.
4. Widok na telefonie / duzych kontrolkach.
5. Ewentualne elementy z etapu 5 na zywym kliencie.

## Ustalenia proceduralne

- Kazdy etap: test padajacy na starym kodzie, dowod RED cytowany w
  raporcie z lokalnego przebiegu (nigdy przez CI), implementacja, pelna
  bramka jednostkowa lokalnie, commit przez Git Data API z weryfikacja
  sha i drzewa, komunikat polski ASCII do 100 znakow, bez zabronionego
  slownictwa i oznaczen.
- Pelna macierz scenariuszowa (dispatch): DOKLADNIE RAZ, po ostatnim
  etapie i przed wydaniem 4.1.0 — nie per etap (decyzja wlasciciela
  2026-11-06). Przebiegi pushowe macierzy wylaczone na czas prac nad
  etapami (workflow pushowy zostaje tylko dla workflow Tests).
- Etapy ruszaja wylacznie na zgode wlasciciela; po kazdym zielonym etapie
  raport z twardymi liczbami.
- Zmiana dotyczy wylacznie tego repo; sciezka www do ewentualnej,
  osobnej decyzji.
