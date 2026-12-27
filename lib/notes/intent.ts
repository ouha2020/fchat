import type { Language } from "../entryLanguage";

// Only called after the composer has routed a draft to Xiaoya. Timed reminders
// and existing calendar commands continue through the schedule parser.
export function isNoteRequest(text: string) {
  if (/提醒|日程|リマインド|予定|\b(remind|schedule)\b/i.test(text)) return false;
  return /便签|清单|打卡|^(?:帮我)?(?:记一下|记下来|记下|记个)|(?:作业|阅读|睡前).*(?:完成了吗|完成了没)|メモ|チェックリスト|チェック表|\b(?:notes?|checklist|shopping list)\b/i.test(text)
    || /^(?:(?:今天|明天|周末)?买|用.+模板|.*テンプレート|use .+template|買い物|(?:today |tomorrow )?buy )/i.test(text);
}
export const noteExamples: Record<Language, string[]> = {
  zh: ["打开便签","记一下，团子吃过晚饭了","明天买牛奶、鸡蛋和吐司","用每周采购模板，再加一袋大米","打开今天没完成的便签"],
  ja: ["メモを開いて","メモ：猫は夕ご飯を食べました","買い物：牛乳、卵、食パン","毎週の買い物テンプレートに米を追加","未完了のメモ"],
  en: ["Open notes","Note: The cat had dinner","Buy milk, eggs and bread","Use weekly groceries template, add rice","Show unfinished notes"],
};
