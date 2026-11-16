import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(new URL("../index.ts", import.meta.url), "utf8");

function compileHarness(saveResult) {
  const start = source.indexOf("function renderIosGraySetting(");
  const end = source.indexOf("\nfunction renderSettingsView(", start + 1);
  assert.ok(start >= 0 && end > start, "brak renderIosGraySetting");
  const fn = source.slice(start, end)
    .replace("function renderIosGraySetting(view: HTMLElement): void", "function renderIosGraySetting(view)");
  const statuses = [];
  const saves = [];
  let stored = false;
  const document = {
    createElement(tag) {
      return {
        tag,
        children: [],
        listeners: {},
        className: "",
        title: "",
        type: "",
        checked: false,
        disabled: false,
        appendChild(child) { this.children.push(child); },
        addEventListener(type, callback) { this.listeners[type] = callback; },
      };
    },
    createTextNode(text) { return { textContent: text }; },
  };
  const factory = new Function("deps", `
    const { document, loadIosGray, saveIosGray, setStatus } = deps;
    ${fn}
    return renderIosGraySetting;
  `);
  const render = factory({
    document,
    loadIosGray: () => stored,
    saveIosGray: async (value) => {
      saves.push(value);
      if (saveResult) stored = value;
      return saveResult;
    },
    setStatus: (text, kind) => statuses.push({ text, kind }),
  });
  const view = document.createElement("div");
  render(view);
  const label = view.children[0];
  const checkbox = label.children[0];
  return { label, checkbox, saves, statuses };
}

async function settle() {
  await new Promise((resolve) => setImmediate(resolve));
}

test("ustawienia zapisuja skale szarosci bez podgladu obrazu", async () => {
  const h = compileHarness(true);
  assert.equal(h.label.className, "popup-check");
  assert.equal(h.checkbox.checked, false);
  h.checkbox.checked = true;
  h.checkbox.listeners.change();
  await settle();
  assert.deepEqual(h.saves, [true]);
  assert.equal(h.checkbox.checked, true);
  assert.equal(h.checkbox.disabled, false);
  assert.deepEqual(h.statuses, []);
});

test("blad zapisu skali szarosci przywraca wybor i pokazuje wspolny komunikat", async () => {
  const h = compileHarness(false);
  h.checkbox.checked = true;
  h.checkbox.listeners.change();
  await settle();
  assert.deepEqual(h.saves, [true]);
  assert.equal(h.checkbox.checked, false);
  assert.equal(h.checkbox.disabled, false);
  assert.deepEqual(h.statuses, [
    { text: "Nie zapisano ustawienia skali szarości", kind: "error" },
  ]);
});

test("widok ustawien udostepnia kontrolke skali szarosci", () => {
  const start = source.indexOf("function renderSettingsView(");
  const end = source.indexOf("\nfunction openSettingsView(", start + 1);
  assert.ok(start >= 0 && end > start);
  assert.match(source.slice(start, end), /renderIosGraySetting\(view\);/);
});
