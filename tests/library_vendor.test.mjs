// library_vendor.test.mjs - vendor guard (offline, deterministic).
//
// The protocol modules at the repository root are vendored copies of the
// arkszept-js library at the pinned tag (LIBRARY-PIN.json). This guard
// recomputes the sha256 of every pinned file and fails closed on drift.
// To refresh the pin after a library release: update LIBRARY-PIN.json and
// run scripts/vendor_library.py.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = join(fileURLToPath(import.meta.url), "..", "..");
const PIN_PATH = join(ROOT, "LIBRARY-PIN.json");
const HEX64 = /^[0-9a-f]{64}$/;

const sha256 = (s) => createHash("sha256").update(s, "utf8").digest("hex");

function readPin() {
  assert.ok(existsSync(PIN_PATH), "LIBRARY-PIN.json is missing");
  return JSON.parse(readFileSync(PIN_PATH, "utf8"));
}

test("vendor pin: schema and library coordinates are valid", () => {
  const pin = readPin();
  assert.equal(pin.schemaVersion, 1);
  assert.match(pin.library.repo, /^[\w.-]+\/[\w.-]+$/);
  assert.match(pin.library.tag, /^v\d+\.\d+\.\d+$/);
  assert.match(pin.library.commit, /^[0-9a-f]{40}$/);
  assert.equal(typeof pin.library.tarball, "string");
});

test("vendor pin: every sha256 has the expected format", () => {
  const pin = readPin();
  for (const [file, entry] of Object.entries(pin.files)) {
    assert.match(entry.sha256, HEX64, `bad sha256 for ${file}`);
    assert.ok(["arkszept-js", "arkszept-js-media"].includes(entry.package),
      `bad package for ${file}`);
  }
});

test("vendor guard: vendored files match the pin byte for byte", () => {
  const pin = readPin();
  const failures = [];
  for (const [file, entry] of Object.entries(pin.files)) {
    const path = join(ROOT, file);
    if (!existsSync(path)) {
      failures.push(`${file}: missing at repository root`);
      continue;
    }
    const actual = sha256(readFileSync(path, "utf8"));
    if (actual !== entry.sha256) failures.push(`${file}: sha256 mismatch`);
  }
  assert.deepEqual(failures, []);
});
