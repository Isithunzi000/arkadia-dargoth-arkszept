import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// Lokalny model kontekstu pozwala uruchomic rzeczywista funkcje sendFrameLines
// rowniez na bazie, na ktorej modul kontekstu jeszcze nie istnieje.
function createCharacterContext(storage, key) {
  let current = null;
  let generation = 0;
  function read() {
    try {
      const value = storage.getItem(key);
      return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
    } catch { return null; }
  }
  function refresh() {
    const name = read();
    if (current && current.name === name) return { changed: false, previous: current, current };
    const previous = current;
    generation += 1;
    current = name === null ? null : Object.freeze({ name, prefix: name + ":", generation });
    return { changed: true, previous, current };
  }
  refresh();
  return {
    capture: () => current,
    refresh,
    isCurrent(token) { return !!token && token === current && read() === token.name; },
  };
}

const source = readFileSync(process.env.ARKSZEPT_INDEX || new URL("../index.ts", import.meta.url), "utf8");
const OPTS = { timeout: 20000 };

function functionSource(name) {
  const asyncAt = source.indexOf(`async function ${name}(`);
  const syncAt = source.indexOf(`function ${name}(`);
  const start = asyncAt >= 0 ? asyncAt : syncAt;
  assert.ok(start >= 0, `brak funkcji ${name}`);
  const end = source.indexOf("\n}\n", start);
  assert.ok(end > start, `brak konca funkcji ${name}`);
  return source.slice(start, end + 3);
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function transportHarness(lines) {
  const values = new Map([["currentCharacter", "PostacA"]]);
  const characterContext = createCharacterContext({
    getItem: (key) => values.has(key) ? values.get(key) : null,
  }, "currentCharacter");
  const contact = { name: "KontaktTest", characterGeneration: 1, dative: "kontaktowi", genitive: "kontakta", bearer: "szept" };
  const contacts = new Map([[contact.name, contact]]);
  const commands = [];
  let firstGate = null;
  const apiRef = {
    command: {
      async send(command) {
        commands.push(command);
        if (firstGate && commands.length === 1) await firstGate.promise;
      },
    },
  };
  const captureCharacterOperation = (c = null) => {
    const context = characterContext.capture();
    if (!context || (c && (contacts.get(c.name) !== c || c.characterGeneration !== context.generation))) return null;
    return { context, contact: c };
  };
  const sendConsciousCommand = async (operation, command) => {
    characterContext.refresh();
    if (!operation || !characterContext.isCurrent(operation.context)) return false;
    if (operation.contact && (contacts.get(operation.contact.name) !== operation.contact || operation.contact.characterGeneration !== operation.context.generation)) return false;
    await apiRef.command.send(command, false);
    return true;
  };
  const fn = functionSource("sendFrameLines")
    .replace(/^async function sendFrameLines\([\s\S]*?\n\): Promise<[\s\S]*?> \{/, "async function sendFrameLines(c, frame, msgId, forceBearer, sentRef) {")
    .replace("    let lines: string[];", "    let lines;");
  const factory = new Function("deps", `
    const {
      apiRef, captureCharacterOperation, sendConsciousCommand,
    } = deps;
    const bearerOf = (c) => c.bearer;
    // 4.7.0-dev.1: dziennik ramek — w harnessie transportu tylko sygnatura
    const recordSentFrame = () => undefined;
    const armorPayload = () => ${JSON.stringify(lines)};
    const bearerCommandFor = (_bearer, _c, line) => "szepnij test " + line;
    const TELEPATHY_MAX_LINES = 2;
    ${fn}
    return sendFrameLines;
  `);
  return {
    sendFrameLines: factory({ apiRef, captureCharacterOperation, sendConsciousCommand }),
    contact,
    commands,
    values,
    characterContext,
    holdFirst() { firstGate = deferred(); return firstGate; },
  };
}

function contactsStorageHarness() {
  const values = new Map([["currentCharacter", "PostacA"]]);
  const characterContext = createCharacterContext({
    getItem: (key) => values.has(key) ? values.get(key) : null,
  }, "currentCharacter");
  const writes = [];
  let gate = null;
  const checkedStorage = {
    async set(key, value) {
      writes.push({ key, value });
      if (gate) await gate.promise;
      return true;
    },
  };
  const captureCharacterContext = () => characterContext.capture();
  const characterContextIsCurrent = (token) => characterContext.isCurrent(token);
  const captureCharacterOperation = () => {
    const context = captureCharacterContext();
    return context && characterContextIsCurrent(context)
      ? { context, contact: null, lifecycle: 1 }
      : null;
  };
  const characterOperationCurrent = (operation) => !!operation && characterContextIsCurrent(operation.context);
  // Na starej bazie funkcja bez argumentu czyta storage dynamicznie. Nowa
  // przekazuje token, wiec ten sam adapter obu wersji zachowuje ich kontrakt.
  const contactsKey = (token) => {
    if (token) return token.prefix + "arkszept.contacts";
    return values.get("currentCharacter") + ":arkszept.contacts";
  };
  const fn = functionSource("saveContacts")
    .replace("async function saveContacts(source: Map<string, Contact> = contacts): Promise<boolean> {", "async function saveContacts(source) {");
  const factory = new Function("deps", `
    const { checkedStorage, contactsKey, captureCharacterOperation, characterOperationCurrent } = deps;
    ${fn}
    return saveContacts;
  `);
  return {
    saveContacts: factory({ checkedStorage, contactsKey, captureCharacterOperation, characterOperationCurrent }),
    values,
    writes,
    characterContext,
    holdWrite() { gate = deferred(); return gate; },
  };
}

test("zmiana postaci przed transportem blokuje pierwsza komende", OPTS, async () => {
  const h = transportHarness(["fragment"]);
  h.values.set("currentCharacter", "PostacB");
  h.characterContext.refresh();
  const result = await h.sendFrameLines(h.contact, new Uint8Array(), "AAA");
  assert.equal(result.ok, false);
  assert.deepEqual(h.commands, []);
});

test("zmiana postaci miedzy fragmentami zatrzymuje stara kontynuacje", OPTS, async () => {
  const h = transportHarness(["jeden", "dwa", "trzy"]);
  const gate = h.holdFirst();
  const pending = h.sendFrameLines(h.contact, new Uint8Array(), "AAA");
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(h.commands.length, 1);
  h.values.set("currentCharacter", "PostacB");
  h.characterContext.refresh();
  gate.resolve();
  const result = await pending;
  assert.equal(result.ok, false);
  assert.equal(h.commands.length, 1, "drugi i trzeci fragment nie moga wyjsc po zmianie");
});

test("kontakty A nie zapisuja sie w przestrzeni B", OPTS, async () => {
  const h = contactsStorageHarness();
  const contactsA = new Map([["KontaktTest", {
    name: "KontaktTest", characterGeneration: 1, genitive: "kontakta", dative: "kontaktowi", voiceMuted: false,
  }]]);
  h.values.set("currentCharacter", "PostacB");
  const saved = await h.saveContacts(contactsA);
  assert.equal(saved, false);
  assert.deepEqual(h.writes, [], "stara lista nie moze trafic pod klucz nowej postaci");
});

test("opozniony zapis kontaktow po zmianie nie konczy sie sukcesem", OPTS, async () => {
  const h = contactsStorageHarness();
  const contactsA = new Map([["KontaktTest", {
    name: "KontaktTest", characterGeneration: 1, genitive: "kontakta", dative: "kontaktowi", voiceMuted: false,
  }]]);
  const gate = h.holdWrite();
  const pending = h.saveContacts(contactsA);
  await Promise.resolve();
  h.values.set("currentCharacter", "PostacB");
  h.characterContext.refresh();
  gate.resolve();
  assert.equal(await pending, false);
  assert.equal(h.writes.length, 1);
  assert.equal(h.writes[0].key, "PostacA:arkszept.contacts", "opozniony backend nie zmienia wybranego namespace");
});

test("prefiks postaci nie jest wyliczany ponownie przy zapisie", OPTS, () => {
  const prefix = functionSource("charPrefix");
  assert.doesNotMatch(prefix, /localStorage\.getItem/, "charPrefix ma uzywac zamknietego kontekstu");
  for (const name of ["saveContacts", "persistContactMachine", "saveTtlSec", "saveIosGray", "saveVoicePtt"]) {
    const body = functionSource(name);
    assert.match(body, /captureCharacter/, `${name}: brak migawki kontekstu`);
    assert.match(body, /characterContext|CharacterOperation|characterOperation/, `${name}: brak walidacji kontekstu`);
  }
});

test("wszystkie komendy przechodza przez swiadomy transport kontekstu", OPTS, () => {
  const direct = [...source.matchAll(/apiRef\.command\.send/g)];
  assert.equal(direct.length, 1, "dozwolony jest tylko jeden niski poziom wysylki");
  const transport = functionSource("sendConsciousCommand");
  assert.match(transport, /characterOperationCurrent/);
  assert.match(transport, /syncCharacterContext/);
  assert.match(transport, /apiRef\.command\.send/);
});

test("zmiana postaci korzysta ze wspolnego sprzatania zasobow", OPTS, () => {
  const cleanup = functionSource("resetCharacterRuntime");
  for (const fragment of [
    "reassembly.clear()", "pendingSends.clear()",
    "noticedEchoes.clear()", "vosAbort()", "iosAbort()", "vosQueue.length = 0",
    "clearTimeout(iosCooldownTimer)", "clearTimeout(vosCooldownTimer)", "revokeImageUrl",
  ]) assert.ok(cleanup.includes(fragment), `sprzatanie nie zawiera: ${fragment}`);
  // controlEcho celowo nietknięte (owner 2026-12-15): wpisy wygasają timeoutem,
  // a relogin w oknie echa ma nadal gaggować własną ramkę kontrolną —
  // po reloginie nie wolno pokazać szyfrogramu.
  assert.ok(!cleanup.includes("controlEcho.clear()"),
    "resetCharacterRuntime kasuje korelację echa kontrolnego — relogin puści szyfrogram");
  assert.doesNotMatch(cleanup, /command\.send/);
  const switching = functionSource("syncCharacterContext");
  assert.match(switching, /resetCharacterRuntime/);
  assert.match(switching, /loadContacts/);
});

test("zmiane postaci wykrywaja zdarzenia i cykliczna kontrola", OPTS, () => {
  assert.match(source, /window\.addEventListener\("storage", onCharacterStorage\)/);
  assert.match(source, /api\.events\.on\("gmcp\.char\.info", onCharacterGmcp\)/);
  assert.match(source, /window\.removeEventListener\("storage", onCharacterStorage\)/);
  assert.match(source, /apiRef\.events\.off\("gmcp\.char\.info", onCharacterGmcp\)/);
  assert.match(functionSource("sweepExpired"), /syncCharacterContext/);
});

test("stare deszyfrowanie i media nie publikuja wyniku po zmianie postaci", OPTS, () => {
  for (const name of ["decodeAndDispatch", "vosProcessAudioFile", "sendVosPreview", "iosProcessBytes", "sendIosPreview"]) {
    const body = functionSource(name) +
      (name === "sendIosPreview" ? functionSource("iosSendOperation") : "") +
      (name === "iosProcessBytes" ? functionSource("iosOperationCurrent") : "");
    assert.match(body, /captureCharacterOperation/, `${name}: brak migawki operacji`);
    assert.match(body, /characterOperationCurrent/, `${name}: brak kontroli po await`);
  }
});


function optionalFunctionSource(name, fallback) {
  return source.includes(`function ${name}(`) ? functionSource(name) : fallback;
}

function fileInputHarness() {
  const values = new Map([["currentCharacter", "PostacA"]]);
  const characterContext = createCharacterContext({
    getItem: (key) => values.has(key) ? values.get(key) : null,
  }, "currentCharacter");
  const captureCharacterOperation = () => {
    const context = characterContext.capture();
    return context ? { context, contact: null } : null;
  };
  const characterOperationCurrent = (operation) =>
    !!operation && characterContext.isCurrent(operation.context);
  const processed = [];
  const statuses = [];
  const iosProcessBytes = async (bytes) => { processed.push({ kind: "image", bytes }); };
  const vosProcessAudioFile = async (bytes, name) => { processed.push({ kind: "audio", bytes, name }); };
  const setStatus = (text, kind) => statuses.push({ text, kind });

  const readFile = optionalFunctionSource("readFileForCharacter", `
async function readFileForCharacter(file) {
  return new Uint8Array(await file.arrayBuffer());
}
`).replace(
    "async function readFileForCharacter(file: Blob): Promise<Uint8Array | null> {",
    "async function readFileForCharacter(file) {"
  ).replace(
    "async function readFileForCharacter(file: Blob, readCurrent = () => true): Promise<Uint8Array | null> {",
    "async function readFileForCharacter(file, readCurrent = () => true) {"
  );
  const iosFile = optionalFunctionSource("iosProcessPickedFile", `
async function iosProcessPickedFile(file) {
  const bytes = await readFileForCharacter(file);
  await iosProcessBytes(bytes);
}
`).replace(
    "async function iosProcessPickedFile(file: File): Promise<void> {",
    "async function iosProcessPickedFile(file) {"
  );
  const vosFile = optionalFunctionSource("vosProcessPickedFile", `
async function vosProcessPickedFile(file) {
  const bytes = await readFileForCharacter(file);
  await vosProcessAudioFile(bytes, file.name);
}
`).replace(
    "async function vosProcessPickedFile(file: File): Promise<void> {",
    "async function vosProcessPickedFile(file) {"
  );
  const iosPicked = functionSource("iosOnFilePicked").replace(
    "async function iosOnFilePicked(inp: HTMLInputElement): Promise<void> {",
    "async function iosOnFilePicked(inp) {"
  );
  const iosAbort = functionSource("iosAbort").replace(
    "function iosAbort(): void {",
    "function iosAbort() {"
  );

  const audioMarker = '    audioInput.addEventListener("change", () => {';
  const audioStart = source.indexOf(audioMarker);
  assert.ok(audioStart >= 0, "brak rzeczywistego wejscia pliku audio");
  const bodyStart = audioStart + audioMarker.length;
  const audioEnd = source.indexOf("\n    });", bodyStart);
  assert.ok(audioEnd > bodyStart, "brak konca obslugi pliku audio");
  const audioBody = source.slice(bodyStart, audioEnd);

  const factory = new Function("deps", `
    const {
      captureCharacterOperation, characterOperationCurrent,
      iosProcessBytes, vosProcessAudioFile, setStatus,
    } = deps;
    let vosGeneration = 0;
    let iosFileReadGeneration = 0;
    const iosSt = { clear() {} };
    const iosSyncMirror = () => undefined;
    const clearIosPreviewUrl = () => undefined;
    ${readFile}
    ${iosFile}
    ${vosFile}
    ${iosPicked}
    ${iosAbort}
    const audioInput = { files: [] };
    const audioChange = () => {${audioBody}
    };
    return {
      iosOnFilePicked, iosProcessPickedFile, vosProcessPickedFile, iosAbort,
      audioInput, audioChange,
    };
  `);
  const api = factory({
    captureCharacterOperation, characterOperationCurrent,
    iosProcessBytes, vosProcessAudioFile, setStatus,
  });
  return {
    values,
    characterContext,
    processed,
    statuses,
    pickImage(file) { return api.iosOnFilePicked({ files: [file] }); },
    processImage(file) { return api.iosProcessPickedFile(file); },
    processAudio(file) { return api.vosProcessPickedFile(file); },
    abortImage() { api.iosAbort(); },
    pickAudio(file) {
      api.audioInput.files = [file];
      api.audioChange();
    },
  };
}

async function assertFileReadIsInvalidated(kind) {
  const h = fileInputHarness();
  const gate = deferred();
  const file = {
    name: kind === "audio" ? "probka.ogg" : "obraz.png",
    arrayBuffer() { return gate.promise; },
  };
  const pending = kind === "audio" ? Promise.resolve(h.pickAudio(file)) : h.pickImage(file);
  await Promise.resolve();
  h.values.set("currentCharacter", "PostacB");
  h.characterContext.refresh();
  gate.resolve(new Uint8Array([1, 2, 3]).buffer);
  await pending;
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(h.processed, [], `${kind}: plik wybrany na A nie moze wejsc do przetwarzania na B`);
}

test("obraz wybrany przed zmiana postaci nie jest przetwarzany po niej", OPTS, async () => {
  await assertFileReadIsInvalidated("image");
});

test("audio wybrane przed zmiana postaci nie jest przetwarzane po niej", OPTS, async () => {
  await assertFileReadIsInvalidated("audio");
});

test("wklejanie obrazu i audio korzysta z kontrolowanego odczytu pliku", OPTS, () => {
  const pasteStart = source.indexOf('textarea.addEventListener("paste", (ev) => {');
  assert.ok(pasteStart >= 0);
  const pasteEnd = source.indexOf("\n    });", pasteStart);
  assert.ok(pasteEnd > pasteStart);
  const paste = source.slice(pasteStart, pasteEnd);
  assert.match(paste, /iosProcessPickedFile\(f\)/);
  assert.match(paste, /vosProcessPickedFile\(f\)/);
  assert.doesNotMatch(paste, /arrayBuffer\(/);
});

function fileWithRead(name, read) {
  return { name, arrayBuffer() { return read; } };
}

function resolvedFile(name, id) {
  return fileWithRead(name, Promise.resolve(new Uint8Array([id]).buffer));
}

function assertLocalReadError(h) {
  assert.deepEqual(h.processed, []);
  assert.equal(h.statuses.length, 1);
  assert.equal(h.statuses[0].kind, "error");
  assert.match(h.statuses[0].text, /Nie udało się odczytać pliku/);
}

test("5.17 odrzucony odczyt obrazu konczy sie lokalnym bledem", OPTS, async () => {
  const h = fileInputHarness();
  const read = deferred();
  const pending = h.processImage(fileWithRead("obraz.png", read.promise));
  read.reject(new Error("kontrolowany blad odczytu"));
  await pending;
  assertLocalReadError(h);
});

test("5.17 odrzucony odczyt audio konczy sie lokalnym bledem", OPTS, async () => {
  const h = fileInputHarness();
  const read = deferred();
  const pending = h.processAudio(fileWithRead("probka.ogg", read.promise));
  read.reject(new Error("kontrolowany blad odczytu"));
  await pending;
  assertLocalReadError(h);
});

test("5.17 blad starszego odczytu nie zmienia nowszego wyboru", OPTS, async () => {
  for (const kind of ["image", "audio"]) {
    const h = fileInputHarness();
    const process = kind === "image" ? h.processImage : h.processAudio;
    const read = deferred();
    const older = process(fileWithRead("starszy", read.promise));
    await process(resolvedFile("nowszy", 2));
    read.reject(new Error("kontrolowany blad odczytu"));
    await older;
    assert.deepEqual(h.statuses, [], `${kind}: stary blad nie moze nadpisac nowszego wyboru`);
    assert.equal(h.processed.length, 1);
    assert.equal(h.processed[0].kind, kind);
    assert.deepEqual([...h.processed[0].bytes], [2]);
  }
});

test("5.17 blad odczytu po zmianie postaci pozostaje bez skutkow", OPTS, async () => {
  const h = fileInputHarness();
  const read = deferred();
  const pending = h.processImage(fileWithRead("obraz.png", read.promise));
  h.values.set("currentCharacter", "PostacB");
  h.characterContext.refresh();
  read.reject(new Error("kontrolowany blad odczytu"));
  await pending;
  assert.deepEqual(h.processed, []);
  assert.deepEqual(h.statuses, []);
});

test("5.17 blad odczytu po anulowaniu pozostaje bez skutkow", OPTS, async () => {
  const h = fileInputHarness();
  const read = deferred();
  const pending = h.processImage(fileWithRead("obraz.png", read.promise));
  h.abortImage();
  read.reject(new Error("kontrolowany blad odczytu"));
  await pending;
  assert.deepEqual(h.processed, []);
  assert.deepEqual(h.statuses, []);
});

test("5.17 anulowanie uniewaznia takze pomyslny pozny odczyt", OPTS, async () => {
  const h = fileInputHarness();
  const read = deferred();
  const pending = h.processImage(fileWithRead("obraz.png", read.promise));
  h.abortImage();
  read.resolve(new Uint8Array([1]).buffer);
  await pending;
  assert.deepEqual(h.processed, []);
  assert.deepEqual(h.statuses, []);
});

test("5.17 po bledzie odczytu dziala nowy swiadomy wybor", OPTS, async () => {
  const h = fileInputHarness();
  const read = deferred();
  const failed = h.processImage(fileWithRead("obraz.png", read.promise));
  read.reject(new Error("kontrolowany blad odczytu"));
  await failed;
  assertLocalReadError(h);
  await h.processImage(resolvedFile("obraz.png", 7));
  assert.equal(h.statuses.length, 1);
  assert.equal(h.processed.length, 1);
  assert.deepEqual([...h.processed[0].bytes], [7]);
});
