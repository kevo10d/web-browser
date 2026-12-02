(() => {
'use strict';
const $ = s => document.querySelector(s);
const LOAD_TIMEOUT_MS = 12000;

/* ---------- storage ---------- */
const store = {
  get(k, d) { try { const v = localStorage.getItem('wb.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('wb.' + k, JSON.stringify(v)); } catch {} }
};
let bookmarks = store.get('bookmarks', []);
let history = store.get('history', []);
let engineId = store.get('engine', 'bing');

const ENGINES = {
  bing:   { name: 'Bing',               url: 'https://www.bing.com/search?q=%s' },
  wiki:   { name: 'Wikipedia',          url: 'https://en.wikipedia.org/w/index.php?search=%s' },
  searx:  { name: 'SearXNG',            url: 'https://searx.be/search?q=%s' },
  google: { name: 'Google (may show CAPTCHA)', url: 'https://www.google.com/search?q=%s&igu=1' }
};
if (!ENGINES[engineId]) engineId = 'bing';

/* Sites known to refuse being shown inside a frame (X-Frame-Options / CSP frame-ancestors). */
const BLOCKED = [
  'google.com', 'youtube.com', 'youtu.be', 'x.com', 'twitter.com', 'facebook.com', 'instagram.com', 'linkedin.com',
  'github.com', 'reddit.com', 'amazon.com', 'amazon.co.uk', 'netflix.com', 'bbc.com', 'bbc.co.uk', 'nytimes.com',
  'stackoverflow.com', 'stackexchange.com', 'developer.mozilla.org', 'duckduckgo.com', 'openstreetmap.org', 'tiktok.com',
  'twitch.tv', 'paypal.com', 'apple.com', 'microsoft.com', 'live.com', 'outlook.com', 'office.com', 'wikihow.com', 'timeanddate.com',
  'nasa.gov', 'cnn.com', 'whatsapp.com', 'discord.com', 'pinterest.com', 'spotify.com', 'ebay.com', 'zoom.us', 'dropbox.com',
  'medium.com', 'quora.com', 'imdb.com', 'yahoo.com', 'icloud.com', 'gmail.com', 'ecosia.org', 'startpage.com', 'mojeek.com', 'brave.com'
];
function hostBlocked(u) {
  const h = u.hostname.replace(/^www\./, '');
  if (h === 'bing.com') return !u.pathname.startsWith('/search') && !u.pathname.startsWith('/images') && !u.pathname.startsWith('/videos') && !u.pathname.startsWith('/news') && !u.pathname.startsWith('/maps');
  if (h === 'youtube.com' || h === 'youtube-nocookie.com') return !u.pathname.startsWith('/embed/');
  return BLOCKED.some(b => h === b || h.endsWith('.' + b));
}

/* ---------- url handling ---------- */
function searchUrl(q) { return ENGINES[engineId].url.replace('%s', encodeURIComponent(q)); }

function resolveInput(raw) {
  const s = raw.trim();
  if (!s) return 'about:start';
  if (/^about:(start|history|bookmarks)$/i.test(s)) return s.toLowerCase();
  if (/^(javascript|data|vbscript|blob|file):/i.test(s)) return searchUrl(s);
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) { try { return new URL(s).href; } catch { return searchUrl(s); } }
  if (!/\s/.test(s) && (/^localhost(:\d+)?(\/|$)/i.test(s) || /^\d{1,3}(\.\d{1,3}){3}(:\d+)?(\/|$)/.test(s) || /^[^\s/?#]+\.[a-z]{2,}(:\d+)?([/?#]|$)/i.test(s))) {
    try { return new URL('https://' + s).href; } catch {}
  }
  return searchUrl(s);
}

/* Rewrites that make popular pages frameable. */
function rewrite(href) {
  let u; try { u = new URL(href); } catch { return href; }
  const h = u.hostname.replace(/^www\.|^m\./, '');
  if (h === 'youtube.com' || h === 'music.youtube.com') {
    let id = null;
    if (u.pathname === '/watch') id = u.searchParams.get('v');
    else { const m = u.pathname.match(/^\/(shorts|live|v)\/([\w-]{6,})/); if (m) id = m[2]; }
    const list = u.searchParams.get('list');
    if (id) return 'https://www.youtube.com/embed/' + id + (list ? '?list=' + encodeURIComponent(list) : '');
    if (u.pathname === '/playlist' && list) return 'https://www.youtube.com/embed/videoseries?list=' + encodeURIComponent(list);
  }
  if (h === 'youtu.be') { const id = u.pathname.slice(1).split('/')[0]; if (id) return 'https://www.youtube.com/embed/' + id; }
  if (h === 'google.com' && u.pathname === '/search' && engineId !== 'google') {
    const q = u.searchParams.get('q'); if (q) return searchUrl(q);
  }
  return href;
}

function hostOf(href) { try { return new URL(href).hostname.replace(/^www\./, ''); } catch { return href; } }
function titleFor(href) {
  if (href === 'about:start') return 'New Tab';
  if (href === 'about:history') return 'History';
  if (href === 'about:bookmarks') return 'Bookmarks';
  try {
    const u = new URL(href);
    if (/wikipedia\.org$/.test(u.hostname) && u.pathname.startsWith('/wiki/')) return decodeURIComponent(u.pathname.slice(6)).replace(/_/g, ' ') + ' – Wikipedia';
    if (u.pathname.startsWith('/embed/') && /youtube/.test(u.hostname)) return 'YouTube video';
    const q = u.searchParams.get('q') || u.searchParams.get('search');
    if (q && /search/.test(u.pathname)) return q + ' – search';
    return u.hostname.replace(/^www\./, '');
  } catch { return href; }
}

/* ---------- tabs ---------- */
const tabs = [];
let active = null;
let nextId = 1;

function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v);
  }
  for (const c of kids) if (c != null) e.append(c);
  return e;
}

function newTab(input = 'about:start', { background = false } = {}) {
  const view = el('div', { class: 'view' });
  const tab = { id: nextId++, view, hist: [], idx: -1, url: 'about:start', title: 'New Tab', iframe: null, page: null, blocked: null, timer: null, loading: false, loaded: false };
  view.append(tab.blocked = el('div', { class: 'blocked', hidden: '' }));
  $('#views').append(view);
  tabs.push(tab);
  navigate(tab, input, { lazy: background });
  if (!background) activate(tab);
  renderTabs(); saveTabs();
  return tab;
}

function activate(tab) {
  active = tab;
  tabs.forEach(t => t.view.classList.toggle('active', t === tab));
  if (!tab.loaded) loadCurrent(tab);
  renderTabs(); syncChrome(); saveTabs();
}

function closeTab(tab) {
  const i = tabs.indexOf(tab);
  if (i < 0) return;
  clearTimeout(tab.timer);
  tab.view.remove();
  tabs.splice(i, 1);
  if (!tabs.length) { newTab('about:start'); return; }
  if (active === tab) activate(tabs[Math.min(i, tabs.length - 1)]);
  renderTabs(); saveTabs();
}

function renderTabs() {
  const box = $('#tabs');
  box.textContent = '';
  for (const t of tabs) {
    const node = el('div', { class: 'tab' + (t === active ? ' active' : ''), role: 'tab', title: t.url, onclick: () => activate(t) },
      el('span', { class: 't', text: t.loading ? 'Loading… ' + t.title : t.title }),
      el('button', { class: 'x', 'aria-label': 'Close tab', title: 'Close tab', text: '×', onclick: e => { e.stopPropagation(); closeTab(t); } }));
    node.addEventListener('auxclick', e => { if (e.button === 1) closeTab(t); });
    box.append(node);
    if (t === active) requestAnimationFrame(() => node.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
  }
}

function saveTabs() {
  store.set('tabs', { urls: tabs.map(t => t.url), active: tabs.indexOf(active) });
}

/* ---------- navigation ---------- */
function navigate(tab, input, { push = true, lazy = false } = {}) {
  let url = resolveInput(input);
  if (!url.startsWith('about:')) url = rewrite(url);
  if (push) {
    tab.hist = tab.hist.slice(0, tab.idx + 1);
    if (tab.hist[tab.hist.length - 1] !== url) tab.hist.push(url);
    tab.idx = tab.hist.length - 1;
  }
  tab.url = url;
  tab.title = titleFor(url);
  tab.loaded = false;
  if (!lazy || tab === active) loadCurrent(tab);
  if (tab === active) syncChrome();
  renderTabs(); saveTabs();
}

function clearFrame(tab) {
  clearTimeout(tab.timer); tab.timer = null;
  if (tab.iframe) { tab.iframe.src = 'about:blank'; tab.iframe.remove(); tab.iframe = null; }
  if (tab.page) { tab.page.remove(); tab.page = null; }
  tab.blocked.hidden = true; tab.blocked.textContent = '';
  tab.loading = false;
}

function loadCurrent(tab) {
  clearFrame(tab);
  tab.loaded = true;
  const url = tab.url;
  if (url.startsWith('about:')) {
    tab.page = renderInternal(tab, url);
    tab.view.append(tab.page);
    setLoading(tab, false);
    return;
  }
  let u; try { u = new URL(url); } catch { return; }
  if (!/^https?:$/.test(u.protocol)) return;
  recordHistory(url, tab.title);
  if (hostBlocked(u)) { showBlocked(tab, url, 'known'); return; }
  startFrame(tab, url);
}

function startFrame(tab, url) {
  clearFrame(tab);
  tab.loaded = true;
  const f = el('iframe', {
    allow: 'fullscreen; autoplay; picture-in-picture; clipboard-write; encrypted-media; geolocation; web-share',
    allowfullscreen: '', referrerpolicy: 'strict-origin-when-cross-origin', title: tab.title
  });
  f.addEventListener('load', () => { if (tab.iframe === f) { clearTimeout(tab.timer); setLoading(tab, false); } });
  tab.iframe = f;
  tab.view.prepend(f);
  setLoading(tab, true);
  tab.timer = setTimeout(() => { if (tab.iframe === f && tab.loading) showBlocked(tab, url, 'slow'); }, LOAD_TIMEOUT_MS);
  f.src = url;
}

function setLoading(tab, on) {
  tab.loading = on;
  if (tab === active) {
    const bar = $('#loadbar');
    bar.classList.remove('on'); void bar.offsetWidth;
    if (on) bar.classList.add('on');
  }
  renderTabs();
}

function showBlocked(tab, url, reason) {
  const known = reason === 'known';
  if (known && tab.iframe) { tab.iframe.remove(); tab.iframe = null; }
  clearTimeout(tab.timer);
  setLoading(tab, false);
  const host = hostOf(url);
  const p = tab.blocked;
  p.textContent = '';
  p.append(el('div', { class: 'card' },
    el('div', { class: 'big', text: known ? '🚫' : '⏳' }),
    el('h2', { text: known ? "This site can't be shown here" : 'This page is taking a while' }),
    el('p', {}, el('span', { class: 'host', text: host }),
      document.createTextNode(known
        ? ' doesn\u2019t allow itself to be displayed inside another page (X-Frame-Options / CSP), so it would only show a blank frame. Open it in a normal browser tab instead.'
        : ' hasn\u2019t finished loading. It may be slow, or it may refuse to be shown inside another page. You can keep waiting or open it in a new tab.')),
    el('div', { class: 'row' },
      el('button', { class: 'btn primary', text: 'Open in new tab ↗', onclick: () => openExternal(url) }),
      known ? el('button', { class: 'btn', text: 'Try anyway', onclick: () => startFrame(tab, url) })
            : el('button', { class: 'btn', text: 'Keep waiting', onclick: () => { p.hidden = true; } }),
      el('button', { class: 'btn', text: 'Home', onclick: () => navigate(tab, 'about:start') }))));
  p.hidden = false;
}

function openExternal(url) {
  const w = window.open(url, '_blank', 'noopener');
  if (!w) toast('Pop-up blocked – allow pop-ups for this site, then try again.');
}

function reload(tab) {
  if (tab.url.startsWith('about:')) loadCurrent(tab); else loadCurrent(tab);
}
function go(tab, delta) {
  const i = tab.idx + delta;
  if (i < 0 || i >= tab.hist.length) return;
  tab.idx = i; tab.url = tab.hist[i]; tab.title = titleFor(tab.url);
  loadCurrent(tab); syncChrome(); renderTabs(); saveTabs();
}

/* ---------- chrome sync ---------- */
function syncChrome() {
  const t = active; if (!t) return;
  const input = $('#url');
  if (document.activeElement !== input) input.value = t.url.startsWith('about:') ? '' : t.url;
  $('#back').disabled = t.idx <= 0;
  $('#fwd').disabled = t.idx >= t.hist.length - 1;
  $('#lock').textContent = t.url.startsWith('https:') ? '🔒' : (t.url.startsWith('about:') ? '⌂' : '⚠');
  $('#external').disabled = t.url.startsWith('about:');
  $('#star').disabled = t.url.startsWith('about:');
  const bm = isBookmarked(t.url);
  $('#star').textContent = bm ? '★' : '☆';
  $('#star').classList.toggle('on', bm);
  document.title = t.title + ' – Web Browser';
  renderBookmarks();
}

/* ---------- bookmarks & history ---------- */
function isBookmarked(u) { return bookmarks.some(b => b.u === u); }
function toggleBookmark() {
  const t = active; if (!t || t.url.startsWith('about:')) return;
  if (isBookmarked(t.url)) { bookmarks = bookmarks.filter(b => b.u !== t.url); toast('Bookmark removed'); }
  else { bookmarks.push({ u: t.url, t: t.title }); toast('Bookmarked'); }
  store.set('bookmarks', bookmarks); syncChrome();
}
function renderBookmarks() {
  const bar = $('#bookmarks'); bar.textContent = '';
  for (const b of bookmarks) bar.append(el('button', { class: 'bm', title: b.u, text: b.t, onclick: () => navigate(active, b.u) }));
}
function recordHistory(u, t) {
  if (history.length && history[0].u === u) return;
  history.unshift({ u, t, ts: Date.now() });
  if (history.length > 500) history.length = 500;
  store.set('history', history);
}

/* ---------- internal pages ---------- */
const QUICK = [
  { n: 'Wikipedia', u: 'https://en.wikipedia.org/', c: '#3a3f4b', i: 'W' },
  { n: 'Bing', u: 'https://www.bing.com/search?q=news', c: '#0c8484', i: 'b' },
  { n: 'Hacker News', u: 'https://hn.algolia.com/', c: '#ff6600', i: 'Y' },
  { n: 'Internet Archive', u: 'https://archive.org/', c: '#5b6575', i: 'IA' },
  { n: 'xkcd', u: 'https://xkcd.com/', c: '#6e7bff', i: 'x' },
  { n: 'Open-Meteo', u: 'https://open-meteo.com/', c: '#2a9d8f', i: '☀' },
  { n: 'Weather.gov', u: 'https://www.weather.gov/', c: '#2b6cb0', i: '☁' },
  { n: 'Lobsters', u: 'https://lobste.rs/', c: '#a3201f', i: 'L' },
  { n: 'YouTube video', u: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', c: '#e62117', i: '▶' },
  { n: 'Example', u: 'https://example.com/', c: '#556', i: 'e' }
];
const EXTERNAL = [
  { n: 'Google', u: 'https://www.google.com/', c: '#4285f4', i: 'G' },
  { n: 'YouTube', u: 'https://www.youtube.com/', c: '#e62117', i: '▶' },
  { n: 'X', u: 'https://x.com/', c: '#111', i: 'X' },
  { n: 'Facebook', u: 'https://www.facebook.com/', c: '#1877f2', i: 'f' },
  { n: 'GitHub', u: 'https://github.com/', c: '#30363d', i: '⌥' }
];

function tile(item, tab, external) {
  return el('button', { class: 'tile', onclick: () => external ? openExternal(item.u) : navigate(tab, item.u) },
    el('span', { class: 'ic', text: item.i, style: 'background:' + item.c }),
    el('span', { class: 'n', text: item.n }),
    external ? el('span', { class: 'ext', text: 'opens in new tab ↗' }) : null);
}

function renderInternal(tab, url) {
  const page = el('div', { class: 'page' });
  const wrap = el('div', { class: 'wrap' });
  page.append(wrap);
  if (url === 'about:start') {
    wrap.classList.add('start');
    const input = el('input', { type: 'search', placeholder: 'Search with ' + ENGINES[engineId].name + ' or enter an address', 'aria-label': 'Search', enterkeyhint: 'search', autocapitalize: 'off', autocorrect: 'off' });
    wrap.append(el('h1', { text: 'Web Browser' }),
      el('form', { onsubmit: e => { e.preventDefault(); if (input.value.trim()) navigate(tab, input.value); } }, input, el('button', { type: 'submit', text: 'Go' })));
    if (window.BUILTIN_APPS && window.BUILTIN_APPS.length) {
      wrap.append(el('h2', { class: 'sec', text: 'Apps' }));
      const g = el('div', { class: 'tiles' });
      for (const a of window.BUILTIN_APPS) g.append(el('a', { class: 'tile', href: a.url, style: 'text-decoration:none;color:inherit' }, el('span', { class: 'ic', text: a.icon || '◆', style: 'background:#5b9dff' }), el('span', { class: 'n', text: a.name })));
      wrap.append(g);
    }
    wrap.append(el('h2', { class: 'sec', text: 'Quick links' }));
    const g1 = el('div', { class: 'tiles' }); QUICK.forEach(q => g1.append(tile(q, tab, false))); wrap.append(g1);
    wrap.append(el('h2', { class: 'sec', text: 'Sites that block embedding' }));
    const g2 = el('div', { class: 'tiles' }); EXTERNAL.forEach(q => g2.append(tile(q, tab, true))); wrap.append(g2);
    wrap.append(el('p', { class: 'note', text: 'Pages open inside this browser. Some big sites refuse to be framed – those open in a new tab instead.' }));
    if (matchMedia('(hover:hover)').matches) setTimeout(() => input.focus(), 50);
  } else if (url === 'about:history') {
    wrap.classList.add('list');
    wrap.append(el('div', { class: 'head' }, el('h1', { text: 'History' }),
      el('button', { text: 'Clear all', onclick: () => { history = []; store.set('history', history); loadCurrent(tab); } })));
    if (!history.length) wrap.append(el('div', { class: 'empty', text: 'No history yet.' }));
    let lastDay = '';
    history.forEach((h, i) => {
      const day = new Date(h.ts).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
      if (day !== lastDay) { wrap.append(el('div', { class: 'date', text: day })); lastDay = day; }
      wrap.append(el('div', { class: 'item' },
        el('a', { onclick: () => navigate(tab, h.u) }, el('div', { class: 'a1', text: h.t }), el('div', { class: 'a2', text: h.u })),
        el('button', { class: 'rm', 'aria-label': 'Remove', text: '×', onclick: () => { history.splice(i, 1); store.set('history', history); loadCurrent(tab); } })));
    });
  } else if (url === 'about:bookmarks') {
    wrap.classList.add('list');
    wrap.append(el('div', { class: 'head' }, el('h1', { text: 'Bookmarks' })));
    if (!bookmarks.length) wrap.append(el('div', { class: 'empty', text: 'No bookmarks yet. Open a page and tap ☆ in the address bar.' }));
    bookmarks.forEach((b, i) => wrap.append(el('div', { class: 'item' },
      el('a', { onclick: () => navigate(tab, b.u) }, el('div', { class: 'a1', text: b.t }), el('div', { class: 'a2', text: b.u })),
      el('button', { class: 'rm', 'aria-label': 'Remove bookmark', text: '×', onclick: () => { bookmarks.splice(i, 1); store.set('bookmarks', bookmarks); loadCurrent(tab); syncChrome(); } }))));
  }
  return page;
}

/* ---------- ui bits ---------- */
let toastTimer;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 2600);
}

let deferredInstall = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredInstall = e; });

function init() {
  $('#newtab').onclick = () => { newTab('about:start'); };
  $('#back').onclick = () => go(active, -1);
  $('#fwd').onclick = () => go(active, +1);
  $('#reload').onclick = () => reload(active);
  $('#home').onclick = () => navigate(active, 'about:start');
  $('#star').onclick = toggleBookmark;
  $('#external').onclick = () => { if (!active.url.startsWith('about:')) openExternal(active.url); };
  $('#omni').addEventListener('submit', e => { e.preventDefault(); const v = $('#url').value; $('#url').blur(); navigate(active, v); });
  $('#url').addEventListener('focus', e => e.target.select());
  $('#url').addEventListener('blur', syncChrome);

  const sel = $('#engine');
  for (const [id, e] of Object.entries(ENGINES)) sel.append(el('option', { value: id, text: e.name }));
  sel.value = engineId;
  sel.onchange = () => { engineId = sel.value; store.set('engine', engineId); toast('Search engine: ' + ENGINES[engineId].name); if (active.url === 'about:start') loadCurrent(active); };

  const pop = $('#menupop');
  $('#menu').onclick = e => { e.stopPropagation(); pop.hidden = !pop.hidden; };
  document.addEventListener('click', e => { if (!pop.contains(e.target)) pop.hidden = true; });
  pop.addEventListener('click', e => {
    const b = e.target.closest('button[data-act]'); if (!b) return;
    pop.hidden = true;
    const a = b.dataset.act;
    if (a === 'newtab') newTab('about:start');
    else if (a === 'history') newTab('about:history');
    else if (a === 'bookmarks') newTab('about:bookmarks');
    else if (a === 'clear') { history = []; store.set('history', history); toast('History cleared'); if (active.url === 'about:history') loadCurrent(active); }
    else if (a === 'install') {
      if (deferredInstall) { deferredInstall.prompt(); deferredInstall = null; }
      else toast('In Safari: tap Share, then “Add to Home Screen”.');
    }
  });

  document.addEventListener('keydown', e => {
    const mod = e.ctrlKey || e.metaKey;
    if (!mod) return;
    const k = e.key.toLowerCase();
    if (k === 't') { e.preventDefault(); newTab('about:start'); }
    else if (k === 'w') { e.preventDefault(); closeTab(active); }
    else if (k === 'l') { e.preventDefault(); $('#url').focus(); }
    else if (k === 'r') { e.preventDefault(); reload(active); }
  });

  // Restore tabs (only the active one is loaded right away).
  const saved = store.get('tabs', null);
  const hash = decodeURIComponent((location.hash || '').slice(1));
  if (saved && saved.urls && saved.urls.length) {
    saved.urls.slice(0, 20).forEach((u, i) => newTab(u, { background: i !== saved.active }));
    activate(tabs[Math.min(Math.max(saved.active, 0), tabs.length - 1)]);
    if (hash) newTab(hash);
  } else newTab(hash || 'about:start');

  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

window.__wb = { tabs, get active() { return active; }, navigate: u => navigate(active, u), BLOCKED_TIMEOUT: LOAD_TIMEOUT_MS };
init();
})();
