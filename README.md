# ogas-gf2-userscripts

Userscripts for the [EXILIUM Story Archive](https://ogas.app/gf2/story/), installed in Violentmonkey.

| Script | What it does |
| --- | --- |
| `ogas-gf2-auto.user.js` | A working Auto mode that waits for voice lines, a speed control, volume sliders, resume at the line you left, continue to the next scene from its last line, the scene name in the tab title, keyboard shortcuts and a Settings panel to turn each of these off. |
| `ogas-gf2-deck-bridge.user.js` | Relays the Stream Deck "GFL2" key to the Auto script (`next`, `auto`). Set its token from the Violentmonkey menu. |

## Publishing

The auto script is published as a public gist, which is also its `@updateURL`:
https://gist.github.com/xiankai/268956d3f95c692086fabdf52d1202ca

After bumping `@version`, update the gist so installs pick it up:

```sh
gh gist edit 268956d3f95c692086fabdf52d1202ca -f ogas-gf2-auto.user.js ogas-gf2-auto.user.js
```

The deck bridge only works on the home network and is not published.
