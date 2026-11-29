# REQ-0131：WebUI 大目录 Role 配置（2,000–3,000 表）防卡死与 N+1 消除

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0131` |
| 类型 | `需求`（WebUI 性能与大目录治理体验） |
| 优先级 | `P0` |
| 阶段 | `S3-in-progress`（Spec **v1.0** 与 Plan **v1.0** 已终稿确权；**开发授权已获得** 2026-11-30「推进 131 实现 UAT 的测试收口」） |
| 目标版本 | `—`（可调；待排入最近发版列车） |
| 授权边界 | **开发授权已获得**（2026-11-30）。≠ 功能合同收口；≠ UAT PASS |

## 来源与背景

- 提出日期／来源：2026-11-30／委托人（xingchen）；源于未来 3 个月规模水位评估（500+ Agent、200 Role、3,000+ 表、200 张 RLS 表）及线上已反馈的「Role 配置 2,000 张表后 WebUI 卡死」现象。
- 已核实源码根因：
  - `webui/src/components/RoleRowPolicyPanel.tsx:206-213` 按 Role 授权表数逐表发起独立 `/api/admin/row-policy/templates` 请求（2,000–3,000 表瞬时触发 2,000–3,000 个并发 HTTP 请求）并全量挂载卡片。
  - `webui/src/components/RoleTableGrants.tsx:259,300,328` 无虚拟滚动一次渲染 3,000–6,000+ DOM 节点；单表勾选写路径 `toggleTable`（`:21-22,55-66`）执行 O(N) 数组扫描并触发 3 次全量 O(N) 集合重建与整树 Diff。

## 期望方向（非实现承诺）

- 新增批量行权限模板读接口 `POST /api/admin/row-policy/templates/batch`（单批 ≤600；3,000 表水位 templates\* ≤5；冻结逐键 `status`/`error` schema 与 `onlyWithTemplates` 过滤语义），消除 `RoleRowPolicyPanel` N+1 HTTP 风暴，按需展开行权限卡片与预览；`catalog_bound` 模式以 `!catalogBound` 门控触发 0 请求；batch↔单表 GET 语义等价，失败不得伪装成无模板。
- `RoleTableGrants` 引入虚拟滚动与单表勾选写路径隔离，避免全量 O(N) 重建与整树 Diff。
- 保存窗后端 503／写耗时显式外挂 `REQ-0132`／`REQ-0134`；本条覆盖草稿一致性与保存入口可达。
- 承接已收口 `REQ-0129`／`REQ-0130` 的行权限配置 UX；不改一级/二级导航 IA（若后续拆独立二级页须另获 IA 独立确认）。

## 受影响画像

- `P2 治理方 ↑`、`P3 运维方 ↑`（无 `↓` 项）。

## 非目标与边界

- 不改全局写锁与 `display-snapshot` 503 逻辑（归 `REQ-0132`／`REQ-0134`）；不改 KTX；未获开发授权前不改运行代码。

## 关联

- Spec：[docs/specs/lucy-20261130-large-catalog-role-config-ui-perf-spec.md](../../specs/lucy-20261130-large-catalog-role-config-ui-perf-spec.md)（S2｜v1.0）
- Plan：[docs/plans/lucy-20261130-large-catalog-role-config-ui-perf-plan.md](../../plans/lucy-20261130-large-catalog-role-config-ui-perf-plan.md)（S2｜v1.0；未获开发授权）
- 测试台：[`UAT-SUITE-PAGE-DOM-SCALE`](../../qa/uat/suites/page-dom-scale/suite.md)／**`UAT-PDS-08`**（已登记，NOT RUN）
- 前序：[REQ-0129](REQ-0129-row-policy-config-ux-phase0.md) · [REQ-0130](REQ-0130-row-policy-setup-wizard.md)
- 常青需求池：[docs/backlog/README.md](../README.md)
