import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/notes/notify/route";
import { POST as flushPending } from "@/app/api/push/flush-pending/route";
import { flushNotePush } from "@/lib/notes/pushServer";

const noteId = "10000000-0000-4000-8000-100000000001";
const delivery = { member_id:"reader", family_id:"family", note_id:noteId, claimed_at:"2026-12-23T11:55:00Z" };
const mock = vi.hoisted(() => ({
  auth: vi.fn(), rpc: vi.fn(), send: vi.fn(), from: vi.fn(), update: vi.fn(), messages: vi.fn(),
}));
vi.mock("@/lib/pushMessageServer", () => ({ flushPendingPushNotifications: mock.messages }));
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
    expect((await POST(request())).status).toBe(202);
    expect(mock.update).not.toHaveBeenCalled();
  });
  it("distinguishes an invalid request from a failed claim without exposing details", async () => {
    const invalid = new Request(request().url, { method:"POST", body:"{}",
      headers:{origin:"https://example.test","content-type":"application/json"} });
    expect((await POST(invalid)).status).toBe(400);
    expect(mock.rpc).not.toHaveBeenCalled();
    mock.rpc.mockResolvedValue({error:{message:"internal detail"}});
    const response = await POST(request());
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ok:false});
    expect(mock.send).not.toHaveBeenCalled();
  });

  describe("authenticated scheduled flush", () => {
    const flush = () => flushPending(new Request("https://example.test/api/push/flush-pending", {
      method:"POST", headers:{origin:"https://example.test",authorization:"Bearer test-flush"},
    }));
    beforeEach(() => {
      vi.stubEnv("PUSH_FLUSH_SECRET","test-flush");
      mock.messages.mockResolvedValue({ok:true,scanned:3,sent:2});
    });
    afterEach(() => { vi.unstubAllEnvs(); });
    it("reports a failed claim even when regular pushes succeeded", async () => {
      mock.rpc.mockResolvedValue({error:{message:"internal detail"}});
      const response = await flush();
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ok:false,scanned:3,sent:2,
        notes:{ok:false,error:"note_delivery_unavailable"}});
    });
    it("counts a provider failure as a retry without marking it sent", async () => {
      mock.send.mockRejectedValue({statusCode:503});
      const response = await flush();
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ok:false,scanned:3,sent:2,
        notes:{ok:false,claimed:1,sent:0,skipped:0,retry:1}});
      expect(mock.update).not.toHaveBeenCalled();
    });
    it("still attempts notes when normal push processing throws", async () => {
      mock.messages.mockRejectedValue(new Error("internal detail"));
      const response = await flush();
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ok:false,error:"push_flush_failed",
        notes:{ok:true,claimed:1,sent:1,skipped:0,retry:0}});
    });
    it("reports an intentional foreground skip separately", async () => {
      prepare({present:true});
      const response = await flush();
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ok:true,scanned:3,sent:2,
        notes:{ok:true,claimed:1,sent:0,skipped:1,retry:0}});
      expect(mock.send).not.toHaveBeenCalled();
    });
  });
});
