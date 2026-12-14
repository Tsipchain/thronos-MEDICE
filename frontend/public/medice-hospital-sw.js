/* Hospital staff push carries no patient or measurement details. */
self.addEventListener('push', event => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = {};
  }
  const title = typeof payload.title === 'string' ? payload.title : 'Νέα ειδοποίηση MEDICE';
  const options = {
    body: typeof payload.body === 'string' ? payload.body : 'Υπάρχει συμβάν για έλεγχο. Συνδεθείτε στο MEDICE.',
    tag: 'medice-hospital-observation',
    renotify: true,
    data: { url: typeof payload.url === 'string' ? payload.url : '/hospital/worklist' },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || '/hospital/worklist', self.location.origin);
  if (url.origin !== self.location.origin || !url.pathname.startsWith('/hospital/')) return;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) {
      if (new URL(client.url).origin === self.location.origin && 'focus' in client) {
        await client.navigate(url.href);
        return client.focus();
      }
    }
    return self.clients.openWindow(url.href);
  })());
});
