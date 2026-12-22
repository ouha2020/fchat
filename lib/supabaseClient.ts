"use client";

import { PostgrestClient } from "@supabase/postgrest-js";
import { memberEndpoint } from "./supabaseConfig";
export { isSupabaseConfigured } from "./supabaseConfig";

let cached: PostgrestClient | null = null;

// Anonymous member RPCs only. Use the same PostgREST implementation as
// supabase-js without initializing Auth, Storage or Realtime during validation.
export function getSupabase(): Pick<PostgrestClient, "rpc"> {
  if (cached) return cached;
  const { endpoint, key } = memberEndpoint("rest");
  cached = new PostgrestClient(endpoint, {
    schema: "public",
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  });
  return cached;
}
