/* 직육면체 실험실: 화면 보관용 서비스 워커
   - 인터넷이 되면 항상 서버에서 최신 화면을 받아 열어요(보관본도 함께 새로 바꿔 둬요).
   - 학교 인터넷이 3초 안에 답하지 않거나 끊겨 있으면, 보관해 둔 화면을 바로 열어요. */
const CACHE = 'bol-lab-v5';
const WAIT_MS = 3000;
const CORE = ['./', './index.html',
  './icons/icon-192.png', './icons/icon-512.png', './icons/maskable-512.png', './icons/apple-touch-icon.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE)
    .then(c => Promise.all(CORE.map(u => fetch(u, { cache: 'no-cache' }).then(r => r.ok ? c.put(u, r) : null).catch(() => null))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

function fresh(url, key) {
  return fetch(url, { cache: 'no-cache' }).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(key, copy)); }
    return res;
  });
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.indexOf('/api/') >= 0) return;

  if (req.mode === 'navigate') {
    const scope = new URL(self.registration.scope).pathname;
    if (url.pathname !== scope && url.pathname !== scope + 'index.html') return; // 관리자 페이지 같은 다른 화면은 서버에서 바로
    const net = fresh(url.origin + url.pathname, './index.html');
    e.waitUntil(net.catch(() => {}));
    e.respondWith(new Promise(resolve => {
      let done = false;
      const fromCache = () => caches.match('./index.html').then(hit => {
        if (done) return;
        if (hit) { done = true; resolve(hit); }
      });
      const timer = setTimeout(fromCache, WAIT_MS);
      net.then(res => { if (done) return; if (res.ok) { done = true; clearTimeout(timer); resolve(res); } else fromCache().then(() => { if (!done) { done = true; resolve(res); } }); })
        .catch(() => { clearTimeout(timer); caches.match('./index.html').then(hit => { if (!done) { done = true; resolve(hit || Response.error()); } }); });
    }));
    return;
  }

  e.respondWith(caches.match(req).then(hit => {
    const net = fresh(req.url, req);
    if (hit) { e.waitUntil(net.catch(() => {})); return hit; }
    return net;
  }));
});
