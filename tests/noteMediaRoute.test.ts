import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/notes/media/route";

const mocks = vi.hoisted(() => ({
  validate: vi.fn(), from: vi.fn(), upload: vi.fn(), download: vi.fn(), resolve: vi.fn(),
}));
vi.mock("@/lib/memberAuthServer", () => ({ validateMemberCredentials: mocks.validate }));
vi.mock("@/lib/supabaseAdmin", () => ({
  getSupabaseAdmin: () => ({ storage: { from: mocks.from }, rpc: mocks.resolve }),
}));

const url = "http://localhost:3101/api/notes/media";
const memberId = crypto.randomUUID();
const memberToken = "a".repeat(48);
const familyId = crypto.randomUUID();
const noteId = crypto.randomUUID();
const file = crypto.randomUUID()+".webm";
const prefix = familyId+"/"+memberId+"/";
async function upload(type: string, header: number[]) {
  const body = new FormData();
  body.set("memberId", memberId);
  body.set("memberToken", memberToken);
  body.set("file", new Blob([new Uint8Array(header)], { type }), "recording");
  const request = new Request(url, { method: "POST", body });
  request.headers.set("content-length", String((await request.clone().arrayBuffer()).byteLength));
  return POST(request);
}
function read() {
  return POST(new Request(url, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ memberId, memberToken, noteId, file }) }));
}
describe("note attachments", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.validate.mockResolvedValue({ member_id:memberId, family_id:familyId });
    mocks.from.mockReturnValue({ upload:mocks.upload, download:mocks.download });
    mocks.upload.mockResolvedValue({ error:null });
  });
  it.each([
    ["image/png",[137,80,78,71,13,10,26,10],"png"],
    ["audio/webm;codecs=opus",[26,69,223,163],"webm"],
    ["audio/mp4",[0,0,0,24,102,116,121,112],"m4a"],
  ] as const)("writes %s into the authenticated member folder", async (type, bytes, ext) => {
    const result = await upload(type, [...bytes]);
    expect(result.status).toBe(200);
    const {file:name} = await result.json();
    expect(name.endsWith("."+ext)).toBe(true);
    expect(mocks.validate).toHaveBeenCalledWith(memberId,memberToken);
    expect(mocks.from).toHaveBeenCalledWith("note-media");
    expect(mocks.upload).toHaveBeenCalledWith(prefix+name,expect.any(Blob),
      {contentType:type.split(";")[0],upsert:false});
  });
  it("rejects a mismatched file or expired membership before writing",async()=>{
    expect((await upload("image/png",[26,69,223,163])).status).toBe(400);
    mocks.validate.mockResolvedValue(null);
    expect((await upload("audio/webm",[26,69,223,163])).status).toBe(401);
    expect(mocks.upload).not.toHaveBeenCalled();
  });
  it("resolves every read against the current note, even after a successful download", async () => {
    mocks.resolve.mockResolvedValueOnce({data:prefix+file}).mockResolvedValueOnce({data:null});
    mocks.download.mockResolvedValue({data:new Blob(["sample"])});
    const res = await read();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(await res.text()).toBe("sample");
    expect((await read()).status).toBe(404);
    expect(mocks.resolve).toHaveBeenCalledTimes(2);
    expect(mocks.resolve).toHaveBeenLastCalledWith("resolve_note_media", {
      p_member_id:memberId,p_member_token:memberToken,p_note_id:noteId,p_file:file,
    });
    expect(mocks.download).toHaveBeenCalledTimes(1);
  });
});
