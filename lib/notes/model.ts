import type { FamilyMember } from "@/types/member";

export type Sticker = "" | "bag" | "trip" | "sprout" | "berry" | "book" | "cat";
export interface NoteItem { id: string; text: string; by?: string; at?: string }
export type NoteMedia = { type: "image" | "audio"; id: string; file: string; seconds?: number };
export type NoteBlock = { type: "text"; id: string; text: string; style?: "plain" | "heading" | "bold" }
  | { type: "item"; id: string } | NoteMedia;
export interface NoteDraft {
  blocks?: NoteBlock[];
  // Editor-only source for previewing the author's own copy before its first save.
  sourceNoteId?: string;
  writeBlocks?: boolean;
  id?: string;
  revision?: number;
  kind: "text" | "list" | "template";
  title: string;
  body: string;
  items: NoteItem[];
  audience: string[] | null;
  weekdays: number[];
  category: string;
  color: number;
  sticker: Sticker;
  pinned: boolean;
  notify: boolean;
}
export interface Note extends NoteDraft {
  id: string;
  revision: number;
  author_id: string;
  day: string;
  zone: string;
  archived: boolean;
  missed_days?: string[];
  completed_at: string | null;
  updated_at: string;
}
export interface Completion {
  id: string;
  title: string;
  actor: string;
  at: string;
  total: number;
  read: boolean;
}
export interface Share { id: string; title: string; total: number; done: number }
export interface NoteBoard {
  mixed_notes?: boolean;
  nonce?: string;
  unread_count?: number;
  history_count?: number;
  history_categories?: string[];
  topic: string;
  notes: Note[];
  inbox: Completion[];
  shares: Record<string, Share>;
}
export interface NoteSummary {
  id: string;
  title: string;
  sticker: Sticker;
  day: string;
  total: number;
  checked: number;
  missed?: number;
}
export interface ActivityRow extends Omit<CompletionActivity, "note"> {
  note: Pick<NoteSummary, "id" | "title" | "sticker" | "total">;
}
export type NoteCursor = { date: string; id: string };
export interface NotePage<T> {
  rows: T[];
  next: NoteCursor | null;
}
export const noteUnreadCount = (board: NoteBoard) => board.unread_count ?? board.inbox.filter(n => !n.read).length;
export type NoteChange =
  | { action: "save"; data: NoteDraft }
  | { action: "read"; data: { id?: string } }
  | { action: "tick"; data: { id: string; revision: number; item: string; checked: boolean } }
  | { action: "share"; data: { id: string; revision: number; targets: string[] } }
  | { action: "delete"; data: { id: string; revision: number } };
export const newRow = (text = ""): NoteItem => ({ id: crypto.randomUUID(), text });
export const newDraft = (kind: NoteDraft["kind"]): NoteDraft => ({
  kind, title: "", body: "", items: kind === "text" ? [] : [newRow()],
  audience: [], weekdays: [], category: "", color: 0, sticker: "", pinned: false, notify: true,
});
export function fromTemplate(template: NoteDraft, kind: "list" | "template" = "list"): NoteDraft {
  return { ...newDraft(kind), title: template.title, color: template.color, sticker: template.sticker,
    category: template.category, items: template.items.filter(i => i.text.trim()).map(i => newRow(i.text)) };
}
export function readers(draft: NoteDraft, members: FamilyMember[], author: string) {
  return members.filter(m => m.status === "active" && m.id !== author &&
    (draft.audience === null || draft.audience.includes(m.id)));
}
export function done(n: NoteDraft) {
  return n.items.length > 0 && n.items.every(i => !!i.by);
}

export function sameTickTarget(before: Pick<Note, "id" | "day" | "author_id">, current: Note | undefined, original: NoteItem): boolean {
  if (!current || current.archived || current.kind !== "list" || current.id !== before.id ||
      current.day !== before.day || current.author_id !== before.author_id) return false;
  const item = current.items.find(row => row.id === original.id);
  return !!item && item.text === original.text && item.by === original.by && item.at === original.at;
}

// Only for an undo queued after our successful check, before its timestamp
// arrived. Each tick advances the revision once. A save preserves an unchanged
// item's stamp, and checking it again requires an uncheck AND a new check.
export function confirmedTickStamp(predicted: Note, current: Note, original: NoteItem, memberId: string) {
  const actual = current.items.find(row => row.id === original.id);
  if (original.by !== memberId || original.at || !actual?.at ||
      !sameTickTarget(predicted, current, { ...original, at: actual.at })) return;
  const delta = current.revision - predicted.revision;
  if (delta < 0) return;
  if (delta <= 1) return actual;
  // Each other previously unchecked row that now has a check accounts for
  // at least one distinct intervening revision. Unexplained changes fail closed.
  const unchecked = new Set(predicted.items.filter(row => !row.by && row.id !== original.id).map(row => row.id));
  const otherChecks = current.items.filter(row => row.by && row.at && unchecked.has(row.id)).length;
  if (delta - otherChecks < 2) return actual;
}

export interface CompletionActivity {
  note: Note;
  at: string;
  actor: string;
  unread: boolean;
  lastItem?: string;
}

// Only the timeline includes our own completions. Badges and read receipts use the server inbox.
export function completionActivity(board: Pick<NoteBoard, "notes" | "inbox">, memberId: string) {
  const inbox = new Map(board.inbox.map(entry => [entry.id, entry]));
  const events: CompletionActivity[] = [];
  for (const note of board.notes) {
    if (note.kind !== "list" || !done(note)) continue;
    const notice = inbox.get(note.id);
    const at = notice?.at ?? note.completed_at;
    if (!at) continue;
    const timestamp = Date.parse(at);
    if (!Number.isFinite(timestamp)) continue;

    // change_note stamps the final tick and the occurrence together, regardless of item order.
    const last = note.items.find(item => item.at === at)
      ?? note.items.find(item => item.at && Date.parse(item.at) === timestamp);
    if (!notice && last?.by !== memberId) continue;
    events.push({
      note, at, actor: notice?.actor ?? memberId,
      unread: !!notice && !notice.read, lastItem: last?.text,
    });
  }
  return events.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

export function savePayload(d: NoteDraft) {
  return {
    id: d.id, revision: d.revision, title: d.title.trim(), kind: d.kind, body: d.body.trim(),
    ...(d.blocks?.length || d.writeBlocks ? {blocks:d.blocks ?? []} : {}),
    color: d.color, sticker: d.sticker, category: d.category.trim(), pinned: d.pinned, notify: d.notify,
    audience: d.kind === "template" ? [] : d.audience ?? "all",
    weekdays: d.kind === "list" ? d.weekdays : [],
    zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    items: d.items.filter(i => i.text.trim()).map(i => ({ id: i.id, text: i.text.trim() })),
  };
}
