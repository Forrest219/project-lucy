# REQ-0286 v1.2 热修浏览器交互证据记录

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0286 v1.2 热修浏览器交互证据记录 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-23（Asia/Shanghai） |
| 撰写人 | Codex（KSXC CLI） |
| 委托人 | xingchen |
| 基于材料 | [Spec v1.2](../specs/lucy-20261218-upgrade-restart-detail-readiness-self-check-spec.md) · [Plan v1.2](../plans/lucy-20261218-upgrade-restart-detail-readiness-self-check-plan.md) · [v1.2 隔离 UAT 跑次报告](../qa/uat/suites/upgrade-restart-detail-readiness/runs/2026-12-22-req0286-v1p2-hotfix/report.md) · [Wave 1 跑次](../qa/uat/suites/upgrade-restart-detail-readiness/runs/2026-12-20-req0286-lean-docker/report.md) · [Wave 2 跑次](../qa/uat/suites/upgrade-restart-detail-readiness/runs/2026-12-20-req0286-urd05-06-rerun/report.md) |
| 适用范围 | REQ-0286 交互合同 E1–E18 浏览器取证（v1.2 热修复验 + v1.1 已 PASS 复用项）；不表示可上线 |
| 输出位置 | `docs/reviews/2026-12-22-req0286-v1p2-browser-evidence.md` |

## 浏览器交互证据记号（交互合同门禁）

- 路由：/overview、/publish/history
- 视口：1440×900
- 依据：最终候选 `668370b25646d1fd8a399423e07c7a3455d059d4`（`gitDirty=false`，镜像 `project-lucy:uat-req0286-v1p2-668370b2`，`sha256:3200b5e8…`）在隔离 Docker lean 栈（`lucy-uat-req0286-v1p2`）上，以真实前台 Chrome 1440×900 实跑；截图、网络零控制面自动 POST 日志、浏览器与 API 分列计时见 [v1.2 跑次报告](../qa/uat/suites/upgrade-restart-detail-readiness/runs/2026-12-22-req0286-v1p2-hotfix/report.md) 及 `evidence/`。

## E1–E18 逐项结果

- E1：通过 — `/overview` 首访 ready 隐藏卡片、冷态仅底部单行提示、阻断态下沉至「系统状态」下方；见 [urd10-ready-overview.png](../qa/uat/suites/upgrade-restart-detail-readiness/runs/2026-12-22-req0286-v1p2-hotfix/evidence/urd10-ready-overview.png)、[urd10-cold-overview.png](../qa/uat/suites/upgrade-restart-detail-readiness/runs/2026-12-22-req0286-v1p2-hotfix/evidence/urd10-cold-overview.png)、[urd10-recovery-overview-collapsed.png](../qa/uat/suites/upgrade-restart-detail-readiness/runs/2026-12-22-req0286-v1p2-hotfix/evidence/urd10-recovery-overview-collapsed.png)。
- E2：通过 — ready 态 `/overview` 不渲染独立卡片（cardCount=0），完整 ready 摘要保留在 `/publish/history`（[urd06-owner-history-ready.png](../qa/uat/suites/upgrade-restart-detail-readiness/runs/2026-12-22-req0286-v1p2-hotfix/evidence/urd06-owner-history-ready.png)）。
- E3：通过 — `/overview` 首次读取静默加载不占首屏（无占位横幅），确认/重检在途禁用重复触发；单测与 v1.2 浏览器交互均验证。
- E4：通过 — `inspect_integrity_error`/诊断不可达为 danger 态，展示脱敏摘要、`proofReason` 与 `trace_id`，无盲目同步按钮（[urd05-baseline-unreadable-overview.png](../qa/uat/suites/upgrade-restart-detail-readiness/runs/2026-12-22-req0286-v1p2-hotfix/evidence/urd05-baseline-unreadable-overview.png)）。
- E5：通过 — 待发布 0 且需重新确认代次时明确提示推进基线代次且无内容变更；v1.1 Wave 1 与 v1.2 单测/回归锁定，未见回退。
- E6：通过 — 代次确认或执行层重载成功后展示中文回执并自动刷新自检与时间戳（`urd08-reload-succeeded-ready.png` 与 URD-02 发布历史 D1 行）。
- E7：通过 — 冷态/待重载不渲染大卡、不增加待处理计数，仅在 `ServiceHealthSummaryView` 底部展示 `overview-detail-readiness-cold-hint` 单行 `info` 链接（[urd10-cold-overview.png](../qa/uat/suites/upgrade-restart-detail-readiness/runs/2026-12-22-req0286-v1p2-hotfix/evidence/urd10-cold-overview.png)）。
- E8：通过 — `reconfirm_generation_via_reindex` 对 `owner｜operator` 可见；`trigger_execution_reload_verify` 仅 `owner` 可见内联按钮，`operator` 仅见联系所有者只读提示且零 403；`recovery_open` 隐藏一键同步（[urd08-cold-owner-history.png](../qa/uat/suites/upgrade-restart-detail-readiness/runs/2026-12-22-req0286-v1p2-hotfix/evidence/urd08-cold-owner-history.png)、[urd08-cold-operator-history.png](../qa/uat/suites/upgrade-restart-detail-readiness/runs/2026-12-22-req0286-v1p2-hotfix/evidence/urd08-cold-operator-history.png)）。
- E9：通过 — `/overview` 代次、连接比与三类时间戳默认折叠于「查看诊断详情」，点击可展开；`/publish/history` 默认展开（[urd10-recovery-overview-collapsed.png](../qa/uat/suites/upgrade-restart-detail-readiness/runs/2026-12-22-req0286-v1p2-hotfix/evidence/urd10-recovery-overview-collapsed.png) / [expanded](../qa/uat/suites/upgrade-restart-detail-readiness/runs/2026-12-22-req0286-v1p2-hotfix/evidence/urd10-recovery-overview-expanded.png)）。
- E10：通过 — `/publish/history` 与总览消费同一 `buildDetailReadinessReport()` 口径，历史行显式标注零变更代次确认（[urd06-owner-history-ready.png](../qa/uat/suites/upgrade-restart-detail-readiness/runs/2026-12-22-req0286-v1p2-hotfix/evidence/urd06-owner-history-ready.png)）。
- E11：通过 — 发布历史空态逻辑未受本次改动影响，`publish-history.test.tsx` 回归通过，继续展示清晰空态说明。
- E12：通过 — 点击动作后进入确认面板并禁用重复提交；v1.2 `owner` 重载确认面板与 v1.1 零变更重确认弹窗均已验证（[urd08-reload-confirm-modal.png](../qa/uat/suites/upgrade-restart-detail-readiness/runs/2026-12-22-req0286-v1p2-hotfix/evidence/urd08-reload-confirm-modal.png)）。
- E13：通过 — 非管理员/未登录写请求 401/403 零写入与 `pendingDigest` 漂移保护由 URD-06 API 负控与既有回归单测验证（[urd-06-api.json](../qa/uat/suites/upgrade-restart-detail-readiness/runs/2026-12-22-req0286-v1p2-hotfix/evidence/urd-06-api.json)）。
- E14：通过 — 待发布 0 条与已就绪态在卡片/确认弹窗中明确区分；v1.1 Wave 1 与 v1.2 单测覆盖，未见回退。
- E15：通过 — 发布历史行展示 `updated=0`/`deleted=0`、`N → N+1` 及「已重新确认代次；无内容变更」（[urd-02-ui.json](../qa/uat/suites/upgrade-restart-detail-readiness/runs/2026-12-22-req0286-v1p2-hotfix/evidence/urd-02-ui.json)）。
- E16：通过 — `recovery_open` 态仅引导关闭挂起恢复，禁止一键同步 CTA（[urd10-recovery-history.png](../qa/uat/suites/upgrade-restart-detail-readiness/runs/2026-12-22-req0286-v1p2-hotfix/evidence/urd10-recovery-history.png)）。
- E17：通过 — 全局确认弹窗内确认提交为唯一 primary，取消零 POST/零写入（v1.2 `owner` 重载取消实测 `postsBeforeCancel=0`/`postsAfterCancel=0`；v1.1 重索引弹窗同契约）。
- E18：通过 — 影响范围、受阻原因白名单与代次变更摘要展示，新增产物零本地路径/凭据泄露（[urd-05.json](../qa/uat/suites/upgrade-restart-detail-readiness/runs/2026-12-22-req0286-v1p2-hotfix/evidence/urd-05.json)）。
