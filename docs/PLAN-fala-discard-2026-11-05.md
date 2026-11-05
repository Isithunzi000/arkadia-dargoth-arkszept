# PLAN — fala discard + porzadek nazewnictwa (2026-11-05)

Plan zatwierdzony przez wlasciciela (zielone swiatlo 100%). Wykonanie w tej
sesji; po wykonaniu 100% dokument zostaje usuniety jako smiec.

## Zakres

- repo dg (arkadia-dargoth-arkszept): defekty D1-D6, straznik commitow,
  porzadek 73 release'ow, release v4.0.26.
- repo www (www-arkadia_arkszept): straznik commitow, porzadek 20 release'ow,
  korekta 5 tagow bez "v" (1.5.5-1.5.9).
- repo testy (arkadia-dargoth-testy): straznik commitow, mirror-sync.
- Mudlet: nietkniety.

## Konwencja nazw (obowiazuje)

- Nazwa release'u: WYLACZNIE "ArkSzept vX.Y.Z" (spojnie dg i www).
- Tag: vX.Y.Z. Commity: proste, rzeczowe, ASCII bez diakrytykow, bez zargonu
  (zakaz: fala, RED/GREEN, kody wewnetrzne typu B4-3c, numery runow).

## Ustalenie protokołowe (podstawa fali)

seal() (wire.js) zwraca zawsze buildMsgFrame(counter, ctTag). Ramki
DELETE/WIPE/UNPAIR/REACTION sa szyfrowane w FRAME_MSG, wiec ich msgId jest
unikalny (z licznika sesji). Stale "AAA" maja tylko ramki pozasesyjne
(PAIR_OFFER/ACCEPT/REJECT/RESET_NOTIFY). Komentarze twierdzace inaczej
(D3) wprowadzaja w blad.

## Defekty

- D1: reset (naprawa szyfrowania) nie ustawia lastSentRef — blad gry
  dostaje cudza atrybucje albo zadnej.
- D2: galezie pair-reject/del/del-leg/wipe/unpair w handleSendError nie
  kasuja echa kontrolnego (pair-offer/pair-accept kasuja — brak spojnosci);
  wpis wisi do timeoutu 5 s.
- D3: komentarze o "AAA" dla DELETE w index.ts (2 miejsca) i wire.js
  (EchoTracker.discard) — nieprawdziwe, korekta.
- D4: po udanym retry kasowania wisi stary czerwony status
  "Niedoraczono usuniecie do X" — onDelivered mc-del-leg bez statusu sukcesu.
- D5: test 16 multicast nie asertuje stanu wpisu po retry (siatka na objaw
  HUNT2: wpis zniknal zamiast znacznika nogi).
- D6: reakcja (sendReaction) bez lastSentRef — brak atrybucji bledu gry
  i kasowania echa.

## Kroki

1. Straznik commitow (test + CI): dg, www, testy. Red lokalnie na
   komunikatach historycznych, green na poprawnych wzorcach.
2. RED dg: rozszerzenie tests/test_ctrl_send_error.py + nowe guardy na
   D1/D2/D3/D6 — musza pasc na kodzie z kroku 0.
3. GREEN dg: implementacja D1/D2/D3/D6 w index.ts (i komentarz wire.js):
   SendCtrl += reset/react; CTRL_ERROR_MSGS += reset/react; lastSentRef.msgId
   ustawiany w doDeleteRemote/mcDeleteLeg/wipe/unpair/react; discard w
   handleSendError we wszystkich galeziach; pelny unittest zielony.
4. D4+D5: setStatus sukcesu w onDelivered mc-del-leg; wzmocnienie testu 16
   (wpis widoczny po retry, noga C nietknieta). Commit osobny.
5. dist: rebuild dist/arkszept.zip (straznik swiezosci).
6. testy: mirror-sync po zmianie multicast.spec.ts + bump DG_PINNED
   i SHA-256 guarda (19 plikow), weryfikacja dg-guard-testy.
7. CI zielone (dg tests.yml + e2e.yml; testy oba workflowy) + seria HUNT
   (dispatch 398973582, project=all, specs=multicast.spec.ts, timeout=all=20).
8. Nazwy i opisy release'ow: 73 dg + 20 www do wzorca "ArkSzept vX.Y.Z",
   opisy 1-2 linie dla uzytkownika + paczka + sha256, ASCII; korekta 5 tagow
   www bez "v" (nowy tag na tym samym SHA, przepiecie release'u, usuniecie
   starego).
9. Release dg v4.0.26 w nowej konwencji (nazwa "ArkSzept v4.0.26").
10. Sprzatanie: usuniecie tego dokumentu z repo.

## Zasady nienaruszalne

Red->green z dowodem lokalnym przed implementacja; commit per krok; zero
force-push; weryfikacja sha+tree po commicie; czekanie na zielone CI przed
krokiem zaleznym; GitHub WYLACZNIE przez REST API + PAT; marketplace Dargoth
WYLACZNIE na osobny rozkaz; komunikaty commitow po polsku, ASCII, bez
zargonu i wulgaryzmow; twarde metryki przy dlugich przebiegach.
