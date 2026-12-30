// Shared by Next.js and Deno. Validate the original string as well as the
// parsed host so the transport never receives an ambiguous authority.
const provider = /^(?:fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|(?:[a-z0-9-]+\.)?push\.apple\.com|(?:[a-z0-9-]+\.)?notify\.windows\.com)$/;

/** @param {unknown} value @returns {value is string} */
export function supportedPushURL(value) {
  if (typeof value !== "string" || value.length > 2048 || /[\s\\#]/.test(value)) return false;
  const authority = /^https:\/\/([a-z0-9.-]+)(?::443)?(?:\/|\?|$)/i.exec(value);
  if (!authority) return false;
  try {
    const url = new URL(value);
    return url.hostname === authority[1].toLowerCase() && provider.test(url.hostname);
  } catch {
    return false;
  }
}

/** @param {{ endpoint: string, p256dh: string, auth: string }} sub */
export function toWebPushSubscription(sub) {
  // Stored subscriptions predate the registration check. Fail closed even
  // if a caller forgets to filter an unsupported device before dispatch.
  if (!supportedPushURL(sub.endpoint)) throw new Error("unsupported_push_endpoint");
  return { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } };
}
