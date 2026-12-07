import React, { useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import type { AuthUser, CurrencyCode, Friend } from '../types.ts';
import { parseToMinor } from '../utils/finance.ts';

interface PaymentRequestModalProps {
  isOpen: boolean;
  onClose: () => void;
  friends: Friend[];
  currency: CurrencyCode;
  currentUser?: AuthUser | null;
  onSendRequest: (data: {
    fromFriendId: string;
    toFriendId: string;
    amountMinor: number;
    note: string;
  }) => void;
}

export const PaymentRequestModal: React.FC<PaymentRequestModalProps> = ({
  isOpen,
  onClose,
  friends,
  currency,
  currentUser,
  onSendRequest,
}) => {
  const isHost = !currentUser || currentUser.role === 'host';
  const myFriend = useMemo(() => {
    if (!currentUser) return null;
    const dName = currentUser.displayName.trim().toLowerCase();
    const uName = currentUser.username.trim().toLowerCase();
    return (
      friends.find(
        (f) =>
          f.name.trim().toLowerCase() === dName ||
          f.name.trim().toLowerCase() === uName
      ) ?? null
    );
  }, [friends, currentUser]);

  const [fromFriendId, setFromFriendId] = useState(friends[1]?.id ?? friends[0]?.id ?? '');
  const [toFriendId, setToFriendId] = useState(friends[0]?.id ?? '');
  const [amountStr, setAmountStr] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const defaultTo = (!isHost && myFriend) ? myFriend.id : (friends[0]?.id ?? '');
    const defaultFrom =
      friends.find((f) => f.id !== defaultTo)?.id ?? defaultTo;
    setToFriendId(defaultTo);
    setFromFriendId(defaultFrom);
    setAmountStr('');
    setNote('');
    setError(null);
  }, [isOpen, friends, isHost, myFriend]);

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const amountMinor = parseToMinor(amountStr, currency);
    if (!fromFriendId || !toFriendId || fromFriendId === toFriendId) {
      setError('Select two different friends.');
      return;
    }
    if (amountMinor <= 0) {
      setError('Enter a whole BDT amount greater than 0.');
      return;
    }
    onSendRequest({
      fromFriendId,
      toFriendId,
      amountMinor,
      note: note.trim(),
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="payment-request-modal-title"
    >
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between dark:border-slate-800">
          <h2
            id="payment-request-modal-title"
            className="text-base font-semibold tracking-tight text-slate-900 dark:text-slate-100"
          >
            Request Payment
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="pr-to"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                From (Creditor)
              </label>
              <select
                id="pr-to"
                value={toFriendId}
                disabled={!isHost && Boolean(myFriend)}
                onChange={(e) => setToFriendId(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 disabled:opacity-75 focus:outline-none focus:ring-2 focus:ring-emerald-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                {friends.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="pr-from"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                To (Debtor)
              </label>
              <select
                id="pr-from"
                value={fromFriendId}
                onChange={(e) => setFromFriendId(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                {friends
                  .filter((f) => f.id !== toFriendId)
                  .map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
              </select>
            </div>
          </div>

          <div>
            <label
              htmlFor="pr-amount"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Amount (BDT)
            </label>
            <div className="mt-1.5 relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 font-mono text-sm text-slate-500">
                ৳
              </span>
              <input
                id="pr-amount"
                type="number"
                step="1"
                min="1"
                inputMode="numeric"
                required
                value={amountStr}
                onChange={(e) => setAmountStr(e.target.value.replace(/[^0-9]/g, ''))}
                placeholder="0"
                className="w-full rounded-lg border border-slate-200 bg-white pl-8 pr-3 py-2 font-mono text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="pr-note"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Note (optional)
            </label>
            <input
              id="pr-note"
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Optional note"
              className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          {error && (
            <p className="text-xs font-medium text-rose-600 dark:text-rose-400">
              {error}
            </p>
          )}

          <div className="pt-2 flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg text-sm font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-5 py-2 rounded-lg bg-emerald-800 text-sm font-medium text-white hover:bg-emerald-900 transition-colors dark:bg-emerald-600 dark:hover:bg-emerald-500"
            >
              Send Request
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
