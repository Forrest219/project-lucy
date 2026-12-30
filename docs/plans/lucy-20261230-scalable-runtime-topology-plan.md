# 可扩展运行时拓扑与进程角色架构实施 Plan

| 字段 | 内容 |
|---|---|
| 文档类型 | 架构底座实施 Plan |
| 版本 / 日期 | v0.1-draft / 2026-12-30 |
| 需求 | [REQ-0367](../backlog/entries/REQ-0367-scalable-runtime-topology-architecture.md) · P0（架构总纲底座，跨版本演进，不入既有核心分母） |
| 状态 | S1｜v0.1-draft 套件起草完成，待 S2 独立终审与确权；未获运行代码开发授权 |
| 授权边界 | 仅文档起草；未获 S2 终稿确权与 S3 开发授权，禁止改运行代码、部署配置、导航或执行 UAT |
| 台账号 | [UAT-SUITE-REQ0367-SCALABLE-RUNTIME-TOPOLOGY](../qa/uat/suites/req0367-scalable-runtime-topology/suite.md)（NOT RUN） |
| 适用域 | 产品取舍、架构 |
| 对齐依据 | [配对 Spec](../specs/lucy-20261230-scalable-runtime-topology-spec.md) · [架构总纲](../design/design-2026-12-30-scalable-runtime-topology-architecture-spec.md) |
| 架构对齐 | AR-01 · AR-02 · AR-03 · AR-04 · AR-05 · AR-06 · AUTH-05 · AUTH-06 · AUTH-08 · AUTH-10 · 治理面 §2 · 治理面 §4 · MCP §1.3 · ADJ-005 · ADJ-015 · ADJ-016 · ADJ-017 · ADJ-018 |
| 验收 | SC-01–SC-14 正反用例、单测/契约测试与隔离 Docker Compose（T1 + T2/T3）实栈 UAT；见 [UAT 套件](../qa/uat/suites/req0367-scalable-runtime-topology/suite.md)（NOT RUN） |
| 技术范围 | Node.js / TypeScript 服务端角色启动与存储适配器、SQLite WAL / PostgreSQL `SKIP LOCKED`、LocalFS / S3(MinIO) 产物存储、Docker Compose 多角色拓扑；无 WebUI 路由或导航变更 |

## 1. 目标

按 Wave 0–Wave 3 四波渐进落地[配对 Spec](../specs/lucy-20261230-scalable-runtime-topology-spec.md)，在不抬高中小企业 T1 单机（`2C/4Gi` + SQLite + 本地卷）起步门槛的前提下，为 Lucy 建立按进程角色横向扩展的轻量集群能力，承接 `REQ-0198`（Data API）、`REQ-0304`（加工空间与看板托管）、`REQ-0318`（异步导出）与 Moz 治数调度飞轮。产品取舍继承自[配对 Spec](../specs/lucy-20261230-scalable-runtime-topology-spec.md)。

## 2. 开工前置

- [ ] **S2 终稿确权**：完成本 Spec／Plan／UAT 套件及总纲 `v0.2-draft` 的独立终审并确权；
- [ ] **S3 开发授权**：获委托人按波次（Wave 0 起步）明示授予开发授权；
- [ ] **基线复核**：开工前在独立 worktree 基于最新 `origin/main` 核对现有 split runtime（`REQ-0171`）、热重载自愈（`REQ-0319`）与 `obs_status_get`（`REQ-0252`）源码现状；
- [ ] **夹具准备**：默认使用隔离 Docker Compose `lean` 夹具（T2/T3 补加隔离 PostgreSQL + MinIO + Nginx 粘性路由容器），会话结束必须 `down`。

## 3. 分波次实施步骤与 PR 拆分

每波可独立合入、独立验收；未启用集群配置时，默认 T1 单机路径零变化。

| 波次 / PR | 前置 | 任务内容 | 对应 SC | 验证出口 |
|---|---|---|---|---|
| **Wave 0 / PR-1**<br>角色引导与接口抽离 | 无 | 实现 `LUCY_NODE_ROLE` 解析与 fail-fast 启动校验；定义 `StateStore`、`ArtifactStore`、`TaskLease` TypeScript 接口及默认 T1 实现（`SqliteStateStore`、`LocalFsArtifactStore`）；禁止新模块跨角色共享进程内存。 | SC-01、SC-02、SC-03 | 单测 + 契约测试全绿；T1 `2C/4Gi` demo 纯 MCP 与管理面零回归。 |
| **Wave 1 / PR-2**<br>进程角色拆分与隔离 | PR-1 | 基于现有 split runtime 演进，支持按 `control` / `query` / `worker` 启动独立容器进程；实现进程内/跨进程 `PolicyBundle@gen` 只读加载与 `sha256` 校验；补齐 T1 单机内轻 `worker` 受治理面 §4 准入配额约束。 | SC-04、SC-05、SC-06 | 隔离 Docker Compose 三角色容器实跑：`worker` CPU/内存打满时 `query` 零 503；T1 吊销不被重任务饿死。 |
| **Wave 2 / PR-3**<br>PG StateStore 与 S3 ArtifactStore | PR-2 | 实现 `PostgresStateStore`（含 `runtime_nodes` 心跳、`revocation_seq`、`background_tasks` `SKIP LOCKED` 租约、义务审计直写）与 `S3ArtifactStore`（兼容 MinIO + 本地 LRU 缓存）；实现 `PolicyBundle@gen` 热拉取切换。 | SC-07、SC-10、SC-11 | 真实 PG + MinIO 集成测试：多 `query` 热切换零重启；审计不可用 fail-closed；多 `worker` 租约不重跑、宕机接管、撤权即停。 |
| **Wave 2 / PR-4**<br>集群撤权屏障与跨节点 `runtimeAck` | PR-3 | 实现普通发布与安全撤权分轨（`ADJ-016`）：安全撤权写 `revocation_seq` + 广播保护确认（3 s 超时）+ 节点侧心跳超时 `fail-closed` 保险丝；实现 T2/T3 跨节点 `runtimeAck` 聚合语义（`ADJ-017`）。 | SC-08、SC-09 | 多 `query` 节点撤权对抗测试：确认后全节点 100% 拒绝旧凭据；断网隔离节点自动 `fail-closed`；三回执语义与单活 `previewId` 100% 通过。 |
| **Wave 2 / PR-5**<br>MCP 粘性路由与集群观测 | PR-3 | 提供 T2/T3 `gateway` 粘性路由（`Mcp-Session-Id`）参考配置并串联 `REQ-0319` 故障重建（`ADJ-018`）；在 `obs_status_get` 扩展脱敏 `topology` 视图（`I-TOPO-10`）；补齐运维 Runbook。 | SC-12、SC-13 | 双 `query` 节点击杀故障切换纯 MCP 连续成交；`obs_status_get` 脱敏与越权拒绝实测通过。 |
| **Wave 3 / PR-6**<br>飞轮扩展挂接与回归 | PR-4、PR-5 | 对接 `REQ-0198`（Data API 独立并发舱壁）与 `REQ-0304`（Workspace 可选挂载）的故障单向隔离验收，收口全套 SC-01–SC-14 并回填三台账。 | SC-14、全量回归 | 扩展停机/过载下核心 `query` 纯 MCP 可用；MIP linked 性能对照落盘。 |

## 4. 验收

- **Day-0 基线**：先在 T1 默认 `role=all`（`2C/4Gi`、零外部 PG/S3）记录纯 MCP 问数与管理面三页基线（`RT-R0`、`RT-01`）。
- **分波次验收**：以 [UAT 套件](../qa/uat/suites/req0367-scalable-runtime-topology/suite.md) 与 [用例清单](../qa/uat/suites/req0367-scalable-runtime-topology/cases.md) 为准，逐波覆盖 Wave 0（`RT-01`–`RT-03`）、Wave 1（`RT-04`–`RT-06`）、Wave 2（`RT-07`–`RT-13`）与 Wave 3（`RT-14`），所有拒绝场景必须同时提供合法路径对照。
- **性能与清场**：关联 `UAT-MIP` 对比 `worker` 满载干扰下的在线问数 RTT 与零 503；每次跑次结束执行 `docker compose ... down`，不留残留容器。

## 浏览器验证

不适用：不改变用户可见 WebUI 表面（与配对 Spec「交互合同豁免」一致，无新增或变更页面、路由、导航及前端组件）。

## 5. 完成定义

SC-01–SC-14 对应波次均具备可复核单测、契约测试与隔离 Docker Compose 实栈 UAT 证据；T1 单机零退化，集群态撤权即时屏障（`ADJ-016`）、三回执分离（`ADJ-017`）与 MCP 粘性自愈（`ADJ-018`）全部通过；三台账（常青需求池、Spec 头部、UAT INDEX 与 e2e-ledger）同步更新。功能合同收口 ≠ 可上线。

## 6. 风险与回退

| 风险 | 缓解与回退策略 |
|---|---|
| 集群态撤权延迟导致短暂越权 | 严格执行 `ADJ-016`：安全撤权同步等待节点 ACK + 节点心跳超时 `fail-closed` 保险丝；异常时阻断释放而非放行。 |
| 外部 PG / S3 故障导致单机客户受牵连 | `TOPO-07` 硬隔离：T1 `role=all` 代码路径完全走本地 SQLite + LocalFS，零外部网络调用，可一键回退单机模式。 |
| `query` 多节点下 MCP 会话抖动 | 首期通过 `gateway` `Mcp-Session-Id` 粘性路由把稳主路径，单点故障由 `REQ-0319` 自动重建；T3 进阶再外置轻量会话元数据。 |
| 跨波次改动面过大阻塞发版列车 | 严格按 Wave 0 → Wave 3 独立 PR 推进，Wave 0 仅做接口抽离与边界止血，零风险先行合入。 |

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms: 同[配对 Spec](../specs/lucy-20261230-scalable-runtime-topology-spec.md)，无面向最终用户的 WebUI 新术语或导航变更。
