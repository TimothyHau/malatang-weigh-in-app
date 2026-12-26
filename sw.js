// Offline support: keeps the game playable with no signal, or a very weak one.
const PREFIX = 'weigh-in-';
const CACHE = PREFIX + 'v0.5';
const CORE = ['./', './index.html', './manifest.webmanifest', './icon-180.png', './icon-192.png', './icon-512.png'];
const FONT_CSS = ["https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,600;12..96,800&family=Figtree:wght@400;500;600;700&family=Share+Tech+Mono&display=swap", "https://fonts.googleapis.com/css2?family=Ma+Shan+Zheng&text=%E9%BA%BB%E8%BE%A3%E7%83%AB%E8%87%AA%E9%80%89%E7%A6%8F&display=swap"];
const SLOW_MS = 2500;       // weak signal: after this long, open the saved copy instead of waiting

const wait = ms => new Promise(r => setTimeout(r, ms));
// Look only in this game's own cache: every github.io project of one account shares the same storage.
const saved = req => caches.open(CACHE).then(c => c.match(req, {ignoreVary: true}));

// Fonts are saved after the game itself, so a slow font download never delays offline play.
// The page asks for this on every open; whatever is already saved is skipped.
async function saveFonts() {
  const c = await caches.open(CACHE);
  const get = async url => {
    const have = await c.match(url, {ignoreVary: true});
    if (have) return have;
    const res = await fetch(url);
    if (res.ok) await c.put(url, res.clone());
    return res;
  };
  await Promise.all(FONT_CSS.map(async url => {
    const res = await get(url);
    if (!res.ok) return;
    const files = new Set([...(await res.text()).matchAll(/url\((https:[^)]+)\)/g)].map(m => m[1]));
    await Promise.all([...files].map(get));
  }));
}
self.addEventListener('message', e => { if (e.data === 'save-fonts') e.waitUntil(saveFonts().catch(() => {})); });

self.addEventListener('install', e => e.waitUntil((async () => {
  // 'reload' skips the browser's HTTP cache so a new version never saves stale copies
  const c = await caches.open(CACHE);
  await c.addAll(CORE.map(u => new Request(u, {cache: 'reload'})));
  await self.skipWaiting();
})()));

self.addEventListener('activate', e => e.waitUntil((async () => {
  // Clear this game's older versions only, never another app's saved data
  const keys = await caches.keys();
  await Promise.all(keys.filter(k => k.startsWith(PREFIX) && k !== CACHE).map(k => caches.delete(k)));
  await self.clients.claim();
})()));

// The page itself: the newest copy when there is signal, the saved copy when there is none or it is too slow.
async function openPage(e) {
  const fresh = fetch(e.request.url, {cache: 'no-cache', credentials: 'same-origin'}).then(async res => {
    if (!res.ok || res.redirected) throw new Error('not the game page');  // never save an error page
    const c = await caches.open(CACHE);
    await c.put('./index.html', res.clone());
    return res;
  });
  e.waitUntil(fresh.catch(() => {}));  // a slow download still finishes and is used next time
  const copy = await saved('./index.html');
  if (!copy) return fresh;
  return Promise.race([fresh.catch(() => copy), wait(SLOW_MS).then(() => copy)]);
}

// Icons and fonts: the saved copy first; anything missing is fetched and saved.
async function openFile(req) {
  const hit = await saved(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) { const c = await caches.open(CACHE); await c.put(req, res.clone()); }
  return res;
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  if (req.mode === 'navigate') { e.respondWith(openPage(e)); return; }
  const url = new URL(req.url);
  const ours = url.origin === self.location.origin && url.href.startsWith(self.registration.scope);
  const font = url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com';
  if (ours || font) e.respondWith(openFile(req));
});
