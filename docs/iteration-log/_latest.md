# UI Iteration Latest

## 2026-12-21 · 第十四批续 · 聊天启动与历史定位

- **audit / select**　Codex，`TASKS_UI.md` Phase 6。对照上一版 P14。延迟首份本地快照后，原版已完成成员校验却仍在等待，10 秒内四项启动请求均未发出。另在浏览器追踪中两次看到自动跟随先于滚动事件运行，已定位到旧消息的页面被拉回底部。试验过全局提前校验和首页提前加载会话脚本，后者把约 60 KB 脚本提前到加载结束前，就绪中位数只缩短 2 毫秒，首页转聊天最长任务中位数增加 29 毫秒。两种方案均已撤掉。
- **implement**　`lib/memberRestore.ts` 从 `lib/familyService.ts` 拆出已有成员校验与单次交接，保留原导出。`app/page.tsx` 确认有本地会话后按需加载。`app/chat/page.tsx` 只在校验成功后展示数据、发起四项读取。可用的同步结果不等首份缓存，空结果或失败在原超时内等待兜底。离页、切换身份或初始加载结束后忽略迟到的快照。最近完整气泡从 28 条调整为 20 条。延迟跟随前核对实际位置，向上移动达到 120 px 时停止跟随。
- **implement**　`lib/messageCache.ts` 保留缓存版本、家庭、成员和可见性过滤，按创建时间和 ID 排序，取窗口后再复制并规范化。原生 IndexedDB 中 1,000 条可见记录读取最近 100 条，规范化从 1,000 次降为 100 次，仍读取该成员的全部缓存记录。两组数据、七种窗口共 14 组输出一致，含同时间戳、旧版本、私聊、跨家庭和撤回。
- **滚动与缓存复现**　`tests/browser/{member-session,chat-performance,message-history}.spec.ts` 覆盖校验暂停、快照延迟与失败兜底、滚动事件先后顺序。修复前在滚动事件前释放回调会丢失历史位置，修复后两种顺序和旧消息定位各重复 8 次，24 次均通过。独立实验把首个只读查询成功回调延迟 1 秒，两版各 5 次。直达聊天就绪中位数 2301 → 1416 毫秒，新版 5 次均在回调返回前就绪。其他存储操作正常，整库阻塞未模拟。
- **validate / review**　隔离副本 lint、typecheck、41 个文件 294 项单测、build（37 个静态页面）、Chromium 全量 222 项、生产构建复跑其中 28 项、git diff --check 均通过。首批 100 个锚点，9 次分页加载至 1,000 个锚点，6 次跨页定位全部命中，回到底部偏差 0 px。360×640、390×844、430×932 检查聊天、相册时间线和日历，所测控件未裁切，无横向溢出。键盘开关大图和切页正常。
- **启动对照**　Chromium 156，390×844，DPR 2，CPU 4 倍减速，禁用 Service Worker。仓库 `tests/performance` 生产构建与合成数据，交换顺序两轮，每版每场景 10 次，共 80 个有效样本。就绪中位数（毫秒，原 P14 → 本次）为直达聊天 1498.5 → 1278，首页转聊天 1665.5 → 1418.5，访客 1053.5 → 1040.5，日程月视图 1427 → 1399.5。直达最长任务 185 → 163.5 毫秒，首页转聊天最长任务 185 → 185.5 毫秒。直达首批 JS 298702 → 298463 字节，首页首批 JS 保持 176908 字节。两种聊天入口的五项启动请求均各发一次。
- **主线程**　另用 Chromium 性能时间线和 CPU 调用栈，分别采集新版两个入口各 3 次。校验前最长任务内，V8 解析与编译时间中位数分别为 106.2 和 110.8 毫秒，6 次任务内均未记录到主线程样式更新、布局或绘制。应先用真机确认公共启动脚本的解析和模块初始化开销。
- **风险与后续**　四项目标中仅首批 JS 达标，直达、首页转聊天、直达最长任务分别超出目标 78、18.5、13.5 毫秒。每版每入口另做 3 次带追踪的观察，直达和首页转聊天就绪中位数分别为 1542 → 1575、1561 → 1709 毫秒，未复现常规测试的提速。计算后续预取，脚本总量中位数分别增加 1228 和 583 字节。新版 6 次追踪的最长任务均在成员校验前结束，应优先分析这一阶段的脚本。仍需 iOS、Android 真机弱网与键盘复核。无新增依赖、数据库迁移、API、RPC、权限、Push 或 Service Worker 改动。回滚时一并还原本轮页面、三个服务与缓存文件和三份浏览器用例。

## 2026-12-21 · 第十四批 · 聊天首屏、长历史与离屏媒体

- **audit / select**　Codex，`TASKS_UI.md` Phase 6。基线 `634b8b2`。首批 100 条合成短消息全部挂载完整气泡，首次定位时布局读取集中在主线程。选择减少首屏布局、拆分非必需模块、控制离屏工作量，保留消息原文、鉴权顺序与实时订阅。
- **implement**　`app/chat/page.tsx`、`components/{ChatMessage,ChatMessageRow,ChatMessageViewport}.tsx` 读取浏览器首轮布局结果，共享消息操作回调。首批保留最近 28 条完整气泡，较早的普通短文本保留正文、焦点入口和定位锚点，长文本先测量。翻历史后允许按实测高度回收，用户滚动可取消自动跟随。图片离屏保留行高，普通文本不创建图片与音频订阅。`app/album/page.tsx`、`components/{AudioBubble,EffectOverlay}.tsx` 减少离屏动画、全屏模糊与阴影，尊重系统减少动态效果偏好。
- **implement**　聊天页与 `components/ScheduleReminderNotifier.tsx` 按需加载通知、语音、助手与日程操作，保留即时订阅与异步会话复核。`lib/{clientValidation,validation,mediaLimits}.ts` 拆分浏览器与服务端校验，共用上传限制。`lib/{assistantActionService,familyService,importantNotificationService,keeperService,scheduleService,messageService,imageCompression}.ts` 改用相应入口，上传时加载图片压缩模块。服务端保留原 Zod 错误类型。
- **validate / review**　新增 `lib/clientValidation.test.ts` 和 `tests/browser/chat-performance.spec.ts`。隔离副本通过 lint、typecheck、41 个文件 294 项单测、build（37 个静态页面）、Chromium 全量 217 项、生产构建复跑其中 19 项、git diff --check。360×640、390×844、430×932 的聊天、相册时间线与日历未见横向溢出或所测控件裁切，键盘开图、关闭和切页正常。
- **长历史与媒体**　每版独立连续翻页一次。100 条短消息时页面元素 1305 → 584，完整气泡 100 → 28。1 次初始读取、9 次分页后，两版均保留 1000 个锚点，6 次跳转命中，回到底部偏差 0 px，完整气泡均为 14。50 张合成图片两轮均只下载 50 次，返回底部没有新增签名或下载。进入聊天时活动加载动画从 44 个降至 0 个，P14 三个采样点均为 0。返回底部后两轮平均 JS 堆约从 8.23 降至 6.91 MiB。
- **启动对照**　Chromium 156，390×844，DPR 2，CPU 4 倍减速。仓库 `tests/performance` 合成数据、无 Service Worker，交替顺序两轮，每版每场景 10 次，共 80 个有效样本。就绪中位数（毫秒，P13 → P14）为直达聊天 1551.5 → 1353、首页转聊天 1623 → 1619.5、访客 1018 → 1014、日程月视图 1376.5 → 1444。直达聊天最长任务中位数 279.5 → 174.5，首批 JS 329761 → 298702 字节。聊天两种入口的五项启动读取各 1 次。日程月视图正式样本慢 4.9%。另测 20 个样本，正文出现后两帧的中位时间从 1009 降至 974.5 毫秒，未复现变慢。不同测量结果有波动，暂不判定为稳定提速或退化。
- **风险与后续**　首批 JS 达到 300000 字节目标，直达 1200 毫秒、首页转聊天 1400 毫秒与最长任务 150 毫秒仍未达到。P13 三次标题栏同步测量各耗 118–204 毫秒，P14 三次均未见超过 8 毫秒的被测布局调用。另三次 P14 追踪的最长任务均在会话校验请求前，后续优先分析启动脚本。首次操作可能等待按需模块，需 iOS 和 Android 真机复核弱网语音、上传、软键盘、照片内存与 GPU 能耗。无新增依赖、数据库迁移、API、RPC、权限、Push 载荷或 Service Worker 改动。回滚时一并还原上述页面、组件、校验模块、服务与对应测试。

## 2026-12-21 · 第十三批 · 相册签名、会话校验与跨页在线状态

- **audit / select**　Codex，`TASKS_UI.md` Phase 6。在 `07a46e0` 的本地生产构建复现四个问题。48 张照片发出 48 次签名请求，聊天转个人页先报离线，快速返回聊天可沿用上次成功校验，退出时只按本标签页索引清理会漏掉其他标签写入的图片。对应的四项新增回归用例在原版均失败。
- **implement**　`app/album/page.tsx`、`lib/imageTransfers.ts` 和 `lib/imageCache.ts` 在原有 4 个并发槽内合并相册缩略图的缓存未命中项。批次满或最后一组就绪就放行，另设 80 ms 兜底定时器。切换视图共用观察器，离开后断开。保留的图片 URL 按 32 项和 16 MiB 编码体积淘汰，正在显示的图片等释放后再回收。
- **implement**　`lib/mediaCacheStore.ts` 用共享版本标记协调标签页，在支持 Web Locks 的浏览器串行更新索引和清理。退出按实际缓存键清除旧版本。`app/page.tsx`、`app/chat/page.tsx` 和 `lib/familyService.ts` 仅允许首页成功校验后在 2.5 秒内向聊天页传递一次结果，校验身份、设备与缓存版本，页面隐藏即取消。其他返回重新验权。`components/AppPresenceTracker.tsx` 和 `lib/foreground.ts` 将在线心跳统一到根布局，去掉聊天页卸载时的离线信号。
- **validate / review**　隔离副本中 `npm run lint`、`npm run typecheck`、`npm run test`（40 个文件，290 项）、`npm run build`（37 页）和 `git diff --check` 通过。`npm run test:e2e` 使用本机 Chromium 和隔离配置，全量 214 项通过，另跑生产构建专项 7 项通过。仓库未配置 `test:lhci`。新增会话、媒体索引单测和相册、前后台、成员会话、跨标签消息缓存浏览器用例。360×640、390×844、430×932 下检查聊天、时间线、日历、键盘开图及退出，未发现横向溢出或所测控件裁切。
- **测量**　48 张合成图片冷启动滚动到底部，三轮签名请求均为 13 次，其中一轮对每次签名增加 100 ms 延迟。每轮 48 次图片下载、1 次 `Cache.keys`、96 次 `Cache.match`。回到顶部新增 16 次本地缓存读取，无新增签名和下载。时间线切到日历后观察器创建数由 2 降至 1。三语首页进入聊天各验权 1 次，站内切页没有误报离线，提醒频道无重复订阅。
- **启动对照**　Chromium 156，390×844，DPR 2，CPU 4 倍减速，使用项目 `tests/performance` 在隔离生产构建上交换顺序测两轮，每场景每版 10 个样本，两版各 40 个样本均完成。就绪中位数（毫秒，原版 → 新版）为访客 1007.5 → 1011.5、首页转聊天 1740 → 1701.5、直达聊天 1453.5 → 1481.5、日程月视图 1433 → 1164.5。各场景调用次数不变，首批 JS 增加 207–250 字节。两轮聊天耗时变化方向相反，日程波动大，无法确认稳定提速。
- **风险与后续**　合成数据无法代表真机内存、弱网签名耗时和系统冻结后台标签的行为。用测试账号在 iOS 和 Android 复核相册快速滚动、前后台切换、跨标签退出和远端撤销成员资格。无依赖、数据库、迁移、API、RPC、Push 载荷或 Service Worker 改动。回滚时按上述三组客户端文件及对应测试恢复。

## 2026-12-21 · 第十二批 · 启动去瀑布化、词典拆包与媒体通道优化

- **audit / select**　Antigravity，`TASKS_UI.md` Phase 6。基于 `f180cb1` 本地基线（`perf:local -- 5`），定位并一次性落地五项高收益优化：`/`→`/chat` 重复 `validate_member` 与日/英双重冷启动、IndexedDB 串行等待、媒体 Cache 写入全表扫描及滚出 `180px` 闪灰重解码、140 KB 全量三语词典同步入包与聊天低频浮层未分割、跨路由重挂载提醒频道与 Presence 离线竞态，以及冷缓存媒体签名 `N+1`。
- **implement**
  - **阶段 1（启动与会话）**：`lib/authLocal.ts` 新增 `SESSION_CHANGED_EVENT` 与 `subscribeSessionChanges`；`lib/familyService.ts` 为 `safeRestoreSession` 增加 2500ms 同标签内存短窗口复用（绑定 `memberId:memberToken:deviceId`，仅缓存 `valid` 并在身份变更/退出时同步清空）；`lib/messageSync.ts` / `lib/messageRepository.ts` 新增 `hasCompletedTabFullSync`，冷启动保持全量对账、同标签热返回复用增量同步；`app/chat/page.tsx` 使用结构化 `loadErrorSource` 并将 `language`/`t` 移出启动依赖，并行预读 IndexedDB 但严格在 `validate_member` 返回有效后才提交渲染。
  - **阶段 2（媒体缓存与相册）**：`lib/mediaCacheStore.ts` 引入内存元数据索引消除写入 `O(N)` 扫描并放开并发 `readCachedImageBlob`，增加 `onMediaCacheOwnerCleared` 同步通知；`lib/imageCache.ts` 新增 32 张上限会话隔离 `objectURL` LRU（`enabled=false` 时仍返回 `url: null` 卸载屏外 `<img>` 位图，回滑同步命中，清理时同步 `revokeObjectURL`）；`app/album/page.tsx` 改为容器级单例 `IntersectionObserver` 按格订阅并用 `memo` 包装 `AlbumThumb` 与 `CalendarDayPhotoCell`。
  - **阶段 3（拆包减负）**：将 `lib/i18n.ts`（`139,845 B` → `48,522 B`）中的日语/英语词表拆至 `lib/locales/ja.ts`（`48,703 B`）与 `lib/locales/en.ts`（`40,035 B`），保留编译期 790 键 100% 对齐校验与 `translate()` 同步回退；`components/LanguageProvider.tsx` 改为异步加载并在同一提交批原子切换（带 `requestedRef` 防覆盖）；`app/chat/page.tsx` 对 `ChatSearch`、`EffectOverlay`、`KeeperRequestSheet` 使用 `next/dynamic`（`ssr: false`），`KeeperRequestSheet` 仅在打开时挂载。
  - **阶段 4（常驻频道与 Presence）**：将 `ScheduleReminderNotifier` 移出 `MemberSessionBoundary` 的 `key={pathname}` 边界（保留在 `ToastProvider` 内），通过 `callbacksRef`、`subscribeSessionChanges` 与 `watchMessageContext` 跨路由常驻单频道；`AppPresenceTracker` 改为常驻监听 + `pageRef` + `syncHeartbeatRef`，非聊天页切换不再发送 `active: false`，并移除根级 unmount `handleHide()` 以消除 StrictMode 假离线信标。
  - **阶段 5（批量媒体签名）**：`app/api/media/sign/route.ts` 在保留单条契约不变前提下新增向后兼容 `items` 批量接口（上限 20 条、单次鉴权、批量查 `album_items`、逐项独立校验权限且越权项返回 `{ url: null }` 不调用 `createSignedUrl`）；`lib/mediaClient.ts` 同微任务自动合并并保留 1 条直发与旧桩 `{ url }` 回退兼容。
- **实测（`perf:local -- 5`，390×844 / DPR 2 / 4× CPU 减速，Chrome `158.0.8127.36`，前后均 20/20 样本 0 失败）**
  - `guest`：FCP `684 → 648 ms`（-5.3%），LCP `740 → 688 ms`（-7.0%），readyMs `1449 → 1270 ms`（-12.4%），firstBytes `256,557 → 233,826 B`（-8.9%），jsBytes `199,322 → 176,616 B`（-11.4%），longest `514 → 389 ms`（-24.3%）。
  - `member`：FCP/LCP `460 → 452 ms`（-1.7%），readyMs `3157 → 2946 ms`（-6.7%），firstBytes `256,557 → 233,826 B`（-8.9%），jsBytes `199,322 → 176,616 B`（-11.4%），longest `529 → 450 ms`（-14.9%），requests `11 → 9`（-18.2%），resources `68 → 66`，`initialReads` `[2,1,1,1,1] → [1,1,1,1,1]`。
  - `chat`：FCP/LCP `440 → 380 ms`（-13.6%），readyMs `2760 → 2403 ms`（-12.9%），firstBytes `375,678 → 353,057 B`（-6.0%），jsBytes `352,156 → 329,557 B`（-6.4%），longest `542 → 465 ms`（-14.2%）。
  - `calendar`：FCP/LCP `440 → 324 ms`（-26.4%），readyMs `2107 → 1852 ms`（-12.1%），firstBytes `342,637 → 320,946 B`（-6.3%），jsBytes `320,281 → 298,611 B`（-6.8%），longest `407 → 350 ms`（-14.0%）。
- **validate / review**　`npm run lint`（0 错误 0 警告）、`npm run typecheck`（清理旧 `.next/types/app/mood-tree` 后通过）、`npm run test`（39 文件 / 279 项通过，含新增批量签名授权与微任务合并/回退测试）、全量 Playwright 21 个文件（去重 209 项通过，含日文冷启动单次校验与跨路由常驻频道/无假离线 Presence 回归）、`npm run build`（37/37 静态页）及 `git diff --check` 全部通过。未改数据库、RPC、`AGENTS.md`、`package.json`、`package-lock.json`、Push payload 或 Service Worker。
- **风险与后续**　本地基准基于合成数据且禁用 SW，真实弱网、`ja`/`en` 分包网络 RTT、真机内存/滚动与批量签名在生产环境的 DB 耗时仍待实网复核。回滚时可按阶段独立撤销对应分支改动（注意 `lib/i18n.ts` 与 `lib/locales/*`、`components/LanguageProvider.tsx` 需成组回退；`app/api/media/sign/route.ts` 保持单条向后兼容可独立回退）。

## 2026-12-21 · 第十一批 · 回归与测量

- **audit / select**　Codex，TASKS_UI.md 长历史复核。第七批的搜索耗时出现回退，切换时实测页头高度变量会传递给消息子树。
- **implement**　限制两项滚动区高度变量的继承，保留原计算表达式和不支持属性注册时的兼容路径。加入显式执行的本地采样命令，见 docs/local-performance.md。聊天页收到滚轮、触摸移动和历史导航按键时，及时取消排队中的跟随滚动。
- **validate / review**　千条历史做交替对照，生产构建复核滚动和搜索。首次全量回归 202/203，翻页后回到最新按钮缺失。保留原断言，新增同帧操作回归，检查移动后仍处于历史位置。
- **风险与后续**　旧浏览器可能保留原样式开销。回退时同时移除两条属性注册，不改动原来的滚动区布局规则。

## 2026-12-21 · 第十批 · 日程与其他页面

- **audit / select**　Codex，TASKS_UI.md 日程性能任务。对照 2 项和 200 项日程，另验跨月、密集记录、长备注及重复分组。复核个人页、成员、设置、注册、登录与系统健康入口。
- **implement**　当前范围查询与今日提醒的时间区间不同。只有无筛选且范围等于今天时才适合复用，已有该分支。保留详情的请求序号、评论草稿、权限和失效逻辑。
- **validate / review**　月、周、日、筛选及详情均使用合成数据。第九批生产构建各五次，2 项与 200 项的月历详情中位数为 315 和 309 ms，未见稳定的随量退化。开发测试并行时数值波动较大。另验详情切换、私密记录、账号、成员恢复和移动端交互。
- **风险与后续**　管理员只测本地入口与模拟请求，时区及超大日程量需真实设备复核。本批仅文档，回退不影响运行逻辑。

## 2026-12-21 · 第八批 · 相册与语音

- **audit / select**　Codex，TASKS_UI.md 媒体任务。合成相册 48 个格子在首屏即下载 48 次，重复图片也各下载一次。
- **implement**　相册保留原格子和预览，按可见区域及相邻 180px 加载，最多同时处理四个图片任务。不同身份及鉴权上下文分开。语音播放结束时清理音源。
- **validate / review**　274 项单测、66 项浏览器专项通过。模拟签名失效、重复图片、键盘选图、语音结束与媒体验权。五轮完整滚动的图片传输 48 → 47 次，峰值并发中位数 13 → 4。保留原始缓存上限和签名路径。
- **风险与后续**　原接口没有独立缩略图，已查看图片仍读取完整文件。需真机检查低内存与后台音频。回退时还原相册、图片任务及音频清理。

## 2026-12-21 · 第七批 · 聊天历史

- **audit / select**　Codex，TASKS_UI.md 长列表任务。千条消息超过 1.2 万个元素，缓存耗尽后仍重复读库。
- **implement**　分页保留原锚点和每页数量，精简观察器缓冲区外的普通文本，前插单行短文本先估高再实测，保留文本、相册链接和定位节点。多媒体、链接、悄悄话与焦点行保留完整组件。
- **validate / review**　271 项单测和 59 项专项通过，短文本估高后再通过 12 项。用合成消息覆盖首尾、重新排版、键盘焦点、右键菜单和观察器释放。实机读屏、快速惯性滚动需要再测。
- **风险与后续**　各行仍有定位节点，长历史的开销随消息量增加。回退时一起撤销列表、行组件与对应回归。

## 2026-12-21 · 第六批 · 欢迎页首屏

- **audit / select**　Codex，TASKS_UI.md 欢迎页性能任务。核对生产 HTML 与根 loading 边界，保留欢迎插画、三语、创建分流、成员身份校验。
- **implement**　入口直接展示，成员路由使用对应加载状态。将配置检查与 SDK 分开，按身份或创建意图加载相关依赖。
- **validate / review**　首轮五对生产构建样本的首批 JS 为 286,474 → 198,515 字节，LCP 中位数 944 → 624 ms。修正开发态挂载时重复校验后，271 项单测和 34 项入口、会话、刷新专项通过。测试使用本地合成数据，真机和 CDN 另验。
- **风险与后续**　观察弱网异步模块失败和登录流程。回退时一起恢复加载边界、入口和模块引用。

## 2026-12-21 · 第三批优化欢迎插画与本地图标

- **audit / select**　按 TASKS_UI.md 的 P2 图片性能任务核对 15 张 PNG 的源文件、实际显示尺寸和缓存路径。保留原图案、路径、透明边缘和欢迎页两个取景区域。未改用户头像、聊天媒体或应用安装图标。
- **implement**　9 张 Sprout 图标缩至 160 × 160，3 张角色图缩至 128 × 128，2 张重要通知图标缩至 96 × 96。欢迎页插画保留 853 × 1844 分辨率并优化调色板。欢迎页与角色选择器调整 `sizes`。通知图标直接使用预缓存地址，Service Worker 的预缓存和运行时缓存升级至 v17。
- **实测**　PNG 总量从 11,025,059 降至 862,519 字节，其中两张通知图标从 808,795 降至 13,543 字节。本地 Chromium 对比生产构建，欢迎页插画与两个入口图标的响应体合计在 360 × 640（1×）减少 47.9%，740 × 360（2×）减少 29.1%，390 × 844（2×）和 430 × 932（3×）变化均低于 1%。加入页三张角色图在上述视口分别减少 25.7%、27.4%、27.4% 和 0%。两页图片位置和尺寸不变，图片区域外截图像素一致，图内细节和色阶有轻微差异。
- **validate / review**　lint、类型检查、268 项单测、生产构建、25 项 Chromium 专项及差异检查通过。优化前后均复现过横屏长消息重新排版导致测试起点偏移 4px，测试改为等消息高度和指定位置稳定后再开通知，关闭后的精确对比保持不变。430px 用例另连续通过 5 次。
- **风险与后续**　实测 v16 缓存升级保留媒体缓存，断网后两张通知图标可解码，导航可回退到离线页。未做真机和线上 CDN 测量。未修改消息、Push 投递、API、RPC 或数据库。回滚时从优化前的版本恢复素材和对应组件，并递增缓存版本。

## 2026-12-20 · 第二批清理闲置组件、客户端封装和文案

- **audit / select**　按 TASKS_UI.md 的 P3 范围检查导入、动态调用、样式和三语文案。确认系统健康页直接访问自己的 API，退出时仍会动态清理消息与媒体缓存，日程评论使用现行记录接口。
- **implement**　删除 `BottomTabBar.tsx`、`Card.tsx`、`lib/admin/client.ts` 和 19 个闲置样式类。清理清单中的 31 个导出及仅由它们使用的类型、常量和校验定义。移除 67 个文案键的中日英译文和 2 条中文回退文案。同步设计系统，去掉浏览器测试中未使用的导入。
- **validate / review**　隔离副本通过 lint、类型检查、268 项单测、生产构建及 62 项 Chromium 专项。覆盖 360、390、430px、横屏、大字号、键盘操作、三语入口、账号与成员、系统健康、聊天、日程和通知。额外的 TypeScript 未使用声明检查和 `git diff --check` 通过。逐项对比确认其余 2,430 条文案未变，两批构建的路由清单相同。
- **风险与后续**　保留在用的鉴权、审计、推送和缓存清理逻辑。未改 API、数据库 RPC 或迁移。测试使用合成数据，尚未验证真机键盘、麦克风和系统推送。回退本批时只恢复本批删除的代码、样式、文案及对应文档。

## 2026-12-20 · 清理闲置页面和资源

- **audit / select**　按 TASKS_UI.md 的 P3 范围清理未接入的心情树原型和旧图标。保留图片预览、离线回退、重要通知的位置与语音图标、角色插图和整套 sprout 图标。
- **implement**　移除 `/mood-tree`、专属动画、旧日程悬浮按钮样式、学习模块类型、未使用的 `@supabase/ssr` 和 9 张旧图标。Service Worker 的预缓存清单去掉 5 张旧图标，升级至 v16，激活时只淘汰旧版预缓存和运行时缓存。未改推送投递、身份、API、RPC 或数据库。
- **validate / review**　隔离副本安装锁定依赖，lint、类型检查、268 项单测和生产构建通过。7 项 Chromium 专项覆盖聊天、重要通知、日程和个人页。另在本地生产构建验证 360、390、430px 下的欢迎、加入及注册页面，确认 14 张保留图标可加载、离线回退正常、模拟 v15 缓存升级保留媒体缓存。
- **风险与后续**　旧的心情树直达地址返回 404。未测试 iOS 或 Android 真机。回滚时一并恢复旧图标与预缓存清单，并更新缓存版本。

## 2026-12-20 · R52 家庭相册时光日历与图片预览

- **audit / select**　Antigravity，TASKS_UI.md P2/P3。基于用户在 Stitch Canvas 确认的方案 C（`17628648763716034709`），优化 `/album`（时光相册 × 日历生活双模式、温暖空状态、统一深色灯箱）和 `/image-preview`（顶部圆形返回与日期 + 底部安全区单行毛玻璃操作栏），沿用现有 `AlbumItem` 与 RPC。
- **implement**　`lib/format.ts` 新增 `dayShort` / `monthLong` / `weekdayLong` 缓存格式；`lib/i18n.ts` 对称补齐三语（zh/ja/en）相册视图、日历、空态与灯箱提示键；`app/album/page.tsx` 按本地时区聚合月份和日期，支持两档模式切换、月份跳转、`recordedDaysCount` 汇总、日历格照片封面（选中态精调为暖相纸白 `#fffdf9` 内边、深林绿细外框与轻柔浮起投影，并尊重 `prefers-reduced-motion`）及底部联动当日卡片，空态采用居中纯白卡片与相框嫩芽线性图标，灯箱与预览统一 `#0b0c0b` 画布；`app/image-preview/page.tsx` 精简顶栏并把「设为背景 / 查看原图」迁至底部单行毛玻璃胶囊栏。同步 `DESIGN_SYSTEM.md`、`TASKS_UI.md` 和 `tests/browser/family-actions.spec.ts`。
- **validate / review**　首轮 Playwright 发现 `recordedDaysCount` 浅拷贝滞留为 `0` 及 `day` 模式在 `zh-CN` 输出 `12/18`，已修正为直接写回原分组对象并改用 `dayShort`（`12月18日`）。`family-actions.spec.ts`、`app-regression.spec.ts`、`chat-row-layout.spec.ts`、`member-session.spec.ts` 共 44 项合成 Chromium 用例最终全部通过（覆盖 360/390/430px 三宽、中日英切换、读取重试、删除焦点恢复与设壁纸确认）。本轮未改数据库、API、RPC、Storage、Push 或 Service Worker。最终 `lint`、`typecheck`、`test`、`build` 与 `git diff --check` 在本次记录后统一执行验证。
- **风险与后续**　浏览器验证使用合成数据，真机手势滑动、系统安全区、动态大字体及真实图片签名加载仍待真机复核。回滚时仅需撤销本轮 `feat/r52-album-calendar-preview` 分支改动（恢复 `app/album/page.tsx`、`app/image-preview/page.tsx`、`lib/format.ts`、新增 i18n 键及对应文档与测试）。

## 2026-12-20 · R51 受邀注册与入口联调

- **audit / select**　Codex，TASKS_UI.md P2。注册页与加入页共用返回、标题和提交控件，保留受邀邮箱、家庭代码直达、登录与密码找回。
- **implement**　app/register/page.tsx、app/globals.css、components/ui/{EntryControls,FamilySetupStep,AccountFields}.tsx、lib/i18n.ts、tests/browser/entry-accessibility.spec.ts。右上角显示步骤，密码要求与标签对齐。修正 360px 双倍字号进度溢出，短屏收紧页头间距，切换角色时按钮位置不变。同步 DESIGN_SYSTEM.md 和 TASKS_UI.md。
- **validate / review**　隔离副本 lint、typecheck、267 项单测、build、git diff --check 通过。R49–R51 分轮通过 25 个不同的 Chromium 项目用例，含入口 14、返回 2、密码 5、会话 3、语言 1。三语检查覆盖 360/390/430px，补查 520px 压缩高度、双倍字号和横屏。无新依赖，未改 Auth、API、RPC、数据库或权限。
- **风险与后续**　浏览器使用合成数据，未验真实邮件、设备字体和系统键盘。真机复核日文输入、密码自动填充与安全区。回滚时按入口恢复页面与共享组件，保留已有校验、找回和防重逻辑。

## 2026-12-20 · R50 加入家庭

- **audit / select**　Codex，TASKS_UI.md P2。找回操作靠近家庭代码，保持独立提交、重名恢复和角色单选。
- **implement**　app/join/page.tsx、app/globals.css、components/ui/{EntryControls,PageHeader,Xiaoya,TextField,AccountFields}.tsx、components/RoleSelect.tsx、lib/i18n.ts 统一标题、返回、表单和角色。tests/browser/entry-accessibility.spec.ts 补充找回后的焦点和输入保留。复核 R49，显式标注装饰图，收紧窄屏间距，放大字号时让出图标空间。
- **validate / review**　修正类型和图片标注后隔离 lint、typecheck、267 项单测、build、git diff --check 通过。9 项加入与返回专项通过，调整后复跑入口与尺寸检查 6 项通过，含三宽、短屏、横屏和日文大字号。未动账号服务、角色权限和会话读写。真机键盘和邮件投递未测，回滚仅恢复展示组件及对应样式。

## 2026-12-20 · R49 欢迎页入口

- **audit / select**　Codex，TASKS_UI.md P2。原图标语固定为日文，账号入口拥挤。保留当前会话恢复、创建家庭分流和三语切换。
- **implement**　app/page.tsx、app/globals.css 分区展示原图与可缩放标题。lib/i18n.ts、components/ui/LanguagePicker.tsx 加入本地化标语和首页选中标记，tests/browser/entry-accessibility.spec.ts 覆盖入口可点性。
- **validate / review**　隔离副本 lint、typecheck、267 项单测、build、4 项 Chromium 专项及 git diff --check 通过。三语覆盖 360×667、390×844、430×932、740×360。未做真机视觉验收。无新增素材、身份或网络逻辑。后续替换插图需复核裁切，回滚时一并恢复原图展示和标题。

## 2026-12-20 · R48 正式发布前安全检查

- **audit / select**　Codex，TASKS_UI.md P1。将隐私和权限回归纳入正式发布条件，补齐响应头与开发依赖检查。
- **implement**　next.config.mjs、app/api/media/sign/route.ts 设置来源、类型与缓存策略，补充媒体签名和响应头测试。package-lock.json 在既有范围内更新依赖。package.json、scripts/check-local-permissions.mjs、.github/workflows/ci.yml、AGENTS.md、SECURITY.md 和 docs/browser-regression.md 分别落实本地权限、CI、发布与核实要求。
- **validate / review**　基于 df3c207 工作区，隔离安装后分项执行，全依赖 npm audit 为 0，267 项单测、193 项 Chromium、lint、typecheck、build、git diff --check 通过。另核对本机生产构建的聊天页和三个 API 响应头、5 种本地环境异常、错误目标时发布命令停止。本地目录 261 项无失败或警告，18 项权限用例通过并回滚。未改数据库、接口契约、RPC、Push 或 Service Worker。
- **发布限制**　托管扫描、远端 CI 与强制合并限制未核实。S38 保持阻断，生产 Auth、Storage、部署配置、真实投递与真机待验。回滚时单独处理响应策略、锁文件或检查脚本，仍须完成等效检查。
- **发布复核**　PR #127 增加 Playwright 的 GitHub 错误标注，定位到 R38 的三档屏宽测试在视口切换完成前记录旧位置。tests/browser/important-notices.spec.ts 等待聊天页适配目标高度并连续两次处于相同的底部位置，再打开通知。关闭时仍立即核对高度、滚动位置和焦点。隔离复跑 360、390、430px 各 3 次通过，未修改产品行为或放宽断言。

## 2026-12-20 · R47 撤回内容与消息缓存隔离

- **audit / select**　Codex，TASKS_UI.md P0。合成数据复现撤回后重要通知仍显示旧预览，以及缓存层保留已撤回内容、接收非本身份记录。
- **implement**　app/chat/page.tsx 优先显示撤回状态。lib/messageNormalization.ts 清除撤回记录的正文、媒体引用、位置与附加内容。lib/messageCache.ts、lib/messageCacheLifecycle.ts、lib/messageList.ts 在读写时核对身份和可见性，下次写入时清理旧记录。保留接收人、顺序、撤回标记和通知管理入口。
- **validate / review**　消息缓存与通知用例修复后通过，补充旧记录断言后复跑 9 项 Chromium 存储测试通过。覆盖相同成员换凭据、跨家庭、跨标签页、过时快照和 1000 条历史。未改服务端可见性或签名有效期。若缓存流程异常，优先停用受影响的缓存读取，保留私密过滤。

## 2026-12-20 · R46 平台管理员授权

- **audit / select**　Codex，TASKS_UI.md P0。初始邮箱名单重复写入已有管理员档案，可能恢复已停用或已降权的账号。
- **implement**　lib/admin/server.ts 仅读取已有档案，首次建档需已验证的名单邮箱，遇到并发创建时保留先写入的角色。更新最近访问时复核角色和状态。该文件与 app/api/admin/system-health/route.ts 不再透出服务商原始异常。
- **validate / review**　tests/adminAccess.test.ts 先复现原行为，修复后 10 项合成授权与错误处理测试通过，覆盖新建、降权、停用、并发、来源和日志。未改 Auth、数据表、RPC 或接口契约。生产档案与真实 Auth 会话需另验，异常时暂停管理操作，避免恢复覆盖既有档案的逻辑。

## 2026-12-20 · R45 补齐通知与最近消息之间的历史

- **audit / select**　Codex，TASKS_UI.md P1。128 条记录只加载最近 100 条后，跳到第 1 条使搜索误报已到最早，第 2 至 28 条无法加载。
- **implement**　app/chat/page.tsx 单独记录通知跳转后的分页位置，聊天和搜索共用按页补载。复用 listMessagesBefore、可见性过滤与消息去重。同步 lib/i18n.ts、DESIGN_SYSTEM.md、tests/browser/important-notices.spec.ts。
- **validate / review**　原搜索用例复现后通过。修正测试按钮类型，隔离 typecheck、lint、253 项单测、构建、git diff --check 和 32 项 Chromium 专项通过。覆盖冷启动、224 条跨页、请求失败、连续点击和私聊草稿。个人云预览在 360、390、430px 常规及短屏大字体复核。未改数据库、RPC、消息同步、Push 载荷或 Service Worker。可独立回滚本轮补载逻辑及文案，后续真机复核锁屏回流。

## 2026-12-20 · R44 重要通知按需读取与定位

- **audit / select**　Codex，TASKS_UI.md P1。打开 24 条通知时会同时查询全部已读状态，旧消息的定位依赖固定延迟。
- **implement**　components/ImportantNoticeBar.tsx 按列表可视范围加载已读和媒体，重新打开时重新查询。app/chat/page.tsx 过滤非当前家庭及私聊通知，等原消息渲染后定位。仅主动选择重要通知时将焦点移至消息，同步 tests/browser/important-notices.spec.ts。
- **validate / review**　隔离 typecheck、lint、253 项单测、构建、git diff --check 和 29 项浏览器专项通过。个人预览构建在 360、390、430px 下核对时间、通知定位、草稿、本机恢复。保留家庭取消确认，未改 RPC。回滚限通知面板和定位处理，继续检查跨页跳转后的历史记录。

## 2026-12-20 · R43 本机推送状态

- **audit / select**　Codex，TASKS_UI.md P1。恢复前台时事件可能重复触发查询，停止通知后仍可能命中旧状态。
- **implement**　lib/pushNotificationService.ts、lib/usePushNotificationControls.ts 按身份和设备合并并发检查，停用优先于缓存，存储失败仍继续取消订阅。app/settings/page.tsx、lib/i18n.ts 区分停用、系统拦截、需续订及诊断失败。同步 lib/pushNotificationService.test.ts 和 tests/browser/android-push.spec.ts。
- **validate / review**　修正诊断失败时的提示优先级，5 项模拟 Android 和 19 项订阅测试复测通过，工程检查同 R44。保留主动停用和成员隔离，不改推送载荷或 Service Worker。回滚限设置提示和客户端订阅检查。系统权限及真实订阅需另验。

## 2026-12-20 · R42 后台消息回执

- **audit / select**　Codex，TASKS_UI.md P0。模拟锁屏 65 秒后后台仍能收到同步信号，过早上报送达可能使服务端跳过推送。
- **implement**　app/chat/page.tsx 在页面隐藏时暂停送达和已读计时，恢复可见后按当前身份补报。tests/browser/chat-receipts.spec.ts 覆盖锁屏后收到群聊及悄悄话、回执发出前锁屏。
- **validate / review**　两种情形均先复现再修复。隔离工程检查、250 项单测及 47 项浏览器专项通过。回滚限客户端回执调度，未改同步、服务端筛选或权限。待 Android 和 iOS 真机锁屏验收。

## 2026-12-20 · R41 聊天消息与时间对齐

- **audit / select**　Codex，TASKS_UI.md P1。补验 R40，390px 下复现首行相册入口高度只有 28px。
- **implement**　components/ChatMessage.tsx、components/ChatMessageRow.tsx 和 app/globals.css 将头像放在边缘、时间靠内，统一 44px 触控高度和日期分隔，私聊收件人贴近气泡。同步 DESIGN_SYSTEM.md 和 tests/browser/chat-row-layout.spec.ts。
- **validate / review**　隔离 typecheck、lint、250 项单测、构建、git diff --check 和 21 项 Chromium 用例通过。360、390、430px 使用三语、16 与 22px 根字号，检查时间边界、相册链接、长昵称、换行、分组和私聊。保留消息与授权逻辑，真机字体待复核。回滚限消息组件和对应样式。

## 2026-12-20 · R40 聊天消息时间留白

- **audit / select**　Codex，TASKS_UI.md P1。用户反馈聊天时间仍被遮挡。
- **implement**　components/ChatMessage.tsx 为时分保留单行宽度，自己发送的消息首行向内留出半个 rem。昵称优先收缩，连续消息单独保留时间的宽度。
- **validate / review / record**　按用户要求未运行测试或构建。已实现，待验证。保留原时间格式、分组、气泡和相册链接，未改数据或权限。后续复核窄屏长昵称和连续消息，回滚仅需恢复本轮消息行样式。

## 2026-12-20 · R39 本机恢复重要通知

- **audit / select**　Codex，TASKS_UI.md P1。点开通知后，原消息菜单误显示“设为重要通知”。设备偏好写入失败时，连续查看两条会重新显示第一条。
- **implement**　app/chat/page.tsx 根据家庭通知状态生成菜单，本机恢复不请求设置或移除。lib/importantNotificationPreference.ts 写入失败时保留当前会话的收起状态。同步 lib/i18n.ts 和 tests/browser/important-notices.spec.ts。
- **validate**　隔离 typecheck、lint、test（250 项）、build、git diff --check 通过。模拟存储已满的连续查看用例先失败，修复后连同恢复、取消和私聊等 10 项 Chromium 专项全部通过。个人云预览复核本机恢复和长按菜单。
- **review / record**　按家庭和成员隔离，切换身份后丢弃旧请求结果。设备禁止写入时重载可能再次显示通知。无数据库、接口、RPC 或推送改动。回滚可单独恢复本机偏好及菜单逻辑。待真机长按复核。

## 2026-12-20 · R38 聊天页头重要通知

- **audit / select**　Codex，TASKS_UI.md P1。常驻横条遮挡聊天并显示位置坐标，右侧消息时间被外层圆角裁切。
- **implement**　app/chat/page.tsx、components/ImportantNoticeBar.tsx、app/globals.css 将通知收在搜索旁，点开原生对话框，定位时聚焦原消息。位置只标明类型，已读状态失败可重试，取消全家通知需确认。components/ChatMessageViewport.tsx 移除外层圆角裁切。同步 lib/i18n.ts、DESIGN_SYSTEM.md 和 tests/browser 下的 fixtures.ts、important-notices.spec.ts。
- **validate**　隔离 typecheck、lint、test（250 项）、build 和 git diff --check 通过。430px 用例改为先等待视口变化后的滚动稳定，再检查开关通知的阅读位置，59 项相关 Chromium 回归通过。合成预览复核 320、360、390、430、768px 和短屏，手机宽度另测大字体。
- **review / record**　保留透明页头、小芽、搜索、私聊收件人与草稿、离线及刷新失败提示。无数据库、接口、RPC 或推送改动。仅更新个人云预览。回滚时一并恢复原通知栏和页头布局。待真机复核软键盘与系统返回。

## 2026-12-20 · R37 失效的日程负责人和详情键盘焦点

- **audit / select**　Codex，TASKS_UI.md P1。预览中不存在的负责人被自动改为全部，详情刚出现时按 Esc 有 1/6 次未关闭。
- **implement**　app/schedule/page.tsx 等待成员列表，遇到无效、空白或重复负责人时保留筛选意图，提供重新选择和清除路径。详情首次绘制前聚焦取消按钮。同步 lib/i18n.ts 三语提示与 tests/browser/schedule-interaction.spec.ts。
- **validate**　隔离 npm run lint、typecheck、test（250 项）、build 和 git diff --check 通过。npm run test:e2e 专项首轮 37/38 通过，成员日程二次加载超过 45 秒，原用例独立重跑 30.7 秒通过。个人预览用合成数据复核 360、390、430px 的正常入口及返回，390px 检查失效、重复、重选、清除和小芽卡片定位，连续 10 次打开后首次按 Esc 均关闭。
- **review / record**　失效筛选不发起全员范围搜索，保留独立的今日计数、日程权限和编辑确认。无 migration、接口、RPC、推送或 Service Worker 改动。仅更新个人云预览。下一步在真机复核系统返回键、键盘与锁屏通知。可单独回滚本轮筛选及焦点处理、三语提示和用例，保留 R36 的逐级返回。

## 2026-12-20 · R36 成员页逐级返回与入口核对

- **audit / select**　Codex，TASKS_UI.md P2。从个人页经成员页进入相册，再点两次返回会到聊天页。合成预览的日程请求携带正确负责人，但返回相同列表。核对 lib/scheduleService.ts 及 supabase/schema.sql，原查询有负责人条件。
- **implement**　app/members/page.tsx、app/album/page.tsx、app/settings/page.tsx、app/schedule/page.tsx、lib/pageOrigin.ts 和 components/ui/PageHeader.tsx 只传递已知的上级页面。tests/browser/fixtures.ts 按请求筛选合成数据，tests/browser/family-actions.spec.ts 核对逐级返回、重新加载和实际事项。
- **validate**　隔离 npm run lint、typecheck、test（250 项）、build、test:e2e（96 项 Chromium）和 git diff --check 通过。个人预览 360、390、430px 复核日程详情、相册、两位负责人的事项、返回和缩短视口。小芽只创建待确认卡，私聊只发给目标家人。
- **review / record**　保留直接聊天入口、返回按钮名称和列表位置，拒绝任意返回地址。未修改数据库、API、RPC、权限、推送或同步。预览仅用合成数据。真机返回键待核对。回滚需同时恢复来源解析和四个页面的调用。下一轮处理失效负责人及详情焦点。

## 2026-12-19 · R35 成员页进入悄悄话与小芽

- **audit / select**　Codex，TASKS_UI.md P0。个人预览复现两个入口均打开群聊输入框。客户端跳转渲染时，浏览器地址可能仍指向成员页。
- **implement**　app/chat/page.tsx 使用 useSearchParams 和 Suspense，在可编辑前按目标路由初始化发送对象。tests/browser/family-actions.spec.ts 和 xiaoya.spec.ts 检查首次发送、私聊对象和小芽待确认流程。
- **validate**　隔离 lint、typecheck、250 项单测、构建、23 项合成 Chromium 回归及 git diff --check 通过。个人预览复核 360、390、398、430px、反复返回、收件人失效和模拟发送请求，未发生群发或自动确认。
- **review / record**　保留私聊优先、显式退出和原校验，未改数据库、API、RPC 或推送。仅更新个人预览，待真机复核成员入口。回滚此处路由修改会重新引入误发风险。

## 2026-12-19 · R34 聊天下拉刷新防误触

- **audit / select**　Codex，TASKS_UI.md P2。合成触控向右 195px、向下 89px 时误触刷新。
- **implement**　app/chat/page.tsx 在消息列表顶部识别同一手指的向下滑动，保留 72px 门槛。取消、多指、横滑和已打开长按菜单时不触发。同步 DESIGN_SYSTEM.md、tests/browser/chat-refresh.spec.ts。
- **validate**　隔离 lint、typecheck、250 项单测、构建、27 项合成 Chromium 专项及 git diff --check 通过。触控模拟中原横滑、短拉和长按拖动均未误触，向下 115px 刷新一次。个人预览核对 360、390、430px 下的提示、重试和草稿。
- **review / record**　保留原生滚动和家庭菜单。未改数据库、RPC、API、推送或同步逻辑。仅更新个人预览，真机弱网与触控待复核。回滚可单独恢复手势判断和测试，保留 R33。

## 2026-12-19 · R33 聊天刷新中断与收件人保护

- **audit / select**　Codex，TASKS_UI.md P1。合成请求延迟时，已返回的收件人失效状态被小芽读取阻塞，断网后仍可能提示刷新成功。
- **implement**　app/chat/page.tsx 按本次刷新与身份分别接收结果，断网时结束等待并停用重试，恢复联网后可重试。tests/browser/chat-refresh.spec.ts 补充慢响应和重试后旧响应返回的用例。
- **validate**　隔离 lint、typecheck、250 项单测、构建、8 项合成 Chromium 刷新回归与 git diff --check 通过。
- **review / record**　保留草稿、原同步锁与缓存逻辑，未修改接口、RPC 或数据库。未连接真机。下一轮处理侧滑误触。回滚只需恢复本轮的刷新处理和对应断言。

## 2026-12-19 · R32 聊天手动刷新反馈

- **audit / select**　Codex，TASKS_UI.md P2。家庭菜单和下拉刷新缺少进度与结果提示。核对 lib/messageSync.ts，失败或同步锁占用时仍可能返回缓存。
- **implement**　app/chat/page.tsx、app/globals.css、lib/i18n.ts 统一手动刷新反馈，防止重复触发。成功提示 2 秒，离线、超时、同步占用和部分失败可重试或关闭。失败的读取保留原数据。同步 DESIGN_SYSTEM.md 和 tests/browser/chat-refresh.spec.ts。
- **validate**　隔离 npm run lint、typecheck、test（250 项）、build、test:e2e（21 项聊天专项）与 git diff --check 通过。个人预览以合成数据核对 360、390、430px、短屏、横屏、放大字号、三语、键盘焦点和失败重试。
- **review / record**　刷新提示不包含聊天内容，后台同步保持静默。保留透明页头、悄悄话目标与草稿。未修改数据库、API、RPC 或 Realtime。仅更新个人预览，下一步在真机弱网下检查下拉手势和重连。回滚时恢复本轮手动刷新处理、样式、文案和测试，保留 R31。

## 2026-12-19 · R31 聊天页头透明悬浮

- **audit / select**　Codex，TASKS_UI.md P1。页头原本独占高度，消息与壁纸在小芽下方被截断。按用户要求仅调整聊天顶部。
- **implement**　app/chat/page.tsx、app/globals.css 按页头与提示条高度设置消息区重叠和滚动留量，空白处允许直接操作下方消息。保留菜单、小芽、私聊标识、搜索、通知和首条定位。同步 DESIGN_SYSTEM 与 tests/browser/xiaoya.spec.ts。
- **validate**　隔离 lint、typecheck、250 项单测、构建、git diff --check 及 23 项合成 Chromium 回归通过。另在个人预览核对 360、390、430px 竖屏、短屏和横屏下的消息点击区域、重要通知展开与离线提示。手动刷新可补回模拟缺失消息，失败反馈另列 P2。
- **review / record**　未改壁纸授权、消息同步、数据库、API 或 RPC。仅更新个人预览。真机安全区与键盘仍待复核。回滚时一并恢复页头结构、滚动样式及相应断言。

## 2026-12-19 · R30 统一相册返回按钮

- **audit / select**　Codex，TASKS_UI.md P2。相册的文字返回链接独占一行，大图关闭按钮误称返回聊天。
- **implement**　app/album/page.tsx 复用 components/ui/PageHeader.tsx，箭头与头像、标题、数量同行。大图箭头回到相册，原缩略图消失时聚焦页头返回。同步 i18n、DESIGN_SYSTEM 与 family-actions.spec。
- **validate**　与 R29 合并执行隔离 lint、typecheck、250 项单测、生产构建、git diff --check 和 24 项合成 Chromium 专项回归，均通过。个人预览复核三条返回路径、直接访问和重复来源参数，360、390、430px 下中日英 125% 字号无横向溢出。
- **review / record**　保留 pageOrigin、移除确认和媒体权限。未改数据库、API、RPC。可单独回退相册页头、大图、共享组件、文案及测试。仅更新个人预览，真机触控待复核。

## 2026-12-19 · R29 精简聊天右上角

- **audit / select**　Codex，TASKS_UI.md P2。移除右上重复的悄悄话按钮，保留加号四项与私聊提示。
- **implement**　app/chat/page.tsx 与 globals.css 改用独立搜索按钮。ChatInput 去掉只服务于顶部选人的状态同步和方法。同步 i18n、DESIGN_SYSTEM、xiaoya、composer-privacy 和 mobile-acceptance 测试。
- **validate**　结果见 R30 联合回归。覆盖搜索焦点、加号选人和取消、草稿、收件人失效、输入法、小芽防误发、三宽和横屏。
- **review / record**　私聊仍显示锁、收件人和退出操作，保留成员与消息内的私下回复。未改发送与授权逻辑。回退时仅还原顶部入口、关联状态、文案、样式和对应测试。

## 2026-12-19 · R28 精简聊天页家庭菜单

- **audit / select**　Codex，TASKS_UI.md P2。按用户截图移除家庭菜单里的「聊天背景」，保留壁纸操作。
- **implement**　app/chat/page.tsx 移除默认背景下的折叠说明和自定义背景下的快捷链接。保留图片设背景、家庭设置恢复默认。同步 DESIGN_SYSTEM.md、xiaoya.spec 和 family-actions.spec。
- **validate**　隔离 typecheck、lint、250 项单测、构建、diff 检查与 8 项合成 Chromium 回归通过。个人预览 3100 复核 360、390、430px 常规和短屏菜单、四个快捷入口、助理防误发和私聊收件人保护。未测真机。
- **review / record**　壁纸存储、媒体权限、数据库、API、RPC 未改。仅更新个人预览。回滚可恢复家庭菜单原条件分支、图标导入和对应测试与说明。

## 2026-12-19 · R27 聊天加号恢复四项快捷入口

- **audit / select**　Codex，TASKS_UI.md P1。按用户要求恢复底部单手操作，保留顶部小芽和悄悄话。核对输入框、助理目标、选人、草稿和录音保护。
- **implement**　ChatInput、globals.css、i18n、DESIGN_SYSTEM 与 xiaoya.spec。图片、位置、悄悄话、家庭助理共用原图标和入口处理函数。取消选人回到加号。私聊时禁用助理，明确退出后才可使用。
- **validate**　隔离 lint、typecheck、250 项测试、生产构建及 diff 检查通过。合成 Chromium 31/31。另发现 320px、125% 字号英文标签越界，按文字分配列宽并为窄屏大字号增加两行布局，复测 12/12，三语 36 组布局检查通过，覆盖 360、390、430px 和横屏。未生成截图。
- **review / record**　未改消息发送、助理解析、权限、接口和动画。个人预览用合成家庭核对顶部与加号、确认卡和私聊原文。真机软键盘仍待 iOS 与 Android 实测。回滚只需撤销本轮快捷入口、菜单布局、文案与对应测试。

## 2026-12-19 · R26 入口整合与小芽收件人保护

- **audit / select**　Codex，TASKS_UI.md R26a–c。核对聊天、设置、个人页、成员快捷方式、助理意图与卡片、原壁纸和返回来源。此前手输 @小芽 未命中旧称呼，附件菜单重复提供两种收件人入口。
- **implement**　app/chat、ChatInput、lib/chatInputDraft 统一文字目标与草稿保护，悄悄话优先，收件人失效继续拦截。Xiaoya、globals.css 与 i18n 整合顶部入口和底部工具。保留进场和回应，点按只选中助理。家庭菜单按身份展示设置与邀请，按壁纸状态展开用法或定位现有设置。合并回到最新，保留首条未读、下拉、手动刷新与错误重试。app/settings 按来源精简快捷链接。同步 DESIGN_SYSTEM 和相关测试。
- **validate**　隔离 typecheck、lint、250 项测试与生产构建通过。合成 Chromium 分步 7/7、27/27，合并后 46/46。覆盖私聊、助理、录音、输入法、通知、长历史、壁纸、角色和返回。另以 125% 字号检查 320、360、390、430、780px 和横屏，三语复核按钮可达性。个人预览 3100 用合成家庭复核助理确认卡、私聊原文与设置，未截图。无 test:lhci 脚本。
- **review / record**　原配色、动画和身份权限保留。未改数据库、API、RPC、Push 或 SW。手输“明天九点”保留草稿并提示，改为“明天9点”生成待确认卡。真机键盘和触控留待 iOS、Android 复核。仅更新个人预览。回滚时按 R26c、b、a 依次还原导航、组件与收件人逻辑和对应测试，保留 R25 及此前改动。

## 2026-12-19 · R25 聊天页顶部与底部重排

- **audit / select**　Codex，TASKS_UI.md P1。对照用户提供的 Muse 与 R24 截图，保留家庭聊天配色、壁纸、相册、身份与权限。核对顶部操作、消息列表、输入和可视视口逻辑。
- **implement**　app/chat、globals.css、ChatInput、ChatMessage、ChatMessageRow、Xiaoya、lib/i18n 与 DESIGN_SYSTEM。小芽居中进场，两侧提供家庭菜单、搜索和悄悄话。短对话靠近底部，点发件信息仍可去相册。胶囊输入栏下方仅在聊天页提供五个入口，软键盘占用视口时收起。
- **validate**　隔离 lint、typecheck、231 项测试、构建和 diff 检查通过。Chromium 首轮 87/88，撤回测试点到整行中部空白。改为点实际气泡，复跑 27/27，覆盖千条历史、输入法、录音、私聊、通知定位、导航、壁纸与助理。另修复 320px 放大字号时按钮相交，125% 字号下复测 320、360、390、430、780、844px 的溢出和点击位置。无 test:lhci 脚本，未生成截图。
- **review / record**　使用合成数据复核个人预览，未改其他页面、服务端和权限。正式站未发布。iOS 与 Android 真机键盘、安全区和触控仍需实测。回滚仅撤销本轮聊天组件、样式、文案与对应测试变更。

## 2026-12-19 · R24 聊天页统一布局

- **audit / select**　Codex，TASKS_UI.md P1。按两张参考图仅重排聊天页。核对 ChatSearch、成员入口、消息气泡及个人壁纸授权，保留原色、原功能与隐私边界。
- **implement**　app/chat、ChatInput、globals.css、Xiaoya.module.css、lib/i18n 及 DESIGN_SYSTEM。搜索与家庭名居左，小芽居中，右侧保留带文字的三个入口。点按仅打招呼。从加号或成员入口指定助理时显示可移除标签，保留分开的草稿并限制媒体发送。移除深色覆盖和独立布局。
- **validate**　隔离 lint、typecheck、231 项测试、生产构建和 diff 检查通过。Chromium 合成数据首轮 28/28，调整断行、短提示和增加壁纸断言后复测 9/9。覆盖 360、390、430px、短屏、横屏、输入法、录音、悄悄话、消息回流与确认卡。个人预览复核发送、招呼和确认提醒。无截图、无 test:lhci 脚本，未做真机手测。
- **review / record**　顶部常规高度 65px，回应期间控件位置稳定。保留键盘与减少动态效果支持，无新增网络请求或持久化。未改其他页面、服务端与权限。后续真机复核键盘与安全区。回滚仅还原 R24 的页面、样式、输入栏、文案和关联测试，保留 R23 小芽素材。

## 2026-12-19 · R23b 聊天页小芽进场与互动

- **audit / select**　Codex，TASKS_UI.md P1。核对 ChatInput、聊天头部、成员入口、ChatSearch 和助理卡片。助理只处理文字，原输入栏的媒体会发到家庭聊天。私聊、确认卡、录音和通知定位需保持各自的对象与操作。
- **implement**　app/chat、ChatInput、ChatMessage、ChatMessageRow、Xiaoya、globals.css、lib/i18n 和 DESIGN_SYSTEM。家庭入口挥手，助理模式居中探头、点按捧脸。搜索不重播，减少动态效果时只换表情。分开保留两份内存草稿，助理模式只收文字，处理迟到响应和私下回复。示例需要手动发送和确认。
- **validate**　隔离环境下 lint、typecheck、231 项单元及路由测试、生产构建与 diff 检查通过。Chromium 相关回归 66 项通过。完善首次挥手和迟到响应后复测 19/20，失败用例原先在模拟写入后才拦截首个响应。改为写入前拒绝两次请求，复跑小芽专项 11/11 通过。合成数据覆盖 360、390、430px、短屏、横屏，使用控件位置断言，未生成截图。无 test:lhci 脚本。
- **review / record**　复核键盘焦点与深色对比度。未新增业务请求或持久化，服务端契约和权限不变。无真机连接，后续在 iOS 与 Android 打开聊天，切换小芽、搜索和输入法，检查弹出键盘、触控、语音恢复及减少动态效果。回滚先还原本轮聊天页、输入栏、样式和文案，保留 R23a 头像。

## 2026-12-19 · R23a 小芽角色统一

- **audit / select**　Codex，TASKS_UI.md P2。成员页、菜单、助理消息和等待提示分别使用房子与文字头像。核对现有家庭图标、Next 本地图片指南和助理权限。
- **implement**　新增透明三帧 public/xiaoya-poses.webp 与 components/ui/Xiaoya，复用到成员、ChatInput、ChatMessage 和聊天等待状态。仅展示角色，不替换家人头像或调整确认卡逻辑。
- **validate / review / record**　隔离 typecheck、成员入口和助理取消与私聊两项 Chromium 测试及 diff 检查通过。三宽交互和工程回归与 R23b 合并核验。回滚时移除引用后再移除资源。

## 2026-12-19 · R22 Android 锁屏消息与通知订阅

- **audit / select**　Codex，TASKS_UI.md P1。按用户反馈排查聊天和悄悄话。隔离复现 Edge 补发使用普通优先级、停用端点被重新登记及过期订阅复用。未确定用户设备的实际漏收原因。
- **implement**　Next 和 Supabase message-push 共用高优先级与一小时 TTL。设置按本机指纹、权限和有效状态展示，区分本机测试与远程推送。失效后手动重新开启，保留停用意愿和身份校验。未改消息内容、收件人、API、RPC、数据库或 SW。
- **validate**　隔离副本 lint、typecheck、231 项单元及路由测试、构建与 diff 检查通过。相关 Chromium 回归首跑 69/70，修正测试对两个重试按钮的歧义后，Android 模拟的 4 项复跑通过，含 360、390、430px。模拟 Edge 发送对比 8 种新旧摘要一致，核对高优先级请求头和失败分类。
- **review / record**　未提交或部署。需分别发布网页和 message-push，核对补发及重试任务执行情况，再用隔离家庭进行 Android 长时间锁屏实测。服务器发送时间不代表手机已显示。可分别回滚订阅逻辑与投递参数，两个发送端均撤销引用后再移除共享文件。

## 2026-12-19 · R21 修改密码失败后原窗重试

- **audit / select**　Codex，TASKS_UI.md P1。按用户反馈在 390px 复现旧版通过本地校验即关窗的问题。核对治理规范、Next 表单指南、PasswordField 和 accountClient。
- **implement**　app/settings/page.tsx 与 components/Dialog.tsx 等待更新成功再关闭。失败保留两次输入并在窗内提示，提交中防重复和误关。保留身份校验和成功后重新登录。新增 tests/browser/settings-password.spec.ts。
- **validate**　按锁文件在隔离副本安装。lint、typecheck、219 项单元与路由测试、19 项相关 Chromium 回归、生产构建及 git diff --check 通过。360、390、430px 宽和 520px 高下检查校验、焦点、重试、取消及跳转，使用合成账号和模拟响应。
- **review / record**　密码只在当前表单中暂存，取消后重开为空。沿用既有字段和翻译，不回显服务端原始错误，不改认证、API、RPC 或数据库。未连真机，待在 iOS、Android 核对键盘弹出后纠错和重试。回滚时一并撤销本轮设置页、弹窗及测试改动。

## 2026-12-19 · R12 至 R20 · 本地自动化回归通过，待真机验证

- **audit / select**　Codex 依据 TASKS_UI.md 在 R1–R11 工作区继续。已读治理文件与本地 Next 指南，沿用新芽绿和现有路由。设计使用 Stitch 官方本地流程及 product-design 的交互与层级方法。
- **implement**　R12 聊天查找、定位、私下回复、媒体和草稿保护。R13 日程日期、筛选、共用表单和会话。R14–R16 家人、个人页、设置及进入家庭。R17–R20 共用移动控件、成员背景偏好、相册、维护页交互及列表返回。
- **范围**　app 下相应页面与 globals.css，components 下聊天、弹窗与 ui 控件，lib 下 i18n、format、pageOrigin 及 chatBackground。沿用身份和服务端权限、同步、私有媒体授权、推送与 SW。旧背景在无法确认图片可见性时不展示，原偏好保留。
- **集中修复**　app/chat、components/ChatInput、ChatMessage 保留连续消息相册链接，暂停空或重复收件人链接的发送，区分麦克风等待与已有草稿。app/schedule 保护重新输入的同文草稿，app/album 恢复焦点，settings 与 admin/system-health 忽略过时回调。补充 tests/browser 与 lib/chatBackground.test.ts。
- **validate / review**　隔离副本使用合成数据。npm run lint、typecheck、test（219 项）、test:e2e（Chromium 125 项，单进程、零重试）、build 和 git diff --check 通过。360、390、430px 及短屏横屏检查元素尺寸、可见性和触控。未截图。
- **record / continue**　未连接真机，录音为合成音轨，组合输入和通知回流为浏览器模拟。iOS、Android 键盘、权限中断、锁屏摘要与系统投递待复核。未连接生产服务。按任务分别撤销本批相关改动，保留原有未提交内容和旧偏好。普通消息逐人回执、结构化引用回复和完整跨日范围检索需另议数据支持。


## 2026-12-18 · R6 至 R11 移动布局复核

- 本次共八个小任务，均在既有未提交工作区基础上增量完成。按 Google Labs Stitch 的 extract-design-md 和 enhance-prompt 本地步骤提炼现有规范与页面方案。云环境未挂载先前安装的副本，使用官方公开技能文件。没有上传项目素材、调用云端生成、提交或部署。
- 最终隔离副本与工作区的应用、组件、测试及公共资源已核对。lint、typecheck、216 项单元及路由测试、96 项浏览器回归、生产构建、git diff --check 通过。浏览器使用合成家庭，单 worker、零重试，不能证明系统投递。仓库外留存 16 个场景 × 360、390、430px 的 48 组前后对照。私聊长草稿对照 R11 前后，其余对照 R5 与对应任务完成后。
- 390 × 844px 合成样本的日程周视图内容高度从 1232px 收至 944px，设置从 1430px 收至 1347px。保留日程操作、确认和权限边界。聊天普通连续文本可缩减重复信息，私聊和家庭消息分开显示。
- 发布 NO-GO。未连接 iOS、Android，R5 中的 TC-016、018、021、023、031、033、034、035 仍为 BLOCKED。优先在两平台验证私聊收件人、输入法、录音和锁屏通知回流，详见下方第五轮验收记录。

## 2026-12-18 · R11 聊天与日程多行草稿

### 基本信息与 audit

- Codex，TASKS_UI.md P1：F-011、015、033、034。聊天和日程共用书写区的多行草稿按可视空间自适应，高度受限时内滚；不得改变选人、组合输入、录音或发送逻辑。
- 已核对 AGENTS、UI_RULES、DESIGN_SYSTEM、CODEX_UI_LOOP、前次日志、浏览器回归说明与 Next 本地 CSS、客户端边界、Link、Image 指南。以 R5 工作区为起点，在隔离副本使用合成数据。

### select 与 implement

- app/globals.css、components/ChatInput.tsx、app/schedule/page.tsx、DESIGN_SYSTEM.md 和 tests/browser/composer-privacy.spec.ts。书写区随草稿增高，超过四行内滚，视口高度至多 600px 时限制两行。日程详情仅在书写区聚焦时跟随高度变化，离开时清理 ResizeObserver。
- 仅改本轮展示或对应验证。沿用原组件和数据源，未改 Auth、API、RPC、权限、缓存、Realtime、Push、Storage、SW 或数据库。

### validate

- npm run lint、npm run typecheck、npm run test（216）、npm run build、git diff --check 通过。无 test:lhci。
- npm run test:e2e 全量 96/96 通过，零重试。覆盖 1000 条历史、日期与私聊分组、组合输入、录音打断、通知定位、窄屏代码遮罩、日程详情、多行收起和先聚焦再压缩视口。单 worker，拦截外部数据请求。360、390、430px 均已复核，页面无横向滚动。仓库外保存 Chromium 截图。未连接真机。

### review 与 record

- UX、无障碍与性能。390px 下同一段私聊草稿从 46px 增至 118px，清空后复原。日程双行从 46px 增至 70px。冻结时间会延迟聊天自动定位，改用正常走时后，三宽最新消息底边均为 620px，阅读区底边为 658px。未修改录音、组合输入、收件人或提交途径。保留焦点与可读名称，无新增资源依赖或数据请求。
- 风险与后续。不支持 field-sizing 的环境退回原生单行内滚。浏览器测试阻止 Service Worker，真实移动端系统权限和推送尚未验证。下一项为 优先补 TC-035，使用隔离测试家庭按 D01～D05 覆盖 iOS 与 Android 的输入法、权限、录音和真实通知。
- 回滚时单独恢复本轮涉及的 JSX、样式或对应测试差异，不回退原工作树或其他轮次。同步调整此条记录与任务标记。

## 2026-12-18 · R10b 移动欢迎页

### 基本信息与 audit

- Codex，TASKS_UI.md P2：F-001、002、007。欢迎页重新安排插图和入口，保证短屏、长文案及身份恢复路径。
- 已核对 AGENTS、UI_RULES、DESIGN_SYSTEM、CODEX_UI_LOOP、前次日志、浏览器回归说明与 Next 本地 CSS、客户端边界、Link、Image 指南。以 R5 工作区为起点，在隔离副本使用合成数据。

### select 与 implement

- app/page.tsx、lib/i18n.ts。核对现有 ensureFamilyCode、safeRestoreSession 和注册链接。创建与加入入口纵向排列，注明受邀邮箱及家庭代码，入口说明、已有家庭提示和账号链接随界面语种显示。
- 仅改本轮展示或对应验证。沿用原组件和数据源，未改 Auth、API、RPC、权限、缓存、Realtime、Push、Storage、SW 或数据库。

### validate

- npm run lint、npm run typecheck、npm run test（216）、npm run build、git diff --check 通过。无 test:lhci。
- npm run test:e2e entry-accessibility 访客场景 3/3。单 worker，拦截外部数据请求。360、390、430px 均已复核，页面无横向滚动。仓库外保存 Chromium 截图。未连接真机。

### review 与 record

- UX、无障碍与性能。三宽 844px 与 667px 中文视口及英文长文案复核。沿用欢迎图，原插画中日文标语保留。登录和忘记密码触控区至少 44px。英文截图等待界面语种更新后再取。保留焦点与可读名称，无新增资源依赖或数据请求。
- 风险与后续。极短屏、放大或长译文可纵向滚动，实际邮件和已有账号服务未连接。下一项为 R11 多行书写区。
- 回滚时单独恢复本轮涉及的 JSX、样式或对应测试差异，不回退原工作树或其他轮次。同步调整此条记录与任务标记。

## 2026-12-18 · R10a 家庭设置

### 基本信息与 audit

- Codex，TASKS_UI.md P2：F-037、042、044。设置页将家庭代码与邀请动作就近排列，保留遮罩、通知和权限边界。
- 已核对 AGENTS、UI_RULES、DESIGN_SYSTEM、CODEX_UI_LOOP、前次日志、浏览器回归说明与 Next 本地 CSS、客户端边界、Link、Image 指南。以 R5 工作区为起点，在隔离副本使用合成数据。

### select 与 implement

- app/settings/page.tsx、tests/browser/family-actions.spec.ts。核对 handleCopy、maskFamilyCode 和管理员分支。代码、显隐与两项复制操作相邻，身份信息独立成组，语言切换沿用选中色。
- 仅改本轮展示或对应验证。沿用原组件和数据源，未改 Auth、API、RPC、权限、缓存、Realtime、Push、Storage、SW 或数据库。

### validate

- npm run lint、npm run typecheck、npm run test（216）、npm run build、git diff --check 通过。无 test:lhci。
- npm run test:e2e 剪贴板成功及失败、遮罩、角色、返回路径和三语 6/6。单 worker，拦截外部数据请求。360、390、430px 均已复核，页面无横向滚动。仓库外保存 Chromium 截图。未连接真机。

### review 与 record

- UX、无障碍与性能。家庭代码按需折行。360px 下复制单列，390px 和 430px 双列。遮罩和显隐可用键盘切换，不向未授权成员展示管理员按钮。保留焦点与可读名称，无新增资源依赖或数据请求。
- 风险与后续。系统剪贴板权限待真机复核。下一项为 R10b 欢迎页。
- 回滚时单独恢复本轮涉及的 JSX、样式或对应测试差异，不回退原工作树或其他轮次。同步调整此条记录与任务标记。

## 2026-12-18 · R9b 个人页与日程清单

### 基本信息与 audit

- Codex，TASKS_UI.md P2：F-040、041。个人页精简身份区与日程空态，保留头像操作和四组完整列表。
- 已核对 AGENTS、UI_RULES、DESIGN_SYSTEM、CODEX_UI_LOOP、前次日志、浏览器回归说明与 Next 本地 CSS、客户端边界、Link、Image 指南。以 R5 工作区为起点，在隔离副本使用合成数据。

### select 与 implement

- app/me/page.tsx。核对 personalDashboardService、avatarService 和缓存上下文。头像操作显示文字，身份区下方按四组展示日程，保留查看日程和各事项跳转。
- 仅改本轮展示或对应验证。沿用原组件和数据源，未改 Auth、API、RPC、权限、缓存、Realtime、Push、Storage、SW 或数据库。

### validate

- npm run lint、npm run typecheck、npm run test（216）、npm run build、git diff --check 通过。无 test:lhci。
- npm run test:e2e 个人资料、头像与仪表盘 6/6。单 worker，拦截外部数据请求。360、390、430px 均已复核，页面无横向滚动。仓库外保存 Chromium 截图。未连接真机。

### review 与 record

- UX、无障碍与性能。合成空态和有安排状态在三宽下均可查看四组标题。头像变更及删除继续独立。时间、私密锁、负责人和重复标识保留。保留焦点与可读名称，无新增资源依赖或数据请求。
- 风险与后续。真机照片选择与系统授权弹窗待测。截图发现日程会话多行草稿在单行框内需滚动，另列 R11。下一项为 R10a 设置。
- 回滚时单独恢复本轮涉及的 JSX、样式或对应测试差异，不回退原工作树或其他轮次。同步调整此条记录与任务标记。

## 2026-12-18 · R9a 家庭通讯录

### 基本信息与 audit

- Codex，TASKS_UI.md P2：F-036、037。成员通讯录区分家人与助理，保留悄悄话和管理权限。
- 已核对 AGENTS、UI_RULES、DESIGN_SYSTEM、CODEX_UI_LOOP、前次日志、浏览器回归说明与 Next 本地 CSS、客户端边界、Link、Image 指南。以 R5 工作区为起点，在隔离副本使用合成数据。

### select 与 implement

- app/members/page.tsx。核对 lib/memberService.ts 和 PageHeader。助理入口整行可点，家人列表按身份、活跃状态和联系动作排列。
- 仅改本轮展示或对应验证。沿用原组件和数据源，未改 Auth、API、RPC、权限、缓存、Realtime、Push、Storage、SW 或数据库。

### validate

- npm run lint、npm run typecheck、npm run test（216）、npm run build、git diff --check 通过。无 test:lhci。
- npm run test:e2e member contact、non-admin、reduced motion 3/3。单 worker，拦截外部数据请求。360、390、430px 均已复核，页面无横向滚动。仓库外保存 Chromium 截图。未连接真机。

### review 与 record

- UX、无障碍与性能。三宽下按钮无重叠，助理有说明，链接保留可读名称。移除与悄悄话分开，仅管理员可见移除，取消后焦点返回。保留焦点与可读名称，无新增资源依赖或数据请求。
- 风险与后续。需真机复核屏幕阅读器表述与系统字号。下一项为 R9b 个人页。
- 回滚时单独恢复本轮涉及的 JSX、样式或对应测试差异，不回退原工作树或其他轮次。同步调整此条记录与任务标记。

## 2026-12-18 · R8 日程详情与会话

### 基本信息与 audit

- Codex，TASKS_UI.md P1：F-027、033、034。详情抽屉突出时间与负责人，保留提醒、会话、编辑、键盘避让和确认。
- 已核对 AGENTS、UI_RULES、DESIGN_SYSTEM、CODEX_UI_LOOP、前次日志、浏览器回归说明与 Next 本地 CSS、客户端边界、Link、Image 指南。以 R5 工作区为起点，在隔离副本使用合成数据。

### select 与 implement

- app/schedule/page.tsx、DESIGN_SYSTEM.md、tests/browser/schedule-interaction.spec.ts。检查 scheduleService、协作和权限组件。详情时间前置，四项信息分两列，备注与提醒可展开，会话用同一套输入区样式。
- 仅改本轮展示或对应验证。沿用原组件和数据源，未改 Auth、API、RPC、权限、缓存、Realtime、Push、Storage、SW 或数据库。

### validate

- npm run lint、npm run typecheck、npm run test（216）、npm run build、git diff --check 通过。无 test:lhci。
- npm run test:e2e schedule-interaction 与 schedule-privacy 专项 10/10。摘要对齐后重测长备注与三宽聚焦共 4/4。单 worker，拦截外部数据请求。360、390、430px 均已复核，页面无横向滚动。仓库外保存 Chromium 截图。未连接真机。

### review 与 record

- UX、无障碍与性能。同屏显示标题、时间和确认状态。会话最大化时保留时间和备注。长备注、私密范围、横屏与 520px 高度实测，私聊发送沿用明确选择的目标。保留焦点与可读名称，无新增资源依赖或数据请求。
- 风险与后续。系统键盘、原生录音和真实推送待真机复核。下一项为 R9a 家庭成员。
- 回滚时单独恢复本轮涉及的 JSX、样式或对应测试差异，不回退原工作树或其他轮次。同步调整此条记录与任务标记。

## 2026-12-18 · R7 日程浏览

### 基本信息与 audit

- Codex，TASKS_UI.md P1：F-025、028、032。日程浏览视图压缩重复空态与日历留白，保留搜索、视图切换、今日定位、私密范围和独立操作。
- 已核对 AGENTS、UI_RULES、DESIGN_SYSTEM、CODEX_UI_LOOP、前次日志、浏览器回归说明与 Next 本地 CSS、客户端边界、Link、Image 指南。以 R5 工作区为起点，在隔离副本使用合成数据。

### select 与 implement

- app/schedule/page.tsx。检查 lib/scheduleService.ts，保留按范围读取、筛选和选日跳转。今日预览改为 44px 操作行，月历日期居中放大，周视图空日单行，日程卡区分时间、责任与管理操作。
- 仅改本轮展示或对应验证。沿用原组件和数据源，未改 Auth、API、RPC、权限、缓存、Realtime、Push、Storage、SW 或数据库。

### validate

- npm run lint、npm run typecheck、npm run test（216）、npm run build、git diff --check 通过。无 test:lhci。
- npm run test:e2e schedule-interaction.spec.ts 6/6。单 worker，拦截外部数据请求。360、390、430px 均已复核，页面无横向滚动。仓库外保存 Chromium 截图。未连接真机。

### review 与 record

- UX、无障碍与性能。复核三种视图各三宽。日期按钮与事件按钮保持独立，日程卡标题覆盖正文区，完成和删除按钮分离，按键不触发详情。保留焦点与可读名称，无新增资源依赖或数据请求。
- 风险与后续。月历长标题仍节略，点事项可读完整标题，点日期可看当天清单。下一项为 R8 日程详情。
- 回滚时单独恢复本轮涉及的 JSX、样式或对应测试差异，不回退原工作树或其他轮次。同步调整此条记录与任务标记。

## 2026-12-18 · R6 聊天阅读与书写区

### 基本信息与 audit

- Codex，TASKS_UI.md P1：F-011、015、018、021、022。聊天阅读与书写区按日期和发言人整理，保留每条消息相册入口、隐私标识、长按、历史与目标定位。
- 已核对 AGENTS、UI_RULES、DESIGN_SYSTEM、CODEX_UI_LOOP、前次日志、浏览器回归说明与 Next 本地 CSS、客户端边界、Link、Image 指南。以 R5 工作区为起点，在隔离副本使用合成数据。

### select 与 implement

- app/chat/page.tsx、components/ChatMessageRow.tsx、ChatMessage.tsx、ChatInput.tsx、app/globals.css、DESIGN_SYSTEM.md 和 tests/browser/composer-privacy.spec.ts。检查 ChatMessageViewport 与 messageService，按本地日期分段，普通连续文本的昵称与角色仅在读屏中重复。收件人状态沿用 R1。
- 仅改本轮展示或对应验证。沿用原组件和数据源，未改 Auth、API、RPC、权限、缓存、Realtime、Push、Storage、SW 或数据库。

### validate

- npm run lint、npm run typecheck、npm run test（216）、npm run build、git diff --check 通过。无 test:lhci。
- npm run test:e2e 私聊、历史、录音和通知共 34/34，输入区样式调整后以测试端口 3103 单独重跑跨日、私聊草稿和输入法 3/3。单 worker，拦截外部数据请求。360、390、430px 均已复核，页面无横向滚动。仓库外保存 Chromium 截图。未连接真机。

### review 与 record

- UX、无障碍与性能。同日同人五分钟内普通文本可收紧，跨日、私聊和撤回中断分组。每条仍有头像、时间、长按与键盘菜单，360px 连续长文不横滚。日期分界不计入定位节点。保留焦点与可读名称，无新增资源依赖或数据请求。
- 风险与后续。真实系统输入法、麦克风和通知回流仍需设备。下一项为 R7 日程浏览。
- 回滚时单独恢复本轮涉及的 JSX、样式或对应测试差异，不回退原工作树或其他轮次。同步调整此条记录与任务标记。

## 2026-12-18 · 第五轮移动端验收复核

### 范围与证据

- Codex，TASKS_UI.md 第五轮 R5a～g。按编号逐项复核。既有四轮的未提交修改保留，未暂存、提交或部署。实现范围限页面、语义样式、翻译、浏览器测试和治理记录。未改变 API、RPC、migration、RLS、Auth、Storage 授权、Realtime、服务端 Push 或 Service Worker。
- 最终工作区在独立副本执行 npm run lint、npm run typecheck、npm run test（35 文件 216 项）、npm run build 与 git diff --check，通过。npm run test:e2e 最终 92/92，单 worker、零重试。隔离副本使用 3102 端口替换测试专用 3101，已对比 242 个文件，除测试端口外完全一致。原端口的日程专项 8/8。无 test:lhci。三宽 27 对图见仓库外交付包。
- 本地 Supabase 真实 anon RPC 29/29，含既有权限矩阵 18 项，全部回滚。额外本地端到端签名测试使用合成的两户五身份及私有媒体。私聊图片、日程私密语音仅 A、B 得到签名并下载与原始字节一致的内容。C、非参与管理员 D 和另一家庭 E 均 403。B 移除后新签名 401，旧链接立即仍 200，等待 306 秒后均 400。签名按原有 300 秒时效过期，移除不追溯吊销。临时家庭及媒体已清理。
- 隔离本地 Auth 测试覆盖未获邀注册拒绝、已有合成账号登录、成员与家庭管理员不能代替所有者、所有者开关加入、移除、同名恢复与换码。核对四项系统事件与健康目录可读性，已清理合成家庭及临时账号。未授予平台权限，不涉及真实邮件。
- 推送验证采用本地服务逻辑、真实合成收件人与替身传输。私聊限目标，重复请求及活跃聊天在服务端抑制，关闭通知不发送，模拟 404/410 停用、503 安排重试。SW 事件和模拟窗口测试覆盖冷启动 URL、已有窗口、跳转失败降级及四种私聊摘要。摘要仍显示发送人和类型。浏览器页面测试拦截外部请求并阻止 SW，单独的事件测试不代表真实系统投递。

### 验收与后续

- 发布 NO-GO。37 项中 29 PASS、8 BLOCKED。TC-010、012、020 部分测量沿用上轮，证据含义仅限矩阵所列。Linux 云环境没有连接移动真机或授权设备云，iOS、Android 各 0 台。WebKit 下载受限，只有 Chromium 证据。
- 优先补 TC-035，按 D01～D05 在两平台用隔离测试家庭实测私聊、软键盘、前后台录音、断线、锁屏与连续通知定位。TC-021、023 缺读屏及系统缩放，TC-018 缺新用户无提示寻找入口。TC-016、031 缺邀请制正式配置与真实邮件链路，TC-033 缺真实提醒投递与补偿次数，TC-034 缺平台角色及后台审计。保留 S38 与 UX-007 的实机门槛。
- 回退时按下列任务局部撤销，不覆盖先前未提交变更。保护私聊不得降级为家庭可见。

---

## 2026-12-18 · R5g · 先聚焦再打开键盘的日程会话

### audit → select

- Codex，TASKS_UI.md R5g / P1，TC-004、024、028、035。复核 Next 本地客户端指南、日程详情滚动区和原压缩视口用例。原用例先缩小再输入，无法覆盖移动端先聚焦再出现键盘的顺序。长草稿下复现输入、发送都在视口外。

### implement

- app/schedule/page.tsx、tests/browser/schedule-privacy.spec.ts。高度改变或收件人状态变化后，仅在记录框有焦点且未展开全屏时校正详情正文滚动。保留用户焦点、输入、提交和权限处理，不滚动外层页面。

### validate → review

- npm run lint、npm run typecheck、npm run test（216）、npm run build、git diff --check 通过。npm run test:e2e 定向 8/8，覆盖压缩前后两种操作次序、权限变化和组合输入。无 test:lhci。
- 360、390、430px 先聚焦再降至 520px，输入框底部由 y=758/722/722 回到 y=508。844×360/390/430 横向切换和恢复也核对中心命中，6 组长草稿不丢失，无横溢。三宽触控模拟下聊天和日程的合成音轨取消均零上传，正常结束各 1 次上传和 1 次指定收件人提交。
- 无新网络调用，不读取草稿内容，不随每次输入测量。视口模拟不能验证厂商键盘、真实安全区或录音硬件。

### record

- D02、D03 仍待两类设备。按滚动容器引用和布局效果局部回退，保留原有私聊保护。

---

## 2026-12-18 · R5f · 首页身份入口触控

### audit → select

- Codex，TASKS_UI.md R5f / P2，TC-017。已检查 Next 本地 Link 与样式指南、首页链接、恢复流程和访客测试。首页登录与密码找回高度仅 20px。

### implement

- app/page.tsx、tests/browser/entry-accessibility.spec.ts。扩大点击范围，允许换行，增加焦点圈。保留链接地址、登录、建家和会话逻辑。

### validate → review

- npm run lint、npm run typecheck、npm run test（216）、npm run build、git diff --check 通过。npm run test:e2e 访客三宽用例 3/3，完整结果单列。无 test:lhci。360、390、430px 自动截图与中心命中均通过，登录 44×44、忘记密码 72×44。无新增请求。

### record

- 补充真实操作顺序后发现日程先聚焦再压缩高度会遮住输入，登记 R5g。首页风险为窄屏换行，按样式与尺寸断言局部回退。

---

## 2026-12-18 · R5e · 聊天记录跨分页定位

### audit → select

- Codex，TASKS_UI.md R5e / P1，UX-007、TC-015。复核 Next 本地客户端指南、聊天视口、历史分页、通知用例。连续请求与分页分两次向前插入记录，单次高度差可能被先到的一行消耗。仅调整已显示消息的视口定位。

### implement

- app/chat/page.tsx、tests/browser/recording-notification.spec.ts。显式定位直接滚到目标，现有高亮期间若新增行把目标挤出视口则校正。指针、滚轮、键盘或跟随新发送立即让出定位。保留请求、顺序、URL、历史同步、通知及 SW 行为。
- 将断言增强为完整可见，加入浏览器自动锚定关闭、A 和分页分别返回、随后用户主动阅读并收到新消息的回归。

### validate → review

- 仅关闭动画的中间版通知定向 11/12，固定分页时序并关闭原生滚动锚定后复现可见比例 0。补充可见性保护后，npm run test:e2e 五个回流场景连续三遍 15/15。npm run lint、npm run typecheck、npm run test（216）、npm run build、git diff --check 均通过。无 test:lhci。
- 360、390、430px 合成对照，目标行由约 y=52～54 移至 y=76，标题及时间完整。仅高亮期列表变动时测量，未增加轮询、网络或新定时器。未使用真实设备。

### record

- UX-007 保留实机复核。下一项 R5f。仅撤回共享定位与对应测试，不改变既有消息访问权限与数据流程。

---

## 2026-12-18 · R5d · 私聊、语音、输入法与回流交叉验证

### audit → select

- Codex，TASKS_UI.md R5d / P1。对照 browser-regression、commercial-acceptance-runbook、权限矩阵、schema 的助理卡片字段与现有录音、聊天和日程端行为。隔离环境只使用合成数据。真机与实际签名链路单列。

### implement

- tests/browser/fixtures.ts、mobile-acceptance.spec.ts、recording-notification.spec.ts、schedule-privacy.spec.ts。补充合成声音的私聊定向发送与晚授权、日程定位、通知回流中私聊草稿、助理取消、错误空态与离线恢复。未改授权、服务、同步或推送。按 schema 将助理卡片夹具由无发送者修正为发给创建者自身。

### validate → review

- npm run lint、npm run typecheck、npm run test（216）、npm run build、git diff --check 通过，新增测试随最后一轮全量复查。npm run test:e2e 定向首轮 6/7，修正助理后重复三组，助理 3/3，消息和日程定位 8/9，连续点击用例一次 mid 正确但目标完全不在视口。私聊位置与回流 2/2。无 test:lhci。
- 360、390、430px Chromium 触控模拟下，聊天与日程组合输入中 0 请求，确认后各 1 次且目标正确。三语工具可点，头像与记录框有名称。仅为浏览器证据。隔离本地 anon 回滚测试合并计 29/29，其中仓库 18 项，补充 11 项，未创建媒体对象。

### record

- 记录 R5e 的视口问题及 R5f 的首页触点。UX-007 与 S38 不关闭。测试和夹具可独立回退，保留负向断言。

---

## 2026-12-18 · R5c · 设置返回来源与语种

### audit → select

- Codex，TASKS_UI.md R5c / P2，TC-011、025。复核 Next 本地 Link、useSearchParams、LanguageProvider、成员与加入页。个人页进入设置后旧箭头固定回聊天，提醒健康条目回退到中文。

### implement

- app/me/page.tsx、app/settings/page.tsx、lib/i18n.ts、tests/browser/fixtures.ts、tests/browser/mobile-acceptance.spec.ts。仅识别一个 from=me 标记，返回链接只可去 /me 或 /chat，保留独立聊天入口。日英提醒状态补充到现有字典。测试夹具保留用户刚切换的语言。

### validate → review

- npm run lint、npm run typecheck、npm run test（216）、npm run build、npm run test:e2e 定向 2/2、git diff --check 通过。测试后显式移除再恢复合成会话，避免在加入页自动跳转前误判，纳入最终重跑。无 test:lhci。360、390、430px 截图与点击均从旧 /chat 变为 /me，未知或重复参数保留 /chat。无任意跳转、数据权限和推送改动。真机与全文翻译审校未测。

### record

- 下一项 R5d。可还原来源标记和对应链接，测试随行为调整，无持久数据变更。

---

## 2026-12-18 · R5b · 危险确认辨识度

### audit → select

- Codex，TASKS_UI.md R5b / P1，TC-017、019。检查 Next 本地 CSS 指南、DESIGN_SYSTEM.md、Dialog 和成员、日程操作。白字与旧危险底色对比度仅约 3.67∶1，确认动作未指名。

### implement

- app/globals.css 复用 btn-danger 和 rose 色阶。app/members/page.tsx、app/schedule/page.tsx 复用原动作译文。tests/browser/mobile-acceptance.spec.ts 检查动作、计算色、取消与焦点，不改处理器、确认次数、账户或权限。

### validate → review

- 独立副本 npm run lint、npm run typecheck、npm run test（216）、npm run build、npm run test:e2e 定向 2/2、git diff --check 通过。无 test:lhci。360、390、430px 自动测移除、列表删除和确认均高 44px 且中心可点，白字对比度约 6.29∶1。日程详情取消也恢复焦点。无新增请求和依赖。真机及读屏未测。

### record

- 共享危险按钮同步变深，其他破坏性操作仍需真实角色验证。下一项 R5c。按样式、按钮文案和测试局部撤回，不影响 R5a。

---

## 2026-12-18 · R5a · 日程私聊草稿与收件人保护

### audit → select

- Codex，TASKS_UI.md R5a / P0，F-033、034。核对 AGENTS.md、UI 治理、Next 本地客户端指南、日程详情、Dialog、scheduleService 与浏览器夹具。旧版已有私聊文字时点击退出再按 Enter 会向家庭提交。目标是避免误投，保持原有协作、权限与通知路径。

### implement

- app/schedule/page.tsx、tests/browser/schedule-privacy.spec.ts。只使用主动选择且仍有资格的收件人。文字、位置和语音统一校验，失效暂停，退出需确认放弃文字。取消后焦点恢复。

### validate → review

- 隔离副本 npm run lint、npm run typecheck、npm run test（216）、npm run build、git diff --check 通过。npm run test:e2e 日程录音 8 项通过，首轮新用例发现焦点与定位问题，调整后日程隐私与刷新 5/5。无 test:lhci。
- 360、390、430px 自动截图均核对退出触点由约 24×16 增至 44×44。旧流程各一次 family 模拟写入，新流程取消保留原目标与草稿，零写入。没有新增后台请求或权限变更。未手测手机、软键盘及屏幕阅读器。

### record

- 真机麦克风与推送仍待验。下一项 R5b。仅回退对应差异，保留防误投校验和测试，不回退前四轮。

---

## 2026-12-18 · 四轮移动端迭代联合复核

### 基本信息与范围

- Codex，TASKS_UI.md QA-001、R1 至 R4b。基线为 9273b66。按任务拆分改动并记录，具体文件、步骤、风险与回滚见下方逐项记录。变更仅限界面交互、语义与本地化、合成测试和治理记录。
- 保留身份、管理员与所有者边界、悄悄话目标、私人日程、撤回与移除确认、语音图片位置、增量同步和历史恢复。未修改 migration、API、RPC、RLS、Auth、Realtime、Storage、Push 或 Service Worker。未部署。

### 最终验证与证据

- 在不含环境密钥的独立工作副本执行 npm run lint、npm run typecheck、npm run test（35 文件，216 项）、npm run test:e2e（73 项，单 worker，无重试）、npm run build、git diff --check，全部通过。已比对所有 21 个代码与测试文件和测试副本内容。项目无 test:lhci 脚本。
- Playwright Chromium，合成家庭数据和本地拦截，阻止 Service Worker。三档视口分别为 360、390、430 × 844。每档同场景前后各 16 张，另测 520px 压缩视口。对照图与验收表在仓库外随交付提供，未加入私有素材。
- TC-001～004：三宽均复现收件人失效后原先 1 次无收件人的模拟发送，新版 0 次且保留草稿。重选、晚回执、组合输入、协作记录另有行为测试。TC-005～009：核对两项拒绝复制、提醒命中、删除与菜单焦点、首错与原生单选。TC-010～015：日期色 #475569 对白底约 7.58∶1。月格事项 24px 高、间隔 2px，完整标题通过名称或日视图获取。三语四项聊天工具均未横溢。通知与游标用例本次通过。
- TC-017～024：悄悄话退出、会话展开在三宽均 44×44px。会话展开还原保留草稿且零提交。768/1280px 长标题详情的编辑、完成、删除均可聚焦和命中。430px 根字号 200% 时日期与卡片未横溢。这些检查不替代真实设备、读屏器和全部页面无障碍验收。

### 风险、下一步和回滚

- 商用发布 NO-GO。原 37 条产品用例中 21 PASS、12 NOT_RUN、4 BLOCKED。未完整覆盖的用例即使已有部分浏览器证据也保留 NOT_RUN。S38 外部准入未完成，UX-007 的历史间歇问题保留跟踪。实际设备、真实注册邮件和签名服务在当前隔离测试范围之外。
- 建议在获准的隔离环境，用测试家庭在 iOS Safari/独立 PWA 与 Android Chrome 分别验证软键盘、输入法选词、成员失效、录音取消、双通知回流和缩放。用 VoiceOver、TalkBack 复核读屏。不要向真实家庭发测试消息。
- 分任务还原对应差异，不整树回退。若需撤回布局调整，保留收件人失效保护和相关自动化用例。无数据回滚步骤。

---

## 2026-12-18 · R4b · 聊天菜单键盘入口与相册名称

### audit → select

- Codex，TASKS_UI.md R4b / P1，F-016、017、018、023。已核对 app/chat/page.tsx、ChatMessageRow、ChatMessage、ChatMessageViewport、Next 本地客户端指南和原始合成页面。手势与消息权限不变，避免对每条消息再增加 Tab 停靠点。

### implement

- app/chat/page.tsx、components/ChatMessageViewport.tsx、components/ChatMessage.tsx、lib/i18n.ts、tests/browser/composer-privacy.spec.ts。聊天记录作为一个可聚焦入口。上下键选可操作消息，Enter 或 Shift+F10 复用原菜单。Esc 与复制后焦点返回消息，链接、媒体控制保留自身键盘行为。相册链接附可见昵称。

### validate → review

- npm run lint、typecheck、test（216）、build、git diff --check 通过。隔离 test:e2e 新增键盘用例通过。360、390、430px 改前改后均按相同路径抓图。私聊不能设重要通知，普通已撤回项跳过，复制、取消回到消息。中日英工具每种语言三宽均 4 项，无横向溢出。
- 无额外每行监听或请求。只在键盘选行时定位节点，未替换长列表观察器。未改消息正文、收件人、重要通知权限、Push 和同步逻辑。无 test:lhci。真机读屏和硬件键盘待验。

### record

- 回滚限上述键盘事件、焦点入口、昵称标签和用例。后续跟踪 UX-007 历史通知定位与 S38 独立准入，不混入本次 UI 修改。

---

## 2026-12-18 · R4 · 注册与加入、缩放和动效

### audit → select

- Codex，TASKS_UI.md R4 / P1，F-002、007、008、044、045。核对 Next generateViewport、表单和 Playwright 指南，检查 app/create-family/page.tsx、注册准入及找回逻辑。目标是先说明邀请条件、错误可定位、支持方向键与放大。未改接口、恢复流程、Auth、邮件或注册准入。

### implement

- app/join/page.tsx、app/register/page.tsx、components/RoleSelect.tsx、lib/i18n.ts、app/layout.tsx、app/globals.css、tests/browser/entry-accessibility.spec.ts。复用 field-error 与原角色图标，以原生单选组取代按钮模拟。加入时首处缺失项有焦点和关联说明，恢复邮箱独立提示。移除最大缩放限制。减少动态效果下保留消息静态强调及确认内容。

### validate → review

- npm run lint、typecheck、test（216）、build、git diff --check 通过。隔离 test:e2e 初跑误计框架全局 alert，按表单作用域并核对 aria-invalid 后 4/4 通过。三宽均检查注册提示、跳转、错误定位、方向键、Tab、找回邮箱空值与横溢。移除弹窗无入场动画，Esc 恢复焦点。三宽各两组前后截图，目视核对。无 test:lhci。真机缩放、读屏、真实登录和发信未测。
- 未添加网络请求或新的表单提交路径。创建家庭也使用同一角色组件，真实账号成功路径仍待单独授权的隔离验收。

### record

- 回滚限入口文案、角色控件、错误关联及全局缩放与动效样式。下项 R4b 补同轮聊天菜单键盘操作。

---

## 2026-12-18 · R3b · 设置页邀请与语言

### audit → select

- Codex，TASKS_UI.md R3b / P1，F-037、042。核对设置页、语言提供者、消息身份上下文、Next 客户端指南。旧版忽略剪贴板拒绝后仍提示成功。

### implement

- app/settings/page.tsx、components/LanguageProvider.tsx、lib/i18n.ts、tests/browser/family-actions.spec.ts。管理员复制先核对当前身份，等待写入，区分不支持与写入失败。两按钮和邀请文案随中、日、英切换，同步 html lang。未改家庭代码、读写接口与验证方式。

### validate → review

- npm run lint、typecheck、test（216）、build、git diff --check 通过。隔离 test:e2e 5/5，含拒绝、不支持、模拟延迟成功、语言选择、非管理员不可见。360、390、430px 采集成员、个人、复制与语言切换前后各四图。目视核对窄屏按钮与四组空态，失败时保持遮罩。旧通知按触发时语言短暂显示。无 test:lhci，真机剪贴板待验。
- 复用 Toast、App Router 和身份上下文，未写敏感日志、未增加网络请求。语言同步不会翻译本来就缺少译文的其他页面。

### record

- 回滚限设置页复制处理与文案、lang 同步及新增用例。下一项 R4。

---

## 2026-12-18 · R3 · 成员联系和个人日程入口

### audit → select

- Codex，TASKS_UI.md R3 / P2，F-036、040、041。核对成员、个人页、头像及 Next Link 指南。原联系按钮只展示图标，个人页要有至少 8 条即将开始的日程才显示查看入口。

### implement

- app/members/page.tsx、app/me/page.tsx、tests/browser/family-actions.spec.ts。助理和悄悄话用图标加名称，独立显示移除。保留四组及计数，空状态改为短文本，查看日程常驻。

### validate → review

- npm run lint、typecheck、test（216）、build、git diff --check 通过。隔离 test:e2e 9 项通过，含三宽布局、360px 四组可见、助理原链接、移除确认取消、成员页发起私聊并验证接收人，原头像与切换回归。未增加业务查询，权限和数据结构未动。无 test:lhci。截图随 R3b 复核，真机待验。

### record

- 下项 R3b。回滚限两页展示与相关合成用例。

---

## 2026-12-18 · R2b · 日程独立操作与月历

### audit → select

- Codex，TASKS_UI.md R2b / P1，F-025、028、032。检查日程卡片、月视图、Next CSS 文档及 lib/scheduleService.ts。卡片父层响应子按钮回车，月历原 16px 高事项难点按。

### implement

- app/schedule/page.tsx、tests/browser/schedule-interaction.spec.ts、tests/browser/fixtures.ts。标题原生按钮覆盖卡片主体，完成、删除独立响应。月历日期与事项分别聚焦，事项至少 24px，提供时间、标题与可见性名称，保留日视图大入口。提醒选项至少 44px。依截图收紧搜索按钮，保留小屏待办数。

### validate → review

- npm run lint、typecheck、test（216）、build、git diff --check 通过。隔离 test:e2e 11 项中 10 项一次通过，月历详情因同名二、四级标题导致断言不唯一；改用精确二级标题，两项键盘用例复跑通过。原型和新版 360/390/430px 各 4 张截图，复核后再次采集。三宽提醒采样由均被挡变为均命中。无 test:lhci。
- Esc 取消删除后恢复原按钮焦点，零删除，完成仅请求一次。月格仍有省略，详情保留完整标题。无新增列表请求、权限变化或服务变更。真机键盘待验。

### record

- 下一步 R3。回滚仅本任务的日程标记、样式及相应合成测试。

---

## 2026-12-18 · R2 · 日程创建与选词

### audit → select

- Codex，TASKS_UI.md R2 / P0，F-026、027、033。检查日程页、样式、Next.js 表单和 CSS 指南。Tab 到提醒控件会被固定筛选条遮挡，详情记录需要区分确认候选字和正式发送。

### implement

- app/schedule/page.tsx、app/globals.css、lib/i18n.ts、tests/browser/schedule-interaction.spec.ts。搜索改为顶栏展开，创建时收起浏览控件，取消还原搜索和筛选。补记录输入的名称和选词保护。保留原 URL、日期、提醒、私密范围、权限与提交链。

### validate → review

- npm run lint、typecheck、test（216）、build、git diff --check 通过。隔离 npm run test:e2e 4/4 通过，360、390、430px 均验证键盘焦点、实际命中位置及取消后保留筛选，选词期间无创建或通知请求。移除固定工具条测高，未改协作服务。test:lhci 缺失。截图与 R2b 合并复核，真机待验。

### record

- 回滚限以上控件、键盘处理和对应样式、文案、测试。下一项 R2b 独立检验卡片子操作。

---

## 2026-12-18 · R1b · 聊天导航和工具名称

### audit → select

- Codex，TASKS_UI.md R1b / P2，F-012、014、015、022、044。对照 DESIGN_SYSTEM.md 最后补充规则、Next CSS 指南及原三宽截图，仅改变导航和工具展示。

### implement

- app/chat/page.tsx、components/ChatInput.tsx、lib/i18n.ts、app/globals.css。聊天页保持原顶部高度与彩色图标，补常用入口名称。四项工具用等宽布局。仅在聊天工具上使用带文字的网格，保留日程共用容器。

### validate → review

- npm run lint、typecheck、test（216）、build、git diff --check 通过。隔离 Playwright 私聊和消息历史 11 项通过。360、390、430px 改前改后采集并人工看图。三宽均从原先无接收人的 1 次模拟提交变为 0 次，草稿保留。360px 另实测日、英标签无横溢。最终选择器收窄后再做回归。无 test:lhci。
- UX / A11y：保持操作数与可访问名，标签可见，按钮触控区不小于 44px。性能与安全：不改长列表及权限判断，未增加请求，不改 SW、Realtime、Push、Storage。

### record

- 后续 R2。真机软键盘、屏幕阅读器和系统通知仍待验。回滚限该任务导航 JSX、三语标签和对应样式。

---

## 2026-12-18 · QA-001 与 R1 发送前保护

### audit → select

- Codex，来源 TASKS_UI.md。先单测 QA-001，再处理 R1（P0，F-011、015，TC-001～003）。已读治理文档、浏览器基线、Next 本地客户端与 Playwright 指南、ChatInput、chat、messageService、messageSync、schema 的收件人规则。
- 原因是目标失效时收件人回落为空、旧响应清除新文字、选词触发发送。限客户端交互，不变更授权、会话及消息写入规则。

### implement

- tests/browser/message-history.spec.ts 限定两项增量测试时钟，另测过期游标。
- app/chat/page.tsx、components/ChatInput.tsx、lib/i18n.ts 保留私聊意图，暂停失效目标的发送并提供重选或确认放弃。输入版本保护、组合键保护。新增 tests/browser/composer-privacy.spec.ts。

### validate → review

- 独立合成副本。QA-001 三项通过，私聊四项浏览器用例通过，含重选、取消、退出、延迟回执及合成 IME。npm run lint、typecheck、test（216）、build 与 git diff --check 通过。完整回归与三宽视觉复核见同轮后续记录。无 test:lhci。
- UX / A11y：状态可读、明确退出，放弃有确认。性能与安全：草稿仅内存，未增加轮询、日志及本地缓存。架构：保留 member_token、recipient、RPC、Push、SW 与私有媒体边界。

### record

- 下项 R1b。真实输入法、麦克风、PWA 和服务端多角色仍需隔离设备复验。回滚仅恢复上述对应文件的任务差异，不恢复其他人的改动。

---

## 发布接续：2026-10-05 商用候选版

- 用户要求提交、push、合并，并明确确认允许本次 Vercel 自动部署/计费；此前“不提交、不推送”约束在本次发布范围内解除。
- 生产撤权 migration、18 项权限验证与 262 项数据库健康对账已完成。沿用最终代码的 lint、typecheck、216 项单元、52 项浏览器、build 和 8 项本地生产 HTTP 结果；本次先核对提交范围、凭据、差异及远端，再通过 PR 发布。
- 当前 `codex/...` 分支与远端已有 `codex` 名称冲突，使用独立 `commercial-candidate-20261005` 分支，不直接 push main；不覆盖其他 PR 或远端分支。
- 外部准入 S38 保持待办：Auth 公共 signup、邀请名单与部署 secrets、真实媒体/邮件/Push、iOS/Android 真机、备份恢复。合并不代表这些项目通过，发布结果由 PR/CI 记录确认。

---

## 续验：2026-10-05 S38 实网只读预检与执行表

### audit / select / implement

- 用户同意开始实网、真机与商用准入验收；保持不提交、不推送、不部署。选择 S38 可执行的资源盘点、公开 Auth 设置检查和恢复演练准备；没有 UI 或产品代码改动。
- 读取 AGENTS、商用/浏览器台账、Auth 客户端/注册 API/回归、媒体签名、Push/提醒 secret 入口、manifest；按 Supabase / PWA 技能边界检查。官方文档核对 Auth 开关和数据库备份不包含 Storage 对象的限制。
- 新增 `docs/commercial-acceptance-runbook.md`：实际预检与待执行项分开；明确资源字段、Auth 开关目标、五身份业务矩阵、iOS/Android 分开记录、数据库+媒体恢复步骤、精确清理和无凭据证据格式。
- 更新 `docs/commercial-readiness.md`、TASKS_UI 和本记录。API/RPC/migration/schema/生产 Auth 配置均未修改。

### validate / review

- 相关 fchat 项目 ACTIVE_HEALTHY，现有隔离分支列表为空；未借用无关项目或创建付费资源。
- 对已核对的 fchat 主机，以现有公开 key 只读 GET `/auth/v1/settings`：HTTP 200，`disable_signup=false`、email=true、anonymous_users=false、mailer_autoconfirm=false。只输出这些布尔值，不输出 key/token、账号或家庭内容；无账号创建、邮件或业务数据写入。
- **发现 E04 未通过**：直接公共 Auth 注册仍开启；应用层邀请名单不能关闭该入口。当前注册调用服务端 admin.createUser，客户端没有 signUp，但仍需在隔离环境验证关闭公共 signup 后的注册/登录/密码恢复。
- Supabase connector 无 Auth 配置写入工具；浏览器管理台进入登录页，已保留供用户接续，未输入凭据或修改配置。
- 本轮只改文档，运行 `git diff --check` 与新增文档空白检查；不重复运行未变更产品代码的 216/52 项回归，也不将上一轮本地通过算成本轮实网通过。
- UX：保留既有页面；设备/键盘/麦克风/真实系统通知尚未操作。Security：无生产数据导出或恢复、无 Storage 对象、无 Push/cron 外发，备份产物与凭据禁止进入 Git/报告。

### record / continue

- S38 保持未完成。需要管理台登录来处理 E04，以及完整隔离测试 URL、具体 iOS/Android 设备；测试邮箱和恢复目标在资源表补齐后执行业务与恢复流程。
- 缺少可操作资源时明确记录未执行，不创建收费测试项目、不改生产数据来代替隔离验收。完成外部准入之前仍为商用候选版。
- 回退仅涉及本轮文档段落与新增执行表，前序补丁全部保留；没有 commit/push/PR/Vercel 操作。

---

## 本轮：2026-10-05 商用候选版的身份、入口安全与维护版本

### audit / select

- 用户要求持续修改优化至商用，首版范围为“可邀请家庭正式使用”；继续不提交、不推送，最后统一验收。保留之前所有未提交修改。本轮没有视觉重做，业务修复按 AGENTS 执行。
- 选择 S35 / S36 / S37（P0：身份与媒体缓存、服务端入口、安全维护版本）和 S38 的可执行数据库部分；隔离实网地址与 iOS/Android 设备仍未明确提供，“是的”不足以完成实操验收。
- 使用 fullstack-architect、bug-fixer、next-upgrade、diagnose、supabase-engineer / supabase 技能；阅读相关代码、UI 治理和官方/安装包 Next.js 16 迁移说明。保留混合身份、授权 RPC、recipient、family_seq、Realtime 安全信号、Push 和 Storage 签名架构。
- 邀请制是缺少开放注册选择回复时采用的推荐默认方案；服务端邮箱名单为空则关闭新创建者，既有家庭登录和家庭代码加入保留。不能用网站名单代替 Supabase Auth 公共 signup 配置。

### implement / 修改文件

- 身份恢复：`app/page.tsx`、`app/join/page.tsx`、`app/album/page.tsx`、`app/members/page.tsx`、`app/settings/page.tsx`、`app/me/page.tsx`、`app/schedule/page.tsx`、`app/image-preview/page.tsx`。请求与确认框后核对发起时身份/共享版本，旧响应不保存/清空替换会话；加入页暂时网络失败不删除成员身份。成员/相册/设置的读取、移除及 owner 操作保留服务端授权。
- 已显示内容：新增 `components/MemberSessionBoundary.tsx`，`app/layout.tsx` 将私有页面及 Dialog 放入身份边界；共享退出或切换使旧私有内容与弹窗卸载，首页接管新身份。
- 媒体：`lib/mediaCacheStore.ts`、`lib/mediaClient.ts`、`lib/imageCache.ts`、`lib/authLocal.ts`。v3 Cache API 键带家庭/成员/随机会话版本，签名请求也分版本；旧下载拒绝、迟到 put 撤销自身旧键、延迟清理保留新登录版本。128 项/64 MiB 上限保留；无法保存共享版本时不持久化。不将 token/hash 写入缓存元信息。
- 服务端：`lib/apiSecurity.ts` 读取时执行 16KiB 流式限额及严格 UTF-8/JSON；8 个 `app/api/auth/*` POST 同步使用并核对 Origin。`app/api/push/diagnostics/route.ts` 与 `lib/pushNotificationService.ts` 使用 POST JSON/no-store，token 不进入 URL；成员与家庭查询过滤保留。Push 订阅/取消/健康读取补身份边界，远端取消失败不声称成功。
- 邀请和邮件：新增 `lib/registrationServer.ts`，register/family-code/create-family 服务端核对邀请名单；`lib/accountServer.ts`、`app/api/auth/resend-existing-family-code/route.ts` 利用既有时间戳做 60 秒冷却/原子认领，首次 pending 使用已有主键防并发，数据库限流故障停止邮件，配额满不持续扩充尝试表；邮件错误只记录状态，不输出 Provider 正文。`lib/errors.ts`、`lib/i18n.ts`、`.env.local.example` 补文案/配置。
- 数据库：新增 `supabase/migrations/20261005_revoke_legacy_family_creation.sql`，同步 `supabase/schema.sql`；仅撤销旧 4/5 参数 create_family 的 PUBLIC/anon/authenticated execute 并登记版本。`lib/admin/systemHealth.ts` 增加 migration 与旧权限检查，移除当前 server API 已取代且无调用者的 verify_pending_family_code 要求。未新增/重写 RPC、表、RLS、消息或日程模型。
- 维护版本：`package.json`、`package-lock.json`、`next.config.mjs`、`tsconfig.json`、`next-env.d.ts`、`eslint.config.mjs`、`vitest.config.mts`、`.github/workflows/ci.yml`。按 14→15→16 迁移，当前 Next.js 16.3.8/React 19.3.0；Webpack 保留，lint 改 ESLint CLI，typecheck 先 typegen，CI Node 22 和生产 audit。移除旧 eslint/Vitest 配置，更新 Next Image 版本查询白名单和本仓库 tracing root；关闭遮挡移动输入栏的开发徽章，错误覆盖层保留。离线页保留完整导航，补局部 lint 原因。
- 最终回归发现的聊天滚动：`app/chat/page.tsx`、`tests/browser/message-history.spec.ts`。观测证明发送后 180/520ms 延迟回调把旧消息定位拉回底部；新增受控释放 520ms 回调用例先失败，修复离开底部时使旧 frame/timer 失效，ResizeObserver 执行前复核请求版本与靠近底部状态。原 1000 条发送/撤回/重复 Realtime 断言保留，临时 DEBUG 观测已删除。
- 回归文件：`lib/apiSecurity.test.ts`、`lib/accountServer.test.ts`、`lib/admin/systemHealth.test.ts`、`lib/mediaCacheStore.test.ts`、`lib/mediaClient.test.ts`、`lib/imageCache.test.ts`、`lib/pushNotificationService.test.ts`；`tests/pushDiagnosticsRoute.test.ts`、`tests/registrationRoute.test.ts`、`tests/recoveryEmailRoute.test.ts`；`tests/browser/member-session.spec.ts`、`tests/browser/message-cache.spec.ts`、`tests/browser/message-history.spec.ts`；`tests/database/permission-matrix.sql`。
- 文档：README、AGENTS、DESIGN_SYSTEM 技术基线、TASKS_UI、`docs/browser-regression.md`、`docs/commercial-readiness.md` 和本记录。完整准入、风险及手动步骤由商用台账记录。

### validate

- `npm run lint`：最终代码通过。`npm run typecheck`：通过，已修正新增测试中 DOM/Node 定时器重载与测试控制函数类型。
- `npm run test`：35 文件、216 项全部通过；真实 route 单元执行实际函数，数据库/网络使用合成模拟，不能替代实网。
- `npm run test:e2e`：完整 52 项全部通过（2.4 分钟）。滚动原场景/新增用例各重复 3 次通过，测试类型修正后新增用例再次通过。没有降低断言、force click 或自动 retries。
- UI/UX 回归：360/390/430px、520px 压缩视口、1000 条分页、图片/语音/位置/悄悄话/撤回、日程草稿、Dialog 焦点、通知定位、原生录音与原生缓存、双标签页身份通过。压缩视口/合成音频不代表真实手机软键盘/麦克风/Push。
- `npm run build`：通过，Next.js 16.3.8 Webpack 生成阶段 38/38 完成，无构建警告。构建后独立 typecheck 再次通过。浏览器服务与构建顺序执行。
- 本地生产模式 HTTP 冒烟：8 项通过（首页/聊天/日程/离线 200，诊断 GET 405、超限请求 413，未邀请注册及跨 Origin 拒绝 403）。使用合成拒绝名单和服务端配置，仅监听 loopback，不使用真实身份或远端写入；3101/3102 服务已回收。
- 依赖审计：最终生产 audit 0 项；完整 audit 仍有 7 项 high 开发依赖，集中于无补丁 braces 构建工具链。受控仓库 glob 不接受用户模式，详细边界见商用台账；不写成“所有依赖无漏洞”。
- 数据库：已核对目标 fchat 项目，在生产应用上述撤权 migration。应用前旧签名已无匿名权限；应用后 migration/旧权限/现代 owner 服务端 grant/private buckets 对账通过。18 项实际 anon 权限测试通过，所有合成数据和触发器行回滚，Storage 对象 0、Push 请求 0。
- 当前健康 catalog 的数据库范围 262 项通过、0 失败、0 警告；不含需要部署环境验证的 secrets，不能视为新前端已经发布后的完整 HTTP 健康结果。
- 最终 `git diff --check` 与未跟踪源码空白/冲突标记检查：通过，单次 core.safecrlf=false 不修改 Git 配置。DEBUG 观测代码已无残留。

### review / record / continue

- UX / a11y：保留 dynamic viewport、safe area、聊天输入/工具/录音与日程抽屉。历史滚动优先于先前发送的跟随；用户自己的新发送仍滚到底部。没有 SaaS 化或页面重做。
- Security：本地版本仅管异步生命周期，服务端仍校验 active 身份、family membership 和 recipient。API token 只在请求体；Push、Realtime 和诊断无消息正文/媒体/坐标。短期签名 URL 在过期前仍可持有，不能声称即时撤销。
- 风险：框架大版本升级已覆盖本地业务，仍需 PWA 真机；旧图片缓存会丢弃并经授权联网重建。邀请名单、Auth 公共 signup、邮件域名、cron/VAPID 与部署 secrets 需配置和实网确认。React Compiler 未开启，新 Compiler lint 规则单列后续，不夹带全站重构。
- S35/S36/S37 本地修复、安全维护版本与数据库验收完成。S38 保留待办：可操作隔离环境 URL、iOS/Android 设备、真实 HTTP 媒体/邮件/Push、备份恢复与运营准入。缺少这些证据时只能称商用候选版。
- 没有 commit、push、PR、Vercel 操作或前端部署。后续发布仍须明确获得 Vercel 自动部署/计费确认。回退只处理本轮局部补丁并重建依赖/缓存；不整仓 reset、不删除服务器数据、不重新开放旧匿名创建入口。

---

## 本轮：2026-10-05 聊天历史与身份缓存稳定性

### audit / select

- 任务来源：用户授权执行 `docs/message-stability-plan.md` 三步计划，前两步只实现和编写回归，第三步统一测试；保留已有未提交修改。
- 选择 S32 / P1（历史增量合并）、S33 / P1（身份失效与缓存竞态）、S34 / P1（统一验收）。按 AGENTS 的消息一致性和本地隐私修复执行，保持布局、消息模型和权限架构。
- 阅读 AGENTS、UI_RULES、DESIGN_SYSTEM、TASKS_UI、CODEX_UI_LOOP、迭代模板/最近记录、聊天页面、输入/消息组件、身份恢复、缓存/同步/通知及原有回归。使用 chat-system-engineer、bug-fixer 技能。
- 数据流继续由授权 RPC 提供完整消息，Realtime 只传轻量信号；recipient、active 成员、family_seq、媒体签名及 Push 安全摘要规则保持。

### implement / 修改文件

- `app/chat/page.tsx`：缓存快照与当前列表按 ID 增量合并，分页在提交时保留最新列表；覆盖启动、单条/批量 Realtime、通知、文字/图片/语音/位置发送及撤回。所有相关异步操作保留发起时身份/会话版本，过期后不更新消息、提示或发起后续写入。已被服务端接受的发送保留原有 Push 请求。
- `lib/messageList.ts`：拒绝跨家庭消息、旧修订及撤回后的旧正文；服务器 seq 可确认乐观消息，临时上传预览/状态在同 ID 快照中保留。
- `lib/messageCacheLifecycle.ts`、`lib/authLocal.ts`：退出/切换先同步使版本失效，再异步清理。随机版本跨标签页共享，结合 storage 事件及各边界直接核对；凭证只用于已有 session 和内存比较，不新增 token/hash 持久化副本。普通资料刷新继续有效。
- `lib/messageCache.ts`：消息/同步状态带会话版本；旧上下文不能写入，进行中的事务失效时中止，延迟清理仅删除旧版本。容量仍为 1000 条、默认读取仍为 100 条；只按当前版本计算读取窗口，持久化剔除临时预览/上传字段。数据库版本 1 和索引不变。
- `lib/messageNormalization.ts`、`lib/messageService.ts`：原有规范化逻辑原样移入纯模块并保持旧导出，缓存不再运行时依赖 Supabase 客户端。`lib/messageSync.ts`、`lib/notificationMessageSync.ts`：请求版本贯穿分页、降级、缓存和回调；过期返回 cancelled，停止旧兜底。缓存不可用时保留 RPC 成功消息；同步锁释放核对操作 ID，通知重登不复用旧请求。
- 单元回归：`lib/messageList.test.ts`、`lib/messageCacheLifecycle.test.ts`、`lib/messageSync.test.ts`、`lib/notificationMessageSync.test.ts`、`tests/helpers/localSession.ts`。
- 浏览器回归：`tests/browser/message-cache.spec.ts`、`tests/browser/message-history.spec.ts`、`tests/browser/recording-notification.spec.ts`、`tests/browser/fixtures.ts`。使用实际缓存源码与原生 IndexedDB、真实页面和双标签页；通知使用 1200 条合成历史的早期目标，语音发送与长历史组合。模拟仅在测试中，无产品测试权限入口或新增依赖。
- 验收中修复：旧版本行占用当前缓存窗口；缓存完成与 UI 回调之间补身份检查。Realtime 先触发新消息副作用并即时登记 ref Set，再在缓存完成后只合并列表；新增用例先复现动画漏触发，再验证重复事件不重播。
- 夹具修正：缓存测试自动初始化合成身份并使用合成 HTML；缓存观察不创建空库；新标签页空白页不访问 localStorage；同身份重登等待首页恢复完成，撤回断言使用实际文案。保持功能断言与严格网络拒绝。
- API / RPC / migration：本轮没有服务端 API、RPC 签名、schema、RLS、grant 或 Storage 策略改动，无 migration；Push payload 和 SW 未修改。先前轮次的未提交补丁保留。

### validate

- 遵守最后统一测试；实现完成后才运行各检查，验收中发现的问题修复后重跑。
- `npm run lint`：最终代码通过，无警告或错误。
- `npm run typecheck`：最终代码通过，构建后再次独立执行通过。
- `npm run test`：29 个文件、184 项全部通过，包括缓存结束与回调之间失效、锁归属、缓存失败及通知重登。
- `npm run test:e2e`：最终完整 41 项全部通过（3.8 分钟），包括 7 项原生缓存、5 项历史/身份组合及前序 29 项回归；独立无头 Chrome、合成媒体/身份、模拟 RPC/Realtime，严格拒绝未声明流量。
- 移动宽度 / 功能：360/390/430px 和 520px 压缩高度通过，日程评论输入/发送可达，聊天无横向溢出；1000 条分页、1+1 个消息观察器及离开释放、锚点/菜单、悄悄话/媒体、录音取消/正常发送、连续通知目标均通过。图片上传中 Realtime 动画只触发一次，缓存回写不重播。
- `npm run build`：通过，39 个页面生成完成；仅保留 Browserslist 数据过旧提示，未更新依赖。与浏览器服务顺序执行。
- `git diff --check`：通过，使用单次 `core.safecrlf=false` 抑制换行提示，未修改 Git 配置。
- 测试资源：浏览器服务已退出，3101 端口无监听；没有硬件麦克风、实网通知、生产媒体上传或真实数据截图/日志。
- 实网 / 真机：当前未提供可操作的隔离测试环境或 iOS/Android 设备，未执行 HTTP 签名/Storage/系统 Push 或真机键盘/麦克风验收；没有重复执行上一轮生产 RPC 回滚检查。

### review / record / 后续

- UX / a11y：保持 dynamic viewport、底部输入栏、原有媒体/菜单/悄悄话和滚动锚点；本轮没有样式或交互入口改造。浏览器合成音频与压缩视口不能证明真机麦克风/键盘行为。
- Performance：本地读取和保留上限不扩大，页面已加载历史在内存合并；写入增加版本及修订检查，不声称实测帧率提升。
- Security / architecture：本地版本只处理异步失效，不代替服务端权限；不扩展敏感日志或通知字段。旧本地无版本缓存首次需要经授权 RPC 重建，联网完成前离线历史可能暂缺；服务器消息不受影响。
- 外部验收按 `docs/message-stability-plan.md` 的五身份 HTTP 媒体权限矩阵及 iOS/Android PWA 步骤执行，精确清理本轮合成 Storage 对象并核对残留。没有可操作的环境/设备时继续保留未验收状态。
- 任务记录：S32 / S33 完成；S34 的本地阶段完成，整体仍保留外部验收待办，不用本地通过替代实网/真机通过。
- 回滚只恢复本轮补丁并重建本地缓存，保留前序修改；不删除服务器消息、不整仓 reset。没有提交、推送、PR、Vercel 操作、部署或生产写入。

---

## 续验：2026-10-05 录音取消、通知回流与实际 RPC 权限

### audit / select

- 任务来源：用户同意继续上一轮真机/权限验收建议，继续保留本地、不提交或部署。当前无可操作的 iOS/Android 手机，先完成本地与服务端可执行部分。
- 选择 S30 / P1（录音与通知时序业务防护）和 S31 / P1（权限回归/配置对账）；按 AGENTS 的业务隐私修复执行，不作为视觉改造。
- 阅读聊天输入、日程详情/媒体上传、录音服务、消息通知、SW、注册组件、Push API、前后台 presence、媒体签名、成员校验、canonical schema，以及 UI 治理文档和上一轮记录。
- 使用 pwa-push-engineer、chat-system-engineer、supabase-engineer / supabase 技能。保持 membership/token、recipient、私密可见性、RPC、Storage 签名和 Push 安全摘要架构。

### implement / 修改文件

- `lib/recordingService.ts`、`components/ChatInput.tsx`、`app/schedule/page.tsx`：录音开始支持取消信号；授权响应晚到时释放流且不启动录音；取消、后台/视口变化、离开或日程切换失效旧操作。日程语音上传沿用现有可取消 XHR，关闭后中止，不再发起旧详情写入。已被服务端接受的记录保留协作通知，关闭后抑制旧 UI 提示。
- `public/sw.js`、`app/chat/page.tsx`：只有通知点击的客户端信号新增 `openedFromNotification: true`；窗口导航失败时页面更新目标并恢复锚点，检查同家庭及 UUID。明确目标取消旧的滚底动画帧/延迟任务并短暂抑制自动滚底，避免第二次通知目标被覆盖。普通 Push 到达不新增该标记。
- `lib/recordingService.test.ts`、`tests/serviceWorker.test.ts`、`tests/mediaSignRoute.test.ts`、`tests/browser/recording-notification.spec.ts`、`tests/browser/fixtures.ts`：录音生命周期、通知点击/安全信号/清理、真实媒体签名 route 的拒绝路径、真实页面与原生 MediaRecorder 合成音频回归。
- `tests/database/permission-matrix.sql`：两户合成家庭、五种成员身份，以实际 anon 权限调用现有 RPC；异常子事务强制回滚并复核无残留，仅输出通过项与回滚状态。
- 文档：`docs/browser-regression.md`、`TASKS_UI.md`、本记录。
- API / RPC / migration：没有新增 API、修改现有 API/RPC 参数或数据库权限；没有 migration。SW→页面信号新增可选布尔字段，服务端 Push payload 不变。

### validate

- `npm run lint`：通过，无警告或错误。
- `npm run typecheck`：最终构建后独立执行通过。
- `npm run test`：28 个文件、167 项全部通过。
- `npm run test:e2e`：最终整组 29 项全部通过（1.3 分钟），独立无头 Chrome 与合成数据。覆盖新增 16 项录音/通知回归和原有 13 项页面回归；本轮没有使用硬件麦克风、真实 Web Push 或生产媒体上传。
- 浏览器复核发现并修复：连续通知定位被旧滚底任务覆盖；等待授权期间移出日程录音按钮需要立即取消。用例修正为实际同意值与按钮名称，合成图片改为正常点击尺寸，未删除或降低功能断言。
- 正常聊天/日程原生 MediaRecorder 合成音频各只上传及写入一次；上传中关闭中止 XHR，已提交记录的通知仍请求；晚授权、后台/视口变化、关闭/切换不发送；取消后能重新开始。冷通知入口、连续目标、晚响应、导航失败信号、外家庭信号隔离均通过。
- 360/390/430px 无横向溢出，520px 压缩高度关键评论操作可达；1000 条合成消息在真实页面中分页加载，仍使用 1+1 个观察器，离开后释放，锚点/媒体/菜单回归通过。
- `npm run build`：通过，39 个页面生成完成；仅提示 Browserslist 数据过旧，未更新依赖。
- `git diff --check`：通过；使用单次 `core.safecrlf=false` 抑制 LF/CRLF 提示，未修改 Git 配置。
- fchat 生产权限回归：17 项通过，实际 RPC 角色 anon；发送者/接收者允许，非参与成员/管理员/跨家庭成员拒绝，移除后的旧 token 读写拒绝；数据库消息/日程媒体 recipient 来源符合边界。全部合成数据和触发器写入已回滚，脚本再次核对家庭、成员、消息、日程、记录不存在；没有创建 Storage 对象或请求 Push。
- 项目对账：生产回归目标与本仓库公开 Supabase URL 一致，仅记录匹配结果，未输出环境密钥。
- 受限配置对账：7 张相关敏感表开启 RLS，anon/authenticated 无直接 select 权限，anon 无直接 insert 权限；所查入口 RPC 均为 SECURITY DEFINER、固定 search_path 且授予正确执行角色；无效成员验证返回空；图片/语音 bucket 均 private。未把无敏感读写的可见性 helper 当成入口 RPC。

### review / record / 限制

- UX：保持现有布局和交互入口；正常录音松开发送，取消和晚响应不恢复旧录音；通知只在点击后恢复目标。
- Security：未写真实 token/hash、家庭代码或消息正文到输出、URL、通知；测试凭证/内容均为合成。数据库回归不等于生产 HTTP 签名或实网 Push 端到端验证。
- 完整生产 RPC 源码导出被自动审批拒绝，理由是可能泄露内部实现；未重试或绕过，改用本地 schema、受限配置对账及实际 RPC 的合成回滚测试。旧的项目级 Supabase MCP 未认证，已使用正常连接的 Supabase app。
- 仍需真机：iOS/Android PWA 软键盘、safe area、系统麦克风权限与真实录音、前后台连续系统通知点击。当前没有可操作的手机设备；浏览器合成音频/信号/压缩视口不能代替这些步骤。
- 浏览器独立服务已回收，3101 端口连接被拒绝；没有提交、推送、PR、Vercel 操作或部署。
- 回滚仅需恢复本轮录音和 SW→页面信号补丁；数据库测试无持久化结构/数据变更。此前优化与用户原有修改保留。

---

## 本轮：2026-10-05 稳定性、长聊天与固定浏览器回归

### 基本信息 / audit / select

- 任务来源：用户要求逐项仔细核对三步优化，最后统一测试，继续不提交。
- 选中任务：S27 / P1（日程与个人页异步稳定性）、S28 / P2（聊天观察器与消息行）、S29 / P1（固定浏览器回归）。S27 按 AGENTS 的业务修复执行，不作为视觉 polish；各步骤保持最小范围。
- 已阅读 AGENTS、UI_RULES、DESIGN_SYSTEM、TASKS_UI、CODEX_UI_LOOP、迭代模板/最近记录及相关页面、服务、身份和缓存文件。
- 数据流：页面继续调用现有授权 RPC；Realtime 只触发详情读取；媒体继续通过原有签名/上传入口。保持 recipient、active 成员、私密可见性、缓存代次和 Push 安全摘要边界。

### implement

1. 日程后台刷新只更新服务器数据，保留评论、私密接收人、拒绝说明与编辑草稿；切换到不同事项时才重置输入。初次详情返回后不清空已经输入的文字；评论发送只清空本次提交的原稿。详情访问代次防止旧评论/编辑/响应操作完成后影响新详情；后台关联读取失败不清空现有数据或重复弹错误。个人页并发刷新共享请求，卸载/初始化变化/头像保存使旧响应失效；头像删除也检查取消与身份代次。
2. 每个聊天滚动容器共享 IntersectionObserver / ResizeObserver，最后一行卸载时释放；移除的行不再接收通知。新增 memo 消息行，稳定 DOM 注册回调，动作通过最新已提交的页面回调执行，保留锚点、content-visibility、媒体、长按和高亮。
3. 新增 Playwright `test:e2e` 与 13 个真实页面用例。测试使用独立本地服务、合成家庭、模拟 RPC/Realtime/上传与签名，拒绝未声明的接口和外部 HTTP 请求；无测试路由或前端权限绕过。CI 增加 Chromium 安装与浏览器回归。默认不生成截图、视频或 trace，测试上传不产生远端 Storage 对象。

### 修改文件

- 稳定性：`app/me/page.tsx`、`app/schedule/page.tsx`。
- 聊天：`app/chat/page.tsx`、`components/ChatMessage.tsx`、`components/ChatMessageRow.tsx`、`components/ChatMessageViewport.tsx`、`lib/chatViewportObserver.ts`、`lib/chatViewportObserver.test.ts`。
- 浏览器/CI：`playwright.config.ts`、`tests/browser/fixtures.ts`、`tests/browser/app-regression.spec.ts`、`package.json`、`package-lock.json`、`.github/workflows/ci.yml`、`.gitignore`。
- 文档：`docs/browser-regression.md`、`AGENTS.md`、`README.md`、`TASKS_UI.md`、本记录。
- API / RPC / migration：现有服务端接口、RPC 参数、数据库和 Storage 策略没有变更，无 migration；Push 与 Service Worker 没有修改。

### validate

- 用户要求所有实现完成后统一测试，步骤中未运行测试。
- `npm run lint`：通过，无警告或错误。
- `npm run test`：25 个文件、148 项全部通过；新增观察器资源上限、移除后的通知、重挂载/释放和降级检查。
- `npm run test:e2e`：使用本机独立无头 Chrome，最终整组 13 项全部通过（49.3 秒）。初轮因同名标题、按钮文案和导航入口假设导致用例定位失败，已修正为实际页面语义；语音按钮按含时长的可读名称定位，图片等待实际解码完成。
- 浏览器覆盖：Realtime 私密草稿/编辑保持、初次慢详情、关闭与 A/B 切换、提交时继续输入、个人页请求去重/过期头像/旧错误、Dialog Tab/Shift+Tab/Escape/焦点恢复、真实 XHR 取消、图片预览、生成音频播放结束、位置/悄悄话/撤回展示。
- 360px / 390px / 430px 的个人页、日程和 1000 条聊天无横向溢出；日程 520px 压缩高度下评论输入和发送按钮位于视口内。压缩高度是浏览器模拟，不等同于手机软键盘。
- 长聊天：实际分页加载 1000 条消息，消息观察器数量维持 1 个 IntersectionObserver 与 1 个 ResizeObserver，第 10/999 条锚点、消息菜单/Escape 可用；SPA 离开聊天后两类消息观察器均归零。保留全部 DOM，不宣称完整虚拟列表或帧率提升。
- `npm run build`：通过，39 个页面生成完成；仅保留 Browserslist 数据过旧提示，未自动更新依赖。
- `npm run typecheck`：独立执行通过。
- `git diff --check`：通过；Git 的 LF/CRLF 提示不影响检查结果。
- `test:lhci`：missing，未新增该脚本。
- 测试服务已回收，3101 端口连接被拒绝；无提交、推送、PR、Vercel 操作或生产写入。

### review / record

- UX / A11y：布局与视觉保持原样；输入/编辑不被后台刷新打断；弹窗焦点和取消路径、压缩高度下关键操作已验证。
- Performance：减少观察器资源与无关页面状态引起的消息行重渲染，完整 DOM 长历史的整体开销仍需真机测量。
- Security / Architecture：授权仍由现有 RPC/API 校验；新增 DOM 属性只包含已有可见消息 ID；不新增 token URL、敏感日志或 Push 内容。浏览器模拟不能证明生产权限正确。
- 下一步：按 `docs/browser-regression.md` 的矩阵，用测试家庭和 iOS/Android PWA 真机检查软键盘、麦克风、前后台/连续通知定位，以及非参与成员、管理员、被移除成员的服务端拒绝行为。本环境没有可操作的手机设备，本轮也没有执行生产多身份写入测试。
- 回滚：只恢复本轮页面异步/消息行/观察器补丁和新增测试配置；保留此前 S22–S26 及用户原有改动，不需要数据库回滚。

---

## 续验：2026-10-05 真实账号回归与头像退出防护

- 任务来源：用户同意继续真实场景回归，保持不提交、不部署。
- 范围：沿用 S22–S25 验收；新增 S26，修复个人页头像上传离开页面后可能继续更新头像/回填缓存的问题。
- 修改文件：`app/me/page.tsx`、`lib/avatarService.ts`、`TASKS_UI.md`、本记录。
- 修改：上传客户端新增可选 AbortSignal；个人页卸载或身份变化时取消上传，上传准备/完成、头像保存及缓存写入后的异步边界检查取消与缓存代次，忽略失效操作的 UI 和通知更新。
- API / RPC / migration：无服务端契约或数据库改动，无 migration。临时本地回归页、两个测试 API 和生成的本地测试文件已移除，本地回归服务已停止。

### 已完成的真实场景验证

- 本地默认地址已有有效成员会话，继续使用现有真实日程，没有新建/修改日程、发送聊天消息或修改成员头像。
- 临时页面仅控制真实 RPC 响应的交付顺序：日期切换、月份切换、类型筛选中旧响应晚到后，当前日期/月份/筛选和内容保持正确。
- 详情读取阻塞期间关闭，释放旧响应后详情未重新打开；先打开 A、关闭再打开 B，A 晚到响应未覆盖 B。
- A 的协作、上下文记录及提醒状态三类读取同时阻塞，切换 B 后再释放，B 的标题、负责人确认、记录和投递状态保持一致。
- 真实上传：生成的 96px TEST PNG、1 秒合成 WebM 测试音频和头像均通过既有 API 上传成功；图片进度到 100%，头像通过既有签名入口和真实 Cache API 显示。
- 未关联 message/context recipient 的新图片签名被服务端拒绝；仅验证当前成员及此测试图片，没有验证所有多身份权限矩阵。
- 浏览器 Cache API 命中、另一成员隔离、清理后拒绝旧代次回填通过；实际调用 clearSession/saveSession 验证退出和切换家庭均清理旧缓存，随后恢复原有效会话。
- 浏览器真实 XHR 连接本地停滞入口，120 秒后返回 upload_timeout；使用真实个人页和本地受控延迟上传入口，离开个人页后头像 XHR 触发 abort，未更新成员头像。
- 真实聊天：屏幕外历史语音初始延后加载，滚动接近后可用；已有语音进入播放态并正常回到停止态。
- 真实聊天 360px/390px/430px 的文档宽度和 scrollWidth 相等，无横向滚动；390px × 520px 压缩视口下输入栏底边 506px，输入可使发送按钮启用，测试输入已清空且未发送。压缩视口不等于真实软键盘。
- 真实日程详情在 360px/390px/430px 浏览器视口下无横向滚动，抽屉底边保持在 780px；390px × 520px 时抽屉底边为 520px，评论输入及发送入口位于视口内。输入测试未提交，临时文本已清空。
- 自动检查：最终 lint 无警告/错误，独立 typecheck 通过，24 个测试文件及 144 项测试全部通过，build 通过且生成 39 个页面，未包含任何临时回归路由，git diff --check 通过；仅保留 Browserslist 数据过旧提示。

### 清理、限制与后续

- 生成的三份服务端测试媒体尚待清理。热重载后通过本地缓存与生成 PNG 的 SHA-256 核对恢复测试头像引用；清理前的限时 Storage 元数据查询被自动审批拒绝，理由是可能读取同家庭时间段内其他文件。已询问用户是否允许核对并仅删除本轮测试对象，等待回复，未扩大查询或删除任何对象。
- 截图持久化被自动审批拒绝，理由是可能包含真实家庭内容；采用文字记录，没有保存或分享真实家庭截图。
- 待真机：iOS/Android PWA 软键盘、麦克风录音、safe area、通知点击回流；需多身份测试家庭验证私人日程及协作权限矩阵。当前无生产库结构变更，未执行 migration 或系统健康目录全量对账。
- 未提交、推送或部署。

---

## 本轮：2026-10-05 三步稳定性优化

- 执行者：Codex。
- 任务来源：用户接受审查建议，要求分三步修改，不提交，全部完成后统一测试。
- 优先级：P1 / P2，S22–S25。
- 范围：弹窗生命周期、日程异步读取、上传与媒体加载、本地缓存、CI 与文档。

### audit / select

- 已读取 AGENTS、UI_RULES、DESIGN_SYSTEM、TASKS_UI、CODEX_UI_LOOP、日志模板和上一轮记录。
- 选择最小任务 S22（Dialog），随后处理 S23（日程读取）、S24（聊天屏幕外渲染）与 S25（上传/缓存/验证说明）。
- 日程、上传、缓存属于业务/权限边界修复，单独按 AGENTS 执行，不作为视觉 polish。
- 保留消息 recipient、RPC 权限、seq/delta 补偿、Push 安全摘要、日程协作和现有上传路径。

### implement

1. Dialog 的遮罩、Escape、替换与卸载返回取消结果；Tab 焦点圈、外部焦点拦截和焦点恢复。日程列表、详情、协作、评论和提醒状态拒绝过期响应，关闭详情会失效未完成读取。
2. 上传使用共用 XHR 入口，设置 120 秒超时、AbortSignal、进度和错误清理，保持现有手动重试；聊天离开/身份切换取消上传。气泡保留 DOM 锚点和组件状态，实际测量高度后启用 content-visibility，屏幕外媒体延后加载；后台暂停语音签名刷新，签名请求最多等待 30 秒。
3. 图片 Cache API 按家庭/成员隔离，全局最多 128 项、64 MiB；淘汰最早存入项，退出/切换身份清理，缓存代次阻止旧下载回填；清理无身份边界的旧 v1 缓存。签名缓存最多 256 项，同一权限上下文的并发签名共享请求。CI 增加 build，README 与 AGENTS 同步身份、媒体和测试现状。

### validate

- 按用户要求，步骤中未运行测试；全部实现完成后统一执行 lint、typecheck、test、build、git diff --check。
- `npm run lint`：通过，无警告或错误。
- `npm run typecheck`：通过。
- `npm run test`：24 个文件、144 项测试全部通过。
- `npm run build`：通过，39 个页面生成完成；包含最终 Dialog 焦点修复。仅提示 Browserslist 数据过旧，未自动更新依赖。
- `git diff --check`：通过。
- 已补回归用例：慢请求覆盖、关闭后响应、上传进度/超时/取消、缓存隔离/退出失效/容量/不可用、签名并发/过期/撤销/超时。
- 本地临时隔离页面使用合成身份与 1000 条真实 ChatMessage 实例：360px / 390px / 430px 均无横向滚动，末尾第 999 条与前段第 10 条能定位；约 10–15 条接近视口的消息激活媒体加载，测量后的消息启用 content-visibility。保留全部 DOM，不宣称完整虚拟列表或量化性能提升。
- Dialog：三档宽度及 520px 压缩高度下边界可见、无横向溢出；Tab / Shift+Tab 焦点圈、Escape、遮罩、替换、卸载均已检查。confirm 返回 false，prompt 返回 null；关闭后焦点返回触发按钮。浏览器检查发现自动聚焦输入框会干扰焦点恢复，已改为打开弹窗前记录触发元素，并重新验证。
- 浏览器 console 无 error。临时路由已删除，本地验证服务已停止。
- 本轮使用隔离页面，没有真实登录操作及手机设备；520px 高度仅模拟键盘占用。真实上传、录音、聊天已读/通知回流、日程协作/私密权限、iOS/Android PWA 软键盘和 Push 仍需手动验证。生产库健康检查未执行，当前无数据库变更。

### review / record

- UX：保留既有气泡、输入栏、长按、媒体预览、播放组件及日程布局。
- Security：不新增 token URL、日志或 Push payload；缓存身份包含 family/member，不包含凭证；保持服务端签名授权。
- API / RPC / migration：服务端接口和数据库契约没有变化，无 migration。
- 风险：旧缓存首次迁移需要重新下载；缓存淘汰后再次查看会重新签名/下载；不支持 content-visibility 的浏览器沿用常规渲染。
- 未提交、推送或部署。

### 修改文件

- 弹窗 / 日程：`components/Dialog.tsx`、`app/schedule/page.tsx`、`lib/latestRequest.ts`、`lib/latestRequest.test.ts`。
- 聊天 / 上传：`app/chat/page.tsx`、`components/ChatMessageViewport.tsx`、`components/ChatMessage.tsx`、`components/MemberAvatarCircle.tsx`、`lib/uploadClient.ts`、`lib/uploadClient.test.ts`、`lib/messageService.ts`、`lib/avatarService.ts`、`lib/errors.ts`、`app/me/page.tsx`。
- 缓存 / 身份：`lib/mediaCacheStore.ts`、`lib/mediaCacheStore.test.ts`、`lib/imageCache.ts`、`lib/imageCache.test.ts`、`lib/mediaClient.ts`、`lib/mediaClient.test.ts`、`lib/authLocal.ts`。
- CI / 文档：`.github/workflows/ci.yml`、`AGENTS.md`、`README.md`、`TASKS_UI.md`、`docs/iteration-log/_latest.md`。

### 后续手动回归

1. 真实登录后，弱网连续切换日程月份/筛选、快速打开再关闭不同详情，核对评论、负责人、提醒和私人日程可见性。
2. 分别上传图片、语音和头像；模拟超时、离开聊天与切换家庭，确认取消、进度及手动重试。长聊天检查图片预览、播放、已读、悄悄话和通知定位。
3. 在 iOS / Android PWA 真机检查软键盘、录音、底部安全区和前后台 Push 回流。若后续发布，仍遵守 Vercel 计费确认与生产系统健康对账规则。

---

## 上轮记录：2026-09-29

## meta

- 日期：2026-09-29。
- 执行者：Codex。
- 任务来源：用户要求点击个人页头像触发头像上传。
- 优先级：P2，S21。
- 范围：调整头像上传触发入口，不改变上传数据流。

## audit / select

沿用 UI 治理与 frontend-design 规范，选择 S21 最小修复。头像本身是更直接的头像更换入口，独立全宽上传按钮会重复表达同一动作并拉长身份卡；删除头像属于不同操作，应继续保留。

## implement

- `app/me/page.tsx`：头像外层改为圆形按钮，点击后触发现有隐藏文件输入；根据当前头像状态提供上传头像或更换头像的 `aria-label` 与 `title`，并保留 disabled 和 focus-visible 状态；移除独立上传/更换头像按钮；有头像时继续显示删除按钮，无头像时隐藏空操作区。
- `TASKS_UI.md` 与本记录：登记任务和影响范围。
- 未修改图片压缩、上传、Storage 路径、成员身份、权限、API、RPC、数据库、Push、Realtime 或 Service Worker。

## validate

本轮未执行命令验证或页面复查。

## review / record

UX：用户直接点击头像即可更换头像，身份卡更紧凑，键盘用户仍能聚焦并触发上传；删除头像入口保持独立，避免误操作。

风险：头像上传入口不再显示常驻文字提示，主要依赖头像可点击的常见交互和 `title`；文件选择后的既有错误处理保持不变。

下一步：如需发布，先执行类型检查并手动检查头像点击、文件取消、删除头像和上传失败流程。本轮未提交、推送或部署。
