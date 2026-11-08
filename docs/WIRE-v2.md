# WIRE-v2 — protokół szyfrowanych szeptów arkszept

Wersja dokumentu: 2.2 (2026-09-16)
Status: zrealizowane (fale F2 i późniejsze) — referencja protokołu
drutu, kod zgodny z tym dokumentem (plugin v2.6.x).
**Dokument historyczny (2026-09-22):** aktualnym specem protokołu jest
`ARKSZEPT-v1.md`; „WIRE-v2" to nazwa generacji formatu ramki z okresu
fal F2 (marker 123ABD), nie nazwa protokołu. Rozszerzenia
warstwy klienta (trzy formy imienia, nośnik telepatia i jego limity):
`ARKSZEPT-v1.md` pkt 19.

Protokół v2 oparty o ECDH (X25519) z kluczami efemerycznymi na parowanie.
Czyste cięcie z v1: brak kompatybilności wstecznej, brak migracji. Dokument
definiuje kompletny, przenośny między klientami protokół: silnik krypto,
ramki, parowanie, weryfikację, entropię, maszynę stanów oraz zachowanie
linii spadkobrane z v1. UI jest poza zakresem — każdy klient ma własne.

Klienci docelowi: Mudlet desktop (Lua 5.1), mudlet-web (wasmoon), Dargoth
(JS/TS), oficjalny klient WWW (JS). Silnik musi być implementowalny
w czystym Lua 5.1 bez biblioteki bit i bez WebCrypto — to warunek
cross-client. Konstrukcje dostępne tylko w jednym środowisku są zakazane.

Historia dokumentu:

- 1.0 — pierwsza wersja (stałe klucze instalacji, WIPE kasujący klucze),
- 2.0 — rozdzielenie WIPE_HISTORY/UNPAIR, sole parowania, role z porządku
  kluczy, macierz stan×ramka, inwariant TCP,
- 2.1 — klucze efemeryczne zamiast stałych+solí (forward secrecy
  zakończonych relacji, prostszy ctx), echo oferty w PAIR_ACCEPT,
  pierwszeństwo oferty LO, okno grace na stary klucz odbiorczy, reguły
  oczekujących ofert, self-pair, analiza fake-PA, normatywne zachowanie
  linii spadkobrane z v1.
- 2.2 — korekta L4 (jawny szept od kontaktu zawsze luzem do popupu),
  L10 doprecyzowane (checkbox: RAM-only, domyślnie ON, zmiana ikony
  stanu jako wymaganie), §17: stała etykieta „Sparuj" z adaptacyjnym
  tooltipem, 4 stany tarczy, uikit cross-client; szczegóły w
  docs/UI-v2.md.

## 1. Model zagrożeń

Chronimy przed: **pasywnym czytelnikiem serwera** — osobą z dostępem do
logów/serwera gry, która widzi treści szeptów. Szepty mają być dla niej
nieczytelne. To gra, nie Pentagon.

Własność dodatkowa w v2.1: **forward secrecy zakończonych relacji** —
klucze sesji są efemeryczne i kasowane przy UNPAIR/rotacji; ktoś z
późniejszym dostępem do urządzenia + logami serwera nie odtworzy
rozmów sprzed zakończenia parowania.

Świadomie POZA zakresem:

- aktywny MITM podczas parowania (akceptowany; mitygowany opcjonalną
  weryfikacją liczbową poza grą — pkt. 8). Uwaga: wstrzyknięcie
  sfałszowanego PAIR_ACCEPT przez serwer (aktywny atak bez kliku
  człowieka po stronie B) jest wykrywalne dwiema drogami: (a) przy
  próbie weryfikacji SAS — druga strona nie ma sesji, nie ma czego
  porównać; (b) druga strona dostaje szyfrogram bez sesji i jej UI
  zgłasza desync. Obie ścieżki głośno ujawniają atak,
- kompromitacja końcówki (klient, konto, komputer użytkownika),
- kanały boczne implementacji (timing, branch w arytmetyce),
- ukrywanie faktu istnienia komunikacji (metadane: kto do kogo szepcze,
  widać na serwerze niezależnie od szyfrowania).

## 2. Zgodność z regulaminem Arkadii

Zasada (Zasady pkt 2): gracz musi mieć pełną świadomość faktu wysłania
oraz dokładnej treści każdej komendy. Wniosek protokołowe:

**ZERO auto-send.** Każda ramka opuszcza klienta wyłącznie w wyniku
świadomej akcji użytkownika: kliknięcie „Sparuj", „Akceptuj", „Wyślij",
„Wyczyść rozmowę", „Usuń parowanie", „Napraw szyfrowanie". Żadnych
automatycznych odpowiedzi protokołowych (brak ACK, brak auto-RESET,
brak auto-retry). Odebranie ramki, której nie da się przetworzyć,
kończy się komunikatem w UI, nigdy wysyłką.

## 3. Transport

- Jedyny kanał: tekst szeptów gry (`szepnij <celownik> <payload>`).
  Żadnego GMCP w protokole — GMCP jest opcjonalny i różny między
  klientami, szepty tekstowe są uniwersalne.
- Drut jest ASCII. Cała treść zaszyfrowana jest opancerzona base32 —
  dzięki temu szyfrowane szepty przenoszą polskie znaki bez strat
  (payload UTF-8 wewnątrz opancerzenia), inaczej niż jawne szepty.
- Identyfikacja rozmówcy: imię postaci z linii gry (jak v1). Maszyny
  stanów kontaktów są w pełni niezależne per imię.

### 3.1. Opancerzenie

- base32, alfabet RFC 4648: `ABCDEFGHIJKLMNOPQRSTUVWXYZ234567`, bez
  paddingu. Dekoder tolerancyjny: wielkość liter i znaki spoza alfabetu
  ignorowane (jak v1).
- Marker v2: **`123ABD`** (v1 używał `123ABC`; nowy marker odróżnia
  protokoły na drucie).
- Linia szeptu: `MARKER(6) + msgId(3) + partIdx(2) + partCount(2) +
  fragment` — nagłówek 13 znaków, kodowania `enc2`/`dec2` jak v1,
  `partIdx` i `partCount` liczone od 1, `partCount` ≤ 1023.
- Fragment ≤ 1800 znaków base32 (CHUNK_SIZE jak v1).
- `msgId`: 3 znaki base32 = **dolne 15 bitów licznika wiadomości**
  (deterministycznie; v2 nie zużywa entropii per wiadomość). Dla ramek
  spoza sesji (PAIR_*, RESET_NOTIFY): `msgId = "AAA"`.
- Reassembly: maszyna stanu jak v1 (pierwszy fragment ustawia
  partCount, duplikaty ignorowane, timeout kasuje bufor) plus **twardy
  cap 32 otwartych buforów na kontakt** (anty-flood RAM). Klucz bufora =
  nadawca + właściciel postaci + epoka parowania + nośnik + msgId.
  Zawinięcie msgId po 2^15 wiadomościach oraz ponowne użycie counterów
  po rekey/reset nadal mogą spowodować kolizję między epokami, dlatego
  epoka jest częścią klucza. Zmiana epoki unieważnia także stare bufory;
  fragmenty różnych epok nigdy nie składają jednej wiadomości.

## 4. Ramki

Bajt typu zewnętrznego otwiera każdą ramkę (po złożeniu fragmentów,
przed base32-decode):

| typ | nazwa | payload | szyfrowana |
|---|---|---|---|
| 0x01 | PAIR_OFFER | pub oferującego (32B) | nie |
| 0x02 | PAIR_ACCEPT | pub akceptującego (32B) ‖ echo (8B) | nie |
| 0x03 | MSG | licznik (8B BE) ‖ ciphertext ‖ tag GCM (16B) | tak |
| 0x04 | RESET_NOTIFY | pusty | nie |

**echo** = pierwsze 8 bajtów klucza publicznego akceptowanej oferty.
Rozwiązuje jednoznacznie, której oferty dotyczy akceptacja (przy
kluczach efemerycznych każda oferta ma inny priv). 8 bajtów to routing,
nie krypto — pełne puby i tak wiąże ctx.

Ramki wewnętrzne (plaintext wewnątrz MSG, pierwszy bajt):

| typ | nazwa | treść | skutek |
|---|---|---|---|
| 0x00 | TEXT | bajty UTF-8 wiadomości | wpis do historii obu stron |
| 0x01 | WIPE_HISTORY | pusta | historia wyczyszczona **po obu stronach**, klucze nietknięte (semantyka v1) |
| 0x02 | UNPAIR | pusta | materiał kluczowy skasowany **po obu stronach**, kontakt wraca do „niesparowany" |

Uwagi projektowe:

- WIPE_HISTORY i UNPAIR są wewnątrz MSG — uwierzytelnione kluczem
  sesji, niesfałszowalne bez klucza. Nie ma ACK ani statusu dostarczenia
  do rozmówcy; wynik oznacza świadomie wysłaną operację bez rozpoznanego
  błędu serwera, a echo służy wyłącznie technicznej korelacji.
- UNPAIR nie rusza historii — do czyszczenia historii służy
  WIPE_HISTORY. Kolejność nadawcy: poprawne seal i persist → rejestr
  operacji → świadoma wysyłka → **dopiero** lokalne kasowanie kluczy
  (z oknem grace, pkt. 5.6). Błąd seal, persist lub transportu zachowuje
  aktywną sesję. Osobne „Usuń parowanie lokalnie” kasuje stan bez ramki,
  komendy i oczekiwania na echo.
- RESET_NOTIFY jest jawny, bo wysyła się go właśnie wtedy, gdy kluczy
  NIE MA. Fałszywy RESET_NOTIFY może wymusić ponowne parowanie
  (griefing), ale nie złamie poufności — akceptowalne, udokumentowane.
- Odebranie MSG, którego nie da się odszyfrować (brak kluczy albo zły
  tag po próbie także kluczem z grace): komunikat w UI + przycisk
  „Napraw szyfrowanie" (świadome kliknięcie → RESET_NOTIFY + lokalne
  skasowanie stanu kontaktu). RESET_NOTIFY w stanie „niesparowany"
  to no-op.

## 5. Kryptografia

### 5.1. Wymiana kluczy — efemeryczna

X25519 wg RFC 7748 (Montgomery ladder; implementacja referencyjna:
`docs/f0-spike/x25519.lua` w repo testów — zweryfikowana na wektorach
RFC 7748 §6.1, 39–96 ms/scalarmult, F0: GO).

**Brak stałych kluczy instalacji.** Każda strona generuje świeżą parę
kluczy X25519 przy każdej wysyłce PAIR_OFFER i przy każdej akceptacji
w stanie „niesparowany" (wyjątek: pkt. 6, akceptacja skrzyżowanej
oferty używa pubu z własnej wiszącej oferty). Efemeryczny pub jest
sam w sobie świeżą entropią — osobna sól parowania nie jest potrzebna.

### 5.2. Wyprowadzenie kluczy (HKDF-SHA256, RFC 5869)

Role kierunkowe z porządku kluczy publicznych — deterministycznie,
odporne na wyścigi:

```
LO = strona z leksykograficznie mniejszym pub (bajt po bajcie)
HI = strona z większym pub

shared = X25519(priv_wlasny, pub_cudzy)              # 32B
ctx    = "AS2" ‖ pubLO ‖ pubHI
PRK    = HKDF-Extract(salt = 32 bajty zerowe, ikm = shared)
kLO2HI = HKDF-Expand(PRK, info = ctx ‖ "lo2hi",  L = 32)
kHI2LO = HKDF-Expand(PRK, info = ctx ‖ "hi2lo",  L = 32)
fp8    = HKDF-Expand(PRK, info = ctx ‖ "verify", L = 8)   # pkt. 8
```

Strona LO szyfruje kLO2HI, strona HI kHI2LO. Każde parowanie = nowe
efemeryczne puby = nowe ctx = nowe klucze — re-parowanie nigdy nie
reprodukuje pary (klucz, licznik 0), co byłoby katastrofą GCM.

### 5.3. Szyfr wiadomości

AES-256-GCM:

- klucz: kierunkowy (kLO2HI albo kHI2LO),
- nonce: 12B = licznik jako 96-bitowa liczba big-endian (start od 0,
  +1 na wiadomość),
- AAD: `0x02 ‖ 0x03 ‖ licznik(8B BE)`,
- plaintext: ramka wewnętrzna (0x00 ‖ UTF-8, 0x01 albo 0x02),
- ciphertext w ramce MSG: `licznik(8B BE) ‖ ct ‖ tag(16B)`.

Licznik jest jawnie w ramce — utrata wiadomości nie rozjeżdża stron
(dziura w liczniku jest legalna).

### 5.4. Liczniki — reguły twarde

- Nadawca: **inkrementuj i ZAPISZ licznik przed wysłaniem**. Jeśli
  zapis się nie powiedzie — **przerwać wysyłkę** (nigdy „wyślij mimo
  to"); inaczej crash odtworzyłby licznik.
- Odbiorca: akceptuje wyłącznie `licznik > ostatnio_zaakceptowany`
  per klucz (także w oknie grace); po akceptacji zapisuje.
- Licznik nigdy się nie cofa i nie resetuje, póki żyją klucze.
  Nowe parowanie = nowe klucze = liczniki od zera.
- Nadawca może użyć counterów `0..0xffffffff`. Przy
  `nextSend = 0x100000000` kolejny `seal` jest odrzucany przed AES,
  persist i transportem z dokładnym komunikatem: „Nie wysłano. Osiągnięto limit numerów wiadomości dla tego parowania. Sparuj ponownie, aby kontynuować."
  Limit obowiązuje per kontakt, kierunek i epoka parowania; restart go
  nie resetuje. Świadomy rekey przez ponowne parowanie tworzy nowe klucze
  oraz ustawia `nextSend = 0` i `lastRecv = -1`. Nie ma automatycznego rekey.
- DELETE/REACTION zachowują counter uint32 (4B BE), który bez zawijania
  obejmuje cały dozwolony zakres. Format MSG i pozostałych ramek nie
  zmienia się.

### 5.5. Inwariant zmiany kluczy (reguła twarda)

Strona zmienia/kasuje klucze **dopiero po wysłaniu** ramki, która
zmienia klucze u odbiorcy (UNPAIR, PAIR_ACCEPT), a szepty idą po TCP
w kolejności nadania per kierunek. Skutek: ramki zaszyfrowane starymi
kluczami z tego samego kierunku docierają przed ramką zmieniającą
klucze i deszyfrują się poprawnie.

### 5.6. Okno grace na stary klucz odbiorczy (reguła twarda)

Inwariant 5.5 chroni jeden kierunek; wiadomość w locie **z kierunku
przeciwnego** może dotrzeć po naszym przełączeniu kluczy. Dlatego:

- przy każdej zmianie kluczy (rotacja, UNPAIR): stary klucz
  **wysyłkowy** umiera natychmiast, stary **odbiorczy** żyje jeszcze
  w RAM do 120 s (głębokość 1, bez persistencji),
- odebrana MSG: najpierw klucz bieżący; przy złym tagu — stary
  odbiorczy (z własnym licznikiem odbiorczym, reguła monotoniczności),
- po restarcie klienta grace nie istnieje — resztka: zły tag →
  ścieżka desync (zbieżna, udokumentowana),
- grace zamyka także przypadek UNPAIR⊗UNPAIR: skrzyżowane UNPAIR-e
  deszyfrują się wzajemnie w oknie grace i obie strony kończą czysto
  w stanie „niesparowany".

## 6. Ceremonia parowania (2 ramki, zero auto-send)

1. A klika „Sparuj" → generuje efemeryczną parę kluczy → wysyła
   PAIR_OFFER (pub) → stan „oczekuje"; priv oczekującej oferty jest
   persistowany.
2. B widzi ofertę w UI, klika „Akceptuj" → generuje efemeryczną parę
   → wysyła PAIR_ACCEPT (pub ‖ echo pubu A) → liczy klucze sesji
   lokalnie → stan „sparowany".
3. A odbiera PAIR_ACCEPT → dopasowuje echo do oczekującej oferty →
   liczy klucze z WŁAŚCIWEGO privu → stan „sparowany".

Brak trzeciej ramki, brak ACK. Reguły oczekujących ofert (twarde):

- Na kontakt istnieje najwyżej jedna własna oczekująca oferta. Kolejny klik
  „Sparuj" jest odrzucany przed keygen, persist i transportem. Nowa oferta
  wymaga świadomego, lokalnego anulowania poprzedniej; anulowanie nie wysyła
  komendy. Awaria persist przy tworzeniu lub anulowaniu przywraca stan.
- **PAIR_ACCEPT z nieznanym echem → ignoruj** (stara, anulowana lub
  sfałszowana poza echem publicznym oferta). Spóźniona akceptacja anulowanej
  oferty nie tworzy sesji i nie uruchamia automatycznej naprawy; kolejne
  parowanie jest świadome.
- **PAIR_REJECT dotyczy jedynej oczekującej oferty.** Format ramki pozostaje
  bez identyfikatora oferty, ale nie ma heurystyki wyboru spośród wielu
  ofert. Duplikat reject jest ignorowany, a skrzyżowana oferta przychodząca
  pozostaje do świadomej decyzji.
- **Skrzyżowane oferty rozstrzyga pierwszeństwo strony LO**: przy
  wiszącej własnej ofercie przychodzącą (skrzyżowaną) ofertę wolno
  zaakceptować wyłącznie stronie HI; strona LO czeka na akceptację
  własnej oferty. Reguła obowiązuje w silniku, nie tylko w UI —
  deterministycznie dopuszcza dokładnie jedną akceptację, więc
  podwójna akceptacja jest niemożliwa konstrukcyjnie (pkt. 12).
- **Akceptując skrzyżowaną ofertę, PAIR_ACCEPT nosi pub z własnej
  wiszącej oferty** (nie świeży keypair) — obie strony liczą ten sam
  ctx, nic nie zostaje wiszące.
- **Self-pair zakazany**: pub rozmówcy == własny pub → silnik odmawia
  (komunikat UI, zero ramki). Równe puby dawałyby jeden klucz
  kierunkowy i kolizję nonce.

Re-parowanie (PAIR_OFFER w stanie „sparowany") = dokładnie ta sama
ceremonia: nowy keypair, nowe klucze, liczniki od zera, flaga
weryfikacji kasowana po obu stronach. Do czasu PAIR_ACCEPT stara sesja
działa nieprzerwanie; po przełączeniu stary klucz odbiorczy przechodzi
w grace (pkt. 5.6). To także naturalna ścieżka naprawy desyncu
(rozmówca z nieaktualnymi kluczami dostaje ofertę, akceptuje, nowa
sesja — bez RESET_NOTIFY).

## 7. Stany kontaktu

`niesparowany` → (PAIR_OFFER wysłany) → `oczekuje` → (PAIR_ACCEPT
odebrany) → `sparowany` → (opcjonalna weryfikacja) → flaga
`zweryfikowany`. UNPAIR albo RESET_NOTIFY z dowolnego stanu →
`niesparowany` + skasowanie materiału kluczowego kontaktu (z grace).
Re-parowanie kasuje flagę zweryfikowania.

## 8. Weryfikacja liczbowa (SAS), 4×4 cyfry

```
fp8  = HKDF-Expand(PRK, info = ctx ‖ "verify", L = 8)
dla i = 0..3:  n_i = u16BE(fp8[2i : 2i+2]) mod 10000, zero-pad do 4 cyfr
wyświetlanie: "dddd dddd dddd dddd"
```

~53 bity. Obie strony liczą identyczny ciąg lokalnie (funkcja pubów
i wspólnego sekretu; MITM z podmienionym kluczem daje INNE ciągi).
Porównanie wyłącznie kanałem poza grą. Liczby zmieniają się przy
każdym (re-)parowaniu.

Reguły UI (wymaganie): liczby na żądanie w oknie kontaktu po obu
stronach; tooltip: „Te liczby potwierdzają, że nikt nie podsłuchuje
Waszego parowania. Porównaj je z rozmówcą przez inny kanał — np.
Discord albo SMS. Nigdy nie podawaj ich w grze. Jeśli u Was obu
liczby są identyczne, połączenie jest bezpieczne."; przycisk
„Potwierdzam zgodność" ustawia flagę `zweryfikowany` (trwałą, per
kontakt); weryfikacja opcjonalna — szyfrowanie działa bez niej.

## 9. Entropia

Zużycie: 32 bajty na każdy keygen (każda wysłana oferta, każda
akceptacja w stanie „niesparowany"). Zero losowości per wiadomość
(nonce = licznik).

Wodospad źródeł:

1. **`/dev/urandom`** przez `io.open` — domyślne: PUC Lua (Linux/
   macOS); wasmoon (mudlet-web, też przeglądarki mobilne) jako
   wirtualne urządzenie Emscriptena z backendem
   `crypto.getRandomValues`. W JS (Dargoth/WWW):
   `crypto.getRandomValues` natywnie.
2. **Pula entropii** (fallback, jedyna ścieżka na Windows desktop):
   addytywna `SHA-256(pula ‖ nowy_składnik)`. Składniki: `os.time()`,
   adresy sterty (`tostring({})`, ASLR), **timingi zdarzeń
   sieciowych** z adaptera (jitter — niezależny od CPU i OS),
   opcjonalny „mash" użytkownika (treść + timingi).
3. **Próg odmowy**: pula nie wydaje pierwszego keygenu przed
   zebraniem minimum **64 niezależnych zdarzeń czasowych** (sekundy
   po zalogowaniu). Potem akumuluje dalej; każdy pobór to
   `SHA-256(pula ‖ numer_poboru)` — niedestrukcyjne, niepowtarzalne.

Ekstrakcja klucza prywatnego: `SHA-256(pula ‖ numer_poboru)` (32B),
potem standardowy clamp X25519.

**Zakazy (twarde):** `math.random`/`math.randomseed` jako entropia
(Lua 5.1: bez seeda deterministyczne, z `os.time()` ~31 bitów);
`os.clock()` jako entropia (czas CPU, zależny od procesora); losowe
nonce per wiadomość; konstrukcje wymagające WebCrypto w warstwie
protokołu.

Uczciwość: fallback słabszy niż CSPRNG, ale ≥64 zdarzeń × ~4–8 bitów
daje 256+ bitów, a atakujący z modelu nie obserwuje wnętrza klienta
ani timingów. Wystarczające z zapasem.

## 10. Diakrytyki i kodowanie

- Drut: czysto ASCII (base32). Żadnych znaków narodowych w komendach.
- Payload TEXT: **UTF-8, bez normalizacji i bez obróbki znaków**
  (stringi Lua to tablice bajtów — przezroczyste).
- Wniosek UX do pomocy: szyfrowane szepty przenoszą „żółć, ąęź..."
  poprawnie, nawet jeśli jawne szepty gry je kaleczą.
- Parsowanie linii gry (regexy nadawcy/echa) to adapter; protokół
  widzi gotowe pary (rozmówca, tekst).

## 11. Stan trwały (wymagania na storage adaptera)

Brak kluczy instalacji — w spoczynku leży wyłącznie materiał aktywnych
sesji i oczekujących ofert. Per kontakt: pub rozmówcy, ctx, klucze
kierunkowe (albo shared + wyprowadzanie na starcie), send_counter,
recv_counter, stan, flaga zweryfikowania, **najwyżej jedna oczekująca
oferta (pub, priv)**. Per instalacja: stan puli entropii (licznik
zdarzeń i poborów).

Zasady (twarde):

- zapis **przed** każdą wysyłką (licznik); po każdej akceptacji
  (recv_counter); przy każdej zmianie stanu,
- **awaria zapisu = przerwanie wysyłki** (pkt. 5.4),
- semantyka „zapisz, potem wyślij" musi być atomowa z punktu widzenia
  protokołu; implementacja per klient (Mudlet: plik profilu;
  mudlet-web/Dargoth: storage przeglądarki),
- klucz z grace NIGDY nie jest persistowany (RAM, ≤120 s).

## 12. Macierz stan×ramka (normatywna) i przypadki skrzyżowań

Stany: **N** = niesparowany, **O** = oczekuje (z wariantem O_repair:
stara sesja żywa), **P** = sparowany. Flaga `zweryfikowany` niezależna.

| odebrana ↓ / stan → | N | O | P |
|---|---|---|---|
| **PAIR_OFFER** | pokaż ofertę; klik „Akceptuj" → PA(echo) → **P** | skrzyżowana: akceptować może tylko strona HI (klik → PA z pubem własnej oferty → **P**); strona LO czeka (UI: „Twoja oferta ma pierwszeństwo") | prośba o re-parowanie; klik „Akceptuj" → nowa sesja (liczniki 0, flaga kasowana, stary odbiorczy w grace); ignorowanie = stara sesja działa |
| **PAIR_ACCEPT** | zignoruj (echo nieznane) | echo pasuje do oczekującej oferty → licz klucze z właściwego privu → **P**; echo nieznane → zignoruj | jeśli re-parowanie w toku → wymień klucze, stare odbiorcze w grace; inaczej zignoruj |
| **MSG** | brak kluczy → UI „rozmówca ma nieaktualne klucze" + przycisk „Napraw szyfrowanie" | jak w N (legalnie nie powstaje przed PA — TCP porządkuje) | deszyfruj (bieżący, potem grace); zły tag po obu próbach → UI desync + przycisk „Napraw szyfrowanie" |
| **RESET_NOTIFY** | no-op | no-op (oferta wygasa) | skasuj sesję (odbiorcza w grace) → **N** + nota w UI |

Skrzyżowania „obaj naraz" — wszystkie zbieżne:

1. **PO⊗PO** — pierwszeństwo oferty LO rozstrzyga deterministycznie;
   dokładnie jedna akceptacja możliwa → jedna para (oferta,
   akceptacja) → jeden ctx. Dwie strony w N nie mogą się zderzyć
   (akceptacja w N możliwa tylko bez własnej oferty).
2. **PA⊗PA** — niemożliwe konstrukcyjnie (reguła LO w silniku, nie
   tylko UI); gdyby któraś strona złamała protokół, drugi PA ma
   nieznane echo → ignorowany.
3. **MSG⊗MSG** — kierunki niezależne (osobne klucze i liczniki).
4. **WIPE_HISTORY⊗WIPE_HISTORY** — klucze nietknięte, obie kontrolki
   deszyfrują się; historia czysta po obu stronach, rozmowa trwa.
5. **UNPAIR⊗UNPAIR** — grace (pkt. 5.6): skrzyżowane UNPAIR-e
   deszyfrują się wzajemnie → czyste N po obu stronach.
6. **MSG⊗UNPAIR** — grace: wiadomość w locie deszyfruje się w oknie;
   po oknie — ścieżka desync, zbieżna w N.
7. **MSG⊗rotacja** — grace zamyka wyścig z kierunku przeciwnego
   (pkt. 5.6); inwariant 5.5 zamyka własny kierunek.
8. **RESET_NOTIFY⊗RESET_NOTIFY** — dwa no-opy → N.
9. **RESET_NOTIFY⊗PAIR_OFFER** w dowolnej kolejności — N + ewentualnie
   świeża oferta; zbiega się.
10. **Utrata fragmentów** — legalna dziura w liczniku; reguła
    `> ostatnio zaakceptowany` odrzuca replay i duplikaty.
11. **Zdeformowana ramka / nieznany typ / zły tag / spam-PO od
    obcego** — ignoruj + ewentualnie nota w UI; nigdy odpowiedź na
    drut.
12. **Podwójne kliknięcia** (dwa PA, dwa RN, dwa WIPE_HISTORY) —
    duplikaty ignorowane idempotentnie (echo, licznik, stan).
13. **Restart w O** — oferta persistowana, domyka się po restarcie;
    bez persistencji (awaria storage) zbiega się przez RN.
14. **Aktywne wstrzyknięcie fake-PA przez serwer** — poza modelem
    pasywnym, ale: echo jest jawne, więc atak nie wymaga kliku B;
    wykrywalny przez SAS (B nie ma sesji) i desync-u-strony-B.
    Udokumentowane w pkt. 1.

## 13. Wymagania na adapter klienta (kontrakt cross-client)

Silnik protokołu jest czystą logiką (zero DOM, zero API klienta — jak
v1 wire.js). Adapter klienta dostarcza:

1. wysyłkę szeptu (`szepnij <celownik> <payload>`),
2. strumień zdarzeń „odebrano szept" (rozmówca, tekst) + echo własne,
3. **tłumienie echa własnych ramek** (normatywne): echo linii z
   markerem pochodzące z własnej wysyłki NIGDY nie trafia do
   reassembly ani deszyfracji; dopasowanie po msgId (mechanizm
   EchoTracker/TtlSet z v1). Bez tego powstają śmieciowe bufory
   i próby deszyfracji własnych ramek,
4. trwały storage (pkt. 11) z semantyką „zapisz przed wysłaniem",
5. źródło entropii wg wodospadu (pkt. 9) + zegar do timingów zdarzeń,
6. zegar/timer do timeoutów reassembly i okna grace,
7. UI: okno pluginu, stany kontaktów, liczby weryfikacyjne, tooltips
   na WSZYSTKICH kontrolkach, pomoc w oknie popup (Dargoth) albo
   alias pomocy (WWW/Mudlet) — wg specyfiki klienta.

## 14. Zachowanie linii i UX (spadkobranie z v1 — normatywne)

Identyczne we wszystkich klientach; zweryfikowane w kodzie v1:

| # | zachowanie |
|---|---|
| L1 | Linia z naszym markerem ZAWSZE znika z ekranu i z logów sesji — żaden fragment base32 nie trafia do logów. Dotyczy wszystkich ramek v2 (MSG, PAIR_*, RESET_NOTIFY) |
| L2 | Marker obecny, nagłówek zdeformowany → linia też znika („szyfrogram nigdy na ekran ani do logów") |
| L3 | Po złożeniu i odszyfrowaniu TEXT: treść do popupu + notka w grze „X szepcze do Ciebie tajemniczą wiadomość" — świadomie bez słowa „zaszyfrowana" (printGame ląduje w logach) |
| L4 | Jawny szept (bez markera) → linia nietknięta; jeśli nadawca to kontakt z wyłączonym szyfrowaniem → treść lustrzana do popupu (rozmowa w jednym miejscu) |
| L5 | Deszyfracja niedoszła → fail-open: oryginalne linie wracają na ekran (reprint); nic nie ginie po cichu |
| L6 | Timeout reassembly → zachowane części pokazywane, szept nie przepada bez śladu |
| L7 | Echo własne z markerem: dopasowanie po msgId i kontakcie służy wyłącznie technicznej korelacji notki „Szepczesz do X tajemniczą wiadomość" raz na wiadomość; pozostałe echa fragmentów są tłumione, linia znika, a wyniku operacji echo nie zmienia |
| L8 | Echo kontrolki (WIPE_HISTORY, UNPAIR, PAIR_*, RESET_NOTIFY) → techniczna korelacja i usunięcie linii, zero notki i zero zmiany wyniku |
| L9 | Obce echo z markerem (nie z tej sesji) → zostaje widoczne, kolorowane całe — sygnał „czyjś szyfrowany ruch, nie nasz" |
| L10 | Checkbox „Szyfruj szepty" per kontakt: OFF → wysyłka jawna przez grę (bez tunelu), wpis oznaczony „(jawnie)"; odbiór zaszyfrowanych działa niezależnie od checkboxa |
| L11 | Wpis „Historia wyczyszczona na żądanie rozmówcy (timestamp)" jako linia info w popupie |

Delty v2 (rozszerzenia, nie zmiany):

- D1: ramki parowania maskowane jak szyfrogram (L1); zamiast nich
  działa UI (oferta, notka „sparowano", notka o resecie),
- D2: desync = reprint (L5) + notka + przycisk „Napraw szyfrowanie",
- D3: ramka wewnętrzna WIPE_HISTORY/UNPAIR po odszyfrowaniu — skutek
  czysto w popupie, zero śladu w grze,
- D4: deszyfracja: najpierw kontakt po nadawcy (case-insensitive),
  fallback pętla po kontaktach z kluczem (jak v1), potem klucz
  z grace (pkt. 5.6).

### 14.1. Lokalny wynik, multipart, multicast i TTL

Wynik dotyczy świadomie przekazanej operacji, dla której serwer nie
zwrócił rozpoznanego błędu. Nie opisuje dostępności, odbioru ani
odczytania przez rozmówcę. ACK i potwierdzenia odbioru nie występują.
Brak echa nie jest błędem i nie zmienia wyniku; echo koreluje technicznie
notkę i steruje jej pojedynczym pokazaniem. Nie ma automatycznych
odpowiedzi, ponowień ani zdarzeń transportowych w tle. Odebranie błędnej
ramki kończy się lokalną notą, nigdy odpowiedzią na drut.

Multipart ma trzy wyniki:

- wszystkie linie przekazane = `wyslano`;
- co najmniej jedna linia przekazana i co najmniej jedna nieprzekazana =
  `wyslano-czesciowo`;
- zero skutecznie przekazanych linii = `nie-wyslano`.

Każda wykonana linia ma jedną próbę. Po błędzie wysyłka zatrzymuje się
przed kolejną linią, bez automatycznego ponowienia; szkic pozostaje
dostępny do świadomej, nowej operacji. Rollback dotyczy wyłącznie
rzeczywistego lokalnego niepowodzenia operacji kontrolnej i nie cofa
skutecznie przekazanych linii.

Każda noga multicastu ma niezależny transport, szyfrowanie, wynik i TTL.
Błąd jednej nogi nie wycofuje pozostałych. Mieszane wyniki nóg dają
`wyslano-czesciowo`; wspólny `wyslano` wymaga pełnego sukcesu wszystkich
nóg. Brak echa lub odpowiedzi jednego odbiorcy nie zmienia jego wyniku.

TTL nadawcy startuje po pełnym, pomyślnym wysłaniu, a TTL odbiorcy po poprawnym złożeniu i odszyfrowaniu.
Częściowa wysyłka nie startuje TTL jako pełny sukces. Wygaśnięcie jest
lokalne, bez synchronizacji TTL i bez zgłaszania wygaśnięcia. Operacje
WIPE_HISTORY, DELETE, REACTION i UNPAIR nie mają ACK; ich zdalny skutek
jest wykonywany przez zgodnego odbiorcę po odszyfrowaniu, bez gwarancji
wobec klienta zmodyfikowanego. Lokalny błąd przed pełnym UNPAIR zachowuje
parowanie, a osobne usunięcie lokalne nie wysyła ramki.

## 15. Wektory testowe (known-answer)

Wektory liczone niezależną implementacją (Python `cryptography`;
HKDF dodatkowo zweryfikowane na RFC 5869 Test Case 1). Implementacje
lua'owa i JS muszą odtworzyć te wartości bit w bit.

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
         (identyczny z (privA, pubB) i z (privB, pubA))
pubA < pubB leksykograficznie, wiec LO = A, HI = B
ctx = "AS2" ‖ pubA ‖ pubB
```

### TV-3: wyprowadzenie kluczy (pkt. 5.2)

```
PRK    = 28f9a114c681cc6f40da160fe3d0d3467a7c68d1cddd0b2ca63daf82245910ca
kLO2HI = d8fdf5171be489bbcbef750b15182990597c8467e09d471ac60c6d33664088a3
kHI2LO = 8570661a7d8c9ead02bf449f59f43378d1c2e17d8e5805cee557592231f8bdd4
```

### TV-4: liczby weryfikacyjne (pkt. 8)

```
fp8 = 85de34495df33b9e
SAS = 4270 3385 4051 5262
```

### TV-5: kompletna wiadomość MSG, A→B (LO→HI), licznik = 7 (pkt. 5.3)

```
plaintext (hex) = 00 7a61c5bcc3b3c582c4872067c499c59b6cc485206a61c5bac584
                  = [0x00 TEXT] ‖ "zażółć gęślą jaźń" w UTF-8
klucz  = kLO2HI (TV-3)
nonce  = 000000000000000000000007
AAD    = 02030000000000000007
ct+tag = baad0b1f4c4c88b395eb626de1f778d8e1b1b9111245ec147abe007dd3ec9cfa9ec249eedcf2ffeca4bdc5
ramka MSG (hex) = 03 0000000000000007 <ct+tag>
payload szeptu (po opancerzeniu, 1 fragment, 97 znaków):
123ABDAAHABABAMAAAAAAAAAAAB52VUFR6TCMRCZZL23CNXQ7O6GY4GY3SEISIXWBI6V6AB65H3E47KPMESPO3TZP73FEXXCQ
```

Odbiorca musi z powrotem uzyskać `zażółć gęślą jaźń` (roundtrip UTF-8).

### TV-6a: ramka PAIR_OFFER (33 bajty: typ ‖ pub)

```
ramka (hex) = 01 37a77b756410336f01aa90752ae9d02a73c66c02eef67538ab62494c220aef24
payload szeptu (66 znaków):
123ABDAAAABABAE32O63VMQIDG3YBVKIHKKXJ2AVHHRTMALXPM5JYVNRESTBCBLXSI
```

### TV-6b: ramka PAIR_ACCEPT (41 bajtów: typ ‖ pub ‖ echo8)

```
ramka (hex) = 02
  a780273fb75779136f2274db232d6a7ab22fb4f2f609e23fcaa0127051edf965
  37a77b756410336f          (echo = pierwsze 8B pubA)
payload szeptu (79 znaków):
123ABDAAAABABAKTYAJZ7W5LXSE3PEJ2NWIZNNJ5LEL5U6L3ATYR7ZKQBE4CR5X4WKN5HPN2WIEBTN4
```

### TV-7: HKDF-SHA256 — RFC 5869 Test Case 1 (kontrola implementacji HKDF)

```
IKM  = 0b × 22
salt = 000102030405060708090a0b0c
info = f0f1f2f3f4f5f6f7f8f9
PRK  = 077709362c2e32df0ddc3f0dc47bba6390b6c73bb50f9c3122ec844ad7c2b3e5
```

## 16. Podsumowanie zmian względem v1

| obszar | v1 | v2 |
|---|---|---|
| klucz | PBKDF2 600k iteracji, hasło | X25519 ECDH efemeryczny, bez hasła, bez KDF |
| sekret na dysku | hasło/klucz per kontakt | tylko materiał aktywnych sesji; forward secrecy zakończonych relacji |
| marker | `123ABC` | `123ABD` |
| parowanie | wymiana hasła poza grą | 2 ramki na drucie + opcjonalny SAS |
| nonce | losowy IV per wiadomość | licznik monotoniczny, persistowany |
| entropia | per wiadomość + per instalacja | per parowanie; zero per wiadomość |
| czyszczenie | WIPE = historia obu stron | WIPE_HISTORY (jak v1) + osobny UNPAIR (klucze) |
| weryfikacja | brak | 4×4 cyfry, kanał poza grą |
| msgId | losowy | z licznika |
| role kierunkowe | n/d | z porządku kluczy publicznych |
| rotacja kluczy | n/d | „Sparuj" na sparowanym kontakcie; grace na stary odbiorczy |
| zachowanie linii | L1–L11 | bez zmian + delty D1–D4 |

## 17. UI — zakres i powiązanie

Projekt UI zamrożony w osobnym dokumencie **`UI-v2.md`** (zatwierdzony
przez właściciela 2026-09-16; realizacja w F3). Decyzje kluczowe dla
protokołu, odnotowane tutaj dla kompletności:

- **Jeden przycisk „Sparuj"** — stała etykieta, zachowanie adaptacyjne
  wg stanu kontaktu (parowanie / re-pair nowymi kluczami), tooltip
  adaptacyjny wg stanu. Nie ma osobnego przycisku „Sparuj ponownie".
- **Ikona stanu szyfrowania — 4 stany** (brak parowania / sparowany
  niezweryfikowany / sparowany zweryfikowany / szyfrowanie wstrzymane
  checkbox-OFF); stan 4 jest normatywny (patrz L10).
- **Uikit ikon**: jedno źródło SVG → inline SVG (Dargoth/WWW) + PNG
  16/24/32px (klienci Lua) + fallback unicode; spójne znaczenie
  w każdym kliencie, zero zależności zewnętrznych.

Niniejszy dokument zamraża: krypto, ramki, parowanie, SAS, entropię,
kontrakt adaptera, macierz stanów, zachowanie linii i wektory.
