// Type-only bridge for shared Edge modules imported by the Next.js server.
declare module "npm:@supabase/supabase-js@2" {
  export type { SupabaseClient } from "@supabase/supabase-js";
}
