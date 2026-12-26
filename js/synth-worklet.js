// AudioWorklet that runs rs-synth (wasm/rs_synth.wasm, the app's own engine).
//
// processorOptions: { bytes: ArrayBuffer (the .wasm file), seed: number }. Bytes rather than a
// compiled Module: not every browser can pass a Module into the worklet.
// Port in:  [name, ...args] calls rsxox_<name>(engine, ...args); ['pattern', Uint8Array(128)]
//           sets pattern 1 (velocity per voice * 16 + step).
// Port out: the step (0–15) whenever it changes, -1 once after the engine stops.

const PATTERN = 1;
const ROW = 1;
const SCRATCH_FLOATS = 1024; // rsxox_scratch() holds 4 KiB

class RsSynth extends AudioWorkletProcessor {
  constructor({ processorOptions: { bytes, seed } }) {
    super();
    const x = (this.x = new WebAssembly.Instance(new WebAssembly.Module(bytes), {}).exports);
    x.rsxox_web_configure(sampleRate, seed >>> 0);
    this.engine = x.rsxox_engine_new();
    this.base = x.rsxox_scratch();
    if (!this.engine) throw new Error(`rs-synth: ${this.takeError()}`);

    // One row that plays pattern 1 once, over and over.
    const { base } = this;
    new Uint32Array(this.memory(), base, 2).set([ROW, PATTERN]);
    new Uint8Array(this.memory(), base + 8, 1)[0] = 1;
    x.rsxox_set_chain(this.engine, base, base + 4, base + 8, 1);

    this.step = -1;
    this.port.onmessage = ({ data: [name, ...args] }) => {
      if (name === 'pattern') {
        new Uint8Array(this.memory(), this.base, 128).set(args[0]);
        x.rsxox_set_pattern(this.engine, PATTERN, this.base);
      } else {
        x[name](this.engine, ...args);
      }
    };
  }

  /** The wasm memory: fetched on every use, since growing it detaches the old buffer. */
  memory() {
    return this.x.memory.buffer;
  }

  takeError() {
    const length = this.x.rsxox_take_error(this.base, 256) && 256;
    const bytes = new Uint8Array(this.memory(), this.base, length);
    const end = bytes.indexOf(0);
    return String.fromCharCode(...bytes.subarray(0, end < 0 ? 0 : end));
  }

  process(_, [output]) {
    const { x, engine, base } = this;
    const frames = output[0].length;
    for (let at = 0; at < frames; at += SCRATCH_FLOATS) {
      const n = Math.min(SCRATCH_FLOATS, frames - at);
      x.rsxox_process(engine, base, n);
      const samples = new Float32Array(this.memory(), base, n);
      for (const channel of output) channel.set(samples, at);
    }

    const step = x.rsxox_position(engine, base, 0, 0) ? new Uint8Array(this.memory(), base, 1)[0] : -1;
    if (step !== this.step) {
      this.step = step;
      this.port.postMessage(step);
    }
    return true;
  }
}

registerProcessor('rs-synth', RsSynth);
