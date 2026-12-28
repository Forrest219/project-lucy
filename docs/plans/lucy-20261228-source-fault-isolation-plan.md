# REQ-0343 语义源单表故障隔离（坏表不影响同连接健康表） Plan

| 字段 | 内容 |
|---|---|
| 文档类型 | 实施 Plan |
| 版本 / 日期 | v0.1-draft / 2026-12-28 |
| 稳定 ID | `REQ-0343` |
| 需求台 | [REQ-0343](../backlog/entries/REQ-0343-source-fault-isolation.md) · 目标版本 `—`（上线版本待定） |
| 配对 Spec | [lucy-20261228-source-fault-isolation-spec.md](../specs/lucy-20261228-source-fault-isolation-spec.md) |
| 适用域 | 产品取舍、架构 |
| 对齐依据 | [需求正文](../backlog/entries/REQ-0343-source-fault-isolation.md) · [配对 Spec](../specs/lucy-20261228-source-fault-isolation-spec.md) |
| 架构对齐 | MCP §6.3 · AUTH-02 · AUTH-06 · 治理面 §2 |
| 状态 | S1｜v0.1-draft，待独立评审与终稿确权；未授权实现；未改运行代码；≠ 可上线 |
| 授权边界 | 仅方案起草与评审；未获委托人开发授权前不得修改运行代码；上线版本待定 |
| 验收 | 按配对 Spec `SC-01`–`SC-06` 与后续 UAT 套件验收；功能合同收口 ≠ 可上线 |
| 输出位置 | `docs/plans/lucy-20261228-source-fault-isolation-plan.md` |

## 目标

在 Lucy + KTX 执行链路建立**单源故障隔离**：某一张语义源（manifest 条目或 per-table overlay）在配置加载、合并、编译或查询阶段失败时，只影响该源；同连接其他健康源仍可列目录、读源、问数和授权；修复或删除坏源后无需重启即可恢复。目标版本待定，先完成 S1 评审与 S2 确权；不在本条中扩展写前预检范围。

## 产品取舍

任务：治理方接入或维护某张表时出现配置/编译/查询错误；问数方与治理方受影响的只是该表，同连接其他健康表仍须可查数、读源与授权。
取舍：不让单源错误扩散为连接级失败；坏源按来源级冻结并显式暴露可核对原因，健康源继续服务，修复/删除后无需重启恢复；写前预检另案，不用预检替代运行期隔离。
可验证结果：SC-01–SC-06 验证坏源被隔离时不拖垮同连接健康表、管理端可定位坏源、修复后可恢复且无坏源时行为不变。

## 开工前置

1. 配对 Spec 与 Plan 完成独立评审（可用 `tl`/glm-5.4）并获委托人终稿确权与开发授权。
2. 复现证据固定：本机/隔离 Docker 用真实 KTX 0.16.0 复现“单表坏 overlay 导致整连接失败”；记录现场残留 overlay 可通过既有 `GET /api/semantic-assets/overlays` 观察。
3. 若采用 KTX 构建期补丁：先确认受支持 KTX 版本白名单、锚点唯一性、补丁幂等与单测方案，并确认继续并行提交上游 PR（按 `docs/governance/ktx-and-semantic-layer.md`）。
4. 实施从最新 `origin/main` 另开短分支，不混入当前工作树未提交 docs 改动；变更前运行基线单测。

## 实施步骤

| 步骤 | 内容 | 预期产出 | 关联验收 |
|---|---|---|---|
| T0 | 基线与复现：在真实 KTX 0.16.0 上复现“单表坏 overlay 拖垮整连接”；记录 Luci 控制面 `acl.ts` 全局 `compileError` 现状与现有 overlay 列表/删除 API 行为 | 可重复的失败基线、故障注入夹具 | 前置 2、SC-01/SC-03 基线 |
| T1 | KTX 执行层隔离：`loadSingleConnectionSourceRecords` 等入口按文件/来源捕获错误并向调用方返回来源级错误；坏源跳过，健康源继续加载与查询。上游 PR 优先；如镜像先落地，按构建期补丁例外实现并登记 | 可对照的 KTX 补丁/PR、单测、`root-test-registry.json`（如走补丁） | SC-01、SC-03 |
| T2 | Lucy 控制面 source map/ACL：来源级错误集合与健康 source 共存；只有根配置/基础设施失败才设置连接/全局 `compileError`；角色/行策略编译不因坏源整体失败 | 编译层单测、故障注入测试 | SC-02、SC-03、SC-06 |
| T3 | 读取与查询路径：`read-source-resolution`、`query-guardrails`、`lucy_catalog`、`lucy_read_source`、`lucy_query` 对坏源返回来源级错误；健康源无回归；错误载荷带安全码与连接/来源/文件/字段 | API/MCP 路径测试与错误载荷断言 | SC-01、SC-04、SC-06 |
| T4 | 可观测与恢复：`health`/诊断提供来源级错误清单；复用 `GET /api/semantic-assets/overlays` 与 DELETE API 显示异常/孤儿并支持清理；修复/删除后自动重验、无需重启 | 诊断字段、管理读模型、重验测试 | SC-04、SC-05 |
| T5 | 验证与收口：建 UAT 套件，按真实 Docker + 真实 MCP 执行 Day-0，覆盖坏源隔离与健康源主路径；更新三台账与收口记录 | UAT suite/run、收口记录、门禁结果 | SC-01–SC-06 |

## 验收

- `SC-01`–`SC-06` 全部有自动化与真实进程证据（单测/组件 + 隔离 Docker + 真实 MCP/API）。
- 必做故障注入：同一连接 2+ 健康表 + 1 张坏 overlay；坏 manifest 条目/重复 source；坏表存在时健康表目录/读源/问数与角色授权均正常；删除或修复坏文件后无需重启恢复。
- 合法路径验收：无坏源时行为不变；坏源只影响命中该源的请求；错误响应保留安全码、连接/来源/文件/字段且不泄漏 SQL/行数据/凭据。
- `npm run lint:spec-docs`、`npm run lint:spec`、`npm run lint:inventory-stage`、`npm run lint:e2e-ledger`、`npm run lint:spec-suite` 通过；按 MIP 分级完成局部/专项对照（若 S2 评审判定触及核心链路）。

## 完成定义

- Spec 已按功能合同收口（SC-01–SC-06 全部通过，测试台有 `PASS` 或经批准的 `PASS WITH GAP` 跑次与落盘报告）。
- 开发台、测试台与常青需求池状态镜像一致；收口记录写入 `docs/reviews/`；如有上线版本，再由版本负责人挂入对应 `docs/releases/*-scope.md`。
- 不在本条中的事项（写前预检、自动清理、导航变更等）有明确去向（另案或明确不做），不冒充已交付。

## 风险

| 编号 | 风险 | 缓解/止损 |
|---|---|---|
| R-01 | KTX 构建期补丁与上游版本漂移 | 版本白名单 + 锚点唯一性检查 + 构建失败即停 + 单测 + 上游 PR 合入后撤补丁；补丁登记 `root-test-registry.json` |
| R-02 | 触及执行层共享路径，可能影响健康请求性能/语义 | 先按 Direct/局部 MIP 评估；只读缓存健康与冻结映射；S2 独立评审检查影响面 |
| R-03 | Lucy 控制面仍有其他 `compileError` 放大点未覆盖 | 清单化扫描全部权威消费方（`acl.ts` / `query-guardrails.ts` / `read-source-resolution.ts` 等）并纳入回归测试 |
| R-04 | 来源级错误信息暴露敏感内容 | 只用安全码 + 连接/来源/文件/字段/校验项；沿用现有审计脱敏与隐私规则 |
| R-05 | 上线版本不确定导致排期漂移 | 保持目标版本 `—`，S2/S3 前由委托人决定挂车；不因版本未定而擅自改运行代码 |
