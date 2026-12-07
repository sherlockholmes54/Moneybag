import type {
  Circle,
  CurrencyCode,
  Friend,
  MoneybagStore,
  PaymentRequest,
  PaymentRequestStatus,
  SyncMutation,
  Transaction,
} from '../types.ts';

export interface MutationResult {
  store: MoneybagStore;
  applied: boolean;
  createdPaymentRequest?: PaymentRequest;
  updatedPaymentRequest?: PaymentRequest;
  createdTransaction?: Transaction;
  deletedTransactionId?: string;
}

export function applySyncMutation(
  current: MoneybagStore,
  mutation: SyncMutation
): MutationResult {
  if (current.appliedMutationIds.includes(mutation.id)) {
    return { store: current, applied: false };
  }

  const nextApplied = [...current.appliedMutationIds.slice(-499), mutation.id];
  const now = Date.now();
  const payload = mutation.payload;

  switch (mutation.kind) {
    case 'UPSERT_CIRCLE': {
      const incoming = payload.circle as Circle | undefined;
      if (!incoming || typeof incoming.id !== 'string' || typeof incoming.name !== 'string') {
        return { store: current, applied: false };
      }
      const exists = current.circles.some((c) => c.id === incoming.id);
      const circles = exists
        ? current.circles.map((c) =>
            c.id === incoming.id
              ? {
                  ...c,
                  name: incoming.name.trim() || c.name,
                  currency: 'BDT' as CurrencyCode,
                  friends: Array.isArray(incoming.friends) ? incoming.friends : c.friends,
                }
              : c
          )
        : [
            ...current.circles,
            {
              id: incoming.id,
              name: incoming.name.trim(),
              currency: 'BDT' as CurrencyCode,
              friends: Array.isArray(incoming.friends) ? incoming.friends : [],
              createdAt: incoming.createdAt || now,
            },
          ];

      return {
        store: {
          ...current,
          circles,
          appliedMutationIds: nextApplied,
          updatedAt: now,
        },
        applied: true,
      };
    }

    case 'DELETE_CIRCLE': {
      const circleId = payload.circleId;
      if (typeof circleId !== 'string') {
        return { store: current, applied: false };
      }
      return {
        store: {
          ...current,
          circles: current.circles.filter((c) => c.id !== circleId),
          transactions: current.transactions.filter((t) => t.circleId !== circleId),
          paymentRequests: current.paymentRequests.filter((p) => p.circleId !== circleId),
          appliedMutationIds: nextApplied,
          updatedAt: now,
        },
        applied: true,
      };
    }

    case 'ADD_FRIENDS': {
      const circleId = payload.circleId;
      const incomingFriends = payload.friends as Friend[] | undefined;
      if (typeof circleId !== 'string' || !Array.isArray(incomingFriends)) {
        return { store: current, applied: false };
      }

      const circles = current.circles.map((circle) => {
        if (circle.id !== circleId) return circle;
        const existingIds = new Set(circle.friends.map((f) => f.id));
        const existingNames = new Set(
          circle.friends.map((f) => f.name.trim().toLowerCase())
        );
        const toAdd = incomingFriends.filter(
          (f) =>
            f &&
            typeof f.id === 'string' &&
            typeof f.name === 'string' &&
            f.name.trim().length > 0 &&
            !existingIds.has(f.id) &&
            !existingNames.has(f.name.trim().toLowerCase())
        );
        return {
          ...circle,
          friends: [...circle.friends, ...toAdd],
        };
      });

      return {
        store: {
          ...current,
          circles,
          appliedMutationIds: nextApplied,
          updatedAt: now,
        },
        applied: true,
      };
    }

    case 'UPDATE_FRIEND': {
      const circleId = payload.circleId;
      const friendId = payload.friendId;
      const name = typeof payload.name === 'string' ? payload.name.trim() : '';
      const email = typeof payload.email === 'string' ? payload.email.trim() : undefined;
      if (typeof circleId !== 'string' || typeof friendId !== 'string' || !name) {
        return { store: current, applied: false };
      }

      const circles = current.circles.map((c) => {
        if (c.id !== circleId) return c;
        return {
          ...c,
          friends: c.friends.map((f) =>
            f.id === friendId
              ? { ...f, name, email: email !== undefined ? (email || undefined) : f.email }
              : f
          ),
        };
      });

      return {
        store: {
          ...current,
          circles,
          appliedMutationIds: nextApplied,
          updatedAt: now,
        },
        applied: true,
      };
    }

    case 'REMOVE_FRIEND': {
      const circleId = payload.circleId;
      const friendId = payload.friendId;
      if (typeof circleId !== 'string' || typeof friendId !== 'string') {
        return { store: current, applied: false };
      }
      const circles = current.circles.map((c) =>
        c.id === circleId
          ? { ...c, friends: c.friends.filter((f) => f.id !== friendId) }
          : c
      );

      const transactions = current.transactions.flatMap((tx) => {
        if (tx.circleId !== circleId) return [tx];
        if (tx.paidById === friendId) return [];
        if (tx.type !== 'split') {
          if (tx.shares.some((s) => s.friendId === friendId)) return [];
          return [tx];
        }
        const remainingShares = tx.shares.filter((s) => s.friendId !== friendId);
        if (remainingShares.length === tx.shares.length) return [tx];
        const nextTotal = remainingShares.reduce((sum, s) => sum + Math.round(s.amountMinor), 0);
        if (remainingShares.length === 0 || nextTotal <= 0) return [];
        return [{ ...tx, shares: remainingShares, totalMinor: nextTotal, updatedAt: now }];
      });

      const paymentRequests = current.paymentRequests.filter(
        (pr) =>
          !(
            pr.circleId === circleId &&
            (pr.fromFriendId === friendId || pr.toFriendId === friendId)
          )
      );

      return {
        store: {
          ...current,
          circles,
          transactions,
          paymentRequests,
          appliedMutationIds: nextApplied,
          updatedAt: now,
        },
        applied: true,
      };
    }

    case 'ADD_TRANSACTION': {
      const tx = payload.transaction as Transaction | undefined;
      if (
        !tx ||
        typeof tx.id !== 'string' ||
        typeof tx.circleId !== 'string' ||
        typeof tx.totalMinor !== 'number' ||
        !Number.isFinite(tx.totalMinor) ||
        tx.totalMinor <= 0
      ) {
        return { store: current, applied: false };
      }
      if (current.transactions.some((t) => t.id === tx.id)) {
        return {
          store: { ...current, appliedMutationIds: nextApplied },
          applied: false,
        };
      }
      return {
        store: {
          ...current,
          transactions: [tx, ...current.transactions],
          appliedMutationIds: nextApplied,
          updatedAt: now,
        },
        applied: true,
        createdTransaction: tx,
      };
    }

    case 'UPDATE_TRANSACTION': {
      const tx = payload.transaction as Transaction | undefined;
      if (
        !tx ||
        typeof tx.id !== 'string' ||
        typeof tx.circleId !== 'string' ||
        typeof tx.totalMinor !== 'number' ||
        !Number.isFinite(tx.totalMinor) ||
        tx.totalMinor <= 0
      ) {
        return { store: current, applied: false };
      }
      const existing = current.transactions.find((t) => t.id === tx.id);
      if (!existing) {
        return { store: current, applied: false };
      }
      const updated: Transaction = {
        ...existing,
        ...tx,
        createdAt: existing.createdAt,
        createdByUserId: existing.createdByUserId ?? tx.createdByUserId,
        updatedAt: now,
      };
      return {
        store: {
          ...current,
          transactions: current.transactions.map((t) =>
            t.id === tx.id ? updated : t
          ),
          appliedMutationIds: nextApplied,
          updatedAt: now,
        },
        applied: true,
        createdTransaction: updated,
      };
    }

    case 'DELETE_TRANSACTION': {
      const transactionId = payload.transactionId;
      if (typeof transactionId !== 'string') {
        return { store: current, applied: false };
      }
      const existed = current.transactions.some((t) => t.id === transactionId);
      return {
        store: {
          ...current,
          transactions: current.transactions.filter((t) => t.id !== transactionId),
          appliedMutationIds: nextApplied,
          updatedAt: now,
        },
        applied: existed,
        deletedTransactionId: existed ? transactionId : undefined,
      };
    }

    case 'CREATE_PAYMENT_REQUEST': {
      const pr = payload.paymentRequest as PaymentRequest | undefined;
      if (
        !pr ||
        typeof pr.id !== 'string' ||
        typeof pr.circleId !== 'string' ||
        typeof pr.amountMinor !== 'number' ||
        pr.amountMinor <= 0
      ) {
        return { store: current, applied: false };
      }
      if (current.paymentRequests.some((p) => p.id === pr.id)) {
        return {
          store: { ...current, appliedMutationIds: nextApplied },
          applied: false,
        };
      }
      return {
        store: {
          ...current,
          paymentRequests: [pr, ...current.paymentRequests],
          appliedMutationIds: nextApplied,
          updatedAt: now,
        },
        applied: true,
        createdPaymentRequest: pr,
      };
    }

    case 'UPDATE_PAYMENT_REQUEST': {
      const requestId = payload.requestId;
      const status = payload.status as PaymentRequestStatus | undefined;
      const settlementTx = payload.settlementTransaction as Transaction | undefined;
      if (typeof requestId !== 'string' || !status) {
        return { store: current, applied: false };
      }

      let updatedPr: PaymentRequest | undefined;
      const paymentRequests = current.paymentRequests.map((p) => {
        if (p.id !== requestId) return p;
        updatedPr = {
          ...p,
          status,
          settledAt: status === 'settled' ? now : p.settledAt,
        };
        return updatedPr;
      });

      let transactions = current.transactions;
      let createdTx: Transaction | undefined;
      if (
        settlementTx &&
        typeof settlementTx.id === 'string' &&
        !transactions.some((t) => t.id === settlementTx.id)
      ) {
        transactions = [settlementTx, ...transactions];
        createdTx = settlementTx;
      }

      return {
        store: {
          ...current,
          paymentRequests,
          transactions,
          appliedMutationIds: nextApplied,
          updatedAt: now,
        },
        applied: true,
        updatedPaymentRequest: updatedPr,
        createdTransaction: createdTx,
      };
    }

    default:
      return { store: current, applied: false };
  }
}
