import type {
  CurrencyCode,
  Friend,
  SimplifiedTransfer,
  SplitShare,
  Transaction,
} from '../types.ts';

export interface CurrencyMeta {
  code: CurrencyCode;
  symbol: string;
  name: string;
  decimals: number;
  factor: number;
}

export const BDT_META: CurrencyMeta = {
  code: 'BDT',
  symbol: '৳',
  name: 'Bangladeshi Taka',
  decimals: 0,
  factor: 1,
};

export const FRIEND_COLORS = [
  '#065F46',
  '#1E40AF',
  '#6D28D9',
  '#B45309',
  '#B91C1C',
  '#0F766E',
  '#3730A3',
  '#9D174D',
  '#3F6212',
  '#C2410C',
  '#1D4ED8',
  '#334155',
];

export function formatMoney(
  amount: number,
  _currency: CurrencyCode = 'BDT',
  options?: { signed?: boolean; showCode?: boolean }
): string {
  const rounded = Math.round(amount);
  const isNeg = rounded < 0;
  const absVal = Math.abs(rounded);
  const formattedNumber = absVal.toLocaleString('en-US', {
    maximumFractionDigits: 0,
  });

  const sign = isNeg ? '-' : options?.signed && absVal > 0 ? '+' : '';
  const suffix = options?.showCode ? ' BDT' : '';
  return `${sign}৳${formattedNumber}${suffix}`;
}

export function parseToMinor(
  input: string | number,
  _currency: CurrencyCode = 'BDT'
): number {
  const cleaned =
    typeof input === 'number' ? String(input) : input.replace(/[^0-9.-]/g, '');
  const numeric = Number.parseFloat(cleaned);
  if (!Number.isFinite(numeric) || numeric < 0) return 0;
  return Math.round(numeric);
}

export function minorToDecimalString(
  amount: number,
  _currency: CurrencyCode = 'BDT'
): string {
  return String(Math.round(amount));
}

/**
 * Splits integer BDT amount across participantIds evenly.
 * Remainder Taka (1 ৳ each) are distributed deterministically to non-payers first
 * so the sum of shares always equals totalAmount exactly.
 */
export function computeEqualSplits(
  totalAmount: number,
  participantIds: string[],
  payerId?: string
): SplitShare[] {
  if (participantIds.length === 0) return [];
  const total = Math.round(totalAmount);
  const count = participantIds.length;
  const base = Math.floor(total / count);
  const remainder = total % count;

  const ordered = [...participantIds].sort((a, b) => {
    if (a === payerId) return 1;
    if (b === payerId) return -1;
    return 0;
  });

  const bonusSet = new Set(ordered.slice(0, remainder));

  return participantIds.map((friendId) => ({
    friendId,
    amountMinor: base + (bonusSet.has(friendId) ? 1 : 0),
  }));
}

export function computeCircleBalances(
  friends: Friend[],
  transactions: Transaction[]
): Map<string, number> {
  const balances = new Map<string, number>();
  for (const friend of friends) {
    balances.set(friend.id, 0);
  }

  for (const tx of transactions) {
    balances.set(tx.paidById, (balances.get(tx.paidById) ?? 0) + Math.round(tx.totalMinor));
    for (const share of tx.shares) {
      balances.set(
        share.friendId,
        (balances.get(share.friendId) ?? 0) - Math.round(share.amountMinor)
      );
    }
  }

  return balances;
}

export function computeRawDebtEdgeCount(
  _friends: Friend[],
  transactions: Transaction[]
): number {
  const pairNet = new Map<string, number>();

  const addEdge = (from: string, to: string, amount: number) => {
    if (from === to || amount === 0) return;
    const [a, b] = from < to ? [from, to] : [to, from];
    const key = `${a}::${b}`;
    const signed = from === a ? amount : -amount;
    pairNet.set(key, (pairNet.get(key) ?? 0) + signed);
  };

  for (const tx of transactions) {
    if (tx.type === 'settlement') {
      for (const share of tx.shares) {
        addEdge(tx.paidById, share.friendId, -Math.round(share.amountMinor));
      }
      continue;
    }
    for (const share of tx.shares) {
      addEdge(share.friendId, tx.paidById, Math.round(share.amountMinor));
    }
  }

  let count = 0;
  for (const net of pairNet.values()) {
    if (Math.abs(net) > 0) count++;
  }
  return count;
}

export function simplifyDebtsMinCashFlow(
  balances: Map<string, number>
): SimplifiedTransfer[] {
  const creditors: Array<{ id: string; amount: number }> = [];
  const debtors: Array<{ id: string; amount: number }> = [];

  for (const [id, bal] of balances.entries()) {
    const rounded = Math.round(bal);
    if (rounded > 0) {
      creditors.push({ id, amount: rounded });
    } else if (rounded < 0) {
      debtors.push({ id, amount: -rounded });
    }
  }

  const transfers: SimplifiedTransfer[] = [];

  creditors.sort((a, b) => b.amount - a.amount);
  debtors.sort((a, b) => b.amount - a.amount);

  for (let i = 0; i < debtors.length; i++) {
    if (debtors[i].amount === 0) continue;
    const exactIdx = creditors.findIndex((c) => c.amount === debtors[i].amount);
    if (exactIdx !== -1) {
      const amount = debtors[i].amount;
      transfers.push({
        id: `${debtors[i].id}->${creditors[exactIdx].id}`,
        fromId: debtors[i].id,
        toId: creditors[exactIdx].id,
        amountMinor: amount,
      });
      debtors[i].amount = 0;
      creditors[exactIdx].amount = 0;
    }
  }

  const activeCreditors = creditors.filter((c) => c.amount > 0);
  const activeDebtors = debtors.filter((d) => d.amount > 0);

  while (activeCreditors.length > 0 && activeDebtors.length > 0) {
    activeCreditors.sort((a, b) => b.amount - a.amount);
    activeDebtors.sort((a, b) => b.amount - a.amount);

    const maxCreditor = activeCreditors[0];
    const maxDebtor = activeDebtors[0];
    const transferAmount = Math.min(maxCreditor.amount, maxDebtor.amount);

    if (transferAmount > 0) {
      transfers.push({
        id: `${maxDebtor.id}->${maxCreditor.id}`,
        fromId: maxDebtor.id,
        toId: maxCreditor.id,
        amountMinor: transferAmount,
      });
    }

    maxCreditor.amount -= transferAmount;
    maxDebtor.amount -= transferAmount;

    if (maxCreditor.amount === 0) activeCreditors.shift();
    if (maxDebtor.amount === 0) activeDebtors.shift();
  }

  return transfers;
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}
