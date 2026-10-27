// Zrodlo procesora PCM osadzone w module, aby dzialalo takze po zbundlowaniu
// i zaladowaniu calego pluginu jako Blob URL.
export const ARKSZEPT_AUDIO_WORKLET_SOURCE = `
class ArkszeptPcmProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = new Float32Array(4096);
    this.filled = 0;
    this.accepting = true;
    this.port.onmessage = (event) => {
      const data = event.data || {};
      if (data.type === "flush") this.flush(data.id);
    };
  }

  emit(samples) {
    this.port.postMessage({ type: "pcm", samples: samples.buffer }, [samples.buffer]);
  }

  append(frame) {
    let offset = 0;
    while (offset < frame.length) {
      const count = Math.min(4096 - this.filled, frame.length - offset);
      this.buffer.set(frame.subarray(offset, offset + count), this.filled);
      this.filled += count;
      offset += count;
      if (this.filled === 4096) {
        this.emit(this.buffer);
        this.buffer = new Float32Array(4096);
        this.filled = 0;
      }
    }
  }

  flush(id) {
    if (this.accepting && this.filled > 0) this.emit(this.buffer.slice(0, this.filled));
    this.accepting = false;
    this.buffer = new Float32Array(4096);
    this.filled = 0;
    this.port.postMessage({ type: "flushed", id });
  }

  process(inputs, outputs) {
    for (const output of outputs) {
      for (const channel of output) channel.fill(0);
    }
    if (!this.accepting) return true;
    const input = inputs[0];
    if (input && input[0] && input[0].length > 0) this.append(input[0]);
    return true;
  }
}

registerProcessor("arkszept-pcm", ArkszeptPcmProcessor);
`;
