export type Language = "zh" | "ja" | "en";

export const LANGUAGE_OPTIONS: { value: Language; label: string }[] = [
  { value: "zh", label: "中文" },
  { value: "ja", label: "日本語" },
  { value: "en", label: "English" },
];

const STORAGE_KEY = "family-chat:language";

export const ENTRY_ZH = {
  envTitle: "尚未配置 Supabase",
  envBody:
    "请将 .env.local.example 复制为 .env.local，并填写 NEXT_PUBLIC_SUPABASE_URL 和 NEXT_PUBLIC_SUPABASE_ANON_KEY，再在 Supabase 后台执行 supabase/schema.sql。",
  welcomeExisting: "你已创建过家庭，正在进入家人聊天室。",
  appTitle: "Family Chat",
  welcomeTagline: "让家人更近一点",
  welcomeChoose: "请选择进入方式",
  welcomeLogin: "邮箱登录",
  welcomeLoginHint: "已有账号，或继续创建家庭",
  welcomeJoin: "用家庭代码加入",
  welcomeJoinHint: "输入家人给的代码，无需注册",
  welcomeCreateHint: "收到邀请邮件？",
  welcomeCreateNew: "创建新家庭",
  welcomeChat: "家庭聊天",
  welcomeChatInfo: "和家人互发文字、图片和语音，也可以发悄悄话。加入家庭后才能查看有权限的消息。",
  welcomePlans: "便签与日程",
  welcomePlansInfo: "用便签列出采购清单，用日程安排家庭活动。只有可见范围内的成员能查看相应内容。",
  welcomePrivacy: "隐私说明",
  welcomePrivacyInfo: "免费邀请制，限 12 岁以上使用。12–17 岁需要监护人的专用邀请码。只有成年人能注册或创建家庭。\n\n验证前不展示家庭名称、成员名单或聊天内容。发送位置需要你主动操作。\n\n在家庭设置中可停止使用或申请删除数据。",
  authBackHome: "返回首页",
  commonLoading: "加载中…",
  welcomeCreate: "创建家庭",
  joinTitle: "加入家庭",
  authLoginButton: "登录",
  authForgotLink: "忘记密码",
  settingsLanguage: "语言",
  toastDismiss: "关闭提示 {message}",
  scheduleReminderForegroundToast: "日程时间到了，请查看家庭日程。",
  dialogChangeAdmin: "修改管理密码",
  dialogResetAdmin: "重置管理密码",
  settingsChangeAccountPassword: "修改密码",
  dialogTitle: "对话框",
  commonCancel: "取消",
  commonConfirm: "确认",
  dialogGotIt: "知道了",
} as const;

const loadedDictionaries: Partial<Record<Language, Record<string, string>>> = {
  zh: ENTRY_ZH,
};
const pendingLanguageLoads = new Map<Language, Promise<Record<string, string>>>();

export function isLanguageLoaded(language: Language): boolean {
  return Boolean(loadedDictionaries[language]);
}

export function loadEntryLanguage(language: Language): Promise<Record<string, string>> {
  const existing = loadedDictionaries[language];
  if (existing) return Promise.resolve(existing);
  const pending = pendingLanguageLoads.get(language);
  if (pending) return pending;

  const promise = (
    language === "ja"
      ? import("./locales/ja").then((mod) => mod.JA_DICTIONARY)
      : import("./locales/en").then((mod) => mod.EN_DICTIONARY)
  ).then((dict) => {
    loadedDictionaries[language] = dict;
    pendingLanguageLoads.delete(language);
    return dict;
  }).catch((error) => {
    pendingLanguageLoads.delete(language);
    throw error;
  });

  pendingLanguageLoads.set(language, promise);
  return promise;
}

export function normalizeLanguage(value: string | null | undefined): Language | null {
  if (!value) return null;
  const lower = value.toLowerCase();
  if (lower.startsWith("zh")) return "zh";
  if (lower.startsWith("ja")) return "ja";
  if (lower.startsWith("en")) return "en";
  return null;
}

export function detectBrowserLanguage(): Language {
  if (typeof navigator === "undefined") return "zh";
  const candidates = [navigator.language, ...(navigator.languages ?? [])];
  for (const candidate of candidates) {
    const normalized = normalizeLanguage(candidate);
    if (normalized) return normalized;
  }
  return "zh";
}

export function getStoredLanguage(): Language {
  if (typeof window === "undefined") return "zh";
  const stored = normalizeLanguage(window.localStorage.getItem(STORAGE_KEY));
  return stored ?? detectBrowserLanguage();
}

export function saveLanguage(language: Language): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(STORAGE_KEY, language);
}

export function translateWithFallback(
  fallback: Record<string, string>,
  language: Language,
  key: string,
  vars?: Record<string, string | number>,
): string {
  const table = loadedDictionaries[language];
  let text: string = table?.[key] ?? fallback[key] ?? key;
  if (!vars) return text;
  for (const [name, value] of Object.entries(vars)) {
    text = text.replaceAll(`{${name}}`, String(value));
  }
  return text;
}
