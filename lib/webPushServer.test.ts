import { describe, expect, it } from "vitest";

import { supportedPushURL, toWebPushSubscription, WEB_PUSH_DELIVERY_OPTIONS } from "@/lib/webPushServer";

describe("shared Web Push destination policy", () => {
  it.each([
    "https://fcm.googleapis.com/fcm/send/fixture",
    "https://updates.push.services.mozilla.com/wpush/v2/fixture",
    "https://web.push.apple.com/fixture",
    "https://wns2-notify.notify.windows.com:443/fixture?token=test",
  ])("preserves opaque delivery paths and queries for supported devices %$", endpoint => {
    expect(supportedPushURL(endpoint)).toBe(true);
    const keys = { auth: "fixture", p256dh: "fixture" };
    expect(toWebPushSubscription({ endpoint, ...keys })).toEqual({ endpoint, keys });
  });

  it.each([
    "https://unsupported.example.test/fixture",
    "https://fcm.googleapis.com.example.test/fixture",
    "https://name@web.push.apple.com/fixture",
    "https://web.push.apple.com:8443/fixture",
    "http://updates.push.services.mozilla.com/fixture",
    " https://fcm.googleapis.com/fixture",
  ])("also rejects unsupported stored endpoints at dispatch %$", endpoint => {
    expect(() => toWebPushSubscription({ endpoint, auth: "", p256dh: "" })).toThrow("unsupported_push_endpoint");
  });
});

describe("web push delivery options", () => {
  it("requests timely Android delivery", () => {
    expect(WEB_PUSH_DELIVERY_OPTIONS).toEqual({
      TTL: 60 * 60,
      urgency: "high",
    });
  });
});
