// Service Worker: 앱 파일을 저장해 두고 오프라인에서도 실행
//
// ★ 배포 규칙: 앱 파일을 바꿔 올릴 때마다 CACHE_VERSION 을 올린다 (js/version.js 의 APP_VERSION 과 맞춤)
//   파일을 추가하면 FILES 목록에도 추가한다.
const CACHE_VERSION = '1.0.11';
const CACHE = `tripbook-${CACHE_VERSION}`;

const FILES = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/style.css',
  './js/app.js',
  './js/app-context.js',
  './js/backup.js',
  './js/calc.js',
  './js/db.js',
  './js/install.js',
  './js/pdf.js',
  './js/pdfwriter.js',
  './js/photo.js',
  './js/router.js',
  './js/share.js',
  './js/update.js',
  './js/util.js',
  './js/version.js',
  './js/zip.js',
  './js/screens/expenseForm.js',
  './js/screens/expenseView.js',
  './js/screens/pdfScreen.js',
  './js/screens/settings.js',
  './js/screens/tripDetail.js',
  './js/screens/tripForm.js',
  './js/screens/tripList.js',
  './js/ui/backupFlow.js',
  './js/ui/common.js',
  './js/ui/installGuide.js',
  './js/ui/rangePicker.js',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/favicon-32.png',
];

// 개발용 서버(localhost)에서는 네트워크 우선 (수정한 파일이 바로 보이도록)
const DEV = self.location.hostname === 'localhost';

self.addEventListener('install', event => {
  // HTTP 캐시를 거치지 않고 새로 받아 저장 (GitHub Pages 는 10분 캐시)
  event.waitUntil(
    caches.open(CACHE).then(cache => cache.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))),
  );
  // 새 버전은 바로 적용하지 않고 대기 → 앱에서 [업데이트]를 누르면 적용
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k.startsWith('tripbook-') && k !== CACHE).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', event => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
  if (event.data === 'GET_VERSION') event.source?.postMessage({ type: 'VERSION', version: CACHE_VERSION });
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // 화면 이동 요청(index.html)은 쿼리 무시하고 앱 화면으로
  const isPage = req.mode === 'navigate';
  const key = isPage ? './index.html' : req;

  if (DEV) {
    event.respondWith(fetch(req).catch(() => caches.match(key, { ignoreSearch: true })));
    return;
  }
  event.respondWith((async () => {
    const hit = await caches.match(key, { ignoreSearch: true });
    if (hit) return hit;
    return fetch(req);
  })());
});
