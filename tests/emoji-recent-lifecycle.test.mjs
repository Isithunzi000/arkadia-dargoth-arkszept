import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";
import { EMOJI_ALL } from "../emoji.js";

const source = readFileSync(process.env.ARKSZEPT_INDEX || new URL("../index.ts", import.meta.url), "utf8");
const valid = EMOJI_ALL.map((item) => item.ch);

function recentBody() {
  const start = source.indexOf('const LS_EMOJI_RECENT_KEY = "arkszept.emoji_recent";');
  const end = source.indexOf("\nfunction toggleEmojiPanel()", start);
  assert.ok(start >= 0 && end > start, "brak kompletnego kodu ostatnich emoji");
  return source.slice(start, end);
}

function compileRecent(initial = null) {
  const data = new Map();
  if (initial !== null) data.set("arkszept.emoji_recent", initial);
  const writes = [];
  const deps = {
    EMOJI_ALL,
    localStorage: {
      getItem(key) { return data.has(key) ? data.get(key) : null; },
    },
    checkedStorage: {
      async set(key, value) {
        data.set(key, value);
        writes.push({ key, value });
        return true;
      },
    },
  };
  const wrapped = `function __harness() {\n${recentBody()}\nreturn { loadEmojiRecent, pushEmojiRecent }; }`;
  const js = stripTypeScriptTypes(wrapped, { mode: "strip" });
  return { ...new Function("deps", `const { EMOJI_ALL, localStorage, checkedStorage } = deps;\n${js}\nreturn __harness();`)(deps), data, writes };
}

class ElementStub {
  constructor(tag) {
    this.tag = tag;
    this.children = [];
    this.attributes = new Map();
    this.className = "";
    this.textContent = "";
  }
  appendChild(child) { this.children.push(child); return child; }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  addEventListener() {}
}

function compileRender(raw) {
  const start = source.indexOf("function renderEmojiPanel(): void {");
  const end = source.indexOf("\nfunction positionEmojiPanel()", start);
  assert.ok(start >= 0 && end > start, "brak kompletnego renderu emoji");
  const host = new ElementStub("div");
  const deps = {
    EMOJI_ALL,
    EMOJI_SECTIONS: [],
    localStorage: { getItem: () => raw },
    checkedStorage: { set: async () => true },
    ui: { emojiHost: host },
    emojiOpen: true,
    emojiQuery: "",
    activeContact: () => ({}),
    document: { createElement: (tag) => new ElementStub(tag) },
    setRenderFocusKey: () => {},
    makeButton: (className, text) => {
      const element = new ElementStub("button");
      element.className = className;
      element.textContent = text;
      return element;
    },
    emojiInsert: () => {},
    positionEmojiPanel: () => {},
  };
  const body = `${recentBody()}\n${source.slice(start, end)}\nreturn { renderEmojiPanel };`;
  const wrapped = `function __harness() {\n${body}\n}`;
  const js = stripTypeScriptTypes(wrapped, { mode: "strip" });
  const harness = new Function("deps", `with (deps) { ${js}\nreturn __harness(); }`)(deps);
  return { ...harness, host };
}

test("odczyt zachowuje kolejnosc LRU, deduplikuje, filtruje palete i stosuje limit 16", () => {
  const input = [valid[0], "nie-z-palety", valid[0], ...valid.slice(1, 22), valid[1], 17, null];
  const h = compileRecent(JSON.stringify(input));
  assert.deepEqual(h.loadEmojiRecent(), valid.slice(0, 16));
});

test("uszkodzony JSON i wartosc inna niz lista daja pusta historie", () => {
  assert.deepEqual(compileRecent("{").loadEmojiRecent(), []);
  assert.deepEqual(compileRecent(JSON.stringify({ items: valid })).loadEmojiRecent(), []);
});

test("zapis LRU jest zdeduplikowany i ograniczony po kazdej operacji", async () => {
  const input = [valid[1], valid[0], valid[1], "nie-z-palety", ...valid.slice(2, 25)];
  const h = compileRecent(JSON.stringify(input));
  assert.equal(await h.pushEmojiRecent(valid[0]), true);
  assert.deepEqual(JSON.parse(h.writes.at(-1).value), valid.slice(0, 16));
  assert.equal(JSON.parse(h.writes.at(-1).value).length, 16);
});

test("identyfikator spoza palety nie trafia do persist, a stary nadmiar jest normalizowany", async () => {
  const h = compileRecent(JSON.stringify([...valid.slice(0, 25), valid[0]]));
  assert.equal(await h.pushEmojiRecent("nie-z-palety"), true);
  assert.deepEqual(JSON.parse(h.writes.at(-1).value), valid.slice(0, 16));
});

test("panel tworzy najwyzej 16 znanych i unikalnych przyciskow ostatnich emoji", () => {
  const input = [
    valid[0], "nie-z-palety", valid[0], ...valid.slice(1, 22),
    ...Array.from({ length: 5000 }, (_, index) => valid[index % valid.length]),
  ];
  const h = compileRender(JSON.stringify(input));
  h.renderEmojiPanel();
  const recent = h.host.children[0].children.find((child) => child.className === "arkszept-emoji-recent");
  assert.ok(recent, "brak sekcji ostatnich emoji");
  assert.equal(recent.children.length, 16);
  assert.deepEqual(recent.children.map((child) => child.textContent), valid.slice(0, 16));
});
