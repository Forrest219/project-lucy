# 系统运维与数据治理职责分授 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 | Plan |
| 版本 | v0.2 |
| 日期 | 2026-12-25 |
| 架构对齐 | MCP §6.3 · AUTH-01 · AUTH-02 · AUTH-03 · AUTH-04 · AUTH-05 · AUTH-06 · AUTH-07 · AUTH-08 · 治理面 §2 · AR-01 · AR-02 · AR-03 · AR-04 · AR-05 · ADJ-004 · ADJ-005 |
| 状态 | S2｜终稿已确权（配对 Spec v0.2，见[独立终审记录](../reviews/2026-12-25-req0251-s2-independent-review.md)）；设计冻结，未获运行开发授权；未执行 UAT |
| 本次优化计划版本 | v0.45.0 |
| 本次优化批次 | P0 |
| 授权边界 | 委托人批准 0.45 根节点套件推进至 S2 定稿；本次不实现、不启动环境、不执行 UAT。下列施工与验证均是后续计划 |
| 验收 | [Spec](../specs/lucy-20261212-ops-duty-separation-spec.md) SC-01–SC-10；全部未执行 |

## 目标

系统运维与数据治理职责分授；承接CIO／系统运维／数据Ops／Explorer的场景，保留原合法主路径和既有已收口合同。

## 开工前置

1. 独立终稿确权（S2）、明确运行开发与验证授权（S3）；计划版本与 S2 定稿均不是开工口令。
2. **S3 施工三项硬前置（全部闭环后方可放行 S3 运行代码开发）**：
   - **交互评审签字**：完成 `/admin/accounts` 交互合同 `E1–E9` 的 `Q1–Q6` 正式评审签字（当前均为「未评」）；
   - **全量路由映射基线**：冻结现网全部已注册受保护 REST 端点（`lint:spec` 实测 241 条）的 `(method, route) → (capability_id, action, view, scopeExtractor)` 分类映射清单与未分类 fail-closed 自动化门禁；
   - **测试台与分波解耦**：登记独立 UAT 套件（当前 `e2e-ledger.md` 为 `not_registered`），并按 **Phase 1 本体 / Phase 2 联验**解耦实施，避免仍在 `S0` 的 `REQ-0177` 反向阻塞本条本体交付。
3. 最低充分夹具 `lean`、复用已有卷；已有 S4／S5 历史证据不冒充本增量证据。

## 后续实施步骤（本次不执行；S3 按 Phase 1 本体 → Phase 2 联验分波）

1. **Phase 1-A（数据权威与 241 路由映射）**：冻结 `account_uid`、不可拆 `(capability_id, action, view)` 元组、`scope` schema 与 241 条受保护 REST 端点的全量分类映射清单及未分类 fail-closed 门禁单测；从可信路由和动作区分原 Owner 治理 return 支路（含禁停用最后一位 Owner）与普通 duty 检查。
2. **Phase 1-B（统一写网关与双轨复核）**：实现 `admins.yaml` 统一 `duty_policy`/`duty_grants` 安全写网关、统一 `digest`＋CAS 乐观并发控制、以及 WebUI／MCP 分别复核，保留原 Owner 高危门禁。
3. **Phase 1-C（迁移、撤权与 `pending_runtime` 恢复）**：补齐 `legacy→enforced` 预检迁移、同名重建防继承与撤权并发；分别注入提交前失败、策略持久后 ACK 前崩溃／重启及 Owner 显式中止回退（`pending_runtime → aborted → from_generation`），验证三元组 ACK 绑定与无关路径可用。
4. **Phase 1-D（原页面投影与验收）**：在 `/admin/accounts` 实现权限投影与迁移预览，完成前台浏览器 `E1–E9` 计时与同窗纯 MCP 正反对照（SC-01、SC-02 Phase 1、SC-03–SC-10）。
5. **Phase 2（待 `REQ-0177` S2 后合流）**：在原页面补齐 `REQ-0177` 同权威 `duty_policy.mcp_delegations` 有限委托的 Owner 创建／撤销预演确认与运行回执，并按 `REQ-0177 SC-16／18` 完成 SC-02 Phase 2 跨条联验。

## 验收

按Spec SC-01–SC-10逐项记录正反结果、实际身份／范围／候选及请求关联，未知不能冒充通过。工程门禁和功能合同出口分别保留，整候选旅程归发布取证。无运行代码的本轮只做strict文档校验、术语与链接检查。

## 浏览器验证

- 路由：/admin/accounts
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9
- 证据：未执行

## 完成定义

本次交付为可评审的Spec／Plan与v0.45.0标签，既有阶段与测试结果不抬升。未来开发完成须有相同候选上的合同出口、必要局部故障证明和真实用户入口证据，方按治理推进阶段；本条收口不表示可上线。

## 风险

- 新约束截断旧合法路径：先预检、提供同部署实况可达迁移／恢复，并纳入正反SC。
- 重命名或模板混淆真实权限：能力／对象完整匹配，旧新协议与持久状态对账。
- 设计文档被当成已实现：本轮无代码、无UAT，未来证据单独登记，不补写PASS。
