# REQ-0271 · Hive 来源粒度披露与单表声明引导

| 元数据 | 内容 |
|---|---|
| 类型与阶段 | 诊断与治理 · P1（建议） · S4.1 · 目标 v0.42.3，开发授权已获得 |
| 来源 | 2026-12-14 FDE 报告 `lucy-hive-grain-20261214.md`，Lucy 0.42.0，516be9f8 |

## 已知差异

第 7 代已 proven。TBL-001、TBL-139 无显式粒度和主键，来源分别展示 9、15 列粒度。47723、47727 因行身份未证明被拒，47724、47729 计数成功。补充声明并发布后，47854、47870 分别取得 100、10 行，分区计数仍为 1706、614。计数一致无法证明键唯一或明细取全。

[来源投影](../../../webui/server/hive/source-closure.ts#L480) 在无主键时回退全部列。[规划器](../../../webui/server/proxy/detail-grain.ts#L252) 依次检查治理覆盖、目录显式声明和清单主键。保留 REQ-0183 的拒绝保护，补齐从来源发现到治理交接的提示。

## 建议验收

- 用隔离夹具覆盖全列推导、显式声明、主键、引用不存在的列、字段不可见与发布证明缺失。纯 MCP 来源说明粒度出处，解释与实查区分权限、发布证明和行身份，未知时不宣称可执行，不披露隐藏字段。证明恢复后再评估声明。
- 管理员可从拒绝提示找到单表语义维护包。单表 PUT dryRun 的合并文件只有 name 和 grain，普通单文件校验报 `OVERLAY_MISSING_TABLE` 时提示正确导入路径，避免添加 table 覆盖整表。发布后核对其他定义不变，原身份原请求可查。
- 明细预览保留重复值与 NULL，稳定分页另验读视图。禁止自动声明主键、静默去重或以聚合替代。规划后失败另见 [REQ-0270](REQ-0270-hive-detail-execution.md)，发布中的提示见 [REQ-0212](REQ-0212-detail-query-needs-sync-index-guidance.md)。

## 2026-12-14 模拟复测

[三表专项证据](../../qa/uat/suites/hive-partition-upgrade/runs/2026-12-14-hive-detail-simulation/report.md)。无声明时展示 15／9 列并拒绝明细，单表维护包发布后原请求均返回 5 行。另发现隐藏非粒度字段 start_pv 后 lucy_read_source 两次返回 field_exposure_unavailable，同表 dt 预览正常，恢复后说明可读。补验隐藏字段及其引用不泄露、可见来源信息仍可发现。

配对文档 · [Spec](../../specs/lucy-20261214-hive-grain-disclosure-spec.md) · [Plan](../../plans/lucy-20261214-hive-grain-disclosure-plan.md)

## 0.42.1 集成回归

单独加载审计模块时，来源投影经粒度展示引入规划器和发布服务，导致审计列常量初始化失败。要求展示与规划共用同一粒度规范化函数，同时保证独立审计入口可启动。回归入口为 `scripts/uat/__tests__/ior-retention-fixture.test.mjs` 和粒度展示、规划测试。
