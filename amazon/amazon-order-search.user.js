// ==UserScript==
// @name         Amazon.co.jp order search
// @namespace    https://github.com/xiankai/userscripts
// @version      0.3.1
// @description  Fuzzy, translated search across every Amazon.co.jp order, using Chrome's built-in Translator
// @author       xiankai
// @license      MIT
// @homepageURL  https://github.com/xiankai/userscripts
// @match        https://www.amazon.co.jp/your-orders/*
// @match        https://www.amazon.co.jp/gp/your-account/order-history*
// @match        https://www.amazon.co.jp/gp/css/order-history*
// @match        https://www.amazon.co.jp/-/*/your-orders/*
// @match        https://www.amazon.co.jp/-/*/gp/your-account/order-history*
// @match        https://www.amazon.co.jp/-/*/gp/css/order-history*
// @downloadURL  https://raw.githubusercontent.com/xiankai/userscripts/main/amazon/amazon-order-search.user.js
// @updateURL    https://raw.githubusercontent.com/xiankai/userscripts/main/amazon/amazon-order-search.user.js
// @noframes
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(() => {
  const STORE_KEY = 'amazon-order-search:v2';
  const FETCH_GAP_MS = 700;
  const PAGE_LOAD_TIMEOUT_MS = 30000;
  const RENDER_TIMEOUT_MS = 10000;
  const RENDER_SETTLE_MS = 500;
  const MAX_RESULTS = 100;
  const ORDER_ID = /\b(?:\d{3}|D\d{2})-\d{7}-\d{7}\b/;
  const JP_DATE = /(\d{4})年(\d{1,2})月(\d{1,2})日/;
  const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august',
    'september', 'october', 'november', 'december'];
  const MONTH_WORDS = [...MONTHS, 'sept', ...MONTHS.map(month => month.slice(0, 3))];
  const MONTH_NAME = `(${MONTH_WORDS.join('|')})\\.?(?![a-z])`;
  const EN_DATE_MONTH_FIRST = new RegExp(`\\b${MONTH_NAME} (\\d{1,2}),? (\\d{4})(?!\\d)`, 'i');
  const EN_DATE_DAY_FIRST = new RegExp(`(?<!\\d)(\\d{1,2}) ${MONTH_NAME},? (\\d{4})(?!\\d)`, 'i');
  const YEAR_SWITCH_TIMEOUT_MS = 8000;
  const ORDERS_PLACED = /(\d[\d,]*)\s+orders?\s+placed|(\d[\d,]*)\s*件の注文/i;
  const YEN = /[￥¥]\s?([\d,]+)/;
  const ASIN_HREF = /\/(?:dp|gp\/product)\/([A-Z0-9]{10})/;
  const YEAR_OPTION = /year-(\d{4})/;

  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const emptyStore = () => ({ items: {}, syncedYears: [], shortfalls: {}, lastSync: null });

  function loadStore() {
    try {
      return JSON.parse(localStorage.getItem(STORE_KEY)) ?? emptyStore();
    } catch {
      return emptyStore();
    }
  }

  const saveStore = store => localStorage.setItem(STORE_KEY, JSON.stringify(store));

  function yearFilterSelect(doc) {
    return [...doc.querySelectorAll('select')].find(select =>
      [...select.options].some(option => YEAR_OPTION.test(option.value)));
  }

  function historyYears() {
    const select = yearFilterSelect(document);
    const thisYear = new Date().getFullYear();
    const years = select
      ? [...select.options].map(o => Number(o.value.match(YEAR_OPTION)?.[1])).filter(Boolean)
      : Array.from({ length: thisYear - 1999 }, (_, i) => thisYear - i);
    return [...new Set(years)].sort((a, b) => b - a);
  }

  function yearUrlFromFilterForm(year) {
    const select = yearFilterSelect(document);
    const form = select?.form;
    if (!form) return `${location.pathname}?timeFilter=year-${year}`;
    const url = new URL(form.getAttribute('action') || location.pathname, location.href);
    const params = new URLSearchParams(new FormData(form));
    params.set(select.name, `year-${year}`);
    url.search = params.toString();
    return url.href;
  }

  const shownYear = doc => Number(yearFilterSelect(doc)?.value.match(YEAR_OPTION)?.[1]) || null;

  function ordersPlaced(doc) {
    const match = doc.body.innerText.match(ORDERS_PLACED);
    return match ? Number((match[1] ?? match[2]).replace(/,/g, '')) : null;
  }

  function nextPageUrl(doc) {
    return doc.querySelector('.a-pagination .a-last:not(.a-disabled) a[href]')?.href ?? null;
  }

  function orderCards(doc) {
    const cards = doc.querySelectorAll('.order-card, .js-order-card');
    return cards.length ? [...cards] : [...doc.querySelectorAll('.a-box-group.order')];
  }

  const isoDate = (year, month, day) => `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const monthNumber = name => MONTHS.findIndex(month => month.startsWith(name.slice(0, 3).toLowerCase())) + 1;

  function orderDate(text) {
    const japanese = text.match(JP_DATE);
    if (japanese) return isoDate(japanese[1], japanese[2], japanese[3]);
    const monthFirst = text.match(EN_DATE_MONTH_FIRST);
    if (monthFirst) return isoDate(monthFirst[3], monthNumber(monthFirst[1]), monthFirst[2]);
    const dayFirst = text.match(EN_DATE_DAY_FIRST);
    if (dayFirst) return isoDate(dayFirst[3], monthNumber(dayFirst[2]), dayFirst[1]);
    return null;
  }

  function productsIn(card) {
    const byAsin = new Map();
    for (const link of card.querySelectorAll('a[href]')) {
      const asin = link.getAttribute('href').match(ASIN_HREF)?.[1];
      if (!asin) continue;
      const product = byAsin.get(asin) ?? { asin, title: '', image: '' };
      const img = link.querySelector('img');
      const label = link.textContent.trim() || img?.alt?.trim() || '';
      if (label.length > product.title.length) product.title = label;
      product.image ||= img?.getAttribute('data-src') || img?.getAttribute('src') || '';
      byAsin.set(asin, product);
    }
    return [...byAsin.values()].filter(product => product.title);
  }

  function parseCard(card) {
    const text = card.textContent.replace(/\s+/g, ' ');
    const orderId = text.match(ORDER_ID)?.[0];
    if (!orderId) return [];
    const date = orderDate(text);
    const total = text.match(YEN)?.[1]?.replace(/,/g, '') ?? null;
    return productsIn(card).map(product => ({ ...product, orderId, date, total }));
  }

  async function waitUntil(condition, timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    while (!condition() && Date.now() < deadline) await sleep(250);
  }

  function hiddenFrame() {
    const frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    frame.style.cssText = 'position: fixed; left: 0; top: 0; width: 1280px; height: 6000px; opacity: 0; pointer-events: none; z-index: -1; border: 0;';
    document.body.append(frame);
    return frame;
  }

  function nextLoad(frame, timeoutMs) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timed out waiting for an order page to load')), timeoutMs);
      frame.addEventListener('load', () => { clearTimeout(timer); resolve(); }, { once: true });
    });
  }

  async function navigate(frame, url) {
    const loaded = nextLoad(frame, PAGE_LOAD_TIMEOUT_MS);
    frame.src = url;
    await loaded;
    if (frame.contentDocument.location.pathname.includes('/ap/signin')) {
      throw new Error('Amazon wants you to sign in again; do that, then sync');
    }
  }

  async function switchYearWithDropdown(frame, year) {
    const select = yearFilterSelect(frame.contentDocument);
    if (!select) return;
    const switched = nextLoad(frame, YEAR_SWITCH_TIMEOUT_MS);
    select.value = `year-${year}`;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    try {
      await switched;
    } catch {
      if (!select.form) return;
      const submitted = nextLoad(frame, PAGE_LOAD_TIMEOUT_MS);
      select.form.submit();
      await submitted;
    }
  }

  async function openYear(frame, year) {
    await navigate(frame, yearUrlFromFilterForm(year));
    if (shownYear(frame.contentDocument) === year) return;
    await switchYearWithDropdown(frame, year);
    const shown = shownYear(frame.contentDocument);
    if (shown !== year) throw new Error(`asked Amazon for ${year} but it showed ${shown ?? 'no year'}`);
  }

  const cardIsRendered = card => productsIn(card).length > 0;

  async function readRenderedPage(doc) {
    await waitUntil(() => orderCards(doc).some(cardIsRendered), RENDER_TIMEOUT_MS);
    await sleep(RENDER_SETTLE_MS);
    const cards = orderCards(doc);
    const items = cards.flatMap(parseCard);
    if (cards.length && !items.length) throw new Error(`found ${cards.length} orders but could not read any of them`);
    return items;
  }

  async function scrapeYear(year, onPage) {
    const frame = hiddenFrame();
    try {
      await openYear(frame, year);
      const expected = ordersPlaced(frame.contentDocument);
      const items = [];
      const seenOrders = new Set();
      for (let page = 1; ; page++) {
        const doc = frame.contentDocument;
        const fresh = (await readRenderedPage(doc)).filter(item => !seenOrders.has(item.orderId));
        fresh.forEach(item => seenOrders.add(item.orderId));
        items.push(...fresh);
        onPage(year, page, items.length);
        const next = nextPageUrl(doc);
        if (!next || !fresh.length) return { items, ordersRead: seenOrders.size, expected };
        await sleep(FETCH_GAP_MS);
        await navigate(frame, next);
      }
    } finally {
      frame.remove();
    }
  }

  async function makeTranslator(sourceLanguage, targetLanguage, allowDownload, onProgress) {
    const api = self.Translator;
    if (!api) return null;
    const availability = await api.availability({ sourceLanguage, targetLanguage });
    if (availability === 'unavailable') return null;
    if (availability !== 'available' && !allowDownload) return null;
    return api.create({
      sourceLanguage,
      targetLanguage,
      monitor: m => m.addEventListener('downloadprogress', e => onProgress(e.loaded)),
    });
  }

  async function translators(allowDownload, onProgress) {
    const [toEnglish, toJapanese] = await Promise.all([
      makeTranslator('ja', 'en', allowDownload, onProgress),
      makeTranslator('en', 'ja', allowDownload, onProgress),
    ]);
    return { toEnglish, toJapanese };
  }

  async function translateMissing(store, toEnglish, onProgress) {
    const pending = Object.values(store.items).filter(item => item.titleEn === undefined);
    for (const [done, item] of pending.entries()) {
      try {
        item.titleEn = await toEnglish.translate(item.title.slice(0, 400));
      } catch {
        item.titleEn = '';
      }
      if (done % 25 === 24) saveStore(store);
      onProgress(done + 1, pending.length);
    }
    saveStore(store);
  }

  const KATAKANA = /[ァ-ヶ]/g;
  const toHiragana = s => s.replace(KATAKANA, c => String.fromCharCode(c.charCodeAt(0) - 0x60));

  function normalize(text) {
    return toHiragana(text.normalize('NFKC').toLowerCase())
      .replace(/ー/g, '')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
  }

  const isAscii = s => /^[\x00-\x7f]+$/.test(s);

  function editDistance(a, b) {
    const rows = Array.from({ length: a.length + 1 }, (_, i) => [i]);
    for (let j = 1; j <= b.length; j++) rows[0][j] = j;
    for (let i = 1; i <= a.length; i++) {
      for (let j = 1; j <= b.length; j++) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + cost);
        const swapped = i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1];
        if (swapped) rows[i][j] = Math.min(rows[i][j], rows[i - 2][j - 2] + 1);
      }
    }
    return rows[a.length][b.length];
  }

  function bigramOverlap(token, haystack) {
    const bigrams = Array.from({ length: token.length - 1 }, (_, i) => token.slice(i, i + 2));
    return bigrams.filter(bigram => haystack.includes(bigram)).length / bigrams.length;
  }

  function typoTolerance(token) {
    if (token.length >= 8) return 2;
    if (token.length >= 4) return 1;
    return 0;
  }

  function tokenScore(token, entry) {
    if (entry.haystack.includes(token)) return 3;
    if (isAscii(token)) {
      const limit = typoTolerance(token);
      const close = limit && entry.words.some(word =>
        Math.abs(word.length - token.length) <= limit && editDistance(word, token) <= limit);
      return close ? 2 : 0;
    }
    if (token.length < 2) return 0;
    const overlap = bigramOverlap(token, entry.haystack);
    return overlap >= 0.6 ? 2 * overlap : 0;
  }

  function queryScore(tokens, entry, requiredShare) {
    const scores = tokens.map(token => tokenScore(token, entry));
    const matched = scores.filter(Boolean).length;
    return matched / tokens.length >= requiredShare ? scores.reduce((a, b) => a + b, 0) : 0;
  }

  function buildIndex(store) {
    return Object.values(store.items).map(item => {
      const haystack = normalize(`${item.title} ${item.titleEn ?? ''}`);
      return { item, haystack, words: haystack.split(' ') };
    });
  }

  function search(index, query, translatedQuery) {
    const tokens = normalize(query).split(' ').filter(Boolean);
    if (!tokens.length) return [];
    const translatedTokens = translatedQuery ? normalize(translatedQuery).split(' ').filter(Boolean) : [];
    return index
      .map(entry => ({
        entry,
        score: Math.max(
          queryScore(tokens, entry, 1),
          translatedTokens.length ? 0.8 * queryScore(translatedTokens, entry, 0.5) : 0,
        ),
      }))
      .filter(hit => hit.score > 0)
      .sort((a, b) => b.score - a.score || (b.entry.item.date ?? '').localeCompare(a.entry.item.date ?? ''))
      .slice(0, MAX_RESULTS)
      .map(hit => hit.entry.item);
  }

  const escapeHtml = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  const yen = n => (n ? `¥${Number(n).toLocaleString('ja-JP')}` : '');

  const STYLES = `
    :host { all: initial; font-family: system-ui, sans-serif; }
    .toggle { position: fixed; right: 20px; bottom: 20px; z-index: 2147483646; padding: 10px 14px;
      border-radius: 20px; border: 0; background: #232f3e; color: #fff; font-size: 14px; cursor: pointer;
      box-shadow: 0 2px 8px rgba(0,0,0,.3); }
    .toggle[hidden] { display: none; }
    .panel { position: fixed; top: 0; right: 0; bottom: 0; width: min(520px, 100vw); z-index: 2147483647;
      background: #fff; color: #111; box-shadow: -4px 0 16px rgba(0,0,0,.2); display: flex; flex-direction: column; }
    .panel[hidden] { display: none; }
    header { padding: 14px 16px; border-bottom: 1px solid #ddd; display: grid; gap: 8px; }
    .row { display: flex; gap: 8px; align-items: center; }
    input { flex: 1; font-size: 16px; padding: 8px 10px; border: 1px solid #888; border-radius: 6px; }
    button.action { font-size: 13px; padding: 6px 10px; border-radius: 6px; border: 1px solid #888;
      background: #f3f3f3; cursor: pointer; }
    button.action:disabled { opacity: .5; cursor: default; }
    .status { font-size: 12px; color: #555; }
    ol { list-style: none; margin: 0; padding: 0; overflow-y: auto; flex: 1; }
    li { display: flex; gap: 10px; padding: 10px 16px; border-bottom: 1px solid #eee; }
    li img { width: 56px; height: 56px; object-fit: contain; flex: none; }
    .title { font-size: 14px; color: #0f1111; text-decoration: none; display: -webkit-box;
      -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .title:hover { color: #c7511f; text-decoration: underline; }
    .english { font-size: 12px; color: #666; margin-top: 2px; display: -webkit-box;
      -webkit-line-clamp: 1; -webkit-box-orient: vertical; overflow: hidden; }
    .meta { font-size: 12px; color: #555; margin-top: 4px; }
    .meta a { color: #007185; }
    .empty { padding: 24px 16px; color: #666; font-size: 14px; }
  `;

  const PANEL_HTML = `
    <style>${STYLES}</style>
    <button class="toggle" type="button">Smart search</button>
    <section class="panel" hidden>
      <header>
        <div class="row">
          <input type="search" placeholder="Search orders (English or 日本語, typos OK)" autocomplete="off">
          <button class="action close" type="button" title="Close (Esc)">✕</button>
        </div>
        <div class="row">
          <button class="action sync" type="button">Sync new orders</button>
          <button class="action resync" type="button">Resync everything</button>
        </div>
        <div class="status"></div>
      </header>
      <ol></ol>
    </section>
  `;

  const HEADER_TOGGLE_STYLES = `
    :host { all: initial; }
    button { font: 600 15px system-ui, sans-serif; padding: 10px 22px; border-radius: 999px; cursor: pointer;
      border: 2px solid #232f3e; background: #fff; color: #232f3e; }
    button:hover { background: #f0f2f2; }
  `;
  const ORDER_SEARCH_INPUT = 'input[name="search"], #searchOrdersInput, input[placeholder*="orders" i], input[placeholder*="注文"]';

  function headerPlacement() {
    const form = document.querySelector(ORDER_SEARCH_INPUT)?.closest('form');
    const heading = document.querySelector('h1');
    if (!form || !heading) return null;
    let column = form;
    while (column.parentElement && !column.parentElement.contains(heading)) column = column.parentElement;
    const row = column.parentElement;
    if (!row) return null;
    if (getComputedStyle(row).display.includes('flex')) {
      return { before: column, hostStyle: 'flex: 1; display: flex; justify-content: center; align-items: center;' };
    }
    return { before: form, hostStyle: 'display: inline-block; margin-right: 12px; vertical-align: middle;' };
  }

  function mountHeaderToggle(onClick) {
    const placement = headerPlacement();
    if (!placement) return false;
    const host = document.createElement('div');
    host.style.cssText = placement.hostStyle;
    placement.before.before(host);
    const root = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = HEADER_TOGGLE_STYLES;
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Smart search';
    button.addEventListener('click', onClick);
    root.append(style, button);
    return true;
  }

  function resultHtml(item) {
    const details = `/gp/your-account/order-details?orderID=${encodeURIComponent(item.orderId)}`;
    return `
      <li>
        ${item.image ? `<img src="${escapeHtml(item.image)}" alt="" loading="lazy">` : ''}
        <div>
          <a class="title" href="/dp/${escapeHtml(item.asin)}" target="_blank" rel="noopener">${escapeHtml(item.title)}</a>
          ${item.titleEn ? `<div class="english">${escapeHtml(item.titleEn)}</div>` : ''}
          <div class="meta">${escapeHtml(item.date ?? '')} · order ${escapeHtml(yen(item.total))} ·
            <a href="${details}" target="_blank" rel="noopener">注文詳細</a></div>
        </div>
      </li>`;
  }

  function mount() {
    const host = document.createElement('div');
    document.body.append(host);
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = PANEL_HTML;
    const $ = selector => root.querySelector(selector);
    const panel = $('.panel');
    const input = $('input');
    const status = $('.status');
    const list = $('ol');
    const syncButtons = [$('.sync'), $('.resync')];

    let store = loadStore();
    let index = buildIndex(store);
    let tools = { toEnglish: null, toJapanese: null };
    let querySerial = 0;

    function describeStore() {
      const items = Object.values(store.items);
      if (!items.length) return 'No orders indexed yet. Press "Sync new orders".';
      const years = store.syncedYears.slice().sort();
      const untranslated = items.filter(item => item.titleEn === undefined).length;
      const parts = [
        `${items.length.toLocaleString()} items, ${years[0]}–${years[years.length - 1]}`,
        store.lastSync && `synced ${store.lastSync.slice(0, 10)}`,
        untranslated && `${untranslated} not yet translated`,
        ...Object.entries(store.shortfalls ?? {}).map(([year, read]) => `${year}: only ${read} read`),
        !self.Translator && 'Chrome Translator API unavailable: English search covers original titles only',
      ];
      return parts.filter(Boolean).join(' · ');
    }

    function render(results) {
      if (!input.value.trim()) {
        list.innerHTML = '';
        return;
      }
      list.innerHTML = results.length
        ? results.map(resultHtml).join('')
        : '<div class="empty">No matching orders.</div>';
    }

    async function runQuery() {
      const serial = ++querySerial;
      const query = input.value;
      render(search(index, query));
      if (!tools.toJapanese || !isAscii(query.trim()) || !query.trim()) return;
      const translated = await tools.toJapanese.translate(query).catch(() => '');
      if (serial === querySerial && translated) render(search(index, query, translated));
    }

    async function sync(everything) {
      syncButtons.forEach(button => { button.disabled = true; });
      try {
        let downloaded = 0;
        const pendingTools = translators(true, loaded => { downloaded = loaded; })
          .catch(() => ({ toEnglish: null, toJapanese: null }));
        if (everything) store.syncedYears = [];
        const years = historyYears();
        const todo = years.filter(year => year === years[0] || !store.syncedYears.includes(year));
        store.shortfalls ??= {};
        for (const year of todo) {
          const { items, ordersRead, expected } = await scrapeYear(year, (y, page, count) => {
            status.textContent = `Reading ${y}, page ${page} (${count} items)…`;
          });
          if (expected && ordersRead < expected) store.shortfalls[year] = `${ordersRead} of ${expected} orders`;
          else delete store.shortfalls[year];
          for (const item of items) {
            const key = `${item.orderId}:${item.asin}`;
            store.items[key] = { ...item, titleEn: store.items[key]?.titleEn };
          }
          if (!store.syncedYears.includes(year)) store.syncedYears.push(year);
          saveStore(store);
          await sleep(FETCH_GAP_MS);
        }
        if (!Object.keys(store.items).length) {
          throw new Error('found no orders: the order page layout was not recognised');
        }
        store.lastSync = new Date().toISOString();
        saveStore(store);
        index = buildIndex(store);
        runQuery();
        status.textContent = 'Waiting for Chrome translation model…';
        const waiting = setInterval(() => {
          status.textContent = `Downloading Chrome translation model… ${Math.round(downloaded * 100)}%`;
        }, 1000);
        tools = await pendingTools.finally(() => clearInterval(waiting));
        if (tools.toEnglish) {
          await translateMissing(store, tools.toEnglish, (done, total) => {
            status.textContent = `Translating titles ${done}/${total}…`;
          });
        }
        index = buildIndex(store);
        status.textContent = describeStore();
        runQuery();
      } catch (error) {
        status.textContent = `Sync stopped: ${error.message}`;
      } finally {
        syncButtons.forEach(button => { button.disabled = false; });
      }
    }

    function open() {
      panel.hidden = false;
      status.textContent = describeStore();
      input.focus();
      translators(false, () => {}).then(found => { tools = found; }).catch(() => {});
    }

    const togglePanel = () => (panel.hidden ? open() : (panel.hidden = true));
    $('.toggle').addEventListener('click', togglePanel);
    $('.toggle').hidden = mountHeaderToggle(togglePanel);
    $('.close').addEventListener('click', () => { panel.hidden = true; });
    $('.sync').addEventListener('click', () => sync(false));
    $('.resync').addEventListener('click', () => sync(true));
    input.addEventListener('input', runQuery);
    root.addEventListener('keydown', event => {
      if (event.key === 'Escape') panel.hidden = true;
    });
  }

  mount();
})();
