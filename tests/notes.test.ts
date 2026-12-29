import { describe, expect, it } from "vitest";
import { noteCommand } from "@/lib/notes/commands";
import { isNoteRequest, noteExamples } from "@/lib/notes/intent";
import { templates } from "@/lib/notes/templates";
import { confirmedTickStamp, sameTickTarget, noteUnreadCount, completionActivity, fromTemplate, newDraft, newRow, savePayload, type Note } from "@/lib/notes/model";
import { notePayload, supportedPushURL } from "@/lib/notes/pushServer";
import type { FamilyMember } from "@/types/member";

const member = { id: "child", nickname: "小满", status: "active" } as FamilyMember;
const run = (text: string, notes: Note[] = []) => noteCommand(text,"zh","me",[member],notes);

describe("notes", () => {
  it("rebases a tick only on the same unchanged item of the same visible occurrence", () => {
    const row = newRow("牛奶");
    const other = newRow("面包");
    const note: Note = {
      ...newDraft("list"), id: "today", day: "2026-12-27", zone: "UTC", revision: 1,
      author_id: "me", archived: false, items: [row, other], completed_at: null, updated_at: "2026-12-27T08:00:00Z",
    };
    const next = { ...note, revision: 2, items: [{ ...other, by: "sibling" }, row] };
    expect(sameTickTarget(note, next, row)).toBe(true);
    for (const current of [undefined, { ...next, archived: true }, { ...next, id: "tomorrow" },
      { ...next, day: "2026-12-28" }, { ...next, items: [other] }, { ...next, items: [{ ...row, text: "豆浆" }] },
      { ...next, items: [{ ...row, by: "sibling" }] }, { ...next, items: [{ ...row, at: note.updated_at }] }]) {
      expect(sameTickTarget(note, current, row)).toBe(false);
    }
    expect(noteUnreadCount({ topic: "", notes: [note], shares: {}, inbox: [], unread_count: 34 })).toBe(34);
  });

  it("binds an undo to my just-confirmed check only when another check on that item is impossible", () => {
    const at = "2026-12-27T08:00:00Z";
    const mine = { ...newRow("牛奶"), by:"me" };
    const stamp = { ...mine, at };
    const other = [newRow("面包"), newRow("鸡蛋")];
    const before: Note = {
      ...newDraft("list"), id:"today", day:"2026-12-27", zone:"UTC", revision:2, author_id:"me",
      archived:false, items:[mine,...other], completed_at:null, updated_at:at,
    };
    const current = { ...before, revision:4, items:[stamp,...other.map(row => ({ ...row, by:"child", at }))] };
    expect(confirmedTickStamp(before,current,mine,"me")).toEqual(stamp);
    for (const changed of [
      { ...current, revision:6 }, { ...current, items:[stamp,...other] },
      { ...current, items:[{...stamp, by:"child"}], revision:3 },
      { ...current, items:[{...stamp, text:"豆浆"}], revision:3 },
      { ...current, archived:true }, { ...current, day:"2026-12-28" },
    ]) expect(confirmedTickStamp(before,changed,mine,"me")).toBeUndefined();
    expect(confirmedTickStamp(before,current,stamp,"me")).toBeUndefined();
  });

  it("identifies the final checker by the completion timestamp, independent of order and authorship", () => {
    const at = "2026-12-27T06:30:00Z";
    const note: Note = {
      ...newDraft("list"), id: "a", revision: 3, author_id: "child", audience: ["me"], notify: false,
      day: "2026-12-27", zone: "UTC", archived: true, completed_at: at, updated_at: "2026-12-27T07:00:00Z",
      items: [
        { id: "first", text: "收好书包", by: "me", at: "2026-12-27T15:30:00+09:00" },
        { id: "second", text: "读书", by: "child", at: "2026-12-27T06:15:00Z" },
      ],
    };
    const board = { notes: [note], inbox: [] };
    expect(completionActivity(board, "me")).toEqual([
      { note, at, actor: "me", unread: false, lastItem: "收好书包" },
    ]);
    expect(board.inbox).toEqual([]);
    expect(completionActivity(board, "child")).toEqual([]);
    // Removing an unchecked item can produce a full count without a completion event.
    expect(completionActivity({ notes: [{ ...note, completed_at: null }], inbox: [] }, "me")).toEqual([]);
    const notice = { id: note.id, actor: "me", title: note.title, total: 2, at, read: true };
    expect(completionActivity({ notes: [], inbox: [notice] }, "child")).toEqual([]);
  });

  for (const lang of ["zh","ja","en"] as const) {
    it("handles each visible Xiaoya shortcut and template in "+lang, () => {
      const defaults = templates(lang);
      expect(defaults).toHaveLength(8);
      for (const t of defaults) expect(t.items.every(r => r.text.length>0)).toBe(true);
      for (const sample of noteExamples[lang]) {
        expect(isNoteRequest(sample)).toBe(true);
        const result = noteCommand(sample,lang,"me",[],[]);
        expect(result.kind).not.toBe("unknown");
        if (result.kind==="preview") expect(result.draft.audience).toEqual([]);
      }
    });
  }
  it("keeps list checks, sharing and dates out of another copy or a template", () => {
    const first = newRow("sample");
    const original = {...newDraft("list"),audience:null,weekdays:[1],items:[{...first,by:"child",at:"noon"}]};
    expect(savePayload(original).items[0]).toEqual(first);
    const copy = fromTemplate(original,"template");
    expect(copy.items[0].id).not.toBe(first.id);
    expect(copy.items[0].by).toBeUndefined();
    expect(copy.audience).toEqual([]);
    expect(copy.weekdays).toEqual([]);
    expect(savePayload({...copy,audience:null}).audience).toEqual([]);
  });
  it("keeps schedule commands routed to the calendar, never guesses a recipient", () => {
    for (const s of ["提醒小满写作业打卡","明天八点提醒我买牛奶","Remind me to write a note","明日の予定"]) expect(isNoteRequest(s)).toBe(false);
    expect(run("给小满每天创建作业打卡")).toMatchObject({kind:"preview",draft:{audience:["child"],weekdays:[1,2,3,4,5,6,7]}});
    expect(run("给小丽每天创建作业打卡").kind).toBe("unknown");
    expect(run("用每周采购模板，再加一袋大米")).toMatchObject({kind:"preview",draft:{items:expect.arrayContaining([expect.objectContaining({text:"一袋大米"})])}});
  });
  it("limits edits to one current list the requester owns", () => {
    const n = {...templates("zh")[0],id:"a",author_id:"me",kind:"list"} as Note;
    expect(run("购物清单加一盒牛奶", [n])).toMatchObject({kind:"preview",draft:{id:"a"}});
    for (const rows of [[n,n],[{...n,author_id:"child"}],[{...n,archived:true}]]) {
      expect(run("购物清单加一盒牛奶",rows).kind).toBe("unknown");
    }
  });
  it("allows only known push destinations, with a content-free deep link", () => {
    for (const url of ["https://fcm.googleapis.com/x","https://web.push.apple.com/x","https://updates.push.services.mozilla.com/x"]) {
      expect(supportedPushURL(url)).toBe(true);
    }
    for (const url of ["not a url","https://localhost/q","http://web.push.apple.com/q","https://other.invalid/q"]) {
      expect(supportedPushURL(url)).toBe(false);
    }
    expect(JSON.parse(notePayload("n1","f1"))).toEqual({
      type:"note-complete",title:"Family Chat",body:"一份共享清单已完成",familyId:"f1",url:"/notes?item=n1",tag:"note-n1",
    });
  });
});
