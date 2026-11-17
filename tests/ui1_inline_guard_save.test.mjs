import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(process.env.ARKSZEPT_INDEX || new URL("../index.ts", import.meta.url), "utf8");
const start = source.indexOf("function showInlineGuard(");
const end = source.indexOf("\n}\n", start);
assert.ok(start >= 0 && end > start, "brak showInlineGuard");
const showInlineGuardSource = source.slice(start, end + 3)
  .replace("function showInlineGuard(after: () => void): void", "function showInlineGuard(after)");

function compile(submit) {
  const buttons = [];
  const host = {
    querySelector: () => null,
    prepend: () => undefined,
  };
  const document = {
    createElement: () => ({
      setAttribute: () => undefined,
      appendChild: () => undefined,
    }),
  };
  const makeButton = (_className, label) => {
    const button = {
      label,
      listener: null,
      addEventListener(type, listener) {
        assert.equal(type, "click");
        this.listener = listener;
      },
    };
    buttons.push(button);
    return button;
  };
  const factory = new Function("deps", `
    const { ui, document, makeButton, submit, removeInlineGuard } = deps;
    let inlineMode = "edit";
    let inlineGuardAction = null;
    const inlineSubmit = submit;
    ${showInlineGuardSource}
    return {
      showInlineGuard,
      finishSubmit: () => { inlineMode = null; },
      state: () => ({ inlineMode, inlineGuardAction }),
    };
  `);
  return {
    buttons,
    harness: factory({
      ui: { contactInlineHost: host },
      document,
      makeButton,
      submit,
      removeInlineGuard: () => undefined,
    }),
  };
}

test("UI1 Zapisz wykonuje odlozona akcje dopiero po asynchronicznym zapisie", async () => {
  const events = [];
  const { buttons, harness } = compile(async () => {
    events.push("save-start");
    await Promise.resolve();
    events.push("save-finish");
    harness.finishSubmit();
  });
  harness.showInlineGuard(() => events.push("after"));
  const save = buttons.find((button) => button.label === "Zapisz");
  assert.ok(save?.listener);
  await save.listener();
  assert.deepEqual(events, ["save-start", "save-finish", "after"]);
});
