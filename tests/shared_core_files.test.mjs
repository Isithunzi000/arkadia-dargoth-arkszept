import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const contract = JSON.parse(readFileSync(new URL("../docs/PARITY-v1.json", import.meta.url), "utf8"));
const prefix = "";
const expected = [
    "arkszept_audio_worklet.js",
    "arkszept_codec2.js",
    "avif_enc.js",
    "avif_wasm.js",
    "character_context.js",
    "emoji.js",
    "ios.js",
    "ios_state.js",
    "storage.js",
    "vos.js",
    "vos_wasm.js",
    "webm.js",
    "wire.js"
  ];

test("kontrakt wymienia wszystkie wspolne moduly", () => {
  assert.deepEqual(contract.byteIdenticalFiles.map((entry) => entry.dargoth), expected);
});

for (const entry of contract.byteIdenticalFiles) {
  test(`wspolny modul ma skontraktowane bajty: ${entry.dargoth}`, () => {
    const relative = prefix + entry.dargoth;
    const bytes = readFileSync(new URL("../" + relative, import.meta.url));
    assert.match(entry.sha256, /^[0-9a-f]{64}$/, relative);
    assert.equal(createHash("sha256").update(bytes).digest("hex"), entry.sha256, relative);
  });
}
