# REQ-0195：跨版本 PM 实时 Gap 巡检与发版台账去状态冗余治理

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（工程／PM 管理工具；不改产品运行代码） |
| 稳定 ID | `REQ-0195` |
| 类型 | `需求`（PM 版本管理与台账一致性门禁） |
| 优先级 | `P1`（工程门禁，不入核心分母） |
| 阶段 | `S5`（2026-12-05 工程出口；见 [出口评估](../../reviews/2026-12-05-b4-engineering-gate-exit.md)） |
| 目标版本 | `—`（常青跨版本基建，服务 `v0.40.0` 及后续列车） |
| 授权边界 | 委托人 2026-12-05 明示选定方案 A：不改功能 Spec 与产品运行代码，建立跨版本可复用的只读 PM Gap 巡检／看板自动刷新机制，并消除外围管理台账的手工抄写状态冗余 |

## 来源与背景

- 在 Spec 与阶段状态高频迭代时，同一条目的阶段码、Spec 版本与 UAT 判定被人工重复抄写在 `v*-scope.md`、`roadmap-progress-checklist.md`、`e2e-ledger.md`、`docs/README.md`、`docs/plans/README.md` 等多处，导致提交后立即产生大面积台账滞后。

## 治理目标与验收

1. **外围台账去动态状态冗余**：`v*-scope.md`、`e2e-ledger.md`、索引 `README` 只登记静态归属与关系指针，动态状态只在唯一真源（Spec 头部、`backlog/README.md`、`qa/uat/INDEX.md`、`database-support-matrix.md`）维护。
2. **只读 PM 实时巡检与看板同步脚本（`scripts/pm/release-gap-radar.mjs`）**：
   - `npm run pm:gaps`（默认按 `VERSION` 解析当前列车，亦支持 `--version vX.Y.0`）：实时联表读取范围单、需求台、Spec 头部、UAT INDEX、数据库支持矩阵与对外手册，秒级输出五闸／四波现值与红黄 Gap 清单。
   - `npm run pm:gaps:sync`：自动刷新 Roadmap Checklist 的受控快照区（`PM-AUTO-RADAR`）。
   - `npm run pm:gaps:check`：校验常青池 `目标版本` 与 `scope` 零漏挂、拦截在 `scope` 阻断表手抄易腐状态散文。
3. **单测与门禁登记**：配套 `scripts/pm/release-gap-radar.test.mjs` 全绿，并在 `docs/governance/test-layers-and-release-gates.md` 登记命令。

## 开发中范围单的非核心勘误

巡检按[需求台非核心范围勘误](../README.md#offline-20261228)核对原列车、需求、处理、目标版本和依据。补列必须与本版需求池目标一致，顺延必须指向已登记的新目标。重复、冲突或试图变更阻断项均报错，验收结论仍以测试台为准。
