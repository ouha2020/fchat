import type { Language } from "@/lib/entryLanguage";

const strings = {
  all: ["全部", "すべて", "All"],
  shopping: ["购物", "買い物", "Shopping"],
  daily: ["日常", "日常", "Daily"],
  travel: ["出游", "お出かけ", "Trips"],
  category: ["分类", "カテゴリー", "Category"],
  custom: ["自定义", "その他", "Custom"],
  new: ["新建便签", "メモを作成", "New note"],
  edit: ["编辑", "編集", "Edit"],
  view: ["查看便签", "メモを見る", "View note"],
  emptyTitle: ["还没有便签", "まだメモがありません", "No notes yet"],
  empty: ["写张便签，或从清单模板开始", "メモを書くか、リストのテンプレートを選ぼう", "Write a note or start with a checklist template"],
  missing: ["没有找到便签", "メモが見つかりません", "No matching notes"],
  search: ["搜索便签", "メモを検索", "Search notes"],
  text: ["文字", "テキスト", "Text"],
  list: ["清单", "リスト", "List"],
  title: ["标题（选填）", "タイトル（任意）", "Title (optional)"],
  body: ["写点什么…", "メモを書く…", "Write something…"],
  item: ["清单项", "項目", "Item"],
  add: ["添加一项", "項目を追加", "Add item"],
  remove: ["移除", "削除", "Remove"],
  save: ["保存", "保存", "Save"],
  discard: ["放弃未保存的修改？", "変更を破棄しますか？", "Discard unsaved changes?"],
  cancel: ["取消", "キャンセル", "Cancel"],
  invalid: ["请填写内容和有效的清单项", "内容と項目を確認してください", "Check your note and list items"],
  error: ["便签暂时无法同步，请重试", "メモを同期できません。再試行してください", "Notes could not sync. Please retry."],
  denied: ["便签已更新或不可访问，请重新打开", "メモが更新されたか、アクセスできません。開き直してください", "Note changed or unavailable. Reopen it to continue."],
  emptyInbox: ["还没有完成通知", "完了のお知らせはありません", "No completed lists yet"],
  readAll: ["全部已读", "すべて既読にする", "Mark all read"],
  last: ["勾选了最后一项", "が最後の項目をチェックしました", "checked the last item"],
  notified: ["已在便签中通知家人", "メモに完了のお知らせを追加しました", "Completion added to their inbox"],
  undo: ["撤销", "元に戻す", "Undo"],
  pending: ["未完成", "未完了", "To do"],
  past: ["往期记录", "過去の記録", "History"],
  more: ["更多操作", "その他の操作", "More actions"],
  pin: ["置顶", "固定する", "Pin"],
  unpin: ["取消置顶", "固定を解除", "Unpin"],
  delete: ["删除", "削除", "Delete"],
  confirmDelete: ["删除这张便签及其往期记录？聊天分享也会失效。", "過去の記録も含めて削除しますか？チャットでの共有も終了します。", "Delete this note and its history? Chat shares will also expire."],
  duplicate: ["复制为私人便签", "自分用にコピー", "Make a private copy"],
  private: ["仅自己", "自分だけ", "Only me"],
  scope: ["可见范围", "公開範囲", "Visible to"],
  everyone: ["全家可见", "家族全員", "Everyone"],
  selected: ["指定家人", "指定した家族", "Selected members"],
  selectHint: ["创建者始终可见。家人可勾选和撤销自己的勾选。", "作成者は常に閲覧できます。家族は自分のチェックを変更できます。", "The author always has access. Members may undo their own checks."],
  author: ["创建者", "作成者", "Author"],
  reminder: ["全部完成后通知其他可见家人", "全項目の完了を共有相手に通知", "Notify other readers when all items are done"],
  repeat: ["重复打卡", "繰り返し", "Repeat"],
  never: ["不重复", "繰り返さない", "Once"],
  every: ["每天", "毎日", "Every day"],
  weekday: ["工作日", "平日", "Weekdays"],
  choose: ["指定星期", "曜日を選択", "Choose days"],
  days: ["一 二 三 四 五 六 日", "月 火 水 木 金 土 日", "Mo Tu We Th Fr Sa Su"],
  notify: ["完成后通知", "完了時に通知", "On completion, notify"],
  share: ["分享到聊天", "チャットで共有", "Share in chat"],
  shareHint: ["下列家人将收到可查看最新进度的卡片", "次の家族に進捗を確認できるカードを送ります", "Send a live progress card to these members"],
  sharePrivate: ["请先选择可见家人并保存", "まず公開範囲を選択して保存してください", "Choose who can view this note and save first"],
  shared: ["已分享到聊天", "チャットで共有しました", "Shared in chat"],
  templates: ["清单模板", "テンプレート", "Templates"],
  myTemplates: ["我的模板", "マイテンプレート", "My templates"],
  newTemplate: ["自定义模板", "テンプレートを作成", "New template"],
  templateTitle: ["模板名称", "テンプレート名", "Template name"],
  saveTemplate: ["另存为模板", "テンプレートとして保存", "Save as template"],
  insert: ["使用", "使う", "Use"],
  color: ["纸张颜色", "用紙の色", "Paper color"],
  colors: ["奶油黄 薄荷绿 晴空蓝 蜜桃粉 香芋紫 白色", "クリーム ミント 空色 ピーチ ラベンダー 白", "Cream Mint Sky Peach Lilac White"],
  sticker: ["贴纸", "ステッカー", "Sticker"],
  stickers: ["无 购物袋 小芽 露营 团子猫 小番茄 作业本", "なし 買い物 こえだ キャンプ 猫 トマト ノート", "None Groceries Sprout Camping Cat Tomato Homework"],
  assistant: ["小芽 · 便签", "アシスタント・メモ", "Assistant · Notes"],
  preview: ["确认后保存，不会发送到聊天", "確認後に保存します。チャットには送信しません", "Confirm to save. Nothing will be sent to chat."],
  unknown: ["请确认家人、模板或便签名称", "家族、テンプレート、メモの名前を確認してください", "Check the member, template or note name"],
  retry: ["重试", "再試行", "Retry"],
  detail: ["查看全部", "すべて表示", "Show all"],
  less: ["收起", "閉じる", "Show less"],
} satisfies Record<string, [string, string, string]>;

export type Copy = Record<keyof typeof strings, string>;
const localize = (index: number) =>
  Object.fromEntries(Object.entries(strings).map(([k, values]) => [k, values[index]])) as Copy;
export const noteCopy = { zh: localize(0), ja: localize(1), en: localize(2) } satisfies Record<Language, Copy>;
export const categories = ["shopping", "daily", "travel"] as const;
export function categoryLabel(category: string, l: Copy) {
  return categories.find(k => k === category) ? l[category as typeof categories[number]] : category;
}
export function schedule(days: number[], l: Copy) {
  if (!days.length) return l.never;
  if (days.length === 7) return l.every;
  if (days.join() === "1,2,3,4,5") return l.weekday;
  return days.map(d => l.days.split(" ")[d-1]).join(" · ");
}
