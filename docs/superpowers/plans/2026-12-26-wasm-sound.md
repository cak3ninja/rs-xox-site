# Landing sound from rs-synth: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The landing demo plays the app's classic pack through `rs_synth.wasm` in an AudioWorklet, instead of its own Web Audio voices.

**Architecture:** A shell script builds rs-synth for wasm and copies the module into the site. A worklet owns the wasm instance and the engine, renders audio and reports the step. `beat.js` keeps its UI and sends `rsxox_*` calls to the worklet over its port.

**Tech Stack:** Plain static JS (no build), AudioWorklet, WebAssembly with no imports, bash, Node 26 (`node --test`) for the worklet test.

**Spec:** `docs/superpowers/specs/2026-12-26-wasm-sound-design.md`

## Global Constraints

- Three voices only: site tracks BD, SD, CH = app voices `[0, 1, 6]`.
- Storage format `rs-xox-seq-v2` unchanged. `rs-xox-seq-v1` is still read.
- Knob values sent as `settings / 100`.
- The module is instantiated with an empty import object. It must have no imports.
- Pattern id 1, row id 1, repeats 1. The chain is set once, right after `rsxox_engine_new`.
- Nothing is committed to this repo without the owner's go-ahead. The commit steps wait for it.

## Review Focus

- A step toggled while playing must sound on the next loop. That means the pattern is re-sent on every change, not only on Play.
- Mute/solo toggled while stopped must hold when Play starts: state goes to the engine as it changes.
- Stop and then Play must start at step 0, and the highlight must not stick on the old step. The worklet posts -1 on stop.
- Loading a saved beat before audio starts: the first `startAudio()` must send the whole state (pattern, knobs, bpm, mute, solo).
- A tab in the background (throttled timers) must not drift. Timing lives in the worklet now, so `setInterval` is gone.

---

### Task 1: Update script and the module

**Files:**
- Create: `scripts/update-synth.sh`, `wasm/rs_synth.wasm` (generated), `.rs-synth` (generated)

**Interfaces:**
- Produces: `wasm/rs_synth.wasm`. `.rs-synth` holds one line: the rs-synth commit hash, with `-dirty` appended if `git status --porcelain` in rs-synth is not empty.

- [ ] **Step 1:** Write `scripts/update-synth.sh` (bash, `set -euo pipefail`). `RS_SYNTH_DIR` defaults to `$ROOT/../rs-synth`. It runs `make -C "$RS_SYNTH_DIR" web`, copies `target/wasm32-unknown-unknown/web/rs_synth.wasm` to `$ROOT/wasm/`, writes `.rs-synth`, and prints the size.
- [ ] **Step 2:** Run `scripts/update-synth.sh`. Expected: `wasm/rs_synth.wasm` about 98 KB, and `.rs-synth` with a hash.
- [ ] **Step 3:** Check that the module has no imports: `node -e` with `WebAssembly.Module.imports` must print `[]`.

### Task 2: The worklet

**Files:**
- Create: `js/synth-worklet.js`
- Test: `tests/synth-worklet.test.mjs`

**Interfaces:**
- Consumes: `wasm/rs_synth.wasm` (Task 1).
- Produces: processor name `'rs-synth'`. `processorOptions: { module: WebAssembly.Module, seed: number }`.
  - Port in: arrays `[name, ...args]`. Two names are special:
    - `['pattern', velocities: Uint8Array(128)]` writes the velocities to scratch and calls `rsxox_set_pattern(engine, 1, scratch)`;
    - any other name calls `exports[name](engine, ...args)` (for example `['rsxox_set_bpm', 128]`).
  - Port out: a number. 0–15 when the step changes, -1 once after the engine stops.
  - Output: 1 output, any channel count, the mono render copied to every channel.

- [ ] **Step 1: Write the failing test.** It stubs `globalThis.AudioWorkletProcessor` (a class with `port = { postMessage, onmessage }`), `registerProcessor` and `sampleRate = 48000`, imports the worklet, and builds the processor with the compiled module. Tests:
  - `silent before play`: 10 × `process([], [[ch0, ch1]])` leaves both channels all zero, and nothing is posted;
  - `plays the pattern`: after `['pattern', bd on steps 0,4,8,12]`, `['rsxox_set_bpm', 120]` and `['rsxox_play']`, two seconds of `process` give a peak above 0.1, `ch0` equals `ch1`, and the posted steps are exactly 0..15;
  - `posts -1 on stop`: after `['rsxox_stop']` and one `process`, the last post is -1, and then nothing more is posted;
  - `live pad`: `['rsxox_set_live', 1]`, `['rsxox_trigger', 0, 127]` gives a peak above 0.05 while stopped.
- [ ] **Step 2:** `node --test tests/` fails, because the worklet does not exist yet.
- [ ] **Step 3: Implement `js/synth-worklet.js`.** In the constructor: `new WebAssembly.Instance(module, {})`, `rsxox_web_configure(sampleRate, seed)`, `rsxox_engine_new()`, then the chain through scratch (`rsxox_set_chain(engine, rows, patterns, repeats, 1)` with `[1]`, `[1]`, `[1]`). `process()` renders `outputs[0][0].length` frames. All views on `memory.buffer` are created fresh on every call. It returns `true`.
- [ ] **Step 4:** `node --test tests/` passes.

### Task 3: `beat.js` on the worklet

**Files:**
- Modify: `js/beat.js`: the Sound section, `toggleStep`, the track key `onclick`, knob `turn`, the tempo setter, mute/solo, Transport (`tick`, `#run`), `changed()`.

**Interfaces:**
- Consumes: the worklet protocol (Task 2).
- Produces: `startAudio(): void`. Idempotent. Creates `ctx`, compiles the module (`compileStreaming`, falling back to `compile(arrayBuffer)`), `addModule('js/synth-worklet.js')`, creates the node and connects it, sends the whole state, then turns live mode on. `send(name, ...args)` drops calls until the node exists; the full state goes out when it is created. `hit(track)` → `send('rsxox_trigger', VOICE[track], 127)`.

- [ ] **Step 1:** Replace the Sound section. `VOICE = [0, 1, 6]`. `sendPattern()` builds a `Uint8Array(128)` with `pattern[k]` at `VOICE[k] * 16`. `sendState()` sends the pattern, 9 knobs (`rsxox_set_param(VOICE[k], i, v / 100)`), bpm, and mute/solo for 3 tracks. On failure: `console.error`, and the demo stays silent.
- [ ] **Step 2:** Wire the controls. `changed()` → `sendPattern()`. Knob `turn` → that param. Tempo → `rsxox_set_bpm`. Mute/solo → `rsxox_set_mute`/`rsxox_set_solo(VOICE[selected], on)`. Track key and `toggleStep` → `hit(track)` without the `!playing` check (live mode makes both cases sound).
- [ ] **Step 3:** Transport. `#run` → `rsxox_play`/`rsxox_stop`. Delete `tick`, `next` and `timer`. `node.port.onmessage` sets `step`, and for step ≥ 0 runs the LED flash and `strike(hits, 15 / bpm)`, which used to be in `tick`. Then `draw()`. A post of -1 clears `step` and the LED flash.
- [ ] **Step 4:** Serve with `python3 -m http.server 8080 --bind 127.0.0.1`. In Chrome: Play shows steps advancing and the octopus striking. Changing a step, a knob, mute, solo or bpm during playback takes effect. No console errors.

### Task 4: Remove velocity editing, docs

**Files:**
- Modify: `js/beat.js` (gesture code), `css/machine.css:321-360` (`.held`, `.scale`), `index.html:163` (FAQ), `README.md`

- [ ] **Step 1:** Remove `openScale`, `setVelocity`, the 400 ms hold timer, the `'velocity'` branches in the pointer handlers, and the `VEL` readout. Tap and sweep stay.
- [ ] **Step 2:** Remove the `.held`/`.scale` rules. FAQ: drop "Hold a step to set how hard it hits."
- [ ] **Step 3:** README table: add `js/synth-worklet.js`, `wasm/rs_synth.wasm` ("built by `scripts/update-synth.sh` from rs-synth"), `scripts/update-synth.sh`, `.rs-synth`, `tests/`. Change `js/beat.js` to "Sequencer UI, LCD and controls of the demo; sound through the worklet".
- [ ] **Step 4:** In Chrome: a long press on a step only toggles it, the sweep still works, there are no console errors, and `node --test tests/` still passes.
- [ ] **Step 5: Commit, after the owner's go-ahead.** `feat: play the demo through rs-synth wasm`.
