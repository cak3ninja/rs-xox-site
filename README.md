# RS-XOX site

Landing page and privacy policy for the RS-XOX drum machine app, served by GitHub Pages from `main`:
https://rsxox.xyz/ (custom domain from `CNAME`; DNS at GoDaddy)

Plain static files, no build step. Preview locally:

```sh
python3 -m http.server 8080 --bind 127.0.0.1
```

| Path | What |
| --- | --- |
| `index.html` | Landing: hero with the playable demo, How it works, FAQ, "Get the app" dialog |
| `privacy.html` | Privacy policy. Its URL is in the App Store and Google Play listings: keep the path |
| `css/base.css` | Shared by both pages: fonts, colours, header, buttons, footer, dialogs |
| `css/landing.css` | Landing sections |
| `css/machine.css` | The drum machine: hit areas laid over `img/seq.webp` |
| `css/policy.css` | Privacy policy page |
| `js/beat.js` | Web Audio drums (BD, SD, CH), sequencer and controls of the demo |
| `js/landing.js` | "Get the app" dialog |
| `img/seq.webp` | App screenshot under the demo. If it changes, re-check the coordinates in `machine.css` |
| `fonts/` | Press Start 2P, SIL OFL 1.1: keep the licence next to the font |

The demo's Save button keeps one pattern in `localStorage` under `rs-xox-seq-v1`.

When the app ships, put the store links in the "Get the app" dialog and the FAQ.
If the app's analytics change, update `privacy.html`, its effective date and the FAQ answer about data.
