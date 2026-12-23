"use client";

export function vibrate(pattern: number | number[]): void {
  if (typeof navigator === "undefined") return;
  const v = (navigator as { vibrate?: (p: VibratePattern) => boolean })
    .vibrate;
  if (!v) return;
  try {
    v.call(navigator, pattern);
  } catch {
    // ignore
  }
}
