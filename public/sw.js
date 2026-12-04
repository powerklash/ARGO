// Service worker di Argo: serve solo a ricevere le notifiche push (anche a pagina chiusa) e ad aprire l'evento al tocco.
// Non mette nulla in cache e non intercetta le richieste: la pagina e i flussi restano quelli di sempre.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let m = {};
  try { m = event.data ? event.data.json() : {}; } catch { m = { body: event.data ? event.data.text() : '' }; }
  const title = String(m.title || 'Argo').slice(0, 120);
  event.waitUntil(self.registration.showNotification(title, {
    body: String(m.body || '').slice(0, 300),
    tag: typeof m.tag === 'string' ? m.tag.slice(0, 100) : undefined,
    renotify: !!m.tag, // una notifica nuova con la stessa etichetta suona di nuovo invece di sostituirne una in silenzio
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    timestamp: Number(m.ts) || Date.now(),
    requireInteraction: !!m.urgent,
    data: { url: typeof m.url === 'string' && m.url.startsWith('/') && !m.url.startsWith('//') ? m.url : '/' },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = event.notification.data?.url || '/';
  event.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const mine = open.find((c) => new URL(c.url).origin === self.location.origin);
    if (mine) {
      // Argo è già aperto: lo si porta davanti e gli si dice cosa aprire (senza ricaricare la pagina e i video).
      await mine.focus();
      mine.postMessage({ type: 'open', url });
      return;
    }
    await self.clients.openWindow(url);
  })());
});
