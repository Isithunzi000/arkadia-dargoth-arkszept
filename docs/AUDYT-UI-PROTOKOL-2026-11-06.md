# ArkSzept Dargoth 4.1.0 — pełny audyt UI, danych wejściowych i protokołu

Data: 2026-11-06  
Audytowany HEAD: `1d1c042f46b0cdb4bfeb3c2610167df7f88f130f`  
Wydanie: `v4.1.0`, commit `0c59aa10d882aadce7b03a84f7bc78959d67880c`  
Status: dokument historyczny i źródło ustaleń dla planu napraw.

## Zasada utrwalenia

Poniższy raport jest zachowany bez zmian merytorycznych. Zachowuje oznaczenia P/W/D/B/S/HP, ograniczenia dowodów i opis stanu sprzed decyzji transportowych z 2026-11-06. Nadrzędny, aktualny kontrakt znajduje się w `docs/ZASADY-TRANSPORTU.md`; kompletna macierz 53 ustaleń i sposób ich zamknięcia — w `docs/PLAN-NAPRAW-AUDYT-2026-11-06.md`.

Dokumentu nie należy używać do wnioskowania, że timeout, brak echa albo brak odpowiedzi odbiorcy oznacza niedostarczenie. Starsze opisy takiego modelu w cytowanej dokumentacji są historyczne i zostały unieważnione przez aneks na końcu oraz przez kontrakt transportu.

## Ograniczenia dowodów

- Wnioski oznaczone P potwierdzono statycznie w kodzie wskazanego HEAD; nie jest to równoważne dynamicznemu reprodukowaniu w przeglądarce.
- Nie uzyskano kompletnego `avif_wasm.js` ani nie zbadano zawartości `dist/arkszept.zip`. Żaden wniosek nie opiera się na częściowym pliku WASM.
- Zachowania zależne od Safari, MediaRecorder, Web Audio i rzeczywistego hosta wymagają testów dynamicznych zaplanowanych w macierzy.
- Historyczne wyniki bramek z handoffu nie były ponownie wykonywane podczas audytu.

---

Raport pełnego audytu ArkSzept Dargoth UI 4.1.0
1. Zakres i wiarygodność ustaleń
Audyt objął stan main wskazany w handoffie:
HEAD: 1d1c042f46b0cdb4bfeb3c2610167df7f88f130f;
commit wydania: 0c59aa10d882aadce7b03a84f7bc78959d67880c;
wersja: v4.1.0;
główne pliki: index.ts, wire.js, vos.js, arkszept_audio.js, arkszept_audio_worklet.js, webm.js, ios.js, ios_state.js, emoji.js, testy oraz dokumentacja.
Zweryfikowano rozmiarem i git-SHA1 161 z 163 blobów. Nie uzyskano kompletnych:
avif_wasm.js;
dist/arkszept.zip.
Częściowy avif_wasm.js.partial nie został użyty jako podstawa wniosków.
Znaczenie oznaczeń
P — defekt potwierdzony przez analizę kodu; nie oznacza automatycznie dynamicznego odtworzenia w przeglądarce.
W — ryzyko warunkowe, zależne np. od hosta, uszkodzonego storage, braku CSPRNG, aktywnego ataku albo konkretnego timingu.
D — decyzja projektowa albo ograniczenie, którego nie należy mylić z defektem.
B — istniejący test behawioralny.
S — istniejący test głównie statyczny.
HP — test obejmuje podstawową poprawną ścieżkę, ale nie opisany przypadek brzegowy.
Brak — nie znaleziono testu danego przypadku.
Nie wykonano zmian w repozytorium, nowych testów, commitów ani uruchomień CI. Historyczne wyniki testów z handoffu nie były ponownie wykonywane.
2. Najważniejszy wniosek
Najpoważniejszym ustaleniem jest wyścig w Session2.seal(), który przy dwóch równoczesnych wysyłkach na tej samej sesji może użyć tego samego klucza i licznika AES-GCM dla dwóch różnych wiadomości.
Nie jest to wyłącznie teoretyczny problem niedostępny z UI: zwykły tekst, multicast i część mediów nie mają wspólnego blokowania równoległych operacji. Istniejące testy ratcheta sprawdzają operacje sekwencyjne i nie pokrywają takiej współbieżności.
Poza tym najważniejsze grupy problemów to:
wyścigi Session2.open() oraz możliwość nadpisania nowego stanu przez starą kontynuację;
wyścigi akceptacji parowania i przywracania sesji;
rejestracja oczekiwania na echo dopiero po transporcie;
kolizje echa między kontaktami i kontrolkami;
brak epoki sesji w reassembly;
nieatomowe operacje WIPE, REACTION, UNPAIR i części kontrolek;
brak unieważniania starych operacji VoS/IoS;
błędny lub nieaktualny podgląd obrazu w określonych przepływach;
utrata szkicu, fokusu i problemy IME;
niepełne zwalnianie zasobów i zamykanie operacji w destroy().
3. Kryptografia, ratchet i protokół
3.1. Krytyczny wyścig Session2.seal()
Ważność: krytyczna · P
Lokalizacja: wire.js:1492–1507
Warunek: dwa wywołania seal() na tej samej sesji nachodzą na siebie przed zakończeniem pierwszego await encryptMsg2(...).
Skutek:
oba wywołania pobierają ten sam counter i kSend;
mogą zaszyfrować różne plaintexty tym samym kluczem i nonce AES-GCM;
oba ustawiają później nextSend = counter + 1;
rollback jednej operacji może cofnąć stan zapisany przez drugą;
teardown lub rekey podczas awaitów nie unieważnia starej kontynuacji, ponieważ active jest sprawdzane tylko na początku.
Dowód: brak mutexa, kolejki lub rezerwacji licznika przed pierwszym awaitem. UI posiada ścieżki bez wspólnego blokowania wysyłek.
Testy: wire-ratchet.test.mjs — B, ale sekwencyjne: poprawny ratchet, duplikaty, MAX_SKIP, rollback pojedynczego seal() i restart. Nie znaleziono dwóch zatrzymanych współbieżnych seal().
RED: zatrzymać encryptMsg2() dla dwóch wywołań, uruchomić je na jednej sesji i zwolnić w różnej kolejności. Test musi wymagać różnych counterów, braku ponownego użycia nonce oraz spójnego stanu po sukcesie i awarii persistu.
3.2. Wyścigi Session2.open()
Ważność: wysoka · P
Lokalizacja: wire.js:1524–1555; asynchroniczne uruchamianie dispatchu w Reassembler, wire.js:97–192
Warunek: dwa komunikaty są otwierane równolegle albo podczas open() następuje rekey/teardown.
Skutek:
dwie operacje mogą przejść kontrolę lastRecv przed aktualizacją stanu;
starszy wynik może cofnąć kRecv i lastRecv;
ten sam counter może zostać odszyfrowany i zdispatchowany dwa razy;
stare otwarcie może nadpisać nową epokę sesji;
wynik persist() po poprawnym otwarciu jest ignorowany.
Reassembler.onComplete uruchamia void decodeAndDispatch(...), więc kolejność TCP nie zapewnia sekwencyjnego przetwarzania.
Testy: wire-ratchet.test.mjs — B, bez współbieżnych open() i bez rekey/teardown podczas zatrzymanego krypto.
RED: dwa odroczone otwarcia dla counterów N i N+1 zakończyć w odwrotnej kolejności; osobno otworzyć dwa razy ten sam counter; w trzecim wariancie wykonać rekey podczas open() i sprawdzić brak publikacji starego stanu.
3.3. Wyścigi clickAccept() i rxAccept()
Ważność: wysoka · P
Lokalizacja: wire.js:1725–1785; blokowanie UI index.ts:4394–4594
Warunek: podczas asynchronicznej derywacji kluczy przyjdzie nowa oferta, ACCEPT, reset albo UNPAIR.
Skutek:
PAIR_ACCEPT może zawierać echo innej oferty niż ta użyta do kluczy;
ponowne użycie this.incoming może trafić na null;
stara akceptacja może przywrócić sesję po lokalnym rozparowaniu;
rxAccept() po derywacji wykonuje rekey bez sprawdzenia, czy kontekst nadal jest aktualny;
wyniki persist() są ignorowane.
Globalne busy w UI nie blokuje przychodzących ramek.
Testy: wire2.test.mjs — B/HP: poprawne parowanie, skrzyżowane oferty, starsze oferty, re-pair i duplikat ACCEPT. Brak podmiany incoming oraz teardown podczas derywacji.
RED: zatrzymać deriveSessionKeys2(), podmienić ofertę lub wykonać UNPAIR/reset, następnie zwolnić starą derywację. Nie może powstać sesja z innej epoki ani ACCEPT z niespójnym echem.
3.4. Reassembly nie rozróżnia epok sesji
Ważność: wysoka · P
Lokalizacja: wire.js:97–192
Warunek: pozostaje niekompletna wiadomość, po czym następuje re-pair/reset liczników i nowa wiadomość otrzymuje ten sam sender:msgId.
Skutek:
stare i nowe fragmenty mogą zostać zmieszane;
pierwszy fragment starej wiadomości może zablokować nową;
po timeoutcie może zostać pokazany częściowy szyfrogram albo nowa wiadomość może zniknąć.
Dodatkowym warunkiem zwiększającym prawdopodobieństwo jest 15-bitowe msgId, zawijające się co 32 768 wiadomości.
Testy: testy reassembly i re-pair w wire*.test.mjs — B, ale nie znaleziono przypadku łączącego stary niekompletny bufor z nową epoką.
RED: pozostawić stary fragment, wykonać re-pair, wysłać nową wiadomość o tym samym msgId; stary bufor nie może uczestniczyć w nowym składaniu.
3.5. Kolizje kontrolnego echa i stałego AAA
Ważność: wysoka · P
Lokalizacja: wire.js:255–265; index.ts:1881–1930, 4394–4594
Warunek: dwie kontrolki pozasesyjne są wysyłane równolegle albo echo o zgodnym msgId nadejdzie w kontekście innej operacji.
Skutek:
EchoTracker.register() kasuje timer i nadpisuje metadane poprzedniej operacji o tym samym ID;
PAIR_OFFER/ACCEPT/REJECT/RESET_NOTIFY używają stałego AAA;
handleEcho() wywołuje controlEcho.matchEcho(ctlKey(msgId)) przed pełnym sprawdzeniem właściciela/targetu;
globalne lastSentRef, lastSentAt i pairCtrlSendFailed mogą zostać nadpisane;
echo może potwierdzić niewłaściwą operację albo pozostawić właściwą nierozstrzygniętą.
Testy: test_ctrl_discard.py — głównie S; test_protocol.py potwierdza podział namespace’ów. Brak współbieżnych kontrolek AAA i kolizji między kontaktami.
RED: zarejestrować dwie różne kontrolki AAA, dostarczyć echo w odwrotnej kolejności i z niezgodnym targetem; każde potwierdzenie musi być przypisane wyłącznie do właściwej operacji.
3.6. Fallback deszyfracji może przerwać się na niewłaściwym dup
Ważność: wysoka · P
Lokalizacja: index.ts:1546–1612
Warunek: bezpośrednia identyfikacja kontaktu zawiedzie, a podczas skanowania wszystkich kontaktów niewłaściwa sesja zwróci dup przed znalezieniem właściwego klucza.
Skutek: pętla przerywa poszukiwanie. Poprawna wiadomość może zostać połknięta albo właściwy desync nie zostanie zgłoszony. dup wynika z licznika przed uwierzytelnieniem, więc nie dowodzi, że trafiono właściwy kontakt.
Testy: nie znaleziono behawioralnego testu tego fallbacku z kilkoma kontaktami.
RED: przygotować niewłaściwy kontakt zwracający dup przed właściwym kontaktem zdolny otworzyć ramkę; wiadomość musi zostać otwarta dokładnie raz.
3.7. PAIR_REJECT nie identyfikuje odrzucanej oferty
Ważność: średnia · P, skutek zależny od timingu
Lokalizacja: wire.js:1794–1801
Warunek: użytkownik ma kilka wychodzących ofert, a opóźniony REJECT dotyczy starszej z nich.
Skutek: pending.pop() usuwa najnowszą ofertę, niekoniecznie tę odrzuconą.
Testy: wire-reject.test.mjs — B, potwierdza obecne pending.pop() jako oczekiwane zachowanie, ale nie rozstrzyga opóźnionego REJECT starszej oferty.
RED: dwie wychodzące oferty, REJECT dla starszej, następnie kontrola, że nowsza pozostaje aktywna. Jeżeli protokół nie pozwala tego rozstrzygnąć, trzeba jawnie opisać ograniczenie i zmienić regułę wyboru albo protokół.
3.8. clickUnpair() wykonuje teardown mimo nieudanego seal
Ważność: wysoka · P
Lokalizacja: wire.js:1840–1847
Warunek: session.seal(buildUnpairInner()) zwróci błąd, np. przez awarię persistu.
Skutek: frame pozostaje puste, ale teardown() i tak usuwa lokalną sesję. Rozmówca nie otrzymuje UNPAIR, a wywołujący nie otrzymuje przyczyny niepowodzenia.
Testy: poprawne UNPAIR — HP; nie znaleziono testu nieudanego seal przed teardown.
RED: wymusić seal(): {ok:false} i sprawdzić, że API nie przedstawia operacji jako poprawnego UNPAIR oraz że decyzja o lokalnym teardown jest jawna i spójna z UI.
3.9. Wyścigi i trwałość EntropyPool2
Ważność: wysoka warunkowo · W/P
Lokalizacja: wire.js:1968–2027
Warunek: używana jest ścieżka zapasowa bez CSPRNG, a addEvent()/draw() nachodzą na siebie albo persist zawiedzie.
Skutek:
współbieżne addEvent() wychodzą od tej samej starej puli — ostatni zapis wygrywa;
events++ liczy wywołania także przy utracie składników;
draw() i addEvent() mogą nadpisywać swoje rotacje;
stirEntropy() uruchamia operacje bez oczekiwania;
draw() zwraca out jako klucz i jednocześnie zapisuje go jako nową pulę;
ignorowany nieudany persist może po restarcie przywrócić starą pulę i draws, stwarzając warunki do ponownego wyprowadzenia tego samego materiału.
Komentarz dokumentacyjny o poborze „nie zmieniającym puli” jest rozjechany z implementacją A7.
Testy: nie znaleziono współbieżnych testów puli ani restartu po nieudanym persist.
RED: dwa odroczone addEvent(), równoległe draw()/addEvent() oraz restart po odrzuconym persist. Test musi wykrywać utratę składników i ponowne użycie stanu.
3.10. Brak odrzucenia all-zero shared secret X25519
Ważność: wysoka warunkowo · W
Lokalizacja: wire.js:1290–1305
Warunek: aktywny atakujący dostarczy punkt publiczny niskiego rzędu, a biblioteka X25519 zwróci samo shared secret bez własnego odrzucenia.
Skutek: derywacja może rozpocząć się od przewidywalnego, zerowego sekretu. Sam x25519() sprawdza jedynie długości 32 bajtów.
Testy: nie znaleziono wektorów punktów niskiego rzędu ani wymagania odrzucenia all-zero.
RED: wektory X25519 prowadzące do all-zero muszą zakończyć parowanie błędem przed HKDF i przed utworzeniem sesji.
3.11. Niedostateczna walidacja snapshotów sesji
Ważność: średnia · W
Lokalizacja: index.ts:1050–1097, 1128–1144
Warunek: storage jest uszkodzony, zmodyfikowany zewnętrznie albo pochodzi z niezgodnej wersji.
Skutek: akceptowane są m.in. liczniki bez wymogu safe integer i nieujemności, klucze bez sprawdzenia 32 bajtów, ponadlimitowe oferty oraz nie w pełni spójne stany. events i draws mogą być skończone, ale niecałkowite lub ujemne.
Testy: testy restartu — B/HP dla poprawnych snapshotów; brak pełnej macierzy nieprawidłowych pól.
RED: tabela uszkodzonych snapshotów: NaN, ujemne, ułamkowe, 2^53, złe długości kluczy, nadmiar ofert i sprzeczne kombinacje stanów. Każdy przypadek musi zostać odrzucony albo bezpiecznie znormalizowany.
3.12. TTL w konstruktorze silnika może się zawinąć
Ważność: niska · P, ograniczone aktualnym UI
Lokalizacja: wire.js:822–833
Warunek: niezaufane wywołanie buildTextTimedInner() z TTL spoza 1–3600 lub wartością niecałkowitą.
Skutek: Number(ttlSec) >>> 0 może zawinąć wartość. Odbiorca odrzuci nieprawidłowy TTL. Aktualne presety UI i loadTtlSec() ograniczają bezpośrednią ekspozycję.
Testy: testy parsera odbiorczego — B; brak pełnego kontraktu wejściowego konstruktora.
RED: wartości 0, -1, 3601, ułamkowe, NaN, Infinity i 2^32+n muszą zostać odrzucone przed złożeniem ramki.
3.13. DELETE i REACTION mają węższy zakres niż counter sesji
Ważność: niska, odległa granica · P
Lokalizacja: wire.js:845–866, 951–965; counter MSG do Number.MAX_SAFE_INTEGER
Warunek: w jednej epoce sesji zostanie przekroczone 2^32−1 nowych wiadomości.
Skutek: nowe wpisy nadal mogą używać większych counterów, ale zdalne DELETE i REACTION przestaną być dla nich dostępne z powodu limitu uint32.
Testy: brak przypadku powyżej uint32.
RED: wiadomość z counterem 2^32 i próba zbudowania DELETE/REACTION; kontrakt musi być spójny albo jawnie ograniczać maksymalny counter sesji.
4. Wysyłka, echo, kontrolki i trwałość stanu
4.1. Pending tekstu i multicastu jest rejestrowane po transporcie
Ważność: wysoka · P
Lokalizacja: index.ts:5901–6041, 6073–6244, transport 1188–1217
Warunek: echo albo kontekstowy błąd gry dotrze przed zakończeniem await sendFrameLines(...).
Skutek:
własne echo może zostać uznane za obce;
szyfrogram może zostać pokazany zamiast dopasowany do wpisu;
później może powstać fałszywy timeout/failed;
przy multipart echo pierwszego fragmentu może nadejść przed wysłaniem kolejnych i przed rejestracją pending.
Testy: test_pending_sends.py — S; nie wykonuje wczesnego echa ani błędu przed rejestracją.
RED: zatrzymać command.send(), dostarczyć echo/błąd gry przed jego rozstrzygnięciem, potem zakończyć transport. Wpis musi być dopasowany dokładnie raz i bez późnego fałszywego timeoutu.
4.2. Brak wspólnego blokowania wysyłek i utrata nowego szkicu
Ważność: wysoka · P
Lokalizacja: index.ts:5901–6041, szczególnie 5939, 6037
Warunek: użytkownik szybko naciska Enter/klika Wyślij albo podczas awaitu dopisuje tekst bądź zmienia rozmowę.
Skutek:
sendText() nie ustawia setBusy(true) i nie ma lokalnego guardu trwającej operacji;
możliwe są równoległe seal() na tej samej sesji;
po awaitach bezwarunkowe ui.textarea.value = "" usuwa aktualny szkic, także nowy lub należący do innej rozmowy;
późny render i operacje przewijania mogą dotyczyć już innego kontekstu.
Testy: e2e/audit-2-inputs.spec.ts — B/HP dla pól i zwykłych danych; brak modyfikacji szkicu podczas awaitu i współbieżnych wysyłek.
RED: rozpocząć wysyłkę A, przed jej zakończeniem wpisać B albo przełączyć rozmowę i wpisać C. Zakończenie A nie może usunąć B/C ani uruchomić drugiego równoleglego seal na tej samej sesji.
4.3. Częściowa awaria multipart jest raportowana jako „Nie wysłano”
Ważność: średnia · P
Lokalizacja: index.ts:1188–1217
Warunek: pierwsza linia ramki zostanie wysłana, a kolejna rzuci wyjątek.
Skutek: funkcja zwraca {ok:false} bez informacji o liczbie wysłanych części. Nadawca widzi ogólne „Nie wysłano”, nie tworzy wpisu ani pending, natomiast odbiorca może po timeoutcie reassembly zobaczyć częściowy szyfrogram.
Testy: testy multipart obejmują konstrukcję i poprawne składanie — B/HP; brak awarii środkowej linii transportu.
RED: trzy fragmenty, sukces pierwszego, wyjątek drugiego. Wynik musi rozróżniać „nic nie wysłano” od „wysłano częściowo” i uruchamiać spójne postępowanie dla obu stron.
4.4. Multicast nie jest izolowany od innych wysyłek
Ważność: wysoka · P
Lokalizacja: index.ts:6073–6244
Warunek: podczas jednej grupy multicast użytkownik uruchomi drugą grupę, zwykły tekst albo medium na wspólnej sesji.
Skutek: szeregowanie obejmuje tylko nogi jednej grupy. Nadal możliwe są wyścigi ratcheta, nadpisanie pending i niespójne statusy. Dodatkowo:
jawna noga multicastu jest oznaczana delivered zaraz po command.send, mimo braku śledzenia echa;
pendingSends.set() może nadpisać wcześniejszy wpis bez rozstrzygnięcia starego onDone;
noticedEchoes jest globalnym zbiorem samych msgId, bez kontaktu;
nośnik w metadanych może być zapisany sprzed awaitu, podczas gdy transport używa aktualnego bearerOf(c).
Końcowy limit telepatii nadal zapobiega wysłaniu ponad dwie linie; nie stwierdzono tutaj przekroczenia tego limitu.
Testy: test_pending_sends.py — S; testy multicast — B/HP dla szeregowych nóg. Brak dwóch grup i zwykłej wysyłki na wspólnych sesjach.
RED: dwa multicasty plus zwykły tekst na tej samej sesji, zgodne msgId na dwóch kontaktach i zmiana nośnika podczas awaitu. Wszystkie statusy i echa muszą pozostać przypisane do właściwych operacji.
4.5. Kolizje form kontaktów w resolvePendingKey()
Ważność: średnia · P
Lokalizacja: index.ts:2441–2453
Warunek: kilka kontaktów pasuje do odebranego dopełniacza lub celownika.
Skutek: pętla przypisuje kolejne trafienia do owner, więc wygrywa ostatni kontakt. Komentarz deklaruje rozstrzyganie tylko jednoznacznych trafień, ale kod tego nie egzekwuje. Wymóg jednoznaczności dotyczy tylko późniejszego fallbackowego skanu pending.
Testy: test_pending_sends.py — S, sprawdza obecność helperów i hits.length === 1, ale nie wykonuje kolizji form.
RED: dwa kontakty o kolidującym dopełniaczu/celowniku i jedno echo. Żaden wpis nie może zostać dopasowany, dopóki właściciel nie jest jednoznaczny.
4.6. Natychmiastowe sendFrameLines() → {ok:false} nie domyka kontrolek
Ważność: wysoka · P
Lokalizacja: index.ts:4394–4594, także WIPE i REACTION
Warunek: lokalny transport odmawia natychmiast, zanim powstanie błąd gry.
Skutek:
doPairClick() pozostawia ofertę pending i nie discarduje AAA;
doAcceptClick() pozostawia lokalny rekey i aktywne echo;
doRejectClick() ma już usuniętą ofertę przychodzącą;
doUnpairClick() i doResetNotifyClick() pozostawiają teardown;
timery echa mogą później nadpisać właściwy komunikat błędu stanem „brak potwierdzenia”;
WIPE i REACTION również nie discardują kontrolnego echa przy lokalnym !r.ok.
Brak rollbacku akceptacji przy błędzie gry jest udokumentowaną decyzją. Defektem jest brak spójnego, odrębnego domknięcia natychmiastowej lokalnej odmowy transportu.
Testy: test_ctrl_send_error.py — S; e2e/parowanie-blad.spec.ts — B, ale wstrzykuje błąd gry, nie lokalne {ok:false}.
RED: osobny przypadek dla każdej kontrolki z sendFrameLines() → {ok:false}; sprawdzić stan maszyny, oferty, historia, timery, discard echa i końcowy komunikat.
4.7. WIPE kasuje historię bez rollbacku
Ważność: wysoka · P
Lokalizacja: index.ts:5694–5730
Warunek: po wyczyszczeniu lokalnej historii zawiedzie session.seal(), persist albo transport.
Skutek: lokalna historia pozostaje utracona, a rozmówca nie otrzymuje WIPE. Nie ma przywrócenia snapshotu. Komentarz w handleSendError() dokumentuje pozostawienie skutków optymistycznych, ale nie zapewnia użytkownikowi spójnej operacji.
Testy: test_ui.py — S dla kontraktów WIPE/DELETE; brak behawioralnego rollbacku przy seal/persist/local transport failure.
RED: historia z tekstem i obrazem, nieudany seal oraz osobno nieudany transport. Test musi rozstrzygnąć, czy historia jest przywracana, czy operacja jest jawnie oznaczana jako tylko lokalna — bez fałszywego stanu zdalnego WIPE.
4.8. REACTION pozostaje lokalnie mimo niepowodzenia
Ważność: średnia · P
Lokalizacja: index.ts:7925–7952
Warunek: po toggleReactionLocal(...) zawiedzie seal, persist, transport albo upłynie timeout echa.
Skutek: użytkownik widzi reakcję, która nie dotarła. Lokalny stan nie jest cofany, a lokalne !r.ok nie discarduje echa.
Testy: testy statyczne kontrolek — S; brak pełnej macierzy niepowodzeń reakcji.
RED: cztery osobne przypadki: seal failure, persist failure, local transport false i timeout echa. Stan reakcji i status muszą być zgodne z przyjętym kontraktem.
4.9. Zapis kontaktów i ustawień może zawieść mimo komunikatu sukcesu
Ważność: średnia · P
Lokalizacja: index.ts:980–987, 2017–2029, 4372–4382, 5661–5673
Warunek: localStorage zgłosi quota/privacy/security error.
Skutek:
saveContacts() połyka błąd;
dodanie kontaktu zamyka formularz bez potwierdzenia trwałości;
edycja pokazuje „Zapisano formy kontaktu...”;
TTL pokazuje nowy stan mimo nieudanego zapisu;
podobnie zachowują się saveEnterSends(), saveVoiceBind(), saveIosGray() i zapis ostatnich emoji.
Po restarcie ustawienia mogą wrócić do poprzednich wartości mimo wcześniejszego komunikatu sukcesu.
Testy: brak macierzy błędów storage dla tych operacji.
RED: setter storage rzuca wyjątek dla każdego ustawienia i kontaktu. UI nie może pokazywać trwałego sukcesu, a stan po ponownym załadowaniu musi być zgodny z komunikatem.
4.10. Dynamiczny prefiks postaci może przepiąć stary stan do nowej postaci
Ważność: wysoka warunkowo · W
Lokalizacja: index.ts:939–950, 1941–1947 oraz funkcje kluczy storage
Warunek: host zmienia currentCharacter bez pełnego destroy()/init() pluginu.
Skutek: kontakty i maszyny starej postaci pozostają w RAM, ale kolejne klucze storage są wyliczane dla nowej postaci. Persist może zapisać stare obiekty w nowej przestrzeni. Przy błędzie odczytu currentCharacter dodatkowo następuje powrót do przestrzeni nieprefiksowanej.
Nie znaleziono listenera storage/GMCP przeładowującego kontakty przy samej zmianie postaci.
Testy: nie znaleziono testu zmiany postaci bez reinicjalizacji.
RED: zainicjalizować postać A, zmienić wyłącznie currentCharacter na B, wykonać persist i odczyt. Dane A nie mogą trafić do B ani do przestrzeni wspólnej.
5. VoS, IoS i zasoby mediów
5.1. Przetwarzanie pliku audio nie ma unieważnienia kontekstu
Ważność: wysoka · P
Lokalizacja: index.ts:6770–6847
Warunek: podczas awaitów użytkownik zmieni rozmowę, wybierze kolejny plik albo wykona abort.
Skutek:
vosAbort() zmienia tylko flagę, nie unieważnia starej kontynuacji;
stary plik może opublikować vosPreview w nowej rozmowie;
kilka plików może zakończyć się w kolejności innej niż wybór;
plan diety może zostać policzony dla starego kontekstu;
początkowy guard nie blokuje wszystkich równoległych przetwarzań.
Testy: vos-file-tor.test.mjs i pokrewne — B/HP dla przetwarzania; brak przełączenia rozmowy i dwóch plików z odroczonymi awaitami.
RED: plik A zatrzymany, wybór pliku B, zakończenie B przed A; podgląd musi pozostać wyłącznie dla B. Osobno abort i zmiana kontaktu podczas A.
5.2. sendVosPreview() używa zmiennego globalnego podglądu po awaitach
Ważność: wysoka · P
Lokalizacja: index.ts:6601–6675, 6973–6982
Warunek: podczas paintYield() lub enkodowania użytkownik anuluje, zmieni rozmowę, wybierze nowy podgląd albo uruchomi kolejną wysyłkę.
Skutek:
stara kontynuacja może odczytać vosPreview === null i zgłosić błąd;
może połączyć stary plan/podpis/czas z nowym PCM;
może opublikować wpis w niewłaściwym kontekście;
końcowe vosPreview = null może usunąć nowszy podgląd;
lokalne blokowanie jednego przycisku DOM nie wystarcza, ponieważ rerender może utworzyć nowy aktywny przycisk;
ścieżka łączy się z krytycznym wyścigiem Session2.seal().
Podobny, mniej istotny problem występuje w vosPreviewPlay(), index.ts:6584–6598.
Testy: testy VoS — B/S/HP dla diety, kodeków i wysyłki; brak generacji podczas wysyłki i odtwarzania.
RED: zatrzymać enkodowanie A, utworzyć podgląd B, zakończyć A. Nie wolno wysłać mieszanki A/B, usunąć B ani wykonać równoległego seal na tej samej sesji.
5.3. Nagranie mikrofonowe nie jest rzeczywiście przycinane do capu
Ważność: średnia · P
Lokalizacja: index.ts:6497–6509; właściwe cięcie pliku w vos.js:311–316
Warunek: nagranie lub wynik po trimie przekracza recCapMs.
Skutek: clampowana jest tylko deklarowana wartość durationMs; PCM zachowuje pełną długość. Guard multicastu 10 s korzysta z zaniżonej wartości. Końcowa kontrola rzeczywistej diety nadal może odrzucić zbyt duży wynik, więc nie jest to dowód automatycznego wysłania nadmiarowych danych.
Testy: vos-diet.test.mjs — B dla matematyki diety; brak mikrofonowego PCM powyżej capu.
RED: nagrać PCM dłuższy niż cap i sprawdzić zgodność liczby próbek, durationMs, guardu multicastu i końcowego planu.
5.4. Bardzo krótki dźwięk może dać pusty bitstream
Ważność: średnia · P
Lokalizacja: index.ts:6497–6509; wire.js:883–904, 915–929; arkszept_audio.js, enkoder Codec2
Warunek: PCM jest krótszy niż jedna pełna ramka produkcyjnego enkodera.
Skutek:
pickCodec() szacuje ramki przez ceil;
produkcyjny encodeCodec2() używa floor i może zwrócić zero bajtów;
buildVoiceInner() przyjmuje pusty bitstream;
odbiorczy parseVoiceInner() wymaga co najmniej jednego bajtu.
Nadawca może więc zbudować wiadomość, którą odbiorca odrzuci.
Testy: testy kodeków i parsera — B, ale brak pełnego przypadku nagranie → enkodowanie → build → parse dla zera pełnych ramek.
RED: PCM o długości spf−1; nadawca musi odrzucić nagranie przed wysyłką albo zapewnić co najmniej jedną poprawną ramkę.
5.5. Podpis VoS traci fokus po każdym znaku
Ważność: średnia · P
Lokalizacja: index.ts:6920–6941
Warunek: użytkownik wpisuje podpis podglądu audio.
Skutek: handler input wywołuje renderHistory(), który wykonuje replaceChildren() i odtwarza podgląd. Aktywne pole znika z DOM po pierwszym znaku. Wartość jest przenoszona, ale fokus trzeba przywracać ręcznie.
Testy: nie znaleziono behawioralnego testu wpisywania kilku znaków bez ponownego klikania.
RED: zafokusować podpis, wpisać ciąg kilku znaków klawiaturą i sprawdzić fokus, caret oraz pełną wartość po każdym znaku.
5.6. Mikrofonowy downsampling zapasowy nie ma filtra antyaliasingowego
Ważność: średnia · P
Lokalizacja: arkszept_audio.js:153–159
Warunek: AudioContext mikrofonu nie pracuje przy 8 kHz i używany jest prosty fallback.
Skutek: próbkowanie pcm[Math.floor(i * ratio)] bez filtra dolnoprzepustowego powoduje aliasing i pogorszenie jakości. Tor plikowy w vos.js ma FIR, więc zachowania są niespójne.
Testy: testy resamplingu pliku — B; brak sygnału powyżej 4 kHz dla mikrofonowego fallbacku.
RED: sygnał zawierający składowe poniżej i powyżej częstotliwości Nyquista 4 kHz; po downsamplingu składowe aliasujące muszą być tłumione zgodnie z przyjętym wymaganiem.
5.7. Zakończenie MediaRecorder może zawisnąć
Ważność: średnia · P/W, zależne od zachowania przeglądarki
Lokalizacja: arkszept_audio.js:128–133
Warunek: MediaRecorder nie wywoła onstop albo zakończy się błędem przed tym zdarzeniem.
Skutek: stopRecorder() czeka bez timeoutu i bez pełnej obsługi błędu. Timeout 2 s dotyczy flushu workleta, nie samego onstop.
Testy: testy audio start/stop używają odroczeń — B, ale nie znaleziono przypadku braku onstop.
RED: stub MediaRecorder, który nigdy nie emituje onstop; zakończenie nagrania musi wrócić z kontrolowanym błędem i posprzątać zasoby.
5.8. Zasoby WASM i równoległa inicjalizacja audio nie są w pełni chronione
Ważność: średnia warunkowo · W
Lokalizacja: arkszept_audio.js, funkcje encodeCodec2(), decodeCodec2(), inicjalizacja c2()/opus()
Warunek: wyjątek w operacjach WASM albo kilka równoległych pierwszych wywołań.
Skutek:
alokacje i _c2_destroy nie są chronione try/finally;
moduł może zostać zainicjalizowany więcej niż raz;
możliwy jest wzrost zużycia zasobów.
Nie stwierdzono samego błędnego wyniku kodeka z powodu równoległości, ponieważ wywołania używają własnych lokalnych modułów.
Testy: lifecycle audio — B częściowo; brak wyjątków w środku alokacji i równoległej pierwszej inicjalizacji.
RED: wymusić wyjątek po alokacji oraz uruchomić kilka pierwszych enkodów jednocześnie; wszystkie zasoby muszą zostać zwolnione, a inicjalizacja rozstrzygnięta spójnie.
5.9. Błędne użycie estymatora dla gotowego inner obrazu
Ważność: średnia · P
Lokalizacja: index.ts:7781–7785
Warunek: obraz znajduje się dokładnie na granicy limitu 2 lub 6 linii.
Skutek: inner.length zawiera już typ i ewentualny TTL, a estimateMsgLines() ponownie dodaje 1 bajt bez TTL albo 5 bajtów z TTL. Guard jest zawyżony i może odrzucić obraz mieszczący się w rzeczywistym limicie.
Testy: wire-estimate.test.mjs — B, potwierdza estymator dla surowego tekstu; nie testuje wywołania z gotowym inner obrazu.
RED: obrazy dokładnie na granicy, osobno z TTL i bez TTL; wynik guardu musi odpowiadać rzeczywistej liczbie fragmentów.
5.10. Podgląd IoS i rekompresja szarości gubią część limitów
Ważność: średnia · P
Lokalizacja: index.ts:7584–7603, obsługa podpisu/TTL oraz iosPreview.lines
Warunek: użytkownik edytuje podpis, włącza TTL albo wyłącza szarość na telepatii.
Skutek:
iosPreview.lines nie jest przeliczane przy podpisie i TTL;
iosReencodeGray() sprawdza tylko imageFits(...) <= 6, bez limitu telepatii 2;
może wybrać wariant 3–6 linii, odrzucony dopiero później;
TTL nie wchodzi w budżet drabinki.
Testy: ios.test.mjs, ios_state.test.mjs — B dla podstawowych stanów; brak rekompresji szarości na telepatii z TTL/podpisem.
RED: wariant początkowo mieszczący się w dwóch liniach, następnie zmiana szarości, TTL i podpisu. Podgląd i rzeczywista wysyłka muszą stale pokazywać ten sam limit.
5.11. Podpis IoS może odblokować Wyślij podczas enkodowania
Ważność: niska · P, twardy guard nadal działa
Lokalizacja: index.ts:7691–7699; guard wysyłki 7753–7755
Warunek: trwa prowizorka lub przeliczanie szarości, a użytkownik wpisze podpis.
Skutek: handler ustawia send.disabled tylko na podstawie długości podpisu i cooldownu, pomijając !iosSt.canSend(). Przycisk wygląda na aktywny, ale sendIosPreview() nadal blokuje wysyłkę.
Testy: ios-b6-caption.test.mjs — S; ios_state — B dla canSend, bez połączenia z handlerem captionu.
RED: podczas encoding=true wpisać podpis; przycisk musi pozostać disabled, a klik nie może zmieniać stanu.
5.12. Nowy podgląd IoS może pokazywać poprzedni obraz
Ważność: wysoka · P
Lokalizacja: index.ts:7389–7395, 7634–7638, 7728–7735
Warunek: użytkownik wybierze Anuluj albo rozpocznie nowy pick bez ścieżki iosAbort(), która czyści URL.
Skutek:
iosPreviewUrl nie jest revokowany ani zerowany;
renderIosPreview() tworzy URL tylko, gdy jest null;
nowy podgląd może użyć adresu poprzedniego obrazu;
użytkownik może zatwierdzać wysyłkę na podstawie błędnego podglądu;
stary Blob URL pozostaje aktywny.
Nie stwierdzono, że ta ścieżka sama w sobie wysyła stare bajty; defekt dotyczy podglądu i zarządzania zasobem.
Testy: brak testu Anuluj → nowy obraz oraz pick A → pick B z kontrolą URL.
RED: obraz A tworzy URL A, anulowanie, obraz B. Podgląd musi używać URL B, a URL A musi zostać revokowany dokładnie raz.
5.13. Stare generacje IoS wykonują globalne skutki uboczne
Ważność: wysoka · P
Lokalizacja: index.ts:7435, 7506, 7584–7603
Warunek: starszy pick/rekompresja kończy się po rozpoczęciu nowszej operacji.
Skutek: generacje odrzucają publikację własnego wyniku, ale nie przerywają dalszych instrukcji. Stara operacja nadal może:
wykonać globalne vosAbort() i przerwać nowsze audio;
revokować globalny iosPreviewUrl;
nadpisać ustawienie szarości przez saveIosGray(gray);
zmienić render/status nowszego kontekstu.
Nie stwierdzono trwałej podmiany samego obrazu przez odrzuconą publikację; potwierdzone są natomiast globalne skutki uboczne.
Testy: ios_state.test.mjs — B, sprawdza odrzucenie nieaktualnych publikacji, nie skutki uboczne po tym odrzuceniu.
RED: stara rekompresja zatrzymana, nowy obraz i nowe nagranie, następnie zakończenie starej operacji. URL, nagranie, ustawienie i status nowego kontekstu nie mogą ulec zmianie.
5.14. Web Worker AVIF nie ma timeoutu i pełnego zamknięcia
Ważność: średnia · P
Lokalizacja: index.ts:401–580
Warunek: init/encode workera nie odpowiada, występują kolejne błędy albo plugin jest niszczony.
Skutek:
brak timeoutu init i encode;
brak pełnego terminate() i czyszczenia pending mapy;
Blob URL workera nie jest revokowany;
stare workery nie są jawnie zamykane.
Korekta wcześniejszej hipotezy: avifWorker nie jest przypisywany, a cache działa przez avifWorkerBootP. onerror zeruje ten Promise, więc kolejna próba może wykonać reboot — nie należy twierdzić, że każdy błąd trwale blokuje wszystkie późniejsze enkody.
Testy: ios-7kb1.test.mjs — S/B dla markerów, dispatchu i składni glue; brak timeoutu, rebootu, terminate i revoke.
RED: worker zawieszony w init i encode, błąd po pierwszym requeście oraz destroy z oczekującymi żądaniami. Wszystkie Promise muszą się rozstrzygnąć, a zasoby zostać zamknięte.
5.15. Pełny dekod przed downscalem stwarza ryzyko pamięciowe
Ważność: średnia warunkowo · W
Lokalizacja: index.ts:401–580, ścieżka decodeImage()
Warunek: bardzo duży obraz wejściowy.
Skutek: pełny obraz jest dekodowany i rasteryzowany przed zmniejszeniem do docelowych wymiarów, co może powodować wysokie zużycie pamięci lub błąd przetwarzania.
Testy: brak granicznych obrazów o bardzo dużych wymiarach i kontrolowanym limicie pamięci.
RED: obraz o ekstremalnych wymiarach, ale małym pliku wejściowym; przetwarzanie musi zostać ograniczone przed niekontrolowaną alokacją albo zakończyć się obsłużonym błędem.
5.16. Pomijanie byteOffset/byteLength przy bytes.buffer
Ważność: niska warunkowo · W
Lokalizacja: index.ts, decodeImage() i createImageUrl()
Warunek: przyszła ścieżka przekaże Uint8Array będący widokiem fragmentu większego ArrayBuffer.
Skutek: new Blob([bytes.buffer]) obejmie cały bufor, nie tylko właściwy widok.
Obecne sprawdzone ścieżki przekazują pełne bufory: plik daje new Uint8Array(arrayBuffer), a parseImageInner() używa slice(). Nie jest to potwierdzona obecna korupcja obrazu.
Testy: brak testu kontraktu adaptera dla subarray.
RED: przekazać widok z niezerowym offsetem i długością mniejszą niż bufor; Blob musi zawierać wyłącznie właściwy zakres.
5.17. Nieobsłużone błędy odczytu plików i schowka
Ważność: średnia · P
Lokalizacja: index.ts:7520–7524, 8291–8295, 8301–8315
Warunek: File.arrayBuffer() odrzuci Promise dla wybranego lub wklejonego obrazu/audio.
Skutek: możliwy unhandled rejection i brak spójnego komunikatu oraz posprzątania stanu przetwarzania.
Testy: testy plików — B/HP dla poprawnych danych; brak odrzuconego arrayBuffer().
RED: osobno dla pickera i wklejania audio/obrazu zwrócić rejected Promise; UI musi pokazać błąd, nie pozostawić aktywnego przetwarzania i nie wygenerować unhandled rejection.
5.18. Niepełne zwalnianie Blob URL obrazów
Ważność: średnia · P
Lokalizacja: index.ts:3693–3696, 5701, 5676–5684, 5734–5741, 1421–1430, 1380; wysyłki 5929, 6005, 6195, 6672
Warunek: obraz zostaje usunięty przez ewiccję, WIPE, DELETE, usunięcie kontaktu albo zastąpienie nagrobkiem.
Skutek: część ścieżek nie wywołuje revokeImageUrl():
nie wszystkie wysyłki przekazują callback do ewiccji historii;
lokalny i odbiorczy WIPE czyści historię bez revoke;
usunięcie kontaktu nie zwalnia jego obrazów;
removeEntry() i deleteIncoming() nie revokują URL;
zdalne DELETE dziedziczy problem.
Poprawne są natomiast sweepExpired() i końcowy destroy().
Testy: test_ui.py — S, sprawdza revoke przede wszystkim w sweepExpired(); brak pełnej macierzy wszystkich usunięć.
RED: jeden obraz przechodzi kolejno przez każdą ścieżkę usunięcia; odpowiadający URL musi zostać revokowany dokładnie raz, bez podwójnego revoke przy późniejszym destroy.
6. Klawiatura, fokus i dostępność
6.1. Enter podczas kompozycji IME może wysłać wiadomość
Ważność: wysoka · P
Lokalizacja: index.ts:8563–8574; lokalne handlery Enter formularzy
Warunek: Enter zatwierdza kompozycję IME, a enterSends jest włączone albo użyto Ctrl+Enter.
Skutek: brak kontroli ev.isComposing i zdarzeń composition powoduje, że zatwierdzenie tekstu może zostać potraktowane jako komenda wysyłki. W formularzach skutkiem jest przedwczesny submit.
Propagacja zwykłego Enter jest zatrzymywana przez root, więc nie stwierdzono ogólnego przecieku Enter do klienta.
Testy: e2e/kompozer.spec.ts — B dla zwykłego Enter i skrótów; brak IME/composition.
RED: zdarzenie Enter z isComposing=true oraz sekwencja compositionstart/compositionend; nie może wysłać ani submitnąć przed zakończeniem kompozycji.
6.2. Bind nagrywania nie zatrzymuje propagacji
Ważność: średnia · P, skutek zależny od bindów hosta
Lokalizacja: index.ts:2322–2324, komentarz listenerów 8434–8439
Warunek: skrót pluginu koliduje ze skrótem klienta, który obsługuje zdarzenie mimo defaultPrevented.
Skutek: plugin wykonuje preventDefault(), ale nie stopPropagation(). Ta sama kombinacja może uruchomić nagrywanie i akcję klienta. Root zatrzymuje propagację tylko dla Enter.
Testy: e2e/kompozer.spec.ts obejmuje m.in. Ctrl+V jako bind — B/HP; brak rodzica z konfliktowym listenerem.
RED: dokument/rodzic posiada listener tego samego skrótu; po aktywacji binda pluginu listener klienta nie może zostać wywołany.
6.3. Bind akceptuje Tab, Enter i Space oraz nie zapisuje Meta
Ważność: średnia · P
Lokalizacja: index.ts:2282–2297
Warunek: użytkownik przypisze klawisz zarezerwowany albo kombinację z Meta.
Skutek:
Tab może blokować nawigację fokusem;
Enter/Space na przycisku mogą przejąć standardową aktywację;
kombinacja z Meta może zostać zapisana jako zwykły klawisz;
późniejsze użycie może uruchamiać nagrywanie w nieoczekiwanych kontekstach.
Testy: brak macierzy Tab/Enter/Space/Meta.
RED: próba zapisu każdego klawisza zarezerwowanego i kombinacji Meta+klawisz; niedozwolone przypisania muszą zostać odrzucone z komunikatem, a podstawowa klawiatura musi działać.
6.4. Escape nie obejmuje samotnych stanów przetwarzania
Ważność: niska · P
Lokalizacja: główny handler Escape w index.ts
Warunek: iosEncoding=true bez iosPreview albo vosProcessingFile=true bez vosPreview.
Skutek: nie ma własnej gałęzi Escape dla tych stanów, więc klawisz nie anuluje bezpośrednio trwającego przetwarzania.
Testy: e2e/kompozer.spec.ts — B dla zwykłych warstw Escape; brak stanów „processing bez preview”.
RED: uruchomić przetwarzanie bez gotowego podglądu i nacisnąć Escape; operacja musi zostać anulowana albo UI musi jasno wskazać, że anulowanie jest niedostępne.
6.5. Rerendery gubią fokus, kursor i zaznaczenie
Ważność: średnia · P
Lokalizacja: index.ts:3044, 3259, 3686–3688, 5038–5078
Warunek:
zmiana checkboxa/radia w pickerze;
nowy wpis historii podczas fokusu na liście kontaktów;
aktywny TTL powodujący okresowe renderowanie historii;
edycja podglądu audio opisana osobno.
Skutek: replaceChildren() odtwarza kontrolki. Picker i lista mogą usuwać fokusowany element; przy aktywnym TTL historia może być odtwarzana co sekundę, usuwając fokus i zaznaczenie tekstu.
Testy: podstawowe e2e — B/HP, ale brak utrzymania fokusu przez kolejne rendery i tick TTL.
RED: fokus i caret na każdej kontrolce przed rerenderem; po zmianie stanu fokus musi wrócić do logicznego odpowiednika, a zaznaczenie nie może znikać co sekundę.
6.6. Część klikalnych kontrolek jest niedostępna z klawiatury
Ważność: średnia · P
Lokalizacja: index.ts:3120–3148, 3450–3468, 8254–8267, 8550–8554
Dotyczy:
znikającej wiadomości — klikalny div;
miniatury obrazu — klikalne img;
„nowe poniżej” — klikalny div;
„sparuj” i „bez szyfr.” — klikalne span.
Brakuje odpowiednich ról, tabindex i obsługi Enter/Space. Sam overlay obrazu ma dialog, fokus i pułapkę Tab, ale otwarcie miniatury nie jest dostępne klawiaturą.
Testy: testy UI obejmują część kontraktów statycznych — S; brak pełnej aktywacji wszystkich kontrolek wyłącznie klawiaturą.
RED: przejść Tab przez całą rozmowę i aktywować każdą kontrolkę Enter/Space; wszystkie akcje dostępne myszą muszą mieć równoważnik klawiatury.
6.7. Niepełne etykiety i komunikaty dla czytników ekranu
Ważność: średnia · P
Lokalizacja: index.ts:3086–3094, 5449–5465, 5540–5552, 7162–7165, 8397–8399
Braki:
pola formularzy kontaktów mają placeholder, ale nie aria-label;
błędy nie mają spójnego role=alert, aria-describedby i aria-invalid;
status nie ma aria-live;
wyszukiwarka emoji nie ma aria-label;
mute jest przyciskiem bez aria-label, a SVG jest aria-hidden;
menu ma role, ale nie pełną obsługę strzałek/roving focus.
Wyszukiwarka emoji natomiast poprawnie przywraca fokus i kursor po renderze.
Testy: e2e/audit-2-inputs.spec.ts — B dla walidacji danych, nie dla powiązań dostępności.
RED: automatyczna i ręczna macierz dostępności formularzy, statusów, menu i emoji; błąd pola musi być programowo powiązany z polem i ogłaszany.
6.8. Końcowe białe znaki mogą niepotrzebnie blokować telepatię
Ważność: niska · P
Lokalizacja: index.ts:5905, 2954–2955, 4866–4868
Warunek: tekst po usunięciu końcowych białych znaków mieści się w dwóch liniach, ale surowa wartość pola przekracza limit.
Skutek: guard liczy surowe ui.textarea.value, podczas gdy wysyłka używa .replace(/\s+$/, ""). Na granicy limitu wysyłka zostaje zablokowana mimo że faktyczna ramka byłaby dozwolona.
Testy: telepatia.spec.ts — B dla limitów; brak granicznych końcowych spacji i Enterów.
RED: tekst na granicy dwóch linii plus różne końcowe sekwencje whitespace; guard i rzeczywista ramka muszą używać tej samej znormalizowanej wartości.
7. Lifecycle, storage i dokumentacja
7.1. destroy() nie domyka wszystkich operacji asynchronicznych
Ważność: wysoka · P
Lokalizacja: index.ts:8807–8949; refillSpareKeyPair() 880–887
Warunek: destroy podczas wysyłki, przetwarzania pliku, derywacji klucza, odtwarzania lub innego awaitu.
Skutek:
stara wysyłka może kontynuować i modyfikować stan albo tworzyć timery;
pendingSends.clear() nie wywołuje onDone, więc oczekujący sendMulticastLeg() może pozostać nierozstrzygnięty;
refillSpareKeyPair() może ponownie przypisać spareKeyPair;
przetwarzanie pliku audio może opublikować wynik;
vosQueue i vosPlaying nie są jawnie czyszczone, a vosPump() może uruchamiać kolejne elementy;
cooldown timery VoS/IoS nie są jawnie gaszone;
pairCtrlSendFailed i deletingEntries nie są jawnie resetowane.
Podstawowe zdejmowanie listenerów, triggerów, reassembly i timerów jest natomiast obecne.
Testy: ui1_state_cleanup.test.mjs — B, ale używa własnych stubów; audio_destroy_lifecycle.test.mjs — B dla późnego startu i abortu nagrania. Brak pending multicastu, wysyłki, kolejki odtwarzania, przetwarzania pliku i cooldownów.
RED: macierz destroy w każdym punkcie awaitu; po destroy żadna kontynuacja nie może publikować stanu, odtwarzać kolejnego elementu, tworzyć timera ani pozostawiać nierozstrzygniętego Promise.
7.2. Nieograniczone ostatnie emoji z zewnętrznego storage
Ważność: niska warunkowo · W
Lokalizacja: index.ts:7106–7113, 7184–7189
Warunek: localStorage zawiera bardzo dużą, nieprawidłową listę stringów.
Skutek: loadEmojiRecent() filtruje tylko typ i nie ogranicza liczby wpisów ani zgodności z paletą. renderEmojiPanel() tworzy element dla każdego wpisu, co może wygenerować bardzo duży DOM. Normalny pushEmojiRecent() ogranicza listę do 16.
Testy: brak uszkodzonego i nadmiarowego storage.
RED: tysiące wpisów, wartości spoza palety i duplikaty; po załadowaniu lista musi być ograniczona i znormalizowana.
7.3. Codec2 700C — sprzeczność kodu i dokumentacji
Ważność: niska · P/D
Lokalizacja: wire.js:493–498, vos.js (C2_FRAME), docs/ARKSZEPT-v1.md
Ustalenie: komentarz i dokumentacja mówią o trwałym odrzuceniu ID 3, ale VOICE_KNOWN_CODECS zawiera [0,1,2,3,6], a C2_FRAME także obsługuje ID 3.
To nie jest dowód błędu dekodera. Jest to nierozstrzygnięta decyzja protokołowa i rozjazd dokumentacji.
Testy: testy kodeków potwierdzają obecne zachowanie — B, ale nie ma testu zgodności dokumentacji z listą akceptowanych ID.
RED: test kontraktu protokołu musi jednoznacznie ustalić, czy ID 3 jest akceptowane; dokumentacja i komentarze muszą odpowiadać temu kontraktowi.
7.4. README opisuje starsze UI
Ważność: niska · P
Lokalizacja: README.md względem aktualnego index.ts
Ustalenie: README nadal opisuje checkbox Telepatia w stopce i menu „Sparuj”, podczas gdy aktualne UI przeniosło nośnik do chipu, a parowanie do banera/pigułki.
Testy: brak testu zgodności dokumentacji z aktualnym przepływem.
RED: recenzja ścieżek użytkownika opisanych w README względem aktualnych kontrolek; każda instrukcja musi prowadzić do istniejącego elementu.
8. Obszary, w których nie stwierdzono nowego defektu
W dostępnym kodzie potwierdzono również poprawne lub zamierzone zachowania:
sekwencyjna matematyka ratcheta dla lastRecv=-1 i countera 0 jest zgodna z założeniem;
podstawowa konstrukcja AAD i nonce nie wykazała nowego błędu — krytyczny problem wynika ze współbieżności, nie z samego wzoru;
nie stwierdzono nowego defektu Base32 RFC 4648;
armorPayload() ogranicza partCount do MAX_PARTS=1023, a parser nagłówka waliduje indeks i liczbę części;
podstawowe budżety voiceBudgetBytes(lines)=lines*2335−30 i imageBudgetBytes(lines)=lines*2335−33 są zgodne z narzutem;
estimateMsgLines() jest poprawny dla surowego tekstu — błędne jest konkretne wywołanie z gotowym inner obrazu;
odbiorca waliduje TTL;
kontakty są deduplikowane case-insensitive, a confirmAddContact() przełącza się na istniejący kontakt zamiast tworzyć duplikat;
zakończenie PTT na keyup dowolnego składnika kombinacji jest udokumentowanym zachowaniem;
propagacja Enter jest zatrzymywana przez root;
generacje ios_state.js poprawnie odrzucają publikację nieaktualnych wyników — problemem są późniejsze globalne skutki uboczne;
sweepExpired() revokuje wygaszone obrazy, a destroy() przechodzi po historii i zwalnia ich URL-e;
podstawowe zdejmowanie listenerów, triggerów, menu, popupu i reassembly w destroy() jest obecne;
avifWorkerBootP jest resetowane po onerror, więc kolejna próba enkodowania może uruchomić nowy worker.
9. Ograniczenia dowodów
Brak dynamicznych reprodukcji w tej fazie. „Potwierdzone w kodzie” oznacza, że ścieżka i warunek wynikają bezpośrednio z implementacji. Nie oznacza to, że każdy przypadek zaobserwowano w Chromium, Safari albo na żywej grze.
Nie uzyskano kompletnego avif_wasm.js. Nie można zatem zakończyć audytu wewnętrznej logii enkodera WASM.
dist/arkszept.zip nie został zweryfikowany jako kompletny artefakt. Audyt dotyczy źródeł, nie dowodu zgodności każdego bajtu paczki z tymi źródłami.
avif_enc.js jest zminifikowanym glue Emscripten. Nie stanowi podstawy do wniosków o wewnętrznej poprawności enkodera.
Część ryzyk zależy od hosta. Dotyczy to szczególnie zmiany currentCharacter, propagacji skrótów oraz dokładnego czasu zdarzeń gry.
Zachowania Safari i MediaRecorder wymagają testów dynamicznych. Nie klasyfikuję potencjalnego nierozstrzygniętego Promise przy zamknięciu AudioContext jako potwierdzonej awarii przeglądarki.
Historyczne zielone testy nie obejmują opisanych wyścigów. Ich wynik nie obala ustaleń, ponieważ testy są głównie sekwencyjne, statyczne albo obejmują poprawną ścieżkę.
10. Rekomendowana kolejność prac
Priorytet 1 — bezpieczeństwo sesji
Serializacja Session2.seal() i open() na kontakt/sesję.
Rezerwacja countera przed awaitami albo jednolita kolejka operacji.
Epoka/generacja sesji sprawdzana po każdym await.
Ochrona przed cofaniem ratcheta, podwójnym dispatchem i starą kontynuacją po rekey/teardown.
Testy współbieżne z możliwością zatrzymywania krypto w kontrolowanych punktach.
Priorytet 2 — jednolity model wysyłki i echa
Wspólne blokowanie zwykłego tekstu, multicastu i mediów na tej samej sesji.
Rejestracja pending przed pierwszym transportem.
Obsługa częściowej wysyłki multipart.
Identyfikacja operacji przez kontakt, sesję/epokę, msgId i rodzaj kontrolki.
Usunięcie globalnych kolizji noticedEchoes, AAA, lastSentRef i nadpisywania pending.
Priorytet 3 — atomowość parowania i kontrolek
Unieważnienie clickAccept()/rxAccept() po zmianie oferty lub sesji.
Spójne zachowanie przy lokalnym {ok:false}.
Jasny kontrakt rollbacku albo operacji tylko lokalnej dla UNPAIR, WIPE, REJECT i RESET.
Identyfikowalność PAIR_REJECT albo jawnie opisane ograniczenie protokołu.
Odrzucenie all-zero X25519 i walidacja snapshotów.
Priorytet 4 — VoS/IoS i destroy
Generacje/anulowanie dla przetwarzania pliku, podglądu, wysyłki i odtwarzania.
Zakaz globalnych skutków ubocznych po odrzuceniu nieaktualnej generacji.
Poprawienie własności iosPreviewUrl.
Rozstrzyganie wszystkich pending operacji w destroy().
Zatrzymanie kolejki audio, timerów i Web Workera.
Priorytet 5 — poprawność mediów i limitów
Rzeczywiste przycinanie mikrofonowego PCM.
Spójny invariant niepustego bitstreamu głosówki.
Jednolita matematyka estymatora, TTL, podpisu i telepatii.
Timeout MediaRecorder.onstop.
Filtr antyaliasingowy mikrofonu.
Obsługa dużych obrazów i błędów odczytu plików.
Priorytet 6 — trwałość i wiarygodność UI
Obsługa nieudanych zapisów storage.
Rollback lub jawny stan częściowy WIPE i REACTION.
Pełna walidacja snapshotów.
Bezpieczna zmiana postaci albo wymuszony pełny restart pluginu.
Spójne zwalnianie Blob URL przy każdej formie usunięcia.
Priorytet 7 — klawiatura i dostępność
IME dla kompozera i formularzy.
Bezpieczna lista dozwolonych bindów oraz obsługa Meta.
Propagacja skrótów przy kolizji z klientem.
Utrzymanie fokusu przez rendery i TTL.
Klawiaturowe odpowiedniki wszystkich klikalnych kontrolek.
Etykiety, aria-live, powiązania błędów i nawigacja menu.
Priorytet 8 — dokumentacja i granice teoretyczne
Rozstrzygnięcie Codec2 700C.
Aktualizacja README i opisu entropii.
Spójny zakres countera dla DELETE/REACTION.
Walidacja TTL w konstruktorze silnika.
Ograniczenie danych ostatnich emoji wczytywanych ze storage.
Stan końcowy audytu: wszystkie dostępne obszary źródłowe zostały uporządkowane w powyższej macierzy. Nie wykonano żadnych poprawek ani zmian w repozytorium.

---

# Aneks decyzyjny z 2026-11-06 — świadoma wysyłka i lokalny wynik

Ten aneks jest częścią audytu i zmienia interpretację ustaleń dotyczących pending, echa, timeoutów, WIPE, DELETE, REACTION, UNPAIR oraz TTL. Nie usuwa żadnego z 53 ustaleń.

## Decyzje nadrzędne

1. Każda ramka i każda linia komendy gry wychodzi wyłącznie po świadomej akcji gracza. Odebranie danych, upływ czasu, zmiana TTL, zamknięcie okna, zmiana postaci i zakończenie operacji asynchronicznej nigdy nie inicjują wysyłki.
2. Nie ma ACK, delivered, read, potwierdzenia otwarcia, potwierdzenia przeczytania, raportu wygaśnięcia ani automatycznej odpowiedzi odbiorcy.
3. Sukces jest lokalnym wynikiem świadomej operacji: klient przygotował i przekazał komendę do gry, a serwer nie zwrócił rozpoznanego błędu tej operacji. Nie jest to twierdzenie o dostarczeniu do odbiorcy.
4. Jawny błąd gry skorelowany z operacją oznacza niepowodzenie. Brak echa, brak odpowiedzi odbiorcy i upływ czasu nie oznaczają niepowodzenia.
5. Echo serwera może służyć wyłącznie do technicznej korelacji własnych ramek i sprzątania stanu pomocniczego. Nie podnosi wyniku do „dostarczono” i nie cofa wyniku „wysłano”.
6. Nie ma automatycznych ponowień. Po częściowej awarii multipart albo multicastu gracz dostaje rzeczywisty wynik i może sam podjąć nową akcję.
7. TTL nadawcy zaczyna się w chwili pomyślnej wysyłki. TTL odbiorcy zaczyna się przy poprawnym złożeniu i odszyfrowaniu wiadomości. Strony nie synchronizują tych chwil i nie informują się o wygaśnięciu.
8. Rollback stanu jest dopuszczalny tylko dla rzeczywistego lokalnego niepowodzenia przed zakończeniem operacji albo podczas niej. Po wyniku „wysłano” nie cofa się WIPE, DELETE, REACTION, UNPAIR ani innych skutków z powodu timeoutu lub braku odpowiedzi.
9. UNPAIR zdalny wymaga kolejności: przygotowanie i utrwalenie stanu, świadoma wysyłka, dopiero potem lokalne usunięcie parowania. „Usuń parowanie lokalnie” jest osobną, jawnie nazwaną operacją bez wysyłki.
10. Multicast pokazuje wynik per odbiorca: wysłano, wysłano częściowo albo nie wysłano. Nie agreguje tego do statusu odbioru i nie blokuje niezależnych rozmów.

## Wpływ na pierwotne rekomendacje

- Ustalenia 4.1–4.4 pozostają ważne, ale pending nie może być modelem dostarczenia. Ma być stanem trwającej operacji lokalnej, usuwanym po wyniku albo rozpoznanym błędzie gry.
- Ustalenia 4.7 i 4.8 pozostają ważne wyłącznie dla niepowodzenia lokalnego. Nie wolno dodawać rollbacku po braku echa lub odpowiedzi.
- Ustalenie 3.8 pozostaje ważne: nieudane przygotowanie UNPAIR nie może kończyć się cichym teardown. Po udanej świadomej wysyłce nie czeka się na odbiorcę.
- Ustalenie 3.5 pozostaje ważne jako kolizja korelacji technicznej, nie jako błędny mechanizm dostarczania.
- Żadna naprawa mediów, TTL, lifecycle ani dostępności nie może dodać wysyłki w tle.

Pełna norma i przypadki graniczne: `docs/ZASADY-TRANSPORTU.md`.
