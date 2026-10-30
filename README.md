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
- Opcjonalny nośnik: checkbox **Telepatia** w stopce + menu ⋮ → **Nośnik: telepatia** wysyła `pomysl do` zamiast `szepnij` (gra potwierdza echem „Myslisz do X: ..." — dostarczenie śledzone jak przy szepcie; odbiór telepatii działa zawsze). Telepatia: tekst max 2 linie na wiadomość (dłuższy = komunikat i odrzut przed wysyłką), tylko 1:1; parowanie zawsze szeptem (osoba na lokacji).
- Menu ⋮ → **Sparuj** — rozmówca zobaczy baner oferty i kliknie **Akceptuj**.
- Porównajcie kod bezpieczeństwa (4×4 cyfry) bezpiecznym kanałem poza grą i kliknijcie **Zweryfikuj** — to potwierdza, że nikt nie podmienił kluczy.
- Piszcie — serwer gry widzi wyłącznie zaszyfrowane ramki.
- **Wyczyść rozmowę** czyści historię u Ciebie i u rozmówcy.
- **Usuń parowanie** rozłącza szyfrowanie; można sparować się ponownie w każdej chwili.
- Checkbox „Szyfruj szepty" przy kontakcie wyłącza szyfrowanie wychodzących (domyślnie włączony; ustawienie chwilowe, po restarcie klienta wraca włączone).
- Sparowanie przeżywa restart klienta — stan jest trzymany lokalnie.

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
