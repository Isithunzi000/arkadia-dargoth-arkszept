// Fala B4: maszyna stanów podglądu obrazu — jedno lustro w dg i www.
// Jawny stan (PUSTY -> PROWIZORKA -> GOTOWY + przeliczanie szarości + błąd)
// zastępuje wiszące flagi iosEncoding/iosPreview; licznik generacji
// unieważnia sieroty drabinki; wysyłka tylko z GOTOWY i tylko z migawki.
// Kontrakt napisów (zamrożony): notes/IMG_ERR_* identyczne w obu klientach.
// Dowód RED: ios_state.js nie istnieje w 4.0.22, a index.ts ma jeszcze
// flagi + milczący guard "if (!apiRef || !ui || iosPreview) return;".
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
    createIosPreviewState,
    imagePreviewLabel,
    IMG_STATE_EMPTY,
    IMG_STATE_PROVISIONAL,
    IMG_STATE_READY,
    IMG_NOTE_PROCESSING,
    IMG_NOTE_GRAY,
    IMG_NOTE_SEND_WAIT,
    IMG_ERR_WITH_PREV,
    IMG_ERR_NO_PREV,
} from "../ios_state.js";

const SRC_PATH = process.env.ARKSZEPT_INDEX || new URL("../index.ts", import.meta.url);
const src = readFileSync(SRC_PATH, "utf8");

function finalPreview(overrides = {}) {
    return {
        decoded: { rgba: new Uint8Array(4), width: 1, height: 1 },
        encoded: new Uint8Array([1, 2, 3]),
        format: 3,
        width: 16,
        height: 8,
        quality: 40,
        maxDim: 480,
        caption: "",
        lines: 1,
        gray: false,
        ...overrides,
    };
}

// ---------------------------------------------------------------------------
// runtime: przejścia maszyny stanów
// ---------------------------------------------------------------------------

test("B4: stan początkowy PUSTY — wysyłka niemożliwa, migawka null", () => {
    const st = createIosPreviewState();
    assert.equal(st.state, IMG_STATE_EMPTY);
    assert.equal(st.encoding, false);
    assert.equal(st.canSend(), false);
    assert.equal(st.snapshot(), null);
});

test("B4: pick -> prowizorka -> final; wysyłka dopiero z GOTOWY", () => {
    const st = createIosPreviewState();
    const gen = st.beginPick();
    assert.equal(st.encoding, true);
    assert.equal(st.state, IMG_STATE_EMPTY);
    assert.equal(st.publishProvisional(gen, { provisional: true, format: 0 }), true);
    assert.equal(st.state, IMG_STATE_PROVISIONAL);
    assert.equal(st.canSend(), false, "prowizorka NIE jest do wysłania");
    assert.equal(st.publishFinal(gen, finalPreview({ provisional: false, format: 3 })), true);
    assert.equal(st.state, IMG_STATE_READY);
    assert.equal(st.encoding, false);
    assert.equal(st.canSend(), true);
});

test("B4: migawka wysyłki jest zamrożoną kopią, nie referencją", () => {
    const st = createIosPreviewState();
    const gen = st.beginPick();
    st.publishProvisional(gen, { provisional: true });
    st.publishFinal(gen, finalPreview({ format: 3, bytes: new Uint8Array([1, 2, 3]) }));
    const snap = st.snapshot();
    assert.ok(snap, "migawka z GOTOWY");
    assert.ok(Object.isFrozen(snap), "migawka zamrożona");
    assert.notEqual(snap, st.preview, "nie ta sama referencja");
});

test("B4: nowy pick ZAWSZE wygrywa — sierota drabinki ignorowana", () => {
    const st = createIosPreviewState();
    const g1 = st.beginPick();
    st.publishProvisional(g1, { provisional: true, tag: "stara" });
    const g2 = st.beginPick();
    assert.notEqual(g2, g1, "generacja rośnie");
    assert.equal(st.state, IMG_STATE_EMPTY, "stary podgląd odrzucony natychmiast");
    st.publishProvisional(g2, { provisional: true, tag: "nowa" });
    // sierota z poprzedniej drabinki wraca po finalu:
    assert.equal(st.publishFinal(g1, finalPreview({ format: 3, tag: "stara-final" })), false);
    assert.equal(st.state, IMG_STATE_PROVISIONAL, "sierota NIE nadpisuje");
    assert.equal(st.preview.tag, "nowa");
    assert.equal(st.publishFinal(g2, finalPreview({ format: 3, tag: "nowa-final" })), true);
    assert.equal(st.preview.tag, "nowa-final");
});

test("B4: publikacje z obcej generacji odrzucane bezdotykowo", () => {
    const st = createIosPreviewState();
    const g1 = st.beginPick();
    st.publishProvisional(g1, { provisional: true });
    assert.equal(st.publishProvisional(999, { tag: "obca" }), false);
    assert.equal(st.publishFinal(999, finalPreview({ format: 3 })), false);
    assert.equal(st.preview.provisional, true, "stan nietknięty");
});

test("B4: przeliczanie szarości tylko z GOTOWY; stary final zostaje widoczny", () => {
    const st = createIosPreviewState();
    assert.equal(st.beginGrayRecalc(), false, "z PUSTY odmowa");
    const gen = st.beginPick();
    st.publishProvisional(gen, { provisional: true });
    assert.equal(st.beginGrayRecalc(), false, "z PROWIZORKA odmowa");
    st.publishFinal(gen, finalPreview({ format: 3, gray: false, tag: "kolor" }));
    const gg = st.beginGrayRecalc();
    assert.ok(gg, "z GOTOWY dozwolone");
    assert.equal(st.encoding, true);
    assert.equal(st.grayRecalc, true);
    assert.equal(st.canSend(), false, "wysyłka zablokowana podczas przeliczania");
    assert.equal(st.preview.tag, "kolor", "stary final widoczny podczas przeliczania");
    assert.equal(st.publishGray(gg, finalPreview({ format: 3, gray: true, tag: "szary" })), true);
    assert.equal(st.grayRecalc, false);
    assert.equal(st.preview.tag, "szary");
    assert.equal(st.canSend(), true);
});

test("B5: przeliczanie — cel pamiętany, powtórzony klik nie restartuje drabinki", () => {
    const st = createIosPreviewState();
    const gen = st.beginPick();
    st.publishProvisional(gen, { provisional: true });
    st.publishFinal(gen, finalPreview({ format: 3, gray: false, tag: "kolor" }));
    const g1 = st.beginGrayRecalc(true);
    assert.ok(g1, "przelicz do szarości dozwolone z GOTOWY");
    assert.equal(st.grayTarget, true, "cel zapamiętany w maszynie");
    assert.equal(st.preview.tag, "kolor", "stary final widoczny podczas przeliczania");
    const gSame = st.beginGrayRecalc(true);
    assert.equal(gSame, false, "ten sam cel w toku = no-op");
    assert.equal(st.generation, g1, "generacja bez bumpa — brak restartu enkodu");
    assert.equal(st.grayTarget, true, "cel nietknięty przez no-op");
    const gSwitch = st.beginGrayRecalc(false);
    assert.ok(gSwitch, "zmiana celu dozwolona (rezygnacja ze szarości)");
    assert.equal(st.grayTarget, false, "cel podmieniony");
    assert.ok(st.generation > g1, "zmiana celu = nowa generacja (restart celowy)");
    assert.equal(st.publishGray(gSwitch, finalPreview({ format: 3, gray: false, tag: "kolor2" })), true);
    assert.equal(st.grayTarget, null, "cel zresetowany po publikacji finalu");
    assert.equal(st.canSend(), true);
});

test("B5: cel czyszczony przez porażkę, clear i nowy pick", () => {
    const st = createIosPreviewState();
    const gen = st.beginPick();
    st.publishProvisional(gen, { provisional: true });
    st.publishFinal(gen, finalPreview({ format: 3, gray: false }));
    const gg = st.beginGrayRecalc(true);
    assert.equal(st.fail(gg), IMG_ERR_WITH_PREV);
    assert.equal(st.grayTarget, null, "fail czyści cel");
    const g2 = st.beginGrayRecalc(true);
    assert.ok(g2, "kolejne przeliczanie dozwolone po porażce");
    st.clear();
    assert.equal(st.grayTarget, null, "clear czyści cel");
    const g3 = st.beginPick();
    assert.ok(g3, "nowy pick dozwolony");
    assert.equal(st.grayTarget, null, "beginPick czyści cel");
});

test("B4: porażka — komunikat zależy od tego, co było na ekranie", () => {
    const st = createIosPreviewState();
    const gen = st.beginPick();
    st.publishProvisional(gen, { provisional: true });
    assert.equal(st.fail(gen), IMG_ERR_NO_PREV, "była tylko prowizorka");
    assert.equal(st.state, IMG_STATE_EMPTY);
    assert.equal(st.preview, null);
    const g2 = st.beginPick();
    st.publishProvisional(g2, { provisional: true });
    st.publishFinal(g2, finalPreview({ format: 3, tag: "dobry" }));
    const gg = st.beginGrayRecalc();
    assert.equal(st.fail(gg), IMG_ERR_WITH_PREV, "był final — zachowany");
    assert.equal(st.preview.tag, "dobry", "ostatni dobry podgląd zachowany");
    assert.equal(st.state, IMG_STATE_READY);
});

test("B4: porażka z obcej generacji = null, stan nietknięty", () => {
    const st = createIosPreviewState();
    const gen = st.beginPick();
    st.publishProvisional(gen, { provisional: true });
    assert.equal(st.fail(999), null);
    assert.equal(st.state, IMG_STATE_PROVISIONAL);
});

test("B4: clear (anuluj/wyślij) unieważnia bieżący enkod", () => {
    const st = createIosPreviewState();
    const gen = st.beginPick();
    st.publishProvisional(gen, { provisional: true });
    st.clear();
    assert.equal(st.state, IMG_STATE_EMPTY);
    assert.equal(st.encoding, false);
    assert.equal(st.publishFinal(gen, finalPreview({ format: 3 })), false, "wynik po clear odrzucony");
});

test("Parytet: nowy pick zachowuje ostatni final do publikacji i po kazdej porazce", () => {
    const st = createIosPreviewState();
    const first = st.beginPick();
    st.publishFinal(first, finalPreview({ tag: "stary-final" }));

    const failedBeforeProvisional = st.beginPick();
    assert.equal(st.state, IMG_STATE_READY);
    assert.equal(st.preview.tag, "stary-final");
    assert.equal(st.encoding, true);
    assert.equal(st.canSend(), false, "stary final nie moze zostac wyslany jako wynik nowej operacji");
    assert.equal(st.fail(failedBeforeProvisional), IMG_ERR_WITH_PREV);
    assert.equal(st.state, IMG_STATE_READY);
    assert.equal(st.preview.tag, "stary-final");
    assert.equal(st.canSend(), true);

    const failedAfterProvisional = st.beginPick();
    assert.equal(st.publishProvisional(failedAfterProvisional, { provisional: true, tag: "nowa-prowizorka" }), true);
    assert.equal(st.preview.tag, "nowa-prowizorka");
    assert.equal(st.fail(failedAfterProvisional), IMG_ERR_WITH_PREV);
    assert.equal(st.state, IMG_STATE_READY);
    assert.equal(st.preview.tag, "stary-final", "prowizorka nie moze skasowac ostatniego dobrego finalu");
    assert.equal(st.canSend(), true);
    assert.equal(st.publishFinal(failedAfterProvisional, finalPreview({ tag: "pozny-final" })), false);
    assert.equal(st.preview.tag, "stary-final");

    const successful = st.beginPick();
    st.publishProvisional(successful, { provisional: true, tag: "kolejna-prowizorka" });
    assert.equal(st.publishFinal(successful, finalPreview({ tag: "nowy-final" })), true);
    assert.equal(st.preview.tag, "nowy-final");
    assert.equal(st.state, IMG_STATE_READY);
    assert.equal(st.canSend(), true);
});

// ---------------------------------------------------------------------------
// runtime: etykieta podglądu (jedno brzmienie w obu klientach)
// ---------------------------------------------------------------------------

test("B4: etykieta finalna po kontrakcie — «jakość N» zamiast «px qN»", () => {
    const st = createIosPreviewState();
    const gen = st.beginPick();
    st.publishProvisional(gen, { provisional: true, format: 0, maxDim: 480, quality: 30, width: 480, height: 360 });
    const prov = imagePreviewLabel(st.preview, 3, "~2 s");
    assert.ok(prov.includes("WebP 480 px q30"), "prowizorka: suchy opis bez zmian");
    st.publishFinal(gen, finalPreview({ format: 3, maxDim: 640, quality: 40, width: 640, height: 480, gray: false }));
    const fin = imagePreviewLabel(st.preview, 5, "~3 s");
    assert.ok(fin.includes("jakość 40"), "final: po ludzku");
    assert.ok(fin.includes("AVIF · 640×480"), "final: format · wymiary");
    assert.ok(!fin.includes("px q"), "final: stary żargon wykarczowany");
    assert.ok(fin.includes("skala szarości") === false);
});

// ---------------------------------------------------------------------------
// statyczne: integracja w index.ts (4.0.22 = stan przed B4)
// ---------------------------------------------------------------------------

test("B4: index.ts używa maszyny stanów z ios_state.js", () => {
    assert.ok(src.includes('from "./ios_state.js"'), "import modułu ios_state");
    assert.ok(/createIosPreviewState\(\)/.test(src), "instancja maszyny");
});

test("B4: generacja broni przed sierotami — publikacje przez maszynę", () => {
    assert.ok(src.includes("publishProvisional("), "prowizorka przez maszynę");
    assert.ok(src.includes("publishFinal("), "final przez maszynę");
    assert.ok(src.includes("publishGray("), "re-enkod szarości przez maszynę");
});

test("B4: nowy pick nigdy nie jest milcząco odrzucany", () => {
    assert.ok(
        !src.includes("if (!apiRef || !ui || iosPreview) return;"),
        "stary guard milczącego odrzutu w iosProcessBytes wykarczowany",
    );
});

test("B4: wysyłka tylko z GOTOWY, z migawki", () => {
    assert.ok(src.includes("canSend()"), "bramka stanu w sendIosPreview");
    assert.ok(src.includes("snapshot()"), "wysyłka z migawki");
});

test("B4: kontrakt napisów — literały przypięte w module, silnik używa stałych", () => {
    // literały znak do znaku (moduł = jedyne źródło brzmień)
    assert.equal(IMG_NOTE_PROCESSING,
        "Szybki podgląd — obraz pełnej jakości jeszcze się przetwarza…");
    assert.equal(IMG_NOTE_GRAY, "Przeliczam na wersję szarą — to chwilę potrwa…");
    assert.equal(IMG_NOTE_SEND_WAIT, "Poczekaj na obraz pełnej jakości");
    assert.equal(IMG_ERR_WITH_PREV,
        "Nie udało się przetworzyć obrazu. Ostatni dobry podgląd jest zachowany — możesz wybrać obraz ponownie.");
    assert.equal(IMG_ERR_NO_PREV,
        "Nie udało się przetworzyć obrazu. Spróbuj wybrać go ponownie.");
    // silnik renderuje wyłącznie przez stałe kontraktowe (zero odchyleń)
    assert.ok(src.includes("IMG_NOTE_PROCESSING"), "notka przetwarzania ze stałej");
    assert.ok(src.includes("IMG_NOTE_GRAY"), "notka szarości ze stałej");
    assert.ok(src.includes("IMG_NOTE_SEND_WAIT"), "dymek wyślij ze stałej");
    assert.ok(src.includes("imagePreviewLabel("), "etykieta z ios_state.js");
});

test("B4: starocie wykarczowane", () => {
    assert.ok(!src.includes('"Enkodowanie obrazu…"'), "stary placeholder");
    assert.ok(
        !src.includes("Trwa enkodowanie obrazu — poczekaj na finalny podgląd"),
        "stary status wysyłki",
    );
});

test("B4: słownictwo — «obraz», nigdy «obrazek»", () => {
    assert.ok(!/obrazek/i.test(src), "index.ts bez «obrazek»");
});
