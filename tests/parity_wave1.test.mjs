import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(process.env.ARKSZEPT_INDEX || new URL("../index.ts", import.meta.url), "utf8");
const contract = JSON.parse(readFileSync(new URL("../docs/PARITY-v1.json", import.meta.url), "utf8"));
const OPTS = { timeout: 20000 };

function cooldownBadge(left) {
  const start = source.indexOf("function renderImgGate(");
  assert.ok(start >= 0, "brak renderImgGate");
  const end = source.indexOf("\n}\n", start);
  assert.ok(end > start);
  const fn = source.slice(start, end + 3)
    .replace("function renderImgGate(): void", "function renderImgGate()");
  const factory = new Function("deps", `
    const { left } = deps;
    const cd = { textContent: "" };
    const btn = { disabled: false, title: "", querySelector: () => cd };
    const ui = { imgBtn: btn };
    const contact = {
      machine: { state: "sparowany", session: { active: true }, peerCaps: 2 },
      encryptOut: true,
    };
    const activeContact = () => contact;
    const bearerOf = () => "szept";
    const iosCooldownLeft = () => left;
    const vosRecording = false;
    const busy = false;
    let iosCooldownTimer = null;
    const window = { setInterval: () => 1, clearInterval: () => {} };
    ${fn}
    renderImgGate();
    return cd.textContent;
  `);
  return factory({ left });
}

test("PARITY-1 DG: jawna telepatia out zachowuje bearer w historii", OPTS, () => {
  const match = source.match(/const plainEntry: HistoryEntry = (\{[^\n]+\});/);
  assert.ok(match, "brak rzeczywistego plainEntry");
  const makeEntry = new Function("m", "bearer", "Date", `return (${match[1]});`);
  const entry = makeEntry("wiadomość", "telepatia", { now: () => 123 });
  assert.equal(entry.dir, "out");
  assert.equal(entry.plain, true);
  assert.equal(entry.bearer, "telepatia");
  assert.match(source, /e\.bearer === "telepatia"/, "ikona używa bearer wpisu");
});

test("PARITY-1 DG: cooldown IoS zaokrągla całość sekund przed rozbiciem", OPTS, () => {
  for (const vector of contract.textAndMedia.iosCooldown.vectors) {
    assert.equal(cooldownBadge(vector.milliseconds), vector.expected, `${vector.milliseconds} ms`);
  }
});
