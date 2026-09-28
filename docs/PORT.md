# PORT — mapa powierzchni portowej ArkSzept

Wersja dokumentu: 1.1 (2026-09-28)
Stan kodu: plugin v3.9.0 (kod fali W2, `a3ee207`) — wszystkie odwołania
`plik:linia` zweryfikowane względem tego drzewa. Fala A1 (2026-09-28)
dotknęła wyłącznie dokumentacji i artefaktu `dist/arkszept.zip`
(bajtowo zgodnego z assetem release v3.9.0), nie zmieniła numeracji
linii kodu.
Cel: kompletna lista zależności platformowych potrzebna do portu pluginu
na inny klient (docelowo Mudlet), z podziałem na trzy klasy:
**PRZENOŚNE** (logika czysta, przenosi się niemal 1:1),
**ADAPTER** (wymaga wstrzyknięcia odpowiednika platformowego),
**NIEWYKONALNE** poza klientem www (odcinane przez negocjację caps).

## 1. Mapa modułów

| Moduł | Klasa | Uwagi |
|---|---|---|
| `wire.js` | ADAPTER | cała logika protokołu czysta; jedyny punkt platformowy to WebCrypto (pkt. 7) |
| `vos.js` | PRZENOŚNE | planowanie multicast i wybór kodeka; czysta logika |
| `ios.js` | PRZENOŚNE | budżety linii i presety drabinki; nagłówek modułu: „bez DOM/canvas" (ios.js:3) |
| `webm.js` | PRZENOŚNE | kontener WebM (tor głosowy) |
| `emoji.js` | PRZENOŚNE | słownik reakcji |
| `index.ts` | ADAPTER | UI, transport, storage, timery; wymaga mapowania (pkt. 3–6, 10) |
| `arkszept_codec2.js`, `arkszept_opus.js`, `avif_enc.js`, `avif_wasm.js`, `vos_wasm.js` | NIEWYKONALNE w Mudlecie | glue Emscripten + binaria WASM (pkt. 9) |

## 2. Transport — czysty tekst gry, zero GMCP

index.ts nie używa GMCP w ogóle (0 wzmianek). Cały ruch:

- **Alias** (1): `ALIAS_REGEX = /^\/arkszept$/i` (index.ts:104), rejestracja
  `api.aliases.register` (index.ts:7199), zdjęcie `apiRef.aliases.remove`
  (index.ts:7277).
- **Triggery** (10) na regexy linii (definicje index.ts:105–123, rejestracje
  `api.triggers.register(..., TAG)` index.ts:7204–7249, `TAG = "arkszept"`
  index.ts:68, zdjęcie `apiRef.triggers.removeByTag` index.ts:7286):
  `INCOMING_RE`, `ECHO_RE`, `TELEPATHY_ECHO_RE`, `TELEPATHY_REMOTE_RE`,
  `TELEPATHY_LOCAL_RE`, `TELEPATHY_EXPIRED_RE`, `ERR_WHISPER_RE`,
  `ERR_TELEPATHY_RE`, `ERR_TELEPATHY_OFFLINE_RE`, `ERR_TELEPATHY_INACTIVE_RE`.
- **Wychodzące**: `apiRef.command.send(bearerCommandFor(bearer, c, payload), false)`
  — budowa ramki `bearerCommandFor` (index.ts:1112), użycia m.in.
  index.ts:1166, 5163, 5442.

W Mudlecie odpowiedniki to rodzime aliasy, triggery i `send()` — pełna
zgodność koncepcyjna, brak jakichkolwiek rozszerzeń po stronie serwera.

## 3. Powierzchnia PluginApi — 10 symboli

| Symbol | Zastosowanie | Miejsce |
|---|---|---|
| `api.ui.registerPersistentPopup` | główne okno pluginu | index.ts:7189 |
| `api.ui.addPopupMenuEntry` | wpis w menu klienta | index.ts:7195 |
| `api.aliases.register` / `apiRef.aliases.remove` | alias /arkszept | index.ts:7199, 7277 |
| `api.triggers.register` / `apiRef.triggers.removeByTag` | 10 triggerów | index.ts:7204–7249, 7286 |
| `apiRef.command.send` | ramki wychodzące | index.ts:1166, 5163, 5442 |
| `apiRef.output.print` + `apiRef.AnsiAwareBuffer` + `apiRef.colors.fromHex` | komunikaty w oknie gry | index.ts:1193–1194, 1558 |
| `apiRef.team.getMembers` | członkowie drużyny (multicaster) | index.ts:4478 |
| `apiRef.objects.getObjectsOnLocation` | obiekty w lokacji | index.ts:4483 |

## 4. Storage

Wszystkie trwałe dane za funkcjami pomocniczymi — port podmienia tylko
ciała funkcji i stałe kluczy:

- klucz z prefiksem postaci: `charPrefix()` (index.ts:894), klucz postaci
  `LS_CURRENT_CHAR_KEY = "currentCharacter"` (index.ts:93, odczyt 896, 1793),
- kontakty: `contactsKey()` (index.ts:1791), `loadContacts()` (index.ts:1825),
  zapis index.ts:1876,
- maszyna stanów kontaktu: `machineStorageKey(name)` (index.ts:903),
  odczyt/zapis/zdjęcie index.ts:1005, 1069, 1057,
- pula entropii: `entropyStorageKey()` (index.ts:953), odczyt index.ts:1087,
- TTL wiadomości znikających: `ttlKey(name)` (index.ts:920), 926–938,
- opcje: `LS_ENTER_SENDS_KEY` (index.ts:84, 1884), `LS_VOICE_BIND_KEY`
  (index.ts:1907, 1912–1925), `LS_VOICE_AUTOPLAY_KEY` (index.ts:86, 2062),
  `LS_VOICE_PTT_KEY` (index.ts:91, 2072), `LS_EMOJI_RECENT_KEY`
  (index.ts:6045, 6045–6061), `IOS_COOLDOWN_LS_KEY = "arkszept.v3.ios.cooldown"`
  (ios.js:11, 6171–6181).

Uwaga: maszyna i pula entropii przyjmują `persist`/`snapshot` jako
wstrzykiwane funkcje (konstruktor `ContactMachine2`, wire.js:1585–1611;
`EntropyPool2`, index.ts:7176–7180) — stan protokołu nie jest zależny
od localStorage.

## 5. Timery

- Silnik: `setTimeoutFn` / `clearTimeoutFn` wstrzykiwane do maszyny
  (wire.js:1588–1589), domyślnie globalne `setTimeout`/`clearTimeout`.
- UI: `window.setTimeout` — 10 miejsc w index.ts (cooldowny IoS, TTL
  wiadomości, odpytki sesji).

W Mudlecie odpowiednik: `tempTimer` / `killTimer`.

## 6. Krypto — jedyny punkt wymagający adaptera

Wymagane prymitywy (wszystkie wywołania **wyłącznie wewnątrz wire.js**):

| Prymityw | Miejsce | Wywołania |
|---|---|---|
| HMAC-SHA256 | wire.js:1152–1156 | hkdf (1204–1237) |
| AES-256-GCM seal/open | wire.js:1338–1360 | sesja: 1453, 1488, 1501 |
| SHA-256 | wire.js:1191 | pula entropii: 1911, 1929; **ratchet: 1454, 1487, 1500** |
| HKDF-SHA256 | wire.js:1204–1237 | `deriveSessionKeys2` (1244–1259; wywołania 1692, 1707, 1732) |

Poza tym rdzeń jest czysty: X25519 (RFC 7748) zaimplementowane ręcznie
w JS (wire.js:482, 644, 658–660), SAS z odcisku (wire.js:1287).

**Ratchet v2 (3.9.0, ARKSZEPT-v2.md):** `ratchetForward` (wire.js:1375)
to czysta pętla `SHA256` po kluczu — w porcie Lua jedna funkcja obok
`sha256.lua`; stała `MAX_SKIP = 4096` (wire.js:1362). Cała logika
łańcucha siedzi w `Session2.seal/open` (1446, 1478): `kSend = klucz
licznika nextSend`, `kRecv = klucz ostatnio zaakceptowanego licznika`
(dla `lastRecv = −1`: `k_0`), kroki odtworzenia
`steps = licznik − max(lastRecv, 0)`. Snapshot storage bez zmian —
portujący nie rusza serializacji. Grace trzyma końcówk łańcucha
`{kRecv, lastRecv}` i wije się naprzód w RAM (wind forward, token
wygaszania zamiast porównania klucza, demoteRecvToGrace 1513).

Adapter krypto (v3.8.3; 3.9.0 bez zmian interfejsu — ratchet używa
istniejącego `sha256`): `createWebCryptoCrypt` (wire.js:1145–1197) to
jedyny punkt dotykający `crypto.subtle`; wstrzyknięcie własnego adaptera
przez `opts.crypt` w `Session2`/`ContactMachine2`/`EntropyPool2` albo
globalnie przez `setDefaultCrypt` (wire.js:1136). Port na Mudlet podmienia
tylko ten adapter — logika HKDF, ramki i maszyny bez zmian.

Entropia: `randomBytesCsprng` (index.ts:821–830) — `crypto.getRandomValues`
z zapasową parą kluczy z puli (`makeKeygen2`, index.ts:7180, 832–833).

Referencja czysto-Lua: `docs/f0-spike/x25519.lua` w repo testów
(arkadia-dargoth-testy), zweryfikowana na wektorach (WIRE-v2.md:155).

## 7. Caps — bajt możliwości (0x00–0x3F, wire.js:681–717)

| Bit | Wartość | Znaczenie | Miejsce |
|---|---|---|---|
| 0 | 0x01 | głos (VoS); peer bez bitu pomijany z powodem | vos.js:161–176, index.ts:4323 |
| 1 | 0x02 | obrazki (IoS) | index.ts:6196 |
| 2 | 0x04 | format obrazka: 1 = AVIF, 0 = WebP | index.ts:6256 |
| 3 | 0x08 | legacy Opus/WebM — wycięty (W7) | vos.js:85–87 |
| 4 | 0x10 | reakcje emoji | index.ts:6531 |
| 5 | 0x20 | VoS-Opus-diet | index.ts:147, vos.js:81–95 |

Własny bajt: `OUR_CAPS = 0x37` (index.ts:151, przekazanie do maszyny
index.ts:1820). Bity 6–7 niedostępne (walidacja wire.js:681).
Klient bez dekodera (Mudlet) deklaruje caps bez bitów 0/1/2 — protokół
degraduje się czysto (nadawca pomija głos z powodem, wysyła WebP).

## 8. Kodeki WASM — inwentarz

| Plik | Rola | Licencja (THIRD-PARTY-NOTICES.md, plugin.json) |
|---|---|---|
| `arkszept_codec2.js` | Codec2 (głos) | LGPL-2.1 |
| `arkszept_opus.js` | libopus (głos) | BSD-3-Clause |
| `avif_enc.js`, `avif_wasm.js` | enkoder AVIF (@jsquash/avif) | Apache-2.0; libavif/libaom BSD-2-Clause |
| `vos_wasm.js` | glue Emscripten | MIT |

Glue Emscripten nie uruchomi się w Mudlecie — dekodowanie obrazków po
stronie odbiorcy w www jest natywne (`createImageBitmap`, index.ts:615),
dlatego port odbiorczy IoS sprowadza się do zapisu pliku na dysk.

## 9. UI

- Główne okno: `api.ui.registerPersistentPopup` (index.ts:7189–7193),
  wpis menu (index.ts:7195–7197).
- Budowa widoku: `document.createElement` — 170 miejsc w index.ts;
  obrazki przez blob URL (index.ts:679, rewind URL przy zamykaniu
  nakładki — ochrona przed wyciekiem pamięci).
- W Mudlecie odpowiedniki: miniconsole + labels (klikalne etykiety
  realizują „świadome kliki" parowania, semantyka identyczna).

## 10. VoS — poza zakresem portu Mudlet

Mikrofon i audio: `navigator.mediaDevices.getUserMedia` (index.ts:354),
`AudioContext` (index.ts:326–538). Klient spoza www nie ma tych API;
caps bit0 odcina ten tor zgodnie z protokołem (pkt. 7).

## 11. UTF-8

`TextEncoder` / `TextDecoder` w wire.js (784, 1121, 1690, 1696) — w Lua
łańcuchy są bajtowe; do dokodowania wystarczy walidacja/dekodowanie UTF-8
(jedna funkcja pomocnicza).

## 12. Checklist portu (kolejność robocza)

1. Prymitywy krypto w Lua (HMAC-SHA256, SHA-256, AES-256-GCM) na
   wspólnych wektorach z wire.js — bez tego dalsze kroki nie mają sensu.
   **GOTOWE** (F2, 2026-09-28): `docs/f0-spike/` w arkadia-dargoth-testy
   (`sha256.lua`, `hmac.lua`, `hkdf.lua`, `aes_gcm.lua` obok `x25519.lua`),
   24/24 wektorów wspólnych z wire.js w rt CI (`tests/f0-crypto-lua.test.mjs`).
2. X25519 — gotowe (spike w repo testów).
3. wire.js + vos.js + ios.js + emoji.js — translacja logiki 1:1.
4. Transport: alias/triggery/send z pkt. 2.
5. Storage za funkcjami z pkt. 4 (persistence maszyny już wstrzykiwane).
6. UI w minikonsole/labels (pkt. 9).
7. Caps peera bez bitów 0/1/2 (pkt. 7).
