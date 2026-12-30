import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as avatar } from "@/app/api/upload/avatar/route";
import { POST as image } from "@/app/api/upload/image/route";
import { POST as audio } from "@/app/api/upload/audio/route";
import { MAX_UPLOAD_BYTES } from "@/lib/validation";

const mocks = vi.hoisted(() => ({ validate: vi.fn(), upload: vi.fn(), from: vi.fn() }));
vi.mock("@/lib/memberAuthServer", () => ({ validateMemberCredentials: mocks.validate }));
vi.mock("@/lib/supabaseAdmin", () => ({ getSupabaseAdmin: () => ({ storage: { from: mocks.from } }) }));

const memberId = crypto.randomUUID();
const familyId = crypto.randomUUID();
const png = [137,80,78,71,13,10,26,10];
const webm = [26,69,223,163];
async function upload(type: string, bytes: number[]) {
  const form = new FormData();
  form.set("memberId", memberId);
  form.set("memberToken", "a".repeat(48));
  form.set("file", new Blob([new Uint8Array(bytes)], { type }), "synthetic");
  const request = new Request("https://fixture.invalid/upload", { method: "POST", body: form });
  request.headers.set("content-length", String((await request.clone().arrayBuffer()).byteLength));
  return request;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.validate.mockResolvedValue({ member_id: memberId, family_id: familyId });
  mocks.from.mockReturnValue({ upload: mocks.upload });
  mocks.upload.mockResolvedValue({ error: null });
});

describe("private media uploads", () => {
  it.each([
    [avatar, "image/png", png, "png"],
    [image, "image/jpeg", [255,216,255,224], "jpg"],
    [image, "image/webp", [82,73,70,70,12,0,0,0,87,69,66,80], "webp"],
    [audio, "audio/webm;codecs=opus", webm, "webm"],
    [audio, "audio/mp4", [0,0,0,24,102,116,121,112], "m4a"],
    [audio, "audio/ogg", [79,103,103,83], "ogg"],
  ] as const)("stores validated %s %s in the member's family", async (handler, mime, bytes, ext) => {
    const result = await handler(await upload(mime, [...bytes]));
    expect(result.status).toBe(200);
    const { ref, url } = await result.json();
    expect(ref).toBe(url);
    expect(ref).toContain(handler === avatar ? "avatars/" + familyId + "/" + memberId : "family/" + familyId);
    expect(ref.endsWith("." + ext)).toBe(true);
    const [path, file, options] = mocks.upload.mock.calls[0];
    expect(file.type).toBe(mime.split(";")[0]);
    expect(options).toEqual({ contentType: file.type, upsert: false });
    expect(ref).toBe("storage://" + (handler === audio ? "chat-audios" : "chat-images") + "/" + path);
  });

  it.each([image, avatar, audio])("rejects mismatches and invalid body sizes before writing %$", async handler => {
    const mime = handler === audio ? "audio/webm" : "image/png";
    const valid = handler === audio ? webm : png;
    expect((await handler(await upload(mime, handler === audio ? png : webm))).status).toBe(400);
    for (const length of [null, "0", "1", "broken", String(MAX_UPLOAD_BYTES + 8193)]) {
      const req = await upload(mime, valid);
      if (length === null) req.headers.delete("content-length");
      else req.headers.set("content-length", length);
      expect((await handler(req)).status).toBe(413);
    }
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it("requires valid membership for a supported format", async () => {
    mocks.validate.mockResolvedValueOnce(null);
    expect((await avatar(await upload("image/png", png))).status).toBe(401);
    expect(mocks.upload).not.toHaveBeenCalled();
  });
});
