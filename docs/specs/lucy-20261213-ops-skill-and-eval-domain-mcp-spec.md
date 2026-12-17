# Skill 在线维护与 Eval 质量评测全域 MCP Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | Skill 在线维护与 Eval 质量评测全域 MCP Spec |
| 文档类型 | Spec |
| 版本 | v0.1-draft |
| 本次优化计划版本 | v0.50.0 |
| 撰写日期 | 2026-12-13 |
| 撰写人 | Gemini Agent |
| 委托人 | xingchen |
| 架构对齐 | MCP §1.6 · MCP §4.5 · MCP §6.1 · MCP Phase 3 · AUTH-02 |
| 基于材料 | [MCP 总纲 v0.8](../design/design-2026-12-11-mcp-capability-architecture-spec.md)；[OPS 能力地图 v0.3](../design/design-2026-12-11-ops-agent-read-cud-capability-map.md)；[REQ-0252 工具注册表 Spec](lucy-20261212-mcp-tool-registry-and-compatibility-spec.md)；[REQ-0251 职责分授 Spec](lucy-20261212-ops-duty-separation-spec.md)；`webui/server/skills/writer.ts` |
| 适用范围 | 纯 MCP 控制面：`skill` 与 `eval` 域高阶读写/执行工具；Docker／MCP |
| 输出位置 | `docs/specs/lucy-20261213-ops-skill-and-eval-domain-mcp-spec.md` |
| 台账号 | 无 |

| 字段 | 内容 |
|---|---|
| 阶段 | S1 |
| 状态 | S1｜v0.1-draft。委托人 2026-12-13 批准按 `0.43 / 0.45 / 0.50+` 分期切分起草远期草案；依赖 `v0.45.0` 单一工具注册表与职责分授前置；终稿未确权；未获运行代码开发授权；UAT：NOT RUN。 |
| 关联需求 | [REQ-0265](../backlog/entries/REQ-0265-ops-skill-and-eval-domain-mcp.md) |
| 关联 Plan | [实施计划](../plans/lucy-20261213-ops-skill-and-eval-domain-mcp-plan.md) |
| 关联前置 | `v0.45.0` [REQ-0252 工具注册表](lucy-20261212-mcp-tool-registry-and-compatibility-spec.md) · [REQ-0251 职责分授](lucy-20261212-ops-duty-separation-spec.md) |
| 测试台 | 远期规划，开线后建套件（`UAT-SUITE-OPS-SKILL-EVAL-MCP`）；当前 NOT RUN |

## 闭口层级

- 层级：功能合同
- 本条承诺：在 `v0.45.0` 单一工具注册表与职责分授底座之上，向持显式 `skill`／`eval` 域 `allow.ops` grant 的数据治理 Agent 开放 Skill 受控增删改校与 Eval 质量评测全域读写/触发能力，形成“资产变更 → 质量回归 → 趋势监控”的无头治理闭环。
- 本条出口：SC-01–SC-12（均为远期验收设计，本次不执行）。
- 不在本条出口：`v0.44.0` 语义 Manifest 与 Wiki MCP（`REQ-0264`／`REQ-0175`）；`v0.45.0` 工具注册表、职责分授与配置助手 C1b/C2/C3；WebUI 导航或页面改造；客户现场交付。
- 上线关系：本条为 `v0.50+` 远期功能合同草案，不代表可提前开工或可上线。

## 1. 背景与目标

在 `v0.44.0` 与 `v0.45.0` 分别完成语义 Manifest、Wiki、语义发布、角色/行策略与 Agent/Token 无头运维后，运维 Agent 仍缺少最后两块高阶能力：

1. **Skill 治理写与校验**：后端 `webui/server/skills/writer.ts` 与 `admin/skills.ts` 已具备预览/创建/更新/删除/静态校验/重载能力，但 MCP 仅暴露了消费侧只读与计数探针。
2. **Eval 质量评测全域**：`OpsAssetKind` 已声明 `"eval"`，但当前为 0 工具；治理 Agent 改完语义或 Wiki 后无法经 MCP 自主触发回归评测、读取失败明细与漂移趋势。

本条按 [MCP 总纲 v0.8](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §4.5 与 §6 规范，全部通过 `v0.45.0` 落地的 `ToolRegistry` 声明式注册并启用 `gov_*` / `obs_*` 规范名。

## 2. 工具合同

### 2.1 `gov_skill_apply`（Skill 受控增删改与静态校验）

| 项 | 合同 |
|---|---|
| 规范名与归属 | `gov_skill_apply`；能力域 `Governance`；`asset_kinds`: `["skill"]`；`write: true` |
| 底层复用 | 封装 `webui/server/skills/writer.ts`；支持 `action`: `create \| update \| delete \| validate` |
| 范围约束 | `OpsGrant` 须显式声明允许的 Skill 标识或命名空间前缀集合，禁止 `*` 与路径穿越；正文只读继续复用 `skill_get` / `skill://` 与对象 ACL 合同 |
| 写语义与幂等 | 强制 `dry_run: true`（返回静态校验结果、Diff 摘要、`plan_id`、`confirm_digest`）→ 提交（锁内复核、幂等重放、按需触发 `skill reload` 或提示调用 `gov_runtime_reload`） |

### 2.2 `obs_eval_get` 与 `obs_eval_trend_get`（Eval 只读观测）

| 工具名 | 资产域 | 核心合同 |
|---|---|---|
| `obs_eval_get` | `eval`（只读） | 按 `view`: `suites \| cases \| runs \| run_detail` 读取授权范围内的评测集、用例、历史运行与单次失败明细；分页与体积截断披露；严格不泄漏金标以外的未授权业务事实行 |
| `obs_eval_trend_get` | `eval`（只读） | 读取监控趋势（`trend`）、高频失败（`top_failures`）、漂移分布（`drift_distribution`）与黄/红线阈值配置；统一遵循 ODC 诚实披露信封（`read_state`、`as_of`、`stale`） |

### 2.3 `gov_eval_suite_apply` 与 `gov_eval_run_start`（Eval 受控写入与触发）

| 工具名 | 资产域 | 核心合同 |
|---|---|---|
| `gov_eval_suite_apply` | `eval`（写入） | 受控维护 Eval Suite 与用例（`create \| update \| delete \| import`）及监控阈值调整；强制 `preview → commit`、幂等与审计归因 |
| `gov_eval_run_start` | `eval`（异步执行动作） | 显式动作授权（与只读观测分授）；受控发起或取消指定 Suite 的 Eval Run，受并发上限与速率限制保护，返回 `run_id` 与异步状态查询句柄；不得绕过被测角色的真实数据 ACL |

### 2.4 授权与职责边界

1. **归属数据治理职责包**：`gov_skill_apply` 与 `eval` 全域均归数据治理职责包按显式 `allow.ops` grant 授予；仅持系统运维职责包（健康探针）默认不可见且直调拒绝。
2. **读写与动作分授**：`obs_eval_*`（只读）、`gov_eval_suite_apply`（配置写）、`gov_eval_run_start`（有计算成本的异步执行动作）分列授权，互不隐式继承。
3. **无越权提权**：发起 Eval Run 只能使用已明确授权的被测测试身份/角色，禁止借 Eval 执行读取调用者自身无权的业务敏感数据。

## 3. 核心流程（伪代码）

```text
# 1. gov_skill_apply (Preview -> Commit)
verify allow.ops grant(tool="gov_skill_apply", asset_kind="skill", skill_scope)
validate skill_id & content via fs-safe + skills/writer.ts static validator
if dry_run == true:
  return validation_report, diff_summary, plan_id, confirm_digest (zero write)
commit:
  check idempotency_key -> acquire ops lock -> reload grant & before-image
  apply via skills/writer.ts -> record ops-audit (source=mcp) -> return Wave-A receipt

# 2. obs_eval_get / obs_eval_trend_get (Read-only, ODC envelope)
verify allow.ops grant(tool, asset_kind="eval", suite_scope)
read requested view (paginated, bounded) -> wrap in ODC envelope (read_state, as_of, stale)

# 3. gov_eval_suite_apply & gov_eval_run_start
gov_eval_suite_apply: preview (schema/case validation + diff) -> lock -> commit + audit
gov_eval_run_start:
  verify explicit action grant(tool="gov_eval_run_start", asset_kind="eval", suite_scope)
  enforce concurrency & rate limits -> enqueue/cancel eval run -> return run_id & status
```

**伪代码豁免（复用段）：** 注册表路由、组合鉴权与两段式写入锁/幂等机制复用 `v0.45.0` [REQ-0252](lucy-20261212-mcp-tool-registry-and-compatibility-spec.md)、[REQ-0251](lucy-20261212-ops-duty-separation-spec.md) 及 [L25-16 §4.1](lucy-20261028-v0p25-lucy-ops-control-plane-spec.md#41-preview--commitd3已拍板)。

## 4. 成功标准

| ID | 合同 |
|---|---|
| SC-01 | 五个规范工具全部通过 `ToolRegistry` 注册，`tools/list` 严格按 `allow.ops` 显式 grant 暴露，无 grant 或仅系统运维包拒绝 |
| SC-02 | `gov_skill_apply` 完成 `preview → commit` 创建/更新/删除与静态校验；非法 Skill 语法或路径穿越在预演即拒绝且零写入 |
| SC-03 | `gov_skill_apply` 锁内权威复核、幂等重放与同键异参拒绝生效；审计明确标明 `source=mcp` |
| SC-04 | Skill 更新并重载后，获授消费 Agent 经 `skill_search` / `skill_get` 读到新版本，未授权角色仍不可见 |
| SC-05 | `obs_eval_get` 按分页与体积上限返回 Suite/用例/Run 结果，越权 Suite 拒绝且不泄露存在性 |
| SC-06 | `obs_eval_trend_get` 遵守 ODC 诚实披露（无数据时 `unready` 不报 0，旧缓存标 `stale`） |
| SC-07 | `gov_eval_suite_apply` 完成用例/Suite 预演与提交，与 `obs_eval_*` 读写分授 |
| SC-08 | `gov_eval_run_start` 与只读/写分授；合法触发返回 `run_id` 并可经 `obs_eval_get` 追踪终态，支持取消；超并发/速率上限优雅拒绝 |
| SC-09 | Eval 执行隔离：被测角色严格受其自身数据 ACL 约束，发起者不能借 Eval 越权窥探未授权业务数据 |
| SC-10 | 端到端质量闭环：修改语义或 Skill 后触发指定 Eval Suite 回归并读取对比趋势，全过程纯 MCP 完成 |
| SC-11 | 问数主路径与既有 WebUI Skill / Eval 管理页回归仍可用 |
| SC-12 | 全量命名、入参 `snake_case` 与术语完全符合 [MCP 总纲 v0.8](../design/design-2026-12-11-mcp-capability-architecture-spec.md) |

## 5. 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 问数面：依赖治理方在 WebUI 维护 Skill 与手动回归。报告面：未触碰 | 问数面：合法查询保持稳定，回归质量保障提速。报告面：不变 | 问数面 ＝／报告面 ＝ | SC-04、SC-11 | 对照 Agent 失败则 SC-11 不通过 |
| P2 治理方 | 语义口径面：Skill 维护与 Eval 回归须回 WebUI 手动点选。权限授权面：Admin 发权不变 | 语义口径面：纯 MCP 完成 Skill 维护与自动 Eval 回归闭环。权限授权面：不变 | 语义口径面 ↑；权限授权面 ＝ | SC-02、SC-07、SC-08、SC-10 | 既有 WebUI Skill／Eval 页面保留（SC-11） |
| P3 运维方 | 交付／升级／恢复路径：不变。运行观察面：无法经 MCP 观测质量漂移 | 交付路径不变（＝）。运行观察面：可按授权观测趋势与 MCP 审计来源 | 交付路径 ＝；运行观察面 ↑ | SC-03、SC-06 | 既有 WebUI 监控页保留（SC-11） |
| P4 管理层 | 口径质量面：质量趋势可观测性一般 | 口径质量面：可借助自动化 Eval 趋势更快发现口径退化 | 口径质量面 ↑ | SC-06、SC-10 | — |

## 6. 导航 IA

不增删改任何一级分组、二级菜单项或页内分页 Tab。**不触发**导航 IA 独立确认。

## 交互合同豁免

- 原因：不改变用户可见 WebUI 表面；本条为纯 MCP 控制面工具，不新增或修改任何 WebUI 页面或导航。
- 不改变：既有 Skill 管理页、Eval 套件与趋势监控页的控件与文案。

## 7. Terminology Compliance

This feature follows [`webui/docs/00-product-terminology-standard.md`](../../webui/docs/00-product-terminology-standard.md).

New terms: None（Skill、Eval、Suite、Run 等术语沿用既有标准；工具 ID、参数名与路径按标准执行翻译防御）。

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.1-draft | 2026-12-13 | 按委托人批准的 `0.43 / 0.45 / 0.50+` 分期架构切分起草 `v0.50+` 远期 Spec；仅文档起草，S1 草案，未获开发授权，UAT NOT RUN |
