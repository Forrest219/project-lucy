# 问询期 query-bind 失败可追溯与 Schema 漂移告警加固 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | 问询期 query-bind 失败可追溯与 Schema 漂移告警加固（MCP／审计同码关联）Spec |
| 文档类型 / 版本 | Spec（功能合同草案）／**v0.2-draft** |
| 日期 / 目标版本 | 2026-11-28（v0.2-draft 修订 2026-12-06）／拟挂 `v0.40.0` **同列车非核心跟踪**（不进 0.40 核心五道闸分母） |
| 功能编号 / 优先级 | **REQ-0128**／**P1**（不入 0.40 核心五道闸分母）。承接 [REQ-0126](lucy-20261128-semantic-query-bind-guard-spec.md) 发布期护栏与 [REQ-0167](lucy-20261202-continuous-discovery-webui-switch-spec.md) 持续感知之后的**漂移告警与问询期定位**缺口 |
| 台账号 | 无。挂常青需求池 `REQ-0128` |
| 阶段 | S1 |
| 状态 | S1｜**v0.2-draft**。2026-12-06 增量细化设计决策（D1–D6）、漂移影响联动、0.45 飞轮预留字段与初版验收矩阵（SC-01–SC-08）；终稿未确权；未获开发授权；测试台 `not_registered`；**≠ 功能合同收口；≠ UAT PASS；≠ 可上线** |
| 授权边界 | 本文件**不授权改代码**。须完成终稿确权（S2）与开发授权（S3）并补齐配对 Plan 后方可实施；不修改 `@kaelio/ktx` 上游源码；不改变导航 IA |
| 需求来源 | 委托人 2026-11-28 指示（REQ-0126 收口后补齐问询期同码追溯）；2026-12-06 对标《AtScale for AI：技术概览》v274（CoModel Schema 漂移告警 + ACE 执行前校验 Validate，防止语义漂移导致静默误报）增量优化 |
| 实施主体 | Lucy：MCP Proxy 失败归因与回显、持续感知差异 → 受影响语义资产轻量映射、审计落盘增强（`semantic_publish` 与 `access_log` 元数据扩展）。不改 KTX 源码；**不改导航 IA** |
| 配对计划 | 待升 S2 前补立 `docs/plans/lucy-20261128-query-bind-runtime-failure-trace-plan.md` |
| 测试台 | `not_registered`（升 S2 前登记） |

### Changelog

| 版本 | 变更 |
|---|---|
| v0.2-draft | 2026-12-06 增量优化：修正 v0.1 中误写为 `REQ-0126`/`0123` 的编号笔误；对标 AtScale Schema 漂移告警与执行前校验，补充持续感知（Spec 190/`REQ-0167`）→ 受影响 Overlay/口径绑定漂移清单映射（D4）、问询期同码关联与诚实边界（D1–D3）、0.45 飞轮审计字段预留（D5：`caliber_version`/`query_fingerprint`）以及初版验收矩阵 SC-01–SC-08 |
| v0.1-draft | 2026-11-28 初稿：入池＋方向登记；明确不做详细设计／不立 Plan／不改运行代码。 |

## 闭口层级

- 层级：功能合同
- 本条承诺：当底层表/列变更被持续感知（Spec 190 / `REQ-0167`）发现，或在维护期确认存在 `QUERY_BIND_*` 风险时，治理侧可只读读取受影响语义资产的结构漂移影响摘要（不自动改写语义文件）；当语义配置异常或仓侧漂移导致 `lucy_query` 问询失败时，Proxy 在失败回显与审计记录中挂载同族定位信息（`QUERY_BIND_TABLE_MISSING` / `QUERY_BIND_COLUMN_MISSING` / `QUERY_BIND_REF_UNKNOWN` + 物理对象 + 最近发布 `riskDigest`），同时严守诚实边界，绝不把 ACL/预算/探针不可达/0 行结果伪造成 `QUERY_BIND_*`。
- 本条出口：SC-01–SC-08（单测 + 本机接口夹具 + `lint:spec-docs`）。
- 不在本条出口：重做 `REQ-0126` 的 L1/L2 门禁与发布确认链；默认硬拦全部库差；自动修改 Overlay YAML；修改 `@kaelio/ktx` 上游源码；新增导航或独立页面；上线。
- 上线关系：本条收口不表示可上线。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:
- 沿用 `REQ-0126`：`queryBindRisks`、`riskDigest`、`QUERY_BIND_*`、`queryBindAcknowledged`。
- Schema Drift Impact：中文主称「结构漂移影响」。指底层库表消失或列变化后，命中已启用 Overlay / 口径绑定的受影响语义资产清单（只读告警，不等同于自动修复）。
- 机器可读字段名（`query_fingerprint`、`caliber_version`、`riskDigest`、`QUERY_BIND_*`）保持 `translate="no"`。

## 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向补偿 |
|---|---|---|---|---|---|
| P1 问数方 | MCP 失败多为上游 SQL 原文，Agent 易盲目重试消耗预算 | 确属表/列漂移导致的失败携带同族风险码与受影响对象，减少盲试 | ↑ | SC-01、SC-02、SC-06 | 非绑定类错误保持上游原样（SC-03） |
| P2 治理方 | 持续感知知道表/列变了，但不知道具体伤了哪些 Overlay/口径绑定；发布确认与问询失败两套叙事 | 直接看见漂移影响的语义资产清单，并可用同码/`riskDigest` 回查已确认风险 | ↑ | SC-04、SC-05 | 仅告警不自动删改资产（D4） |
| P3 运维方 | 审计难按 `QUERY_BIND_*` 检索历史失败与发布关联 | `semantic_publish` 与失败审计支持按风险码/`riskDigest` 关联检索 | ↑ | SC-05、SC-07 | — |
| P4 管理层 | — | 无概览／导航变更 | ＝ | 非目标 | — |

## 第一性原理检查（主路径可用性优先）

| # | 问题 | 回答 |
|---|---|---|
| 1 | 最终用户原主任务是否仍可完成？ | 是。本条为只读漂移告警与失败归因增强，绝不阻断未受影响兄弟表的合法问询（延续 `REQ-0126` 爆炸半径底线） |
| 2 | 拒绝／门禁是否有同部署逃生？ | 本条不新增硬拦；漂移仅告警与归因，管理员可通过既有编辑/发布工作台修复 |
| 3 | 验收是否同时覆盖约束与合法成交？ | 是。SC-06 明确验收坏表可定位的同时兄弟好表问询仍成功成交 |
| 4 | 是否避免宿主缺席写成 BLOCKED 冒充收口？ | 是。纯服务端/Proxy 合同与单测/接口夹具可独立完成功能闭口 |

## 1. 已核实缺口（相对 `REQ-0126` 与 `REQ-0167`）

| # | 事实 | 影响 |
|---|---|---|
| G1 | `REQ-0126` 已在 validate／publish／WebUI 确认面落盘 `QUERY_BIND_*` 与 `riskDigest` | 维护期可定位，但问询期断链 |
| G2 | 确认成交 release 可含 `queryBindAcknowledged`／`queryBindRiskDigest` | 有部分发布侧痕迹 |
| G3 | MCP／`lucy_query` 失败路径**不**发射 `QUERY_BIND_*`，亦无失败↔`riskDigest` 自动关联 | 问询期仍易盲找，Agent 反复试错烧 Token |
| G4 | `semantic_publish` 配置审计 `newSummary` **未**系统写入风险码列表 | 运维侧检索不齐 |
| G5 | Spec 190 / `REQ-0167` 持续感知已能发现「表消失 / 列数变化」，但尚未映射到具体受影响的 Overlay 与口径绑定（`REQ-0126` §1 F4 已知缺口） | 漂移可观测但不护 MCP，易演变为静默失效 |

## 2. 设计决策（D1–D6）

| 编号 | 决策 | 状态 |
|---|---|---|
| **D1** | **失败归因保守判定（Fail-Honest）**：仅当上游/执行层错误明确匹配已知表不存在、列不存在或绑定引用失效模式，且与当前 source 的发布元数据/`queryBindRisks` 交叉吻合时，才挂载 `QUERY_BIND_TABLE_MISSING` / `QUERY_BIND_COLUMN_MISSING` / `QUERY_BIND_REF_UNKNOWN` | **草案** |
| **D2** | **诚实边界（禁止误归因）**：权限拒绝（ACL/Row Policy）、问询预算耗尽、探针不可达/连接超时、语法超时及合法 0 行结果，**严禁**发射 `QUERY_BIND_*` 码 | **草案** |
| **D3** | **同码关联与发布审计补齐**：失败回显（`_meta.lucy.queryBindTrace`）与审计记录携带 `{ code, connectionId, sourceName, physicalObject, riskDigest?, caliberVersion? }`；同时在 `semantic_publish` 的 `newSummary` 中持久化已确认的风险码列表，支持运维按风险码/`riskDigest` 反查 | **草案** |
| **D4** | **持续感知 → 结构漂移影响只读映射**：当持续感知快照检出「已消失表」或「列数变化」时，按需计算受影响的已启用 Overlay 与口径绑定列表（标注 `driftImpact: { affectedSources, affectedBindings }`）供现有 API/发布工作台读取；**禁止**自动改写 Overlay、**禁止**连坐熔断未受影响兄弟表 | **草案** |
| **D5** | **面向 0.45 飞轮的非破坏性审计预留**：在本条涉及的 Proxy 审计元数据写入路径中，顺手预留规范化逻辑查询指纹 `query_fingerprint`（去明文参数哈希）与口径版本 `caliber_version` 字段位，为 0.45 P1-1 Certified Query 语义记忆与 P1-3 Canary 错题回流提供零迁移成本底座 | **草案** |
| **D6** | **不改 KTX、不加新页面、不扩 0.40 核心分母**：全部逻辑落在 Lucy Proxy 与服务端只读投影层，不改 `@kaelio/ktx`，不新增导航 IA | **草案** |

## 3. 核心流程（伪代码）

```text
# 1. 持续感知快照更新后的只读漂移影响映射（D4）
function computeDriftImpact(diffSnapshot, enabledOverlays, caliberBindings):
  missingTables = diffSnapshot.disappearedTables
  changedCols   = diffSnapshot.columnCountChangedTables
  affectedSources  = enabledOverlays.filter(o => o.physicalTable in (missingTables ∪ changedCols))
  affectedBindings = caliberBindings.filter(b => b.source in affectedSources)
  return { affectedSources, affectedBindings }  # 只读标注；不自动改文件、不熔断兄弟表

# 2. 问询期失败同码归因与审计预留（D1/D2/D3/D5）
function onLucyQueryFailure(err, ctx):
  auditMeta = {
    query_fingerprint: canonicalQueryFingerprint(ctx.normalizedArgs),  # D5 去明文哈希
    caliber_version: ctx.pinnedCaliberVersion ?? null                  # D5
  }
  if isNonBindFailure(err):  # ACL / budget / timeout / probe unreachable / 0-row
    return keepUpstreamErrorHonest(err, auditMeta)  # D2 严禁伪造 QUERY_BIND_*

  matched = classifyQueryBindError(err, ctx.sourceMeta, ctx.latestReleaseRisks)
  if matched:
    trace = {
      code: matched.code,                  # QUERY_BIND_TABLE_MISSING / COLUMN_MISSING / REF_UNKNOWN
      connectionId: ctx.connectionId,
      sourceName: ctx.sourceName,
      physicalObject: matched.objectName,
      riskDigest: ctx.latestReleaseRisks?.riskDigest ?? null
    }
    return attachQueryBindTrace(err, trace, auditMeta)  # D3
  return keepUpstreamErrorHonest(err, auditMeta)
```

## 4. 验收标准（SC-01–SC-08）

| ID | 断言 | 证据形态 |
|---|---|---|
| SC-01 | 底层物理表被删导致 `lucy_query` 失败时，响应 `_meta.lucy.queryBindTrace` 与审计记录携带 `QUERY_BIND_TABLE_MISSING`、物理表名及最近 `riskDigest`（若有） | 单测 + 接口夹具 |
| SC-02 | 底层列被删/改名导致 `lucy_query` 失败时，携带 `QUERY_BIND_COLUMN_MISSING` 及对应字段名 | 单测 + 接口夹具 |
| SC-03 | ACL 拒绝、行策略拒绝、预算耗尽、连接超时与 0 行成功结果均**不**发射 `QUERY_BIND_*` 码 | 单测 |
| SC-04 | 持续感知快照出现表消失/列变化时，`computeDriftImpact` 准确列出受影响的已启用 Overlay 与口径绑定，且不修改磁盘 YAML | 单测 |
| SC-05 | `semantic_publish` 审计 `newSummary` 持久化风险码列表；支持按 `riskDigest` 或风险码关联检索发布与问询失败记录 | 单测 |
| SC-06 | 爆炸半径底线：某表因漂移触发 `QUERY_BIND_TABLE_MISSING` 时，同 Schema 下未变更的兄弟好表 `lucy_query` 仍正常成交 | 接口夹具 |
| SC-07 | 审计元数据包含非明文 `query_fingerprint` 与 `caliber_version` 预留字段，不含用户过滤明文值 | 单测 |
| SC-08 | `lint:spec-docs` 退出码 0 | 门禁 |

## 5. 非目标

- 不重做 `REQ-0126` 已收口的 L1/L2 发布确认链。
- 不自动修改 Overlay YAML 或自动禁用受影响表。
- 不默认把全部上游 SQL 语法/执行错误重写为 `QUERY_BIND_*`。
- 不修改 `@kaelio/ktx` 上游源码，不新增导航页面。

## 6. 关联

- 上游护栏：[REQ-0126 语义配置与 MCP 问询绑定护栏 Spec](lucy-20261128-semantic-query-bind-guard-spec.md)（S5.func）
- 持续感知：[REQ-0167 持续感知 WebUI 开关 Spec](lucy-20261202-continuous-discovery-webui-switch-spec.md)（S4）· Spec 190
- 演进路线图：[Lucy AI 准确率飞轮演进路线图（P1 0.45 / P2 0.50+）](../roadmap/lucy-20261206-ai-accuracy-flywheel-roadmap.md)（0.40 预留字段与 P1-3/P1-4 前置）
