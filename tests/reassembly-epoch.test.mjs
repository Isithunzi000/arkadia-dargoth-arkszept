import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { Reassembler, Session2, bufferKey } from "../wire.js";

const OPTS = { timeout: 20000 };

function harness() {
  let nextTimer = 0;
  const timers = new Map();
  const completed = [];
  const timedOut = [];
  const reassembler = new Reassembler({
    timeoutMs: 1000,
    maxBuffersPerBucket: 32,
    setTimeoutFn: (cb) => {
      const id = ++nextTimer;
      timers.set(id, cb);
      return id;
    },
    clearTimeoutFn: (id) => { timers.delete(id); },
    onComplete: (key, full, metas) => { completed.push({ key, full, metas }); },
    onTimeout: (key) => { timedOut.push(key); },
  });
  return { reassembler, timers, completed, timedOut };
}

test("klucz bufora rozdziela wlasciciela, epoke i nosnik", OPTS, () => {
  const base = { owner: 4, epoch: 7, bearer: "szept" };
  const key = bufferKey("Rozmowca", "AAA", base);
  assert.notEqual(key, bufferKey("Rozmowca", "AAA", { ...base, owner: 5 }));
  assert.notEqual(key, bufferKey("Rozmowca", "AAA", { ...base, epoch: 8 }));
  assert.notEqual(key, bufferKey("Rozmowca", "AAA", { ...base, bearer: "telepatia" }));
  assert.equal(bufferKey("Rozmowca", "AAA"), "Rozmowca:AAA", "stary format pomocniczy zostaje zgodny");
});

test("te same msgId w dwoch epokach skladaja sie niezaleznie", OPTS, () => {
  const h = harness();
  const oldKey = bufferKey("Rozmowca", "AAA", { owner: 4, epoch: 7, bearer: "szept" });
  const newKey = bufferKey("Rozmowca", "AAA", { owner: 4, epoch: 8, bearer: "szept" });
  h.reassembler.ingest(oldKey, 1, 2, "stara-1|", { part: 1 });
  h.reassembler.ingest(newKey, 1, 2, "nowa-1|", { part: 1 });
  h.reassembler.ingest(newKey, 2, 2, "nowa-2", { part: 2 });
  h.reassembler.ingest(oldKey, 2, 2, "stara-2", { part: 2 });
  assert.deepEqual(h.completed.map((r) => r.full).sort(), ["nowa-1|nowa-2", "stara-1|stara-2"]);
});

test("nosnik jest czescia tozsamosci reassembly", OPTS, () => {
  const h = harness();
  const whisper = bufferKey("Rozmowca", "AAA", { owner: 4, epoch: 7, bearer: "szept" });
  const telepathy = bufferKey("Rozmowca", "AAA", { owner: 4, epoch: 7, bearer: "telepatia" });
  h.reassembler.ingest(whisper, 1, 2, "szept-1|", null);
  h.reassembler.ingest(telepathy, 1, 2, "telepatia-1|", null);
  h.reassembler.ingest(telepathy, 2, 2, "telepatia-2", null);
  h.reassembler.ingest(whisper, 2, 2, "szept-2", null);
  assert.deepEqual(h.completed.map((r) => r.full).sort(), ["szept-1|szept-2", "telepatia-1|telepatia-2"]);
});

test("clearWhere usuwa tylko wybrane bufory i gasi ich timery", OPTS, () => {
  const h = harness();
  const selected = bufferKey("Rozmowca", "AAA", { owner: 4, epoch: 7, bearer: "szept" });
  const otherEpoch = bufferKey("Rozmowca", "BBB", { owner: 4, epoch: 8, bearer: "szept" });
  const otherOwner = bufferKey("Rozmowca", "CCC", { owner: 5, epoch: 7, bearer: "szept" });
  h.reassembler.ingest(selected, 1, 2, "a", null);
  h.reassembler.ingest(otherEpoch, 1, 2, "b", null);
  h.reassembler.ingest(otherOwner, 1, 2, "c", null);
  const removed = h.reassembler.clearWhere((key) => key === selected);
  assert.equal(removed, 1);
  assert.equal(h.reassembler.size, 2);
  assert.equal(h.timers.size, 2);
  assert.equal(h.timedOut.length, 0);
});

test("rekey i retireKeys zglaszaja nowa epoke wlascicielowi buforow", OPTS, () => {
  const epochs = [];
  const key = new Uint8Array(32).fill(1);
  const session = new Session2({
    kSend: key,
    kRecv: key,
    persist: () => true,
    setTimeoutFn: () => 1,
    clearTimeoutFn: () => {},
    onEpochChange: (epoch) => { epochs.push(epoch); },
  });
  session.rekey(new Uint8Array(32).fill(2), new Uint8Array(32).fill(3));
  session.retireKeys();
  assert.deepEqual(epochs, [1, 2]);
});

test("adapter przekazuje kontekst do klucza i czysci bufory przy zmianie epoki", OPTS, () => {
  const source = readFileSync(new URL("../index.ts", import.meta.url), "utf8");
  assert.match(source, /onEpochChange:\s*\(\)\s*=>\s*clearReassemblyForContact\(c\)/);
  assert.match(source, /bufferKey\(rec\.sender, hdr\.msgId,\s*\{[\s\S]{0,500}owner:[\s\S]{0,500}epoch:[\s\S]{0,500}bearer:/);
});
