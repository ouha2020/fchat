// Keep immediate sends and the Edge flush/retry paths at the same urgency
// so Android can deliver user-visible chat notifications during Doze.
export const WEB_PUSH_DELIVERY_OPTIONS = {
  TTL: 60 * 60,
  urgency: "high",
} as const;

// A new recipient or failure log must never extend the original message's life.
const MESSAGE_WINDOW_MS = 60 * 60_000;
const IMMEDIATE_GRACE_MS = 30_000;

export function messageRecoveryWindow(now = Date.now()) {
  return {
    after: new Date(now - MESSAGE_WINDOW_MS).toISOString(),
    pendingBefore: new Date(now - IMMEDIATE_GRACE_MS).toISOString(),
    now: new Date(now).toISOString(),
  };
}

export type MessageDeliveryOptions = typeof WEB_PUSH_DELIVERY_OPTIONS;

// Recheck at dispatch. An earlier recipient in the same batch may have been slow.
export function messageDeliveryOptions(createdAt: string) {
  // The website and database clocks can differ slightly on a fresh send.
  const age = Date.now() - Date.parse(createdAt);
  if (!Number.isFinite(age) || age < -IMMEDIATE_GRACE_MS || age >= MESSAGE_WINDOW_MS) return null;
  return {
    ...WEB_PUSH_DELIVERY_OPTIONS,
    TTL: Math.min(WEB_PUSH_DELIVERY_OPTIONS.TTL, Math.floor((MESSAGE_WINDOW_MS - age) / 1000)),
  };
}

export function nextMessageRetryAt(createdAt: string, delayMs: number) {
  const next = Date.now() + delayMs;
  return next < Date.parse(createdAt) + MESSAGE_WINDOW_MS ? new Date(next).toISOString() : null;
}
