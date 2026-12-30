import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ validate: vi.fn(), from: vi.fn(), sign: vi.fn() }));
vi.mock("@/lib/memberAuthServer", () => ({ validateMemberCredentials: mocks.validate }));
vi.mock("@/lib/supabaseAdmin", () => ({ getSupabaseAdmin: () => ({ from: mocks.from,
  storage: { from: () => ({ createSignedUrl: mocks.sign }) } }) }));
import { POST } from "@/app/api/media/sign/route";

const family = "10000000-0000-4000-8000-000000000001";
const a = "20000000-0000-4000-8000-000000000001";
const b = "20000000-0000-4000-8000-000000000002";
const c = "20000000-0000-4000-8000-000000000003";
const messageId = "40000000-0000-4000-8000-000000000001";
const eventId = "50000000-0000-4000-8000-000000000001";
const ref = `storage://chat-images/family/${family}/fixture.png`;
const audioRef = `storage://chat-audios/family/${family}/fixture.webm`;
type Row = Record<string, unknown>;
let rows: Record<string, Row[]>;

// The real route builds the constraints; the fixture applies them like a database query.
function query(table: string) {
  let found = rows[table] ?? [];
  const result = () => ({ data: found, error: null });
  const builder = {
    select: (_columns: string) => builder,
    eq: (key: string, value: unknown) => { found = found.filter((row) => row[key] === value); return builder; },
    is: (key: string, value: null) => { found = found.filter((row) => row[key] === value); return builder; },
    in: (key: string, values: unknown[]) => { found = found.filter((row) => values.includes(row[key])); return builder; },
    limit: (limit: number) => { found = found.slice(0, limit); return builder; },
    maybeSingle: async () => ({ data: found[0] ?? null, error: null }),
    then: (resolve: (value: ReturnType<typeof result>) => unknown) => Promise.resolve(result()).then(resolve),
  };
  return builder;
}
async function request(memberId = a, input: Row = { ref, messageId }) {
  mocks.validate.mockResolvedValue({ member_id: memberId, family_id: family, is_admin: memberId === c });
  return POST(new Request("http://localhost:3101/api/media/sign", { method: "POST",
    headers: { "content-type": "application/json", origin: "http://localhost:3101" },
    body: JSON.stringify({ memberId, memberToken: "a".repeat(48), ...input }) }));
}

describe("media signing server authorization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.from.mockImplementation(query);
    mocks.sign.mockResolvedValue({ data: { signedUrl: "https://media.test/fixture" }, error: null });
    rows = {
      message_recipients: [a, b].map((member_id) => ({ family_id: family, member_id, message_id: messageId })),
      messages: [{ id: messageId, family_id: family, image_url: ref, audio_url: null, deleted_at: null }],
      family_context_event_recipients: [a, b].map((member_id) => ({ family_id: family, member_id, event_id: eventId })),
      family_context_events: [{ id: eventId, family_id: family, audio_url: audioRef }], album_items: [],
    };
  });

  it.each([a, b])("allows a whisper participant %s to sign the matching media", async (memberId) => {
    const response = await request(memberId);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(mocks.sign).toHaveBeenCalledWith(`family/${family}/fixture.png`, 300);
  });
  it.each([ref, audioRef])("stops issuing message URLs after recall for %s", async media => {
    const message = rows.messages[0];
    message.image_url = media === ref ? media : null;
    message.audio_url = media === audioRef ? media : null;
    expect((await request(b, { ref: media, messageId })).status).toBe(200);
    message.deleted_at = "2026-12-30T10:00:00Z";
    mocks.sign.mockClear();
    for (const member of [a, b]) {
      expect((await request(member, { ref: media, messageId })).status).toBe(403);
    }
    expect(mocks.sign).not.toHaveBeenCalled();
  });

  it("isolates a recalled message in a batch even when the album separately authorizes the photo", async () => {
    rows.messages[0].deleted_at = "2026-12-30T10:00:00Z";
    rows.album_items.push({ family_id: family, image_ref: ref });
    const response = await request(b, { items: [{ ref, messageId }, { ref }] });
    expect((await response.json()).results).toEqual([{ url: null }, { url: "https://media.test/fixture" }]);
    expect(mocks.sign).toHaveBeenCalledOnce();
  });

  it("accepts only image-bucket avatars, including in mixed batches", async () => {
    const photo = `storage://chat-images/avatars/${family}/${a}/photo.png`;
    const other = photo.replace("chat-images", "chat-audios");
    expect((await request(b, { ref: photo })).status).toBe(200);
    mocks.sign.mockClear();
    expect((await request(b, { ref: other })).status).toBe(400);
    expect(mocks.sign).not.toHaveBeenCalled();
    const response = await request(b, { items: [{ ref: photo }, { ref: other }] });
    expect((await response.json()).results).toEqual([{ url: "https://media.test/fixture" }, { url: null }]);
    expect(mocks.sign).toHaveBeenCalledOnce();
  });

  it("denies an ordinary family member absent from the recipient list", async () => {
    rows.message_recipients = [];
    expect((await request(b)).status).toBe(403);
    expect(mocks.sign).not.toHaveBeenCalled();
  });
  it("denies a nonparticipant administrator without calling storage signing", async () => {
    expect((await request(c)).status).toBe(403); expect(mocks.sign).not.toHaveBeenCalled();
  });
  it("denies a same-family ref without a message recipient or album authorization", async () => {
    expect((await request(c, { ref })).status).toBe(403); expect(mocks.sign).not.toHaveBeenCalled();
  });
  it("denies a different reference even for a recipient", async () => {
    expect((await request(a, { ref: ref.replace("fixture.png", "other.png"), messageId })).status).toBe(403);
    expect(mocks.sign).not.toHaveBeenCalled();
  });
  it("checks a schedule record recipient before signing private audio", async () => {
    expect((await request(b, { ref: audioRef, contextEventId: eventId })).status).toBe(200);
    mocks.sign.mockClear();
    expect((await request(c, { ref: audioRef, contextEventId: eventId })).status).toBe(403);
    expect(mocks.sign).not.toHaveBeenCalled();
  });
  it("rejects removed or invalid members before querying any media", async () => {
    mocks.validate.mockResolvedValue(null);
    const response = await POST(new Request("http://localhost:3101/api/media/sign", { method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ memberId: c, memberToken: "a".repeat(48), ref, messageId }) }));
    expect(response.status).toBe(401); expect(mocks.from).not.toHaveBeenCalled(); expect(mocks.sign).not.toHaveBeenCalled();
  });
  it("rejects rows from a different family and hides storage errors", async () => {
    rows.message_recipients[0].family_id = "10000000-0000-4000-8000-000000000002";
    expect((await request(a)).status).toBe(403); expect(mocks.sign).not.toHaveBeenCalled();
    mocks.sign.mockResolvedValue({ data: null, error: new Error("private-storage-detail") });
    const response = await request(b);
    expect(response.status).toBe(500); expect(await response.json()).toEqual({ error: "media_sign_failed" });
  });

  it("batches valid album items with one credential check and one album lookup", async () => {
    const ref1 = `storage://chat-images/family/${family}/album-1.png`;
    const ref2 = `storage://chat-images/family/${family}/album-2.png`;
    rows.album_items = [
      { id: "1", family_id: family, image_ref: ref1 },
      { id: "2", family_id: family, image_ref: ref2 },
    ];
    mocks.sign
      .mockResolvedValueOnce({ data: { signedUrl: "https://media.test/1" }, error: null })
      .mockResolvedValueOnce({ data: { signedUrl: "https://media.test/2" }, error: null });
    const response = await request(a, { items: [{ ref: ref1 }, { ref: ref2 }] });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(await response.json()).toEqual({
      results: [{ url: "https://media.test/1" }, { url: "https://media.test/2" }],
      expiresIn: 300,
    });
    expect(mocks.validate).toHaveBeenCalledTimes(1);
    expect(mocks.from).toHaveBeenCalledTimes(1);
    expect(mocks.sign).toHaveBeenCalledTimes(2);
  });

  it("denies unauthorized whisper media inside a mixed batch without signing it", async () => {
    const albumRef = `storage://chat-images/family/${family}/album-ok.png`;
    rows.album_items = [{ id: "1", family_id: family, image_ref: albumRef }];
    mocks.sign.mockResolvedValueOnce({ data: { signedUrl: "https://media.test/album-ok" }, error: null });
    const response = await request(c, {
      items: [{ ref: albumRef }, { ref, messageId }],
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      results: [{ url: "https://media.test/album-ok" }, { url: null }],
      expiresIn: 300,
    });
    expect(mocks.sign).toHaveBeenCalledTimes(1);
    expect(mocks.sign).toHaveBeenCalledWith(`family/${family}/album-ok.png`, 300);
  });

  it("authorizes a mixed batch in five reads without sharing permissions across rows", async () => {
    const publicImages = Array.from({ length: 8 }, (_, index) => {
      const id = messageId.slice(0, -2) + String(index + 10);
      const image = ref.replace("fixture", "photo-" + index);
      rows.message_recipients.push({ family_id: family, member_id: a, message_id: id });
      rows.messages.push({ family_id: family, id, image_url: image, deleted_at: null });
      return { messageId: id, ref: image };
    });
    // The original message is a whisper to b only. Even a valid album
    // reference or a different authorized message ID must not unlock it.
    rows.message_recipients = rows.message_recipients.filter(row => row.message_id !== messageId || row.member_id === b);
    const album = ref.replace("fixture", "album");
    rows.album_items.push({ family_id: family, image_ref: album });
    const response = await request(a, { items: [
      ...publicImages, { messageId, ref }, { contextEventId: eventId, ref: audioRef }, { ref: album },
      { messageId: publicImages[0].messageId, ref: publicImages[1].ref },
      { messageId, ref: album }, { contextEventId: eventId, ref: album },
    ] });
    expect(response.status).toBe(200);
    const ok = { url: "https://media.test/fixture" };
    const denied = { url: null };
    expect((await response.json()).results).toEqual([
      ...publicImages.map(() => ok), denied, ok, ok, denied, denied, denied,
    ]);
    expect(mocks.validate).toHaveBeenCalledTimes(1);
    expect(mocks.from.mock.calls.map(([name]) => name).sort()).toEqual([
      "album_items", "family_context_event_recipients", "family_context_events", "message_recipients", "messages",
    ]);
    expect(mocks.sign.mock.calls.map(([path]) => path)).toEqual([
      ...publicImages.map((_, i) => "family/" + family + "/photo-" + i + ".png"),
      "family/" + family + "/fixture.webm", "family/" + family + "/album.png",
    ]);
  });

  it("never signs cross-family rows or a context event missing its recipient", async () => {
    rows.messages[0].family_id = b;
    rows.family_context_event_recipients[0].member_id = b;
    const response = await request(a, { items: [{ messageId, ref }, { contextEventId: eventId, ref: audioRef }] });
    expect((await response.json()).results).toEqual([{ url: null }, { url: null }]);
    expect(mocks.sign).not.toHaveBeenCalled();
  });

  it("rejects invalid members on batch signing before querying any table", async () => {
    mocks.validate.mockResolvedValue(null);
    const response = await POST(new Request("http://localhost:3101/api/media/sign", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost:3101" },
      body: JSON.stringify({ memberId: c, memberToken: "a".repeat(48), items: [{ ref }] }),
    }));
    expect(response.status).toBe(401);
    expect(mocks.from).not.toHaveBeenCalled();
    expect(mocks.sign).not.toHaveBeenCalled();
  });
});
