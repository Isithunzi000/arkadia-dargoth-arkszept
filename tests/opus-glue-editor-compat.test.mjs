// Test kompatybilnosci glue WASM z bundlerem edytora Dargoth/Delwing.
//
// Kontekst (fala 4.0.19): glue emcc 3.1.61 dla arkszept_opus zawieral literal
//   await import("module")
// Bundler edytora (esbuild po virtual-fs "plugin-vfs:...") traktuje go jako
// pakiet npm: brak resolve directory -> "Could not resolve 'module'" ->
// cale bundle pluginu pada i zaden import ZIP-a w E2E nie wstaje.
// Starszy glue arkszept_codec2 uzywa wzorca posredniego
//   var nodeModuleName = "node:module"; await import(nodeModuleName)
// ktorego esbuild statycznie nie probuje rozwiazywac - dlatego codec2
// przechodzil, a opus nie. Test strzeze wszystkich plikow zrodlowych ZIP-a.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const ROOT = new URL("..", import.meta.url).pathname;

// ta sama lista co scripts/build_zip.py FILES
const ZIP_SOURCES = [
  "avif_enc.js",
  "avif_wasm.js",
  "THIRD-PARTY-NOTICES.md",
  "arkszept_audio.js",
  "arkszept_audio_worklet.js",
  "arkszept_codec2.js",
  "arkszept_opus.js",
  "emoji.js",
  "index.ts",
  "ios.js",
  "plugin.json",
  "profile.js",
  "vos.js",
  "vos_wasm.js",
  "webm.js",
  "wire.js",
];

// esbuild w edytorze rozumie prefix "node:" (stub builtinow), ale bare name
// traktuje jak pakiet npm i pada. Literalne (statycznie analizowalne) importy
// bare-builtinow sa wiec zakazane w zrodlach pluginu.
const BARE_BUILTIN_LITERAL = /\b(?:import|require)\(\s*["'](?:module|fs|path|url|util|os|crypto|buffer|process|stream|events|worker_threads)["']\s*\)/;

// wzorzec posredni znanego-z-dobrego glue codec2: dynamiczny import przez
// zmienna, nierozwazywalny statycznie przez esbuild.
const INDIRECT_MODULE_IMPORT = /await\s+import\(\s*nodeModuleName\s*\)/;

let failures = 0;
for (const name of ZIP_SOURCES) {
  const text = readFileSync(ROOT + name, "utf8");
  const m = text.match(BARE_BUILTIN_LITERAL);
  if (m) {
    failures++;
    console.error(`RED  ${name}: literalny import node-builtinu: ...${m[0]}...`);
  } else {
    console.log(`ok   ${name}: brak literalnych importow bare-builtin`);
  }
}
assert.equal(failures, 0, "zrodla ZIP-a zawieraja literalne importy bare-builtinow");

// glue opus musi nadal miec sciezke node (testy node przekazuja wasmBinary,
// ale sama instancjacja w node wykonuje gate ENVIRONMENT_IS_NODE) - przez
// wzorzec posredni, identyczny jak w sprawdzonym glue codec2.
const opusGlue = readFileSync(ROOT + "arkszept_opus.js", "utf8");
assert.match(
  opusGlue,
  INDIRECT_MODULE_IMPORT,
  "arkszept_opus.js: brak posredniego await import(nodeModuleName) - sciezka node glue zerwana",
);
console.log("ok   arkszept_opus.js: wzorzec posredni await import(nodeModuleName) obecny");

// zrodlo buildu w docs/ musi byc zsynchronizowane z rootem (build_zip.py
// pakuje plik z roota; rozjazd = regresja przy nastepnym rebuildzie).
const docsGlue = readFileSync(
  ROOT + "docs/arkszept-wasm/opus-modul/arkszept_opus.js",
  "utf8",
);
assert.equal(docsGlue, opusGlue, "docs/arkszept-wasm/opus-modul/arkszept_opus.js != root arkszept_opus.js");
console.log("ok   docs/.../arkszept_opus.js zsynchronizowany z rootem");

console.log("opus-glue-editor-compat: GREEN");
