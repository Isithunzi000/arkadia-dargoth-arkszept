import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { resolve } from "node:path";
import test from "node:test";

const OPTS = { timeout: 20000 };
const sourcePath = process.env.ARKSZEPT_TEST_INDEX
  ? resolve(process.env.ARKSZEPT_TEST_INDEX)
  : new URL("../index.ts", import.meta.url);
const source = readFileSync(sourcePath, "utf8");

function functionSource(name, required = true) {
  const match = new RegExp("(?:async )?function " + name + "\\(").exec(source);
  if (!match && !required) return "";
  assert.ok(match, `brak funkcji ${name}`);
  const open = source.indexOf("{", match.index);
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    else if (source[i] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(match.index, i + 1);
    }
  }
  assert.fail(`niezamknieta funkcja ${name}`);
}

function compile(body, deps) {
  const wrapped = `function __harness() {\n${body}\n}\n`;
  const js = stripTypeScriptTypes(wrapped, { mode: "strip" });
  return new Function("deps", `${js}\nreturn __harness();`)(deps);
}

function imageEntry(url, overrides = {}) {
  return {
    ts: 1,
    dir: "in",
    text: "obraz",
    image: { bytes: new Uint8Array([1, 2, 3]), format: 3, url },
    ...overrides,
  };
}

function urlRegistry() {
  const calls = { created: [], revoked: [] };
  return {
    calls,
    ios: {
      createImageUrl() {
        const url = `blob:obraz-${calls.created.length + 1}`;
        calls.created.push(url);
        return url;
      },
    },
    URL: { revokeObjectURL: (url) => calls.revoked.push(url) },
  };
}

test("URL wpisu ma jedno zwolnienie, a nowa generacja dostaje nowy zasob", OPTS, () => {
  const registry = urlRegistry();
  const h = compile(`
    const { ios, URL } = deps;
    ${functionSource("imageUrlFor")}
    ${functionSource("revokeImageUrl")}
    return { imageUrlFor, revokeImageUrl };
  `, registry);
  const entry = imageEntry(undefined);
  const first = h.imageUrlFor(entry);
  assert.equal(h.imageUrlFor(entry), first, "render nie moze tworzyc kolejnego URL");
  assert.deepEqual(registry.calls.created, [first]);
  h.revokeImageUrl(entry);
  h.revokeImageUrl(entry);
  assert.deepEqual(registry.calls.revoked, [first], "powtorzone revoke jest bez skutku");
  const second = h.imageUrlFor(entry);
  assert.notEqual(second, first);
  assert.deepEqual(registry.calls.created, [first, second]);
  assert.deepEqual(registry.calls.revoked, [first], "stare revoke nie rusza nowej generacji");
  h.revokeImageUrl(entry);
  assert.deepEqual(registry.calls.revoked, [first, second]);
});

test("odbiorczy WIPE zwalnia historie, aktywny podglad i overlay", OPTS, () => {
  const oldImage = imageEntry("blob:wiadomosc");
  const contact = {
    name: "KontaktA",
    history: [oldImage],
    machine: { applyInner: () => ({ kind: "wipe" }) },
  };
  const calls = { revoked: [], aborts: 0, overlays: [], purges: [] };
  const h = compile(`
    let activeContactName = deps.activeContactName;
    const URL = deps.URL;
    const iosAbort = () => { deps.calls.aborts += 1; };
    const iosCloseOverlay = (value) => { deps.calls.overlays.push(value); };
    const vosPurgeContact = (name) => { deps.calls.purges.push(name); };
    const appendHistory = (contact, entry) => { contact.history.push(entry); };
    const formatTs = () => "12:00";
    ${functionSource("revokeImageUrl")}
    ${functionSource("releaseContactImageUrls", false)}
    ${functionSource("dispatchInner")}
    return { dispatchInner };
  `, { activeContactName: contact.name, URL: { revokeObjectURL: (url) => calls.revoked.push(url) }, calls });
  h.dispatchInner(contact, new Uint8Array(), "", 0, "szept");
  assert.deepEqual(calls.revoked, ["blob:wiadomosc"]);
  assert.equal(calls.aborts, 1, "WIPE musi uniewaznic aktywny podglad");
  assert.deepEqual(calls.overlays, [false]);
  assert.deepEqual(calls.purges, [contact.name]);
  assert.equal(contact.history.length, 1);
  assert.equal(contact.history[0].kind, "info");
});

test("WIPE nieaktywnego kontaktu nie zwalnia podgladu innej rozmowy", OPTS, () => {
  const oldImage = imageEntry("blob:tla");
  const contact = {
    name: "KontaktB",
    history: [oldImage],
    machine: { applyInner: () => ({ kind: "wipe" }) },
  };
  const calls = { revoked: [], aborts: 0, overlays: [] };
  const h = compile(`
    let activeContactName = deps.activeContactName;
    const URL = deps.URL;
    const iosAbort = () => { deps.calls.aborts += 1; };
    const iosCloseOverlay = (value) => { deps.calls.overlays.push(value); };
    const vosPurgeContact = () => undefined;
    const appendHistory = (contact, entry) => { contact.history.push(entry); };
    const formatTs = () => "12:00";
    ${functionSource("revokeImageUrl")}
    ${functionSource("releaseContactImageUrls", false)}
    ${functionSource("dispatchInner")}
    return { dispatchInner };
  `, {
    activeContactName: "KontaktA",
    URL: { revokeObjectURL: (url) => calls.revoked.push(url) },
    calls,
  });
  h.dispatchInner(contact, new Uint8Array(), "", 0, "szept");
  assert.deepEqual(calls.revoked, ["blob:tla"]);
  assert.equal(calls.aborts, 0);
  assert.deepEqual(calls.overlays, []);
});

test("lokalny WIPE zwalnia takze aktywny podglad", OPTS, () => {
  const oldImage = imageEntry("blob:lokalny");
  const contact = { name: "KontaktA", history: [oldImage], unseenCount: 1 };
  const calls = { revoked: [], aborts: 0, overlays: [], purges: [] };
  const h = compile(`
    let activeContactName = deps.activeContactName;
    const URL = deps.URL;
    const iosAbort = () => { deps.calls.aborts += 1; };
    const iosCloseOverlay = (value) => { deps.calls.overlays.push(value); };
    const vosPurgeContact = (name) => { deps.calls.purges.push(name); };
    const isWindowOpen = () => false;
    const ui = null;
    ${functionSource("revokeImageUrl")}
    ${functionSource("releaseContactImageUrls", false)}
    ${functionSource("commitWipeLocal")}
    return { commitWipeLocal };
  `, { activeContactName: contact.name, URL: { revokeObjectURL: (url) => calls.revoked.push(url) }, calls });
  h.commitWipeLocal(contact);
  assert.deepEqual(calls.revoked, ["blob:lokalny"]);
  assert.equal(calls.aborts, 1);
  assert.deepEqual(calls.overlays, [false]);
  assert.deepEqual(contact.history, []);
  assert.equal(contact.unseenCount, 0);
});

test("zdalne DELETE zwalnia tylko wpis biezacej epoki i jest idempotentne", OPTS, () => {
  const current = imageEntry("blob:aktualny", { counter: 7, sessionFp: "epoka" });
  const oldEpoch = imageEntry("blob:stara-epoka", { counter: 8, sessionFp: "inna" });
  const contact = {
    name: "KontaktA",
    history: [current, oldEpoch],
    unseenCount: 2,
    machine: { fp8: new Uint8Array(8) },
  };
  const calls = { revoked: [] };
  const h = compile(`
    const URL = deps.URL;
    const activeContactName = null;
    const ui = null;
    const fp8Hex = () => "epoka";
    const isWindowOpen = () => false;
    ${functionSource("revokeImageUrl")}
    ${functionSource("deleteIncoming")}
    return { deleteIncoming };
  `, { URL: { revokeObjectURL: (url) => calls.revoked.push(url) } });
  h.deleteIncoming(contact, [7, 8]);
  h.deleteIncoming(contact, [7, 8]);
  assert.deepEqual(calls.revoked, ["blob:aktualny"]);
  assert.equal(contact.history[0].kind, "info");
  assert.equal(contact.history[1], oldEpoch);
  assert.equal(oldEpoch.image.url, "blob:stara-epoka");
});

test("zdalne DELETE nie usuwa wlasnej wiadomosci o tym samym liczniku", OPTS, () => {
  const incoming = imageEntry("blob:przychodzacy", { counter: 7, sessionFp: "epoka" });
  const outgoing = imageEntry("blob:wychodzacy", {
    counter: 7, sessionFp: "epoka", dir: "out",
  });
  const contact = {
    name: "KontaktA",
    history: [incoming, outgoing],
    unseenCount: 2,
    machine: { fp8: new Uint8Array(8) },
  };
  const calls = { revoked: [] };
  const h = compile(`
    const URL = deps.URL;
    const activeContactName = null;
    const ui = null;
    const fp8Hex = () => "epoka";
    const isWindowOpen = () => false;
    ${functionSource("revokeImageUrl")}
    ${functionSource("deleteIncoming")}
    return { deleteIncoming };
  `, { URL: { revokeObjectURL: (url) => calls.revoked.push(url) } });
  h.deleteIncoming(contact, [7]);
  assert.equal(contact.history[0].kind, "info");
  assert.equal(contact.history[1], outgoing, "wlasny wpis odbiorcy musi zostac");
  assert.equal(outgoing.dir, "out");
  assert.deepEqual(calls.revoked, ["blob:przychodzacy"]);
});

test("lokalne usuniecie wpisu zwalnia jego URL dokladnie raz", OPTS, () => {
  const entry = imageEntry("blob:usuwany");
  const other = { ts: 2, dir: "in", text: "zostaje" };
  const contact = { history: [entry, other], unseenCount: 2 };
  const calls = { revoked: [] };
  const h = compile(`
    const URL = deps.URL;
    const isWindowOpen = () => false;
    const ui = null;
    ${functionSource("revokeImageUrl")}
    ${functionSource("removeEntry")}
    return { removeEntry };
  `, { URL: { revokeObjectURL: (url) => calls.revoked.push(url) } });
  h.removeEntry(contact, entry);
  h.removeEntry(contact, entry);
  assert.deepEqual(contact.history, [other]);
  assert.deepEqual(calls.revoked, ["blob:usuwany"]);
  assert.equal(contact.unseenCount, 1);
});

function deleteContactHarness(saved) {
  const entry = imageEntry("blob:kontakt");
  const contact = { name: "KontaktA", history: [entry] };
  const contacts = new Map([[contact.name, contact]]);
  const calls = { revoked: [], aborts: 0, overlays: [], statuses: [] };
  const h = compile(`
    let activeContactName = deps.activeContactName;
    const contacts = deps.contacts;
    const URL = deps.URL;
    const captureCharacterOperation = () => ({});
    const characterOperationCurrent = () => true;
    const saveContacts = async () => deps.saved;
    const deleteMachineSnapshot = () => true;
    const cancelInline = () => undefined;
    const switchTo = () => undefined;
    const renderEmptyState = () => undefined;
    const setStatus = (...args) => { deps.calls.statuses.push(args); };
    const iosAbort = () => { deps.calls.aborts += 1; };
    const iosCloseOverlay = (value) => { deps.calls.overlays.push(value); };
    ${functionSource("revokeImageUrl")}
    ${functionSource("releaseContactImageUrls", false)}
    ${functionSource("confirmDeleteContact")}
    return { confirmDeleteContact, contacts };
  `, {
    activeContactName: contact.name,
    contacts,
    saved,
    calls,
    URL: { revokeObjectURL: (url) => calls.revoked.push(url) },
  });
  return { ...h, contact, calls };
}

test("usuniecie kontaktu zwalnia jego obrazy i aktywny podglad", OPTS, async () => {
  const h = deleteContactHarness(true);
  await h.confirmDeleteContact();
  assert.equal(h.contacts.size, 0);
  assert.deepEqual(h.calls.revoked, ["blob:kontakt"]);
  assert.equal(h.calls.aborts, 1);
  assert.deepEqual(h.calls.overlays, [false]);
});

test("porazka zapisu kontaktu pozostawia wszystkie URL nietkniete", OPTS, async () => {
  const h = deleteContactHarness(false);
  await h.confirmDeleteContact();
  assert.equal(h.contacts.get(h.contact.name), h.contact);
  assert.deepEqual(h.calls.revoked, []);
  assert.equal(h.calls.aborts, 0);
  assert.deepEqual(h.calls.overlays, []);
});

function callArguments(callStart) {
  const open = source.indexOf("(", callStart);
  let depth = 0;
  let start = open + 1;
  const args = [];
  for (let i = open; i < source.length; i += 1) {
    const char = source[i];
    if (char === "(") depth += 1;
    else if (char === ")") {
      depth -= 1;
      if (depth === 0) {
        args.push(source.slice(start, i).trim());
        return args;
      }
    } else if (char === "," && depth === 1) {
      args.push(source.slice(start, i).trim());
      start = i + 1;
    }
  }
  assert.fail("niezamkniete wywolanie pushCapped");
}

test("kazda ewiccja historii przekazuje wspolne revoke", OPTS, () => {
  const calls = [...source.matchAll(/pushCapped\(/g)];
  assert.equal(calls.length, 6, "zmiana liczby sciezek wymaga aktualizacji macierzy");
  const missing = [];
  for (const call of calls) {
    const args = callArguments(call.index);
    if (args.length !== 4 || args[3] !== "revokeImageUrl") {
      missing.push(source.slice(0, call.index).split("\n").length);
    }
  }
  assert.deepEqual(missing, [], "kazdy pushCapped musi zwalniac najstarszy obraz");
});

test("zmiana postaci zwalnia historie wszystkich kontaktow bez duplikatow", OPTS, () => {
  const first = imageEntry("blob:pierwszy");
  const second = imageEntry("blob:drugi");
  const contacts = new Map([
    ["KontaktA", { history: [first] }],
    ["KontaktB", { history: [second] }],
  ]);
  const calls = { revoked: [], aborts: 0, overlays: 0 };
  const h = compile(`
    const contacts = deps.contacts;
    const URL = deps.URL;
    let activeContactName = "KontaktA";
    let draftContactName = null;
    let draftVersion = 0;
    let inlineMode = null;
    let inlineDirty = false;
    let inlineSubmit = null;
    let inlineGuardAction = null;
    let lastSentAt = 0;
    let lastSentRef = null;
    let busy = false;
    let mcMode = "current";
    let mcPicked = new Set();
    let mcAutoNote = null;
    let listSearch = "";
    let vosPlaying = true;
    let vosPlaybackGeneration = 0;
    let iosCooldownTimer = null;
    let vosCooldownTimer = null;
    const vosQueue = [1];
    const ui = null;
    const reassembly = { clear() {} };
    const pendingSends = new Map();
    const ambiguousPendingSends = { clear() {} };
    const controlEcho = { clear() {} };
    const noticedEchoes = { clear() {} };
    const sendErrors = { clear() {} };
    const deletingEntries = { clear() {} };
    const claimedDrafts = { clear() {} };
    const window = { clearTimeout() {} };
    const vosAbort = () => undefined;
    const iosAbort = () => { deps.calls.aborts += 1; };
    const resetTransientOverlays = () => { deps.calls.overlays += 1; };
    ${functionSource("revokeImageUrl")}
    ${functionSource("resetCharacterRuntime")}
    return { resetCharacterRuntime };
  `, {
    contacts,
    calls,
    URL: { revokeObjectURL: (url) => calls.revoked.push(url) },
  });
  h.resetCharacterRuntime();
  h.resetCharacterRuntime();
  assert.deepEqual(calls.revoked.sort(), ["blob:drugi", "blob:pierwszy"]);
  assert.equal(calls.aborts, 2, "kazde wywolanie uniewaznia biezacy podglad");
  assert.equal(calls.overlays, 2);
  assert.equal(contacts.size, 0);
});
