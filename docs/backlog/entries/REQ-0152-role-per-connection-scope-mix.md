# REQ-0152：角色按连接混用表范围与 connections 对象模型（暂缓开发）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0152` |
| 类型 | `需求` |
| 优先级 | `P1`（不入既有核心分母） |
| 阶段 | `S1`（开立 Spec 后以 Spec 头部「阶段」格为唯一事实源；本行仅为同码镜像入口） |
| 目标版本 | `—`（**本分支暂不开发**；未排发版列车。重启须重新走终稿确权与开发授权） |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。委托人 2026-12-01 明示：Spec 走方案 3、入需求池、**本分支暂不开发**。进入开发前须按 `DEVELOPMENT.md` 完成终稿确权与另发开发授权 |

## 来源与背景

- **提出日期／来源**：2026-12-01／委托人（xingchen）；走查 `http://127.0.0.1:55176/admin/roles/this-test?tab=tables`。
- **现象或痛点**：
  1. 连接卡「跟随此连接的启用表」看起来像按连接开关，实际首次打开会把**整角色**切到 `catalog_bound`，清空全部明确表与行级策略；操作成本高、语义不符直觉。
  2. 切换后不能「部分连接指定表、部分连接跟随启用表」——现网冻结为语义 A（整角色二选一），与治理方真实授权场景冲突。
  3. 启用表白名单仍在「启用表范围」；本页控件易被误读为白名单编辑入口。

## 期望方向（非实现承诺）

- 持久化与编译以**连接**为边界：同一 Role 内允许连接级混用（指定表 ∪ 跟随该连接 `enabled_tables`）。
- 长期形状采用 **connections 对象数组**（`id` + `mode`），读写兼容旧 `source_scope: catalog_bound`／字符串 `connections`／纯 `tableSelectors`；新保存只写对象形。
- UI 上「跟随此连接的启用表」恢复为真话：只影响本连接；确认清空范围限于本连接的明确表与行级。
- `lucy_admin` 全连接跟随特例保留；不引入 Schema 级跟随。

## 非目标与边界

- **本分支／当前列车不改运行代码**（含 ACL 编译、`RoleTableGrants`、access.yaml 种子）。
- 不按 Schema 独立跟随；不恢复 v2 `prefix` UI；不改 AbsoluteDeny／tools 合同主干。
- 不把「启用表范围」配置入口搬进 Role 页。
- 导航 IA 不改。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 主 Spec：[lucy-20261201-role-per-connection-scope-mix-spec.md](../specs/lucy-20261201-role-per-connection-scope-mix-spec.md)
- 配对 Plan：[lucy-20261201-role-per-connection-scope-mix-plan.md](../plans/lucy-20261201-role-per-connection-scope-mix-plan.md)
- 测试台：[UAT-SUITE-ROLE-CONN-SCOPE-MIX](../qa/uat/suites/role-per-connection-scope-mix/suite.md)
- 将被本条修订的呈现／语义指针：Spec 131、Spec 150、[`lucy-20261104-role-catalog-bound-connection-card-ux-spec.md`](../specs/lucy-20261104-role-catalog-bound-connection-card-ux-spec.md)（语义 A 互斥句）
