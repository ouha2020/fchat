# R1 工程验证记录

2026-12-30 日本时间，基线 cd736a6，代码和数据库脚本在独立本地分支。未发布。以下仅记录脱敏结果。

## 版本与验证方法

- 隔离的干净依赖安装，454 个包，安装脚本禁用。全依赖审计报告 0。npm run typecheck、npm run lint、npm test、npm run build 均成功。60 个文件、542 项单元测试通过。原有 app/schedule/PersonalSchedule.tsx 第 46 行有 1 条引用清理警告。
- 以生产模式构建的本地服务和 Chromium、模拟 Supabase、虚构家庭和模拟外发运行。未使用真实收件人。两批清单包含 166 和 222 个用例。第一批通过，第二批通过 166 个后共享服务退出，2 个连接拒绝、1 个中断、53 个未运行。独立重启同一构建后按文件和行号补跑 58 个，含同一生成测试行中已通过的 2 个。按文件、行号、用例名和数量与测试发现清单逐项比对，唯一用例共 388 个。
- 另对成员页定向小芽与悄悄话的首发目标连续复测 5 次，5 次通过。额外执行的 54 次中日英窄屏布局检查与 5 次专项不加到 388 中。
- 隔离 PostgreSQL 冷启动及恢复方案见 tests/database/rehearsal/README.md。新建禁止外联的临时容器，失败事务回滚后再验证旧成员兼容与单次增量。源和还原目标各通过 313 项目录检查、权限矩阵、监护保护和便签 SQL。共同静态时点 19:23:02 JST，合成数据零丢失。实际恢复目标和允许损失仍未确认。
- 实网结构和调度结果单独留存。本地结果不代替实网验收。

## Chromium 复核

| tests/browser 下的文件 | 唯一用例 | 已验证 |
| --- | --- | --- |
| album-cache.spec.ts | 4 | 4 |
| android-push.spec.ts | 15 | 15 |
| app-regression.spec.ts | 13 | 13 |
| chat-performance.spec.ts | 13 | 13 |
| chat-receipts.spec.ts | 3 | 3 |
| chat-refresh.spec.ts | 16 | 16 |
| chat-row-layout.spec.ts | 3 | 3 |
| composer-privacy.spec.ts | 13 | 13 |
| entry-accessibility.spec.ts | 26 | 26 |
| family-actions.spec.ts | 23 | 23 |
| foreground.spec.ts | 13 | 13 |
| important-notices.spec.ts | 14 | 14 |
| member-session.spec.ts | 17 | 17 |
| message-cache.spec.ts | 15 | 15 |
| message-history.spec.ts | 8 | 8 |
| mobile-acceptance.spec.ts | 9 | 9 |
| notes-sync.spec.ts | 3 | 3 |
| notes.spec.ts | 53 | 53 |
| public-info.spec.ts | 11 | 11 |
| recording-notification.spec.ts | 33 | 33 |
| response-privacy.spec.ts | 1 | 1 |
| schedule-interaction.spec.ts | 14 | 14 |
| schedule-privacy.spec.ts | 9 | 9 |
| schedule-views.spec.ts | 15 | 15 |
| settings-password.spec.ts | 5 | 5 |
| xiaoya.spec.ts | 28 | 28 |
| youth-safety.spec.ts | 11 | 11 |
| 合计 | 388 | 388 |
