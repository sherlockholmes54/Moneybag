import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bell,
  BellOff,
  LogOut,
  Menu,
  Moon,
  Plus,
  RefreshCw,
  Sun,
  Trash2,
  UserPlus,
  WifiOff,
  X,
} from 'lucide-react';
import { ActivityLedger } from './components/ActivityLedger.tsx';
import { AuthScreen } from './components/AuthScreen.tsx';
import { CircleModal } from './components/CircleModal.tsx';
import { FriendsManager } from './components/FriendsManager.tsx';
import { NetBalanceChart } from './components/NetBalanceChart.tsx';
import { PaymentRequestModal } from './components/PaymentRequestModal.tsx';
import { PWAInstallButton } from './components/PWAInstallButton.tsx';
import { RecordEntryModal } from './components/RecordEntryModal.tsx';
import { SettlementPlan } from './components/SettlementPlan.tsx';
import { useMoneybagStore } from './hooks/useMoneybagStore.ts';
import { usePushNotifications } from './hooks/usePWA.ts';
import type {
  ActivityNotification,
  AuthStatusResponse,
  AuthUser,
  Circle,
  Friend,
  PaymentRequest,
  SimplifiedTransfer,
  Transaction,
} from './types.ts';
import {
  computeCircleBalances,
  computeRawDebtEdgeCount,
  formatMoney,
  simplifyDebtsMinCashFlow,
} from './utils/finance.ts';

type ActiveTab = 'overview' | 'ledger' | 'settlements' | 'friends';

interface ToastAlert {
  id: string;
  title: string;
  body: string;
  paymentRequest?: PaymentRequest;
  linkTab?: ActiveTab;
}

function makeId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export default function App() {
  // Auth state strictly held in React memory (never localStorage/sessionStorage)
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null);
  const [memberAccounts, setMemberAccounts] = useState<AuthUser[]>([]);

  const [activeTab, setActiveTab] = useState<ActiveTab>('overview');
  const [activeCircleId, setActiveCircleId] = useState<string>('circle-main');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [recordModalOpen, setRecordModalOpen] = useState(false);
  const [recordDirection, setRecordDirection] = useState<'gave' | 'borrowed'>('gave');
  const [editingTransaction, setEditingTransaction] = useState<Transaction | null>(null);
  const [circleModalOpen, setCircleModalOpen] = useState(false);
  const [requestModalOpen, setRequestModalOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastAlert[]>([]);
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return localStorage.getItem('moneybag-theme') === 'dark';
  });

  const push = usePushNotifications(authToken);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
      localStorage.setItem('moneybag-theme', 'dark');
    } else {
      root.classList.remove('dark');
      localStorage.setItem('moneybag-theme', 'light');
    }
  }, [darkMode]);

  const fetchAuthStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/auth/status');
      if (res.ok) {
        const data = (await res.json()) as AuthStatusResponse;
        setAuthStatus(data);
        return;
      }
    } catch {
      // Fallback
    }
    setAuthStatus({ needsHostSetup: false, envPasscodeConfigured: false });
  }, []);

  useEffect(() => {
    void fetchAuthStatus();
  }, [fetchAuthStatus]);

  const fetchMemberAccounts = useCallback(async () => {
    if (!authToken || currentUser?.role !== 'host') {
      setMemberAccounts([]);
      return;
    }
    try {
      const res = await fetch('/api/auth/users', {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (res.ok) {
        const data = (await res.json()) as { users: AuthUser[] };
        setMemberAccounts(data.users);
      }
    } catch {
      // Ignore offline
    }
  }, [authToken, currentUser]);

  useEffect(() => {
    void fetchMemberAccounts();
  }, [fetchMemberAccounts]);

  const addToast = useCallback((toast: Omit<ToastAlert, 'id'>) => {
    const id = makeId('toast');
    setToasts((prev) => [{ ...toast, id }, ...prev].slice(0, 4));
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 8000);
  }, []);

  const storeRefForCallbacks = React.useRef<{
    circles: Circle[];
  }>({ circles: [] });

  const handleIncomingPaymentRequest = useCallback(
    (pr: PaymentRequest) => {
      const circle = storeRefForCallbacks.current.circles.find(
        (c) => c.id === pr.circleId
      );
      const fromFriend = circle?.friends.find((f) => f.id === pr.fromFriendId);
      const toFriend = circle?.friends.find((f) => f.id === pr.toFriendId);
      const amountText = formatMoney(pr.amountMinor, 'BDT');

      const title = `Payment Request · ${amountText}`;
      const body = `${toFriend?.name ?? 'Friend'} → ${fromFriend?.name ?? 'Friend'}${pr.note ? ` · ${pr.note}` : ''}`;

      addToast({ title, body, paymentRequest: pr });

      if (push.permission === 'granted' && !push.isSubscribed) {
        void push.showLocalNotification(title, body, `moneybag-pr-${pr.id}`);
      }
    },
    [addToast, push]
  );

  const handleIncomingActivityNotification = useCallback(
    (notif: ActivityNotification) => {
      addToast({
        title: notif.title,
        body: notif.body,
        linkTab: 'ledger',
      });

      if (push.permission === 'granted' && !push.isSubscribed) {
        void push.showLocalNotification(notif.title, notif.body, `moneybag-tx-${notif.id}`);
      }
    },
    [addToast, push]
  );

  const handleSyncComplete = useCallback(
    (count: number) => {
      addToast({
        title: 'Synced',
        body: `${count} offline ${count === 1 ? 'change' : 'changes'} synced.`,
      });
    },
    [addToast]
  );

  const handleLogout = useCallback(() => {
    setAuthToken(null);
    setCurrentUser(null);
    setMemberAccounts([]);
    setSidebarOpen(false);
    void fetchAuthStatus();
  }, [fetchAuthStatus]);

  const {
    store,
    hydrated,
    isOnline,
    pendingSyncCount,
    isSyncing,
    dispatchMutation,
    flushOutbox,
    refreshFromServer,
  } = useMoneybagStore({
    authToken,
    onPaymentRequestReceived: handleIncomingPaymentRequest,
    onActivityNotification: handleIncomingActivityNotification,
    onSyncComplete: handleSyncComplete,
    onAuthExpired: handleLogout,
    onError: (msg) => addToast({ title: 'Not Permitted', body: msg }),
  });

  storeRefForCallbacks.current.circles = store.circles;

  useEffect(() => {
    if (store.circles.length === 0) return;
    if (!store.circles.some((c) => c.id === activeCircleId)) {
      setActiveCircleId(store.circles[0].id);
    }
  }, [store.circles, activeCircleId]);

  const activeCircle = useMemo(
    () =>
      store.circles.find((c) => c.id === activeCircleId) ?? store.circles[0] ?? null,
    [store.circles, activeCircleId]
  );

  const circleTransactions = useMemo(() => {
    if (!activeCircle) return [];
    return store.transactions.filter((t) => t.circleId === activeCircle.id);
  }, [store.transactions, activeCircle]);

  const circleRequests = useMemo(() => {
    if (!activeCircle) return [];
    return store.paymentRequests
      .filter((p) => p.circleId === activeCircle.id)
      .sort((a, b) => b.createdAt - a.createdAt);
  }, [store.paymentRequests, activeCircle]);

  const friendsMap = useMemo(() => {
    if (!activeCircle) return new Map<string, Friend>();
    return new Map(activeCircle.friends.map((f) => [f.id, f]));
  }, [activeCircle]);

  const balances = useMemo(() => {
    if (!activeCircle) return new Map<string, number>();
    return computeCircleBalances(activeCircle.friends, circleTransactions);
  }, [activeCircle, circleTransactions]);

  const simplifiedTransfers = useMemo(
    () => simplifyDebtsMinCashFlow(balances),
    [balances]
  );

  const rawEdgeCount = useMemo(() => {
    if (!activeCircle) return 0;
    return computeRawDebtEdgeCount(activeCircle.friends, circleTransactions);
  }, [activeCircle, circleTransactions]);

  const totalSpendMinor = useMemo(
    () =>
      circleTransactions
        .filter((t) => t.type !== 'settlement')
        .reduce((sum, t) => sum + Math.round(t.totalMinor), 0),
    [circleTransactions]
  );

  const totalUnsettledMinor = useMemo(
    () => simplifiedTransfers.reduce((sum, tr) => sum + tr.amountMinor, 0),
    [simplifiedTransfers]
  );

  const pendingRequestCount = useMemo(
    () => circleRequests.filter((p) => p.status === 'pending').length,
    [circleRequests]
  );

  const canModifyTransaction = useCallback(
    (tx: Transaction) => {
      if (!currentUser) return false;
      if (currentUser.role === 'host') return true;
      if (tx.createdByUserId === currentUser.id) return true;
      const myName = currentUser.displayName.trim().toLowerCase();
      const myUname = currentUser.username.trim().toLowerCase();
      const payerName = friendsMap.get(tx.paidById)?.name.trim().toLowerCase() ?? '';
      if (payerName === myName || payerName === myUname) return true;
      return tx.shares.some((s) => {
        const sName = friendsMap.get(s.friendId)?.name.trim().toLowerCase() ?? '';
        return sName === myName || sName === myUname;
      });
    },
    [currentUser, friendsMap]
  );

  const isMyFriendId = useCallback(
    (friendId: string) => {
      if (!currentUser) return false;
      if (currentUser.role === 'host') return true;
      const myName = currentUser.displayName.trim().toLowerCase();
      const myUname = currentUser.username.trim().toLowerCase();
      const fname = friendsMap.get(friendId)?.name.trim().toLowerCase() ?? '';
      return fname === myName || fname === myUname;
    },
    [currentUser, friendsMap]
  );

  const canActOnTransfer = useCallback(
    (tr: SimplifiedTransfer) => isMyFriendId(tr.fromId) || isMyFriendId(tr.toId),
    [isMyFriendId]
  );

  const canActOnPaymentRequest = useCallback(
    (pr: PaymentRequest) => isMyFriendId(pr.fromFriendId) || isMyFriendId(pr.toFriendId),
    [isMyFriendId]
  );

  if (!authStatus) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F7F8F9] dark:bg-[#090D16]">
        <div className="w-6 h-6 rounded-full border-2 border-emerald-700 border-t-transparent animate-spin" />
      </div>
    );
  }

  if (!authToken || !currentUser) {
    return (
      <AuthScreen
        authStatus={authStatus}
        onAuthenticated={(token, user) => {
          setAuthToken(token);
          setCurrentUser(user);
          setAuthStatus({ needsHostSetup: false, envPasscodeConfigured: authStatus.envPasscodeConfigured });
        }}
      />
    );
  }

  const isHost = currentUser.role === 'host';

  const handleCreateCircle = (circle: Circle) => {
    void dispatchMutation('UPSERT_CIRCLE', { circle });
    setActiveCircleId(circle.id);
    setSidebarOpen(false);
  };

  const handleDeleteCircle = (circleId: string) => {
    if (store.circles.length <= 1) return;
    void dispatchMutation('DELETE_CIRCLE', { circleId });
  };

  const handleAddFriends = (newFriends: Friend[]) => {
    if (!activeCircle || newFriends.length === 0) return;
    void dispatchMutation('ADD_FRIENDS', {
      circleId: activeCircle.id,
      friends: newFriends,
    });
  };

  const handleUpdateFriend = (friendId: string, name: string, email?: string) => {
    if (!activeCircle) return;
    void dispatchMutation('UPDATE_FRIEND', {
      circleId: activeCircle.id,
      friendId,
      name,
      email,
    });
  };

  const handleRemoveFriend = (friendId: string) => {
    if (!activeCircle) return;
    void dispatchMutation('REMOVE_FRIEND', {
      circleId: activeCircle.id,
      friendId,
    });
  };

  const handleAddTransactions = async (txs: Transaction[]) => {
    for (const tx of txs) {
      await dispatchMutation('ADD_TRANSACTION', { transaction: tx });
    }
  };

  const handleUpdateTransaction = (tx: Transaction) => {
    void dispatchMutation('UPDATE_TRANSACTION', { transaction: tx });
  };

  const handleDeleteTransaction = (transactionId: string) => {
    void dispatchMutation('DELETE_TRANSACTION', { transactionId });
  };

  const handleSettleTransfer = (transfer: SimplifiedTransfer) => {
    if (!activeCircle) return;
    const fromName = friendsMap.get(transfer.fromId)?.name ?? 'Friend';
    const toName = friendsMap.get(transfer.toId)?.name ?? 'Friend';

    const tx: Transaction = {
      id: makeId('settle'),
      circleId: activeCircle.id,
      type: 'settlement',
      title: `${fromName} → ${toName}`,
      totalMinor: transfer.amountMinor,
      paidById: transfer.fromId,
      shares: [{ friendId: transfer.toId, amountMinor: transfer.amountMinor }],
      createdAt: Date.now(),
    };

    void dispatchMutation('ADD_TRANSACTION', { transaction: tx });

    for (const pr of circleRequests) {
      if (
        pr.status === 'pending' &&
        pr.fromFriendId === transfer.fromId &&
        pr.toFriendId === transfer.toId &&
        pr.amountMinor === transfer.amountMinor
      ) {
        void dispatchMutation('UPDATE_PAYMENT_REQUEST', {
          requestId: pr.id,
          status: 'settled',
        });
      }
    }

    addToast({
      title: 'Settled',
      body: `${fromName} → ${toName} · ${formatMoney(transfer.amountMinor, 'BDT')}`,
    });
  };

  const handleRequestPaymentFromTransfer = (transfer: SimplifiedTransfer) => {
    if (!activeCircle) return;
    const pr: PaymentRequest = {
      id: makeId('pr'),
      circleId: activeCircle.id,
      fromFriendId: transfer.fromId,
      toFriendId: transfer.toId,
      amountMinor: transfer.amountMinor,
      note: activeCircle.name,
      status: 'pending',
      createdAt: Date.now(),
    };
    void dispatchMutation('CREATE_PAYMENT_REQUEST', { paymentRequest: pr });
  };

  const handleCreateCustomPaymentRequest = (data: {
    fromFriendId: string;
    toFriendId: string;
    amountMinor: number;
    note: string;
  }) => {
    if (!activeCircle) return;
    const pr: PaymentRequest = {
      id: makeId('pr'),
      circleId: activeCircle.id,
      fromFriendId: data.fromFriendId,
      toFriendId: data.toFriendId,
      amountMinor: data.amountMinor,
      note: data.note,
      status: 'pending',
      createdAt: Date.now(),
    };
    void dispatchMutation('CREATE_PAYMENT_REQUEST', { paymentRequest: pr });
  };

  const handleSettlePaymentRequest = (pr: PaymentRequest) => {
    const circle = store.circles.find((c) => c.id === pr.circleId);
    const fromName =
      circle?.friends.find((f) => f.id === pr.fromFriendId)?.name ?? 'Friend';
    const toName =
      circle?.friends.find((f) => f.id === pr.toFriendId)?.name ?? 'Friend';

    const settlementTransaction: Transaction = {
      id: makeId('settle'),
      circleId: pr.circleId,
      type: 'settlement',
      title: `${fromName} → ${toName}`,
      note: pr.note,
      totalMinor: pr.amountMinor,
      paidById: pr.fromFriendId,
      shares: [{ friendId: pr.toFriendId, amountMinor: pr.amountMinor }],
      createdAt: Date.now(),
    };

    void dispatchMutation('UPDATE_PAYMENT_REQUEST', {
      requestId: pr.id,
      status: 'settled',
      settlementTransaction,
    });
  };

  const handleDismissPaymentRequest = (pr: PaymentRequest) => {
    void dispatchMutation('UPDATE_PAYMENT_REQUEST', {
      requestId: pr.id,
      status: 'dismissed',
    });
  };

  const handleTogglePush = async () => {
    if (push.isSubscribed || push.permission === 'granted') {
      await push.disablePush();
      addToast({
        title: 'Push Alerts Off',
        body: 'Payment notifications paused.',
      });
    } else {
      const res = await push.enablePush();
      if (res.ok) {
        addToast({
          title: 'Push Alerts On',
          body: 'Real-time payment alerts enabled.',
        });
        await push.showLocalNotification(
          'Moneybag Alerts Active',
          'Real-time payment request alerts are enabled.'
        );
      } else {
        addToast({
          title: 'Permission Required',
          body: res.reason ?? 'Allow notifications in browser settings.',
        });
      }
    }
  };

  const handleSendTestPush = async () => {
    if (!activeCircle) return;
    if (push.isSubscribed && authToken) {
      await fetch('/api/push/test', {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}` },
      }).catch(() => {});
    }
    await push.showLocalNotification(
      'Moneybag Alert',
      `${activeCircle.name} · BDT alerts active`
    );
    addToast({
      title: 'Test Alert Sent',
      body: 'Push delivery verified.',
    });
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F7F8F9] text-slate-900 dark:bg-[#090D16] dark:text-slate-100">
      {/* Top Bar Contract: Zone 1 Brand — Zone 2 4 Nav Links — Zone 3 1 Primary CTA */}
      <header className="sticky top-0 z-30 h-16 border-b border-slate-200/80 bg-white/95 backdrop-blur-sm px-4 lg:px-6 flex items-center justify-between gap-8 dark:border-slate-800/80 dark:bg-[#0F1623]/95">
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => setSidebarOpen((v) => !v)}
            aria-label="Toggle sidebar"
            className="lg:hidden p-2 -ml-2 rounded-lg text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <Menu className="w-5 h-5" />
          </button>
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('overview');
            }}
            className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 flex items-center gap-2.5 dark:text-slate-100"
          >
            <svg
              className="w-6 h-6 shrink-0"
              viewBox="0 0 32 32"
              fill="none"
              aria-hidden="true"
            >
              <rect width="32" height="32" rx="8" fill="#065F46" />
              <path
                d="M12 9.5C12 8.67 12.67 8 13.5 8H18.5C19.33 8 20 8.67 20 9.5L18.8 12H13.2L12 9.5Z"
                fill="#ECFDF5"
              />
              <path
                d="M9.5 18C9.5 14.8 12.2 13.2 16 13.2C19.8 13.2 22.5 14.8 22.5 18C22.5 22.1 20.3 24.5 16 24.5C11.7 24.5 9.5 22.1 9.5 18Z"
                fill="#ECFDF5"
              />
              <path
                d="M16 15.8V21.8M14 17.6H18"
                stroke="#065F46"
                strokeWidth="1.8"
                strokeLinecap="round"
              />
            </svg>
            Moneybag
          </a>
        </div>

        <nav
          aria-label="Primary sections"
          className="hidden md:flex items-center gap-7 text-sm font-medium"
        >
          {(
            [
              { id: 'overview', label: 'Overview' },
              { id: 'ledger', label: 'Ledger' },
              {
                id: 'settlements',
                label:
                  pendingRequestCount > 0
                    ? `Settlements (${pendingRequestCount})`
                    : 'Settlements',
              },
              { id: 'friends', label: isHost ? 'Friends & Access' : 'Friends' },
            ] as const
          ).map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`h-16 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'border-emerald-800 text-slate-900 dark:border-emerald-500 dark:text-slate-100'
                    : 'border-transparent text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>
      </header>

      {/* Mobile Nav */}
      <div className="md:hidden border-b border-slate-200/80 bg-white px-4 flex items-center gap-5 overflow-x-auto dark:border-slate-800/80 dark:bg-[#0F1623]">
        {(
          [
            { id: 'overview', label: 'Overview' },
            { id: 'ledger', label: 'Ledger' },
            { id: 'settlements', label: 'Settlements' },
            { id: 'friends', label: 'Friends' },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setActiveTab(item.id)}
            className={`py-3 text-xs font-medium border-b-2 whitespace-nowrap shrink-0 ${
              activeTab === item.id
                ? 'border-emerald-800 text-slate-900 dark:border-emerald-500 dark:text-slate-100'
                : 'border-transparent text-slate-500 dark:text-slate-400'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Main Workspace */}
      <div className="flex-1 flex relative">
        {sidebarOpen && (
          <div
            className="fixed inset-0 z-30 bg-slate-950/45 lg:hidden"
            onClick={() => setSidebarOpen(false)}
          />
        )}

        <aside
          className={`fixed lg:sticky top-16 z-40 h-[calc(100vh-4rem)] w-64 shrink-0 border-r border-slate-200/80 bg-white flex flex-col justify-between transition-transform duration-200 dark:border-slate-800/80 dark:bg-[#0F1623] ${
            sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
          }`}
        >
          <div className="p-4 overflow-y-auto space-y-6">
            <div>
              <div className="flex items-center justify-between px-2 pb-2">
                <span className="text-xs font-semibold text-slate-400 dark:text-slate-500">
                  Circles
                </span>
                {isHost && (
                  <button
                    type="button"
                    onClick={() => setCircleModalOpen(true)}
                    className="text-xs font-medium text-emerald-800 hover:underline whitespace-nowrap shrink-0 dark:text-emerald-400"
                  >
                    + New
                  </button>
                )}
              </div>

              <div className="space-y-1">
                {store.circles.map((circle) => {
                  const selected = circle.id === activeCircle?.id;
                  return (
                    <div
                      key={circle.id}
                      className={`group flex items-center justify-between rounded-lg px-2.5 py-2 transition-colors ${
                        selected
                          ? 'bg-slate-100 text-slate-900 dark:bg-slate-800/90 dark:text-slate-100'
                          : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/40 dark:hover:text-slate-200'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setActiveCircleId(circle.id);
                          setSidebarOpen(false);
                        }}
                        className="flex-1 text-left min-w-0"
                      >
                        <div className="text-sm font-medium truncate">
                          {circle.name}
                        </div>
                        <div className="text-[11px] text-slate-400 dark:text-slate-500">
                          {circle.friends.length} friends · BDT
                        </div>
                      </button>

                      {isHost && store.circles.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleDeleteCircle(circle.id)}
                          aria-label={`Delete ${circle.name}`}
                          className="opacity-0 group-hover:opacity-100 p-1 rounded text-slate-400 hover:text-rose-600 transition-opacity"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="pt-4 border-t border-slate-100 dark:border-slate-800/80 space-y-1.5">
              <div className="px-2 pb-1 text-xs font-semibold text-slate-400 dark:text-slate-500">
                Preferences
              </div>

              <button
                type="button"
                onClick={() => void handleTogglePush()}
                disabled={push.busy}
                className="w-full px-2.5 py-2 rounded-lg flex items-center justify-between text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors dark:text-slate-200 dark:hover:bg-slate-800/60"
              >
                <span className="flex items-center gap-2">
                  {push.isSubscribed || push.permission === 'granted' ? (
                    <Bell className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                  ) : (
                    <BellOff className="w-3.5 h-3.5 text-slate-400" />
                  )}
                  Push Alerts
                </span>
                <span className="text-[11px] text-slate-400 dark:text-slate-500">
                  {push.isSubscribed || push.permission === 'granted' ? 'On' : 'Off'}
                </span>
              </button>

              {(push.isSubscribed || push.permission === 'granted') && (
                <button
                  type="button"
                  onClick={() => void handleSendTestPush()}
                  className="w-full px-2.5 py-1.5 rounded-lg text-left text-xs text-emerald-800 hover:bg-emerald-50 transition-colors dark:text-emerald-400 dark:hover:bg-emerald-950/40"
                >
                  Test Alert
                </button>
              )}

              <button
                type="button"
                onClick={() => setDarkMode((v) => !v)}
                className="w-full px-2.5 py-2 rounded-lg flex items-center justify-between text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors dark:text-slate-200 dark:hover:bg-slate-800/60"
              >
                <span className="flex items-center gap-2">
                  {darkMode ? (
                    <Sun className="w-3.5 h-3.5 text-amber-500" />
                  ) : (
                    <Moon className="w-3.5 h-3.5 text-slate-500" />
                  )}
                  Theme
                </span>
                <span className="text-[11px] text-slate-400 dark:text-slate-500">
                  {darkMode ? 'Dark' : 'Light'}
                </span>
              </button>
            </div>
          </div>

          <div className="p-4 border-t border-slate-100 space-y-3 dark:border-slate-800/80">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-900 truncate dark:text-slate-100">
                  {currentUser.displayName}
                </div>
                <div className="text-[11px] text-slate-400 dark:text-slate-500 truncate">
                  @{currentUser.username} · {isHost ? 'Main Host' : 'Member'}
                </div>
              </div>
              <button
                type="button"
                onClick={handleLogout}
                title="Sign out"
                aria-label="Sign out"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-800 hover:bg-slate-100 transition-colors dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>

            <PWAInstallButton />

            <div className="flex items-center justify-between text-[11px] text-slate-400 dark:text-slate-500">
              <span>
                {!isOnline
                  ? 'Offline mode'
                  : pendingSyncCount > 0
                    ? `${pendingSyncCount} queued`
                    : 'Synced'}
              </span>
              {isOnline && pendingSyncCount > 0 && (
                <button
                  type="button"
                  onClick={() => void flushOutbox()}
                  className="text-emerald-800 font-medium hover:underline dark:text-emerald-400"
                >
                  Sync
                </button>
              )}
            </div>
          </div>
        </aside>

        <main className="flex-1 min-w-0">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-7 space-y-7">
            {(!isOnline || pendingSyncCount > 0 || isSyncing) && (
              <div className="rounded-xl border border-amber-200 bg-amber-50/80 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/30 dark:text-amber-200">
                <div className="flex items-center gap-2">
                  <WifiOff className="w-4 h-4 shrink-0" />
                  <span>
                    {!isOnline
                      ? `Offline — saved locally${pendingSyncCount > 0 ? ` (${pendingSyncCount} queued)` : ''}`
                      : isSyncing
                        ? 'Syncing offline queue...'
                        : `${pendingSyncCount} queued`}
                  </span>
                </div>
                {isOnline && pendingSyncCount > 0 && (
                  <button
                    type="button"
                    onClick={() => void flushOutbox()}
                    className="inline-flex items-center gap-1.5 font-medium underline hover:no-underline"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Sync Now
                  </button>
                )}
              </div>
            )}

            {activeCircle && (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-200/80 dark:border-slate-800/80">
                <div>
                  <h1 className="text-2xl font-bold tracking-tight text-slate-900 text-balance dark:text-slate-100">
                    {activeCircle.name}
                  </h1>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    {activeCircle.friends.length} friends · BDT (৳)
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingTransaction(null);
                      setRecordDirection('gave');
                      setRecordModalOpen(true);
                    }}
                    className="px-3.5 py-2 rounded-lg bg-emerald-800 text-xs font-medium text-white hover:bg-emerald-900 transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 dark:bg-emerald-600 dark:hover:bg-emerald-500"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Give Money
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setEditingTransaction(null);
                      setRecordDirection('borrowed');
                      setRecordModalOpen(true);
                    }}
                    className="px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Borrow Money
                  </button>

                  {isHost && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('friends')}
                      className="px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      Friends &amp; Logins
                    </button>
                  )}

                  {activeCircle.friends.length >= 2 && (
                    <button
                      type="button"
                      onClick={() => setRequestModalOpen(true)}
                      className="px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      <Bell className="w-3.5 h-3.5" />
                      Request Payment
                    </button>
                  )}
                </div>
              </div>
            )}

            {!hydrated && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {[0, 1, 2, 3].map((idx) => (
                  <div
                    key={idx}
                    className="h-24 rounded-xl border border-slate-200/80 bg-white animate-pulse dark:border-slate-800/80 dark:bg-[#0F1623]"
                  />
                ))}
              </div>
            )}

            {hydrated && activeCircle && activeTab === 'overview' && (
              <div className="space-y-6">
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                  <div className="rounded-xl border border-slate-200/80 bg-white p-4 sm:p-5 dark:border-slate-800/80 dark:bg-[#0F1623]">
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      Total Spend
                    </div>
                    <div className="mt-2 font-mono text-xl font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                      {formatMoney(totalSpendMinor, 'BDT')}
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200/80 bg-white p-4 sm:p-5 dark:border-slate-800/80 dark:bg-[#0F1623]">
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      Friends
                    </div>
                    <div className="mt-2 font-mono text-xl font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                      {activeCircle.friends.length}
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200/80 bg-white p-4 sm:p-5 dark:border-slate-800/80 dark:bg-[#0F1623]">
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      Unsettled
                    </div>
                    <div className="mt-2 font-mono text-xl font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                      {formatMoney(totalUnsettledMinor, 'BDT')}
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200/80 bg-white p-4 sm:p-5 dark:border-slate-800/80 dark:bg-[#0F1623]">
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      Min Transfers
                    </div>
                    <div className="mt-2 font-mono text-xl font-semibold text-emerald-700 tabular-nums dark:text-emerald-400">
                      {simplifiedTransfers.length}
                      {rawEdgeCount > simplifiedTransfers.length && (
                        <span className="ml-2 font-sans text-xs font-normal text-slate-400 dark:text-slate-500">
                          from {rawEdgeCount}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {activeCircle.friends.length === 0 ? (
                  <section className="rounded-xl border border-slate-200/80 bg-white p-10 text-center dark:border-slate-800/80 dark:bg-[#0F1623]">
                    <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                      No friends in {activeCircle.name}
                    </h2>
                    {isHost && (
                      <div className="mt-4 flex items-center justify-center gap-3">
                        <button
                          type="button"
                          onClick={() => setActiveTab('friends')}
                          className="px-4 py-2 rounded-lg bg-emerald-800 text-xs font-medium text-white hover:bg-emerald-900 transition-colors dark:bg-emerald-600 dark:hover:bg-emerald-500"
                        >
                          Add Friends
                        </button>
                      </div>
                    )}
                  </section>
                ) : (
                  <>
                    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
                      <section className="xl:col-span-7 rounded-xl border border-slate-200/80 bg-white p-5 sm:p-6 dark:border-slate-800/80 dark:bg-[#0F1623]">
                        <div className="flex items-baseline justify-between pb-4">
                          <h2 className="text-base font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                            Net Balances
                          </h2>
                          <span className="text-xs font-mono text-slate-400 tabular-nums dark:text-slate-500">
                            BDT (৳)
                          </span>
                        </div>

                        <NetBalanceChart
                          friends={activeCircle.friends}
                          balances={balances}
                          currency="BDT"
                          onSelectFriend={() => setActiveTab('ledger')}
                        />
                      </section>

                      <section className="xl:col-span-5 rounded-xl border border-slate-200/80 bg-white p-5 sm:p-6 dark:border-slate-800/80 dark:bg-[#0F1623]">
                        <SettlementPlan
                          transfers={simplifiedTransfers}
                          rawEdgeCount={rawEdgeCount}
                          friendsMap={friendsMap}
                          currency="BDT"
                          paymentRequests={circleRequests}
                          canActOnTransfer={canActOnTransfer}
                          canActOnPaymentRequest={canActOnPaymentRequest}
                          onSettleTransfer={handleSettleTransfer}
                          onRequestPayment={handleRequestPaymentFromTransfer}
                          onSettlePaymentRequest={handleSettlePaymentRequest}
                          onDismissPaymentRequest={handleDismissPaymentRequest}
                        />
                      </section>
                    </div>

                    <section className="rounded-xl border border-slate-200/80 bg-white p-5 sm:p-6 dark:border-slate-800/80 dark:bg-[#0F1623]">
                      <div className="flex items-center justify-between pb-4 border-b border-slate-100 mb-4 dark:border-slate-800/80">
                        <h2 className="text-base font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                          Recent Ledger
                        </h2>
                        {circleTransactions.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setActiveTab('ledger')}
                            className="text-xs font-medium text-emerald-800 hover:underline whitespace-nowrap shrink-0 dark:text-emerald-400"
                          >
                            View All
                          </button>
                        )}
                      </div>

                      <ActivityLedger
                        transactions={circleTransactions.slice(0, 6)}
                        friends={activeCircle.friends}
                        friendsMap={friendsMap}
                        currency="BDT"
                        canModifyTransaction={canModifyTransaction}
                        onEditTransaction={(tx) => {
                          setEditingTransaction(tx);
                          setRecordModalOpen(true);
                        }}
                        onDeleteTransaction={handleDeleteTransaction}
                        onRecordFirst={() => {
                          setEditingTransaction(null);
                          setRecordModalOpen(true);
                        }}
                      />
                    </section>
                  </>
                )}
              </div>
            )}

            {hydrated && activeCircle && activeTab === 'ledger' && (
              <section className="rounded-xl border border-slate-200/80 bg-white p-5 sm:p-6 dark:border-slate-800/80 dark:bg-[#0F1623]">
                <div className="flex items-baseline justify-between pb-4 border-b border-slate-100 mb-4 dark:border-slate-800/80">
                  <h2 className="text-base font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                    Ledger
                  </h2>
                  <span className="font-mono text-xs text-slate-400 tabular-nums dark:text-slate-500">
                    {circleTransactions.length}
                  </span>
                </div>

                <ActivityLedger
                  transactions={circleTransactions}
                  friends={activeCircle.friends}
                  friendsMap={friendsMap}
                  currency="BDT"
                  canModifyTransaction={canModifyTransaction}
                  onEditTransaction={(tx) => {
                    setEditingTransaction(tx);
                    setRecordModalOpen(true);
                  }}
                  onDeleteTransaction={handleDeleteTransaction}
                  onRecordFirst={() => {
                    setEditingTransaction(null);
                    setRecordModalOpen(true);
                  }}
                />
              </section>
            )}

            {hydrated && activeCircle && activeTab === 'settlements' && (
              <section className="rounded-xl border border-slate-200/80 bg-white p-5 sm:p-6 dark:border-slate-800/80 dark:bg-[#0F1623]">
                <SettlementPlan
                  transfers={simplifiedTransfers}
                  rawEdgeCount={rawEdgeCount}
                  friendsMap={friendsMap}
                  currency="BDT"
                  paymentRequests={circleRequests}
                  canActOnTransfer={canActOnTransfer}
                  canActOnPaymentRequest={canActOnPaymentRequest}
                  onSettleTransfer={handleSettleTransfer}
                  onRequestPayment={handleRequestPaymentFromTransfer}
                  onSettlePaymentRequest={handleSettlePaymentRequest}
                  onDismissPaymentRequest={handleDismissPaymentRequest}
                />
              </section>
            )}

            {hydrated && activeCircle && activeTab === 'friends' && (
              <FriendsManager
                circleId={activeCircle.id}
                friends={activeCircle.friends}
                balances={balances}
                transactions={circleTransactions}
                currency="BDT"
                currentUser={currentUser}
                authToken={authToken}
                memberAccounts={memberAccounts}
                onRefreshAccounts={() => void fetchMemberAccounts()}
                onRefreshStore={() => void refreshFromServer()}
                onAddFriends={handleAddFriends}
                onUpdateFriend={handleUpdateFriend}
                onRemoveFriend={handleRemoveFriend}
                onEditTransaction={(tx) => {
                  setEditingTransaction(tx);
                  setRecordModalOpen(true);
                }}
                onDeleteTransaction={handleDeleteTransaction}
              />
            )}
          </div>
        </main>
      </div>

      {/* Real-Time Notification Toasts */}
      {toasts.length > 0 && (
        <div
          aria-live="polite"
          className="fixed bottom-4 right-4 z-50 flex flex-col gap-2.5 w-full max-w-sm px-4 sm:px-0"
        >
          {toasts.map((toast) => (
            <div
              key={toast.id}
              className="rounded-xl border border-slate-200 bg-white p-4 shadow-xl dark:border-slate-700 dark:bg-slate-900"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {toast.title}
                  </div>
                  <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
                    {toast.body}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setToasts((prev) => prev.filter((t) => t.id !== toast.id))
                  }
                  aria-label="Dismiss"
                  className="p-1 rounded text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              {toast.paymentRequest && toast.paymentRequest.status === 'pending' ? (
                <div className="mt-3 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (toast.paymentRequest) {
                        handleSettlePaymentRequest(toast.paymentRequest);
                      }
                      setToasts((prev) => prev.filter((t) => t.id !== toast.id));
                    }}
                    className="px-3 py-1.5 rounded-lg bg-emerald-800 text-xs font-medium text-white hover:bg-emerald-900 transition-colors"
                  >
                    Settle Now
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('settlements');
                      setToasts((prev) => prev.filter((t) => t.id !== toast.id));
                    }}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                  >
                    View
                  </button>
                </div>
              ) : (
                toast.linkTab && (
                  <div className="mt-3 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        if (toast.linkTab) {
                          setActiveTab(toast.linkTab);
                        }
                        setToasts((prev) => prev.filter((t) => t.id !== toast.id));
                      }}
                      className="px-3 py-1.5 rounded-lg bg-emerald-800 text-xs font-medium text-white hover:bg-emerald-900 transition-colors"
                    >
                      View Ledger
                    </button>
                  </div>
                )
              )}
            </div>
          ))}
        </div>
      )}

      {activeCircle && (
        <>
          <RecordEntryModal
            isOpen={recordModalOpen}
            onClose={() => {
              setRecordModalOpen(false);
              setEditingTransaction(null);
            }}
            circleId={activeCircle.id}
            currency="BDT"
            friends={activeCircle.friends}
            currentUser={currentUser}
            initialDirection={recordDirection}
            editingTransaction={editingTransaction}
            onSubmitTransactions={handleAddTransactions}
            onUpdateTransaction={handleUpdateTransaction}
          />
          <PaymentRequestModal
            isOpen={requestModalOpen}
            onClose={() => setRequestModalOpen(false)}
            friends={activeCircle.friends}
            currency="BDT"
            currentUser={currentUser}
            onSendRequest={handleCreateCustomPaymentRequest}
          />
        </>
      )}

      {isHost && (
        <CircleModal
          isOpen={circleModalOpen}
          onClose={() => setCircleModalOpen(false)}
          onCreateCircle={handleCreateCircle}
        />
      )}
    </div>
  );
}
