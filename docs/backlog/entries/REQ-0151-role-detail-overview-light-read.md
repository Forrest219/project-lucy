# REQ-0151 角色详情概览轻量读取

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池条目 |
| 稳定 ID | `REQ-0151` |
| 类型 | 需求 |
| 优先级 | P1（不入既有核心分母） |
| 目标版本 | — |
| 授权边界 | 阶段以 Spec 头部为准（**S1**｜v1.5 已吸收评审、**待定稿**）。2026-12-02 仅授权升级 Spec／Plan／UAT；**开发未授权**。v1.3 实现仍在树；历史 UAT r1 旧合同 FAIL 作基线 |

## 来源与背景

2026-12-01，委托人在本机 Docker demo（`:55176`）发现进入 `/admin/roles/uat_role_meta_search?tab=overview` 每次卡顿。真实前台浏览器＋ Playwright 硬刷新 10 次：概览可见 p50 ≈ 1039ms、avg ≈ 1048ms；同窗 `GET /api/admin/roles/:roleId` p50 ≈ 875ms、avg ≈ 874ms。SPA「角色列表 → 该 Role 概览」10 次后台落稳 avg ≈ 1563ms、max ≈ 3657ms。

已核实根因（两段，不得只修其一冒充收口）：

1. **概览挂载无条件 fan-out**：`RoleDetail` 对 `GET /api/connections` 返回的**全部连接**并发 `GET /api/connections/:id/tables`（规模档实测约 **12** 路，含 `uat_t3m_*`／`slow-mysql` 等），即使用户停留在 `tab=overview`、本 Role 仅授权少数表。默认 React Query `staleTime=0`，每次进入再打一遍。
2. **角色详情读路径偏重**：同次 `GET /api/admin/roles/:roleId` 串联权限预览、`loadAllSkills()`、`listContextInventory()` 等；概览侧栏「上下文可见范围」依赖 Skill／Wiki 汇总，阻塞首屏关键路径。

关联但不重叠：

- [REQ-0150](REQ-0150-overview-action-required-light-read.md)：系统概览 `/overview` 待处理事项与 `/api/diff` 轻量摘要——**不是** Role 详情页。
- [REQ-0131](REQ-0131-large-catalog-role-config-ui-perf.md)：大目录「可访问的表／行权限」DOM 与 templates N+1——**不是**概览 tab 全连接 tables 风暴与详情读路径拆分。

## 期望方向

- 打开或再次进入 Role **概览**时，不为编辑候选表去拉全连接 `/tables`（含 focus／reconnect 仍为零）；候选表加载推迟到「可访问的表」等真正需要编辑候选的入口。
- 概览关键读**结构性**移出全量 Skill／Wiki 扫描；主栏（身份＋授权摘要）先就绪可交互。
- 侧栏「上下文可见范围」**默认自动** enrichment：主栏就绪后再发；有骨架；服务端常态走可失效轻量 inventory／缓存（非每次全盘 fresh）；短时再进明显更快。不以「点击才加载」冒充深度优化。
- 「可访问的表」（含 deep link）候选就绪有墙钟预算；问数主路径不得因本条变不可用。
- 规模档（连接数 ≥ 8）可复测；环境不达 → BLOCKED；浏览器与接口耗时分列（主路径落稳与 enrichment 分列）。

## 边界与关联

- 不改导航信息架构；不新增一级分组、二级菜单或页内分页 Tab。
- 不重开 REQ-0150（系统概览 diff）与 REQ-0131（大目录表编辑 DOM／行权限 batch）的已定合同。
- 不把 lean 少连接环境当作规模通过证据。
- [常青需求池](../README.md)
- [Spec](../../specs/lucy-20261201-role-detail-overview-light-read-spec.md) · [Plan](../../plans/lucy-20261201-role-detail-overview-light-read-plan.md) · [UAT](../../qa/uat/suites/role-overview-light/suite.md)
