# 发布权威可观测与恢复 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 分阶段实施计划（事后补齐套件；实现已落地）／**v1.0** |
| 日期 / 功能编号 | 2026-12-09／**REQ-0225**（P0 事故修复；不入既有核心分母） |
| 状态 | S5｜v1.0 功能合同已收口（2026-12-09）；事故修复授权与开发授权已获得；提交 `ae11df4f`；测试台 PASS；[收口记录](../reviews/2026-12-09-req0225-s5-closure-record.md)。≠ 可上线 |
| 授权边界 | 委托人 2026-12-09 事故修复授权覆盖 P1／P2／P3（只读）／P6／P7／P8；**已改运行代码**。本 Plan 用于套件登记、验收映射与 UAT 执行；启动横幅／P3 UI／逐源证据链收窄不在本授权内 |
| 验收 | Spec `SC-01`–`SC-08`；测试台 `UAT-SUITE-PUBLISH-AUTHORITY-OBSERVABILITY` |
| 关联 | [Spec](../specs/lucy-20261209-publish-authority-observability-and-recovery-spec.md) · [需求正文](../backlog/entries/REQ-0225-publish-authority-observability-and-recovery.md) · [UAT](../qa/uat/suites/publish-authority-observability-and-recovery/suite.md) · [交叉验证](../reviews/2026-12-09-hive-partition-detail-field-investigation.md) · [REQ-0212](../backlog/entries/REQ-0212-detail-query-needs-sync-index-guidance.md) · [REQ-0228](../backlog/entries/REQ-0228-ops-observability-and-control-surface.md) |

## 目标

在不放宽发布权威 fail-closed 的前提下，保住基线所指发布证据、暴露只读权威判定、修正手动重建索引的激活／执行层确认态，并诚实报告基线快照缺失；套件与三台账补齐后进入可复核 UAT。

## 开工前置

1. 事故修复授权已获得（2026-12-09）；范围限 P1／P2／P3 只读／P6／P7／P8。
2. 实现与定向单测已合入（`ae11df4f`）：retention、authority-status、reindex P6／P8、impact P7。
3. Spec／Plan／UAT／常青池／e2e-ledger／INDEX／suite-faces 同批登记；阶段同码 `S4`。
4. UAT 开跑前：本机 Docker 候选镜像含该修复；记录镜像 ID 与 `gitSha`（含 dirty）。

## 实施步骤（已完成 → 待测）

### Task 1：基线保护与上传不挤出（P1／P2）— 已完成

- 文件：`webui/server/semantic-assets.ts`（`appendReleaseRecord`）。
- 单测：`semantic-release-retention-baseline.test.ts`；复现臂在 `api.semantic-assets.publish-authority-status.test.ts`（>100 条后仍 proven）。
- 映射：`SC-01`。

### Task 2：只读权威接口（P3）— 已完成

- 文件：`webui/server/index.ts`、`webui/docs/03-api-spec.md`。
- 单测：`api.semantic-assets.publish-authority-status.test.ts`。
- 映射：`SC-02`、`SC-03`。启动横幅不在本批。

### Task 3：手动重建索引状态（P6／P8）— 已完成

- 文件：`webui/server/index.ts` 手动重建索引成功路径。
- 单测：`api.semantic-assets.reindex.test.ts`。
- 映射：`SC-04`、`SC-05`。

### Task 4：影响范围核对原因（P7）— 已完成

- 文件：`webui/server/publish-impact.ts`。
- 单测：`publish-impact.test.ts`。
- 映射：`SC-06`。

### Task 5：套件登记与 UAT — 进行中

- 登记 Spec／Plan／INDEX／suite-faces／e2e-ledger／常青池。
- 跑 Docker Day-0：权威接口、>100 churn、重建索引确认态、MCP 明细对照（`SC-07`）。
- 映射：整套 `SC-01`–`SC-08`；通过后方可主张功能合同收口。

## 验收

- Spec `SC-01`–`SC-08` 全部具备可复核命令输出或测试台跑次证据。
- 定向 vitest 全绿；文档门禁 `node scripts/lint-spec-docs.mjs --file …` 与相关索引校验通过。
- 测试台结果以 `docs/qa/uat/INDEX.md` 为准；单测／CR 不得写成 UAT PASS。

## 完成定义

1. 必做 UAT 用例实测通过并落盘 `runs/`。
2. 开发台阶段／常青池阶段同码推进；收口记录另按治理流程补齐后方可 `S5`。
3. 本条收口不表示可上线；客户现网恢复仍属运维操作。

## 风险

| 风险 | 影响 | 缓解措施 |
|---|---|---|
| 只跑单测主张收口 | 登记造假 | INDEX 保持 NOT RUN 直至 Docker／API／MCP 跑次落盘 |
| 启动横幅被误读为本条已交付 | 运维仍看不见 | Spec／Plan／UAT 明确「不在本批出口」 |
| 保护基线记录使 sidecar 略超 100 | 磁盘微增 | 只钉基线一条；单测覆盖保护语义 |
| 与 REQ-0228 读面重复造信号 | 双真源 | 判定口径只在本条；0228 只读 `readPublishAuthority` |
| lab 现场基线原文未取到 | 根因置信度 | 以 lab E10 复现＋单测为准；不把现场未取证写成已证实 |

## 浏览器验证

不适用：本批无前端源码改动，不改变用户可见 WebUI 表面；交互合同豁免。若后续挂管理侧横幅，须撤回豁免并补浏览器＋计时。
