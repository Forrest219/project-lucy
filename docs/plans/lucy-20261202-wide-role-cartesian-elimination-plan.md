# 宽角色权限编译架构升级实施计划（REQ-0172 v2.0）

| 元数据 | 内容 |
|---|---|
| 文档名称 | 宽角色权限编译架构升级实施计划（REQ-0172 v2.0） |
| 文档类型 | Plan |
| 版本 | v2.0.3 |
| 架构对齐 | AUTH-02 · AUTH-03 · AUTH-06 · AUTH-08 · 治理面 §2 · 治理面 §3 · 治理面 §5 · AR-01 · AR-05 |
| 撰写日期 | 2026-12-02（v1.0）；2026-12-09（v2.0） |
| 撰写人 | Gemini（v1.0）；Claude（v2.0） |
| 委托人 | xingchen |
| 基于材料 | 配对 [Spec](../specs/lucy-20261202-wide-role-cartesian-elimination-spec.md) v2.0.3；[统一架构合同](../roadmap/lucy-20261209-governance-plane-unified-architecture.md) v1.1；[产品架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) v1.0；HEAD `60d2b7ae`（行号经 Codex 终审抽查；`acl.ts` 个别 ±4 行偏差以函数名为准）。审阅报告与 Codex 复审结果只作历史来源，不作规范依据 |
| 适用范围 | 原地取代本文件 v1.0（原文见 `60d2b7ae`）；`lucy-20261206-wrc01-agents-patch-rss-remediation-plan.md`、`lucy-20261206-wide-role-write-path-fix-plan.md` 标为被本 Plan 取代；`lucy-20261207-row-policy-fast-confirm-authority-plan.md` 保持独立；按 REQ-0275，后续残余闭环与 W2 实施统一从最新 `origin/main` 建独立 worktree 短分支提 PR，不回并已封存的 `lucy-v0.42`/`lucy-v0.43` |
| 输出位置 | docs/plans/lucy-20261202-wide-role-cartesian-elimination-plan.md |
| 稳定 ID | REQ-0172 |
| 状态 | S4｜v2.0.3 主干规范对齐与残余闭环整理（2026-12-19，看板投影 S4.2 UAT FAIL 返工）：v2 架构正文为现值，旧补丁路线继续挂起；已补齐头部架构对齐与 `origin/main` 主干集成口径（REQ-0275）、完成 v2 交互评审 Q1–Q6 复评、整理 v1 残余项闭环清单并登记 Day-0 前置与核心链路专项 MIP 要求；v2.0.2 已修共同锁计时起点、失效重入及首持久写观测，受保护载体与快确认权威签发／消费仍未实现。最近已登记候选 `dcadf9a` 仅在 `2C/4Gi` 通过 WRC-01／02 与暖预览分项，未覆盖 `2C/2Gi` 历史合同，快确认／MCP 正向行集缺证、连续负载 2 次 RSS 替换待复验，测试台仍 FAIL。本轮仅文档对齐，未做镜像验证或新 UAT，不启动整套 W2。 |
| 授权边界 | 前轮套件维护仅含文档与 CR；2026-12-12 后续「实现落地」授权覆盖本轮确认的计时／锁重入 bug、诊断观测与本地回归，不做镜像验证，不启动整套 W2。任何 W2 里程碑实施前仍须单独开发授权并满足开工前置。M1 的 memo 与 M3 的索引依赖 REQ-0173；IPC 字段及准入由 REQ-0171 交付。 |
| 后续实现授权 | 已完成共同锁起点、活跃且项目绑定的重入 lease、提交参数准备及首持久写 marker 的计时修复；WAL 内部摘要／CAS／收窄分析计入 full，路由段单列。未实现新受保护载体或权威签发／消费，不伪造 managed 证明，保留严格复算合法保存。详 [实现修复记录](../reviews/2026-12-12-three-p0-implementation-fixes-cr.md)。 |
| 验收 | 既有 [Suite](../qa/uat/suites/wide-role-cartesian-elimination/suite.md) 内 WRC、WRC2、GOV3 用例组：v1 保留 SC-01–SC-08、SC2-01–03／05–19；SC2-20 对应 WRC2-20 条件用例。生产者引用、W1b 门控与 W3 联合项分列，以 Spec 闭口出口为准；CR 不替代 UAT。 |
| 跨 REQ 次序 | 按[统一架构合同](../roadmap/lucy-20261209-governance-plane-unified-architecture.md) §10 波次门禁：本条为 W2，前置 W1a；控制面治理路径在 W2 内消费 `committedCatalogIndex()`，不经 REQ-0173 T01；数据面零扫盘（INV-06）属 W1b 所管的 MCP 数据面共享消费路径，须三项缺一不可：`G-172-B2`（接口审查）、`G-171-FENCE`、I-171-CAT（W1c），门禁前数据面保留现状严格路径并把该分项记 BLOCKED。各波前置以统一架构合同 §10 为准 |

## 修订记录

- v2.0.3（2026-12-19）。同步配对 Spec v2.0.3：补登头部「架构对齐」与 REQ-0275 `origin/main` 主干 worktree 短分支集成纪律；增补 v1 残余项闭环清单（执行次序）、Day-0 第一梯队强制前置及核心链路高风险专项 MIP 验收要求。本轮仅文档对齐，未改运行代码、不做镜像验证或新 UAT，不启动 W2。

- v2.0.2（2026-12-12）。按后续实现授权修复已确认的锁与全段计时 bug，并同步 Spec／快确认 Plan／WRC 套件。合同 full 使用真实首写 marker 的 `lockedVerifyMs`，路由段与等待另列；无 marker、重放／拒绝不产生有效 full。完成本地回归与独立 CR；不做镜像验证或 UAT，不启动 W2，前轮「仅文档」范围留作历史。

- v2.0.1（2026-12-12）。套件文档修订与 CR：同步 Spec 头部，细化分项门禁和证据包，消除将合同转正当作开发授权、将 WRC 旧跑次当作 v2 全量通过的歧义。本轮不构建镜像、不执行测程或 UAT。

- v2.0（2026-12-09，F-08）。草案 v2.0-draft.12 转正并原地替换 v1.0：出链按正式路径重定位，不再以 inbox 文件作依据；「浏览器验证」按配对 Spec 并入后的交互合同同步为 6 条路由、E1–E39。v1.0 原文见 `60d2b7ae`。
- v2.0-draft.12（2026-12-09）。按 Codex 复审 r13 修订：验收环境分列 2C/4Gi 与 v1 的 2C/2Gi＋Chrome 1920×1080 两档证据，独立判定（r13 B42）。
- v2.0-draft.11（2026-12-09）。按 Codex 复审 r10 修订：M5 写明 2 s 为已确认提交后的展示发布等待上限（r10 N21）。
- v2.0-draft.10（2026-12-09）。按 Codex 复审 r9 修订：M5 写入响应在本类写窗结束事件后返回，`readModelReady=false` 限定于已确认提交而展示未完成（r9 N19）；完成定义注明 v1 SC-06 计数窗口迁移（r9 B37）。
- v2.0-draft.9（2026-12-09）。按 Codex 复审 r8 修订：M5 只有提交成功返回持久化回执（r8 B14）；M3 Admin 热路径标为控制面、只依赖 W1a，`lucy_explain_query` 单列为数据面 W1b 门禁（r8 B28）；SC2-20 按三态判定，HWS-05 取证用正式 Tier 2 档位（r8 B36）。
- v2.0-draft.8（2026-12-09）。按 Codex 复审 r7 修订：M1 把 `lucy_explain_query` 的切换移到 M3 并归 W1b 门禁，M3 门槛按控制面与数据面分项（r7 B28）；M4 撤回"保存可不经完整预览"的错误表述，改为支持规模内空载零 408 与负载下重试后保存（r7 B30）；M3 冻结来源在读取路径返回 200（r7 B32）；目标与完成定义加条件 SC2-20（r7 B31）。
- v2.0-draft.7（2026-12-09）。按 Codex 复审 r6 修订：M5 写窗改以展示切换点或发布未完成转换结束，`edit-base` 不适用展示发布协议并加冷启或发布失败臂（r6 B14、B25）；M3 与跨 REQ 次序把数据面零扫盘划归 W1b 三项门禁，消费接口按来源给状态、不整体拒绝（r6 B28、B17）；M4 保留 408 后缩小展示范围的入口（r6 B30）；验收摘要与 M5 门槛补 SC2-19（r6 N12）；开工前置加 X-09。
- v2.0-draft.6（2026-12-09）。按 Codex 复审 r5 修订：M5 加 `edit-base` 与前端编辑路径切换（r5 B25，SC2-19）；开工前置加 X-08；M2 回退追溯与 Spec 对齐，回退环境不核 `hash_version`（r5 B9）；完成定义把 v1 SC-04 拆为严格复算分项与受数据门控的快路径计时分项（r5 B26）；M2 的查找与编码改为以 X-01、X-02 冻结版本为准（r5 AX1）。
- v2.0-draft.5（2026-12-09）。按 Codex 复审 r4 修订：M5 改为同步发布，写窗内按 REQ-0132 服务原正文，发布超时后 `pending`（r4 B14）；开工前置加 W2 新增 GET 的 split 可达性与 F-02 登记（r4 B21）；M2 导出核对分调用明细与权限快照两份导出（r4 B9）；完成定义逐项列 v1 SC-01–SC-08 与 SC2-18，并说明 v1 切片让出前置的承接（r4 B10）；W1b 前置补 I-171-CAT（r4 B7）；目标与 M2 的复杂度表述标为设计目标（r4 AX1）。
- v2.0-draft.4（2026-12-09）。按 Codex 复审 r3 修订：开工前置加统一架构合同 §12 X-01–X-04 终审；M2 会话簇补偿补回退追溯与反控（r3 B9）；M4 加草稿翻页每页校验与 SC2-18 切片让出（r3 B10、B15）；校正 `acl.ts:3869-3875` 表述（r3 N3）；联合引用补 GOV3-07b、09b（r3 N6）。
- v2.0-draft.3（2026-12-09）。按 Codex 复审 r2 修订：M2 补哈希 v2 金向量、鉴权逐步复刻与会话簇补偿（r2 B3、B9、B11）；M4 加预览缓存与 `previewId` 翻页，翻页零编译（r2 B12）；M5 加受影响主体 `dirty` 标记与读模型回滚联动（r2 B4、B5）；M3 的 IPC 字段前置改为 W1c（r2 B7）；校正 `acl.ts` 锚点（r2 N3）。
- v2.0-draft.2（2026-12-09）。按 Codex 终审修订：IPC 字段改由 REQ-0171 交付（B2）；整份文档处理次数、冷启动、目录故障注入的门槛移交 REQ-0173（B2）；M5 补读模型换代与写后读（B4）；M6 与 Spec 口径统一为"独立出口按现行策略判定，联合跑次单列"（B7）；完成定义区分合同出口、联合跑次与候选取证（B9）。
- v2.0-draft（2026-12-09）。首版。

## 目标

让宽角色权限的编译、预览、保存与鉴权，在不改变权限语义的前提下满足 SC2 的实测门槛（设计目标为内存与耗时只随 |T|、|S|、|P| 线性增长，上界在统一架构合同 §12 X-03 冻结）；Agent、角色、令牌三页的 GET 只读治理读模型；在 target-3m 与 target-10k 下过 SC2-01–SC2-19（SC2-20 为数据门控的条件 SC），且 v1 原文保留的 SC-01–SC-08 不回归。

## 开工前置

1. Spec v2.0 终稿确权（Codex CLI 终审，或委托人明示）及开发授权；统一架构合同 §12 设计附录 X-01–X-04、X-08、X-09 已冻结并经 Codex 终审通过。
   - W2 新增 GET（来源明细、成员、选择器、草稿翻页、`edit-base`）在 split 剖面的可达性随本 Plan 一并交付；`CatalogIndexUnavailable` 与重型读 408 的登记（D5-F 的 F-02）在合入前完成（统一架构合同 §10）。
2. W1a（REQ-0173 可独立构建部分：整份文档去重、编译后 manifest、`committedCatalogIndex()` 与严格重验接口）已交付并通过其独立验收，须附对应提交、接口版本与跑次。M2 的纯 IR／哈希单测可先设计；W2 控制面集成与独立出口仍依赖 W1a，不以里程碑拆分绕过统一架构合同 §10。
3. 新夹具 F-02（20 组策略）、F-03（多角色并集）、F-05（500 Agent）的种子脚本在 M0 中落地，且只造 `uat_` 前缀的数据。
4. 将来获准运行验收时按 fixtures 先 check、复用现有规模 named volume，缺数据才补齐最低充分档；本轮不构建或重建镜像、不启动容器。将来使用显式项目名 Compose，结束 down 保留卷。

## 里程碑

### 本轮修复与将来执行门禁

前轮（v2.0.2）交付一致的验收合同、独立 CR 及锁／计时修复与本地回归。`timingsMs.lockedVerifyMs` 从共同围栏取得、语义写 gate 前起算，到真实首持久写 marker 前封存，包含提交服务的摘要／CAS／收窄分析；路由预提交段为 `lockedRouteVerifyMs`，等待与总持锁段为 `publishWaitMs`／`lockedTotalMs`。兼容载体在恢复点临时文件首写前标记，WAL 在 fresh claim 的 INSERT 前标记；marker 仅观察、项目及 active 隔离，重放／拒绝不生成。权威签发／消费与受保护载体仍未实现，严格复算合法路径保留。

**v1 残余项闭环清单（按新主干规范排序，全部基于最新 `origin/main` 独立 worktree 短分支）：**
1. **Day-0 第一梯队（强制前置，5–10 分钟）**：每次修复打进可跑镜像后立刻执行；在 `target-3m` 复用卷上复现宽角色预览／保存案发现场，并在干净写窗内完成至少一笔加表或加 MCP 工具确认保存，确认未触发运行时被杀或异常替换。Day-0 未绿前禁止开启 `WRC2-05`/`06` 长周期压测。
2. **连续负载 2 次 `rss-replace` 同编排对照归因**：复现 Gate A 后暖预览密集批次接严格保存的组合负载（原跑次峰值 653.23 MiB／646.37 MiB 超 640 MiB 线），在相同脚本、到达节奏、夹具与限额下做基线／候选对照定位并闭环，不得抹去历史失败。
3. **`2C/2Gi` 历史合同补测与 v1 保留项清零**：在 `target-3m` **`2C/2Gi`**＋前台 Chrome 1920×1080 独立补跑 `WRC-01/02/04/05/06` 及 `WRC-03` 严格复算完整矩阵（四入口／向导／409／RACS 重放）；同时实测 v2.0.2 锁内计时字段（缺已激活基线夹具时快路径分项仍记 BLOCKED）。
4. **`WRC-07` 纯 MCP 正向行集解阻**：补齐已激活定义与执行代次证明及预定义 `row_count` 夹具，跑通受限行正向成交（禁止用拒绝负控替代）。
5. **核心链路专项 MIP 验收（2026-12-15 规则）**：本条修改权限编译与鉴权热路径，属高风险档不可豁免；收口前须执行受影响场景的 [UAT-SUITE-MCP-INQUIRY-PERF](../qa/uat/suites/mcp-inquiry-performance/suite.md) 专项回归。
6. **W2 独立出口前置**：交互评审 Q1–Q6 已在 Spec v2.0.3 复评通过；启动 M0–M5 前仍须满足 W1a 交付、统一架构合同 §12 附录（X-01–X-04/X-08/X-09）冻结及委托人 W2 独立开发授权。

将来执行时先按 Suite 的阻塞分类表逐项核实产品权威接线、已激活发布基线、完整观测、MCP 正向数据夹具、连续混压同编排对照，并使用显式项目名 `docker compose -f ... -p <name>`，会话结束执行 `down`（保留 named volume）。每项记缺口归属、提交／证据和运行授权；产品缺陷为 FAIL、外部测试前置缺失为 BLOCKED、尚未执行为 NOT RUN，不以本地测试、补文档或旧分项通过结案。

证据包至少含 `gitSha/gitDirty`、镜像摘要、Compose 项目／限额、夹具哈希和实际发布／WAL 代次、用例及子项分母、原始尝试与排除理由、请求／操作 ID、前台与 API 分列计时、进程树 RSS 和监督器事件；不落原始 Token／凭据。WRC v1 2C/2Gi 与 SC2 2C/4Gi 分档独立，快确认完整锁内段与 HTTP／运行 ACK 分列。

每步写明要改的文件、验证方式和回滚点。`→` 左边是步骤，右边是验证。

### M0 度量基线与等价语料（不改运行行为）

- **改动文件：**
  - 先复用已 check 通过的 target-3m named volume；若缺20组策略变体 `uat_role_wide_3k_rls20`、多角色 `uat_policy_multi_role_*` 或500 Agent，优先以独立小批量专项夹具补齐；确需复用种子入口时才扩展 `scripts/uat/seed-target-3m.mjs`；
  - target-10k 仅用于 SC2-03 与明确10k模型上限／规模翻倍的分项，先 check 并复用底座；不默认修改或执行 `scripts/uat/seed-target-10k.mjs`；
  - `scripts/uat/` 下新增宽角色基准脚本：进程树 RSS 采样口径与监督器相同（`procfs.go:70-84`），500 ms 一次；
  - `webui/server/__tests__/` 新增等价语料夹具。
- **验证：** 在获准候选上跑 WRC2-01–03、05–06 的基线，并写入跑次记录。基线只用来收紧门槛。
- **回滚点：** 不涉及运行代码。

### M1 写路径整份文档重复物化消除

- **前置（REQ-0173 交付，REQ-0173 SC-09）：** WAL 文档渲染与规范摘要按 WAL 修订号做 memo（`access-store/wal-reader.ts:32`、`wal-write-service.ts:167-168,342,373`）；每次写入作用域内"文本 → 摘要"memo（`proxy/access-config-parse-scope.ts`、`access-store/access-roles-agent-concurrent-edit.ts:217`）。本条只验收其在 Agent PATCH 上的效果。
- **补丁债清理** → 回归：`identity.ts:184-191` 的校验语义保留，非法配置仍返回 400；PATCH 整份解析计数 ≤ 2。
  - 删除 `webui/server/admin/agents.ts:1509` 的死解析，改为显式校验调用；
  - `agents.ts:2890` 透传 `reuse`；
  - `agents.ts:2683` 的直接 `yaml.parse` 改走解析作用域；
  - 核查 `agents.ts:903`、`agents.ts:1121`、`webui/server/runtime/split-wal-write-runtime.ts:1208`。
- **`previewAgentPermissionsForAdmin` 在调用方已持有配置时不再 `getAccessConfig({fresh:true})`（`acl.ts:3524`）** → 单测：控制面该调用的 fresh 构建计数为 0。
- **`lucy_explain_query` 改用已提交目录索引（`mcp-proxy.ts:2344`）属 MCP 数据面共享消费（W1b 所管路径），不在 M1 实施：** 移到 M3，与 INV-06 一并在 I-171-CAT、`G-172-B2`、`G-171-FENCE` 三项门禁通过后实施与取证；门禁前保持现状严格路径，该分项记 BLOCKED。
- **审计重建 worker 设 `resourceLimits`（`proxy/audit-rebuild-write.ts:57`）** → 单测：worker 超限退出时上抛错误，不静默。YAML 解析 worker（`yaml-parse-async.ts:70`）归 REQ-0173。
- **门槛：** PATCH 叶阶段正增量之和 ≤ 150 MiB（基线 403／441）。整份文档处理次数由 REQ-0173 判定，本条只引用其结果。
- **回滚点 R1：** 镜像回退。没有持久面改动。

### M2 正交 IR、O(1) 热路径、流式摘要与哈希 v2、审计去重

本里程碑的 IR 布局、复杂度与编码按 Spec §5.1–§5.3 的设计示意施工，开工以统一架构合同 §12 X-01–X-03 的冻结版本为准。

- **新增 `webui/server/proxy/permission-ir.ts`**（`buildPermissionIR`、`lookupCapability`、`projectCapabilities`、`capabilityDigestStreaming`） → 影子等价：`classicMergedCapabilitySourceRefs`（`acl.ts:1342`）与 `dedupeCapabilities` 作为测试预言机；语料加 10 万次随机探针。
- **`resolveEffectivePermissions` 改用 IR（`acl.ts:2671`、`acl.ts:2756-2757`、`acl.ts:3999`）；`capabilities` 改惰性 getter 并计数；`resolvedJson` 改为 `toResolvedJsonV1`（`acl.ts:2837-2851`）** → WRC2-07。
- **`capabilityDenyReason`（`acl.ts:5458`）、`resolveCapabilityForTable`（`acl.ts:5499`）改用 `lookupCapability`，按统一架构合同 §12 X-01 冻结版本（设计示意见 Spec §5.2）复刻键构造、反查回退、拒绝原因全文与授权条目选取次序（IR 增建 `byIndexKey`）；`allowedToolNames`（`acl.ts:4165`）做 memo；G-11 列出的其他线性消费者逐个改造** → WRC2-07、WRC2-11。
  - G-11 的其他消费者：`caliber-binding.ts:438-452`、`mcp-proxy.ts:3451`、`row-policy-views.ts:317-327,563,771-799`、`authorization-summary.ts`、`access-map.ts:2281-2330`。
- **新增 `webui/server/proxy/snapshot-hash-v2.ts`；`makePermissions`（`acl.ts:1080-1102`）改用 v2，编码按统一架构合同 §12 X-02 冻结版本（设计正文见 Spec §5.3）；`verifySnapshotAgentEntry`（`acl.ts:4577-4604`）同步；递增 `POLICY_SNAPSHOT_COMPILER_VERSION`（`policy-snapshot.ts:21`）；金向量夹具由控制面与数据面两个进程分别计算** → WRC2-08。
- **会话簇补偿（Spec §3 P-3）：** `proxy/audit.ts:2649-2672` 的切簇条件与 `:2779` 的查询改为关联 `permission_snapshots.hash_version`；仅哈希版本变化、`policy_version` 与 `capability_digest` 不变时不切簇；权限快照导出（`audit-export-v2.ts:886-904`）只增 `hash_version` 一列，调用明细导出的列不变；升级环境在调用明细导出中按 `lucy_session_id` 过滤，经 `permission_snapshot_hash` 关联权限快照导出，核对两侧 `hash_version` 为 1 与 2、`capability_digest` 相同；回退环境的旧导出显式选列、不含 `hash_version`（`audit-export-v2.ts:888-904`、`admin/audit.ts:4874-4885`），只用会话 ID、快照哈希、能力摘要与升级前、升级后、回退后三段行数追溯；反控覆盖空摘要、权限真实变化与 `policy_version` 变化 → WRC2-08。
- **`permission_snapshots` 增量加列 `hash_version`，迁移写入 `webui/server/proxy/audit.ts`；`audit.ts:1189-1207` 加已写哈希 LRU** → 单测：同哈希第二次不 stringify；调用明细导出（`admin/audit.ts:4871-4971`）列不变；权限快照导出（`audit-export-v2.ts:886-946`）只多 `hash_version` 一列。
- **`displayCompileMemo`（`admin/permission-display.ts:145-146`）改按估算字节封顶 64 MiB** → 单测。
- **门槛：** WRC2-07、WRC2-08、WRC2-11 全部通过；WRC2-01 暖态达标。
- **回滚点 R2：** 镜像回退。哈希会再断开一次（已知）；`hash_version` 列向后兼容，保留不删。

### M3 接入目录索引（索引与冷启动由 REQ-0173 交付）

- **前置（REQ-0173 SC-10、SC-11）：** `webui/server/catalog-index.ts`（`getCatalogIndex`、`committedCatalogIndex`、`CatalogIndexUnavailable`、派生 JSON 缓存）；`catalog-reload.ts:243-283`、`catalog-yaml-cache.ts` 改为经由索引。WRC2-04、WRC2-09 的判定沿用，但缺陷归 REQ-0173。
- **SC2-09 消费侧分波次验收：** WebUI 消费臂（读取路径 200 与冻结状态、保存与删除的 D 类 503、草稿翻页过滤）随 W2；纯 MCP 消费臂（共享索引冻结状态下的可重试错误与原参数恢复）在 W1b 三项门禁后验收，门禁前记 BLOCKED。
- **消费 REQ-0171 在 W1c 交付的 `PolicyDependencies.catalogIndexDigest?`（`access-store/policy-revisions.ts:2-7`）与 `CapturedPreparation.catalogIndex`（`acl.ts:5245` 起）；本条不改 IPC 结构，只改消费方。数据面消费已提交索引属 W1b 所管路径：I-171-CAT、`G-172-B2`、`G-171-FENCE` 三项门禁通过前不启用，数据面保持现状纯 MCP 严格路径，GOV3-07 数据面分项与 INV-06 判 BLOCKED，不以控制面分项代替** → 单测：数据面零扫盘（门禁后）。
- **Admin 热路径显式传入已提交目录索引（控制面，只依赖 W1a，不等 W1b 门禁）**：消除 `acl.ts:3869-3875` 在调用方未传 `sourceMap` 时的缺省现建分支，以及 `acl.ts:1463,3170,4850,5175` 与 `agents.ts:1511` 的构建调用 → fresh 构建计数为 0。
- **`lucy_explain_query` 改用已提交目录索引（自 M1 移入，`mcp-proxy.ts:2344`）：** 属数据面，与本节第二条同属 W1b 所管路径、同一门禁（不含上一条 Admin 热路径），门禁后 → 单测与 GOV3-07 数据面分项：数据面扫盘计数为 0。
- **门槛：** 控制面分项：WRC2-03、GOV3-07 控制面分项；数据面分项（W1b 门禁后）：INV-06 单测、GOV3-07 数据面分项。WRC2-09 仅消费侧：有已提交索引时按来源读取状态，只有涉及冻结来源的部分不返回业务数据（HTTP 读取路径为 200 与来源级冻结状态、预览不签发确认对象；保存为已登记 D 类 503 并保留草稿；纯 MCP 为 `catalog_index_unavailable:<reason>` 的 JSON-RPC 错误），不涉及冻结来源的请求同窗成交，原纯 MCP 客户端以原参数在重验激活后重试成交；只有尚无任何已提交索引时整个接口不可用（统一架构合同 §2.5）。冷启动与目录故障注入由 REQ-0173 判定。
- **回滚点 R3：** 镜像回退，派生 JSON 目录可整体删除。`catalogIndexDigest` 是可选字段，旧代缺省时全量校验。

### M4 预览契约 v2 与前端

- **服务端：** `admin/agents.ts:752-786` 与 `admin/roles.ts:222-249` 合并为 `buildPermissionPreviewSummary`；新增 3 个分页端点与 409 `PERMISSION_PREVIEW_STALE`；新增预览缓存（按估算字节封顶，5 分钟过期，键为操作者、主体与候选摘要），预览摘要返回 `previewId`，草稿翻页从缓存投影、零编译零目录读取（Spec §5.7）；`?detail=full` 加 `X-Lucy-Preview-Shape`；`access-governance-gate.ts:220,293` 的 message 加上限 → WRC2-10 接口部分（含翻页编译计数为 0、`previewId` 失效后 409 并可重新预览；每页鉴权，请求者与条目操作者或项目不符返回 404，依赖代次变化返回 409）。
- **切片让出：** 影响面按"角色到成员"索引求取，逐表预览循环按片让出 → SC2-18（暖预览 P95 ≤ 1.5 s、`eventLoop.p99Ms` ≤ 250 ms）。
- **前端：**
  - `webui/src/pages/admin/AgentDetail.tsx:1727-1771,1788-1832,1873-1895,2021-2040`：摘要加分页明细，复用 `AdminListPagination`／`VirtualWindow`；
  - `RoleDetail.tsx:290-310`：旧式前缀展开改走分页明细；
  - `McpPlayground.tsx:200-241`：来源下拉改为检索；
  - `webui/src/lib/agentRosterSummary.ts:39-47`：known 门改读 `counts`；
  - 预览失败面板（429／408）保留草稿与「重试」；现有行策略面板的缩小展示范围入口 `requestedOnly`（`RoleRowPolicyPanel.tsx:204-214`）在摘要改造中不得移除，它只用于查看、不签发保存确认；保存仍须完整确认对象（v1 B-1 不变）。支持规模（target-10k 及以下）内空载完整预览零 408 → SC2-03 与 GOV3-09b 空载臂；负载下 408 → 重试 → 完整确认后保存 → GOV3-09b 负载臂（W3 后联合，统一架构合同 §5.1）。
  - 验证：真实浏览器加计时（见"浏览器验证"）；`npm run lint:design-system`、`npm run lint:terminology`。
- **术语：** 在 `webui/docs/00-product-terminology-standard.md` 登记"能力组""预览已过期"。需委托人确认术语。
- **分三期：** ① 摘要以附加字段出现 → ② 统一 Role 上限 → ③ 默认摘要，`?detail=full` 保留。每一期可独立回退。
- **回滚点 R4：** 按期回退；前端回退到读取 `?detail=full`。

### M5 治理读模型与三页读取期规则（Spec §5.9）

- **服务端：**
  - 新增读模型模块（`GovernanceReadModel`，按 `RoleSetKey` 去重编译，按 WAL 修订号换代，估算字节指标）→ GOV3-11；
  - Agent 详情（`agents.ts:1114-1126`）、角色详情（`roles.ts:3957-3985` 调用的 `previewRolePermissionsForAdmin`）、授权摘要（`authorization-summary.ts:917,994-1000`）改为投影 → GOV3-07 计数为 0；
  - 读模型换代与写后读按统一架构合同 §2.4：写回执增加 `readModelRev`／`readModelReady`，`runtimeAck` 语义不变；轻读支持 `minRev`；提交前在受影响主体上登记 `dirty`；读模型发布与清除 `dirty` 原子切换（展示切换点），写入响应在本类写窗结束事件后返回（已确认提交时等待展示发布的上限 2 s）；写窗自登记 `dirty=intent` 起，按 REQ-0171 §3 终态结束（提交成功至展示切换点或发布未完成转换，即发布提前失败或到达 2 s；确认未提交撤销 `dirty` 并返回现行 409／403；结果不明标发布未完成并进入访问恢复；只有提交成功返回持久化回执），其间受影响主体按 REQ-0132 返回原正文并带 `stale/write_pending`；已确认提交而展示未完成（发布未完成转换）时回执 `readModelReady=false`，受影响主体按统一架构合同 §2.4 的 `pending` 协议返回（整响应用 REQ-030-096 X3 格式，复用 `display-http.ts` 的 `sendPending`），不服务上一代；协议只用于该节开头列出的读模型投影端点；写出前按查看者权限版本复核；令牌到期在投影时判定 → GOV3-02、GOV3-12；
  - 新增 `GET …/agents/:id/edit-base`、`GET …/roles/:id/edit-base`（单主体已提交记录与版本，零编译、零目录读取、零整份渲染，实现按 X-08；不适用展示发布协议，读模型冷启动、写窗内或发布未完成时仍返回已提交状态，不返回 `pending`）；前端编辑表单初始化、保存冲突后取最新值、重新预览前重取改用它（`RoleDetail.tsx:651-655,946,1385`、`AgentDetail.tsx:432,607,668`），展示面板仍走读模型 → SC2-19；
  - Agent 列表先分页再组装，禁止完整解析权限载荷（`agents.ts:1222-1231`、`:2277`）→ GOV3-01、GOV3-08；
  - 角色列表去掉 `users[]`（`permission-display.ts:355-360`）；令牌列表改为 `TokenRow` 投影 → GOV3-01。
- **前端：**
  - 角色选择器改为服务端检索（`src/lib/adminGovernanceListQueries.ts:87-148`）→ GOV3-06；
  - 角色详情成员与 Agent 确认抽屉虚拟化 → GOV3-10。
- **门槛：** GOV3-01、02、06、07、08、10、11、12；SC2-19（含读模型冷启动与发布失败臂）。
- **回滚点 R5：** 读模型通过配置可关闭，回退到现有 GET 路径；关闭时 REQ-0171 的暂停期轻读豁免随之关闭（统一架构合同 §4 回滚联动）；持久面没有改动。

### M6 取证实验（不进架构）

- **准入与监督器：** 归 REQ-0171（REQ-0171 SC-10、监督器替换策略），本条不实施。本条独立出口（含 WRC2-06）按现行监督器策略判定；GOV3-03、GOV3-05、GOV3-07b、GOV3-09b 是 W3 后的联合跑次，结果单列，不作本条出口（与 Spec §5.8、闭口层级一致）。
- **收窄守卫 v2：** 归 REQ-0143（REQ-0143「收窄守卫合同」与「旧保护退场次序」），本条不交付编码器；WRC2-02 中的守卫体积门槛按单 Agent 判定。
- **取证实验：**
  - K4：`LUCY_V8_OLD_SPACE_MIB=256`；
  - K5：固定 `MALLOC_MMAP_THRESHOLD_` 与 `MALLOC_TRIM_THRESHOLD_`；
  - 用 A/B 跑次记录 RSS 与 GC 的 CPU 时间。
- **回滚点 R6：** 实验参数只在跑次中设置，不进默认配置。

## 删除清单

每项删除前都要先用 `rg` 确认引用数为 0，或已全部迁走。

| 对象 | 位置 | 里程碑 | 说明 |
|---|---|---|---|
| 死解析 `parseAccessConfigText(stringifySafe(config))` | `admin/agents.ts:1509` | M1 | 换成显式校验 |
| 直接 `yaml.parse` | `admin/agents.ts:2683` | M1 | 改走解析作用域 |
| `buildSourceMapFromDisk` 的缺省现建与直接调用 | `acl.ts:3869-3875` 缺省分支、`acl.ts:1463,3170,4850,5175`、`agents.ts:1511`，及 `mcp-proxy.ts:2344` 的现取 | M3 | 改为索引 |
| `freshSourceMap` 默认值 `?? true` | `acl.ts:2634,3435,3495,3548,3633` | M3 | 改为显式模式参数 |
| `buildCapabilities`／`dedupeCapabilities` 生产调用 | `acl.ts:1295-1331` 的调用点 | M2 | 迁入测试预言机 |
| `resolvePreviewAgentFinalRows` 精简旁路 | `acl.ts:3665+` | M2 | 并入 IR 内核（引用核对后） |
| 第二份 `effectivePermissionsToPreview` 与 `WIDE_ROLE_CAPABILITY_OMIT_THRESHOLD` | `admin/roles.ts:215-249` | M4 | 合并 |
| Agent 侧无上限的 `effectivePermissionsToPreview` | `admin/agents.ts:752-786` | M4 | 合并 |
| 过时注释 | `acl.ts:4048-4052` | M2 | 与 `compileInputsDigest` 无关，属于本次改动造成的过时 |
| `capabilities` 惰性 getter 与 `?detail=full` | — | 下一列车 | 计数指标连续一个列车为 0 后删除 |

`RowPolicyCatalogPhase`、`SharedCompileContext`、`RoleCompileMemo` 只作评估：M2 完成后用计数和剖析判断是否还有收益，不预设删除。

## 验收

- 每个里程碑的门槛见上文；本条总验收以测试台 WRC2 与 GOV3 中属于本条出口的用例跑次为准（见 Spec「闭口层级」）。
- 跑次环境为本机 Docker demo，分档取证、独立判定：SC2 用例按测试台通用门禁档 2C/4Gi；v1 保留的 SC-01–SC-08 另按 v1 出口在 `target-3m`、2C/2Gi＋前台 Chrome 1920×1080 取证（总实施计划 `lucy-20261203-v040-architecture-integration-plan.md:73`）；SC2-20 的 HWS-05 取证按正式 Tier 2 档位（`target-3m`，4C/4Gi 或 4C/8Gi）。将来运行验收必须记录对应镜像 ID、Docker healthy、health 数据真实 ready、主机／镜像／容器文件一致、原数据卷保留；本轮不产出这些运行证据。
- MCP 兼容项没跑就记 `NOT RUN`。
- 功能合同收口 ≠ UAT PASS ≠ 可上线。

## 完成定义

分三层，互不代替：

1. **本条合同出口：** Spec「闭口层级」逐项列出的 v1 SC-01、SC-02、SC-03、SC-05、SC-06（编译计数窗口按 Spec §V1 迁移到读模型代次构建阶段）、SC-07、SC-08、v1 SC-04 的严格复算分项，以及 SC2 用例（含 SC2-18、SC2-19）在现行监督器与准入策略下全部 PASS；SC2-20 为条件 SC，按 Spec SC2-20 三态判定（待判定／不开工，附数据／开工后两项门槛 PASS），「待判定」与「不开工，附数据」都不阻断本条出口（INV-06 数据面零扫盘分项与 GOV3-07 数据面分项依赖 W1b 三项门禁，门禁前记 BLOCKED，本条出口不主张 INV-06 已满足）；v1 SC-04 的快路径计时分项按 v1 原规则，无可证明夹具时记 BLOCKED、不阻断出口，快确认开工由快确认 Plan 数据门控；不接受 PASS WITH GAP；删除清单中本列车的项已完成；惰性 getter 计数在 WRC2-05 中为 0；术语已登记；浏览器验证证据落在 `docs/reviews/`。
2. **联合跑次（结果单列）：** W3 后的 GOV3-03、GOV3-05、GOV3-07b、GOV3-09b 与 REQ-0202 门控跑次；不作为本条出口。

**v1 切片让出前置的承接（SC2-18）：** v1「预览摘要化与切片让出」以 REQ-0213 SC-02、SC-03、SC-04 先合入为前置，理由是避免同批并改同一文件，不是功能依赖。按 D2 改挂后：SC-04（同键合并）由本 Plan M4 同批交付（SC2-06）；SC-02（请求级截止与 408）与 SC-03（交互重活准入）归 REQ-0171 W3。切片让出不依赖截止或准入即可独立判定，SC2-18 在 W2 内验收；W3 合入时须在同一文件上复跑 SC2-18，不回退。
3. **候选版本取证：** 按 DEVELOPMENT「功能闭口与发布取证」另行登记。

测试台独立判定；本轮锁／计时修复与本地回归不替代 UAT，阶段保持 S4、测试台既有 FAIL 保留。将来实际验收满足出口后，再按 DEVELOPMENT 同次更新状态与全部已有镜像。

## 风险

| 风险 | 缓解 | 里程碑 |
|---|---|---|
| IR 合并偏差导致放宽权限 | 影子等价加负例 11b，不设运行时双路径 | M2 |
| 哈希漏帧 | 字段变异测试加键集快照 | M2 |
| memo 扩大 TOCTOU 窗口 | 只做内容键；提交窗新读 | M1 |
| 目录索引陈旧 | 消费 REQ-0173 的证明接口：有已提交索引时按来源标记状态，只有涉及冻结来源的请求返回可重试错误，未受影响来源同窗成交、原客户端原参数重试成交；仅无已提交索引时整个接口不可用；F1–F8 由 REQ-0173 判定 | M3 |
| 前端分期期间口径不一 | `X-Lucy-Preview-Shape` 头加分期回退 | M4 |
| 跨 REQ 时序（REQ-0173／REQ-0171／REQ-0143） | 按统一架构合同 §10；W2 控制面依赖 W1a，不依赖 W3／W4；数据面零扫盘另受 W1b 三项门禁，缺前置不主张已通过 | 全部 |
| 读模型与写入换代不同步，读到旧代 | 按统一架构合同 §2.4：同步发布；写窗内按 REQ-0132 标 `stale/write_pending`；发布未完成后受影响主体与 `minRev` 未达均按 `pending` 协议返回；写出前按查看者权限版本复核（GOV3-02、GOV3-12） | M5 |
| 预览缓存占用内存 | 按估算字节封顶、5 分钟过期、计入统一架构合同 §6 | M4 |
| 分配器驻留不随瞬时分配下降而下降 [H] | M6 取证实验；不达标时启用后手 K10（重编译放进受监督子进程，需 ADR） | M6 |

## 浏览器验证

- 路由：/admin/roles/:roleId、/admin/row-policies、/admin/agents/:userId、/admin/agents、/admin/roles、/admin/tokens
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9、E10、E11、E12、E13、E14、E15、E16、E17、E18、E19、E20、E21、E22、E23、E24、E25、E26、E27、E28、E29、E30、E31、E32、E33、E34、E35、E36、E37、E38、E39
- 证据：未执行
