# 发布权威可观测与恢复 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | 发布权威可观测与恢复 Spec |
| 文档类型 / 版本 | 产品功能合同（事故修复；发布权威保护／只读判定／手动重建索引状态／影响核对原因）／**v1.0** |
| 日期 / 目标版本 | 2026-12-09／待委托人裁定 |
| 功能编号 / 优先级 | **REQ-0225**／**P0（事故修复；不入既有核心分母）** |
| 阶段 | S5 |
| 状态 | S5｜v1.0 功能合同已收口（2026-12-09）；事故修复授权与开发授权已获得；提交 `ae11df4f`；测试台 PASS（[补证跑次](../qa/uat/suites/publish-authority-observability-and-recovery/runs/2026-12-09-cursor-pao-remeasure/report.md)；原 Day-0 因证据不足已 FAIL）；[收口记录](../reviews/2026-12-09-req0225-s5-closure-record.md)。启动横幅／P3 UI 不在本批出口。≠ 可上线 |
| 收口范围 | SC-01–SC-08／PAO-R0／01–08；不含启动横幅、P3 管理侧 UI、客户现网恢复、可上线 |
| 测试台 | [UAT-SUITE-PUBLISH-AUTHORITY-OBSERVABILITY](../qa/uat/suites/publish-authority-observability-and-recovery/suite.md)（INDEX **PASS**） |
| 需求来源 | 委托人 2026-12-09 事故修复授权；[现场报告交叉验证记录](../reviews/2026-12-09-hive-partition-detail-field-investigation.md) §8–§12（lab E9／E10／P8）；需求正文 [REQ-0225](../backlog/entries/REQ-0225-publish-authority-observability-and-recovery.md) |
| 实施主体 | `webui/server/semantic-assets.ts`（`appendReleaseRecord` 基线保护）、`webui/server/index.ts`（`GET /api/semantic-assets/publish-authority`；手动重建索引写 `activationStatus`／`semanticExecutionStatus`）、`webui/server/publish-impact.ts`（基线快照缺失原因）、`webui/docs/03-api-spec.md` |
| 实施计划 | [Plan](../plans/lucy-20261209-publish-authority-observability-and-recovery-plan.md) |
| 需求正文 | [REQ-0225](../backlog/entries/REQ-0225-publish-authority-observability-and-recovery.md) |

### Changelog

| 版本 | 变更 |
|---|---|
| v1.0 | 2026-12-09 事后补齐套件；Day-0 证据不足曾撤回 S5；同日补证跑次 PASS 后收口至 S5。启动期自检横幅（P3 界面形态）不在本批出口。 |

## 闭口层级

- 层级：功能合同
- 本条承诺：合法升级与日常 Manifest／重建索引 churn 不得静默挤掉「基线所指发布」证据；管理侧可用只读接口看到发布权威结论、原因与恢复动作（不自动恢复）；手动重建索引成功后不再一律显示「生效状态待确认」，且无度量／描述变化时写齐执行层确认，使触及语义层的发布权威可再次证明；基线快照缺失时给出可操作原因，并为被阻断者指明全量重建索引逃生。
- 本条出口：SC-01–SC-08（自动化＋Docker／API／MCP Day-0）；必做 UAT 套件实测通过后方可主张功能合同收口。
- 不在本条出口：启动期自检横幅／管理侧 UI 入口（P3 界面形态，另案）；放宽 `readPublishAuthority` fail-closed；自动执行 reindex 或启动时改基线；证据链第 8 步改为逐源判定（另案）；REQ-0212 面向 Agent 的拒绝文案／`next_step`（P4／P5）；REQ-0228 读面投影；客户现网运维恢复操作本身；WebUI 导航／浏览器必做臂；客户 amd64 出包。
- 上线关系：本条收口不表示可上线。

## 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | **问数面**：升级／Manifest churn 后无度量明细被 fail-closed，且管理侧与 MCP 都不说明原因。**报告面**：未触碰 | **问数面**：基线证据不被挤出；手动重建索引可重新证明权威后明细可用。**报告面**：未触碰 | P1·问数面 ↑／P1·报告面 ＝ | `SC-01`、`SC-05`、`SC-07` | — |
| P2 治理方 | **语义口径面**：影响范围核对把「快照缺失」报成「无法解析」。**权限授权面**：未触碰 | **语义口径面**：快照缺失给出可操作原因与全量重建索引指引，仍阻断无证据提交。**权限授权面**：未触碰 | P2·语义口径面 ↑／P2·权限授权面 ＝ | `SC-06` | — |
| P3 运维方 | **交付运维面**：升级后不知权威是否证明。**运行观察面**：历史一律「生效状态待确认」；权威失败只表现为问数侧不可用 | **交付运维面**：只读权威接口给出结论／原因／恢复动作。**运行观察面**：成功手动重建索引写确认态 | P3·交付运维面 ↑／P3·运行观察面 ↑ | `SC-02`、`SC-03`、`SC-04` | 启动横幅另案；本批靠 API |
| P4 管理层 | **口径质量面**：升级后明细静默不可用影响对外叙事。**业务结果面**：未直接触碰 | **口径质量面**：合法主路径在 churn 后仍可证明权威。**业务结果面**：未直接触碰 | P4·口径质量面 ↑／P4·业务结果面 ＝ | `SC-01`、`SC-07` | — |

## 第一性原理检查（主路径可用性优先）

| # | 问题 | 回答 |
|---|---|---|
| 1 | 本条生效后，最终用户（含纯 MCP）原先能完成的主任务是否仍能完成？ | 是。不放宽 fail-closed；修复的是「合法 churn 把证据挤掉／重建索引后仍不证明」导致的主路径无逃生不可用。 |
| 2 | 若增加拒绝／门禁，逃生或钉选路径是否在同一部署实况下可执行且纳入必做 UAT？ | 本条不新增拒绝。逃生仍是「同步索引／全量重建索引」；只读接口明示该动作；UAT 覆盖「>100 条 churn 后仍 proven」与「grain-only 重建索引后 proven」。 |
| 3 | 验收是否同时覆盖「约束触发」与「合法路径成交」？ | 是。`SC-06`／`SC-07` 验约束仍阻断无证据路径；`SC-01`／`SC-03`／`SC-05` 验合法路径仍可证明并成交。 |
| 4 | 是否避免把「宿主缺席／凭据缺席」记成用例前置 BLOCKED？ | 是。权威读接口与保留／重建索引路径在本机 Docker／API 自备；MCP 臂用既有问数令牌。宿主缺席不影响 API 臂。 |

---

## 1. 关键设计裁决（D1–D8）

| 编号 | 裁决 | 失败边界与约束 |
|---|---|---|
| **D1 基线保护（P1）** | `appendReleaseRecord` 截断时，除幂等保留期发布外，**额外保护基线所指 `releaseId`**；基线不可读则**跳过截断**，不得冒险挤出权威证据。保护集仍有上限语义：只钉住基线所指那一条，不无限增长历史。 | 不放宽 `readPublishAuthority`；基线所指记录缺失仍 fail-closed 为 `release_missing`。 |
| **D2 上传不挤出（P2）** | Manifest 上传仍可追加记录并挤出**非保护**历史；权威证据靠 D1 保留。不另建「上传记录分库」为本批出口。 | 历史可见深度变浅不属阻断项。 |
| **D3 只读权威接口（P3）** | 暴露 `GET /api/semantic-assets/publish-authority`：`proven` 时返回 `state`＋`generation`；未证明时返回 `state=unavailable`、`reason`、固定 `action=run_sync_index` 与中文 `hint`。**只判定与提示，不自动恢复、不改基线。** 启动期自检横幅不在本批。 | 发布记录列表接口只返回指定记录，**不能**代替本接口证明问数侧基线权威（与 REQ-0228 读面分工一致）。 |
| **D4 手动重建索引激活态（P6）** | 手动重建索引成功且准入对齐／OPEN 后，写 `activationStatus=confirmed`，历史不再一律「生效状态待确认」。 | 索引失败或不对齐时不得写 confirmed。 |
| **D5 影响范围核对（P7）** | 基线 digest 存在但快照 blob 缺失时，原因写「历史快照已缺失…可…全量重建索引…」；`blocking=true`。不得再报「表语义文件无法解析」。真正解析失败仍用原解析失败文案。 | 仍阻断无证据提交；不自动恢复。 |
| **D6 执行层确认（P8）** | 手动重建索引在无度量／描述变化时写 `semanticExecutionStatus=confirmed`（与正式发布 REQ-0183 同口径），避免触及 `semantic-layer/` 的记录卡在 `execution_view_unconfirmed`。 | 有度量／描述变化时仍走既有执行层装载路径，不在本条改写。 |
| **D7 fail-closed 不变** | 不把「基线缺失」改成 fail-open；不在启动时偷偷改基线；不自动 reindex。 | 合法恢复动作由运维／管理员显式执行。 |
| **D8 非本批** | 证据链第 8 步「发布级全局判定」收窄为逐源；启动横幅／P3 UI；REQ-0212 P4／P5 Agent 文案。 | 已登记未改；另案裁定。 |

---

## 2. 核心流程（伪代码）

```text
// appendReleaseRecord — 截断时保住基线证据（D1）
function appendReleaseRecord(projectRoot, record):
  combined = sidecar.records without same id + record
  protected = liveIdempotencyReleaseIds(projectRoot)   // 读失败 → 跳过截断，整表写回
  baselineId = readPublishBaseline(projectRoot)?.releaseId  // 读失败 → 跳过截断
  if baselineId: protected.add(baselineId)
  visible = combined.slice(-MAX_RELEASE_RECORDS)        // 现行 100
  extras = combined.filter(id in protected and not in visible)
  writeSidecar(extras + visible)

// GET /api/semantic-assets/publish-authority — 只读（D3）
function getPublishAuthority():
  v = readPublishAuthority(projectRoot)
  if v.state == "proven": return { ok, data: { state:"proven", generation } }
  return { ok, data: { state:"unavailable", reason, action:"run_sync_index", hint } }
  // 无副作用：不写 baseline、不触发 reindex

// 手动重建索引成功路径（D4／D6）
on manualReindexSuccessAndAdmissionOpen(historyRecord, executionSets):
  updateReleaseRecord(id, { activationStatus: "confirmed" })
  if executionSets.changed empty and executionSets.described empty:
    updateReleaseRecord(id, { semanticExecutionStatus: "confirmed" })
  // 随后既有 baseline CAS／消费证据路径不变

// 影响范围核对（D5）
if change.baselineDigest and readPublishBlob(digest) == null:
  unresolved(blocking=true, reason="生效基线对应的历史快照已缺失…全量重建索引…")
  // 不得走「表语义文件无法解析」分支
```

---

## 3. 验收标准（SC-01–SC-08）

| 编号 | 验收条款 | 验证方式 |
|---|---|---|
| **SC-01** | 同步索引使权威 `proven` 后，再追加 >100 条不推进基线的发布记录，`GET …/publish-authority` 仍为 `proven`（不得出现 `release_missing`）。 | 单测 `api.semantic-assets.publish-authority-status`＋Docker API |
| **SC-02** | 无基线时接口返回 `unavailable`＋可枚举 `reason`＋`action=run_sync_index`＋含「同步索引」的 `hint`；连续两次 GET 不创建基线、不改变状态。 | 单测＋Docker API |
| **SC-03** | 成功同步索引后接口为 `proven`，且带数值 `generation`。 | 单测＋Docker API |
| **SC-04** | 手动重建索引成功且准入对齐后，该发布记录 `activationStatus=confirmed`。 | 单测 `api.semantic-assets.reindex` P6＋Docker API |
| **SC-05** | 仅 grain／无度量描述变化的导入后手动重建索引，发布权威仍／再次 `proven`（执行层确认写齐）。 | 单测 reindex grain-only＋Docker API；MCP 明细臂可选复核 |
| **SC-06** | 基线 digest 指向缺失快照时，影响范围核对原因含「历史快照已缺失」与「全量重建索引」，且 `blocking=true`；不得出现「表语义文件无法解析」。真解析失败仍用原解析失败文案。 | 单测 `publish-impact` P7 |
| **SC-07** | 权威未证明时，问数侧无度量明细仍 fail-closed（约束仍在）；权威 `proven` 后合法明细主路径可成交（合法路径仍可用）。 | Docker：API 权威态＋纯 MCP 明细（或等价问数探针） |
| **SC-08** | 定向 vitest（retention／authority-status／reindex P6／P8／impact P7）全绿；`lint:spec-docs`／术语门禁无新增违规；API 文档已登记该 GET。 | CLI |

---

## 4. 导航 IA

不涉及一级分组、二级菜单或页内 Tab 的增删改名。**不触发**导航 IA 独立确认。启动期自检横幅若未来挂管理侧入口，须另案提案并获确认。

## 交互合同豁免

- 原因：不改变用户可见 WebUI 表面；本批只改服务端保留／只读 API／发布记录字段与影响核对文案，无前端源码改动，P3 无 UI 入口，默认不做浏览器测试。若后续挂管理侧横幅或发布工作台可见控件，须撤回本豁免并补真实前台浏览器＋即时计时。
- 不改变：WebUI 所有页面、导航、表单、按钮、Toast、Drawer、Modal 及既有前端渲染结构。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:
- None。复用既有：`同步索引`、`全量重建索引`、`生效状态待确认`、`影响范围待核对`。接口字段 `state`／`reason`／`action`／`generation` 为 API 契约名，不作为 WebUI 产品术语新增。用户可见 `hint`／影响核对原因中的「同步索引」「全量重建索引」须与术语表一致。
