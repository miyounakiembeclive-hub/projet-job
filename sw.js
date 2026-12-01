// Mes heures étudiant — cache hors connexion
const V = 'mes-heures-v27';
const CORE = ['./', './index.html', './manifest.json', './firebase-config.js', './lib/pdf.min.js', './lib/pdf.worker.min.js',
  './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png', './bg/pluie.jpg', './fonts/bangers.woff2'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(V).then(c => c.addAll(CORE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET') return;
  const url = new URL(r.url);
  // Vidéos : laissées au navigateur (lecture par morceaux)
  if (/\.(mp4|webm|mov)$/i.test(url.pathname) || r.headers.has('range')) return;
  // Page : réseau d'abord (pour recevoir les mises à jour), cache si hors connexion
  if (r.mode === 'navigate') {
    e.respondWith(fetch(r, { cache: 'no-store' }).then(res => { const cp = res.clone(); caches.open(V).then(c => c.put('./index.html', cp)); return res; })
      .catch(() => caches.match('./index.html')));
    return;
  }
  if (url.origin === location.origin && url.pathname.endsWith('firebase-config.js')) {
    e.respondWith(fetch(r, { cache: 'no-store' }).then(res => { const cp = res.clone(); caches.open(V).then(c => c.put(r, cp)); return res; }).catch(() => caches.match(r)));
    return;
  }
  // Le reste (polices, icônes, pdf.js) : cache d'abord, puis mise à jour en arrière-plan
  if (url.origin === location.origin || /(fonts\.googleapis|fonts\.gstatic|www\.gstatic|cdn\.jsdelivr)\.(com|net)$/.test(url.hostname)) {
    e.respondWith(caches.match(r).then(hit => {
      const net = fetch(r).then(res => { if (res && (res.ok || res.type === 'opaque')) { const cp = res.clone(); caches.open(V).then(c => c.put(r, cp)); } return res; }).catch(() => hit);
      return hit || net;
    }));
  }
});

// Notifications de rappel (envoyées par le robot)
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Mes heures', {
    body: d.body || '', tag: d.tag || 'rappel', renotify: true,
    icon: 'icons/icon-192.png', badge: 'icons/icon-192.png',
    vibrate: d.urgent ? [300, 120, 300, 120, 600] : [200, 100, 200],
    requireInteraction: !!d.urgent, data: { url: d.url || './' }
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || './', self.registration.scope).href;
  e.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cs => {
    for (const c of cs) { if ('focus' in c) { c.navigate(url).catch(() => {}); return c.focus(); } }
    return clients.openWindow(url);
  }));
});
