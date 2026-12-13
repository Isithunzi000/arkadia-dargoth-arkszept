# ArkSzept — zasady świadomej wysyłki, odbioru i wygaszania

Data ustanowienia: 2026-11-06  
Status: trwały dokument normatywny  
Zakres: Dargoth i wspólny protokół ArkSzept; porty mają zachować te same znaczenia.

## 1. Cel

Ten dokument opisuje ograniczenia gry tekstowej i wybrany model produktu. Nie modelujemy komunikatora z potwierdzeniami odbioru. Plugin szyfruje treść, przygotowuje komendy gry i wykonuje je wyłącznie na jawne polecenie gracza. Nie wiadomo, czy odbiorca był dostępny, otworzył wiadomość albo ją przeczytał.

Słowa **musi**, **nie wolno** i **może** są normatywne. W razie konfliktu starszych opisów z tym dokumentem obowiązuje ten dokument.

## 2. Świadoma akcja jest jedynym źródłem wysyłki

1. Każda komenda wysłana do gry musi wynikać bezpośrednio z jednoznacznej akcji gracza wskazującej operację i jej treść.
2. Dozwolone przykłady: „Sparuj”, „Akceptuj”, „Odrzuć”, „Wyślij”, „Wyczyść rozmowę”, „Usuń wiadomość”, „Dodaj reakcję”, „Usuń parowanie”, „Napraw szyfrowanie”.
3. Operacja przygotowawcza może być asynchroniczna, ale musi pozostać związana z akcją, kontaktem, wersją szkicu i epoką sesji, dla których została rozpoczęta.
4. Zmiana kontaktu, zamknięcie okna, utrata fokusu, upływ czasu, zakończenie timera, odebranie ramki, błąd deszyfracji, zmiana postaci i zakończenie przetwarzania mediów nie mogą same rozpocząć wysyłki.
5. Nie wolno dodawać automatycznych ponowień, automatycznych odpowiedzi, automatycznego RESET_NOTIFY, ACK ani zdarzeń transportowych w tle.
6. Odbiór może składać fragmenty, odszyfrowywać, aktualizować historię i pokazywać błąd. Odbiór nigdy nie może wywołać komendy gry.
7. Jeśli dane lub stan zmieniły się podczas przygotowania, operacja musi zostać anulowana albo wymagać nowej akcji. Nie wolno wysłać starej treści pod nowym kontekstem.

## 3. Znaczenie wyniku operacji

### 3.1. Sukces jest lokalny

„Wysłano” oznacza wyłącznie: plugin zakończył przygotowanie i przekazał wymagane komendy do transportu gry bez lokalnego błędu, a skorelowany błąd serwera nie unieważnił tego wyniku.

Nie oznacza to:

- dostarczenia do odbiorcy;
- otwarcia lub odszyfrowania przez odbiorcę;
- przeczytania;
- wykonania skutku na drugim urządzeniu;
- synchronizacji historii, reakcji, usuwania albo TTL.

Interfejs i dokumentacja nie mogą używać „dostarczono”, „odebrano”, „przeczytano” ani ikon sugerujących te zdarzenia.

### 3.2. Błąd i niepowodzenie

Operację oznacza się jako nieudaną, gdy:

- walidacja, szyfrowanie, zapis wymaganego stanu albo przygotowanie mediów nie powiodło się;
- transport klienta odrzucił komendę;
- rozpoznana, jednoznacznie skorelowana odpowiedź gry wskazuje błąd tej operacji.

Błąd serwera ma pierwszeństwo przed wcześniejszym optymistycznym wynikiem technicznym. Aktualizacja po takim błędzie jest korektą wyniku operacji, a nie automatycznym ponowieniem.

Brak echa, brak odpowiedzi odbiorcy i upływ czasu nie są błędem. Timeout może wyłącznie usunąć techniczną korelację, zasoby albo podgląd operacji; nie zmienia „wysłano” na „niedostarczono”.

### 3.3. Echo

Echo własnej komendy może służyć do technicznej korelacji i sprzątania pomocniczego stanu. Echo:

- nie jest warunkiem sukcesu;
- nie potwierdza odbiorcy;
- nie zmienia wyniku na „dostarczono”;
- nie może być jedynym identyfikatorem operacji, jeśli nagłówek ramki nie jest jednoznaczny;
- nie może uruchamiać kolejnej wysyłki.

Kolizje identyfikatorów trzeba usuwać przez kontekst operacji i epoki, a nie przez rozbudowę potwierdzeń.

## 4. Multipart i multicast

### 4.1. Jedna wiadomość wieloliniowa

Przed pierwszą komendą trzeba obliczyć całą ramkę, wszystkie linie, limity nośnika i wymagany stan. Persist stanu kryptograficznego musi zakończyć się przed transportem.

Wynik operacji:

- **wysłano** — wszystkie linie przekazano bez rozpoznanego błędu;
- **wysłano częściowo** — co najmniej jedna linia została przekazana, ale co najmniej jedna nie została;
- **nie wysłano** — żadna linia nie została skutecznie przekazana.

Po częściowej awarii nie wolno automatycznie uzupełniać brakujących linii ani ponawiać całości. Interfejs ma pokazać rzeczywisty wynik i umożliwić świadomą decyzję gracza. Treść szkicu musi pozostać dostępna do ręcznego ponowienia jako nowej operacji.

### 4.2. Multicast

Każdy odbiorca jest osobną nogą tej samej świadomej akcji. Każda noga ma własny wynik z sekcji 4.1 i własny kontekst sesji. Błąd jednej nogi nie może:

- cofnąć udanych nóg;
- wymusić ponowienia innych nóg;
- zablokować niezależnych rozmów;
- zmienić wyniku na potwierdzenie odbioru.

Podsumowanie może być zbiorem wyników per odbiorca. Nie wolno zastępować go niejednoznacznym globalnym „dostarczono”.

## 5. Operacje na historii i sesji

### 5.1. WIPE, DELETE i REACTION

Przygotowanie ramki i zapis stanu poprzedzają wysyłkę. Lokalny skutek oraz rollback zależą od rzeczywistego wyniku lokalnego:

- przed pierwszą komendą wolno przywrócić stan po błędzie przygotowania;
- po częściowej lub pełnej wysyłce trzeba zachować spójny lokalny model zgodny z tym, co faktycznie wykonano;
- po „wysłano” nie wolno cofać skutku z powodu braku echa, braku odpowiedzi albo timeoutu;
- nie ma potwierdzenia, że odbiorca usunął wpis albo zmienił reakcję.

### 5.2. UNPAIR i RESET

Zdalne „Usuń parowanie” musi zachować kolejność: poprawne seal, trwały zapis licznika i kluczy, świadoma wysyłka, dopiero potem lokalne usunięcie parowania. Nieudany seal lub persist przerywa operację bez cichego teardown.

Po przekazaniu UNPAIR nie czeka się na odpowiedź. Odebrany UNPAIR usuwa lokalne parowanie bez odpowiedzi na drut.

Parowanie kasuje wyłącznie zdalny UNPAIR. Lokalna pozycja menu „Usuń parowanie lokalnie” została wycofana (ustalenia z testów live 2026-12-13); wewnętrzne `removePairingLocally` maszyny zostaje jako wyłącznie finalizacja zdalnego UNPAIR i nie jest osobną akcją użytkownika.

„Napraw szyfrowanie” wysyła RESET_NOTIFY wyłącznie po kliknięciu. Błąd odbioru pokazuje jedynie lokalny komunikat i propozycję działania.

### 5.3. Oczekujące oferty i limit licznika — decyzje z 2026-11-06

1. Na jeden kontakt wolno mieć najwyżej jedną własną oczekującą ofertę parowania. Wysłanie kolejnej wymaga świadomego anulowania poprzedniej. PAIR_REJECT pozostaje bez identyfikatora oferty, ponieważ odnosi się zawsze do jedynej oczekującej oferty. Nie ma automatycznego anulowania ani ponowienia.
2. Limit licznika dotyczy jednej epoki kluczy, kontaktu i kierunku wysyłki, a nie jednego zalogowania. Każda strona ma własny `nextSend`; multipart zużywa jeden counter na zaszyfrowaną operację MSG, a nie jeden na linię.
3. DELETE/REACTION zachowują 4-bajtowy counter. Dozwolone są wartości `0..0xffffffff`. Gdy po operacji `nextSend` osiągnie `0x100000000`, kolejny seal w tej epoce musi zostać zablokowany przed szyfrowaniem i transportem.
4. Po wyczerpaniu zakresu gracz musi świadomie sparować kontakt ponownie. Rekey tworzy nowe klucze oraz ustawia `nextSend = 0` i `lastRecv = -1`. Plugin nigdy nie wykonuje tego automatycznie i nie zawija countera.
5. Zwykłe ponowne zalogowanie, przeładowanie klienta lub odtworzenie UI nie resetuje licznika. `nextSend` i `lastRecv` są zapisywane w snapshotcie i odczytywane z persist. Reset następuje przy rekey albo usunięciu stanu parowania.

## 6. TTL i znikające wiadomości

1. U nadawcy czas wygaśnięcia liczy się od chwili uznania świadomej wysyłki za pomyślną: `wygasaNadawca = wyslanoAt + TTL`.
2. U odbiorcy czas liczy się od poprawnego złożenia wszystkich fragmentów i odszyfrowania wiadomości: `wygasaOdbiorca = otwartoAt + TTL`.
3. „Otwarcie” jest technicznym zdarzeniem lokalnym, nie raportem przeczytania. Nie powoduje żadnej odpowiedzi.
4. Nieudana albo częściowo wysłana wiadomość nie rozpoczyna poprawnego TTL jako wysłana wiadomość.
5. Strony nie wymieniają `sentAt`, `openedAt`, czasu wygaśnięcia ani informacji o usunięciu po TTL.
6. Wygaszenie usuwa lokalny wpis i zasoby. Nie wysyła DELETE, ACK ani innego zdarzenia.
7. Zmiana ustawień TTL działa według reguł produktu dla nowych wiadomości; nie może powodować ruchu sieciowego ani retrospektywnej synchronizacji.
8. Serializacja TTL musi zachować pełny zakres protokołu i odrzucać wartości niepoprawne przed seal; konwersja bitowa nie może po cichu zawijać wartości.

## 7. Współbieżność, szkice i kontekst

1. Operacje kryptograficzne na tej samej sesji muszą być serializowane albo chronione równoważnym mechanizmem atomowym. Dotyczy to seal, open, accept, rekey i operacji zmieniających licznik lub klucze.
2. Kolejka jest per sesja/kontakt, nie globalna. Wolna operacja na jednym kontakcie nie blokuje edycji ani wysyłki w innej rozmowie.
3. Każda operacja przechowuje tożsamość kontaktu, epokę sesji i wersję szkicu. Po każdym await sprawdza, czy nadal jest aktualna.
4. Starsza operacja nie może wyczyścić ani zastąpić nowszego szkicu, podpisu, podglądu, fokusu albo wyniku innej rozmowy.
5. Persist przed wysyłką jest obowiązkowy dla materiału kryptograficznego. Awaria zapisu przerywa operację. Nie ma trybu kontynuowania kryptografii wyłącznie w pamięci po takiej awarii.
6. Zmiana aktywnej postaci wymaga przełączenia pełnego kontekstu storage i sesji albo bezpiecznej reinicjalizacji. Dane jednej postaci nie mogą trafić do historii, kluczy lub wysyłki innej.

## 8. Zasoby lokalne i czas

Timery mogą sprzątać korelacje, bufory, podglądy, Blob URL, workery i wygaszone wpisy. Muszą być anulowalne i przypisane do właściciela. Sprzątanie nie może zmieniać wyniku operacji na niepowodzenie ani wysyłać komend.

Brak odpowiedzi MediaRecorder, workera, dekodera albo innego zasobu kończy lokalną operację błędem albo anulowaniem. Nie uruchamia automatycznego ponowienia wysyłki.

## 9. Wymagane testy znaczenia

Każda zmiana transportu musi mieć testy udowadniające co najmniej:

- zero komend po samym odbiorze poprawnej i błędnej ramki;
- zero komend po TTL, timeoutach, zamknięciu i zmianie postaci;
- sukces bez echa i bez odbiorcy;
- jawny błąd gry jako niepowodzenie bez retry;
- brak rollbacku po sukcesie;
- wynik zero/część/całość dla multipart;
- niezależne wyniki multicastu;
- brak wysyłki przy lokalnym UNPAIR;
- poprawną kolejność zdalnego UNPAIR;
- ochronę nowszego szkicu i kontekstu;
- przerwanie operacji przy awarii persistu.

Pełna macierz scenariuszowa przed wydaniem musi dodatkowo obejmować świadome parowanie, odrzucenie, reset, tekst, multipart, multicast, WIPE, DELETE, REACTION, UNPAIR, VoS, IoS, TTL i odbiór błędnych ramek z licznikiem komend równym zero poza akcjami gracza.

## 10. Dokumentacja i zgodność portów

Opisy w `README.md`, `docs/ARKSZEPT-v1.md`, `docs/WIRE-v2.md`, `docs/UI-v3.md` i materiałach dla portów muszą używać znaczeń z tego dokumentu. Zmiana formatu drutu nie jest potrzebna do usunięcia statusów dostarczenia. Ewentualne przyszłe zmiany PAIR_REJECT, szerokości liczników DELETE/REACTION lub kodeków wymagają osobnej decyzji o zgodności i wersji protokołu.
