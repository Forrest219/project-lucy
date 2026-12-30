# REQ-0282 字段读取声明、授权分派与单源结果一致性 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Plan / v1.3 |
| 修订日期 | 2026-12-30 |
| 稳定 ID | REQ-0282 |
| 台账号 | 无 |
| 目标版本 | [v0.45.1 增补](../backlog/README.md#p0-0451) · P0 · LUCY-044 |
| 阶段 | S5 |
| 状态 | S5｜v1.3 功能合同已收口（SC-01～09 + SRC-10～12 全真 UAT PASS） |
| 适用域 | 产品取舍、架构 |
| 对齐依据 | [配对 Spec](../specs/lucy-20261217-lucy-read-source-qualified-name-alias-resolution-spec.md) · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) |
| 架构对齐 | MCP §1.6 · MCP §4.3 · AUTH-02 · AUTH-04 · AR-02 · AR-05 |
| 授权边界 | 2026-12-30 委托人批准纳入 v0.45.1 并定稿。本轮开发授权已获得，含代码修复、验证与 CI，按实测逐项推进至 S5。未授权出包或生产部署。 |
| 终稿确权 | [四项终审与确认依据](../reviews/2026-12-30-v0451-contract-review.md) |
| 关联 | [需求正文](../backlog/entries/REQ-0282-lucy-read-source-qualified-name-alias-resolution.md) · [Spec](../specs/lucy-20261217-lucy-read-source-qualified-name-alias-resolution-spec.md) · [S5 收口记录](../reviews/2026-12-30-req0282-v0451-s5-closure.md) |
| 验收 | [套件](../qa/uat/suites/req0282-read-source-alias-resolution/suite.md) · [用例](../qa/uat/suites/req0282-read-source-alias-resolution/cases.md#upgrade-0451) · [夹具](../qa/uat/suites/req0282-read-source-alias-resolution/fixtures.md#upgrade-0451) · [2026-12-30 S5 跑次](../qa/uat/suites/req0282-read-source-alias-resolution/runs/2026-12-30-req0282-v0451-s5/report.md) · v1.3 · SC-01～09 + SRC-10～12 · PASS |
| 历史判定 | v1.2 · v0.43.0 · S5，SC-01～09 原跑次 PASS，仅限历史候选 |


## 产品取舍

任务：严格客户端只依据当前 tools/list 即可读到被授权的单个来源定义，无需猜测参数或额外申请权限。

取舍：沿用 0252 单一注册表和 0278 可见性投影，修正同名工具冲突。只处理单源和既有新鲜度分派，不引入批量读取或重开目录分页。

可验证结果：同身份交换上游顺序后声明不变，真实合法调用符合声明且不可读字段零泄露。若新会话已一致而旧会话独有异常，应核对客户端缓存再决定修复点。

<a id="upgrade-0451"></a>

## v0.45.1 增量 · LUCY-044

单源工具与实体工具共用规范名，必须让授权后的声明、实际分派和参数校验一致。

本次沿用原需求和套件。下文旧版日期、版本、授权、跑次和排期仅作历史记录，未变的功能、约束与负控继续执行。当前范围以本节及头表为准。SC-01～09 与 SRC-10～12 均须在同一候选验收，旧版通过不能抵扣；单项失败即阻断升级。

### 本版施工顺序与停止条件

开工前核实单项开发授权、实际主干与联调差异。在独立工作树先写失败断言，保留上一版本的对照。首败若不能定位，补受控取证，禁止猜测性放宽。旧分支与授权不直接沿用。

1. MCP 负责人用相同工具集合正序、逆序和重复上游声明固定失败。对照 webui/server/mcp/tool-profile.ts 的投影与分派以及 proxy/mcp-proxy.ts 的授权过滤。复用 schema 投影测试，核对联调中的目录筛选分支，禁止整文件覆盖。
2. 共享处理器声明与校验，测试只读、只新鲜度、兼有和都无。单源路径仍走 read-source-resolution.ts 的同代快照与 0278 投影。单测和真实工具往返均验证，检查输出结构及错误码，配对 0310 大清单与 0252 目录续页。
3. 在新旧会话交叠时撤权，重取清单并实调，记录拒绝与合法恢复。回退只撤销本次投影差异，刷新能力声明，保留原权限与同代校验。发现越权或声明不可执行即阻断。

### 本版验收与完成定义

QA 先做隔离 Day-0 正反对照，再跑 lean 纯 MCP 双 Profile，原 KTX／Hive 联合臂。mip linked。按实际改动核验。局部对照按相同问题、角色与快照交替各 10 轮。本版涉及共享授权或执行路径，另须关联专项实测。逐项归档 SC-01～09 与 SRC-10～12，首败、修复及同条件复验分开。缺证据不得收口，触及 WebUI 须前台浏览器即时计时与 API 分列。发布负责人另核版本组合与回退，不把功能通过写成上线批准。

## 目标

按定稿 [Spec v1.2](../specs/lucy-20261217-lucy-read-source-qualified-name-alias-resolution-spec.md) 一次性交付 `lucy_read_source` 全链路修复：消除 `isReadableName(requested, grant.names)` 对物理表名、通配 `*` 与 `conn.source` 的短路；提供纯 MCP 可选 `nameKind: "source" | "table"` 必达消歧逃生；建立经构建期前后一致性围栏证明的五组件同代不可变快照束（`catalogIndex`、`sourceMap`、`semanticYamlSnapshot`、`fieldExposureSnapshot`、`queryGuardSnapshot` 来自 `ktx.yaml`）；接通现行 `acl.ts` 全局 `source_map_compile_failed` 阻断并脱敏公开错误；在完整可信 `SourceMap` 上执行真实 ACL 候选级完整目标鉴权；净化白名单执行参数并绑定 KTX 与 Hive 双出口及同代零读盘下行投影；消除存在性侧信道，并与 `REQ-0278` 完成行权限安全投影联合回归。

## 开工前置

1. 已完成 Spec v1.0 与本 Plan v1.0 定稿确权（`S2`）；开工前核对已获得委托人运行代码开发授权（`S3`）。
2. 按[主干规范](../governance/DEVELOPMENT.md#trunk-and-release)先检查 `git worktree list` 与 `origin/main` 最新 SHA，从最新 `origin/main` 创建独立短分支与 worktree（拟 `feat/req0282-read-source-alias-fix`），PR 目标为 `main`；严禁在永久封存分支（`lucy-v0.42` / `lucy-v0.43`）或其他写入任务目录中操作。
3. **与 `REQ-0278` 合入顺序与收口门槛**：本条与同列车 `REQ-0278` 在 `mcp-proxy.ts`（KTX/Hive 下行投影、`InquiryFeedback`）存在行为交集，约定串行合入。若 `REQ-0282` 先合入 `main`，在 `REQ-0278` 合入并实跑通过 **SC-09** 前，本条仅登记为 **`S4.1`（SC-01–SC-08 已通过，等待 SC-09 联合验收）**，不得宣称 9 项全通过或收口 `S5`；由后合入方在同一候选镜像上实跑 SC-09，且 SC-09 阻断 `v0.43.0` 发布。（该条件式已随 2026-12-18 SC-09 联合跑次 PASS 失效，不得当作现值；见 `S5` 收口与 [联合跑次](../qa/uat/suites/req0282-read-source-alias-resolution/runs/2026-12-18-req0282-sc09-joint/report.md)）
4. 开工前与合入前按实际 `git diff` 独立复核 MIP 档位：默认按核心链路调整执行**受影响场景 MIP**；若实际 `git diff` 波及共享缓存失效或 `lucy_query` 热路径，则升级全量受影响场景集。

## 实施顺序（可直接按步交付）

| 步骤 | 主要落点（相对 `webui/`） | 交付内容与退出条件 |
|---|---|---|
| **1. 固定失败基线与复现门** | `server/__tests__/query-guardrails.test.ts` | 先行落盘修复前必败用例：真实 `buildVisibleSourceGrant` 物理表名（对齐线上 `hive-jd` / `idm.idm_mk_channel_new_user_consumption_i_d` 及事故报告 `repro.cjs`）、通配 `*`、`conn.source`、单文件损坏、构建期混读与投影前变更、极端组合撞名（`c.x` + `x` + 多源物理表）、多别名键冲突/空白混用与存在性配对测试，确认修复前精确复现失败。对应 **SC-01 至 SC-05** |
| **2. 完整来源采集、多候选归一化索引与 `nameKind` 收集** | `server/proxy/source-ambiguity.ts`、`server/proxy/query-guardrails.ts` | ① `collectAmbiguityFacts` 收录全部已发布来源（含无 `columns`/`measures` 的 manifest 与 overlay-only），按唯一 manifest 合并 `schema`；② 升级 `CatalogFactIndex` 增加 `publishedBySourceName` 与 `aliasesByPhysical`（key 经 `normalizeSourceRef` 归一化、不剥离方括号 `[]`，值保留目录规范大小写）；③ 实现 `collectReadSourceCandidates`：`nameKind === "source"` 仅查类别 1，`"table"` 仅查类别 2，缺省查类别 1/2/3；显式 `schema` 严格排除无 `schema` 的 overlay。对应 **SC-01、02、03** |
| **3. 五组件同代不可变快照束与构建期防混读围栏** | `server/proxy/query-guardrails.ts`、`server/proxy/ambiguity-catalog-share.ts`、`server/proxy/query-guard.ts`、`server/proxy/acl.ts` | ① 同时取消 `loadAmbiguityCatalogFromDir` 与 `acl.ts:496-535` 单文件读取/解析静默吞错；保留 `acl.ts:526` `duplicate_source_name` 全局 `compileError` 不变；② 实现 `acquireCoherentReadSourceBundle`，从**同一批已校验内存字节**同源衍生 5 个组件：`catalogIndex`、`sourceMap`、`semanticYamlSnapshot`、`fieldExposureSnapshot`、`queryGuardSnapshot`（`ktx.yaml` 经 `readQueryGuardDocument`＋`resolveForSource` 生效值）；③ 实现受托管证明（`PublishAuthorityProof`＋`ktx.yaml` 前后指纹）与 `strict` 双遍指纹围栏（`genBefore` → 单遍字节摄取与内存同源构建 → `genAfter` 及文件清单摘要复核，漂移最多重试 1 次仍不一致即 fail-closed）。对应 **SC-01、04、06** |
| **4. 严格入参校验、白名单净化与真实 ACL 候选级鉴权** | `server/proxy/query-guardrails.ts`、`server/proxy/acl.ts` | ① 实现 `validateAndNormalizeReadSourceInput`：显式空白、`null`、非字符串、多别名键冲突、非法 `nameKind` 一律 fail-closed；② 实现 `buildCanonicalExecArgs`：严格输出白名单 `{ connectionId, sourceName, schema? }`（剥离 `nameKind`、`table`、`source_name`、`source`、`connection_id`、`connection` 与未知附加键）；③ 在 `acl.ts` 提供基于注入 `bundle.sourceMap` 与 `bundle.fieldExposureSnapshot` 的同代 `effectivePermissions` 与 `aclCheck` 评估入口，对每个候选执行真实完整目标鉴权，未过完整鉴权者（含表级可见但行策略/列暴露不可达者）一律作为隐藏候选丢弃。对应 **SC-02、03、04、05、06** |
| **5. 代理八步闭环接线、Hive 参数绑定、脱敏反馈与审计** | `server/proxy/mcp-proxy.ts`、`server/proxy/inquiry-feedback.ts` | ① `lucyReadSourceTool().inputSchema` 新增可选 `nameKind`；② 普通入口与恢复重验入口按 Spec §4 八步闭环接线，下行投影直接消费 `bundle`（严禁二次读盘）；③ 修正 `mcp-proxy.ts:4815` 使 Hive 分流对 `lucy_read_source` 传 `chosen.execArgs`（不回退 `argsBeforeRewrite`），净化 `lucyReadSourceUpstreamArgs`（`2300`）；④ 对齐 Spec §3.5 冻结表：`source_not_found` 完全不可区分、`ambiguous_source` 每候选输出 `{ connectionId, sourceName, nameKind: "source" }`、`source_map_compile_failed` 公开严格脱敏（零 `<conn>:<source>` 回显）、分场景落盘审计摘要与内部精确 `decision_reason`。对应 **SC-04、05、06** |
| **6. 全量回归、隔离 Docker 纯 MCP、联合验收与 MIP** | `server/__tests__/`、隔离 Docker `lean` 栈＋专属夹具 | ① 运行事故报告 `repro.cjs`（退出码 `0`）、新增单测/代理集成测试（含真实 `SourceMap`/ACL 编译、双窗口并发写入注入、三入口配对不可区分）、既有回归套件、WebUI 类型检查及 `lint:spec-docs` / `lint:inventory-stage`；② 在隔离 Docker `lean` 栈＋专属夹具（覆盖 KTX、Hive、多连接、多 Schema、overlay-only、极端组合撞名与 `scoped` 权限）实跑 **SC-08** 及（视 `REQ-0278` 合入顺序）**SC-09**；③ 执行受影响场景 MIP 验收与局部对照记录；会话结束 `docker compose down`。对应 **SC-01 至 SC-09** |

## 验收与夹具档

- **最低充分夹具档**：`lean`（[scale-baseline.md](../qa/uat/scale-baseline.md) §0）＋专属合成夹具（显式覆盖多连接、多 Schema、overlay-only、极端组合撞名、KTX、Hive、SQL Server 三段名与 `row_access: scoped` 权限），不启用 `target-10k`；会话结束必须 `docker compose down`（保留 named volume）。
- **非 WebUI 约束**：本条不触及 WebUI 用户可见面，不强制浏览器测试，不涉及导航 IA 变更。
- **MIP 分级验收**：按核心链路调整执行**受影响场景 MIP**（开工前与合入前按实际 `git diff` 独立复核升级条件），同时保留局部对照（同环境、同身份、同数据下记录物理表名 vs 语义名真实 MCP 耗时、调用次数、失败/拒绝/恢复及等价合法请求对照）。
- **工程与文档门禁**：推送前一次性完成定向单测、全量相关回归、WebUI 类型检查与 `lint:spec-docs` / `lint:inventory-stage`；遵守[日常 PR CI 复验与停止条件](../governance/DEVELOPMENT.md#daily-ci-review)，核对四项严格必检与 `ci-required`。

## 风险与回退

- **风险 1：构建期间或鉴权与投影之间并发发布导致跨代混读**。对策：五组件全部从同一批经前后围栏校验的内存字节同源衍生，下行投影零读盘；SC-01 同时注入「构建期间混读」与「鉴权后投影前变更」两个并发窗口做正负控验证。
- **风险 2：`source_map_compile_failed` 或存在性差异泄露未授权表名**。对策：保留现行全局编译阻断的同时对公开响应强制脱敏（严禁回显 `<conn>:<source>`），并在普通/恢复/Hive 三入口用真实 `SourceMap`＋真实 ACL 编译执行配对深等断言（SC-04）。
- **风险 3：`nameKind` 或冗余别名键透传至 KTX/Hive 导致上游报错或目标不一致**。对策：`buildCanonicalExecArgs` 采用严格三键白名单 `{ connectionId, sourceName, schema? }`，SC-05 对 KTX 与 Hive 实际接收到的完整对象做 `toEqual` 断言。
- **回退策略**：改动集中于 Proxy 守卫、五组件快照束构建与路由接线，无数据库 schema 变更或持久化配置迁移；若发现回归可直接回退对应 PR 提交。

## 完成定义

SC-01 至 SC-09 全部通过且受影响场景 MIP PASS，并留存修复前后对比证据（含 `repro.cjs` 前后输出、配对不可区分证据、隔离 Docker KTX/Hive 实测、SC-09 联合回归与 MIP 报告）后收口 `S5`（功能合同），同步 Spec、Plan、测试台 INDEX、常青需求池与 `v0.43.0` 范围单。2026-12-18 达成：SC-01–SC-08 见 [lean 跑次](../qa/uat/suites/req0282-read-source-alias-resolution/runs/2026-12-17-req0282-lean/report.md)，SC-09 见 [联合跑次](../qa/uat/suites/req0282-read-source-alias-resolution/runs/2026-12-18-req0282-sc09-joint/report.md)。

## 本版修订

| 版本 | 日期 | 变化 |
|---|---|---|
| v1.2 | 2026-12-18 | 收口 `S5`（功能合同）：SC-09 与 `REQ-0278` 联合安全回归 PASS（[联合跑次](../qa/uat/suites/req0282-read-source-alias-resolution/runs/2026-12-18-req0282-sc09-joint/report.md)）；SC-01–SC-09 全部通过；头部状态／验收与本版修订同步。 |
| v1.0 | 2026-12-17 | 与 Spec v1.0 同步定稿（`S2` 终稿已确权）：闭合 Codex CLI R5 最后 2 项 Blocker——五组件 `CoherentReadSourceBundle` 纳入 `ktx.yaml` `queryGuardSnapshot` 并冻结构建期双路径前后一致性围栏防混读；接通现行 `acl.ts` 全局 `source_map_compile_failed` 阻断并强制公开脱敏，正常目录采用真实 `SourceMap`/ACL 编译执行候选级完整目标鉴权；细化六步可直接交付的工程落点。 |
| v0.5-draft | 2026-12-17 | 对齐 Spec v0.5-draft 闭合 Codex CLI R4 全部 3 项 Blocker。 |
| v0.4-draft | 2026-12-17 | 对齐 Spec v0.4-draft 闭合 Codex CLI R3 全部 3 项 Blocker。 |
| v0.3-draft | 2026-12-17 | 对齐 Spec v0.3-draft 闭合 Codex CLI R2 意见。 |
| v0.2-draft | 2026-12-17 | 对齐 Spec v0.2-draft 闭合 Codex CLI R1 全部意见。 |
| v0.1-draft | 2026-12-17 | 初始实施计划（`S1`）。 |
