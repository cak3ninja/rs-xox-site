// Web demo of the RS-XOX sequencer: three Web Audio drums, a 16-step pattern
// per track and the app's SEQ screen, which behaves like the app's own.

const $ = (selector) => document.querySelector(selector);

const STEPS = 16;
const MAX = 127; // full velocity
const DEFAULT_BPM = 128;
const BPM_RANGE = [40, 240];
const STORAGE_KEY = 'rs-xox-seq-v2';
const OLD_STORAGE_KEY = 'rs-xox-seq-v1'; // steps as lists of indexes, without velocity

// All eight pads of the app; only the ones in PLAYABLE make a sound here.
const PADS = [
  ['BD', 'KICK'], ['SD', 'SNARE'], ['LT', 'LOW TOM'], ['HT', 'HI TOM'],
  ['CP', 'CLAP'], ['RS', 'RIMSHOT'], ['CH', 'CL HAT'], ['OH', 'OP HAT'],
];
const PLAYABLE = ['BD', 'SD', 'CH'];
const TITLES = PLAYABLE.map((code) => PADS.find((pad) => pad[0] === code)[1]);
const KNOBS = PLAYABLE.map((code) => ['LEVEL', 'TONE', code === 'SD' ? 'SNAPPY' : 'DECAY']);
// The octopus's limb for each track.
const LIMBS = ['kick', 'snare', 'hat'];

const fromSteps = (list) => Array.from({ length: STEPS }, (_, i) => (list.includes(i) ? MAX : 0));

let pattern = [[0, 4, 8, 12], [4, 12], [0, 2, 4, 6, 8, 10, 12, 14, 15]].map(fromSteps);
let settings = PLAYABLE.map(() => [80, 50, 50]); // level, tone, decay (0–100)
let bpm = DEFAULT_BPM;
let selected = 0;
const soloed = PLAYABLE.map(() => false);
const muted = PLAYABLE.map(() => false);
const sounds = (track) => !muted[track] && (soloed[track] || !soloed.includes(true));

// ---- Sound ----

// rs-synth, the app's own engine, runs in an AudioWorklet (js/synth-worklet.js).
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

/** The whole beat to the engine: pattern, knobs, tempo, mute and solo. */
function sync() {
  const velocities = new Uint8Array(8 * STEPS);
  pattern.forEach((track, k) => velocities.set(track, VOICE[k] * STEPS));
  send('pattern', velocities);
  settings.forEach((knobs, k) => knobs.forEach((value, i) => send('rsxox_set_param', VOICE[k], i, value / 100)));
  send('rsxox_set_bpm', bpm);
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

// ---- LCD ----

let readout = null; // [first line, value 0–1], while a knob is turned
let editingTempo = false;
let lcdTimer;

/** Shows the tempo and the name again, now or after `delay` ms. */
function resetLcd(delay = 0) {
  clearTimeout(lcdTimer);
  const reset = () => {
    readout = null;
    editingTempo = false;
  };
  if (!delay) reset();
  else lcdTimer = setTimeout(() => { reset(); draw(); }, delay);
}

function showReadout(label, value) {
  resetLcd();
  readout = [label, value];
}

const levelBars = Array.from({ length: STEPS }, (_, i) => {
  const bar = document.createElement('i');
  bar.style.height = `${14 + (62 * i) / (STEPS - 1)}%`;
  $('.level').append(bar);
  return bar;
});

$('#tempo').onclick = () => {
  const open = !editingTempo;
  resetLcd();
  editingTempo = open;
  if (open) resetLcd(3000);
  draw();
};
for (const delta of [-5, -1, 1, 5]) {
  const button = document.createElement('button');
  button.className = 'lcd-key';
  button.textContent = delta > 0 ? `+${delta}` : delta;
  button.setAttribute('aria-label', `Tempo ${button.textContent}`);
  button.onclick = () => {
    bpm = Math.min(BPM_RANGE[1], Math.max(BPM_RANGE[0], bpm + delta));
    resetLcd(3000);
    changed();
  };
  $('.nudge').append(button);
}

// ---- Controls ----

/** How many screen pixels a dp of the machine takes. */
const scale = () => $('.window').offsetWidth / 448;

function key(parent, html, setup) {
  const button = document.createElement('button');
  button.className = 'key';
  button.innerHTML = html;
  $(parent).append(button);
  setup(button);
  return button;
}

const trackButtons = [];
PADS.forEach(([code, name]) => key('.tracks', code, (button) => {
  const track = PLAYABLE.indexOf(code);
  button.title = name;
  if (track < 0) {
    button.disabled = true;
    button.classList.add('silent');
    button.title += ' (app only)';
    return;
  }
  button.innerHTML += '<i class="led"></i>';
  trackButtons[track] = button;
  button.onclick = () => {
    selected = track;
    resetLcd();
    startAudio();
    hit(track);
    draw();
  };
}));

const knobs = [0, 1, 2].map((i) => {
  const label = document.createElement('label');
  label.className = 'dial';
  label.innerHTML = `<svg viewBox="-46 -46 92 92" width="92">
    <path d="M-28.2 30.6A41.6 41.6 0 1 1 28.2 30.6" fill="none" stroke="#141210" stroke-width="8.7" stroke-dasharray="3.45 16.15"/>
    <circle cy="4.5" r="33.5" opacity=".25"/><circle cy="2.3" r="32.8"/><circle r="32.2"/>
    <line y1="-8" y2="-27.4" stroke="#fff0dc" stroke-width="4.2" stroke-linecap="round"/>
    <radialGradient id="knob" cx=".35" cy=".35" r=".8"><stop stop-color="#3b3a38"/><stop offset="1" stop-color="#1a1918"/></radialGradient>
  </svg><span></span><input type="range" min="0" max="100">`;
  $('.dials').append(label);
  const input = label.querySelector('input');
  const turn = (value) => {
    settings[selected][i] = Math.min(100, Math.max(0, value));
    showReadout(KNOBS[selected][i], settings[selected][i] / 100);
    changed();
  };
  input.oninput = () => {
    turn(Number(input.value));
    resetLcd(1200);
  };
  // Up or right turns it up; 180dp is the whole range.
  label.onpointerdown = (down) => {
    label.setPointerCapture(down.pointerId);
    let value = settings[selected][i];
    turn(value);
    let { clientX: x, clientY: y } = down;
    label.onpointermove = (move) => {
      value = Math.min(100, Math.max(0, value + ((move.clientX - x - move.clientY + y) / scale() / 180) * 100));
      ({ clientX: x, clientY: y } = move);
      turn(value);
    };
  };
  label.onlostpointercapture = () => {
    label.onpointermove = null;
    resetLcd(1200);
  };
  return { label, input, name: label.querySelector('span') };
});

const steps = Array.from({ length: STEPS }, (_, i) => {
  const name = String(i + 1).padStart(2, '0');
  return key('.steps', `<i class="led"></i>${name}`, (button) => {
    button.setAttribute('aria-label', name);
    // Pointers are handled below; this is the keyboard.
    button.onclick = (event) => { if (!event.detail) toggleStep(i); };
  });
});

function setStep(i, velocity) {
  pattern[selected][i] = velocity;
  changed();
}

function toggleStep(i) {
  resetLcd();
  setStep(i, pattern[selected][i] ? 0 : MAX);
  if (pattern[selected][i] && !playing) {
    startAudio();
    hit(selected);
  }
}

// A tap toggles a step; a finger that moves off at once sweeps over the steps and turns them
// all on or off.
let gesture = null;

const grid = $('.steps');
grid.onpointerdown = (event) => {
  const i = steps.indexOf(event.target);
  if (i < 0 || event.button || gesture) return;
  grid.setPointerCapture(event.pointerId);
  gesture = { i, id: event.pointerId, x: event.clientX, y: event.clientY, x0: event.clientX, y0: event.clientY };
};
grid.onpointermove = (event) => {
  if (event.pointerId !== gesture?.id) return;
  const { x, y, x0, y0, i } = gesture;
  const { clientX, clientY } = event;
  if (!gesture.kind) {
    if (Math.hypot(clientX - x0, clientY - y0) < 8) return;
    if (event.pointerType === 'touch' && Math.abs(clientY - y0) > Math.abs(clientX - x0)) {
      gesture = null; // the page scrolls
      return;
    }
    gesture.kind = 'sweep';
    gesture.velocity = pattern[selected][i] ? 0 : MAX;
    resetLcd();
    setStep(i, gesture.velocity);
  }
  // Every step between the last position and this one: a fast finger skips none.
  const samples = Math.ceil(Math.hypot(clientX - x, clientY - y) / 4);
  for (let n = 1; n <= samples; n++) {
    const under = document.elementFromPoint(x + ((clientX - x) * n) / samples, y + ((clientY - y) * n) / samples);
    const step = steps.indexOf(under);
    if (step >= 0 && !pattern[selected][step] !== !gesture.velocity) setStep(step, gesture.velocity);
  }
  gesture.x = clientX;
  gesture.y = clientY;
};
grid.onpointerup = grid.onpointercancel = (event) => {
  if (event.pointerId !== gesture?.id) return;
  const { kind, i } = gesture;
  gesture = null;
  if (!kind && event.type === 'pointerup') toggleStep(i);
};
// The page scrolls from the steps, but not once a sweep is under way.
grid.addEventListener('touchmove', (event) => { if (gesture?.kind) event.preventDefault(); }, { passive: false });
grid.oncontextmenu = (event) => event.preventDefault();

/** Stores the beat a moment after the last change, as the app does, and redraws. */
let saveTimer;
function changed() {
  sync();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 500);
  draw();
}

function draw() {
  const [label, value] = readout ?? ['', 0];
  $('.info').hidden = readout;
  $('.readout').hidden = !readout;
  $('.readout').children[0].textContent = label;
  $('.readout').children[1].textContent = `${PLAYABLE[selected]} ${String(Math.round(value * 100)).padStart(3, '0')}`;
  levelBars.forEach((bar, i) => { bar.style.opacity = i < Math.round(value * STEPS) ? 1 : 0.15; });
  $('#tempo').textContent = `${bpm} BPM`;
  $('#tempo').setAttribute('aria-expanded', editingTempo);
  $('.nudge').hidden = !editingTempo;

  $('#track').textContent = `${PLAYABLE[selected]} / ${TITLES[selected]}`;
  [['#solo', soloed], ['#mute', muted]].forEach(([id, on]) => {
    $(id).setAttribute('aria-pressed', on[selected]);
    $(id).firstChild.style.setProperty('--l', on[selected] ? 1 : 0);
  });

  knobs.forEach(({ label, input, name }, i) => {
    input.value = settings[selected][i];
    name.textContent = KNOBS[selected][i];
    label.style.setProperty('--angle', `${(settings[selected][i] - 50) * 2.7}deg`);
  });

  // Stopped, a pad's LED shows that the track has steps; playing, it flashes on them (see onStep).
  trackButtons.forEach((button, i) => {
    button.setAttribute('aria-pressed', selected === i);
    button.classList.toggle('silent', !sounds(i));
    button.lastChild.style.setProperty('--l', !playing && pattern[i].some(Boolean) ? 1 : 0);
  });

  steps.forEach((button, i) => {
    const velocity = pattern[selected][i];
    button.setAttribute('aria-pressed', velocity > 0);
    button.classList.toggle('sunk', step === i);
    button.firstChild.style.setProperty('--l', velocity && 0.3 + (0.7 * velocity) / MAX);
  });
}

// ---- Transport ----

let playing = false;
let step = -1;

/** The engine reached `next` (0–15), or stopped (-1): flash the LEDs, strike, redraw. */
function onStep(next) {
  step = next;
  if (step < 0) {
    trackButtons.forEach((button) => button.lastChild.classList.remove('flash'));
  } else {
    const length = 15 / bpm; // a sixteenth note
    const hits = pattern.map((track) => track[step] > 0);
    hits.forEach((on, k) => {
      if (!on) return;
      const led = trackButtons[k].lastChild;
      led.style.setProperty('--step', `${length}s`);
      led.classList.remove('flash');
      void led.offsetWidth; // restarts the animation
      led.classList.add('flash');
    });
    strike(hits, length);
  }
  draw();
}

// ---- Octopus ----

const octopus = $('#octopus');
let octopusTimer;

/** Off, then on for 5 s after every 7–13 s of playing. */
function octopusShow(on) {
  clearTimeout(octopusTimer);
  octopus.classList.toggle('on', on);
  if (playing) octopusTimer = setTimeout(octopusShow, on ? 5000 : 7000 + Math.random() * 6000, !on);
}

/** The limbs of the tracks in `hits` strike for two thirds of the step; it nods on every beat. */
function strike(hits, length) {
  const set = (on) => {
    LIMBS.forEach((limb, k) => octopus.classList.toggle(limb, on && hits[k] && sounds(k)));
    octopus.classList.toggle('nod', on && step % 4 === 0);
    octopus.classList.toggle('one', step === 0);
  };
  set(true);
  setTimeout(set, (length * 2000) / 3, false);
}

// ---- Keys ----

function showTransport() {
  $('.screen').classList.toggle('playing', playing);
  $('#run').setAttribute('aria-pressed', playing);
  $('#run').classList.toggle('sunk', playing);
  $('#run path').setAttribute('d', playing ? 'M2 2h24v24H2z' : 'M4.2 0L28 14L4.2 28z');
  octopusShow(false);
  draw();
}

$('#run').onclick = () => {
  startAudio();
  playing = !playing;
  send(playing ? 'rsxox_play' : 'rsxox_stop');
  if (!playing) onStep(-1);
  runClock();
  showTransport();
};

/** A die with `face` pips, which are holes. */
function drawDie(face) {
  const at = (col, row) => `M${5.3 + 8.5 * col} ${8.5 + 8.5 * row}a3.2 3.2 0 1 0 6.4 0a3.2 3.2 0 1 0-6.4 0`;
  let d = 'M7.5 0h19A7.5 7.5 0 0 1 34 7.5v19a7.5 7.5 0 0 1-7.5 7.5h-19A7.5 7.5 0 0 1 0 26.5v-19A7.5 7.5 0 0 1 7.5 0';
  if (face % 2) d += at(1, 1);
  if (face >= 2) d += at(0, 0) + at(2, 2);
  if (face >= 4) d += at(2, 0) + at(0, 2);
  if (face === 6) d += at(0, 1) + at(2, 1);
  $('#dice svg').innerHTML = `<path d="${d}"/>`;
}
let face = 5;
drawDie(face);

// The app's odds of a hit (PatternDice): kicks gather on the beat, snares on 2 and 4, hats on eighths.
const CHANCES = [
  (i) => (i === 0 ? 1 : i % 4 === 0 ? 0.6 : i % 2 === 0 ? 0.2 : 0.12),
  (i) => (i % 8 === 4 ? 0.85 : 0.08),
  (i) => (i % 2 === 0 ? 0.75 : 0.25),
];
$('#dice').onclick = () => {
  pattern = CHANCES.map((chance) => steps.map((_, i) => (Math.random() < chance(i) ? MAX : 0)));
  face = 1 + ((face + Math.floor(Math.random() * 5)) % 6);
  drawDie(face);
  $('#dice svg').animate(
    [{ rotate: '0deg', scale: 1 }, { scale: 1.18 }, { rotate: '450deg', scale: 1 }],
    { duration: 600, easing: 'cubic-bezier(.3, 1.4, .5, 1)' },
  );
  resetLcd();
  changed();
};

$('#clear').onclick = () => {
  pattern[selected].fill(0);
  resetLcd();
  changed();
};
[['#solo', soloed], ['#mute', muted]].forEach(([id, on]) => {
  $(id).onclick = () => {
    on[selected] = !on[selected];
    resetLcd();
    sync();
    draw();
  };
});

// ---- Saving ----

function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ pattern, settings, bpm }));
  } catch {
    // No storage: the beat lives until the page is closed.
  }
}

function load(storageKey, isStep, toTrack) {
  const data = JSON.parse(localStorage.getItem(storageKey));
  const isTracks = (list, isTrack) => Array.isArray(list) && list.length === PLAYABLE.length && list.every(isTrack);
  const valid = data
    && isTracks(data.pattern, (track) => Array.isArray(track) && track.every(isStep))
    && isTracks(data.settings, (knob) => Array.isArray(knob) && knob.length === 3 && knob.every((v) => v >= 0 && v <= 100))
    && data.bpm >= BPM_RANGE[0] && data.bpm <= BPM_RANGE[1];
  if (!valid) return false;
  pattern = data.pattern.map(toTrack);
  ({ settings, bpm } = data);
  return true;
}

try {
  const isInt = (max) => (v) => Number.isInteger(v) && v >= 0 && v <= max;
  load(STORAGE_KEY, isInt(MAX), (track) => Array.from({ length: STEPS }, (_, i) => track[i] ?? 0))
    || load(OLD_STORAGE_KEY, isInt(STEPS - 1), fromSteps);
} catch {
  // No storage or a broken save: keep the default beat.
}

showTransport();
