import type { Language } from "../entryLanguage";
import { newDraft, newRow, type NoteDraft, type Sticker } from "./model";

type Pattern = [Sticker, number, string, string, string, string];
const patterns: Pattern[] = [
  ["bag", 0, "shopping", "每周采购|鲜牛奶 2 盒|鸡蛋 1 盒|全麦吐司|当季水果|时令蔬菜|酸奶", "毎週の買い物|牛乳 2 本|卵 1 パック|食パン|旬の果物|季節の野菜|ヨーグルト", "Weekly groceries|Milk|Eggs|Whole wheat bread|Fresh fruit|Vegetables|Yogurt"],
  ["sprout", 1, "daily", "上学前检查|水壶|手帕和纸巾|联络本|作业本|体操服", "登校前の確認|水筒|ハンカチとティッシュ|連絡帳|宿題|体操服", "Before school|Water bottle|Tissues|School planner|Homework|Gym kit"],
  ["trip", 2, "travel", "旅行打包|证件和车票|换洗衣物|洗漱用品|充电器|常用药|折叠伞|垃圾袋", "旅行の持ち物|身分証と切符|着替え|洗面用具|充電器|常備薬|折りたたみ傘|ゴミ袋", "Packing list|ID and tickets|Clothing|Toiletries|Chargers|Medicine|Umbrella|Trash bags"],
  ["cat", 3, "daily", "猫咪日常|换干净的水|添猫粮|清理猫砂|陪它玩一会儿", "猫のお世話|水を替える|ごはん|トイレ掃除|一緒に遊ぶ", "Cat care|Fresh water|Food|Clean litter box|Playtime"],
  ["berry", 4, "shopping", "周末备菜|检查冰箱余量|列下周的菜单|买肉和蔬菜|分装冷冻|准备早餐", "週末の作り置き|冷蔵庫を確認|献立を決める|食材を買う|小分けで冷凍|朝食の準備", "Meal prep|Check fridge|Plan meals|Buy ingredients|Freeze portions|Prep breakfasts"],
  ["book", 2, "daily", "写作业打卡|核对今天的作业|写完语文作业|写完数学作业|检查并订正|把作业放进书包", "宿題チェック|今日の宿題を確認|国語|算数|見直しと直し|ランドセルに入れる", "Homework checklist|Check assignments|Finish reading|Finish math|Review and correct|Pack school bag"],
  ["sprout", 1, "daily", "阅读打卡|安静读 15 分钟|挑一本喜欢的书|讲讲最喜欢的一段", "読書チェック|本を選ぶ|15分読む|好きなところを話す", "Reading checklist|Choose a book|Read for 15 minutes|Share a favorite part"],
  ["cat", 4, "daily", "睡前打卡|收好玩具和书本|准备明天的衣服|刷牙洗脸|说晚安，关灯睡觉", "おやすみチェック|お片付け|明日の服|歯磨きと洗顔|おやすみ", "Bedtime checklist|Put toys away|Set out clothes|Brush teeth|Say goodnight"],
];
export function templates(language: Language): NoteDraft[] {
  return patterns.map(([sticker, color, category, zh, ja, en]) => {
    const [title, ...lines] = ({ zh, ja, en })[language].split("|");
    return { ...newDraft("list"), title, sticker, color, category, items: lines.map(newRow) };
  });
}
