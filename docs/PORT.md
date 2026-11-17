# ArkSzept — zasady portu WWW i Dargoth

## Zakres

Parytet dotyczy zachowania produktu, formatu drutu, stanu, komunikatow,
limitow i sprzatania zasobow. Nie wymaga identycznej architektury ani
identycznosci pikselowej elementow nalezacych do klienta. Dokument opisuje
wspolny rdzen oraz dozwolone adaptery hosta; historyczne numery linii i
wycofane mechanizmy nie sa zrodlem prawdy.

## Wspolny rdzen

Nastepujace moduly maja pozostac bajtowo identyczne w obu produktach i w
pinowanych kopiach repozytorium testowego:

- `wire.js` — ramki, parowanie, X25519, HKDF-SHA256, AES-256-GCM, ratchet,
  liczniki uint32, epoki sesji, walidacja stanu i techniczna korelacja
  wysylek;
- `vos.js`, `ios.js`, `ios_state.js`, `webm.js`, `emoji.js`;
- `storage.js` i `character_context.js` — wspolna semantyka magazynu oraz
  kontekstu postaci;
- `arkszept_audio_worklet.js`, `arkszept_codec2.js`;
- `avif_enc.js`, `avif_wasm.js`, `vos_wasm.js`.

Kazda zmiana wspolnego modulu wymaga tej samej zawartosci w obu produktach,
lokalnego RED-GREEN dla zmiany produktu, testow kontraktowych i kontroli
hashy. Adapter hosta nie moze zmieniac semantyki wspolnego rdzenia.

## Dozwolone roznice hosta

- `arkszept_audio.js` i `arkszept_opus.js` moga roznic sie wylacznie
  ladowaniem zasobow i integracja z srodowiskiem. Wybor kodeka, limity,
  wyniki i obsluga bledow pozostaja wspolne.
- WWW uzywa rozszerzenia MV3, `web_accessible_resources`, Chrome storage i
  punktow zaczepienia oficjalnego klienta. Dargoth uzywa PluginApi,
  `api.storage`, modulow ES i cyklu `init()`/`destroy()`.
- Ladowanie WASM, workerow, workletow i Blob URL moze miec inny adapter,
  ale musi zachowac te same timeouty, generacje operacji, bledy i sprzatanie.
- Osadzenie panelu, motywy, fokus oraz zdarzenia hosta moga miec osobna
  implementacje. Funkcje i dostepnosc produktu pozostaja objete kontraktem.

## Losowosc i material kryptograficzny

Kazdy keygen pobiera 32 bajty z CSPRNG hosta. Brak sprawnego CSPRNG przerywa
operacje; nie ma zapasowego ani wlasnego generatora losowosci. X25519
odrzuca all-zero shared secret. Nonce wynika z licznika i epoki; liczniki sa
uint32, a ich wyczerpanie blokuje dalsza wysylke do nowej epoki. Snapshot
jest walidowany, a material kryptograficzny jest zapisany przed transportem.
Awaria zapisu przerywa operacje przed wyslaniem komendy.

## Transport i korelacja

Komende wolno wyslac wylacznie ze swiadomej akcji uzytkownika. Odebranie
ramki nigdy nie wywoluje komendy gry. Nie ma ACK, potwierdzen dostarczenia
ani automatycznych ponowien. `Wyslano` oznacza lokalne przekazanie komendy
transportowi, a skorelowany blad serwera koryguje ten wynik.

Kazda komenda ma osobny rekord techniczny z nośnikiem, odbiorca i payloadem.
Blad bez adresata wybiera najstarsza oczekujaca komende wlasciwego nośnika.
Echo usuwa wylacznie rekord o zgodnym nośniku, odbiorcy i payloadzie. Brak
echa i timeout echa nie zmieniaja lokalnego sukcesu w blad. Korekta jednej
nogi multicastu nie usuwa korelacji pozostalych nog i nie blokuje kolejnej
nogi do czasu echa poprzedniej.

Pozny blad DELETE przywraca wpis usuniety optymistycznie, zdejmuje oznaczenie
nogi `deleted` i przywraca reczne ponowienie. Dla multicastu dziala takze po
usunieciu wpisu przez inna noge. WIPE czysci znacznik przywrocenia, wiec pozny
blad nie moze odtworzyc wpisu po nowszym WIPE.

## Multimedia i cykl zycia

VoS i IoS stosuja transakcyjna wymiane podgladow. Blad nowej operacji
zachowuje ostatni final. Prowizoryczny obraz nie jest sukcesem calej operacji.
Dopiero skuteczny start nagrania usuwa stary obraz, opublikowany podglad VoS
usuwa obraz, a opublikowany final obrazu przerywa stary VoS. Kazda operacja ma
generacje; pozny wynik starej generacji nie zmienia nowszego stanu. Porazka
zamyka wlasna generacje i zwalnia workery, timery, strumienie oraz Blob URL.

Zmiana postaci, przeladowanie i `destroy()` zatrzymuja operacje i czyszcza
korelacje bez kasowania trwalych danych spoza zakresu polecenia. Testy musza
sprawdzac takze sciezke bledu, anulowania, poznego wyniku i ponownego startu.

## Kontrola portu

Przed wydaniem wymagane sa: zgodne wspolne moduly i udokumentowane adaptery,
zielone testy produktow, wspolny kontrakt, pelne macierze na finalnych SHA,
rzeczywiste kontrole LIVE oraz zgodnosc dokumentacji z kodem. Sam build albo
zgodnosc hashy nie dowodzi zachowania produktu.
