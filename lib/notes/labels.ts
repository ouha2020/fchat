import type { Language } from "@/lib/entryLanguage";

export const noteLabel = {
  zh: { name: "便签", inbox: "完成通知", shared: "分享了便签", open: "打开便签", completed: "已完成", empty: "便签已不可用" },
  ja: { name: "メモ", inbox: "完了のお知らせ", shared: "メモを共有しました", open: "メモを開く", completed: "完了", empty: "このメモは表示できません" },
  en: { name: "Notes", inbox: "Completed lists", shared: "Shared a note", open: "Open note", completed: "Done", empty: "Note unavailable" },
} satisfies Record<Language, Record<string, string>>;
