// ==UserScript==
// @name         EXILIUM Story Archive: Stream Deck bridge
// @namespace    ogas-gf2-deck
// @version      1.0
// @description  Relays Stream Deck "GFL2" key presses to the EXILIUM Story Archive Auto script.
// @match        https://ogas.app/gf2/story/*
// @run-at       document-idle
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @connect      192.168.0.223
// ==/UserScript==

(() => {
  const PRESSES_URL = "http://192.168.0.223:8790/v1/presses?source=gfl2&wait=25";
  const TOKEN_KEY = "deckToken";
  const TOKEN_FORMAT = /^[0-9a-f]{64}$/i;
  const REQUEST_TIMEOUT_MS = 35000;
  const IDLE_CHECK_MS = 1000;
  const MIN_BACKOFF_MS = 2000;
  const MAX_BACKOFF_MS = 60000;
  const SEEN_LIMIT = 200;
  const ACTIONS = new Set(["next", "auto"]);

  let token = GM_getValue(TOKEN_KEY, "");
  let generation = 0;
  let bootId = null;
  const seenIds = new Set();

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const storyOnScreen = () => Boolean(document.querySelector(".scenario"));

  const remember = (id) => {
    seenIds.add(id);
    if (seenIds.size > SEEN_LIMIT) seenIds.delete(seenIds.values().next().value);
  };

  const sendCommand = (action) => {
    document.dispatchEvent(new CustomEvent("ogas-gf2-command", { detail: action }));
  };

  const fetchPresses = () =>
    new Promise((resolve) => {
      GM_xmlhttpRequest({
        method: "GET",
        url: PRESSES_URL,
        headers: { Authorization: `Bearer ${token}` },
        timeout: REQUEST_TIMEOUT_MS,
        onload: (response) => resolve({ status: response.status, body: response.responseText }),
        onerror: () => resolve({ status: 0 }),
        ontimeout: () => resolve({ status: 0 }),
      });
    });

  const handleBatch = (batch) => {
    if (batch.boot_id !== bootId) {
      bootId = batch.boot_id;
      seenIds.clear();
    }
    for (const press of batch.presses ?? []) {
      if (!press?.id || seenIds.has(press.id)) continue;
      remember(press.id);
      if (ACTIONS.has(press.action) && storyOnScreen()) sendCommand(press.action);
    }
  };

  const pollLoop = async (myGeneration) => {
    let backoff = MIN_BACKOFF_MS;
    while (myGeneration === generation) {
      if (!storyOnScreen()) {
        await sleep(IDLE_CHECK_MS);
        continue;
      }

      const { status, body } = await fetchPresses();
      if (myGeneration !== generation) return;

      if (status === 401 || status === 403) {
        console.warn(`[deck bridge] token rejected (${status}); set it again from the userscript menu`);
        return;
      }

      if (status === 200) {
        try {
          handleBatch(JSON.parse(body));
          backoff = MIN_BACKOFF_MS;
          continue;
        } catch {}
      }

      await sleep(backoff);
      backoff = Math.min(backoff * 2, MAX_BACKOFF_MS);
    }
  };

  const restart = () => {
    generation += 1;
    if (TOKEN_FORMAT.test(token)) pollLoop(generation);
  };

  GM_registerMenuCommand("Set Stream Deck token", () => {
    const entered = prompt("Paste the Stream Deck GFL2 token (64 hex characters):", "");
    if (entered === null) return;
    const trimmed = entered.trim();
    if (!TOKEN_FORMAT.test(trimmed)) {
      alert("That isn't a 64-character hex token. Nothing was saved.");
      return;
    }
    token = trimmed;
    GM_setValue(TOKEN_KEY, token);
    restart();
  });

  GM_registerMenuCommand("Clear Stream Deck token", () => {
    token = "";
    GM_setValue(TOKEN_KEY, "");
    restart();
  });

  restart();
})();
