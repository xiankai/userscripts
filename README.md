# userscripts

Personal userscripts, one folder per site, run in Tampermonkey or Violentmonkey.

| Script | Site | What it does | Installed from |
| --- | --- | --- | --- |
| `gf2/ogas-gf2-auto.user.js` | [EXILIUM Story Archive](https://ogas.app/gf2/story/) | A working Auto mode that waits for voice lines, a speed control, volume sliders, resume at the line you left, continue to the next scene from its last line, the scene name in the tab title, keyboard shortcuts and a Settings panel to turn each of these off. | [Public gist](https://gist.github.com/xiankai/268956d3f95c692086fabdf52d1202ca) |
| `gf2/ogas-gf2-deck-bridge.user.js` | EXILIUM Story Archive | Relays the Stream Deck "GFL2" key to the Auto script (`next`, `auto`). Set its token from the Violentmonkey menu. Works on the home network only. | Not published |
| `amazon/amazon-order-search.user.js` | amazon.co.jp order history | Indexes every order, translates titles with Chrome's built-in Translator, and adds a search panel that takes English or Japanese, typos included. | [dufs](https://dufs.tailscale.bespectacledcyborg.com/userscripts/amazon-order-search.user.js) (tailnet only) |

## Publishing

A published script's `@updateURL` points at where it is installed from. After bumping
`@version`, republish it there so installs pick it up:

```sh
gh gist edit 268956d3f95c692086fabdf52d1202ca -f ogas-gf2-auto.user.js gf2/ogas-gf2-auto.user.js
curl -T amazon/amazon-order-search.user.js https://dufs.tailscale.bespectacledcyborg.com/userscripts/amazon-order-search.user.js
```
