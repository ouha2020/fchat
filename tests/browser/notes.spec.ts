import type { Page } from "@playwright/test";
import { expect, test, session, itemA, otherMemberId, itemB } from "./fixtures";
import type { Note, NoteBoard } from "@/lib/notes/model";

const sample = (): Note => ({
  id:itemA, author_id:session.member_id, revision:1, title:"写作业打卡", category:"daily", sticker:"book",
  body:"", kind:"list", color:2, pinned:false, archived:false, completed_at:null, updated_at:"2026-12-25T08:00:00Z",
  audience:[otherMemberId], weekdays:[1,2,3,4,5,6,7], day:"2026-12-25",zone:"Asia/Tokyo", notify:true,
  items:["核对今天的作业","写完语文作业","写完数学作业","检查并订正","把作业放进书包"].map((text,i) =>
    ({id:"item-"+i,text,by:i===4?undefined:session.member_id})),
});
const btn = (p: Page, name: string) => p.getByRole("button",{ name, exact:true });

async function mock(page: Page, notes: Note[]) {
  const board: NoteBoard = {mixed_notes:true,notes, shares:{},inbox:[],topic:""};
  const writes: Record<string,unknown>[] = [];
  const deliveries: string[] = [];
  await page.route("**/rest/v1/rpc/list_note_board", route => route.fulfill({json:board}));
  await page.route("**/rest/v1/rpc/change_note", route => {
    const {p_action: action,p_data: d} = route.request().postDataJSON();
    const row = notes.find(n => n.id===d.id);
    writes.push({action,...d});
    if (action==="save"||action==="save_blocks") {
      const next={...sample(),...d, id:d.id ?? crypto.randomUUID(), audience:d.audience==="all"?null:d.audience};
      if (row) Object.assign(row,next); else notes.push(next);
    }
    if (action==="read") for (const entry of board.inbox) entry.read=true;
    if (action==="tick" && row) {
      row.items.find(i => i.id===d.item)!.by = d.checked ? session.member_id : undefined;
      row.revision++;
    }
    return route.fulfill({json:{id:d.id ?? itemB,notify:action==="tick" && d.checked}});
  });
  await page.route("**/api/notes/notify", route => {
    deliveries.push(route.request().postDataJSON().noteId);
    return route.fulfill({json:{ok:true}});
  });
  return {board,writes,deliveries};
}

test("no notes or business request precedes member validation", async({page,app})=>{
  const gate=app.hold("validate_member");
  const request=app.hold("list_note_board",{data:{notes:[sample()],shares:{},inbox:[],topic:""}});
  try {
    await page.goto("/notes");
    await gate.arrived;
    expect(app.count("list_note_board")).toBe(0);
    await expect(page.locator(".nt-board")).toHaveCount(0);
    gate.release();
    await request.arrived;
    request.release();
    await expect(page.getByText("写作业打卡",{exact:true})).toBeVisible();
    await page.evaluate(()=>window.dispatchEvent(new StorageEvent("storage",{key:"family-chat:session"})));
    await expect(page.getByText("写作业打卡",{exact:true})).toBeVisible();
  } finally {gate.release();request.release();}
});

test("notes are third, text and items coexist, templates and selected sharing survive reload",async({page,app,request})=>{
  await request.get("/notes");
  app.makeMessages(2);
  const {writes}=await mock(page,[]);
  await page.goto("/chat");
  const nav=page.locator(".chat-dock > *").nth(2);
  await expect(nav).toHaveAttribute("href","/notes");
  await nav.click();
  await btn(page,"新建便签").click();
  await page.getByLabel("写点什么…").fill("我的文字");
  await btn(page,"清单").click();
  await page.getByLabel("清单项 1").fill("自带水杯");
  await btn(page,"模板").click();
  await page.getByRole("button",{name:/旅行打包/}).click();
  await expect(page.getByLabel("写点什么…")).toHaveValue("我的文字");
  await expect(page.getByLabel("清单项 1",{exact:true})).toHaveValue("自带水杯");
  await expect(page.getByLabel("清单项 2")).toHaveValue("证件和车票");
  await btn(page,"撤销").click();
  await expect(page.getByLabel("清单项 2")).toHaveCount(0);
  await expect(btn(page,"仅自己")).toHaveAttribute("aria-pressed","true");
  await btn(page,"保存").click();
  await expect(page.getByText("我的文字")).toBeVisible();
  expect(writes[0]).toMatchObject({action:"save_blocks",audience:[],body:"我的文字",kind:"list",
    blocks:[{type:"text",text:"我的文字"},{type:"item"}]});
  await btn(page,"清单模板").click();
  await page.getByRole("button",{name:/写作业打卡/}).click();
  await btn(page,"指定家人").click();
  await page.getByLabel("回归家人").check();
  await btn(page,"每天").click();
  await btn(page,"保存").click();
  await expect(btn(page,"写作业打卡")).toBeVisible();
  expect(writes[1]).toMatchObject({audience:[otherMemberId],weekdays:[1,2,3,4,5,6,7]});
  await page.reload();
  await expect(page.getByLabel("把作业放进书包")).toBeVisible();
  await btn(page,"更多操作 · 写作业打卡").click();
  await btn(page,"分享到聊天").click();
  await expect(page.getByRole("dialog")).toContainText("回归家人");
  expect(writes).toHaveLength(2);
  await btn(page,"分享到聊天").click();
  await expect.poll(()=>writes.length).toBe(3);
  expect(writes[2]).toMatchObject({action:"share",targets:[otherMemberId]});
});

test("completing and undoing a checklist does not send chat text", async({page,app})=>{
  const {deliveries,writes}=await mock(page,[sample()]);
  await page.goto("/notes");
  await page.getByRole("checkbox",{name:"把作业放进书包"}).click();
  await expect(page.locator(".nt-summaries")).toContainText("5/5");
  await expect.poll(()=>deliveries).toEqual([itemA]);
  await btn(page,"撤销").click();
  await expect(page.getByRole("checkbox",{name:"把作业放进书包"})).not.toBeChecked();
  expect(writes[1]).toMatchObject({action:"tick",checked:false,revision:2});
  expect(app.count("send_message")).toBe(0);
});

test("chat bell and card open an authorized occurrence, with no edits for readers",async({page,app,request})=>{
  await request.get("/notes");
  const n=sample();
  n.author_id=otherMemberId;
  n.items.forEach(i=>i.by=otherMemberId);
  const {board}=await mock(page,[n]);
  app.makeMessages(1);
  const msg=app.messages[0];
  Object.assign(msg,{message_type:"system",content:"📋",system_event_payload:{note_share:true}});
  board.shares[msg.id]={id:n.id,title:n.title,done:5,total:5};
  board.inbox=[{id:n.id,title:n.title,at:n.updated_at,actor:otherMemberId,total:5,read:false}];
  await page.goto("/chat");
  await expect(page.getByRole("link",{name:/写作业打卡/})).toHaveAttribute("href","/notes?item="+itemA);
  await page.getByRole("button",{name:/完成通知 1/}).click();
  await page.getByRole("link",{name:/便签 · 完成通知/}).click();
  await expect(page.locator(".nt-moment time")).toHaveAttribute("datetime",n.updated_at);
  await page.getByRole("button",{ name:/勾选了最后一项/ }).click();
  await expect(page.getByRole("dialog")).toContainText("5 / 5");
  await expect(page.getByRole("dialog").getByRole("checkbox").first()).toBeDisabled();
  await expect(page.getByRole("dialog").getByRole("button",{name:"更多操作"})).toHaveCount(0);
  await expect.poll(()=>board.inbox[0].read).toBe(true);
});

test("Xiaoya uses a private preview in chat, only saves on explicit confirmation", async({page,app})=>{
  const {writes}=await mock(page,[]);
  app.makeMessages(2);
  await page.goto("/chat");
  await btn(page,"和小芽说话").click();
  await btn(page,"便签").click();
  await btn(page,"明天买牛奶、鸡蛋和吐司").click();
  await page.getByRole("textbox").press("Enter");
  await expect(page.getByRole("dialog")).toContainText("确认后保存");
  await expect(page.getByLabel("清单项 3")).toHaveValue("吐司");
  expect(writes).toHaveLength(0);
  await btn(page,"保存").click();
  await expect.poll(()=>writes.length).toBe(1);
  expect(writes[0]).toMatchObject({action:"save",kind:"list",audience:[]});
  expect(app.count("send_message")+app.count("create_assistant_action_cards_batch")).toBe(0);
});

for (const [language,width] of [["zh",360],["ja",390],["en",430]] as const) {
  test("board, editor and keyboard viewport at "+width,async({page})=>{
    await page.addInitScript(lang=>localStorage.setItem("family-chat:language",lang),language);
    await page.setViewportSize({width,height:700});
    const n = sample();
    const other = {...n,id:itemB,title:"A".repeat(90),kind:"text" as const,body:"B".repeat(120),items:[],sticker:"cat" as const,color:1};
    await mock(page,[n,other]);
    await page.goto("/notes");
    await expect(page.locator(".nt-paper")).toHaveCount(2);
    await expect(page.locator("html")).toHaveAttribute("lang",language==="zh"?"zh-CN":language);
    await page.evaluate(()=>document.fonts.ready);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    if (process.env.NOTES_SHOTS) await page.screenshot({path:"/tmp/nt-"+width+".png"});
    await page.locator(".nt-footer button").last().click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.setViewportSize({width,height:390});
    const dialog=page.getByRole("dialog");
    await dialog.locator("textarea").focus();
    await expect.poll(()=>dialog.evaluate(node=>node.getBoundingClientRect().bottom<=innerHeight+1 && node.scrollWidth<=innerWidth)).toBe(true);
    await expect(dialog.locator(".btn-primary")).toBeInViewport();
  });
}

test("empty notes and album use the same mobile margins, header and empty card", async ({ page }) => {
  async function measure(path: "album" | "notes") {
    await page.goto("/" + path);
    const card = page.locator(".app-page section").first();
    await expect(card.getByRole("heading", { level: 2 })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const frames = [];
    for (const [width, height] of [[360, 640], [390, 844], [430, 932], [448, 996]]) {
      await page.setViewportSize({ width, height });
      const box = await card.boundingBox();
      expect(box!.y + box!.height).toBeLessThanOrEqual(height);
      const back = page.locator("[data-page-back]");
      await expect(back).toHaveAttribute("href", "/chat");
      frames.push({ back: await back.boundingBox(), left: box!.x, width: box!.width });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      if (process.env.NOTES_SHOTS) await page.screenshot({ path: "/tmp/fchat-" + path + "-empty-" + width + ".png" });
    }
    return frames;
  }
  const album = await measure("album");
  expect(await measure("notes")).toEqual(album);
  await expect(page.getByRole("heading", { name: "还没有便签" })).toBeVisible();
  await expect(page.getByRole("group", { name: "分类" })).toHaveCount(0);
  await expect(btn(page, "新建便签")).toBeInViewport();
  await btn(page, "清单模板").click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(btn(page, "清单模板")).toBeFocused();
});

test("an empty search can be cleared without losing the notes or the bottom actions", async ({ page }) => {
  const other = { ...sample(), id: itemB, title: "阅读打卡", color: 1, sticker: "sprout" as const,
    items: [{ id: "read", text: "安静读 15 分钟" }], audience: [] };
  await mock(page, [sample(), other]);
  await page.goto("/notes");
  await expect(page.locator(".nt-paper")).toHaveCount(2);
  if (process.env.NOTES_SHOTS) await page.screenshot({ path: "/tmp/fchat-notes-list-390.png" });
  await btn(page, "分类").click();
  await btn(page, "购物").click();
  await expect(page.getByText("没有找到便签")).toBeVisible();
  await btn(page, "搜索便签").click();
  const input = page.getByRole("searchbox");
  await input.fill("找不到");
  await btn(page, "清除筛选").click();
  await expect(input).toHaveValue("");
  await expect(btn(page, "全部")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".nt-paper")).toHaveCount(2);
  await expect(page.locator(".nt-footer")).toBeInViewport({ ratio: 1 });
  await expect(btn(page, "清单模板")).toBeVisible();
  await expect(btn(page, "新建便签")).toBeVisible();
});
