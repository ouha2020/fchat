# Supabase Cron 替代 Vercel Cron

本文记录 HomeTree / FamilyChat 的计划任务迁移方案。目标是让定时任务在 Supabase 侧执行，不再通过 Vercel Cron 调用 Next.js API Route，从而避免触发 Vercel Cron 相关计费。

## 历史部署记录

截至 2026-07-11，生产项目已完成日程提醒链路配置：

- `schedule-reminders` Edge Function 已部署并启用 JWT 校验。
- `hometree-schedule-reminders-flush` 每分钟运行。
- `hometree-schedule-reminders-retry` 每 5 分钟运行。
- Function Secrets 与 Vault 已配置；本文不记录任何密钥值。
- 发送任务通过数据库原子领取，重叠执行不会并行发送同一条提醒。
- 开始前提醒、延期提醒与逾期提醒都有过期保护，不补发长期历史提醒。

上面仅记录当时的部署。当前配置以项目内的任务和实际 HTTP 响应为准。修改 Edge Function、Vault 或 Cron 后，必须重新执行本文的 Cron、HTTP 响应和积压检查，不能只以部署成功作为完成依据。

## 任务边界

- Vercel Cron 配置已从 `vercel.json` 移除。
- Next.js API Route 保留为手动兜底入口，不作为计划任务入口。
- Supabase Cron 只调用 Supabase Edge Function，不调用 `https://<vercel-domain>/api/*`。
- Push payload 仍只能包含安全摘要，不能包含消息正文、媒体 URL、坐标、family code、member token 或 Auth token。

## Edge Functions

新增两个 Supabase Edge Function：

- `schedule-reminders`
  - `?mode=flush`：处理到期日程提醒。
  - `?mode=retry`：重试失败的日程提醒。
- `message-push`
  - `?mode=flush` 并行处理待通知的聊天消息和便签完成提醒。两者独立执行，即使没有聊天消息也会领取便签任务。
  - `?mode=retry` 只重试失败的聊天消息。

两个函数都会使用 `SUPABASE_SERVICE_ROLE_KEY` 访问数据库，并使用 VAPID 私钥发送 Web Push。VAPID 私钥只允许配置在服务端环境或 Supabase Function Secret 中。

便签即时发送、Next.js 手动补偿和 Edge 定时补偿共用 `_shared/note-push.ts`。三者都通过 `claim_note_push` 领取，每批最多 80 条。即时发送限定便签和完成人，定时补偿仅依赖数据库判定收件人。临时故障保留 90 秒租约，到期后由下一轮每分钟的 flush 重新领取。完成满 20 分钟后停止领取。

便签按成员统计。最近 60 秒在任意页面活跃时静默，未开启消息通知的设备不发送。至少一个设备的推送服务接受请求即结束本次收件任务。聊天统计保留在响应顶层，`notes` 单独返回 `ok`、`claimed`、`sent`、`skipped`、`retry`。便签领取失败返回 `note_delivery_unavailable`。便签失败或仍需重试时 HTTP 为 503，聊天处理抛错时为 500 并保留便签结果。

## 消息补发的时间和投递限制

- 即时通知仍由网站发送。设备从休眠中恢复后，已过期的即时请求会在标记消息前跳过。补发仅处理创建超过 30 秒、未送达、未读、未处理的收件记录。消息与收件记录均须在最近一小时内。每批最多 100 条，先过滤再取数。
- 失败重试同时检查消息和投递日志的创建时间。每次按原始消息时间计算剩余有效期，过期后不再发出请求。新建日志或回填收件人不会续期。推送服务的 TTL 最多为剩余秒数，不会因重试重新获得一小时。
- 静默、已读、撤回、成员状态、设备订阅和消息类型的限制仍然有效。保留历史记录，不回填 `notified_at`，不清除失败日志。
- 上线顺序为先部署带有时间限制的函数，复核 JWT 和版本，再设置专用密钥、启用任务。切勿把密钥写进仓库、定时任务命令、日志或聊天。仅使用 Vault 引用，消息密钥与日程密钥独立。
- 四条任务的 HTTP 等待上限为 15 秒。调用超时不代表服务端没有发送，排查时先看投递日志，避免手动重复触发。

## Function Secrets

在 Supabase 项目中配置 Edge Function Secrets：

```bash
supabase secrets set SUPABASE_SERVICE_ROLE_KEY="<service-role-key>"
supabase secrets set NEXT_PUBLIC_VAPID_PUBLIC_KEY="<vapid-public-key>"
supabase secrets set VAPID_PRIVATE_KEY="<vapid-private-key>"
supabase secrets set VAPID_SUBJECT="mailto:<admin@example.com>"
supabase secrets set SCHEDULE_REMINDER_SECRET="<schedule-reminder-secret>"
supabase secrets set PUSH_FLUSH_SECRET="<push-flush-secret>"
```

如果是自托管或非标准环境，还需要配置：

```bash
supabase secrets set SUPABASE_URL="https://<project-ref>.supabase.co"
```

## Deploy

```bash
supabase functions deploy schedule-reminders
supabase functions deploy message-push
```

默认保留 Supabase Edge Function 的 JWT 校验。Cron 调用时使用 publishable/anon key 通过网关校验，再用 `x-cron-secret` 做业务级保护。

## Vault Secrets

Supabase Cron SQL 中不要明文写密钥。先把调用需要的值放入 Supabase Vault：

```sql
select vault.create_secret('https://<project-ref>.supabase.co', 'project_url');
select vault.create_secret('<publishable-or-anon-key>', 'publishable_key');
select vault.create_secret('<same-value-as-SCHEDULE_REMINDER_SECRET>', 'schedule_reminder_secret');
select vault.create_secret('<same-value-as-PUSH_FLUSH_SECRET>', 'push_flush_secret');
```

## Cron SQL

以下示例用于新配置。已有同名或自定义任务时先核对，避免重复运行。只修改超时时，保留原有调度、请求地址和鉴权头，用 `cron.alter_job` 调整请求参数。确保项目启用 `pg_cron` 与 `pg_net`。Supabase 官方文档推荐用 `pg_cron + pg_net` 调用 Edge Functions，并用 Vault 存储调用密钥。

```sql
create extension if not exists pg_cron with schema extensions;
create extension if not exists pg_net with schema extensions;
```

日程提醒 flush，每分钟：

```sql
select cron.schedule(
  'hometree-schedule-reminders-flush',
  '* * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url')
      || '/functions/v1/schedule-reminders?mode=flush',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'apikey', (select decrypted_secret from vault.decrypted_secrets where name = 'publishable_key'),
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'publishable_key'),
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'schedule_reminder_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 15000
  ) as request_id;
  $$
);
```

日程提醒 retry，每 5 分钟：

```sql
select cron.schedule(
  'hometree-schedule-reminders-retry',
  '*/5 * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url')
      || '/functions/v1/schedule-reminders?mode=retry',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'apikey', (select decrypted_secret from vault.decrypted_secrets where name = 'publishable_key'),
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'publishable_key'),
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'schedule_reminder_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 15000
  ) as request_id;
  $$
);
```

消息 Push flush，每分钟：

```sql
select cron.schedule(
  'hometree-message-push-flush',
  '* * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url')
      || '/functions/v1/message-push?mode=flush',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'apikey', (select decrypted_secret from vault.decrypted_secrets where name = 'publishable_key'),
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'publishable_key'),
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'push_flush_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 15000
  ) as request_id;
  $$
);
```

消息 Push retry，每 5 分钟：

```sql
select cron.schedule(
  'hometree-message-push-retry',
  '*/5 * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url')
      || '/functions/v1/message-push?mode=retry',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'apikey', (select decrypted_secret from vault.decrypted_secrets where name = 'publishable_key'),
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'publishable_key'),
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'push_flush_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 15000
  ) as request_id;
  $$
);
```

## 验证

### 间歇性收不到通知

先使用[只读排查 SQL](./push-delivery-diagnostics.sql)检查最近 24 小时的投递、积压、订阅和最近 30 分钟的调度。按段执行，第 1 至 4 段和第 7 段不依赖 `pg_cron`、`pg_net`。只分享汇总。不要导出任务命令、密钥、请求头、响应正文、订阅地址或用户数据。

| 观察结果 | 建议核查 |
| --- | --- |
| `missing_immediate` 持续增加 | 发送端网络和网站的消息通知接口。消息写入成功后，客户端另发一次请求，网络或服务异常时最多再请求一次。 |
| `overdue_flush` 或 `overdue_retry` 持续增加 | 分别检查 `message-push` 的 flush 和 retry。Cron 的 SQL 成功后，还要到对应函数 Invocations 复核 HTTP 状态、超时和调用频率。 |
| 便签 `ready_to_claim` 连续多轮不降，或 `expired_window` 增加 | 第 7 段区分从未领取和租约已过期。核对函数版本、`claim_note_push` 权限、第 8 段的 `claim_errors` 和 `retry`。不要清空租约或回填时间。 |
| `quiet_without_receipt` 偏多 | 对照锁屏时间、同账号其他设备是否停在聊天页。在线状态按成员共享。仅凭这项统计无法判定设备漏收。 |
| `gone` 或 404/410 | 在出问题的设备上打开聊天页右上角的铃铛。确认系统允许通知，再点「开启通知」重新订阅。旧设备记录可能仍在。 |
| 推送服务返回 401/403 | 区分推送提供商与 Edge 网关。前者核对网站和函数的 VAPID 公私钥配对、主题和订阅版本，后者核对 JWT 和 Cron Secret。 |
| `sent` 但设备无提示 | 提供商已接受请求。再检查系统通知权限、专注模式、浏览器后台限制和 PWA 版本。用获准的测试设备核对锁屏后的实际投递。 |

普通消息即时发送由网站处理。聊天页心跳有效 60 秒，窗口内静默的未确认消息保留补发资格，下一轮重新检查在线、回执、权限与订阅。持续处于聊天前台或已送达、已读时保持静默。失败日志持久化后由 retry 处理，`notified_at` 代表常规队列已处理，不能当作设备收到通知的证明。日程到点时，若仅有到点前的活跃记录，下一轮重新判断。协作评论、指派等即时提醒独立处理，不经过日程到点队列。

消息函数通过鉴权后的响应包含 `x-hometree-task`，取值为 `message-push-flush` 或 `message-push-retry`。第 6 段 SQL 按该标记汇总。没有标记的超时与错误需结合函数调用记录核对来源。第 2、3 段中的 `old_backlog` 和 `expired_retry` 已超出一小时，不参与当前积压告警。

便签不写入聊天的 `push_delivery_logs`。第 7 段的 `processed_24h` 包含静默和无设备的记录。第 8 段仅统计 pg_net 留存的 Edge 响应，`accepted` 表示至少一个设备的推送服务接受请求。缺少样本时无法推断用户是否在线或设备是否收到。

网站发布不会自动更新 Supabase Edge Functions。上线前要分别确认两个函数的版本及四个任务，尤其要先评估 `old_backlog`，避免恢复调度时集中推送历史消息。此前已经终结的静默记录不会自动重发。

推送地址校验同时用于网站和两个 Edge Functions。发布这项改动时，同步更新 `message-push` 和 `schedule-reminders`。用测试设备确认聊天、日程和便签都能投递。旧订阅中的不支持地址会被跳过，同一成员的其他有效设备仍应正常接收。无需增加定时任务。

本次便签补偿只需在确认目标项目后部署 `supabase functions deploy message-push`。保留 JWT 校验、`PUSH_FLUSH_SECRET` 和已有四条任务。部署前检查仍在 20 分钟窗口内的待处理量，部署后核对第 6 至 8 段。回退时重新部署上一版带聊天时限的函数，便签将恢复为即时发送和手动补偿。

真机复核使用两名不同的测试成员，关闭接收者其他前台窗口，记录设备系统、时区和发送时间。在聊天前台、刚锁屏、锁屏超过 60 秒、弱网切换后分别发一条合成消息，再核对一次到点提醒。观察至少两轮 flush，失败重试另外按 `next_retry_at` 和 retry 周期核对。检查通知只有摘要，点击回到正确消息或日程，前台和已读不重复提示。

在 Android Chrome PWA 和 iOS 主屏幕 PWA 上分别验证便签。接收者开启消息通知并锁屏超过 60 秒。发送者勾完启用提醒的共享清单，确认摘要不含清单内容，点击回到对应期次。再用新清单，仅在测试发送端拦截 `/api/notes/notify` 的首次请求和重试，保留勾选提交。核对下一轮 flush 的领取与接收情况。若曾成功领取后临时发送失败，等租约到期后再观察下一轮，确认没有重复提醒。

### 调度配置核对

函数入口烟测。如果返回 `cron_secret_not_configured`，说明函数已部署且 JWT 网关可达，但 Function Secrets 还没有配置完整；此时不要创建 Cron job。

```bash
curl -i \
  -X POST \
  "$SUPABASE_URL/functions/v1/schedule-reminders?mode=flush" \
  -H "Authorization: Bearer $SUPABASE_ANON_KEY" \
  -H "apikey: $SUPABASE_ANON_KEY" \
  -H "Content-Type: application/json" \
  --data '{}'
```

查看 Cron 配置：

```sql
select jobid, jobname, schedule, active
from cron.job
where jobname like 'hometree-%'
order by jobname;
```

查看最近执行结果：

```sql
select jobid, status, return_message, start_time, end_time
from cron.job_run_details
where jobid in (
  select jobid from cron.job where jobname like 'hometree-%'
)
order by start_time desc
limit 20;
```

验证 Vercel 不再承接计划任务：

- `vercel.json` 不应包含 `crons`。
- Supabase Cron 的 URL 不应指向 Vercel 域名。
- Vercel Functions 日志中不应按分钟出现 `/api/schedule/flush-reminders` 或 `/api/schedule/retry-reminders`。

## 回滚

回退消息函数至没有一小时时限的版本前，**先暂停消息任务**，确认无其他自动调用方。保留日程任务和历史记录，避免旧函数批量发送积压通知。

```sql
select cron.alter_job(jobid, active := false)
from cron.job
where jobname in ('hometree-message-push-flush', 'hometree-message-push-retry');
```

如 Supabase Cron 或 Edge Function 暂时不可用，先确认原任务已暂停，再通过授权的 POST 请求手动调用对应的 Next.js 路由。消息任务使用 PUSH_FLUSH_SECRET，日程任务使用 SCHEDULE_REMINDER_SECRET（未设置时使用 CRON_SECRET）。旧版 Vercel Cron 发起 GET 请求，无法再触发这些任务。手动调用仍可能产生 Vercel Functions 费用。

旧计划任务名可用以下 SQL 停用：

```sql
select cron.unschedule('hometree-schedule-reminders-flush');
select cron.unschedule('hometree-schedule-reminders-retry');
select cron.unschedule('hometree-message-push-flush');
select cron.unschedule('hometree-message-push-retry');
```

## 参考

- Supabase Scheduling Edge Functions: https://supabase.com/docs/guides/functions/schedule-functions
- Supabase Cron: https://supabase.com/docs/guides/cron
- Supabase pg_net: https://supabase.com/docs/guides/database/extensions/pg_net
- Supabase Vault: https://supabase.com/docs/guides/database/vault
