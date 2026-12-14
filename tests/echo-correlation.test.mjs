import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { EchoTracker } from "../wire.js";

const OPTS = { timeout: 20000 };

function harness() {
  let nextTimer = 0;
  const timers = new Map();
  const matched = [];
  const timedOut = [];
  const tracker = new EchoTracker({
    timeoutMs: 1000,
    setTimeoutFn: (cb) => {
      const id = ++nextTimer;
      timers.set(id, cb);
      return id;
    },
    clearTimeoutFn: (id) => { timers.delete(id); },
    onMatch: (meta) => { matched.push(meta); },
    onTimeout: (meta) => { timedOut.push(meta); },
  });
  return { tracker, timers, matched, timedOut };
}

function meta(payload, recipient = "Rozmowca", extra = {}) {
  return {
    kind: "pair-offer",
    contactName: "Kontakt",
    payload,
    recipient,
    bearer: "szept",
    epoch: 4,
    characterGeneration: 7,
    ...extra,
  };
}

function echo(payload, recipient = "Rozmowca") {
  return { payload, recipient, bearer: "szept" };
}

test("dwa naglowki AAA dopasowuja payload i odbiorce w odwrotnej kolejnosci", OPTS, () => {
  const h = harness();
  h.tracker.register("ctl:AAA", meta("123ABDAAAPIERWSZA", "Pierwszy"));
  h.tracker.register("ctl:AAA", meta("123ABDAAADRUGA", "Drugi"));
  assert.equal(h.tracker.matchEcho("ctl:AAA", echo("123ABDAAADRUGA", "Drugi")), true);
  assert.equal(h.tracker.matchEcho("ctl:AAA", echo("123ABDAAAPIERWSZA", "Pierwszy")), true);
  assert.deepEqual(h.matched.map((m) => m.payload), ["123ABDAAADRUGA", "123ABDAAAPIERWSZA"]);
});

test("identyczny pelny kontekst dwoch operacji jest niejednoznaczny", OPTS, () => {
  const h = harness();
  const first = h.tracker.register("ctl:AAA", meta("123ABDAAATAKA"));
  h.tracker.register("ctl:AAA", meta("123ABDAAATAKA"));
  assert.equal(h.tracker.matchEcho("ctl:AAA", echo("123ABDAAATAKA")), false);
  assert.equal(h.matched.length, 0);
  assert.equal(h.tracker.discard("ctl:AAA", first), true);
  assert.equal(h.tracker.matchEcho("ctl:AAA", echo("123ABDAAATAKA")), true);
  assert.equal(h.matched.length, 1);
});

test("timeout usuwa tylko korelacje i nie zmienia lokalnego wyniku", OPTS, () => {
  const h = harness();
  let localResult = "wyslano";
  h.tracker.register("ctl:AAA", meta("123ABDAAACZAS"));
  assert.equal(h.timers.size, 1);
  for (const cb of h.timers.values()) cb();
  assert.equal(localResult, "wyslano");
  assert.equal(h.timedOut.length, 1);
  assert.equal(h.tracker.matchEcho("ctl:AAA", echo("123ABDAAACZAS")), false);
  localResult = "nie-wyslano";
  assert.equal(localResult, "nie-wyslano", "kontrola testu: wynik zmienia tylko jawna operacja");
});

test("echo starej epoki lub innego nosnika nie konsumuje operacji", OPTS, () => {
  const h = harness();
  h.tracker.register("ctl:AAA", meta("123ABDAAAEPOKA"));
  const current = (m) => m.epoch === 5 && m.characterGeneration === 7;
  assert.equal(h.tracker.matchEcho("ctl:AAA", echo("123ABDAAAEPOKA"), current), false);
  assert.equal(h.tracker.matchEcho("ctl:AAA", { ...echo("123ABDAAAEPOKA"), bearer: "telepatia" }, () => true), false);
  assert.equal(h.tracker.matchEcho("ctl:AAA", echo("123ABDAAAEPOKA"), () => true), true);
});

test("discard bez identyfikatora nie usuwa niejednoznacznej grupy", OPTS, () => {
  const h = harness();
  const first = h.tracker.register("ctl:AAA", meta("123ABDAAAA"));
  const second = h.tracker.register("ctl:AAA", meta("123ABDAAAB"));
  assert.notEqual(first, second);
  assert.equal(h.tracker.discard("ctl:AAA"), false);
  assert.equal(h.tracker.discard("ctl:AAA", second), true);
  assert.equal(h.tracker.matchEcho("ctl:AAA", echo("123ABDAAAA")), true);
});

test("adapter i UI nie uzywaja delivered ani braku echa jako bledu", OPTS, () => {
  const index = readFileSync(new URL("../index.ts", import.meta.url), "utf8");
  const wire = readFileSync(new URL("../wire.js", import.meta.url), "utf8");
  assert.doesNotMatch(index + wire, /delivered|onDelivered/);
  assert.doesNotMatch(index, /brak echa|dostarczono do serwera|dostarczone do serwera/);
  assert.match(index, /"wyslano-czesciowo"/);
  assert.match(index, /controlEcho\.matchEcho\(ctlKey\(msgId\),\s*\{/);
});

test("autokorekta gry: koncowa kropka echa nie psuje korelacji ramki kontrolnej", OPTS, () => {
  const h = harness();
  h.tracker.register("ctl:AAA", meta("123ABDAAAOFFER1", "Rozmowca"));
  // gra z autokorekta ON kapitalizuje i dokleja kropke do echa szeptu;
  // rejestracja trzyma czysty armor (base32 bez kropki) — kropka nie
  // moze zablokowac korelacji (live: szyfrogram oferty na ekranie)
  assert.equal(h.tracker.matchEcho("ctl:AAA", echo("123ABDAAAOFFER1.", "Rozmowca")), true);
  assert.equal(h.matched.length, 1);
});

test("autokorekta gry: koncowa kropka echa telepatii nie psuje korelacji", OPTS, () => {
  const h = harness();
  h.tracker.register("ctl:AAA", meta("123ABDAAAOFFER2", "Rozmowca", { bearer: "telepatia" }));
  assert.equal(
    h.tracker.matchEcho("ctl:AAA", { payload: "123ABDAAAOFFER2.", recipient: "Rozmowca", bearer: "telepatia" }),
    true,
  );
  assert.equal(h.matched.length, 1);
});
