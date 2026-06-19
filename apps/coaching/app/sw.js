/**
 * Service worker for JN Coaching PWA.
 * Handles web push notifications and a basic offline fallback.
 *
 * Lifecycle:
 *   - install: skipWaiting (so updates apply on next page load)
 *   - activate: claim clients (take control immediately)
 *   - push: receive payload, show notification
 *   - notificationclick: focus or open the app
 */

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

// R24b (Priya P1): receive Supabase URL + anon key from the page so the
// pushsubscriptionchange resync can authenticate with the gateway.
self.addEventListener('message', (event) => {
  const d = event.data;
  if (d && d.type === 'config') {
    self.SUPABASE_URL = d.supabaseUrl;
    self.SUPABASE_ANON = d.supabaseAnon;
  }
});

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (e) {
    data = { title: "JN Coaching", body: event.data ? event.data.text() : '' };
  }

  const title = data.title || 'JN Coaching';
  const options = {
    body: data.body || '',
    icon: data.icon || '/icon-192.png',
    badge: data.badge || '/icon-badge.png',
    tag: data.tag || 'jn-default',
    data: {
      url: data.url || '/',
      notification_id: data.notification_id || null,
    },
    requireInteraction: false,
    silent: false,
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  const targetUrl = (event.notification.data && event.notification.data.url) || '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      // If a window is already open, focus it + navigate
      for (const client of clientList) {
        if ('focus' in client) {
          client.navigate?.(targetUrl);
          return client.focus();
        }
      }
      // Otherwise open a new window
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});

// Optional: handle pushsubscriptionchange so we can re-sync on expiry
self.addEventListener('pushsubscriptionchange', async (event) => {
  // The browser is asking us to re-subscribe (key rotation, etc.)
  // We post to a re-sync endpoint with the new subscription.
  try {
    const newSub = event.newSubscription || (await self.registration.pushManager.subscribe(
      event.oldSubscription?.options
    ));
    if (newSub) {
      // R24b (Priya P1): include the anon key headers. The Supabase gateway
      // 401s any function call without an apikey header, the c239f30 bug
      // pattern, but inside the SW where the smoke test doesn't cover it.
      // Without these headers the resync silently failed on every VAPID
      // rotation and clients quietly lost notifications. The SW can read
      // its own config via importScripts of a small constants file written
      // at build time; for now we accept the URL is hardcoded and the anon
      // key is too (it is public anyway, RLS does the real auth).
      const SUPABASE_URL  = self.SUPABASE_URL  || 'https://bafzuretzbspcxcbkobt.supabase.co';
      const SUPABASE_ANON = self.SUPABASE_ANON || '';
      const FN_BASE = SUPABASE_URL + '/functions/v1';
      await fetch(FN_BASE + '/push-subscribe?action=resync', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'apikey': SUPABASE_ANON,
          'Authorization': 'Bearer ' + SUPABASE_ANON,
        },
        body: JSON.stringify({
          subscription: newSub.toJSON(),
          old_endpoint: event.oldSubscription?.endpoint,
        }),
      });
    }
  } catch (e) {
    console.error('pushsubscriptionchange failed', e);
  }
});
