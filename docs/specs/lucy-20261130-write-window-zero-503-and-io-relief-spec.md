# 大目录配置写期间 WebUI 零 503 与目录 I/O 降噪 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | 大目录配置写期间 WebUI 零 503 与目录 I/O 降噪 Spec |
| 文档类型 / 版本 | Spec（功能合同）／**v1.0**（终稿已确权） |
| 日期 / 目标版本 | 2026-11-30／`—`（可调；建议排入最近发版列车） |
| 功能编号 / 优先级 | **REQ-0132**／**P0**。续 [REQ-0117](../backlog/entries/REQ-0117-create-2000-table-roles-webui-503.md) 与 [P1-75](lucy-20261123-interactive-read-resilience-spec.md) 遗留的 B 类 `write_pending` 503 与目录 I/O 缺口。**本条是对 P1-75 附录 A 的合同修订提案**，不是「修漏网实现 bug」 |
| 台账号 | 无。挂常青需求池 `REQ-0132` |
| 阶段 | S5.func |
| 状态 | S5.func｜**v1.0；功能合同已收口**（2026-11-30）。UAT-WWZ 首轮 **PASS WITH FINDINGS**（[跑次](../qa/uat/suites/write-window-zero-503/runs/2026-11-30-kscc-wwz-first.md)；[收口](../reviews/2026-11-30-req0132-s5-closure-record.md)）。委托人 2026-11-30 接受 pending 头语义等价（F-1）。WWZ-02/06 NOT RUN。≠ 可上线 |
| 需求来源 | 委托人 2026-11-30：3,000+ 表 / 200 张 RLS 表高频配置变更评估，及 `docs/lessons/2026-11-26-large-catalog-role-write-blocks-display-reads.md` 已复现的写期间并发读 503 事故 |
| 实施主体 | `webui/server/display-snapshot.ts`、`webui/server/display-http.ts`、`webui/server/proxy/row-policy-catalog.ts`、`webui/server/proxy/row-policy.ts`、前端只读陈旧态轻提示（不改导航 IA）；不改 KTX 源码 |
| 配对计划 | [`docs/plans/lucy-20261130-write-window-zero-503-and-io-relief-plan.md`](../plans/lucy-20261130-write-window-zero-503-and-io-relief-plan.md) |
| 测试台 | [`UAT-SUITE-WRITE-WINDOW-ZERO-503`](../qa/uat/suites/write-window-zero-503/suite.md)（**v0.3** 已登记，对齐 Spec v0.3；faces＝api/webui/mcp；NOT RUN；缺 `target-3m`＝BLOCKED） |

### Changelog

| 版本 | 变更 |
|---|---|
| v0.1-draft | 2026-11-30 初稿：定义 B 类 `write_pending` Stale-While-Revalidate、事件驱动增量快照与 `catalogEpoch` 内存失效机制；未获开发授权。 |
| v0.2-draft | 2026-11-30 评审优化：显式登记对 P1-75 附录 A 的合同修订；钉死「展示 SWR ≠ 运行时鉴权陈旧」；增量快照对账／全量回退；SC 诚实排除 `PUBLISH_COORDINATOR_BUSY`；新增 `catalogEpoch` 递增事件表（与 REQ-0133 共用）；新增 §6 评审闭合项。仍为 S1；未获开发授权。 |
| v0.3-draft | 2026-11-30 交叉审阅修订：复用 P1-75 v1.4 X3 已冻结 `X-Lucy-Display-State: stale` + `X-Lucy-Display-Reason: write_pending` 响应头协议（不改 JSON body）；补齐 `D_max=180s` 持续降级上限与 P1-81 假活联动；§2.0 显式排除 `dryRun`／权限预览／在途撤权／编辑页写前首读并对齐同身份隔离；§2.4 将 `catalogEpoch` 与 `permissionGeneration` 正交拆分避免改权限误杀目录缓存；修正测试台元数据矛盾。仍为 S1；未获开发授权。 |
| v1.0 | 2026-11-30 **终稿确权（S2→S3）**：委托人明示「授权」＝本条终稿确权＋开发授权同批获得；同批立配对 Plan 并在 P1-75 附录 A 留修订指针。实现进行中；≠ 功能合同收口；≠ UAT PASS；≠ 可上线。 |

## 闭口层级

- 层级：功能合同
- 本条承诺：在 3,000+ 启用表与 200 张 RLS 表规模下，管理员执行 Role/Agent/语义配置写入期间，**走展示快照只读路径**的 WebUI 并发读请求不再因 `write_pending` 超时返回 503 `DISPLAY_SNAPSHOT_BUSY`；后台展示快照不再每 1s/30s 全目录扫描哈希，RLS 策略目录编译不再对 `_schema/*.yaml` 产生串行 `stat()` 风暴。
- 本条出口：SC-01–SC-06（§5），须在 `2C/2Gi` 门禁档下通过并发读写压测与 `stability-sentinel --mode=gate`。
- 不在本条出口：将 `publish-coordinator` 单一全局锁拆分为 4 域锁（归 `REQ-0134`）；重叠写触发的 `PUBLISH_COORDINATOR_BUSY`；冷编译快照与 `lucy_catalog` 长尾（归 `REQ-0133`）；WebUI Role 页面 DOM 渲染（归 `REQ-0131`）；修改 KTX。
- 上线关系：本条收口不表示可上线。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:
- 本条不新增一级/二级菜单或业务概念词；HTTP 响应头复用 P1-75 v1.4 已冻结协议族（`X-Lucy-Display-State` + `X-Lucy-Display-Reason: write_pending`），`catalogEpoch`／`permissionGeneration` 均为内部工程字段。
- 用户可见轻提示沿用既有「数据可能不是最新／配置保存中」语族，不新造菜单名。

## 受影响画像

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向补偿 |
|---|---|---|---|---|---|
| P1 问数方 | 后台 1s/30s 全目录扫描与 `_schema` `stat()` 风暴争抢单 Pod IOPS，拖慢在线问数 | 取消高频全目录轮询与串行 `stat()`，释放 PVC IOPS 与事件循环 | ↑ | SC-03／SC-04／SC-05 | — |
| P2 治理方 | 任一管理员保存 2,000+ 表 Role（5–12s）期间，其他页面刷新大面积报 503 | 写期间展示只读请求返回上一版不可变快照 + 轻提示，零 `DISPLAY_SNAPSHOT_BUSY` 中断 | ↑ | SC-01／SC-02／SC-06 | 写期间页面短暂展示上一版快照（带明确「配置更新中」提示，写完自动刷新），**不冒充已生效**；编辑写前读／权限预览／MCP 鉴权仍走实时 fresh（见 §2.0） |
| P3 运维方 | 大目录配置变更期间频繁触发 503 告警与磁盘 I/O 尖峰 | 读写解耦，I/O 平稳，事件循环与探针稳定 | ↑ | SC-01／SC-05 | — |
| P4 管理层 | 概览页在配置写入期偶发 503 | 概览页始终可读，零 `DISPLAY_SNAPSHOT_BUSY` | ↑ | SC-01 | — |

## 第一性原理检查（主路径可用性优先）

| # | 问题 | 回答 |
|---|---|---|
| 1 | 最终用户原主任务是否仍可完成？ | 是。消除写期间展示读 503，直接保护治理方与运维方浏览与只读查询主路径 |
| 2 | 拒绝／门禁是否有同部署逃生？ | 本条将原先硬拒绝（503）改为返回上一版不可变快照 + P1-75 陈旧态头，自身即为读写可用性逃生；仅当进程冷启动尚无任何已提交快照时按既有 `pending` 语义处理 |
| 3 | 验收是否同时覆盖约束与合法成交？ | 是。既验证写期间并发读零 `DISPLAY_SNAPSHOT_BUSY` 且数据诚实标注陈旧态，也验证写提交完成后读请求立即收敛到新快照；并验证豁免路径与 MCP 鉴权不被展示 SWR 带偏 |
| 4 | 是否避免宿主缺席写成 BLOCKED 冒充收口？ | 是。本条核心为服务端读写并发与 I/O 压测，全部在真实 Docker `2C/2Gi` 隔离栈执行 |

## 0. 与 P1-75 的合同关系（必读）

| 项 | 口径 |
|---|---|
| 历史合同 | [P1-75 附录 A](lucy-20261123-interactive-read-resilience-spec.md#附录-a-503-原因登记表) 将 `DISPLAY_SNAPSHOT_BUSY`／`write_pending` 登记为 **B 类**（可重试 503；暂定上限 180s；1.5s 恢复预算）。REQ-0117 在该合同下补了写窗恢复 UX，**未**承诺消除该 503 |
| 本条变更 | 对走**展示快照只读路径**的请求：`write_pending` 期间改为 **HTTP 200 + 上一版已提交快照 + P1-75 `X-Lucy-Display-State: stale` / `X-Lucy-Display-Reason: write_pending`**（原 JSON 体不变），不再因该原因返回 503，并继续受 `D_max=180s` 与 P1-81 假活联动约束 |
| 修订义务 | 本条升 S2／终稿确权时，须在同批留下对 P1-75 附录 A 该行的**修订指针**（类／处置列改为「展示只读：200 stale（D_max 180s）；无已提交快照：200 pending」）；未改附录前不得宣称与 P1-75 503 taxonomy 已对齐 |
| 非本条范围 | `PUBLISH_COORDINATOR_BUSY` 仍按附录 A **D 类**；本条 SC **不得**要求「一切 503 = 0」 |

## 1. 已核实根因与问题定义

| # | 源码定位 | 已核实机制 | 3,000 表 / 200 RLS 下影响 |
|---|---|---|---|
| G1 | `webui/server/display-snapshot.ts:81, 901, 1307, 1333` | `DISPLAY_RECOVERY_WAIT_BUDGET_MS = 1500`；B 类 `write_pending` 仍是唯一会在 A 路径返回可重试 503 `DISPLAY_SNAPSHOT_BUSY` 的原因 | 2,000–3,000 表下 `access.yaml` 写入耗时 5–12s，远超 1.5s，写锁期间全站展示读必然 503 |
| G2 | `webui/server/display-snapshot.ts:93-94` | `METADATA_INTERVAL_MS = 1000` 每秒 `walkSemanticLayer` 遍历 `stat()`；`FULL_DIGEST_INTERVAL_MS = 30_000` 每 30s 全量读取并 SHA-256 哈希全部语义文件、`ktx.yaml`、`access.yaml` | 3,000+ 表下后台持续消耗磁盘 IOPS 与 CPU，叠加慢盘极易拉高事件循环 lag |
| G3 | `webui/server/proxy/row-policy-catalog.ts:784-797` & `row-policy.ts:272-322` | `catalogFileSignature` 每次进入 `cachedCatalogEntry` 均 `readdir` + 串行 `stat()` 全部 `_schema/*.yaml`；`compileScopedRowGrant` 串行循环加载多表字段目录 | 12+ 连接 / 40+ Schema / 200 Role / 200 RLS 表下，每次策略编译触发数万次串行 `stat()` |

## 2. 功能合同与技术方案

### 2.0 展示 SWR、编辑写前读与运行时鉴权边界（冻结）

| 平面 | 写窗行为 | 禁止 |
|---|---|---|
| **展示快照只读页**（WebUI 概览／名册列表／Role 列表／连接概览等依赖 `display-snapshot` 的只读浏览） | 满足同身份范围（`principalScope` + 权限版本，不跨身份）且响应前复核未发生针对本请求身份的在途撤权时，返回 `lastCommittedSnapshot` + P1-75 降级头 + 非阻断轻提示；写提交后静默刷新到新 `snapshotEpoch` | 把陈旧展示冒充「已保存生效」；省略陈旧态头／提示；跨身份串视图 |
| **写前详情与判定读（豁免 SWR，必走 fresh）**（Role/Agent 编辑页写前详情首读、`dryRun`、权限预览、撤权后读取） | **不**使用 `stale-write-pending` 旧快照，走 fresh 核验或既有受控等待（在 `REQ-0134` ETag 乐观锁落地前防止管理员基于旧快照覆盖保存） | 用旧快照喂给编辑表单导致静默丢写；用旧快照做权限预览或 `dryRun` |
| **运行时鉴权／MCP 数据面**（策略运行时、`lucy_query`／`lucy_explain_query`／ACL 判定） | **不**复用展示 SWR 快照；继续按现有写屏障／重载合同使用**实时**（或写提交后已切换的）策略运行时 | 因展示页仍显示旧 Role 而放行已撤销的 MCP 查询；或因展示页未刷新而拒绝已生效授权却不披露原因 |

验收：SC-06 必须同时覆盖「展示读陈旧可标」「豁免路径不吃旧快照」与「MCP 鉴权不被展示层带偏」。

### 2.1 `display-snapshot.ts` B 类 `write_pending` 改 Stale-While-Revalidate

1. 维护一份**已提交的不可变展示快照（`lastCommittedSnapshot`）**及其发布纪元号（`snapshotEpoch`）。
2. 当展示快照只读请求到达且检测到 `write_pending`：
   - 若存在同身份范围的有效 `lastCommittedSnapshot` 且响应前权限复核通过：不再等待 1,500ms 后返回 503，而是**立即返回 HTTP 200** + **原响应体不变**，复用 P1-75 v1.4 X3 已冻结响应头协议：`X-Lucy-Display-State: stale`、`X-Lucy-Display-Reason: write_pending`、`X-Lucy-Display-Age-Ms`、`X-Lucy-Display-Generation` 与 `Server-Timing: degraded;desc=stale`（**不**另造 `X-Lucy-Snapshot-State` 头，**不**侵入式改写 JSON body 结构）。前端沿用 P1-75 X5 既有轻提示条告知「配置保存中，当前展示上一版视图」，待写提交后自动静默刷新。
   - 若为首次冷启动且尚无任何已提交快照：沿用 P1-75 既有 `200 pending` 降级语义，仍不返回 503。
3. **持续降级上限与 P1-81 假活联动（冻结）**：`write_pending` 降级态同样受 P1-75 §2.5.1 **`D_max = 180s`** 约束且**不视作健康证据**；若写锁异常挂死导致 `stale`（`write_pending`）连续超过 180s，须按 P1-75 §2.5.1 边界 5 附加 `X-Lucy-Display-Prolonged: 1`、升级页面提示为「长时间未更新」、记为持续降级失败并上报 P1-81 假活观测面（不得让写锁死锁逃逸自愈检测）。
4. 写操作提交完成后原子切换 `lastCommittedSnapshot` 并递增 `snapshotEpoch`，确保后续读请求立即拿到最新版本。
5. **实现方说明（2026-12-09，[统一架构合同](../roadmap/lucy-20261209-governance-plane-unified-architecture.md) §7.2 F-09）：** Agent、角色、令牌三页的展示读由 REQ-0172 治理读模型按本协议实现（统一架构合同 §2.4 规则 1）。本节协议与 §5 验收不变。

### 2.2 展示快照改为事件驱动增量更新

1. 取消 1s 全目录 `runMetadataPass` 与 30s 全量文件 SHA-256 `runFullDigestPass` 的高频轮询。
2. 改为由 `publish-coordinator` 写提交钩子触发脏路径增量摘要更新（仅重新哈希本次变更的文件/配置）；保留低频兜底对账（默认每 **10 分钟**一次或手工触发，且采用可让出事件循环的分片扫描，防止外部手工改盘漏检）。
3. **增量正确性门禁（冻结）**：
   - 每次增量构建后必须能对照「脏路径集合 ⊆ 本轮变更集合」；若对账失败、摘要不闭合或发现未知脏路径 → **fail-closed 回退一次全量重建**，不得继续提供半新半旧快照。
   - SC-02 之外，升 S2 Plan 须含「故意漏改一文件 → 对账失败 → 全量回退」故障注入用例。

### 2.3 RLS 目录编译消除 `_schema` 串行 `stat()` 风暴

1. 引入进程内单调递增的 `catalogEpoch`（纯目录代次，见 §2.4）；支持低频目录 `mtime` 校验兜底外部改动。
2. `row-policy-catalog.ts` 的 `cachedCatalogEntry` 命中同 `catalogEpoch` 时直接返回内存缓存，跳过 `readdir` + 逐文件串行 `stat()`；因 `access.yaml` 变更仅递增 `permissionGeneration` 而**不**递增 `catalogEpoch`，高频改 Role 不会误杀 `_schema/*.yaml` 字段目录缓存。
3. `compileScopedRowGrant` 对多表字段目录加载改为有界并发（默认 `concurrency = 8`，升 S2 在 `2C/2Gi` 实测可下调），并复用同批次已加载的 source 字段目录，避免重复解析。

### 2.4 双纪元递增事件表：`catalogEpoch` × `permissionGeneration`（与 REQ-0133 共用）

> 本表为本仓库目录代次（`catalogEpoch`）与权限代次（`permissionGeneration`）的唯一正交合同面。REQ-0133 的策略快照指纹与 `lucy_catalog` L1/L2 缓存键必须引用同一语义；禁止把权限写提交混入 `catalogEpoch` 导致目录缓存雪崩，也禁止另起第三套代次。

| 事件 | `catalogEpoch += 1` | `permissionGeneration += 1` | 说明 |
|---|---|---|---|
| 语义层发布／Schema Manifest 变更／启用表变更 | **是** | 否 | `_schema` 字段目录与 L1 表描述富化失效 |
| `access.yaml` 正式写提交（Role／Agent 授权变更） | **否** | **是** | 仅权限视图与策略编译失效，不误杀 `_schema` 与 L1 语义富化缓存 |
| 连接扫描完成或手工「刷新目录」 | **是** | 否 | 外部/运维触发目录刷新 |
| 低频兜底对账发现目录磁盘与内存不一致 | **是** | 否 | 强制目录失效后重载 |
| 低频兜底对账发现权限文件磁盘与内存不一致 | 否 | **是** | 强制权限编译与权限视图失效 |
| 仅展示元数据备注（不改授权／语义文件） | 否 | 否 | 与 P1-75「仅改备注」口径一致；不得误伤缓存 |
| 纯审计／trace 写入 | 否 | 否 | 与目录和权限均无关 |

漏递增的可观察后果：RLS 编译或 `lucy_catalog` 富化可能读到旧字段目录／旧权限视图 → **按权限／目录正确性缺陷计**，不得用「性能优化」开脱。

## 3. 交互与导航 IA 约束

- 不改任何一级/二级菜单或页内 Tab；仅在现有只读页面复用 P1-75 X5 既有轻提示条（Toast/Banner）展示 `stale`（`write_pending`）状态。

## 4. 非目标

- 不拆分 `publish-coordinator` 的 9 类全局写锁（并发写之间仍按 REQ-0117 规则处理，彻底拆分归 `REQ-0134`）。
- 不消除重叠写的 `PUBLISH_COORDINATOR_BUSY`。
- 不修改 KTX 上游源码。

## 5. 验收标准（SC）

| ID | 可打假验收条件 | 验证方式 |
|---|---|---|
| SC-01 | 在 3,200 表 / 200 RLS 表夹具、`2C/2Gi` 门禁档下持续执行 Role/Agent 配置保存（模拟 5–12s 写窗口），期间 10 并发 WebUI **展示快照只读**请求的 `DISPLAY_SNAPSHOT_BUSY`（`reason=write_pending`）次数 = **0**，且写窗口内响应保持原 JSON 体不变并正确携带 `X-Lucy-Display-State: stale` + `X-Lucy-Display-Reason: write_pending`。**不**要求 `PUBLISH_COORDINATOR_BUSY` = 0 | 隔离 Docker 并发读写压测（ST-01） |
| SC-02 | 写提交完成后的下一次展示读必须返回新 `snapshotEpoch` 的最新数据，不得永久滞留在旧快照；增量对账失败路径必须触发全量回退且最终收敛到正确快照；写锁超 `D_max=180s` 时须标 `X-Lucy-Display-Prolonged: 1` 并上报 P1-81 假活观测面 | 集成测试 + ST-01 断言 + 故障注入 |
| SC-03 | 在空闲与稳态运行 5 分钟内，`display-snapshot` 触发的 `stat()`/`readFile()` 次数较改造前下降 ≥ 95% | 指标埋点 / 改前改后 A/B 对照 |
| SC-04 | 200 Role × 200 RLS 表策略重编译期间，`catalogFileSignature` 命中同 `catalogEpoch` 缓存时 `_schema` 串行 `stat()` 次数 = 0；仅改 `access.yaml` 递增 `permissionGeneration` 不导致 `_schema` 缓存失效；目录事件递增 `catalogEpoch` 后能准确失效重载 | 单测 + 集成基准测试 |
| SC-05 | 压测全程 `scripts/uat/stability-sentinel.mjs --mode=gate` 全绿（readyz 探针 100% 返回 200，无连续 3 轮 `eventLoop.p99Ms > 250ms`，无单次 `maxMs > 1000ms`） | `2C/2Gi` Docker 哨兵门禁 |
| SC-06 | 写窗内：展示只读页可返回陈旧快照并带 P1-75 降级头；`dryRun`／权限预览／编辑页写前首读／在途撤权不走 SWR 旧快照；同窗合法 MCP 查询鉴权结果与**写提交后实时策略**一致（已撤销授权不得因展示仍显示旧 Role 而被放行）。展示层与鉴权层分歧时必须可观测，不得静默 | Docker 同窗展示读 + 豁免读 + 纯 MCP 对照 |

## 6. 评审闭合项（v0.3）

| ID | 裁定 |
|---|---|
| OQ-1 合同性质 | **确认**本条修订 P1-75 附录 A `write_pending` 行；终稿同批留修订指针 |
| OQ-2 陈旧与豁免边界 | **冻结** §2.0：展示 SWR ≠ 运行时鉴权陈旧，且排除 `dryRun`／权限预览／编辑页写前首读／在途撤权 |
| OQ-3 增量快照 | **冻结**对账失败 → 全量回退；禁止半新半旧 |
| OQ-4 503 口径 | SC 只消灭 `DISPLAY_SNAPSHOT_BUSY`／`write_pending`；`PUBLISH_COORDINATOR_BUSY` 外挂 0134 |
| OQ-5 双纪元正交 | **冻结** §2.4：`catalogEpoch`（目录）与 `permissionGeneration`（权限）正交拆分，与 0133 共用 |
| OQ-6 响应头协议 | **冻结**复用 P1-75 v1.4 X3 `X-Lucy-Display-State: stale` + `X-Lucy-Display-Reason: write_pending`，不改 JSON body |
| OQ-7 D_max 假活联动 | **冻结** `write_pending` 降级态受 `D_max=180s` 约束，超限上报 P1-81，不视作健康证据 |

## 核心流程（伪代码）

```text
on readDisplaySnapshot(req):
  if isExemptFromSwr(req):                             # dryRun / preview / edit-preflight / revoked
    return readFreshOrWait(req)
  if writeLockActive && hasSameIdentitySnapshot(req, lastCommittedSnapshot):
    recheckNotRevoked(req)
    headers = { "X-Lucy-Display-State": "stale", "X-Lucy-Display-Reason": "write_pending", ... }
    if writePendingDurationMs > D_MAX_180S:
      headers["X-Lucy-Display-Prolonged"] = "1"
      reportPersistentDegradeToP181()
    return 200(lastCommittedSnapshot.body, headers)    # original JSON body unchanged
  if lastCommittedSnapshot == null:
    return 200(pendingState)
  return 200(lastCommittedSnapshot.body, header="X-Lucy-Display-State: fresh")

on publishCommit(changedPaths):
  bumpCatalogEpochIfCatalogChanged(changedPaths)       # §2.4 (semantic/schema/scan only)
  bumpPermissionGenerationIfAccessChanged(changedPaths)# §2.4 (access.yaml only)
  nextSnapshot = buildIncrementalSnapshot(lastCommittedSnapshot, changedPaths)
  if not reconcile(nextSnapshot, changedPaths):
    nextSnapshot = rebuildFullSnapshot()               # fail-closed
  lastCommittedSnapshot = nextSnapshot                 # atomic swap
  snapshotEpoch += 1

on loadCachedRowPolicyCatalog(connId, sourceName):
  entry = cache.get(key(connId, sourceName))
  if entry && entry.epoch == catalogEpoch:
    return entry.catalog                               # 0 stat() syscalls; immune to access.yaml edits
  return reloadAndCacheWithBoundedConcurrency(connId, sourceName, catalogEpoch)
```
