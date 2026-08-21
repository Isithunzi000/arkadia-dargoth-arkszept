# secret_whisper

Szyfrowane E2E szepty (AES-GCM-256) dla klienta Dargoth (fork
[arkadia-web-client-extension](https://github.com/Delwing/arkadia-web-client-extension)).
Repo **prywatne** — dostęp tylko dla collaboratorów.

Klucz ustalacie z rozmówcą **poza Arkadią** (Discord, priv) i wpisujecie
ręcznie w każdej sesji. Plugin nic nie wysyła do gry samodzielnie —
każda komenda to świadomy klik (pkt 2 Zasad Arkadii).

## Instalacja (import ZIP do edytora)

1. Pobierz paczkę (wymaga zalogowania na konto z dostępem do repo):

   **https://github.com/Isithunzi000/arkadia-dargoth-secret_whisper/releases/latest/download/secret_whisper.zip**

2. Otwórz edytor pluginów:
   https://delwing.github.io/arkadia-web-client-extension/editor/
3. **Upload** → wskaż pobrany `secret_whisper.zip`.
4. Zrestartuj klienta (albo przeloguj) — plugin ładuje się automatycznie.
5. Weryfikacja: konsola przeglądarki powinna pokazać
   `[PluginManager] Plugin loaded: secret_whisper v1.1.0`.

## ⚠️ Aktualizacja — NAJPIERW USUŃ STARĄ WERSJĘ

Import nowego ZIP-a **nie nadpisuje** starej wersji — tworzy duplikat
(obie wersje ładowałyby się naraz: podwójne triggery i wysyłki).

1. Opcje klienta → skrypty → usuń stary `secret_whisper`
   (albo usuń go w edytorze).
2. Dopiero potem importuj nowy ZIP jak wyżej.

## Weryfikacja paczki (reproducible build)

ZIP jest budowany deterministycznie — możesz go odtworzyć ze źródła
i porównać skrót z podanym w release:

```bash
git clone <to repo> && cd arkadia-dargoth-secret_whisper
python3 scripts/build_zip.py        # dist/secret_whisper.zip + SHA-256
```

SHA-256 z release'a i z własnego buildu muszą być identyczne.
Test syntetyczny paczki (dwie instancje, szyfrowana wymiana, wipe):
repo `arkadia-dargoth-testy` → `npm run test:release-zip -- <zip>`.

## Format paczki

`secret_whisper.zip` zawiera dokładnie `index.ts` + `plugin.json`
(format natywny Plugin Editora; bundling TS→ESM robi edytor
w przeglądarce).
