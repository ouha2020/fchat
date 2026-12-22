"use client";

import { RealtimeClient } from "@supabase/realtime-js";
import { memberEndpoint } from "./supabaseConfig";

let client: RealtimeClient | undefined;

// All member subscriptions share the anonymous socket. Account access tokens
// belong exclusively to supabaseAuthClient, even after a reconnect.
export function getMemberRealtime(): Pick<RealtimeClient, "channel" | "removeChannel"> {
  if (client) return client;
  const { endpoint, key } = memberEndpoint("realtime");
  client = new RealtimeClient(endpoint, {
    params: { apikey: key, eventsPerSecond: 5 },
    accessToken: async () => key,
  });
  return client;
}
