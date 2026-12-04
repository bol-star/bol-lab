/* 직육면체 실험실: 한 번 열었던 태블릿은 학교 인터넷이 불안해도 바로 열리도록 파일을 보관해요.
   화면은 보관본을 먼저 보여 주고, 뒤에서 새 버전을 받아 두었다가 다음에 열 때 바꿔요. */
const CACHE = 'bol-lab-v3';
const CORE = ['./', './index.html',
  './icons/icon-192.png', './icons/icon-512.png', './icons/maskable-512.png', './icons/apple-touch-icon.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(CORE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

function refresh(req, key) {
  return fetch(req).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(key || req, copy)); }
    return res;
  });
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    e.respondWith(caches.match('./index.html').then(hit => {
      const net = refresh(req, './index.html');
      if (hit) { e.waitUntil(net.catch(() => {})); return hit; }
      return net;
    }));
    return;
  }

  e.respondWith(caches.match(req).then(hit => {
    const net = refresh(req);
    if (hit) { e.waitUntil(net.catch(() => {})); return hit; }
    return net;
  }));
});
