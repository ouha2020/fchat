-- HomeTree 推送排查。由有权限的运维人员在 SQL Editor 逐段执行。
-- 全部只读。仅分享汇总，不导出原始日志、通知地址、凭据、成员或消息标识。
-- 1. 过去 24 小时的消息投递日志。sent 表示提供商接受。重试会更新原记录。
select attempt_source, status, skip_reason, error_status, count(*) as records,
       count(*) filter (where retry_count >= 3 and status = 'failed') as exhausted
from public.push_delivery_logs
where created_at >= now() - interval '24 hours'
group by attempt_source, status, skip_reason, error_status
order by records desc;

-- 2. 单位为消息收件人。排除本人、系统消息、已撤回、已送达、已读和已离开成员。
-- quiet_without_receipt 是可疑线索；同一成员其他设备在线也可能按设计静默。
-- 一小时按原消息与收件记录中较早的时间计算，old_backlog 只作参考，不计入当前积压。
with pending as (
  select r.message_id, r.member_id, least(r.created_at, m.created_at) as created_at,
         r.notified_at, m.push_requested_at
  from public.message_recipients r
  join public.messages m on m.id = r.message_id and m.family_id = r.family_id
  join public.family_members f on f.id = r.member_id and f.family_id = r.family_id
  where r.delivery_state = 'pending' and r.read_at is null and r.delivered_at is null
    and f.status = 'active' and m.sender_member_id <> r.member_id
    and m.deleted_at is null and m.message_type <> 'system'
    and greatest(r.created_at, m.created_at) < now() - interval '3 minutes'
    and (r.notified_at is null or r.created_at >= now() - interval '24 hours')
)
select count(*) filter (where notified_at is null and created_at > now() - interval '1 hour') as overdue_flush,
       count(*) filter (where notified_at is null and push_requested_at is null
                         and created_at > now() - interval '1 hour') as missing_immediate,
       count(*) filter (where notified_at is null and created_at <= now() - interval '1 hour') as old_backlog,
       min(created_at) filter (where notified_at is null and created_at > now() - interval '1 hour') as oldest_pending,
       count(*) filter (where notified_at is not null and exists (
         select 1 from public.push_delivery_logs l
         where l.message_id = p.message_id and l.member_id = p.member_id
           and l.status = 'skipped' and l.skip_reason = 'active_on_chat'
       ) and not exists (
         select 1 from public.push_delivery_logs l
         where l.message_id = p.message_id and l.member_id = p.member_id and l.status = 'sent'
       )) as quiet_without_receipt
from pending p;

-- 3. 待重试记录与失效引用。按 5 分钟调度时，持续逾期 10 分钟以上需要排查。
select count(*) filter (where m.id is null or l.member_id is null or l.subscription_id is null) as orphaned,
       count(*) filter (where m.id is not null and l.member_id is not null and l.subscription_id is not null
                         and least(l.created_at, m.created_at) > now() - interval '1 hour'
                         and greatest(l.created_at, m.created_at) <= now()
                         and l.next_retry_at < now() - interval '10 minutes') as overdue_retry,
       count(*) filter (where m.id is not null and l.member_id is not null and l.subscription_id is not null
                         and least(l.created_at, m.created_at) <= now() - interval '1 hour') as expired_retry
from public.push_delivery_logs l
left join public.messages m on m.id = l.message_id and m.family_id = l.family_id
where l.status = 'failed' and l.next_retry_at <= now() and l.retry_count < 3;

-- 4. 订阅与日程。gone 通常为 404/410，停用的旧设备也会保留记录。
select platform, enabled, messages_enabled, disabled_reason, count(*) as devices
from public.push_subscriptions
group by platform, enabled, messages_enabled, disabled_reason
order by devices desc;

select reminder_kind, status, skipped_reason, error_status, count(*) as deliveries,
       count(*) filter (where status = 'pending' and scheduled_for < now() - interval '3 minutes') as overdue_due,
       count(*) filter (where status = 'failed' and next_retry_at < now() - interval '10 minutes') as overdue_retry
from public.family_schedule_reminder_deliveries
where scheduled_for between now() - interval '24 hours' and now()
group by reminder_kind, status, skipped_reason, error_status
order by deliveries desc;

-- 5. 需要 pg_cron。缺少同名任务时 jobid 为空，另核对是否有自定义名称。
-- SQL 调度成功只证明发起请求，仍需到对应 Edge Function 的 Invocations 核对 HTTP 结果。
with expected(jobname) as (values
  ('hometree-message-push-flush'), ('hometree-message-push-retry'),
  ('hometree-schedule-reminders-flush'), ('hometree-schedule-reminders-retry')
)
select e.jobname, j.jobid, j.active, j.schedule, max(d.start_time) as latest_start,
       count(*) filter (where d.status = 'succeeded') as ok_30m,
       count(*) filter (where d.status = 'failed') as failed_30m
from expected e
left join cron.job j on j.jobname = e.jobname
left join cron.job_run_details d on d.jobid = j.jobid and d.start_time > now() - interval '30 minutes'
group by e.jobname, j.jobid, j.active, j.schedule
order by e.jobname;

-- 6. 识别消息函数通过鉴权后返回的任务标记，未标记的超时和网关错误无法直接归因。
select case when headers ->> 'x-hometree-task' in ('message-push-flush', 'message-push-retry')
            then headers ->> 'x-hometree-task' else 'unattributed' end as task,
       status_code, timed_out, count(*) as responses
from net._http_response
where created > now() - interval '30 minutes'
group by 1, status_code, timed_out
order by responses desc;

-- 7. 过去 24 小时内完成的便签，按期次和收件人统计当前状态。只读，不调用领取 RPC。
-- processed_24h 包含前台静默、没有可用设备等已处理项，不能推算实际送达率。
-- 待处理条件与 claim_note_push 一致。ready_to_claim = never_claimed + lease_expired。
with completions as (
  select c.pushed_at, c.claimed_at,
         c.completed_at > now() - interval '20 minutes' as in_window,
         c.pushed_at is null and c.active and c.read_at is null and c.actor_id <> c.member_id
           and n.notify and n.completed_at is not null
           and m.status = 'active' and a.status = 'active' and owner.status = 'active'
           and (m.id = n.author_id or n.audience is null or m.id = any(n.audience)) as pending
  from public.note_completions c
  join public.family_notes n on n.id = c.note_id
  join public.family_members m on m.id = c.member_id and m.family_id = n.family_id
  join public.family_members a on a.id = c.actor_id and a.family_id = n.family_id
  join public.family_members owner on owner.id = n.author_id and owner.family_id = n.family_id
  where c.completed_at between now() - interval '24 hours' and now()
)
select count(*) as completions_24h,
       count(*) filter (where pushed_at is not null) as processed_24h,
       count(*) filter (where pending and in_window
                         and (claimed_at is null or claimed_at < now() - interval '90 seconds')) as ready_to_claim,
       count(*) filter (where pending and in_window and claimed_at is null) as never_claimed,
       count(*) filter (where pending and in_window and claimed_at < now() - interval '90 seconds') as lease_expired,
       count(*) filter (where pending and in_window and claimed_at >= now() - interval '90 seconds') as leased,
       count(*) filter (where pending and not in_window) as expired_window
from completions;

-- 8. 可选，需 PostgreSQL 16+ 与 pg_net。只汇总近 30 分钟仍保留的 Edge flush 响应。
-- 不包含网站即时发送。按领取次数累计，同一收件人重新领取可重复计数。
-- samples 为 0 时各投递总数为空，旧函数、超时或缺失响应都无法证明没有发送。
with flush as (
  select case when pg_input_is_valid(content, 'jsonb') then content::jsonb -> 'notes' end as notes
  from net._http_response
  where created > now() - interval '30 minutes'
    and headers ->> 'x-hometree-task' = 'message-push-flush'
)
select count(*) filter (where notes ? 'claimed') as samples,
       count(*) filter (where notes ->> 'error' = 'note_delivery_unavailable') as claim_errors,
       sum((notes ->> 'claimed')::int) filter (where notes ->> 'claimed' ~ '^[0-9]{1,3}$') as claimed,
       sum((notes ->> 'sent')::int) filter (where notes ->> 'sent' ~ '^[0-9]{1,3}$') as accepted,
       sum((notes ->> 'skipped')::int) filter (where notes ->> 'skipped' ~ '^[0-9]{1,3}$') as skipped,
       sum((notes ->> 'retry')::int) filter (where notes ->> 'retry' ~ '^[0-9]{1,3}$') as retry
from flush;
