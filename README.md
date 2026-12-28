# RS-XOX site

Landing page and privacy policy for the RS-XOX drum machine app, served by GitHub Pages from `main`:
https://rsxox.xyz/ (custom domain from `CNAME`; DNS at GoDaddy)

Plain static files, no build step. Preview locally:

```sh
python3 -m http.server 8080 --bind 127.0.0.1
```

| Path | What |
| --- | --- |
| `index.html` | Landing: hero with the playable demo, How it works, FAQ. Store links are in the hero and the FAQ |
| `privacy.html` | Privacy policy. Its URL is in the App Store and Google Play listings: keep the path |
| `css/base.css` | Shared by both pages: fonts, colours, header, buttons, footer |
| `css/landing.css` | Landing sections |
| `css/machine.css` | The drum machine, drawn in CSS: 1px is 1dp of the app |
| `css/policy.css` | Privacy policy page |
| `js/beat.js` | Sequencer UI, LCD and controls of the demo |
| `js/synth.js` | The demo's sound: starts the worklet and sends it the beat |
| `js/synth-worklet.js` | AudioWorklet running rs-synth, the app's own engine: BD, SD and CH of the classic pack |
| `wasm/rs_synth.wasm` | rs-synth built for the web. Don't edit: run `scripts/update-synth.sh` |
| `scripts/update-synth.sh` | Builds rs-synth (`make web` in `RS_SYNTH_DIR`, default `../rs-synth`) and copies the module here |
| `.rs-synth` | Commit of rs-synth the module was built from (`-dirty`: with uncommitted changes to tracked files) |
| `tests/` | `node --test tests/`: the worklet with the real module |
| `.app-design` | Commit of the app the demo was last synced with |
| `fonts/` | Press Start 2P and VT323 (the LCD; only the letters it shows), SIL OFL 1.1: keep the licences next to them |

The demo follows the app's SEQ screen: run `/update-landing` in the app's repo after a redesign.
It keeps the last beat in `localStorage` under `rs-xox-seq-v2` (and still reads `rs-xox-seq-v1`).

`img/app-store.svg` is Apple's own badge: use it as is, by the
[guidelines](https://developer.apple.com/app-store/marketing/guidelines/).
When the app is on Google Play, replace "Coming soon to Google Play" in the hero with Google's official badge,
after Apple's and no smaller, and update the FAQ.
If the app's analytics change, update `privacy.html`, its effective date and the FAQ answer about data.
