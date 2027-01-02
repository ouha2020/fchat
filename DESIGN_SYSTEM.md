# DESIGN_SYSTEM.md — 当前设计系统基线

本文档记录当前 UI refactor 的设计系统基线。当前执行用户于 2026-09-13 确认的新芽绿视觉统一。代码级来源仍是 `tailwind.config.ts`、`app/globals.css`、`components/` 与各页面现有 Tailwind class。

## 技术基线

- Framework：Next.js 16 App Router。
- Language：TypeScript，`strict: true`。
- React：React 19，客户端页面大量使用 `"use client"`。
- Styling：Tailwind CSS 3 + `app/globals.css` 全局语义类。
- Package manager：npm，锁文件为 `package-lock.json`。
- Icon / asset：新增 Heroicons 24px outline 系统图标，按需导入；已有角色/欢迎插画及头像继续保留。
- Component library：无外部 UI 组件库；现有组件为本仓库自研。

## 样式来源

- `tailwind.config.ts` 定义 `brand` 色阶和系统字体栈。
- `app/globals.css` 定义全局基础样式、滚动辅助、原生按压动效、输入栏、按钮、表单、卡片、页面容器、toast/dialog 动效等。
- 页面内仍有大量局部 Tailwind class；后续重构应逐步收敛到可复用语义，而不是一次性全局替换。

## 色彩

- 主色：`brand-500 #b5de75`，用于主按钮和选中态，必须搭配 `brand-950 #293d1d` 深色文字；链接/焦点使用深绿色，不能把浅绿用于正文。
- 主色深浅沿用便签的浅芽绿和深绿。相册与日程复用 `view-switch`，分段按钮最小高度 44px，选中态和便签列表统一使用 `brand-500` 与 `brand-950`。文字强调使用 `brand-700 #37632b`。
- 中性色：以 Tailwind `slate` 为主，用于文本、边框、页面背景。
- 聊天路由由 `app/chat/layout.tsx` 提供唯一的 `chat-scene` 容器。路由加载、成员校验、失败重试和聊天内容共用同一背景与视口高度。校验期间只显示本地化加载提示，不显示消息、成员资料或私人壁纸。
- 聊天页统一使用 `chat-paper-bg`、原壁纸遮罩、白色和浅绿气泡。左上家庭菜单展示家庭名、当前身份和人数，下方依次为「家庭成员」「搜索」「刷新」。管理员可在家庭成员页使用「邀请家人」。通过聊天图片设置壁纸，在个人页的家庭设置中恢复默认背景。私聊时顶部居中显示锁和状态，紫色收件人栏提供重选和退出。保留成员与消息上下文的私下回复。
- 消息首行的头像靠气泡外侧，时分在靠近屏幕中心的一侧。相册入口触控高度至少 44px，昵称按剩余空间截断。连续消息保留单独的时间与相册入口。日期分隔使用浅色衬底，私聊收件人紧邻气泡，可换行。
- 屏外普通文本与屏内气泡共用行宽、署名位置和正文边距。保留可搜索的原文与相册链接，放大字体、滚动和键盘聚焦时不改变行高。私聊、链接与带特效的消息保留完整交互。
- 从通知冷启动聊天时，先定位目标再显示消息列表并安排回执。等待时显示定位说明与“回到最新消息”按钮，保留输入栏和底部导航。找不到目标时显示当前会话。点“回到最新消息”只清除地址里的 `mid`，迟到的查询结果和刷新都不能把视图拉回原目标。再次点击通知仍可定位。
- 通知跳转到单条旧消息后，若与后续记录不连续，用居中的“加载中间的消息”按钮隔开。按钮高度至少 44px，分组在这里断开，搜索也能补载，未补齐前不提示已到最早。
- 聊天为空时显示房屋图标和跟随语言的问候提示。聊天页头悬浮在消息区上方，壁纸延伸至顶部，控件之间透明且允许滑动和长按消息。小芽保持居中，右上角常驻通知铃铛，重要通知数量与设备推送状态分开表达。搜索展开时暂时隐藏铃铛。从家庭菜单进入搜索时收起菜单并聚焦搜索框，退出搜索后焦点回到左上角家庭菜单按钮。按页头实际高度为首条消息、搜索与通知定位留出空间。搜索展开时保留可读底色。
- 家庭菜单刷新和消息区顶部单指下拉共用页头反馈，横滑、多指操作和消息菜单操作不触发刷新。刷新中与成功提示短暂悬浮，允许操作下方消息。失败提示可关闭，离线时重试按钮暂时停用，联网后恢复。后台同步保持安静，仅读到缓存时不提示成功。
- 小芽居中进场，点按时回应并选中助理，等待用户主动发送。手输 @小芽、@ふたば 或 @Sprout 与点按共用文字目标标识。退出时隔离草稿。悄悄话优先于助理指令，收件人失效时暂停发送。
- 小芽的“示例”只供预览。未编辑、未尝试发送时，退出助理后可在当前聊天中重新查看示例，切换页面无需为示例确认。用户编辑或尝试发送后按草稿保护，发送成功且没有新编辑时清空。家庭聊天与悄悄话草稿独立保护。
- 聊天、相册、日历、便签和个人页共用顶部家庭菜单、通知和底部导航。仅聊天页顶部显示小芽。菜单刷新时保留当前页面和底栏，显示进度并防止重复点击。仅在读取成功后提示成功，身份失效时优先清除私密内容并退出。五页铃铛沿用聊天页的自适应宽度，图标下保留完整通知文字。其他主页的菜单与通知透明悬浮在标题两侧，不另占一行。相册、日历、便签和个人页的标题与内容之间均留 12px。聊天、日历、便签从家庭菜单进入本页搜索，相册和个人页菜单不显示搜索。三处搜索均使用同一关闭图标和可读名称，支持 Esc。日历收起搜索后保留已用筛选和清除入口。主入口省略返回箭头，当前标签用深色实心图标，其他标签用灰色线框图标，不加选中圆底。重复点按回到顶部，聊天回到最新消息。聊天保留专用输入区。气泡与输入框沿同一边距排列，输入框右侧为录音和有内容时的发送按钮。下方依次为聊天、相册、日程、便签、我的，软键盘占用可视高度时收起。回看历史时聊天按钮变为向下箭头，导航隐藏时才提供悬浮箭头。首条未读单独定位。图标入口保留可读名称与至少 44px 的触控区。
- 左侧加号依次提供图片、位置、悄悄话、家庭助理四个单手快捷入口。默认一行，窄屏大字号时允许两行。悄悄话打开选人面板，取消后焦点回到加号。家庭助理与顶部小芽共用输入逻辑。私聊时保留四项，禁用家庭助理，明确退出私聊后才能使用。助理只接收文字，选中后仍禁用加号与录音。
- 相册、便签、成员和个人页共用 `PageHeader`。成员页及从指定来源打开的子页面保留 44px 返回箭头，可读名称与返回目的地一致。相册页头只显示标题，不放成员头像或照片总数。长标题可换行。保留每月、每日的照片数及大图预览序号。空相册只提示一次没有照片，自己的相册附带从聊天添加照片的说明。相册支持「时光相册 / 日历生活」双模式切换，均基于本地时区 `created_at` 纯前端聚合，月份标题右侧可直接跳到该月日历，日历格内嵌照片封面（选中态采用暖相纸白内边、浅芽绿外框与轻柔浮起投影，并尊重 `prefers-reduced-motion`）并在底部联动展示当日缩略图。相册与便签共用 `PageEmptyState`，白色卡片居中，使用浅绿图标底、标题、说明与操作按钮。相册灯箱与 `/image-preview` 统一为深色 `#0b0c0b` 画布与左上 44px 毛玻璃圆形返回箭头；`/image-preview` 顶部仅留返回与日期，「设为背景」和「查看原图」放在底部安全区单行悬浮毛玻璃胶囊栏。
- 情绪/状态色：
  - `rose`：危险、错误、删除。
  - `brand-50` 浅底配 `brand-700` 深字：成功、家庭成员/守护相关正向状态。
  - `amber`：重要通知、提醒、警告。
  - `sky` / `blue` / `violet`：辅助信息、录音发送、悄悄话。
- 避免把整套 UI 推向单一色相；家庭感来自留白、层级、文案克制和触感，不靠大面积渐变。

### 颜色使用矩阵

| 色系 | 允许用途 | 禁止/限制 |
| --- | --- | --- |
| `brand` | 主按钮、主链接、当前选中态、当前用户消息、焦点 ring。 | 不用于错误、删除、私密、警告或 Push 权限状态。 |
| `slate` | 正文、辅助文本、边框、背景、禁用态、已完成/历史态。 | 不作为唯一状态表达；已完成态需要文字或删除线等辅助表达。 |
| `rose` | 错误、危险、删除、拒绝、权限失败。 | 不用于普通提醒、未读或装饰性强调。 |
| `brand-50` 浅底配 `brand-700` 深字 | 成功、已完成、家庭成员正向状态、守护/keeper 正向语义、循环日程提示。 | 不表示管理员权限，也不暗示服务器未确认的成功状态。 |
| `amber` | 重要通知、提醒、警告、需要注意但不一定失败的状态。 | 不用于普通品牌强调；大面积使用会让页面显得告警化。 |
| `sky` / `blue` | 信息说明、上传/录音/发送中的中性过程提示。 | 不作为 primary 替代，不扩散为整页主色。 |
| `violet` | 悄悄话、私密上下文、隐私相关视觉提示。 | 不作为普通日程类型色；私密状态必须配文字或锁标识。 |
| `fuchsia` | 仅允许作为 `/schedule` 私密日程类型 tone 的局部区分色。 | 不纳入全局状态色；不用于按钮、表单、Toast、权限成功/失败或普通私密 badge 的唯一表达。 |
| `cyan` | 仅允许作为 `/schedule` 普通日程类型 tone 的局部区分色。 | 不纳入全局品牌色；不用于主按钮、全站导航、Toast 或系统健康状态。 |

### schedule tone 规则

- `schedule` 默认类型当前允许使用 `cyan`，用于日程卡左侧 accent、dot、类型 badge、月视图 chip 和时间文本。
- `todo` 使用 `violet`，但这不改变 `violet` 在聊天中代表悄悄话/私密上下文的语义；日程内必须靠文案区分类型。
- `reminder` 使用 `amber`，表示提醒/注意；提醒 Push 仍只能使用安全摘要，不能把标题、备注或评论内容放入 payload。
- `private` 当前允许使用 `fuchsia` 作为日程类型 tone，但私密可见性仍以锁标识、文字和 RPC 权限为准；`fuchsia` 不得替代隐私文案。
- `done` 使用 `slate` 和删除线/低透明度表达已完成；不能只靠灰色表达状态。
- 如果后续抽取 `tone-chip-*` 或 `status-badge-*`，必须先把 schedule type tone 和全局状态 tone 分开命名，避免把 `fuchsia` / `cyan` 扩散到非日程场景。

### 颜色门禁

- 状态不能只靠颜色表达；必须同时有文字、图标、形状、删除线、锁标识或上下文。
- 同一屏主要强调色不超过一个；辅助色只用于局部状态或分类，避免页面读成单一蓝紫、单一琥珀或企业后台面板。
- 新增色系或扩大 `fuchsia` / `cyan` 作用域前，必须先更新本文档和 `TASKS_UI.md`，并说明对应业务语义。
- UI 实现任务涉及颜色改动时，必须检查 360px、390px、430px 下 badge/chip 文案是否换行或截断合理。

## 字体与排版

- 字体栈使用系统 sans：`ui-sans-serif`、`system-ui`、`-apple-system`、`Segoe UI`、`PingFang SC`、`Microsoft YaHei` 等。
- 页面标题当前使用 `page-title`：约 `text-2xl`、粗体、紧凑行高。
- 正文和控件以 `text-sm` 为主，辅助说明使用 `text-xs` 或低对比 `slate-500`。
- 移动端不要使用过大的 hero 字体；本产品优先像原生工具，而不是营销页。
- 长文本必须有折行、截断或 `break-words` 策略。

## 圆角、阴影与层级

- 当前基础按钮和输入多为 `rounded-xl` 到 `rounded-2xl`。
- 聊天输入、弹窗、sheet 等原生感部件可使用更大圆角，但要保持克制。
- 阴影主要用于浮层、输入栏、toast、重要通知和少量卡片；不要扩大为整页装饰阴影。
- 浮层层级需要明确：toast、dialog、input bar、message action menu、keeper sheet 不应互相遮挡关键操作。

## 基础语义类

- `btn`：按钮基础。
- `btn-primary`：主要动作。
- `btn-secondary`：次要动作。
- `btn-ghost`：低强调动作。
- `btn-danger`：危险动作。
- `field`：输入控件。
- `label`：表单标签。
- `section-card` 用于内容分区，`empty-state` 用于空状态。
- `app-page`、`app-page-narrow`：页面容器。
- `app-header`、`app-header-stack`：页面头部。
- `back-link`：返回入口。
- `page-title`、`page-subtitle`：页面标题与说明。
- `tool-icon-button` 用于工具栏图标按钮。
- `meta-chip`：轻量元信息。
- `status-note`、`error-note`、`success-note`：状态提示。

## 按钮规则

- 当前按钮语义来自 `app/globals.css` 的 `btn`、`btn-sm`、`btn-md`、`btn-lg`、`btn-icon` 和 `btn-primary` / `btn-secondary` / `btn-ghost` / `btn-danger`。
- 新增通用按钮优先使用 `components/ui/Button.tsx`，但不要在聊天、日程、Push、权限相关路径里批量替换；这些路径必须单独做回归。
- `primary` 只用于页面或流程的主动作；同一视觉区域不要并列多个 primary。
- `secondary` 用于普通次要动作；`ghost` 用于低强调导航或辅助动作；`danger` 仅用于删除、离开、重置等破坏性动作。
- `icon` 尺寸按钮必须有 `aria-label` 或 `title`，并保持约 44px 的触控区；不要只靠图标或颜色表达动作含义。
- loading 状态必须保留按钮宽度和语义，使用 `aria-busy`；disabled 状态不得隐藏按钮含义。
- 按钮文案保持短句；如果 360px 下可能溢出，应优先换行、截断、改短标签或改为明确图标按钮，而不是压缩触控区。
- `app/globals.css` 中 button variant 会包含 `btn` 基础语义；`btn-sm`、`btn-md`、`btn-lg`、`btn-icon` 尺寸修饰必须定义在 variant 之后，确保 `components/ui/Button.tsx` 输出的 variant + size 组合能让尺寸生效。

## 输入与标签规则

- 输入语义来自 `field`、`field-error`、`field-hint`、`field-error-text` 和 `label`。
- 新增普通文本输入优先使用 `components/ui/TextField.tsx`，以获得 `label`、`hint`、`error`、`aria-describedby`、`aria-invalid` 和 `aria-errormessage` 的默认关联。
- placeholder 不能替代 label；紧凑 UI 可使用 `sr-only` label，但表单控件必须有可读名称。
- 错误文本使用 `field-error-text`，需要被屏幕阅读器感知时使用 `role="alert"` 或等价机制。
- 表单行必须使用 `min-w-0`、`break-words`、`truncate` 或合理换行策略，避免长昵称、长标题、长备注撑破移动端布局。
- `field` 必须允许在 flex/grid 容器内收缩；`label`、`field-hint` 和 `field-error-text` 必须允许长文案断行，不能把移动端撑出横向滚动。
- 密码、成员 token、Auth token、family code 等敏感值不得进入 placeholder、URL、日志或可复制诊断文本，除非该流程明确允许用户查看并已有安全说明。
- 移动端键盘可能遮挡输入，涉及 Dialog、Sheet、聊天输入栏、日程评论输入时必须单独验证 360px、390px、430px。

## 标签与状态提示规则

- `meta-chip` 当前只表示中性轻量元信息，不应用作成功、警告、危险或私密权限的唯一表达。
- `status-note` 用于中性说明；`success-note` 用于成功或已完成状态；`error-note` 用于错误、失败或危险提示。
- `info-note` 用于中性信息说明；`warning-note` 用于需要注意但不一定失败的提示；不要把它们用作长篇说明卡片。
- `tone-chip` 用于分类、属性、轻量元信息；`status-badge` 用于已确认的状态结果。两者必须组合 tone variant 使用。
- 状态不能只靠颜色表达；必须同时有文字、图标、形状或上下文。
- 私密、悄悄话、权限、提醒投递、Push 状态等业务敏感状态必须保持文案准确，不能用 UI badge 暗示服务器未授予的权限。
- 状态提示要可换行，避免把错误详情、诊断结果、长成员名或长设备信息挤进单行 pill。
- Toast、Dialog、Sheet、action menu 必须遵守本文档的浮层层级与视口策略；实现前先确认 z-index、safe-area、dismiss 和焦点边界。

### note / chip / badge 语义

- `status-note`：中性说明或加载说明，使用 `slate`。
- `info-note`：帮助信息、流程提示、账号/邮箱验证说明，使用 `sky`。
- `warning-note`：需要注意的恢复、兼容、环境或风险提示，使用 `amber`。
- `success-note`：成功完成、已发送、已保存等结果，使用 `brand-50` 浅底配 `brand-700` 深字。
- `error-note`：错误、失败、危险或权限拒绝，使用 `rose`，必要时配合 `role="alert"`。
- `tone-chip` 可搭配 `tone-chip-success`、`tone-chip-warning` 或 `tone-chip-private` 展示类型、隐私和提醒属性。角色标签沿用 `RoleBadge` 的角色配色。
- `status-badge` 搭配 `status-badge-success` 或 `status-badge-muted` 展示已确认的成员状态。状态必须有可读文字。
- note 文案可以换行；chip/badge 文案必须短，长成员名、长错误、长设备指纹应使用 note 或行内文本，不塞进 pill。

### settings 行语义

- `settings-row`、`settings-row-label`、`settings-row-value` 用于个人页家庭设置中的标签和值，必须允许长家庭名、昵称和身份信息换行，不得把右侧值固定成不可收缩单行。
- `settings-family-code` / `settings-family-code-text` 只用于家庭代码显示区域；代码可以断行，显示/隐藏按钮必须保持固定触控区和可读 `aria-label` / `title`。
- 个人页用「复制邀请文案」作主操作。家庭码默认遮挡，单独复制图标放在显示按钮旁，保留 44px 触控区域和可读名称。暂停加入时两项复制均停用，并显示原因。
- `/me` 的身份摘要、昵称和家庭名必须允许换行或收缩。头像操作在窄屏优先单列。
- `/members` 的成员行必须把身份区和操作区分开；360px/390px 优先上下布局，430px 起再允许左右布局。长昵称、角色、管理员/我 badge、最近活跃文案必须可换行或收缩，移除/悄悄话/守护入口必须保留可读标签和稳定触控区。

## 共享组件采用规则

- 通用按钮和输入框优先复用 `components/ui/Button.tsx` 和 `components/ui/TextField.tsx`。
- 新页面或低风险页面可优先使用共享组件；高风险路径必须逐个迁移并验证。
- 不要为了“统一”在同一轮大规模替换页面内 Tailwind class；先选一个页面或一个组件面。
- 共享组件不得隐藏业务权限判断；权限、可见性、成员身份、Push、Realtime 和 Storage 边界仍由服务/RPC/API 保证。

## 图标资产规则

- 家庭助理统一复用 `components/ui/Xiaoya` 的待机、挥手、捧脸三帧。按设备当地时间，每年 12 月 23 日零点起使用 `public/ui-icons/xiaoya-christmas.webp`，27 日零点恢复 `public/xiaoya-poses.webp`。圣诞图加载失败时回退至日常装。
- 仅聊天页顶部的小芽播放进场与待机动作，历史消息用静态表情。聊天页在前台静置约 5–9 秒后，小芽随机眨眼、摇叶或歪头。圣诞装摇叶时帽边飘过几粒雪，动效限于头像内。输入、录音或滚动时暂停。待机动作不切换收件人、不抢焦点、不发消息。系统开启“减少动态效果”时保留节日服装、点按换表情与文字回应，停用动画。

系统操作图标使用 Heroicons，彩色图标使用 `public/ui-icons/` 中的本地源图，角色头像从欢迎插画裁切。新增图标库前需评估包体、风格一致性、可访问性和迁移范围。

### 当前资产范围

- `public/ui-icons/sprout/` 下的 7 个透明 PNG 为设计源图。替换后运行 `node scripts/generate-family-icons.mjs`，将产物 `components/ui/familyIconSources.ts` 与源图同步更新。仅包含公开图标。
- `FamilyIcons` 统一使用 64 × 64 内嵌 WebP，通常显示为 32px。成员图标和个人图标使用 Heroicons。访客入口使用 Heroicons 的单人、多人和展开箭头，欢迎页页头使用内联的 `FamilyChatMark`。无需在各页配置图标预加载、等待网络缩图或延迟显示按钮文字。
- 重要通知的 `location.png` 和 `voice.png` 位于 `public/ui-icons/`，原图为 96 × 96，显示为 24px。组件直接请求预缓存的 URL。替换图片时同步更新 `public/sw.js` 的缓存版本，改名时也要更新预缓存清单。
- 系统通知的 `badge` 使用 `public/ui-icons/notification-badge.png`，96 × 96 透明底白色气泡，双人轮廓镂空。Android 按透明度着色，须在 16px 和 24px 下检查轮廓。彩色大图标 `icon` 沿用 `/icon.png`，通知标题和安全摘要独立可读。
- 加入家庭和创建家庭都通过 `RoleSelect` 使用 `FamilyPortrait`，从首页原图 `public/welcome-home-main.webp` 取爸爸、妈妈和孩子三个头像。取景和遮罩使用原图 853 × 1844 坐标，换图后需复核三个头像的面部和相邻人物边缘。两页都支持点击头像和名称，并保留原生单选与键盘焦点。
- 加入家庭在同一白底上显示头像，常规直径 56px，短屏 44px，单列 48px。选中时显示深绿圆环、头像右下角的勾和加粗文字。创建家庭沿用独立角色卡片，头像在 390px 以下宽度为 44px，其余为 48px，选中标记位于卡片右上角。
- PWA 图标 `icon.png` / `apple-icon.png` 不属于 `public/ui-icons` 体系，修改时必须按 PWA 发布规则单独验证。

### 使用规则

- 功能性 icon-only 按钮必须有 `aria-label` 或 `title`，并保持约 44px 触控区；图标本身应 `aria-hidden` 或使用空 `alt`，可读名称由按钮提供。
- 纯装饰图标使用 `alt=""`、`aria-hidden="true"` 或等价隐藏方式；不要让屏幕阅读器重复朗读图标和相邻文字。
- 导航图标应通过文字 label、`aria-current` 和可读名称表达状态；不要只靠图标、颜色或 badge 表达当前页、未读或通知状态。
- 业务敏感状态图标，例如悄悄话、私密日程、Push 状态、管理员/owner 操作，必须配合文字、`sr-only` 文本或上下文，不得只靠图形暗示权限。
- `background-image` 图标仅适合已有聊天工具按钮这类固定尺寸控件；新增普通图标优先使用 `next/image` 或明确的内联 SVG，以便尺寸、alt 和布局稳定。
- 内联 SVG 只用于简单系统符号，例如锁、播放、展开等；复杂品牌感或家庭角色图形继续使用现有 PNG 风格，不混入另一套线性图标风格。

### 新增和替换规则

- 新增 `public/ui-icons` 资产必须使用短横线命名，语义来自功能或对象，例如 `schedule-add.png`，不要使用临时导出名。
- 新图标应提供明确用途、目标尺寸、可访问名称来源和 fallback 文案；没有这些信息不得进入共享组件。
- 新增或替换 PNG 前先按显示尺寸和屏幕像素密度优化，检查透明边缘与小尺寸清晰度。再次优化时从原始素材导出，避免反复缩放。
- 不要在同一轮把 PNG、内联 SVG、文字符号和图标库混合大规模替换；每轮只迁移一个低风险组件或一个小图标族。
- 引入图标库的门槛：至少两个以上页面需要同一套系统线性图标、现有 PNG 无法表达、包体影响可接受、并有明确迁移清单和回滚方案。

### 后续候选任务

- P2：为 `IconAsset` 或局部 icon map 建立类型化清单，避免手写路径漂移。
- P2：补齐私密/锁/播放/状态类内联 SVG 的可访问文本策略，尤其是日程紧凑入口。

## app/globals.css 语义类分类

以下分类用于指导后续 UI worker 选择安全任务；本节不代表已经允许批量替换页面内 Tailwind class。

### keep

- `btn`、`btn-sm`、`btn-md`、`btn-lg`、`btn-icon`、`btn-primary`、`btn-secondary`、`btn-ghost`、`btn-danger`：继续作为按钮基础语义，新增通用按钮优先经由 `components/ui/Button.tsx` 使用。
- `field`、`field-error`、`field-hint`、`field-error-text`、`label`：继续作为表单控件基础语义，新增普通输入优先经由 `components/ui/TextField.tsx` 使用。
- `app-page`、`app-page-narrow`、`app-header`、`app-header-stack`、`back-link`、`page-title`、`page-subtitle`：继续作为页面壳、页面头部和标题语义。
- `section-card`、`empty-state` 用于内容分区和空状态，避免整页堆叠卡片。
- `status-note`、`error-note`、`success-note`：继续作为中性、错误、成功提示；长文本必须可换行。
- `native-scroll` 用于滚动容器，不承载业务状态含义。

### narrow scope

- `native-press`：仅作为低层按压反馈辅助，不作为公开设计系统角色名扩散。
- `native-input-bar`：仅用于现有聊天输入栏或同类底部输入壳过渡，不扩展到普通表单。
- `chat-paper-bg`：仅用于聊天路由背景，不作为全站页面背景。
- `important-message-highlight`、`important-message-focus`：仅用于聊天重要消息高亮和定位反馈。
- `animate-toast-in`、`animate-dialog-in`：仅用于 toast/dialog 入场；后续动效任务需补齐 reduced-motion 边界。

### extraction candidate

- `dialog-panel`、`dialog-actions`：已用于 `components/Dialog.tsx`，作为 Dialog 面板 max-height、内部滚动、safe-area、长文案和按钮换行的基础语义；后续只在 Dialog/Sheet 专项任务中演进。
- `sheet-backdrop`、`sheet-panel`、`sheet-body-safe`：候选用于 keeper sheet 与 schedule detail sheet，但必须先完成层级和 safe-area 策略。
- `chat-action-dismiss-layer`、`chat-action-menu`：已用于 `/chat` 消息操作菜单，承载 body-level dismiss、z-index、滚动上限和 viewport clamp 的视觉语义；后续只在消息 action menu 专项任务中演进。
- `chat-compose-field`、`chat-compose-send` 仅用于聊天与日程会话书写区。沿用 field 与 btn-primary 的热区，私聊以紫色底、锁及收件人文字共同提示。颜色跟随已有私聊目标，失效时仍保留暂停状态，样式不参与权限判断。草稿通常最多增高四行，600px 及以下高度最多两行，更长内容在框内滚动。优先用 field-sizing，不支持时由 useComposerFit 测量文本换行。
- 本批新增样式已实现，待验证。choice-button 用于可切换条件、时长和提醒，选中时同时显示描边和加粗。schedule-form-actions 用于新建与编辑日程，短屏下随表单滚动。
- 聊天、日程和通讯录共用 MemberSearch。账号页与修改密码弹窗共用 PasswordField，显隐按钮保留独立热区与名称。
- `chat-input-actions-popover`、`chat-input-whisper-popover`、`chat-input-whisper-list`：已用于 `components/ChatInput.tsx` 的 composer-local popover，高度必须来自输入栏上方可用 visual viewport，并保持内部滚动可达。
- `surface-soft`、`surface-card`、`surface-muted`：候选用于重复的白色/浅灰信息面，避免每页手写相同 `rounded-* bg-* ring-*`。
- `info-note`、`warning-note`、`tone-chip-*`、`status-badge-*`：基础语义已加入 `app/globals.css`；后续只做低风险逐处采用，不批量替换聊天或日程高风险路径。
- `settings-row-*`、`settings-family-code-*` 限用于个人页家庭设置的行布局和家庭码操作，长值可在手机上换行。
- `pill-action-*` 可先在低风险组件中试用，统一小胶囊按钮的样式。
- `safe-bottom-*`、`avatar-token-*`：候选降低底部安全区和头像尺寸/色调漂移，涉及聊天或日程时必须逐个回归。
- `chat-icon-button`、`chat-mode-bar`：候选仅在聊天层级审计通过后处理，不先全局替换。

### deprecation plan

- `native-input-bar` 保留给聊天输入栏，后续可逐步迁移到 `chat-input-shell`。
- `meta-chip`：保留为中性元信息 chip；不要直接改色或扩展 ring，后续由 tone chip 家族承接状态表达。
- 后续动效任务需审查 `native-press`、重要消息高亮、toast/dialog 和 `audio-wave` 对减弱动态效果的支持。

## 浮层层级与视口策略

本节约束 Dialog、Sheet、Toast、Action Menu 的后续实现和审计。当前代码已经存在不同 z-index 层级，本节先定义目标规则，不要求在同一轮批量替换实现。

### 层级顺序

- Page content：普通页面、列表、消息流、日程卡片默认不新增高 z-index；局部装饰和状态标记应停留在内容层。
- Sticky app chrome：聊天 header、重要通知、底部输入栏、底部 tab 可以使用局部 z-index，但不得压过 body-level action menu、sheet、dialog。
- Input-local popover：聊天输入栏的更多操作、悄悄话选择器等附着在输入栏上方，属于 composer 内部浮层；它们必须在剩余可视高度内滚动，不能假装成全局 modal。
- Action Menu：消息操作菜单等 body-level action menu 应压过输入栏和页面 chrome，并带 dismiss layer；它必须低于 Sheet、Dialog 和 Toast。
- Sheet：日程详情、keeper request 等底部或居中 sheet 应压过 action menu 和输入栏；当 sheet 是 modal 行为时，背景内容不得继续可键盘操作。
- Dialog：确认、提示、账号密码、管理员密码等 Dialog 保留最高交互优先级；不要新增会压过 Dialog 的业务浮层。
- Toast：Toast 是视觉提示层，不抢焦点；当前可保持最高视觉层，但必须避免长期遮挡底部关键操作。需要用户决策的错误不应只用 Toast 表达。
- Effect overlay：特效层只能作为短时视觉反馈；不得压过 Dialog、Toast 或正在输入的关键 sheet 表单。

### visual viewport

- 所有 body-level fixed overlay 都必须考虑 `window.visualViewport`，并以 `100dvh` 作为 fallback。
- Dialog、modal Sheet 和 body-level Action Menu 需要监听 visual viewport `resize` / `scroll` 与 `orientationchange`，或在这些事件发生时安全关闭/重算位置。
- Action Menu 的定位必须 clamp 到 visual viewport 内，不得只用 `window.innerWidth` / `window.innerHeight`；键盘打开、浏览器地址栏收起、横竖屏切换都要重新计算。
- `/chat` 消息 action menu 当前使用原始触发点、实际菜单尺寸、`window.visualViewport` 和底部 composer 边界重算位置；后续改动不得退回一次性 `innerWidth` / `innerHeight` 估算。
- `ChatInput` 的 composer-local popover 当前按输入栏上方剩余 visual viewport 高度设置最大高度；更多操作和悄悄话选择器必须继续在内部滚动，不得退回固定 `max-h-72` / `max-h-52`。
- `ChatInput` 录音中遇到 visual viewport `resize` / `scroll`、窗口 `resize` 或 `orientationchange` 时采用隐私取消策略，沿用录音后台停止提示；不要在未专项验证的情况下静默重算 release/cancel safe rect。
- Sheet 高度必须使用可视高度上限和内部滚动，优先让 header、主要内容、底部操作分别稳定；长内容不能把关闭按钮、发送按钮、保存按钮挤出屏幕。
- `/schedule` 详情 sheet 的只读主体必须允许纵向滚动；会话区需要保留最低可用高度，避免负责人响应、评论输入和底部编辑/完成/删除按钮在压缩高度下互相覆盖或变成不可命中的视觉重叠。
- 聊天页继续使用动态 viewport 变量和 `100dvh` 思路；不得把聊天根容器退回 `h-screen`。

### dismiss layer

- 非破坏性、非凭证类轻量浮层可支持点击遮罩关闭；危险操作、账号密码、管理员密码等敏感 Dialog 必须明确 cancel / confirm 路径，不能只依赖遮罩关闭。
- body-level Action Menu 打开时，dismiss layer 必须覆盖页面 chrome 和输入栏，避免用户在菜单未关闭时误触发送、录音、删除或导航。
- 同一时刻如果 Dialog 与 Sheet 叠加，Dialog 拥有最上层 dismiss 语义；底层 Sheet 不应响应背景点击或键盘焦点。
- Escape 应关闭当前最上层可关闭浮层，并把焦点恢复到打开它的控件；如果浮层内有未提交输入，关闭策略必须先定义是否需要确认。
- pointer outside、Escape、路由切换、visual viewport 剧烈变化的处理必须一致，不要让浮层视觉关闭但内部状态仍保持打开。

### safe-area

- 底部固定输入栏、底部 tab、Toast、Sheet footer 必须考虑 `env(safe-area-inset-bottom)`，并保留最小触控 padding。
- Toast 在聊天页不能遮挡输入栏、录音状态、悄悄话模式条或关键底部操作；如果出现连续错误，应允许用户轻触关闭且不抢焦点。
- `components/Toast.tsx` 使用 `toast-viewport` 控制全局位置；移动端 bottom offset 必须高于聊天输入栏/底部导航并叠加 `env(safe-area-inset-bottom)`，桌面端可回到较低右下角。
- `toast-bar` 必须可点击关闭、带可读关闭提示、长文案可断行；图标只做视觉辅助并隐藏给读屏。
- Sheet 的滚动区域底部需要包含 safe-area padding；按钮行不应被 iOS home indicator、PWA 底部栏或键盘覆盖。
- `KeeperRequestSheet.tsx` 使用 `sheet-backdrop`、`sheet-panel`、`sheet-body-safe`、`sheet-actions` 管理底部 safe-area、面板高度、内部滚动和 footer 可见性；后续 sheet 不要各自手写一套底部 padding。
- 任何底部浮层都要在 360px、390px、430px 宽度下检查横向溢出、按钮换行和长文案换行。

### 焦点与可访问性

- Dialog 和 modal Sheet 必须有 `role="dialog"`、`aria-modal="true"`、可读标题绑定或 `aria-label`。
- 打开 Dialog 或 modal Sheet 时应设置初始焦点；关闭后应恢复到触发控件。危险确认和凭证输入不得让焦点落在背景页面。
- `components/Dialog.tsx` 的 Dialog 壳层使用当前弹窗标题作为 `aria-label`，打开时把焦点移入 modal wrapper，关闭时恢复触发焦点；后续改动不得让焦点停留在背景页面。
- `/schedule` 详情 sheet 当前使用 `role="dialog"`、`aria-modal`、标题绑定、初始焦点、焦点恢复和 Tab 焦点圈；外层高度跟随 `window.visualViewport`，面板高度以当前可视区域为上限，并在压缩高度下通过只读主体滚动和会话区最低高度保持拒绝原因、评论输入/发送、编辑保存可触达。真实 iOS/Android 软键盘仍需专项回归。
- `dialog-panel` 负责 max-height、内部滚动、长文案断行和 bottom safe-area padding；`dialog-actions` 负责按钮行换行与最小宽度。
- Action Menu 应选择明确模型：若是菜单，使用 `role="menu"` / `menuitem` 并支持键盘关闭；若包含复杂表单或长列表，使用 dialog/listbox 语义，不混用。
- Toast 使用 `role="status"` / `aria-live`，不主动抢焦点；错误需要用户处理时改用 Dialog、Sheet 内联错误或页面内 `error-note`。
- icon-only 关闭、更多、菜单、返回等控件必须有 `aria-label` 或 `title`，并保持约 44px 触控区。

### 验证门禁

- 文档-only 任务至少运行 `git diff --check`。
- 任何浮层实现任务必须运行 `npm run lint`、`npm run typecheck`、`npm run build`、`git diff --check`。
- 手动验证至少覆盖 360px、390px、430px；键盘打开；无横向滚动；关键按钮可见可点；长标题、长备注、长昵称不撑破布局。
- 聊天相关浮层还必须验证输入栏、录音、工具栏、悄悄话、重要通知、消息 action menu 和 Push 点击回流不被破坏。
- 日程相关浮层还必须验证详情 sheet、评论输入、负责人响应、编辑保存、提醒状态展开和私密可见性文案。

## 关键组件基线

- `ChatInput.tsx`：文字、图片、语音、位置、悄悄话、守护请求入口；底部 safe area 是核心约束。
- `ChatInput.tsx` 的更多操作和悄悄话选择器使用 `chat-input-actions-popover` / `chat-input-whisper-popover` / `chat-input-whisper-list`，只管理可视高度、换行和内部滚动，不承载发送、录音、上传、位置或悄悄话业务逻辑。
- `ChatInput.tsx` 的录音 release/cancel 区域不得在 viewport/orientation 变化后继续沿用旧坐标；当前基线是直接取消录音并展示隐私提示，不改变音频上传或发送流程。
- `ChatMessage.tsx`：文本、图片、语音、位置、系统消息、悄悄话、长按操作、重要高亮。
- `Dialog.tsx`：确认、提示、输入、管理员密码、账号密码等全局弹窗。
- `Toast.tsx`：全局 toast。
- 聊天右上角铃铛打开 `ImportantNoticeBar.tsx`。有重要通知时使用琥珀色铃铛和未收起的条数，否则保留中性铃铛。关闭面板时不展示正文。面板中「消息与日程通知」显示本机状态，点击「开启通知」或「停止通知」才更改本机订阅。权限受限时提供操作说明，暂时无法确认状态时允许重新检查。切换后保持面板打开，保留重要通知和输入草稿，关闭面板后可继续操作聊天。按钮提供 `aria-expanded`、`aria-controls` 和可读名称。原生对话框使用可独立滚动的列表，高度受可见视口限制。长姓名、摘要和已读信息单行截断并保留 `title`。位置仅标注消息类型，不展示地址或坐标。查看原消息仅在本机收起，取消全家通知须确认。移除按钮保持稳定触控区、`aria-label` 和 `title`，装饰图标使用 `aria-hidden`。
- `KeeperRequestSheet.tsx`：守护请求表单 sheet。
- `AssistantActionCard.tsx`：聊天内助理动作卡。
- `AssistantActionCard.tsx` 的 action row 使用 `assistant-action-row` 和 `assistant-action-button`，按钮必须可换行并保持触控区；不要把它扩展成泛 AI 卡片堆叠风。
- `RoleSelect.tsx` / `RoleBadge.tsx`：成员角色展示和选择；`RoleSelect` 必须使用 radiogroup/radio/aria-checked 语义，选中态必须有非颜色标记；`RoleBadge` 使用 `tone-chip` 基线，角色色只表示分类，不表示权限。
- `AudioBubble.tsx`：语音播放气泡；播放/暂停按钮必须提供本地化 `aria-label` / `title` 和 `aria-pressed`，未播放状态不能只靠红点表达，需保留 `sr-only` 文本；播放图标与波形属于装饰性内容，应使用 `aria-hidden`，并保持 360px/390px/430px 下不横向溢出。
- `ServiceWorkerRegister.tsx` / `AppPresenceTracker.tsx`：PWA/Push 支撑，不属于纯视觉组件。

## 页面基线

- Family Chat 品牌标识使用绿色对话气泡与暖黄色孩子图案。欢迎页页头使用 `FamilyChatMark`，旁边的品牌文字保留为可读文本。欢迎插画沿用原人物和头像裁切区域。等待页复用小芽挥手姿势和本地化提示，图片不可用时保留品牌文字和进度点。
- `/`、`/login` 和 `/join` 共用 Family Chat 入口。品牌标识可返回首页。首页展示原版家庭插画，登录和家庭代码入口整行可点。展开其一时收起另一个，插画换为小芽，表单就地显示。两条直达链接默认展开对应表单。日文登录标题使用「ログイン」。
- 所有页面跟随浏览器报告的当前设备语言，识别中文、日语、英语及其地区变体。其他语言直接显示英语。忽略次选语言和旧版手动选择，不提供语言切换按钮。设备语言改变或应用回到前台时重新匹配，保留正在填写的内容。
- `/privacy`、`/terms`、`/support` 是免登录的三语公开说明。沿用 `app-page`、分节标题和联系卡，页尾保留其他说明的链接。表单里的说明链接另开窗口，保留原草稿，不携带参数和来源。客服邮箱未配置时只显示说明。
- 登录使用邮箱和密码，忘记密码入口紧邻密码标签。关闭面板清除密码。受邀邮箱创建家庭入口独立放在两张卡片下方。页底三个按钮显示功能和隐私说明，隐私弹窗可继续阅读完整文档。访客看不到成员数据。
- 加入家庭先输入 6–12 位字母数字代码，支持粘贴和创建者找回。继续时只检查格式，第二步显示输入的代码、修改入口、昵称和角色，最终提交才核验家庭。切换面板或修改代码保留本次昵称和角色。角色使用原生单选、勾选和焦点提示，空间不足时改为单列。
- 登录、加入和注册复用 `entry-form`、`EntrySubmit` 与账号输入控件，输入与主按钮至少 52px 高。注册页保留 `EntryHeader`、步骤提示和密码要求。邀请注册、验证码验证、创建家庭、找回和重设密码沿用独立页面。
- `/chat`：主聊天页，最高优先级体验面。
- `/notes` 使用 `app-page` 和 `PageHeader`，完成动态从右上角铃铛进入，标题旁不重复放置收件箱。搜索收进家庭菜单。空白和有内容时都在全局导航上方提供模板与新建操作。有内容后用「全部 / 未完成 / 已完成」切换状态。单选未完成或已完成时，分组标题和数量只供读屏使用。分类单独筛选，底部操作与列表同宽，短屏随内容滚动。搜索或筛选无结果时提供「清除筛选」。未完成清单在前，文字便签居中，已完成与往期记录在下方。纸张用六种浅色区分，胶带与 `public/ui-icons/notes.svg` 中的原创贴纸仅作装饰，完成状态同时显示文字、勾选与进度。
- 编辑器、模板和完成动态采用可聚焦的底部对话框，页头和保存按钮固定在滚动区域外。正文优先占满可用空间。便签标题下方依次是分类、当前可见范围和纸张与贴纸入口。点开对应面板后，确认才会修改草稿，取消时焦点返回原按钮。六个常用分类分两行，自定义入口放在下方。创建时默认仅自己可见，分享前逐一显示接收者。有清单项时才显示重复打卡入口。
- 新建和编辑便签时，页头两侧等宽，关闭与保存按钮各靠一侧，页名居中。编辑纸面沿用所选纸色，降低大面积底色的饱和度。单段正文用浅横线标记行距，标题段落、清单和混排内容不加横线。照片保留原比例，独占一行，右上角的更多操作按钮至少 44 × 44 px。音频控件和操作按钮并排，避免遮住播放和进度控制。
- 同一份草稿可混排正文、清单项、照片和录音。底栏的文字、清单、图片、录音、模板五个操作均向选中段落下方插入内容，未选择时追加到末尾。撤销模板插入只移除仍未改写的新增项。录音显示波形、已录时长和 60 秒上限，暂停不计时，最后 10 秒倒计时。停止后试听并确认插入。附件功能尚未启用时在工具栏上方说明可保存的内容。聊天里的小芽复用同一个便签编辑器，所有写入都由用户确认。
- 清单换期复核时停止录音并隐藏编辑内容。确认仍有权限后恢复试听，麦克风保持关闭，插入和另存都由用户确认。勾完最后一项后若通过重读确认成功，提示「已完成」和进度，提供「撤销」，不推断家人的设备已经收到通知。
- 主页铃铛汇总重要通知和便签未读数量，铃铛的可读名称包含便签未读数。没有未读时仍能点击「便签 · 完成动态」进入 `/notes?inbox=1`。自己勾完的清单与收到的家人完成提醒按本地日期倒序分组，左侧时间沿线排列，右侧显示完成者、清单名、进度和最后勾选的事项。自己的记录显示「我完成了」，不计入未读。点开家人的记录才将这一条标为已读，也可手动全部已读。聊天分享仅展示授权后的标题和实时进度。
- 临时同步失败时保留当前编辑器和输入，显示草稿只留在本页的提醒，页头「重试」恢复同步后再显示「保存」。点系统提醒时不打断编辑，结束后只打开最后请求的清单。
- 编辑中的重复清单归档时，先核对原期次。确认作者仍有权限后，页头显示「另存」，说明副本仅自己可见、清空勾选且不重复。重试核对不会提交草稿。
- 勾选后立即更新复选框与进度，正在写入的项目标记「正在同步」，其他项目仍可点。单项确认后即可再次操作。失败时在该项标记「未同步」，显示未同步数量和「重试」。完成摘要、提醒与撤销使用服务器确认结果。
- 清单内取消勾选和完成提示里的「撤销」使用同一套同步与重试反馈。往期动态版本变化时保持对话框打开，隐藏旧标题、正文与媒体并显示加载状态。重新确认权限后再显示对应期次，失去权限时显示「便签已不可用」。
- 折叠「往期记录」时只显示标题和数量，搜索时隐藏未经筛选的总数。往期与完成动态分别按每页 30 条展示，详情可展开查看未打卡日期。
- `/schedule`：家庭日程提供月、周、日三个视图。家庭月历与相册月历都按周日至周六排列，周视图仍从周一开始。日本节假日日期不随语言变化，月历使用本地化短名，读屏与周、日视图提供全名。月历下方直接显示今天我负责、即将开始、我创建的、最近完成四组摘要，每组先显示三条，点击事项打开日程详情。搜索或筛选期间隐藏摘要，避免与匹配结果混淆。周、日视图保留按日期浏览的列表。空分组保留说明，省略零计数。日历主页的标题下不显示家庭名和今日待办数。家庭菜单提供新建日程和搜索，成员日程子页保留原搜索按钮。点日期进入日视图可用文字按钮新建，周视图保留每一天的快捷加号。新建时点左上角返回、取消或使用系统返回，先回到此前的日期、视图与筛选。有未保存的改动时先确认是否放弃。分组标题和事项说明可换行，私密锁保留屏幕阅读器文本。
- 成员验证通过后，未筛选的月历可以先显示最近查看月份的每日家庭共享日程数，并标明正在更新。预览不含私人日程、标题或详情，服务器响应到达后替换预览。搜索和筛选时不显示缓存数量。
- `/schedule` 详情 sheet 已补齐 modal a11y 基线，并开始跟随 visual viewport；评论输入、负责人响应、提醒状态和编辑保存的软键盘遮挡仍需真机或 authenticated browser 回归。
- `/me`：聊天底部人像直接进入。页头只有返回和标题。身份卡下直接显示各设置分组，省略可见的「家庭设置」总标题，保留屏幕阅读器标题和旧链接定位。设置包含家庭与邀请、已有的聊天背景恢复、隐私与安全及退出登录。「管理员操作」只对有权限的管理员单独成组，下方依次是「隐私与安全」和退出登录。成员页邀请直接定位到家庭设置，并可返回成员列表。身份卡左侧圆形头像带相机标记，右侧展示昵称、身份徽章和家庭信息。长昵称和长家庭名可换行。有照片时提供带确认的删除操作。恢复提醒保留在退出确认中。
- `/members`：家庭成员管理；当前基线是成员行 360px/390px 上下布局、430px 起左右布局，长昵称和最近活跃文案可换行，移除按钮 `min-h-10`，守护/悄悄话 icon-only 入口保留 `aria-label` / `title`。
- `/settings`：兼容旧链接，转到个人页的家庭设置或聊天背景区域。沿用当前语言，不再显示语言选择、通知开关、诊断和提醒健康。消息与日程通知统一由主页铃铛管理。使用 `settings-row-*` 处理长家庭名、昵称和家庭代码在 360px/390px/430px 下的收缩与换行。
- `/admin/system-health`：系统健康检查 UI。
- `/image-preview` 用于聊天图片预览，`/offline` 用于离线回退。

## 演进原则

- 先记录现状，再抽取共性，再做局部替换。
- 优先沉淀无风险展示组件；涉及聊天、日程、Push、权限的 UI 必须逐个验证。
- 新增设计 token 或语义类必须能解释清楚复用场景。
- 不在同一轮里同时做视觉重设计和业务流调整。
- 每次 UI 迭代后更新 `docs/iteration-log/_latest.md`。

## 2026-09-13 用户确认：新芽绿统一

- 视觉依据：本轮选定的三屏新芽绿细化样板，保留真实业务结构、状态和权限，不复制假数据或无权限入口。
- 暖白背景 #f8f7f3；内容白色；新芽绿 #b5de75；浅选中态 #eaf5d5；深文字 #293d1d。
- 控件 44px 起，圆角12px；内容面18px；抽屉24px；间距8/12/16/24px。
- 系统线性图标采用 Heroicons 24 outline：先设置/成员导航，再聊天工具，再日程；保留 aria 名称与触控区。替换清单由各轮日志记录，回滚只恢复对应 JSX 图标和样式。图标库按命名导入，禁止整库动态渲染。
- 这一用户确认的迁移取代上文禁止混入线性图标的旧基线；品牌图/用户头像不替换。
- 普通日程分类采用浅新芽绿和深字；提醒 amber、任务 violet、私密 fuchsia/锁、危险 rose 保留语义。
- 同一批次只修改视觉层；每个小任务检查后继续。不得更改身份、RPC、消息/日程数据流、Push 或 SW。

- 用户追加确认：家庭主题入口使用 Imagegen 生成的花园彩色轻立体图标（珊瑚粉/奶油黄/淡紫/浅蓝，绿色仅点缀）（home/calendar/members/profile），通过 FamilyIcons 复用。返回、发送、录音、锁等操作仍使用清晰线性图标；不替换用户头像。

- 用户指出工具栏遗漏后，图片、位置、悄悄话、加号与录音入口也使用同套彩色生成图标；聊天和日程同类入口同步替换，保留44px按钮与可访问名称。
