# 数据加工与调度增值模块 I1：问数现场源表上下文移交（Handoff Export）Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | 数据加工与调度增值模块 I1：问数现场源表上下文移交 Spec |
| 文档类型 | Spec |
| 版本 | v0.2 |
| 撰写日期 | 2026-12-22 |
| 撰写人 | Gemini |
| 委托人 | xingchen |
| 架构对齐 | MCP §6.1 · MCP §6.3 · AUTH-06 · AUTH-12 · AR-02 · AR-05 · ADJ-004 · ADJ-005 |
| 基于材料 | `project-moz/docs/specs/spec-004-lucy-handoff-and-card-intake.md`；`docs/releases/v0.50.0-scope.md`；`REQ-0252`（单一工具注册表与规范命名）；`REQ-0200`（鉴权先于参数校验）；`inbox/20261222-moz-integration-evaluation.md` |
| 适用范围 | `data_modeling` 可独立开关增值模块：`data_handoff_prepare` 只读 MCP 工具与 `lucy-to-moz.handoff.v1.json` 受控导出能力 |
| 输出位置 | docs/specs/lucy-20261211-moz-handoff-export-spec.md |
| 台账号 | 无 |

| 字段 | 内容 |
|---|---|
| 阶段 | S3 |
| 状态 | S3｜v0.2 开发授权已获得（2026-12-22 独立终审通过并获委托人 Gate G0 批复放行 S3 第一波 `M0 + I0 + I1`，首发试点引擎拍板为 PostgreSQL + Excel/API、暂缓 E1，见[终审报告](../reviews/2026-12-22-req0248-0250-moz-spec006-s2-final-review.md)）。挂 **`v0.50.0`（能力测试）**，定位为可独立开关的积木式增值模块（默认关闭）。UAT：NOT RUN。≠ 可上线 |
| 关联需求 | `REQ-0248`（`v0.50.0` 能力测试 · 数据加工与调度增值模块 I1） |
| 对侧规格 | `project-moz/docs/specs/spec-004-lucy-handoff-and-card-intake.md`（`SPEC-004`；Moz 为参考实现引擎） |

## 闭口层级

- 层级：功能合同
- 本条承诺：在部署显式启用 `modules.data_modeling.enabled=true` 且完成 `capabilities.v1` 握手的前提下，授权用户／Agent 可在问数现场调用规范只读工具 `data_handoff_prepare`，将已通过 ACL 校验的源表坐标、语义层裁剪视图、关联 Wiki 摘要及行级策略键导出为标准 `lucy-to-moz.handoff.v1.json`，供下游数据加工引擎（参考实现：Moz）立项消费，且绝不泄露数据库凭据、无权表或被裁剪列；**当模块关闭（默认 `enabled=false`）时保持零暴露、零注册、零开销**。
- 本条出口：SC-01–SC-12（前置满足后方可开发与验收，须通过 `enabled=false` 与 `enabled=true` 双态验收）。
- 最低充分夹具档：`lean`（复用策略：复用既有 named volume，双栈 compose 显式指定项目名、会话结束 `down` 保留卷；档位选型与水位口径见 [`scale-baseline.md` §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)）。
- 不在本条出口：在 Lucy 内同步触发 dbt／Airflow 跑批；导出原始明细数据行；修改 `ktx.yaml` 或 `access.yaml`；将客户可见工具名或 SPI 契约与特定引擎代号硬绑定。
- 上线关系：本条收口不表示可上线。

## 1. 模块封装与可独立开关边界（积木式能力）

| 维度 | 合同 |
|---|---|
| 模块开关 | 通过配置／License 级开关 `modules.data_modeling.enabled` 控制，**默认值严格为 `false`** |
| 关闭态零足迹 | 当 `enabled=false` 时：`ToolRegistry` 不注册 `data_handoff_prepare`、`tools/list` 不可见、不发起任何外部引擎探测或握手、不增减既有启动时延与内存占用 |
| 开启态握手 | 当 `enabled=true` 时，Lucy 与外部加工引擎经中立 SPI 的 `capabilities.v1` 握手协商支持的 `handoff` Schema 版本（当前 `lucy-to-moz.handoff.v1`）；若引擎不可达或版本不兼容，仅降级本模块并如实返回模块不可用错误，**严禁影响 Lucy 核心问数与治理主路径** |
| 去代号规范 | 客户可见工具名遵循 `REQ-0252` 规范命名 **`data_handoff_prepare`**（取代旧草案 `lucy_prepare_moz_handoff`），对外错误与 UI 文案不硬编码 `moz` 代号；底层 Schema 版本号保持与对侧 `SPEC-004` 兼容 |

## 2. 导出合同与安全边界

| 能力面 | 合同 |
|---|---|
| 触发入口 | 新增只读工具 `data_handoff_prepare`（挂入 `webui/server/mcp/tool-registry.ts` 单一 `ToolRegistry`，S3 须扩展 `ToolRegistryEntry.conditional` 增加模块开关条件并同步 `webui/server/mcp/tool-profile.ts`），受既有角色工具级 ACL 控制（默认不自动授给存量只读角色，需显式开启或纳入新角色模板） |
| 鉴权顺序（对齐 `REQ-0200`） | 严格遵守 **模块开关检查 → 身份与工具级 ACL 鉴权（复用 `webui/server/proxy/acl.ts` `checkToolChannelOnly`） → 参数结构校验 → 逐表 ACL 校验**；未授权角色传入非法参数时仍返回统一鉴权拒绝码，不泄露参数 schema 或表存在性 |
| 输入参数 | `tables`（1～10 张表的 `connection_id / schema / table` 列表）、`business_question`、`requested_schedule`（可选）、`wiki_keys`（可选） |
| ACL 裁剪（Normative） | 1. 逐表校验连接与表级 ACL，任一越权表整次请求 fail-closed 拒绝；<br>2. 严格复用 `P0-A / REQ-030-012` Source 级字段暴露裁剪，被隐藏的敏感列不得进入 `columns`；<br>3. `wiki_references` 逐篇校验 `allowed_roles`，无权 Wiki 拒绝导出 |
| 行权元数据透传 | 对受行级策略（Row Policy）保护的源表，自动填充 `row_policy_constraints = { protected: true, policy_keys: [...], source_roles: [...] }`，仅输出维度列名与角色标识，**不输出具体敏感谓词值** |
| 零凭据与零明细红线 | 输出载荷必须通过递归凭据键扫描（禁止包含 `password`、`secret`、`token`、`dsn`、`host`、内网 IP 等连接物理机密），且严禁附带任何样例数据行 |

## 3. 开发前置（Normative）

同时满足前 **不得** 进入实现：

1. 基于 `v0.44.0` 已收口的 `REQ-0252`（单一 `ToolRegistry` 与规范命名）及 `REQ-0200`（鉴权先于参数校验）底座对接；
2. 冻结中立 SPI 模块注册表契约（`modules.data_modeling.enabled` + `capabilities.v1` 握手）并与 `project-moz` `SPEC-004` 共同冻结 `lucy-to-moz.handoff.v1` JSON Schema；
3. 常青需求池挂号、本条终稿确权（S0 → S2）及委托人开发授权（S2 → S3）。

## 4. 成功标准（前置满足后）

| ID | 合同 |
|---|---|
| SC-01 | 未授权角色在 `tools/list` 不可见 `data_handoff_prepare`，直接调用（含非法参数）遵循 `REQ-0200` 返回统一鉴权拒绝码且零上游执行 |
| SC-02 | 请求中包含 1 张无权访问的表时，整次请求 fail-closed 拒绝，不产出部分载荷 |
| SC-03 | 受 `P0-A` 裁剪隐藏的字段不会出现在导出载荷的 `columns` 中 |
| SC-04 | 无权访问的 Wiki 文档不会出现在 `wiki_references` 中 |
| SC-05 | 受 Row Policy 保护的源表准确输出 `protected: true` 与 `policy_keys`，且不泄露行谓词具体字面值 |
| SC-06 | 输出载荷经凭据与连接机密扫描，零 `password / token / host / dsn` 泄露，零原始明细行 |
| SC-07 | 导出 JSON 100% 通过 `lucy-to-moz.handoff.v1` Schema 校验，可被下游参考引擎（Moz `dw new --from-lucy`）直接消费 |
| SC-08 | 每次导出写入 `audit.sqlite`（记录 `handoff_id`、操作者、表清单与 outcome），可按问询链追溯 |
| SC-09 | 不消耗或阻塞正常 `data_query_run`（兼容别名 `lucy_query`）慢路径，响应时间满足快路径预算（`p95 <= 500ms`） |
| SC-10 | 不改动既有 `data_catalog_list` / `data_query_run` / `data_schema_get`（及兼容别名）的既有合同与响应形状 |
| SC-11 | **关闭态零足迹**：`modules.data_modeling.enabled=false`（默认）时，`tools/list` 不含 `data_handoff_prepare`，直接调用返回工具不可用拒绝码，无任何外部引擎探活请求，既有全量回归零影响 |
| SC-12 | **开启态握手与故障隔离**：`enabled=true` 且下游引擎不可达或 `capabilities.v1` 版本不匹配时，仅本工具返回清晰模块降级错误，Lucy 健康探针与核心问数零降级 |

## 5. 核心流程（伪代码）

```text
检查 modules.data_modeling.enabled（false 则工具未注册 / 直接拒绝）
校验身份与工具级 grant（REQ-0200：严格先于参数校验）→ 校验输入参数与 tables（1..10）连接/表级 ACL（任一失败即 fail-closed）
逐表读取当前生效快照的 manifest + overlay → 应用 P0-A 字段暴露裁剪
逐表计算有效 Row Policy → 仅提取 protected + policy_keys（脱敏谓词值）
逐篇校验 wiki_keys 的 allowed_roles → 提取标题与口径摘要
组装 lucy-to-moz.handoff.v1.json → 执行凭据键递归扫描 → 写审计日志 → 返回载荷
```

## 6. 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 发现缺宽表时需手工整理表名与口径发给数据工程师 | 开通增值模块并授权后可在问数现场一键生成标准上下文交接包 | 问数面 ↑；报告面 ＝ | SC-07、SC-09 | 未开通模块时无任何干扰；继续人工提需求 |
| P2 治理方 | 跨系统交接容易遗漏字段裁剪与行权限约束 | 行权维度键随包自动传递且经审计留痕 | 权限授权面 ↑；语义口径面 ＝ | SC-03、SC-05、SC-08 | — |
| P3 运维方 | 担心扩展能力强耦合拖累标准版部署 | 开关默认关闭零足迹；开启后纯只读快路径且故障隔离 | 交付路径 ＝；运行观察面 ↑ | SC-06、SC-11、SC-12 | 保持 `modules.data_modeling.enabled=false` |
| P4 管理层 | 口径传递易失真；难以按需售卖数据治理增值能力 | 需求源头与口径绑定可审计追踪，模块可独立开关售卖 | 口径质量面 ↑ | SC-08、SC-11 | — |

## 7. 导航 IA

不增删 WebUI 导航。不触发 IA 独立确认。

## 交互合同豁免

- 原因：不改变用户可见 WebUI 表面。本条仅定义可选增值模块的 MCP 只读工具与标准 JSON 导出契约。
- 不改变：页面、路由、页头动作、空态、错误态、确认面、用户可见 WebUI 文案。

## 8. Terminology Compliance

This feature follows [`webui/docs/00-product-terminology-standard.md`](../../webui/docs/00-product-terminology-standard.md)。

New terms: `handoff`（上下文交接包，机器标识 `handoff_id` 与 `schema_version` 需做翻译防御）、`data_modeling`（数据加工与调度增值模块，机器配置键需做翻译防御）。

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.2 | 2026-12-22 | S2 独立终审闭环：补齐头部「架构对齐」字段与最低充分夹具档（`lean` + `scale-baseline.md` §0）；对齐 `webui/server/mcp/tool-registry.ts` 规范工具名（`data_catalog_list` / `data_query_run` / `data_schema_get`）与 `checkToolChannelOnly` 真实签名；回链[终审报告](../reviews/2026-12-22-req0248-0250-moz-spec006-s2-final-review.md)并推进至 `S2`（未获开发授权） |
| v0.2-draft | 2026-12-22 | 目标版本调整为 `v0.50.0`（能力测试）；升级为可独立开关的积木式增值模块（`modules.data_modeling.enabled` 默认 `false`、`capabilities.v1` 握手、双态验收 SC-11/SC-12）；对齐 `REQ-0252` 规范工具名 `data_handoff_prepare` 与 `REQ-0200` 鉴权顺序；清理过期的 `v0.41` 前置 |
| v0.1-draft | 2026-12-11 | 初稿；对齐 Moz SPEC-004；待挂号与评审，暂不开发 |
