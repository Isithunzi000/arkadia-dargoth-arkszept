// Fala L1 (testy live 2026-12-13): 3a notka konsolowa [ArkSzept] u odbiorcy
// bez kontaktu, 3b Anuluj oferte takze przy skrzyzowaniu LO z incoming.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(new URL("../index.ts", import.meta.url), "utf8");

function fnBody(name) {
  const m = new RegExp("(?:async )?function " + name + "\\(").exec(source);
  if (!m) return "";
  // naglowek TS moze zawierac typ obiektowy parametru ({ type: string; ... })
  // — otwarcie ciala to pierwszy "{\n", nie pierwszy "{"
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

test("L1-3a: oferta od nieznanego nadawcy daje notke [ArkSzept] w konsoli gry (dg)", () => {
  const body = fnBody("handleControlFrame2");
  assert.notEqual(body, "", "brak handleControlFrame2");
  const i = body.indexOf("const c = sender");
  const j = body.indexOf("if (!c)");
  assert.ok(i >= 0 && j > i, "brak prologu sender/findContactCi");
  const head = body.slice(j, j + 700);
  assert.ok(head.includes('printGame("[ArkSzept] "'), "galez !c bez notki konsolowej [ArkSzept]");
  assert.ok(head.includes('frame.type === "offer"'), "notka bez bramki typu offer");
  assert.ok(head.includes("frame.pub"), "notka bez bramki pub");
  const lit = head.match(/printGame\("(\[ArkSzept\][^"]*)"/);
  assert.ok(lit, "nie udalo sie wyciagnac literalu notki");
  assert.match(lit[1], /^[\x20-\x7e]*$/, "notka zawiera znaki spoza ASCII (styl imperium_cal)");
});

test("L1-3b: Anuluj oferte dostepne takze przy skrzyzowaniu LO z incoming (dg)", () => {
  const body = fnBody("renderBanner");
  assert.notEqual(body, "", "brak renderBanner");
  const i = body.indexOf("if (m.incoming)");
  assert.ok(i >= 0, "brak galezi m.incoming");
  const branch = body.slice(i, i + 2600);
  assert.ok(branch.includes("m.pendingCount > 0"), "galez incoming bez warunku pendingCount");
  assert.ok(branch.includes("Anuluj ofertę"), "galez incoming bez przycisku Anuluj oferte");
  assert.ok(branch.includes("doCancelPairOfferClick"), "Anuluj bez procedury doCancelPairOfferClick");
});
