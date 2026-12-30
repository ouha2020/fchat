import { getPublicOperator } from "@/lib/publicOperator";
import { readKey } from "@/lib/supabaseConfig";

async function readRegistration(): Promise<"closed" | "open" | "unknown"> {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ?? "";
  const key = readKey();
  // Only check the configured hosted project. No admin key, user session,
  // forwarding to other hosts, or signup attempts.
  if (!key || !/^https:\/\/[a-z0-9]+\.supabase\.co\/?$/.test(base)) return "unknown";
  try {
    const result = await fetch(new URL("/auth/v1/settings", base), {
      headers: { apikey: key },
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(2500),
    });
    if (!result.ok) return "unknown";
    const settings = await result.json();
    if (typeof settings?.disable_signup !== "boolean") return "unknown";
    return settings.disable_signup ? "closed" : "open";
  } catch {
    return "unknown";
  }
}

export async function readLaunchReadiness() {
  const operator = getPublicOperator();
  return {
    signup: await readRegistration(),
    operatorConfigured: Boolean(operator.name && operator.address && operator.email),
    codeEmailConfigured: Boolean(process.env.RESEND_API_KEY?.trim() && process.env.EMAIL_FROM?.trim()),
  };
}
