import React, { useMemo, useState } from 'react';
import { Pencil, Search, Trash2 } from 'lucide-react';
import type { CurrencyCode, Friend, Transaction, TransactionType } from '../types.ts';
import { formatMoney } from '../utils/finance.ts';

interface ActivityLedgerProps {
  transactions: Transaction[];
  friends: Friend[];
  friendsMap: Map<string, Friend>;
  currency: CurrencyCode;
  canModifyTransaction: (tx: Transaction) => boolean;
  onEditTransaction: (tx: Transaction) => void;
  onDeleteTransaction: (txId: string) => void;
  onRecordFirst?: () => void;
}

export const ActivityLedger: React.FC<ActivityLedgerProps> = ({
  transactions,
  friends,
  friendsMap,
  currency,
  canModifyTransaction,
  onEditTransaction,
  onDeleteTransaction,
  onRecordFirst,
}) => {
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | TransactionType>('all');
  const [friendFilter, setFriendFilter] = useState<string>('all');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...transactions]
      .sort((a, b) => b.createdAt - a.createdAt)
      .filter((tx) => {
        if (typeFilter !== 'all' && tx.type !== typeFilter) return false;
        if (friendFilter !== 'all') {
          const involvesPaid = tx.paidById === friendFilter;
          const involvesShare = tx.shares.some((s) => s.friendId === friendFilter);
          if (!involvesPaid && !involvesShare) return false;
        }
        if (!q) return true;

        const payerName = friendsMap.get(tx.paidById)?.name.toLowerCase() ?? '';
        const shareNames = tx.shares
          .map((s) => friendsMap.get(s.friendId)?.name.toLowerCase() ?? '')
          .join(' ');
        return (
          tx.title.toLowerCase().includes(q) ||
          (tx.note?.toLowerCase().includes(q) ?? false) ||
          payerName.includes(q) ||
          shareNames.includes(q)
        );
      });
  }, [transactions, typeFilter, friendFilter, search, friendsMap]);

  if (transactions.length === 0) {
    return (
      <div className="py-12 text-center">
        <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
          No entries yet
        </p>
        {onRecordFirst && (
          <button
            type="button"
            onClick={onRecordFirst}
            className="mt-4 px-4 py-2 rounded-lg bg-emerald-800 text-xs font-medium text-white hover:bg-emerald-900 transition-colors dark:bg-emerald-600 dark:hover:bg-emerald-500"
          >
            Record Entry
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800/80 w-fit">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'loan', label: 'Transfers' },
              { id: 'split', label: 'Splits' },
              { id: 'settlement', label: 'Settlements' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setTypeFilter(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                typeFilter === tab.id
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
          <div className="relative flex-1 sm:w-52">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search..."
              aria-label="Search ledger"
              className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <select
            value={friendFilter}
            onChange={(e) => setFriendFilter(e.target.value)}
            aria-label="Filter by friend"
            className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-emerald-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
          >
            <option value="all">All Friends ({friends.length})</option>
            {friends.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="py-10 text-center text-xs text-slate-400 dark:text-slate-500">
          No matching entries.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-100 text-[11px] font-medium text-slate-400 dark:border-slate-800 dark:text-slate-500">
                <th className="py-2.5 pr-4">Date</th>
                <th className="py-2.5 pr-4">Entry</th>
                <th className="py-2.5 pr-4 hidden md:table-cell">Type</th>
                <th className="py-2.5 pr-4 text-right">Amount</th>
                <th className="py-2.5 text-right w-24" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100/80 dark:divide-slate-800/60">
              {filtered.map((tx) => {
                const payer = friendsMap.get(tx.paidById);
                const dateStr = new Date(tx.createdAt).toLocaleDateString(undefined, {
                  month: 'short',
                  day: 'numeric',
                });
                const canModify = canModifyTransaction(tx);

                let summaryText = '';
                if (tx.type === 'settlement') {
                  const recipient = friendsMap.get(tx.shares[0]?.friendId ?? '');
                  summaryText = `${payer?.name ?? '—'} settled with ${recipient?.name ?? '—'}`;
                } else if (tx.type === 'loan') {
                  const borrower = friendsMap.get(tx.shares[0]?.friendId ?? '');
                  summaryText = `${payer?.name ?? '—'} gave to ${borrower?.name ?? '—'}`;
                } else {
                  summaryText = `${payer?.name ?? '—'} paid · ${tx.splitMode === 'custom' ? 'Custom' : 'Equal'} (${tx.shares.length})`;
                }

                return (
                  <tr
                    key={tx.id}
                    className="hover:bg-slate-50/70 transition-colors dark:hover:bg-slate-800/30"
                  >
                    <td className="py-3 pr-4 align-top whitespace-nowrap font-mono text-xs text-slate-400 tabular-nums dark:text-slate-500">
                      {dateStr}
                    </td>
                    <td className="py-3 pr-4 align-top min-w-[180px]">
                      <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                        {tx.title}
                      </div>
                      <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        {summaryText}
                        {tx.note ? ` · ${tx.note}` : ''}
                      </div>
                    </td>
                    <td className="py-3 pr-4 align-top hidden md:table-cell text-xs text-slate-500 dark:text-slate-400">
                      {tx.type === 'split'
                        ? 'Bill Split'
                        : tx.type === 'loan'
                          ? 'Transfer'
                          : 'Settlement'}
                    </td>
                    <td className="py-3 pr-4 align-top text-right whitespace-nowrap">
                      <span
                        className={`font-mono text-sm font-medium tabular-nums ${
                          tx.type === 'settlement'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-slate-900 dark:text-slate-100'
                        }`}
                      >
                        {formatMoney(tx.totalMinor, currency)}
                      </span>
                    </td>
                    <td className="py-3 align-top text-right whitespace-nowrap">
                      {canModify &&
                        (confirmDeleteId === tx.id ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                onDeleteTransaction(tx.id);
                                setConfirmDeleteId(null);
                              }}
                              className="px-2 py-1 rounded text-[11px] font-medium bg-rose-600 text-white hover:bg-rose-700"
                            >
                              Delete
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2 py-1 rounded text-[11px] font-medium text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => onEditTransaction(tx)}
                              aria-label={`Edit ${tx.title}`}
                              className="p-1.5 rounded-md text-slate-400 hover:text-emerald-700 hover:bg-emerald-50 transition-colors dark:hover:bg-emerald-950/40 dark:hover:text-emerald-400"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(tx.id)}
                              aria-label={`Delete ${tx.title}`}
                              className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
