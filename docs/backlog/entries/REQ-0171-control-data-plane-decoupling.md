# REQ-0171：单机控制面与 MCP 数据面隔离

| 元数据 | 内容 |
|---|---|
| 稳定 ID | `REQ-0171` |
| 类型 | `需求` |
| 优先级 | `P0`（0.40 核心·波次 1） |
| 阶段事实源 | 配对 Spec 头部「阶段／状态」 |
| 目标版本 | `v0.41.0`（scoped §5／§6）；Wave 4a 余量原 `v0.45.0`，2026-12-28 移出 `v0.45.0` 范围。[12 月 30 日裁定](../README.md#req0198-b0)默认迁移暂不纳入 0.46，保留 171-F |
| 授权边界 | 本条登记单机架构和容量摸高设计。运行代码开发授权：委托人 2026-12-04 R2–R4 授权（覆盖 0161／0171／0172／0173，见 [作战进度板](../../roadmap/lucy-20261203-s2-s3-s4-dependency-progress.md)）；2026-12-06 委托人批准「推进到 S5：分进程 WAL 转为默认运行路径」实施计划（Plan v1.1 Wave 4）。2026-12-10 scoped §5／§6 已在 `v0.41.0` 收口；同日委托人批准 Wave 4a 余量与 `REQ-0143` 171-F 改挂 `v0.45.0`，不重开本条。合同变更仍以终审为前置。 |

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
| D171-06 | 控制面冷启动预热（监听前 `commitSplitReadOnlyPolicy` 全量编译＋`reloadCatalog`）在 `target-3m` 下冲到 640–730 MiB，越过 640 MiB 替换阈值后被 supervisor 级联替换；冷启动后首个写入的起点即约 733 MiB，而无写入空闲常态为 359–376 MiB。万表 split + WAL 复核中，`e59f9994` 监听前两次进程树 RSS 替换（645／665 MiB），第三代才就绪。对照阶段采样在 `reloadCatalog` 观察到最大的主进程 RSS 增幅（230 → 414 MiB），且发生在追踪清理调度之前 | [v3c 实机复验](../../qa/uat/suites/wide-role-cartesian-elimination/runs/2026-12-07-v3c-wrc-bind-narrow-cycle/report.md)；[分段剖析报告](../../qa/uat/suites/wide-role-cartesian-elimination/runs/2026-12-07-patch-stage-profile/report.md)（过程证据）；[万表冷启动诊断](../../qa/uat/suites/control-data-plane-decoupling/runs/2026-12-07-req0202-target10k-cold-start-diagnosis/report.md)（对靶 REQ-0202 HWS-06） | 待开发授权（委托人 2026-12-07：归属 REQ-0171；supervisor 不在 REQ-0172 会话改动） |
| D171-07 | 单次 Agent 写入（含无变更的 small→small）把整份访问配置文档完整读取、解析或摘要 11 遍（读权威快照 2 次＋再解析 1 次、`loadColdProof` 3 次、候选与存量的 canonical 摘要共 3 次（均为全文 YAML stringify→parse）、全量策略编译 1 次），约占总耗时 3.9 s 中的 2.9 s，V8 堆累计正增量约 300 MiB；高分配量叠加 glibc 线程 arena 滞留，空闲 RSS 约 593 MiB 中仅 73 MiB 是 JS 堆，请求尾峰值达 1083 MiB。`analyzeNarrowing`、`v8.serialize`、响应序列化均非大头。修复方向：每次写入只读、只解析一次权威快照并向下传递；激活前后复核改为版本与摘要比对，不再重载全文；候选摘要只算一次，摘要值不变 | 同上分段剖析报告（隔离栈 2C/4Gi、`target-3m`；`MALLOC_ARENA_MAX=2` 对照内存不降，非主杠杆） | 待开发授权（委托人 2026-12-07：写路径归属 REQ-0171，预览段随 REQ-0172；与 [REQ-0173](REQ-0173-runtime-work-deduplication.md) 去重范围相邻；REQ-0172 维持 S4 等待本条） |

同批归因的跨条目根因（不在本条修）：宽 Role 预览逐表重读重解析整份 Schema Manifest（REQ-0172 WRC01 Plan v1.2 T5／T6）；Ops 提交窗锁内全量重编译把控制面 RSS 冲越 640 MiB（并入 [REQ-0173](REQ-0173-runtime-work-deduplication.md) 范围）。

## 关联

- [常青需求池](../README.md)
- [架构 Spec](../../specs/lucy-20261202-control-data-plane-decoupling-spec.md) · [实施 Plan](../../plans/lucy-20261202-control-data-plane-decoupling-plan.md)
