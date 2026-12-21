"use client";

import { createClient, SupabaseClient } from "@supabase/supabase-js";

import { readKey } from "./supabaseConfig";
export { isSupabaseConfigured } from "./supabaseConfig";

let cached: SupabaseClient | null = null;

export function getSupabase(): SupabaseClient {
  if (cached) return cached;

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = readKey();

  if (!url || !key) {
    throw new Error(
      "Supabase 环境变量未配置。请在 .env.local 设置 NEXT_PUBLIC_SUPABASE_URL 和 NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY（或 NEXT_PUBLIC_SUPABASE_ANON_KEY）。",
    );
  }

  cached = createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
    realtime: {
      params: { eventsPerSecond: 5 },
    },
  });

  return cached;
}
