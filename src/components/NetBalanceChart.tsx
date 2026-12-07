import React from 'react';
import type { CurrencyCode, Friend } from '../types.ts';
import { formatMoney, getInitials } from '../utils/finance.ts';

interface NetBalanceChartProps {
  friends: Friend[];
  balances: Map<string, number>;
  currency: CurrencyCode;
  onSelectFriend?: (friendId: string) => void;
}

export const NetBalanceChart: React.FC<NetBalanceChartProps> = ({
  friends,
  balances,
  currency,
  onSelectFriend,
}) => {
  if (friends.length === 0) {
    return (
      <div className="py-12 text-center text-sm text-slate-400 dark:text-slate-500">
        No friends added yet.
      </div>
    );
  }

  const rows = friends
    .map((friend) => ({
      friend,
      balance: Math.round(balances.get(friend.id) ?? 0),
    }))
    .sort((a, b) => b.balance - a.balance);

  const maxAbs = Math.max(1, ...rows.map((r) => Math.abs(r.balance)));

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between pb-2.5 text-[11px] font-medium tracking-wide text-slate-400 dark:text-slate-500 border-b border-slate-100 dark:border-slate-800/80">
        <span>Friend</span>
        <div className="hidden sm:flex items-center gap-6">
          <span>Owes</span>
          <span className="text-slate-200 dark:text-slate-800">|</span>
          <span>Owed</span>
        </div>
        <span>Balance</span>
      </div>

      <div className="divide-y divide-slate-100/90 dark:divide-slate-800/60">
        {rows.map(({ friend, balance }) => {
          const isPositive = balance > 0;
          const isNegative = balance < 0;
          const pct = Math.min(100, Math.round((Math.abs(balance) / maxAbs) * 100));

          return (
            <button
              key={friend.id}
              type="button"
              onClick={() => onSelectFriend?.(friend.id)}
              className="w-full py-2.5 px-2 -mx-2 rounded-lg flex items-center gap-3 text-left hover:bg-slate-50 transition-colors dark:hover:bg-slate-800/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700"
            >
              <div className="flex items-center gap-2.5 w-36 sm:w-44 shrink-0 min-w-0">
                <span
                  className="w-7 h-7 rounded-md flex items-center justify-center text-[11px] font-semibold text-white shrink-0"
                  style={{ backgroundColor: friend.color }}
                >
                  {getInitials(friend.name)}
                </span>
                <div className="min-w-0">
                  <div className="text-sm font-medium text-slate-900 truncate dark:text-slate-100">
                    {friend.name}
                  </div>
                  <div className="text-[11px] text-slate-400 dark:text-slate-500">
                    {isPositive ? 'Owed' : isNegative ? 'Owes' : 'Settled'}
                  </div>
                </div>
              </div>

              <div className="flex-1 hidden sm:grid grid-cols-2 items-center h-6 relative">
                <div className="absolute left-1/2 top-0.5 bottom-0.5 w-px bg-slate-200 dark:bg-slate-800" />

                <div className="flex justify-end pr-1 h-2.5 items-center">
                  {isNegative && (
                    <div
                      className="h-full rounded-l-full bg-rose-600/85 dark:bg-rose-500/85 transition-transform duration-200"
                      style={{ width: `${Math.max(4, pct)}%` }}
                    />
                  )}
                </div>

                <div className="flex justify-start pl-1 h-2.5 items-center">
                  {isPositive && (
                    <div
                      className="h-full rounded-r-full bg-emerald-700/90 dark:bg-emerald-500/90 transition-transform duration-200"
                      style={{ width: `${Math.max(4, pct)}%` }}
                    />
                  )}
                </div>
              </div>

              <div className="w-28 sm:w-32 text-right shrink-0">
                <span
                  className={`font-mono text-sm font-medium tabular-nums ${
                    isPositive
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : isNegative
                        ? 'text-rose-700 dark:text-rose-400'
                        : 'text-slate-400 dark:text-slate-500'
                  }`}
                >
                  {formatMoney(balance, currency, { signed: true })}
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
};
