// Service worker: la app funciona sin conexión.
// Navegación: red primero (para recibir actualizaciones) y caché si no hay red.
// Recursos: caché primero; los nombres de Vite llevan hash, así que nunca quedan obsoletos.
const CACHE = 'hecho-v3';

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['./', './manifest.webmanifest', './icon.svg'])));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;

  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put('./', copy));
          return res;
        })
        .catch(() => caches.match('./')),
    );
    return;
  }

  e.respondWith(
    caches.match(req).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        }),
    ),
  );
});

// ---------- Notificaciones ----------

self.addEventListener('push', (e) => {
  let data = {};
  try { data = e.data ? e.data.json() : {}; } catch { data = { title: 'Hecho', body: e.data && e.data.text() }; }
  e.waitUntil(
    self.registration.showNotification(data.title || 'Hecho', {
      body: data.body || '',
      tag: data.tag || data.taskId || 'hecho',
      icon: './icon-192.png',
      badge: './icon-192.png',
      data: { taskId: data.taskId || null },
    }),
  );
});

// Al tocar la notificación: abre la app (o la enfoca) en la tarea.
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const taskId = e.notification.data && e.notification.data.taskId;
  const url = new URL(taskId ? `./#task/${taskId}` : './', self.registration.scope).href;
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if ('focus' in c) {
          if (taskId) c.postMessage({ type: 'open-task', taskId });
          return c.focus();
        }
      }
      return self.clients.openWindow(url);
    }),
  );
});
