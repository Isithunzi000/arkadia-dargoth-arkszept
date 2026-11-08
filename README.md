# ArkSzept

Szyfrowane szepty między graczami (alias `/arkszept`) — serwer gry nie widzi treści.
Klucze sesji ustalane są automatycznie przy parowaniu (X25519) — bez haseł do przepisywania. Wystarczy porównać z rozmówcą kod bezpieczeństwa poza grą.

## Instalacja

1. Pobierz paczkę: [arkszept.zip](https://github.com/Isithunzi000/arkadia-dargoth-arkszept/releases/latest/download/arkszept.zip)
2. Otwórz [edytor pluginów](https://delwing.github.io/arkadia-web-client-extension/editor/).
3. **Upload** → wskaż pobrany `arkszept.zip`.
4. Zrestartuj klienta (albo przeloguj) — plugin ładuje się automatycznie.
5. Weryfikacja: konsola przeglądarki pokazuje `[PluginManager] Plugin loaded: ArkSzept vX.Y.Z`.

## Użycie

- Okno: alias `/arkszept`, wpis „ArkSzept" w menu klienta albo klawisz **ArkSzept** w dolnym pasku klawiszy.
- Dodaj kontakt: imię, dopełniacz (forma „kogo", np. `bartka`) i celownik (forma „komu", np. `bartkowi`) — gra jest czuła na przypadek komendy, wtyczka nigdy nie zgaduje odmiany.
- Formy można później poprawić: menu ⋮ → **Edytuj kontakt** (np. po zmianie odmiany imienia przez MG) — bez utraty parowania.
- Chip **Szept ▾** lub **Telepatia ▾** w nagłówku zmienia nośnik wychodzący dla kontaktu. Telepatia wysyła `pomysl do` zamiast `szepnij`, obsługuje tekst do 2 linii i wyłącznie 1:1; odbiór działa niezależnie od wybranego nośnika, a parowanie zawsze odbywa się szeptem.
- Przycisk **Sparuj** w banerze lub pigułce rozpoczyna świadome parowanie — rozmówca zobaczy ofertę i kliknie **Akceptuj**. Na kontakt istnieje najwyżej jedna własna oczekująca oferta.
- Porównajcie kod bezpieczeństwa (4×4 cyfry) bezpiecznym kanałem poza grą i kliknijcie **Zweryfikuj** — to potwierdza, że nikt nie podmienił kluczy.
- Piszcie — serwer gry widzi wyłącznie zaszyfrowane ramki.
- **Wyczyść rozmowę** czyści historię u Ciebie i u rozmówcy.
- **Usuń parowanie** wysyła UNPAIR i dopiero po pomyślnej wysyłce kasuje klucze; przy błędzie klucze zostają bez zmian. **Usuń parowanie lokalnie** kasuje klucze wyłącznie u Ciebie i nie wysyła żadnej komendy. Ponowne parowanie jest zawsze świadome.
- Checkbox „Szyfruj szepty" przy kontakcie wyłącza szyfrowanie wychodzących (domyślnie włączony; ustawienie chwilowe, po restarcie klienta wraca włączone).
- Sparowanie przeżywa restart klienta — stan jest trzymany lokalnie.

## Lokalny wynik świadomej wysyłki

Każda komenda wymaga świadomej akcji. ACK i potwierdzenia odbioru nie występują; nie ma automatycznych odpowiedzi, ponowień ani wysyłek w tle. Wynik opisuje wyłącznie lokalne przekazanie operacji, nie obecność ani odczyt przez rozmówcę:

- wszystkie linie przekazane = `wyslano`;
- co najmniej jedna linia przekazana i co najmniej jedna nieprzekazana = `wyslano-czesciowo`;
- zero skutecznie przekazanych linii = `nie-wyslano`.

Po błędzie wysyłka zatrzymuje się przed kolejną linią, bez automatycznego ponowienia; szkic pozostaje dostępny do nowej, świadomej operacji. Brak echa nie jest błędem i nie zmienia wyniku — echo służy tylko do technicznej korelacji notki.

Każda noga multicastu ma niezależny wynik i osobny TTL; niezależne wyniki nie są wycofywane przez błąd innej nogi. Mieszane wyniki nóg dają `wyslano-czesciowo`. Częściowa wysyłka nie startuje TTL jako pełny sukces. TTL nadawcy startuje po pełnym, pomyślnym wysłaniu, a TTL odbiorcy po poprawnym złożeniu i odszyfrowaniu. Wygaśnięcie jest lokalne, bez synchronizacji TTL i bez zgłaszania wygaśnięcia.

## Znane ograniczenia

- Jawny (niezaszyfrowany) szept zaczynający się od sekwencji `123ABD` zostanie po stronie odbiorcy pominięty — ta sekwencja jest markerem ramek szyfrowanych, więc taka linia wygląda jak uszkodzony szyfrogram i nie trafia na ekran. Nie zaczynaj jawnych szeptów od `123ABD`.

## Aktualizacja — najpierw usuń starą wersję

Import nowego ZIP-a nie nadpisuje starej wersji — tworzy duplikat.

1. Opcje klienta → skrypty → usuń stary `arkszept`.
2. Dopiero potem importuj nowy ZIP.

## Licencje

Plugin: **AGPL-3.0** (plik `LICENSE`). Komponenty osób trzecich (kodeki
audio WASM w `docs/arkszept-wasm/`): Codec2 na LGPL-2.1, libopus na
BSD-3-Clause, glue Emscripten na MIT — pełne atrybucje i teksty licencji
w `THIRD-PARTY-NOTICES.md` (plik trafia też do paczki ZIP).
