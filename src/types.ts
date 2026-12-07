export type CurrencyCode = 'BDT';

export type TransactionType = 'split' | 'loan' | 'settlement';

export type SplitMode = 'equal' | 'custom';

export type PaymentRequestStatus = 'pending' | 'settled' | 'dismissed';

export type UserRole = 'host' | 'member';

export interface AuthUser {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  createdAt: number;
}

export interface AuthStatusResponse {
  needsHostSetup: boolean;
  envPasscodeConfigured: boolean;
}

export interface Friend {
  id: string;
  name: string;
  color: string;
  email?: string;
  createdAt: number;
}

export interface SplitShare {
  friendId: string;
  amountMinor: number;
}

export interface Transaction {
  id: string;
  circleId: string;
  type: TransactionType;
  title: string;
  note?: string;
  category?: string;
  totalMinor: number;
  paidById: string;
  splitMode?: SplitMode;
  shares: SplitShare[];
  createdAt: number;
  updatedAt?: number;
  createdByUserId?: string;
  clientMutationId?: string;
}

export interface Circle {
  id: string;
  name: string;
  currency: CurrencyCode;
  friends: Friend[];
  createdAt: number;
}

export interface PaymentRequest {
  id: string;
  circleId: string;
  fromFriendId: string;
  toFriendId: string;
  amountMinor: number;
  note: string;
  status: PaymentRequestStatus;
  createdAt: number;
  settledAt?: number;
  clientMutationId?: string;
}

export interface MoneybagStore {
  circles: Circle[];
  transactions: Transaction[];
  paymentRequests: PaymentRequest[];
  appliedMutationIds: string[];
  updatedAt: number;
}

export interface SimplifiedTransfer {
  id: string;
  fromId: string;
  toId: string;
  amountMinor: number;
}

export type SyncMutationKind =
  | 'UPSERT_CIRCLE'
  | 'DELETE_CIRCLE'
  | 'ADD_FRIENDS'
  | 'UPDATE_FRIEND'
  | 'REMOVE_FRIEND'
  | 'ADD_TRANSACTION'
  | 'UPDATE_TRANSACTION'
  | 'DELETE_TRANSACTION'
  | 'CREATE_PAYMENT_REQUEST'
  | 'UPDATE_PAYMENT_REQUEST';

export interface SyncMutation {
  id: string;
  kind: SyncMutationKind;
  payload: Record<string, unknown>;
  createdAt: number;
}

export interface ActivityNotification {
  id: string;
  title: string;
  body: string;
  circleId: string;
  transactionId?: string;
  createdAt: number;
}

export interface ServerEvent {
  type:
    | 'store:sync'
    | 'payment-request:created'
    | 'payment-request:updated'
    | 'transaction:created'
    | 'transaction:updated'
    | 'transaction:deleted'
    | 'transaction:notified';
  store: MoneybagStore;
  paymentRequest?: PaymentRequest;
  transaction?: Transaction;
  notification?: ActivityNotification;
}
