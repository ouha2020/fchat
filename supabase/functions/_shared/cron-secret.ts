import { timingSafeEqual } from "node:crypto";

const encoder = new TextEncoder();

// Compare bytes consistently in Next.js and the Supabase Deno runtime.
export function matchesCronSecret(candidate: string | null, expected: string): boolean {
  if (!candidate || !expected) return false;
  const value = encoder.encode(candidate);
  const secret = encoder.encode(expected);
  return value.byteLength === secret.byteLength && timingSafeEqual(value, secret);
}
