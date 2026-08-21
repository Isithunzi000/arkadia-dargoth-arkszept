# secret_whisper

Szyfrowane E2E szepty (AES-GCM-256) dla klienta Dargoth.
Repo **prywatne** — dostęp tylko dla collaboratorów.

Klucz ustalacie z rozmówcą **poza Arkadią** (Discord, priv) i wpisujecie
ręcznie w każdej sesji.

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
