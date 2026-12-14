import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as wire from "../wire.js";

const OPTS = { timeout: 20000 };

function harness(nowValue = 1000) {
  let current = nowValue;
  const tracker = new wire.SendErrorTracker({
    timeoutMs: 3000,
    now: () => current,
  });
  return {
    tracker,
    advance(ms) { current += ms; },
  };
}

function context(recipient, payload, bearer = "szept") {
  return { recipient, payload, bearer };
}

test("bledy gry koryguja operacje w kolejnosci odpowiedzi, nie ostatniej komendy", OPTS, () => {
  const h = harness();
  const first = { id: "pierwsza" };
  const second = { id: "druga" };
  h.tracker.register(first, context("borii", "123ABDAAA-1"));
  h.tracker.register(second, context("celii", "123ABDBBB-2"));
  assert.equal(h.tracker.matchError("szept"), first);
  assert.equal(h.tracker.matchError("szept"), second);
  assert.equal(h.tracker.matchError("szept"), null);
});

test("echo zamyka tylko wlasna korelacje takze przy odwrotnej kolejnosci", OPTS, () => {
  const h = harness();
  const first = { id: "pierwsza" };
  const second = { id: "druga" };
  h.tracker.register(first, context("borii", "123ABDAAA-1"));
  h.tracker.register(second, context("celii", "123ABDBBB-2"));
  assert.equal(h.tracker.matchEcho(context("Celii", "123ABDBBB-2")), true);
  assert.equal(h.tracker.matchError("szept"), first);
  assert.equal(h.tracker.matchError("szept"), null, "druga operacja ma juz poprawne echo");
});

test("pozny blad po echu pierwszej nogi trafia do drugiej", OPTS, () => {
  const h = harness();
  const first = { id: "pierwsza" };
  const second = { id: "druga" };
  h.tracker.register(first, context("borii", "123ABDAAA-1"));
  h.tracker.register(second, context("celii", "123ABDBBB-2"));
  assert.equal(h.tracker.matchEcho(context("borii", "123ABDAAA-1")), true);
  assert.equal(h.tracker.matchError("szept"), second);
});

test("telepatia akceptuje kropke echa i nie konsumuje korelacji szeptu", OPTS, () => {
  const h = harness();
  const whisper = { id: "szept" };
  const thought = { id: "telepatia" };
  h.tracker.register(whisper, context("borii", "jawny szept"));
  h.tracker.register(thought, context("borii", "123ABDAAA-1", "telepatia"));
  assert.equal(h.tracker.matchEcho(context("Borii", "123ABDAAA-1.", "telepatia")), true);
  assert.equal(h.tracker.matchError("telepatia"), null);
  assert.equal(h.tracker.matchError("szept"), whisper);
});

test("odrzucenie lokalne i timeout usuwaja wylacznie techniczna korelacje", OPTS, () => {
  const h = harness();
  const rejected = { id: "odrzucona" };
  const expired = { id: "przedawniona" };
  const token = h.tracker.register(rejected, context("borii", "komenda-a"));
  assert.equal(h.tracker.discard(token), true);
  assert.equal(h.tracker.discard(token), false);
  h.tracker.register(expired, context("celii", "komenda-b"));
  h.advance(3001);
  assert.equal(h.tracker.matchError("szept"), null);
  assert.equal(h.tracker.matchEcho(context("celii", "komenda-b")), false);
});

test("wiele linii tej samej operacji zachowuje niezalezne korelacje", OPTS, () => {
  const h = harness();
  const multipart = { id: "wieloliniowa" };
  h.tracker.register(multipart, context("borii", "123ABDAAA-1"));
  h.tracker.register(multipart, context("borii", "123ABDAAA-2"));
  assert.equal(h.tracker.matchEcho(context("borii", "123ABDAAA-2")), true);
  assert.equal(h.tracker.matchError("szept"), multipart);
  assert.equal(h.tracker.matchError("szept"), null);
});

test("kazda akcja kontrolna przekazuje wlasna referencje do transportu", OPTS, () => {
  const source = readFileSync(new URL("../index.ts", import.meta.url), "utf8");
  const expectedCalls = [
    'sendFrameLines(c, frame, "AAA", "szept", sentRef)',
    'sendFrameLines(c, r.frame, "AAA", "szept", sentRef)',
    'sendFrameLines(c, frame, msgId, undefined, sentRef)',
    'sendFrameLines(c, frame, "AAA", undefined, sentRef)',
    'sendFrameLines(c, sealed.frame, msgId, undefined, sentRef)',
    'sendFrameLines(rc, sealed.frame, msgId, undefined, sentRef)',
  ];
  for (const call of expectedCalls) {
    assert.ok(source.includes(call), "brak korelacji transportu: " + call);
  }
  const withoutReference = source.match(/sendFrameLines\([^\n]+\)/g) || [];
  assert.deepEqual(withoutReference.filter((call) => !call.includes("sentRef")), []);
});

test("pozny blad DELETE przywraca wpis i nie zostawia blokady multicastu", OPTS, () => {
  const source = readFileSync(new URL("../index.ts", import.meta.url), "utf8");
  assert.match(source, /entryIndex: c\.history\.indexOf\(e\)/);
  assert.match(source, /sentRef\.entryRemovedByDelete = !c\.history\.includes\(e\)/);
  assert.match(source, /entry\.deleteRemovalPending = true/);
  assert.match(source, /entry\.deleteRemovalPending = false/);
});

test("autokorekta gry: kropka echa szeptu zamyka wlasna korelacje", OPTS, () => {
  const h = harness();
  const whisper = { id: "szept" };
  h.tracker.register(whisper, context("borii", "123ABDAAAOFFER9"));
  assert.equal(h.tracker.matchEcho(context("Borii", "123ABDAAAOFFER9.")), true);
  assert.equal(h.tracker.matchError("szept"), null, "echo z kropka juz zamkniete");
});

test("autokorekta gry: korelacja bez kropki nadal dziala", OPTS, () => {
  const h = harness();
  const whisper = { id: "szept" };
  h.tracker.register(whisper, context("borii", "123ABDAAAOFFER8"));
  assert.equal(h.tracker.matchEcho(context("Borii", "123ABDAAAOFFER8")), true);
  assert.equal(h.tracker.matchError("szept"), null);
});
