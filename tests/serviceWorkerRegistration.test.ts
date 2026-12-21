import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import manifest from "@/app/manifest";
import { registerAfterLoad, registerAppWorker } from "@/lib/serviceWorkerRegistration";

afterEach(() => { vi.unstubAllGlobals(); });

it("declares each shipped PNG at its actual resolution", () => {
  for (const icon of manifest().icons!) {
    const dir = icon.src.startsWith("/icon-") ? "public" : "app";
    const png = readFileSync(dir + icon.src);
    expect(icon.sizes).toBe(png.readUInt32BE(16) + "x" + png.readUInt32BE(20));
  }
});

it("registers once after load, unregisters pending listeners on unmount and shares push opt-in", async () => {
  const target = new EventTarget();
  const register = vi.fn().mockResolvedValue({});
  vi.stubGlobal("window", target);
  vi.stubGlobal("document", { readyState: "interactive" });
  vi.stubGlobal("navigator", { serviceWorker: { register } });
  registerAfterLoad()?.();
  target.dispatchEvent(new Event("load"));
  expect(register).not.toHaveBeenCalled();
  registerAfterLoad();
  target.dispatchEvent(new Event("load"));
  target.dispatchEvent(new Event("load"));
  await registerAppWorker();
  expect(register).toHaveBeenCalledExactlyOnceWith("/sw.js", { updateViaCache: "none" });
});

it("handles late mount and retries a failed registration without navigating", async () => {
  const register = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue({});
  vi.stubGlobal("document", { readyState: "complete" });
  vi.stubGlobal("navigator", { serviceWorker: { register } });
  registerAfterLoad();
  await expect(registerAppWorker()).rejects.toThrow("offline");
  await registerAppWorker();
  expect(register).toHaveBeenCalledTimes(2);
});
