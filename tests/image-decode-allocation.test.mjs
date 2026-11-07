import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { resolve } from "node:path";
import test from "node:test";

import {
  IMAGE_MAX_DIM,
  IOS_RUNG_TIMEOUT_MS,
  validateDecodedImage,
  validateImageDimensions,
  validateImageInputBytes,
  validateImageRungGeometry,
} from "../ios.js";

const OPTS = { timeout: 20000 };
const sourcePath = process.env.ARKSZEPT_TEST_INDEX
  ? resolve(process.env.ARKSZEPT_TEST_INDEX)
  : new URL("../index.ts", import.meta.url);
const source = readFileSync(sourcePath, "utf8");
const iosSource = readFileSync(new URL("../ios.js", import.meta.url), "utf8");

function functionSource(name, text = source, required = true) {
  const match = new RegExp("(?:async )?function " + name + "\\(").exec(text);
  if (!match && !required) return "";
  assert.ok(match, `brak funkcji ${name}`);
  const open = text.indexOf("{", match.index);
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === "{") depth += 1;
    else if (text[i] === "}") {
      depth -= 1;
      if (depth === 0) return text.slice(match.index, i + 1);
    }
  }
  assert.fail(`niezamknieta funkcja ${name}`);
}

function ascii(bytes, offset, text) {
  for (let i = 0; i < text.length; i += 1) bytes[offset + i] = text.charCodeAt(i);
}

function riff(bytes, chunk, chunkSize) {
  ascii(bytes, 0, "RIFF");
  new DataView(bytes.buffer).setUint32(4, bytes.length - 8, true);
  ascii(bytes, 8, "WEBP");
  ascii(bytes, 12, chunk);
  new DataView(bytes.buffer).setUint32(16, chunkSize, true);
}

function imageBytes(format, width, height) {
  if (format === "unknown") return new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
  if (format === "png") {
    const bytes = new Uint8Array(33);
    bytes.set([137, 80, 78, 71, 13, 10, 26, 10]);
    const view = new DataView(bytes.buffer);
    view.setUint32(8, 13);
    ascii(bytes, 12, "IHDR");
    view.setUint32(16, width);
    view.setUint32(20, height);
    return bytes;
  }
  if (format === "gif") {
    const bytes = new Uint8Array(10);
    ascii(bytes, 0, "GIF89a");
    const view = new DataView(bytes.buffer);
    view.setUint16(6, width, true);
    view.setUint16(8, height, true);
    return bytes;
  }
  if (format === "jpeg") {
    const bytes = new Uint8Array(32);
    const view = new DataView(bytes.buffer);
    bytes.set([0xff, 0xd8, 0xff, 0xc0]);
    view.setUint16(4, 17);
    bytes[6] = 8;
    view.setUint16(7, height);
    view.setUint16(9, width);
    bytes[11] = 1;
    return bytes;
  }
  if (format === "webp-vp8x") {
    const bytes = new Uint8Array(30);
    riff(bytes, "VP8X", 10);
    const valueW = width - 1;
    const valueH = height - 1;
    bytes[24] = valueW & 0xff;
    bytes[25] = (valueW >>> 8) & 0xff;
    bytes[26] = (valueW >>> 16) & 0xff;
    bytes[27] = valueH & 0xff;
    bytes[28] = (valueH >>> 8) & 0xff;
    bytes[29] = (valueH >>> 16) & 0xff;
    return bytes;
  }
  if (format === "webp-vp8") {
    const bytes = new Uint8Array(30);
    riff(bytes, "VP8 ", 10);
    bytes.set([0x9d, 0x01, 0x2a], 23);
    const view = new DataView(bytes.buffer);
    view.setUint16(26, width, true);
    view.setUint16(28, height, true);
    return bytes;
  }
  if (format === "webp-vp8l") {
    const bytes = new Uint8Array(25);
    riff(bytes, "VP8L", 5);
    bytes[20] = 0x2f;
    const bits = (width - 1) + (height - 1) * 16384;
    bytes[21] = bits & 0xff;
    bytes[22] = Math.floor(bits / 256) & 0xff;
    bytes[23] = Math.floor(bits / 65536) & 0xff;
    bytes[24] = Math.floor(bits / 16777216) & 0xff;
    return bytes;
  }
  throw new Error(`nieznany format testowy: ${format}`);
}

function createHarness(t) {
  const decodeCalls = [];
  const bitmaps = [];
  const canvases = [];
  const blobs = [];
  const objectUrls = [];
  const queue = [];
  let failNextRead = false;

  class FakeBlob {
    constructor(parts, options) {
      this.parts = parts;
      this.options = options;
      blobs.push(this);
    }
    bytes() {
      assert.equal(this.parts.length, 1);
      const part = this.parts[0];
      assert.ok(part instanceof ArrayBuffer);
      return new Uint8Array(part);
    }
  }
  class FakeWorker {
    terminate() {}
  }
  class FakeImageData {
    constructor(data, width, height) { this.data = data; this.width = width; this.height = height; }
  }
  const document = {
    createElement(name) {
      assert.equal(name, "canvas");
      const canvas = { width: 0, height: 0, draws: [], reads: [] };
      const context = {
        drawImage(...args) { canvas.draws.push(args); },
        getImageData(_x, _y, width, height) {
          canvas.reads.push({ width, height });
          if (failNextRead) {
            failNextRead = false;
            throw new Error("kontrolowany blad canvas");
          }
          return {
            data: new Uint8ClampedArray(width * height * 4).fill(11),
            width,
            height,
          };
        },
        putImageData() {},
      };
      canvas.getContext = (kind) => kind === "2d" ? context : null;
      canvases.push(canvas);
      return canvas;
    },
  };
  const createImageBitmap = async (_blob, options) => {
    const step = queue.shift();
    assert.ok(step, "brak przygotowanego wyniku createImageBitmap");
    decodeCalls.push({ options, step });
    if (step.rejectOptions && options !== undefined) {
      throw new TypeError("opcje resize nie sa obslugiwane");
    }
    if (step.error) throw step.error;
    let width = step.width;
    let height = step.height;
    if (options !== undefined && !step.ignoreResize) {
      width = options.resizeWidth ?? width;
      height = options.resizeHeight ?? height;
    }
    const bitmap = {
      width,
      height,
      closeCalls: 0,
      close() { this.closeCalls += 1; },
    };
    bitmaps.push(bitmap);
    return bitmap;
  };

  const dispatch = source.match(/const WORKER_DISPATCH = `([\s\S]*?)`;/);
  assert.ok(dispatch, "brak WORKER_DISPATCH");
  const adapterSource = functionSource("createWebIosAdapter")
    .replace('await import("./avif_enc.js")', "await deps.loadAvifModule()")
    .replace('new URL("./avif_enc.js", import.meta.url)', '"https://test.local/avif_enc.js"');
  const body = `
    function __createAdapter() {
      const {
        Worker, fetch, URL, document, ImageData, createImageBitmap,
        setTimeout, clearTimeout, validateImageRungGeometry,
        validateImageInputBytes, validateImageDimensions, validateDecodedImage,
        IOS_RUNG_TIMEOUT_MS,
      } = deps;
      const Blob = deps.Blob;
      const atob = globalThis.atob;
      const AVIF_WASM_B64 = "AQID";
      const IMAGE_FORMAT_AVIF = 3;
      const IMAGE_FORMAT_WEBP = 0;
      const IMAGE_MAX_DIM = ${IMAGE_MAX_DIM};
      const WORKER_DISPATCH = deps.WORKER_DISPATCH;
      ${functionSource("wasmFromB64")}
      ${functionSource("exactArrayBuffer", source, false)}
      ${functionSource("iosLimitError", iosSource)}
      ${functionSource("withIosTimeout", iosSource)}
      ${functionSource("readImageMetadata", iosSource, false)}
      ${adapterSource}
      return createWebIosAdapter();
    }
  `;
  const js = stripTypeScriptTypes(body, { mode: "strip" });
  const adapter = new Function("deps", `${js}\nreturn __createAdapter();`)({
    Blob: FakeBlob,
    Worker: FakeWorker,
    fetch: async () => { throw new Error("fetch nieuzywany"); },
    URL: {
      createObjectURL(blob) { objectUrls.push(blob); return `blob:test-${objectUrls.length}`; },
      revokeObjectURL() {},
    },
    document,
    ImageData: FakeImageData,
    createImageBitmap,
    setTimeout,
    clearTimeout,
    validateImageRungGeometry,
    validateImageInputBytes,
    validateImageDimensions,
    validateDecodedImage,
    IOS_RUNG_TIMEOUT_MS,
    WORKER_DISPATCH: dispatch[1],
    loadAvifModule: async () => { throw new Error("AVIF nieuzywany"); },
  });
  t.after(() => adapter.close());
  return {
    adapter, decodeCalls, bitmaps, canvases, blobs, objectUrls, queue,
    failNextCanvasRead() { failNextRead = true; },
    prepare(step) { queue.push(step); },
    decode(bytes) { return adapter.decodeImage(bytes); },
  };
}

test("5.15 metadane wszystkich obslugiwanych naglowkow odrzucaja przekroczenie przed dekoderem", OPTS, async (t) => {
  const cases = [
    ["png", 16385, 1, "IOS_DIMENSIONS_TOO_LARGE"],
    ["jpeg", 16385, 1, "IOS_DIMENSIONS_TOO_LARGE"],
    ["gif", 65535, 65535, "IOS_DIMENSIONS_TOO_LARGE"],
    ["webp-vp8x", 16385, 1, "IOS_DIMENSIONS_TOO_LARGE"],
    ["webp-vp8", 4097, 4097, "IOS_PIXELS_TOO_LARGE"],
    ["webp-vp8l", 4097, 4097, "IOS_PIXELS_TOO_LARGE"],
  ];
  for (const [format, width, height, code] of cases) {
    await t.test(`${format}: ${width}x${height}`, async (t) => {
      const h = createHarness(t);
      h.prepare({ width, height });
      await assert.rejects(h.decode(imageBytes(format, width, height)),
        (error) => error && error.code === code);
      assert.equal(h.decodeCalls.length, 0, "dekoder nie moze zostac wywolany");
      assert.equal(h.canvases.length, 0, "canvas nie moze zostac zaalokowany");
    });
  }
});

test("5.15 limit pikseli PNG jest sprawdzany przed dekoderem i canvas", OPTS, async (t) => {
  const h = createHarness(t);
  h.prepare({ width: 4097, height: 4097 });
  await assert.rejects(h.decode(imageBytes("png", 4097, 4097)),
    (error) => error && error.code === "IOS_PIXELS_TOO_LARGE");
  assert.equal(h.decodeCalls.length, 0);
  assert.equal(h.canvases.length, 0);
});

test("5.15 preferowany resize ogranicza panoramiczny obraz przed canvas", OPTS, async (t) => {
  const h = createHarness(t);
  h.prepare({ width: 12000, height: 100 });
  const decoded = await h.decode(imageBytes("png", 12000, 100));
  assert.deepEqual({ width: decoded.width, height: decoded.height }, { width: 1024, height: 9 });
  assert.equal(decoded.rgba.length, 1024 * 9 * 4);
  assert.equal(h.decodeCalls.length, 1);
  assert.deepEqual(h.decodeCalls[0].options, {
    resizeWidth: 1024,
    resizeHeight: 9,
    resizeQuality: "high",
  });
  assert.equal(h.canvases.length, 1);
  assert.deepEqual(h.canvases[0].reads, [{ width: 1024, height: 9 }]);
  assert.equal(h.bitmaps[0].closeCalls, 1);
});

test("5.15 preferowany resize zachowuje proporcje wysokiego obrazu", OPTS, async (t) => {
  const h = createHarness(t);
  h.prepare({ width: 100, height: 16000 });
  const decoded = await h.decode(imageBytes("jpeg", 100, 16000));
  assert.deepEqual({ width: decoded.width, height: decoded.height }, { width: 6, height: 1024 });
  assert.deepEqual(h.decodeCalls[0].options, {
    resizeWidth: 6,
    resizeHeight: 1024,
    resizeQuality: "high",
  });
  assert.deepEqual(h.canvases[0].reads, [{ width: 6, height: 1024 }]);
});

test("5.15 zignorowane opcje resize uzywaja kontrolowanego canvas docelowego", OPTS, async (t) => {
  const h = createHarness(t);
  h.prepare({ width: 4096, height: 256, ignoreResize: true });
  const decoded = await h.decode(imageBytes("webp-vp8x", 4096, 256));
  assert.deepEqual({ width: decoded.width, height: decoded.height }, { width: 1024, height: 64 });
  assert.equal(h.decodeCalls.length, 1);
  assert.ok(h.decodeCalls[0].options, "najpierw nastepuje proba resize dekodera");
  assert.deepEqual(h.canvases[0].reads, [{ width: 1024, height: 64 }]);
  assert.deepEqual(h.canvases[0].draws[0].slice(1), [0, 0, 1024, 64]);
  assert.equal(h.bitmaps[0].closeCalls, 1);
});

test("5.15 odrzucone opcje resize maja jeden kontrolowany fallback", OPTS, async (t) => {
  const h = createHarness(t);
  h.prepare({ width: 2048, height: 128, rejectOptions: true });
  h.prepare({ width: 2048, height: 128 });
  const decoded = await h.decode(imageBytes("gif", 2048, 128));
  assert.deepEqual({ width: decoded.width, height: decoded.height }, { width: 1024, height: 64 });
  assert.equal(h.decodeCalls.length, 2);
  assert.ok(h.decodeCalls[0].options);
  assert.equal(h.decodeCalls[1].options, undefined);
  assert.deepEqual(h.canvases[0].reads, [{ width: 1024, height: 64 }]);
  assert.equal(h.bitmaps.length, 1);
  assert.equal(h.bitmaps[0].closeCalls, 1);
});

test("5.15 nieznane metadane maja fallback z limitem po dekodzie", OPTS, async (t) => {
  const h = createHarness(t);
  h.prepare({ width: 2048, height: 128 });
  const decoded = await h.decode(imageBytes("unknown", 2048, 128));
  assert.deepEqual({ width: decoded.width, height: decoded.height }, { width: 1024, height: 64 });
  assert.equal(h.decodeCalls[0].options, undefined);
  assert.deepEqual(h.canvases[0].reads, [{ width: 1024, height: 64 }]);
  assert.equal(h.bitmaps[0].closeCalls, 1);
});

test("5.15 maly obraz zachowuje wymiary i nie uzywa resize", OPTS, async (t) => {
  const h = createHarness(t);
  h.prepare({ width: 96, height: 72 });
  const decoded = await h.decode(imageBytes("jpeg", 96, 72));
  assert.deepEqual({ width: decoded.width, height: decoded.height }, { width: 96, height: 72 });
  assert.equal(h.decodeCalls[0].options, undefined);
  assert.deepEqual(h.canvases[0].reads, [{ width: 96, height: 72 }]);
  assert.equal(h.bitmaps[0].closeCalls, 1);
});

test("5.15 blad canvas zwalnia bitmape i nie blokuje kolejnej swiadomej proby", OPTS, async (t) => {
  const h = createHarness(t);
  h.prepare({ width: 32, height: 16 });
  h.failNextCanvasRead();
  await assert.rejects(h.decode(imageBytes("png", 32, 16)), /kontrolowany blad canvas/);
  assert.equal(h.bitmaps[0].closeCalls, 1);

  h.prepare({ width: 24, height: 12 });
  const decoded = await h.decode(imageBytes("png", 24, 12));
  assert.deepEqual({ width: decoded.width, height: decoded.height }, { width: 24, height: 12 });
  assert.equal(h.bitmaps.length, 2);
  assert.equal(h.bitmaps[1].closeCalls, 1);
});

test("5.15 nieznany format z blednymi wymiarami jest odrzucany przed canvas", OPTS, async (t) => {
  const h = createHarness(t);
  h.prepare({ width: 16385, height: 1 });
  await assert.rejects(h.decode(imageBytes("unknown", 16385, 1)),
    (error) => error && error.code === "IOS_DIMENSIONS_TOO_LARGE");
  assert.equal(h.decodeCalls.length, 1);
  assert.equal(h.canvases.length, 0);
  assert.equal(h.bitmaps[0].closeCalls, 1);
});

test("5.16 decodeImage tworzy Blob wylacznie z zakresu subarray", OPTS, async (t) => {
  const h = createHarness(t);
  const png = imageBytes("png", 2, 1);
  const wrapped = new Uint8Array(png.length + 11).fill(0x5a);
  wrapped.set(png, 5);
  const view = wrapped.subarray(5, 5 + png.length);
  h.prepare({ width: 2, height: 1 });
  const decoded = await h.decode(view);
  assert.equal(decoded.width, 2);
  assert.equal(decoded.height, 1);
  assert.equal(h.blobs.length, 1);
  assert.deepEqual([...h.blobs[0].bytes()], [...png]);
});

test("5.16 createImageUrl tworzy Blob wylacznie z zakresu subarray", OPTS, async (t) => {
  const h = createHarness(t);
  const payload = new Uint8Array([10, 20, 30, 40]);
  const wrapped = new Uint8Array([99, 98, 97, ...payload, 89, 88]);
  const view = wrapped.subarray(3, 3 + payload.length);
  assert.equal(h.adapter.createImageUrl(view, 0), "blob:test-1");
  assert.equal(h.adapter.createImageUrl(view, 3), "blob:test-2");
  assert.equal(h.objectUrls.length, 2);
  assert.deepEqual([...h.objectUrls[0].bytes()], [...payload]);
  assert.deepEqual([...h.objectUrls[1].bytes()], [...payload]);
  assert.deepEqual(h.objectUrls[0].options, { type: "image/webp" });
  assert.deepEqual(h.objectUrls[1].options, { type: "image/avif" });
});

test("5.16 pelny widok zachowuje identyczna zawartosc Blob", OPTS, async (t) => {
  const h = createHarness(t);
  const png = imageBytes("png", 2, 1);
  h.prepare({ width: 2, height: 1 });
  await h.decode(png);
  assert.deepEqual([...h.blobs[0].bytes()], [...png]);
});
