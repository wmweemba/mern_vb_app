// Imported by the generated service worker (vite.config.js, workbox.importScripts).
// Versions up to 3.27.1 cached API responses in 'api-cache', shared between every user
// of the device. Keep this file: a phone that has not opened the app for months still
// needs it.
//
// Runs on install and again on activate. The old worker stays in charge until its
// pending requests finish, which on a stalled network can take minutes, so install
// empties the cache early and activate removes anything the old worker added since.
const deleteApiCache = (event) => event.waitUntil(caches.delete('api-cache'));
self.addEventListener('install', deleteApiCache);
self.addEventListener('activate', (event) => {
  deleteApiCache(event);
  // Workbox's expiry records for that cache (the URLs). Not awaited: another open
  // connection can delay it, and that must not hold up activation.
  self.indexedDB.deleteDatabase('workbox-expiration');
});
