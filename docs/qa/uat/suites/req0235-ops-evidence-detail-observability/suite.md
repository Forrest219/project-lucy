# UAT-SUITE-REQ0235-OPS-EVIDENCE-DETAIL-OBSERVABILITY

| 项 | 内容 |
|---|---|
| 需求 | [REQ-0235](../../../../backlog/entries/REQ-0235-semantic-generation-observability-fix.md)（P1 事故修复，不入既有核心分母） |
| 合同 | [语义执行世代观测与 ops-evidence 就绪态修复 Spec](../../../../specs/lucy-20261210-req0235-semantic-generation-observability-fix-spec.md) · [Plan](../../../../plans/lucy-20261210-req0235-semantic-generation-observability-fix-plan.md) |
| 判定 | **PASS WITH FINDINGS**（S5｜scoped：D1/D2 功能合同收口，不含 SC-05 现网复核）；见[当前 Docker 跑次](runs/2026-12-17-req0235-docker/report.md) |
| 验收面 | `mcp`（纯 MCP 真实 Docker）＋`api`（管理重载接口）；不主张 WebUI 页面与 UAT-MIP 性能 |
| 夹具 | [fixtures](fixtures.md)；Docker demo lean，独立 project／named volume |
| 性能 | `mip exempt`：本条只验证 ops-evidence 就绪态与明细内部异常透传的机器码／审计分类，不改问询执行算法，不主张性能通过；性能归 UAT-MIP |

## 执行顺序

1. 干净候选统一镜像（`gitDirty=false`）按 lean 档起隔离栈；引导 owner，发布一次语义 reindex 基线并确认 `publish-authority=proven`。
2. 准备 `lucy_ops_reader` 运维 agent 与全量明细读取 agent（见 [fixtures](fixtures.md)）。
3. SC-01：`lucy-ops` 查询成功 → 修改 `ktx.yaml` 触发 reload 前先验 `OPS_EVIDENCE_RUNTIME_NOT_READY` → owner 调 `POST /api/admin/mcp-runtime/reload`（`reloadStatus=succeeded` 且 `requestedDigest===actualDigest`）→ 同查询恢复成功。
4. SC-03：故障注入前后均备份并在 finally 还原；内部异常臂注入 `serving-generation.json` 非预期形态使强制重载抛 `TypeError`；完整性失配臂篡改 proof `coveredFiles` 指向的 blob；另跑 `lucy_explain_query` 透传与审计分类查询。
5. SC-04：临时移走 `baseline.json` 验证发布权未证明 fail-closed，同时带度量查询仍成功；随后恢复并验证明细恢复。
6. 结束 `docker compose ... down` 保留 named volume；证据脱敏后落盘 `runs/<date>-.../evidence/`。

## 用例与证据

- 用例：[cases.md](cases.md)（SC-01／SC-03／SC-04 Docker 臂＋单测登记）。
- 夹具：[fixtures.md](fixtures.md)。
- 当前跑次：[runs/2026-12-17-req0235-docker/report.md](runs/2026-12-17-req0235-docker/report.md)。

代码 CR、单测退出 0 与脚本可读均不代替运行 UAT。若实际使用 WebUI 页面验证其行为，须补真实前台浏览器与页面／API 分列计时；本套件为纯 MCP＋API 臂，不据此主张页面通过。
