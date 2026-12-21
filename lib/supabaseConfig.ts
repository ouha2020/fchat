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
