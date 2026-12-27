import { describe, expect, it } from "vitest";
import { appendAfter, checklistItem, composeDraft, editorBlocks, paragraph, privateCopy, templateItems, undoInsert, type EditorBlock } from "@/lib/notes/blocks";
import { newDraft, newRow, savePayload } from "@/lib/notes/model";
import { templates } from "@/lib/notes/templates";

describe("mixed note content",()=>{
  const never=async()=>{throw new Error("Unexpected media upload")};
  it("inserts without replacing the draft or copying a template's privacy, checks or title",async()=>{
    const preset={...templates("zh")[0],audience:null};
    preset.items[0].by="other";
    const draft={...newDraft("text"),title:"Weekend",body:"Meet at nine"};
    const first=editorBlocks(draft)[0];
    const old={...newRow("already packed"),type:"item" as const,by:"me"};
    const media={type:"image" as const,id:"photo",file:"local.jpg"};
    const last=paragraph("See you!");
    const original=[first,old,media,last];
    const inserted=templateItems(preset);
    const result=appendAfter(original,old.id,inserted);
    expect(result).toEqual([first,old,...inserted,media,last]);
    expect(undoInsert(result,inserted)).toEqual(original);
    expect(inserted[0]).not.toHaveProperty("by");
    expect(inserted[0].id).not.toEqual(preset.items[0].id);
    const saved=await composeDraft(draft,result,never);
    expect(saved).toMatchObject({kind:"list",title:"Weekend",body:"Meet at nine\nSee you!",audience:[]});
    expect(savePayload(saved).items[0]).toEqual({id:old.id,text:old.text});
    expect(editorBlocks(saved).map(b=>b.id)).toEqual(result.map(b=>b.id));
    expect(privateCopy(saved).items[0].id).not.toBe(old.id);
  });
  it("appends at the end without focus and preserves edited additions on undo",()=>{
    const original=paragraph("kept"),from=checklistItem("milk");
    const result=appendAfter([original],undefined,[from]);
    expect(result[0]).toBe(original);
    const changed={...from,text:"oat milk"};
    expect(undoInsert([original,changed],[from])).toEqual([original,changed]);
  });
  it("keeps audio order, only uploads new blobs and does not put local data on the wire",async()=>{
    const blob=new Blob(["local"]);
    const incoming: EditorBlock[]=[
      {id:"1",type:"audio",file:"a.webm",seconds:2},paragraph("caption"),
      {id:"2",type:"audio",pending:blob,file:"",seconds:60},
    ];
    const calls:Blob[]=[];
    const data=savePayload(await composeDraft(newDraft("text"),incoming,async b=>{calls.push(b);return "b.webm"}));
    expect(calls).toEqual([blob]);
    expect(data.blocks?.map(b=>b.type)).toEqual(["audio","text","audio"]);
    expect(data.blocks?.[2]).toEqual({id:"2",type:"audio",file:"b.webm",seconds:60});
    expect(JSON.stringify(data)).not.toContain("pending");
  });
  it("preserves old list-only writes and appends assistant items to a mixed note",async()=>{
    const draft=templates("zh")[1];
    const old=await composeDraft(draft,editorBlocks(draft),never);
    expect(old.writeBlocks).toBe(false);
    const mixed=await composeDraft(draft,[paragraph("first"),...editorBlocks(draft)],never);
    const extra=newRow("also bring");
    expect(editorBlocks({...mixed,items:[...mixed.items,extra]}).at(-1)).toMatchObject(extra);
  });
});
