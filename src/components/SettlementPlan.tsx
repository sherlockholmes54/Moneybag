import React, { useMemo, useState } from 'react';
import { ArrowRight, BellRing, CheckCircle2 } from 'lucide-react';
import type {
  CurrencyCode,
  Friend,
  PaymentRequest,
  SimplifiedTransfer,
} from '../types.ts';
import { formatMoney, getInitials } from '../utils/finance.ts';

interface SettlementPlanProps {
  transfers: SimplifiedTransfer[];
  rawEdgeCount: number;
  friendsMap: Map<string, Friend>;
  currency: CurrencyCode;
  paymentRequests: PaymentRequest[];
  canActOnTransfer?: (transfer: SimplifiedTransfer) => boolean;
  canActOnPaymentRequest?: (pr: PaymentRequest) => boolean;
  onSettleTransfer: (transfer: SimplifiedTransfer) => void;
  onRequestPayment: (transfer: SimplifiedTransfer) => void;
  onSettlePaymentRequest: (pr: PaymentRequest) => void;
  onDismissPaymentRequest: (pr: PaymentRequest) => void;
}

interface PersonBreakdown {
  friendId: string;
  netAmount: number;
  items: Array<{
    transfer: SimplifiedTransfer;
    otherFriendId: string;
    amount: number;
  }>;
}

export const SettlementPlan: React.FC<SettlementPlanProps> = ({
  transfers,
  rawEdgeCount,
  friendsMap,
  currency,
  paymentRequests,
  canActOnTransfer,
  canActOnPaymentRequest,
  onSettleTransfer,
  onRequestPayment,
  onSettlePaymentRequest,
  onDismissPaymentRequest,
}) => {
  const [viewMode, setViewMode] = useState<'per-person' | 'transfers'>('per-person');
  const savedTransfers = Math.max(0, rawEdgeCount - transfers.length);
  const pendingRequests = paymentRequests.filter((p) => p.status === 'pending');

  const perPersonList = useMemo<PersonBreakdown[]>(() => {
    const map = new Map<string, PersonBreakdown>();

    for (const tr of transfers) {
      // Creditor (receives money)
      const cred = map.get(tr.toId) ?? {
        friendId: tr.toId,
        netAmount: 0,
        items: [],
      };
      cred.netAmount += tr.amountMinor;
      cred.items.push({
        transfer: tr,
        otherFriendId: tr.fromId,
        amount: tr.amountMinor,
      });
      map.set(tr.toId, cred);

      // Debtor (pays money)
      const debt = map.get(tr.fromId) ?? {
        friendId: tr.fromId,
        netAmount: 0,
        items: [],
      };
      debt.netAmount -= tr.amountMinor;
      debt.items.push({
        transfer: tr,
        otherFriendId: tr.toId,
        amount: tr.amountMinor,
      });
      map.set(tr.fromId, debt);
    }

    return Array.from(map.values()).sort((a, b) => b.netAmount - a.netAmount);
  }, [transfers]);

  return (
    <div className="space-y-7">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3.5 border-b border-slate-100 dark:border-slate-800/80">
          <div>
            <h2 className="text-base font-semibold tracking-tight text-slate-900 dark:text-slate-100">
              Settlement Plan
            </h2>
            {transfers.length > 0 && (
              <p className="mt-0.5 text-[11px] font-mono text-slate-500 tabular-nums dark:text-slate-400">
                {rawEdgeCount > transfers.length
                  ? `${transfers.length} transfers (-${savedTransfers})`
                  : `${transfers.length} transfer${transfers.length === 1 ? '' : 's'}`}
              </p>
            )}
          </div>

          {transfers.length > 0 && (
            <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => setViewMode('per-person')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  viewMode === 'per-person'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
                }`}
              >
                By Person
              </button>
              <button
                type="button"
                onClick={() => setViewMode('transfers')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  viewMode === 'transfers'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
                }`}
              >
                Transfers
              </button>
            </div>
          )}
        </div>

        {transfers.length === 0 ? (
          <div className="py-10 flex flex-col items-center justify-center text-center">
            <CheckCircle2 className="w-7 h-7 text-emerald-700 dark:text-emerald-400" />
            <p className="mt-2 text-sm font-medium text-slate-800 dark:text-slate-200">
              All settled
            </p>
          </div>
        ) : viewMode === 'per-person' ? (
          <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
            {perPersonList.map((person) => {
              const friend = friendsMap.get(person.friendId);
              const isCreditor = person.netAmount > 0;

              return (
                <div key={person.friendId} className="py-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="w-6 h-6 rounded-md flex items-center justify-center text-[10px] font-semibold text-white shrink-0"
                        style={{ backgroundColor: friend?.color ?? '#475569' }}
                      >
                        {getInitials(friend?.name ?? '?')}
                      </span>
                      <span className="text-sm font-semibold text-slate-900 truncate dark:text-slate-100">
                        {friend?.name ?? 'Unknown'}
                      </span>
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        {isCreditor ? 'gets' : 'pays'}
                      </span>
                    </div>

                    <span
                      className={`font-mono text-sm font-semibold tabular-nums ${
                        isCreditor
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-rose-700 dark:text-rose-400'
                      }`}
                    >
                      {formatMoney(person.netAmount, currency, { signed: true })}
                    </span>
                  </div>

                  <div className="pl-8 space-y-1.5">
                    {person.items.map(({ transfer, otherFriendId, amount }) => {
                      const otherFriend = friendsMap.get(otherFriendId);
                      const canAct = canActOnTransfer ? canActOnTransfer(transfer) : true;
                      return (
                        <div
                          key={`${person.friendId}-${transfer.id}`}
                          className="flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="text-slate-600 dark:text-slate-300 truncate">
                            {isCreditor ? 'from ' : 'to '}
                            <span className="font-medium text-slate-900 dark:text-slate-100">
                              {otherFriend?.name ?? 'Unknown'}
                            </span>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <span className="font-mono font-medium text-slate-800 tabular-nums dark:text-slate-200">
                              {formatMoney(amount, currency)}
                            </span>
                            {canAct && (
                              <button
                                type="button"
                                onClick={() => onSettleTransfer(transfer)}
                                className="px-2 py-0.5 rounded bg-emerald-800 text-[11px] font-medium text-white hover:bg-emerald-900 transition-colors dark:bg-emerald-600 dark:hover:bg-emerald-500"
                              >
                                Settle
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
            {transfers.map((transfer) => {
              const fromFriend = friendsMap.get(transfer.fromId);
              const toFriend = friendsMap.get(transfer.toId);
              const hasActiveRequest = pendingRequests.some(
                (r) =>
                  r.fromFriendId === transfer.fromId &&
                  r.toFriendId === transfer.toId &&
                  r.amountMinor === transfer.amountMinor
              );

              return (
                <div
                  key={transfer.id}
                  className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-6 h-6 rounded-md flex items-center justify-center text-[10px] font-semibold text-white shrink-0"
                      style={{ backgroundColor: fromFriend?.color ?? '#475569' }}
                    >
                      {getInitials(fromFriend?.name ?? '?')}
                    </span>
                    <span className="text-sm font-medium text-slate-900 truncate dark:text-slate-100">
                      {fromFriend?.name ?? 'Unknown'}
                    </span>
                    <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span
                      className="w-6 h-6 rounded-md flex items-center justify-center text-[10px] font-semibold text-white shrink-0"
                      style={{ backgroundColor: toFriend?.color ?? '#065F46' }}
                    >
                      {getInitials(toFriend?.name ?? '?')}
                    </span>
                    <span className="text-sm font-medium text-slate-900 truncate dark:text-slate-100">
                      {toFriend?.name ?? 'Unknown'}
                    </span>
                  </div>

                  <div className="flex items-center justify-between sm:justify-end gap-2.5 shrink-0">
                    <span className="font-mono text-sm font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                      {formatMoney(transfer.amountMinor, currency)}
                    </span>

                    <div className="flex items-center gap-1.5">
                      {(canActOnTransfer ? canActOnTransfer(transfer) : true) && (
                        <>
                          <button
                            type="button"
                            onClick={() => onRequestPayment(transfer)}
                            className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                          >
                            <BellRing className="w-3 h-3 text-slate-500 dark:text-slate-400" />
                            {hasActiveRequest ? 'Remind' : 'Request'}
                          </button>

                          <button
                            type="button"
                            onClick={() => onSettleTransfer(transfer)}
                            className="px-3 py-1.5 rounded-lg bg-emerald-800 text-xs font-medium text-white hover:bg-emerald-900 transition-colors whitespace-nowrap shrink-0 dark:bg-emerald-600 dark:hover:bg-emerald-500"
                          >
                            Settle Up
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {pendingRequests.length > 0 && (
        <div>
          <div className="flex items-baseline justify-between pb-3 border-b border-slate-100 dark:border-slate-800/80">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Payment Requests
            </h3>
            <span className="font-mono text-xs text-slate-500 tabular-nums dark:text-slate-400">
              {pendingRequests.length}
            </span>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
            {pendingRequests.map((pr) => {
              const fromFriend = friendsMap.get(pr.fromFriendId);
              const toFriend = friendsMap.get(pr.toFriendId);
              return (
                <div
                  key={pr.id}
                  className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                >
                  <div className="min-w-0">
                    <div className="text-sm text-slate-900 dark:text-slate-100">
                      <span className="font-medium">{toFriend?.name ?? 'Friend'}</span>
                      <span className="text-slate-400"> ← </span>
                      <span className="font-medium">{fromFriend?.name ?? 'Friend'}</span>
                    </div>
                    {pr.note && (
                      <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {pr.note}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0">
                    <span className="font-mono text-sm font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                      {formatMoney(pr.amountMinor, currency)}
                    </span>
                    {(canActOnPaymentRequest ? canActOnPaymentRequest(pr) : true) && (
                      <>
                        <button
                          type="button"
                          onClick={() => onDismissPaymentRequest(pr)}
                          className="px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-500 hover:bg-slate-100 transition-colors whitespace-nowrap shrink-0 dark:text-slate-400 dark:hover:bg-slate-800"
                        >
                          Dismiss
                        </button>
                        <button
                          type="button"
                          onClick={() => onSettlePaymentRequest(pr)}
                          className="px-3 py-1.5 rounded-lg bg-slate-900 text-xs font-medium text-white hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200"
                        >
                          Settle
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
