# ArkSzept v2 — ratchet symetryczny (PFS per wiadomość)

Wersja dokumentu: 1.1 (2026-09-28)
Status: normatywny — zatwierdzony 2026-09-28 (decyzja ownera: zero
kompatybilności wstecznej, ratchet twardo obowiązkowy).

**Stan implementacji (2026-11-20, aktualny plugin 4.2.5):** zrealizowane
i zwolnione — fale W1–W4 zamknięte: rdzeń ratcheta w wire.js (plugin
3.9.0, rp `a3ee207`), mirror `arkadia-dargoth-testy` + wektory
ratcheta w Lua (32/32), release v3.9.0, macierz e2e 5/5 (chromium,
firefox, webkit-a/b). 3.9.1 (fala A): kolor IoS bez degradacji do
szarosci + skala szarości jako opcja, regresja e2e rozrzutu kanałów.
ArkSzept v1 (`docs/ARKSZEPT-v1.md`) pozostaje zamrożony jako opis
stanu do pluginu 3.8.3. 4.0.0 (fale W1–W5, spec v1.8 VoS-6linie):
tiery budżetu głosu 1–6 linii, drabinka z budżetem per tier, cap 30 s
solo / 10 s multicast (guard V5), cooldown 120 s po wysyłce (V6),
budżet per noga i plan-wide min(tier, 2) dla solo-tele, złote wektory
ramki VoS na drucie (4 kodeki × tiery 6/3/2/1). 4.0.1: etykieta
kodeka per odbiorca w podglądzie głosówki. 4.0.2 (fala naprawcza A1-A7):
pendingSends pod kluczem kontakt:msgId + namespace ctl: dla echa kontrolek,
vint EBML powyżej 32 bitów (2**), cap 32767 ms na SimpleBlock, teardown
stanu multicastu w destroy(), walidacja Reassembler przed buforem —
wiersz „Do:" pokazuje
per wariant „odbiorcy: kodek (N linii/linie/linii)", warianty łączone
„ · " (plan zbiorczy pkt 2; meta zbiorcza „jakość: ..." bez zmian).
4.0.3: dystrybucja — teksty audytowe z `6f9d75e` trafiły do
`dist/arkszept.zip` (wcześniej ZIP był starszy niż źródła o ten commit);
nowy strażnik `tests/test_dist_freshness.py` pinuje bajtową zgodność
dist ze źródłami przy każdym buildzie. Zero zmian logiki protokołu.
4.0.4 (fala B1–B6, poprawki z live-testów 2026-10-06/07): wybór
odbiorców „wszyscy na lokacji" bez filtra drużyny (B1); chip „nowe
poniżej" poza kontenerem scrolla — widoczny w środku rozmowy (B2);
warstwy ESC — podgląd IoS/VoS zamyka się do podglądu nagrania,
menu TTL/SAS/ustawień/pomocy i tryb inline anulują się klawiszem
Escape (B3); ⏱ TTL i 🛡 SAS jako przełączniki zamiast jednokierunkowe
(B4); printy parowania w oknie gry — oferta / akceptacja / odrzucenie
(B5); ramka PAIR_REJECT 0x05 — jawne odrzucenie oferty parowania
z przyciskiem [Odrzuć] w banerze, guard anty-spam w silniku (B6).
4.0.5 (2026-10-07, fala K1–K5 — kompletny plan naprawczy ze
sweepu/audytu): bramka publikacji buduje ZIP w katalogu
tymczasowym, nie nadpisuje dist (K1); wzajemne wykluczanie
warstw UI — otwarcie podgladu IoS/VoS przerywa nagrywanie
glosowki i odwrotnie, wejscie w tryb inline przerywa oba (K2);
przywrocenie scrolla historii przy zamykaniu warstw UI
 Escape, toggli TTL/SAS/pomocy, CTA weryfikacji SAS (K3);
errata dokumentacji: PAIR_REJECT to 0x05 (nie 0x03), macierz
stanowa kolumna P i skrzyzowanie 8a zgodne z rxReject, notka
o swiadomej heurystyce doboru odbiorcow z lokacji (K4). Zero
zmian logiki protokolu.
4.0.6 (2026-10-07, fala K6 — defekt z pełnej macierzy e2e): Escape
z otwartego pickera odbiorców na podglądzie VoS/IoS zamykał podgląd
(abort nagrania) zamiast pickera — B3 ustawił podglądy nad pickerem
w stosie ESC; picker renderuje się na podglądem, więc w stosie musi
być nad nim (pin TestC1EscStackOrder, e2e vos6.spec.ts webkit-b).
4.0.16 (2026-10-27, fala AUDIO/UI): pełne `strictNullChecks`, poprawione
sprzątanie technicznych korelacji nóg multicastu (bez potwierdzania odbioru), AudioWorklet z ACK i kompletny
cykl życia nagrania; dirty guardy, jednolity stos Escape, outside-click,
geometria emoji, modalny zoom z fokusem oraz teardown listenerów i
obserwatorów bez kasowania trwałych danych. Wire/GMCP/LPC bez zmian.
4.0.17 (2026-10-29): domknięcie zgodności wizualnej z klientem WWW,
strażnik definicji tokenów CSS; automatyczny E2E przy pushu ograniczony
do Chromium, a pełna macierz pozostaje dostępna ręcznie.
Wire/GMCP/LPC bez zmian.
4.0.18 (2026-10-30): startowy rozmiar okna min(1000px, 85vw) x
min(650px, 85vh) (ustawienia bez scrolla po wejsciu; user-resize
wygrywa z initial), footer button "ArkSzept" (tone danger, komenda
/arkszept, zero extras) w pasku klawiszy klienta, etykieta katalogowa
ArkSzept + opis bez wzmianek o serwerze. Wire/GMCP/LPC bez zmian.
4.0.21 (2026-11-01, fala 6 punktow — widocznosc stanow posrednich
enkodu/dekodu): paintYield (0 ms oddania petli zdarzen) przy
enkodzie obrazu (pick + toggle skali szarosci, oddech miedzy rungami
drabinki AVIF), dekodzie/enkodzie pliku audio VoS, wysylce
(enkod Codec2/Opus per wariant), odsłuchu podgladu (enkod + dekod)
i recznym replay (dekod + odtworzenie) — synchroniczny WASM nie
blokuje juz watku bez namalowania stanu: placeholder "Enkodowanie
obrazu…" / "Przetwarzanie pliku audio…" oraz klasa .arkszept-busy
(+ disabled) na Wyślij/Odtwórz/replay sa realnie widoczne w UI i
observowalne w e2e (RED: run 41302812893, media.spec:272/340,
media2.spec:231). Kontrakt testowy rowniez w lane www (testy e2e).
Wire/GMCP/LPC bez zmian.
4.0.22 (2026-11-02, fala 7K-B1 — lustro 1:1 www 1.5.12): IoS —
prowizorka WebP 480/q30 (natywny canvas.toBlob, ~0,1 s) publikowana
natychmiast jako pierwszy rung progresywnego podgladu AVIF (szczera
etykieta MIME, flaga provisional:true, wysylka zablokowana guardem
iosEncoding do konca enkodu); ravif AVIF encode przeniesiony do Web
Workera (classic z Blob URL: glue avif_enc.js fetchowany tekstowo,
transformacja ESM->classic — strip eksportu, import.meta.url ->
self.location.href; init z transferem WASM, encode z transferem RGBA;
plan B = main-thread przy braku Worker/fetch lub bledzie init/encode,
bitstream identyczny z determinizmu ravif); adaptacyjny start drabinki
— sredni czas enkodu per format (avg > 1200 ms -> skok do runga
maxDim <= 640). Testy dg: tests/ios-7kb1.test.mjs (markery + protokol
WORKER_DISPATCH evalowany z mockiem Module + transformacja glue na
prawdziwym avif_enc.js ze skladniowym parse classic script); runtime
logiki: twin www (ios_send 14/14, ios_prod_adapter 7/7, w tym
bajt-parzystosc worker-vs-main-thread na prawdziwym ravif).
Wire/GMCP/LPC bez zmian.
4.0.24 (2026-11-02, fala B5 — lustro 1:1 www 1.5.15): IoS — maszyna
pamięta cel przeliczania szarości (`beginGrayRecalc(gray)` +
`grayTarget`): checkbox renderuje się z celu, a nie ze starego finalu
(w trakcie przeliczania nie wygląda już odznaczony), a powtórzony klik
w ten sam cel nie restartuje drabinki — restart osieracał bieżący
enkd, a na wolnym silniku pętla restartów nigdy nie kończyła się
w budżecie czasu (RED: dg-e2e webkit-a, media.spec t25, timeout
check() 60 s; dowód RED lokalny deterministyczny: odczyt `isChecked()`
bez pollu zaraz po kliku). Zmiana celu w trakcie (rezygnacja ze
szarości) nadal dozwolona = celowy restart. `ios_state.js` bajt w bajt
identyczne z www.
4.0.23 (2026-11-02, fala B4 — lustro 1:1 www 1.5.13): IoS — maszyna
stanow podgladu obrazu (`ios_state.js`): jawny stan PUSTY/PROWIZORKA/
GOTOWY zamiast rozproszonych flag; licznik generacji — nowy pick
zawsze wygrywa, sieroty drabinki odrzucane; przelicz szarosci z
zachowaniem starego finala; canSend() tylko ze stanu GOTOWY, wysylka
ze zamrozonego snapshotu; usuniety cichy guard "Zajete" (drugi pick
przerywal pierwszy bez sladu). Szczere notki: "Szybki podglad — obraz
pelnej jakosci jeszcze sie przetwarza…" (prowizorka), "Przeliczam na
wersje szara — to chwile potrwa…" (szarosc), "Poczekaj na obraz pelnej
jakosci" (blokada wysylki); etykieta finala "AVIF · 640×480 · jakosc 40"
przez imagePreviewLabel. Testy: tests/ios_state.test.mjs (17) +
strazniki w test_ui.py / ios-7kb1.test.mjs; e2e media.spec.ts zgodne.
Wire/GMCP/LPC bez zmian.

Zmiany v1.1 (2026-09-28, fala A1 — korekty z audytu przyrostowego):
stan implementacji zaktualizowany po zamknięciu W2–W4; w pkt 6.7.5
i 6.8.2 doprecyzowana jawna formuła kroków odtworzenia
(`steps = licznik − max(lastRecv, 0)`).

## 0. Zakres i relacja do v1

ArkSzept v2 = ArkSzept v1 + jedna zmiana kryptograficzna: **ratchet
symetryczny (hash-chain) na kluczach kierunkowych sesji**. Zmieniają
się wyłącznie reguły życia klucza w warstwie sesji (`seal` nadawcy,
`open` odbiorcy). Format ramki MSG, HKDF, X25519, SAS, caps, storage
i UX pozostają bez zmian. Funkcje wolne `encryptMsg2`/`decryptMsg2`
NIE ulegają zmianie — każdy wektor złoty v1 (TV) pozostaje ważny,
bo wiadomość o liczniku 0 szyfrowana jest kluczem wyprowadzonym
dokładnie jak w v1 (pkt 6.7.2).

## 6.7. Ratchet symetryczny — reguły (normatywne)

1. **Definicja.** `k_0` = klucz kierunkowy z pkt 6.2 v1 (kLO2HI albo
   kHI2LO). Każdy kolejny: `k_{n+1} = SHA256(k_n)`. Ratchet idzie
   niezależnie w każdym kierunku.
2. **Bit-identyczność startu.** Wiadomość o liczniku `n` szyfrowana
   jest kluczem `k_n`. Zatem pierwsza wiadomość kierunku (licznik 0)
   jest bit-identyczna z v1 — wektory złote v1 zostają w mocy, a
   para sparowanych klientów v2 wymienia pierwszą wiadomość tak,
   jak gdyby oboje byli na v1.
3. **Lokalizacja.** Ratchet żyje wyłącznie w Session2: `seal` po
   stronie nadawcy, `open` po stronie odbiorcy. `encryptMsg2` /
   `decryptMsg2` pozostają czyste i bezstanowe — biorą klucz
   bieżący jako argument, nie wiedzą o łańcuchu.
4. **Nadawca (seal).** Szyfruj bieżącym kSend; potem
   `kSend ← SHA256(kSend)`, `nextSend ← nextSend + 1`; PERSIST
   obu pól przed wysyłką; przy błędzie zapisu rollback obu pól
   i przerwij wysyłkę (reguła 6.4 v1 zostaje w mocy, rozszerzona
   o klucz).
5. **Odbiorca (open).** `licznik ≤ lastRecv` → **dup, bez
   deszyfracji** (klasyfikacja wyłącznie po liczniku — reguła twarda,
   inaczej niż w v1, gdzie dup wykrywano po sukcesie deszyfracji).
   Klucz `kRecv` trzyma klucz **ostatnio zaakceptowanego** licznika
   (po akceptacji `c`: `kRecv = k_c`; dla `lastRecv = −1` jest to
   `k_0` licznika 0). Liczba kroków odtworzenia:
   `steps = licznik − max(lastRecv, 0)` (na starcie łańcucha, gdy
   jeszcze nic nie zaakceptowano: `steps = licznik`).
   `steps > MAX_SKIP` → odrzut (badtag). W przeciwnym razie kandydat =
   `SHA256^steps(kRecv)`; deszyfruj kandydatem; sukces →
   `kRecv ← kandydat`, `lastRecv ← licznik`, PERSIST; porażka → badtag
   bez zmiany stanu.
6. **MAX_SKIP = 4096.** Licznik jest jawny w ramce, więc koszt
   nadrobienia luki jest ograniczony z góry i ponosi go wyłącznie
   odbiorca jednym wywołaniem ratchetForward; ponad limit — odrzut.
   To jedyny kosztowny punkt odbioru i jest twardo boundowany.
7. **Grace × ratchet.** Grace (pkt 6.6 v1) przechowuje końcówkę
   poprzedniego łańcucha jako parę `{kRecv, lastRecv}`. Odebrana
   MSG: najpierw reguły bieżącego łańcucha (pkt 5); przy złym tagu —
   próba w grace z własnym lastRecv. Sukces w grace winduje łańcuch
   grace do przodu w RAM, bez persistu i bez aktualizacji bieżącego
   lastRecv. Po restarcie klienta grace nie istnieje (jak w v1).
8. **Forward secrecy.** Kompromitacja `k_n` nie odsłania wiadomości
   o licznikach `< n` (jednokierunkowość SHA256). Brak future secrecy
   (Double Ratchet) — świadomie odłożony; model zagrożeń z pkt 1 v1
   (pasywny czytelnik serwera) pozostaje w mocy bez zmian.
9. **Bezwarunkowość.** Ratchet obowiązuje zawsze: brak negocjacji, brak bitu caps, brak fallbacku.
   Wartość caps pozostaje 0x37
   (bit6 niewykorzystany) — v2 nie zmienia parowania.
10. **Co się nie zmienia.** Format ramki MSG (`licznik(8B BE) ‖ ct ‖
    tag(16B)`), nonce i AAD z pkt 6.3 v1, snapshot storage
    `{kSend, kRecv, nextSend, lastRecv}` — zero migracji danych.
    `rekey`/`retireKeys` z democją odbiorczego klucza do grace
    (pkt 6.6 v1) zostają; grace trzyma końcówkę łańcucha, nie surowy
    klucz.

## 6.8. Twarde reguły v2 (normatywne, każda testowana)

1. Ratchet obowiązkowy i bezwarunkowy — zero negocjacji, zero
   fallbacku do v1.
2. `MAX_SKIP = 4096` — liczba kroków odtworzenia
   (`licznik − max(lastRecv, 0)`) ponad limit = odrzut (badtag), nigdy
   próba odtworzenia dłuższego łańcucha.
3. Dup klasyfikowany wyłącznie po liczniku (`licznik ≤ lastRecv` →
   dup, bez deszyfracji).
4. Nadawca: persist przed wysyłką obejmuje klucz i licznik; błąd
   zapisu = rollback obu pól + przerwana wysyłka.
5. Odbiorca: commit stanu (`kRecv`, `lastRecv`) wyłącznie po
   zweryfikowanym tagu; porażka deszyfracji nie zmienia stanu.
6. Grace: RAM-only, głębokość 1, 120 s; wind forward bez persistu;
   brak grace po restarcie.
7. Pierwsza wiadomość kierunku (licznik 0) bit-identyczna z v1 —
   wektory złote v1 (TV) pozostają ważne bez przeliczania.
8. `encryptMsg2`/`decryptMsg2` bezstanowe — cała logika łańcucha w
   Session2; funkcje wolne nie wiedzą o ratchecie.
9. Storage: kształt snapshotu bez zmian (`kSend`, `kRecv`,
   `nextSend`, `lastRecv`) — zero migracji danych.
10. Własność bezpieczeństwa: kompromitacja bieżącego klucza kierunku
    nie odsłania wcześniejszych wiadomości tego kierunku.
11. Counter nadawczy `0..0xffffffff`; przy `nextSend=0x100000000` kolejny
    `seal` jest blokowany przed kryptografią i transportem. Limit jest
    persistowany i dotyczy kontaktu, kierunku oraz epoki parowania. Tylko
    świadome ponowne parowanie z nowymi kluczami resetuje `nextSend=0` i
    `lastRecv=-1`. DELETE/REACTION pozostają uint32 bez zawijania.
4.0.25 (2026-11-03, fala B6 — lustro 1:1 www 1.5.16): IoS — final
przejmuje podpis z prowizorki (podpis wpisany w trakcie wolnej
drabinki AVIF nie ginie przy publikacji finalu; RED: e2e image 03
lane firefox×firefox, run 41562347927).

4.0.28 (2026-11-05): pierwszenstwo bledu przy grupowym kasowaniu — echo DELETE nogi komunikuje sukces tylko przy domknietym wpisie grupowym albo swiadomym kasowaniu pojedynczej nogi, sukces jednej nogi nie zaslania bledu transportu innej; bramka form dla reakcji (transport = nosnik kontaktu).

4.0.27 (2026-11-05): bramki form akcji kontrolnych zgodne z transportem — akcje kontrolne (usuniecie parowania, naprawa szyfrowania, wyczyszczenie rozmowy, usuniecie wiadomosci 1:1 i nogi multicastu) docieraja nośnikiem kontaktu, bramki form wymagaja form tego samego nośnika; parowanie pozostaje wymuszone szeptem.

4.0.26 (2026-11-05): wydanie w nowej konwencji nazewniczej — release "ArkSzept v4.0.26"; bez zmian w logice pluginu (aktualizacja numeru wersji i przebudowa paczki).
