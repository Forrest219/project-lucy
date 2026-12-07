# Lucy Config 控制面接通层 Plan

| 元数据 | 内容 |
|---|---|
| 文档名称 | Lucy Config 控制面接通层 Plan |
| 文档类型 | Plan |
| 版本 | v0.4 |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Cursor Agent（原稿）、Codex（修订） |
| 委托人 | xingchen |
| 基于材料 | [REQ-0161](../backlog/entries/REQ-0161-lucy-config-control-plane-role.md) 与配对 Spec |
| 适用范围 | 方案 A 开发授权后的实施和验收顺序 |
| 输出位置 | docs/plans/lucy-20261202-lucy-config-control-plane-role-plan.md |

| 字段 | 内容 |
|---|---|
| 状态 | S5｜功能合同收口（2026-12-07，以配对 Spec 头部为准）。统一候选 `e59f9994` 测试台 PASS WITH GAP（[跑次](../qa/uat/suites/lucy-config-control-plane-role/runs/2026-12-07-e59f9994-s5-full/report.md)），已合入本地 `lucy-v0.40`（`e4d726af`＋`e30db14f`），[收口记录](../reviews/2026-12-07-req0161-s5-closure-record.md)。≠ 可上线。 |
| 关联 Spec | [Lucy Config 控制面接通层 Spec](../specs/lucy-20261202-lucy-config-control-plane-role-spec.md) |
| 授权边界 | 按[总实施计划](lucy-20261203-v040-architecture-integration-plan.md)在 `lucy-v0.40` 实施和验收，KSXC CLI 分任务开发，Codex 审查与监督。 |
| 验收 | Spec AC1–AC11，[UAT-SUITE-LUCY-CONFIG-ROLE](../qa/uat/suites/lucy-config-control-plane-role/suite.md)，以及 AC11 引用的同候选 MCP 性能跑次。 |

## 目标

在 Docker demo 接通两个既有 MCP 写工具，交付能正确复制和签发凭据的独立配置运维身份，并验证原问数业务可用。

## 开工前置

完成终稿确权、获得委托人开发授权，并按交互治理完成 Q1–Q6 评审。准备独立 Compose 项目和空数据卷、带参考模板但没有同名正式 Role 的测试实例、所有者与运维的登录会话，以及可恢复的额外表／Schema／语义资产。冻结既有问数 Agent 的纯 MCP 结果和恢复方式。AC11 的正式基线作为该用例的跑次前置。

## 实施步骤（开发授权后）

| 步骤 | 实施范围 | 验证 |
|---|---|---|
| 1. 正式 Role 和参考模板 | 在 `webui/server/admin/role-templates.ts` 注册参考模板。在 `examples/docker-demo/project-template/webui/config/access.yaml` 加精确授权的正式 Role 及 `tokens: []` 的 demo Agent。采用现有缺文件初始化和 Token 签发流程。 | AC1、AC2。参考模板和落盘 Role 可编译；两隔离卷凭据独立。 |
| 2. 权限与共同提交 | 将 `webui/server/admin/tokens.ts` 的签发、续期和吊销接入 Agent 和 Role 所用的同项目访问配置发布协调器。Agent 绑定／生命周期与 Role 授权写入都在该窗口重算权限。按 Spec [§5.2](../specs/lucy-20261202-lucy-config-control-plane-role-spec.md#52-tokenagentrole-共同提交规则)／[§5.2.1](../specs/lucy-20261202-lucy-config-control-plane-role-spec.md#521-协议复用边界) 覆盖版本核对、通用写权转换谓词（首次吊销重签 vs 已有写权扩权不重复整钥吊销）、持久意图、吊销、ACL、运行确认和终态；恢复围栏覆盖未确认写权与受影响概念调用。复用访问配置待恢复机制，处理期间保留吊销，不报告未确认的签发或授予成功。凭据转换实现／合入须 **G-DOC-B1**。 | AC8。LCR-07A 验两种写入先后顺序，LCR-07B 验部分失败和重启收束，LCR-07 验管理权限及问数 Agent 正向回归，LCR-07C 验概念写→Wave-1 扩权不重复整钥吊销（对照仅概念只读首次加 Wave-1）。 |
| 3. 角色复制 | 在 `webui/src/pages/admin/RoleDetail.tsx`、`RoleList.tsx` 和 `webui/server/admin/roles.ts` 落实两类来源、实际连接、固定工具和资产种类、确认摘要及权限校验。按[新页面蓝图](../../webui/docs/design-system/25-new-page-blueprint.md)复用现有确认面和 UI 原语。复制写入使用已确认授权，普通编辑要保留正式 Role 的 `allow.ops`。 | AC7、AC9。校验浏览器预览及落盘，在纯 MCP 使用复制 Role 回证，实施时执行 `npm --prefix webui run lint:design-system`。 |
| 4. 问数保护 | 在 `webui/server/ops/ops-ktx-batch.ts` 对启用表／移除 Schema 的预览和写入边界复用现有 ACL 编译口径，判定候选对保留授权的影响并提供可重试说明。按现有策略保持编译失败关闭合同。 | AC4、AC10。验证允许局部收紧、阻断整 Role 失效、调整范围并成交、恢复后回证。 |
| 5. 使用说明 | 在 Docker demo 说明中写明首次签发、宿主挂载、连接精确匹配、两工具可用操作、范围拒绝处理和数据恢复路径。用文档解释正式 Role 与参考模板同名时的入口。 | AC2、AC3、AC7、AC10。复核文档、术语、纯 MCP 操作闭环。 |
| 6. 验收 | 在隔离 Docker demo 完成四种子操作、拒绝边界、Token 生命周期、前台角色复制与既有问数回归，随后关联 P1-78 对照。 | AC1–AC11。保存非敏感证据、浏览器与 API 分列计时，并从 UAT 测试台登记真实跑次。 |

## 验收

按套件执行全部必做用例。先冻结纯 MCP 问数结果，再执行配置变更、回归和恢复。普通读写、权限拒绝、业务终态、文件和审计各按其结果层级判定。记录角色列表进入到关键内容可见、复制进入到授权区可用及确认后成功反馈的墙钟耗时，同窗口相关角色 API 耗时单列。

AC11 用 P1-78 现有 runner 的正式样本档，选定 `SIMPLE_WARM` 与 `DENIAL_NO_QUERY_WARM`，按 Spec §7.1 核对两场景的正确性、绝对线和同键正式基线相对线。可以消费同候选的现成证据，或以既有 `nightly` 触发档配合两次 `--scenario` 和 `--baseline` 定向采集。跑次注明场景和基线指纹。冷态握手、列表和新增配置 Agent 的阶段计时单列为诊断。

## 完成定义

AC1–AC11 都有同候选跑次支撑，浏览器元素编号和原始计时可核对，基线、候选和恢复后的问数结果可追溯。开发台记功能合同层状态，测试台记实际结果。

## 2026-12-07 推进到 S5 的执行计划

### 实现与跑次核对

以 `lucy-v0.40@61126d37` 和当日工作区为核查点。Spec v0.5 登记 S4，测试台整套 BLOCKED，按漏斗派生为 **S4.1**。开发台已具备正式种子、模板、两类复制、服务端约束及通用写权判定；管理路由与 WAL 共同提交复用该语义。G-DOC-B1 已闭合。入口见 [种子](../../examples/docker-demo/project-template/webui/config/access.yaml)、[RoleDetail](../../webui/src/pages/admin/RoleDetail.tsx)、[复制路由](../../webui/server/admin/roles.ts)、[首次获写判定](../../webui/server/admin/req0161-first-grant.ts)和 [WAL 联合校验](../../webui/server/access-store/wal-joint-rows.ts)。

| 证据 | 待补或复验 |
|---|---|
| 12-06 α 在两个新卷通过正式种子、模板 API、跨卷凭据隔离及复制非法连接负控，并交付 demo 说明。WAL 候选 `750f43bc` 已有 LCR-02／05 工具面证据。 | 统一候选重跑 LCR-R0／01／02／05／06。对 LCR-02 使用该候选已登记但未授权的工具和有效参数，验证正确拒绝层；门禁顺序 F1 已单独登记在 REQ-0200。 |
| 历史 Docker 已跑启用表、语义导入／恢复、两类浏览器复制及纯 MCP 问数恢复。12-05 依赖子集已跑正式 Role 复制、目标拒绝和启用表恢复。 | LCR-03／04／09／10 在统一候选补齐 Schema 移除和恢复、两种来源各自真实写入回证、独立选择器零匹配阻断及修正后成交。 |
| LCR-07A 为 PASS WITH GAP，共享 Role 多 Agent 整笔拒绝臂缺证；LCR-07B BLOCKED；LCR-07C 有分项 PASS。 | 对齐 WAL 实际路由重跑 LCR-07／07A／07B／07C。用例矩阵见下文。 |
| 12-03 的两个 AC11 场景与合法对照各有 100 条历史样本，绝对线通过。P1-78 目录只有 SEED_ONLY 候选，无具名接受指针。 | 在指纹可比的受控环境先取得正式基线，再跑统一候选的绝对门槛和相对门槛。 |

跑次索引：[12-03 Docker](../qa/uat/suites/lucy-config-control-plane-role/runs/2026-12-03-codex-v040-docker-integration.md)、[12-05 依赖子集](../qa/uat/suites/lucy-config-control-plane-role/runs/2026-12-05-cursor-aoc-lcr-dep.md)、[12-05 竞态与扩权](../qa/uat/suites/lucy-config-control-plane-role/runs/2026-12-05-cursor-aoc-lcr-07abc.md)、[12-06 α](../qa/uat/suites/lucy-config-control-plane-role/runs/2026-12-06-cursor-lcr-alpha/report.md)、[12-06 WAL 工具面](../qa/uat/suites/lucy-config-control-plane-role/runs/2026-12-06-gday0-c-subset/report.md)。

### 1. 先排除测试夹具漂移，准备统一候选

1. 修正 [REQ-0171 T08 转发测试](../../webui/server/__tests__/control-tool-public-mcp-write.test.ts)夹具后复跑下列命令。12-07 定向回归为 76 通过、2 失败。T08 的合成连接使用 DuckDB，却传入 `s1.orders`；当前 DuckDB 启用表合同要求裸表名，预览报 `INVALID_ENABLED_TABLE`，写入与丢回复分支均未走到实际写盘。临时副本仅将测试连接改为 MySQL 就得到 6/6 通过，符合 Wave-1 `demo-mysql` 的连接形态。将此修正落到原测试文件并保留两个工具、落盘和幂等回执断言。随后在统一 Docker 候选走同一真实入口。

   ```sh
   npm --prefix webui test -- server/__tests__/req0161-first-grant.test.ts server/__tests__/wal-role-routes.test.ts server/__tests__/control-tool-public-mcp-write.test.ts server/access-store/wal-joint-rows.test.ts src/__tests__/role-detail-config-copy.test.tsx
   npm --prefix webui run lint:design-system
   ```

2. 与 [WRC01 Gate A](lucy-20261206-wrc01-agents-patch-rss-remediation-plan.md) 和 [批 2A 候选裁定 D2](../roadmap/lucy-20261206-v040-s5-batch-plan.md#6-待委托人裁定) 对齐。宽 Role 授权写在 `target-3m`、2C/4Gi、WAL 权威模式验证无 `rss-replace` 且请求不丢。按委托人 2026-12-07 裁定，[G-SUITE D 步](lucy-20261206-g-suite-closure-execution-plan.md#d修复候选与统一重跑)用当前主干叠加获准的水位修复构建干净镜像。记录 Git SHA、镜像摘要、读写源、资源档和夹具指纹。LCR 功能使用同镜像的两套隔离 lean 新卷；WAL 夹具按先 seed、后一次性 `stage-access-wal` 的顺序初始化。Day-0 先验一笔既有 UI 授权保存及一笔纯 MCP 配置写，同时得到合法问数结果。

### 2. 补齐 AC8 的可重执行夹具

1. **07A** 用真实 Admin API 预览和提交构造两个绑定同一无写 Role 的 Agent。A 无历史凭据或已全部吊销，B 有未持久吊销的历史凭据。为共有 Role 增写应整笔拒绝，ACL、两 Agent 的生效授权、持久吊销及成功审计均符合拒绝预期。完成 B 的吊销后重新预览并提交，核对两个 Agent 同步生效。补齐签发／续期与绑定／Role 写的两种提交先后、补实范围、失权重授和旧预览冲突。优先从 [现有首次授予测试](../../webui/server/__tests__/req0161-first-grant.test.ts) 回放夹具初态。
2. **07B** 以 [WAL 联合写入](../../webui/server/access-store/wal-joint-rows.ts)、[提交与运行确认](../../webui/server/access-store/guarded-wal-commit.ts) 和 [写服务回执](../../webui/server/access-store/wal-write-service.ts) 为故障边界，准备仅隔离测试可启用的一次性注入夹具。分别在吊销持久化、吊销后 ACL／运行确认、写入后终态确认置故障，并覆盖未完成意图的进程重启。每臂走真实 Admin API 与 Public MCP，保存操作 ID、持久吊销、权威 ACL／代次、运行确认和审计。核对成功／失败／待恢复各分支、已吊销凭据在既有及新会话均失效、未确认写权及受影响概念写受同一恢复围栏约束、凭据签发确认前无明文、恢复后同操作重试可收束。并做合法纯 MCP 问数对照。隔离夹具或注入边界不可达时记录具体 B1–B4 阻塞项；若断言失败，定位并评审最小修复后重跑。
3. **07 与 07C** 复用 [概念工具夹具](../../scripts/uat/seed-lcr07c-fixtures.sh)。重签后验证所有者生命周期、运维拒绝、普通问数 Token 的正常管理，以及概念写→Wave-1 时原有效 Token 可发起授权内预览且无新增整钥吊销。概念只读→Wave-1 作为必须先吊销的对照。反向扩权复核共同提交判定，概念操作的业务验收引用同候选概念 08 结果。

### 3. 按批 2A 执行完整 LCR，串行安排性能采样

1. 按 [LCR 套件](../qa/uat/suites/lucy-config-control-plane-role/suite.md) 从 R0 跑至 11。LCR-03／04 每个子操作独立记录预览、提交、文件、实际生效范围、审计、越权目标零业务写。LCR-10 用原 Agent、原 Token、原查询跑写前／写后／恢复；单独取证零匹配导致保留查询受损的候选在预览及提交均截停，修正后可成交。
2. LCR-09 在前台 Chrome 1920×1080 从正式 Role 和参考模板各完成一次复制，覆盖 E1–E10，记录列表关键内容、表单授权区、确认反馈的墙钟耗时，与对应 API 分列。核对权限拒绝与草稿保留，复读落盘 grant；每份复制品绑定独立 Agent，从纯 MCP 完成一次授权内实际调用，同时校验普通编辑保留 `allow.ops`。收尾回收测试凭据并恢复数据。
3. AC11 使用 P1-78 夹具准备 `demo_readonly`、`compat_fixture_no_lucy_query` 与配对合法身份。先核对可用的具名接受基线。当前没有正式基线，需先用原题库及受控资源档取得可比参考采样、复算原始数据并取得委托人具名接受，通过 `acceptBaseline()` 更新 `LATEST.json`，再跑独立的候选比较。题库、配置、夹具、预算、环境和客户端指纹全程可核对；从运行实例核对候选版本。错开其他负载，两个场景各不少于 100 次暖态单路计划尝试，并保留原始尝试及拒绝场景的合法对照。

   ```sh
   npm run uat:mcp-inquiry-performance -- --trigger nightly \
     --scenario SIMPLE_WARM --scenario DENIAL_NO_QUERY_WARM \
     --baseline docs/qa/uat/suites/mcp-inquiry-performance/baselines/LATEST.json
   ```

   用既有私有凭据载入流程供给隔离栈连接和身份。按 Spec §7.1 判定正确性、首条正确结果与完整旅程、拒绝时延、两场景暖态 initialize 以及 D8 同键相对回退。保存 runId、应用镜像指纹、基线指针、原始摘要与诊断计时。AC11 可在批 2A 的 LCR 时间窗前完成基线准备，以便批 2A 及时判定。

### 4. 判定并更新三台账

在 `docs/qa/uat/suites/lucy-config-control-plane-role/runs/` 落盘逐用例报告、候选指纹、脱敏证据和 AC11 链接。全部必做项真实通过后，先更新套件和 UAT INDEX，再同次写收口记录、将 Spec 升为 S5，并同步配对 Plan、已有索引、需求池阶段、e2e-ledger 与进度板。当前 `docs/README.md` 的 S3 索引行需与 Spec 现值对齐。必做行为失败走 S4.2 修复再回 S4.1；夹具、指纹或证据不可用时记录 BLOCKED 并保留 S4.1。07A 的原子拒绝臂、完整 07B 和 AC11 均为必做。

```sh
npm run lint:spec-docs
npm run lint:inventory-stage
node scripts/uat/check-e2e-ledger.mjs
npm run pm:gaps:sync
npm run pm:gaps:check
```

## 风险与回滚

- **凭据或授权断点**。拆除前由所有者吊销该卷内全部配置运维 Token，核验已有与新会话均拒绝；随后清理测试 Agent 和复制 Role。存在引用时先处理引用，以既有删除流程清理正式 Role。
- **配置数据回滚**。恢复测试语义版本、已移除 Schema 及写前启用表，再用既有业务 Agent 和原 Token 经纯 MCP 核验。若回退应用或模板，还须清理已初始化卷内条目，或仅在专用可丢弃测试项目销毁该卷。操作后核对普通问数 Token 仍可用。
- **用例前置或基线不足**。按 UAT 记具名缺口；存量卷上的历史凭据、开发桩、仅脚本计时和暂存性能跑次均不能替代所需证据。

## 浏览器验证

- 路由：/admin/roles、/admin/roles/:roleId
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9、E10
- 证据：未执行
