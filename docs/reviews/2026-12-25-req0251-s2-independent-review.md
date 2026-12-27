# REQ-0251 系统运维与数据治理职责分授 S2 独立终审记录

| 字段 | 记录 |
|---|---|
| 日期与基线 | 2026-12-25，`docs/v045-batch1-roots-s2`，基准 `origin/main @ 2a8feae9` |
| 审阅对象 | [Spec](../specs/lucy-20261212-ops-duty-separation-spec.md)（v0.2） · [Plan](../plans/lucy-20261212-ops-duty-separation-plan.md)（v0.2） · [需求正文](../backlog/entries/REQ-0251-ops-duty-separation-and-mcp-alignment.md) |
| 审阅方式 | 独立只读对抗审阅代理逐条核验 Spec／Plan、现网源码锚点（`main @ 2a8feae9`）、`REQ-0252`／`REQ-0258`／`REQ-0262` 上下位合同，修订者闭合全部阻断项后完成复验 |
| 轮次结论 | Round 1 `BLOCKED`（4 项 Major） → Round 2 闭合全部 4 项 Major，裁决 **READY（S2 终稿确权）** |
| 授权边界 | 仅完成 S2 设计冻结与文档评审；未修改运行时代码、未修改现网 `admins.yaml`、未获 S3 开发授权、未执行 UAT（`not_registered`） |

## 1. Round 1 对抗审阅发现与 Round 2 闭环处置

| 编号 | 严重度 | 风险与审阅依据 | Round 2 修订与闭环验证 | 状态 |
|---|---|---|---|---|
| M-01 | Major | **多 `duty_grant` 合并语义与笛卡尔扩权风险**：未明确同一主体持有多条 grant 或兼岗双职责包时的有效权限计算公式，存在跨 grant 拼接 `grantA.capability × grantB.scope` 或将低级 `view` 静默提升为敏感 `view` 的隐患 | Spec 补齐多 grant 有效权限组合公式：单条 `duty_grant` 必须同时覆盖 `(capability_id, action, view)` 与目标 `scope` 后再做逻辑 OR 合并，显式禁止跨 grant 笛卡尔拼接与 `view` 静默提权，未声明字段一律 fail-closed | CLOSED |
| M-02 | Major | **`duty_policy.digest` 覆盖范围、跨 REQ 并发写冲突与僵尸委托**：`REQ-0251`／`REQ-0177`／`REQ-0178` 共享 `admins.yaml` 与 `duty_policy.mcp_delegations`，但未定义统一 digest 范围、乐观并发控制及基础 grant 撤回后对委托的即时裁决 | Spec 冻结 `duty_policy.digest` 覆盖规范化 `{duty_policy(不含digest), duty_grants, duty_policy.mcp_delegations}`；所有写入方共享 `expected_generation` + 单条 `revision` CAS 并发控制；运行时 `mcp_delegations` 与主体现行 `duty_grants` 取**交集**裁决，撤回/收窄基础 grant 立即生效，杜绝僵尸委托 | CLOSED |
| M-03 | Major | **激活 `pending_runtime` 卡死恢复与过期 ACK 绑定缺口**：运行确认失败或长期无法 ACK 时缺少显式中止回退路径，且未限定 `runtime ACK` 绑定的权威元数据 | Spec 明确 `pending_runtime` 期间受影响范围 fail-closed 冻结（禁静默回退 legacy）；`runtime ACK` 严格绑定三元组 `(operation_id, target_generation, digest)` 并忽略/拒绝过期或重复 ACK；增补有效 Owner 经治理支路触发的显式、审计化中止回退（`pending_runtime → aborted → from_generation`，递增 generation） | CLOSED |
| M-04 | Major | **原 Owner 治理 return 支路权限泛化与最后一位 Owner 单点死锁**：未限定 Owner 治理支路的白名单动作边界，且未禁止停用或撤除最后一位有效治理 Owner | Spec 明确 Owner 治理 return 支路仅白名单放行账户治理、高危发权、`duty_policy`/`duty_grants` 检视编辑及 `activation` 显式中止，禁止借该支路执行普通系统运维动作或数据治理写入；硬性禁止停用／撤除最后一位具备治理资格的有效 Owner | CLOSED |

## 2. 上下游契约对齐与源码锚点复核（`main @ 2a8feae9`）

- **上游与姊妹合同对齐**：已补齐头部「架构对齐」字段（`MCP §6.3 · AUTH-01–08 · 治理面 §2 · AR-01–05 · ADJ-004 · ADJ-005`），并消费 `REQ-0262` Wave P0 冻结中性角色／遥测连接 ID 映射（`platform-telemetry` ← `lucy-ops`、`system_catalog_explorer` ← `lucy_admin`、`system_usage_analyst` ← `lucy_ops_reader`、`template_config_operator` ← `lucy_config`、`template_ops_observer` ← `lucy_ops_probe_reader`）。
- **现网代码锚点已核实**：
  - `webui/server/auth/admins-store.ts`、`webui/server/auth/account-state.ts:65,116-142`（不可变 `account_uid`）
  - `webui/server/mcp/tool-registry.ts:766-774`（`CANONICAL_CONTROL_PLANE_TOOLS`、`CANONICAL_OPS_CONTROL_PLANE_TOOLS`）
  - `webui/server/ops/control-plane.ts:55`（`CONTROL_PLANE_TOOLS`）、`webui/server/ops/ops-grants.ts`

## 3. S3 实施阶段硬前置（2026-12-25 独立复核补正）

本条 S2 设计合同已足够冻结，可直接解锁下游 `REQ-0253`／`REQ-0177`／`REQ-0178`／`REQ-0174` 的 S2 审阅；但**正式放行 S3 运行代码开发前，须先闭环以下三项硬前置**（已同步写入 Spec 与 Plan）：

1. **交互评审签字**：完成 `/admin/accounts` 交互合同 `E1–E9` 的 `Q1–Q6` 正式评审签字（当前仍全「未评」）。
2. **241 条 REST 路由全量分类基线**：`lint:spec` 实测现网已注册 241 条 REST 路由，开工前须冻结全量受保护端点的 `(method, route) → (capability_id, action, view, scopeExtractor)` 分类映射清单与未分类 fail-closed 自动化门禁。
3. **测试台登记与 `REQ-0177` Phase 1/2 解耦**：登记独立 UAT 套件（当前勾连表为 `not_registered`），并按 **Phase 1 本体**（站点 `duty_policy`/`duty_grants` + 241 路由映射 + `legacy→enforced` 迁移与恢复）与 **Phase 2 跨条联验**（SC-02 中依赖 `REQ-0177 SC-16/18` 的 `mcp_delegations` 联验）解耦交付，防止仍在 `S0` 的 `REQ-0177` 反向阻塞本条本体收口。

## 4. 终审判定

**READY（S2 终稿确权，附 S3 三项硬前置）**。全部 4 项 Major 阻断项与独立复核 S3 硬前置已闭合写入 Spec／Plan v0.2。S2 终稿确权 ≠ S3 开发授权 ≠ UAT PASS ≠ 可上线。
