# ArkSzept — UI v3 (specyfikacja realizacyjna)

**Data:** 2026-09-20 · **Status:** zatwierdzone przez właściciela (decyzje
z sesji projektowej 2026-09-20, „wszystko wedle rekomendacji") ·
**Powiązane:** `UI-v2.md` (tokeny, ikony, zachowania zachowane),
`ARKSZEPT-v1.md` v1.4 (protokół, nośniki, limity), WIRE-v2 §17.

Założenia nadrzędne: standard współczesnych komunikatorów desktopowych
(lista rozmów + rozmowa), zero konfiguracji od użytkownika, stan zawsze
widoczny bez otwierania menu, każda akcja ma świadomy klik. Dokument
normatywny — odchylenia tylko po decyzji właściciela.

---

## 1. Ograniczenia klienta (zweryfikowane na kodzie Dargoth, 2026-09-20)

- Popup pluginu: szerokość początkowa = 50% viewportu, clamp
  **350–700 px**; **brak resize przez użytkownika**; draggable +
  dokowanie; pełny nowoczesny CSS (flex, sticky, zmienne).
- Skład drużyny dostępny z `api.team.getMembers()` / `getLeader()`;
  obecność na lokacji z menedżera obiektów klienta.
- Wniosek: **auto-dobór layoutu jest obowiązkowy** (pkt. 2), tryb
  jednopanelowy jest wariantem domyślnym na wąskich oknach.

## 2. Layout z auto-doborem (normatywny)

Plugin obserwuje faktyczną szerokość popupu na żywo (ResizeObserver na
korzeniu `.arkszept-root`) i przełącza layout dynamicznie, także w
trakcie zmiany rozmiaru okna przeglądarki:

```
szerokość wewnętrzna ≥ 640 px → DWA PANELE (lista | rozmowa)
szerokość wewnętrzna < 640 px → JEDEN PANEL: Lista ⇄ Rozmowa
```

```
┌──────────────┬──────────────────────────────────┐
│ LISTA        │ NAGŁÓWEK: (A) Ala [Szept ▾] 🛡 ⋮ │
│ KONTAKTÓW    ├──────────────────────────────────┤
│              │ BANER (warunkowy)                │
│ 🔍 szukaj    ├──────────────────────────────────┤
│              │                                  │
│ (A) Ala    ② │ HISTORIA DYMKÓW                  │
│ (B) Bob      │ (multicast: status per odbiorca) │
│ (C) Cel    ① │                                  │
│              ├──────────────────────────────────┤
│ [+ Dodaj]    │ KOMPOZER                         │
│ [⚙]          │ 🎤 🖼 ⏱ │ textarea │ [Wyślij]    │
└──────────────┴──────────────────────────────────┘
```

Stan „który panel widzę" w trybie jednopanelowym trzymany w RAM per
okno; otwarcie okna = lista, gdy są nieprzeczytane → rozmowa z
nieprzeczytanymi, inaczej ostatnia aktywna rozmowa.

## 3. Lista kontaktów (panel 1)

Wiersz kontaktu:

```
[(A)] Ala          [🧠][🛡] ②
      ostatnia wiadomość, dim, 1 linia…
```

- **Awatar:** kółko z inicjałem; kolor deterministyczny z hasha imienia
  (paleta pochodna tokenów; ta sama osoba = zawsze ten sam kolor).
- **Badge nieprzeczytanych:** liczba w kółku `arkszept-accent`;
  zastępuje gwiazdkę `*` z v2 (gwiazdka wygaszona).
- **Mini-ikony stanu** (dim; zawsze ikona + tooltip, nigdy sam kolor):
  tarcza (sparowany; zielona gdy zweryfikowany), 🧠 gdy nośnik kontaktu
  = telepatia, ⏱ gdy TTL włączone.
- **Podgląd ostatniej wiadomości:** dim, jedna linia z ellipsis;
  wiadomość nieodszyfrowywalna (brak kluczy po restarcie) → „• • •".
- **Sortowanie:** ostatnia aktywność na górze; bez rozdzielania na
  sekcje sparowani/niesparowani.
- **Wyszukiwarka** na górze panelu: filtr live po imieniu (bez
  rozróżniania wielkości liter).
- **Dół panelu:** [+ Dodaj kontakt] (zawsze widoczny, poza menu) i
  [⚙ Ustawienia]. W3b: ⚙ działa jak toggle — ponowny klik zamyka
  otwarte ustawienia.

## 4. Nagłówek rozmowy

`[(A)] Imię  [chip nośnika] [chip TTL] [🛡] [⋮]`

- **Chip nośnika** — pigułka „Szept ▾" / „Telepatia ▾", widoczna gdy
  wybrany kontakt; klik rozwija przełącznik Szept/Telepatia. Zastępuje
  pozycję „Nośnik: …" w menu ⋮ z v2. W3a: master toggle usunięty —
  „Telepatia" zawsze wybieralna; nośnik sesyjny (reload → szept).
- **Chip TTL** — widoczny tylko gdy TTL włączone; klik = widok presetów
  (jak v2).
- **Tarcza stanu** — 4 stany bez zmian (UI-v2 pkt. 3), klik → SAS.
- **Menu ⋮** — wyłącznie akcje rozmowy: Zweryfikuj, Wyczyść rozmowę,
  Edytuj kontakt, Usuń kontakt, Usuń parowanie, Usuń parowanie lokalnie
  (czerwone, na dole), Pomoc. **Usuń parowanie** wysyła UNPAIR i kasuje
  klucze dopiero po pomyślnej wysyłce; przy błędzie klucze zostają bez
  zmian. **Usuń parowanie lokalnie** kasuje je wyłącznie lokalnie, bez
  komendy. Pozycje „Dodaj kontakt" i „Sparuj" znikają z menu (patrz
  pkt. 3 i 5). W3b: bez aktywnego kontaktu menu było martwe — przycisk
  zamienia się wtedy w bezpośrednią Pomoc (ikona „?"), z kontaktem
  wraca ⋮.

## 5. Banery (warunkowe, pełna szerokość, pod nagłówkiem)

- **Desync** — bez zmian (amber + „Napraw szyfrowanie").
- **Oferta parowania / SAS do sprawdzenia** — baner oferty w wariancie
  aktywnym ma dwa CTA: [Akceptuj] [Odrzuć] (fala B6, 2026-10-07).
  Odrzuć kasuje ofertę lokalnie i wysyła PAIR_REJECT — nadawca traci
  oczekującą ofertę (print w oknie gry po obu stronach, teksty
  neutralne płciowo). SAS bez zmian.
- **Niesparowany z niepustą historią (NOWY):** amber,
  „⚠ Rozmowa niesparowana" + przycisk [Sparuj]. Uzasadnienie: stan
  bezpieczeństwa nie może wymagać otwarcia menu; ta sama rodzina
  „stan wymagający akcji = baner + przycisk" co desync. Pusta historia
  zostaje z dużym CTA onboardingowym (bez zmian).

## 6. Historia

Dymki, TTL countdown, „nowe poniżej" i zwijanie duplikatów zostają bez
zmian. Meta-wiersz pokazuje lokalny wynik świadomej operacji, nie stan
odbiorcy:

- wszystkie linie przekazane = `wyslano` (UI: „wysłano");
- co najmniej jedna linia przekazana i co najmniej jedna nieprzekazana =
  `wyslano-czesciowo` (UI: „wysłano częściowo");
- zero skutecznie przekazanych linii = `nie-wyslano` (UI: „nie wysłano").

Po błędzie wysyłka zatrzymuje się przed kolejną linią; nie ma
automatycznego ponowienia, a szkic pozostaje dostępny do nowej,
świadomej operacji. `pending` oznacza wyłącznie trwającą operację
lokalną. Brak echa nie jest błędem i nie zmienia wyniku. Echo służy
wyłącznie do technicznej korelacji notki. ACK i potwierdzenia odbioru nie
występują; nie ma automatycznych odpowiedzi ani wysyłek w tle.

Dymek multicast ma zwijany wynik per noga. Każda noga ma niezależny
transport, wynik i TTL; błąd jednej nie wycofuje pozostałych. Mieszane
wyniki nóg dają `wyslano-czesciowo`, wszystkie `wyslano` dają `wyslano`,
a wszystkie `nie-wyslano` dają `nie-wyslano`.

TTL nadawcy startuje po pełnym, pomyślnym wysłaniu, a TTL odbiorcy po poprawnym złożeniu i odszyfrowaniu.
Częściowa wysyłka nie startuje TTL jako pełny sukces. Wygaśnięcie jest
lokalne, bez synchronizacji TTL i bez komunikatu do rozmówcy. Odsłonięcie
odbiorcy po odszyfrowaniu uruchamia jego lokalne odliczanie; nadawca
widzi własną kopię do lokalnego wygaśnięcia.

## 7. Kompozer (przebudowa stopki)

```
┌────────────────────────────────────────────┐
│ 🎤  🖼  ⏱ │ textarea (autogrow) │ [Wyślij] │
│           │ linie: 1/2 · Odbiorcy: Ala ▾   │
└────────────────────────────────────────────┘
```

- **Toolbar ikon po lewej:** 🎤 VoS, 📄 głosówka z pliku, 🖼 IoS, 😊 emoji
  — same ikony, cel dotyku ≥ 32 px, tooltip z nazwą. W3c: ⏱ TTL
  przeniesiony z toolbarza między pole tekstowe a [Wyślij]; tooltippy
  czytelne („Wiadomość głosowa — nagrywanie", „Wiadomość głosowa
  z pliku", „Wyślij obraz").
- **Disabled z powodem zamiast ukrywania** (normatywne): np. 🖼 przy
  nośniku telepatia wyszarzone, tooltip „Obrazy tylko szeptem —
  rozmówca musi być na lokacji"; 🎤 przy braku caps bit0: „Rozmówca ma
  starszą wersję — sparujcie ponownie po aktualizacji".
- **Cooldown IoS:** odliczanie na ikonie 🖼 („1:47").
- **Stan aktywny** (TTL on, nagrywanie trwa): ikona w `arkszept-accent`;
  nagrywanie dodatkowo: czerwona kropka + czas przy textarei.
- **Checkbox „Szyfruj szepty"** zostaje przy kompozerze (akcja rozmowy,
  per kontakt, RAM-only, domyślnie ON — semantyka bez zmian).
- **Master toggle Telepatia** jest usunięty całkowicie; nośnik wybiera
  się wyłącznie chipem w nagłówku (pkt. 4), nie w Ustawieniach.
- **[Wyślij]** zostaje pełnoprawnym przyciskiem tekstowym po prawej
  (akcja główna — nie sama ikona).
- Enter wysyła, Shift+Enter nowa linia — bez zmian.

### 7.1. Licznik linii telepatii

Przy nośniku telepatia pod textareą: „linie: 1/2" (dim) → przy 2/2
amber → przy przekroczeniu czerwony + [Wyślij] disabled z tooltipem
„Za długie na telepatię — skróć albo przełącz nośnik na szept".

- Licznik = **estymata arytmetyczna** na żywo (rozmiar plaintextu +
  stały narzut ramki + padding kubełkowy — deterministyczny; dokładność
  potwierdzana na wektorach w fali U2). NIGDY przez wywołanie seal()
  (konsumuje licznik sesji).
- **Twarda walidacja na opancerzonych ramkach przy wysyłce** (F4)
  zostaje ostatecznym strażnikiem — licznik jest prewencją, walidacja
  jest gwarancją.
- Przy nośniku szept licznika nie ma (brak limitu).

### 7.2. Wiersz „Odbiorcy:" (multicast; W3c: było „Do:")

Domyślnie bieżący kontakt. Klik rozwija picker:

```
┌ Odbiorcy ─────────────────────────────────┐
│ ○ Bieżący kontakt (Ala)                   │
│ ○ Wybrani:                                │
│   ☑ Ala   ☐ Bob   ☑ Cel   ☐ Daga          │
│   [ ⚑ Cała drużyna ] [ ⌂ Wszyscy na lokacji ] │
│   wybrano: 2 — sparowani i dostępni       │
└───────────────────────────────────────────┘
```

- Checklista = wszystkie sparowane kontakty; niesparowane wyszarzone
  z tooltipem „Sparuj najpierw".
- **[⚑ Cała drużyna]:** jeden klik zaznacza sparowane kontakty będące
  w aktualnej drużynie (`api.team.getMembers()`).
- **[⌂ Wszyscy na lokacji]:** jeden klik zaznacza sparowane kontakty
  obecne na lokacji (menedżer obiektów klienta).
- Klawisze auto-zaznaczają, NIGDY nie wysyłają — użytkownik widzi
  zaznaczenie, może odhaczyć osoby, wysyłka zawsze świadomym [Wyślij].
- Pomijani (niesparowany / brak caps / offline przy wysyłce) wypisani
  w statusie z powodem (jak w specu VoS 16.6 pkt 5).
- Multicast wyłącznie szeptem (ARKSZEPT-v1 v1.4): przy nośniku telepatia
  picker pokazuje tylko „Bieżący kontakt" z notką „Telepatia jest 1:1".
- Wybór N > 1 → chipy odbiorców przy kompozerze: „Ala, Bob +2".

## 8. Widoki modalne (podmiana historii, wzorzec SAS z v2)

- **Podgląd głosówki (VoS):** odtwarzacz dekodowanego bitstreamu,
  caption, jakość („dobra radiowa"), lista odbiorców, [Wyślij][Anuluj].
- **Podgląd obrazu (IoS):** obraz po kompresji (dokładnie ten, który
  zobaczy odbiorca), caption, „3 linie, ~2 s", [Wyślij][Anuluj].
- **Ustawienia (⚙):** autoplay głosówek (domyślnie ON), bind
  nagrywania. W3a: master Telepatia usunięty (nośnik per kontakt,
  sesyjny). W3d: notka licencyjna usunięta z ustawień (plik notatek
  w repo wystarczy). W3c: ⚙ działa jak toggle.
- **W3e (3.5.13):** lista kontaktów z pigułkami zamiast tarczy: „telepatia"
  (status, tylko sparowani, nieklikalna), „sparuj" (klikalna, tylko
  niesparowani — wiersz niesparowany nie pokazuje innych znaków), „bez
  szyfr." (klikalna, włącza z powrotem szyfrowanie; zawsze skrócona
  forma). Ikona telepatii (głowa+promienie) występuje wyłącznie przy
  wpisach historii niesionych telepatią (in+out), tooltip „telepatia";
  znika z listy i pickera nośnika. Autoplay = prosty głośnik (wariant 4).
  Chip TTL i zegarek na liście ukrywane przy wyłączonym szyfrowaniu (jawne
  wiadomości nie znikają; preferencja TTL nietknięta). Bind nagrywania:
  guard na przytrzymany klawisz (repeat), stop przy utracie fokusu okna,
  opcjonalny tryb PTT (przytrzymaj) per bind klawiszowy — mysz zawsze
  przełącznik. Audyt nazw UI: „wiadomość głosowa" zamiast „głosówka",
  „Automatyczne odtwarzanie" zamiast „Autoplay", akronim VoS wycięty z UI.
- **Pomoc:** overlay jak v2 + odnośnik do ustawień.
- **SAS:** bez zmian (podwidok z 4×4 cyframi monospace).

## 9. Nawigacja jednopanelowa (< 640 px)

- Lista ↔ Rozmowa: strzałka wstecz w nagłówku rozmowy wraca do listy;
  przy strzałce sumaryczny badge nieprzeczytanych z pozostałych rozmów.
- Menu ⋮ i wszystkie widoki modalne działają identycznie w obu trybach.

## 10. Tokeny i ikony

- **Zero nowych kolorów** — tokeny UI-v2 pkt. 5 obowiązują w całości
  (semantycznie; w kliencie dg ich wartości bierze motyw klienta przez
  mapowanie ARKSZEPT_CSS_VARS na role `--popup-*`; kontrast pilnuje
  audyt E2E na żywym buildzie klienta).
- Nowe ikony do uikita (SVG stroke 1.5, grid 24, currentColor, ta sama
  reguła PNG dla klientów Lua): mikrofon 🎤, obraz 🖼, zegar-TTL ⏱,
  telepatia (głowa/fale), checkbox, strzałka-wstecz-do-listy, ⚙
  ustawienia, ⚑ drużyna, ⌂ lokacja, plus.
- Kontrasty ≥ 4.5:1 — do weryfikacji przy implementacji każdej fali.

## 11. Dostępność

- Stan nigdy samym kolorem (ikona + tekst/tooltip) — jak UI-v2 pkt. 9.
- Wszystkie kontrolki z aria-label; lista kontaktów jako listbox z
  rozmowami; fokus klawiatury widoczny; nawigacja strzałkami po liście.
- Cele dotyku ≥ 32 px (mobile).
- Operacja przechwytuje wersję szkicu, wersję podglądu, kontakt, postać
  i generację. Nowsza operacja unieważnia starą; spóźniona kontynuacja
  nie zmienia nowszego stanu. Błąd lub częściowa wysyłka zachowuje
  szkic, a anulowanie podglądu nie nadpisuje nowszego.
- Stabilne klucze kontrolek i kontekst widoku przywracają fokus, karetkę
  i zaznaczenie po renderze. Błąd nie przejmuje fokusu. Dialog ma focus
  trap, Escape zamyka najwyższą warstwę, a zamknięcie przywraca fokus do
  kontrolki otwierającej.
- IME (`isComposing`, keyCode 229 i krótki stan po `compositionend`)
  blokuje akcje klawiatury, więc kompozycja nie wysyła wiadomości.
  Ctrl+Enter wysyła zawsze, Shift+Enter wstawia nową linię, a zwykły
  Enter zależy od preferencji „Enter wysyła".
- Menu obsługuje strzałki oraz Home/End; lista kontaktów obsługuje
  strzałki i Enter bez przechwytywania natywnych przycisków. Bindowanie
  nie zapisuje klawiszy zarezerwowanych dla interfejsu lub systemu.
- Przetwarzanie obrazu i dźwięku ustawia `aria-busy`, blokuje tylko
  właściwe kontrolki i ogłasza postęp przez `aria-live`; komunikat nie
  przykrywa podglądu ani nie pozostaje po zmianie operacji.

## 12. Zachowania zachowane z v2 (nie ruszać)

Dirty guard formularzy, formularze dodaj/edytuj (3 formy
imienia), notki na ekranie gry, „nowe poniżej", znacznik „(jawnie)",
timeout reassembly → brakujące części, onboarding pustego stanu,
scroll do dołu przy otwarciu, persystencja kontaktów i parowań.

## 13. Mapowanie v2 → v3

| Element v2 | Los w v3 |
|---|---|
| select kontaktu | znika → lista kontaktów (pkt. 3) |
| gwiazdka `*` unread lead | znika → badge liczbowy (pkt. 3) |
| ☑ Telepatia (stopka) | usunięty; nośnik wyłącznie w chipie (pkt. 4) |
| ☑ Szyfruj szepty (stopka) | zostaje przy kompozerze (pkt. 7) |
| ⋮ „Dodaj kontakt" | → lista, stały przycisk (pkt. 3) |
| ⋮ „Sparuj" (niesparowany z historią) | → baner amber (pkt. 5) |
| ⋮ „Nośnik: telepatia" | → chip nośnika w nagłówku (pkt. 4) |
| banery desync/oferta/SAS, tarcza, dymki | bez zmian |
| Pomoc | ⋮ rozmowy + Ustawienia; W3b: bez kontaktu przycisk „?" |
| formularz dodaj/edytuj kontakt | W3b: pełny widok w strefie historii (był pasek inline) |

## 14. Fale implementacyjne (każda red→green, release po fali)

- **U1 — lista kontaktów + auto-dobór layoutu + nawigacja
  jednopanelowa** (pkt. 2, 3, 9). Kryteria: badge'e, sortowanie,
  wyszukiwarka, próg 640 px, dirty guard współpracuje z nawigacją,
  pełna migracja selektorów testowych (największa fala testowa).
- **U2 — kompozer:** toolbar (puste kontrolki 🎤🖼 disabled z powodami
  + ⏱ TTL przeniesiony), chip nośnika, baner Sparuj, licznik linii,
  ustawienia ⚙ (pkt. 4, 5, 7, 7.1, 8; master Telepatia usunięty w W3a).
- **U3 — multicast:** picker „Odbiorcy:" (W3c, było „Do:"), auto-zaznaczenie drużyna/lokacja,
  statusy per odbiorca w historii (pkt. 6, 7.2).
- **U4 — VoS** wpina się w 🎤 (moduł wg ARKSZEPT-v1 pkt. 16).
- **U5 — IoS** wpina się w 🖼 (moduł wg ARKSZEPT-v1 pkt. 15).

Kolejność twarda: U1 → U2 → U3 → (U4, U5 dowolnie po U2).

---

*Dokument zamraża projekt UI v3 dla klienta Dargoth. Porty na
Mudlet/WWW/mudlet-web wg decyzji 10 — po portach ToS; lista kontaktów
i layout są renderer-agnostyczne, port to kwestia renderera, nie
projektu.*

## 15. Elementy własne bez natywnego odpowiednika (migracja 4.1.0)

Kontrolki przeniesione na klasy natywne klienta: przyciski
(`popup-btn`), pola tekstowe (`popup-input`), checkboxy (`popup-check`
na labelce), select (`popup-input`). Poniższe elementy zostają własnymi
komponentami, bo klient nie dostarcza dla nich odpowiednika albo pełnią
rolę inną niż kontrolka formularza:

- **menu rozmowy** (akcje wiadomości) — własne menu kontekstowe,
- **picker emoji** — panel wyboru znaku, nie kontrolka formularza;
  wyjątek: jego wyszukiwarka jest natywnym polem tekstowym,
- **widok SAS** — ekran porównania kodów, nie kontrolka,
- **elementy audio** (odbiornik VoS, odtwarzacz, pasek IoS) — odtwarzacze
  multimedialne bez odpowiednika w specyfikacji UI klienta,
- **wiersz `.arkszept-pick-item`** z checkboxem (picker wielokrotnego
  wyboru odbiorców) — wiersz listy z własnymi stanami (nieaktywny,
  zaznaczony), nie pojedyncza kontrolka formularza,
- **ukryte inputy plikowe** (`arkszept-img-input`, `arkszept-audio-input`)
  — niewidoczne wyzwalacze wyboru pliku.

## 16. Mapowanie kolorystyczne 4.1.0

Paleta pluginu nie ma własnych wartości: `ARKSZEPT_CSS_VARS` mapuje role
semantyczne (`--arkszept-bg`, `-surface`, `-text`, `-accent`, `-danger`,
`-border` itd.) bezpośrednio na zmienne motywu klienta (`--popup-*`).
Kontrast i dobór barw w każdym motywie (w tym jasnym) pilnuje więc
klient; weryfikacja liczbowa odbywa się audytem na żywym kliencie
(`getComputedStyle`), a nie stałymi z arkusza. Zmienne pośredniczące
zostają celowo — rola semantyczna pluginu jest stabilna, nawet gdyby
mapowanie miało się zmienić.

## 17. Atomowe podglądy VoS i IoS

Nowa operacja multimedialna nie niszczy ostatniego finalu przed własnym
sukcesem. Błąd, anulowanie albo timeout zachowuje poprzedni opublikowany
podgląd i szkic. Prowizoryczny obraz jest wyłącznie postępem i nie odblokowuje
wysyłki. Dopiero skuteczny start nagrania usuwa stary obraz; dopiero
opublikowany podgląd VoS usuwa obraz lub unieważnia jego przetwarzanie;
dopiero opublikowany final obrazu przerywa stary VoS.

Każda operacja ma własną generację. Późny wynik starej generacji jest
ignorowany, a porażka zamyka wyłącznie własną operację. Zmiana `imgLast`,
widoku panelu i listy odbiorców następuje po sukcesie, nie po rozpoczęciu
przetwarzania. Wszystkie workery, timery, strumienie i Blob URL są zwalniane
także po błędzie, anulowaniu, zmianie postaci i wyładowaniu.

## 18. Wycofanie lokalnego DELETE po błędzie gry

Lokalne przekazanie DELETE może usunąć wpis optymistycznie. Skorelowany błąd
gry przywraca wpis, zdejmuje oznaczenie `deleted` z właściwej nogi i przywraca
ręczne ponowienie. Dla multicastu wpis jest przywracany także wtedy, gdy
usunęła go wcześniej inna noga. Pozostałe nogi i ich korelacje pozostają
niezależne.

Nowsze WIPE unieważnia oczekujące przywrócenie. Późny błąd DELETE nie może
przywrócić wpisu po WIPE. Echo i timeout echa pełnią wyłącznie rolę
techniczną i nie potwierdzają wykonania operacji u rozmówcy.

