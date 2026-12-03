# REQ-0172：宽角色行策略序列化去笛卡尔积与治理全链路乘法放大消除

| 元数据 | 内容 |
|---|---|
| 稳定 ID | `REQ-0172` |
| 类型 | `事故修复` |
| 优先级 | `P0`（不入既有核心分母） |
| 阶段事实源 | 配对 Spec 头部「阶段／状态」 |
| 目标版本 | `v0.40.0` |
| 授权边界 | 委托人已于 2026-12-03 确认 v1.0 终稿。同日委托人确认按总实施计划开工。 |

## 背景与验收方向

- **直接事故**：`webui/src/lib/rolePermissionDraft.ts` 的 `groupTableGrants` 在将同配置表聚合为单个 `names` 选择器时，将组内共享谓词按 `group.names.flatMap(...)` 复制为 `N_tables × P_predicates` 条重复谓词。当同一行策略共享表数 `≥ 33`（如 200 张表共享 1 条谓词）时，单条 OR 分支超出 `MAX_PREDICATES_PER_DNF_ARM = 32`，导致宽角色预览与保存被 `final_rows_limit_exceeded` 拒绝，编译态更进一步膨胀为 `N² × P`（200×200 = 40,000 绑定）。`lucy-v0.40` 提交 `5cee0617` 仅在 `RoleDetail.tsx` 出口做了下游去重止血，上游契约与同型乘法放大隐患仍未根除。
- **全链路风险排查**：在 `lucy-v0.40` 上对前端与服务端治理路径执行全量笛卡尔积排查，额外定位 5 处高危乘法放大点——行策略预览与发布锁内二次复核 `O(T × A)` 且重复读目录、模板批量端点 `O(B × T_all × R)` 逐表全量编译、能力元组 `Roles × Tools × Sources` 预物化及读面线性扫描、行权限表清单 `O(U × T_all)` 与授权摘要 `O(T × R × C)` 嵌套扫描、访问关系图孤儿扫描 `O(N_declared × N_sourceMap)` 与重映射 `O(E × V)`（并确认 `AgentDetail.tsx` 为干净对照）。
- **验收方向**：在 `lucy-v0.40` 分支按单写契约根除上游谓词笛卡尔积，消除预览／模板批量／治理读面的二次与三次方放大，补齐后端重复谓词守卫与规模性能门禁；承接并扩充 [REQ-0157](REQ-0157-role-row-policy-webui-save-roundtrip.md) 与 [REQ-0171](REQ-0171-control-data-plane-decoupling.md) `T01B`。

## 关联

- [常青需求池](../README.md)
- [Spec](../../specs/lucy-20261202-wide-role-cartesian-elimination-spec.md) · [Plan](../../plans/lucy-20261202-wide-role-cartesian-elimination-plan.md) · [UAT 套件](../../qa/uat/suites/wide-role-cartesian-elimination/suite.md)
- 前序关联：[REQ-0157](REQ-0157-role-row-policy-webui-save-roundtrip.md) · [REQ-0171](REQ-0171-control-data-plane-decoupling.md) · [错题本](../../lessons/2026-12-02-role-row-policy-webui-save-predicate-multiply.md)
- 跨模块同镜像验证：[REQ-0173](REQ-0173-runtime-work-deduplication.md)
