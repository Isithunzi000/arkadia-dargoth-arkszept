import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(process.env.ARKSZEPT_INDEX || new URL("../index.ts", import.meta.url), "utf8");

test("UI2 root nie jest scrollem; treść ma własny wrapper", () => {
  const rootCss = source.match(/"\.arkszept-root\{([^}]*)"/);
  assert.ok(rootCss);
  assert.doesNotMatch(rootCss[1], /overflow-y:auto/);
  assert.match(source, /\.arkszept-scroll-content/);
  assert.match(source, /root\.appendChild\(scrollContent\)/);
  assert.match(source, /root\.appendChild\(menuHost\)/);
});

test("UI2 ResizeObserver jest zapamiętany i rozłączany", () => {
  assert.match(source, /rootResizeObserver\s*=\s*new ResizeObserver/);
  assert.match(source, /rootResizeObserver[^\n]*disconnect\(\)|rootResizeObserver\?\.disconnect\(\)/);
});

function observerCallback() {
  const marker = "new ResizeObserver(() => {";
  const at = source.indexOf(marker);
  assert.ok(at >= 0);
  const bodyStart = at + marker.length;
  const bodyEnd = source.indexOf("\n        });", bodyStart);
  assert.ok(bodyEnd > bodyStart);
  return source.slice(bodyStart, bodyEnd);
}

function compileObserver(stale) {
  const calls = { layout: 0, emoji: 0, compact: [] };
  const factory = new Function("deps", `
    const { calls, stale } = deps;
    const root = {
      getBoundingClientRect: () => ({ width: 700, height: 300 }),
      classList: { toggle: (name, value) => calls.compact.push([name, value]) },
    };
    let ui = { root: stale ? {} : root };
    const applyLayout = () => { calls.layout += 1; };
    const positionEmojiPanel = () => { calls.emoji += 1; };
    return () => { ${observerCallback()} };
  `);
  return { run: factory({ calls, stale }), calls };
}

test("UI2 callback starego ResizeObservera jest no-op", () => {
  const h = compileObserver(true);
  h.run();
  assert.equal(h.calls.layout, 0);
  assert.equal(h.calls.emoji, 0);
  assert.equal(h.calls.compact.length, 0);
});

test("UI2 aktualny ResizeObserver przelicza layout i emoji", () => {
  const h = compileObserver(false);
  h.run();
  assert.equal(h.calls.layout, 1);
  assert.equal(h.calls.emoji, 1);
});

function compileAutoGrow(emojiOpen) {
  const start = source.indexOf("function autoGrowTextarea(");
  const end = source.indexOf("\n}\n", start);
  assert.ok(start >= 0 && end > start);
  const fn = source.slice(start, end + 3)
    .replace("function autoGrowTextarea(): void", "function autoGrowTextarea()");
  const calls = { emoji: 0 };
  const factory = new Function("deps", `
    const { calls, emojiOpen } = deps;
    let ui = { textarea: { style: {}, scrollHeight: 42 } };
    const positionEmojiPanel = () => { calls.emoji += 1; };
    ${fn}
    return { autoGrowTextarea };
  `);
  return { ...factory({ calls, emojiOpen }), calls };
}

test("UI2 autoGrow przelicza otwarty panel emoji", () => {
  const h = compileAutoGrow(true);
  h.autoGrowTextarea();
  assert.equal(h.calls.emoji, 1);
});

test("UI2 autoGrow bez otwartego emoji nie wykonuje pomiaru", () => {
  const h = compileAutoGrow(false);
  h.autoGrowTextarea();
  assert.equal(h.calls.emoji, 0);
});
