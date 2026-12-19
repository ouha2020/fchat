// Keep immediate sends and the Edge flush/retry paths at the same urgency
// so Android can deliver user-visible chat notifications during Doze.
export const WEB_PUSH_DELIVERY_OPTIONS = {
  TTL: 60 * 60,
  urgency: "high",
} as const;
