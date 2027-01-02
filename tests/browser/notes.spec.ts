import type { Page } from "@playwright/test";
import { openPageSearch, expect, test, session, itemA, otherMemberId, itemB, testPng, simulateDeviceLanguage } from "./fixtures";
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
    if (action==="read") for (const entry of board.inbox) {
      if (!d.id || d.id===entry.id) entry.read=true;
    }
    let notify=false;
    if (action==="tick" && row) {
      const item=row.items.find(i => i.id===d.item)!;
      item.by = d.checked ? session.member_id : undefined;
      item.at = d.checked ? new Date().toISOString() : undefined;
      row.completed_at = row.items.every(i => i.by) ? item.at ?? null : null;
      notify=!!row.completed_at && row.notify && row.audience?.length!==0;
      row.revision++;
    }
    return route.fulfill({json:{id:d.id ?? itemB,notify,completed:action==="tick" && !!row?.completed_at}});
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

test("notes are fourth, text and items coexist, templates and selected sharing survive reload",async({page,app,request})=>{
  await request.get("/notes");
  app.makeMessages(2);
  const {writes}=await mock(page,[]);
  await page.goto("/chat");
  const nav=page.locator(".chat-dock > *").nth(3);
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
  await expect(btn(page,"可见范围 · 仅自己")).toBeVisible();
  await btn(page,"保存").click();
  await expect(page.getByText("我的文字")).toBeVisible();
  expect(writes[0]).toMatchObject({action:"save_blocks",audience:[],body:"我的文字",kind:"list",
    blocks:[{type:"text",text:"我的文字"},{type:"item"}]});
  await btn(page,"清单模板").click();
  await page.getByRole("button",{name:/写作业打卡/}).click();
  await btn(page,"可见范围 · 仅自己").click();
  await btn(page,"指定家人").click();
  await page.getByLabel("回归家人").check();
  await btn(page,"确认").click();
  await btn(page,"重复打卡 不重复").click();
  await btn(page,"每天").click();
  await btn(page,"确认").click();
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

test("private completions survive reload without a badge, receipt or push and disappear on undo", async({page})=>{
  const note={...sample(),audience:[],notify:false};
  const {writes,deliveries}=await mock(page,[note]);
  await page.goto("/notes");
  await page.getByRole("checkbox",{name:"把作业放进书包"}).click();
  await expect(page.locator(".nt-summaries")).toContainText("5/5");
  await page.reload();
  await page.locator(".chat-push-trigger").click();
  await page.getByRole("dialog").getByRole("link",{name:/便签 · 完成动态/}).click();
  const dialog=page.getByRole("dialog");
  const event=dialog.getByRole("button",{name:/我完成了/});
  await expect(event).toContainText("写作业打卡");
  await expect(event).toContainText("5/5 · 把作业放进书包");
  await expect(event.locator("time")).toHaveAttribute("datetime",note.completed_at!);
  await expect(event).toHaveAttribute("data-unread","false");
  await expect(btn(page,"全部已读")).toHaveCount(0);
  await event.click();
  const last=dialog.getByRole("checkbox",{name:"把作业放进书包"});
  await last.uncheck();
  await expect(last).not.toBeChecked();
  await btn(page,"取消").click();
  await expect(dialog).toContainText("还没有完成动态");
  expect(writes.map(write=>write.action)).toEqual(["tick","tick"]);
  expect(deliveries).toHaveLength(0);
});

test("chat bell and card open an authorized occurrence, with no edits for readers",async({page,app,request})=>{
  await request.get("/notes");
  const n=sample();
  n.author_id=otherMemberId;
  n.items.forEach(i=>i.by=otherMemberId);
  n.completed_at=n.updated_at;
  n.items[4].at=n.completed_at;
  const mine={...sample(),id:itemB,title:"每日学习",archived:true,completed_at:"2026-12-24T08:00:00Z"};
  mine.items[4].by=session.member_id;
  mine.items[4].at=mine.completed_at;
  const {board,writes}=await mock(page,[mine,n]);
  app.makeMessages(1);
  const msg=app.messages[0];
  Object.assign(msg,{message_type:"system",content:"📋",system_event_payload:{note_share:true}});
  board.shares[msg.id]={id:n.id,title:n.title,done:5,total:5};
  board.inbox=[{id:n.id,title:n.title,at:n.updated_at,actor:otherMemberId,total:5,read:false}];
  await page.goto("/chat");
  await expect(page.getByRole("link",{name:/写作业打卡/})).toHaveAttribute("href","/notes?item="+itemA);
  await page.getByRole("button",{name:/完成动态 1/}).click();
  await page.getByRole("link",{name:/便签 · 完成动态/}).click();
  await expect(page.locator(".nt-moment strong")).toHaveText([n.title,mine.title]);
  await expect(page.locator(".nt-moment time").first()).toHaveAttribute("datetime",n.updated_at);
  await page.getByRole("button",{name:/我完成了/}).click();
  await expect(page.getByRole("dialog")).toContainText("每日学习");
  await btn(page,"取消").click();
  await expect(page.locator(".nt-moment em")).toHaveText("未读");
  expect(writes).toHaveLength(0);
  await page.getByRole("button",{name:/回归家人完成了/}).click();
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
    await page.addInitScript(simulateDeviceLanguage, language);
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
    const dialog=page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect.poll(()=>dialog.evaluate(node=>{
      const sheet=node.getBoundingClientRect();
      const title=node.querySelector("h2")!.getBoundingClientRect();
      const paper=node.querySelector(".nt-edit")!.getBoundingClientRect();
      const body=node.querySelector("textarea")!.getBoundingClientRect();
      return Math.abs(title.left+title.width/2-sheet.left-sheet.width/2)<1
        && paper.height>=sheet.height*.7 && body.height>=sheet.height*.5;
    })).toBe(true);
    await page.setViewportSize({width,height:390});
    await dialog.locator("textarea").focus();
    await expect.poll(()=>dialog.evaluate(node=>node.getBoundingClientRect().bottom<=innerHeight+1 && node.scrollWidth<=innerWidth)).toBe(true);
    await expect(dialog.locator(".btn-primary")).toBeInViewport();
    await page.setViewportSize({width:360,height:640});
    await page.evaluate(()=>{ document.documentElement.style.fontSize="22px"; });
    await expect.poll(()=>dialog.evaluate(node=>{
      const labels=node.querySelectorAll<HTMLElement>(".nt-options span");
      const tools=node.querySelectorAll<HTMLButtonElement>(".nt-toolbar button");
      return labels.length===2 && [...labels].every(label=>label.scrollWidth<=label.clientWidth+1)
        && tools.length===5 && [...tools].every(tool=>{
          const r=tool.getBoundingClientRect();
          return r.width>=44 && r.height>=44 && r.left>=0 && r.right<=innerWidth && r.bottom<=innerHeight+1;
        });
    })).toBe(true);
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
      const back = page.locator('.family-dock a[href="/chat"]');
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
  await openPageSearch(page);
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

test("note preferences stay off the paper and cancelling never broadens the audience", async ({page}) => {
  const {writes}=await mock(page,[]);
  await page.goto("/notes");
  await btn(page,"新建便签").click();
  const body=page.getByLabel("写点什么…");
  await body.fill("明天带上野餐垫");
  expect((await body.boundingBox())!.height).toBeGreaterThan(160);
  await expect(page.getByLabel("自定义",{exact:true})).toHaveCount(0);
  await btn(page,"可见范围 · 仅自己").click();
  await btn(page,"全家可见").click();
  await page.keyboard.press("Escape");
  await expect(btn(page,"可见范围 · 仅自己")).toBeFocused();
  await btn(page,"分类").click();
  await page.getByLabel("自定义",{exact:true}).fill("公园");
  await btn(page,"确认").click();
  await expect(btn(page,"分类 · 公园")).toBeVisible();
  await btn(page,"纸张与贴纸").click();
  await btn(page,"薄荷绿").click();
  await btn(page,"露营").click();
  await btn(page,"确认").click();
  await expect(body).toHaveValue("明天带上野餐垫");
  await btn(page,"保存").click();
  await expect.poll(()=>writes.length).toBe(1);
  expect(writes[0]).toMatchObject({body:"明天带上野餐垫",audience:[],category:"公园",sticker:"trip",color:1});
});

test("legacy board upgrades in place without losing the draft or prematurely enabling media", async ({page}) => {
  const {board,writes}=await mock(page,[]);
  delete board.mixed_notes;
  await page.goto("/notes");
  await btn(page,"新建便签").click();
  const body=page.getByLabel("写点什么…");
  await body.fill("今天笔记");
  await expect(btn(page,"图片")).toBeDisabled();
  await expect(btn(page,"录音")).toBeDisabled();
  await expect(page.getByText(/图片和录音暂不可用/)).toBeVisible();
  await btn(page,"清单").click();
  await page.getByLabel("清单项 1").fill("带上水杯");
  await btn(page,"保存").click();
  const warning=page.getByRole("dialog",{name:"新建便签"}).getByRole("alert");
  await expect(warning).toContainText("便签升级中");
  expect(writes).toHaveLength(0);
  board.mixed_notes=true;
  await page.evaluate(()=>window.dispatchEvent(new Event("online")));
  await expect(btn(page,"录音")).toBeEnabled();
  await expect(btn(page,"图片")).toBeEnabled();
  await expect(page.getByText(/图片和录音暂不可用/)).toHaveCount(0);
  await expect(warning).toHaveCount(0);
  await expect(body).toHaveValue("今天笔记");
  await btn(page,"保存").click();
  await expect.poll(()=>writes.length).toBe(1);
  expect(writes[0]).toMatchObject({action:"save_blocks",body:"今天笔记",items:[{text:"带上水杯"}]});
});

async function installSyntheticMic(page: Page) {
  await page.addInitScript(()=>{
    navigator.mediaDevices.getUserMedia=async()=>{
      const ctx=new AudioContext();
      const stream=ctx.createMediaStreamDestination();
      const oscillator=ctx.createOscillator();
      oscillator.connect(stream);
      oscillator.start();
      return stream.stream;
    };
  });
}

test("photos and recorded audio can be previewed and inserted without uploading before save", async ({page}) => {
  const {writes}=await mock(page,[]);
  await installSyntheticMic(page);
  const uploads:string[]=[];
  await page.route("**/api/notes/media",async route=>{
    const request=route.request();
    if(request.headers()["content-type"].includes("multipart/form-data")){
      const audio=request.postDataBuffer()!.includes("audio/webm");
      const file=crypto.randomUUID()+(audio?".webm":".png");
      uploads.push(file);
      return route.fulfill({json:{file}});
    }
    return route.fulfill({contentType:"image/png",body:testPng});
  });
  await page.goto("/notes");
  await btn(page,"新建便签").click();
  await page.getByLabel("写点什么…").fill("听听看");
  const [chooser]=await Promise.all([page.waitForEvent("filechooser"),btn(page,"图片").click()]);
  await chooser.setFiles({name:"test.png",mimeType:"image/png",buffer:testPng});
  const photo=page.locator(".nt-attachment img");
  await expect(photo).toBeVisible();
  await expect.poll(()=>photo.evaluate(img=>{
    const row=img.closest(".nt-block")!;
    const picture=img.getBoundingClientRect();
    const menu=row.querySelector(".nt-tool")!.getBoundingClientRect();
    return picture.width>=row.clientWidth-1 && menu.width>=44 && menu.height>=44
      && menu.right<=picture.right && menu.bottom<=picture.bottom;
  })).toBe(true);
  await btn(page,"更多操作 2").click();
  await expect(page.getByRole("dialog",{name:"更多操作"})).toBeVisible();
  await page.keyboard.press("Escape");
  await photo.click();
  await expect(page.getByRole("dialog",{name:"图片"})).toBeVisible();
  await page.keyboard.press("Escape");
  await btn(page,"录音").click();
  await btn(page,"开始录音").click();
  await expect(page.locator(".nt-clock")).toContainText("00:01");
  await btn(page,"暂停").click();
  await btn(page,"继续").click();
  await btn(page,"停止").click();
  await expect(page.getByRole("dialog",{name:"录音试听"})).toBeVisible();
  await expect.poll(()=>page.locator(".nt-recorder audio").evaluate(el=>(el as HTMLAudioElement).readyState)).toBeGreaterThan(0);
  await btn(page,"插入便签").click();
  await expect(page.locator(".nt-attachment audio")).toBeVisible();
  expect(uploads).toHaveLength(0);
  // Neither a failed sync nor the retry should remount the editor or upload pending blobs.
  let offline=true;
  await page.route("**/rest/v1/rpc/list_note_board",route=>offline ?
    route.fulfill({status:503,json:{message:"temporary"}}) : route.fallback());
  await page.evaluate(()=>window.dispatchEvent(new Event("online")));
  const draft=page.getByRole("dialog",{name:"新建便签"});
  await expect(draft.getByRole("alert")).toContainText("草稿暂留");
  await expect(photo).toBeVisible();
  await expect(draft.locator("audio")).toBeVisible();
  const paragraph="今天去公园".repeat(39);
  await page.getByLabel("写点什么…").fill(paragraph);
  offline=false;
  await draft.getByRole("button",{name:"重试"}).click();
  await expect(draft.getByRole("button",{name:"保存"})).toBeVisible();
  await expect(page.getByLabel("写点什么…")).toHaveValue(paragraph);
  expect(uploads).toHaveLength(0);
  await btn(page,"保存").click();
  await expect.poll(()=>writes.length).toBe(1);
  expect(uploads).toHaveLength(2);
  expect(writes[0]).toMatchObject({action:"save_blocks",blocks:[
    {type:"text",text:paragraph},{type:"image",file:expect.stringMatching(/\.png$/)},
    {type:"audio",file:expect.stringMatching(/\.webm$/)},
  ]});
});

test("two items can be checked while the first request is pending, with one confirmed completion", async ({ page }) => {
  const note = sample();
  delete note.items[3].by;
  const { writes, deliveries } = await mock(page, [note]);
  let unblock!: () => void;
  const first = new Promise<void>(resolve => { unblock = resolve; });
  await page.route("**/rest/v1/rpc/change_note", async route => {
    if (route.request().postDataJSON().p_data.item === "item-3") await first;
    await route.fallback();
  });
  await page.goto("/notes");
  const a = page.getByRole("checkbox", { name: note.items[3].text });
  const b = page.getByRole("checkbox", { name: note.items[4].text });
  try {
    await a.click();
    await expect(a).toBeChecked();
    await expect(a).toBeDisabled();
    await expect(b).toBeEnabled();
    await b.click();
    await expect(b).toBeChecked();
    await expect(page.locator(".nt-toast")).toHaveCount(0);
    expect(deliveries).toHaveLength(0);
  } finally { unblock(); }
  await expect(btn(page, "撤销")).toBeVisible();
  expect(writes.map(w => w.revision)).toEqual([1, 2]);
  await expect.poll(() => deliveries).toEqual([note.id]);
});

for (const rename of [true, false]) {
  test("an overlapping family edit " + (rename ? "protects the renamed item" : "retries only the unrelated change"), async ({ page }) => {
    const note = sample();
    delete note.items[3].by;
    const { writes, deliveries } = await mock(page, [note]);
    let attempts = 0;
    await page.route("**/rest/v1/rpc/change_note", async route => {
      if (attempts++) return route.fallback();
      note.revision++;
      if (rename) note.items[4].text = "已修改的任务";
      else note.items[3].by = otherMemberId;
      return route.fulfill({ status: 400, json: { code: "P0001", message: "note_changed" } });
    });
    await page.goto("/notes");
    await page.getByRole("checkbox", { name: "把作业放进书包" }).click();
    if (rename) {
      await expect(page.getByRole("main").getByRole("alert")).toContainText("清单项已变化");
      await expect(page.getByRole("checkbox", { name: "已修改的任务" })).not.toBeChecked();
      expect(writes).toEqual([]);
      expect(deliveries).toEqual([]);
      expect(attempts).toBe(1);
    } else {
      await expect(btn(page, "撤销")).toBeVisible();
      expect(writes).toEqual([expect.objectContaining({ action: "tick", revision: 2, item: "item-4" })]);
      expect(attempts).toBe(2);
      await expect.poll(() => deliveries).toEqual([note.id]);
    }
  });
}

test("a resident editor defers the latest notification and a revoked deep link never displays stale details", async ({ page }) => {
  const a = sample();
  const b = { ...sample(), id: itemB, title: "准备午餐" };
  const { board } = await mock(page, [a, b]);
  await page.goto("/notes");
  await btn(page, "新建便签").click();
  const body = page.getByLabel("写点什么…");
  await body.fill("保留这段文字");
  await page.evaluate(({ familyId, ids }) => {
    for (const noteId of ids) navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data: {
      familyId, noteId, type: "family-chat:notes-changed", openedFromNotification: true,
    } }));
  }, { familyId: session.family_id, ids: [itemA, itemB] });
  await expect(body).toHaveValue("保留这段文字");
  await expect(page.getByText("编辑结束后将打开新的便签动态")).toBeVisible();
  await btn(page, "保存").click();
  await expect(page.getByRole("dialog")).toContainText(b.title);
  await expect(page).toHaveURL(/notes\?item=.*002$/);
  board.notes = board.notes.filter(n => n.id !== a.id);
  await page.evaluate(id => window.history.pushState({}, "", "/notes?item=" + id), a.id);
  await expect(page.getByRole("dialog")).toContainText("便签已不可用");
  await expect(page.getByRole("dialog")).not.toContainText(a.title);
});

test("paging is lazy, opens older occurrences directly and shares downloads only between visible copies", async ({ page }) => {
  const file = crypto.randomUUID() + ".png";
  const current = { ...sample(), blocks: [{ type: "image" as const, id: "img", file }] };
  const older = { ...sample(), id: itemB, title: "昨天打卡", archived: true };
  const { board } = await mock(page, [current]);
  Object.assign(board, { nonce: "v1", history_count: 31, unread_count: 38 });
  let historyReads = 0;
  let downloads = 0;
  await page.route("**/api/notes/media", route => {
    downloads++;
    return route.fulfill({ contentType: "image/png", body: testPng });
  });
  await page.route("**/rest/v1/rpc/list_note_board", route => {
    const { p_page: query } = route.request().postDataJSON();
    if (query.view === "item") return route.fulfill({ json: { notes: query.id === older.id ? [older] : [], inbox: [] } });
    if (query.view !== "history") return route.fallback();
    historyReads++;
    const summary = { id: itemB, title: older.title, sticker: "book", day: older.day, total: 5, checked: 4 };
    return route.fulfill({ json: query.before ? { rows: [summary], next: null } : {
      rows: Array.from({ length: 30 }, (_, i) => ({ ...summary, title: "历史 " + i, id: crypto.randomUUID() })),
      next: { date: older.day, id: itemA },
    } });
  });
  await page.goto("/notes");
  const bell = page.getByRole("button", { name: /完成动态 38/ });
  await expect(bell).toBeVisible();
  await expect(bell.locator(".chat-notice-count")).toHaveText("38");
  await expect(page.locator(".nt-attachment img")).toBeVisible();
  await btn(page, current.title).click();
  await expect(page.getByRole("dialog").locator(".nt-attachment img")).toBeVisible();
  expect(downloads).toBe(1);
  await btn(page, "取消").click();
  expect(historyReads).toBe(0);
  await expect(page.locator("details .nt-summary")).toHaveCount(0);
  await page.locator("details summary").click();
  await expect(page.locator("details .nt-summary")).toHaveCount(30);
  await btn(page, "查看更多").click();
  await expect(page.locator("details .nt-summary")).toHaveCount(31);
  await page.getByRole("button", { name: /昨天打卡/ }).click();
  await expect(page.getByRole("dialog")).toContainText(older.title);
  expect(historyReads).toBe(2);
});

test("a denied board read clears an active editor and cannot use the legacy route", async ({ page }) => {
  const { writes } = await mock(page, []);
  await page.goto("/notes");
  await btn(page, "新建便签").click();
  await page.getByLabel("写点什么…").fill("仅限当前身份的草稿");
  const requests: unknown[] = [];
  await page.route("**/rest/v1/rpc/list_note_board", route => {
    requests.push(route.request().postDataJSON().p_page);
    return route.fulfill({ status: 403, json: { code: "P0001", message: "unauthorized" } });
  });
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("main").getByRole("alert")).toBeVisible();
  expect(requests).toEqual([{ view: "board" }]);
  expect(writes).toHaveLength(0);
});

test("a missing database overload falls back to legacy notes and keeps folded history out of the DOM", async ({ page }) => {
  const rows = Array.from({ length: 1095 }, (_, i) => ({
    ...sample(), id: crypto.randomUUID(), archived: true, title: "过往" + i,
  }));
  await mock(page, [sample(), ...rows]);
  await page.route("**/rest/v1/rpc/list_note_board", route => route.request().postDataJSON().p_page ?
    route.fulfill({ status: 404, json: { code: "PGRST202", message: "missing overload" } }) : route.fallback());
  await page.goto("/notes");
  const summary = page.locator("details summary");
  await expect(summary).toContainText("1095");
  await expect(page.locator("details button")).toHaveCount(0);
  await summary.click();
  await expect(page.locator("details .nt-summary")).toHaveCount(30);
  await summary.click();
  await expect(page.locator("details button")).toHaveCount(0);
});

test("offline confirmation pauses unsent ticks and reconnects without repeating a recorded item", async ({page}) => {
  const note = sample();
  for (const row of note.items) delete row.by;
  const {writes, deliveries} = await mock(page, [note]);
  const gate = pauseRequest();
  let offline = false;
  await page.route("**/rest/v1/rpc/list_note_board", route => offline ?
    route.fulfill({status:503, json:{message:"temporary"}}) : route.fallback());
  let attempts = 0;
  await page.route("**/rest/v1/rpc/change_note", async route => {
    if (attempts++) return route.fallback();
    await gate.held;
    note.items[0].by = session.member_id;
    note.revision++;
    offline = true;
    return route.fulfill({status:503,json:{message:"lost response"}});
  });
  await page.goto("/notes");
  try {
    for (const item of note.items) await page.getByRole("checkbox",{name:item.text}).click();
  } finally { gate.release(); }
  await expect(btn(page, "重试")).toBeVisible();
  expect(attempts).toBe(1);
  offline = false;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect.poll(() => deliveries).toEqual([note.id]);
  expect(writes.map(w => w.item)).toEqual(["item-1","item-2","item-3","item-4"]);
  await expect(page.locator(".nt-summary")).toContainText("5/5");
});

function pauseRequest() {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  return { held, release };
}

for (const timing of ["during refresh", "second item fails", "family checks a different item", "later check on another device"]) {
  test("reverse my confirmed tick " + timing, async ({ page }) => {
    const note = sample();
    for (const row of note.items) delete row.by;
    const { writes } = await mock(page, [note]);
    const burst = timing === "second item fails";
    const concurrent = timing === "family checks a different item";
    const changed = timing === "later check on another device";
    const first = pauseRequest(), gate = pauseRequest();
    let blocked = false, attempts = 0;
    await page.route("**/rest/v1/rpc/list_note_board", async route => {
      if (!burst && !blocked && note.revision === 2) {
        blocked = true;
        await gate.held;
      }
      return route.fallback();
    });
    await page.route("**/rest/v1/rpc/change_note", async route => {
      expect(route.request().postDataJSON().p_data.revision).toBe(note.revision);
      attempts++;
      if (attempts === 1) await first.held;
      if (burst && attempts === 2) {
        blocked = true;
        await gate.held;
        return route.fulfill({ status: 503, json: { message: "temporary" } });
      }
      return route.fallback();
    });
    await page.goto("/notes");
    const a = page.getByRole("checkbox", { name: note.items[0].text });
    const b = page.getByRole("checkbox", { name: note.items[1].text });
    try {
      await a.click();
      if (burst) await b.click();
      first.release();
      await expect.poll(() => blocked).toBe(true);
      await expect(a).toBeEnabled();
      await expect(a).toBeChecked();
      await a.click();
      await expect(a).not.toBeChecked();
      if (concurrent) {
        note.items[1].by = otherMemberId;
        note.items[1].at = new Date().toISOString();
        note.revision++;
      }
      if (changed) {
        // The same member unchecked and rechecked the item elsewhere.
        note.revision += 2;
        note.items[0].at = new Date(Date.parse(note.items[0].at!) + 5000).toISOString();
      }
    } finally { first.release(); gate.release(); }
    if (changed) {
      await expect(page.getByRole("main").getByRole("alert")).toContainText("清单项已变化");
      await expect(a).toBeChecked();
      expect(writes).toHaveLength(1);
      return;
    }
    await expect.poll(() => writes.map(w => [w.item, w.checked])).toEqual(burst
      ? [["item-0", true], ["item-1", true], ["item-0", false]]
      : [["item-0", true], ["item-0", false]]);
    await expect(a).toBeEnabled();
    await expect(a).not.toBeChecked();
    if (burst || concurrent) await expect(b).toBeChecked();
    if (concurrent) expect(writes[1].revision).toBe(3);
    await expect(page.getByRole("main").getByRole("alert")).toHaveCount(0);
  });
}

for (const reply of ["confirmed", "lost"]) {
  test("a queued reversal suppresses an intermediate completion · " + reply, async ({ page }) => {
    const note = sample();
    delete note.items[3].by;
    const { deliveries } = await mock(page, [note]);
    const first = pauseRequest(), last = pauseRequest(), undo = pauseRequest();
    const order: string[] = [];
    await page.route("**/rest/v1/rpc/change_note", async route => {
      const { item, checked } = route.request().postDataJSON().p_data;
      order.push(item + (checked ? "+" : "-"));
      if (!checked) await undo.held;
      else if (item === "item-3") await first.held;
      else {
        await last.held;
        if (reply === "lost") {
          note.items[4].by = session.member_id;
          note.items[4].at = new Date().toISOString();
          note.completed_at = note.items[4].at;
          note.revision++;
          return route.fulfill({ status:503, json:{message:"reply lost"} });
        }
      }
      return route.fallback();
    });
    await page.goto("/notes");
    const a = page.getByRole("checkbox", { name:note.items[3].text });
    const b = page.getByRole("checkbox", { name:note.items[4].text });
    try {
      await a.click();
      await b.click();
      first.release();
      await expect.poll(() => order).toEqual(["item-3+", "item-4+"]);
      await a.click();
      await expect(a).not.toBeChecked();
      last.release();
      await expect.poll(() => order).toEqual(["item-3+", "item-4+", "item-3-"]);
      expect(deliveries).toHaveLength(0);
      await expect(btn(page, "撤销")).toHaveCount(0);
    } finally { first.release(); last.release(); undo.release(); }
    await expect.poll(() => note.completed_at).toBeNull();
    await expect(a).toBeEnabled();
    await expect(a).not.toBeChecked();
    await expect(b).toBeChecked();
    await expect(page.locator(".nt-progress")).toContainText("4 / 5");
    expect(deliveries).toHaveLength(0);
    await a.click();
    await expect(btn(page, "撤销")).toBeVisible();
    await expect.poll(() => deliveries).toEqual([note.id]);
  });
}

test("a failed completion refresh restores the shortcut and a lost undo reply is reconciled", async ({ page }) => {
  const note = sample();
  const { board, writes, deliveries } = await mock(page, [note]);
  const last = note.items[4];
  let fail = true, undos = 0;
  await page.route("**/rest/v1/rpc/list_note_board", route => {
    board.nonce = "r" + note.revision;
    if (fail && note.completed_at) return route.fulfill({ status:503, json:{message:"temporary"} });
    return route.fallback();
  });
  await page.route("**/rest/v1/rpc/change_note", route => {
    const { checked, revision } = route.request().postDataJSON().p_data;
    if (checked) return route.fallback();
    undos++;
    expect(revision).toBe(note.revision);
    delete last.by;
    delete last.at;
    note.completed_at = null;
    note.revision++;
    return route.fulfill({ status:503, json:{message:"reply lost"} });
  });
  await page.goto("/notes");
  const box = page.getByRole("checkbox", { name:last.text });
  await box.click();
  await expect(btn(page, "重试")).toBeVisible();
  expect(deliveries).toHaveLength(0);
  fail = false;
  await btn(page, "重试").click();
  await expect(page.locator(".nt-summaries")).toContainText("5/5");
  await expect(btn(page, "撤销")).toBeVisible();
  await expect.poll(() => deliveries).toEqual([note.id]);
  await btn(page, "撤销").click();
  await expect(box).toBeVisible();
  await expect(box).toBeEnabled();
  await expect(box).not.toBeChecked();
  await expect(page.getByRole("main").getByRole("alert")).toHaveCount(0);
  expect([writes.length, undos, deliveries.length]).toEqual([1,1,1]);
});

for (const result of ["confirmed", "offline", "private", "different actor", "new revision"]) {
  test("lost last tick response · " + result, async ({ page }) => {
    const note = sample();
    if (result === "private") note.audience = [];
    const { deliveries, writes } = await mock(page, [note]);
    const last = note.items[4];
    let attempts = 0, offline = false;
    await page.route("**/rest/v1/rpc/list_note_board", route => offline ?
      route.fulfill({ status: 503, json: { message: "temporary" } }) : route.fallback());
    await page.route("**/rest/v1/rpc/change_note", route => {
      if (attempts++) return route.fallback();
      last.by = result === "different actor" ? otherMemberId : session.member_id;
      last.at = new Date().toISOString();
      note.completed_at = last.at;
      note.revision += result === "new revision" ? 2 : 1;
      offline = result === "offline";
      return offline ? route.abort("failed") : route.fulfill({ status: 503, json: { message: "reply lost" } });
    });
    await page.goto("/notes");
    const box = page.getByRole("checkbox", { name: last.text });
    await box.click();
    if (result === "offline") {
      await expect(btn(page, "重试")).toBeVisible();
      expect(deliveries).toHaveLength(0);
      offline = false;
      await page.evaluate(() => window.dispatchEvent(new Event("online")));
    }
    await expect(page.locator(".nt-summaries")).toContainText("5/5");
    if (result === "different actor" || result === "new revision") {
      await expect(btn(page, "撤销")).toHaveCount(0);
      expect(deliveries).toHaveLength(0);
      expect(attempts).toBe(1);
      return;
    }
    const expected = result === "private" ? [] : [note.id];
    await expect(btn(page, "撤销")).toBeVisible();
    await expect.poll(() => deliveries).toEqual(expected);
    expect(attempts).toBe(1);
    await btn(page, "撤销").click();
    await expect(box).not.toBeChecked();
    expect(writes).toEqual([{ action: "tick", id: note.id, item: last.id, revision: 2, checked: false }]);
    expect(deliveries).toEqual(expected);
  });
}

test("a temporary notification error retries the outbox request without writing the tick twice", async ({ page }) => {
  const note = sample();
  const { writes, deliveries } = await mock(page, [note]);
  let calls = 0;
  await page.route("**/api/notes/notify", route => ++calls === 1
    ? route.fulfill({ status: 503, json: { ok: false } }) : route.fallback());
  await page.goto("/notes");
  await page.getByRole("checkbox", { name: note.items[4].text }).click();
  await expect.poll(() => deliveries).toEqual([note.id]);
  expect(calls).toBe(2);
  expect(writes).toHaveLength(1);
});

for (const scenario of ["temporary", "reply lost", "retry", "leave for chat", "switch identity"]) {
  test("five quick ticks with " + scenario, async ({ page, app, request }) => {
    const note = sample();
    for (const row of note.items) delete row.by;
    const { board, deliveries } = await mock(page, [note]);
    const leave = scenario === "leave for chat";
    if (leave) {
      app.makeMessages(1);
      await request.get("/chat");
    }
    if (leave) await page.route("**/rest/v1/rpc/list_note_board", route => route.request().postDataJSON().p_page ?
      route.fulfill({ status: 404, json: { code: "PGRST202", message: "legacy" } }) : route.fallback());
    else board.nonce = "board-1";
    const sent: string[] = [];
    const first = pauseRequest(), second = pauseRequest();
    await page.route("**/rest/v1/rpc/change_note", async route => {
      const { item, revision } = route.request().postDataJSON().p_data;
      sent.push(item);
      expect(revision).toBe(note.revision);
      if (sent.length === 1) await first.held;
      if (sent.length === 2) await second.held;
      if (item === "item-1") {
        if (sent.length === 2 && scenario === "reply lost") {
          note.items[1].by = session.member_id;
          note.revision++;
        }
        if ((sent.length === 2 && !leave) || (sent.length === 3 && scenario === "retry")) {
          return route.fulfill({ status: 503, json: { message: "temporary" } });
        }
      }
      await route.fallback();
    });
    await page.goto("/notes");
    try {
      for (const {text} of note.items) await page.getByRole("checkbox", {name:text}).click();
      await expect(page.locator("input:checked")).toHaveCount(5);
      await expect.poll(() => sent.length).toBe(1);
      if (leave) {
        await page.locator('.family-dock a[href="/chat"]').click();
        await expect(page.locator(".chat-scene .chat-dock")).toBeVisible();
      } else if (scenario === "switch identity") {
        await page.evaluate(() => {
          localStorage.removeItem("family-chat:session");
          window.dispatchEvent(new StorageEvent("storage", { key: "family-chat:session" }));
        });
        await expect(page.locator(".nt-board")).toHaveCount(0);
      }
      first.release();
      if (!leave && scenario !== "switch identity") {
        await expect.poll(() => sent.length).toBe(2);
        await expect(page.getByRole("checkbox", {name:note.items[0].text})).toBeEnabled();
      }
    } finally {
      first.release();
      second.release();
    }
    if (scenario === "switch identity") {
      await expect.poll(() => note.revision).toBe(2);
      expect(sent).toEqual(["item-0"]);
      return;
    }
    if (scenario === "retry") {
      await expect(page.getByRole("main").getByRole("alert")).toContainText("还有 1 项未同步");
      await expect.poll(() => note.revision).toBe(5);
      await expect(page.locator("input[aria-busy=true]")).toHaveCount(0);
      await btn(page,"重试").click();
    }
    await expect.poll(() => deliveries).toEqual([note.id]);
    expect(note.revision).toBe(6);
    const expected = note.items.map(i => i.id);
    if (scenario === "temporary" || scenario === "retry") expected.splice(1, 0, "item-1");
    if (scenario === "retry") expected.push("item-1");
    expect(sent).toEqual(expected);
    if (!leave) await expect(page.locator(".nt-summary")).toContainText("5/5");
  });
}

for (const scenario of ["paged", "legacy", "removed"]) {
  test("rollover retains the draft only for a verified owner · " + scenario, async ({ page }) => {
    const old = sample();
    const { board, writes } = await mock(page, [old]);
    const paged = scenario !== "legacy";
    if (paged) board.nonce = "first";
    let reads = 0;
    await page.route("**/rest/v1/rpc/list_note_board", route => {
      const query = route.request().postDataJSON().p_page;
      if (!paged && query) return route.fulfill({status:404, json:{code:"PGRST202", message:"legacy"}});
      if (query?.view !== "item") return route.fallback();
      expect(query.id).toBe(old.id);
      if (scenario === "removed") return route.fulfill({json:{notes:[], inbox:[]}});
      if (!reads++) return route.fulfill({status:503,json:{message:"temporary"}});
      return route.fulfill({json:{notes:[old], inbox:[]}});
    });
    await page.goto("/notes");
    await page.getByRole("button", {name:/更多操作 · 写作业打卡/}).click();
    await btn(page, "编辑").click();
    const field = page.getByLabel("清单项 1", {exact:true});
    await field.fill("未保存的原稿");
    old.archived = true;
    const next = {...sample(), id:itemB, day:"2026-12-26"};
    board.notes = paged ? [next] : [next,old];
    if (paged) Object.assign(board, {nonce:"second",history_count:1});
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    const dialog = page.getByRole("dialog");
    if (scenario === "removed") {
      await expect(dialog).toHaveCount(0);
      await expect(field).toHaveCount(0);
      expect(writes).toHaveLength(0);
      return;
    }
    if (paged) {
      await expect(dialog.getByRole("alert")).toContainText("草稿暂留");
      await expect(field).toHaveCount(0);
      await btn(page, "重试").click();
    }
    await expect(dialog).toContainText("这期已结束");
    await expect(field).toHaveValue("未保存的原稿");
    expect(writes).toHaveLength(0);
    await btn(page, "另存").click();
    await expect(dialog).toHaveCount(0);
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({audience:[], weekdays:[], pinned:false});
    expect(writes[0]).not.toHaveProperty("id");
    expect(writes[0]).not.toHaveProperty("revision");
    const items = writes[0].items as Note["items"];
    expect(items[0].text).toBe("未保存的原稿");
    expect(items[0].id).not.toBe(old.items[0].id);
    expect(items.every(i => !i.by)).toBe(true);
  });
}

for (const stage of ["preview", "paused", "photo picker", "access removed"]) {
  test("pending media at rollover · " + stage, async ({ page }) => {
    const old = sample();
    const { board, writes } = await mock(page, [old]);
    board.nonce = "today";
    const verify = pauseRequest();
    let checking = false, uploads = 0;
    await installSyntheticMic(page);
    await page.route("**/api/notes/media", route => {
      if (!route.request().headers()["content-type"].includes("multipart/form-data")) {
        return route.fulfill({ contentType: "image/png", body: testPng });
      }
      uploads++;
      return route.fulfill({ json: { file: crypto.randomUUID() + (stage === "photo picker" ? ".png" : ".webm") } });
    });
    await page.route("**/rest/v1/rpc/list_note_board", async route => {
      const query = route.request().postDataJSON().p_page;
      if (query.view !== "item") return route.fallback();
      expect(query.id).toBe(old.id);
      checking = true;
      await verify.held;
      const notes = stage === "access removed" ? [] : [{ ...old, archived: true }];
      return route.fulfill({ json: { notes, inbox: [] } });
    });
    await page.goto("/notes");
    await btn(page, "更多操作 · 写作业打卡").click();
    await btn(page, "编辑").click();
    const field = page.getByLabel("清单项 1", { exact: true });
    await field.fill("跨日草稿");
    const chooser = stage === "photo picker" ?
      (await Promise.all([page.waitForEvent("filechooser"), btn(page, "图片").click()]))[0] : null;
    const audio = page.locator(".nt-recorder audio");
    if (!chooser) {
      await btn(page, "录音").click();
      await btn(page, "开始录音").click();
      await expect(page.locator(".nt-clock")).toContainText("00:01");
      if (stage === "paused") await btn(page, "暂停").click();
      else {
        await btn(page, "停止").click();
        await expect(audio).toBeVisible();
      }
    }
    try {
      Object.assign(board, { nonce: "tomorrow", history_count: 1, notes: [{ ...old, id: itemB, day: "2026-12-26" }] });
      await page.evaluate(() => window.dispatchEvent(new Event("online")));
      await expect.poll(() => checking).toBe(true);
      await expect(field).toHaveCount(0);
      await expect(page.locator("audio")).toHaveCount(0);
      if (chooser) await chooser.setFiles({ name: "photo.png", mimeType: "image/png", buffer: testPng });
      expect(uploads).toBe(0);
    } finally { verify.release(); }
    if (stage === "access removed") {
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(page.locator("audio")).toHaveCount(0);
      expect(uploads).toBe(0);
      expect(writes).toHaveLength(0);
      return;
    }
    if (!chooser) {
      await expect(page.getByRole("dialog", { name: "录音试听" })).toBeVisible();
      await expect.poll(() => audio.evaluate(el => (el as HTMLAudioElement).readyState)).toBeGreaterThan(0);
      await btn(page, "插入便签").click();
    }
    await expect(page.locator(chooser ? ".nt-edit img" : ".nt-edit audio")).toBeVisible();
    await expect(field).toHaveValue("跨日草稿");
    expect(uploads).toBe(0);
    expect(writes).toHaveLength(0);
    await btn(page, "另存").click();
    await expect.poll(() => writes.length).toBe(1);
    expect(uploads).toBe(1);
    expect(writes[0]).toMatchObject({ action: "save_blocks", audience: [], weekdays: [] });
    expect(writes[0]).not.toHaveProperty("id");
    expect(writes[0].blocks).toContainEqual(expect.objectContaining({ type: chooser ? "image" : "audio" }));
  });
}

test("Xiaoya keeps the appended item when its source rolls over during preview", async ({page,app}) => {
  app.makeMessages(1);
  const old = sample();
  const {board,writes} = await mock(page,[old]);
  await page.goto("/chat");
  await btn(page,"和小芽说话").click();
  const input = page.getByRole("textbox");
  await input.fill("写作业打卡再加读一页书");
  await input.press("Enter");
  const added = page.getByLabel("清单项 6", {exact:true});
  await expect(added).toHaveValue("读一页书");
  await added.fill("读两页书");
  board.notes = [{...old, archived:true}, {...sample(),id:itemB,day:"2026-12-26"}];
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(btn(page,"另存")).toBeVisible();
  await expect(added).toHaveValue("读两页书");
  expect(writes).toHaveLength(0);
  await btn(page,"另存").click();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0]).toMatchObject({audience:[],weekdays:[]});
  expect(writes[0]).not.toHaveProperty("id");
  expect((writes[0].items as Note["items"])[5].text).toBe("读两页书");
});

for (const first of ["realtime", "HTTP", "realtime then revocation", "unrelated edit", "revocation with rollover"]) {
  test("archive hides stale content and reuses only reauthorized files · " + first, async ({ page, app }) => {
    const old = sample();
    const at = old.updated_at;
    const archive = { ...old, title:"昨天的作业", archived:true, completed_at:at,
      items:[{ text:"收好书本", id:"done", at, by:otherMemberId }],
      blocks:[{ type:"item",id:"done" },{ type:"image",id:"file-1",file:"old.png" }] };
    const notice = {id:archive.id,title:archive.title,at,read:false,actor:otherMemberId,total:1};
    const read = pauseRequest(), revalidate = pauseRequest();
    const topic = crypto.randomUUID();
    let details=0, media=0, changes=0, revoked=false, committed=false, subscribed=false, unrelated=false;
    await page.route("**/rest/v1/rpc/list_note_board", async route => {
      const { view, known } = route.request().postDataJSON().p_page;
      if (view==="activity") return route.fulfill({json:{rows:[{note:{...archive,total:1},at,actor:otherMemberId,unread:true}],next:null}});
      if (view==="item") {
        const snapshot = {notes:revoked?[]:[archive],inbox:committed || revoked ? []:[notice]};
        if (++details>=2) await revalidate.held;
        return route.fulfill({json:snapshot});
      }
      const nonce = revoked ? "revoked" : committed ? "read" : unrelated ? "edited" : "first";
      if (known) subscribed=true;
      if (known===nonce) return route.fulfill({json:{unchanged:true}});
      return route.fulfill({json:{topic,shares:{},notes:[],inbox:[],history_count:1,
        nonce,unread_count:committed || revoked ? 0:1}});
    });
    await page.route("**/rest/v1/rpc/change_note", async route => {
      expect(route.request().postDataJSON()).toMatchObject({p_action:"read",p_data:{id:archive.id}});
      changes++;
      await read.held;
      return route.fulfill({json:{}});
    });
    await page.route("**/api/notes/media", route => {
      media++;
      return route.fulfill({contentType:"image/png",body:testPng});
    });
    await page.goto("/notes?inbox=1");
    await expect.poll(() => subscribed).toBe(true);
    await page.locator(".nt-moment").click();
    const dialog = page.getByRole("dialog");
    const image = dialog.locator(".nt-attachment img");
    try {
      await expect(image).toBeVisible();
      await expect.poll(() => changes).toBe(1);
      // Revocation plus a new archive can leave the history count unchanged
      // and decrease the unread count by one, exactly like a successful read.
      unrelated = first === "unrelated edit";
      revoked = first === "revocation with rollover";
      committed = !unrelated && !revoked;
      if (first === "HTTP") read.release();
      else app.noteEvent(topic);
      await expect.poll(() => details).toBe(2);
      await expect(image).toHaveCount(0);
      await expect(dialog).not.toContainText(archive.title);
      await expect(dialog.getByRole("status")).toBeVisible();
      if (first === "realtime then revocation") {
        // A stale authorized reply is still outstanding at the next revocation.
        revoked = true;
        app.noteEvent(topic);
        await expect.poll(() => details).toBe(3);
      }
      revalidate.release();
      if (revoked) {
        await expect(dialog).toContainText("便签已不可用");
        await expect(image).toHaveCount(0);
        await expect(dialog).not.toContainText(archive.title);
        expect([changes,media]).toEqual([1,1]);
        return;
      }
      await expect(image).toBeVisible();
      await expect(dialog).toContainText(archive.title);
      expect([changes,media]).toEqual([1,1]);
      committed=true;
    } finally {
      read.release();
      revalidate.release();
    }
    await expect(page.locator(".family-header .chat-push-trigger")).toHaveCount(1);
    await expect(page.locator(".chat-notice-count")).toHaveCount(0);
    if (unrelated) await expect.poll(() => details).toBe(3);
    await expect(image).toBeVisible();
    expect([changes,media]).toEqual([1,1]);
    revoked=true;
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(image).toHaveCount(0);
    await expect(dialog).not.toContainText(archive.title);
    await expect.poll(() => details).toBe(unrelated ? 4 : 3);
    await expect(dialog).toContainText("便签已不可用");
    expect([changes,media]).toEqual([1,1]);
  });
}

test("one unread note shows one visible badge and the Japanese category fits at 360px", async ({ page }) => {
  await page.addInitScript(simulateDeviceLanguage, "ja");
  await page.setViewportSize({ width: 360, height: 740 });
  const { board } = await mock(page, [sample()]);
  board.unread_count = 1;
  await page.goto("/notes");
  await expect(page.locator(".chat-notice-count")).toHaveText("1");
  await expect(page.locator(".app-page > header button")).toHaveCount(0);
  await expect(page.locator(".chat-notice-trigger")).toHaveAccessibleName(/完了履歴 1/);
  const category = btn(page, "カテゴリー");
  await expect(category).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  expect(await category.evaluate(el => {
    const text = document.createRange();
    text.selectNodeContents(el);
    return text.getClientRects().length === 1 && el.scrollWidth <= el.clientWidth;
  })).toBe(true);
  if (process.env.NOTES_SHOTS) await page.screenshot({ path: "/tmp/nt-category-ja.png" });
});

test("a single status filter keeps its heading for screen readers without repeating the selected tab", async ({ page }) => {
  const complete = sample();
  complete.items[4].by = session.member_id;
  complete.items[4].at = complete.updated_at;
  complete.completed_at = complete.updated_at;
  await mock(page, [sample(), { ...complete, id: itemB, title: "阅读打卡" }]);
  await page.goto("/notes");
  const headings = page.locator(".nt-section h2");
  await expect(headings).toHaveCount(2);
  for (const name of ["未完成", "已完成"]) {
    await btn(page, name).click();
    await expect(btn(page, name)).toHaveAttribute("aria-pressed", "true");
    await expect(headings).toHaveCount(1);
    await expect(headings).toHaveAccessibleName(name + " 1");
    await expect(headings).toHaveClass(/sr-only/);
  }
  await btn(page, "全部").click();
  await expect(headings).toHaveCount(2);
  await expect(page.locator(".nt-section h2.sr-only")).toHaveCount(0);
});
