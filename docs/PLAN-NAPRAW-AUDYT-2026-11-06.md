# ArkSzept Dargoth — plan napraw i usprawnień po audycie 4.1.0

Data: 2026-11-06  
Baza: `d7642f5e60bfafe03fb3a4eaeec36b8b3fec9c00`  
Status: aktywny plan; nie jest dowodem wykonania napraw  
Zakres: 53/53 ustaleń z `docs/AUDYT-UI-PROTOKOL-2026-11-06.md`

## 1. Reguły wykonania

1. Ten dokument planuje pracę, ale jej nie zastępuje. Pozycję wolno oznaczyć jako zakończoną dopiero po spełnieniu wszystkich kryteriów i sprawdzeniu kodu, testów oraz artefaktów.
2. Nadrzędny jest `docs/ZASADY-TRANSPORTU.md`: każda wysyłka jest świadoma, brak błędu serwera oznacza lokalny sukces, nie ma ACK/delivered/read, automatycznych odpowiedzi ani retry, a TTL jest lokalny i niezależny.
3. Najpierw test, który przechodzi na poprawnym zachowaniu i pada na starym kodzie. Dowód regresji wykonuje się lokalnie, nigdy przez celowo czerwone CI. Test i poprawka trafiają w jeden commit.
4. Przed każdym commitem: pełne `python3 -m unittest discover -s tests -t . -v`, `node --test tests/*.test.mjs`, rzeczywiste `tsc --noEmit` z aktualnymi typami hosta oraz test świeżości paczki.
5. Każda zmiana `index.ts` lub innego pliku z listy `scripts/build_zip.py` wymaga deterministycznej przebudowy `dist/arkszept.zip` w tym samym commicie. Należy porównać zawartość ZIP ze źródłami i powtórzyć build, aby potwierdzić identyczny SHA-256.
6. Pełna macierz scenariuszowa uruchamia się dokładnie raz po zakończeniu wszystkich zmian i przed wydaniem. Pojedyncze, szybkie scenariusze mogą być rozwijane lokalnie, ale nie zastępują końcowej macierzy.
7. Commit obejmuje jedną spójną naprawę albo małą grupę zależnych napraw. Dokumentacja postępu jest aktualizowana razem z kodem. Bez force-push.
8. Bez publikacji zewnętrznej. Wydanie GitHub jest wykonywane dopiero po zamknięciu całego planu i spełnieniu zasad wydania; nie wynika z samego zapisu planu.
9. W repo nie mogą trafić dane wrażliwe, prawdziwe imiona postaci, tokeny ani treści pomocnicze zawierające takie dane.

## 2. Granice dowodów i sposób weryfikacji

Wszystkie miejsca napraw wskazano w kodzie bazy audytu. Oznacza to pełne pokrycie planem ustaleń statycznych, nie fałszywe deklarowanie dynamicznego odtworzenia każdego przypadku. Przy implementacji każdy P/W ma zostać zamieniony w konkretny test zachowania.

Nie analizowano kompletnego `avif_wasm.js` ani zawartości `dist/arkszept.zip`. Przed zmianami AVIF trzeba pobrać pełne, zweryfikowane źródło z aktualnego HEAD, a przed wydaniem sprawdzić każdy element paczki. Testy Safari, MediaRecorder, Web Audio i rzeczywistych limitów pamięci są obowiązkowe tam, gdzie sam kod nie rozstrzyga zachowania przeglądarki.

Numery linii są pomocnicze i mogą się zmienić. Źródłem miejsca zmiany jest przede wszystkim nazwa funkcji, klasy lub struktury danych.

## 3. Docelowa architektura zmian

### 3.1. Jeden model operacji wysyłki

Wspólny kontekst operacji ma zawierać: identyfikator akcji, kontakt i aktywną postać, epokę sesji, nośnik, wersję szkicu/podglądu, przygotowane linie, liczbę linii przekazanych i błędy skorelowane z akcją. Wszystkie ścieżki tekstu, multipart, multicast, WIPE, DELETE, REACTION, UNPAIR, RESET, VoS i IoS mają korzystać z tego samego wyniku: `wyslano`, `wyslano-czesciowo`, `nie-wyslano`.

Rejestracja operacji jako „w toku” następuje przed pierwszym transportem. To nie jest pending dostarczenia. Wynik końcowy nie zależy od echa ani odpowiedzi odbiorcy.

### 3.2. Serializacja stanu kryptograficznego

Operacje na jednej sesji są wykonywane sekwencyjnie. Kolejka obejmuje zarówno odczyt i modyfikację kluczy/liczników, jak i persist. Kontynuacja po await sprawdza epokę i aktywność sesji. Awaria kolejki jednej sesji nie blokuje innych kontaktów ani edycji UI.

### 3.3. Wersje obiektów UI

Szkice, podpisy, podglądy VoS/IoS i operacje przetwarzania dostają monotoniczne wersje. Kontakt i wersja są przechwytywane przed await. Stara kontynuacja może jedynie zwolnić własne zasoby; nie może zmienić aktualnego UI, wyczyścić nowego szkicu ani wysłać danych w nowym kontekście.

### 3.4. Właściciele zasobów

Timery, listenery, workery, AudioContext, MediaRecorder, tracki, Blob URL, bufory reassembly i korelacje mają jawnego właściciela oraz wspólną, idempotentną ścieżkę sprzątania. Zmiana postaci i `destroy()` wykorzystują tę samą ścieżkę.

## 4. Kolejność pakietów

| Kolejność | Pakiet | Zakres | Powód |
|---|---|---|---|
| 1 | A | 3.9, 3.10, 3.11, 4.9, 4.10 | bezpieczny persist, CSPRNG i poprawna przestrzeń postaci są warunkiem pozostałych zmian |
| 2 | B | 3.1–3.6, 3.12–3.13 | atomowość sesji, epoki, deszyfracja i poprawny TTL przed nowym transportem |
| 3 | C | 3.7–3.8, 4.1–4.8, 6.8 | wspólny wynik operacji, szkice, multicast, WIPE/DELETE/REACTION/UNPAIR |
| 4 | D | 6.1–6.7, 7.1, 7.2 | klawiatura, fokus, dostępność i pełny lifecycle |
| 5 | E | 5.1–5.8 | wersjonowanie VoS, rzeczywiste limity, zasoby audio |
| 6 | F | 5.9–5.18 | poprawny budżet IoS, generacje, workery, pamięć i URL-e |
| 7 | G | 7.3, 7.4 i korekty norm | dokumentacja zgodna z końcowym kodem i kontraktem transportu |

Pakiety E i F można wykonywać po C niezależnie od D, ale nie wolno przenosić wspólnych zmian transportu do osobnych, rozbieżnych implementacji mediów. Decyzje 3.7 i 3.13 przyjęto 2026-11-06: jedna oczekująca oferta parowania oraz twardy limit uint32 bez zmiany formatu drutu.

## 5. Macierz pokrycia 53/53

Skróty poniżej: **Dowód** — miejsce i warunek; **Zmiana** — wymagany zakres; **Regresja** — test, który ma paść na bazie; **Zakończenie** — istniejące pokrycie oraz pełny warunek GREEN; **Zależności** — kolejność lub decyzja.

### A. Kryptografia, protokół i epoki — 3.1–3.13

#### 3.1. Wyścig `Session2.seal()`

- **Dowód:** `wire.js`, `Session2.seal()` (baza: ok. 1492–1507). `counter` i `kSend` są czytane przed `await encryptMsg2`; mutacja następuje po nim. Dwie równoległe operacje mogą użyć tej samej pary klucz/counter AES-GCM.
- **Zmiana:** serializacja całej sekcji seal → ratchet → persist per sesja. Po wejściu do kolejki ponownie sprawdzić aktywność i epokę. Awaria persist przywraca dokładnie stan przed operacją i nie przepuszcza ramki do transportu.
- **Regresja:** zablokowany adapter crypto pozwala uruchomić dwa seal na tym samym snapshocie. Test wymaga różnych counterów i kluczy, zgodności z kolejnością zakończeń oraz braku wysyłki po awarii persist. Na starej bazie oba wywołania dostają ten sam counter.
- **Zakończenie:** istniejący `wire-ratchet.test.mjs` pozostaje zielony; nowy test współbieżności, sekwencyjne wektory i pełny zestaw Node przechodzą. Ręcznie sprawdzić wszystkie wywołania seal.
- **Zależności:** A (persist), przed C i mediami. Krytyczność K0.
- **Wykonano 2026-11-06:** `Session2.seal()` korzysta z kolejki per sesja obejmującej szyfrowanie, ratchet i persist. Dwa równoległe wywołania otrzymują kolejne countery i klucze, awaria persist przywraca stan, a zmiana epoki unieważnia kontynuację przed transportem. Kontrolowany test współbieżności ma lokalny dowód RED→GREEN.

#### 3.2. Wyścigi `Session2.open()`

- **Dowód:** `Session2.open()` i fallback deszyfracji modyfikują `lastRecv`/klucze po awaitach; stara kontynuacja może nadpisać nowszy stan albo stan po rekey/teardown.
- **Zmiana:** ta sama kolejka sesji dla open, seal, accept i rekey; sprawdzenie epoki po każdym await; atomowy commit wyniku dopiero po poprawnej autoryzacji. Duplikat nie może cofnąć ani ponownie zastosować skutku.
- **Regresja:** dwa open z kontrolowaną kolejnością zakończeń, open równoległy z rekey/teardown oraz duplikat. Oczekiwany jest deterministyczny stan i jeden skutek wiadomości.
- **Zakończenie:** obecne testy ratcheta i fallbacków pozostają zielone; nowe testy równoległości przechodzą; odbiór nadal wykonuje zero komend.
- **Zależności:** 3.1, przed 3.3/3.4/3.6. K0.
- **Wykonano 2026-11-06:** `Session2.open()` używa tej samej kolejki co seal i accept, sprawdza epokę oraz obiekt grace po awaitach i zatwierdza klucz/counter dopiero po autoryzacji. Duplikat ma jeden skutek, stara kontynuacja zwraca `inactive`, a adapter kończy wtedy odbiór bez fallbacku i noty desynchronizacji. Testy kolejności, duplikatu, rekey i adaptera mają lokalny dowód RED→GREEN.

#### 3.3. `clickAccept()` / `rxAccept()`

- **Dowód:** akceptacja parowania łączy operacje asynchroniczne na współdzielonym stanie oferty i sesji; równoległe zdarzenia mogą zastosować stan niezgodny z aktualną ofertą.
- **Zmiana:** identyfikator oferty i epoka przechwytywane przed await; wspólna kolejka stanu kontaktu; ponowna walidacja oferty, pubu, caps i aktywności przed commitem. Stara kontynuacja kończy się bez wysyłki i bez nadpisania nowej sesji.
- **Regresja:** dwa kliki Akceptuj, accept z równoległą nową ofertą/reject/unpair i odwrócona kolejność zakończeń crypto/storage. Dokładnie jedna świadoma akceptacja może wysłać ramkę; automatyczna odpowiedź na odbiór pozostaje zakazana.
- **Zakończenie:** istniejące testy N/O/P i `wire-reject.test.mjs` zielone; nowe scenariusze równoległości i braku podwójnej komendy przechodzą.
- **Zależności:** 3.1/3.2; świadoma akcja z C. K0.
- **Wykonano 2026-11-06:** `clickAccept()` i `rxAccept()` współdzielą kolejkę sesji, przechwytują ofertę i epokę, a przed commitem ponownie sprawdzają tożsamość oferty, stan i obecność w `pending`. Podwójny klik daje jedną akceptację, stara oferta nie wygrywa z nową, accept po reject jest ignorowany, a seal czeka za akceptacją. Testy tych wyścigów mają lokalny dowód RED→GREEN; pełne bramki: 347 testy Python (2 pominięte), 478/478 Node 24 i TypeScript 7.0.2 `tsc --noEmit`.

#### 3.4. Reassembly bez epoki

- **Dowód:** bufor jest identyfikowany przez nadawcę i 15-bitowe `msgId`; rekey/reset może wyzerować liczniki, więc stary i nowy strumień mogą się złożyć. Starsze twierdzenie dokumentacji o niemożliwości kolizji jest nieprawdziwe.
- **Zmiana:** wewnętrzny klucz bufora zawiera epokę sesji/parowania i nośnik tam, gdzie jest rozróżnialny. Rekey, reset, unpair i zmiana postaci unieważniają właściwe bufory. Nie zmienia to formatu drutu.
- **Regresja:** te same `msgId` przed i po rekey/reset, częściowo pokrywające się multipart, opóźnione fragmenty po unpair oraz kolizja między postaciami. Oczekiwane odrzucenie mieszanki i poprawne złożenie każdej epoki osobno.
- **Zakończenie:** obecne testy reassembly/fuzz zielone; nowe przypadki epok i limit 32 buforów przechodzą; zero odpowiedzi na błędne fragmenty.
- **Zależności:** model epoki z 3.1–3.3. K0.
- **Wykonano 2026-11-06:** klucz reassembly zawiera nadawcę, generację właściciela, epokę sesji, nośnik i `msgId`; format drutu nie zmienił się. `Reassembler.clearWhere()` gasi timery i usuwa wyłącznie wybrane bufory, a hook `onEpochChange` czyści zasoby kontaktu przy rekey/retire; zmiana postaci nadal czyści całość. Testy rozdzielenia epok, nośników i właścicieli, selektywnego sprzątania, zgłaszania epoki oraz wiązania adaptera mają lokalny dowód RED→GREEN. Pełne bramki: 484/484 Node 24 i TypeScript 7.0.2 `tsc --noEmit`.

#### 3.5. Kolizje echa i `AAA`

- **Dowód:** ramki poza sesją używają stałego `msgId = AAA`, a korelacja po nagłówku nie rozróżnia wszystkich równoległych akcji. Obecne znaczenie echa jest dodatkowo przestarzałe po decyzji transportowej.
- **Zmiana:** korelacja techniczna per akcja zawiera pełny oczekiwany payload, odbiorcę, nośnik, epokę i identyfikator operacji. Niejednoznaczne echo nie zmienia stanu. Timeout sprząta korelację bez zmiany wyniku. Usunąć delivered z modelu i UI.
- **Regresja:** dwa jednakowe nagłówki `AAA`, identyczne payloady, echo po timeoutcie i echo innej operacji. Brak fałszywego przypisania; wynik bez echa pozostaje „wysłano”.
- **Zakończenie:** stare testy pending dostarczenia zostają zastąpione testami wyniku lokalnego; wszystkie wzorce UI/docs nie zawierają delivered jako potwierdzenia odbiorcy.
- **Zależności:** wspólny transport C; korekta dokumentacji G. K1.
- **Wykonano 2026-11-06:** `EchoTracker` przechowuje odrębne operacje o tym samym `msgId`, dopasowuje pełny payload, odbiorcę, nośnik, epokę i właściciela, a niejednoznaczne echo pozostawia bez skutku. `discard` usuwa wskazaną operację, timeout jedynie sprząta korelację. Tekst, multicast i kontrolki ustalają wynik lokalnie po świadomym transporcie; `SendOperationRef.failed` chroni operację przed nadpisaniem rozpoznanego błędu po `await`. Usunięto model delivered z UI i scenariuszy E2E; DELETE znika lokalnie po wysłaniu żądania, a TTL wiadomości 1:1 startuje po sukcesie transportu. Testy kolizji, błędów operacji i wyniku lokalnego mają lokalny dowód RED→GREEN. Pełne bramki: 495/495 Node 24, 350 testów Python (2 pominięte), TypeScript 7.0.2 `tsc --noEmit` i dwa identyczne buildy ZIP.

#### 3.6. Fallback deszyfracji przerywany na `dup`

- **Dowód:** pętla kandydatów traktuje `dup` jak wynik końcowy zamiast kontynuować próby, więc właściwa sesja później na liście może nie zostać sprawdzona.
- **Zmiana:** rozdzielić błąd konkretnego kandydata od wyniku globalnego; kontynuować po `dup` i innych nieudanych próbach, zakończyć wyłącznie na poprawnym open albo wyczerpaniu ograniczonej listy. Zachować limity kosztu i nie ujawniać treści w logach.
- **Regresja:** pierwszy kandydat zwraca `dup`, drugi poprawnie odszyfrowuje; warianty `inactive`, zły tag i brak sesji. Odbiór kończy się jednym skutkiem i zero komend.
- **Zakończenie:** istniejące testy D4/fallback i nowe permutacje kandydatów przechodzą; brak regresji wydajności przy maksymalnej liczbie kandydatów.
- **Zależności:** 3.2. K0.
- **Wykonano 2026-11-06:** `decodeAndDispatch()` zapamiętuje `sawDup`, ale kontynuuje sprawdzanie pozostałych aktywnych kandydatów; poprawne `open` kończy odbiór jednym skutkiem, a same duplikaty po wyczerpaniu listy kończą się cicho bez reprintu i desync. `inactive`, fail-open i brak komend automatycznych pozostają zachowane. Testy primary/fallback, obu kolejności dup/zły tag, braku sesji oraz 64 kandydatów mają lokalny dowód RED→GREEN: przed poprawką 6/12 padało, po niej 12/12 przechodzi. Pełne bramki: 507/507 Node 24, 350 testów Python (2 pominięte), TypeScript 7.0.2 `tsc --noEmit` i dwa identyczne buildy ZIP.

#### 3.7. PAIR_REJECT bez identyfikatora oferty

- **Dowód:** ramka 0x05 nie niesie identyfikatora oferty; aktualna reguła wybiera najnowszą oczekującą ofertę, co jest heurystyką przy wielu ofertach.
- **Zmiana:** decyzja przyjęta 2026-11-06: format 0x05 pozostaje bez zmian. Na kontakt jest dozwolona najwyżej jedna własna oczekująca oferta parowania. Kolejna wymaga świadomego anulowania poprzedniej; PAIR_REJECT dotyczy wtedy zawsze jedynej oczekującej oferty. Bez automatycznego anulowania lub ponowienia.
- **Regresja:** druga próba wysłania oferty przy aktywnej pierwszej, świadome anulowanie i nowa oferta, reject jedynej oferty, skrzyżowane oferty oraz duplikat reject. Na starej bazie kolejka przyjmuje wiele ofert; po zmianie druga oferta nie może wyjść bez anulowania pierwszej.
- **Zakończenie:** silnik, UI i specyfikacja wymuszają jedną oczekującą ofertę; istniejące testy N/O/P zaktualizowane do tej reguły przechodzą; format ramki i zgodność drutu pozostają niezmienione.
- **Zależności:** B/C; decyzja przyjęta, bez wersjonowania protokołu. K1.
- **Wykonano 2026-11-06:** `clickPair()` zwraca sprawdzany wynik i odrzuca drugą ofertę przed keygen, persist i transportem. Tworzenie oraz świadome lokalne anulowanie oferty są atomowe względem persist; anulowanie nie wysyła komendy i jest dostępne w banerze. Snapshot z wieloma ofertami jest odrzucany, PAIR_REJECT dotyczy jedynej oferty, a duplikat i obce echo pozostają ignorowane. Testy nowej reguły, skrzyżowania i awarii mają lokalny dowód RED→GREEN.

#### 3.8. Teardown mimo nieudanego UNPAIR seal

- **Dowód:** `clickUnpair()` (baza `wire.js` ok. 1840–1847) wykonuje `teardown()` niezależnie od `sealed.ok`.
- **Zmiana:** zdalny UNPAIR: seal i persist → rejestr wyniku → świadoma wysyłka → teardown. Błąd seal/persist zachowuje sesję i pokazuje błąd. Osobne „Usuń parowanie lokalnie” wykonuje teardown bez ramki.
- **Regresja:** seal=false, persist=false, transport=0/1/N linii i powtórny klik. Po sukcesie nie czeka się na echo ani odpowiedź. Lokalne usunięcie ma licznik komend zero.
- **Zakończenie:** stare testy UNPAIR dostosowane do poprawnej kolejności; nowe przypadki błędów przechodzą; kod nie zawiera bezwarunkowego teardown po nieudanym seal.
- **Zależności:** 3.1, A i C. K0.
- **Wykonano 2026-11-06:** `clickUnpair()` jedynie przygotowuje ramkę i zwraca sprawdzany wynik; błąd seal/persist zachowuje stan, klucz i counter. UI rejestruje operację przed transportem i wywołuje `removePairingLocally()` dopiero po sukcesie, bez oczekiwania na echo. Osobna pozycja „Usuń parowanie lokalnie” wykonuje teardown bez ramki i komend. Testy błędów, transportu 0/1/N linii, powtórnego kliku i skrzyżowanych UNPAIR-i mają lokalny dowód RED→GREEN.

#### 3.9. `EntropyPool2`

- **Dowód:** istnieje ścieżka zastępczej entropii przy niedostępności CSPRNG; nowe klucze nie mogą powstawać z przewidywalnego źródła.
- **Zmiana:** wymagany `crypto.getRandomValues`/równoważny CSPRNG dla wszystkich nowych kluczy i identyfikatorów bezpieczeństwa. Błąd blokuje parowanie i pokazuje stan niedostępności; usuwa się fallback kryptograficzny i tryb kontynuacji „tylko w pamięci” po awarii persist.
- **Regresja:** brak CSPRNG, CSPRNG zwracające błąd oraz błąd storage podczas tworzenia kluczy. Oczekiwane zero nowej oferty, zero komend i brak zapisu niebezpiecznego stanu.
- **Zakończenie:** testy źródeł entropii i wstrzykniętych błędów przechodzą; kod nie zawiera ścieżki zastępczej dla kluczy; normalne wektory pozostają zgodne.
- **Zależności:** A, przed nowym parowaniem w B/C. K0.
- **Wykonano 2026-11-06:** `makeKeygen2` i adapter UI wymagają 32 bajtów z CSPRNG; usunięto zapasową parę, karmienie puli i jej persist z toru kluczy. Testy braku generatora, błędu generatora, niepełnych bajtów i poprawnego wektora mają lokalny dowód RED→GREEN.

#### 3.10. Brak kontroli all-zero X25519

- **Dowód:** wynik X25519 nie jest konsekwentnie odrzucany, gdy shared secret składa się z samych zer (przypadek RFC 7748).
- **Zmiana:** jedna funkcja walidacji shared secret wywoływana przy obu stronach parowania; all-zero powoduje błąd operacji przed HKDF i przed jakąkolwiek odpowiedzią. Odbiór złej oferty kończy się lokalną notą bez wysyłki.
- **Regresja:** znany przypadek all-zero, poprawny wektor kontrolny oraz błąd podczas świadomej akceptacji. Brak nowej sesji i brak komendy automatycznej.
- **Zakończenie:** nowe wektory i wszystkie dotychczasowe testy kryptografii przechodzą; obie ścieżki accept/offer są sprawdzone w kodzie.
- **Zależności:** A/B, CSPRNG z 3.9. K0.
- **Wykonano 2026-11-06:** `deriveSessionKeys2` odrzuca all-zero przed HKDF. Zwykła i skrzyżowana akceptacja oraz `rxAccept` zachowują ofertę, caps, klucze i liczniki po błędzie; UI dodaje lokalną notę bez ramki i komunikatu sukcesu. Testy `wire-x25519.test.mjs` i `test_x25519_guard.py` mają lokalny dowód RED→GREEN.

#### 3.11. Walidacja snapshotów

- **Dowód:** snapshoty kontaktów/sesji mogą zawierać niepełne lub niezgodne typy, zakresy i powiązania; częściowa walidacja może dopuścić uszkodzony stan do crypto/UI.
- **Zmiana:** jedno schematyczne wejście dla persistowanych struktur: wersja, typy, długości kluczy, zakresy counterów, wymagane formy, powiązania sesji i limity kolekcji. Niepoprawny wpis jest izolowany i zgłaszany bez ujawniania treści; nie jest po cichu traktowany jako aktywna sesja ani automatycznie kasowany bez reguły migracji.
- **Regresja:** tabela uszkodzonych snapshotów: null, zły typ, ucięty klucz, counter ujemny/niebezpieczny, nadmiarowe elementy, niezgodna wersja i poprawna migracja. Test sprawdza też brak wysyłki.
- **Zakończenie:** poprawne snapshoty z poprzedniej wersji odczytują się zgodnie z przyjętą migracją; fuzz i testy storage przechodzą; każda gałąź błędu ma deterministyczny wynik.
- **Zależności:** A, przed serializacją B i dynamicznym namespace 4.10. K0.
- **Wykonano 2026-11-06:** dodano wersjonowany, atomowy parser snapshotu bez koercji i częściowego odczytu. Waliduje typy, klucze, countery, caps, relacje stanu i limit ofert; stary zapis bez wersji migruje z `peerCaps=0`. Uszkodzony wpis pozostaje w storage, nie tworzy sesji i jest zgłaszany lokalnie. Pula entropii waliduje klucz oraz `events`/`draws`. Macierz, fuzz i test braku wysyłki mają lokalny dowód RED→GREEN.

#### 3.12. TTL przez `>>> 0`

- **Dowód:** konwersja bitowa zawija wartości do uint32 zamiast odrzucić niepoprawne dane wejściowe.
- **Zmiana:** walidacja przed seal i przy odczycie: `Number.isSafeInteger`, zakres zgodny z 4-bajtowym polem, brak NaN/Infinity/ułamków/zawinięcia. Wartości spoza zakresu przerywają świadomą operację przed transportem. Lokalne liczenie czasu zgodnie z kontraktem.
- **Regresja:** -1, 0 zgodnie z przyjętym zakresem, 2^32, 2^32+1, ułamek, NaN, Infinity, maksimum i poprawna wartość graniczna. Dodatkowo osobne testy `sentAt + TTL` i `openedAt + TTL` bez ruchu sieciowego przy wygaśnięciu.
- **Zakończenie:** parser i serializer mają zgodne wektory; stare testy TTL zielone; brak automatycznego DELETE po wygaśnięciu.
- **Zależności:** B/C i kontrakt transportu. K1.
- **Wykonano 2026-11-06:** serializer przyjmuje wyłącznie bezpieczne liczby całkowite z zakresu 1–3600 i odrzuca niepoprawne TTL przed złożeniem ramki. Parser ma identyczne granice, TTL nadawcy zaczyna się dopiero po pomyślnym transporcie, TTL odbiorcy przy otwarciu, a wygaśnięcie usuwa wpis wyłącznie lokalnie. Test granic, zawijania, typów oraz obu chwil startu TTL ma lokalny dowód RED→GREEN.

#### 3.13. Uint32 DELETE/REACTION przy większym counterze

- **Dowód:** MSG używa 64-bitowego countera, a DELETE/REACTION zapisują 4 bajty; dla countera powyżej uint32 identyfikator celu się zawija.
- **Zmiana:** decyzja przyjęta 2026-11-06: DELETE/REACTION zachowują 4-bajtowe pole. Wartości countera `0..0xffffffff` są dozwolone; gdy `nextSend` po operacji osiągnie `0x100000000`, kolejny seal w tej epoce jest blokowany przed szyfrowaniem i transportem. Gracz musi świadomie wykonać ponowne parowanie, które tworzy nowe klucze i resetuje liczniki. Bez automatycznego rekey i bez zawijania.
- **Regresja:** counter `0xfffffffe`, `0xffffffff` i `0x100000000`; DELETE/REACTION dla granicznego countera; próba kolejnego seal po wyczerpaniu zakresu oraz ręczny re-pair. Test sprawdza brak komend po limicie i reset `nextSend=0`/`lastRecv=-1` dopiero w nowej epoce.
- **Zakończenie:** kod i specyfikacja stosują identyczny limit per kierunek i parowanie; persist zachowuje counter po restarcie, a tylko rekey/retire go resetuje; format drutu i zgodność z portami pozostają niezmienione.
- **Zależności:** B/C; decyzja przyjęta, bez wersjonowania protokołu. K1.
- **Wykonano 2026-11-06:** `Session2.seal()` akceptuje counter `0xffffffff`, a przy `nextSend=0x100000000` odmawia przed AES, persist i transportem. Stan po restarcie pozostaje wyczerpany; sama oferta nie resetuje epoki, a dopiero świadomie zakończone ponowne parowanie ustawia `nextSend=0` i `lastRecv=-1`. DELETE/REACTION zachowują uint32. Wszystkie operacje pokazują dokładny komunikat limitu bez dodatkowego prefiksu. Testy granic, restartu, re-pair i braku transportu mają lokalny dowód RED→GREEN.

### B. Wysyłka, storage i wynik lokalny — 4.1–4.10

#### 4.1. Rejestracja pending po transporcie

- **Dowód:** `index.ts`, `sendText()` (baza ok. 5901–6041) rejestruje stan dopiero po `await sendFrameLines(...)`; błąd lub echo może wystąpić przed rejestracją. W nowym modelu nie jest to pending dostarczenia.
- **Zmiana:** rekord operacji lokalnej powstaje przed pierwszym await transportu i zawiera pełny kontekst. Przejścia: przygotowanie → przekazywanie → wynik lokalny; rozpoznany błąd gry może skorygować wynik. Timeout jedynie usuwa korelację.
- **Regresja:** synchroniczny błąd pierwszej komendy, natychmiastowe echo/błąd serwera, brak echa i opóźniony transport. Oczekiwane jedno konto operacji, brak osieroconego stanu i sukces bez echa.
- **Zakończenie:** `test_pending_sends.py` i testy kontroli błędów opisują nowy kontrakt; wszystkie wywołania transportu mają rejestrację przed wysyłką; zero „niedostarczono” po timeoutcie.
- **Zależności:** A/B, wspólny model C. K0.
- **Wykonano 2026-11-06:** tekst 1:1 i każda noga multicastu rejestrują pełną korelację echa przed pierwszym await transportu. Natychmiastowe echo trafia do właściwej operacji, błąd pierwszej komendy usuwa jej rekord i timer, a rozpoznany błąd gry nie jest nadpisywany późniejszym wynikiem transportu. Brak echa nadal kończy się lokalnym sukcesem, timeout usuwa wyłącznie własną korelację. Testy obejmują oba tory tekstu, multipart, multicast, opóźniony transport i sprzątanie; dowód RED na bazie przed poprawką: 0/4 testów statycznych, po implementacji zestaw ukierunkowany: 13/13 GREEN.

#### 4.2. Równoległe wysyłki i utrata szkicu

- **Dowód:** `sendText()` i inne ścieżki nie mają wspólnego guardu; po awaitach bezwarunkowo wykonują `ui.textarea.value = ""`. Stara operacja może usunąć nowy szkic albo szkic innej rozmowy.
- **Zmiana:** kolejka per sesja, identyfikator kontaktu i wersja szkicu; wyczyszczenie tylko jeśli wersja i kontakt są nadal identyczne. Nowa edycja jest zachowywana po błędzie i sukcesie starej operacji. Brak globalnego zamrażania UI.
- **Regresja:** dwie wysyłki, edycja podczas await, zmiana kontaktu, błąd pierwszej i sukces drugiej operacji. Test sprawdza treść/selection/fokus oraz kolejność counterów.
- **Zakończenie:** nowe testy DOM i Node przechodzą; istniejące `ui1_*`, `ui2_*` i testy wysyłki pozostają zielone; każde czyszczenie szkicu ma guard wersji.
- **Zależności:** 3.1, 4.1. K0.
- **Wykonano 2026-11-06:** szkic ma właściciela, niezmienną treść migawki i monotoniczną wersję; jedna wersja może mieć tylko jedną aktywną operację. Sukces czyści pole wyłącznie przy zgodnym kontakcie, wersji i treści, zachowując fokus oraz ustawiając karetkę na początku pustego pola. Nowa edycja, zmiana kontaktu i błąd starszej operacji nie powodują czyszczenia nowego szkicu; wysyłka nie przełącza globalnego `busy`. Testy obejmują dwie świadome wysyłki, błąd pierwszej i sukces drugiej, selection/fokus, duplikat wersji oraz kolejność counterów; istniejąca kolejka `Session2` pozostaje objęta testami. Dowód RED na bazie: 0/5, po rozszerzeniu o scenariusze współbieżne nowy zestaw: 7/7 GREEN.

#### 4.3. Częściowa awaria multipart

- **Dowód:** `sendFrameLines()` (baza `index.ts` ok. 1188–1217) wykonuje kolejne `apiRef.command.send`; wyjątek w środku nie daje wyniku zero/część/całość.
- **Zmiana:** wynik per linia i agregat operacji bez retry. Przerwać po rzeczywistym błędzie zgodnie z ustaloną regułą, zachować liczbę przekazanych linii, szkic i informację dla gracza. Nie podejmować automatycznie nowej wiadomości.
- **Regresja:** błąd linii 1, środkowej i ostatniej; błąd serwera po części; brak błędu. Oczekiwane odpowiednio nie-wysłano/wysłano-częściowo/wysłano i dokładnie jedna próba każdej zaplanowanej linii.
- **Zakończenie:** wspólne testy transportu i wszystkie typy wiadomości wieloliniowych przechodzą; UI nie pokazuje pełnego sukcesu po częściowej awarii.
- **Zależności:** 4.1; stosowane przez VoS/IoS/multicast. K0.
- **Wykonano 2026-11-06:** wspólny transport zwraca `FrameSendResult` ze statusem zero/część/całość oraz liczbami `sentLines` i `totalLines`. Każda zaplanowana linia ma najwyżej jedną próbę, a pierwszy błąd zatrzymuje kolejne komendy bez automatycznego ponawiania. Tekst, multicast, VoS i IoS zachowują częściowy wynik i pokazują jego zakres; TTL oraz czyszczenie szkicu tekstu występują wyłącznie po pełnym sukcesie. Cooldown VoS i IoS rozpoczyna się po pierwszym skutecznym fragmencie, również przy późniejszej częściowej awarii. Dowód RED na bazie obejmuje brak pól wyniku, błędne statusy konsumentów, przedwczesny TTL i czyszczenie szkicu; po implementacji testy multipart 8/8 oraz kontraktu czasowego tekstu 6/6 są zielone, a pełny zestaw Node 24 ma 555/555.

#### 4.4. Multicast bez izolacji

- **Dowód:** wspólna ścieżka multicastu nie izoluje w pełni błędów i kontynuacji nóg; brak jednoznacznego lokalnego wyniku per odbiorca.
- **Zmiana:** niezależny kontekst i kolejka dla każdego odbiorcy, `allSettled` lub równoważna agregacja, wynik zero/część/całość per noga. Błąd jednej nogi nie cofa innych. Gracz może ręcznie wybrać dalszą akcję.
- **Regresja:** seal/persist/transport nieudany w różnych nogach, multipart częściowy w jednej nodze, nowy szkic podczas wysyłki. Oczekiwane wyniki per odbiorca i brak dodatkowych komend.
- **Zakończenie:** istniejące scenariusze multicast i metadanych nóg pozostają zielone; nowa macierz błędów przechodzi; żaden status nie mówi o odbiorze.
- **Zależności:** 3.1, 4.1–4.3. K0.
- **Wykonano 2026-11-06:** każda linia transportu przywraca własną atrybucję operacji bezpośrednio przed komendą, również po przeplataniu niezależnych wysyłek. Tekst i wspólna noga multicastu oraz mediów używają nośnika przechwyconego dla operacji. Rejestracja pending nie nadpisuje aktywnego rekordu: kolizja wygasza oba timery i czasowo blokuje niejednoznaczną korelację bez zatrzymywania świadomego transportu. Notki i tłumienie kolejnych ech są kluczowane przez kontakt oraz `msgId`. Nieoczekiwany błąd jednej nogi daje jej wynik `nie-wyslano`, nie przerywa pozostałych odbiorców i nie czyści szkicu; obejmuje to tekst, VoS i IoS. Nie dodano retry, ACK ani wysyłek w tle. Dowód RED na bazie 4.3 obejmuje 5/5 asercyjnych awarii bez błędów harnessu; po implementacji nowe testy izolacji przechodzą 5/5, a pełny zestaw Node 24 ma 560/560.

#### 4.5. Kolizje form kontaktów

- **Dowód:** `resolvePendingKey()` (baza `index.ts` ok. 2441–2453) nadpisuje `owner` kolejnymi dopasowaniami i wybiera ostatni kontakt mimo komentarza o jednoznaczności.
- **Zmiana:** mapowanie form musi zwracać zbiór kandydatów. Dokładnie jeden kandydat pozwala kontynuować; zero lub wiele daje błąd wymagający jednoznacznego wyboru/edycji. Zasada obejmuje wysyłkę, odbiór, echo i pending; normalizacja jest wspólna.
- **Regresja:** wspólny dopełniacz, wspólny celownik, kolizja mianownik/dopełniacz, różnica wielkości i białe znaki. Żadna ramka nie może trafić do „ostatniego” kontaktu.
- **Zakończenie:** testy kontaktów, telepatii i D4 przechodzą; nowe kolizje są deterministyczne; brak automatycznego resetu po niejednoznaczności.
- **Zależności:** A (walidacja kontaktów), C. K0.
- **Wykonano 2026-11-06:** dopełniacz, celownik i mianownik są porównywane po wspólnym przycięciu brzegowych białych znaków i zmniejszeniu liter. Resolver echa tworzy zbiór unikalnych kandydatów z obu przypadków: dokładnie jeden kontakt daje klucz pending, wiele kontaktów blokuje przypisanie, a brak kandydata zachowuje dotychczasowy fallback wyłącznie do jednego oczekującego klucza. `findContactCi()` zwraca kontakt tylko przy jednym trafieniu mianownika, więc odbiór jawny i kontrolki nie wybierają pierwszego ani ostatniego duplikatu; szyfrowany fallback kryptograficzny pozostaje bez zmian. Dowód RED na bazie 4.4 obejmuje 5 awarii kolizji i normalizacji oraz 2 zachowane strażniki; po implementacji resolver przechodzi 7/7, korelacja 4.4 pozostaje zielona, a pełny zestaw Node 24 ma 567/567.

#### 4.6. Lokalne `{ok:false}` ignorowane przez kontrolki

- **Dowód:** część akcji wywołuje operacje silnika bez sprawdzenia zwróconego wyniku, więc UI może pokazać sukces mimo lokalnego odrzucenia.
- **Zmiana:** wspólny typ wyniku dla wszystkich akcji; każde wywołanie sprawdza `ok`/reason i pokazuje właściwy stan. Nie zamieniać błędu na automatyczną próbę naprawy.
- **Regresja:** tabela kontrolek z wymuszonym `{ok:false}` na każdym etapie. Oczekiwany brak sukcesu, brak zmiany szkicu i zero lub właściwa liczba komend.
- **Zakończenie:** statyczna kontrola wywołań i testy behawioralne nie wykazują ignorowanych wyników; istniejące `test_ctrl_send_error.py` pozostaje zielone.
- **Zależności:** C, po wynikach silnika A/B. K0.
- **Wykonano 2026-11-06:** wszystkie lokalne akcje parowania, resetu, weryfikacji i szyfrowanych kontrolek mają sprawdzany wynik `{ok}`/`reason`. `persistCandidate()` zapisuje kandydata przed zmianą RAM przy akceptacji, odrzuceniu oferty, usunięciu parowania, resecie i weryfikacji; błąd lub wyjątek storage zachowuje kompletny poprzedni stan i blokuje transport. Finalizacja UNPAIR po skutecznym transporcie również sprawdza zapis lokalny i nie zgłasza fałszywego sukcesu. Statyczna tabela obejmuje 14 konsumentów wyników, a testy wymuszają odrzucenie na każdym nowym etapie. Dowód RED na bazie 4.5: 11/11 awarii; po implementacji nowe testy 11/11 i pełny zestaw Node 24: 578/578, 34 zestawy.

#### 4.7. WIPE bez poprawnego rollbacku

- **Dowód:** obecna obsługa nie odróżnia wystarczająco niepowodzenia przed transportem od wyniku po wysyłce. Stare oczekiwanie potwierdzenia odbiorcy jest nieważne.
- **Zmiana:** atomowy lokalny stan operacji; rollback tylko przy rzeczywistym błędzie przed skutecznym skutkiem lokalnym. Po wysłaniu zachować wynik bez względu na echo/odpowiedź. Częściowy multipart ma jawnie zdefiniowany lokalny skutek i komunikat, bez retry.
- **Regresja:** seal/persist fail przed lokalnym skutkiem, błąd pierwszej/kolejnej linii, sukces bez echa i późny timeout. Test sprawdza historię, zasoby VoS/IoS i licznik komend.
- **Zakończenie:** nowe testy wyniku i lifecycle przechodzą; brak rollbacku po sukcesie; odbiorca nie odsyła potwierdzenia.
- **Zależności:** 4.1–4.3 i kontrakt transportu. K0.
- **Wykonano 2026-11-06:** WIPE ma jeden atomowy commit lokalny dopiero po przekazaniu wszystkich linii. Błąd seal/persist, rozpoznany błąd gry, zero przekazanych linii i wynik częściowy pozostawiają historię, licznik nieprzeczytanych, kolejkę VoS oraz URL-e i overlay IoS bez zmian; nie ma automatycznego retry. Pełny sukces czyści cały bieżący stan raz, włącznie z wpisami odebranymi podczas transportu, a późne echo ani timeout nie cofają wyniku. Komunikat częściowy podaje `sentLines/totalLines`, zachowanie historii i brak ponowienia. Dowód RED na bazie 4.6: 8/8 awarii asercyjnych; po implementacji scenariusze 8/8, a pełny zestaw Node 24 ma 586/586.

#### 4.8. REACTION bez poprawnego rollbacku

- **Dowód:** lokalny toggle i wynik ramki nie mają kompletnej transakcji dla błędów przygotowania/wysyłki; nie wolno uzależniać go od odbiorcy.
- **Zmiana:** wersjonowany toggle z rollbackiem wyłącznie dla rzeczywistego niepowodzenia lokalnego; po sukcesie brak cofania. Kolizja dwóch świadomych akcji ma deterministyczną kolejność.
- **Regresja:** seal/persist/transport fail, sukces bez echa, dwie szybkie reakcje, usunięcie celu i TTL podczas operacji.
- **Zakończenie:** nowe testy i istniejące scenariusze reakcji przechodzą; zero automatycznych odpowiedzi i retry.
- **Zależności:** 4.1–4.3; zakres countera z 3.13 przed obsługą dużych wartości. K1.
- **Wykonano 2026-11-06:** REACTION ma kolejkę per wpis oraz wersjonowany własny toggle. Błąd seal/persist, rozpoznany błąd gry, zero przekazanych linii i wynik częściowy cofają wyłącznie własną reakcję z wersji tej operacji; rollback nie nadpisuje nowszej świadomej akcji, zachowuje reakcje rozmówcy dodane podczas transportu i nie reanimuje usuniętego lub wygaszonego wpisu. Pełny sukces bez echa pozostaje sukcesem, a dwie szybkie akcje wykonują się szeregowo bez automatycznego retry. Dowód RED na bazie 4.7: 8 awarii asercyjnych i 2 zachowane strażniki; po implementacji nowe scenariusze 10/10, a pełny zestaw Node 24 ma 596/596 testów w 34 zestawach.

#### 4.9. Nieudane zapisy storage pokazywane jako sukces

- **Dowód:** część zapisów kontaktów, ustawień i historii nie ma jednolitego sprawdzenia wyniku/odrzucenia Promise; UI może potwierdzić stan, który nie został utrwalony.
- **Zmiana:** jeden adapter storage z jawnym await i obsługą błędów; dla kluczy/sesji błąd zawsze przerywa operację. Dla ustawień niekryptograficznych pokazać niepowodzenie i nie twierdzić, że zapisano. Określić spójność pamięć/storage per typ danych.
- **Regresja:** `set` rzuca, zwraca false i odrzuca asynchronicznie przy zapisie kontaktu, TTL, historii i klucza. Wysyłka kryptograficzna ma zostać przerwana przed pierwszą komendą.
- **Zakończenie:** wszystkie zapisy przechodzą przez sprawdzony adapter; nowe testy błędów i istniejące testy storage przechodzą; brak trybu crypto tylko w RAM po awarii.
- **Zależności:** pakiet A; fundament 3.1/3.9 i C. K0.
- **Wykonano 2026-11-06:** dodano wspólny adapter `storage.js`; tor kryptografii akceptuje wyłącznie natychmiastowy, nieobiecujący wynik zapisu. Kontakty, wyciszenie i usunięcie zapisują kandydata przed zmianą RAM, a błąd usunięcia snapshotu uruchamia przywrócenie listy. TTL, Enter, bind, PTT, autoplay, skala szarości, historia emoji i cooldowny zgłaszają błąd bez fałszywego sukcesu; nośnik pozostaje celowo wyłącznie w RAM. Testy adaptera i przepływów mają lokalny dowód RED→GREEN; pełne bramki: 347 testy Python (2 pominięte), 451/451 Node 24, `tsc --noEmit` i dwa identyczne buildy ZIP.

#### 4.10. Dynamiczny prefiks aktywnej postaci

- **Dowód:** klucze `charPrefix()`, `machineStorageKey()`, disappearing i entropy są związane z postacią; nie wykazano pełnej ścieżki zmiany `currentCharacter` bez reinicjalizacji. Bez tego dane mogą trafić do przestrzeni innej postaci.
- **Zmiana:** pojedynczy kontekst postaci dla storage, kontaktów, sesji, szkiców, mediów i korelacji. Zmiana postaci anuluje stare operacje, sprząta zasoby i przełącza namespace albo wykonuje kontrolowaną reinicjalizację. Żadna stara kontynuacja nie może wysłać danych po zmianie.
- **Regresja:** zmiana postaci podczas seal, multipart, przetwarzania VoS/IoS i pending storage; identyczne nazwy kontaktów na dwóch postaciach; powrót do pierwszej postaci.
- **Zakończenie:** dane i komendy są rozdzielone, stare timery/URL-e/tracki usunięte, testy zmiany postaci i wszystkie testy kluczy storage przechodzą.
- **Zależności:** A; wspólny lifecycle z 7.1. K0.
- **Wykonano 2026-11-06:** dodano `character_context.js` z niezmiennym tokenem i monotoniczną generacją; kontakty mają właściciela, klucze storage są zamrażane dla operacji, a A→B→A oraz identyczne nazwy kontaktów nie reanimują starej kontynuacji. Wszystkie komendy przechodzą przez wspólny transport z kontrolą przed każdą linią; zmiana postaci czyści sesje, szkice, korelacje, timery, media i URL-e. Odczyt wybranego lub wklejonego pliku przechwytuje kontekst przed `arrayBuffer()`, a trwały brak postaci nie powoduje powtarzalnych resetów. Testy modułu i integracji mają lokalny dowód RED→GREEN; pełne bramki: 347 testy Python (2 pominięte), 469/469 Node 24, TypeScript 7.0.2 `tsc --noEmit` i dwa identyczne buildy ZIP.

### C. VoS — plik, mikrofon, kodeki i zasoby — 5.1–5.8

#### 5.1. Stare przetwarzanie pliku audio

- **Dowód:** asynchroniczny tor pliku może zakończyć się po wybraniu nowszego pliku, zmianie kontaktu lub zamknięciu i nadpisać aktualny podgląd.
- **Zmiana:** wersja operacji i unikalna tożsamość pliku przechwytywana przed decode/transcode; po każdym await kontrola właściciela. Stara operacja zwalnia własne bufory i nie zmienia UI.
- **Regresja:** dwa pliki z odwróconą kolejnością zakończeń, błąd starszego po sukcesie nowszego, zmiana kontaktu/postaci i zamknięcie podczas decode.
- **Zakończenie:** nowe testy toru pliku oraz istniejące `vos-file-tor.test.mjs` przechodzą; wyświetlany i wysyłany jest wyłącznie aktualny plik.
- **Zależności:** wspólne wersje UI z C/D. K1.
- **Wykonano 2026-11-07:** tożsamość operacji pliku powstaje przy wyborze, przed `arrayBuffer()`, i jest przekazywana przez odczyt do decode/transcode. Starszy wybór kończący odczyt później nie może unieważnić nowszego przetwarzania. Istniejący podgląd nie blokuje nowszego pliku. Dotychczasowe kontrole generacji po awaitach, zmiany postaci i destroy pozostają zachowane; stary błąd nie publikuje statusu ani podglądu. Początkowy RED: 2 awarie behawioralne i 3 przypadki poprawne, bez błędów harnessu. Końcowy wynik nowych i powiązanych testów toru: 16/16.

#### 5.2. `sendVosPreview()` na globalnym podglądzie

- **Dowód:** po awaitach funkcja korzysta z globalnego `vosPreview`; podgląd może już wskazywać inną treść lub kontakt.
- **Zmiana:** niezmienna migawka PCM/diet, podpisu, odbiorców, nośnika, sesji i wersji przechwycona przy kliknięciu Wyślij. Każda zmiana unieważnia operację przed transportem. Użyć wspólnego modelu wyniku i szkicu.
- **Regresja:** podmiana podglądu/podpisu/kontaktu podczas seal i transportu, podwójny klik oraz stary błąd po nowym podglądzie. Oczekiwana albo wysyłka dokładnie klikniętej migawki, albo anulowanie przed komendą — nigdy nowej treści pod starą akcją.
- **Zakończenie:** testy wysyłki VoS i multipart przechodzą; kod nie czyta zmiennego globalnego podglądu po await bez walidacji.
- **Zależności:** 3.1, 4.1–4.4, 5.1. K0.
- **Wykonano 2026-11-08:** kliknięcie wysyłki tworzy niezmienną kopię PCM i diety oraz migawkę podpisu, planu, odbiorców, nośników i sesji. Wersja podpisu rośnie przy każdej edycji. Każdy await jest chroniony kontrolą migawki; odbiorcy nie są ponownie pobierani z mapy po kodowaniu. Podwójny klik tego samego podglądu pozostaje jedną operacją, a nowszy podgląd może rozpocząć własną. Późny błąd nieaktualnej operacji nie publikuje statusu. Początkowy RED: 7 awarii behawioralnych na 7 przypadków. Końcowy wynik nowych testów: 7/7; powiązane testy VoS, multipart, kontekstu i cyklu życia: 146/146.

#### 5.3. Mikrofon bez rzeczywistego capu PCM

- **Dowód:** baza `index.ts` ok. 6497–6509 przypisuje `trimmed.pcm`, lecz ogranicza tylko `durationMs` przez `Math.min`; deklarowany czas nie skraca danych.
- **Zmiana:** rzeczywiste przycięcie próbek do `floor(capMs * sampleRate / 1000)` po właściwym resamplingu i trimie; czas wyliczony z faktycznej liczby próbek. Granica kanałów i typów bufora musi być jawna.
- **Regresja:** PCM dokładnie na granicy, jedna próbka ponad, znacznie za długi materiał i różne sampleRate. Test sprawdza długość bufora, duration i brak wysyłki nadmiarowych danych.
- **Zakończenie:** jednostkowe testy capu i końcowe testy mikrofonu przechodzą; encoder dostaje wyłącznie przycięty PCM.
- **Zależności:** E, przed capami kodeków 5.4. K0.
- **Wykonano 2026-11-08:** po trimie mikrofon przechodzi przez wspólny `cutVoiceCap` z jawnym limitem nagrania. Podgląd otrzymuje przycięty mono `Int16Array`, a `durationMs` jest wyliczane z rzeczywistej liczby próbek i próbkowania. Początkowy RED: 3 awarie nadmiarowego bufora i 1 poprawna granica. Końcowy wynik testów capu: 4/4; powiązane testy cyklu nagrania, toru pliku i wysyłki: 28/28.

#### 5.4. Pusty bitstream krótkiego dźwięku

- **Dowód:** po trimie/kwantyzacji bardzo krótkie audio może nie wytworzyć żadnej poprawnej ramki kodeka, a ścieżka nie ma jednolitego odrzutu pustego wyniku.
- **Zmiana:** minimalna liczba próbek i wymagany co najmniej jeden poprawny pakiet dla każdego kodeka; walidacja po faktycznym encode, przed seal. Pusty/niekompletny bitstream oznacza lokalny błąd bez wysyłki.
- **Regresja:** zero próbek, cisza poniżej progu, jedna ramka, mniej niż ramka i granice Codec2/Opus/diet. Żadna ścieżka nie wysyła pustego VoS.
- **Zakończenie:** testy kodeków i diet oraz złote wektory przechodzą; UI pokazuje „za krótkie” i zachowuje możliwość nowej świadomej próby.
- **Zależności:** 5.3, kodeki E. K1.
- **Wykonano 2026-11-08:** wspólne `voiceMinimumSamples` wymaga 20 ms PCM dla Opus oraz Codec2 3200/2400 i 40 ms dla Codec2 1300. `voiceBitstreamComplete` odrzuca pusty wynik, niepełne ramki Codec2 oraz pusty lub uszkodzony kontener diety Opus. Mikrofon i plik są sprawdzane przed utworzeniem podglądu, a każdy wariant jest ponownie walidowany po kodowaniu, przed seal i transportem. Błąd pokazuje komunikat o zbyt krótkim lub niekompletnym nagraniu, zachowuje szkic wysyłki i pozwala wykonać nową świadomą próbę. Początkowy RED: 7 awarii behawioralnych i 1 poprawna granica 20 ms. Końcowy wynik nowych i powiązanych testów VoS, audio, kontekstu postaci i multipart: 187/187. Pełne kontrole: 711/711 Node 24, 350 testów Python z 2 pominiętymi, `tsc --noEmit` bez błędów oraz dwa identyczne buildy ZIP.

#### 5.5. Utrata fokusu podpisu VoS

- **Dowód:** rerender zastępuje kontrolkę podpisu lub jej rodzica, przez co znika fokus i może zmienić się karetka podczas pisania.
- **Zmiana:** stabilny element input/textarea, aktualizacja stanu bez zastępowania aktywnego węzła; podpis ma wersję szkicu i właściciela podglądu. Przy koniecznym renderze zachować fokus i selection.
- **Regresja:** wpisywanie podczas aktualizacji stanu, przyjście wiadomości, zmiana rozmiaru i otwarcie innego panelu. Test sprawdza wartość, selectionStart/End i document.activeElement.
- **Zakończenie:** testy DOM i końcowe scenariusze klawiatury przechodzą; podpis nie jest utracony przez starą operację.
- **Zależności:** 4.2, 6.5. K1.
- **Wykonano 2026-11-08:** istniejący mechanizm renderu zachowuje wartość, `document.activeElement`, `selectionStart`, `selectionEnd` i kierunek zaznaczenia; test wielu kolejnych znaków potwierdza wpisywanie bez ponownego klikania, a `revision` rośnie raz na każdą zmianę. Zdarzenie `input` przechwytuje teraz właściciela podglądu, więc odłączone pole starego nagrania nie może zmienić podpisu ani wersji nowszego szkicu. Początkowy RED: 1 awaria właściciela podglądu; kontrola wielu znaków była już zielona. Końcowy wynik testów fokusu, VoS, audio, kontekstu postaci i multipart: 211/211. Pełne kontrole: 713/713 Node 24, 350 testów Python z 2 pominiętymi, `tsc --noEmit` bez błędów oraz dwa identyczne buildy ZIP.

#### 5.6. Aliasing mikrofonu

- **Dowód:** tor mikrofonu może używać próbkowania strumienia bez poprawnego, filtrowanego resamplingu do częstotliwości wymaganej przez kodek; zachowanie zależy od urządzenia i AudioContext.
- **Zmiana:** odczytać rzeczywiste sampleRate, stosować resampling z antyaliasingiem do docelowej częstotliwości przed analizą/capem/kodekiem; nie zakładać 48 kHz. Udokumentować tor różny od plikowego, jeśli pozostaje celowo inny.
- **Regresja:** syntetyczny sygnał powyżej pasma Nyquista przy 44,1/48/96 kHz, pomiar energii aliasu i zgodność długości po resamplingu. Testy urządzeniowe sprawdzają faktyczny stream.
- **Zakończenie:** nowe testy DSP i istniejące złote wektory audio przechodzą; brak regresji capu i szacowanego czasu.
- **Zależności:** 5.3; weryfikacja dynamiczna przeglądarek. K1.
- **Wykonano 2026-11-08:** zapasowy tor mikrofonu, gdy urządzenie nie zapewnia 8 kHz, używa teraz wspólnego `resampleTo8k` z filtrem windowed-sinc zamiast prostej decymacji. Test adaptera dla rzeczywistych wartości 44,1/48/96 kHz sprawdza długość 8000 próbek, zgodność z wynikiem filtra oraz co najmniej 65% redukcji energii aliasu dla tonu 6 kHz; pomiar pomija przejścia brzegowe filtra. Początkowy RED: przy 44,1 kHz adapter zwrócił próbki decymowane zamiast filtrowane. Końcowy wynik testu adaptera i powiązanych testów audio/VoS: 68/68. Pełne kontrole: 714/714 Node 24, 350 testów Python z 2 pominiętymi, `tsc --noEmit` bez błędów oraz dwa identyczne buildy ZIP.

#### 5.7. Brak timeoutu MediaRecorder `onstop`

- **Dowód:** po `stop()` ścieżka oczekuje na `onstop`; brak zdarzenia pozostawia nierozstrzygniętą operację i zasoby.
- **Zmiana:** timeout i jednokrotne rozstrzygnięcie `onstop/onerror/timeout/cancel`; zawsze zatrzymać tracki i zwolnić zasoby. Timeout kończy lokalne przetwarzanie błędem, bez automatycznego restartu i wysyłki.
- **Regresja:** brak onstop, onstop po timeoutcie, onerror równoległy, stop podczas zamknięcia i powtórne nagranie. Dokładnie jedno rozstrzygnięcie i zero aktywnych tracków.
- **Zakończenie:** nowe testy oraz `audio_*lifecycle*`, `test_rec_finish_controls.py` przechodzą na wszystkich docelowych silnikach w końcowej macierzy.
- **Zależności:** 7.1 i wspólne zasoby E. K1.
- **Wykonano 2026-11-08:** `stopRecorder()` ma domyślny timeout 2 s oraz wspólne, jednokrotne rozstrzygnięcie przez `onstop`, `onerror`, timeout lub anulowanie. Handlery i timer są zdejmowane przy rozstrzygnięciu, a `cleanupSession()` anuluje oczekiwanie i zatrzymuje tracki także przy zamknięciu. Późne zdarzenie nie ma skutku, błąd nie uruchamia ponownego nagrania ani wysyłki, a użytkownik może świadomie rozpocząć nowe nagranie. Początkowy RED: 3 awarie — brak timeoutu, pominięty `onerror` i zawieszone stop podczas close. Końcowy wynik testu adaptera i powiązanych testów audio/VoS: 71/71. Pełne kontrole: 717/717 Node 24, 350 testów Python z 2 pominiętymi, `tsc --noEmit` bez błędów oraz dwa identyczne buildy ZIP.

#### 5.8. Zasoby WASM i równoległa inicjalizacja

- **Dowód:** inicjalizacja modułów audio/WASM może być uruchomiona równolegle, a błędy i zasoby nie mają jednolitego właściciela; nie każdy błąd workera AVIF jest trwały — korekta ta nie zmienia wymagania obsługi single-flight.
- **Zmiana:** wspólny single-flight per moduł, jawne zakończenie Promise po sukcesie/błędzie, reset po nieudanej inicjalizacji i poprawne sprzątanie. Nie używać częściowo zainicjalizowanego modułu.
- **Regresja:** N równoległych wywołań init, pierwszy init błędem, ponowienie po błędzie i destroy podczas init. Oczekiwana jedna inicjalizacja naraz, brak zawieszonych Promise i brak komend automatycznych.
- **Zakończenie:** testy inicjalizacji kodeków i pełne złote wektory przechodzą; kod każdego modułu ma ten sam kontrakt lifecycle.
- **Zależności:** 7.1; odrębna obsługa AVIF w 5.14. K1.
- **Wykonano 2026-11-08:** inicjalizacja Codec2 i Opus ma wspólny `moduleSlot`: jeden Promise na moduł, zapis dopiero po pełnym sukcesie, reset po błędzie oraz anulowanie przez `close()`. Osiem równoległych wywołań każdego kodeka uruchamia jeden inicjalizator. Zamknięcie podczas init natychmiast kończy oczekiwanie błędem przerwania, uniewaznia późno załadowany moduł i pozwala wykonać nową inicjalizację; częściowo zainicjalizowany moduł nie jest używany. Obsługa workera AVIF pozostaje w odrębnym 5.14. Początkowy RED: 3 awarie — 8 inicjalizacji Codec2, 8 inicjalizacji Opus i zawieszenie close podczas init; ponowienie po błędzie było już zielone. Końcowy wynik nowych oraz powiązanych testów audio i złotych wektorów: 85/85. Pełne kontrole: 721/721 Node 24, 350 testów Python z 2 pominiętymi, `tsc --noEmit` bez błędów oraz dwa identyczne buildy ZIP.

### D. IoS — budżet, podgląd, workery i pamięć — 5.9–5.18

#### 5.9. Błędny estymator IoS

- **Dowód:** baza `index.ts` ok. 7781–7785 przekazuje `inner.length` do `estimateMsgLines`, a `inner` już zawiera typ/TTL; narzut może być liczony ponownie. Limit zależy od nośnika.
- **Zmiana:** jeden kanoniczny serializer i kalkulator budżetu używany przez podgląd, walidację i rzeczywistą wysyłkę. Liczyć dokładnie bajty wewnętrzne raz, nagłówek raz, base32 i wszystkie linie per nośnik.
- **Regresja:** granica dokładnie N i N+1 linii, szept/telepatia, różne formaty obrazu i multipart. Porównać estymatę z faktycznie zbudowanymi liniami bajt po bajcie.
- **Zakończenie:** `wire-estimate.test.mjs`, testy IoS i nowe właściwości graniczne przechodzą; estymator nie może zezwolić na ramkę odrzucaną później.
- **Zależności:** B/C, przed drabinką kompresji. K0.
- **Wykonano 2026-11-08:** `estimateInnerLines()` jest wspólnym kalkulatorem pełnego inner; `estimateMsgLines()` zachowuje dotychczasowy kontrakt tekstu i korzysta z niego. IoS ma jedną funkcję długości inner, estymatę parametrów podglądu oraz dokładny odwrotny budżet base32. Podgląd, drabinka, przeliczenie skali szarości i końcowa walidacja nie dodają już MSG, tagu GCM ani typu/TTL po raz drugi. Test porównuje WebP/AVIF, TTL, podpis, szept/telepatię i granice 1–6 linii z rzeczywistym `buildMsgFrame()` oraz `armorPayload()`, włącznie z pierwszym bajtem N+1. Początkowy RED: 3 awarie — brak wspólnego kalkulatora, błędna granica N+1 i pominięty TTL. Końcowy zestaw powiązany: 45/45. Pełne kontrole: 724/724 Node 24, 350 testów Python z 2 pominiętymi, `tsc --noEmit` bez błędów oraz dwa identyczne buildy ZIP.

#### 5.10. Limity podglądu i rekompresji IoS

- **Dowód:** podgląd, kolejne przebiegi drabinki i końcowa walidacja nie mają jednolitego limitu czasu/pamięci/rozmiaru; wynik może przekroczyć budżet albo pozostawić przetwarzanie bez końca.
- **Zmiana:** jawne limity wejścia, wymiarów, pikseli, pamięci i czasu dla każdego rungu; jeden warunek stopu i końcowa walidacja faktycznych bajtów. Przekroczenie daje błąd lokalny bez wysyłki.
- **Regresja:** bardzo duży obraz, dekompresyjna „bomba” wymiarów, wszystkie rungi nieudane, timeout i obraz dokładnie na granicy. Zasoby są zwalniane po każdej ścieżce.
- **Zakończenie:** testy `ios*` i nowe przypadki limitów przechodzą; końcowa macierz potwierdza brak zawieszenia UI na docelowych przeglądarkach.
- **Zależności:** 5.9, 5.14–5.17. K1.
- **Wykonano 2026-11-08:** wejście ma limit 32 MiB, źródło 16 384 px na wymiar, 16 Mpx i 64 MiB RGBA; rung ma najwyżej 1024×1024 px oraz 30 s, dekod 15 s. `runIosLadder()` jest wspólnym sterownikiem pierwszego podglądu i przeliczenia skali szarości: jeden timeout, jeden warunek stopu, pierwszy poprawny wynik oraz `null`, gdy wszystkie rungi są poza budżetem. Adapter sprawdza wymiary przed canvas, zamyka bitmapę w `finally`, waliduje geometrię przed RGBA, a końcowa wysyłka używa `assertImageWireFit()` z podpisem, TTL i limitem nośnika. Timeout szybkiego podglądu nie uruchamia równoległej właściwej drabinki. Początkowy RED: 7/7 nowych przypadków. Końcowe testy powiązane: 49/49; lifecycle po uzupełnieniu rzeczywistej zależności w środowisku wycinkowym: 11/11. Pełne kontrole: 731/731 Node 24, 350 testów Python z 2 pominiętymi, `tsc --noEmit` bez błędów oraz dwa identyczne buildy ZIP.

#### 5.11. Wyślij odblokowany samym podpisem

- **Dowód:** warunek kontroli może traktować obecność podpisu jako wystarczającą gotowość, mimo braku poprawnego obrazu albo trwającego/błędnego przetwarzania.
- **Zmiana:** Wyślij wymaga aktualnego, poprawnie zakodowanego obrazu, zgodnej wersji, dostępnych odbiorców i zakończonej walidacji. Podpis nigdy nie zastępuje payloadu. Przycisk jest zablokowany podczas przygotowania i po unieważnieniu.
- **Regresja:** sam podpis, stary obraz z nowym podpisem, przetwarzanie w toku, błąd kodowania i podwójny klik. Oczekiwane zero komend we wszystkich niegotowych stanach.
- **Zakończenie:** testy `ios-b6-caption`, kontrolek natywnych i nowe stany gotowości przechodzą; jedna akcja tworzy najwyżej jedną operację.
- **Zależności:** 4.1/4.2, 5.9/5.10. K0.
- **Wykonano 2026-11-08:** finalny podgląd ma generację i wersję, niepuste bajty, dozwolony format oraz poprawne wymiary. `updateCaption()` przyjmuje zmianę wyłącznie od właściciela aktualnego podglądu, a migawka wysyłki kopiuje `Uint8Array`. Jedna bramka `iosSendOperation()` wymaga aktualnego finalu, odbiorcy, nośnika, szyfrowania i kontekstu postaci; podpis, cooldown i właściciel są liczone przez `iosSendDisabled()`. Klik natychmiast blokuje przycisk. Początkowy RED: 7 z 9 przypadków; dwa pozostałe potwierdziły pojedynczą operację przy podwójnym wywołaniu i unieważnienie przez `clear()`. Końcowy zestaw powiązany: 105/105. Pełne kontrole: 740/740 Node 24, 350 testów Python z 2 pominiętymi, `tsc --noEmit` bez błędów oraz dwa identyczne buildy ZIP.

#### 5.12. Stary `iosPreviewUrl`

- **Dowód:** po awaitach podgląd może użyć URL zastąpionego lub odwołanego przez nowszą generację.
- **Zmiana:** URL należy do wersji podglądu; render i load sprawdzają właściciela. Stara kontynuacja jedynie zwalnia własny URL i nie przypisuje go do aktualnego UI.
- **Regresja:** dwa enkody z odwróconym zakończeniem, szybkie zastąpienie obrazu, błąd load starego URL i zamknięcie przed onload.
- **Zakończenie:** testy generacji i URL przechodzą; podgląd zawsze odpowiada aktualnym bajtom i nigdy nie odwołuje się do odwołanego URL.
- **Zależności:** 5.13 i 5.18. K1.
- **Wykonano 2026-11-08:** `iosPreviewUrl` jest rekordem z właścicielem, adresem i znacznikiem zwolnienia. `iosPreviewUrlFor()` zwalnia poprzednią wersję przed utworzeniem nowej, a `clearIosPreviewUrl()` działa idempotentnie i nie dotyka zasobu innego właściciela. Anulowanie, nowy pick, final, przeliczenie szarości, wysyłka i `iosAbort()` zwalniają właściwy adres; zdarzenia `load` oraz `error` sprawdzają właściciela. Początkowy RED: 5 z 7 przypadków; końcowe nowe testy 7/7 i zestaw powiązany 87/87. Pełne kontrole: 747/747 Node 24, 350 testów Python z 2 pominiętymi, `tsc --noEmit` bez błędów oraz dwa identyczne buildy ZIP.

#### 5.13. Globalne skutki starych generacji IoS

- **Dowód:** stare operacje mogą zmieniać globalny stan przetwarzania, błąd, przyciski i podgląd po zakończeniu nowszej generacji.
- **Zmiana:** każdy rung i callback nosi identyfikator generacji, kontaktu i szkicu; jedynie aktualna generacja może wykonać commit stanu. Anulowanie jest lokalne i nie uruchamia transportu.
- **Regresja:** pełna macierz kolejności sukces/błąd/timeout dla dwóch generacji, zmiana kontaktu i postaci, destroy w trakcie rungu.
- **Zakończenie:** `ios_state.test.mjs` rozszerzony o konkurencję i wszystkie nowe testy przechodzą; stare callbacki nie zmieniają globalnego UI.
- **Zależności:** wspólne wersje z 4.2/5.1. K0.
- **Wykonano 2026-11-08:** wspólna bramka `iosOperationCurrent()` łączy generację IoS z kontekstem postaci, kontaktu i uruchomienia pluginu. Stare prowizorki oraz rekompresje zakończone sukcesem, pustym wynikiem, błędem lub timeoutem nie wykonują zapisu, renderu, statusu ani zatrzymania nowszego audio; aktualna rekompresja zachowuje normalny sukces. Ostateczny RED na bazie 5.12: 8 z 9 przypadków, po implementacji nowe testy 9/9 i zestaw powiązany 106/106. Pełne kontrole: 756/756 Node 24 w 34 zestawach, 350 testów Python z 2 pominiętymi, `tsc --noEmit` bez błędów oraz dwa identyczne buildy ZIP.

#### 5.14. AVIF worker bez timeoutu i pełnego teardown

- **Dowód:** worker może nie odpowiedzieć, a operacja nie ma pełnego, wspólnego timeout/teardown. Korekta audytu: `avifWorkerBootP` jest resetowane po `onerror`, więc nie należy opisywać każdego błędu jako trwałej blokady kolejnych enkodów.
- **Zmiana:** timeout per zadanie, mapowanie requestId, anulowanie, terminate i kontrolowane odtworzenie workera. Każde zadanie rozstrzyga się dokładnie raz; nowa próba wymaga akcji gracza, nie automatycznego retry wysyłki.
- **Regresja:** brak odpowiedzi, odpowiedź po timeoutcie, worker error, zły requestId, terminate podczas kolejki i nowa generacja po błędzie.
- **Zakończenie:** testy workera i końcowy enkod/dekod AVIF przechodzą; brak wiszących Promise i aktywnych workerów po destroy.
- **Zależności:** 5.10, 5.13, 7.1. K1.
- **Wykonano 2026-11-08:** każde zadanie AVIF ma timeout obejmujący pobranie, inicjalizację i enkod. Generacja workera, mapowanie `requestId` oraz wspólne zakończenie gwarantują jednokrotne rozstrzygnięcie zadań, odrzucenie spóźnionych odpowiedzi, `terminate()`, revoke Blob URL i kontrolowane odtworzenie przy kolejnej operacji; `close()` przerywa także oczekiwanie na fetch. Ostateczny RED na bazie 5.13: 5 z 8 przypadków, po implementacji nowe testy 8/8 i zestaw powiązany 108/108. Pełne kontrole: 764/764 Node 24 w 34 zestawach, 350 testów Python z 2 pominiętymi, `tsc --noEmit` bez błędów oraz dwa identyczne buildy ZIP.

#### 5.15. Pełny dekod przed downscalem

- **Dowód:** tor dekoduje pełny obraz przed zmniejszeniem, co dla dużych wymiarów powoduje szczyt pamięci przed działaniem limitów docelowych.
- **Zmiana:** walidacja metadanych i limit pikseli przed alokacjami tam, gdzie API to umożliwia; preferowane `createImageBitmap` z opcjami resize, kontrolowany fallback dla przeglądarek bez tej funkcji. Nie zakładać, że sam resize option gwarantuje oszczędność na każdym silniku.
- **Regresja:** duże proporcje i wymiary, dekoder bez resize, przekroczenie limitu przed canvas oraz pomiar szczytowych alokacji w dostępnych środowiskach.
- **Zakończenie:** testy graniczne i dynamiczne Chromium/Firefox/WebKit przechodzą; błąd dekodowania zwalnia bitmapy i nie blokuje kolejnej świadomej próby.
- **Zależności:** 5.10, weryfikacja dynamiczna. K1.
- **Wykonano 2026-11-08:** `readImageMetadata()` odczytuje wymiary PNG, JPEG, GIF oraz WebP VP8/VP8L/VP8X bez dekodowania pikseli i sprawdza limity przed `createImageBitmap` oraz canvas. Duże obrazy są preferencyjnie dekodowane z resize do najwyżej 1024 px na dłuższej krawędzi; zignorowane lub odrzucone opcje mają kontrolowany fallback do canvas o docelowych wymiarach, a nieznane nagłówki zachowują walidację po dekodzie. JPEG z wykrytym EXIF nie korzysta z resize, aby zachować orientację. Bitmapa jest zamykana także po błędzie, a kolejna świadoma próba działa. Ostateczny RED na bazie 5.14: 13 z 16 przypadków, po implementacji nowe testy 16/16 i zestaw powiązany 96/96. Dynamiczny scenariusz w `e2e/media.spec.ts` mierzy opcje resize oraz alokacje RGBA i sprawdza odrzucenie nagłówka przed dekoderem; pełna macierz pozostaje jednorazową kontrolą przed wydaniem. Pełne kontrole: 780/780 Node 24 w 34 zestawach, 350 testów Python z 2 pominiętymi, `tsc --noEmit` bez błędów oraz dwa identyczne buildy ZIP.

#### 5.16. Warunkowe `bytes.buffer`

- **Dowód:** przekazanie całego `ArrayBuffer` zamiast widoku jest ryzykiem kontraktu dla przyszłych subarray; nie wykazano obecnej korupcji przy aktualnych wywołaniach.
- **Zmiana:** jedna funkcja konwersji bajtów respektuje `byteOffset` i `byteLength`, wykonuje dokładny slice/kopię wymaganego zakresu. Stosować przy wejściu WASM i transferze do workera.
- **Regresja:** Uint8Array będący subarray z niezerowym offsetem, bufor z dodatkowymi bajtami przed/po i zwykły pełny widok. Oczekiwana identyczna treść wyjściowa i brak dodatkowych bajtów.
- **Zakończenie:** nowe testy kontraktu i istniejące złote enkody przechodzą; przyszły subarray nie zmienia wyniku.
- **Zależności:** F, przed zmianami workerów. K2.
- **Wykonano 2026-11-08:** wspólna `exactArrayBuffer()` kopiuje dokładny zakres `Uint8Array` z uwzględnieniem `byteOffset` i `byteLength`. Korzystają z niej Blob dekodera, Blob URL, wejście WASM oraz transfer RGBA do workera; wynik workera zachowuje wcześniejszy dokładny slice. Ostateczny RED na bazie 5.15: 2 z 28 przypadków, oba dotyczyły dodatkowych bajtów w Blob dla subarray; strażnik workera i pełnego widoku przeszedł. Po implementacji nowe przypadki 28/28, a zestaw powiązany po utwardzeniu harnessu lifecycle bez zmiany asercji: 39/39. Pełne kontrole: 784/784 Node 24 w 34 zestawach, 350 testów Python z 2 pominiętymi, `tsc --noEmit` bez błędów oraz dwa identyczne buildy ZIP.

#### 5.17. Nieobsłużone `arrayBuffer()`

- **Dowód:** odczyt pliku/blobu może odrzucić Promise; brak wspólnej obsługi pozostawia stan przetwarzania i zasoby.
- **Zmiana:** await w kontrolowanym try/catch/finally, jednokrotne zakończenie generacji, zrozumiały błąd lokalny i zachowanie możliwości wyboru pliku. Brak wysyłki i automatycznego odczytu ponownego.
- **Regresja:** `arrayBuffer()` reject, błąd po zmianie generacji, błąd podczas destroy i poprawny odczyt po poprzednim błędzie.
- **Zakończenie:** nowe testy wejścia pliku i wszystkie testy IoS przechodzą; brak unhandled rejection i stanu „przetwarzam” po błędzie.
- **Zależności:** 5.10/5.13. K1.
- **Wykonano 2026-11-08:** wspólny `readFileForCharacter()` przechwytuje odrzucenie i synchroniczny błąd `arrayBuffer()`, zwraca kontrolowane `null` oraz pokazuje lokalny komunikat wyłącznie dla aktualnej operacji. Osobne generacje wyboru obrazu i audio odrzucają spóźnione wyniki oraz błędy; `iosAbort()` unieważnia także odczyt przed rozpoczęciem przetwarzania. Nie ma automatycznego ponowienia, a kolejny świadomy wybór po błędzie działa. Ostateczny RED na bazie 5.16: 7 z 19 przypadków, w tym nieobsłużone odrzucenia obrazu/audio oraz późny odczyt po anulowaniu. Po implementacji testy pliku 19/19 i zestaw powiązany 51/51. Pełne kontrole: 791/791 Node 24 w 34 zestawach, 350 testów Python z 2 pominiętymi, `tsc --noEmit` bez błędów oraz dwa identyczne buildy ZIP.

#### 5.18. Niepełne revoke Blob URL

- **Dowód:** nie wszystkie ścieżki zastąpienia, błędu, wipe, zamknięcia i destroy odwołują każdy utworzony URL.
- **Zmiana:** rejestr URL per właściciel/generacja; jedna idempotentna funkcja revoke wywoływana przy replace, cancel, wipe, zmianie kontaktu/postaci i destroy. Nie odwoływać URL nowszej generacji.
- **Regresja:** licznik create/revoke dla wszystkich wyjść, wielokrotny destroy, stary callback po revoke i wipe z aktywnym podglądem.
- **Zakończenie:** każdy utworzony URL ma dokładnie jedno logiczne zwolnienie, testy lifecycle i końcowa macierz przechodzą.
- **Zależności:** 5.12–5.14 i 7.1. K1.
- **Wykonano 2026-11-08:** wspólne `releaseContactImageUrls()` zwalnia historię kontaktu, a dla aktywnej rozmowy także podgląd i overlay. Odbiorczy oraz lokalny WIPE, zdalne i lokalne DELETE, usunięcie kontaktu i wszystkie sześć ścieżek ewiccji korzystają z idempotentnego `revokeImageUrl()`. WIPE nieaktywnego kontaktu nie dotyka zasobów innej rozmowy, porazka zapisu niczego nie zwalnia, a wielokrotne `destroy()` nie powtarza revoke. Ostateczny RED na bazie 5.17: 7 z 10 nowych przypadków oraz osobno 1 z 8 przypadków transakcji WIPE; strażnik wielokrotnego destroy przeszedł 12/12. Po implementacji zestaw ukierunkowany ma 37/37. Pełne kontrole: 802/802 Node 24 w 34 zestawach, 350 testów Python z 2 pominiętymi, `tsc --noEmit` bez błędów oraz dwa identyczne buildy ZIP o SHA-256 `7f7729421cf1cd070f0e2954d43d7fced204211f9c26175d8bba28ced9ee2946`.

### E. Klawiatura, fokus i dostępność — 6.1–6.8

#### 6.1. Enter podczas IME

- **Dowód:** obsługa Enter nie ma kompletnego guardu kompozycji; Enter potwierdzający IME może zostać potraktowany jako wysyłka lub skrót UI.
- **Zmiana:** respektować `KeyboardEvent.isComposing`, stan compositionstart/end i przypadek przeglądarki z keyCode 229. Zdarzenie kończące kompozycję nie może wysłać; dopiero osobny, świadomy Enter po zakończeniu działa według ustawień.
- **Regresja:** Enter w trakcie composition, compositionend tuż przed keydown, keyCode 229 i zwykły Enter po zakończeniu. Test musi wykazać zero komend dla potwierdzenia IME.
- **Zakończenie:** testy DOM i dynamiczne z polskimi znakami/emoji przechodzą; zwykłe wysyłanie Enterem nie ulega regresji.
- **Zależności:** D, przed globalnym bindem 6.2/6.3. K1.
- **Wykonano 2026-11-07:** wspólny stan kompozycji obejmuje `isComposing`, `keyCode 229`, `compositionstart/end` oraz krótki guard keydown kończącego kompozycję. Ten sam guard chroni kompozer, globalny bind, PTT, listę kontaktów i formularze; Enter potwierdzający IME nie wysyła ani nie przejmuje zdarzenia, a zwykły Enter, Shift+Enter i Ctrl+Enter zachowują dotychczasową semantykę. Dowód RED na bazie 6.8: 4/4 awarie; po implementacji nowe przypadki 4/4, ukierunkowane testy UI/audio 45/45, a pełny zestaw Node 24 ma 603/603 testów w 34 zestawach.

#### 6.2. Brak `stopPropagation()` obsłużonego binda

- **Dowód:** skrót obsłużony przez plugin może trafić również do binda hosta i wykonać drugą akcję.
- **Zmiana:** centralna funkcja skrótu zwraca, czy zdarzenie zostało obsłużone; tylko wtedy `preventDefault()` i `stopPropagation()`. Nie blokować zdarzeń nieobsłużonych ani pól hosta bez potrzeby.
- **Regresja:** ten sam skrót w pluginie i hoście, zagnieżdżone dialogi, zdarzenie nieobsłużone oraz propagation path z Shadow DOM.
- **Zakończenie:** dokładnie jedna akcja na obsłużony skrót; `ui1_modal_bind.test.mjs` i testy hosta przechodzą; brak globalnego przejmowania klawiatury.
- **Zależności:** 6.1, 6.3/6.4. K1.
- **Wykonano 2026-11-07:** `handleVoiceBindKeydown()` zwraca wynik rzeczywistego obsłużenia i dopiero wtedy wykonuje `preventDefault()` oraz `stopPropagation()`, więc konfliktowy listener hosta nie uruchamia drugiej akcji. Klawisz nieobsłużony, dialog modalny i zwykły bind w polu tekstowym pozostają nietknięte; rozpoznanie pola korzysta z `composedPath()`, również przy retargetowaniu Shadow DOM. Dowód RED na bazie 6.1: 3 awarie i 8 zielonych strażników; po implementacji nowe przypadki 11/11, ukierunkowane testy 59/59, a pełny zestaw Node 24 ma 614/614 testów w 34 zestawach.

#### 6.3. Tab, Enter, Space i modyfikatory w bindzie

- **Dowód:** bind może przechwytywać klawisze nawigacji/aktywacji i kombinacje Meta/Ctrl/Alt, które nie są jego rzeczywistym skrótem.
- **Zmiana:** jawna allowlista skrótów i kontekstów; Tab pozostaje nawigacją, Enter/Space aktywują właściwy kontrolny element, modyfikatory systemowe nie są interpretowane jako zwykły bind. Pola tekstowe i contenteditable mają własne reguły.
- **Regresja:** pełna tabela klawisz × modyfikator × fokus, w tym Tab/Shift+Tab, Enter, Space, Ctrl/Cmd+C/V, AltGraph i skrót pluginu.
- **Zakończenie:** testy klawiatury i dostępności przechodzą; nie ma niepołączonych pól ani konfliktu z hostem.
- **Zależności:** 6.1/6.2. K1.
- **Wykonano 2026-11-07:** `voiceBindPolicyError()` jest wspólną polityką zapisu i aktywacji. Tab, Enter, NumpadEnter i Space pozostają nawigacją lub aktywacją, Meta i AltGraph są odrzucane z komunikatem bez przejmowania zdarzenia, a zwykły bind nie działa w INPUT, TEXTAREA ani `contenteditable`, także przez `composedPath()`. Świadomie zapisany Ctrl+V poza polem tekstowym działa bez zmian, a dodatkowy Shift nadal blokuje dopasowanie. Dowód RED na bazie 6.2: 14 awarii i 3 zielone strażniki; po implementacji nowe przypadki 17/17, ukierunkowane testy 48/48, a pełny zestaw Node 24 ma 631/631 testów w 34 zestawach.

#### 6.4. Escape bez stanów przetwarzania

- **Dowód:** Escape zamyka warstwy bez pełnego uwzględnienia trwającego nagrania, enkodowania, wysyłki i brudnego formularza; może ukryć aktywną operację lub utracić dane.
- **Zmiana:** deterministyczna kolejność warstw: najpierw najwyższy dialog/dirty guard, potem jawnie anulowalne przetwarzanie, dopiero potem zamknięcie. Anulowanie sprząta zasoby i nie wysyła. Trwającej wysyłki nie wolno przedstawiać jako cofniętej przez zamknięcie UI.
- **Regresja:** Escape podczas IME, nagrania, decode, enkodowania, wysyłki, edycji brudnej i wielu modali. Test sprawdza zasoby, szkic i licznik komend.
- **Zakończenie:** `ui1_escape_layers`, `test_ctrl_discard.py` i nowe stany przetwarzania przechodzą; żaden Escape nie uruchamia komendy gry.
- **Zależności:** 4.2, E/F i 7.1. K1.
- **Wykonano 2026-11-07:** Escape obejmuje samotne `iosEncoding` i `vosProcessingFile`, zachowując pierwszeństwo dirty guarda, IME i pozostałych warstw. Anulowanie nie uruchamia komendy gry ani nie przedstawia trwającej wysyłki jako cofniętej. Operacja pliku VoS ma własną generację wspólną z `vosAbort()`, więc późny decode/encode po anulowaniu nie publikuje podglądu; nieanulowane przetwarzanie nadal kończy się poprawnym podglądem. Dowód RED na bazie 6.3: 3 behawioralne awarie i 5 zielonych strażników; po implementacji nowe przypadki 8/8, ukierunkowane testy 22/22, a pełny zestaw Node 24 ma 639/639 testów w 34 zestawach.

#### 6.5. Rerender i fokus

- **Dowód:** aktualizacje zastępują aktywne elementy i powodują utratę fokusu/karetki w polach, w tym poza podpisem VoS.
- **Zmiana:** stabilna struktura formularzy i aktualizacje atrybutów zamiast wymiany aktywnych węzłów; jeżeli wymiana jest nieunikniona, zapis i przywrócenie logicznego fokusu/selection tylko dla aktualnej wersji.
- **Regresja:** pisanie podczas GMCP, przyjścia wiadomości, timera TTL, zmiany statusu i resize; fokus wyszukiwarki emoji, podpisu i edycji kontaktu.
- **Zakończenie:** testy `ui2_aria_focus`, pól natywnych i nowe scenariusze asynchroniczne przechodzą; brak przeskoku fokusu między kontaktami.
- **Zależności:** 4.2, 5.5, D. K1.
- **Wykonano 2026-11-07:** rendery historii, listy kontaktów, pickera i emoji zapisują oraz przywracają logiczny fokus, wartości oznaczonych pól, karetkę, kierunek selection i zaznaczenie zwykłego tekstu wyłącznie w niezmienionym kontekście kontaktu i widoku. Stabilne klucze wpisów korzystają z `WeakMap`, kontrolki bez jawnego klucza otrzymują deterministyczny klucz zapasowy z kotwicą wpisu, a fokus jest przywracany bez przewijania. Zmiana kontaktu nie przenosi szkicu ani fokusu do innej rozmowy. Dowód RED na bazie 6.4: 8 behawioralnych awarii i 1 zielony strażnik; po implementacji nowe scenariusze 9/9, pełny Node 24 ma 648/648 testów w 34 zestawach, Python 350 testów OK (2 pominięte), `tsc --noEmit` przechodzi, a dwa buildy ZIP są bajtowo identyczne.

#### 6.6. Klikalne elementy niedostępne klawiaturą

- **Dowód:** część elementów ma click bez semantyki przycisku, fokusu i aktywacji Enter/Space.
- **Zmiana:** preferowane natywne `button`/`input`; wyjątki dostają poprawną rolę, tabIndex, nazwę dostępną i obsługę klawiszy. Element disabled jest niedostępny także semantycznie, nie tylko wizualnie.
- **Regresja:** kolejność Tab przez wszystkie kontrolki, Enter/Space na każdej akcji, disabled i ukryte warstwy. Test wykrywa click-only bez odpowiednika klawiatury.
- **Zakończenie:** `test_przyciski_natywne.py`, `test_kontrolki_natywne.py`, `ui2_*` i nowe pełne przejście UI przechodzą.
- **Zależności:** 6.3/6.5. K1.
- **Wykonano 2026-11-07:** znikająca wiadomość, miniatura obrazu, „nowe poniżej”, „sparuj” i „bez szyfr.” są natywnymi przyciskami `type="button"` z obsługą Enter i Space przez platformę, bez własnej emulacji klawiatury. Miniatura zachowuje dotychczasowy selektor i otwiera ten sam overlay przez przycisk-rodzic, a style dziedziczą typografię i motyw. `onContactListKeydown()` rozpoznaje Enter pochodzący z przycisku przez `composedPath()` i nie zamienia go w wybór rozmowy ani nie blokuje natywnego kliknięcia. Dowód RED na bazie 6.5: 6 behawioralnych awarii i 9 zielonych strażników; po implementacji scenariusze 6.5/6.6 mają 15/15, pełny Node 24 ma 654/654 testów w 34 zestawach, Python 350 testów OK (2 pominięte), `tsc --noEmit` przechodzi, a dwa buildy ZIP są bajtowo identyczne.

#### 6.7. Braki ARIA i statusów

- **Dowód:** dynamiczne statusy, dialogi i opisy błędów nie mają kompletnych relacji oraz ogłaszania; stare statusy delivered dodatkowo przekazują fałszywe znaczenie.
- **Zmiana:** nazwy i role dialogów, `aria-modal`, `aria-describedby`, powiązanie błędu z polem, `aria-busy` dla przetwarzania i umiarkowane live regiony. Teksty wyników: wysłano/wysłano częściowo/nie wysłano, bez odbioru/przeczytania.
- **Regresja:** automatyczne kontrole nazw i relacji, otwarcie/zamknięcie każdego dialogu, błąd formularza i wynik multipart. Testy nie mogą dopuszczać delivered/read jako stanu odbiorcy.
- **Zakończenie:** kontrole dostępności i końcowa macierz przechodzą; live region nie ogłasza stale starych operacji.
- **Zależności:** C/D/G. K1.
- **Wykonano 2026-11-07:** pola dodawania i edycji kontaktu mają dostępne nazwy, stałe powiązanie z komunikatem błędu oraz `aria-invalid` tylko na niepoprawnych polach; błędy są ogłaszane jako `alert`, a poprawna walidacja usuwa stary komunikat. Główny status jest jednym regionem `status` z `aria-live="polite"` i nie zapisuje ponownie niezmienionego tekstu. Oba menu mają role pozycji, jeden aktywny punkt Tab, obsługę strzałek/Home/End, fokus początkowy przy otwarciu oraz poprawne zawijanie i pomijanie pozycji wyłączonych. Dialogi mają nazwy, opisy i zgodną z zachowaniem wartość `aria-modal`; przetwarzanie VoS/IoS ustawia `aria-busy` i osobny umiarkowany status. Wyszukiwarka emoji oraz przełącznik wyciszenia mają dostępne nazwy, a wyniki multipart nadal opisują wyłącznie lokalny transport, bez odbioru i przeczytania. Dowód RED na bazie 6.6: 16 awarii i 1 zielony strażnik; po implementacji scenariusze 6.7 mają 17/17, pełny Node 24 ma 671/671 testów w 34 zestawach, Python 350 testów OK (2 pominięte), `tsc --noEmit` przechodzi, a dwa buildy ZIP są bajtowo identyczne.

#### 6.8. Końcowe białe znaki przy telepatii

- **Dowód:** konstrukcja komendy nośnika może pozostawić końcowe separatory/białe znaki, które zmieniają składnię lub wynik przekazu.
- **Zmiana:** walidacja niepustego payloadu i kanoniczne złożenie komendy bez dodatkowych końcowych białych znaków; nie modyfikować base32 ani treści wewnątrz szyfrogramu. Reguła wspólna dla wszystkich nośników, z limitem telepatii.
- **Regresja:** pusty payload, same białe znaki, pojedyncza/wiele linii, celownik z wieloma wyrazami i granica długości komendy.
- **Zakończenie:** testy komend szeptu/telepatii i nowe przypadki brzegowe przechodzą; żadna niepoprawna komenda nie opuszcza klienta.
- **Zależności:** C, wspólny transport 4.1–4.4. K1.
- **Wykonano 2026-11-07:** `normalizeComposerText()` usuwa wyłącznie końcowe białe znaki i jest wspólnym źródłem treści dla estymaty linii, blokady przycisku oraz rzeczywistej wysyłki. Granica dwóch linii z końcowymi spacjami, Enterami i sekwencjami whitespace nie jest już błędnie blokowana; początek i wnętrze tekstu pozostają nietknięte. Wspólny `bearerCommandFor()` kanonizuje payload dla szeptu i telepatii, odrzuca pustą treść, zachowuje wielowyrazowe formy adresata i nie zmienia base32. Dowód RED na bazie 4.8: 3/3 awarie, w tym wynik `linie: 3/2` zamiast `2/2` oraz końcowe separatory w komendzie; po implementacji nowe przypadki 3/3, a pełny zestaw Node 24 ma 599/599 testów w 34 zestawach.

### F. Lifecycle, kolekcje i dokumentacja — 7.1–7.4

#### 7.1. Niepełny `destroy()`

- **Dowód:** nie wszystkie listenery, timery, workery, AudioContext, tracki, Blob URL i oczekujące callbacki mają wspólne, idempotentne sprzątanie.
- **Zmiana:** rejestr wszystkich zasobów i jeden idempotentny `destroy()` używany również przy zmianie postaci/reinicjalizacji. Każdy callback po destroy jest no-op poza zwolnieniem własnych zasobów; żadna operacja nie wysyła po destroy.
- **Regresja:** destroy w każdym stanie: init, composition, seal/open, multipart, recording, worker, pending storage i aktywny podgląd; podwójny destroy i ponowna inicjalizacja.
- **Zakończenie:** `audio_destroy_lifecycle`, `ui1_state_cleanup`, `ui1_reopen_lifecycle`, `ui2_structure_lifecycle` i nowa tabela zasobów przechodzą; zero aktywnych zasobów i komend po destroy.
- **Zależności:** wspólne A/D/E/F; test końcowy obowiązkowy. K0.
- **Wykonano 2026-11-07:** `CharacterOperation` zawiera generację uruchomienia pluginu, więc operacja z poprzedniego cyklu nie staje się ponownie aktualna po destroy/reinit tej samej postaci. Wspólne, współdzielone `destroy()` unieważnia operacje przed sprzątaniem, zamyka VoS i IoS dokładnie raz oraz jest bezpieczne przy wywołaniach równoległych i powtórnych. Późna rejestracja okna i `createContent()` nie instalują zasobów po destroy. Operacje parowania, resetu, WIPE, DELETE, reakcji, TTL i zapisów ustawień sprawdzają aktualność przed skutkiem oraz po awaitach. Generacja odtwarzania VoS oddziela stare pompy od nowej kolejki, a reset czyści także `deletingEntries`. Adapter IoS zamyka worker przed i po `ready`, odrzuca oczekujące żądania, zwalnia Blob URL i blokuje późny boot oraz fallback. Początkowy dowód RED: 9/9 awarii na niezmienionej bazie; dodatkowe przypadki workera przed `ready` i późnego `createContent()` mają osobne dowody RED. Końcowa nowa macierz: 11/11.

#### 7.2. Nieograniczone ostatnie emoji

- **Dowód:** lista ostatnich emoji może rosnąć bez twardego limitu i być persistowana bez ograniczenia rozmiaru.
- **Zmiana:** ograniczona lista LRU z ustaloną pojemnością, deduplikacja, walidacja identyfikatorów i przycięcie przy odczycie. Limit jest stały i udokumentowany; brak wpływu na protokół.
- **Regresja:** więcej elementów niż limit, duplikaty, uszkodzony storage, nieznane ID i kolejność ostatnio używanych.
- **Zakończenie:** `emoji.js`, testy panelu i nowe testy kolekcji przechodzą; rozmiar persist jest ograniczony po każdej operacji.
- **Zależności:** walidacja storage z 3.11/4.9. K2.
- **Wykonano 2026-11-07:** wspólna normalizacja odczytu i zapisu ostatnich emoji dopuszcza wyłącznie identyfikatory z aktywnej palety, zachowuje pierwsze wystąpienie w kolejności LRU, deduplikuje i stosuje twardy limit 16. Ten sam limit obowiązuje render panelu oraz persist po każdej operacji, również przy identyfikatorze spoza palety. Uszkodzony JSON i wartość inna niż lista dają pustą historię. Początkowy RED na niezmienionej bazie: 4 awarie behawioralne i 1 przypadek poprawny; panel utworzył 5024 elementy zamiast 16. Końcowy wynik nowych testów: 5/5.

#### 7.3. Codec2 700C — kod i dokumentacja

- **Dowód:** `docs/ARKSZEPT-v1.md` opisuje codec_id 3 jako odrzucony na zawsze, natomiast aktualny kod ma ID 3 w `VOICE_KNOWN_CODECS` i obsługuje `C2_FRAME`. To sprzeczność źródeł prawdy, nie dowód błędu samego kodeka.
- **Zmiana:** bez ukrytej zmiany drutu ujednolicić dokumentację z aktualnym, zweryfikowanym kodem i opisać obsługiwany zakres 700C. Jeśli w przyszłości codec ma zostać usunięty, będzie to osobna decyzja wersji protokołu, nie korekta tekstu.
- **Regresja:** enkod/dekod poprawnego C2_FRAME, niepoprawna długość, caps i zachowanie starszego klienta zgodnie z aktualną specyfikacją; test dokumentów wykrywa sprzeczne „odrzucone”.
- **Zakończenie:** `vos-codec*`, `opus-golden` i nowe/zaktualizowane wektory Codec2 przechodzą; `ARKSZEPT-v1`, WIRE/UI i README są zgodne z kodem.
- **Zależności:** G po testach VoS; decyzja usunięcia kodeka nie jest częścią tego planu. K1.
- **Wykonano 2026-11-08:** kontrakt został doprecyzowany bez zmiany drutu i bez zmiany zachowania odbiorcy: `codec_id 3` pozostaje znanym identyfikatorem VOICE, parser go akceptuje, a złote wektory potwierdzają dekodowanie 700C bajtowo. Nadawcza drabinka nadal wybiera wyłącznie 6/0/1/2; gdy żaden wariant się nie mieści, zwraca `null` zamiast 700C. `voiceBitstreamComplete()` jest opisane jako walidator wyłącznie nadawczy, nie odbiorczy. Caps bit0/bit5 i stary bit3 zachowują dotychczasowe znaczenie. Początkowy RED na niezmienionej bazie: 3 testy dokumentacji, 5 awarii; cztery testy kontraktu przeszły na bazie 4/4 jako charakteryzacja istniejącego kodu. Po korekcie: 68/68 testów kontraktu, VoS, caps i złotych kodeków oraz 22/22 strażników dokumentacji. Pełne kontrole: 806/806 Node 24, 353 testy Python z 2 pominiętymi, `tsc --noEmit` bez błędów. Dwa identyczne buildy ZIP: 6 080 505 B, SHA-256 `82bd18c19769d128ab4de680547e0e18e29ce607081b158c0b89a6a348927d71`.

#### 7.4. README starego UI

- **Dowód:** README opisuje checkbox Telepatia w stopce i menu „Sparuj”, podczas gdy aktualne UI używa chipu nośnika i parowania w banerze/pigułce; zawiera również stare dostarczenie po echu.
- **Zmiana:** opisać aktualne kontrolki, świadome akcje, lokalny wynik, multipart/multicast, lokalne TTL, brak ACK i brak auto-send. Usunąć nieaktualne instrukcje i statusy odbiorcy.
- **Regresja:** test dokumentacji porównuje nazwy i obecność rzeczywistych kontrolek z kodem; wyszukiwanie zakazanych opisów delivered/read/timeout=niedostarczono.
- **Zakończenie:** README, `UI-v3`, `ARKSZEPT-v1` i `WIRE-v2` przechodzą test zgodności; instrukcja odpowiada końcowemu UI, nie tylko bazie audytu.
- **Zależności:** G po C/D i 7.3. K2.
- **Wykonano 2026-11-08:** README wskazuje rzeczywisty chip nośnika, parowanie w banerze/pigułce oraz oba warianty usuwania parowania. README, UI, WIRE i ARKSZEPT opisują lokalne wyniki `wyslano`, `wyslano-czesciowo` i `nie-wyslano`, zatrzymanie multipart po błędzie, zachowanie szkicu, niezależne nogi multicastu, lokalne TTL bez synchronizacji, techniczną rolę echa oraz brak ACK, statusów odbiorcy i automatycznych wysyłek. Normy zawierają także epokę i nośnik w kluczu reassembly, jedną własną oczekującą ofertę, limit uint32 z dokładnym komunikatem, reset liczników przy świadomym rekey oraz reguły IME, fokusu, wersji szkiców/podglądów i przetwarzania. PORT i PARITY przechodzą zakaz przenoszenia starych statusów. Finalny harness na niezmienionej bazie: 10 testów, 38 awarii; po korekcie 10/10 nowych i 32/32 wszystkich strażników dokumentacji. Pełne kontrole: 806/806 Node 24 w 36 zestawach, 363 testy Python OK (2 pominięte), TypeScript 7.0.2 `tsc --noEmit` bez błędów. Zakres nie zmienia źródeł paczki, więc ZIP pozostaje bez zmian.

## 6. Wymagane korekty dokumentacji normatywnej

Korekty wykonuje się w pakiecie G po ustabilizowaniu kodu, ale znaczenie transportu obowiązuje od razu i nie wolno implementować starych fragmentów.

### `docs/ARKSZEPT-v1.md`

- zachować §2 ZERO auto-send i rozszerzyć je o pełny kontrakt świadomej akcji;
- usunąć `delivered` z echa, timeout → niedostarczono i status per fragment jako model produktu;
- opisać lokalny wynik i błąd serwera bez czekania na odbiorcę;
- poprawić opis multicastu i telepatii: brak echa nie jest błędem, a wynik nie mówi o dostępności odbiorcy;
- ujednolicić TTL, WIPE, DELETE, REACTION i UNPAIR z kontraktem;
- usunąć sprzeczny opis Codec2 700C zgodnie z 7.3;
- opisać przyjęte reguły 3.7/3.13 bez zmiany formatu: jedna oczekująca oferta oraz twardy limit countera ze świadomym ponownym parowaniem.

### `docs/WIRE-v2.md`

- zachować ZERO auto-send i usunąć historyczne `delivered` z echa;
- poprawić §3.1: kolizja reassembly jest możliwa między epokami po rekey/reset; klucz wewnętrzny bufora zawiera epokę;
- opisać korelację echa jako techniczną i nieobowiązkową dla sukcesu;
- dopisać brak odpowiedzi na błędy, TTL i wygaśnięcie;
- opisać jedną oczekującą ofertę PAIR_REJECT i twardy limit liczników DELETE/REACTION bez zmiany pól drutu.

### `docs/UI-v3.md`

- zastąpić „✓ dostarczono”, pending → echo i niedostarczenie po timeoutcie wynikami lokalnymi;
- opisać wynik per noga multicastu i częściowy multipart;
- dodać wersje szkiców/podglądów, zachowanie fokusu, IME, klawiaturę i stany przetwarzania;
- opisać rozdzielenie zdalnego UNPAIR od lokalnego usunięcia parowania;
- opisać TTL od wysłania u nadawcy i od odszyfrowania u odbiorcy.

### `README.md`

- zaktualizować chip nośnika, parowanie w banerze/pigułce i aktualne menu;
- usunąć checkbox Telepatia w stopce jako opis obecnego UI;
- zastąpić śledzenie dostarczenia po echu krótkim, poprawnym opisem wyniku;
- zachować zwięzłą instrukcję bez wewnętrznych identyfikatorów zadań.

### Dokumenty portów

`docs/PORT.md` i `docs/PARITY-v1.json` nie mogą przenosić statusów delivered/read ani auto-send do innych klientów. Decyzje 3.7 i 3.13 nie zmieniają drutu. Reguły jednej oferty i limitu countera należy uwzględnić w specyfikacji wspólnej; przed deklaracją parytetu portów trzeba sprawdzić ich zachowanie testami.

## 7. Plan testów końcowych

### 7.1. Testy każdego commitu

1. Nowy test zachowania najpierw pada na niezmienionej bazie; wynik i dokładny przypadek zapisuje się w opisie pracy.
2. Po poprawce przechodzą: test nowy, pełny unittest, pełny node:test i rzeczywiste `tsc --noEmit`.
3. Testy nie mogą polegać wyłącznie na obecności tekstu w źródle tam, gdzie można sprawdzić zachowanie. Testy statyczne pozostają dodatkowym zabezpieczeniem struktury i dokumentacji.
4. Dla wyścigów stosuje się kontrolowane Promise i deterministyczną kolejność, nie losowe opóźnienia. Dla timeoutów — kontrolowany zegar.
5. Testy transportu liczą dokładne komendy i ich kolejność. Test odbioru/TTL/destroy wymaga zera komend.
6. Po zmianie źródeł paczki: dwa deterministyczne buildy, identyczny SHA-256, kontrola listy plików i porównanie każdego elementu ZIP ze źródłem.

### 7.2. Wymagane nowe grupy przypadków

- współbieżność seal/open/accept/rekey/teardown i persist failure;
- epoki reassembly po rekey/reset/unpair i zmianie postaci;
- korelacja błędów serwera bez echa jako warunku sukcesu;
- zero/część/całość dla każdej długości multipart i każdego nośnika;
- multicast z niezależnymi błędami i brakiem globalnej blokady;
- pełne przejścia WIPE/DELETE/REACTION/UNPAIR bez odpowiedzi odbiorcy;
- TTL z kontrolowanym zegarem i zero komend przy wygaśnięciu;
- ochrona szkicu, podpisu, podglądu i fokusu przy odwróconych awaitach;
- IME, Tab, Enter, Space, Meta/Ctrl/Alt, Escape i kolejność modali;
- zmiana postaci i destroy we wszystkich stanach asynchronicznych;
- VoS: krótkie audio, cap PCM, aliasing, MediaRecorder bez onstop, błędy kodeków i WASM;
- IoS: dokładny budżet, generacje, worker timeout, duże wymiary, subarray, odrzucenia Blob i pełne revoke;
- uszkodzone snapshoty, kolizje form i ograniczone kolekcje;
- brak unhandled rejection i wiszących Promise po wszystkich ścieżkach błędów.

### 7.3. Jedna pełna macierz przed wydaniem

Po zamknięciu wszystkich 53 pozycji uruchamia się pełną istniejącą macierz na Chromium, Firefox i obu partiycjach WebKit z aktualnej, przebudowanej paczki. Należy zachować wyniki per projekt, liczbę testów, artefakty i dokładny commit. Nowe scenariusze transportu muszą wykazać brak komend poza jawnymi akcjami gracza.

Osobno należy sprawdzić:

- świadome parowanie/akceptację/odrzucenie i reset bez automatycznej odpowiedzi;
- tekst, timed text, multipart, multicast, WIPE, DELETE, REACTION i oba warianty usuwania parowania;
- VoS i IoS z poprawnymi, błędnymi i anulowanymi operacjami;
- odbiór poprawny, zduplikowany, niepełny, z innej epoki i nieodszyfrowalny — zawsze zero komend zwrotnych;
- IME i dostępność klawiatury w rzeczywistym hoscie;
- brak dostarczania/read w tekstach UI i dokumentacji.

Nie wolno kompensować niestabilnego testu nieskończonymi ponowieniami. Przyczynę niestabilności trzeba naprawić przed uznaniem macierzy za wiarygodną.

## 8. Warunki zamknięcia całego planu

Plan jest zakończony dopiero, gdy jednocześnie:

1. wszystkie 53 pozycje mają wykonany zakres zgodnie z przyjętymi decyzjami;
2. każda poprawka ma lokalny dowód regresji na starej bazie i przechodzący test po poprawce;
3. pełne unittest, node:test i `tsc --noEmit` przechodzą na końcowym HEAD;
4. paczka jest świeża, deterministyczna i zgodna ze źródłami;
5. pełna macierz została uruchomiona raz na końcowym commicie i zakończyła się bez błędów;
6. nie ma automatycznych wysyłek, ACK, delivered/read, retry ani timeoutów zmieniających sukces w niepowodzenie;
7. TTL, rollback, multicast i UNPAIR są zgodne z `docs/ZASADY-TRANSPORTU.md`;
8. dokumentacja i testy statyczne nie zawierają starych sprzeczności;
9. kod i historia nowych zmian nie zawierają danych wrażliwych ani prawdziwych imion postaci;
10. wydanie, jeśli zostało zamówione, ma poprawną wersję, tag i opublikowany ZIP zgodny z testowanym commitem.

## 9. Cykl życia tego dokumentu

- Podczas pracy pozycje oznacza się w tym dokumencie razem z commitem zawierającym test i poprawkę. Nie przenosić wyników wyłącznie do czatu.
- Po spełnieniu wszystkich warunków z sekcji 8 aktywny plan jest usuwany z repo w osobnym, końcowym commicie dokumentacji. Nie zostawiać pustych planów ani list zamkniętych zadań jako stałej dokumentacji.
- `docs/AUDYT-UI-PROTOKOL-2026-11-06.md` pozostaje jako historyczne źródło i zakres dowodów.
- `docs/ZASADY-TRANSPORTU.md` pozostaje jako trwała norma produktu.
- Po usunięciu planu aktualne zasady, instrukcje i ograniczenia muszą znajdować się w dokumentach normatywnych; usunięcie planu nie może usunąć wiedzy potrzebnej do utrzymania kodu.

## 10. Indeks pokrycia

| Obszar | Pozycje | Liczba | Stan planu |
|---|---|---:|---|
| Kryptografia i protokół | 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9, 3.10, 3.11, 3.12, 3.13 | 13 | zaplanowano |
| Wysyłka i storage | 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.9, 4.10 | 10 | zaplanowano |
| VoS i IoS | 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8, 5.9, 5.10, 5.11, 5.12, 5.13, 5.14, 5.15, 5.16, 5.17, 5.18 | 18 | zaplanowano |
| Klawiatura i dostępność | 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.8 | 8 | zaplanowano |
| Lifecycle i dokumentacja | 7.1, 7.2, 7.3, 7.4 | 4 | 7.1–7.4 wykonano |
| **Razem** | **wszystkie ustalenia audytu** | **53** | **53/53 wykonane; przed końcową macierzą** |

## 11. Decyzje przyjęte 2026-11-06

1. **3.7 PAIR_REJECT:** bez zmiany formatu ramki. Na kontakt istnieje najwyżej jedna własna oczekująca oferta parowania; kolejna wymaga świadomego anulowania poprzedniej. Dzięki temu odrzucenie jest jednoznaczne.
2. **3.13 DELETE/REACTION:** bez zmiany szerokości pól. Countery `0..0xffffffff` są dozwolone, a kolejny seal po wyczerpaniu zakresu jest blokowany. Nowe parowanie jest świadome i resetuje liczniki nowej epoki; nie ma automatycznego rekey ani zawijania.

Obie decyzje zachowują format drutu. Nie ma otwartych decyzji protokołu blokujących implementację planu. Zwykłe ponowne zalogowanie lub przeładowanie klienta nie resetuje countera, ponieważ stan sesji jest odczytywany z persist; reset następuje przy nowych kluczach albo usunięciu stanu parowania.
