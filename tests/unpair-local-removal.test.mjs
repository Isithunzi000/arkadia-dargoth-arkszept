// Ustalenia z testow live 2026-12-13 (ustal. 4): pozycja menu
// „Usuń parowanie lokalnie" wyleciala z produktu — parowanie kasuje
// wylacznie zdalna akcja (UNPAIR). Wewnetrzna metoda maszyny
// removePairingLocally ZOSTAJE (finalizacja zdalnego UNPAIR).

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const indexSource = readFileSync(new URL("../index.ts", import.meta.url), "utf8");
const wireSource = readFileSync(new URL("../wire.js", import.meta.url), "utf8");

test("RED: brak funkcji doUnpairLocalClick i jej wywolan", () => {
    assert.ok(!/function doUnpairLocalClick\(/.test(indexSource), "brak funkcji doUnpairLocalClick");
    assert.ok(!/doUnpairLocalClick\(/.test(indexSource), "brak wywolan doUnpairLocalClick");
});

test("RED: zrodlo index.ts nie zna stanu potwierdzenia unpair-local", () => {
    assert.ok(!indexSource.includes('"unpair-local"'), 'brak "unpair-local" w index.ts');
    assert.ok(!indexSource.includes("Usuń parowanie lokalnie"), "brak pozycji menu");
});

test("maszyna ZACHOWUJE removePairingLocally (finalizacja zdalnego UNPAIR)", () => {
    assert.ok(wireSource.includes("removePairingLocally"), "metoda maszyny zostaje");
    assert.ok(indexSource.includes("removePairingLocally"), "finalizacja zdalnego UNPAIR zostaje");
});
