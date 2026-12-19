// Straznik bundla jednoplikowego pod strone Pages (przygotowanie katalogu).
// Kontrakt: scripts/build.js sklada releases/arkszept_X_Y_Z.zip do
// dist/arkszept.js (ESM, esbuild bundle) + dist/index.json; wersja w
// nazwie zipa == PLUGIN_VERSION w zrodlach == plugin.json.
// Dowod RED: brak dist/arkszept.js przed implementacja builda.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST_JS = path.join(ROOT, "dist", "arkszept.js");
const DIST_INDEX = path.join(ROOT, "dist", "index.json");

function latestZipVersion() {
    const zips = fs.readdirSync(path.join(ROOT, "releases")).filter((f) => /^arkszept_\d+(_\d+)*\.zip$/.test(f));
    assert.ok(zips.length > 0, "brak zipow w releases/");
    const vers = zips.map((z) => z.match(/^arkszept_(\d+(?:_\d+)*)\.zip$/)[1].split("_").map(Number));
    let best = vers[0];
    for (const v of vers.slice(1)) {
        for (let i = 0; i < Math.max(v.length, best.length); i++) {
            const x = v[i] || 0, y = best[i] || 0;
            if (x !== y) { if (x > y) best = v; break; }
        }
    }
    return best.join(".");
}

test("dist/arkszept.js istnieje i jest bundlem ESM", () => {
    assert.ok(fs.existsSync(DIST_JS), "brak dist/arkszept.js — odpal scripts/build.js");
    const src = fs.readFileSync(DIST_JS, "utf8");
    assert.ok(src.length > 500_000, "bundle podejrzanie maly: " + src.length);
    assert.match(src, /export\s*\{[^}]*\binit\b/s, "brak eksportu init");
});

test("bundle importuje sie w node i init jest funkcja", async () => {
    // Repo jest commonjs; ESM z import.meta laduje dopiero z rozszerzenia
    // .mjs — test kopiuje bundle do pliku tymczasowego (bez ruszania dist/).
    const tmp = path.join(process.env.TMPDIR || "/tmp", "arkszept_bundle_smoke.mjs");
    fs.copyFileSync(DIST_JS, tmp);
    // Modul storage.js dotyka localStorage na gorze zakresu — stub pamieciowy.
    const mem = new Map();
    globalThis.localStorage = {
        getItem: (k) => (mem.has(k) ? mem.get(k) : null),
        setItem: (k, v) => void mem.set(String(k), String(v)),
        removeItem: (k) => void mem.delete(k),
        clear: () => mem.clear(),
    };
    try {
        const mod = await import(tmp);
        assert.equal(typeof mod.init, "function");
    } finally {
        fs.rmSync(tmp, { force: true });
    }
});

test("wersja bundla == plugin.json == najnowszy zip w releases/", () => {
    const src = fs.readFileSync(path.join(ROOT, "index.ts"), "utf8");
    const m = src.match(/const PLUGIN_VERSION = "([^"]+)"/);
    assert.ok(m, "brak PLUGIN_VERSION w index.ts");
    const pj = JSON.parse(fs.readFileSync(path.join(ROOT, "plugin.json"), "utf8"));
    assert.equal(pj.metadata.version, m[1], "plugin.json vs index.ts");
    if (/-dev\.\d+$/.test(m[1])) {
        // 4.7.0-dev.1: wersje deweloperskie celowo nie maja zipa w releases/
        // (wydanie dev idzie wylacznie jako prerelease z brancha dev — zip w
        // releases/ na main odpalilby pages.yml). Spojnosc wersji pilnuje
        // powyzsza para asercji. Dist przy tym POMIJa sie: scripts/build.js
        // buduje z index.ts wewnatrz najnowszego zipa releases/, wiec na
        // branchu dev dist zawsze nosi wersje stabilna, nie robocza.
        return;
    }
    assert.equal(latestZipVersion(), m[1], "nazwa zipa vs PLUGIN_VERSION");
    const dist = fs.readFileSync(DIST_JS, "utf8");
    assert.ok(dist.includes('"' + m[1] + '"') || dist.includes("v" + m[1]), "bundle nie nosi wersji");
});

test("dist/index.json wymienia arkszept.js", () => {
    const idx = JSON.parse(fs.readFileSync(DIST_INDEX, "utf8"));
    const entry = (idx.plugins || []).find((p) => p.file === "arkszept.js");
    assert.ok(entry, "brak arkszept.js w dist/index.json");
    assert.ok(fs.existsSync(path.join(ROOT, "dist", entry.file)), "plik z index.json nie istnieje");
});
