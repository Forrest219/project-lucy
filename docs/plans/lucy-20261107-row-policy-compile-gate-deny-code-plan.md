# Lucy 行权限编译门禁与各面拒绝码统一 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 实施计划 / **v0.4-draft** |
| 日期 / 目标版本 | 2026-11-07（2026-12-19 R2 对抗评审修订） / 主干 `origin/main`（`REQ-0275` 单主干；目标版本 `—`，待升 S2 后排期挂车） |
| 架构对齐 | MCP §6.3 · AUTH-02 · AUTH-06 · ADJ-004 |
| 台账 / 需求 ID | `REQ-030-013／016`（已登记 [`docs/backlog/README.md`](../backlog/README.md) 活跃表） |
| 状态 | **S1｜v0.4-draft，R2 必改项已修订，待 R2 复核升 S2；未授权实现**（2026-12-19 按 [R2 对抗评审报告](../reviews/2026-12-19-req030-013-016-r2-adversarial-review.md) 补齐 Hive 出口双轨、`lucy_explain_query`、`inquiry-feedback.ts` 落点、R5 分层拒绝码及主干五处台账阶段码镜像规范）。S0–S5 全部未开工 |
| 授权边界 | **不授权改代码。** 本 Plan 只定义步骤、验收与完成定义；开工须先通过 R2 复核升 S2 并另获 S3 开发授权 |
| 验收 | S0–S5 各自出口见 §验收；本条总出口＝Spec 的 SC-01–SC-13 全部关闭 |
| 对应 Spec | [lucy-20261107-row-policy-compile-gate-deny-code-spec.md](../specs/lucy-20261107-row-policy-compile-gate-deny-code-spec.md) |
| 需求池条目 | `REQ-030-013`、`REQ-030-016` |

---

## 目标

把 2026-11-05 实跑实锤的两条缺口补上，并对齐 `origin/main` 现网双出口与 `REQ-0137`／`REQ-0278`／`REQ-0284` 契约，让全部判定口径可被自动化打假：

1. **编译门禁（REQ-030-013）**：受行权限保护的 source 上，度量名／派生列／未知列／隐藏列作谓词字段的请求在 KTX MCP Proxy、Hive 出口与 `lucy_explain_query` 路径均在本机被拒绝，**不产生任何上游执行**，且对外不可区分字段存在性；目录运维故障按 R5 契约走 `governance` 类 `field_exposure_unavailable`。
2. **拒绝码统一（REQ-030-016）**：在保持 `REQ-0278` `UNSCOPED_METADATA_GATE_TOOLS` 外层优先的前提下，受保护 source 上调用 `ROW_POLICY_UNWRAPPED_TOOLS` 的内层拒绝在 MCP 工具面与浏览器面返回同一个 `row_policy_requires_wrapped_tool`。

不做：不改 KTX 上游、不改 catalog 可绑定字段集合口径、不改既有专门拒绝码、不新增产品能力。

## 开工前置

开工前必须全部满足，缺一项即停：

1. **R2 复核升 S2 与 S3 开工授权**：通过 R2 复核确认升 S2 并获 PM／技术负责人明示 S3 开发授权。未授权前 S0 之后的任何步骤都不得开始。
2. **术语与错误信封登记**：`row_policy_predicate_field_not_allowed` 先登记进 `webui/docs/00-product-terminology-standard.md` 的 reason code 表，并在 `webui/server/proxy/inquiry-feedback.ts`（`LOCAL_REASON_CATEGORY`、`KNOWN_PUBLIC_CODES`、`mapReasonCode` 及专属中文反馈模板，`category = "input"`，禁止 `retry_same_request` 与同源替换提示，对齐 `REQ-0284`／`ADJ-004`）同步登记；确认 `field_exposure_unavailable` 在 `inquiry-feedback.ts` 保持 `governance` 类别。
3. **基线取证**：在 `lean` 档复跑并保存改动前的 BY-19 证据，作为红基线（现状即红：`deny` 失败、`upstream_exec_zero` 失败）。
4. **目录口径确认**：确认 `row-policy-catalog.ts` 的 `loadPhysicalColumnsWithProvenance` 与 `addProvenOverlayFields` 可稳定拆出 `physicalColumns` 与 `derivedColumns` 而不改变既有 `columns` 集合。
5. **冻结边界与 `REQ-0137` 衔接确认**：确认本条不改 `adr-upstream-forced-predicate.md` 与 `99-access-control-p1-row-policy-spec.md` 合同字面量；确认 Spec D8 与 `REQ-0137` §3.5.3 的双态衔接顺序无冲突。

## 实施步骤

| 步骤 | 内容 | 产出 | 关联验收 |
|---|---|---|---|
| S0 | 取红基线：复跑 BY-19，记录现状（拒绝信封不可识别、上游执行 1 次）。同步登记术语新码与 UAT 套件规划（如归并进 `row-policy` 既有安全回归套件并在 `docs/governance/e2e-ledger.md` 登记） | 红基线证据 ＋ 术语标准更新 | 前置项 |
| S1 | 目录可读拆分：`webui/server/proxy/row-policy-catalog.ts` 的 `SourceFieldCatalog` 增加 `physicalColumns`／`derivedColumns` 两个只读集合；**既有 `columns`／`measures` 的内容与语义不动** | 目录接口扩展 ＋ 单元 | SC-02、SC-05 |
| S2 | 双出口字段级门禁 + `inquiry-feedback` 注册：在 `webui/server/proxy/row-policy.ts` 实现共享守卫 `validatePredicateFieldsAgainstCatalog`（兼容 `CanonicalFilterTree` 叶子；用户字段非法四类统一返 `row_policy_predicate_field_not_allowed`；目录故障返 `field_exposure_unavailable` 且审计保留两态）；同步接入 `webui/server/proxy/acl.ts`（`lucy_query` 与 `lucy_explain_query` 受保护源分支）与 `webui/server/hive/row-policy.ts`；在 `webui/server/proxy/inquiry-feedback.ts` 注册 `LOCAL_REASON_CATEGORY` 与中文文案模板 | Proxy ＋ Hive 双出口门禁 ＋ `inquiry-feedback` 注册 ＋ 单元 | SC-01、SC-02、SC-03、SC-04、SC-06、SC-12、SC-13 |
| S3 | 拒绝码归一：在 `webui/server/proxy/acl.ts::authorizeAndRewrite` 保持 `UNSCOPED_METADATA_GATE_TOOLS`（`unscoped_metadata_requires_full_inventory`）首命中优先级不变的前提下，作为纵深防御内层守卫将「受行策略约束的受保护 source + `ROW_POLICY_UNWRAPPED_TOOLS`（`entity_details`／`sl_validate`）」统一返回 `row_policy_requires_wrapped_tool`；`tables:["*"]` 不受行策略约束路径（关联 `REQ-0172`）保持 `tool_forbidden` | 授权主流程纵深防御对齐 ＋ 单元 | SC-07、SC-08、SC-09、SC-11 |
| S4 | harness 与既有测试对齐：收紧 BY-19 断言具体新码 `row_policy_predicate_field_not_allowed`；BY-06／BY-17 中涉及 `lucy_read_source`／`lucy_freshness` 的旧用例已由 `REQ-0278`（S5｜v1.0）取代，仅保留并对齐 `ROW_POLICY_UNWRAPPED_TOOLS` 对应的 unwrapped 回归锁 | e2e harness 改写 ＋ 既有测试回归 | SC-01、SC-07、SC-10 |
| S5 | 复跑取证：BY-19 转为绿（拒绝码正确且上游执行 = 0），BY-18 既有断言不回归；跑 `lint:spec-docs`／`lint:spec`／`lint:terminology`／`lint:ia-boundary`；写收口记录并同步五处台账阶段码 | 绿证据 ＋ 收口记录 | SC-01–SC-13 |

**步骤依赖**：S1 → S2；S3 独立于 S1／S2；S4 依赖 S3（码定了才能改断言）；S5 依赖 S2＋S3＋S4。S3 与 S1／S2 可并行，但**同一工作区不并行写同一文件**。

## 验收

### 1. 步骤出口

| 步骤 | 出口判定 |
|---|---|
| S0 | 红基线可复现（`deny` 失败、`upstream_exec_zero` 失败），术语新码已登记 |
| S1 | 目录单元通过；既有 `columns`／`measures` 相关测试全绿（无行为变化） |
| S2 | SC-01、SC-02、SC-03、SC-04、SC-06、SC-12、SC-13 通过；`inquiry-feedback` 类别与文案单测通过 |
| S3 | SC-07、SC-08、SC-09、SC-11 通过 |
| S4 | SC-10 通过；harness 与单元对同一场景断言同一码 |
| S5 | SC-01–SC-13 全部通过；BY-19 绿且上游执行 = 0；**四个** lint 门禁（`lint:spec-docs`／`lint:spec`／`lint:terminology`／`lint:ia-boundary`）exit 0 |

### 2. 证据等级与 UAT 归口

- 本条夹具档为 `lean`、MIP 分级 `not-applicable`，收口证据以**本机自动化**（单元／组件／真实进程内 Proxy 自动化／Hive 出口单测）＋**CI job** 两级为准。
- 真实客户环境、真实 Agent 客户端、镜像构建与客户交付**不在本条出口**；需要时按 `docs/governance/DEVELOPMENT.md` 归发布取证层处理。
- 不得用 mock 冒充「零上游执行」：该断言必须由 loopback observer 的执行计数给出。
- 升 S2／开工 S0 时，在 `docs/governance/e2e-ledger.md` 明确本条回归用例归口至既有行权限安全套件（`scripts/e2e/security/row-policy-cases.mjs`）。

### 3. 门禁

| 命令 | 期望 |
|---|---|
| `npm run lint:spec-docs` | exit 0（本 Spec 与本 Plan 已在 `docs/README.md`／`docs/plans/README.md` 登记） |
| `npm run lint:spec` | exit 0 |
| `npm run lint:terminology` | exit 0（新 reason code 已登记） |
| `npm run lint:ia-boundary` | exit 0 |
| 受影响测试文件（Proxy + Hive + `inquiry-feedback`） | 全绿 |

## 完成定义

- [ ] Spec 的 SC-01–SC-13 全部关闭，逐条落点写进 Spec §4 与收口记录。
- [ ] BY-19 实跑复跑为绿：拒绝码 = `row_policy_predicate_field_not_allowed`，上游执行 = 0。
- [ ] KTX 出口、Hive 出口（`webui/server/hive/row-policy.ts`）与 `lucy_explain_query` 行为一致，合法对照不回归。
- [ ] 隐藏列、度量、派生列、未知列对外拒绝码与文案完全一致；目录故障走 `governance` 类 `field_exposure_unavailable` 且审计保留两态。
- [ ] 浏览器面与 MCP 工具面在同一场景返回同一 reason code（同一处服务端判定产生）。
- [ ] 新 reason code 已登记进术语标准与 `webui/server/proxy/inquiry-feedback.ts`；无新增用户可见译名。
- [ ] 未改动 KTX 上游、未改动 catalog 可绑定字段集合口径、未改动既有专门拒绝码。
- [ ] 五处台账阶段码镜像改齐（遵循 P1-73 阶段码规范，使用标准 `S1`/`S2`/`S3`/`S4`/`S5` 阶段码）：Spec 头部「状态」行（本条事实源）、本 Plan 头部、`docs/README.md`、`docs/plans/README.md`、`docs/backlog/README.md`（以及 `docs/governance/e2e-ledger.md` 回归登记）。
- [ ] 收口记录写入 `docs/reviews/`，并注明「本条收口不表示可上线」。

## 风险

| 风险 | 说明 | 缓解 |
|---|---|---|
| 字段级门禁误杀合法查询 | 物理列判定口径与目录装载不一致会把合法过滤拦掉 | S1 与 S2 同源实现；SC-03 合法对照为必过项 |
| KTX / Hive 双出口遗漏 | 仅在 `acl.ts` 拦截会导致 Hive 出口绕过 | 共享 `validatePredicateFieldsAgainstCatalog` 并在 `hive/row-policy.ts` 接入；SC-12 锁死 |
| 隐藏列存在性侧信道 | `field-exposure.ts` 与本条拒绝码不一致 | D3/D8 统一对外码与文案；SC-06 锁死 |
| 判定顺序前移波及其他拒绝码 | 工具级判定前移影响未授予工具的既有码 | 仅「受保护 source + unwrapped 工具」生效；SC-08 锁住其余路径 |
| 目录不可用导致批量拒绝 | 目录装载失败即 fail-closed，可能拦住本来合法的查询 | 按 R5 归 `governance` 类 `field_exposure_unavailable`；SC-04 锁住 |
| 与 `REQ-0137` 并行改同一文件 | 同改 `acl.ts`／`row-policy.ts`／`hive/row-policy.ts`／`inquiry-feedback.ts` | 按 Spec D8 写死双态衔接；同一文件同一时刻只允许一个写入方 |

## 回滚

- S1／S2／S3 均为服务端判定改动，回滚＝还原对应提交，无数据迁移、无配置写入。
- 术语标准与 `inquiry-feedback.ts` 登记项在回滚时同步撤回。
- 本条不产生任何持久化状态，故无数据回滚步骤。
