# 治理统计查询来源解析与快照绑定实施 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 配对实施计划／v1.0 |
| 日期 | 2026-12-19（v1.0 S2 终稿确权；v0.4-draft 2026-12-18；v0.3-draft 2026-12-18；v0.2-draft 2026-12-18；初稿 2026-12-12） |
| 稳定 ID / 台账号 | REQ-0230／无 |
| 状态 | S4.1｜开发授权已获得（2026-12-24）；运行代码与单测已交付并完成自 CR；UAT NOT RUN；Docker T1／T6 按委托人指示 SKIPPED；≠ 可上线 |
| 交付安排 | 2026-12-28 [委托人批准](../backlog/README.md#offline-20261228)保留 v0.45.0 已合入修复，专项 UAT 独立跟进，不阻断 20261228-r1 出包。Docker 验证仍暂缓 |
| 授权边界 | 委托人 2026-12-12 授权起草 Spec 套件；2026-12-18 授权修订至 v0.4-draft；2026-12-19 正式确权推进至 S2（v1.0）；2026-12-24 委托人授权 S3 运行代码开发，严格按 Spec／Plan 推进到 CR 并进入 UAT 状态，暂不进行 Docker 验证。T1／T6 Docker 本轮 SKIPPED |
| 架构对齐 | MCP §6.3 · 治理面 §2 · AUTH-06 · AR-04 · ADJ-004 · ADJ-005 |
| 验收 | 配对 Spec SC-01–SC-13；测试台 `UAT-SUITE-OPS-GOVERNANCE-QUERY-SNAPSHOT`（当前 NOT RUN） |
| 目标版本 / 优先级 | v0.45.0（本次设计计划）／P1（沿用池内；是否升 P0 待裁定，不入既有核心分母） |
| 配套 | [Spec](../specs/lucy-20261212-ops-governance-query-snapshot-spec.md) · [需求正文](../backlog/entries/REQ-0230-ops-governance-source-silent-wrong-data-without-source-name.md) · [UAT](../qa/uat/suites/ops-governance-query-snapshot/suite.md) · [起草核查记录](../reviews/2026-12-12-req0230-draft-evidence-review.md) · [首轮评审记录](../reviews/2026-12-18-req0230-spec-suite-review.md) · [S2 对抗性评审记录](../reviews/2026-12-18-req0230-s2-adversarial-review.md) · [2026-12-24 实现 CR](../reviews/2026-12-24-req0230-implementation-cr.md) |
| 本次优化计划版本 | v0.45.0 |
| 本次优化批次 | P1-C |
| 本次文档授权 | 2026-12-12 委托人批准 P0／P1 Spec 套件优化；2026-12-18 委托人授权修订至 v0.4-draft；2026-12-19 委托人正式确权推进至 S2（v1.0）并更新套件登记状态；仅文档、不实现、不构建镜像、不执行 UAT；待独立 S3 开发授权 |

## 1. 目标

消除治理查询因省略 `sourceName` 绕过物化和单代过滤的漏口，并一并封闭代码核查暴露的物理执行序（鉴权滞后于物化）、字符串筛选 `OR` 绕过风险、并发同 `requestId` 绑定键碰撞与 `ADJ-004` 双 profile 兼容缺口。唯一来源的现有合法写法自动绑定；冲突或不能证明来源时通过纯 MCP 获得按当前会话 profile 动态派生的可执行下一步；验证须有独立真值。

## 2. 开工前置

1. 终稿已确权（2026-12-19，S2 `v1.0`；合同级 `OQ-03`、`OQ-04` 已在 Spec §6 冻结）。**取得独立 S3 运行代码开发授权后**再动运行代码。
2. 确认目标版本（`v0.45.0`）与历史版本回补策略（`OQ-01`）；未知影响版本继续标未知，不据静态 tag 包含关系声称客户错数。
3. 记录 Docker 改前构建与配置指纹、KTX 版本、源名单与正式参数（`OQ-02`）。原 lab 证据和现有 `O-nosource:*` 是线索，不代替本次可追溯基线。
4. 核对 `data_schema_get`／`lucy_read_source` 对 `ops_agents.yaml` 等治理源的元数据输出，确保内部 `grain` 主键 `snapshot_id` 剥离或标注不可筛选。
5. 备妥独立真值与隔离快照库；验证 ops-evidence 已就绪。若 REQ-0235 等前置阻塞，登记具体原因，不放宽 readiness 来获得 PASS。

## 3. 实施任务（授权后）

| 顺序 | 任务 | 预计落点／边界 | 对应验收 |
|---|---|---|---|
| T1 | 改前复现与版本证据矩阵 | 真实 Docker、原始裸请求先发；冻结独立配置／审计真值和多代行证据。静态版本候选转运行结论须逐个有镜像证据 | SC-01、02、09 |
| T2 | 两段式鉴权前段、统一来源解析与严格单谓词过滤 | `webui/server/proxy/mcp-proxy.ts` 与 Lucy 适配层：拦截同时覆盖 `ADJ-004`/`ADJ-005` 规范名 `data_query_run` 与兼容别名 `lucy_query`；连接别名冲突与省略连接按 `invalid_arguments`／既有缺连接校验处理；**来源解析前先做 `lucy-ops` 连接级 Pre-parse ACL 预检**，阻断未授权身份借 `ops_governance_*` 探测源存在性；使用严格 `(connectionId, sourceName)` 解析与正式载体白名单，禁止 `extractTables`／`addTableRefsFromText` 扫描、全局唯一回退及 `lucy-ops` 上的 `inferSingleSourceQueryArgs` 兜底；结构化对象过滤沿用 `normalizeLucyFilterOp` 全算子集，字符串过滤实现严格单谓词解析（允许二元比较、`in`/`not in` 纯字面量括号列表及 `is [not] null`，拒 `OR`/`AND`/布尔分组括号/子查询/注释，保留显式源未限定单谓词筛选）；非正式载体保持既有形状错误优先；只对 `lucy-ops` 生效，不改 KTX 源码 | SC-03、04、07 |
| T3 | 细粒度鉴权前置、唯一绑定键与最终出站断言 | 调整 `mcp-proxy.ts` 物理执行序，确保完整 `authorizeAndRewrite`（含 `FORBIDDEN_QUERY_SHAPE_KEYS` 与行策略）在 `rebuildGovernanceSnapshotAtomic(database, input)` 之前完成，未授权请求零物化副作用；`governanceBindId` 改为 per-request 唯一键（`${traceId}:${randomUUID()}`）消除并发 `requestId` 碰撞；复用 `governance-snapshot.ts`、`gov-filters.ts`，上游 SQLite 查询完成或取消确认后由 `try/finally` 确定性释放绑定并与 `res.on("close")` 提前断连取消幂等协同；将顶层快照合取断言置于 `canonicalizeLucyQueryArgs`、`normalizeLucyFiltersForUpstream` 与 `applyLucyQueryForcedFilters` 之后的最终出站参数上并保持 `recheckQueryFieldExposureAfterAdaptation(args, options)`；不重做 GC | SC-01、02、05、06、07、08 |
| T4 | 稳定错误、冻结双轨工具名、读源边界与审计映射 | 落实 D4 错误信封（`originLayer: "mcp_gateway"`）与按会话 profile 动态派生工具名（`canonical`：`data_query_run`／`data_schema_get`；`legacy`：`lucy_query`／`lucy_read_source`）；四新原因码加入 `LUCY_FIXED_CODE_PREFIXES`（`audit-privacy.ts`）、审计允许列表与 `publicFailureCode`；在 `inquiry-feedback.ts` 冻结四新码为 `category: "input"`、`origin: "local"`（`OPS_EVIDENCE_GOVERNANCE_UNREADY` 保持 `"governance"`）；核查并确保 `data_schema_get`／`lucy_read_source` 不将 `snapshot_id` 暴露为可筛选字段；客户端任意位置引用 `snapshot_id` 拒绝且不回显内部 ID；不增 WebUI 页面／导航 | SC-04–07 |
| T5 | 有意义的回归与负控 | 扩现有 ops 治理集成测试／ACL 引用测试；登记必要根测试到 `root-test-registry.json`。新增用例覆盖未授权查已知源 vs 未知源错误不可区分与零物化、结构化 `contains`/`is_null` 正控、字符串 `in ('a','b')` 列表正控 vs `OR`/`AND`/布尔分组括号注入、显式源未限定单谓词筛选、字面值误判、省略连接、跨连接同名源、source／connection 别名冲突、并发同 `requestId` 绑定不互相误删、读源 `snapshot_id` 元数据边界、内部 `snapshot_id` 全字段位、注入／最终断言失败释放与双 profile 回执工具名 | SC-01–08、10–13 |
| T6 | Docker Day-0 与完整局部验收 | 先案发形状与恢复，再全源名单、局部并发（含同 `requestId` 与上游未完成前断连）与性能对照（意外错误率 0% 且暖路径增量 ≤ `max(+20%, +50ms)`）；跑次落本套件 `runs/`，更新测试台结果 | SC-01–13 |
| T7 | CR、现值与发布跟进 | 测试证据支持后按治理推进阶段；完整 Agent O1／O2／O9 三次及 `ops-askable` 回归登记到候选版本发布取证，不充作本条功能出口 | 三台账与 Release Gate |

### 测试落点与方式

- 现有 `webui/server/__tests__/ops-evidence-governance-s2.test.ts`、`ops-evidence-governance-s1.test.ts`、`kx-acl.test.ts` 及 Proxy 集成测试按 T2／T3 影响选择；开工时先确认实际文件与入口，不为草稿新增测试命令。
- 现有 `scripts/e2e/qa-regression/lib/suites/ops-stats.mjs` 只做 bare／显式对照，须额外以独立真值判定。若修订回归门，保持历史 FAIL，不改旧基线伪造修复通过。
- 故障注入限于隔离 Docker 的快照构建／绑定链，不触碰共享或客户库。先使用现有受控缝；没有可执行缝时在授权实现中设计最窄测试缝，禁止将必要用例改成 CR PASS。
- OGQS-09 在本套件内对照真实 MCP 冷暖耗时、错误率、拒绝和合法恢复。合法探针意外错误率须为 **0%**，暖路径相对同条件显式对照的 P50／均值增量不得超过 **`max(+20%, +50ms)`**（有更严预算时从严；超限须修复并复测），冷启动首呼单列物化成本；记录全部尝试与同条件指纹。`mip local` 理由：不改快照算法、缓存 key／TTL 与既有授权裁决，新增 per-query bind／release 只复用既有 `readerBindings`、无跨请求放大；系统 MIP 归版本发布。

## 4. 环境、夹具与复用

最低充分档 **lean**；复用已有 Docker／OrbStack named volume 的可用底座，小批量自建事故夹具。冷启动只在专属数据副本证明“无快照”，禁止清空共享卷；多代使用可区分的真值，固定统计窗口并排除本次查询新写审计造成的反馈。详细步骤见 [fixtures.md](../qa/uat/suites/ops-governance-query-snapshot/fixtures.md)。

所有本机启动和关闭使用 `docker compose -p <本次专属项目名> -f deploy/compose/<已选文件>.yml`；按需用受控 override 隔离端口、数据卷与凭据路径，记录实际展开结果。一次性容器用 `compose run --rm`；会话结束 `compose down` 保留 named volume。未确认弃用数据不得 `down -v`；不动保留的 debug-main 镜像标签，不默认 ensure 万表。

## 5. 验收与执行顺序

1. 改前证据：事故原始请求、独立真值、三代持久行、镜像／配置指纹与性能基线；执行不成功也记录原始错误，不掩盖分母。
2. 单测／集成测试：窄跑受影响解析、治理快照与代理路径，检查物理鉴权前置、最终出站参数的 `snapshot_id` 合取语义、并发同 `requestId` 绑定隔离与释放；必要根测试完成注册。
3. **Day-0 第一梯队（约 5–10 分钟）**：冷启动裸查询、至少三代并存、显式旧写法、拒绝及纯 MCP 恢复；不重启掩盖恢复缺陷。
4. 完整本条套件：全治理名单、正式查询形状、字符串 `OR` 与字面值负控、未授权零物化、内部筛选冲突、局部故障、并发及直接 MCP 性能对照。
5. 所有必做项实跑并在 `runs/` 留原始证据后更新 INDEX；NOT RUN／BLOCKED 均不是 PASS。本轮仅文档校验，未执行上述产品验收。

## 浏览器验证

不适用：本合同无用户可见 WebUI 表面，真实入口为纯 MCP；不以 HTTP smoke 代替 MCP 跑次。若实施新增页面／表格／错误态展示，须先修订 Spec／Plan 并补真实前台浏览器、导航至关键内容可见计时以及分列 API 耗时；涉及导航清单还须独立确认。

## 6. 完成定义

- 本轮文档出口：Spec／Plan／suite／cases／fixtures 已确权推进至 **S2（`v1.0`）**、设计冻结；需求池与五处索引、三台勾连及验收面注册一致；SC-10–13 有测试台承接槽；单文件严格形态和全仓文档门禁通过；S2 对抗性评审与确权记录落盘。尚未获 S3 运行代码开发授权。
- 未来实施出口：开发授权可追溯，SC-01–13 均有对应证据；所有合法单源主路径及拒绝恢复成交；测试台达到治理允许的通过态并有本套件跑次后才推进功能收口。性能未验证或必做阻塞不得以“主要功能正确”代替完成。
- 完整 Agent 回归和整包发布取证各自登记，不从本条局部结果推定版本可上线。

## 7. 风险与回退

| 风险 | 处理与验收 |
|---|---|
| 来源提取遗漏、把筛选值当字段，或 `parseFilterStringField` 放过 `OR` 片段 | Lucy 适配层严格单谓词解析＋严格 `(connectionId, sourceName)` 保留 unresolved；字面值、`OR` 注入与冲突负控证伪，SC-04、05 |
| 未授权请求在鉴权前触发物化或探测治理源 | 调整物理执行序使 `aclCheck` 先于 `rebuildGovernanceSnapshotAtomic`；双身份零物化负控，SC-07 |
| 并发复用 JSON-RPC `requestId` 导致提前释放仍在途绑定 | `governanceBindId` 强制使用 `${traceId}:${randomUUID()}`；同 `requestId` 并发与释放单测／UAT，SC-08 |
| 适配／行策略改写破坏顶层快照合取约束 | 在所有改写完成后的最终出站参数上执行合取断言，失败关闭，SC-05、06 |
| `v0.44+` `canonical` profile 下硬编码旧工具名导致恢复失败 | 按 `ADJ-004` 动态派生恢复工具名并双轨拦截 `data_query_run`／`lucy_query`，SC-04 |
| `gcStaleMaterializations` 不清理同 key 覆盖后的旧代行 | 仅扫描 `pointerByQueryKey` 现存条目属既有 GC 机制；本条不扩 GC 项目，SC-02/08 正确性不依赖 GC 清旧代 |
| 正确性修复增加每次构建成本 | 共用现有 key／TTL；改前改后冷暖对照、0% 意外错误率与局部报告，SC-09 |
| 运行镜像与版本推断不符 | 保留静态／动态证据列；实际镜像 digest／SHA 未绑定的对象保持未知 |

回退按既有候选构建／版本回退流程执行，不以关闭治理绑定或把用户引导到无绑定底表作为回退方案；未修复版本继续披露该风险。

## 变更记录

| 版本 | 日期 | 变更 |
|---|---|---|
| v1.0 | 2026-12-24 | 获 S3 开发授权后完成 T2–T5／T7 代码、单测与自 CR，阶段推进至 S4.1；T1／T6 Docker 与 UAT 按委托人指示暂缓，测试台保持 NOT RUN |
| v1.0 | 2026-12-19 | 委托人正式确权推进至 S2（终稿已确权），设计冻结；当时尚未进入后续开发阶段，UAT 保持 NOT RUN |
| v0.4-draft | 2026-12-18 | 按 2026-12-18 S2 复核与校正意见闭环修订：补 `ADJ-005` 架构对齐与两段式鉴权（Pre-parse 预检防未授权源探测）；区分结构化全算子与字符串单谓词（含 `in (...)` 列表与 `is [not] null`）；冻结读源工具规范名 `data_schema_get` 与 `snapshot_id` 读源元数据边界；精确表述上游 SQLite 读完／取消确认即释放绑定；补齐 `OGQS-09` `max(+20%, +50ms)` 与 0% 意外错误率数值红线；未改运行代码 |
| v0.3-draft | 2026-12-18 | 按 2026-12-18 S2 对抗性评审修订 T2–T6 与风险表：对齐 `ADJ-004` 双轨工具名与动态恢复派生；补严格单谓词字符串筛选解析、物理鉴权先于物化、`traceId+randomUUID` 唯一绑定键、禁用 `lucy-ops` `inferSingleSourceQueryArgs` 兜底、最终出站合取断言落点、冻结 `inquiry-feedback.ts` 分类映射与 `OGQS-09` 红线；披露既有 GC 覆盖旧代机制；未改运行代码 |
| v0.2-draft | 2026-12-18 | 按首轮评审修订 T2–T6：严格来源解析、连接别名冲突、非正式载体错误优先级、绑定 `try/finally` 释放、审计原因码登记、MIP local 理由与 SC-10–13 测试台承接；未改运行代码 |
| v0.1-draft | 2026-12-12 | 建立配对任务、开工前置、lean 真值夹具、Day-0、纯 MCP 验收与发布取证边界；所有实施任务未开工 |

## v0.45.0 / P1-C：四类核心用户设计增量（仅文档）

> 设计事实源：[MCP 能力体系总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §1.3–1.5／§3；职责后继 [REQ-0251](../backlog/entries/REQ-0251-ops-duty-separation-and-mcp-alignment.md)。四类是核心读者，不新增站点角色或用户画像。

**增量边界：** 随主合同进入 S2（终稿已确权、v1.0）、计划 `v0.45.0`；实施与验收步骤直接承接上述 T1–T6 与 [Spec SC-10–SC-13](../specs/lucy-20261212-ops-governance-query-snapshot-spec.md#sc-增量尚未实施尚未执行)，不另建第二套实施链，未获开发授权前不启动实现或 UAT。

| 步骤 | 本轮应形成的可审阅产物 | 执行边界 |
|---|---|---|
| P1-C-1 | 在 `fixtures.md` 完善独立 oracle 冻结规则与改前证据槽（对应 SC-10）。 | 本轮只设计；实现／跑次未启动 |
| P1-C-2 | 将每个拒绝码映射到按会话 profile 动态派生的可执行请求与 `feedback.category` 断言（对应 SC-11、SC-12）。 | 本轮只设计；实现／跑次未启动 |
| P1-C-3 | 审阅鉴权前置、最终出站参数快照合取约束和唯一绑定键生命周期（对应 SC-12、SC-13）。 | 本轮只设计；实现／跑次未启动 |
