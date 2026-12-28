// The demo's sound: rs-synth, the app's own engine, in an AudioWorklet (js/synth-worklet.js).
// Loaded before js/beat.js, whose beat (pattern, settings, bpm, swing, muted, soloed) it sends
// and whose onStep it calls; not part of the app's design, so not in the demo's weight.
// The demo's tracks are the app's voices BD, SD and CH.
const VOICE = [0, 1, 6];

// Fetched with the page, so the first click waits only for the worklet to start.
const wasm = fetch('wasm/rs_synth.wasm').then((response) => {
  if (!response.ok) throw new Error(`wasm/rs_synth.wasm: HTTP ${response.status}`);
  return response.arrayBuffer();
});
wasm.catch(() => {}); // reported when audio starts

let ctx, synth;
let silent = false; // the engine could not start: the demo runs without sound
const queue = []; // calls made before the engine runs, sent once it does

/** Sends a call to the engine: rsxox_<name>(engine, ...args). */
function send(...message) {
  if (synth) synth.port.postMessage(message);
  else if (!silent) queue.push(message);
}

/** The whole beat to the engine: pattern, knobs, tempo, shuffle, mute and solo. */
function sync() {
  const velocities = new Uint8Array(8 * STEPS);
  pattern.forEach((track, k) => velocities.set(track, VOICE[k] * STEPS));
  send('pattern', velocities);
  settings.forEach((knobs, k) => knobs.forEach((value, i) => send('rsxox_set_param', VOICE[k], i, value / 100)));
  send('rsxox_set_bpm', bpm);
  send('rsxox_set_swing', swing);
  VOICE.forEach((voice, k) => {
    send('rsxox_set_mute', voice, muted[k] ? 1 : 0);
    send('rsxox_set_solo', voice, soloed[k] ? 1 : 0);
  });
}

async function loadSynth() {
  try {
    const bytes = await wasm;
    await ctx.audioWorklet.addModule('js/synth-worklet.js');
    const node = new AudioWorkletNode(ctx, 'rs-synth', {
      numberOfInputs: 0,
      outputChannelCount: [2],
      processorOptions: { bytes, seed: (Math.random() * 2 ** 32) >>> 0 },
    });
    node.onprocessorerror = (event) => goSilent(event);
    node.port.onmessage = ({ data }) => onStep(data);
    node.connect(ctx.destination);
    synth = node;
    send('rsxox_set_live', 1); // pads sound while stopped; Stop lets hits ring out
    queue.splice(0).forEach((message) => node.port.postMessage(message)); // taps, Play, edits
    sync(); // the beat as it is now, also when it was loaded from storage
  } catch (error) {
    goSilent(error);
  }
}

/** No sound from here on; the steps keep moving on a plain timer. */
function goSilent(error) {
  console.error('rs-synth is not available, the demo is silent', error);
  silent = true;
  synth = null;
  queue.length = 0;
  runClock();
}

/** Without the engine, a timer moves the steps while playing. */
let clock;
function runClock() {
  clearTimeout(clock);
  if (!silent || !playing) return;
  onStep((step + 1) % STEPS);
  clock = setTimeout(runClock, 15000 / bpm);
}

function startAudio() {
  if (!ctx) {
    // iOS: sound like a music player, also with the ring/silent switch on (Safari 16.4+)
    if (navigator.audioSession) navigator.audioSession.type = 'playback';
    ctx = new AudioContext();
    loadSynth();
  }
  // 'suspended', or 'interrupted' on iOS after a call or an app switch
  if (ctx.state !== 'running') ctx.resume();
}

/** Plays a track now, as a pad does. */
function hit(track) {
  send('rsxox_trigger', VOICE[track], MAX);
}
