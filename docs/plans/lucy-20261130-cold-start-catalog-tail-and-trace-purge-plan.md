# 大目录冷启动、独立 `lucy_catalog` 长尾与审计追踪分片清理 Implementation Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Plan／**v1.2** |
| 阶段 | S5.func |
| 状态 | S5.func｜v1.2；保留配对 Spec v1.0 的既有收口登记。UAT-CSCP 首轮 **PASS WITH FINDINGS**（Phase B P95 13ms；[跑次](../qa/uat/suites/cold-start-catalog-trace-purge/runs/2026-11-30-kscc-cscp-first.md)；[收口](../reviews/2026-11-30-req0133-s5-closure-record.md)）。S5 证据缺口＝Phase A 快照命中、Phase C 慢盘实时清理及管理员诊断 HTTP 端点；`maxBytes` 门禁已由 `08d9ec20` 修复，[单测通过，正式补证待执行](../qa/uat/suites/cold-start-catalog-trace-purge/suite.md)，不把既有登记当作全合同已通过。≠ 可上线 |
| 当前目标 | `v0.43.0` 配套修复／补证（2026-12-12，见 [范围单](../releases/v0.43.0-scope.md)）；不重开全部 Phase、不新增 SC、不扩大既有开发授权 |
| 主 Spec | [`docs/specs/lucy-20261130-cold-start-catalog-tail-and-trace-purge-spec.md`](../specs/lucy-20261130-cold-start-catalog-tail-and-trace-purge-spec.md) |
| 授权边界 | **开发授权已获得**（2026-11-30）。Phase A/B/C 独立验收；禁止捆绑宣称整条 S5 |
| 验收 | Spec SC-01（Phase A）、SC-02（Phase B）、SC-03–SC-05（Phase C） |

## 目标

按 Phase A/B/C 分别：A 显著缩短冷编译就绪窗口（命中快照 ≤10s；未命中活跃前 20% 预热改善 ≥40%）且权限等价；B 消除独立 `lucy_catalog` 全量富化长尾且零越权；C 追踪触顶分片清理不阻塞 readyz 且暴露诊断指标。

## 开工前置

- **Spec 终稿确权已取得**（2026-11-30，v1.0）。
- **既有开发授权已获得**（2026-11-30，委托人「授权」）；已有实现与首轮证据沿用，v0.43.0 仅按下节逐项复核修复／补证范围。
- `target-3m` 夹具可用（REQ-0138 已 S5）。
- `catalogEpoch` × `permissionGeneration` 正交语义引用 [REQ-0132 §2.4](../specs/lucy-20261130-write-window-zero-503-and-io-relief-spec.md)；0132 未落地时 Phase A/B 内嵌同构递增事件表，合入时归并。
- 不改导航 IA；不改 KTX；不改 P1-78 冻结预算。

## v0.43.0 配套执行顺序（2026-12-12）

1. 按 [Spec「v0.43.0 配套修复／补证跟踪」](../specs/lucy-20261130-cold-start-catalog-tail-and-trace-purge-spec.md#v0430-配套修复补证跟踪2026-12-12) 固定继承实现、首轮证据与缺口清单；不改写历史跑次。
2. 对已复现的 `maxBytes` 失效补窄回归并修现行容量门禁：活跃 `.iterate()` 下 `PRAGMA page_count` 抛 busy 后被当成 0。保留行数／字节／年限、受保护引用和分片规则；检查整库大小与可回收量的关系，不提前删除 REQ-0219 的 365 天义务记录。
3. 复核三条真实 purge 路径（维护 Worker、Proxy lazy purge、统一 retention）的提前淘汰区间／条数是否进入 REQ-0219 D12 的维护日志，供 REQ-0220 D9 读取；先列差集，不另起日志合同。
4. 以原 SC 补 Phase C 慢盘实时清理／保护恢复、管理员诊断 HTTP 端点／鉴权证据。字节门禁可用小夹具；正式慢盘补证仍满足原 `target-3m` 与 55 万追踪行等前置，不能用窄回归替代。Phase A SC-01 本版仅复核已有证据与缺口并留痕，不自动重开其全部验收，不将其未验事实销项；Phase B 不自动重开。
5. 在同一候选上回链 REQ-0219 保留与淘汰披露、REQ-0220 只读完整性呈现；测试台记录新跑次后才更新相应判定。REQ-0136 的 Worker 异步写队列／冷热分层不在本次范围。

### 本版交接清单

以下沿用 [Spec 本版关口](../specs/lucy-20261130-cold-start-catalog-tail-and-trace-purge-spec.md#本版开发与验收关口)，只细化文档步骤，不新增产品 SC 或运行授权。

| 顺序 | 交付物 | 通过／阻塞判据 |
|---|---|---|
| C0 | 固定候选 SHA／镜像摘要、隔离库指纹、原始缺陷复现与 trace／保护／365 天义务记录清单 | 原有 maxBytes 反例必须能在修前候选上观测；不能用旧 inbox 摘要冒充新跑次。 |
| C1 | `CSCP-BYTES`：只超字节、未超限、全保护／无可回收量三臂的原始读数与差集 | 有候选不 `noop`；容量读失败不当 0；`reason`、删除数与 `hasMore` 诚实；保护和未到期义务记录零误删。不能要求 SQLite 最小文件在 `maxBytes=1` 下缩到 1 B。 |
| C2 | `CSCP-EVICT`：Worker／lazy／retention 三条实际入口各自的删除前后行集、维护日志、重跑结果 | 区间／条数／原因逐臂独立对账；helper 结果、单测或只跑 retention 不替代其它入口；无删除重跑不重复记账。 |
| C3 | 原 CSCP-03／04／05：慢盘、保护与中断恢复、管理员 HTTP 指标及拒绝／脱敏证据 | 按原 SC 严格阈值和原规模环境；缺慢盘或诊断路由等必做项记相关 `BLOCKED`，不合成 Phase C PASS。 |
| C4 | `G-043-CSCP-C` 交接：C1–C3 同一候选证据链接＋SC-01 复核记录 | 本门通过后才放行0219清理／淘汰披露与0220完整性相关 UAT；SC-01 未验缺口保留，不作本门阻断，也不销项历史 S5 证据缺口。 |

超过既有授权的运行修复，先列具体差集并保持相关 gate `BLOCKED`；本次文档授权不代替运行授权。主套件不依赖本门的纯 MCP Day-0／开发可并行，不以该前置冻结全列车。

## 任务分解（Phase A）

1. **编译输入指纹化**：对 `access.yaml` 全文、活跃语义摘要／启用表索引、`catalogEpoch`＋`permissionGeneration`（或同构双代次）、快照格式版本号、编译器／索引算法版本号计算 SHA-256 指纹。漏项＝正确性缺陷。验收：SC-01(3)。
2. **安全快照复用与原子落盘**：编译后策略索引写入 `.ktx-ui/` 本地快照（含输入指纹 + 内容 SHA-256 校验和）；原子写（临时文件 + `fsync` + `rename`）；重启时指纹＋版本＋校验和全匹配才加载；失败 fail-closed 删除坏快照并回退全量编译。验收：SC-01(3)。
3. **非活跃 Agent 懒编译**：启动期优先编译最近活跃／显式预热 Agent（前 20%＝100 个）；其余按需首次访问时编译。MCP 首请求走单飞有界等待（2–5s），超时返可重试错误，**禁止**空权限放行；WebUI 管理读走 P1-75 `200 pending`（`policy_lazy_compiling`）并登记原因码进 P1-75 §2.5.1／附录 A。验收：SC-01(4)。
4. **`displayReady` 半热态可观测**：就绪探针在全量编译完成前变绿时，名册／统计可区分「已编译／编译中」。验收：SC-01(2)。

## 任务分解（Phase B）

5. **L1 共享表级语义富化缓存**：键 `(catalogEpoch, connectionId, schema, sourceName)`；上限 ≈ 启用表总数（~3,000）；不含 `agentId`/`permissionGeneration`；改 `access.yaml` 不清 L1。验收：SC-02。
6. **L2 有界 LRU 权限视图缓存**：键 `(catalogEpoch, permissionGeneration, roleId/agentId, filterHash)`；设硬上限（条目数／字节 LRU 淘汰）。验收：SC-02。
7. **按角色视图裁剪**：先按 Agent 授权与过滤条件收敛目标表集合，再按需读 L1；不先全量富化 3,000 表再过滤。缓存命中与未缓存对同一 Agent 返回 source 集合 100% 一致；撤权后零越权。验收：SC-02。

## 任务分解（Phase C）

8. **分片清理**：改造 `purgeTraceEvidence` 为有界批次（每次事务 ≤500–1,000 行或 ≤50 个 `trace_id`）；批次间 `setImmediate` 让出事件循环；配合 `PRAGMA incremental_vacuum(16–32)`。升实现时核实存量 `audit.sqlite` `auto_vacuum` 模式。验收：SC-03。
9. **保护语义不变**：严格保留 `reviewer_override`／`promoted`／`protectedTraceIds` 零误删。验收：SC-04。
10. **诊断指标端点**：仅在管理员鉴权端点暴露 `eventLoop.p99Ms`、`auditSqliteWalBytes`、`traceRowsCount`、`lastPurgeDurationMs`、`catalogCacheHitRate`。验收：SC-05。

## 文件地图（预估）

| 文件 | 职责 |
|---|---|
| `webui/server/proxy/`（策略编译与启动预热） | Phase A 快照与懒编译 |
| `webui/server/proxy/mcp-proxy.ts` | Phase B `lucy_catalog` L1/L2 缓存 |
| `webui/server/trace/evidence.ts` | Phase C 分片清理 |
| `webui/server/`（诊断端点） | Phase C 管理员鉴权指标 |

## 浏览器验证

- 本条纯服务端与诊断指标改动，不涉及 WebUI 页面布局变更；浏览器验证限于确认管理读路径在冷启动半热态下正确显示 `pending`（不伪装全员就绪）。
- 证据：
  - **单元／集成**：指纹等价性、快照损坏 fail-closed、L1/L2 缓存命中与越权对照、分片清理保护语义、诊断端点鉴权——待实现后登记。
  - **UAT-SUITE-COLD-START-CATALOG-TRACE-PURGE**：既有首轮 **PASS WITH FINDINGS**；Phase A/C 与诊断端点缺口见首轮跑次；v0.43.0 补证尚未执行，正式慢盘用例沿用套件夹具与 `2C/4Gi` 条件。

## 验收

- Phase A 关闭 SC-01；Phase B 关闭 SC-02；Phase C 关闭 SC-03–SC-05。任一 Phase 通过 ≠ 整条收口。
- 快照校验失败 / 懒编译超时 → fail-closed；未编译 Agent 不得空权限放行。
- 不擅自新增或修改 P1-78 门禁；P95≤2s 为工程目标。
- 不得主张 UAT PASS／可上线。

## 完成定义

Spec 终稿确权（已）→ 开发授权（已）→ Phase A→B→C 逐 Phase → 各 Phase SC 全绿 → 全部 Phase 关闭后可提请功能合同收口（S5）≠ 可上线。

## 风险

| 风险 | 缓解 |
|---|---|
| 快照指纹漏项导致权限错位 | SC-01(3) 等价性校验脚本逐 Agent 对照 |
| 懒编译超时被误判为空权限 | 单飞有界等待 + 明确可重试错误；禁止空权限放行 |
| L1/L2 缓存 OOM | L1 上限 ≈ 启用表数；L2 有界 LRU 硬上限 |
| 清理速率 < 写入速率 | 暴露积压／告警；彻底异步写归 REQ-0136 |
| `auto_vacuum=NONE` 使 `incremental_vacuum` 空操作 | 实现时核查并明确迁移或窗口外处理 |
| `maxBytes` 门禁被活跃 iterator 与异常兜底静默跳过 | 已于 2026-12-12 复现；窄回归和正式慢盘补证分列，不以单测通过替代 SC-03–05 |
| Worker／lazy purge 绕过统一 retention 的淘汰日志 | 按全部真实调用口核查，回链 REQ-0219 D12／REQ-0220 D9；本 Plan 不另定义保留或日志语义 |

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v1.2 本版执行关口 | 2026-12-12 | 细化 C0–C4、`CSCP-BYTES`／`CSCP-EVICT` 与 `G-043-CSCP-C`；明确 Phase C 相关主套件前置，Phase A 仅复核留痕；不改阶段、SC、历史 UAT 或运行授权。 |
| v1.2 | 2026-12-12 | v0.43.0 配套跟踪；补记 S5 证据缺口、`maxBytes` 已复现缺陷与真实清理路径披露风险；修正测试台旧 NOT RUN 指针，不新增 UAT 判定。 |
| v1.0 | 2026-11-30 | 随 Spec v1.0 终稿确权同步立项（Phase A/B/C 独立验收门）；开发授权已获得；实现进行中。 |
| v1.1 | 2026-11-30 | Phase A/B/C 全部落地。Phase A：`policy-snapshot.ts`（指纹＋原子写＋fail-closed 校验）、`policy-warmup.ts`（单飞懒编译＋前 20% 活跃预热）、`acl.ts` 快照水合与 pending Agent 门禁。Phase B：`catalog-cache.ts`（L1 共享富化 + L2 有界 LRU 权限视图）、`mcp-proxy.ts` `lucy_catalog` 接入缓存。Phase C：`evidence.ts` 分片清理（chunk 间让出事件循环＋保护语义零回退）、诊断指标。新增 42 用例全绿；tsc 0 错误。 |
