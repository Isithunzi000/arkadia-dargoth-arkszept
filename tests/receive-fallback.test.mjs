import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(process.env.ARKSZEPT_INDEX || new URL("../index.ts", import.meta.url), "utf8");
const OPTS = { timeout: 20000 };

function decodeSource() {
  const start = source.indexOf("async function decodeAndDispatch(");
  const end = source.indexOf("\n}\n", start);
  assert.ok(start >= 0 && end > start, "brak decodeAndDispatch");
  return source.slice(start, end + 3)
    .replace(
      "async function decodeAndDispatch(b32: string, recs: LineRecord[]): Promise<void> {",
      "async function decodeAndDispatch(b32, recs) {"
    )
    .replace("    let bytes: Uint8Array;", "    let bytes;")
    .replace("    const bearer: Bearer =", "    const bearer =")
    .replace("    let desyncContact: Contact | null = null;", "    let desyncContact = null;");
}

function candidate(name, results, options = {}) {
  const attempts = [];
  const remaining = [...results];
  return {
    name,
    attempts,
    machine: {
      state: options.state || "sparowany",
      session: {
        active: options.active !== false,
        grace: options.grace === true,
        async open(bytes) {
          attempts.push(bytes);
          const kind = remaining.length > 0 ? remaining.shift() : results[results.length - 1];
          if (kind === "ok") return { kind, inner: new Uint8Array([1]), counter: 7 };
          return { kind };
        },
      },
    },
  };
}

function harness(contacts, primary = null) {
  const opened = [];
  const dispatched = [];
  const reprinted = [];
  const desync = [];
  const control = [];
  const statuses = [];
  for (const c of contacts) {
    const original = c.machine.session.open;
    c.machine.session.open = async (bytes) => {
      opened.push(c.name);
      return original(bytes);
    };
  }
  const factory = new Function("deps", `
    const {
      syncCharacterContext, captureCharacterOperation, characterOperationCurrent,
      base32Decode, parseFrame2, findContactCi, contacts, dispatchInner,
      reprintLines, reportDesync, handleControlFrame2, setStatus,
    } = deps;
    ${decodeSource()}
    return decodeAndDispatch;
  `);
  const decode = factory({
    syncCharacterContext() {},
    captureCharacterOperation: () => ({}),
    characterOperationCurrent: () => true,
    base32Decode: () => new Uint8Array([2]),
    parseFrame2: () => ({ type: "msg" }),
    findContactCi: () => primary,
    contacts: new Map(contacts.map((c) => [c.name, c])),
    dispatchInner: (...args) => dispatched.push(args),
    reprintLines: (...args) => reprinted.push(args),
    reportDesync: (...args) => desync.push(args),
    handleControlFrame2: (...args) => control.push(args),
    setStatus: (...args) => statuses.push(args),
  });
  return {
    async run() {
      await decode("dane", [{ sender: "NadawcaTest", bearer: "szept" }]);
      return { opened, dispatched, reprinted, desync, control, statuses };
    },
  };
}

test("dup przed wlasciwa sesja nie przerywa otwarcia", OPTS, async () => {
  const wrong = candidate("KandydatA", ["dup"]);
  const right = candidate("KandydatB", ["ok"]);
  const r = await harness([wrong, right]).run();
  assert.deepEqual(r.opened, ["KandydatA", "KandydatB"]);
  assert.equal(r.dispatched.length, 1);
  assert.equal(r.dispatched[0][0], right);
  assert.equal(r.reprinted.length, 0);
  assert.equal(r.desync.length, 0);
});

test("dup kontaktu primary pozwala otworzyc inna sesje", OPTS, async () => {
  const primary = candidate("KandydatA", ["dup"]);
  const right = candidate("KandydatB", ["ok"]);
  const r = await harness([primary, right], primary).run();
  assert.deepEqual(r.opened, ["KandydatA", "KandydatB"]);
  assert.equal(r.dispatched.length, 1);
  assert.equal(r.dispatched[0][0], right);
  assert.equal(r.reprinted.length, 0);
});

test("same duplikaty koncza sie cicho dopiero po calej liscie", OPTS, async () => {
  const r = await harness([
    candidate("KandydatA", ["dup"]),
    candidate("KandydatB", ["dup"]),
  ]).run();
  assert.deepEqual(r.opened, ["KandydatA", "KandydatB"]);
  assert.equal(r.dispatched.length, 0);
  assert.equal(r.reprinted.length, 0);
  assert.equal(r.desync.length, 0);
});

test("dup przed inactive nie zaslania kolejnego kandydata", OPTS, async () => {
  const r = await harness([
    candidate("KandydatA", ["dup"]),
    candidate("KandydatB", ["inactive"]),
  ]).run();
  assert.deepEqual(r.opened, ["KandydatA", "KandydatB"]);
  assert.equal(r.dispatched.length, 0);
  assert.equal(r.reprinted.length, 0);
  assert.equal(r.desync.length, 0);
});

test("inactive pozostaje wynikiem koncowym bez dalszych prob", OPTS, async () => {
  const r = await harness([
    candidate("KandydatA", ["inactive"]),
    candidate("KandydatB", ["ok"]),
  ]).run();
  assert.deepEqual(r.opened, ["KandydatA"]);
  assert.equal(r.dispatched.length, 0);
  assert.equal(r.reprinted.length, 0);
  assert.equal(r.desync.length, 0);
});

test("zly tag wyczerpuje liste i zglasza jeden desync", OPTS, async () => {
  const r = await harness([
    candidate("KandydatA", ["badtag"]),
    candidate("KandydatB", ["badtag"]),
  ]).run();
  assert.deepEqual(r.opened, ["KandydatA", "KandydatB"]);
  assert.equal(r.dispatched.length, 0);
  assert.equal(r.reprinted.length, 1);
  assert.equal(r.desync.length, 1);
});

test("brak aktywnej sesji nie wywoluje open i zachowuje fail-open", OPTS, async () => {
  const r = await harness([
    candidate("KandydatA", ["ok"], { active: false }),
    candidate("KandydatB", ["ok"], { active: false, grace: false }),
  ]).run();
  assert.deepEqual(r.opened, []);
  assert.equal(r.reprinted.length, 1);
  assert.equal(r.desync.length, 0);
});

test("sukces ma jeden skutek i nie sprawdza dalszych kluczy", OPTS, async () => {
  const right = candidate("KandydatA", ["ok"]);
  const later = candidate("KandydatB", ["ok"]);
  const r = await harness([right, later]).run();
  assert.deepEqual(r.opened, ["KandydatA"]);
  assert.equal(r.dispatched.length, 1);
  assert.equal(r.dispatched[0][0], right);
  assert.equal(r.reprinted.length, 0);
  assert.equal(r.desync.length, 0);
});

test("dup po zlym tagu konczy cicho bez desync", OPTS, async () => {
  const r = await harness([
    candidate("KandydatA", ["badtag"]),
    candidate("KandydatB", ["dup"]),
  ]).run();
  assert.deepEqual(r.opened, ["KandydatA", "KandydatB"]);
  assert.equal(r.reprinted.length, 0);
  assert.equal(r.desync.length, 0);
});

test("dup przed zlym tagiem tez konczy cicho po calej liscie", OPTS, async () => {
  const r = await harness([
    candidate("KandydatA", ["dup"]),
    candidate("KandydatB", ["badtag"]),
  ]).run();
  assert.deepEqual(r.opened, ["KandydatA", "KandydatB"]);
  assert.equal(r.reprinted.length, 0);
  assert.equal(r.desync.length, 0);
});

test("lista 64 duplikatow jest sprawdzana raz na kandydata", OPTS, async () => {
  const contacts = Array.from({ length: 64 }, (_, i) => candidate("Kandydat" + i, ["dup"]));
  const r = await harness(contacts).run();
  assert.equal(r.opened.length, 64);
  assert.deepEqual(r.opened, contacts.map((c) => c.name));
  assert.equal(new Set(r.opened).size, 64);
  assert.equal(r.dispatched.length, 0);
  assert.equal(r.reprinted.length, 0);
  assert.equal(r.desync.length, 0);
});

test("sciezka odbioru nie zawiera komend automatycznych", OPTS, () => {
  assert.doesNotMatch(decodeSource(), /command\.send|sendConsciousCommand|sendFrameLines/);
});
