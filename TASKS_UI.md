# TASKS_UI.md — UI Refactor 任务池

本文档是 UI 重构的任务来源。每轮只能选择一个足够小的任务，按 `CODEX_UI_LOOP.md` 执行，并在 `docs/iteration-log/_latest.md` 记录。

## 任务优先级规则

- P0：会造成用户无法使用、权限/隐私误导、消息/日程关键路径破坏、移动端横向滚动、输入栏/抽屉遮挡、关键按钮不可点击、明显 a11y 失败的问题。
- P1：高频页面的布局不稳定、组件样式漂移、长文本溢出、重复样式导致维护风险、明显触控不适。
- P2：中频页面一致性、空态/加载/错误态完善、视觉层级打磨、减少局部 Tailwind 重复。
- P3：低风险 polish、动效微调、图标资产整理、非关键页面美化。
- 安全、权限、数据库、Push payload、Service Worker、RPC 行为相关问题优先回到 `AGENTS.md`，不能当作普通 UI polish 处理。

## Phase 0 — 治理与基线

- [x] 创建 UI 治理文档：`UI_RULES.md`、`DESIGN_SYSTEM.md`、`TASKS_UI.md`、`CODEX_UI_LOOP.md`。
- [x] 创建迭代日志模板和最新基线：`docs/iteration-log/_template.md`、`docs/iteration-log/_latest.md`。
- [x] 记录框架、包管理器、路由、组件、样式系统和验证脚本。
- [ ] 后续每轮 UI 任务前先读本文件和最近迭代日志。

## Phase 1 — 全量 UI 审计

- [x] P1：建立页面清单，标注每个页面的关键用户路径、数据依赖和手动验证点。报告：`docs/agent-reports/20260525-phase1-page-inventory.md`。
- [x] P1：建立组件清单，标注展示组件、交互组件、业务敏感组件、PWA/Push 支撑组件。报告：`docs/agent-reports/20260525-phase1-component-inventory.md`。
- [x] P1：审计现有全局语义类和页面内重复 Tailwind 片段，找出可抽取候选。报告：`docs/agent-reports/20260525-phase1-style-semantics.md`。
- [x] P1：审计 360px、390px、430px 移动宽度下的横向滚动、文字溢出、按钮拥挤。报告：`docs/agent-reports/20260525-phase1-mobile-widths.md`。
- [x] P1：审计聊天页键盘、录音、工具栏、悄悄话、重要通知、消息操作菜单的层级关系。报告：`docs/agent-reports/20260525-phase1-chat-layering.md`。
- [x] P1：审计日程页详情面板、筛选、月/周/日切换、评论输入和提醒状态。报告：`docs/agent-reports/20260525-phase1-schedule-layering.md`。

## Phase 2 — 设计系统基础任务

- [x] P1：把按钮、输入、标签、状态提示的使用规则补齐到 `DESIGN_SYSTEM.md`。完成：`DESIGN_SYSTEM.md` Phase 2 设计系统规则补齐。
- [x] P1：梳理 `app/globals.css` 中已有语义类，按 keep / narrow scope / extraction candidate / deprecation plan 分类。完成：`DESIGN_SYSTEM.md` app/globals.css 语义类分类。
- [x] P1：定义 Dialog、Sheet、Toast、Action Menu 的层级、visual viewport、dismiss layer、safe-area 和焦点策略。完成：`DESIGN_SYSTEM.md` 浮层层级与视口策略。
- [x] P2：定义图标资产规则，决定是否继续使用 `public/ui-icons` 或引入统一图标库。完成：`DESIGN_SYSTEM.md` 图标资产规则，当前继续使用 `public/ui-icons`，图标库作为后续独立评估。
- [x] P2：定义颜色使用矩阵，明确 schedule tone 中 `fuchsia` / `cyan` 是否纳入系统色，避免页面漂移为单一蓝紫色或企业后台风。完成：`DESIGN_SYSTEM.md` 颜色使用矩阵；`fuchsia` / `cyan` 仅限 `/schedule` 类型 tone，不纳入全局状态色。
- [x] P2：定义 `info-note`、`warning-note`、tone chip / status badge 的语义和长文本策略，并完成低风险基础实现。完成：`DESIGN_SYSTEM.md` 语义规则、`app/globals.css` 语义类、账号/设置低风险提示替换。
- [ ] P3：整理动效准则，统一 `native-press`、toast/dialog 入场、重要高亮、mood-tree 动效边界。

## Phase 3 — 组件任务

- [x] P1：按钮组件/语义类审计，确保主要、次要、危险、图标按钮触控区和 disabled 态一致。完成：修复 `app/globals.css` 中按钮 size modifier 顺序，确保 `components/ui/Button.tsx` 的 variant + size 组合生效；lint/typecheck/build/diff 和 `/join` 360px/390px/430px 烟测通过。
- [x] P1：表单控件审计，确保 label、错误提示、loading、长文案在移动端稳定。完成：强化 `field` / `label` / `field-hint` / `field-error-text` 的收缩与断行规则，并为 `components/ui/TextField.tsx` 错误文本补充 `aria-errormessage`；lint/typecheck/build/diff 和 `/forgot-password` 360px/390px/430px 烟测通过。
- [x] P1：Dialog 局部修复，确保移动端 max-height、内部滚动、footer 换行、键盘、焦点、底部安全区稳定。完成：抽取 `dialog-panel` / `dialog-actions`，补充 modal role/label、初始焦点和焦点恢复；lint/typecheck/build/diff 和临时本地 smoke route 的 360px/390px/430px Dialog 验证通过，临时路由已删除。
- [x] P1：Toast 审计，确保不会遮挡聊天输入栏、sheet 和关键底部操作，并定义 safe-area 偏移。完成：抽取 `toast-viewport` / `toast-bar` 语义，移动端 bottom offset 叠加 safe-area，Toast 可点击关闭且长文案断行；lint/typecheck/build/diff 和临时本地 smoke route 的 360px/390px/430px Toast 避让验证通过，临时路由已删除。
- [x] P1：ChatInput 局部 UI 审计，只处理可视层和弹层高度/360px compact，不改变发送、录音、上传、位置、悄悄话逻辑。完成：更多操作和悄悄话选择器按输入栏上方剩余 visual viewport 动态设置最大高度；抽取 `chat-input-actions-popover` / `chat-input-whisper-popover` / `chat-input-whisper-list`；补齐 `aria-controls`、dialog/menu focus；lint/typecheck/build/diff 与临时本地 smoke route 的 360px/390px/430px、360px 高度压缩验证通过，临时路由已删除。
- [ ] P1：ChatMessage 局部 UI 审计，只处理气泡、长文本、媒体展示和操作入口；action menu viewport clamp 已在 Phase 4 单点任务完成，不改变消息可见性。
- [x] P2：ImportantNoticeBar 审计，确保展开态、长标题、已读状态和移除按钮稳定。完成：`docs/agent-reports/20260525-phase3-important-notice-bar-orchestrator.md`；`ImportantNoticeBar` 增加 `aria-controls`、展开/收起可读 label、`role=list/listitem`、可聚焦 row ring、`32dvh` 展开列表高度、长预览/已读状态单行截断与 `title` 全量信息；移除按钮改为 `aria-hidden` SVG 并保留 `aria-label` / `title`；临时 `/important-notice-smoke` 在 360px/390px/430px 验证无横向溢出、3 个 listitem、移除按钮 40px、选择/移除交互可用、console 无错误；未改重要通知 RPC、消息可见性、Push、Service Worker、Realtime、Storage、权限或数据库；临时 smoke route 已删除。
- [x] P2：RoleSelect / RoleBadge 审计，确保角色视觉一致、移动端触控友好，并补齐 selected state 语义。完成：`docs/agent-reports/20260525-phase3-role-select-badge-orchestrator.md`；`RoleSelect` 增加 `radiogroup` / `radio` / `aria-checked`，选中态增加可见 check 标记并保留 focus ring，360px 图标尺寸收紧；`RoleBadge` 接入 `tone-chip` 语义和 title；临时 `/role-select-smoke` 在 360px/390px/430px 验证无横向溢出、3 个 radio、1 个 checked、1 个 check 标记、3 个 badge；未改 role 值、join/create-family 提交逻辑、权限、RPC、API 或数据库；临时 smoke route 已删除。
- [x] P1：AssistantActionCard / KeeperRequestSheet 审计，确保 action row 可换行/截断、sheet safe-area 稳定，且不会变成泛 AI 卡片堆叠风。完成：抽取 `assistant-action-row` / `assistant-action-button` 和 `sheet-backdrop` / `sheet-panel` / `sheet-body-safe` / `sheet-actions`；lint/typecheck/build/diff 和临时本地 smoke route 的 360px/390px/430px action row + sheet 验证通过，临时路由已删除。
- [x] P2：AudioBubble 审计，确保播放态、已播放态、重要高亮与屏幕阅读体验清晰。完成：`docs/agent-reports/20260525-phase3-audio-bubble-orchestrator.md`；`AudioBubble` 增加本地化播放/暂停/未播放文案、`aria-label`、`aria-pressed`、`title`、未播放 `sr-only` 状态、focus-visible ring，并将装饰性播放图标和波形设为 `aria-hidden`；临时 `/audio-bubble-smoke` 在 360px/390px/430px 验证无横向溢出、2 个按钮具备可读标签和 pressed 状态、未播放文本可被读屏获取、重要高亮存在、按钮高度 48px；未改音频上传、消息发送、媒体 URL、RPC、Push、Service Worker、Realtime、Storage、权限或数据库；临时 smoke route 已删除。

## Phase 4 — 页面任务

- [x] P1：`/me` 个人页视觉重设计。完成：身份摘要升级为新芽绿个人封面，头像操作并入身份区，设置/成员/日程改为彩色快捷导航，个人看板改为分色日期卡和轻量空态；保留长文本收缩、私密锁语义、头像上传、个人看板 RPC 与日程跳转逻辑；验证状态见 `docs/iteration-log/_latest.md`。
- [x] P1：`/chat` read-only 回归审计与最小 `mid` guard 修复。完成：`docs/agent-reports/20260525-phase4-chat-regression-orchestrator.md`；将 `/chat?mid=` 通知定位 guard 从一次性 boolean 改为按 message id 去重，允许同一 mounted chat page 继续处理后续不同通知目标；未改 Service Worker、Push payload、RPC、Realtime、Storage 或数据库。
- [ ] P1：真机/PWA 手动验证连续两个不同 `mid` 通知点击，确认每次都能滚动并高亮目标消息；覆盖 iOS/Android 可用设备、前台/后台/已打开 chat client。
- [x] P2：`ChatInput` 录音中 visual viewport / orientation 变化专项审计。完成：`docs/agent-reports/20260525-phase4-chatinput-recording-viewport.md`；采用隐私取消策略而不是静默重算 release/cancel safe rect；录音中 visual viewport `resize` / `scroll`、窗口 `resize` 和 `orientationchange` 会取消录音并展示隐私提示；未改录音服务、上传、发送、RPC、Push、Service Worker 或数据库；更新三语提示文案并用临时 route 验证 360px/390px/430px 授权 Dialog 无横向溢出，临时 route 已删除。
- [x] P2：`ChatMessage` 长文本/长地址/媒体/悄悄话 bubble smoke。完成：`docs/agent-reports/20260525-phase4-chatmessage-bubble-smoke.md`；临时 route 渲染真实 `ChatMessage` 覆盖长昵称、长无空格文本、长地址、图片、语音、悄悄话、删除和系统消息；360px/390px/430px 浏览器 smoke 未复现横向溢出，因此未改永久 `ChatMessage` 代码；临时 route 已删除。
- [ ] P0：`/chat` 回归审计：动态视口、输入栏、Realtime 补偿、消息定位、悄悄话、Push 点击回流和连续两个 `mid` 通知点击。
- [x] P1：`/chat` 消息 action menu viewport clamp。完成：菜单保留原始触发点并按实际 DOM 尺寸、`window.visualViewport` 和底部 composer 边界重算位置；dismiss/menu 层级沉淀为 `chat-action-dismiss-layer` / `chat-action-menu`；补齐 `role="menu"` / `menuitem`、Escape 关闭和焦点恢复；lint/typecheck/build/diff 与临时本地 smoke route 的 360px/390px/430px 验证通过，临时路由已删除。
- [ ] P0：`/schedule` 回归审计：月/周/日切换、详情面板键盘、评论输入、负责人响应、提醒状态和私密可见性文案。进展：`docs/agent-reports/20260525-phase4-schedule-regression-orchestrator.md`；已补 `ScheduleDetailPanel` modal 语义、初始焦点、焦点恢复、Tab 焦点圈、Escape 行为、visual viewport 高度跟随，并用临时 fixture 验证 360px/390px/430px 宽、520px 压缩高度下拒绝原因、评论输入/发送和编辑保存可触达；临时 fixture 已删除；未改日程 RPC、权限、Push、Service Worker、Realtime 或数据库；真实 360px/390px/430px 软键盘、私密可见性矩阵和提醒 Push 回流仍需验证后才能关闭本 P0 项。
- [x] P1：`/settings` 审计：Push 开关、家庭管理、owner 敏感操作、健康入口的视觉层级，以及长值 Row / DiagRow 收缩策略。完成：`docs/agent-reports/20260525-phase4-settings-orchestrator.md`；新增 `settings-row-*`、`settings-family-code-*`、`settings-action-grid` 语义，设置页长家庭名、长家庭代码、Push 诊断值、按钮组和提醒健康入口在 360px/390px/430px smoke 中无横向溢出；未改 Push、API、RPC、Service Worker、权限或数据库逻辑；临时 smoke route 已删除。
- [x] P1：`/me` 审计：头像、个人看板、今日事项、长昵称和空态。完成：`docs/agent-reports/20260525-phase4-me-orchestrator.md`；页面头部、身份卡、头像操作、个人看板标题、事项卡片 meta chip、空态和私密锁标识完成最小布局/a11y 修复；临时 `/me-layout-smoke` 在 360px/390px/430px 验证无横向溢出，私密锁有屏幕阅读器标签，最小交互目标 36px；未改 avatar 上传、个人看板 RPC、日程跳转、Push、Service Worker、权限或数据库逻辑；临时 smoke route 已删除。
- [x] P1：`/members` 审计：成员列表、角色、移除/守护入口、长昵称。完成：`docs/agent-reports/20260525-phase4-members-orchestrator.md`；成员行拆为身份区和操作区，360px/390px 保持上下布局、430px 起回到左右布局；长昵称、管家名、最近活跃文案和 badge 可收缩/换行；移除按钮提升到 `min-h-10`，守护/悄悄话入口保留可读标签；临时 `/members-layout-smoke` 在 360px/390px/430px 验证无横向溢出；未改成员 RPC、移除 API、owner Auth、Realtime、Push、Service Worker、权限或数据库逻辑；临时 smoke route 已删除。
- [ ] P2：账号与家庭流程页面审计：`/`、`/verify-family-code`、`/create-family`、`/join`、`/login`、`/register`、`/forgot-password`、`/reset-password`。
- [ ] P2：`/admin/system-health` 审计：保持运维清晰，summary 在 360px 不拥挤，但不要扩展为大面积企业 dashboard。
- [ ] P3：`/offline`、`/image-preview`、`/mood-tree` 审计：完善边界状态、图片预览顶部按钮换行和视觉一致性。

## Phase 5 — A11y 任务

- [ ] P0：补齐所有 icon-only 按钮的 `aria-label` 或 `title`。
- [ ] P1：确认表单控件有 label，搜索/筛选控件有屏幕阅读名称。
- [ ] P1：确认 Dialog/Sheet 可用键盘完成，危险操作有确认，并补齐 modal 语义、焦点进入/恢复和 Escape 行为。
- [ ] P1：确认消息 action menu 有合理 role、Escape 关闭、焦点返回和 dismiss layer。
- [ ] P1：确认焦点态可见，`focus-visible` 没有被覆盖。
- [ ] P2：确认状态不只依赖颜色表达，尤其是私密日程紧凑锁标识和 RoleSelect selected state。
- [ ] P2：确认动效尊重 `prefers-reduced-motion`。

## Phase 6 — Performance 任务

- [ ] P1：聊天页 UI 改造后检查首屏渲染、滚动流畅度、长列表更新抖动。
- [ ] P1：日程页 UI 改造后检查月视图、筛选、详情面板打开性能。
- [ ] P2：审计图片和头像尺寸，避免布局跳动和过大资源。
- [ ] P2：审计动画和阴影，避免移动端 GPU/合成层负担过高。
- [ ] P2：检查是否有可拆分的重组件，但不得破坏实时状态或交互时序。

## Phase 7 — Validation 任务

- [ ] P0：每个 UI 代码任务运行 `npm run lint`。
- [ ] P0：每个 UI 代码任务运行 `npm run typecheck`。
- [ ] P0：每个 UI 代码任务运行 `npm run build`。
- [ ] P0：每个任务运行 `git diff --check`。
- [ ] P1：手动检查 360px、390px、430px，无横向滚动、无文字溢出、关键按钮可触达。
- [ ] P1：聊天相关改动手动回归消息发送、图片、语音、位置、悄悄话、通知点击。
- [ ] P1：日程相关改动手动回归新增、编辑、删除、筛选、评论、负责人响应、提醒状态。
- [ ] P1：浏览器/真机补测 W4 未完成的 360px、390px、430px 宽度检查；本轮 in-app Browser 被 `net::ERR_BLOCKED_BY_CLIENT` 阻断。
- [x] P2：补充浏览器端验收方案：Vitest `test` 与 S29 Playwright `test:e2e` 已通过；真机和服务端权限矩阵见 `docs/browser-regression.md`；尚无 `test:lhci`。

## 新芽绿统一（2026-09-13 用户已确认）

- [x] S1 / P1：公共 token、按钮、输入、页面壳；浅绿深字与对比度。
- [x] S2 / P1：设置页去渐变重阴影，沿用真实权限与通知状态。
- [x] S3 / P1：个人/成员页的标题、列表和操作图标；账号流程沿用公共基础。
- [x] S4 / P1：聊天导航与输入工具图标、普通气泡与管家卡视觉；不改发送/录音/私密。
- [x] S5 / P1：日程头部、月份控制、普通分类色与详情控件；不改日期/RPC/提醒。
- [x] S6 / P1：360/390/430px 页面与浮层验证、视觉QA、lint/typecheck/build。

- [ ] S7 / P1：真机补测 iOS/Android 键盘、录音、日程详情评论与 PWA 安全区；管理员独有区域补测。

- [x] S8 / P2：设置页使用公共 section-card 与按钮、统一分区层级和触控尺寸（用户确认整体风格一致）。

- [x] S9 / P2：Imagegen 花园彩色家庭/日程/成员/个人图标，替换主题入口，保留操作图标与可访问名称。

- [x] S10 / P2：补齐图片、位置、悄悄话、加号、麦克风彩色图标，覆盖聊天和日程同类入口。

- [x] S12 / P2：精简聊天页顶部栏，删除重复的 “Family” 副标题；个人入口不再使用默认人物图标，头像首次解析时显示昵称首字，完成后显示真实头像。

- [x] S13 / P2：修复聊天背景图未按视口缩放的问题；背景图使用 `cover` 居中覆盖且不重复，不改背景缓存、消息滚动或输入栏行为。

- [x] S14 / P2：按用户标注移除设置页身份区的“个人页”按钮。

- [x] S15 / P2：设置页只保留“退出登录 / 切换家庭”，移除“退出该家庭”按钮及页面内无用处理函数，普通退出继续保留成员身份。

- [ ] S16 / P1：修复日程网络失败导致 Toast 连续堆叠。已实现稳定 Toast context、同类同文案提示去重、可见数量上限、日程后台失败提示合并与 30/60/120 秒冷却、联网恢复触发同步及三语网络错误文案。2026-09-26 类型检查通过；21 个测试文件、141 项测试通过，含 14 项临时弱网专项检查。真实手机及 360/390/430px 视觉回归、lint/build 尚未执行，等待最终验收。

- [x] S17 / P1：修复聊天页个人头像偶发显示方形破图图标。`MemberAvatarCircle` 在图片加载失败时回退昵称首字，并在容器和图片两层固定圆形裁切；头像 URL 更新后可重新尝试新图片。类型检查通过；当前聊天页确认头像容器为 44×44px、圆角 9999px、`overflow: hidden`，昵称首字回退正常。

- [x] S18 / P2：精简个人页重复身份文案。昵称与家庭角色的本地化名称相同时隐藏角色标签，保留管理员/成员标签；不同文案仍完整显示。确认设置页家庭代码、邀请和管理员操作整区仅管理员渲染，操作前再次检查管理员身份并使用创建者账号验证，无需调整权限代码。`npm run typecheck` 通过；当前 `/me` 页面确认昵称“爸爸”仅显示一次，管理员标签和三个功能入口正常保留。

- [x] S19 / P2：精简个人页重复导航入口。移除聊天页已有入口的成员和家庭日程快捷按钮，仅保留全宽设置入口；保留个人日程内容中的查看日程操作。未修改聊天页导航、成员/日程功能、权限、API、RPC 或数据库。验证未执行。

- [x] S20 / P2：将个人页设置入口移到标题栏右侧并替换刷新按钮，删除页面中部重复设置卡片；保留页面自动刷新机制和个人日程看板。图标按钮包含 `aria-label` 与 `title`。未修改权限、API、RPC 或数据库。验证未执行。

- [x] S21 / P2：个人页点击头像直接触发既有头像文件选择流程，移除独立上传/更换头像按钮；有头像时仍保留删除头像操作，无头像时不产生空白占位。头像按钮补齐动态 `aria-label`、`title`、disabled 与键盘焦点样式。未修改上传、压缩、Storage、身份、权限、API、RPC 或数据库。验证未执行。

## 2026-10-05 三步稳定性优化（用户要求统一最后验证）

- [x] S22 / P1：Dialog 遮罩、Escape、替换和卸载统一返回取消结果；补齐 Tab 焦点圈与背景焦点隔离。统一 lint/typecheck/test/build/diff 通过；360px/390px/430px 和 520px 压缩高度下取消结果、焦点圈、触发按钮焦点恢复及边界通过本地隔离页面验证，临时路由已删除。
- [x] S23 / P1：日程列表与详情读取防止过期响应覆盖当前视图，关闭详情后不得被旧请求重新打开；关联评论、协作和提醒状态同步防护。按业务修复遵守 AGENTS，不作为视觉 polish。统一自动检查和请求代次回归通过；真实登录日程的弱网、连续切换和权限矩阵仍需手动回归，见本轮记录。
- [x] S24 / P2：聊天长记录保留 DOM 锚点和组件状态，使用实际高度与原生 content-visibility 减少屏幕外布局/绘制，媒体按接近视口加载。统一自动检查通过；360px/390px/430px 下 1000 条真实 ChatMessage 实例无横向溢出，第 10/999 条定位可用，媒体激活范围约 10–15 条；实际媒体播放、已读和通知回流仍需真机回归，见本轮记录。
- [x] S25 / P1：图片/语音/头像上传有超时及取消能力；媒体缓存隔离、容量和退出清理；CI build 与说明文档同步。按业务/缓存安全修复遵守 AGENTS。统一自动检查及超时/取消/隔离/容量/签名回归通过；真实上传与 PWA 场景仍需手动回归，见本轮记录。

- [x] S26 / P1：真实账号回归及个人页头像上传退出防护。真实日程日期/月/筛选/详情和关联读取的旧响应防护、三类媒体上传、浏览器 120 秒超时、真实退出/切换家庭缓存清理均已验证；补齐个人页卸载/身份变化时中止头像上传，并在准备、上传、保存和缓存后的异步边界检查取消与缓存代次。个人页受控延迟上传离开后 XHR 中止已验证。最终自动检查与测试对象清理状态见本轮记录；真机 PWA、软键盘、麦克风和多身份权限矩阵仍待验证。

- [x] S27 / P1：日程后台刷新保留评论、私密接收人和编辑草稿；个人页刷新去重及失效保护。按业务修复遵守 AGENTS；统一自动检查通过，浏览器覆盖 Realtime、慢响应、详情切换、新草稿、并发刷新与过期头像/错误。
- [x] S28 / P2：聊天消息共享视口/尺寸观察器，减少无关消息重渲染，保留 DOM 锚点、媒体与长按行为。1000 条实际分页消息在三档移动宽度无横向溢出；观察器维持 1+1，离开后释放；锚点、菜单、图片预览及语音播放通过。
- [x] S29 / P1：新增 Playwright `test:e2e`，13 项浏览器回归通过，覆盖真实页面的请求乱序、草稿、上传取消、Dialog 焦点和长聊天；使用合成数据隔离生产。CI 已接入；真机及服务端权限矩阵见 `docs/browser-regression.md`，本轮未完成这两类外部验收。

- [x] S30 / P1：录音授权等待、取消、后台/视口变化、离开及日程切换的取消防护；按业务隐私修复遵守 AGENTS，不调整视觉或发送架构。通知点击在窗口导航失败时恢复目标，取消旧滚底任务；167 项单元/回归和 29 项浏览器回归通过，正常录音及已提交记录的协作通知保持完整。
- [x] S31 / P1：服务端媒体权限路径回归与生产权限配置对账完成；实际 anon 多身份 RPC 检查 17 项通过，生产事务内测试写入已全部回滚。已记录覆盖边界；真机 PWA、真实媒体签名 HTTP 和实网通知链路仍待外部验收，见 `docs/browser-regression.md`。

## 2026-10-05 后续三步执行（本地完成，外部待验收）

详细范围、时序矩阵、文件和完成标准见 `docs/message-stability-plan.md`。本组按业务一致性与本地隐私修复遵守 AGENTS，不调整视觉或替换消息架构。

- [x] S32 / P1：缓存快照改为增量合并，长历史发送/撤回/通知保持列表；上传预览、旧修订拒绝与 Realtime 副作用一次触发已验证。1000 条后文字发送/撤回、图片并发、长历史语音/位置及 1200 条历史的通知早期目标通过。
- [x] S33 / P1：退出/切换同步失效，版本贯穿网络、IndexedDB、游标和 UI；原生事务中止、同身份重登/延迟清理、双标签页及锁归属通过。旧缓存经授权 RPC 重建，数据库版本/容量不变。
- [ ] S34 / P1：本地统一验收完成，lint/typecheck、184 项单元/回归、41 项浏览器、build（39 页）及 diff 均通过；360/390/430px、前序录音/通知/日程/个人页回归通过。真实 HTTP 媒体签名、iOS/Android PWA 键盘/麦克风/系统通知仍待可操作环境与设备；保留外部未验收状态，见 `docs/iteration-log/_latest.md`。

## 商用首版准备（邀请家庭正式使用）

本组属于用户明确授权的业务稳定性/隐私修复，遵守 AGENTS；保持聊天、日程、身份、Realtime、Push 与 Storage 架构。验收明细见 `docs/commercial-readiness.md`。

- [x] S35 / P0：补齐家庭页面恢复身份与跨标签页退出防护，媒体使用共享会话版本；216 项单元/路由与 52 项浏览器统一回归通过，覆盖请求乱序、原生缓存、保护页面和发送后阅读历史。
- [x] S36 / P0：凭据移出 Push 诊断 URL、JSON 流式限额、邀请注册与邮件并发控制；旧版创建家庭 RPC 撤权 migration/schema/健康检查已同步并在生产应用，18 项实际 anon 权限及 262 项数据库健康检查通过。邀请名单/Auth 配置、实网邮件与 HTTP 签名另在 S38 验收。
- [x] S37 / P0：升级 Next.js 16.3.8/React 19.3.0，最终 lint/typecheck、216 项单元/路由、52 项浏览器、build、8 项本地生产 HTTP 和 diff 通过；生产 audit 0，开发工具链 7 项 high 单独保留跟踪。S38 外部准入未完成。
- [ ] S38 / P0：生产撤权 migration 与数据库对账已完成；实网只读预检发现 Auth `disable_signup=false`，需关闭直接公共注册并复验 admin 注册/既有登录/密码恢复。当前管理台需登录、fchat 无隔离分支、测试 URL/设备未提供。真实签名/上传/Push/邮件、真机和含 Storage 的恢复演练见 `docs/commercial-acceptance-runbook.md`；未完成前不能标记商用验收完成。

## 2026-12-18 四轮移动端迭代（逐项验收）

- [x] QA-001 / P1：先隔离跨标签回归的时间条件，保留七天过期全量同步，单独覆盖旧游标。仅改合成用例。
- [x] R1 / P0：F-011、015 输入栏发送范围保护（UX-001、002、003）。成员失效不降级为群发，保留草稿并提供重选与放弃，组合输入零提交。仅限发送前交互，不改身份、消息契约或媒体授权。
- [x] R1b / P2：F-012、014、015、022 聊天导航与更多面板（UI-003），保留头像、日程、成员及四个工具与原入口，补三语短标签。
- [x] R2 / P0：F-026、027、033 日程编辑焦点与提交（A11Y-001、UX-004）。创建时避让底栏，保留筛选值、私密范围和提醒。
- [x] R2b / P1：F-025、028、032 日程卡片独立操作、日期可读性及紧凑日程（A11Y-002、005、UI-001），保留详情直达及危险确认。
- [x] R3 / P2：F-036、040、041 成员联系入口与个人日程空态，保留定向悄悄话、助理、头像和四组日程。
- [x] R3b / P1：F-037、042 设置邀请操作真实反馈与语言（UX-005、A11Y-006），保留管理员边界及遮罩。
- [x] R4 / P1：F-002、007、008、044、045 共用易用性（A11Y-004、008、009、UX-006），加入错误定位、邀请条件、缩放和减少动态效果。
- [x] R4b / P1：F-016、017、018、023 聊天消息操作的键盘入口和相册链接名称（A11Y-003、007）。沿用原菜单、长按、右键和私聊限制，长列表只增加一个键盘入口。
- [ ] UX-007 / P1：保留历史连续通知定位间歇性失败的独立跟踪。不得在 UI 轮修改通知或同步行为。

## 2026-12-18 第五轮 · 移动端验收与隐私

- [x] R5a / P0：F-033、034，TC-004、017、024、029。日程悄悄话只使用明确选择的收件人，失效暂停，带草稿退出需放弃确认。只改发送前交互与测试，不改服务端权限。
- [x] R5b / P1：F-015、028、038、045，TC-017、019。危险确认文字对比和关联触控，保留原取消及确认逻辑。
- [x] R5c / P2：F-041、042、044，TC-025、011。补齐设置页提醒健康日英提示并验证根语种。设置页按白名单来源返回个人页或聊天，保留直达。
- [x] R5d / P1：F-011、013、015、021、022、033、034、035、043。补充合成私聊录音、输入法、助理、通知定位和剩余验收矩阵。真机与实网结果另列，继续受 S38 约束。
- [x] R5e / P1：F-021、024，UX-007、TC-015。只改已渲染聊天记录的定位滚动和插入历史后的可见性，要求目标行完整可见。保留历史加载、信号、目标选择、角标、Push、SW 与同步逻辑，通知真机验收仍单列。
- [x] R5f / P2：F-001，TC-017。首页登录、忘记密码热区补足 44px，保持链接与身份恢复不变。
- [x] R5g / P1：F-033、034，TC-004、024、028、035，D02。先聚焦日程会话再缩小可视高度时让输入和发送保持可见，仅调整抽屉内滚动。验证 360/390/430 的 520px 压缩、横屏、恢复、私聊和组合输入。

## 2026-12-18 移动布局逐项优化

逐轮执行 lint、typecheck、test、build、git diff --check 与受影响的浏览器回归。固定合成数据核对 360、390、430px 前后截图，最终执行全量浏览器回归。每轮单独回退该项的展示差异，保留已有未提交修改。

- [x] R6 / P1：F-011、015、018、021、022。聊天阅读与书写区按日期和发言人整理，保留每条消息相册入口、隐私标识、长按、历史与目标定位。
- [x] R7 / P1：F-025、028、032。日程浏览视图压缩重复空态与日历留白，保留搜索、视图切换、今日定位、私密范围和独立操作。
- [x] R8 / P1：F-027、033、034。详情抽屉突出时间与负责人，保留提醒、会话、编辑、键盘避让和确认。
- [x] R9a / P2：F-036、037。成员通讯录区分家人与助理，保留悄悄话和管理权限。
- [x] R9b / P2：F-040、041。个人页精简身份区与日程空态，保留头像操作和四组完整列表。
- [x] R10a / P2：F-037、042、044。设置页将家庭代码与邀请动作就近排列，保留遮罩、通知和权限边界。
- [x] R10b / P2：F-001、002、007。欢迎页重新安排插图和入口，保证短屏、长文案及身份恢复路径。
- [x] R11 / P1：F-011、015、033、034。聊天和日程共用书写区的多行草稿按可视空间自适应，高度受限时内滚；不得改变选人、组合输入、录音或发送逻辑。

## R12 起 · 连续开发，集中验收

本批勾选表示已实现并通过本地自动化回归。真机及外部服务验收单列，沿用原有权限与数据流。
- [x] R12a / P1 聊天本地查找、历史定位与返回最新。
- [x] R12b / P0 收件人切换和草稿保护，长按私下回复，保留录音取消。
- [x] R12c / P1 语音进度、媒体与通知反馈、长文本和键盘操作。
- [x] R13a / P1 日程按日期跳转、筛选和密集日浏览。
- [x] R13b / P1 创建及编辑快捷操作、未保存内容保护、提交互斥。
- [x] R13c / P1 日程会话选人、状态与详情交互。
- [x] R14 / P2 家人查找、身份和邀请路径，保留管理确认。
- [x] R15a / P2 个人安排与快捷导航。
- [x] R15b / P2 设置分组、状态反馈与安全操作入口。
- [x] R16a / P1 邮箱账号、密码输入和恢复反馈。
- [x] R16b / P1 欢迎、创建、家庭代码与加入路径。
- [x] R17 / P1 共享控件、移动视口、可达性、异步与弱网反馈。
- [x] R18 / P0 聊天背景偏好按本机成员区分，保留旧设置的可见性校验与恢复默认入口。
- [x] R19 / P2 相册加载重试、浏览与移除反馈，隔离平台维护页交互。
- [x] R20 / P2 返回成员和个人列表时恢复阅读位置，完善键盘逐项填写和移动端短屏操作。
- [x] R21 / P1 设置页修改密码失败时保留弹窗和输入，显示可重试的错误，防止重复提交。保留创建者验证和成功后重新登录流程。
- [x] R22a / P1 Android 锁屏消息投递。统一聊天与悄悄话即时、补发和重试的传输优先级，保留安全摘要、接收人和前台抑制。实网与锁屏真机另验。
- [x] R22b / P1 通知设置按当前设备核对订阅和最近推送。失效时提示重新开启，恢复前台不复活已停用端点，停用只针对当前设备。
- [x] R23a / P2 小芽角色统一。用同一套原创角色素材串联成员、工具栏、助理消息及等待反馈，保留真实成员身份、角色权限和确认卡操作。
- [x] R23b / P1 助理互动。聊天页提供安全快捷入口、进场招呼和点按回应，保护草稿、悄悄话、录音及通知定位。支持键盘与减少动态效果，隔离验证三种移动宽度。
- [x] R24 / P1 以一套浅色布局替换聊天页。保留原背景、壁纸、气泡与聊天工具，小芽居中互动，助理仅作为明确选择的文字收件对象。已用合成数据验证三宽、键盘、录音、私聊和确认卡。
- [x] R25 / P1 仅重排聊天页。按用户参考图调整顶部悬浮控件、小芽比例、气泡边距、胶囊输入与底部五个入口。保留浅色、壁纸、相册、悄悄话和录音。已用合成数据核验三宽、短屏、焦点和聊天操作。
- [x] R26a / P0 统一小芽称呼和文字收件人判定。保留悄悄话优先、独立草稿、失败重试和确认卡，防止误发到家庭。
- [x] R26b / P1 由居中小芽和右上锁分别进入助理与悄悄话，附件栏只放图片和位置。保留动画、成员快捷方式、私下回复、退出与重选。
- [x] R26c / P2 整合家庭菜单、刷新与回到最新，按设置页来源精简重复返回入口。保留权限、壁纸、未读定位和键盘操作。三项已用隔离工程检查与合成浏览器回归验证。
- [x] R27 / P1 恢复聊天加号的悄悄话、家庭助理快捷入口，保留顶部操作。复用收件人选择与助理草稿保护，隔离核验四项布局、焦点、误发与私聊边界。
- [x] R28 / P2 移除聊天页家庭菜单的「聊天背景」和说明，保留图片设背景、现有壁纸与设置页恢复默认操作。隔离验证菜单和壁纸权限。
- [x] R29 / P2 移除聊天右上角的悄悄话快捷按钮，保留搜索、加号四项、私聊状态和收件人保护。隔离执行 lint、typecheck、test、build 和移动端聊天回归。
- [x] R30 / P2 相册复用成员页与个人页的箭头页头，保留来源返回、头像、照片数和大图关闭后的焦点。隔离验证聊天、成员、个人页返回与三宽布局。
- [x] R31 / P1 聊天页头透明悬浮，让消息与原壁纸延伸至顶部。保留菜单、小芽、搜索、首条位置和隐私提示。执行隔离 lint、typecheck、test、build 和三宽交互回归。
- [x] R32 / P2 聊天家庭菜单和下拉刷新共用进度、成功与失败重试提示。缓存回退和同步占用不报成功，保留草稿与隐私边界。隔离工程检查和 21 项合成浏览器回归通过。
- [x] R33 / P1 聊天手动刷新在弱网下及时更新收件人状态，断网时停止等待并忽略旧请求，保留草稿和既有同步边界。隔离工程检查与 8 项刷新回归通过。
- [x] R34 / P2 聊天下拉刷新只识别从列表顶部开始的单指向下手势，保留原距离和菜单刷新，减少横滑、缩放及长按时误触。隔离工程检查、27 项聊天回归与三宽预览复核通过。
- [x] R35 / P0 修复成员页进入悄悄话或小芽时误进家庭群聊。首次渲染按目标路由确定收件人，保留非法私聊暂停、草稿隔离与待确认逻辑。隔离工程检查、23 项聊天回归和个人预览发送目标核对通过。
- [x] R36 / P2 从个人页经成员页进入相册、日程和邀请设置后逐级返回，保留聊天来源。修正合成日程筛选。隔离工程检查、96 项浏览器回归及三宽预览复核通过。
- [x] R37 / P1 日程负责人链接失效或有歧义时提示重选，详情打开时立即移入焦点。工程检查通过，38 项专项回归中 37 项首轮通过，1 项超时后单独复测通过。
- [x] R38 / P1 聊天重要通知移到搜索旁，点开查看、定位或确认取消。隐藏位置详情，处理已读状态失败、页头遮挡和消息边缘裁切。隔离工程检查与 59 项相关浏览器回归通过。
- [x] R39 / P1 区分本机收起和全家取消。长按原消息可在本机恢复通知，存储写入失败时仍可连续查看。隔离工程检查与 10 项专项浏览器回归通过。
- [x] R40 / P1 聊天消息时间保留完整时分和右侧留白，长昵称优先收缩，连续消息不挤压时间。随 R41 补做三宽回归。
- [x] R41 / P1 统一消息头像、称呼、时间和气泡的对齐，完善长昵称、大字体、长链接和私聊收件人显示。保留相册快捷入口、分组边界和消息操作。隔离工程检查及 21 项浏览器回归通过。
- [x] R42 / P0 避免锁屏后聊天在后台上报送达和已读，回到可见聊天后补报。保留现有消息同步、推送筛选、身份校验及批量上限。隔离工程检查和 47 项合成回归通过，锁屏真机另验。
- [x] R43 / P1 核对锁屏恢复后的本机推送状态，处理显示误差、请求重复和异常恢复。保留主动停用、设备和成员隔离。5 项模拟 Android 和 19 项订阅测试通过，真机另验。
- [x] R44 / P1 重要通知按列表可视区读取已读状态，重新打开时更新。保留私聊过滤、本机收起、原消息定位及全家取消确认。长姓名、时间及历史定位等 29 项浏览器专项通过。
- [x] R45 / P1 从通知跳到较早的单条消息后，可在聊天和搜索中分批补载中间记录，防止误报已到最早。沿用现有可见性与分页接口。含冷启动、失败重试及多页补载的 32 项浏览器专项通过。
- [x] R46 / P0 保留管理员已停用及降权状态，复核管理员授权、跨域和审计日志的隐私边界。10 项服务端模拟用例通过，生产角色配置另验。
- [x] R47 / P0 消息撤回后隐藏通知旧预览，清除消息记录中的正文和媒体引用，收紧本地消息缓存的成员隔离。原生 IndexedDB 与跨标签页回归通过。
- [x] R48 / P1 固化正式发布前的安全检查，覆盖 API 响应隐私、账号、消息、日程、媒体、通知、依赖和本地数据库权限。已验证本地检查，远端必需状态检查待配置核实，S38 仍阻断发布。
- [x] R49 / P2 欢迎页重排插画、家庭入口与账号操作，标语随语言切换。保留身份恢复和创建分流，验证三语、短屏和横屏。
- [x] R50 / P2 加入页统一返回、标题、输入、角色和主按钮，找回代码与字段就近排列。保留独立找回表单、重名恢复和键盘操作。
- [x] R51 / P2 注册页复用入口布局，简化步骤与账号分流。保留邀请提示、密码保护、重复注册恢复和防重复提交。
- [x] R52 / P2 落地相册方案 C（时光相册 × 日历生活双模式融合、温暖空状态）与 `/image-preview` 深色沉浸式底部单手操作栏、统一灯箱视觉。保留现有 RPC、媒体签名、身份校验与键盘焦点恢复。
- [ ] P2 小芽时间解析目前要求数字时刻。单独评估“明天九点”等汉字表达，核对日期、时段、标题和多条提醒，保留待确认机制。
- [ ] P0 真机复核。iOS 和 Android 验证私聊换人、输入法选字、录音中断、软键盘与安全区，以及锁屏通知的安全摘要和回流。
