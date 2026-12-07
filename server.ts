import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import http from 'http';
import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';
import type * as WebPushTypes from 'web-push';
import { WebSocketServer, WebSocket } from 'ws';
import type {
  ActivityNotification,
  AuthUser,
  MoneybagStore,
  PaymentRequest,
  ServerEvent,
  SyncMutation,
  Transaction,
  UserRole,
} from './src/types.ts';
import { FRIEND_COLORS, formatMoney } from './src/utils/finance.ts';
import { applySyncMutation } from './src/utils/mutations.ts';
import { createInitialSeedStore } from './src/utils/seed.ts';

const require = createRequire(import.meta.url);
const webpush = require('web-push') as typeof WebPushTypes;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = path.resolve(__dirname, 'data');
const STORE_PATH = path.join(DATA_DIR, 'moneybag-store.json');
const AUTH_PATH = path.join(DATA_DIR, 'auth-store.json');
const PUSH_CONFIG_PATH = path.join(DATA_DIR, 'push-config.json');

const SESSION_SECRET =
  process.env.SESSION_SECRET?.trim() || crypto.randomBytes(32).toString('hex');
const TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

interface StoredUser {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  passwordHash: string;
  createdAt: number;
}

interface AuthStore {
  users: StoredUser[];
}

interface PushSubscriptionRecord {
  userId: string;
  subscription: WebPushTypes.PushSubscription;
}

interface PushConfig {
  vapidPublicKey: string;
  vapidPrivateKey: string;
  subscriptions: PushSubscriptionRecord[];
}

interface AuthenticatedRequest extends express.Request {
  user?: AuthUser;
}

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

function timingSafeCompareStrings(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function signToken(user: AuthUser): string {
  const payload = {
    sub: user.id,
    username: user.username,
    displayName: user.displayName,
    role: user.role,
    createdAt: user.createdAt,
    exp: Date.now() + TOKEN_TTL_MS,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payloadB64)
    .digest('base64url');
  return `${payloadB64}.${sig}`;
}

function verifyToken(token: string): AuthUser | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payloadB64)
    .digest('base64url');

  if (!timingSafeCompareStrings(sigB64, expectedSig)) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf8')
    ) as {
      sub?: string;
      username?: string;
      displayName?: string;
      role?: UserRole;
      createdAt?: number;
      exp?: number;
    };

    if (!parsed.sub || !parsed.username || !parsed.role || !parsed.exp) {
      return null;
    }
    if (Date.now() > parsed.exp) {
      return null;
    }

    return {
      id: parsed.sub,
      username: parsed.username,
      displayName: parsed.displayName || parsed.username,
      role: parsed.role,
      createdAt: parsed.createdAt || Date.now(),
    };
  } catch {
    return null;
  }
}

function toPublicUser(u: StoredUser): AuthUser {
  return {
    id: u.id,
    username: u.username,
    displayName: u.displayName,
    role: u.role,
    createdAt: u.createdAt,
  };
}

function loadStore(): MoneybagStore {
  ensureDataDir();
  if (fs.existsSync(STORE_PATH)) {
    try {
      const raw = fs.readFileSync(STORE_PATH, 'utf8');
      const parsed = JSON.parse(raw) as MoneybagStore;
      const hasLegacySample = parsed?.circles?.some(
        (c) => c.id === 'circle-kyoto' || c.id === 'circle-lisbon'
      );
      if (parsed && Array.isArray(parsed.circles) && !hasLegacySample) {
        return {
          ...parsed,
          circles: parsed.circles.map((c) => ({ ...c, currency: 'BDT' })),
        };
      }
    } catch {
      // Fallback to fresh clean store
    }
  }
  const cleanStore = createInitialSeedStore();
  fs.writeFileSync(STORE_PATH, JSON.stringify(cleanStore, null, 2), 'utf8');
  return cleanStore;
}

function saveStore(nextStore: MoneybagStore) {
  ensureDataDir();
  const tmpPath = `${STORE_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(nextStore, null, 2), 'utf8');
  fs.renameSync(tmpPath, STORE_PATH);
}

function loadAuthStore(): AuthStore {
  ensureDataDir();
  if (fs.existsSync(AUTH_PATH)) {
    try {
      const raw = fs.readFileSync(AUTH_PATH, 'utf8');
      const parsed = JSON.parse(raw) as AuthStore;
      if (parsed && Array.isArray(parsed.users)) {
        return parsed;
      }
    } catch {
      // Fallback
    }
  }
  const empty: AuthStore = { users: [] };
  fs.writeFileSync(AUTH_PATH, JSON.stringify(empty, null, 2), 'utf8');
  return empty;
}

function saveAuthStore(nextAuth: AuthStore) {
  ensureDataDir();
  const tmpPath = `${AUTH_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(nextAuth, null, 2), 'utf8');
  fs.renameSync(tmpPath, AUTH_PATH);
}

function loadOrCreatePushConfig(): PushConfig {
  ensureDataDir();
  const envPub = process.env.VAPID_PUBLIC_KEY;
  const envPriv = process.env.VAPID_PRIVATE_KEY;

  if (fs.existsSync(PUSH_CONFIG_PATH)) {
    try {
      const raw = fs.readFileSync(PUSH_CONFIG_PATH, 'utf8');
      const parsed = JSON.parse(raw) as {
        vapidPublicKey?: string;
        vapidPrivateKey?: string;
        subscriptions?: Array<PushSubscriptionRecord | WebPushTypes.PushSubscription>;
      };
      if (parsed.vapidPublicKey && parsed.vapidPrivateKey) {
        const normalizedSubs: PushSubscriptionRecord[] = Array.isArray(parsed.subscriptions)
          ? parsed.subscriptions
              .map((entry) => {
                if (
                  entry &&
                  'subscription' in entry &&
                  entry.subscription &&
                  typeof entry.subscription.endpoint === 'string'
                ) {
                  return {
                    userId: typeof entry.userId === 'string' ? entry.userId : '',
                    subscription: entry.subscription,
                  };
                }
                if (
                  entry &&
                  'endpoint' in entry &&
                  typeof entry.endpoint === 'string'
                ) {
                  return {
                    userId: '',
                    subscription: entry,
                  };
                }
                return null;
              })
              .filter((x): x is PushSubscriptionRecord => x !== null)
          : [];
        return {
          vapidPublicKey: envPub || parsed.vapidPublicKey,
          vapidPrivateKey: envPriv || parsed.vapidPrivateKey,
          subscriptions: normalizedSubs,
        };
      }
    } catch {
      // Regenerate below
    }
  }

  const keys =
    envPub && envPriv
      ? { publicKey: envPub, privateKey: envPriv }
      : webpush.generateVAPIDKeys();

  const config: PushConfig = {
    vapidPublicKey: keys.publicKey,
    vapidPrivateKey: keys.privateKey,
    subscriptions: [],
  };
  fs.writeFileSync(PUSH_CONFIG_PATH, JSON.stringify(config, null, 2), 'utf8');
  return config;
}

function savePushConfig(config: PushConfig) {
  ensureDataDir();
  fs.writeFileSync(PUSH_CONFIG_PATH, JSON.stringify(config, null, 2), 'utf8');
}

let store: MoneybagStore = loadStore();
const authStore: AuthStore = loadAuthStore();
const pushConfig: PushConfig = loadOrCreatePushConfig();

webpush.setVapidDetails(
  process.env.VAPID_SUBJECT || 'mailto:alerts@moneybag.local',
  pushConfig.vapidPublicKey,
  pushConfig.vapidPrivateKey
);

function getEnvHostPasscode(): string {
  return process.env.HOST_ADMIN_PASSCODE?.trim() || 'LOCKED';
}

function getEnvHostUsername(): string {
  return (process.env.HOST_ADMIN_USERNAME?.trim() || 'sher').toLowerCase();
}

function needsHostSetup(): boolean {
  return false;
}

function matchesUserFriend(
  currentStore: MoneybagStore,
  user: AuthUser,
  circleId: string,
  friendId: string
): boolean {
  const circle = currentStore.circles.find((c) => c.id === circleId);
  const friend = circle?.friends.find((f) => f.id === friendId);
  if (!friend) return false;
  const targetName = user.displayName.trim().toLowerCase();
  const uname = user.username.trim().toLowerCase();
  const fname = friend.name.trim().toLowerCase();
  return fname === targetName || fname === uname;
}

function isMutationAuthorized(
  user: AuthUser,
  currentStore: MoneybagStore,
  mutation: SyncMutation
): boolean {
  if (user.role === 'host') return true;

  switch (mutation.kind) {
    case 'UPSERT_CIRCLE':
    case 'DELETE_CIRCLE':
    case 'ADD_FRIENDS':
    case 'UPDATE_FRIEND':
    case 'REMOVE_FRIEND':
      return false;

    case 'ADD_TRANSACTION': {
      const tx = mutation.payload.transaction as Transaction | undefined;
      if (
        !tx ||
        typeof tx.circleId !== 'string' ||
        typeof tx.paidById !== 'string' ||
        !Array.isArray(tx.shares)
      ) {
        return false;
      }
      return (
        matchesUserFriend(currentStore, user, tx.circleId, tx.paidById) ||
        tx.shares.some(
          (s) =>
            s &&
            typeof s.friendId === 'string' &&
            matchesUserFriend(currentStore, user, tx.circleId, s.friendId)
        )
      );
    }

    case 'UPDATE_TRANSACTION': {
      const tx = mutation.payload.transaction as Transaction | undefined;
      if (
        !tx ||
        typeof tx.id !== 'string' ||
        typeof tx.circleId !== 'string' ||
        typeof tx.paidById !== 'string' ||
        !Array.isArray(tx.shares)
      ) {
        return false;
      }
      const existing = currentStore.transactions.find((t) => t.id === tx.id);
      if (!existing || existing.circleId !== tx.circleId) return false;
      const ownsExisting =
        existing.createdByUserId === user.id ||
        matchesUserFriend(currentStore, user, existing.circleId, existing.paidById) ||
        existing.shares.some((s) =>
          matchesUserFriend(currentStore, user, existing.circleId, s.friendId)
        );
      const involvesInNew =
        matchesUserFriend(currentStore, user, tx.circleId, tx.paidById) ||
        tx.shares.some(
          (s) =>
            s &&
            typeof s.friendId === 'string' &&
            matchesUserFriend(currentStore, user, tx.circleId, s.friendId)
        );
      return ownsExisting && involvesInNew;
    }

    case 'DELETE_TRANSACTION': {
      const transactionId = mutation.payload.transactionId;
      if (typeof transactionId !== 'string') return false;
      const existing = currentStore.transactions.find((t) => t.id === transactionId);
      if (!existing) return false;
      return (
        existing.createdByUserId === user.id ||
        matchesUserFriend(currentStore, user, existing.circleId, existing.paidById) ||
        existing.shares.some((s) =>
          matchesUserFriend(currentStore, user, existing.circleId, s.friendId)
        )
      );
    }

    case 'CREATE_PAYMENT_REQUEST': {
      const pr = mutation.payload.paymentRequest as PaymentRequest | undefined;
      if (
        !pr ||
        typeof pr.circleId !== 'string' ||
        typeof pr.fromFriendId !== 'string' ||
        typeof pr.toFriendId !== 'string'
      ) {
        return false;
      }
      return (
        matchesUserFriend(currentStore, user, pr.circleId, pr.fromFriendId) ||
        matchesUserFriend(currentStore, user, pr.circleId, pr.toFriendId)
      );
    }

    case 'UPDATE_PAYMENT_REQUEST': {
      const requestId = mutation.payload.requestId;
      if (typeof requestId !== 'string') return false;
      const existingPr = currentStore.paymentRequests.find((p) => p.id === requestId);
      if (!existingPr) return false;
      const ownsPr =
        matchesUserFriend(currentStore, user, existingPr.circleId, existingPr.fromFriendId) ||
        matchesUserFriend(currentStore, user, existingPr.circleId, existingPr.toFriendId);
      if (!ownsPr) return false;

      const settlementTx = mutation.payload.settlementTransaction as Transaction | undefined;
      if (settlementTx !== undefined) {
        if (
          !settlementTx ||
          typeof settlementTx.id !== 'string' ||
          settlementTx.circleId !== existingPr.circleId ||
          settlementTx.paidById !== existingPr.fromFriendId ||
          !Array.isArray(settlementTx.shares) ||
          settlementTx.shares.length !== 1 ||
          settlementTx.shares[0]?.friendId !== existingPr.toFriendId
        ) {
          return false;
        }
      }
      return true;
    }

    default:
      return false;
  }
}

function ensureFriendInCircles(displayName: string, targetCircleId?: string) {
  const trimmed = displayName.trim();
  if (!trimmed) return;
  let changed = false;

  const circles = store.circles.map((circle) => {
    if (targetCircleId && circle.id !== targetCircleId) return circle;
    const exists = circle.friends.some(
      (f) => f.name.trim().toLowerCase() === trimmed.toLowerCase()
    );
    if (exists) return circle;
    changed = true;
    return {
      ...circle,
      friends: [
        ...circle.friends,
        {
          id: `f-${crypto.randomUUID().slice(0, 8)}`,
          name: trimmed,
          color: FRIEND_COLORS[circle.friends.length % FRIEND_COLORS.length],
          createdAt: Date.now(),
        },
      ],
    };
  });

  if (changed) {
    store = { ...store, circles, updatedAt: Date.now() };
    saveStore(store);
  }
}

const app = express();
app.use(express.json({ limit: '2mb' }));

const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });
const authenticatedSockets = new Map<WebSocket, AuthUser>();

server.on('upgrade', (request, socket, head) => {
  const pathname = new URL(request.url || '/', 'http://localhost').pathname;
  if (pathname === '/ws') {
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  } else if (process.env.NODE_ENV === 'production') {
    socket.destroy();
  }
});

function broadcastEvent(event: ServerEvent) {
  const payload = JSON.stringify(event);
  for (const [client] of authenticatedSockets) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(payload);
    }
  }
}

function getFriendName(currentStore: MoneybagStore, circleId: string, friendId: string): string {
  const circle = currentStore.circles.find((c) => c.id === circleId);
  return circle?.friends.find((f) => f.id === friendId)?.name ?? 'Friend';
}

function getKnownUsers(): AuthUser[] {
  const byId = new Map<string, AuthUser>();
  for (const u of authStore.users) {
    byId.set(u.id, toPublicUser(u));
  }
  for (const [, wsUser] of authenticatedSockets) {
    if (!byId.has(wsUser.id)) {
      byId.set(wsUser.id, wsUser);
    }
  }
  return Array.from(byId.values());
}

function findMatchingUsersForFriend(
  currentStore: MoneybagStore,
  circleId: string,
  friendId: string
): AuthUser[] {
  const circle = currentStore.circles.find((c) => c.id === circleId);
  const friend = circle?.friends.find((f) => f.id === friendId);
  if (!friend) return [];
  const fname = friend.name.trim().toLowerCase();
  return getKnownUsers().filter((u) => {
    const dname = u.displayName.trim().toLowerCase();
    const uname = u.username.trim().toLowerCase();
    return dname === fname || uname === fname;
  });
}

async function sendWebPushToRecords(
  records: PushSubscriptionRecord[],
  notificationPayload: string
): Promise<number> {
  if (records.length === 0) return 0;
  let delivered = 0;
  const staleEndpoints = new Set<string>();

  await Promise.all(
    records.map(async (record) => {
      try {
        await webpush.sendNotification(record.subscription, notificationPayload);
        delivered++;
      } catch (err: unknown) {
        const statusCode = (err as { statusCode?: number }).statusCode;
        if (statusCode === 404 || statusCode === 410) {
          staleEndpoints.add(record.subscription.endpoint);
        }
      }
    })
  );

  if (staleEndpoints.size > 0) {
    pushConfig.subscriptions = pushConfig.subscriptions.filter(
      (s) => !staleEndpoints.has(s.subscription.endpoint)
    );
    savePushConfig(pushConfig);
  }
  return delivered;
}

function sendTargetedNotification(
  targetUserId: string,
  notification: ActivityNotification,
  urlPath = '/?tab=ledger'
) {
  const wsPayload = JSON.stringify({
    type: 'transaction:notified',
    store,
    notification,
  } satisfies ServerEvent);

  for (const [client, wsUser] of authenticatedSockets) {
    if (wsUser.id === targetUserId && client.readyState === WebSocket.OPEN) {
      client.send(wsPayload);
    }
  }

  const targetSubs = pushConfig.subscriptions.filter((s) => s.userId === targetUserId);
  if (targetSubs.length > 0) {
    const pushPayload = JSON.stringify({
      title: notification.title,
      body: notification.body,
      tag: `moneybag-tx-${notification.transactionId || notification.id}`,
      data: {
        url: urlPath,
        circleId: notification.circleId,
        transactionId: notification.transactionId,
      },
    });
    void sendWebPushToRecords(targetSubs, pushPayload);
  }
}

function notifyRelatedUsersForTransactionAction(params: {
  action: 'created' | 'updated' | 'deleted';
  actor: AuthUser;
  nextTx?: Transaction;
  prevTx?: Transaction;
}) {
  const { action, actor, nextTx, prevTx } = params;
  const refTx = nextTx ?? prevTx;
  if (!refTx) return;

  const affectedFriendIds = new Set<string>();
  if (prevTx) {
    affectedFriendIds.add(prevTx.paidById);
    for (const s of prevTx.shares) affectedFriendIds.add(s.friendId);
  }
  if (nextTx) {
    affectedFriendIds.add(nextTx.paidById);
    for (const s of nextTx.shares) affectedFriendIds.add(s.friendId);
  }

  const actorName = actor.displayName || actor.username;
  const payerName = getFriendName(store, refTx.circleId, refTx.paidById);
  const amountText = formatMoney(refTx.totalMinor, 'BDT');
  const notifiedUserIds = new Set<string>();

  for (const friendId of affectedFriendIds) {
    const matchingUsers = findMatchingUsersForFriend(store, refTx.circleId, friendId);
    for (const targetUser of matchingUsers) {
      if (targetUser.id === actor.id || notifiedUserIds.has(targetUser.id)) {
        continue;
      }
      notifiedUserIds.add(targetUser.id);

      let title = '';
      let body = '';

      if (refTx.type === 'loan') {
        const recId = refTx.shares[0]?.friendId ?? '';
        const recName = getFriendName(store, refTx.circleId, recId);
        const actorIsPayer = matchesUserFriend(store, actor, refTx.circleId, refTx.paidById);
        const actorIsReceiver = matchesUserFriend(store, actor, refTx.circleId, recId);

        if (action === 'created') {
          title = `New Entry · ${amountText}`;
          if (actorIsPayer && friendId === recId) {
            body = `${actorName} gave you ${amountText}`;
          } else if (actorIsReceiver && friendId === refTx.paidById) {
            body = `${actorName} borrowed ${amountText} from you`;
          } else {
            body = `${actorName} recorded ${payerName} → ${recName} (${amountText})`;
          }
        } else if (action === 'updated') {
          title = `Updated Entry · ${amountText}`;
          const wasSuffix =
            prevTx && prevTx.totalMinor !== refTx.totalMinor
              ? ` (was ${formatMoney(prevTx.totalMinor, 'BDT')})`
              : '';
          if (actorIsPayer && friendId === recId) {
            body = `${actorName} updated money given to you: ${amountText}${wasSuffix}`;
          } else if (actorIsReceiver && friendId === refTx.paidById) {
            body = `${actorName} updated money borrowed from you: ${amountText}${wasSuffix}`;
          } else {
            body = `${actorName} updated ${payerName} → ${recName} to ${amountText}${wasSuffix}`;
          }
        } else {
          title = `Entry Removed · ${amountText}`;
          body = `${actorName} removed ${payerName} → ${recName} (${amountText})`;
        }
      } else if (refTx.type === 'settlement') {
        const recId = refTx.shares[0]?.friendId ?? '';
        const recName = getFriendName(store, refTx.circleId, recId);
        title =
          action === 'deleted'
            ? `Settlement Removed · ${amountText}`
            : action === 'updated'
              ? `Settlement Updated · ${amountText}`
              : `Settled · ${amountText}`;
        body = `${actorName} ${
          action === 'deleted'
            ? 'removed settlement'
            : action === 'updated'
              ? 'updated settlement'
              : 'settled'
        } ${payerName} → ${recName} (${amountText})`;
      } else {
        const share = refTx.shares.find((s) => s.friendId === friendId);
        if (action === 'created') {
          title = `New Split · ${amountText}`;
          body = `${actorName} added "${refTx.title}"${
            share ? ` · your share ${formatMoney(share.amountMinor, 'BDT')}` : ''
          }`;
        } else if (action === 'updated') {
          title = `Updated Split · ${amountText}`;
          body = `${actorName} updated "${refTx.title}"${
            share
              ? ` · your share ${formatMoney(share.amountMinor, 'BDT')}`
              : ' · removed from split'
          }`;
        } else {
          title = `Split Removed · ${amountText}`;
          body = `${actorName} deleted "${refTx.title}"`;
        }
      }

      sendTargetedNotification(targetUser.id, {
        id: `notif-${crypto.randomUUID().slice(0, 8)}`,
        title,
        body,
        circleId: refTx.circleId,
        transactionId: refTx.id,
        createdAt: Date.now(),
      });
    }
  }
}

function requireAuth(
  req: AuthenticatedRequest,
  res: express.Response,
  next: express.NextFunction
) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const token = authHeader.slice(7).trim();
  const user = verifyToken(token);
  if (!user) {
    res.status(401).json({ error: 'Invalid or expired session' });
    return;
  }
  req.user = user;
  next();
}

function requireHost(
  req: AuthenticatedRequest,
  res: express.Response,
  next: express.NextFunction
) {
  if (!req.user || req.user.role !== 'host') {
    res.status(403).json({ error: 'Main Host access required' });
    return;
  }
  next();
}

async function sendWebPushForPaymentRequest(pr: PaymentRequest, actor?: AuthUser) {
  if (pushConfig.subscriptions.length === 0) return;

  const circle = store.circles.find((c) => c.id === pr.circleId);
  const fromFriend = circle?.friends.find((f) => f.id === pr.fromFriendId);
  const toFriend = circle?.friends.find((f) => f.id === pr.toFriendId);
  const amountText = formatMoney(pr.amountMinor, 'BDT');

  const notificationPayload = JSON.stringify({
    title: `Payment Request: ${amountText}`,
    body: `${toFriend?.name ?? 'A friend'} requested ${amountText} from ${fromFriend?.name ?? 'you'}${pr.note ? ` — "${pr.note}"` : ''}`,
    tag: `moneybag-pr-${pr.id}`,
    data: {
      url: '/?tab=settlements',
      requestId: pr.id,
      circleId: pr.circleId,
    },
  });

  const targetUserIds = new Set<string>();
  for (const fid of [pr.fromFriendId, pr.toFriendId]) {
    for (const u of findMatchingUsersForFriend(store, pr.circleId, fid)) {
      if (!actor || u.id !== actor.id) {
        targetUserIds.add(u.id);
      }
    }
  }

  const targetedRecords = pushConfig.subscriptions.filter((s) =>
    targetUserIds.has(s.userId)
  );
  const recordsToSend =
    targetedRecords.length > 0
      ? targetedRecords
      : pushConfig.subscriptions.filter((s) => !actor || s.userId !== actor.id);

  await sendWebPushToRecords(recordsToSend, notificationPayload);
}

// Public health & auth status endpoints
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, timestamp: Date.now() });
});

app.get('/api/auth/status', (_req, res) => {
  res.json({
    needsHostSetup: false,
    envPasscodeConfigured: false,
  });
});

app.post('/api/auth/bootstrap-host', (_req, res) => {
  res.status(403).json({ error: 'Disabled' });
});

// Public member self-registration (always creates role: 'member')
app.post('/api/auth/register', (req, res) => {
  const body = (req.body || {}) as {
    username?: unknown;
    displayName?: unknown;
    password?: unknown;
  };
  const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
  const displayName = typeof body.displayName === 'string' ? body.displayName.trim() : '';
  const password = typeof body.password === 'string' ? body.password : '';

  if (!/^[a-z0-9._-]{2,32}$/.test(username)) {
    res.status(400).json({ error: 'Username must be 2-32 letters, numbers, or ._-' });
    return;
  }
  if (!displayName || displayName.length > 60) {
    res.status(400).json({ error: 'Name is required' });
    return;
  }
  if (password.length < 6) {
    res.status(400).json({ error: 'Password must be at least 6 characters' });
    return;
  }
  if (
    authStore.users.some((u) => u.username === username) ||
    username === getEnvHostUsername()
  ) {
    res.status(409).json({ error: 'Username is already taken' });
    return;
  }

  const memberUser: StoredUser = {
    id: `user-${crypto.randomUUID().slice(0, 8)}`,
    username,
    displayName,
    role: 'member',
    passwordHash: hashPassword(password),
    createdAt: Date.now(),
  };

  authStore.users.push(memberUser);
  saveAuthStore(authStore);
  ensureFriendInCircles(displayName);
  broadcastEvent({ type: 'store:sync', store });

  const publicUser = toPublicUser(memberUser);
  const token = signToken(publicUser);
  res.status(201).json({ token, user: publicUser });
});

// Login with username & password (automatically elevates hidden host credentials into Main Host)
app.post('/api/auth/login', (req, res) => {
  const body = (req.body || {}) as { username?: unknown; password?: unknown };
  const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';

  if (!username || !password) {
    res.status(400).json({ error: 'Username and password required' });
    return;
  }

  const hostUsername = getEnvHostUsername();
  const hostPasscode = getEnvHostPasscode();

  if (username === hostUsername) {
    if (!timingSafeCompareStrings(password, hostPasscode)) {
      res.status(401).json({ error: 'Invalid username or password' });
      return;
    }

    let storedHost = authStore.users.find((u) => u.role === 'host');
    if (!storedHost) {
      storedHost = {
        id: `user-${crypto.randomUUID().slice(0, 8)}`,
        username: hostUsername,
        displayName: 'Saif',
        role: 'host',
        passwordHash: hashPassword(hostPasscode),
        createdAt: Date.now(),
      };
      authStore.users.push(storedHost);
      saveAuthStore(authStore);
      ensureFriendInCircles(storedHost.displayName);
      broadcastEvent({ type: 'store:sync', store });
    }

    const hostPublic = toPublicUser(storedHost);
    const token = signToken(hostPublic);
    res.json({ token, user: hostPublic });
    return;
  }

  const user = authStore.users.find((u) => u.username === username);
  if (!user || !verifyPassword(password, user.passwordHash)) {
    res.status(401).json({ error: 'Invalid username or password' });
    return;
  }

  const publicUser = toPublicUser(user);
  const token = signToken(publicUser);
  res.json({ token, user: publicUser });
});

app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
  res.json({ user: req.user });
});

// Host-only member account management
app.get(
  '/api/auth/users',
  requireAuth,
  requireHost,
  (_req: AuthenticatedRequest, res) => {
    res.json({ users: authStore.users.map(toPublicUser) });
  }
);

app.post(
  '/api/auth/users',
  requireAuth,
  requireHost,
  (req: AuthenticatedRequest, res) => {
    const body = (req.body || {}) as {
      username?: unknown;
      displayName?: unknown;
      password?: unknown;
      circleId?: unknown;
    };
    const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
    const displayName = typeof body.displayName === 'string' ? body.displayName.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const circleId = typeof body.circleId === 'string' ? body.circleId : undefined;

    if (!/^[a-z0-9._-]{2,32}$/.test(username)) {
      res
        .status(400)
        .json({ error: 'Username must be 2-32 letters, numbers, or ._-' });
      return;
    }
    if (!displayName || displayName.length > 60) {
      res.status(400).json({ error: 'Friend name is required' });
      return;
    }
    if (password.length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters' });
      return;
    }
    if (authStore.users.some((u) => u.username === username)) {
      res.status(409).json({ error: 'Username already exists' });
      return;
    }

    const newUser: StoredUser = {
      id: `user-${crypto.randomUUID().slice(0, 8)}`,
      username,
      displayName,
      role: 'member',
      passwordHash: hashPassword(password),
      createdAt: Date.now(),
    };

    authStore.users.push(newUser);
    saveAuthStore(authStore);
    ensureFriendInCircles(displayName, circleId);
    broadcastEvent({ type: 'store:sync', store });

    res.status(201).json({ user: toPublicUser(newUser), store });
  }
);

app.patch(
  '/api/auth/users/:id',
  requireAuth,
  requireHost,
  (req: AuthenticatedRequest, res) => {
    const targetId = req.params.id;
    const body = (req.body || {}) as {
      password?: unknown;
      displayName?: unknown;
      username?: unknown;
    };
    const idx = authStore.users.findIndex((u) => u.id === targetId);
    if (idx === -1) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    const prevDisplayName = authStore.users[idx].displayName;
    const prevUsername = authStore.users[idx].username;

    if (body.username !== undefined) {
      const nextUsername =
        typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
      if (!/^[a-z0-9._-]{2,32}$/.test(nextUsername)) {
        res
          .status(400)
          .json({ error: 'Username must be 2-32 letters, numbers, or ._-' });
        return;
      }
      if (
        authStore.users.some((u, i) => i !== idx && u.username === nextUsername)
      ) {
        res.status(409).json({ error: 'Username already exists' });
        return;
      }
      authStore.users[idx].username = nextUsername;
    }

    if (body.password !== undefined && body.password !== '') {
      if (typeof body.password !== 'string' || body.password.length < 6) {
        res.status(400).json({ error: 'Password must be at least 6 characters' });
        return;
      }
      authStore.users[idx].passwordHash = hashPassword(body.password);
    }

    let storeChanged = false;
    if (typeof body.displayName === 'string' && body.displayName.trim()) {
      const nextDisplayName = body.displayName.trim().slice(0, 60);
      authStore.users[idx].displayName = nextDisplayName;

      if (nextDisplayName.toLowerCase() !== prevDisplayName.toLowerCase()) {
        const oldLower = prevDisplayName.trim().toLowerCase();
        const oldUnameLower = prevUsername.trim().toLowerCase();
        const nextCircles = store.circles.map((c) => {
          let circleTouched = false;
          const nextFriends = c.friends.map((f) => {
            const fname = f.name.trim().toLowerCase();
            if (fname === oldLower || fname === oldUnameLower) {
              circleTouched = true;
              return { ...f, name: nextDisplayName };
            }
            return f;
          });
          if (circleTouched) storeChanged = true;
          return circleTouched ? { ...c, friends: nextFriends } : c;
        });
        if (storeChanged) {
          store = { ...store, circles: nextCircles, updatedAt: Date.now() };
          saveStore(store);
        }
      }
    }

    saveAuthStore(authStore);
    if (storeChanged) {
      broadcastEvent({ type: 'store:sync', store });
    }
    res.json({ user: toPublicUser(authStore.users[idx]), store });
  }
);

app.delete(
  '/api/auth/users/:id',
  requireAuth,
  requireHost,
  (req: AuthenticatedRequest, res) => {
    const targetId = req.params.id;
    const target = authStore.users.find((u) => u.id === targetId);
    if (!target) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    if (target.role === 'host') {
      res.status(400).json({ error: 'Cannot delete the Main Host account' });
      return;
    }

    const purgeFriend =
      req.query.purgeFriend === 'true' ||
      (req.body as { purgeFriend?: unknown } | undefined)?.purgeFriend === true;

    authStore.users = authStore.users.filter((u) => u.id !== targetId);
    saveAuthStore(authStore);

    // Revoke active sockets and push subscriptions for deleted account
    for (const [sock, wsUser] of authenticatedSockets) {
      if (wsUser.id === targetId) {
        authenticatedSockets.delete(sock);
        sock.close(4001, 'Account deleted');
      }
    }
    const prevSubCount = pushConfig.subscriptions.length;
    pushConfig.subscriptions = pushConfig.subscriptions.filter(
      (s) => s.userId !== targetId
    );
    if (pushConfig.subscriptions.length !== prevSubCount) {
      savePushConfig(pushConfig);
    }

    if (purgeFriend) {
      const targetNameLower = target.displayName.trim().toLowerCase();
      const targetUnameLower = target.username.trim().toLowerCase();
      for (const circle of store.circles) {
        const matchingFriends = circle.friends.filter((f) => {
          const fn = f.name.trim().toLowerCase();
          return fn === targetNameLower || fn === targetUnameLower;
        });
        for (const mf of matchingFriends) {
          const result = applySyncMutation(store, {
            id: `mut-purge-${crypto.randomUUID().slice(0, 8)}`,
            kind: 'REMOVE_FRIEND',
            createdAt: Date.now(),
            payload: { circleId: circle.id, friendId: mf.id },
          });
          if (result.applied) {
            store = result.store;
          }
        }
      }
      saveStore(store);
      broadcastEvent({ type: 'store:sync', store });
    }

    res.json({ deleted: true, store });
  }
);

// Protected store & sync endpoints
app.get('/api/store', requireAuth, (_req, res) => {
  res.json(store);
});

app.post('/api/sync/mutate', requireAuth, async (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const mutation = req.body as SyncMutation | undefined;
  if (
    !mutation ||
    typeof mutation.id !== 'string' ||
    typeof mutation.kind !== 'string' ||
    typeof mutation.payload !== 'object' ||
    mutation.payload === null
  ) {
    res.status(400).json({ error: 'Invalid mutation payload' });
    return;
  }

  if (!isMutationAuthorized(user, store, mutation)) {
    res.status(403).json({
      error: 'You can only update entries that involve your account',
    });
    return;
  }

  // Stamp server-verified creator ID on new transactions or settlement transactions
  if (mutation.kind === 'ADD_TRANSACTION') {
    const tx = mutation.payload.transaction as Transaction | undefined;
    if (tx) {
      tx.createdByUserId = user.id;
    }
  } else if (mutation.kind === 'UPDATE_PAYMENT_REQUEST') {
    const settlementTx = mutation.payload.settlementTransaction as Transaction | undefined;
    if (settlementTx) {
      settlementTx.createdByUserId = user.id;
    }
  }

  let prevTxForNotify: Transaction | undefined;
  if (mutation.kind === 'UPDATE_TRANSACTION') {
    const tx = mutation.payload.transaction as Transaction | undefined;
    if (tx) {
      prevTxForNotify = store.transactions.find((t) => t.id === tx.id);
    }
  } else if (mutation.kind === 'DELETE_TRANSACTION') {
    const txId = mutation.payload.transactionId;
    if (typeof txId === 'string') {
      prevTxForNotify = store.transactions.find((t) => t.id === txId);
    }
  }

  const result = applySyncMutation(store, mutation);
  store = result.store;
  if (result.applied) {
    saveStore(store);

    if (result.createdPaymentRequest) {
      broadcastEvent({
        type: 'payment-request:created',
        store,
        paymentRequest: result.createdPaymentRequest,
      });
      void sendWebPushForPaymentRequest(result.createdPaymentRequest, user);
    } else if (result.updatedPaymentRequest) {
      broadcastEvent({
        type: 'payment-request:updated',
        store,
        paymentRequest: result.updatedPaymentRequest,
      });
      if (result.createdTransaction) {
        notifyRelatedUsersForTransactionAction({
          action: 'created',
          actor: user,
          nextTx: result.createdTransaction,
        });
      }
    } else if (result.createdTransaction) {
      const isUpdate = mutation.kind === 'UPDATE_TRANSACTION';
      broadcastEvent({
        type: isUpdate ? 'transaction:updated' : 'transaction:created',
        store,
        transaction: result.createdTransaction,
      });
      notifyRelatedUsersForTransactionAction({
        action: isUpdate ? 'updated' : 'created',
        actor: user,
        nextTx: result.createdTransaction,
        prevTx: prevTxForNotify,
      });
    } else if (result.deletedTransactionId && prevTxForNotify) {
      broadcastEvent({
        type: 'transaction:deleted',
        store,
        transaction: prevTxForNotify,
      });
      notifyRelatedUsersForTransactionAction({
        action: 'deleted',
        actor: user,
        prevTx: prevTxForNotify,
      });
    } else {
      broadcastEvent({ type: 'store:sync', store });
    }
  }

  res.json({ store, applied: result.applied });
});

app.post('/api/sync/batch', requireAuth, async (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const mutations = (req.body as { mutations?: SyncMutation[] })?.mutations;
  if (!Array.isArray(mutations)) {
    res.status(400).json({ error: 'mutations array required' });
    return;
  }

  let appliedCount = 0;
  const newPaymentRequests: PaymentRequest[] = [];
  const pendingNotifications: Array<{
    action: 'created' | 'updated' | 'deleted';
    nextTx?: Transaction;
    prevTx?: Transaction;
  }> = [];

  for (const mutation of mutations.slice(0, 200)) {
    if (
      !mutation ||
      typeof mutation.id !== 'string' ||
      typeof mutation.kind !== 'string' ||
      typeof mutation.payload !== 'object' ||
      mutation.payload === null
    ) {
      continue;
    }

    if (!isMutationAuthorized(user, store, mutation)) {
      continue;
    }

    if (mutation.kind === 'ADD_TRANSACTION') {
      const tx = mutation.payload.transaction as Transaction | undefined;
      if (tx) {
        tx.createdByUserId = user.id;
      }
    } else if (mutation.kind === 'UPDATE_PAYMENT_REQUEST') {
      const settlementTx = mutation.payload.settlementTransaction as Transaction | undefined;
      if (settlementTx) {
        settlementTx.createdByUserId = user.id;
      }
    }

    let prevTxForNotify: Transaction | undefined;
    if (mutation.kind === 'UPDATE_TRANSACTION') {
      const tx = mutation.payload.transaction as Transaction | undefined;
      if (tx) {
        prevTxForNotify = store.transactions.find((t) => t.id === tx.id);
      }
    } else if (mutation.kind === 'DELETE_TRANSACTION') {
      const txId = mutation.payload.transactionId;
      if (typeof txId === 'string') {
        prevTxForNotify = store.transactions.find((t) => t.id === txId);
      }
    }

    const result = applySyncMutation(store, mutation);
    store = result.store;
    if (result.applied) {
      appliedCount++;
      if (result.createdPaymentRequest) {
        newPaymentRequests.push(result.createdPaymentRequest);
      } else if (result.createdTransaction) {
        pendingNotifications.push({
          action: mutation.kind === 'UPDATE_TRANSACTION' ? 'updated' : 'created',
          nextTx: result.createdTransaction,
          prevTx: prevTxForNotify,
        });
      } else if (result.deletedTransactionId && prevTxForNotify) {
        pendingNotifications.push({
          action: 'deleted',
          prevTx: prevTxForNotify,
        });
      }
    }
  }

  if (appliedCount > 0) {
    saveStore(store);
    broadcastEvent({
      type: newPaymentRequests.length > 0 ? 'payment-request:created' : 'store:sync',
      store,
      paymentRequest: newPaymentRequests[0],
    });
    for (const pr of newPaymentRequests) {
      void sendWebPushForPaymentRequest(pr, user);
    }
    for (const item of pendingNotifications) {
      notifyRelatedUsersForTransactionAction({
        action: item.action,
        actor: user,
        nextTx: item.nextTx,
        prevTx: item.prevTx,
      });
    }
  }

  res.json({ store, appliedCount });
});

// Web Push endpoints (protected)
app.get('/api/push/vapid-public-key', requireAuth, (_req, res) => {
  res.json({ publicKey: pushConfig.vapidPublicKey });
});

app.post('/api/push/subscribe', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const subscription = req.body as WebPushTypes.PushSubscription | undefined;
  if (
    !subscription ||
    typeof subscription.endpoint !== 'string' ||
    !subscription.keys?.p256dh ||
    !subscription.keys?.auth
  ) {
    res.status(400).json({ error: 'Invalid push subscription' });
    return;
  }

  try {
    const parsedUrl = new URL(subscription.endpoint);
    if (parsedUrl.protocol !== 'https:') {
      res.status(400).json({ error: 'Invalid push endpoint URL' });
      return;
    }
  } catch {
    res.status(400).json({ error: 'Invalid push endpoint URL' });
    return;
  }

  const existingIdx = pushConfig.subscriptions.findIndex(
    (s) => s.subscription.endpoint === subscription.endpoint
  );
  if (existingIdx >= 0) {
    pushConfig.subscriptions[existingIdx] = { userId: user.id, subscription };
  } else {
    pushConfig.subscriptions.push({ userId: user.id, subscription });
  }
  savePushConfig(pushConfig);
  res.json({ subscribed: true, count: pushConfig.subscriptions.length });
});

app.post('/api/push/unsubscribe', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const endpoint = (req.body as { endpoint?: string })?.endpoint;
  if (typeof endpoint !== 'string') {
    res.status(400).json({ error: 'endpoint required' });
    return;
  }
  pushConfig.subscriptions = pushConfig.subscriptions.filter(
    (s) =>
      !(
        s.subscription.endpoint === endpoint &&
        (s.userId === user.id || !s.userId || user.role === 'host')
      )
  );
  savePushConfig(pushConfig);
  res.json({ subscribed: false });
});

app.post('/api/push/test', requireAuth, async (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const payload = JSON.stringify({
    title: 'Moneybag Alerts Active',
    body: 'Real-time borrowing & payment notifications are enabled on this device.',
    tag: 'moneybag-test-alert',
    data: { url: '/' },
  });

  const userSubs = pushConfig.subscriptions.filter((s) => s.userId === user.id);
  const delivered = await sendWebPushToRecords(
    userSubs.length > 0 ? userSubs : pushConfig.subscriptions,
    payload
  );
  res.json({ delivered });
});

wss.on('connection', (socket) => {
  socket.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString()) as { type?: string; token?: string };
      if (msg.type === 'auth' && typeof msg.token === 'string') {
        const user = verifyToken(msg.token);
        if (user) {
          authenticatedSockets.set(socket, user);
          socket.send(JSON.stringify({ type: 'store:sync', store } satisfies ServerEvent));
        } else {
          socket.close(4001, 'Unauthorized');
        }
      }
    } catch {
      // Ignore malformed messages
    }
  });

  socket.on('close', () => {
    authenticatedSockets.delete(socket);
  });
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(__dirname, 'dist');

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        ws: { server },
      },
      appType: 'custom',
    });
    app.use(vite.middlewares);

    app.use('*', async (req, res, next) => {
      try {
        const url = req.originalUrl;
        const template = fs.readFileSync(
          path.resolve(__dirname, 'index.html'),
          'utf8'
        );
        const html = await vite.transformIndexHtml(url, template);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(html);
      } catch (e) {
        next(e);
      }
    });
  } else if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port =
    process.env.NODE_ENV === 'production'
      ? Number(process.env.PORT) || 3000
      : 3000;
  server.listen(port, '0.0.0.0', () => {
    console.log(`Moneybag server listening on http://0.0.0.0:${port}`);
  });
}

void startServer();
