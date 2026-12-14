# Moz 集成 I1：问数现场源表上下文移交（Handoff Export）Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | Moz 集成 I1：问数现场源表上下文移交 Spec |
| 文档类型 | Spec |
| 版本 | v0.1-draft |
| 撰写日期 | 2026-12-11 |
| 撰写人 | Gemini |
| 委托人 | xingchen |
| 基于材料 | `project-moz/docs/specs/spec-004-lucy-handoff-and-card-intake.md`；`docs/releases/v0.41.1.json`；`docs/releases/v0.45.0-scope.md` |
| 适用范围 | `lucy-to-moz.handoff.v1.json` 受控导出能力（MCP 工具／只读导出端点） |
| 输出位置 | docs/specs/lucy-20261211-moz-handoff-export-spec.md |
| 台账号 | 无 |

| 字段 | 内容 |
|---|---|
| 阶段 | S0 |
| 状态 | **v0.1-draft。仅起草供评审。未终稿确权；未获开发授权；禁止改运行代码。** 拟挂 `v0.45.0` 或独立集成波次（不挤占 `v0.41` 核心五道闸与 hezhou 硬门禁）。UAT：NOT RUN。≠ 可上线 |
| 关联需求 | `REQ-0248`（Moz 孪生集成波次 I1） |
| 对侧规格 | `project-moz/docs/specs/spec-004-lucy-handoff-and-card-intake.md`（`SPEC-004`） |

## 闭口层级

- 层级：功能合同
- 本条承诺：授权用户／Agent 在问数现场可将已通过 ACL 校验的源表坐标、语义层裁剪视图、关联 Wiki 摘要及行级策略键导出为标准 `lucy-to-moz.handoff.v1.json`，供 Moz 立项消费，且绝不泄露数据库凭据、无权表或被裁剪列。
- 本条出口：SC-01–SC-10（前置满足后方可开发与验收）。
- 不在本条出口：在 Lucy 内同步触发 dbt／Airflow 跑批；导出原始明细数据行；修改 `ktx.yaml` 或 `access.yaml`。
- 上线关系：本条收口不表示可上线。

## 1. 导出合同与安全边界

| 能力面 | 合同 |
|---|---|
| 触发入口 | 新增只读工具 `lucy_prepare_moz_handoff`（或在受控导出路径提供等价只读能力），受既有角色工具级 ACL 控制（默认不自动授给存量只读角色，需显式开启或纳入新角色模板） |
| 输入参数 | `tables`（1～10 张表的 `connection_id / schema / table` 列表）、`business_question`、`requested_schedule`（可选）、`wiki_keys`（可选） |
| ACL 裁剪（Normative） | 1. 逐表校验连接与表级 ACL，任一越权表整次请求 fail-closed 拒绝；<br>2. 严格复用 `P0-A / REQ-030-012` Source 级字段暴露裁剪，被隐藏的敏感列不得进入 `columns`；<br>3. `wiki_references` 逐篇校验 `allowed_roles`，无权 Wiki 拒绝导出 |
| 行权元数据透传 | 对受行级策略（Row Policy）保护的源表，自动填充 `row_policy_constraints = { protected: true, policy_keys: [...], source_roles: [...] }`，仅输出维度列名与角色标识，**不输出具体敏感谓词值** |
| 零凭据与零明细红线 | 输出载荷必须通过递归凭据键扫描（禁止包含 `password`、`secret`、`token`、`dsn`、`host`、内网 IP 等连接物理机密），且严禁附带任何样例数据行 |

## 2. 开发前置（Normative）

同时满足前 **不得** 进入实现：

1. `v0.41` 核心五道闸与 hezhou 硬门禁收口，不挤占 0.41 主线带宽；
2. 与 `project-moz` `SPEC-004` 共同冻结 `lucy-to-moz.handoff.v1` JSON Schema；
3. 常青需求池挂号、本条终稿确权及委托人开发授权。

## 3. 成功标准（前置满足后）

| ID | 合同 |
|---|---|
| SC-01 | 未授权角色在 `tools/list` 不可见 `lucy_prepare_moz_handoff`，直接调用返回统一拒绝码且零上游执行 |
| SC-02 | 请求中包含 1 张无权访问的表时，整次请求 fail-closed 拒绝，不产出部分载荷 |
| SC-03 | 受 `P0-A` 裁剪隐藏的字段不会出现在导出载荷的 `columns` 中 |
| SC-04 | 无权访问的 Wiki 文档不会出现在 `wiki_references` 中 |
| SC-05 | 受 Row Policy 保护的源表准确输出 `protected: true` 与 `policy_keys`，且不泄露行谓词具体字面值 |
| SC-06 | 输出载荷经凭据与连接机密扫描，零 `password / token / host / dsn` 泄露，零原始明细行 |
| SC-07 | 导出 JSON 100% 通过 `lucy-to-moz.handoff.v1` Schema 校验，可被 Moz `dw new --from-lucy` 直接消费 |
| SC-08 | 每次导出写入 `audit.sqlite`（记录 `handoff_id`、操作者、表清单与 outcome），可按问询链追溯 |
| SC-09 | 不消耗或阻塞正常 `lucy_query` 慢路径，响应时间满足快路径预算（`p95 <= 500ms`） |
| SC-10 | 不改动既有 `lucy_catalog` / `lucy_query` / `lucy_read_source` 的既有合同与响应形状 |

## 4. 核心流程（伪代码）

```text
校验工具级 grant → 校验 tables（1..10）连接与表级 ACL（任一失败即 fail-closed）
逐表读取当前生效快照的 manifest + overlay → 应用 P0-A 字段暴露裁剪
逐表计算有效 Row Policy → 仅提取 protected + policy_keys（脱敏谓词值）
逐篇校验 wiki_keys 的 allowed_roles → 提取标题与口径摘要
组装 lucy-to-moz.handoff.v1.json → 执行凭据键递归扫描 → 写审计日志 → 返回载荷
```

## 5. 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 发现缺宽表时需手工整理表名与口径发给数据工程师 | 授权后可在问数现场一键生成标准上下文交接包 | 问数面 ↑；报告面 ＝ | SC-07、SC-09 | 继续人工口头或文档提需求 |
| P2 治理方 | 跨系统交接容易遗漏字段裁剪与行权限约束 | 行权维度键随包自动传递且经审计留痕 | 权限授权面 ↑；语义口径面 ＝ | SC-03、SC-05、SC-08 | — |
| P3 运维方 | 无新增写路径风险 | 保持纯只读快路径，零凭据外泄 | 交付路径 ＝；运行观察面 ↑ | SC-06、SC-09 | — |
| P4 管理层 | 口径传递易失真 | 需求源头与口径绑定可审计追踪 | 口径质量面 ↑ | SC-08 | — |

## 6. 导航 IA

不增删 WebUI 导航。不触发 IA 独立确认。

## 交互合同豁免

- 原因：不改变用户可见 WebUI 表面。本条仅定义 MCP 只读工具与标准 JSON 导出契约。
- 不改变：页面、路由、页头动作、空态、错误态、确认面、用户可见 WebUI 文案。

## 7. Terminology Compliance

This feature follows [`webui/docs/00-product-terminology-standard.md`](../../webui/docs/00-product-terminology-standard.md)。

New terms: `handoff`（上下文交接包，机器标识 `handoff_id` 与 `schema_version` 需做翻译防御）。

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.1-draft | 2026-12-11 | 初稿；对齐 Moz SPEC-004；待挂号与评审，暂不开发 |
