# 问询期 query-bind 失败可追溯与 Schema 漂移告警加固 实施 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 实施计划（Plan）／**v0.4-draft** |
| 本次优化计划版本 | v0.45.0 |
| 本次优化批次 | P1-B |
| 本次优化授权边界 | 2026-12-12 委托人批准套件文档优化及计划标记。本次 P1-B 增量仅获 Spec／Plan 文档授权，不授权本增量开发、配置写入或 UAT；既有授权与证据仅覆盖原范围，不能推定本差集已实现。 |
| 日期 / 功能编号 | 2026-12-06／**REQ-0128**（P1，拟挂 `v0.40.0` 同列车非核心跟踪，不入 0.40 五道闸分母；锁仓未完自动滑入 `0.45`） |
| 状态 | S1｜**v0.4-draft**。与配对 Spec 同码镜像；草案，终稿未确权，未获开发授权，测试台 `not_registered`（升 S2 前补登记）；**准入硬门禁**：0.40 波次 1 四条底座测试台全绿前不发开发授权；**≠ 功能合同收口；≠ UAT PASS；≠ 可上线** |
| 授权边界 | **不授权改动任何运行代码**。须满足：① 0.40 波次 1 四条底座（`REQ-0171/0161/0172/0173`）测试台脱离 `FAIL/BLOCKED` 全绿；② 补登记测试台套件并获终稿确权（S2）；③ 委托人另发开发授权（S3）。不修改 `@kaelio/ktx` 上游源码；不改变 WebUI 页面与主导航 IA |
| 验收 | 配对 Spec `SC-01`–`SC-07` 全部具备自动化单测／接口夹具证据；`npm run lint:spec-docs` 退出 0 |
| 配对 Spec | [lucy-20261128-query-bind-runtime-failure-trace-spec.md](../specs/lucy-20261128-query-bind-runtime-failure-trace-spec.md)（v0.4-draft） |
| 关联 | [需求正文](../backlog/entries/REQ-0128-query-bind-runtime-failure-trace.md) · [前序 REQ-0126](lucy-20261128-semantic-query-bind-guard-plan.md) · [持续感知 REQ-0167](lucy-20261202-continuous-discovery-webui-switch-plan.md) |

## v0.45.0 P1-B 优化设计（2026-12-12）

- 计划版本：**v0.45.0**；批次：**P1-B**；文档版本：**v0.4-draft**。2026-12-12 委托人批准套件文档优化及计划标记。本次 P1-B 增量仅获 Spec／Plan 文档授权，不授权本增量开发、配置写入或 UAT；既有授权与证据仅覆盖原范围，不能推定本差集已实现。
- 现值与历史边界：阶段保持 S1，原底座准入、终稿／开发授权、测试台待登记与 SC-01–SC-07 保留。本次只设计责任归属与下一步，不主张线上漂移归因已实现。
- 设计依据：[MCP 能力体系总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §1.3–1.5、§3。既有四画像定义不变，下表是故事／异议与本条差集的映射，不表示新增角色权限。

### 四类核心用户与故事／异议

| 核心用户 | 总纲场景 | 本条收益与边界 | 增量验收 |
|---|---|---|---|
| CIO | STORY-02／CIO-04 | 归因可信，不把权限拒绝说成数据缺失。 | SC-08／SC-09 |
| 系统运维 | STORY-01／STORY-06／SYS-04 | 技术故障与口径修复分清，不需获全库排障。 | SC-08／SC-09 |
| 数据部门 Ops | STORY-03／OPS-02／OPS-03 | 据来源、激活版本及风险定位，不重建全库。 | SC-08／SC-10 |
| Explorer | STORY-07／EXP-03／EXP-04 | 失败不冒充零，兄弟来源可答，修复后原问题继续。 | SC-09／SC-10 |

### Before／After 与工具边界

| 维度 | Before：原设计 | After：本次拟优化设计 |
|---|---|---|
| 任务与成本 | 原合同有物理错误／已激活 sourceMeta 交叉归因和审计同码关联；收到 QUERY_BIND_* 后仍可能不知应重试、申请权限或交数据负责人修复。 | 证据吻合才归因表／列／引用缺失，附请求与版本依据，说明治理／运维接手部分；权限、预算、超时和合法零行保持原语义及下一步。恢复后原身份原问题可成交，未受影响来源不连坐。 |
| 工具与协议 | 保留本文件原工具、参数及历史实现范围。 | 归因是 query／诊断信封横切能力，不新增强制“查漂移”步骤。新旧名保留原调用、规范能力、request_id 和版本关联，别名不改错误类别、不对无权身份扩泄内部对象。 |

### 计划步骤与验收设计（本轮仅文档）

1. **本轮文档**：冻结 [主 Spec](../specs/lucy-20261128-query-bind-runtime-failure-trace-spec.md) v0.4-draft 的 SC-08–SC-10 差集与四用户收益，执行单文件严格文档校验，不启动实现／UAT。
2. **后续前置**：本增量终稿确权、具体开发与测试授权、测试台差集登记另行完成。计划版本不代替授权，不取消旧前置与暂停。
3. **后续顺序**：先冻结错误类别、证据、责任和 next_step 对应表，核对已激活版本与历史不重解释；未来获授权后改最窄归因／响应，局部 Day-0 正反样本，再按原合同验修复后原身份成交。
4. **后续收口**：原 SC 与差集分列，保存候选、身份、输入、终态和独立对照；旧单测、旧跑次和文档 lint 均不能代填新差集。

| 新增验收 | 未来证据／检查设计 | 本次事实 |
|---|---|---|
| SC-08 | 证据／关联／责任矩阵 | 未执行；主 Spec 同号 |
| SC-09 | 非漂移负例及原语义 | 未执行；主 Spec 同号 |
| SC-10 | 局部故障／修复／成交 | 未执行；主 Spec 同号 |

### 最低充分夹具与复用

lean；复用 Docker named volume，少量受影响表、兄弟好表、受限身份及列改名／删一加一。权限／预算／连接／零行沿原接口或单测夹具分列。无规模前置、不重灌、不强制浏览器；未来纯 MCP 成交与原接口回执并证。 水位只引用 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)。未来 Compose 须显式项目名，一次性容器 `run --rm`，结束 `down` 保留可复用卷。本批不启容器、不生成运行证据。

### 完成定义与风险边界

本轮完成仅表示 REQ-0128 的 Spec／Plan 差集、四用户收益、验收和夹具设计可 review，严格文档校验有结果；不表示实现、UAT 或上线完成。原状态与授权段只描述原范围。防止将旧授权扩大为本差集、用工具数替代任务收益、或让合法用户无可达下一步。

文档修订记录：2026-12-12，配对文档同步至 v0.4-draft，计划 v0.45.0／P1-B；阶段、旧授权和暂停不变，本次仅文档。


## 1. 目标

在不改动 `@kaelio/ktx` 上游源码、不改变 WebUI 页面与导航 IA、且不向审计表盲加未冻结物理列的前提下，补齐 `REQ-0126` 发布期护栏与 `REQ-0167` 持续感知之后的运行时闭环：① 让 `table-diff`（粗粒度）与 `table-structure-diff`（列级精确，覆盖列改名）纯内存只读输出受漂移影响的已激活 Overlay 与口径绑定摘要；② 让 `lucy_query` 在遭遇带病发布或**发布后线上突发删表/改列**失败时，在 `_meta.lucy.queryBindTrace` 与审计记录中准确挂载 `QUERY_BIND_*`（及可选 `riskDigest`），同时确保非绑定错误零伪造、兄弟好表问询零连坐。

## 2. 开工前置

1. **0.40 核心让路硬门禁**：波次 1 四条核心底座（`REQ-0171`、`REQ-0161`、`REQ-0172`、`REQ-0173`）测试台全部脱离 `FAIL/BLOCKED` 转为 `PASS`。
2. **测试台与术语前置**：升 S2 前在 `docs/qa/uat/INDEX.md` 与 `docs/governance/e2e-ledger.md` 登记非 WebUI 验收套件；实施前将「结构漂移影响（Schema Drift Impact）」补入 `webui/docs/00-product-terminology-standard.md`。
3. **确权与授权**：配对 Spec `v0.4-draft` 获终稿确权（S2），原合同与 P1-B 差集分别列明范围，并另获委托人明示开发授权（S3）。

## 3. 任务分解

### Task 1：双层结构漂移影响纯内存只读投影（TDD）
- **目标文件**：`webui/server/semantic-query-bind.ts`（或独立只读辅助模块）、`webui/server/admin/live-discovery.ts` 及单测。
- 为 `GET /api/connections/:connId/table-diff` 挂载粗粒度只读 `driftImpact`（区分 `missing` 表确定影响与 `columnCountChanged` 疑似影响）；为 `GET /api/connections/:connId/table-structure-diff` 挂载列级精确 `driftImpact`（比对实时列集合与已激活 Manifest / Overlay 非派生列，精准捕获列改名与删一加一引发的 `QUERY_BIND_COLUMN_MISSING` 及关联口径绑定），确保零磁盘 YAML 写入（覆盖 `SC-04`）。

### Task 2：发布审计风险码补齐与问询期失败同码归因（TDD）
- **目标文件**：发布审计写入处、`webui/server/proxy/mcp-proxy.ts`、`webui/server/proxy/audit.ts`（仅复用既有列与 JSON 元数据，不加未冻结物理列）及单测/接口夹具。
- 在 `semantic_publish` 配置审计 `newSummary` 持久化已确认风险码列表与 `riskDigest`（覆盖 `SC-05`）。
- 在 `lucy_query` 错误处理路径对照当前已激活 `sourceMeta` 匹配缺失物理表/列：命中时在 `_meta.lucy.queryBindTrace` 与审计元数据挂载 `{ code, connectionId, sourceName, physicalObject, riskDigest: matchedDigest ?? null }`（覆盖带病发布与发布后突发漂移双场景 `SC-01`、`SC-02`）；严格排除 ACL/行策略/字段暴露/预算/超时/0 行（`SC-03`），验证同 Schema 兄弟好表正常成交（`SC-06`）。

### Task 3：门禁核验与 Day-0 快速回归
- 执行单测、接口夹具、`npm run lint:spec-docs`（`SC-07`）、`npm run lint:terminology` 与纯 MCP Day-0 场景验证。

## 浏览器验证

不适用：本 Plan 对应配对 Spec 的交互合同豁免，不新增或修改任何用户可见 WebUI 表面，默认不做浏览器测试。

## 4. 验收

- 配对 Spec `SC-01`–`SC-07` 逐条通过单测、本机接口夹具与文档门禁校验。
- 发布后模拟删表与列改名（列数不变）两条核心路径均有确定性自动化回归断言，且兄弟好表零误伤。

## 5. 完成定义

- 全部 `SC-01`–`SC-07` 通过，测试台跑次证据归档，获收口确认后升 `S5.func`。
- 若 `v0.40.0` 五道闸达标锁仓时本条尚未达 `S5.func`，自动无损解绑转入 `v0.45.0`，绝不阻断 `0.40` 发版。
- 本条功能合同收口不表示可上线。

## 6. 风险

| 风险 | 缓解 |
|---|---|
| 多数据库方言报错文案差异导致误判非绑定类 SQL 错为 `QUERY_BIND_*` | D1/D2 强制要求上游报错特征与已激活 `sourceMeta` 声明对象名双重吻合，不确定时一律保守透出原错误（`SC-03`） |
| 后台轮询 `table-diff` 仅统计列数导致用户误以为无列漂移 | D4 显式标记 `precision: "table_and_column_count"`，由 `table-structure-diff` 承担列改名精确检出（`SC-04`） |
| 抢占 `0.40` 波次 1 排障带宽 | 开工前置第 1 条硬绑定波次 1 测试台全绿准入 |
