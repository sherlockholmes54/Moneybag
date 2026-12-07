import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ActivityNotification,
  MoneybagStore,
  PaymentRequest,
  ServerEvent,
  SyncMutation,
  SyncMutationKind,
} from '../types.ts';
import { applySyncMutation } from '../utils/mutations.ts';
import {
  enqueueOutboxMutation,
  getOutboxMutations,
  loadLocalStoreSnapshot,
  removeOutboxMutations,
  saveLocalStoreSnapshot,
} from '../utils/offlineDb.ts';
import { createInitialSeedStore } from '../utils/seed.ts';
import { useOnlineStatus } from './usePWA.ts';

interface SyncRegistration extends ServiceWorkerRegistration {
  sync?: {
    register(tag: string): Promise<void>;
  };
}

function makeId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export function useMoneybagStore(options: {
  authToken: string | null;
  onPaymentRequestReceived?: (pr: PaymentRequest) => void;
  onActivityNotification?: (notification: ActivityNotification) => void;
  onSyncComplete?: (count: number) => void;
  onAuthExpired?: () => void;
  onError?: (message: string) => void;
}) {
  const { authToken } = options;
  const isOnline = useOnlineStatus();
  const [store, setStore] = useState<MoneybagStore>(() => createInitialSeedStore());
  const [hydrated, setHydrated] = useState(false);
  const [pendingSyncCount, setPendingSyncCount] = useState(0);
  const [isSyncing, setIsSyncing] = useState(false);
  const [wsConnected, setWsConnected] = useState(false);

  const onPaymentRequestRef = useRef(options.onPaymentRequestReceived);
  onPaymentRequestRef.current = options.onPaymentRequestReceived;
  const onActivityNotificationRef = useRef(options.onActivityNotification);
  onActivityNotificationRef.current = options.onActivityNotification;
  const onSyncCompleteRef = useRef(options.onSyncComplete);
  onSyncCompleteRef.current = options.onSyncComplete;
  const onAuthExpiredRef = useRef(options.onAuthExpired);
  onAuthExpiredRef.current = options.onAuthExpired;
  const onErrorRef = useRef(options.onError);
  onErrorRef.current = options.onError;

  const storeRef = useRef(store);
  storeRef.current = store;

  const replayOutboxOverSnapshot = useCallback(
    async (baseStore: MoneybagStore): Promise<MoneybagStore> => {
      const outbox = await getOutboxMutations();
      setPendingSyncCount(outbox.length);
      let working = baseStore;
      for (const m of outbox) {
        working = applySyncMutation(working, m).store;
      }
      return working;
    },
    []
  );

  const flushOutbox = useCallback(async () => {
    if (!navigator.onLine || !authToken) return;
    const outbox = await getOutboxMutations();
    setPendingSyncCount(outbox.length);
    if (outbox.length === 0) return;

    setIsSyncing(true);
    try {
      const res = await fetch('/api/sync/batch', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ mutations: outbox }),
      });
      if (res.status === 401) {
        onAuthExpiredRef.current?.();
        return;
      }
      if (!res.ok) return;

      const data = (await res.json()) as { store: MoneybagStore; appliedCount: number };
      await removeOutboxMutations(outbox.map((m) => m.id));
      setPendingSyncCount(0);
      storeRef.current = data.store;
      setStore(data.store);
      await saveLocalStoreSnapshot(data.store);
      onSyncCompleteRef.current?.(outbox.length);
    } catch {
      // Remain queued until network truly responds
    } finally {
      setIsSyncing(false);
    }
  }, [authToken]);

  const refreshFromServer = useCallback(async () => {
    if (!navigator.onLine || !authToken) return;
    try {
      const res = await fetch('/api/store', {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (res.status === 401) {
        onAuthExpiredRef.current?.();
        return;
      }
      if (res.ok) {
        const serverStore = (await res.json()) as MoneybagStore;
        const reconciled = await replayOutboxOverSnapshot(serverStore);
        storeRef.current = reconciled;
        setStore(reconciled);
        await saveLocalStoreSnapshot(reconciled);
      }
    } catch {
      // Offline fallback remains active
    }
  }, [authToken, replayOutboxOverSnapshot]);

  // Initial load once authenticated
  useEffect(() => {
    if (!authToken) {
      setHydrated(false);
      return;
    }

    let cancelled = false;

    async function init() {
      const localSnap = await loadLocalStoreSnapshot();
      const hasLegacySample = localSnap?.circles?.some(
        (c) => c.id === 'circle-kyoto' || c.id === 'circle-lisbon'
      );
      if (!cancelled && localSnap && !hasLegacySample) {
        const normalized: MoneybagStore = {
          ...localSnap,
          circles: localSnap.circles.map((c) => ({ ...c, currency: 'BDT' })),
        };
        const reconciled = await replayOutboxOverSnapshot(normalized);
        storeRef.current = reconciled;
        setStore(reconciled);
        setHydrated(true);
      }

      if (navigator.onLine) {
        try {
          await flushOutbox();
          const res = await fetch('/api/store', {
            headers: { Authorization: `Bearer ${authToken}` },
          });
          if (res.status === 401) {
            onAuthExpiredRef.current?.();
            return;
          }
          if (res.ok && !cancelled) {
            const serverStore = (await res.json()) as MoneybagStore;
            const reconciled = await replayOutboxOverSnapshot(serverStore);
            storeRef.current = reconciled;
            setStore(reconciled);
            await saveLocalStoreSnapshot(reconciled);
          }
        } catch {
          // Offline or unreachable
        }
      }

      if (!cancelled) {
        setHydrated(true);
      }
    }

    void init();
    return () => {
      cancelled = true;
    };
  }, [authToken, flushOutbox, replayOutboxOverSnapshot]);

  // Flush outbox immediately when connectivity returns
  useEffect(() => {
    if (isOnline && authToken) {
      void flushOutbox();
    }
  }, [isOnline, authToken, flushOutbox]);

  // Listen to Service Worker background sync requests and completion messages
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const handleMessage = (event: MessageEvent) => {
      const data = event.data as {
        type?: string;
        store?: MoneybagStore;
        syncedCount?: number;
      };
      if (data?.type === 'MONEYBAG_REQUEST_FLUSH') {
        void flushOutbox();
      } else if (data?.type === 'MONEYBAG_BG_SYNC_COMPLETE') {
        if (data.store) {
          storeRef.current = data.store;
          setStore(data.store);
        }
        setPendingSyncCount(0);
        if (data.syncedCount) {
          onSyncCompleteRef.current?.(data.syncedCount);
        }
      }
    };
    navigator.serviceWorker.addEventListener('message', handleMessage);
    return () => {
      navigator.serviceWorker.removeEventListener('message', handleMessage);
    };
  }, [flushOutbox]);

  // Authenticated WebSocket listener
  useEffect(() => {
    if (!isOnline || !authToken) {
      setWsConnected(false);
      return;
    }

    let socket: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let closedByCleanup = false;
    let attempt = 0;

    const connect = () => {
      if (closedByCleanup || !navigator.onLine || !authToken) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      socket = new WebSocket(`${protocol}//${window.location.host}/ws`);

      socket.onopen = () => {
        attempt = 0;
        socket?.send(JSON.stringify({ type: 'auth', token: authToken }));
        setWsConnected(true);
      };

      socket.onmessage = async (msg) => {
        try {
          const event = JSON.parse(msg.data as string) as ServerEvent;
          if (event.store) {
            const reconciled = await replayOutboxOverSnapshot(event.store);
            storeRef.current = reconciled;
            setStore(reconciled);
            await saveLocalStoreSnapshot(reconciled);
          }
          if (event.type === 'payment-request:created' && event.paymentRequest) {
            onPaymentRequestRef.current?.(event.paymentRequest);
          } else if (event.type === 'transaction:notified' && event.notification) {
            onActivityNotificationRef.current?.(event.notification);
          }
        } catch {
          // Ignore malformed messages
        }
      };

      socket.onclose = () => {
        setWsConnected(false);
        if (!closedByCleanup && navigator.onLine) {
          const delay = Math.min(1000 * Math.pow(2, attempt), 15000);
          attempt++;
          reconnectTimer = window.setTimeout(connect, delay);
        }
      };

      socket.onerror = () => {
        socket?.close();
      };
    };

    connect();
    return () => {
      closedByCleanup = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      socket?.close();
    };
  }, [isOnline, authToken, replayOutboxOverSnapshot]);

  const dispatchMutation = useCallback(
    async (kind: SyncMutationKind, payload: Record<string, unknown>) => {
      if (!authToken) return { synced: false, offlineQueued: false };

      const prevStore = storeRef.current;
      const mutation: SyncMutation = {
        id: makeId('mut'),
        kind,
        payload,
        createdAt: Date.now(),
      };

      const result = applySyncMutation(prevStore, mutation);
      storeRef.current = result.store;
      setStore(result.store);
      await saveLocalStoreSnapshot(result.store);

      const queueForBackgroundSync = async () => {
        await enqueueOutboxMutation(mutation);
        const all = await getOutboxMutations();
        setPendingSyncCount(all.length);

        if ('serviceWorker' in navigator) {
          try {
            const reg = (await navigator.serviceWorker.ready) as SyncRegistration;
            await reg.sync?.register('moneybag-sync');
          } catch {
            // Browser falls back to client online flush
          }
        }
      };

      if (!navigator.onLine) {
        await queueForBackgroundSync();
        return { synced: false, offlineQueued: true };
      }

      try {
        const res = await fetch('/api/sync/mutate', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify(mutation),
        });

        if (res.status === 401) {
          onAuthExpiredRef.current?.();
          return { synced: false, offlineQueued: false };
        }

        if (res.status === 403 || res.status === 400) {
          const errData = (await res.json().catch(() => ({}))) as { error?: string };
          // Rollback unauthorized/rejected optimistic mutation
          storeRef.current = prevStore;
          setStore(prevStore);
          await saveLocalStoreSnapshot(prevStore);
          onErrorRef.current?.(errData.error || 'Action not permitted');
          return { synced: false, offlineQueued: false };
        }

        if (!res.ok) throw new Error('Sync request failed');
        const data = (await res.json()) as { store: MoneybagStore };
        const reconciled = await replayOutboxOverSnapshot(data.store);
        storeRef.current = reconciled;
        setStore(reconciled);
        await saveLocalStoreSnapshot(reconciled);
        return { synced: true, offlineQueued: false };
      } catch {
        await queueForBackgroundSync();
        return { synced: false, offlineQueued: true };
      }
    },
    [authToken, replayOutboxOverSnapshot]
  );

  return {
    store,
    hydrated,
    isOnline,
    wsConnected,
    pendingSyncCount,
    isSyncing,
    dispatchMutation,
    flushOutbox,
    refreshFromServer,
  };
}
