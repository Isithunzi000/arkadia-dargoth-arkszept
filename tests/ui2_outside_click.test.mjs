import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(process.env.ARKSZEPT_INDEX || new URL("../index.ts", import.meta.url), "utf8");

function compile(layer, kind, open = true) {
  const start = source.indexOf("function onOutsideClick(");
  assert.ok(start >= 0, "brak wspólnego handlera outside-click");
  const end = source.indexOf("\n}\n", start);
  assert.ok(end > start);
  const fn = source.slice(start, end + 3)
    .replace("function onOutsideClick(ev: MouseEvent): void", "function onOutsideClick(ev)")
    .replace("const target: any = ev.target;", "const target = ev.target;");
  const calls = { menu: 0, picker: 0, history: 0, guard: 0, zoom: 0 };
  const factory = new Function("deps", `
    const { calls, layer, kind, open } = deps;
    const target = {
      kind,
      closest(selector) {
        if (kind === "reactionInside" && selector.includes(".arkszept-react-row")) return {};
        if (kind === "deleteInside" && selector.includes(".arkszept-msg-confirm")) return {};
        if (kind === "guardInside" && selector.includes(".arkszept-inline-guard")) return {};
        return null;
      },
    };
    const contains = (...kinds) => (node) => kinds.includes(node.kind);
    let ui = {
      root: { contains: (...args) => kind !== "outside" },
      menuHost: { contains: contains("menuInside") },
      emojiHost: { contains: contains("emojiInside") },
      pickerHost: { contains: contains("pickerInside") },
      menuBtn: { contains: contains("menuAnchor") },
      bearerChip: { contains: contains("bearerAnchor") },
      toolEmoji: { contains: contains("emojiAnchor") },
      doBtn: { contains: contains("pickerAnchor") },
    };
    let menuOpen = layer === "menu";
    let bearerMenuOpen = layer === "bearer";
    let emojiOpen = layer === "emoji";
    let pickerOpen = layer === "picker";
    let reactPickerFor = layer === "reaction" ? {} : null;
    let delConfirmEntry = layer === "delete" ? {} : null;
    let pendingConfirm = layer === "confirm" ? "wipe" : null;
    let inlineGuardAction = layer === "guard" ? (() => undefined) : null;
    let iosOverlayUrl = layer === "zoom" ? "blob:zoom" : null;
    const isWindowOpen = () => open;
    const renderMenu = () => { calls.menu += 1; };
    const renderPicker = () => { calls.picker += 1; };
    const renderHistory = () => { calls.history += 1; };
    const removeInlineGuard = () => { calls.guard += 1; inlineGuardAction = null; };
    const iosCloseOverlay = () => { calls.zoom += 1; iosOverlayUrl = null; };
    ${fn}
    return { onOutsideClick, target, calls, state: () => ({
      menuOpen, bearerMenuOpen, emojiOpen, pickerOpen, reactPickerFor,
      delConfirmEntry, pendingConfirm, inlineGuardAction, iosOverlayUrl,
    }) };
  `);
  return factory({ calls, layer, kind, open });
}

function event(target) {
  return {
    target, prevented: 0, stopped: 0,
    preventDefault() { this.prevented += 1; },
    stopPropagation() { this.stopped += 1; },
  };
}

for (const [layer, flag, render] of [
  ["menu", "menuOpen", "menu"],
  ["bearer", "bearerMenuOpen", "menu"],
  ["emoji", "emojiOpen", "picker"],
  ["picker", "pickerOpen", "picker"],
  ["reaction", "reactPickerFor", "history"],
  ["delete", "delConfirmEntry", "history"],
  ["confirm", "pendingConfirm", "menu"],
]) {
  test(`UI2 outside-click zamyka ${layer} bez blokowania klika`, () => {
    const h = compile(layer, "otherControl");
    const ev = event(h.target);
    h.onOutsideClick(ev);
    assert.equal(h.state()[flag], layer === "reaction" || layer === "delete" || layer === "confirm" ? null : false);
    assert.ok(h.calls[render] > 0);
    assert.equal(ev.prevented, 0);
    assert.equal(ev.stopped, 0);
  });
}

test("UI2 outside-click zamyka tylko guard i zachowuje formularz", () => {
  const h = compile("guard", "otherControl");
  const ev = event(h.target);
  h.onOutsideClick(ev);
  assert.equal(h.state().inlineGuardAction, null);
  assert.equal(h.calls.guard, 1);
  assert.equal(ev.prevented, 0);
  assert.equal(ev.stopped, 0);
});

test("UI2 outside-click poza popup zamyka zoom", () => {
  const h = compile("zoom", "outside");
  const ev = event(h.target);
  h.onOutsideClick(ev);
  assert.equal(h.state().iosOverlayUrl, null);
  assert.equal(h.calls.zoom, 1);
  assert.equal(ev.prevented, 0);
  assert.equal(ev.stopped, 0);
});

for (const [layer, inside, flag] of [
  ["menu", "menuInside", "menuOpen"],
  ["menu", "menuAnchor", "menuOpen"],
  ["bearer", "bearerAnchor", "bearerMenuOpen"],
  ["emoji", "emojiInside", "emojiOpen"],
  ["emoji", "emojiAnchor", "emojiOpen"],
  ["picker", "pickerInside", "pickerOpen"],
  ["picker", "pickerAnchor", "pickerOpen"],
  ["reaction", "reactionInside", "reactPickerFor"],
  ["delete", "deleteInside", "delConfirmEntry"],
  ["guard", "guardInside", "inlineGuardAction"],
]) {
  test(`UI2 klik ${inside} nie zamyka ${layer}`, () => {
    const h = compile(layer, inside);
    h.onOutsideClick(event(h.target));
    if (flag === "reactPickerFor" || flag === "delConfirmEntry" || flag === "inlineGuardAction") assert.ok(h.state()[flag]);
    else assert.equal(h.state()[flag], true);
  });
}

test("UI2 zamknięty popup nie reaguje na outside-click", () => {
  const h = compile("menu", "outside", false);
  h.onOutsideClick(event(h.target));
  assert.equal(h.state().menuOpen, true);
  assert.equal(h.calls.menu, 0);
});

test("UI2 listener outside-click ma jedną rejestrację i teardown", () => {
  assert.equal(source.split('window.addEventListener("click", onOutsideClick, true)').length - 1, 1);
  assert.equal(source.split('window.removeEventListener("click", onOutsideClick, true)').length - 1, 1);
  const at = source.indexOf("function onOutsideClick(");
  const end = source.indexOf("\n}\n", at);
  const body = source.slice(at, end);
  assert.doesNotMatch(body, /preventDefault|stopPropagation/);
});
