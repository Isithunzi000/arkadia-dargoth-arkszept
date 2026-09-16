# secret_whisper

Szyfrowane szepty E2E (AES-256-GCM) między dwoma graczami.
Klucz ustalasz z rozmówcą poza Arkadią, bezpiecznym kanałem, i wpisujesz ręcznie w każdej sesji.

## Instalacja

1. Pobierz paczkę: [secret_whisper.zip](https://github.com/Isithunzi000/arkadia-dargoth-secret_whisper/releases/latest/download/secret_whisper.zip)
2. Otwórz [edytor pluginów](https://delwing.github.io/arkadia-web-client-extension/editor/).
3. **Upload** → wskaż pobrany `secret_whisper.zip`.
4. Zrestartuj klienta (albo przeloguj) — plugin ładuje się automatycznie.
5. Weryfikacja: konsola przeglądarki pokazuje `[PluginManager] Plugin loaded: secret_whisper vX.Y.Z`.

## Użycie

- Okno: alias `/secret` albo wpis „Szyfrowane szepty" w menu klienta.
- Dodaj kontakt (imię + celownik), wpisz wspólny klucz, pisz.
- „Wyczysc historie" czyści historię u Ciebie i u rozmówcy.
- Checkbox „Szyfruj szepty" przy kontakcie wyłącza szyfrowanie wychodzących (domyślnie włączony).

## Znane ograniczenia

- Jawny (niezaszyfrowany) szept zaczynający się od sekwencji `123ABD` zostanie po stronie odbiorcy pominięty — ta sekwencja jest markerem ramek szyfrowanych, więc taka linia wygląda jak uszkodzony szyfrogram i nie trafia na ekran. Nie zaczynaj jawnych szeptów od `123ABD`.

## Aktualizacja — najpierw usuń starą wersję

Import nowego ZIP-a nie nadpisuje starej wersji — tworzy duplikat.

1. Opcje klienta → skrypty → usuń stary `secret_whisper`.
2. Dopiero potem importuj nowy ZIP.
