// 7K-B1 (lustro 1:1 www 1.5.12): ravif AVIF w Web Workerze, prowizorka
// WebP rung-0, adaptacyjny start drabinki.
// dg nie ma runtime-harnessu dla index.ts (logike testuje twin www —
// tests/ios_send.test.mjs + tests/ios_prod_adapter.test.mjs w www-arkadia_
// arkszept), wiec tu testujemy:
//   (a) statycznie: komplet 7K-B1-markow w index.ts (analogia do
//       parity_wave1.test.mjs, ktore tez czyta zrodlo),
//   (b) runtime: WYCIETY z index.ts WORKER_DISPATCH (dokladny string z
//       repo) — protokol init/encode/error evalowany z mockiem Module,
//   (c) runtime: transformacja glue avif_enc.js ESM->classic (ta sama
//       receptura co adapter) na PRAWDZIWYM pliku z repo — asserty na
//       strip eksportu/import.meta + walidacja skladni classic script.
// Dowod RED: ARKSZEPT_INDEX=<stary index.ts> (rev sprzed 7K-B1).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const SRC_PATH = process.env.ARKSZEPT_INDEX || new URL("../index.ts", import.meta.url);
const src = readFileSync(SRC_PATH, "utf8");
// fala B4: czyszczenie prowizorki na bledzie mieszka w maszynie stanow
const stateSrc = readFileSync(new URL("../ios_state.js", import.meta.url), "utf8");

// Wyciagnij WORKER_DISPATCH z index.ts: const WORKER_DISPATCH = `...`;
function extractWorkerDispatch(source) {
    const m = source.match(/const WORKER_DISPATCH = `([\s\S]*?)`;/);
    assert.ok(m, "WORKER_DISPATCH zdefiniowany w index.ts");
    return m[1];
}

// --- (a) markery statyczne: komplet zmian 7K-B1 ---
test("7K-B1: index.ts zawiera komplet markerow (prowizorka, worker, adaptacja, guard)", () => {
    const markers = [
        ["iosSpeed (pomiar enkodu)", /const iosSpeed: Record<number, \{ avg: number; n: number \}>/],
        ["prowizorka WebP rung-0", /encodeImage\(decoded, 480, 30, IMAGE_FORMAT_WEBP, gray\)/],
        ["flaga provisional w podgladzie", /provisional: true/],
        // fala B4: czyszczenie prowizorki na bledzie przeszlo do maszyny
        // stanow (ios_state.js fail()); index.ts zglasza porażke przez
        // iosSt.fail(gen)
        ["porazka drabinki przez maszyne", /iosSt\.fail\(gen\)/],
        ["adaptacyjny prog 1200 ms", /speed\.avg > 1200/],
        ["skok do runga maxDim <= 640", /preset\[0\] <= 640/],
        ["WORKER_DISPATCH (protokol workera)", /const WORKER_DISPATCH = `/],
        ["boot workera (fetch glue)", /new URL\("\.\/avif_enc\.js", import\.meta\.url\)/],
        ["transformacja ESM->classic", /\.split\("export default Module;"\)\.join\(""\)/],
        ["dispatch: init w workera", /m\.type === "init"/],
        ["dispatch: encode w workera", /m\.type === "encode"/],
        ["dispatch: transfer bufora wyniku", /self\.postMessage\(\{ type: "encoded", id: m\.id, buf: buf \}, \[buf\]\)/],
        ["guard wysylki podczas enkodu", /if \(iosEncoding\) \{/],
        ["prowizorka widoczna podczas enkodu", /if \(iosEncoding && !iosPreview\) \{/],
        ["finalny podglad nigdy nie prowizorka", /provisional: undefined/],
        ["pomiar czasu enkodu w drabince", /const dt = Date\.now\(\) - t0/],
    ];
    const missing = markers.filter(([, re]) => !re.test(src)).map(([name]) => name);
    assert.deepEqual(missing, [], "brakujace markery 7K-B1: " + missing.join(", "));
    // prog 1200 wystepuje wylacznie w swiezym picku (fala 7, ustal. 7:
    // re-enkod gray zawsze pelna drabinka) — guard ios-gray-ladder
    assert.ok((src.match(/speed\.avg > 1200/g) || []).length === 1,
        "adaptacyjny prog tylko w iosProcessBytes (re-enkod pelna drabinka)");
});

// --- (b) runtime: protokol WORKER_DISPATCH evalowany z mockiem Module ---
test("7K-B1: WORKER_DISPATCH — init->ready, encode->encoded (transfer), error routing", async () => {
    const dispatch = extractWorkerDispatch(src);
    const sent = [];
    let encImpl = null;
    const sandboxSelf = {
        location: { href: "blob:fake-worker" },
        postMessage(msg, transfer) { sent.push({ msg, transfer: transfer || null }); },
    };
    // mock Module: init zwraca modul z encode; tryb awarii przez encImpl=null
    const fakeModule = async (arg) => {
        assert.ok(arg.wasmBinary instanceof Uint8Array, "wasmBinary z init");
        assert.equal(typeof arg.locateFile, "function");
        return {
            encode(rgba, w, h, opts) {
                if (!encImpl) return null;
                return encImpl(rgba, w, h, opts);
            },
        };
    };
    const fn = new Function("self", "Module", dispatch);
    fn(sandboxSelf, fakeModule);

    const run = (msg, transfer) => {
        // onmessage zarejestrowany przez dispatch na self
        sandboxSelf.onmessage({ data: msg });
    };

    // init -> ready
    const wasm = new Uint8Array([1, 2, 3]).buffer;
    run({ type: "init", wasm });
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(sent.at(-1).msg, { type: "ready" }, "init -> ready");

    // encode -> encoded z TYM SAMYM id i bajtami z encodera + transfer bufora
    encImpl = (rgba, w, h, opts) => {
        assert.equal(w, 4);
        assert.equal(h, 2);
        assert.equal(opts.speed, 8);
        return new Uint8Array([0x66, 0x74, 0x79, 0x70]); // "ftyp"
    };
    const px = new Uint8Array(4 * 4 * 2).fill(0xab);
    run({ type: "encode", id: "7", rgba: px.buffer, w: 4, h: 2, opts: { speed: 8 } });
    await new Promise((r) => setTimeout(r, 0));
    const okMsg = sent.at(-1);
    assert.equal(okMsg.msg.type, "encoded");
    assert.equal(okMsg.msg.id, "7", "id z prosby przepisane na odpowiedz");
    assert.deepEqual([...new Uint8Array(okMsg.msg.buf)], [0x66, 0x74, 0x79, 0x70]);
    assert.ok(okMsg.transfer && okMsg.transfer.includes(okMsg.msg.buf),
        "buf wyniku przekazany transferem (zero-copy)");

    // encode -> error gdy encoder zwroci null
    encImpl = null;
    run({ type: "encode", id: "8", rgba: px.buffer, w: 4, h: 2, opts: {} });
    await new Promise((r) => setTimeout(r, 0));
    const errMsg = sent.at(-1);
    assert.equal(errMsg.msg.type, "error");
    assert.equal(errMsg.msg.id, "8");
    assert.match(errMsg.msg.message, /AVIF encode zwrocil null/);
});

// init error -> error z id "__init__" (routing po stronie klienta)
test("7K-B1: WORKER_DISPATCH — init rejection -> error id __init__", async () => {
    const dispatch = extractWorkerDispatch(src);
    const sent = [];
    const sandboxSelf = { location: { href: "blob:fake-worker" },
        postMessage(msg) { sent.push({ msg }); } };
    const failingModule = async () => { throw new Error("wasm padl"); };
    const fn = new Function("self", "Module", dispatch);
    fn(sandboxSelf, failingModule);
    sandboxSelf.onmessage({ data: { type: "init", wasm: new ArrayBuffer(4) } });
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(sent.at(-1).msg.type, "error");
    assert.equal(sent.at(-1).msg.id, "__init__", "blad init routowany pod klucz init");
    assert.match(sent.at(-1).msg.message, /wasm padl/);
});

// --- (c) runtime: transformacja glue na PRAWDZIWYM avif_enc.js z repo ---
test("7K-B1: transformacja glue ESM->classic na prawdziwym avif_enc.js + skladnia classic script", () => {
    const glue = readFileSync(new URL("../avif_enc.js", import.meta.url), "utf8");
    // ta sama receptura co avifWorkerBoot() w index.ts
    const dispatch = extractWorkerDispatch(src);
    const srcWorker = glue
        .split("export default Module;").join("")
        .split("import.meta.url").join("self.location.href")
        + "\n" + dispatch;
    assert.ok(glue.includes("export default Module;"),
        "glue zrodlowy MA eksport ESM (inaczej transformacja to pusty strzal)");
    assert.ok(glue.includes("import.meta.url"),
        "glue zrodlowy MA import.meta.url");
    assert.ok(!srcWorker.includes("export default Module;"),
        "strip eksportu ESM");
    assert.ok(!srcWorker.includes("import.meta"),
        "import.meta zastapione self.location.href");
    assert.ok(srcWorker.includes("arkszept avif worker dispatch"),
        "dispatch doklejony");
    // calosc MUSI byc skladniowo poprawnym classic script (new Function =
    // parse bez wykonania)
    assert.doesNotThrow(() => new Function(srcWorker),
        "transformowany glue + dispatch = niepoprawna skladnia classic script");
    // dispatch musi byc po glue, zeby miec dostep do globalnego Module
    assert.ok(srcWorker.indexOf("arkszept avif worker dispatch")
        > srcWorker.lastIndexOf("var Module"),
        "dispatch doklejony PO definicji Module");
});
