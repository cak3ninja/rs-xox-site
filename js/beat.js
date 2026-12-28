// Web demo of the RS-XOX sequencer: three of its drums, a 16-step pattern
// per track and the app's SEQ screen, which behaves like the app's own.

const $ = (selector) => document.querySelector(selector);

const STEPS = 16;
const MAX = 127; // full velocity
const DEFAULT_BPM = 128;
const BPM_RANGE = [40, 240];
const SWING_RANGE = [50, 75]; // % of a pair of 16ths the first takes
const DEFAULT_SWING = 50;
const STORAGE_KEY = 'rs-xox-seq-v2';
const OLD_STORAGE_KEY = 'rs-xox-seq-v1'; // steps as lists of indexes, without velocity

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
let swing = DEFAULT_SWING;
let selected = 0;
const soloed = PLAYABLE.map(() => false);
const muted = PLAYABLE.map(() => false);
const sounds = (track) => !muted[track] && (soloed[track] || !soloed.includes(true));

// ---- LCD ----

let readout = null; // [name, value 0–1]
let readoutTimer;
let tempoOpen = false;

function resetLcd() {
  clearTimeout(readoutTimer);
  readout = null;
  tempoOpen = false;
}

function releaseReadout() {
  clearTimeout(readoutTimer);
  readoutTimer = setTimeout(() => { readout = null; draw(); }, 1200);
}

const levelBars = Array.from({ length: STEPS }, (_, i) => {
  const bar = document.createElement('i');
  bar.style.height = `${14 + (62 * i) / (STEPS - 1)}%`;
  $('.level').append(bar);
  return bar;
});

$('#tempo').onclick = () => {
  resetLcd();
  tempoOpen = true;
  draw();
};
$('#close').onclick = () => {
  resetLcd();
  draw();
};

const clamp = (value, [min, max]) => Math.min(max, Math.max(min, value));
const nudges = {
  bpm: (delta) => { bpm = clamp(bpm + delta, BPM_RANGE); },
  swing: (delta) => { swing = clamp(swing + delta, SWING_RANGE); },
};
function nudge(what, delta) {
  nudges[what](delta);
  readout = null;
  changed();
}

// A key fires as it is let go (so scrolling changes nothing); held, it repeats ever quicker.
document.querySelectorAll('[data-bpm], [data-swing]').forEach((button) => {
  const what = 'bpm' in button.dataset ? 'bpm' : 'swing';
  const fire = () => nudge(what, Number(button.dataset[what]));
  let timer, repeated;
  const repeat = (every) => {
    repeated = true;
    fire();
    timer = setTimeout(repeat, every, Math.max(40, every * 0.85));
  };
  button.onpointerdown = (event) => {
    clearTimeout(timer);
    repeated = false;
    if (!event.button) timer = setTimeout(repeat, 400, 120);
  };
  button.onpointerup = button.onpointerleave = button.onpointercancel = () => clearTimeout(timer);
  button.oncontextmenu = (event) => event.preventDefault();
  button.onclick = (event) => { if (!event.detail || !repeated) fire(); };
});

// A swipe over a column: 1 per 8dp, up is more, from halfway between two steps.
document.querySelectorAll('[data-swipe]').forEach((column) => {
  const what = column.dataset.swipe;
  const count = (travel) => Math.sign(travel) * Math.floor(Math.abs(travel) / 8 + 0.5);
  column.onpointerdown = (down) => {
    if (down.target.closest('button')) return;
    column.setPointerCapture(down.pointerId);
    let travel = 0;
    let y = down.clientY;
    column.onpointermove = (move) => {
      const before = count(travel);
      travel += (y - move.clientY) / scale();
      y = move.clientY;
      const steps = count(travel) - before;
      if (steps) nudge(what, steps);
    };
  };
  column.onlostpointercapture = () => { column.onpointermove = null; };
});

// Presets: tempo and swing in one tap, the current one lit.
const presets = [...document.querySelectorAll('[data-preset]')].map((button) => {
  const [presetBpm, presetSwing] = button.dataset.preset.split(' ').map(Number);
  button.onclick = () => {
    bpm = presetBpm;
    swing = presetSwing;
    readout = null;
    changed();
  };
  return { button, matches: () => bpm === presetBpm && swing === presetSwing };
});

// ---- Tuner ----

// rs-synth's pitch (rsxox_tone_hz): Hz at TONE 0.5, semitones either way. CH has none.
const CLASSIC = [[45, 7], [150, 5]];
const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const midi = (track, tone) => 69 + 12 * Math.log2(CLASSIC[track][0] / 440) + CLASSIC[track][1] * (2 * tone - 1);

/** A track's pitch at `tone` (0–1): Hz, nearest note, cents off it. */
function pitch(track, tone) {
  if (!CLASSIC[track]) return;
  const m = midi(track, tone);
  const nearest = Math.round(m);
  return { hz: 440 * 2 ** ((m - 69) / 12), note: NOTES[nearest % 12] + (Math.floor(nearest / 12) - 1), cents: (m - nearest) * 100 };
}

/** TONE (0–100) catches a note within 12 cents and, holding one, keeps it within 30. */
function snap(track, value, holding) {
  const { cents } = pitch(track, value / 100) ?? {};
  return Math.abs(cents) > (holding ? 30 : 12) || cents === undefined ? value : value - cents / (2 * CLASSIC[track][1]);
}

function drawTuner({ note, cents }) {
  const off = Math.abs(Math.round(cents));
  const arrows = off === 0 ? 0 : off <= 15 ? 1 : off <= 32 ? 2 : 3;
  const [flat, name, sharp] = $('.tuner').children;
  flat.style.setProperty('--n', cents < 0 ? arrows : 0);
  sharp.style.setProperty('--n', cents > 0 ? arrows : 0);
  name.textContent = note;
  name.classList.toggle('on', off === 0);
  $('.cents i').style.setProperty('--cents', cents);
}

// ---- Controls ----

/** Screen pixels in a dp. */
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
    clearTimeout(readoutTimer);
    readout = [KNOBS[selected][i], settings[selected][i] / 100];
    changed();
  };
  input.oninput = () => {
    turn(Number(input.value));
    releaseReadout();
  };
  // 180dp is the whole range. Lifted within 200 ms and 6dp of a note it left, TONE goes back on it.
  label.onpointerdown = (down) => {
    label.setPointerCapture(down.pointerId);
    let value = settings[selected][i];
    let held = false, lastHeld = null, lastHeldAt = 0, leftAt = 0;
    const send = () => {
      const out = i === 1 ? snap(selected, value, held) : value;
      if (out !== value) {
        lastHeld = out;
        lastHeldAt = value;
      } else if (held) {
        leftAt = performance.now();
      }
      held = out !== value;
      turn(out);
    };
    send();
    let { clientX: x, clientY: y } = down;
    label.onpointermove = (move) => {
      value = clamp(value + ((move.clientX - x - move.clientY + y) / scale() / 180) * 100, [0, 100]);
      ({ clientX: x, clientY: y } = move);
      send();
    };
    label.onlostpointercapture = () => {
      label.onpointermove = null;
      if (!held && lastHeld !== null && performance.now() - leftAt < 200 && (Math.abs(value - lastHeldAt) / 100) * 180 <= 6) turn(lastHeld);
      releaseReadout();
    };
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

// A tap toggles a step, a sweep turns all it passes on or off.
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
  // A fast finger skips none.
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
// Once a sweep is under way the page does not scroll.
grid.addEventListener('touchmove', (event) => { if (gesture?.kind) event.preventDefault(); }, { passive: false });
grid.oncontextmenu = (event) => event.preventDefault();

let saveTimer;
function changed() {
  sync();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 500);
  draw();
}

function draw() {
  const [label, value] = readout ?? ['', 0];
  const tuned = label === 'TONE' && pitch(selected, value);
  $('.info').hidden = $('.loops').hidden = readout || tempoOpen;
  $('.nudge').hidden = readout || !tempoOpen;
  $('.readout').hidden = !readout;
  $('.level').hidden = tuned;
  $('.tuner').hidden = !tuned;
  if (tuned) drawTuner(tuned);
  const [name, amount] = $('.readout').firstElementChild.children;
  name.textContent = label;
  amount.textContent = `${PLAYABLE[selected]} ${tuned ? `${Math.round(tuned.hz)}HZ` : String(Math.round(value * 100)).padStart(3, '0')}`;
  levelBars.forEach((bar, i) => { bar.style.opacity = i < Math.round(value * STEPS) ? 1 : 0.15; });
  $('#tempo').textContent = `${bpm} BPM`;
  const [bpmValue, swingValue] = document.querySelectorAll('.column b');
  bpmValue.textContent = bpm;
  swingValue.textContent = `${swing}%`;
  presets.forEach(({ button, matches }) => button.classList.toggle('lit', matches()));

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
let idleTimer;

/** Stopped, it blinks and looks aside. */
function idle() {
  clearTimeout(idleTimer);
  octopus.classList.remove('shut', 'look');
  if (playing) return;
  idleTimer = setTimeout(() => {
    const aside = Math.random() < 0.25;
    octopus.classList.add(aside ? 'look' : 'shut');
    idleTimer = setTimeout(idle, aside ? 800 + Math.random() * 1000 : 140);
  }, 1500 + Math.random() * 2500);
}

/** The limbs in `hits` strike for two thirds of the step; it nods on every beat, eyes shut on the first. */
function strike(hits, length) {
  const set = (on) => {
    LIMBS.forEach((limb, k) => octopus.classList.toggle(limb, on && hits[k] && sounds(k)));
    octopus.classList.toggle('nod', on && step % 4 === 0);
    octopus.classList.toggle('shut', on && step === 0);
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
  idle();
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

// ---- Die ----

const die = $('#die');
const PIPS = ['4', '08', '048', '0268', '02468', '023568'];
let face = 4;
let roll;

/** The die on the LCD, turned but still in whole pixels. */
function drawDie(degrees) {
  // Almost square is square: no chipped corners.
  const square = Math.round(degrees / 90) * 90;
  const angle = ((Math.abs(degrees - square) < 8 ? square : degrees) * Math.PI) / 180;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const g = die.getContext('2d');
  g.clearRect(0, 0, 20, 20);
  g.fillStyle = '#17200a';
  for (let y = -9.5; y < 10; y++) {
    for (let x = -9.5; x < 10; x++) {
      const col = Math.floor(x * cos + y * sin + 7);
      const row = Math.floor(y * cos - x * sin + 7);
      const inside = (v) => v >= 0 && v < 14;
      const corner = col % 13 === 0 && row % 13 === 0;
      const pip = (v) => (v % 3 < 2 && v > 2 && v < 11 ? Math.floor(v / 3) - 1 : NaN);
      if (inside(col) && inside(row) && !corner && !PIPS[face].includes(pip(col) + 3 * pip(row))) {
        g.fillRect(x + 9.5, y + 9.5, 1, 1);
      }
    }
  }
}

function rollDie() {
  cancelAnimationFrame(roll);
  const start = performance.now();
  let faces = 0;
  const frame = () => {
    const t = (performance.now() - start) / 1000;
    die.hidden = t > 1.2;
    octopus.style.visibility = die.hidden ? '' : 'hidden';
    if (die.hidden) return;
    if (faces < 6 && t >= faces * 0.07) {
      faces++;
      face = (face + 1 + Math.floor(Math.random() * 5)) % 6;
    }
    // The app's spring.
    const spin = 1 - Math.exp(-8.16 * t) * (Math.cos(12.39 * t) + 0.659 * Math.sin(12.39 * t));
    drawDie(spin * 450);
    die.style.translate = `0 ${-3 * Math.round(4 * Math.max(0, 1 - 4 * (spin - 0.5) ** 2))}px`;
    roll = requestAnimationFrame(frame);
  };
  frame();
}

// The app's odds of a hit (PatternDice): kicks gather on the beat, snares on 2 and 4, hats on eighths.
const CHANCES = [
  (i) => (i === 0 ? 1 : i % 4 === 0 ? 0.6 : i % 2 === 0 ? 0.2 : 0.12),
  (i) => (i % 8 === 4 ? 0.85 : 0.08),
  (i) => (i % 2 === 0 ? 0.75 : 0.25),
];
$('#dice').onclick = () => {
  pattern = CHANCES.map((chance) => steps.map((_, i) => (Math.random() < chance(i) ? MAX : 0)));
  rollDie();
  resetLcd();
  changed();
};

// Space plays and stops, whatever key was clicked last (Enter presses that one). With the machine
// out of sight it scrolls the page, unless there is something to stop.
document.onkeydown = document.onkeyup = (event) => {
  if (event.key !== ' ' || event.ctrlKey || event.metaKey || event.altKey || event.target.matches('summary')) return;
  const { top, bottom } = $('.machine').getBoundingClientRect();
  if (!playing && (bottom < 0 || top > innerHeight)) return;
  event.preventDefault();
  if (event.type === 'keydown' && !event.repeat) $('#run').click();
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
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ pattern, settings, bpm, swing }));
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
  // Saved before the swing: straight.
  swing = Number.isInteger(data.swing) && data.swing >= SWING_RANGE[0] && data.swing <= SWING_RANGE[1] ? data.swing : DEFAULT_SWING;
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
