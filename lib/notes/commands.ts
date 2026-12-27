import type { Language } from "../entryLanguage";
import type { FamilyMember } from "@/types/member";
import { done, fromTemplate, newDraft, newRow, type NoteDraft, type Note } from "./model";
import { templates } from "./templates";
import { noteCopy } from "./copy";

export type Result =
  | { kind: "open"; url: "/notes" | "/notes?pending=1" }
  | { kind: "results"; notes: Note[] }
  | { kind: "preview"; draft: NoteDraft }
  | { kind: "unknown" };

const normalize = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[\s，,。!！?？：:、]/gu,"");
function split(text: string) {
  return text.split(/[,，、\n和及]|(?:\s+and\s+)/i).map(s => s.trim()).filter(Boolean);
}
export function noteCommand(raw: string, language: Language, me: string, members: FamilyMember[], notes: Note[]): Result {
  const text = raw.trim().replace(/[。！？!?]+$/u,"");
  const key = normalize(text);
  const unknown = {kind:"unknown"} as const;
  const live = notes.filter(n => !n.archived && n.kind!=="template");
  const patterns = [...notes.filter(n => n.kind==="template" && n.author_id===me), ...templates(language)];
  const preview = (draft: NoteDraft): Result => draft.items.length>80 ? unknown : { kind:"preview", draft };
  if (/^(?:打开(?:家庭)?便签|便签|メモを開いて|open ?notes?)$/i.test(key)) return {kind:"open",url:"/notes"};
  if (/没完成|未完成|未完了|unfinished/i.test(text)) return {kind:"open",url:"/notes?pending=1"};
  const body = text.replace(/^(?:(?:帮我)?(?:记一下|记下来|记下|记个便签|新建便签|写便签|便签)|メモ|(?:take a |create (?:a )?)?note\b)[\s:：,，]*/iu,"").trim();
  if (body!==text && body.length && body.length<=5000) return preview({...newDraft("text"),body});
  if (/^用.+模板|テンプレート|^use .+template/i.test(text)) {
    const parts = text.split(/模板|テンプレート|template/i);
    const name = normalize(parts[0].replace(/^(?:用|use\s+)/i,""));
    const matches = patterns.filter(n => normalize(n.title)===name);
    if (matches.length!==1) return unknown;
    const draft = fromTemplate(matches[0]);
    const extra = parts[1].replace(/^[ ,，、]*(?:再?加上?|add\s+|に)/i,"").replace(/を追加$/u,"");
    const existing = new Set(draft.items.map(i => normalize(i.text)));
    for (const item of split(extra)) {
      if (!existing.has(normalize(item))) draft.items.push(newRow(item));
      existing.add(normalize(item));
    }
    return preview(draft);
  }
  const shopping = /^(今天|明天|周末|today |tomorrow )?(?:买|买菜|购物清单[:：]|買い物[:：]|buy\s+|shopping list[:：])(.+)/i.exec(text);
  if (shopping) return preview({ ...newDraft("list"), title:(shopping[1] ?? "")+noteCopy[language].shopping,
    items:split(shopping[2]).map(newRow),sticker:"bag",category:"shopping" });
  const add = /^(.+?)(?:再?加上?|に追加[:：])(.+)$/.exec(text);
  const englishAdd = /^add (.+) to (.+)$/i.exec(text);
  if (add || englishAdd) {
    const name = normalize(add?.[1] ?? englishAdd![2]);
    const matches = live.filter(n => n.author_id===me && n.kind==="list" &&
      (normalize(n.title)===name || (name==="购物清单" && n.category==="shopping")));
    if (matches.length!==1) return unknown;
    const n = matches[0];
    return preview({...n,items:[...n.items,...split(add?.[2] ?? englishAdd![1]).map(newRow)]});
  }
  if (/^(?:看看|查看|打开|show |open )|完成了吗|完成了没|進捗/i.test(text)) {
    const candidates = live.filter(n => (n.title && key.includes(normalize(n.title))) ||
      (n.title.includes("作业") && key.includes("作业")));
    const person = members.find(m => key.includes(normalize(m.nickname)));
    const results = person ? candidates.filter(n => n.author_id===person.id || n.audience===null || n.audience.includes(person.id)) : candidates;
    return results.length ? {kind:"results",notes:results} : unknown;
  }
  if (/打卡|チェック表|checklist/i.test(text)) {
    const matches = patterns.filter(n => key.includes(normalize(n.title)) ||
      ["作业","阅读","睡前"].some(x => n.title.includes(x) && text.includes(x)));
    if (matches.length!==1) return unknown;
    const draft = fromTemplate(matches[0]);
    const target = /^给(.+?)(?:每天|工作日|创建|建立|新建)/.exec(text);
    if (text.startsWith("给") && !target) return unknown;
    if (target) {
      const selected = members.filter(m => m.nickname===target[1] && m.status==="active");
      if (selected.length!==1) return unknown;
      if (selected[0].id!==me) draft.audience=[selected[0].id];
    }
    if (/每天|毎日|daily/i.test(text)) draft.weekdays=[1,2,3,4,5,6,7];
    if (/工作日|平日|weekdays/i.test(text)) draft.weekdays=[1,2,3,4,5];
    return preview(draft);
  }
  if (/^(?:新建|创建|建立)?清单[：:]/u.test(text)) return preview({
    ...newDraft("list"),items:split(text.replace(/^.*?[：:]/u,"")).map(newRow),
  });
  return unknown;
}

export function progress(note: Note, completed: string) {
  return note.kind==="text" ? "" : (done(note) ? completed+" " : "")+
    note.items.filter(i => !!i.by).length+" / "+note.items.length;
}
