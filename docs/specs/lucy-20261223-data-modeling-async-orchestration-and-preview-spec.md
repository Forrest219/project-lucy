# 数据加工与调度增值模块 I4：异步建模编排闭环与样本预演（Execution Bridge）Spec

| 元数据 | 内容 |
|---|---|
| 适用域 | 产品取舍、架构 |
| 对齐依据 | [产品愿景](../governance/vision.md) §1、§5、§6 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) |
| 文档名称 | 数据加工与调度增值模块 I4：异步建模编排闭环与样本预演 Spec |
| 文档类型 | Spec |
| 版本 | v0.2 |
| 撰写日期 | 2026-12-23 |
| 撰写人 | Gemini |
| 委托人 | xingchen |
| 架构对齐 | MCP §2.2 · MCP §6.1 · MCP §6.3 · AUTH-06 · AUTH-12 · AR-02 · AR-05 · ADJ-004 · ADJ-005 |
| 基于材料 | `project-moz/docs/specs/spec-007-async-modeling-worker-and-preview-bridge.md`（`SPEC-007`）；`REQ-0248`（I1）；`REQ-0249`（I2）；`REQ-0250`（I3）；`REQ-0252`（单一 `ToolRegistry`）；`REQ-0200`（鉴权先于参数校验）；`docs/releases/v0.50.0-scope.md` |
| 适用范围 | `data_modeling` 可独立开关增值模块：`data_modeling_status` / `data_modeling_preview` 只读 MCP 工具、`data_handoff_prepare` 可选异步投递 SPI 客户端与脱敏样本预览契约 |
| 输出位置 | docs/specs/lucy-20261223-data-modeling-async-orchestration-and-preview-spec.md |
| 台账号 | 无 |

| 字段 | 内容 |
|---|---|
| 阶段 | S3 |
| 状态 | S3｜v0.2 开发授权已获得（2026-12-23 独立终审通过，[终审报告](../reviews/2026-12-23-req0306-moz-spec007-s2-final-review.md)；2026-12-23 委托人明示授权启动开发）。挂 **`v0.50.0`（能力测试）**，定位为可独立开关的积木式增值模块（默认关闭）。UAT：候选部分执行，完整同单链路 BLOCKED。≠ 可上线 |
| 关联需求 | `REQ-0306`（`v0.50.0` 能力测试 · 数据加工与调度增值模块 I4） |
| 对侧规格 | `project-moz/docs/specs/spec-007-async-modeling-worker-and-preview-bridge.md`（`SPEC-007`；Moz 为参考实现引擎） |

## 产品取舍

任务：获授权的建模人员通过纯 MCP 移交问数上下文，跟踪原任务并在发布前核对脱敏样本。

取舍：按 v0.50.0 能力测试范围保留可选异步投递和只读预演。业务确认与审批仍由人完成，暂不引入同步构建或自动发布。

可验证结果：开启后合法请求能查回同一笔任务，缺授权时不返回样本。关闭后普通问数可用，加工工具不可见。

## 2026-12-27 S3 候选约定

委托人批准按[并行计划](../roadmap/lucy-20261227-lucy-moz-integration-taskboard.md)执行。下文原基线条件在本轮 S3 允许以 Lucy #255 和 Moz #17（含 v0.11 与 SPEC-006）叠加对应修复开展开发联调。合入前仍复查双方 main、前置依赖和独立验收。见[候选证据与未评项](../reviews/2026-12-27-lucy-moz-s3.md)。

- SC-02/03 同一次操作各跳共用 2 秒预算。异步投递回执必须绑定原交接编号与有效任务编号。错配不得报送达或污染其他产品的缓存。
- SC-03 读到待确认的 draft 时，交接、产品直查和缓存命中均返回 `awaiting_confirmation` 与允许列出的 `missing_fields` 字段名，指引补卡并继续原任务，不回传卡值。旧端未提供这些可选字段时仍支持已知状态。
- SC-04 样本必须绑定请求产品、版本、时间、预演与审批标记，且通过适用行权和防泄漏检查。缺项或相互矛盾时拒绝样本，不补造引擎结果。
- SC-04 受保护产品的行权检查必须为 `PASS`。防泄漏检查 `zero_leak` 默认亦须为 `PASS`，只有受信引擎核实本次构建不适用、显式返回 `gate_summary.zero_leak_required=false` 且状态为 `SKIPPED` 时可接受该项跳过。未知适用性、仅缺配置、未核证缓存均不能证明不适用。旧非保护产品保留显式 `SKIPPED` 兼容；任何产品的必检项均不得跳过。

## 闭口层级

- 层级：功能合同
- 本条承诺：在部署显式启用 `modules.data_modeling.enabled=true` 且 `capabilities.v1` 握手确认对端支持异步编排与只读预览的前提下，授权用户／Agent 可通过规范只读工具 `data_modeling_status` 与 `data_modeling_preview` 在对话中无阻塞地查询加工进度、五门禁预检结果与脱敏样本预览（行数 `<= 50`），并可选在 `data_handoff_prepare` 阶段幂等异步投递上下文交接包至对侧受控队列，同时严守快慢路径隔离、人类审批硬边界与去代号规范；**当模块关闭（默认 `enabled=false`）时保持零注册、零暴露、零探测、零开销**。
- 本条出口：SC-01–SC-12（前置满足后方可开发与验收，须通过 `enabled=false` 与 `enabled=true` 双态验收）。
- 最低充分夹具档：`lean`（复用既有 named volume，双栈 compose 显式项目名 `-p lucy-modeling-uat`、会话结束 `down` 保留卷；档位选型与水位口径见 [`scale-baseline.md` §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)）。
- 不在本条出口：在 Lucy WebUI 中内嵌 dbt IDE、SQL 编辑器或 Airflow DAG 编辑器；在 Lucy 内同步执行 `dw build` / `dw check` 或直接触发 Airflow；绕过人工审批自动合入 PR 或自动向业务角色开放新表。
- 上线关系：本条收口不表示可上线。

## 1. 模块封装、能力协商与去代号边界

| 维度 | 合同 |
|---|---|
| 模块开关 | 归属 `modules.data_modeling.enabled`（默认严格为 `false`）；关闭态 `ToolRegistry` 不注册 `data_modeling_status` / `data_modeling_preview`，`tools/list` 零暴露，零外部网络请求 |
| 能力握手扩展 | 复用 `capabilities.v1`（`GET /spi/capabilities`）：若对端 `operations` 未声明 `preview`（或 `handoff_intake`），对应调用必须 fail-closed 返回清晰「当前加工引擎不支持该能力」降级提示，严禁静默伪造样本或阻断问数主路径 |
| 规范工具名（对齐 `REQ-0252` / `ADJ-005`） | 新增两项 `data_` 域只读工具：**`data_modeling_status`**（`cap.data.modeling.status.get` / `op.data.modeling.status.get`）与 **`data_modeling_preview`**（`cap.data.modeling.preview.get` / `op.data.modeling.preview.get`），挂入 `webui/server/mcp/tool-registry.ts` `conditional: "data_modeling_flag"`、`toolClass: "Meta"`、`budgetTier: "none"`、`accessGrade: "prepare"`、`legacyAliases: []`；同时在 `data_handoff_prepare.paramWhitelistMap` 增补 `submit_async: ["submitAsync"]`；两项新工具默认**不自动授给**存量只读角色、`lucy_admin` 模板或 `*` 通配角色 |
| 客户可见去代号 | 工具描述、错误信封与对话引导文案严禁硬编码 `moz` / `Project Lucy` 内部代号 |

## 2. 工具合同与安全红线

### 2.1 `data_modeling_status`（只读进度与五门禁查询）
- **鉴权顺序（对齐 `REQ-0200`）**：`modules.data_modeling.enabled` 检查 → `checkToolChannelOnly(identity, "data_modeling_status")`（先于参数校验）→ 校验 `product_id` 或 `handoff_id` 至少传一项（两者均为非空合法标识）。
- **行为**：
  - 传入 `product_id` 时：以有界超时（`<= 2000ms`）优先读本地新鲜度/状态缓存（`freshness-cache.ts`，显式 `refresh: true` 时单次有界探测），调用对侧只读 `GET /spi/products/<id>/status`；
  - 仅传入 `handoff_id` 时：以有界超时（`<= 2000ms`）调用对侧只读 `GET /spi/handoffs/<handoff_id>`（`SPEC-007` §2），返回入队/立项状态及已绑定的 `product_id`（若已绑定产品则一并返回状态摘要）；
  - 返回生命周期阶段（`draft / building / in_review / scheduled_paused / prod_ready / degraded / blocked`）、`sync_state`、可选 `gate_summary` 五门禁最近结果摘要（含 `row_policy_preservation`；对端旧版未返回时优雅降级为 `null` 不报错，保持与 `status.v1.schema.json` 向后兼容）与下一步指引（当 `sync_state == "staged"` 时提示前往发布工作台审批）。
- **预算与隔离**：`budgetTier: "none"`，绝不消耗 `data_query_run` 的 60 次/300s 问询预算；对端不可达时诚实降级返回 `engine_unavailable` 错误，不影响 Lucy 探针与在线问数。

### 2.2 `data_modeling_preview`（只读脱敏样本预览）
- **鉴权顺序与高敏隔离（对齐 `REQ-0200`）**：`modules.data_modeling.enabled` 检查 → `checkToolChannelOnly(identity, "data_modeling_preview")`（先于参数校验）→ 校验 `product_id` 与 `limit`（默认 `20`，硬上限 **`<= 50`**，越界夹紧或拒参）。因沙箱预演表尚未进入 Lucy `access.yaml` `enabled_tables`，本工具属于**高敏只读预演工具**，仅限管理员显式授权的建模/治理协作角色调用，严禁自动授给普通问数角色、`lucy_admin` 模板或 `*` 通配角色。
- **行为**：调用对侧只读 `GET /spi/products/<id>/preview?limit=<n>`（`SPEC-007`，有界超时 `<= 2000ms`），返回沙箱产出表的列清单、估算行数、指标前后对比（`before / after`）与脱敏截断样本行（对侧执行脱敏截断，Lucy 侧再执行递归凭据键扫描，严禁透出连接机密或未脱敏敏感字段）；若产品关联受行权保护上游表，返回载荷必须强制携带 `row_policy_protected: true` 告警提示。
- **防绕过红线**：预览仅面向沙箱只读核对，**不等于**该表已在 Lucy 上线；返回载荷显式携带 `preview_only: true` 与 `publish_approval_required: true`，引导用户确认口径后由管理员在发布工作台完成防洗白审批。
- 预演之后若进入成品暂存，版本与幂等按 [REQ-0249 §2.2](lucy-20261211-moz-publish-staging-and-acl-prefill-spec.md#native-revision) 办理。私有部署无需 Git，版本标识不替代验收卡确认或发布审批。

### 2.3 `data_handoff_prepare` 可选异步投递（向后兼容 `REQ-0248`）
- 保持 `data_handoff_prepare` 默认行为 100% 向后兼容（默认仅生成并返回 `lucy-to-moz.handoff.v1.json`）。
- 新增可选布尔参数 `submit_async`（默认 `false`）：当 `submit_async: true` 且对端 `capabilities.v1` 声明支持 `handoff_intake` 时，在完成全部 ACL、列裁剪、Row Policy 键提取与零凭据扫描之后，以 `Idempotency-Key: handoff:<handoff_id>` 向对侧 `POST /spi/handoffs` 异步投递该交接包（有界超时 `<= 2000ms`），返回 `intake_status: "accepted" | "duplicate" | "degraded_local_only"`；投递失败时仍返回已生成的 `handoff.v1.json` 载荷并清晰标注 `degraded_local_only`，不丢单、不阻断。

## 3. 开发前置（Normative）

同时满足前 **不得** 进入实现：

1. `REQ-0248`（I1）、`REQ-0249`（I2）、`REQ-0250`（I3，当前位于 Wave 2 PR #193，含 `freshness-cache.ts` 与 `staging-routes.ts`）及对侧 `project-moz` `SPEC-006` + `v0.11`（`dw/preview.py`、`dw/registry.py`）已完成合入基线；
2. 冻结 `preview.v1.schema.json` 与 `handoff-intake.v1.schema.json` 中性 JSON Schema，并与 `project-moz` `SPEC-007` 双向对齐；
3. 本条已完成终稿确权（S2，[终审报告](../reviews/2026-12-23-req0306-moz-spec007-s2-final-review.md)）并获委托人明示开发授权（S3，2026-12-23）。

## 4. 成功标准（前置满足后）

| ID | 合同 |
|---|---|
| SC-01 | `modules.data_modeling.enabled=false`（默认）时，`tools/list` 零暴露 `data_modeling_status` / `data_modeling_preview`，直接调用拒绝且零外部网络探测 |
| SC-02 | 未授权角色（含存量只读与 `*` 通配角色）不可见也不可调用两项新工具；携带非法参数调用遵循 `REQ-0200` 先于参数校验返回统一鉴权拒绝码 |
| SC-03 | 授权调用 `data_modeling_status` 在 `< 2000ms` 内返回标准化阶段、`sync_state`、五门禁摘要与审批跳转指引 |
| SC-04 | 授权调用 `data_modeling_preview` 强制执行 `limit <= 50` 硬上限、递归凭据键扫描与 `preview_only: true` 标记，零凭据泄露 |
| SC-05 | 对端 `capabilities.v1` 未声明 `preview` 或 `handoff_intake` 时 fail-closed 返回清晰能力不支持错误，不伪造样本 |
| SC-06 | `data_handoff_prepare` 在 `submit_async=false`（默认）时行为与 `REQ-0248` 100% 一致；`submit_async=true` 时携 `Idempotency-Key` 投递 `POST /spi/handoffs` |
| SC-07 | `submit_async=true` 时若对端不可达或超时，仍安全返回 `handoff.v1.json` 并标记 `intake_status: "degraded_local_only"`，零阻塞在线问数 |
| SC-08 | `data_modeling_status` 与 `data_modeling_preview` 均不消耗 `data_query_run` 的 60 次/300s 问询预算窗口 |
| SC-09 | 对端引擎宕机或超时时，Lucy `/api/livez`、`/api/readyz` 与核心 `data_catalog_list` / `data_query_run` / `data_schema_get` 零降级 |
| SC-10 | 每次 `submit_async` 投递与 `data_modeling_preview` 调用均写入 `audit.sqlite` 审计（含 `product_id` / `handoff_id`、操作者与 outcome） |
| SC-11 | 全部面向客户/Agent 的工具描述、返回文案与错误提示零硬编码 `moz` / `Project Lucy` 内部代号 |
| SC-12 | 不提供任何绕过人工审批自动激活 Airflow 或直接放行新表至业务角色的 MCP 工具或旁路接口 |

## 5. 核心流程（伪代码）

```text
data_modeling_status(args):
  若 !isDataModelingEnabled() → 拒绝（tool_unavailable，零探测）
  checkToolChannelOnly(identity, "data_modeling_status")（REQ-0200 先于参数校验）
  校验 product_id 或 handoff_id →
    传 product_id：读本地状态缓存或有界超时 GET /spi/products/<id>/status
    仅传 handoff_id：有界超时 GET /spi/handoffs/<handoff_id>（含已绑定 product_id 时返回状态摘要）
  失败/超时 → 返回 engine_unavailable（不抛未捕获异常、不扣问询预算）
  成功 → 写审计 → 返回去代号状态摘要（含可选 gate_summary）+ staged 时附发布工作台审批提示

data_modeling_preview(args):
  若 !isDataModelingEnabled() → 拒绝（tool_unavailable，零探测）
  checkToolChannelOnly(identity, "data_modeling_preview")（REQ-0200 先于参数校验）
  校验 product_id 与 limit（1..50）→ 核对 capabilities.v1 支持 preview
  有界超时 GET /spi/products/<id>/preview?limit=<n>
  执行递归凭据键扫描（命中即 fail-closed 拦截）→ 标注 preview_only: true + publish_approval_required: true
  写审计 → 返回脱敏列定义、指标对比与受限样本行

data_handoff_prepare(args)（扩展 submit_async 可选分支）:
  执行 REQ-0248 既有全套 ACL / 列裁剪 / 行权键提取 / 零凭据扫描 → 生成 handoff.v1.json
  若 args.submit_async === true：
    有界超时 POST /spi/handoffs（携带 Idempotency-Key + Bearer Token）
    成功 → intake_status = accepted | duplicate
    失败/超时/不支持 → intake_status = degraded_local_only（保留返回 handoff.v1.json）
```

## 6. 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 移交建表需求后需线下等待工程师回报，无法在对话中核对样本 | 开通模块并授权后可在对话中直接查进度与脱敏样本预览，确认口径后再交管理员上线 | 问数面 ↑；报告面 ＝ | SC-03、SC-04、SC-08 | 关闭模块或对端不可达时继续人工线下对接 |
| P2 治理方 | 担心自助建表绕过审批或泄露明细 | 预览强制 `limit <= 50` + 零凭据扫描 + `publish_approval_required: true`，放行权仍归发布工作台 | 权限授权面 ＝；语义口径面 ↑ | SC-02、SC-04、SC-12 | — |
| P3 运维方 | 担心异步编排引入重依赖或拖垮在线网关 | 纯只读轻量 SPI 封装，默认关闭零足迹，有界超时故障隔离与审计留痕 | 交付路径 ＝；运行观察面 ↑ | SC-01、SC-07、SC-09、SC-10 | 保持 `modules.data_modeling.enabled=false` |
| P4 管理层 | 端到端自助加工仍存在人工断层 | 闭合“对话发起 → 样本确认 → 审批上线 → 定时刷新 → 回流问数”完整增值体验 | 口径质量面 ↑ | SC-03、SC-06、SC-11 | — |

## 7. 导航 IA

不增删改任何 WebUI 一级/二级导航或页内分页 Tab。不触发导航 IA 独立确认。

## 交互合同豁免

- 原因：不改变用户可见 WebUI 表面。本条仅定义可选增值模块的纯只读 MCP 工具（`data_modeling_status` / `data_modeling_preview`）及 `data_handoff_prepare` 可选异步投递 SPI 客户端。
- 不改变：页面、路由、页头动作、空态、错误态、确认面、用户可见 WebUI 文案。

## 8. Terminology Compliance

This feature follows [`webui/docs/00-product-terminology-standard.md`](../../webui/docs/00-product-terminology-standard.md)。

New terms: `样本预演`（脱敏只读预览，机器标识 `preview_only`、`handoff_id`、`product_id` 须做翻译防御）、`异步建模编排`（Execution Bridge，面向客户文案不出现 `moz` 代号）。

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.1-draft | 2026-12-23 | 初稿；对齐 `project-moz` `SPEC-007` 与 `REQ-0248`–`REQ-0250`；待 S2 独立终审与委托人 S3 授权，未改运行代码 |
| v0.2 | 2026-12-23 | S2 独立终审原地闭环（`S2-F02`–`S2-F05`）：补齐 `GET /spi/handoffs/<handoff_id>` 查态路径、`gate_summary` 向后兼容降级、`paramWhitelistMap` `submit_async`、`data_modeling_preview` 高敏隔离与 `row_policy_protected` 告警、Wave 2 PR #193 基线前置；推进至 `S2` 终稿已确权（未获开发授权，[终审报告](../reviews/2026-12-23-req0306-moz-spec007-s2-final-review.md)） |
