# UAT-SUITE-RECONCILIATION-CLOSURE-PACK · 正式对账与四维证据包

| 元数据 | 内容 |
|---|---|
| 套件 ID | `UAT-SUITE-RECONCILIATION-CLOSURE-PACK` |
| 覆盖需求 | REQ-0289 · [Spec](../../../../specs/lucy-20261220-req0289-reconciliation-completeness-explainability-and-evidence-pack-spec.md) · [Plan](../../../../plans/lucy-20261220-req0289-reconciliation-completeness-explainability-and-evidence-pack-plan.md) |
| 范围 | 管理 API 真实 HTTP、CSV 和只读 SQL 对照。无 WebUI 或问询执行增量 |
| 环境 | 隔离 Docker `lean`，分离控制面按实际档另验，见[夹具](fixtures.md)和[必测用例](cases.md) |
| 历史资料 | [脱敏索引](evidence.md) · [合同评审](../../../../reviews/2026-12-24-req0289-contract-review.md) |
| 跑次 | [2026-12-26 腾讯云 2C/4Gi x86_64 cloud-x86 PASS](runs/2026-12-26-req0289-v061-lean-2c4g-cloud-x86/report.md) · [0.44.2 r3 源码 FAIL](runs/2026-12-24-0442-r3-source/report.md) · [Kimi CLI FAIL](runs/2026-12-24-kimi-recheck/report.md) · [首次候选 FAIL](runs/2026-12-24-codex-lean/report.md) · [测试台](../../INDEX.md) |

2026-12-24 立套件。立套件时按[委托人确权记录](../../../../reviews/2026-12-24-req0289-contract-review.md)对应的 v0.2 合同复验，第二批仅登记。历史报告仅覆盖其中部分分支，未作为本套件跑次。按用例保留候选提交、镜像、环境、角色类别、脱敏输入、期望与实测、首败和复验。未执行与环境阻塞分别标明。必测缺证不得以可选缺口结案。

## 修复复验入口

沿用原套件与 SC-01–05，新增[用例矩阵](cases.md)和[夹具说明](fixtures.md)。[版本核查](../../../../reviews/2026-12-24-req0289-0442-repair-review.md)区分已发源码和本地补丁。[v0.6 终稿](../../../../reviews/2026-12-24-req0289-v06-review.md)已由委托人正式确权，作为后续验收依据。2026-12-26 增补验收在腾讯云 2C/4Gi x86_64 干净宿主机执行完成，最近实测 **PASS**（[cloud-x86 跑次](runs/2026-12-26-req0289-v061-lean-2c4g-cloud-x86/report.md)；[S5 收口记录](../../../../reviews/2026-12-26-req0289-s5-closure-record.md)）。SC-03 按现有管理员模型执行，纯权限 403 不适用。当前仅管理 API 和 CSV，无页面、MCP 协议或问询执行变更。若采用影响共享调度的实现，实施前重新评定 MIP 风险。
