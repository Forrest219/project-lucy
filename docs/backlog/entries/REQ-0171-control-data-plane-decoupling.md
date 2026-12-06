# REQ-0171：单机控制面与 MCP 数据面隔离

| 元数据 | 内容 |
|---|---|
| 稳定 ID | `REQ-0171` |
| 类型 | `需求` |
| 优先级 | `P1`（不入既有核心分母） |
| 阶段事实源 | 配对 Spec 头部「阶段／状态」 |
| 目标版本 | `v0.40.0` |
| 授权边界 | 本条登记单机架构和容量摸高设计。运行代码开发须由委托人另行授权。 |

## 背景与验收方向

- 控制面授权写和目录重建与 MCP Proxy 共用 Node.js 事件循环。规模跑次已观测到控制面停滞与 MCP 同窗中断。见 [事故复盘](../../lessons/2026-12-01-lean-uat-missed-scale-process-stall.md) 和 [REQ-0143 跑次](../../qa/uat/suites/authorization-write-liveness/runs/2026-12-02-codex-review-fix.md)。
- 交付单机控制面与 MCP Proxy 隔离、按角色索引和 SQLite WAL 权威存储，在完整 `target-3m` 下验证故障隔离、撤权一致性和合法问数主路径。控制面持续高压时，按时正确问数吞吐须至少达到配对健康对照的 `90%`。
- 日常 200+、高峰 300–500 活跃 Agent 用于容量摸高。多副本与跨副本故障接管按 [REQ-0139](REQ-0139-state-externalization-and-multi-replica-ha.md) 的条件另行立项与授权。

## UAT 缺陷登记（2026-12-06，先登记再修）

| 编号 | 缺陷 | 来源证据 | 去向 |
|---|---|---|---|
| D171-01 | 注入面持续 503 `ACCESS_GUARD_SYNC_UNAVAILABLE`。**复核修正（2026-12-07）**：原归因「access-guard 通道不重连」不成立；根因是 split 控制面路由白名单的默认拒绝兜底（`webui/server/index.ts`）对 `/api/admin/ops-step-uat/*` 直接返回该 503，与守卫通道状态无关（单测可复现）。已修：仅 `LUCY_OPS_STEP_UAT=1` 时放行注入面，单测覆盖开／关两态 | [CDP-01 注入跑次](../../qa/uat/suites/control-data-plane-decoupling/runs/2026-12-06-gday0-cdp01-inject/report.md)（含复核修正段） | 代码与单测已落；待实机 CDP-01 复验 |
| D171-02 | 控制面写者被替换窗口内，未收窄的只读主体 `lucy_catalog` 返回 403（违反 SC-04「未收窄范围继续成交」）。**根因（2026-12-07 复核）**：死亡写者遗留的 `claimed` 操作与 pending 守卫使数据面把读路径判为 `unverified`。已修：writer 启动时 `sweepOrphanedClaims` 收敛孤儿行（仅在本进程未 claim 前执行，带 policy_rev 的守卫不扫），数据面守卫释放带重试 | [RWD-403 跑次](../../qa/uat/suites/runtime-work-deduplication/runs/2026-12-06-gday0-rwd-403/report.md) | 代码与单测已落；待实机 CDP-04 与 RWD-D0 复验 |
| D171-03 | fresh 卷首次启动须手工执行 `stage-access-wal`，否则 Proxy／控制面反复失败 | [G-DAY0 终跑](../../qa/uat/suites/control-data-plane-decoupling/runs/2026-12-06-gday0-final/report.md) 步骤 1（证据资源档为 Docker 默认，非 `2C/4Gi` 门禁档） | 本条修复（Wave 4 默认路径前置） |
| D171-04 | supervisor 熔断（circuit-open）状态持久化后重启仍恢复为 open，不再拉起子进程，须手工删状态文件 | 同上 步骤 2（同上资源档差异） | 本条修复 |
| D171-05 | 宽 Role 收窄写入（如 Agent 解绑 `uat_role_wide_3k`）稳定返回 503 `ACCESS_GUARD_SYNC_UNAVAILABLE`、零写入，宽 Role 一经绑定即无法经产品主路径解绑。**根因（2026-12-07）**：守卫安装 IPC 请求携带完整守卫（2,800 表宽 Role 收窄＝5,581 条 `affected`／937,328 字节），超过 UDS 客户端 128 KiB 请求硬上限，客户端抛 `PAYLOAD_TOO_LARGE`，`activate` 判 `unknown` 后守卫落 `not_committed`。修复方向：安装请求改传守卫身份（`operationId`＋`writerGeneration`）＋规范化摘要，数据面从权威载体读取守卫、比对摘要后安装；`legacyAuditId` 兼容路径（legacy YAML 写入按审计行定位守卫）保留，旧整守卫载荷继续受理 | [WRC Gate A 跑次](../../qa/uat/suites/wide-role-cartesian-elimination/runs/2026-12-06-v3-wrc-gate-a/report.md)「新发现 1」 | 本条修复（REQ-0172 WRC-01 收窄解绑前置；委托人 2026-12-07 授权）。代码与单测已落（待提交）；[v3c 实机复验](../../qa/uat/suites/wide-role-cartesian-elimination/runs/2026-12-07-v3c-wrc-bind-narrow-cycle/report.md)：收窄 6/6 200、守卫 6/6 `released` |

同批归因的跨条目根因（不在本条修）：宽 Role 预览逐表重读重解析整份 Schema Manifest（REQ-0172 WRC01 Plan v1.2 T5／T6）；Ops 提交窗锁内全量重编译把控制面 RSS 冲越 640 MiB（并入 [REQ-0173](REQ-0173-runtime-work-deduplication.md) 范围）。

## 关联

- [常青需求池](../README.md)
- [架构 Spec](../../specs/lucy-20261202-control-data-plane-decoupling-spec.md) · [实施 Plan](../../plans/lucy-20261202-control-data-plane-decoupling-plan.md)
