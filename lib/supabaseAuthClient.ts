"use client";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let cached: SupabaseClient | null = null;

function config(): [string, string] {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) {
    throw new Error("supabase_not_configured");
  }
  return [url, key];
}

// Keep the implicit recovery callback out of persistent sign-in storage.
// Each visit starts with an empty session, even on a shared family device.
export function createRecoveryAuth() {
  return createClient(...config(), {
    auth: {
      storageKey: "family-chat:recovery",
      persistSession: false,
      autoRefreshToken: false,
      flowType: "implicit",
      detectSessionInUrl: (url, params) => {
        if (url.pathname !== "/reset-password") return false;
        const fragment = new URLSearchParams(url.hash.slice(1));
        // The SDK has copied the callback. Replace this history entry before
        // its user lookup, including on slow networks and invalid links.
        if (url.hash || url.search) {
          window.history.replaceState(window.history.state, "", url.pathname);
        }
        return params.type === "recovery" && fragment.get("type") === "recovery"
          && !!params.access_token && params.access_token === fragment.get("access_token")
          && !!params.refresh_token && params.refresh_token === fragment.get("refresh_token");
      },
    },
  }).auth;
}

export function getSupabaseAuth(): SupabaseClient {
  if (cached) return cached;

  cached = createClient(...config(), {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: typeof window !== "undefined" && window.location.pathname !== "/reset-password",
      storageKey: "family-chat:auth",
    },
  });

  return cached;
}
