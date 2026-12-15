// Gag echa kontrolnego nie moze zalezec od epoki sesji, istnienia kontaktu
// ani reloginu (www 1:1, W1-W4). Wlasny szyfrogram kontrolki nigdy nie laduje
// w konsoli: echo wlasnej komendy poznaje sie po msgId+payload+odbiorcy,
// a EchoTracker i tak wymaga dokladnie 1 trafienia i konsumuje wpis.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { EchoTracker, TtlSet } from "../wire.js";

const OPTS = { timeout: 20000 };
const source = readFileSync(new URL("../index.ts", import.meta.url), "utf8");

function functionSource(name) {
    const match = new RegExp("(?:async )?function " + name + "\\(").exec(source);
    assert.ok(match, `brak funkcji ${name}`);
    const open = source.indexOf("{", match.index);
    let depth = 0;
    for (let i = open; i < source.length; i += 1) {
        if (source[i] === "{") depth += 1;
        else if (source[i] === "}") {
            depth -= 1;
            if (depth === 0) return source.slice(match.index, i + 1);
        }
    }
    assert.fail(`niezamknieta funkcja ${name}`);
}

function timerHarness() {
    let nextTimer = 0;
    const timers = new Map();
    return {
        timers,
        setTimeoutFn: (cb) => {
            const id = ++nextTimer;
            timers.set(id, cb);
            return id;
        },
        clearTimeoutFn: (id) => { timers.delete(id); },
    };
}

// Behawioralna ekstrakcja handleEcho z deps-injection: pod spodem prawdziwe
// EchoTracker/TtlSet z wire.js, kontrola nad kontaktami i kluczami pending.
function makeHandleEcho() {
    const h = timerHarness();
    const controlEcho = new EchoTracker({
        timeoutMs: 5000,
        setTimeoutFn: h.setTimeoutFn,
        clearTimeoutFn: h.clearTimeoutFn,
    });
    const deps = {
        apiRef: {},
        trimEdges: (s) => String(s).trim(),
        MARKER2: "123ABD",
        ctlKey: (id) => "ctl:" + id,
        sendErrors: { matchEcho: () => {} },
        controlEcho,
        dativeByGenitive: () => "",
        resolvePendingKey: () => null,
        pendingSends: new Map(),
        ambiguousPendingSends: new Set(),
        noticedEchoes: new TtlSet({ ttlMs: 5000, setTimeoutFn: h.setTimeoutFn, clearTimeoutFn: h.clearTimeoutFn }),
        printGame: () => {},
        colorWhole: (line) => ({ line, colored: true }),
        console,
    };
    const full = functionSource("handleEcho");
    const body = full.slice(full.indexOf("{") + 1, full.lastIndexOf("}"));
    const factory = new Function("deps", `
        const { apiRef, trimEdges, MARKER2, ctlKey, sendErrors, controlEcho, dativeByGenitive,
                resolvePendingKey, pendingSends, ambiguousPendingSends, noticedEchoes,
                printGame, colorWhole, console } = deps;
        return function handleEcho(line, matches, bearer) { ${body} };
    `);
    return { handleEcho: factory(deps), controlEcho, deps };
}

const PAYLOAD = "123ABDABC" + "Q7".repeat(30);

test("D1: echo kontrolki gagged mimo teardown sesji przed powrotem echa (stara epoka)", OPTS, () => {
    const h = makeHandleEcho();
    // rejestracja jak registerControlEcho: epoka E, wysylka poszla
    h.controlEcho.register("ctl:ABC", {
        kind: "unpair", contactName: "Boria", payload: PAYLOAD,
        recipient: "borii", bearer: "szept", epoch: 4, characterGeneration: 7,
    });
    // Stary kod: predykat epoki czyta `contacts` z domkniecia index.ts, ktorego
    // ekstrakcja nie ma - predykat rzuca, handleEcho lapie i ZWRACA LINIE
    // (wyciek szyfrogramu). Nowy kod: korelacja bez predykatu -> null (gag).
    // Zmieniona epoka/kontakt/generacja NIE moze blokowac gagu.
    const out = h.handleEcho(
        { text: "Szepczesz do borii: " + PAYLOAD },
        ["Szepczesz do borii: " + PAYLOAD, "borii", PAYLOAD],
        "szept",
    );
    assert.equal(out, null);
});

test("D2: korelacja echa kontrolnego bez guarda epoki/kontaktu/generacji", OPTS, () => {
    const body = functionSource("handleEcho");
    const first = body.indexOf("controlEcho.matchEcho(");
    assert.ok(first >= 0, "brak pierwszego matchEcho");
    const second = body.indexOf("controlEcho.matchEcho(", first + 10);
    assert.ok(second > first, "brak drugiej proby matchEcho (dative|genitive)");
    assert.ok(!body.includes("isCurrentCtrlEcho"), "handleEcho nadal guarduje epoka/kontakt");
    assert.ok(!body.includes("session.epoch"), "handleEcho nadal czyta epoke sesji");
    assert.ok(!body.includes("characterGeneration"), "handleEcho nadal czyta generacje postaci");
});

test("D3: resetCharacterRuntime nie czyści śledzika echa kontrolnego", OPTS, () => {
    const body = functionSource("resetCharacterRuntime");
    assert.ok(!body.includes("controlEcho.clear()"),
        "relogin w oknie echa nadal kasuje korelacje i puszcza szyfrogram");
});
