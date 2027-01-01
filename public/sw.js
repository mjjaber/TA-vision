// Phones show a notification only through a service worker. It does nothing else: pages and prices are never kept here, so they cannot get old.
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()))
self.addEventListener('notificationclick', e => {
  e.notification.close()
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then(all => (all.length ? all[0].focus() : self.clients.openWindow('./'))))
})
