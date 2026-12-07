import type { MoneybagStore } from '../types.ts';

export function createInitialSeedStore(): MoneybagStore {
  const now = Date.now();
  return {
    circles: [
      {
        id: 'circle-main',
        name: 'Main Circle',
        currency: 'BDT',
        friends: [],
        createdAt: now,
      },
    ],
    transactions: [],
    paymentRequests: [],
    appliedMutationIds: [],
    updatedAt: now,
  };
}
