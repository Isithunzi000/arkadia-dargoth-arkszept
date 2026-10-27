import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { compileWorklet } from "./audio_worklet_testkit.mjs";

async function source() {
  const mod = await import("../arkszept_audio_worklet.js");
  assert.equal(typeof mod.ARKSZEPT_AUDIO_WORKLET_SOURCE, "string");
  return mod.ARKSZEPT_AUDIO_WORKLET_SOURCE;
}

function running(compiled) {
  const incoming = [];
  const workletPort = {
    onmessage: null,
    postMessage(data) { incoming.push(data); },
  };
  const processor = compiled.create(workletPort);
  const flush = (id = 1) => workletPort.onmessage({ data: { type: "flush", id } });
  const pump = (values) => {
    const input = Float32Array.from(values);
    const output = new Float32Array(input.length).fill(7);
    const keep = processor.process([[input]], [[output]]);
    return { keep, output };
  };
  return { incoming, flush, pump };
}

function samples(messages) {
  return messages.filter((m) => m.type === "pcm").map((m) => new Float32Array(m.samples));
}

test("worklet: 128-probkowe bloki skladaja 4096, flush oddaje ogon i ACK jest ostatni", async () => {
  const run = running(compileWorklet(await source()));
  for (let block = 0; block < 33; block++) {
    run.pump(Array.from({ length: 128 }, (_, i) => block * 128 + i));
  }
  assert.equal(run.incoming.length, 1);
  let pcm = samples(run.incoming);
  assert.equal(pcm[0].length, 4096);
  assert.equal(pcm[0][0], 0);
  assert.equal(pcm[0][4095], 4095);
  run.flush(77);
  pcm = samples(run.incoming);
  assert.equal(pcm.length, 2);
  assert.deepEqual(Array.from(pcm[1]), [4096, 4097, 4098, 4099, 4100, 4101, 4102, 4103, 4104, 4105, 4106, 4107, 4108, 4109, 4110, 4111, 4112, 4113, 4114, 4115, 4116, 4117, 4118, 4119, 4120, 4121, 4122, 4123, 4124, 4125, 4126, 4127, 4128, 4129, 4130, 4131, 4132, 4133, 4134, 4135, 4136, 4137, 4138, 4139, 4140, 4141, 4142, 4143, 4144, 4145, 4146, 4147, 4148, 4149, 4150, 4151, 4152, 4153, 4154, 4155, 4156, 4157, 4158, 4159, 4160, 4161, 4162, 4163, 4164, 4165, 4166, 4167, 4168, 4169, 4170, 4171, 4172, 4173, 4174, 4175, 4176, 4177, 4178, 4179, 4180, 4181, 4182, 4183, 4184, 4185, 4186, 4187, 4188, 4189, 4190, 4191, 4192, 4193, 4194, 4195, 4196, 4197, 4198, 4199, 4200, 4201, 4202, 4203, 4204, 4205, 4206, 4207, 4208, 4209, 4210, 4211, 4212, 4213, 4214, 4215, 4216, 4217, 4218, 4219, 4220, 4221, 4222, 4223]);
  assert.deepEqual({ ...run.incoming.at(-1) }, { type: "flushed", id: 77 });
});

test("worklet: pelne 4096 nie wymaga dopelniania, pusty flush daje tylko ACK", async () => {
  const run = running(compileWorklet(await source()));
  run.pump(Array.from({ length: 4096 }, (_, i) => i / 4096));
  assert.equal(samples(run.incoming)[0].length, 4096);
  run.flush(3);
  assert.equal(samples(run.incoming).length, 1);
  assert.deepEqual({ ...run.incoming.at(-1) }, { type: "flushed", id: 3 });
});

test("worklet: output jest zerowy, a procesor pozostaje w grafie", async () => {
  const run = running(compileWorklet(await source()));
  const result = run.pump(Array.from({ length: 128 }, () => 0.75));
  assert.equal(result.keep, true);
  assert.ok(result.output.every((v) => v === 0));
});

test("worklet: puste i powtorzone flush nie duplikuja PCM", async () => {
  const run = running(compileWorklet(await source()));
  run.flush(1);
  run.flush(2);
  assert.equal(samples(run.incoming).length, 0);
  assert.deepEqual(run.incoming.map((m) => ({ ...m })), [{ type: "flushed", id: 1 }, { type: "flushed", id: 2 }]);
});

test("worklet: po flush nie przyjmuje spoznionego audio", async () => {
  const run = running(compileWorklet(await source()));
  run.pump(new Array(128).fill(0.25));
  run.flush(9);
  const count = run.incoming.length;
  run.pump(new Array(128).fill(0.75));
  assert.equal(run.incoming.length, count);
  assert.equal(samples(run.incoming)[0].length, 128);
});

test("produkcyjny adapter nie zawiera ScriptProcessorNode ani createScriptProcessor", async () => {
  const text = await readFile(new URL("../arkszept_audio.js", import.meta.url), "utf8");
  assert.doesNotMatch(text, /ScriptProcessorNode|createScriptProcessor/);
});
