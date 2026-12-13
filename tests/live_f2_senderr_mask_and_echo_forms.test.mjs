// Fala L2 (testy live 2026-12-13): 5 linie odmowy serwera maskowane
// bezwarunkowo, 8 echo kontrolne korelowane po dopełniaczu LUB miejscowniku.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(new URL("../index.ts", import.meta.url), "utf8");

function fnBody(name) {
  const m = new RegExp("(?:async )?function " + name + "\\(").exec(source);
  if (!m) return "";
  const open = source.indexOf("{\n", m.index);
  if (open < 0) return "";
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    else if (source[i] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(m.index, i + 1);
    }
  }
  return "";
}

test("L2-5: brak rejestracji wysylki = status z rodzaju bledu i mask (dg)", () => {
  const body = fnBody("handleSendError");
  assert.notEqual(body, "", "brak handleSendError");
  const i = body.indexOf("if (!operation)");
  assert.ok(i >= 0, "brak galezi !operation");
  const branch = body.slice(i, i + 400);
  assert.ok(branch.includes("SEND_ERROR_MSGS[errKind]"), "galaz !operation bez statusu z rodzaju bledu");
  assert.ok(branch.includes("return null"), "galaz !operation wciaz zwraca surowa linie (pass)");
});

test("L2-8: echo kontrolne korelowane po dopełniaczu lub miejscowniku celu (dg)", () => {
  const body = fnBody("handleEcho");
  assert.notEqual(body, "", "brak handleEcho");
  const first = body.indexOf("controlEcho.matchEcho(");
  assert.ok(first >= 0, "brak pierwszego matchEcho");
  const second = body.indexOf("controlEcho.matchEcho(", first + 10);
  assert.ok(second > first, "brak drugiej proby matchEcho (dative|genitive)");
  const seg = body.slice(first, second + 500);
  const altHelper = fnBody("dativeByGenitive");
  assert.notEqual(altHelper, "", "brak pomocnika dativeByGenitive");
  assert.ok(altHelper.includes("findByGenitive"), "pomocnik nie korzysta z findByGenitive");
  assert.ok(seg.includes("dativeByGenitive"), "druga proba nie uzywa dativeByGenitive");
});
