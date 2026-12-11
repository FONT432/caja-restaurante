/* Service worker: la app abre y cobra aunque se caiga el internet. */
const CACHE = 'taro-v1.3.0';
const SHELL = ['/', '/index.html', '/styles.css', '/config.js', '/js/app.js', '/js/money.js', '/js/store.js', '/js/i18n.js', '/js/menu.js', '/js/scan.js', '/js/scanparse.js', '/icon-192.png', '/icon.svg', '/logo.svg', '/manifest.webmanifest'];
const SDK = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm';

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Librería de Supabase (CDN, versión fija): caché primero
  if (url.origin === 'https://cdn.jsdelivr.net') {
    e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
      return res;
    })));
    return;
  }
  if (url.origin !== self.location.origin) return; // API de Supabase: siempre red
  // Lector de Toast (archivos grandes que nunca cambian): caché primero
  if (url.pathname.startsWith('/vendor/')) {
    e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
      return res;
    })));
    return;
  }
  // App propia: red primero (actualizaciones inmediatas), caché si no hay internet
  e.respondWith(fetch(req).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
    return res;
  }).catch(() => caches.match(req).then(hit => hit || caches.match('/index.html'))));
});
