# ArkSzept v1 — protokół szyfrowanych rozmów w Arkadii (ToS + VoS + IoS)

Wersja dokumentu: 1.12 (2026-12-17)
Status: zacommitowany i zamrożony — repo `arkadia-dargoth-arkszept`,
plik `docs/ARKSZEPT-v1.md`. Zmiany v1.12 (2026-12-17, fala
1.3.x/4.6.0/1.11.0 — VoS drabinka 4-rungowa Opus + per-source app
mode): nadawcza drabinka Opus rozszerzona do czterech rungów —
24k/12k/8k/6k — z profilem enkodera per źródło: mikrofon VOIP (app 0),
pliki AUDIO (app 1); tryb nie występuje w bitstreamie (kompatybilność
wsteczna ze starymi odbiorcami). Tor plikowy enkoduje wyłącznie
rungami [24k, 12k]; cap pliku = cap podłogi plikowej (rung 12k):
solo 8 720 ms, duo 4 340 ms, trio/telepatia 2 880 ms, N≥4 1 420 ms.
Plik dowolnej długości jest obcinany do capu i enkodowany best-fit —
bez odmowy z powodu długości pliku (terminalny Codec2 3200 na
wysyłce zostaje jako łańcuch bezpieczeństwa). Cap nagrywania bez
zmian (min(twardy stop trybu, worst-rung cap 2400)). Rdzeń drabinki
wspólny z biblioteką arkszept-js 1.3.x (`vos.js` bajtowo identyczny
w obu klientach). Zmiany v1.11 (2026-12-17, fala 4.5.0/1.10.0 —
VoS zunifikowany łańcuch bezpieczeństwa, pliki tylko Opus): nadawcza
drabinka skrócona do 5 szczebli — Opus CBR 12k/8k/6k (gated na caps
bit5), potem Codec2 3200/2400; Codec2 1300 (`codec_id 2`) WYPADA z
drabinki nadawczej — odbiór i dekodowanie bez zmian (ta sama klauzula
co 700C). Awaria enkodera rungu = zejście o jeden szczebel w dół,
aż do podłogi (mikrofon: 2400; plik: 3200), zawsze najlepszy możliwy;
wyczerpany łańcuch = odmowa całej wysyłki ( komunikat „za krótkie lub
niekompletne", a gdy przynajmniej jeden rung rzucił — „Błąd
przetwarzania nagrania"). Cap nagrywania = min(twardy stop trybu,
worst-rung cap 2400): solo 30 s, multicast N=2/3 10 s, N≥4 7 680 ms,
solo-telepatia 15 460 ms. Tor plikowy: cap = cap ostatniego rungu
Opus (6k) — solo 16 440 ms, duo 8 200 ms, trio/telepatia 5 440 ms,
N≥4 2 700 ms; plik idzie wyłącznie Opusem, awaria wszystkich rungów
Opus = diet null i terminalny Codec2 3200 na wysyłce łańcuchem (poniżej
3200 plik nie schodzi — odmowa). Rdzeń drabinki wspólny z biblioteką
arkszept-js 1.2.0 (vos.js bajtowo identyczny w obu klientach).
Zmiany v1.10 (2026-12-16, fala 4.4.0/1.9.0 —
VoS jedna drabinka best-fit): zamiast per-tierowej diety (v1.9) jedna
drabinka dla wszystkich nośników i tierów — schodki Opus CBR
12k/8k/6k (gated na caps bit5), potem Codec2 3200/2400/1300; dobór
analityczny ze wzoru na długość nagrania i budżet, bez próbnego
enkodowania; cap nagrywania = min(twardy stop trybu, worst-rung cap)
→ solo 30 s, multicast 10 s, solo-telepatia 26 480 ms; awaria enkodera
przy zaplanowanym rungu Opus przerywa wysyłkę (brak cichego spadku
na Codec2). Rdzeń drabinki wspólny z biblioteką arkszept-js 1.1.0
(vos.js bajtowo identyczny w obu klientach). Zmiany v1.9 (2026-10-31,
fala 4.0.19 — VoS „jakość z budżetu”): drabinka końcowa Opus CBR per
tier (12k/8k/6,4k solo/duo/trio, pkt. 16.5) z twardym cap czasu z
budżetu (8 720 / 6 320 / 5 140 ms; N ≥ 4 i solo-tele: cap v1.8 30 s/10 s);
tor plikowy w pełnym pasmie — dekodowanie w oryginalnej próbkowaniu,
resampling windowed-sinc do 48 kHz z FIR antyaliasingu, zniesiony
próg ~2,6 s dla Opusa; nagrywanie z bitrate'em tieru (MediaRecorder
audioBitsPerSecond per N). Sufit ramki VOICE bez zmian
(VOICE_MAX_DURATION_MS = 30 000). Zmiany v1.8 (2026-10-01, fala W — VoS-6linie):
głosówka fragmentowana do L linii szeptu per liczba odbiorców (tier
N→L: 1→6, 2→3, 3→2, ≥4→1; reguły V1–V3 pkt. 16.3 przeliczone, nowe
reguły V5 cap czasu multicast i V6 cooldown globalny 120 s); reassembly
składa VOICE jak tekst (pkt. 4); budżet głosu per tier L×2335 − 30 B
(pkt. 16.1/16.5); cap nagrywania 30 s solo / 10 s multicast; twarda
cesura bez bitu caps — peer < 4.0.0 traktuje wielofragmentowy VOICE
jako błąd protokołu z notką (precedens W7). Zmiany v1.7 (2026-09-27, fala W7):
legacy codec_id 4 (Opus w WebM) WYCIĘTY na zawsze — caps bit3
niewykorzysywany, nadawca zeruje (decyzja ownera 2026-09-27: zero
kompatybilności wstecznej); wysyłka Opus wyłącznie jako diet
(codec_id 6, caps bit5); klawisz menu klienta zmieniony na
„ArkSzept" (stara nazwa robocza „Szyfrowane szepty"); OUR_CAPS 0x37.
Zmiany v1.6 (2026-09-26, fala W6):
kontener diet (codec_id 6) + caps bit5 — suchy opakowanie pakietów
Opus zamiast WebM, pełny interop wsteczny z v3.6.0 (legacy codec 4);
Codec2 700C (codec_id 3) poza drabinką nadawcy; zakres odbiorczy opisuje pkt. 16.5.
Zmiany v1.1 (2026-09-19): wektory TV-6a/6b
przeliczone i wpisane; korekta narzutu w budżetach 15.3/16.1 (tag GCM
raz na wiadomość + bajt typu MSG); multicast z doborem kodeka per
odbiorca (decyzja 26); bramka checkbox-OFF dla VoS/IoS (decyzja 27);
cooldown IoS persistowany z clampami (decyzja 28); klucze storage
nazwane (pkt. 12); wpis historii dla niekompletnego obrazu (L6/15.6).
Zmiany v1.2 (2026-09-19): trzy formy imienia kontaktu
(mianownik/dopełniacz/celownik) jako dane wejściowe, edycja kontaktu,
gating brakujących form, dirty guard formularzy inline, nośnik
telepatii — pkt. 19. Zmiany v1.3 (2026-09-19): komenda telepatii
zweryfikowana na żywej grze — `pomysl do` (nie `w myslach do`);
znalezione echo telepatii `Myslisz do X: ...` (korelacja techniczna;
aktualny kontrakt lokalnego wyniku opisuje pkt. 3.1); błędy telepatii „Wydaje
sie, ze nikt cie nie uslyszal." i „Pomysl sobie [co] ?" w oknie 3 s;
linia wygasniecia euforii jako status info — pkt. 19. Zmiany v1.4
(2026-09-20): reguły nośnika telepatia — przekaz telepatyczny ma
limit linii jak przekaz szeptu (fakt z gry); ToS po telepatii
twardo ≤ 2 linie (bufor), parowanie wyłącznie szeptem, obrona
odbiorcy (partCount > 2 ignorowane), IoS i multicast zakazane na
telepatii — pkt. 19. Zmiany v1.5 (2026-09-20): korekty z audytu
dokumentacji — tytuł z IoS; jawny stan implementacji CHUNK_SIZE
(blok poniżej).

**Stan implementacji (2026-09-20):** kod plugina (v2.6.x, protokół
WIRE-v2) używa `CHUNK_SIZE 1800` (1125 B/linię) — wartość z WIRE-v2.
Bump do 3736 (2335 B/linię, decyzja 15) nastąpi razem z falą
implementacyjną VoS/IoS, jako element twardej cesury formatu drutu.
Wszystkie budżety VoS/IoS w tym dokumencie liczone są od 2335 B/linię
i obowiązują dopiero od tego bumpa — przy obecnym kodzie ramka VoS
(2305 B) nie zmieściłaby się w jednej linii. Moduł telepatii (pkt 19)
jest zaimplementowany i działa na obecnym CHUNK_SIZE.

## 0. Nazewnictwo i historia

- **ArkSzept** — nazwa całego protokołu krypto-rozmów Arkadii (krypto +
  transport szeptem). Dokument dotychczas znany jako WIRE-v2 staje się
  **ArkSzept v1**: treść protokołu ToS przeniesiona bez zmian
  funkcjonalnych, plus nowy moduł VoS.
- **ToS** (Text over Szept) — moduł tekstowy. To, co plugin arkszept
  robi dziś (v2.2.0).
- **VoS** (Voice over Szept) — moduł głosowy. Krótkie wiadomości głosowe
  w jednej linii szeptu, kodek dobierany do długości nagrania.
- **IoS** (Image over Szept) — moduł obrazowy (pkt. 15). Obrazki
  wieloliniowe, auto-dobór rozdzielczości/kompresji do budżetu.
- Historia: WIRE-v1 (hasła, stałe klucze) → WIRE-v2 (X25519 efemeryczny,
  SAS, grace) → **ArkSzept v1 = WIRE-v2 + caps w parowaniu + VoS**.
- **Twarda cesura: brak kompatybilności wstecznej z WIRE-v2.** Decyzja
  ownera 2026-09-18. Brak bazy użytkowników, brak ścieżek migracji,
  brak okien tolerancji na ramki parowania bez caps. Plugin
  implementujący ArkSzept v1 wychodzi jako arkszept **v3.0.0**
  (wersja pluginu i wersja protokołu żyją osobno: protokół v1, plugin 3.0.0).
- Klienci docelowi: Dargoth (pierwszy i jedyny w tej rundzie). Mudlet
  desktop, mudlet-web, oficjalny klient WWW (rozszerzenie MV3, wzorzec
  repo `www-arkadia_*`) — porty później; protokół pozostaje
  projektowany cross-client (silnik implementowalny w czystym Lua 5.1
  bez biblioteki bit i bez WebCrypto; wyjątek: kodek VoS — pkt. 16.9).

## 1. Model zagrożeń

Chronimy przed: **pasywnym czytelnikiem serwera** — osobą z dostępem do
logów/serwera gry, która widzi treści szeptów. Szepty (tekstowe i
głosowe) mają być dla niej nieczytelne. To gra, nie Pentagon.

Własność dodatkowa: **forward secrecy zakończonych relacji** — klucze
sesji są efemeryczne i kasowane przy UNPAIR/rotacji.

Świadomie POZA zakresem:

- aktywny MITM podczas parowania (akceptowany; mitygowany opcjonalną
  weryfikacją SAS poza grą — pkt. 9). Wstrzyknięcie sfałszowanego
  PAIR_ACCEPT jest wykrywalne dwiema drogami: (a) przy próbie
  weryfikacji SAS — druga strona nie ma sesji; (b) druga strona
  dostaje szyfrogram bez sesji i jej UI zgłasza desync,
- kompromitacja końcówki (klient, konto, komputer, **mikrofon**),
- kanały boczne implementacji (timing, branch w arytmetyce),
- ukrywanie faktu istnienia komunikacji (metadane: kto do kogo szepcze,
  widać na serwerze niezależnie od szyfrowania).

**Dopisek VoS**: ruch głosowy jest w metadanych „głośniejszy" niż
tekstowy — linie są długie (~3750 znaków) i przy multicast idą do N
osób naraz. Sam fakt i „ciężar" komunikacji głosowej jest widoczny dla
pasywnego czytelnika. Treść — nigdy.

## 2. Zgodność z regulaminem Arkadii

Zasada (Zasady pkt 2): gracz musi mieć pełną świadomość faktu wysłania
oraz dokładnej treści każdej komendy. Wnioski protokołowe:

**ZERO auto-send.** Każda ramka opuszcza klienta wyłącznie w wyniku
świadomej akcji użytkownika: kliknięcie „Sparuj", „Akceptuj", „Wyślij",
„Wyczyść rozmowę", „Usuń parowanie", „Napraw szyfrowanie". Żadnych
automatycznych odpowiedzi protokołowych (brak ACK, brak auto-RESET,
brak auto-retry). Odebranie ramki, której nie da się przetworzyć,
kończy się komunikatem w UI, nigdy wysyłką.

**VoS**: świadomość treści realizuje **obowiązkowy podgląd** — po
nagraniu użytkownik odsłuchuje głosówkę lokalnie i dopiero klika
„Wyślij" (pkt. 16.6). Autoodtwarzanie odebranych głosówek niczego nie
wysyła — jest regulaminowo neutralne.

## 3. Transport

- Jedyny kanał: tekst szeptów gry (`szepnij <celownik> <payload>`;
  v1.2 dokłada nośnik telepatii, v1.3 weryfikuje komendę na żywej
  grze: `pomysl do <dopełniacz> <payload>` — pkt. 19). Żadnego GMCP
  w protokole — GMCP jest opcjonalny i
  różny między klientami; szepty tekstowe są uniwersalne. (GMCP wolno
  używać wyłącznie poza protokołem — np. UI doboru odbiorców VoS z
  drużyny, pkt. 16.6.)
- Drut jest ASCII. Cała treść zaszyfrowana jest opancerzona base32 —
  dzięki temu szyfrowane szepty przenoszą polskie znaki (ToS) i dane
  binarne kodeka (VoS) bez strat.
- Identyfikacja rozmówcy: imię postaci z linii gry. Maszyny stanów
  kontaktów są w pełni niezależne per imię.
- Szept działa tylko na danej lokacji (nie globalnie) — ograniczenie
  gry, dotyczy obu modułów.
- Tryb „wszyscy na lokacji" (v2, fala B1): dopasowanie po imieniu/części
  z GMCP to świadoma heurystyka — Dargoth nie rozróżnia przedmiotów,
  zwłok ani graczy spoza drużyny (ObjectManager: player/team/rest/
  rest-noncombat), a nietrafione cele odrzuca ścieżka błędów gry
  (szept nie dochodzi).

### 3.1. Lokalny wynik świadomej wysyłki

Sukces oznacza świadomie przekazaną operację, dla której serwer nie
zwrócił rozpoznanego błędu. Nie oznacza odbioru, odczytania ani
obecności rozmówcy. ACK i potwierdzenia odbioru nie występują. Brak
echa nie jest błędem i nie zmienia wyniku; echo służy wyłącznie do
technicznej korelacji notki. Nie ma automatycznych odpowiedzi, ponowień
ani zdarzeń transportowych w tle. Błędna ramka przychodząca kończy się
lokalną notą, nigdy odpowiedzią na drut.

Multipart ma trzy wyniki:

- wszystkie linie przekazane = `wyslano`;
- co najmniej jedna linia przekazana i co najmniej jedna nieprzekazana =
  `wyslano-czesciowo`;
- zero skutecznie przekazanych linii = `nie-wyslano`.

Każda wykonana linia ma jedną próbę. Po błędzie wysyłka zatrzymuje się
przed kolejną linią, bez automatycznego ponowienia; szkic pozostaje
dostępny do świadomej, nowej operacji. Rollback dotyczy wyłącznie
rzeczywistego lokalnego niepowodzenia i nie cofa przekazanych linii.

Każda noga multicastu ma niezależny transport, szyfrowanie, wynik i TTL;
błąd jednej nie wycofuje pozostałych. Mieszane wyniki nóg dają
`wyslano-czesciowo`. Brak echa lub odpowiedzi odbiorcy nie zmienia
wyniku jego nogi.

TTL nadawcy startuje po pełnym, pomyślnym wysłaniu, a TTL odbiorcy po poprawnym złożeniu i odszyfrowaniu.
Częściowa wysyłka nie startuje TTL jako pełny sukces. Wygaśnięcie jest
lokalne, bez synchronizacji TTL i bez zgłaszania wygaśnięcia. Operacje
WIPE_HISTORY, DELETE, REACTION i UNPAIR nie mają ACK. Zdalny skutek jest
best-effort po odszyfrowaniu przez zgodnego odbiorcę; klient
zmodyfikowany może go zignorować. Lokalne usunięcie parowania nie
wysyła UNPAIR, a błąd zdalnego UNPAIR przed pełną wysyłką zachowuje klucze.

## 4. Opancerzenie

- base32, alfabet RFC 4648: `ABCDEFGHIJKLMNOPQRSTUVWXYZ234567`, bez
  paddingu. Dekoder tolerancyjny: wielkość liter i znaki spoza alfabetu
  ignorowane.
- Marker: **`123ABD`** (bez zmian — nie ma powodu rotować markera
  przy cesurze; znane ograniczenie z README v2.2.0 pozostaje).
- Linia szeptu: `MARKER(6) + msgId(3) + partIdx(2) + partCount(2) +
  fragment` — nagłówek 13 znaków, kodowania `enc2`/`dec2`,
  `partIdx` i `partCount` liczone od 1, `partCount` ≤ 1023.
- **Limit wejściowy Arkadii: 4096 B na linię komendy** — zmierzony
  sondą `powiedz` z markerami pozycji i sentinelem (2026-09-18, solo,
  echo własne): 4090 znaków przechodzi w całości, 10 000 znika po
  cichu (odrzut całej linii, nie ucięcie). Przyjmujemy ten sam limit
  dla `szepnij` (ta sama ścieżka wejściowa; weryfikacja przy pierwszym
  live-teście VoS/IoS).
- **Sufit konstrukcyjny: 3800 znaków na całą komendę** (`szepnij ` +
  celownik + spacja + linia) — margines ~296 B pod limitem, pokrywa
  najdłuższe celowniki i format linii (decyzja ownera 2026-09-19).
  Ten sam budżet obowiązuje telepatię (`pomysl do ` jest o 2
  znaki dłuższe niż `szepnij ` — margines pokrywa).
- Fragment ≤ **3736 znaków base32 (CHUNK_SIZE)** — największa
  wielokrotność 8 w budżecie (3800 − ~40 na celownik − 13 nagłówka,
  w dół do pełnych bajtów base32). Linia na drucie: ≤3749 znaków.
  **Budżet surowy jednej linii: 3736 × 5/8 = 2335 B.**
- `msgId`: 3 znaki base32 = dolne 15 bitów licznika wiadomości
  (deterministycznie). Dla ramek spoza sesji (PAIR_*, RESET_NOTIFY):
  `msgId = "AAA"`.
- Reassembly: maszyna stanu (pierwszy fragment ustawia partCount,
  duplikaty ignorowane, timeout kasuje bufor) plus twardy cap 32
  otwartych buforów na kontakt. Klucz bufora = nadawca + właściciel postaci + epoka parowania + nośnik + msgId.
  Zawinięcie msgId i ponowne użycie counterów po rekey/reset mogą
  spowodować kolizję między epokami, dlatego epoka rozdziela bufory, a
  jej zmiana unieważnia stare fragmenty. **Uwaga VoS (od v1.8):
  reassembly składa także VOICE — głosówka wieloliniowa per tier
  (pkt. 16.1/16.3, partCount 1–6).**

## 5. Ramki

Bajt typu zewnętrznego otwiera każdą ramkę (po złożeniu fragmentów,
przed base32-decode):

| typ | nazwa | payload | szyfrowana |
|---|---|---|---|
| 0x01 | PAIR_OFFER | pub oferującego (32B) ‖ **caps (1B)** | nie |
| 0x02 | PAIR_ACCEPT | pub akceptującego (32B) ‖ echo (8B) ‖ **caps (1B)** | nie |
| 0x03 | MSG | licznik (8B BE) ‖ ciphertext ‖ tag GCM (16B) | tak |
| 0x04 | RESET_NOTIFY | pusty | nie |
| 0x05 | PAIR_REJECT | pusty | nie |

**caps** — bajt capabilities (NOWOŚĆ w ArkSzept v1; zmiana formatu
ramek PAIR_* względem WIRE-v2, pokryta twardą cesurą):

| bit | znaczenie |
|---|---|
| 0 | rozumiem VoS (mam kodek i UI głosu) |
| 1 | rozumiem IoS (mam UI obrazów) |
| 2 | IoS-AVIF: dekoduję AVIF (nadawca IoS wybiera drabinkę AVIF; bit2 = 0 → fallback WebP, pkt. 15.4). Bit bez znaczenia przy bit1 = 0 |
| 3 | niewykorzystany (v1.7: legacy VoS-Opus WebM wycięty — nadawca zeruje; odbiorca ignoruje) |
| 4 | reakcje emoji (ramka REACTION, korekta z fali U6c, 2026-09-20) |
| 5 | VoS-Opus-diet: dekoduję codec_id 6 (pkt. 16.9 — ten sam Opus co dawny bit3, ale w suchym kontenerze diet zamiast WebM; fala W6 2026-09-26). Bit bez znaczenia przy bit0 = 0 |
| 6–7 | zarezerwowane — nadawca zeruje, odbiorca ignoruje |

Ramki wewnętrzne (plaintext wewnątrz MSG, pierwszy bajt):

| typ | nazwa | treść | skutek |
|---|---|---|---|
| 0x00 | TEXT | bajty UTF-8 wiadomości | wpis do historii obu stron (moduł ToS) |
| 0x01 | WIPE_HISTORY | pusta | historia wyczyszczona po obu stronach, klucze nietknięte |
| 0x02 | UNPAIR | pusta | materiał kluczowy skasowany po obu stronach |
| 0x03 | VOICE | rekord VoS (pkt. 16.2) | głosówka do odtworzenia (moduł VoS) |
| 0x04 | IMAGE | rekord IoS (pkt. 15.2) | obraz do historii (moduł IoS) |
| 0x05 | TEXT_TIMED | ttl_sec(4B BE) ‖ UTF-8 | znikająca wiadomość (F9; numeracja z cesury v3) |
| 0x06 | DELETE | count(1) ‖ liczniki(4B BE × count) | kasowanie wiadomości (F10; numeracja z cesury v3) |
| 0x07 | REACTION | emoji_id(1) ‖ counter(4B BE) [‖ dir(1)] | reakcja emoji (U6c): toggle per osoba, cel = licznik MSG z bieżącej epoki sesji (jak DELETE); nowa ramka przenosi kierunek wpisu reagującego (`0=out`, `1=in`), a odbiorca go odwraca; stary format 6-bajtowy zachowuje dotychczasowy fallback; odbiorca nigdy nie odpowiada; paleta: 0=👍 1=👎 2=❤️ 3=🙂 4=🙁 |

Uwagi projektowe:

- WIPE_HISTORY i UNPAIR są wewnątrz MSG — uwierzytelnione kluczem
  sesji. Brak ACK i statusu odbiorcy; wynik jest lokalny zgodnie z
  pkt. 3.1, a echo służy wyłącznie technicznej korelacji.
- **Usuń parowanie** wysyła UNPAIR i nie rusza historii. Kolejność
  nadawcy: szyfruje i zapisuje → świadomie wysyła → dopiero po pomyślnej
  wysyłce kasuje lokalne klucze (z oknem grace, pkt. 6.6). Błąd pozostawia
  klucze bez zmian. Lokalnej pozycji menu nie ma (ustalenia z testów live
  2026-12-13): parowanie kasuje wyłącznie zdalny UNPAIR.
- PAIR_REJECT (fala B6, 2026-10-07) — jawne odrzucenie oferty
  parowania: kasuje NADAWCY jego jedyną własną oczekującą ofertę
  (stan O wraca do N); oferta przychodząca odrzucającego
  (skrzyżowana) zostaje nietknięta — strona HI może dalej akceptować.
  Bez wiszącej oferty → ignorowane (guard anty-spam), nigdy odpowiedź
  na drut. Stary klient bez parsera 0x05 upuszcza ramkę cicho przez
  regułę „nieznany typ" (pkt. 13, przypadek 11) — decyzja świadoma.
- RESET_NOTIFY jest jawny, bo wysyła się go właśnie wtedy, gdy kluczy
  NIE MA. Fałszywy RESET_NOTIFY może wymusić ponowne parowanie
  (griefing), ale nie złamie poufności — akceptowalne.
- WIPE_HISTORY czyści historię tekstu i obrazów oraz wpisy głosówek
  z popupu — głosówkom dodatkowo kasuje bitstreamy z RAM natychmiast
  (korekta 2026-09-19, pkt. 16.7). Niezależnie od wipe głos znika
  z RAM przy resecie sesji UI/reloadu klienta.
- Odebranie MSG, którego nie da się odszyfrować: komunikat w UI +
  przycisk „Napraw szyfrowanie" (świadome kliknięcie → RESET_NOTIFY +
  lokalne skasowanie stanu kontaktu). RESET_NOTIFY w stanie
  „niesparowany" to no-op.

## 6. Kryptografia

### 6.1. Wymiana kluczy — efemeryczna

X25519 wg RFC 7748 (Montgomery ladder). **Brak stałych kluczy
instalacji.** Każda strona generuje świeżą parę kluczy przy każdej
wysyłce PAIR_OFFER i przy każdej akceptacji w stanie „niesparowany"
(wyjątek: pkt. 7, akceptacja skrzyżowanej oferty używa pubu z własnej
wiszącej oferty).

### 6.2. Wyprowadzenie kluczy (HKDF-SHA256, RFC 5869)

Role kierunkowe z porządku kluczy publicznych — deterministycznie:

```
LO = strona z leksykograficznie mniejszym pub (bajt po bajcie)
HI = strona z większym pub

shared = X25519(priv_wlasny, pub_cudzy)              # 32B
ctx    = "AS2" ‖ pubLO ‖ pubHI
PRK    = HKDF-Extract(salt = 32 bajty zerowe, ikm = shared)
kLO2HI = HKDF-Expand(PRK, info = ctx ‖ "lo2hi",  L = 32)
kHI2LO = HKDF-Expand(PRK, info = ctx ‖ "hi2lo",  L = 32)
fp8    = HKDF-Expand(PRK, info = ctx ‖ "verify", L = 8)   # pkt. 9
```

Strona LO szyfruje kLO2HI, strona HI kHI2LO. Każde parowanie = nowe
efemeryczne puby = nowe ctx = nowe klucze. caps NIE wchodzi do ctx
(nie jest tajemnica, a wpisanie go do ctx komplikowałoby wektory bez
zysku bezpieczeństwa — echo i tak wiąże ofertę).

### 6.3. Szyfr wiadomości

AES-256-GCM:

- klucz: kierunkowy (kLO2HI albo kHI2LO),
- nonce: 12B = licznik jako 96-bitowa liczba big-endian (start od 0,
  +1 na wiadomość),
- AAD: `0x02 ‖ 0x03 ‖ licznik(8B BE)`,
- plaintext: ramka wewnętrzna (0x00 ‖ UTF-8, 0x01, 0x02 albo
  0x03 ‖ rekord VoS),
- ciphertext w ramce MSG: `licznik(8B BE) ‖ ct ‖ tag(16B)`.

Licznik jest jawnie w ramce — utrata wiadomości nie rozjeżdża stron.

### 6.4. Liczniki — reguły twarde

- Nadawca: inkrementuj i ZAPISZ licznik przed wysłaniem. Jeśli zapis
  się nie powiedzie — przerwać wysyłkę.
- Odbiorca: akceptuje wyłącznie `licznik > ostatnio_zaakceptowany`
  per klucz (także w oknie grace); po akceptacji zapisuje.
- Licznik nigdy się nie cofa i nie resetuje, póki żyją klucze.
  Nowe parowanie = nowe klucze = liczniki od zera.
- Nadawca może użyć counterów `0..0xffffffff`. Przy
  `nextSend = 0x100000000` kolejny seal jest blokowany przed
  szyfrowaniem, persist i transportem z dokładnym komunikatem: „Nie wysłano. Osiągnięto limit numerów wiadomości dla tego parowania. Sparuj ponownie, aby kontynuować."
  Świadomy rekey przez ponowne parowanie ustawia `nextSend = 0` i
  `lastRecv = -1`; nie ma automatycznego rekey ani zawijania countera.
- DELETE/REACTION zachowują counter uint32 (4B BE), który pokrywa cały
  dozwolony zakres bez zmiany formatu drutu.

### 6.5. Inwariant zmiany kluczy (reguła twarda)

Strona zmienia/kasuje klucze dopiero po wysłaniu ramki, która zmienia
klucze u odbiorcy (UNPAIR, PAIR_ACCEPT), a szepty idą po TCP w
kolejności nadania per kierunek. Ramki zaszyfrowane starymi kluczami
z tego samego kierunku docierają przed ramką zmieniającą klucze.

### 6.6. Okno grace na stary klucz odbiorczy (reguła twarda)

- przy każdej zmianie kluczy (rotacja, UNPAIR): stary klucz wysyłkowy
  umiera natychmiast, stary odbiorczy żyje jeszcze w RAM do 120 s
  (głębokość 1, bez persistencji),
- odebrana MSG: najpierw klucz bieżący; przy złym tagu — stary
  odbiorczy (z własnym licznikiem odbiorczym),
- po restarcie klienta grace nie istnieje — resztka: zły tag →
  ścieżka desync,
- grace zamyka także przypadek UNPAIR⊗UNPAIR.

## 7. Ceremonia parowania (2 ramki, zero auto-send)

1. A klika „Sparuj" → generuje efemeryczną parę kluczy → wysyła
   PAIR_OFFER (pub ‖ caps_własne) → stan „oczekuje"; priv oczekującej
   oferty jest persistowany.
2. B widzi ofertę w UI, klika „Akceptuj" → generuje efemeryczną parę
   → wysyła PAIR_ACCEPT (pub ‖ echo pubu A ‖ caps_własne) → liczy
   klucze sesji lokalnie → stan „sparowany".
3. A odbiera PAIR_ACCEPT → dopasowuje echo do oczekującej oferty →
   liczy klucze z WŁAŚCIWEGO privu → stan „sparowany".

Obie strony zapisują **caps rozmówcy** w stanie kontaktu (pkt. 12) —
to jedyny sposób, w jaki nadawca VoS dowiaduje się, że odbiorca ma
kodek. Zmiana capabilities (np. aktualizacja pluginu dokładająca VoS)
wymaga re-parowania — UI o tym informuje („Sparuj ponownie, żeby
włączyć głos").

Brak trzeciej ramki, brak ACK. Reguły oczekujących ofert (twarde):

- Na kontakt istnieje najwyżej jedna własna oczekująca oferta; jej priv
  jest persistowany. Ponowny „Sparuj" przy oczekującej ofercie jest
  odrzucany przed keygen, persist i transportem. Nowa oferta wymaga
  świadomego, lokalnego anulowania poprzedniej; anulowanie nie wysyła
  komendy. Awaria persist przywraca stan sprzed operacji.
- PAIR_ACCEPT z nieznanym echem → ignoruj. Spóźniona akceptacja
  anulowanej oferty nie odtwarza jej privu ani sesji.
- Skrzyżowane oferty rozstrzyga pierwszeństwo strony LO: przy wiszącej
  własnej ofercie przychodzącą (skrzyżowaną) ofertę wolno zaakceptować
  wyłącznie stronie HI; strona LO czeka na akceptację własnej oferty.
  Reguła obowiązuje w silniku, nie tylko w UI.
- Akceptując skrzyżowaną ofertę, PAIR_ACCEPT nosi pub z własnej
  wiszącej oferty (nie świeży keypair).
- Self-pair zakazany: pub rozmówcy == własny pub → silnik odmawia.

Re-parowanie (PAIR_OFFER w stanie „sparowany") = dokładnie ta sama
ceremonia: nowy keypair, nowe klucze, liczniki od zera, flaga
weryfikacji kasowana po obu stronach, caps przepisywane z nowych
ramek. Do czasu PAIR_ACCEPT stara sesja działa nieprzerwanie; po
przełączeniu stary klucz odbiorczy przechodzi w grace (pkt. 6.6).

## 8. Stany kontaktu

`niesparowany` → (PAIR_OFFER wysłany) → `oczekuje` → (PAIR_ACCEPT
odebrany) → `sparowany` → (opcjonalna weryfikacja) → flaga
`zweryfikowany`. UNPAIR albo RESET_NOTIFY z dowolnego stanu →
`niesparowany` + skasowanie materiału kluczowego kontaktu (z grace)
+ skasowanie caps rozmówcy. Re-parowanie kasuje flagę zweryfikowania.

## 9. Weryfikacja liczbowa (SAS), 4×4 cyfry

```
fp8  = HKDF-Expand(PRK, info = ctx ‖ "verify", L = 8)
dla i = 0..3:  n_i = u16BE(fp8[2i : 2i+2]) mod 10000, zero-pad do 4 cyfr
wyświetlanie: "dddd dddd dddd dddd"
```

~53 bity. Obie strony liczą identyczny ciąg lokalnie. Porównanie
wyłącznie kanałem poza grą. Liczby zmieniają się przy każdym
(re-)parowaniu.

Reguły UI (wymaganie): liczby na żądanie w oknie kontaktu po obu
stronach; tooltip: „Te liczby potwierdzają, że nikt nie podsłuchuje
Waszego parowania. Porównaj je z rozmówcą przez inny kanał — np.
Discord albo SMS. Nigdy nie podawaj ich w grze. Jeśli u Was obu
liczby są identyczne, połączenie jest bezpieczne."; przycisk
„Potwierdzam zgodność" ustawia flagę `zweryfikowany` (trwałą, per
kontakt); weryfikacja opcjonalna — szyfrowanie działa bez niej.

## 10. Entropia

Zużycie: 32 bajty na każdy keygen. Zero losowości per wiadomość
(nonce = licznik).

Źródłem musi być CSPRNG hosta: `/dev/urandom` przez `io.open` w PUC Lua
(Linux/macOS), backend `crypto.getRandomValues` w wasmoon oraz natywne
`crypto.getRandomValues` w JS (Dargoth/WWW). Brak sprawnego CSPRNG
przerywa keygen; nie wolno zastępować go własnym generatorem.

CSPRNG wydaje 32 bajty klucza prywatnego, potem następuje standardowy
clamp X25519.

Zakazy (twarde): `math.random`/`math.randomseed` jako entropia;
`os.clock()` jako entropia; losowe nonce per wiadomość; konstrukcje
wymagające WebCrypto w warstwie protokołu.

## 11. Diakrytyki i kodowanie

- Drut: czysto ASCII (base32). Żadnych znaków narodowych w komendach.
- Payload TEXT: UTF-8, bez normalizacji i bez obróbki znaków.
- Payload VOICE: bitstream kodeka + caption UTF-8 (pkt. 16.2) —
  przezroczyste bajtowo.
- Parsowanie linii gry (regexy nadawcy/echa) to adapter; protokół
  widzi gotowe pary (rozmówca, tekst).

## 12. Stan trwały (wymagania na storage adaptera)

Brak kluczy instalacji — w spoczynku leży wyłącznie materiał aktywnych
sesji i oczekujących ofert. Per kontakt: pub rozmówcy, ctx, klucze
kierunkowe (albo shared + wyprowadzanie na starcie), send_counter,
recv_counter, stan, flaga zweryfikowania, **caps rozmówcy (1B)**,
najwyżej jedna własna oczekująca oferta (pub, priv).

Klucze storage (Dargoth, localStorage — prefiks `arkszept.`):

- `arkszept.contacts` — lista kontaktów; rekord (v1.2):
  `{name, genitive, dative}` — mianownik (identyfikator,
  klucz snapshotu maszyny), dopełniacz (telepatia + indeks odwrotny
  odbioru) i celownik (komenda `szepnij`). Nośnik jest sesyjny i nie
  trafia do storage. Osobno per kontakt stan maszyny: pub rozmówcy, ctx,
  klucze kierunkowe, liczniki, stan, flaga zweryfikowania, caps (1 B),
  najwyżej jedna własna oczekująca oferta. Bez wersji w nazwie (kontakty przetrwają bump
  protokołu); wersjonowanie ewentualnie polem rekordu.
- `arkszept.enter_sends` — preferencja „Enter wysyła" (UI,
  niezależna od wersji protokołu).
- `arkszept.v3.machine` — stan maszyny protokołu v3.
- `arkszept.v3.ios.cooldown` — timestamp ostatniej wysyłki IMAGE
  (cooldown I2, pkt. 15.3; decyzja 28).

Konwencja nazw: preferencje i kontakty bez wersji w kluczu, stan
protokołu z wersją (`v3.`) — przyszły bump czyści selektywnie, bez
ruszania kontaktów ani preferencji.

Zasady (twarde):

- zapis przed każdą wysyłką (licznik); po każdej akceptacji
  (recv_counter); przy każdej zmianie stanu,
- awaria zapisu = przerwanie wysyłki (pkt. 6.4),
- semantyka „zapisz, potem wyślij" musi być atomowa z punktu widzenia
  protokołu; implementacja per klient,
- klucz z grace NIGDY nie jest persistowany (RAM, ≤120 s),
- **głosówki NIGDY nie są persistowane** (pkt. 16.7) — ani odebrane,
  ani wysłane.

## 13. Macierz stan×ramka (normatywna) i przypadki skrzyżowań

Stany: N = niesparowany, O = oczekuje (z wariantem O_repair), P =
sparowany. Flaga `zweryfikowany` niezależna.

| odebrana ↓ / stan → | N | O | P |
|---|---|---|---|
| PAIR_OFFER | pokaż ofertę; klik „Akceptuj" → PA(echo, caps) → P | skrzyżowana: akceptować może tylko strona HI (klik → PA z pubem własnej oferty → P); strona LO czeka | prośba o re-parowanie; klik „Akceptuj" → nowa sesja (liczniki 0, flaga kasowana, caps przepisywane, stary odbiorczy w grace); ignorowanie = stara sesja działa |
| PAIR_ACCEPT | zignoruj (echo nieznane) | echo pasuje → licz klucze z właściwego privu → P; echo nieznane → zignoruj | jeśli re-parowanie w toku → wymień klucze, stare odbiorcze w grace; inaczej zignoruj |
| PAIR_REJECT | zignoruj (guard anty-spam) | kasuj jedyną własną oczekującą ofertę → N | brak własnej oferty → zignoruj; inaczej kasuj jedyną własną oczekującą ofertę (re-pair), sesja nietknięta |
| MSG | brak kluczy → UI „rozmówca ma nieaktualne klucze" + „Napraw szyfrowanie" | jak w N | deszyfruj (bieżący, potem grace); zły tag po obu próbach → UI desync + „Napraw szyfrowanie" |
| RESET_NOTIFY | no-op | no-op (oferta wygasa) | skasuj sesję (odbiorcza w grace) → N + nota w UI |

Skrzyżowania „obaj naraz" — wszystkie zbieżne (jak w WIRE-v2):

1. PO⊗PO — pierwszeństwo oferty LO; dokładnie jedna akceptacja
   możliwa.
2. PA⊗PA — niemożliwe konstrukcyjnie (reguła LO w silniku).
3. MSG⊗MSG — kierunki niezależne.
4. WIPE_HISTORY⊗WIPE_HISTORY — klucze nietknięte, historia czysta po
   obu stronach.
5. UNPAIR⊗UNPAIR — grace: skrzyżowane UNPAIR-e deszyfrują się
   wzajemnie → czyste N.
6. MSG⊗UNPAIR — grace zamyka; po oknie — ścieżka desync, zbieżna w N.
7. MSG⊗rotacja — grace + inwariant 6.5.
8. RESET_NOTIFY⊗RESET_NOTIFY — dwa no-opy → N.
8a. PO⊗PAIR_REJECT — odrzucenie kasuje jedyną ofertę nadawcy (O → N);
    oferta skrzyżowana odrzucającego zostaje do akceptacji u strony HI.
    PR⊗PR — oba pending (dwie pojedyncze oferty) kasowane → oba w N;
    guard-ignor tylko przy braku własnej oferty.
9. RESET_NOTIFY⊗PAIR_OFFER — N + ewentualnie świeża oferta.
10. Utrata fragmentów (ToS) — legalna dziura w liczniku; reguła
    `> ostatnio zaakceptowany` odrzuca replay i duplikaty.
11. Zdeformowana ramka / nieznany typ / zły tag / spam-PO od obcego /
    **VOICE przy caps bit0=0 (naruszenie V4)** — ignoruj + ewentualnie
    nota w UI; nigdy odpowiedź na drut.
12. Podwójne kliknięcia — duplikaty ignorowane idempotentnie.
13. Restart w O — oferta persistowana, domyka się po restarcie.
14. Aktywne wstrzyknięcie fake-PA przez serwer — udokumentowane w
    pkt. 1.

## 14. Moduł ToS (Text over Szept)

Dotychczasowy protokół tekstowy, bez zmian funkcjonalnych względem
WIRE-v2. Zebrane dla kompletności:

- Ramka wewnętrzna TEXT = `0x00 ‖ UTF-8`.
- Fragmentacja dowolna (partCount ≤ 1023), reassembly jak w pkt. 4.
- Długie teksty dzielą się na wiele linii szeptu automatycznie —
  podobnie jak głosówki VoS od v1.8, ale bez limitu tierów (pkt. 16.3).
- Zachowanie linii: L1–L11 + D1–D4 (pkt. 17).
- Checkbox „Szyfruj szepty" per kontakt (L10) dotyczy wyłącznie ToS;
  VoS i IoS nie mają wariantu jawnego (głos i obraz zawsze przez
  tunel, caps-gate). Kontakt z checkbox-OFF: kontrolki Szeptofona i
  „Załącz obraz" pozostają klikalne, ale klik otwiera prompt
  (decyzja 27): „Głosówki i obrazy działają tylko z włączonym
  szyfrowaniem. Włączyć szyfrowanie dla tego kontaktu?" —
  [Włącz i kontynuuj] (checkbox ON + kontynuacja akcji) /
  [Anuluj] (bez zmian).

## 15. Moduł IoS (Image over Szept)

### 15.1. Pozycja modułu

Obraz to — w przeciwieństwie do głosu — wiadomość **wieloliniowa**:
fragmentacja dozwolona, reassembly identyczne jak w ToS (pkt. 4).
Jedna wiadomość = jedna modalność: IMAGE nigdy nie łączy się z TEXT
ani VOICE w jednej ramce. Osobna kontrolka „Załącz obraz" w
composerze, obok Szeptofonu.

**IoS jest wyłącznie 1-do-1** (decyzja ownera 2026-09-18): brak
multicastu do drużyny dla obrazów — N odbiorców × kilka linii to
flood bez wartości dodanej. UI nie pokazuje opcji grupowych przy
załączaniu obrazu.

### 15.2. Ramka wewnętrzna IMAGE

```
typ(1) = 0x04
format(1)              — 0=webp, 1=jpeg, 2=png, 3=avif; 128+ zarezerwowane
width(2 LE), height(2 LE)
ttl_flag(1)            — 0/1 (korekta z fali U5, 2026-09-20: ramka nie miała
                         pola czasu, a pkt. 15.6 każe stosować TTL jak tekst)
[ttl_sec(4 BE)]        — tylko gdy ttl_flag = 1
caption_len(1)         — 0 = brak podpisu
caption(caption_len B, UTF-8, ≤100 B)
image_bytes(reszta)
```

### 15.3. Budżet i limity (przeliczone 2026-09-19 po pomiarze limitu linii)

Pomiary na prawdziwym screenshocie klienta Arkadii z telefonu
(1080×2408, ciemne UI z tekstem), kodeki AVIF (libavif) i WebP,
linia 2335 B (pkt. 4). Narzut liczony **raz na wiadomość** (korekta
v1.1 — wcześniejszy szkic błędnie mnożył tag GCM × linia i pomijał
nagłówek MSG): ramka MSG [typ 1 B + licznik 8 B] + tag GCM 16 B +
nagłówek IMAGE 8 B (z ttl_flag, korekta U5) = **33 B**, niezależnie od
liczby linii. **Twardy budżet: 6 linii = 13 977 B (~14,0 KB)** (cap
linii — decyzja ownera 2026-09-18; pojemność przeliczona 2026-09-19 po
wzroście CHUNK_SIZE do 3736, korekta −1 B przy rozszerzeniu TTL z U5).

Budżety per liczba linii (N × 2335 B − 32 B narzutu; budżet obejmuje
caption + image_bytes):

| linie | budżet na obraz |
|---|---|
| 2 | 4 638 B (~4,6 KB) |
| 3 | 6 973 B (~7,0 KB) |
| 4 | 9 308 B (~9,3 KB) |
| 5 | 11 643 B (~11,6 KB) |
| 6 (cap) | 13 978 B (~14,0 KB) |

Reguły twarde:

- I1. **partCount ≤ 6** (13 978 B ≈ 14,0 KB obrazu maks); odbiorca odrzuca
  większe jako błąd protokołu. Brak przełącznika „duży obraz" —
  cap jest jeden i twardy.
- I2. **Cooldown 120 s między obrazami** (globalnie, niezależnie od
  odbiorcy; liczony od rozpoczęcia wysyłki). UI pokazuje odliczanie.
  **Cooldown jest persistowany** (klucz `arkszept.v3.ios.cooldown`,
  pkt. 12): timestamp rozpoczęcia wysyłki zapisywany PRZED pierwszym
  fragmentem — reload przeglądarki/klienta nie resetuje licznika
  (decyzja 28). Clampy przy odczycie: timestamp z przyszłości →
  pełne 120 s od momentu odczytu (zegar klienta niegodny zaufania);
  wpis uszkodzony/nieparsowalny → brak cooldownu (fail-open: wieczna
  blokada byłaby gorsza niż teoretyczne obejście).
- I3. Wymiary ≤ 1024×1024 po stronie nadawcy (konstrukcyjnie) i
  odbiorcy (walidacja nagłówka ramki).
- I4. Whitelist formatów: **avif/webp**/jpeg/png (jpeg/png tylko
  jako wejście re-encode; na drucie realnie avif albo webp).
  **SVG i GIF zakazane na drucie** (SVG = skrypty; GIF traci
  animację — pierwsza klatka przechodzi re-encode jak statyczny
  obraz). AVIF animowany (sekwencje) zakazany tak samo jak GIF.
- I5. **Format na drucie negocjowany caps bit2**: bit2 = 1 → AVIF;
  bit2 = 0 → WebP. Wybór per kontakt, oznaczony bajtem `format`
  w ramce — odbiorca nie zgaduje.

### 15.4. Drabinka auto-doboru (normatywna, jak w VoS)

Plugin iteruje warianty (rozdzielczość × quality) od najlepszego,
aż zmieści się w budżecie 6 linii. **Drabinka zależy od formatu
negocjowanego caps bit2** — budżet bajtowy identyczny, tabele
presetów różne (WebP jest ~40–70% cięższy od AVIF przy tej samej
rozdzielczości). Presety mają strukturę dwupoziomową: **kolor
(`.color`) i skala szarości (`.gray`)** — użytkownik przełącza
szarość checkboxem w podglądzie (decyzja A3/1a), wybór trwa w
localStorage per postać (`arkszept.v3.ios.gray`). Tabele `.gray`
przemierzone **2026-12-14** tym samym enkoderem docelowym, na tych
samych fixture i ścieżkach enkodowania co runtime (downscale
`drawImage`, AVIF `subsample: 0`, WebP `grayscale(1)` + `toBlob`).
Reguła doboru rungu *i*: rozmiar gray ≤ rozmiar color rungu *i* na
**każdym** z trzech fixture — drabinka szarości nigdy nie odmawia
tam, gdzie kolor się mieścił (dowód: pomiar; twardy guard w teście
`ios_gray_ladder` / `ios-gray-ladder`). Wynik: AVIF — luma szumu
niesie entropię koloru, budżet nie zostawia luzu, `.gray` = parzystość
rung `.color`; WebP — chroma po `grayscale(1)` jest stała, dwa
ostatnie rungi `.gray` dostały +10 jakości w budżecie koloru
(400/q40→q50, 320/q40→q50). Re-enkod z toggle'a szarości jedzie
zawsze pełną drabinką; adaptacyjne ucinanie rungów >640 px przy
wolnym enkoderze (avg > 1200 ms) zostaje wyłącznie dla świeżego
picku (ustal. 7 z testów live 2026-12-13). Etykieta „mniej linii"
wycofana — nie była prawdziwa.

Rozmiary zmierzone **2026-09-29** na trzech fixture 1080×2408
(foto: gradient + plamy + szum; screenshot: płaskie bloki UI +
paski 1px; noise: górny limit entropii, doboru rung) prawdziwym
enkoderem docelowym (ravif-WASM z repozytorium, speed 8,
`subsample: 1` = yuv420p):

| próba | AVIF kolor (bit2 = 1) | rozmiar screen / foto | linie | WebP (bit2 = 0) |
|---|---|---|---|---|
| 1 | 1024 px / q40 | ~6,5 / ~4,8 KB | 3 | 640 px / q30 |
| 2 | 1024 px / q30 | ~5,4 / ~3,1 KB | 3 | 640 px / q20 |
| 3 | 960 px / q30 | ~5,2 / ~2,9 KB | 3 | 480 px / q40 |
| 4 | 900 px / q30 | ~4,9 / ~2,6 KB | 3 | 480 px / q30 |
| 5 | 840 px / q30 | ~4,7 / ~2,4 KB | 2 | 400 px / q40 |
| 6 | 800 px / q30 | ~4,1 / ~2,4 KB | 2 | 320 px / q40 |
| 7 | 720 px / q20 | ~3,2 / ~1,4 KB | 2 | — |
| 8 | 640 px / q20 | ~2,9 / ~1,2 KB | 2 | — |
| 9 | 560 px / q20 | ~2,4 / ~1,1 KB | 2 | — |
| 10 | 480 px / q20 | ~1,9 / ~1,0 KB | 1 | — |
| 11 | odrzut: „obraz za ciężki" | | | odrzut |

Rozmiary rung na fixture noise są ściśle malejące (156,7 → 11,3 KB),
ostatni rung mieści się w 6 liniach nawet dla czystego szumu
(11 275 B ≤ 13 944 B budżetu obrazu). WebP pozostaje przy tabeli
z 2026-09-19 (`canvas.toBlob` zawsze enkodował kolor, więc pomiar
jest w mocy).

**Historia (ważna)**: pomiar z 2026-09-19 był wykonany przy
`subsample: 0` — w ravif to **GRAYSCALE** (konwersja RGB → luma
Rec.601), nie yuv420p. Skutek: każdy kolorowy obraz schodził na
drut w szarości (błąd A1, wykryty e2e 2026-09-29, test regresyjny:
średni rozrzut kanałów > 60). Po fixie (`subsample: 1`) drabinka
koloru została przemierzona — stąd wyższe rozdzielczości rung przy
mniejszej liczbie linii. Tabele 2026-09-19 dotyczą szarości, nie
koloru.

Użytkownik nie wybiera parametrów ani formatu; podgląd pokazuje
jakość, liczbę linii i szacowany czas wysyłki. Typowy screen ciemnego
UI Arkadii ląduje w 2–3 liniach; niższe szczeble są dla fotek i
zaszumionego materiału. (Historia: przed pomiarem limitu linii start
wynosił 480px/q30 przy budżecie 6,7 KB; AVIF wszedł jako format
podstawowy po porównaniu wizualnym z WebP — 2026-09-19.)

### 15.5. Nadawanie — pipeline (normatywny)

1. Wybór pliku albo wklejenie ze schowka. **Wejście = dowolny format,
   który zdekoduje przeglądarka** (Image/createImageBitmap): png, jpg,
   webp, gif (pierwsza klatka), avif, bmp itd.; JPEG2000 tylko Safari
   (Chrome/Firefox nie dekodują). Nieczytelny plik = komunikat
   „format nieobsługiwany", bez dalszej obróbki. Format wejściowy nie
   ma znaczenia dla drutu — re-encode (pkt. 2) normalizuje wszystko
   do avif/webp wg drabinki.
2. **Normatywny re-encode**: downscale wg drabinki + zapis w formacie
   negocjowanym (I5): **AVIF przez enkoder WASM (libaom via
   @jsquash/avif, `speed: 8` — domyślne tempo jest ~7× wolniejsze;
   zmierzono 0,84 s dla 359×800 na desktopie)** przy
   bit2 = 1, **WebP przez `canvas.toBlob`** przy bit2 = 0. Reguła
   twarda: na drut nigdy nie idzie oryginalny plik — re-encode
   jednocześnie **usuwa EXIF i wszelkie metadane** (GPS, model
   aparatu). To wymóg prywatności, nie optymalizacja. (Dla AVIF:
   dekodowanie wejścia przez canvas/ImageBitmap, piksele do enkodera
   WASM — metadane giną na wejściu.)
3. Podgląd obowiązkowy: obraz po kompresji (dokładnie ten, który
   zobaczy odbiorca), caption, liczba linii. [Wyślij] / [Anuluj].
4. **Wyłącznie jeden odbiorca** (15.1); cooldown I2 (120 s, globalny)
   sprawdzany przed odblokowaniem „Wyślij".
5. Zero auto-retry; wynik całej operacji i zatrzymanie po błędzie linii
   są zgodne z pkt. 3.1. Echo nie ustala wyniku, a podgląd pozostaje
   dostępny do nowej, świadomej próby.

### 15.6. Odbiór — pipeline (normatywny)

1. Reassembly jak ToS; walidacja: format z whitelist, wymiary
   ≤1024, łączny rozmiar ≤ cap, nagłówek spójny z długością.
   **Timeout reassembly**: częściowo złożony obraz NIGDY nie jest
   renderowany; do historii trafia pojedynczy wpis: „Rozmówca
   wysyłał Ci obraz, ale nie dotarł w całości. Poproś o ponowne
   wysłanie." (L6).
2. Render: wyłącznie `<img>` na blob URL (parser przeglądarki, zero
   interpretacji HTML z payloadu). Miniatura inline w historii
   popupu, klik = powiększenie (overlay).
3. **TTL jak tekst (decyzja ownera 2026-09-18)**: wpisy IMAGE
   podlegają mechanice znikających wiadomości (presety sztywne jak
   F9, click-to-reveal) — obraz persistowany z wpisem historii do
   wygaśnięcia TTL albo WIPE_HISTORY. (To odwrócenie wcześniejszego
   założenia RAM-only dla IoS; głos pozostaje efemeryczny — 16.7.)
   Rozmiar storage: ≤14,0 KB → ~19 KB base64 na wpis — pomijalne
   dla localStorage.
4. Caps gate: bit1 (analog V4) — IMAGE tylko do kontaktów z IoS.
   Dekodowanie AVIF/WebP natywne (Image/createImageBitmap; Chrome 85+,
   Firefox 93+, Safari 16.4+ dla AVIF) — odbiorca bez dekodera AVIF
   nigdy nie dostanie AVIF (bit2 = 0 przy parowaniu).

### 15.7. Testowalność

Re-encode (canvas WebP, WASM AVIF) nie jest bitowo-deterministyczny
między przeglądarkami i wersjami enkodera — golden vectors tylko dla
**parsera ramki** (znane bajty → sparsowany rekord), nie dla
enkodera. E2e: upload PNG → na drucie avif/webp zgodnie z caps bit2,
wymiary zgodne, obraz renderuje się w popupie odbiorcy.

## 16. Moduł VoS (Voice over Szept)

### 16.1. Zasada nośnej: głosówka = do L linii szeptu per tier

Od v1.8 VoS fragmentuje. Jedna wiadomość głosowa mieści się w L
liniach, gdzie L zależy od liczby odbiorców N (tier, pkt. 16.3 V1):
N = 1 → 6 linii, N = 2 → 3, N = 3 → 2, N ≥ 4 → 1 (twardo, floor;
przy N ≥ 4 reszta budżetu przepada — przyjęte świadomie). Budżet L
linii (pkt. 4):

```
L × 2335 B (fragment 3736 znaków base32 — pkt. 4)
− 30 B narzutu (raz na wiadomość): MSG [typ 1B + licznik 8B + tag 16B]
  + VOICE [typ 1B + codec 1B + duration 2B + caption_len 1B]
= L×2335 − 30 B na caption + bitstream
```

Dla L = 1 wychodzi 2305 B — wartość z v1.1–v1.7, kompatybilność
formatu ramki VOICE nietknięta.

(Korekta v1.1: doliczony bajt typu ramki MSG — wcześniejszy szkic
liczył 29 B / 2306 B.)

Skutki: reassembly głosu jak dla tekstu (pkt. 4), częściowo odebrana
głosówka = analogiczny wpis jak przy obrazie (L6); flood ogranicza
tier (przy N ≥ 4 identyczny jak w v1.7 — 1 linia na odbiorcę).

### 16.2. Ramka wewnętrzna VOICE

```
typ(1) = 0x03
codec_id(1)
duration_ms(2, LE)     — długość mowy po trimie, przed paddingiem ramek
caption_len(1)         — 0 = brak podpisu
caption(caption_len B, UTF-8, ≤100 B)
bitstream(reszta)      — codec_id 0–3: surowe ramki Codec2, bez
                         nagłówków; codec_id 6: kontener diet — ten
                         sam strumień Opus, suche opakowanie pakietów
                         (16.9). codec_id 4 (legacy WebM): wycięty w
                         v1.7 — nadawca nie wysyła, odbiorca traktuje
                         jak nieznany
```

codec_id:

| id | kodek | ramka/strumień | bajtów/sek mowy |
|---|---|---|---|
| 0 | Codec2 3200 | 64 b / 20 ms | ~402 |
| 1 | Codec2 2400 | 48 b / 20 ms | ~302 |
| 2 | Codec2 1300 | 52 b / 40 ms | ~176 (odbiór i dekodowanie; nadawca poza drabinką od 1.2.0 — pkt. 16.5) |
| 3 | Codec2 700C | 28 b / 40 ms | ~102 (odbiór i dekodowanie; nadawca poza drabinką — pkt. 16.5) |
| 4 | (wycięty w v1.7 — legacy Opus w WebM, plugin ≤ 3.7.0) | — | — |
| 5 | zarezerwowane (MELP — przyszłe porty cross-client) | — | — |
| 6 | Opus CBR w drabinie best-fit (rungs 24k/12k/8k/6k, pkt. 16.5; profil VOIP mikrofon / AUDIO plik) w kontenerze diet | strumień | ramka 20 ms = bitrate/400 B (62/32/22/17 B) + narzut diet 2 B/pakiet |
| 128+ | zarezerwowane | — | — |

(Bitraty zmierzone na próbkach referencyjnych 2026-09-18/19, nie
katalogowe; próbki w deliverables sesji specowej — Codec2 przez
c2enc/c2dec, Opus przez libopus `-application voip`.)

### 16.3. Reguły twarde VoS na drucie

- V1. **partCount = 1..6, per tier liczby odbiorców N.** Tier
  (twardy, floor): N = 1 → 6 linii, N = 2 → 3, N = 3 → 2, N ≥ 4 → 1.
  Odbiorca odrzuca VOICE z partCount > 6 jako błąd protokołu
  (ignoruj + nota, zero odpowiedzi). Peer < 4.0.0 (brak reassembly
  VOICE) traktuje wielofragmentową głosówkę jako błąd protokołu z
  notką — twarda cesura bez bitu caps (precedens W7).
- V2. **duration_ms ≤ cap z pkt. 16.5** — nadawca twardo odcina
  nagranie: cap_ms = min(twardy stop trybu, worst-rung cap z budżetu;
  przy caption pustym: 30 000 ms solo / 10 000 ms multicast /
  15 460 ms solo-telepatia); odbiorca odrzuca ramkę z większą
  wartością. Pole 2B LE mieści 65 s — sufit ramki bez zmiany.
- V3. **bitstream + caption ≤ L×2335 − 30 B** dla tieru L z V1
  (po odszyfrowaniu; nadawca gwarantuje konstrukcyjnie przez
  drabinkę 16.5).
- V4. **Wysyłka VOICE wyłącznie do kontaktu z caps bit0 = 1.**
  Naruszenie traktowane jak błąd protokołu (pkt. 13, wiersz 11).
  Kontakt bez VoS nigdy nie widzi śmieci base32.
- V5. **Cap czasu przy multicast (deterministyczny odrzut).**
  Nagranie dłuższe niż 10 000 ms przy N ≥ 2 odbiorcach nie jest
  wysyłane: odrzut z komunikatem „nagranie ponad 10 s może iść
  tylko do jednego odbiorcy" (łapie zmianę odbiorców po nagraniu
  30 s solo). Zero cichego skipu.
- V6. **Cooldown globalny 120 s, jeden licznik na cały VoS.**
  Obejmuje OBIE ścieżki wejścia (mikrofon i plik); źródło ostatniej
  akcji (`mic`|`file`) persistowane obok timestampu. Start licznika
  PO pełnej walidacji ramki (odrzut V5 / błąd transportu nie spala
  cooldownu). Clampy czasu jak dla IoS (decyzja 28 pattern):
  timestamp z przyszłości → pełne 120 s, uszkodzony wpis → brak
  cooldownu (fail-open). Klucze storage: `arkszept.v3.vos.cooldown`
  + `arkszept.v3.vos.cooldown.src`.

### 16.4. Caps gate po stronie UI

Kontakt bez caps bit0: kontrolka nagrywania dla tego kontaktu
wyszarzona, tooltip „Rozmówca ma starszą wersję pluginu bez głosu —
sparujcie się ponownie po aktualizacji". Multicast pomija takie
kontakty z notką w statusie.

### 16.5. Drabinka best-fit kodeka (normatywna; drabinka 4-rungowa Opus z per-source app mode — 1.3.x/4.6.0/1.11.0, 2026-12-17; zastępuje drabinkę 3-rungową v1.11)

Jedna drabinka dla wszystkich nośników i wszystkich tierów budżetu.
Po nagraniu i trimie ciszy (16.6) plugin wybiera **najwyższy schodek,
który się mieści** — użytkownik nigdy nie wybiera kodeka. Dobór jest
czysto analityczny (wzór na długość nagrania i budżet, bez próbnego
enkodowania); rdzeń liczący jest wspólny z biblioteką arkszept-js
1.2.0 (`vos.js` bajtowo identyczny w obu klientach):

```
budżet(L) = L×2335 − 30          (pkt. 16.1, tier N→L z pkt. 16.3 V1)
budżet_audio = budżet(L) − caption_len

rozmiar_opus(bps, ms) = ceil(ms/20) · (bps/400 + 2) + 2
  (CBR: ramka 20 ms = bps/400 B, kontener 2 B nagłówek + 2 B/pakiet)
rozmiar_c2(id, ms) — ramki z pkt. 16.2 (0: 8 B/20 ms, 1: 6 B/20 ms)

SCHODKI NADAWCZE (w kolejności doboru):
  1. Opus CBR 24 000 bps  } wymagany caps bit5 (0x20) — bez bit5
  2. Opus CBR 12 000 bps  } drabinka zaczyna się od Codec2 (góra 16.9);
  3. Opus CBR  8 000 bps  } rungi Opus enkodują profilem per źródło:
  4. Opus CBR  6 000 bps  } mikrofon VOIP (app 0), plik AUDIO (app 1)
  5. Codec2 3200 (id 0)      (tryb nie występuje w bitstreamie)
  6. Codec2 2400 (id 1)   } podłoga łańcucha nadawczego

DOBÓR: najwyższy schodek, dla którego rozmiar(duration_ms) ≤ budżet_audio.
  Brak mieszczącego się schodka = brak wariantu (skip z powodem
  per odbiorca, 16.6 pkt 6), nigdy schodek spoza listy.

ŁAŃCUCH BEZPIECZEŃSTWA ENKODERA (1.2.0): enkodowanie próbuje schodki
po kolei od best-fit w dół; awaria enkodera rungu = zejście o jeden
schodek (nie abort); pierwszy sukces wygrywa i decyduje o codec_id
nóg (grupa Opus może spaść na 3200 — dedupe po codec_id daje jeden
enkod na obie grupy). Wyczerpany łańcuch = odmowa całej wysyłki:
„Nagranie jest za krótkie lub niekompletne", a gdy przynajmniej
jeden rung rzucił — „Błąd przetwarzania nagrania". Zawsze najlepszy
możliwy: wynik nigdy nie jest gorszy niż pierwszy schodek mieszczący
się w budżecie.

CAP NAGRYWANIA: cap_ms = min(twardy_stop_trybu, worst-rung cap)
  twardy stop trybu: solo 30 000 ms, multicast 10 000 ms
  worst-rung cap = cap najniższego schodka nadawczego (Codec2 2400):
    floor(budżet_audio / 6 B) · 20 ms
  Przy caption pustym:
    N = 1 (6 linii, 13 980 B): worst cap 46 600 → cap 30 000 ms
    N = 2 (3 linie,  6 975 B): worst cap 23 240 → cap 10 000 ms
    N = 3 (2 linie,  4 640 B): worst cap 15 460 → cap 10 000 ms
    N ≥ 4 (1 linia,  2 305 B): worst cap  7 680 → cap  7 680 ms
    solo-telepatia (2 linie, 4 640 B): worst cap 15 460 → cap 15 460 ms
  Poniżej capu drabinka zawsze znajduje schodek (konstrukcyjnie:
  2400 mieści się do worst-rung cap włącznie). Caption skraca
  budżet, więc skraca też cap — kolejność: trim → caption → dobór.

CAP per schodek Opus (caption 0, całe ramki 20 ms, −2 B kontenera):
  solo (13 980 B): 24k 4 500 ms · 12k 8 720 ms · 8k 12 700 ms · 6k 16 440 ms
  duo ( 6 975 B): 24k 2 240 ms · 12k 4 340 ms · 8k 6 340 ms · 6k 8 220 ms
  trio ( 4 640 B): 24k 1 480 ms · 12k 2 880 ms · 8k 4 220 ms · 6k 5 460 ms
  solo-telepatia (4 640 B): jak trio przy budżecie 2 linii.

CAP PODŁOGI PLIKOWEJ (rung 12k — cap pliku, pkt. 16.6 pkt 1b):
  solo 8 720 ms · duo 4 340 ms · trio/telepatia 2 880 ms · N≥4 1 420 ms
  Tor plikowy używa wyłącznie rungów [24k, 12k] (profil AUDIO, app 1).
```

- **Jakość z budżetu (4.0.19, bez zmian w 4.5.0)**: plik dekodowany
  jest w ORYGINALNEJ próbkowaniu (`decodeAudioFile` nie resampluje);
  ścieżka Opus resampluje windowed-sinc do 48 kHz (FIR Blackman,
  cutoff 90 % Nyquista strony wejścia, antyaliasing w obie strony) i
  enkoduje CBR z bitrate'u wybranego rungu — pełne pasmo. Ścieżka
  Codec2 resampluje do 8 kHz tym samym filtrem. Od 4.4.0 nagrywanie
  enkoduje z `capped.pcm` po trimie (enkoder WASM), a nie z webm
  MediaRecorder — dobór rungu jest analityczny i deterministyczny.
- **Dobór analityczny, bez próbnego enkodowania** (4.4.0/1.9.0):
  `pickCodec` liczy schodek ze wzoru na `duration_ms` i budżet —
  nawet gdy enkodowanie okaże się niemożliwe. Tor plikowy enkoduje
  od razu na wybranym rungu; przy nagrywaniu enkod następuje po
  stopniu (z `capped.pcm`), gdy choć jeden obecny odbiorca ma
  caps 0x20. Przy wysyłce budżet liczony jest na nowo (caption
  wpisany po nagraniu zmniejsza budżet): łańcuch liczony jest od
  best-fit dla nowego budżetu — dieta z podglądu pasująca do budżetu
  (`voiceBitstreamComplete`) jest używana bez redundowanego re-enkodu;
  wyczerpany łańcuch = odmowa wysyłki (V3).
- **Zunifikowany łańcuch bezpieczeństwa** (1.3.x/4.6.0/1.11.0): jeden
  mechanizm fallbacku dla mikrofonu i plików — zawsze najlepszy możliwy
  schodek; awaria enkodera rungu schodzi o szczebel w dół (16.5,
  łańcuch). Awaria wszystkich rungów na wysyłce = odmowa z komunikatem
  zależnym od przyczyny (rzut enkodera → „Błąd przetwarzania nagrania";
  brak kompletnego bitstreamu → „za krótkie lub niekompletne").
  Nagranie nigdy nie spada po cichu na gorszy schodek bez próby
  enkodu najlepszego mieszczącego się w budżecie.
- **Opus na szczycie zawsze, gdy wchodzi do budżetu** (4.0.19):
  CBR daje deterministyczny rozmiar ramki, więc próg 2,5–2,7 s
  z ≤ 4.0.18 (VBR ~6 kbps) znika — drabinka liczy się dla każdej
  długości do capu. VBR 6 kbps zostaje na wektorze złotym enkodera
  (kompatybilność toolchainu, pkt. 18).
- **Codec2 1300 — odbiór bez nadawczego auto-doboru** (1.2.0).
  Odbiorca akceptuje i dekoduje Codec2 1300 (`codec_id 2`), ale nadawcza
  drabinka nigdy go nie wybiera — 1300 jest receive-only, ta sama
  klauzula co 700C (`codec_id 3`). Decyzja jakościowa: przy
  worst-rung capie 2400 nagrania mieszczące się w budżecie zawsze
  mają lepszy schodek; poniżej progu 2400 cały łańcuch odmawia.
  Ramka i dekoder 1300 pozostają bez zmian (C2_FRAME,
  voiceMinimumSamples, VOICE_KNOWN_CODECS, CODEC_LABELS).
- **Codec2 700C — odbiór bez nadawczego auto-doboru.**
  Odbiorca akceptuje i dekoduje Codec2 700C (`codec_id 3`), ale nadawcza drabinka nigdy go nie wybiera.
  ID 3 jest znanym identyfikatorem
  drutu, z ramką 4 B / 40 ms; nie jest rezerwacją ani nieznanym
  kodekiem. Nadawca dobiera wyłącznie Opus-diet (6) albo Codec2
  3200/2400/1300 (0/1/2). Jeżeli żaden z tych wariantów nie mieści
  się w budżecie, wynikiem jest brak wariantu, a nie przejście na
  700C. Osobny bit caps dla 700C nie istnieje: bit0 oznacza VoS,
  a bit5 Opus-diet. Starszy klient z bit0, ale bez bit5, otrzymuje
  wariant Codec2 0/1/2 według tej samej drabinki.
  `voiceBitstreamComplete()` sprawdza wyłącznie świeżo zakodowane
  warianty nadawcze, dlatego odrzuca ID 3; nie klasyfikuje ramek
  odbiorczych. Decyzja o niewybieraniu 700C przez nadawcę pozostaje
  zmotywowana jakością: przy capie 10 s multicastu 1300C zawsze
  wystarcza (10 s ≈ 1760 B ≤ 2305 B nawet w tierze L = 1), więc
  mniejszy bitstream 700C nie zmniejsza liczby linii.
- Caption pochłania ten sam budżet (100 B podpisu ≈ 0,12 s mowy przy
  Opus, ≈0,25 s przy 3200) — dobór liczy budżet_audio po odjęciu
  caption. Kolejność: trim → caption → wybór kodeka.
- UI pokazuje w podglądzie wybraną jakość („jakość: dobra").

### 16.6. Nadawanie — pipeline (normatywny)

1. **Źródło dźwięku — dwa warianty** (decyzja ownera 2026-09-19):
   a. **Nagrywanie**: klik-start/klik-stop na kontrolce Szeptofonu;
      twardy stop 30 s (solo) / 10 s (wielu odbiorców) z odliczaniem
      i trybem w komunikacie; getUserMedia z
      `{channelCount:1, echoCancellation, noiseSuppression,
      autoGainControl}`; AudioWorklet → PCM mono → resampling do
      8 kHz → int16.
   b. **Plik audio** („z pliku" przy Szeptofonie): dowolny format,
      który strawi `decodeAudioData` (mp3/wav/ogg/flac/m4a itd.) →
      PCM w oryginalnej próbkowaniu (4.0.19) → ten sam pipeline
      co nagranie: trim, cap z pkt. 16.5, drabinka, podgląd.
      **Cap pliku (1.11.0) = cap podłogi plikowej (rung Opus 12k)**
      dla budżetu linii — solo 8 720 ms, duo 4 340 ms, trio/telepatia
      2 880 ms, N≥4 1 420 ms (cutVoiceCap z jawny capMs); dłuższy
      plik jest przycinany do tego capu. Plik idzie **wyłącznie
      Opusem** rungów [24k, 12k] profilem AUDIO (app 1; mikrofon
      VOIP app 0 — pkt. 16.5) — C2 nigdy nie jest planowanym wynikiem
      pliku: enkod próbuje rungi od best-fit w dół — awaria rungu =
      zejście o szczebel; awaria obu rungów na wysyłce = diet null,
      podgląd żyje, a terminalny Codec2 3200 próbuje wysyłka
      łańcuchem (pkt 3). Plik dowolnej długości jest obcinany i
      enkodowany best-fit — brak odmowy z powodu długości pliku. Ścieżka Codec2 na wysyłce: resample 8 kHz (FIR)
      do WASM identycznie jak PCM z mikrofonu. Ścieżka Opus: czysto
      z WASM (`encodeOpusWebm`: resampling windowed-sinc do 48 kHz +
      enkoder CBR bitrate'em rungu + mux WebM, deterministycznie,
      bez real-time — spike 11 + decyzja 23), liczona analitycznie
      dla każdego odbiorcy z caps 0x20 (przed 4.0.19 próg ~2,6 s).
2. **Trim ciszy**: energy-gate na początku i końcu nagrania, próg
   konserwatywny z hiszterzą czasową ~150 ms (nie wolno uciąć
   szeptanego początku słowa). Trim może podnieść jakość o szczebel
   drabinki.
3. **Enkodowanie**: wg drabinki 16.5 — łańcuch bezpieczeństwa: enkod
   próbuje schodki od best-fit w dół, pierwszy sukces wygrywa (dedupe
   po codec_id — jeden enkod na wszystkie grupy spadkowe); Opus z
   `capped.pcm` po trimie przez enkoder WASM (`encodeOpusWebm`, CBR
   bitrate'em rungu; od 4.4.0 nagranie nie idzie już przez
   MediaRecorder — dobór po trimie z PCM), Codec2 przez WASM
   (Emscripten) niżej w łańcuchu; tor plikowy enkoduje Opus czysto z
   WASM (pkt 1b) ze schodkiem po schodku, terminalny C2 3200 na
   wysyłce. Wyczerpany łańcuch = odmowa (status zależny od przyczyny:
   „za krótkie lub niekompletne" / „Błąd przetwarzania nagrania").
4. **Podgląd obowiązkowy**: lokalny odsłuch zdekodowanej głosówki
   (słyszysz dokładnie to, co usłyszy odbiorca — dekodowany bitstream,
   nie surowe nagranie), pole caption, wskazanie jakości, lista
   odbiorców. **[Wyślij] / [Anuluj]** — świadomy klik (pkt. 2).
5. **Odbiorcy**: radio — bieżący kontakt / drużyna obecna na lokacji /
   zaznaczeni kontakci. Skład drużyny z GMCP (poza protokołem —
   pkt. 3); wysyłka tylko do obecnych ∧ sparowanych ∧ caps bit0;
   pominięci wypisani w statusie z powodem.
6. **Multicast z doborem kodeka per odbiorca** (decyzja 26):
   drabinka 16.5 liczona osobno dla każdego odbiorcy wg jego caps —
   odbiorcy z bit5 = 1 dostają wariant Opus-diet (jeśli drabinka go
   wybrała), odbiorcy z bit5 = 0 dostają wariant Codec2 z tego
   samego nagrania (drabinka bez szczebla Opus). Nadawca enkoduje co
   najwyżej dwa warianty jednej głosówki i grupuje odbiorców wg
   wariantu; każdy rekord VOICE szyfrowany osobno per kontakt
   (osobne klucze kierunkowe). Nogi są wysyłane sekwencyjnie po
   zakończeniu lokalnego transportu poprzedniej, nie na życzenie echa.
   Podgląd (pkt 4) pokazuje i daje odsłuch obu wariantów, gdy
   multicast rozszczepia kodeki.
7. Zero auto-retry: wynik nogi i całości jest zgodny z pkt. 3.1;
   użytkownik decyduje o nowej, świadomej operacji. Brak echa nie jest
   błędem, a błąd jednej nogi nie wycofuje pozostałych.

### 16.7. Odbiór — pipeline (normatywny)

1. Deszyfracja MSG jak zawsze; ramka 0x03 → parser VOICE (walidacje
   V1–V6; codec_id nieznany → wpis „głosówka w nieobsługiwanym
   formacie" + reprint linii wg L5 analogii).
2. Dekodowanie wg codec_id: 6 → unpack diet → mux z powrotem do WebM
   → natywny `decodeAudioData` (WebM/Opus, fallback Safari przez
   libopus-WASM); 0–3 → WASM Codec2 → PCM 8 kHz; w obu przypadkach
   → AudioBuffer.
3. **Odtwarzanie**: własny AudioContext modułu (nie SoundManager
   klienta — SoundManager obsługuje tylko pre-cache'owane klucze);
   `resume()` przy pierwszym geście użytkownika (capture listener);
   autoplay domyślnie ON (toggle w ustawieniach).
4. **Kolejka odtwarzania sekwencyjna, cap 4** — głosówki ponad cap są
   odrzucane z wpisem w historii (anty-spam od sparowanego kontaktu).
5. Wpis w popupie: „głosówka (X s)" + caption + jakość nie jest
   pokazywana odbiorcy (nieistotna) + przycisk **Odtwórz ponownie**.
6. **Efemeryczność z założenia (decyzja ownera 2026-09-18)**:
   głosówka = „wyślij, odsłuchaj, znika". RAM-only, reload kasuje,
   **TTL nigdy nie obejmuje głosu** (odwrotnie niż IoS — 15.6 pkt 3).
   **WIPE_HISTORY obejmuje głos** (korekta 2026-09-19): wipe usuwa
   wpisy głosówek z popupu jak każdy inny wpis historii i natychmiast
   kasuje ich bitstreamy z RAM — bez czekania na reload. **Replay
   dowolny w ramach sesji
   (decyzja ownera 2026-09-19, subdecyzja zamknięta)**: przycisk
   „Odtwórz ponownie" bez licznika — ekspozycja i tak trwa od
   odebrania do reloadu, limit replaya byłby czystą ceremonią.
   Wariant burn-after-listening odrzucony.
7. **„Wycisz głos od kontaktu"** — przełącznik lokalny per kontakt;
   nie rusza parowania; wyciszone głosówki nie grają, ale wpis z
   przyciskiem odtworzenia zostaje.

### 16.8. Notka w grze

Po odebraniu głosówki notka identyczna jak przy tekście: „X szepcze
do Ciebie tajemniczą wiadomość" — celowo bez rozróżniania modułu
(printGame ląduje w logach; mniej informacji dla czytelnika logów).

### 16.9. Kodeki — decyzja i granice cross-client (hybryda, 2026-09-19)

- **Opus 6k voip (codec_id 4 — WYCIĘTY w v1.7)** — był szczytem
  drabinki (≤2,5 s) w wariantzie WebM; wycięty decyzją ownera
  2026-09-27 (fala W7, plugin 3.8.0): zero kompatybilności wstecznej.
  Kodek Opus pozostaje w grze wyłącznie jako diet (codec_id 6, niżej).
- **Kontener diet (codec_id 6, caps bit5, fala W6 2026-09-26)** —
  te same pakiety Opus co w WebM, ale w suchym opakowaniu:
  `count(u16le) + count×[len(u16le) + bytes]` (narzut 2 + 2 B/pakiet
  zamiast ~150–1000 B WebM z MediaRecorder). Jakość bit-identyczna
  (te same pakiety), pełna walidacja na odbiorze (jakakolwiek
  niespójność → wpis o błędzie, zero auto-odtwarzania). Interop:
  brak wstecznego (v1.7) — peer bez bit5 (≤ 3.6.0) od nadawcy 3.8.0+
  dostaje wariant Codec2 z drabinki; ramka VOICE z codec_id 4 (stara
  historia) trafia na listę nieznanych kodeków i dostaje wpis
  „nieobsługiwany format" (bez paniki, zero odpowiedzi).
  Awaria demuxa WebM przy nadawaniu → diet = null → drabinka spada
  na Codec2 (bez błędu użytkownikowi).
  Odtwarzanie: unpack → mux z powrotem do WebM → ta sama ścieżka
  decodeAudioData / libopus-WASM co dawny codec_id 4.
- **Codec2** (drowe67/codec2, LGPL 2.1; codec_id 0–2) — trzon
  drabinki (2,5–10 s): jedyny otwarty kodek schodzący do 1,3 kbps,
  tryby stałoramkowe, enkoder deterministyczny (golden vectors
  testowe bajt w bajt). Integracja Dargoth: moduł WASM (Emscripten)
  **w bundle'u plugina — bez CDN, bez lazy-loadu** (decyzja 24):
  c2enc.wasm 54 KB + c2dec.wasm 68 KB już zbudowane i zweryfikowane
  bajt-w-bajt vs native (binaria: `docs/arkszept-wasm/codec2/`);
  NOTICE licencyjny LGPL w paczce. Ten sam moduł dekoduje Codec2
  700C (`codec_id 3`) na odbiorze; nadawca go nie wybiera (pkt. 16.5).
- **Wyjątek od zasady cross-client** (decyzja ownera 2026-09-18):
  kodek VoS nie jest implementowalny w czystym Lua 5.1. VoS jest
  capability (caps bit0) — klient bez kodeka pozostaje pełnoprawnym
  uczestnikiem ToS. Ewentualne porty: Mudlet desktop przez binarki
  zewnętrzne (c2enc/c2dec + ffplay/ffmpeg dla Opus — receive-first),
  WWW przez natywny Opus + WASM Codec2 w rozszerzeniu MV3,
  mudlet-web — do zbadania (most JS↔Lua wasmoon).
- Odrzucone alternatywy (2026-09-19): Lyra/EnCodec (neuralne —
  jakość zabójcza przy 1,5–3 kbps, ale brak praktycznego enkodera w
  przeglądarce), MELPe (jakość ≈ Codec2, ekosystem gorszy), Speex
  (słabszy na bit, projekt martwy), AMR-NB (podłoga 4,75 kbps,
  bagaż patentowy), TWELP (kod zamknięty), czysty JS/Lua port Codec2
  (projekt badawczy), STT+TTS (gubi prozodię; ewentualny plan B
  poza spec).
- **Safari/iOS — pełna kompatybilność przez libopus-WASM (decyzja
  ownera 2026-09-19, zmiana względem wariantu degradacji)**: Safari
  nie nagrywa Opus w MediaRecorder (tylko AAC) i nie dekoduje
  WebM/Opus w decodeAudioData — ale to nie blokuje niczego, bo
  Safari dostaje **libopus skompilowany do WASM (enkoder + dekoder,
  ~500–700 KB razem)**: enkodowanie z bufora PCM offline (szybsze niż
  real-time MediaRecordera, deterministyczne rozmiary), dekodowanie
  ramek Opus z kontenera WebM (demuxer WebM własny, ~100 linii —
  kontener przy jednym strumieniu audio jest trywialny). Safari
  zgłasza wtedy caps bit5 = 1 i ma **pełną drabinkę hybrydową
  16.5 identyczną jak Chromium/Firefox** — zero degradacji.
  Koszt: jeden artefakt WASM więcej w paczce (w bundle'u jak
  Codec2 — decyzja 24). Spike kompilacji libopus **zamknięty
  2026-09-19** (spike 12): libopus.a 545 KB, opus_demo.wasm 387 KB
  (docelowy minimalny moduł enc+dec: ~500–700 KB szacunek
  utrzymany), enkoder i dekoder WASM **bajt-w-bajt identyczne z
  native**; zmierzony strumień 6 kbps VBR voip = śr. 5,46 kb/s
  (3,1 s mowy → 2 117 B payloadu, budżet 2 306 B — mieści się
  z zapasem). Uwaga: ta sama ścieżka libopus-WASM może zastąpić
  MediaRecorder także na Chromium/Firefox, jeśli spike e2e pokaże
  problemy z VBR — opcja, nie wymóg.
- Pozostaje bez zmian: Codec2-WASM jako ścieżka 2,5–10 s na wszystkich
  przeglądarkach; AVIF decode Safari 16.4+; AVIF encode przez nasz
  WASM niezależny od Safari.
- **Zweryfikowane w przeglądarkach (2026-09-19, Chromium 151 /
  Firefox 156)**: MediaRecorder honoruje audioBitsPerSecond 6000
  (2 s ≈ 1,8 KB, 5 s ≈ 3,8–4,1 KB z kontenerem WebM); WebCodecs
  AudioEncoder opus 6k wspierany w obu; decodeAudioData dekoduje
  WebM/Opus w obu; dekodowanie AVIF natywne w obu.
- ~~Wariant MVP~~ — **UCHYLONY decyzją 25 (2026-09-19)**: żadnych
  wariantów MVP; pełny zakres (ToS + VoS hybryda + IoS AVIF/WebP)
  wchodzi od razu, w jednym bundle'u.

## 17. Zachowanie linii i UX (normatywne)

L1–L11 + D1–D4 — bez zmian, dotyczą obu modułów:

| # | zachowanie |
|---|---|
| L1 | Linia z markerem ZAWSZE znika z ekranu i z logów sesji. Dotyczy wszystkich ramek (MSG — TEXT i VOICE — PAIR_*, RESET_NOTIFY) |
| L2 | Marker obecny, nagłówek zdeformowany → linia też znika |
| L3 | Po odszyfrowaniu TEXT: treść do popupu + notka „X szepcze do Ciebie tajemniczą wiadomość"; po odszyfrowaniu VOICE: odtworzenie + wpis w popupu + ta sama notka (16.8) |
| L4 | Jawny szept (bez markera) → linia nietknięta; kontakt z checkbox-OFF → lustro do popupu |
| L5 | Deszyfracja niedoszła → fail-open: oryginalne linie wracają na ekran (reprint) |
| L6 | Timeout reassembly: ToS → zachowane części pokazywane; IoS → zero podglądu części, jeden wpis w historii: „Rozmówca wysyłał Ci obraz, ale nie dotarł w całości. Poproś o ponowne wysłanie."; VoS (od v1.8 składa — V1) → analogiczny wpis: „Rozmówca wysyłał Ci głosówkę, ale nie dotarła w całości. Poproś o ponowne wysłanie." |
| L7 | Echo własne: dopasowanie po msgId i kontakcie → techniczna korelacja notki raz na wiadomość, linia znika; echo nie zmienia lokalnego wyniku |
| L8 | Echo kontrolki → techniczna korelacja, linia znika, zero notki i zero zmiany wyniku |
| L9 | Obce echo z markerem → zostaje widoczne, kolorowane całe |
| L10 | Checkbox „Szyfruj szepty" per kontakt dotyczy tylko ToS; VoS i IoS zawsze szyfrowane — przy checkbox-OFF klik w kontrolkę VoS/IoS otwiera prompt włączenia (decyzja 27) |
| L11 | Wpis „Historia wyczyszczona na żądanie rozmówcy (timestamp)" jako linia info |

D1: ramki parowania maskowane jak szyfrogram. D2: desync = reprint +
notka + „Napraw szyfrowanie". D3: kontrolki wewnętrzne — skutek
czysto w popupie. D4: deszyfracja: kontakt po nadawcy, fallback
pętla po kontaktach, potem grace. **D5 (2026-09-19): dwa warianty
czyszczenia historii** — „Wyczyść u siebie" (czysto lokalne: czyści
popup ze wszystkich modalności, głosowi kasuje bitstreamy z RAM,
**nic nie wysyła na drut**) oraz „Wyczyść rozmowę" (lokalnie +
ramka WIPE_HISTORY do rozmówcy). Wipe zdalny jest best-effort:
uczciwy klient wykonuje go automatycznie, zmodyfikowany może
zignorować — UI nigdy nie sugeruje gwarancji skasowania u rozmówcy.

## 18. Wektory testowe (known-answer)

TV-1…TV-7 z WIRE-v2 pozostają wiążące dla części wspólnej (X25519,
HKDF, SAS, MSG z TEXT) — przeniesione bez zmian:

### TV-1: X25519 — RFC 7748 §6.1

```
alice priv: 77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a
alice pub:  8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a
bob priv:   5dab087e624a8a4b79e17f8b83800ee66f3bb1292618b6fd1c2f8b27ff88e0eb
bob pub:    de9edb7d7b7dc1b4d35b61c2ece435373f8343c85b78674dadfc7e146f882b4f
shared:     4a5d9d5ba4ce2de1728e3bf480350f25e07e21c947d19e3376f09b3c1e161742
```

### TV-2: efemeryczne klucze testowe (deterministyczne)

```
privA = SHA256("arkszept v2 test scalar A")
      = 3c9c5c8efa63311aa4feacac1be8896e5bc99869b41e01c113e4965717d93be9
privB = SHA256("arkszept v2 test scalar B")
      = bdb470fece107e89397617dbf82cdbffd924e00a798e5f19c663ac102700795d
pubA  = 37a77b756410336f01aa90752ae9d02a73c66c02eef67538ab62494c220aef24
pubB  = a780273fb75779136f2274db232d6a7ab22fb4f2f609e23fcaa0127051edf965
shared = efa2426a3c3b2042eb619e91d0f8028fa323a363f1acb95d70e1cb9ca15fd039
pubA < pubB leksykograficznie, wiec LO = A, HI = B
ctx = "AS2" ‖ pubA ‖ pubB
```

### TV-3: wyprowadzenie kluczy

```
PRK    = 28f9a114c681cc6f40da160fe3d0d3467a7c68d1cddd0b2ca63daf82245910ca
kLO2HI = d8fdf5171be489bbcbef750b15182990597c8467e09d471ac60c6d33664088a3
kHI2LO = 8570661a7d8c9ead02bf449f59f43378d1c2e17d8e5805cee557592231f8bdd4
```

### TV-4: liczby weryfikacyjne

```
fp8 = 85de34495df33b9e
SAS = 4270 3385 4051 5262
```

### TV-5: kompletna wiadomość MSG z TEXT, A→B (LO→HI), licznik = 7

```
plaintext (hex) = 00 7a61c5bcc3b3c582c4872067c499c59b6cc485206a61c5bac584
klucz  = kLO2HI (TV-3)
nonce  = 000000000000000000000007
AAD    = 02030000000000000007
ct+tag = baad0b1f4c4c88b395eb626de1f778d8e1b1b9111245ec147abe007dd3ec9cfa9ec249eedcf2ffeca4bdc5
payload szeptu (1 fragment, 97 znaków):
123ABDAAHABABAMAAAAAAAAAAAB52VUFR6TCMRCZZL23CNXQ7O6GY4GY3SEISIXWBI6V6AB65H3E47KPMESPO3TZP73FEXXCQ
```

### TV-6a/6b: ramki PAIR z caps (przeliczone 2026-09-19, caps = 0x0F)

Format v3: PAIR_OFFER 34 B = typ ‖ pub ‖ caps; PAIR_ACCEPT 42 B =
typ ‖ pub ‖ echo8 ‖ caps. Wektory wygenerowane deterministycznie z
`wire.js` (buildPairOfferFrame / buildPairAcceptFrame + armorPayload,
msgId = "AAA") na kluczach TV-2; caps = 0x0F (bit0 VoS + bit1 IoS +
bit2 IoS-AVIF + bit3 VoS-Opus — pełne możliwości w chwili generacji;
wektor historyczny, bit3 od v1.7 niewykorzystany; parser bierze caps
surowo, więc bajt caps w wektorze nie wymaga przeliczenia).

TV-6a — PAIR_OFFER (A → B):

```
hex (34 B) =
0137a77b756410336f01aa90752ae9d02a73c66c02eef67538ab62494c220aef240f
  typ  = 01
  pubA = 37a77b756410336f01aa90752ae9d02a73c66c02eef67538ab62494c220aef24
  caps = 0f
payload szeptu (1 fragment, 68 znaków):
123ABDAAAABABAE32O63VMQIDG3YBVKIHKKXJ2AVHHRTMALXPM5JYVNRESTBCBLXSIDY
```

TV-6b — PAIR_ACCEPT (B → A; echo8 = pubA[0:8]):

```
hex (42 B) =
02a780273fb75779136f2274db232d6a7ab22fb4f2f609e23fcaa0127051edf96537a77b756410336f0f
  typ   = 02
  pubB  = a780273fb75779136f2274db232d6a7ab22fb4f2f609e23fcaa0127051edf965
  echo8 = 37a77b756410336f
  caps  = 0f
payload szeptu (1 fragment, 81 znaków):
123ABDAAAABABAKTYAJZ7W5LXSE3PEJ2NWIZNNJ5LEL5U6L3ATYR7ZKQBE4CR5X4WKN5HPN2WIEBTN4HQ
```

Parser musi odtworzyć typ/pub/caps/echo8 dokładnie z tych bajtów;
ramka PAIR bez bajtu caps (33 B / 41 B — format WIRE-v2) jest
odrzucana (twarda cesura, pkt. 0).

### TV-V1 (plan F1/F2): ramka VOICE — golden vectors

- znany bitstream Codec2 (z deterministycznego enkodera, tryb 1),
  caption „atakujemy" (UTF-8 z ogonkami), duration — spakowana ramka
  0x03 musi odtworzyć bajty dokładnie;
- roundtrip kodeka: referencyjny PCM 8 kHz → c2enc (tryby 0–3) →
  c2dec → porównanie z referencją. **Zweryfikowane 2026-09-19**:
  enkoder WASM = bajt-w-bajt z natywnym (wektory enkodera twarde);
  dekoder WASM różni się ±1–2 LSB → referencja dekodera = build WASM
  z repo testów albo porównanie z tolerancją ±2 na próbkę;
- walidacje V1–V6: partCount=7 z VOICE → odrzut; duration>30000 →
  odrzut; codec_id=77 → wpis nieobsługiwany; caps bit0=0 → brak
  wysyłki (test po stronie nadawcy); wielofragmentowy VOICE (2–6)
  → składanie per tier (golden vectors W4); multicast z nagraniem
  >10 s → odrzut V5 po stronie nadawcy; cooldown V6: wysyłka po
  pełnym cyklu licznika, druga akcja (mic po file i odwrotnie)
  zablokowana do końca licznika;
- codec_id 6 (Opus-diet): enkodery Opus (MediaRecorder/libopus-WASM)
  nie są deterministyczne między przeglądarkami — golden vector dla
  kontenera: znane pakiety → packOpusDiet → unpackOpusDiet → te same
  pakiety bajt w bajt; parser ramki VOICE ze znanymi bajtami diet →
  sparsowany rekord (codec_id, duration, caption); dekodowanie
  natywne po mux-z powrotem do WebM, pokryte e2e fake-mic.
  codec_id 4 (legacy WebM): wycięty w v1.7 — parser zwraca „nieznany
  kodek", produkcja traktuje ramkę jak nieobsługiwany format.
  Dla ścieżki libopus-WASM (Safari, decyzja 23): enkoder libopus
  JEST deterministyczny — złoty wektor `op6_wasm.bit` (6 kbps voip,
  3 377 B / 3,1 s mowy) w `docs/arkszept-wasm/wektory/`,
  WASM == native bajt-w-bajt (spike 12).

## 19. Podsumowanie zmian nazewnictwa i funkcji

| obszar | WIRE-v2 | ArkSzept v1 |
|---|---|---|
| nazwa protokołu | WIRE-v2 | ArkSzept v1 (moduły ToS + VoS) |
| ramki PAIR_* | pub / pub+echo | pub+caps / pub+echo+caps |
| caps | — | bit0 VoS, bit1 IoS, bit2 IoS-AVIF, bit5 VoS-Opus-diet (bit3 legacy niewykorzystany od v1.7) |
| ramki wewnętrzne | TEXT, WIPE_HISTORY, UNPAIR | + VOICE (0x03), + IMAGE (0x04) |
| moduły | (tekst) | ToS + VoS + IoS |
| transport | CHUNK_SIZE 1800 (1125 B/linia) | CHUNK_SIZE 3736 (2335 B/linia) — limit 4096 zmierzony, sufit 3800 |
| obrazy | — | IoS: ≤6 linii (13 978 B ≈ 14,0 KB), 1-do-1, AVIF + fallback WebP (caps bit2), EXIF strip, TTL jak tekst |
| kompatybilność z v2 | — | brak (twarda cesura, decyzja ownera) |
| fragmentacja | dowolna | ToS: dowolna; VoS: zakazana (V1) |
| stan kontaktu | — | + caps rozmówcy (persistowane) |
| audio | — | hybryda: Opus-diet + Codec2 WASM 3200/2400 w nadawczej drabince (1300 i 700C odbiór/dekodowanie); 700C obsługiwane na odbiorze |
| UI | UI-v2.md | + Szeptofon: podgląd, jakość, multicast; + „Załącz obraz" |
| wektory | TV-1…TV-7 | TV-6a/6b przeliczone (caps 0x0F); + TV-V1 |

## 20. Decyzje ownera zamknięte (2026-09-18/19)

1. Nazwy: ArkSzept / ToS / VoS; kryptonim modułu SZMER; kontrolka
   Szeptofon.
2. Brak kompatybilności wstecznej z WIRE-v2 — twardy bump.
3. VoS: jedna głosówka = jedna linia szeptu (brak fragmentacji głosu).
   **Unieważniona decyzją 29 (v1.8, 2026-10-01)** — głosówka
   fragmentowana per tier; zapis historyczny.
4. Auto-dobór kodeka po długości nagrania, cap 10 s; użytkownik nie
   wybiera kodeka. (Drabinka zmieniona decyzją 16. Cap per tryb —
   30 s solo / 10 s multicast — decyzja 29, v1.8.)
5. Caption w ramce (≤100 B, wspólny budżet z audio).
6. Klik-start/klik-stop zamiast hold-to-record; podgląd z odsłuchem
   dekodowanego bitstreamu obowiązkowy przed „Wyślij".
7. Autoplay odbioru domyślnie ON (toggle); głosówki RAM-only;
   replay dowolny w ramach sesji (bez licznika, 2026-09-19);
   „wycisz głos od kontaktu" lokalne.
8. Kodek: Codec2 LGPL jako osobny artefakt WASM + NOTICE; wyjątek od
   zasady cross-client dla VoS (caps bit0).
9. Flood-limity Arkadii: nie bramka — VoS generuje ruch krótkiego
   szeptu tekstowego; obserwacja przy okazji spike'a, bez pomiaru
   blokującego.
10. Runda VoS: wyłącznie Dargoth; porty (Mudlet/WWW/mudlet-web)
    później, po portach ToS na te klienty.
11. IoS (2026-09-18): osobna kontrolka „Załącz obraz", jedna
    wiadomość = jedna modalność; auto-dobór rozmiaru/kompresji do
    budżetu (drabinka); whitelist avif/webp/jpeg/png (SVG/GIF zakazane,
    AVIF animowany zakazany); normatywny re-encode (EXIF strip);
    caps bit1.
12. IoS: wyłącznie 1-do-1 (brak multicastu obrazów — flood bez
    wartości dodanej).
13. IoS: twardy cap 6 linii (początkowo 5, podniesione po porównaniu
    wizualnym); cooldown 120 s globalnie. Budżet bajtowy capa rośnie
    z CHUNK_SIZE: 13 978 B (~14,0 KB) po decyzji 15 (korekta narzutu
    v1.1).
14. TTL: obejmuje obrazy (mechanika F9, persistencja z TTL); NIE
    obejmuje głosu (VoS efemeryczny z założenia). Natomiast
    WIPE_HISTORY obejmuje głos (korekta 2026-09-19): wipe kasuje
    wpisy głosówek i ich bitstreamy z RAM natychmiast.
15. Transport (2026-09-19): limit wejściowy Arkadii zmierzony sondą
    `powiedz` (4096 B/linię; 4090 przechodzi, 10 000 ginie po cichu).
    Sufit konstrukcyjny 3800 znaków na komendę → CHUNK_SIZE 3736
    (2335 B/linia). Zaokrąglanie w dół, margines ~296 B.
16. VoS (2026-09-19): drabinka hybrydowa — Opus 6k voip (natywny,
    WebM) dla ≤2,5 s, Codec2 3200/2400/1300 (WASM) dla ≤5,7/7,6/10 s.
    Codec2 700C (`codec_id 3`) poza drabinką nadawcy; odbiór i
    dekodowanie pozostają obsługiwane (doprecyzowanie 2026-11-08).
    Odrzucone alternatywy: Lyra/EnCodec, MELPe, Speex, AMR-NB
    (pkt. 16.9). Próbki odsłuchowe w deliverables.
    **Korekta 1.2.0 (2026-12-17):** 1300 wypada z drabinki nadawczej
    (receive-only, decyzja jakościowa ownera); nadawcza drabinka kończy
    się na 2400 — pkt. 16.5.
17. IoS (2026-09-19): AVIF jako format podstawowy (enkoder WASM
    libaom u nadawcy, dekodowanie natywne u odbiorcy), WebP jako
    fallback negocjowany caps bit2 — drabinka dopasowana do formatu
    (pkt. 15.4). Wybór per kontakt.
18. Wipe (2026-09-19): dwa warianty — „Wyczyść u siebie" (lokalny,
    bez ramki) i „Wyczyść rozmowę" (lokalny + WIPE_HISTORY, obie
    strony, best-effort). Oba kasują wszystkie modalności; głosowi
    dodatkowo bitstreamy z RAM natychmiast.
19. VoS: wejście plikowe (2026-09-19) — Szeptofon przyjmuje plik
    audio (mp3/wav/ogg/flac/m4a — wszystko, co decodeAudioData)
    obok nagrywania z mikrofonu; ten sam pipeline: trim, cap 30 s/10 s
    per tryb (decyzja 29), drabinka, podgląd, [Wyślij]. IoS analogicznie: wejście = dowolny
    obraz dekodowalny przez przeglądarkę (15.5).
20. Limit `szepnij` (2026-09-19): przyjmujemy równy limitowi
    `powiedz` (4096 B) bez osobnego pomiaru; sufit 3800 i CHUNK_SIZE
    3736 zostają jak są — margines ~296 B pokrywa ewentualną
    różnicę. Kontrolna próba przy pierwszym live-teście.
21. Flood-pacing (2026-09-19): nie jest bramką. VoS/ToS = 1 linia
    na wiadomość (przy 2335 B/linię ~100% wiadomości), IoS ≤6 linii
    + cooldown 120 s globalnie. Bez pomiaru, bez obserwacji
    blokującej.
22. GMCP (2026-09-19): weryfikacja wyłącznie z kodu (tjurczyk/arkadia
    + TeamManager Dargotha) — GMCP w grze nie zmienia się od lat;
    test na żywo pominięty.
23. Safari/iOS (2026-09-19): **pełna kompatybilność VoS** — Safari
    dostaje libopus-WASM (enkoder + dekoder, ~500–700 KB, w bundle'u
    wg decyzji 24) zamiast degradacji; caps bit5 = 1, pełna drabinka
    hybrydowa jak na Chromium/Firefox. Demuxer WebM własny
    (trywialny przy jednym strumieniu). IoS na Safari bez zmian
    (AVIF decode 16.4+, encode przez nasz WASM).
24. Dystrybucja WASM (2026-09-19): **wszystkie artefakty WASM w
    ZIPie plugina** — AVIF enc (3,49 MB) + Codec2 (54+68 KB) +
    libopus (~500–700 KB docelowy moduł) + glue JS. Bez CDN, bez
    lazy-loadu, bez zależności zewnętrznych: jedno pobranie,
    wszystko offline. Rozmiar paczki ~4,5–5 MB akceptowany
    świadomie („raz ściągną i tyle"). Spike 8 zamknięty tą decyzją.
25. Zakres (2026-09-19): **żadnych wariantów MVP** — pełny scope
    protokołu (ToS + VoS hybryda Opus/Codec2 + IoS AVIF/WebP +
    pełna kompatybilność Safari) implementowany od razu, w całości.
    Uchyla wcześniejszą notkę MVP z pkt. 16.9.
26. Multicast VoS (2026-09-19): **kodek dobierany per odbiorca** —
    każdy dostaje najlepszy wariant zgodny z jego caps i drabinką
    16.5 (bit5 = 0 → wariant Codec2 zamiast Opus-diet); nadawca enkoduje
    co najwyżej 2 warianty jednej głosówki i grupuje odbiorców
    (pkt. 16.6 pkt 6).
27. Bramka checkbox-OFF (2026-09-19): VoS i IoS działają wyłącznie
    przy włączonym szyfrowaniu kontaktu; ToS działa z i bez. Klik w
    kontrolkę VoS/IoS przy checkbox-OFF → prompt: „Głosówki i obrazy
    działają tylko z włączonym szyfrowaniem. Włączyć szyfrowanie dla
    tego kontaktu?" — [Włącz i kontynuuj] / [Anuluj] (wariant B;
    pkt. 14, L10).
28. Cooldown IoS (2026-09-19): persistowany timestamp w
    `arkszept.v3.ios.cooldown` (reload nie resetuje licznika);
    clampy: timestamp z przyszłości → pełne 120 s, uszkodzony wpis →
    brak cooldownu (fail-open) — pkt. 15.3 I2.
29. VoS-6linie (2026-10-01, fala W): głosówka fragmentowana per tier
    liczby odbiorców (pkt. 16.3 V1: 1→6, 2→3, 3→2, ≥4→1 linie),
    cap czasu 30 s solo / 10 s multicast (V5), cooldown globalny
    120 s obejmujący mikrofon i plik (V6), cesura twarda bez bitu
    caps (peer < 4.0.0 = błąd protokołu z notką; precedens W7).
    700C (`codec_id 3`) pozostaje poza drabinką nadawcy we
    wszystkich tierach — limit 10 s multicastu sprawia, że 1300C
    zawsze wystarcza. Odbiór i dekodowanie 700C pozostają bez zmian.
    **Korekta 1.2.0 (2026-12-17):** również 1300 (`codec_id 2`) poza
    drabinką nadawcy (receive-only) — worst-rung cap 2400 wystarcza;
    świadomie zaakceptowane skrócenie capów: telepatia 26 480 →
    15 460 ms, multicast N≥4 10 000 → 7 680 ms.

## 21. Otwarte punkty spike'owe (fala 0, przed kodem)

1. ~~WASM Codec2~~ — **ZAMKNIĘTE 2026-09-19**: codec2 buduje się
   Emscriptenem 6.0.9 (haczyk: codebooki generować natywnie, potem
   kopiować do buildu wasm — udokumentowane); c2enc.wasm = 54 KB,
   c2dec.wasm = 68 KB; **enkoder bajt-w-bajt identyczny z natywnym**
   (wszystkie 4 tryby), dekoder ±1–2 LSB (niesłyszalne). Golden
   vectors enkodera bezpieczne; dekoder = tolerancja albo
   referencja-WASM (TV-V1).
2. ~~Fake-mic w Playwright e2e~~ — **ZAMKNIĘTE 2026-09-19**:
   Chromium z flagami `--use-fake-device-for-media-stream
   --use-file-for-fake-audio-capture=fakemic.wav
   --use-fake-ui-for-media-stream`; getUserMedia honoruje
   constraints, MediaRecorder 6k nagrał 2,88 s / 2581 B z pliku
   WAV (RMS 0,135 — sygnał realny, nie cisza). Automatyka
   red→green dla audio potwierdzona.
3. ~~GMCP drużyny~~ — **ZAMKNIĘTE 2026-09-19 (decyzja 22)**:
   struktura zweryfikowana z kodu `tjurczyk/arkadia` +
   TeamManager Dargotha (`gmcp.objects.data`: team/avatar/desc).
   Sprawdzenie na żywo pominięte decyzją ownera.
4. ~~Pomiar limitu linii~~ — **ZAMKNIĘTE 2026-09-18**: limit 4096 B,
   CHUNK_SIZE 3736 (pkt. 4 specu, decyzja 15). Założenie, że `szepnij`
   ma ten sam limit — zaakceptowane decyzją 20; kontrolna próba przy
   pierwszym live-teście, bez blokerów.
5. ~~CSP vs WASM~~ — **ZAMKNIĘTE 2026-09-19**: arkadia.rpg.pl i
   delwing.github.io serwują ZERO nagłówków CSP; Dargoth już dziś
   uruchamia WASM (esbuild-wasm przy imporcie pluginów ZIP);
   pluginy wykonują się jako moduły ES z blob: URL. Ryzyko
   rezydualne: przyszłe dodanie CSP przez hosting — notatka, nie
   bloker.
6. ~~IoS pacing~~ — **ZAMKNIĘTE (decyzja 21)**: flood nie jest
   bramką; 120 s cooldown + ≤6 linii/obraz + 1 linia na głos/tekst.
7. ~~IoS czytelność~~ — **ZAMKNIĘTE oglądem 2026-09-19**
   (probki-ios/): tekst gry czytelny od 480px w górę; przy AVIF
   start od 800px.
8. ~~AVIF-WASM~~ — **ZAMKNIĘTE 2026-09-19**: artefakt
   `avif_enc.wasm` = 3,49 MB (wariant MT wymaga COOP/COEP —
   niedostępne, zostaje single-thread); encode 359×800 q30 = 0,84 s
   @ speed 8 (desktop; ×3–4 na słabym telefonie ≈ 3 s, mieści się).
   Decyzja dystrybucji: **bundle w ZIP** (decyzja 24) — bez CDN,
   bez lazy-loadu.
9. ~~Opus przez MediaRecorder~~ — **ZAMKNIĘTE 2026-09-19**:
   audioBitsPerSecond 6000 honorowane (Chromium 151, Firefox 156);
   narzut WebM ~150–250 B; próg 2,5 s ma margines do budżetu 2305 B.
10. Jakość Opus 6k vs Codec2 3200 — **ZAMKNIĘTE odsłuchem
    2026-09-19** (próbki w deliverables; Opus wyraźnie lepszy przy
    ≤2,5 s — stąd hybryda).
11. ~~WebCodecs AudioEncoder~~ — **ZAMKNIĘTE 2026-09-19**: opus 6k
    wspierany w Chromium 151 i Firefox 156. Ścieżka plikowa VoS bez
    real-time możliwa; fallback (MediaStreamDestination) zostaje jako
    opcja awaryjna.
12. ~~libopus-WASM dla Safari~~ — **ZAMKNIĘTE 2026-09-19**:
    libopus skompilowane Emscriptenem 6.0.9 (haczyk:
    `-DOPUS_BUILD_PROGRAMS=ON` + `-sNODERAWFS=1`). Artefakty:
    libopus.a 545 KB (do linkowania minimalnego modułu),
    opus_demo.wasm 387 KB (referencja). **Enkoder WASM bajt-w-bajt
    identyczny z native** (tryb voip 6 kbps, bitstream 3 377 B na
    3,1 s mowy); **dekoder WASM bajt-w-bajt identyczny**. Zmierzony
    strumień: śr. 5,46 kb/s → 2,5 s ≈ 1 700 B payloadu (budżet
    2 305 B — margines ~600 B). Złoty wektor `op6_wasm.bit`
    zachowany do TV-V1. **Domknięte 2026-09-19:** minimalny
    moduł enc+dec zbudowany — `arkszept_opus.wasm` 344 854 B + glue
    ESM (poniżej szacunku 500–700 KB) + własny muxer/demuxer WebM
    (`webm.js`). Enkoder i dekoder modułu bajt-w-bajt zgodne z
    `opus_demo.wasm` (155/155 pakietow; dekodowanie `op6_wasm.bit`
    identyczne); muxowany WebM dekodowany przez `decodeAudioData`
    Chromium 151 i ffmpeg (pre-skip 312 przycinany); demuxer czyta
    WebM z MediaRecordera (pakiety 60–70 ms → cap dekodera 5760
    próbek). Artefakty i receptura: `docs/arkszept-wasm/`
    (`opus-modul/` + README).

## 19. Formy imienia, edycja kontaktu, gating i nośnik telepatii (v1.2)

Parsery komend Arkadii są czułe na przypadek: `szepnij` bierze
celownik (`szepnij andrzejowi`), `pomysl do` — dopełniacz
(`pomysl do andrzeja`; komenda zweryfikowana na żywej grze w v1.3,
wcześniej błędnie `w myslach do`), echo szeptu wraca z dopełniaczem
(`Szepczesz do andrzeja: ...`), echo telepatii — z kapitalizowanym
dopełniaczem i doklejoną kropką (`Myslisz do Andrzeja: ...`),
odbiór szeptu i telepatia lokalna niosą mianownik, a telepatia
zdalna — dopełniacz nadawcy (`W twoim umysle rozbrzmiewa glos
andrzeja: ...`). Wtyczka NIGDY nie zgaduje odmiany — wszystkie formy
wpisuje gracz.

Reguły (twarde):

- Kontakt = trzy formy: **mianownik (imię), dopełniacz, celownik** —
  wszystkie wymagane przy dodawaniu (gracz wpisuje raz); formularz
  prowadzi placeholderami „Imię / Dopełniacz / Celownik" (kolejność
  przypadków w języku polskim).
- Walidacja formularza jest zbiorcza: pusty lub częściowy submit
  wypisuje WSZYSTKIE braki i niepoprawne wartości naraz.
- **Gating**: każda funkcja zależna od przypadka (wysyłka, parowanie,
  akceptacja, unpair, reset, wipe, delete) sprawdza formy wymagane
  przez swój nośnik PRZED jakąkolwiek wysyłką; przy braku wypisuje
  wszystkie brakujące formy w statusie i historii, ze wskazaniem
  naprawy (menu ⋮ → Edytuj kontakt). Żadna komenda nie wychodzi do
  gry z brakującą formą.
- Loader tolerancyjny: wpis z brakującą/niepoprawną formą zostaje na
  liście z pustą formą (`""`) — odpada tylko wpis bez poprawnego
  imienia. Braki dopilnowuje gating.
- **Edycja kontaktu** (menu ⋮ → Edytuj kontakt): edytowalne
  dopełniacz + celownik (MG może zmienić odmianę imienia — edycja
  zamiast usuń+dodaj, bo to drugie zabija parowanie). Mianownik jest
  nieedytowalny: maszyna v2 jest snapshotowana pod imię, zmiana imienia =
  nowy kontakt.
- **Dirty guard**: opuszczenie brudnego formularza (przełączenie
  kontaktu, menu ⋮, Escape, zamknięcie okna) wyświetla pasek
  „Masz niezapisane zmiany." z [Zapisz][Odrzuć][Wróć] — żadna zmiana
  nie ginie po cichu.

Nośnik telepatii:

- Komenda: `pomysl do <dopełniacz> <payload>` (v1.3, zweryfikowana na
  żywej grze; wymaga aktywnej euforii u postaci); opancerzenie i
  budżety identyczne jak szept (prefiks o 2 znaki dłuższy — kryje
  margines budżetu 3800).
- **Wysyłka telepatią = wybór nośnika per kontakt** (chip w nagłówku
  rozmowy, domyślnie szept). W3a (2026-09-24, decyzja ownera): master
  toggle wysyłki usunięty — nośnik jest **sesyjny** (nie persistuje;
  reload klienta wraca na szept, bo telepatia to czasowy bonus w grze).
  **Odbiór telepatii działa zawsze**, niezależnie od nośnika wysyłki.
- Wzorce odbioru: zdalny `W twoim umysle rozbrzmiewa glos
  <dopełniacz>: <tresc>` (nadawca rozwiązywany indeksem odwrotnym
  dopełniacz→kontakt; kolizję form rozwiązuje krypto w pętli D4),
  lokalny `<mianownik> koncentruje sie przez chwile, a w twoim
  umysle rozbrzmiewa (jej|jego) glos: <tresc>`.
- **Echo telepatii (v1.3)**: `Myslisz do <Dopełniacz>: <tresc>.` —
  gra kapitalizuje formę i dokleja kropkę, więc dopasowanie
  wyłącznie po markerze ramki na początku payloadu (jak szept).
  Echo służy wyłącznie technicznej korelacji notki „Telepatia do X:
  tajemnicza wiadomość" i usunięciu dopasowanej linii. Brak echa nie
  jest błędem i nie zmienia wyniku; nie ma oczekiwania na odbiorcę.
- Błędy komend rozpoznane przez serwer dopasowywane kontekstowo
  (okno 3 s po własnej wysyłce; poza oknem zero reakcji): bieżąca
  operacja kończy się lokalnym niepowodzeniem zgodnie z §3.1, linia
  znika z ekranu, kolejne linie nie są wysyłane, a szkic pozostaje
  dostępny. `Szepnij komu co?` / `Slucham?` → komunikat generyczny;
  `Wydaje sie, ze nikt cie nie uslyszal.` → „serwer odrzucił przekaz";
  `Pomysl sobie [co] ?` → „telepatia nieaktywna (euforia wygasła?)"
  (gra odpowiada tak samo przy braku euforii i złej składni — v1.3,
  logi z gry). Rozpoznany błąd serwera jest lokalnym niepowodzeniem
  operacji, a nie pomiarem dostępności odbiorcy.
- **Wygasniecie euforii** (v1.3): `Euforia mija, a twoj umysl znowu
  zamyka sie w sobie.` — linia asynchroniczna, NIE jest odpowiedzią
  na wysyłkę: zostaje na ekranie, nie zmienia wyników trwających ani
  zakończonych operacji, pokazuje tylko status informacyjny
  „Telepatia wygasła...".

Limity przekazu telepatii (v1.4, twarde):

- **Przekaz telepatyczny ma limit linii jak przekaz szeptu** (fakt
  z gry: w jednym przekazie mieszczą się ok. 3 linie; zasób
  odnawia się sam — plugin nie modeluje many ani czasu, a wynik
  operacji jest lokalny i zgodny z §3.1; echo nie zmienia wyniku).
- **ToS po telepatii: twardo ≤ 2 linie na wiadomość** (bufor
  bezpieczeństwa pod limit gry). Nadawca liczy ramki PRZED
  wysyłką; przekroczenie = odrzut bez wysyłania czegokolwiek,
  status „Za długie na telepatię — skróć tekst albo przełącz
  nośnik na szept". Limit liczony na ramkach szyfrogramu, nie na
  znakach plaintextu.
- **Obrona odbiorcy**: ramka przybyła telepatią z partCount > 2
  jest ignorowana z notką „Telepatia od X: niezgodna wiadomość
  (zignorowano)" — zero reassembly, zero treści i struktury
  szyfrogramu w notce. Szept pozostaje bez capu (partCount ≤ 1023
  jak w pkt. 4).
- **Parowanie wyłącznie szeptem** (osoba na lokacji): oferta i
  akceptacja idą `szepnij` niezależnie od nośnika ustawionego na
  kontakcie; gating pairingu wymaga celownika. Telepatia nigdy nie
  niesie ramek parowania.
- **VoS po telepatii dozwolony** z budżetem obciętym do capu
  nośnika: tier z pkt. 16.3 V1 liczony od min(tier(N), 2 linie
  telepatii) — głosówka do kontaktu z nośnikiem telepatia nie
  przekracza 2 linii przekazu; jedna głosówka = jeden przekaz.
- **IoS zakazany na telepatii** (obraz to 2–6 linii, pkt. 15.3 —
  ponad przekaz): kontrolka obrazu przy nośniku telepatia
  wyszarzona; ramka IMAGE przybyła telepatią = błąd protokołu
  (ignoruj + nota), symetrycznie z obroną partCount.
- **Multicast zakazany na telepatii** — telepatia jest ściśle 1:1;
  multicast pozostaje wyłącznie na szepcie.
- Wzorzec `W twym umysle dzwieczy (jego|jej) glos: ...` (anonimowy,
  prawdopodobnie kanał MG→gracz) jest świadomie ignorowany — nie
  niesie nadawcy, więc nie może być nośnikiem ramek protokołu.
- Po odszyfrowaniu telepatii gra dostaje własną notkę „Telepatia od
  X: tajemnicza wiadomość" (nie „szepcze").
- Inni gracze nie widzą telepatii cudzych — brak wycieku metadanych.

---

*Niniejszy dokument zamraża: krypto, ramki (z caps), parowanie, SAS,
entropię, kontrakt adaptera, klucze storage, macierz stanów,
zachowanie linii, moduły ToS + VoS + IoS, wektory (TV-6a/6b
przeliczone), formy imienia i nośnik telepatii (v1.2), komendę
`pomysl do`, echo i błędy telepatii oraz linię euforii (v1.3),
limity przekazu telepatii: cap ToS 2 linie, parowanie szeptem,
obronę odbiorcy, zakaz IoS i multicastu na telepatii (v1.4).
Projekt UI: docs/UI-v2.md + sekcje Szeptofon i IoS (do dopisania
w UI-v3 przy fali F3).*
