import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(process.env.ARKSZEPT_INDEX || new URL("../index.ts", import.meta.url), "utf8");

function compile({ btn, host, connected = true, panelWidth = 240 } = {}) {
  const start = source.indexOf("function positionEmojiPanel(");
  assert.ok(start >= 0, "brak wspólnej funkcji pozycjonowania emoji");
  const end = source.indexOf("\n}\n", start);
  assert.ok(end > start);
  const fn = source.slice(start, end + 3)
    .replace("function positionEmojiPanel(): void", "function positionEmojiPanel()")
    .replace('const panel = ui.emojiHost.querySelector(".arkszept-emoji-panel") as HTMLElement | null;', 'const panel = ui.emojiHost.querySelector(".arkszept-emoji-panel");');
  const hostRect = host || { left: 100, top: 100, right: 500, bottom: 500, width: 400, height: 400 };
  const btnRect = btn || { left: 150, top: 400, right: 178, bottom: 428, width: 28, height: 28 };
  const calls = { render: 0 };
  const factory = new Function("deps", `
    const { hostRect, btnRect, connected, panelWidth, calls } = deps;
    const panel = { style: {}, offsetWidth: panelWidth };
    let emojiOpen = true;
    let ui = {
      emojiHost: {
        querySelector: (selector) => selector === ".arkszept-emoji-panel" ? panel : null,
        getBoundingClientRect: () => hostRect,
      },
      toolEmoji: {
        isConnected: connected,
        getBoundingClientRect: () => btnRect,
      },
    };
    const renderPicker = () => { calls.render += 1; };
    ${fn}
    return { positionEmojiPanel, panel, calls, state: () => ({ emojiOpen }) };
  `);
  return factory({ hostRect, btnRect, connected, panelWidth, calls });
}

test("UI2 emoji jest kotwiczone po doklejeniu przez jedną funkcję", () => {
  const start = source.indexOf("function renderEmojiPanel(");
  const end = source.indexOf("\n}\n", start);
  const body = source.slice(start, end);
  assert.match(body, /ui\.emojiHost\.appendChild\(panel\);\s*positionEmojiPanel\(\);/);
  assert.match(source, /scrollContent\.addEventListener\("scroll", positionEmojiPanel\)/);
});

test("UI2 emoji clampuje poziom do widocznego hosta", () => {
  const h = compile({ btn: { left: 490, top: 400, right: 518, bottom: 428, width: 28, height: 28 } });
  h.positionEmojiPanel();
  assert.equal(h.panel.style.left, "156px");
  assert.equal(h.panel.style.bottom, "104px");
  assert.equal(h.panel.style.maxHeight, "176px");
  assert.equal(h.state().emojiOpen, true);
});

test("UI2 emoji przy minimalnej wspieranej szerokości 248 px zostaje w popupie", () => {
  const h = compile({
    host: { left: 0, top: 0, right: 248, bottom: 400, width: 248, height: 400 },
    btn: { left: 230, top: 350, right: 258, bottom: 378, width: 28, height: 28 },
  });
  h.positionEmojiPanel();
  assert.equal(h.panel.style.left, "4px");
  assert.equal(h.panel.style.maxWidth, "240px");
  assert.equal(h.state().emojiOpen, true);
});

for (const [name, btn] of [
  ["powyżej", { left: 150, top: 40, right: 178, bottom: 80, width: 28, height: 28 }],
  ["poniżej", { left: 150, top: 520, right: 178, bottom: 548, width: 28, height: 28 }],
]) {
  test(`UI2 emoji zamyka się przy kotwicy ${name} widocznego obszaru`, () => {
    const h = compile({ btn });
    h.positionEmojiPanel();
    assert.equal(h.state().emojiOpen, false);
    assert.equal(h.calls.render, 1);
  });
}

test("UI2 emoji zamyka się po odłączeniu kotwicy", () => {
  const h = compile({ connected: false });
  h.positionEmojiPanel();
  assert.equal(h.state().emojiOpen, false);
  assert.equal(h.calls.render, 1);
});

test("UI2 emoji nie wystawia panelu poza sufit przy zbyt małej przestrzeni", () => {
  const h = compile({ btn: { left: 150, top: 110, right: 178, bottom: 138, width: 28, height: 28 } });
  h.positionEmojiPanel();
  assert.equal(h.state().emojiOpen, false);
  assert.equal(h.calls.render, 1);
});
