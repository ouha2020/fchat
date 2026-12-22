// Keep the public configuration check independent of the Supabase SDK.
export function readKey(): string | undefined {
  // Supabase 新命名（sb_publishable_*）优先，兼容旧的 anon key。
  return (
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  );
}

export function isSupabaseConfigured(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && readKey());
}

export function memberEndpoint(service: "rest" | "realtime") {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key = readKey();
  if (!base || !key) {
    throw new Error(
      "Supabase 环境变量未配置。请在 .env.local 设置 NEXT_PUBLIC_SUPABASE_URL 和 NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY（或 NEXT_PUBLIC_SUPABASE_ANON_KEY）。",
    );
  }

  if (!/^https?:\/\//i.test(base)) throw new Error("Invalid Supabase URL");
  const url = new URL(service + "/v1", base.endsWith("/") ? base : base + "/");
  if (service === "realtime") url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return { endpoint: url.href, key };
}
