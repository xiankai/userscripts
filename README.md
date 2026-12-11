# userscripts

Personal userscripts, one folder per site, run in Tampermonkey or Violentmonkey.

| Script | Site | What it does | Installed from |
| --- | --- | --- | --- |
| `gf2/ogas-gf2-auto.user.js` | [EXILIUM Story Archive](https://ogas.app/gf2/story/) | A working Auto mode that waits for voice lines, a speed control, volume sliders, resume at the line you left, continue to the next scene from its last line, the scene name in the tab title, keyboard shortcuts and a Settings panel to turn each of these off. | [Public gist](https://gist.github.com/xiankai/268956d3f95c692086fabdf52d1202ca) |
| `gf2/ogas-gf2-deck-bridge.user.js` | EXILIUM Story Archive | Relays the Stream Deck "GFL2" key to the Auto script (`next`, `auto`). Set its token from the Violentmonkey menu. Works on the home network only. | Not published |
| `gf2/elmo-patch-up-auto.user.js` | [Elmo Patch-Up](https://gf2-h5.haoplay.com/elmo-patch-up/jp/start) (GFL2 web event) | One button plays the daily 3 runs of the 2048-style game with the arrow keys, ending each run quickly once it is safely past 10 kg, then shares the results to finish the share task. | [GitHub raw](https://raw.githubusercontent.com/xiankai/userscripts/main/gf2/elmo-patch-up-auto.user.js) |
| `amazon/amazon-order-search.user.js` | amazon.co.jp order history | Indexes every order, translates titles with Chrome's built-in Translator, and adds a search panel that takes English or Japanese, typos included. | [GitHub raw](https://raw.githubusercontent.com/xiankai/userscripts/main/amazon/amazon-order-search.user.js) |

## Publishing

A published script's `@updateURL` points at where it is installed from, so bump `@version`
in every change to it.

The Amazon script installs from `main` on the GitHub mirror (`xiankai/userscripts`), which
Forgejo pushes on every merge, so merging is publishing. The GFL2 Auto script still installs
from its gist; update the gist after merging:

```sh
gh gist edit 268956d3f95c692086fabdf52d1202ca -f ogas-gf2-auto.user.js gf2/ogas-gf2-auto.user.js
```
