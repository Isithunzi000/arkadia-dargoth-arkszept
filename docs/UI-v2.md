# arkszept — UI v2 (specyfikacja realizacyjna)

**Data:** 2026-09-16 · **Status:** zrealizowane (F3) + rozszerzone w F3a/F4 — menu ⋮ ma dziś dodatkowo pozycje zarządzania kontaktem (Dodaj kontakt / Edytuj kontakt / Nośnik: szept⇄telepatia / Usuń kontakt), których ten dokument nie opisuje (patrz `ARKSZEPT-v1.md` pkt 19); dalszy rozwój UI → `UI-v3.md` · **Powiązane:** `WIRE-v2.md` §17, `UI-v3.md`

Założenia nadrzędne: spójność z konwencjami nowoczesnych komunikatorów (Messenger/WhatsApp/Signal), czytelność, intuicyjność; to samo znaczenie każdego elementu we **wszystkich** klientach.

---

## 1. Układ panelu rozmowy (5 stref)

```
┌────────────────────────────────────────┐
│ ① NAGŁÓWEK: [kontakt ▾] [stan] 🛡 ⋮   │  ← ikona stanu klikalna
├────────────────────────────────────────┤
│ ② BANER (warunkowy)                    │  ← desync / oferta oczekująca / SAS do sprawdzenia
├────────────────────────────────────────┤
│ ③ HISTORIA: dymki wiadomości           │
├────────────────────────────────────────┤
│ ④ KOMPOZER: [pole tekstu] [wyślij]     │
├────────────────────────────────────────┤
│ ⑤ STOPKA: status łączności/kontaktu    │
└────────────────────────────────────────┘
```

- **Menu ⋮** (jedno źródło prawdy o akcjach, wg stanu):
  - niesparowany: Sparuj · Pomoc
  - sparowany: Sparuj (re-pair) · Zweryfikuj · Wyczyść rozmowę · Usuń parowanie · Usuń parowanie lokalnie (czerwone, na dole) · Pomoc
  - desync: Napraw szyfrowanie · Usuń parowanie · Usuń parowanie lokalnie · Pomoc
- **Akcje destrukcyjne** (Wyczyść rozmowę / Usuń parowanie / Usuń parowanie lokalnie): tylko w ⋮, potwierdzenie inline („Na pewno? [Tak][Nie]"), pozycja na dole menu. Zdalne usunięcie wysyła UNPAIR; lokalne nie wysyła żadnej komendy.
- **Banner desync**: pełna szerokość, amber, przycisk „Napraw szyfrowanie" (v1: „Reset").

## 2. Przycisk „Sparuj"

- **Jeden przycisk, stała etykieta „Sparuj"** — zachowanie adaptacyjne wg stanu (niesparowany → parowanie; sparowany → re-pair nowymi kluczami).
- Umiejscowienie: pusty stan niesparowany → **duży CTA na środku obszaru historii** (onboarding); poza tym → pozycja w ⋮.
- **Tooltip adaptacyjny** (obowiązkowy, w tej samej formie we wszystkich klientach):
  - niesparowany: „Ustal szyfrowane połączenie z tym kontaktem"
  - sparowany: „Wygeneruj nowe klucze szyfrowania (stare przestaną działać)"
  - desync: „Wygeneruj nowe klucze i przywróć szyfrowanie"

## 3. Ikona stanu szyfrowania (tarcza/kłódka) — 4 stany

| # | Stan | Ikona | Kolor | Klik |
|---|------|-------|-------|------|
| 1 | brak parowania | kłódka otwarta | szary | → wyjaśnienie + CTA „Sparuj" |
| 2 | sparowany, niezweryfikowany | tarcza z wykrzyknikiem | amber | → widok SAS z CTA „Potwierdzam zgodność" |
| 3 | sparowany, zweryfikowany | tarcza z checkiem | zielony | → widok SAS (tylko do podglądu) |
| 4 | szyfrowanie wstrzymane (checkbox OFF) | kłódka przekreślona | amber | → wyjaśnienie: „szyfrowanie wstrzymane — wiadomości wychodzą jawnie" |

**Wymaganie normatywne (WIRE-v2 L10):** stan checkboxa MUSI zmieniać ikonę nagłówka (stan 4). Checkbox trzyma semantykę v1 (per-kontakt, RAM-only, domyślnie ON, po restarcie/odświeżeniu zawsze wraca do ON) — tooltip v1 bez zmian.

**Per-wiadomość:** meta przy dymku pokazuje znacznik kanału (kłódeczka = szyfrowana, „(jawnie)" = plaintext) — spójnie z L4/L10.

## 4. Widok SAS (weryfikacja)

- Klik w ikonę stanu → podwidok w miejscu historii (powrót strzałką) z **4 grupami po 4 cyfry, monospace, duży kroj** + CTA „Potwierdzam zgodność" + tooltip z WIRE-v2 §8.

## 5. Kolory i typografia (tokeny — jedna wartość, wszystkie klienty)

Dark-first (wszystkie klienty docelowe są ciemne):

| Token | Wartość | Użycie |
|-------|---------|--------|
| `arkszept-bg` | #14161a | tło panelu |
| `arkszept-surface` | #1d2026 | dymki własne / karty |
| `arkszept-surface-2` | #232730 | dymki obce |
| `arkszept-text` | #e6e8ec | tekst główny |
| `arkszept-text-dim` | #9aa0ab | meta, timestampy |
| `arkszept-accent` | #d99a4e | amber-miedź: akcent, CTA, stany ostrzegawcze |
| `arkszept-ok` | #6fbf73 | zweryfikowano, lokalny wynik „wysłano" ✓ |
| `arkszept-danger` | #d9534f | akcje destrukcyjne |
| `arkszept-border` | #2c313a | separatory |

Typografia: font systemowy klienta; SAS = monospace; dymki: promień 12px, „ogonki" pomijamy (zbyt kosztowne w Lua-renderingu — prostokąt z zaokrągleniem wystarcza); odstępy 4/8/12/16px siatka.

Kontrast tekst/tło ≥ 4.5:1 dla wszystkich par powyżej (zweryfikować przy implementacji F3).

Tabela powyżej to wartości referencyjne (jedna prawda semantyczna). W
kliencie dg wartości tokenów rozstrzyga motyw klienta: ARKSZEPT_CSS_VARS w
index.ts mapuje `--arkszept-*` na role `--popup-*` klienta (tło, sekcje,
tekst, akcent, sukces, niebezpieczeństwo, border). Kontrast na obu
skorach motywu klienta pilnuje audyt E2E na żywym buildzie klienta
(audit-4-visual.spec.ts liczy z getComputedStyle), a nie statyczna tabela.
Paleta awatarów kontaktów: kolory danych klienta `--popup-data-*`.

## 6. Ikony — uikit (jedna prawda dla wszystkich klientów)

- **Jeden zestaw SVG** (źródło prawdy, stroke 1.5px, grid 24): kłódka-otwarta, kłódka-zamknięta, kłódka-przekreślona, tarcza-wykrzyknik, tarcza-check, plus, ⋮, strzałka-wstecz, check (wysłano), zegar (przekazywanie), krzyżyk (nie wysłano), gwiazdka (nowa poniżej). Ikony opisują wyłącznie lokalny wynik transportu.
- **Konsumencja per klient:** Dargoth/WWW → inline SVG (currentColor = tokeny). Mudlet/MudletWeb/CMUD → **rastery PNG** (16/24/32px, dwie wersje kolorystyczne: dim + accent) generowane raz z tego samego źródła SVG; brak fontów ikon (nieprzenośne). Fallback awaryjny w klientach Lua: znaki unicode (🔒/🔓/⚠/✓) tylko jeśli klient nie umie obrazków — nigdy jako wariant podstawowy.
- Zero zależności zewnętrznych (żadnych CDN): zasoby w paczce.

## 7. Stany puste / onboarding / pomoc

- Kontakt niesparowany, pusta historia: środek obszaru = ikona kłódki (duża, dim) + „Ta rozmowa nie jest jeszcze szyfrowana" + CTA „Sparuj" + podpis „Szyfrowane od Ciebie do rozmówcy — serwer gry nie widzi treści".
- Menu ⋮ → „Pomoc" → krótki overlay w popupie (co daje parowanie, po co kod bezpieczeństwa, jak działają akcje kasujące) — nie zewnętrzny link.

## 8. Zachowania v1 zachowane (nie ruszać w F3)

Wybór kontaktu z listy, „nowe poniżej"/nieprzeczytane, formularze inline (dodaj/edytuj/usuń), znacznik „(jawnie)", lokalne wyniki „wysłano", „wysłano częściowo" i „nie wysłano" wraz z liczbą linii oraz powodem błędu, wielolinijkowe dymki, zwijanie duplikatów (jeśli dostępne w kliencie).

## 9. Dostępność

Stan nigdy nie kodowany samym kolorem (zawsze ikona + tooltip). Fokus klawiatury widoczny (WWW). Cel dotyku ≥ 32px (mobile).

---

*F3 implementuje ten dokument 1:1 dla Dargoth; odchylenia tylko po decyzji właściciela.*
