import { expect, test, itemA, itemB, otherMemberId, session } from "./fixtures";
import type { Note, NoteBoard } from "@/lib/notes/model";

const note: Note = {
  id:itemA, author_id:otherMemberId, title:"共同采购", category:"shopping", day:"2026-12-25",zone:"UTC",
  revision:1, pinned:false, color:1, sticker:"bag", body:"", kind:"list", audience:[session.member_id],
  items:[{id:itemB,text:"牛奶"}], archived:false, notify:true, weekdays:[], completed_at:null, updated_at:"",
};

test("an opaque signal rechecks access, refreshes a tick, and removes revoked detail",async({app,page})=>{
  const topic=crypto.randomUUID();
  const board:NoteBoard={notes:[structuredClone(note)],inbox:[],shares:{},topic};
  let reads=0;
  await page.route("**/rest/v1/rpc/list_note_board", r=>{
    reads++;
    return r.fulfill({json:board});
  });
  await page.goto("/notes?item="+itemA);
  const detail=page.getByRole("dialog");
  await expect(detail).toContainText("共同采购");
  await expect.poll(()=>reads).toBeGreaterThanOrEqual(2);
  board.notes[0].items[0].by=otherMemberId;
  app.noteEvent(topic);
  await expect(detail).toContainText("1 / 1");
  board.notes=[];
  app.noteEvent(topic);
  await expect(detail).toContainText("便签已不可用");
  await expect(page.getByText("共同采购")).toHaveCount(0);
  await expect(page.getByText("牛奶")).toHaveCount(0);
  expect(app.count("send_message")).toBe(0);
});

test("stale board cannot restore a previous identity after a cross-tab switch",async({page,app})=>{
  const held=app.hold("list_note_board",{data:{notes:[note],inbox:[],shares:{},topic:""}});
  try {
    await page.goto("/notes");
    await held.arrived;
    await page.evaluate(()=>{
      const key="family-chat:session";
      localStorage.removeItem(key);
      dispatchEvent(new StorageEvent("storage",{key}));
    });
    held.release();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByText("共同采购")).toHaveCount(0);
  } finally { held.release(); }
});

test("saving a private custom template does not share it, later uses start unchecked",async({page})=>{
  const notes:Note[]=[];
  let payload: Partial<Note> | undefined;
  await page.route("**/rest/v1/rpc/list_note_board", r=>r.fulfill({json:{notes, topic:"",inbox:[],shares:{}}}));
  await page.route("**/rest/v1/rpc/change_note",r=>{
    const data = r.request().postDataJSON().p_data;
    payload=data;
    notes.push({...note,...data,id:itemB,author_id:session.member_id});
    return r.fulfill({json:{id:itemB}});
  });
  await page.goto("/notes");
  await page.getByRole("button",{name:"清单模板"}).click();
  await page.getByRole("button",{name:"自定义模板"}).click();
  await page.getByLabel("模板名称").fill("钢琴练习");
  await page.getByLabel("清单项 1").fill("音阶");
  await page.getByLabel("清单项 1").press("Enter");
  await page.getByLabel("清单项 2").fill("复习曲目");
  await expect(page.getByText("全家可见")).toHaveCount(0);
  await page.getByRole("button",{name:"保存",exact:true}).click();
  await page.getByRole("button",{name:/钢琴练习.*使用/}).click();
  expect(payload).toMatchObject({kind:"template",audience:[],weekdays:[]});
  await expect(page.getByLabel("清单项 2")).toHaveValue("复习曲目");
  await expect(page.getByRole("button",{name:"仅自己"})).toHaveAttribute("aria-pressed","true");
});
