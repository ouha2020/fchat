import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/notes/notify/route";
import { flushNotePush } from "@/lib/notes/pushServer";

const noteId = "10000000-0000-4000-8000-100000000001";
const delivery = { member_id:"reader", family_id:"family", note_id:noteId, claimed_at:"2026-12-23T11:55:00Z" };
const mock = vi.hoisted(() => ({
  auth: vi.fn(), rpc: vi.fn(), send: vi.fn(), from: vi.fn(), update: vi.fn(),
}));
vi.mock("@/lib/memberAuthServer", () => ({ validateMemberCredentials: mock.auth }));
vi.mock("@/lib/supabaseAdmin", () => ({ getSupabaseAdmin: () => mock }));
vi.mock("@/lib/webPushServer", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/webPushServer")>(),
  getWebPush: () => ({ sendNotification: mock.send }),
}));

function prepare({ present = false, active = true } = {}) {
  mock.from.mockImplementation((name: string) => {
    const query = {
      select: () => query, match: () => query, is: () => query, eq: () => query,
      gt: () => query, limit: () => query, maybeSingle: () => query,
      update: (data: object) => { mock.update(name,data); return query; },
      data: name==="user_presence" ? (present ? [{}] : []) : name==="note_completions" ?
        (active ? delivery : null) : [{id:"sub",endpoint:"https://fcm.googleapis.com/example",p256dh:"synthetic",auth:"synthetic"}],
    };
    return query;
  });
}
function request(origin = "https://example.test") {
  return new Request("https://example.test/api/notes/notify",{
    method:"POST",headers:{origin,"content-type":"application/json"},
    body:JSON.stringify({noteId,memberId:"actor",memberToken:"synthetic",title:"private",targets:["arbitrary"]}),
  });
}

describe("completion Web Push", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mock.auth.mockResolvedValue({ member_id:"actor" });
    mock.rpc.mockResolvedValue({data:[delivery]});
    prepare();
  });
  it("never claims a delivery on invalid origin or credentials", async () => {
    expect((await POST(request("https://other.invalid"))).status).toBe(403);
    mock.auth.mockResolvedValue(null);
    expect((await POST(request())).status).toBe(401);
    expect(mock.rpc).not.toHaveBeenCalled();
  });
  it("uses server evidence, never caller-supplied text or recipients", async () => {
    expect((await POST(request())).ok).toBe(true);
    expect(mock.rpc).toHaveBeenCalledWith("claim_note_push",{p_note_id:noteId,p_actor_id:"actor"});
    expect(mock.send).toHaveBeenCalledOnce();
    expect(mock.send.mock.calls[0][1]).not.toMatch(/private|synthetic|arbitrary/);
    expect(mock.update).toHaveBeenCalledWith("note_completions",{pushed_at:expect.any(String)});
  });
  it("skips foreground, revoked and already claimed notifications", async () => {
    prepare({present:true}); await flushNotePush();
    prepare({active:false}); await flushNotePush();
    mock.rpc.mockResolvedValue({data:[]}); await flushNotePush();
    expect(mock.send).not.toHaveBeenCalled();
  });
  it.each([404,410])("disables a gone endpoint (%i)", async statusCode => {
    mock.send.mockRejectedValue({statusCode});
    await flushNotePush();
    expect(mock.update).toHaveBeenCalledWith("push_subscriptions",expect.objectContaining({enabled:false,disabled_reason:"gone"}));
  });
  it("does not acknowledge a transient failure", async () => {
    mock.send.mockRejectedValue({statusCode:503});
    await flushNotePush();
    expect(mock.update).not.toHaveBeenCalled();
  });
});
