# secret_whisper

Szyfrowane szepty między graczami — serwer gry nie widzi treści.
Klucze sesji ustalane są automatycznie przy parowaniu (X25519) — bez haseł do przepisywania. Wystarczy porównać z rozmówcą kod bezpieczeństwa poza grą.

## Instalacja

1. Pobierz paczkę: [secret_whisper.zip](https://github.com/Isithunzi000/arkadia-dargoth-secret_whisper/releases/latest/download/secret_whisper.zip)
2. Otwórz [edytor pluginów](https://delwing.github.io/arkadia-web-client-extension/editor/).
3. **Upload** → wskaż pobrany `secret_whisper.zip`.
4. Zrestartuj klienta (albo przeloguj) — plugin ładuje się automatycznie.
5. Weryfikacja: konsola przeglądarki pokazuje `[PluginManager] Plugin loaded: secret_whisper vX.Y.Z`.

## Użycie

- Okno: alias `/secret` albo wpis „Szyfrowane szepty" w menu klienta.
- Dodaj kontakt: imię oraz celownik (forma „komu", np. `bartkowi`).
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

1. Opcje klienta → skrypty → usuń stary `secret_whisper`.
2. Dopiero potem importuj nowy ZIP.
