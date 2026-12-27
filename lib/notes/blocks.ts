import { newRow, type NoteBlock, type NoteDraft, type NoteItem, type NoteMedia } from "./model";

export type EditorBlock = Exclude<NoteBlock, NoteMedia | {type:"item"}>
  | ({type:"item"} & NoteItem) | (NoteMedia & { pending?: Blob });

export const paragraph = (text = ""): EditorBlock => ({ type:"text",id:crypto.randomUUID(),text });
export const checklistItem = (text = ""): EditorBlock => ({ type:"item",...newRow(text) });

// Preserve the server's authoritative tick state. Older notes have no layout,
// and Xiaoya may have appended items after the last stored block.
export function orderedBlocks(draft: NoteDraft): EditorBlock[] {
  const items = new Map(draft.items.map(item => [item.id,item]));
  const blocks: EditorBlock[] = [];
  if (!draft.blocks?.length && draft.body) blocks.push({type:"text",id:"body",text:draft.body});
  for (const b of draft.blocks ?? []) {
    if (b.type!=="item") blocks.push(b);
    else {
      const item = items.get(b.id);
      if (item) blocks.push({type:"item",...item});
      items.delete(b.id);
    }
  }
  for (const item of items.values()) blocks.push({type:"item",...item});
  return blocks;
}

export function editorBlocks(draft: NoteDraft): EditorBlock[] {
  const blocks = orderedBlocks(draft).map(b=>b.id==="body" ? paragraph(draft.body) : b);
  return blocks.length ? blocks : [draft.kind==="text" ? paragraph() : checklistItem()];
}

export function appendAfter(rows: EditorBlock[], anchor: string | undefined, added: EditorBlock[]) {
  const at = rows.findIndex(b=>b.id===anchor);
  if (at<0) return [...rows,...added];
  return [...rows.slice(0,at+1),...added,...rows.slice(at+1)];
}

export function templateItems(template: NoteDraft) {
  return template.items.filter(i=>i.text.trim()).map(i=>checklistItem(i.text));
}

export function undoInsert(rows: EditorBlock[], added: EditorBlock[]) {
  // Edited rows have a new object identity and belong to the user now.
  return rows.filter(row=>!added.includes(row));
}

export function privateCopy(note: NoteDraft): NoteDraft {
  const mapped = new Map(note.items.map(i=>[i.id,newRow(i.text)]));
  return {
    sourceNoteId:note.id,kind:note.kind,title:note.title,body:note.body,items:[...mapped.values()],
    blocks:note.blocks?.map<NoteBlock>(b=>b.type==="item" ? {type:"item",id:mapped.get(b.id)!.id} : {...b,id:crypto.randomUUID()}),
    category:note.category,sticker:note.sticker,color:note.color,
    audience:[],weekdays:[],pinned:false,notify:true,
  };
}

export async function composeDraft(draft: NoteDraft, rows: EditorBlock[], upload: (file: Blob)=>Promise<string>) {
  const blocks: NoteBlock[] = [];
  const items: NoteItem[] = [];
  const lines: string[] = [];
  for (const row of rows) {
    if (row.type==="item") {
      if (!row.text.trim()) continue;
      items.push({id:row.id,text:row.text});
      blocks.push({type:"item",id:row.id});
    } else if (row.type==="text") {
      if (!row.text.trim()) continue;
      lines.push(row.text);
      blocks.push(row);
    } else {
      const file = row.pending ? await upload(row.pending) : row.file;
      blocks.push({type:row.type,id:row.id,file,seconds:row.seconds});
    }
  }
  const kind = draft.kind==="template" ? "template" : items.length ? "list" : "text";
  const simple = kind==="template" || (!draft.blocks?.length && (!draft.id || draft.kind===kind) &&
    (blocks.every(b=>b.type==="item") ||
     (blocks.length===1 && blocks[0].type==="text" && (!blocks[0].style || blocks[0].style==="plain"))));
  return {...draft,kind,items,body:lines.join("\n"),blocks:simple?[]:blocks,writeBlocks:!simple,
    weekdays:kind==="list"?draft.weekdays:[]} satisfies NoteDraft;
}
