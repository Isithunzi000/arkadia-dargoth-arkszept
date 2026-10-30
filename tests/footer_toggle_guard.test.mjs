import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// v4.0.18: footer button w pasku klienta (jak ArkMail) wysyla komende
// /arkszept przez onClick. Klient (useDockablePopup) zamyka jednak
// nieprzypiety popup na pointerdown poza nim — a klawisz stopki zyje
// poza panelem popupu. Efekt: mousedown zamyka okno, zanim onClick
// wyemituje komende, i toggle widzi isOpen=false — klawisz otwiera
// okno, ale nigdy go nie zamyka (alias wpisany z klawiatury dziala
// poprawnie, bo nie ma mousedown). Guard: handle persistent popupu
// daje onClose, ktory odpala sie tez przy zamknieciu inicjowanym przez
// klienta. Plugin zapamietuje taki moment i pomija reopen toggle'a
// wykonanego zaraz po nim (ta sama gesta uzytkownika: mousedown
// zamknal, click mial zamknac — wiec zamkniety zostaje).

const source = readFileSync(process.env.ARKSZEPT_INDEX || new URL("../index.ts", import.meta.url), "utf8");

test("footer toggle: client-close przed komenda nie otwiera ponownie okna", () => {
  const start = source.indexOf("function togglePopup(");
  assert.ok(start >= 0, "togglePopup znaleziony w index.ts");
  const end = source.indexOf("\n}\n", start);
  assert.ok(end > start);
  const fn = source.slice(start, end + 3).replace("function togglePopup(): void", "function togglePopup()");
  const factory = new Function("fn", `
    let popup = null;
    let inlineMode = null;
    let inlineDirty = false;
    let vosRecording = null;
    let vosStartPending = null;
    let vosStopPending = null;
    let lastClientCloseAt = 0;
    let selfCloseInProgress = false;
    const CLIENT_CLOSE_GUARD_MS = 500;
    let overlayResets = 0;
    let landings = 0;
    let scrolls = 0;
    let inlineGuardCalls = 0;
    const finishVosRecording = async () => undefined;
    const showInlineGuard = (cb) => { inlineGuardCalls += 1; cb(); };
    const resetTransientOverlays = () => { overlayResets += 1; };
    const applyOpenLanding = () => { landings += 1; };
    const scheduleInitialScroll = () => { scrolls += 1; };
    ${fn}
    // Fake persistent popup handle wiernie modelujacy PluginApi klienta:
    // close() odpala zarejestrowane callbacki onClose ZAWSZE (nawet gdy
    // popup juz zamkniety — PluginApi.closePopup nie sprawdza isOpen),
    // a callbacki leca PRZED zmiana stanu (closePopup: forEach callbackow,
    // dopiero potem closePluginPopup).
    const closeCbs = [];
    const fake = {
      isOpen: false,
      opens: 0,
      closes: 0,
      open() { if (!this.isOpen) { this.isOpen = true; this.opens += 1; } },
      close() { for (const cb of closeCbs) cb(); if (this.isOpen) { this.isOpen = false; this.closes += 1; } },
      onClose(cb) { closeCbs.push(cb); },
    };
    // Wiring jak w init(): plugin rejestruje onClose na handle'u.
    // selfCloseInProgress/lastClientCloseAt to zmienne tego samego
    // zakresu co wydobyty togglePopup — callback je modyfikuje.
    // Klient odpala closeCallbacks NAWET gdy popup juz byl zamkniety
    // (PluginApi.closePopup nie sprawdza isOpen przed forEach), wiec
    // guard uzbrajamy tylko przy faktycznie otwartym oknie.
    popup = fake;
    fake.onClose(() => {
      if (!selfCloseInProgress && popup && popup.isOpen) lastClientCloseAt = Date.now();
    });
    // Symulacja klienta: pointerdown poza panelem -> PluginApi.closePopup
    // (tutaj: fake.close()). Spurious: ten sam wywolanie przy zamknietym
    // oknie (pointerdown na stopce, gdy popup zamkniety).
    const clientOutsideClose = () => fake.close();
    const spuriousClientClose = () => fake.close();
    return { togglePopup, fake, clientOutsideClose, spuriousClientClose, state: () => ({
      isOpen: fake.isOpen, opens: fake.opens, closes: fake.closes,
      lastClientCloseAt, overlayResets, landings, scrolls, inlineGuardCalls,
    }) };
  `);
  const h = factory(fn);

  // 0. Spurious close (pointerdown na stopce przy zamknietym oknie)
  //    NIE uzbraja guarda — pierwszy klik otwiera normalnie.
  h.spuriousClientClose();
  h.togglePopup();
  let s = h.state();
  assert.equal(s.isOpen, true, "spurious close nie uzbraja guarda: toggle otwiera");
  assert.equal(s.opens, 1);
  assert.equal(s.lastClientCloseAt, 0, "guard nieuzbrojony przy zamknietym oknie");

  // 1. Drugi klik w stopke: klient zamyka na pointerdown (mousedown),
  //    potem dopiero dociera komenda toggle. Oczekiwane: okno ZOSTAJE
  //    zamkniete (gest juz je zamknal), reopen jest pomijany.
  h.clientOutsideClose();
  h.togglePopup();
  s = h.state();
  assert.equal(s.isOpen, false, "footer click 2: klient zamknal na pointerdown, komenda nie otwiera ponownie");
  assert.equal(s.opens, 1, "reopen w guardzie pominiety");

  // 2. Klik w stopke zaraz po pominiętym (guard zuzyty jednorazowo):
  //    otwiera. (Gdyby guard nie zuzywal sie, ten sam gest zostalby
  //    zjedzony w nieskonczonosc i klawisz nigdy by nie otworzyl.)
  h.togglePopup();
  s = h.state();
  assert.equal(s.isOpen, true, "toggle po zuzytym guardzie otwiera okno");
  assert.equal(s.opens, 2);

  // 3. Alias z klawiatury (bez client-close): zamyka przez plugin,
  //    a self-close nie uzbraja guarda.
  const closesBefore = h.state().closes;
  h.togglePopup();
  s = h.state();
  assert.equal(s.isOpen, false, "klawiaturowy toggle zamyka okno");
  assert.equal(s.closes, closesBefore + 1, "close() z pluginu wywolane");
  assert.equal(s.lastClientCloseAt, 0, "self-close nie uzbraja guarda");
  h.togglePopup();
  s = h.state();
  assert.equal(s.isOpen, true, "po self-close guard nie blokuje reopenu");
  assert.equal(s.opens, 3);

  // 4. Client-close (np. X albo Escape), potem toggle w guardzie —
  //    pominiety; guard zuzyty, wiec kolejny toggle otwiera normalnie.
  h.clientOutsideClose();
  h.togglePopup();
  assert.equal(h.state().isOpen, false, "client-close + toggle w guardzie: okno zamkniete");
  h.togglePopup();
  s = h.state();
  assert.equal(s.isOpen, true, "toggle po zuzytym guardzie otwiera normalnie");
  assert.equal(s.opens, 4);
});
