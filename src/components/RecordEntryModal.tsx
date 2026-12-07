import React, { useEffect, useMemo, useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import type {
  AuthUser,
  CurrencyCode,
  Friend,
  SplitMode,
  SplitShare,
  Transaction,
} from '../types.ts';
import {
  computeEqualSplits,
  formatMoney,
  minorToDecimalString,
  parseToMinor,
} from '../utils/finance.ts';

interface RecordEntryModalProps {
  isOpen: boolean;
  onClose: () => void;
  circleId: string;
  currency: CurrencyCode;
  friends: Friend[];
  currentUser: AuthUser;
  initialDirection?: 'gave' | 'borrowed';
  editingTransaction?: Transaction | null;
  onSubmitTransactions: (txs: Transaction[]) => void;
  onUpdateTransaction: (tx: Transaction) => void;
}

interface TransferRow {
  id: string;
  friendId: string;
  amountStr: string;
}

function makeTxId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `tx-${crypto.randomUUID().slice(0, 10)}`;
  }
  return `tx-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export const RecordEntryModal: React.FC<RecordEntryModalProps> = ({
  isOpen,
  onClose,
  circleId,
  currency,
  friends,
  currentUser,
  initialDirection = 'gave',
  editingTransaction,
  onSubmitTransactions,
  onUpdateTransaction,
}) => {
  const isEditing = Boolean(editingTransaction);
  const isHost = currentUser.role === 'host';

  const myFriend = useMemo(
    () =>
      friends.find(
        (f) =>
          f.name.trim().toLowerCase() === currentUser.displayName.trim().toLowerCase() ||
          f.name.trim().toLowerCase() === currentUser.username.trim().toLowerCase()
      ) ?? null,
    [friends, currentUser]
  );

  const [entryMode, setEntryMode] = useState<'transfer' | 'split'>('transfer');

  const [direction, setDirection] = useState<'gave' | 'borrowed'>(initialDirection);
  const [actorId, setActorId] = useState('');
  const [giveRows, setGiveRows] = useState<TransferRow[]>([]);
  const [borrowRows, setBorrowRows] = useState<TransferRow[]>([]);

  const [splitTitle, setSplitTitle] = useState('');
  const [splitAmountStr, setSplitAmountStr] = useState('');
  const [paidById, setPaidById] = useState('');
  const [splitMode, setSplitMode] = useState<SplitMode>('equal');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [customInputs, setCustomInputs] = useState<Record<string, string>>({});

  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setError(null);

    const defaultSelfId = (!isHost && myFriend?.id) ? myFriend.id : (friends[0]?.id ?? '');
    const defaultOtherId =
      friends.find((f) => f.id !== defaultSelfId)?.id ?? defaultSelfId;

    if (editingTransaction) {
      setNote(editingTransaction.note ?? '');
      if (editingTransaction.type === 'split') {
        setEntryMode('split');
        setSplitTitle(editingTransaction.title);
        setSplitAmountStr(String(Math.round(editingTransaction.totalMinor)));
        setPaidById(editingTransaction.paidById);
        setSplitMode(editingTransaction.splitMode ?? 'equal');
        setSelectedIds(editingTransaction.shares.map((s) => s.friendId));
        const customMap: Record<string, string> = {};
        for (const s of editingTransaction.shares) {
          customMap[s.friendId] = String(Math.round(s.amountMinor));
        }
        setCustomInputs(customMap);
      } else {
        setEntryMode('transfer');
        const recipientId = editingTransaction.shares[0]?.friendId ?? defaultOtherId;
        const amtStr = String(Math.round(editingTransaction.totalMinor));
        if (!isHost && myFriend && recipientId === myFriend.id && editingTransaction.paidById !== myFriend.id) {
          setDirection('borrowed');
          setActorId(myFriend.id);
          setBorrowRows([{ id: 'borrow-1', friendId: editingTransaction.paidById, amountStr: amtStr }]);
          setGiveRows([{ id: 'row-1', friendId: defaultOtherId, amountStr: '' }]);
        } else {
          setDirection('gave');
          setActorId(editingTransaction.paidById);
          setGiveRows([{ id: 'row-1', friendId: recipientId, amountStr: amtStr }]);
          setBorrowRows([{ id: 'borrow-1', friendId: defaultOtherId, amountStr: '' }]);
        }
      }
      return;
    }

    setEntryMode('transfer');
    setDirection(initialDirection);
    setNote('');
    setActorId(defaultSelfId);
    setGiveRows([{ id: 'row-1', friendId: defaultOtherId, amountStr: '' }]);
    setBorrowRows([{ id: 'borrow-1', friendId: defaultOtherId, amountStr: '' }]);
    setSplitTitle('');
    setSplitAmountStr('');
    setPaidById(defaultSelfId);
    setSplitMode('equal');
    setSelectedIds(friends.map((f) => f.id));
    setCustomInputs({});
  }, [isOpen, friends, editingTransaction, isHost, myFriend, initialDirection]);

  const friendsMap = useMemo(
    () => new Map(friends.map((f) => [f.id, f])),
    [friends]
  );

  const giveTotal = useMemo(
    () =>
      giveRows.reduce(
        (sum, row) => sum + parseToMinor(row.amountStr, currency),
        0
      ),
    [giveRows, currency]
  );

  const borrowTotal = useMemo(
    () =>
      borrowRows.reduce(
        (sum, row) => sum + parseToMinor(row.amountStr, currency),
        0
      ),
    [borrowRows, currency]
  );

  const splitTotal = useMemo(
    () => parseToMinor(splitAmountStr, currency),
    [splitAmountStr, currency]
  );

  const equalSharesPreview = useMemo(() => {
    if (splitTotal <= 0 || selectedIds.length === 0) return [];
    return computeEqualSplits(splitTotal, selectedIds, paidById);
  }, [splitTotal, selectedIds, paidById]);

  const customTotal = useMemo(() => {
    return selectedIds.reduce((sum, id) => {
      return sum + parseToMinor(customInputs[id] ?? '0', currency);
    }, 0);
  }, [selectedIds, customInputs, currency]);

  const remainingAmount = splitTotal - customTotal;

  if (!isOpen) return null;

  const handleAddGiveRow = () => {
    const used = new Set(giveRows.map((r) => r.friendId));
    const nextFriend =
      friends.find((f) => f.id !== actorId && !used.has(f.id)) ??
      friends.find((f) => f.id !== actorId) ??
      friends[0];
    setGiveRows((prev) => [
      ...prev,
      {
        id: `row-${Date.now()}-${prev.length}`,
        friendId: nextFriend?.id ?? '',
        amountStr: '',
      },
    ]);
  };

  const handleAddBorrowRow = () => {
    const used = new Set(borrowRows.map((r) => r.friendId));
    const nextFriend =
      friends.find((f) => f.id !== actorId && !used.has(f.id)) ??
      friends.find((f) => f.id !== actorId) ??
      friends[0];
    setBorrowRows((prev) => [
      ...prev,
      {
        id: `borrow-${Date.now()}-${prev.length}`,
        friendId: nextFriend?.id ?? '',
        amountStr: '',
      },
    ]);
  };

  const toggleParticipant = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleDistributeRemaining = () => {
    if (splitTotal <= 0 || selectedIds.length === 0) return;
    const emptyIds = selectedIds.filter((id) => {
      const val = parseToMinor(customInputs[id] ?? '', currency);
      return val === 0;
    });
    const targetIds = emptyIds.length > 0 ? emptyIds : selectedIds;
    const baseAssigned = selectedIds
      .filter((id) => !targetIds.includes(id))
      .reduce((sum, id) => sum + parseToMinor(customInputs[id] ?? '0', currency), 0);
    const toDistribute = Math.max(0, splitTotal - baseAssigned);
    const shares = computeEqualSplits(toDistribute, targetIds, paidById);
    const next = { ...customInputs };
    for (const share of shares) {
      next[share.friendId] = minorToDecimalString(share.amountMinor, currency);
    }
    setCustomInputs(next);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (friends.length < 2) {
      setError('Add at least 2 friends first.');
      return;
    }

    const now = Date.now();
    const trimmedNote = note.trim() || undefined;

    if (entryMode === 'transfer') {
      if (direction === 'gave') {
        const validRows = giveRows
          .map((row) => ({
            friendId: row.friendId,
            amount: parseToMinor(row.amountStr, currency),
          }))
          .filter((r) => r.amount > 0);

        if (validRows.length === 0) {
          setError('Enter an amount greater than 0.');
          return;
        }

        if (validRows.some((r) => !r.friendId || r.friendId === actorId)) {
          setError('Giver and receiver must be different friends.');
          return;
        }

        const actorName = friendsMap.get(actorId)?.name ?? 'Friend';

        if (editingTransaction) {
          const row = validRows[0];
          const recName = friendsMap.get(row.friendId)?.name ?? 'Friend';
          onUpdateTransaction({
            ...editingTransaction,
            type: editingTransaction.type === 'settlement' ? 'settlement' : 'loan',
            title: `${actorName} → ${recName}`,
            note: trimmedNote,
            totalMinor: row.amount,
            paidById: actorId,
            shares: [{ friendId: row.friendId, amountMinor: row.amount }],
            updatedAt: now,
          });
          onClose();
          return;
        }

        const txs: Transaction[] = validRows.map((row, idx) => {
          const recName = friendsMap.get(row.friendId)?.name ?? 'Friend';
          return {
            id: `${makeTxId()}-${idx}`,
            circleId,
            type: 'loan',
            title: `${actorName} → ${recName}`,
            note: trimmedNote,
            totalMinor: row.amount,
            paidById: actorId,
            shares: [{ friendId: row.friendId, amountMinor: row.amount }],
            createdAt: now + idx,
          };
        });

        onSubmitTransactions(txs);
        onClose();
        return;
      }

      const validBorrowRows = borrowRows
        .map((row) => ({
          friendId: row.friendId,
          amount: parseToMinor(row.amountStr, currency),
        }))
        .filter((r) => r.amount > 0);

      if (validBorrowRows.length === 0) {
        setError('Enter an amount greater than 0.');
        return;
      }

      if (validBorrowRows.some((r) => !r.friendId || r.friendId === actorId)) {
        setError('Borrower and lender must be different friends.');
        return;
      }

      const actorName = friendsMap.get(actorId)?.name ?? 'Friend';

      if (editingTransaction) {
        const row = validBorrowRows[0];
        const lenderName = friendsMap.get(row.friendId)?.name ?? 'Friend';
        onUpdateTransaction({
          ...editingTransaction,
          type: 'loan',
          title: `${lenderName} → ${actorName}`,
          note: trimmedNote,
          totalMinor: row.amount,
          paidById: row.friendId,
          shares: [{ friendId: actorId, amountMinor: row.amount }],
          updatedAt: now,
        });
        onClose();
        return;
      }

      const borrowTxs: Transaction[] = validBorrowRows.map((row, idx) => {
        const lenderName = friendsMap.get(row.friendId)?.name ?? 'Friend';
        return {
          id: `${makeTxId()}-${idx}`,
          circleId,
          type: 'loan',
          title: `${lenderName} → ${actorName}`,
          note: trimmedNote,
          totalMinor: row.amount,
          paidById: row.friendId,
          shares: [{ friendId: actorId, amountMinor: row.amount }],
          createdAt: now + idx,
        };
      });

      onSubmitTransactions(borrowTxs);
      onClose();
      return;
    }

    if (splitTotal <= 0) {
      setError('Enter a whole BDT amount greater than 0.');
      return;
    }

    if (!paidById) {
      setError('Select payer.');
      return;
    }

    if (selectedIds.length === 0) {
      setError('Select at least one participant.');
      return;
    }

    let shares: SplitShare[] = [];
    if (splitMode === 'equal') {
      shares = equalSharesPreview;
    } else {
      if (remainingAmount !== 0) {
        setError(
          `Split total differs by ${formatMoney(Math.abs(remainingAmount), currency)}.`
        );
        return;
      }
      shares = selectedIds
        .map((friendId) => ({
          friendId,
          amountMinor: parseToMinor(customInputs[friendId] ?? '0', currency),
        }))
        .filter((s) => s.amountMinor > 0);

      if (shares.length === 0) {
        setError('Assign at least one non-zero share.');
        return;
      }
    }

    const payerName = friendsMap.get(paidById)?.name ?? 'Friend';

    if (editingTransaction) {
      onUpdateTransaction({
        ...editingTransaction,
        type: 'split',
        title: splitTitle.trim() || `${payerName} split`,
        note: trimmedNote,
        totalMinor: splitTotal,
        paidById,
        splitMode,
        shares,
        updatedAt: now,
      });
      onClose();
      return;
    }

    const tx: Transaction = {
      id: makeTxId(),
      circleId,
      type: 'split',
      title: splitTitle.trim() || `${payerName} split`,
      note: trimmedNote,
      totalMinor: splitTotal,
      paidById,
      splitMode,
      shares,
      createdAt: now,
    };

    onSubmitTransactions([tx]);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="record-entry-title"
    >
      <div className="w-full max-w-2xl rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900 my-auto max-h-[92vh] flex flex-col">
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between gap-4 dark:border-slate-800 shrink-0">
          <div className="flex items-center gap-4">
            <h2
              id="record-entry-title"
              className="text-base font-semibold tracking-tight text-slate-900 dark:text-slate-100"
            >
              {isEditing ? 'Update Entry' : 'Record Entry'}
            </h2>

            {!isEditing && (
              <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    setEntryMode('transfer');
                    setError(null);
                  }}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    entryMode === 'transfer'
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
                  }`}
                >
                  Give / Borrow
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEntryMode('split');
                    setError(null);
                  }}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    entryMode === 'split'
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
                  }`}
                >
                  Split Bill
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5 overflow-y-auto">
          {entryMode === 'transfer' ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                <div className="sm:col-span-6">
                  <label
                    htmlFor="transfer-actor"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Friend
                  </label>
                  <select
                    id="transfer-actor"
                    value={actorId}
                    disabled={!isHost && Boolean(myFriend)}
                    onChange={(e) => setActorId(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 disabled:opacity-75 focus:outline-none focus:ring-2 focus:ring-emerald-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    {friends.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-6">
                  <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800 w-full">
                    <button
                      type="button"
                      onClick={() => setDirection('gave')}
                      className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                        direction === 'gave'
                          ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      Gave to
                    </button>
                    <button
                      type="button"
                      onClick={() => setDirection('borrowed')}
                      className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                        direction === 'borrowed'
                          ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      Borrowed from
                    </button>
                  </div>
                </div>
              </div>

              {direction === 'gave' ? (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      Recipients
                    </span>
                    {!isEditing && (
                      <button
                        type="button"
                        onClick={handleAddGiveRow}
                        className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 hover:underline dark:text-emerald-400"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Add Recipient
                      </button>
                    )}
                  </div>

                  <div className="space-y-2">
                    {giveRows.map((row, idx) => (
                      <div key={row.id} className="flex items-center gap-2.5">
                        <select
                          aria-label={`Recipient ${idx + 1}`}
                          value={row.friendId}
                          onChange={(e) =>
                            setGiveRows((prev) =>
                              prev.map((r) =>
                                r.id === row.id
                                  ? { ...r, friendId: e.target.value }
                                  : r
                              )
                            )
                          }
                          className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                        >
                          {friends
                            .filter((f) => f.id !== actorId)
                            .map((f) => (
                              <option key={f.id} value={f.id}>
                                {f.name}
                              </option>
                            ))}
                        </select>

                        <div className="relative w-32 shrink-0">
                          <span className="absolute left-3 top-1/2 -translate-y-1/2 font-mono text-sm text-slate-500">
                            ৳
                          </span>
                          <input
                            type="number"
                            step="1"
                            min="1"
                            inputMode="numeric"
                            aria-label={`Amount ${idx + 1}`}
                            value={row.amountStr}
                            onChange={(e) =>
                              setGiveRows((prev) =>
                                prev.map((r) =>
                                  r.id === row.id
                                    ? {
                                        ...r,
                                        amountStr: e.target.value.replace(/[^0-9]/g, ''),
                                      }
                                    : r
                                )
                              )
                            }
                            placeholder="0"
                            className="w-full rounded-lg border border-slate-200 bg-white pl-7 pr-3 py-2 text-right font-mono text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                          />
                        </div>

                        {giveRows.length > 1 && (
                          <button
                            type="button"
                            onClick={() =>
                              setGiveRows((prev) =>
                                prev.filter((r) => r.id !== row.id)
                              )
                            }
                            aria-label="Remove row"
                            className="p-2 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>

                  {giveTotal > 0 && (
                    <div className="flex items-center justify-between pt-1 text-xs text-slate-500 dark:text-slate-400">
                      <span>{friendsMap.get(actorId)?.name} gave total</span>
                      <span className="font-mono font-semibold text-emerald-700 tabular-nums dark:text-emerald-400">
                        +{formatMoney(giveTotal, currency)}
                      </span>
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      Borrowed From
                    </span>
                    {!isEditing && (
                      <button
                        type="button"
                        onClick={handleAddBorrowRow}
                        className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 hover:underline dark:text-emerald-400"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Add Lender
                      </button>
                    )}
                  </div>

                  <div className="space-y-2">
                    {borrowRows.map((row, idx) => (
                      <div key={row.id} className="flex items-center gap-2.5">
                        <select
                          aria-label={`Lender ${idx + 1}`}
                          value={row.friendId}
                          onChange={(e) =>
                            setBorrowRows((prev) =>
                              prev.map((r) =>
                                r.id === row.id
                                  ? { ...r, friendId: e.target.value }
                                  : r
                              )
                            )
                          }
                          className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                        >
                          {friends
                            .filter((f) => f.id !== actorId)
                            .map((f) => (
                              <option key={f.id} value={f.id}>
                                {f.name}
                              </option>
                            ))}
                        </select>

                        <div className="relative w-32 shrink-0">
                          <span className="absolute left-3 top-1/2 -translate-y-1/2 font-mono text-sm text-slate-500">
                            ৳
                          </span>
                          <input
                            type="number"
                            step="1"
                            min="1"
                            inputMode="numeric"
                            aria-label={`Borrowed amount ${idx + 1}`}
                            value={row.amountStr}
                            onChange={(e) =>
                              setBorrowRows((prev) =>
                                prev.map((r) =>
                                  r.id === row.id
                                    ? {
                                        ...r,
                                        amountStr: e.target.value.replace(/[^0-9]/g, ''),
                                      }
                                    : r
                                )
                              )
                            }
                            placeholder="0"
                            className="w-full rounded-lg border border-slate-200 bg-white pl-7 pr-3 py-2 text-right font-mono text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                          />
                        </div>

                        {borrowRows.length > 1 && (
                          <button
                            type="button"
                            onClick={() =>
                              setBorrowRows((prev) =>
                                prev.filter((r) => r.id !== row.id)
                              )
                            }
                            aria-label="Remove row"
                            className="p-2 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>

                  {borrowTotal > 0 && (
                    <div className="flex items-center justify-between pt-1 text-xs text-slate-500 dark:text-slate-400">
                      <span>{friendsMap.get(actorId)?.name} borrowed total</span>
                      <span className="font-mono font-semibold text-rose-600 tabular-nums dark:text-rose-400">
                        -{formatMoney(borrowTotal, currency)}
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-4">
                <div className="sm:col-span-5">
                  <label
                    htmlFor="split-payer"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Paid By
                  </label>
                  <select
                    id="split-payer"
                    value={paidById}
                    disabled={!isHost && Boolean(myFriend)}
                    onChange={(e) => setPaidById(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 disabled:opacity-75 focus:outline-none focus:ring-2 focus:ring-emerald-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    {friends.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-4">
                  <label
                    htmlFor="split-amount"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Total (BDT)
                  </label>
                  <div className="mt-1.5 relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 font-mono text-sm text-slate-500">
                      ৳
                    </span>
                    <input
                      id="split-amount"
                      type="number"
                      step="1"
                      min="1"
                      inputMode="numeric"
                      value={splitAmountStr}
                      onChange={(e) =>
                        setSplitAmountStr(e.target.value.replace(/[^0-9]/g, ''))
                      }
                      placeholder="0"
                      className="w-full rounded-lg border border-slate-200 bg-white pl-8 pr-3 py-2 text-right font-mono text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                </div>

                <div className="sm:col-span-3">
                  <label
                    htmlFor="split-title"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Label
                  </label>
                  <input
                    id="split-title"
                    type="text"
                    value={splitTitle}
                    onChange={(e) => setSplitTitle(e.target.value)}
                    placeholder="Optional"
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
                  <button
                    type="button"
                    onClick={() => setSplitMode('equal')}
                    className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      splitMode === 'equal'
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Equal
                  </button>
                  <button
                    type="button"
                    onClick={() => setSplitMode('custom')}
                    className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      splitMode === 'custom'
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Custom
                  </button>
                </div>

                <div className="flex items-center gap-3 text-xs">
                  <button
                    type="button"
                    onClick={() => setSelectedIds(friends.map((f) => f.id))}
                    className="font-medium text-emerald-700 hover:underline dark:text-emerald-400"
                  >
                    All ({friends.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedIds([])}
                    className="text-slate-500 hover:text-slate-800 dark:text-slate-400"
                  >
                    Clear
                  </button>
                  {splitMode === 'custom' && splitTotal > 0 && (
                    <button
                      type="button"
                      onClick={handleDistributeRemaining}
                      className="font-medium text-slate-700 hover:underline dark:text-slate-200"
                    >
                      Distribute Remaining
                    </button>
                  )}
                </div>
              </div>

              <div className="max-h-52 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-lg dark:divide-slate-800 dark:border-slate-800">
                {friends.map((friend) => {
                  const isChecked = selectedIds.includes(friend.id);
                  const equalShare = equalSharesPreview.find(
                    (s) => s.friendId === friend.id
                  );

                  return (
                    <div
                      key={friend.id}
                      className="px-3 py-2 flex items-center justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/30"
                    >
                      <label className="flex items-center gap-2.5 min-w-0 cursor-pointer flex-1">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleParticipant(friend.id)}
                          className="w-4 h-4 rounded border-slate-300 text-emerald-700 focus:ring-emerald-700"
                        />
                        <span className="text-sm text-slate-900 truncate dark:text-slate-100">
                          {friend.name}
                          {friend.id === paidById ? ' (payer)' : ''}
                        </span>
                      </label>

                      {splitMode === 'equal' ? (
                        <span className="font-mono text-xs text-slate-600 tabular-nums dark:text-slate-300">
                          {isChecked && splitTotal > 0 && equalShare
                            ? formatMoney(equalShare.amountMinor, currency)
                            : '—'}
                        </span>
                      ) : (
                        <div className="w-24 shrink-0">
                          <input
                            type="number"
                            disabled={!isChecked}
                            step="1"
                            min="0"
                            inputMode="numeric"
                            value={isChecked ? (customInputs[friend.id] ?? '') : ''}
                            onChange={(e) =>
                              setCustomInputs((prev) => ({
                                ...prev,
                                [friend.id]: e.target.value.replace(/[^0-9]/g, ''),
                              }))
                            }
                            placeholder="0"
                            className="w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-right font-mono text-xs text-slate-900 disabled:opacity-35 focus:outline-none focus:ring-1 focus:ring-emerald-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {splitTotal > 0 && (
                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                  <span>{selectedIds.length} selected</span>
                  {splitMode === 'equal' ? (
                    <span className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                      Exact total {formatMoney(splitTotal, currency)}
                    </span>
                  ) : (
                    <span
                      className={`font-mono tabular-nums font-medium ${
                        remainingAmount === 0
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-amber-700 dark:text-amber-400'
                      }`}
                    >
                      {remainingAmount === 0
                        ? `Balanced (${formatMoney(splitTotal, currency)})`
                        : `${formatMoney(Math.abs(remainingAmount), currency)} ${remainingAmount > 0 ? 'remaining' : 'over'}`}
                    </span>
                  )}
                </div>
              )}
            </div>
          )}

          <div>
            <label
              htmlFor="entry-note"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Note (optional)
            </label>
            <input
              id="entry-note"
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Optional note"
              className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          {error && (
            <p className="text-xs font-medium text-rose-600 dark:text-rose-400">
              {error}
            </p>
          )}

          <div className="pt-2 flex items-center justify-end gap-3 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg text-sm font-medium text-slate-600 hover:bg-slate-100 transition-colors dark:text-slate-300 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-5 py-2 rounded-lg bg-emerald-800 text-sm font-medium text-white hover:bg-emerald-900 transition-colors dark:bg-emerald-600 dark:hover:bg-emerald-500"
            >
              {isEditing ? 'Update' : 'Save'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
