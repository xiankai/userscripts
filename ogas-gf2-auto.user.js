// ==UserScript==
// @name         EXILIUM Story Archive: working Auto
// @namespace    ogas-gf2-auto
// @version      3.12
// @description  Makes the Auto button on ogas.app/gf2/story advance lines on a timer that waits for voice lines, adds live volume sliders, resumes scenes at the line you left, and continues to the next scene.
// @match        https://ogas.app/gf2/story/*
// @run-at       document-start
// @author       xiankai
// @homepageURL  https://gist.github.com/xiankai/268956d3f95c692086fabdf52d1202ca
// @downloadURL  https://gist.githubusercontent.com/xiankai/268956d3f95c692086fabdf52d1202ca/raw/ogas-gf2-auto.user.js
// @updateURL    https://gist.githubusercontent.com/xiankai/268956d3f95c692086fabdf52d1202ca/raw/ogas-gf2-auto.user.js
// @grant        none
// ==/UserScript==

(() => {
  const SETTINGS = {
    msPerChar: 60,
    bonusChars: 25,
    linePauseMs: 2500,
    voiceGraceMs: 900,
    tickMs: 200,
  };
  const AUTO_KEY = "ogas-gf2-auto-enabled";
  const VOLUME_KEY = "ogas-gf2-volumes";
  const FEATURES_KEY = "ogas-gf2-features";
  const AUTHOR = { name: "xiankai", url: "https://github.com/xiankai" };
  const SOURCE_URL = "https://gist.github.com/xiankai/268956d3f95c692086fabdf52d1202ca";
  const FEATURES = [
    { key: "waitForVoice", label: "Auto waits for voice lines to finish" },
    { key: "pauseWhenAway", label: "Pause Auto while Script, Log or Hide UI is open" },
    { key: "countdown", label: "Show the Auto countdown" },
    { key: "resume", label: "Offer to resume where you left off" },
    { key: "nextScene", label: "Continue to the next scene" },
    { key: "holdLastLine", label: "Stay on the last line when a scene ends" },
    { key: "tabTitle", label: "Scene name in the tab title" },
    { key: "shortcuts", label: "Keyboard shortcuts (A, L, H, Space)" },
    { key: "volumeButton", label: "Show the Volume button" },
  ];
  const SPEED_KEY = "ogas-gf2-speed";
  const NEXT_DELAY_KEY = "ogas-gf2-next-delay";
  const PROGRESS_KEY = "ogas-gf2-progress";
  const PROGRESS_LIMIT = 50;
  const SPEEDS = [1, 1.5, 2, 3];
  const VOLUME_CHANNELS = [
    { key: "master", label: "Master" },
    { key: "bgm", label: "BGM" },
    { key: "sfx", label: "SFX" },
    { key: "voice", label: "Voice" },
  ];
  const MENU_URL = "https://assets.ogas.app/gf2/Data/Menu.meta.json";
  const LANG_TABLE = /\/Table\/LangPackageTable\w+Data\.json/;
  const SCENE_TABLE = /\/Table\/AvgContentData(Gl)?\.json/;
  const AUTO_LABEL = "(A)uto";
  const SHORTCUTS_HINT = "A: Auto · L: Log · H: Hide UI · Space: next line";
  const FEATURE_DEFAULTS = { volumeButton: false };
  const SHORTCUT_LABELS = new Map([
    ["Auto", { marked: AUTO_LABEL, plain: "Auto" }],
    ["Log", { marked: "(L)og", plain: "Log" }],
    ["Hide UI", { marked: "(H)ide\u00a0UI", plain: "Hide\u00a0UI" }],
  ]);
  const AUDIO_FILE = /\.(opus|ogg|mp3|m4a|wav)(\?|$)/i;
  const MIN_ADVANCE_GAP_MS = 400;
  const SKIP_CLICK_MS = 60;
  const SKIP_STEP_WAIT_MS = 150;
  const SKIP_STALL_MS = 15000;
  const DEFAULT_NEXT_DELAY_S = 10;
  const MAX_NEXT_DELAY_S = 120;
  const REWIND_RESTART_TIMEOUT_MS = 3000;
  const REWIND_SETTLE_MS = 150;
  const REWIND_MAX_STEPS = 3;
  const MEDIA_OVERRUN_MS = 3000;
  const UNKNOWN_LENGTH_LIMIT_MS = 120000;
  const BOOK_FILE = /\/Utage\/.+\/([^/?]+)\.book\.json(\?|$)/;
  const STYLE_ID = "ogas-auto-style";

  const readStorage = (key) => {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  };
  const writeStorage = (key, value) => {
    try {
      localStorage.setItem(key, value);
    } catch {}
  };
  const readJson = (key, fallback) => {
    try {
      return JSON.parse(readStorage(key)) ?? fallback;
    } catch {
      return fallback;
    }
  };

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const waitFor = async (condition, timeoutMs) => {
    const started = performance.now();
    while (!condition() && performance.now() - started < timeoutMs) await sleep(30);
  };
  const clamp01 = (value) => Math.min(1, Math.max(0, value));
  const countOf = (lines, text) => lines.filter((line) => line === text).length;
  const el = (tag, props = {}, children = []) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  };
  const sceneScreen = () => document.querySelector(".scenario");
  const sceneLoading = () => Boolean(document.querySelector(".spinner"));
  const sceneUiAway = () =>
    Boolean(document.querySelector(".overlay")) || !document.querySelector(".scenario .controls");
  const currentLine = () =>
    document.querySelector(".avg-window .text, .narrator-window .text")?.textContent.replace(/\s+/g, " ").trim() || "";
  const isTyping = (target) => Boolean(target.matches?.("input, textarea, select"));
  const consume = (event) => {
    event.preventDefault();
    event.stopPropagation();
  };

  let enabled = readStorage(AUTO_KEY) === "1";
  const volumes = { master: 1, bgm: 1, sfx: 1, voice: 1, ...readJson(VOLUME_KEY, {}) };
  const clampDelay = (seconds) => Math.min(MAX_NEXT_DELAY_S, Math.max(0, Math.round(seconds)));
  const storedDelay = Number.parseFloat(readStorage(NEXT_DELAY_KEY) ?? "");
  let nextDelaySeconds = Number.isFinite(storedDelay) ? clampDelay(storedDelay) : DEFAULT_NEXT_DELAY_S;
  const storedSpeed = Number(readStorage(SPEED_KEY));
  const features = readJson(FEATURES_KEY, {});
  const on = (key) => features[key] ?? FEATURE_DEFAULTS[key] ?? true;
  const setFeature = (key, value) => {
    features[key] = value;
    writeStorage(FEATURES_KEY, JSON.stringify(features));
  };
  let speed = SPEEDS.includes(storedSpeed) ? storedSpeed : 1;
  const paced = (ms) => ms / speed;

  let lastText = null;
  let textChangedAt = performance.now();
  let lastVoiceStartAt = -Infinity;
  let lastBlockingEndAt = 0;
  let pausedAt = null;
  let lastAdvanceAt = 0;
  let lastScenarioLoadAt = 0;
  let muteForSkip = false;

  let inScene = false;
  let currentSceneKey = null;
  let currentSceneIds = null;
  let sceneEnteredAt = 0;
  let leaveRequestedAt = -Infinity;
  let lineCount = 0;
  let lastCountedText = null;
  let sceneLines = [];
  let recording = false;
  let skipping = false;
  let rewinding = false;
  let resumeBar = null;
  let pendingNext = null;
  let finalBook = null;
  let endHeld = false;
  let endBar = null;
  let leavingScene = false;
  let nextSceneOf = null;
  let menuOf = null;
  let menuData = null;
  let sceneNames = null;
  let sceneBuild = "cn";
  let sceneNamesRequested = false;
  let titleBeforeScene = null;

  let speedControl = null;
  let volumeControl = null;
  let settingsControl = null;
  let countdown = null;
  let toastTimer = null;

  const channelOfUrl = (url) => {
    if (/\/Video\//.test(url)) return "video";
    if (/\/Voice\//.test(url)) return "voice";
    if (/\/BGM_/.test(url)) return "bgm";
    return "sfx";
  };
  const channelGain = (channel) => {
    if (muteForSkip) return 0;
    return volumes.master * (channel === "video" ? 1 : volumes[channel]);
  };
  const mediaSrc = (media) => media.currentSrc || media.src || "";
  const mediaChannel = (media) => (media instanceof HTMLVideoElement ? "video" : channelOfUrl(mediaSrc(media)));
  const isVoiceFile = (media) => /\/VO_/.test(mediaSrc(media));
  const isBlocking = (media) => mediaChannel(media) === "video" || isVoiceFile(media);

  const volumeDescriptor = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "volume");
  const requestedVolume = new WeakMap();
  Object.defineProperty(HTMLMediaElement.prototype, "volume", {
    configurable: true,
    enumerable: true,
    get() {
      return requestedVolume.has(this) ? requestedVolume.get(this) : volumeDescriptor.get.call(this);
    },
    set(value) {
      requestedVolume.set(this, value);
      volumeDescriptor.set.call(this, clamp01(value * channelGain(mediaChannel(this))));
    },
  });

  const liveMedia = new Set();
  const blockingMedia = new Set();
  const blockingSince = new WeakMap();
  const applyMediaVolume = (media) => {
    media.volume = requestedVolume.has(media) ? requestedVolume.get(media) : 1;
  };

  const trackBlocking = (media) => {
    blockingMedia.add(media);
    blockingSince.set(media, performance.now());
    if (isVoiceFile(media)) lastVoiceStartAt = performance.now();
    const release = () => {
      blockingMedia.delete(media);
      lastBlockingEndAt = performance.now();
    };
    for (const type of ["ended", "pause", "error"]) media.addEventListener(type, release, { once: true });
  };

  const originalPlay = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function (...args) {
    liveMedia.add(this);
    this.addEventListener("ended", () => liveMedia.delete(this), { once: true });
    applyMediaVolume(this);
    if (isBlocking(this)) trackBlocking(this);
    return originalPlay.apply(this, args);
  };

  const textCountOf = (book) =>
    (book.importGridList ?? []).flatMap((grid) => grid.rows ?? []).filter((row) => row.strings?.[0] === "Text")
      .length;
  const lastIdOf = (ids) => ids?.split(",").at(-1);
  const firstIdOf = (ids) => ids?.split(",")[0];
  const rememberBook = (id, book) => {
    const opensScene = !inScene || id === firstIdOf(sceneIdsFromUrl());
    finalBook = { id, textCount: textCountOf(book), startLine: opensScene ? 0 : lineCount };
  };
  const atFinalLine = () =>
    on("holdLastLine") &&
    inScene &&
    !skipping &&
    !rewinding &&
    finalBook?.id === lastIdOf(currentSceneIds) &&
    finalBook.textCount > 0 &&
    lineCount - finalBook.startLine === finalBook.textCount;

  const originalFetch = window.fetch;
  window.fetch = function (input, ...rest) {
    const url = typeof input === "string" ? input : input?.url ?? String(input);
    const request = originalFetch.call(this, input, ...rest);
    if (/\/Utage\//.test(url) && !/AdvBookAssetPathMapping/.test(url)) {
      request.then(() => (lastScenarioLoadAt = performance.now())).catch(() => {});
    }
    const bookId = BOOK_FILE.exec(url)?.[1];
    if (bookId) {
      request
        .then((response) => response.clone().json())
        .then((book) => rememberBook(bookId, book))
        .catch(() => {});
    }
    return request;
  };

  const urlByByteLength = new Map();
  const originalArrayBuffer = Response.prototype.arrayBuffer;
  Response.prototype.arrayBuffer = function (...args) {
    const url = this.url;
    return originalArrayBuffer.apply(this, args).then((buffer) => {
      if (AUDIO_FILE.test(url)) urlByByteLength.set(buffer.byteLength, url);
      return buffer;
    });
  };

  const audioContexts = new Set();
  const wakeAudio = () => {
    for (const context of audioContexts) {
      if (context.state === "suspended") context.resume().catch(() => {});
    }
  };

  const channelOfBuffer = new WeakMap();
  const originalDecode = BaseAudioContext.prototype.decodeAudioData;
  BaseAudioContext.prototype.decodeAudioData = function (data, ...rest) {
    audioContexts.add(this);
    const url = data && urlByByteLength.get(data.byteLength);
    const decoding = originalDecode.call(this, data, ...rest);
    if (url && decoding) {
      decoding.then((buffer) => channelOfBuffer.set(buffer, channelOfUrl(url))).catch(() => {});
    }
    return decoding;
  };

  const liveGains = new Set();
  const originalConnect = AudioNode.prototype.connect;
  AudioBufferSourceNode.prototype.connect = function (destination, ...rest) {
    audioContexts.add(this.context);
    const channel = this.buffer && channelOfBuffer.get(this.buffer);
    if (!channel || destination instanceof AudioParam) return originalConnect.call(this, destination, ...rest);
    const gain = this.context.createGain();
    gain.gain.value = channelGain(channel);
    const entry = { gain, channel };
    liveGains.add(entry);
    this.addEventListener("ended", () => liveGains.delete(entry), { once: true });
    originalConnect.call(this, gain);
    return originalConnect.call(gain, destination, ...rest);
  };

  const applyAllVolumes = () => {
    for (const media of liveMedia) {
      if (media.ended) liveMedia.delete(media);
      else applyMediaVolume(media);
    }
    for (const { gain, channel } of liveGains) gain.gain.value = channelGain(channel);
  };

  const setVolume = (key, value) => {
    volumes[key] = value;
    writeStorage(VOLUME_KEY, JSON.stringify(volumes));
    applyAllVolumes();
  };

  const holdsAuto = (media) => {
    if (media.paused || media.ended) {
      blockingMedia.delete(media);
      return false;
    }
    if (media.loop || (media instanceof HTMLVideoElement && media.muted)) return false;
    const playingFor = performance.now() - (blockingSince.get(media) ?? performance.now());
    const limit = Number.isFinite(media.duration) ? media.duration * 1000 + MEDIA_OVERRUN_MS : UNKNOWN_LENGTH_LIMIT_MS;
    return playingFor < limit;
  };
  const activeBlockingMedia = () => [...blockingMedia].filter(holdsAuto);
  const mediaStillPlaying = () => activeBlockingMedia().length > 0;
  const cutscenePlaying = () => activeBlockingMedia().some((media) => !isVoiceFile(media));
  const playingVoiceRemainingMs = () => {
    const voices = activeBlockingMedia().filter(isVoiceFile);
    if (!voices.length) return null;
    const remaining = voices.map((media) =>
      Number.isFinite(media.duration) ? (media.duration - media.currentTime) * 1000 : 0,
    );
    return Math.max(0, ...remaining);
  };

  const sceneKey = () => currentSceneKey ?? location.pathname + location.search;
  const loadProgressMap = () => readJson(PROGRESS_KEY, {});
  const saveProgressMap = (map) => {
    const newest = Object.entries(map)
      .sort(([, a], [, b]) => b.at - a.at)
      .slice(0, PROGRESS_LIMIT);
    writeStorage(PROGRESS_KEY, JSON.stringify(Object.fromEntries(newest)));
  };
  const recordProgress = (text) => {
    const map = loadProgressMap();
    map[sceneKey()] = { line: lineCount, text, at: Date.now() };
    saveProgressMap(map);
  };
  const forgetProgress = () => {
    const map = loadProgressMap();
    delete map[sceneKey()];
    saveProgressMap(map);
  };

  const countLine = () => {
    if (!inScene) return;
    const text = currentLine();
    if (!text || text === lastCountedText) return;
    lastCountedText = text;
    lineCount += 1;
    sceneLines.push(text);
    if (recording) recordProgress(text);
  };

  const ensureStyles = () => {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `
      @keyframes ogas-auto-spin { to { transform: rotate(360deg); } }
      .ctrl-btn.ogas-auto-on { color: #ffd166; text-shadow: 0 0 8px rgba(255, 209, 102, 0.8); }
      .ctrl-btn.ogas-auto-on .icon { animation: ogas-auto-spin 1.6s linear infinite; }
      .ctrl-btn.ogas-auto-on img.icon {
        background-color: #ffd166; object-position: -9999px 0;
        -webkit-mask: var(--ogas-mask) center / contain no-repeat; mask: var(--ogas-mask) center / contain no-repeat;
        filter: drop-shadow(0 0 4px rgba(255, 209, 102, 0.7));
      }
      .ctrl-btn.ogas-auto-on .content { position: relative; }
      .ogas-auto-dot {
        position: absolute; width: 5px; height: 5px; border-radius: 50%; background: #ffd166;
        transform: translate(-50%, -50%); pointer-events: none; box-shadow: 0 0 6px rgba(255, 209, 102, 0.8);
      }
      @media (prefers-reduced-motion: reduce) {
        .ctrl-btn.ogas-auto-on .icon { animation: none; }
      }
      .ogas-toast, .ogas-resume {
        position: fixed; left: 50%; top: 72px; transform: translateX(-50%); z-index: 2147483647;
        padding: 8px 14px; border-radius: 8px; background: rgba(12, 14, 20, 0.88); color: #fff;
        font: 14px system-ui, sans-serif; box-shadow: 0 6px 24px rgba(0, 0, 0, 0.45);
      }
      .ogas-toast { pointer-events: none; transition: opacity 0.3s; }
      .ogas-resume { display: flex; align-items: center; gap: 10px; }
      .ogas-resume button {
        padding: 5px 12px; border-radius: 6px; border: 1px solid rgba(255, 255, 255, 0.35);
        background: transparent; color: #fff; font: inherit; cursor: pointer;
      }
      .ogas-resume.ogas-end { top: 38%; padding: 14px 20px; gap: 14px; font-size: 17px; border-radius: 12px; }
      .ogas-resume.ogas-end button { padding: 8px 18px; }
      .ogas-resume button.ogas-resume-primary { background: #ffd166; border-color: #ffd166; color: #111; }
      .ogas-tools { position: fixed; z-index: 2147483646; display: none; align-items: center; gap: 18px; }
      .ogas-vol { position: fixed; z-index: 2147483646; display: none; }
      .ogas-vol svg.icon { fill: currentColor; }
      .ogas-tool-btn {
        display: flex; align-items: center; gap: 6px; padding: 0; border: 0; background: none; height: 100%;
        color: #fff; cursor: pointer; font: inherit; text-shadow: 0 1px 3px rgba(0, 0, 0, 0.6);
      }
      .ogas-tool-btn svg { width: var(--ogas-icon, 1.1em); height: var(--ogas-icon, 1.1em); }
      .ogas-speed-btn span { min-width: 2.2em; text-align: left; font-variant-numeric: tabular-nums; }
      .ogas-vol-panel {
        position: absolute; left: 0; top: calc(100% + 8px); min-width: 230px; padding: 12px 14px;
        border-radius: 10px; background: rgba(12, 14, 20, 0.88); color: #fff;
        font: 13px system-ui, sans-serif; box-shadow: 0 6px 24px rgba(0, 0, 0, 0.45);
      }
      .ogas-vol-panel[hidden] { display: none; }
      .ogas-vol-row { display: grid; grid-template-columns: 52px 1fr 36px; align-items: center; gap: 8px; }
      .ogas-vol-row + .ogas-vol-row { margin-top: 8px; }
      .ogas-vol-row input { width: 100%; accent-color: #ffd166; }
      .ogas-feature-row { display: flex; align-items: center; gap: 8px; cursor: pointer; white-space: nowrap; }
      .ogas-feature-row + .ogas-feature-row { margin-top: 8px; }
      .ogas-feature-row input { margin: 0; accent-color: #ffd166; }
      .ogas-delay-row input {
        width: 3.5em; padding: 2px 4px; border-radius: 4px; border: 1px solid rgba(255, 255, 255, 0.35);
        background: rgba(255, 255, 255, 0.08); color: #fff; font: inherit; text-align: right;
      }
      .ogas-about { margin-top: 12px; padding-top: 10px; border-top: 1px solid rgba(255, 255, 255, 0.15); opacity: 0.75; }
      .ogas-about a { color: #ffd166; }
      .ogas-vol-row output { text-align: right; font-variant-numeric: tabular-nums; opacity: 0.8; }
      .ogas-countdown {
        position: fixed; z-index: 2147483646; display: none; flex-direction: column; align-items: center; gap: 3px;
        pointer-events: none; color: #ffd166; font: 12px system-ui, sans-serif;
        font-variant-numeric: tabular-nums; text-shadow: 0 1px 3px rgba(0, 0, 0, 0.7);
      }
      .ogas-countdown-bar {
        align-self: flex-start; height: 2px; border-radius: 1px; background: #ffd166;
        transition: width 0.2s linear;
      }
    `;
    document.head.appendChild(style);
  };

  const showToast = (message) => {
    ensureStyles();
    let toast = document.querySelector(".ogas-toast");
    if (!toast) {
      toast = el("div", { className: "ogas-toast" });
      document.body.appendChild(toast);
    }
    toast.textContent = message;
    toast.style.opacity = "1";
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (toast.style.opacity = "0"), 2000);
  };

  const showBar = (...actions) => {
    ensureStyles();
    const label = el("span");
    const buttons = actions.map(([textContent, onclick], index) =>
      el("button", { type: "button", className: index === 0 ? "ogas-resume-primary" : "", textContent, onclick }),
    );
    const element = el("div", { className: "ogas-resume" }, [label, ...buttons]);
    document.body.appendChild(element);
    return { element, label };
  };

  const speedLabel = () => (rewinding ? "Rewinding…" : skipping ? "Forwarding…" : `${speed}x`);
  const showSpeedLabel = () => {
    if (speedControl) speedControl.text.textContent = speedLabel();
  };

  const cycleSpeed = (step) => {
    if (skipping) return;
    const index = SPEEDS.indexOf(speed);
    speed = SPEEDS[(index + step + SPEEDS.length) % SPEEDS.length];
    writeStorage(SPEED_KEY, String(speed));
    showSpeedLabel();
  };

  const setSkipping = (value) => {
    skipping = value;
    muteForSkip = value;
    applyAllVolumes();
    showSpeedLabel();
  };

  const skipUntil = async (reached, giveUp) => {
    setSkipping(true);
    let lastCount = lineCount;
    let lastProgressAt = performance.now();
    while (inScene && !reached() && !giveUp()) {
      if (lineCount !== lastCount) {
        lastCount = lineCount;
        lastProgressAt = performance.now();
      }
      if (performance.now() - lastProgressAt > SKIP_STALL_MS) break;
      const shownBefore = lastCountedText;
      sceneScreen()?.click();
      await sleep(SKIP_CLICK_MS);
      await waitFor(() => lastCountedText !== shownBefore || !inScene, SKIP_STEP_WAIT_MS);
    }
    setSkipping(false);
    recording = true;
    textChangedAt = performance.now();
    lastAdvanceAt = textChangedAt;
    return inScene && reached();
  };

  const fastForwardTo = async (target) => {
    const arrived = await skipUntil(() => lineCount >= target, () => false);
    if (!inScene) return;
    showToast(arrived ? `Resumed at line ${lineCount}` : `Couldn't get past line ${lineCount}; carrying on from here`);
  };

  const hideResumeBar = () => {
    resumeBar?.element.remove();
    resumeBar = null;
  };

  const startOver = () => {
    hideResumeBar();
    recording = true;
    forgetProgress();
    if (lastCountedText) recordProgress(lastCountedText);
  };

  const resume = (target) => {
    hideResumeBar();
    fastForwardTo(target);
  };

  const offerResume = (saved) => {
    const bar = showBar(["Resume", () => resume(saved.line)], ["Start over", startOver]);
    bar.label.textContent = `Resume at line ${saved.line}?`;
    resumeBar = { ...bar, target: saved.line };
  };

  const collectSceneLists = (node, lists) => {
    if (Array.isArray(node)) {
      node.forEach((child) => collectSceneLists(child, lists));
    } else if (node && typeof node === "object") {
      for (const [key, value] of Object.entries(node)) {
        if (key === "scenes" && Array.isArray(value) && typeof value[0] === "string") lists.push(value);
        else if (key !== "scenes") collectSceneLists(value, lists);
      }
    }
    return lists;
  };

  const buildSceneOrder = (menu) => {
    const next = new Map();
    for (const list of collectSceneLists({ chapters: menu.chapters, characters: menu.characters }, [])) {
      list.forEach((ids, index) => {
        if (!next.has(ids)) next.set(ids, list[index + 1] ?? null);
      });
    }
    return next;
  };

  const loadMenu = () =>
    (menuOf ??= fetch(MENU_URL)
      .then((response) => response.json())
      .then((menu) => (menuData = menu))
      .catch((error) => {
        menuOf = null;
        throw error;
      }));

  const nameIdsOf = (menu) =>
    new Set(
      Object.values(menu.scenes ?? {}).flatMap((scene) =>
        [scene.title, scene.suffix].flatMap((field) => Object.values(field ?? {})),
      ),
    );
  const LANG_ROW = /"Id"\s*:\s*"(\d+)"\s*,\s*"Content"\s*:\s*("(?:[^"\\]|\\.)*")/g;
  const rememberSceneNames = async (tableText) => {
    const wanted = nameIdsOf(await loadMenu());
    const names = new Map();
    for (const [, id, content] of tableText.matchAll(LANG_ROW)) {
      if (wanted.has(id)) names.set(id, JSON.parse(content));
    }
    sceneNames = names;
  };
  const requestedUrl = (pattern) =>
    performance
      .getEntriesByType("resource")
      .map((entry) => entry.name)
      .find((name) => pattern.test(name));
  const readCachedText = async (url) => {
    const cached = "caches" in window ? await caches.match(url).catch(() => undefined) : undefined;
    return (cached ?? (await fetch(url))).text();
  };
  const loadSceneNames = () => {
    const langUrl = requestedUrl(LANG_TABLE);
    if (sceneNamesRequested || !langUrl) return;
    sceneNamesRequested = true;
    sceneBuild = SCENE_TABLE.exec(requestedUrl(SCENE_TABLE) ?? "")?.[1] ? "gl" : "cn";
    readCachedText(langUrl)
      .then(rememberSceneNames)
      .catch(() => {});
  };
  const sceneName = (ids) => {
    loadSceneNames();
    const scene = ids && menuData?.scenes?.[ids];
    if (!scene || !sceneNames) return null;
    const nameOf = (field) => sceneNames.get(scene[field]?.[sceneBuild]);
    const suffix = nameOf("suffix")?.replace(/^[\s\-–—:：·・|]+/, "");
    return [scene.code, nameOf("title"), suffix].filter(Boolean).join(" ") || null;
  };
  const paintTitle = () => {
    const name = on("tabTitle") && inScene ? sceneName(currentSceneIds) : null;
    if (!name) {
      if (titleBeforeScene !== null) document.title = titleBeforeScene;
      titleBeforeScene = null;
      return;
    }
    titleBeforeScene ??= document.title;
    const wanted = `${name} · ${titleBeforeScene}`;
    if (document.title !== wanted) document.title = wanted;
  };

  const loadSceneOrder = () =>
    (nextSceneOf ??= loadMenu()
      .then(buildSceneOrder)
      .catch(() => {
        nextSceneOf = null;
        return new Map();
      }));

  const sceneIdsFromUrl = () => new URLSearchParams(location.search).get("ids");

  const sceneHref = (ids) => `/gf2/story/scenario?ids=${ids}`;
  const openScene = (ids) => {
    const link = el("a", { href: sceneHref(ids) });
    link.style.display = "none";
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const cancelPendingNext = () => {
    if (!pendingNext) return;
    clearInterval(pendingNext.timer);
    pendingNext.element.remove();
    pendingNext = null;
  };

  const goToPendingNext = () => {
    if (!pendingNext) return;
    const { ids } = pendingNext;
    cancelPendingNext();
    if (sceneScreen()) location.assign(sceneHref(ids));
    else openScene(ids);
  };

  const offerNextScene = (ids) => {
    cancelPendingNext();
    const shownOver = sceneScreen();
    const actions = [["Go now", goToPendingNext]];
    if (shownOver) actions.push(["Back to list", backToList]);
    actions.push(["Stay here", cancelPendingNext]);
    const { element, label } = showBar(...actions);
    const startedAt = performance.now();
    if (shownOver) element.classList.add("ogas-end");
    const update = () => {
      if (sceneScreen() !== shownOver) return cancelPendingNext();
      if (nextDelaySeconds === 0) {
        label.textContent = "Next scene ready";
        return;
      }
      const left = nextDelaySeconds * 1000 - (performance.now() - startedAt);
      if (left <= 0) return goToPendingNext();
      label.textContent = `Next scene in ${Math.ceil(left / 1000)}s`;
    };
    pendingNext = { ids, element, timer: setInterval(update, 200) };
    update();
  };

  const continueToNextScene = async (finishedIds) => {
    if (!finishedIds || leaveRequestedAt > sceneEnteredAt) return;
    const next = (await loadSceneOrder()).get(finishedIds);
    if (!next || sceneScreen()) return;
    offerNextScene(next);
  };

  const backBlockedReason = () => {
    if (!inScene || !currentSceneIds) return "Open a scene to go back";
    if (rewinding || skipping) return "Still moving, try again in a moment";
    if (resumeBar) return "Choose Resume or Start over first";
    if (sceneLines.length < 2) return "Already at the first line";
    return null;
  };

  const occurrenceAt = (lines, index) => countOf(lines.slice(0, index + 1), lines[index]);
  const isShowingOccurrence = (text, occurrence) =>
    lastCountedText === text && countOf(sceneLines, text) >= occurrence;

  const endPromptShowing = () => Boolean(pendingNext || endBar);
  const dismissEndBar = () => {
    endBar?.element.remove();
    endBar = null;
  };
  const dismissEndPrompts = () => {
    cancelPendingNext();
    dismissEndBar();
  };
  const backToList = () => {
    dismissEndPrompts();
    leavingScene = true;
    sceneScreen()?.click();
  };
  const showEndBar = () => {
    endBar = showBar(["Back to list", backToList], ["Stay here", dismissEndBar]);
    endBar.label.textContent = "End of the scene";
    endBar.element.classList.add("ogas-end");
  };
  const holdAtEnd = async () => {
    endHeld = true;
    if (endPromptShowing()) return;
    const heldIds = currentSceneIds;
    const next = on("nextScene") ? (await loadSceneOrder()).get(heldIds) : null;
    if (currentSceneIds !== heldIds || endPromptShowing()) return;
    if (next) offerNextScene(next);
    else showEndBar();
  };

  const restartScene = async () => {
    const oldScreen = sceneScreen();
    const staleText = currentLine();
    const restartRequestedAt = performance.now();
    openScene(currentSceneIds);
    await waitFor(() => {
      const screen = sceneScreen();
      if (!screen) return false;
      return lastScenarioLoadAt > restartRequestedAt || screen !== oldScreen || currentLine() !== staleText;
    }, REWIND_RESTART_TIMEOUT_MS);
    await sleep(REWIND_SETTLE_MS);
    inScene = true;
    lineCount = 0;
    sceneLines = [];
    lastCountedText = currentLine() === staleText ? staleText : null;
    recording = false;
    countLine();
  };

  const replayTo = async (history, targetIndex) => {
    const targetText = history[targetIndex];
    const targetSeen = occurrenceAt(history, targetIndex);
    const laterText = history[targetIndex + 1];
    const laterSeen = occurrenceAt(history, targetIndex + 1);
    setSkipping(true);
    await restartScene();
    return skipUntil(
      () => isShowingOccurrence(targetText, targetSeen),
      () => isShowingOccurrence(laterText, laterSeen),
    );
  };

  const goBackOneLine = async () => {
    const blocked = backBlockedReason();
    if (blocked) return showToast(blocked);
    const history = sceneLines.slice();
    const current = history.length - 1;
    const earliest = Math.max(0, current - REWIND_MAX_STEPS);
    showToast("Going back one line…");
    rewinding = true;
    let target = current - 1;
    let arrived = await replayTo(history, target);
    while (!arrived && inScene && target > earliest) {
      target -= 1;
      arrived = await replayTo(history, target);
    }
    rewinding = false;
    showSpeedLabel();
    if (lastCountedText) recordProgress(lastCountedText);
    const stepsBack = current - target;
    if (!arrived) showToast("Couldn't go back here; carrying on from this line");
    else if (stepsBack === 1) showToast("Back one line");
    else showToast(`Back ${stepsBack} lines (the line in between can't be replayed)`);
  };

  const enterScene = () => {
    inScene = true;
    if (rewinding) return;
    sceneEnteredAt = performance.now();
    endHeld = false;
    leavingScene = false;
    dismissEndBar();
    currentSceneKey = location.pathname + location.search;
    currentSceneIds = sceneIdsFromUrl();
    loadSceneOrder();
    lineCount = 0;
    sceneLines = [];
    lastCountedText = null;
    const saved = loadProgressMap()[sceneKey()];
    recording = !(on("resume") && saved?.line > 1);
    if (!recording) offerResume(saved);
    countLine();
  };

  const leaveScene = () => {
    inScene = false;
    if (rewinding) return;
    hideResumeBar();
    if (recording) forgetProgress();
    recording = false;
    currentSceneKey = null;
    dismissEndBar();
    if (on("nextScene") && !endHeld) continueToNextScene(currentSceneIds);
    currentSceneIds = null;
  };

  const SPEAKER_ICON =
    '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4zm12.5 3a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4zM14 3.2v2.1a7 7 0 0 1 0 13.4v2.1a9 9 0 0 0 0-17.6z"/></svg>';
  const SETTINGS_ICON =
    '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M19.4 13a7.6 7.6 0 0 0 0-2l2.1-1.6-2-3.5-2.5 1a7.4 7.4 0 0 0-1.7-1L15 3.3h-4l-.4 2.6a7.4 7.4 0 0 0-1.7 1l-2.5-1-2 3.5L6.6 11a7.6 7.6 0 0 0 0 2l-2.1 1.6 2 3.5 2.5-1a7.4 7.4 0 0 0 1.7 1l.4 2.6h4l.4-2.6a7.4 7.4 0 0 0 1.7-1l2.5 1 2-3.5L19.4 13zM13 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7z" transform="translate(-1 0)"/></svg>';
  const SPEED_ICON =
    '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M4 6v12l8.5-6L4 6zm9 0v12l8.5-6L13 6z"/></svg>';

  const findAutoButton = () =>
    [...document.querySelectorAll(".ctrl-btn")].find((button) => isAutoLabel(button.textContent.trim()));
  const isAutoLabel = (text) => text === "Auto" || text === AUTO_LABEL;
  const plainLabel = (text) =>
    text
      .replace(/\s+/g, " ")
      .trim()
      .replace(/^\((\w)\)/, "$1");
  const controlButtons = () => [...document.querySelectorAll(".scenario .controls .ctrl-btn")];
  const clickControl = (name) => controlButtons().find((button) => plainLabel(button.textContent) === name)?.click();
  const labelShortcutButtons = () => {
    for (const button of controlButtons()) {
      const content = button.querySelector(".content") ?? button;
      const label = [...content.childNodes].find((node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim());
      const names = label && SHORTCUT_LABELS.get(plainLabel(label.textContent));
      if (!names) continue;
      const wanted = on("shortcuts") ? names.marked : names.plain;
      if (label.textContent.trim() !== wanted) label.textContent = ` ${wanted}`;
    }
  };
  const hintAutoButton = (button) => {
    const hint = on("shortcuts") ? SHORTCUTS_HINT : "";
    if (button.title !== hint) button.title = hint;
  };
  const toggleLog = () => {
    const close = document.querySelector(".overlay .close-btn");
    if (close) close.click();
    else clickControl("Log");
  };
  const toggleHiddenUi = () => {
    if (document.querySelector(".overlay")) return;
    if (controlButtons().length) clickControl("Hide UI");
    else sceneScreen()?.click();
  };

  const buildVolumeRow = ({ key, label }) => {
    const slider = el("input", { type: "range", min: "0", max: "100", value: String(Math.round(volumes[key] * 100)) });
    const readout = el("output", { textContent: `${slider.value}%` });
    slider.addEventListener("input", () => {
      readout.textContent = `${slider.value}%`;
      setVolume(key, Number(slider.value) / 100);
    });
    return el("label", { className: "ogas-vol-row" }, [el("span", { textContent: label }), slider, readout]);
  };

  const buildFeatureRow = ({ key, label }) => {
    const box = el("input", { type: "checkbox", checked: on(key) });
    box.addEventListener("change", () => {
      setFeature(key, box.checked);
      paintControls();
    });
    return el("label", { className: "ogas-feature-row" }, [box, el("span", { textContent: label })]);
  };

  const buildDelayRow = () => {
    const input = el("input", {
      type: "number",
      min: "0",
      max: String(MAX_NEXT_DELAY_S),
      step: "1",
      value: String(nextDelaySeconds),
    });
    input.addEventListener("change", () => {
      const seconds = Number.parseFloat(input.value);
      nextDelaySeconds = Number.isFinite(seconds) ? clampDelay(seconds) : DEFAULT_NEXT_DELAY_S;
      input.value = String(nextDelaySeconds);
      writeStorage(NEXT_DELAY_KEY, String(nextDelaySeconds));
    });
    return el("label", { className: "ogas-feature-row ogas-delay-row", title: "0 waits for your choice" }, [
      el("span", { textContent: "Go to the next scene after" }),
      input,
      el("span", { textContent: "s" }),
    ]);
  };

  const buildAboutRow = () => {
    const version = typeof GM_info === "undefined" ? "" : ` v${GM_info.script.version}`;
    const link = (textContent, href) => el("a", { textContent, href, target: "_blank", rel: "noopener" });
    return el("div", { className: "ogas-about" }, [
      `Working Auto${version} by `,
      link(AUTHOR.name, AUTHOR.url),
      " · ",
      link("Source", SOURCE_URL),
    ]);
  };

  const buildToolMenu = (templateButton, iconSvg, label, rows) => {
    const button = templateButton.cloneNode(true);
    button.type = "button";
    button.removeAttribute("aria-pressed");
    button.removeAttribute("title");
    const content = button.querySelector(".content") ?? button;
    const templateIcon = content.querySelector(".icon");
    const icon = el("span", { innerHTML: iconSvg }).firstElementChild;
    icon.setAttribute("class", templateIcon?.getAttribute("class") ?? "icon");
    content.replaceChildren(icon, ` ${label}`);

    const panel = el("div", { className: "ogas-vol-panel", hidden: true }, rows);
    const wrap = el("div", { className: "ogas-vol" }, [button, panel]);

    button.addEventListener("click", () => {
      panel.hidden = !panel.hidden;
    });
    document.addEventListener(
      "pointerdown",
      (event) => {
        if (!panel.hidden && !wrap.contains(event.target)) panel.hidden = true;
      },
      true,
    );
    wrap.addEventListener("keydown", (event) => event.stopPropagation());

    document.body.appendChild(wrap);
    return wrap;
  };

  const hideToolMenus = () => {
    for (const menu of [volumeControl, settingsControl]) if (menu) menu.style.display = "none";
  };

  const placeToolMenus = () => {
    const leftButtons = [...document.querySelectorAll(".controls.left .ctrl-btn")];
    const last = leftButtons.at(-1);
    if (!last) return hideToolMenus();
    ensureStyles();
    volumeControl ??= buildToolMenu(last, SPEAKER_ICON, "Volume", VOLUME_CHANNELS.map(buildVolumeRow));
    settingsControl ??= buildToolMenu(last, SETTINGS_ICON, "Settings", [
      ...FEATURES.map(buildFeatureRow),
      buildDelayRow(),
      buildAboutRow(),
    ]);
    const rect = last.getBoundingClientRect();
    const previous = leftButtons.at(-2)?.getBoundingClientRect();
    const gap = previous ? rect.left - previous.right : 3;
    let left = rect.right + gap;
    if (!on("volumeButton")) {
      volumeControl.style.display = "none";
      volumeControl.querySelector(".ogas-vol-panel").hidden = true;
    }
    for (const menu of on("volumeButton") ? [volumeControl, settingsControl] : [settingsControl]) {
      menu.style.display = "block";
      menu.style.top = `${rect.top}px`;
      menu.style.left = `${left}px`;
      left += menu.firstElementChild.getBoundingClientRect().width + gap;
    }
  };

  const buildSpeedControl = () => {
    const text = el("span", { textContent: speedLabel() });
    const button = el("button", {
      type: "button",
      className: "ogas-tool-btn ogas-speed-btn",
      title: "Auto speed (click to cycle, shift-click to go back)",
      innerHTML: SPEED_ICON,
    });
    button.append(text);
    button.addEventListener("click", (event) => cycleSpeed(event.shiftKey ? -1 : 1));
    const root = el("div", { className: "ogas-tools" }, [button]);
    document.body.appendChild(root);
    return { root, button, text };
  };

  const placeSpeedControl = (autoButton) => {
    if (!autoButton) {
      if (speedControl) speedControl.root.style.display = "none";
      return;
    }
    speedControl ??= buildSpeedControl();
    const { root, button } = speedControl;
    const rect = autoButton.getBoundingClientRect();
    const autoStyle = getComputedStyle(autoButton.querySelector(".content") ?? autoButton);
    const iconSize = autoButton.querySelector(".icon")?.offsetHeight;
    button.style.fontSize = autoStyle.fontSize;
    button.style.fontFamily = autoStyle.fontFamily;
    button.style.fontWeight = autoStyle.fontWeight;
    button.style.gap = autoStyle.gap;
    if (iconSize) button.style.setProperty("--ogas-icon", `${iconSize}px`);
    root.style.display = "flex";
    root.style.top = `${rect.top}px`;
    root.style.height = `${rect.height}px`;
    root.style.right = `${window.innerWidth - rect.left + 18}px`;
  };

  const paintAutoIcon = (button) => {
    const icon = button.querySelector(".icon");
    const content = button.querySelector(".content") ?? button;
    let dot = content.querySelector(".ogas-auto-dot");
    if (!enabled || !icon) {
      dot?.remove();
      return;
    }
    if (icon.src) icon.style.setProperty("--ogas-mask", `url("${icon.src}")`);
    if (!dot) {
      dot = el("span", { className: "ogas-auto-dot" });
      content.appendChild(dot);
    }
    dot.style.left = `${icon.offsetLeft + icon.offsetWidth / 2}px`;
    dot.style.top = `${icon.offsetTop + icon.offsetHeight / 2}px`;
  };

  const paintControls = () => {
    labelShortcutButtons();
    const autoButton = findAutoButton();
    if (autoButton) {
      ensureStyles();
      hintAutoButton(autoButton);
      autoButton.classList.toggle("ogas-auto-on", enabled);
      autoButton.setAttribute("aria-pressed", String(enabled));
      paintAutoIcon(autoButton);
    }
    placeSpeedControl(autoButton);
    placeToolMenus();
  };

  const setEnabled = (value) => {
    enabled = value;
    writeStorage(AUTO_KEY, value ? "1" : "0");
    textChangedAt = performance.now();
    paintControls();
  };
  const toggleAuto = () => setEnabled(!enabled);

  const advance = () => {
    const screen = sceneScreen();
    if (!screen) return;
    if (atFinalLine() && !leavingScene) return holdAtEnd();
    lastAdvanceAt = performance.now();
    textChangedAt = lastAdvanceAt;
    screen.click();
  };

  const waitWindow = (line, now) => {
    if (!line) {
      const start = Math.max(textChangedAt, lastBlockingEndAt);
      return { start, due: start + SETTINGS.linePauseMs };
    }
    const readingDone = textChangedAt + paced((line.length + SETTINGS.bonusChars) * SETTINGS.msPerChar);
    const voiced = on("waitForVoice") && lastVoiceStartAt >= textChangedAt - SETTINGS.tickMs;
    const voiceRemaining = voiced ? playingVoiceRemainingMs() : null;
    const voiceDone = !voiced ? 0 : voiceRemaining === null ? lastBlockingEndAt : now + voiceRemaining;
    const contentDone = Math.max(readingDone, voiceDone);
    return {
      start: textChangedAt,
      due: Math.max(contentDone + SETTINGS.linePauseMs, textChangedAt + SETTINGS.voiceGraceMs),
    };
  };

  const buildCountdown = () => {
    const bar = el("div", { className: "ogas-countdown-bar" });
    const label = el("span");
    const root = el("div", { className: "ogas-countdown" }, [bar, label]);
    document.body.appendChild(root);
    return { root, bar, label };
  };

  const paintCountdown = (line, now) => {
    const autoButton = findAutoButton();
    const visible = on("countdown") && enabled && inScene && !endHeld && !sceneLoading() && !skipping && !resumeBar && autoButton;
    if (!visible) {
      if (countdown) countdown.root.style.display = "none";
      return;
    }
    countdown ??= buildCountdown();
    const rect = autoButton.getBoundingClientRect();
    countdown.root.style.display = "flex";
    countdown.root.style.top = `${rect.bottom + 2}px`;
    countdown.root.style.left = `${rect.left}px`;
    countdown.root.style.width = `${rect.width}px`;

    if (cutscenePlaying()) {
      countdown.label.textContent = "Cutscene…";
      countdown.bar.style.width = "100%";
      return;
    }
    const { start, due } = waitWindow(line, now);
    const remaining = Math.max(0, due - now);
    countdown.label.textContent = `${Math.ceil(remaining / 1000)}s`;
    countdown.bar.style.width = `${(100 * remaining) / Math.max(1, due - start)}%`;
  };

  const tick = () => {
    paintTitle();
    paintControls();
    if (!sceneScreen()) {
      if (inScene) leaveScene();
      lastText = null;
      paintCountdown("", performance.now());
      return;
    }
    if (!inScene) enterScene();
    if (endHeld && !atFinalLine()) {
      endHeld = false;
      dismissEndPrompts();
    }

    const now = performance.now();
    if (sceneLoading()) {
      textChangedAt = now;
      paintCountdown("", now);
      return;
    }
    if (on("pauseWhenAway") && sceneUiAway()) {
      pausedAt ??= now;
      paintCountdown("", now);
      return;
    }
    if (pausedAt !== null) {
      const pausedFor = now - pausedAt;
      textChangedAt += pausedFor;
      lastBlockingEndAt = lastBlockingEndAt < pausedAt ? lastBlockingEndAt + pausedFor : now;
      pausedAt = null;
    }
    const line = currentLine();
    if (line !== lastText) {
      lastText = line;
      textChangedAt = now;
    }

    paintCountdown(line, now);
    if (!enabled || document.hidden || skipping || resumeBar) return;
    if (on("waitForVoice") ? mediaStillPlaying() : cutscenePlaying()) return;
    if (now < waitWindow(line, now).due || now - lastAdvanceAt < MIN_ADVANCE_GAP_MS) return;
    if (atFinalLine()) {
      if (!endHeld && !leavingScene) holdAtEnd();
      return;
    }
    advance();
  };

  const onClick = (event) => {
    const button = event.target.closest?.(".ctrl-btn");
    const label = button?.textContent.trim() ?? "";
    if (event.isTrusted && /^Skip/.test(label)) leaveRequestedAt = performance.now();
    if (isAutoLabel(label)) {
      event.stopPropagation();
      toggleAuto();
      return;
    }
    if (resumeBar && event.isTrusted && event.target.closest?.(".scenario")) startOver();
    const onScene = event.isTrusted && !button && event.target.closest?.(".scenario");
    if (onScene && atFinalLine() && !leavingScene) {
      consume(event);
      holdAtEnd();
    }
  };

  const onKeyDown = (event) => {
    if (event.key === "Escape") {
      leaveRequestedAt = performance.now();
      dismissEndPrompts();
    }
    if (!on("shortcuts") || event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
    if (isTyping(event.target)) return;
    if (pendingNext && event.key === " ") {
      consume(event);
      goToPendingNext();
      return;
    }
    if (!sceneScreen()) return;
    if (event.key === " ") {
      consume(event);
      if (resumeBar) resume(resumeBar.target);
      else if (!skipping) advance();
    } else if (event.key.toLowerCase() === "a") {
      toggleAuto();
    } else if (event.key.toLowerCase() === "l") {
      consume(event);
      toggleLog();
    } else if (event.key.toLowerCase() === "h") {
      consume(event);
      toggleHiddenUi();
    }
  };

  const COMMANDS = new Map([
    ["next", advance],
    ["back", goBackOneLine],
    ["auto", toggleAuto],
  ]);

  const onPopState = () => {
    leaveRequestedAt = performance.now();
    cancelPendingNext();
  };

  for (const type of ["pointerdown", "keydown"]) {
    document.addEventListener(type, (event) => event.isTrusted && wakeAudio(), true);
  }
  document.addEventListener("click", onClick, true);
  document.addEventListener("keydown", onKeyDown, true);
  document.addEventListener("ogas-gf2-command", (event) => COMMANDS.get(event.detail)?.());
  window.addEventListener("popstate", onPopState);
  new MutationObserver(countLine).observe(document, { subtree: true, childList: true, characterData: true });
  setInterval(tick, SETTINGS.tickMs);
})();
