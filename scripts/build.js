#!/usr/bin/env node
// Buduje paczke strony GitHub Pages: wybiera semantycznie najnowszy zip
// z releases/, pakuje index.ts wieloplikowych zrodel (esbuild bundle)
// do dist/arkszept.js i zapisuje dist/index.json. Guard spojnosci wersji:
// nazwa zipa == PLUGIN_VERSION w index.ts == plugin.json metadata.version.
// Katalogi robocze mozna nadpisac zmiennymi srodowiskowymi (PAGES_*_DIR)
// wylacznie pod testy; workflow nie ustawia ich.
//
// Repo ma "type": "module" — zrodla .js sa ESM; ten skrypt tez jest ESM.
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RELEASES = process.env.PAGES_RELEASES_DIR || path.join(__dirname, "..", "releases");
const DIST = process.env.PAGES_DIST_DIR || path.join(__dirname, "..", "dist");
const TMP = process.env.PAGES_TMP_DIR || path.join(__dirname, "..", ".build_tmp");

// Wybor najnowszej wersji: sortowanie semantyczne po numerze z nazwy zipa.
export function splitZip(zip) {
    const m = zip.match(/^arkszept_(\d+(?:_\d+)*)\.zip$/);
    if (!m) return null;
    return { ver: m[1].split("_").map(Number) };
}

export function verCmpDesc(a, b) {
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
        const x = a[i] || 0, y = b[i] || 0;
        if (x !== y) return y - x;
    }
    return 0;
}

async function main() {
    fs.mkdirSync(DIST, { recursive: true });
    fs.mkdirSync(TMP, { recursive: true });

    const zips = fs.readdirSync(RELEASES).filter((f) => f.endsWith(".zip"));
    if (!zips.length) {
        console.error("BLAD: brak zipow w releases/ — pustego dist/ nie wolno publikowac");
        process.exit(1);
    }
    zips.sort((a, b) => verCmpDesc(splitZip(a).ver, splitZip(b).ver));
    const zip = zips[0];
    const zipVer = splitZip(zip).ver.join(".");
    if (zips.length > 1) console.log(`Pominieto starsze wersje: ${zips.slice(1).join(", ")}`);

    const zipPath = path.join(RELEASES, zip);
    const tmpDir = path.join(TMP, "arkszept");
    console.log(`Rozpakowuje ${zip}...`);
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.mkdirSync(tmpDir, { recursive: true });
    try {
        execSync(`unzip -q "${zipPath}" -d "${tmpDir}"`);
    } catch {
        console.error("BLAD: uszkodzony zip");
        process.exit(1);
    }

    const tsFile = path.join(tmpDir, "index.ts");
    if (!fs.existsSync(tsFile)) {
        console.error("BLAD: brak index.ts w zipie");
        process.exit(1);
    }

    const src = fs.readFileSync(tsFile, "utf8");
    const mPv = src.match(/const PLUGIN_VERSION = "([^"]+)"/);
    const pjVer = JSON.parse(fs.readFileSync(path.join(tmpDir, "plugin.json"), "utf8")).metadata.version;
    if (!mPv || mPv[1] !== zipVer || pjVer !== zipVer) {
        console.error(`BLAD: niespojnosc wersji: nazwa=${zipVer} PLUGIN_VERSION=${mPv && mPv[1]} plugin.json=${pjVer}`);
        process.exit(1);
    }

    console.log("Bundluje index.ts (esbuild, ESM)...");
    const result = await esbuild.build({
        entryPoints: [tsFile],
        bundle: true,
        write: false,
        format: "esm",
        target: "es2020",
        logLevel: "silent",
    });

    const outFile = path.join(DIST, "arkszept.js");
    fs.writeFileSync(outFile, result.outputFiles[0].text, "utf8");
    const kb = (result.outputFiles[0].text.length / 1024).toFixed(1);
    console.log(`OK -> dist/arkszept.js (${kb} kB)`);

    fs.rmSync(TMP, { recursive: true, force: true });
    fs.writeFileSync(
        path.join(DIST, "index.json"),
        JSON.stringify(
            { built: new Date().toISOString(), plugins: [{ name: "arkszept", zip, file: "arkszept.js", kb }] },
            null,
            2
        )
    );
    console.log("Gotowe: dist/arkszept.js + dist/index.json");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    main().catch((e) => {
        console.error("BLAD:", e.message);
        process.exit(1);
    });
}
