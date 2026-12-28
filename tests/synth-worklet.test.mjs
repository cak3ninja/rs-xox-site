// The worklet driven as the browser drives it: AudioWorkletGlobalScope is stubbed.
// Run: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const bytes = readFileSync(new URL('wasm/rs_synth.wasm', root)).buffer;

let Processor;
globalThis.sampleRate = 48000;
globalThis.AudioWorkletProcessor = class {
  constructor() {
    this.port = { posted: [], postMessage(m) { this.posted.push(m); }, onmessage: null };
  }
};
globalThis.registerProcessor = (name, cls) => {
  assert.equal(name, 'rs-synth');
  Processor = cls;
};
await import(new URL('js/synth-worklet.js', root));

const QUANTUM = 128;

function make() {
  const p = new Processor({ processorOptions: { bytes, seed: 0x1234 } });
  const send = (...msg) => p.port.onmessage({ data: msg });
  /** Renders `seconds` of stereo; returns both channels. */
  const run = (seconds) => {
    const frames = Math.round(seconds * sampleRate / QUANTUM) * QUANTUM;
    const l = new Float32Array(frames), r = new Float32Array(frames);
    for (let i = 0; i < frames; i += QUANTUM) {
      const out = [new Float32Array(QUANTUM), new Float32Array(QUANTUM)];
      assert.equal(p.process([], [out]), true);
      l.set(out[0], i);
      r.set(out[1], i);
    }
    return [l, r];
  };
  return { p, send, run };
}

const peak = (a) => a.reduce((m, v) => Math.max(m, Math.abs(v)), 0);

function kickOnBeats() {
  const v = new Uint8Array(128);
  for (const s of [0, 4, 8, 12]) v[s] = 127; // voice 0, BD
  return v;
}

test('silent before play', () => {
  const { p, run } = make();
  const [l, r] = run(10 * QUANTUM / sampleRate);
  assert.equal(peak(l), 0);
  assert.equal(peak(r), 0);
  assert.deepEqual(p.port.posted, []);
});

test('plays the pattern', () => {
  const { p, send, run } = make();
  send('pattern', kickOnBeats());
  send('rsxox_set_bpm', 120);
  send('rsxox_play');
  const [l, r] = run(2); // one bar at 120 bpm
  assert.ok(peak(l) > 0.1, `peak ${peak(l)}`);
  assert.deepEqual(l, r);
  assert.deepEqual(p.port.posted, [...Array(16).keys()]);
});

test('posts -1 on stop', () => {
  const { p, send, run } = make();
  send('pattern', kickOnBeats());
  send('rsxox_play');
  run(0.3);
  send('rsxox_stop');
  run(QUANTUM / sampleRate);
  assert.equal(p.port.posted.at(-1), -1);
  const count = p.port.posted.length;
  run(0.2);
  assert.equal(p.port.posted.length, count);
});

test('live pad', () => {
  const { send, run } = make();
  send('rsxox_set_live', 1);
  send('rsxox_trigger', 0, 127);
  const [l] = run(0.3);
  assert.ok(peak(l) > 0.05, `peak ${peak(l)}`);
});

test('swing delays the second 16th', () => {
  // Quanta until step 1 is posted, at 120 bpm (a 16th is 0.125 s).
  const until1 = (swing) => {
    const { p, send, run } = make();
    send('pattern', kickOnBeats());
    send('rsxox_set_bpm', 120);
    if (swing) send('rsxox_set_swing', swing);
    send('rsxox_play');
    let quanta = 0;
    while (!p.port.posted.includes(1)) { run(QUANTUM / sampleRate); quanta++; }
    return (quanta * QUANTUM) / sampleRate;
  };
  const straight = until1(0), swung = until1(75);
  assert.ok(Math.abs(straight - 0.125) < 0.01, `straight ${straight}`);
  assert.ok(Math.abs(swung - 0.1875) < 0.01, `swung ${swung}`); // 75% of a 0.25 s pair
});
