/* 평가 로그인 카드: 화면을 보관하지 않는 빈 서비스 워커.
   상위 폴더(직육면체 실험실)의 sw.js가 이 화면을 가로채거나 보관하지 않게 범위만 따로 잡아요. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
