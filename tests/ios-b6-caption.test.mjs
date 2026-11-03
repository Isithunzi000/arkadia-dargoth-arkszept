// fala B6 (lustro 1:1 www 1.5.16): podpis wpisany na prowizorce ma
// przetrwać final wolnej drabinki AVIF. dg nie ma runtime-harnessu dla
// index.ts (logikę testuje twin www — tests/ios_send.test.mjs B6 runtime,
// RED->GREEN tam wykonane), więc tu dowód statyczny: komplet markerów
// konstrukcji «final przejmuje caption prowizorki» w iosProcessBytes.
// Dowod RED: ARKSZEPT_INDEX=<stary index.ts> (rev sprzed B6).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const SRC_PATH = process.env.ARKSZEPT_INDEX || new URL("../index.ts", import.meta.url);
const src = readFileSync(SRC_PATH, "utf8");

test("B6: final przejmuje podpis z prowizorki (caption nie ginie na wolnej drabince)", () => {
    const markers = [
        // wykrycie żywej prowizorki tej samej generacji przed publikacją finalu
        ["wykrycie prowizorki", /iosPreview && iosPreview\.provisional/],
        // przejęcie captionu — final nie jest twardo pusty
        ["przejecie captionu z prowizorki", /iosPreview\.provisional \? iosPreview\.caption : ""/],
        // publikacja finalu nadal przez maszynę (guard generacji)
        ["final przez maszyne", /iosSt\.publishFinal\(gen, \{/],
    ];
    const missing = markers.filter(([, re]) => !re.test(src)).map(([name]) => name);
    assert.deepEqual(missing, [], "brakujace markery B6: " + missing.join(", "));
});
