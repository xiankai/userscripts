// ==UserScript==
// @name         Elmo Patch-Up auto daily
// @namespace    personal
// @version      1.2.0
// @description  One button: play 3 runs (arrow keys, losing as fast as safely possible), then share the results. Also fixes the site's language menu so English can be picked.
// @match        https://gf2-h5.haoplay.com/elmo-patch-up/*
// @downloadURL  https://raw.githubusercontent.com/xiankai/userscripts/main/gf2/elmo-patch-up-auto.user.js
// @updateURL    https://raw.githubusercontent.com/xiankai/userscripts/main/gf2/elmo-patch-up-auto.user.js
// @grant        none
// @inject-into  page
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  // ---- settings ----
  const GAMES = 3;            // runs to play
  const MIN_SCORE = 100;      // score = sum of tiles on the board at game over; kg = score / 10. Task needs 10 kg = 100
  const SAFE_SCORE = 120;     // fail-fast mode: cycle normally until the board sums to this, then avoid merges to lose quickly
  const FAIL_FAST = true;     // false = plain arrow cycling the whole run (slower: ~200 moves instead of ~90)
  const MAX_ATTEMPTS = 6;     // give up after this many runs if scores keep coming in under MIN_SCORE
  const KEY_INTERVAL = 40;    // ms between checks; a key is only sent once the previous slide (~210 ms) has finished
  const KEYS = ['ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft'];

  let running = false;
  let stopRequested = false;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  async function waitFor(fn, timeout = 15000, step = 100) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      if (stopRequested) throw new Error('stopped');
      const v = fn();
      if (v) return v;
      await sleep(step);
    }
    throw new Error('timed out waiting');
  }

  const visible = (el) => el && el.offsetParent !== null && getComputedStyle(el).visibility !== 'hidden';
  const firstVisible = (sel) => [...document.querySelectorAll(sel)].find(visible);
  const gameVm = () => document.querySelector('.game-page')?.__vue__;
  const region = () => (location.pathname.match(/elmo-patch-up\/([a-z]+)/) || [])[1] || 'jp';

  // simulate one move on a 4x4 board (same rules as the game) -> {moved, merges}
  function simulate(board, dir) {
    const next = Array(16).fill(0);
    let merges = 0;
    for (let row = 0; row < 4; row++) {
      const ix = [];
      for (let a = 0; a < 4; a++) {
        if (dir === 'ArrowLeft') ix.push(4 * row + a);
        if (dir === 'ArrowRight') ix.push(4 * row + 3 - a);
        if (dir === 'ArrowUp') ix.push(4 * a + row);
        if (dir === 'ArrowDown') ix.push(4 * (3 - a) + row);
      }
      const vals = ix.map((i) => board[i]).filter(Boolean);
      const out = [];
      for (let r = 0; r < vals.length; r++) {
        if (vals[r + 1] && vals[r] === vals[r + 1] && vals[r] < 2048) { out.push(vals[r] * 2); merges++; r++; }
        else out.push(vals[r]);
      }
      ix.forEach((i, k) => (next[i] = out[k] || 0));
    }
    return { moved: next.some((v, i) => v !== board[i]), merges };
  }

  // next key: cycle until the score is safely past the threshold, then pick the move with the fewest merges
  function pickKey(vm, i) {
    const board = vm.board;
    const sum = board.reduce((a, v) => a + v, 0);
    if (!FAIL_FAST || sum < SAFE_SCORE) return KEYS[i % KEYS.length];
    const opts = KEYS.map((k) => ({ k, ...simulate(board, k) })).filter((o) => o.moved);
    if (!opts.length) return KEYS[i % KEYS.length];
    opts.sort((a, b) => a.merges - b.merges || Math.random() - 0.5);
    return opts[0].k;
  }

  function press(key) {
    window.dispatchEvent(new KeyboardEvent('keydown', { key, code: key, bubbles: true, cancelable: true }));
  }

  // ---- site bug fix: the language menu marks English as current on every load, so picking English does nothing ----
  function fixLangMenu() {
    for (const el of document.querySelectorAll('.header-tool')) {
      const vm = el.__vue__;
      if (!vm || !Array.isArray(vm.langList)) continue;
      const current = vm.$i18n?.locale || localStorage.getItem('lang');
      const item = vm.langList.find((l) => l.value === current);
      if (item && vm.langIndex !== item.id) vm.langIndex = item.id;
    }
  }
  setInterval(fixLangMenu, 1000);

  // ---- UI ----
  const box = document.createElement('div');
  box.style.cssText =
    'position:fixed;right:12px;bottom:12px;z-index:2147483647;display:flex;flex-direction:column;gap:6px;' +
    'font:13px/1.3 system-ui,sans-serif;align-items:flex-end';
  const status = document.createElement('div');
  status.style.cssText = 'background:rgba(0,0,0,.75);color:#fff;padding:4px 8px;border-radius:6px;max-width:260px';
  status.textContent = 'Elmo auto: ready';
  const btn = document.createElement('button');
  btn.textContent = '▶ Auto daily';
  btn.style.cssText =
    'padding:8px 14px;border:0;border-radius:8px;background:#e53935;color:#fff;font-weight:600;cursor:pointer;' +
    'box-shadow:0 2px 6px rgba(0,0,0,.4)';
  box.append(status, btn);
  document.body.appendChild(box);

  const log = (msg) => {
    status.textContent = 'Elmo auto: ' + msg;
    console.log('[elmo-auto]', msg);
  };

  btn.addEventListener('click', () => {
    if (running) {
      stopRequested = true;
      log('stopping…');
    } else {
      run();
    }
  });

  // ---- one run: spam arrows in a cycle until the game-over dialog shows ----
  async function playOnce(vm) {
    await waitFor(() => vm.hasStarted && !vm.gameOver, 20000);
    let i = 0;
    while (!vm.gameOver) {
      if (stopRequested) throw new Error('stopped');
      if (!vm.isAnimating) press(pickKey(vm, i++));
      await sleep(KEY_INTERVAL);
    }
    return vm.score;
  }

  async function run() {
    running = true;
    stopRequested = false;
    btn.textContent = '■ Stop';
    try {
      // get to the game page
      if (!gameVm()) {
        log('opening game…');
        const app = document.querySelector('#app')?.__vue__;
        if (!app?.$router) throw new Error('app not loaded yet');
        app.$router.push(`/${region()}/game`);
        await waitFor(gameVm, 20000);
      }
      const vm = gameVm();

      // first run starts from the "start game" dialog (or a leftover game-over dialog)
      if (vm.gameOver) {
        firstVisible('.have-btn')?.click();
        await sleep(500);
      } else if (!vm.hasStarted) {
        log('starting…');
        (await waitFor(() => firstVisible('.btn-icon-start-game-yellow'))).click();
      }

      let counted = 0;
      for (let attempt = 1; counted < GAMES && attempt <= MAX_ATTEMPTS; attempt++) {
        log(`run ${counted + 1}/${GAMES} (attempt ${attempt})…`);
        const score = await playOnce(vm);
        if (score >= MIN_SCORE) counted++;
        log(`run done, score ${score}${score >= MIN_SCORE ? '' : ' (too low, not counted)'}`);
        await sleep(1500);
        if (counted < GAMES) {
          (await waitFor(() => firstVisible('.have-btn'))).click(); // "Play again"
          await sleep(500);
        }
      }
      if (counted < GAMES) log(`only ${counted} runs scored ${MIN_SCORE}+; sharing anyway…`);

      // share: the button copies a link, then reports the share to the server
      log('sharing…');
      (await waitFor(() => firstVisible('.btn-icon-tryagain'))).click();
      try {
        await waitFor(() => vm.taskShareShow, 3000);
      } catch (e) {
        // copying to the clipboard can fail this long after your click; send the share report directly
        log('clipboard copy blocked, sending share report directly…');
        vm.getTaskShare();
        await sleep(1500);
      }
      firstVisible('.task-share .btn-yes')?.click();

      log(`done: ${counted} counted runs + share. Check the task center.`);
    } catch (e) {
      log(e.message === 'stopped' ? 'stopped' : 'error: ' + e.message);
      console.error(e);
    } finally {
      running = false;
      stopRequested = false;
      btn.textContent = '▶ Auto daily';
    }
  }
})();
