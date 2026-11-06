import assert from "node:assert/strict";
import test from "node:test";
import { createCharacterContext } from "../character_context.js";

function memoryStorage(initial = "PostacA") {
  const values = new Map();
  if (initial !== null) values.set("currentCharacter", initial);
  return {
    values,
    fail: false,
    getItem(key) {
      if (this.fail) throw new Error("odczyt zablokowany");
      return values.has(key) ? values.get(key) : null;
    },
  };
}

const OPTS = { timeout: 20000 };

test("kontekst postaci zamyka prefix i uniewaznia token po zmianie", OPTS, () => {
  const storage = memoryStorage();
  const context = createCharacterContext(storage, "currentCharacter");
  const a = context.capture();
  assert.ok(a);
  assert.equal(context.storageKey(a, "arkszept.contacts"), "PostacA:arkszept.contacts");
  assert.equal(context.isCurrent(a), true);

  storage.values.set("currentCharacter", "PostacB");
  assert.equal(context.isCurrent(a), false, "zmiana storage jest wykrywana przed zdarzeniem");
  assert.equal(context.storageKey(a, "arkszept.contacts"), "PostacA:arkszept.contacts", "token nie zmienia prefixu");
  const change = context.refresh();
  assert.equal(change.changed, true);
  assert.equal(change.previous, a);
  const b = context.capture();
  assert.ok(b);
  assert.ok(b.generation > a.generation);
  assert.equal(context.storageKey(b, "arkszept.contacts"), "PostacB:arkszept.contacts");
  assert.equal(context.isCurrent(a), false);
});

test("powrot do postaci A nie reanimuje starego tokena", OPTS, () => {
  const storage = memoryStorage();
  const context = createCharacterContext(storage, "currentCharacter");
  const firstA = context.capture();
  storage.values.set("currentCharacter", "PostacB");
  context.refresh();
  storage.values.set("currentCharacter", "PostacA");
  context.refresh();
  const secondA = context.capture();
  assert.ok(firstA && secondA);
  assert.equal(context.storageKey(firstA, "baza"), context.storageKey(secondA, "baza"));
  assert.notEqual(firstA.generation, secondA.generation);
  assert.equal(context.isCurrent(firstA), false);
  assert.equal(context.isCurrent(secondA), true);
});

test("identyczne nazwy kontaktow maja rozlaczne klucze na dwoch postaciach", OPTS, () => {
  const storage = memoryStorage();
  const context = createCharacterContext(storage, "currentCharacter");
  const a = context.capture();
  const keyA = context.storageKey(a, "arkszept.v2.machine.kontakttest");
  storage.values.set("currentCharacter", "PostacB");
  context.refresh();
  const b = context.capture();
  const keyB = context.storageKey(b, "arkszept.v2.machine.kontakttest");
  assert.equal(keyA, "PostacA:arkszept.v2.machine.kontakttest");
  assert.equal(keyB, "PostacB:arkszept.v2.machine.kontakttest");
  assert.notEqual(keyA, keyB);
});

test("brak nazwy i blad odczytu nie wracaja do przestrzeni wspolnej", OPTS, () => {
  const missing = memoryStorage(null);
  const withoutCharacter = createCharacterContext(missing, "currentCharacter");
  assert.equal(withoutCharacter.capture(), null);
  assert.equal(withoutCharacter.storageKey(withoutCharacter.capture(), "baza"), null);

  const storage = memoryStorage();
  const context = createCharacterContext(storage, "currentCharacter");
  const a = context.capture();
  storage.fail = true;
  assert.equal(context.isCurrent(a), false);
  const change = context.refresh();
  assert.equal(change.changed, true);
  assert.equal(context.capture(), null);
  assert.equal(context.storageKey(context.capture(), "baza"), null);
});

test("opozniona kontynuacja storage traci prawo do potwierdzenia operacji", OPTS, async () => {
  const storage = memoryStorage();
  const context = createCharacterContext(storage, "currentCharacter");
  const operation = context.capture();
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const writes = [];
  const pending = (async () => {
    const key = context.storageKey(operation, "arkszept.contacts");
    await gate;
    if (!context.isCurrent(operation)) return false;
    writes.push(key);
    return true;
  })();
  storage.values.set("currentCharacter", "PostacB");
  context.refresh();
  release();
  assert.equal(await pending, false);
  assert.deepEqual(writes, []);
});


test("trwaly brak postaci nie zglasza ponownej zmiany", OPTS, () => {
  const storage = memoryStorage(null);
  const context = createCharacterContext(storage, "currentCharacter");
  assert.equal(context.capture(), null);
  const first = context.refresh();
  assert.equal(first.changed, false);
  assert.equal(first.current, null);
  const second = context.refresh();
  assert.equal(second.changed, false);
  assert.equal(second.current, null);
});
