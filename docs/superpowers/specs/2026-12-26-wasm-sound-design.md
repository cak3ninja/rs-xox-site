# Landing sound from rs-synth

Status: approved 2026-12-26.

## Why

The app and the landing demo should sound the same. The demo stops synthesizing its own drums
with Web Audio nodes. Instead it plays the app's classic pack: rs-synth compiled to wasm and
run in an AudioWorklet. The old demo voices are recorded in `rs-xox-app/docs/web-drum-pack.md`.
They will come back as the app's second pack.

## Scope

- Three voices, as now: BD, SD, CH. The octopus still moves three limbs.
- Not included: the other five voices, the second pack, any change to the SEQ screen design.
- Velocity is no longer edited. A tap or a sweep sets a step on (127) or off. Holding a step no
  longer opens the velocity scale. Steps saved earlier with another velocity play as saved:
  the `rs-xox-seq-v2` format stays.

## Approaches

The approach was settled in the rs-synth crate split (step 5): the demo drives the same C ABI
as the app (`rsxox_*`) through `rs_synth.wasm`, plus three wasm-only exports
(`rsxox_web_configure`, `rsxox_process`, `rsxox_scratch`). The alternative, a JS-specific API
in Rust, would duplicate the ABI and drift from the app.

## Design

- `scripts/update-synth.sh`: runs `make web` in `RS_SYNTH_DIR` (default `../rs-synth`), copies
  `target/wasm32-unknown-unknown/web/rs_synth.wasm` to `wasm/rs_synth.wasm`, and writes the
  rs-synth commit to `.rs-synth`, with `-dirty` if the working tree had uncommitted changes.
- `js/synth-worklet.js`: an `AudioWorkletProcessor`. The main thread compiles the module and
  passes it in `processorOptions`. The processor instantiates it with no imports, calls
  `rsxox_web_configure(sampleRate, seed)` and `rsxox_engine_new`, and renders 128 mono samples
  per quantum through `rsxox_process` into the scratch buffer, copied to every output channel.
  Commands from the main thread arrive over `port` as `[export, ...args]`. Array arguments
  (pattern, chain) are written to `rsxox_scratch()` first. The processor posts the step number
  whenever `rsxox_position` reports a new one, and -1 when stopped.
- `js/beat.js`: `hit()`, `startAudio()` and the `tick()` scheduler are replaced.
  - Site track k is app voice `[0, 1, 6][k]`.
  - The 3×16 pattern becomes an 8×16 pattern with the other voices empty. It is sent with
    `rsxox_set_pattern` on every change. The chain is one row of pattern 1, repeated once.
  - Knobs: `settings / 100` → `rsxox_set_param`. The site defaults 80/50/50 equal the app's
    `VoiceParams` defaults 0.8/0.5/0.5.
  - Mute, solo and bpm go to `rsxox_set_mute`, `rsxox_set_solo` and `rsxox_set_bpm`.
  - Play/Stop go to `rsxox_play`/`rsxox_stop`. Live mode is on from the start of audio, so
    pads and taps on a stopped sequencer sound through `rsxox_trigger`, and Stop lets ringing
    hits fade out.
  - The track LED flash, the octopus strike and the step highlight run when the worklet
    reports a step.
- README: list `js/synth-worklet.js`, `wasm/`, `scripts/` and `.rs-synth`, and update the
  description of `js/beat.js`. FAQ: drop "Hold a step to set how hard it hits".

## Calls made without asking (check these)

- No AudioWorklet, or the module fails to load: the demo works silently and logs the error.
- Visuals follow the reported step without compensating for output latency. If they audibly
  lead the sound, offset them by `ctx.outputLatency`.
- Nothing is committed to this repo without the owner's go-ahead.

## Verification

- Local server and Chrome: the module loads, steps advance, no console errors, every control
  works, the octopus moves.
- By ear, by the owner: the same beat on the site and in the app sounds the same.
