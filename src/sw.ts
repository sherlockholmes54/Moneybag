import { precacheAndRoute, cleanupOutdatedCaches } from 'workbox-precaching';
import { registerRoute } from 'workbox-routing';
import { CacheFirst } from 'workbox-strategies';
import { ExpirationPlugin } from 'workbox-expiration';
import { getOutboxMutations } from './utils/offlineDb.ts';

interface SWExtendableEvent extends Event {
  waitUntil(promise: Promise<unknown>): void;
}

interface SWSyncEvent extends SWExtendableEvent {
  tag: string;
}

interface SWPushEvent extends SWExtendableEvent {
  data?: {
    json(): unknown;
    text(): string;
  };
}

interface SWNotificationEvent extends SWExtendableEvent {
  action: string;
  notification: {
    close(): void;
    data?: {
      url?: string;
      requestId?: string;
    };
  };
}

interface SWClient {
  id: string;
  url: string;
  focus?: () => Promise<SWClient>;
  postMessage(message: unknown): void;
}

interface SWScope {
  __WB_MANIFEST: Array<{ url: string; revision: string | null }>;
  registration: ServiceWorkerRegistration & {
    showNotification(
      title: string,
      options?: NotificationOptions & { vibrate?: number[]; actions?: Array<{ action: string; title: string }> }
    ): Promise<void>;
  };
  clients: {
    claim(): Promise<void>;
    matchAll(options?: { type?: string; includeUncontrolled?: boolean }): Promise<SWClient[]>;
    openWindow(url: string): Promise<SWClient | null>;
  };
  skipWaiting(): Promise<void>;
  addEventListener(type: 'install', listener: (event: SWExtendableEvent) => void): void;
  addEventListener(type: 'activate', listener: (event: SWExtendableEvent) => void): void;
  addEventListener(type: 'sync', listener: (event: SWSyncEvent) => void): void;
  addEventListener(type: 'push', listener: (event: SWPushEvent) => void): void;
  addEventListener(type: 'notificationclick', listener: (event: SWNotificationEvent) => void): void;
}

declare const self: SWScope;

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST || []);

registerRoute(
  ({ url }) => url.origin === 'https://fonts.googleapis.com' || url.origin === 'https://fonts.gstatic.com',
  new CacheFirst({
    cacheName: 'moneybag-fonts',
    plugins: [
      new ExpirationPlugin({
        maxEntries: 20,
        maxAgeSeconds: 60 * 60 * 24 * 365,
      }),
    ],
  })
);

// Authenticated API responses stay out of shared HTTP CacheStorage; IndexedDB handles offline state.

self.addEventListener('install', () => {
  void self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

async function flushOfflineOutboxInSW(): Promise<void> {
  const pending = await getOutboxMutations();
  if (pending.length === 0) return;

  const allClients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  for (const client of allClients) {
    client.postMessage({
      type: 'MONEYBAG_REQUEST_FLUSH',
    });
  }
}

self.addEventListener('sync', (event) => {
  if (event.tag === 'moneybag-sync') {
    event.waitUntil(flushOfflineOutboxInSW());
  }
});

self.addEventListener('push', (event) => {
  let payload: {
    title?: string;
    body?: string;
    tag?: string;
    data?: { url?: string; requestId?: string };
  } = {
    title: 'Moneybag Payment Request',
    body: 'A friend sent a payment request.',
  };

  if (event.data) {
    try {
      payload = event.data.json() as typeof payload;
    } catch {
      payload.body = event.data.text();
    }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title || 'Moneybag Alert', {
      body: payload.body || 'Tap to view details',
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      tag: payload.tag || 'moneybag-alert',
      data: payload.data || { url: '/' },
      actions: [
        { action: 'open', title: 'Open Moneybag' },
      ],
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = event.notification.data?.url || '/';

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then(async (clientList) => {
        for (const client of clientList) {
          if ('focus' in client && client.focus) {
            await client.focus();
            client.postMessage({
              type: 'MONEYBAG_NOTIFICATION_CLICK',
              requestId: event.notification.data?.requestId,
            });
            return;
          }
        }
        await self.clients.openWindow(targetUrl);
      })
  );
});
