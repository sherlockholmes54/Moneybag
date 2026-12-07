import React, { useMemo, useState } from 'react';
import { Pencil, Shield, Trash2, UserPlus, Users } from 'lucide-react';
import type { AuthUser, CurrencyCode, Friend, Transaction } from '../types.ts';
import { FRIEND_COLORS, formatMoney, getInitials } from '../utils/finance.ts';

interface FriendsManagerProps {
  circleId: string;
  friends: Friend[];
  balances: Map<string, number>;
  transactions: Transaction[];
  currency: CurrencyCode;
  currentUser: AuthUser;
  authToken: string;
  memberAccounts: AuthUser[];
  onRefreshAccounts: () => void;
  onRefreshStore: () => void;
  onAddFriends: (newFriends: Friend[]) => void;
  onUpdateFriend: (friendId: string, name: string, email?: string) => void;
  onRemoveFriend: (friendId: string) => void;
  onEditTransaction: (tx: Transaction) => void;
  onDeleteTransaction: (txId: string) => void;
}

function makeFriendId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `f-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `f-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export const FriendsManager: React.FC<FriendsManagerProps> = ({
  circleId,
  friends,
  balances,
  transactions,
  currency,
  currentUser,
  authToken,
  memberAccounts,
  onRefreshAccounts,
  onRefreshStore,
  onAddFriends,
  onUpdateFriend,
  onRemoveFriend,
  onEditTransaction,
  onDeleteTransaction,
}) => {
  const isHost = currentUser.role === 'host';

  const [mode, setMode] = useState<'bulk' | 'single'>('bulk');
  const [singleName, setSingleName] = useState('');
  const [singleEmail, setSingleEmail] = useState('');
  const [bulkText, setBulkText] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);

  // Member login account creation (Host only)
  const [acctName, setAcctName] = useState('');
  const [acctUsername, setAcctUsername] = useState('');
  const [acctPassword, setAcctPassword] = useState('');
  const [acctError, setAcctError] = useState<string | null>(null);
  const [acctSuccess, setAcctSuccess] = useState<string | null>(null);

  // Host editing member + values
  const [editingFriendId, setEditingFriendId] = useState<string | null>(null);
  const [editFriendName, setEditFriendName] = useState('');
  const [editFriendEmail, setEditFriendEmail] = useState('');
  const [editLinkedUsername, setEditLinkedUsername] = useState('');
  const [editLinkedPassword, setEditLinkedPassword] = useState('');
  const [editMemberError, setEditMemberError] = useState<string | null>(null);
  const [confirmRemoveFriendId, setConfirmRemoveFriendId] = useState<string | null>(null);

  // Host editing login account directly
  const [editingAccountId, setEditingAccountId] = useState<string | null>(null);
  const [editAcctDisplayName, setEditAcctDisplayName] = useState('');
  const [editAcctUsername, setEditAcctUsername] = useState('');
  const [editAcctPassword, setEditAcctPassword] = useState('');
  const [confirmDeleteAccountId, setConfirmDeleteAccountId] = useState<string | null>(null);

  const existingNamesLower = useMemo(
    () => new Set(friends.map((f) => f.name.trim().toLowerCase())),
    [friends]
  );

  const friendsMap = useMemo(
    () => new Map(friends.map((f) => [f.id, f])),
    [friends]
  );

  const parsedBulkNames = useMemo(() => {
    const rawTokens = bulkText
      .split(/[\n,;]+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    const seen = new Set<string>();
    const unique: string[] = [];
    for (const token of rawTokens) {
      const lower = token.toLowerCase();
      if (!existingNamesLower.has(lower) && !seen.has(lower)) {
        seen.add(lower);
        unique.push(token);
      }
    }
    return unique;
  }, [bulkText, existingNamesLower]);

  const txByFriend = useMemo(() => {
    const map = new Map<string, Transaction[]>();
    for (const tx of transactions) {
      const seen = new Set<string>();
      seen.add(tx.paidById);
      for (const s of tx.shares) seen.add(s.friendId);
      for (const fid of seen) {
        const list = map.get(fid) ?? [];
        list.push(tx);
        map.set(fid, list);
      }
    }
    return map;
  }, [transactions]);

  const accountByFriendName = useMemo(() => {
    const map = new Map<string, AuthUser>();
    for (const u of memberAccounts) {
      map.set(u.displayName.trim().toLowerCase(), u);
      map.set(u.username.trim().toLowerCase(), u);
    }
    return map;
  }, [memberAccounts]);

  const handleAddSingle = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = singleName.trim();
    if (!trimmed) return;
    if (existingNamesLower.has(trimmed.toLowerCase())) {
      setFeedback(`${trimmed} is already in this circle.`);
      return;
    }

    const newFriend: Friend = {
      id: makeFriendId(),
      name: trimmed,
      email: singleEmail.trim() || undefined,
      color: FRIEND_COLORS[friends.length % FRIEND_COLORS.length],
      createdAt: Date.now(),
    };

    onAddFriends([newFriend]);
    setSingleName('');
    setSingleEmail('');
    setFeedback(`Added ${trimmed}.`);
  };

  const handleAddBulk = (e: React.FormEvent) => {
    e.preventDefault();
    if (parsedBulkNames.length === 0) return;

    const now = Date.now();
    const newFriends: Friend[] = parsedBulkNames.map((name, idx) => ({
      id: `${makeFriendId()}-${idx}`,
      name,
      color: FRIEND_COLORS[(friends.length + idx) % FRIEND_COLORS.length],
      createdAt: now + idx,
    }));

    onAddFriends(newFriends);
    setBulkText('');
    setFeedback(`Added ${newFriends.length} friends.`);
  };

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setAcctError(null);
    setAcctSuccess(null);

    try {
      const res = await fetch('/api/auth/users', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          displayName: acctName.trim(),
          username: acctUsername.trim(),
          password: acctPassword,
          circleId,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        user?: AuthUser;
        error?: string;
      };
      if (!res.ok) {
        setAcctError(data.error || 'Could not create account.');
        return;
      }
      setAcctName('');
      setAcctUsername('');
      setAcctPassword('');
      setAcctSuccess(`Login created for ${data.user?.displayName}`);
      onRefreshAccounts();
      onRefreshStore();
    } catch {
      setAcctError('Network error.');
    }
  };

  const openFriendEditor = (friend: Friend, linkedUser?: AuthUser) => {
    if (editingFriendId === friend.id) {
      setEditingFriendId(null);
      return;
    }
    setEditingFriendId(friend.id);
    setEditFriendName(friend.name);
    setEditFriendEmail(friend.email ?? '');
    setEditLinkedUsername(linkedUser?.username ?? '');
    setEditLinkedPassword('');
    setEditMemberError(null);
    setConfirmRemoveFriendId(null);
  };

  const handleSaveFriendEdit = async (friend: Friend, linkedUser?: AuthUser) => {
    setEditMemberError(null);
    const trimmedName = editFriendName.trim();
    if (!trimmedName) {
      setEditMemberError('Name is required.');
      return;
    }

    if (linkedUser) {
      const payload: Record<string, string> = {
        displayName: trimmedName,
        username: editLinkedUsername.trim(),
      };
      if (editLinkedPassword.length > 0) {
        if (editLinkedPassword.length < 6) {
          setEditMemberError('Password must be at least 6 characters.');
          return;
        }
        payload.password = editLinkedPassword;
      }
      try {
        const res = await fetch(`/api/auth/users/${linkedUser.id}`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify(payload),
        });
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) {
          setEditMemberError(data.error || 'Could not update user.');
          return;
        }
        onRefreshAccounts();
        onRefreshStore();
      } catch {
        setEditMemberError('Network error.');
        return;
      }
    }

    onUpdateFriend(friend.id, trimmedName, editFriendEmail.trim());
    setEditingFriendId(null);
  };

  const handleSaveAccountEdit = async (userId: string) => {
    setAcctError(null);
    setAcctSuccess(null);
    const payload: Record<string, string> = {
      displayName: editAcctDisplayName.trim(),
      username: editAcctUsername.trim(),
    };
    if (editAcctPassword.length > 0) {
      if (editAcctPassword.length < 6) {
        setAcctError('Password must be at least 6 characters.');
        return;
      }
      payload.password = editAcctPassword;
    }

    try {
      const res = await fetch(`/api/auth/users/${userId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setAcctError(data.error || 'Could not update user.');
        return;
      }
      setEditingAccountId(null);
      setEditAcctPassword('');
      setAcctSuccess('User updated.');
      onRefreshAccounts();
      onRefreshStore();
    } catch {
      setAcctError('Network error.');
    }
  };

  const handleDeleteAccount = async (userId: string, purgeFriend: boolean) => {
    setAcctError(null);
    try {
      const res = await fetch(
        `/api/auth/users/${userId}${purgeFriend ? '?purgeFriend=true' : ''}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${authToken}` },
        }
      );
      if (res.ok) {
        setConfirmDeleteAccountId(null);
        onRefreshAccounts();
        if (purgeFriend) {
          onRefreshStore();
        }
      } else {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setAcctError(data.error || 'Could not delete user.');
      }
    } catch {
      setAcctError('Network error.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {isHost && (
          <div className="lg:col-span-5 space-y-6">
            {/* Add Friends */}
            <div className="rounded-xl border border-slate-200/80 bg-white p-5 sm:p-6 dark:border-slate-800/80 dark:bg-[#0F1623]">
              <div className="flex items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
                <h2 className="text-base font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                  Add Friends
                </h2>
                <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
                  <button
                    type="button"
                    onClick={() => {
                      setMode('bulk');
                      setFeedback(null);
                    }}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      mode === 'bulk'
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
                    }`}
                  >
                    Bulk
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('single');
                      setFeedback(null);
                    }}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      mode === 'single'
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
                    }`}
                  >
                    Single
                  </button>
                </div>
              </div>

              {mode === 'bulk' ? (
                <form onSubmit={handleAddBulk} className="mt-4 space-y-4">
                  <div>
                    <label
                      htmlFor="bulk-friends-input"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                    >
                      Comma or line separated names
                    </label>
                    <textarea
                      id="bulk-friends-input"
                      rows={4}
                      value={bulkText}
                      onChange={(e) => {
                        setBulkText(e.target.value);
                        setFeedback(null);
                      }}
                      placeholder="Name 1, Name 2, Name 3..."
                      className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                    {parsedBulkNames.length > 0 && (
                      <p className="mt-1.5 text-xs text-slate-500 font-mono tabular-nums dark:text-slate-400">
                        {parsedBulkNames.length} ready
                      </p>
                    )}
                  </div>

                  <button
                    type="submit"
                    disabled={parsedBulkNames.length === 0}
                    className="w-full flex items-center justify-center gap-2 rounded-lg bg-emerald-800 px-4 py-2.5 text-sm font-medium text-white hover:bg-emerald-900 disabled:opacity-40 disabled:cursor-not-allowed transition-colors dark:bg-emerald-600 dark:hover:bg-emerald-500"
                  >
                    <Users className="w-4 h-4" />
                    Add {parsedBulkNames.length > 0 ? parsedBulkNames.length : ''} Friends
                  </button>
                </form>
              ) : (
                <form onSubmit={handleAddSingle} className="mt-4 space-y-4">
                  <div>
                    <label
                      htmlFor="single-friend-name"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                    >
                      Name
                    </label>
                    <input
                      id="single-friend-name"
                      type="text"
                      required
                      value={singleName}
                      onChange={(e) => {
                        setSingleName(e.target.value);
                        setFeedback(null);
                      }}
                      placeholder="Full name"
                      className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="single-friend-email"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                    >
                      Contact (optional)
                    </label>
                    <input
                      id="single-friend-email"
                      type="text"
                      value={singleEmail}
                      onChange={(e) => setSingleEmail(e.target.value)}
                      placeholder="Email or phone"
                      className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={!singleName.trim()}
                    className="w-full flex items-center justify-center gap-2 rounded-lg bg-emerald-800 px-4 py-2.5 text-sm font-medium text-white hover:bg-emerald-900 disabled:opacity-40 disabled:cursor-not-allowed transition-colors dark:bg-emerald-600 dark:hover:bg-emerald-500"
                  >
                    <UserPlus className="w-4 h-4" />
                    Add Friend
                  </button>
                </form>
              )}

              {feedback && (
                <p className="mt-3 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                  {feedback}
                </p>
              )}
            </div>

            {/* Host: Create Member Login Account */}
            <div className="rounded-xl border border-slate-200/80 bg-white p-5 sm:p-6 dark:border-slate-800/80 dark:bg-[#0F1623]">
              <div className="flex items-center gap-2 pb-4 border-b border-slate-100 dark:border-slate-800">
                <Shield className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                <h2 className="text-base font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                  Create Member Login
                </h2>
              </div>

              <form onSubmit={handleCreateAccount} className="mt-4 space-y-3.5">
                <div>
                  <label
                    htmlFor="acct-display-name"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Friend Name
                  </label>
                  <input
                    id="acct-display-name"
                    type="text"
                    required
                    list="circle-friend-names"
                    value={acctName}
                    onChange={(e) => setAcctName(e.target.value)}
                    placeholder="Select or type friend name"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                  <datalist id="circle-friend-names">
                    {friends.map((f) => (
                      <option key={f.id} value={f.name} />
                    ))}
                  </datalist>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="acct-username"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                    >
                      Username
                    </label>
                    <input
                      id="acct-username"
                      type="text"
                      required
                      value={acctUsername}
                      onChange={(e) => setAcctUsername(e.target.value)}
                      placeholder="username"
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="acct-password"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                    >
                      Password
                    </label>
                    <input
                      id="acct-password"
                      type="password"
                      required
                      minLength={6}
                      value={acctPassword}
                      onChange={(e) => setAcctPassword(e.target.value)}
                      placeholder="Min 6 chars"
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                </div>

                {acctError && (
                  <p className="text-xs font-medium text-rose-600 dark:text-rose-400">
                    {acctError}
                  </p>
                )}
                {acctSuccess && (
                  <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                    {acctSuccess}
                  </p>
                )}

                <button
                  type="submit"
                  className="w-full rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 transition-colors dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200"
                >
                  Create Login
                </button>
              </form>
            </div>
          </div>
        )}

        {/* Members Directory */}
        <div
          className={`${isHost ? 'lg:col-span-7' : 'lg:col-span-12'} space-y-6`}
        >
          <div className="rounded-xl border border-slate-200/80 bg-white p-5 sm:p-6 dark:border-slate-800/80 dark:bg-[#0F1623]">
            <div className="flex items-baseline justify-between pb-3.5 border-b border-slate-100 dark:border-slate-800">
              <h2 className="text-base font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                Members
              </h2>
              <span className="font-mono text-xs text-slate-500 tabular-nums dark:text-slate-400">
                {friends.length}
              </span>
            </div>

            {friends.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-400 dark:text-slate-500">
                No members yet.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {friends.map((friend) => {
                  const bal = balances.get(friend.id) ?? 0;
                  const friendTxs = txByFriend.get(friend.id) ?? [];
                  const txCount = friendTxs.length;
                  const linkedUser = accountByFriendName.get(
                    friend.name.trim().toLowerCase()
                  );
                  const isEditingThis = editingFriendId === friend.id;

                  return (
                    <div key={friend.id} className="py-3 space-y-3">
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <span
                            className="w-8 h-8 rounded-md flex items-center justify-center text-xs font-semibold text-white shrink-0"
                            style={{ backgroundColor: friend.color }}
                          >
                            {getInitials(friend.name)}
                          </span>
                          <div className="min-w-0">
                            <div className="text-sm font-medium text-slate-900 truncate dark:text-slate-100">
                              {friend.name}
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                              {txCount} {txCount === 1 ? 'entry' : 'entries'}
                              {linkedUser ? ` · @${linkedUser.username}` : ''}
                              {friend.email ? ` · ${friend.email}` : ''}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <span
                            className={`font-mono text-sm font-medium tabular-nums ${
                              bal > 0
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : bal < 0
                                  ? 'text-rose-700 dark:text-rose-400'
                                  : 'text-slate-400 dark:text-slate-500'
                            }`}
                          >
                            {formatMoney(bal, currency, { signed: true })}
                          </span>

                          {isHost &&
                            (confirmRemoveFriendId === friend.id ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    onRemoveFriend(friend.id);
                                    setConfirmRemoveFriendId(null);
                                  }}
                                  className="px-2 py-1 rounded text-[11px] font-medium bg-rose-600 text-white hover:bg-rose-700"
                                >
                                  Remove
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmRemoveFriendId(null)}
                                  className="px-2 py-1 rounded text-[11px] font-medium text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <div className="inline-flex items-center gap-0.5">
                                <button
                                  type="button"
                                  onClick={() => openFriendEditor(friend, linkedUser)}
                                  aria-label={`Edit ${friend.name}`}
                                  className="p-1.5 rounded-md text-slate-400 hover:text-emerald-700 hover:bg-emerald-50 transition-colors dark:hover:bg-emerald-950/40 dark:hover:text-emerald-400"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (txCount === 0 && bal === 0) {
                                      onRemoveFriend(friend.id);
                                    } else {
                                      setConfirmRemoveFriendId(friend.id);
                                    }
                                  }}
                                  aria-label={`Remove ${friend.name}`}
                                  className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ))}
                        </div>
                      </div>

                      {isHost && isEditingThis && (
                        <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 space-y-3 dark:border-slate-800 dark:bg-slate-900/50">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <div>
                              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                                Name
                              </label>
                              <input
                                type="text"
                                value={editFriendName}
                                onChange={(e) => setEditFriendName(e.target.value)}
                                className="mt-1 w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                                Contact (optional)
                              </label>
                              <input
                                type="text"
                                value={editFriendEmail}
                                onChange={(e) => setEditFriendEmail(e.target.value)}
                                placeholder="Email or phone"
                                className="mt-1 w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                              />
                            </div>
                          </div>

                          {linkedUser && (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                              <div>
                                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                                  Username
                                </label>
                                <input
                                  type="text"
                                  value={editLinkedUsername}
                                  onChange={(e) => setEditLinkedUsername(e.target.value)}
                                  className="mt-1 w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                                />
                              </div>
                              <div>
                                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                                  New Password (optional)
                                </label>
                                <input
                                  type="password"
                                  value={editLinkedPassword}
                                  onChange={(e) => setEditLinkedPassword(e.target.value)}
                                  placeholder="Leave blank to keep"
                                  className="mt-1 w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                                />
                              </div>
                            </div>
                          )}

                          {editMemberError && (
                            <p className="text-xs font-medium text-rose-600 dark:text-rose-400">
                              {editMemberError}
                            </p>
                          )}

                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingFriendId(null)}
                              className="px-2.5 py-1 rounded-md text-xs font-medium text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleSaveFriendEdit(friend, linkedUser)}
                              className="px-3 py-1 rounded-md bg-emerald-800 text-xs font-medium text-white hover:bg-emerald-900 dark:bg-emerald-600 dark:hover:bg-emerald-500"
                            >
                              Save Changes
                            </button>
                          </div>

                          {friendTxs.length > 0 && (
                            <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800 space-y-1.5">
                              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                                Values &amp; Entries ({friendTxs.length})
                              </div>
                              <div className="max-h-40 overflow-y-auto divide-y divide-slate-200/60 dark:divide-slate-800">
                                {friendTxs.map((tx) => {
                                  const payer = friendsMap.get(tx.paidById)?.name ?? '—';
                                  return (
                                    <div
                                      key={tx.id}
                                      className="py-1.5 flex items-center justify-between gap-2 text-xs"
                                    >
                                      <span className="truncate text-slate-700 dark:text-slate-300">
                                        {tx.title} ({payer})
                                      </span>
                                      <div className="flex items-center gap-1.5 shrink-0">
                                        <span className="font-mono font-medium text-slate-900 tabular-nums dark:text-slate-100">
                                          {formatMoney(tx.totalMinor, currency)}
                                        </span>
                                        <button
                                          type="button"
                                          onClick={() => onEditTransaction(tx)}
                                          aria-label={`Edit ${tx.title}`}
                                          className="p-1 rounded text-slate-400 hover:text-emerald-700 hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
                                        >
                                          <Pencil className="w-3 h-3" />
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => onDeleteTransaction(tx.id)}
                                          aria-label={`Delete ${tx.title}`}
                                          className="p-1 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                                        >
                                          <Trash2 className="w-3 h-3" />
                                        </button>
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Host: Registered Login Accounts */}
          {isHost && memberAccounts.length > 0 && (
            <div className="rounded-xl border border-slate-200/80 bg-white p-5 sm:p-6 dark:border-slate-800/80 dark:bg-[#0F1623]">
              <div className="flex items-baseline justify-between pb-3.5 border-b border-slate-100 dark:border-slate-800">
                <h2 className="text-base font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                  Login Accounts
                </h2>
                <span className="font-mono text-xs text-slate-500 tabular-nums dark:text-slate-400">
                  {memberAccounts.length}
                </span>
              </div>

              <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {memberAccounts.map((acct) => (
                  <div key={acct.id} className="py-3 space-y-2.5">
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                          {acct.displayName}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          @{acct.username} · {acct.role === 'host' ? 'Main Host' : 'Member'}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            if (editingAccountId === acct.id) {
                              setEditingAccountId(null);
                            } else {
                              setEditingAccountId(acct.id);
                              setEditAcctDisplayName(acct.displayName);
                              setEditAcctUsername(acct.username);
                              setEditAcctPassword('');
                              setConfirmDeleteAccountId(null);
                            }
                          }}
                          className="px-2.5 py-1 rounded-md border border-slate-200 text-xs font-medium text-slate-600 hover:bg-slate-50 flex items-center gap-1 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                        >
                          <Pencil className="w-3 h-3" />
                          Edit
                        </button>

                        {acct.role !== 'host' && (
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmDeleteAccountId(
                                confirmDeleteAccountId === acct.id ? null : acct.id
                              )
                            }
                            aria-label={`Delete account ${acct.username}`}
                            className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    {editingAccountId === acct.id && (
                      <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2.5 dark:border-slate-800 dark:bg-slate-900/50">
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          <input
                            type="text"
                            value={editAcctDisplayName}
                            onChange={(e) => setEditAcctDisplayName(e.target.value)}
                            placeholder="Display Name"
                            className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                          />
                          <input
                            type="text"
                            value={editAcctUsername}
                            onChange={(e) => setEditAcctUsername(e.target.value)}
                            placeholder="Username"
                            className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                          />
                          <input
                            type="password"
                            value={editAcctPassword}
                            onChange={(e) => setEditAcctPassword(e.target.value)}
                            placeholder="New password (optional)"
                            className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                          />
                        </div>
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingAccountId(null)}
                            className="px-2.5 py-1 rounded-md text-xs text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-800"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleSaveAccountEdit(acct.id)}
                            className="px-3 py-1 rounded-md bg-emerald-800 text-xs font-medium text-white hover:bg-emerald-900"
                          >
                            Save
                          </button>
                        </div>
                      </div>
                    )}

                    {confirmDeleteAccountId === acct.id && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-rose-50/70 px-3 py-2 text-xs dark:bg-rose-950/30">
                        <span className="text-rose-800 dark:text-rose-200">
                          Delete @{acct.username}?
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleDeleteAccount(acct.id, false)}
                            className="px-2.5 py-1 rounded bg-white border border-rose-200 text-rose-700 font-medium hover:bg-rose-50 dark:bg-slate-900 dark:border-rose-800 dark:text-rose-300"
                          >
                            Login Only
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteAccount(acct.id, true)}
                            className="px-2.5 py-1 rounded bg-rose-600 text-white font-medium hover:bg-rose-700"
                          >
                            User &amp; Values
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteAccountId(null)}
                            className="px-2 py-1 rounded text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
