// Web demo of the RS-XOX sequencer: three Web Audio drums, a 16-step
// pattern per track and the controls drawn over the app screenshot.

const $ = (selector) => document.querySelector(selector);

const STEPS = 16;
const DEFAULT_BPM = 128;
const STORAGE_KEY = 'rs-xox-seq-v1';

// All eight pads of the app; only the ones in PLAYABLE make a sound here.
const PADS = [
  ['BD', 'Kick'], ['SD', 'Snare'], ['LT', 'Low tom'], ['HT', 'High tom'],
  ['CP', 'Clap'], ['RS', 'Rimshot'], ['CH', 'Closed hi-hat'], ['OH', 'Open hi-hat'],
];
const PLAYABLE = ['BD', 'SD', 'CH'];
// The screenshot already shows "BD / KICK" on the LCD.
const TRACK_LABELS = ['', 'SD / SNARE', 'CH / CL HAT'];
// Share of the step meter each track fills when it hits.
const METER_WEIGHTS = [47, 36, 20];
// Chance of a hit per step for Randomize.
const DENSITY = [0.24, 0.13, 0.55];

let pattern = [[0, 4, 8, 12], [4, 12], [0, 2, 4, 6, 8, 10, 12, 14, 15]];
let settings = PLAYABLE.map(() => [80, 50, 50]); // level, tone, decay (0–100)
let bpm = DEFAULT_BPM;
let selected = 0;
let solo = -1;
const muted = PLAYABLE.map(() => false);

// ---- Sound ----

let ctx, noise;

function startAudio() {
  if (!ctx) {
    ctx = new AudioContext();
    noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = 2 * Math.random() - 1;
  }
  if (ctx.state === 'suspended') ctx.resume();
}

function hit(track, time) {
  if (muted[track] || (solo >= 0 && solo !== track)) return;
  const [level, tone, decay] = settings[track];
  const pitch = 2 ** ((tone - 50) / 70);

  // A pitch-swept sine when `end` is set, otherwise filtered noise.
  function voice(freq, end, volume, duration) {
    volume *= level / 80;
    if (!volume) return;
    duration *= 0.3 + decay * 0.014;
    freq *= pitch;
    end *= pitch;

    const gain = ctx.createGain();
    let source;
    if (end) {
      source = ctx.createOscillator();
      source.frequency.setValueAtTime(freq, time);
      source.frequency.exponentialRampToValueAtTime(end, time + duration * 0.35);
      source.connect(gain);
    } else {
      source = ctx.createBufferSource();
      source.buffer = noise;
      const filter = ctx.createBiquadFilter();
      filter.type = track === 2 ? 'highpass' : 'bandpass';
      filter.frequency.value = freq;
      source.connect(filter).connect(gain);
    }
    gain.gain.setValueAtTime(volume, time);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + duration);
    gain.connect(ctx.destination);
    source.start(time);
    source.stop(time + duration);
  }

  if (track === 0) voice(155, 47, 0.7, 0.48);
  if (track === 1) {
    voice(220, 145, 0.26, 0.18);
    voice(2200, 0, 0.42, 0.23);
  }
  if (track === 2) voice(7600, 0, 0.21, 0.09);
}

// ---- Controls ----

function buttons(selector, count, setup) {
  return Array.from({ length: count }, (_, i) => {
    const button = document.createElement('button');
    $(selector).append(button);
    setup(button, i);
    return button;
  });
}

const trackButtons = [];
buttons('.tracks', PADS.length, (button, i) => {
  const [code, name] = PADS[i];
  const track = PLAYABLE.indexOf(code);
  button.setAttribute('aria-label', code);
  button.title = name;
  if (track < 0) {
    button.disabled = true;
    button.title += ' (app only)';
    return;
  }
  trackButtons[track] = button;
  button.onclick = () => {
    selected = track;
    startAudio();
    hit(track, ctx.currentTime);
    draw();
  };
});

const knobs = ['Level', 'Tone', 'Decay'].map((name, i) => {
  const label = document.createElement('label');
  label.className = 'dial';
  label.innerHTML = `<b></b><input type="range" min="0" max="100" aria-label="${name}">`;
  $('.dials').append(label);
  const input = label.querySelector('input');
  input.oninput = () => {
    settings[selected][i] = Number(input.value);
    draw();
  };
  return input;
});

const meter = $('.bars');
const steps = buttons('.steps', STEPS, (button, i) => {
  button.setAttribute('aria-label', String(i + 1).padStart(2, '0'));
  meter.append(document.createElement('i'));
  button.onclick = () => {
    const track = pattern[selected];
    if (track.includes(i)) {
      track.splice(track.indexOf(i), 1);
    } else {
      track.push(i);
      if (!playing) {
        startAudio();
        hit(selected, ctx.currentTime);
      }
    }
    draw();
  };
});

function draw() {
  $('#mute').setAttribute('aria-pressed', muted[selected]);
  $('#solo').setAttribute('aria-pressed', solo === selected);
  // The screenshot already shows the default tempo.
  $('#bpm').textContent = bpm === DEFAULT_BPM ? '' : bpm;
  $('#track').textContent = TRACK_LABELS[selected];

  knobs.forEach((input, i) => {
    const value = settings[selected][i];
    input.value = value;
    input.title = `${value}%`;
    input.parentElement.style.setProperty('--angle', `${(value - 50) * 2.7}deg`);
  });

  trackButtons.forEach((button, i) => button.setAttribute('aria-pressed', selected === i));

  steps.forEach((button, i) => {
    button.setAttribute('aria-pressed', pattern[selected].includes(i));
    button.classList.toggle('now', step === i);
    const load = pattern.reduce((sum, track, k) => sum + (track.includes(i) ? METER_WEIGHTS[k] : 0), 0);
    const bar = meter.children[i];
    bar.style.height = `${20 + 0.7 * load}%`;
    bar.classList.toggle('now', step === i);
  });
}

// ---- Transport ----

let playing = false;
let step = -1;
let next = 0;
let timer;

// Polls every 10 ms and schedules a step slightly ahead of the audio clock.
function tick() {
  const now = ctx.currentTime;
  if (next < now - 0.05) next = now; // the tab was throttled; don't catch up
  if (next > now + 0.012) return;
  step = (step + 1) % STEPS;
  pattern.forEach((track, k) => {
    if (track.includes(step)) hit(k, Math.max(now, next));
  });
  next += 15 / bpm; // a sixteenth note
  draw();
}

function showTransport() {
  const icon = playing ? 'M3 3H17V17H3Z' : 'M4 1L19 10L4 19Z';
  $('#run').setAttribute('aria-pressed', playing);
  $('#play').innerHTML = `<svg viewBox="0 0 20 20"><path d="${icon}"/></svg>${playing ? 'Stop demo' : 'Play demo'}`;
  draw();
}

$('#play').onclick = () => {
  startAudio();
  playing = !playing;
  if (playing) {
    next = ctx.currentTime;
    tick();
    timer = setInterval(tick, 10);
  } else {
    clearInterval(timer);
    step = -1;
  }
  showTransport();
};
$('#run').onclick = () => $('#play').click();

function randomize() {
  pattern = DENSITY.map((density, k) =>
    steps.map((_, i) => i).filter((i) =>
      Math.random() < density
      || (k === 0 && i === 0) // kick on the one
      || (k === 1 && i % 8 === 4))); // snare on the backbeat
  draw();
}
$('#shuffle').onclick = randomize;
$('#dice').onclick = randomize;

$('#clear').onclick = () => {
  pattern[selected] = [];
  draw();
};
$('#mute').onclick = () => {
  muted[selected] = !muted[selected];
  draw();
};
$('#solo').onclick = () => {
  solo = solo === selected ? -1 : selected;
  draw();
};

// ---- Tempo ----

const tempo = $('#speed input');
function setTempo(value) {
  bpm = value;
  tempo.value = value;
  $('#speed output').value = value;
}
$('#tempo').onclick = () => $('#speed').showModal();
tempo.oninput = () => {
  setTempo(Number(tempo.value));
  draw();
};

// ---- Saving ----

function isValidSave(data) {
  const isTrack = (track) => Array.isArray(track) && track.every((i) => Number.isInteger(i) && i >= 0 && i < STEPS);
  const isSettings = (s) => Array.isArray(s) && s.length === 3 && s.every((v) => v >= 0 && v <= 100);
  return data
    && Array.isArray(data.pattern) && data.pattern.length === PLAYABLE.length && data.pattern.every(isTrack)
    && Array.isArray(data.settings) && data.settings.length === PLAYABLE.length && data.settings.every(isSettings)
    && data.bpm >= Number(tempo.min) && data.bpm <= Number(tempo.max);
}

try {
  const data = JSON.parse(localStorage.getItem(STORAGE_KEY));
  if (isValidSave(data)) {
    pattern = data.pattern;
    settings = data.settings;
    setTempo(data.bpm);
  }
} catch {
  // No storage or a broken save: keep the default beat.
}

$('#save').onclick = () => {
  const button = $('#save');
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ pattern, settings, bpm }));
    button.classList.add('saved');
    setTimeout(() => button.classList.remove('saved'), 750);
  } catch {
    alert('Storage unavailable. Enable local storage to save this pattern.');
  }
};

showTransport();
