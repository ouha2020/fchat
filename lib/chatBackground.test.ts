import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CHAT_BACKGROUND_CHANGED, getChatBackground, resetChatBackground, setChatBackground } from "./chatBackground";

const shared = "storage://chat-images/family/fixture/shared.png";
const privateRef = "storage://chat-images/family/fixture/private.png";

describe("local wallpaper preferences", () => {
  const store = new Map<string, string>();
  const dispatchEvent = vi.fn();

  beforeEach(() => {
    store.clear();
    dispatchEvent.mockClear();
    vi.stubGlobal("window", { dispatchEvent, localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
    } });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("keeps private selections local to one member and never overwrites a shared legacy value", () => {
    store.set("family-chat:background:one", shared);
    expect(setChatBackground("one", privateRef, "photo", "alice")).toBe(true);
    expect(getChatBackground("one", "alice")).toEqual({ mediaRef: privateRef, messageId: "photo" });
    expect(getChatBackground("one", "bob")).toEqual({ mediaRef: shared, messageId: null, legacy: true });
    expect(getChatBackground("two", "alice")).toBeNull();
    expect(resetChatBackground("one", "alice")).toBe(true);
    expect(getChatBackground("one", "alice")).toBeNull();
    expect(store.get("family-chat:background:one")).toBe(shared);
    expect(dispatchEvent).toHaveBeenCalledTimes(2);
    expect(dispatchEvent.mock.calls[0][0]).toMatchObject({ type: CHAT_BACKGROUND_CHANGED, detail: { familyId: "one" } });
  });

  it("does not use legacy media after a malformed member value or accept unsafe references", () => {
    store.set("family-chat:background:one", shared);
    store.set("family-chat:background:one:alice", "{");
    expect(getChatBackground("one", "alice")).toBeNull();
    expect(setChatBackground("one", "javascript:void(0)", null, "alice")).toBe(false);
    expect(dispatchEvent).not.toHaveBeenCalled();
  });

  it("reports unavailable browser storage without showing a success event", () => {
    Object.defineProperty(window, "localStorage", { get() { throw new Error("blocked"); } });
    expect(getChatBackground("one", "alice")).toBeNull();
    expect(resetChatBackground("one", "alice")).toBe(false);
    expect(setChatBackground("one", privateRef, "photo", "alice")).toBe(false);
    expect(dispatchEvent).not.toHaveBeenCalled();
  });
});
