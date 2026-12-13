// Ustalenia z testow live 2026-12-13 (ustal. 9): checkbox skali szarosci
// wylatuje z widoku ustawien dg. Persist (loadIosGray/saveIosGray)
// ZOSTAJE — preferencje zapisuje i konsumuje podglad obrazu.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(new URL("../index.ts", import.meta.url), "utf8");

function sliceFn(name, nextName) {
    const start = source.indexOf("function " + name + "(");
    assert.ok(start >= 0, "brak funkcji " + name);
    const end = source.indexOf("\nfunction " + nextName + "(", start + 1);
    assert.ok(end > start, "brak nastepnej funkcji po " + name);
    return source.slice(start, end);
}

test("RED: widok ustawien nie zawiera kontrolki skali szarosci", () => {
    const view = sliceFn("renderSettingsView", "openSettingsView");
    assert.ok(!/renderIosGraySetting\(/.test(view), "brak wywolania renderIosGraySetting");
    assert.ok(!view.includes("skali szarości"), "brak etykiety skali szarosci w ustawieniach");
    assert.ok(!view.includes("arkszept-ios-gray-setting"), "brak klasy checkboxa w ustawieniach");
});

test("RED: funkcja renderIosGraySetting usunieta ze zrodla", () => {
    assert.ok(!source.includes("function renderIosGraySetting("), "brak funkcji renderIosGraySetting");
});

test("persist ZOSTAJE: loadIosGray i saveIosGray w zrodle", () => {
    assert.ok(source.includes("function loadIosGray("), "loadIosGray zostaje");
    assert.ok(source.includes("async function saveIosGray("), "saveIosGray zostaje");
});

test("podglad obrazu ZOSTAJE: grayBox konsumuje persist po wyborze", () => {
    // podglad ma wlasny checkbox (grayBox) zapisujacy preferencje
    assert.ok(source.includes("grayBox.type = \"checkbox\";"), "checkbox podgladu zostaje");
    assert.ok(/saveIosGray\(/.test(source), "zapis preferencji z podgladu zostaje");
});
